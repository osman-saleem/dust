'use strict';
// Dust client stage: modular operator wardrobe, rigged local/remote avatars,
// third-person preview, held-item anchors and first-person item viewmodel
// animation. First-person renders the held item only — never hands or arms.
// Loaded after stages 01-17a and before 17-loop-multiplayer.js.

const OP_WEAR_SLOTS = ['shirt', 'jacket', 'trousers', 'boots', 'rig'];
const OP_WEAR_LABELS = { shirt: 'SHIRT', jacket: 'JACKET', trousers: 'TROUSERS', boots: 'BOOTS', rig: 'CHEST RIG' };
const OP_WEAR_ITEMS = {
  shirt: { id: 'field_shirt', name: 'Field Shirt', slot: 'shirt' },
  jacket: { id: 'field_jacket', name: 'Field Jacket', slot: 'jacket' },
  trousers: { id: 'cargo_trousers', name: 'Cargo Trousers', slot: 'trousers' },
  boots: { id: 'field_boots', name: 'Field Boots', slot: 'boots' },
  rig: { id: 'chest_rig', name: 'Chest Rig', slot: 'rig' },
};
const OP_WEAR_BY_ID = Object.fromEntries(Object.values(OP_WEAR_ITEMS).map((it) => [it.id, it]));
const OP_EQUIP_STATE = { shirt: null, jacket: null, trousers: null, boots: null, rig: null };
const OP_DRAW_DUR = { rifle: 0.42, uzi: 0.32, bow: 0.38, tool: 0.30, item: 0.28, unarmed: 0.24 };
// Human finger ranges for world-avatar per-finger curl deltas, in the order
// [thumb, index, middle, ring, pinky]. Fingers may open slightly past the clip
// pose and curl up to a full grip; the thumb has a much smaller extension and
// flexion range and gets a gentler extension distribution below.
const OP_FINGER_CURL_LIMITS = { min: [-10, -20, -20, -20, -20], max: [60, 90, 90, 90, 90] };
let OP_THIRD_PERSON = false;
let OP_LOCAL_AVATAR = null;
let OP_LOCAL_READY = false;
let OP_VIEWMODEL_HIDDEN_BY_PREVIEW = false;
let OP_LAST_EQUIP_KEY = '';
const OP_CHAR_EQUIP = { id: undefined, kind: 'unarmed', prevKind: 'unarmed', t: 1, dur: 0.3, active: false };
const OP_CHAR_SHOT = { key: '', kind: 'rifle', t: 1, dur: 0.18, active: false };
const OP_LAST_GROUND = { onGround: true };
// Keyframed pose/animation overrides (tuner + shipped JSON).
//   view:  { [itemId]: { [clipName]: [{ t, pose:{ viewOffset:{p,r}, parts } }] } }
//          viewOffset is added on top of the clip's own held-item animation.
//   world: { [itemId]: { [clipName]: [{ t, pose:{ world, parts } }] } }
let OP_ANIM = { view: {}, world: {} };
// Built-in view control keys the user explicitly removed. While a clip has
// entries here, opAnimResolve('view') emits absolute poses from the remaining
// effective keys instead of letting the stock procedural animation run.
let OP_DELETED_STOCK = { view: {}, world: {} };
// Per-item movable-part poses (model-local transforms, used as defaults and
// inside animation keyframes): { view:{[id]:{[partKey]:{p,r}}}, world:{...} }.
let OP_PARTS = { view: {}, world: {} };
// While frozen, pose-tuner.html can force an exact clip/time for scrubbing.
let OP_TUNER_ACTION = null;
let OP_TUNER_BLOCKY = null;

// Register the five wearable items in the shared catalog (stage 07 owns ITEMS).
for (const it of Object.values(OP_WEAR_ITEMS)) {
  if (!ITEMS[it.id]) {
    ITEMS[it.id] = { name: it.name, stack: 1, category: 'clothing', wearSlot: it.slot, iconUrl: 'icons/' + it.id + '.png' };
  }
}

// Inventory items that previously had no first-person model now get a held
// model built by the shared master builder below. Their local origin is the
// grip point, so the IK palm target for these is simply (0,0,0).
const OP_FP_CUSTOM = {
  door: { p: [0.27, -0.17, -0.62], r: [0.04, -0.42, 0.13] },
  ladder: { p: [0.26, -0.20, -0.62], r: [0.05, -0.32, 0.22] },
  code_lock: { p: [0.29, -0.15, -0.57], r: [0.04, -0.28, 0.04] },
  arrow: { p: [0.28, -0.12, -0.57], r: [-0.35, 0.24, -0.52] },
  rifle_bullets: { p: [0.29, -0.17, -0.57], r: [0.08, -0.30, 0.03] },
  '9mm_bullets': { p: [0.29, -0.17, -0.57], r: [0.08, -0.30, 0.03] },
  metal: { p: [0.29, -0.17, -0.57], r: [0.08, -0.32, 0.04] },
  high_quality_metal: { p: [0.29, -0.17, -0.57], r: [0.08, -0.32, 0.04] },
  sulfur: { p: [0.29, -0.16, -0.57], r: [0.08, -0.30, 0.04] },
  charcoal: { p: [0.29, -0.16, -0.57], r: [0.08, -0.30, 0.04] },
  gunpowder: { p: [0.29, -0.16, -0.57], r: [0.08, -0.30, 0.04] },
  cloth: { p: [0.295, -0.18, -0.58], r: [0.10, -0.30, -0.15] },
};
for (const [id, pose] of Object.entries(OP_FP_CUSTOM)) {
  if (typeof ITEM_VIEWMODEL_BUILDERS !== 'undefined') ITEM_VIEWMODEL_BUILDERS[id] = { kind: 'operator', scale: 1 };
  if (typeof ITEM_VIEWMODEL_POSES !== 'undefined') ITEM_VIEWMODEL_POSES[id] = { rest: pose };
  if (ITEMS[id]) ITEMS[id].viewmodel = { kind: 'operator', scale: 1 };
}

// ---------------------------------------------------------------------------
// Equipment state + paper-doll panel (left of the unchanged inventory grid)
// ---------------------------------------------------------------------------
function operatorEquipmentSnapshot() {
  const out = {};
  for (const slot of OP_WEAR_SLOTS) if (OP_EQUIP_STATE[slot]) out[slot] = OP_EQUIP_STATE[slot];
  return out;
}

function applyOperatorEquipment(raw, opts = {}) {
  const clean = (typeof sanitizeEquipment === 'function') ? sanitizeEquipment(raw) : {};
  for (const slot of OP_WEAR_SLOTS) {
    const id = clean[slot];
    OP_EQUIP_STATE[slot] = id && OP_WEAR_BY_ID[id] && OP_WEAR_BY_ID[id].slot === slot ? id : null;
  }
  if (typeof renderOperatorEquipmentUI === 'function') renderOperatorEquipmentUI();
  if (OP_LOCAL_AVATAR) OP_LOCAL_AVATAR.setEquipment(operatorEquipmentSnapshot());
  if (typeof syncOverlay === 'function') { try { syncOverlay(); } catch (e) { /* overlay may not be ready during boot */ } }
  return operatorEquipmentSnapshot();
}

function resetOperatorEquipment(sync = true) {
  for (const slot of OP_WEAR_SLOTS) OP_EQUIP_STATE[slot] = null;
  if (typeof renderOperatorEquipmentUI === 'function') renderOperatorEquipmentUI();
  if (OP_LOCAL_AVATAR) OP_LOCAL_AVATAR.setEquipment({});
  return operatorEquipmentSnapshot();
}

function opFindFreeInventorySlot(preferUpper = true) {
  const ranges = preferUpper ? [[0, HOTBAR_START - 1], [HOTBAR_START, inv.length - 1]] : [[HOTBAR_START, inv.length - 1], [0, HOTBAR_START - 1]];
  for (const [a, b] of ranges) for (let i = a; i <= b; i++) if (!inv[i]) return i;
  return -1;
}

function equipOperatorItemFromSlot(slotIndex) {
  const src = inv[slotIndex];
  const item = src && ITEMS[src.id];
  const def = item && OP_WEAR_BY_ID[src.id];
  if (!def) return false;
  const wearSlot = def.slot;
  const previousId = OP_EQUIP_STATE[wearSlot];
  // stack of one: the inventory slot becomes the displaced garment or empty
  inv[slotIndex] = previousId ? { id: previousId, count: 1 } : null;
  OP_EQUIP_STATE[wearSlot] = src.id;
  renderSlots();
  applyOperatorEquipment(OP_EQUIP_STATE);
  return true;
}

function unequipOperatorSlot(wearSlot) {
  if (!OP_WEAR_SLOTS.includes(wearSlot)) return false;
  const id = OP_EQUIP_STATE[wearSlot];
  if (!id) return false;
  const free = opFindFreeInventorySlot(true);
  if (free < 0) return false;
  inv[free] = { id, count: 1 };
  OP_EQUIP_STATE[wearSlot] = null;
  renderSlots();
  applyOperatorEquipment(OP_EQUIP_STATE);
  return true;
}

function renderOperatorEquipmentUI() {
  const root = document.getElementById('equip-slots');
  if (!root) return;
  root.replaceChildren();
  for (const slot of OP_WEAR_SLOTS) {
    const id = OP_EQUIP_STATE[slot];
    const el = document.createElement('div');
    el.className = 'equip-slot' + (id ? ' worn' : '');
    el.dataset.equipSlot = slot;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', OP_WEAR_LABELS[slot] + (id ? ': ' + ITEMS[id].name + ' equipped' : ' slot, empty'));
    el.title = id ? ITEMS[id].name + ' — click to remove' : OP_WEAR_LABELS[slot] + ' — drag clothing here';
    if (id && ITEMS[id].iconUrl) el.style.backgroundImage = 'url("' + ITEMS[id].iconUrl + '")';
    const tag = document.createElement('span'); tag.className = 'equip-tag'; tag.textContent = OP_WEAR_LABELS[slot]; el.appendChild(tag);
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      if (OP_EQUIP_STATE[slot]) unequipOperatorSlot(slot);
    });
    root.appendChild(el);
  }
}

function ensureOperatorEquipmentUI() {
  if (document.getElementById('equip-panel')) return;
  const panel = document.createElement('div');
  panel.id = 'equip-panel';
  panel.setAttribute('aria-label', 'Equipment');
  const title = document.createElement('div'); title.id = 'equip-title'; title.textContent = 'EQUIPMENT';
  const slots = document.createElement('div'); slots.id = 'equip-slots';
  const hint = document.createElement('div'); hint.id = 'equip-hint'; hint.textContent = 'Drag clothing into a slot · click to remove';
  panel.append(title, slots, hint);
  const anchor = document.getElementById('inv-title');
  if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(panel, anchor.nextSibling); else document.body.appendChild(panel);
  renderOperatorEquipmentUI();
  const style = document.createElement('style');
  style.id = 'equip-panel-style';
  style.textContent = `
    #equip-panel { position: fixed; right: calc(50% + 356px); bottom: 192px; z-index: 22; display: none; width: 214px;
      padding: 12px 14px 11px; background: rgba(18,22,22,.72); border: 1px solid rgba(255,255,255,.14); border-radius: 6px;
      box-shadow: 0 8px 26px rgba(0,0,0,.35); color: #eef0e8; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
    body.operator-equip-open #equip-panel { display: block; }
    #equip-title { font-size: 14px; font-weight: 700; letter-spacing: 1.6px; margin-bottom: 10px; color: rgba(255,255,255,.92); }
    #equip-slots { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; }
    .equip-slot { position: relative; height: 76px; border-radius: 4px; background-color: rgba(62,58,52,.68); border: 1px solid rgba(0,0,0,.45);
      background-size: 60px 60px; background-repeat: no-repeat; background-position: center 5px; cursor: pointer; user-select: none; }
    .equip-slot:hover { background-color: rgba(92,86,76,.82); border-color: rgba(255,255,255,.32); }
    .equip-slot.worn { background-color: rgba(66,86,88,.78); border-color: rgba(143,178,183,.55); }
    .equip-slot .equip-tag { position: absolute; left: 0; right: 0; bottom: 5px; text-align: center; font: 600 10px/1 ui-monospace, Consolas, monospace; letter-spacing: .5px; color: rgba(240,238,225,.82); text-shadow: 0 1px 2px rgba(0,0,0,.8); }
    #equip-slot { display:none; }
    #equip-hint { margin-top: 9px; font-size: 11px; line-height: 1.35; color: rgba(230,230,220,.6); }
    @media (max-width: 1280px) { #equip-panel { right: calc(50% + 325px); width: 188px; padding: 10px; } .equip-slot { height: 66px; background-size: 50px 50px; } }
  `;
  document.head.appendChild(style);
}
ensureOperatorEquipmentUI();

// ---------------------------------------------------------------------------
// Avatar wrapper helpers: third-person held props + animation state
// ---------------------------------------------------------------------------
const OP_PROP_DEFS = {
  rifle: { kind: 'gun', baseYaw: Math.PI / 2, gripNative: [-0.32, -0.40, 0.02], muzzle: [1.4577, 0.212, 0] },
  uzi: { kind: 'gun', baseYaw: -Math.PI / 2, gripNative: [0.20, -0.36, 0.0], muzzle: [-1.674, 0.0, 0.0] },
  axe: { kind: 'axe' }, pickaxe: { kind: 'pickaxe' }, bow: { kind: 'bow' },
};
const OP_PROP_CACHE = {};
// Tool-swing family: every tool in the shared DustRules table (metal axe /
// pickaxe, stone tier, the rock and the hammer) reuses the same swing_tool
// clip and stock keyframes. Membership is guarded by the animated table so a
// missing swing pose can never put a rig into an unresolvable action.
function opToolSwingId(id) {
  if (!id) return false;
  if (typeof SWING_CFG !== 'undefined' && SWING_CFG && SWING_CFG[id]) return true;
  return id === 'axe' || id === 'pickaxe' || id === 'hammer' || id === 'stone_axe' || id === 'stone_pickaxe' || id === 'rock';
}
function opToolAnimatedSwing(id) {
  return opToolSwingId(id) && typeof SWING_ANIM !== 'undefined' && !!SWING_ANIM[id];
}

function opBuildHeldPropLegacy(id) {
  if (OP_PROP_CACHE[id]) return OP_PROP_CACHE[id];
  const holder = new THREE.Group(); holder.name = 'held-prop-' + id;
  let mesh = null;
  if (id === 'rifle' || id === 'uzi') {
    mesh = gunModels.create(id);
    const def = OP_PROP_DEFS[id];
    mesh.scale.setScalar(0.25);
    mesh.rotation.y = def.baseYaw;
    const gp = new THREE.Vector3().fromArray(def.gripNative);
    gp.multiplyScalar(0.25).applyAxisAngle(new THREE.Vector3(0, 1, 0), def.baseYaw);
    mesh.position.copy(gp).multiplyScalar(-1);
    holder.add(mesh);
    holder.userData.muzzleLocal = new THREE.Vector3().fromArray(def.muzzle).multiplyScalar(0.25);
  } else if (id === 'axe') {
    mesh = buildAxeMesh(0.30); mesh.position.set(0.0, 0.08, 0.0); mesh.rotation.set(0, 0.2, -0.35); holder.add(mesh);
  } else if (id === 'pickaxe') {
    mesh = buildPickaxeMesh(0.30); mesh.position.set(0.0, 0.08, 0.0); mesh.rotation.set(0, 0.15, -0.30); holder.add(mesh);
  } else if (id === 'bow') {
    mesh = buildBowMesh(0.72); mesh.position.set(0.0, 0.03, 0.0); mesh.rotation.set(0, -0.25, 0.0); holder.add(mesh);
  } else if (id && !OP_WEAR_BY_ID[id]) {
    try {
      const g = buildItemMesh(id);
      if (g) {
        g.scale.multiplyScalar(0.72);
        g.position.set(0, 0.02, 0);
        holder.add(g); mesh = g;
      }
    } catch (e) { mesh = null; }
  }
  holder.visible = false;
  holder.userData.mesh = mesh;
  holder.userData.id = id;
  OP_PROP_CACHE[id] = holder;
  return holder;
}

