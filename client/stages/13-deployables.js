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
const doorSteelMat = new THREE.MeshStandardMaterial({ color: 0x77848f, roughness: 0.46, metalness: 0.68 });
const doorSteelDarkMat = new THREE.MeshStandardMaterial({ color: 0x3d4852, roughness: 0.55, metalness: 0.62 });
const doorSteelLightMat = new THREE.MeshStandardMaterial({ color: 0xa3b0bc, roughness: 0.38, metalness: 0.72 });
const doorHqMat = new THREE.MeshStandardMaterial({ color: 0x2d3a47, roughness: 0.26, metalness: 0.85 });
const doorHqLightMat = new THREE.MeshStandardMaterial({ color: 0x9aadbd, roughness: 0.2, metalness: 0.9 });
const doorHqGoldMat = new THREE.MeshStandardMaterial({ color: 0xe2bc64, roughness: 0.22, metalness: 0.88 });
for (const m of [doorWoodMat, doorWoodDarkMat, doorIronMat, doorBrassMat, doorSteelMat, doorSteelDarkMat, doorSteelLightMat, doorHqMat, doorHqLightMat, doorHqGoldMat]) capFog(m);
const doorKnobGeo = new THREE.SphereGeometry(0.055, 12, 8);

// World container for placed deployables. The ghost lives separately and is
// rendered with the same translucent green/red material as building previews.
const deployGroup = new THREE.Group();
deployGroup.name = 'deployables';
scene.add(deployGroup);
const DEPLOY = {
  placed: [],       // deployed records (doors now, more kinds can share this list)
  nextId: 1,
  preview: null,    // current placement candidate descriptor, or null
  ghost: null,      // preview Group
  ghostKind: '',
  rotationQuarter: 0, // R-cycled 90-degree placement offset for furniture (chests + furnace)
};

// ---- Sleeping bag / Tool Cupboard shared constants -------------------------
// Dimensions, names and the protection radius live in shared/game-rules.js so
// the client model/collision/placement and the authoritative server agree.
const DEPLOYABLE_DIMS = globalThis.DustRules.DEPLOYABLE_DIMS;
const SLEEPING_BAG_DEFAULT_NAME = globalThis.DustRules.SLEEPING_BAG_DEFAULT_NAME;
const SLEEPING_BAG_NAME_MAX = globalThis.DustRules.SLEEPING_BAG_NAME_MAX;
const TOOL_CUPBOARD_RADIUS = globalThis.DustRules.TOOL_CUPBOARD_RADIUS;
const TOOL_CUPBOARD_MIN_SEPARATION = globalThis.DustRules.TOOL_CUPBOARD_MIN_SEPARATION;
const SLEEPING_BAG_SPEC = { shape: 'box', width: DEPLOYABLE_DIMS.sleeping_bag.width,
  depth: DEPLOYABLE_DIMS.sleeping_bag.depth, height: DEPLOYABLE_DIMS.sleeping_bag.height };
const TOOL_CUPBOARD_SPEC = { shape: 'box', width: DEPLOYABLE_DIMS.tool_cupboard.width,
  depth: DEPLOYABLE_DIMS.tool_cupboard.depth, height: DEPLOYABLE_DIMS.tool_cupboard.height };
// Hold-E gesture threshold shared by the sleeping bag and Tool Cupboard action
// wheels; the same "hold ~1/3 s to open, release to choose" cadence as the
// furnace (FURNACE_HOLD_TIME) and code lock (CODE_LOCK_HOLD_TIME).
const DEPLOY_HOLD_TIME = 0.32;
// Crosshair reach for the two hold-E interactions (raycast against the model).
const DEPLOY_E_REACH = 5.5;

// ---- Chests: dimensions, storage grids and world-model proportions ---------
// Free-placed storage furniture. Width runs along local X, depth along local Z
// and height up from the base. The reference sizes are deliberately a little
// smaller than an exact 1x1-room packing so a human can aim them with slack:
//   large: length + rotated depth = 1.50 + 0.84 = 2.34 m in a 2.75 m interior
//          (0.41 m spare), while one more unrotated chest never fits beside.
//   small: two along the back wall use 2 x 1.00 = 2.00 m, leaving 0.75 m; the
//          third only fits after a 90-degree turn (its depth is 0.58 m).
const CHEST_SPECS = {
  chest: { cols: 6, rows: 8, width: 1.50, depth: 0.84, height: 0.84, label: 'Chest' },
  small_chest: { cols: 6, rows: 3, width: 1.00, depth: 0.58, height: 0.56, label: 'Small Chest' },
};
const CHEST_REACH = 4.6;
const CHEST_LID_OPEN_ANGLE = 1.12;
function isChestKind(type) { return type === 'chest' || type === 'small_chest'; }
function chestSpecFor(type) { return isChestKind(type) ? CHEST_SPECS[type] : null; }

// ---- Clay furnace: dimensions, fuel/smelt chemistry and deterministic tick --
// A furnace is 1/3 of the 3 m wall module wide (1.00 m), so three fit across a
// foundation/floor and nine fit in the 3x3 m square cell (a 1x1 build room).
const FURNACE_WIDTH = BUILD_CELL / 3;              // 1.00 m
const FURNACE_GRID = FURNACE_WIDTH;                // legacy diagnostic value only; placement is free (no lattice)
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
// Low-end uses a smaller always-resident pool so the lit shader loop has two
// furnace lights instead of ten (the two nearest burning furnaces still glow).
const FURNACE_LIGHT_POOL_SIZE = DUST_QUALITY.lowEnd ? 2 : 10;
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
  // Power/fuel edits go through the same reach + line-of-sight gate as every
  // other furnace:set write; losing access closes the open panel.
  if (!containerAccessOk(rec)) { enforceOpenContainerAccess(); return false; }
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

function buildDoorModel(ghost, kind = 'door') {
  const root = new THREE.Group();
  root.name = ghost ? 'door-ghost' : kind;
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
  if (kind === 'metal_door' || kind === 'armored_door') {
    // Same leaf envelope/hinge anchors as the wooden door; different material
    // language and geometry make the Metal / Armored upgrade read clearly.
    const steel = kind === 'metal_door';
    const baseA = steel ? doorSteelMat : doorHqMat;
    const baseB = steel ? doorSteelDarkMat : doorHqMat;
    const trim = steel ? doorSteelLightMat : doorHqGoldMat;
    const accent = steel ? doorSteelDarkMat : doorHqLightMat;
    if (steel) {
      // Four riveted vertical plates inside a heavy frame.
      const plates = 4, gap = 0.018, pw = (DOOR_PANEL_W - gap * (plates - 1)) / plates;
      for (let i = 0; i < plates; i++) {
        const cx = i * (pw + gap) + pw / 2;
        addBox(pw, DOOR_PANEL_H, DOOR_PANEL_T, cx, DOOR_PANEL_H / 2 + 0.03, 0, i % 2 ? baseB : baseA);
        for (const ry of [0.34, 1.02, 1.70, 1.93]) {
          const knob = new THREE.Mesh(doorKnobGeo, mat(doorSteelLightMat));
          knob.scale.set(0.34, 0.34, 0.2); knob.position.set(cx, ry, DOOR_PANEL_T / 2 + 0.012); pivot.add(knob); meshes.push(knob);
          const knob2 = knob.clone(); knob2.position.z = -(DOOR_PANEL_T / 2 + 0.012); pivot.add(knob2); meshes.push(knob2);
        }
      }
      addBox(DOOR_PANEL_W, 0.18, 0.135, DOOR_PANEL_W / 2, 0.24, 0, baseB);
      addBox(DOOR_PANEL_W, 0.18, 0.135, DOOR_PANEL_W / 2, DOOR_PANEL_H - 0.17, 0, baseB);
      addBox(DOOR_PANEL_W, 0.13, 0.14, DOOR_PANEL_W / 2, DOOR_PANEL_H / 2 + 0.03, 0, trim);
      const braceLen = Math.hypot(DOOR_PANEL_W - 0.24, DOOR_PANEL_H - 0.46);
      addBox(braceLen, 0.11, 0.142, DOOR_PANEL_W / 2, DOOR_PANEL_H / 2 + 0.03, 0, accent, Math.atan2(DOOR_PANEL_H - 0.46, DOOR_PANEL_W - 0.24));
      addBox(braceLen, 0.11, 0.142, DOOR_PANEL_W / 2, DOOR_PANEL_H / 2 + 0.03, 0, accent, -Math.atan2(DOOR_PANEL_H - 0.46, DOOR_PANEL_W - 0.24));
      for (const y of [0.38, 1.09, 1.80]) addBox(0.28, 0.10, 0.15, 0.14, y, 0, doorIronMat);
    } else {
      // Armored: three monolithic dark polished slabs, gold perimeter trim,
      // a raised diamond boss and heavy gold bolts.
      const plates = 3, gap = 0.02, pw = (DOOR_PANEL_W - gap * (plates - 1)) / plates;
      for (let i = 0; i < plates; i++) addBox(pw, DOOR_PANEL_H, DOOR_PANEL_T, i * (pw + gap) + pw / 2, DOOR_PANEL_H / 2 + 0.03, 0, baseA);
      for (const side of [-1, 1]) {
        const z = side * (DOOR_PANEL_T / 2 + 0.008);
        addBox(DOOR_PANEL_W, 0.11, 0.035, DOOR_PANEL_W / 2, 0.24, z, trim);
        addBox(DOOR_PANEL_W, 0.11, 0.035, DOOR_PANEL_W / 2, DOOR_PANEL_H - 0.15, z, trim);
        addBox(0.105, DOOR_PANEL_H - 0.38, 0.035, 0.06, DOOR_PANEL_H / 2 + 0.03, z, trim);
        addBox(0.105, DOOR_PANEL_H - 0.38, 0.035, DOOR_PANEL_W - 0.06, DOOR_PANEL_H / 2 + 0.03, z, trim);
        addBox(0.78, 0.05, 0.03, DOOR_PANEL_W / 2, DOOR_PANEL_H / 2 + 0.03, side * (DOOR_PANEL_T / 2 + 0.05), accent);
        addBox(0.05, 0.92, 0.03, DOOR_PANEL_W / 2, DOOR_PANEL_H / 2 + 0.03, side * (DOOR_PANEL_T / 2 + 0.05), accent);
        const boss = addBox(0.44, 0.44, 0.045, DOOR_PANEL_W / 2, DOOR_PANEL_H / 2 + 0.03, side * (DOOR_PANEL_T / 2 + 0.06), trim, 0);
        boss.rotation.z = Math.PI / 4;
        const boss2 = addBox(0.27, 0.27, 0.055, DOOR_PANEL_W / 2, DOOR_PANEL_H / 2 + 0.03, side * (DOOR_PANEL_T / 2 + 0.07), baseB, 0);
        boss2.rotation.z = Math.PI / 4;
        for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
          const bolt = new THREE.Mesh(doorKnobGeo, mat(doorHqGoldMat));
          bolt.scale.set(0.5, 0.5, 0.3); bolt.position.set(DOOR_PANEL_W / 2 + sx * (DOOR_PANEL_W / 2 - 0.14), DOOR_PANEL_H / 2 + 0.03 + sy * (DOOR_PANEL_H / 2 - 0.2), side * (DOOR_PANEL_T / 2 + 0.065));
          pivot.add(bolt); meshes.push(bolt);
        }
      }
      for (const y of [0.38, 1.09, 1.80]) addBox(0.32, 0.11, 0.155, 0.14, y, 0, doorHqGoldMat);
    }
    for (const side of [-1, 1]) {
      const handle = new THREE.Mesh(doorKnobGeo, mat(steel ? doorSteelLightMat : doorHqGoldMat));
      handle.scale.set(0.78, 0.78, 0.66); handle.position.set(DOOR_PANEL_W - 0.17, 1.05, side * (DOOR_PANEL_T / 2 + 0.055));
      pivot.add(handle); meshes.push(handle);
    }
    root.userData.doorKind = kind;
    return { root, pivot, meshes };
  }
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

// ---- Chest world models: procedural weathered wooden trunks ---------------
// Wood grain is a small deterministic canvas texture (no external art) used by
// MeshStandardMaterial, so the same model reads as planked oak in the world and
// in the transparent item-icon studio. Large chest: pale weathered trunk with
// dark iron corner straps, a framed lid, a riveted latch and rope end handles,
// following large_box.webp. Small chest: warmer, darker banded crate with a
// four-board top and dark corner edging, following small_box.webp.
function makeChestWoodTexture(seed, base, light, dark) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const c = cv.getContext('2d');
  c.fillStyle = base; c.fillRect(0, 0, 128, 128);
  const rng = mulberry32(seed >>> 0);
  for (let i = 0; i < 85; i++) {
    const y = rng() * 128, x = -20 + rng() * 90, len = 45 + rng() * 90, wob = 2.2 + rng() * 2.4;
    c.globalAlpha = 0.06 + rng() * 0.16;
    c.strokeStyle = rng() < 0.56 ? dark : light;
    c.lineWidth = 0.7 + rng() * 2.6;
    c.beginPath(); c.moveTo(x, y);
    c.bezierCurveTo(x + len * 0.3, y + (rng() - 0.5) * wob, x + len * 0.65, y + (rng() - 0.5) * wob, x + len, y + (rng() - 0.5) * wob * 0.6);
    c.stroke();
  }
  for (let k = 0; k < 3; k++) {
    const kx = 18 + rng() * 92, ky = 18 + rng() * 92;
    for (let ring = 3; ring >= 1; ring--) {
      c.globalAlpha = 0.10 + ring * 0.04; c.strokeStyle = dark; c.lineWidth = 1.1;
      c.beginPath(); c.ellipse(kx, ky, ring * 3.4, ring * 1.9, 0.12, 0, Math.PI * 2); c.stroke();
    }
    c.globalAlpha = 0.32; c.fillStyle = dark;
    c.beginPath(); c.ellipse(kx, ky, 2.6, 1.5, 0.12, 0, Math.PI * 2); c.fill();
  }
  c.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  return tex;
}
function chestWoodMat(seed, base, light, dark, roughness = 0.88) {
  const m = new THREE.MeshStandardMaterial({ map: makeChestWoodTexture(seed, base, light, dark), roughness, metalness: 0.02 });
  capFog(m); return m;
}
const chestMats = {
  pale: chestWoodMat(0xc4e51a, '#b29a78', '#d8c09a', '#7c6548'),
  mid: chestWoodMat(0xc4e52b, '#9f8360', '#c3a67d', '#6f573b'),
  dark: chestWoodMat(0xc4e53c, '#5b452e', '#7a5f40', '#3a2b1c', 0.9),
  warm: chestWoodMat(0xc4e54d, '#a3794b', '#c99a64', '#75502e'),
  warmLight: chestWoodMat(0xc4e55e, '#bd9260', '#dbb078', '#8b623c'),
  iron: new THREE.MeshStandardMaterial({ color: 0x393c3e, roughness: 0.58, metalness: 0.48 }),
  ironDark: new THREE.MeshStandardMaterial({ color: 0x232527, roughness: 0.64, metalness: 0.42 }),
  steel: new THREE.MeshStandardMaterial({ color: 0x8e8e85, roughness: 0.38, metalness: 0.7 }),
  rope: new THREE.MeshStandardMaterial({ color: 0xa69372, roughness: 1.0, metalness: 0.0 }),
};
for (const m of Object.values(chestMats)) capFog(m);

function buildChestModel(kind, opts = {}) {
  const spec = chestSpecFor(kind) || CHEST_SPECS.chest;
  const ghost = !!opts.ghost;
  const W = spec.width, D = spec.depth, H = spec.height;
  const root = new THREE.Group();
  root.name = ghost ? kind + '-ghost' : (kind === 'chest' ? 'chest-model' : 'small-chest-model');
  const meshes = [];
  const mat = (m) => ghost ? buildGhostMat : m;
  const addBox = (parent, w, h, d, x, y, z, material) => {
    const mesh = new THREE.Mesh(unitBox, mat(material));
    mesh.scale.set(w, h, d); mesh.position.set(x, y, z);
    // The same solid multi-part model is also the held viewmodel. Its opaque
    // planks, iron bands and hinges must use real depth testing/writing so a
    // nearer front face always hides the rear parts behind it.
    mesh.userData.vmDepthTest = !ghost;
    parent.add(mesh); meshes.push(mesh); return mesh;
  };
  const lidPivot = new THREE.Group();
  lidPivot.name = root.name + '-lid';
  root.add(lidPivot);

  if (kind === 'small_chest') {
    const bodyTop = 0.445, lidH = H - bodyTop, hingeZ = -D / 2 + 0.03, cz = D / 2 - 0.03;
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      addBox(root, 0.085, 0.04, 0.075, sx * (W / 2 - 0.075), 0.02, sz * (D / 2 - 0.065), chestMats.dark);
    addBox(root, W - 0.052, bodyTop - 0.045, D - 0.045, 0, 0.04 + (bodyTop - 0.045) / 2, 0, chestMats.warm);
    // Three banded horizontal planks on the long faces and the two ends.
    for (const sz of [-1, 1]) for (let i = 0; i < 3; i++)
      addBox(root, W - 0.115, 0.108, 0.022, 0, 0.116 + i * 0.123, sz * (D / 2 - 0.011), i % 2 ? chestMats.warm : chestMats.warmLight);
    for (const sx of [-1, 1]) for (let i = 0; i < 3; i++)
      addBox(root, 0.022, 0.108, D - 0.105, sx * (W / 2 - 0.011), 0.116 + i * 0.123, 0, i % 2 ? chestMats.warm : chestMats.warmLight);
    // Dark corner posts with thin bottom/top rails.
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      addBox(root, 0.062, 0.412, 0.062, sx * (W / 2 - 0.031), 0.238, sz * (D / 2 - 0.031), chestMats.dark);
    for (const sz of [-1, 1]) {
      addBox(root, W - 0.08, 0.034, 0.024, 0, bodyTop - 0.017, sz * (D / 2 - 0.011), chestMats.dark);
      addBox(root, W - 0.08, 0.03, 0.024, 0, 0.055, sz * (D / 2 - 0.011), chestMats.dark);
    }
    // Hinged lid: short skirt and a four-board top running front to back.
    lidPivot.position.set(0, bodyTop, hingeZ);
    addBox(lidPivot, W - 0.004, 0.076, D - 0.004, 0, 0.038, cz, chestMats.warm);
    const plankN = 4, gap = 0.009, innerW = W - 0.055;
    const pw = (innerW - gap * (plankN - 1)) / plankN;
    for (let i = 0; i < plankN; i++)
      addBox(lidPivot, pw, 0.042, D - 0.035, -innerW / 2 + pw / 2 + i * (pw + gap), lidH - 0.021, cz,
        i % 2 ? chestMats.warmLight : chestMats.warm);
    // Dark hinge leaves on the back and a small iron hasp at the front.
    for (const sx of [-1, 1])
      addBox(lidPivot, 0.095, 0.036, 0.024, sx * 0.27, 0.05, -0.016, chestMats.ironDark);
    addBox(lidPivot, 0.115, 0.08, 0.026, 0, 0.055, D - 0.046, chestMats.iron);
    addBox(lidPivot, 0.06, 0.045, 0.026, 0, 0.055, D - 0.043, chestMats.steel);
    addBox(root, 0.125, 0.05, 0.026, 0, 0.42, D / 2 - 0.012, chestMats.ironDark);
  } else {
    const bodyTop = 0.64, lidH = H - bodyTop, hingeZ = -D / 2 + 0.035, cz = D / 2 - 0.035;
    // Stubby feet, dark plinth and the main body box.
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      addBox(root, 0.17, 0.06, 0.15, sx * (W / 2 - 0.13), 0.03, sz * (D / 2 - 0.105), chestMats.dark);
    addBox(root, W - 0.045, 0.075, D - 0.045, 0, 0.0975, 0, chestMats.dark);
    addBox(root, W - 0.035, bodyTop - 0.115, D - 0.035, 0, (bodyTop + 0.115) / 2, 0, chestMats.mid);
    // Weathered vertical staves on the long faces.
    for (const sz of [-1, 1]) {
      const n = 5, total = W - 0.06, gap = 0.012, sw = (total - gap * (n - 1)) / n;
      for (let i = 0; i < n; i++)
        addBox(root, sw, 0.395, 0.022, -total / 2 + sw / 2 + i * (sw + gap), 0.405, sz * (D / 2 - 0.011),
          (i + (sz > 0 ? 0 : 1)) % 2 ? chestMats.pale : chestMats.mid);
    }
    // Horizontal planks on the two ends, partly covered by straps and ropes.
    for (const sx of [-1, 1]) for (let i = 0; i < 3; i++)
      addBox(root, 0.022, 0.125, D - 0.17, sx * (W / 2 - 0.011), 0.235 + i * 0.155, 0, i === 1 ? chestMats.pale : chestMats.mid);
    // Heavy dark iron corner straps and the iron bands under the lid / at the base.
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      addBox(root, 0.105, 0.535, 0.024, sx * (W / 2 - 0.0525), 0.375, sz * (D / 2 - 0.004), chestMats.iron);
      addBox(root, 0.024, 0.535, 0.115, sx * (W / 2 - 0.004), 0.375, sz * (D / 2 - 0.062), chestMats.iron);
    }
    addBox(root, W - 0.012, 0.066, D - 0.012, 0, 0.6, 0, chestMats.iron);
    addBox(root, W - 0.01, 0.048, D - 0.01, 0, 0.142, 0, chestMats.ironDark);
    // Hinged lid: dark lip, wood body, recessed plank field and iron top frame.
    lidPivot.position.set(0, bodyTop, hingeZ);
    addBox(lidPivot, W - 0.004, 0.055, D - 0.006, 0, 0.0275, cz, chestMats.iron);
    addBox(lidPivot, W - 0.035, lidH - 0.058, D - 0.036, 0, 0.055 + (lidH - 0.058) / 2, cz, chestMats.mid);
    const topPlankN = 3, topGap = 0.012, innerD = D - 0.155;
    const pd = (innerD - topGap * (topPlankN - 1)) / topPlankN;
    for (let i = 0; i < topPlankN; i++)
      addBox(lidPivot, W - 0.20, 0.032, pd, 0, lidH - 0.021, cz - innerD / 2 + pd / 2 + i * (pd + topGap),
        i === 1 ? chestMats.mid : chestMats.pale);
    for (const sz of [-1, 1])
      addBox(lidPivot, W - 0.004, 0.045, 0.068, 0, lidH - 0.024, cz + sz * (D / 2 - 0.038), chestMats.iron);
    for (const sx of [-1, 1])
      addBox(lidPivot, 0.082, 0.045, D - 0.14, sx * (W / 2 - 0.045), lidH - 0.024, cz, chestMats.ironDark);
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      addBox(lidPivot, 0.125, lidH - 0.022, 0.125, sx * (W / 2 - 0.0625), (lidH - 0.022) / 2 + 0.004, cz + sz * (D / 2 - 0.0665), chestMats.iron);
    // Riveted latch plate straddling the lid seam at the front centre.
    addBox(lidPivot, 0.235, 0.115, 0.032, 0, 0.075, D - 0.055, chestMats.iron);
    addBox(lidPivot, 0.15, 0.06, 0.04, 0, 0.07, D - 0.055, chestMats.steel);
    for (const sx of [-1, 1]) addBox(lidPivot, 0.022, 0.022, 0.024, sx * 0.095, 0.078, D - 0.047, chestMats.steel);
    addBox(root, 0.22, 0.07, 0.03, 0, 0.592, D / 2 - 0.016, chestMats.iron);
    addBox(root, 0.10, 0.075, 0.03, 0, 0.612, D / 2 - 0.015, chestMats.steel);
    // Rope carry handles hanging from iron staples on both ends.
    const handleGeo = new THREE.TorusGeometry(0.112, 0.022, 8, 16, Math.PI);
    for (const sx of [-1, 1]) {
      const rope = new THREE.Mesh(handleGeo, mat(chestMats.rope));
      rope.name = root.name + '-rope-handle';
      rope.position.set(sx * (W / 2 + 0.024), 0.44, 0);
      rope.rotation.set(0, Math.PI / 2, Math.PI);
      rope.userData.vmDepthTest = !ghost;
      root.add(rope); meshes.push(rope);
      for (const sz of [-1, 1]) addBox(root, 0.032, 0.06, 0.06, sx * (W / 2 + 0.014), 0.44, sz * 0.112, chestMats.ironDark);
    }
  }
  root.userData.chestModel = kind;
  root.userData.modelType = 'wooden-chest';
  root.userData.chestWidth = W; root.userData.chestDepth = D; root.userData.chestHeight = H;
  root.userData.restUpright = true; root.userData.restLift = 0;
  root.userData.lidPivot = lidPivot;
  return { root, lidPivot, meshes };
}

