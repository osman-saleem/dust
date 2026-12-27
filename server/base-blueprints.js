'use strict';
// Procedural base blueprints.
//
// A blueprint is the finished target, not a bot script. It uses the same real
// building pieces and deployables as ordinary play, in a local grid frame:
//   +X = right, +Z = out of the front entrance, Y = 0 at the ground-floor top.
// The player-facing stamp turns it into ordinary build/deployable records.
//
// The generator is deliberately split into small, replaceable parts:
//   - shape families choose footprints and which parts of each floor are roofed;
//   - structural rules emit supported game pieces and their real descriptors;
//   - deployable slots are the only places furniture may go;
//   - validation is independent of generation and never trusts the prose/roles.

const config = require('./config');
const { normalizeFurnaceState, cloneFurnaceState } = require('./furnace');
const terrain = require('../shared/terrain-height');
const pieces = require('../shared/building-pieces');
const gameRules = require('../shared/game-rules');
const { CHEST_GRIDS } = config;

const BLUEPRINT_SCHEMA = 'dust.base-blueprint';
// v2 = the Slice B retrofit bot blueprint: required Sleeping Bag + Tool
// Cupboard and >= 1x2 ground tiles. v1 blueprints (old hut / pre-retrofit
// generated bases) are still readable for inspection/restore but are legacy:
// they are never accepted as a bot target or marked complete again.
const BLUEPRINT_VERSION = 2;
const LEGACY_BLUEPRINT_VERSION = 1;
const STYLES = Object.freeze(['auto', 'compact', 'shed', 'lodge', 'townhouse', 'tower', 'hut']);
// Styles a bot construction target may use. `hut` is sandbox-only: /basegen may
// still stamp the old 1x1 single-foundation template, but it is 1x1 and lacks
// the required Tool Cupboard/Sleeping Bag slots.
const BOT_STYLES = Object.freeze(['auto', 'compact', 'shed', 'lodge', 'townhouse', 'tower']);
const SANDBOX_ONLY_STYLES = Object.freeze(['hut']);

// Values mirrored from the building code. Tests also check the descriptors
// they produce against the geometry the client needs to render and collide.
const CELL = 3;
const WALL_H = 3;
// Half Wall: a wall-like 1.5 m structural piece (shared manifest height). It
// is an open-air railing/parapet here: hosted on a roof-slab edge, never part
// of the sealed wall ring and never a doorway/window.
const HALF_WALL_H = Number(pieces.HALF_WALL_HEIGHT) || (typeof pieces.pieceHeight === 'function' ? Number(pieces.pieceHeight('half_wall')) : 0) || 1.5;
const WALL_T = 0.25;
const FLOOR_T = 0.2;
const FOUND_RISE = 0.3;
const FOUND_SINK = 0.6;
const FOUNDATION_DEPTH = 1.5; // deep enough for the small slopes a site accepts
const FOUNDATION_STEP = pieces.FOUNDATION_STEP; // 1.5 m = WALL_H / 2: half-wall step between foundation levels
const ST_W = 1.2;
const LADDER_RISERS = 18;
const ST_RISE = WALL_H / LADDER_RISERS;
const ST_TREAD = ST_RISE;
const MAX_PARTS = 500;

const PIECE_TYPES = new Set(pieces.PIECES.map((p) => p.id));
// Full walls seal a storey and may carry doors/windows. Half walls are the
// separate roof-edge railing family (role 'half_wall'): both are wall-family
// pieces for rendering/collision/nav, but only full walls enclose rooms.
const FULL_WALL_TYPES = new Set(['wall', 'wall_window', 'wall_doorway']);
const HALF_WALL_TYPES = new Set(['half_wall']);
const WALL_FAMILY_TYPES = new Set([...FULL_WALL_TYPES, ...HALF_WALL_TYPES]);
const FLOOR_TYPES = new Set(['floor_sq', 'floor_tri']);
const DEPLOY_TYPES = new Set([...pieces.DOOR_TYPES, 'furnace', 'chest', 'small_chest', 'sleeping_bag', 'tool_cupboard']);
// Furnace policy (owner feedback item 3): every generated multi-tile base
// requires at least two furnaces, scaling with the crew the base is for
// (2 for crews 1-3, 3 for 4-7, 4 for 8-11, 5 for 12-15, 6 for 16) and clamped
// by how many the chosen footprint can really pack. The compact 1x2 template
// stays the explicit 1-furnace, 1x2 minimum for solo/duo teams only; /basegen
// (sandbox) keeps offering it, bot build selection refuses it for teams 3+.
const MIN_REQUIRED_FURNACES = 2;
const MAX_REQUIRED_FURNACES = 6;
const FURNACE_CREW_STEP = 4;
// Reserved footprint radius metadata per deployable (`slot.footprint.radius` =
// the largest accepted kind). Generated bases now place furniture with real
// DEPLOY_SPECS footprints (see furnitureRealShapes/validateBlueprint) on shared
// bank tiles; this radius stays as slot metadata and for the whole-tile centre
// optional spots. The compact 1x2 template uses explicit poses and validates
// the real oriented footprints (see deployBox/boxesOverlap below).
const FURNITURE_RADIUS = Object.freeze({ chest: 0.75, small_chest: 0.5, furnace: 0.5, door: 0.3, metal_door: 0.3, armored_door: 0.3,
  sleeping_bag: Math.max(gameRules.DEPLOYABLE_DIMS.sleeping_bag.width, gameRules.DEPLOYABLE_DIMS.sleeping_bag.depth) / 2,
  tool_cupboard: Math.hypot(gameRules.DEPLOYABLE_DIMS.tool_cupboard.width, gameRules.DEPLOYABLE_DIMS.tool_cupboard.depth) / 2 });
const STORAGE_KINDS = Object.freeze(['chest', 'small_chest']);
const UTILITY_KINDS = Object.freeze(['furnace']);
const REST_KINDS = Object.freeze(['sleeping_bag']);
const PROTECTION_KINDS = Object.freeze(['tool_cupboard']);
const TAU = Math.PI * 2;
const QUARTERS = Object.freeze([0, Math.PI / 2, Math.PI, Math.PI * 1.5]);
// Edge indexes come from polyEdges() on an unrotated square foundation:
// 0=-Z, 1=+X, 2=+Z, 3=-X. Grid row grows toward local -Z.
const NEXT_EDGE = Object.freeze({ 0: [0, 1], 1: [1, 0], 2: [0, -1], 3: [-1, 0] });

// ---- dense furniture banks (owner revamp: no lone furnace per foundation) ---
// A generated base's furniture is packed onto a few shared "bank" tiles with
// explicit poses (tile-local coordinates: origin = tile centre, +X = right,
// +Z = front). The 0.25 m wall ring sits on the tile edge, so its inner faces
// are at +-1.375 m: every pose below keeps the real DEPLOY_SPECS footprint
// inside those faces and clear of the other pieces on the same tile.
//
// Furnace bank: two furnaces in the back corners + one in the front-centre
// apex. Real furnace collider = 0.46 m circle (reserved radius 0.50 m):
// back corners (-0.80,-0.80)/(0.80,-0.80) are 1.6 m apart, the apex (0,0.75)
// is 1.744 m from each (>= 0.68 m between real circles) and the corners stay
// 0.115 m inside the wall faces. A 2-furnace tile keeps the apex free for an
// optional third furnace.
//
// Storage bank: Sleeping Bag along the left wall, Tool Cupboard rotated in the
// middle, Chest rotated along the right wall. Real boxes (DEPLOY_SPECS):
// bag x[-1.365,-0.415] z[-0.95,0.95]; cupboard x[-0.295,0.405] z[-0.575,0.575];
// chest x[0.525,1.365] z[-0.75,0.75] -> >= 0.12 m gap between neighbours.
const FURNACE_BANK_MAX = 3;
const INNER_HALF = CELL / 2 - WALL_T / 2; // 1.375 m inner face of the wall ring
const FURNACE_BANK_POSES = Object.freeze([
  Object.freeze({ x: -0.80, z: -0.80, yaw: 0 }), // back-left corner
  Object.freeze({ x: 0.80, z: -0.80, yaw: 0 }),  // back-right corner
  Object.freeze({ x: 0, z: 0.75, yaw: 0 }),      // front-centre apex
]);
const STORAGE_BANK_POSES = Object.freeze({
  sleeping_bag: Object.freeze({ x: -0.89, z: 0, yaw: 0 }),
  tool_cupboard: Object.freeze({ x: 0.055, z: 0, yaw: Math.PI / 2 }),
  chest: Object.freeze({ x: 0.945, z: 0, yaw: Math.PI / 2 }),
});
// Distribute K required furnaces over bank tiles, 2-3 per tile and never a
// lone-furnace required tile: K<=3 -> [K]; 4 -> [2,2]; 5 -> [3,2]; 6 -> [3,3].
function furnaceBankCounts(count) {
  const k = Math.max(1, Math.min(MAX_REQUIRED_FURNACES, Math.floor(Number(count) || 1)));
  if (k <= FURNACE_BANK_MAX) return [k];
  if (k === 4) return [2, 2];
  return [FURNACE_BANK_MAX, Math.min(FURNACE_BANK_MAX, k - FURNACE_BANK_MAX)];
}

const clone = (v) => JSON.parse(JSON.stringify(v));
const cap = (n) => Math.round(n * 1e9) / 1e9;
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const cellKey = (c, r) => c + ',' + r;
const parseCellKey = (key) => key.split(',').map(Number);
const cellId = (c, r) => 'c' + (c < 0 ? 'm' + Math.abs(c) : c) + 'r' + r;
const inSet = (set, c, r) => !!set && set.has(cellKey(c, r));
const addCell = (set, c, r) => set.add(cellKey(c, r));
const copySet = (set) => new Set(set);
const sortedCells = (set) => [...set].map(parseCellKey).sort((a, b) => a[1] - b[1] || a[0] - b[0]);

// ---- seeded randomness ------------------------------------------------------
function seedHash(seed) {
  const text = String(seed);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- geometry shared with the client building descriptors ------------------
function foundationPoly(type, x, z, yaw) {
  if (type === 'foundation_sq') {
    const h = CELL / 2, cs = Math.cos(yaw), sn = Math.sin(yaw);
    return [[-h, -h], [h, -h], [h, h], [-h, h]].map(([lx, lz]) => [x + lx * cs + lz * sn, z - lx * sn + lz * cs]);
  }
  const R = CELL / Math.sqrt(3), pts = [];
  for (let k = 0; k < 3; k++) {
    const a = Math.PI / 2 + k * (Math.PI * 2 / 3) + (yaw || 0);
    pts.push([x + R * Math.cos(a), z + R * Math.sin(a)]);
  }
  return pts;
}
function polyEdges(poly) {
  const out = [];
  for (let k = 0; k < poly.length; k++) {
    const a = poly[k], b = poly[(k + 1) % poly.length];
    const ex = b[0] - a[0], ez = b[1] - a[1], len = Math.hypot(ex, ez) || 1;
    out.push({ mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], wallYaw: Math.atan2(-ez, ex), n: [ez / len, -ex / len] });
  }
  return out;
}
function edgeRect(mid, yaw) {
  const cs = Math.cos(yaw), sn = Math.sin(yaw), hl = CELL / 2, ht = WALL_T / 2;
  return [[-hl, -ht], [hl, -ht], [hl, ht], [-hl, ht]].map(([lx, lz]) => [mid[0] + lx * cs + lz * sn, mid[1] - lx * sn + lz * cs]);
}
function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (((a[1] > z) !== (b[1] > z)) && (x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0])) inside = !inside;
  }
  return inside;
}

// Direct port of the client's L/U stair layout. The returned descriptor is
// the one buildPieceInto() and the collision/floor builders consume.
function stairsTopLayout(type, d) {
  const yaw = d.yaw, cs = Math.cos(yaw), sn = Math.sin(yaw), hw = ST_W / 2;
  const nA = Math.ceil(d.n / 2), nB = d.n - nA, T = d.tread;
  const treads = [];
  const add = (lx, lz, top, ty) => treads.push({ x: d.x + lx * cs + lz * sn, z: d.z - lx * sn + lz * cs, yaw: ty == null ? yaw : ty, top });
  for (let k = 0; k < nA; k++) add(0, (k + 0.5) * T, d.base + (k + 1) * d.rise, yaw);
  const rect = (pts) => pts.map(([lx, lz]) => [d.x + lx * cs + lz * sn, d.z - lx * sn + lz * cs]);
  const flights = [];
  const padLx = type === 'u_stairs' ? ST_W / 2 : 0, padHx = type === 'u_stairs' ? ST_W : hw;
  const land = { x: d.x + padLx * cs + (nA * T + ST_W / 2) * sn, z: d.z - padLx * sn + (nA * T + ST_W / 2) * cs,
    yaw, hx: padHx, hz: hw, ox: 0, oz: 0, top: d.base + nA * d.rise };
  const polys = [rect([[-hw, 0], [hw, 0], [hw, nA * T], [-hw, nA * T]])];
  polys.push(rect([[padLx - padHx, nA * T], [padLx + padHx, nA * T], [padLx + padHx, nA * T + ST_W], [padLx - padHx, nA * T + ST_W]]));
  flights.push({ x: d.x, z: d.z, yaw, len: nA * T + 0.5 * T, y0: d.base + d.rise - 0.09, y1: land.top - 0.09 });
  if (type === 'l_stairs') {
    const ty = yaw + Math.PI / 2, ds = Math.sin(ty), dc = Math.cos(ty), lx = Math.cos(ty), lz = -Math.sin(ty);
    for (let j = 0; j < nB; j++) {
      const along = ST_W / 2 + (j + 0.5) * T;
      treads.push({ x: land.x + along * ds, z: land.z + along * dc, yaw: ty, top: d.base + (nA + 1 + j) * d.rise });
    }
    const a0 = ST_W / 2 - 0.25 * T, a1 = ST_W / 2 + nB * T + 0.25 * T;
    const yAt = (along) => d.base + (nA + 1 + (along - ST_W / 2 - 0.5 * T) / T) * d.rise - 0.09;
    flights.push({ x: land.x + a0 * ds, z: land.z + a0 * dc, yaw: ty, len: a1 - a0, y0: yAt(a0), y1: yAt(a1) });
    polys.push([[land.x + a0 * ds - hw * lx, land.z + a0 * dc - hw * lz], [land.x + a1 * ds - hw * lx, land.z + a1 * dc - hw * lz],
      [land.x + a1 * ds + hw * lx, land.z + a1 * dc + hw * lz], [land.x + a0 * ds + hw * lx, land.z + a0 * dc + hw * lz]]);
  } else {
    for (let j = 0; j < nB; j++) add(ST_W, (nA - 0.5 - j) * T, d.base + (nA + 1 + j) * d.rise, yaw);
    const lz0 = nA * T + 0.25 * T, lz1 = (nA - nB) * T - 0.25 * T;
    const yAt = (lz) => d.base + (nA + 1 + (nA * T - lz - 0.5 * T) / T) * d.rise - 0.09;
    flights.push({ x: d.x + ST_W * cs + lz0 * sn, z: d.z - ST_W * sn + lz0 * cs, yaw: yaw + Math.PI, len: lz0 - lz1, y0: yAt(lz0), y1: yAt(lz1) });
    polys.push(rect([[ST_W - hw, (nA - nB) * T], [ST_W + hw, (nA - nB) * T], [ST_W + hw, nA * T], [ST_W - hw, nA * T]]));
  }
  // Mirror across the local X=0 plane, exactly as the client layout does.
  {
    const csM = Math.cos(yaw), snM = Math.sin(yaw);
    const flip = (x, z) => { const dx = x - d.x, dz = z - d.z, lx = dx * csM - dz * snM, lz = dx * snM + dz * csM, mx = -lx; return [d.x + mx * csM + lz * snM, d.z - mx * snM + lz * csM]; };
    for (const tr of treads) { [tr.x, tr.z] = flip(tr.x, tr.z); tr.yaw = 2 * yaw - tr.yaw; }
    [land.x, land.z] = flip(land.x, land.z); land.yaw = 2 * yaw - land.yaw;
    for (const fl of flights) { [fl.x, fl.z] = flip(fl.x, fl.z); fl.yaw = 2 * yaw - fl.yaw; }
    for (let i = 0; i < polys.length; i++) polys[i] = polys[i].map(([x, z]) => flip(x, z));
  }
  return { treads, land, polys, flights };
}

function stairDescriptor(type, support, yaw, supNid) {
  const d = { type, yaw, base: support.maxY, n: LADDER_RISERS, rise: ST_RISE, tread: ST_TREAD, x: support.cx, z: support.cz };
  const raw = stairsTopLayout(type, d);
  // Project the raw layout onto the climb axis and slide it inside the support
  // tile, starting flush with the low entrance at the tile edge.
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const q of raw.polys) for (const [px, pz] of q) {
    const rx = px - support.cx, rz = pz - support.cz;
    const pu = rx * Math.sin(yaw) + rz * Math.cos(yaw), pv = rx * Math.cos(yaw) - rz * Math.sin(yaw);
    if (pu < minU) minU = pu; if (pu > maxU) maxU = pu; if (pv < minV) minV = pv; if (pv > maxV) maxV = pv;
  }
  const du = -CELL / 2 - minU, dv = -(minV + maxV) / 2;
  d.x += du * Math.sin(yaw) + dv * Math.cos(yaw);
  d.z += du * Math.cos(yaw) - dv * Math.sin(yaw);
  const lay = stairsTopLayout(type, d);
  return { type, sup: supNid, yaw, base: support.maxY, n: LADDER_RISERS, rise: ST_RISE, tread: ST_TREAD, x: cap(d.x), z: cap(d.z), cx: cap(d.x), cz: cap(d.z),
    treads: lay.treads, land: lay.land, polys: lay.polys, flights: lay.flights, minY: support.maxY, maxY: support.maxY + WALL_H };
}
// Where a climber steps off at the top: follow the highest tread's facing
// across the edge of the support tile into the adjacent upper-floor tile.
function stairExitCell(seat, type, yaw) {
  const support = { maxY: 0, cx: seat[0] * CELL, cz: -(seat[1] + 0.5) * CELL };
  const d = stairDescriptor(type, support, yaw, 0);
  let highest = d.treads[0];
  for (const tr of d.treads) if (tr.top > highest.top + 1e-9) highest = tr;
  // L's turning flight faces the way it climbs. U doubles straight back:
  // its return treads keep the original facing, so its climb is the reverse.
  const sign = type === 'u_stairs' ? -1 : 1;
  return [seat[0] + Math.round(sign * Math.sin(highest.yaw)), seat[1] - Math.round(sign * Math.cos(highest.yaw))];
}

// ---- polyomino shape families ---------------------------------------------
function rectCells(c0, c1, r0, r1) {
  const out = new Set();
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.add(cellKey(c, r));
  return out;
}
function connectedCells(set) {
  if (!set.size) return false;
  const first = set.values().next().value, seen = new Set([first]), q = [first];
  while (q.length) {
    const [c, r] = parseCellKey(q.pop());
    for (const [dc, dr] of Object.values(NEXT_EDGE)) {
      const k = cellKey(c + dc, r + dr);
      if (set.has(k) && !seen.has(k)) { seen.add(k); q.push(k); }
    }
  }
  return seen.size === set.size;
}
function shiftColumns(set, shift) {
  const out = new Set();
  for (const key of set) { const [c, r] = parseCellKey(key); out.add(cellKey(c - shift, r)); }
  return out;
}
function subRectangles(set, minW, minH, minArea, maxArea) {
  const cells = [...set].map(parseCellKey);
  const cs = cells.map((p) => p[0]), rs = cells.map((p) => p[1]);
  const out = [];
  for (let c0 = Math.min(...cs); c0 <= Math.max(...cs); c0++) for (let c1 = c0 + minW - 1; c1 <= Math.max(...cs); c1++)
    for (let r0 = Math.min(...rs); r0 <= Math.max(...rs); r0++) for (let r1 = r0 + minH - 1; r1 <= Math.max(...rs); r1++) {
      const area = (c1 - c0 + 1) * (r1 - r0 + 1);
      if (area < minArea || area > maxArea) continue;
      let ok = true;
      for (let r = r0; r <= r1 && ok; r++) for (let c = c0; c <= c1; c++) if (!inSet(set, c, r)) { ok = false; break; }
      if (ok) out.push(rectCells(c0, c1, r0, r1));
    }
  return out;
}

function makeShell(style, rng, crewSize = 1) {
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const ri = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
  const chance = (p) => rng() < p;
  if (style === 'shed') {
    // Solo/small crews keep the classic 3x3 shed footprint (the generated
    // shed family never shrinks below 9 ground tiles, even though the dense
    // furniture banks would fit a 2x2 shell). A crew of 4+ draws 3-4 tile
    // sheds for its extra required furnaces and crew living space.
    const big = Math.floor(Math.max(1, Math.min(16, Number(crewSize) || 1)) / FURNACE_CREW_STEP) >= 1;
    // Non-big crews still burn the historical 2-3 draw and are pinned to 3 so
    // every existing seeded shed keeps its exact walls/entrances/layout.
    const roll = big ? () => ri(3, 4) : () => { ri(2, 3); return 3; };
    const w = roll(), d = roll();
    const airlock = d >= 2 && chance(0.25);
    const raw = rectCells(0, w - 1, 0, d - 1);
    const entry = airlock ? 0 : ri(0, w - 1);
    return { style, shape: 'shed', A: [shiftColumns(raw, entry)], airlock, entry:[0,0], extraEntrances: 0, optionalTarget: ri(1, 2) };
  }
  if (style === 'lodge') {
    const kind = pick(['rect', 'rect', 'ell', 'tee']);
    let raw, w, d;
    if (kind === 'ell') { w = 4; d = 4; raw = rectCells(0, 3, 0, 3); for (const k of ['2,2', '2,3', '3,2', '3,3']) raw.delete(k); }
    // T shape: a 5-cell crossbar over a 2-cell stem. Needs d >= 4 for the four
    // required whole-tile furniture slots plus their reachable approach tiles.
    else if (kind === 'tee') { w = 5; d = ri(4, 5); raw = rectCells(0, w - 1, d - 1, d - 1); for (let r = 0; r < d - 1; r++) { raw.add(cellKey(2, r)); raw.add(cellKey(3, r)); } }
    else { w = ri(3, 4); d = ri(3, 4); raw = rectCells(0, w - 1, 0, d - 1); }
    return { style, shape: kind, A: [shiftColumns(raw, kind === 'tee' ? 2 : 0)], airlock: true, entry: [0, 0], extraEntrances: chance(0.65) ? (raw.size >= 12 && chance(0.35) ? 2 : 1) : 0, optionalTarget: ri(3, 5) };
  }
  if (style === 'townhouse') {
    // A 4x4 ground floor with a 3x3 loft. The loft's middle tile is an open
    // stairwell (no slab above the staircase); the surrounding eight tiles
    // are its landing and room. This is what makes the stairs physically
    // climbable in the real collision model.
    const raw = rectCells(0, 3, 0, 3);
    const oc = ri(0, 1), or = ri(0, 1), upper = rectCells(oc, oc + 2, or, or + 2);
    return { style, shape: 'rect-with-loft', A: [raw, upper], airlock: true, entry: [0, 0], extraEntrances: chance(0.5) ? 1 : 0, optionalTarget: ri(4, 7) };
  }
  if (style === 'tower') {
    // Two full 4x4 lower floors and a smaller 3x3 top room. Each floor above
    // ground loses one interior tile to the open stairwell below it; a second
    // staircase uses a different interior tile to reach the top storey.
    const ground = rectCells(0, 3, 0, 3), middle = rectCells(0, 3, 0, 3);
    const oc = ri(0, 1), or = ri(0, 1), top = rectCells(oc, oc + 2, or, or + 2);
    return { style, shape: 'stepped-tower', A: [ground, middle, top], airlock: true, entry: [0, 0], extraEntrances: chance(0.4) ? 1 : 0, optionalTarget: ri(4, 8) };
  }
  throw new Error('unknown style ' + style);
}

// Low entrance is always on local -Z of the stair tile. This maps its grid
// neighbour for each quarter-turn facing.
function stairEntryCell(seat, yaw) {
  const q = ((Math.round(yaw / (Math.PI / 2)) % 4) + 4) % 4;
  const delta = [[0, 1], [-1, 0], [0, -1], [1, 0]][q];
  return [seat[0] + delta[0], seat[1] + delta[1]];
}
function stairEntryDelta(yaw) { const q = ((Math.round(yaw / (Math.PI / 2)) % 4) + 4) % 4; return [[0, 1], [-1, 0], [0, -1], [1, 0]][q]; }

// ---- the generator ---------------------------------------------------------
const FAMILY_WEIGHTS = [['shed', 0.20], ['lodge', 0.30], ['townhouse', 0.30], ['tower', 0.20]];
function chooseStyle(rng) { let x = rng(); for (const [name, weight] of FAMILY_WEIGHTS) { if (x < weight) return name; x -= weight; } return 'lodge'; }

// Required furnace count for a crew: 2 solo/small, +1 per started group of 4
// crew members, capped at 6. The dense bank planner fits this many required
// furnaces on 1-2 shared ground tiles (furnaceBankCounts) on every generated
// footprint, so the count is no longer clamped by whole-tile capacity.
function desiredRequiredFurnaces(crewSize) {
  const crew = Math.max(1, Math.min(16, Math.floor(Number(crewSize) || 1)));
  return Math.max(MIN_REQUIRED_FURNACES, Math.min(MAX_REQUIRED_FURNACES, MIN_REQUIRED_FURNACES + Math.floor(crew / FURNACE_CREW_STEP)));
}

