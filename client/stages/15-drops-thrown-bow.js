'use strict';
// Dust client stage: Dropped-item pickup, thrown-item physics, bow drawing/firing and local/world arrow flight and sticking.
// Loaded in manifest order by client/boot.js as a classic script so stages share
// the same global lexical environment. See client/README.md before editing.
// ---- Dropped items & pickup ----
const dropped = []; // { id, mesh, vel, sleeping }
const PICKUP_DIST = 2.6;
let target = null;
let targetHemp = null;
const pickupTmp = new THREE.Vector3();
const TOOL_DROP_SCALE = 0.245; // a 0.64 m axe / 0.60 m pickaxe, not the ~2.6 m modelling units

function buildDroppedDeployable(id) {
  const built = isDoorType(id) ? buildDoorModel(false, id) : buildLadderModel(false);
  const root = built.root;
  root.name = id + '-dropped-model';
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  // restItem() lays a dropped prop on rotation.x=+PI/2: local +Z becomes
  // world down, so its max local Z is exactly the ground-contact lift.
  root.userData.restLift = Math.max(0.02, box.max.z);
  root.userData.pickupCenter = { x: (box.min.x + box.max.x) / 2, y: 0, z: 0 };
  root.userData.droppedFromModel = id + '-model';
  return root;
}

// Generic lying-rest measurements for hand-held items that are not tools:
// restItem() lays a dropped mesh on rotation.x=+PI/2, so local +Z becomes
// world down and the item's max local Z is the exact ground-contact lift.
function measureItemRest(mesh) {
  mesh.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(mesh);
  mesh.userData.restLift = Math.max(0.02, box.max.z);
  mesh.userData.pickupCenter = { x: (box.min.x + box.max.x) / 2, y: 0, z: 0 };
  return mesh;
}

// World mesh for a dropped item. Tools, every resource chunk, wood and the
// building plan each have their real model; unknown future items keep the
// old small wooden stand-in.
function buildItemMesh(id) {
  if (id === 'c4') return buildC4Mesh(1);
  if (id === 'bandage') return measureItemRest(buildBandageMesh(1));
  if (id === 'berries') return measureItemRest(buildBerriesMesh(1));
  if (id === 'metal' || id === 'high_quality_metal' || id === 'sulfur' || id === 'charcoal'
    || id === 'gunpowder' || id === 'cloth' || id === 'rifle_bullets' || id === '9mm_bullets') {
    // Loose material piles and ammunition boxes share the operator-held model
    // builder so the dropped stack and the inventory icon are the same mesh.
    const loose = buildLooseItemMesh(id, 1);
    if (loose) return measureItemRest(loose);
  }
  if (id === 'rifle' || id === 'uzi') {
    // Dropped firearms are the real authored GLB model, at the same compact
    // 0.25 scale as the held viewmodel (so the visible gun is the same object),
    // with a measured ground-contact lift for the generic lying-rest pose.
    const gun = gunModels.create(id);
    gun.scale.setScalar(0.25);
    gun.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(gun);
    // restItem() puts the gun on its side with rotation.x = +PI/2, which maps
    // original +Z to world -Y, so the original max Z is the half-thickness.
    gun.userData.restLift = Math.max(0.02, box.max.z);
    gun.userData.pickupCenter = { x: 0, y: 0, z: 0 };
    return gun;
  }
  if (id === 'axe' || id === 'pickaxe' || id === 'hammer' || id === 'stone_axe' || id === 'stone_pickaxe'
    || id === 'rock' || id === 'torch') {
    const tool = id === 'axe' ? buildAxeMesh(TOOL_DROP_SCALE)
      : id === 'stone_axe' ? buildAxeMesh(TOOL_DROP_SCALE, 'stone')
      : id === 'pickaxe' ? buildPickaxeMesh(TOOL_DROP_SCALE)
      : id === 'stone_pickaxe' ? buildPickaxeMesh(TOOL_DROP_SCALE, 'stone')
      : id === 'hammer' ? buildHammerMesh(TOOL_DROP_SCALE)
      : id === 'rock' ? buildRockToolMesh(TOOL_DROP_SCALE)
      : buildTorchMesh(TOOL_DROP_SCALE);
    tool.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(tool);
    // Tools have real thickness now that they are at human scale: rest on the
    // lowest actual face (rotation.x=+PI/2 => original max Z points down).
    tool.userData.restLift = Math.max(0.02, box.max.z);
    tool.userData.pickupCenter = { x: (box.min.x + box.max.x) / 2, y: 0, z: 0 };
    tool.userData.toolDropScale = TOOL_DROP_SCALE;
    return tool;
  }
  if (id === 'bow') return buildBowMesh(1);
  if (id === 'arrow') return buildArrowMesh(1);
  if (isDoorType(id) || id === 'ladder') return buildDroppedDeployable(id);
  if (id === 'code_lock') return buildCodeLockModel({ ghost: false }).root;
  if (id === 'chest' || id === 'small_chest') {
    // A dropped chest is the exact same procedural wooden trunk model that is
    // placed in the world: upright on its base, full design size, lid closed.
    const chest = buildChestModel(id, { ghost: false }).root;
    const c = CHEST_SPECS[id];
    chest.userData.pickupCenter = { x: 0, y: c.height * 0.5, z: 0 };
    return chest;
  }
  if (id === 'furnace') {
    const root = buildFurnaceModel({ scale: 1, withLight: false }).root;
    root.userData.pickupCenter = { x: 0, y: 0.68, z: 0 };
    return root;
  }
  if (id === 'sleeping_bag' && typeof buildSleepingBagModel === 'function') {
    // The dropped bag is the same upright ground-origin model stage 13 places.
    const root = buildSleepingBagModel({ ghost: false }).root;
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    root.userData.restUpright = true; root.userData.restLift = 0;
    root.userData.pickupCenter = { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2, z: (box.min.z + box.max.z) / 2 };
    return root;
  }
  if (id === 'tool_cupboard' && typeof buildToolCupboardModel === 'function') {
    const root = buildToolCupboardModel({ ghost: false }).root;
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    root.userData.restUpright = true; root.userData.restLift = 0;
    root.userData.pickupCenter = { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2, z: (box.min.z + box.max.z) / 2 };
    return root;
  }
  const modelled = ITEM_MODELS.buildItemMesh(id);
  if (modelled) return modelled;
  const mat = new THREE.MeshStandardMaterial({ color: 0x8a6240, roughness: 1, metalness: 0 });
  capFog(mat);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.16, 0.16), mat);
  return mesh;
}

