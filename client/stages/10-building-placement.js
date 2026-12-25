'use strict';
// Dust client stage: Building piece catalog/materials, polygon helpers, collider registration and floor/wall/stairs placement computation.
// Loaded in manifest order by client/boot.js as a classic script so stages share
// the same global lexical environment. See client/README.md before editing.
// ---------------- Building system ----------------
// Shared building-piece + tier manifest (shared/building-pieces.js). This is
// the only structural piece/tier/cost/C4 table; these names are stage-wide.
const {
  TIERS, PIECES, normalizeTier, isStructuralPiece, isStructuralTier, tierIndex,
  buildCost, upgradeCost, buildC4Hits, isDoorType, DOOR_TYPES, doorC4Hits,
  detailBuilderKey, lodBuilderKey, BUILD_LOD_DISTANCE,
  isWallType, pieceHeight, WALL_TYPES, HALF_WALL_HEIGHT,
  WALL_HEIGHT, FOUNDATION_STEP, FOUNDATION_RISE, FOUNDATION_SINK, FOUNDATION_MAX_SLOPE,
  FOUNDATION_MAX_ABOVE_GROUND, foundationTerrainFit, foundationSnapReason,
} = globalThis.DustBuildingPieces;
// ============================================================
// Eight piece types build on a shared 3 m module: foundations are placed
// freely at the aim point (equilateral triangles get the same side length as
// the square foundation), while walls, floors and stairs attach to the edges
// of whichever foundation they belong to. Foundations set the build's shared
// floor level. Everything is kept in BUILD (declared near the player state) so
// hotbar hooks can branch on it at load without a temporal dead zone.
const BUILD_CELL = 3;          // grid pitch in metres
const BUILD_REACH = 8;         // how far the player may aim to place
const SNAP_JOIN2 = 2.25;       // (1.5 m)^2: aim within this of a mirrored centre snaps the join
const MAX_PIECES = 500;        // hard cap, toast when hit
const WALL_T = 0.25;           // wall thickness
const WALL_H = WALL_HEIGHT;    // wall height (shared manifest: 3 m)
// Half a wall = 1.5 m: the up/down step offered when a snapped foundation is
// looked above/below its neighbour's snap point. Shared constants live in
// shared/building-pieces.js so the server validates the exact same numbers.
const FOUND_STEP = FOUNDATION_STEP;
// Wall tops are landings, not just blockers. A wall is only 0.25 m thick while
// the walking body is 1.2 m wide, so allow the feet to be supported a little
// outside the narrow cap (0.33 m each side). This is what makes hopping from
// a stair ledge at half wall height up onto the adjacent wall reasonably easy.
const WALL_TOP_MARGIN = PLAYER_RADIUS * 0.55;
const FOUND_RISE = FOUNDATION_RISE; // foundation top = max terrain + this (<= step-over)
const FLOOR_T = 0.2;           // floor slab thickness
const DOOR_W = 1.5;            // doorway opening width. The brief says 1.0 m, but
const DOOR_H = 2.1;            // a 1.2 m-wide player + 0.6 m radius cannot fit a
                               // 1.0 m gap; 1.5 m leaves ~0.15 m per side.
const WIN_W = 1.2, WIN_H = 1.2, WIN_SILL = 1.0;
const ST_W = 1.2;              // stair width
const ST_TREAD = 0.5;          // stair tread depth per step
const ST_RISE_MAX = 0.5;       // max riser height (walkable step)
// L/U ladders mirror the reference photos: treads on 45° stringers (tread
// depth = riser height), nine risers per flight over the full wall height.
const LADDER_RISERS = 18;      // ladder riser count, 9 per flight
const MAX_SLOPE = FOUNDATION_MAX_SLOPE;            // shared manifest: 0.9
const MAX_ABOVE_GROUND = FOUNDATION_MAX_ABOVE_GROUND; // shared manifest: 1.5 — a snapped top this far above the ground is a pillar, not a foundation
const FOUND_SINK = FOUNDATION_SINK;                // how far the slab buries under its lowest point

// Shared palette (same colours as the cabin, fog-capped like every other mat).
const buildMatStone = new THREE.MeshStandardMaterial({ color: 0x7d7a72, roughness: 1 });
const buildMatPlank = new THREE.MeshStandardMaterial({ color: 0x9a7b52, roughness: 1 });
const buildMatPlankD = new THREE.MeshStandardMaterial({ color: 0x8a6d47, roughness: 1 });
const buildMatGlass = new THREE.MeshStandardMaterial({
  color: 0xbfd8e8, transparent: true, opacity: 0.32, roughness: 0.1, metalness: 0,
});
// Detail palette in the same hand-built style as the door: warm alternating
// boards, dark timber framing, pale stone trim, black iron nails and brass caps.
const buildMatPlankL = new THREE.MeshStandardMaterial({ color: 0xb2905f, roughness: 0.95 });
const buildMatPlankR = new THREE.MeshStandardMaterial({ color: 0xa07d50, roughness: 0.96 });
const buildMatTimber = new THREE.MeshStandardMaterial({ color: 0x5d4229, roughness: 0.95 });
const buildMatTimberL = new THREE.MeshStandardMaterial({ color: 0x795736, roughness: 0.95 });
const buildMatStoneL = new THREE.MeshStandardMaterial({ color: 0xa29d92, roughness: 1 });
const buildMatStoneD = new THREE.MeshStandardMaterial({ color: 0x625f59, roughness: 1 });
const buildMatMortar = new THREE.MeshStandardMaterial({ color: 0x46423c, roughness: 1 });
const buildMatIronD = new THREE.MeshStandardMaterial({ color: 0x333940, roughness: 0.55, metalness: 0.55 });
const buildMatBrassD = new THREE.MeshStandardMaterial({ color: 0xcda14b, roughness: 0.4, metalness: 0.6 });
// Stone / Metal / High Quality Metal structural palettes. Each tier gets its
// own material family plus its own high-detail geometry builders (stage 11).
const buildMatBlock = new THREE.MeshStandardMaterial({ color: 0x8f8c83, roughness: 1 });
const buildMatBlockL = new THREE.MeshStandardMaterial({ color: 0xb2ada1, roughness: 1 });
const buildMatBlockD = new THREE.MeshStandardMaterial({ color: 0x6c6a64, roughness: 1 });
const buildMatSteel = new THREE.MeshStandardMaterial({ color: 0x69747e, roughness: 0.52, metalness: 0.62 });
const buildMatSteelL = new THREE.MeshStandardMaterial({ color: 0x99a6b1, roughness: 0.42, metalness: 0.68 });
const buildMatSteelD = new THREE.MeshStandardMaterial({ color: 0x3b444d, roughness: 0.58, metalness: 0.6 });
const buildMatSteelTrim = new THREE.MeshStandardMaterial({ color: 0x8b98a4, roughness: 0.36, metalness: 0.75 });
const buildMatHq = new THREE.MeshStandardMaterial({ color: 0x35424f, roughness: 0.28, metalness: 0.82 });
const buildMatHqL = new THREE.MeshStandardMaterial({ color: 0xaebcca, roughness: 0.2, metalness: 0.9 });
const buildMatHqD = new THREE.MeshStandardMaterial({ color: 0x1d2630, roughness: 0.34, metalness: 0.8 });
const buildMatHqGold = new THREE.MeshStandardMaterial({ color: 0xe2bc64, roughness: 0.22, metalness: 0.88 });
for (const m of [buildMatStone, buildMatPlank, buildMatPlankD, buildMatGlass, buildMatPlankL, buildMatPlankR, buildMatTimber, buildMatTimberL, buildMatStoneL, buildMatStoneD, buildMatMortar, buildMatIronD, buildMatBrassD,
  buildMatBlock, buildMatBlockL, buildMatBlockD, buildMatSteel, buildMatSteelL, buildMatSteelD, buildMatSteelTrim, buildMatHq, buildMatHqL, buildMatHqD, buildMatHqGold]) capFog(m);
