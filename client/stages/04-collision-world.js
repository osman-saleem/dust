'use strict';
// Dust client stage: Short grass carpet, collision footprints/hulls, fallen-wood generation, cell-bucketed collision grid and collision resolution data.
// Loaded in manifest order by client/boot.js as a classic script so stages share
// the same global lexical environment. See client/README.md before editing.
// ---------------- Short grass carpet (transient, player-local) ----------------
// A dense carpet of tiny grass tufts that only exists in a radius around the
// player. It is not stored in the world/save data: tufts are derived on the
// fly from deterministic world-space hashes in the local ring, written into
// one reusable InstancedMesh, and discarded again as the player walks away.
// A vertex shader supplies the gentle wind sway; distance fade uses a
// smoothstep plus ordered dithering so the outer cutoff is a soft dissolve,
// never a hard circular boundary, and geometry past fadeEnd is discarded.
const SHORT_GRASS = DUST_QUALITY.lowEnd ? {
  // Low-end: a tighter, sparser local carpet with far fewer blades per tuft.
  // It keeps the same wind/fade shader and remains a single instanced draw.
  capacity: 8000,
  spacing: 0.48,
  accept: 0.62,
  fadeStart: 14.0,
  fadeEnd: 24.0,
  regenStep: 4.0,
  padding: 4.4,
  tuftHeight: 0.30,
  windAmp: 0.058,
  windSpeed: 1.9,
} : {
  capacity: 42000,      // reusable instance slots (nothing is saved to the map)
  spacing: 0.32,        // metres between potential tuft sites
  accept: 0.68,         // fraction of lattice sites that grow a tuft
  fadeStart: 23.0,      // metres from player where the soft distance fade begins
  fadeEnd: 34.0,        // metres: at/after this the shader discards every fragment
  regenStep: 3.0,       // rebuild the local instance list after moving this far (half the old CPU spikes)
  padding: 4.4,         // extra rebuilt ring beyond fadeEnd covers the longer step with the same fadeEnd
  tuftHeight: 0.30,     // model height used by the wind bend normalisation
  windAmp: 0.058,       // metres of tip sway at full strength
  windSpeed: 1.9,       // base phase speed
};
const shortGrassUniforms = {
  uGrassTime: { value: 0 },
  uGrassCenter: { value: new THREE.Vector3() },
  uGrassFadeStart: { value: SHORT_GRASS.fadeStart },
  uGrassFadeEnd: { value: SHORT_GRASS.fadeEnd },
  uGrassWind: { value: SHORT_GRASS.windAmp },
};
const shortGrass = { mesh: null, regenCenter: new THREE.Vector2(1e9, 1e9), regenCount: 0, lastRebuildMs: 0, lastCandidateCount: 0, lastTintSeed: 0 };

// One tuft: 8 short tapered blades with a 3-segment gentle outward arc and a
// per-vertex colour gradient (dark rooted bases -> sunlit yellow-green tips).
const shortGrassGeometry = (() => {
  const pos = [], col = [], nrm = [];
  const rng = mulberry32(0x52107a55);
  const blades = DUST_QUALITY.lowEnd ? 4 : 8, segs = DUST_QUALITY.lowEnd ? 2 : 3;
  const dark = [0.145, 0.27, 0.078], light = [0.43, 0.65, 0.225];
  for (let b = 0; b < blades; b++) {
    const ang = (b / blades) * Math.PI * 2 + (rng() - 0.5) * 0.9;
    const rad = 0.035 + rng() * 0.115;
    const bx = Math.cos(ang) * rad, bz = Math.sin(ang) * rad;
    const h = 0.15 + rng() * 0.14;
    const bend = 0.035 + rng() * 0.09;
    const dirx = Math.cos(ang), dirz = Math.sin(ang);
    // Tangent of the blade ribbon, plus a little twist around the centreline.
    const tw = (rng() - 0.5) * 0.9;
    const sx = Math.cos(ang + Math.PI / 2 + tw), sz = Math.sin(ang + Math.PI / 2 + tw);
    const wBase = 0.022 + rng() * 0.017;
    const P = (t) => [bx + dirx * bend * t * t, h * t, bz + dirz * bend * t * t];
    const C = (t) => [dark[0] + (light[0] - dark[0]) * t, dark[1] + (light[1] - dark[1]) * t, dark[2] + (light[2] - dark[2]) * t];
    const N = (() => { const nx = dirx * 0.22, ny = 0.95, nz = dirz * 0.22, l = Math.hypot(nx, ny, nz); return [nx / l, ny / l, nz / l]; })();
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs, t1 = (s + 1) / segs;
      const p0 = P(t0), p1 = P(t1), c0 = C(t0), c1 = C(t1);
      const w0 = wBase * Math.pow(1 - t0, 0.75) + 0.0012, w1 = wBase * Math.pow(1 - t1, 0.75) + 0.0012;
      const a = [p0[0] - sx * w0, p0[1], p0[2] - sz * w0];
      const bb = [p0[0] + sx * w0, p0[1], p0[2] + sz * w0];
      const c = [p1[0] - sx * w1, p1[1], p1[2] - sz * w1];
      const d = [p1[0] + sx * w1, p1[1], p1[2] + sz * w1];
      for (const [v, cc] of [[a, c0], [bb, c0], [c, c1], [bb, c0], [d, c1], [c, c1]]) { pos.push(v[0], v[1], v[2]); col.push(cc[0], cc[1], cc[2]); nrm.push(N[0], N[1], N[2]); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return g;
})();
const shortGrassMat = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide });
capFog(shortGrassMat);
shortGrassMat.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, shortGrassUniforms);
  shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