// LEGACY whole-tile capacity helper (kept exported for older probes/comparison;
// the dense bank generator no longer calls it and is not clamped by it).
// Maximum one-piece-per-tile furniture count a set of ground tiles can hold
// under the same walk model furnitureIssues() validates: choose which of the
// usable ground tiles stay free walking space (plus the door/entry tiles in
// `walkBase`), require those walking tiles to stay one connected component,
// and require every furniture tile to have an orthogonally adjacent walking
// tile to approach it from. Everything not kept as walking space is furniture.
// Exhaustive over subsets (<= 15 free tiles) and memo-free.
function maxWholeTileFurniture(cellsSet, freeCells, walkBase) {
  const freeKeys = [];
  for (const cell of freeCells || []) {
    const k = cellKey(cell[0], cell[1]);
    if (cellsSet.has(k) && !freeKeys.includes(k)) freeKeys.push(k);
  }
  if (!freeKeys.length) return 0;
  const base = (walkBase ? [...walkBase] : []).filter((k) => cellsSet.has(k));
  if (!base.length) return 0;
  const adjs = new Map();
  for (const k of cellsSet) {
    const [c, r] = parseCellKey(k);
    adjs.set(k, Object.values(NEXT_EDGE).map(([dc, dr]) => cellKey(c + dc, r + dr)).filter((nk) => cellsSet.has(nk)));
  }
  const seed = base[0];
  const walk = new Set(base);
  const feasible = () => {
    const seen = new Set([seed]), q = [seed];
    while (q.length) { const cur = q.pop(); for (const nk of adjs.get(cur) || []) if (walk.has(nk) && !seen.has(nk)) { seen.add(nk); q.push(nk); } }
    if (seen.size !== walk.size) return false;
    for (const k of freeKeys) {
      if (walk.has(k)) continue;
      let ok = false;
      for (const nk of adjs.get(k) || []) if (walk.has(nk)) { ok = true; break; }
      if (!ok) return false;
    }
    return true;
  };
  const choose = (start, left) => {
    if (left === 0) return feasible();
    for (let i = start; i <= freeKeys.length - left; i++) {
      const k = freeKeys[i]; walk.add(k);
      if (choose(i + 1, left - 1)) return true;
      walk.delete(k);
    }
    return false;
  };
  for (let extraWalk = 0; extraWalk <= freeKeys.length; extraWalk++) if (choose(0, extraWalk)) return freeKeys.length - extraWalk;
  return 0;
}

function buildCandidate(style, rng, crewSize = 1) {
  const crew = Math.max(1, Math.min(16, Math.floor(Number(crewSize) || 1)));
  const wantFurnaces = desiredRequiredFurnaces(crew);
  const shell = makeShell(style, rng, crew);
  const A = shell.A.map((s) => s); // already shifted
  const N = A.length;
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const chance = (p) => rng() < p;
  const entry = shell.entry; // [0,0]
  const parts = [];
  const slots = [];
  const partByKey = new Map();
  const keyOf = (role, level, cell) => role + ':' + level + ':' + cell[0] + ',' + cell[1];
  function addPart(part) {
    if (parts.length >= MAX_PARTS) throw new Error('too many pieces');
    part.nid = parts.length + 1;
    parts.push(part);
    if (part.grid && part.grid.cell) partByKey.set(keyOf(part.role, part.storey, part.grid.cell), part);
    return part;
  }
  const foundationFor = (cell) => partByKey.get(keyOf('foundation', 0, cell));
  const slabFor = (level, cell) => partByKey.get(keyOf('slab', level, cell));

  // Stairs are selected before walls so the validator can protect their entry
  // cells from doors and furniture. One stair serves each change of storey.
  // A staircase leaves an open stairwell in the floor it arrives at: there is
  // no slab on its seat tile, and it is entered from the adjacent lower tile
  // and exits onto the adjacent upper tile in the final flight's direction.
  const stairs = [];
  const openingsAt = Array.from({ length: N + 1 }, () => new Set());
  const reservedStairTiles = new Set();
  for (let l = 0; l < N - 1; l++) {
    const options = [];
    for (const seat of sortedCells(A[l + 1])) {
      const seatKey = cellKey(seat[0], seat[1]);
      if (reservedStairTiles.has(seatKey)) continue;
      // Walls of this storey sit on its floor slabs, so the stairwell must be
      // surrounded by floor on all four sides; it cannot be on the perimeter.
      if (!Object.values(NEXT_EDGE).every(([dc, dr]) => inSet(A[l + 1], seat[0] + dc, seat[1] + dr))) continue;
      if (l >= 1 && openingsAt[l].has(seatKey)) continue;
      for (const type of ['u_stairs', 'l_stairs']) for (const yaw of QUARTERS) {
        const n = stairEntryCell(seat, yaw);
        if (!inSet(A[l], n[0], n[1])) continue;
        if (openingsAt[l].has(cellKey(n[0], n[1])) || reservedStairTiles.has(cellKey(n[0], n[1]))) continue;
        const exit = stairExitCell(seat, type, yaw), exitKey = cellKey(exit[0], exit[1]);
        if (!inSet(A[l + 1], exit[0], exit[1]) || reservedStairTiles.has(exitKey)) continue;
        if (openingsAt[l + 1].has(exitKey) || exitKey === seatKey) continue;
        options.push({ seat, n, exit, type, yaw });
      }
    }
    if (!options.length) throw new Error('no staircase placement');
    const picked = pick(options);
    stairs.push({ ...picked, from: l, to: l + 1 });
    addCell(openingsAt[l + 1], picked.seat[0], picked.seat[1]);
    reservedStairTiles.add(cellKey(picked.seat[0], picked.seat[1]));
    reservedStairTiles.add(cellKey(picked.exit[0], picked.exit[1]));
  }
  const stairsAt = (level) => stairs.find((s) => s.from === level);
  const protectedCells = Array.from({ length: N }, () => new Set());
  addCell(protectedCells[0], entry[0], entry[1]);
  for (const s of stairs) {
    addCell(protectedCells[s.from], s.n[0], s.n[1]); // low entry approach
    addCell(protectedCells[s.to], s.exit[0], s.exit[1]); // tile stepped onto at the top
  }

  // ---- ground foundations
  for (const [c, r] of sortedCells(A[0])) {
    const x = c * CELL, z = -(r + 0.5) * CELL, poly = foundationPoly('foundation_sq', x, z, 0);
    const d = { type: 'foundation_sq', x, z, cx: x, cz: z, yaw: 0, poly, top: 0, bottom: -FOUNDATION_DEPTH, minY: -FOUNDATION_DEPTH, maxY: 0 };
    addPart({ id: 'foundation:' + cellId(c, r), role: 'foundation', type: 'foundation_sq', storey: 0, room: 'structure', grid: { cell: [c, r] }, support: null, d });
  }

  // ---- walls, doorways and partitions
  // Key is level|cell|edge. `boundary` says the other side is outside the
  // enclosed floor; partitions are listed but never turned into windows.
  const wallMap = new Map();
  const wk = (l, cell, edge) => l + '|' + cell[0] + ',' + cell[1] + '|' + edge;
  for (let l = 0; l < N; l++) for (const key of A[l]) {
    const [c, r] = parseCellKey(key);
    for (let e = 0; e < 4; e++) {
      const [dc, dr] = NEXT_EDGE[e], nc = c + dc, nr = r + dr;
      if (!inSet(A[l], nc, nr)) wallMap.set(wk(l, [c, r], e), { level: l, cell: [c, r], edge: e, type: 'wall', boundary: true });
    }
  }
  const doorRequests = [];
  const requestDoor = (cell, edge, role, entranceId, level = 0) => {
    const k = wk(level, cell, edge);
    let rec = wallMap.get(k);
    if (!rec) {
      // An interior partition doorway has no boundary wall record yet.
      const [dc, dr] = NEXT_EDGE[edge];
      if (!inSet(A[level], cell[0] + dc, cell[1] + dr)) throw new Error('door has no wall or interior neighbour ' + k);
      rec = { level, cell: [cell[0], cell[1]], edge, type: 'wall_doorway', boundary: false };
      wallMap.set(k, rec);
    }
    rec.type = 'wall_doorway';
    doorRequests.push({ level, cell: [cell[0], cell[1]], edge, role, entranceId });
  };
  if (shell.airlock) {
    // Chamber is the front-left entry tile. Its front edge is the outside
    // door, its back edge the inside door, and both remaining sides are solid.
    requestDoor(entry, 2, 'airlock_outer', 'main');
    requestDoor(entry, 0, 'airlock_inner', 'main');
    for (const e of [1, 3]) {
      const [dc, dr] = NEXT_EDGE[e];
      if (inSet(A[0], entry[0] + dc, entry[1] + dr)) {
        const k = wk(0, entry, e);
        const rec = wallMap.get(k); if (rec) { rec.type = 'wall'; rec.boundary = false; rec.partition = 'airlock'; }
        else wallMap.set(k, { level: 0, cell: [entry[0], entry[1]], edge: e, type: 'wall', boundary: false, partition: 'airlock' });
      }
    }
  } else requestDoor(entry, 2, 'main_door', 'main');

  // Optional extra entrances: real single doorways in other exterior walls.
  const extraEntrances = [];
  if (shell.extraEntrances > 0) {
    const candidates = [...wallMap.values()].filter((w) => w.level === 0 && w.boundary && w.type === 'wall' &&
      !(w.cell[0] === entry[0] && w.cell[1] === entry[1]) &&
      !protectedCells[0].has(cellKey(w.cell[0], w.cell[1])) &&
      !stairs.some((s) => s.from === 0 && s.seat[0] === w.cell[0] && s.seat[1] === w.cell[1]));
    for (let i = candidates.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [candidates[i], candidates[j]] = [candidates[j], candidates[i]]; }
    for (const w of candidates) {
      if (extraEntrances.length >= shell.extraEntrances) break;
      if (extraEntrances.some((x) => x.cell[0] === w.cell[0] && x.cell[1] === w.cell[1])) continue;
      const eid = 'entrance-' + (extraEntrances.length + 1), role = 'side_door_' + (extraEntrances.length + 1);
      requestDoor(w.cell, w.edge, role, eid);
      extraEntrances.push({ cell: w.cell, edge: w.edge, id: eid, role });
      addCell(protectedCells[0], w.cell[0], w.cell[1]);
    }
  }

  // A few windows: only ordinary exterior walls, never the airlock partitions.
  for (const w of wallMap.values()) {
    if (w.type === 'wall' && w.boundary && chance(w.level === 0 ? 0.15 : 0.26)) w.type = 'wall_window';
  }

  // ---- ground-storey walls (support: the foundation under each tile edge)
  for (const w of wallMap.values()) {
    if (w.level !== 0) continue;
    const host = foundationFor(w.cell), E = polyEdges(host.d.poly)[w.edge];
    const base = host.d.maxY, top = base + WALL_H;
    const d = { type: w.type, fid: host.nid, e: w.edge, mid: E.mid.slice(), cx: E.mid[0], cz: E.mid[1], yaw: E.wallYaw, base, top,
      poly: edgeRect(E.mid, E.wallYaw), minY: base, maxY: top };
    addPart({ id: `wall:${w.level}:${cellId(w.cell[0], w.cell[1])}:e${w.edge}`, role: 'wall', type: w.type, storey: 0, room: w.partition === 'airlock' ? 'airlock' : 'structure',
      grid: { cell: w.cell.slice(), edge: w.edge }, support: { partId: host.id, kind: 'edge', edge: w.edge }, d, boundary: w.boundary });
  }

  // ---- slabs and upper storeys, bottom to top in dependency order.
  // Level l slab sits at top=3*l. A[l] tiles are enclosed floor; the rest of
  // A[l-1] is roof over the lower storey. The one tile above each staircase
  // (openingsAt[l]) is deliberately left uncovered: it is the real stairwell
  // opening the climber passes through. Every other slab is tied to its ground
  // foundation (first tier) or to a real wall top (higher tiers).
  for (let l = 1; l <= N; l++) {
    let anchorWalls = null;
    if (l >= 2) anchorWalls = parts.filter((p) => p.role === 'wall' && p.storey === l - 1);
    if (l >= 2 && (!anchorWalls || !anchorWalls.length)) throw new Error('upper slab has no wall to seat on');
    for (const [c, r] of sortedCells(A[l - 1])) {
      const holeKey = cellKey(c, r);
      if (l < N && openingsAt[l].has(holeKey)) continue;
      const x = c * CELL, z = -(r + 0.5) * CELL, top = l * WALL_H, isFloor = l < N && inSet(A[l], c, r);
      const ground = foundationFor([c, r]);
      const poly = foundationPoly('foundation_sq', x, z, 0);
      const d = { type: 'floor_sq', x, z, cx: x, cz: z, yaw: 0, top, minY: top - FLOOR_T, maxY: top, poly };
      let support;
      if (l === 1) { d.fid = ground.nid; support = { partId: ground.id, kind: 'foundation' }; }
      else {
        // Each tile seats on its nearest wall top of the storey below, rather
        // than putting every slab on one anchor. The real stability network
        // then carries each bay's roof/floor load through its nearby walls.
        let anchorWall = anchorWalls[0], best = Infinity;
        for (const w of anchorWalls) { const dist = Math.hypot(w.d.cx - x, w.d.cz - z); if (dist < best - 1e-9) { best = dist; anchorWall = w; } }
        d.snapFloor = anchorWall.nid; support = { partId: anchorWall.id, kind: 'wall_top_anchor' };
      }
      addPart({ id: (isFloor ? 'floor:' : 'roof:') + l + ':' + cellId(c, r), role: 'slab', slabRole: isFloor ? 'floor' : 'roof', type: 'floor_sq', storey: l, room: isFloor ? 'structure' : 'roof', grid: { cell: [c, r] }, support, d });
    }

    if (l >= N) break;
    // Staircase from level l to l+1; its support is the lower walking surface.
    const s = stairsAt(l - 1);
    if (s) {
      const support = s.from === 0 ? foundationFor(s.seat) : slabFor(s.from, s.seat);
      if (!support) throw new Error('stairs lack lower support');
      const d = stairDescriptor(s.type, support.d, s.yaw, support.nid);
      addPart({ id: 'stairs:' + s.from + ':' + cellId(s.seat[0], s.seat[1]), role: 'stairs', type: s.type, storey: s.from, toStorey: s.to, room: 'stairwell',
        grid: { cell: s.seat.slice() }, yaw: s.yaw, entryCell: s.n.slice(), exitCell: s.exit.slice(), support: { partId: support.id, kind: 'top' }, d });
    }
    // Enclosing walls of the next walking level all sit on its floor slabs.
    for (const w of wallMap.values()) {
      if (w.level !== l) continue;
      const host = slabFor(l, w.cell), E = polyEdges(host.d.poly)[w.edge], base = host.d.maxY, top = base + WALL_H;
      const d = { type: w.type, sup: host.nid, e: w.edge, mid: E.mid.slice(), cx: E.mid[0], cz: E.mid[1], yaw: E.wallYaw, base, top,
        poly: edgeRect(E.mid, E.wallYaw), minY: base, maxY: top };
      addPart({ id: `wall:${w.level}:${cellId(w.cell[0], w.cell[1])}:e${w.edge}`, role: 'wall', type: w.type, storey: l, room: 'structure', grid: { cell: w.cell.slice(), edge: w.edge }, support: { partId: host.id, kind: 'edge', edge: w.edge }, d, boundary: w.boundary });
    }
  }

  // ---- roof-edge Half Wall parapets (owner feedback item 6).
  // Every OUTER edge of the top roof gets a real 1.5 m half_wall hosted on that
  // roof slab's edge: a railing/parapet ring around the roof, with the same
  // edge socket as a full wall but base = roof top, top = base + 1.5 m. They
  // are role 'half_wall' (never part of the sealed wall ring, no doorway or
  // window, no door slot): the walkable storeys and the route model are
  // untouched. Registered after all roofs so the host nid precedes the
  // parapet; the build order raises them last from the storey under the roof
  // (worker buildLayout gets `roof: true` from ConstructionRuntime).
  for (const [c, r] of sortedCells(A[N - 1])) {
    const host = slabFor(N, [c, r]);
    if (!host) throw new Error('roof parapet lacks its roof slab');
    const E = polyEdges(host.d.poly);
    for (let e = 0; e < 4; e++) {
      const [dc, dr] = NEXT_EDGE[e];
      if (inSet(A[N - 1], c + dc, r + dr)) continue; // inner roof edge, not exposed
      const edge = E[e], base = host.d.maxY, top = base + HALF_WALL_H;
      const d = { type: 'half_wall', sup: host.nid, e, mid: edge.mid.slice(), cx: edge.mid[0], cz: edge.mid[1], yaw: edge.wallYaw,
        base, top, poly: edgeRect(edge.mid, edge.wallYaw), minY: base, maxY: top };
      addPart({ id: `half_wall:${N}:${cellId(c, r)}:e${e}`, role: 'half_wall', type: 'half_wall', storey: N, room: 'roof', grid: { cell: [c, r], edge: e },
        support: { partId: host.id, kind: 'edge', edge: e }, d });
    }
  }

  // ---- door slots: every doorway gets exactly one required door.
  const doors = [];
  for (const req of doorRequests) {
    const host = parts.find((p) => p.role === 'wall' && p.storey === req.level && p.grid.cell[0] === req.cell[0] && p.grid.cell[1] === req.cell[1] && p.grid.edge === req.edge);
    if (!host) throw new Error('door host part missing');
    const id = 'door-' + req.role.replace(/_/g, '-');
    slots.push({ id, category: 'entrance', required: true, initial: 'installed', accepts: ['door'], role: req.role, entranceId: req.entranceId,
      pose: { hostPartId: host.id, x: host.d.cx, z: host.d.cz, base: host.d.base, yaw: host.d.yaw }, footprint: { radius: FURNITURE_RADIUS.door }, access: null });
    doors.push({ slotId: id, ...req });
  }

  // ---- dense furniture banks: planner ---------------------------------------
  // Required furniture is packed onto a few shared tiles ("banks"):
  //   - furnace bank tile(s): 2-3 furnaces at explicit poses (K required
  //     furnaces -> [K] for K<=3, [2,2] for 4, [3,2] for 5, [3,3] for 6);
  //   - one storage bank tile: Chest + Sleeping Bag + Tool Cupboard together.
  // A tile referenced by any slot is blocked ONCE by the conservative route
  // checker (furnitureIssues), including when several slots share it, and must
  // keep at least one reachable orthogonally adjacent free tile to approach
  // from. Every pose above is placeable from an adjacent free tile within the
  // bots' 8 m placement reach, so nothing ever has to walk into a packed tile.
  // A candidate assignment is feasible for the route checker based only on its
  // set of bank tiles, so the search first picks a feasible set of tiles (rng
  // shuffled), then stamps the real-footprint poses on them.
  const usedFurnitureCells = new Set();
  const slotById = (id) => slots.find((s) => s.id === id);
  const freeFurnitureCells = (level) => {
    const out = [];
    for (const [c, r] of sortedCells(A[level])) {
      const key = cellKey(c, r);
      if (protectedCells[level].has(key)) continue;
      if (roleOfNormalNode(level, c, r) !== 'normal') continue;
      if (usedFurnitureCells.has(level + ':' + key)) continue;
      out.push([c, r]);
    }
    return out;
  };
  function outboundSeat(level, c, r) { const s = stairs.find((q) => q.from === level); return !!s && s.seat[0] === c && s.seat[1] === r; }
  function roleOfNormalNode(level, c, r) {
    if (!inSet(A[level], c, r)) return 'missing';
    if (outboundSeat(level, c, r)) return 'stairs';
    if (openingsAt[level].has(cellKey(c, r))) return 'stairwell';
    return 'normal';
  }
  const shuffle = (arr) => { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; };
  // One furniture slot at an explicit tile-local pose (dx, dz, yaw relative to
  // the tile centre). localPose === null keeps the legacy whole-tile centre
  // pose with a random quarter-turn yaw (used for optional spots only).
  // `packed` marks a slot that shares its access tile with another furniture
  // slot (the dense explicit-pose contract consumed by the scheduler).
  function pushFurnitureSlot(level, cell, category, required, accepts, name, localPose, packed) {
    const support = level === 0 ? foundationFor(cell) : slabFor(level, cell);
    const cx = cell[0] * CELL, cz = -(cell[1] + 0.5) * CELL;
    const lp = localPose || { x: 0, z: 0, yaw: pick(QUARTERS) };
    const radius = Math.max(...accepts.map((k) => FURNITURE_RADIUS[k]));
    slots.push({ id: name, category, required, initial: required ? 'installed' : 'empty', accepts: accepts.slice(), role: category, entranceId: null,
      pose: { hostPartId: support.id, x: cap(cx + (Number(lp.x) || 0)), z: cap(cz + (Number(lp.z) || 0)), base: level * WALL_H, yaw: Number(lp.yaw) || 0 },
      footprint: { radius }, access: { storey: level, cell: cell.slice() }, ...(packed ? { packed: true } : {}) });
    usedFurnitureCells.add(level + ':' + cellKey(cell[0], cell[1]));
  }
  // The route checker is defined below; building candidates call it to make
  // sure their chosen furniture cannot pin a room shut. Poses do not affect
  // it: a bank tile is reserved once no matter how many slots sit on it.
  const routeOk = () => furnitureIssues({ A, N, stairs, wallMap, slots }).length === 0;
  const bankTilesFeasible = (cells) => furnitureIssues({ A, N, stairs, wallMap,
    slots: cells.map((cell, i) => ({ id: 'bank-probe-' + i, access: { storey: 0, cell: cell.slice() } })) }).length === 0;
  // Required plan specs: furnace banks first (in furnace-required-1..K id
  // order), then the single storage bank.
  const bankSpecsFor = (want) => furnaceBankCounts(want).map((count) => ({ kind: 'furnace', count })).concat([{ kind: 'storage' }]);
  let furnaceCount = 0;
  let furnaceBankCountsUsed = [], furnaceBankTiles = [];
  const groundCandidates = shuffle(freeFurnitureCells(0).slice());
  for (let want = wantFurnaces; want >= MIN_REQUIRED_FURNACES && !furnaceCount; want--) {
    const specs = bankSpecsFor(want);
    // Enumerate feasible bank-tile assignments (spec order -> tile) over the
    // shuffled candidate tiles; keep a bounded sample and let rng pick one so
    // the layout varies by seed without ever proposing an invalid packing.
    const feasible = [], usedTiles = [];
    const assign = (idx) => {
      if (feasible.length >= 48) return;
      if (idx === specs.length) { if (bankTilesFeasible(usedTiles)) feasible.push(usedTiles.slice()); return; }
      for (const cell of groundCandidates) {
        if (usedTiles.some((u) => u[0] === cell[0] && u[1] === cell[1])) continue;
        usedTiles.push(cell); assign(idx + 1); usedTiles.pop();
        if (feasible.length >= 48) return;
      }
    };
    assign(0);
    if (!feasible.length) continue;
    const chosen = feasible[Math.floor(rng() * feasible.length)];
    const counts = furnaceBankCounts(want), bankTiles = chosen.slice(0, counts.length), storageTile = chosen[counts.length];
    // Furnaces first (furnace-required-1..K), then Chest, Sleeping Bag, Tool
    // Cupboard on the storage bank. This is also the bot install order: the
    // storage bank's chest/bag/cupboard sequence is placeable from any single
    // adjacent free side, and the furnace bank order works from any side too.
    let fi = 0;
    for (let b = 0; b < counts.length; b++) for (let i = 0; i < counts[b]; i++) {
      fi++;
      pushFurnitureSlot(0, bankTiles[b], 'utility', true, UTILITY_KINDS.slice(), 'furnace-required-' + fi, FURNACE_BANK_POSES[i], true);
    }
    pushFurnitureSlot(0, storageTile, 'storage', true, ['chest'], 'chest-required-1', STORAGE_BANK_POSES.chest, true);
    pushFurnitureSlot(0, storageTile, 'rest', true, REST_KINDS.slice(), 'sleeping-bag-required-1', STORAGE_BANK_POSES.sleeping_bag, true);
    pushFurnitureSlot(0, storageTile, 'protection', true, PROTECTION_KINDS.slice(), 'tool-cupboard-required-1', STORAGE_BANK_POSES.tool_cupboard, true);
    if (!routeOk()) {
      // Should be impossible (the tile set was checked above); roll back and
      // try the next want/footprint rather than emit an invalid candidate.
      for (const s of slots.filter((q) => q.packed)) { usedFurnitureCells.delete(s.access.storey + ':' + cellKey(s.access.cell[0], s.access.cell[1])); }
      while (slots.length && slots[slots.length - 1].packed) slots.pop();
      continue;
    }
    furnaceCount = want; furnaceBankCountsUsed = counts; furnaceBankTiles = bankTiles.map((c) => c.slice());
  }
  if (!furnaceCount) throw new Error('no required furniture packing');
  // Optional furnace spots: the unused apex/corner positions of a furnace bank
  // tile (never a new tile of their own), validated as though filled. They are
  // the cheapest extras (the shared foundation is already there) so they are
  // offered before any whole-tile optional storage spot.
  let utilityCount = 0, storageCount = 0;
  for (let b = 0; b < furnaceBankTiles.length && utilityCount < shell.optionalTarget; b++) {
    for (let i = furnaceBankCountsUsed[b]; i < FURNACE_BANK_POSES.length && utilityCount < shell.optionalTarget; i++) {
      if (storageCount + utilityCount >= shell.optionalTarget) break;
      pushFurnitureSlot(0, furnaceBankTiles[b], 'utility', false, UTILITY_KINDS.slice(), 'furnace-optional-' + (utilityCount + 1), FURNACE_BANK_POSES[i], true);
      if (!routeOk()) { slots.pop(); continue; }
      utilityCount++;
    }
  }
  // Optional storage spots: empty whole-tile centre poses on tiles that are
  // still free (ground first, then upper storeys), validated as though filled
  // so they can never disconnect the walkable area or pin a bank tile shut.
  const optionalCandidates = [];
  for (let l = 0; l < N; l++) for (const cell of freeFurnitureCells(l)) optionalCandidates.push([l, cell]);
  shuffle(optionalCandidates);
  for (const [l, cell] of optionalCandidates) {
    if (storageCount + utilityCount >= shell.optionalTarget) break;
    pushFurnitureSlot(l, cell, 'storage', false, STORAGE_KINDS.slice(), 'storage-optional-' + (storageCount + 1), null, false);
    if (!routeOk()) {
      slots.pop(); usedFurnitureCells.delete(l + ':' + cellKey(cell[0], cell[1]));
      continue;
    }
    storageCount++;
  }
  // Optional spots are a best effort: a small/tight footprint (or one packed
  // with the required extra furnaces) may legitimately have none. Existing
  // optional spots are still validated as though all of them are filled.

  // ---- names for the functional spaces (useful to a future planner)
  const spaceBuckets = new Map();
  function spaceKey(level, role) { return level + ':' + role; }
  function addToSpace(level, role, cell) {
    const k = spaceKey(level, role);
    if (!spaceBuckets.has(k)) spaceBuckets.set(k, { level, role, cells: [] });
    spaceBuckets.get(k).cells.push(cell.slice());
  }
  for (let l = 0; l < N; l++) for (const [c, r] of sortedCells(A[l])) {
    const key = cellKey(c, r);
    if (l === 0 && c === entry[0] && r === entry[1] && (shell.airlock || doorRequests.some((d) => d.entranceId === 'main'))) { addToSpace(0, 'airlock', [c, r]); continue; }
    if (outboundSeat(l, c, r) || openingsAt[l].has(key)) { addToSpace(l, 'stairwell', [c, r]); continue; }
    const slot = slots.find((s) => s.access && s.access.storey === l && s.access.cell[0] === c && s.access.cell[1] === r);
    const roomRole = slot ? ({ utility: 'workshop', storage: 'storage', rest: 'living', protection: 'living' }[slot.category] || 'living') : 'living';
    addToSpace(l, roomRole, [c, r]);
  }
  const spaces = [...spaceBuckets.entries()].map(([k, v], i) => ({ id: 'space-' + (i + 1) + '-' + v.role + '-l' + v.level, role: v.role, storey: v.level, cells: v.cells.sort((a, b) => a[1] - b[1] || a[0] - b[0]) }));

  // ---- entrance metadata and expansion ports
  const entrances = [];
  const outerMain = doors.find((d) => d.role === 'airlock_outer') || doors.find((d) => d.role === 'main_door');
  const innerMain = doors.find((d) => d.role === 'airlock_inner');
  const mainSlot = outerMain && slotById(outerMain.slotId);
  if (!mainSlot) throw new Error('main entrance missing');
  entrances.push({ id: 'main', kind: shell.airlock ? 'airlock' : 'door', storey: 0, outerSlotId: mainSlot.id, innerSlotId: innerMain ? innerMain.slotId : null,
    chamber: shell.airlock ? { storey: 0, cells: [entry.slice()] } : null, outsideNormal: [0, 1] });
  for (const extra of extraEntrances) {
    const door = doors.find((d) => d.entranceId === extra.id), slot = door && slotById(door.slotId);
    if (!slot) continue;
    const n = NEXT_EDGE[extra.edge];
    entrances.push({ id: extra.id, kind: 'door', storey: 0, outerSlotId: slot.id, innerSlotId: null, chamber: null, outsideNormal: [n[0], -n[1]] });
  }
  const expansionPorts = [];
  for (const part of parts) {
    if (part.role !== 'wall' || part.storey !== 0 || !part.boundary || part.type === 'wall_doorway') continue;
    const w = part.grid, [dc, dr] = NEXT_EDGE[w.edge];
    if (w.cell[0] === entry[0] && w.cell[1] === entry[1]) continue;
    if (part.id.includes('airlock')) continue;
    if (extraEntrances.some((x) => x.cell[0] === w.cell[0] && x.cell[1] === w.cell[1] && x.edge === w.edge)) continue;
    expansionPorts.push({ id: 'port-' + (expansionPorts.length + 1), storey: 0, wallPartId: part.id, insideCell: w.cell.slice(), edge: w.edge,
      outsideCell: [w.cell[0] + dc, w.cell[1] + dr], width: CELL, reserved: true });
  }

  // ---- bounds and summary metadata
  const ground = parts.filter((p) => p.role === 'foundation');
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of ground) for (const [x, z] of p.d.poly) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
  const title = { shed: 'Simple shed', lodge: ({ rect: 'Rectangular lodge', ell: 'L-shaped lodge', tee: 'T-shaped lodge' })[shell.shape] || 'Lodge', townhouse: 'Two-storey townhouse', tower: 'Stepped watchtower' }[style];
  const blueprint = {
    schema: BLUEPRINT_SCHEMA, version: BLUEPRINT_VERSION,
    seed: undefined, style, shape: shell.shape, title,
    grid: { unit: CELL, origin: 'centre of the main entrance threshold at ground-floor top level', right: '+X', front: '+Z', up: '+Y' },
    storeys: N, footprint: { minX, maxX, minZ, maxZ, width: maxX - minX, depth: maxZ - minZ },
    bounds: { minX, maxX, minY: 0, maxY: N * WALL_H, minZ, maxZ },
    parts, slots, entrances, spaces, expansionPorts,
    rules: { realPiecesOnly: true, sealedStoreys: true, doorsOpenForRoutes: true, optionalSlotsValidatedWhenFull: true, multiFurnace: true, requiredFurnaces: furnaceCount, crewSize: crew,
      // Dense shared-tile furniture banks (owner revamp): required furnaces sit
      // 2-3 per ground foundation tile; chest/bag/cupboard share one storage
      // tile. `slot.packed === true` + `slot.access.cell` is the bank contract.
      packedFurniture: true, maxFurnacesPerTile: FURNACE_BANK_MAX },
  };
  const validation = validateBlueprint(blueprint);
  if (!validation.ok) { const e = new Error('invalid candidate: ' + validation.errors[0]); e.validation = validation; e.blueprint = blueprint; throw e; }
  return { blueprint, validation };
}

