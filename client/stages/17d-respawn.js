'use strict';
// Dust client stage: per-area resource stewardship. Every initial tree species,
// ore kind and hemp bush contributes to a target for its 450 m map section;
// the initial Perlin-weighted distribution therefore defines normal density
// (dense groves versus clearings). Once a dead slot is at least 60 seconds old,
// understocked sections request a randomly sampled, noise-weighted, green and
// collider/build/player-clear replacement. The room accepts one placement into
// each dead authoritative slot and broadcasts it so every client converges.
const RESPAWN_DELAY_MS = 60000;
const RESPAWN_CELL_SIZE = 450;
const RESPAWN_RETRY_MS = 1800;
const RESPAWN_CHECK_MS = 220;
let respawnClockOffset = 0, respawnNextCheck = 0;
const RESPAWN_TARGETS = new Map();
const RESPAWN_PENDING = new Map();
const RESPAWN_STATS = { sections: 0, requests: 0, replacedTrees: 0, replacedNodes: 0, replacedHemp: 0, failedSamples: 0, last: null };
const respawnNow = () => performance.now() + respawnClockOffset;
const respawnSectionIndex = (v) => Math.floor((v + ISLAND_RADIUS + 1) / RESPAWN_CELL_SIZE);
const respawnSectionKey = (ix, iz) => ix + ',' + iz;
const respawnTargetKey = (category, ix, iz) => category + '|' + ix + ',' + iz;
function respawnAddTarget(category, x, z) {
  const ix = respawnSectionIndex(x), iz = respawnSectionIndex(z), id = respawnTargetKey(category, ix, iz);
  let t = RESPAWN_TARGETS.get(id);
  if (!t) { t = { id, category, ix, iz, target: 0 }; RESPAWN_TARGETS.set(id, t); }
  t.target++;
}
function respawnTreeCategory(tree) { return 'tree:' + tree.sp; }
function respawnNodeCategory(node) { return 'node:' + node.kind; }
for (const t of trees) if (t.state === 'alive') respawnAddTarget(respawnTreeCategory(t), t.base.x, t.base.z);
for (const n of resourceNodes) if (n.alive) respawnAddTarget(respawnNodeCategory(n), n.x, n.z);
for (const b of hempBushes) if (b.alive) respawnAddTarget('hemp', b.x, b.z);
RESPAWN_STATS.sections = RESPAWN_TARGETS.size;

// Patch-biased acceptance: dense Perlin forest/grove patches get high odds,
// clearings much lower odds, never uniform random over a whole section.
function respawnPatchWeight(x, z) {
  const patch = 0.5 + 0.5 * fbm(noiseT, x * 0.006 + 37, z * 0.006 - 19, 2);
  return Math.max(0.02, Math.min(1, 0.10 + 0.90 * patch));
}
function respawnSamplePoint(category, ix, iz) {
  const x0 = -ISLAND_RADIUS - 1 + ix * RESPAWN_CELL_SIZE, z0 = -ISLAND_RADIUS - 1 + iz * RESPAWN_CELL_SIZE;
  const isTree = category.startsWith('tree:'), isNode = category.startsWith('node:'), isHemp = category === 'hemp';
  for (let attempt = 0; attempt < 110; attempt++) {
    const x = x0 + Math.random() * RESPAWN_CELL_SIZE, z = z0 + Math.random() * RESPAWN_CELL_SIZE;
    if (Math.hypot(x, z) > ISLAND_RADIUS - 70 || cabinClears(x, z)) continue;
    const patch = respawnPatchWeight(x, z);
    if (isTree) {
      if (Math.random() > treeEligibility(x, z) * (0.12 + 0.88 * patch)) continue;
      const yy = sampleTerrain(x, z) - 1.0;
      if (!resourceSpotClear(x, z, 0.9)) continue;
      return { x, y: yy, z, yaw: Math.random() * Math.PI * 2 };
    }
    if (isHemp) {
      if (!isGreenGround(x, z, 0.42)) continue;
      // Same patch constants as initial hemp; dense patches respawn readily,
      // clearings only occasionally. Full 0.25..1.0 factor avoids dead zones.
      const hp = 0.5 + 0.5 * fbm(noiseT, x * 0.0056 + 14.2, z * 0.0056 + 5.7, 2);
      if (Math.random() > hp * (0.25 + 0.75 * patch)) continue;
      const sc = 0.78 + Math.random() * 0.42;
      if (!resourceSpotClear(x, z, 0.42 * sc)) continue;
      return { x, y: sampleTerrain(x, z) - 0.025, z, scale: sc, yaw: Math.random() * Math.PI * 2 };
    }
    if (isNode) {
      if (Math.random() > patch) continue;
      if (!isGreenGround(x, z, 0.42)) continue;
      const sc = 0.92 + Math.random() * 0.26;
      if (!resourceSpotClear(x, z, 0.63 * sc)) continue;
      return { x, y: sampleTerrain(x, z), z, scale: sc };
    }
  }
  return null;
}