// Far-LOD solid-colour materials: one per tier, shared by every piece/tier far
// primitive. LOD meshes are never colliders and never carry buildDetail flags.
const buildLodMats = {
  wood: new THREE.MeshStandardMaterial({ color: 0x927453, roughness: 1 }),
  stone: new THREE.MeshStandardMaterial({ color: 0x908d85, roughness: 1 }),
  metal: new THREE.MeshStandardMaterial({ color: 0x6f7b86, roughness: 0.6, metalness: 0.4 }),
  high_quality_metal: new THREE.MeshStandardMaterial({ color: 0x596b7d, roughness: 0.35, metalness: 0.6 }),
};
for (const m of Object.values(buildLodMats)) capFog(m);

// Ghost preview material: recoloured green/red per frame from validity.
const buildGhostMat = new THREE.MeshBasicMaterial({
  color: 0x3dff88, transparent: true, opacity: 0.5, depthWrite: false,
});

const buildGroup = new THREE.Group();
scene.add(buildGroup);

const unitBox = new THREE.BoxGeometry(1, 1, 1);
// Shared small geometry + helpers for the decorative building-piece meshes.
// Details live in a child group so the original structural meshes (which the
// collision, floor, stair and ghost probes rely on) remain untouched.
const buildRivetGeo = new THREE.IcosahedronGeometry(1, 0);
function addBuildDetail(group, x, y, z, ry) {
  const det = new THREE.Group();
  det.name = 'build-detail';
  det.userData.buildHigh = true;
  det.position.set(x || 0, y || 0, z || 0);
  if (ry) det.rotation.y = ry;
  group.add(det);
  group.userData.buildDetail = det;
  return det;
}
function bdBox(parent, w, h, d, x, y, z, mat, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(unitBox, mat);
  m.scale.set(w, h, d); m.position.set(x, y, z);
  if (rx) m.rotation.x = rx; if (ry) m.rotation.y = ry; if (rz) m.rotation.z = rz;
  m.userData.buildDetail = true;
  parent.add(m); return m;
}
function bdRivet(parent, x, y, z, sx, sy, sz, mat = buildMatIronD, ry = 0) {
  const m = new THREE.Mesh(buildRivetGeo, mat);
  m.position.set(x, y, z); m.scale.set(sx, sy, sz); if (ry) m.rotation.y = ry;
  m.userData.buildDetail = true;
  parent.add(m); return m;
}
// Fill a rectangular wall bay with alternating vertical boards (detail local).
function bdBoardPanel(parent, x0, x1, y0, y1, z, mats, boards) {
  const n = boards || Math.max(1, Math.round((x1 - x0) / 0.47));
  const gap = 0.014, w = ((x1 - x0) - gap * (n - 1)) / n;
  for (let i = 0; i < n; i++) {
    const cx = x0 + w / 2 + i * (w + gap);
    bdBox(parent, w, y1 - y0, 0.012, cx, (y0 + y1) / 2, z, mats[i % mats.length]);
  }
}

// Equilateral triangle footprint: side length equals BUILD_CELL, the same as
// the square foundation, so tiles sit flush side by side. Vertices lie on a
// circle of radius s/√3 around the centroid. Foundations carry a continuous
// yaw (not fixed grid steps): the preview rotates with the camera so a
// triangle always points away from the player and a square stays aligned with
// the view.
const TRI_R = BUILD_CELL / Math.sqrt(3);
function triLocalPoly(yaw) {
  const pts = [];
  for (let k = 0; k < 3; k++) {
    const a = Math.PI / 2 + k * (Math.PI * 2 / 3) + yaw;
    pts.push([TRI_R * Math.cos(a), TRI_R * Math.sin(a)]);
  }
  return pts;
}