// ---- terrain-fit single-room hut -------------------------------------------
// This is the minimum base that is useful on a slope: one real foundation,
// four walls, a real roof slab, a door, a chest and a furnace on the same
// floor. Two deployables share the tile because they sit against opposite
// sides and leave a real standing/entry strip inside the door. It is used by
// the terrain-first generator when no larger flat layout fits the spot.
const HUT_LAYOUT = 'single-room-hut';
// The tiny hut uses a small chest (1.0 x 0.58 m box) on the right of the back
// wall and a furnace in the back-left corner. Besides the entry stance, the
// center gap must stay traversable after BOTH pieces exist: otherwise the back
// strip of the 1x1 room becomes a sealed pocket and a builder that walks there
// (or places a piece from there) can never reach the door. These positions
// leave a 0.78 m gap between the real footprints (0.22 m wider than the old
// layout) inside the inner wall faces, enough for the 0.25 m body plus its
// 0.28 m navigation clearance.
const HUT_FURNITURE = Object.freeze({ chest: Object.freeze({ x: 0.84, z: -1.04, yaw: 0 }), furnace: Object.freeze({ x: -0.90, z: -0.85, yaw: 0 }) });
// Pre-feedback saves used these closer-to-center poses. Keep validating that
// exact old template so saved /basegen huts and construction sites are not
// dropped on restore; newly generated huts always use the widened aisle.
const HUT_LEGACY_FURNITURE = Object.freeze({ chest: Object.freeze({ x: 0.72, z: -1.04, yaw: 0 }), furnace: Object.freeze({ x: -0.85, z: -0.85, yaw: 0 }) });
function generateHutBlueprint(seed) {
  const parts = [], slots = [], foundationPoly4 = foundationPoly('foundation_sq', 0, -1.5, 0), F = polyEdges(foundationPoly4);
  const foundation = { id: 'foundation:c0r0', role: 'foundation', type: 'foundation_sq', storey: 0, room: 'structure', grid: { cell: [0, 0] }, support: null,
    d: { type: 'foundation_sq', x: 0, z: -1.5, cx: 0, cz: -1.5, yaw: 0, poly: foundationPoly4, top: 0, bottom: -FOUNDATION_DEPTH, minY: -FOUNDATION_DEPTH, maxY: 0 } };
  const roof = { id: 'roof:1:c0r0', role: 'slab', slabRole: 'roof', type: 'floor_sq', storey: 1, room: 'roof', grid: { cell: [0, 0] },
    support: { partId: foundation.id, kind: 'foundation' }, d: { type: 'floor_sq', x: 0, z: -1.5, cx: 0, cz: -1.5, yaw: 0, top: WALL_H, minY: WALL_H - FLOOR_T, maxY: WALL_H, poly: foundationPoly4, fid: 1 } };
  parts.push(foundation, roof);
  for (let e = 0; e < 4; e++) {
    const E = F[e], type = e === 2 ? 'wall_doorway' : 'wall', id = 'wall:0:c0r0:e' + e;
    parts.push({ id, role: 'wall', type, storey: 0, room: 'structure', grid: { cell: [0, 0], edge: e }, support: { partId: foundation.id, kind: 'edge', edge: e }, boundary: true,
      d: { type, fid: 1, e, mid: E.mid.slice(), cx: E.mid[0], cz: E.mid[1], yaw: E.wallYaw, base: 0, top: WALL_H, poly: edgeRect(E.mid, E.wallYaw), minY: 0, maxY: WALL_H } });
  }
  parts.forEach((p, i) => { p.nid = i + 1; });
  const doorHost = parts.find((p) => p.type === 'wall_doorway');
  slots.push({ id: 'door-main', category: 'entrance', required: true, initial: 'installed', accepts: ['door'], role: 'main_door', entranceId: 'main',
    pose: { hostPartId: doorHost.id, x: doorHost.d.cx, z: doorHost.d.cz, base: 0, yaw: doorHost.d.yaw }, footprint: { radius: FURNITURE_RADIUS.door }, access: null });
  slots.push({ id: 'chest-required-1', category: 'storage', required: true, initial: 'installed', accepts: ['small_chest'], role: 'storage', entranceId: null,
    pose: { hostPartId: foundation.id, ...HUT_FURNITURE.chest, base: 0 }, footprint: { radius: FURNITURE_RADIUS.chest }, access: { storey: 0, cell: [0, 0], local: { x: 0, z: 0.3 } }, shape: 'box' });
  slots.push({ id: 'furnace-required-1', category: 'utility', required: true, initial: 'installed', accepts: ['furnace'], role: 'workshop', entranceId: null,
    pose: { hostPartId: foundation.id, ...HUT_FURNITURE.furnace, base: 0 }, footprint: { radius: FURNITURE_RADIUS.furnace }, access: { storey: 0, cell: [0, 0], local: { x: 0, z: 0.3 } }, shape: 'circle' });
  // Sandbox-only legacy template: stays v1 (1x1, no bag/cupboard slots) so it
  // can never be mistaken for a current bot blueprint.
  return { schema: BLUEPRINT_SCHEMA, version: LEGACY_BLUEPRINT_VERSION, seed, style: 'hut', shape: 'single-room', title: 'Compact hut', layout: HUT_LAYOUT,
    grid: { unit: CELL, origin: 'centre of the main entrance threshold at ground-floor top level', right: '+X', front: '+Z', up: '+Y' },
    storeys: 1, footprint: { minX: -1.5, maxX: 1.5, minZ: -3, maxZ: 0, width: 3, depth: 3 }, bounds: { minX: -1.5, maxX: 1.5, minY: 0, maxY: WALL_H, minZ: -3, maxZ: 0 },
    parts, slots, entrances: [{ id: 'main', kind: 'door', storey: 0, outerSlotId: 'door-main', innerSlotId: null, chamber: null, outsideNormal: [0, 1] }],
    spaces: [{ id: 'space-1-living-l0', role: 'living', storey: 0, cells: [[0, 0]] }],
    expansionPorts: [0, 1, 3].map((e, i) => ({ id: 'port-' + (i + 1), storey: 0, wallPartId: 'wall:0:c0r0:e' + e, insideCell: [0, 0], edge: e,
      outsideCell: NEXT_EDGE[e].slice(), width: CELL, reserved: true })),
    rules: { realPiecesOnly: true, sealedStoreys: true, doorsOpenForRoutes: true, optionalSlotsValidatedWhenFull: true, entryStanceLocal: { x: 0, z: 0.3 } } };
}
function validateSingleRoomHut(blueprint) {
  const errors = [];
  let expected;
  try { expected = generateHutBlueprint(blueprint.seed); } catch (e) { return { ok: false, errors: ['bad hut blueprint'], stats: null }; }
  if (JSON.stringify(expected) !== JSON.stringify(blueprint)) {
    const legacy = JSON.parse(JSON.stringify(expected));
    const c = legacy.slots.find((s) => s.id === 'chest-required-1'), f = legacy.slots.find((s) => s.id === 'furnace-required-1');
    if (c) Object.assign(c.pose, HUT_LEGACY_FURNITURE.chest);
    if (f) Object.assign(f.pose, HUT_LEGACY_FURNITURE.furnace);
    // Accept only the exact legacy furniture poses; any other edited geometry
    // still fails the template check below.
    if (JSON.stringify(legacy) === JSON.stringify(blueprint)) expected = legacy;
    else errors.push('single-room hut geometry, supports, real descriptors or furniture/clearance slots do not match the supported template');
  }
  let stability = null;
  if (!errors.length) {
    stability = stabilityReport(blueprint);
    for (const row of stability) if (!(row.stability > 0)) errors.push('unstable piece ' + row.id + ' (' + row.stability + '%)');
    // The two furniture pieces share a tile but not volume. Check their real
    // collision footprints: small-chest box (.50 in X, .29 in Z) and furnace circle r=.46.
    const c = expected.slots.find((s) => s.id === 'chest-required-1').pose, f = expected.slots.find((s) => s.id === 'furnace-required-1').pose;
    const dx = Math.max(0, Math.abs(f.x - c.x) - 0.50), dz = Math.max(0, Math.abs(f.z - c.z) - 0.29);
    if (Math.hypot(dx, dz) < 0.46) errors.push('hut chest and furnace collide');
    // Real doorway passage: 1.5 m opening leaves centre range +-0.15 for a
    // 0.6 m-radius body. Stance is inside that range and clear of both pieces.
    const st = expected.rules.entryStanceLocal, clearance = 0.46 + 0.6;
    const cdx = Math.max(0, Math.abs(st.x - c.x) - 0.50), cdz = Math.max(0, Math.abs(st.z - c.z) - 0.29);
    if (Math.abs(st.x) > 0.15 || Math.hypot(st.x - f.x, st.z - f.z) <= clearance || Math.hypot(cdx, cdz) <= 0.6) errors.push('hut entry stance is not physically clear');
    if (!(st.z < 1.5 && st.z > -0.5)) errors.push('hut entry stance is not inside the door');
  }
  const stats = { ok: errors.length === 0, style: 'hut', shape: 'single-room', storeys: 1, parts: expected.parts.length, doors: 1, entrances: 1, airlocks: 0,
    required: { doors: 1, furnaces: 1, chests: 1, sleepingBags: 0, toolCupboards: 0, total: 3 }, optional: 0, optionalStorage: 0, optionalUtility: 0, tiles: 1,
    counts: { foundations: 1, walls: 4, halfWalls: 0, doorways: 1, floors: 0, roofs: 1, stairs: 0, windows: 0 }, minimumStability: stability ? Math.min(...stability.filter((r) => r.type !== 'foundation_sq').map((r) => r.stability)) : null };
  return { ok: errors.length === 0, errors, stats };
}

// ---- compact bot minimum: explicit 1x2 bunk ---------------------------------
// The smallest bot-eligible target: exactly two 3 m x 3 m foundations side by
// side (6 m x 3 m = 1x2 ground tiles). Whole-tile furniture scheduling cannot
// fit the required package (door + furnace + chest + Sleeping Bag + Tool
// Cupboard = 5 required slots) into 2 tiles, so this template uses explicit
// poses like the hut: the bag lies along tile A's left wall, the small chest
// sits in tile A's back-right corner, the Tool Cupboard stands against tile
// B's back wall and the furnace in tile B's front-right corner. A free strip
// across tile A and tile B's left/front aisle keep the door, every slot and
// both tiles reachable with the real 0.25 m body + 0.28 m nav clearance
// (checked below with a body-radius grid BFS). /basegen and /buildrequest use
// it as the >=1x2 fallback when no larger generated base fits the terrain.
const COMPACT_LAYOUT = 'compact-bunk-1x2';
const COMPACT_POSES = Object.freeze({
  bag: Object.freeze({ x: -0.88, z: -1.9, yaw: 0 }),
  chest: Object.freeze({ x: 0.82, z: -2.55, yaw: 0 }),
  furnace: Object.freeze({ x: 3.82, z: -0.75, yaw: 0 }),
  cupboard: Object.freeze({ x: 3.0, z: -2.5, yaw: 0 }),
});
const COMPACT_ENTRY_STANCE = Object.freeze({ x: 0, z: 0.3 });
const COMPACT_INTERIOR_STANCE = Object.freeze({ x: 0, z: -0.35 });

// ---- deployable oriented footprints (shared with the bot placement action) --
// Sleeping bag and Tool Cupboard use their shared DEPLOYABLE_DIMS; the other
// bot-placed deployables keep the collision footprint the placement action has
// always reserved (small chest 1.0 x 0.58, chest 1.5 x 1.5, furnace 1.0 x 1.0).
const DEPLOY_BOX = {
  sleeping_bag: { hx: gameRules.DEPLOYABLE_DIMS.sleeping_bag.width / 2, hz: gameRules.DEPLOYABLE_DIMS.sleeping_bag.depth / 2 },
  tool_cupboard: { hx: gameRules.DEPLOYABLE_DIMS.tool_cupboard.width / 2, hz: gameRules.DEPLOYABLE_DIMS.tool_cupboard.depth / 2 },
  small_chest: { hx: 0.50, hz: 0.29 },
  chest: { hx: 0.75, hz: 0.75 },
  furnace: { hx: 0.50, hz: 0.50 },
};
function deployBox(type, x, z, yaw = 0) {
  const b = DEPLOY_BOX[type] || DEPLOY_BOX.chest;
  return { type, x: Number(x), z: Number(z), yaw: Number(yaw) || 0, hx: b.hx, hz: b.hz };
}
function boxCorners(b) {
  const c = Math.cos(b.yaw), s = Math.sin(b.yaw);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz]) => [b.x + sx * b.hx * c + sz * b.hz * s, b.z - sx * b.hx * s + sz * b.hz * c]);
}
// Separating-axis overlap test for two oriented rectangles. Local axes match
// transformXZ(): world = [x + lx*cs + lz*sn, z - lx*sn + lz*cs].
function boxesOverlap(a, b, margin = 0.03) {
  const ca = Math.cos(a.yaw), sa = Math.sin(a.yaw), cb = Math.cos(b.yaw), sb = Math.sin(b.yaw);
  const axes = [[ca, -sa], [sa, ca], [cb, -sb], [sb, cb]];
  for (const [ax, az] of axes) {
    const proj = (box, c, s) => {
      const r = Math.abs(box.hx * (ax * c - az * s)) + Math.abs(box.hz * (ax * s + az * c));
      const mid = ax * box.x + az * box.z;
      return [mid - r, mid + r];
    };
    const A = proj(a, ca, sa), B = proj(b, cb, sb);
    if (A[1] + margin <= B[0] || B[1] + margin <= A[0]) return false;
  }
  return true;
}
function pointBoxDistance(px, pz, b) {
  const c = Math.cos(b.yaw), s = Math.sin(b.yaw), dx = px - b.x, dz = pz - b.z;
  const lx = dx * c - dz * s, lz = dx * s + dz * c;
  return Math.hypot(Math.max(0, Math.abs(lx) - b.hx), Math.max(0, Math.abs(lz) - b.hz));
}

// ---- real placement footprints (client parity) ------------------------------
// Mirrors client/stages/13-deployables.js (SLEEPING_BAG_SPEC / TOOL_CUPBOARD_SPEC
// from the shared DEPLOYABLE_DIMS, CHEST_SPECS, FURNACE_WIDTH/HEIGHT and the
// 1.42 x 0.09 door panel). The authoritative bot body/furniture clip checks use
// these exact footprints and vertical bands, never a bounding radius or a
// flattened |dy| test.
const DEPLOY_SPECS = Object.freeze({
  sleeping_bag: Object.freeze({ shape: 'box', width: gameRules.DEPLOYABLE_DIMS.sleeping_bag.width, depth: gameRules.DEPLOYABLE_DIMS.sleeping_bag.depth, height: gameRules.DEPLOYABLE_DIMS.sleeping_bag.height }),
  tool_cupboard: Object.freeze({ shape: 'box', width: gameRules.DEPLOYABLE_DIMS.tool_cupboard.width, depth: gameRules.DEPLOYABLE_DIMS.tool_cupboard.depth, height: gameRules.DEPLOYABLE_DIMS.tool_cupboard.height }),
  chest: Object.freeze({ shape: 'box', width: 1.50, depth: 0.84, height: 0.84 }),
  small_chest: Object.freeze({ shape: 'box', width: 1.00, depth: 0.58, height: 0.56 }),
  furnace: Object.freeze({ shape: 'circle', radius: 0.46, width: 1.00, depth: 0.92, height: 1.405 }),
  door: Object.freeze({ shape: 'box', width: 1.42, depth: 0.09, height: 2.04, baseOffset: 0.03 }),
  metal_door: Object.freeze({ shape: 'box', width: 1.42, depth: 0.09, height: 2.04, baseOffset: 0.03 }),
  armored_door: Object.freeze({ shape: 'box', width: 1.42, depth: 0.09, height: 2.04, baseOffset: 0.03 }),
});
function deploySpec(type) { return DEPLOY_SPECS[type] || null; }
// ---- real deployable footprints of a slot (dense-bank validation) -----------
// Each non-door type a furniture slot accepts is checked at the slot's pose
// with its REAL placement footprint (DEPLOY_SPECS: the same circle/box shapes
// the client collides and ActionRuntime._placeSolidConflict validates): a
// circle for a furnace, an oriented box for chest/small_chest/sleeping_bag/
// tool_cupboard. A slot may share its access tile with other slots as long as
// every accepted footprint fits inside the tile and the footprints do not
// overlap each other.
function furnitureRealShapes(slot) {
  const out = [];
  if (!slot || !slot.pose || !Array.isArray(slot.accepts)) return out;
  const x = Number(slot.pose.x), z = Number(slot.pose.z), yaw = Number(slot.pose.yaw) || 0;
  if (![x, z, yaw].every(Number.isFinite)) return out;
  for (const t of slot.accepts) {
    if (t === 'door' || t === 'metal_door' || t === 'armored_door') continue;
    const sp = DEPLOY_SPECS[t];
    if (!sp) continue;
    if (sp.shape === 'circle') out.push({ type: t, shape: 'circle', x, z, r: sp.radius });
    else out.push({ type: t, shape: 'box', box: { x, z, yaw, hx: sp.width / 2, hz: sp.depth / 2 } });
  }
  return out;
}
// Does a real footprint stay inside the tile's inner wall faces (+-INNER_HALF
// around the tile centre)? This is the conservative form of _preparePlace's
// support containment: inside the 0.25 m wall ring, not merely on the slab.
function shapeInsideTile(shape, cx, cz, half = INNER_HALF) {
  if (!shape) return false;
  const eps = 1e-6;
  if (shape.shape === 'circle') return Math.abs(shape.x - cx) + shape.r <= half + eps && Math.abs(shape.z - cz) + shape.r <= half + eps;
  for (const [px, pz] of boxCorners(shape.box)) if (Math.abs(px - cx) > half + eps || Math.abs(pz - cz) > half + eps) return false;
  return true;
}
// Real-footprint overlap between two accepted deployable shapes. The small
// positive margin mirrors the clearance the placement action demands (box-vs-
// box 3 cm there, 2 cm for every pair here), so a flush-but-clear packed bank
// validates while touching/overlapping pieces are rejected.
function furnitureShapesOverlap(a, b, margin = 0.02) {
  if (a.shape === 'circle' && b.shape === 'circle') return Math.hypot(a.x - b.x, a.z - b.z) < a.r + b.r + margin - 1e-5;
  if (a.shape === 'circle') return circleHitsOrientedBox(a.x, a.z, a.r, b.box, margin);
  if (b.shape === 'circle') return circleHitsOrientedBox(b.x, b.z, b.r, a.box, margin);
  return boxesOverlap(a.box, b.box, margin);
}
function orientedFootprint(x, z, yaw, width, depth) {
  const cs = Math.cos(yaw), sn = Math.sin(yaw), hx = width / 2, hz = depth / 2;
  return [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]].map(([lx, lz]) => [x + lx * cs + lz * sn, z - lx * sn + lz * cs]);
}
function pointSegDistXZ(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  let t = l2 > 1e-12 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}
// Circle (body / furnace collider) against an oriented footprint box.
function circleHitsOrientedBox(cx, cz, r, box, margin = 0) {
  const cs = Math.cos(box.yaw), sn = Math.sin(box.yaw), dx = cx - box.x, dz = cz - box.z;
  const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
  const qx = Math.max(-box.hx, Math.min(box.hx, lx)), qz = Math.max(-box.hz, Math.min(box.hz, lz));
  const ex = lx - qx, ez = lz - qz, rr = r + margin;
  return ex * ex + ez * ez < rr * rr - 1e-5;
}
function circleOverlapsPoly(cx, cz, r, poly) {
  if (!Array.isArray(poly) || poly.length < 3) return false;
  if (pointInPoly(cx, cz, poly)) return true;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    if (pointSegDistXZ(cx, cz, a[0], a[1], b[0], b[1]) < r - 1e-5) return true;
  }
  return false;
}
// Client convex-polygon SAT (strict interpenetration; touching neighbours are
// allowed). Used for furniture-vs-wall/tree polish and stair footprints.
function convexPolysOverlap(A, B, eps = 1e-3) {
  if (!Array.isArray(A) || !Array.isArray(B) || A.length < 3 || B.length < 3) return false;
  let minPen = Infinity;
  for (const poly of [A, B]) {
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k], b = poly[(k + 1) % poly.length], ex = b[0] - a[0], ez = b[1] - a[1];
      const nl = Math.hypot(ex, ez) || 1, nx = ez / nl, nz = -ex / nl;
      let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
      for (const p of A) { const d = p[0] * nx + p[1] * nz; if (d < minA) minA = d; if (d > maxA) maxA = d; }
      for (const p of B) { const d = p[0] * nx + p[1] * nz; if (d < minB) minB = d; if (d > maxB) maxB = d; }
      if (maxA < minB - eps || maxB < minA - eps) return false;
      minPen = Math.min(minPen, Math.min(maxA, maxB) - Math.max(minA, minB));
    }
  }
  return minPen > eps;
}
// Monotone-chain convex hull (used as the stance-avoid polygon for L/U stairs,
// whose real footprint is several rectangles).
function convexHull(points) {
  const pts = (Array.isArray(points) ? points : []).filter((p) => Array.isArray(p) && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1]))).map((p) => [Number(p[0]), Number(p[1])]);
  if (pts.length < 3) return pts.slice();
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 1e-12) lower.pop(); lower.push(p); }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 1e-12) upper.pop(); upper.push(p); }
  lower.pop(); upper.pop();
  return lower.concat(upper);
}