// ---- Sleeping bag: rolled olive camp bedroll (0.95 x 1.90 x 0.26 m) -------
// Same full-size procedural model that is placed in the world, dropped as an
// item and rendered for the inventory icon: a quilted folded canvas pad, a
// rolled pillow/blanket across the head (+Z), a rolled foot edge (-Z), two
// leather cinch straps with buckles and a stitched canvas patch. Origin is
// ground centre; +Z is the head end, +Y up.
const sleepingBagMats = {
  canvas: new THREE.MeshStandardMaterial({ color: 0x74774f, roughness: 0.97, metalness: 0.0 }),
  canvasLight: new THREE.MeshStandardMaterial({ color: 0x91916a, roughness: 0.96, metalness: 0.0 }),
  canvasDark: new THREE.MeshStandardMaterial({ color: 0x555839, roughness: 0.98, metalness: 0.0 }),
  canvasKhaki: new THREE.MeshStandardMaterial({ color: 0xa49a70, roughness: 0.95, metalness: 0.0 }),
  khakiDark: new THREE.MeshStandardMaterial({ color: 0x7c7350, roughness: 0.97, metalness: 0.0 }),
  strap: new THREE.MeshStandardMaterial({ color: 0x5a4631, roughness: 0.88, metalness: 0.02 }),
  strapDark: new THREE.MeshStandardMaterial({ color: 0x3c2f21, roughness: 0.9, metalness: 0.02 }),
  buckle: new THREE.MeshStandardMaterial({ color: 0x9b8f73, roughness: 0.42, metalness: 0.65 }),
  thread: new THREE.MeshStandardMaterial({ color: 0x3e412c, roughness: 1.0, metalness: 0.0 }),
  patch: new THREE.MeshStandardMaterial({ color: 0x7d6a48, roughness: 0.94, metalness: 0.0 }),
};
for (const m of Object.values(sleepingBagMats)) capFog(m);

function buildSleepingBagModel(opts = {}) {
  const ghost = !!opts.ghost;
  const spec = SLEEPING_BAG_SPEC;
  const W = spec.width, D = spec.depth, H = spec.height;
  const root = new THREE.Group();
  root.name = ghost ? 'sleeping-bag-ghost' : 'sleeping-bag-model';
  const meshes = [];
  const mat = (m) => ghost ? buildGhostMat : m;
  const addBox = (w, h, d, x, y, z, material, rz = 0) => {
    const mesh = new THREE.Mesh(unitBox, mat(material));
    mesh.scale.set(w, h, d); mesh.position.set(x, y, z);
    if (rz) mesh.rotation.z = rz;
    mesh.userData.vmDepthTest = !ghost;
    root.add(mesh); meshes.push(mesh); return mesh;
  };
  // Rolled bolts run along X (a cylinder's native axis is Y).
  const addRoll = (r, len, x, y, z, material, seg = 20) => {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg, 1, false), mat(material));
    mesh.rotation.z = Math.PI / 2;
    mesh.position.set(x, y, z);
    mesh.userData.vmDepthTest = !ghost;
    root.add(mesh); meshes.push(mesh); return mesh;
  };
  // Folded end cap rings, face-on to X: the visible spiral of the head roll.
  const addRollRing = (r, tube, x, y, z, material) => {
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 8, 20), mat(material));
    mesh.rotation.y = Math.PI / 2;
    mesh.position.set(x, y, z);
    mesh.userData.vmDepthTest = !ghost;
    root.add(mesh); meshes.push(mesh); return mesh;
  };

  // Three folded canvas layers make up the quilted pad, widest at the base so
  // the bedroll tapers toward the sleeper. z runs from the foot (-D/2) to the
  // head roll (+0.62), where the roll takes over.
  addBox(0.90, 0.07, 1.60, 0, 0.036, -0.10, sleepingBagMats.canvasDark);
  addBox(0.88, 0.075, 1.58, 0, 0.105, -0.11, sleepingBagMats.canvas);
  addBox(0.86, 0.065, 1.52, 0, 0.171, -0.14, sleepingBagMats.canvasLight);
  // Rolled side hems along the top layer.
  for (const sx of [-1, 1]) addBox(0.032, 0.078, 1.51, sx * 0.43, 0.17, -0.14, sleepingBagMats.canvasKhaki);
  // Quilt seams: three cross-stitches and one long centre seam on the top face.
  for (const z of [-0.66, -0.24, 0.18, 0.52]) addBox(0.80, 0.008, 0.02, 0, 0.2065, z, sleepingBagMats.thread);
  addBox(0.016, 0.008, 1.46, 0, 0.2065, -0.15, sleepingBagMats.thread);
  // A stitched chest patch with two rivets near the head end.
  addBox(0.16, 0.012, 0.20, 0, 0.209, 0.38, sleepingBagMats.patch);
  for (const sz of [-1, 1]) addBox(0.022, 0.008, 0.022, 0, 0.218, 0.38 + sz * 0.07, sleepingBagMats.buckle);
  // Rolled foot edge closing the pad at -Z.
  addRoll(0.083, 0.84, 0, 0.083, -0.855, sleepingBagMats.canvasDark, 18);
  // Head roll/pillow across the +Z end, sitting on a low canvas base flap.
  addBox(0.90, 0.04, 0.24, 0, 0.02, 0.80, sleepingBagMats.canvasDark);
  addRoll(0.10, 0.90, 0, 0.135, 0.79, sleepingBagMats.canvasKhaki, 22);
  // Visible rolled core poking slightly out of both ends plus end spiral rings.
  addRoll(0.032, 0.92, 0, 0.135, 0.79, sleepingBagMats.khakiDark, 14);
  for (const sx of [-1, 1]) addRollRing(0.064, 0.017, sx * 0.452, 0.135, 0.79, sleepingBagMats.khakiDark);
  // A strap over the head roll (top band, both side drops and buckles).
  addBox(0.90, 0.02, 0.07, 0, 0.243, 0.80, sleepingBagMats.strap);
  for (const sx of [-1, 1]) {
    addBox(0.02, 0.20, 0.07, sx * 0.458, 0.145, 0.80, sleepingBagMats.strap);
    addBox(0.026, 0.075, 0.085, sx * 0.461, 0.12, 0.80, sleepingBagMats.buckle);
  }
  addBox(0.10, 0.018, 0.088, 0.18, 0.247, 0.80, sleepingBagMats.buckle);
  // Two leather cinch straps around the folded pad: top band, side drops, a
  // buckle and a keeper loop with a short strap tongue.
  for (const z of [-0.55, 0.12]) {
    addBox(0.89, 0.022, 0.075, 0, 0.212, z, sleepingBagMats.strap);
    for (const sx of [-1, 1]) addBox(0.024, 0.19, 0.075, sx * 0.446, 0.09, z, sleepingBagMats.strap);
    addBox(0.10, 0.028, 0.095, 0.17, 0.233, z, sleepingBagMats.buckle);
    addBox(0.03, 0.03, 0.085, -0.12, 0.228, z, sleepingBagMats.strapDark);
    addBox(0.10, 0.012, 0.05, 0.15, 0.228, z + 0.075, sleepingBagMats.strapDark);
  }
  // Drawstring knot at the foot end.
  addBox(0.07, 0.05, 0.03, 0, 0.06, -0.908, sleepingBagMats.strapDark);
  root.userData.sleepingBagModel = true;
  root.userData.modelType = 'sleeping-bag';
  root.userData.chestWidth = W; root.userData.chestDepth = D; root.userData.chestHeight = H;
  root.userData.restUpright = true; root.userData.restLift = 0;
  root.userData.pickupCenter = { x: 0, y: H * 0.5, z: 0 };
  return { root, meshes };
}

// ---- Tool Cupboard: tall double-door wooden cabinet (1.15 x 0.70 x 1.68 m) -
// Reuses the chest wood palette/canvas-grain materials: a plank carcass with a
// cornice and crown, two framed plank doors with ledges and diagonal braces,
// black iron strap hinges/knuckles, ring pulls, a centre hasp and an iron
// maker's plaque. Origin is ground centre; the doors face +Z.
function buildToolCupboardModel(opts = {}) {
  const ghost = !!opts.ghost;
  const spec = TOOL_CUPBOARD_SPEC;
  const W = spec.width, D = spec.depth, H = spec.height;
  const hw = W / 2;
  const root = new THREE.Group();
  root.name = ghost ? 'tool-cupboard-ghost' : 'tool-cupboard-model';
  const meshes = [];
  const mat = (m) => ghost ? buildGhostMat : m;
  const addBox = (w, h, d, x, y, z, material, rz = 0) => {
    const mesh = new THREE.Mesh(unitBox, mat(material));
    mesh.scale.set(w, h, d); mesh.position.set(x, y, z);
    if (rz) mesh.rotation.z = rz;
    mesh.userData.vmDepthTest = !ghost;
    root.add(mesh); meshes.push(mesh); return mesh;
  };
  const addCylY = (r, h, x, y, z, material, seg = 12) => {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg, 1, false), mat(material));
    mesh.position.set(x, y, z);
    mesh.userData.vmDepthTest = !ghost;
    root.add(mesh); meshes.push(mesh); return mesh;
  };
  const addRing = (r, tube, x, y, z, material) => {
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 8, 18), mat(material));
    mesh.position.set(x, y, z);
    mesh.userData.vmDepthTest = !ghost;
    root.add(mesh); meshes.push(mesh); return mesh;
  };

  // Feet, plinth and the plank carcass shell.
  for (const sx of [-1, 1]) for (const sz of [-1, 1])
    addBox(0.15, 0.11, 0.15, sx * 0.45, 0.055, sz * 0.235, chestMats.dark);
  addBox(1.02, 0.10, 0.56, 0, 0.15, -0.015, chestMats.dark);
  addBox(1.03, 1.36, 0.03, 0, 0.88, -0.335, chestMats.dark);
  for (const sx of [-1, 1]) {
    addBox(0.06, 1.37, 0.62, sx * 0.54, 0.885, -0.02, chestMats.mid);
    // Three horizontal batten strips + iron corner brackets on each flank.
    for (const y of [0.36, 0.88, 1.40]) addBox(0.012, 0.075, 0.58, sx * 0.568, y, -0.02, chestMats.dark);
    for (const y of [0.225, 1.545]) addBox(0.014, 0.09, 0.09, sx * 0.569, y, 0.255, chestMats.iron);
  }
  // Front corner stiles frame the double-door opening; dark interior recess
  // peeks through the centre seam and the reveal around the leaves.
  for (const sx of [-1, 1]) addBox(0.06, 1.40, 0.06, sx * 0.545, 0.88, 0.283, chestMats.dark);
  addBox(0.95, 1.31, 0.02, 0, 0.87, 0.25, chestMats.ironDark);
  addBox(1.03, 0.07, 0.06, 0, 0.185, 0.283, chestMats.dark);
  addBox(1.03, 0.07, 0.06, 0, 1.545, 0.283, chestMats.dark);
  // Top board, front lip, crown ridge and the iron plaque on the top rail.
  addBox(W, 0.085, 0.67, 0, 1.6125, -0.01, chestMats.mid);
  addBox(W, 0.03, 0.03, 0, 1.588, 0.333, chestMats.warmLight);
  addBox(1.00, 0.025, 0.56, 0, 1.6675, -0.01, chestMats.dark);
  addBox(0.30, 0.07, 0.012, 0, 1.62, 0.331, chestMats.iron);
  for (const sx of [-1, 1]) addBox(0.022, 0.022, 0.014, sx * 0.12, 1.62, 0.339, chestMats.steel);
  for (const sx of [-1, 1]) addBox(0.05, 0.05, 0.014, sx * 0.545, 1.612, 0.331, chestMats.iron);

  // Two framed plank doors. Leaf geometry is mirrored about the centre seam.
  const leafW = 0.492, leafY0 = 0.225, leafY1 = 1.51, leafH = leafY1 - leafY0;
  const leafYc = (leafY0 + leafY1) / 2;
  for (const side of [-1, 1]) {
    const cx = side * (0.008 + leafW / 2);
    // Backing/ledger leaf slab.
    addBox(leafW, leafH, 0.05, cx, leafYc, 0.27, chestMats.dark);
    // Four vertical boards per leaf, alternately weathered, proud of the slab.
    for (let i = 0; i < 4; i++) {
      const px = cx + (i - 1.5) * 0.126;
      const shade = (i + (side > 0 ? 0 : 1)) % 3;
      addBox(0.12, leafH - 0.02, 0.026, px, leafYc, 0.303,
        shade === 0 ? chestMats.warm : shade === 1 ? chestMats.mid : chestMats.warmLight);
    }
    // Top and bottom ledge rails plus a diagonal brace (a Z-brace per leaf).
    addBox(leafW, 0.11, 0.016, cx, 1.44, 0.322, chestMats.warmLight);
    addBox(leafW, 0.11, 0.016, cx, 0.30, 0.322, chestMats.warmLight);
    const braceLen = Math.hypot(0.40, 1.02);
    addBox(braceLen, 0.09, 0.014, cx, 0.87, 0.322, chestMats.mid, side * Math.atan2(1.02, 0.40));
    // Three black iron strap hinges on the outer edge, each with a knuckle and
    // two rivets; the hinge line sits just outside the leaf.
    for (const y of [0.34, 0.87, 1.40]) {
      addBox(0.17, 0.06, 0.014, side * 0.43, y, 0.329, chestMats.iron);
      addCylY(0.023, 0.115, side * 0.512, y, 0.305, chestMats.ironDark, 12);
      for (const dx of [-0.055, 0.045]) addBox(0.022, 0.022, 0.012, side * 0.43 + dx, y, 0.338, chestMats.steel);
    }
    // Centre pull: a riveted iron backplate and a hanging ring handle.
    addBox(0.072, 0.20, 0.012, side * 0.059, 0.90, 0.326, chestMats.iron);
    addRing(0.044, 0.012, side * 0.059, 0.872, 0.335, chestMats.ironDark);
    for (const dy of [-0.075, 0.075]) addBox(0.022, 0.022, 0.012, side * 0.059, 0.90 + dy, 0.337, chestMats.steel);
  }
  // Central hasp/latch straddling the seam above the handles.
  addBox(0.17, 0.075, 0.016, 0, 1.07, 0.327, chestMats.iron);
  addBox(0.035, 0.095, 0.024, 0, 1.07, 0.337, chestMats.steel);
  addRing(0.03, 0.010, 0, 1.035, 0.336, chestMats.ironDark);
  for (const sx of [-1, 1]) addBox(0.024, 0.024, 0.012, sx * 0.062, 1.07, 0.338, chestMats.steel);

  root.userData.toolCupboardModel = true;
  root.userData.modelType = 'tool-cupboard';
  root.userData.cupboardWidth = W; root.userData.cupboardDepth = D; root.userData.cupboardHeight = H;
  root.userData.restUpright = true; root.userData.restLift = 0;
  root.userData.pickupCenter = { x: 0, y: H * 0.5, z: 0 };
  return { root, meshes };
}

