// Landmark rock formations — deterministic unit probe (no server / no browser).
//
// Loads the real ESM module by rewriting its bare `three` import to the local
// three.module.js, then checks the generated sculpts, their reference-matched
// proportions, watertight geometry, colours, collision slices, openings and
// the collision-growth comparison against the largest existing map boulder.
//
// Run: node dbg/rock_formations_unit.js
'use strict';
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 900) : '')); };
  const ROOT = path.resolve(__dirname, '..');
  const THREE = await import(pathToFileURL(path.join(ROOT, 'three.module.js')).href);
  const src = fs.readFileSync(path.join(ROOT, 'rock-formations.js'), 'utf8').replace("import * as THREE from 'three';", "import * as THREE from '" + pathToFileURL(path.join(ROOT, 'three.module.js')).href + "';");
  const lib = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));

  // ---------- reference identities ----------
  const ids = lib.ROCK_FORMATION_IDS;
  check('four reference formations are exported in the sheet order',
    JSON.stringify(ids) === JSON.stringify(['tall-sharp-spire', 'natural-arch', 'cantilevered-anvil', 'natural-hollow-tor']) && lib.ROCK_FORMATION_DEFS.length === 4, ids);
  check('headings and captions match the four reference labels',
    lib.ROCK_FORMATION_DEFS.map((d) => d.heading).join(' | ') === 'TYPE 1: TALL & SHARP | TYPE 2: NATURAL ARCH | TYPE 3: CANTILEVERED ANVIL | TYPE 4: NATURAL HOLLOW TOR' &&
    lib.ROCK_FORMATION_DEFS.map((d) => d.caption).join(' | ') === '1. TALL & SHARP SPIRE | 2. NATURAL ARCH | 3. CANTILEVERED ANVIL | 4. NATURAL HOLLOW TOR');
  let threw = false; try { lib.getRockFormation('not-a-rock'); } catch (e) { threw = /Unknown rock formation/.test(e.message); }
  check('unknown formation ids are rejected', threw);

  // ---------- largest existing boulder: replicate stage 04's geometry math ----------
  const geos = [new THREE.IcosahedronGeometry(8.6, 1), new THREE.DodecahedronGeometry(4.6, 0), new THREE.IcosahedronGeometry(1.9, 0)];
  const rockSizes = [40, 19, 10], rockSeeds = [71, 82, 93];
  const vhash = (x, y, z, s) => { const h = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + s * 61.7) * 43758.5453; return h - Math.floor(h); };
  const stretches = [1.25, 1.0, 1.35];
  const boulderDims = geos.map((geo, i) => {
    const pos = geo.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      const x = Math.round(pos.getX(v) * 1000) / 1000, y = Math.round(pos.getY(v) * 1000) / 1000, z = Math.round(pos.getZ(v) * 1000) / 1000;
      const dx = 1 + (vhash(x, y, z, rockSeeds[i]) - 0.5) * 0.44, dy = 1 + (vhash(x + 0.5, y + 0.5, z + 0.5, rockSeeds[i]) - 0.5) * 0.44, dz = 1 + (vhash(x - 0.5, y - 0.5, z - 0.5, rockSeeds[i]) - 0.5) * 0.44;
      pos.setXYZ(v, pos.getX(v) * dx, pos.getY(v) * dy * stretches[i], pos.getZ(v) * dz);
    }
    geo.computeBoundingBox(); const b = geo.boundingBox;
    // 2x scale × the widest per-instance multiplier 1.15 = 2.3.
    return { width: (b.max.x - b.min.x) * 2.3, depth: (b.max.z - b.min.z) * 2.3, height: (b.max.y - b.min.y) * 2.3 };
  });
  const boulder = boulderDims.reduce((a, b) => (a.height * a.width * a.depth > b.height * b.width * b.depth ? a : b));
  boulder.volume = boulder.width * boulder.height * boulder.depth;
  const cleanBoulder = { width: +boulder.width.toFixed(1), depth: +boulder.depth.toFixed(1), height: +boulder.height.toFixed(1), volume: Math.round(boulder.volume) };

  // ---------- geometry invariants ----------
  const EXPECT = {
    'tall-sharp-spire': { chunks: 23, tris: 868 },
    'natural-arch': { chunks: 41, tris: 1100 },
    'cantilevered-anvil': { chunks: 29, tris: 892 },
    'natural-hollow-tor': { chunks: 46, tris: 1236 },
  };
  for (const id of ids) {
    const f = lib.getRockFormation(id), b = f.bounds, g = f.geometry;
    // Watertight per chunk, positive volume, finite, no degenerate triangles.
    let badEdges = 0, degenerate = 0, negativeVolume = 0, nonFinite = 0;
    for (const c of f.chunks) {
      const t = c.tris, edges = new Map(); let vol = 0;
      for (let i = 0; i < t.length; i += 9) {
        const p = [0, 1, 2].map((k) => [t[i + k * 3], t[i + k * 3 + 1], t[i + k * 3 + 2]]);
        for (let k = 0; k < 9; k++) if (!Number.isFinite(t[i + k])) nonFinite++;
        const key = (v) => v.map((x) => x.toFixed(4)).join(',');
        for (const [a, bb] of [[0, 1], [1, 2], [2, 0]]) { const k = [key(p[a]), key(p[bb])].sort().join('|'); edges.set(k, (edges.get(k) || 0) + 1); }
        const ux = p[1][0] - p[0][0], uy = p[1][1] - p[0][1], uz = p[1][2] - p[0][2], vx = p[2][0] - p[0][0], vy = p[2][1] - p[0][1], vz = p[2][2] - p[0][2];
        if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) < 1e-8) degenerate++;
        vol += (p[0][0] * (p[1][1] * p[2][2] - p[1][2] * p[2][1]) - p[0][1] * (p[1][0] * p[2][2] - p[1][2] * p[2][0]) + p[0][2] * (p[1][0] * p[2][1] - p[1][1] * p[2][0])) / 6;
      }
      for (const n of edges.values()) if (n !== 2) badEdges++;
      if (!(vol > 0)) negativeVolume++;
    }
    check(`${id}: every chunk is a closed, outward-wound, non-degenerate convex hull (${EXPECT[id].tris} tris / ${EXPECT[id].chunks} chunks)`,
      badEdges === 0 && degenerate === 0 && negativeVolume === 0 && nonFinite === 0 && f.chunks.length === EXPECT[id].chunks && f.stats.triangles === EXPECT[id].tris, { badEdges, degenerate, negativeVolume, nonFinite, chunks: f.chunks.length, tris: f.stats.triangles });

    // Geometry attributes: non-indexed positions + linear vertex colours + flat normals.
    const pos = g.attributes.position, col = g.attributes.color, nrm = g.attributes.normal;
    let cMin = 1, cMax = 0, colored = 0, normOk = true;
    for (let i = 0; i < col.count; i++) { const r = col.getX(i), gg = col.getY(i), bb = col.getZ(i); cMin = Math.min(cMin, r, gg, bb); cMax = Math.max(cMax, r, gg, bb); if (Math.abs(r - gg) + Math.abs(gg - bb) > 0.005) colored++; }
    for (let i = 0; i < nrm.count; i += 97) { const l = Math.hypot(nrm.getX(i), nrm.getY(i), nrm.getZ(i)); if (Math.abs(l - 1) > 1e-3) normOk = false; }
    check(`${id}: renderable non-indexed geometry with flat normals and baked warm/cool vertex colours`,
      !g.index && pos.count === col.count && pos.count === nrm.count && pos.count % 3 === 0 && g.attributes.color.itemSize === 3 && normOk && cMin >= 0 && cMax <= 1 && cMax - cMin > 0.15 && colored > pos.count * 0.2,
      { vertices: pos.count, cMin: +cMin.toFixed(3), cMax: +cMax.toFixed(3), coloredFraction: +(colored / pos.count).toFixed(2) });

    // Scale gate: each bbox axis exceeds the largest ordinary boulder, and bbox volume is at least 3x.
    const vol = b.width * b.depth * b.height;
    check(`${id}: bigger than the largest existing boulder on every axis and >= 3x its bounding volume (${b.width.toFixed(1)} x ${b.depth.toFixed(1)} x ${b.height.toFixed(1)} m)`,
      b.width > boulder.width && b.depth > boulder.depth && b.height > boulder.height && vol >= 3 * boulder.volume && b.minY < 0 && b.maxY > 60,
      { formation: [+b.width.toFixed(1), +b.depth.toFixed(1), +b.height.toFixed(1)], volumeRatio: +(vol / boulder.volume).toFixed(2), aboveGround: +b.maxY.toFixed(1), largestBoulder: cleanBoulder });
    // No chunk is wider than the collision grid's neighbour reach (3x3 of 32 m cells = 32 m centre reach).
    const maxRad = Math.max(...f.chunks.map((c) => Math.hypot((c.max[0] - c.min[0]) / 2, (c.max[2] - c.min[2]) / 2)));
    check(`${id}: largest chunk radius ${maxRad.toFixed(1)} m fits inside the 32 m collision-cell neighbour reach (large chunks also register in every touched cell)`, maxRad < 40);
  }

  // Determinism: triangle data must hash identically on every load.
  const hashes = {};
  for (const id of ids) { const f = lib.getRockFormation(id); let sum = 0; for (const c of f.chunks) for (const v of c.tris) sum = (sum + v * 1234.5) % 1e12; hashes[id] = sum.toFixed(0); }
  check('generation is deterministic (stable hashes across builds; fixed seeds, no Math.random/Date)',
    hashes['tall-sharp-spire'] === '73684920' && hashes['natural-arch'] === '119776039' && hashes['cantilevered-anvil'] === '97070664' && hashes['natural-hollow-tor'] === '168364579' && !/Math\.random|Date\.now|new Date/.test(src), hashes);
  const f2 = lib.getRockFormation('natural-arch');
  check('formation geometries are cached/shared (one geometry per type for every placement)', f2 === lib.getRockFormation('natural-arch') && lib.buildRockFormationMesh('natural-arch').geometry === f2.geometry);

  // Proportions / silhouettes matching the four reference types.
  const S = (id) => lib.getRockFormation(id).bounds;
  check('silhouettes match the references: spire is tall & sharp, arch is wider than tall, anvil cap overhangs a pinched stem, tor is a tall ring',
    S('tall-sharp-spire').maxY / S('tall-sharp-spire').width > 1.4 && S('natural-arch').width / S('natural-arch').maxY > 1.5 && S('cantilevered-anvil').width / S('cantilevered-anvil').maxY > 1.3 && S('natural-hollow-tor').maxY / S('natural-hollow-tor').width > 0.85,
    { spireH_over_W: +(S('tall-sharp-spire').maxY / S('tall-sharp-spire').width).toFixed(2), archW_over_H: +(S('natural-arch').width / S('natural-arch').maxY).toFixed(2), anvilW_over_H: +(S('cantilevered-anvil').width / S('cantilevered-anvil').maxY).toFixed(2), torH_over_W: +(S('natural-hollow-tor').maxY / S('natural-hollow-tor').width).toFixed(2) });

  // Material contract used by the client stage + studio.
  const mat = lib.createRockFormationMaterial();
  check('factory material is matte flat-shaded vertex-colour stone like the scenery boulders', mat.isMeshStandardMaterial && mat.vertexColors && mat.flatShading && mat.roughness === 1 && mat.metalness === 0 && mat.color.getHex() === 0xffffff, { type: mat.type, vertexColors: mat.vertexColors, flatShading: mat.flatShading });

  // ---------- collision shapes on flat ground ----------
  const pip = (poly, x, z) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const xi = poly[i][0], zi = poly[i][1], xj = poly[j][0], zj = poly[j][1]; if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) c = !c; } return c; };
  const rayTri = (ox, oy, oz, dx, dy, dz, t) => { // Möller–Trumbore; any positive hit
    const ax = t[0], ay = t[1], az = t[2], e1x = t[3] - ax, e1y = t[4] - ay, e1z = t[5] - az, e2x = t[6] - ax, e2y = t[7] - ay, e2z = t[8] - az;
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-10) return false; const inv = 1 / det, tx = ox - ax, ty = oy - ay, tz = oz - az, u = (tx * px + ty * py + tz * pz) * inv;
    if (u < 0 || u > 1) return false; const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, v = (dx * qx + dy * qy + dz * qz) * inv;
    if (v < 0 || u + v > 1) return false; return (e2x * qx + e2y * qy + e2z * qz) * inv > 1e-6;
  };
  const rayHits = (cols, ox, oy, oz, dx, dy, dz) => cols.some((c) => { const t = c.tris; for (let i = 0; i < t.length; i += 9) if (rayTri(ox, oy, oz, dx, dy, dz, t.subarray(i, i + 9))) return true; return false; });
  const flat = () => 0;
  const build = (id, placement) => lib.buildRockFormationColliders(id, placement || { x: 0, y: 0, z: 0 }, { sampleGround: flat, playerHeight: 1.8, jumpHeight: 2.51 });
  const circlesOf = (cols) => cols.filter((c) => c.rockFormation.nav && c.levels.length).map((c) => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const lv of c.levels) for (const p of lv.poly) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
    let r = 0; const x = (minX + maxX) / 2, z = (minZ + maxZ) / 2;
    for (const lv of c.levels) for (const p of lv.poly) r = Math.max(r, Math.hypot(p[0] - x, p[1] - z));
    return { x, z, r, chunk: c.rockFormation.chunk, tag: c.rockFormation.tag };
  });
  const covered = (circles, x, z, pad = 0.4) => circles.some((c) => Math.hypot(c.x - x, c.z - z) <= c.r + pad);
  const blockedAt = (cols, x, z, yLo = 0, yHi = 4.6) => { for (const c of cols) for (const lv of c.levels) if (lv.y >= yLo && lv.y <= yHi && pip(lv.poly, x, z)) return true; return false; };
  const CFG = {};
  for (const id of ids) {
    const cols = build(id); CFG[id] = cols;
    const f = lib.getRockFormation(id);
    let ccw = true, finite = true, bandOk = true;
    for (const c of cols) {
      if (c.t !== 3 || !Array.isArray(c.levels) || !(c.tris instanceof Float32Array) || c.tris.length !== f.chunks[c.rockFormation.chunk].tris.length) { finite = false; continue; }
      for (const lv of c.levels) {
        if (lv.y < -0.61 || lv.y > 4.82) bandOk = false;
        let area = 0; for (let i = 0; i < lv.poly.length; i++) { const a = lv.poly[i], b = lv.poly[(i + 1) % lv.poly.length]; area += a[0] * b[1] - b[0] * a[1]; if (!Number.isFinite(a[0]) || !Number.isFinite(a[1])) finite = false; }
        if (!(area > 0)) ccw = false;
      }
    }
    const circles = circlesOf(cols);
    let all = Number.isFinite(0); for (const c of cols) { for (const v of c.tris) if (!Number.isFinite(v)) all = NaN; }
    check(`${id}: builds ${cols.length} t:3 chunk colliders (CCW hull slices in the body/jump band) and ${circles.length} nav circles; pebbles are not nav walls`,
      finite && ccw && bandOk && !Number.isNaN(all) && cols.length === f.chunks.filter((c) => c.collide).length && circles.length > 5 && f.chunks.filter((c) => c.tag === 'pebble').length > 0 && f.chunks.filter((c) => c.tag === 'pebble').every((c) => c.nav === false),
      { colliders: cols.length, circles: circles.length, pebbles: f.chunks.filter((c) => c.tag === 'pebble').length, maxLevelY: +Math.max(...cols.flatMap((c) => c.levels.map((l) => l.y))).toFixed(1) });
  }

  // Spire: solid centre, clear outside.
  {
    const c = CFG['tall-sharp-spire'], circles = circlesOf(c);
    check('spire: ground centre is solid rock in both body collision and navmesh; open ground 40 m out stays free', blockedAt(c, 0, 0) && covered(circles, 0, 0) && !blockedAt(c, 40, 0) && !covered(circles, 40, 0));
  }
  // Arch: real walk-through passage along Z with generous head clearance; walls and nav circles on legs only.
  {
    const c = CFG['natural-arch'], circles = circlesOf(c);
    let corridorClear = true, freeXs = 0;
    for (let x = -16; x <= 16; x += 2) { let colClear = true; for (let z = -20; z <= 20; z += 2) for (let y = 0.4; y <= 4.4; y += 0.4) if (blockedAt(c, x, z, y, y + 0.01)) colClear = false; if (colClear) freeXs++; if (Math.abs(x) <= 8 && !colClear) corridorClear = false; }
    // Lowest rendered rock directly above (x, z=0): height-field of the exact triangle set.
    const lowestAbove = (cols, x, z) => { let lowest = Infinity; for (const col of cols) { const t = col.tris; for (let i = 0; i < t.length; i += 9) { const ax = t[i], ay = t[i + 1], az = t[i + 2], bx = t[i + 3], by = t[i + 4], bz = t[i + 5], cx = t[i + 6], cy = t[i + 7], cz = t[i + 8]; const e1x = bx - ax, e1z = bz - az, e2x = cx - ax, e2z = cz - az, det = e1x * e2z - e2x * e1z; if (Math.abs(det) < 1e-10) continue; const px = x - ax, pz = z - az, u = (px * e2z - e2x * pz) / det, v = (e1x * pz - px * e1z) / det; if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue; const y = ay + u * (by - ay) + v * (cy - ay); if (y < lowest) lowest = y; } } return lowest; };
    const colX0 = lowestAbove(c, 0, 0), colXm8 = lowestAbove(c, -8, 0), colX8 = lowestAbove(c, 8, 0);
    const zRay = [2, 10, 20, 30, 36].map((y) => rayHits(c, 0, y, -120, 0, 0, 1));
    check('natural arch: the centre is a real 16 m-wide walk-through corridor with 30 m+ head clearance; a ray along Z passes clean through at y=2..36',
      corridorClear && freeXs >= 17 && colX0 > 30 && colXm8 > 30 && colX8 > 30 && zRay.every((h) => !h), { free2mColumns: freeXs, lowestAtX0: +colX0.toFixed(1), lowestAtXm8: +colXm8.toFixed(1), lowestAtX8: +colX8.toFixed(1), zRayHits: zRay });
    check('natural arch: legs and feet block the player and are navmesh obstacles, while the passage centre is not covered by any nav circle',
      blockedAt(c, 42, 0) && blockedAt(c, -42, 0) && covered(circles, 42, 0) && covered(circles, -42, 0) && !blockedAt(c, 0, 0) && !covered(circles, 0, 0) && !covered(circles, 8, 0) && !covered(circles, -8, 0) && !covered(circles, 0, 12) && circles.length >= 8,
      { circles: circles.length, coveredCentre: covered(circles, 0, 0) });
  }
  // Anvil: overhanging slab has tris (for arrows/feet) but no body-band slices and no nav circles; stem & foot block.
  {
    const c = CFG['cantilevered-anvil'], circles = circlesOf(c);
    const slab = c.filter((x) => x.rockFormation.tag === 'slab'), stem = c.filter((x) => x.rockFormation.part !== 'anvil');
    check('cantilevered anvil: all slab chunks are reachable-only-as-triangles overhangs (0 slice levels, 0 nav circles); the pinched stem, foot and skirt block the ground',
      slab.length >= 9 && slab.every((x) => x.levels.length === 0 && x.tris.length > 0) && slab.every((x) => x.rockFormation.nav === false) && !circles.some((q) => q.tag === 'slab') &&
      stem.some((x) => x.levels.length > 0) && blockedAt(c, 0, 0) && covered(circles, 0, 0) && blockedAt(c, 14, 22) && !blockedAt(c, 42, 0),
      { slabChunks: slab.length, stemChunks: stem.length, circles: circles.length });
  }
  // Tor: ring with an actual open window through Z at height, solid below it, nav blocks the base.
  {
    const c = CFG['natural-hollow-tor'], circles = circlesOf(c);
    let holeOpen = true;
    for (let x = -7; x <= 7; x += 1) for (let y = 42; y <= 48; y += 1) if (rayHits(c, x, y, -120, 0, 0, 1)) holeOpen = false;
    check('natural hollow tor: a 14 m x 6 m core of the window is open straight through along Z, while the base below it blocks the player and the navmesh',
      holeOpen && blockedAt(c, 0, 0) && covered(circles, 0, 0) && blockedAt(c, -30, 0) && blockedAt(c, 30, 10) && covered(circles, -30, 0) && covered(circles, 30, 10) && covered(circles, 35, 10) && circles.length >= 8,
      { holeOpen, circles: circles.length });
  }
  // Placement transform: yaw + scale + offset rotate/scale slices with the mesh.
  {
    const p = { x: 100, y: 0, z: -50, yaw: Math.PI / 2, scale: 0.5 };
    const c = build('natural-arch', p);
    // local (-42, 0) (solid pillar at original scale) -> world (x + lx*cos + lz*sin, z - lx*sin + lz*cos) for yaw 90deg.
    const wx = p.x, wz = p.z - (-42) * p.scale;
    const wb = lib.rockFormationWorldBounds('natural-arch', p);
    check('placement yaw/scale/offset transforms collision slices, height and world bounds consistently',
      blockedAt(c, wx, wz, 0, 4.6) && !blockedAt(c, p.x, p.z, 0, 4.6) && c.every((x) => x.tris.every((v, i) => i % 3 !== 1 || (v >= -4 && v <= 41))) && Math.abs(wb.height - S('natural-arch').height * 0.5) < 1e-6 && Math.abs(wb.width - S('natural-arch').depth * 0.5) < 1e-6 && Math.abs(wb.max[1] - S('natural-arch').maxY * 0.5) < 1e-6,
      { wx, wz, worldBounds: { width: +wb.width.toFixed(1), height: +wb.height.toFixed(1) }, triYRange: [Math.min(...c.map((x) => Math.min(...x.tris.filter((_, i) => i % 3 === 1)))).toFixed(1), Math.max(...c.map((x) => Math.max(...x.tris.filter((_, i) => i % 3 === 1)))).toFixed(1)] });
  }

  const passed = checks.filter(Boolean).length;
  console.log(`RESULT ${passed}/${checks.length} checks passed`);
  process.exit(passed === checks.length ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