// Build a closed prism (y 0..1) over a CCW XZ polygon. Non-indexed so the
// faces stay flat-shaded; winding chosen so caps/sides face outward.
function triPrismGeometry(pts) {
  const pos = [];
  const P = (k) => pts[k];
  const y0 = 0, y1 = 1;
  pos.push(P(0)[0], y0, P(0)[1], P(1)[0], y0, P(1)[1], P(2)[0], y0, P(2)[1]); // bottom
  pos.push(P(0)[0], y1, P(0)[1], P(2)[0], y1, P(2)[1], P(1)[0], y1, P(1)[1]); // top
  for (let k = 0; k < 3; k++) {
    const a = P(k), b = P((k + 1) % 3);
    pos.push(a[0], y0, a[1], b[0], y1, b[1], b[0], y0, b[1]);
    pos.push(a[0], y0, a[1], a[0], y1, a[1], b[0], y1, b[1]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

// Cached yaw-0 triangle prism: yaw is applied through mesh rotation so the
// ghost never rebuilds geometry as the camera turns.
const TRI_GEO = triPrismGeometry(triLocalPoly(0));

// ---- small geometry helpers ------------------------------------------
function polyCentroid(poly) {
  let x = 0, z = 0;
  for (const p of poly) { x += p[0]; z += p[1]; }
  return [x / poly.length, z / poly.length];
}

// World footprint of a foundation centred at (x, z), rotated by a continuous
// yaw. Square edge normals sit at -yaw + 90° steps; triangle edge normals at
// yaw + 30° + 120° steps.
function foundationPoly(type, x, z, yaw) {
  if (type === 'foundation_sq') {
    const h = BUILD_CELL / 2;
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    return [[-h, -h], [h, -h], [h, h], [-h, h]].map(([lx, lz]) =>
      [x + lx * cs + lz * sn, z - lx * sn + lz * cs]);
  }
  return triLocalPoly(yaw).map(([lx, lz]) => [x + lx, z + lz]);
}

function angleGap(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d < 0) d += Math.PI * 2;
  return Math.min(d, Math.PI * 2 - d);
}

// The yaw a foundation of this type takes when it joins an edge whose outward
// normal is `target`: it has to present the opposite normal across the shared
// edge, and of the orientations that do, the one closest to the neighbour's
// own yaw is chosen so a join keeps looking like what already stands there.
function snapYaw(type, target, nearYaw) {
  const raw = (type === 'foundation_sq' || type === 'floor_sq')
    ? [-target, Math.PI / 2 - target, Math.PI - target, -Math.PI / 2 - target]
    : [target - Math.PI / 6, target - Math.PI / 6 - Math.PI * 2 / 3, target - Math.PI / 6 + Math.PI * 2 / 3];
  let best = raw[0], bestGap = angleGap(best, nearYaw);
  for (const y of raw.slice(1)) {
    const g = angleGap(y, nearYaw);
    if (g < bestGap) { best = y; bestGap = g; }
  }
  return best;
}

// Horizontal view direction as an (x, z) angle: foundation previews rotate
// with it so their orientation is constant relative to the camera.
function viewYaw() {
  const f = new THREE.Vector3();
  camera.getWorldDirection(f);
  return Math.atan2(f.z, f.x);
}

// Per-edge socket data: midpoint, outward normal, and the yaw that lays a
// wall's 3 m length along the edge (stairs run downhill along local +Z).
function polyEdges(poly) {
  const out = [];
  for (let k = 0; k < poly.length; k++) {
    const a = poly[k], b = poly[(k + 1) % poly.length];
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const len = Math.hypot(ex, ez) || 1;
    const n = [ez / len, -ex / len];
    out.push({
      mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
      n,
      wallYaw: Math.atan2(-ez, ex),
      stairYaw: Math.atan2(n[0], n[1]),
    });
  }
  return out;
}

// Sample the terrain under a footprint (vertices + centroid + edge mids).
function terrainUnder(poly) {
  let mn = Infinity, mx = -Infinity, slope = 0;
  const pts = poly.slice();
  pts.push(polyCentroid(poly));
  for (let k = 0; k < poly.length; k++) {
    const a = poly[k], b = poly[(k + 1) % poly.length];
    pts.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  }
  const e = 0.5;
  for (const [x, z] of pts) {
    const h = sampleTerrain(x, z);
    if (h < mn) mn = h;
    if (h > mx) mx = h;
    const gx = (sampleTerrain(x + e, z) - sampleTerrain(x - e, z)) / (2 * e);
    const gz = (sampleTerrain(x, z + e) - sampleTerrain(x, z - e)) / (2 * e);
    const s = Math.hypot(gx, gz);
    if (s > slope) slope = s;
  }
  return { min: mn, max: mx, slope };
}

// Convex-polygon overlap via the separating axis theorem, returning true only
// for real interpenetration (touching neighbours stay allowed).
function polysOverlap(A, B) {
  const EPS = 1e-3;
  let minPen = Infinity;
  for (const poly of [A, B]) {
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k], b = poly[(k + 1) % poly.length];
      const ex = b[0] - a[0], ez = b[1] - a[1];
      const nl = Math.hypot(ex, ez) || 1;
      const nx = ez / nl, nz = -ex / nl;
      let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
      for (const p of A) { const d = p[0] * nx + p[1] * nz; if (d < minA) minA = d; if (d > maxA) maxA = d; }
      for (const p of B) { const d = p[0] * nx + p[1] * nz; if (d < minB) minB = d; if (d > maxB) maxB = d; }
      if (maxA < minB - EPS || maxB < minA - EPS) return false; // separated here
      minPen = Math.min(minPen, Math.min(maxA, maxB) - Math.max(minA, minB));
    }
  }
  return minPen > EPS;
}

// Clipped intersection area of two convex polygons (Sutherland-Hodgman).
// Walls on rotated foundation edges are no longer axis-aligned, so a bounding
// box would overstate a corner joint; the true area separates carpentry
// contact (a few square centimetres) from a real crossing.
function clipHalfPlane(poly, a, b) {
  const out = [];
  const ex = b[0] - a[0], ez = b[1] - a[1];
  const side = (p) => ex * (p[1] - a[1]) - ez * (p[0] - a[0]); // > 0 = interior side
  for (let m = 0; m < poly.length; m++) {
    const p = poly[m], q = poly[(m + 1) % poly.length];
    const sp = side(p), sq = side(q);
    if (sp >= 0) out.push(p);
    if ((sp > 0) !== (sq > 0)) {
      const dx = q[0] - p[0], dz = q[1] - p[1];
      const det = -ex * dz + dx * ez;
      if (Math.abs(det) > 1e-12) {
        const s = (-dz * (p[0] - a[0]) + dx * (p[1] - a[1])) / det;
        out.push([a[0] + s * ex, a[1] + s * ez]);
      }
    }
  }
  return out;
}
function polyAreaOverlap(A, B) {
  let poly = A;
  for (let k = 0; k < B.length; k++) {
    poly = clipHalfPlane(poly, B[k], B[(k + 1) % B.length]);
    if (!poly.length) return 0;
  }
  let s = 0;
  for (let k = 0; k < poly.length; k++) {
    const p = poly[k], q = poly[(k + 1) % poly.length];
    s += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(s) / 2;
}

function closestOnPoly(poly, px, pz) {
  let bx = poly[0][0], bz = poly[0][1], bd = Infinity;
  for (let k = 0; k < poly.length; k++) {
    const a = poly[k], b = poly[(k + 1) % poly.length];
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const l2 = (ex * ex + ez * ez) || 1;
    let t = ((px - a[0]) * ex + (pz - a[1]) * ez) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = a[0] + ex * t, qz = a[1] + ez * t;
    const d = (px - qx) * (px - qx) + (pz - qz) * (pz - qz);
    if (d < bd) { bd = d; bx = qx; bz = qz; }
  }
  return [bx, bz];
}

function pointInPoly(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1], xj = poly[j][0], zj = poly[j][1];
    if (((zi > p[1]) !== (zj > p[1])) && (p[0] < (xj - xi) * (p[1] - zi) / (zj - zi) + xi)) inside = !inside;
  }
  return inside;
}

// Ordered piece list = radial menu order (one wedge per entry, evenly spaced)
// and Q/wheel cycle order.
// Ordered piece list = radial menu order and Q/wheel cycle order. Ids, names,
// descriptions and order all come from the shared manifest.
const BUILD_PIECES = PIECES.map((p) => ({ id: p.id, name: p.name, desc: p.desc }));