function ensureDeployGhost(kind) {
  if (!DEPLOY.ghost || DEPLOY.ghostKind !== kind) {
    if (DEPLOY.ghost) scene.remove(DEPLOY.ghost);
    if (isDoorType(kind)) {
      DEPLOY.ghost = buildDoorModel(true, kind).root;
    } else if (kind === 'ladder') {
      DEPLOY.ghost = buildLadderModel(true).root;
    } else if (kind === 'furnace') {
      DEPLOY.ghost = buildFurnaceModel({ ghost: true, ghostMat: buildGhostMat }).root;
    } else if (kind === 'chest' || kind === 'small_chest') {
      DEPLOY.ghost = buildChestModel(kind, { ghost: true }).root;
    } else if (kind === 'sleeping_bag') {
      DEPLOY.ghost = buildSleepingBagModel({ ghost: true }).root;
    } else if (kind === 'tool_cupboard') {
      DEPLOY.ghost = buildToolCupboardModel({ ghost: true }).root;
    } else if (kind === 'code_lock') {
      DEPLOY.ghost = buildCodeLockModel({ ghost: true }).root;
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
function doorCandidateForRay(ray, kind = 'door') {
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
  const occupied = DEPLOY.placed.some((q) => isDoorType(q.type) && q.hostId === p.id);
  return {
    type: kind, hostId: p.id, valid: !occupied, reason: occupied ? 'occupied' : null,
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

// ---- Free furniture placement (clay furnace, chests) ----------------------
// These deployables are positioned exactly where the aim ray meets the
// walkable top of a foundation or a floor: there is no lattice or centre snap.
// R adds quarter turns to the candidate yaw. A candidate is valid only when its
// whole footprint is supported by that slab and would not clip any solid
// collider (walls, stairs, foundations, trees, other deployables) or a player.
// Dropped items carry no collider, so they never block a placement.
function furnitureSpecFor(kind) {
  if (kind === 'furnace') {
    return { shape: 'circle', radius: FURNACE_COLLIDER_RADIUS, width: FURNACE_WIDTH,
      depth: FURNACE_COLLIDER_RADIUS * 2, height: FURNACE_HEIGHT };
  }
  if (kind === 'sleeping_bag') return SLEEPING_BAG_SPEC;
  if (kind === 'tool_cupboard') return TOOL_CUPBOARD_SPEC;
  const c = chestSpecFor(kind);
  if (c) return { shape: 'box', width: c.width, depth: c.depth, height: c.height };
  return null;
}
function isRotatableDeployable(kind) {
  return kind === 'furnace' || kind === 'chest' || kind === 'small_chest' ||
    kind === 'sleeping_bag' || kind === 'tool_cupboard';
}
function orientedFootprint(x, z, yaw, width, depth) {
  const cs = Math.cos(yaw), sn = Math.sin(yaw), hx = width / 2, hz = depth / 2;
  return [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]].map(([lx, lz]) =>
    [x + lx * cs + lz * sn, z - lx * sn + lz * cs]);
}
function circleHitsOrientedBox(cx, cz, r, x, z, cs, sn, hx, hz) {
  const dx = cx - x, dz = cz - z;
  const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
  const qx = THREE.MathUtils.clamp(lx, -hx, hx), qz = THREE.MathUtils.clamp(lz, -hz, hz);
  const ex = lx - qx, ez = lz - qz;
  return ex * ex + ez * ez < r * r - 1e-5;
}
function circleInsidePoly(cx, cz, r, poly) {
  if (!pointInPoly([cx, cz], poly)) return false;
  const [qx, qz] = closestOnPoly(poly, cx, cz);
  return (cx - qx) ** 2 + (cz - qz) ** 2 >= (r - 0.002) ** 2;
}
function circleOverlapsPoly(cx, cz, r, poly) {
  if (pointInPoly([cx, cz], poly)) return true;
  const [qx, qz] = closestOnPoly(poly, cx, cz);
  return (cx - qx) ** 2 + (cz - qz) ** 2 < r * r - 1e-5;
}
function colliderVerticalBand(c) {
  const y0 = c.y0 !== undefined ? c.y0 : (c.baseY !== undefined ? c.baseY : -Infinity);
  const y1 = c.y1 !== undefined ? c.y1 : (c.topY !== undefined ? c.topY : Infinity);
  return [y0, y1];
}
// True when the proposed spec volume overlaps a solid registered collider.
// A collider whose vertical band ends at (or starts above) the furniture only
// touches it, so e.g. the supporting slab itself never blocks its own top.
function furnitureColliderClipReason(spec, x, z, base, yaw, footprint) {
  const top = base + spec.height;
  const yawCs = Math.cos(yaw), yawSn = Math.sin(yaw);
  const circle = spec.shape === 'circle';
  // A 12 mm forgiveness inset makes tucking a chest into a corner practical
  // for a human aim without allowing real clipping through walls or props.
  const INSET = 0.012;
  const r = circle ? Math.max(0.05, spec.radius - INSET) : 0;
  const innerW = Math.max(0.05, spec.width - 2 * INSET), innerD = Math.max(0.05, spec.depth - 2 * INSET);
  const innerFp = circle ? null : orientedFootprint(x, z, yaw, innerW, innerD);
  for (const c of nearbyColliders(x, z)) {
    const [cy0, cy1] = colliderVerticalBand(c);
    if (cy1 <= base + 0.002 || cy0 >= top - 0.002) continue;
    if (c.t === 4) {
      if (circle) {
        if (circleHitsOrientedBox(x, z, r, c.x, c.z, c.cs, c.sn, c.hx, c.hz)) return 'blocked';
      } else {
        const bp = orientedFootprint(c.x, c.z, Math.atan2(c.sn, c.cs), c.hx * 2, c.hz * 2);
        if (polysOverlap(innerFp, bp)) return 'blocked';
      }
    } else if (c.t === 5 || c.t === 2) {
      if (c.t === 2 && (!c.alive || !c.poly)) continue; // ground-away deadwood is gone
      if (!c.poly) continue;
      if (circle) { if (circleOverlapsPoly(x, z, r, c.poly)) return 'blocked'; }
      else if (polysOverlap(innerFp, c.poly)) return 'blocked';
    } else if (c.t === 3) {
      for (const lv of c.levels || []) {
        if (!lv || !lv.poly) continue;
        if (circle) { if (circleOverlapsPoly(x, z, r, lv.poly)) return 'blocked'; }
        else if (polysOverlap(innerFp, lv.poly)) return 'blocked';
      }
    } else if (c.t === 0) {
      if (!(c.r > 0)) continue;
      if (circle) {
        if ((c.x - x) ** 2 + (c.z - z) ** 2 < (r + c.r - 0.002) ** 2) return 'blocked';
      } else if (circleHitsOrientedBox(c.x, c.z, c.r - 0.004, x, z, yawCs, yawSn, innerW / 2, innerD / 2)) {
        return 'blocked';
      }
    }
  }
  return null;
}
// Players are solid bodies for placement even though they are not part of the
// static collider grid. The placer is included: you cannot conjure a chest or
// furnace inside your own (or a remote player's) body.
function furniturePlayerClipReason(spec, x, z, base, yaw, footprint) {
  const top = base + spec.height, r = PLAYER_RADIUS - 0.01;
  const hits = (px, py, pz) => {
    if (py >= top - 0.01 || py + PLAYER_HEIGHT <= base + 0.01) return false;
    if (spec.shape === 'circle') return Math.hypot(px - x, pz - z) < spec.radius + r - 0.002;
    return circleHitsOrientedBox(px, pz, r, x, z, Math.cos(yaw), Math.sin(yaw), spec.width / 2, spec.depth / 2);
  };
  if (!playerDead && hits(pos.x, pos.y, pos.z)) return 'blocked by player';
  if (MP && MP.remotePlayers) {
    for (const p of MP.remotePlayers) {
      if (p && p.alive !== false && hits(p.x, p.y, p.z)) return 'blocked by player';
    }
  }
  return null;
}
function furnitureSupportReason(spec, x, z, footprint, poly) {
  if (spec.shape === 'circle') return circleInsidePoly(x, z, spec.radius, poly) ? null : 'not fully supported';
  for (const p of footprint) if (!pointInPoly(p, poly)) return 'not fully supported';
  return null;
}

// ---- Tool Cupboard protection helpers (client-side pre-check) --------------
// The server is authoritative for every one of these rules; the client mirrors
// the exact same 30 m / 60 m / stable-player-id model so the placement ghost
// turns red before an action is sent and the rejection copy matches the room.
function sleepingBagOwnerId(rec) { return rec ? (rec.netOwner || rec.owner || 'local') : 'local'; }
function isAuthorizedAtCupboard(rec, playerId = currentPlayerIdentity()) {
  return !!(rec && Array.isArray(rec.authorized) && rec.authorized.includes(playerId));
}
function coveringCupboardsAt(x, z) {
  const out = [];
  if (!Number.isFinite(x) || !Number.isFinite(z)) return out;
  for (const rec of DEPLOY.placed) {
    if (!rec || rec.type !== 'tool_cupboard') continue;
    const cx = Number(rec.x), cz = Number(rec.z);
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) continue;
    const d = Math.hypot(cx - x, cz - z);
    if (d <= TOOL_CUPBOARD_RADIUS + 1e-9) out.push({ rec, d });
  }
  out.sort((a, b) => a.d - b.d);
  return out;
}
// Nearest Tool Cupboard whose protection circle covers (x,z), or null.
function cupboardAt(x, z) {
  const list = coveringCupboardsAt(x, z);
  return list.length ? list[0].rec : null;
}
// True when (x,z) is unprotected or the player is authorized to a covering
// cupboard (overlapping cupboards are impossible by the 60 m spacing rule).
function cupboardAllowsAt(x, z, playerId = currentPlayerIdentity()) {
  const list = coveringCupboardsAt(x, z);
  if (!list.length) return true;
  return list.some(({ rec }) => isAuthorizedAtCupboard(rec, playerId));
}
// A new cupboard cannot have its 30 m circle intersect an existing one: centre
// distance must be at least 60 m. Returns the conflicting cupboard or null.
function cupboardSpacingConflict(x, z) {
  for (const rec of DEPLOY.placed) {
    if (!rec || rec.type !== 'tool_cupboard') continue;
    const cx = Number(rec.x), cz = Number(rec.z);
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) continue;
    if (Math.hypot(cx - x, cz - z) < TOOL_CUPBOARD_MIN_SEPARATION) return rec;
  }
  return null;
}
// Rejection reason for any placement/pickup/upgrade point protected by a Tool
// Cupboard the current player is not authorized to, else null.
function coverCupboardReason(x, z, playerId = currentPlayerIdentity()) {
  const list = coveringCupboardsAt(x, z);
  if (!list.length) return null;
  if (list.some(({ rec }) => isAuthorizedAtCupboard(rec, playerId))) return null;
  return 'requires Tool Cupboard authorization';
}
// Sleeping bags are low walk-over props with no blocking collider, so their
// footprints are tested explicitly: nothing solid may be placed through a bag
// and a new bag may not overlap an existing one (or another bag). Vertical
// bands that only touch are allowed, like every other furniture collider.
function bagFootprintClipReason(spec, x, z, base, yaw, footprint, ignore = null) {
  const top = base + spec.height;
  for (const rec of DEPLOY.placed) {
    if (!rec || rec.type !== 'sleeping_bag' || rec === ignore) continue;
    const rb = Number(rec.base) || 0, rh = Number(rec.height) || SLEEPING_BAG_SPEC.height;
    if (rb >= top - 0.002 || rb + rh <= base + 0.002) continue;
    const rp = orientedFootprint(Number(rec.x) || 0, Number(rec.z) || 0, Number(rec.yaw) || 0,
      Number(rec.width) || SLEEPING_BAG_SPEC.width, Number(rec.depth) || SLEEPING_BAG_SPEC.depth);
    if (spec.shape === 'circle') {
      if (circleOverlapsPoly(x, z, spec.radius, rp)) return 'blocked';
    } else if (polysOverlap(footprint, rp)) return 'blocked';
  }
  return null;
}

// Ground placement for the sleeping bag (the slab path is tried first). March
// the aim ray through the terrain height field within SLEEPING_BAG reach, then
// require dry, gently sloped, evenly supported ground with clear colliders,
// players and other bags. hostId/supportId stay null; supportType is 'ground'.
const SLEEPING_BAG_GROUND_MAX_SLOPE = 0.75;
// A soft bedroll conforms to the island's gentle ~0.15 gradient slopes: over
// its 1.9 m length that is ~0.3 m of relief, so the tolerance is deliberately
// looser than a rigid slab. The bag is seated on the high side and pressed a
// little into the slope (below) so the low side does not float.
const SLEEPING_BAG_GROUND_MAX_RELIEF = 0.55;
function sleepingBagGroundCandidateForRay(ray) {
  const o = ray.origin, dir = ray.direction;
  const lim = WORLD_SIZE / 2 - 2;
  let tHit = -1;
  const step = 0.08;
  for (let t = 0.24; t <= DEPLOY_E_REACH; t += step) {
    const x = o.x + dir.x * t, z = o.z + dir.z * t;
    if (Math.abs(x) > lim || Math.abs(z) > lim) break;
    if (o.y + dir.y * t <= sampleTerrain(x, z)) {
      let a = Math.max(0.05, t - step), b = t;
      for (let k = 0; k < 14; k++) {
        const m = (a + b) / 2;
        if (o.y + dir.y * m <= sampleTerrain(o.x + dir.x * m, o.z + dir.z * m)) b = m; else a = m;
      }
      tHit = (a + b) / 2;
      break;
    }
  }
  if (!(tHit > 0)) return null;
  const x = o.x + dir.x * tHit, z = o.z + dir.z * tHit;
  // Never place "through" a wall/structure: the first visible build surface
  // must not lie in front of the terrain hit.
  camera.updateMatrixWorld(true);
  _deployRay.set(ray.origin, ray.direction);
  const structuralHits = BUILD.pieces.length ? _deployRay.intersectObjects(BUILD.pieces.map((p) => p.group), true) : [];
  for (const h of structuralHits) {
    if (!h.object || !h.object.isMesh) continue;
    if (h.distance < tHit - 0.05) return null;
    break;
  }
  const rotQ = ((DEPLOY.rotationQuarter || 0) % 4 + 4) % 4;
  // Same facing convention as furniture on a slab: local +Z points at the
  // placer, R adds quarter turns.
  const baseYaw = Math.atan2(pos.x - x, pos.z - z);
  return sleepingBagGroundCandidateAt(x, z, baseYaw, rotQ, tHit);
}
// Pure ground validation for a selected world point (also used by the
// validatePlacement diagnostic API for ground bags). baseYaw is the unrotated
// facing yaw; rotQ adds the R quarter turns.
function sleepingBagGroundCandidateAt(x, z, baseYaw, rotQ = 0, aimDistance = null) {
  const spec = SLEEPING_BAG_SPEC;
  const groundHere = sampleTerrain(x, z);
  const yaw = baseYaw + rotQ * Math.PI / 2;
  const footprint = orientedFootprint(x, z, yaw, spec.width, spec.depth);
  // Every footprint corner is sampled: the bag rests on the highest point so
  // no corner is buried, and the spread must stay small enough that it does
  // not visibly float or bridge a dip.
  let cornerMin = Infinity, cornerMax = -Infinity;
  for (const [px, pz] of footprint) {
    const h = sampleTerrain(px, pz);
    if (h < cornerMin) cornerMin = h;
    if (h > cornerMax) cornerMax = h;
  }
  const under = terrainUnder(footprint);
  const relief = Math.max(under.max - under.min, cornerMax - cornerMin);
  // Sit on the highest corner, pressed up to 12 cm into the uphill side to
  // follow the slope; flat ground keeps base exactly at the terrain height.
  const base = Math.max(groundHere, cornerMax) - Math.min(0.12, Math.max(0, relief) * 0.35);
  let reason = null;
  if (groundHere <= 0.2 || cornerMin <= 0.2 || under.min <= 0.2) reason = 'must be on dry ground';
  if (!reason && under.slope > SLEEPING_BAG_GROUND_MAX_SLOPE) reason = 'ground is too steep';
  if (!reason && relief > SLEEPING_BAG_GROUND_MAX_RELIEF) reason = 'ground is too uneven';
  if (!reason) reason = furnitureColliderClipReason(spec, x, z, base, yaw, footprint);
  if (!reason) reason = bagFootprintClipReason(spec, x, z, base, yaw, footprint, null);
  if (!reason) reason = furniturePlayerClipReason(spec, x, z, base, yaw, footprint);
  return {
    type: 'sleeping_bag', valid: !reason, reason: reason || null, x, z, base, top: base, yaw,
    width: spec.width, depth: spec.depth, height: spec.height, shape: spec.shape,
    hostId: null, supportId: null, supportType: 'ground', ground: true,
    free: true, snapped: false, rotationQuarter: rotQ, footprint,
    aim: { x, y: base, z, distance: aimDistance == null ? Math.hypot(x - camera.position.x, z - camera.position.z) : aimDistance },
  };
}

// Apply the Tool Cupboard rules to any deployable candidate (doors, ladders,
// furniture, code locks, bags and cupboards alike): a new cupboard needs 60 m
// clearance from every other cupboard, and every other placement inside a
// covering cupboard needs the current stable player id on its authorization
// list. Returns the same candidate object with valid/reason updated.
function applyDeployCandidateGate(cand, kind) {
  if (!cand || typeof cand !== 'object') return cand;
  let x = Number(cand.x), z = Number(cand.z);
  if (!Number.isFinite(x) || !Number.isFinite(z)) {
    if (cand.doorId != null) {
      const door = DEPLOY.placed.find((q) => isDoorType(q.type) && q.id === cand.doorId);
      if (door) { x = Number(door.x); z = Number(door.z); }
    }
  }
  if (!Number.isFinite(x) || !Number.isFinite(z)) return cand;
  if ((kind || cand.type) === 'tool_cupboard' && cupboardSpacingConflict(x, z)) {
    cand.valid = false; cand.reason = 'too close to another Tool Cupboard';
    return cand;
  }
  const gate = coverCupboardReason(x, z);
  if (gate) { cand.valid = false; cand.reason = gate; }
  return cand;
}

function freeFurnitureCandidateForRay(ray, kind) {
  const spec = furnitureSpecFor(kind);
  if (!spec) return null;
  camera.updateMatrixWorld(true);
  const supports = BUILD.pieces.filter((p) => p.d && p.d.poly && (IS_FOUND(p.type) || IS_FLOOR(p.type)));
  if (!supports.length) return null;
  _deployRay.set(ray.origin, ray.direction);
  // Cast against every building piece so aiming at a wall/stair cannot place
  // "through" it onto a slab hidden behind. Other furniture is not a ray
  // blocker; it is a solid collider in the candidate validation below.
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
    const d = piece.d, x = hit.point.x, z = hit.point.z, base = piece.maxY;
    if (!pointInPoly([x, z], d.poly)) continue;
    const rotQ = ((DEPLOY.rotationQuarter || 0) % 4 + 4) % 4;
    // Every flat-surface deployable (clay furnace, Chest, Small Chest, and
    // any future furniture kind) faces its placer by default: local +Z points
    // from the aimed spot toward the player's current position. Walking or
    // turning around a slab therefore turns the preview with the player instead
    // of leaving chests fixed to a world axis. R still adds 90° quarter turns.
    const baseYaw = Math.atan2(pos.x - x, pos.z - z);
    const yaw = baseYaw + rotQ * Math.PI / 2;
    const footprint = spec.shape === 'box' ? orientedFootprint(x, z, yaw, spec.width, spec.depth) : null;
    let reason = furnitureSupportReason(spec, x, z, footprint, d.poly);
    if (!reason) reason = furnitureColliderClipReason(spec, x, z, base, yaw, footprint);
    if (!reason) reason = bagFootprintClipReason(spec, x, z, base, yaw, footprint, null);
    if (!reason) reason = furniturePlayerClipReason(spec, x, z, base, yaw, footprint);
    const cand = {
      type: kind, valid: !reason, reason: reason || null, x, z, base, top: base, yaw,
      width: spec.width, depth: spec.depth, height: spec.height, shape: spec.shape,
      hostId: piece.id, supportId: piece.id, supportType: piece.type,
      free: true, snapped: false, rotationQuarter: rotQ, footprint,
    };
    if (spec.shape === 'circle') cand.radius = spec.radius;
    return cand;
  }
  return null;
}
function furnaceCandidateForRay(ray) { return freeFurnitureCandidateForRay(ray, 'furnace'); }

function deployCandidateFor(kind, ray) {
  let cand = null;
  if (isDoorType(kind)) cand = doorCandidateForRay(ray, kind);
  else if (kind === 'ladder') cand = ladderCandidateForRay(ray);
  else if (kind === 'furnace' || kind === 'chest' || kind === 'small_chest' || kind === 'tool_cupboard') {
    cand = freeFurnitureCandidateForRay(ray, kind);
  } else if (kind === 'sleeping_bag') {
    // Ground or slab: the aimed slab top wins when there is one; otherwise the
    // terrain march below places the bag on dry ground.
    cand = freeFurnitureCandidateForRay(ray, 'sleeping_bag') || sleepingBagGroundCandidateForRay(ray);
  }
  // The lock query sweeps a Raycaster against door meshes (the other
  // candidate solvers only need the underlying Ray).
  else if (kind === 'code_lock') cand = codeLockCandidateForRay(_deployRay);
// Tool Cupboard authorization + 60 m cupboard spacing apply to every kind.
  return applyDeployCandidateGate(cand, kind);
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
  if (door.openT !== target) {
    const step = dt / DOOR_ANIM_TIME;
    door.openT = door.open ? Math.min(1, door.openT + step) : Math.max(0, door.openT - step);
    door.angle = -DOOR_OPEN_ANGLE * door.openT;
    door.pivot.rotation.y = door.angle;
    if (!door.open && door.openT === 0) addDoorCollider(door);
  }
  // A knock rattles the leaf briefly about its hinge without changing the
  // actual open/closed state or collider.
  if (door.knockT > 0) {
    const k = Math.max(0, door.knockT - dt);
    const phase = 1 - k / DOOR_KNOCK_TIME;
    const wobble = Math.sin(phase * Math.PI * 6) * DOOR_KNOCK_ANGLE * (1 - phase);
    if (!door.open || door.openT !== 1) door.pivot.rotation.y = door.angle + wobble;
    door.knockT = k;
    if (k <= 0) { door.knockT = 0; door.pivot.rotation.y = door.angle; }
  }
  if (door.lockModel) updateCodeLockEffects(door, dt);
}

function placeDoor(cand) {
  const frame = BUILD.pieces.find((p) => p.id === cand.hostId && p.type === 'wall_doorway');
  if (!frame) return null;
  const kind = isDoorType(cand.type) ? cand.type : 'door';
  const model = buildDoorModel(false, kind);
  model.root.position.set(cand.x, cand.base, cand.z);
  model.root.rotation.y = cand.yaw;
  deployGroup.add(model.root);
  const door = {
    id: DEPLOY.nextId++, type: kind, hostId: frame.id,
    group: model.root, pivot: model.pivot, meshes: model.meshes,
    x: cand.x, z: cand.z, base: cand.base, yaw: cand.yaw,
    open: false, openT: 0, angle: 0, animDuration: DOOR_ANIM_TIME,
    lock: null, lockModel: null, lockModelBack: null, lockModels: [], knockT: 0, knockCount: 0,
    colliderActive: false,
    collider: { t: 4, x: cand.x, z: cand.z, cs: Math.cos(cand.yaw), sn: Math.sin(cand.yaw),
      hx: DOOR_PANEL_W / 2, hz: DOOR_PANEL_T / 2, y0: cand.base + 0.03, y1: cand.base + DOOR_PANEL_H + 0.03, door: true },
  };
  model.root.userData.deploy = door;
  door.collider.deployableRef = door;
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
  const supportId = cand.supportId !== undefined ? cand.supportId : cand.hostId;
  const host = BUILD.pieces.find((p) => p.id === supportId && p.d && (IS_FOUND(p.type) || IS_FLOOR(p.type)));
  if (!host) return null;
  // Low-level placement: callers pass an already validated free-placement
  // candidate (or replicated authoritative state). The old 3x3 lattice
  // occupancy rule is gone; solid overlap is checked in the candidate test.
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

// ---- Chest placement / state helpers --------------------------------------
function makeChestCollider(rec) {
  return {
    t: 4, x: rec.x, z: rec.z, cs: Math.cos(rec.yaw), sn: Math.sin(rec.yaw),
    hx: rec.width / 2, hz: rec.depth / 2, y0: rec.base, y1: rec.base + rec.height,
    chest: rec,
  };
}
function normalizeChestItems(raw, slots) {
  const out = new Array(slots).fill(null);
  if (!Array.isArray(raw)) return out;
  for (let i = 0; i < Math.min(raw.length, slots); i++) {
    const s = raw[i];
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !ITEMS[s.id]) continue;
    const max = ITEMS[s.id].stack || 1;
    const count = Math.floor(Math.min(max, Number(s.count) || 0));
    if (count > 0) out[i] = { id: s.id, count };
  }
  return out;
}
function chestStateOf(rec) {
  return { items: rec.items.map((s) => s ? { id: s.id, count: s.count } : null) };
}
function applyChestState(rec, raw) {
  if (!rec || !isChestKind(rec.type)) return;
  const spec = CHEST_SPECS[rec.type], slots = spec.cols * spec.rows;
  const list = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? raw.items : null);
  rec.items = normalizeChestItems(list, slots);
  if (chestOpen && chestOpenRec === rec) renderChestUI();
}
function placeChest(cand) {
  const kind = cand && cand.type;
  const spec = chestSpecFor(kind);
  if (!spec) return null;
  const supportId = cand.supportId !== undefined ? cand.supportId : cand.hostId;
  const host = BUILD.pieces.find((p) => p.id === supportId && p.d && (IS_FOUND(p.type) || IS_FLOOR(p.type)));
  if (!host) return null;
  const model = buildChestModel(kind, {});
  const root = model.root;
  root.position.set(cand.x, cand.base, cand.z);
  root.rotation.set(0, cand.yaw, 0);
  deployGroup.add(root);
  const rec = {
    id: DEPLOY.nextId++, type: kind, hostId: host.id, supportId: host.id,
    group: root, meshes: model.meshes, lidPivot: model.lidPivot, lidOpen: 0,
    x: cand.x, z: cand.z, base: cand.base, top: cand.base, yaw: cand.yaw,
    width: spec.width, depth: spec.depth, height: spec.height, supportType: host.type,
    cols: spec.cols, rows: spec.rows, slots: spec.cols * spec.rows,
    items: new Array(spec.cols * spec.rows).fill(null), colliderActive: true,
  };
  rec.collider = makeChestCollider(rec);
  root.userData.deploy = rec; root.userData.chest = rec;
  addCollider(rec.collider);
  DEPLOY.placed.push(rec);
  if (MP && !applyingRemote) MP.publishDeployAdd(rec);
  return rec;
}

// ---- Sleeping bag + Tool Cupboard placement --------------------------------
// Both mirror placeChest: build the real world model at the candidate's
// transform, register the record in DEPLOY.placed and publish one deploy:add.
// The bag is low walk-over furniture (no blocking collider, height 0.26 <
// STEP_OVER); the cupboard is a real oriented-box collider (t:4) like a wall.
function makeCupboardCollider(rec) {
  return {
    t: 4, x: rec.x, z: rec.z, cs: Math.cos(rec.yaw), sn: Math.sin(rec.yaw),
    hx: rec.width / 2, hz: rec.depth / 2, y0: rec.base, y1: rec.base + rec.height,
    cupboard: rec,
  };
}
function placeSleepingBag(cand) {
  if (!cand || cand.type !== 'sleeping_bag') return null;
  const spec = SLEEPING_BAG_SPEC;
  const x = Number(cand.x), z = Number(cand.z), base = Number(cand.base) || 0, yaw = Number(cand.yaw) || 0;
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  const supportId = cand.supportId !== undefined ? cand.supportId : cand.hostId;
  const host = supportId != null ? BUILD.pieces.find((p) => p.id === supportId) : null;
  const model = buildSleepingBagModel({});
  const root = model.root;
  root.position.set(x, base, z);
  root.rotation.set(0, yaw, 0);
  deployGroup.add(root);
  const rec = {
    id: DEPLOY.nextId++, type: 'sleeping_bag',
    hostId: cand.hostId !== undefined ? cand.hostId : (host ? host.id : null),
    supportId: host ? host.id : (cand.supportId !== undefined ? cand.supportId : null),
    group: root, meshes: model.meshes,
    x, z, base, top: base, yaw,
    width: spec.width, depth: spec.depth, height: spec.height,
    supportType: cand.supportType || (host ? host.type : 'ground'),
    name: SLEEPING_BAG_DEFAULT_NAME, cooldownUntil: 0,
    owner: currentPlayerIdentity(),
  };
  root.userData.deploy = rec; root.userData.sleepingBag = rec;
  DEPLOY.placed.push(rec);
  if (MP && !applyingRemote) MP.publishDeployAdd(rec);
  return rec;
}
function placeToolCupboard(cand) {
  if (!cand || cand.type !== 'tool_cupboard') return null;
  const spec = TOOL_CUPBOARD_SPEC;
  const x = Number(cand.x), z = Number(cand.z), base = Number(cand.base) || 0, yaw = Number(cand.yaw) || 0;
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  const supportId = cand.supportId !== undefined ? cand.supportId : cand.hostId;
  const host = supportId != null
    ? BUILD.pieces.find((p) => p.id === supportId && p.d && (IS_FOUND(p.type) || IS_FLOOR(p.type))) : null;
  const model = buildToolCupboardModel({});
  const root = model.root;
  root.position.set(x, base, z);
  root.rotation.set(0, yaw, 0);
  deployGroup.add(root);
  const rec = {
    id: DEPLOY.nextId++, type: 'tool_cupboard',
    hostId: cand.hostId !== undefined ? cand.hostId : (host ? host.id : null),
    supportId: host ? host.id : (cand.supportId !== undefined ? cand.supportId : null),
    group: root, meshes: model.meshes,
    x, z, base, top: base, yaw,
    width: spec.width, depth: spec.depth, height: spec.height,
    supportType: cand.supportType || (host ? host.type : ''),
    owner: currentPlayerIdentity(), authorized: [],
    colliderActive: true,
  };
  rec.collider = makeCupboardCollider(rec);
  root.userData.deploy = rec; root.userData.toolCupboard = rec;
  addCollider(rec.collider);
  DEPLOY.placed.push(rec);
  if (MP && !applyingRemote) MP.publishDeployAdd(rec);
  return rec;
}

// Replicas: called by stage 17's applyRemoteDeployAdd for every deploy:add
// broadcast / snapshot entry (wrapped in withRemoteApply there). Each returns
// the new local record and stamps the room identity fields on it.
const _deployNum = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
function placeSleepingBagReplica(msg, hostId) {
  if (!msg || msg.type !== 'sleeping_bag') return null;
  const data = msg.data || {};
  let rec = null;
  withRemoteApply(() => {
    rec = placeSleepingBag({
      type: 'sleeping_bag',
      hostId: hostId != null ? hostId : null, supportId: hostId != null ? hostId : null,
      x: _deployNum(data.x), z: _deployNum(data.z), base: _deployNum(data.base), yaw: _deployNum(data.yaw),
      supportType: data.supportType || (hostId != null ? '' : 'ground'),
    });
  });
  if (!rec) return null;
  rec.owner = msg.owner || rec.owner; rec.netOwner = msg.owner || rec.owner;
  rec.netUid = msg.uid; rec.netNid = msg.nid;
  if (typeof data.name === 'string' && data.name) rec.name = data.name;
  if (Number.isFinite(Number(data.cooldownUntil))) rec.cooldownUntil = Math.max(0, Number(data.cooldownUntil));
  return rec;
}
function placeToolCupboardReplica(msg, hostId) {
  if (!msg || msg.type !== 'tool_cupboard') return null;
  const data = msg.data || {};
  let rec = null;
  withRemoteApply(() => {
    rec = placeToolCupboard({
      type: 'tool_cupboard',
      hostId: hostId != null ? hostId : null, supportId: hostId != null ? hostId : null,
      x: _deployNum(data.x), z: _deployNum(data.z), base: _deployNum(data.base), yaw: _deployNum(data.yaw),
      supportType: data.supportType || '',
    });
  });
  if (!rec) return null;
  rec.owner = msg.owner || rec.owner; rec.netOwner = msg.owner || rec.owner;
  rec.netUid = msg.uid; rec.netNid = msg.nid;
  rec.authorized = Array.isArray(msg.authorized) ? msg.authorized.slice() : [];
  return rec;
}
// Prompt-level aliases: stage 17 calls place*Replica; these names describe the
// same replica path for other callers.
function applyRemoteSleepingBagAdd(msg, hostId) { return placeSleepingBagReplica(msg, hostId); }
function applyRemoteToolCupboardAdd(msg, hostId) { return placeToolCupboardReplica(msg, hostId); }