// ---- per-crew sleeping bag poses -------------------------------------------
// The blueprint itself only reserves the one rest slot it was validated with.
// A crew of N living bots needs N real sleeping bags, so ConstructionRuntime
// asks for N - (reserved rest slots) extra poses. They are chosen from the same
// blueprint geometry and obey the client's furniture rules: the whole 0.95 x 1.9
// bag footprint must be supported by one foundation/floor/roof, it must not
// clip walls/stairs/other furniture, and it must not overlap another bag or a
// blueprint deployable. Priority: free ground-storey foundations/floors first
// (closest to the tile centre), then single-storey roofs (placed from the
// ground by the worker). Any remaining bags are placed on the ground outside
// the footprint by ConstructionRuntime.
function planCrewBagPoses(blueprint, count) {
  const need = Math.max(0, Math.floor(Number(count) || 0));
  const out = [];
  if (!need || !blueprint || !Array.isArray(blueprint.parts) || !Array.isArray(blueprint.slots)) return out;
  const bag = DEPLOY_SPECS.sleeping_bag;
  const INSET = 0.012;
  const occupied = [];
  for (const s of blueprint.slots) {
    if (!s || !s.required || !s.pose || !Array.isArray(s.accepts)) continue;
    const t = s.accepts[0], sp = DEPLOY_SPECS[t];
    if (t === 'door' || !sp) continue;
    const base = Number(s.pose.base) || 0;
    if (sp.shape === 'circle') occupied.push({ shape: 'circle', base, height: sp.height, x: Number(s.pose.x), z: Number(s.pose.z), r: sp.radius });
    else occupied.push({ shape: 'box', base, height: sp.height, box: { x: Number(s.pose.x), z: Number(s.pose.z), yaw: Number(s.pose.yaw) || 0, hx: sp.width / 2, hz: sp.depth / 2 } });
  }
  const solids = [];
  for (const p of blueprint.parts) {
    if (!p || !p.d) continue;
    const d = p.d;
    let polys = null, band = null;
    if (p.role === 'foundation') { polys = [d.poly]; band = [Number.isFinite(Number(d.bottom)) ? Number(d.bottom) : -FOUNDATION_DEPTH, Number(d.top) || 0]; }
    else if (p.role === 'wall' || p.role === 'half_wall') { polys = [d.poly]; band = [Number(d.base) || 0, Number(d.top) || WALL_H]; }
    else if (p.role === 'slab') { polys = [d.poly]; band = [(Number(d.top) || 0) - FLOOR_T, Number(d.top) || 0]; }
    else if (p.role === 'stairs') { polys = Array.isArray(d.polys) && d.polys.length ? d.polys : null; band = [Number(d.base) || 0, Number.isFinite(Number(d.maxY)) ? Number(d.maxY) : (Number(d.base) || 0) + WALL_H]; }
    if (polys && polys.every((q) => Array.isArray(q) && q.length >= 3)) solids.push({ polys, band });
  }
  // Doorway keep-out corridors for extra crew bags on GENERATED bases: an
  // extra bag dropped on the entry tile (which has no required furniture) would
  // sit in the doorway and block every bot from entering. Reserve a 1.8 m wide
  // corridor through each real door (both sides, 1.6 m deep, same storey). The
  // compact template's explicit poses already leave a tested aisle, so it is
  // left untouched.
  const doorKeepOuts = [];
  if (blueprint.style !== 'compact' && blueprint.style !== 'hut') {
    for (const slot of blueprint.slots) {
      if (!slot || !slot.pose || !Array.isArray(slot.accepts) || !slot.accepts.includes('door')) continue;
      const host = blueprint.parts.find((p) => p.id === slot.pose.hostPartId);
      if (!host || !host.grid || !Number.isInteger(host.grid.edge)) continue;
      const [dc, dr] = NEXT_EDGE[host.grid.edge], nx = dc, nz = -dr;
      doorKeepOuts.push({ base: Number(slot.pose.base) || 0,
        box: { x: Number(slot.pose.x), z: Number(slot.pose.z), yaw: Math.atan2(nx, nz), hx: 0.9, hz: 1.6 } });
    }
  }
  const hosts = [];
  for (const p of blueprint.parts) {
    if (!p || !p.d || !Array.isArray(p.d.poly)) continue;
    if (p.role === 'foundation') hosts.push({ part: p, rank: 0, top: Number(p.d.top) || 0, poly: p.d.poly });
    else if (p.role === 'slab' && p.slabRole === 'floor') hosts.push({ part: p, rank: 1, top: Number(p.d.top) || 0, poly: p.d.poly });
    // Only single-storey roofs: a ground-level bot can reach a top 3 m above
    // its floor within the shared 8 m placement reach, and no stair route is
    // needed. Taller roofs would be out of reach from below.
    else if (p.role === 'slab' && p.slabRole === 'roof' && Number(p.d.top) <= WALL_H + 1e-9) hosts.push({ part: p, rank: 2, top: Number(p.d.top) || 0, poly: p.d.poly });
  }
  hosts.sort((a, b) => a.rank - b.rank || (a.part.nid || 0) - (b.part.nid || 0));
  const fits = (x, z, yaw, host) => {
    const full = orientedFootprint(x, z, yaw, bag.width, bag.depth);
    for (const pt of full) if (!pointInPoly(pt[0], pt[1], host.poly)) return false;
    const base = host.top, top = base + bag.height;
    const box = { x, z, yaw, hx: bag.width / 2, hz: bag.depth / 2 };
    for (const k of doorKeepOuts) { if (Math.abs(base - k.base) <= 0.01 && boxesOverlap(box, k.box, 0.04)) return false; }
    const inner = orientedFootprint(x, z, yaw, bag.width - 2 * INSET, bag.depth - 2 * INSET);
    for (const s of solids) {
      if (s.band[1] <= base + 0.002 || s.band[0] >= top - 0.002) continue;
      for (const poly of s.polys) if (convexPolysOverlap(inner, poly)) return false;
    }
    for (const o of occupied) {
      if (o.base >= top - 0.002 || o.base + o.height <= base + 0.002) continue;
      if (o.shape === 'box' && boxesOverlap(box, o.box, 0.04)) return false;
      if (o.shape === 'circle' && circleHitsOrientedBox(o.x, o.z, o.r, box, 0.04)) return false;
    }
    return true;
  };
  const candidates = [];
  for (const host of hosts) {
    const xs = host.poly.map((q) => q[0]), zs = host.poly.map((q) => q[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
    const centre = host.part.d.cx !== undefined ? [Number(host.part.d.cx), Number(host.part.d.cz)] : [Number(host.part.d.x) || 0, Number(host.part.d.z) || 0];
    const hostList = [];
    const hw = bag.width / 2, hd = bag.depth / 2, eps = 1e-6;
    const step = 0.1;
    for (let xi = Math.ceil((minX + hw) / step - eps); xi * step <= maxX - hw + eps; xi++) {
      const x = Math.round(xi * step * 1000) / 1000;
      for (let zi = Math.ceil((minZ + 0.1) / step - eps); zi * step <= maxZ - 0.1 + eps; zi++) {
        const z = Math.round(zi * step * 1000) / 1000;
        for (let yi = 0; yi < 4; yi++) {
          const yaw = yi === 0 ? 0 : yi === 1 ? Math.PI / 2 : yi === 2 ? Math.PI : -Math.PI / 2;
          if (!fits(x, z, yaw, host)) continue;
          hostList.push({ x, z, yaw, hostPartId: host.part.id, base: host.top, roof: host.rank === 2,
            _d: Math.hypot(x - centre[0], z - centre[1]) + Math.abs(yi - (yi === 3 ? 1 : yi)) * 0.02 });
        }
      }
    }
    hostList.sort((a, b) => a._d - b._d || a.x - b.x || a.z - b.z || a.yaw - b.yaw);
    for (const h of hostList) candidates.push(h);
  }
  const chosen = [];
  for (const c of candidates) {
    if (chosen.length >= need) break;
    const box = { x: c.x, z: c.z, yaw: c.yaw, hx: bag.width / 2, hz: bag.depth / 2 };
    let bad = false;
    for (const q of chosen) {
      if (Math.abs(q.base - c.base) >= bag.height) continue;
      if (boxesOverlap(box, { x: q.x, z: q.z, yaw: q.yaw, hx: bag.width / 2, hz: bag.depth / 2 }, 0.04)) { bad = true; break; }
    }
    if (bad) continue;
    chosen.push({ x: c.x, z: c.z, yaw: c.yaw, base: c.base, hostPartId: c.hostPartId, roof: c.roof });
  }
  return chosen.map((q) => ({ pose: { x: q.x, z: q.z, base: q.base, yaw: q.yaw }, hostPartId: q.hostPartId, roof: q.roof }));
}

function generateCompactBlueprint(seed) {
  const parts = [], slots = [];
  const cells = [[0, 0], [1, 0]]; // tile A, tile B side by side along +X
  const foundations = {};
  for (const [c, r] of cells) {
    const x = c * CELL, z = -(r + 0.5) * CELL, poly = foundationPoly('foundation_sq', x, z, 0);
    const f = { id: 'foundation:' + cellId(c, r), role: 'foundation', type: 'foundation_sq', storey: 0, room: 'structure', grid: { cell: [c, r] }, support: null,
      d: { type: 'foundation_sq', x, z, cx: x, cz: z, yaw: 0, poly, top: 0, bottom: -FOUNDATION_DEPTH, minY: -FOUNDATION_DEPTH, maxY: 0 } };
    parts.push(f); foundations[c + ',' + r] = f;
  }
  parts.forEach((p) => { p.nid = parts.indexOf(p) + 1; });
  // Perimeter walls: every exterior edge except the shared interior edge
  // (A +X / B -X), which stays an open doorwayless passage. The main door is
  // the only doorway: tile A's +Z (front) edge.
  const exterior = [[0, 0, 0], [0, 0, 2], [0, 0, 3], [1, 0, 0], [1, 0, 2], [1, 0, 1]];
  let doorHost = null;
  for (const [c, r, e] of exterior) {
    const host = foundations[c + ',' + r], E = polyEdges(host.d.poly)[e];
    const type = c === 0 && r === 0 && e === 2 ? 'wall_doorway' : 'wall';
    const p = { id: `wall:0:${cellId(c, r)}:e${e}`, role: 'wall', type, storey: 0, room: 'structure', grid: { cell: [c, r], edge: e },
      support: { partId: host.id, kind: 'edge', edge: e }, boundary: true,
      d: { type, fid: host.nid, e, mid: E.mid.slice(), cx: E.mid[0], cz: E.mid[1], yaw: E.wallYaw, base: 0, top: WALL_H,
        poly: edgeRect(E.mid, E.wallYaw), minY: 0, maxY: WALL_H } };
    parts.push(p);
    if (type === 'wall_doorway') doorHost = p;
  }
  // Two flat roof slabs at the shared upper level (top = 3 m).
  for (const [c, r] of cells) {
    const host = foundations[c + ',' + r], x = c * CELL, z = -(r + 0.5) * CELL;
    parts.push({ id: 'roof:1:' + cellId(c, r), role: 'slab', slabRole: 'roof', type: 'floor_sq', storey: 1, room: 'roof', grid: { cell: [c, r] },
      support: { partId: host.id, kind: 'foundation' },
      d: { type: 'floor_sq', x, z, cx: x, cz: z, yaw: 0, top: WALL_H, minY: WALL_H - FLOOR_T, maxY: WALL_H, poly: foundationPoly('foundation_sq', x, z, 0), fid: host.nid } });
  }
  parts.forEach((p, i) => { p.nid = i + 1; });
  slots.push({ id: 'door-main', category: 'entrance', required: true, initial: 'installed', accepts: ['door'], role: 'main_door', entranceId: 'main',
    pose: { hostPartId: doorHost.id, x: doorHost.d.cx, z: doorHost.d.cz, base: 0, yaw: doorHost.d.yaw }, footprint: { radius: FURNITURE_RADIUS.door }, access: null });
  const fa = foundations['0,0'], fb = foundations['1,0'];
  slots.push({ id: 'sleeping-bag-required-1', category: 'rest', required: true, initial: 'installed', accepts: ['sleeping_bag'], role: 'rest', entranceId: null,
    pose: { hostPartId: fa.id, ...COMPACT_POSES.bag, base: 0 }, footprint: { radius: FURNITURE_RADIUS.sleeping_bag }, access: { storey: 0, cell: [0, 0], local: { x: 0.2, z: -1.7 } } });
  slots.push({ id: 'chest-required-1', category: 'storage', required: true, initial: 'installed', accepts: ['small_chest'], role: 'storage', entranceId: null,
    pose: { hostPartId: fa.id, ...COMPACT_POSES.chest, base: 0 }, footprint: { radius: FURNITURE_RADIUS.chest }, access: { storey: 0, cell: [0, 0], local: { x: 0.8, z: -1.7 } } });
  slots.push({ id: 'furnace-required-1', category: 'utility', required: true, initial: 'installed', accepts: ['furnace'], role: 'workshop', entranceId: null,
    pose: { hostPartId: fb.id, ...COMPACT_POSES.furnace, base: 0 }, footprint: { radius: FURNITURE_RADIUS.furnace }, access: { storey: 0, cell: [1, 0], local: { x: 2.6, z: -1.3 } } });
  slots.push({ id: 'tool-cupboard-required-1', category: 'protection', required: true, initial: 'installed', accepts: ['tool_cupboard'], role: 'protection', entranceId: null,
    pose: { hostPartId: fb.id, ...COMPACT_POSES.cupboard, base: 0 }, footprint: { radius: FURNITURE_RADIUS.tool_cupboard }, access: { storey: 0, cell: [1, 0], local: { x: 2.8, z: -1.5 } } });
  const expansionPorts = [];
  for (const p of parts) {
    if (p.role !== 'wall' || p.type === 'wall_doorway') continue;
    const [dc, dr] = NEXT_EDGE[p.grid.edge];
    expansionPorts.push({ id: 'port-' + (expansionPorts.length + 1), storey: 0, wallPartId: p.id, insideCell: p.grid.cell.slice(), edge: p.grid.edge,
      outsideCell: [p.grid.cell[0] + dc, p.grid.cell[1] + dr], width: CELL, reserved: true });
  }
  return { schema: BLUEPRINT_SCHEMA, version: BLUEPRINT_VERSION, seed, style: 'compact', shape: 'bunk-1x2', title: 'Compact bunk', layout: COMPACT_LAYOUT,
    grid: { unit: CELL, origin: 'centre of the main entrance threshold at ground-floor top level', right: '+X', front: '+Z', up: '+Y' },
    storeys: 1, footprint: { minX: -1.5, maxX: 4.5, minZ: -3, maxZ: 0, width: 6, depth: 3 }, bounds: { minX: -1.5, maxX: 4.5, minY: 0, maxY: WALL_H, minZ: -3, maxZ: 0 },
    parts, slots,
    entrances: [{ id: 'main', kind: 'door', storey: 0, outerSlotId: 'door-main', innerSlotId: null, chamber: null, outsideNormal: [0, 1] }],
    spaces: [{ id: 'space-1-living-l0', role: 'living', storey: 0, cells: [[0, 0], [1, 0]] }],
    expansionPorts,
    rules: { realPiecesOnly: true, sealedStoreys: true, doorsOpenForRoutes: true, optionalSlotsValidatedWhenFull: true,
      entryStanceLocal: { ...COMPACT_ENTRY_STANCE }, interiorStanceLocal: { ...COMPACT_INTERIOR_STANCE }, minimumFootprint: '1x2' } };
}

function validateCompactBlueprint(blueprint) {
  const errors = [];
  let expected;
  try { expected = generateCompactBlueprint(blueprint.seed); } catch (e) { return { ok: false, errors: ['bad compact blueprint'], stats: null }; }
  if (JSON.stringify(expected) !== JSON.stringify(blueprint)) errors.push('compact 1x2 geometry, supports, descriptors or required slot poses do not match the supported template');
  let stability = null;
  if (!errors.length) {
    stability = stabilityReport(blueprint);
    for (const row of stability) if (!(row.stability > 0)) errors.push('unstable piece ' + row.id + ' (' + row.stability + '%)');
    const slot = (id) => expected.slots.find((s) => s.id === id);
    const boxes = [
      { id: 'sleeping bag', slotId: 'sleeping-bag-required-1', box: deployBox('sleeping_bag', slot('sleeping-bag-required-1').pose.x, slot('sleeping-bag-required-1').pose.z, slot('sleeping-bag-required-1').pose.yaw) },
      { id: 'small chest', slotId: 'chest-required-1', box: deployBox('small_chest', slot('chest-required-1').pose.x, slot('chest-required-1').pose.z, slot('chest-required-1').pose.yaw) },
      { id: 'furnace', slotId: 'furnace-required-1', box: deployBox('furnace', slot('furnace-required-1').pose.x, slot('furnace-required-1').pose.z, slot('furnace-required-1').pose.yaw) },
      { id: 'tool cupboard', slotId: 'tool-cupboard-required-1', box: deployBox('tool_cupboard', slot('tool-cupboard-required-1').pose.x, slot('tool-cupboard-required-1').pose.z, slot('tool-cupboard-required-1').pose.yaw) },
    ];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (boxesOverlap(boxes[i].box, boxes[j].box, 0.02)) errors.push(boxes[i].id + ' and ' + boxes[j].id + ' collide');
    // Every piece must fit inside the shared interior (wall inner faces):
    // x in [-1.375, 4.375], z in [-2.875, -0.125].
    for (const it of boxes) for (const [px, pz] of boxCorners(it.box)) {
      if (px < -1.375 - 1e-6 || px > 4.375 + 1e-6 || pz < -2.875 - 1e-6 || pz > -0.125 + 1e-6) { errors.push(it.id + ' does not fit inside the room walls'); break; }
    }
    // Tool Cupboard: whole 1.15 x 0.70 footprint inside foundation B's slab at base 0.
    const cub = boxes[3].box;
    if (!boxCorners(cub).every(([px, pz]) => px >= 1.5 - 1e-6 && px <= 4.5 + 1e-6 && pz >= -3 - 1e-6 && pz <= 0 + 1e-6)) errors.push('tool cupboard footprint is not wholly on its foundation');
    const clearOf = (pt) => Math.min(...boxes.map((it) => pointBoxDistance(pt.x, pt.z, it.box)));
    const entry = expected.rules.entryStanceLocal, inside = expected.rules.interiorStanceLocal;
    if (Math.abs(entry.x) > 0.15 || !(entry.z > 0 && entry.z < 0.8)) errors.push('entry stance is not centred at the door threshold');
    if (clearOf(inside) < 0.6) errors.push('interior entry stance is blocked by furniture (' + clearOf(inside).toFixed(2) + ' m)');
    // Body-radius grid reachability: 0.25 m body + 0.28 m nav clearance around
    // every deployable; the interior entry stance must reach every slot's
    // declared approach point through free floor.
    const GRID = { x0: -1.2, z0: -0.3, step: 0.2, cols: 28, rows: 13 }, BODY = 0.25 + 0.28;
    const free = (x, z) => x >= -1.375 && x <= 4.375 && z >= -2.875 && z <= -0.125 && boxes.every((it) => pointBoxDistance(x, z, it.box) >= BODY - 1e-9);
    const idx = (i, j) => j * GRID.cols + i;
    const nodeAt = (i, j) => ({ x: GRID.x0 + i * GRID.step, z: GRID.z0 - j * GRID.step });
    const nearestNode = (pt) => {
      const i = Math.max(0, Math.min(GRID.cols - 1, Math.round((pt.x - GRID.x0) / GRID.step)));
      const j = Math.max(0, Math.min(GRID.rows - 1, Math.round((GRID.z0 - pt.z) / GRID.step)));
      return { i, j, ...nodeAt(i, j) };
    };
    const start = nearestNode(inside);
    if (!free(start.x, start.z)) errors.push('interior entry stance grid node is blocked');
    else if (!errors.length) {
      const seen = new Set([idx(start.i, start.j)]), queue = [[start.i, start.j]];
      while (queue.length) {
        const [i, j] = queue.pop();
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ni = i + di, nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= GRID.cols || nj >= GRID.rows || seen.has(idx(ni, nj))) continue;
          const p = nodeAt(ni, nj);
          if (!free(p.x, p.z)) continue;
          seen.add(idx(ni, nj)); queue.push([ni, nj]);
        }
      }
      for (const it of boxes) {
        const ap = slot(it.slotId).access.local;
        const n = nearestNode(ap);
        if (pointBoxDistance(ap.x, ap.z, it.box) < BODY - 1e-9 || Math.hypot(n.x - ap.x, n.z - ap.z) > 0.151 || !seen.has(idx(n.i, n.j))) {
          errors.push('slot ' + it.slotId + ' has no reachable approach tile clear of furniture');
        }
      }
    }
  }
  const counts = { foundations: 0, walls: 0, halfWalls: 0, doorways: 0, floors: 0, roofs: 0, stairs: 0, windows: 0 };
  for (const p of expected.parts) {
    if (p.type === 'foundation_sq') counts.foundations++;
    if (FULL_WALL_TYPES.has(p.type)) { counts.walls++; if (p.type === 'wall_doorway') counts.doorways++; if (p.type === 'wall_window') counts.windows++; }
    if (HALF_WALL_TYPES.has(p.type)) counts.halfWalls++;
    if (FLOOR_TYPES.has(p.type)) { if (p.slabRole === 'floor') counts.floors++; else counts.roofs++; }
  }
  const required = expected.slots.filter((s) => s.required), optional = expected.slots.filter((s) => !s.required);
  const rt = (t) => required.filter((s) => s.accepts.includes(t)).length;
  const stats = { ok: errors.length === 0, style: 'compact', shape: 'bunk-1x2', storeys: 1, parts: expected.parts.length, doors: rt('door'), entrances: 1, airlocks: 0,
    required: { doors: rt('door'), furnaces: rt('furnace'), chests: rt('chest') + rt('small_chest'), sleepingBags: rt('sleeping_bag'), toolCupboards: rt('tool_cupboard'), total: required.length },
    optional: optional.length, optionalStorage: 0, optionalUtility: 0, tiles: counts.foundations, counts,
    minimumStability: stability ? Math.min(...stability.filter((r) => r.type !== 'foundation_sq').map((r) => r.stability)) : null };
  return { ok: errors.length === 0, errors, stats };
}

// The generation wrapper retries its own random choices (never the seed) if a
// candidate is not structurally sound or cannot fit its required furniture.
function generateBlueprint(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  let style = typeof opts.style === 'string' ? opts.style.toLowerCase() : 'auto';
  if (!STYLES.includes(style)) throw new Error('Unknown base style "' + style + '". Use ' + STYLES.join(', ') + '.');
  const rawSeed = opts.seed === undefined || opts.seed === null || opts.seed === '' ? String(Date.now()) + ':' + Math.random() : String(opts.seed);
  if (rawSeed.length > 80) throw new Error('Seed is too long (maximum 80 characters).');
  // Crew the base is generated for: drives the required furnace count (>= 2,
  // scaling with the crew, clamped to the footprint). /basegen and the tests
  // call without it (crew 1 -> 2 furnaces).
  const crewSize = Math.max(1, Math.min(16, Math.floor(Number(opts.crewSize) || 1)));
  if (style === 'hut') return generateHutBlueprint(rawSeed);
  if (style === 'compact') return generateCompactBlueprint(rawSeed);
  const rng = makeRng(seedHash(rawSeed));
  const chosen = style === 'auto' ? chooseStyle(rng) : style;
  let lastError = null;
  for (let attempt = 0; attempt < 240; attempt++) {
    try {
      const made = buildCandidate(chosen, rng, crewSize);
      const blueprint = made.blueprint;
      blueprint.seed = rawSeed;
      // Set after validation so stable ids and equality do not depend on its
      // text. A copy is returned so callers cannot mutate generator state.
      return clone(blueprint);
    } catch (e) { lastError = e; }
  }
  throw new Error('Could not generate a valid ' + chosen + ' base for this seed: ' + (lastError && lastError.message || 'unknown'));
}

// ---- route and furniture checking ------------------------------------------
// A conservative tile walk model: every ordinary tile is either free or fully
// reserved by furniture; walls close edges, doorways are passable only when
// their real door is open, and a staircase connects its lower entry approach
// tile to the adjacent upper floor tile where its last flight exits. The seat
// tile itself is a real stairwell opening in the upper floor. This is intentionally
// stricter than continuous geometry: clear whole tiles stay clear when the
// real navigation mesh is built.
const ROLE_DELTA = NEXT_EDGE;
// edge index -> world x/z direction; grid row is -z.
function edgeOut(e) { return NEXT_EDGE[e]; } // [dc, dr] because row grows along -z as edge0, +x edge1, +z row-1 edge2, -x edge3

