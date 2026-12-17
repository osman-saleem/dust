'use strict';
// Dust client stage: Door/ladder/furnace deployment, placement previews, furnace smelting/UI/drag-drop, hold-E radial and deployable removal.
// Loaded in manifest order by client/boot.js as a classic script so stages share
// the same global lexical environment. See client/README.md before editing.
// ---------------- Deployables ----------------
// ============================================================
// Deployables are a separate item category from building pieces. They are
// never listed in the building plan's radial menu: equipping one of these
// items shows its own world-relative placement preview. Doors snap only into
// the opening of an existing wall_doorway building piece.
const DOOR_ANIM_TIME = 0.5;      // seconds from closed to fully open, and back
const DOOR_OPEN_ANGLE = Math.PI * 0.58; // swing about the hinge when fully open
const DOOR_PANEL_W = 1.42, DOOR_PANEL_H = 2.04, DOOR_PANEL_T = 0.09;
const DOOR_HINGE_X = -0.71;
const DOOR_REACH = 4.0;
const doorWoodMat = new THREE.MeshStandardMaterial({ color: 0x9a6438, roughness: 0.92 });
const doorWoodDarkMat = new THREE.MeshStandardMaterial({ color: 0x6f4424, roughness: 0.95 });
const doorIronMat = new THREE.MeshStandardMaterial({ color: 0x343b44, roughness: 0.55, metalness: 0.55 });
const doorBrassMat = new THREE.MeshStandardMaterial({ color: 0xd2a34a, roughness: 0.4, metalness: 0.6 });
for (const m of [doorWoodMat, doorWoodDarkMat, doorIronMat, doorBrassMat]) capFog(m);
const doorKnobGeo = new THREE.SphereGeometry(0.055, 12, 8);

// World container for placed deployables. The ghost lives separately and is
// rendered with the same translucent green/red material as building previews.
const deployGroup = new THREE.Group();
deployGroup.name = 'deployables';
scene.add(deployGroup);
const DEPLOY = {
  placed: [],       // deployed records (doors now, more kinds can share this list)
  nextId: 1,
  preview: null,    // current snapped candidate descriptor, or null
  ghost: null,      // preview Group
  ghostKind: '',
};

// ---- Clay furnace: dimensions, fuel/smelt chemistry and deterministic tick --
// A furnace is 1/3 of the 3 m wall module wide (1.00 m), so three fit across a
// foundation/floor and nine fit in the 3x3 m square cell (a 1x1 build room).
const FURNACE_WIDTH = BUILD_CELL / 3;              // 1.00 m
const FURNACE_GRID = FURNACE_WIDTH;                // lattice pitch for 3 x 3 placements
const FURNACE_HEIGHT = 1.405;
const FURNACE_COLLIDER_RADIUS = 0.46;
const FURNACE_REACH = 8.0;
const FURNACE_WOOD_CAPACITY = MAX_STACK;            // one stack = 1000 wood
const FURNACE_BURN_SECONDS = 30 * 60;              // 1000 wood lasts exactly 30 minutes
const FURNACE_WOOD_PER_SECOND = FURNACE_WOOD_CAPACITY / FURNACE_BURN_SECONDS; // 5/9 wood/s
const FURNACE_CHARCOAL_FROM_FULL = 800;            // always produced while wood burns
const FURNACE_CHARCOAL_PER_WOOD = FURNACE_CHARCOAL_FROM_FULL / FURNACE_WOOD_CAPACITY; // 0.8
const FURNACE_ORE_KINDS = ['metal_ore', 'sulfur_ore', 'high_quality_metal_ore'];
const FURNACE_OUTPUT_KINDS = ['metal', 'high_quality_metal', 'sulfur', 'charcoal'];
// 1000 wood (= 1800 furnace-seconds) makes exactly the listed amount of each
// refined product when smelted alone. The per-item time follows directly:
//   sulfur 1800/1200 = 1.5 s, metal 1800/600 = 3 s, high-quality 1800/200 = 9 s.
const FURNACE_RECIPES = {
  metal_ore: { input: 'metal_ore', output: 'metal', perFullFuel: 600, burnSecondsPerItem: FURNACE_BURN_SECONDS / 600 },
  sulfur_ore: { input: 'sulfur_ore', output: 'sulfur', perFullFuel: 1200, burnSecondsPerItem: FURNACE_BURN_SECONDS / 1200 },
  high_quality_metal_ore: { input: 'high_quality_metal_ore', output: 'high_quality_metal', perFullFuel: 200, burnSecondsPerItem: FURNACE_BURN_SECONDS / 200 },
};
const FURNACE_SMELT_TIME = Object.fromEntries(Object.entries(FURNACE_RECIPES).map(([k, r]) => [k, r.burnSecondsPerItem]));
const FURNACE_SIM_STEP = 0.25; // seconds; deterministic small integration slices
const FURNACES = []; // convenient direct references to every placed furnace record

// A fixed-size pool of real point lights handles the warm glow of burning
// furnaces. It is created once at startup and its lights stay in the scene
// forever (intensity 0 while idle), so the renderer's point-light count never
// changes when furnaces are placed, picked up, equipped or toggled. Before
// this pool, adding one furnace light changed the light count and forced
// Three.js to recompile every lit material in the scene, freezing the frame
// for 0.6-1.2 s on each placement/equip. Each burning furnace's logical
// `model.parts.light` still carries its animated intensity; tickFurnaces
// copies the nearest active ones onto these real lights. The ten nearest
// burning furnaces get dynamic light; any beyond that still show animated
// flames, embers and sprites.
const FURNACE_LIGHT_POOL_SIZE = 10;
const furnaceLightPool = [];
for (let i = 0; i < FURNACE_LIGHT_POOL_SIZE; i++) {
  const light = new THREE.PointLight(0xff9145, 0, 5.4, 1.75);
  light.name = 'furnace-fire-light-pool-' + i;
  light.position.set(0, -1000, 0);
  scene.add(light);
  furnaceLightPool.push(light);
}

// Compile the clay furnace's material variants once during startup, against
// the final fixed light setup, instead of on the first equip or placement.
// Without this warm-up the first furnace viewmodel/world copy still compiles
// its own shaders in the first rendered frame, which is the other half of the
// old equip/place hitch. A throwaway warm-up scene uses the very same
// material factory as live models; renderer.compile() gathers lights from the
// live scene and compiles every material variant here. The scene is dropped
// immediately afterwards, so none of these objects enter gameplay.
{
  const warmScene = new THREE.Scene();
  warmScene.add(buildFurnaceModel({ scale: 1 }).root);
  const warmViewmodel = buildFurnaceModel({ scale: ITEM_VIEWMODEL_BUILDERS.furnace.scale, withLight: false });
  prepareViewmodelObj(warmViewmodel.root, 10);
  warmScene.add(warmViewmodel.root);
  renderer.compile(warmScene, camera, scene);
}

function isFurnaceOre(id) { return FURNACE_ORE_KINDS.includes(id); }
function furnaceSlotAccepts(kind, id) {
  if (kind === 'fuel') return id === 'wood';
  if (kind === 'ore') return isFurnaceOre(id);
  return false; // output slots are take-only
}
function furnaceOreCount(f, id) {
  let n = 0;
  for (const s of f.ore) if (s && s.id === id) n += s.count;
  return n;
}
function furnaceOutputFree(f, id) {
  let n = 0;
  for (const s of f.output) {
    if (!s) n += MAX_STACK;
    else if (s.id === id) n += Math.max(0, MAX_STACK - s.count);
  }
  return n;
}
function furnaceOutputCanAccept(f, id, amount = 1) { return furnaceOutputFree(f, id) >= amount; }
function addFurnaceOutput(f, id, amount) {
  let left = amount;
  for (const s of f.output) {
    if (left <= 0) break;
    if (s && s.id === id && s.count < MAX_STACK) { const a = Math.min(left, MAX_STACK - s.count); s.count += a; left -= a; }
  }
  for (let i = 0; i < f.output.length && left > 0; i++) {
    if (f.output[i]) continue;
    const a = Math.min(left, MAX_STACK); f.output[i] = { id, count: a }; left -= a;
  }
  return left;
}
function takeFurnaceOre(f, id) {
  for (let i = 0; i < f.ore.length; i++) {
    const s = f.ore[i];
    if (s && s.id === id && s.count > 0) { s.count--; if (s.count <= 0) f.ore[i] = null; return true; }
  }
  return false;
}
function furnaceSecondsOfFuel(f) { return Math.max(0, f.fuel.count) / FURNACE_WOOD_PER_SECOND; }