function removeDeployable(rec) {
  if (isDoorType(rec.type)) {
    removeDoorCollider(rec);
    if (codePadOpen && codePadDoorRec === rec) closeCodePad(false);
    if (codeLockRadialOpen && codeLockRadialDoor === rec) closeCodeLockRadial(false);
    if (codeLockHold && codeLockHold.door === rec) codeLockHold = null;
  }
  if (rec.type === 'furnace') {
    if (rec.colliderActive) { removeCollider(rec.collider); rec.colliderActive = false; }
    const fi = FURNACES.indexOf(rec); if (fi >= 0) FURNACES.splice(fi, 1);
    updateFurnaceFire(rec.model.parts, false, 0);
    if (furnaceOpenRec === rec) closeFurnace();
  }
  if (isChestKind(rec.type)) {
    if (rec.colliderActive) { removeCollider(rec.collider); rec.colliderActive = false; }
    if (chestOpenRec === rec) closeChest(false);
  }
  if (rec.type === 'tool_cupboard') {
    if (rec.colliderActive) { removeCollider(rec.collider); rec.colliderActive = false; }
    // A vanished cupboard must not leave its hold/radial targeting a dead rec.
    if (cupboardHold && cupboardHold.rec === rec) cupboardHold = null;
    if (cupboardRadialRec === rec) { if (cupboardRadialOpen) closeCupboardRadial(false); }
    // Any authorization it used to grant disappears with it: re-evaluate a
    // pending placement/dialog-less UI through the normal candidate refresh.
  }
  if (rec.type === 'sleeping_bag') {
    // Removed (Hammer pickup, C4, host teardown): close any UI or gesture that
    // was still pointing at this bag without applying a choice.
    if (bagHold && bagHold.rec === rec) bagHold = null;
    if (bagRadialRec === rec) { if (bagRadialOpen) closeBagRadial(false); }
    if (bagDialogRec === rec) { if (bagDialogOpen) closeBagDialog(false); }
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
    if (!isDoorType(rec.type)) continue;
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
  // An OPEN door's virtual closed-leaf footprint overlaps anything visible
  // through the doorway. Accessible containers under the crosshair win: E opens
  // the chest / starts the furnace gesture just inside an open doorway instead
  // of closing the door. A closed door occludes the container (crosshair is
  // null), so E still operates the door; holding E on a furnace keeps its hold
  // state machine.
  if (best.open && chestUnderCrosshair()) return false;
  if (best.open && (furnaceHold || furnaceUnderCrosshair())) return false;
  return interactDoor(best);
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
  // Output is withdrawn by dragging from its slot. The old Take Outputs
  // button/labels/readouts/hint were removed by owner request: the furnace
  // sidebar visibly shows only its title, square slots and Turn On/Off.
  for (const el of furnaceSlotEls) {
    const kind = el.dataset.furnaceSlot, i = Number(el.dataset.index);
    const stack = kind === 'fuel' ? f.fuel : kind === 'ore' ? f.ore[i] : f.output[i];
    paintFurnaceSlot(el, stack);
  }
}

function startFurnaceDrag(rec, kind, index, el, e, split) {
  const stack = kind === 'fuel' ? rec.fuel : kind === 'ore' ? rec.ore[index] : rec.output[index];
  if (!stack || stack.count <= 0) return;
  beginStackDrag({ furnace: rec, kind, index }, el, e, !!split);
}

// `src` is the drag descriptor `{ furnace, kind, index }`, optionally carrying
// a middle-click split half (`src.split`/`src.carried`). With a carried half
// only that half moves; the furnace slot keeps its floor(n/2) remainder and
// the drag-end restore returns any overflow/cancel to the same slot.
function withdrawFurnaceStack(src, invIndex) {
  const rec = src.furnace, kind = src.kind, index = src.index;
  if (!rec || rec.type !== 'furnace' || !Number.isInteger(invIndex) || invIndex < 0 || invIndex >= inv.length) return false;
  if (!containerAccessOk(rec)) { enforceOpenContainerAccess(); return false; }
  const carried = src.split && src.carried ? src.carried : null;
  let stack;
  if (carried) stack = carried;
  else if (kind === 'fuel') stack = rec.fuel;
  else if (kind === 'ore') stack = rec.ore[index];
  else if (kind === 'output') stack = rec.output[index];
  if (!stack || stack.count <= 0) return false;
  const dst = inv[invIndex], max = stackMaxFor(stack.id);
  if (dst && dst.id !== stack.id) return false;
  const room = dst ? Math.max(0, max - dst.count) : max;
  // Fuel burns continuously, so its stack may have a partial unit left from
  // the fuel currently being consumed. Only whole wood units can move into
  // the player's normal (integer-count) inventory stacks; the partial burning
  // unit stays in the firebox until burnt or the player leaves it behind.
  const available = kind === 'fuel' ? Math.floor(stack.count + 1e-9) : stack.count;
  const take = Math.min(available, room);
  if (take <= 0) return false;
  if (dst) dst.count += take; else inv[invIndex] = { id: stack.id, count: take };
  stack.count -= take;
  if (!carried) {
    if (kind === 'fuel') {
      // Taking the stack takes every whole unit; a leftover sub-unit of the
      // currently burning log cannot be placed in inventory, so finish that
      // partial unit instead of leaving an invisible fraction in the firebox.
      if (stack.count < 1 - 1e-9) stack.count = 0;
      if (stack.count <= 0 && rec.on) { rec.fuel.count = 0; rec.on = false; }
    }
    else if (stack.count <= 0) { if (kind === 'ore') rec.ore[index] = null; else rec.output[index] = null; }
  }
  syncHeldAfterTransfer(invIndex);
  renderSlots(); renderFurnaceUI();
  if (MP && !applyingRemote) MP.publishFurnace(rec);
  return true;
}

// Shared deposit core: `item` is either the inventory stack at srcSlot (normal
// drag / shift-click) or the carried half of a middle-click split (`carried`),
// which is not part of inv. Returns false when the target slot rejects it.
function depositInventoryStackToFurnace(srcSlot, rec, item, kind, index, carried) {
  if (!rec || !item || item.count <= 0 || !furnaceOpen) return false;
  if (!containerAccessOk(rec)) { enforceOpenContainerAccess(); return false; }
  if (!furnaceSlotAccepts(kind, item.id)) return false; // wrong fuel/ore or any deposit to output
  let take;
  if (kind === 'fuel') {
    if (item.id !== 'wood') return false;
    take = Math.min(item.count, Math.floor(MAX_STACK - rec.fuel.count + 1e-9));
    if (take <= 0) return false;
    rec.fuel.count += take; rec.fuel.id = 'wood';
  } else if (kind === 'ore' && index >= 0 && index < rec.ore.length) {
    if (!isFurnaceOre(item.id)) return false;
    const dst = rec.ore[index];
    if (dst && dst.id !== item.id) return false; // deposit into the other ore slot instead
    take = Math.min(item.count, dst ? Math.max(0, MAX_STACK - dst.count) : MAX_STACK);
    if (take <= 0) return false;
    if (!dst) rec.ore[index] = { id: item.id, count: 0 };
    rec.ore[index].count += take;
  } else return false;
  item.count -= take;
  if (!carried) {
    if (item.count <= 0) inv[srcSlot] = null;
    syncHeldAfterTransfer(srcSlot);
  }
  renderSlots(); renderFurnaceUI();
  if (MP && !applyingRemote) MP.publishFurnace(rec);
  return true;
}

function depositInventorySlotToFurnace(srcSlot, fEl, carried) {
  const rec = furnaceOpenRec;
  const item = carried || inv[srcSlot];
  if (!rec || !item || !furnaceOpen) return false;
  const kind = fEl.dataset.furnaceSlot, index = Number(fEl.dataset.index);
  return depositInventoryStackToFurnace(srcSlot, rec, item, kind, index, carried || null);
}

// Shift-click while the furnace is open: wood fills the firebox and ore fills
// a matching ore stack first and then an empty ore slot; output slots are
// never deposit targets. Any remainder stays in the clicked inventory slot.
function autoTransferInventoryToFurnace(srcSlot) {
  const rec = furnaceOpenRec, item = inv[srcSlot];
  if (!rec || rec.type !== 'furnace' || !item || item.count <= 0 || !furnaceOpen) return 0;
  if (!containerAccessOk(rec)) { enforceOpenContainerAccess(); return 0; }
  let moved = 0;
  if (item.id === 'wood') {
    const before = item.count;
    if (depositInventoryStackToFurnace(srcSlot, rec, item, 'fuel', 0, null)) moved += before - item.count;
    return moved;
  }
  if (!isFurnaceOre(item.id)) return 0;
  while (item.count > 0) {
    // Matching ore stack with room first, then an empty ore slot; repeat so an
    // oversized /give stack can span both slots without touching output.
    let idx = -1;
    for (let i = 0; i < rec.ore.length; i++) {
      const s = rec.ore[i];
      if (s && s.id === item.id && s.count < MAX_STACK) { idx = i; break; }
    }
    if (idx < 0) idx = rec.ore.findIndex((s) => !s);
    if (idx < 0) break;
    const before = item.count;
    if (!depositInventoryStackToFurnace(srcSlot, rec, item, 'ore', idx, null)) break;
    moved += before - item.count;
  }
  return moved;
}

// Shift-click a furnace stack to take it straight into the inventory. Works
// for fuel, ore and finished output alike; only whole wood units can leave the
// firebox and the partial burning unit is finished like a normal withdrawal.
function autoTransferFurnaceStackToInventory(rec, kind, index) {
  if (!rec || rec.type !== 'furnace' || !furnaceOpen || furnaceOpenRec !== rec) return 0;
  if (!containerAccessOk(rec)) { enforceOpenContainerAccess(); return 0; }
  let stack;
  if (kind === 'fuel') stack = rec.fuel;
  else if (kind === 'ore') stack = rec.ore[index];
  else if (kind === 'output') stack = rec.output[index];
  else return 0;
  if (!stack || stack.count <= 0) return 0;
  const available = kind === 'fuel' ? Math.floor(stack.count + 1e-9) : stack.count;
  if (available <= 0) return 0;
  const take = Math.min(available, inventoryRoomFor(stack.id));
  if (take <= 0) return 0;
  addItemAndSyncHeld(stack.id, take);
  stack.count -= take;
  if (kind === 'fuel') {
    if (stack.count < 1 - 1e-9) stack.count = 0;
    if (stack.count <= 0 && rec.on) { rec.fuel.count = 0; rec.on = false; }
  } else if (stack.count <= 0) {
    if (kind === 'ore') rec.ore[index] = null; else rec.output[index] = null;
  }
  renderSlots(); renderFurnaceUI();
  if (MP && !applyingRemote) MP.publishFurnace(rec);
  return take;
}

function collectFurnaceOutputs(rec) {
  if (!rec || rec.type !== 'furnace') return 0;
  if (!containerAccessOk(rec)) { enforceOpenContainerAccess(); return 0; }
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
    if (e.button !== 0 && e.button !== 1) return;
    e.preventDefault();
    const f = furnaceOpenRec; if (!f || !furnaceOpen) return;
    const kind = el.dataset.furnaceSlot, index = Number(el.dataset.index);
    const stack = kind === 'fuel' ? f.fuel : kind === 'ore' ? f.ore[index] : f.output[index];
    if (!stack || stack.count <= 0) return;
    if (e.button === 0 && e.shiftKey) { autoTransferFurnaceStackToInventory(f, kind, index); return; }
    if (stack && stack.count > 0) startFurnaceDrag(f, kind, index, el, e, e.button === 1);
  });
}
furnaceToggleBtn.addEventListener('click', () => {
  const f = furnaceOpenRec; if (!f) return;
  furnaceToggle(f);
  renderFurnaceUI();
});
// There is deliberately no Take Outputs button anymore. Drag output stacks
// from their slots; collectFurnaceOutputs remains available as a plain helper
// for existing automation/diagnostic callers.

// ---- Shared container access policy (same helper the server runs) ----------
// A chest or furnace is usable only while the local eye can both reach its
// volume and see its centre. shared/container-access.js mirrors the real wall /
// doorway / window / floor / closed-door geometry, so a container occluded by a
// solid wall, a window's glass, a closed door leaf or a floor slab is not a
// crosshair target and cannot be opened. The authoritative Room re-runs this
// exact policy on chest:set / furnace:set from the player's server position.
function containerAccessCheck(rec) {
  const policy = globalThis.DustContainerAccess;
  if (!policy || !rec) return { ok: false, reason: 'unknown_container' };
  return policy.evaluateContainerAccess({ eye: camera.position, container: rec, builds: BUILD.pieces, deployables: DEPLOY.placed });
}
function containerAccessOk(rec) { return containerAccessCheck(rec).ok; }
// A non-modal chest/furnace panel stays open while the player keeps moving, so
// walk-away / walk-behind-a-wall must close it before the next edit: otherwise
// the server (correctly) refuses the write and the UI would be editing state it
// no longer owns. Called every frame from updateDeployHold and before every
// transfer mutation. Returns true when it closed a panel.
function enforceOpenContainerAccess() {
  const openRec = chestOpen ? chestOpenRec : (furnaceOpen ? furnaceOpenRec : null);
  if (!openRec) return false;
  const access = containerAccessCheck(openRec);
  if (access.ok) return false;
  const wasChest = chestOpenRec === openRec, wasFurnace = furnaceOpenRec === openRec;
  if (wasChest) closeChest(true);
  if (wasFurnace) closeFurnace(true);
  deployNotice(access.reason === 'too_far' ? 'Moved out of reach of the container.' : 'Lost line of sight to the container.');
  return wasChest || wasFurnace;
}

function furnaceUnderCrosshair(maxDist = 5.5) {
  camera.updateMatrixWorld(true);
  _deployRay.setFromCamera(_deployCenter, camera);
  let best = null, bestDist = maxDist;
  for (const rec of FURNACES) {
    // Wall/door/glass/floor occlusion and reach are decided by the shared
    // policy; a furnace behind a solid wall is never under the crosshair.
    if (!containerAccessOk(rec)) continue;
    rec.group.updateMatrixWorld(true);
    const hits = _deployRay.intersectObject(rec.group, true);
    for (const h of hits) if (h.distance < bestDist && h.object && h.object.isMesh) { bestDist = h.distance; best = rec; }
  }
  return best;
}

function openFurnace(rec) {
  if (!rec || rec.type !== 'furnace') return false;
  // Reach + line of sight to the furnace (same gate the server applies to
  // furnace:set): no opening a furnace through a wall, closed door or glass.
  if (!containerAccessOk(rec)) return false;
  if (furnaceOpen || chestOpen || backpackOpen || optionsOpen || invOpen || craftOpen || BUILD.mode === 'build' || BUILD.radialOpen || codePadOpen || codeLockRadialOpen) return false;
  setSoftLock(false);
  furnaceOpen = true; furnaceOpenRec = rec;
  document.body.classList.add('furnace-open');
  furnaceEl.classList.add('open'); furnaceEl.setAttribute('aria-hidden', 'false');
  // Show the normal inventory grid next to the workbench for drag-and-drop.
  upperEl.classList.add('open'); titleEl.classList.add('open');
  // Do not clear movement keys here: the sidebar is non-modal and WASD/Space
  // must keep moving the player while the furnace inventory is open.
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
  if (!rec || rec.type !== 'furnace' || !DEPLOY.placed.includes(rec) || furnaceRadialOpen || codePadOpen || codeLockRadialOpen) return false;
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

// ---- Chest storage sidebar, item transfers and R rotation -----------------
const chestEl = document.getElementById('chest-ui');
const chestGridEl = document.getElementById('chest-grid');
const chestTitleEl = document.getElementById('chest-title');
let chestSlotEls = [];

function chestUnderCrosshair(maxDist = CHEST_REACH) {
  camera.updateMatrixWorld(true);
  _deployRay.setFromCamera(_deployCenter, camera);
  let best = null, bestDist = maxDist;
  for (const rec of DEPLOY.placed) {
    if (!isChestKind(rec.type)) continue;
    // Reach + line of sight from the shared policy: a chest hidden behind a
    // wall, closed door, window glass or floor slab is not a valid target even
    // when the ray happens to pass through its model.
    if (!containerAccessOk(rec)) continue;
    rec.group.updateMatrixWorld(true);
    const hits = _deployRay.intersectObject(rec.group, true);
    for (const h of hits) {
      if (!h.object || !h.object.isMesh) continue;
      if (h.distance < bestDist) { bestDist = h.distance; best = rec; }
    }
  }
  return best;
}
function buildChestGrid(rec) {
  chestGridEl.replaceChildren(); chestSlotEls = [];
  const n = rec.items.length;
  for (let i = 0; i < n; i++) {
    const el = document.createElement('div');
    el.className = 'chest-slot';
    el.dataset.chestSlot = String(i);
    el.setAttribute('aria-label', CHEST_SPECS[rec.type].label + ' slot ' + (i + 1));
    const cnt = document.createElement('span'); cnt.className = 'chest-count';
    el.appendChild(cnt);
    el.addEventListener('mousedown', (e) => {
      if ((e.button !== 0 && e.button !== 1) || !chestOpen || chestOpenRec !== rec) return;
      e.preventDefault();
      const stack = rec.items[i];
      if (!stack || stack.count <= 0) return;
      if (e.button === 0 && e.shiftKey) { autoTransferChestStackToInventory(rec, i); return; }
      beginStackDrag({ chest: rec, slot: i }, el, e, e.button === 1);
    });
    chestGridEl.appendChild(el); chestSlotEls.push(el);
  }
}
function renderChestUI() {
  const rec = chestOpenRec;
  if (!chestOpen || !rec) return;
  if (!DEPLOY.placed.includes(rec)) { closeChest(false); return; }
  if (chestSlotEls.length !== rec.items.length) buildChestGrid(rec);
  chestTitleEl.textContent = CHEST_SPECS[rec.type].label;
  for (let i = 0; i < chestSlotEls.length; i++) {
    const el = chestSlotEls[i], item = rec.items[i];
    el.style.backgroundImage = item ? 'url("' + ITEMS[item.id].iconUrl + '")' : '';
    el.dataset.item = item ? item.id : '';
    const cnt = el.querySelector('.chest-count');
    if (cnt) cnt.textContent = item && item.count > 1 ? 'x' + item.count : '';
    el.title = item ? ITEMS[item.id].name + ' ×' + item.count : '';
  }
  renderSlots();
}
function openChest(rec) {
  if (!rec || !isChestKind(rec.type) || !DEPLOY.placed.includes(rec)) return false;
  // Reach + line of sight to the chest (same gate the server applies to
  // chest:set): no opening a chest through a wall, closed door or glass.
  if (!containerAccessOk(rec)) return false;
  if (chestOpen || furnaceOpen || furnaceRadialOpen || backpackOpen || optionsOpen || invOpen || craftOpen || playerDead ||
      BUILD.mode === 'build' || BUILD.radialOpen || codePadOpen || codeLockRadialOpen || chatOpen) return false;
  setSoftLock(false);
  chestOpen = true; chestOpenRec = rec;
  document.body.classList.add('chest-open');
  chestEl.classList.add('open'); chestEl.setAttribute('aria-hidden', 'false');
  chestEl.setAttribute('aria-label', CHEST_SPECS[rec.type].label);
  upperEl.classList.add('open'); titleEl.classList.add('open');
  // Non-modal sidebar: leave movement keys alone so WASD/Shift/Space remain live.
  primaryHeld = false;
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  locked = false;
  syncOverlay(); buildChestGrid(rec); renderChestUI();
  return true;
}
function closeChest(relock = true) {
  if (!chestOpen) return;
  chestOpen = false; chestOpenRec = null;
  document.body.classList.remove('chest-open');
  chestEl.classList.remove('open'); chestEl.setAttribute('aria-hidden', 'true');
  if (!invOpen) { upperEl.classList.remove('open'); titleEl.classList.remove('open'); }
  if (drag) { endDragVisuals(); drag = null; }
  if (relock) requestLock();
  syncOverlay();
}
function publishChestItems(rec) {
  if (!rec || !isChestKind(rec.type)) return;
  if (MP && !applyingRemote) MP.publishChest(rec);
}
function withdrawChestStack(src, invIndex) {
  const rec = src && src.chest;
  if (!rec || !isChestKind(rec.type) || !DEPLOY.placed.includes(rec) || !chestOpen || chestOpenRec !== rec) return false;
  if (!containerAccessOk(rec)) { enforceOpenContainerAccess(); return false; }
  if (!Number.isInteger(invIndex) || invIndex < 0 || invIndex >= inv.length) return false;
  // For a middle-click split only the carried half moves; the chest slot keeps
  // its floor(n/2) remainder and the drag-end restore returns overflow/cancel.
  const carried = src.split && src.carried ? src.carried : null;
  const stack = carried || rec.items[src.slot]; if (!stack || stack.count <= 0) return false;
  const dst = inv[invIndex], max = stackMaxFor(stack.id);
  if (dst && dst.id !== stack.id) return false;
  const room = dst ? Math.max(0, max - dst.count) : max;
  const take = Math.min(stack.count, room);
  if (take <= 0) return false;
  if (dst) dst.count += take; else inv[invIndex] = { id: stack.id, count: take };
  stack.count -= take;
  if (!carried && stack.count <= 0) rec.items[src.slot] = null;
  syncHeldAfterTransfer(invIndex);
  renderSlots(); renderChestUI();
  publishChestItems(rec);
  return true;
}
function depositInventorySlotToChest(srcSlot, chestIndex, carried) {
  const rec = chestOpenRec, item = carried || inv[srcSlot];
  if (!rec || !item || !chestOpen || !isChestKind(rec.type)) return false;
  if (!containerAccessOk(rec)) { enforceOpenContainerAccess(); return false; }
  if (!Number.isInteger(chestIndex) || chestIndex < 0 || chestIndex >= rec.items.length) return false;
  const dst = rec.items[chestIndex], max = stackMaxFor(item.id);
  if (dst && dst.id !== item.id) return false;
  const room = dst ? Math.max(0, max - dst.count) : max;
  const move = Math.min(item.count, room);
  if (move <= 0) return false;
  if (dst) dst.count += move; else rec.items[chestIndex] = { id: item.id, count: move };
  item.count -= move;
  if (!carried) {
    if (item.count <= 0) inv[srcSlot] = null;
    syncHeldAfterTransfer(srcSlot);
  }
  renderSlots(); renderChestUI();
  publishChestItems(rec);
  return true;
}
function moveChestStack(rec, from, to, carried) {
  if (!rec || !isChestKind(rec.type) || !Number.isInteger(from) || !Number.isInteger(to)) return false;
  if (!containerAccessOk(rec)) { enforceOpenContainerAccess(); return false; }
  if (from < 0 || to < 0 || from >= rec.items.length || to >= rec.items.length) return false;
  if (carried) {
    // Middle-click split inside the same chest: only the carried half moves,
    // and only into an empty or same-item slot. The drag-end restore puts any
    // leftover (or a cancelled/rejected drop) back into the source slot.
    if (from === to || !carried || carried.count <= 0) return false;
    const dst = rec.items[to];
    if (dst && dst.id !== carried.id) return false;
    const max = stackMaxFor(carried.id);
    const room = dst ? Math.max(0, max - dst.count) : max;
    const move = Math.min(carried.count, room);
    if (move <= 0) return false;
    if (dst) dst.count += move; else rec.items[to] = { id: carried.id, count: move };
    carried.count -= move;
    if (chestOpenRec === rec) renderChestUI();
    publishChestItems(rec);
    return true;
  }
  if (from === to) return false;
  const a = rec.items[from], b = rec.items[to];
  if (!a || a.count <= 0) return false;
  if (b && b.id === a.id) {
    const max = stackMaxFor(a.id), room = Math.max(0, max - b.count), move = Math.min(a.count, room);
    if (move <= 0) return false;
    b.count += move; a.count -= move; if (a.count <= 0) rec.items[from] = null;
  } else {
    rec.items[to] = a; rec.items[from] = b || null;
  }
  if (chestOpenRec === rec) renderChestUI();
  publishChestItems(rec);
  return true;
}
// Shift-click while a chest is open: the clicked inventory stack fills the
// chest's matching stacks first and then its empty slots; any remainder stays
// in the inventory. Works for both chest (48) and small chest (18).
function autoTransferInventoryToChest(srcSlot) {
  const rec = chestOpenRec, item = inv[srcSlot];
  if (!rec || !item || item.count <= 0 || !chestOpen || !isChestKind(rec.type)) return 0;
  if (!containerAccessOk(rec)) { enforceOpenContainerAccess(); return 0; }
  const before = item.count;
  const left = addStackToSlotList(rec.items, item.id, before);
  const moved = before - left;
  if (moved <= 0) return 0;
  item.count -= moved;
  if (item.count <= 0) inv[srcSlot] = null;
  syncHeldAfterTransfer(srcSlot);
  renderSlots(); renderChestUI();
  publishChestItems(rec);
  return moved;
}
// Shift-click a chest stack: move as much as fits straight into the inventory
// (existing addItem order: matching stacks first, then empty slots).
function autoTransferChestStackToInventory(rec, index) {
  if (!rec || !isChestKind(rec.type) || !chestOpen || chestOpenRec !== rec || !DEPLOY.placed.includes(rec)) return 0;
  if (!containerAccessOk(rec)) { enforceOpenContainerAccess(); return 0; }
  if (!Number.isInteger(index) || index < 0 || index >= rec.items.length) return 0;
  const stack = rec.items[index];
  if (!stack || stack.count <= 0) return 0;
  const move = Math.min(stack.count, inventoryRoomFor(stack.id));
  if (move <= 0) return 0;
  addItemAndSyncHeld(stack.id, move);
  stack.count -= move;
  if (stack.count <= 0) rec.items[index] = null;
  renderSlots(); renderChestUI();
  publishChestItems(rec);
  return move;
}
// R rotates the intended placement angle of chests and furnaces by 90 degrees.
// It lives on the real keydown path so probes and players use the same gesture.
function rotateHeldDeployable() {
  const id = heldDeployableId();
  if (!id || !isRotatableDeployable(id)) return false;
  DEPLOY.rotationQuarter = (DEPLOY.rotationQuarter + 1) % 4;
  updateDeploy(0);
  return true;
}
document.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyR' || e.repeat) return;
  if (BUILD.mode === 'build') return; // building plan's own R binding owns that mode
  if (rotateHeldDeployable()) e.preventDefault();
});

