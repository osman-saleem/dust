'use strict';
// NavWorld — authoritative layered local navigation for constructed bases.
//
// Slice 2 of map-scale bot navigation. The global 8 m terrain graph in
// terrain-navigation.js is intentionally coarse: it cannot represent a 1.5 m
// doorway, a 0.25 m wall or two storeys stacked at the same (x,z). This module
// derives a fine layered walking graph from the LIVE authoritative world
// records (`world.builds` + `world.deployables`) — never from a hard-coded
// base template and never from client claims. `/basegen` bases, player-built
// pieces and restored saves all produce the same record shapes, so all of
// them are navigated the same way.
//
// Model
// -----
//  * Every build / deployable contributes real geometry:
//      - walkable surfaces: foundation/floor tops (real `top`), wall-top caps,
//        stair treads + landing (ramp height by nearest tread), ;
//      - solid blockers: wall segment boxes (doorway gaps / window openings
//        preserved), foundation/floor slabs, stair treads, furniture boxes /
//        furnace circle, and closed door panels.
//  * Geometry pieces are grouped into clusters by bounding-box overlap. Each
//    cluster gets its own 0.2 m cell lattice covering the structure plus a
//    3 m terrain apron. Cells store one node per walkable surface height
//    (a layered column), so a ground floor and an upper floor at the same
//    (x,z) are distinct nodes.
//  * A candidate surface node is walkable when no blocker overlaps the body
//    band [y, y + BODY_H] within CLEAR metres. A solid whose top is at most
//    STEP_UP above the surface is a step (foundation lip / next stair tread),
//    not a blocker — mirroring the client's stepAllow colliders.
//  * Adjacency: 8 neighbours with |dy| <= STEP_UP (diagonals also require
//    both corner cells to carry a level connecting them). Stair treads are
//    sampled as a quantized ramp so a 0.2 m lattice never loses a 0.167 m
//    tread between cell centres.
//  * Local terrain nodes connect to the global terrain grid graph by real
//    walkable connectors, so the mixed A* below is one search over
//    [global terrain grid + every cluster's layered local graph].
//  * Closed doors are blockers unless they are open or the planner is allowed
//    to operate them (see doorOperableBy: no lock, or locked+authorized for
//    this bot; a mounted-but-unlocked code lock needs a code the bot cannot
//    enter). Such doors are re-enabled for the search and reported back as
//    `gates` the walker's door state machine opens / crosses / closes.
//  * The per-room client scenery catalog (trees/rocks/logs, unchanged slice
//    1b) is applied at query time: a local node inside an inflated circle is
//    not traversable, nor is an edge whose midpoint is.
//
// Approximation notes are in README (navigation slice 2): the lattice is
// 0.2 m, bodies have a 0.28 m navigation clearance (narrower than the 0.6 m
// human pushout radius — the hut interior is only ~1.3 m clear of its
// chest/furnace once a 0.6 m body is considered), blockers are conservative
// boxes/circles and the local graph is rebuilt lazily per structure revision
// rather than patched tile-by-tile.

const terrain = require('../../shared/terrain-height');
const pieces = require('../../shared/building-pieces');
const { DIRS, MinHeap } = require('./terrain-navigation');
const isDoorType = pieces.isDoorType;

// ---- geometry constants mirrored from the client building/deployable code
const GRID = 0.2;            // local cell pitch (m)
const CLEAR = 0.28;          // horizontal body clearance from vertical blockers (m)
const BOT_RADIUS = 0.25;     // physical pushout radius used while a bot is walking (inside CLEAR margin)
const MARGIN = 3.0;          // terrain apron around a structure cluster (m)
const STEP_UP = 0.55;        // max step up/down (client STEP_OVER)
const BODY_H = 1.7;          // vertical band tested against blockers (eye height)
const MAX_CELLS = 90000;     // per-cluster lattice cap (~60 m x 60 m at 0.2 m)
const JOIN = 1.0;            // piece bboxes closer than this join one cluster
const CELL = 3, WALL_T = 0.25, WALL_H = 3, FLOOR_T = 0.2;
const DOOR_W = 1.5, DOOR_H = 2.1, WIN_W = 1.2, WIN_H = 1.2, WIN_SILL = 1.0;
const ST_W = 1.2, ST_TREAD_DEFAULT = 1 / 6;
const DOOR_PANEL_W = 1.42, DOOR_PANEL_H = 2.04, DOOR_PANEL_T = 0.09;
const FURNITURE = { chest: { w: 1.50, d: 0.84, h: 0.84 }, small_chest: { w: 1.00, d: 0.58, h: 0.56 }, furnace: { r: 0.46, h: 1.405 } };
const GOAL_Y_TOL = 0.35;     // aimed/absolute goal height must match a surface this closely
const LEVEL_EPS = 0.12;      // surface heights closer than this at one cell are one level
const CLOSE_MARGIN = 0.55;
const STOREY_TOL = 0.8;      // a storey match is within this vertical distance of floorBase + level*3   // how far beyond a doorway the bot gets before closing behind

const SQRT2 = Math.SQRT2;

const fin = (v) => Number.isFinite(Number(v));
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
function firstNum(...vals) { for (const v of vals) if (Number.isFinite(Number(v))) return Number(v); return null; }

// ---- small vector / polygon helpers ---------------------------------------
function polyFromBox(cx, cz, yaw, hx, hz) {
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  return [[hx, hz], [hx, -hz], [-hx, -hz], [-hx, hz]].map(([lx, lz]) => [cx + lx * cs + lz * sn, cz - lx * sn + lz * cs]);
}
function inRotRect(x, z, cx, cz, cs, sn, hx, hz, ox, oz) {
  const dx = x - cx, dz = z - cz;
  const lx = dx * cs - dz * sn - (ox || 0), lz = dx * sn + dz * cs - (oz || 0);
  return Math.abs(lx) <= hx + 1e-9 && Math.abs(lz) <= hz + 1e-9;
}
function pointInPoly(x, z, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if (((a[1] > z) !== (b[1] > z)) && (x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0])) inside = !inside;
  }
  return inside;
}
function validPts(raw, minLen = 3) {
  if (!Array.isArray(raw) || raw.length < minLen) return null;
  const pts = [];
  for (const p of raw) {
    if (!Array.isArray(p) || p.length < 2) return null;
    const x = Number(p[0]), z = Number(p[1]);
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    pts.push([x, z]);
  }
  return pts;
}
function shapeBBox(pts) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of pts) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z; }
  return { minX, maxX, minZ, maxZ };
}
function polyDist(x, z, pts) {
  if (pointInPoly(x, z, pts)) return 0;
  let best = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const ax = pts[j][0], az = pts[j][1], bx = pts[i][0], bz = pts[i][1];
    const vx = bx - ax, vz = bz - az, vv = vx * vx + vz * vz;
    let t = vv > 1e-12 ? ((x - ax) * vx + (z - az) * vz) / vv : 0;
    t = t < 0 ? 0 : (t > 1 ? 1 : t);
    const d = Math.hypot(ax + vx * t - x, az + vz * t - z);
    if (d < best) best = d;
  }
  return best;
}
function blockerDist(b, x, z) {
  if (b.shape === 'circle') { const d = Math.hypot(x - b.x, z - b.z) - b.r; return d < 0 ? 0 : d; }
  return polyDist(x, z, b.pts);
}
// Does a solid block a walking bot whose feet are at y? Same body band and
// step-over rule as the graph candidate test; alwaysBlock pieces (furniture,
// closed doors, furnaces) have no step allowance.
function solidBlocksBody(s, y) {
  if (s.alwaysBlock) {
    if (y >= s.y1 - 1e-9) return false;
    if (y + BODY_H <= s.y0 + 1e-9) return false;
    return true;
  }
  if (s.y1 <= y + STEP_UP + 1e-6) return false; // low enough to step onto
  if (s.y0 >= y + BODY_H - 1e-6) return false;  // overhead (ceiling / upper slab)
  if (s.y1 <= y + 0.02) return false;           // fully below the feet
  return true;
}
function blockerBBox(b) {
  if (b.shape === 'circle') return { minX: b.x - b.r, maxX: b.x + b.r, minZ: b.z - b.r, maxZ: b.z + b.r };
  return b.bbox || shapeBBox(b.pts);
}

// ---- extracting real geometry from authoritative world records ------------
function makeSolidPoly(pts, y0, y1, tag, alwaysBlock) {
  if (!pts || !Number.isFinite(y0) || !Number.isFinite(y1) || !(y1 > y0)) return null;
  return { shape: 'poly', pts, bbox: shapeBBox(pts), y0, y1, tag, alwaysBlock: !!alwaysBlock };
}

function buildPieceGeometry(rec) {
  const d = rec && rec.d;
  if (!d || typeof d !== 'object') return null;
  const t = rec.type || d.type;
  const surfaces = [], solids = [], bbox = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  const grow = (b) => { if (b.minX < bbox.minX) bbox.minX = b.minX; if (b.maxX > bbox.maxX) bbox.maxX = b.maxX; if (b.minZ < bbox.minZ) bbox.minZ = b.minZ; if (b.maxZ > bbox.maxZ) bbox.maxZ = b.maxZ; };
  const addSurf = (s) => { surfaces.push(s); if (s.kind === 'stair') for (const p of s.polys) grow(shapeBBox(p)); else grow(shapeBBox(s.pts)); };

  if (t === 'foundation_sq' || t === 'foundation_tri') {
    const top = firstNum(d.top, d.maxY); if (top === null) return null;
    let pts = validPts(d.poly, t === 'foundation_sq' ? 4 : 3);
    if (!pts) {
      const cx = firstNum(d.cx, d.x), cz = firstNum(d.cz, d.z); if (cx === null || cz === null) return null;
      const yaw = num(d.yaw, 0);
      if (t === 'foundation_sq') pts = polyFromBox(cx, cz, yaw, CELL / 2, CELL / 2);
      else { const R = CELL / Math.sqrt(3); pts = [0, 1, 2].map((k) => { const a = Math.PI / 2 + k * (Math.PI * 2 / 3) + yaw; return [cx + R * Math.cos(a), cz + R * Math.sin(a)]; }); }
    }
    addSurf({ kind: 'foundation', pts, y: top });
    const bottom = firstNum(d.bottom, d.minY, top - 1.5);
    const s = makeSolidPoly(pts, Math.min(bottom, top - 0.01), top, 'foundation'); if (s) { solids.push(s); grow(s.bbox); }
    return { surfaces, solids, bbox };
  }

  if (pieces.isWallType(t)) {
    const base = firstNum(d.base, d.minY); if (base === null) return null;
    // A Half Wall is a wall at half height: its solid band and walkable cap
    // use the record's real top (base + 1.5 m); fall back to the manifest height.
    const top = firstNum(d.top, d.maxY, base + pieces.pieceHeight(t));
    let mid = Array.isArray(d.mid) && d.mid.length >= 2 ? [Number(d.mid[0]), Number(d.mid[1])] : null;
    if (!mid || !mid.every(Number.isFinite)) { const cx = firstNum(d.cx, d.x), cz = firstNum(d.cz, d.z); if (cx === null || cz === null) return null; mid = [cx, cz]; }
    const yaw = num(d.yaw, 0), cs = Math.cos(yaw), sn = Math.sin(yaw);
    const seg = (lx, hx, y0, y1) => {
      if (!(y1 > y0 + 1e-4)) return;
      const wx = mid[0] + lx * cs, wz = mid[1] - lx * sn;
      const s = makeSolidPoly(polyFromBox(wx, wz, yaw, hx, WALL_T / 2), y0, y1, 'wall');
      if (s) { solids.push(s); grow(s.bbox); }
    };
    if (t === 'wall' || t === 'half_wall') seg(0, CELL / 2, base, top);
    else if (t === 'wall_doorway') {
      const side = (CELL - DOOR_W) / 2, sc = DOOR_W / 2 + side / 2;
      seg(-sc, side / 2, base, top); seg(sc, side / 2, base, top); seg(0, DOOR_W / 2, base + DOOR_H, top);
    } else {
      const side = (CELL - WIN_W) / 2, sc = WIN_W / 2 + side / 2;
      seg(-sc, side / 2, base, top); seg(sc, side / 2, base, top);
      seg(0, WIN_W / 2, base, base + WIN_SILL); seg(0, WIN_W / 2, base + WIN_SILL + WIN_H, top);
    }
    // Wall cap: the client registers the top as a walkable floor region; the
    // cap matters at upper storeys where a wall is flush with the floor slab.
    const capPts = polyFromBox(mid[0], mid[1], yaw, CELL / 2, WALL_T / 2);
    addSurf({ kind: 'wallcap', pts: capPts, y: top });
    return { surfaces, solids, bbox };
  }

  if (t === 'floor_sq' || t === 'floor_tri') {
    const top = firstNum(d.top, d.maxY); if (top === null) return null;
    let pts = validPts(d.poly, t === 'floor_sq' ? 4 : 3);
    if (!pts) {
      const cx = firstNum(d.cx, d.x), cz = firstNum(d.cz, d.z); if (cx === null || cz === null) return null;
      const yaw = num(d.yaw, 0);
      if (t === 'floor_sq') pts = polyFromBox(cx, cz, yaw, CELL / 2, CELL / 2);
      else { const R = CELL / Math.sqrt(3); pts = [0, 1, 2].map((k) => { const a = Math.PI / 2 + k * (Math.PI * 2 / 3) + yaw; return [cx + R * Math.cos(a), cz + R * Math.sin(a)]; }); }
    }
    addSurf({ kind: 'floor', pts, y: top });
    const s = makeSolidPoly(pts, top - FLOOR_T, top - 0.01, 'floorslab'); if (s) { solids.push(s); grow(s.bbox); }
    return { surfaces, solids, bbox };
  }

  if (t === 'stairs' || t === 'l_stairs' || t === 'u_stairs') {
    const treads = [];
    for (const tr of Array.isArray(d.treads) ? d.treads : []) {
      if (!tr || ![tr.x, tr.z, tr.yaw, tr.top].every(fin)) continue;
      treads.push({ x: Number(tr.x), z: Number(tr.z), yaw: Number(tr.yaw), top: Number(tr.top) });
    }
    if (!treads.length) return null;
    let land = null;
    if (d.land && [d.land.x, d.land.z, d.land.top, d.land.hx, d.land.hz].every(fin)) {
      land = { x: Number(d.land.x), z: Number(d.land.z), yaw: num(d.land.yaw, 0), top: Number(d.land.top), hx: Number(d.land.hx), hz: Number(d.land.hz), ox: num(d.land.ox, 0), oz: num(d.land.oz, 0) };
    }
    let polys = [];
    if (Array.isArray(d.polys)) for (const raw of d.polys) { const p = validPts(raw); if (p) polys.push(p); }
    const treadDepth = Math.max(0.05, num(d.tread, ST_TREAD_DEFAULT));
    if (!polys.length) {
      for (const tr of treads) polys.push(polyFromBox(tr.x, tr.z, tr.yaw, ST_W / 2, treadDepth / 2));
      if (land) polys.push(polyFromBox(land.x, land.z, land.yaw, land.hx, land.hz));
    }
    addSurf({ kind: 'stair', polys, treads, land, treadDepth });
    for (const tr of treads) {
      const pts = polyFromBox(tr.x, tr.z, tr.yaw, ST_W / 2, treadDepth / 2);
      // L/U treads are thin real slabs; straight `stairs` are full solid
      // columns from their terrain foot to the tread top, exactly like the
      // client colliders that buildPieceInto registers.
      let y0;
      if (t === 'stairs') y0 = firstNum(d.minY, d.terrainFoot !== undefined ? Number(d.terrainFoot) - 0.3 : null, tr.top - 3);
      else y0 = tr.top - 0.09;
      const s = makeSolidPoly(pts, Math.min(y0, tr.top - 0.01), tr.top, 'tread'); if (s) { solids.push(s); grow(s.bbox); }
    }
    if (land) { const s = makeSolidPoly(polyFromBox(land.x, land.z, land.yaw, land.hx, land.hz), land.top - 0.08, land.top, 'landing'); if (s) { solids.push(s); } }
    return { surfaces, solids, bbox };
  }
  return null;
}

