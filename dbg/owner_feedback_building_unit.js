'use strict';
// Owner-feedback round building probe (items 6 + 7):
//   6  Half Wall (`half_wall`) — new wall-family structural piece for all four
//      tiers: 1x wall cost, 1.5 m tall, own high-detail builders per tier + far
//      LOD primitive, radial 11th wedge, edge/top placement & stacking, blocking
//      colliders and walkable cap, stability maps, authoritative human build /
//      hammer upgrade / save, ActionRuntime + WorkerRunner bot builds (including
//      roof-hosted parapets), nav obstacles, gun/container/interior rules.
//   7  Triangle foundation / triangle floor side hitboxes: polygon colliders
//      (t:5) created without x/z were bucketed under NaN and never found by
//      nearbyColliders(); the collider grid now derives the polygon centroid
//      (+ bbox cells) and the builders also carry x/z. All three sides block.
//
// Deterministic, no server/browser needed. Run from the repository root:
//   node dbg/owner_feedback_building_unit.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const { buildPieceGeometry } = require('../server/agents/nav-world');
const interior = require('../server/agents/interior');
const combat = require('../server/combat');
const containerAccess = require('../shared/container-access');
const { buildLayout, normalizeSteps } = require('../server/agents/worker');
const P = require('../shared/building-pieces');

const ROOT = path.join(__dirname, '..');
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let fails = 0, total = 0;
function check(name, ok, detail) {
  total++; if (!ok) fails++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2200); } catch (e) { return String(detail); } })()));
}
const near = (a, b, eps = 1e-6) => Math.abs(Number(a) - Number(b)) <= eps;
const clone = (v) => JSON.parse(JSON.stringify(v));
const flat = () => 5;
const FLAT = 5;

// ---------------------------------------------------------------------------
// 1. Shared manifest: Half Wall row, costs, heights, keys, validation.
// ---------------------------------------------------------------------------
{
  const ids = P.PIECES.map((p) => p.id);
  const hw = P.pieceDef('half_wall');
  check('manifest: 11 pieces with half_wall appended at the END (original 10 order unchanged); name "Half Wall", shape "wall", builder "half_wall", lod "half_wall", multiplier 1, height 1.5',
    P.PIECES.length === 11 && ids.slice(0, 10).join(',') === 'foundation_sq,foundation_tri,wall,wall_window,wall_doorway,floor_sq,floor_tri,stairs,l_stairs,u_stairs' && ids[10] === 'half_wall' &&
    hw && hw.name === 'Half Wall' && hw.shape === 'wall' && hw.builder === 'half_wall' && hw.lod === 'half_wall' && hw.multiplier === 1 && hw.height === 1.5 && P.HALF_WALL_HEIGHT === 1.5 && P.WALL_HEIGHT === 3 &&
    P.pieceMultiplier('half_wall') === 1 && P.pieceHeight('half_wall') === 1.5 && P.pieceHeight('wall') === 3 && P.isWallType('half_wall') && P.WALL_TYPES.join(',') === 'wall,wall_window,wall_doorway,half_wall' &&
    P.validateManifest().length === 0, { ids, hw, validate: P.validateManifest() });
  const want = { wood: { wood: 200 }, stone: { stone: 300 }, metal: { metal: 200 }, high_quality_metal: { high_quality_metal: 20 } };
  let costOk = true;
  for (const t of P.TIERS) {
    if (JSON.stringify(P.buildCost('half_wall', t.id)) !== JSON.stringify(want[t.id])) costOk = false;
    if (JSON.stringify(P.buildCost('half_wall', t.id)) !== JSON.stringify(P.buildCost('wall', t.id))) costOk = false;
    if (JSON.stringify(P.upgradeCost('half_wall', t.id)) !== JSON.stringify(want[t.id])) costOk = false;
    if (P.buildC4Hits(t.id) !== { wood: 1, stone: 2, metal: 4, high_quality_metal: 8 }[t.id]) costOk = false;
  }
  check('half_wall costs exactly 1x wall per tier (200 wood / 300 stone / 200 metal / 20 HQM), upgrade costs the full destination piece, C4 hits stay the shared tier table 1/2/4/8',
    costOk && P.buildCost('half_wall', 'wood').wood === 200 && P.buildCost('half_wall', 'stone').stone === 300 && P.buildCost('half_wall', 'metal').metal === 200 && P.buildCost('half_wall', 'high_quality_metal').high_quality_metal === 20, want);
  const detail = P.TIERS.map((t) => P.detailBuilderKey('half_wall', t.id));
  check('half_wall has 4 distinct high-detail builder keys (one per tier) + one shared far-LOD key, all derived through the existing manifest helpers',
    detail.join(',') === 'half_wall|wood,half_wall|stone,half_wall|metal,half_wall|high_quality_metal' && new Set(detail).size === 4 && P.detailBuilderKey('half_wall', 'nope') === 'half_wall|wood' && P.lodBuilderKey('half_wall') === 'half_wall|lod' &&
    P.detailBuilderKey('not_a_piece', 'wood') === null && P.lodBuilderKey('not_a_piece') === null && P.buildCost('not_a_piece', 'wood').wood === 100, detail);
  check('manifest validator rejects a malformed half_wall-like row (non-positive height), while the real 11-row manifest is valid',
    P.validateManifest([{ id: 'bad_hw', multiplier: 1, shape: 'wall', lod: 'wall', height: 0 }]).some((e) => /bad_hw invalid height/.test(e)) && P.validateManifest().length === 0);
}