// ============================================================================
// Code lock hardware: a physical keypad board mounted on a door leaf
// ============================================================================
// State is stored on the door record (`door.lock`) and replicated through the
// room; the model is parented to the door's hinge pivot, so opening/closing
// carries the lock, board, lights and keypad texture with the leaf. The
// hardware is mounted on BOTH faces of every locked door (`lockModel` on the
// side it was placed from, `lockModelBack` on the opposite face facing
// outward), with one shared lock state, lights and zap on both sides.
const DOOR_KNOCK_TIME = 0.42;
const DOOR_KNOCK_ANGLE = 0.095;
const CODE_LOCK_REACH = 4.2;
const CODE_LOCK_HOLD_TIME = 0.34;
const CODE_LOCK_ZAP_TIME = 0.58;
const CODE_LOCK_W = 0.27;
const CODE_LOCK_H = 0.46;
const CODE_LOCK_T = 0.058;
const CODE_LOCK_MOUNT_X = 0.88;
const CODE_LOCK_MOUNT_Y = 1.45;
const CODE_LOCK_FACE_Y = -0.066;
const CODE_LOCK_BULB_R = 0.038;
const codeLockBoardMat = new THREE.MeshStandardMaterial({ color: 0x20333d, roughness: 0.58, metalness: 0.32 });
const codeLockEdgeMat = new THREE.MeshStandardMaterial({ color: 0x0b141a, roughness: 0.7, metalness: 0.25 });
const codeLockScrewMat = new THREE.MeshStandardMaterial({ color: 0x7d9299, roughness: 0.45, metalness: 0.68 });
capFog(codeLockBoardMat); capFog(codeLockEdgeMat); capFog(codeLockScrewMat);
const codeLockBulbGeo = new THREE.SphereGeometry(CODE_LOCK_BULB_R, 16, 10);
const codeLockScrewGeo = new THREE.SphereGeometry(0.010, 8, 6);
const CODE_LOCK_GREEN_ON = 0x54ff92, CODE_LOCK_GREEN_OFF = 0x163b2a;
const CODE_LOCK_RED_ON = 0xff514b, CODE_LOCK_RED_OFF = 0x3d181a;

function makeCodeLockKeypadTexture() {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 334;
  const c = cv.getContext('2d');
  c.fillStyle = '#091318'; c.beginPath(); c.roundRect(0, 0, 256, 334, 20); c.fill();
  c.strokeStyle = '#39515e'; c.lineWidth = 4; c.stroke();
  const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];
  c.textAlign = 'center'; c.textBaseline = 'middle';
  for (let i = 0; i < 12; i++) {
    const col = i % 3, row = Math.floor(i / 3);
    const x = 16 + col * 78, y = 15 + row * 78;
    const g = c.createLinearGradient(x, y, x, y + 62);
    g.addColorStop(0, '#536b78'); g.addColorStop(.12, '#3b515e'); g.addColorStop(1, '#253641');
    c.fillStyle = '#071116'; c.beginPath(); c.roundRect(x + 2, y + 3, 66, 61, 12); c.fill();
    c.fillStyle = g; c.beginPath(); c.roundRect(x, y, 66, 60, 12); c.fill();
    c.strokeStyle = '#708b98'; c.lineWidth = 2; c.stroke();
    c.fillStyle = '#e3f5f2'; c.font = '800 39px ui-monospace, Consolas, monospace';
    c.fillText(digits[i], x + 33, y + 32);
    c.fillStyle = 'rgba(255,255,255,.11)'; c.beginPath(); c.roundRect(x + 9, y + 5, 48, 4, 2); c.fill();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  tex.needsUpdate = true;
  return tex;
}

function makeCodeLockZapTexture() {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 384;
  const c = cv.getContext('2d');
  c.clearRect(0, 0, 256, 384);
  c.lineCap = 'round'; c.lineJoin = 'round';
  const rng = mulberry32(0xc0de1a7);
  const glow = c.createRadialGradient(128, 192, 10, 128, 192, 150);
  glow.addColorStop(0, 'rgba(117,231,255,.22)'); glow.addColorStop(.65, 'rgba(61,154,255,.08)'); glow.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = glow; c.fillRect(0, 0, 256, 384);
  const bolt = (x0, y0, x1, y1, segs, jitter) => {
    c.beginPath(); c.moveTo(x0, y0);
    for (let i = 1; i < segs; i++) {
      const t = i / segs;
      c.lineTo(x0 + (x1 - x0) * t + (rng() - .5) * jitter, y0 + (y1 - y0) * t + (rng() - .5) * jitter);
    }
    c.lineTo(x1, y1); c.stroke();
  };
  // Bright white-blue core and a wider cyan halo around the board.
  for (const [width, color] of [[10, 'rgba(68,177,255,.24)'], [4.5, 'rgba(104,224,255,.75)'], [1.6, 'rgba(255,255,255,.98)']]) {
    c.lineWidth = width; c.strokeStyle = color;
    bolt(39, 58, 26, 141, 9, 23); bolt(139, 48, 235, 94, 8, 25); bolt(220, 206, 150, 338, 10, 24);
    bolt(72, 329, 42, 253, 7, 22); bolt(210, 132, 170, 42, 7, 20); bolt(82, 196, 30, 266, 6, 16);
  }
  for (let i = 0; i < 18; i++) {
    const x = 20 + rng() * 216, y = 18 + rng() * 348, r = 1.5 + rng() * 3.2;
    c.fillStyle = i % 3 ? 'rgba(206,246,255,.9)' : 'rgba(255,245,156,.95)';
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const codeLockKeypadMat = new THREE.MeshBasicMaterial({ map: makeCodeLockKeypadTexture() });
const codeLockZapMat = new THREE.MeshBasicMaterial({
  map: makeCodeLockZapTexture(), transparent: true, opacity: 0.9, depthWrite: false,
  blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
});

// Builds the board and number pad. Local +Z is the front face: looking at that
// face, GREEN is the left big lamp and RED the right one, with the keypad below.
function buildCodeLockModel(opts = {}) {
  const ghost = !!opts.ghost;
  const root = new THREE.Group();
  root.name = ghost ? 'code-lock-ghost' : 'code-lock';
  const mat = (m) => ghost ? buildGhostMat : m;
  const addBox = (geo, material, x, y, z, name) => {
    const mesh = new THREE.Mesh(geo, mat(material));
    mesh.position.set(x, y, z); if (name) mesh.name = name;
    root.add(mesh); return mesh;
  };
  addBox(new THREE.BoxGeometry(CODE_LOCK_W, CODE_LOCK_H, CODE_LOCK_T), codeLockBoardMat, 0, 0, 0, 'code-lock-board');
  // Dark outer rim/bezel gives the little board a chunky, readable hardware silhouette.
  addBox(new THREE.BoxGeometry(CODE_LOCK_W + 0.014, 0.014, CODE_LOCK_T + 0.012), codeLockEdgeMat, 0, CODE_LOCK_H / 2 - 0.007, 0, 'code-lock-top-trim');
  addBox(new THREE.BoxGeometry(CODE_LOCK_W + 0.014, 0.014, CODE_LOCK_T + 0.012), codeLockEdgeMat, 0, -CODE_LOCK_H / 2 + 0.007, 0, 'code-lock-bottom-trim');
  for (const [x, y] of [[-0.112, 0.198], [0.112, 0.198], [-0.112, -0.198], [0.112, -0.198]]) {
    const screw = new THREE.Mesh(codeLockScrewGeo, mat(codeLockScrewMat));
    screw.position.set(x, y, CODE_LOCK_T / 2 + 0.003); root.add(screw);
  }
  let greenMat = null, redMat = null;
  if (ghost) {
    addBox(new THREE.BoxGeometry(0.205, 0.272, 0.008), buildGhostMat, 0, CODE_LOCK_FACE_Y, CODE_LOCK_T / 2 + 0.004, 'code-lock-keypad');
  } else {
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.205, 0.272), codeLockKeypadMat);
    face.name = 'code-lock-keypad'; face.position.set(0, CODE_LOCK_FACE_Y, CODE_LOCK_T / 2 + 0.004); root.add(face);
    greenMat = new THREE.MeshStandardMaterial({ color: CODE_LOCK_GREEN_OFF, emissive: 0x000000, emissiveIntensity: 0, roughness: 0.28, metalness: 0.10 });
    redMat = new THREE.MeshStandardMaterial({ color: CODE_LOCK_RED_OFF, emissive: 0x000000, emissiveIntensity: 0, roughness: 0.28, metalness: 0.10 });
    capFog(greenMat); capFog(redMat);
  }
  const greenMesh = new THREE.Mesh(codeLockBulbGeo, ghost ? buildGhostMat : greenMat);
  greenMesh.name = 'code-lock-green-light'; greenMesh.position.set(-0.066, 0.136, CODE_LOCK_T / 2 + 0.006);
  if (!ghost) greenMesh.scale.set(1, 1, 0.58);
  root.add(greenMesh);
  const redMesh = new THREE.Mesh(codeLockBulbGeo, ghost ? buildGhostMat : redMat);
  redMesh.name = 'code-lock-red-light'; redMesh.position.set(0.066, 0.136, CODE_LOCK_T / 2 + 0.006);
  if (!ghost) redMesh.scale.set(1, 1, 0.58);
  root.add(redMesh);
  let zapPlane = null;
  if (!ghost) {
    zapPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.62), codeLockZapMat.clone());
    zapPlane.name = 'code-lock-zap'; zapPlane.position.set(0, 0, CODE_LOCK_T / 2 + 0.025);
    zapPlane.visible = false; zapPlane.renderOrder = 50; root.add(zapPlane);
  }
  return { root, greenMat, redMat, greenMesh, redMesh, zapPlane, zapMesh: zapPlane, zapMat: zapPlane ? zapPlane.material : null };
}

function normalizeCodeLockState(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const side = raw.side === -1 ? -1 : 1;
  const code = raw.code == null ? '' : String(raw.code);
  const locked = !!raw.locked && /^\d{4}$/.test(code);
  if (!locked) return { locked: false, code: null, authorized: [], side };
  const authorized = [];
  for (const id of Array.isArray(raw.authorized) ? raw.authorized : []) {
    const s = String(id == null ? '' : id).slice(0, 96);
    if (s && !authorized.includes(s)) authorized.push(s);
    if (authorized.length >= 4096) break;
  }
  return { locked: true, code, authorized, side };
}

function codeLockSyncState(lock) {
  const n = normalizeCodeLockState(lock);
  return n ? { locked: n.locked, code: n.locked ? n.code : null, authorized: n.authorized.slice(), side: n.side } : null;
}

function currentPlayerIdentity() { return (MP && MP.id) ? MP.id : 'local'; }
function isDoorLockAuthorized(door) {
  const lock = door && door.lock;
  return !!(lock && lock.locked && Array.isArray(lock.authorized) && lock.authorized.includes(currentPlayerIdentity()));
}

function setCodeLockLamp(material, on, onColor, offColor, intensity = 2.2) {
  if (!material) return;
  material.color.setHex(on ? onColor : offColor);
  material.emissive.setHex(on ? onColor : 0x000000);
  material.emissiveIntensity = on ? intensity : 0;
}

// Every mounted lock has hardware on BOTH faces of the door leaf: `lockModel`
// is the primary side the lock was placed from (kept first for existing
// probes/APIs) and `lockModelBack` is the duplicate on the opposite face,
// rotated 180 degrees about the leaf so its keypad and lamps face outward.
// `lockModels` lists both. They are one lock: `door.lock` stays the single
// authoritative state, and lights, zap effects and crosshair hits apply to both.
function codeLockModels(door) {
  if (!door) return [];
  if (Array.isArray(door.lockModels) && door.lockModels.length) return door.lockModels;
  return door.lockModel ? [door.lockModel] : [];
}
function removeCodeLockModels(door) {
  if (!door) return;
  for (const m of codeLockModels(door)) if (m && m.root && m.root.parent) m.root.parent.remove(m.root);
  door.lockModel = null; door.lockModelBack = null; door.lockModels = [];
}

function updateCodeLockLights(door) {
  if (!door || !door.lock) return;
  const locked = !!door.lock.locked;
  for (const m of codeLockModels(door)) {
    setCodeLockLamp(m.greenMat, !locked, CODE_LOCK_GREEN_ON, CODE_LOCK_GREEN_OFF);
    setCodeLockLamp(m.redMat, locked, CODE_LOCK_RED_ON, CODE_LOCK_RED_OFF);
  }
}

function attachCodeLockModel(door, side) {
  const mountSide = side === -1 ? -1 : 1;
  if (!door.lockModel || door.lockModel.side !== mountSide) {
    removeCodeLockModels(door);
    const build = (s) => {
      const model = buildCodeLockModel({ ghost: false });
      door.pivot.add(model.root);
      const baseZ = s * (DOOR_PANEL_T / 2 + CODE_LOCK_T / 2 + 0.003);
      const baseYaw = s === -1 ? Math.PI : 0;
      model.root.position.set(CODE_LOCK_MOUNT_X, CODE_LOCK_MOUNT_Y, baseZ);
      model.root.rotation.set(0, baseYaw, 0);
      return { ...model, side: s, baseZ, baseYaw, zapT: 0 };
    };
    // Primary face = state.side; the opposite face gets the mirrored-orientation
    // duplicate (same mount spot on its own outward face, yaw + PI).
    const primary = build(mountSide);
    const back = build(mountSide === -1 ? 1 : -1);
    door.lockModel = primary;
    door.lockModelBack = back;
    door.lockModels = [primary, back];
  }
  return door.lockModel;
}

// Apply the full replicated state to a door. Passing null removes the lock.
function applyCodeLockState(door, raw) {
    if (!door || !isDoorType(door.type)) return null;
  const state = normalizeCodeLockState(raw);
  if (!state) {
    removeCodeLockModels(door);
    door.lock = null;
    if (codeLockRadialDoor === door && codeLockRadialOpen) closeCodeLockRadial(false);
    if (codePadDoorRec === door && codePadOpen) closeCodePad(false);
    return null;
  }
  attachCodeLockModel(door, state.side);
  door.lock = state;
  updateCodeLockLights(door);
  if (codeLockRadialDoor === door && codeLockRadialOpen) { updateCodeLockRadialUI(); updateCodeLockRadialHighlight(); }
  return door.lock;
}

function updateCodeLockEffects(door, dt) {
  if (!door || !door.lock) return;
  const locked = !!door.lock.locked;
  for (const m of codeLockModels(door)) {
    if (m.zapT > 0) m.zapT = Math.max(0, m.zapT - dt);
    const active = m.zapT > 0;
    const phase = active ? 1 - m.zapT / CODE_LOCK_ZAP_TIME : 0;
    const jitter = active ? Math.sin(phase * Math.PI * 18) : 0;
    m.root.position.set(CODE_LOCK_MOUNT_X + (active ? jitter * 0.011 : 0), CODE_LOCK_MOUNT_Y + (active ? Math.cos(phase * Math.PI * 17) * 0.006 : 0), m.baseZ);
    m.root.rotation.set(0, m.baseYaw, active ? jitter * 0.14 : 0);
    if (m.zapMat && m.zapMesh) {
      m.zapMesh.visible = active;
      m.zapMat.opacity = active ? 0.43 + 0.52 * Math.abs(Math.sin(phase * Math.PI * 15)) : 0;
      m.zapMesh.rotation.z = phase * 1.9;
      m.zapMesh.scale.setScalar(active ? 0.94 + 0.10 * Math.abs(jitter) : 1);
    }
    if (m.greenMat && m.redMat) {
      const pulse = active ? (Math.sin(phase * Math.PI * 23) > 0 ? 1 : 0.12) : 1;
      m.greenMat.emissiveIntensity = locked ? (active ? 0.20 * pulse : 0) : (1.85 + (active ? 0.8 * pulse : 0));
      m.redMat.emissiveIntensity = locked ? (2.25 + (active ? 0.65 * pulse : 0)) : (active ? 0.85 * pulse : 0);
    }
  }
}

function triggerCodeLockZap(door) {
    if (!door || !isDoorType(door.type) || !door.lockModel) return false;
  // Both faces carry live hardware: a wrong code (or debug zap) arcs on both
  // keypads at once. Each model owns cloned animated materials, so flashing
  // stays local to this lock.
  for (const m of codeLockModels(door)) {
    m.zapT = CODE_LOCK_ZAP_TIME;
    if (m.zapMesh) { m.zapMesh.visible = true; m.zapMat.opacity = 0.95; }
  }
  return true;
}

function codeLockCandidateForRay(ray) {
  let best = null, bestDist = CODE_LOCK_REACH;
  for (const rec of DEPLOY.placed) {
    if (!isDoorType(rec.type)) continue;
    rec.group.updateMatrixWorld(true);
    const hits = ray.intersectObject(rec.group, true);
    for (const h of hits) {
      if (!h.object || !h.object.isMesh) continue;
      if (h.distance >= bestDist) continue;
      bestDist = h.distance;
      const local = rec.pivot.worldToLocal(h.point.clone());
      best = { type: 'code_lock', doorId: rec.id, side: local.z >= 0 ? 1 : -1,
        valid: !rec.lock, reason: rec.lock ? 'occupied' : null, distance: h.distance };
    }
  }
  return best;
}

function placeCodeLock(cand) {
  if (!cand || cand.type !== 'code_lock') return null;
    const door = DEPLOY.placed.find((q) => isDoorType(q.type) && q.id === cand.doorId);
  if (!door || door.lock) return null;
  const state = normalizeCodeLockState({ locked: false, code: null, authorized: [], side: cand.side });
  applyCodeLockState(door, state);
  if (MP && !applyingRemote) MP.publishLockPlace(door, state.side);
  return door;
}

// E (tap) on a door: plain doors toggle; a lock-less code lock opens its set
// modal; a locked/allowed lock toggles; a locked/unauthorized lock asks for
// the code. The unlocked state never toggles through this tap path.
function interactDoor(door) {
    if (!door || !isDoorType(door.type)) return false;
  if (!door.lock) { toggleDoor(door); return true; }
  if (!door.lock.locked) { openCodePad(door, 'set'); return true; }
  if (isDoorLockAuthorized(door)) { toggleDoor(door); return true; }
  openCodePad(door, 'authorize'); return true;
}

  function doorByLocalId(id) { return DEPLOY.placed.find((q) => isDoorType(q.type) && q.id === id) || null; }

// ---- Blurred full-screen keypad modal --------------------------------------
const codePadEl = document.getElementById('code-pad');
const codePadTitleEl = document.getElementById('codepad-title');
const codePadPromptEl = document.getElementById('codepad-prompt');
const codePadNoticeEl = document.getElementById('codepad-notice');
const codePadDigitEls = [0, 1, 2, 3].map((i) => document.getElementById('codepad-digit-' + i));

function updateCodePadUI() {
  const lockedMode = codePadMode === 'authorize';
  if (codePadTitleEl) codePadTitleEl.textContent = lockedMode ? 'ENTER CODE' : 'SET CODE';
  if (codePadPromptEl) codePadPromptEl.textContent = lockedMode ? 'Enter the 4-digit code to authorize on this door' : 'Choose a 4-digit code to lock this door';
  if (codePadNoticeEl) codePadNoticeEl.textContent = codePadNoticeText;
  if (codePadEl) codePadEl.classList.toggle('locked', lockedMode);
  for (let i = 0; i < codePadDigitEls.length; i++) {
    const el = codePadDigitEls[i]; if (!el) continue;
    el.textContent = codePadEntry[i] || '';
    el.classList.toggle('filled', i < codePadEntry.length);
    el.classList.toggle('current', i === codePadEntry.length && codePadEntry.length < 4);
  }
}

function openCodePad(door, mode) {
  if (playerDead || codePadOpen || codeLockRadialOpen || !door || !isDoorType(door.type) || !door.lock) return false;
  codePadMode = mode === 'set' ? 'set' : 'authorize';
  if (codePadMode === 'set' && door.lock.locked) codePadMode = 'authorize';
  if (codePadMode === 'authorize' && !door.lock.locked) codePadMode = 'set';
  codePadOpen = true; codePadDoorRec = door; codePadEntry = ''; codePadNoticeText = '';
  for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space']) keys[k] = false;
  primaryHeld = false;
  document.body.classList.add('codepad-open');
  if (codePadEl) { codePadEl.classList.remove('error'); codePadEl.classList.add('open'); codePadEl.setAttribute('aria-hidden', 'false'); }
  setSoftLock(false);
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  locked = false;
  syncOverlay(); updateCodePadUI();
  return true;
}

function closeCodePad(relock = true) {
  if (!codePadOpen) return;
  codePadOpen = false; codePadDoorRec = null; codePadEntry = ''; codePadNoticeText = '';
  document.body.classList.remove('codepad-open');
  if (codePadEl) { codePadEl.classList.remove('open'); codePadEl.classList.remove('error'); codePadEl.setAttribute('aria-hidden', 'true'); }
  if (relock && !playerDead) requestLock();
  syncOverlay();
}

function codePadAppendDigit(d) {
  if (!codePadOpen || codePadEntry.length >= 4) return;
  codePadEntry += String(d); codePadNoticeText = '';
  if (codePadEl) codePadEl.classList.remove('error');
  updateCodePadUI();
}
function codePadBackspace() { if (!codePadOpen || !codePadEntry.length) return; codePadEntry = codePadEntry.slice(0, -1); codePadNoticeText = ''; if (codePadEl) codePadEl.classList.remove('error'); updateCodePadUI(); }
function codePadClear() { if (!codePadOpen) return; codePadEntry = ''; codePadNoticeText = ''; if (codePadEl) codePadEl.classList.remove('error'); updateCodePadUI(); }
function codePadFlashError() {
  if (!codePadEl) return;
  codePadEl.classList.remove('error'); void codePadEl.offsetWidth; codePadEl.classList.add('error');
}