function furnitureIssues(draft) {
  // `draft` is the generator's internal working form. Public validation uses
  // blueprintFurnitureIssues below with the same algorithm.
  const { A, N, stairs, slots } = draft;
  const errors = [];
  const blocked = new Set();
  for (const slot of slots) if (slot.access) blocked.add(slot.access.storey + ':' + cellKey(slot.access.cell[0], slot.access.cell[1]));
  // Nodes are ordinary free floor tiles; outbound stair seats are not floor
  // nodes on their lower storey (their low entry neighbour is the entrance).
  const nodes = new Set();
  for (let l = 0; l < N; l++) for (const key of A[l]) {
    const [c, r] = parseCellKey(key);
    if (stairs.some((s) => s.from === l && s.seat[0] === c && s.seat[1] === r)) continue;
    if (stairs.some((s) => s.to === l && s.seat[0] === c && s.seat[1] === r)) continue; // open stairwell
    if (blocked.has(l + ':' + key)) continue;
    nodes.add(l + ':' + key);
  }
  const adj = new Map();
  const link = (a, b) => { if (!nodes.has(a) || !nodes.has(b)) return; if (!adj.has(a)) adj.set(a, []); if (!adj.has(b)) adj.set(b, []); adj.get(a).push(b); adj.get(b).push(a); };
  const levelOf = typeof draft.levelOf === 'function' ? draft.levelOf : () => 0;
  for (let l = 0; l < N; l++) for (const key of A[l]) {
    const id = l + ':' + key; if (!nodes.has(id)) continue;
    const [c, r] = parseCellKey(key);
    for (const e of [1, 2]) { // only +x and +z to list each pair once
      const [dc, dr] = ROLE_DELTA[e], nk = cellKey(c + dc, r + dr);
      if (!inSet(A[l], c + dc, r + dr)) continue;
      // A foundation level change is a 1.5 m step, not walkable floor: tiles
      // on different levels are separate regions (a step wall seals the edge).
      if (levelOf(c, r) !== levelOf(c + dc, r + dr)) continue;
      // A wall record may live on either side for a partition; find it.
      const w1 = draft.wallMap.get(l + '|' + cellKey(c, r) + '|' + e);
      const w2 = draft.wallMap.get(l + '|' + nk + '|' + (e + 2) % 4);
      const w = w1 || w2;
      if (w && w.type !== 'wall_doorway') continue;
      link(id, l + ':' + nk);
    }
  }
  for (const s of stairs) {
    const lower = s.from + ':' + cellKey(s.n[0], s.n[1]);
    const upper = s.to + ':' + cellKey(s.exit[0], s.exit[1]);
    if (!nodes.has(lower)) errors.push('stair low entry is blocked at storey ' + s.from);
    if (!nodes.has(upper)) errors.push('stair upper exit tile is blocked or missing at storey ' + s.to);
    link(lower, upper);
  }
  // Every free interior node must be reachable from an exterior doorway. On a
  // flat layout this is the old "one connected component" rule; a stepped
  // layout has one component per level-region and each needs its own exterior
  // entrance, which is exactly what multi-source BFS enforces.
  const starts = [];
  if (nodes.size) {
    for (const w of draft.wallMap.values()) {
      if (w.type !== 'wall_doorway') continue;
      const boundary = w.part ? !!w.part.boundary : !!w.boundary;
      if (!boundary || w.level >= N) continue;
      const here = w.level + ':' + cellKey(w.cell[0], w.cell[1]);
      if (nodes.has(here) && !starts.includes(here)) starts.push(here);
    }
    if (!starts.length) starts.push(nodes.values().next().value);
  }
  if (!starts.length) return ['no reachable interior'];
  const reachable = new Set(starts), queue = starts.slice();
  while (queue.length) { const cur = queue.pop(); for (const nx of adj.get(cur) || []) if (!reachable.has(nx)) { reachable.add(nx); queue.push(nx); } }
  if (reachable.size !== nodes.size) errors.push('walkable area is disconnected (' + reachable.size + '/' + nodes.size + ' tiles reachable)');
  // Every real doorway must open onto reachable walking space. An exterior
  // door needs a reachable interior tile behind it. An interior doorway needs
  // reachable tiles on both sides while its door is open. This catches a
  // furniture spot placed in front of an entrance even though the remaining
  // interior is still one connected component.
  for (const w of draft.wallMap.values()) {
    if (w.type !== 'wall_doorway') continue;
    const here = w.level + ':' + cellKey(w.cell[0], w.cell[1]);
    const boundary = w.part ? !!w.part.boundary : !!w.boundary;
    if (boundary) {
      if (!reachable.has(here)) errors.push('entrance doorway ' + cellKey(w.cell[0], w.cell[1]) + ' storey ' + w.level + ' has no reachable inside tile');
    } else {
      const [dc, dr] = NEXT_EDGE[w.edge], there = w.level + ':' + cellKey(w.cell[0] + dc, w.cell[1] + dr);
      if (!reachable.has(here) || !reachable.has(there)) errors.push('interior doorway ' + cellKey(w.cell[0], w.cell[1]) + ' storey ' + w.level + ' is blocked on one side');
    }
  }
  // Every furniture slot must be usable from an open adjacent tile on the
  // same storey. Because entire reserved tiles are blocked, this also holds
  // for every mixture of optional spots, not only all-filled.
  for (const slot of slots) {
    if (!slot.access) continue;
    const l = slot.access.storey, [c, r] = slot.access.cell;
    let usable = false;
    for (const [dc, dr] of Object.values(ROLE_DELTA)) {
      const nk = cellKey(c + dc, r + dr), nid = l + ':' + nk;
      if (!nodes.has(nid) || !reachable.has(nid)) continue;
      // Side must not be a solid wall. An unwalled adjacency is open; an open
      // doorway is also possible but furniture next to a doorway is avoided by
      // the generator's protected cells.
      const e = (dc === 1 ? 1 : dc === -1 ? 3 : dr === 1 ? 0 : 2);
      const w = draft.wallMap.get(l + '|' + cellKey(c, r) + '|' + e) || draft.wallMap.get(l + '|' + nk + '|' + (e + 2) % 4);
      if (!w || w.type === 'wall_doorway') { usable = true; break; }
    }
    if (!usable) errors.push('slot ' + slot.id + ' has no reachable approach tile');
  }
  return errors;
}

// ---- public structural validation ------------------------------------------
function descriptorRefsOk(p, parts) {
  const index = (id) => parts.findIndex((q) => q.id === id) + 1;
  for (const key of ['fid', 'sup', 'snapFloor']) {
    if (p.d[key] === undefined) continue;
    const target = parts[p.d[key] - 1];
    if (!target) return false;
    if (key === 'fid' && p.support.partId !== target.id) return false;
    if (key === 'sup' && p.support.partId !== target.id) return false;
    if (key === 'snapFloor' && p.support.partId !== target.id) return false;
  }
  return true;
}

// Two footprints share a real boundary edge (not just a single corner): sample
// an edge's midpoint and both endpoints and require two of them on the other
// polygon's boundary. Used by stepped adjacency, validation and stability.
function shareEdgeBoundary(a, b) {
  if (!a || !b || a.length < 3 || b.length < 3) return false;
  for (let k = 0; k < a.length; k++) {
    const va = a[k], vb = a[(k + 1) % a.length];
    let hits = 0;
    for (const q of [[(va[0] + vb[0]) / 2, (va[1] + vb[1]) / 2], va, vb]) {
      let dmin = Infinity;
      for (let j = 0; j < b.length; j++) { const p = b[j], r = b[(j + 1) % b.length], ex = r[0] - p[0], ez = r[1] - p[1], l2 = ex * ex + ez * ez || 1; let t = ((q[0] - p[0]) * ex + (q[1] - p[1]) * ez) / l2; t = Math.max(0, Math.min(1, t)); dmin = Math.min(dmin, Math.hypot(q[0] - p[0] - t * ex, q[1] - p[1] - t * ez)); }
      if (dmin <= 0.07) hits++;
    }
    if (hits >= 2) return true;
  }
  return false;
}

// Same resistor-network stability model as the client's structural stability
// check. A blueprint must stand on its own, not merely pass inventory checks.
function stabilityReport(blueprint) {
  const parts = blueprint.parts, n = parts.length;
  // Half Wall shares the full wall's link/load contract (client stage 11 and
  // the generator use the same numbers so blueprint stability == in-game).
  const link = { wall: .95, wall_window: .90, wall_doorway: .88, half_wall: .95, floor_sq: .90, floor_tri: .80, stairs: .85, l_stairs: .82, u_stairs: .80 };
  const load = { wall: .05, wall_window: .055, wall_doorway: .06, half_wall: .050, floor_sq: .024, floor_tri: .012, stairs: .055, l_stairs: .065, u_stairs: .075 };
  const adj = Array.from({ length: n }, () => new Map());
  const addEdge = (i, j, g) => { if (i === j || i < 0 || j < 0 || i >= n || j >= n || !(g > 0)) return; if (!adj[i].has(j) || adj[i].get(j) < g) { adj[i].set(j, g); adj[j].set(i, g); } };
  for (let i = 0; i < n; i++) for (const ref of [parts[i].d.sup, parts[i].d.fid, parts[i].d.snapFloor]) {
    if (ref == null) continue; const j = indexByNid(parts, ref);
    if (j !== null) addEdge(i, j, Math.min(link[parts[i].type] || 1, link[parts[j].type] || 1));
  }
  // Client ties every two floor-family slabs sharing a real boundary edge (at
  // the same height: stepped roofs on different foundations do not tie).
  for (let i = 0; i < n; i++) { const a = parts[i]; if (!FLOOR_TYPES.has(a.type) || !a.d.poly) continue;
    for (let j = i + 1; j < n; j++) { const b = parts[j]; if (!FLOOR_TYPES.has(b.type) || !b.d.poly) continue;
      if (Math.abs(a.d.maxY - b.d.maxY) > 0.06) continue; if (shareEdgeBoundary(a.d.poly, b.d.poly)) addEdge(i, j, Math.min(link[a.type] || 1, link[b.type] || 1) * 0.96);
    }
  }
  const V = new Float64Array(n); for (let i = 0; i < n; i++) V[i] = parts[i].type === 'foundation_sq' || parts[i].type === 'foundation_tri' ? 100 : 45;
  const maxIter = Math.max(800, Math.min(6000, n * 60));
  for (let it = 0; it < maxIter; it++) { let biggest = 0; for (let i = 0; i < n; i++) { const p = parts[i], src = p.type === 'foundation_sq' || p.type === 'foundation_tri'; let sum = src ? 20 * 100 : 0, den = src ? 20 : (load[p.type] || .055); for (const [j, g] of adj[i]) { sum += g * V[j]; den += g; } const nv = den > 0 ? sum / den : 0; const delta = Math.abs(nv - V[i]); if (delta > biggest) biggest = delta; V[i] = nv; } if (biggest < 1e-6) break; }
  return parts.map((p, i) => ({ id: p.id, type: p.type, voltage: V[i], stability: p.type === 'foundation_sq' || p.type === 'foundation_tri' ? 100 : Math.round(Math.max(-9999, ((V[i] - 25) / 75) * 100) * 10) / 10 }));
}
function indexByNid(parts, nid) { return Number.isInteger(nid) && nid >= 1 && nid <= parts.length ? nid - 1 : null; }

