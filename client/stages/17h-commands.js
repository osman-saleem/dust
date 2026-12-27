'use strict';
// Dust client stage: administrator chat-command effects. Dynamic, persistent
// ore/tree/hemp records materialize into reserved instanced slots and join the
// per-area respawn ledger; /noclip switches the player to collision-free 3D fly.
let noclipEnabled = false;
const NOCLIP = { speed: 12, fastMultiplier: 2.5, verticalSpeed: 9, fastVerticalMultiplier: 2.5 };
// Initial trees have array index == netIndex; chat-spawned trees append to the
// array but retain the room's larger stable index, so network events resolve
// through this helper (fast path for every baseline tree).
function findTreeByNetIndex(i) {
  const n = Number(i);
  if (Number.isSafeInteger(n) && n >= 0 && n < trees.length && trees[n] && trees[n].netIndex === n) return trees[n];
  return trees.find((t) => t.netIndex === n) || null;
}
function setNoclip(on) {
  noclipEnabled = !!on;
  if (noclipEnabled) {
    vel.set(0, 0, 0); onGround = false; landPause = 0; ladderLaunch = false; ladderJumpLatch = false; playerSprinting = false;
    // Invincible inspection: full vitals while flying; survival/damage code is
    // also gated on noclipEnabled (no drain, no exposure, no hits, no falls).
    if (!playerDead) {
      health = 100; hunger = 100; waterLevel = 100;
      if (typeof renderVitals === 'function') renderVitals(false);
      if (typeof MP === 'object' && MP && typeof MP.syncNow === 'function') MP.syncNow();
    }
  }
  document.body.classList.toggle('noclip', noclipEnabled);
  return noclipEnabled;
}
// Called from updatePlayer's input branch before gravity/collision. WASD is
// horizontal relative to body yaw, Space/Ctrl move up/down, Shift multiplies
// both. No collider, ladder, gravity or terrain snap runs here.
function updateNoclipMovement(dt, fwd, strafe) {
  const fast = keys['ShiftLeft'] || keys['ShiftRight'];
  const hSpeed = NOCLIP.speed * (fast ? NOCLIP.fastMultiplier : 1), vSpeed = NOCLIP.verticalSpeed * (fast ? NOCLIP.fastVerticalMultiplier : 1);
  const sy = Math.sin(yaw), cy = Math.cos(yaw);
  let hx = -sy * fwd + cy * strafe, hz = -cy * fwd - sy * strafe;
  const hl = Math.hypot(hx, hz); if (hl > 1) { hx /= hl; hz /= hl; }
  const up = keys['Space'] ? 1 : 0, down = (keys['ControlLeft'] || keys['ControlRight']) ? 1 : 0;
  vel.set(hx * hSpeed, (up - down) * vSpeed, hz * hSpeed);
  const lim = WORLD_SIZE / 2 - 2;
  pos.x = THREE.MathUtils.clamp(pos.x + vel.x * dt, -lim, lim);
  pos.z = THREE.MathUtils.clamp(pos.z + vel.z * dt, -lim, lim);
  pos.y = THREE.MathUtils.clamp(pos.y + vel.y * dt, -80, 2500);
  onGround = false; landPause = 0; playerSprinting = false;
  camera.position.set(pos.x, pos.y + EYE_HEIGHT, pos.z);
  camera.rotation.set(pitch, headYaw, 0);
}

