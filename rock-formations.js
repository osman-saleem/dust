import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Dust landmark rock formations
// ---------------------------------------------------------------------------
// Four oversized cover landmarks modelled after the owner's reference sheet:
//   1. Tall & Sharp Spire       — needle-like central peak with stepped shoulders
//   2. Natural Arch             — walk-through arch with a thick, sweeping crown
//   3. Cantilevered Anvil        — broad balanced slab on a pinched pedestal
//   4. Natural Hollow Tor        — chunk-built ring with a real open window
//
// The models are deterministic, dependency-free procedural meshes so every
// peer and every reload produces the same rocks without art downloads. They
// follow the existing boulder language (flat-shaded faceted stone) but are
// sculpted as assemblies of convex rock chunks. Each chunk is deliberately
// small enough for the player/collision/nav grid and becomes one existing
// `t: 3` boulder collider through buildRockFormationColliders(). Keeping the
// chunks as the collision primitive is what lets the arch stay walkable and
// the tor keep its open window while every solid face still blocks the player.
//
// Nothing in this module touches the live map: it only builds meshes and
// collision shapes. client/stages/05a-rock-formations.js places/removes them.
// ---------------------------------------------------------------------------

const TAU = Math.PI * 2;

// Reference-matched identities, kept as data for UI, docs and probes.
export const ROCK_FORMATION_DEFS = Object.freeze([
  Object.freeze({
    id: 'tall-sharp-spire', index: 1, name: 'Tall & Sharp Spire',
    heading: 'TYPE 1: TALL & SHARP', caption: '1. TALL & SHARP SPIRE',
    description: 'A needle-like spire with stepped shoulders and a rubble skirt.',
    silhouette: 'spire',
  }),
  Object.freeze({
    id: 'natural-arch', index: 2, name: 'Natural Arch',
    heading: 'TYPE 2: NATURAL ARCH', caption: '2. NATURAL ARCH',
    description: 'A massive walk-through stone arch with a sweeping asymmetric crown.',
    silhouette: 'arch',
  }),
  Object.freeze({
    id: 'cantilevered-anvil', index: 3, name: 'Cantilevered Anvil',
    heading: 'TYPE 3: CANTILEVERED ANVIL', caption: '3. CANTILEVERED ANVIL',
    description: 'A broad tilted slab balanced on a pinched, flared pedestal.',
    silhouette: 'anvil',
  }),
  Object.freeze({
    id: 'natural-hollow-tor', index: 4, name: 'Natural Hollow Tor',
    heading: 'TYPE 4: NATURAL HOLLOW TOR', caption: '4. NATURAL HOLLOW TOR',
    description: 'A chunky upright ring of boulders with a real hollow window.',
    silhouette: 'tor',
  }),
]);

export const ROCK_FORMATION_IDS = Object.freeze(ROCK_FORMATION_DEFS.map((d) => d.id));

export function getRockFormationDef(id) {
  const def = ROCK_FORMATION_DEFS.find((d) => d.id === id);
  if (!def) throw new Error('Unknown rock formation: ' + id);
  return def;
}

// Collision constants mirror the walking body so a formation's reachable
// cross-sections cover exactly the band the player can occupy or jump into.
const DEFAULT_PLAYER_HEIGHT = 1.8;
const DEFAULT_JUMP_HEIGHT = 2.51;
const ROCK_LEVEL_STEP = 0.4;
const STEP_OVER_LIMIT = 0.55;

// ---------------------------------------------------------------------------
// Seeded helpers
// ---------------------------------------------------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function lerp(a, b, t) { return a + (b - a) * t; }

// ---------------------------------------------------------------------------
// Convex hull of a small point cloud (brute-force facets; < 40 points)
// ---------------------------------------------------------------------------
// Every chunk is a convex polyhedron, so the hull gives watertight, outward-
// facing triangles with genuinely flat faces. Coplanar points are tolerated:
// any pair of hull triangles that only share those points still closes.
function hullTriangles(points) {
  const n = points.length, out = [];
  const eps = 1e-6;
  for (let i = 0; i < n - 2; i++) {
    const a = points[i];
    for (let j = i + 1; j < n - 1; j++) {
      const b = points[j];
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      for (let k = j + 1; k < n; k++) {
        const c = points[k];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz);
        if (len < 1e-9) continue;
        nx /= len; ny /= len; nz /= len;
        let pos = 0, neg = 0;
        for (let p = 0; p < n; p++) {
          if (p === i || p === j || p === k) continue;
          const d = (points[p][0] - a[0]) * nx + (points[p][1] - a[1]) * ny + (points[p][2] - a[2]) * nz;
          if (d > eps) pos++; else if (d < -eps) neg++;
          if (pos && neg) break;
        }
        if (pos && neg) continue;             // plane cuts through the cloud
        if (pos > 0) out.push(a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2]); // flip -> outward
        else out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      }
    }
  }
  return out;
}

function rotatePoint(x, y, z, rot) {
  if (!rot) return [x, y, z];
  // Euler XYZ, same convention as THREE.Euler defaults.
  const cs = Math.cos(rot[0]), sn = Math.sin(rot[0]);
  let y1 = y * cs - z * sn, z1 = y * sn + z * cs, x1 = x;
  const cy = Math.cos(rot[1]), sy = Math.sin(rot[1]);
  let x2 = x1 * cy + z1 * sy, z2 = -x1 * sy + z1 * cy, y2 = y1;
  const cz = Math.cos(rot[2]), sz = Math.sin(rot[2]);
  return [x2 * cz - y2 * sz, x2 * sz + y2 * cz, z2];
}

// A hand-chiselled chunk: convex hull of a stratified ellipsoid point cloud.
// `n` controls facet count; `jitter` bends the radius between points; `boxy`
// pushes points toward an octahedral/cubic silhouette for more angular faces.
function lumpPoints(rng, o) {
  const n = o.n || 18, jitter = o.jitter === undefined ? 0.24 : o.jitter;
  const rx = o.rx, ry = o.ry, rz = o.rz;
  const rot = o.rot || null;
  const pts = [];
  const yaw = rng() * TAU, phase = (o.twist || 0);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const dy0 = 1 - 2 * (i + 0.5) / n;
    const rr0 = Math.sqrt(Math.max(0, 1 - dy0 * dy0));
    const phi = i * golden + yaw + (rng() - 0.5) * 0.30;
    let dx = rr0 * Math.cos(phi), dy = dy0 + (rng() - 0.5) * 0.10, dz = rr0 * Math.sin(phi);
    const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
    // Radius noise + optional blocky superellipsoid silhouette.
    let s = 1 + (rng() - 0.5) * jitter;
    // low-frequency lobes keep neighbouring chunks from sharing one capsule shape
    s *= 1 + 0.06 * Math.sin(dx * 2.3 + dy * 1.7 + phase) + 0.05 * Math.cos(dz * 2.1 - dy * 2.6 + phase * 1.7);
    let px = dx * s * rx, py = dy * s * ry, pz = dz * s * rz;
    if (o.boxy) {
      const k = Math.pow(Math.abs(dx) ** 3 + Math.abs(dy) ** 3 + Math.abs(dz) ** 3, 1 / 3) || 1;
      const b = 1 + (o.boxy - 1) * (1 / k - 1) * 0.35;
      px *= b; py *= b; pz *= b;
    }
    if (o.shear) { px += o.shear[0] * py / ry; pz += o.shear[1] * py / ry; }
    const q = rotatePoint(px, py, pz, rot);
    pts.push([q[0] + (o.x || 0), q[1] + (o.y || 0), q[2] + (o.z || 0)]);
  }
  return pts;
}