function opEnsureAvatarProps(avatar) {
  if (avatar._opPropsReady) return;
  avatar._opPropsReady = true;
  avatar._opProps = {};
  avatar._heldId = '';
  avatar._opTool = '';
  avatar._opShot = { kind: 'rifle', t: 1, dur: 0.18, active: false };
  avatar.guns = {};
  avatar._tool = '';
  avatar.setTool = function setTool(tool) {
    const id = typeof tool === 'string' ? tool : '';
    avatar._tool = id;
    avatar.root.userData.tool = id || null;
    opSetAvatarHeld(avatar, id);
  };
  avatar.fireGun = function fireGun(weapon, event = {}) {
    const id = weapon === 'rifle' || weapon === 'uzi' ? weapon : null;
    if (!id) return false;
    if (avatar._tool !== id) avatar.setTool(id);
    avatar._opShot = { kind: id, t: 0, dur: id === 'rifle' ? 0.18 : 0.14, active: true };
    return true;
  };
  avatar.getHeldGunMuzzleWorld = function getHeldGunMuzzleWorld(target = new THREE.Vector3()) {
    const holder = avatar._opProps && avatar._opProps[avatar._tool];
    const mesh = holder && holder.userData.mesh;
    if (!holder || !mesh || !holder.visible) return null;
    holder.updateMatrixWorld(true);
    return holder.localToWorld(target.copy(holder.userData.muzzleLocal || new THREE.Vector3()));
  };
}

function opSetAvatarHeld(avatar, id) {
  opEnsureAvatarProps(avatar);
  const want = (id && !OP_WEAR_BY_ID[id]) ? id : '';
  if (avatar._heldId === want) return;
  if (avatar._heldId && avatar._opProps[avatar._heldId]) avatar._opProps[avatar._heldId].visible = false;
  avatar._heldId = want;
  if (!want) return;
  let holder = avatar._opProps[want];
  if (!holder) {
    const proto = opBuildHeldProp(want);
    if (!proto) { avatar._heldId = ''; return; }
    holder = opCloneHeldGroup(proto);
    avatar.root.add(holder);
    avatar._opProps[want] = holder;
    if (want === 'rifle' || want === 'uzi') avatar.guns[want] = holder.userData.mesh || holder;
  }
  holder.visible = true;
}

function opPalmLocal(avatar, side, target = new THREE.Vector3()) {
  const sf = side > 0 ? 'L' : 'R';
  const b = avatar.bones['hand' + sf];
  if (!b) return target.set(0, 0, 0);
  const v = new THREE.Vector3().setFromMatrixPosition(b.matrixWorld);
  const q = new THREE.Quaternion(); b.getWorldQuaternion(q);
  v.add(new THREE.Vector3(0, 0.072, 0).applyQuaternion(q));
  return avatar.root.worldToLocal(v);
}

function opUpdateHeldPropLegacy(avatar, state) {
  if (!avatar._heldId) return;
  const holder = avatar._opProps[avatar._heldId];
  if (!holder) return;
  const id = avatar._heldId;
  const kind = carryKindForItem(id);
  const left = id === 'bow';
  const p = opPalmLocal(avatar, left ? 1 : -1);
  holder.position.copy(p);
  const pitch = Math.max(-1.2, Math.min(1.2, Number(state.lookPitch) || 0));
  holder.rotation.order = 'YXZ';
  if (kind === 'rifle') {
    holder.position.x += 0.0; holder.position.y += 0.015; holder.position.z -= 0.03;
    holder.rotation.set(-pitch * 0.85 - 0.06, 0.10, 0.0);
  } else if (kind === 'uzi') {
    holder.position.y += 0.015; holder.position.z -= 0.02;
    holder.rotation.set(-pitch * 0.85 - 0.03, 0.05, 0.0);
  } else if (kind === 'tool') {
    holder.position.y += 0.01;
    let sw = 0.0, roll = -0.18;
    const a = state.action;
    if (a && a.name === 'swing_tool') {
      // 0..1 swing: wind-up above the right shoulder, diagonal strike, recover
      const t = a.t;
      if (t < 0.24) sw = -1.15 * (t / 0.24);
      else if (t < 0.56) sw = -1.15 + 2.6 * ((t - 0.24) / 0.32);
      else if (t < 0.78) sw = 1.45 - 0.75 * ((t - 0.56) / 0.22);
      else sw = 0.70 * (1 - (t - 0.78) / 0.22);
      roll = -0.18 - 0.30 * Math.sin(Math.PI * Math.min(1, t / 0.78));
    }
    holder.rotation.set(sw, 0.0, roll);
  } else if (kind === 'bow') {
    holder.position.z += 0.02; holder.position.y += 0.02;
    holder.rotation.set(0.0, -0.25, -0.25 + (pitch * -0.35));
  } else {
    holder.position.y += 0.02;
    holder.rotation.set(0.0, 0.1, 0.05);
  }
}

// ---------------------------------------------------------------------------
// v2 grips: shared hand orientation + calibrated master held models.
//
// Every viewmodel/root frame uses the same axes: +X right, +Y up, -Z forward.
// A hand is oriented by where its knuckles point (F = bone local Y) and where
// the back of the hand faces (B = bone local Z).  The palm faces -B.
// ---------------------------------------------------------------------------
const OP_HAND_ORIENT = {
  // Right hand around a forward/right pistol grip (Rifle, Uzi).
  pistolR: { F: [-0.25, 0.10, -0.96], B: [0.80, 0.45, 0.39] },
  // Left hand supinated under a rifle handguard: palm up, fingers wrap right.
  supportL: { F: [0.95, 0.12, -0.28], B: [0.02, -0.62, -0.78] },
  // Right hand wrapping a vertical axe/pickaxe haft.
  verticalR: { F: [-0.15, 0.25, -0.95], B: [0.92, 0.25, 0.30] },
  // Left hand wrapping the vertical bow grip.
  bowL: { F: [0.15, 0.25, -0.95], B: [-0.92, 0.25, 0.30] },
  // The viewmodel bow rests rolled across the lens; this variation brings the
  // knuckles around the near side of the leather grip so they stay readable.
  bowLfp: { F: [0.32, 0.20, 0.92], B: [-0.92, 0.30, -0.22] },
  // Right hand pinching the bow string, palm toward the bow.
  stringR: { F: [-0.55, 0.10, -0.83], B: [0.78, 0.32, 0.54] },
  // Right hand cradling one-handed carried items: palm up/left, thumb outside.
  cradleR: { F: [-0.35, 0.30, -0.89], B: [0.75, -0.55, 0.37] },
};
const OP_ORIENT_QUATS = {};
function opValidCustomOrient(c) {
  return !!(c && typeof c === 'object' && Array.isArray(c.F) && Array.isArray(c.B)
    && c.F.length === 3 && c.B.length === 3
    && c.F.every((n) => Number.isFinite(n)) && c.B.every((n) => Number.isFinite(n)));
}
function opQuatFromFB(Farr, Barr) {
  const F = new THREE.Vector3().fromArray(Farr).normalize();
  const B = new THREE.Vector3().fromArray(Barr).normalize();
  const X = F.clone().cross(B);
  if (X.lengthSq() < 1e-6) X.set(1, 0, 0);
  X.normalize();
  const Z = X.clone().cross(F).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, F, Z));
}
function opOrientLocalQuat(name, custom) {
  // Optional per-call custom F/B basis (world-avatar runtime support); it is
  // deliberately not cached so live edits would apply at once.
  if (name === 'custom' && opValidCustomOrient(custom)) return opQuatFromFB(custom.F, custom.B);
  if (OP_ORIENT_QUATS[name]) return OP_ORIENT_QUATS[name];
  const o = OP_HAND_ORIENT[name] || OP_HAND_ORIENT.cradleR;
  const q = opQuatFromFB(o.F, o.B);
  OP_ORIENT_QUATS[name] = q;
  return q;
}
function opHandAxes(name, frameQ, custom, rot) {
  const o = (name === 'custom' && opValidCustomOrient(custom)) ? custom : (OP_HAND_ORIENT[name] || OP_HAND_ORIENT.cradleR);
  const fLocal = new THREE.Vector3().fromArray(o.F).normalize();
  const bLocal = new THREE.Vector3().fromArray(o.B).normalize();
  let localQ = opOrientLocalQuat(name, custom);
  // Optional per-hand extra rotation (radians) for world avatars, applied in
  // the hand's own frame after the F-B basis: X is wrist flex/extend, Y twists
  // around the knuckles, Z tilts side to side.
  if (Array.isArray(rot) && rot.length === 3 && rot.every((n) => Number.isFinite(n))) {
    const off = new THREE.Quaternion().setFromEuler(new THREE.Euler(Number(rot[0]), Number(rot[1]), Number(rot[2]), 'XYZ'));
    fLocal.applyQuaternion(off);
    bLocal.applyQuaternion(off);
    localQ = localQ.clone().multiply(off);
  }
  return {
    f: fLocal.applyQuaternion(frameQ),
    b: bLocal.applyQuaternion(frameQ),
    q: frameQ.clone().multiply(localQ),
  };
}
function opSetHandWorldQuat(character, side, qWorld) {
  const b = character.bones['hand' + (side > 0 ? 'L' : 'R')];
  if (!b || !b.parent) return;
  const pQ = new THREE.Quaternion(); b.parent.getWorldQuaternion(pQ);
  b.quaternion.copy(pQ.invert().multiply(qWorld));
  b.updateMatrixWorld(true);
}
function opApplyFingerCurls(character, side, curls) {
  // Per-finger curl deltas in degrees: [thumb, index, middle, ring, pinky].
  // Positive values close the fingers (same armature-space convention as the
  // authored carry clips), negative values open them. Applied on top of the
  // current clip pose, so it works during every carry/action frame.
  if (!Array.isArray(curls) || curls.length < 5) return;
  const vals = curls.slice(0, 5).map((n, i) => Math.max(OP_FINGER_CURL_LIMITS.min[i], Math.min(OP_FINGER_CURL_LIMITS.max[i], Number.isFinite(n) ? n : 0)));
  if (vals.every((n) => Math.abs(n) < 1e-6)) return;
  const sf = side > 0 ? 'L' : 'R', sign = side > 0 ? 1 : -1;
  const addLocal = (name, d) => {
    const b = character.bones[name], rest = character.restQ.get(name);
    if (!b || !rest) return;
    b.quaternion.multiply(rest.clone().invert().multiply(d).multiply(rest));
  };
  const facs = [['index', 1.0], ['middle', 1.06], ['ring', 1.12], ['pinky', 1.20]];
  // Flexion distributes across MCP/PIP/DIP; opening (negative delta) mostly
  // happens at the knuckle, like a real hand, instead of hyperextending the
  // distal joints backwards.
  const flexJoints = [0.88, 1.12, 0.78], openJoints = [0.55, 0.18, 0.12];
  const axis = new THREE.Vector3(0, 1, 0);
  for (let fi = 0; fi < 4; fi++) {
    const deg = vals[fi + 1];
    if (!deg) continue;
    const [fn, fac] = facs[fi];
    const joints = deg >= 0 ? flexJoints : openJoints;
    for (let k = 0; k < 3; k++) addLocal(fn + '_0' + (k + 1) + sf, new THREE.Quaternion().setFromAxisAngle(axis, sign * THREE.MathUtils.degToRad(deg * fac * joints[k])));
  }
  if (vals[0]) {
    const X = new THREE.Vector3(1, 0, 0), Y = axis, Z = new THREE.Vector3(0, 0, 1);
    // Thumb flexion/opposition folds across the palm; opening is deliberately
    // small and concentrated at the base so it never bends backwards.
    const tf = vals[0] >= 0 ? [0.78, 1.04, 0.86] : [0.35, 0.25, 0.20];
    for (let k = 0; k < 3; k++) {
      const ang = THREE.MathUtils.degToRad(vals[0] * tf[k]);
      const d = new THREE.Quaternion().setFromAxisAngle(X, -sign * ang * 0.45)
        .multiply(new THREE.Quaternion().setFromAxisAngle(Y, sign * ang * 0.55))
        .multiply(new THREE.Quaternion().setFromAxisAngle(Z, -sign * ang * 0.25));
      addLocal('thumb_0' + (k + 1) + sf, d);
    }
  }
}

const OP_GUN_NATIVE = {
  rifle: { yaw: Math.PI / 2, right: [-0.41, -0.27, 0.0], left: [0.50, 0.015, 0.02] },
  uzi: { yaw: -Math.PI / 2, right: [-0.37, -0.44, 0.0], left: null },
};
const OP_HOLD_MASTER = {};

function opLooseMat(color, roughness = 0.82, metalness = 0.0, emissive = 0x000000) {
  const m = new THREE.MeshStandardMaterial({ color, roughness, metalness });
  if (emissive) { m.emissive = new THREE.Color(emissive); m.emissiveIntensity = 0.35; }
  if (typeof capFog === 'function') capFog(m);
  return m;
}
function opLooseMesh(parent, geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); parent.add(m); return m;
}
function opBuildLooseHeldModel(id) {
  // Single source of truth lives in stage 07 (buildLooseItemMesh) so the
  // operator hands, world drops and rendered inventory icons share one mesh.
  return typeof buildLooseItemMesh === 'function' ? buildLooseItemMesh(id, 1) : null;
}