// Line-art pictograms for the radial ring and its hub (48x48, stroked with
// currentColor so the ring reads red and the highlight reads white).
const PIECE_ICONS = {
  foundation_sq:
    '<path d="M24 6 L42 15 L42 34 L24 43 L6 34 L6 15 Z"/>' +
    '<path d="M6 15 L24 24 L42 15"/>' +
    '<path d="M24 24 V43"/>',
  foundation_tri:
    '<path d="M12 21 L24 11 L36 21 V41 H12 Z"/>',
  wall:
    '<path d="M14 12 H34 V42 H14 Z"/>' +
    '<path d="M14 12 L19 8 H39 L34 12"/>' +
    '<path d="M39 8 V38 L34 42"/>',
  half_wall:
    '<path d="M11 28 H37 V43 H11 Z"/>' +
    '<path d="M9 25 H39"/>' +
    '<path d="M11 36 H37"/>',
  wall_window:
    '<path d="M13 9 H35 V43 H13 Z"/>' +
    '<path d="M19 19 H29 V31 H19 Z"/>',
  wall_doorway:
    '<path d="M13 9 H35 V43 H29 V25 H19 V43 H13 Z"/>',
  floor_sq:
    '<path d="M24 12 L43 23 L24 34 L5 23 Z"/>' +
    '<path d="M5 23 V29 L24 40 L43 29 V23"/>',
  floor_tri:
    '<path d="M24 13 L43 40 H5 Z"/>' +
    '<path d="M5 40 L9 44 H39 L43 40"/>',
  stairs:
    '<path d="M8 41 H16 V33 H24 V25 H32 V17 H40 V41 Z"/>',
  l_stairs:
    '<path d="M11 9 H23 V29 H41 V41 H11 Z"/>' +
    '<path d="M11 16 H23 M11 23 H23 M29 29 V41 M35 29 V41"/>',
  u_stairs:
    '<path d="M10 9 H20 V31 H36 V9 H44 V44 H10 Z"/>' +
    '<path d="M10 16 H20 M10 23 H20 M36 16 H44 M36 23 H44"/>',
};
function pieceIcon(id) {
  return '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" ' +
    'stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" ' +
    'aria-hidden="true">' + (PIECE_ICONS[id] || '') + '</svg>';
}
const BUILD_BY_ID = {};
for (const p of BUILD_PIECES) BUILD_BY_ID[p.id] = p;
// == BUILD CORE END ==

// ---- slot geometry helper -------------------------------------------
// Thin 3 x WALL_T rectangle centred on an edge midpoint, rotated by yaw.
function edgeRect(mx, mz, yaw) {
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  const hl = BUILD_CELL / 2, ht = WALL_T / 2;
  return [[-hl, -ht], [hl, -ht], [hl, ht], [-hl, ht]].map(([lx, lz]) =>
    [mx + lx * cs + lz * sn, mz - lx * sn + lz * cs]);
}

// ---- foundation / wall lookups --------------------------------------
function foundationById(id) {
  for (const p of BUILD.pieces)
    if (p.id === id && (p.type === 'foundation_sq' || p.type === 'foundation_tri')) return p;
  return null;
}
function pieceById(id) {
  for (const p of BUILD.pieces)
    if (p.id === id) return p;
  return null;
}
function wallsOn(f) {
  let n = 0;
  for (const p of BUILD.pieces) if (p.fid === f.id && IS_WALL(p.type)) n++;
  return n;
}
// Only walls and the plain straight-stairs piece hang off a foundation edge;
// L/U stairs seat on a support top instead and never claim an edge.
function wallOrStairOnEdge(f, e) {
  for (const p of BUILD.pieces)
    if (p.fid === f.id && p.e === e && (IS_WALL(p.type) || p.type === 'stairs')) return true;
  return false;
}

// A foundation this close to an existing one is part of that structure and
// keeps the shared build level; beyond it a foundation stands on its own
// ground (the house plan's longest foundation gap is ~4.1 m).
function nearFoundation(x, z) {
  const r2 = (1.5 * BUILD_CELL) * (1.5 * BUILD_CELL);
  for (const p of BUILD.pieces) {
    if (p.type !== 'foundation_sq' && p.type !== 'foundation_tri') continue;
    if ((p.x - x) * (p.x - x) + (p.z - z) * (p.z - z) <= r2) return true;
  }
  return false;
}

// World layout of the plain straight-stairs piece: the flight runs straight
// down the edge normal from the foundation top, one riser per step. Returns
// { treads, land, polys } with the same field shapes as stairsTopLayout.
function stairLayout(type, d) {
  const yaw = d.yaw, cs = Math.cos(yaw), sn = Math.sin(yaw);
  const [mx, mz] = d.mid;
  const hw = ST_W / 2;
  const treads = [];
  const add = (lx, lz, k, ty) => treads.push({
    x: mx + lx * cs + lz * sn, z: mz - lx * sn + lz * cs,
    yaw: ty == null ? yaw : ty, top: d.base - k * d.rise,
  });
  for (let k = 0; k < d.n; k++) add(0, (k + 0.5) * ST_TREAD, k);
  const rect = (pts) => pts.map(([lx, lz]) => [mx + lx * cs + lz * sn, mz - lx * sn + lz * cs]);
  const polys = [rect([[-hw, 0], [hw, 0], [hw, d.n * ST_TREAD], [-hw, d.n * ST_TREAD]])];
  return { treads, land: null, polys };
}

