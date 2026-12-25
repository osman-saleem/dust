'use strict';
// Dust client stage: Detached ragdoll limb particles and lootable canvas backpacks: models, physics, storage UI/drag-drop and APIs.
// Loaded in manifest order by client/boot.js as a classic script so stages share
// the same global lexical environment. See client/README.md before editing.
// ---------------- Death: detached ragdoll limbs + lootable backpacks --------
// A dead explorer never keeps standing in the world. On the lethal frame each
// rendered limb (head, both arms, both legs, upper torso and pelvis) becomes
// an independent rigid-looking physics piece at its exact current pose. Pieces
// tumble/bounce under gravity, settle, and are removed ten seconds after death.
const CORPSE_DURATION = 10; // seconds every detached limb remains visible
const CORPSE_GRAVITY = 25;
const CORPSE_BOUNCE = 0.28;
const CORPSE_TOPPLE = 20; // gravity makes an upright long limb unstable and tip over
const corpseLimbs = [];
const CORPSE_STATS = { events: 0, spawned: 0, removed: 0, lastOwner: null, lastParts: [] };
const _corpseSpin = new THREE.Quaternion();
const _corpseAxis = new THREE.Vector3();
const _corpseMatrix = new THREE.Matrix4();
const _corpseThin = new THREE.Vector3();
const _corpseTargetDir = new THREE.Vector3();
const _corpseCorrection = new THREE.Quaternion();
const _corpseTargetQ = new THREE.Quaternion();

function makeCorpsePiece(avatar, source, ownerId, label, removeNames) {
  if (!source) return null;
  avatar.root.updateMatrixWorld(true);
  const clone = source.clone(true);
  if (removeNames) for (const name of removeNames) {
    const nested = clone.getObjectByName(name);
    if (nested) nested.removeFromParent();
  }
  // Exclude hidden held-tool/bow groups from the clone's measured volume;
  // they are not visible limbs and must not act as invisible long stilts.
  const hiddenNested = [];
  clone.traverse((o) => { if (o !== clone && !o.visible) hiddenNested.push(o); });
  for (const o of hiddenNested) o.removeFromParent();
  // Own the materials so a victim disconnecting (avatar.dispose) cannot
  // invalidate the detached limbs still tumbling on other players' screens.
  clone.traverse((o) => { if (o.isMesh && o.material && o.material.clone) o.material = o.material.clone(); });
  // Measure this rigid piece in its own local frame (the limb's joint frame).
  clone.position.set(0, 0, 0); clone.quaternion.identity(); clone.scale.set(1, 1, 1);
  clone.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(clone);
  if (box.isEmpty()) return null;
  const centerLocal = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const half = [Math.max(0.03, size.x / 2), Math.max(0.03, size.y / 2), Math.max(0.03, size.z / 2)];
  const worldPos = new THREE.Vector3(), worldQuat = new THREE.Quaternion(), worldScale = new THREE.Vector3();
  source.matrixWorld.decompose(worldPos, worldQuat, worldScale);
  const centerWorld = centerLocal.clone().multiply(worldScale).applyQuaternion(worldQuat).add(worldPos);
  clone.position.copy(centerLocal).negate(); // holder origin is the piece's centre of mass
  const holder = new THREE.Group();
  holder.name = 'corpse-part-' + ownerId + '-' + label;
  holder.position.copy(centerWorld);
  holder.quaternion.copy(worldQuat);
  holder.scale.copy(worldScale);
  holder.add(clone);
  holder.userData.corpse = { ownerId, part: label };
  scene.add(holder);
  // A small outward kick away from the old joint makes the limbs visibly come
  // apart; gravity and tumbling do the rest of the physics.
  const outward = label === 'arm-left' ? -1.55 : label === 'arm-right' ? 1.55 :
    label === 'leg-left' ? -0.8 : label === 'leg-right' ? 0.8 : label === 'head' ? 0.1 : 0.25;
  const sideways = new THREE.Vector3(outward, 0, (Math.random() - 0.5) * 0.8).applyAxisAngle(new THREE.Vector3(0, 1, 0), avatar.root.rotation.y);
  const vel = new THREE.Vector3(sideways.x + (Math.random() - 0.5) * 0.35, 1.8 + Math.random() * 1.3, sideways.z);
  const angVel = new THREE.Vector3((Math.random() - 0.5) * 5.2, (Math.random() - 0.5) * 4.2, (Math.random() - 0.5) * 5.2);
  // Long upright limbs get a definite sideways tipping spin in addition to
  // the random tumble, so a near-vertical leg can never balance on its end.
  if (half[1] > half[0] * 1.12 && half[1] > half[2] * 1.12) {
    const side = label === 'arm-left' || label === 'leg-left' ? -1 : 1;
    angVel.x += side * 1.7;
    angVel.z += (label === 'head' ? -1.3 : 1.9);
  } else {
    // Torso/pelvis are wider than tall; spin them off their original upright
    // axis as well so every piece visibly drops rather than staying balanced.
    angVel.x += 0.9;
    angVel.z += 2.2;
  }
  const rec = {
    ownerId, part: label, holder, vel, angVel, half, thinAxis: half[0] <= half[1] && half[0] <= half[2] ? 0 : (half[1] <= half[2] ? 1 : 2),
    age: 0, ttl: CORPSE_DURATION,
    sleeping: false, inScene: true,
  };
  corpseLimbs.push(rec);
  CORPSE_STATS.spawned++;
  CORPSE_STATS.lastOwner = ownerId;
  CORPSE_STATS.lastParts.push(label);
  return rec;
}