function doorGeometry(rec) {
  const d = rec.data || {};
  const x = Number(d.x), z = Number(d.z), base = Number(d.base), yaw = num(d.yaw, 0);
  if (![x, z, base].every(Number.isFinite)) return null;
  return { uid: rec.uid, x, z, base, yaw, open: !!d.open, lock: d.lock && typeof d.lock === 'object' ? { locked: !!d.lock.locked, authorized: Array.isArray(d.lock.authorized) ? d.lock.authorized.slice() : [] } : null };
}

function deployPieceGeometry(rec) {
  const t = rec.type, d = rec.data;
  if (!d || typeof d !== 'object') return null;
  if (isDoorType(t)) {
    const door = doorGeometry(rec); if (!door) return null;
    return { doors: [door], surfaces: [], solids: [], bbox: shapeBBox(polyFromBox(door.x, door.z, door.yaw, DOOR_PANEL_W / 2, DOOR_PANEL_T / 2)) };
  }
  if (t === 'chest' || t === 'small_chest') {
    const x = Number(d.x), z = Number(d.z), base = Number(d.base), yaw = num(d.yaw, 0);
    const spec = FURNITURE[t];
    if (![x, z, base].every(Number.isFinite) || !spec) return null;
    const pts = polyFromBox(x, z, yaw, spec.w / 2, spec.d / 2);
    const s = makeSolidPoly(pts, base, base + spec.h, 'furniture', true);
    return s ? { doors: [], surfaces: [], solids: [s], bbox: shapeBBox(pts) } : null;
  }
  if (t === 'furnace') {
    const x = Number(d.x), z = Number(d.z), base = Number(d.base);
    const spec = FURNITURE.furnace;
    if (![x, z, base].every(Number.isFinite)) return null;
    const s = { shape: 'circle', x, z, r: spec.r, y0: base, y1: base + spec.h, tag: 'furnace', alwaysBlock: true };
    return { doors: [], surfaces: [], solids: [s], bbox: { minX: x - spec.r, maxX: x + spec.r, minZ: z - spec.r, maxZ: z + spec.r } };
  }
  return null; // ladders / unknown types: nothing for walking
}

function doorSolid(door) {
  return makeSolidPoly(polyFromBox(door.x, door.z, door.yaw, DOOR_PANEL_W / 2, DOOR_PANEL_T / 2), door.base + 0.03, door.base + 0.03 + DOOR_PANEL_H, 'door', true);
}

// A bot may operate a closed door only in the same cases the authoritative
// `open_door` action allows: no code lock, or a locked lock that authorizes
// this player id. A mounted but unlocked code lock returns needs_code in the
// action, so it is not operable by a bot.
function doorOperableBy(door, botId) {
  if (!door.lock) return true;
  if (door.lock.locked) return !!botId && Array.isArray(door.lock.authorized) && door.lock.authorized.includes(botId);
  return false;
}

// Connected components of the static terrain grid. `nav.edges` is immutable
// after TerrainNavigator._build(), so the result is cached on the navigator
// and shared by every NavWorld / door-passability ctx built on it. Returns
// `dense[id]`: >= 0 is a dense component index in [0, count); < 0 marks an
// isolated terrain node (-1 - id) that no edge touches.
function terrainComponents(nav) {
  if (nav._terrainComponents && nav._terrainComponents.edges === nav.edges) return nav._terrainComponents;
  const t0 = Date.now();
  const count = nav.count, cols = nav.cols, edges = nav.edges;
  const parent = new Int32Array(count);
  for (let i = 0; i < count; i++) parent[i] = i;
  const find = (i) => { let r = i; while (parent[r] !== r) r = parent[r]; while (parent[i] !== r) { const p = parent[i]; parent[i] = r; i = p; } return r; };
  for (let cur = 0; cur < count; cur++) {
    const mask = edges[cur];
    if (!mask) continue;
    for (let d = 0; d < 8; d++) {
      if (!(mask & (1 << d))) continue;
      const nid = cur + DIRS[d].dz * cols + DIRS[d].dx;
      let a = cur, b = nid;
      while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; }
      while (parent[b] !== b) { parent[b] = parent[parent[b]]; b = parent[b]; }
      if (a !== b) parent[b] = a;
    }
  }
  const dense = new Int32Array(count);
  const rootToDense = new Int32Array(count).fill(-1);
  let n = 0;
  for (let i = 0; i < count; i++) {
    if (!edges[i]) { dense[i] = -1 - i; continue; }
    const r = find(i);
    let id = rootToDense[r];
    if (id < 0) { id = n++; rootToDense[r] = id; }
    dense[i] = id;
  }
  const out = { edges, dense, count: n, buildMs: Date.now() - t0 };
  nav._terrainComponents = out;
  return out;
}

