'use strict';
const building = require('../../shared/building-pieces');
// Container interior access for bots.
//
// A chest or furnace placed inside a walled room must be used from inside that
// room. Standing outside a wall, or in the doorway opening itself, is not
// enough even when the container is within arm's reach (for example a chest
// just inside a door). We derive "inside" from the real structural records:
// the walls of the container's storey form a closed barrier ring; the room is
// the region inside that ring. A doorway wall is treated as part of the ring
// regardless of whether its door leaf is open, because crossing the doorway is
// what puts a body inside.
//
// The check works in 2D at the container's floor height:
//   * the container is "enclosed" when rays in every direction hit a same-
//     storey wall (a closed ring);
//   * a body is inside when it stands at the container's floor height and the
//     straight segment from the body to the container crosses no wall.
// For a convex room that is equivalent to sharing the bounded room region; a
// body in a neighbouring room or outside the ring always has a wall between.
// Containers on open ground / open platforms without a closed wall ring are
// unaffected (there is no "inside" to enter).
const BUILD_CELL = 3;
const WALL_T = 0.25;
const WALL_BASE_TOL = 0.35;    // same storey as the container's standing floor
const BODY_Y_TOL = 0.25;       // feet on the same floor surface (never the terrain beneath it)
const MAX_ENCLOSURE_DIST = 40; // metres; generous for any player-built room
const RAY_COUNT = 32;

function finite(n) { return Number.isFinite(Number(n)); }

function wallBarrier(rec) {
  const d = rec && rec.d;
  if (!d) return null;
  const mid = Array.isArray(d.mid) && d.mid.length >= 2 ? d.mid : null;
  const cx = mid ? Number(mid[0]) : Number(d.cx != null ? d.cx : d.x);
  const cz = mid ? Number(mid[1]) : Number(d.cz != null ? d.cz : d.z);
  const yaw = Number(d.yaw) || 0;
  const base = Number(d.base != null ? d.base : d.minY);
  const top = Number(d.top != null ? d.top : d.maxY);
  if (![cx, cz, base, top].every(Number.isFinite)) return null;
  return { uid: rec.uid, cx, cz, yaw, base, top, hx: BUILD_CELL / 2, hz: WALL_T / 2 };
}

function levelWalls(room, base) {
  const out = [];
  const world = room && room.world;
  if (!world || !world.builds || !finite(base)) return out;
  for (const rec of world.builds.values()) {
    if (!rec || !building.isWallType(rec.type)) continue;
    // A Half Wall is waist-high (1.5 m): it blocks movement/LOS below its cap
    // but does not enclose a room. Eye height and reach pass over it, so it
    // never turns an open balcony/pen into a sealed interior for bots.
    if (rec.type === 'half_wall') continue;
    const w = wallBarrier(rec);
    if (!w) continue;
    // Walls that enclose this body: they begin at (or just below) the floor
    // and rise at least to head height. On a stepped foundation a shared-edge
    // "step wall" usually starts at the lower foundation's top and rises
    // above the upper floor too, so requiring wall.base === floor would drop
    // it. A ground-storey wall in a two-storey house ends at the upper floor
    // (top == base) and is therefore not part of the upper room's ring.
    if (!(w.base <= Number(base) + WALL_BASE_TOL && w.top >= Number(base) + 1.4)) continue;
    if (!(w.top > w.base + 0.2)) continue;
    out.push(w);
  }
  return out;
}

// Entry distance of a 2D ray into an oriented wall box. Origin inside the box
// returns 0. Returns null when the ray never touches the box.
function rayWallHit(ox, oz, dx, dz, w) {
  const cs = Math.cos(w.yaw), sn = Math.sin(w.yaw);
  const rx = ox - w.cx, rz = oz - w.cz;
  const lx = rx * cs - rz * sn, lz = rx * sn + rz * cs;
  const vx = dx * cs - dz * sn, vz = dx * sn + dz * cs;
  let tMin = 0, tMax = Infinity;
  for (const [p, v, h] of [[lx, vx, w.hx], [lz, vz, w.hz]]) {
    if (Math.abs(v) < 1e-9) {
      if (p < -h || p > h) return null;
      continue;
    }
    let a = (-h - p) / v, b = (h - p) / v;
    if (a > b) { const t = a; a = b; b = t; }
    if (a > tMin) tMin = a;
    if (b < tMax) tMax = b;
    if (tMin > tMax) return null;
  }
  return tMax >= 0 ? tMin : null;
}

