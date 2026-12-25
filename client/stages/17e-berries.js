'use strict';
// Dust client stage: red berries on the existing wild foliage bushes (now 2×
// world size). Every berry is a real red icosphere on an actual rendered bush
// vertex, rendered through one instanced draw. Each berry is individually
// picked with E and regrows on its own five-minute clock (room-authoritative
// online, local offline). Locker/mesh hiding is per berry via its matrix.
const { BERRY_REGROW_MS, berryBushBearsFruit } = globalThis.DustRules;
// Keep all six slice indices in every quality mode so multiplayer pick/ripen
// messages stay consistent between a low-end client and a full-detail client.
const BERRY_SLICES_PER_BUSH = 6;
const berryBushes = [];
const berrySlices = [];
const berryGrid = new Map();
const BERRY_GRID_CELL = 4;
const berryCellKey = (x, z) => Math.floor(x / BERRY_GRID_CELL) + ',' + Math.floor(z / BERRY_GRID_CELL);
const berryStats = { bushes: 0, total: 0, picked: 0, regrown: 0, requests: 0 };
let berryMesh = null;
let targetBerry = null;
const lowEndBerryLOD = { enabled: DUST_QUALITY.lowEnd, near: 0, drawn: 0, total: 0, bushesNear: 0, rebuilds: 0 };
const lowEndBerryNear = [];
if (lowEndBerryLOD.enabled) DUST_QUALITY.berryLOD = lowEndBerryLOD;
const _berryDir = new THREE.Vector3(), _berryEye = new THREE.Vector3();