function validateBlueprint(blueprint) {
  const errors = [];
  const err = (s) => { if (errors.length < 40) errors.push(s); };
  if (!blueprint || typeof blueprint !== 'object' || Array.isArray(blueprint)) return { ok: false, errors: ['not a blueprint object'], stats: null };
  if (blueprint.schema !== BLUEPRINT_SCHEMA) err('wrong schema');
  // v1 = pre-retrofit legacy (readable for inspection/restore); v2 = current
  // bot blueprint with the required Sleeping Bag + Tool Cupboard and >=1x2.
  if (blueprint.version !== BLUEPRINT_VERSION && blueprint.version !== LEGACY_BLUEPRINT_VERSION) err('unsupported version');
  else if (blueprint.version === LEGACY_BLUEPRINT_VERSION && blueprint.layout !== HUT_LAYOUT) {
    // Old generated v1 bases are accepted as legacy, but must never be
    // mistaken for a current bot target (isBotEligibleBlueprint checks this).
  }
  if (blueprint.layout === HUT_LAYOUT) return validateSingleRoomHut(blueprint);
  if (blueprint.layout === COMPACT_LAYOUT) return validateCompactBlueprint(blueprint);
  const legacyV1 = blueprint.version === LEGACY_BLUEPRINT_VERSION;
  const N = blueprint.storeys;
  if (!Number.isInteger(N) || N < 1 || N > 3) return { ok: false, errors: ['storeys must be 1..3'], stats: null };
  if (!Array.isArray(blueprint.parts) || !blueprint.parts.length || !Array.isArray(blueprint.slots)) return { ok: false, errors: ['parts/slots missing'], stats: null };
  if (blueprint.parts.length > MAX_PARTS) err('too many parts');
  const parts = blueprint.parts, slots = blueprint.slots;
  // Optional half-wall step levels (`blueprint.levels.foundation`: part id ->
  // integer k; foundation top = k * 1.5 m relative to the placement baseY).
  // Absent = the original flat template (every tile level 0).
  const levelMap = blueprint.levels && blueprint.levels.foundation && typeof blueprint.levels.foundation === 'object' ? blueprint.levels.foundation : null;
  const stepped = !!levelMap;
  const levelOfCell = (c, r) => {
    if (!levelMap) return 0;
    const k = Number(levelMap['foundation:' + cellId(c, r)]);
    return Number.isFinite(k) ? k : 0;
  };
  const baseOfCell = (c, r) => levelOfCell(c, r) * FOUNDATION_STEP;
  if (blueprint.levels !== undefined && !stepped) err('blueprint.levels must carry a foundation level map');
  if (stepped) {
    const fIds = parts.filter((p) => p && (p.type === 'foundation_sq' || p.type === 'foundation_tri')).map((p) => p.id);
    for (const id of fIds) if (!Object.prototype.hasOwnProperty.call(levelMap, id)) err('foundation level missing for ' + id);
    for (const id of Object.keys(levelMap)) if (!fIds.includes(id)) err('blueprint level names a non-foundation ' + id);
    const ks = Object.values(levelMap).map(Number);
    if (!ks.every((k) => Number.isInteger(k)) || !ks.length || Math.min(...ks) !== 0) err('foundation levels must be integers with minimum 0');
    if (blueprint.levels.step !== undefined && !near(Number(blueprint.levels.step), FOUNDATION_STEP)) err('blueprint.levels.step must be ' + FOUNDATION_STEP);
  }
  const idSet = new Set(), nidSet = new Set();
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p || typeof p !== 'object') { err('bad part at ' + i); continue; }
    if (typeof p.id !== 'string' || idSet.has(p.id)) err('duplicate or missing part id'); idSet.add(p.id);
    if (p.nid !== i + 1 || nidSet.has(p.nid)) err('bad nid for ' + p.id); nidSet.add(p.nid);
    if (!PIECE_TYPES.has(p.type)) err('unknown piece type ' + p.type);
    if (!p.d || p.d.type !== p.type) err('descriptor/type mismatch for ' + p.id);
    if (!p.d || !Array.isArray(p.d.poly) && !Array.isArray(p.d.polys)) err('descriptor footprint missing for ' + p.id);
  }
  const byId = new Map(parts.map((p) => [p.id, p]));
  const refsOk = (p, expectedType, expectedKind) => {
    const s = p.support;
    if (!s || !byId.has(s.partId)) { err('missing support for ' + p.id); return false; }
    const host = byId.get(s.partId);
    if (host.nid >= p.nid) err('support is not earlier than ' + p.id);
    if (!descriptorRefsOk(p, parts)) err('descriptor references do not match support for ' + p.id);
    if (expectedType && host.type !== expectedType) err('wrong support type for ' + p.id);
    if (expectedKind && s.kind !== expectedKind) err('wrong support kind for ' + p.id);
    return true;
  };
  // Reconstruct the tile model from the structural parts, checking each
  // family's required fields and supports along the way.
  const slabs = Array.from({ length: N + 1 }, () => new Map());
  const floors = Array.from({ length: N }, () => new Set());
  const walls = Array.from({ length: N }, () => new Map());
  const halfWallParts = [];
  const halfWallKeys = new Set();
  const stairs = [];
  // Open stairwells are the seat tiles of staircases arriving at a storey.
  // Those tiles have no slab and are not floor nodes.
  const openings = Array.from({ length: N + 1 }, () => new Set());
  for (const p of parts) if (p && (p.type === 'l_stairs' || p.type === 'u_stairs') && Number.isInteger(p.toStorey) && p.toStorey >= 1 && p.toStorey <= N && p.grid && Array.isArray(p.grid.cell))
    addCell(openings[p.toStorey], p.grid.cell[0], p.grid.cell[1]);
  for (const p of parts) {
    if (!p.grid || !Array.isArray(p.grid.cell) || p.grid.cell.length !== 2 || !p.grid.cell.every(Number.isInteger)) { err('bad grid cell for ' + p.id); continue; }
    const [c, r] = p.grid.cell, d = p.d;
    if (p.type === 'foundation_sq') {
      if (p.role !== 'foundation' || p.storey !== 0) err('bad foundation role for ' + p.id);
      if (p.support !== null) err('foundation must not have a support for ' + p.id);
      if (!near(d.x, c * CELL) || !near(d.z, -(r + 0.5) * CELL) || !near(d.cx, d.x) || !near(d.cz, d.z) || !near(d.yaw, 0)) err('foundation transform mismatch for ' + p.id);
      if (!baseCheck(d.poly, foundationPoly('foundation_sq', d.x, d.z, 0))) err('foundation footprint mismatch for ' + p.id);
      if (stepped && !Object.prototype.hasOwnProperty.call(levelMap, p.id)) err('foundation level missing for ' + p.id);
      {
        const fTop = stepped ? baseOfCell(c, r) : 0;
        if (!near(d.top, fTop) || !near(d.maxY, fTop) || !near(d.bottom, d.minY) || !(d.bottom < d.top)) err('foundation heights bad for ' + p.id);
        else if (stepped && !near(d.bottom, fTop - FOUNDATION_DEPTH)) err('stepped foundation skirt depth bad for ' + p.id);
      }
      if (inSet(floors[0], c, r) || ([...slabs[0].values()].some((q) => q.grid.cell[0] === c && q.grid.cell[1] === r))) err('duplicate ground tile ' + c + ',' + r);
      addCell(floors[0], c, r); slabs[0].set(cellKey(c, r), p);
    } else if (FLOOR_TYPES.has(p.type)) {
      if (p.role !== 'slab' || !Number.isInteger(p.storey) || p.storey < 1 || p.storey > N) { err('bad slab role/storey for ' + p.id); continue; }
      const l = p.storey;
      if (!near(d.x, c * CELL) || !near(d.z, -(r + 0.5) * CELL) || !near(d.cx, d.x) || !near(d.cz, d.z) || !near(d.yaw, 0)) err('slab transform mismatch for ' + p.id);
      if (!baseCheck(d.poly, foundationPoly('foundation_sq', d.x, d.z, 0))) err('slab footprint mismatch for ' + p.id);
      { const slabTop = baseOfCell(c, r) + l * WALL_H; if (!near(d.top, slabTop) || !near(d.maxY, d.top) || !near(d.minY, d.top - FLOOR_T)) err('slab height bad for ' + p.id); }
      if (l === 1) refsOk(p, 'foundation_sq', 'foundation');
      else { refsOk(p, undefined, 'wall_top_anchor'); if (!FULL_WALL_TYPES.has(byId.get(p.support.partId).type) || byId.get(p.support.partId).storey !== l - 1) err('slab anchor must be a wall of the storey below for ' + p.id); }
      if (p.role !== 'slab' || !['floor', 'roof'].includes(p.slabRole)) err('bad slabRole for ' + p.id);
      if (p.slabRole === 'floor') { if (l >= N) err('extra floor role above top for ' + p.id); else addCell(floors[l], c, r); }
      if (l < N && openings[l].has(cellKey(c, r))) err('stairwell opening is covered by a slab at level ' + l + ' ' + c + ',' + r);
      if (slabs[l].has(cellKey(c, r))) err('duplicate slab at level ' + l + ' ' + c + ',' + r);
      slabs[l].set(cellKey(c, r), p);
    } else if (HALF_WALL_TYPES.has(p.type)) {
      // Half Wall parapet/railing: a 1.5 m wall-family piece hosted on an edge
      // of a foundation (storey 0) or a floor/roof slab (storey l), never a
      // full wall, never a doorway and never sealing a room. Its roof-edge
      // placement is outer-perimeter checked after the tile model is rebuilt.
      const l = p.storey;
      if (p.role !== 'half_wall') err('bad half wall role for ' + p.id);
      if (!Number.isInteger(l) || l < 0 || l > N) { err('bad half wall storey for ' + p.id); continue; }
      if (p.boundary === true) err('half wall cannot be a boundary wall for ' + p.id);
      if (!Number.isInteger(p.grid.edge) || p.grid.edge < 0 || p.grid.edge > 3) { err('bad half wall edge for ' + p.id); continue; }
      const e = p.grid.edge, key = l + '|' + c + ',' + r + '|' + e;
      if (halfWallKeys.has(key)) err('duplicate half wall on one edge for ' + p.id);
      halfWallKeys.add(key);
      const sup = p.support;
      if (!sup || !byId.has(sup.partId) || sup.kind !== 'edge' || sup.edge !== e) { err('half wall support wrong for ' + p.id); continue; }
      const host = byId.get(sup.partId);
      // Edge host: the foundation at storey 0 or the floor/roof slab at this
      // storey (the generated roof parapet). Wall-top stacks are not part of
      // the generated blueprint model and are refused here.
      const hostType = l === 0 ? 'foundation_sq' : 'floor_sq';
      if (host.type !== hostType || host.storey !== l) { err('half wall must be hosted on a ' + hostType + ' edge at its storey for ' + p.id); continue; }
      if (l === 0) { if (d.fid !== host.nid || d.sup !== undefined) err('ground half wall descriptor reference bad for ' + p.id); }
      else { if (d.sup !== host.nid || d.fid !== undefined) err('slab half wall descriptor reference bad for ' + p.id); }
      const base = baseOfCell(c, r) + l * WALL_H, top = base + HALF_WALL_H;
      const E = polyEdges(foundationPoly('foundation_sq', c * CELL, -(r + 0.5) * CELL, 0))[e];
      if (!near(d.e, e) || !near(d.cx, E.mid[0]) || !near(d.cz, E.mid[1]) || !near(d.yaw, E.wallYaw) || !near(d.base, base) || !near(d.top, top) || !near(d.minY, base) || !near(d.maxY, top)) err('half wall transform/heights bad for ' + p.id);
      if (!Array.isArray(d.mid) || !near(d.mid[0], E.mid[0]) || !near(d.mid[1], E.mid[1])) err('half wall midpoint bad for ' + p.id);
      if (!baseCheck(d.poly, edgeRect(E.mid, E.wallYaw))) err('half wall footprint bad for ' + p.id);
      if (l > 0 && slabs[l].get(cellKey(c, r)) !== host) err('half wall host is not the slab at its cell for ' + p.id);
      if (l === 0 && slabs[0].get(cellKey(c, r)) !== host) err('half wall host is not the foundation at its cell for ' + p.id);
      if (walls[l] && walls[l].has(c + ',' + r + '|' + e)) err('half wall occupies a full wall edge for ' + p.id);
      halfWallParts.push(p);
    } else if (FULL_WALL_TYPES.has(p.type)) {
      const l = p.storey; if (!Number.isInteger(l) || l < 0 || l >= N) { err('bad wall storey for ' + p.id); continue; }
      if (!Number.isInteger(p.grid.edge) || p.grid.edge < 0 || p.grid.edge > 3) { err('bad wall edge for ' + p.id); continue; }
      const e = p.grid.edge;
      if (!inSet(floors[l], c, r) && !(l < N && openings[l].has(cellKey(c, r)))) err('wall not on a floor tile for ' + p.id);
      const sup = p.support; if (!sup || !byId.has(sup.partId) || sup.kind !== 'edge' || sup.edge !== e) { err('wall support wrong for ' + p.id); continue; }
      if (l === 0) { if (byId.get(sup.partId).type !== 'foundation_sq' || d.fid !== byId.get(sup.partId).nid || d.sup !== undefined) err('ground wall must be on its foundation for ' + p.id); }
      else { if (!FLOOR_TYPES.has(byId.get(sup.partId).type) || byId.get(sup.partId).storey !== l || d.sup !== byId.get(sup.partId).nid || d.fid !== undefined) err('upper wall must sit on its floor for ' + p.id); }
      const base = baseOfCell(c, r) + l * WALL_H;
      // The host footprint must actually be this tile's edge at this level.
      const E = polyEdges(foundationPoly('foundation_sq', c * CELL, -(r + 0.5) * CELL, 0))[e];
      if (!near(d.cx, E.mid[0]) || !near(d.cz, E.mid[1]) || !near(d.yaw, E.wallYaw) || !near(d.base, base) || !near(d.top, base + WALL_H) || !near(d.minY, base) || !near(d.maxY, base + WALL_H)) err('wall transform/heights bad for ' + p.id);
      if (!near(d.mid[0], E.mid[0]) || !near(d.mid[1], E.mid[1])) err('wall midpoint bad for ' + p.id);
      if (!baseCheck(d.poly, edgeRect(E.mid, E.wallYaw))) err('wall footprint bad for ' + p.id);
      if (!descriptorRefsOk(p, parts)) err('wall descriptor reference bad for ' + p.id);
      walls[l].set(c + ',' + r + '|' + e, p);
    } else if (p.type === 'l_stairs' || p.type === 'u_stairs') {
      const l = p.storey;
      if (l < 0 || l >= N - 1 || p.toStorey !== l + 1 || p.role !== 'stairs') { err('bad stair storey for ' + p.id); continue; }
      if (!['l_stairs', 'u_stairs'].includes(p.type)) { err('bad stair type'); continue; }
      const sup = p.support; if (!sup || sup.kind !== 'top' || !byId.has(sup.partId) || d.sup !== byId.get(sup.partId).nid) { err('stair support bad for ' + p.id); continue; }
      const hp = byId.get(sup.partId);
      if (l === 0 ? hp.type !== 'foundation_sq' : (hp.type !== 'floor_sq' || hp.storey !== l || hp.slabRole !== 'floor')) err('stair support is not its lower walking surface for ' + p.id);
      if (![0, Math.PI / 2, Math.PI, Math.PI * 1.5].some((q) => near(p.yaw, q, 1e-6)) || !near(d.yaw, p.yaw)) err('stair yaw must be a quarter turn for ' + p.id);
      const sBase = baseOfCell(c, r) + l * WALL_H;
      if (!near(d.base, sBase) || !near(d.maxY, sBase + WALL_H) || !near(d.minY, d.base) || d.n !== LADDER_RISERS || !near(d.rise, ST_RISE) || !near(d.tread, ST_TREAD)) err('stair height parameters bad for ' + p.id);
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const poly of d.polys || []) for (const [x, z] of poly) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
      const cx = c * CELL, cz = -(r + 0.5) * CELL;
      if (minX < cx - CELL / 2 - 1e-4 || maxX > cx + CELL / 2 + 1e-4 || minZ < cz - CELL / 2 - 1e-4 || maxZ > cz + CELL / 2 + 1e-4) err('stair footprint leaves its support tile for ' + p.id);
      if (!Array.isArray(d.treads) || d.treads.length !== LADDER_RISERS || !d.land) err('stair layout missing for ' + p.id);
      if (!near(Math.max(...d.treads.map((t) => t.top)), sBase + WALL_H, 1e-6)) err('stair top tread height bad for ' + p.id);
      if (!near(d.land.top, sBase + WALL_H / 2, 1e-6)) err('stair landing height bad for ' + p.id);
      stairs.push(p);
    } else err('unsupported part ' + p.type);
  }
  // Cross-check the reconstructed model and the structural relationships.
  const A = Array.from({ length: N }, (_, l) => new Set([...floors[l], ...(l < N ? openings[l] : [])]));
  for (let l = 0; l < N; l++) {
    if (!A[l].size) err('storey ' + l + ' has no floor');
    for (const key of floors[l]) { const [c, r] = parseCellKey(key); if (!slabs[l].has(key)) err('floor tile without slab ' + l + ':' + key); }
    for (const key of openings[l]) if (floors[l].has(key) || slabs[l].has(key)) err('stairwell must be an open hole without slab at level ' + l + ':' + key);
  }
  // Every tile of storey l-1 is covered by a walking floor or roof, except the
  // deliberate open stairwell through which a staircase arrives.
  for (let l = 1; l <= N; l++) for (const key of A[l - 1]) {
    const slab = slabs[l].get(key);
    if (l < N && openings[l].has(key)) { if (slab) err('stairwell opening must have no slab at level ' + l + ':' + key); continue; }
    if (!slab) { err('uncovered tile at level ' + l + ':' + key); continue; }
    if (l < N && (slab.slabRole === 'floor') !== A[l].has(key)) err('slab floor/roof role mismatch at ' + key + ' level ' + l);
    if (l === N && slab.slabRole !== 'roof') err('top slab must be roof at ' + key);
  }
  for (let l = 1; l < N; l++) for (const key of A[l]) if (!A[l - 1].has(key)) err('upper floor without support below ' + key);
  // A staircase occupies its tile, is entered from one adjacent lower tile and
  // exits onto an adjacent UPPER floor tile. Its arrival tile is an open shaft
  // surrounded by floor, so the storey's walls can seat on real slabs.
  for (const p of stairs) {
    const seat = p.grid.cell, key = cellKey(seat[0], seat[1]), l = p.storey, to = p.toStorey;
    if (!A[to].has(key) || !openings[to].has(key) || floors[to].has(key)) err('stair arrival tile is not an open stairwell for ' + p.id);
    if (!Object.values(NEXT_EDGE).every(([dc, dr]) => inSet(A[to], seat[0] + dc, seat[1] + dr))) err('stairwell must be surrounded by upper-storey floor for ' + p.id);
    const entry = stairEntryCell(seat, p.yaw), exit = stairExitCell(seat, p.type, p.yaw);
    if (!Array.isArray(p.entryCell) || p.entryCell[0] !== entry[0] || p.entryCell[1] !== entry[1]) err('stair entryCell does not match its facing for ' + p.id);
    if (!Array.isArray(p.exitCell) || p.exitCell[0] !== exit[0] || p.exitCell[1] !== exit[1]) err('stair exitCell does not match its top tread for ' + p.id);
    if (!inSet(floors[l], entry[0], entry[1]) || inSet(openings[l], entry[0], entry[1])) err('stair lower entry is not ordinary reachable floor for ' + p.id);
    if (!inSet(floors[to], exit[0], exit[1]) || inSet(openings[to], exit[0], exit[1]) || (exit[0] === seat[0] && exit[1] === seat[1])) err('stair top exit has no adjacent upper floor slab for ' + p.id);
  }
  // Half Wall parapets are OPEN-AIR railings on the OUTER perimeter: the edge
  // they sit on must be exposed at their storey (no slab/roof/foundation tile
  // beyond it) and it must not coincide with a full wall socket.
  for (const p of halfWallParts) {
    const [c, r] = p.grid.cell, e = p.grid.edge, l = p.storey, [dc, dr] = NEXT_EDGE[e];
    if (slabs[l].has(cellKey(c + dc, r + dr))) err('half wall must sit on an outer footprint edge for ' + p.id);
    if (l === 0 && inSet(floors[0], c + dc, r + dr)) err('ground half wall must sit on an outer footprint edge for ' + p.id);
    if (walls[l] && walls[l].has((c + dc) + ',' + (r + dr) + '|' + ((e + 2) % 4))) err('half wall overlaps the other side of a full wall edge for ' + p.id);
  }
  // Boundary walls seal every enclosed tile, except real doorways. Doorways
  // may only occur where a real door is installed, and partitions may not
  // accidentally open an edge.
  const slotIds = new Set();
  const realShapesBySlot = new Map();
  for (const s of slots) {
    if (!s || typeof s.id !== 'string' || slotIds.has(s.id)) { err('duplicate/missing slot id'); continue; } slotIds.add(s.id);
    if (!['entrance', 'storage', 'utility', 'rest', 'protection'].includes(s.category)) err('bad slot category ' + s.id);
    if (typeof s.required !== 'boolean' || s.initial !== (s.required ? 'installed' : 'empty')) err('bad slot initial state ' + s.id);
    if (!Array.isArray(s.accepts) || !s.accepts.length || s.accepts.some((t) => !DEPLOY_TYPES.has(t))) err('bad accepted deployables for ' + s.id);
    if (!s.pose || !byId.has(s.pose.hostPartId)) { err('slot host missing for ' + s.id); continue; }
    const host = byId.get(s.pose.hostPartId);
    if (s.accepts.includes('door')) {
      if (s.accepts.length !== 1 || host.type !== 'wall_doorway' || s.category !== 'entrance' || !s.required) err('door slot must fill a doorway and be required: ' + s.id);
      if (!near(s.pose.x, host.d.cx) || !near(s.pose.z, host.d.cz) || !near(s.pose.base, host.d.base) || !near(s.pose.yaw, host.d.yaw)) err('door pose not aligned to doorway for ' + s.id);
    } else {
      if (!['storage', 'utility', 'rest', 'protection'].includes(s.category) || !s.access || !Array.isArray(s.access.cell)) err('bad furniture slot ' + s.id);
      if (host.type !== 'foundation_sq' && !(host.type === 'floor_sq' && host.slabRole === 'floor')) err('furniture host not a walking surface for ' + s.id);
      if (s.category === 'utility' && (!s.accepts.every((t) => t === 'furnace') || s.access.storey !== 0)) err('utility slot accepts only furnaces on ground floor: ' + s.id);
      if (s.category === 'storage' && !s.accepts.every((t) => STORAGE_KINDS.includes(t))) err('storage slot accepts wrong kind: ' + s.id);
      if (s.category === 'rest' && !s.accepts.every((t) => REST_KINDS.includes(t))) err('rest slot accepts only sleeping bags: ' + s.id);
      if (s.category === 'protection' && (!s.accepts.every((t) => PROTECTION_KINDS.includes(t)) || s.access.storey !== 0)) err('protection slot accepts only a ground-floor tool cupboard: ' + s.id);
      const [c, r] = s.access.cell, level = s.access.storey;
      const tileCx = c * CELL, tileCz = -(r + 0.5) * CELL;
      const poseX = Number(s.pose.x), poseZ = Number(s.pose.z), poseYaw = Number(s.pose.yaw) || 0;
      if (!inSet(floors[level], c, r) || host.storey !== level || host.grid.cell[0] !== c || host.grid.cell[1] !== r || !near(s.pose.base, baseOfCell(c, r) + level * WALL_H)) err('furniture pose is not on its floor tile for ' + s.id);
      if (![poseX, poseZ, poseYaw].every(Number.isFinite)) err('furniture pose is not finite for ' + s.id);
      const radius = Math.max(...s.accepts.map((k) => FURNITURE_RADIUS[k] || 0));
      if (!near(s.footprint.radius, radius)) err('furniture reserved radius is not the largest accepted footprint for ' + s.id);
      // The reserved radius stays within one tile; the real geometry check
      // below decides whether the actual pose fits (shared tiles are allowed).
      if (radius > CELL / 2) err('furniture footprint exceeds reserved tile for ' + s.id);
      // Explicit / shared-tile poses: multiple slots may share an access tile,
      // but every accepted deployable's REAL footprint must sit inside the
      // tile's inner wall faces (+-1.375 m). Legacy whole-tile centre poses
      // pass the same test, so old v2 saves and optional spots stay valid.
      const shapes = furnitureRealShapes(s);
      if (!shapes.length) err('furniture slot has no real footprint for ' + s.id);
      for (const sh of shapes) if (!shapeInsideTile(sh, tileCx, tileCz)) err('furniture footprint leaves its tile for ' + s.id + ' (' + sh.type + ')');
      realShapesBySlot.set(s, shapes);
    }
  }
  // Furniture-vs-furniture real-footprint overlap. Generated banks share a
  // tile; pieces on the same storey sit at the same base height, so compare
  // every accepted real shape of every pair on that storey (furniture on
  // different storeys is 3 m apart vertically and never overlaps).
  {
    const furnitureSlots = slots.filter((s) => s && s.pose && s.access && Array.isArray(s.access.cell) && !s.accepts.includes('door'));
    for (let i = 0; i < furnitureSlots.length; i++) for (let j = i + 1; j < furnitureSlots.length; j++) {
      const a = furnitureSlots[i], b = furnitureSlots[j];
      if (a.access.storey !== b.access.storey) continue;
      const sa = realShapesBySlot.get(a) || furnitureRealShapes(a), sb = realShapesBySlot.get(b) || furnitureRealShapes(b);
      let hit = false;
      for (const x of sa) for (const y of sb) if (furnitureShapesOverlap(x, y)) { hit = true; break; }
      if (hit) err('furniture slots overlap their real footprints: ' + a.id + ' / ' + b.id);
    }
  }
  const required = slots.filter((s) => s.required);
  const optional = slots.filter((s) => !s.required);
  const requiredTypes = (t) => required.filter((s) => s.accepts.includes(t)).length;
  if (requiredTypes('door') < 1) err('at least one required door is needed');
  if (requiredTypes('furnace') < 1) err('at least one required furnace is needed');
  if (requiredTypes('chest') + requiredTypes('small_chest') < 1) err('at least one required chest is needed');
  // Generated multi-tile bases declare rules.multiFurnace and must really
  // REQUIRE >= 2 furnaces; optional spots cannot satisfy the requirement. Old
  // v2 saves without the flag (and v1 legacy bases) still validate unchanged.
  if (!legacyV1 && blueprint.rules && blueprint.rules.multiFurnace === true && requiredTypes('furnace') < MIN_REQUIRED_FURNACES) {
    err('a generated multi-furnace base must have at least ' + MIN_REQUIRED_FURNACES + ' required furnaces');
  }
  if (!legacyV1) {
    if (requiredTypes('sleeping_bag') < 1) err('at least one required sleeping bag is needed');
    if (requiredTypes('tool_cupboard') < 1) err('at least one required tool cupboard is needed');
    if (parts.filter((p) => p && (p.type === 'foundation_sq' || p.type === 'foundation_tri')).length < 2) err('a bot blueprint needs at least 2 ground tiles (1x2, 6 m x 3 m)');
  }
  for (const s of optional) if (s.accepts.includes('door')) err('optional doors are not supported');
  // Every wall_doorway has exactly one installed door. Every door has a doorway.
  let doorwayCount = 0;
  for (let l = 0; l < N; l++) for (const [key, w] of walls[l].entries()) {
    const [c, r, e] = key.replace('|', ',').split(',').map(Number);
    if (w.type === 'wall_doorway') {
      doorwayCount++; const m = slots.filter((s) => s.accepts.includes('door') && s.pose.hostPartId === w.id); if (m.length !== 1) err('doorway must have exactly one door: ' + w.id);
    }
  }
  for (let l = 0; l < N; l++) for (const key of A[l]) {
    const [c, r] = parseCellKey(key);
    for (let e = 0; e < 4; e++) {
      const [dc, dr] = NEXT_EDGE[e], nc = c + dc, nr = r + dr;
      const own = walls[l].get(c + ',' + r + '|' + e);
      const other = walls[l].get(nc + ',' + nr + '|' + ((e + 2) % 4));
      const neighborInside = inSet(A[l], nc, nr);
      if (!own && !other && !neighborInside) { err('unsealed edge on storey ' + l + ' tile ' + c + ',' + r + ' edge ' + e); continue; }
      if (own && other) err('two wall pieces on one edge at storey ' + l + ' ' + c + ',' + r + ' edge ' + e);
      const w = own || other;
      // A half-wall step between two ground tiles MUST be sealed by a full
      // "step wall" hosted on the LOWER tile: it starts at the lower slab top
      // and rises one full wall height (upper top + 1.5 m, i.e. >= +1.4 m above
      // the upper floor). That keeps both rooms enclosed (the lower room's
      // wall ring at the step edge starts at its own floor) and forbids a
      // doorway straddling a 1.5 m step. Checked before the open-interior
      // skip, so a removed/missing step wall is always rejected.
      if (stepped && l === 0 && neighborInside && levelOfCell(c, r) !== levelOfCell(nc, nr)) {
        const [lc, lr, le] = levelOfCell(c, r) < levelOfCell(nc, nr) ? [c, r, e] : [nc, nr, (e + 2) % 4];
        const sw = walls[0].get(lc + ',' + lr + '|' + le);
        const lowBase = baseOfCell(lc, lr), highBase = lowBase + FOUNDATION_STEP;
        if (!sw) err('missing step wall between levels at ' + c + ',' + r + ' edge ' + e);
        else if (sw.type === 'wall_doorway' || !near(sw.d.base, lowBase) || sw.d.top < highBase + 1.4 - 1e-6) err('step wall must start at the lower top and rise above the upper floor: ' + sw.id);
      }
      if (!w) continue; // open interior edge: a doorwayless passage is intended
      if (!neighborInside && w.type !== 'wall_doorway' && own && !own.boundary) err('partition marks boundary wrong ' + w.id);
      if (!neighborInside && own && !own.boundary) err('exterior wall not marked boundary ' + w.id);
      if (neighborInside && own && own.boundary) err('interior wall wrongly marked boundary ' + w.id);
      if (neighborInside && !own && other) { /* partition recorded on neighbour: valid */ }
    }
  }
  for (const s of required.filter((s) => s.accepts.includes('door'))) { const host = byId.get(s.pose.hostPartId); if (!host || host.type !== 'wall_doorway') err('required door host is not doorway: ' + s.id); }
  if (doorwayCount !== requiredTypes('door')) err('doorways and required doors do not match');
  // Adjacent ground foundations (sharing an edge) may differ by at most ONE
  // half-wall step (1.5 m), so every join is placeable by the snapped step
  // rule; larger jumps need intermediate foundations.
  if (stepped) {
    const groundParts = parts.filter((p) => p && p.role === 'foundation');
    for (let i = 0; i < groundParts.length; i++) for (let j = i + 1; j < groundParts.length; j++) {
      if (!shareEdgeBoundary(groundParts[i].d.poly, groundParts[j].d.poly)) continue;
      const ka = levelOfCell(groundParts[i].grid.cell[0], groundParts[i].grid.cell[1]);
      const kb = levelOfCell(groundParts[j].grid.cell[0], groundParts[j].grid.cell[1]);
      if (Math.abs(ka - kb) > 1) err('adjacent foundations step more than one half-wall level: ' + groundParts[i].id + ' / ' + groundParts[j].id);
    }
  }

  // Entrances metadata must name real outside door(s), and an airlock must
  // have both distinct doors around a real chamber.
  const entranceIds = new Set();
  if (!Array.isArray(blueprint.entrances) || !blueprint.entrances.length) err('at least one entrance is needed');
  else for (const en of blueprint.entrances) {
    if (!en || typeof en.id !== 'string' || entranceIds.has(en.id)) { err('bad entrance id'); continue; } entranceIds.add(en.id);
    const outer = slots.find((s) => s.id === en.outerSlotId), inner = en.innerSlotId ? slots.find((s) => s.id === en.innerSlotId) : null;
    if (!outer || !outer.required || !outer.accepts.includes('door')) { err('entrance outer door missing ' + en.id); continue; }
    const host = byId.get(outer.pose.hostPartId); if (!host || host.storey !== 0) err('entrance is not on ground storey ' + en.id);
    const [dc, dr] = edgeOut(host.grid.edge), neighbor = [host.grid.cell[0] + dc, host.grid.cell[1] + dr];
    if (inSet(floors[0], neighbor[0], neighbor[1])) {
      // It could be an interior door into another room; the entrance's wall
      // is only exterior when the neighbour tile has no floor/ceiling. We
      // distinguish exterior by checking the wall's boundary flag.
      if (host.boundary !== true) err('entrance door is not in an exterior wall ' + en.id);
    } else if (host.boundary !== true) err('entrance door boundary flag missing ' + en.id);
    if (en.kind === 'airlock') {
      if (!inner || !inner.required || inner.id === outer.id || !inner.accepts.includes('door')) err('airlock must have two distinct required doors ' + en.id);
      if (!en.chamber || !Array.isArray(en.chamber.cells) || !en.chamber.cells.length) err('airlock chamber missing ' + en.id);
      else for (const cell of en.chamber.cells) if (!inSet(floors[0], cell[0], cell[1])) err('airlock chamber outside floor ' + en.id);
      if (inner) { const ih = byId.get(inner.pose.hostPartId); if (!ih || ih.storey !== 0 || ih.boundary === true) err('airlock inner door must be interior ' + en.id); }
      if (en.chamber && en.chamber.cells && host && inner) {
        // Outer and inner doorways both touch the chamber; no third path is needed here.
        const touches = (door) => { const h = byId.get(door.pose.hostPartId), [c, r] = h.grid.cell; return en.chamber.cells.some(([cc, rr]) => cc === c && rr === r); };
        if (!touches(outer) || !touches(inner)) err('airlock doors do not both meet chamber ' + en.id);
      }
    } else if (en.kind === 'door') { /* direct */ } else err('bad entrance kind ' + en.id);
  }
  for (const s of required.filter((s) => s.accepts.includes('door'))) {
    const host = byId.get(s.pose.hostPartId);
    if (!host || !blueprint.entrances || !blueprint.entrances.some((e) => e.outerSlotId === s.id || e.innerSlotId === s.id)) err('every interior/exterior doorway should belong to an entrance plan: ' + s.id);
  }

  // Route validation uses the public structural model.
  const draft = { A, N, levelOf: levelOfCell, stairs: stairs.map((p) => ({ from: p.storey, to: p.toStorey, seat: p.grid.cell.slice(), n: (p.entryCell || []).slice(), exit: (p.exitCell || []).slice() })), wallMap: new Map(), slots };
  // Rebuild wallMap with host part ids so access checks can reject solid sides.
  for (let l = 0; l < N; l++) for (const [key, w] of walls[l].entries()) { const [c, r, e] = key.replace('|', ',').split(',').map(Number); const rec = { level: l, cell: [c, r], edge: e, type: w.type, part: w }; draft.wallMap.set(l + '|' + c + ',' + r + '|' + e, rec); }
  // A doorway missing its door is not an open passage. furnitureIssues only
  // checks tile access; remove doors from the draft's open-door assumption by
  // rejecting tampering above (every doorway must have exactly one door).
  for (const e of furnitureIssues(draft)) err(e);

  // Verify stair low-entry cells are real ordinary tiles on the lower storey.
  for (const s of draft.stairs) {
    if (!s.n || s.n.length !== 2) { err('stair entryCell missing'); continue; }
    const sPart = stairs.find((p) => p.storey === s.from && p.grid.cell[0] === s.seat[0] && p.grid.cell[1] === s.seat[1]);
    if (!sPart) { err('stair part missing'); continue; }
    if (!near(sPart.d.maxY - sPart.d.base, WALL_H)) err('stair rise is not one storey');
    if (sPart.entryCell && !inSet(floors[s.from], s.n[0], s.n[1])) err('stair low entry is not a floor tile ' + sPart.id);
  }

  // Structural stability: no zero/negative-potential piece.
  let stability = null;
  if (!errors.length) {
    stability = stabilityReport(blueprint);
    for (const row of stability) if (!(row.stability > 0)) err('unstable piece ' + row.id + ' (' + row.stability + '%)');
  }
  // Summary
  const counts = { foundations: 0, walls: 0, halfWalls: 0, doorways: 0, floors: 0, roofs: 0, stairs: 0, windows: 0 };
  for (const p of parts) {
    if (p.type === 'foundation_sq') counts.foundations++;
    if (FULL_WALL_TYPES.has(p.type)) { counts.walls++; if (p.type === 'wall_doorway') counts.doorways++; if (p.type === 'wall_window') counts.windows++; }
    if (HALF_WALL_TYPES.has(p.type)) counts.halfWalls++;
    if (FLOOR_TYPES.has(p.type)) { if (p.slabRole === 'floor') counts.floors++; else counts.roofs++; }
    if (p.type === 'l_stairs' || p.type === 'u_stairs') counts.stairs++;
  }
  const stats = { ok: errors.length === 0, version: blueprint.version, style: blueprint.style, shape: blueprint.shape, storeys: N, parts: parts.length, doors: requiredTypes('door'), entrances: Array.isArray(blueprint.entrances) ? blueprint.entrances.length : 0,
    airlocks: Array.isArray(blueprint.entrances) ? blueprint.entrances.filter((e) => e.kind === 'airlock').length : 0,
    required: { doors: requiredTypes('door'), furnaces: requiredTypes('furnace'), chests: requiredTypes('chest') + requiredTypes('small_chest'), sleepingBags: requiredTypes('sleeping_bag'), toolCupboards: requiredTypes('tool_cupboard'), total: required.length },
    optional: optional.length, optionalStorage: optional.filter((s) => s.category === 'storage').length, optionalUtility: optional.filter((s) => s.category === 'utility').length,
    tiles: counts.foundations, halfWalls: counts.halfWalls, counts, minimumStability: stability ? Math.min(...stability.filter((r) => r.type !== 'foundation_sq').map((r) => r.stability)) : null };
  return { ok: errors.length === 0, errors, stats };
}
function baseCheck(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length && actual.every((p, i) => Array.isArray(p) && near(p[0], expected[i][0], 1e-6) && near(p[1], expected[i][1], 1e-6));
}

// ---- bot eligibility (Slice B retrofit) -------------------------------------
// A bot construction target must be a current v2 blueprint, at least 1x2 ground
// tiles (6 m x 3 m), include the required Sleeping Bag and Tool Cupboard slots,
// and must never be the sandbox-only 1x1 hut. Old v1 sites remain readable by
// validateBlueprint for inspection/restore but are legacy and not bot-eligible.
function validateBotBlueprint(blueprint) {
  const v = validateBlueprint(blueprint);
  const errors = v.errors.slice();
  if (v.ok || v.stats) {
    if (!blueprint || blueprint.version !== BLUEPRINT_VERSION) errors.push('bot blueprints must be version ' + BLUEPRINT_VERSION + ' (v1 is legacy)');
    if (blueprint && (blueprint.style === 'hut' || blueprint.layout === HUT_LAYOUT)) errors.push('the 1x1 hut is sandbox-only and not a bot target');
    if (v.stats) {
      if ((v.stats.tiles || 0) < 2) errors.push('a bot base needs at least a 1x2 footprint (2 ground tiles, 6 m x 3 m)');
      if (!(v.stats.required && v.stats.required.sleepingBags >= 1)) errors.push('a bot base requires a required Sleeping Bag slot');
      if (!(v.stats.required && v.stats.required.toolCupboards >= 1)) errors.push('a bot base requires a required Tool Cupboard slot');
    }
  }
  return { ok: errors.length === 0, errors, stats: v.stats, eligible: errors.length === 0 };
}
function isBotEligibleBlueprint(blueprint) {
  return validateBotBlueprint(blueprint).ok === true;
}

// ---- stamping a blueprint into ordinary world records ----------------------
function transformXZ(x, z, placement) {
  const cs = Math.cos(placement.yaw), sn = Math.sin(placement.yaw);
  return [placement.x + x * cs + z * sn, placement.z - x * sn + z * cs];
}
function worldDescriptor(part, placement, baseY) {
  const d = clone(part.d), yaw = placement.yaw;
  const add = (x, z) => transformXZ(x, z, placement);
  if (d.x !== undefined) { const p = add(d.x, d.z); d.x = p[0]; d.z = p[1]; }
  if (d.cx !== undefined) { const p = add(d.cx, d.cz); d.cx = p[0]; d.cz = p[1]; }
  if (d.mid) d.mid = add(d.mid[0], d.mid[1]);
  if (d.poly) d.poly = d.poly.map(([x, z]) => add(x, z));
  if (d.polys) d.polys = d.polys.map((poly) => poly.map(([x, z]) => add(x, z)));
  if (Array.isArray(d.treads)) d.treads = d.treads.map((t) => { const p = add(t.x, t.z); return { ...t, x: p[0], z: p[1], yaw: t.yaw + yaw, top: t.top + baseY }; });
  if (d.land) { const p = add(d.land.x, d.land.z); d.land = { ...d.land, x: p[0], z: p[1], yaw: d.land.yaw + yaw, top: d.land.top + baseY }; }
  if (Array.isArray(d.flights)) d.flights = d.flights.map((f) => { const p = add(f.x, f.z); return { ...f, x: p[0], z: p[1], yaw: f.yaw + yaw, y0: f.y0 + baseY, y1: f.y1 + baseY }; });
  for (const k of ['yaw']) if (d[k] !== undefined) d[k] += yaw;
  for (const k of ['top', 'bottom', 'base', 'minY', 'maxY']) if (d[k] !== undefined) d[k] += baseY;
  d.type = part.type;
  return d;
}

function emptyChestState(type) {
  const grid = CHEST_GRIDS[type];
  return { items: new Array(grid.cols * grid.rows).fill(null) };
}