// ---- Thrown items -------------------------------------------------------
// Dragging an item out of the inventory throws it rather than teleporting it
// to wherever the cursor happens to point: a physics object leaves the hand
// with a small forward speed, arcs under gravity, bounces off trunks and
// structures, and comes to rest on the ground or on a wall top. Every drag-out
// (C4 included) is an ordinary inert world drop; only a live C4 thrown from
// the hand by left click (throwC4FromHand, stage 17c) arms and detonates.
const THROW_SPEED = 4.0; // small starting speed along the view direction
const THROW_LIFT = 0.9;  // a touch of upward component so the item arcs
const ITEM_GRAV = 9.8;   // m/s^2; independent of the player's GRAVITY
const ITEM_R = 0.12;     // collision radius of a thrown item

const _throwDir = new THREE.Vector3();

// Spawns one physical thrown-item record from chest height in the view
// direction and registers it with the local dropped list and the room.
function spawnThrownItem(id, count, extra, lookDir) {
  // Drag-out throws keep the camera's facing. A held-C4 left click passes a
  // fresh `lookDir` computed from the live look angles: mousemove updates
  // yaw/pitch/headYaw immediately, while camera.rotation is only rebuilt by
  // the next updatePlayer frame, and a click in that same frame must throw
  // exactly where the player is currently looking.
  if (lookDir && lookDir.isVector3) _throwDir.copy(lookDir).normalize();
  else camera.getWorldDirection(_throwDir);
  const mesh = buildItemMesh(id);
  mesh.position.copy(pos);
  mesh.position.y += 1.35; // chest height
  mesh.position.addScaledVector(_throwDir, 0.45); // just ahead of the hand
  mesh.rotation.order = 'YXZ';
  mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, 0);
  scene.add(mesh);
  const vel = _throwDir.clone().multiplyScalar(THROW_SPEED);
  vel.y = THROW_LIFT;
  const rec = { id, count, mesh, vel, sleeping: false, ...(extra || {}) };
  dropped.push(rec);
  if (MP && !applyingRemote) MP.publishDropAdd(rec);
  return rec;
}