// Upward layout for the L/U pieces, which seat on top of a foundation or a
// floor instead of hanging off an edge: flight A climbs along local +Z from
// the seat, a landing pad breaks the climb, and the second flight either turns
// 90 degrees off the pad (L) or doubles back in a parallel lane beside flight
// A (U). The last tread lands at seat + WALL_H, the height the next floor
// slab sits at, and every step edge differs by one riser (<= ST_RISE_MAX) so
// the piece stays walkable. Returns { treads, land, polys, flights }: flights
// carries the stringer geometry the plank-and-rail mesh is built from.
function stairsTopLayout(type, d) {
  const yaw = d.yaw, cs = Math.cos(yaw), sn = Math.sin(yaw);
  const hw = ST_W / 2;
  const nA = Math.ceil(d.n / 2), nB = d.n - nA;
  const T = d.tread;
  const treads = [];
  const add = (lx, lz, top, ty) => treads.push({
    x: d.x + lx * cs + lz * sn, z: d.z - lx * sn + lz * cs,
    yaw: ty == null ? yaw : ty, top,
  });
  for (let k = 0; k < nA; k++) add(0, (k + 0.5) * T, d.base + (k + 1) * d.rise, yaw);
  const rect = (pts) => pts.map(([lx, lz]) =>
    [d.x + lx * cs + lz * sn, d.z - lx * sn + lz * cs]);
  const flights = [];
  // Landing pad: flush with the top tread of flight A. L's pad is one stair
  // square wide; U's pad spans both lanes so flight B steps up straight off
  // it instead of across a gap.
  const padLx = type === 'u_stairs' ? ST_W / 2 : 0;
  const padHx = type === 'u_stairs' ? ST_W : hw;
  const land = {
    x: d.x + padLx * cs + (nA * T + ST_W / 2) * sn,
    z: d.z - padLx * sn + (nA * T + ST_W / 2) * cs,
    yaw, hx: padHx, hz: hw, ox: 0, oz: 0,
    top: d.base + nA * d.rise,
  };
  const polys = [rect([[-hw, 0], [hw, 0], [hw, nA * T], [-hw, nA * T]])];
  // padLx is the pad centre offset along local +X, padHx its half-width, so
  // the pad spans padLx +/- padHx and covers both U lanes exactly.
  polys.push(rect([[padLx - padHx, nA * T], [padLx + padHx, nA * T],
                   [padLx + padHx, nA * T + ST_W], [padLx - padHx, nA * T + ST_W]]));
  // Stringer A runs a hair past both ends of flight A, top face under the
  // tread undersides.
  flights.push({
    x: d.x, z: d.z, yaw, len: nA * T + 0.5 * T, y0: d.base + d.rise - 0.09,
    y1: land.top - 0.09,
  });
  if (type === 'l_stairs') {
    // Second flight perpendicular: treads leave the pad along dirB.
    const ty = yaw + Math.PI / 2;
    const ds = Math.sin(ty), dc = Math.cos(ty);
    const lx = Math.cos(ty), lz = -Math.sin(ty); // perpendicular to dirB
    for (let j = 0; j < nB; j++) {
      const along = ST_W / 2 + (j + 0.5) * T;
      treads.push({
        x: land.x + along * ds, z: land.z + along * dc,
        yaw: ty, top: d.base + (nA + 1 + j) * d.rise,
      });
    }
    const a0 = ST_W / 2 - 0.25 * T, a1 = ST_W / 2 + nB * T + 0.25 * T;
    const yAt = (along) => d.base + (nA + 1 + (along - ST_W / 2 - 0.5 * T) / T) * d.rise - 0.09;
    flights.push({
      x: land.x + a0 * ds, z: land.z + a0 * dc, yaw: ty,
      len: a1 - a0, y0: yAt(a0), y1: yAt(a1),
    });
    polys.push([
      [land.x + a0 * ds - hw * lx, land.z + a0 * dc - hw * lz],
      [land.x + a1 * ds - hw * lx, land.z + a1 * dc - hw * lz],
      [land.x + a1 * ds + hw * lx, land.z + a1 * dc + hw * lz],
      [land.x + a0 * ds + hw * lx, land.z + a0 * dc + hw * lz],
    ]);
  } else {
    // Switchback: parallel flight one stair width out, running back toward the
    // seat so its top tread lands at the same height flight A's did.
    for (let j = 0; j < nB; j++)
      add(ST_W, (nA - 0.5 - j) * T, d.base + (nA + 1 + j) * d.rise, yaw);
    const lz0 = nA * T + 0.25 * T, lz1 = (nA - nB) * T - 0.25 * T;
    const yAt = (lz) => d.base + (nA + 1 + (nA * T - lz - 0.5 * T) / T) * d.rise - 0.09;
    // Flight B climbs back toward the seat, so its stringer starts at the low
    // (pad-side) end and runs in -Z; the mesh builder assumes +Z is the run
    // direction, hence yaw + pi.
    flights.push({
      x: d.x + ST_W * cs + lz0 * sn, z: d.z - ST_W * sn + lz0 * cs,
      yaw: yaw + Math.PI, len: lz0 - lz1, y0: yAt(lz0), y1: yAt(lz1),
    });
    polys.push(rect([[ST_W - hw, (nA - nB) * T], [ST_W + hw, (nA - nB) * T],
                     [ST_W + hw, nA * T], [ST_W - hw, nA * T]]));
  }
  // Handedness: mirror the whole generated layout horizontally across the
  // local X=0 plane (the anchor's forward/back centerline). Flight A stays on
  // the centerline, while the L turn and the U switchback now fold out toward
  // the -X side instead of +X. Reflection maps a yaw angle t to 2*yaw - t;
  // heights and the climb direction along Z are unchanged. Doing it here keeps
  // the rendered treads/stringers, their colliders, walkable floor regions and
  // footprint polygons exactly in sync.
  {
    const csM = Math.cos(yaw), snM = Math.sin(yaw);
    const flip = (x, z) => {
      const dx = x - d.x, dz = z - d.z;
      const lx = dx * csM - dz * snM;
      const lz = dx * snM + dz * csM;
      const mx = -lx;
      return [d.x + mx * csM + lz * snM, d.z - mx * snM + lz * csM];
    };
    for (const tr of treads) {
      [tr.x, tr.z] = flip(tr.x, tr.z);
      tr.yaw = 2 * yaw - tr.yaw;
    }
    [land.x, land.z] = flip(land.x, land.z);
    land.yaw = 2 * yaw - land.yaw;
    for (const fl of flights) {
      [fl.x, fl.z] = flip(fl.x, fl.z);
      fl.yaw = 2 * yaw - fl.yaw;
    }
    for (let i = 0; i < polys.length; i++) polys[i] = polys[i].map(([x, z]) => flip(x, z));
  }
  return { treads, land, polys, flights };
}

// Resolve a foundation descriptor's top from the ground and its snap/gaze
// context. Shared by computePlacement (and the socket candidates in stage 12):
//   * free placement: local terrain max + 0.3 m;
//   * free placement beside an existing foundation (within 4.5 m): the nearest
//     foundation's shared top when that top is legal for this footprint under
//     the player height rule (ground max <= top-0.02, slope <= 0.9,
//     top - ground max <= 1.5, top >= ground min);
//   * snapped join (slot.snapTo): the neighbour's exact top (slot.step 0) or
//     exactly one HALF WALL step (1.5 m) above (step +1) / below (step -1) it.
//     The same height/terrain checks apply, and a failing join carries `bad`
//     with the shared clear reason (too far off the ground / fully under the
//     terrain / buried in the terrain / ground rises above the foundation /
//     ground is too steep).
function finishFoundationPlacement(d, slot, tr) {
  const fit = { ok: true, high: tr.max, low: tr.min, slope: tr.slope, nominal: tr.max + FOUND_RISE };
  let top = tr.max + FOUND_RISE;
  let step = 0, snapped = false;
  if (slot.snapTo) {
    const nf = foundationById(slot.snapTo);
    if (nf) {
      step = slot.step === 1 || slot.step === -1 ? slot.step : 0;
      top = nf.maxY + step * FOUND_STEP;
      snapped = true;
    }
  }
  if (!snapped) {
    // Shared-level adjacency: the nearest existing foundation within 4.5 m.
    // A stepped base has several tops; the nearest slab is the level you are
    // building beside, not one global BUILD.level.
    let near = null, nd = Infinity;
    const r2 = (1.5 * BUILD_CELL) * (1.5 * BUILD_CELL);
    for (const p of BUILD.pieces) {
      if (p.type !== 'foundation_sq' && p.type !== 'foundation_tri') continue;
      const dd = (p.x - d.x) * (p.x - d.x) + (p.z - d.z) * (p.z - d.z);
      if (dd <= r2 && dd < nd) { near = p; nd = dd; }
    }
    if (near) {
      const shared = near.maxY;
      if (tr.max <= shared - 0.02 + 1e-9 && tr.slope <= MAX_SLOPE + 1e-9 &&
          shared - tr.max <= MAX_ABOVE_GROUND + 1e-9 && shared >= tr.min - 1e-6) top = shared;
    }
  }
  d.top = top;
  d.bottom = tr.min - FOUND_SINK;
  d.step = step;
  if (snapped) {
    const why = foundationSnapReason(fit, top, step);
    if (why) d.bad = why;
  }
  d.minY = d.bottom; d.maxY = d.top;
  return d;
}