// ---- NavWorld --------------------------------------------------------------
class NavWorld {
  constructor(room, options = {}) {
    const t0 = Date.now();
    this.room = room;
    this.nav = options.navigator;
    if (!this.nav) throw new Error('NavWorld requires a TerrainNavigator');
    this.revision = options.revision || 0;
    this.heightAt = this.nav.heightAt;
    this.pieces = [];
    this.unsupported = [];
    for (const rec of room.world.builds.values()) {
      const g = buildPieceGeometry(rec);
      if (!g) { this.unsupported.push({ uid: rec && rec.uid, type: rec && rec.type, reason: 'build_geometry' }); continue; }
      this.pieces.push({ uid: rec.uid, type: rec.type, source: 'build', doors: [], ...g });
    }
    for (const rec of room.world.deployables.values()) {
      const g = deployPieceGeometry(rec);
      if (!g) { if (rec.type !== 'ladder') this.unsupported.push({ uid: rec.uid, type: rec.type, reason: 'deploy_geometry' }); continue; }
      this.pieces.push({ uid: rec.uid, type: rec.type, source: 'deploy', ...g });
    }
    // cluster pieces by expanded bounding-box overlap (union-find)
    const n = this.pieces.length, parent = new Array(n);
    for (let i = 0; i < n; i++) parent[i] = i;
    const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[b] = a; };
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const a = this.pieces[i].bbox, b = this.pieces[j].bbox;
      if (a.minX <= b.maxX + JOIN && b.minX <= a.maxX + JOIN && a.minZ <= b.maxZ + JOIN && b.minZ <= a.maxZ + JOIN) union(i, j);
    }
    const groups = new Map();
    for (let i = 0; i < n; i++) { const r = find(i); let g = groups.get(r); if (!g) { g = []; groups.set(r, g); } g.push(this.pieces[i]); }
    this.clusters = [];
    let cid = 0;
    for (const list of groups.values()) {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const p of list) { const b = p.bbox; if (b.minX < minX) minX = b.minX; if (b.maxX > maxX) maxX = b.maxX; if (b.minZ < minZ) minZ = b.minZ; if (b.maxZ > maxZ) maxZ = b.maxZ; }
      const gx0 = Math.floor((minX - MARGIN) / GRID) * GRID, gz0 = Math.floor((minZ - MARGIN) / GRID) * GRID;
      const cols = Math.ceil((maxX + MARGIN - gx0) / GRID), rows = Math.ceil((maxZ + MARGIN - gz0) / GRID);
      const cluster = { id: cid++, pieces: list, minX, maxX, minZ, maxZ, gx0, gz0, cols, rows,
        skipped: cols * rows > MAX_CELLS || cols < 1 || rows < 1,
        surfaces: [], solids: [], doors: [], uid: 'cluster-' + (cid - 1) };
      if (cluster.skipped) { this.clusters.push(cluster); continue; }
      for (const p of list) { for (const s of p.surfaces) cluster.surfaces.push(s); for (const s of p.solids) cluster.solids.push(s); for (const d of p.doors) cluster.doors.push(d); }
      this.clusters.push(cluster);
    }
    this.doors = [];
    for (const c of this.clusters) for (const d of c.doors) { d.clusterId = c.id; this.doors.push(d); }
    for (const d of this.doors) d._syncKey = (d.open ? 'O' : 'C') + '|' + (d.lock ? (d.lock.locked ? 'L' : 'U') + ':' + d.lock.authorized.join(',') : 'N');
    // Real furnace deployables are modelled above as exact local furniture
    // blockers (circle r 0.46 + local CLEAR). The live client scenery catalog
    // also reports EVERY furnace collider as a type-0 circle (inflated by the
    // scenery clearance 0.40); after `/basegen` adds its furnace the next
    // catalog re-sync therefore contains a circle for it. That duplicate must
    // not over-block the narrow hut corridor on the local layer: match those
    // overlay circles back to the real furnace deployables by quantized centre
    // (catalog sends round(x*10)/10, ceil(r*100)/100) and skip only them.
    this.furnaces = [];
    for (const rec of room.world.deployables.values()) {
      if (rec.type !== 'furnace' || !rec.data) continue;
      const fx = Number(rec.data.x), fz = Number(rec.data.z);
      if (Number.isFinite(fx) && Number.isFinite(fz)) this.furnaces.push({ x: fx, z: fz, qx: Math.round(fx * 10) / 10, qz: Math.round(fz * 10) / 10 });
    }
    this._localOverlay = null;
    this.hasLocal = this.clusters.some((c) => !c.skipped && (c.surfaces.length || c.doors.length));
    this.skippedClusters = this.clusters.filter((c) => c.skipped).length;
    this._graphCache = new Map(); this._ctxCache = new Map(); this._allowedCache = null;
    this._localQuerySeq = 0;
    this.stats = { pieces: this.pieces.length, clusters: this.clusters.length, skippedClusters: this.skippedClusters, unsupported: this.unsupported.length, surfaces: 0, solids: 0, doors: this.doors.length, buildMs: Date.now() - t0 };
    for (const c of this.clusters) { this.stats.surfaces += c.surfaces.length; this.stats.solids += c.solids.length; }
    this.stats.queries = 0; this.stats.failed = 0;
    this.doorRevision = 0;
  }

  // Refresh door open/lock state in place from the live world. Structural
  // geometry (pieces, clusters, surfaces, solids) is unchanged, so the
  // NavWorld instance and the expensive obstacle/terrain indexes stay valid.
  // The local graph cache is keyed by each cluster's live passable/open door
  // combination, so opening/closing a door only builds that one variant once;
  // the collision solid index is rebuilt lazily without its closed panels.
  syncDoors(room) {
    const w = room && room.world; if (!w) return false;
    let changed = false;
    const fmt = (open, lock) => (open ? 'O' : 'C') + '|' + (lock ? (lock.locked ? 'L' : 'U') + ':' + lock.authorized.join(',') : 'N');
    for (const d of this.doors) {
      const rec = w.deployables.get(d.uid); if (!rec) continue;
      const data = rec.data || {}, l = data.lock;
      const open = !!data.open;
      const lock = l && typeof l === 'object' ? { locked: !!l.locked, authorized: Array.isArray(l.authorized) ? l.authorized.slice() : [] } : null;
      const key = fmt(open, lock);
      if (d._syncKey === key) continue;
      d.open = open; d.lock = lock; d._syncKey = key; changed = true;
    }
    if (changed) {
      // Closed-door blocker shapes and the allowed-node mask are state
      // dependent. Context caches keep their own door-signature keys, so they
      // can be reused when a state repeats (e.g. the next bot opens the same
      // door again) instead of rebuilding the whole world for every swing.
      this._solidIdx = null;
      this._allowedCache = null;
      this.doorRevision = (this.doorRevision || 0) + 1;
    }
    return changed;
  }

  // ---- physical collision support (walking bots) ---------------------------
  // One lazy spatial index over every cluster's real solids plus the closed
  // door panels of the current revision. Used by connector clearance and by
  // the walker's physical collision / lookahead. Buckets are 1 m cells and are
  // padded by CLEAR so a point lookup at cell (x,z) finds every solid that
  // could block a body there.
  _solidIndex() {
    if (this._solidIdx) return this._solidIdx;
    const shapes = [];
    for (const cl of this.clusters) for (const s of cl.solids) shapes.push(s);
    for (const d of this.doors) if (!d.open) { const s = doorSolid(d); if (s) { s.doorUid = d.uid; shapes.push(s); } }
    const CELL = 1.0, PAD = CLEAR + 0.06, buckets = new Map();
    for (let i = 0; i < shapes.length; i++) {
      const bb = blockerBBox(shapes[i]);
      const ix0 = Math.floor((bb.minX - PAD) / CELL), ix1 = Math.floor((bb.maxX + PAD) / CELL);
      const iz0 = Math.floor((bb.minZ - PAD) / CELL), iz1 = Math.floor((bb.maxZ + PAD) / CELL);
      for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
        const key = ix * 100000 + iz; let arr = buckets.get(key); if (!arr) { arr = []; buckets.set(key, arr); } arr.push(i);
      }
    }
    this._solidIdx = { shapes, buckets, cell: CELL };
    return this._solidIdx;
  }

  // ---- standing support / gravity ------------------------------------------
  // Lazily bucket every walkable surface (foundation/floor tops, wall caps,
  // stair treads and landings) into 1 m cells. Deliberately built from
  // `this.pieces`, not cluster.surfaces: a cluster skipped by the local graph
  // builder is still real geometry a bot can stand on or fall past. Terrain is
  // queried separately from the deterministic height sampler.
  _supportIndex() {
    if (this._supportIdx) return this._supportIdx;
    const surfaces = [], buckets = new Map(), CELL = 1.0;
    for (const piece of this.pieces) for (const s of piece.surfaces) {
      let bb;
      if (s.kind === 'stair') {
        bb = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
        for (const pts of s.polys) {
          const b = shapeBBox(pts);
          if (b.minX < bb.minX) bb.minX = b.minX; if (b.maxX > bb.maxX) bb.maxX = b.maxX;
          if (b.minZ < bb.minZ) bb.minZ = b.minZ; if (b.maxZ > bb.maxZ) bb.maxZ = b.maxZ;
        }
      } else bb = shapeBBox(s.pts);
      if (!Number.isFinite(bb.minX) || !Number.isFinite(bb.maxX) || !Number.isFinite(bb.minZ) || !Number.isFinite(bb.maxZ)) continue;
      const index = surfaces.length; surfaces.push(s);
      const ix0 = Math.floor(bb.minX / CELL), ix1 = Math.floor(bb.maxX / CELL);
      const iz0 = Math.floor(bb.minZ / CELL), iz1 = Math.floor(bb.maxZ / CELL);
      for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
        const key = ix * 100000 + iz; let arr = buckets.get(key); if (!arr) { arr = []; buckets.set(key, arr); } arr.push(index);
      }
    }
    this._supportIdx = { surfaces, buckets, cell: CELL };
    return this._supportIdx;
  }

  // Highest real standing surface at (x,z) whose top is at or below maxY.
  // Includes terrain as the floor of last resort. Returns null only for a
  // non-finite query; inside the island the deterministic terrain always has
  // a height. Furniture, tree trunks and rocks are not standing surfaces.
  supportAtOrBelow(x, z, maxY) {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(maxY)) return null;
    let best = null;
    const { surfaces, buckets, cell } = this._supportIndex();
    const ix = Math.floor(x / cell), iz = Math.floor(z / cell);
    const arr = buckets.get(ix * 100000 + iz);
    if (arr) for (let k = 0; k < arr.length; k++) {
      const y = surfaceHeightAt(surfaces[arr[k]], x, z);
      if (y !== null && Number.isFinite(y) && y <= maxY + 1e-6 && (best === null || y > best)) best = y;
    }
    const th = this.heightAt(x, z);
    if (Number.isFinite(th) && th <= maxY + 1e-6 && (best === null || th > best)) best = th;
    return best;
  }

  // Support for a circular bot footprint: the highest surface under the
  // centre or under any point of its rim. A small seam between modelled stair
  // and floor polygons (the graph's own <=0.46 m seam bridges) can otherwise
  // make a foot that is physically still resting on the edge look airborne;
  // equivalently, a bot at the lip of a real hole stays up while part of its
  // body is over solid floor and falls once its whole footprint is over the
  // hole. `radius: 0` is the exact point query above.
  supportUnderBody(x, z, maxY, radius = BOT_RADIUS) {
    let best = this.supportAtOrBelow(x, z, maxY);
    if (!(radius > 0)) return best;
    const RINGS = 12;
    for (let i = 0; i < RINGS; i++) {
      const a = i * (Math.PI * 2 / RINGS);
      const y = this.supportAtOrBelow(x + Math.cos(a) * radius, z + Math.sin(a) * radius, maxY);
      if (y !== null && (best === null || y > best)) best = y;
    }
    return best;
  }

  // Push a bot footprint (circle radius r at feet height y) out of overlap
  // with structure solids, closed doors and (if supplied) the live scenery
  // overlay circles. Iterates a few times so corner / overlapping pushes settle;
  // returns the corrected point and whether any solid was touched.
  resolveBody(x, z, y, options = {}) {
    const r = options.radius != null ? options.radius : BOT_RADIUS;
    const overlay = options.overlay || null;
    const ignoreDoors = options.ignoreDoors || null;
    const info = overlay && overlay.count ? this._localOverlayInfo(overlay) : null;
    const skip = info ? info.skip : null;
    const { shapes, buckets, cell } = this._solidIndex();
    let qx = x, qz = z, hit = false;
    for (let iter = 0; iter < 5; iter++) {
      let moved = false;
      const ix0 = Math.floor((qx - r) / cell), ix1 = Math.floor((qx + r) / cell), iz0 = Math.floor((qz - r) / cell), iz1 = Math.floor((qz + r) / cell);
      for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
        const arr = buckets.get(ix * 100000 + iz); if (!arr) continue;
        for (let k = 0; k < arr.length; k++) {
          const s = shapes[arr[k]];
          // A gate the walker is about to open is closed in the world but its
          // near waypoint may sit inside body radius of the panel (hut: 0.1 m).
          // Skip that panel until the authoritative open action has run.
          if (ignoreDoors && s.doorUid && ignoreDoors.has(s.doorUid)) continue;
          if (!solidBlocksBody(s, y)) continue;
          if (s.shape === 'circle') {
            let dx = qx - s.x, dz = qz - s.z; const rr = s.r + r, d2 = dx * dx + dz * dz;
            if (d2 < rr * rr) { let d = Math.sqrt(d2); if (d < 1e-9) { dx = 1; dz = 0; d = 1; } qx = s.x + dx / d * rr; qz = s.z + dz / d * rr; moved = true; }
          } else {
            const pts = s.pts, inside = pointInPoly(qx, qz, pts);
            let bd2 = Infinity, bx = 0, bz = 0;
            for (let e = 0, j = pts.length - 1; e < pts.length; j = e++) {
              const ax = pts[j][0], az = pts[j][1], vx = pts[e][0] - ax, vz = pts[e][1] - az, vv = vx * vx + vz * vz;
              let t = vv > 1e-12 ? ((qx - ax) * vx + (qz - az) * vz) / vv : 0; t = t < 0 ? 0 : (t > 1 ? 1 : t);
              const px = ax + vx * t, pz = az + vz * t, d2 = (px - qx) * (px - qx) + (pz - qz) * (pz - qz);
              if (d2 < bd2) { bd2 = d2; bx = px; bz = pz; }
            }
            const d = Math.sqrt(bd2);
            if (inside) {
              if (d < 1e-9) { qx += r + 0.01; moved = true; }
              else { const ux = (bx - qx) / d, uz = (bz - qz) / d; qx = bx + ux * (r + 1e-3); qz = bz + uz * (r + 1e-3); moved = true; }
            } else if (d < r) {
              if (d < 1e-9) { qx += r; moved = true; }
              else { const ux = (qx - bx) / d, uz = (qz - bz) / d; qx = bx + ux * r; qz = bz + uz * r; moved = true; }
            }
          }
        }
      }
      if (overlay && overlay.count) {
        const nav = this.nav, ix = Math.floor((qx + nav.half) / nav.step), iz = Math.floor((qz + nav.half) / nav.step);
        if (ix >= 0 && ix < nav.cols && iz >= 0 && iz < nav.cols) {
          const list = overlay.cells.get(iz * nav.cols + ix);
          if (list) for (let k = 0; k < list.length; k++) {
            const index = list[k]; if (skip && skip.has(index)) continue;
            const c = overlay.circles[index]; const rr = c.r + r; let dx = qx - c.x, dz = qz - c.z; const d2 = dx * dx + dz * dz;
            if (d2 < rr * rr) { let d = Math.sqrt(d2); if (d < 1e-9) { dx = 1; dz = 0; d = 1; } qx = c.x + dx / d * rr; qz = c.z + dz / d * rr; moved = true; }
          }
        }
      }
      if (!moved) break;
      hit = true;
    }
    return { x: qx, z: qz, hit };
  }

  // Look-ahead: does the straight span p->q touch any collidable solid? Used
  // while walking to notice that the planned leg is no longer clear and
  // replan before relying on the physical pushout.
  segmentBlocked(p, q, options = {}) {
    const dx = q.x - p.x, dz = q.z - p.z, dist = Math.hypot(dx, dz), dy = (q.y - p.y);
    if (dist < 1e-6) return false;
    const n = Math.max(1, Math.ceil(dist / (options.step || 0.2)));
    const startAt = options.startAt != null ? options.startAt : 0.06;
    const r = options.radius != null ? options.radius : BOT_RADIUS;
    for (let i = 1; i <= n; i++) {
      const s = dist * i / n; if (s < startAt) continue;
      const t = i / n;
      if (this.resolveBody(p.x + dx * t, p.z + dz * t, p.y + dy * t, { radius: r, overlay: options.overlay, ignoreDoors: options.ignoreDoors }).hit) return true;
    }
    return false;
  }

  // Snapshot for the `/navmesh` visualisation: walkable local layered nodes
  // (colour category 0 terrain, 1..6 storey 0..5, 9 = blocked by live scenery)
  // plus whole-island 8 m terrain grid nodes around `focus`.
  debugSnapshot(options = {}) {
    const overlay = options.overlay || null;
    const botId = options.botId != null ? String(options.botId) : null;
    const ctx = options.ctx || this._getContext(botId, options.autoDoors !== false);
    const allowed = this._allowedFor(ctx, overlay);
    const nodes = [], counts = {};
    const push = (x, y, z, cat) => { nodes.push(Math.round(x * 100) / 100, Math.round(y * 100) / 100, Math.round(z * 100) / 100, cat); counts[cat] = (counts[cat] || 0) + 1; };
    // Only a local window around the player is sent/rendered (default 12 m):
    // drawing every node of a big world / all clusters would tank the client.
    const focus = options.focus, radius = options.radius != null ? options.radius : 12;
    const hasFocus = !!(focus && Number.isFinite(focus.x) && Number.isFinite(focus.z));
    const r2 = radius * radius;
    for (const ent of ctx.graphs) {
      const g = ent.graph, base = Number.isFinite(g.floorBase) ? g.floorBase : 0;
      for (let i = 0; i < g.nodes.length; i++) {
        const nd = g.nodes[i], li = ent.offset + i;
        if (hasFocus) { const dx = nd.x - focus.x, dz = nd.z - focus.z; if (dx * dx + dz * dz > r2) continue; }
        let cat;
        if (allowed && !allowed[li]) cat = 9;
        else if (nd.terrain) cat = 0;
        else { const lv = Math.max(0, Math.round((nd.y - base) / 3)); cat = 1 + Math.min(5, lv); }
        push(nd.x, nd.y, nd.z, cat);
      }
    }
    let terrainNodes = 0;
    if (hasFocus) {
      const nav = this.nav, half = nav.half, step = nav.step, cols = nav.cols;
      const ix0 = Math.max(0, Math.floor((focus.x - radius + half) / step)), ix1 = Math.min(cols - 1, Math.floor((focus.x + radius + half) / step));
      const iz0 = Math.max(0, Math.floor((focus.z - radius + half) / step)), iz1 = Math.min(cols - 1, Math.floor((focus.z + radius + half) / step));
      for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
        const id = iz * cols + ix; if (!nav.walkable[id]) continue;
        const nx = nav._x(ix), nz = nav._z(iz), ddx = nx - focus.x, ddz = nz - focus.z;
        if (ddx * ddx + ddz * ddz > r2) continue; // true radius (grid window corners can lie outside)
        const blocked = overlay && overlay.blockedNodes && overlay.blockedNodes[id];
        push(nx, nav.heights[id], nz, blocked ? 9 : 0); terrainNodes++;
      }
    }
    return { revision: this.revision, overlayRevision: overlay ? overlay.revision : 0, nodes, counts, terrainNodes };
  }

  // ---- local layered graph for one cluster & door-passability variant -----
  _getGraph(cluster, botId, autoDoors, reservedDoors = null) {
    const passable = [];
    for (const d of cluster.doors) {
      const reserved = !!(reservedDoors && reservedDoors.has(d.uid));
      if ((d.open && !reserved) || (autoDoors && doorOperableBy(d, botId))) passable.push(d.uid);
    }
    // A closed operable door now keeps its panel clearance blocker and gets
    // explicit crossing edges, while a physically open one is ordinary free
    // space. The same passable uid therefore has two different graphs: include
    // the live open state so a door closing after someone else opened it can
    // never reuse the stale open graph and graze the panel again.
    const passableSet = new Set(passable);
    const key = cluster.doors.filter((d) => passableSet.has(d.uid)).map((d) => d.uid + ((d.open && !(reservedDoors && reservedDoors.has(d.uid))) ? ':open' : ':closed')).sort().join(',');
    let cache = this._graphCache.get(cluster.id);
    if (!cache) { cache = new Map(); this._graphCache.set(cluster.id, cache); }
    if (cache.has(key)) return cache.get(key);
    const graph = buildLocalGraph(this, cluster, new Set(passable), reservedDoors);
    cache.set(key, graph);
    this.stats.lastGraphMs = graph.buildMs;
    return graph;
  }

  // Identity of everything the layered context (and findPath's door gates and
  // failure hints) depends on for one bot: per door, whether it is passable,
  // whether it is free-open (not leased by another bot) and whether this bot
  // may operate it. autoDoors is part of the prefix. Two bots with the same
  // signature get identical graphs and identical routes for the same
  // start/goal/overlay, so a crew shares one ctx (and its static connectivity
  // components + allowed-node mask) whenever no door distinguishes them, and
  // callers may also share memoized routes across their ids.
  doorSignature(botId, autoDoors, reservedDoors = null) {
    const doors = this.doors;
    let sig = autoDoors ? 'A' : 'a';
    for (let i = 0; i < doors.length; i++) {
      const d = doors[i], reserved = !!(reservedDoors && reservedDoors.has(d.uid));
      const openFree = d.open && !reserved, operable = doorOperableBy(d, botId);
      const passable = openFree || (autoDoors && operable);
      sig += '|' + d.uid + (passable ? 'P' : 'p') + (openFree ? 'O' : 'o') + (operable ? 'E' : 'e');
    }
    return sig;
  }

  _getContext(botId, autoDoors, reservedDoors = null) {
    const key = this.doorSignature(botId, autoDoors, reservedDoors);
    let ctx = this._ctxCache.get(key);
    if (ctx) return ctx;
    const graphs = []; let total = 0;
    for (const cluster of this.clusters) {
      if (cluster.skipped) continue;
      const g = this._getGraph(cluster, botId, autoDoors, reservedDoors);
      graphs.push({ graph: g, offset: total }); total += g.nodes.length;
    }
    const nodes = new Array(total), adj = new Array(total);
    const terrainConnectors = new Map();
    const terrainOfLocal = new Int32Array(total).fill(-1), terrainCostOfLocal = new Float64Array(total);
    for (const { graph, offset } of graphs) {
      for (let i = 0; i < graph.nodes.length; i++) {
        nodes[offset + i] = graph.nodes[i];
        // Edges must be offset into the flat ctx node space too: the local A*
        // works with ctx-wide local indices (cur - count). A graph-local
        // `to` index was wrong for every cluster after the first (offset > 0)
        // -> storeys of a second base were unreachable and local jumps could
        // teleport across clusters. Graph 0 (offset 0) can share its arrays.
        const ga = graph.adj[i];
        adj[offset + i] = offset === 0 ? ga : ga.map((e) => ({ to: offset + e.to, cost: e.cost }));
        terrainOfLocal[offset + i] = graph.connectorTerrain[i];
        terrainCostOfLocal[offset + i] = graph.connectorCost[i];
      }
      for (const [tid, list] of graph.terrainLinks) {
        let arr = terrainConnectors.get(tid); if (!arr) { arr = []; terrainConnectors.set(tid, arr); }
        for (const e of list) arr.push({ li: offset + e.to, cost: e.cost });
      }
    }
    ctx = { key, graphs, total, nodes, adj, terrainConnectors, terrainOfLocal, terrainCostOfLocal };
    this._ctxCache.set(key, ctx);
    return ctx;
  }

  _allowedFor(ctx, overlay) {
    if (!overlay) return null;
    if (this._allowedCache && this._allowedCache.overlay === overlay && this._allowedCache.ctx === ctx) return this._allowedCache.allowed;
    const allowed = new Uint8Array(ctx.total);
    const nav = this.nav;
    for (let li = 0; li < ctx.total; li++) { const nd = ctx.nodes[li]; if (this._localPointFree(nd.x, nd.z, overlay)) allowed[li] = 1; }
    this._allowedCache = { overlay, ctx, allowed };
    return allowed;
  }

  // Static connectivity of the combined terrain + layered-local state graph
  // for one door-passability context (door state is already baked into ctx;
  // the transient scenery overlay is deliberately ignored here). Every edge
  // A* can ever traverse is unioned, and edges are treated as undirected so
  // the result over-approximates real reachability: two states in different
  // components can never be connected, even without overlay blocking. This
  // lets findPath skip unreachable goal choices (for example a roof/parapet
  // stance whose upper-storey graph block has no stair connection) in O(1)
  // instead of exhausting the local A* before falling back to the next goal
  // choice.
  //
  // The terrain grid (~1.1M nodes on the real island) is static per navigator
  // and independent of door passability / structure world, so its component
  // ids are computed once per TerrainNavigator and shared by every NavWorld and
  // every ctx. A ctx only unions its local nodes + terrain connectors against
  // those terrain component ids (a few thousand nodes), which keeps per-world
  // rebuilds cheap.
  _staticComponents(ctx) {
    if (ctx.staticComponents) return ctx.staticComponents;
    const nav = this.nav, total = ctx.total;
    const tc = terrainComponents(nav);
    const T = tc.count, dense = tc.dense;
    // Terrain nodes without any edge are isolated and can never be A* states;
    // give the few that local connectors reference their own pseudo component.
    const negIds = new Map();
    const noteTid = (tid) => { if (tid >= 0) { const c = dense[tid]; if (c < 0 && !negIds.has(c)) negIds.set(c, negIds.size); } };
    for (let li = 0; li < total; li++) noteTid(ctx.terrainOfLocal[li]);
    for (const tid of ctx.terrainConnectors.keys()) noteTid(tid);
    const parent = new Int32Array(T + total + negIds.size);
    for (let i = 0; i < parent.length; i++) parent[i] = i;
    const find = (i) => { let r = i; while (parent[r] !== r) r = parent[r]; while (parent[i] !== r) { const p = parent[i]; parent[i] = r; i = p; } return r; };
    const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[b] = a; };
    const terrainNode = (tid) => { const c = dense[tid]; return c >= 0 ? c : T + total + negIds.get(c); };
    for (let li = 0; li < total; li++) {
      const adj = ctx.adj[li];
      for (let k = 0; k < adj.length; k++) union(T + li, T + adj[k].to);
      const tid = ctx.terrainOfLocal[li];
      if (tid >= 0) union(T + li, terrainNode(tid));
    }
    for (const [tid, list] of ctx.terrainConnectors) { const tn = terrainNode(tid); for (const e of list) union(tn, T + e.li); }
    const terrainRoots = new Int32Array(T);
    for (let c = 0; c < T; c++) terrainRoots[c] = find(c);
    const local = new Int32Array(total);
    for (let li = 0; li < total; li++) local[li] = find(T + li);
    const negRoots = new Map();
    for (const [c, idx] of negIds) negRoots.set(c, find(T + total + idx));
    ctx.staticComponents = { dense, terrainRoots, local, negRoots };
    return ctx.staticComponents;
  }

  // Concrete hint when a closed, non-operable door is the obvious blocker.
  _doorFailureHint(relevantClusters, botId, reservedDoors) {
    let lockedUid = null, needsCodeUid = null;
    for (const d of this.doors) {
      if (relevantClusters.size && !relevantClusters.has(d.clusterId)) continue;
      if ((d.open && !(reservedDoors && reservedDoors.has(d.uid))) || doorOperableBy(d, botId)) continue;
      if (d.lock && d.lock.locked) { if (!lockedUid) lockedUid = d.uid; }
      else if (d.lock && !d.lock.locked) { if (!needsCodeUid) needsCodeUid = d.uid; }
    }
    if (lockedUid) return { reason: 'door_locked', doorUid: lockedUid };
    if (needsCodeUid) return { reason: 'door_needs_code', doorUid: needsCodeUid };
    return null;
  }

  // Scenery overlay with the duplicate circles of real furnace deployables
  // skipped (indices into overlay.circles). Everything else is unchanged.
  _localOverlayInfo(overlay) {
    if (!overlay) return null;
    if (this._localOverlay && this._localOverlay.overlay === overlay) return this._localOverlay;
    const skip = new Set();
    if (this.furnaces.length && Array.isArray(overlay.circles)) {
      for (let i = 0; i < overlay.circles.length; i++) {
        const c = overlay.circles[i];
        if (!c || Math.abs(c.r - 0.46) > 0.011) continue;
        for (const f of this.furnaces) if (Math.abs(c.x - f.qx) < 0.081 && Math.abs(c.z - f.qz) < 0.081) { skip.add(i); break; }
      }
    }
    this._localOverlay = { overlay, skip };
    return this._localOverlay;
  }
  _localPointFree(x, z, overlay) {
    if (!overlay || !overlay.count) return true;
    const info = this._localOverlayInfo(overlay);
    if (!info.skip.size) return this.nav._pointObstacleFree(x, z, overlay);
    const nav = this.nav;
    const ix = Math.floor((x + nav.half) / nav.step), iz = Math.floor((z + nav.half) / nav.step);
    if (ix < 0 || ix >= nav.cols || iz < 0 || iz >= nav.cols) return true;
    const list = overlay.cells.get(iz * nav.cols + ix); if (!list) return true;
    for (const index of list) {
      if (info.skip.has(index)) continue;
      const c = overlay.circles[index], dx = x - c.x, dz = z - c.z;
      if (dx * dx + dz * dz <= c.R * c.R) return false;
    }
    return true;
  }
  _localSegmentFree(p, q, overlay) {
    if (!overlay || !overlay.count) return true;
    const info = this._localOverlayInfo(overlay);
    if (!info.skip.size) return this.nav._segmentObstacleFree(p, q, overlay);
    const dx = q.x - p.x, dz = q.z - p.z, dist = Math.hypot(dx, dz);
    const n = Math.max(1, Math.ceil(dist / 0.2));
    for (let i = 0; i <= n; i++) { const t = i / n; if (!this._localPointFree(p.x + dx * t, p.z + dz * t, overlay)) return false; }
    return true;
  }

  // ---- goal / start resolution (level-aware) ------------------------------
  _graphAt(ctx, x, z) {
    for (const ent of ctx.graphs) {
      const g = ent.graph;
      const ix = Math.floor((x - g.gx0) / GRID), iz = Math.floor((z - g.gz0) / GRID);
      if (ix >= 0 && ix < g.cols && iz >= 0 && iz < g.rows) return { ent, g, ix, iz, cell: iz * g.cols + ix };
    }
    return null;
  }

  _skippedAt(x, z) { for (const c of this.clusters) if (c.skipped) { if (x >= c.gx0 && x < c.gx0 + c.cols * GRID && z >= c.gz0 && z < c.gz0 + c.rows * GRID) return c; } return null; }

  // Storey-aware goals. `goal.y` is the aimed surface height from the
  // client's groundAt height field (advisory: it may be a roof above the floor
  // the player can actually see); `goal.level` is an explicit 0-based storey.
  // A goal whose exact cell has no walkable surface on the wanted storey is
  // snapped to the nearest walkable surface of that storey (<= 2.2 m) instead
  // of failing on furniture clearance. Every candidate is tried as a separate
  // A* goal in order, so an unreachable roof/aimed level falls back to the
  // next nearest surface at that point.
  _snapNodes(g, x, z, filter, radius = 2.2) {
    const out = [];
    // Only scan the GRID cells overlapping the snap disc instead of every
    // local node (the lattice can hold ~15k nodes in a large base; this is
    // called for every goal candidate). Nodes are created row-major, so
    // visiting cells in the same order + the same distance sort yields the
    // same list as the full scan.
    if (Array.isArray(g.cellNodes) && Number.isFinite(g.gx0) && Number.isFinite(g.gz0)) {
      const ix0 = Math.max(0, Math.floor((x - radius - g.gx0) / GRID) - 1);
      const ix1 = Math.min(g.cols - 1, Math.ceil((x + radius - g.gx0) / GRID) + 1);
      const iz0 = Math.max(0, Math.floor((z - radius - g.gz0) / GRID) - 1);
      const iz1 = Math.min(g.rows - 1, Math.ceil((z + radius - g.gz0) / GRID) + 1);
      for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
        const list = g.cellNodes[iz * g.cols + ix];
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const ni = list[k], nd = g.nodes[ni];
          if (!filter(nd)) continue;
          const d = Math.hypot(nd.x - x, nd.z - z);
          if (d <= radius) out.push({ ni, d });
        }
      }
      out.sort((a, b) => a.d - b.d);
      return out;
    }
    for (let i = 0; i < g.nodes.length; i++) {
      const nd = g.nodes[i]; if (!filter(nd)) continue;
      const d = Math.hypot(nd.x - x, nd.z - z); if (d <= radius) out.push({ ni: i, d });
    }
    out.sort((a, b) => a.d - b.d);
    return out;
  }

  _goalChoices(goal, ctx) {
    const x = Number(goal.x), z = Number(goal.z);
    const gy = goal.y !== undefined && goal.y !== null && Number.isFinite(Number(goal.y)) ? Number(goal.y) : null;
    const lvlRaw = goal.level !== undefined && goal.level !== null ? Number(goal.level) : null;
    const levelReq = lvlRaw === null ? null : Math.max(0, Math.floor(lvlRaw));
    const where = this._graphAt(ctx, x, z);
    if (!where) {
      if (this._skippedAt(x, z)) return { ok: false, reason: 'structure_too_large' };
      if (levelReq !== null && levelReq > 0) return { ok: false, reason: 'goal_level_missing' };
      return { ok: true, choices: [{ local: false }] };
    }
    const { ent, g, cell } = where;
    const list = g.cellNodes[cell] || null;
    const choices = [], seen = new Set();
    const push = (ni, extra) => {
      if (seen.has(ni)) return; seen.add(ni);
      const nd = g.nodes[ni];
      choices.push({ local: true, graphOffset: ent.offset, localIndex: ni, node: nd, y: nd.y,
        level: Math.max(0, Math.round((nd.y - g.floorBase) / 3)), terrain: !!nd.terrain, ...(extra || {}) });
    };
    if (gy !== null) {
      let exact = [];
      for (const ni of list || []) { const nd = g.nodes[ni]; const dy = Math.abs(nd.y - gy); if (dy <= GOAL_Y_TOL) exact.push({ ni, dy, d: Math.hypot(nd.x - x, nd.z - z) }); }
      exact.sort((a, b) => (a.dy * 2 + a.d) - (b.dy * 2 + b.d));
      for (const e of exact) push(e.ni);
      if (!exact.length) for (const s of this._snapNodes(g, x, z, (nd) => Math.abs(nd.y - gy) <= GOAL_Y_TOL).slice(0, 6)) push(s.ni, { snapDistance: s.d });
      // The client look-ray ground height is a height field of the HIGHEST
      // slab: aiming through a doorway at a ground-floor point inside a roofed
      // hut reports the roof height. If the aimed surface/level cannot be
      // reached, fall back to the other surfaces at that point (other levels
      // in the same column, then the nearest ground-storey surface) rather
      // than declaring the destination unreachable.
      for (const ni of list || []) push(ni, { snapDistance: 0 });
      for (const s of this._snapNodes(g, x, z, (nd) => nd.terrain || Math.abs(nd.y - g.floorBase) <= STOREY_TOL).slice(0, 6)) push(s.ni, { snapDistance: s.d });
      if (!choices.length) {
        if (!this.nav._pointWalkable(x, z)) return { ok: false, reason: 'goal_not_walkable' };
        return { ok: false, reason: 'goal_blocked' };
      }
      return { ok: true, choices };
    }
    const level = levelReq === null ? 0 : levelReq;
    const targetY = g.floorBase + level * 3;
    if (level > 0 && targetY > g.maxStructuralY + 1.0) return { ok: false, reason: 'goal_level_missing' };
    const exact = [];
    for (const ni of list || []) { const nd = g.nodes[ni]; if (nd.terrain) continue; const dy = Math.abs(nd.y - targetY); if (dy <= STOREY_TOL) exact.push({ ni, dy }); }
    exact.sort((a, b) => a.dy - b.dy);
    for (const e of exact) push(e.ni);
    if (!exact.length && level === 0 && list) for (const ni of list) if (g.nodes[ni].terrain) push(ni);
    if (!choices.length) {
      const filt = (nd) => level === 0 ? (nd.terrain || Math.abs(nd.y - targetY) <= STOREY_TOL) : Math.abs(nd.y - targetY) <= STOREY_TOL;
      for (const s of this._snapNodes(g, x, z, filt).slice(0, 8)) push(s.ni, { snapDistance: s.d });
    }
    if (!choices.length) return { ok: false, reason: level > 0 ? 'goal_level_missing' : 'goal_blocked' };
    return { ok: true, choices };
  }

  _resolveStart(start, ctx, overlay) {
    const x = Number(start.x), z = Number(start.z), sy = Number(start.y);
    const where = this._graphAt(ctx, x, z);
    if (!where) {
      if (this._skippedAt(x, z)) return { ok: false, reason: 'structure_too_large' };
      return { ok: true, local: false };
    }
    const { ent, g, ix, iz } = where;
    let best = null, bestScore = Infinity;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx, cz = iz + dz; if (cx < 0 || cz < 0 || cx >= g.cols || cz >= g.rows) continue;
      const list = g.cellNodes[cz * g.cols + cx]; if (!list) continue;
      for (const ni of list) {
        const nd = g.nodes[ni]; if (!Number.isFinite(sy)) continue;
        const dy = Math.abs(nd.y - sy); if (dy > GOAL_Y_TOL) continue;
        const d = Math.hypot(nd.x - x, nd.z - z);
        if (d > 0.45) continue;
        const score = dy * 3 + d;
        if (score < bestScore) { bestScore = score; best = ni; }
      }
    }
    if (best === null) {
      if (!this.nav._pointWalkable(x, z)) return { ok: false, reason: 'start_not_walkable' };
      return { ok: false, reason: 'start_blocked' };
    }
    const nd = g.nodes[best];
    return { ok: true, local: true, graphOffset: ent.offset, localIndex: best, node: nd, y: nd.y, terrain: !!nd.terrain };
  }

  // Can the exact goal point be appended after its cell-centre node? Sample
  // the short straight segment and require a walkable node of the same height
  // at every sample cell.
  _canAppendExact(ctx, node, gx, gz, overlay) {
    const nav = this.nav;
    const dx = gx - node.x, dz = gz - node.z, dist = Math.hypot(dx, dz);
    const n = Math.max(1, Math.ceil(dist / 0.05));
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = node.x + dx * t, z = node.z + dz * t;
      if (overlay && !this._localPointFree(x, z, overlay)) return false;
      const where = this._graphAt(ctx, x, z); if (!where) return false;
      const list = where.g.cellNodes[where.cell]; if (!list) return false;
      let ok = false;
      for (const ni of list) { const nd = where.g.nodes[ni]; if (Math.abs(nd.y - node.y) <= 0.06) { ok = true; break; } }
      if (!ok) return false;
    }
    return true;
  }

  // Nearest overlay-free, same-level local node for a bot that a newly synced
  // scenery circle just covered while standing inside a building.
  nearestFreeLocalPoint(p, options = {}) {
    const overlay = options.overlay || null; if (!overlay || !this.hasLocal) return null;
    const botId = options.botId != null ? String(options.botId) : null;
    const ctx = this._getContext(botId, options.autoDoors !== false);
    const nav = this.nav; const maxR = Math.min(12, Math.max(0.5, Number(options.maxRadius) || 12));
    let best = null, bestD = Infinity;
    for (let li = 0; li < ctx.total; li++) {
      const nd = ctx.nodes[li];
      if (Math.abs(nd.y - p.y) > 0.6) continue;
      const d = Math.hypot(nd.x - p.x, nd.z - p.z); if (d > maxR || d >= bestD) continue;
      if (!this._localPointFree(nd.x, nd.z, overlay)) continue;
      best = nd; bestD = d;
    }
    return best ? { x: best.x, y: best.y, z: best.z, distance: bestD } : null;
  }

  // ---- unified terrain + layered-local A* ---------------------------------
  findPath(start, goal, options = {}) {
    const t0 = Date.now();
    this.stats.queries++;
    const nav = this.nav, overlay = options.overlay || null;
    const fail = (reason, extra = {}) => { this.stats.failed++; return { ok: false, reason, planMs: Date.now() - t0, ...extra }; };
    const s = start && typeof start === 'object' ? start : {};
    const sx = Number(s.x), sy = Number(s.y), sz = Number(s.z);
    const gx = Number(goal && goal.x), gz = Number(goal && goal.z);
    if (![sx, sz, gx, gz].every(Number.isFinite)) return fail('bad_point');
    if (Math.abs(sx) > nav.half || Math.abs(sz) > nav.half || Math.abs(gx) > nav.half || Math.abs(gz) > nav.half) return fail('out_of_bounds');
    const autoDoors = options.autoDoors !== false;
    const botId = options.botId !== undefined && options.botId !== null ? String(options.botId) : null;
    const reservedDoors = options.reservedDoorUids ? new Set(Array.from(options.reservedDoorUids, String)) : null;
    // Optional exact-surface requirement for callers such as chooseApproach:
    // local goal choices on another storey are skipped before A* instead of
    // being reached and rejected by the caller afterwards. A terrain-only
    // choice keeps its old behaviour (it reports no y).
    const requireGoalY = options.requireGoalY !== undefined && options.requireGoalY !== null && Number.isFinite(Number(options.requireGoalY)) ? Number(options.requireGoalY) : null;

    if (!this.hasLocal) {
      // No usable structures: the slice-1 terrain planner answers unchanged.
      const plain = nav.findPath({ x: sx, z: sz }, { x: gx, z: gz }, { ...options, overlay });
      return { ...plain, structureAware: false, structureRevision: this.revision, localNodes: 0, gates: [], ...(plain.ok ? { goal: { x: gx, z: gz } } : {}) };
    }

    const ctx = this._getContext(botId, autoDoors, reservedDoors);
    const allowed = this._allowedFor(ctx, overlay);
    const gch = this._goalChoices(goal, ctx);
    if (!gch.ok) return fail(gch.reason);
    const relevantClusters = new Set();
    { const gw = this._graphAt(ctx, gx, gz); if (gw) relevantClusters.add(gw.g.clusterId); }
    { const sw = this._graphAt(ctx, sx, sz); if (sw) relevantClusters.add(sw.g.clusterId); }

    // ---- start resolution ----
    let startState;
    let sr = this._resolveStart({ x: sx, y: sy, z: sz }, ctx, overlay);
    // Doorway-threshold recovery, built in for every caller (WorkerRunner's
    // chooseApproach used to bypass TerrainWalker's own recovery): a body a few
    // centimetres off the layered graph — typically standing exactly in a
    // door opening after hanging/using a door — has no local start node within
    // 0.45 m and every plan fails start_blocked. Plan from the nearest real
    // same-storey free node within 1.8 m instead; the body still has to walk
    // there through the normal walker (no teleport).
    if (!sr.ok && (sr.reason === 'start_blocked' || sr.reason === 'start_not_walkable')) {
      let best = null, bestD = 1.8;
      for (let li = 0; li < ctx.total; li++) {
        const nd = ctx.nodes[li];
        if (Math.abs(nd.y - sy) > 0.35) continue;
        const d = Math.hypot(nd.x - sx, nd.z - sz);
        if (d >= bestD) continue;
        if (allowed && !allowed[li]) continue;
        if (overlay && !this._localPointFree(nd.x, nd.z, overlay)) continue;
        best = li; bestD = d;
      }
      if (best !== null) {
        const node = ctx.nodes[best];
        startState = nav.count + best;
        sr = { ok: true, local: true, recovered: true, node, terrain: !!node.terrain, graphOffset: 0, localIndex: best };
        this.stats.startRecoveries = (this.stats.startRecoveries || 0) + 1;
      }
    }
    if (!sr.ok) return fail(sr.reason);
    if (!startState) {
      if (sr.local) {
        startState = nav.count + sr.graphOffset + sr.localIndex;
        const sli = startState - nav.count;
        if (allowed && !allowed[sli]) return fail('start_blocked');
      } else {
        if (!nav._pointWalkable(sx, sz)) return fail('start_not_walkable');
        if (overlay && !nav._pointObstacleFree(sx, sz, overlay)) return fail('start_blocked');
        const sn = nav._nearestConnectedNode({ x: sx, z: sz }, 3, overlay);
        if (!sn) return fail('start_not_walkable');
        startState = sn.id;
      }
    }

    const count = nav.count, cols = nav.cols, half = nav.half, step = nav.step;
    const total = ctx.total;
    const maxExpanded = options.maxExpanded ? Number(options.maxExpanded) : 0;
    const comps = this._staticComponents(ctx);
    const compOfTerrain = (tid) => { const c = comps.dense[tid]; if (c >= 0) return comps.terrainRoots[c]; const r = comps.negRoots.get(c); return r !== undefined ? r : -1 - tid; };
    const startComp = startState < count ? compOfTerrain(startState) : comps.local[startState - count];
    let lastFail = null;

    for (let ci = 0; ci < gch.choices.length; ci++) {
      const choice = gch.choices[ci];
      let goalState, goalNode = null, goalY, goalTerrain = true, goalXn, goalZn;
      if (choice.local) {
        goalNode = choice.node; goalY = choice.y; goalTerrain = !!choice.terrain;
        goalState = nav.count + choice.graphOffset + choice.localIndex;
        goalXn = goalNode.x; goalZn = goalNode.z;
        if (allowed && !allowed[goalState - nav.count]) { lastFail = { reason: 'goal_blocked' }; continue; }
      } else {
        if (!nav._pointWalkable(gx, gz)) return fail('goal_not_walkable');
        if (overlay && !nav._pointObstacleFree(gx, gz, overlay)) return fail('goal_blocked');
        const gn = nav._nearestConnectedNode({ x: gx, z: gz }, 3, overlay);
        if (!gn) return fail('goal_not_walkable');
        goalState = gn.id; goalY = nav.heightAt(gx, gz); goalXn = gn.point.x; goalZn = gn.point.z;
      }
      if (requireGoalY !== null && choice.local && !(Number.isFinite(Number(goalY)) && Math.abs(Number(goalY) - requireGoalY) <= 0.06)) {
        lastFail = { reason: 'goal_surface_mismatch' };
        continue;
      }
      // A goal state in a different static component can never be reached from
      // the start (no overlay or door change adds edges); skip the A* entirely.
      // If every choice is disconnected the saved reason is resolved to the
      // same lock/code/unreachable hint the exhausted search used to report.
      const goalComp = goalState < count ? compOfTerrain(goalState) : comps.local[goalState - count];
      if (goalComp !== startComp) { lastFail = { reason: 'disconnected' }; continue; }
      const exactAppend = choice.local && Math.hypot(goalNode.x - gx, goalNode.z - gz) <= 0.3 && this._canAppendExact(ctx, goalNode, gx, gz, overlay);
      const finishGoal = (pts) => {
        const goalOut = choice.local
          ? { x: pts[pts.length - 1].x, z: pts[pts.length - 1].z, y: goalY, level: choice.level, terrain: goalTerrain,
              ...(choice.snapDistance ? { snapped: Math.round(choice.snapDistance * 100) / 100 } : {}), ...(ci > 0 ? { adjusted: true } : {}) }
          : { x: gx, z: gz };
        return goalOut;
      };

      // ---- same-state trivial path ----
      if (startState === goalState) {
        const pts = [{ x: sx, y: sr.local ? sr.node.y : goalY, z: sz, terrain: !sr.local || sr.terrain }];
        if (choice.local) pts.push({ x: exactAppend ? gx : goalNode.x, y: goalNode.y, z: exactAppend ? gz : goalNode.z, terrain: !!goalNode.terrain });
        else pts.push({ x: gx, y: nav.heightAt(gx, gz), z: gz, terrain: true });
        this._finishStats(Date.now() - t0);
        return { ok: true, waypoints: pts, alreadyThere: true, cost: 0, expanded: 0, rawNodes: 1, nodes: pts.length, planMs: Date.now() - t0, gridStep: nav.step,
          obstacleAware: !!overlay, obstacleCircles: overlay ? overlay.count : 0, obstacleRevision: overlay ? overlay.revision : 0,
          structureAware: true, structureRevision: this.revision, localNodes: ctx.total, localWaypoints: totalLocalWaypoints(pts), gates: [],
          goal: finishGoal(pts) };
      }

      // ---- A* over [terrain grid nodes 0..count-1 | local nodes count..] ----
      const q = ++nav.querySeq || (nav.querySeq = 1);
      const lq = ++this._localQuerySeq || (this._localQuerySeq = 1);
      // Reuse the per-query local scratch arrays and heap across findPath calls
      // on this NavWorld (they are keyed by the monotonic lq stamp, so old
      // entries are never read); only the size ever grows.
      let scratch = this._scratch;
      if (!scratch || scratch.total < total) scratch = this._scratch = { total, lg: new Float64Array(total), lstamp: new Uint32Array(total), lclosed: new Uint32Array(total), lfrom: new Int32Array(total) };
      const lg = scratch.lg, lstamp = scratch.lstamp, lclosed = scratch.lclosed, lfrom = scratch.lfrom;
      let heap = this._heap;
      if (!heap) heap = this._heap = new MinHeap();
      heap.ids.length = 0; heap.fs.length = 0;
      const h = (id) => {
        // sqrt(dx^2+dz^2) instead of Math.hypot (same value, much cheaper in
        // the A* inner loop); inline the grid coordinate math as well.
        if (id < count) { const ix = id % cols, iz = (id / cols) | 0; const dx = -half + ix * step - goalXn, dz = -half + iz * step - goalZn; return Math.sqrt(dx * dx + dz * dz); }
        const nd = ctx.nodes[id - count]; const dx = nd.x - goalXn, dz = nd.z - goalZn; return Math.sqrt(dx * dx + dz * dz);
      };
      const relaxT = (nid, ng, from) => {
        if (nav.stamp[nid] !== q || ng + 1e-9 < nav.gScore[nid]) { nav.stamp[nid] = q; nav.gScore[nid] = ng; nav.cameFrom[nid] = from; heap.push(nid, ng + h(nid)); }
      };
      const relaxL = (li, ng, from) => {
        if (lstamp[li] !== lq || ng + 1e-9 < lg[li]) { lstamp[li] = lq; lg[li] = ng; lfrom[li] = from; heap.push(count + li, ng + h(count + li)); }
      };
      if (startState < count) { nav.stamp[startState] = q; nav.gScore[startState] = 0; nav.cameFrom[startState] = -1; }
      else { const li = startState - count; lstamp[li] = lq; lg[li] = 0; lfrom[li] = -1; }
      heap.push(startState, h(startState));

      let found = false, expanded = 0;
      while (heap.size) {
        const cur = heap.pop();
        let gcur;
        if (cur < count) { if (nav.closed[cur] === q) continue; nav.closed[cur] = q; gcur = nav.gScore[cur]; }
        else { const li0 = cur - count; if (lclosed[li0] === lq) continue; lclosed[li0] = lq; gcur = lg[li0]; }
        if (cur === goalState) { found = true; break; }
        expanded++;
        if (maxExpanded && expanded > maxExpanded) break;
        if (cur < count) {
          if (overlay && overlay.blockedNodes[cur]) continue;
          const mask = nav.edges[cur], ch = nav.heights[cur];
          for (let d = 0; d < 8; d++) {
            if (!(mask & (1 << d))) continue;
            const dir = DIRS[d];
            const nid = cur + dir.dz * cols + dir.dx;
            if (nav.closed[nid] === q) continue;
            if (overlay && (overlay.blockedNodes[nid] || (overlay.blockedEdges[cur] & (1 << d)))) continue;
            const dist = dir.dist * step, slope = Math.abs(nav.heights[nid] - ch) / dist;
            relaxT(nid, gcur + dist * (1 + nav.turnPenalty * slope * slope), cur);
          }
          const conn = ctx.terrainConnectors.get(cur);
          if (conn) {
            const cx = nav._x(cur % cols), cz = nav._z((cur / cols) | 0);
            for (const e of conn) {
              if (lclosed[e.li] === lq) continue;
              if (allowed && !allowed[e.li]) continue;
            if (overlay) { const nd = ctx.nodes[e.li]; if (!this._localSegmentFree({ x: cx, z: cz }, { x: nd.x, z: nd.z }, overlay)) continue; }
              relaxL(e.li, gcur + e.cost, cur);
            }
          }
        } else {
          const li = cur - count, nd = ctx.nodes[li], adj = ctx.adj[li];
          for (let k = 0; k < adj.length; k++) {
            const e = adj[k], lj = e.to;
            if (lclosed[lj] === lq) continue;
            if (allowed && !allowed[lj]) continue;
            if (overlay) { const nb = ctx.nodes[lj]; if (!this._localPointFree((nd.x + nb.x) / 2, (nd.z + nb.z) / 2, overlay)) continue; }
            relaxL(lj, gcur + e.cost, cur);
          }
          const tid = ctx.terrainOfLocal[li];
          if (tid >= 0 && nav.closed[tid] !== q && !(overlay && overlay.blockedNodes[tid])) {
            const tx = nav._x(tid % cols), tz = nav._z((tid / cols) | 0);
            if (!overlay || this._localSegmentFree({ x: nd.x, z: nd.z }, { x: tx, z: tz }, overlay)) relaxT(tid, gcur + ctx.terrainCostOfLocal[li], cur);
          }
        }
      }
      if (!found) {
        const hint = this._doorFailureHint(relevantClusters, botId, reservedDoors);
        const extra = { expanded };
        lastFail = hint ? { ...hint, ...extra } : { reason: 'unreachable', ...extra };
        if (lastFail.reason === 'door_locked' || lastFail.reason === 'door_needs_code') break;
        continue;
      }

      // ---- reconstruct the heterogeneous state path ----
      const states = [];
      let cur = goalState;
      for (let guard = 0; guard < count + total + 8; guard++) {
        states.push(cur);
        if (cur === startState) break;
        const prev = cur < count ? nav.cameFrom[cur] : lfrom[cur - count];
        if (!(prev >= 0)) { states.length = 0; break; }
        cur = prev;
      }
      states.reverse();
      if (!states.length || states[0] !== startState) { lastFail = { reason: 'unreachable', expanded }; continue; }

      const raw = [];
      for (const st of states) {
        if (st < count) raw.push({ x: nav._x(st % cols), y: nav.heights[st], z: nav._z((st / cols) | 0), terrain: true });
        else { const nd = ctx.nodes[st - count]; raw.push({ x: nd.x, y: nd.y, z: nd.z, terrain: !!nd.terrain }); }
      }

      // ---- add exact endpoints, dedupe, detect door gates, compress ----
      const pts = [];
      const addPt = (p) => {
        const last = pts[pts.length - 1];
        if (last && Math.hypot(last.x - p.x, last.z - p.z) < 1e-6 && Math.abs(last.y - p.y) < 1e-6) return last;
        pts.push(p); return p;
      };
      addPt({ x: sx, y: sr.local ? sr.node.y : nav.heightAt(sx, sz), z: sz, terrain: sr.local ? !!sr.node.terrain : true, exact: true });
      for (const p of raw) addPt({ x: p.x, y: p.y, z: p.z, terrain: p.terrain });
      if (choice.local) {
        if (exactAppend) addPt({ x: gx, y: goalNode.y, z: gz, terrain: !!goalNode.terrain, exact: true });
      } else {
        addPt({ x: gx, y: nav.heightAt(gx, gz), z: gz, terrain: true, exact: true });
        goalY = nav.heightAt(gx, gz);
      }

      // Door gates: closed doors that were treated as operable for this search.
      // A gate is a sign change of the door-plane side along the raw polyline,
      // with the crossing inside the 1.5 m doorway and at the door's own level.
      const gates = [];
      const gateInserts = [];
      if (autoDoors) {
        for (const d of this.doors) {
          if ((d.open && !(reservedDoors && reservedDoors.has(d.uid))) || !doorOperableBy(d, botId)) continue;
          const sn = Math.sin(d.yaw), cs = Math.cos(d.yaw);
          const side = (p) => (p.x - d.x) * sn + (p.z - d.z) * cs;
          let crossIdx = -1, crossLat = 0, crossT = 0;
          for (let k = 1; k < pts.length; k++) {
            const s0 = side(pts[k - 1]), s1 = side(pts[k]);
            if (Math.abs(s0) < 1e-9 || (s0 < 0) === (s1 < 0)) continue;
            const t = s0 / (s0 - s1);
            const cx = pts[k - 1].x + (pts[k].x - pts[k - 1].x) * t, cz = pts[k - 1].z + (pts[k].z - pts[k - 1].z) * t;
            const lat = (cx - d.x) * cs - (cz - d.z) * sn;
            const yy = pts[k - 1].y + (pts[k].y - pts[k - 1].y) * t;
            if (Math.abs(lat) > DOOR_W / 2 + 0.05) continue;
            if (Math.abs(yy - d.base) > 0.6) continue;
            crossIdx = k; crossLat = lat; crossT = t; break;
          }
          if (crossIdx < 0) continue;
          const farSign = side(pts[crossIdx]) >= 0 ? 1 : -1;
          let clearIdx = -1;
          for (let j = crossIdx; j < pts.length; j++) { if (side(pts[j]) * farSign >= CLOSE_MARGIN) { clearIdx = j; break; } }
          let clearRef;
          if (clearIdx >= 0) clearRef = pts[clearIdx];
          else if (Math.hypot(pts[pts.length - 1].x - d.x, pts[pts.length - 1].y - d.y, pts[pts.length - 1].z - d.z) <= 3.0) {
            // The goal itself is still within door reach: keep the original
            // behaviour and close the door on arrival (it is reported closed
            // there by the walker's own arrival cleanup).
            clearRef = pts[pts.length - 1];
          } else {
            // The path can leave the doorway and immediately turn parallel to
            // the door plane (for example walking out of a hut then along its
            // wall). No sampled waypoint then reaches CLOSE_MARGIN on the far
            // side of the infinite plane, but the bot has still clearly passed
            // through the doorway: insert a clear waypoint CLOSE_MARGIN along
            // the actual path from the crossing point so the walker closes
            // the door it opened instead of leaving it open until the goal.
            const a = pts[crossIdx - 1], b = pts[crossIdx];
            const startX = a.x + (b.x - a.x) * crossT, startZ = a.z + (b.z - a.z) * crossT, startY = a.y + (b.y - a.y) * crossT;
            let need = CLOSE_MARGIN, px = startX, py = startY, pz = startZ;
            let afterRef = null, made = null;
            for (let j = crossIdx; j < pts.length; j++) {
              const p = pts[j], dx = p.x - px, dz = p.z - pz, dy = p.y - py, len = Math.hypot(dx, dz);
              if (len >= need - 1e-9) {
                const f = len > 1e-9 ? need / len : 0;
                made = { x: px + dx * f, y: py + dy * f, z: pz + dz * f, terrain: false, keep: true };
                afterRef = j === crossIdx ? a : pts[j - 1];
                break;
              }
              need -= len; px = p.x; py = p.y; pz = p.z;
            }
            if (made) { clearRef = made; gateInserts.push({ afterRef, point: made }); }
            else clearRef = pts[pts.length - 1];
          }
          const nearRef = pts[crossIdx - 1];
          nearRef.keep = true; clearRef.keep = true;
          gates.push({ uid: d.uid, x: d.x, z: d.z, base: d.base, yaw: d.yaw, nearRef, clearRef, nearIndex: crossIdx - 1, clearIndex: clearIdx,
            crossingLat: Math.round(crossLat * 100) / 100 });
        }
      }
      // Apply synthetic clear-waypoint insertions after every gate has been
      // detected on the original polyline (inserting during detection would
      // shift the indices of later doors).
      for (const ins of gateInserts) {
        const at = pts.indexOf(ins.afterRef);
        if (at >= 0) pts.splice(at + 1, 0, ins.point);
      }

      // Collapse collinear runs (terrain runs only need endpoints because the
      // walker re-samples terrain heights; floor runs only when y is linear).
      const removable = (a, b, c) => {
        if (b.keep) return false;
        const abx = b.x - a.x, abz = b.z - a.z, bcx = c.x - b.x, bcz = c.z - b.z;
        const ab = Math.hypot(abx, abz), bc = Math.hypot(bcx, bcz);
      // A zero-horizontal step (same-cell vertical link) is a real step of
      // up to STEP_UP: keep it unless it is also the same height.
      if (ab < 1e-9 || bc < 1e-9) return Math.abs(a.y - b.y) < 1e-6 && Math.abs(c.y - b.y) < 1e-6;
        if (abx * bcx + abz * bcz <= 0) return false;
        const perp = Math.abs(abx * bcz - abz * bcx) / Math.max(ab, bc);
        if (perp > 0.012) return false;
        if (a.terrain && b.terrain && c.terrain) return true;
        const f = ab / (ab + bc);
        return Math.abs(b.y - (a.y + (c.y - a.y) * f)) <= 0.03;
      };
      let changed = true;
      while (changed) {
        changed = false;
        for (let i = 1; i < pts.length - 1; i++) { if (removable(pts[i - 1], pts[i], pts[i + 1])) { pts.splice(i, 1); changed = true; break; } }
      }
      // final gate indices after compression
      for (const g of gates) { g.nearIndex = pts.indexOf(g.nearRef); g.clearIndex = pts.indexOf(g.clearRef); delete g.nearRef; delete g.clearRef; g.stage = 'pending'; }
      gates.sort((a, b) => a.nearIndex - b.nearIndex);

      const waypoints = pts.map((p) => { const o = { x: p.x, y: p.y, z: p.z }; if (p.terrain) o.terrain = true; return o; });
      let cost = 0;
      for (let k = 1; k < waypoints.length; k++) cost += Math.hypot(waypoints[k].x - waypoints[k - 1].x, waypoints[k].y - waypoints[k - 1].y, waypoints[k].z - waypoints[k - 1].z);
      const localWp = pts.filter((p) => !p.terrain).length;
      const ms = Date.now() - t0; this._finishStats(ms);
      return { ok: true, waypoints, cost, expanded, rawNodes: pts.length, nodes: waypoints.length, planMs: ms, gridStep: nav.step,
        obstacleAware: !!overlay, obstacleCircles: overlay ? overlay.count : 0, obstacleRevision: overlay ? overlay.revision : 0,
        structureAware: true, structureRevision: this.revision, localNodes: ctx.total, localWaypoints: localWp,
        gates, goal: finishGoal(pts), startKind: sr.local ? 'structure' : 'terrain', goalKind: choice.local ? (goalTerrain ? 'structure-terrain' : 'structure') : 'terrain' };
    }
    if (lastFail && lastFail.reason === 'disconnected') {
      const hint = this._doorFailureHint(relevantClusters, botId, reservedDoors);
      lastFail = hint ? { ...hint, expanded: 0 } : { reason: 'unreachable', expanded: 0 };
    }
    if (lastFail) return fail(lastFail.reason, { expanded: lastFail.expanded, ...(lastFail.doorUid ? { doorUid: lastFail.doorUid } : {}) });
    return fail('goal_blocked');
  }

  _finishStats(ms) { this.stats.totalPlanMs = (this.stats.totalPlanMs || 0) + ms; if (!this.stats.maxPlanMs || ms > this.stats.maxPlanMs) this.stats.maxPlanMs = ms; }
}