uniform float uGrassTime;
uniform vec3 uGrassCenter;
uniform float uGrassFadeStart;
uniform float uGrassFadeEnd;
uniform float uGrassWind;
varying float vGrassFade;`);
  shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  vec4 sgInst = instanceMatrix * mvPosition;
  vec3 sgOrigin = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
#else
  vec4 sgInst = mvPosition;
  vec3 sgOrigin = ( modelMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
#endif
vec4 sgWorld = modelMatrix * sgInst;
float sgDist = distance( sgOrigin.xz, uGrassCenter.xz );
vGrassFade = 1.0 - smoothstep( uGrassFadeStart, uGrassFadeEnd, sgDist );
// Soft breeze: layered travelling waves bend each blade more toward its tip.
float sgHt = clamp( position.y / ${SHORT_GRASS.tuftHeight.toFixed(3)}, 0.0, 1.5 );
float sgPhase = sgWorld.x * 0.41 + sgWorld.z * 0.33;
float sgWave = sin( sgPhase + uGrassTime * 1.9 ) * 0.62
             + sin( sgPhase * 2.31 + uGrassTime * 3.1 ) * 0.24
             + sin( sgPhase * 0.57 - uGrassTime * 1.2 ) * 0.34;
float sgBend = sgHt * sgHt * uGrassWind * ( 0.48 + sgWave );
sgWorld.x += sgBend;
sgWorld.z += sgBend * 0.52;
mvPosition = viewMatrix * sgWorld;
gl_Position = projectionMatrix * mvPosition;
`);
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
varying float vGrassFade;`);
  shader.fragmentShader = shader.fragmentShader.replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
if ( vGrassFade < 0.999 ) {
  // Screen-space ordered dither dissolves density smoothly with distance.
  float sgDither = fract( sin( dot( floor( gl_FragCoord.xy ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
  if ( sgDither > vGrassFade ) discard;
}`);
};
// The vertex normals above are already sky-biased per blade. Prevent the
// built-in double-sided normal flip from turning reversed blades downward
// (the dark-back-face bug); both faces now receive the same soft ambient/sun.
patchGrassSoftNormals(shortGrassMat, 'short-grass-wind-fade-softnormals-v2');
{
  shortGrass.mesh = new THREE.InstancedMesh(shortGrassGeometry, shortGrassMat, SHORT_GRASS.capacity);
  shortGrass.mesh.name = 'short_grass_instances';
  shortGrass.mesh.count = 0;
  shortGrass.mesh.frustumCulled = false; // instances surround the player; no saved bounds
  shortGrass.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  shortGrass.mesh.userData.shortGrass = true;
  scene.add(shortGrass.mesh);
}
function shortGrassHash(ix, iz, salt) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iz | 0, 668265263) ^ Math.imul((salt | 0) + 1, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const _sgM = new THREE.Matrix4(), _sgQ = new THREE.Quaternion(), _sgP = new THREE.Vector3(), _sgS = new THREE.Vector3();
const _sgColor = new THREE.Color(), _sgYAxis = new THREE.Vector3(0, 1, 0);
function rebuildShortGrass(cx, cz) {
  const t0 = performance.now();
  const mesh = shortGrass.mesh, cap = SHORT_GRASS.capacity, step = SHORT_GRASS.spacing;
  const R = SHORT_GRASS.fadeEnd + SHORT_GRASS.padding, R2 = R * R;
  const cand = Math.ceil(R / step), cix = Math.floor(cx / step), ciz = Math.floor(cz / step);
  let n = 0, tried = 0;
  outer: for (let ix = cix - cand; ix <= cix + cand; ix++) {
    for (let iz = ciz - cand; iz <= ciz + cand; iz++) {
      tried++;
      if (shortGrassHash(ix, iz, 11) >= SHORT_GRASS.accept) continue;
      const jx = shortGrassHash(ix, iz, 23), jz = shortGrassHash(ix, iz, 37);
      const x = (ix + 0.12 + jx * 0.76) * step, z = (iz + 0.12 + jz * 0.76) * step;
      const dx = x - cx, dz = z - cz;
      if (dx * dx + dz * dz > R2) continue;
      if (!isGreenGround(x, z, 0.42)) continue;
      const h = sampleTerrain(x, z);
      // Do not poke through solid cabin / foundation / floor surfaces above terrain.
      if (groundAt(x, z) > h + 0.02) continue;
      if (n >= cap) break outer;
      const rot = shortGrassHash(ix, iz, 53) * Math.PI * 2;
      const s = 0.78 + shortGrassHash(ix, iz, 71) * 0.58;
      const sy = s * (0.82 + shortGrassHash(ix, iz, 83) * 0.47);
      _sgQ.setFromAxisAngle(_sgYAxis, rot);
      _sgP.set(x, h - 0.008, z); _sgS.set(s, sy, s);
      _sgM.compose(_sgP, _sgQ, _sgS);
      _sgM.toArray(mesh.instanceMatrix.array, n * 16);
      // Per-tuft tint multiplier (slight yellow-green to blue-green range).
      const tint = shortGrassHash(ix, iz, 97);
      _sgColor.setRGB(0.78 + tint * 0.30, 0.86 + tint * 0.22, 0.76 + (1 - tint) * 0.24);
      mesh.setColorAt(n, _sgColor);
      n++;
    }
  }
  mesh.count = n;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  shortGrass.regenCenter.set(cx, cz);
  shortGrass.regenCount++;
  shortGrass.lastCandidateCount = tried;
  shortGrass.lastRebuildMs = performance.now() - t0;
}
function updateShortGrass(dt) {
  shortGrassUniforms.uGrassTime.value += dt;
  shortGrassUniforms.uGrassCenter.value.set(pos.x, pos.y, pos.z);
  const dx = pos.x - shortGrass.regenCenter.x, dz = pos.z - shortGrass.regenCenter.y;
  if (shortGrass.regenCount === 0 || dx * dx + dz * dz > SHORT_GRASS.regenStep * SHORT_GRASS.regenStep) rebuildShortGrass(pos.x, pos.z);
}
const shortGrassAPI = {
  get config() { return { ...SHORT_GRASS }; },
  get uniforms() { return { time: shortGrassUniforms.uGrassTime.value, center: shortGrassUniforms.uGrassCenter.value.toArray(), fadeStart: shortGrassUniforms.uGrassFadeStart.value, fadeEnd: shortGrassUniforms.uGrassFadeEnd.value, wind: shortGrassUniforms.uGrassWind.value }; },
  get totalInstances() { return shortGrass.mesh.count; },
  get maxInstances() { return SHORT_GRASS.capacity; },
  get visibleInstances() {
    let n = 0; const a = shortGrass.mesh.instanceMatrix.array, p = shortGrassUniforms.uGrassCenter.value, end2 = SHORT_GRASS.fadeEnd * SHORT_GRASS.fadeEnd;
    for (let i = 0; i < shortGrass.mesh.count; i++) { const dx = a[i * 16 + 12] - p.x, dz = a[i * 16 + 14] - p.z; if (dx * dx + dz * dz < end2) n++; }
    return n;
  },
  get regenCount() { return shortGrass.regenCount; },
  get regenCenter() { return shortGrass.regenCenter.toArray(); },
  get lastRebuildMs() { return shortGrass.lastRebuildMs; },
  get lastCandidateCount() { return shortGrass.lastCandidateCount; },
  get persistedOnMap() { return false; },
  get shaderPatched() { return typeof shortGrassMat.onBeforeCompile === 'function' && !!shortGrassMat.customProgramCacheKey; },
  get meshInScene() { return !!shortGrass.mesh.parent; },
  get meshName() { return shortGrass.mesh.name; },
  get fade() { const s = SHORT_GRASS; return { mode: 'smoothstep + screen-space ordered dither dissolve', formula: 'fade = 1 - smoothstep(fadeStart, fadeEnd, distance(player.xz, tuft.xz))', hardCutoffAtOrBeyond: 'fadeEnd', continuous: true, start: s.fadeStart, end: s.fadeEnd }; },
  get sway() { return { vertexShader: true, amplitudeMetres: SHORT_GRASS.windAmp, baseSpeed: SHORT_GRASS.windSpeed, formula: 'tip bend = (localY/tuftHeight)^2 * windAmp * (0.48 + layered travelling sine waves of world xz and uGrassTime)', uniform: 'uGrassTime' }; },
  // CPU mirror of the smooth fade curve for verification.
  fadeAt(distance) { const t = Math.min(1, Math.max(0, (distance - SHORT_GRASS.fadeStart) / (SHORT_GRASS.fadeEnd - SHORT_GRASS.fadeStart))); return 1 - t * t * (3 - 2 * t); },
  rebuildNow() { rebuildShortGrass(pos.x, pos.z); return shortGrass.mesh.count; },
};

// ---------------- Collision footprints ----------------
// Every collider is built from convex polygons in XZ (CCW), so what blocks is
// the shape the player sees rather than a circle or capsule that only roughly
// encloses it: one footprint for a fallen log, one cross-section per sampled
// world height for a boulder.
let boulderCount = 0;
let boulderPositions = [];

// Convex hull of a point cloud in XZ (Andrew's monotone chain), CCW.
function hullXZ(pts) {
  if (pts.length < 3) return [];
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], pts[i]) <= 0) upper.pop();
    upper.push(pts[i]);
  }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  if (hull.length < 3) return [];
  // Guarantee CCW so the resolve code's outward normals hold.
  let area = 0;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  if (area < 0) hull.reverse();
  return hull;
}