function throwItem(slot) {
  const item = inv[slot];
  if (!item) return;
  inv[slot] = null;
  const droppedHeldGun = slot >= HOTBAR_START && slot - HOTBAR_START === selected && isGunViewId(item.id);
  if (droppedHeldGun) {
    // A dragged-out carried gun leaves the hand with the world object; it
    // must not leave an invisible-to-inventory ghost viewmodel still firing.
    cancelGunActions();
    equipViewmodel(null);
    syncOverlay();
  }
  // Keep the whole stack count so picking the item back up returns it all.
  // No C4 live/fuse fields here on purpose: a dragged-out charge is an
  // ordinary inert stack that lands like any other item and can be picked up.
  spawnThrownItem(item.id, item.count);
  if (item.id === 'c4') C4_STATS.dropped++;
  renderSlots();
  // Dropping a non-gun held stack (axe, pickaxe, bandage, food, furnace, …)
  // leaves the selected hotbar slot empty; clear its viewmodel/build mode via
  // the normal selector instead of leaving the item visibly stuck in-hand.
  if (slot === HOTBAR_START + selected) selectHotbar(selected);
}

function restItem(it) {
  it.vel.set(0, 0, 0);
  it.sleeping = true;
  if (it.mesh.userData && it.mesh.userData.restUpright) {
    // Stoves/furnaces stay standing upright on their base.
    it.mesh.rotation.set(0, Math.random() * Math.PI * 2, 0);
  } else {
    it.mesh.rotation.set(Math.PI / 2, Math.random() * Math.PI * 2, 0); // lie flat
  }
  if (MP && !applyingRemote && !it.remote && it.netUid) MP.publishDropUpdate(it, true);
}

function itemRestLift(mesh) {
  const lift = mesh && mesh.userData ? mesh.userData.restLift : undefined;
  return Number.isFinite(lift) ? lift : ITEM_R;
}

// Resolve a thrown item against solid colliders. Returns true when it came
// to rest on something other than the ground (a wall top), so the ground
// landing below is skipped.
function resolveItemColliders(it) {
  const p = it.mesh.position, v = it.vel;
  const yTop = p.y + ITEM_R, yBot = p.y - ITEM_R;
  for (const c of nearbyColliders(p.x, p.z)) {
    // A flying C4 catches on the first real wall/floor/stair/foundation or
    // closed door it overlaps. armC4 parents the charge to that piece so it
    // follows a swinging door; it is no longer a generic ground drop.
    if (it.id === 'c4' && it.c4Phase === 'flying') {
      const hit = c4ContactTarget(it);
      if (hit) { armC4(it, hit); return true; }
    }
    if (c.t === 2) continue; // low deadwood: the item lands on the ground beside it
    if (c.t === 0) {
      pushOutCircle(c.x, c.z, c.r, ITEM_R, p, v);
    } else if (c.t === 3) {
      for (const lv of c.levels) {
        if (lv.y >= yBot - 0.05 && lv.y <= yTop + 0.05) resolvePolygon(lv.poly, ITEM_R, p, v);
      }
    } else if (c.t === 4) {
      if (c.y0 !== undefined && (yTop < c.y0 || yBot > c.y1)) continue;
      // Landing on a wall top: descending while over the box footprint.
      if (v.y <= 0 && p.y - ITEM_R <= c.y1 + 0.03 && p.y - ITEM_R > c.y1 - 0.5) {
        const dx = p.x - c.x, dz = p.z - c.z;
        const lx = dx * c.cs - dz * c.sn, lz = dx * c.sn + dz * c.cs;
        if (Math.abs(lx) <= c.hx + ITEM_R && Math.abs(lz) <= c.hz + ITEM_R) {
          p.y = c.y1 + itemRestLift(it.mesh);
          restItem(it);
          return true;
        }
      }
      pushOutBox(c, ITEM_R, p, v);
    } else if (c.t === 5) {
      if (c.y0 !== undefined && (yTop < c.y0 || yBot > c.y1)) continue;
      resolvePolygon(c.poly, ITEM_R, p, v);
    }
  }
  return false;
}

function updateThrown(dt) {
  for (const it of dropped) {
    if (it.sleeping) continue;
    // Remote detached arrows normally follow their owner's throttled
    // drop:update stream (see updateRemoteDrops). Only fall back to local
    // simulation if that owner has actually left the room.
    if (it.remote && !(it.detached && MP && !MP.isPlayerPresent(it.netOwner))) continue;
    it.vel.y -= ITEM_GRAV * dt;
    it.mesh.position.addScaledVector(it.vel, dt);
    it.mesh.rotation.x += 7 * dt; // tumble while airborne
    it.mesh.rotation.z += 5 * dt;
    const p = it.mesh.position;
    if (resolveItemColliders(it)) continue;
    // A live flying C4 tests real structural colliders (including foundation
    // slabs) above; its fallback floor is bare terrain. groundAt also contains
    // thin wall-top landing margins, which must not stop a charge beside a
    // wall in mid-air. Inert dropped C4 uses the ordinary item ground path.
    const gy = it.id === 'c4' && it.c4Phase === 'flying' ? sampleTerrain(p.x, p.z) : groundAt(p.x, p.z);
    const lift = itemRestLift(it.mesh);
    if (p.y - lift <= gy) {
      p.y = gy + lift;
      restItem(it);
      if (it.id === 'c4' && it.c4Phase === 'flying') armC4(it, null);
    }
  }
}