function submitCodePad() {
  if (!codePadOpen) return false;
  const door = codePadDoorRec;
  if (!door || !door.lock || !DEPLOY.placed.includes(door)) { codePadNoticeText = 'LOCK UNAVAILABLE'; updateCodePadUI(); return false; }
  if (codePadEntry.length !== 4) { codePadNoticeText = 'ENTER ALL 4 DIGITS'; updateCodePadUI(); codePadFlashError(); return false; }
  const code = codePadEntry;
  if (!door.lock.locked) {
    // Fresh/unlocked lock: the entered code becomes the lock code and the
    // entering player is its first authorized user.
    const state = normalizeCodeLockState({ locked: true, code, authorized: [currentPlayerIdentity()], side: door.lock.side });
    applyCodeLockState(door, state);
    if (MP && MP.online && !applyingRemote) MP.publishLockSetCode(door, code);
    codePadNoticeText = '';
    closeCodePad(true);
    return true;
  }
  if (code === door.lock.code) {
    const me = currentPlayerIdentity();
    if (!door.lock.authorized.includes(me)) door.lock.authorized.push(me);
    if (MP && MP.online && !applyingRemote) MP.publishLockAuthorize(door, code);
    codePadNoticeText = '';
    closeCodePad(true);
    return true;
  }
  // Wrong code: clear the entry, keep the keypad up for another try. Online,
  // the room applies the 10 damage and broadcasts the zap; offline do both
  // locally with the same authoritative values.
  codePadEntry = ''; codePadNoticeText = 'WRONG CODE · -10 HEALTH'; updateCodePadUI(); codePadFlashError();
  if (MP && MP.online && !applyingRemote) MP.publishLockAuthorize(door, code);
  else { triggerCodeLockZap(door); damagePlayer(10, 'code_lock'); }
  return false;
}

function handleCodePadKeyDown(e) {
  if (!codePadOpen) return;
  let digit = null;
  if (/^Digit\d$/.test(e.code)) digit = e.code.slice(-1);
  else if (/^Numpad\d$/.test(e.code)) digit = e.code.slice(-1);
  if (digit !== null) { e.preventDefault(); if (!e.repeat) codePadAppendDigit(digit); return; }
  if (e.code === 'Backspace') { e.preventDefault(); if (!e.repeat) codePadBackspace(); return; }
  if (e.code === 'Delete') { e.preventDefault(); if (!e.repeat) codePadClear(); return; }
  if (e.code === 'Escape') { e.preventDefault(); if (!e.repeat) { closeCodePad(false); openOptions(); } return; }
  if (e.code === 'Enter' || e.code === 'NumpadEnter') { e.preventDefault(); if (!e.repeat) submitCodePad(); return; }
  if (e.code === 'Tab') e.preventDefault();
}

if (codePadEl) {
  for (const b of codePadEl.querySelectorAll('[data-codepad-digit]')) {
    b.addEventListener('click', (e) => { e.preventDefault(); codePadAppendDigit(b.dataset.codepadDigit); });
  }
  const clearBtn = document.getElementById('codepad-clear'), backBtn = document.getElementById('codepad-back'), submitBtn = document.getElementById('codepad-submit');
  if (clearBtn) clearBtn.addEventListener('click', (e) => { e.preventDefault(); codePadClear(); });
  if (backBtn) backBtn.addEventListener('click', (e) => { e.preventDefault(); codePadBackspace(); });
  if (submitBtn) submitBtn.addEventListener('click', (e) => { e.preventDefault(); submitCodePad(); });
}

// ---- Hold-E radial on a code lock ------------------------------------------
const lockRadialEl = document.getElementById('lock-radial');
const lockRadialSub = document.getElementById('lock-radial-sub');
const lockRadialToggleLabel = document.getElementById('lock-radial-toggle-label');
const lockRadialOptionEls = Array.from(document.querySelectorAll('#lock-radial .lr-option'));

function codeLockRadialChoices(door) {
  if (!door || !door.lock) return [];
  const toggleLabel = door.open ? 'Close Door' : 'Open Door';
  if (door.lock.locked) return [
    { action: 'unlock', label: 'Unlock', angle: -90 },
    { action: 'toggle', label: toggleLabel, angle: 0 },
    { action: 'knock', label: 'Knock', angle: 90 },
  ];
  return [
    { action: 'lock', label: 'Lock', angle: -90 },
    { action: 'remove', label: 'Remove Lock', angle: 0 },
    { action: 'knock', label: 'Knock', angle: 90 },
    { action: 'toggle', label: toggleLabel, angle: 180 },
  ];
}

function updateCodeLockRadialUI() {
  const door = codeLockRadialDoor;
  if (!door || !door.lock || !codeLockRadialOpen) return;
  const locked = !!door.lock.locked;
  lockRadialEl.classList.toggle('locked', locked); lockRadialEl.classList.toggle('unlocked', !locked);
  lockRadialSub.textContent = locked ? 'LOCKED · RED' : 'UNLOCKED · GREEN';
  const choices = codeLockRadialChoices(door);
  // Choices orbit on the cream ring outside the large shared radial hub.
  const R = 290;
  for (const el of lockRadialOptionEls) el.style.display = 'none';
  codeLockRadialLayout = choices.map((ch, i) => {
    const el = lockRadialOptionEls.find((x) => x.dataset.lockAction === ch.action);
    if (!el) return null;
    const rad = ch.angle * Math.PI / 180;
    el.style.display = 'flex';
    el.style.setProperty('--dx', (Math.cos(rad) * R).toFixed(1) + 'px');
    el.style.setProperty('--dy', (Math.sin(rad) * R).toFixed(1) + 'px');
    const lbl = el.querySelector('.lr-label'); if (lbl) lbl.textContent = ch.label;
    el.setAttribute('aria-label', ch.label);
    return { action: ch.action, angle: ch.angle, el };
  }).filter(Boolean);
}

function updateCodeLockRadialHighlight() {
  if (!codeLockRadialOpen) return;
  const dx = mouse.x - window.innerWidth / 2, dy = mouse.y - window.innerHeight / 2;
  let hi = -1;
  if (Math.hypot(dx, dy) > 68 && codeLockRadialLayout.length) {
    const ang = Math.atan2(dy, dx) * 180 / Math.PI;
    let best = Infinity;
    for (let i = 0; i < codeLockRadialLayout.length; i++) {
      let d = Math.abs(((ang - codeLockRadialLayout[i].angle + 540) % 360) - 180);
      if (d < best) { best = d; hi = i; }
    }
  }
  codeLockRadialHi = hi;
  for (let i = 0; i < codeLockRadialLayout.length; i++) codeLockRadialLayout[i].el.classList.toggle('hi', i === hi);
}

function openCodeLockRadial(door) {
  if (playerDead || codeLockRadialOpen || codePadOpen || !door || !isDoorType(door.type) || !door.lock || !DEPLOY.placed.includes(door)) return false;
  // A locked lock's hardware radial (Unlock / Open-Close / Knock) is for
  // players who have already entered its code. A locked-out player holding E
  // gets the normal code prompt on release instead.
  if (door.lock.locked && !isDoorLockAuthorized(door)) return false;
  setSoftLock(false);
  codeLockRadialDoor = door; codeLockRadialOpen = true; codeLockRadialHi = -1;
  mouse.x = window.innerWidth / 2; mouse.y = window.innerHeight / 2;
  lockRadialEl.classList.add('open'); lockRadialEl.setAttribute('aria-hidden', 'false');
  updateCodeLockRadialUI(); updateCodeLockRadialHighlight();
  for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space']) keys[k] = false;
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  locked = false; syncOverlay();
  return true;
}

function closeCodeLockRadial(relock = true) {
  if (!codeLockRadialOpen) return;
  codeLockRadialOpen = false; codeLockRadialDoor = null; codeLockRadialHi = -1;
  lockRadialEl.classList.remove('open', 'locked', 'unlocked'); lockRadialEl.setAttribute('aria-hidden', 'true');
  for (const el of lockRadialOptionEls) { el.classList.remove('hi'); el.style.display = 'none'; }
  codeLockRadialLayout = [];
  if (relock && !playerDead) { requestLock(); syncOverlay(); }
}

let knockAudioCtx = null;
function playKnockSound() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    if (!knockAudioCtx) knockAudioCtx = new AC();
    const ctx = knockAudioCtx; if (ctx.state === 'suspended') { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); }
    const now = ctx.currentTime;
    for (const [at, freq, gain] of [[0, 155, 0.16], [0.13, 122, 0.13]]) {
      const osc = ctx.createOscillator(), amp = ctx.createGain();
      osc.type = 'triangle'; osc.frequency.setValueAtTime(freq, now + at);
      amp.gain.setValueAtTime(0.0001, now + at); amp.gain.linearRampToValueAtTime(gain, now + at + 0.009);
      amp.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.16);
      osc.connect(amp); amp.connect(ctx.destination); osc.start(now + at); osc.stop(now + at + 0.17);
    }
  } catch (e) { /* audio is optional */ }
}

function knockDoor(door, remote = false) {
  if (!door || !isDoorType(door.type) || !DEPLOY.placed.includes(door)) return false;
  door.knockT = DOOR_KNOCK_TIME; door.knockCount = (door.knockCount || 0) + 1;
  if (!remote) {
    playKnockSound();
    if (MP && MP.online && !applyingRemote) MP.publishLockKnock(door);
  }
  return true;
}

function removeCodeLockToInventory(door) {
  if (!door || !isDoorType(door.type) || !door.lock) return false;
  const x = door.x, z = door.z, base = door.base, yaw = door.yaw;
  applyCodeLockState(door, null);
  if (MP && MP.online && !applyingRemote) MP.publishLockRemove(door);
  if (inventoryFreeFor('code_lock') >= 1) addItem('code_lock', 1);
  else spawnDroppedStack('code_lock', 1, x, z, base, yaw);
  renderSlots();
  return true;
}

function applyCodeLockRadialAction(door, action) {
  if (!door || !isDoorType(door.type) || !door.lock || !DEPLOY.placed.includes(door)) return false;
  if (action === 'lock') return openCodePad(door, 'set');
  if (action === 'unlock') {
    const state = normalizeCodeLockState({ locked: false, code: null, authorized: [], side: door.lock.side });
    applyCodeLockState(door, state);
    if (MP && MP.online && !applyingRemote) MP.publishLockUnlock(door);
    return true;
  }
  if (action === 'remove') return removeCodeLockToInventory(door);
  if (action === 'knock') return knockDoor(door);
  if (action === 'toggle') { toggleDoor(door); return true; }
  return false;
}

function updateCodeLockHold(dt) {
  if (!codeLockHold) return;
  if (!codeLockHold.down) { codeLockHold = null; return; }
  const door = codeLockHold.door;
  if (!DEPLOY.placed.includes(door) || !door.lock) { if (codeLockRadialOpen) closeCodeLockRadial(false); codeLockHold = null; return; }
  if (!codeLockHold.active && !codeLockRadialOpen && !codePadOpen) {
    codeLockHold.t += dt;
    if (codeLockHold.t >= CODE_LOCK_HOLD_TIME) { codeLockHold.active = true; openCodeLockRadial(door); }
  }
  if (codeLockRadialOpen) { updateCodeLockRadialHighlight(); updateCodeLockRadialUI(); }
}

function codeLockUnderCrosshair(maxDist = CODE_LOCK_REACH) {
  camera.updateMatrixWorld(true);
  _deployRay.setFromCamera(_deployCenter, camera);
  let best = null, bestDist = maxDist;
  for (const door of DEPLOY.placed) {
    if (!isDoorType(door.type) || !door.lockModel) continue;
    // Both faces carry hardware, so the player can aim at whichever keypad is
    // on their side of the leaf; the nearest model is the one facing them.
    for (const m of codeLockModels(door)) {
      if (!m || !m.root) continue;
      m.root.updateMatrixWorld(true);
      const hits = _deployRay.intersectObject(m.root, true);
      for (const h of hits) if (h.object && h.object.isMesh && h.distance < bestDist) { bestDist = h.distance; best = { door, distance: h.distance, side: m.side }; }
    }
  }
  return best;
}

document.addEventListener('keyup', (e) => {
  if (e.code !== 'KeyE' || !codeLockHold) return;
  const h = codeLockHold, door = h.door;
  if (h.active && codeLockRadialOpen) {
    updateCodeLockRadialHighlight();
    const choice = codeLockRadialLayout[codeLockRadialHi];
    codeLockHold = null;
    closeCodeLockRadial(false);
    if (choice) applyCodeLockRadialAction(door, choice.action);
    if (!codePadOpen && !playerDead) { requestLock(); syncOverlay(); }
  } else {
    codeLockHold = null;
    if (door && DEPLOY.placed.includes(door) && door.lock) interactDoor(door);
  }
});

for (const el of lockRadialOptionEls) {
  el.addEventListener('click', (e) => {
    if (!codeLockRadialOpen) return;
    e.preventDefault(); e.stopPropagation();
    const door = codeLockRadialDoor, action = el.dataset.lockAction;
    codeLockHold = null;
    closeCodeLockRadial(false);
    applyCodeLockRadialAction(door, action);
    if (!codePadOpen && !playerDead) { requestLock(); syncOverlay(); }
  });
}
window.addEventListener('blur', () => {
  if (codeLockRadialOpen) closeCodeLockRadial(false);
  codeLockHold = null;
});
const codeLockAPI = {
  get config() { return { width: CODE_LOCK_W, height: CODE_LOCK_H, depth: CODE_LOCK_T, mountX: CODE_LOCK_MOUNT_X, mountY: CODE_LOCK_MOUNT_Y,
    reach: CODE_LOCK_REACH, holdTime: CODE_LOCK_HOLD_TIME, zapTime: CODE_LOCK_ZAP_TIME, defaultCount: 3,
    greenOn: CODE_LOCK_GREEN_ON, greenOff: CODE_LOCK_GREEN_OFF, redOn: CODE_LOCK_RED_ON, redOff: CODE_LOCK_RED_OFF }; },
  get lockedDoors() { return DEPLOY.placed.filter((q) => isDoorType(q.type) && q.lock).map((q) => ({ id: q.id, lock: codeLockSyncState(q.lock) })); },
  get padOpen() { return codePadOpen; },
  get padMode() { return codePadMode; },
  get entry() { return codePadEntry; },
  get notice() { return codePadNoticeText; },
  get padDoorId() { return codePadDoorRec ? codePadDoorRec.id : null; },
  get radialOpen() { return codeLockRadialOpen; },
  get radialHi() { return codeLockRadialHi; },
  get radialActions() { return codeLockRadialLayout.map((x) => x.action); },
  get radialLabels() { return codeLockRadialLayout.map((x) => x.el.querySelector('.lr-label').textContent); },
  get heldGesture() { return codeLockHold ? { doorId: codeLockHold.door.id, t: codeLockHold.t, active: codeLockHold.active } : null; },
  get element() { return codePadEl; },
  doorLock: (id) => { const d = doorByLocalId(id); return d && d.lock ? codeLockSyncState(d.lock) : null; },
  door: doorByLocalId,
  openPad: openCodePad, closePad: closeCodePad, appendDigit: codePadAppendDigit, backspace: codePadBackspace,
  clearEntry: codePadClear, submit: submitCodePad,
  openRadial: openCodeLockRadial, closeRadial: closeCodeLockRadial, choose: (action) => applyCodeLockRadialAction(codeLockRadialDoor, action),
  interact: interactDoor, isAuthorized: isDoorLockAuthorized, setState: applyCodeLockState,
  removeToInventory: removeCodeLockToInventory, knock: knockDoor, zap: triggerCodeLockZap,
  underCrosshair: () => { const h = codeLockUnderCrosshair(); return h ? { doorId: h.door.id, distance: h.distance, side: h.side || null } : null; },
};

// ============================================================================
// Sleeping bag hold-E radial / rename + give dialog, Tool Cupboard hold-E
// radial / tap self-authorization, and Hammer pickup.
//
// Both radial wheels render into the shared #radial/#radialfx/#radial-cursor
// layers via the stage-12 action-radial helpers (same ring, hub, plates,
// glyphs and selection as the build/upgrade wheels). Input conventions copy the
// furnace hold state machine exactly: E-down starts the hold, ~0.32 s opens the
// wheel and releases pointer lock (native cursor -> absolute mouse.x/y), E-up
// selects the highlighted wedge and applies it, Esc/blur/record removal
// cancels, and a quick tap on a Tool Cupboard toggles self-authorization while
// tapping a bag does nothing. Only one of tap/hold can ever fire.
// ============================================================================
let bagHold = null;          // { rec, t, active, down }
let cupboardHold = null;     // { rec, t, active, down }
let bagRadialOpen = false, bagRadialRec = null, bagRadialHi = -1;
let cupboardRadialOpen = false, cupboardRadialRec = null, cupboardRadialHi = -1;
let bagDialogOpen = false, bagDialogMode = '', bagDialogRec = null;
let bagDialogNotice = '', bagDialogPending = false, bagGiveSig = '';
let deployLastReject = null;

function deployNotice(text) {
  if (typeof addChatMessage === 'function') {
    addChatMessage({ from: 'system', name: 'Build', color: '#e9b765', text: String(text), system: true });
  }
}
function deployUidOf(rec) {
  return (rec && rec.netUid) || (currentPlayerIdentity() + ':e' + (rec ? rec.id : 0));
}
// True while one of the new hold-E overlays owns the screen/input. Stage 06's
// deployOverlayOpen() forwards here; stage 08's keydown/Escape branch and its
// pointer-lock listeners consult it too.
function deployUiBlocking() { return !!(bagRadialOpen || cupboardRadialOpen || bagDialogOpen); }
// Esc / death / another dialog: close every new overlay without applying a
// choice. relock=false is used from enterDeath (never request pointer lock for
// a dead player).
function cancelDeployOverlay(relock = true) {
  let any = false;
  if (bagDialogOpen) { closeBagDialog(false); any = true; }
  if (bagRadialOpen) { closeBagRadial(false); any = true; }
  if (cupboardRadialOpen) { closeCupboardRadial(false); any = true; }
  bagHold = null; cupboardHold = null;
  if (any) {
    if (relock && !playerDead) requestLock();
    syncOverlay();
  }
  return any;
}

// ---- Crosshair target queries ----------------------------------------------
function deployUnderCrosshair(type, maxDist = DEPLOY_E_REACH) {
  camera.updateMatrixWorld(true);
  _deployRay.setFromCamera(_deployCenter, camera);
  let best = null, bestDist = maxDist;
  for (const rec of DEPLOY.placed) {
    if (rec.type !== type || !rec.group) continue;
    rec.group.updateMatrixWorld(true);
    const hits = _deployRay.intersectObject(rec.group, true);
    for (const h of hits) {
      if (!h.object || !h.object.isMesh) continue;
      if (h.distance < bestDist) { bestDist = h.distance; best = rec; }
    }
  }
  return best ? { rec: best, distance: bestDist } : null;
}
function bagUnderCrosshair(maxDist = DEPLOY_E_REACH) {
  const h = deployUnderCrosshair('sleeping_bag', maxDist);
  return h ? h.rec : null;
}
function cupboardUnderCrosshair(maxDist = DEPLOY_E_REACH) {
  const h = deployUnderCrosshair('tool_cupboard', maxDist);
  return h ? h.rec : null;
}

// ---- Action-radial mouse helper -------------------------------------------
// Put the virtual cursor on the middle of wedge k of an n-wedge action wheel
// (0 = top centre, clockwise). Used by the probe APIs and shared by both wheels.
function actionRadialHoverWedge(k, count = 2) {
  const n = Math.max(1, Number(count) || 2);
  const a = (Number(k) * (360 / n) - 90) * Math.PI / 180, r = 300;
  mouse.x = Math.round(window.innerWidth / 2 + Math.cos(a) * r);
  mouse.y = Math.round(window.innerHeight / 2 + Math.sin(a) * r);
  positionRadialCursor();
}

// ---- Sleeping bag radial: exactly two options (Rename / Give) --------------
function bagRadialEntries() {
  return [
    { key: 'rename', icon: 'rename', label: 'Rename', ariaLabel: 'Rename sleeping bag' },
    { key: 'give', icon: 'give', label: 'Give to Other Player', ariaLabel: 'Give sleeping bag to another player' },
  ];
}
function bagRadialHub(hi = -1) {
  const rec = bagRadialRec;
  const name = rec ? (rec.name || SLEEPING_BAG_DEFAULT_NAME) : SLEEPING_BAG_DEFAULT_NAME;
  const desc = hi === 0 ? 'Choose a new name for this bag'
    : hi === 1 ? 'Transfer ownership to another player'
    : 'Owned by you';
  return { icon: 'bag', name, desc };
}
function bagRadialCanAct(rec) {
  return !!(rec && rec.type === 'sleeping_bag' && DEPLOY.placed.includes(rec) &&
    sleepingBagOwnerId(rec) === currentPlayerIdentity());
}
function openBagRadial(rec) {
  if (!bagRadialCanAct(rec) || bagRadialOpen || bagDialogOpen || playerDead) return false;
  if (chatOpen || invOpen || optionsOpen || craftOpen || furnaceOpen || furnaceRadialOpen || backpackOpen || chestOpen ||
      BUILD.mode === 'build' || BUILD.radialOpen || codePadOpen || codeLockRadialOpen || window.__dustUpgradeOpen) return false;
  setSoftLock(false);
  bagRadialRec = rec; bagRadialOpen = true; bagRadialHi = -1;
  mouse.x = window.innerWidth / 2; mouse.y = window.innerHeight / 2;
  buildActionRadial(bagRadialEntries(), bagRadialHub(-1));
  showActionRadial();
  for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space']) keys[k] = false;
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  locked = false; syncOverlay();
  return true;
}
function closeBagRadial(relock = true) {
  if (!bagRadialOpen) return;
  bagRadialOpen = false; bagRadialRec = null; bagRadialHi = -1;
  hideActionRadial();
  if (relock && !playerDead) { requestLock(); syncOverlay(); }
}
function updateBagRadialHighlight() {
  if (!bagRadialOpen || !bagRadialRec) return;
  positionRadialCursor();
  bagRadialHi = radialWedge(2);
  paintActionRadial(bagRadialEntries(), bagRadialHub(bagRadialHi), bagRadialHi);
}
function applyBagRadialAction(rec, index) {
  if (!rec || rec.type !== 'sleeping_bag' || !DEPLOY.placed.includes(rec)) return false;
  if (!bagRadialCanAct(rec)) { deployNotice('You do not own this sleeping bag.'); return false; }
  if (index === 0) return openBagDialog(rec, 'rename');
  if (index === 1) return openBagDialog(rec, 'give');
  return false;
}
// Close the wheel, apply the highlighted (or explicit) wedge and return the
// pointer to gameplay. Shared by E-up, wedge click and the probe API.
function chooseBagRadialIndex(index) {
  if (!bagRadialOpen || !bagRadialRec) return false;
  updateBagRadialHighlight();
  const hi = index == null ? bagRadialHi : Number(index);
  const rec = bagRadialRec;
  closeBagRadial(false);
  let out = false;
  if (hi === 0 || hi === 1) out = applyBagRadialAction(rec, hi);
  if (!bagDialogOpen && !playerDead) { requestLock(); syncOverlay(); }
  return out;
}