// Continuous fuel burn with exact single-ore yields:
//   wood burns at 5/9 per second (1000 in 1800 s) and creates 0.8 charcoal per
//   wood burned, independently of ore smelting.
// One furnace has one smelt-time budget per second. Each active ore kind gets
// an equal slice of that budget; its slice fills its own smelt clock at that
// kind's time-per-item (sulfur 1.5 s, metal 3 s, HQ metal 9 s). Thus every
// type keeps its own output-per-wood ratio when mixed, the burn rate (and
// charcoal rate) never changes with the recipe, and two slots holding the same
// ore simply act as one larger stock of that type. Fractional clocks carry
// across ticks and across off/on toggles, so no fuel or partial progress is
// lost and outputs remain integers.
function simulateFurnace(f, seconds) {
  if (!(seconds > 0) || !f.on || f.fuel.count <= 0) return f;
  let remaining = Math.min(seconds, furnaceSecondsOfFuel(f));
  f.blocked = false;
  while (remaining > 1e-10 && f.on && f.fuel.count > 1e-9) {
    const h = Math.min(remaining, FURNACE_SIM_STEP);
    // If charcoal cannot be stored there is nowhere for the by-product to go;
    // pause at this boundary instead of voiding material.
    if (!furnaceOutputCanAccept(f, 'charcoal', 1)) { f.blocked = true; f.stopReason = 'output full'; break; }
    const active = FURNACE_ORE_KINDS.filter((id) =>
      furnaceOreCount(f, id) > 0 && furnaceOutputCanAccept(f, FURNACE_RECIPES[id].output, 1));
    const burn = Math.min(f.fuel.count, FURNACE_WOOD_PER_SECOND * h);
    const t = burn / FURNACE_WOOD_PER_SECOND;
    f.fuel.count -= burn;
    if (f.fuel.count < 1e-8) f.fuel.count = 0;
    f.burnedWood += burn;
    f.burnTime += t;
    // Charcoal by-product — always, whether or not ore is present.
    f.charcoalProgress += burn * FURNACE_CHARCOAL_PER_WOOD;
    const wholeChar = Math.floor(f.charcoalProgress + 1e-7);
    if (wholeChar > 0) {
      if (!furnaceOutputCanAccept(f, 'charcoal', wholeChar)) {
        // Roll this tiny slice back; the furnace will pause next iteration.
        f.fuel.count += burn; f.burnedWood -= burn; f.burnTime -= t; f.charcoalProgress -= burn * FURNACE_CHARCOAL_PER_WOOD;
        f.blocked = true; f.stopReason = 'output full'; break;
      }
      f.charcoalProgress -= wholeChar;
      addFurnaceOutput(f, 'charcoal', wholeChar);
      f.produced.charcoal += wholeChar;
    }
    if (active.length) {
      const share = t / active.length;
      for (const id of active) {
        const recipe = FURNACE_RECIPES[id];
        f.smeltProgress[id] += share;
        while (f.smeltProgress[id] >= recipe.burnSecondsPerItem - 1e-7 && furnaceOreCount(f, id) > 0) {
          if (!furnaceOutputCanAccept(f, recipe.output, 1)) break;
          f.smeltProgress[id] -= recipe.burnSecondsPerItem;
          takeFurnaceOre(f, id);
          addFurnaceOutput(f, recipe.output, 1);
          f.produced[recipe.output]++;
        }
      }
    }
    remaining -= t;
    if (f.fuel.count <= 0) { f.fuel.count = 0; f.on = false; f.stopReason = 'out of wood'; break; }
  }
  // Normalise tiny floating-point crumbs at exact event boundaries.
  if (Math.abs(f.fuel.count) < 1e-7) f.fuel.count = 0;
  if (Math.abs(f.charcoalProgress) < 1e-7) f.charcoalProgress = 0;
  for (const id of FURNACE_ORE_KINDS) if (Math.abs(f.smeltProgress[id]) < 1e-9) f.smeltProgress[id] = 0;
  return f;
}

function tickFurnaces(dt) {
  const burningFurnaces = [];
  for (const f of FURNACES) {
    if (f.on && f.fuel.count <= 0) f.on = false;
    // While connected, the server owns furnace time and sends authoritative
    // state updates; local simulation is only for offline solo play.
    if (dt > 0 && f.on && !(MP && MP.online)) simulateFurnace(f, dt);
    const burning = f.on && f.fuel.count > 0;
    updateFurnaceFire(f.model.parts, burning, dt);
    if (burning) burningFurnaces.push(f);
  }
  // Feed the nearest burning furnaces into the permanent light pool. The pool
  // always has the same lights in the scene; only their position/intensity
  // changes, which never invalidates a shader program.
  if (burningFurnaces.length > 1) {
    burningFurnaces.sort((a, b) =>
      ((a.x - pos.x) ** 2 + (a.z - pos.z) ** 2) - ((b.x - pos.x) ** 2 + (b.z - pos.z) ** 2));
  }
  for (let i = 0; i < furnaceLightPool.length; i++) {
    const light = furnaceLightPool[i], f = burningFurnaces[i];
    if (!f) { light.intensity = 0; light.position.set(0, -1000, 0); continue; }
    const off = f.model.parts.light;
    const sy = Math.sin(f.yaw || 0), cy = Math.cos(f.yaw || 0);
    light.position.set(f.x + sy * 0.57, f.base + 0.43, f.z + cy * 0.57);
    light.intensity = off ? off.intensity : 0;
  }
  if (furnaceOpen) renderFurnaceUI();
}

function furnaceToggle(rec, force) {
  if (!rec || rec.type !== 'furnace') return false;
  const want = force === undefined ? !rec.on : !!force;
  if (want) {
    if (rec.fuel.id !== 'wood' || rec.fuel.count <= 0) return false;
    rec.on = true; rec.stopReason = null; rec.blocked = false;
  } else rec.on = false;
  updateFurnaceFire(rec.model.parts, rec.on && rec.fuel.count > 0, 0);
  if (furnaceOpenRec === rec) renderFurnaceUI();
  if (MP && !applyingRemote) MP.publishFurnace(rec);
  return rec.on;
}

function buildDoorModel(ghost) {
  const root = new THREE.Group();
  root.name = ghost ? 'door-ghost' : 'door';
  const pivot = new THREE.Group();
  pivot.name = 'door-hinge';
  pivot.position.x = DOOR_HINGE_X;
  root.add(pivot);
  root.userData.hinge = pivot;
  const meshes = [];
  const mat = (m) => ghost ? buildGhostMat : m;
  const addBox = (w, h, d, x, y, z, m, rz = 0) => {
    const mesh = new THREE.Mesh(unitBox, mat(m));
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    mesh.rotation.z = rz;
    pivot.add(mesh);
    meshes.push(mesh);
    return mesh;
  };
  // Five vertical boards make up the leaf.
  const boards = 5, gap = 0.014;
  const bw = (DOOR_PANEL_W - gap * (boards - 1)) / boards;
  for (let i = 0; i < boards; i++) {
    addBox(bw, DOOR_PANEL_H, DOOR_PANEL_T, i * (bw + gap) + bw / 2, DOOR_PANEL_H / 2 + 0.03, 0,
      i % 2 ? doorWoodDarkMat : doorWoodMat);
  }
  // A dark ledger at the top and bottom plus a diagonal brace.
  addBox(DOOR_PANEL_W, 0.16, 0.125, DOOR_PANEL_W / 2, 0.25, 0, doorWoodDarkMat);
  addBox(DOOR_PANEL_W, 0.16, 0.125, DOOR_PANEL_W / 2, DOOR_PANEL_H - 0.19, 0, doorWoodDarkMat);
  const braceLen = Math.hypot(DOOR_PANEL_W - 0.24, DOOR_PANEL_H - 0.46);
  addBox(braceLen, 0.12, 0.125, DOOR_PANEL_W / 2, DOOR_PANEL_H / 2 + 0.03, 0, doorWoodDarkMat,
    Math.atan2(DOOR_PANEL_H - 0.46, DOOR_PANEL_W - 0.24));
  // Three black iron strap hinges on the pivot edge.
  for (const y of [0.38, 1.09, 1.80]) {
    addBox(0.28, 0.09, 0.13, 0.14, y, 0, doorIronMat);
  }
  // Brass knob and backplate on both faces, near the free edge.
  for (const side of [-1, 1]) {
    addBox(0.11, 0.25, 0.03, DOOR_PANEL_W - 0.17, 1.05, side * (DOOR_PANEL_T / 2 + 0.012), doorBrassMat);
    const knob = new THREE.Mesh(doorKnobGeo, mat(doorBrassMat));
    knob.position.set(DOOR_PANEL_W - 0.17, 1.05, side * (DOOR_PANEL_T / 2 + 0.06));
    pivot.add(knob);
    meshes.push(knob);
  }
  return { root, pivot, meshes };
}