function updatePickupUI() {
  if (invOpen || !hasPointerControl() || (dropped.length === 0 && backpacks.length === 0 && !hempBushes.some((b) => b.alive) && !berrySlices.some((b) => b.ripe))) {
    target = null;
    targetHemp = null;
    targetBerry = null;
    targetBackpack = null;
    pickupEl.style.display = 'none';
    return;
  }
  camera.getWorldDirection(pickupTmp);
  const fx = pickupTmp.x, fy = pickupTmp.y, fz = pickupTmp.z;
  let best = null, bestD = PICKUP_DIST;
  // Measure from the eye, not the feet: the view direction comes from the eye,
  // so mixing origins tilted the cone and made aiming at a nearby ground item
  // miss (task 10).
  for (const it of dropped) {
    // Only live charges (thrown by left click, fusing or stuck) are excluded
    // from pickup. An inert C4 dragged out of inventory is an ordinary stack.
    if (it.id === 'c4' && it.c4Phase) continue;
    // Tall upright items (dropped furnace) are targeted at their body centre,
    // not their ground-level origin pivot.
    const pc = it.mesh.userData && it.mesh.userData.pickupCenter;
    const dx = it.mesh.position.x + (pc ? pc.x : 0) - pos.x;
    const dy = it.mesh.position.y + (pc ? pc.y : 0) - (pos.y + EYE_HEIGHT);
    const dz = it.mesh.position.z + (pc ? pc.z : 0) - pos.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > PICKUP_DIST) continue;
    // Must be roughly in front of the view, not just nearby.
    if ((dx * fx + dy * fy + dz * fz) / dist < 0.85) continue;
    if (dist < bestD) { bestD = dist; best = it; }
  }
  target = best;
  targetHemp = null;
  targetBerry = null;
  targetBackpack = null;
  if (target) {
    const n = target.count > 1 ? ' ×' + target.count : '';
    pickupEl.innerHTML = 'Press <b>E</b> to pick up ' + ITEMS[target.id].name + n;
    pickupEl.style.display = 'block';
  } else {
    targetBackpack = backpackUnderCrosshair();
    if (targetBackpack) {
      pickupEl.innerHTML = 'Press <b>E</b> to loot ' + (targetBackpack.ownerName || 'Wanderer') + "'s Backpack";
      pickupEl.style.display = 'block';
    } else {
      // Hemp is foraged directly from the plant. A generous proximity/view-dot
      // test avoids per-frame triangle raycasts against thousands of instances.
      let nearest = PICKUP_DIST + 0.9;
      for (const b of hempBushes) {
        if (!b.alive) continue;
        const dx = b.x - pos.x, dy = b.y + 0.82 * b.scale - (pos.y + EYE_HEIGHT), dz = b.z - pos.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist > nearest || dist > PICKUP_DIST + 0.9) continue;
        if ((dx * fx + dy * fy + dz * fz) / Math.max(dist, 1e-6) < 0.62) continue;
        nearest = dist; targetHemp = b;
      }
      if (targetHemp) {
        pickupEl.innerHTML = 'Press <b>E</b> to pick <b>Hemp</b>';
        pickupEl.style.display = 'block';
      } else {
        targetBerry = findBerryUnderView();
        if (targetBerry) {
          pickupEl.innerHTML = 'Press <b>E</b> to pick <b>Berries</b>';
          pickupEl.style.display = 'block';
        } else pickupEl.style.display = 'none';
      }
    }
  }
}