// ---------------------------------------------------------------------------
// 2. Client placement rules (real client/stages/10 code in a DOM-free VM):
//    wall-family height 1.5, edge hosts, wall/half-wall top stacking, floors,
//    conflicts, radial/icon order, wall-top floor anchors.
// ---------------------------------------------------------------------------
const stage10 = src('client/stages/10-building-placement.js');
let B = null, BUILD = null;
{
  class Mat { constructor(o) { Object.assign(this, o || {}); } }
  class Grp { constructor() { this.children = []; this.userData = {}; } add(...c) { this.children.push(...c); return this; } remove(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); } }
  class Vec3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; } }
  const THREE = { MeshStandardMaterial: Mat, MeshBasicMaterial: Mat, Group: Grp, BoxGeometry: class {}, IcosahedronGeometry: class {}, Vector3: Vec3,
    BufferGeometry: class { setAttribute() {} computeVertexNormals() {} }, Float32BufferAttribute: class {}, Mesh: class { constructor() { this.userData = {}; } }, Raycaster: class {} };
  BUILD = { pieces: [], nextId: 1 };
  const ctx = { console, Math, Number, Object, Array, JSON, Map, Set, Infinity, NaN, isFinite, isNaN, DustBuildingPieces: P, THREE,
    scene: { add() {} }, buildGroup: new Grp(), capFog() {}, PLAYER_RADIUS: 0.6, PLAYER_HEIGHT: 1.8, STEP_OVER: 0.55,
    BUILD, pos: { x: 0, y: 0, z: 0 }, sampleTerrain: () => FLAT, groundAt: () => FLAT, trees: [], boulderPositions: [], rockFormationRecords: [],
    cabin: { x: 900, z: 900, cs: 1, sn: 0 }, camera: { getWorldDirection(v) { return v.set(0, 0, -1); } }, window: {}, document: { getElementById: () => null } };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  let code = stage10 + '\n;globalThis.__B = { computePlacement, validateSlot, conflictReason, IS_WALL, IS_FLOOR, IS_FOUND, PIECE_ICONS, BUILD_PIECES, BUILD_BY_ID, foundationPoly, polyEdges, edgeRect, floorJoinAnchors, floorJoinSlots, wallsOn, wallOrStairOnEdge, pointInPoly };';
  try { vm.runInContext(code, ctx, { filename: '10-building-placement.js' }); } catch (e) { check('client stage 10 loads in the VM harness', false, e.stack); }
  B = ctx.__B || {};
  const push = (id, type, d, extra = {}) => { const p = Object.assign({ id, type, d, x: d.x != null ? d.x : d.cx, z: d.z != null ? d.z : d.cz, cx: d.cx, cz: d.cz, yaw: d.yaw, maxY: d.maxY, minY: d.minY, poly: d.poly, fid: d.fid, sup: d.sup, e: d.e }, extra); BUILD.pieces.push(p); return p; };
  if (B.computePlacement) {
    const f = { id: 1, type: 'foundation_sq', x: 0, z: 0, yaw: 0, fid: null };
    push(1, 'foundation_sq', B.computePlacement({ type: 'foundation_sq', x: 0, z: 0, yaw: 0 }));
    const fTop = BUILD.pieces[0].maxY;
    const hwD = B.computePlacement({ type: 'half_wall', fid: 1, e: 0 });
    check('client placement: half_wall on a foundation edge sits at base = foundation top and top = base + 1.5 m (3.0 m thin wall footprint: 3.0 x 0.25), minY/maxY = base/top',
      fTop === 5.3 && hwD && hwD.type === 'half_wall' && near(hwD.base, 5.3) && near(hwD.top, 6.8) && near(hwD.minY, 5.3) && near(hwD.maxY, 6.8) && near(hwD.cx, 0) && near(hwD.cz, -1.5) && near(hwD.yaw, 0) && hwD.e === 0 && hwD.fid === 1 &&
      Array.isArray(hwD.poly) && hwD.poly.length === 4 && near(Math.abs(hwD.poly[0][0] - hwD.poly[1][0]), 3, 1e-6) && near(Math.abs(hwD.poly[1][1] - hwD.poly[2][1]), 0.25, 1e-6),
      { fTop, hwD });
    const wallD = B.computePlacement({ type: 'wall', fid: 1, e: 1 });
    check('client placement regression: a full wall on a foundation edge is still 3.0 m tall (base = 5.3, top = 8.3)',
      wallD && near(wallD.base, 5.3) && near(wallD.top, 8.3) && near(wallD.maxY, 8.3), wallD);
    check('client placement: half_wall is a wall-family piece (IS_WALL), the radial source list is manifest order with half_wall as the 11th/last wedge, and it has its own pictogram',
      B.IS_WALL('half_wall') && B.IS_WALL('wall') && !B.IS_WALL('floor_sq') && B.BUILD_PIECES.length === 11 && B.BUILD_PIECES[10].id === 'half_wall' && B.BUILD_PIECES[10].name === 'Half Wall' &&
      typeof B.PIECE_ICONS.half_wall === 'string' && /<path/.test(B.PIECE_ICONS.half_wall), B.BUILD_PIECES);
    check('client validation: a half_wall on a free foundation edge validates',
      B.validateSlot({ type: 'half_wall', fid: 1, e: 0 }).ok === true, B.validateSlot({ type: 'half_wall', fid: 1, e: 0 }));
    ctx.pos.x = 0; ctx.pos.y = 5.3; ctx.pos.z = -1.5;
    const standCheck = B.validateSlot({ type: 'half_wall', fid: 1, e: 0 });
    ctx.pos.x = 0; ctx.pos.y = 5.3; ctx.pos.z = 0;
    const hwP = push(2, 'half_wall', hwD);
    const occupied = B.validateSlot({ type: 'half_wall', fid: 1, e: 0 });
    const freeEdge = B.validateSlot({ type: 'half_wall', fid: 1, e: 3 });
    check('client validation: player inside a half-wall footprint rejects "you are standing there"; the same edge occupied by the first half_wall rejects overlap; another free edge validates',
      standCheck.ok === false && standCheck.reason === 'you are standing there' && occupied.ok === false && /overlaps another piece/.test(occupied.reason || '') && freeEdge.ok === true,
      { standCheck: { ok: standCheck.ok, reason: standCheck.reason }, occupied: { ok: occupied.ok, reason: occupied.reason }, freeEdge: { ok: freeEdge.ok, reason: freeEdge.reason } });
    // Stacking: half_wall on half_wall, wall on half_wall, half_wall on wall.
    const hwOnHw = B.computePlacement({ type: 'half_wall', sup: 2 });
    const wallOnHw = B.computePlacement({ type: 'wall', sup: 2 });
    push(5, 'wall', wallD);
    const hwOnWall = B.computePlacement({ type: 'half_wall', sup: 5 });
    const wallOnWall = B.computePlacement({ type: 'wall', sup: 5 });
    check('client placement stacking: half_wall on half_wall = base 6.8 -> top 8.3; full wall on half_wall = base 6.8 -> top 9.8; half_wall on full wall = base 8.3 -> top 9.8; full wall on full wall unchanged 8.3 -> 11.3',
      hwOnHw && near(hwOnHw.base, 6.8) && near(hwOnHw.top, 8.3) && hwOnHw.sup === 2 && hwOnHw.fid == null &&
      wallOnHw && near(wallOnHw.base, 6.8) && near(wallOnHw.top, 9.8) && wallOnHw.sup === 2 &&
      hwOnWall && near(hwOnWall.base, 8.3) && near(hwOnWall.top, 9.8) && hwOnWall.sup === 5 &&
      wallOnWall && near(wallOnWall.base, 8.3) && near(wallOnWall.top, 11.3),
      { hwOnHw: hwOnHw && [hwOnHw.base, hwOnHw.top], wallOnHw: wallOnHw && [wallOnHw.base, wallOnHw.top], hwOnWall: hwOnWall && [hwOnWall.base, hwOnWall.top], wallOnWall: wallOnWall && [wallOnWall.base, wallOnWall.top] });
    // Upper storey: floor on foundation at +3 m, then half_wall on a floor edge.
    const flD = B.computePlacement({ type: 'floor_sq', fid: 1 });
    push(3, 'floor_sq', flD);
    const hwOnFloor = B.computePlacement({ type: 'half_wall', sup: 3, e: 0 });
    const wallOnFloor = B.computePlacement({ type: 'wall', sup: 3, e: 2 });
    check('client placement upper storey: floor on a foundation is still top = foundation + 3.0 (8.3); half_wall on a floor edge is base 8.3 -> top 9.8; full wall on a floor edge is 8.3 -> 11.3',
      flD && near(flD.top, 8.3) && near(flD.minY, 8.1) && hwOnFloor && near(hwOnFloor.base, 8.3) && near(hwOnFloor.top, 9.8) && hwOnFloor.sup === 3 && hwOnFloor.e === 0 &&
      wallOnFloor && near(wallOnFloor.base, 8.3) && near(wallOnFloor.top, 11.3) && wallOnFloor.sup === 3,
      { floor: flD && { top: flD.top, minY: flD.minY }, hwOnFloor: hwOnFloor && [hwOnFloor.base, hwOnFloor.top], wallOnFloor: wallOnFloor && [wallOnFloor.base, wallOnFloor.top] });
    // Edge claims + floor anchors.
    const anchors = B.floorJoinAnchors();
    ctx.pos.x = 0; ctx.pos.y = 6.8; ctx.pos.z = 0.6;
    const anchorMid = B.floorJoinAnchors();
    check('client anchors: half_wall claims its foundation edge (wallsOn + wallOrStairOnEdge) so stairs cannot take it, and its top is a wall-top anchor for floors (floorJoinAnchors.wallTops)',
      B.wallsOn(BUILD.pieces[0]) === 2 && B.wallOrStairOnEdge(BUILD.pieces[0], 0) === true && B.wallOrStairOnEdge(BUILD.pieces[0], 3) === false &&
      anchors.wallTops.some((p) => p.id === 2) && anchorMid.wallTops.some((p) => p.id === 2) && anchorMid.wallTops.every((p) => B.IS_WALL(p.type)),
      { wallsOn: B.wallsOn(BUILD.pieces[0]), wallTops: anchorMid.wallTops.map((p) => ({ id: p.id, type: p.type, top: p.maxY })) });
  }
}