function spawnCorpseFromAvatar(avatar, ownerId, ownerName) {
  if (!avatar || !avatar.root) return [];
  if (avatar.isOperatorAvatar) return spawnOperatorCorpse(avatar, ownerId);
  const before = CORPSE_STATS.spawned;
  const first = corpseLimbs.length;
  avatar.root.updateMatrixWorld(true);
  // The upper-body clone keeps its torso, clothing and the little worn pack;
  // its head and both arms are removed because those are separate pieces.
  const torsoSource = avatar.upper;
  const pieces = [
    ['head', avatar.head, null],
    ['arm-left', avatar.armL, null],
    ['arm-right', avatar.armR, null],
    ['leg-left', avatar.legL, null],
    ['leg-right', avatar.legR, null],
    ['torso', torsoSource, ['head', 'arm-left', 'arm-right']],
  ];
  for (const [label, source, remove] of pieces) makeCorpsePiece(avatar, source, ownerId, label, remove);
  // Hips, belt and buckle are direct meshes on the visual root; bundle them
  // into one rigid pelvis piece so no lonely buckle is left standing.
  const pelvis = new THREE.Group();
  for (const c of avatar.visual.children) if (c.isMesh) pelvis.add(c.clone(true));
  pelvis.matrix.copy(avatar.visual.matrixWorld);
  pelvis.matrix.decompose(pelvis.position, pelvis.quaternion, pelvis.scale);
  pelvis.updateMatrixWorld(true);
  if (pelvis.children.length) makeCorpsePiece(avatar, pelvis, ownerId, 'pelvis', null);
  CORPSE_STATS.events++;
  CORPSE_STATS.lastParts = corpseLimbs.slice(first).map((r) => r.part);
  return corpseLimbs.slice(first);
}

// Rigged avatars are skinned, so the legacy detached-Blocky-limb clone is not
// valid. Snapshot the very same full-body pose into a bone-for-bone clone and
// let that single rigid body topple and settle as the corpse.
function spawnOperatorCorpse(avatar, ownerId) {
  if (typeof operatorCharacter === 'undefined' || !operatorCharacter || typeof OperatorCharacter !== 'function') return [];
  let clone;
  try {
    clone = new OperatorCharacter(operatorCharacter, { id: ownerId + '-corpse', equipment: avatar.equipment || {} });
    if (clone.nameSprite) clone.nameSprite.visible = false;
    for (const [name, b] of Object.entries(clone.bones)) {
      const s = avatar.bones[name];
      if (s) { b.quaternion.copy(s.quaternion); b.position.copy(s.position); }
    }
  } catch (e) { return []; }
  avatar.root.updateMatrixWorld(true);
  const centerWorld = new THREE.Vector3(0, 0.98, 0).applyMatrix4(avatar.root.matrixWorld);
  const holder = new THREE.Group();
  holder.name = 'corpse-operator-' + ownerId;
  holder.position.copy(centerWorld);
  holder.userData.corpse = { ownerId, part: 'operator' };
  clone.visual.removeFromParent();
  clone.visual.position.set(0, -0.98, 0);
  clone.visual.quaternion.copy(avatar.root.quaternion);
  holder.add(clone.visual);
  scene.add(holder);
  const angVel = new THREE.Vector3(1.1, (Math.random() - 0.5) * 0.9, 1.55);
  const rec = {
    ownerId, part: 'operator', holder, vel: new THREE.Vector3((Math.random() - 0.5) * 0.25, 0.55, (Math.random() - 0.5) * 0.25), angVel,
    half: [0.34, 0.94, 0.34], thinAxis: 0, age: 0, ttl: CORPSE_DURATION, sleeping: false, inScene: true,
  };
  corpseLimbs.push(rec);
  CORPSE_STATS.spawned++;
  CORPSE_STATS.lastOwner = ownerId;
  CORPSE_STATS.lastParts.push('operator');
  CORPSE_STATS.events++;
  return [rec];
}

function spawnOwnCorpse() {
  try {
    const a = new BlockyPlayer({
      id: (MP && MP.id) || 'local', name: (MP && MP.name) || 'Wanderer',
      color: (MP && MP.color) || '#4f8fc0', seed: 7,
    });
    a.root.visible = true;
    a.update(0, { x: pos.x, y: pos.y, z: pos.z, yaw, headYaw, pitch, moving: false, sprinting: false, onGround: true, speed: 0, tool: vmId || '', bow: null });
    a.root.updateMatrixWorld(true);
    return spawnCorpseFromAvatar(a, (MP && MP.id) || 'local', (MP && MP.name) || 'Wanderer');
  } catch (e) { return []; }
}

function clearCorpses() {
  while (corpseLimbs.length) {
    const r = corpseLimbs.pop();
    if (r.holder && r.holder.parent) r.holder.parent.remove(r.holder);
  }
}