function applyCommandResourceSpawn(msg) {
  if (!msg || typeof msg.id !== 'string' || resourceNodes.some((n) => n.id === msg.id)) return null;
  const kind = msg.type || msg.kind; if (!RESOURCE_TYPES[kind] || !resourceMats[kind]) return null;
  const x = Number(msg.x), y = Number(msg.y), z = Number(msg.z), sc = Math.max(.5, Number(msg.scale) || 1);
  if (![x, y, z].every(Number.isFinite)) return null;
  const mesh = new THREE.Mesh(resourceNodeGeo, resourceMats[kind]);
  mesh.position.set(x, y + .47 * sc, z); mesh.scale.setScalar(sc); mesh.rotation.y = Math.random() * Math.PI * 2;
  mesh.name = 'resource_' + kind + '_' + msg.id; mesh.updateMatrixWorld(true); scene.add(mesh);
  const shape = boulderLevels(resourceNodeGeo, mesh.matrixWorld, x, z);
  const col = { t: 0, x, z, r: .63 * sc, topY: y + 1.29 * sc, resource: true, baseY: y, levels: shape.levels, tris: shape.tris };
  const node = { id: msg.id, type: kind, kind, mesh, collider: col, x, y, z, scale: sc, radius: .63 * sc, height: 1.29 * sc,
    health: RESOURCE_NODE_HITS, maxHealth: RESOURCE_NODE_HITS, alive: true, hitsTaken: 0, rewards: RESOURCE_TYPES[kind].rewards, collected: {}, dynamic: true, spawned: true };
  mesh.userData.resourceNode = node; addCollider(col); resourceNodes.push(node);
  respawnAPI.registerSpawn('node:' + kind, x, z);
  return node;
}

function applyCommandTreeSpawn(msg) {
  if (!msg) return null;
  const i = Number(msg.i); if (!Number.isSafeInteger(i) || findTreeByNetIndex(i)) return null;
  const sp = Number(msg.sp); if (!(sp >= 0 && sp < SPECIES.length)) return null;
  const S = SPECIES[sp]; if (!S.trunkMesh) return null;
  const slot = S.nextTreeSlot; if (slot >= S.baseTreeCount + DYNAMIC_TREE_SLOTS) return null;
  const x = Number(msg.x), y = Number(msg.y), z = Number(msg.z), sc = Math.max(.1, Number(msg.scale) || 1), yaw = Number(msg.yaw) || 0;
  if (![x, y, z, sc].every(Number.isFinite)) return null;
  S.nextTreeSlot = slot + 1;
  const p = new THREE.Vector3(x, y, z), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), sv = new THREE.Vector3(sc, sc, sc), m = new THREE.Matrix4().compose(p, q, sv);
  const col = { t: 0, x, z, r: .3 * sc, topY: y + 12 * sc };
  const tree = { sp, index: slot, inst: slot, bbInst: slot, netIndex: i, matrix0: m.clone(), matrix: m.clone(), base: new THREE.Vector3(x, y, z), scale: sc,
    pivot: new THREE.Vector3(x, y + 1.0 + S.trunkRB * sc, z), health: CHOP_HITS, state: 'alive', fall: null, fallDir: new THREE.Vector3(1, 0, 0), axis: new THREE.Vector3(0, 0, 1), decals: [], col, mesh: S.trunkMesh, canopyMesh: S.canopyMesh, bbMesh: S.bbMesh, dynamic: true, spawned: true };
  trees.push(tree); S.trees.push(tree); treeCount = trees.length; addCollider(col);
  S.trunkMesh.setMatrixAt(slot, m); S.canopyMesh.setMatrixAt(slot, m); S.trunkMesh.instanceMatrix.needsUpdate = true; S.canopyMesh.instanceMatrix.needsUpdate = true;
  if (S.bbMesh) { const bm = new THREE.Matrix4().compose(p, new THREE.Quaternion(), sv); S.bbMesh.setMatrixAt(slot, bm); S.bbMesh.instanceMatrix.needsUpdate = true; }
  if (lowEndForest.enabled) markLowEndSceneDirty();
  respawnAPI.registerSpawn('tree:' + sp, x, z);
  return tree;
}