function respawnApplyTree(msg) {
  const tree = findTreeByNetIndex(Number(msg.i));
  if (!tree || !(msg.x >= -1e6)) return false;
  if (!tree.respawnOriginal) tree.respawnOriginal = { matrix0: tree.matrix0.clone(), base: tree.base.clone(), pivot: tree.pivot.clone(), scale: tree.scale };
  if (tree.col) removeCollider(tree.col);
  const x = Number(msg.x), y = Number(msg.y), z = Number(msg.z), sc = Math.max(0.1, Number(msg.scale) || tree.scale);
  const p = new THREE.Vector3(x, y, z), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Number(msg.yaw) || 0, 0)), s = new THREE.Vector3(sc, sc, sc);
  tree.scale = sc; tree.base.set(x, y, z);
  tree.matrix0.compose(p, q, s); tree.matrix.copy(tree.matrix0);
  tree.pivot.set(x, y + 1.0 + SPECIES[tree.sp].trunkRB * sc, z);
  if (tree.col) { tree.col.x = x; tree.col.z = z; tree.col.r = 0.3 * sc; tree.col.topY = y + 12 * sc; addCollider(tree.col); }
  tree.health = CHOP_HITS; tree.state = 'alive'; tree.fall = null; tree.deadAt = null; tree.goneAt = null;
  for (const d of tree.decals) scene.remove(d.mesh); tree.decals.length = 0;
  tree.mesh.setMatrixAt(tree.inst, tree.matrix0); tree.canopyMesh.setMatrixAt(tree.inst, tree.matrix0);
  tree.mesh.instanceMatrix.needsUpdate = true; tree.canopyMesh.instanceMatrix.needsUpdate = true;
  if (tree.bbMesh) { const up = new THREE.Quaternion(), bm = new THREE.Matrix4(); bm.compose(p, up, s); tree.bbMesh.setMatrixAt(tree.bbInst === undefined ? tree.inst : tree.bbInst, bm); tree.bbMesh.instanceMatrix.needsUpdate = true; }
  if (lowEndForest.enabled) markLowEndSceneDirty();
  return true;
}
function respawnApplyNode(msg) {
  const node = resourceNodes.find((n) => n.id === msg.id);
  if (!node) return false;
  if (!node.respawnOriginal) node.respawnOriginal = { x: node.x, y: node.y, z: node.z, scale: node.scale, radius: node.radius, height: node.height, rotationY: node.mesh.rotation.y };
  if (node.collider && colliders.includes(node.collider)) removeCollider(node.collider);
  const x = Number(msg.x), y = Number(msg.y), z = Number(msg.z), sc = Math.max(0.1, Number(msg.scale) || node.scale), h = RESOURCE_TYPES[node.kind];
  if (!h) return false;
  node.x = x; node.y = y; node.z = z; node.scale = sc; node.radius = 0.63 * sc; node.height = 1.29 * sc;
  node.health = RESOURCE_NODE_HITS; node.maxHealth = RESOURCE_NODE_HITS; node.hitsTaken = 0; node.alive = true; node.collected = {}; node.deadAt = null;
  const mesh = node.mesh; mesh.position.set(x, y + 0.47 * sc, z); mesh.scale.setScalar(sc); mesh.rotation.y = Math.random() * Math.PI * 2; mesh.updateMatrixWorld(true);
  if (!mesh.parent) scene.add(mesh);
  const col = node.collider || { t: 0, x, z, r: node.radius, resource: true };
  const shape = boulderLevels(resourceNodeGeo, mesh.matrixWorld, x, z);
  Object.assign(col, { t: 0, x, z, r: node.radius, topY: y + 1.29 * sc, resource: true, baseY: y, levels: shape.levels, tris: shape.tris });
  node.collider = col; addCollider(col);
  return true;
}
function respawnApplyHemp(msg) {
  const b = hempBushes.find((n) => n.id === msg.id);
  if (!b) return false;
  if (!b.respawnOriginal) b.respawnOriginal = { x: b.x, y: b.y, z: b.z, scale: b.scale, yaw: b.yaw };
  b.x = Number(msg.x); b.y = Number(msg.y); b.z = Number(msg.z); b.scale = Math.max(0.2, Number(msg.scale) || b.scale); b.yaw = Number(msg.yaw) || 0;
  b.alive = true; b.deadAt = null; b.pickedAt = null; delete b.pickedBy;
  b.radius = 0.5 * b.scale; b.height = 1.75 * b.scale;
  setHempBushMatrix(b);
  return true;
}
function respawnClearPending(kind, id) {
  const token = kind === 'tree' ? 't:' + id : kind === 'node' ? 'n:' + id : 'h:' + id;
  RESPAWN_PENDING.delete(token);
}
function respawnNetworkApply(kind, msg) {
  let ok = false;
  if (kind === 'tree') { ok = respawnApplyTree(msg); respawnClearPending('tree', msg.i); if (ok) { RESPAWN_STATS.replacedTrees++; RESPAWN_STATS.last = { kind: 'tree', id: msg.i, x: msg.x, y: msg.y, z: msg.z, at: respawnNow() }; } }
  else if (kind === 'node') { ok = respawnApplyNode(msg); respawnClearPending('node', msg.id); if (ok) { RESPAWN_STATS.replacedNodes++; RESPAWN_STATS.last = { kind: 'node', id: msg.id, x: msg.x, y: msg.y, z: msg.z, at: respawnNow() }; } }
  else if (kind === 'hemp') { ok = respawnApplyHemp(msg); respawnClearPending('hemp', msg.id); if (ok) { RESPAWN_STATS.replacedHemp++; RESPAWN_STATS.last = { kind: 'hemp', id: msg.id, x: msg.x, y: msg.y, z: msg.z, at: respawnNow() }; } }
  return ok;
}
function respawnRequest(kind, payload) {
  if (MP && MP.online) return MP.requestRespawn(kind, payload);
  const msg = { ...payload };
  if (kind === 'tree') msg.i = Number(payload.i);
  return respawnNetworkApply(kind, msg);
}