function opBoundsOf(obj) {
  // Bounds in the parent coordinate system of obj (obj's own transform included).
  const box = new THREE.Box3().setFromObject(obj);
  return box;
}
function opGenericCradleGrip(id, box) {
  const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
  if (id === 'wood') return new THREE.Vector3(c.x + s.x * 0.22, c.y - s.y * 0.28, c.z + s.z * 0.16);
  if (id === 'build_plan') return new THREE.Vector3(c.x + s.x * 0.38, c.y - s.y * 0.32, c.z + s.z * 0.20);
  if (id === 'furnace') return new THREE.Vector3(c.x + s.x * 0.42, c.y - s.y * 0.32, c.z + s.z * 0.30);
  if (id === 'chest' || id === 'small_chest') return new THREE.Vector3(c.x + s.x * 0.36, c.y - s.y * 0.24, c.z + s.z * 0.34);
  if (id === 'door') return new THREE.Vector3(c.x + s.x * 0.28, c.y - s.y * 0.24, c.z + s.z * 0.30);
  if (id === 'ladder') return new THREE.Vector3(c.x + s.x * 0.24, c.y - s.y * 0.26, c.z + s.z * 0.30);
  if (id === 'code_lock') return new THREE.Vector3(c.x + s.x * 0.22, c.y - s.y * 0.26, c.z + s.z * 0.32);
  return new THREE.Vector3(c.x + s.x * 0.27, c.y - s.y * 0.35, c.z + s.z * 0.24);
}
function opBuildHeldMaster(id) {
  if (OP_HOLD_MASTER[id]) return OP_HOLD_MASTER[id];
  const holder = new THREE.Group(); holder.name = 'held-master-' + id;
  let raw = null, kind = 'item';
  const addRawAndGrip = (gripParent, runBoxGrip) => {
    holder.add(raw); holder.updateMatrixWorld(true);
    if (runBoxGrip) {
      const box = opBoundsOf(raw);
      gripParent = opGenericCradleGrip(id, box);
    }
    raw.position.sub(gripParent);
    holder.userData.mesh = raw;
  };
  if (id === 'rifle' || id === 'uzi') {
    const def = OP_GUN_NATIVE[id];
    raw = gunModels.create(id); raw.scale.setScalar(0.25); raw.rotation.y = def.yaw;
    holder.add(raw); holder.updateMatrixWorld(true);
    const grip = new THREE.Vector3().fromArray(def.right).multiplyScalar(0.25).applyAxisAngle(new THREE.Vector3(0, 1, 0), def.yaw);
    raw.position.sub(grip);
    holder.userData.mesh = raw; kind = 'gun';
    const fg = def.left ? new THREE.Vector3().fromArray(def.left).multiplyScalar(0.25).applyAxisAngle(new THREE.Vector3(0, 1, 0), def.yaw).sub(grip) : null;
    holder.userData.foregrip = fg;
    const info = gunModels.info(id);
    holder.userData.muzzleLocal = info.sockets.muzzle.clone().multiplyScalar(0.25).applyAxisAngle(new THREE.Vector3(0, 1, 0), def.yaw).sub(grip);
  } else if (id === 'axe' || id === 'pickaxe' || id === 'hammer') {
    const S = 0.34;
    raw = id === 'axe' ? buildAxeMesh(S) : id === 'pickaxe' ? buildPickaxeMesh(S) : buildHammerMesh(S);
    const gripParent = id === 'axe'
      ? new THREE.Vector3(0.330 * S * 0.858, -1.30 * S * 1.037, 0)
      : id === 'pickaxe' ? new THREE.Vector3(0, -1.62 * S, 0)
      // Hammer haft/padded grip: hold the leather grip (raw y -1.68 * S) centred.
      : new THREE.Vector3(0, -1.55 * S, 0);
    holder.add(raw); holder.updateMatrixWorld(true); raw.position.sub(gripParent); holder.userData.mesh = raw; kind = 'tool';
    holder.userData.gripLocal = gripParent.clone();
  } else if (id === 'stone_axe' || id === 'stone_pickaxe' || id === 'rock' || id === 'torch') {
    // Starter/stone-tier tools use the same "head at origin, haft down" frame
    // as the metal tools; grip offsets mirror the matching metal branch so the
    // operator rig can show them in the third-person preview and pose editor.
    const S = 0.34;
    if (id === 'stone_axe') raw = typeof buildAxeMesh === 'function' ? buildAxeMesh(S, 'stone') : null;
    else if (id === 'stone_pickaxe') raw = typeof buildPickaxeMesh === 'function' ? buildPickaxeMesh(S, 'stone') : null;
    else if (id === 'rock') raw = typeof buildRockToolMesh === 'function' ? buildRockToolMesh(S) : null;
    else raw = typeof buildTorchMesh === 'function' ? buildTorchMesh(S) : null;
    if (raw) {
      holder.add(raw); holder.updateMatrixWorld(true);
      const gripParent = id === 'stone_axe'
        ? new THREE.Vector3(0.330 * S * 0.858, -1.30 * S * 1.037, 0)
        : id === 'stone_pickaxe' ? new THREE.Vector3(0, -1.62 * S, 0)
        // The rock is a bare cobble centred on its origin: grip its lower third.
        : id === 'rock' ? new THREE.Vector3(0, -0.35 * S, 0)
        : new THREE.Vector3(0, -1.40 * S, 0);
      raw.position.sub(gripParent);
      holder.userData.mesh = raw; kind = 'tool';
      holder.userData.gripLocal = gripParent.clone();
    }
  } else if (id === 'bow') {
    const S = 0.72; raw = buildBowMesh(S);
    // The builder's belly/grip centre is at x = BOW_BELLY_X * S, not the group origin.
    raw.position.x = 0.165 * S;
    holder.add(raw); holder.updateMatrixWorld(true); holder.userData.mesh = raw; kind = 'bow';
    const bow = raw.userData.bow;
    holder.userData.bowS = bow.S; holder.userData.bowNockRest = bow.nockRest.clone(); holder.userData.bowNockDrawn = bow.nockDrawn.clone();
  } else if (id === 'wood') {
    raw = buildWoodBundleMesh(0.62); addRawAndGrip(null, true);
  } else if (id === 'build_plan') {
    raw = buildBlueprintMesh(0.92); addRawAndGrip(null, true);
  } else if (id === 'stone' || id === 'metal_ore' || id === 'high_quality_metal_ore' || id === 'sulfur_ore') {
    raw = buildResourceItemMesh(id, 0.19); addRawAndGrip(null, true);
  } else if (id === 'furnace') {
    raw = buildFurnaceModel({ scale: 0.24, withLight: false }).root; addRawAndGrip(null, true);
  } else if (id === 'chest' || id === 'small_chest') {
    raw = buildChestModel(id, { ghost: false }).root; raw.scale.setScalar(id === 'small_chest' ? 0.25 : 0.22); addRawAndGrip(null, true);
  } else if (id === 'arrow') {
    raw = buildArrowMesh(0.70); raw.position.set(0, 0, -0.23); // pinch around the shaft just ahead of the fletching
    holder.add(raw); holder.updateMatrixWorld(true); holder.userData.mesh = raw; kind = 'arrow';
  } else if (id === 'door' || id === 'metal_door' || id === 'armored_door' || id === 'ladder') {
    raw = buildDroppedDeployable(id); raw.scale.multiplyScalar(id === 'ladder' ? 0.26 : 0.30); addRawAndGrip(null, true);
  } else if (id === 'sleeping_bag' && typeof buildSleepingBagModel === 'function') {
    // Deployables held like the chest/furnace: the real placed model at a
    // compact hand-carried scale, gripped at its lower centre.
    raw = buildSleepingBagModel({ ghost: false }).root; raw.scale.setScalar(0.24); addRawAndGrip(null, true);
  } else if (id === 'tool_cupboard' && typeof buildToolCupboardModel === 'function') {
    raw = buildToolCupboardModel({ ghost: false }).root; raw.scale.setScalar(0.18); addRawAndGrip(null, true);
  } else if (id === 'code_lock') {
    raw = buildCodeLockModel({ ghost: false }).root; raw.scale.multiplyScalar(0.20); addRawAndGrip(null, true);
  } else if (id === 'bandage' && typeof buildBandageMesh === 'function') {
    raw = buildBandageMesh(0.78); addRawAndGrip(null, true);
  } else if (id === 'c4' && typeof buildC4Mesh === 'function') {
    raw = buildC4Mesh(0.55); addRawAndGrip(null, true);
  } else if (id === 'berries' && typeof buildBerriesMesh === 'function') {
    raw = buildBerriesMesh(0.52); addRawAndGrip(null, true);
  } else {
    raw = opBuildLooseHeldModel(id);
    if (raw) addRawAndGrip(null, true);
  }
  if (!raw) return null;
  holder.userData.id = id; holder.userData.kind = kind;
  holder.visible = false;
  OP_HOLD_MASTER[id] = holder;
  return holder;
}

function opCloneHeldGroup(proto) {
  const holder = proto.clone(true);
  holder.userData = { ...proto.userData };
  const raw = holder.children[0] || null;
  holder.userData.mesh = raw;
  if (raw && proto.userData.bowS) {
    // Object3D.clone serialises userData; rebuild the live bow mesh references
    // so string updates and the nock target act on the cloned bow, not the template.
    const pick = (n) => raw.getObjectByName(n);
    raw.userData.bow = {
      S: proto.userData.bowS, stringUpper: pick('bow-string-upper'), stringLower: pick('bow-string-lower'),
      tipUpper: pick('bow-tip-upper'), tipLower: pick('bow-tip-lower'),
      nockRest: proto.userData.bowNockRest.clone(), nockDrawn: proto.userData.bowNockDrawn.clone(), nockLocal: proto.userData.bowNockRest.clone(),
    };
  }
  return holder;
}

function opBuildHeldProp(id) { return opBuildHeldMaster(id); }

const OP_WORLD_CFG = {
  rifle: { anchor: 'r', off: [-0.015, 0.018, -0.028], orient: [0.035, 0.20, -0.015], pitchK: 0.82, rOrient: 'pistolR', lOrient: 'supportL', leftMode: 'foregrip', hintR: [0.86, -0.48, 0.16], hintL: [-0.74, -0.56, 0.25], palmOffset: 0.066 },
  uzi: { anchor: 'r', off: [0.0, 0.018, -0.006], orient: [0.025, 0.045, -0.02], pitchK: 0.80, rOrient: 'pistolR', hintR: [0.86, -0.50, 0.16], hintL: [-0.74, -0.56, 0.25], palmOffset: 0.066 },
  axe: { anchor: 'r', off: [0.0, 0.02, -0.02], orient: [-0.10, -0.04, -0.12], rOrient: 'verticalR', hintR: [0.88, -0.45, 0.15], palmOffset: 0.064 },
  pickaxe: { anchor: 'r', off: [0.0, 0.02, -0.02], orient: [-0.10, -0.04, -0.12], rOrient: 'verticalR', hintR: [0.88, -0.45, 0.15], palmOffset: 0.064 },
  stone_axe: { anchor: 'r', off: [0.0, 0.02, -0.02], orient: [-0.10, -0.04, -0.12], rOrient: 'verticalR', hintR: [0.88, -0.45, 0.15], palmOffset: 0.064 },
  stone_pickaxe: { anchor: 'r', off: [0.0, 0.02, -0.02], orient: [-0.10, -0.04, -0.12], rOrient: 'verticalR', hintR: [0.88, -0.45, 0.15], palmOffset: 0.064 },
  rock: { anchor: 'r', off: [0.0, 0.02, -0.02], orient: [-0.10, -0.04, -0.12], rOrient: 'verticalR', hintR: [0.88, -0.45, 0.15], palmOffset: 0.064 },
  torch: { anchor: 'r', off: [0.0, 0.02, -0.02], orient: [-0.10, -0.04, -0.12], rOrient: 'verticalR', hintR: [0.88, -0.45, 0.15], palmOffset: 0.064 },
  bow: { anchor: 'l', off: [0.025, 0.015, 0.01], orient: [0.02, 0.015, 0.08], rOrient: 'stringR', lOrient: 'bowL', leftMode: 'bow', hintR: [0.82, -0.40, 0.20], hintL: [-0.82, -0.50, 0.18], palmOffset: 0.064 },
  wood: { anchor: 'r', off: [0.015, 0.025, 0.005], orient: [0.02, 0.28, 0.10], rOrient: 'cradleR', hintR: [0.88, -0.42, 0.15], palmOffset: 0.064 },
  build_plan: { anchor: 'r', off: [0.02, 0.015, 0.0], orient: [0.03, 0.16, 0.04], rOrient: 'cradleR', hintR: [0.88, -0.42, 0.15], palmOffset: 0.064 },
  arrow: { anchor: 'r', off: [0.015, 0.02, -0.015], orient: [0.62, 0.22, 0.20], rOrient: 'cradleR', hintR: [0.88, -0.42, 0.15], palmOffset: 0.062 },
};
const OP_WORLD_DEFAULT = { anchor: 'r', off: [0.015, 0.015, 0.0], orient: [0.04, 0.16, 0.04], rOrient: 'cradleR', hintR: [0.88, -0.42, 0.15], palmOffset: 0.064 };
// Give every non-clothing item its own editable world-avatar config (unknown
// ids used to share OP_WORLD_DEFAULT by reference, which would leak one item's
// tuning into every other item). Keep a pristine snapshot for Reset.
for (const id of Object.keys(ITEMS)) {
  if (!ITEMS[id].wearSlot && !OP_WORLD_CFG[id]) OP_WORLD_CFG[id] = JSON.parse(JSON.stringify(OP_WORLD_DEFAULT));
}
const OP_WORLD_CFG_DEFAULTS = JSON.parse(JSON.stringify(OP_WORLD_CFG));
function opWorldCfg(id) {
  return OP_WORLD_CFG[id] || OP_WORLD_DEFAULT;
}

function opUpdateHeldProp(avatar, state) {
  const id = avatar._heldId;
  if (!id) return;
  const holder = avatar._opProps && avatar._opProps[id];
  if (!holder) return;
  const baseCfg = opWorldCfg(id);
  let cfg = baseCfg;
  let animPose = null;
  try {
    if (typeof opAnimResolve === 'function') {
      const carryKeyName = 'carry_' + carryKindForItem(id);
      const clipName = state.action && state.action.name ? state.action.name : carryKeyName;
      let tNorm = state.action ? state.action.t : 0;
      if (!state.action) {
        const cc = avatar.asset.clips.get(carryKeyName);
        if (cc) tNorm = ((avatar.anim && avatar.anim.time ? avatar.anim.time : 0) % cc.duration) / cc.duration;
      }
      animPose = opAnimResolve('world', id, clipName, tNorm);
      if (animPose && animPose.world) cfg = { ...baseCfg, ...animPose.world };
    }
  } catch (e) { cfg = baseCfg; }
  const kind = carryKindForItem(id);
  const pitch = Math.max(-1.2, Math.min(1.2, Number(state.lookPitch) || 0));
  const preR = opPalmLocal(avatar, -1), preL = opPalmLocal(avatar, 1);
  holder.position.copy(cfg.anchor === 'l' ? preL : preR);
  if (cfg.off) holder.position.x += cfg.off[0], holder.position.y += cfg.off[1], holder.position.z += cfg.off[2];
  const orient = cfg.orient || OP_WORLD_DEFAULT.orient;
  let rX = orient[0] + pitch * (cfg.pitchK || 0);
  let rY = orient[1], rZ = orient[2];
  const action = state.action;
  if (kind === 'tool' && action && action.name === 'swing_tool') {
    const t = action.t;
    let sw, roll;
    if (t < 0.24) sw = -1.15 * (t / 0.24);
    else if (t < 0.56) sw = -1.15 + 2.6 * ((t - 0.24) / 0.32);
    else if (t < 0.78) sw = 1.45 - 0.75 * ((t - 0.56) / 0.22);
    else sw = 0.70 * (1 - (t - 0.78) / 0.22);
    roll = -0.18 - 0.30 * Math.sin(Math.PI * Math.min(1, t / 0.78));
    rX = sw; rZ = roll;
  }
  holder.rotation.order = 'YXZ';
  holder.rotation.set(rX, rY, rZ);
  holder.scale.set(1, 1, 1);
  if (animPose && animPose.worldOffset) {
    const off = animPose.worldOffset;
    const p = off.p, r = off.r, s = off.s;
    if (Array.isArray(p) && p.length === 3) { holder.position.x += p[0]; holder.position.y += p[1]; holder.position.z += p[2]; }
    if (Array.isArray(r) && r.length === 3) { holder.rotation.x += r[0]; holder.rotation.y += r[1]; holder.rotation.z += r[2]; }
    if (Array.isArray(s) && s.length === 3) { holder.scale.x += s[0]; holder.scale.y += s[1]; holder.scale.z += s[2]; }
  }
  holder.updateMatrixWorld(true);
  const raw = holder.userData.mesh;
  if (raw && raw.userData && raw.userData.bow) {
    const draw = action && action.name === 'bow_draw' ? action.t : action && action.name === 'bow_release' ? 1 - action.t : 0;
    setBowString(raw, draw);
    raw.updateMatrixWorld(true);
  }
  if (raw && typeof opApplyPartsToModel === 'function') opApplyPartsToModel(raw, opPartsResolved('world', id, animPose));
  avatar.root.updateMatrixWorld(true);
  const frameQ = new THREE.Quaternion(); avatar.root.getWorldQuaternion(frameQ);
  const zero = new THREE.Vector3();
  let rTarget = null, lTarget = null, lUseClip = false;
  // Left hand support (Rifle / Bow); during a reload the left hand follows the
  // authored magazine motion instead of staying glued to the foregrip.
  if (cfg.rOrient) rTarget = holder.localToWorld(zero.clone());
  if (cfg.leftMode === 'foregrip') {
    if (action && /^reload_/.test(action.name)) lUseClip = true;
    else if (holder.userData.foregrip) lTarget = holder.localToWorld(holder.userData.foregrip.clone());
  } else if (cfg.leftMode === 'bow') {
    lTarget = holder.localToWorld(zero.clone());
    if (raw) {
      const n = raw.userData.bow ? raw.userData.bow.nockLocal : new THREE.Vector3(0, 0, 0.06);
      rTarget = raw.localToWorld(n.clone());
    }
    lTarget = holder.localToWorld(zero.clone());
  } else if (cfg.anchor === 'l') {
    // (future left-anchored two-hand items)
    if (raw) rTarget = holder.localToWorld(zero.clone());
  }
  // Right hand is the anchor for all right-anchored items.
  if (cfg.anchor !== 'l' && cfg.rOrient) rTarget = holder.localToWorld(zero.clone());
  const rHint = new THREE.Vector3().fromArray(cfg.hintR || OP_WORLD_DEFAULT.hintR).applyQuaternion(frameQ);
  const lHint = new THREE.Vector3().fromArray(cfg.hintL || OP_WORLD_DEFAULT.hintR).applyQuaternion(frameQ);
  if (rTarget && cfg.rOrient) {
    const ax = opHandAxes(cfg.rOrient, frameQ, cfg.rCustom, cfg.rRot);
    solveArmIK(avatar, -1, rTarget, rHint, { palmOffset: cfg.palmOffset || 0.064, palmDir: ax.f });
    opSetHandWorldQuat(avatar, -1, ax.q);
  }
  if (lTarget && cfg.lOrient) {
    const ax = opHandAxes(cfg.lOrient, frameQ, cfg.lCustom, cfg.lRot);
    solveArmIK(avatar, 1, lTarget, lHint, { palmOffset: cfg.palmOffset || 0.064, palmDir: ax.f });
    opSetHandWorldQuat(avatar, 1, ax.q);
  } else if (lUseClip) {
    // Keep the action clip's hand orientation; only re-solve its elbow/wrist
    // onto the authored palm location so the magazine gesture stays crisp.
    const clipTarget = avatar.root.localToWorld(preL.clone());
    solveArmIK(avatar, 1, clipTarget, lHint, { palmOffset: 0.060 });
  }
  // One-handed right-anchored items: the carry/action clips author a bent,
  // forward left arm (it was meant to support something). With no left-hand
  // target that reads like the character is holding an invisible object.
  // Restore the authored carry_unarmed pose on the unused left arm instead.
  if (cfg.anchor === 'r' && !cfg.leftMode) {
    if (!avatar._opRelaxLeftBones) {
      avatar._opRelaxLeftBones = Object.keys(avatar.bones).filter((n) =>
        /^(clavicle|upperarm|forearm|hand|thumb_|index_|middle_|ring_|pinky_)/.test(n) && n.endsWith('L'));
    }
    const relaxed = avatar.asset.clips.get('carry_unarmed');
    if (relaxed) {
      const t = (((avatar.anim && avatar.anim.time) || 0) % relaxed.duration);
      avatar._sampleMasked(relaxed.name, t, avatar._actionQ, avatar._opRelaxLeftBones);
      for (const n of avatar._opRelaxLeftBones) {
        const b = avatar.bones[n];
        if (b) b.quaternion.copy(avatar._actionQ.get(n));
      }
    }
  }
  if (typeof opApplyFingerCurls === 'function') {
    opApplyFingerCurls(avatar, -1, cfg.rFingers);
    opApplyFingerCurls(avatar, 1, cfg.lFingers);
  }
  avatar.root.updateMatrixWorld(true);
}