// ---- Ladder: a second deployable kind ------------------------------------
// Mounted upright on the vertical face of a building mesh. Local +Y is world
// up, local +Z points outward from the wall into the air, local X runs across
// the wall. The same record drives both the visible rails/rungs and the
// invisible movement zone along the ladder's length.
const LADDER_W = 0.72;
const LADDER_H = 3.05;       // pokes slightly above a 3 m wall top to ease dismount
const LADDER_STANDOFF = 0.006;
const LADDER_BOTTOM_GAP = 0.04;
const LADDER_CLIMB_JOIN_TOL = 0.03; // aim at least this far above a lower ladder's top to stack on it
const LADDER_VOL_MIN_Z = 0.012, LADDER_VOL_MAX_Z = 0.132;
const LADDER_ZONE_HALF_WIDTH = LADDER_W / 2 + PLAYER_RADIUS * 0.5; // 0.66 m each side of centre
const LADDER_ZONE_DEPTH = PLAYER_RADIUS + 0.18;                   // 0.78 m out from the wall surface
const LADDER_ZONE_BELOW = 0.10;                                   // include feet at floor/base level for boarding
const LADDER_MOVE_SPEED = 1.1;    // m/s slow molasses-speed movement in the zone
const LADDER_VISCOSITY = 14;      // 1/s response: heavy damping while climbing, not while launching
const LADDER_JUMP_SPEED = 7.5;   // m/s initial brief jolt: straight up with Space alone, else along the look-relative held direction
const LADDER_JUMP_TAIL = 1.35;   // diagnostic launch flag clears once the decaying jolt reaches normal slow-climb scale
const ladderRailMat = new THREE.MeshStandardMaterial({ color: 0x8c5a2f, roughness: 0.9 });
const ladderRungMat = new THREE.MeshStandardMaterial({ color: 0xc08f58, roughness: 0.88 });
capFog(ladderRailMat); capFog(ladderRungMat);

function buildLadderModel(ghost) {
  const root = new THREE.Group();
  root.name = ghost ? 'ladder-ghost' : 'ladder';
  const meshes = [];
  const mat = (m) => ghost ? buildGhostMat : m;
  const addBox = (w, h, d, x, y, z, m) => {
    const mesh = new THREE.Mesh(unitBox, mat(m));
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    root.add(mesh);
    meshes.push(mesh);
    return mesh;
  };
  const railW = 0.075;
  for (const side of [-1, 1]) {
    addBox(railW, LADDER_H, 0.08, side * (LADDER_W / 2 - railW / 2), LADDER_H / 2, 0.055, ladderRailMat);
  }
  const rungs = 10;
  for (let i = 0; i < rungs; i++) {
    const y = 0.26 + i * ((LADDER_H - 0.52) / (rungs - 1));
    addBox(LADDER_W - railW * 2 + 0.065, 0.06, 0.06, 0, y, 0.095, ladderRungMat);
  }
  // Two dark wall brackets/ties behind the rails, visible through the rungs.
  for (const y of [0.2, LADDER_H - 0.17]) addBox(0.55, 0.055, 0.04, 0, y, 0.022, doorIronMat);
  return { root, meshes };
}

function ensureDeployGhost(kind) {
  if (!DEPLOY.ghost || DEPLOY.ghostKind !== kind) {
    if (DEPLOY.ghost) scene.remove(DEPLOY.ghost);
    if (kind === 'door') {
      DEPLOY.ghost = buildDoorModel(true).root;
    } else if (kind === 'ladder') {
      DEPLOY.ghost = buildLadderModel(true).root;
    } else if (kind === 'furnace') {
      DEPLOY.ghost = buildFurnaceModel({ ghost: true, ghostMat: buildGhostMat }).root;
    } else {
      DEPLOY.ghost = new THREE.Group();
      DEPLOY.ghostKind = '';
      scene.add(DEPLOY.ghost);
      return DEPLOY.ghost;
    }
    DEPLOY.ghostKind = kind;
    scene.add(DEPLOY.ghost);
  }
  return DEPLOY.ghost;
}

// The item currently held in the selected hotbar slot, when it is a
// deployable and gameplay (not inventory/options/build mode) owns input.
function heldDeployableId() {
  if (!hasPointerControl() || invOpen || optionsOpen || BUILD.mode === 'build') return null;
  const it = inv[HOTBAR_START + selected];
  if (!it || it.count <= 0 || vmId !== it.id) return null;
  const def = ITEMS[it.id];
  return def && def.category === 'deployable' ? it.id : null;
}

const _deployRay = new THREE.Raycaster();
const _deployCenter = new THREE.Vector2(0, 0);

// Door frames only: intersect the view ray with each doorway wall's plane and
// accept it only when the hit lies on that doorway piece's rectangular face.
// The door then snaps exactly to the frame's midpoint, base and yaw.
function doorCandidateForRay(ray) {
  let best = null;
  for (const p of BUILD.pieces) {
    if (p.type !== 'wall_doorway' || !p.d) continue;
    const d = p.d, yaw = d.yaw;
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const nx = sn, nz = cs; // wall's local +z normal in world space
    const denom = ray.direction.x * nx + ray.direction.z * nz;
    if (Math.abs(denom) < 1e-5) continue;
    const t = ((d.mid[0] - ray.origin.x) * nx + (d.mid[1] - ray.origin.z) * nz) / denom;
    if (t < 0.05 || t > DOOR_REACH) continue;
    const px = ray.origin.x + ray.direction.x * t;
    const py = ray.origin.y + ray.direction.y * t;
    const pz = ray.origin.z + ray.direction.z * t;
    const dx = px - d.mid[0], dz = pz - d.mid[1];
    const lx = dx * cs - dz * sn;
    const ly = py - d.base;
    if (Math.abs(lx) > BUILD_CELL / 2 + 0.03 || ly < -0.04 || ly > WALL_H + 0.04) continue;
    if (!best || t < best.t) best = { piece: p, t, lx, ly };
  }
  if (!best) return null;
  const p = best.piece, d = p.d;
  const occupied = DEPLOY.placed.some((q) => q.type === 'door' && q.hostId === p.id);
  return {
    type: 'door', hostId: p.id, valid: !occupied, reason: occupied ? 'occupied' : null,
    x: d.mid[0], z: d.mid[1], base: d.base, yaw: d.yaw,
    aim: { x: best.lx, y: best.ly, distance: best.t },
  };
}