// Flatten a geometry's world-space triangles for exact vertical surface
// queries (walking on rocks and fallen trunks). Positions are baked through
// the instance matrix, so each gameplay query is just a small triangle scan.
function worldTriangles(geo, mtx) {
  const pos = geo.attributes.position, index = geo.index, n = pos.count;
  const count = index ? index.count / 3 : Math.floor(n / 3);
  const out = new Float32Array(count * 9);
  const e = mtx.elements;
  let o = 0;
  for (let t = 0; t < count; t++) {
    for (let k = 0; k < 3; k++) {
      const vi = index ? index.getX(t * 3 + k) : t * 3 + k;
      const x = pos.getX(vi), y = pos.getY(vi), z = pos.getZ(vi);
      out[o++] = e[0] * x + e[4] * y + e[8] * z + e[12];
      out[o++] = e[1] * x + e[5] * y + e[9] * z + e[13];
      out[o++] = e[2] * x + e[6] * y + e[10] * z + e[14];
    }
  }
  return out;
}

// A boulder is not one footprint. Its silhouette shrinks and flares with
// height, and on a slope the part the player's body meets sits at a different
// world height on each side, so a single projection either blocks at the
// buried waist or lets the body sink into the visible bulge. Instead, store
// the rock's horizontal cross-section at a series of world heights and resolve
// at run time against only the cross-sections inside the player's 1.8 m body
// band. Heights are absolute, so this is exact across slopes and never goes
// below the feet into buried rock. Cross-sections only need to cover heights
// the player can stand or jump to near the rock, not the rock's full height.
const ROCK_LEVEL = 0.4;
function boulderLevels(geo, mtx, cx, cz) {
  const pos = geo.attributes.position;
  const index = geo.index;
  const n = pos.count;
  const e = mtx.elements;
  const wx = new Float32Array(n), wy = new Float32Array(n), wz = new Float32Array(n);
  let yMin = Infinity, yMax = -Infinity, rMax = 0;
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const X = e[0] * x + e[4] * y + e[8] * z + e[12];
    const Y = e[1] * x + e[5] * y + e[9] * z + e[13];
    const Z = e[2] * x + e[6] * y + e[10] * z + e[14];
    wx[i] = X; wy[i] = Y; wz[i] = Z;
    if (Y < yMin) yMin = Y;
    if (Y > yMax) yMax = Y;
    const r = Math.hypot(X - cx, Z - cz);
    if (r > rMax) rMax = r;
  }
  const triCount = index ? index.count / 3 : Math.floor(n / 3);
  const tris = new Float32Array(triCount * 9);
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const vi = index ? index.getX(t * 3 + k) : t * 3 + k;
      const o = (t * 3 + k) * 3;
      tris[o] = wx[vi]; tris[o + 1] = wy[vi]; tris[o + 2] = wz[vi];
    }
  }

  // Terrain the player can occupy around the rock, plus the body height and
  // the jump apex; levels outside this band of world heights can never be hit.
  let gLo = Infinity, gHi = -Infinity;
  for (let ring = 0; ring <= 1; ring++) {
    const rad = ring ? rMax : rMax * 0.55;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const h = sampleTerrain(cx + Math.cos(a) * rad, cz + Math.sin(a) * rad);
      if (h < gLo) gLo = h;
      if (h > gHi) gHi = h;
    }
  }
  const yStart = Math.max(yMin, gLo - 0.6);
  const yStop = Math.min(yMax, gHi + PLAYER_HEIGHT + JUMP_HEIGHT + 0.5);
  if (!(yStop - yStart > 0.1)) return { levels: [], tris };
  const nL = Math.floor((yStop - yStart) / ROCK_LEVEL) + 1;
  const buckets = Array.from({ length: nL }, () => []);

  const V = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let t = 0; t < triCount; t++) {
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < 3; k++) {
      const vi = index ? index.getX(t * 3 + k) : t * 3 + k;
      V[k][0] = wx[vi]; V[k][1] = wy[vi]; V[k][2] = wz[vi];
      if (V[k][1] < lo) lo = V[k][1];
      if (V[k][1] > hi) hi = V[k][1];
    }
    const s0 = Math.max(0, Math.ceil((lo - yStart) / ROCK_LEVEL));
    const s1 = Math.min(nL - 1, Math.floor((hi - yStart) / ROCK_LEVEL));
    for (let s = s0; s <= s1; s++) {
      const y = yStart + s * ROCK_LEVEL;
      const bucket = buckets[s];
      for (let e2 = 0; e2 < 3; e2++) {
        const p = V[e2], q = V[(e2 + 1) % 3];
        const dy = q[1] - p[1];
        if (dy === 0) continue;
        const u = (y - p[1]) / dy;
        if (u >= 0 && u <= 1) bucket.push([p[0] + (q[0] - p[0]) * u, p[2] + (q[2] - p[2]) * u]);
      }
    }
  }

  const levels = [];
  for (let s = 0; s < nL; s++) {
    const hull = hullXZ(buckets[s]);
    if (hull.length >= 3) levels.push({ y: yStart + s * ROCK_LEVEL, poly: hull });
  }
  return { levels, tris };
}