// A pointed rock shard: irregular polygon rings stacked along a leaning axis
// and closed by a single apex. Hulling the rings creates long triangular
// facets like the blade-like faces on a mountain spire.
function shardPoints(rng, o) {
  const sides = o.sides || 7;
  const rings = o.rings || [[0, 1], [0.2, 0.92], [0.42, 0.74], [0.62, 0.55], [0.8, 0.34], [0.92, 0.16]];
  const pts = [];
  const baseY = o.baseY === undefined ? 0 : o.baseY;
  const topY = o.height;
  const ox = o.x || 0, oz = o.z || 0;
  const ax = o.apexX || 0, az = o.apexZ || 0;
  const twist = o.twist === undefined ? 0.4 : o.twist;
  const wobble = o.wobble === undefined ? 0.20 : o.wobble;
  const phase = o.phase === undefined ? rng() * TAU : o.phase;
  const rx = o.rx, rz = o.rz;
  for (let ri = 0; ri < rings.length; ri++) {
    const [t, rf] = rings[ri];
    const yy = baseY + (topY - baseY) * t;
    // ring centre follows a curved lean: x = ox + ax * curve(t)
    const lean = t * t * 0.72 + t * 0.28;
    for (let j = 0; j < sides; j++) {
      const a = phase + (j / sides) * TAU + twist * t + (rng() - 0.5) * 0.20;
      const rr = rf * (1 + (rng() - 0.5) * wobble);
      pts.push([
        ox + ax * lean + Math.cos(a) * rx * rr,
        yy + (rng() - 0.5) * (topY - baseY) * 0.032,
        oz + az * lean + Math.sin(a) * rz * rr,
      ]);
    }
  }
  // Sharp apex (single top vertex = visible needle point after hulling).
  pts.push([ox + ax, topY, oz + az]);
  // A slightly raised centre at the bottom keeps the cap from being a flat
  // paper-thin polygon when the base peeks out above terrain.
  pts.push([ox + ax * 0.05, baseY - (o.baseDrop || 0.8), oz + az * 0.05]);
  return pts;
}