// ---- placement computation ------------------------------------------
// Returns a descriptor with every field the visual/collider builders need,
// or null when the slot is structurally impossible (missing support, stairs
// with nothing to climb). A descriptor may also carry `bad` for placements
// the height rules refuse. Overlap checks happen separately in conflictReason().
// Foundations and floors are free-placed at world (x, z); walls and stairs
// hang off a foundation id plus one of the polygon edges around it.
function computePlacement(slot) {
  const t = slot.type;
  const d = { type: t };

  if (t === 'foundation_sq' || t === 'foundation_tri') {
    d.x = slot.x; d.z = slot.z;
    d.cx = d.x; d.cz = d.z;
    d.yaw = slot.yaw || 0;
    d.poly = foundationPoly(t, d.x, d.z, d.yaw);
    const tr = terrainUnder(d.poly);
    return finishFoundationPlacement(d, slot, tr);
  }

  if (t === 'l_stairs' || t === 'u_stairs') {
    // L/U stairs seat on a square foundation or square floor top only, and
    // snap onto that tile: the footprint is anchored so the first step's
    // seat-side face sits flush with the support tile's edge on the climbing
    // side (the stairs start right on the edge, not inset) while the
    // perpendicular extent stays centred on the tile; the yaw is the support's
    // own yaw offset by quarter turns, cycled with R. The slope is 45°: the
    // tread depth equals the riser height.
    const sup = slot.sup != null ? pieceById(slot.sup) : null;
    if (!sup || !IS_SUPPORT_TOP(sup.type) || !sup.d) return null;
    d.sup = sup.id;
    d.yaw = slot.yaw || 0;
    d.base = sup.maxY;
    d.n = LADDER_RISERS;
    d.rise = WALL_H / d.n;
    d.tread = d.rise; // 45 degrees: tread depth = riser height
    // Anchor to the tile: lay it out once at the seat, project the footprint
    // along the climb direction u=(sin yaw, cos yaw) and its perpendicular
    // v=(cos yaw, -sin yaw), then slide it so the seat-side face is flush
    // with the tile edge on that side and the other extent is centred.
    const cs = Math.cos(d.yaw), sn = Math.sin(d.yaw);
    d.x = sup.x; d.z = sup.z;
    const raw = stairsTopLayout(t, d);
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const q of raw.polys)
      for (const [px, pz] of q) {
        const rx = px - sup.x, rz = pz - sup.z;
        const pu = rx * sn + rz * cs;
        const pv = rx * cs - rz * sn;
        if (pu < minU) minU = pu;
        if (pu > maxU) maxU = pu;
        if (pv < minV) minV = pv;
        if (pv > maxV) maxV = pv;
      }
    const du = -BUILD_CELL / 2 - minU;
    const dv = -(minV + maxV) / 2;
    d.x += du * sn + dv * cs;
    d.z += du * cs - dv * sn;
    const lay = stairsTopLayout(t, d);
    d.treads = lay.treads;
    d.land = lay.land;
    d.polys = lay.polys;
    d.flights = lay.flights;
    d.cx = d.x; d.cz = d.z;
    d.minY = d.base; d.maxY = d.base + WALL_H;
    return d;
  }

  const f = slot.fid != null ? foundationById(slot.fid) : null;
  if (slot.fid != null && !f) return null;
  if (f) d.fid = f.id;

  // Walls snap to three kinds of support — the top of an existing wall (the
  // next storey stacks straight up), an edge of a floor slab, or an edge of a
  // foundation — and never land free: every wall placement must find one.
  if (IS_WALL(t)) {
    const wallH = pieceHeight(t); // 3 m walls; 1.5 m Half Wall
    const sup = slot.sup != null ? pieceById(slot.sup) : null;
    if (slot.sup != null && (!sup || !sup.d)) return null;
    if (sup && IS_WALL(sup.type)) {
      // Stack on the wall's own line: same midpoint and yaw, base at its top.
      d.sup = sup.id;
      d.mid = sup.d.mid;
      d.cx = sup.d.cx; d.cz = sup.d.cz;
      d.yaw = sup.d.yaw;
      d.base = sup.maxY;
      d.top = d.base + wallH;
      d.poly = edgeRect(sup.d.mid[0], sup.d.mid[1], d.yaw);
      d.minY = d.base; d.maxY = d.top;
      return d;
    }
    if (sup && IS_FLOOR(sup.type)) {
      // Floor edge: the same edge geometry a foundation edge gives, seated
      // on the slab top.
      const edges = polyEdges(sup.d.poly);
      const E = edges[slot.e | 0];
      if (!E) return null;
      d.sup = sup.id;
      d.e = slot.e | 0;
      d.mid = E.mid;
      d.cx = E.mid[0]; d.cz = E.mid[1];
      d.yaw = E.wallYaw;
      d.base = sup.maxY;
      d.top = d.base + wallH;
      d.poly = edgeRect(E.mid[0], E.mid[1], d.yaw);
      d.minY = d.base; d.maxY = d.top;
      return d;
    }
    if (sup) return null; // walls seat on walls, floors and foundations only
    if (!f) return null;
    const edges = polyEdges(foundationPoly(f.type, f.x, f.z, f.yaw));
    const E = edges[slot.e | 0];
    if (!E) return null;
    d.e = slot.e | 0;
    d.mid = E.mid;
    d.cx = E.mid[0]; d.cz = E.mid[1];
    d.yaw = E.wallYaw;
    d.base = f.maxY;
    d.top = d.base + wallH;
    d.poly = edgeRect(E.mid[0], E.mid[1], d.yaw);
    d.minY = d.base; d.maxY = d.top;
    return d;
  }

  if (!f && !IS_FLOOR(t)) return null;

  if (t === 'stairs') {
    const edges = polyEdges(foundationPoly(f.type, f.x, f.z, f.yaw));
    const E = edges[slot.e | 0];
    if (!E) return null;
    if (wallOrStairOnEdge(f, slot.e)) return null; // the stairs take the open edge
    d.e = slot.e | 0;
    d.mid = E.mid;
    d.cx = E.mid[0]; d.cz = E.mid[1];
    const level = f.maxY;
    // The run length and the foot terrain are coupled (run depends on the
    // rise, the rise on the foot height); iterate a few times to settle.
    let run = 2.5, n = 1, terrainFoot = 0;
    for (let k = 0; k < 4; k++) {
      terrainFoot = sampleTerrain(E.mid[0] + E.n[0] * run, E.mid[1] + E.n[1] * run);
      const rise = level - terrainFoot;
      n = Math.max(1, Math.min(8, Math.ceil(rise / ST_RISE_MAX)));
      run = n * ST_TREAD;
    }
    const totalRise = level - terrainFoot;
    if (totalRise < 0.05) return null; // nothing to climb
    d.yaw = E.stairYaw;
    d.n = n; d.run = run; d.rise = totalRise / n;
    d.base = level; d.terrainFoot = terrainFoot;
    d.minY = terrainFoot - 0.3; d.maxY = level;
    const lay = stairLayout(t, d);
    d.treads = lay.treads;
    d.land = lay.land;
    d.polys = lay.polys;
    const cs = Math.cos(d.yaw), sn = Math.sin(d.yaw);
    const hw = ST_W / 2;
    d.poly = [[-hw, 0], [hw, 0], [hw, run], [-hw, run]].map(([lx, lz]) =>
      [E.mid[0] + lx * cs + lz * sn, E.mid[1] - lx * sn + lz * cs]);
    return d;
  }

  if (IS_FLOOR(t)) {
    if (slot.snapFloor != null) {
      // A floor joined flush to another floor/walkable slab: copy the top of
      // the slab it snapped to instead of floating at a global build height.
      // The anchor may be a floor slab or (when standing on a foundation) the
      // foundation's walking top.
      const anchor = pieceById(slot.snapFloor);
      if (!anchor || !anchor.d || !(IS_FLOOR(anchor.type) || IS_FOUND(anchor.type) || IS_WALL(anchor.type))) return null;
      d.x = slot.x; d.z = slot.z;
      d.yaw = slot.yaw || 0;
      d.top = anchor.maxY;
      d.snapFloor = anchor.id;
    } else if (f) {
      // Floors seat on their foundation, so they copy its yaw to keep the wall
      // line up.
      d.x = f.x; d.z = f.z;
      d.yaw = f.yaw;
      d.top = f.maxY + WALL_H;
    } else {
      // No free-floating slabs in mid-air. A floor must either sit on its
      // foundation or snap edge-to-edge onto an existing floor (or the
      // walkable slab under the player's feet).
      return null;
    }
    d.cx = d.x; d.cz = d.z;
    d.minY = d.top - FLOOR_T; d.maxY = d.top;
    d.poly = foundationPoly(t === 'floor_sq' ? 'foundation_sq' : 'foundation_tri', d.x, d.z, d.yaw);
    return d;
  }

  return null;
}