function distinctHeights(list, nodes) {
  const hs = [];
  for (const ni of list) { const y = nodes[ni].y; if (!hs.some((v) => Math.abs(v - y) <= LEVEL_EPS)) hs.push(y); }
  hs.sort((a, b) => a - b);
  return hs;
}
function groupByHeight(list, nodes) {
  const groups = [];
  for (const ni of list) {
    const y = nodes[ni].y; let g = groups.find((gg) => Math.abs(gg.y - y) <= LEVEL_EPS);
    if (!g) { g = { y, list: [] }; groups.push(g); }
    g.list.push(ni);
  }
  groups.sort((a, b) => a.y - b.y);
  return groups.map((g) => g.list);
}
function totalLocalWaypoints(pts) { let n = 0; for (const p of pts) if (!p.terrain) n++; return n; }

// ---- local graph builder ---------------------------------------------------
function stairHeightAt(surface, x, z) {
  const lam = surface.land;
  if (lam) { const cs = Math.cos(lam.yaw), sn = Math.sin(lam.yaw); if (inRotRect(x, z, lam.x, lam.z, cs, sn, lam.hx, lam.hz, lam.ox, lam.oz)) return lam.top; }
  const T = surface.treads;
  if (!T.length) return null;
  if (T.length === 1) return T[0].top;
  // Continuous ramp following the tread-centre polyline. The treads array is
  // in climb order (top ascending), so projecting onto the nearest centreline
  // segment and interpolating its two real tread tops gives the true ~45 deg
  // flight slope instead of a stair-stepped quantisation (which produced
  // slopes up to 2.5x and made bots look like they were flying up stairs).
  let bestT = 0, bestSeg = 0, bestD = Infinity;
  for (let i = 0; i < T.length - 1; i++) {
    const a = T[i], b = T[i + 1];
    const vx = b.x - a.x, vz = b.z - a.z, vv = vx * vx + vz * vz;
    let t = vv > 1e-12 ? ((x - a.x) * vx + (z - a.z) * vz) / vv : 0;
    t = t < 0 ? 0 : (t > 1 ? 1 : t);
    const dx = a.x + vx * t - x, dz = a.z + vz * t - z, d2 = dx * dx + dz * dz;
    if (d2 < bestD) { bestD = d2; bestSeg = i; bestT = t; }
  }
  const a = T[bestSeg], b = T[bestSeg + 1];
  return a.top + (b.top - a.top) * bestT;
}
function surfaceHeightAt(surface, x, z) {
  if (surface.kind === 'stair') {
    let inside = false;
    for (const pts of surface.polys) if (pointInPoly(x, z, pts)) { inside = true; break; }
    if (!inside) return null;
    return stairHeightAt(surface, x, z);
  }
  return pointInPoly(x, z, surface.pts) ? surface.y : null;
}