// Footprint of a fallen log: the horizontal projection of a tilted cylinder.
// That is a tapered rectangle with elliptical end caps, not a capsule — a
// capsule rounds the flat cut ends and blocks up to a full radius past them,
// which on a 36 m trunk with a 6 m girth is metres of invisible wall.
function logFootprint(cx, cz, hx, hz, slope, hl, r0, r1) {
  const k = Math.sqrt(1 + slope * slope);
  const hlx = hl / k;              // half-length of the centreline on the ground
  // The projected end cap protrudes by |slope| * radius / k along the axis
  // whichever way the trunk tilts, so take the magnitude.
  const a0 = Math.abs(r0 * slope / k);
  const a1 = Math.abs(r1 * slope / k);
  const nx = -hz, nz = hx;
  const pts = [];
  const push = (u, v) => pts.push([cx + hx * u + nx * v, cz + hz * u + nz * v]);
  for (let i = 0; i <= 4; i++) {   // thick end cap, -u side
    const phi = -Math.PI / 2 + (i / 4) * Math.PI;
    push(-hlx - a0 * Math.cos(phi), r0 * Math.sin(phi));
  }
  for (let i = 0; i <= 4; i++) {   // thin end cap, +u side
    const phi = Math.PI / 2 - (i / 4) * Math.PI;
    push(hlx + a1 * Math.cos(phi), r1 * Math.sin(phi));
  }
  return hullXZ(pts);
}