// Reject a placement that overlaps another piece, a tree, a boulder, the
// cabin, or the player. Returns a reason string, or null when clear.
// Wall-family pieces share placement/collision/stability rules; the Half Wall
// is a wall at half height (pieceHeight(t) = 1.5) and stacks with full walls.
const IS_WALL = (t) => isWallType(t);
const IS_FLOOR = (t) => t === 'floor_sq' || t === 'floor_tri';
const IS_FOUND = (t) => t === 'foundation_sq' || t === 'foundation_tri';
// Tops an L/U piece can seat on: the walking surface of a square foundation
// or a square floor only — triangular tiles and bare ground are not supports.
const IS_SUPPORT_TOP = (t) => t === 'foundation_sq' || t === 'floor_sq';

// Existing walkable slabs that a new floor can join edge-to-edge. `underfoot`
// is the actual slab supporting the player's feet (the one the new tile is
// placed in front of); `others` are other built floor slabs, used to continue
// a platform's frontier when the adjacent tile is already occupied.
function floorJoinAnchors() {
  const underfoot = [], others = [], wallTops = [];
  for (const p of BUILD.pieces) {
    if (!p.d || !p.d.poly) continue;
    const walkTop = IS_FLOOR(p.type) || IS_FOUND(p.type);
    if (!walkTop) {
      // A wall is a narrow top course too. Its rectangular world footprint
      // supplies the same edge-and-normal geometry as a slab, so a floor can
      // seat flush on the wall-top side face instead of falling back to a
      // ground floor or hovering. Both long sides and both wall ends qualify.
      if (IS_WALL(p.type) && p.d.poly) wallTops.push(p);
      continue;
    }
    const under = Math.abs(pos.y - p.maxY) <= 0.1 &&
      pointInPoly([pos.x, pos.z], p.d.poly);
    if (under) underfoot.push(p);
    else if (IS_FLOOR(p.type)) others.push(p);
  }
  return { underfoot, others, wallTops };
}

// The four/three edge-flush neighbour slots for a new floor of `type` around
// an existing slab `anchor`, at the anchor's own top. Same centroid-to-edge
// geometry snapYaw already uses for foundations, so triangle/square mixes
// share their full edge without a gap or overlap.
function floorJoinSlots(type, anchor) {
  const edges = polyEdges(anchor.d.poly);
  const r = type === 'floor_sq' ? BUILD_CELL / 2 : TRI_R / 2;
  const out = [];
  for (const E of edges) {
    const target = Math.atan2(-E.n[1], -E.n[0]);
    const x = E.mid[0] + E.n[0] * r;
    const z = E.mid[1] + E.n[1] * r;
    out.push({
      type, x, z, yaw: snapYaw(type, target, anchor.yaw),
      snapFloor: anchor.id,
    });
  }
  return out;
}

// Footprint rectangles of a piece or descriptor: L/U stairs span several
// rects (two flights + landing); everything else is the single d.poly.
const polysOf = (x) => {
  const ps = x.polys || (x.d && x.d.polys);
  return ps && ps.length ? ps : [x.poly];
};