function updateCorpses(dt) {
  for (let i = corpseLimbs.length - 1; i >= 0; i--) {
    const r = corpseLimbs[i];
    r.age += dt;
    if (r.age >= r.ttl) {
      if (r.holder.parent) r.holder.parent.remove(r.holder);
      r.inScene = false; r.sleeping = true; r.removed = true;
      corpseLimbs.splice(i, 1);
      CORPSE_STATS.removed++;
      continue;
    }
    if (r.sleeping) continue;
    r.vel.y -= CORPSE_GRAVITY * dt;
    r.holder.position.addScaledVector(r.vel, dt);
    // A rigid rod balanced on its end is unstable under gravity. Torque =
    // (local long axis) x gravity grows the existing tilt so arms/legs do not
    // settle standing upright at their old joint height.
    const longY = r.half[1] > r.half[0] * 1.12 && r.half[1] > r.half[2] * 1.12;
    if (longY && r.age < 2.0) {
      _corpseAxis.set(0, 1, 0).applyQuaternion(r.holder.quaternion);
      r.angVel.x += _corpseAxis.z * CORPSE_TOPPLE * dt;
      r.angVel.z -= _corpseAxis.x * CORPSE_TOPPLE * dt;
      if (r.angVel.lengthSq() > 100) r.angVel.setLength(10);
    }
    const spin = r.angVel.length();
    if (spin > 1e-6) {
      _corpseAxis.copy(r.angVel).multiplyScalar(1 / spin);
      _corpseSpin.setFromAxisAngle(_corpseAxis, spin * dt);
      r.holder.quaternion.premultiply(_corpseSpin).normalize();
    }
    const p = r.holder.position;
    // Vertical support extent of the oriented box: project its three local
    // half-extents onto world up. This makes a long limb bounce on its actual
    // tip/side and lie flat at rest instead of hovering by a bounding sphere.
    _corpseMatrix.makeRotationFromQuaternion(r.holder.quaternion);
    const m = _corpseMatrix.elements;
    const hs = r.holder.scale;
    const extentY = Math.abs(m[1]) * r.half[0] * hs.x + Math.abs(m[5]) * r.half[1] * hs.y + Math.abs(m[9]) * r.half[2] * hs.z;
    const ground = groundAt(p.x, p.z);
    if (r.vel.y <= 0 && p.y - extentY <= ground) {
      p.y = ground + extentY;
      // After two seconds of free tumbling, settle onto the piece's thinnest
      // face. The shortest-arc correction turns the thin local axis upright,
      // so no body part can balance on a corner or stand where it died.
      if (r.age >= 2.0) {
        r.vel.set(0, 0, 0); r.angVel.set(0, 0, 0);
        if (r.thinAxis === 0) _corpseThin.set(1, 0, 0); else if (r.thinAxis === 1) _corpseThin.set(0, 1, 0); else _corpseThin.set(0, 0, 1);
        _corpseThin.applyQuaternion(r.holder.quaternion).normalize();
        _corpseTargetDir.set(0, _corpseThin.y >= 0 ? 1 : -1, 0);
        _corpseCorrection.setFromUnitVectors(_corpseThin, _corpseTargetDir);
        _corpseTargetQ.copy(_corpseCorrection).multiply(r.holder.quaternion);
        const blend = Math.min(1, dt * 9);
        r.holder.quaternion.slerp(_corpseTargetQ, blend).normalize();
        _corpseMatrix.makeRotationFromQuaternion(r.holder.quaternion);
        const mm = _corpseMatrix.elements;
        const ex = Math.abs(mm[1]) * r.half[0] * hs.x + Math.abs(mm[5]) * r.half[1] * hs.y + Math.abs(mm[9]) * r.half[2] * hs.z;
        p.y = ground + ex;
        if (r.holder.quaternion.angleTo(_corpseTargetQ) < 0.025 || r.age > 3.3) {
          r.holder.quaternion.copy(_corpseTargetQ).normalize();
          _corpseMatrix.makeRotationFromQuaternion(r.holder.quaternion);
          const fm = _corpseMatrix.elements;
          p.y = ground + Math.abs(fm[1]) * r.half[0] * hs.x + Math.abs(fm[5]) * r.half[1] * hs.y + Math.abs(fm[9]) * r.half[2] * hs.z;
          r.sleeping = true;
        }
        continue;
      }
      if (r.vel.y < 0) r.vel.y = -r.vel.y * CORPSE_BOUNCE;
      r.vel.x *= 0.62; r.vel.z *= 0.62; r.angVel.multiplyScalar(0.58);
    }
    // Keep detached pieces from sliding forever across the island boundary.
    const lim = WORLD_SIZE / 2 - 2;
    if (Math.abs(p.x) > lim || Math.abs(p.z) > lim) {
      p.x = THREE.MathUtils.clamp(p.x, -lim, lim); p.z = THREE.MathUtils.clamp(p.z, -lim, lim);
      r.vel.x = 0; r.vel.z = 0;
    }
  }
}

// ---- Lootable death backpack ------------------------------------------------
// All 30 inventory slots are copied into a room-owned storage record on the
// death frame. The server keeps it for one hour and removes it immediately
// once the last stack is looted. Every client renders the same canvas bag.
const BACKPACK_SLOTS = 30;
const BACKPACK_LIFETIME_MS = 60 * 60 * 1000;
const BACKPACK_REACH = 3.4;
const backpacks = []; // { uid, ownerId, ownerName, x, y, z, yaw, items, createdAt, expiresAt, model }
const backpackEl = document.getElementById('backpack-ui');
const backpackGridEl = document.getElementById('backpack-grid');
const backpackOwnerEl = document.getElementById('backpack-owner');
const backpackTakeAllBtn = document.getElementById('backpack-take-all');
const backpackSlotEls = [];
let targetBackpack = null;
const _bpCanvas = new THREE.MeshStandardMaterial({ color: 0x735234, roughness: 0.94, metalness: 0.02 });
const _bpCanvasDark = new THREE.MeshStandardMaterial({ color: 0x4d3724, roughness: 0.96, metalness: 0.01 });
const _bpLeather = new THREE.MeshStandardMaterial({ color: 0x2f261c, roughness: 0.82, metalness: 0.03 });
const _bpBrass = new THREE.MeshStandardMaterial({ color: 0xc29a58, roughness: 0.38, metalness: 0.72 });
for (const m of [_bpCanvas, _bpCanvasDark, _bpLeather, _bpBrass]) capFog(m);
const _bpBodyGeo = new THREE.SphereGeometry(0.34, 16, 10);
const _bpFlapGeo = new THREE.BoxGeometry(0.55, 0.105, 0.44);
const _bpPocketGeo = new THREE.BoxGeometry(0.34, 0.21, 0.11);
const _bpStrapGeo = new THREE.BoxGeometry(0.065, 0.48, 0.032);
const _bpRollGeo = new THREE.CylinderGeometry(0.105, 0.105, 0.57, 12);
const _bpHandleGeo = new THREE.TorusGeometry(0.115, 0.027, 8, 16);
const _bpBuckleGeo = new THREE.BoxGeometry(0.075, 0.06, 0.035);