// Oriented ladder footprint in XZ: local u runs across the wall, local d runs
// outward along the face normal. Returns a convex world-space quad.
function ladderFootprint(x, z, nx, nz, minD = LADDER_VOL_MIN_Z, maxD = LADDER_VOL_MAX_Z) {
  const tx = nz, tz = -nx, h = LADDER_W / 2;
  return [[-h, minD], [h, minD], [h, maxD], [-h, maxD]].map(([u, d]) =>
    [x + tx * u + nx * d, z + tz * u + nz * d]);
}
function colliderFootprint(c) {
  return [[-c.hx, -c.hz], [c.hx, -c.hz], [c.hx, c.hz], [-c.hx, c.hz]].map(([lx, lz]) =>
    [c.x + lx * c.cs + lz * c.sn, c.z - lx * c.sn + lz * c.cs]);
}

// True obstruction reason for a proposed upright ladder at root (x,y,z) with
// outward horizontal normal n. Tests its thin volume against terrain, every
// nearby solid collider, and already-placed ladders. Its own supporting wall
// lies behind the plane, outside the volume, so merely touching is allowed.
function ladderClippingReason(x, y, z, nx, nz) {
  const tx = nz, tz = -nx, top = y + LADDER_H;
  const rect = ladderFootprint(x, z, nx, nz);
  // Terrain poking into the rails/rungs at any depth across the ladder.
  for (const u of [-LADDER_W / 2, 0, LADDER_W / 2]) {
    for (const d of [0.02, 0.07, 0.125]) {
      const sx = x + tx * u + nx * d, sz = z + tz * u + nz * d;
      if (sampleTerrain(sx, sz) > y + 0.015) return 'blocked by terrain';
    }
  }
  for (const c of nearbyColliders(x, z)) {
    if (c.t === 4) {
      const cy0 = c.y0 !== undefined ? c.y0 : -Infinity, cy1 = c.y1 !== undefined ? c.y1 : Infinity;
      if (cy1 <= y + 0.01 || cy0 >= top - 0.01) continue;
      if (polysOverlap(rect, colliderFootprint(c))) return 'blocked';
    } else if (c.t === 5) {
      if (c.y0 !== undefined && (c.y1 <= y + 0.01 || c.y0 >= top - 0.01)) continue;
      if (polysOverlap(rect, c.poly)) return 'blocked';
    } else if (c.t === 2) {
      if (!c.alive || !c.poly) continue;
      if (polysOverlap(rect, c.poly)) return 'blocked';
    } else if (c.t === 3) {
      if (!c.levels) continue;
      for (const lv of c.levels) {
        if (lv.y < y - 0.25 || lv.y > top + 0.25) continue;
        if (polysOverlap(rect, lv.poly)) return 'blocked';
      }
    } else if (c.t === 0) {
      if (c.r <= 0 || (c.topY !== undefined && c.topY <= y + 0.01)) continue;
      const dx = c.x - x, dz = c.z - z;
      const u = dx * tx + dz * tz, d = dx * nx + dz * nz;
      const du = THREE.MathUtils.clamp(u, -LADDER_W / 2, LADDER_W / 2);
      const dd = THREE.MathUtils.clamp(d, LADDER_VOL_MIN_Z, LADDER_VOL_MAX_Z);
      if ((u - du) * (u - du) + (d - dd) * (d - dd) < c.r * c.r) return 'blocked';
    }
  }
  // No stacking a second ladder through an existing one.
  for (const rec of DEPLOY.placed) {
    if (rec.type !== 'ladder') continue;
    if (top <= rec.base + 0.01 || y >= rec.base + LADDER_H - 0.01) continue;
    if (polysOverlap(rect, ladderFootprint(rec.x, rec.z, rec.normal.x, rec.normal.z))) return 'occupied';
  }
  return null;
}

// A ray hit on an upright rectangular building mesh can host a ladder on its
// vertical face. The ladder follows the hit horizontally (clamped so the whole
// width stays on that face), anchors at the face bottom, and uses the same yaw
// as the hit surface's outward normal.
function ladderCandidateForRay(ray) {
  camera.updateMatrixWorld(true);
  const groups = BUILD.pieces.map((p) => p.group);
  if (!groups.length) return null;
  const hits = _deployRay.intersectObjects(groups, true);
  let hit = null, piece = null;
  for (const h of hits) {
    if (h.distance > 8.0 || !h.face || !h.object || !h.object.isMesh) continue;
    if (h.object.userData.buildDetail) continue; // decorative overlay: the structural face behind hosts ladders
    if (h.object.material === buildMatGlass) continue; // glass cannot host a ladder; look through it
    hit = h;
    piece = BUILD.pieces.find((p) => { let o = h.object; while (o && o !== p.group) o = o.parent; return !!o; });
    break;
  }
  if (!hit || !piece) return null;
  const mesh = hit.object;
  // Only upright boxes are usable faces (walls, rectangular foundations...).
  if (mesh.geometry !== unitBox || Math.abs(mesh.rotation.x) > 1e-5 || Math.abs(mesh.rotation.z) > 1e-5) return null;
  const ln = hit.face.normal;
  if (Math.abs(ln.y) > 0.12) return null; // walking surface/top, not a vertical face
  const normal = ln.clone().transformDirection(mesh.matrixWorld);
  if (Math.abs(normal.y) > 0.06) return null;
  normal.y = 0; normal.normalize();
  const nx = normal.x, nz = normal.z;
  const tangent = new THREE.Vector3(nz, 0, -nx);
  const halfW = Math.abs(ln.x) > 0.9 ? Math.abs(mesh.scale.z) * 0.5 : Math.abs(mesh.scale.x) * 0.5;
  const center = mesh.getWorldPosition(new THREE.Vector3());
  const faceBottom = center.y - Math.abs(mesh.scale.y) * 0.5;
  const faceTop = center.y + Math.abs(mesh.scale.y) * 0.5;
  const hitOffset = (hit.point.x - center.x) * tangent.x + (hit.point.z - center.z) * tangent.z;
  const maxOffset = Math.max(0, halfW - LADDER_W / 2);
  const offset = THREE.MathUtils.clamp(hitOffset, -maxOffset, maxOffset);
  // Move from hit point to snapped lateral position; include outward standoff.
  let x = hit.point.x + tangent.x * (offset - hitOffset) + nx * LADDER_STANDOFF;
  let z = hit.point.z + tangent.z * (offset - hitOffset) + nz * LADDER_STANDOFF;
  let base = faceBottom + LADDER_BOTTOM_GAP;
  // Stacking: when the aim is on a wall storey above a ladder already on this
  // same face, the new ladder continues from the top of the highest one below.
  // Aligning it laterally makes the pair one seamless climb (no overlap that
  // would wrongly read as "occupied"). Aiming alongside the existing ladder
  // within its width also snaps directly above it; aiming at the ladder's own
  // storey keeps the normal occupied check below.
  let stackTop = -Infinity;
  for (const rec of DEPLOY.placed) {
    if (rec.type !== 'ladder') continue;
    if (rec.normal.x * nx + rec.normal.z * nz < 0.9995) continue;
    const dx = rec.x - x, dz = rec.z - z;
    const planeDist = dx * nx + dz * nz;
    const lateral = dx * tangent.x + dz * tangent.z;
    if (Math.abs(planeDist) > 0.03 || Math.abs(lateral) > LADDER_W * 0.6) continue;
    const top = rec.base + LADDER_H;
    if (hit.point.y < top - LADDER_CLIMB_JOIN_TOL) continue; // aiming at/under this ladder, not above it
    if (top > stackTop) { stackTop = top; x = rec.x; z = rec.z; }
  }
  if (stackTop > base) base = stackTop;
  const yaw = Math.atan2(nx, nz);
  const widthOK = halfW * 2 >= LADDER_W - 1e-4;
  // Most of the ladder must be backed by the wall face; its top may poke a
  // little above the wall (up to 35 cm) so it can reach over a wall top.
  const heightOK = faceTop - faceBottom >= LADDER_H - 0.35 + LADDER_BOTTOM_GAP + 0.005;
  let valid = widthOK && heightOK;
  let reason = !widthOK ? 'face too narrow' : !heightOK ? 'face too short' : null;
  const clip = valid ? ladderClippingReason(x, base, z, nx, nz) : null;
  if (clip) { valid = false; reason = clip; }
  return {
    type: 'ladder', hostId: piece.id, hostMesh: mesh.uuid, valid, reason,
    x, z, base, yaw, width: LADDER_W, height: LADDER_H, normal: { x: nx, z: nz }, tangent: { x: tangent.x, z: tangent.z },
    surface: { halfWidth: halfW, bottom: faceBottom, top: faceTop, hitOffset, offset },
  };
}