// Is a wall box between two XZ points? Origin inside a wall counts as blocked.
function segmentHitsWall(ax, az, bx, bz, walls) {
  const dx = bx - ax, dz = bz - az;
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) return walls.some((w) => rayWallHit(ax, az, 1, 0, w) === 0);
  const ux = dx / len, uz = dz / len;
  for (const w of walls) {
    const t = rayWallHit(ax, az, ux, uz, w);
    if (t !== null && t >= -1e-6 && t <= len + 1e-6) return true;
  }
  return false;
}

// Derive the barrier ring for a container's room. The result is cheap enough
// to compute per approach/action validation; there is no persistent state.
function enclosureFor(room, container) {
  const d = container && container.data;
  const x = Number(d && d.x), z = Number(d && d.z), base = Number(d && d.base);
  if (![x, z, base].every(Number.isFinite)) return { enclosed: false, walls: [], x: 0, z: 0, base: 0 };
  const walls = levelWalls(room, base);
  if (!walls.length) return { enclosed: false, walls, x, z, base };
  const near = walls.filter((w) => Math.hypot(w.cx - x, w.cz - z) <= MAX_ENCLOSURE_DIST);
  if (!near.length) return { enclosed: false, walls: [], x, z, base };
  // Every ray from the container must hit a wall; one escaping ray means the
  // container is on an open platform/yard and no interior rule applies.
  let enclosed = true;
  for (let i = 0; i < RAY_COUNT; i++) {
    const a = (i / RAY_COUNT) * Math.PI * 2 + 0.071;
    const dx = Math.cos(a), dz = Math.sin(a);
    let hit = false;
    for (const w of near) {
      const t = rayWallHit(x, z, dx, dz, w);
      if (t !== null && t <= MAX_ENCLOSURE_DIST) { hit = true; break; }
    }
    if (!hit) { enclosed = false; break; }
  }
  return { enclosed, walls: near, x, z, base };
}

function isPointInside(room, container, point, enclosure = null) {
  const enc = enclosure || enclosureFor(room, container);
  if (!enc.enclosed) return true;
  const px = Number(point && point.x), pz = Number(point && point.z), py = Number(point && point.y);
  if (![px, pz, py].every(Number.isFinite)) return false;
  // Feet must be on the container's floor (not on terrain below/above, and not
  // on a neighbouring stepped foundation).
  if (Math.abs(py - enc.base) > BODY_Y_TOL) return false;
  // A body inside a wall/doorway opening is not inside either; the segment
  // includes its origin, so an origin inside a wall box is blocked.
  return !segmentHitsWall(px, pz, enc.x, enc.z, enc.walls);
}

function containerEnclosed(room, container) { return enclosureFor(room, container).enclosed; }

// Convenience for action/worker validation: null when the bot may use the
// container from its current position, otherwise a stable reason code.
function botContainerBlock(room, rec, container) {
  if (!rec || !rec.player || !container) return 'unknown_container';
  const p = rec.player;
  const enc = enclosureFor(room, container);
  if (!enc.enclosed) return null;
  return isPointInside(room, container, { x: p.x, y: p.y, z: p.z }, enc) ? null : 'must_enter_base';
}

module.exports = { enclosureFor, isPointInside, containerEnclosed, botContainerBlock, levelWalls, rayWallHit, segmentHitsWall,
  BUILD_CELL, WALL_T, WALL_BASE_TOL, BODY_Y_TOL };