function operatorBuildAvatarState(avatar, dt, state, equipment, extra = {}) {
  // state is the already-interpolated network/local record
  const eq = sanitizeEquipment(equipment);
  const eqKey = JSON.stringify(eq);
  if (avatar._opEqKey !== eqKey) { avatar.setEquipment(eq); avatar._opEqKey = eqKey; }
  const heldId = state.tool || '';
  if (avatar._heldId !== heldId) avatar.setTool(heldId);
  const carryKey = carryKindForItem(heldId);
  // remote shot spring timer (local shots can also be injected via state.shotKind)
  let action = null;
  if (avatar._opShot.active) {
    avatar._opShot.t += dt;
    if (avatar._opShot.t >= avatar._opShot.dur) avatar._opShot.active = false;
    else action = { name: 'fire_' + avatar._opShot.kind, t: Math.min(1, avatar._opShot.t / avatar._opShot.dur), weight: 1 };
  }
  if (!action && state.anim && typeof state.anim.action === 'string') {
    const valid = avatar.asset.clips.has(state.anim.action);
    if (valid) action = { name: state.anim.action, t: Math.max(0, Math.min(1, Number(state.anim.t) || 0)), weight: Math.max(0, Math.min(1, Number(state.anim.weight ?? 1))) };
  }
  if (!action && heldId === 'bow') {
    if (state.bow && state.bow.drawing) action = { name: 'bow_draw', t: Math.max(0, Math.min(1, (Number(state.bow.drawT) || 0) / BOW.drawTime)), weight: 1 };
    else if (state.bowReturn > 0) action = { name: 'bow_release', t: Math.max(0, Math.min(1, 1 - state.bowReturn)), weight: 1 };
  }
  if (!action && state.swing && state.swing.t > 0 && opToolSwingId(state.swing.tool)) {
    action = { name: 'swing_tool', t: Math.max(0, Math.min(1, Number(state.swing.t) || 0)), weight: 1 };
  }
  if (!action && state.reload && state.reload.weapon && state.reload.progress >= 0) {
    action = { name: 'reload_' + state.reload.weapon, t: Math.max(0, Math.min(1, state.reload.progress)), weight: 1 };
  }
  const pose = {
    moving: !!state.moving, sprinting: !!state.sprinting, crouching: !!state.crouching,
    onGround: state.onGround !== false, speed: Number(state.speed) || 0,
    velocity: { x: Number(state.vx) || 0, z: Number(state.vz) || 0 },
    yaw: Number(state.yaw) || 0,
    lookYaw: typeof wrapPi === 'function' ? wrapPi((Number(state.headYaw) || Number(state.yaw) || 0) - (Number(state.yaw) || 0)) : 0,
    lookPitch: Number(state.pitch) || 0,
    carryKey, action,
  };
  // Reset local-only landing tracker when teleporting far away.
  avatar.update(dt, pose);
  opUpdateHeldProp(avatar, pose);
  return pose;
}

function operatorCreateAvatar(opts = {}) {
  if (!operatorCharacter) return null;
  const avatar = new OperatorCharacter(operatorCharacter, opts);
  avatar.isOperatorAvatar = true;
  opEnsureAvatarProps(avatar);
  avatar._opEqKey = '';
  avatar._opShot = { kind: 'rifle', t: 1, dur: 0.18, active: false };
  avatar._opShotKey = undefined;
  if (opts.equipment) avatar.setEquipment(opts.equipment);
  return avatar;
}

// Update one remote/interpolated avatar. Kept in this stage so stage 17 only
// deals with interpolation/roster concerns.
function updateOperatorRemoteAvatar(avatar, dt, state, equipment) {
  if (!avatar || !avatar.update) return;
  if (Number.isFinite(state.x) && Number.isFinite(state.y) && Number.isFinite(state.z)) avatar.root.position.set(state.x, state.y, state.z);
  if (Number.isFinite(state.yaw)) avatar.root.rotation.y = state.yaw;
  const held = state.tool || '';
  if (held && avatar._tool !== held) avatar.setTool(held);
  operatorBuildAvatarState(avatar, dt, state, equipment || avatar._opEq || state.equipment || {});
}

// ---------------------------------------------------------------------------
// Local third-person preview avatar + shared local presentation state
// ---------------------------------------------------------------------------
const OP_TP_CAM = { distance: 3.35, shoulder: 0.64, height: 0.72 };

function opEnsureLocalAvatar() {
  if (OP_LOCAL_READY) return;
  OP_LOCAL_READY = true;
  if (!operatorCharacter) return;
  OP_LOCAL_AVATAR = operatorCreateAvatar({ id: 'local', name: 'Operator', color: '#8ba69a', equipment: operatorEquipmentSnapshot() });
  if (!OP_LOCAL_AVATAR) return;
  if (OP_LOCAL_AVATAR.nameSprite) OP_LOCAL_AVATAR.nameSprite.visible = false;
  OP_LOCAL_AVATAR.root.visible = false;
  scene.add(OP_LOCAL_AVATAR.root);
}

function setOperatorThirdPerson(on) {
  OP_THIRD_PERSON = !!on;
  opEnsureLocalAvatar();
  if (OP_LOCAL_AVATAR) OP_LOCAL_AVATAR.root.visible = OP_THIRD_PERSON;
  if (typeof document !== 'undefined') document.body.classList.toggle('operator-third-person', OP_THIRD_PERSON);
  return OP_THIRD_PERSON;
}

function toggleOperatorThirdPerson(force) {
  return setOperatorThirdPerson(force === undefined ? !OP_THIRD_PERSON : !!force);
}

function opCurrentCarryAction(dt) {
  if (OP_TUNER_ACTION) return { name: OP_TUNER_ACTION.name, t: OP_TUNER_ACTION.t, weight: OP_TUNER_ACTION.weight == null ? 1 : OP_TUNER_ACTION.weight };
  // Draw/holster timer keyed by selected item id.
  const heldId = vmId || '';
  if (heldId !== OP_CHAR_EQUIP.id) {
    OP_CHAR_EQUIP.prevKind = OP_CHAR_EQUIP.kind;
    OP_CHAR_EQUIP.id = heldId;
    OP_CHAR_EQUIP.kind = carryKindForItem(heldId);
    OP_CHAR_EQUIP.t = 0;
    OP_CHAR_EQUIP.dur = OP_DRAW_DUR[OP_CHAR_EQUIP.kind] || 0.30;
    OP_CHAR_EQUIP.active = true;
  }
  if (OP_CHAR_EQUIP.active) {
    OP_CHAR_EQUIP.t += dt;
    if (OP_CHAR_EQUIP.t >= OP_CHAR_EQUIP.dur) { OP_CHAR_EQUIP.t = OP_CHAR_EQUIP.dur; OP_CHAR_EQUIP.active = false; }
  }
  // local shot timer from the authoritative gun counters
  const shotKey = GUN.stats.shots + ':' + GUN.lastShotAt + ':' + GUN.lastWeapon;
  if (shotKey !== OP_CHAR_SHOT.key && GUN.lastShotAt && (GUN.lastWeapon === 'rifle' || GUN.lastWeapon === 'uzi')) {
    OP_CHAR_SHOT.key = shotKey;
    OP_CHAR_SHOT.kind = GUN.lastWeapon;
    OP_CHAR_SHOT.t = 0; OP_CHAR_SHOT.dur = GUN.lastWeapon === 'rifle' ? 0.18 : 0.14; OP_CHAR_SHOT.active = true;
  }
  if (OP_CHAR_SHOT.active) {
    OP_CHAR_SHOT.t += dt;
    if (OP_CHAR_SHOT.t >= OP_CHAR_SHOT.dur) OP_CHAR_SHOT.active = false;
  }
  if (OP_CHAR_EQUIP.active) return { name: 'draw_' + OP_CHAR_EQUIP.kind, t: Math.min(1, OP_CHAR_EQUIP.t / OP_CHAR_EQUIP.dur), weight: 1 };
  if (OP_CHAR_SHOT.active) return { name: 'fire_' + OP_CHAR_SHOT.kind, t: Math.min(1, OP_CHAR_SHOT.t / OP_CHAR_SHOT.dur), weight: 1 };
  if (vmId === 'bow') {
    if (BOW.drawing) return { name: 'bow_draw', t: Math.max(0, Math.min(1, BOW.drawT / BOW.drawTime)), weight: 1 };
    if (BOW.returnT > 0) return { name: 'bow_release', t: Math.max(0, Math.min(1, 1 - BOW.returnT)), weight: 1 };
  }
  if (swingT >= 0 && swingTool && opToolSwingId(swingTool)) {
    return { name: 'swing_tool', t: Math.max(0, Math.min(1, swingT)), weight: 1 };
  }
  if (vmId && (vmId === 'rifle' || vmId === 'uzi') && GUN.reloading[vmId]) {
    const r = GUN.reloading[vmId];
    return { name: 'reload_' + vmId, t: Math.max(0, Math.min(1, Number(r.progress) || 0)), weight: 1 };
  }
  return null;
}

function operatorLocalState(dt) {
  opEnsureLocalAvatar();
  const action = opCurrentCarryAction(dt);
  return {
    moving: Math.hypot(vel.x, vel.z) > 0.15,
    sprinting: !!playerSprinting,
    crouching: !!playerCrouching,
    onGround: !!onGround,
    speed: Math.hypot(vel.x, vel.z),
    vx: vel.x, vz: vel.z,
    yaw, headYaw, pitch,
    carryKey: OP_CHAR_EQUIP.kind,
    action,
  };
}

// Called once per frame after updatePlayer(): advances the local preview avatar,
// hides the first-person viewmodel in third-person preview, and applies the
// third-person camera override.
function updateOperatorLocal(dt) {
  opEnsureLocalAvatar();
  if (!OP_LOCAL_READY) return;
  const state = operatorLocalState(dt);
  if (OP_LOCAL_AVATAR) {
    OP_LOCAL_AVATAR.root.visible = OP_THIRD_PERSON;
    if (OP_THIRD_PERSON) {
      OP_LOCAL_AVATAR.root.position.copy(pos);
      OP_LOCAL_AVATAR.root.rotation.y = yaw;
      const heldId = vmId || '';
      if (OP_LOCAL_AVATAR._heldId !== heldId) OP_LOCAL_AVATAR.setTool(heldId);
      const eqKey = JSON.stringify(OP_EQUIP_STATE);
      if (eqKey !== OP_LAST_EQUIP_KEY) { OP_LAST_EQUIP_KEY = eqKey; OP_LOCAL_AVATAR.setEquipment(OP_EQUIP_STATE); }
      const charState = {
        moving: state.moving, sprinting: state.sprinting, crouching: state.crouching, onGround: state.onGround,
        speed: state.speed, velocity: { x: vel.x, z: vel.z }, yaw, lookYaw: wrapPi(headYaw - yaw), lookPitch: pitch,
        carryKey: state.carryKey, action: state.action,
      };
      OP_LOCAL_AVATAR.update(dt, charState);
      opUpdateHeldProp(OP_LOCAL_AVATAR, charState);
    }
  }
  // Viewmodel visibility vs preview mode
  if (OP_THIRD_PERSON) {
    if (vmGroup.visible) { OP_VIEWMODEL_HIDDEN_BY_PREVIEW = true; vmGroup.visible = false; }
    if (typeof vmBowArrow !== 'undefined' && vmBowArrow) vmBowArrow.visible = false;
  } else if (OP_VIEWMODEL_HIDDEN_BY_PREVIEW) {
    OP_VIEWMODEL_HIDDEN_BY_PREVIEW = false;
    if (vmMesh) vmGroup.visible = true;
  }
  if (OP_THIRD_PERSON) {
    const crouchDrop = (typeof playerCrouchBlend === 'number' ? playerCrouchBlend : 0) * 0.42;
    const pitchT = Math.max(-1.05, Math.min(1.05, pitch));
    const dist = OP_TP_CAM.distance;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    camera.position.set(
      pos.x - fx * dist + rx * OP_TP_CAM.shoulder,
      pos.y + EYE_HEIGHT + OP_TP_CAM.height - crouchDrop * 0.35 - pitchT * 0.55,
      pos.z - fz * dist + rz * OP_TP_CAM.shoulder);
    const targetY = pos.y + EYE_HEIGHT - 0.22 - crouchDrop + Math.tan(pitchT) * 1.9;
    camera.lookAt(pos.x + rx * 0.24 + fx * 0.45, targetY, pos.z + rz * 0.24 + fz * 0.45);
  }
  opUpdateViewmodelAnimation(dt);
}

// ---------------------------------------------------------------------------
// First-person item viewmodel. Only the held item is rendered: there are no
// hand or arm models. This layer adds the authored first-person animation
// offsets and movable-part transforms on top of updateViewmodel()'s rest,
// recoil, sway, bow and tool motion.
// ---------------------------------------------------------------------------
function operatorBuildFpModel(id) {
  // First-person viewmodel item builder (also used by the 11 items that have
  // no legacy viewmodel builder of their own).
  const proto = opBuildHeldMaster(id);
  if (!proto) return null;
  const g = opCloneHeldGroup(proto);
  g.visible = true;
  g.name = 'operator-fp-' + id;
  return g;
}

const OP_VIEW_ANIM = { time: 0, id: '', log: null };