// ---- Furnace placement: third-of-a-tile lattice on foundations/floors -----
// Only horizontal top surfaces of a foundation_* or floor_* piece are valid.
// Square tiles expose a 3 x 3 lattice (local offsets -1, 0, +1 m, pitch 1 m):
// nine furnaces fit in one 1x1 room cell. A triangular tile accepts the one
// position where the 1 m kiln fits: its centroid.
function furnaceCandidateForRay(ray) {
  camera.updateMatrixWorld(true);
  const supports = BUILD.pieces.filter((p) => p.d && p.d.poly && (IS_FOUND(p.type) || IS_FLOOR(p.type)));
  if (!supports.length) return null;
  _deployRay.set(ray.origin, ray.direction);
  // Cast against every building piece so aiming at a wall/stair cannot place
  // "through" it onto a slab hidden behind. Existing furnaces are deliberately
  // not blockers: the 3x3 lattice must stay placeable from one viewpoint even
  // when nearer kilns stand between the player and the back row.
  const hits = _deployRay.intersectObjects(BUILD.pieces.map((p) => p.group), true);
  for (const hit of hits) {
    if (hit.distance > FURNACE_REACH) break;
    if (!hit.object || !hit.object.isMesh) continue;
    let owner = hit.object, piece = null;
    while (owner) { piece = BUILD.pieces.find((p) => p.group === owner) || null; if (piece) break; owner = owner.parent; }
    if (!piece) continue;
    if (!supports.includes(piece)) return null; // first visible build surface is not a foundation/floor
    // Must be hit on the walkable top (small grout/trim relief is accepted),
    // never the side or underside of the slab.
    if (hit.point.y < piece.maxY - 0.035 || hit.point.y > piece.maxY + 0.16) continue;
    const d = piece.d;
    let x, z;
    if (piece.type === 'foundation_sq' || piece.type === 'floor_sq') {
      const cs = Math.cos(d.yaw), sn = Math.sin(d.yaw);
      const dx = hit.point.x - d.cx, dz = hit.point.z - d.cz;
      const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
      const u = THREE.MathUtils.clamp(Math.round(lx / FURNACE_GRID), -1, 1) * FURNACE_GRID;
      const v = THREE.MathUtils.clamp(Math.round(lz / FURNACE_GRID), -1, 1) * FURNACE_GRID;
      x = d.cx + u * cs + v * sn;
      z = d.cz - u * sn + v * cs;
    } else {
      [x, z] = polyCentroid(d.poly);
    }
    if (!pointInPoly([x, z], d.poly)) continue;
    const occupied = DEPLOY.placed.some((q) => q.type === 'furnace' &&
      (q.x - x) * (q.x - x) + (q.z - z) * (q.z - z) < FURNACE_GRID * FURNACE_GRID - 1e-5);
    // Turn the firebox toward the player so the flames are visible on placing.
    const yaw = Math.atan2(pos.x - x, pos.z - z);
    return {
      type: 'furnace', valid: !occupied, reason: occupied ? 'occupied' : null,
      x, z, base: piece.maxY, top: piece.maxY, yaw, width: FURNACE_WIDTH, height: FURNACE_HEIGHT,
      hostId: piece.id, supportId: piece.id, supportType: piece.type, snappedLocal: piece.type === 'foundation_sq' || piece.type === 'floor_sq',
    };
  }
  return null;
}

function deployCandidateFor(kind, ray) {
  if (kind === 'door') return doorCandidateForRay(ray);
  if (kind === 'ladder') return ladderCandidateForRay(ray);
  if (kind === 'furnace') return furnaceCandidateForRay(ray);
  return null;
}

function addDoorCollider(door) {
  const c = door.collider;
  if (door.colliderActive) return;
  c.x = door.x; c.z = door.z; c.cs = Math.cos(door.yaw); c.sn = Math.sin(door.yaw);
  door.colliderActive = true;
  addCollider(c);
}

function removeDoorCollider(door) {
  if (!door.colliderActive) return;
  removeCollider(door.collider);
  door.colliderActive = false;
}

function toggleDoor(door) {
  if (door.open && door.openT === 1) {
    door.open = false; // start closing
    if (MP && !applyingRemote) MP.publishDoor(door);
    return;
  }
  if (!door.open && door.openT === 0) {
    door.open = true; // start opening; the leaf no longer blocks the way
    removeDoorCollider(door);
    if (MP && !applyingRemote) MP.publishDoor(door);
    return;
  }
  // Reversing part-way through a swing: head back from the current angle.
  door.open = !door.open;
  if (door.open) removeDoorCollider(door);
  if (MP && !applyingRemote) MP.publishDoor(door);
}

function updateDoor(door, dt) {
  const target = door.open ? 1 : 0;
  if (door.openT === target) return;
  const step = dt / DOOR_ANIM_TIME;
  door.openT = door.open ? Math.min(1, door.openT + step) : Math.max(0, door.openT - step);
  door.angle = -DOOR_OPEN_ANGLE * door.openT;
  door.pivot.rotation.y = door.angle;
  if (!door.open && door.openT === 0) addDoorCollider(door);
}

function placeDoor(cand) {
  const frame = BUILD.pieces.find((p) => p.id === cand.hostId && p.type === 'wall_doorway');
  if (!frame) return null;
  const model = buildDoorModel(false);
  model.root.position.set(cand.x, cand.base, cand.z);
  model.root.rotation.y = cand.yaw;
  deployGroup.add(model.root);
  const door = {
    id: DEPLOY.nextId++, type: 'door', hostId: frame.id,
    group: model.root, pivot: model.pivot, meshes: model.meshes,
    x: cand.x, z: cand.z, base: cand.base, yaw: cand.yaw,
    open: false, openT: 0, angle: 0, animDuration: DOOR_ANIM_TIME,
    colliderActive: false,
    collider: { t: 4, x: cand.x, z: cand.z, cs: Math.cos(cand.yaw), sn: Math.sin(cand.yaw),
      hx: DOOR_PANEL_W / 2, hz: DOOR_PANEL_T / 2, y0: cand.base + 0.03, y1: cand.base + DOOR_PANEL_H + 0.03, door: true },
  };
  model.root.userData.deploy = door;
  addDoorCollider(door);
  DEPLOY.placed.push(door);
  if (MP && !applyingRemote) MP.publishDeployAdd(door);
  return door;
}

function placeLadder(cand) {
  const host = BUILD.pieces.find((p) => p.id === cand.hostId);
  if (!host) return null;
  const model = buildLadderModel(false);
  model.root.position.set(cand.x, cand.base, cand.z);
  model.root.rotation.y = cand.yaw;
  deployGroup.add(model.root);
  const ladder = {
    id: DEPLOY.nextId++, type: 'ladder', hostId: host.id,
    group: model.root, meshes: model.meshes,
    x: cand.x, z: cand.z, base: cand.base, yaw: cand.yaw,
    normal: { x: cand.normal.x, z: cand.normal.z }, tangent: { x: cand.tangent.x, z: cand.tangent.z },
    height: LADDER_H, width: LADDER_W,
  };
  model.root.userData.deploy = ladder;
  DEPLOY.placed.push(ladder);
  if (MP && !applyingRemote) MP.publishDeployAdd(ladder);
  return ladder;
}