function makeBackpackMesh() {
  const g = new THREE.Group();
  g.name = 'death-backpack';
  const add = (geo, mat, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z); mesh.scale.set(sx, sy, sz); mesh.rotation.set(rx, ry, rz);
    g.add(mesh); return mesh;
  };
  add(_bpBodyGeo, _bpCanvas, 0, 0.285, 0, 1.05, 0.86, 0.72); // main sack, bottom on ground
  add(_bpRollGeo, _bpCanvasDark, 0, 0.555, 0.02, 1, 1, 1, 0, 0, Math.PI / 2); // top bedroll
  add(_bpFlapGeo, _bpCanvasDark, 0, 0.44, 0.145, 1, 1, 1, -0.16, 0, 0);
  add(_bpPocketGeo, _bpCanvasDark, 0, 0.245, 0.235);
  add(_bpStrapGeo, _bpLeather, -0.145, 0.315, 0.263, 1, 1, 1, -0.04, 0, 0.04);
  add(_bpStrapGeo, _bpLeather, 0.145, 0.315, 0.263, 1, 1, 1, -0.04, 0, -0.04);
  add(_bpBuckleGeo, _bpBrass, -0.145, 0.405, 0.31);
  add(_bpBuckleGeo, _bpBrass, 0.145, 0.405, 0.31);
  add(_bpHandleGeo, _bpLeather, 0, 0.67, -0.02, 1, 1, 1, Math.PI / 2, 0, 0);
  g.userData.isDeathBackpack = true;
  return g;
}

function normalizeBackpackItems(raw) {
  const out = new Array(BACKPACK_SLOTS).fill(null);
  if (!Array.isArray(raw)) return out;
  for (let i = 0; i < Math.min(raw.length, BACKPACK_SLOTS); i++) {
    const s = raw[i];
    if (!s || typeof s.id !== 'string' || !ITEMS[s.id]) continue;
    const count = Math.floor(Number(s.count) || 0);
    if (count > 0) out[i] = { id: s.id, count: Math.min(ITEMS[s.id].stack || 1, count) };
  }
  return out;
}

function backpackStackCount(rec) { return rec && Array.isArray(rec.items) ? rec.items.filter(Boolean).length : 0; }

function upsertBackpack(raw) {
  if (!raw || !raw.uid) return null;
  let rec = backpacks.find((b) => b.uid === raw.uid);
  const items = normalizeBackpackItems(raw.items);
  if (!rec) {
    rec = {
      uid: String(raw.uid), ownerId: String(raw.owner || raw.ownerId || ''), ownerName: String(raw.ownerName || 'Wanderer'),
      x: Number(raw.x) || 0, y: Number(raw.y) || 0, z: Number(raw.z) || 0, yaw: Number(raw.yaw) || 0,
      items, createdAt: Number(raw.createdAt) || Date.now(), expiresAt: Number(raw.expiresAt) || (Date.now() + BACKPACK_LIFETIME_MS),
    };
    rec.model = makeBackpackMesh();
    rec.model.userData.backpack = rec;
    rec.model.position.set(rec.x, Math.max(rec.y, groundAt(rec.x, rec.z)), rec.z);
    rec.model.rotation.y = rec.yaw;
    scene.add(rec.model);
    backpacks.push(rec);
  } else {
    rec.ownerName = String(raw.ownerName || rec.ownerName); rec.items = items;
    rec.x = Number(raw.x) || rec.x; rec.y = Number(raw.y) || rec.y; rec.z = Number(raw.z) || rec.z;
    rec.yaw = Number(raw.yaw) || rec.yaw;
    rec.expiresAt = Number(raw.expiresAt) || rec.expiresAt;
    rec.model.position.set(rec.x, Math.max(rec.y, groundAt(rec.x, rec.z)), rec.z);
    rec.model.rotation.y = rec.yaw;
  }
  if (backpackOpenRec === rec) renderBackpackUI();
  return rec;
}

function removeBackpack(uid) {
  const i = backpacks.findIndex((b) => b.uid === uid);
  if (i < 0) return false;
  const rec = backpacks[i];
  if (backpackOpenRec === rec) closeBackpack(true);
  if (rec.model && rec.model.parent) rec.model.parent.remove(rec.model);
  if (targetBackpack === rec) targetBackpack = null;
  backpacks.splice(i, 1);
  return true;
}

function clearBackpacks() {
  if (backpackOpen) closeBackpack(false);
  for (const rec of backpacks) if (rec.model && rec.model.parent) rec.model.parent.remove(rec.model);
  backpacks.length = 0; targetBackpack = null;
}

function buildBackpackSlots() {
  if (!backpackGridEl) return;
  for (let i = 0; i < BACKPACK_SLOTS; i++) {
    const el = document.createElement('div');
    el.className = 'backpack-slot'; el.dataset.backpackSlot = String(i);
    el.setAttribute('aria-label', 'Backpack slot ' + (i + 1));
    const count = document.createElement('span'); count.className = 'bp-count'; el.appendChild(count);
    el.addEventListener('mousedown', (e) => {
      if ((e.button !== 0 && e.button !== 1) || !backpackOpen || !backpackOpenRec) return;
      e.preventDefault();
      const rec = backpackOpenRec;
      const stack = rec.items[i];
      if (!stack || stack.count <= 0) return;
      if (e.button === 0 && e.shiftKey) { autoTransferBackpackStackToInventory(rec, i); return; }
      beginStackDrag({ backpack: rec, slot: i }, el, e, e.button === 1);
    });
    backpackGridEl.appendChild(el); backpackSlotEls.push(el);
  }
}
buildBackpackSlots();