// Viewmodel-only keyframe pass, called once per frame after updateViewmodel().
// viewOffset keys are additive so the game's existing held-item motion keeps
// playing underneath; parts are model-local transforms (bowstring, magazine...).
function opUpdateViewmodelAnimation(dt) {
  if (!vmMesh || !vmId) return;
  OP_VIEW_ANIM.log = null;
  if (OP_THIRD_PERSON) return; // first person only; vmGroup is hidden in TP preview
  dt = Math.max(0, Math.min(0.1, Number(dt) || 0));
  if (OP_VIEW_ANIM.id !== vmId) { OP_VIEW_ANIM.id = vmId; OP_VIEW_ANIM.time = 0; }
  OP_VIEW_ANIM.time += dt;
  const id = vmId;
  const carryKey = carryKindForItem(id);
  const action = (typeof opCurrentCarryAction === 'function') ? opCurrentCarryAction(0) : null;
  let clipName, tNorm;
  if (action) {
    clipName = action.name;
    tNorm = Number(action.t) || 0;
  } else {
    clipName = 'carry_' + carryKey;
    const c = operatorCharacter && operatorCharacter.clips && operatorCharacter.clips.get(clipName);
    tNorm = c && c.duration > 0 ? (OP_VIEW_ANIM.time % c.duration) / c.duration : 0;
  }
  let animPose = null;
  try { if (typeof opAnimResolve === 'function') animPose = opAnimResolve('view', id, clipName, tNorm); } catch (e) { animPose = null; }
  if (animPose && animPose.viewPose) {
    const pose = animPose.viewPose;
    const p = opFiniteVec3(pose.p), r = opFiniteVec3(pose.r), s = opFiniteVec3(pose.s);
    if (p) vmGroup.position.set(p[0], p[1], p[2]);
    if (r) vmGroup.rotation.set(r[0], r[1], r[2]);
    if (s) vmGroup.scale.set(s[0], s[1], s[2]);
    vmGroup.updateMatrixWorld(true);
  } else if (animPose && animPose.viewOffset) {
    const off = animPose.viewOffset;
    const p = opFiniteVec3(off.p), r = opFiniteVec3(off.r);
    if (p) { vmGroup.position.x += p[0]; vmGroup.position.y += p[1]; vmGroup.position.z += p[2]; }
    if (r) { vmGroup.rotation.x += r[0]; vmGroup.rotation.y += r[1]; vmGroup.rotation.z += r[2]; }
    const s = opFiniteVec3(off.s);
    if (s) { vmGroup.scale.x += s[0]; vmGroup.scale.y += s[1]; vmGroup.scale.z += s[2]; }
    vmGroup.updateMatrixWorld(true);
  }
  if (typeof opApplyPartsToModel === 'function') opApplyPartsToModel(vmMesh, opPartsResolved('view', id, animPose));
  // Keep the nocked arrow attached to the bowstring after item pose/part edits.
  if (id === 'bow' && typeof vmBowArrow !== 'undefined' && vmBowArrow && vmBowArrow.visible &&
      vmMesh && vmMesh.userData && vmMesh.userData.bow) {
    const nockCam = vmMesh.userData.bow.nockLocal.clone().multiplyScalar(vmGroup.scale.x).applyQuaternion(vmGroup.quaternion).add(vmGroup.position);
    const aimTip = new THREE.Vector3(0, 0, -BOW_AIM_TIP_Z);
    const dir = aimTip.sub(nockCam);
    if (dir.lengthSq() < 1e-10) dir.set(0, 0, -1);
    dir.normalize();
    const arrowLen = vmBowArrow.scale.x * 1.1;
    vmBowArrow.position.copy(nockCam).addScaledVector(dir, arrowLen * 0.5);
    vmBowArrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
  }
  OP_VIEW_ANIM.log = { carry: carryKey, clip: clipName, action: action ? action.name : null, time: Math.max(0, Math.min(1, tNorm)) };
}

// World players render as BlockyPlayer (player-models.js). The old Operator
// rig inspection binding is intentionally not installed: it was not the live
// player model. Pose Editor provides its own BlockyPlayer preview and camera.

function operatorPublicAPI() {
  return {
    slots: OP_WEAR_SLOTS.slice(),
    items: OP_WEAR_ITEMS,
    get equipment() { return operatorEquipmentSnapshot(); },
    get thirdPerson() { return OP_THIRD_PERSON; },
    setThirdPerson: (v) => setOperatorThirdPerson(!!v),
    toggleThirdPerson: () => toggleOperatorThirdPerson(),
    get avatar() { return OP_LOCAL_AVATAR; },
    get animation() { return OP_LOCAL_AVATAR ? OP_LOCAL_AVATAR.root.userData.animation : null; },
    get equipState() { return { ...OP_CHAR_EQUIP }; },
    apply: (eq) => applyOperatorEquipment(eq),
    reset: () => resetOperatorEquipment(),
    equipSlotIndex: (slotIndex) => equipOperatorItemFromSlot(slotIndex),
    unequip: (slot) => unequipOperatorSlot(slot),
    renderUI: () => renderOperatorEquipmentUI(),
    get assetReady() { return !!operatorCharacter; },
    get assetError() { return operatorCharacterError ? String(operatorCharacterError.message || operatorCharacterError) : null; },
    // First-person viewmodel state (held item only; there are no FP hands).
    get viewmodel() { return { visible: !!vmMesh && !OP_THIRD_PERSON && vmGroup.visible !== false, state: OP_VIEW_ANIM.log ? { ...OP_VIEW_ANIM.log } : null }; },
  };
}

// ---------------------------------------------------------------------------
// Pose editor support: per-item first-person viewmodel poses/keyframes and
// world-avatar held-item placement/keyframes as plain editable values, browser
// persistence, JSON import/export and deterministic previews. pose-tuner.html
// drives this API through an iframe. The editor owns item placement/animation
// only — no character outfit, skeleton or first-person hand controls.
// ---------------------------------------------------------------------------
const OP_POSE_STORAGE_KEY = 'dust.operator.poseOverrides.v1';
const opPoseClone = (x) => JSON.parse(JSON.stringify(x));
const opFiniteVec3 = (v) => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) ? v.map(Number) : null;
const OP_VIEW_POSE_IDS = Object.keys(ITEMS).filter((id) => !ITEMS[id].wearSlot);
function opViewRest(id) {
  // Every holdable gets its own rest pose. Axe/pickaxe historically shared the
  // VM_REST object; materialising per-item copies lets them be tuned separately.
  if (id === 'rifle' || id === 'uzi') return GUN_VIEW_POSES[id].rest;
  if (id === 'bow') return VM_BOW_REST;
  if (!ITEM_VIEWMODEL_POSES[id]) ITEM_VIEWMODEL_POSES[id] = { rest: { p: VM_REST.p.slice(), r: VM_REST.r.slice() } };
  return ITEM_VIEWMODEL_POSES[id].rest;
}
for (const _id of OP_VIEW_POSE_IDS) opViewRest(_id);
const OP_POSE_DEFAULTS = opPoseClone({
  viewPose: Object.fromEntries(OP_VIEW_POSE_IDS.map((id) => { const r = opViewRest(id); return [id, { p: r.p.slice(), r: r.r.slice() }]; })),
});

// ---------------------------------------------------------------------------
// Keyframed viewmodel animation. A key stores an additive item-view offset
// (position in metres, Euler rotation in radians) plus optional movable-part
// transforms at a normalised clip time. The runtime samples the surrounding
// two keys and adds the offset on top of the clip's own held-item animation,
// so a zero key leaves the animation unchanged and editing one key never
// touches the static default pose. World-avatar tracks keep the older full
// pose-snapshot shape used by opUpdateHeldProp.
// ---------------------------------------------------------------------------
function opAnimSanitize(raw) {
  const out = { view: {}, world: {} };
  if (!raw || typeof raw !== 'object') return out;
  for (const kind of ['view', 'world']) {
    const src = raw[kind];
    if (!src || typeof src !== 'object') continue;
    for (const [id, clips] of Object.entries(src)) {
      if (!ITEMS[id] || ITEMS[id].wearSlot || !clips || typeof clips !== 'object') continue;
      for (const [clip, keys] of Object.entries(clips)) {
        if (!Array.isArray(keys)) continue;
        const ks = keys.filter((k) => k && Number.isFinite(k.t) && k.pose && typeof k.pose === 'object')
          .map((k) => ({ t: Math.max(0, Math.min(1, Number(k.t) || 0)), pose: opPoseClone(k.pose) }))
          .sort((a, b) => a.t - b.t);
        if (ks.length) (out[kind][id] || (out[kind][id] = {}))[clip] = ks;
      }
    }
  }
  return out;
}
function opAnimLerp(a, b, u) {
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * u;
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((n) => typeof n === 'number') && b.every((n) => typeof n === 'number')) {
    return a.map((n, i) => n + (b[i] - n) * u);
  }
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const out = {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (k in a && k in b) out[k] = opAnimLerp(a[k], b[k], u);
      else out[k] = u < 1 ? (k in a ? a[k] : b[k]) : (k in b ? b[k] : a[k]);
    }
    return out;
  }
  return u < 1 ? a : b;
}
function opAnimSampleKeys(keys, t) {
  if (!keys || !keys.length) return null;
  if (t <= keys[0].t) return opPoseClone(keys[0].pose);
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i], b = keys[i + 1];
    if (t <= b.t) {
      if (t === b.t) return opPoseClone(b.pose);
      const u = b.t === a.t ? 1 : (t - a.t) / (b.t - a.t);
      return opAnimLerp(a.pose, b.pose, u);
    }
  }
  return opPoseClone(keys[keys.length - 1].pose);
}