function tryPickupHemp() {
  const b = targetHemp;
  if (!b || !b.alive) return false;
  const reward = b.reward || HEMP_REWARD;
  if (!inventoryRoomFor(reward.item, reward.count)) return false;
  if (addItem(reward.item, reward.count) < 0) return false;
  b.alive = false;
  b.deadAt = performance.now();
  setHempBushMatrix(b);
  targetHemp = null;
  if (MP && !applyingRemote) MP.pickHemp(b);
  pickupEl.style.display = 'none';
  return true;
}
function tryPickup() {
  if (!target) return false;
  const slot = addItem(target.id, target.count);
  if (slot < 0) return false; // inventory full: the item stays on the ground
  if (MP && !applyingRemote) MP.publishDropRemove(target);
  scene.remove(target.mesh);
  dropped.splice(dropped.indexOf(target), 1);
  // Ammo picked back up stays in its inventory stack; it should not yank the
  // bow out of the player's hands just because the stack lives on the hotbar.
  if (slot >= HOTBAR_START && target.id !== 'arrow' && target.id !== 'rifle_bullets' && target.id !== '9mm_bullets') selectHotbar(slot - HOTBAR_START);
  return true;
}

// ---------------- Bow & arrows ----------------
// The bow occupies hotbar slot 3 and starts with a stack of 40 arrows in slot
// 4. Holding RMB loads/chambers one arrow (magazine capacity 1) and pulls the
// string over BOW.drawTime; clicking LMB while RMB is still held fires only
// once that pull is complete. The released arrow is a real ballistic mesh
// which flies until it enters terrain or a solid, then stays embedded and is
// registered with the same `dropped` records used by E-pickup and drag-drop.
const ARROW_SPEED = 46 * 3;    // 138 m/s: fired arrows launch at triple the previous 46 m/s
const ARROW_GRAVITY = 9.8;     // m/s^2 drop along the flight
const ARROW_RADIUS = 0.035;    // collision skin around the arrowhead
const ARROW_EMBED = 0.075;     // metres the head goes into the struck surface
const ARROW_LEN = 1.1;         // world arrow length (0.55 either side of origin)
const ARROW_MAX_AGE = 30;      // safety cleanup for arrows lost off-world
const ARROW_DAMAGE_BODY = 40;
const ARROW_DAMAGE_HEADSHOT = 80;
const flyingArrows = [];
const ARROW_HIT_STATS = {
  hits: 0, bodyHits: 0, headshotHits: 0, confirmedHits: 0,
  lastTarget: null, lastTargetName: null, lastZone: null, lastDamage: null,
  lastPoint: null, lastUid: null, lastServerHealth: null, lastMesh: null,
};
const _arrowDir = new THREE.Vector3();
const _arrowZ = new THREE.Vector3(0, 0, 1);

function countArrows() {
  let n = 0;
  for (const it of inv) if (it && it.id === 'arrow') n += it.count;
  return n;
}

// Move one physical arrow from the inventory into the bow's size-one chamber.
function consumeArrowFromInventory() {
  for (let i = 0; i < inv.length; i++) {
    const it = inv[i];
    if (!it || it.id !== 'arrow' || it.count <= 0) continue;
    it.count--;
    if (it.count <= 0) inv[i] = null;
    renderSlots();
    return true;
  }
  return false;
}

function startBowDraw() {
  if (!hasPointerControl() || invOpen || BUILD.mode === 'build' || vmId !== 'bow' || BOW.drawing) return false;
  BOW.rmbHeld = true;
  if (BOW.chambered <= 0) {
    if (!consumeArrowFromInventory()) {
      return false;
    }
    BOW.chambered = 1; // loading the imaginary magazine as the pull starts
  }
  BOW.drawing = true;
  BOW.drawT = 0;
  BOW.ready = false;
  return true;
}

function releaseBowDraw() {
  BOW.rmbHeld = false;
  if (BOW.drawing) {
    BOW.returnT = Math.max(BOW.returnT, THREE.MathUtils.clamp(BOW.drawT / BOW.drawTime, 0, 1));
    BOW.drawing = false; BOW.drawT = 0; BOW.ready = false;
  }
}

function updateBow(dt) {
  if (vmId !== 'bow' || !hasPointerControl() || invOpen || BUILD.mode === 'build') {
    // Losing focus/opening inventory/equipping another item cancels the pull.
    // The arrow stays chambered (already removed from the inventory).
    if (BOW.drawing || BOW.rmbHeld) {
      if (BOW.drawing) BOW.returnT = Math.max(BOW.returnT, THREE.MathUtils.clamp(BOW.drawT / BOW.drawTime, 0, 1));
      BOW.rmbHeld = false; BOW.drawing = false; BOW.drawT = 0; BOW.ready = false;
    }
    return;
  }
  if (BOW.lastShotAge < 1e3) BOW.lastShotAge += dt;
  if (BOW.rmbHeld && BOW.drawing && BOW.chambered > 0) {
    BOW.drawT = Math.min(BOW.drawTime, BOW.drawT + dt);
    if (BOW.drawT >= BOW.drawTime) {
      BOW.ready = true;
    }
  }
}