function renderBackpackUI() {
  if (!backpackOpen || !backpackOpenRec) return;
  const rec = backpackOpenRec;
  if (!backpacks.includes(rec)) { closeBackpack(false); return; }
  const stacks = backpackStackCount(rec);
  if (backpackOwnerEl) backpackOwnerEl.textContent = (rec.ownerName || 'Wanderer') + ' · ' + stacks + ' stack' + (stacks === 1 ? '' : 's');
  if (backpackTakeAllBtn) backpackTakeAllBtn.disabled = stacks === 0;
  for (let i = 0; i < backpackSlotEls.length; i++) {
    const el = backpackSlotEls[i], item = rec.items[i];
    el.style.backgroundImage = item ? 'url("' + ITEMS[item.id].iconUrl + '")' : '';
    const cnt = el.querySelector('.bp-count'); if (cnt) cnt.textContent = item && item.count > 1 ? 'x' + item.count : '';
    el.title = item ? ITEMS[item.id].name + ' ×' + item.count : '';
  }
  if (backpackOpenRec === rec) renderSlots();
}

function publishBackpackItems(rec) {
  if (!rec) return;
  if (MP && MP.online) MP.publishBackpackSet(rec.uid, rec.items);
  else if (!rec.items.some(Boolean)) removeBackpack(rec.uid);
}

function backpackUnderCrosshair(maxDist = BACKPACK_REACH) {
  if (!backpacks.length) return null;
  camera.updateMatrixWorld(true);
  _deployRay.setFromCamera(_deployCenter, camera);
  let best = null, bestDist = maxDist;
  for (const rec of backpacks) {
    rec.model.updateMatrixWorld(true);
    const hits = _deployRay.intersectObject(rec.model, true);
    for (const h of hits) if (h.distance < bestDist) { bestDist = h.distance; best = rec; }
  }
  return best;
}

function openBackpack(rec) {
  if (!rec || !backpacks.includes(rec) || backpackOpen) return false;
  if (playerDead || furnaceOpen || chestOpen || optionsOpen || invOpen || craftOpen || BUILD.mode === 'build' || BUILD.radialOpen) return false;
  setSoftLock(false);
  backpackOpen = true; backpackOpenRec = rec;
  document.body.classList.add('backpack-open');
  backpackEl.classList.add('open'); backpackEl.setAttribute('aria-hidden', 'false');
  upperEl.classList.add('open'); titleEl.classList.add('open');
  for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space']) keys[k] = false;
  primaryHeld = false;
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  locked = false;
  syncOverlay(); renderBackpackUI();
  return true;
}

function closeBackpack(relock = true) {
  if (!backpackOpen) return;
  backpackOpen = false; backpackOpenRec = null;
  document.body.classList.remove('backpack-open');
  backpackEl.classList.remove('open'); backpackEl.setAttribute('aria-hidden', 'true');
  if (!invOpen) { upperEl.classList.remove('open'); titleEl.classList.remove('open'); }
  if (drag) { endDragVisuals(); drag = null; }
  if (relock) requestLock();
  syncOverlay();
}

function withdrawBackpackToInventory(rec, bpIndex, invIndex, dragSrc) {
  if (!rec || !backpacks.includes(rec) || !Number.isInteger(bpIndex) || bpIndex < 0 || bpIndex >= BACKPACK_SLOTS) return false;
  if (!Number.isInteger(invIndex) || invIndex < 0 || invIndex >= inv.length) return false;
  // For a middle-click split only the carried half moves; the backpack slot
  // keeps its floor(n/2) remainder and the drag-end restore returns overflow.
  const carried = dragSrc && dragSrc.split && dragSrc.carried ? dragSrc.carried : null;
  const stack = carried || rec.items[bpIndex]; if (!stack || stack.count <= 0) return false;
  const dst = inv[invIndex], max = stackMaxFor(stack.id);
  if (dst && dst.id !== stack.id) return false;
  const room = dst ? Math.max(0, max - dst.count) : max;
  const take = Math.min(stack.count, room);
  if (take <= 0) return false;
  if (dst) dst.count += take; else inv[invIndex] = { id: stack.id, count: take };
  stack.count -= take;
  if (!carried && stack.count <= 0) rec.items[bpIndex] = null;
  syncHeldAfterTransfer(invIndex);
  renderSlots(); renderBackpackUI();
  publishBackpackItems(rec);
  return true;
}

function depositInventorySlotToBackpack(srcSlot, rec, bpIndex, carried) {
  if (!rec || !backpacks.includes(rec) || !Number.isInteger(bpIndex) || bpIndex < 0 || bpIndex >= BACKPACK_SLOTS) return false;
  const item = carried || inv[srcSlot]; if (!item || item.count <= 0) return false;
  const dst = rec.items[bpIndex], max = stackMaxFor(item.id);
  if (dst && dst.id !== item.id) return false;
  const room = dst ? Math.max(0, max - dst.count) : max;
  const move = Math.min(item.count, room);
  if (move <= 0) return false;
  if (dst) dst.count += move; else rec.items[bpIndex] = { id: item.id, count: move };
  item.count -= move;
  if (!carried) {
    if (item.count <= 0) inv[srcSlot] = null;
    syncHeldAfterTransfer(srcSlot);
  }
  renderSlots(); renderBackpackUI();
  publishBackpackItems(rec);
  return true;
}