// ---------------------------------------------------------------------------
// Built-in item animation as editable stock keyframes.
// The game predates the Pose Editor and animates a few held items procedurally:
// tool swings come from SWING_ANIM's Windup / Hit / Follow controls and the bow
// draw is the smooth blend between its resting and aiming poses. These helpers
// expose those existing poses on the same timeline as authored overrides. The
// stored override stays additive, so a stock key with no edits is the untouched
// game animation, while a dragged slider writes only the difference from it.
// ---------------------------------------------------------------------------
function opStockRestPose(id) {
  const rest = opViewRest(id);
  const gunScale = (id === 'rifle' || id === 'uzi') && GUN_VIEW_POSES[id] && Number.isFinite(GUN_VIEW_POSES[id].scale)
    ? GUN_VIEW_POSES[id].scale : 1;
  return { p: rest.p.slice(), r: rest.r.slice(), s: [gunScale, gunScale, gunScale] };
}
function opStockDrawPose(id, t) {
  const isBow = id === 'bow';
  const gunPose = (id === 'rifle' || id === 'uzi') ? GUN_VIEW_POSES[id] : null;
  const customPose = ITEM_VIEWMODEL_POSES[id];
  const start = isBow ? VM_BOW_START : gunPose ? gunPose.start : ((customPose && customPose.start) || VM_START);
  const rest = opStockRestPose(id);
  const e = 1 - Math.pow(1 - t, 3);
  const mix = (a, b) => a + (b - a) * e;
  return {
    p: [mix(start.p[0], rest.p[0]), mix(start.p[1], rest.p[1]), mix(start.p[2], rest.p[2])],
    r: [mix(start.r[0], rest.r[0]), mix(start.r[1], rest.r[1]), mix(start.r[2], rest.r[2])],
    s: rest.s.slice(),
  };
}
function opStockBowPose(clip, t) {
  const phase = clip === 'bow_release' ? 1 - t : t;
  const ep = phase * phase * (3 - 2 * phase);
  const a = VM_BOW_REST, b = VM_BOW_AIM;
  const mix = (x, y) => x + (y - x) * ep;
  const scale = mix(1, VM_BOW_AIM_SCALE);
  return {
    p: [mix(a.p[0], b.p[0]), mix(a.p[1], b.p[1]), mix(a.p[2], b.p[2])],
    r: [mix(a.r[0], b.r[0]), mix(a.r[1], b.r[1]), mix(a.r[2], b.r[2])],
    s: [scale, scale, scale],
  };
}
function opStockViewPose(id, clip, t) {
  t = Math.max(0, Math.min(1, Number(t) || 0));
  if (/^draw_/.test(clip || '')) return opStockDrawPose(id, t);
  if (clip === 'swing_tool' && opToolAnimatedSwing(id) && typeof swingPose === 'function') {
    if (t >= 1) return opStockRestPose(id);
    const P = swingPose(id, t);
    if (P) return { p: P.p.slice(), r: P.r.slice(), s: P.s.slice() };
  }
  if (id === 'bow' && (clip === 'bow_draw' || clip === 'bow_release')) return opStockBowPose(clip, t);
  return opStockRestPose(id);
}
function opStockViewParts(id, clip, t) {
  if (id !== 'bow' || (clip !== 'bow_draw' && clip !== 'bow_release')) return {};
  t = Math.max(0, Math.min(1, Number(t) || 0));
  const phase = clip === 'bow_release' ? 1 - t : t;
  const ep = phase * phase * (3 - 2 * phase);
  const d = vmMesh && vmMesh.userData && vmMesh.userData.bow;
  // The first-person bow is built at S=1, so the nock chord offset is simply
  // the rest->drawn vector scaled by the same eased draw phase.
  const dx = d && d.nockRest && d.nockDrawn ? (d.nockDrawn.x - d.nockRest.x) * ep : (-0.165 - 0.115) * ep;
  const dz = d && d.nockRest && d.nockDrawn ? (d.nockDrawn.z - d.nockRest.z) * ep : (0.325 - 0.06) * ep;
  return { '@bow-nock': { p: [dx, 0, dz], r: [0, 0, 0] } };
}
function opStockViewKeyframes(id, clip) {
  if (/^draw_/.test(clip || '')) {
    return [
      { t: 0, label: 'Raised', pose: { ...opStockDrawPose(id, 0), parts: {} } },
      { t: 1, label: 'Resting', pose: { ...opStockDrawPose(id, 1), parts: {} } },
    ];
  }
  if (clip === 'swing_tool' && opToolAnimatedSwing(id) && typeof SWING_CFG !== 'undefined' && SWING_CFG[id]) {
    const A = SWING_ANIM[id], cfg = SWING_CFG[id];
    const impact = cfg.impact, windup = impact * 0.54, follow = Math.min(0.90, impact + 0.19);
    const rest = { p: VM_REST.p.slice(), r: VM_REST.r.slice(), s: [1, 1, 1] };
    const pose = (a) => ({ p: a.p.slice(), r: a.r.slice(), s: a.s.slice(), parts: {} });
    return [
      { t: 0, label: 'Rest', pose: opPoseClone(rest) },
      { t: windup, label: 'Windup', pose: pose(A.windup) },
      { t: impact, label: 'Hit', pose: pose(A.hit) },
      { t: follow, label: 'Follow-through', pose: pose(A.follow) },
      { t: 1, label: 'Rest', pose: opPoseClone(rest) },
    ];
  }
  if (id === 'bow' && (clip === 'bow_draw' || clip === 'bow_release')) {
    const names = clip === 'bow_draw'
      ? ['Rest', 'Quarter draw', 'Half draw', 'Three-quarter draw', 'Full draw']
      : ['Full draw', 'Three-quarter release', 'Half release', 'Quarter release', 'Rest'];
    return [0, 0.25, 0.5, 0.75, 1].map((t, i) => ({
      t, label: names[i],
      pose: { ...opStockViewPose(id, clip, t), parts: opStockViewParts(id, clip, t) },
    }));
  }
  return [];
}
function opDeletedStockTimes(kind, id, clip) {
  return (OP_DELETED_STOCK[kind] && OP_DELETED_STOCK[kind][id] && OP_DELETED_STOCK[kind][id][clip]) || [];
}
function opAnimTimeline(id, clip) {
  if (!clip) return [];
  const stock = opStockViewKeyframes(id, clip);
  const deleted = opDeletedStockTimes('view', id, clip);
  const raw = (OP_ANIM.view && OP_ANIM.view[id] && OP_ANIM.view[id][clip]) || [];
  const used = new Set();
  const out = [];
  for (const sk of stock) {
    if (deleted.some((t) => Math.abs(t - sk.t) < 1e-4)) continue;
    let index = -1;
    for (let i = 0; i < raw.length; i++) {
      if (!used.has(i) && Math.abs(raw[i].t - sk.t) < 1e-4) { index = i; used.add(i); break; }
    }
    let edited = false;
    if (index >= 0) {
      const p = raw[index].pose || {}, off = p.viewOffset || {};
      edited = ['p', 'r', 's'].some((axis) => Array.isArray(off[axis]) && off[axis].some((n) => Math.abs(Number(n) || 0) > 1e-9)) ||
        Object.keys(p.parts || {}).length > 0;
    }
    out.push({ t: sk.t, label: sk.label, stock: true, materialized: index >= 0, edited, index });
  }
  for (let i = 0; i < raw.length; i++) {
    if (!used.has(i)) out.push({ t: raw[i].t, label: 'Custom', stock: false, materialized: true, edited: true, index: i });
  }
  out.sort((a, b) => a.t - b.t || Number(a.stock) - Number(b.stock));
  return out;
}
// Materialise zero-delta keys at every built-in control pose before the first
// stock edit. They anchor the additive offsets to zero at the other stock keys,
// so editing Hit does not accidentally translate the rest/wind-up poses too.
// If the user later resets a stock key, its zero entry stays harmlessly as an
// anchor until the whole clip is reset (or Reset everything).
function opAnimSeedStock(id, clip) {
  const stock = opStockViewKeyframes(id, clip);
  if (!stock.length) return 0;
  const deleted = opDeletedStockTimes('view', id, clip);
  const bag = OP_ANIM.view || (OP_ANIM.view = {});
  const item = bag[id] || (bag[id] = {});
  const raw = item[clip] || (item[clip] = []);
  let added = 0;
  for (const sk of stock) {
    if (deleted.some((t) => Math.abs(t - sk.t) < 1e-4)) continue;
    if (raw.some((k) => Math.abs(k.t - sk.t) < 1e-4)) continue;
    raw.push({ t: sk.t, pose: opAnimSnapshot('view', id) });
    added++;
  }
  raw.sort((a, b) => a.t - b.t);
  return added;
}
// World-avatar tuning targets the real BlockyPlayer used for remote players in
// the live game, not the dormant Operator rig. BlockyPlayer's existing held-item
// motion is procedural: axe/pickaxe arm swing phases, bow draw pull, and gun
// recoil springs. These are the actual clips available on world models.
function opWorldAnimClips(id) {
  if (opToolAnimatedSwing(id)) return ['swing_tool'];
  if (id === 'bow') return ['bow_draw', 'bow_release'];
  if (id === 'rifle' || id === 'uzi') return [];
  return [];
}
// Phase anchors mirror the real BlockyPlayer procedural swing/draw breakpoints.
// Their base offset is zero: BlockyPlayer's animation already runs underneath;
// authored worldOffset keys are added afterwards on the actual item group.
function opStockWorldKeyframes(id, clip) {
  if (clip === 'swing_tool' && opToolAnimatedSwing(id)) {
    return [
      { t: 0, label: 'Rest' },
      { t: 0.28, label: 'Wind-up' },
      { t: 0.52, label: 'Hit' },
      { t: 0.72, label: 'Follow-through' },
      { t: 1, label: 'Rest' },
    ];
  }
  if (id === 'bow' && (clip === 'bow_draw' || clip === 'bow_release')) {
    const names = clip === 'bow_draw'
      ? ['Rest', 'Quarter draw', 'Half draw', 'Three-quarter draw', 'Full draw']
      : ['Full draw', 'Three-quarter release', 'Half release', 'Quarter release', 'Rest'];
    return [0, 0.25, 0.5, 0.75, 1].map((t, i) => ({ t, label: names[i] }));
  }
  return [];
}
function opWorldAnimTimeline(id, clip) {
  if (!clip) return [];
  const stock = opStockWorldKeyframes(id, clip);
  const deleted = opDeletedStockTimes('world', id, clip);
  const raw = (OP_ANIM.world && OP_ANIM.world[id] && OP_ANIM.world[id][clip]) || [];
  const used = new Set();
  const out = [];
  for (const sk of stock) {
    if (deleted.some((t) => Math.abs(t - sk.t) < 1e-4)) continue;
    let index = -1;
    for (let i = 0; i < raw.length; i++) {
      if (!used.has(i) && Math.abs(raw[i].t - sk.t) < 1e-4) { index = i; used.add(i); break; }
    }
    let edited = false;
    if (index >= 0) {
      const p = raw[index].pose || {}, off = p.worldOffset || {};
      edited = !!p.world || ['p', 'r', 's'].some((axis) => Array.isArray(off[axis]) && off[axis].some((n) => Math.abs(Number(n) || 0) > 1e-9)) ||
        Object.keys(p.parts || {}).length > 0;
    }
    out.push({ t: sk.t, label: sk.label, stock: true, materialized: index >= 0, edited, index });
  }
  for (let i = 0; i < raw.length; i++) {
    if (!used.has(i)) out.push({ t: raw[i].t, label: 'Custom', stock: false, materialized: true, edited: true, index: i });
  }
  out.sort((a, b) => a.t - b.t || Number(a.stock) - Number(b.stock));
  return out;
}
function opWorldAnimSeedStock(id, clip) {
  const stock = opStockWorldKeyframes(id, clip);
  if (!stock.length) return 0;
  const deleted = opDeletedStockTimes('world', id, clip);
  const bag = OP_ANIM.world || (OP_ANIM.world = {});
  const item = bag[id] || (bag[id] = {});
  const raw = item[clip] || (item[clip] = []);
  let added = 0;
  for (const sk of stock) {
    if (deleted.some((t) => Math.abs(t - sk.t) < 1e-4)) continue;
    if (raw.some((k) => Math.abs(k.t - sk.t) < 1e-4)) continue;
    raw.push({ t: sk.t, pose: opAnimSnapshot('world', id) });
    added++;
  }
  raw.sort((a, b) => a.t - b.t);
  return added;
}
function opAnimResolve(kind, id, clip, t) {
  t = Math.max(0, Math.min(1, Number(t) || 0));
  if (kind === 'view' && opDeletedStockTimes('view', id, clip).length) {
    // A built-in key was deleted. From then on the effective timeline is a
    // normal absolute item track: sample the remaining stock/edited/custom
    // poses directly so the removed control no longer influences playback.
    const raw = (OP_ANIM.view && OP_ANIM.view[id] && OP_ANIM.view[id][clip]) || [];
    const effective = opAnimTimeline(id, clip);
    const fullKeys = effective.map((entry) => {
      const base = opStockViewPose(id, clip, entry.t);
      const rawPose = entry.index >= 0 && raw[entry.index] && raw[entry.index].pose ? raw[entry.index].pose : {};
      const off = rawPose.viewOffset || {};
      const axis = (name, fallback) => Array.isArray(off[name]) && off[name].length === 3 && off[name].every((n) => typeof n === 'number' && Number.isFinite(n))
        ? off[name].map((n, i) => base[name][i] + n) : fallback.slice();
      const parts = { ...opStockViewParts(id, clip, entry.t), ...(rawPose.parts && typeof rawPose.parts === 'object' ? opPoseClone(rawPose.parts) : {}) };
      return { t: entry.t, pose: { viewPose: { p: axis('p', base.p), r: axis('r', base.r), s: axis('s', base.s) }, parts } };
    });
    if (!fullKeys.length) return { viewPose: opStockRestPose(id), parts: opStockViewParts(id, clip, t) };
    const sampled = opAnimSampleKeys(fullKeys, t);
    return { viewPose: sampled.viewPose, parts: sampled.parts || {} };
  }
  let keys = OP_ANIM[kind] && OP_ANIM[kind][id] && OP_ANIM[kind][id][clip];
  if (!keys || !keys.length) return null;
  if (kind === 'view') {
    // Old saved keys (and the minimal zero snapshots) omit untouched axes.
    // Treat an omitted position/rotation/scale vector as zero before sampling,
    // otherwise a scale present only on one neighbouring key would hold its
    // full value until the other key instead of interpolating back to zero.
    keys = keys.map((k) => {
      const kk = opPoseClone(k);
      if (!kk.pose || typeof kk.pose !== 'object') kk.pose = {};
      const off = kk.pose.viewOffset && typeof kk.pose.viewOffset === 'object' ? kk.pose.viewOffset : {};
      for (const axis of ['p', 'r', 's']) {
        if (!Array.isArray(off[axis]) || off[axis].length !== 3) off[axis] = [0, 0, 0];
      }
      kk.pose.viewOffset = off;
      return kk;
    });
  }
  if (kind === 'world') {
    // World item animation offsets may be sparse across keys; omitted axes are
    // zero just like the first-person track (legacy full-config world overrides
    // are left untouched and still merge in opUpdateHeldProp).
    keys = keys.map((k) => {
      const kk = opPoseClone(k);
      if (!kk.pose || typeof kk.pose !== 'object') kk.pose = {};
      if (kk.pose.worldOffset && typeof kk.pose.worldOffset === 'object') {
        const off = kk.pose.worldOffset;
        for (const axis of ['p', 'r', 's']) {
          if (!Array.isArray(off[axis]) || off[axis].length !== 3) off[axis] = [0, 0, 0];
        }
        kk.pose.worldOffset = off;
      }
      return kk;
    });
  }
  return opAnimSampleKeys(keys, t);
}
function opAnimSnapshot(kind, id) {
  if (kind === 'view') {
    // Zero offset: the clip's own held-item animation keeps playing unchanged.
    return { viewOffset: { p: [0, 0, 0], r: [0, 0, 0] }, parts: opPoseClone(opPartsBase('view', id)) };
  }
  return { worldOffset: { p: [0, 0, 0], r: [0, 0, 0] }, parts: opPoseClone(opPartsBase('world', id)) };
}
function opAnimSetKey(kind, id, clip, t, pose) {
  if (!ITEMS[id] || ITEMS[id].wearSlot || !clip) return -1;
  const bag = OP_ANIM[kind] || (OP_ANIM[kind] = {});
  const item = bag[id] || (bag[id] = {});
  const keys = item[clip] || (item[clip] = []);
  const tt = Math.max(0, Math.min(1, Number(t) || 0));
  if (kind === 'view' || kind === 'world') {
    const deleted = opDeletedStockTimes(kind, id, clip);
    for (let i = deleted.length - 1; i >= 0; i--) if (Math.abs(deleted[i] - tt) < 1e-4) deleted.splice(i, 1);
  }
  const clean = opPoseClone(pose || opAnimSnapshot(kind, id));
  const same = keys.findIndex((k) => Math.abs(k.t - tt) < 1e-6);
  if (same >= 0) { keys[same].pose = clean; return same; }
  keys.push({ t: tt, pose: clean });
  keys.sort((a, b) => a.t - b.t);
  return keys.findIndex((k) => k.pose === clean);
}
function opDeepPatch(base, patch) {
  if (Array.isArray(patch)) return opPoseClone(patch);
  if (patch && typeof patch === 'object') {
    const out = base && typeof base === 'object' && !Array.isArray(base) ? opPoseClone(base) : {};
    for (const k of Object.keys(patch)) {
      if (patch[k] === undefined) continue;
      out[k] = patch[k] && typeof patch[k] === 'object' && !Array.isArray(patch[k]) ? opDeepPatch(out[k], patch[k]) : opPoseClone(patch[k]);
    }
    return out;
  }
  return opPoseClone(patch);
}
function opAnimPatchKey(kind, id, clip, index, patch) {
  const keys = OP_ANIM[kind] && OP_ANIM[kind][id] && OP_ANIM[kind][id][clip];
  if (!keys || !keys[index]) return false;
  keys[index].pose = opDeepPatch(keys[index].pose, patch);
  return true;
}
function opAnimDeleteKey(kind, id, clip, index) {
  const keys = OP_ANIM[kind] && OP_ANIM[kind][id] && OP_ANIM[kind][id][clip];
  if (!keys || !keys[index]) return false;
  if (kind === 'view' || kind === 'world') {
    const t = keys[index].t;
    // Deleting a key that represents a built-in control pose is a real
    // deletion: remember a tombstone so the stock procedural control cannot
    // keep influencing playback, while the remaining effective keys are
    // sampled as the new authored timeline.
    const stockKeys = kind === 'world' ? opStockWorldKeyframes(id, clip) : opStockViewKeyframes(id, clip);
    if (stockKeys.some((k) => Math.abs(k.t - t) < 1e-4)) {
      const bag = OP_DELETED_STOCK[kind] || (OP_DELETED_STOCK[kind] = {});
      const item = bag[id] || (bag[id] = {});
      const deleted = item[clip] || (item[clip] = []);
      if (!deleted.some((x) => Math.abs(x - t) < 1e-4)) deleted.push(t);
      deleted.sort((a, b) => a - b);
    }
  }
  keys.splice(index, 1);
  if (!keys.length) { delete OP_ANIM[kind][id][clip]; if (!Object.keys(OP_ANIM[kind][id]).length) delete OP_ANIM[kind][id]; }
  return true;
}
function opAnimClearClip(kind, id, clip) {
  if (OP_ANIM[kind] && OP_ANIM[kind][id]) {
    delete OP_ANIM[kind][id][clip];
    if (!Object.keys(OP_ANIM[kind][id]).length) delete OP_ANIM[kind][id];
  }
  if ((kind === 'view' || kind === 'world') && OP_DELETED_STOCK[kind] && OP_DELETED_STOCK[kind][id]) {
    delete OP_DELETED_STOCK[kind][id][clip];
    if (!Object.keys(OP_DELETED_STOCK[kind][id]).length) delete OP_DELETED_STOCK[kind][id];
  }
  return true;
}
function opAnimRemoveKeyPart(kind, id, clip, index, key) {
  const keys = OP_ANIM[kind] && OP_ANIM[kind][id] && OP_ANIM[kind][id][clip];
  const k = keys && keys[index];
  if (!k || !k.pose || !k.pose.parts) return false;
  delete k.pose.parts[key];
  return true;
}
function opAnimClipsFor(id) {
  const kind = carryKindForItem(id);
  const names = ['carry_' + kind, 'draw_' + kind];
  if (id === 'rifle' || id === 'uzi') names.push('reload_' + id, 'fire_' + id);
  if (id === 'bow') names.push('bow_draw', 'bow_release');
  if (opToolSwingId(id)) names.push('swing_tool');
  const clips = operatorCharacter && operatorCharacter.clips;
  return [...new Set(names)].filter((n) => !clips || clips.has(n));
}

// ---------------------------------------------------------------------------
// Movable 3D-model pieces. A part key is a node-name prefix (for example
// "SR_Mag" moves the whole rifle magazine family, "SR_Barrel_MuzzleCap" moves
// one piece). Every matching topmost node is transformed rigidly around the
// group's pivot in the model-root frame; p is metres/local units and r is an
// XYZ Euler offset in degrees. '@bow-nock' is the special deforming bowstring
// nock point (p is offset from the rest chord in bow-local units).
// ---------------------------------------------------------------------------
function opPartsSanitize(raw) {
  const out = { view: {}, world: {} };
  if (!raw || typeof raw !== 'object') return out;
  for (const kind of ['view', 'world']) {
    if (!raw[kind] || typeof raw[kind] !== 'object') continue;
    for (const [id, parts] of Object.entries(raw[kind])) {
      if (!ITEMS[id] || ITEMS[id].wearSlot || !parts || typeof parts !== 'object') continue;
      for (const [key, val] of Object.entries(parts)) {
        if (!key || typeof val !== 'object' || !val) continue;
        const p = opFiniteVec3(val.p) || [0, 0, 0], r = opFiniteVec3(val.r) || [0, 0, 0];
        (out[kind][id] || (out[kind][id] = {}))[key] = { p, r };
      }
    }
  }
  return out;
}
function opPartsBase(kind, id) {
  return OP_PARTS[kind] && OP_PARTS[kind][id] ? OP_PARTS[kind][id] : {};
}
function opPartsResolved(kind, id, animPose) {
  const base = opPoseClone(opPartsBase(kind, id));
  if (animPose && animPose.parts && typeof animPose.parts === 'object') return { ...base, ...opPoseClone(animPose.parts) };
  return base;
}
function opPoseSetPart(kind, id, key, patch) {
  if (!ITEMS[id] || ITEMS[id].wearSlot || !key || typeof key !== 'string' || !patch || typeof patch !== 'object') return false;
  if (kind !== 'view' && kind !== 'world') return false;
  const bag = OP_PARTS[kind] || (OP_PARTS[kind] = {});
  const item = bag[id] || (bag[id] = {});
  const cur = item[key] || { p: [0, 0, 0], r: [0, 0, 0] };
  const p = opFiniteVec3(patch.p), r = opFiniteVec3(patch.r);
  if (p) cur.p = p;
  if (r) cur.r = r;
  item[key] = cur;
  return true;
}
function opPoseRemovePart(kind, id, key) {
  if (OP_PARTS[kind] && OP_PARTS[kind][id]) {
    delete OP_PARTS[kind][id][key];
    if (!Object.keys(OP_PARTS[kind][id]).length) delete OP_PARTS[kind][id];
  }
  return true;
}
function opSetBowNockPoint(g, nock) {
  const d = g && g.userData && g.userData.bow;
  if (!d || !d.tipUpper || !d.tipLower) return;
  const UP = new THREE.Vector3(0, 1, 0);
  for (const [mesh, tip] of [[d.stringUpper, d.tipUpper], [d.stringLower, d.tipLower]]) {
    if (!mesh || !tip) continue;
    const dir = nock.clone().sub(tip);
    const len = dir.length();
    if (len < 1e-6) continue;
    mesh.position.copy(tip).add(nock).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
    mesh.scale.set(0.0065 * d.S, len, 0.0065 * d.S);
  }
  d.nockLocal.copy(nock);
}
function opBindParts(root, key) {
  if (!root._opPartBindings) root._opPartBindings = new Map();
  const cache = root._opPartBindings;
  if (cache.has(key)) return cache.get(key);
  const match = (o) => o && typeof o.name === 'string' && (o.name === key || o.name.startsWith(key + '_') || o.name.startsWith(key + ':'));
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const chosen = [];
  root.traverse((o) => {
    if (o === root || !match(o)) return;
    let p = o.parent, nested = false;
    while (p && p !== root) { if (match(p)) { nested = true; break; } p = p.parent; }
    if (!nested) chosen.push(o);
  });
  if (!chosen.length) { cache.set(key, null); return null; }
  const pivot = new THREE.Vector3(), nodes = [];
  for (const o of chosen) {
    const restRoot = new THREE.Matrix4().multiplyMatrices(invRoot, o.matrixWorld);
    const parentRoot = new THREE.Matrix4().multiplyMatrices(invRoot, o.parent.matrixWorld);
    nodes.push({
      node: o, restRoot, parentRestInv: parentRoot.clone().invert(),
      restPos: o.position.clone(), restQuat: o.quaternion.clone(), restScale: o.scale.clone(),
    });
    pivot.add(new THREE.Vector3().setFromMatrixPosition(restRoot));
  }
  pivot.multiplyScalar(1 / nodes.length);
  const binding = { pivot, nodes };
  cache.set(key, binding);
  return binding;
}
function opApplyPartsToModel(root, partsMap) {
  if (!root) return;
  if (!root._opPartTouched) root._opPartTouched = new Set();
  const hadTouched = root._opPartTouched.size > 0;
  for (const rec of root._opPartTouched) {
    rec.node.position.copy(rec.restPos); rec.node.quaternion.copy(rec.restQuat); rec.node.scale.copy(rec.restScale);
  }
  root._opPartTouched.clear();
  const entries = partsMap && typeof partsMap === 'object' ? Object.entries(partsMap) : [];
  let any = false;
  for (const [key, pose] of entries) {
    if (!pose || typeof pose !== 'object') continue;
    const p = opFiniteVec3(pose.p) || [0, 0, 0], r = opFiniteVec3(pose.r) || [0, 0, 0];
    if (p.every((n) => Math.abs(n) < 1e-9) && r.every((n) => Math.abs(n) < 1e-9)) continue;
    any = true;
    if (key === '@bow-nock') {
      const d = root.userData && root.userData.bow;
      if (d && d.nockRest) {
        const n = d.nockRest.clone(); n.x += p[0]; n.y += p[1]; n.z += p[2];
        opSetBowNockPoint(root, n);
      }
      continue;
    }
    const binding = opBindParts(root, key);
    if (!binding) continue;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0], r[1], r[2], 'XYZ'));
    const D = new THREE.Matrix4().makeTranslation(p[0], p[1], p[2])
      .multiply(new THREE.Matrix4().makeTranslation(binding.pivot.x, binding.pivot.y, binding.pivot.z))
      .multiply(new THREE.Matrix4().makeRotationFromQuaternion(q))
      .multiply(new THREE.Matrix4().makeTranslation(-binding.pivot.x, -binding.pivot.y, -binding.pivot.z));
    for (const rec of binding.nodes) {
      const desired = new THREE.Matrix4().multiplyMatrices(D, rec.restRoot);
      const localM = new THREE.Matrix4().multiplyMatrices(rec.parentRestInv, desired);
      localM.decompose(rec.node.position, rec.node.quaternion, rec.node.scale);
      root._opPartTouched.add(rec);
    }
  }
  if (any || hadTouched) root.updateMatrixWorld(true);
}
function opAnimPartGroups(id, kind = 'view') {
  const special = [];
  if (id === 'bow') special.push({ key: '@bow-nock', label: 'Bow string nock — pull point', count: 1 });
  const counts = new Map();
  const collect = (root) => {
    if (!root) return;
    root.traverse((o) => {
      if (o === root || !o.name || typeof o.name !== 'string') return;
      const n = o.name.split(':')[0];
      if (!n || n.length < 2) return;
      const keys = new Set();
      if (n.includes('_')) {
        const tok = n.split('_');
        if (tok.length >= 2) keys.add(tok.slice(0, 2).join('_'));
        if (tok.length >= 3) keys.add(tok.slice(0, 3).join('_'));
      } else keys.add(n);
      for (const k of keys) counts.set(k, (counts.get(k) || 0) + 1);
    });
  };
  if (kind !== 'world') collect(vmMesh);
  collect(OP_HOLD_MASTER[id] || null);
  const groups = [...counts].map(([key, count]) => ({ key, count })).sort((a, b) => a.key.localeCompare(b.key));
  return { special, groups };
}