{
  // Position-hash so coincident vertices of a non-indexed polyhedron get the
  // same displacement; an RNG sequence per vertex would tear the mesh open.
  const rockGeos = [
    new THREE.IcosahedronGeometry(8.6, 1),   // ~40 m block after 2x scale
    new THREE.DodecahedronGeometry(4.6, 0), // ~19 m chunk after 2x scale
    new THREE.IcosahedronGeometry(1.9, 0),  // ~10 m stone after 2x scale
  ];
  const rockSizes = [40, 19, 10]; // nominal heights, used for burying bases
  const rockSeeds = [71, 82, 93];
  const vhash = (x, y, z, s) => {
    const h = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + s * 61.7) * 43758.5453;
    return h - Math.floor(h);
  };
  rockGeos.forEach((geo, i) => {
    const pos = geo.attributes.position;
    const stretch = [1.25, 1.0, 1.35][i];
    for (let v = 0; v < pos.count; v++) {
      const x = Math.round(pos.getX(v) * 1000) / 1000;
      const y = Math.round(pos.getY(v) * 1000) / 1000;
      const z = Math.round(pos.getZ(v) * 1000) / 1000;
      const dx = 1 + (vhash(x, y, z, rockSeeds[i]) - 0.5) * 0.44;
      const dy = 1 + (vhash(x + 0.5, y + 0.5, z + 0.5, rockSeeds[i]) - 0.5) * 0.44;
      const dz = 1 + (vhash(x - 0.5, y - 0.5, z - 0.5, rockSeeds[i]) - 0.5) * 0.44;
      pos.setXYZ(v, pos.getX(v) * dx, pos.getY(v) * dy * stretch, pos.getZ(v) * dz);
    }
    geo.computeVertexNormals(); // non-indexed polyhedra: face normals, faceted look
  });
  const rockMat = new THREE.MeshStandardMaterial({
    color: 0x777168, roughness: 1, metalness: 0, flatShading: true
  });
  capFog(rockMat);

  // Solve the lattice spacing so the expected count lands near 3x the old
  // one-per-50-trees rate: cells accept with probability zone*eligibility, so
  // count = area/s^2 times the mean of that product, giving s = sqrt(area*mean/target).
  const target = Math.max(1, Math.round(treeCount * 3 / 50));
  let sumZE = 0;
  const est = 96;
  const estStep = (2 * PR) / est;
  for (let x = -PR; x <= PR; x += estStep) {
    for (let z = -PR; z <= PR; z += estStep) {
      sumZE += gridAt(pZone, x, z) * boulderEligibility(x, z);
    }
  }
  const meanZE = sumZE / ((est + 1) * (est + 1));
  const bSpacing = Number.isFinite(meanZE) && meanZE > 1e-4
    ? Math.min(Math.max(Math.sqrt((2 * PR * (2 * PR)) * meanZE / target), 25), 500)
    : 200;
  treeDebug = { ...treeDebug, bSpacing, meanZE };

  const rockRng = mulberry32(5150);
  const perModel = [[], [], []];
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const v3 = new THREE.Vector3();
  for (let x = -PR; x <= PR; x += bSpacing) {
    for (let z = -PR; z <= PR; z += bSpacing) {
      const px = x + (rockRng() - 0.5) * 0.8 * bSpacing;
      const pz = z + (rockRng() - 0.5) * 0.8 * bSpacing;
      if (cabinClears(px, pz)) continue; // keep the cabin's clearing open
      if (rockRng() >= gridAt(pZone, px, pz)) continue; // not bouldery ground
      const g = boulderEligibility(px, pz);
      if (rockRng() >= g) continue;
      const model = Math.floor(rockRng() * rockGeos.length);
      const sc = (0.85 + rockRng() * 0.3) * 2; // 2x larger per user request
      eul.set((rockRng() - 0.5) * 0.4, rockRng() * Math.PI * 2, (rockRng() - 0.5) * 0.4);
      m4.compose(
        v3.set(px, sampleTerrain(px, pz) - 0.12 * rockSizes[model] * sc, pz),
        q.setFromEuler(eul),
        v3.clone().set(sc, sc, sc)
      );
      perModel[model].push(m4.clone());
      boulderPositions.push({ x: px, y: sampleTerrain(px, pz), z: pz });
      // Only the part of the rock the player's body can actually meet
      // collides, so the footprint matches what they see at their own height.
      const rock = boulderLevels(rockGeos[model], m4, px, pz);
      if (rock.levels.length) colliders.push({ t: 3, x: px, z: pz, levels: rock.levels, tris: rock.tris });
    }
  }
  boulderCount = perModel[0].length + perModel[1].length + perModel[2].length;
  perModel.forEach((list, i) => {
    const mesh = new THREE.InstancedMesh(rockGeos[i], rockMat, list.length);
    list.forEach((mat, k) => mesh.setMatrixAt(k, mat));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    scene.add(mesh);
  });
}