// ---------------------------------------------------------------------------
// 3. Triangle collider bucketing (real client/stages/04 grid helpers).
// ---------------------------------------------------------------------------
{
  const s04 = src('client/stages/04-collision-world.js');
  const a = s04.indexOf('function colliderGridFootprint(c) {');
  const b = s04.indexOf('function addCollider(c) {');
  const CELL = 32, WORLD_SIZE = 8400, COFF = WORLD_SIZE / 2 + 400, GW = Math.ceil((2 * COFF) / CELL) + 1;
  let grid = null;
  try { grid = new Function('CELL', 'COFF', 'GW', s04.slice(a, b) + '\nreturn { colliderGridFootprint, colliderGridCells };')(CELL, COFF, GW); } catch (e) { check('stage 04 collider grid helper extracts and evaluates', false, e.stack); }
  if (grid) {
    const tri = B.foundationPoly('foundation_tri', 37.3, -21.7, 0.4);
    const triNoXY = { t: 5, poly: tri, y0: 4.7, y1: 5.3, stepAllow: 0.55 };
    const triXY = Object.assign({}, triNoXY, { x: 37.3, z: -21.7 });
    const fp = grid.colliderGridFootprint(triNoXY);
    const keys = grid.colliderGridCells(triNoXY);
    check('collider grid: a triangle polygon collider WITHOUT x/z gets the polygon centroid as its grid centre (no NaN), valid integer cell keys, and the same bucket as the x/z-carrying variant',
      fp && near(fp.x, 37.3, 1e-9) && near(fp.z, -21.7, 1e-9) && keys.length >= 1 && keys.every((k) => Number.isInteger(k) && k >= 0 && k < GW * GW) &&
      keys.join(',') === grid.colliderGridCells(triXY).join(','), { fp, keys, xyKeys: grid.colliderGridCells(triXY), GW });
    // Emulate addCollider / nearbyColliders exactly as stage 04 does.
    const cells = new Array(GW * GW).fill(null);
    const addCol = (c) => { const ks = grid.colliderGridCells(c); for (const k of ks) (cells[k] || (cells[k] = [])).push(c); if (ks.length > 1) c._gridCells = ks; };
    const nearAt = (x, z) => {
      const cx = Math.floor((x + COFF) / CELL), cz = Math.floor((z + COFF) / CELL), out = [], seen = new Set();
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const k = (cz + dz) * GW + cx + dx;
        if (k < 0 || k >= cells.length || !cells[k]) continue;
        for (const c of cells[k]) if (!seen.has(c)) { seen.add(c); out.push(c); }
      }
      return out;
    };
    addCol(triNoXY);
    // For each of the three sides: a body just outside the side midpoint must
    // see the collider in its 3x3 bucket query (this is what made the side
    // block in resolveCollisions).
    const sides = [];
    for (let k = 0; k < 3; k++) {
      const A = tri[k], C = tri[(k + 1) % 3];
      const ex = C[0] - A[0], ez = C[1] - A[1], len = Math.hypot(ex, ez);
      const nx = ez / len, nz = -ex / len; // outward normal (CCW triangle)
      const mx = (A[0] + C[0]) / 2, mz = (A[1] + C[1]) / 2;
      const px = mx + nx * 0.85, pz = mz + nz * 0.85; // body radius 0.6 just outside the face
      sides.push({ k, outside: [px, pz], seen: nearAt(px, pz).includes(triNoXY), insideSide: nearAt(mx, mz).includes(triNoXY) });
    }
    check('item 7: for ALL 3 triangle-foundation sides, a player-sized body just outside the face finds the t:5 collider through the 3x3 grid query (nearbyColliders); a point on each face finds it too',
      sides.every((s) => s.seen && s.insideSide) && nearAt(37.3, -21.7).includes(triNoXY), sides);
    // A body must also find it from a neighbouring grid cell (crossing a cell
    // boundary), which the bbox-extent bucketing covers.
    const edgeShift = { t: 5, poly: tri.map(([x, z]) => [x + 2900, z - 900]) };
    addCol(edgeShift);
    const shiftSeen = nearAt(2900 + 37.3 + 1.0, -900 - 21.7 - 0.3).includes(edgeShift);
    check('collider grid: triangle colliders near a 32 m cell boundary are registered in every cell their bbox touches, so a body in the neighbouring cell still queries them',
      shiftSeen && grid.colliderGridCells(edgeShift).every((k) => Number.isInteger(k)), { keys: grid.colliderGridCells(edgeShift), shiftSeen });
    // Removal parity: recomputed keys remove every bucket entry.
    for (const c of [triNoXY, edgeShift]) { const ks = c._gridCells || grid.colliderGridCells(c); for (const k of ks) { const cell = cells[k]; if (cell) { const i = cell.indexOf(c); if (i >= 0) cell.splice(i, 1); } } }
    check('collider grid: removing a polygon collider (no x/z) clears every cell it was bucketed into (no stale side hitboxes after a piece is removed)',
      nearAt(37.3, -21.7).includes(triNoXY) === false && nearAt(2900 + 37.3, -900 - 21.7).includes(edgeShift) === false);
    // Ordinary and malformed colliders keep their historical behaviour.
    const tree = { t: 0, x: 12, z: 13, r: 0.8 };
    const rock = { t: 3, x: 10, z: 10, gridHalfX: 40, gridHalfZ: 5 };
    check('collider grid regression: ordinary point colliders stay single-cell at their centre; large gridHalf colliders still span their declared cells; a malformed collider never returns NaN keys',
      grid.colliderGridCells(tree).length === 1 && grid.colliderGridCells(tree)[0] === Math.floor((13 + COFF) / CELL) * GW + Math.floor((12 + COFF) / CELL) &&
      grid.colliderGridCells(rock).length > 1 && grid.colliderGridCells({}).every((k) => Number.isInteger(k)));
  }
  const s11 = src('client/stages/11-building-visuals-commit.js');
  check('stage 11: both triangle collider registrations (foundation_tri and floor_tri, t:5) now also carry centroid x/z, and stage 04 registers initial + dynamic colliders through the centroid-aware helper',
    (s11.match(/\{ t: 5, poly: d\.poly, x: d\.x, z: d\.z/g) || []).length === 2 &&
    /for \(const c of colliders\) \{\s*const keys = colliderGridCells\(c\);/.test(s04) && /const keys = c\._gridCells \|\| colliderGridCells\(c\);/.test(s04) &&
    // The grid helper must not share the global name colliderFootprint with
    // stage 13's furniture-footprint function (last classic script wins).
    !/function colliderFootprint\(/.test(s04) && /function colliderGridFootprint\(c\) \{/.test(s04) && /const fp = colliderGridFootprint\(c\);/.test(s04) && /function colliderFootprint\(c\) \{/.test(s11 ? src('client/stages/13-deployables.js') : ''));
}

// ---------------------------------------------------------------------------
// 4. Client visuals/LOD/UI source contract for half_wall (the actual meshes are
//    built in the real browser probe; here we lock the source-level wiring).
// ---------------------------------------------------------------------------
{
  const s11 = src('client/stages/11-building-visuals-commit.js');
  const s12 = src('client/stages/12-building-aim-ui.js');
  const seg = (name, nextName) => { const a = s11.indexOf('function ' + name + '('); const b = s11.indexOf('function ' + nextName + '(', a); return a >= 0 && b > a ? s11.slice(a, b) : ''; };
  const wood = seg('buildPieceInto', 'tierMesh');
  const stone = seg('buildStoneHighVisual', 'buildMetalHighVisual');
  const metal = seg('buildMetalHighVisual', 'buildHqHighVisual');
  const hq = seg('buildHqHighVisual', 'buildTierHighVisual');
  const lod = seg('buildLodPrimitive', 'pieceVisualCenter');
  check('half_wall visuals: wood canonical builder plus Stone/Metal/HQM high-detail builders all handle half_wall at pieceHeight(t)=1.5 with their own tier materials/panels, and the far LOD builder adds a 1.5 m half-wall slab primitive',
    /IS_WALL\(t\)/.test(wood) && /H = pieceHeight\(t\)/.test(wood) && /t === 'half_wall'/.test(wood) && /buildMatTimber/.test(wood) &&
    /IS_WALL\(t\)/.test(stone) && /H = pieceHeight\(t\)/.test(stone) && /half_wall/.test(stone) && /buildMatBlockD/.test(stone) && /t === 'half_wall'/.test(stone) &&
    /IS_WALL\(t\)/.test(metal) && /H = pieceHeight\(t\)/.test(metal) && /half_wall/.test(metal) && /buildMatSteelTrim/.test(metal) &&
    /IS_WALL\(t\)/.test(hq) && /H = pieceHeight\(t\)/.test(hq) && /half_wall/.test(hq) && /buildMatHqGold/.test(hq) &&
    /t === 'half_wall'/.test(lod) && /add\(BUILD_CELL, HALF_WALL_HEIGHT, WALL_T/.test(lod),
    { wood: /t === 'half_wall'/.test(wood), stone: /t === 'half_wall'/.test(stone), metal: /half_wall/.test(metal), hq: /half_wall/.test(hq), lod: /t === 'half_wall'/.test(lod) });
  check('half_wall stability maps in stage 11 include it with the shared contract wall-like link 0.95 / load 0.050 (basegen uses the same values)',
    /STABILITY_LINK = \{[^}]*half_wall: 0\.95/.test(s11) && /STABILITY_LOAD = \{[^}]*half_wall: 0\.050/.test(s11));
  check('client aim/UI: wall-family candidates/ghost/look raycaster go through IS_WALL( ), the radial ring spaces 11 wedges dynamically (360/BUILD_PIECES.length) and radialWedge defaults to the piece count; wall-top stacking and floor-on-wall anchors accept half_wall through IS_WALL',
    /const ang = k \* \(360 \/ BUILD_PIECES\.length\)/.test(s12) && /function radialWedge\(count = BUILD_PIECES\.length \|\| 10\)/.test(s12) &&
    /if \(IS_WALL\(type\)\)/.test(s12) && /const halfH = \(d\.top - d\.base\) \/ 2/.test(s12) && /\{ type, sup: p\.id \}/.test(s12));
}

// ---------------------------------------------------------------------------
// 5. Server authoritative half_wall: ActionRuntime bot builds on foundation
//    edges + wall/half-wall top stacking, costs, edge occupation, body band.
// ---------------------------------------------------------------------------
function mk(name, heightAt = flat) {
  const r = new Room(name); clearInterval(r.timer);
  r.sent = []; r._msg = {};
  r.broadcast = (m) => { r.sent.push(m); if (m && m.t) r._msg[m.t] = (r._msg[m.t] || 0) + 1; };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt });
  r.enableWorldView({ heightAt, resources: [], trees: [] });
  return r;
}
let seq = 0;
function addClient(r, inv) {
  const id = 'tester' + String(++seq).padStart(4, '0');
  const c = { id, name: 'Building Tester', color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: 'Building Tester', guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  r.join(c); c.sent.length = 0;
  c.profile.inventory = inv || new Array(30).fill(null);
  c.player.x = 0; c.player.y = 5; c.player.z = 4; c.player.alive = true; c.player.health = 100;
  return c;
}
const slot = (inv, id, count) => { const i = inv.findIndex((s) => !s); inv[i < 0 ? inv.length - 1 : i] = { id, count }; return inv; };
const invCount = (inv, id) => inv.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0);
const woodInv = () => { const inv = new Array(30).fill(null); slot(inv, 'build_plan', 1); slot(inv, 'wood', 1000); slot(inv, 'wood', 1000); return inv; };
function spawnBot(r, id, x, z, y, items) {
  r.spawnBot({ id, name: id, teamId: 'blue', position: [x, FLAT, z], yaw: 0, loadout: { tool: 'axe', items: items || [{ id: 'build_plan', count: 1 }, { id: 'wood', count: 1000 }, { id: 'wood', count: 1000 }] } });
  const rec = r.agents.get(id);
  rec.player.x = x; rec.player.y = y; rec.player.z = z; rec.player.alive = true; rec.player.health = 100;
  return rec;
}
const advance = (r, ms) => { let left = ms / 1000; while (left > 1e-9) { const s = Math.min(left, 0.25); r.agents.actions.tick(s); left -= s; } };
const aim = (r, id, p) => r.botAimAt(id, p);
const act = (r, id, type, params) => { const res = r.botAct(id, type, params); advance(r, 800); return { res, last: r.botAction(id) || {} }; };

{
  const r = mk('building_half_wall_actions');
  const rec = spawnBot(r, 'builder', 0, 4.6, 5.3);
  const woodStart = invCount(rec.inventory, 'wood');
  const fRes = act(r, 'builder', 'build', { piece: 'foundation_sq', x: 0, z: 0, yaw: 0, top: 5.3 });
  const f = [...r.world.builds.values()].find((b) => b.type === 'foundation_sq');
  check('server bot: foundation_sq built through ActionRuntime at top 5.3 (fixture for the half-wall builds)',
    fRes.res.ok && fRes.last.status === 'done' && f && near(f.d.top, 5.3), { res: fRes.res, last: fRes.last, f: f && f.d });
  // half_wall on the south (edge 0) foundation edge.
  rec.player.x = 0; rec.player.z = 4.6; rec.player.y = 5.3; aim(r, 'builder', [0, 4.8, -1.5]);
  const wood0 = invCount(rec.inventory, 'wood');
  const halfRes = act(r, 'builder', 'build', { piece: 'half_wall', hostUid: f.uid, edge: 0 });
  const half = [...r.world.builds.values()].find((b) => b.type === 'half_wall');
  check('server bot: ActionRuntime builds half_wall on a foundation edge: base 5.3 -> top 6.8 (1.5 m), fid = foundation nid, e = 0, mid = edge midpoint, 4-point 3.0 x 0.25 poly, Wood tier, exactly 200 wood charged, build_plan kept',
    halfRes.res.ok && halfRes.last.status === 'done' && half && half.tier === 'wood' && near(half.d.base, 5.3) && near(half.d.top, 6.8) && near(half.d.maxY, 6.8) && near(half.d.minY, 5.3) &&
    half.d.fid === f.nid && half.d.e === 0 && near(half.d.mid[0], 0) && near(half.d.mid[1], -1.5) && Array.isArray(half.d.poly) && half.d.poly.length === 4 &&
    near(wood0 - invCount(rec.inventory, 'wood'), 200) && invCount(rec.inventory, 'build_plan') === 1,
    { halfRes: { res: halfRes.res, last: halfRes.last }, half: half && half.d, wood: [wood0, invCount(rec.inventory, 'wood')] });
  // Duplicate on the same edge is refused by the real occupancy check (no charge).
  const wood1 = invCount(rec.inventory, 'wood');
  const dup = act(r, 'builder', 'build', { piece: 'half_wall', hostUid: f.uid, edge: 0 });
  check('server bot: a second half_wall on the same occupied foundation edge is refused edge_occupied without charging wood or creating a record',
    dup.res.ok === false && dup.res.reason === 'edge_occupied' && invCount(rec.inventory, 'wood') === wood1 && [...r.world.builds.values()].filter((b) => b.type === 'half_wall').length === 1, dup);
  // Full wall on another edge still builds 3 m tall, and a half_wall stacks on its top.
  rec.player.x = 0; rec.player.z = 4.6; rec.player.y = 5.3; aim(r, 'builder', [0, 4.8, 1.5]);
  const wallRes = act(r, 'builder', 'build', { piece: 'wall', hostUid: f.uid, edge: 2 });
  const wall = [...r.world.builds.values()].find((b) => b.type === 'wall');
  check('server bot: a full wall on another foundation edge is still 5.3 -> 8.3 (3 m) and charges 200 wood',
    wallRes.res.ok && wallRes.last.status === 'done' && wall && near(wall.d.base, 5.3) && near(wall.d.top, 8.3) && wall.d.e === 2 && invCount(rec.inventory, 'wood') === woodStart - 600, { wallRes, wall: wall && wall.d, wood: invCount(rec.inventory, 'wood'), woodStart });
  // Stack half_wall on the full wall top: no edge param, base = wall top 8.3, top = 9.8.
  rec.player.x = 0; rec.player.z = 4.6; rec.player.y = 8.3; aim(r, 'builder', [0, 7.8, 1.5]);
  const stackRes = act(r, 'builder', 'build', { piece: 'half_wall', hostUid: wall.uid });
  const stackedHalf = [...r.world.builds.values()].find((b) => b.type === 'half_wall' && b.uid !== half.uid);
  check('server bot stacking: half_wall on a full wall top (hostUid, NO edge) builds base 8.3 -> top 9.8, sup = wall nid, same midpoint/yaw as the host, 200 wood charged',
    stackRes.res.ok && stackRes.last.status === 'done' && stackedHalf && near(stackedHalf.d.base, 8.3) && near(stackedHalf.d.top, 9.8) && near(stackedHalf.d.maxY, 9.8) && stackedHalf.d.sup === wall.nid &&
    near(stackedHalf.d.mid[0], wall.d.mid[0]) && near(stackedHalf.d.mid[1], wall.d.mid[1]) && near(stackedHalf.d.cx, wall.d.cx) && near(stackedHalf.d.cz, wall.d.cz) && near(stackedHalf.d.yaw, wall.d.yaw) && invCount(rec.inventory, 'wood') === woodStart - 800,
    { stackRes: { res: stackRes.res, last: stackRes.last }, stackedHalf: stackedHalf && stackedHalf.d, wall: wall.d });
  // A wall can stack on a half_wall top too: base 9.8 -> top 12.8.
  rec.player.x = 0; rec.player.z = 4.6; rec.player.y = 9.8; aim(r, 'builder', [0, 8.8, 1.5]);
  const wallOnHalfRes = act(r, 'builder', 'build', { piece: 'wall', hostUid: stackedHalf.uid });
  const wallOnHalf = [...r.world.builds.values()].filter((b) => b.type === 'wall' && b.uid !== wall.uid)[0];
  check('server bot stacking: a full wall on a half_wall top builds base 9.8 -> top 12.8 (3 m), sup = half_wall nid, 200 wood charged',
    wallOnHalfRes.res.ok && wallOnHalfRes.last.status === 'done' && wallOnHalf && near(wallOnHalf.d.base, 9.8) && near(wallOnHalf.d.top, 12.8) && wallOnHalf.d.sup === stackedHalf.nid && invCount(rec.inventory, 'wood') === woodStart - 1000,
    { wallOnHalfRes: { res: wallOnHalfRes.res, last: wallOnHalfRes.last }, wallOnHalf: wallOnHalf && wallOnHalf.d });
  // half_wall on half_wall (edge-0 one at 6.8): base 6.8 -> 8.3.
  rec.player.x = 0; rec.player.z = 4.6; rec.player.y = 6.8; aim(r, 'builder', [0, 5.8, -1.5]);
  const stack2 = act(r, 'builder', 'build', { piece: 'half_wall', hostUid: half.uid });
  const halfOnHalf = [...r.world.builds.values()].find((b) => b.type === 'half_wall' && b.d.sup === half.nid);
  check('server bot stacking: half_wall on half_wall builds base 6.8 -> top 8.3 (1.5 m), sup = lower half_wall nid, 200 wood charged',
    stack2.res.ok && stack2.last.status === 'done' && halfOnHalf && near(halfOnHalf.d.base, 6.8) && near(halfOnHalf.d.top, 8.3) && halfOnHalf.d.sup === half.nid && invCount(rec.inventory, 'wood') === woodStart - 1200,
    { stack2: { res: stack2.res, last: stack2.last }, halfOnHalf: halfOnHalf && halfOnHalf.d, wood: invCount(rec.inventory, 'wood') });
  // Real body-band check: the half wall only conflicts with bodies whose vertical
  // band overlaps its own 1.5 m band (5.3..6.8).
  const spy = spawnBot(r, 'spy', 0, -1.5, 5.3, [{ id: 'axe', count: 1 }]);
  const geoLow = { descriptor: { poly: half.d.poly }, base: 5.3, top: 6.8 };
  const hitLow = r.agents.actions._buildBodyConflict('half_wall', geoLow);
  spy.player.y = 7.0;
  const hitHigh = r.agents.actions._buildBodyConflict('half_wall', geoLow);
  spy.player.y = 5.3; spy.player.x = 30; spy.player.z = 30;
  check('server bot body rule: half_wall conflicts with a living body inside its 5.3..6.8 band, but NOT with a body whose feet are above its 1.5 m top (unlike a 3 m wall)',
    !!hitLow && hitLow.id === 'spy' && hitHigh === null, { hitLow: hitLow && hitLow.id, hitHigh: hitHigh && hitHigh.id });
  // Upgrade point + bounds for half_wall.
  const pt = r._buildUpgradePoint(half);
  const bounds = r._buildBounds(half);
  const missingTop = { uid: 'mt', owner: 'x', nid: 9, type: 'half_wall', tier: 'wood', d: { type: 'half_wall', cx: 0, cz: 0, base: 5.3, yaw: 0, poly: half.d.poly } };
  const mtBounds = r._buildBounds(missingTop);
  check('server hammer target geometry: _buildUpgradePoint(half_wall) is the real mid-band point (base+0.75 = 6.05), _buildBounds spans only base..top (5.25..6.85), and a record without top/maxY falls back to base + 1.5 (not +3)',
    near(pt[1], 6.05) && near(pt[0], 0) && near(pt[2], -1.5) && near(bounds.maxY, 6.85) && near(bounds.minY, 5.25) && near(mtBounds.maxY, 6.85),
    { pt, bounds, mtBounds });
}

// ---------------------------------------------------------------------------
// 6. Human authoritative build:add / hammer upgrade / save-restore for half_wall.
// ---------------------------------------------------------------------------
{
  const r = mk('building_half_wall_human');
  const c = addClient(r, woodInv());
  const inv = c.profile.inventory;
  slot(inv, 'hammer', 1); slot(inv, 'stone', 500);
  const fPoly = [[-1.5, -1.5], [1.5, -1.5], [1.5, 1.5], [-1.5, 1.5]].map(([x, z]) => [x, z + 2.5]);
  r.handleOp(c, { op: 'build:add', nid: 1, d: { type: 'foundation_sq', x: 0, z: 2.5, cx: 0, cz: 2.5, yaw: 0, top: 5.3, bottom: 4.7, minY: 4.7, maxY: 5.3, poly: fPoly } });
  const f = r.world.builds.get(c.id + ':b1');
  const hwPoly = [[-1.5, 2.375], [1.5, 2.375], [1.5, 2.625], [-1.5, 2.625]];
  const hwD = { type: 'half_wall', fid: 1, e: 0, mid: [0, 2.5 - 1.5], cx: 0, cz: 1.0, yaw: 0, base: 5.3, top: 6.8, minY: 5.3, maxY: 6.8, poly: [[-1.5, 0.875], [1.5, 0.875], [1.5, 1.125], [-1.5, 1.125]] };
  const wood0 = invCount(inv, 'wood');
  r.handleOp(c, { op: 'build:add', nid: 2, d: hwD });
  const hw = r.world.builds.get(c.id + ':b2');
  check('server human: build:add accepts half_wall, stores it at Wood tier with the descriptor base/top/poly, charges exactly 200 wood and keeps build_plan + hammer',
    f && hw && hw.type === 'half_wall' && hw.tier === 'wood' && near(hw.d.base, 5.3) && near(hw.d.top, 6.8) && wood0 - invCount(inv, 'wood') === 200 && invCount(inv, 'build_plan') === 1 && invCount(inv, 'hammer') === 1,
    { f: f && f.type, hw: hw && hw.d, wood: [wood0, invCount(inv, 'wood')] });
  // Hammer upgrade to stone: full destination-tier cost (300 stone), same record/uid, c4Damage reset.
  hw.c4Damage = 5;
  const stone0 = invCount(inv, 'stone');
  const addsBefore = r.sent.filter((m) => m.t === 'build:add').length, removesBefore = r.sent.filter((m) => m.t === 'build:remove').length;
  c.player.x = 0; c.player.y = 5.3; c.player.z = 3.3; // 2.3 m from the half wall's mid-band point, clear LOS over the foundation
  const pt = r._buildUpgradePoint(hw);
  r.handleOp(c, { op: 'build:upgrade', uid: hw.uid, tier: 'stone' });
  check('server human/hammer: upgrading a half_wall wood->stone charges the 1x Stone cost (300 stone), keeps the SAME uid/owner/base/top, sets tier=stone and resets c4Damage, broadcasting only build:tier',
    hw.tier === 'stone' && hw.uid === c.id + ':b2' && near(hw.d.base, 5.3) && near(hw.d.top, 6.8) && hw.c4Damage === 0 && stone0 - invCount(inv, 'stone') === 300 &&
    r._msg['build:tier'] === 1 && r.sent.filter((m) => m.t === 'build:add').length === addsBefore && r.sent.filter((m) => m.t === 'build:remove').length === removesBefore,
    { tier: hw.tier, c4Damage: hw.c4Damage, stone: [stone0, invCount(inv, 'stone')], msg: r._msg, pt });
  // Save/restore keeps the half_wall record + tier + base/top.
  const exported = r.exportState();
  const r2 = mk('building_half_wall_restore'); r2.restoreState(clone(exported));
  const saved = r2.world.builds.get(hw.uid);
  check('save/restore: exported and restored saves keep the half_wall type, stone tier, base 5.3/top 6.8, uid and owner',
    saved && saved.type === 'half_wall' && saved.tier === 'stone' && near(saved.d.base, 5.3) && near(saved.d.top, 6.8) && saved.uid === hw.uid && saved.owner === c.id,
    { saved: saved && { type: saved.type, tier: saved.tier, base: saved.d.base, top: saved.d.top, uid: saved.uid } });
}

// ---------------------------------------------------------------------------
// 7. Server roof-hosted half_wall: ActionRuntime + real WorkerRunner run with
//    the roof flag (builder stands on the storey below), plus buildLayout parity
//    for edge hosts, roof hosts and wall-top stacks.
// ---------------------------------------------------------------------------
{
  // 7a. ActionRuntime builds a roof slab on a foundation, then a half_wall parapet on its edge.
  const r = mk('building_half_wall_roof_action');
  const rec = spawnBot(r, 'builder', 0, 4.6, 5.3);
  const woodStart = invCount(rec.inventory, 'wood');
  const fRes = act(r, 'builder', 'build', { piece: 'foundation_sq', x: 0, z: 0, yaw: 0, top: 5.3 });
  const f = [...r.world.builds.values()].find((b) => b.type === 'foundation_sq');
  rec.player.x = 0; rec.player.z = 4.6; rec.player.y = 5.3; aim(r, 'builder', [0, 8.1, 0]);
  const flRes = act(r, 'builder', 'build', { piece: 'floor_sq', hostUid: f.uid, x: 0, z: 0, yaw: 0 });
  const roof = [...r.world.builds.values()].find((b) => b.type === 'floor_sq');
  rec.player.x = 0; rec.player.z = 4.6; rec.player.y = 5.3; aim(r, 'builder', [0, 7.3, -1.5]);
  const parRes = act(r, 'builder', 'build', { piece: 'half_wall', hostUid: roof.uid, edge: 0 });
  const par = [...r.world.builds.values()].find((b) => b.type === 'half_wall');
  check('server bot roof-hosted: half_wall on a floor/roof slab edge is base = roof top 8.3 -> top 9.8 (not 3 m), sup = roof nid, e = 0, 200 wood charged; built from the walking storey below (bot at y 5.3)',
    fRes.res.ok && flRes.res.ok && parRes.res.ok && parRes.last.status === 'done' && roof && near(roof.d.top, 8.3) && par && near(par.d.base, 8.3) && near(par.d.top, 9.8) && par.d.sup === roof.nid && par.d.e === 0 &&
    invCount(rec.inventory, 'wood') === woodStart - 500,
    { fRes: fRes.res, flRes: { res: flRes.res, last: flRes.last }, parRes: { res: parRes.res, last: parRes.last }, roof: roof && roof.d, par: par && par.d, wood: invCount(rec.inventory, 'wood') });
  // Static layout parity for the same step, with a real body.
  const roofLayout = buildLayout({ type: 'build', piece: 'half_wall', hostUid: roof.uid, edge: 0, roof: true }, roof, rec.player);
  const edgeLayout = buildLayout({ type: 'build', piece: 'half_wall', hostUid: f.uid, edge: 0 }, f, rec.player);
  check('worker buildLayout: edge-hosted half_wall keeps standY = host top and point = [mid, host.top-1, mid]; roof-hosted half_wall with roof:true lowers standY by one wall storey (8.3 -> 5.3) while point stays at the real wall',
    edgeLayout && near(edgeLayout.standY, 5.3) && near(edgeLayout.point[1], 4.3) && near(edgeLayout.point[2], -1.5) && edgeLayout.params.piece === 'half_wall' && edgeLayout.params.edge === 0 &&
    roofLayout && near(roofLayout.standY, 5.3) && near(roofLayout.point[1], 7.3) && near(roofLayout.point[2], -1.5) && roofLayout.params.piece === 'half_wall' && roofLayout.params.edge === 0,
    { edgeLayout, roofLayout });
  const norm = normalizeSteps([{ type: 'build', piece: 'half_wall', hostUid: roof.uid, edge: 0, roof: true }]);
  const normArgs = normalizeSteps([{ type: 'build', piece: 'half_wall', hostUid: roof.uid }]);
  check('worker normalizeSteps: a wall-family build step may set roof:true (preserved), while an omitted edge is accepted for wall-top stacking and a non-integer edge is still rejected bad_build_edge',
    norm.ok && norm.steps[0].roof === true && normArgs.ok && normArgs.steps[0].edge === undefined && normalizeSteps([{ type: 'build', piece: 'half_wall', hostUid: roof.uid, edge: 'x' }]).reason === 'bad_build_edge' && normalizeSteps([{ type: 'build', piece: 'half_wall', hostUid: roof.uid, edge: -1 }]).reason === 'bad_build_edge',
    { norm, normArgs });
  // 7b. Real WorkerRunner run: fixture foundation 0.3 + roof slab 3.3, bot walks/stands on the walking storey (ground) and builds the half_wall parapet through the real build action.
  const w = new Room('building_half_wall_worker'); clearInterval(w.timer); w.broadcast = () => {};
  w.enableNavigation({ bounds: { minX: -15, maxX: 15, minZ: -12, maxZ: 12 }, cell: 1, heightAt: () => 0, agentRadius: 0.36, obstacles: [] });
  w.enableWorldView({ heightAt: () => 0, resources: [], trees: [], hemp: [] });
  w.world.builds.set('builder:f1', { uid: 'builder:f1', owner: 'builder', nid: 1, type: 'foundation_sq', tier: 'wood', d: { type: 'foundation_sq', x: 0, z: 0, cx: 0, cz: 0, yaw: 0, top: 0.3, bottom: -0.3, minY: -0.3, maxY: 0.3, poly: [[-1.5, -1.5], [1.5, -1.5], [1.5, 1.5], [-1.5, 1.5]] } });
  w.world.builds.set('builder:roof1', { uid: 'builder:roof1', owner: 'builder', nid: 2, type: 'floor_sq', tier: 'wood', d: { type: 'floor_sq', x: 0, z: 0, cx: 0, cz: 0, yaw: 0, top: 3.3, minY: 3.1, maxY: 3.3, fid: 1, poly: [[-1.5, -1.5], [1.5, -1.5], [1.5, 1.5], [-1.5, 1.5]] } });
  w.spawnBot({ id: 'builder', name: 'builder', teamId: 'blue', position: [-4, 0, 2], yaw: 0, loadout: { tool: 'axe', items: [{ id: 'build_plan', count: 1 }, { id: 'wood', count: 1000 }] } });
  const wrec = w.agents.get('builder');
  const started = w.agents.worker.start('builder', [{ type: 'build', piece: 'half_wall', hostUid: 'builder:roof1', edge: 0, roof: true }]);
  const realNow = Date.now; let fake = realNow(); Date.now = () => fake; w.lastTick = fake;
  let ticks = 0;
  try { for (let n = 0; n < 900; n++) { fake += 100; w.tick(); ticks++; if (!w.agents.worker.isActive('builder')) break; } } finally { Date.now = realNow; }
  const task = w.botTask('builder');
  const wpar = w.world.builds.get('builder:b1');
  check('WorkerRunner end-to-end: a real worker runs the roof-hosted half_wall step (normalize -> buildLayout standY 0.3 -> approach -> build action) and the world ends with a half_wall base 3.3 -> top 4.8, sup = roof nid, hostUid = roof uid, 200 wood spent, task done',
    started.ok && task && task.status === 'done' && wpar && wpar.type === 'half_wall' && near(wpar.d.base, 3.3) && near(wpar.d.top, 4.8) && near(wpar.d.maxY, 4.8) && wpar.d.sup === 2 && wpar.d.e === 0 &&
    task.steps[0].result && task.steps[0].result.hostUid === 'builder:roof1' && invCount(wrec.inventory, 'wood') === 800,
    { started, ticks, task: task && { status: task.status, reason: task.reason, steps: task.steps.map((s) => ({ status: s.status, reason: s.reason, result: s.result })) }, wpar: wpar && wpar.d, wood: wrec.inventory.filter(Boolean) });
  // 7c. Stacking buildLayout parity: half_wall on a wall top (no edge), base = wall top.
  const wallFix = { uid: 'builder:w1', owner: 'builder', nid: 3, type: 'wall', tier: 'wood', d: { type: 'wall', cx: 0, cz: -1.5, mid: [0, -1.5], yaw: 0, base: 0.3, top: 3.3, minY: 0.3, maxY: 3.3, poly: [[-1.5, -1.625], [1.5, -1.625], [1.5, -1.375], [-1.5, -1.375]] } };
  const stackLayout = buildLayout({ type: 'build', piece: 'half_wall', hostUid: wallFix.uid }, wallFix, wrec.player);
  check('worker buildLayout stacking: half_wall on a wall top (no edge) resolves the same mid/yaw, base 3.3 -> top 4.8, params without an edge and standY = wall top',
    stackLayout && stackLayout.params && stackLayout.params.piece === 'half_wall' && stackLayout.params.hostUid === wallFix.uid && stackLayout.params.edge === undefined &&
    near(stackLayout.point[1], 2.3) && near(stackLayout.standY, 3.3) && near(stackLayout.point[2], -1.5), stackLayout);
}

// ---------------------------------------------------------------------------
// 8. Nav obstacles, gun obstruction, interior enclosure, container access.
// ---------------------------------------------------------------------------
{
  const halfRec = { uid: 'h', owner: 'o', nid: 1, type: 'half_wall', tier: 'wood', d: { type: 'half_wall', mid: [0, -1.5], cx: 0, cz: -1.5, yaw: 0, base: 5.3, top: 6.8, minY: 5.3, maxY: 6.8, poly: [[-1.5, -1.625], [1.5, -1.625], [1.5, -1.375], [-1.5, -1.375]] } };
  const fullRec = { uid: 'w', owner: 'o', nid: 2, type: 'wall', tier: 'wood', d: { type: 'wall', mid: [0, -1.5], cx: 0, cz: -1.5, yaw: 0, base: 5.3, top: 8.3, minY: 5.3, maxY: 8.3, poly: [[-1.5, -1.625], [1.5, -1.625], [1.5, -1.375], [-1.5, -1.375]] } };
  const gHalf = buildPieceGeometry(halfRec);
  const gFull = buildPieceGeometry(fullRec);
  const gMissingTop = buildPieceGeometry({ type: 'half_wall', d: { base: 5.3, mid: [0, 0], yaw: 0 } });
  check('nav-world: half_wall produces a real solid poly band 5.3..6.8 (wall tag), a wallcap walkable surface at 6.8, never a solid reaching 8.3 like a full wall; a missing top falls back to base + 1.5 through pieceHeight',
    gHalf && gHalf.solids.length === 1 && near(gHalf.solids[0].y0, 5.3) && near(gHalf.solids[0].y1, 6.8) && gHalf.solids[0].tag === 'wall' && gHalf.surfaces.some((s) => s.kind === 'wallcap' && near(s.y, 6.8)) &&
    gFull && gFull.solids.length === 1 && near(gFull.solids[0].y1, 8.3) &&
    gMissingTop && near(gMissingTop.solids[0].y1, 6.8) && gHalf.solids[0].pts.length === 4,
    { half: gHalf && { solids: gHalf.solids.map((s) => ({ y0: s.y0, y1: s.y1, tag: s.tag })), caps: gHalf.surfaces.map((s) => s.kind + ':' + s.y) }, full: gFull && gFull.solids.map((s) => [s.y0, s.y1]), missing: gMissingTop && gMissingTop.solids.map((s) => [s.y0, s.y1]) });
  // Gun obstruction: half wall blocks below its cap, passes above; full wall blocks both.
  const room = { world: { builds: new Map([['h', halfRec]]), deployables: new Map() } };
  const lowHit = combat.gunWorldObstruction(room, [0, 6.0, 5], [0, 0, -1], 20);
  const aboveHit = combat.gunWorldObstruction(room, [0, 7.6, 5], [0, 0, -1], 20);
  room.world.builds.set('w', fullRec);
  const fullAbove = combat.gunWorldObstruction(room, [0, 7.6, 5], [0, 0, -1], 20);
  const halfOnlyRoom = { world: { builds: new Map([['h', halfRec]]), deployables: new Map() } };
  const aboveHit2 = combat.gunWorldObstruction(halfOnlyRoom, [0, 7.6, 5], [0, 0, -1], 20);
  check('combat gun obstruction: a half_wall blocks a round at y=6.0 (below its 6.8 cap), lets the same round pass at y=7.6 above the cap; a full wall at the same spot blocks the y=7.6 round (shared ray tests)',
    near(lowHit, 6.375, 1e-6) && aboveHit2 === Infinity && near(fullAbove, 6.375, 1e-6),
    { lowHalf: lowHit, aboveHalf: aboveHit2, aboveBoth: fullAbove, aboveHitWithFullPresent: aboveHit, note: 'room with both walls blocks above; isolated half room passes' });
  // Interior enclosure: half walls never seal a bot room.
  const iroom = { world: { builds: new Map([['h', halfRec]]) } };
  const iwallsHalf = interior.levelWalls(iroom, 5.3);
  iroom.world.builds.set('w', fullRec);
  const iwallsFull = interior.levelWalls(iroom, 5.3);
  check('interior: half_wall is recognised as wall-family input but never counts as a room-enclosing barrier (waist-high, reach/eye pass over); a full wall at the same spot still does',
    iwallsHalf.length === 0 && iwallsFull.length === 1 && iwallsFull[0].uid === 'w', { half: iwallsHalf.length, full: iwallsFull.map((w) => w.uid) });
  // Container access: half wall fills 1.5 m of the wall band (clamped); blocks a
  // low eye ray, lets a higher eye ray over the cap; a full wall blocks both.
  const fragHalf = containerAccess.wallFragments('half_wall', 5.3, 6.8);
  const fragClamp = containerAccess.wallFragments('half_wall', 5.3, 8.3);
  const chest = { uid: 'c1', type: 'chest', owner: 'o', nid: 1, data: { x: 0, z: -3.0, base: 5.3, yaw: 0 }, state: { items: [] } };
  const buildsWith = (w) => [w];
  const lowEye = { x: 0, y: 5.3 + 1.62, z: 0 };
  const highEye = { x: 0, y: 5.3 + 3.12, z: 0 };
  const accHalfLow = containerAccess.evaluateContainerAccess({ eye: lowEye, container: chest, builds: buildsWith(halfRec), deployables: [] });
  const accHalfHigh = containerAccess.evaluateContainerAccess({ eye: highEye, container: chest, builds: buildsWith(halfRec), deployables: [] });
  const accFullLow = containerAccess.evaluateContainerAccess({ eye: lowEye, container: chest, builds: buildsWith(fullRec), deployables: [] });
  const accFullHigh = containerAccess.evaluateContainerAccess({ eye: highEye, container: chest, builds: buildsWith(fullRec), deployables: [] });
  check('container access: half_wall fragments span only base..base+1.5 (clamped even if a full top is passed); a low eye ray to a chest beyond it is occluded with blocker "half_wall", a higher eye ray reaches over the cap; a full wall blocks both rays',
    fragHalf.length === 1 && near(fragHalf[0].y0, 5.3) && near(fragHalf[0].y1, 6.8) && fragClamp.length === 1 && near(fragClamp[0].y1, 6.8) &&
    accHalfLow.ok === false && accHalfLow.reason === 'occluded' && accHalfLow.blocker === 'half_wall' &&
    accHalfHigh.ok === true && accHalfHigh.reason === null &&
    accFullLow.ok === false && accFullLow.blocker === 'wall' && accFullHigh.ok === false && accFullHigh.blocker === 'wall',
    { fragHalf, fragClamp, accHalfLow: { ok: accHalfLow.ok, reason: accHalfLow.reason, blocker: accHalfLow.blocker }, accHalfHigh: { ok: accHalfHigh.ok, reason: accHalfHigh.reason, blocker: accHalfHigh.blocker }, accFullHigh: { ok: accFullHigh.ok, reason: accFullHigh.reason, blocker: accFullHigh.blocker }, dist: accHalfHigh.distance });
}

// ---------------------------------------------------------------------------
// 9. Server wall-family gates in the owned files use isWallType/pieceHeight
//    (no stale 3-type lists remain in actions/worker/nav/world-view/interior/
//    combat/room).
// ---------------------------------------------------------------------------
{
  const files = ['server/agents/actions.js', 'server/agents/worker.js', 'server/agents/nav-world.js', 'server/agents/world-view.js', 'server/agents/interior.js', 'server/combat.js', 'server/room.js'];
  const stale = [];
  for (const f of files) {
    const s = src(f);
    if (/type !== 'wall' && .*type !== 'wall_window'|type === 'wall' \|\| .*type === 'wall_window'|piece === 'wall' \|\| piece === 'wall_window'|piece === 'wall' \|\| .*piece === 'wall_window'/.test(s)) stale.push(f);
  }
  check('server wall-type gates: no stale wall/window/doorway-only list remains in the owned server files; half_wall flows through isWallType/pieceHeight and only the doorway-specific door-host checks still name wall_doorway',
    stale.length === 0, stale);
}

console.log('\n' + (fails ? fails + ' FAILURES ' : 'ALL PASS ') + (total - fails) + '/' + total);
process.exit(fails ? 1 : 0);