// ---------------------------------------------------------------------------
// World-avatar held-item tuning. These are the item's grip/attachment values
// used by local third-person preview and remote Operator avatars. We expose
// only item-level placement values here (not clothing or first-person hands).
// ---------------------------------------------------------------------------
function opWorldCfgFor(id) {
  return OP_WORLD_CFG[id] || OP_WORLD_CFG_DEFAULTS[id] || OP_WORLD_DEFAULT;
}
function opWorldCfgClone(id) {
  return opPoseClone(opWorldCfgFor(id));
}
function opWorldSetCfg(id, patch) {
  if (!ITEMS[id] || ITEMS[id].wearSlot || !patch || typeof patch !== 'object') return null;
  const out = opWorldCfgClone(id);
  if (patch.anchor === 'r' || patch.anchor === 'l') out.anchor = patch.anchor;
  for (const k of ['off', 'orient', 'hintR', 'hintL']) {
    const v = opFiniteVec3(patch[k]);
    if (v) out[k] = v;
  }
  if (typeof patch.pitchK === 'number' && Number.isFinite(patch.pitchK)) out.pitchK = Math.max(-2, Math.min(2, patch.pitchK));
  if (typeof patch.palmOffset === 'number' && Number.isFinite(patch.palmOffset)) out.palmOffset = Math.max(0, Math.min(0.25, patch.palmOffset));
  if ('rOrient' in patch) {
    if (typeof patch.rOrient === 'string' && OP_HAND_ORIENT[patch.rOrient]) out.rOrient = patch.rOrient;
    else if (!patch.rOrient) delete out.rOrient;
  }
  if ('lOrient' in patch) {
    if (typeof patch.lOrient === 'string' && OP_HAND_ORIENT[patch.lOrient]) out.lOrient = patch.lOrient;
    else if (!patch.lOrient) delete out.lOrient;
  }
  if ('leftMode' in patch) {
    if (patch.leftMode === 'foregrip' || patch.leftMode === 'bow') {
      out.leftMode = patch.leftMode;
      if (!out.lOrient) out.lOrient = patch.leftMode === 'bow' ? 'bowL' : 'supportL';
      if (patch.leftMode === 'foregrip' && !out.hintL) out.hintL = [-0.74, -0.56, 0.25];
    } else {
      delete out.leftMode;
      delete out.lOrient;
    }
  }
  OP_WORLD_CFG[id] = out;
  return opPoseClone(out);
}
function opWorldResetGrip(id) {
  if (!ITEMS[id] || ITEMS[id].wearSlot) return;
  OP_WORLD_CFG[id] = opPoseClone(OP_WORLD_CFG_DEFAULTS[id] || OP_WORLD_DEFAULT);
}
function opWorldResetItem(id) {
  if (!ITEMS[id] || ITEMS[id].wearSlot) return;
  opWorldResetGrip(id);
  if (OP_ANIM.world && OP_ANIM.world[id]) delete OP_ANIM.world[id];
  if (OP_PARTS.world && OP_PARTS.world[id]) delete OP_PARTS.world[id];
  if (OP_DELETED_STOCK.world && OP_DELETED_STOCK.world[id]) delete OP_DELETED_STOCK.world[id];
}
function opWorldDefaultsAll() {
  for (const [id, cfg] of Object.entries(OP_WORLD_CFG_DEFAULTS)) OP_WORLD_CFG[id] = opPoseClone(cfg);
}

// ---------------------------------------------------------------------------
// Live-game world-model tuning: BlockyPlayer held items.
// Every remote player is a player-models.js BlockyPlayer. Its native box tools,
// bow and authored guns keep their existing props; every other item in the
// canonical ITEMS table is held through the shared held-item builders above,
// mounted on the same right-hand anchor. The editable world-item list is
// derived live from ITEMS, so a newly added item automatically shows up in the
// Pose Editor's WORLD AVATAR selector and in saved/exported overrides.
// These per-item offsets apply to the actual item groups on those avatars.
// ---------------------------------------------------------------------------
const OP_BLOCKY_WORLD_IDS = globalThis.DustRules.holdableItemIds(ITEMS);
const OP_BLOCKY_CFG_DEFAULTS = Object.fromEntries(OP_BLOCKY_WORLD_IDS.map((id) => [id, { off: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] }]));
let OP_BLOCKY_CFG = opPoseClone(OP_BLOCKY_CFG_DEFAULTS);
function opBlockyCfgClone(id) {
  return opPoseClone((OP_BLOCKY_CFG && OP_BLOCKY_CFG[id]) || OP_BLOCKY_CFG_DEFAULTS[id] || { off: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] });
}
function opBlockySetCfg(id, patch) {
  if (!OP_BLOCKY_WORLD_IDS.includes(id) || !patch || typeof patch !== 'object') return null;
  const out = opBlockyCfgClone(id);
  const off = opFiniteVec3(patch.off), rot = opFiniteVec3(patch.rot);
  if (off) out.off = off;
  if (rot) out.rot = rot;
  if (typeof patch.scale === 'number' && Number.isFinite(patch.scale)) out.scale = [patch.scale, patch.scale, patch.scale];
  else {
    const s = opFiniteVec3(patch.scale);
    if (s) out.scale = s.map((n) => Math.max(0.05, Math.min(5, n)));
  }
  OP_BLOCKY_CFG[id] = out;
  return opPoseClone(out);
}
function opBlockyResetGrip(id) {
  if (!OP_BLOCKY_WORLD_IDS.includes(id)) return;
  OP_BLOCKY_CFG[id] = opPoseClone(OP_BLOCKY_CFG_DEFAULTS[id]);
}
function opBlockyResetItem(id) {
  if (!OP_BLOCKY_WORLD_IDS.includes(id)) return;
  opBlockyResetGrip(id);
  if (OP_ANIM.world && OP_ANIM.world[id]) delete OP_ANIM.world[id];
  if (OP_PARTS.world && OP_PARTS.world[id]) delete OP_PARTS.world[id];
  if (OP_DELETED_STOCK.world && OP_DELETED_STOCK.world[id]) delete OP_DELETED_STOCK.world[id];
}
function opBlockyDefaultsAll() {
  OP_BLOCKY_CFG = opPoseClone(OP_BLOCKY_CFG_DEFAULTS);
}
function opBlockyTunerState(id) {
  const idKey = OP_BLOCKY_WORLD_IDS.includes(id) ? id : null;
  return {
    id: idKey,
    cfg: idKey ? opBlockyCfgClone(idKey) : null,
    parts: { world: {} },
    hasLocal: (() => { try { return !!localStorage.getItem(OP_POSE_STORAGE_KEY); } catch (e) { return false; } })(),
    holdables: OP_BLOCKY_WORLD_IDS.slice(),
  };
}
// Called by BlockyPlayer._applyHeldTuning for every world/remote avatar and by
// the Pose Editor's dedicated BlockyPlayer preview. It combines the base grip
// with additive worldOffset keyframes at the active clip/time.
function opBlockyTuningResolve(id, state) {
  if (!OP_BLOCKY_WORLD_IDS.includes(id)) return null;
  const out = opBlockyCfgClone(id);
  const off = out.off.slice(), rot = out.rot.slice(), scale = out.scale.slice();
  const anim = state && state.anim && typeof state.anim === 'object' ? state.anim : null;
  if (anim && typeof anim.action === 'string' && opWorldAnimClips(id).includes(anim.action)) {
    const t = Math.max(0, Math.min(1, Number(anim.t) || 0));
    let pose = null;
    try { pose = opAnimResolve('world', id, anim.action, t); } catch (e) { pose = null; }
    const w = pose && pose.worldOffset;
    if (w) {
      if (Array.isArray(w.p)) { off[0] += Number(w.p[0]) || 0; off[1] += Number(w.p[1]) || 0; off[2] += Number(w.p[2]) || 0; }
      if (Array.isArray(w.r)) { rot[0] += Number(w.r[0]) || 0; rot[1] += Number(w.r[1]) || 0; rot[2] += Number(w.r[2]) || 0; }
      if (Array.isArray(w.s)) { scale[0] += Number(w.s[0]) || 0; scale[1] += Number(w.s[1]) || 0; scale[2] += Number(w.s[2]) || 0; }
    }
  }
  return { off, rot, scale };
}
// Build the real hand-held prop for a canonical item BlockyPlayer has no
// native box model for (materials, consumables, deployables, hammer, ...).
// Reuses the shared Stage-17b held-item masters and returns a fresh clone so
// each avatar owns its own transforms/visibility. No placeholder is invented:
// an item without a real shared model returns null and is simply not held.
function opBlockyBuildHeldModel(id) {
  if (!OP_BLOCKY_WORLD_IDS.includes(id)) return null;
  let proto = null;
  try { proto = opBuildHeldMaster(id); } catch (e) { proto = null; }
  if (!proto) return null;
  const holder = opCloneHeldGroup(proto);
  // Cradle-carried props sit a little forward of the palm (anchor -Z is the
  // camera-facing side with the right arm carrying) so the hand does not hide
  // small models such as cloth/berries. Tuning offsets add on top of this base.
  const raw = holder.userData.mesh;
  if (raw) { raw.position.z -= 0.12; raw.position.y += 0.03; }
  return holder;
}
globalThis.DustWorldItemTuning = { resolve: opBlockyTuningResolve, build: opBlockyBuildHeldModel };

function opApplyPoseOverrides(raw) {
  if (!raw || typeof raw !== 'object') return false;
  let changed = false;
  // Only first-person item data is accepted here. Legacy hand/grip sections
  // (hand, fp, world) from the removed hand editor are ignored on purpose.
  if (raw.viewPose && typeof raw.viewPose === 'object') {
    for (const [id, src] of Object.entries(raw.viewPose)) {
      if (!ITEMS[id] || ITEMS[id].wearSlot || !src || typeof src !== 'object') continue;
      const rest = opViewRest(id), p = opFiniteVec3(src.p), r = opFiniteVec3(src.r);
      if (p) rest.p = p; if (r) rest.r = r; changed = true;
    }
  }
  if (raw.worldCfg && typeof raw.worldCfg === 'object') {
    for (const [id, src] of Object.entries(raw.worldCfg)) {
      if (OP_BLOCKY_WORLD_IDS.includes(id) && src && typeof src === 'object' && opBlockySetCfg(id, src)) changed = true;
    }
  }
  if (raw.anim && typeof raw.anim === 'object') {
    OP_ANIM = opAnimSanitize(raw.anim);
    OP_DELETED_STOCK = opDeletedStockSanitize(raw.anim.deletedStock);
    changed = true;
  }
  if (raw.parts && typeof raw.parts === 'object') { OP_PARTS = opPartsSanitize(raw.parts); changed = true; }
  return changed;
}
function opDeletedStockSanitize(raw) {
  const out = { view: {}, world: {} };
  if (!raw || typeof raw !== 'object') return out;
  for (const kind of ['view', 'world']) {
    if (!raw[kind] || typeof raw[kind] !== 'object') continue;
    for (const [id, clips] of Object.entries(raw[kind])) {
      if (!ITEMS[id] || ITEMS[id].wearSlot || !clips || typeof clips !== 'object') continue;
      for (const [clip, times] of Object.entries(clips)) {
        if (!Array.isArray(times)) continue;
        const clean = [...new Set(times.filter((t) => typeof t === 'number' && Number.isFinite(t)).map((t) => Math.max(0, Math.min(1, t))))].sort((a, b) => a - b);
        if (clean.length) (out[kind][id] || (out[kind][id] = {}))[clip] = clean;
      }
    }
  }
  return out;
}
function opPoseExportConfig() {
  return {
    version: 2, savedAt: new Date().toISOString(),
    viewPose: Object.fromEntries(OP_VIEW_POSE_IDS.map((id) => { const r = opViewRest(id); return [id, { p: r.p.slice(), r: r.r.slice() }]; })),
    anim: {
      view: opPoseClone(OP_ANIM.view || {}),
      world: opPoseClone(OP_ANIM.world || {}),
      deletedStock: { view: opPoseClone(OP_DELETED_STOCK.view || {}), world: opPoseClone(OP_DELETED_STOCK.world || {}) },
    },
    parts: { view: opPoseClone(OP_PARTS.view || {}) },
    worldCfg: Object.fromEntries(OP_BLOCKY_WORLD_IDS.map((id) => [id, opBlockyCfgClone(id)])),
  };
}
function opPoseResetItem(id) {
  if (!ITEMS[id] || ITEMS[id].wearSlot) return;
  if (OP_POSE_DEFAULTS.viewPose[id]) { const rest = opViewRest(id), d = OP_POSE_DEFAULTS.viewPose[id]; rest.p = d.p.slice(); rest.r = d.r.slice(); }
  if (OP_ANIM.view[id]) delete OP_ANIM.view[id];
  if (OP_PARTS.view[id]) delete OP_PARTS.view[id];
  if (OP_DELETED_STOCK.view[id]) delete OP_DELETED_STOCK.view[id];
  opBlockyResetItem(id);
}
function opPoseResetAll() {
  for (const id of OP_VIEW_POSE_IDS) { const rest = opViewRest(id), d = OP_POSE_DEFAULTS.viewPose[id]; rest.p = d.p.slice(); rest.r = d.r.slice(); }
  OP_ANIM = { view: {}, world: {} };
  OP_PARTS = { view: {}, world: {} };
  OP_DELETED_STOCK = { view: {}, world: {} };
  opBlockyDefaultsAll();
}
function opPoseTunerState(id) {
  const idKey = ITEMS[id] && !ITEMS[id].wearSlot ? id : null;
  return {
    id: idKey,
    viewPose: idKey ? { p: opViewRest(idKey).p.slice(), r: opViewRest(idKey).r.slice() } : null,
    parts: { view: opPoseClone((OP_PARTS.view && OP_PARTS.view[idKey]) || {}) },
    hasLocal: (() => { try { return !!localStorage.getItem(OP_POSE_STORAGE_KEY); } catch (e) { return false; } })(),
    holdables: OP_BLOCKY_WORLD_IDS.slice(),
  };
}
function opWorldTunerState(id) {
  const idKey = ITEMS[id] && !ITEMS[id].wearSlot ? id : null;
  return {
    id: idKey,
    cfg: idKey ? opWorldCfgClone(idKey) : null,
    parts: { world: opPoseClone((OP_PARTS.world && OP_PARTS.world[idKey]) || {}) },
    hasLocal: (() => { try { return !!localStorage.getItem(OP_POSE_STORAGE_KEY); } catch (e) { return false; } })(),
    holdables: OP_BLOCKY_WORLD_IDS.slice(),
  };
}
function opPoseSetViewPose(id, patch) {
  if (!ITEMS[id] || ITEMS[id].wearSlot || !patch || typeof patch !== 'object') return false;
  const rest = opViewRest(id);
  const p = opFiniteVec3(patch.p), r = opFiniteVec3(patch.r);
  if (p) rest.p = p;
  if (r) rest.r = r;
  return !!(p || r);
}