// Return the collider containing an arrow-stop point, or null. Uses the same
// world colliders as player/item physics, with a thin arrowhead skin. The
// returned record lets a stuck arrow keep watching the host it bit into.
function arrowPointHitsSolid(x, y, z) {
  for (const c of nearbyColliders(x, z)) {
    if (c.t === 0) {
      if (c.r <= 0) continue; // felled tree's disabled trunk collider
      if (c.topY !== undefined && y > c.topY) continue;
      const dx = x - c.x, dz = z - c.z, rr = c.r + ARROW_RADIUS;
      if (dx * dx + dz * dz <= rr * rr) return c;
    } else if (c.t === 3) {
      // Rock: topSurfaceAt uses the exact rendered triangles, so both the top
      // and the sloped flanks of the visible boulder stop the arrow.
      if (c.tris) {
        const s = topSurfaceAt(c.tris, x, z);
        if (s && y <= s.y + ARROW_RADIUS && y >= sampleTerrain(c.x, c.z) - 1.2) return c;
      }
    } else if (c.t === 2) {
      if (c.alive === false) continue;
      if (c.tris) {
        const s = topSurfaceAt(c.tris, x, z);
        if (!s) continue;
        const girth = Math.max(c.r0, c.r1) * 2.6;
        if (y <= s.y + ARROW_RADIUS && y >= s.y - girth) return c;
      }
    } else if (c.t === 4) {
      if (c.y0 !== undefined && (y < c.y0 - ARROW_RADIUS || y > c.y1 + ARROW_RADIUS)) continue;
      const dx = x - c.x, dz = z - c.z;
      const lx = dx * c.cs - dz * c.sn, lz = dx * c.sn + dz * c.cs;
      if (Math.abs(lx) <= c.hx + ARROW_RADIUS && Math.abs(lz) <= c.hz + ARROW_RADIUS) return c;
    } else if (c.t === 5) {
      if (c.y0 !== undefined && (y < c.y0 - ARROW_RADIUS || y > c.y1 + ARROW_RADIUS)) continue;
      if (!pointInPoly([x, z], c.poly)) continue;
      const [qx, qz] = closestOnPoly(c.poly, x, z);
      if ((x - qx) * (x - qx) + (z - qz) * (z - qz) <= ARROW_RADIUS * ARROW_RADIUS || pointInPoly([x, z], c.poly)) return c;
    }
  }
  return null;
}

// Highest terrain/floor surface below an arrow coming from `fromY`. Floors
// above the current arrow height are ceilings/overhangs and are ignored, so a
// low shot under a slab does not stick to the sky-facing top overhead.
function groundBelowArrow(x, z, fromY) {
  let h = sampleTerrain(x, z);
  for (const f of floorRegions) {
    if (f.top > fromY + ARROW_RADIUS || f.top <= h) continue;
    if (floorRegionContains(f, x, z)) h = f.top;
  }
  return h;
}

// Like groundBelowArrow, but remembers which building floor supplied the
// height; terrain itself is permanent and has no removable host.
function groundSupportBelowArrow(x, z, fromY) {
  let h = sampleTerrain(x, z), host = null;
  for (const f of floorRegions) {
    if (f.top > fromY + ARROW_RADIUS || f.top <= h) continue;
    if (floorRegionContains(f, x, z)) { h = f.top; host = f; }
  }
  return { y: h, host };
}

// Find the collider or floor at a recorded arrow impact point. Used both at
// impact and when a remote/snapshot arrow needs to rebuild its local host
// reference from serialized metadata.
function classifyArrowSupport(x, y, z) {
  const c = arrowPointHitsSolid(x, y, z);
  if (c) return { kind: 'collider', ref: c };
  for (const f of floorRegions) {
    if (Math.abs(y - f.top) <= 0.09 && floorRegionContains(f, x, z)) return { kind: 'floor', ref: f };
  }
  return null;
}

function arrowSupportIsAlive(rec) {
  if (!rec.supportKind || rec.supportKind === 'terrain') return true;
  const ref = rec.supportRef;
  if (!ref) return false;
  if (rec.supportKind === 'floor') return floorRegions.includes(ref);
  if (rec.supportKind === 'collider') {
    if (!colliders.includes(ref)) return false;
    if (ref.t === 2 && ref.alive === false) return false;
    if (ref.t === 0 && ref.r <= 0) return false;
    return true;
  }
  return true;
}

