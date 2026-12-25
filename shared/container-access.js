// Dust shared player -> container (chest / furnace) access policy.
//
// Classic UMD script like shared/game-rules.js: in the browser it installs
// DustContainerAccess on globalThis before the stages run; on the server
// require() returns the same object. ONE source of truth for the browser
// crosshair/open/transfer guards and the authoritative Room validation of
// `chest:set` / `furnace:set`.
//
// A player may use a chest or furnace only when their eye can both REACH it and
// SEE its centre:
//   * reach: distance from the eye to the nearest point of the container's
//     volume (chest/small chest 4.6 m, furnace 5.5 m - the same reach the
//     client crosshair has always used, plus a small 0.15 m tolerance for
//     camera bob / eye-height differences);
//   * line of sight: the straight segment from the eye to the container's
//     centre must not cross a solid structural piece or a closed door leaf.
//
// The blocker geometry mirrors the real builders (client/stages/11 and
// 13-deployables.js) using the same structural records:
//   wall          3.0 x 3.0 x 0.25 m board
//   wall_doorway  two 0.75 m jamb strips + lintel above 2.1 m. The 1.5 x 2.1 m
//                 opening is a REAL opening: it is reachable/see-through while
//                 there is no door leaf or the door is open (`open: true`).
//   wall_window   solid below the 1.0 m sill, above 2.2 m and beside the 1.2 m
//                 window; the glass pane in the opening is transparent but
//                 still a barrier, so a player cannot reach through a window.
//   half_wall     a wall at half height (1.5 m): solid from its base to its top,
//                 so it blocks reach below the cap but a chest beyond it can
//                 still be reached over the top.
//   floors/foundations  the horizontal slab itself blocks eye->target across
//                 storeys (ground below a raised floor cannot open a chest on
//                 top of it, and a floor above cannot reach down through it).
//   closed door   the closed leaf fills the doorway; open doors are ignored.
// Stairs, ladders, furniture (other chests/furnaces) and terrain are not
// blockers: they are not solid walls. A doorway is handled by the doorway wall
// fragments plus the door leaf, so an open door never blocks and a closed one
// always does.
(function installDustContainerAccess(root, factory) {
  'use strict';
  const building = (typeof module === 'object' && module.exports)
    ? require('./building-pieces')
    : (root && root.DustBuildingPieces ? root.DustBuildingPieces : null);
  const api = factory(building);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.DustContainerAccess = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildDustContainerAccess(building) {
  'use strict';
  // ---- geometry constants (kept in sync with client/stages/10 + 11) --------
  const WALL_SPAN = 3.0;              // BUILD_CELL
  const WALL_HEIGHT = 3.0;            // WALL_H
  const WALL_THICKNESS = 0.25;        // WALL_T
  const DOOR_OPENING_WIDTH = 1.5;     // DOOR_W
  const DOOR_OPENING_HEIGHT = 2.1;    // DOOR_H
  const WINDOW_WIDTH = 1.2;           // WIN_W
  const WINDOW_HEIGHT = 1.2;          // WIN_H
  const WINDOW_SILL = 1.0;            // WIN_SILL
  const WINDOW_GLASS_THICKNESS = 0.06;
  const SLAB_HALF = 1.5;              // BUILD_CELL / 2
  // A closed door leaf (1.42 x 2.04 x 0.09, plus hinges/knob) fills the doorway
  // opening; a slightly generous box keeps a closed doorway sealed.
  const DOOR_BLOCK_HALF_WIDTH = 0.75;
  const DOOR_BLOCK_HALF_THICKNESS = 0.14;
  const DOOR_BLOCK_HEIGHT = 2.1;
  // Extra metres allowed beyond the client crosshair reach so camera bob or a
  // slightly different eye height never refuses an edit the crosshair allowed.
  const REACH_TOLERANCE = 0.15;
  // Ignore blockers in the first/last 2% of the eye->centre segment: a target
  // right beside a wall is not "behind" that wall, and an eye pressed against a
  // wall still counts as blocked when the blocker extends into the segment.
  const END_MARGIN = 0.02;
  const CHEST_REACH = 4.6;
  const FURNACE_REACH = 5.5;
  const CONTAINER_SPECS = Object.freeze({
    chest: Object.freeze({ type: 'chest', reach: CHEST_REACH, targetHeight: 0.5, shape: 'box', width: 1.5, depth: 0.84, height: 0.84 }),
    small_chest: Object.freeze({ type: 'small_chest', reach: CHEST_REACH, targetHeight: 0.34, shape: 'box', width: 1.0, depth: 0.58, height: 0.56 }),
    furnace: Object.freeze({ type: 'furnace', reach: FURNACE_REACH, targetHeight: 0.64, shape: 'cylinder', radius: 0.5, height: 1.405 }),
  });
  const WALL_TYPES = Object.freeze(building && Array.isArray(building.WALL_TYPES) ? building.WALL_TYPES.slice() : ['wall', 'wall_window', 'wall_doorway', 'half_wall']);
  // Half Wall module height, shared from the building manifest (1.5 m fallback).
  const HALF_WALL_HEIGHT = building && building.HALF_WALL_HEIGHT > 0 ? building.HALF_WALL_HEIGHT : 1.5;
  const SLAB_TYPES = Object.freeze(['foundation_sq', 'foundation_tri', 'floor_sq', 'floor_tri']);
  const DOOR_TYPES = Object.freeze(building && Array.isArray(building.DOOR_TYPES) ? building.DOOR_TYPES.slice() : ['door', 'metal_door', 'armored_door']);
  const DOOR_TYPE_SET = new Set(DOOR_TYPES);
  const WALL_TYPE_SET = new Set(WALL_TYPES);
  const SLAB_TYPE_SET = new Set(SLAB_TYPES);

  function num(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }
  function finitePoint(p) {
    return !!p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)) && Number.isFinite(Number(p.z));
  }
  // Server deployable records keep their placement under `data`; client records
  // carry x/z/base directly. Supports both (and any record with `data`).
  function placementOf(rec) {
    if (!rec || typeof rec !== 'object') return null;
    return rec.data && typeof rec.data === 'object' ? rec.data : rec;
  }
  function containerSpec(type) {
    return typeof type === 'string' && Object.prototype.hasOwnProperty.call(CONTAINER_SPECS, type) ? CONTAINER_SPECS[type] : null;
  }
  function containerPosition(rec) {
    const p = placementOf(rec);
    if (!p) return null;
    const x = num(p.x, NaN), z = num(p.z, NaN), base = num(p.base, 0);
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    return { x, z, base, yaw: num(p.yaw, 0) };
  }
  // The line-of-sight target: the container's centre, a little above the base.
  function containerTargetPoint(rec) {
    const spec = containerSpec(rec && rec.type);
    const pos = containerPosition(rec);
    if (!spec || !pos) return null;
    return { x: pos.x, y: pos.base + spec.targetHeight, z: pos.z };
  }

  // ---- wall fragments in the wall's local frame -----------------------------
  // Local frame: origin at the wall midpoint, local +X runs along the wall
  // (world (cos yaw, -sin yaw)), local +Z is the wall thickness. `y0`/`y1` are
  // absolute world heights. Mirrors client/stages/11-building-visuals-commit.js.
  function wallFragments(type, base, top) {
    const half = WALL_SPAN / 2, ht = WALL_THICKNESS / 2;
    const topY = Math.max(top, base + 0.01);
    if (type === 'wall') return [{ x0: -half, x1: half, z0: -ht, z1: ht, y0: base, y1: topY }];
    if (type === 'half_wall') {
      // A wall cut at half height: solid to its cap, open air above it. Clamp
      // to the shared half-wall height even if a record carried a full top.
      const capY = Math.min(topY, base + HALF_WALL_HEIGHT);
      return [{ x0: -half, x1: half, z0: -ht, z1: ht, y0: base, y1: capY }];
    }
    if (type === 'wall_doorway') {
      const openL = -DOOR_OPENING_WIDTH / 2, openR = DOOR_OPENING_WIDTH / 2;
      const lintelBottom = base + DOOR_OPENING_HEIGHT;
      const out = [
        { x0: -half, x1: openL, z0: -ht, z1: ht, y0: base, y1: topY },
        { x0: openR, x1: half, z0: -ht, z1: ht, y0: base, y1: topY },
      ];
      if (topY > lintelBottom) out.push({ x0: openL, x1: openR, z0: -ht, z1: ht, y0: lintelBottom, y1: topY });
      return out;
    }
    // wall_window: jambs beside the opening, apron below the sill, header above
    // the window and the glass pane itself (see-through but not reachable).
    const winL = -WINDOW_WIDTH / 2, winR = WINDOW_WIDTH / 2;
    const sillTop = Math.min(topY, base + WINDOW_SILL);
    const winTop = Math.min(topY, base + WINDOW_SILL + WINDOW_HEIGHT);
    const out = [
      { x0: -half, x1: winL, z0: -ht, z1: ht, y0: base, y1: topY },
      { x0: winR, x1: half, z0: -ht, z1: ht, y0: base, y1: topY },
    ];
    if (sillTop > base) out.push({ x0: winL, x1: winR, z0: -ht, z1: ht, y0: base, y1: sillTop });
    if (topY > winTop) out.push({ x0: winL, x1: winR, z0: -ht, z1: ht, y0: winTop, y1: topY });
    if (winTop > sillTop) out.push({ x0: winL, x1: winR, z0: -WINDOW_GLASS_THICKNESS / 2, z1: WINDOW_GLASS_THICKNESS / 2, y0: sillTop, y1: winTop });
    return out.filter((b) => b.y1 > b.y0);
  }

  // Build the blocker list from structural + deployable records. `builds` and
  // `deployables` are any iterables of records (arrays or Map.values()).
  function collectBlockers(builds, deployables) {
    const blockers = [];
    for (const rec of builds || []) {
      if (!rec || typeof rec !== 'object') continue;
      const type = rec.type, d = rec.d && typeof rec.d === 'object' ? rec.d : rec;
      if (WALL_TYPE_SET.has(type)) {
        const mid = Array.isArray(d.mid) && d.mid.length >= 2 ? d.mid : null;
        const cx = mid ? num(mid[0], NaN) : num(d.cx != null ? d.cx : d.x, NaN);
        const cz = mid ? num(mid[1], NaN) : num(d.cz != null ? d.cz : d.z, NaN);
        let base = num(d.base, num(d.minY, NaN));
        if (!Number.isFinite(base)) base = 0;
        let top = num(d.top, num(d.maxY, NaN));
        if (!Number.isFinite(top)) top = base + (building && typeof building.pieceHeight === 'function' ? building.pieceHeight(type) : WALL_HEIGHT);
        if (!Number.isFinite(cx) || !Number.isFinite(cz)) continue;
        blockers.push({
          label: type, kind: 'oriented', cx, cz, yaw: num(d.yaw, 0),
          boxes: wallFragments(type, base, top),
        });
        continue;
      }
      if (!SLAB_TYPE_SET.has(type)) continue;
      const top = num(d.top, num(d.maxY, NaN));
      const minY = num(d.minY, num(d.bottom, Number.isFinite(top) ? top - 0.2 : NaN));
      const maxY = num(d.maxY, Number.isFinite(top) ? top : NaN);
      if (!Number.isFinite(minY) || !Number.isFinite(maxY) || !(maxY > minY)) continue;
      if (type === 'foundation_sq' || type === 'floor_sq') {
        const cx = num(d.cx != null ? d.cx : d.x, NaN), cz = num(d.cz != null ? d.cz : d.z, NaN);
        if (!Number.isFinite(cx) || !Number.isFinite(cz)) continue;
        blockers.push({
          label: type, kind: 'oriented', cx, cz, yaw: num(d.yaw, 0),
          boxes: [{ x0: -SLAB_HALF, x1: SLAB_HALF, z0: -SLAB_HALF, z1: SLAB_HALF, y0: minY, y1: maxY }],
        });
      } else {
        const poly = Array.isArray(d.poly) ? d.poly : null;
        if (!poly || !poly.length) continue;
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (const q of poly) {
          if (!Array.isArray(q) || q.length < 2) continue;
          const px = num(q[0], NaN), pz = num(q[1], NaN);
          if (!Number.isFinite(px) || !Number.isFinite(pz)) continue;
          if (px < minX) minX = px; if (px > maxX) maxX = px;
          if (pz < minZ) minZ = pz; if (pz > maxZ) maxZ = pz;
        }
        if (!Number.isFinite(minX) || !Number.isFinite(maxX) || !Number.isFinite(minZ) || !Number.isFinite(maxZ)) continue;
        // Triangular slabs use their bounding box: the slab is a solid sheet
        // and a ray dipping through its storey is blocked either way.
        blockers.push({ label: type, kind: 'aabb', minX, maxX, minY, maxY, minZ, maxZ });
      }
    }
    for (const rec of deployables || []) {
      if (!rec || typeof rec !== 'object' || !DOOR_TYPE_SET.has(rec.type)) continue;
      const p = placementOf(rec);
      // An open leaf has swung out of the doorway: the opening is passable.
      if (p.open) continue;
      const x = num(p.x, NaN), z = num(p.z, NaN);
      if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
      const base = num(p.base, 0);
      blockers.push({
        label: 'closed_door', kind: 'oriented', cx: x, cz: z, yaw: num(p.yaw, 0),
        boxes: [{ x0: -DOOR_BLOCK_HALF_WIDTH, x1: DOOR_BLOCK_HALF_WIDTH, z0: -DOOR_BLOCK_HALF_THICKNESS, z1: DOOR_BLOCK_HALF_THICKNESS,
          y0: base, y1: base + DOOR_BLOCK_HEIGHT }],
      });
    }
    return blockers;
  }
  // (exposed for callers that only need door blockers)
  function buildBlockersFor(builds, deployables) { return collectBlockers(builds, deployables); }

  // Segment vs axis-aligned box: returns [tEnter, tExit] clamped to [0, 1] or
  // null. Works for oriented boxes once both endpoints are in the local frame.
  function segmentAabb(ox, oy, oz, dx, dy, dz, minX, maxX, minY, maxY, minZ, maxZ) {
    let tmin = 0, tmax = 1;
    const axes = [[ox, dx, minX, maxX], [oy, dy, minY, maxY], [oz, dz, minZ, maxZ]];
    for (let i = 0; i < 3; i++) {
      const o = axes[i][0], d = axes[i][1], lo = axes[i][2], hi = axes[i][3];
      if (Math.abs(d) < 1e-12) { if (o < lo || o > hi) return null; continue; }
      let a = (lo - o) / d, b = (hi - o) / d;
      if (a > b) { const s = a; a = b; b = s; }
      if (a > tmin) tmin = a;
      if (b < tmax) tmax = b;
      if (tmin > tmax) return null;
    }
    return [tmin, tmax];
  }
  function segmentHitsBlocker(eye, target, blocker) {
    const ex = Number(eye.x), ey = Number(eye.y), ez = Number(eye.z);
    const tx = Number(target.x), ty = Number(target.y), tz = Number(target.z);
    const dx = tx - ex, dy = ty - ey, dz = tz - ez;
    if (![ex, ey, ez, tx, ty, tz].every(Number.isFinite)) return false;
    if (blocker.kind === 'aabb') {
      const hit = segmentAabb(ex, ey, ez, dx, dy, dz, blocker.minX, blocker.maxX, blocker.minY, blocker.maxY, blocker.minZ, blocker.maxZ);
      if (!hit) return false;
      // Any overlap with the open interval (END_MARGIN, 1 - END_MARGIN) blocks.
      return hit[1] > END_MARGIN && hit[0] < 1 - END_MARGIN;
    }
    const cs = Math.cos(blocker.yaw || 0), sn = Math.sin(blocker.yaw || 0);
    const rx = ex - blocker.cx, rz = ez - blocker.cz;
    const ox = rx * cs - rz * sn, oz = rx * sn + rz * cs;
    const ldx = dx * cs - dz * sn, ldz = dx * sn + dz * cs;
    for (const b of blocker.boxes) {
      const hit = segmentAabb(ox, ey, oz, ldx, dy, ldz, b.x0, b.x1, b.y0, b.y1, b.z0, b.z1);
      if (hit && hit[1] > END_MARGIN && hit[0] < 1 - END_MARGIN) return true;
    }
    return false;
  }
  // First blocker on the eye->target segment, or null when the line is clear.
  function firstBlocker(eye, target, blockers) {
    if (!finitePoint(eye) || !finitePoint(target)) return null;
    for (const b of blockers || []) if (segmentHitsBlocker(eye, target, b)) return b;
    return null;
  }

  // ---- reach -----------------------------------------------------------------
  // Distance from the eye to the nearest point of the container's volume.
  function nearestContainerDistance(eye, rec) {
    const spec = containerSpec(rec && rec.type);
    const pos = containerPosition(rec);
    if (!spec || !pos || !finitePoint(eye)) return Infinity;
    const ey = Number(eye.y);
    let dy = 0;
    if (ey < pos.base) dy = pos.base - ey;
    else if (ey > pos.base + spec.height) dy = ey - (pos.base + spec.height);
    if (spec.shape === 'cylinder') {
      const horizontal = Math.max(0, Math.hypot(Number(eye.x) - pos.x, Number(eye.z) - pos.z) - spec.radius);
      return Math.hypot(horizontal, dy);
    }
    // Rotated box: transform the eye into the box's local frame, clamp to the
    // half extents and measure to the nearest point on the box.
    const cs = Math.cos(pos.yaw || 0), sn = Math.sin(pos.yaw || 0);
    const rx = Number(eye.x) - pos.x, rz = Number(eye.z) - pos.z;
    const lx = rx * cs - rz * sn, lz = rx * sn + rz * cs;
    const cx = Math.max(-spec.width / 2, Math.min(spec.width / 2, lx));
    const cz = Math.max(-spec.depth / 2, Math.min(spec.depth / 2, lz));
    return Math.hypot(lx - cx, lz - cz, dy);
  }

  // Evaluate the shared policy. `blockers` may be passed precomputed (for
  // repeated checks against one world snapshot); otherwise they are collected
  // from `builds` and `deployables`. `reach` optionally overrides the spec reach.
  // Returns { ok, reason: null|'unknown_container'|'invalid_position'|'too_far'|'occluded',
  //           distance, reach, blocker: label|null, target, eye }.
  function evaluateContainerAccess(options) {
    const o = options || {};
    const rec = o.container || null;
    const spec = containerSpec(rec && rec.type);
    const pos = containerPosition(rec);
    if (!spec || !pos) return { ok: false, reason: 'unknown_container', distance: Infinity, reach: 0, blocker: null, target: null, eye: null };
    const eye = o.eye;
    if (!finitePoint(eye)) return { ok: false, reason: 'invalid_position', distance: Infinity, reach: spec.reach, blocker: null, target: null, eye: null };
    const eyePoint = { x: Number(eye.x), y: Number(eye.y), z: Number(eye.z) };
    const target = { x: pos.x, y: pos.base + spec.targetHeight, z: pos.z };
    const reach = Number.isFinite(Number(o.reach)) ? Number(o.reach) : spec.reach;
    const distance = nearestContainerDistance(eyePoint, rec);
    if (!(distance <= reach + REACH_TOLERANCE)) {
      return { ok: false, reason: 'too_far', distance, reach, blocker: null, target, eye: eyePoint };
    }
    const blockers = o.blockers || collectBlockers(o.builds, o.deployables);
    const hit = firstBlocker(eyePoint, target, blockers);
    if (hit) return { ok: false, reason: 'occluded', distance, reach, blocker: hit.label, target, eye: eyePoint };
    return { ok: true, reason: null, distance, reach, blocker: null, target, eye: eyePoint };
  }

  return Object.freeze({
    CHEST_REACH, FURNACE_REACH, REACH_TOLERANCE, END_MARGIN,
    WALL_SPAN, WALL_HEIGHT, WALL_THICKNESS, DOOR_OPENING_WIDTH, DOOR_OPENING_HEIGHT,
    WINDOW_WIDTH, WINDOW_HEIGHT, WINDOW_SILL, WINDOW_GLASS_THICKNESS,
    SLAB_HALF, DOOR_BLOCK_HALF_WIDTH, DOOR_BLOCK_HALF_THICKNESS, DOOR_BLOCK_HEIGHT,
    WALL_TYPES, SLAB_TYPES, DOOR_TYPES, CONTAINER_SPECS,
    containerSpec, containerPosition, containerTargetPoint, wallFragments,
    collectBlockers, buildBlockersFor, segmentAabb, firstBlocker, nearestContainerDistance, evaluateContainerAccess,
  });
});