// ---- Tool Cupboard radial: Authorize/Deauthorize + Clear -------------------
function cupboardRadialMine(rec) { return isAuthorizedAtCupboard(rec, currentPlayerIdentity()); }
function cupboardRadialEntries(rec) {
  const mine = cupboardRadialMine(rec);
  return [
    { key: mine ? 'deauthorize' : 'authorize', icon: mine ? 'deauthorize' : 'authorize',
      label: mine ? 'Deauthorize' : 'Authorize',
      ariaLabel: mine ? 'Deauthorize yourself on this Tool Cupboard' : 'Authorize yourself on this Tool Cupboard' },
    { key: 'clear', icon: 'clear', label: 'Clear authorization list', disabled: !mine,
      ariaLabel: mine ? 'Clear the Tool Cupboard authorization list' : 'Clear authorization list (authorized players only)' },
  ];
}
function cupboardRadialHub(rec, hi = -1) {
  const mine = cupboardRadialMine(rec);
  const count = rec && Array.isArray(rec.authorized) ? rec.authorized.length : 0;
  const desc = hi === 0 ? (mine ? 'Remove yourself from this cupboard' : 'Add yourself to this cupboard')
    : hi === 1 ? (mine ? 'Remove every authorized player' : 'Authorized players only — you cannot clear it')
    : (mine ? 'You are authorized' : 'You are not authorized') + ' · ' + count + ' authorized';
  return { icon: 'cupboard', name: 'Tool Cupboard', desc };
}
function openCupboardRadial(rec) {
  if (!rec || rec.type !== 'tool_cupboard' || !DEPLOY.placed.includes(rec) || cupboardRadialOpen || playerDead) return false;
  if (bagRadialOpen || bagDialogOpen || chatOpen || invOpen || optionsOpen || craftOpen || furnaceOpen || furnaceRadialOpen ||
      backpackOpen || chestOpen || BUILD.mode === 'build' || BUILD.radialOpen || codePadOpen || codeLockRadialOpen ||
      window.__dustUpgradeOpen) return false;
  setSoftLock(false);
  cupboardRadialRec = rec; cupboardRadialOpen = true; cupboardRadialHi = -1;
  mouse.x = window.innerWidth / 2; mouse.y = window.innerHeight / 2;
  buildActionRadial(cupboardRadialEntries(rec), cupboardRadialHub(rec, -1));
  showActionRadial();
  for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space']) keys[k] = false;
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  locked = false; syncOverlay();
  return true;
}
function closeCupboardRadial(relock = true) {
  if (!cupboardRadialOpen) return;
  cupboardRadialOpen = false; cupboardRadialRec = null; cupboardRadialHi = -1;
  hideActionRadial();
  if (relock && !playerDead) { requestLock(); syncOverlay(); }
}
function updateCupboardRadialUI() {
  if (!cupboardRadialOpen || !cupboardRadialRec) return;
  if (!DEPLOY.placed.includes(cupboardRadialRec)) { closeCupboardRadial(false); return; }
  positionRadialCursor();
  cupboardRadialHi = radialWedge(2);
  // Live labels: always derive Authorize/Deauthorize + disabled Clear state
  // from the current rec.authorized list (a cupboard:set broadcast may arrive
  // while this wheel is open).
  paintActionRadial(cupboardRadialEntries(cupboardRadialRec), cupboardRadialHub(cupboardRadialRec, cupboardRadialHi), cupboardRadialHi);
}
// Send the idempotent explicit desired self-authorization state. Online this
// goes through the room (whose cupboard:set broadcast updates every client);
// offline solo it applies locally with the same rules.
function sendCupboardSetSelf(rec, authorized) {
  if (!rec || rec.type !== 'tool_cupboard' || !DEPLOY.placed.includes(rec)) return false;
  const want = authorized === true;
  const uid = deployUidOf(rec);
  if (MP && MP.online) {
    if (typeof MP.publishCupboardSetSelf === 'function') return !!MP.publishCupboardSetSelf(uid, want);
    if (MP.client && typeof MP.client.op === 'function') return !!MP.client.op('cupboard:set-self', { uid, authorized: want });
    return false;
  }
  const me = currentPlayerIdentity();
  const list = Array.isArray(rec.authorized) ? rec.authorized.slice() : [];
  const has = list.includes(me);
  if (want && !has) list.push(me);
  if (!want && has) list.splice(list.indexOf(me), 1);
  rec.authorized = list;
  if (cupboardRadialOpen && cupboardRadialRec === rec) updateCupboardRadialUI();
  return true;
}
function sendCupboardClear(rec) {
  if (!rec || rec.type !== 'tool_cupboard' || !DEPLOY.placed.includes(rec)) return false;
  const mine = isAuthorizedAtCupboard(rec, currentPlayerIdentity());
  if (!mine) { deployNotice('Only an authorized player can clear this Tool Cupboard list.'); return false; }
  const uid = deployUidOf(rec);
  if (MP && MP.online) {
    if (typeof MP.publishCupboardClear === 'function') return !!MP.publishCupboardClear(uid);
    if (MP.client && typeof MP.client.op === 'function') return !!MP.client.op('cupboard:clear', { uid });
    return false;
  }
  rec.authorized = [];
  if (cupboardRadialOpen && cupboardRadialRec === rec) updateCupboardRadialUI();
  return true;
}
function applyCupboardRadialAction(rec, index) {
  if (!rec || rec.type !== 'tool_cupboard' || !DEPLOY.placed.includes(rec)) return false;
  const mine = cupboardRadialMine(rec);
  if (index === 0) return sendCupboardSetSelf(rec, !mine);
  if (index === 1) {
    // Disabled for unauthorized players: refuse privately here (the room
    // refuses the same op too) rather than sending a hopeless request.
    if (!mine) { deployNotice('Only an authorized player can clear this Tool Cupboard list.'); return false; }
    return sendCupboardClear(rec);
  }
  return false;
}
function chooseCupboardRadialIndex(index) {
  if (!cupboardRadialOpen || !cupboardRadialRec) return false;
  updateCupboardRadialUI();
  const hi = index == null ? cupboardRadialHi : Number(index);
  const rec = cupboardRadialRec;
  closeCupboardRadial(false);
  let out = false;
  if (hi === 0 || hi === 1) out = applyCupboardRadialAction(rec, hi);
  if (!playerDead) { requestLock(); syncOverlay(); }
  return out;
}
// Quick E tap on a cupboard: explicit desired self-authorization (never a
// blind toggle on the server; we compute the desired boolean from the live
// list and the room applies that exact state idempotently).
function tapCupboardSelfAuth(rec) {
  if (!rec || rec.type !== 'tool_cupboard' || !DEPLOY.placed.includes(rec) || playerDead) return false;
  return sendCupboardSetSelf(rec, !cupboardRadialMine(rec));
}

// ---- Hold state machines (same shape as furnaceHold/updateFurnaceHold) -----
function tryCupboardHold() {
  if (playerDead || bagHold || cupboardHold || bagRadialOpen || cupboardRadialOpen || bagDialogOpen) return false;
  if (typeof hasPointerControl === 'function' && !hasPointerControl()) return false;
  const hit = deployUnderCrosshair('tool_cupboard');
  if (!hit) return false;
  cupboardHold = { rec: hit.rec, t: 0, active: false, down: true };
  return true;
}
function tryBagHold() {
  if (playerDead || bagHold || cupboardHold || bagRadialOpen || cupboardRadialOpen || bagDialogOpen) return false;
  if (typeof hasPointerControl === 'function' && !hasPointerControl()) return false;
  const rec = bagUnderCrosshair();
  if (!rec) return false;
  if (!bagRadialCanAct(rec)) {
    // Non-owners never get a wheel: one private system notice instead.
    deployNotice('You do not own this sleeping bag.');
    return true;
  }
  bagHold = { rec, t: 0, active: false, down: true };
  return true;
}
function updateBagHold(dt) {
  if (!bagHold) return;
  if (!bagHold.down) { bagHold = null; return; }
  const rec = bagHold.rec;
  if (!rec || !DEPLOY.placed.includes(rec)) { if (bagRadialOpen) closeBagRadial(false); bagHold = null; return; }
  if (!bagHold.active && !bagRadialOpen) {
    bagHold.t += dt;
    if (bagHold.t >= DEPLOY_HOLD_TIME) {
      bagHold.active = true;
      if (!openBagRadial(rec)) bagHold = null;
    }
  }
  if (bagRadialOpen) updateBagRadialHighlight();
}
function updateCupboardHold(dt) {
  if (!cupboardHold) return;
  if (!cupboardHold.down) { cupboardHold = null; return; }
  const rec = cupboardHold.rec;
  if (!rec || !DEPLOY.placed.includes(rec)) { if (cupboardRadialOpen) closeCupboardRadial(false); cupboardHold = null; return; }
  if (!cupboardHold.active && !cupboardRadialOpen) {
    cupboardHold.t += dt;
    if (cupboardHold.t >= DEPLOY_HOLD_TIME) {
      cupboardHold.active = true;
      if (!openCupboardRadial(rec)) cupboardHold = null;
    }
  }
  if (cupboardRadialOpen) updateCupboardRadialUI();
}
// Called every animation frame by stage 17 (after updateDeploy).
function updateDeployHold(dt) {
  // Non-modal container panels (chest / furnace sidebar) stay live while the
  // player moves; walking out of reach or behind a wall closes them at once
  // (checked after the camera update, before any further transfer can happen).
  enforceOpenContainerAccess();
  // Death or any other UI taking over cancels every new overlay/gesture with
  // no choice applied (Esc/blur/record-removed follow the same cancel rule).
  if (playerDead || invOpen || craftOpen || optionsOpen || chatOpen || codePadOpen || codeLockRadialOpen ||
      furnaceRadialOpen || chestOpen || backpackOpen || BUILD.radialOpen || window.__dustUpgradeOpen) {
    if (bagDialogOpen) closeBagDialog(false);
    if (bagRadialOpen) closeBagRadial(false);
    if (cupboardRadialOpen) closeCupboardRadial(false);
    bagHold = null; cupboardHold = null;
    return;
  }
  updateBagHold(dt);
  updateCupboardHold(dt);
  if (bagDialogOpen) updateBagDialogLive();
}

// ---- Bag rename / give-to-player dialog ------------------------------------
const bagDialogEl = document.getElementById('bag-dialog');
const bagDialogTitleEl = document.getElementById('bag-dialog-title');
const bagDialogPromptEl = document.getElementById('bag-dialog-prompt');
const bagNameInputEl = document.getElementById('bag-name-input');
const bagGiveListEl = document.getElementById('bag-give-list');
const bagDialogNoticeEl = document.getElementById('bag-dialog-notice');
const bagDialogConfirmEl = document.getElementById('bag-dialog-confirm');
const bagDialogCancelEl = document.getElementById('bag-dialog-cancel');

// Currently-online human players other than me, from the multiplayer roster
// (bots and myself are excluded; ids are the stable player ids the room keys
// ownership/authorization by, names are display-only).
function bagGivePlayers() {
  const me = currentPlayerIdentity();
  const out = [], seen = new Set();
  const rows = (MP && MP.remotePlayers) || [];
  for (const p of rows) {
    if (!p || !p.id || p.id === me || p.isBot) continue;
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    out.push({ id: String(p.id), name: String(p.name || 'Wanderer') });
  }
  out.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return out;
}
function renderBagGiveList(force = false) {
  if (!bagGiveListEl) return;
  const players = bagGivePlayers();
  const sig = players.map((p) => p.id + '\u0001' + p.name).join('\u0002');
  if (!force && sig === bagGiveSig) return;
  bagGiveSig = sig;
  bagGiveListEl.replaceChildren();
  if (!players.length) {
    const empty = document.createElement('div');
    empty.className = 'bag-give-empty';
    empty.style.cssText = 'padding:14px 4px;color:#9fb9bd;font:600 13px/1.4 "Segoe UI",system-ui,sans-serif;';
    empty.textContent = 'No other players are online right now.';
    bagGiveListEl.appendChild(empty);
    return;
  }
  for (const p of players) {
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'bag-give-player'; btn.dataset.playerId = p.id;
    btn.setAttribute('role', 'listitem');
    btn.disabled = bagDialogPending;
    const nm = document.createElement('span'); nm.className = 'give-name'; nm.textContent = p.name;
    const id = document.createElement('span'); id.className = 'give-id'; id.textContent = p.id;
    btn.appendChild(nm); btn.appendChild(id);
    btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); chooseBagGiveTarget(p.id); });
    bagGiveListEl.appendChild(btn);
  }
}
function setBagDialogNotice(text) {
  bagDialogNotice = String(text || '');
  if (bagDialogNoticeEl) bagDialogNoticeEl.textContent = bagDialogNotice;
}
function updateBagDialogUI() {
  if (bagDialogNoticeEl) bagDialogNoticeEl.textContent = bagDialogNotice;
  if (bagDialogConfirmEl) bagDialogConfirmEl.disabled = bagDialogPending;
  if (bagGiveListEl) for (const b of bagGiveListEl.querySelectorAll('.bag-give-player')) b.disabled = bagDialogPending;
}
function openBagDialog(rec, mode) {
  if (!rec || rec.type !== 'sleeping_bag' || !DEPLOY.placed.includes(rec)) return false;
  if (playerDead || bagDialogOpen) return false;
  if (chatOpen || invOpen || optionsOpen || craftOpen || furnaceOpen || furnaceRadialOpen || backpackOpen || chestOpen ||
      BUILD.mode === 'build' || BUILD.radialOpen || codePadOpen || codeLockRadialOpen || window.__dustUpgradeOpen) return false;
  if (sleepingBagOwnerId(rec) !== currentPlayerIdentity()) {
    deployNotice('You do not own this sleeping bag.'); return false;
  }
  const give = mode === 'give';
  bagDialogOpen = true; bagDialogMode = give ? 'give' : 'rename'; bagDialogRec = rec;
  bagDialogNotice = ''; bagDialogPending = false; bagGiveSig = '';
  setSoftLock(false);
  for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space']) keys[k] = false;
  document.body.classList.add('bag-dialog-open');
  if (bagDialogEl) { bagDialogEl.classList.add('open'); bagDialogEl.setAttribute('aria-hidden', 'false'); }
  const bagName = rec.name || SLEEPING_BAG_DEFAULT_NAME;
  if (bagDialogTitleEl) bagDialogTitleEl.textContent = give ? 'GIVE SLEEPING BAG' : 'RENAME SLEEPING BAG';
  if (bagDialogPromptEl) bagDialogPromptEl.textContent = give
    ? 'Choose a player to give "' + bagName + '" to. They become its owner immediately.'
    : 'Enter a new name for this sleeping bag (' + SLEEPING_BAG_NAME_MAX + ' characters max).';
  if (bagNameInputEl) {
    bagNameInputEl.hidden = give; bagNameInputEl.disabled = give;
    bagNameInputEl.maxLength = SLEEPING_BAG_NAME_MAX;
    if (!give) bagNameInputEl.value = bagName;
  }
  if (bagGiveListEl) { bagGiveListEl.hidden = !give; if (!give) bagGiveListEl.replaceChildren(); }
  if (bagDialogConfirmEl) { bagDialogConfirmEl.hidden = give; bagDialogConfirmEl.disabled = false; bagDialogConfirmEl.textContent = 'APPLY'; }
  if (bagDialogCancelEl) { bagDialogCancelEl.hidden = false; bagDialogCancelEl.disabled = false; }
  if (bagDialogNoticeEl) bagDialogNoticeEl.textContent = '';
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  locked = false;
  syncOverlay();
  if (give) {
    renderBagGiveList(true);
    updateBagDialogUI();
  } else {
    updateBagDialogUI();
    try { bagNameInputEl.focus({ preventScroll: true }); bagNameInputEl.select(); } catch (e) { try { bagNameInputEl.focus(); } catch (e2) { /* ignore */ } }
  }
  return true;
}
function openBagRenameDialog(rec) { return openBagDialog(rec, 'rename'); }
function openBagGiveDialog(rec) { return openBagDialog(rec, 'give'); }
function closeBagDialog(relock = true) {
  if (!bagDialogOpen) return;
  const wasMode = bagDialogMode;
  bagDialogOpen = false; bagDialogMode = ''; bagDialogRec = null;
  bagDialogNotice = ''; bagDialogPending = false; bagGiveSig = '';
  document.body.classList.remove('bag-dialog-open');
  if (bagDialogEl) { bagDialogEl.classList.remove('open'); bagDialogEl.setAttribute('aria-hidden', 'true'); }
  if (bagDialogNoticeEl) bagDialogNoticeEl.textContent = '';
  if (bagGiveListEl) { bagGiveListEl.replaceChildren(); bagGiveListEl.hidden = true; }
  if (bagNameInputEl) {
    bagNameInputEl.value = ''; bagNameInputEl.hidden = false; bagNameInputEl.disabled = false;
    try { bagNameInputEl.blur(); } catch (e) { /* ignore */ }
  }
  if (bagDialogConfirmEl) { bagDialogConfirmEl.hidden = false; bagDialogConfirmEl.disabled = false; }
  if (bagDialogCancelEl) bagDialogCancelEl.disabled = false;
  if (relock && !playerDead) requestLock();
  syncOverlay();
  // wasMode kept for readability of the close path; no lingering per-mode DOM.
  void wasMode;
}
function updateBagDialogLive() {
  if (!bagDialogOpen) return;
  const rec = bagDialogRec;
  if (!rec || !DEPLOY.placed.includes(rec)) { setBagDialogNotice('That sleeping bag no longer exists.'); updateBagDialogUI(); return; }
  if (bagDialogMode === 'give') {
    if (sleepingBagOwnerId(rec) !== currentPlayerIdentity()) {
      setBagDialogNotice('You no longer own that sleeping bag.'); updateBagDialogUI(); return;
    }
    // Keep the list a live view of the server roster: someone joining appears,
    // someone leaving disappears before the click (the room still rejects a
    // stale give with player_gone, shown in the dialog notice).
    renderBagGiveList(false);
  }
  updateBagDialogUI();
}
function submitBagRename() {
  if (!bagDialogOpen || bagDialogMode !== 'rename') return false;
  const rec = bagDialogRec;
  if (!rec || !DEPLOY.placed.includes(rec)) { setBagDialogNotice('That sleeping bag no longer exists.'); updateBagDialogUI(); return false; }
  if (bagDialogPending) return false;
  if (sleepingBagOwnerId(rec) !== currentPlayerIdentity()) { setBagDialogNotice('You no longer own that sleeping bag.'); updateBagDialogUI(); return false; }
  const raw = bagNameInputEl ? bagNameInputEl.value : '';
  const cleaned = String(raw || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim();
  if (!cleaned) { setBagDialogNotice('Sleeping bag name cannot be empty.'); updateBagDialogUI(); return false; }
  if (cleaned.length > SLEEPING_BAG_NAME_MAX) {
    setBagDialogNotice('Sleeping bag name must be ' + SLEEPING_BAG_NAME_MAX + ' characters or fewer.'); updateBagDialogUI(); return false;
  }
  if (!(MP && MP.online)) {
    // Offline solo: no room to validate; apply locally through the same state.
    rec.name = cleaned;
    closeBagDialog(true);
    return true;
  }
  bagDialogPending = true;
  setBagDialogNotice('');
  updateBagDialogUI();
  let ok = false;
  if (typeof MP.publishBagRename === 'function') ok = !!MP.publishBagRename(deployUidOf(rec), cleaned);
  else if (MP.client && typeof MP.client.op === 'function') ok = !!MP.client.op('bag:rename', { uid: deployUidOf(rec), name: cleaned });
  if (!ok) { bagDialogPending = false; setBagDialogNotice('Could not send the rename request. Try again.'); updateBagDialogUI(); return false; }
  // Do not close yet: the authoritative bag:update echo closes the dialog, and
  // a bag:rejected (not_owner / too_long / empty / unknown_bag) keeps it open
  // with the honest error in #bag-dialog-notice.
  return true;
}
function chooseBagGiveTarget(targetId) {
  if (!bagDialogOpen || bagDialogMode !== 'give' || bagDialogPending) return false;
  const rec = bagDialogRec;
  if (!rec || !DEPLOY.placed.includes(rec)) { setBagDialogNotice('That sleeping bag no longer exists.'); updateBagDialogUI(); return false; }
  if (sleepingBagOwnerId(rec) !== currentPlayerIdentity()) { setBagDialogNotice('You no longer own that sleeping bag.'); updateBagDialogUI(); return false; }
  const to = String(targetId || '');
  if (!to || to === currentPlayerIdentity()) { setBagDialogNotice('Choose another player to give the sleeping bag to.'); updateBagDialogUI(); return false; }
  if (!(MP && MP.online)) { setBagDialogNotice('Connect to the server to give a sleeping bag.'); updateBagDialogUI(); return false; }
  if (!bagGivePlayers().some((p) => p.id === to)) { setBagDialogNotice('That player has left the server.'); updateBagDialogUI(); return false; }
  bagDialogPending = true;
  setBagDialogNotice('');
  updateBagDialogUI();
  let ok = false;
  if (typeof MP.publishBagGive === 'function') ok = !!MP.publishBagGive(deployUidOf(rec), to);
  else if (MP.client && typeof MP.client.op === 'function') ok = !!MP.client.op('bag:give', { uid: deployUidOf(rec), to });
  if (!ok) { bagDialogPending = false; setBagDialogNotice('Could not send the give request. Try again.'); updateBagDialogUI(); return false; }
  // The room's bag:update (owner = recipient) closes the dialog; a
  // bag:rejected player_gone / not_owner shows in the notice.
  return true;
}
function bagRejectText(msg) {
  if (msg && typeof msg.message === 'string' && msg.message) return msg.message;
  const r = msg && msg.reason;
  const map = {
    not_owner: 'You can only change your own sleeping bag.',
    unknown_bag: 'That sleeping bag no longer exists.',
    player_gone: 'That player has left the server.',
    same_player: 'Choose another player to give the sleeping bag to.',
    too_long: 'Sleeping bag name must be ' + SLEEPING_BAG_NAME_MAX + ' characters or fewer.',
    empty: 'Sleeping bag name cannot be empty.',
    unknown_player: 'Choose a player on the server.',
  };
  return map[r] || ('Sleeping bag request rejected' + (r ? ': ' + String(r).replace(/_/g, ' ') : '') + '.');
}
// bag:rejected handler (stage 17 calls this): the dialog stays open and shows
// the server's exact error in #bag-dialog-notice. The room also sends a
// private system chat line; no duplicate chat from here.
function handleBagRejected(msg) {
  deployLastReject = { kind: 'bag', op: (msg && msg.op) || null, uid: (msg && msg.uid) || null,
    reason: (msg && msg.reason) || 'rejected', at: performance.now() };
  if (bagDialogOpen) {
    bagDialogPending = false;
    setBagDialogNotice(bagRejectText(msg));
    updateBagDialogUI();
  }
  return true;
}
function handleCupboardRejected(msg) {
  deployLastReject = { kind: 'cupboard', op: (msg && msg.op) || null, uid: (msg && msg.uid) || null,
    reason: (msg && msg.reason) || 'rejected', at: performance.now() };
  if (cupboardRadialOpen && cupboardRadialRec) updateCupboardRadialUI();
  const r = msg && msg.reason;
  // not_authorized / dead already arrive with a private room chat line; other
  // refusal reasons (e.g. the cupboard vanished) only carry the op rejection.
  if (r !== 'not_authorized' && r !== 'dead') {
    const map = { unknown_cupboard: 'That Tool Cupboard no longer exists.', dead: 'You must be alive to use a Tool Cupboard.' };
    deployNotice(map[r] || ('Tool Cupboard request rejected' + (r ? ': ' + String(r).replace(/_/g, ' ') : '') + '.'));
  }
  return true;
}

// ---- Network state handlers (stage 17 calls these) -------------------------
// cupboard:set { uid, authorized, by }: replace the live authorization list,
// then repaint an open radial immediately so Authorize/Deauthorize and the
// Clear disabled state match the room's list (never a local optimistic copy).
function applyRemoteCupboardSet(msg) {
  if (!msg || !msg.uid) return false;
  const rec = DEPLOY.placed.find((q) => q.type === 'tool_cupboard' && q.netUid === msg.uid);
  if (!rec) return false;
  rec.authorized = Array.isArray(msg.authorized) ? msg.authorized.slice() : [];
  if (cupboardRadialOpen && cupboardRadialRec === rec) updateCupboardRadialUI();
  return true;
}
function onCupboardAuthChanged(rec, msg) {
  if (cupboardRadialOpen && cupboardRadialRec === rec) updateCupboardRadialUI();
  return true;
}
// bag:update { uid, owner, previousOwner?, name, cooldownUntil, remainingMs,
// now, by, givenTo? }: tolerant of partial messages, keeps previous values
// for absent fields (x/z/base never change). Updates the rec, then drives the
// dialog: a confirmed own rename or a successful give transfer closes it.
function handleBagUpdateUi(msg) {
  if (!msg || !msg.uid) return false;
  const me = currentPlayerIdentity();
  if (!bagDialogOpen || !bagDialogRec) return false;
  if (deployUidOf(bagDialogRec) !== msg.uid && bagDialogRec.netUid !== msg.uid) return false;
  if (bagDialogMode === 'rename') {
    // Our own accepted rename echo is the confirmation (by === me).
    if (msg.by === me || (msg.name && msg.owner === me && msg.by == null)) {
      bagDialogPending = false;
      closeBagDialog(true);
      return true;
    }
    // Someone else's rename landed while the dialog is open: mirror the name.
    if (typeof msg.name === 'string' && msg.name && bagNameInputEl) bagNameInputEl.value = msg.name;
    return false;
  }
  if (bagDialogMode === 'give') {
    // Ownership left us: the transfer succeeded.
    if (msg.owner && msg.owner !== me) {
      bagDialogPending = false;
      closeBagDialog(true);
      return true;
    }
    return false;
  }
  return false;
}
function applyRemoteBagUpdate(msg) {
  if (!msg || !msg.uid) return false;
  const me = currentPlayerIdentity();
  const rec = DEPLOY.placed.find((q) => q.type === 'sleeping_bag' && q.netUid === msg.uid);
  if (!rec) return false;
  // Only overwrite fields the message really carries: a rename update has no
  // position/cooldown change, a cooldown update has no name change, etc.
  if (typeof msg.name === 'string' && msg.name) rec.name = msg.name;
  if (msg.owner) { rec.owner = msg.owner; rec.netOwner = msg.owner; }
  if (msg.cooldownUntil !== undefined && Number.isFinite(Number(msg.cooldownUntil))) rec.cooldownUntil = Math.max(0, Number(msg.cooldownUntil));
  // Open wheels/dialogs: name/owner changes must be reflected live. If we no
  // longer own the bag, close its wheel without applying anything.
  if (bagRadialOpen && bagRadialRec === rec) {
    if (sleepingBagOwnerId(rec) !== me) { bagHold = null; closeBagRadial(false); }
    else updateBagRadialHighlight();
  }
  if (bagDialogOpen && bagDialogRec === rec) {
    if (sleepingBagOwnerId(rec) !== me && bagDialogMode === 'give') { bagHold = null; }
    else if (bagDialogMode === 'rename' && typeof msg.name === 'string' && msg.name && bagNameInputEl && bagDialogPending) {
      bagNameInputEl.value = msg.name;
    }
  }
  handleBagUpdateUi(msg);
  return true;
}

// ---- Hammer pickup (LMB swing impact; stage 16 calls hammerHit()) ----------
// Server-authoritative: this only raycasts + pre-checks locally and sends
// deploy:pickup. Nothing is removed or added optimistically: the room's
// deploy:remove + inventory:set and deploy:pickup:rejected are the truth.
function hammerDeployTarget(maxDist = BUILD_REACH + 0.05) {
  camera.updateMatrixWorld(true);
  _deployRay.setFromCamera(_deployCenter, camera);
  const hits = _deployRay.intersectObjects(deployGroup.children, true);
  for (const h of hits) {
    if (!h.object || !h.object.isMesh) continue;
    if (h.distance > maxDist) break;
    let o = h.object, rec = null;
    while (o && o !== deployGroup) {
      if (o.userData && o.userData.deploy) { rec = o.userData.deploy; break; }
      o = o.parent;
    }
    if (rec && DEPLOY.placed.includes(rec)) return { rec, distance: h.distance, point: h.point };
  }
  return null;
}
// Mirrors the room's deploy:pickup preconditions so a swing on a hopeless
// target gives the same honest private message without a round trip. The room
// re-checks all of them authoritatively.
function hammerPickupPrecheck(rec) {
  if (!rec || !DEPLOY.placed.includes(rec)) return { ok: false, reason: 'unknown_deployable', message: 'That deployable no longer exists.' };
  if (rec.type === 'tool_cupboard') return { ok: false, reason: 'not_pickable', message: 'The Tool Cupboard cannot be picked up.' };
  if (sleepingBagOwnerId(rec) !== currentPlayerIdentity()) return { ok: false, reason: 'not_owner', message: 'You can only pick up your own deployables.' };
  const gate = coverCupboardReason(Number(rec.x) || 0, Number(rec.z) || 0);
  if (gate) return { ok: false, reason: 'cupboard_unauthorized', message: 'You are not authorized to build in this Tool Cupboard area.' };
  if (isChestKind(rec.type) && Array.isArray(rec.items) && rec.items.some(Boolean)) {
    return { ok: false, reason: 'container_has_contents', message: 'Empty the container before picking it up.' };
  }
  if (rec.type === 'furnace') {
    const fuel = Number(rec.fuel && rec.fuel.count) || 0;
    const hasOre = Array.isArray(rec.ore) && rec.ore.some(Boolean);
    const hasOut = Array.isArray(rec.output) && rec.output.some(Boolean);
    if (rec.on || fuel > 0 || hasOre || hasOut) {
      return { ok: false, reason: 'container_has_contents', message: 'Empty the furnace fuel, ore and output before picking it up.' };
    }
  }
  if (isDoorType(rec.type) && rec.lock) return { ok: false, reason: 'remove_code_lock_first', message: 'Remove the Code Lock before picking up this door.' };
  if (inventoryFreeFor(rec.type) < 1) return { ok: false, reason: 'inventory_full', message: 'Your inventory is full.' };
  // Same reach sphere as the room: eye -> (x, base + 0.5, z) <= 8 + 0.5 m.
  const dist = Math.hypot((Number(rec.x) || 0) - camera.position.x, ((Number(rec.base) || 0) + 0.5) - camera.position.y, (Number(rec.z) || 0) - camera.position.z);
  if (dist > BUILD_REACH + 0.5) return { ok: false, reason: 'too_far', message: 'That deployable is too far away to pick up.' };
  return { ok: true, reason: null, message: '' };
}
function hammerHit() {
  const hit = hammerDeployTarget();
  if (!hit) return { ok: false, reason: 'no_target' };
  const rec = hit.rec;
  const pre = hammerPickupPrecheck(rec);
  if (!pre.ok) {
    deployNotice(pre.message);
    deployLastReject = { kind: 'pickup', uid: deployUidOf(rec), type: rec.type, reason: pre.reason, at: performance.now() };
    return { ok: false, reason: pre.reason, rec };
  }
  if (MP && MP.online) {
    const uid = deployUidOf(rec);
    let sent = false;
    if (typeof MP.publishDeployPickup === 'function') sent = !!MP.publishDeployPickup(rec);
    else if (MP.client && typeof MP.client.op === 'function') sent = !!MP.client.op('deploy:pickup', { uid });
    if (!sent) { deployNotice('Could not send the pickup request.'); return { ok: false, reason: 'send_failed', rec }; }
    deployLastReject = null;
    return { ok: true, pending: true, rec, uid };
  }
  // Offline solo: no room to validate; the same pre-checks just passed, so
  // return the item through the ordinary inventory path and remove the record.
  const added = addItem(rec.type, 1);
  if (added < 0) { deployNotice('Your inventory is full.'); return { ok: false, reason: 'inventory_full', rec }; }
  removeDeployable(rec);
  deployLastReject = null;
  return { ok: true, pickedUp: true, rec };
}
// deploy:pickup:rejected bookkeeping (stage 17's own chat feedback stays the
// user-facing message; this only records the last refusal for probes).
function applyDeployPickupRejected(msg) {
  deployLastReject = { kind: 'pickup', uid: (msg && msg.uid) || null, reason: (msg && msg.reason) || 'rejected', at: performance.now() };
  return true;
}

// ---- Input wiring: E-up, wedge clicks, blur, dialog keys -------------------
document.addEventListener('keyup', (e) => {
  if (e.code !== 'KeyE') return;
  if (bagHold) {
    const h = bagHold; bagHold = null;
    if (h.active && bagRadialOpen) { chooseBagRadialIndex(null); }
    // A tap on your own bag has no action: E is only the hold-to-open gesture.
    return;
  }
  if (cupboardHold) {
    const h = cupboardHold; cupboardHold = null;
    if (h.active && cupboardRadialOpen) { chooseCupboardRadialIndex(null); }
    else if (h.rec && DEPLOY.placed.includes(h.rec)) tapCupboardSelfAuth(h.rec);
    return;
  }
});
if (radialEl) {
  radialEl.addEventListener('click', (e) => {
    const t = e.target;
    const w = t && t.closest ? t.closest('.wedge') : null;
    if (!w || !radialEl.contains(w)) return;
    if (bagRadialOpen) {
      e.preventDefault(); e.stopPropagation();
      bagHold = null;
      chooseBagRadialIndex(Number(w.dataset.idx));
    } else if (cupboardRadialOpen) {
      e.preventDefault(); e.stopPropagation();
      cupboardHold = null;
      chooseCupboardRadialIndex(Number(w.dataset.idx));
    }
  });
}
window.addEventListener('blur', () => {
  if (bagRadialOpen) closeBagRadial(false);
  if (cupboardRadialOpen) closeCupboardRadial(false);
  bagHold = null; cupboardHold = null;
});
if (bagNameInputEl) {
  bagNameInputEl.addEventListener('input', () => {
    if (bagDialogOpen && bagDialogNotice) { bagDialogNotice = ''; if (bagDialogNoticeEl) bagDialogNoticeEl.textContent = ''; }
  });
}
if (bagDialogConfirmEl) {
  bagDialogConfirmEl.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); submitBagRename(); });
}
if (bagDialogCancelEl) {
  bagDialogCancelEl.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); closeBagDialog(true); });
}
// Capture-phase dialog keyboard: Enter confirms rename, Esc cancels, Tab stays
// in the dialog, and no gameplay hotkey (E/Tab/Q/Escape) leaks through to
// stage 08's document keydown while the modal is up.
document.addEventListener('keydown', (e) => {
  if (!bagDialogOpen) return;
  if (e.code === 'Escape') {
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    if (!e.repeat) closeBagDialog(true);
    return;
  }
  if (e.code === 'Tab') { e.preventDefault(); e.stopPropagation(); return; }
  if (e.code === 'Enter' || e.code === 'NumpadEnter') {
    e.preventDefault(); e.stopPropagation();
    if (!e.repeat && bagDialogMode === 'rename') submitBagRename();
  }
}, true);