// Shift-click while a loot backpack is open: inventory stack -> matching
// backpack stacks first, then empty slots; any remainder stays in the hand.
function autoTransferInventoryToBackpack(srcSlot) {
  const rec = backpackOpenRec, item = inv[srcSlot];
  if (!rec || !backpacks.includes(rec) || !item || item.count <= 0 || !backpackOpen) return 0;
  const before = item.count;
  const left = addStackToSlotList(rec.items, item.id, before);
  const moved = before - left;
  if (moved <= 0) return 0;
  item.count -= moved;
  if (item.count <= 0) inv[srcSlot] = null;
  syncHeldAfterTransfer(srcSlot);
  renderSlots(); renderBackpackUI();
  publishBackpackItems(rec);
  return moved;
}
// Shift-click a backpack stack: move as much as fits straight into the
// inventory (matching stacks first, then hotbar-first empty slots via addItem).
function autoTransferBackpackStackToInventory(rec, index) {
  if (!rec || !backpacks.includes(rec) || !backpackOpen || backpackOpenRec !== rec) return 0;
  if (!Number.isInteger(index) || index < 0 || index >= rec.items.length) return 0;
  const stack = rec.items[index];
  if (!stack || stack.count <= 0) return 0;
  const move = Math.min(stack.count, inventoryRoomFor(stack.id));
  if (move <= 0) return 0;
  addItemAndSyncHeld(stack.id, move);
  stack.count -= move;
  if (stack.count <= 0) rec.items[index] = null;
  renderSlots(); renderBackpackUI();
  publishBackpackItems(rec);
  return move;
}

function takeAllBackpackItems(rec = backpackOpenRec) {
  if (!rec || !backpacks.includes(rec)) return 0;
  let total = 0;
  for (let i = 0; i < rec.items.length; i++) {
    const stack = rec.items[i]; if (!stack || stack.count <= 0) continue;
    let room = inventoryFreeFor(stack.id);
    const take = Math.min(stack.count, room);
    if (take <= 0) continue;
    addItem(stack.id, take);
    stack.count -= take; total += take;
    if (stack.count <= 0) rec.items[i] = null;
  }
  if (total > 0) { renderSlots(); renderBackpackUI(); publishBackpackItems(rec); }
  return total;
}

if (backpackTakeAllBtn) backpackTakeAllBtn.addEventListener('click', () => takeAllBackpackItems());

const backpackAPI = {
  get all() { return backpacks; },
  get open() { return backpackOpen; },
  get openId() { return backpackOpenRec ? backpackOpenRec.uid : null; },
  get config() { return { slots: BACKPACK_SLOTS, lifetimeMs: BACKPACK_LIFETIME_MS, reach: BACKPACK_REACH }; },
  openBag: openBackpack, close: closeBackpack, underCrosshair: backpackUnderCrosshair,
  takeAll: takeAllBackpackItems, withdraw: withdrawBackpackToInventory, deposit: depositInventorySlotToBackpack,
};
const corpseAPI = {
  get active() { return corpseLimbs; },
  get stats() { return { ...CORPSE_STATS, active: corpseLimbs.length, lastParts: CORPSE_STATS.lastParts.slice() }; },
  get duration() { return CORPSE_DURATION; },
};

function tryPlaceDeployable() {
  const id = heldDeployableId();
  if (!id) return false;
  updateDeploy(0); // make sure the preview is this frame's snapped candidate
  const cand = DEPLOY.preview;
  if (!cand || cand.type !== id || !cand.valid) return false;
  let rec = null;
  if (isDoorType(id)) rec = placeDoor(cand);
  else if (id === 'ladder') rec = placeLadder(cand);
  else if (id === 'furnace') rec = placeFurnace(cand);
  else if (id === 'chest' || id === 'small_chest') rec = placeChest(cand);
  else if (id === 'sleeping_bag') rec = placeSleepingBag(cand);
  else if (id === 'tool_cupboard') rec = placeToolCupboard(cand);
  else if (id === 'code_lock') rec = placeCodeLock(cand);
  if (!rec) return false;
  const slot = HOTBAR_START + selected;
  const it = inv[slot];
  if (!it || it.id !== id) return false;
  it.count--;
  if (it.count <= 0) {
    inv[slot] = null;
    renderSlots();
    equipViewmodel(null);
  } else {
    renderSlots();
  }
  updateDeploy(0);
  return true;
}

function updateDeploy(dt) {
  // Existing deployables keep animating even while the preview is hidden.
  for (const rec of DEPLOY.placed) {
    if (isDoorType(rec.type)) updateDoor(rec, dt);
    else if ((rec.type === 'chest' || rec.type === 'small_chest') && rec.lidPivot) {
      // The locally opened chest lifts its lid while its storage UI is up.
      const want = chestOpen && chestOpenRec === rec ? 1 : 0;
      const k = dt > 0 ? 1 - Math.exp(-dt * 12) : 0;
      rec.lidOpen = (rec.lidOpen || 0) + (want - (rec.lidOpen || 0)) * k;
      if (Math.abs(want - rec.lidOpen) < 0.002) rec.lidOpen = want;
      rec.lidPivot.rotation.x = -CHEST_LID_OPEN_ANGLE * rec.lidOpen;
    }
  }
  // Furnace clocks advance in real play time; dt=0 only refreshes visuals.
  tickFurnaces(dt);
  const id = heldDeployableId();
  if (!id) {
    DEPLOY.preview = null;
    if (DEPLOY.ghost) DEPLOY.ghost.visible = false;
    return;
  }
  camera.updateMatrixWorld(true);
  _deployRay.setFromCamera(_deployCenter, camera);
  const cand = deployCandidateFor(id, _deployRay.ray);
  DEPLOY.preview = cand;
  if (!cand) {
    if (DEPLOY.ghost) DEPLOY.ghost.visible = false;
    return;
  }
  const ghost = ensureDeployGhost(cand.type);
  ghost.visible = true;
  if (cand.type === 'code_lock') {
    // Ghost hardware sits on the aimed door's hinge pivot, on whichever face
    // the placement ray actually hit.
    const door = DEPLOY.placed.find((q) => isDoorType(q.type) && q.id === cand.doorId);
    if (door) {
      door.group.updateMatrixWorld(true); door.pivot.updateMatrixWorld(true);
      const side = cand.side === -1 ? -1 : 1;
      const wp = new THREE.Vector3(CODE_LOCK_MOUNT_X, CODE_LOCK_MOUNT_Y, side * (DOOR_PANEL_T / 2 + CODE_LOCK_T / 2 + 0.003));
      wp.applyMatrix4(door.pivot.matrixWorld);
      const wq = door.pivot.getWorldQuaternion(new THREE.Quaternion());
      wq.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), side === -1 ? Math.PI : 0));
      ghost.position.copy(wp); ghost.quaternion.copy(wq);
    } else ghost.visible = false;
  } else {
    ghost.position.set(cand.x, cand.base, cand.z);
    ghost.rotation.set(0, cand.yaw, 0);
    if (ghost.userData.hinge) ghost.userData.hinge.rotation.y = 0;
  }
  // Identical colors to the building pieces' ghost: green valid, red blocked.
  buildGhostMat.color.setHex(cand.valid ? 0x3dff88 : 0xff4455);
}