// Deterministic first-person item preview used only by pose-tuner.html (and
// the pose probes): the normal game loop is frozen by the caller first.
function opTunerSelect(id) {
  const I = window.__island;
  if (!I || !I.inventory) return null;
  I.inventory.setLocked(true);
  I.operator.setThirdPerson(false);
  I.inventory.slots[24] = { id, count: ITEMS[id] && ITEMS[id].stack > 1 ? 10 : 1 };
  I.inventory.selectHotbar(0);
  for (let i = 0; i < 50; i++) { updateViewmodel(1 / 60); updateOperatorLocal(1 / 60); }
  return { vmId, hasVmMesh: !!vmMesh, state: opPoseTunerState(id) };
}
function opTunerFp() {
  const I = window.__island, O = I.operator;
  O.setThirdPerson(false);
  if (OP_TUNER_BLOCKY) OP_TUNER_BLOCKY.root.visible = false;
  camera.position.set(pos.x, pos.y + operatorEyeHeight(), pos.z);
  camera.rotation.set(pitch, headYaw, 0);
  camera.fov = 72; camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  const forced = OP_TUNER_ACTION && OP_TUNER_ACTION.name ? OP_TUNER_ACTION : null;
  const step = 1 / 60;
  const forcedDraw = !!(forced && /^draw_/.test(forced.name));
  if (!forcedDraw) vmT = 1;
  for (let i = 0; i < 3; i++) {
    if (forcedDraw) {
      // updateViewmodel advances the equip raise and bow return timers itself;
      // pre-compensate its one-step decay so the frozen preview lands exactly
      // on the scrubbed clip time instead of a few frames later.
      vmT = Math.max(-step / 0.22, forced.t - step / 0.22);
    }
    if (forced) {
      if (forced.name === 'bow_release' && typeof BOW !== 'undefined') {
        BOW.returnT = 1 - forced.t + step / BOW.returnTime;
      }
    }
    updateViewmodel(step); updateOperatorLocal(step);
  }
  I.renderer.autoClear = true; I.renderer.render(I.scene, camera);
  if (vmGroup.parent === gunViewCamera) {
    gunViewCamera.aspect = innerWidth / innerHeight; gunViewCamera.updateProjectionMatrix();
    I.renderer.autoClear = false; I.renderer.clearDepth(); I.renderer.render(gunViewScene, gunViewCamera); I.renderer.autoClear = true;
  }
  return { viewmodel: O.viewmodel.state };
}
function opEnsureTunerBlocky() {
  if (OP_TUNER_BLOCKY) return OP_TUNER_BLOCKY;
  if (typeof BlockyPlayer !== 'function') return null;
  OP_TUNER_BLOCKY = new BlockyPlayer({ id: 'pose-tuner-world', name: 'World Avatar', color: '#6f9b83', seed: 3 });
  OP_TUNER_BLOCKY.root.name = 'pose-tuner-blocky-avatar';
  if (OP_TUNER_BLOCKY.nameSprite) OP_TUNER_BLOCKY.nameSprite.visible = false;
  scene.add(OP_TUNER_BLOCKY.root);
  OP_TUNER_BLOCKY.root.visible = false;
  return OP_TUNER_BLOCKY;
}
// Render the real BlockyPlayer used by current main for remote players. This
// is a dedicated inspection actor (the local Operator rig is not shown). The
// camera is a free orbit/pan rig passed in by pose-tuner.js; defaults to a
// close front three-quarter view.
function opTunerWorld(cam) {
  const I = window.__island;
  setOperatorThirdPerson(false);
  if (OP_LOCAL_AVATAR) OP_LOCAL_AVATAR.root.visible = false;
  if (vmGroup) vmGroup.visible = false;
  const actor = opEnsureTunerBlocky();
  if (!actor) return { world: true, avatarModel: null, holder: null };
  const id = OP_BLOCKY_WORLD_IDS.includes(vmId) ? vmId : 'axe';
  const forced = OP_TUNER_ACTION && OP_TUNER_ACTION.name ? OP_TUNER_ACTION : null;
  const clip = forced && opWorldAnimClips(id).includes(forced.name) ? forced.name : '';
  const t = clip ? Math.max(0, Math.min(1, Number(forced.t) || 0)) : 0;
  actor.root.visible = true;
  actor.root.position.copy(pos);
  actor.root.rotation.set(0, 0, 0);
  actor.setTool(id);
  // Reset only transient procedural state so scrubbing is deterministic.
  actor._time = 0.5; actor._move = 0; actor._sprint = 0; actor._airborneBlend = 0;
  actor._bowDraw = 0; actor._gunKick = 0; actor._gunKickVel = 0;
  const st = {
    x: pos.x, y: pos.y, z: pos.z, yaw: 0, headYaw: 0, pitch: 0,
    moving: false, sprinting: false, onGround: true, speed: 0, tool: id,
  };
  if (clip === 'swing_tool') st.swing = { tool: id, t };
  if (clip === 'bow_draw') { actor._bowDraw = t; st.bow = { drawing: true, drawT: t, ready: false }; }
  if (clip === 'bow_release') { actor._bowDraw = 1 - t; st.bow = { drawing: false, drawT: 0, ready: false }; }
  if (clip) st.anim = { action: clip, t, weight: 1 };
  actor.update(0, st);
  actor.root.updateMatrixWorld(true);
  const held = id === 'bow' ? actor.bow : (id === 'rifle' || id === 'uzi' ? actor.guns[id] : actor.tools[id]);
  const c = {
    yaw: cam && Number.isFinite(cam.yaw) ? cam.yaw : Math.PI,
    pitch: cam && Number.isFinite(cam.pitch) ? Math.max(-1.35, Math.min(1.35, cam.pitch)) : 0.16,
    distance: cam && Number.isFinite(cam.distance) ? Math.max(0.45, Math.min(15, cam.distance)) : 2.35,
  };
  const target = cam && Array.isArray(cam.target) && cam.target.length === 3 && cam.target.every(Number.isFinite)
    ? new THREE.Vector3().fromArray(cam.target) : new THREE.Vector3(pos.x, pos.y + 1.02, pos.z);
  c.target = target.toArray();
  camera.aspect = innerWidth / innerHeight; camera.fov = 50; camera.updateProjectionMatrix();
  camera.position.set(
    target.x + Math.sin(c.yaw) * Math.cos(c.pitch) * c.distance,
    target.y + Math.sin(c.pitch) * c.distance,
    target.z + Math.cos(c.yaw) * Math.cos(c.pitch) * c.distance);
  camera.lookAt(target);
  camera.updateMatrixWorld(true);
  I.renderer.autoClear = true; I.renderer.render(I.scene, camera);
  return {
    world: true, id, avatarModel: actor.root.userData.playerModel || 'blocky-voxel-player', avatarId: actor.id,
    clip, time: t, camera: c,
    holder: held ? { position: held.position.toArray(), rotation: held.rotation.toArray().slice(0, 3), scale: held.scale.toArray(), visible: held.visible } : null,
    viewmodelVisible: !!vmMesh && !vmGroup.visible ? false : !!vmGroup.visible,
  };
}
function opTunerSetClip(clipName, t) {
  if (typeof swingT !== 'undefined') { swingT = -1; swingTool = null; }
  if (typeof BOW !== 'undefined') {
    BOW.drawing = false; BOW.drawT = 0; BOW.ready = false; BOW.returnT = 0; BOW.rmbHeld = false;
    // In play the bow consumes a real arrow when RMB starts a pull. The frozen
    // tuner skips gameplay input, so present that same chambered state for its
    // bow_draw preview (and an empty nock for the post-shot release clip).
    BOW.chambered = clipName === 'bow_draw' ? 1 : 0;
  }
  if (typeof GUN !== 'undefined') { GUN.reloading.rifle = null; GUN.reloading.uzi = null; }
  if (typeof OP_CHAR_SHOT !== 'undefined') OP_CHAR_SHOT.active = false;
  OP_TUNER_ACTION = null;
  if (!clipName) return;
  t = Math.max(0, Math.min(1, Number(t) || 0));
  OP_TUNER_ACTION = { name: clipName, t, weight: 1 };
  // Mirror the clip's normalized time into the procedural first-person state
  // that drives the viewmodel's swing/bow/recoil motion; OP_TUNER_ACTION above
  // forces the same clip/time into the held-item animation sampler.
  if (clipName === 'swing_tool') { swingT = t; swingTool = vmId; }
  else if (clipName === 'bow_draw') { BOW.drawing = true; BOW.drawT = t * BOW.drawTime; BOW.ready = t >= 1; BOW.returnT = 0; BOW.rmbHeld = true; }
  else if (clipName === 'bow_release') { BOW.drawing = false; BOW.drawT = 0; BOW.ready = false; BOW.returnT = 1 - t; }
  else if (/^reload_/.test(clipName)) {
    const weapon = clipName.slice(7);
    if (GUN.reloading[weapon] !== undefined) GUN.reloading[weapon] = { weapon, startedAt: performance.now(), durationMs: 1000, remainingMs: 1000 * (1 - t), progress: t };
  } else if (/^fire_/.test(clipName)) {
    GUN.lastWeapon = clipName.slice(5);
  } else if (/^draw_/.test(clipName)) {
    OP_CHAR_EQUIP.id = vmId; OP_CHAR_EQUIP.kind = carryKindForItem(vmId);
    OP_CHAR_EQUIP.t = t * (OP_CHAR_EQUIP.dur || 0.3); OP_CHAR_EQUIP.active = true;
  }
}
// Apply file overrides (assets/operator/operator_grip_overrides.json), then
// per-browser tuning overrides saved by pose-tuner.html (highest priority).
try { if (globalThis.operatorGripOverrides) opApplyPoseOverrides(globalThis.operatorGripOverrides); } catch (e) { console.warn('[Dust] bad pose override file', e); }
try { const _rawLocal = localStorage.getItem(OP_POSE_STORAGE_KEY); if (_rawLocal) opApplyPoseOverrides(JSON.parse(_rawLocal)); } catch (e) { console.warn('[Dust] bad local pose override', e); }

// Pose Editor API. View methods own the first-person item; world methods tune
// the real BlockyPlayer held prop shown for every other player in the live game.
window.__operatorPoseTuner = {
  state: opPoseTunerState,
  worldState: opBlockyTunerState,
  setViewPose: opPoseSetViewPose,
  worldCfg: (id) => opBlockyCfgClone(id),
  worldDefaults: (id) => opPoseClone(OP_BLOCKY_CFG_DEFAULTS[id] || OP_BLOCKY_CFG_DEFAULTS.axe),
  worldHoldables: () => OP_BLOCKY_WORLD_IDS.slice(),
  worldTuning: (id, state) => opBlockyTuningResolve(id, state),
  setWorld: (id, patch) => opBlockySetCfg(id, patch),
  worldSetCfg: (id, patch) => opBlockySetCfg(id, patch),
  resetWorld: (id) => opBlockyResetGrip(id),
  resetItem: opPoseResetItem, resetAll: opPoseResetAll,
  exportConfig: opPoseExportConfig, applyConfig: (raw) => opApplyPoseOverrides(raw),
  saveLocal: () => { localStorage.setItem(OP_POSE_STORAGE_KEY, JSON.stringify(opPoseExportConfig())); return true; },
  clearLocal: () => { localStorage.removeItem(OP_POSE_STORAGE_KEY); return true; },
  animList: (id) => opPoseClone((OP_ANIM.view && OP_ANIM.view[id]) || {}),
  animTimeline: (id, clip) => opAnimTimeline(id, clip),
  animStockPose: (id, clip, t) => opStockViewPose(id, clip, t),
  animStockParts: (id, clip, t) => opStockViewParts(id, clip, t),
  animStockKeyframes: (id, clip) => opPoseClone(opStockViewKeyframes(id, clip)),
  animSeedStock: (id, clip) => opAnimSeedStock(id, clip),
  animDeletedStock: (id, clip) => opPoseClone(opDeletedStockTimes('view', id, clip)),
  animClips: opAnimClipsFor,
  animSnapshot: (id) => opAnimSnapshot('view', id),
  animSetKey: (id, clip, t, pose) => opAnimSetKey('view', id, clip, t, pose),
  animPatchKey: (id, clip, index, patch) => opAnimPatchKey('view', id, clip, index, patch),
  animDeleteKey: (id, clip, index) => opAnimDeleteKey('view', id, clip, index),
  animClearClip: (id, clip) => opAnimClearClip('view', id, clip),
  animRemoveKeyPart: (id, clip, index, key) => opAnimRemoveKeyPart('view', id, clip, index, key),
  animDuration: (clip) => { const c = operatorCharacter && operatorCharacter.clips && operatorCharacter.clips.get(clip); return c ? c.duration : 1; },
  animResolve: (id, clip, t) => opAnimResolve('view', id, clip, t),
  worldAnimList: (id) => opPoseClone((OP_ANIM.world && OP_ANIM.world[id]) || {}),
  worldAnimClips: (id) => opWorldAnimClips(id),
  worldAnimTimeline: (id, clip) => opWorldAnimTimeline(id, clip),
  worldAnimSeedStock: (id, clip) => opWorldAnimSeedStock(id, clip),
  worldAnimSnapshot: (id) => opAnimSnapshot('world', id),
  worldAnimSetKey: (id, clip, t, pose) => opAnimSetKey('world', id, clip, t, pose),
  worldAnimPatchKey: (id, clip, index, patch) => opAnimPatchKey('world', id, clip, index, patch),
  worldAnimDeleteKey: (id, clip, index) => opAnimDeleteKey('world', id, clip, index),
  worldAnimClearClip: (id, clip) => opAnimClearClip('world', id, clip),
  worldAnimRemoveKeyPart: (id, clip, index, key) => opAnimRemoveKeyPart('world', id, clip, index, key),
  worldAnimDeletedStock: (id, clip) => opPoseClone(opDeletedStockTimes('world', id, clip)),
  worldStockParts: () => ({}),
  worldPartGroups: () => ({ special: [], groups: [] }),
  worldAnimResolve: (id, clip, t) => opAnimResolve('world', id, clip, t),
  partGroups: (id) => opAnimPartGroups(id),
  select: opTunerSelect, fp: opTunerFp, world: opTunerWorld, setClip: opTunerSetClip,
  storageKey: OP_POSE_STORAGE_KEY,
};