function conflictReason(d) {
  for (const p of BUILD.pieces) {
    if (d.maxY <= p.minY + 1e-3 || d.minY >= p.maxY - 1e-3) continue; // no vertical overlap
    // L/U stairs seat flush against the tile edge where their low entrance
    // starts. A wall/window/doorway on that same entrance edge is therefore a
    // doorframe the ladder is allowed to stand against, not an overlap
    // conflict. (The wall keeps its own collider; this only permits placing
    // the stairs there, in either order.) Walls elsewhere do not intersect the
    // stair footprint and remain conflicts as usual.
    const stairD = d.type === 'l_stairs' || d.type === 'u_stairs';
    const stairP = p.type === 'l_stairs' || p.type === 'u_stairs';
    if (stairD && IS_WALL(p.type) && p.d && Math.abs(p.d.base - d.base) < 1e-3) continue;
    if (stairP && IS_WALL(d.type) && p.d && Math.abs(p.d.base - d.base) < 1e-3) continue;
    // Floor slabs seat on the wall tops, so their footprints necessarily cross
    // the walls' top edge band — that is structural contact, not a conflict.
    if ((IS_FLOOR(d.type) && IS_WALL(p.type)) || (IS_FLOOR(p.type) && IS_WALL(d.type))) continue;
    // A wall stands centred on its host foundation edge, so its 0.125 m inner
    // half overlaps a joined neighbour's foundation footprint. On flat ground
    // the vertical bands do not intersect; in a stepped base the neighbour may
    // sit one half-wall step HIGHER (wall on the lower edge) or LOWER (wall on
    // the higher edge). That thin strip is the same edge joint, not a conflict.
    // Any real crossing overlaps far more than half a wall thickness.
    if ((IS_WALL(d.type) && IS_FOUND(p.type)) || (IS_FOUND(d.type) && IS_WALL(p.type))) {
      const wall = IS_WALL(d.type) ? d : p, found = IS_WALL(d.type) ? p : d;
      const a = wall.poly, b = (found.d && found.d.poly) || found.poly;
      if (a && b && polyAreaOverlap(a, b) <= WALL_T * BUILD_CELL * 0.5 + 1e-6) continue;
    }
    // Perpendicular walls meeting at a cell corner each overhang the corner
    // line by half their thickness; that joint is real carpentry, not a
    // conflict. A duplicate on the same edge (or a true crossing) overlaps
    // orders of magnitude more, so WALL_T^2 separates the two cases.
    if (IS_WALL(d.type) && IS_WALL(p.type) && polyAreaOverlap(d.poly, p.poly) <= WALL_T * WALL_T) continue;
    // A stair whose top tread lands on a floor slab's walking surface climbs
    // through the slab like an opening in the deck; that contact is
    // structural, not a conflict.
    const slab = IS_FLOOR(d.type) ? d : IS_FLOOR(p.type) ? p : null;
    if (slab) {
      const other = slab === d ? p : d;
      const od = other.d || other; // pieces carry the descriptor under .d
      if (od.sup != null && Math.abs(other.maxY - slab.top) < 0.05) continue;
    }
    for (const q of polysOf(d))
      for (const r of polysOf(p))
        if (polysOverlap(q, r)) return 'overlaps another piece';
  }
  for (const t of trees) {
    if (t.state !== 'alive') continue;
    const bx = t.col.x, bz = t.col.z;
    if (Math.abs(bx - d.cx) > 8 || Math.abs(bz - d.cz) > 8) continue;
    let hit = false;
    for (const q of polysOf(d)) {
      if (pointInPoly([bx, bz], q)) { hit = true; break; }
      const [qx, qz] = closestOnPoly(q, bx, bz);
      const rr = t.col.r + 0.05;
      if ((bx - qx) * (bx - qx) + (bz - qz) * (bz - qz) < rr * rr) { hit = true; break; }
    }
    if (hit) return 'a tree is here';
  }
  for (const b of boulderPositions) {
    if (Math.abs(b.x - d.cx) > 8 || Math.abs(b.z - d.cz) > 8) continue;
    let hit = false;
    for (const q of polysOf(d)) {
      if (pointInPoly([b.x, b.z], q)) { hit = true; break; }
      const [qx, qz] = closestOnPoly(q, b.x, b.z);
      if ((b.x - qx) * (b.x - qx) + (b.z - qz) * (b.z - qz) < 1.2) { hit = true; break; }
    }
    if (hit) return 'a boulder is here';
  }
  // Landmark rock formations are collider chunks like oversized boulders, but
  // each chunk can be tall and narrow (arch pillars, the anvil stem): test the
  // piece footprint against the exact horizontal slices inside the piece's
  // vertical band instead of treating every chunk as a full-height boulder.
  for (const rec of rockFormationRecords) {
    for (const c of rec.colliders) {
      let hit = false;
      for (const lv of c.levels) {
        if (lv.y < d.minY - 0.05 || lv.y > d.maxY + 0.05) continue;
        for (const q of polysOf(d)) if (polysOverlap(q, lv.poly)) { hit = true; break; }
        if (hit) break;
      }
      if (hit) return 'a rock formation is here';
    }
  }
  {
    const hx = 4.9, hz = 3.9; // cabin footprint + margin
    const cabinPoly = [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]].map(([lx, lz]) =>
      [cabin.x + lx * cabin.cs + lz * cabin.sn, cabin.z - lx * cabin.sn + lz * cabin.cs]);
    for (const q of polysOf(d))
      if (polysOverlap(q, cabinPoly)) return 'the cabin is here';
  }
  // Floor slabs are ceilings you build overhead as much as decks you stand
  // on, so standing under one is never a conflict.
  if (!IS_FLOOR(d.type)) {
    // L/U stairs are checked against the player's actual centre point: their
    // footprint already reaches the edges of the support tile, so the usual
    // radius margin wrongly vetoed a stair on the neighbouring tile while the
    // player stood just across the shared edge of a 2x1 room.
    const stairFootprint = d.type === 'l_stairs' || d.type === 'u_stairs';
    for (const q of polysOf(d)) {
      if (pointInPoly([pos.x, pos.z], q)) return 'you are standing there';
      if (stairFootprint) continue;
      const [qx, qz] = closestOnPoly(q, pos.x, pos.z);
      if ((pos.x - qx) * (pos.x - qx) + (pos.z - qz) * (pos.z - qz) < PLAYER_RADIUS * PLAYER_RADIUS)
        return 'you are standing there';
    }
  }
  return null;
}

function validateSlot(slot) {
  const d = computePlacement(slot);
  if (!d) return { ok: false, reason: 'blocked', d: null };
  if (d.bad) return { ok: false, reason: d.bad, d };
  // Tool Cupboard protection: a structural piece whose placement centre lies
  // inside a covering 30 m cupboard circle requires the current stable player
  // id on that cupboard's authorization list. The room enforces the same check
  // on build:add / build:upgrade from this same centre point, from the deploy
  // stage's shared helper (stage 13 is loaded after this function is defined).
  if (typeof coverCupboardReason === 'function') {
    const px = Number(d.cx != null ? d.cx : (Number.isFinite(Number(d.x)) ? d.x : (Array.isArray(d.mid) ? d.mid[0] : NaN)));
    const pz = Number(d.cz != null ? d.cz : (Number.isFinite(Number(d.z)) ? d.z : (Array.isArray(d.mid) ? d.mid[1] : NaN)));
    if (Number.isFinite(px) && Number.isFinite(pz)) {
      const gate = coverCupboardReason(px, pz);
      if (gate) return { ok: false, reason: gate, d };
    }
  }
  const why = conflictReason(d);
  if (why) return { ok: false, reason: why, d };
  return { ok: true, reason: '', d };
}