const deployAPI = {
  get placed() { return DEPLOY.placed; },
  get preview() { return DEPLOY.preview; },
  get ghost() { return DEPLOY.ghost; },
  get ghostKind() { return DEPLOY.ghostKind; },
  get ghostVisible() { return !!(DEPLOY.ghost && DEPLOY.ghost.visible); },
  get doorDuration() { return DOOR_ANIM_TIME; },
  get doorOpenAngle() { return DOOR_OPEN_ANGLE; },
  get reach() { return DOOR_REACH; },
  get ladderConfig() {
    return { width: LADDER_W, height: LADDER_H, standoff: LADDER_STANDOFF, bottomGap: LADDER_BOTTOM_GAP,
      zoneHalfWidth: LADDER_ZONE_HALF_WIDTH, zoneDepth: LADDER_ZONE_DEPTH, zoneBelow: LADDER_ZONE_BELOW,
      moveSpeed: LADDER_MOVE_SPEED, viscosity: LADDER_VISCOSITY, jumpSpeed: LADDER_JUMP_SPEED };
  },
  get ladderActive() {
    const z = ladderZoneAt(pos.x, pos.y, pos.z);
    return z ? { id: z.rec.id, u: z.u, depth: z.depth, along: z.along } : null;
  },
  get ladderLaunch() { return ladderLaunch; },
  get ladderJumpAge() { return ladderJumpTicks; },
  held: heldDeployableId,
  place: tryPlaceDeployable,
  interact: tryToggleDoor,
  toggleDoor: (id) => {
    const d = DEPLOY.placed.find((q) => q.id === id);
    if (!d || !isDoorType(d.type)) return false;
    toggleDoor(d);
    return true;
  },
  // ---- clay furnace API ----
  get furnaces() { return FURNACES; },
  get furnaceConfig() {
    return {
      width: FURNACE_WIDTH, height: FURNACE_HEIGHT, grid: FURNACE_GRID, colliderRadius: FURNACE_COLLIDER_RADIUS,
      burnSecondsForFullStack: FURNACE_BURN_SECONDS, woodCapacity: FURNACE_WOOD_CAPACITY,
      woodPerSecond: FURNACE_WOOD_PER_SECOND, charcoalFromFullStack: FURNACE_CHARCOAL_FROM_FULL,
      charcoalPerWood: FURNACE_CHARCOAL_PER_WOOD, inputSlots: 2, outputSlots: 3,
      oreKinds: FURNACE_ORE_KINDS.slice(), outputKinds: FURNACE_OUTPUT_KINDS.slice(),
      recipes: Object.fromEntries(Object.entries(FURNACE_RECIPES).map(([k, r]) => [k, { ...r }])),
      smeltSecondsPerItem: { ...FURNACE_SMELT_TIME },
      freePlacement: true, rotationStep: Math.PI / 2, shape: 'circle',
    };
  },
  // ---- free furniture placement + chest storage API ----
  get chestConfig() {
    return {
      rotationStep: Math.PI / 2, reach: CHEST_REACH, openLidAngle: CHEST_LID_OPEN_ANGLE,
      chests: Object.fromEntries(Object.entries(CHEST_SPECS).map(([k, c]) => [k, { ...c, slots: c.cols * c.rows }])),
    };
  },
  get chests() { return DEPLOY.placed.filter((q) => q.type === 'chest' || q.type === 'small_chest'); },
  get sleepingBags() { return DEPLOY.placed.filter((q) => q.type === 'sleeping_bag'); },
  get toolCupboards() { return DEPLOY.placed.filter((q) => q.type === 'tool_cupboard'); },
  get bagConfig() {
    return { width: SLEEPING_BAG_SPEC.width, depth: SLEEPING_BAG_SPEC.depth, height: SLEEPING_BAG_SPEC.height,
      reach: DEPLOY_E_REACH, holdTime: DEPLOY_HOLD_TIME, nameMax: SLEEPING_BAG_NAME_MAX,
      defaultName: SLEEPING_BAG_DEFAULT_NAME, rotationStep: Math.PI / 2, shape: 'box' };
  },
  get cupboardConfig() {
    return { width: TOOL_CUPBOARD_SPEC.width, depth: TOOL_CUPBOARD_SPEC.depth, height: TOOL_CUPBOARD_SPEC.height,
      reach: DEPLOY_E_REACH, holdTime: DEPLOY_HOLD_TIME, protectionRadius: TOOL_CUPBOARD_RADIUS,
      minSeparation: TOOL_CUPBOARD_MIN_SEPARATION, rotationStep: Math.PI / 2, shape: 'box' };
  },
  get openChestId() { return chestOpenRec ? chestOpenRec.id : null; },
  get chestOpen() { return chestOpen; },
  get rotationQuarter() { return DEPLOY.rotationQuarter; },
  get placementConfig() { return { free: true, rotationStep: Math.PI / 2, rotationQuarter: DEPLOY.rotationQuarter, shapeFurnace: 'circle', shapeChests: 'box' }; },
  rotate: rotateHeldDeployable,
  rotateHeld: rotateHeldDeployable,
  furnitureSpec: (kind) => furnitureSpecFor(kind),
  validatePlacement: (kind, x, z, yaw, supportId) => {
    const spec = furnitureSpecFor(kind);
    if (!spec) return { valid: false, reason: 'unknown furniture' };
    const rYaw = Number(yaw) || 0;
    const host = BUILD.pieces.find((p) => p.id === supportId);
    const onSlab = !!(host && host.d && host.d.poly && (IS_FOUND(host.type) || IS_FLOOR(host.type)));
    if (!onSlab) {
      if (kind !== 'sleeping_bag') return { valid: false, reason: 'no support' };
      // Ground bags validate at an explicit point with the same terrain,
      // clearance and Tool Cupboard rules as the aim-ray ground candidate.
      const cand = sleepingBagGroundCandidateAt(Number(x) || 0, Number(z) || 0, rYaw, 0);
      applyDeployCandidateGate(cand, kind);
      return { valid: cand.valid, reason: cand.reason, x: cand.x, z: cand.z, base: cand.base, yaw: cand.yaw,
        supportId: null, hostId: null, supportType: 'ground', footprint: cand.footprint };
    }
    const base = host.maxY;
    const footprint = spec.shape === 'box' ? orientedFootprint(x, z, rYaw, spec.width, spec.depth) : null;
    let reason = furnitureSupportReason(spec, x, z, footprint, host.d.poly);
    if (!reason) reason = furnitureColliderClipReason(spec, x, z, base, rYaw, footprint);
    if (!reason) reason = bagFootprintClipReason(spec, x, z, base, rYaw, footprint, null);
    if (!reason) reason = furniturePlayerClipReason(spec, x, z, base, rYaw, footprint);
    // Tool Cupboard rules override a geometrically clear candidate exactly as
    // applyDeployCandidateGate does for the live placement ghost.
    if (kind === 'tool_cupboard' && cupboardSpacingConflict(x, z)) reason = 'too close to another Tool Cupboard';
    else { const gate = coverCupboardReason(x, z); if (gate) reason = gate; }
    return { valid: !reason, reason: reason || null, x, z, base, yaw: rYaw, supportId: host.id };
  },
  chestUnderCrosshair,
  openChest, closeChest,
  tryOpenChest: () => { const rec = chestUnderCrosshair(); return rec ? openChest(rec) : false; },
  chestDeposit: (srcSlot, chestIndex) => depositInventorySlotToChest(srcSlot, chestIndex),
  chestWithdraw: (chestSlot, invIndex) => withdrawChestStack({ chest: chestOpenRec, slot: chestSlot }, invIndex),
  chestMove: (from, to) => moveChestStack(chestOpenRec, from, to),
  chestItems: (recOrId) => {
    const rec = typeof recOrId === 'object' ? recOrId : DEPLOY.placed.find((q) => q.id === recOrId);
    return rec && rec.items ? rec.items.map((s) => s ? { id: s.id, count: s.count } : null) : null;
  },
  get openFurnaceId() { return furnaceOpenRec ? furnaceOpenRec.id : null; },
  get open() { return furnaceOpen; },
  get radialOpen() { return furnaceRadialOpen; },
  get radialHi() { return furnaceRadialHi; },
  get radialConfig() { return { holdTime: FURNACE_HOLD_TIME, options: 2 }; },
  get heldGesture() { return furnaceHold ? { furnaceId: furnaceHold.rec.id, t: furnaceHold.t, active: furnaceHold.active } : null; },
  furnace: (id) => FURNACES.find((f) => f.id === id) || furnaceOpenRec || FURNACES[0] || null,
  openFurnace, closeFurnace, tryOpenFurnace,
  openFurnaceRadial, closeFurnaceRadial, pickUpFurnace, spawnDroppedStack,
  toggleFurnace: (recOrId, force) => {
    const rec = typeof recOrId === 'object' ? recOrId : FURNACES.find((f) => f.id === recOrId);
    return furnaceToggle(rec, force);
  },
  takeOutputs: (recOrId) => collectFurnaceOutputs(typeof recOrId === 'object' ? recOrId : FURNACES.find((f) => f.id === recOrId)),
  tickFurnace: (recOrId, seconds) => {
    const rec = typeof recOrId === 'object' ? recOrId : FURNACES.find((f) => f.id === recOrId);
    if (!rec) return null;
    simulateFurnace(rec, seconds); renderFurnaceUI();
    if (MP && !applyingRemote) MP.publishFurnace(rec);
    return rec;
  },
  tickFurnaces: (dt) => { tickFurnaces(dt); },
  deposit: (srcSlot, kind, index) => {
    const el = furnaceSlotEls.find((q) => q.dataset.furnaceSlot === kind && Number(q.dataset.index) === index);
    return el ? depositInventorySlotToFurnace(srcSlot, el) : false;
  },
  withdraw: (kind, index, invIndex) => withdrawFurnaceStack({ furnace: furnaceOpenRec, kind, index }, invIndex),
  furnaceUnderCrosshair,
  codeLock: codeLockAPI,
  update: (dt = 0) => updateDeploy(dt),
};

// == BUILD SYSTEM END ==