// Clay furnace collider: a solid of revolution matching the rendered pot's
// lathe silhouette (wide belly, narrowing shoulder/neck, rounded crown top).
// Absolute heights let the generic radial-profile helpers resolve against the
// player's feet/head band wherever the kiln sits (ground, foundation, floor).
function makeFurnaceCollider(x, z, base) {
  const last = FURNACE_BODY_PROFILE.length - 1;
  const radialProfile = FURNACE_BODY_PROFILE.map(([r, dy], i) =>
    ({ r, y: base + (i === last ? FURNACE_HEIGHT : dy) }));
  return {
    t: 0, x, z, r: FURNACE_COLLIDER_RADIUS, topY: base + FURNACE_HEIGHT,
    baseY: base, furnace: true, radialProfile,
  };
}

function placeFurnace(cand) {
  const host = BUILD.pieces.find((p) => p.id === cand.supportId && p.d && (IS_FOUND(p.type) || IS_FLOOR(p.type)));
  if (!host) return null;
  if (DEPLOY.placed.some((q) => q.type === 'furnace' &&
      (q.x - cand.x) ** 2 + (q.z - cand.z) ** 2 < FURNACE_GRID * FURNACE_GRID - 1e-5)) return null;
  const model = buildFurnaceModel({ scale: 1 });
  const root = model.root;
  root.position.set(cand.x, cand.base, cand.z);
  root.rotation.set(0, cand.yaw, 0);
  deployGroup.add(root);
  const rec = {
    id: DEPLOY.nextId++, type: 'furnace', hostId: host.id, supportId: host.id,
    group: root, model, meshes: model.meshes,
    x: cand.x, z: cand.z, base: cand.base, top: cand.base, yaw: cand.yaw,
    width: FURNACE_WIDTH, height: FURNACE_HEIGHT, supportType: host.type,
    on: false, // user power state; needs wood and turns itself off when empty
    fuel: { id: 'wood', count: 0 }, // one stack, 1000 max
    ore: [null, null],              // two independent stacks of any smeltable ore
    output: [null, null, null],     // three take-only stacks (products + charcoal)
    burnedWood: 0, burnTime: 0,
    charcoalProgress: 0,
    smeltProgress: { metal_ore: 0, sulfur_ore: 0, high_quality_metal_ore: 0 },
    produced: { metal: 0, high_quality_metal: 0, sulfur: 0, charcoal: 0 },
    blocked: false, stopReason: null, colliderActive: true,
    collider: makeFurnaceCollider(cand.x, cand.z, cand.base),
  };
  Object.defineProperties(rec, {
    wood: { enumerable: true, get() { return this.fuel.count; }, set(v) { this.fuel.count = Math.max(0, Math.min(FURNACE_WOOD_CAPACITY, Number(v) || 0)); } },
    burning: { enumerable: true, get() { return this.on && this.fuel.count > 0; } },
  });
  root.userData.deploy = rec; root.userData.furnace = rec;
  addCollider(rec.collider);
  DEPLOY.placed.push(rec);
  FURNACES.push(rec);
  updateFurnaceFire(model.parts, false, 0);
  if (MP && !applyingRemote) MP.publishDeployAdd(rec);
  return rec;
}

function removeDeployable(rec) {
  if (rec.type === 'door') removeDoorCollider(rec);
  if (rec.type === 'furnace') {
    if (rec.colliderActive) { removeCollider(rec.collider); rec.colliderActive = false; }
    const fi = FURNACES.indexOf(rec); if (fi >= 0) FURNACES.splice(fi, 1);
    updateFurnaceFire(rec.model.parts, false, 0);
    if (furnaceOpenRec === rec) closeFurnace();
  }
  deployGroup.remove(rec.group);
  const i = DEPLOY.placed.indexOf(rec);
  if (i >= 0) DEPLOY.placed.splice(i, 1);
  if (MP && !applyingRemote) MP.publishDeployRemove(rec);
}

// A building piece that is removed takes anything deployed on it with it.
function removeDeployablesOnHost(hostId) {
  for (const rec of DEPLOY.placed.slice()) if (rec.hostId === hostId) removeDeployable(rec);
}

// E interaction: the nearest door leaf under the crosshair within reach. An
// open leaf has swung out of the doorway, so also accept the closed-leaf
// footprint in the frame: looking at the doorway still operates its door.
function tryToggleDoor() {
  camera.updateMatrixWorld(true);
  _deployRay.setFromCamera(_deployCenter, camera);
  let best = null, bestDist = DOOR_REACH;
  for (const rec of DEPLOY.placed) {
    if (rec.type !== 'door') continue;
    let dist = Infinity;
    rec.group.updateMatrixWorld(true);
    const hits = _deployRay.intersectObject(rec.group, true);
    for (const h of hits) if (h.distance < dist) dist = h.distance;
    // Virtual closed leaf: ray/plane hit inside the panel rectangle.
    const ray = _deployRay.ray, cs = Math.cos(rec.yaw), sn = Math.sin(rec.yaw);
    const nx = sn, nz = cs;
    const denom = ray.direction.x * nx + ray.direction.z * nz;
    if (Math.abs(denom) > 1e-5) {
      const t = ((rec.x - ray.origin.x) * nx + (rec.z - ray.origin.z) * nz) / denom;
      if (t > 0.05 && t < dist) {
        const dx = ray.origin.x + ray.direction.x * t - rec.x;
        const dz = ray.origin.z + ray.direction.z * t - rec.z;
        const lx = dx * cs - dz * sn;
        const ly = ray.origin.y + ray.direction.y * t - rec.base;
        if (Math.abs(lx) <= DOOR_PANEL_W / 2 + 0.02 && ly >= 0 && ly <= DOOR_PANEL_H + 0.03) dist = t;
      }
    }
    if (dist <= bestDist) { bestDist = dist; best = rec; }
  }
  if (!best) return false;
  toggleDoor(best);
  return true;
}

// ---- Furnace GUI, inventory transfers, and hold-E radial ------------------
const furnaceEl = document.getElementById('furnace-ui');
const furnaceStateEl = document.getElementById('furnace-state');
const furnaceWoodReadout = document.getElementById('furnace-wood-readout');
const furnaceBurnReadout = document.getElementById('furnace-burn-readout');
const furnaceToggleBtn = document.getElementById('furnace-toggle');
const furnaceTakeBtn = document.getElementById('furnace-take');
const furnaceSlotEls = Array.from(document.querySelectorAll('.furnace-slot'));
const furnaceRadialEl = document.getElementById('furnace-radial');
const furnaceRadialSub = document.getElementById('furnace-radial-sub');
const furnaceRadialAction = document.getElementById('furnace-radial-fr-action');
const furnaceRadialPickup = document.getElementById('furnace-radial-fr-pickup');
const furnaceRadialActionLabel = document.getElementById('furnace-radial-action-label');

function inventoryFreeFor(id) {
  const max = ITEMS[id].stack || 1;
  let free = 0;
  for (const s of inv) { if (!s) free += max; else if (s.id === id) free += Math.max(0, max - s.count); }
  return free;
}

function paintFurnaceSlot(el, stack) {
  const icon = el.querySelector('.f-icon'), count = el.querySelector('.f-count');
  if (stack && stack.count > 0) {
    const def = ITEMS[stack.id];
    icon.style.backgroundImage = 'url("' + def.iconUrl + '")';
    count.textContent = 'x' + Math.floor(stack.count + 1e-9);
    el.dataset.item = stack.id;
    el.title = def.name + ' ×' + Math.floor(stack.count + 1e-9);
  } else {
    icon.style.backgroundImage = ''; count.textContent = ''; el.dataset.item = ''; el.title = '';
  }
}