function applyCommandHempSpawn(msg) {
  if (!msg || typeof msg.id !== 'string' || hempBushes.some((b) => b.id === msg.id)) return null;
  const variant = Math.max(0, Math.min(2, Number(msg.variant) || 0)), mesh = hempVariants[variant]; if (!mesh) return null;
  const slot = mesh.userData.nextSlot; if (slot >= mesh.userData.baseCount + HEMP_DYNAMIC_SLOTS) return null;
  mesh.userData.nextSlot = slot + 1;
  const x = Number(msg.x), y = Number(msg.y), z = Number(msg.z), sc = Math.max(.2, Number(msg.scale) || 1), yaw = Number(msg.yaw) || 0;
  if (![x, y, z, sc].every(Number.isFinite)) return null;
  const b = { id: msg.id, type: 'hemp', x, y, z, scale: sc, yaw, variant, inst: slot, alive: true, radius: .5 * sc, height: 1.75 * sc, reward: HEMP_REWARD, mesh, variantMesh: mesh, dynamic: true, spawned: true };
  hempBushes.push(b); setHempBushMatrix(b); respawnAPI.registerSpawn('hemp', x, z); return b;
}

// Full reset before a welcome/reconnect rebuild: command entities are not part
// of the deterministic baseline; persisted ones are re-created by the snapshot.
function clearCommandSpawnedWorld() {
  for (let i = resourceNodes.length - 1; i >= 0; i--) {
    const n = resourceNodes[i]; if (!n.dynamic) continue;
    if (n.collider && colliders.includes(n.collider)) removeCollider(n.collider);
    if (n.mesh.parent) n.mesh.parent.remove(n.mesh);
    respawnAPI.unregisterSpawn('node:' + n.kind, n.x, n.z); resourceNodes.splice(i, 1);
  }
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = trees.length - 1; i >= 0; i--) {
    const t = trees[i]; if (!t.dynamic) continue;
    const S = SPECIES[t.sp]; if (t.col && colliders.includes(t.col)) removeCollider(t.col);
    S.trunkMesh.setMatrixAt(t.inst, zero); S.canopyMesh.setMatrixAt(t.inst, zero); if (S.bbMesh) S.bbMesh.setMatrixAt(t.bbInst === undefined ? t.inst : t.bbInst, zero);
    S.trunkMesh.instanceMatrix.needsUpdate = true; S.canopyMesh.instanceMatrix.needsUpdate = true; if (S.bbMesh) S.bbMesh.instanceMatrix.needsUpdate = true;
    const si = S.trees.indexOf(t); if (si >= 0) S.trees.splice(si, 1);
    respawnAPI.unregisterSpawn('tree:' + t.sp, t.base.x, t.base.z); trees.splice(i, 1);
  }
  for (const S of SPECIES) if (S.baseTreeCount !== undefined) S.nextTreeSlot = S.baseTreeCount;
  treeCount = trees.length;
  if (lowEndForest.enabled) markLowEndSceneDirty();
  for (let i = hempBushes.length - 1; i >= 0; i--) {
    const b = hempBushes[i]; if (!b.dynamic) continue;
    b.alive = false; setHempBushMatrix(b); respawnAPI.unregisterSpawn('hemp', b.x, b.z); hempBushes.splice(i, 1);
  }
  for (const mesh of hempVariants) if (mesh) mesh.userData.nextSlot = mesh.userData.baseCount;
}