function respawnTargetsSnapshot() {
  const out = [];
  for (const t of RESPAWN_TARGETS.values()) out.push({ id: t.id, category: t.category, ix: t.ix, iz: t.iz, target: t.target, alive: 0, deficit: t.target });
  return out;
}
function updateRespawn(force = false, onlyCategory = null) {
  const now = respawnNow();
  if (!force && now < respawnNextCheck) return false;
  respawnNextCheck = now + (DUST_QUALITY.lowEnd ? 500 : RESPAWN_CHECK_MS);
  // Low-end fast path: on a fresh/healthy world there is nothing to respawn,
  // yet the full ledger rebuild below walks ~30k entities (3.7-5.1 ms burst
  // every 220 ms measured). A short-circuit existence scan avoids that work
  // until something actually dies; the 60 s respawn delay absorbs the 0.5 s
  // check cadence with no behavioural change.
  if (DUST_QUALITY.lowEnd && !force && !onlyCategory) {
    let anyDead = false;
    for (const t of trees) if (t.state === 'gone') { anyDead = true; break; }
    if (!anyDead) for (const n of resourceNodes) if (!n.alive) { anyDead = true; break; }
    if (!anyDead) for (const b of hempBushes) if (!b.alive) { anyDead = true; break; }
    if (!anyDead) return false;
  }
  // Expire stale client reservations if a request was rejected/raced.
  for (const [token, p] of RESPAWN_PENDING) if (now - p.at > RESPAWN_RETRY_MS) RESPAWN_PENDING.delete(token);
  const targets = new Map();
  // Keep empty/low sections in the ledger too: a section whose last tree or
  // hemp was harvested has no alive entity to discover it from otherwise.
  for (const t of RESPAWN_TARGETS.values()) targets.set(t.id, { id: t.id, category: t.category, ix: t.ix, iz: t.iz, target: t.target, alive: 0 });
  const getT = (category, x, z) => { const ix = respawnSectionIndex(x), iz = respawnSectionIndex(z), id = respawnTargetKey(category, ix, iz); let t = targets.get(id); if (!t) { t = { id, category, ix, iz, target: RESPAWN_TARGETS.get(id)?.target || 0, alive: 0 }; targets.set(id, t); } return t; };
  for (const t of trees) if (t.state === 'alive') getT(respawnTreeCategory(t), t.base.x, t.base.z).alive++;
  for (const n of resourceNodes) if (n.alive) getT(respawnNodeCategory(n), n.x, n.z).alive++;
  for (const b of hempBushes) if (b.alive) getT('hemp', b.x, b.z).alive++;
  const reserved = new Map();
  for (const p of RESPAWN_PENDING.values()) reserved.set(p.targetId, (reserved.get(p.targetId) || 0) + 1);
  const deadTrees = trees.filter((t) => t.state === 'gone' && !RESPAWN_PENDING.has('t:' + t.netIndex) && now - (t.deadAt ?? now) >= RESPAWN_DELAY_MS);
  const deadNodes = resourceNodes.filter((n) => !n.alive && !RESPAWN_PENDING.has('n:' + n.id) && now - (n.deadAt ?? now) >= RESPAWN_DELAY_MS);
  const deadHemp = hempBushes.filter((b) => !b.alive && !RESPAWN_PENDING.has('h:' + b.id) && now - (b.deadAt ?? now) >= RESPAWN_DELAY_MS);
  let sent = 0;
  for (const t of targets.values()) {
    if (onlyCategory && t.category !== onlyCategory) continue;
    if (!t.target || t.alive + (reserved.get(t.id) || 0) >= t.target) continue;
    let point = null, entity = null, kind = null, token = null, payload = null;
    if (t.category.startsWith('tree:')) {
      entity = deadTrees.find((d) => respawnTreeCategory(d) === t.category); if (!entity) continue;
      point = respawnSamplePoint(t.category, t.ix, t.iz); if (!point) { RESPAWN_STATS.failedSamples++; continue; }
      kind = 'tree'; token = 't:' + entity.netIndex; payload = { i: entity.netIndex, x: +point.x.toFixed(4), y: +point.y.toFixed(4), z: +point.z.toFixed(4), scale: +(entity.scale * (0.9 + Math.random() * 0.2)).toFixed(4), yaw: +point.yaw.toFixed(5) };
    } else if (t.category.startsWith('node:')) {
      entity = deadNodes.find((d) => respawnNodeCategory(d) === t.category); if (!entity) continue;
      point = respawnSamplePoint(t.category, t.ix, t.iz); if (!point) { RESPAWN_STATS.failedSamples++; continue; }
      kind = 'node'; token = 'n:' + entity.id; payload = { id: entity.id, type: entity.kind, x: +point.x.toFixed(4), y: +point.y.toFixed(4), z: +point.z.toFixed(4), scale: +point.scale.toFixed(4) };
    } else if (t.category === 'hemp') {
      entity = deadHemp[0]; if (!entity) continue;
      point = respawnSamplePoint('hemp', t.ix, t.iz); if (!point) { RESPAWN_STATS.failedSamples++; continue; }
      kind = 'hemp'; token = 'h:' + entity.id; payload = { id: entity.id, x: +point.x.toFixed(4), y: +point.y.toFixed(4), z: +point.z.toFixed(4), scale: +point.scale.toFixed(4), yaw: +point.yaw.toFixed(5) };
    }
    if (!payload) continue;
    RESPAWN_PENDING.set(token, { at: now, targetId: t.id, kind, payload });
    RESPAWN_STATS.requests++;
    respawnRequest(kind, payload);
    sent++;
  }
  return sent;
}