// Convert the reusable plan into the exact ordinary record shapes used by the
// room and client. No room is touched here; the caller installs/broadcasts the
// returned records only after every site check has passed.
function materializeBlueprint(blueprint, options = {}) {
  const placement = { x: Number(options.x), z: Number(options.z), yaw: Number(options.yaw) || 0 };
  const baseY = Number(options.baseY);
  if (![placement.x, placement.z, placement.yaw, baseY].every(Number.isFinite)) throw new Error('materializeBlueprint needs finite x, z, yaw and baseY');
  const owner = String(options.owner || 'blueprint-base');
  const parts = blueprint.parts, nidByPart = new Map(parts.map((p) => [p.id, p.nid]));
  const builds = parts.map((p) => {
    const d = worldDescriptor(p, placement, baseY);
    const customBottom = options.foundationBottoms && Number(options.foundationBottoms[p.id]);
    // Per-foundation terrain skirt: each slab (flat or stepped) may extend
    // down to its own lowest local ground - 0.6 m.
    if (p.role === 'foundation' && Number.isFinite(customBottom) && customBottom < d.top) { d.bottom = customBottom; d.minY = customBottom; }
    return { uid: owner + ':b' + p.nid, owner, nid: p.nid, type: p.type, tier: pieces.DEFAULT_TIER, d, blueprintPartId: p.id };
  });
  const deployables = [], filled = {};
  let depNid = 0;
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  for (const slot of blueprint.slots) {
    if (!slot.required) continue;
    const type = slot.accepts[0], hostNid = nidByPart.get(slot.pose.hostPartId), host = parts[hostNid - 1];
    if (!hostNid || !host) throw new Error('slot host missing for ' + slot.id);
    depNid++;
    const pose = slot.pose, p = transformXZ(pose.x, pose.z, placement), base = pose.base + baseY, dataYaw = pose.yaw + placement.yaw;
    const uid = owner + ':e' + depNid;
    let data, state = null;
    if (type === 'door') data = { hostNid, x: p[0], z: p[1], base, yaw: dataYaw, open: false };
    else data = { hostNid, x: p[0], z: p[1], base, yaw: dataYaw, supportType: host.type };
    if (type === 'sleeping_bag') { data.name = gameRules.SLEEPING_BAG_DEFAULT_NAME; data.cooldownUntil = 0; }
    if (type === 'furnace') state = normalizeFurnaceState(null);
    else if (type === 'chest' || type === 'small_chest') state = emptyChestState(type);
    const rec = { uid, owner, nid: depNid, type, data, blueprintSlotId: slot.id };
    if (state) rec.state = state;
    if (type === 'furnace') { rec.lastTick = now; rec.lastSetBy = null; rec.lastSetSeq = 0; }
    if (type === 'tool_cupboard') rec.authorized = [];
    deployables.push(rec); filled[slot.id] = uid;
  }
  const install = { id: String(options.installId || ('install-' + owner)), owner, blueprint: clone(blueprint), origin: { x: placement.x, z: placement.z, yaw: placement.yaw, baseY },
    createdAt: now, filled, openSlots: blueprint.slots.filter((s) => !s.required).map((s) => s.id), buildUids: builds.map((b) => b.uid), deployUids: deployables.map((d) => d.uid) };
  return { builds, deployables, install };
}

// World-space positions the command needs to check before it mutates a room:
// foundation footprint polygons and ground approach samples outside each door.
// `top` on each foundation is its relative top (k*1.5; 0 for a flat blueprint)
// and `top` on each approach sample is the relative doorway threshold
// (host wall base): absolute height = placement baseY + top.
function worldGeometry(blueprint, placement) {
  const foundations = blueprint.parts.filter((p) => p.role === 'foundation').map((p) => ({ partId: p.id, poly: p.d.poly.map(([x, z]) => transformXZ(x, z, placement)), top: Number(p.d.top) || 0 }));
  const approach = [];
  for (const en of blueprint.entrances) {
    const slot = blueprint.slots.find((s) => s.id === en.outerSlotId), w = blueprint.parts.find((p) => p.id === slot.pose.hostPartId);
    const hostPart = w, nx = en.outsideNormal[0], nz = en.outsideNormal[1];
    const threshold = Number(hostPart.d.base) || 0;
    // Pose is the door midpoint on the exterior wall. Sample a 2.4 m deep
    // landing across the doorway width, all just outside the threshold.
    for (let d = 0.15; d <= 2.4 + 1e-6; d += 0.25) for (const lateral of [-0.85, 0, 0.85]) {
      const lx = hostPart.d.cx + nx * d + (-nz) * lateral, lz = hostPart.d.cz + nz * d + nx * lateral;
      approach.push({ entranceId: en.id, top: threshold, ...(() => { const p = transformXZ(lx, lz, placement); return { x: p[0], z: p[1] }; })() });
    }
  }
  return { foundations, approach };
}

// ---- stepped foundations: half-wall (1.5 m) levels for base generation -------
// A stepped blueprint is the flat generated template with each ground tile
// assigned an integer level k: foundation top = k * 1.5 m (relative to the
// placement's baseY at stamp time). Walls, roofs and every slot pose are
// shifted by their tile's k; a "step wall" is added on every shared edge
// between different levels, hosted on the LOWER tile so it starts at the lower
// slab top and rises one full wall height (lower + 3 m = upper + 1.5 m, i.e.
// >= 1.4 m above the upper floor: both rooms stay enclosed and the lower room
// keeps its wall ring); and any level-region that would otherwise have no
// exterior door gets one. `blueprint.levels = { step, foundation: {partId:k},
// max }` marks the result. Flat blueprints carry no `levels` and are unchanged.

function foundationLevelsOf(blueprint) {
  if (!blueprint || !blueprint.levels || typeof blueprint.levels !== 'object') return null;
  const map = blueprint.levels.foundation;
  return map && typeof map === 'object' ? map : null;
}

// Shift a flat single-storey blueprint onto the given per-foundation levels.
// Returns a new blueprint (input untouched) or null when the layout cannot be
// represented as a stepped one (multi-storey, stairs, a wall/doorway straddling
// a level edge, unknown geometry).
function applySteppedLevels(blueprint, levels) {
  const bp = clone(blueprint);
  const S = FOUNDATION_STEP;
  const byId = new Map(bp.parts.map((p) => [p.id, p]));
  const levelOfPart = (p) => {
    if (!p || !p.grid || !Array.isArray(p.grid.cell)) return null;
    const k = levels['foundation:' + cellId(p.grid.cell[0], p.grid.cell[1])];
    return Number.isFinite(k) ? k : null;
  };
  // 1. Shift every foundation, its ground-storey walls and its storey-1 roofs.
  for (const p of bp.parts) {
    if (!p || !p.grid || !Array.isArray(p.grid.cell)) return null;
    const k = levelOfPart(p);
    if (k === null) return null;
    const base = k * S;
    if (p.role === 'foundation') {
      p.d.top = base; p.d.maxY = base; p.d.bottom = base - FOUNDATION_DEPTH; p.d.minY = p.d.bottom;
    } else if (HALF_WALL_TYPES.has(p.type)) {
      // Roof-edge parapets ride their host roof slab: the same per-tile
      // k*1.5 m shift moves the host (storey 1 roof) and the half wall.
      p.d.base += base; p.d.top += base; p.d.minY = p.d.base; p.d.maxY = p.d.top;
    } else if (FULL_WALL_TYPES.has(p.type)) {
      if (p.storey !== 0) return null; // stepped bases are single-storey layouts
      p.d.base = base; p.d.top = base + WALL_H; p.d.minY = base; p.d.maxY = p.d.top;
    } else if (FLOOR_TYPES.has(p.type)) {
      if (p.storey !== 1) return null; // only the single-storey roof slabs
      p.d.top = base + WALL_H; p.d.maxY = p.d.top; p.d.minY = p.d.top - FLOOR_T;
    } else return null; // stairs etc. are not part of stepped single-storey bases
  }
  // 2. Step walls on every shared edge between different levels (lower side).
  const newWalls = [];
  const fparts = bp.parts.filter((p) => p.role === 'foundation');
  for (const p of fparts) {
    const c = p.grid.cell[0], r = p.grid.cell[1], k = levelOfPart(p), E = polyEdges(p.d.poly);
    for (let e = 0; e < 4; e++) {
      const [dc, dr] = NEXT_EDGE[e], nc = c + dc, nr = r + dr;
      const nk = levels['foundation:' + cellId(nc, nr)];
      if (!Number.isFinite(nk) || nk <= k) continue; // only the lower tile hosts the step wall
      const id = `wall:0:${cellId(c, r)}:e${e}`;
      const opposite = `wall:0:${cellId(nc, nr)}:e${(e + 2) % 4}`;
      if (byId.has(id) || byId.has(opposite)) return null; // a doorway/partition may not straddle a step
      const mid = E[e].mid, wy = E[e].wallYaw, base = k * S;
      newWalls.push({ id, role: 'wall', type: 'wall', storey: 0, room: 'structure', grid: { cell: [c, r], edge: e },
        support: { partId: p.id, kind: 'edge', edge: e }, boundary: false, partition: 'step', stepWall: true,
        d: { type: 'wall', fid: p.nid, e, mid: mid.slice(), cx: mid[0], cz: mid[1], yaw: wy, base, top: base + WALL_H,
          poly: edgeRect(mid, wy), minY: base, maxY: base + WALL_H } });
    }
  }
  for (const w of newWalls) { w.nid = bp.parts.length + 1; bp.parts.push(w); byId.set(w.id, w); }
  // 3. Slot poses onto their slab top: doors follow their host wall's base,
  // furniture follows its host foundation/roof slab's level.
  for (const s of bp.slots) {
    if (!s || !s.pose || !s.pose.hostPartId) continue;
    const host = byId.get(s.pose.hostPartId);
    if (!host) return null;
    if (host.role === 'wall') { s.pose.base = host.d.base; continue; }
    const k = levelOfPart(host);
    if (k === null) return null;
    s.pose.base = (Number(s.pose.base) || 0) + k * S;
  }
  // 4. Metadata: levels, bounds, rules. (Cell sets, footprints, spaces, slot
  // access cells and expansion ports keep their local coordinates.)
  const ks = Object.values(levels).map(Number);
  const maxK = Math.max(...ks);
  bp.levels = { step: S, foundation: {}, max: maxK };
  for (const p of fparts) bp.levels.foundation[p.id] = levels[p.id];
  bp.stepped = true;
  bp.bounds = { ...bp.bounds, minY: 0, maxY: bp.storeys * WALL_H + maxK * S };
  bp.rules = { ...bp.rules, steppedLevels: true, stepHeight: S };
  return bp;
}

// Re-seat the ground-floor furniture for a stepped layout. The flat generator
// packs bags/chest/furnace/cupboard for one open room; once a base is split
// into level-regions a tile that was fine in the open plan can end up alone in
// a room with no free approach tile (or on the only tile that could host a
// door). This deterministic backtracking places every required slot and as
// many optional slots as fit on ground tiles so that, in every walk-region:
//   - the region's existing exterior doorways open onto free tiles;
//   - a region with no exterior door still has a free boundary-wall tile for
//     ensureRegionEntrances to cut one into;
//   - free tiles stay connected (walkable) and every furniture tile has a
//     free, reachable orthogonal neighbour in its own region.
// Original tiles are tried first, so layouts that already work are untouched.
// Returns the same blueprint, or null when no valid arrangement exists.
function arrangeSteppedFurniture(bp) {
  const S = FOUNDATION_STEP;
  const keyOf = (c, r) => c + ',' + r;
  const levelOf = (c, r) => { const k = Number(bp.levels.foundation['foundation:' + cellId(c, r)]); return Number.isFinite(k) ? k : null; };
  const fparts = bp.parts.filter((p) => p.role === 'foundation');
  if (!fparts.length) return null;
  const byCell = new Map(fparts.map((p) => [keyOf(p.grid.cell[0], p.grid.cell[1]), p]));
  const cellList = fparts.map((p) => p.grid.cell.slice());
  const idxOf = new Map(cellList.map((c, i) => [keyOf(c[0], c[1]), i]));
  const edgeKey = (i, j) => Math.min(i, j) + '|' + Math.max(i, j);
  const wallOn = new Map();       // edge between two ground tiles -> wall type
  const boundaryWallCells = new Set();
  const fixedDoorCells = new Set();
  for (const p of bp.parts) {
    if (!p || p.role !== 'wall' || p.storey !== 0 || !p.grid || !Array.isArray(p.grid.cell)) continue;
    const c = p.grid.cell[0], r = p.grid.cell[1], k = keyOf(c, r);
    if (p.boundary === true) {
      if (p.type === 'wall_doorway') fixedDoorCells.add(k); else boundaryWallCells.add(k);
      continue;
    }
    const delta = NEXT_EDGE[p.grid.edge]; if (!delta) continue;
    const j = idxOf.get(keyOf(c + delta[0], r + delta[1])), i = idxOf.get(k);
    if (i !== undefined && j !== undefined) wallOn.set(edgeKey(i, j), p.type);
  }
  const deltaList = Object.values(NEXT_EDGE);
  // Walk graph: orthogonal same-level tiles with no solid wall between them
  // (doorways are passable while open). Step edges are walled and excluded.
  const walkNeighbors = (k) => {
    const i = idxOf.get(k); if (i === undefined) return [];
    const c = cellList[i][0], r = cellList[i][1], out = [];
    for (const d of deltaList) {
      const nk = keyOf(c + d[0], r + d[1]); const j = idxOf.get(nk);
      if (j === undefined || levelOf(c + d[0], r + d[1]) !== levelOf(c, r)) continue;
      const w = wallOn.get(edgeKey(i, j));
      if (w && w !== 'wall_doorway') continue;
      out.push(nk);
    }
    return out;
  };
  // Regions = connected components of the walk graph.
  const regionOf = new Map(); let regionCount = 0;
  for (const c of cellList) {
    const k = keyOf(c[0], c[1]);
    if (regionOf.has(k)) continue;
    regionOf.set(k, regionCount);
    const q = [k];
    while (q.length) { const cur = q.pop(); for (const nk of walkNeighbors(cur)) if (!regionOf.has(nk)) { regionOf.set(nk, regionCount); q.push(nk); } }
    regionCount++;
  }
  const regions = Array.from({ length: regionCount }, () => []);
  for (const [k, rg] of regionOf) regions[rg].push(k);
  // Ground furniture slots (doors and upper-storey slots are not ours to move).
  const hostById = new Map(bp.parts.map((p) => [p.id, p]));
  const slots = [];
  for (const s of bp.slots) {
    if (!s || !s.pose || !s.pose.hostPartId || !s.access || s.access.storey !== 0 || !Array.isArray(s.access.cell)) continue;
    const host = hostById.get(s.pose.hostPartId);
    if (!host || host.role !== 'foundation' || !host.grid || !Array.isArray(host.grid.cell)) continue;
    slots.push(s);
  }
  // Group the ground slots into BANKS: slots that shared a tile in the flat
  // template (dense packed banks) move together onto one tile, each pose
  // keeping its offset from that tile's centre. A legacy whole-tile template is
  // simply one slot per bank, so both layouts are handled by the same search.
  const banks = [], bankByKey = new Map();
  for (const s of slots) {
    const host = hostById.get(s.pose.hostPartId);
    const c = host.grid.cell[0], r = host.grid.cell[1], k = keyOf(c, r);
    let bank = bankByKey.get(k);
    if (!bank) {
      bank = { id: banks.length, orig: k, required: false, slots: [], ox: c * CELL, oz: -(r + 0.5) * CELL };
      bankByKey.set(k, bank); banks.push(bank);
    }
    bank.slots.push(s);
    if (s.required) bank.required = true;
  }
  if (banks.length > cellList.length - fixedDoorCells.size) return null;
  // Required banks first, then optional banks (which may be dropped).
  const ordered = banks.filter((b) => b.required).concat(banks.filter((b) => !b.required));
  const requiredBanks = ordered.filter((b) => b.required).length;
  // Every region needs at least one free tile, its fixed door tiles free, a
  // free boundary tile when it has no fixed door, connected free tiles, and a
  // free walk-neighbour for every placed bank tile. Poses stay inside their
  // tile (they only move by a whole-tile offset), so the real-footprint checks
  // of validateBlueprint still hold after a bank moves.
  const feasible = (assign) => {
    const occupied = assign;
    for (const reg of regions) {
      const free = [], fixed = [];
      let cand = null;
      for (const k of reg) {
        if (fixedDoorCells.has(k)) fixed.push(k);
        if (occupied.has(k)) continue;
        free.push(k);
        if (boundaryWallCells.has(k) && !fixedDoorCells.has(k)) cand = k;
      }
      if (!free.length) return false;
      for (const k of fixed) if (occupied.has(k)) return false;
      if (!fixed.length && cand === null) return false;
      const freeSet = new Set(free);
      const start = fixed.length ? fixed[0] : cand;
      if (!freeSet.has(start)) return false;
      const seen = new Set([start]), q = [start];
      while (q.length) { const cur = q.pop(); for (const nk of walkNeighbors(cur)) if (freeSet.has(nk) && !seen.has(nk)) { seen.add(nk); q.push(nk); } }
      if (seen.size !== free.length) return false;
      for (const k of fixed) if (!seen.has(k)) return false;
      for (const k of reg) if (occupied.has(k) && !walkNeighbors(k).some((nk) => seen.has(nk))) return false;
    }
    return true;
  };
  const occupiedRegions = (assign) => { const out = new Set(); for (const k of assign.keys()) { const rg = regionOf.get(k); if (rg !== undefined) out.add(rg); } return out.size; };
  // Spread the furniture over both rooms when the split allows it: at least
  // two banks and at least two level-regions that can each hold a bank tile
  // plus a free tile. (Otherwise a stepped base would leave one room empty.)
  const regionCapable = regions.map((reg) => reg.filter((k) => !fixedDoorCells.has(k)).length);
  const spreadTarget = requiredBanks >= 2 && regionCapable.filter((n) => n >= 2).length >= 2 ? 2 : 1;
  // Fast path: the generator's own bank tiles already work for this split.
  const current = new Map();
  for (const b of ordered) current.set(b.orig, b.id);
  if (feasible(current) && occupiedRegions(current) >= spreadTarget) return bp;
  // Backtracking over bank -> tile assignments. Optional banks are dropped if
  // they cannot be placed; required banks must all fit. Try the spread target
  // first, then fall back to any feasible arrangement for odd splits.
  let result = null, usedNodes = 0;
  for (const minRegions of (spreadTarget > 1 ? [spreadTarget, 1] : [1])) {
    const assign = new Map();
    let nodes = 0; const MAX_NODES = 40000;
    const place = (idx) => {
      if (++nodes > MAX_NODES) return false;
      if (idx >= ordered.length) return feasible(assign) && occupiedRegions(assign) >= minRegions;
      const bank = ordered[idx];
      const cands = [];
      if (!fixedDoorCells.has(bank.orig) && !assign.has(bank.orig)) cands.push(bank.orig);
      for (const c of cellList) {
        const k = keyOf(c[0], c[1]);
        if (k === bank.orig || assign.has(k) || fixedDoorCells.has(k)) continue;
        cands.push(k);
      }
      for (const k of cands) {
        assign.set(k, bank.id);
        // Feasibility is monotone in occupied tiles: a partial arrangement
        // that already breaks a region can never recover by adding banks.
        let ok = false;
        if (feasible(assign)) ok = place(idx + 1);
        if (ok) return true;
        assign.delete(k);
      }
      // Optional banks are dropped rather than making the whole base unplaceable.
      if (!bank.required) { if (place(idx + 1)) return true; }
      return false;
    };
    if (place(0)) { result = assign; usedNodes = nodes; break; }
    usedNodes = nodes;
    if (minRegions === 1) break;
  }
  if (!result) {
    if (typeof globalThis !== 'undefined') globalThis.__dustSteppedArrange = { regions: regions.map((r) => r.join(' ')), banks: banks.map((b) => ({ cell: b.orig, slots: b.slots.map((s) => s.id), required: b.required })), fixedDoors: [...fixedDoorCells], boundary: [...boundaryWallCells], nodes: usedNodes };
    return null;
  }
  const bankById = new Map(banks.map((b) => [b.id, b]));
  const keep = new Set();
  for (const [k, bankId] of result) {
    const bank = bankById.get(bankId), host = byCell.get(k);
    const [c, r] = k.split(',').map(Number);
    const dx = c * CELL - bank.ox, dz = -(r + 0.5) * CELL - bank.oz;
    for (const s of bank.slots) {
      s.pose.hostPartId = host.id;
      s.pose.x = cap(Number(s.pose.x) + dx); s.pose.z = cap(Number(s.pose.z) + dz);
      s.pose.base = levelOf(c, r) * S;
      s.access = { storey: 0, cell: [c, r] };
      keep.add(s.id);
    }
  }
  // Drop the slots of optional banks that could not be placed.
  bp.slots = bp.slots.filter((s) => !slots.includes(s) || keep.has(s.id));
  return bp;
}

// Every level-region must be reachable: a region with no exterior entrance
// gets a real doorway cut into its best-facing plain boundary wall (closest
// outside ground to the region's doorway threshold), with the matching door
// slot + entrance metadata. Returns the same blueprint or null when a region
// has no wall that can carry a door.
function ensureRegionEntrances(blueprint, placement, heightAt, baseY) {
  const bp = blueprint;
  const S = FOUNDATION_STEP;
  const keyOf = (c, r) => c + ',' + r;
  const levelOf = (c, r) => { const k = Number(bp.levels.foundation['foundation:' + cellId(c, r)]); return Number.isFinite(k) ? k : null; };
  const fparts = bp.parts.filter((p) => p.role === 'foundation');
  const byCell = new Map(fparts.map((p) => [keyOf(p.grid.cell[0], p.grid.cell[1]), p]));
  const regionOf = new Map(); let regionCount = 0;
  for (const p of fparts) {
    const startKey = keyOf(p.grid.cell[0], p.grid.cell[1]);
    if (regionOf.has(startKey)) continue;
    regionOf.set(startKey, regionCount);
    const q = [p.grid.cell.slice()];
    while (q.length) {
      const [c, r] = q.pop(), k = levelOf(c, r);
      for (const [dc, dr] of Object.values(NEXT_EDGE)) {
        const nk = keyOf(c + dc, r + dr);
        if (!byCell.has(nk) || regionOf.has(nk) || levelOf(c + dc, r + dr) !== k) continue;
        regionOf.set(nk, regionCount); q.push([c + dc, r + dr]);
      }
    }
    regionCount++;
  }
  const slotById = new Map(bp.slots.map((s) => [s.id, s]));
  const covered = new Set();
  for (const en of bp.entrances || []) {
    const slot = en && slotById.get(en.outerSlotId);
    const host = slot && bp.parts.find((p) => p.id === slot.pose.hostPartId);
    if (host && host.grid && Array.isArray(host.grid.cell)) { const rg = regionOf.get(keyOf(host.grid.cell[0], host.grid.cell[1])); if (rg !== undefined) covered.add(rg); }
  }
  // A doorway cannot open onto a tile reserved for furniture (it would have no
  // reachable inside tile): only cut a region door into a free tile when the
  // region has one; otherwise fall back to any boundary wall.
  const blockedCells = new Set();
  for (const s of bp.slots) if (s && s.access && Array.isArray(s.access.cell)) blockedCells.add(keyOf(s.access.cell[0], s.access.cell[1]));
  let added = 0;
  for (let rg = 0; rg < regionCount; rg++) {
    if (covered.has(rg)) continue;
    const cells = [...regionOf.entries()].filter(([, v]) => v === rg).map(([k]) => k.split(',').map(Number));
    let candidates = [];
    for (const allowBlocked of [false, true]) {
      candidates = [];
      for (const [c, r] of cells) {
        if (!allowBlocked && blockedCells.has(keyOf(c, r))) continue;
        const topRel = levelOf(c, r) * S;
        for (let e = 0; e < 4; e++) {
          const [dc, dr] = NEXT_EDGE[e];
          if (byCell.has(keyOf(c + dc, r + dr))) continue;
          const wall = bp.parts.find((p) => p.role === 'wall' && p.storey === 0 && p.grid && p.grid.cell[0] === c && p.grid.cell[1] === r && p.grid.edge === e);
          if (!wall || wall.boundary !== true || wall.type === 'wall_doorway') continue;
          // Score against the same first two 3-sample rows outside the threshold
          // that worldGeometry samples for the 0.55 m step-over check.
          const outN = [dc, -dr]; let worst = 0, wet = false;
          for (const d of [0.15, 0.40]) for (const lat of [-0.85, 0, 0.85]) {
            const lx = wall.d.cx + outN[0] * d + (-outN[1]) * lat, lz = wall.d.cz + outN[1] * d + outN[0] * lat;
            const [wx, wz] = transformXZ(lx, lz, placement);
            const h = Number(heightAt(wx, wz));
            if (!Number.isFinite(h) || h <= 0.2) { wet = true; continue; }
            const rise = baseY + topRel - h;
            const miss = rise > 0.54 ? rise - 0.54 : (rise < -0.12 ? -0.12 - rise : 0);
            if (miss > worst) worst = miss;
          }
          if (wet) continue;
          candidates.push({ wall, cell: [c, r], edge: e, outN, worst, window: wall.type === 'wall_window' ? 1 : 0 });
        }
      }
      if (candidates.length) break;
    }
    if (!candidates.length) return null;
    candidates.sort((a, b) => a.worst - b.worst || a.window - b.window || a.cell[1] - b.cell[1] || a.cell[0] - b.cell[0] || a.edge - b.edge);
    const pick = candidates[0];
    pick.wall.type = 'wall_doorway'; pick.wall.d.type = 'wall_doorway';
    added++;
    const eid = 'entrance-step-' + added, role = 'step_door_' + added, slotId = 'door-step-' + added;
    bp.slots.push({ id: slotId, category: 'entrance', required: true, initial: 'installed', accepts: ['door'], role, entranceId: eid,
      pose: { hostPartId: pick.wall.id, x: pick.wall.d.cx, z: pick.wall.d.cz, base: pick.wall.d.base, yaw: pick.wall.d.yaw }, footprint: { radius: FURNITURE_RADIUS.door }, access: null });
    bp.entrances.push({ id: eid, kind: 'door', storey: 0, outerSlotId: slotId, innerSlotId: null, chamber: null, outsideNormal: [pick.outN[0], pick.outN[1]] });
    bp.expansionPorts = (bp.expansionPorts || []).filter((port) => port.wallPartId !== pick.wall.id);
  }
  return bp;
}