function spawnPlayerArrow() {
  camera.getWorldDirection(_arrowDir);
  _arrowDir.normalize();
  const tip = camera.position.clone().addScaledVector(_arrowDir, 0.62);
  const mesh = buildArrowMesh(1);
  mesh.userData.isArrowProjectile = true;
  scene.add(mesh);
  const a = {
    tip, vel: _arrowDir.clone().multiplyScalar(ARROW_SPEED), mesh, age: 0,
    dir: _arrowDir.clone(),
  };
  // Start with the mesh centred behind the tip along the launch direction.
  mesh.position.copy(tip).addScaledVector(_arrowDir, -ARROW_LEN * 0.5);
  mesh.quaternion.setFromUnitVectors(_arrowZ, _arrowDir);
  flyingArrows.push(a);
  if (MP && !applyingRemote) MP.publishArrowLaunch(a);
  return a;
}

function stickArrow(a, hitX, hitY, hitZ, options = {}) {
  // Every arrow landing (ground, tree, rock, building...) throws the same
  // bright spark burst as a successful axe/pickaxe contact, from the exact
  // impact point and back out along the incoming trajectory.
  const incoming = a.vel.lengthSq() > 1e-9 ? a.vel.clone().normalize() : a.dir.clone().normalize();
  if (!options.impactPlayer) {
    spawnToolSparks(new THREE.Vector3(hitX, hitY, hitZ), incoming.negate(), 'arrow', 'arrow-landing', 15);
  }
  const d = a.vel.clone().normalize();
  if (!Number.isFinite(d.x) || d.lengthSq() < 0.5) d.copy(a.dir);
  a.dir.copy(d);
  // The tracked point is the arrow point. Embed it by ARROW_EMBED along the
  // flight direction and put the shaft's centre back from it by half length.
  const tipX = hitX + d.x * ARROW_EMBED, tipY = hitY + d.y * ARROW_EMBED, tipZ = hitZ + d.z * ARROW_EMBED;
  a.mesh.position.set(tipX - d.x * ARROW_LEN * 0.5, tipY - d.y * ARROW_LEN * 0.5, tipZ - d.z * ARROW_LEN * 0.5);
  a.mesh.quaternion.setFromUnitVectors(_arrowZ, d);
  a.tip.set(tipX, tipY, tipZ);
  a.vel.set(0, 0, 0);
  // Landed arrows join the ordinary dropped-item list: E pickup adds one
  // arrow back to the inventory, and sleeping records are skipped by throw
  // physics while remaining valid pickup targets.
  const rec = { id: 'arrow', count: 1, mesh: a.mesh, vel: new THREE.Vector3(), sleeping: true, stuck: true, arrow: true };
  if (options.impactPlayer) rec.playerHit = true;
  if (!options.impactPlayer) {
    // Remember exactly what stopped this arrow and where it bit. If that host
    // is removed, felled, opened, broken, mined or otherwise lost, the arrow
    // is released from this point and falls as an ordinary physics drop.
    rec.supportPoint = [hitX, hitY, hitZ];
    const host = options.support || classifyArrowSupport(hitX, hitY, hitZ);
    rec.supportKind = host ? host.kind : 'terrain';
    if (host) rec.supportRef = host.ref;
  }
  if (options.attachedTo && MP) {
    // Remember where the arrow entered this player in the player's own frame,
    // not in world space. Every client can then move/rotate the arrow with the
    // avatar without the shooter having to stream a new position.
    const anchor = MP.capturePlayerEmbed(options.attachedTo, a.mesh.position, a.mesh.quaternion);
    if (anchor) { rec.stuckTo = options.attachedTo; rec.embedPos = anchor.pos; rec.embedQuat = anchor.quat; }
  }
  if (a.netDropUid) rec.netUid = a.netDropUid;
  dropped.push(rec);
  if (MP && !applyingRemote) MP.publishArrowStick(a, rec);
  const i = flyingArrows.indexOf(a);
  if (i >= 0) flyingArrows.splice(i, 1);
}