function buildLocalGraph(world, cluster, passableSet, reservedDoors = null) {
  const t0 = Date.now();
  const nav = world.nav, heightAt = world.heightAt;
  const { gx0, gz0, cols, rows } = cluster;
  const N = cols * rows;
  // blockers = solids + closed door panels, with a per-cell bucket index of
  // inflated bounding boxes so each cell only tests nearby blockers.
  const blockers = cluster.solids.slice();
  // A closed door that the path is allowed to operate is NOT free walking
  // space. Keep its panel in the body-clearance blockers so ordinary local
  // nodes cannot graze it (a path that merely runs parallel to a closed door
  // has no gate and would collide with the real panel). Explicit crossing
  // edges are added below instead; those are the only paths that may approach
  // the panel closely, and the walker opens the gated door before using them.
  const operableClosedDoors = [];
  for (const d of cluster.doors) {
    if (!passableSet.has(d.uid)) { const s = doorSolid(d); if (s) blockers.push(s); }
    else if (!d.open || (reservedDoors && reservedDoors.has(d.uid))) {
      // An open door leased to another bot is physically open, but this bot
      // cannot use it until the holder releases it. Treat it like a closed
      // gated door for graph clearance: never let a waiter stand in the panel's
      // clearance while the holder opens/re-closes it.
      const s = doorSolid(d);
      if (s) { blockers.push(s); operableClosedDoors.push({ door: d, solid: s }); }
    }
  }
  const buckets = new Array(N);
  for (let bi = 0; bi < blockers.length; bi++) {
    const b = blockers[bi]; const bb = blockerBBox(b);
    const ix0 = Math.max(0, Math.floor((bb.minX - CLEAR - gx0) / GRID)), ix1 = Math.min(cols - 1, Math.floor((bb.maxX + CLEAR - gx0) / GRID));
    const iz0 = Math.max(0, Math.floor((bb.minZ - CLEAR - gz0) / GRID)), iz1 = Math.min(rows - 1, Math.floor((bb.maxZ + CLEAR - gz0) / GRID));
    for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
      const ci = iz * cols + ix; let arr = buckets[ci]; if (!arr) { arr = []; buckets[ci] = arr; } arr.push(bi);
    }
  }
  const cellNodes = new Array(N); // arrays of local node indices
  const nodes = [];
  // Spatial bucket of surfaces per GRID cell: a large base has hundreds of
  // floor/foundation/stair surfaces, and testing every surface at every one
  // of the ~15k lattice cells made each graph rebuild quadratic in base size.
  // Each surface is inserted only into the cells its (padded) bounding box
  // touches; the per-cell test still runs the exact same surfaceHeightAt.
  const surfBuckets = new Array(N);
  {
    const bucket = (s, minX, maxX, minZ, maxZ) => {
      const ix0 = Math.max(0, Math.floor((minX - gx0) / GRID) - 1), ix1 = Math.min(cols - 1, Math.ceil((maxX - gx0) / GRID) + 1);
      const iz0 = Math.max(0, Math.floor((minZ - gz0) / GRID) - 1), iz1 = Math.min(rows - 1, Math.ceil((maxZ - gz0) / GRID) + 1);
      for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
        const ci = iz * cols + ix; let arr = surfBuckets[ci]; if (!arr) { arr = []; surfBuckets[ci] = arr; } arr.push(s);
      }
    };
    for (const s of cluster.surfaces) {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      const grow = (x0, x1, z0, z1) => { if (x0 < minX) minX = x0; if (x1 > maxX) maxX = x1; if (z0 < minZ) minZ = z0; if (z1 > maxZ) maxZ = z1; };
      if (s.kind === 'stair') {
        for (const poly of s.polys || []) { for (const q of poly) { grow(q[0], q[0], q[1], q[1]); } }
        const lam = s.land;
        if (lam) {
          const cs = Math.abs(Math.cos(lam.yaw || 0)), sn = Math.abs(Math.sin(lam.yaw || 0));
          const hx = lam.hx + Math.abs(lam.ox || 0), hz = lam.hz + Math.abs(lam.oz || 0);
          const ex = hx * cs + hz * sn, ez = hx * sn + hz * cs;
          grow(lam.x - ex, lam.x + ex, lam.z - ez, lam.z + ez);
        }
        const hl = ST_W / 2, hd = Math.max(0.05, s.treadDepth || ST_TREAD_DEFAULT) / 2;
        for (const tr of s.treads || []) {
          const cs = Math.abs(Math.cos(tr.yaw || 0)), sn = Math.abs(Math.sin(tr.yaw || 0));
          const ex = hl * cs + hd * sn, ez = hl * sn + hd * cs;
          grow(tr.x - ex, tr.x + ex, tr.z - ez, tr.z + ez);
        }
      } else if (Array.isArray(s.pts)) {
        for (const q of s.pts) grow(q[0], q[0], q[1], q[1]);
      }
      if (![minX, maxX, minZ, maxZ].every(Number.isFinite)) continue;
      bucket(s, minX - 0.02, maxX + 0.02, minZ - 0.02, maxZ + 0.02);
    }
  }
  // Terrain height / walkability at local-lattice cell centres is static per
  // navigator and the lattice is globally aligned (gx0/gz0 are multiples of
  // GRID), so cache the terrain sampler results across graph rebuilds of the
  // same or shifting clusters instead of re-sampling all 5 height probes per
  // cell for every new world.
  const terrainCache = nav._localTerrainCache || (nav._localTerrainCache = new Map());
  for (let iz = 0; iz < rows; iz++) for (let ix = 0; ix < cols; ix++) {
    const ci = iz * cols + ix, x = gx0 + (ix + 0.5) * GRID, z = gz0 + (iz + 0.5) * GRID;
    const tkey = Math.round(x / GRID) * 100000 + Math.round(z / GRID);
    let sample = terrainCache.get(tkey);
    if (sample === undefined) {
      if (terrainCache.size > 250000) terrainCache.clear();
      sample = { h: heightAt(x, z), ok: nav._pointWalkable(x, z) };
      terrainCache.set(tkey, sample);
    }
    const h = sample.h;
    const terrainOk = sample.ok;
    const cands = [];
    if (terrainOk) cands.push({ y: h, terrain: true });
    const surfList = surfBuckets[ci];
    if (surfList) for (let si = 0; si < surfList.length; si++) {
      const s = surfList[si];
      const y = surfaceHeightAt(s, x, z);
      if (y === null || !Number.isFinite(y)) continue;
      if (y < h - 0.05) continue; // buried under the terrain
      cands.push({ y, terrain: false });
    }
    if (!cands.length) continue;
    // Standing on the ground inside a foundation snaps to the surface above
    // (client playerGroundAt takes the highest region within one step): the
    // buried terrain column is not a separate walkable level.
    let groundSnap = false;
    for (const c of cands) if (!c.terrain && c.y > h && c.y <= h + STEP_UP + 1e-6) { groundSnap = true; break; }
    const reach = buckets[ci];
    const kept = [];
    for (const c of cands) {
      if (c.terrain && groundSnap) continue;
      let ok = true;
      if (reach) for (const bi of reach) {
        const b = blockers[bi];
        if (!b.alwaysBlock && b.y1 <= c.y + STEP_UP + 1e-6) continue; // step, not a wall
        if (b.y0 >= c.y + BODY_H - 1e-6) continue; // overhead (ceiling/header)
        if (b.y1 <= c.y + 0.02) continue; // fully below this surface
        if (blockerDist(b, x, z) < CLEAR - 1e-9) { ok = false; break; }
      }
      if (!ok) continue;
      // merge surfaces of the same height at this cell (floor + wall cap, ...)
      let merged = false;
      for (const k of kept) if (Math.abs(k.y - c.y) <= 0.03) { if (!c.terrain) k.terrain = false; merged = true; break; }
      if (!merged) kept.push({ y: c.y, terrain: c.terrain });
    }
    if (!kept.length) continue;
    kept.sort((a, b) => a.y - b.y);
    const list = [];
    for (const c of kept) { list.push(nodes.length); nodes.push({ x, y: c.y, z, terrain: c.terrain, ix, iz, cell: ci }); }
    cellNodes[ci] = list;
  }

  // adjacency: 8 neighbours + same-cell vertical links (ramp/tread overlap)
  const adj = new Array(nodes.length);
  for (let i = 0; i < nodes.length; i++) adj[i] = [];
  const cellLookup = (ix, iz) => (ix < 0 || iz < 0 || ix >= cols || iz >= rows) ? null : cellNodes[iz * cols + ix] || null;
  const link = (i, j, cost) => { adj[i].push({ to: j, cost }); };
  const hasCommonLevel = (list, ya, yb) => {
    if (!list) return false;
    for (const ni of list) { const y = nodes[ni].y; if (Math.abs(y - ya) <= STEP_UP + 1e-6 && Math.abs(y - yb) <= STEP_UP + 1e-6) return true; }
    return false;
  };
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i], list = cellNodes[a.cell];
    for (let k = 0; k < list.length; k++) { const j = list[k]; if (j === i) continue; const b = nodes[j]; const dy = Math.abs(a.y - b.y); if (dy > 1e-6 && dy <= STEP_UP + 1e-6) link(i, j, dy); }
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const nl = cellLookup(a.ix + dx, a.iz + dz); if (!nl) continue;
      const diag = dx !== 0 && dz !== 0;
      for (const j of nl) {
        const b = nodes[j]; const dy = Math.abs(a.y - b.y);
        if (dy > STEP_UP + 1e-6) continue;
        if (diag) {
          if (!hasCommonLevel(cellLookup(a.ix + dx, a.iz), a.y, b.y)) continue;
          if (!hasCommonLevel(cellLookup(a.ix, a.iz + dz), a.y, b.y)) continue;
        }
        link(i, j, Math.hypot(dx * GRID, dy, dz * GRID));
      }
    }
  }

  // Closed operable doors: connect the nearest clear nodes on opposite sides
  // through the real doorway. The panel remains a clearance blocker for all
  // other nodes/edges, so A* has to use (and therefore gate/open) the door to
  // cross it and can never graze a closed panel on an unrelated path.
  for (const { door: d, solid } of operableClosedDoors) {
    const sn = Math.sin(d.yaw), cs = Math.cos(d.yaw);
    const sides = [[], []];
    for (let i = 0; i < nodes.length; i++) {
      const nd = nodes[i];
      if (Math.abs(nd.y - d.base) > STEP_UP + 1e-6) continue;
      const dx = nd.x - d.x, dz = nd.z - d.z;
      const side = dx * sn + dz * cs, lat = dx * cs - dz * sn;
      if (Math.abs(side) < 1e-6 || Math.abs(side) > 1.2) continue;
      if (Math.abs(lat) > DOOR_W / 2 - BOT_RADIUS) continue;
      sides[side > 0 ? 0 : 1].push({ i, x: nd.x, y: nd.y, z: nd.z, side, lat });
    }
    const clearCrossing = (a, b) => {
      const dx = b.x - a.x, dz = b.z - a.z, dy = b.y - a.y, len = Math.hypot(dx, dz);
      if (len < 1e-9 || len > 1.4) return false;
      const n = Math.max(1, Math.ceil(len / 0.05));
      for (let k = 0; k <= n; k++) {
        const t = k / n, x = a.x + dx * t, z = a.z + dz * t, y = a.y + dy * t;
        // Use the per-cell blocker buckets instead of testing every blocker in
        // the cluster: the doorway nodepairs x clearance samples loop was
        // dominating local graph builds for bases with several doors.
        const ix = Math.floor((x - gx0) / GRID), iz = Math.floor((z - gz0) / GRID);
        const reach = (ix < 0 || iz < 0 || ix >= cols || iz >= rows) ? null : buckets[iz * cols + ix];
        if (!reach) continue;
        for (let bi = 0; bi < reach.length; bi++) {
          const bl = blockers[reach[bi]];
          if (bl === solid) continue;
          if (!bl.alwaysBlock && bl.y1 <= y + STEP_UP + 1e-6) continue;
          if (bl.y0 >= y + BODY_H - 1e-6) continue;
          if (bl.y1 <= y + 0.02) continue;
          if (blockerDist(bl, x, z) < CLEAR - 1e-9) return false;
        }
      }
      return true;
    };
    for (const a of sides[0]) for (const b of sides[1]) {
      if (Math.abs(a.y - b.y) > STEP_UP + 1e-6) continue;
      if (adj[a.i].some((e) => e.to === b.i)) continue;
      if (!clearCrossing(a, b)) continue;
      const cost = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      link(a.i, b.i, cost); link(b.i, a.i, cost);
    }
  }

  // Seam bridges: a rotated/offset building can have two real same-level
  // surfaces separated by a thin lattice seam with no polygon centre in it —
  // e.g. the top tread of an l_stairs and its upper-floor exit tile 0.2–0.4 m
  // apart (tower seeds tower1 / t2), where the strict neighbour/corner rules
  // leave no link. Allow a bridge between nodes at most 2 cells apart
  // (horizontal <= 0.45 m, |dy| <= STEP_UP) when the straight span is clear
  // of every blocker by most of the clearance: this is never a cut around a
  // wall/furniture corner, only a small gap in the surface coverage.
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
      if (!dx && !dz) continue;
      const nl = cellLookup(a.ix + dx, a.iz + dz); if (!nl) continue;
      for (const j of nl) {
        const b = nodes[j]; const dy = Math.abs(a.y - b.y);
        if (dy > 0.08) continue; // seam gaps are within one surface level
        const hdx = b.x - a.x, hdz = b.z - a.z, h2 = hdx * hdx + hdz * hdz;
        if (h2 > 0.46 * 0.46) continue;
        if (adj[i].some((e) => e.to === j)) continue; // normal neighbour edge already linked
        // If an intermediate cell already carries a level that links both
        // endpoints (the normal two-step route), this is not a coverage seam.
        // Only genuine gaps go on to the (blocker-costly) clearance sampling.
        let linkedByMiddle = false;
        for (let mz = Math.max(a.iz - 1, b.iz - 1); mz <= Math.min(a.iz + 1, b.iz + 1) && !linkedByMiddle; mz++) {
          for (let mx = Math.max(a.ix - 1, b.ix - 1); mx <= Math.min(a.ix + 1, b.ix + 1); mx++) {
            if ((mx === a.ix && mz === a.iz) || (mx === b.ix && mz === b.iz)) continue;
            if (Math.abs(mx - a.ix) > 1 || Math.abs(mz - a.iz) > 1 || Math.abs(mx - b.ix) > 1 || Math.abs(mz - b.iz) > 1) continue;
            const ml = cellLookup(mx, mz); if (!ml) continue;
            for (const mi of ml) { const my = nodes[mi].y; if (Math.abs(my - a.y) <= STEP_UP + 1e-6 && Math.abs(my - b.y) <= STEP_UP + 1e-6) { linkedByMiddle = true; break; } }
            if (linkedByMiddle) break;
          }
        }
        if (linkedByMiddle) continue;
        let clear = true;
        for (const t of [0.15, 0.3, 0.45, 0.5, 0.55, 0.7, 0.85]) {
          const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t, y = a.y + (b.y - a.y) * t;
          // Per-cell blocker buckets: the seam candidate loop sees many pairs
          // on opposite sides of walls/blockers at the same level; testing
          // every blocker at 7 samples each made graph builds expensive.
          const ix = Math.floor((x - gx0) / GRID), iz = Math.floor((z - gz0) / GRID);
          const reach = (ix < 0 || iz < 0 || ix >= cols || iz >= rows) ? null : buckets[iz * cols + ix];
          if (!reach) continue;
          for (let bi = 0; bi < reach.length; bi++) {
            const bl = blockers[reach[bi]];
            if (!bl.alwaysBlock && bl.y1 <= y + STEP_UP + 1e-6) continue;
            if (bl.y0 >= y + BODY_H - 1e-6) continue;
            if (bl.y1 <= y + 0.02) continue;
            if (blockerDist(bl, x, z) < CLEAR * 0.9) { clear = false; break; }
          }
          if (!clear) break;
        }
        if (!clear) continue;
        link(i, j, Math.sqrt(h2 + dy * dy));
      }
    }
  }

  // terrain connectors: local terrain nodes <-> the global 8 m terrain grid
  const connectorTerrain = new Int32Array(nodes.length).fill(-1);
  const connectorCost = new Float64Array(nodes.length);
  const terrainLinks = new Map();
  const half = nav.half, step = nav.step, colsT = nav.cols;
  // A connector is a straight walk from a local terrain node to the nearest
  // terrain-grid node. Terrain sampling alone is not enough: the straight span
  // can cross the structure itself (wall / raised slab), which previously let
  // a far route cut through a hut corner. Check every sample against real
  // structure blockers at the terrain height there.
  const connectorClear = (ax, az, bx, bz) => {
    const idx = world._solidIndex(), shapes = idx.shapes, buckets = idx.buckets, cell = idx.cell;
    const d = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(d / 0.2));
    for (let k = 0; k <= n; k++) {
      const t = k / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t, h = heightAt(x, z);
      const arr = buckets.get(Math.floor(x / cell) * 100000 + Math.floor(z / cell));
      if (!arr) continue;
      for (let si = 0; si < arr.length; si++) {
        const b = shapes[arr[si]];
        if (!b.alwaysBlock && b.y1 <= h + STEP_UP + 1e-6) continue;
        if (b.y0 >= h + BODY_H - 1e-6) continue;
        if (b.y1 <= h + 0.02) continue;
        if (blockerDist(b, x, z) < CLEAR - 1e-9) return false;
      }
    }
    return true;
  };
  for (let i = 0; i < nodes.length; i++) {
    const nd = nodes[i]; if (!nd.terrain) continue;
    const fx = (nd.x + half) / step, fz = (nd.z + half) / step;
    const cand = [];
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const ix = Math.round(fx) + dx, iz = Math.round(fz) + dz;
      if (ix < 0 || iz < 0 || ix >= colsT || iz >= colsT) continue;
      const id = iz * colsT + ix; if (!nav.walkable[id]) continue;
      cand.push({ id, d: Math.hypot(nav._x(ix) - nd.x, nav._z(iz) - nd.z) });
    }
    cand.sort((a, b) => a.d - b.d);
    let linked = 0;
    for (const c of cand) {
      const ix = c.id % colsT, iz = (c.id / colsT) | 0;
      const gp = { x: nav._x(ix), z: nav._z(iz) };
      if (!nav.segmentWalkable({ x: nd.x, z: nd.z }, gp)) continue;
      if (!connectorClear(nd.x, nd.z, gp.x, gp.z)) continue;
      const cost = Math.hypot(c.d, nav.heights[c.id] - nd.y);
      if (linked === 0) { connectorTerrain[i] = c.id; connectorCost[i] = cost; }
      let arr = terrainLinks.get(c.id); if (!arr) { arr = []; terrainLinks.set(c.id, arr); }
      arr.push({ to: i, cost });
      linked++; if (linked >= 2) break;
    }
  }
  let floorBase = Infinity, maxStructuralY = -Infinity;
  for (const nd of nodes) { if (nd.terrain) continue; if (nd.y < floorBase) floorBase = nd.y; if (nd.y > maxStructuralY) maxStructuralY = nd.y; }
  if (!Number.isFinite(floorBase)) { floorBase = 0; maxStructuralY = 0; }
  return { clusterId: cluster.id, gx0, gz0, cols, rows, nodes, cellNodes, adj, connectorTerrain, connectorCost, terrainLinks, floorBase, maxStructuralY, buildMs: Date.now() - t0 };
}