// ---- Probe / automation API (lead exposes under window.__island) -----------
function bagInfo(rec) {
  if (!rec) return null;
  return {
    id: rec.id, uid: deployUidOf(rec), netUid: rec.netUid || null,
    name: rec.name || SLEEPING_BAG_DEFAULT_NAME, owner: sleepingBagOwnerId(rec),
    x: rec.x, z: rec.z, base: rec.base, yaw: rec.yaw,
    hostId: rec.hostId != null ? rec.hostId : null, supportType: rec.supportType || 'ground',
    cooldownUntil: Number(rec.cooldownUntil) || 0,
    width: rec.width, depth: rec.depth, height: rec.height,
  };
}
function cupboardInfo(rec) {
  if (!rec) return null;
  return {
    id: rec.id, uid: deployUidOf(rec), netUid: rec.netUid || null,
    owner: rec.owner || rec.netOwner || null,
    authorized: Array.isArray(rec.authorized) ? rec.authorized.slice() : [],
    x: rec.x, z: rec.z, base: rec.base, yaw: rec.yaw,
    hostId: rec.hostId != null ? rec.hostId : null, supportType: rec.supportType || '',
    width: rec.width, depth: rec.depth, height: rec.height,
    colliderActive: !!rec.colliderActive,
  };
}
function resolveDeployArg(v, type) {
  if (v && typeof v === 'object' && DEPLOY.placed.includes(v)) return v;
  if (typeof v === 'string' && v) {
    const byUid = DEPLOY.placed.find((q) => (type ? q.type === type : true) && (q.netUid === v || deployUidOf(q) === v));
    if (byUid) return byUid;
  }
  const n = Number(v);
  if (Number.isFinite(n)) {
    const byId = DEPLOY.placed.find((q) => (type ? q.type === type : true) && q.id === n);
    if (byId) return byId;
  }
  return type === 'sleeping_bag' ? bagUnderCrosshair() : type === 'tool_cupboard' ? cupboardUnderCrosshair() : null;
}
const bagAPI = {
  get all() { return DEPLOY.placed.filter((q) => q.type === 'sleeping_bag'); },
  get owned() { const me = currentPlayerIdentity(); return DEPLOY.placed.filter((q) => q.type === 'sleeping_bag' && sleepingBagOwnerId(q) === me); },
  get radialOpen() { return bagRadialOpen; },
  get radialHi() { return bagRadialHi; },
  get radialRec() { return bagRadialRec ? bagInfo(bagRadialRec) : null; },
  get dialogOpen() { return bagDialogOpen; },
  get dialogMode() { return bagDialogMode; },
  get dialogNotice() { return bagDialogNotice; },
  get dialogPending() { return bagDialogPending; },
  get dialogRec() { return bagDialogRec ? bagInfo(bagDialogRec) : null; },
  get heldGesture() { return bagHold ? { uid: deployUidOf(bagHold.rec), t: bagHold.t, active: bagHold.active } : null; },
  get lastReject() { return deployLastReject && deployLastReject.kind === 'bag' ? { ...deployLastReject } : null; },
  get config() {
    return { width: SLEEPING_BAG_SPEC.width, depth: SLEEPING_BAG_SPEC.depth, height: SLEEPING_BAG_SPEC.height,
      reach: DEPLOY_E_REACH, holdTime: DEPLOY_HOLD_TIME, nameMax: SLEEPING_BAG_NAME_MAX,
      defaultName: SLEEPING_BAG_DEFAULT_NAME, rotationStep: Math.PI / 2 };
  },
  underCrosshair: () => bagInfo(bagUnderCrosshair()),
  openRadial: (recOrUid) => { const rec = resolveDeployArg(recOrUid, 'sleeping_bag'); return rec ? openBagRadial(rec) : false; },
  closeRadial: closeBagRadial,
  hoverWedge: (k) => { if (!bagRadialOpen) return false; actionRadialHoverWedge(k, 2); updateBagRadialHighlight(); return bagRadialHi === Number(k); },
  hoverHub: () => { if (!bagRadialOpen) return false; mouse.x = Math.round(window.innerWidth / 2); mouse.y = Math.round(window.innerHeight / 2); positionRadialCursor(); updateBagRadialHighlight(); return bagRadialHi === -1; },
  choose: (index) => chooseBagRadialIndex(index),
  act: (index, recOrUid) => { const rec = resolveDeployArg(recOrUid, 'sleeping_bag') || bagRadialRec; return rec ? applyBagRadialAction(rec, Number(index)) : false; },
  openRenameDialog: (recOrUid) => { const rec = resolveDeployArg(recOrUid, 'sleeping_bag'); return rec ? openBagRenameDialog(rec) : false; },
  openGiveDialog: (recOrUid) => { const rec = resolveDeployArg(recOrUid, 'sleeping_bag'); return rec ? openBagGiveDialog(rec) : false; },
  closeDialog: closeBagDialog,
  cancel: () => cancelDeployOverlay(true),
  setDialogInput: (text) => {
    if (!bagDialogOpen || bagDialogMode !== 'rename' || !bagNameInputEl) return false;
    bagNameInputEl.value = String(text == null ? '' : text);
    bagDialogNotice = ''; updateBagDialogUI(); return true;
  },
  rename: (name, recOrUid) => {
    if (!bagDialogOpen || bagDialogMode !== 'rename') {
      const rec = resolveDeployArg(recOrUid, 'sleeping_bag');
      if (!rec || !openBagRenameDialog(rec)) return false;
    }
    if (name !== undefined && bagNameInputEl) bagNameInputEl.value = String(name);
    return submitBagRename();
  },
  give: (to, recOrUid) => {
    if (!bagDialogOpen || bagDialogMode !== 'give') {
      const rec = resolveDeployArg(recOrUid, 'sleeping_bag');
      if (!rec || !openBagGiveDialog(rec)) return false;
    }
    if (to === undefined || to === null) return true;
    return chooseBagGiveTarget(to);
  },
  givePlayers: bagGivePlayers,
  chooseGiveTarget: chooseBagGiveTarget,
  submitRename: submitBagRename,
  stopHold: () => { bagHold = null; return true; },
  state: () => ({
    radialOpen: bagRadialOpen, radialHi: bagRadialHi, radialUid: bagRadialRec ? deployUidOf(bagRadialRec) : null,
    dialogOpen: bagDialogOpen, dialogMode: bagDialogMode, dialogNotice: bagDialogNotice,
    dialogUid: bagDialogRec ? deployUidOf(bagDialogRec) : null,
    hold: bagHold ? { t: bagHold.t, active: bagHold.active, uid: deployUidOf(bagHold.rec) } : null,
    overlayOpen: deployUiBlocking(),
    bags: DEPLOY.placed.filter((q) => q.type === 'sleeping_bag').map(bagInfo),
  }),
};
const cupboardAPI = {
  get all() { return DEPLOY.placed.filter((q) => q.type === 'tool_cupboard'); },
  get radialOpen() { return cupboardRadialOpen; },
  get radialHi() { return cupboardRadialHi; },
  get radialRec() { return cupboardRadialRec ? cupboardInfo(cupboardRadialRec) : null; },
  get radialLabels() { return cupboardRadialOpen && cupboardRadialRec ? cupboardRadialEntries(cupboardRadialRec).map((e) => e.label) : []; },
  get radialDisabled() { return cupboardRadialOpen && cupboardRadialRec ? cupboardRadialEntries(cupboardRadialRec).map((e) => !!e.disabled) : []; },
  get radialKeys() { return cupboardRadialOpen && cupboardRadialRec ? cupboardRadialEntries(cupboardRadialRec).map((e) => e.key) : []; },
  get heldGesture() { return cupboardHold ? { uid: deployUidOf(cupboardHold.rec), t: cupboardHold.t, active: cupboardHold.active } : null; },
  get lastReject() { return deployLastReject && deployLastReject.kind === 'cupboard' ? { ...deployLastReject } : null; },
  get config() {
    return { width: TOOL_CUPBOARD_SPEC.width, depth: TOOL_CUPBOARD_SPEC.depth, height: TOOL_CUPBOARD_SPEC.height,
      reach: DEPLOY_E_REACH, holdTime: DEPLOY_HOLD_TIME, protectionRadius: TOOL_CUPBOARD_RADIUS,
      minSeparation: TOOL_CUPBOARD_MIN_SEPARATION, rotationStep: Math.PI / 2 };
  },
  underCrosshair: () => cupboardInfo(cupboardUnderCrosshair()),
  openRadial: (recOrUid) => { const rec = resolveDeployArg(recOrUid, 'tool_cupboard'); return rec ? openCupboardRadial(rec) : false; },
  closeRadial: closeCupboardRadial,
  hoverWedge: (k) => { if (!cupboardRadialOpen) return false; actionRadialHoverWedge(k, 2); updateCupboardRadialUI(); return cupboardRadialHi === Number(k); },
  hoverHub: () => { if (!cupboardRadialOpen) return false; mouse.x = Math.round(window.innerWidth / 2); mouse.y = Math.round(window.innerHeight / 2); positionRadialCursor(); updateCupboardRadialUI(); return cupboardRadialHi === -1; },
  choose: (index) => chooseCupboardRadialIndex(index),
  act: (index, recOrUid) => { const rec = resolveDeployArg(recOrUid, 'tool_cupboard') || cupboardRadialRec; return rec ? applyCupboardRadialAction(rec, Number(index)) : false; },
  tap: (recOrUid) => { const rec = resolveDeployArg(recOrUid, 'tool_cupboard'); return rec ? tapCupboardSelfAuth(rec) : false; },
  setSelf: (authorized, recOrUid) => { const rec = resolveDeployArg(recOrUid, 'tool_cupboard'); return rec ? sendCupboardSetSelf(rec, authorized) : false; },
  clear: (recOrUid) => { const rec = resolveDeployArg(recOrUid, 'tool_cupboard'); return rec ? sendCupboardClear(rec) : false; },
  isAuthorized: (recOrUid) => { const rec = resolveDeployArg(recOrUid, 'tool_cupboard'); return rec ? cupboardRadialMine(rec) : false; },
  authorized: (recOrUid) => { const rec = resolveDeployArg(recOrUid, 'tool_cupboard'); return rec && Array.isArray(rec.authorized) ? rec.authorized.slice() : []; },
  at: (x, z) => cupboardInfo(cupboardAt(x, z)),
  allowsAt: (x, z) => cupboardAllowsAt(x, z),
  coveredBy: (x, z) => cupboardInfo(cupboardAt(x, z)),
  spacingConflictAt: (x, z) => cupboardInfo(cupboardSpacingConflict(x, z)),
  coverReasonAt: (x, z) => coverCupboardReason(x, z),
  stopHold: () => { cupboardHold = null; return true; },
  state: () => ({
    radialOpen: cupboardRadialOpen, radialHi: cupboardRadialHi, radialUid: cupboardRadialRec ? deployUidOf(cupboardRadialRec) : null,
    radialLabels: cupboardRadialOpen && cupboardRadialRec ? cupboardRadialEntries(cupboardRadialRec).map((e) => e.label) : [],
    radialDisabled: cupboardRadialOpen && cupboardRadialRec ? cupboardRadialEntries(cupboardRadialRec).map((e) => !!e.disabled) : [],
    hold: cupboardHold ? { t: cupboardHold.t, active: cupboardHold.active, uid: deployUidOf(cupboardHold.rec) } : null,
    overlayOpen: deployUiBlocking(),
    cupboards: DEPLOY.placed.filter((q) => q.type === 'tool_cupboard').map(cupboardInfo),
  }),
};
const hammerPickupAPI = {
  get lastReject() { return deployLastReject && deployLastReject.kind === 'pickup' ? { ...deployLastReject } : null; },
  target: () => {
    const h = hammerDeployTarget();
    if (!h) return null;
    const rec = h.rec, pre = hammerPickupPrecheck(rec);
    return { id: rec.id, uid: deployUidOf(rec), type: rec.type, distance: h.distance, owner: sleepingBagOwnerId(rec),
      own: sleepingBagOwnerId(rec) === currentPlayerIdentity(), pickable: pre.ok, reason: pre.reason || null, message: pre.message || '' };
  },
  precheck: (recOrUid) => {
    const rec = recOrUid == null ? (hammerDeployTarget() || {}).rec : resolveDeployArg(recOrUid);
    return rec ? hammerPickupPrecheck(rec) : { ok: false, reason: 'no_target', message: '' };
  },
  hit: hammerHit,
  pickUp: hammerHit,
};
const deployExtrasAPI = {
  get specs() { return { sleeping_bag: { ...SLEEPING_BAG_SPEC }, tool_cupboard: { ...TOOL_CUPBOARD_SPEC } }; },
  furnitureSpecFor, isRotatableDeployable,
  get overlayOpen() { return deployUiBlocking(); },
  get lastReject() { return deployLastReject ? { ...deployLastReject } : null; },
  get bagHold() { return bagHold ? { t: bagHold.t, active: bagHold.active, uid: deployUidOf(bagHold.rec) } : null; },
  get cupboardHold() { return cupboardHold ? { t: cupboardHold.t, active: cupboardHold.active, uid: deployUidOf(cupboardHold.rec) } : null; },
  underCrosshair: () => ({ bag: bagInfo(bagUnderCrosshair()), cupboard: cupboardInfo(cupboardUnderCrosshair()) }),
  cupboardAt: (x, z) => cupboardInfo(cupboardAt(x, z)),
  cupboardAllowsAt: (x, z, id) => cupboardAllowsAt(x, z, id),
  cupboardSpacingConflict: (x, z) => cupboardInfo(cupboardSpacingConflict(x, z)),
  coverCupboardReason: (x, z, id) => coverCupboardReason(x, z, id),
  groundCandidateAt: (x, z, baseYaw = 0, rotQ = 0) => sleepingBagGroundCandidateAt(Number(x) || 0, Number(z) || 0, Number(baseYaw) || 0, Number(rotQ) || 0),
  cancelDeployOverlay, updateDeployHold, deployUiBlocking,
  applyRemoteBagUpdate, applyRemoteCupboardSet, handleBagRejected, handleCupboardRejected, handleBagUpdateUi,
};