function renderFurnaceUI() {
  const f = furnaceOpenRec;
  if (!furnaceOpen) return;
  if (!f) { closeFurnace(); return; }
  const burning = f.on && f.fuel.count > 0;
  furnaceStateEl.textContent = f.on ? (f.blocked ? 'STOKED' : 'ON') : 'OFF';
  furnaceStateEl.classList.toggle('on', !!f.on);
  const woodShown = Math.floor(f.fuel.count + 1e-9);
  furnaceWoodReadout.innerHTML = 'Wood <b>' + woodShown + '</b> / ' + FURNACE_WOOD_CAPACITY;
  const secs = furnaceSecondsOfFuel(f);
  const whole = Math.max(0, Math.floor(secs + 1e-6));
  const mm = Math.floor(whole / 60), ss = whole % 60;
  furnaceBurnReadout.textContent = f.blocked && f.on ? 'Output full — clear a stack'
    : (burning ? 'Burning · ' : '') + mm + 'm ' + String(ss).padStart(2, '0') + 's of fuel remaining';
  furnaceToggleBtn.textContent = f.on ? 'Turn Off' : 'Turn On';
  furnaceToggleBtn.disabled = !f.on && !(f.fuel.id === 'wood' && f.fuel.count > 0);
  furnaceToggleBtn.title = furnaceToggleBtn.disabled ? 'Add wood first' : '';
  furnaceTakeBtn.disabled = !f.output.some((s) => s && s.count > 0);
  for (const el of furnaceSlotEls) {
    const kind = el.dataset.furnaceSlot, i = Number(el.dataset.index);
    const stack = kind === 'fuel' ? f.fuel : kind === 'ore' ? f.ore[i] : f.output[i];
    paintFurnaceSlot(el, stack);
  }
}

function startFurnaceDrag(rec, kind, index, el) {
  const stack = kind === 'fuel' ? rec.fuel : kind === 'ore' ? rec.ore[index] : rec.output[index];
  if (!stack || stack.count <= 0) return;
  drag = { furnace: rec, kind, index };
  el.classList.add('drag-src');
  ghostEl.style.backgroundImage = 'url("' + ITEMS[stack.id].iconUrl + '")';
  ghostEl.style.display = 'block';
}

function withdrawFurnaceStack(src, invIndex) {
  const rec = src.furnace, kind = src.kind, index = src.index;
  if (!rec || rec.type !== 'furnace' || !Number.isInteger(invIndex) || invIndex < 0 || invIndex >= inv.length) return false;
  let stack;
  if (kind === 'fuel') stack = rec.fuel;
  else if (kind === 'ore') stack = rec.ore[index];
  else if (kind === 'output') stack = rec.output[index];
  if (!stack || stack.count <= 0) return false;
  const dst = inv[invIndex], max = ITEMS[stack.id].stack || 1;
  if (dst && dst.id !== stack.id) return false;
  const room = dst ? Math.max(0, max - dst.count) : max;
  // Fuel burns continuously, so its stack may have a partial unit left from
  // the fuel currently being consumed. Only whole wood units can move into
  // the player's normal (integer-count) inventory stacks; the partial burning
  // unit stays in the firebox until burnt or the player leaves it behind.
  const take = kind === 'fuel' ? Math.min(Math.floor(stack.count + 1e-9), room) : Math.min(stack.count, room);
  if (take <= 0) return false;
  if (dst) dst.count += take; else inv[invIndex] = { id: stack.id, count: take };
  stack.count -= take;
  if (kind === 'fuel') {
    // Taking the stack takes every whole unit; a leftover sub-unit of the
    // currently burning log cannot be placed in inventory, so finish that
    // partial unit instead of leaving an invisible fraction in the firebox.
    if (stack.count < 1 - 1e-9) stack.count = 0;
  }
  else if (stack.count <= 0) { if (kind === 'ore') rec.ore[index] = null; else rec.output[index] = null; }
  if (rec.fuel.count <= 0 && rec.on) { rec.fuel.count = 0; rec.on = false; }
  renderSlots(); renderFurnaceUI();
  if (MP && !applyingRemote) MP.publishFurnace(rec);
  return true;
}

function depositInventorySlotToFurnace(srcSlot, fEl) {
  const rec = furnaceOpenRec;
  const item = inv[srcSlot];
  if (!rec || !item || !furnaceOpen) return false;
  const kind = fEl.dataset.furnaceSlot, index = Number(fEl.dataset.index);
  if (!furnaceSlotAccepts(kind, item.id)) return false; // wrong fuel/ore or any deposit to output
  let dst, take;
  if (kind === 'fuel') {
    if (item.id !== 'wood') return false;
    take = Math.min(item.count, Math.floor(MAX_STACK - rec.fuel.count + 1e-9));
    if (take <= 0) return false;
    rec.fuel.count += take; rec.fuel.id = 'wood';
  } else if (kind === 'ore' && index >= 0 && index < rec.ore.length) {
    if (!isFurnaceOre(item.id)) return false;
    dst = rec.ore[index];
    if (dst && dst.id !== item.id) return false; // deposit into the other ore slot instead
    take = Math.min(item.count, dst ? MAX_STACK - dst.count : MAX_STACK);
    if (take <= 0) return false;
    if (!dst) { dst = rec.ore[index] = { id: item.id, count: 0 }; }
    dst.count += take;
  } else return false;
  item.count -= take; if (item.count <= 0) inv[srcSlot] = null;
  renderSlots(); renderFurnaceUI();
  if (MP && !applyingRemote) MP.publishFurnace(rec);
  return true;
}

function collectFurnaceOutputs(rec) {
  if (!rec || rec.type !== 'furnace') return 0;
  let total = 0;
  for (let i = 0; i < rec.output.length; i++) {
    const stack = rec.output[i];
    if (!stack || stack.count <= 0) continue;
    const take = Math.min(stack.count, inventoryFreeFor(stack.id));
    if (take <= 0) continue;
    const before = stack.count;
    addItem(stack.id, take); // count is guaranteed to fit, so only a whole stack move happens
    const moved = before - (stack.count - take);
    stack.count -= take; total += take;
    if (stack.count <= 0) rec.output[i] = null;
  }
  renderSlots(); if (furnaceOpen) renderFurnaceUI();
  if (total > 0 && MP && !applyingRemote) MP.publishFurnace(rec);
  return total;
}

for (const el of furnaceSlotEls) {
  el.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const f = furnaceOpenRec; if (!f || !furnaceOpen) return;
    const kind = el.dataset.furnaceSlot, index = Number(el.dataset.index);
    const stack = kind === 'fuel' ? f.fuel : kind === 'ore' ? f.ore[index] : f.output[index];
    if (stack && stack.count > 0) startFurnaceDrag(f, kind, index, el);
  });
}
furnaceToggleBtn.addEventListener('click', () => {
  const f = furnaceOpenRec; if (!f) return;
  furnaceToggle(f);
  renderFurnaceUI();
});
furnaceTakeBtn.addEventListener('click', () => { collectFurnaceOutputs(furnaceOpenRec); });

function furnaceUnderCrosshair(maxDist = 5.5) {
  camera.updateMatrixWorld(true);
  _deployRay.setFromCamera(_deployCenter, camera);
  let best = null, bestDist = maxDist;
  for (const rec of FURNACES) {
    rec.group.updateMatrixWorld(true);
    const hits = _deployRay.intersectObject(rec.group, true);
    for (const h of hits) if (h.distance < bestDist && h.object && h.object.isMesh) { bestDist = h.distance; best = rec; }
  }
  return best;
}

function openFurnace(rec) {
  if (!rec || rec.type !== 'furnace') return false;
  if (furnaceOpen || backpackOpen || optionsOpen || invOpen || BUILD.mode === 'build' || BUILD.radialOpen) return false;
  setSoftLock(false);
  furnaceOpen = true; furnaceOpenRec = rec;
  document.body.classList.add('furnace-open');
  furnaceEl.classList.add('open'); furnaceEl.setAttribute('aria-hidden', 'false');
  // Show the normal inventory grid next to the workbench for drag-and-drop.
  upperEl.classList.add('open'); titleEl.classList.add('open');
  for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space']) keys[k] = false;
  primaryHeld = false;
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  locked = false;
  syncOverlay(); renderFurnaceUI();
  return true;
}

function closeFurnace(relock = true) {
  if (!furnaceOpen) return;
  furnaceOpen = false; furnaceOpenRec = null;
  document.body.classList.remove('furnace-open');
  furnaceEl.classList.remove('open'); furnaceEl.setAttribute('aria-hidden', 'true');
  if (!invOpen) { upperEl.classList.remove('open'); titleEl.classList.remove('open'); }
  if (drag) { endDragVisuals(); drag = null; }
  if (relock) requestLock();
  syncOverlay();
}