// ---------------------------------------------------------------------------
// Chunk collection
// ---------------------------------------------------------------------------
function makeChunk(tris, meta) {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < tris.length; i += 3) {
    const x = tris[i], y = tris[i + 1], z = tris[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  return {
    tag: meta.tag || 'core', part: meta.part || meta.tag || 'core',
    tris: Float32Array.from(tris),
    min: [minX, minY, minZ], max: [maxX, maxY, maxZ],
    center: [(minX + maxX) / 2, (minZ + maxZ) / 2],
    height: maxY - minY, span: Math.max(maxX - minX, maxZ - minZ),
    collide: meta.collide !== false,
    nav: meta.nav !== false,
    warmth: meta.warmth === undefined ? 0 : meta.warmth,
    facet: meta.facet === undefined ? 1 : meta.facet,
  };
}

function chunkFromHull(points, meta) {
  const tris = hullTriangles(points);
  if (tris.length < 36) throw new Error('Degenerate rock chunk: ' + (meta.tag || 'chunk'));
  return makeChunk(tris, meta);
}

// ---------------------------------------------------------------------------
// The four sculptures (all in formation-local metres; ground datum at y = 0)
// ---------------------------------------------------------------------------
// Formation-local frame: +X is the viewer's right in the reference sheet,
// +Y is up, +Z faces the viewer. Bases deliberately reach a few metres below
// y = 0 so seating them on uneven terrain never opens a gap under the skirt.

// Stratified tower: like shardPoints, but closed by a top ring instead of an
// apex. Hulling a convex taper gives a carved, faceted column or hourglass
// half that reads as one solid piece rather than a pile of pebbles.
function towerPoints(rng, o) {
  const sides = o.sides || 8;
  const rings = o.rings || [[0, 1], [0.5, 0.8], [1, 0.55]];
  const pts = [];
  const baseY = o.baseY === undefined ? 0 : o.baseY;
  const topY = o.topY === undefined ? 1 : o.topY;
  const rx = o.rx, rz = o.rz;
  const ox = o.x || 0, oz = o.z || 0;
  const ax = o.leanX || 0, az = o.leanZ || 0;
  const twist = o.twist === undefined ? 0.25 : o.twist;
  const wobble = o.wobble === undefined ? 0.16 : o.wobble;
  const phase = o.phase === undefined ? rng() * TAU : o.phase;
  for (let ri = 0; ri < rings.length; ri++) {
    const [t, rf] = rings[ri];
    const yy = baseY + (topY - baseY) * t;
    for (let j = 0; j < sides; j++) {
      const a = phase + (j / sides) * TAU + twist * t + (rng() - 0.5) * 0.22;
      const rr = rf * (1 + (rng() - 0.5) * wobble);
      pts.push([ox + ax * t + Math.cos(a) * rx * rr, yy + (rng() - 0.5) * (topY - baseY) * 0.035, oz + az * t + Math.sin(a) * rz * rr]);
    }
  }
  return pts;
}

// One voussoir of the natural arch: the convex hull of a short annular sector
// of an ellipse, given depth and a slightly bulging middle layer. Chaining
// these overlapping sectors produces a continuous stone ring with broad flat
// inner/outer faces, instead of a necklace of round boulders.
function archWedgePoints(rng, o) {
  const { ao, bo, ai, bi, th, half, depth } = o;
  const pts = [];
  const nU = o.nU || 4;
  for (let u = 0; u < nU; u++) {
    const t = u / (nU - 1);
    const ang0 = th + (t - 0.5) * 2 * half;
    for (let side = 0; side < 2; side++) {
      const a = side ? ao : ai, b = side ? bo : bi;
      for (let zi = 0; zi < 3; zi++) {
        const zf = zi === 0 ? -1 : zi === 1 ? 0 : 1;
        const bulge = 1 + (o.bulge === undefined ? 0.045 : o.bulge) * (1 - Math.abs(zf));
        const rr = 1 + (rng() - 0.5) * (o.radialJitter === undefined ? 0.075 : o.radialJitter);
        const ang = ang0 + (rng() - 0.5) * 0.035;
        const x = a * Math.cos(ang) * bulge * rr + (o.x || 0);
        const y = b * Math.sin(ang) * bulge * rr + (o.centerY || 0);
        const z = zf * depth * (1 + (rng() - 0.5) * 0.20) + (rng() - 0.5) * 1.4;
        pts.push([x, y, z]);
      }
    }
  }
  return pts;
}

function buildSpire(rng) {
  const chunks = [];
  const shard = (o, meta) => chunks.push(chunkFromHull(shardPoints(rng, o), { part: 'spire', ...meta }));

  // The needle is grown out of two broad, overlapping masses: a bulky lower
  // trunk and a narrower mid shoulder, so its silhouette widens in steps and
  // breaks into new facets where each stage pierces the one below.
  shard({ x: 0.5, z: 0.4, baseY: -5.5, height: 47, rx: 17.6, rz: 15.2, sides: 7, twist: 0.50,
    apexX: 0.4, apexZ: 0.4, phase: 0.35, wobble: 0.24,
    rings: [[0, 1.0], [0.28, 1.03], [0.54, 0.92], [0.78, 0.68], [0.93, 0.36]] },
    { tag: 'core', part: 'trunk', warmth: 0.15 });
  shard({ x: 0.9, z: 0.1, baseY: 9, height: 70, rx: 13.2, rz: 11.4, sides: 6, twist: -0.55,
    apexX: 1.8, apexZ: -0.9, phase: 2.2, wobble: 0.26,
    rings: [[0, 1.0], [0.22, 0.97], [0.44, 0.82], [0.64, 0.64], [0.82, 0.43], [0.94, 0.2]] },
    { tag: 'core', part: 'trunk', warmth: 0.22 });
  shard({ x: 1.5, z: -0.4, baseY: 34, height: 96, rx: 9.3, rz: 8.0, sides: 7, twist: 0.72,
    apexX: 1.2, apexZ: -0.8, phase: 4.0, wobble: 0.28,
    rings: [[0, 1.0], [0.18, 0.96], [0.38, 0.82], [0.57, 0.65], [0.73, 0.47], [0.87, 0.3], [0.95, 0.14]] },
    { tag: 'needle', part: 'spire', warmth: 0.27 });

  // Shoulders step down around the needle; the left one carries a secondary
  // peak, the right one is a lower broken wall, and two dark masses sit behind.
  shard({ x: -12.6, z: 1.0, baseY: -4, height: 64, rx: 10.8, rz: 9.5, sides: 6, twist: -0.5,
    apexX: -3.6, apexZ: 0.8, phase: 1.0, wobble: 0.24,
    rings: [[0, 1.0], [0.22, 0.99], [0.46, 0.85], [0.68, 0.63], [0.86, 0.37], [0.95, 0.16]] },
    { tag: 'shoulder', part: 'shoulder', warmth: 0.02 });
  shard({ x: 12.9, z: -2.2, baseY: -4, height: 52, rx: 10.0, rz: 9.4, sides: 6, twist: 0.45,
    apexX: 2.9, apexZ: 0.7, phase: 2.6, wobble: 0.24,
    rings: [[0, 1.0], [0.25, 0.96], [0.5, 0.81], [0.73, 0.59], [0.9, 0.31]] },
    { tag: 'shoulder', part: 'shoulder', warmth: 0.14 });
  shard({ x: 13.2, z: -10.2, baseY: -4, height: 42, rx: 9.2, rz: 8.4, sides: 6, twist: -0.3,
    apexX: 2.4, apexZ: -2.0, phase: 0.8, rings: [[0, 1], [0.26, 0.92], [0.54, 0.73], [0.78, 0.47], [0.94, 0.19]] },
    { tag: 'shoulder', part: 'shoulder', warmth: -0.10 });
  shard({ x: -10.8, z: -10.4, baseY: -4, height: 39, rx: 9.0, rz: 8.4, sides: 6, twist: 0.35,
    apexX: -2.0, apexZ: -1.8, phase: 3.1, rings: [[0, 1], [0.26, 0.92], [0.54, 0.73], [0.78, 0.48], [0.94, 0.21]] },
    { tag: 'shoulder', part: 'shoulder', warmth: -0.04 });

  // Front buttress blades break up the lower trunk and give the base depth.
  shard({ x: -15.8, z: 8.8, baseY: -3.8, height: 30, rx: 8.5, rz: 8.0, sides: 6, twist: 0.35,
    apexX: -1.6, apexZ: 0.7, phase: 0.6, rings: [[0, 1], [0.3, 0.95], [0.58, 0.77], [0.8, 0.51], [0.94, 0.23]] },
    { tag: 'buttress', part: 'buttress', warmth: 0.22 });
  shard({ x: 15.6, z: 8.2, baseY: -3.8, height: 27, rx: 8.2, rz: 8.0, sides: 6, twist: -0.5,
    apexX: 1.5, apexZ: 0.9, phase: 3.4, rings: [[0, 1], [0.3, 0.93], [0.6, 0.75], [0.82, 0.47], [0.95, 0.2]] },
    { tag: 'buttress', part: 'buttress', warmth: 0.28 });

  // Angular boulders clustered around the foot: the rubble skirt seats the
  // spire in the terrain and gives the silhouette its broad stance.
  const rock = (x, y, z, rx, ry, rz, meta = {}) => {
    chunks.push(chunkFromHull(lumpPoints(rng, { x, y, z, rx, ry, rz, n: meta.n || 15, jitter: meta.jitter || 0.3,
      rot: meta.rot || [(rng() - 0.5) * 0.5, rng() * TAU, (rng() - 0.5) * 0.5], boxy: meta.boxy || 1.26, phase: rng() * 6 }), { part: 'skirt', ...meta }));
  };
  rock(-22.4, 5.4, 10.2, 9.4, 7.3, 8.0, { tag: 'skirt', warmth: 0.28, jitter: 0.34 });
  rock(20.4, 5.4, 11.2, 10.2, 7.2, 8.4, { tag: 'skirt', warmth: 0.34, jitter: 0.32 });
  rock(-11.8, 4.6, 16.8, 5.8, 5.0, 5.4, { tag: 'skirt', warmth: 0.2 });
  rock(23.2, 4.4, -4.2, 7.0, 5.4, 6.8, { tag: 'skirt', warmth: 0.08 });
  rock(-23.4, 3.9, -3.4, 6.6, 5.0, 6.4, { tag: 'skirt', warmth: -0.02 });
  rock(12.0, 3.2, 16.6, 4.8, 3.6, 4.5, { tag: 'skirt', warmth: 0.3, n: 13 });
  rock(2.0, 4.6, -17.8, 7.2, 5.0, 6.6, { tag: 'skirt', warmth: -0.08 });
  rock(3.2, 6.6, 14.2, 5.4, 6.2, 5.0, { tag: 'skirt', warmth: 0.2, n: 14 });
  rock(-3.2, 1.3, 18.8, 2.9, 1.9, 2.8, { tag: 'pebble', nav: false, warmth: 0.3, n: 12 });
  rock(14.8, 1.05, 21.6, 2.3, 1.6, 2.2, { tag: 'pebble', nav: false, warmth: 0.3, n: 11 });
  rock(-25.8, 1.4, 5.6, 2.9, 2.1, 2.8, { tag: 'pebble', nav: false, warmth: 0.1, n: 11 });
  rock(-18.6, 0.95, 18.8, 2.4, 1.7, 2.2, { tag: 'pebble', nav: false, warmth: 0.25, n: 11 });
  rock(8.6, 0.8, 21.0, 1.7, 1.15, 1.6, { tag: 'pebble', nav: false, warmth: 0.32, n: 10 });
  rock(26.8, 1.1, 5.4, 2.5, 1.8, 2.4, { tag: 'pebble', nav: false, warmth: 0.12, n: 11 });
  return chunks;
}

function buildArch(rng) {
  const chunks = [];
  // Stone ring as a chain of overlapping convex voussoirs.
  const AO = 57.5, BO = 72.5, AI = 25.2, BI = 43.5;
  const N = 11, HALF = 0.19;
  for (let i = 0; i < N; i++) {
    const th = (i + 0.38) * Math.PI / N;
    const depth = 16.4 - 3.6 * Math.pow(Math.abs(Math.cos(th)), 1.4) + (rng() - 0.5) * 1.2;
    // Slightly vary the radii from block to block so the ring is hand-hewn.
    const dr = 1 + (rng() - 0.5) * 0.085;
    const pts = archWedgePoints(rng, {
      ao: AO * dr, bo: BO * dr * (1 + (rng() - 0.5) * 0.05), ai: AI * (1 + (rng() - 0.5) * 0.045), bi: BI * (1 + (rng() - 0.5) * 0.04),
      th, half: HALF, depth, nU: 4, bulge: 0.055, radialJitter: 0.07,
    });
    const tag = i <= 2 || i >= 8 ? 'pillar' : (i >= 4 && i <= 6 ? 'crown' : 'ring');
    const warmth = 0.08 + 0.16 * Math.sin(th + 0.5) + (rng() - 0.5) * 0.10;
    chunks.push(chunkFromHull(pts, { part: 'arch', tag, warmth }));
  }

  // Overlapping crag boulders grow out of the ring. They break the perfect
  // ellipse, thicken the shoulders and give the arch the hand-carved outline
  // of the reference: broad planes interrupted by chunky knuckle-shaped lobes.
  const block = (x, y, z, rx, ry, rz, rot, meta = {}) => {
    chunks.push(chunkFromHull(lumpPoints(rng, { x, y, z, rx, ry, rz, n: meta.n || 18, jitter: meta.jitter || 0.25,
      rot, boxy: meta.boxy || 1.3, phase: rng() * 6 }), { part: 'arch', ...meta }));
  };
  const cragAngles = [0.20, 0.60, 0.97, 1.34, 1.68, 2.04, 2.40, 2.74, 2.95];
  for (const th of cragAngles) {
    const ca = Math.cos(th), sa = Math.sin(th);
    const tx = -AO * sa, ty = BO * ca;        // outward ellipse tangent (xy)
    const tl = Math.hypot(tx, ty) || 1;
    const tangentAngle = Math.atan2(ty, tx);
    const pull = 0.905 + (rng() - 0.5) * 0.035;
    const tanHalf = 7.4 + rng() * 3.4, radHalf = 6.6 + rng() * 2.4;
    block(0.985 * AO * ca * pull + (rng() - 0.5) * 2.0, BO * sa * pull + (rng() - 0.5) * 1.5, (rng() - 0.5) * 5.0,
      tanHalf, radHalf, 11.0 + rng() * 3.0,
      [(rng() - 0.5) * 0.22, (rng() - 0.5) * 0.7, tangentAngle + (rng() - 0.5) * 0.28],
      { tag: (th > 1.2 && th < 2.1) ? 'crown' : (th < 0.7 || th > 2.6 ? 'pillar' : 'ring'), warmth: 0.06 + rng() * 0.26, n: 16, jitter: 0.27 });
  }
  // Smaller lumps break up the smooth inside face of the ring without ever
  // closing the passage: they only poke a metre or two into the opening.
  for (const th of [0.40, 0.92, 1.58, 2.10, 2.66]) {
    const ca = Math.cos(th), sa = Math.sin(th);
    const tx = -AI * sa, ty = BI * ca;
    const tangentAngle = Math.atan2(ty, tx);
    const k = 0.045 + rng() * 0.045;
    block((AI * (1 - k) + AO * k) * ca + (rng() - 0.5) * 1.2, (BI * (1 - k) + BO * k) * sa + (rng() - 0.5) * 1.2, (rng() - 0.5) * 4.6,
      6.8 + rng() * 2.8, 6.4 + rng() * 2.0, 10.4 + rng() * 2.8,
      [(rng() - 0.5) * 0.2, (rng() - 0.5) * 0.6, tangentAngle + (rng() - 0.5) * 0.3],
      { tag: 'ring', warmth: 0.1 + rng() * 0.22, n: 16, jitter: 0.25 });
  }

  // Buttress boulders thicken the feet and push the silhouette sideways.
  const rubble = (x, y, z, rx, ry, rz, meta = {}) => {
    chunks.push(chunkFromHull(lumpPoints(rng, { x, y, z, rx, ry, rz, n: meta.n || 14, jitter: meta.jitter || 0.32,
      rot: [(rng() - 0.5) * 0.4, rng() * TAU, (rng() - 0.5) * 0.4], boxy: 1.28, phase: rng() * 6 }), { part: 'rubble', ...meta }));
  };
  rubble(-60.8, 6.2, 8.2, 8.2, 6.4, 8.8, { tag: 'buttress', warmth: 0.26 });
  rubble(-57.8, 4.8, -8.6, 7.4, 5.4, 7.8, { tag: 'buttress', warmth: 0.04 });
  rubble(-33.4, 6.2, 12.2, 8.6, 6.0, 7.8, { tag: 'buttress', warmth: 0.3 });
  rubble(-51.6, 3.0, 19.0, 5.0, 3.4, 4.5, { tag: 'skirt', warmth: 0.35 });
  rubble(61.4, 6.6, 8.2, 8.6, 6.4, 8.8, { tag: 'buttress', warmth: 0.24 });
  rubble(58.2, 5.0, -8.6, 7.2, 5.2, 7.6, { tag: 'buttress', warmth: 0.06 });
  rubble(31.4, 6.2, 11.6, 7.8, 5.4, 7.2, { tag: 'buttress', warmth: 0.28 });
  rubble(52.0, 3.1, 18.8, 4.8, 3.2, 4.5, { tag: 'skirt', warmth: 0.34 });
  // Back-side buttresses sit behind the pillars, never in the walk-through
  // passage: the opening stays a real ground-level tunnel along local +Z.
  rubble(-35.0, 5.6, -15.6, 9.2, 5.4, 7.4, { tag: 'buttress', warmth: -0.05 });
  rubble(33.6, 5.6, -15.6, 9.2, 5.4, 7.4, { tag: 'buttress', warmth: 0.04 });
  rubble(-25.6, 1.35, 16.8, 2.7, 1.9, 2.6, { tag: 'pebble', nav: false, warmth: 0.3, n: 11 });
  rubble(22.4, 1.2, 16.2, 2.5, 1.8, 2.4, { tag: 'pebble', nav: false, warmth: 0.3, n: 11 });
  rubble(-8.0, 0.95, 10.6, 2.0, 1.4, 2.1, { tag: 'pebble', nav: false, warmth: 0.25, n: 10 });
  rubble(6.4, 1.0, 12.2, 2.1, 1.5, 2.0, { tag: 'pebble', nav: false, warmth: 0.28, n: 10 });
  rubble(35.2, 0.9, 18.8, 1.9, 1.3, 1.9, { tag: 'pebble', nav: false, warmth: 0.25, n: 10 });
  rubble(-41.0, 1.0, 20.0, 2.2, 1.5, 2.0, { tag: 'pebble', nav: false, warmth: 0.3, n: 10 });
  return chunks;
}

function buildAnvil(rng) {
  const chunks = [];
  const block = (x, y, z, rx, ry, rz, rot, meta = {}) => {
    chunks.push(chunkFromHull(lumpPoints(rng, { x, y, z, rx, ry, rz, n: meta.n || 22, jitter: meta.jitter || 0.2,
      rot, boxy: meta.boxy || 1.32, phase: rng() * 6 }), { part: 'anvil', ...meta }));
  };
  // --- Cap: a thick, broad slab of deeply overlapping plates. The low jitter
  // and boxy silhouette keep large flat faces on top (the anvil's table) and
  // chiselled corners on its rim. The whole table leans slightly upward
  // toward the right, like the reference.
  block(0, 52.6, 0, 27.4, 11.5, 23.2, [0.025, 0.20, -0.038], { tag: 'slab', warmth: 0.2, jitter: 0.125, n: 26, boxy: 1.42 });
  block(-25.4, 51.2, 0.6, 24.8, 10.8, 22.4, [0.02, 0.55, -0.018], { tag: 'slab', warmth: 0.27, jitter: 0.13, n: 26, boxy: 1.4 });
  block(25.8, 53.6, -0.6, 24.6, 11.5, 22.4, [-0.02, -0.42, -0.07], { tag: 'slab', warmth: 0.14, jitter: 0.13, n: 26, boxy: 1.4 });
  block(-1.0, 50.2, 17.6, 29.4, 8.7, 14.8, [0.03, 0.08, -0.045], { tag: 'slab', warmth: 0.3, jitter: 0.15, n: 24, boxy: 1.35 });
  block(1.6, 52.2, -17.6, 30.0, 9.2, 15.4, [-0.03, -0.2, -0.035], { tag: 'slab', warmth: 0.1, jitter: 0.15, n: 24, boxy: 1.35 });
  block(-25.4, 49.8, 14.4, 17.0, 8.7, 14.0, [0.02, 0.35, -0.035], { tag: 'slab', warmth: 0.34, jitter: 0.17, n: 20 });
  block(25.8, 52.0, 14.4, 17.0, 9.0, 14.0, [0.0, -0.3, -0.07], { tag: 'slab', warmth: 0.22, jitter: 0.17, n: 20 });
  block(-25.4, 50.6, -14.8, 17.0, 8.8, 14.0, [-0.02, 0.3, -0.025], { tag: 'slab', warmth: 0.1, jitter: 0.17, n: 20 });
  block(26.0, 52.8, -15.0, 16.8, 9.1, 14.0, [-0.02, -0.35, -0.055], { tag: 'slab', warmth: 0.06, jitter: 0.17, n: 20 });

  // --- Pedestal: three convex tower masses stacked like an hourglass: a broad
  // flared foot, a pinched waist and a wide crown that disappears into the slab.
  const tower = (o, meta) => chunks.push(chunkFromHull(towerPoints(rng, o), { part: 'pedestal', ...meta }));
  tower({ x: 0, z: 0, baseY: -5, topY: 23, rx: 28.4, rz: 22.4, sides: 9, twist: 0.28, wobble: 0.18,
    rings: [[0, 1.0], [0.14, 0.95], [0.36, 0.77], [0.6, 0.58], [0.84, 0.44], [1.0, 0.41]] },
    { tag: 'pedestal', warmth: 0.14 });
  tower({ x: 0.6, z: -0.3, baseY: 15, topY: 40, rx: 14.6, rz: 13.4, sides: 8, twist: -0.3, wobble: 0.2,
    rings: [[0, 1.0], [0.25, 0.88], [0.55, 0.82], [0.82, 0.94], [1.0, 1.15]] },
    { tag: 'pedestal', warmth: 0.04 });
  tower({ x: 0.2, z: 0, baseY: 29, topY: 50.5, rx: 12.4, rz: 11.4, sides: 9, twist: 0.22, wobble: 0.18,
    rings: [[0, 0.9], [0.24, 0.97], [0.46, 1.2], [0.68, 1.5], [0.86, 1.8], [1.0, 2.0]] },
    { tag: 'pedestal', warmth: 0.12 });

  // --- Flared foot chunks and rubble: the base is far wider than the waist.
  const foot = (x, y, z, rx, ry, rz, meta = {}) => {
    chunks.push(chunkFromHull(lumpPoints(rng, { x, y, z, rx, ry, rz, n: meta.n || 16, jitter: meta.jitter || 0.27,
      rot: [(rng() - 0.5) * 0.3, rng() * TAU, (rng() - 0.5) * 0.3], boxy: 1.28, phase: rng() * 6 }), { part: 'foot', ...meta }));
  };
  foot(-18.4, 6.6, 11.6, 13.6, 7.6, 11.8, { tag: 'foot', warmth: 0.3 });
  foot(17.8, 7.0, 11.4, 14.2, 7.8, 12.2, { tag: 'foot', warmth: 0.22 });
  foot(-19.4, 6.2, -11.8, 13.2, 7.2, 11.6, { tag: 'foot', warmth: 0.02 });
  foot(19.2, 6.4, -11.6, 13.8, 7.4, 12.0, { tag: 'foot', warmth: 0.06 });
  foot(-26.8, 5.4, 1.4, 9.6, 6.0, 12.0, { tag: 'foot', warmth: 0.2 });
  foot(27.2, 5.8, 0.6, 9.8, 6.2, 12.2, { tag: 'foot', warmth: 0.12 });
  foot(-34.4, 3.5, 14.8, 4.8, 3.5, 4.6, { tag: 'skirt', warmth: 0.3, n: 13 });
  foot(34.6, 3.3, 14.0, 4.5, 3.3, 4.5, { tag: 'skirt', warmth: 0.26, n: 13 });
  foot(-35.4, 3.1, -9.8, 4.2, 3.0, 4.2, { tag: 'skirt', warmth: 0.1, n: 13 });
  foot(35.8, 3.4, -8.8, 4.5, 3.3, 4.4, { tag: 'skirt', warmth: 0.14, n: 13 });
  foot(-5.2, 2.7, 17.4, 5.4, 3.6, 4.7, { tag: 'skirt', warmth: 0.3, n: 13 });
  foot(7.2, 2.5, 17.6, 4.8, 3.2, 4.4, { tag: 'skirt', warmth: 0.28, n: 13 });
  foot(-1.2, 2.4, -18.0, 5.7, 3.6, 4.5, { tag: 'skirt', warmth: 0.1, n: 13 });
  foot(12.4, 1.05, 21.6, 2.5, 1.7, 2.4, { tag: 'pebble', nav: false, warmth: 0.3, n: 11 });
  foot(-14.4, 1.0, 21.2, 2.4, 1.7, 2.3, { tag: 'pebble', nav: false, warmth: 0.3, n: 11 });
  foot(28.0, 0.95, 19.6, 2.0, 1.4, 2.0, { tag: 'pebble', nav: false, warmth: 0.25, n: 10 });
  foot(-25.6, 0.9, 19.8, 2.2, 1.5, 2.1, { tag: 'pebble', nav: false, warmth: 0.25, n: 10 });
  return chunks;
}

function buildTor(rng) {
  const chunks = [];
  // A true closed tor: twelve overlapping convex voussoirs around a standing
  // ellipse make one thick continuous ring, leaving a real hollow window
  // (roughly 34 m wide x 24 m tall) through its centre.
  const AO = 42.8, BO = 38.2, AI = 17.0, BI = 12.0, CY = 45.0;
  const N = 12, HALF = 0.315;
  for (let i = 0; i < N; i++) {
    const th = (i + 0.5) * TAU / N + 0.08;
    const depth = 16.8 + 1.2 * Math.cos(th * 2 - 0.7) + (rng() - 0.5) * 1.1;
    const dr = 1 + (rng() - 0.5) * 0.055;
    const pts = archWedgePoints(rng, {
      ao: AO * dr, bo: BO * dr, ai: AI * (1 + (rng() - 0.5) * 0.035), bi: BI * (1 + (rng() - 0.5) * 0.04),
      th, half: HALF, depth, centerY: CY, nU: 4, bulge: 0.06, radialJitter: 0.062,
    });
    chunks.push(chunkFromHull(pts, { part: 'ring', tag: 'ring', warmth: 0.12 + 0.11 * Math.sin(th + 0.4) }));
  }

  // Crag boulders hug the outer rim so the ring reads as weathered boulder
  // rock instead of a clean geometric doughnut.
  const cragAngles = [0.35, 0.86, 1.34, 1.82, 2.26, 2.82, 3.32, 3.86, 4.42, 4.96, 5.48, 5.96];
  for (const th of cragAngles) {
    const ca = Math.cos(th), sa = Math.sin(th);
    const tx = -AO * sa, ty = BO * ca, tl = Math.hypot(tx, ty) || 1;
    const tangentAngle = Math.atan2(ty, tx);
    const pull = 0.945 + (rng() - 0.5) * 0.035;
    chunks.push(chunkFromHull(lumpPoints(rng, {
      x: AO * ca * pull + (rng() - 0.5) * 1.8, y: CY + BO * sa * pull + (rng() - 0.5) * 1.4, z: (rng() - 0.5) * 4.6,
      rx: 8.2 + rng() * 3.2, ry: 7.0 + rng() * 2.4, rz: 10.8 + rng() * 2.6, n: 16, jitter: 0.27,
      rot: [(rng() - 0.5) * 0.2, (rng() - 0.5) * 0.7, tangentAngle + (rng() - 0.5) * 0.3], boxy: 1.3, phase: rng() * 6,
    }), { part: 'ring', tag: 'crag', warmth: 0.06 + rng() * 0.26 }));
  }
  // Inner-rim lumps make the hollow window irregular like the reference tor
  // while keeping its centre completely open.
  for (const th of [0.42, 1.04, 1.66, 2.28, 2.92, 3.56]) {
    const ca = Math.cos(th), sa = Math.sin(th);
    const tx = -AI * sa, ty = BI * ca;
    const tangentAngle = Math.atan2(ty, tx);
    const k = 0.055 + rng() * 0.045;
    chunks.push(chunkFromHull(lumpPoints(rng, {
      x: (AI * (1 - k) + AO * k) * ca + (rng() - 0.5) * 1.2, y: CY + (BI * (1 - k) + BO * k) * sa + (rng() - 0.5) * 1.2,
      z: (rng() - 0.5) * 4.2, rx: 6.6 + rng() * 2.6, ry: 6.4 + rng() * 2.0, rz: 10.2 + rng() * 2.6,
      n: 16, jitter: 0.25, rot: [(rng() - 0.5) * 0.2, (rng() - 0.5) * 0.6, tangentAngle + (rng() - 0.5) * 0.3],
      boxy: 1.3, phase: rng() * 6,
    }), { part: 'ring', tag: 'crag', warmth: 0.1 + rng() * 0.22 }));
  }

  // Rubble skirt around the foot, mirroring the arch's broken boulder base.
  const rubble = (x, y, z, rx, ry, rz, meta = {}) => {
    chunks.push(chunkFromHull(lumpPoints(rng, { x, y, z, rx, ry, rz, n: meta.n || 15, jitter: meta.jitter || 0.3,
      rot: [(rng() - 0.5) * 0.35, rng() * TAU, (rng() - 0.5) * 0.35], boxy: 1.28, phase: rng() * 6 }), { part: 'skirt', ...meta }));
  };
  rubble(-31.0, 6.2, 12.4, 12.8, 8.2, 10.4, { tag: 'buttress', warmth: 0.3 });
  rubble(-10.4, 5.6, 15.4, 10.2, 6.6, 8.8, { tag: 'buttress', warmth: 0.26 });
  rubble(15.4, 5.6, 15.0, 11.4, 6.8, 9.2, { tag: 'buttress', warmth: 0.28 });
  rubble(34.4, 5.4, 9.0, 9.6, 6.2, 9.8, { tag: 'buttress', warmth: 0.2 });
  rubble(-39.2, 5.4, 1.6, 10.0, 6.6, 10.4, { tag: 'buttress', warmth: 0.16 });
  rubble(40.6, 5.8, -2.2, 10.0, 6.6, 10.4, { tag: 'buttress', warmth: 0.1 });
  rubble(-15.0, 6.2, -13.4, 12.6, 7.2, 9.2, { tag: 'buttress', warmth: 0.04 });
  rubble(20.0, 6.2, -13.0, 11.6, 7.2, 9.2, { tag: 'buttress', warmth: 0.02 });
  rubble(1.0, 5.6, -15.2, 10.6, 6.2, 8.0, { tag: 'buttress', warmth: 0.06 });
  rubble(-20.2, 1.8, 20.8, 3.0, 2.0, 2.8, { tag: 'pebble', nav: false, warmth: 0.3, n: 11 });
  rubble(4.8, 1.6, 20.6, 2.6, 1.8, 2.5, { tag: 'pebble', nav: false, warmth: 0.3, n: 11 });
  rubble(28.4, 1.8, 19.8, 2.7, 1.9, 2.6, { tag: 'pebble', nav: false, warmth: 0.26, n: 11 });
  rubble(-42.8, 2.2, 13.4, 3.0, 2.1, 2.8, { tag: 'pebble', nav: false, warmth: 0.22, n: 11 });
  rubble(43.6, 2.1, 12.6, 2.7, 1.9, 2.6, { tag: 'pebble', nav: false, warmth: 0.2, n: 11 });
  rubble(-3.0, 1.1, 22.2, 1.9, 1.3, 1.8, { tag: 'pebble', nav: false, warmth: 0.3, n: 10 });
  rubble(12.6, 1.1, 22.4, 1.8, 1.25, 1.8, { tag: 'pebble', nav: false, warmth: 0.26, n: 10 });
  return chunks;
}

const BUILDERS = { 'tall-sharp-spire': buildSpire, 'natural-arch': buildArch, 'cantilevered-anvil': buildAnvil, 'natural-hollow-tor': buildTor };

// ---------------------------------------------------------------------------
// Colour treatment
// ---------------------------------------------------------------------------
// Dust's old boulders are a single matte grey-brown. The reference sheet shows
// weathered limestone: cool grey flats in shadow, warmer sand-coloured planes
// and pale dusty tops. Colour is baked per face into a vertex-colour attribute
// so the whole formation stays one draw call.
const ROCK_COOL = new THREE.Color('#60686e');
const ROCK_MID = new THREE.Color('#84837e');
const ROCK_WARM = new THREE.Color('#aba08c');
const ROCK_LIGHT = new THREE.Color('#d9ccb4');

function colorForFace(out, n, cx, cy, cz, chunkWarmth, faceRand, bounds) {
  const h = clamp((cy - bounds.minY) / Math.max(1, bounds.maxY - bounds.minY), 0, 1);
  // Chunk warmth + low-frequency strata pick a hue between cool shadowed
  // slate and sun-baked sand. Upward planes go pale and dusty; undersides
  // cool down. A larger per-face jitter gives the strong faceted read of the
  // reference sheet (facet shading alone was too flat under Dust's bright sun).
  const warm = clamp(0.38 + chunkWarmth * 0.52 + 0.11 * Math.sin(cy * 0.17 + cx * 0.11) + 0.13 * (faceRand - 0.5), 0.03, 0.97);
  out.copy(ROCK_COOL).lerp(ROCK_MID, clamp(warm * 1.9, 0, 1)).lerp(ROCK_WARM, clamp((warm - 0.32) * 1.22, 0, 1));
  const up = clamp(n[1], -1, 1);
  if (up > 0.04) out.lerp(ROCK_LIGHT, up * 0.46);
  else out.multiplyScalar(1 + up * 0.22);
  out.multiplyScalar(0.90 + faceRand * 0.32 + 0.05 * h);
  return out;
}

// ---------------------------------------------------------------------------
// Geometry assembly
// ---------------------------------------------------------------------------
function buildFormation(id) {
  const def = getRockFormationDef(id);
  const rng = mulberry32(0x7a4c0000 ^ hashString(id));
  const chunks = BUILDERS[id](rng);

  // Bounds over every chunk.
  const bounds = { minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
  let triCount = 0;
  for (const c of chunks) {
    bounds.minX = Math.min(bounds.minX, c.min[0]); bounds.minY = Math.min(bounds.minY, c.min[1]); bounds.minZ = Math.min(bounds.minZ, c.min[2]);
    bounds.maxX = Math.max(bounds.maxX, c.max[0]); bounds.maxY = Math.max(bounds.maxY, c.max[1]); bounds.maxZ = Math.max(bounds.maxZ, c.max[2]);
    triCount += c.tris.length / 9;
  }
  bounds.width = bounds.maxX - bounds.minX;
  bounds.depth = bounds.maxZ - bounds.minZ;
  bounds.height = bounds.maxY - bounds.minY;
  bounds.groundHeight = bounds.maxY;       // datum y = 0 is the intended ground plane
  bounds.clearGroundY = bounds.maxY;        // metres above the seating datum
  bounds.center = [(bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2, (bounds.minZ + bounds.maxZ) / 2];

  const positions = new Float32Array(triCount * 9);
  const colors = new Float32Array(triCount * 9);
  const col = new THREE.Color();
  let o = 0, fc = 0;
  for (const chunk of chunks) {
    const t = chunk.tris;
    for (let i = 0; i < t.length; i += 9) {
      const ax = t[i], ay = t[i + 1], az = t[i + 2];
      const bx = t[i + 3], by = t[i + 4], bz = t[i + 5];
      const cx = t[i + 6], cy = t[i + 7], cz = t[i + 8];
      // Face normal from winding (outward from the hull).
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const mx = (ax + bx + cx) / 3, my = (ay + by + cy) / 3, mz = (az + bz + cz) / 3;
      const faceRand = fract(Math.sin(mx * 12.9898 + my * 37.719 + mz * 78.233 + chunk.warmth * 11.0) * 43758.5453);
      colorForFace(col, [nx, ny, nz], mx, my, mz, chunk.warmth, faceRand, bounds);
      positions.set([ax, ay, az, bx, by, bz, cx, cy, cz], o);
      for (let k = 0; k < 3; k++) { colors[o + k * 3] = col.r; colors[o + k * 3 + 1] = col.g; colors[o + k * 3 + 2] = col.b; }
      o += 9; fc++;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals(); // non-indexed -> flat per-face normals
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  geometry.name = 'rock-formation-' + id;

  for (let i = 0; i < chunks.length; i++) chunks[i].index = i;
  const colliderChunks = chunks.filter((c) => c.collide);
  return {
    id, def, geometry, chunks, bounds,
    stats: {
      triangles: triCount, vertices: triCount * 3, chunks: chunks.length,
      colliderChunks: colliderChunks.length, navChunks: colliderChunks.filter((c) => c.nav).length,
      trianglesPerChunk: Math.round(triCount / chunks.length * 10) / 10,
    },
  };
}

function fract(x) { return x - Math.floor(x); }

const _cache = new Map();
// Returns the shared, immutable formation description. Geometry is cached;
// callers must not mutate it (meshes share it between placements).
export function getRockFormation(id) {
  let f = _cache.get(id);
  if (!f) { f = buildFormation(id); _cache.set(id, f); }
  return f;
}

// Studio/game material: same matte, flat-shaded response as the scenery
// boulders, with per-face baked colour. Fog behaviour is intentionally left
// to the caller so the studio renderer and the client can share the material.
export function createRockFormationMaterial(overrides = {}) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, vertexColors: true, roughness: 1, metalness: 0, flatShading: true, ...overrides,
  });
  mat.name = 'rock-formation-stone';
  return mat;
}

// Convenience for callers that want a ready-to-add mesh. `y` is the seating
// datum (the ground plane of the model); scale is a single uniform number.
export function buildRockFormationMesh(id, { material = null, scale = 1, yaw = 0, position = null, name = '' } = {}) {
  const f = getRockFormation(id);
  const mesh = new THREE.Mesh(f.geometry, material || createRockFormationMaterial());
  mesh.name = name || ('rock-formation-' + id);
  mesh.scale.setScalar(scale);
  mesh.rotation.y = yaw;
  if (position) mesh.position.set(position[0], position[1], position[2]);
  mesh.userData.rockFormation = id;
  mesh.userData.isRockFormation = true;
  mesh.userData.formation = f;
  return mesh;
}

// ---------------------------------------------------------------------------
// Collision shapes
// ---------------------------------------------------------------------------
// Convex hull of a 2D point cloud (Andrew's monotone chain), CCW.
function hullXZ(pts) {
  if (pts.length < 3) return [];
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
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
  let area = 0;
  for (let i = 0; i < hull.length; i++) { const a = hull[i], b = hull[(i + 1) % hull.length]; area += a[0] * b[1] - b[0] * a[1]; }
  if (area < 0) hull.reverse();
  return hull;
}

// Horizontal slices of a closed triangle mesh between yStart..yStop. Returns
// the convex hull (CCW) at each level; for a convex chunk this is exact.
export function sliceTrisToLevels(tris, yStart, yStop, step = ROCK_LEVEL_STEP) {
  const levels = [];
  if (!(yStop - yStart > 0.1)) return levels;
  const nL = Math.floor((yStop - yStart) / step) + 1;
  const buckets = Array.from({ length: nL }, () => []);
  const triCount = tris.length / 9;
  for (let t = 0; t < triCount; t++) {
    const b = t * 9;
    const lo = Math.min(tris[b + 1], tris[b + 4], tris[b + 7]);
    const hi = Math.max(tris[b + 1], tris[b + 4], tris[b + 7]);
    if (hi < yStart || lo > yStop) continue;
    const s0 = Math.max(0, Math.ceil((lo - yStart) / step));
    const s1 = Math.min(nL - 1, Math.floor((hi - yStart) / step));
    for (let s = s0; s <= s1; s++) {
      const y = yStart + s * step, bucket = buckets[s];
      for (let e = 0; e < 3; e++) {
        const p = b + e * 3, q = b + ((e + 1) % 3) * 3;
        const py = tris[p + 1], qy = tris[q + 1];
        const dy = qy - py;
        if (Math.abs(dy) < 1e-9) continue;
        const u = (y - py) / dy;
        if (u >= 0 && u <= 1) bucket.push([tris[p] + (tris[q] - tris[p]) * u, tris[p + 2] + (tris[q + 2] - tris[p + 2]) * u]);
      }
    }
  }
  for (let s = 0; s < nL; s++) {
    const hull = hullXZ(buckets[s]);
    if (hull.length >= 3) levels.push({ y: yStart + s * step, poly: hull });
  }
  return levels;
}

// Transform a chunk's local triangles into world space for a placement, and
// produce the t:3 collider records the rest of the game already understands:
//   { t: 3, x, z, levels: [{ y, poly }], tris: Float32Array, rockFormation }
// Every chunk stays below the collision grid's neighbour radius (a 3x3 query
// around the player always sees it), and the high overhang chunks keep their
// `tris` for arrows/bullets even when their `levels` array is empty (no body
// can reach them, so they add no navmesh circle).
export function buildRockFormationColliders(id, placement = {}, options = {}) {
  const f = getRockFormation(id);
  const x = placement.x || 0, y = placement.y || 0, z = placement.z || 0;
  const yaw = placement.yaw || 0, scale = placement.scale === undefined ? 1 : placement.scale;
  const sampleGround = typeof options.sampleGround === 'function' ? options.sampleGround : () => 0;
  const playerHeight = options.playerHeight === undefined ? DEFAULT_PLAYER_HEIGHT : options.playerHeight;
  const jumpHeight = options.jumpHeight === undefined ? DEFAULT_JUMP_HEIGHT : options.jumpHeight;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const out = [];

  for (const chunk of f.chunks) {
    if (!chunk.collide) continue;
    const src = chunk.tris;
    const tris = new Float32Array(src.length);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, maxYc = -Infinity;
    for (let i = 0; i < src.length; i += 3) {
      // Three.js rotation.y = yaw maps local (x,z) -> (x*cos + z*sin, -x*sin + z*cos).
      const lx = src[i] * scale, ly = src[i + 1] * scale, lz = src[i + 2] * scale;
      const wx = x + lx * cy + lz * sy;
      const wy = y + ly;
      const wz = z - lx * sy + lz * cy;
      tris[i] = wx; tris[i + 1] = wy; tris[i + 2] = wz;
      if (wx < minX) minX = wx; if (wx > maxX) maxX = wx;
      if (wz < minZ) minZ = wz; if (wz > maxZ) maxZ = wz;
      if (wy > maxYc) maxYc = wy;
    }
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    const rMax = Math.max(Math.hypot(minX - cx, minZ - cz), Math.hypot(maxX - cx, maxZ - cz));
    // Terrain band around this chunk, mirroring boulderLevels().
    let gLo = Infinity, gHi = -Infinity;
    for (let ring = 0; ring <= 1; ring++) {
      const rad = ring ? rMax : rMax * 0.55;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU;
        const h = sampleGround(cx + Math.cos(a) * rad, cz + Math.sin(a) * rad);
        if (h < gLo) gLo = h;
        if (h > gHi) gHi = h;
      }
    }
    const yMin = Math.min(...tris.filter((_, i) => i % 3 === 1));
    const yMax = maxYc;
    const yStart = Math.max(yMin, gLo - 0.6);
    const yStop = Math.min(yMax, gHi + playerHeight + jumpHeight + 0.5);
    const levels = sliceTrisToLevels(tris, yStart, yStop, ROCK_LEVEL_STEP);
    // Step-over rubble is below the walking body's knee: it still supports the
    // player's feet (tris) but is not a navigation obstacle.
    const lowRubble = yMax <= gLo + STEP_OVER_LIMIT + 0.05;
    const nav = chunk.nav && !lowRubble && levels.length > 0;
    out.push({
      t: 3, x: cx, z: cz, levels, tris,
      // A slab/anvil chunk can be wider than the fixed 32 m collision cell.
      // These half-extents let addCollider() register it in every cell it
      // touches so nearbyColliders() never misses a far edge of the chunk.
      gridHalfX: (maxX - minX) / 2 + 1.5, gridHalfZ: (maxZ - minZ) / 2 + 1.5,
      rockFormation: { id, chunk: chunk.index, tag: chunk.tag, part: chunk.part, nav, chunkHeight: chunk.height },
    });
  }
  return out;
}

// Small helper for tests and for placement code: world-space bounding box of
// a placed formation (uniform scale + yaw around +Y).
export function rockFormationWorldBounds(id, placement = {}) {
  const f = getRockFormation(id);
  const x = placement.x || 0, y = placement.y || 0, z = placement.z || 0;
  const yaw = placement.yaw || 0, scale = placement.scale === undefined ? 1 : placement.scale;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const b = f.bounds;
  const min = [Infinity, y + b.minY * scale, Infinity], max = [-Infinity, y + b.maxY * scale, -Infinity];
  for (const lx of [b.minX, b.maxX]) for (const lz of [b.minZ, b.maxZ]) {
    const wx = x + lx * scale * cy + lz * scale * sy, wz = z - lx * scale * sy + lz * scale * cy;
    if (wx < min[0]) min[0] = wx; if (wx > max[0]) max[0] = wx;
    if (wz < min[2]) min[2] = wz; if (wz > max[2]) max[2] = wz;
  }
  return { min, max, width: max[0] - min[0], height: max[1] - min[1], depth: max[2] - min[2] };
}