// ---- /give inline item completion and authoritative inventory grant --------
const chatAutocompleteEl = document.getElementById('chat-autocomplete');
const _chatAutoMeasureCtx = document.createElement('canvas').getContext('2d');
const giveAutocompleteState = { active: false, typed: '', suggestion: '', suffix: '', item: null, updates: 0, shown: 0 };
const inventoryGrantState = { applied: 0, rejected: 0, last: null };
function hideGiveAutocomplete() {
  giveAutocompleteState.active = false; giveAutocompleteState.suffix = ''; giveAutocompleteState.item = null;
  if (chatAutocompleteEl) { chatAutocompleteEl.textContent = ''; chatAutocompleteEl.style.display = 'none'; }
  if (chatInputEl) delete chatInputEl.dataset.autocompleteItem;
  return null;
}
function updateGiveAutocomplete() {
  if (!chatInputEl || !chatAutocompleteEl) return null;
  giveAutocompleteState.updates++;
  const raw = chatInputEl.value;
  // The hint only mirrors an insertion at the end. Moving the caret elsewhere
  // or typing anything beyond the item name hides it; the real input value is
  // never modified, so Enter always sends exactly what the player typed.
  if (!chatOpen || chatInputEl.selectionStart !== raw.length || chatInputEl.selectionEnd !== raw.length) return hideGiveAutocomplete();
  const m = /^(\/give[ \t]+)([^\s]*)$/i.exec(raw);
  if (!m || !m[2]) return hideGiveAutocomplete();
  const query = m[2].toLowerCase();
  const item = Object.keys(ITEMS).find((id) => id.startsWith(query) && id.length > query.length);
  if (!item) return hideGiveAutocomplete();
  const suffix = item.slice(query.length);
  const style = getComputedStyle(chatInputEl);
  _chatAutoMeasureCtx.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
  const typedWidth = _chatAutoMeasureCtx.measureText(raw).width;
  chatAutocompleteEl.textContent = suffix;
  chatAutocompleteEl.style.display = 'block';
  chatAutocompleteEl.style.left = Math.max(0, typedWidth - chatInputEl.scrollLeft).toFixed(2) + 'px';
  chatInputEl.dataset.autocompleteItem = item;
  Object.assign(giveAutocompleteState, { active: true, typed: raw, suggestion: raw + suffix, suffix, item });
  giveAutocompleteState.shown++;
  return { typed: raw, suggestion: raw + suffix, suffix, item };
}
if (chatInputEl) {
  chatInputEl.addEventListener('input', updateGiveAutocomplete);
  chatInputEl.addEventListener('keyup', (e) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) updateGiveAutocomplete();
  });
  chatInputEl.addEventListener('click', updateGiveAutocomplete);
  chatInputEl.addEventListener('scroll', updateGiveAutocomplete);
  chatInputEl.addEventListener('blur', hideGiveAutocomplete);
}
// Server `/give` is authoritative: it has already updated the persistent
// profile and sends the final slot/count only to the requesting client. Adopt
// that exact stack (including counts above the ordinary 1,000 cap), repair the
// hand if the selected hotbar slot changed, then stream the new loadout back.
function applyInventoryGrant(msg) {
  const reject = (reason) => { inventoryGrantState.rejected++; inventoryGrantState.last = { ok: false, reason, at: performance.now() }; return false; };
  if (!msg || typeof msg.item !== 'string' || !ITEMS[msg.item]) return reject('unknown_item');
  const count = Number(msg.count), slot = Number(msg.slot);
  if (!Number.isSafeInteger(count) || count <= 0 || count > Number.MAX_SAFE_INTEGER) return reject('invalid_count');
  if (!Number.isInteger(slot) || slot < 0 || slot >= inv.length) return reject('invalid_slot');
  inv[slot] = { id: msg.item, count };
  renderSlots();
  if (slot >= HOTBAR_START && slot - HOTBAR_START === selected) selectHotbar(selected);
  inventoryGrantState.applied++;
  inventoryGrantState.last = { ok: true, item: msg.item, slot, count, at: performance.now() };
  if (MP && MP.online && typeof MP.syncLoadoutNow === 'function') MP.syncLoadoutNow(true);
  return true;
}

const commandAPI = {
  get noclip() { return noclipEnabled; },
  get noclipConfig() { return { ...NOCLIP }; },
  get dynamicCounts() { return { nodes: resourceNodes.filter((n) => n.dynamic).length, trees: trees.filter((t) => t.dynamic).length, hemp: hempBushes.filter((b) => b.dynamic).length }; },
  get autocomplete() { return { ...giveAutocompleteState }; },
  get inventoryGrants() { return { ...inventoryGrantState }; },
  setNoclip,
  spawnResource: applyCommandResourceSpawn, spawnTree: applyCommandTreeSpawn, spawnHemp: applyCommandHempSpawn,
};