// ---------------- Fallen wood ----------------
// Downed trunks and branches on the forest floor. Deadwood belongs under the
// canopy, so its density is the forest mask squared (thicket cores) times the
// slow wood-patch field, both ramped smoothly like the trees and boulders.
// Each piece rides a best-fit slope line through the ground and is seated
// near its own radius height; lumpy ground is rerolled, never buried.
// Branches are thinner, shorter and several times as many.
let logCount = 0, branchCount = 0;
let logPositions = [], branchPositions = [];
const woodDiag = [];
const LOG_HITS = 10; // axe swings needed to grind a fallen log away
let logMesh = null; // instanced trunk mesh, filled in when the logs are built
const logColliders = []; // instanceId -> collider record, for chop targeting
{
  // Tapered trunk and twig with irregular sides. Displacement hashes the
  // vertex position so duplicated cap vertices move identically and the
  // meshes stay watertight.
  const logGeo = new THREE.CylinderGeometry(0.34, 0.5, 1, 7, 3, false);
  const branchGeo = new THREE.CylinderGeometry(0.05, 0.15, 1, 5, 2, false);
  const wobble = (geo, seed, amp) => {
    const pos = geo.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
      const rx = Math.round(x * 1000) / 1000, ry = Math.round(y * 1000) / 1000, rz = Math.round(z * 1000) / 1000;
      const h1 = Math.sin(rx * 12.9898 + ry * 78.233 + rz * 37.719 + seed) * 43758.5453;
      const d = 1 + ((h1 - Math.floor(h1)) - 0.5) * amp;
      pos.setXYZ(v, x * d, y, z * d);
    }
    geo.computeVertexNormals();
    geo.userData.wobMax = 1 + amp / 2; // worst-case radial inflation of the wobble
  };
  wobble(logGeo, 7.3, 0.16);
  wobble(branchGeo, 4.1, 0.22);

  const logMat = new THREE.MeshStandardMaterial({ color: 0x8d7660, roughness: 1, metalness: 0, flatShading: true });
  const branchMat = new THREE.MeshStandardMaterial({ color: 0x6f5a44, roughness: 1, metalness: 0, flatShading: true });
  capFog(logMat);
  capFog(branchMat);

  // Where deadwood may lie: canopy core times patch field, then a
  // grass/slope gate so it never floats on the beach or in the snowfields.
  const woodDensity = (x, z) =>
    gridAt(pMask, x, z) * gridAt(pMask, x, z) * gridAt(pWood, x, z) * treeEligibility(x, z);

  const up = new THREE.Vector3(0, 1, 0);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const axis = new THREE.Vector3();
  const place = new THREE.Vector3();
  const scale = new THREE.Vector3();

  // A cylinder rests ON the ground, so its centreline must sit at roughly
  // ground level plus its own radius — centering it on the mean height
  // buries half of every trunk. The trunk rides a least-squares slope line
  // through the terrain under it; candidates whose ground deviates too much
  // from that line (lumpy terrain, bench steps) are rerolled, so trunks only
  // ever lie on ground smooth enough for a straight cylinder to seat on.
  const scatter = (target, seed, lenRng, girthRng, geo, positions, tag) => {
    // Solve lattice spacing against the mean acceptance, same as boulders.
    const est = 96;
    const estStep = (2 * PR) / est;
    let sum = 0;
    for (let x = -PR; x <= PR; x += estStep) {
      for (let z = -PR; z <= PR; z += estStep) sum += woodDensity(x, z);
    }
    const mean = sum / ((est + 1) * (est + 1));
    const s = Number.isFinite(mean) && mean > 1e-4
      ? Math.min(Math.max(Math.sqrt((2 * PR * 2 * PR) * mean / target), 8), 400)
      : 200;
    woodDiag.push({ target, mean, s, pts: 0, sumD: 0, hits: 0 });
    const diag = woodDiag[woodDiag.length - 1];
    const rng = mulberry32(seed);
    const list = [];
    for (let x = -PR; x <= PR; x += s) {
      for (let z = -PR; z <= PR; z += s) {
        const px = x + (rng() - 0.5) * 0.8 * s;
        const pz = z + (rng() - 0.5) * 0.8 * s;
        if (cabinClears(px, pz)) continue; // keep the cabin's clearing open
        diag.pts++;
        const d = woodDensity(px, pz);
        diag.sumD += d;
        if (rng() >= d) continue;
        diag.hits++;
        const len = lenRng(rng);
        const girth = girthRng(rng);
        // Tapered end radii of the real geometry, inflated by the max wobble
        // so the footprint covers the bulges of the displaced silhouette.
        const wob = geo.userData.wobMax;
        const r0 = geo.parameters.radiusBottom * girth * wob; // thick end (u = -hl)
        const r1 = geo.parameters.radiusTop * girth * wob;    // thin end  (u = +hl)
        const rMid = (r0 + r1) / 2;
        const nS = 13;
        let placed = false;
        for (let attempt = 0; attempt < 6 && !placed; attempt++) {
          const yaw = rng() * Math.PI * 2;
          const hx = Math.cos(yaw), hz = Math.sin(yaw);
          const hs = [];
          for (let i = 0; i < nS; i++) {
            const t = (i / (nS - 1) - 0.5) * len;
            hs.push(sampleTerrain(px + t * hx, pz + t * hz));
          }
          // Least-squares slope and residual about the fit line
          let st = 0, sy = 0, stt = 0, sty = 0;
          for (let i = 0; i < nS; i++) {
            const t = (i / (nS - 1) - 0.5) * len;
            st += t; sy += hs[i]; stt += t * t; sty += t * hs[i];
          }
          const slope = (nS * sty - st * sy) / (nS * stt - st * st);
          const mid = sy / nS;
          let resid = 0;
          for (let i = 0; i < nS; i++) {
            const t = (i / (nS - 1) - 0.5) * len;
            resid = Math.max(resid, Math.abs(hs[i] - (mid + slope * t)));
          }
          // Steep ground passes the residual gate (it is locally linear),
          // but a trunk on a steep slope tips near-vertical and stabs into
          // the hillside, so reject anything steeper than ~25 degrees.
          if (Math.abs(slope) > 0.45 || resid > 0.5 * rMid) continue;
          // A trunk lying along a contour on a hillside gets buried up its
          // whole flank: gate the grade perpendicular to the log, too.
          const nx = -hz, nz = hx;
          const gPerp = Math.abs(
            sampleTerrain(px + nx * rMid, pz + nz * rMid) -
            sampleTerrain(px - nx * rMid, pz - nz * rMid)
          ) / (2 * rMid);
          if (gPerp > 0.5) continue;
          // Sit the cylinder near its contact height: centre at the fit line
          // plus 0.75 radii, so the crest stays seated and the low end can
          // only ever hover a fraction of a radius off the ground.
          const seat = mid + 0.75 * rMid;
          axis.set(len * hx, slope * len, len * hz);
          q.setFromUnitVectors(up, axis.normalize());
          m4.compose(place.set(px, seat, pz), q, scale.set(girth, len, girth));
          list.push(m4.clone());
          const surfaceTris = tag === 'log' ? worldTriangles(geo, m4) : null;
          positions.push({ x: px, y: seat, z: pz, len, girth });
          const hl = len / 2;
          colliders.push({
            t: 2, x: px, z: pz, hx, hz, hl, hlx: hl / Math.sqrt(1 + slope * slope),
            r0, r1, slope, seat,
            poly: logFootprint(px, pz, hx, hz, slope, hl, r0, r1),
            tris: surfaceTris,
            tag, idx: list.length - 1, alive: true,
            health: tag === 'log' ? LOG_HITS : 0, decals: [], m: m4.clone(),
          });
          placed = true;
        }
      }
    }
    return list;
  };

  const logs = scatter(
    Math.max(1, Math.round(treeCount / 40)), 7171,
    (rng) => 12 + rng() * 24,      // 12-36 m trunks
    (rng) => 3.6 + rng() * 2.4,    // 2.4-6 m across, giant fallen trunks
    logGeo, logPositions, 'log'
  );
  const branches = scatter(
    Math.max(1, Math.round(logs.length * 2.5)), 9393,
    (rng) => 4.5 + rng() * 7.5,    // 4.5-12 m boughs
    (rng) => 1.5 + rng() * 1.5,
    branchGeo, branchPositions, 'branch'
  );

  logCount = logs.length;
  branchCount = branches.length;
  const meshes = [[logGeo, logMat, logs, 'log'], [branchGeo, branchMat, branches, 'branch']];
  meshes.forEach(([geo, mat, list, tag]) => {
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    scene.add(mesh);
    if (tag === 'log') logMesh = mesh;
  });
  // Choppable logs: link every instance to its collider record so chopHit()
  // can find the trunk a ray struck, and startLogDecay() can grind it away.
  for (const c of colliders) {
    if (c.tag === 'log') logColliders[c.idx] = c;
  }
  for (let i = 0; i < logColliders.length; i++) if (logColliders[i]) logColliders[i].netIndex = i;
}