{
  const redMat = new THREE.MeshStandardMaterial({ color: 0xd42f48, roughness: 0.38, metalness: 0, emissive: 0x3d0a12, emissiveIntensity: 0.5 });
  capFog(redMat);
  // Berries live on the detailed 3D bushes. At the exact same cutoff those
  // bushes swap to far billboards (BILLBOARD_DIST, shared with trees), their
  // red fruit must disappear too instead of floating over the sprite LOD.
  // Measure from the PARENT BUSH origin, not the berry's slightly nearer
  // surface position; otherwise fruit would linger for a couple of metres
  // after its bush had already become a billboard. Collapse projected
  // triangles beyond that distance on the GPU, with no per-frame scan of the
  // 70,440 slices. Picked berries already have zero matrices everywhere.
  const berryLodCutoff = `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
	mvPosition = instanceMatrix * mvPosition;
	vec3 berryBushOrigin = ( modelMatrix * vec4( aBerryBushOrigin, 1.0 ) ).xyz;
	// DUST_BERRY_LOD_CUTOFF: no fruit after the foliage billboard swap distance.
	if ( distance( berryBushOrigin, cameraPosition ) > ${BILLBOARD_DIST.toFixed(1)} ) {
		gl_Position = vec4( 0.0, 0.0, 0.0, 1.0 );
	} else {
		mvPosition = modelViewMatrix * mvPosition;
		gl_Position = projectionMatrix * mvPosition;
	}
#else
	mvPosition = modelViewMatrix * mvPosition;
	gl_Position = projectionMatrix * mvPosition;
#endif`;
  const berryPriorCompile = redMat.onBeforeCompile;
  redMat.onBeforeCompile = (shader) => {
    if (berryPriorCompile) berryPriorCompile(shader);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
attribute vec3 aBerryBushOrigin;`);
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', berryLodCutoff);
  };
  redMat.customProgramCacheKey = () => 'dust-berry-lod-cutoff-v1';
  redMat.userData.berryLodCutoff = BILLBOARD_DIST;
  // Four variants × six slices × dozens of bushes; allocate after counting.
  const bushEntries = foliageEntries.filter((e) => e.type === 'bush');
  for (let bi = 0; bi < bushEntries.length; bi++) {
    const e = bushEntries[bi], variant = foliageVariants.find((v) => v.type === 'bush' && v.variant === e.variant);
    if (!variant) continue;
    // Owner decision (Slice D): only every 10th bush bears berries; the rest
    // stay normal rendered foliage bushes (no red slices, no berry entry).
    if (!berryBushBearsFruit(bi)) continue;
    const id = 'berry-' + bi;
    const bush = { id, index: bi, entry: e, berries: [] };
    berryBushes.push(bush);
  }
  berryMesh = new THREE.InstancedMesh(DUST_QUALITY.lowEnd ? new THREE.OctahedronGeometry(1, 0) : new THREE.IcosahedronGeometry(1, 0), redMat, berryBushes.length * BERRY_SLICES_PER_BUSH);
  berryMesh.name = 'bush_berries_instanced';
  berryMesh.frustumCulled = false;
  const berryBushOrigins = new Float32Array(berryBushes.length * BERRY_SLICES_PER_BUSH * 3);
  let instance = 0;
  for (const bush of berryBushes) {
    const e = bush.entry, variant = foliageVariants.find((v) => v.type === 'bush' && v.variant === e.variant);
    const attr = variant.geometry.attributes.position, rng = mulberry32(0xbe22a100 + bush.index * 131);
    const maxY = Math.max(.25, variant.frameH - .06);
    const usedVertices = new Set();
    for (let k = 0; k < BERRY_SLICES_PER_BUSH; k++) {
      let a = null;
      for (let tries = 0; tries < 80; tries++) {
        const vi = Math.floor(rng() * attr.count);
        const x = attr.getX(vi), y = attr.getY(vi), z = attr.getZ(vi);
        if (y < maxY * (.30 + (k % 3) * .12) || y > maxY * .94) continue;
        const key = Math.round(x * 16) + ',' + Math.round(y * 16) + ',' + Math.round(z * 16);
        if (usedVertices.has(key)) continue;
        usedVertices.add(key); a = [x, y, z]; break;
      }
      if (!a) a = [Math.cos(k * 1.7) * .4, maxY * .55, Math.sin(k * 1.7) * .4];
      // Pull slightly outward from the bush centre so each red sphere is
      // visibly seated on, not buried inside, the leaf lobes.
      const dx = a[0], dy = a[1] - variant.frameH * .38, dz = a[2], dl = Math.hypot(dx, dy, dz) || 1;
      const lx = a[0] + dx / dl * .075, ly = a[1] + dy / dl * .075, lz = a[2] + dz / dl * .075;
      const cs = Math.cos(e.yaw), sn = Math.sin(e.yaw), sc = e.scale;
      const pos = new THREE.Vector3(e.x + (lx * cs + lz * sn) * sc, e.y + ly * sc, e.z + (-lx * sn + lz * cs) * sc);
      const radius = (.082 + rng() * .018) * sc;
      const matrix = new THREE.Matrix4().compose(pos, new THREE.Quaternion(), new THREE.Vector3(radius, radius * .95, radius));
      const berry = { id: bush.id, index: k, bush, instance, ripe: true, pickedAt: 0, growAt: 0, radius, matrix, x: pos.x, y: pos.y, z: pos.z };
      bush.berries.push(berry); berrySlices.push(berry);
      const bk = berryCellKey(pos.x, pos.z);
      if (!berryGrid.has(bk)) berryGrid.set(bk, []);
      berryGrid.get(bk).push(berry);
      berryBushOrigins[instance * 3] = e.x; berryBushOrigins[instance * 3 + 1] = e.y; berryBushOrigins[instance * 3 + 2] = e.z;
      berryMesh.setMatrixAt(instance++, matrix);
    }
  }
  berryMesh.instanceMatrix.needsUpdate = true;
  berryMesh.geometry.setAttribute('aBerryBushOrigin', new THREE.InstancedBufferAttribute(berryBushOrigins, 3));
  scene.add(berryMesh);
  berryStats.bushes = berryBushes.length; berryStats.total = berrySlices.length;
  // In low-end mode the mesh count is compacted to near berries by
  // updateLowEndBerryLOD; -1 means "not currently in the draw range".
  if (lowEndBerryLOD.enabled) for (const berry of berrySlices) berry.instance = -1;
}

function setBerrySliceMatrix(berry) {
  if (!berry || !berryMesh) return;
  if (DUST_QUALITY.lowEnd) markLowEndSceneDirty();
  if (DUST_QUALITY.lowEnd && !(berry.instance >= 0)) return;
  berryMesh.setMatrixAt(berry.instance, berry.ripe ? berry.matrix : new THREE.Matrix4().makeScale(0, 0, 0));
  berryMesh.instanceMatrix.needsUpdate = true;
}
const _berryLodZero = new THREE.Matrix4().makeScale(0, 0, 0);
// Low-end berry compaction: the logical six slices per bush and every pick
// index stay untouched (so cross-quality multiplayer messages agree); only
// which berry matrices occupy the InstancedMesh range changes with distance.
// Rebuilt every frame over ~11.7k bushes (cheap distance checks), writing
// only the ~100-200 near berries. The original shader cutoff still collapses
// anything beyond BILLBOARD_DIST inside the 18 m margin.
function updateLowEndBerryLOD() {
  if (!lowEndBerryLOD.enabled || !berryMesh) return;
  const cam = camera.position;
  const near = BILLBOARD_DIST + DUST_QUALITY.foliageNearMargin;
  const near2 = near * near;
  for (const berry of lowEndBerryNear) berry.instance = -1;
  lowEndBerryNear.length = 0;
  let n = 0, bushesNear = 0;
  for (const bush of berryBushes) {
    const e = bush.entry;
    const dx = e.x - cam.x, dz = e.z - cam.z;
    if (dx * dx + dz * dz > near2) continue;
    bushesNear++;
    for (const berry of bush.berries) {
      berry.instance = n;
      lowEndBerryNear.push(berry);
      berryMesh.setMatrixAt(n, berry.ripe ? berry.matrix : _berryLodZero);
      n++;
    }
  }
  berryMesh.count = n;
  berryMesh.instanceMatrix.needsUpdate = true;
  lowEndBerryLOD.near = near;
  lowEndBerryLOD.drawn = n;
  lowEndBerryLOD.bushesNear = bushesNear;
  lowEndBerryLOD.total = berrySlices.length;
  lowEndBerryLOD.rebuilds++;
}
function resetBerryBaseline() {
  for (const b of berrySlices) { b.ripe = true; b.pickedAt = 0; b.growAt = 0; setBerrySliceMatrix(b); }
  berryStats.picked = 0; targetBerry = null;
}
function findBerrySlice(id, index) { const b = berryBushes.find((x) => x.id === id); return b ? b.berries.find((x) => x.index === index) || null : null; }

// Find the nearest ripe red berry around the view ray. Reach is from the eye
// (like dropped items), with a generous view cone for small fruit.
function findBerryUnderView() {
  if (!berryMesh || !berryMesh.visible) return null;
  camera.getWorldDirection(_berryDir);
  _berryEye.set(pos.x, pos.y + EYE_HEIGHT, pos.z);
  let best = null;
  const gx = Math.floor(_berryEye.x / BERRY_GRID_CELL), gz = Math.floor(_berryEye.z / BERRY_GRID_CELL), reachCells = Math.ceil(3.6 / BERRY_GRID_CELL);
  // Query only the few 4 m cells around the player instead of scanning all
  // ~70k berry slices every animation frame.
  for (let dz = -reachCells; dz <= reachCells; dz++) for (let dx = -reachCells; dx <= reachCells; dx++) for (const b of berryGrid.get((gx + dx) + ',' + (gz + dz)) || []) {
    if (!b.ripe) continue;
    const dx = b.x - _berryEye.x, dy = b.y - _berryEye.y, dz = b.z - _berryEye.z, dist = Math.hypot(dx, dy, dz);
    if (dist > 3.6 || dist < 1e-4) continue;
    const dot = (dx * _berryDir.x + dy * _berryDir.y + dz * _berryDir.z) / dist;
    if (dot < .56) continue;
    // Prefer the most centred view angle when several berries are close.
    const score = dist * (1.35 - dot);
    if (!best || score < best.score) { best = { berry: b, score }; }
  }
  return best ? best.berry : null;
}

// Returns true only when this slice was ripe on the receiving client; this
// also makes duplicate/raced broadcasts harmless.
function markBerryPicked(id, index, now = performance.now()) {
  const berry = findBerrySlice(id, index);
  if (!berry || !berry.ripe) return false;
  berry.ripe = false; berry.pickedAt = now; berry.growAt = now + BERRY_REGROW_MS;
  setBerrySliceMatrix(berry); berryStats.picked = berrySlices.filter((b) => !b.ripe).length;
  if (targetBerry === berry) targetBerry = null;
  return true;
}
function ripenBerrySlice(berry) {
  if (!berry || berry.ripe) return false;
  berry.ripe = true; berry.pickedAt = 0; berry.growAt = 0; setBerrySliceMatrix(berry);
  berryStats.regrown++; berryStats.picked = berrySlices.filter((b) => !b.ripe).length; return true;
}

// E pickup. Offline consumes local state immediately; online sends the
// authoritative berry:pick request and the echoed event below grants the item.
function tryPickupBerry() {
  if (!targetBerry || !targetBerry.ripe) targetBerry = findBerryUnderView();
  const berry = targetBerry;
  if (!berry || !berry.ripe) return false;
  if (!inventoryRoomFor('berries', 1)) return false;
  if (MP && MP.online) {
    berryStats.requests++;
    MP.pickBerry(berry.id, berry.index);
    return true;
  }
  if (!markBerryPicked(berry.id, berry.index)) return false;
  addItem('berries', 1); berryStats.requests++;
  return true;
}

function applyBerryPickMessage(msg) {
  if (!msg || typeof msg.id !== 'string') return false;
  const now = performance.now();
  const accepted = markBerryPicked(msg.id, Number(msg.index), now);
  if (!accepted) return false;
  if (MP && msg.by === MP.id && !applyingRemote) addItem('berries', 1);
  if (pickupEl && targetBerry === null) pickupEl.style.display = 'none';
  return true;
}
function applyBerryRipeMessage(msg) {
  if (!msg || typeof msg.id !== 'string' || !Array.isArray(msg.berries)) return false;
  const now = performance.now();
  let any = false;
  for (const index of msg.berries) { if (ripenBerrySlice(findBerrySlice(msg.id, Number(index)))) any = true; }
  return any;
}

// Only offline needs this per-frame clock; online rooms broadcast berry:ripe.
function updateBerries() {
  if (MP && MP.online) return;
  const now = performance.now();
  for (const b of berrySlices) if (!b.ripe && now >= b.growAt) ripenBerrySlice(b);
}

const berryAPI = {
  get bushes() { return berryBushes; }, get slices() { return berrySlices; },
  get stats() { return { ...berryStats, ripe: berrySlices.filter((b) => b.ripe).length, meshInstances: berryMesh ? berryMesh.count : 0, drawCalls: berryMesh ? 1 : 0, slicesPerBush: BERRY_SLICES_PER_BUSH }; },
  get target() { return targetBerry ? targetBerry.id + ':' + targetBerry.index : null; },
  regrowMs: BERRY_REGROW_MS, durationMs: BERRY_REGROW_MS, slicesPerBush: BERRY_SLICES_PER_BUSH,
  lodDistance: BILLBOARD_DIST,
  pick: (id, index) => tryPickupBerryWith(id, index),
  // Deterministic accelerated-clock helper for local/offline verification.
  advance(seconds) { const delta = Math.max(0, Number(seconds) || 0) * 1000; for (const b of berrySlices) if (!b.ripe) b.growAt -= delta; updateBerries(); return berryStats; },
};
function tryPickupBerryWith(id, index) {
  const berry = findBerrySlice(id, index); if (!berry) return false; targetBerry = berry;
  const ok = tryPickupBerry();
  // Online request is asynchronous; do not leave a stale target on next E.
  if (!ok) targetBerry = null;
  return ok;
}