const respawnAPI = {
  delayMs: RESPAWN_DELAY_MS, cellSize: RESPAWN_CELL_SIZE,
  get stats() { return { ...RESPAWN_STATS }; },
  get pending() { return RESPAWN_PENDING.size; },
  snapshot() {
    // Live counts from current authoritative client world, after applying all
    // received messages; target deficits are derived for diagnostics/tests.
    const counts = new Map();
    const add = (category, x, z) => { const k = respawnTargetKey(category, respawnSectionIndex(x), respawnSectionIndex(z)); counts.set(k, (counts.get(k) || 0) + 1); };
    for (const t of trees) if (t.state === 'alive') add(respawnTreeCategory(t), t.base.x, t.base.z);
    for (const n of resourceNodes) if (n.alive) add(respawnNodeCategory(n), n.x, n.z);
    for (const b of hempBushes) if (b.alive) add('hemp', b.x, b.z);
    return [...RESPAWN_TARGETS.values()].map((t) => ({ id: t.id, category: t.category, ix: t.ix, iz: t.iz, target: t.target, alive: counts.get(t.id) || 0, deficit: Math.max(0, t.target - (counts.get(t.id) || 0)) }));
  },
  advance(seconds) { respawnClockOffset += Math.max(0, Number(seconds) || 0) * 1000; return updateRespawn(true); },
  tick(seconds) { return updateRespawn(true); },
  sample(category, ix, iz) { return respawnSamplePoint(category, ix, iz); },
  isClear(x, z, r) { return !cabinClears(x, z) && resourceSpotClear(x, z, r); },
  registerSpawn(category, x, z) {
    respawnAddTarget(category, x, z);
    RESPAWN_STATS.sections = RESPAWN_TARGETS.size;
  },
  unregisterSpawn(category, x, z) {
    const id = respawnTargetKey(category, respawnSectionIndex(x), respawnSectionIndex(z)), t = RESPAWN_TARGETS.get(id);
    if (!t) return;
    if (--t.target <= 0) RESPAWN_TARGETS.delete(id);
    RESPAWN_STATS.sections = RESPAWN_TARGETS.size;
  },
};