function updateArrows(dt) {
  for (let i = flyingArrows.length - 1; i >= 0; i--) {
    const a = flyingArrows[i];
    a.age += dt;
    const speed = a.vel.length();
    const steps = Math.max(1, Math.ceil((speed * dt) / 0.10));
    const sdt = dt / steps;
    let stuck = false;
    for (let s = 0; s < steps; s++) {
      const px = a.tip.x, py = a.tip.y, pz = a.tip.z;
      a.vel.y -= ARROW_GRAVITY * sdt;
      const nx = px + a.vel.x * sdt, ny = py + a.vel.y * sdt, nz = pz + a.vel.z * sdt;
      // Player-hit registration is deliberately absent here. In multiplayer
      // the room's tick advances the authoritative arrow and sweeps its own
      // player volumes; a `player:hit` reply stops/adopts the arrow on every
      // client. This local loop only settles misses against static world
      // geometry and reports that world contact as a non-player arrow:stick.
      const solid = arrowPointHitsSolid(nx, ny, nz);
      if (solid) {
        stickArrow(a, nx, ny, nz, { support: { kind: 'collider', ref: solid } });
        stuck = true; break;
      }
      const ground = groundSupportBelowArrow(nx, nz, py);
      if (ny <= ground.y) {
        stickArrow(a, nx, ground.y, nz, { support: ground.host ? { kind: 'floor', ref: ground.host } : null });
        stuck = true; break;
      }
      a.tip.set(nx, ny, nz);
    }
    if (stuck) continue;
    if (a.age > ARROW_MAX_AGE || a.tip.y < -200) {
      if (MP && !applyingRemote) MP.publishArrowCancel(a);
      scene.remove(a.mesh);
      flyingArrows.splice(i, 1);
      continue;
    }
    const d = a.vel.clone().normalize();
    a.dir.copy(d);
    a.mesh.position.copy(a.tip).addScaledVector(d, -ARROW_LEN * 0.5);
    a.mesh.quaternion.setFromUnitVectors(_arrowZ, d);
  }
}

// Release an arrow from a host that no longer exists. The arrow keeps its
// last world transform and becomes an ordinary gravity-driven dropped item;
// every client runs the same local physics from the shared rest position.
function detachArrow(rec, reason = 'support-gone') {
  if (!rec || !rec.arrow || rec.detached) return false;
  rec.detached = true;
  rec.detachReason = reason;
  rec.stuck = false;
  rec.sleeping = false;
  delete rec.stuckTo; delete rec.embedPos; delete rec.embedQuat;
  if (!rec.vel) rec.vel = new THREE.Vector3();
  rec.vel.set(0, 0, 0); // gravity alone takes it straight down from the host
  if (MP && !applyingRemote && rec.netUid) MP.publishDropUpdate(rec, true);
  return true;
}

// Watch every still-attached world/embedded arrow for a vanished host. This
// covers shooter-owned arrows on the local client and remote/snapshot copies
// alike, so no viewer is left with an arrow floating where a wall, furnace,
// ladder host, tree, node, log, crate-like prop or player used to be.
function updateArrowSupports() {
  for (const rec of dropped.slice()) {
    if (!rec.arrow || rec.detached) continue;
    if (rec.stuckTo) {
      if (!MP || !MP.playerCanCarryArrow(rec.stuckTo)) detachArrow(rec, 'player-gone');
      continue;
    }
    if (rec.supportKind && rec.supportKind !== 'terrain' && !arrowSupportIsAlive(rec)) {
      detachArrow(rec, 'host-gone');
    }
  }
}

function tryFireBow() {
  if (!hasPointerControl() || invOpen || BUILD.mode === 'build' || vmId !== 'bow') return false;
  // Only a click made while RMB is still held and after the arrow is fully
  // pulled back launches it. Early clicks are ignored (not queued).
  if (!BOW.rmbHeld || !BOW.drawing || !BOW.ready || BOW.chambered < 1 || BOW.drawT < BOW.drawTime) return false;
  BOW.chambered = 0; // firing empties the size-one magazine
  BOW.returnT = 1; // hold the aimed pose on this frame, then ease down to rest
  BOW.drawing = false;
  BOW.ready = false;
  BOW.drawT = 0;
  BOW.shots++;
  BOW.lastShotAge = 0;
  if (vmBowArrow) vmBowArrow.visible = false;
  spawnPlayerArrow();
  return true;
}

window.addEventListener('mouseup', (e) => {
  if (e.button === 2) releaseBowDraw();
  if (e.button === 0) primaryHeld = false;
});
window.addEventListener('blur', () => {
  BOW.rmbHeld = false;
  primaryHeld = false;
  if (BOW.drawing) {
    BOW.returnT = Math.max(BOW.returnT, THREE.MathUtils.clamp(BOW.drawT / BOW.drawTime, 0, 1));
    BOW.drawing = false; BOW.drawT = 0; BOW.ready = false;
  }
});