// Try to fit a flat single-storey blueprint as a stepped base at `placement`.
//  - per-foundation top = nominal (local terrain max + 0.3) rounded UP onto a
//    shared lattice baseY + k*1.5, so every foundation is 0.3..1.5 m above its
//    own terrain max (shared-level + max-above-ground hold by construction);
//  - adjacent foundations differ by at most one 1.5 m step; any existing
//    doorway/partition pins its two tiles to the same level;
//  - every connected component has a free local-nominal anchor and the whole
//    base is placeable in a player-legal order (foundationTopRule);
//  - the returned blueprint is the stepped transform (step walls, per-level
//    roofs/poses, entrance for every level-region) and validates.
function planSteppedBlueprint(blueprint, placement, heightAt) {
  if (!blueprint || !Array.isArray(blueprint.parts) || typeof heightAt !== 'function') return { ok: false, reason: 'not_steppable' };
  if (Number(blueprint.storeys) !== 1) return { ok: false, reason: 'multi_storey_flat_only' };
  if (foundationLevelsOf(blueprint)) return { ok: false, reason: 'already_stepped' };
  const pl = { x: Number(placement && placement.x), z: Number(placement && placement.z), yaw: Number.isFinite(Number(placement && placement.yaw)) ? Number(placement.yaw) : 0 };
  if (![pl.x, pl.z, pl.yaw].every(Number.isFinite)) return { ok: false, reason: 'bad_placement' };
  const fparts = blueprint.parts.filter((p) => p && p.role === 'foundation');
  if (fparts.length < 2) return { ok: false, reason: 'no_steppable_foundations' };
  const fs = [];
  for (const p of fparts) {
    if (!p.d || !Array.isArray(p.d.poly) || !p.grid || !Array.isArray(p.grid.cell)) return { ok: false, reason: 'not_steppable' };
    const poly = p.d.poly.map(([x, z]) => transformXZ(x, z, pl));
    const fit = pieces.foundationTerrainFit(poly, heightAt);
    if (!fit.ok) return { ok: false, reason: 'no_terrain_support' };
    let cx = 0, cz = 0; for (const q of poly) { cx += q[0]; cz += q[1]; }
    fs.push({ part: p, id: p.id, poly, fit, nominal: fit.nominal, high: fit.high, low: fit.low, slope: fit.slope, cx: cx / poly.length, cz: cz / poly.length });
  }
  const n = fs.length, S = FOUNDATION_STEP;
  const idxByCell = new Map(fs.map((f, i) => [f.part.grid.cell[0] + ',' + f.part.grid.cell[1], i]));
  const adj = Array.from({ length: n }, () => new Set());
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (shareEdgeBoundary(fs[i].poly, fs[j].poly)) { adj[i].add(j); adj[j].add(i); }
  }
  // Doorways / partitions between two ground tiles must stay at one level.
  const sameLevel = [];
  for (const p of blueprint.parts) {
    if (!p || p.role !== 'wall' || p.storey !== 0 || p.boundary === true || !p.grid || !Array.isArray(p.grid.cell)) continue;
    const delta = NEXT_EDGE[p.grid.edge]; if (!delta) continue;
    const ia = idxByCell.get(p.grid.cell[0] + ',' + p.grid.cell[1]);
    const ib = idxByCell.get((p.grid.cell[0] + delta[0]) + ',' + (p.grid.cell[1] + delta[1]));
    if (ia !== undefined && ib !== undefined && ia !== ib) sameLevel.push([ia, ib]);
  }
  const comp = new Array(n).fill(-1); let comps = 0;
  for (let i = 0; i < n; i++) if (comp[i] < 0) { comp[i] = comps; const q = [i]; while (q.length) { const u = q.pop(); for (const v of adj[u]) if (comp[v] < 0) { comp[v] = comps; q.push(v); } } comps++; }
  // Candidate benchmarks + levels. baseY is the LOWEST foundation top (level
  // 0). For each foundation its top is the unique lattice value baseY + m*1.5
  // inside the player-legal band [local terrain max + 0.02, local terrain max
  // + 1.5] (width 1.48 m < the 1.5 m step, so at most one m exists). At least
  // one foundation must land exactly on its free local nominal (terrain max +
  // 0.3): that is the anchor the build order starts from. The benchmark is
  // enumerated as nominal_anchor - k*1.5, so every possible free anchor is
  // tried; min m == 0 keeps baseY equal to an actual top (canonical form).
  const seen = new Set(), candidates = [];
  for (let i = 0; i < n; i++) for (let k = 0; k <= 10; k++) {
    const baseY = fs[i].nominal - k * S;
    const key = Math.round(baseY * 1e6);
    if (seen.has(key)) continue; seen.add(key);
    const ms = []; let ok = true, freeCount = 0, minM = Infinity, fill = 0;
    for (let j = 0; j < n; j++) {
      const m = Math.max(0, Math.ceil((fs[j].high + 0.02 - baseY) / S - 1e-9));
      const top = baseY + m * S;
      if (top > fs[j].high + 1.5 + 1e-9) { ok = false; break; }
      if (Math.abs(top - fs[j].nominal) <= 1e-9) freeCount++;
      if (m < minM) minM = m;
      fill += top - fs[j].high;
      ms.push(m);
    }
    if (!ok || !freeCount || minM !== 0) continue;
    let adjOk = true;
    for (let a = 0; a < n && adjOk; a++) for (const b of adj[a]) if (Math.abs(ms[a] - ms[b]) > 1) { adjOk = false; break; }
    if (adjOk) for (const [a, b] of sameLevel) if (ms[a] !== ms[b]) { adjOk = false; break; }
    if (!adjOk) continue;
    const anchored = new Array(comps).fill(false);
    for (let j = 0; j < n; j++) if (Math.abs(baseY + ms[j] * S - fs[j].nominal) <= 1e-9) anchored[comp[j]] = true;
    if (!anchored.every(Boolean)) continue;
    let slopeOk = true;
    for (let j = 0; j < n; j++) {
      const free = Math.abs(baseY + ms[j] * S - fs[j].nominal) <= 1e-9;
      if (!free && fs[j].slope > pieces.FOUNDATION_MAX_SLOPE + 1e-9) { slopeOk = false; break; }
    }
    if (!slopeOk) continue;
    candidates.push({ baseY, ms, freeCount, fill });
  }
  if (!candidates.length) return { ok: false, reason: 'no_stepped_level_assignment' };
  // Most free local-nominal anchors first (least fill-in), then lowest total
  // fill above local ground, then highest benchmark: deterministic.
  candidates.sort((a, b) => b.freeCount - a.freeCount || a.fill - b.fill || b.baseY - a.baseY);
  const failures = [];
  for (const cand of candidates) {
    // A "stepped" plan with every foundation on the same level is not stepped
    // at all: that is the flat shared-level rule's job (and the old legacy
    // fallback for sandbox /basegen). Never label an all-level-0 map as a
    // stepped half-wall plan; require at least one real 1.5 m step.
    if (cand.ms.every((m) => m === 0)) { failures.push({ baseY: cand.baseY, stage: 'flat_levels' }); continue; }
    const levels = {}, tops = {}, installed = [], order = [];
    const pending = fs.map((f, j) => ({ ...f, level: cand.ms[j], top: cand.baseY + cand.ms[j] * S }));
    for (const f of pending) { levels[f.id] = f.level; tops[f.id] = f.top; }
    let blocked = false;
    while (pending.length) {
      let pick = -1, pickRule = null;
      for (let k = 0; k < pending.length; k++) {
        const f = pending[k];
        const isFree = Math.abs(f.top - f.nominal) <= 1e-9;
        if (!isFree && f.slope > pieces.FOUNDATION_MAX_SLOPE + 1e-9) continue;
        const rule = pieces.foundationTopRule(f.poly, f.cx, f.cz, f.top, heightAt, installed);
        if (!rule.ok) continue;
        if (pick < 0) { pick = k; pickRule = rule; continue; }
        const cur = pending[pick];
        const cf = pickRule.mode === 'local' ? 0 : 1, ff = rule.mode === 'local' ? 0 : 1;
        // Among equally legal anchors build LOWEST ground first: a builder on
        // a lower slab can reach up/across to higher ones, but a builder left
        // standing on a 1.5 m higher slab cannot walk down to the lower ground
        // (no stairs in a stepped single-storey base).
        if (ff < cf || (ff === cf && f.high < cur.high - 1e-9)) { pick = k; pickRule = rule; }
      }
      if (pick < 0) { blocked = true; break; }
      const f = pending.splice(pick, 1)[0];
      order.push(f.id);
      installed.push({ uid: 'plan:' + f.id, type: f.part.type, d: { x: f.cx, z: f.cz, top: f.top } });
    }
    if (blocked) { failures.push({ baseY: cand.baseY, stage: 'order' }); continue; }
    let stepped = applySteppedLevels(blueprint, levels);
    if (!stepped) { failures.push({ baseY: cand.baseY, stage: 'transform' }); continue; }
    stepped = arrangeSteppedFurniture(stepped);
    if (!stepped) { failures.push({ baseY: cand.baseY, stage: 'furniture' }); continue; }
    stepped = ensureRegionEntrances(stepped, pl, heightAt, cand.baseY);
    if (!stepped) { failures.push({ baseY: cand.baseY, stage: 'region_doors' }); continue; }
    // Every entrance (the template's doors + a door per level-region) must have
    // a walkable approach: the first two 3-sample rows outside its threshold
    // within the 0.55 m step-over. A candidate whose interior is valid but
    // whose doors open onto a drop is skipped in favour of the next level
    // assignment (or another yaw/seed).
    {
      const geoA = worldGeometry(stepped, pl);
      const seenE = new Map(); let bad = null;
      for (const p of geoA.approach) {
        const idx = seenE.get(p.entranceId) || 0; seenE.set(p.entranceId, idx + 1);
        if (idx >= 6) continue;
        const h = Number(heightAt(p.x, p.z));
        if (!Number.isFinite(h) || h <= 0.2) { bad = p.entranceId + ' wet'; break; }
        const head = cand.baseY + (Number(p.top) || 0) - h;
        if (head > 0.54 + 1e-9) { bad = p.entranceId + ' drop ' + head.toFixed(2); break; }
        if (head < -0.12) { bad = p.entranceId + ' buried ' + head.toFixed(2); break; }
      }
      if (bad) { failures.push({ baseY: cand.baseY, stage: 'approach', bad }); continue; }
    }
    const v = validateBlueprint(stepped);
    if (!v.ok) { failures.push({ baseY: cand.baseY, stage: 'validate', errors: v.errors.slice(0, 4) }); continue; }
    return { ok: true, blueprint: stepped, baseY: cand.baseY, levels, tops, order,
      freeCount: cand.freeCount, fill: cand.fill,
      peak: Math.max(...fs.map((f) => f.high)), low: Math.min(...fs.map((f) => f.low)) };
  }
  return { ok: false, reason: 'no_placeable_stepped_plan', detail: { candidates: candidates.length, failures: failures.slice(0, 4) } };
}

// Resolve the placement benchmark (baseY = lowest foundation top) for an
// already-stepped blueprint at world placement `placement`: try every
// foundation as the free local-nominal anchor (baseY = nominal_i - relTop_i),
// require a complete player-legal build order (foundationTopRule at each
// absolute top baseY + relTop) and pick the way planSteppedBlueprint scores
// plans (most free anchors, then least fill, then highest benchmark). Returns
// { ok, baseY, levels, tops, order, peak, low, freeCount, fill, stepped }.
function resolveSteppedLevel(blueprint, placement, heightAt, existingBuilds = []) {
  if (typeof heightAt !== 'function') return { ok: false, reason: 'no_terrain_sampler' };
  const levelMap = foundationLevelsOf(blueprint);
  if (!levelMap) return { ok: false, reason: 'not_stepped' };
  const pl = { x: Number(placement && placement.x), z: Number(placement && placement.z), yaw: Number.isFinite(Number(placement && placement.yaw)) ? Number(placement.yaw) : 0 };
  if (![pl.x, pl.z, pl.yaw].every(Number.isFinite)) return { ok: false, reason: 'bad_placement' };
  const S = FOUNDATION_STEP;
  const fs = [];
  for (const p of blueprint.parts) {
    if (!p || p.role !== 'foundation') continue;
    const k = Number(levelMap[p.id]);
    if (!Number.isInteger(k) || k < 0) return { ok: false, reason: 'bad_foundation_levels' };
    const poly = p.d.poly.map(([x, z]) => transformXZ(x, z, pl));
    const fit = pieces.foundationTerrainFit(poly, heightAt);
    if (!fit.ok) return { ok: false, reason: 'no_terrain_support', foundation: p.id };
    let cx = 0, cz = 0; for (const q of poly) { cx += q[0]; cz += q[1]; }
    fs.push({ id: p.id, part: p, type: p.type, poly, fit, level: k, relTop: k * S, cx: cx / poly.length, cz: cz / poly.length });
  }
  if (!fs.length) return { ok: false, reason: 'no_foundations' };
  const peak = Math.max(...fs.map((f) => f.fit.high)), low = Math.min(...fs.map((f) => f.fit.low));
  const baseYs = [];
  for (const f of fs) { const b = f.fit.nominal - f.relTop; if (!baseYs.some((x) => Math.abs(x - b) <= 1e-9)) baseYs.push(b); }
  const extra = [];
  for (const b of existingBuilds || []) if (b && b.d && (b.type === 'foundation_sq' || b.type === 'foundation_tri')) extra.push(b);
  const results = [];
  for (const baseY of baseYs) {
    const tops = {}, levels = {};
    for (const f of fs) { levels[f.id] = f.level; tops[f.id] = baseY + f.relTop; }
    const installed = extra.slice(), pending = fs.slice(), order = [];
    let blocked = false;
    while (pending.length) {
      let pick = -1;
      for (let k = 0; k < pending.length; k++) {
        const f = pending[k], top = tops[f.id];
        const rule = pieces.foundationTopRule(f.poly, f.cx, f.cz, top, heightAt, installed);
        if (!rule.ok) continue;
        if (pick < 0) { pick = k; continue; }
        const cur = pending[pick];
        const pf = Math.abs(top - f.fit.nominal) <= 1e-9 ? 0 : 1, cf = Math.abs(tops[cur.id] - cur.fit.nominal) <= 1e-9 ? 0 : 1;
        // Lowest-ground legal anchors first (see planSteppedBlueprint): the
        // builder stays on the lower ground and reaches up instead of being
        // stranded on a higher slab it cannot walk down from.
        if (pf < cf || (pf === cf && f.fit.high < cur.fit.high - 1e-9)) pick = k;
      }
      if (pick < 0) { blocked = true; break; }
      const f = pending.splice(pick, 1)[0];
      order.push(f.id);
      installed.push({ uid: 'plan:' + f.id, type: f.type, d: { x: f.cx, z: f.cz, top: tops[f.id] } });
    }
    if (blocked) continue;
    let freeCount = 0, fill = 0;
    for (const f of fs) { const top = tops[f.id]; if (Math.abs(top - f.fit.nominal) <= 1e-9) freeCount++; fill += top - f.fit.high; }
    results.push({ ok: true, baseY, levels, tops, order, freeCount, fill });
  }
  if (!results.length) return { ok: false, reason: 'foundations_not_stepped_placeable', baseY: baseYs[0], peak, low: Math.min(...fs.map((f) => f.fit.low)),
    unplaceable: fs.map((f) => ({ partId: f.id, level: f.level, localHigh: +f.fit.high.toFixed(3), localLow: +f.fit.low.toFixed(3), slope: +f.fit.slope.toFixed(3), checks: null })) };
  results.sort((a, b) => b.freeCount - a.freeCount || a.fill - b.fill || b.baseY - a.baseY);
  return { ok: true, ...results[0], peak, low, stepped: true };
}

// Choose an orientation for the terrain-fit hut at the aimed threshold. A
// free foundation follows the terrain: its real top is the highest sampled
// ground under its square + 0.3 m, and its stone skirt reaches down to the
// lowest point. The door is turned toward a side where the outside ground is
// within one game step of the floor. Player-facing is preferred when it is
// already walkable; otherwise the most walkable uphill-facing orientation is
// selected. Only dry land / island bounds / doorway reachability can refuse.
function fitSingleRoomHutToTerrain(target, options = {}) {
  const sampler = options.sampler || terrain.sampleTerrain;
  const template = generateHutBlueprint(options.seed === undefined ? 'fit' : String(options.seed).slice(0, 80)), limit = terrain.WORLD_SIZE / 2 - 4;
  const preferred = Number.isFinite(options.preferYaw) ? options.preferYaw : 0;
  const angles = [preferred]; for (let i = 1; i < 32; i++) angles.push(preferred + i * Math.PI / 16);
  const candidates = []; let reason = 'no single foundation fits at the aimed spot';
  for (const yaw of angles) {
    const placement = { x: Number(target.x), z: Number(target.z), yaw };
    if (!Number.isFinite(placement.x) || !Number.isFinite(placement.z)) return { ok: false, reason: 'Aim at solid ground.' };
    const geo = worldGeometry(template, placement), poly = geo.foundations[0].poly;
    const xs = poly.map((v) => v[0]), zs = poly.map((v) => v[1]), minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
    const points = poly.slice(), cx = xs.reduce((a, b) => a + b, 0) / xs.length, cz = zs.reduce((a, b) => a + b, 0) / zs.length;
    points.push([cx, cz]); for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; points.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]); }
    for (let x = minX; x <= maxX + 1e-6; x += 0.4) for (let z = minZ; z <= maxZ + 1e-6; z += 0.4) { const q = [x, z]; if (pointInPoly(x, z, poly)) points.push(q); }
    // Duplicate samples at similar positions are harmless and keep this
    // routine deterministic and simple.
    let low = Infinity, high = -Infinity, wet = false, outside = false;
    for (const [x, z] of points) {
      const h = sampler(x, z);
      if (!Number.isFinite(h)) wet = true; else { if (h < low) low = h; if (h > high) high = h; if (h <= 0.2) wet = true; }
      if (Math.abs(x) > limit || Math.abs(z) > limit) outside = true;
    }
    if (wet) { reason = 'the foundation would be underwater or on the shoreline'; continue; }
    if (outside) { reason = 'the foundation would extend outside the island'; continue; }
    const baseY = high + FOUND_RISE;
    let maxRise = -Infinity, clear = true, blocked = false;
    for (let ai = 0; ai < geo.approach.length; ai++) {
      const p = geo.approach[ai];
      if (Math.abs(p.x) > limit || Math.abs(p.z) > limit) { outside = true; break; }
      const h = sampler(p.x, p.z); if (!Number.isFinite(h) || h <= 0.2) { wet = true; break; }
      const rise = baseY - h;
      // Only the ground meeting the doorway matters for the step-up. Farther
      // uphill the natural hillside may legitimately rise above the floor
      // (the foundation side is tucked into the slope); that is not a wall in
      // the doorway. The first two rows of samples cover 0.15 m and 0.40 m
      // outside the threshold across the actual 1.5 m door opening.
      if (ai < 6) {
        if (rise > maxRise) maxRise = rise;
        if (rise > 0.545 + 1e-9) clear = false;
        if (rise < -0.12) blocked = true;
      }
    }
    if (outside) { reason = 'the entrance path would extend outside the island'; continue; }
    if (wet) { reason = 'the entrance would open onto water or shore'; continue; }
    if (!clear) { reason = 'every entrance side drops too far below the foundation top for the 0.55 m step-over'; continue; }
    if (blocked) { reason = 'the doorway is buried below higher ground on every entrance side'; continue; }
    candidates.push({ yaw, baseY, low, high, maxRise, bottom: low - FOUND_SINK });
  }
  if (!candidates.length) return { ok: false, reason };
  // Player-facing wins whenever it is already feasible; otherwise choose the
  // orientation with the easiest doorway step (tie: closest to player-facing).
  const preferredCandidate = candidates.find((c) => c.yaw === preferred);
  const chosen = preferredCandidate || candidates.slice().sort((a, b) => a.maxRise - b.maxRise || a.yaw - b.yaw)[0];
  return { ok: true, blueprint: template, yaw: chosen.yaw, baseY: chosen.baseY, peak: chosen.high, low: chosen.low, maxRise: chosen.maxRise,
    placement: { x: Number(target.x), z: Number(target.z), yaw: chosen.yaw, baseY: chosen.baseY, foundationBottoms: { [template.parts[0].id]: chosen.bottom } } };
}

function installedSummary(blueprint) {
  const v = validateBlueprint(blueprint);
  if (!v.ok) return null;
  const s = v.stats;
  const parts = [];
  parts.push(s.storeys + (s.storeys === 1 ? ' storey' : ' storeys'));
  parts.push(s.entrances + (s.entrances === 1 ? ' entrance' : ' entrances') + (s.airlocks ? ' (' + s.airlocks + ' airlock' + (s.airlocks === 1 ? '' : 's') + ')' : ''));
  parts.push(s.parts + ' pieces');
  parts.push(s.required.doors + (s.required.doors === 1 ? ' door, ' : ' doors, ') + s.required.furnaces + ' furnace' + (s.required.furnaces === 1 ? '' : 's') + ', ' + s.required.chests + ' chest' + (s.required.chests === 1 ? '' : 's'));
  parts.push((s.required.sleepingBags || 0) + ' sleeping bag' + (s.required.sleepingBags === 1 ? '' : 's') + ', ' + (s.required.toolCupboards || 0) + ' tool cupboard' + (s.required.toolCupboards === 1 ? '' : 's'));
  parts.push(s.optional + ' optional deployable spot' + (s.optional === 1 ? '' : 's') + (s.optional ? ' (' + s.optionalStorage + ' storage, ' + s.optionalUtility + ' utility)' : ''));
  return parts.filter(Boolean).join(', ');
}

// Group furniture slots into the tiles they share ("banks"). Read-only helper
// for scheduling/inspection: [{ storey, cell, slotIds, required, poses }].
// A tile appears once; several slot ids mean several deployables are installed
// on that one foundation, each at its own explicit slot.pose coordinates
// (tile-local offset plus the tile centre). Doors are not furniture banks.
function furnitureBanks(blueprint) {
  const out = [], byKey = new Map();
  for (const s of (blueprint && Array.isArray(blueprint.slots) ? blueprint.slots : [])) {
    if (!s || !s.pose || !s.access || !Array.isArray(s.access.cell) || !Number.isInteger(s.access.storey)) continue;
    if (Array.isArray(s.accepts) && s.accepts.includes('door')) continue;
    const key = s.access.storey + ':' + cellKey(s.access.cell[0], s.access.cell[1]);
    let b = byKey.get(key);
    if (!b) { b = { storey: s.access.storey, cell: s.access.cell.slice(), slotIds: [], required: false, poses: [] }; byKey.set(key, b); out.push(b); }
    b.slotIds.push(s.id); b.poses.push({ id: s.id, ...s.pose }); if (s.required) b.required = true;
  }
  return out;
}

// Small public read-only helper for a future resident/expansion planner.
function availableSlots(install, world) {
  const blueprint = install && install.blueprint, origin = install && install.origin;
  if (!blueprint || !origin || !world || !(world.deployables instanceof Map)) return [];
  return blueprint.slots.filter((s) => !s.required).filter((s) => {
    const at = transformXZ(s.pose.x, s.pose.z, origin);
    for (const rec of world.deployables.values()) {
      if (!rec || !rec.data || !s.accepts.includes(rec.type)) continue;
      if (Math.hypot(rec.data.x - at[0], rec.data.z - at[1]) < 0.05 && Math.abs((rec.data.base || 0) - (s.pose.base + origin.baseY)) < 0.05) return false;
    }
    return true;
  }).map((s) => clone(s));
}

// Rebuild one persisted installation record from a room save. The blueprint
// is revalidated; malformed metadata is dropped without affecting the real
// builds/deployables, which restore through the ordinary world paths.
function restoreInstall(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !raw.blueprint || !raw.origin) return null;
  let blueprint;
  try { blueprint = clone(raw.blueprint); } catch (e) { return null; }
  if (!validateBlueprint(blueprint).ok) return null;
  const o = raw.origin, id = typeof raw.id === 'string' ? raw.id.slice(0, 96) : '', owner = typeof raw.owner === 'string' ? raw.owner.slice(0, 64) : '';
  if (!id || !owner || ![o.x, o.z, o.yaw, o.baseY].every((n) => Number.isFinite(Number(n)))) return null;
  const filled = {};
  for (const slot of blueprint.slots) if (slot.required) {
    const uid = raw.filled && typeof raw.filled[slot.id] === 'string' ? raw.filled[slot.id].slice(0, 96) : '';
    if (uid) filled[slot.id] = uid;
  }
  const strList = (value) => Array.isArray(value) ? value.filter((x) => typeof x === 'string').map((x) => x.slice(0, 96)) : [];
  return { id, owner, blueprint, origin: { x: Number(o.x), z: Number(o.z), yaw: Number(o.yaw), baseY: Number(o.baseY) },
    createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : 0, filled,
    openSlots: blueprint.slots.filter((s) => !s.required).map((s) => s.id), buildUids: strList(raw.buildUids), deployUids: strList(raw.deployUids) };
}

module.exports = { BLUEPRINT_SCHEMA, BLUEPRINT_VERSION, LEGACY_BLUEPRINT_VERSION, STYLES, BOT_STYLES, SANDBOX_ONLY_STYLES, PIECE_TYPES, FURNITURE_RADIUS, STORAGE_KINDS, UTILITY_KINDS, REST_KINDS, PROTECTION_KINDS,
  FULL_WALL_TYPES, HALF_WALL_TYPES, WALL_FAMILY_TYPES, HALF_WALL_HEIGHT: HALF_WALL_H, MIN_REQUIRED_FURNACES, MAX_REQUIRED_FURNACES,
  desiredRequiredFurnaces, maxWholeTileFurniture,
  // Dense furniture banks: 2-3 furnaces per ground tile + shared storage tile.
  FURNACE_BANK_MAX, FURNACE_BANK_POSES, STORAGE_BANK_POSES, INNER_HALF, furnaceBankCounts, furnitureBanks, furnitureRealShapes, shapeInsideTile, furnitureShapesOverlap,
  COMPACT_LAYOUT, COMPACT_POSES, COMPACT_ENTRY_STANCE, COMPACT_INTERIOR_STANCE,
  generateBlueprint, generateHutBlueprint, generateCompactBlueprint, fitSingleRoomHutToTerrain, validateBlueprint, validateBotBlueprint, isBotEligibleBlueprint, materializeBlueprint, worldGeometry, installedSummary, availableSlots, restoreInstall,
  deployBox, boxesOverlap, boxCorners, pointBoxDistance,
  DEPLOY_SPECS, deploySpec, orientedFootprint, circleHitsOrientedBox, circleOverlapsPoly, convexPolysOverlap, convexHull, planCrewBagPoses,
  foundationPoly, polyEdges, edgeRect, stairsTopLayout, transformXZ, stabilityReport,
  // Stepped-foundation base generation (half-wall 1.5 m levels).
  FOUNDATION_STEP, shareEdgeBoundary, foundationLevelsOf, applySteppedLevels, arrangeSteppedFurniture, ensureRegionEntrances, planSteppedBlueprint, resolveSteppedLevel,
  // Descriptor builders shared with the authoritative construction actions and
  // ledger (pure target projection; no room mutation here).
  worldDescriptor, stairDescriptor,
  _internals: { seedHash, makeRng, foundationPoly, polyEdges, edgeRect, stairsTopLayout, foundationDepth: FOUNDATION_DEPTH, foundRise: FOUND_RISE, buildCandidate, makeShell, furnitureIssues } };