function tryOpenFurnace() {
  const rec = furnaceUnderCrosshair();
  if (!rec) return false;
  return openFurnace(rec);
}

// ---- Furnace pickup, both from the radial and as an ordinary dropped item --
function spawnDroppedStack(id, count, x, z, baseY, yaw) {
  const mesh = buildItemMesh(id);
  const lift = itemRestLift(mesh);
  mesh.position.set(x, baseY + lift, z);
  mesh.rotation.order = 'YXZ';
  if (mesh.userData && mesh.userData.restUpright) mesh.rotation.set(0, yaw === undefined ? Math.random() * Math.PI * 2 : yaw, 0);
  else mesh.rotation.set(Math.PI / 2, Math.random() * Math.PI * 2, 0);
  scene.add(mesh);
  const rec = { id, count, mesh, vel: new THREE.Vector3(), sleeping: true };
  dropped.push(rec);
  if (MP && !applyingRemote) MP.publishDropAdd(rec);
  return rec;
}

function restoreFurnaceContents(items, x, z, baseY) {
  let dropN = 0;
  for (const [id, amount] of items) {
    if (!(amount > 0)) continue;
    let left = amount;
    const room = Math.min(left, inventoryFreeFor(id));
    if (room > 0) { addItem(id, room); left -= room; }
    while (left > 0) {
      const chunk = Math.min(left, ITEMS[id].stack || MAX_STACK);
      const a = dropN * 2.399963 + 0.7, rr = dropN === 0 ? 0 : 0.36 + (dropN % 3) * 0.11;
      spawnDroppedStack(id, chunk, x + Math.cos(a) * rr, z + Math.sin(a) * rr, baseY);
      left -= chunk; dropN++;
    }
  }
  renderSlots();
}

// Pick up from the hold-E radial. With room the furnace stack goes straight
// into the player's inventory; with no room the furnace itself becomes an
// upright dropped world item at its old position and is picked up with E just
// like every other dropped stack. Stored resources are never silently lost:
// each whole stack is returned to free inventory space, with any overflow
// dropped alongside as its own normal world stack.
function pickUpFurnace(rec) {
  if (!rec || rec.type !== 'furnace' || !DEPLOY.placed.includes(rec)) return { ok: false, reason: 'missing' };
  const x = rec.x, z = rec.z, baseY = rec.base, yaw = rec.yaw;
  const contents = [];
  const woodWhole = Math.floor(rec.fuel.count + 1e-6);
  if (woodWhole > 0) contents.push(['wood', woodWhole]);
  for (const s of rec.ore) if (s && s.count > 0) contents.push([s.id, s.count]);
  for (const s of rec.output) if (s && s.count > 0) contents.push([s.id, s.count]);
  if (furnaceOpenRec === rec) closeFurnace();
  if (inventoryFreeFor('furnace') >= 1) {
    addItem('furnace', 1);
    removeDeployable(rec);
    restoreFurnaceContents(contents, x, z, baseY);
    return { ok: true, pickedUp: true, dropped: false };
  }
  removeDeployable(rec);
  restoreFurnaceContents(contents, x, z, baseY);
  // Spawn the furnace itself last so it is the most recent dropped item at the
  // player's crosshair; any overflowing stacks lie beside it.
  const drop = spawnDroppedStack('furnace', 1, x, z, baseY, yaw);
  return { ok: true, pickedUp: false, dropped: true, drop };
}

// ---- Hold-E radial: two choices (dynamic power action + pick up) ----------
const FURNACE_HOLD_TIME = 0.32; // seconds before a held E turns into the radial

function updateFurnaceRadialUI() {
  const f = furnaceRadialRec;
  if (!f) return;
  const can = !!f.on || (f.fuel.id === 'wood' && f.fuel.count > 0);
  const label = f.on ? 'Turn Off' : can ? 'Turn On' : 'Needs Wood';
  furnaceRadialActionLabel.textContent = label;
  furnaceRadialAction.setAttribute('aria-label', label);
  furnaceRadialAction.classList.toggle('disabled', !can);
  furnaceRadialAction.setAttribute('aria-disabled', can ? 'false' : 'true');
  furnaceRadialSub.textContent = (f.on ? 'ON' : 'OFF') + ' · ' + Math.floor(f.fuel.count + 1e-9) + ' wood';
}

function updateFurnaceRadialHighlight() {
  if (!furnaceRadialOpen) return;
  const dx = mouse.x - window.innerWidth / 2, dy = mouse.y - window.innerHeight / 2;
  const hi = Math.hypot(dx, dy) > 66 ? (dy < 0 ? 0 : 1) : -1;
  furnaceRadialHi = hi;
  furnaceRadialAction.classList.toggle('hi', hi === 0);
  furnaceRadialPickup.classList.toggle('hi', hi === 1);
}

function openFurnaceRadial(rec) {
  if (!rec || rec.type !== 'furnace' || !DEPLOY.placed.includes(rec) || furnaceRadialOpen) return false;
  setSoftLock(false);
  furnaceRadialRec = rec; furnaceRadialOpen = true; furnaceRadialHi = -1;
  mouse.x = window.innerWidth / 2; mouse.y = window.innerHeight / 2;
  furnaceRadialEl.classList.add('open'); furnaceRadialEl.setAttribute('aria-hidden', 'false');
  updateFurnaceRadialUI(); updateFurnaceRadialHighlight();
  for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space']) keys[k] = false;
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  locked = false; syncOverlay();
  return true;
}

function closeFurnaceRadial(relock = true) {
  if (!furnaceRadialOpen) return;
  furnaceRadialOpen = false; furnaceRadialRec = null; furnaceRadialHi = -1;
  furnaceRadialEl.classList.remove('open'); furnaceRadialEl.setAttribute('aria-hidden', 'true');
  furnaceRadialAction.classList.remove('hi'); furnaceRadialPickup.classList.remove('hi');
  if (relock) { requestLock(); syncOverlay(); }
}

function applyFurnaceRadialAction(rec, index) {
  if (!rec || rec.type !== 'furnace' || !DEPLOY.placed.includes(rec)) return false;
  if (index === 0) return !!furnaceToggle(rec);
  if (index === 1) { pickUpFurnace(rec); return true; }
  return false;
}

function updateFurnaceHold(dt) {
  if (!furnaceHold) return;
  if (!furnaceHold.down) { furnaceHold = null; return; }
  if (!DEPLOY.placed.includes(furnaceHold.rec)) { if (furnaceRadialOpen) closeFurnaceRadial(false); furnaceHold = null; return; }
  if (!furnaceHold.active && !furnaceRadialOpen) {
    furnaceHold.t += dt;
    if (furnaceHold.t >= FURNACE_HOLD_TIME) {
      furnaceHold.active = true;
      openFurnaceRadial(furnaceHold.rec);
    }
  }
  if (furnaceRadialOpen) {
    updateFurnaceRadialHighlight();
    updateFurnaceRadialUI();
  }
}

document.addEventListener('keyup', (e) => {
  if (e.code !== 'KeyE' || !furnaceHold) return;
  const h = furnaceHold;
  if (h.active && furnaceRadialOpen) {
    updateFurnaceRadialHighlight();
    const hi = furnaceRadialHi, rec = furnaceRadialRec || h.rec;
    furnaceHold = null;
    closeFurnaceRadial();
    if (hi >= 0) applyFurnaceRadialAction(rec, hi);
  } else {
    furnaceHold = null;
    openFurnace(h.rec);
  }
});
for (const [el, idx] of [[furnaceRadialAction, 0], [furnaceRadialPickup, 1]]) {
  el.addEventListener('click', (e) => {
    if (!furnaceRadialOpen) return;
    e.preventDefault(); e.stopPropagation();
    const rec = furnaceRadialRec;
    furnaceHold = null;
    closeFurnaceRadial();
    applyFurnaceRadialAction(rec, idx);
  });
}
window.addEventListener('blur', () => {
  if (furnaceRadialOpen) closeFurnaceRadial(false);
  furnaceHold = null;
});