// ---- change signatures (cheap, called on walker ticks) ---------------------
// Geometry of a placed build/piece is immutable after add; adds/removes change
// the uid lists and require a fresh NavWorld. Door open/lock state only
// changes passability: it is kept in a separate signature and applied in place
// by NavWorld.syncDoors(). Rebuilding the whole layered world + obstacle
// clusters + derived caches for every door open/close was causing repeated
// multi-hundred-ms replan storms/stutter across every walking bot.
function navWorldGeometrySignature(room) {
  const w = room && room.world; if (!w) return '';
  const parts = [];
  for (const rec of w.builds.values()) parts.push(rec.uid, rec.type);
  parts.push('#');
  for (const rec of w.deployables.values()) parts.push(rec.uid, rec.type);
  return parts.join('|');
}
function navWorldDoorSignature(room) {
  const w = room && room.world; if (!w) return '';
  const parts = [];
  for (const rec of w.deployables.values()) {
    if (!isDoorType(rec.type)) continue;
    const d = rec.data || {}, l = d.lock;
    parts.push(rec.uid, d.open ? 'O' : 'C');
    if (l) parts.push(l.locked ? 'L' : 'U', Array.isArray(l.authorized) ? l.authorized.join(',') : ''); else parts.push('N');
  }
  return parts.join('|');
}
function navWorldSignature(room) {
  const geo = navWorldGeometrySignature(room);
  return geo ? geo + '##' + navWorldDoorSignature(room) : '';
}

module.exports = { NavWorld, navWorldSignature, navWorldGeometrySignature, navWorldDoorSignature, doorOperableBy, buildPieceGeometry, surfaceHeightAt, pointInPoly, blockerDist,
  _constants: { GRID, CLEAR, BOT_RADIUS, MARGIN, STEP_UP, BODY_H, MAX_CELLS, JOIN, CLOSE_MARGIN, DOOR_W, DOOR_PANEL_W } };