// ---------------- Collision ----------------
// One flat grid bucketing every collider record. Cell size is larger than the
// biggest collider (a boulder spans ~40 m of ground but its pushout ring is
// under 25 m), so a 3x3 cell query around the player always sees every object
// that can touch them, and dense forests cost a handful of checks per frame.
const CELL = 32;
const COFF = WORLD_SIZE / 2 + 400;
const GW = Math.ceil((2 * COFF) / CELL) + 1;
const cells = new Array(GW * GW).fill(null);

// ---- Shared collider / floor-region registration -------------------------
// Kept in the collision stage (before resources/build stages) because world
// generation registers colliders while the stages load. Grid + arrays stay
// in sync; removing a piece removes it from both the flat list and its cell.
// Visual-only rebuilds (tier swaps) run the canonical builder but must not
// re-register physics. These guards mute the global grid/floor registration for
// that synchronous call only; ordinary placement never changes them.
let mutePhysicsRegistration = 0;
// Ordinary scenery colliders are smaller than one 32 m cell and live in the
// single cell of their centre. Large landmark chunks (rock formations) may
// span several cells; they carry gridHalfX/gridHalfZ and are registered in
// every cell their footprint touches. removeCollider() undoes exactly that.
//
// Convex-polygon colliders (t:5 triangle foundations/floors) carry `poly` but
// no `x`/`z`. Bucketing them by c.x/c.z would compute NaN and file them in a
// cell that nearbyColliders() never visits, so the triangle's sides silently
// stopped blocking the player. Derive the centre from the polygon centroid
// (and its bounding-box half extents, so a polygon touching several cells is
// registered in all of them); colliders that already carry a finite x/z keep
// their historical single-cell bucketing unless they declare grid extents.
// Name is collision-grid specific: stage 13 has its own colliderFootprint()
// (a furniture footprint polygon), and a shared global name would shadow this
// helper in the browser's global lexical environment.
function colliderGridFootprint(c) {
  if (!c || typeof c !== 'object') return null;
  let x = Number(c.x), z = Number(c.z);
  const xyOk = Number.isFinite(x) && Number.isFinite(z);
  let halfX = c.gridHalfX !== undefined ? Number(c.gridHalfX) : undefined;
  let halfZ = c.gridHalfZ !== undefined ? Number(c.gridHalfZ) : undefined;
  if (!xyOk || halfX === undefined || halfZ === undefined) {
    const raw = Array.isArray(c.poly) ? c.poly
      : (Array.isArray(c.levels) && c.levels[0] && Array.isArray(c.levels[0].poly) ? c.levels[0].poly : null);
    if (raw && raw.length) {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, sx = 0, sz = 0, n = 0;
      for (const p of raw) {
        const px = Number(p && p[0]), pz = Number(p && p[1]);
        if (!Number.isFinite(px) || !Number.isFinite(pz)) continue;
        sx += px; sz += pz; n++;
        if (px < minX) minX = px; if (px > maxX) maxX = px;
        if (pz < minZ) minZ = pz; if (pz > maxZ) maxZ = pz;
      }
      if (n) {
        // Prefer an explicit finite x/z when present; otherwise the centroid.
        if (!xyOk) { x = sx / n; z = sz / n; }
        if (halfX === undefined) halfX = Math.max(Math.abs(minX - x), Math.abs(maxX - x));
        if (halfZ === undefined) halfZ = Math.max(Math.abs(minZ - z), Math.abs(maxZ - z));
      }
    }
  }
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  if (halfX !== undefined && !Number.isFinite(halfX)) halfX = undefined;
  if (halfZ !== undefined && !Number.isFinite(halfZ)) halfZ = undefined;
  return { x, z, halfX, halfZ };
}
function colliderGridCells(c) {
  const fp = colliderGridFootprint(c);
  // Never poison the grid with NaN: a malformed collider falls back to cell 0.
  if (!fp) return [0];
  const col = Math.max(0, Math.min(GW - 1, Math.floor((fp.x + COFF) / CELL)));
  const row = Math.max(0, Math.min(GW - 1, Math.floor((fp.z + COFF) / CELL)));
  const k0 = row * GW + col;
  // Single-cell collider (no declared/derived extents): bucket at its centre
  // exactly as before.
  if (fp.halfX === undefined || fp.halfZ === undefined || !(fp.halfX > 0) || !(fp.halfZ > 0)) return [k0];
  const x0 = Math.max(0, Math.floor((fp.x - fp.halfX + COFF) / CELL));
  const x1 = Math.min(GW - 1, Math.floor((fp.x + fp.halfX + COFF) / CELL));
  const z0 = Math.max(0, Math.floor((fp.z - fp.halfZ + COFF) / CELL));
  const z1 = Math.min(GW - 1, Math.floor((fp.z + fp.halfZ + COFF) / CELL));
  const keys = [];
  for (let iz = z0; iz <= z1; iz++) for (let ix = x0; ix <= x1; ix++) keys.push(iz * GW + ix);
  return keys.length ? keys : [k0];
}
function addCollider(c) {
  if (mutePhysicsRegistration) return;
  colliders.push(c);
  const keys = colliderGridCells(c);
  for (const k of keys) (cells[k] || (cells[k] = [])).push(c);
  if (keys.length > 1) c._gridCells = keys; // non-serialised bookkeeping for removal
  if (window.__dustNavColliderChanged) window.__dustNavColliderChanged();
}
function removeCollider(c) {
  const idx = colliders.indexOf(c);
  if (idx >= 0) colliders.splice(idx, 1);
  // Recompute with the same centroid/extent helper when no multi-cell list was
  // cached: a polygon collider without x/z must still be removable.
  const keys = c._gridCells || colliderGridCells(c);
  for (const k of keys) {
    const cell = cells[k];
    if (cell) { const j = cell.indexOf(c); if (j >= 0) cell.splice(j, 1); }
  }
  if (c._gridCells) delete c._gridCells;
  if (window.__dustNavColliderChanged) window.__dustNavColliderChanged();
}
function addFloor(f) { if (!mutePhysicsRegistration) floorRegions.push(f); }
function removeFloor(f) { const i = floorRegions.indexOf(f); if (i >= 0) floorRegions.splice(i, 1); }
for (const c of colliders) {
  const keys = colliderGridCells(c);
  for (const k of keys) (cells[k] || (cells[k] = [])).push(c);
  if (keys.length > 1) c._gridCells = keys;
}

function nearbyColliders(x, z) {
  const cx = Math.floor((x + COFF) / CELL);
  const cz = Math.floor((z + COFF) / CELL);
  const out = [];
  // A large formation chunk may appear in several of the visited cells, so
  // de-duplicate the bucket scan by collider identity.
  const seen = new Set();
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const k = (cz + dz) * GW + cx + dx;
      if (k < 0 || k >= cells.length || !cells[k]) continue;
      for (const c of cells[k]) if (!seen.has(c)) { seen.add(c); out.push(c); }
    }
  }
  return out;
}
