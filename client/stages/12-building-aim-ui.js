'use strict';
// Dust client stage: Floor/wall/stairs candidate generation and gaze-only ranking, aim/ghost preview, radial menu, build input and debug API.
// Loaded in manifest order by client/boot.js as a classic script so stages share
// the same global lexical environment. See client/README.md before editing.
// ---- candidate generation -------------------------------------------
// Every slot of the given type within reach of the aim, validated and sorted
// nearest-first — except a valid edge-flush join near the aim, which outranks
// everything else so a foundation placed beside an existing one snaps instead
// of drifting free at the raw aim point. Each entry:
// { slot, d, ok, reason, snap }.
function candidatesFor(type, aim) {
  const out = [];
  const reach2 = (BUILD_REACH + 0.5) * (BUILD_REACH + 0.5);
  const push = (slot, snap, meta) => {
    const v = validateSlot(slot);
    out.push({ slot, d: v.d, ok: v.ok, reason: v.reason, snap: !!snap, ...(meta || {}) });
  };
  const near = (x, z) => (x - aim.x) * (x - aim.x) + (z - aim.z) * (z - aim.z) <= reach2;

  if (type === 'foundation_sq' || type === 'foundation_tri') {
    // Edge-flush join sockets: near an existing foundation, offer the mirrored
    // centre that shares each edge, at the yaw that lays one of the joiner's
    // edges along it. Solving the yaw per edge (rather than copying the
    // neighbour's) lets a square join a triangle edge and vice versa.
    // Each socket offers THREE levels at the same XZ/yaw: the same-level join
    // (step 0) and the two half-wall (1.5 m) stepped joins: one step UP (+1)
    // or one step DOWN (-1) from the neighbour's top. Stage 12's look pass
    // uses the gaze to choose between them; every variant goes through the
    // same shared height/terrain legality as any other foundation.
    const sockets = [];
    for (const f of BUILD.pieces) {
      if (f.type !== 'foundation_sq' && f.type !== 'foundation_tri') continue;
      const edges = polyEdges(foundationPoly(f.type, f.x, f.z, f.yaw));
      for (let e = 0; e < edges.length; e++) {
        const N = edges[e].n, M = edges[e].mid;
        // The joiner presents the opposite normal across the shared edge.
        const target = Math.atan2(-N[1], -N[0]);
        // Park the joiner's centre one centroid-to-edge distance beyond the
        // shared edge, on the neighbour's far side, so the joiner's own edge
        // lands exactly on the neighbour's edge. Mirroring the neighbour's
        // centre instead only works between two squares (or two triangles): a
        // triangle's centre sits ~0.87 m from its edge, not 1.5 m, so the
        // mirrored slot leaves a ~0.63 m gap between the two faces.
        const r = type === 'foundation_sq' ? BUILD_CELL / 2 : TRI_R / 2;
        const cx = M[0] + N[0] * r, cz = M[1] + N[1] * r;
        const dd = (cx - aim.x) * (cx - aim.x) + (cz - aim.z) * (cz - aim.z);
        if (dd <= SNAP_JOIN2) {
          sockets.push({ f, e, M, cx, cz, yaw: snapYaw(type, target, f.yaw), dist: dd, top: f.maxY });
        }
      }
    }
    sockets.sort((a, b) => a.dist - b.dist);
    const meta = (s, step) => ({
      step,
      socketKey: s.f.id + ':' + s.e,
      socketTop: s.top, snapX: s.M[0], snapZ: s.M[1], socketX: s.cx, socketZ: s.cz,
      aimBased: true, socketRank: s.dist,
    });
    for (const s of sockets) {
      for (const step of [0, 1, -1]) {
        push({ type, x: s.cx, z: s.cz, yaw: s.yaw, snapTo: s.f.id, step }, true, meta(s, step));
      }
    }
    // Free placement: the preview follows the aim, rotated with the view so a
    // triangle always points away from the player and a square stays aligned.
    const v = viewYaw();
    push({ type, x: aim.x, z: aim.z, yaw: type === 'foundation_tri' ? v - Math.PI / 2 : -v });
  } else if (IS_WALL(type)) {
    // Foundation edges (the ground storey).
    for (const f of BUILD.pieces) {
      if (f.type !== 'foundation_sq' && f.type !== 'foundation_tri') continue;
      const edges = polyEdges(foundationPoly(f.type, f.x, f.z, f.yaw));
      for (let e = 0; e < edges.length; e++) {
        if (near(edges[e].mid[0], edges[e].mid[1])) push({ type, fid: f.id, e });
      }
    }
    // Floor edges (upper storeys): the same edge sockets a foundation gives,
    // seated on the slab top — this is what lets a building grow past one
    // storey instead of being stuck with walls only on foundations.
    for (const p of BUILD.pieces) {
      if (!IS_FLOOR(p.type) || !p.d) continue;
      const edges = polyEdges(p.d.poly);
      for (let e = 0; e < edges.length; e++) {
        if (near(edges[e].mid[0], edges[e].mid[1])) push({ type, sup: p.id, e });
      }
    }
    // Wall tops: the next storey stacks straight up on an existing wall.
    for (const p of BUILD.pieces) {
      if (!IS_WALL(p.type) || !p.d) continue;
      if (near(p.d.mid[0], p.d.mid[1])) push({ type, sup: p.id });
    }
  } else if (IS_FLOOR(type)) {
    // A floor placed over a foundation is that foundation's elevated slab;
    // aiming inside the footprint makes it the preferred join.
    for (const f of BUILD.pieces) {
      if (!IS_FOUND(f.type)) continue;
      if (!near(f.x, f.z)) continue;
      // Aiming inside a foundation's footprint means the slab it carries is
      // the join the player meant, so it outranks the free slot below.
      const over = pointInPoly([aim.x, aim.z], foundationPoly(f.type, f.x, f.z, f.yaw));
      push({ type, fid: f.id }, over);
    }
    // Floors also snap edge-flush to other floors. Every edge-adjacent slot
    // around the slab underfoot is offered (so the player can extend the
    // platform in any direction they face); other built floors within reach
    // can supply the next free tile along an already larger platform.
    const ctx2 = (BUILD_REACH + BUILD_CELL * 2) * (BUILD_REACH + BUILD_CELL * 2);
    const { underfoot, others, wallTops } = floorJoinAnchors();
    for (const p of underfoot)
      for (const slot of floorJoinSlots(type, p)) push(slot, true);
    for (const p of others) {
      if (!near(p.x, p.z) && (p.x - pos.x) ** 2 + (p.z - pos.z) ** 2 > ctx2) continue;
      for (const slot of floorJoinSlots(type, p)) push(slot, true);
    }
    // Wall tops are anchors too. This is what lets the first upper-storey
    // floor attach to a wall on the second floor or higher even before any
    // floor slab exists at that height.
    for (const p of wallTops) {
      const px = p.d.cx, pz = p.d.cz;
      if (!near(px, pz) && (px - pos.x) ** 2 + (pz - pos.z) ** 2 > ctx2) continue;
      for (const slot of floorJoinSlots(type, p)) push(slot, true);
    }
  } else if (type === 'l_stairs' || type === 'u_stairs') {
    // L/U stairs seat on the walking surface of a square foundation or square
    // floor only — never a triangular tile or bare ground. Aim inside a
    // support top and the slot snaps to that tile: the piece centres itself on
    // the support centre in computePlacement, and the yaw is the support's own
    // yaw offset by the quarter turns cycled with R. Stacked supports (a floor
    // over a foundation) resolve to the topmost surface under the aim.
    const rot = BUILD.stairRot * (Math.PI / 2);
    let best = null;
    for (const p of BUILD.pieces) {
      if (!IS_SUPPORT_TOP(p.type) || !p.d) continue;
      const topPoly = p.type === 'foundation_sq' ? foundationPoly(p.type, p.x, p.z, p.yaw) : p.d.poly;
      if (!pointInPoly([aim.x, aim.z], topPoly)) continue;
      if (!best || p.maxY > best.maxY + 1e-6) best = p;
    }
    if (best) push({ type, sup: best.id, x: best.x, z: best.z, yaw: best.yaw + rot }, true);
  } else if (type === 'stairs') {
    for (const f of BUILD.pieces) {
      if (f.type !== 'foundation_sq' && f.type !== 'foundation_tri') continue;
      const edges = polyEdges(foundationPoly(f.type, f.x, f.z, f.yaw));
      for (let e = 0; e < edges.length; e++) {
        if (!wallOrStairOnEdge(f, e) && near(edges[e].mid[0], edges[e].mid[1]))
          push({ type, fid: f.id, e });
      }
    }
  }
  const distOf = (c) => {
    const d = c.d || {};
    const px = d.mid ? d.mid[0] : d.cx, pz = d.mid ? d.mid[1] : d.cz;
    return (px - aim.x) * (px - aim.x) + (pz - aim.z) * (pz - aim.z);
  };
  out.sort((a, b) => {
    // A valid join outranks the free slot even when the free one is closer,
    // because snapping to the neighbour edge is what the player meant to do;
    // everything else falls back to nearest-first.
    const sa = a.ok && a.snap ? 0 : 1, sb = b.ok && b.snap ? 0 : 1;
    if (sa !== sb) return sa - sb;
    return distOf(a) - distOf(b);
  });
  return out;
}

// Entry distance of a world-space ray into a yaw-oriented box, or null when
// the ray misses it. Origin inside the box returns 0. Used to ask which piece
// outlines the player is actually looking through.
function rayOBBEntry(o, dir, cx, cy, cz, hx, hy, hz, yaw) {
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  const dx = o.x - cx, dy = o.y - cy, dz = o.z - cz;
  const ox = dx * cs - dz * sn, oz = dx * sn + dz * cs;
  const rx = dir.x * cs - dir.z * sn, ry = dir.y, rz = dir.x * sn + dir.z * cs;
  let tMin = 0, tMax = Infinity;
  for (const [p, r, h] of [[ox, rx, hx], [dy, ry, hy], [oz, rz, hz]]) {
    if (Math.abs(r) < 1e-9) {
      if (p < -h || p > h) return null;
      continue;
    }
    let a = (-h - p) / r, b = (h - p) / r;
    if (a > b) { const s = a; a = b; b = s; }
    if (a > tMin) tMin = a;
    if (b < tMax) tMax = b;
    if (tMin > tMax) return null;
  }
  return tMax >= 0 ? tMin : null;
}

// Entry distance of a world-space view ray into a horizontal, convex floor
// slab (its footprint polygon extruded from bottomY to topY), or null when the
// ray misses it. Floors on upper storeys live above the eye, so looking UP at
// one must test its real 3D volume; a downward-only ray/top-plane or a ground
// aim point cannot tell which elevated tile the reticle is actually over.
function rayFloorSlabEntry(o, dir, poly, bottomY, topY) {
  if (!poly || !poly.length) return null;
  const EPS = 1e-6;
  let tMin = 0, tMax = Infinity;
  // Vertical extent of the slab.
  if (Math.abs(dir.y) < 1e-9) {
    if (o.y < bottomY - EPS || o.y > topY + EPS) return null;
  } else {
    let a = (bottomY - o.y) / dir.y, b = (topY - o.y) / dir.y;
    if (a > b) { const s = a; a = b; b = s; }
    if (a > tMin) tMin = a;
    if (b < tMax) tMax = b;
    if (tMin > tMax + EPS) return null;
  }
  // Horizontal interior is the intersection of the edge half-planes. The
  // footprint generators wind counter-clockwise, so (ez, -ex) points outward.
  for (let k = 0; k < poly.length; k++) {
    const a = poly[k], b = poly[(k + 1) % poly.length];
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const len = Math.hypot(ex, ez) || 1;
    const nx = ez / len, nz = -ex / len;
    const po = (o.x - a[0]) * nx + (o.z - a[1]) * nz;
    const dr = dir.x * nx + dir.z * nz;
    if (Math.abs(dr) < 1e-9) {
      if (po > EPS) return null;
      continue;
    }
    const t = -po / dr;
    if (dr > 0) {
      if (t < tMax) tMax = t;
    } else if (t > tMin) tMin = t;
    if (tMin > tMax + EPS) return null;
  }
  return tMax >= 0 ? tMin : null;
}

const _lookO = new THREE.Vector3(), _lookD = new THREE.Vector3();

// ---- stepped foundation gaze rule ------------------------------------------
// The snap point of a foundation socket is its shared edge midpoint at the
// neighbour's top T. The view ray's height is evaluated at the snap point's
// depth along the camera's horizontal forward direction; its offset from T
// selects which of the three levels at that same XZ socket is offered:
//   ray >= +GAZE above T -> looking up   -> +1 half-wall step (T + 1.5 m)
//   ray <= -GAZE below T -> looking down -> -1 half-wall step (T - 1.5 m)
//   otherwise            -> looking level -> same-level edge-flush join (T)
// GAZE = 1.2 m = 80% of the 1.5 m step, so aiming at the ground inside the
// tile, at the edge or at the neighbour's top keeps the same-level join; the
// stepped join needs a deliberate raise/lower of the reticle. One step max per
// placement, and a stepped join only ever attaches to an existing foundation.
// All three levels still go through the shared legality rule: an illegal
// stepped level is shown red with its clear rejection reason.
const FOUNDATION_GAZE = FOUNDATION_STEP * 0.8;
const FOUNDATION_RAY_SIDE = { foundation_sq: 1.4, foundation_tri: 1.0 };
function foundationGazeStep(rayY, top) {
  const delta = rayY - top;
  if (delta >= FOUNDATION_GAZE) return 1;
  if (delta <= -FOUNDATION_GAZE) return -1;
  return 0;
}

// ---- gaze-only placement outline -------------------------------------
// The outline is chosen from the current piece and the direction the camera
// is actually looking, never by cycling a list:
//   * walls/window walls/doorway walls: every socket is tested as its exact
//     oriented wall volume. Only the volumes the centre view ray passes
//     through (and which are not hidden behind existing geometry) survive.
//     Looking at the top of a wall therefore hits that wall's next-storey
//     socket, not a foundation edge behind/below it.
//   * L/U stairs: a square support is aimed when the view ray either lands on
//     its top surface or enters the stair's tile volume from outside. This
//     works whether the aimed tile is the one underfoot or the neighbour in
//     front; nothing behind the camera or hidden under a stacked support is
//     offered.
//   * foundations/floors: the aimed ground point still anchors the existing
//     snap/free candidates, filtered to those in front of the camera.
// Valid aimed candidates outrank blocked ones, then the nearest along the
// view ray (or nearest the aim for ground-placed pieces) supplies the outline.
function lookCandidatesFor(type, aim) {
  const o = _lookO.copy(camera.position);
  camera.getWorldDirection(_lookD);
  const ray = new THREE.Raycaster(o, _lookD, 0, BUILD_REACH + 4);
  const sceneHit = ray.intersectObjects(BUILD.pieces.map((p) => p.group), true);
  const hitDist = sceneHit.length ? sceneHit[0].distance : Infinity;
  const reach2 = BUILD_REACH * BUILD_REACH;
  const markReach = (c) => {
    const d = c.d || {};
    const px = d.cx != null ? d.cx : (d.mid ? d.mid[0] : c.slot.x);
    const pz = d.cz != null ? d.cz : (d.mid ? d.mid[1] : c.slot.z);
    if (px != null && pz != null &&
        (px - pos.x) * (px - pos.x) + (pz - pos.z) * (pz - pos.z) > reach2) {
      c.ok = false; c.reason = 'too far';
    }
    return c;
  };
  let out = [];

  if (IS_WALL(type)) {
    // Generate every wall-family socket around the player, then let the ray
    // pick the one being looked at.
    const here = new THREE.Vector3(pos.x, groundAt(pos.x, pos.z), pos.z);
    for (const c of candidatesFor(type, here)) {
      const d = c.d;
      if (!d || !d.mid) continue;
      const halfH = (d.top - d.base) / 2;
      const t = rayOBBEntry(o, _lookD, d.mid[0], d.base + halfH, d.mid[1],
        BUILD_CELL / 2 + 0.04, halfH + 0.04, WALL_T / 2 + 0.05, d.yaw);
      if (t === null || t > hitDist + 0.15) continue;
      c.lookT = t;
      out.push(markReach(c));
    }
    out.sort((a, b) => ((a.ok ? 0 : 1) - (b.ok ? 0 : 1)) || (a.lookT - b.lookT));
    // The outline is always the closest *placeable* aimed socket. Only when
    // every aimed socket is blocked do we keep a red invalid outline for
    // feedback (an occupied wall-top's duplicate ghost below it is discarded
    // in the normal case because the upper socket is valid).
    const valid = out.filter((c) => c.ok);
    return valid.length ? valid : out;
  }

  if (type === 'l_stairs' || type === 'u_stairs') {
    const rot = BUILD.stairRot * (Math.PI / 2);
    const half = BUILD_CELL / 2;
    for (const p of BUILD.pieces) {
      if (!IS_SUPPORT_TOP(p.type) || !p.d) continue;
      const cx = p.d.cx, cz = p.d.cz, top = p.maxY, yaw = p.yaw;
      // A support buried directly under another support is not the surface
      // being looked at (the upper floor hides it).
      if (BUILD.pieces.some((q) => q !== p && IS_SUPPORT_TOP(q.type) && q.d &&
          q.maxY > top + 1e-4 && Math.abs(q.d.cx - cx) < 1e-3 && Math.abs(q.d.cz - cz) < 1e-3)) continue;
      const cs = Math.cos(yaw), sn = Math.sin(yaw);
      // Top-surface hit.
      let topT = null;
      if (Math.abs(_lookD.y) > 1e-8) {
        const t = (top - o.y) / _lookD.y;
        if (t > 1e-6) {
          const px = o.x + _lookD.x * t, pz = o.z + _lookD.z * t;
          const rx = px - cx, rz = pz - cz;
          if (Math.abs(rx * cs - rz * sn) <= half && Math.abs(rx * sn + rz * cs) <= half) topT = t;
        }
      }
      // Exterior ray entering the stair/prism volume over this support.
      const dx = o.x - cx, dz = o.z - cz;
      const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
      const originInside = Math.abs(lx) < half - 1e-5 && Math.abs(lz) < half - 1e-5 &&
        o.y > top + 1e-4 && o.y < top + WALL_H - 1e-4;
      let t = null;
      if (originInside) {
        if (topT !== null) t = topT;
      } else {
        const entry = rayOBBEntry(o, _lookD, cx, top + WALL_H / 2, cz,
          half, WALL_H / 2, half, yaw);
        if (entry !== null) t = entry;
        if (topT !== null && (t === null || topT < t)) t = topT;
      }
      if (t === null || t > hitDist + 0.2) continue;
      const slot = { type, sup: p.id, x: p.d.x, z: p.d.z, yaw: yaw + rot };
      const v = validateSlot(slot);
      out.push(markReach({ slot, d: v.d, ok: v.ok, reason: v.reason, snap: true, lookT: t }));
    }
    out.sort((a, b) => ((a.ok ? 0 : 1) - (b.ok ? 0 : 1)) || (a.lookT - b.lookT));
    const valid = out.filter((c) => c.ok);
    return valid.length ? valid : out;
  }

  if (IS_FLOOR(type)) {
    // Aimed foundation slabs keep their existing snap priority. Otherwise a
    // valid edge-flush floor-to-floor join in front of the player wins:
    // first around the actual slab underfoot, then around other built floors
    // (which lets a multi-tile platform grow at its forward frontier). A free
    // mid-air tile is never offered.
    const footIds = new Set(floorJoinAnchors().underfoot.map((p) => p.id));
    let fx = _lookD.x, fz = _lookD.z;
    const fl = Math.hypot(fx, fz);
    if (fl > 1e-6) { fx /= fl; fz /= fl; }
    else { fx = -Math.sin(headYaw); fz = -Math.cos(headYaw); }
    const rx = -fz, rz = fx;
    for (const c of candidatesFor(type, aim)) {
      const d = c.d || {};
      const px = d.cx != null ? d.cx : c.slot.x, pz = d.cz != null ? d.cz : c.slot.z;
      if (px == null || pz == null) continue;
      let tier = 0, lateral = 0, along = 0, align = 0, aimDist = 0, aimX = aim.x, aimZ = aim.z;
      // The reticle's real 3D ray is the primary aiming signal. A floor on an
      // upper storey is seen at its own height, not where the ray would land
      // on the ground; rank an actual volume hit ahead of any fallback.
      const rayT = rayFloorSlabEntry(o, _lookD, d.poly, d.minY, d.maxY);
      if (c.slot.snapFloor != null) {
        const anchor = pieceById(c.slot.snapFloor);
        if (!anchor) continue;
        const ux0 = px - anchor.x, uz0 = pz - anchor.z;
        const ul = Math.hypot(ux0, uz0) || 1;
        align = (ux0 * fx + uz0 * fz) / ul;
        const relx = px - pos.x, relz = pz - pos.z;
        along = relx * fx + relz * fz;
        lateral = Math.abs(relx * rx + relz * rz);
        if (footIds.has(anchor.id)) tier = 1;       // the slab underfoot
        else if (IS_FLOOR(anchor.type)) tier = 2;    // other floors' forward edges
        else if (IS_WALL(anchor.type)) tier = 2;     // wall-top seats at any storey
        else continue;                               // foundations only when underfoot
        // The old ranking used only horizontal view heading, so standing off
        // centre and looking diagonally could snap to the wrong side of the
        // tile even though the reticle clearly aimed at another valid edge.
        // Intersect the actual centre ray with this candidate's floor-top
        // plane and score by distance from that aimed point to its footprint.
        // Inside the footprint means zero (the reticle is literally on the
        // tile that would be placed).
        // Project the real reticle ray onto this candidate's own top plane.
        // Works both looking DOWN at a ground/floor tile and UP at an elevated
        // wall-top/floor tile. A small angular offset from a tile is therefore
        // scored by actual distance to that tile, not by horizontal heading.
        if (Math.abs(_lookD.y) > 1e-6) {
          const tt = (d.top - o.y) / _lookD.y;
          if (tt > 1e-6) { aimX = o.x + _lookD.x * tt; aimZ = o.z + _lookD.z * tt; }
        }
        const poly = d.poly || (anchor.d && anchor.d.poly);
        if (poly) {
          if (!pointInPoly([aimX, aimZ], poly)) {
            const [qx, qz] = closestOnPoly(poly, aimX, aimZ);
            aimDist = Math.hypot(aimX - qx, aimZ - qz);
          }
        } else aimDist = Math.hypot(px - aimX, pz - aimZ);
      } else {
        // Floor slab carried by a foundation: aimed (snap) beats merely nearby.
        tier = c.snap ? 0 : 3;
        lateral = Math.hypot(px - aim.x, pz - aim.z);
        along = lateral;
      }
      markReach(c);
      c._floorTier = tier; c._floorLateral = lateral; c._floorAlong = along; c._floorAlign = align;
      c._floorAimDist = aimDist; c._floorAimX = aimX; c._floorAimZ = aimZ;
      c._floorRayT = rayT;
      out.push(c);
    }
    out.sort((a, b) => {
      const va = a.ok ? 0 : 1, vb = b.ok ? 0 : 1;
      if (va !== vb) return va - vb;
      // If the reticle ray actually enters a floor slab (top, underside or
      // side), that tile is literally being aimed at. The nearest entered slab
      // is the one the player can see at the crosshair. This handles elevated
      // and upward views, where the old top-plane/ground projection had no hit
      // and silently fell back to a different tile.
      if (a._floorRayT != null || b._floorRayT != null) {
        if (a._floorRayT == null) return 1;
        if (b._floorRayT == null) return -1;
        if (Math.abs(a._floorRayT - b._floorRayT) > 1e-4) return a._floorRayT - b._floorRayT;
      }
      const as = a.slot.snapFloor != null ? 1 : 0, bs = b.slot.snapFloor != null ? 1 : 0;
      if (as !== bs) return as - bs; // aimed foundation-slab ceiling stays preferred
      if (as === 1) {
        // Edge-join candidates: the reticle's actual aimed plane point decides
        // which valid tile is selected, regardless of which anchor owns it or
        // which cardinal direction merely has the larger heading dot product.
        if (Math.abs(a._floorAimDist - b._floorAimDist) > 1e-3) return a._floorAimDist - b._floorAimDist;
        // Equidistant (e.g. aiming exactly at a corner): prefer the tile more
        // directly ahead, then the slab actually underfoot.
        if (a._floorTier !== b._floorTier) return a._floorTier - b._floorTier;
        if (Math.abs(a._floorAlign - b._floorAlign) > 1e-6) return b._floorAlign - a._floorAlign;
      } else if (Math.abs(a._floorLateral - b._floorLateral) > 1e-3) {
        return a._floorLateral - b._floorLateral;
      }
      if (Math.abs(a._floorAlong - b._floorAlong) > 1e-3) return a._floorAlong - b._floorAlong;
      return a._floorLateral - b._floorLateral;
    });
    const valid = out.filter((c) => c.ok);
    return valid.length ? valid : out;
  }

  // ---- Foundations: gaze-chosen level at the aimed edge-flush socket --------
  // Every existing foundation edge gives a socket at the same XZ/yaw for all
  // three levels: same-level (0), +1 half-wall step (+1.5 m) and -1 half-wall
  // step (-1.5 m). A socket is aimed either by the ground aim point (the
  // original, aim-anchored rule) or purely by the view ray: the ray's
  // horizontal line passes over the socket tile while the reticle is still on
  // the socket's vertical column (up to the top step + gaze). Looking higher
  // than that is a free/sky placement, not a socket aim.
  const fl = Math.hypot(_lookD.x, _lookD.z);
  const rayHoriz = fl > 1e-6 ? { fx: _lookD.x / fl, fz: _lookD.z / fl, slope: _lookD.y / fl } : null;
  const rayAt = (sx, sz) => {
    if (!rayHoriz) return null;
    const depth = (sx - o.x) * rayHoriz.fx + (sz - o.z) * rayHoriz.fz;
    if (depth <= 0.15) return null;
    const lateral = Math.abs((sx - o.x) * rayHoriz.fz - (sz - o.z) * rayHoriz.fx);
    return { depth, lateral, y: o.y + rayHoriz.slope * depth };
  };
  const sockets = [];
  for (const f of BUILD.pieces) {
    if (f.type !== 'foundation_sq' && f.type !== 'foundation_tri') continue;
    const edges = polyEdges(foundationPoly(f.type, f.x, f.z, f.yaw));
    for (let e = 0; e < edges.length; e++) {
      const N = edges[e].n, M = edges[e].mid;
      const target = Math.atan2(-N[1], -N[0]);
      const r = type === 'foundation_sq' ? BUILD_CELL / 2 : TRI_R / 2;
      const cx = M[0] + N[0] * r, cz = M[1] + N[1] * r;
      const aimDist = (cx - aim.x) * (cx - aim.x) + (cz - aim.z) * (cz - aim.z);
      const aimBased = aimDist <= SNAP_JOIN2;
      // Ray aiming is judged at the SNAP POINT depth (the shared edge midpoint):
      // the horizontal ray must pass over the socket tile, and the reticle must
      // sit on the socket's vertical column at the snap point, from 1.2 m below
      // the top (look-down) to 1.2 m above the top step (look-up). Judging the
      // vertical band at the socket centre instead used to drop valid down-step
      // looks: a downward ray keeps falling over the 1.5 m from the edge to the
      // centre, so "look down at the snap point" could fall below the band.
      const ra = rayAt(cx, cz), rs = rayAt(M[0], M[1]);
      const rayBased = !!(rayHoriz && ra && rs && ra.depth > 0.4 && rs.depth > 0.15 && ra.lateral <= (FOUNDATION_RAY_SIDE[type] || 1.2) &&
        rs.y >= f.maxY - FOUNDATION_STEP - FOUNDATION_GAZE && rs.y <= f.maxY + FOUNDATION_STEP + FOUNDATION_GAZE);
      if (!aimBased && !rayBased) continue;
      // Keep only sockets in front of the camera (existing rule).
      if ((cx - o.x) * _lookD.x + (cz - o.z) * _lookD.z <= 0) continue;
      const gaze = rs ? foundationGazeStep(rs.y, f.maxY) : 0;
      const rank = aimBased ? aimDist : 1e6 + rs.depth + ra.lateral * 0.5;
      sockets.push({ f, e, M, cx, cz, yaw: snapYaw(type, target, f.yaw), top: f.maxY, aimDist, aimBased, rayBased, ra, rs, gaze, rank });
    }
  }
  // Primary socket: nearest ground-aim socket, else nearest along the ray.
  // Its gaze-preferred level is the outline even when the terrain refuses it,
  // so a look-up/look-down on unsuitable ground shows the stepped ghost red
  // with its clear reason; the same-level join stays next in the list.
  let primaryKey = null, primaryRank = Infinity;
  for (const s of sockets) { if (s.rank < primaryRank) { primaryRank = s.rank; primaryKey = s.f.id + ':' + s.e; } }
  for (const s of sockets) {
    const key = s.f.id + ':' + s.e, isPrimary = key === primaryKey;
    for (const step of [0, 1, -1]) {
      const slot = { type, x: s.cx, z: s.cz, yaw: s.yaw, snapTo: s.f.id, step };
      const v = validateSlot(slot);
      if (!v) continue;
      const c = { slot, d: v.d, ok: v.ok, reason: v.reason, snap: true, step,
        socketKey: key, socketTop: s.top, snapX: s.M[0], snapZ: s.M[1], socketX: s.cx, socketZ: s.cz };
      markReach(c);
      c._found = { key, isPrimary, gaze: s.gaze, preferred: step === s.gaze,
        gazeRank: step === s.gaze ? 0 : (step === 0 ? 1 : 2), socketRank: s.rank, lateral: s.ra ? s.ra.lateral : 0, ray: !s.aimBased };
      out.push(c);
    }
  }
  // Free placement candidates (the aim-anchored free slot) stay available too.
  for (const c of candidatesFor(type, aim)) {
    if (c.socketKey) continue; // sockets were rebuilt above with their gaze context
    const d = c.d || {};
    const px = d.cx != null ? d.cx : c.slot.x, pz = d.cz != null ? d.cz : c.slot.z;
    if (px == null || pz == null) continue;
    if ((px - o.x) * _lookD.x + (pz - o.z) * _lookD.z <= 0) continue;
    out.push(markReach(c));
  }
  const chosen = (c) => !!(c._found && c._found.isPrimary && c._found.preferred && (c.ok || c.reason !== 'too far'));
  out.sort((a, b) => {
    // 1. The gaze-selected level at the primary aimed socket is the outline.
    const ca = chosen(a) ? 0 : 1, cb = chosen(b) ? 0 : 1;
    if (ca !== cb) return ca - cb;
    // 2. Valid placements outrank blocked ones; an edge join outranks free.
    const va = a.ok ? 0 : 1, vb = b.ok ? 0 : 1; if (va !== vb) return va - vb;
    const sa = a.snap ? 0 : 1, sb = b.snap ? 0 : 1; if (sa !== sb) return sa - sb;
    if (sa === 0) {
      if (a._found.isPrimary !== b._found.isPrimary) return a._found.isPrimary ? -1 : 1;
      if (a._found.ray !== b._found.ray) return a._found.ray ? 1 : -1;
      if (a._found.socketRank !== b._found.socketRank) return a._found.socketRank - b._found.socketRank;
      if (a._found.gazeRank !== b._found.gazeRank) return a._found.gazeRank - b._found.gazeRank;
      return (a._found.lateral - b._found.lateral) || (a.step - b.step);
    }
    return 0;
  });
  return out;
}

// ---- aim point (screen centre, ground-marched) ----------------------
function buildAimPoint() {
  return screenToGround(window.innerWidth / 2, window.innerHeight / 2);
}

// ---- ghost preview --------------------------------------------------
function rebuildGhostFor(d) {
  if (BUILD.ghost) { buildGroup.remove(BUILD.ghost); BUILD.ghost = null; }
  const g = new THREE.Group();
  buildPieceInto(d, g, [], [], true);
  buildGroup.add(g);
  BUILD.ghost = g;
}

function updateGhost() {
  if (BUILD.mode !== 'build' || !BUILD.piece) {
    if (BUILD.ghost) { buildGroup.remove(BUILD.ghost); BUILD.ghost = null; }
    BUILD.ghostKey = '';
    updateBuildBar(null);
    return;
  }
  const aim = buildAimPoint();
  BUILD.aim.copy(aim);
  // Placement follows the gaze only: the list contains aimed spots, already
  // nearest-first, and the first one is always the outline. There is no
  // independent candidate index to cycle.
  BUILD.candidates = lookCandidatesFor(BUILD.piece, aim);
  BUILD.candIndex = 0;
  const cand = BUILD.candidates[0];
  if (!cand || !cand.d) {
    if (BUILD.ghost) { buildGroup.remove(BUILD.ghost); BUILD.ghost = null; }
    BUILD.ghostKey = '';
    updateBuildBar(cand || null);
    return;
  }
  const d = cand.d;
  // Foundation previews never rebuild geometry: their transforms are live
  // below, so the mesh always sits on the terrain under the aim and spins with
  // the view. Attached pieces rebuild when their support's edge data changes.
  // Every visual/geometry-affecting placement field belongs in the rebuild
  // signature. In particular floors snapped to two different edges/anchors
  // share fid/sup/yaw/top; omitting cx/cz left the OLD ghost on screen even
  // after the aimed candidate (and actual commit target) changed.
  const sig = IS_FOUND(d.type) ? d.type
    : [d.type, d.sup ?? '', d.fid ?? '', d.snapFloor ?? '', d.e ?? '', d.x ?? '', d.z ?? '',
       d.cx ?? '', d.cz ?? '', d.yaw, d.base ?? '', d.top ?? ''].join(',');
  if (sig !== BUILD.ghostKey) {
    BUILD.ghostKey = sig;
    rebuildGhostFor(d);
  }
  if (IS_FOUND(d.type) && BUILD.ghost) {
    const m = BUILD.ghost.children[0];
    const h = d.top - d.bottom;
    if (d.type === 'foundation_sq') {
      m.rotation.y = d.yaw;
      m.scale.set(BUILD_CELL, h, BUILD_CELL);
      m.position.set(d.cx, (d.top + d.bottom) / 2, d.cz);
    } else {
      m.rotation.y = -d.yaw;
      m.scale.set(1, h, 1);
      m.position.set(d.x, d.bottom, d.z);
    }
  }
  buildGhostMat.color.setHex(cand.ok ? 0x3dff88 : 0xff4455);
  updateBuildBar(cand);
}

// ---- radial menu ----------------------------------------------------
const radialEl = document.getElementById('radial');
const radialFxEl = document.getElementById('radialfx');
const radialCursorEl = document.getElementById('radial-cursor');
const buildbarEl = document.getElementById('buildbar');

function positionRadialCursor() {
  if (!radialCursorEl) return;
  // The arrow tip is the hotspot: SVG path tip sits at (2, 1) in its box.
  radialCursorEl.style.left = (mouse.x - 2) + 'px';
  radialCursorEl.style.top = (mouse.y - 1) + 'px';
}

function buildRadial() {
  if (!radialEl || !radialFxEl) return;
  radialEl.innerHTML = '';
  radialFxEl.innerHTML =
    '<div class="ring"></div>' +
    '<div class="hub"><div class="ic"></div><div class="nm"></div><div class="ds"></div></div>';
  BUILD_PIECES.forEach((p, k) => {
    const w = document.createElement('div');
    w.className = 'wedge';
    w.dataset.idx = String(k);
    // 0 at top, clockwise. The box centre lands at atan2 angle (step*k - 90)°,
    // which is exactly what radialWedge() maps a free cursor onto. The icon
    // counter-rotates to stay upright; the selection plate keeps the wedge's
    // rotated frame so it flares outward like a ring sector.
    // One evenly spaced wedge per manifest piece (11 at present, so 360/11°).
    const ang = k * (360 / BUILD_PIECES.length);
    w.innerHTML =
      '<div class="plate"></div>' +
      '<span class="ic" style="transform:rotate(' + (-ang) + 'deg)">' + pieceIcon(p.id) + '</span>' +
      '<span class="lbl">' + p.name + '</span>';
    w.style.transform = 'rotate(' + ang + 'deg) translateY(-280px)';
    radialEl.appendChild(w);
  });
  updateHubUI();
}
buildRadial();

// The hub shows the piece under the cursor (or the current piece while the
// menu is closed): big pictogram, name and a one-line description.
function updateHubUI() {
  if (!radialFxEl) return;
  const p = (BUILD.radialOpen ? BUILD_PIECES[BUILD.radialHi] : null) ||
    BUILD_PIECES.find((q) => q.id === BUILD.piece) || BUILD_PIECES[0];
  radialFxEl.querySelector('.hub .ic').innerHTML = pieceIcon(p.id);
  radialFxEl.querySelector('.hub .nm').textContent = p.name;
  radialFxEl.querySelector('.hub .ds').textContent = p.desc || '';
}

// The highlighted wedge is the one under the free mouse cursor: while the menu
// is up the pointer lock is released, so raw client coordinates map straight
// onto the evenly spaced sectors around the screen centre.
function radialWedge(count = BUILD_PIECES.length || 10) {
  const cx = window.innerWidth / 2, cy = window.innerHeight / 2;
  const dx = mouse.x - cx, dy = mouse.y - cy;
  // The cursor always opens in the middle of the hub; the hub itself selects
  // nothing. A wedge only becomes active once the cursor leaves the hub.
  const hub = radialFxEl && radialFxEl.querySelector('.hub');
  const hubR = hub ? hub.getBoundingClientRect().width / 2 : 100;
  if (Math.hypot(dx, dy) < hubR) return -1;
  const step = 360 / count;
  const k = Math.round((Math.atan2(dy, dx) * 180 / Math.PI + 90) / step);
  return ((k % count) + count) % count;
}

function openRadial() {
  if (BUILD.mode !== 'build' || !radialEl || BUILD.radialOpen) return;
  setSoftLock(false);
  BUILD.radialOpen = true;
  // Every opening starts the radial pointer at the exact screen/radial centre.
  mouse.x = window.innerWidth / 2;
  mouse.y = window.innerHeight / 2;
  BUILD.radialHi = -1;
  radialEl.style.display = 'flex';
  if (radialFxEl) radialFxEl.style.display = 'block';
  if (radialCursorEl) radialCursorEl.style.display = 'block';
  document.body.classList.add('radial-open');
  positionRadialCursor();
  updateRadialHighlight();
  // Deliberately keep native pointer lock: the visible arrow above is drawn at
  // the virtual pointer, and releasing RMB resumes camera look with zero gap.
  syncOverlay();
}

// Right-button release selects whatever wedge the cursor is on at that exact
// moment. apply=false is only for cancelling with Esc. A left click is never
// needed (and does not select) while the ring is held open.
function closeRadial(apply = true, relock = true) {
  if (!BUILD.radialOpen) return;
  BUILD.radialOpen = false;
  radialEl.style.display = 'none';
  if (radialFxEl) radialFxEl.style.display = 'none';
  if (radialCursorEl) radialCursorEl.style.display = 'none';
  for (const w of radialEl.children) w.classList.remove('hi');
  document.body.classList.remove('radial-open');
  if (apply && BUILD.radialHi >= 0 && BUILD.radialHi < BUILD_PIECES.length) setPiece(BUILD_PIECES[BUILD.radialHi].id);
  updateHubUI();
  // A normal radial already owns native pointer lock, so nothing needs to be
  // re-requested here. Only recover a genuinely unlocked/fallback state.
  if (relock && !locked) requestLock();
}

function updateRadialHighlight() {
  if (!radialEl || !BUILD.radialOpen) return;
  BUILD.radialHi = radialWedge();
  const wedges = radialEl.children;
  for (let k = 0; k < wedges.length; k++) wedges[k].classList.toggle('hi', k === BUILD.radialHi);
  updateHubUI();
}

// ============================================================================
// Hammer upgrade radial — SAME wheel DOM/CSS/helpers as the build-piece wheel
// (fixed wedges, virtual pointer under native pointer lock, hub + cursor).
// Four fixed tiers in manifest order; nothing reorders or disappears.
// ============================================================================
const UPGRADE = { open: false, hi: -1, target: null, currentTier: 'wood', openedAt: 0, distance: 0 };
const _upgradeRay = new THREE.Raycaster();
const TIER_ICONS = {
  wood: '<path d="M10 15 H38 V33 H10 Z"/><path d="M10 21 H38 M10 27 H38"/><path d="M15 15 V9 H33 V15"/>',
  stone: '<path d="M9 19 H39 V31 H9 Z"/><path d="M24 19 V31 M16 25 H32"/><path d="M13 13 H35 V19 H13 Z"/>',
  metal: '<path d="M12 10 H36 V38 H12 Z"/><path d="M12 18 H36 M12 30 H36"/><path d="M17 14 H19 M29 14 H31 M17 34 H19 M29 34 H31"/>',
  high_quality_metal: '<path d="M24 6 L42 24 L24 42 L6 24 Z"/><path d="M24 15 L33 24 L24 33 L15 24 Z"/><path d="M24 6 V15 M42 24 H33 M24 42 V33 M6 24 H15"/>',
};
function tierIcon(id) {
  return '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">' + (TIER_ICONS[id] || '') + '</svg>';
}
function localInventoryCount(itemId) {
  let n = 0;
  for (const s of inv) if (s && s.id === itemId && s.count > 0) n += s.count;
  return n;
}
function localConsumeInventory(cost) {
  for (const [id, n] of Object.entries(cost || {})) if (localInventoryCount(id) + 1e-9 < n) return false;
  for (const [id, n] of Object.entries(cost || {})) {
    let left = n;
    for (let i = 0; i < inv.length && left > 1e-9; i++) {
      const s = inv[i]; if (!s || s.id !== id || !(s.count > 0)) continue;
      const take = Math.min(s.count, left); s.count -= take; left -= take;
      if (s.count <= 1e-9) inv[i] = null;
    }
  }
  return true;
}
function upgradeQuote(piece, tierId) {
  const current = normalizeTier(piece && piece.tier);
  const from = tierIndex(current), to = tierIndex(tierId);
  const cost = buildCost(piece ? piece.type : '', tierId) || {};
  const entry = Object.entries(cost)[0] || [TIERS[to].resource, 0];
  const item = entry[0], amount = entry[1];
  const have = localInventoryCount(item);
  const missing = Math.max(0, amount - have);
  const isCurrent = tierId === current;
  const isHigher = to > from;
  const affordable = have + 1e-9 >= amount;
  return { tierId, tier: TIERS[to], item, itemName: (ITEMS[item] && ITEMS[item].name) || item, amount, have, missing, isCurrent, isHigher, affordable, canPick: isHigher && affordable };
}
function hammerTarget() {
  if (!BUILD.pieces.length) return null;
  camera.updateMatrixWorld(true);
  _upgradeRay.setFromCamera(CENTER_NDC, camera);
  const hits = _upgradeRay.intersectObjects(buildGroup.children, true);
  for (const h of hits) {
    if (h.distance > BUILD_REACH + 0.05) break;
    let obj = h.object;
    while (obj && obj.parent !== buildGroup) obj = obj.parent;
    if (!obj) continue;
    const piece = BUILD.pieces.find((p) => p.group === obj);
    if (piece) return { piece, distance: h.distance, point: h.point };
  }
  return null;
}
function buildUpgradeRadialDOM() {
  if (!radialEl || !radialFxEl) return;
  radialEl.innerHTML = '';
  radialFxEl.innerHTML =
    '<div class="ring"></div>' +
    '<div class="hub"><div class="ic"></div><div class="nm"></div><div class="ds"></div></div>';
  TIERS.forEach((t, k) => {
    const w = document.createElement('div');
    w.className = 'wedge tier';
    w.dataset.tier = t.id; w.dataset.idx = String(k);
    const ang = k * 90;
    w.innerHTML =
      '<div class="plate"></div>' +
      '<span class="ic" style="transform:rotate(' + (-ang) + 'deg)">' + tierIcon(t.id) + '</span>' +
      '<span class="lbl" style="transform:rotate(' + (-ang) + 'deg)"></span>';
    w.style.transform = 'rotate(' + ang + 'deg) translateY(-280px)';
    radialEl.appendChild(w);
  });
}
function upgradeBlockedByUI() {
  return !!(chatOpen || invOpen || optionsOpen || craftOpen || furnaceOpen || furnaceRadialOpen || backpackOpen || chestOpen || codePadOpen || codeLockRadialOpen ||
    // Sleeping bag / Tool Cupboard hold-E wheels and the bag dialog own the
    // same screen and input: the hammer upgrade wheel yields to them.
    (typeof deployUiBlocking === 'function' && deployUiBlocking()));
}
function openUpgradeRadial() {
  if (UPGRADE.open || BUILD.mode === 'build' || !radialEl || !radialFxEl) return false;
  if (playerDead || !(health > 0) || vmId !== 'hammer') return false;
  const held = inv[HOTBAR_START + selected];
  if (!held || held.id !== 'hammer' || !(held.count > 0)) return false;
  if (upgradeBlockedByUI() || !hasPointerControl()) return false;
  const hit = hammerTarget();
  if (!hit || !isStructuralPiece(hit.piece.type)) return false;
  setSoftLock(false);
  UPGRADE.open = true; UPGRADE.hi = -1; UPGRADE.target = hit.piece;
  window.__dustUpgradeOpen = true;
  UPGRADE.currentTier = normalizeTier(hit.piece.tier); UPGRADE.openedAt = performance.now(); UPGRADE.distance = hit.distance;
  // Every opening starts the virtual pointer at the exact hub centre.
  mouse.x = window.innerWidth / 2; mouse.y = window.innerHeight / 2;
  buildUpgradeRadialDOM();
  radialEl.style.display = 'flex';
  radialFxEl.style.display = 'block';
  if (radialCursorEl) radialCursorEl.style.display = 'block';
  document.body.classList.add('radial-open');
  positionRadialCursor();
  updateUpgradeHighlight();
  // Native pointer lock stays active, exactly like the build radial.
  syncOverlay();
  return true;
}
function closeUpgradeRadial(relock = true) {
  if (!UPGRADE.open) return;
  UPGRADE.open = false; UPGRADE.hi = -1; UPGRADE.target = null;
  window.__dustUpgradeOpen = false;
  if (radialEl) { radialEl.style.display = 'none'; radialEl.innerHTML = ''; }
  if (radialFxEl) { radialFxEl.style.display = 'none'; radialFxEl.innerHTML = ''; }
  if (radialCursorEl) radialCursorEl.style.display = 'none';
  document.body.classList.remove('radial-open');
  // Put the full build-piece wheel DOM back for build mode.
  buildRadial();
  if (relock && !locked) requestLock();
}
function updateUpgradeHighlight() {
  if (!UPGRADE.open || !radialEl || !UPGRADE.target) return;
  UPGRADE.currentTier = normalizeTier(UPGRADE.target.tier);
  UPGRADE.hi = radialWedge(TIERS.length);
  const wedges = radialEl.children;
  for (let k = 0; k < wedges.length; k++) {
    const w = wedges[k], id = TIERS[k].id, q = upgradeQuote(UPGRADE.target, id);
    w.classList.toggle('hi', k === UPGRADE.hi);
    w.classList.toggle('disabled', !q.canPick);
    w.classList.toggle('current', q.isCurrent);
    w.dataset.enabled = q.canPick ? '1' : '0';
    w.dataset.current = q.isCurrent ? '1' : '0';
    const lbl = w.querySelector('.lbl');
    if (lbl) lbl.textContent = q.tier.name + (q.isCurrent ? ' · CURRENT' : '');
  }
  const hub = radialFxEl && radialFxEl.querySelector('.hub');
  if (!hub) return;
  const cur = TIERS[tierIndex(UPGRADE.currentTier)];
  hub.querySelector('.ic').innerHTML = pieceIcon(UPGRADE.target.type);
  const hi = UPGRADE.hi;
  if (hi >= 0 && TIERS[hi]) {
    const q = upgradeQuote(UPGRADE.target, TIERS[hi].id);
    hub.querySelector('.nm').textContent = q.tier.name;
    hub.querySelector('.ds').textContent = q.isCurrent ? 'Current tier — already installed'
      : !q.isHigher ? 'Already past ' + q.tier.name + ' — no downgrades'
      : q.affordable ? 'Upgrade cost ' + q.amount + ' ' + q.itemName + ' — release to upgrade'
      : 'Upgrade cost ' + q.amount + ' ' + q.itemName + ' — need ' + q.missing + ' more (have ' + q.have + ')';
  } else {
    hub.querySelector('.nm').textContent = cur.name + ' ' + pieceName(UPGRADE.target.type);
    const higher = TIERS.filter((t) => tierIndex(t.id) > tierIndex(UPGRADE.currentTier)).map((t) => { const q = upgradeQuote(UPGRADE.target, t.id); return q.amount + ' ' + q.itemName + (q.affordable ? '' : ' (need ' + q.missing + ')'); });
    hub.querySelector('.ds').textContent = 'Current tier: ' + cur.name + '. Hover a higher tier. ' + (higher.length ? higher.join(' · ') : 'Already at the highest tier.');
  }
}
function performUpgradeRequest(piece, tierId) {
  if (!piece) return false;
  if (MP && MP.online) {
    const ok = MP.publishBuildUpgrade(piece, tierId);
    if (ok && typeof startSwing === 'function') startSwing();
    return !!ok;
  }
  // Offline solo fallback: no room to validate; charge the local inventory and
  // swap the visual in place using the same shared cost/threshold helpers.
  const q = upgradeQuote(piece, tierId);
  if (!q.canPick) return false;
  if (!localConsumeInventory(buildCost(piece.type, tierId))) return false;
  rebuildPieceTierVisual(piece, tierId);
  renderSlots();
  if (typeof startSwing === 'function') startSwing();
  return true;
}
function releaseUpgradeRadial() {
  if (!UPGRADE.open) return false;
  updateUpgradeHighlight();
  const hi = UPGRADE.hi, target = UPGRADE.target;
  const q = hi >= 0 && target ? upgradeQuote(target, TIERS[hi].id) : null;
  closeUpgradeRadial(true);
  if (!q || !q.canPick || !target) return false;
  return performUpgradeRequest(target, q.tierId);
}
// Capture-phase cancellation: Esc/any non-movement key, left click, wheel or
// blur closes the wheel with no change before another UI can consume it.
window.addEventListener('keydown', (e) => {
  if (!UPGRADE.open) return;
  if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space'].includes(e.code)) return;
  closeUpgradeRadial(false);
  if (e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);
window.addEventListener('mousedown', (e) => {
  if (UPGRADE.open && e.button === 0) { e.preventDefault(); e.stopImmediatePropagation(); closeUpgradeRadial(false); }
}, true);
renderer.domElement.addEventListener('wheel', (e) => {
  if (UPGRADE.open) { e.preventDefault(); e.stopImmediatePropagation(); closeUpgradeRadial(false); }
}, { capture: true, passive: false });

const upgradeAPI = {
  get open() { return UPGRADE.open; },
  get hi() { return UPGRADE.hi; },
  get currentTier() { return UPGRADE.currentTier; },
  get targetId() { return UPGRADE.target ? UPGRADE.target.id : null; },
  get target() { const p = UPGRADE.target; return p ? { id: p.id, uid: p.netUid || null, type: p.type, tier: normalizeTier(p.tier), center: p.center ? p.center.toArray() : null } : null; },
  targetAtCrosshair: () => { const h = hammerTarget(); return h ? { id: h.piece.id, uid: h.piece.netUid || null, type: h.piece.type, tier: normalizeTier(h.piece.tier), distance: h.distance } : null; },
  openRadial: openUpgradeRadial, closeRadial: closeUpgradeRadial, release: releaseUpgradeRadial,
  cancel: () => closeUpgradeRadial(false),
  hoverTier: (tierId) => {
    if (!UPGRADE.open) return false;
    const k = TIERS.findIndex((t) => t.id === tierId); if (k < 0) return false;
    const a = (k * 90 - 90) * Math.PI / 180, r = 300;
    mouse.x = Math.round(window.innerWidth / 2 + Math.cos(a) * r); mouse.y = Math.round(window.innerHeight / 2 + Math.sin(a) * r);
    positionRadialCursor(); updateUpgradeHighlight(); return UPGRADE.hi === k;
  },
  hoverWedge: (k) => {
    if (!UPGRADE.open || !(k >= 0 && k < TIERS.length)) return false;
    const a = (k * 90 - 90) * Math.PI / 180, r = 300;
    mouse.x = Math.round(window.innerWidth / 2 + Math.cos(a) * r); mouse.y = Math.round(window.innerHeight / 2 + Math.sin(a) * r);
    positionRadialCursor(); updateUpgradeHighlight(); return UPGRADE.hi === k;
  },
  hoverHub: () => { mouse.x = Math.round(window.innerWidth / 2); mouse.y = Math.round(window.innerHeight / 2); positionRadialCursor(); updateUpgradeHighlight(); return UPGRADE.hi === -1; },
  quote: (tierId) => UPGRADE.target ? upgradeQuote(UPGRADE.target, tierId) : null,
  wedges: () => radialEl ? [...radialEl.children].map((w) => ({ tier: w.dataset.tier || null, hi: w.classList.contains('hi'), disabled: w.classList.contains('disabled'), current: w.classList.contains('current'), enabled: w.dataset.enabled === '1', label: (w.querySelector('.lbl') || {}).textContent || '', transform: w.style.transform })) : [],
  hub: () => { const hub = radialFxEl && radialFxEl.querySelector('.hub'); return hub ? { name: hub.querySelector('.nm').textContent, desc: hub.querySelector('.ds').textContent } : null; },
  pointer: () => ({ x: mouse.x, y: mouse.y }),
};

// ---- mode + piece selection -----------------------------------------
function enterBuildMode() {
  if (BUILD.mode === 'build') return;
  BUILD.mode = 'build';
  if (!BUILD.piece) BUILD.piece = 'foundation_sq';
  BUILD.ghostKey = '';
  if (buildbarEl) buildbarEl.style.display = 'block';
}

function exitBuildMode() {
  if (BUILD.mode !== 'build') return; // safe at load: BUILD.mode is null
  BUILD.mode = null;
  BUILD.radialOpen = false;
  if (radialEl) radialEl.style.display = 'none';
  if (radialFxEl) radialFxEl.style.display = 'none';
  if (radialCursorEl) radialCursorEl.style.display = 'none';
  document.body.classList.remove('radial-open');
  if (BUILD.ghost) { buildGroup.remove(BUILD.ghost); BUILD.ghost = null; }
  BUILD.ghostKey = '';
  if (buildbarEl) buildbarEl.style.display = 'none';
}

function setPiece(id) {
  if (!BUILD_BY_ID[id]) return;
  BUILD.piece = id;
  BUILD.ghostKey = '';
  BUILD.candIndex = 0;
  updateBuildBar(null);
}

function cyclePiece(dir) {
  if (BUILD.mode !== 'build') return;
  let idx = -1;
  for (let k = 0; k < BUILD_PIECES.length; k++) if (BUILD_PIECES[k].id === BUILD.piece) idx = k;
  if (idx < 0) idx = 0;
  const n = BUILD_PIECES.length;
  setPiece(BUILD_PIECES[((idx + dir) % n + n) % n].id);
}

// Kept as a debug/API no-op for compatibility. Placement sockets are never
// cycled: updateGhost always outlines the best spot the player is looking at,
// so turning the view is the only way to move to a different socket.
function cycleCandidate(dir) {
  return;
}

function placeFromAim() {
  if (BUILD.mode !== 'build') return;
  const cand = BUILD.candidates[BUILD.candIndex];
  if (!cand || !cand.ok) return;
  // Human structural placement always uses Wood tier and the shared manifest
  // cost. The server is authoritative and charges the real profile inventory;
  // the client only pre-checks affordability for immediate ghost feedback and
  // charges locally when running offline/solo with no room to validate.
  const cost = buildCost(BUILD.piece, 'wood') || {};
  for (const [id, n] of Object.entries(cost)) {
    if (localInventoryCount(id) + 1e-9 < n) {
      if (typeof addChatMessage === 'function') addChatMessage({ from: 'system', name: 'Build', color: '#e9b765', text: 'Not enough ' + ((ITEMS[id] && ITEMS[id].name) || id) + ' for ' + pieceName(BUILD.piece) + ': need ' + n + ', have ' + localInventoryCount(id) + '.', system: true });
      return;
    }
  }
  const r = commitSlot(Object.assign({}, cand.slot));
  if (r.ok) {
    BUILD.ghostKey = '';
    if (!(MP && MP.online)) {
      localConsumeInventory(cost);
      renderSlots();
    }
  }
}

// ---- HUD ------------------------------------------------------------
function updateBuildBar(cand) {
  if (!buildbarEl) return;
  if (BUILD.mode !== 'build') { buildbarEl.style.display = 'none'; return; }
  buildbarEl.style.display = 'block';
  const cost = buildCost(BUILD.piece, 'wood') || {};
  const [costItem, costAmount] = Object.entries(cost)[0] || ['', 0];
  const have = costItem ? localInventoryCount(costItem) : 0;
  const afford = costItem && have + 1e-9 >= costAmount;
  let html = '<b>' + pieceName(BUILD.piece) + '</b> <span class="hint">Wood tier · ' + costAmount + ' ' + ((ITEMS[costItem] && ITEMS[costItem].name) || costItem) + ' (have ' + have + ')</span>';
  if (!afford) html += ' <span class="no">✗ not enough materials</span>';
  if (cand) html += cand.ok ? ' <span class="ok">✓ valid</span>' : ' <span class="no">✗ ' + cand.reason + '</span>';
  html += ' <span class="hint">hold RMB: pieces (release to pick) · R rotate stairs · LMB place · X remove · Esc exit</span>';
  buildbarEl.innerHTML = html;
}

// ---- input listeners ------------------------------------------------
document.addEventListener('keydown', (e) => {
  if (BUILD.mode !== 'build' || chatOpen) return;
  if (e.code === 'KeyR' && !BUILD.radialOpen) {
    // With the building plan in hand, R rotates the selected piece only when
    // it is not rotationally symmetric. U/L stairs get a quarter turn; every
    // other piece ignores R. The radial menu now lives on held right mouse.
    if ((BUILD.piece === 'l_stairs' || BUILD.piece === 'u_stairs') && !e.repeat) {
      BUILD.stairRot = (BUILD.stairRot + 1) % 4;
    }
    e.preventDefault();
    return;
  }
  if (BUILD.radialOpen) {
    // Esc cancels the menu without picking; Q/X stay inert while it is up.
    if (e.code === 'Escape') { closeRadial(false); e.preventDefault(); }
    return;
  }
  if (e.code === 'KeyQ') { e.preventDefault(); } // sockets follow gaze only
  else if (e.code === 'KeyX') { removeAimed(); e.preventDefault(); }
  else if (e.code === 'Escape') { exitBuildMode(); e.preventDefault(); }
});

renderer.domElement.addEventListener('mousedown', (e) => {
  if (BUILD.mode !== 'build') {
    // Outside placement mode, hold RMB with the hammer on a placed structural
    // piece to open the upgrade wheel. Wrong tool/target/UI state is a no-op.
    if (e.button === 2 && !chatOpen) { if (openUpgradeRadial()) e.preventDefault(); }
    return;
  }
  if (chatOpen) return;
  if (BUILD.radialOpen) {
    // While the ring is held open, clicks do not pick or close it: piece
    // selection happens on the right-button release itself.
    e.preventDefault();
    return;
  }
  if (e.button === 2) {
    // Hold RMB: opening always starts with the cursor at the hub centre.
    openRadial();
    e.preventDefault();
    return;
  }
  if (e.button === 0) { placeFromAim(); e.preventDefault(); }
});
window.addEventListener('mouseup', (e) => {
  if (e.button === 2 && UPGRADE.open) {
    e.preventDefault();
    releaseUpgradeRadial();
    return;
  }
  if (e.button === 2 && BUILD.radialOpen) {
    updateRadialHighlight(); // sample the wedge under the cursor at release
    closeRadial(true);
    e.preventDefault();
  }
});
window.addEventListener('blur', () => { if (UPGRADE.open) closeUpgradeRadial(false); if (BUILD.radialOpen) closeRadial(false); });
window.addEventListener('contextmenu', (e) => e.preventDefault());
renderer.domElement.addEventListener('wheel', (e) => {
  if (BUILD.mode === 'build' && !BUILD.radialOpen) {
    e.preventDefault();
  }
}, { passive: false });

// ---- per-frame update ----------------------------------------------
function updateBuild(dt) {
  if (UPGRADE.open) {
    // Death, switching away from the hammer, another UI opening or entering
    // build mode cancels without upgrading.
    if (playerDead || !(health > 0) || vmId !== 'hammer' || upgradeBlockedByUI() || BUILD.mode === 'build') closeUpgradeRadial(false);
    else updateUpgradeHighlight();
  }
  if (BUILD.mode !== 'build') {
    if (BUILD.ghost) { buildGroup.remove(BUILD.ghost); BUILD.ghost = null; BUILD.ghostKey = ''; }
    if (buildbarEl) buildbarEl.style.display = 'none';
    return;
  }
  updateGhost();
  if (BUILD.radialOpen) updateRadialHighlight();
}

// ---- debug API (window.__island.build) -----------------------------
const buildAPI = {
  get mode() { return BUILD.mode; },
  get pieces() { return BUILD.pieces; },
  get selectedPiece() { return BUILD.piece; },
  get level() { return BUILD.level; },
  get candidates() { return BUILD.candidates; },
  get ghost() { return BUILD.ghost; },
  get radialOpen() { return BUILD.radialOpen; },
  get radialHi() { return BUILD.radialHi; },
  get pointer() { return { x: mouse.x, y: mouse.y }; },
  get stairRot() { return BUILD.stairRot; },
  set stairRot(v) { BUILD.stairRot = ((v % 4) + 4) % 4; },
  get candIndex() { return BUILD.candIndex; },
  set candIndex(v) { BUILD.candIndex = v; },
  setPiece, cyclePiece, cycleCandidate,
  placeAt: (type, slot) => commitSlot(slot),
  validate: (slot) => validateSlot(slot),
  placeFromAim,
  remove: removeAimed,
  removePieceById: (id) => {
    const p = BUILD.pieces.find((q) => q.id === id);
    if (!p) return false;
    removePiece(p);
    return true;
  },
  enterBuild: enterBuildMode,
  exitBuild: exitBuildMode,
  openRadial, closeRadial,
  clearAll: () => { while (BUILD.pieces.length) removePiece(BUILD.pieces[0], { debris: false, stability: false }); },
  get stabilities() { return BUILD.pieces.map((p) => ({ id: p.id, type: p.type, stability: p.stability == null ? 100 : p.stability, supportVoltage: p.supportVoltage == null ? 100 : p.supportVoltage, foundation: IS_FOUND(p.type) })); },
  stabilityOf: (id) => { const p = BUILD.pieces.find((q) => q.id === id); return p ? (p.stability == null ? 100 : p.stability) : null; },
  recalculateStability: (opts) => recalculateBuildingStability(opts || {}),
  count: () => BUILD.pieces.length,
  socketsAt: (x, z) => {
    const aim = new THREE.Vector3(x, groundAt(x, z), z);
    return candidatesFor(BUILD.piece || 'foundation_sq', aim);
  },
  // Stepped-foundation gaze helpers for probes/tools: look at the snap edge
  // with `setYaw`/`setPitch` then read `build.candidates[0]` (it carries
  // `step` -1/0/+1, `socketKey`, `socketTop`, `snapX/Z`, `socketX/Z`). These
  // expose the same rule the ghost uses; they do not change any state.
  gazeStep: (rayY, top) => foundationGazeStep(Number(rayY), Number(top)),
  stepConstants: () => ({ step: FOUNDATION_STEP, gaze: FOUNDATION_GAZE, raySide: FOUNDATION_RAY_SIDE, wallHeight: WALL_H }),
};

// ============================================================================
// Shared hold-E action radial: sleeping bag actions and Tool Cupboard actions.
// Deliberately NO second skin and NO second hold state machine: this only
// renders an action wheel into the exact same #radial / #radialfx /
// #radial-cursor layers, ring, hub, wedge, plate, glyph and highlight styles as
// the build-piece and hammer upgrade wheels. Stage 13 owns the hold/tap
// gesture, the wedge state and what each chosen action sends.
// ============================================================================
const ACTION_RADIAL_ICONS = {
  rename: '<path d="M10 36 L12 27 L31 8 L39 16 L20 35 Z"/><path d="M27 12 L35 20"/><path d="M9 41 H39"/>',
  give: '<circle cx="15" cy="15" r="6"/><path d="M3 41 c0-8 5-13 12-13 s12 5 12 13"/><path d="M30 21 h13 M37 15 l6 6 -6 6"/><path d="M31 41 c1-5 4-8 8-9"/>',
  authorize: '<rect x="7" y="21" width="34" height="20" rx="4"/><path d="M15 21 v-6 a9 9 0 0 1 18 0 v6"/><path d="M19 31 l4 4 l8 -9"/>',
  deauthorize: '<rect x="7" y="21" width="34" height="20" rx="4"/><path d="M15 21 v-6 a9 9 0 0 1 18 0 v6"/><path d="M19 29 l10 10 M29 29 l-10 10"/>',
  clear: '<path d="M9 14 H39"/><path d="M13 14 v25 a3 3 0 0 0 3 3 h16 a3 3 0 0 0 3 -3 V14"/><path d="M18 14 v-5 h12 v5"/><path d="M20 23 v11 M28 23 v11"/>',
  bag: '<path d="M6 29 c0-8 6-14 18-14 s18 6 18 14 v7 c0 4 -3 6 -7 6 H13 c-4 0 -7 -2 -7 -6 Z"/><path d="M14 15 c0-4 4-7 10-7 s10 3 10 7"/><path d="M6 31 H42"/>',
  cupboard: '<path d="M9 42 V8 h30 v34 Z"/><path d="M24 8 v34"/><path d="M19 24 v7 M29 24 v7"/><path d="M9 42 h30"/>',
};
function actionRadialSvg(key) {
  return '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">' +
    (ACTION_RADIAL_ICONS[key] || '') + '</svg>';
}
// Render the wheel into the shared layers. `entries` = [{ key, icon, label,
// disabled }] in clockwise-from-top order (2 entries sit top/bottom, 180°
// apart, exactly the angle radialWedge(count) maps a free cursor onto); `hub` =
// { icon, name, desc }.
function buildActionRadial(entries, hub) {
  if (!radialEl || !radialFxEl) return;
  radialEl.innerHTML = '';
  radialFxEl.innerHTML = '<div class="ring"></div><div class="hub"><div class="ic"></div><div class="nm"></div><div class="ds"></div></div>';
  const n = Math.max(1, entries.length);
  entries.forEach((e, k) => {
    const ang = k * (360 / n);
    const w = document.createElement('div');
    w.className = 'wedge action';
    w.dataset.idx = String(k);
    w.dataset.actionKey = e.key || String(k);
    w.setAttribute('role', 'menuitem');
    w.innerHTML = '<div class="plate"></div>' +
      '<span class="ic" style="transform:rotate(' + (-ang) + 'deg)">' + actionRadialSvg(e.icon || e.key) + '</span>' +
      '<span class="lbl" style="transform:rotate(' + (-ang) + 'deg)"></span>';
    w.style.transform = 'rotate(' + ang + 'deg) translateY(-280px)';
    radialEl.appendChild(w);
  });
  paintActionRadial(entries, hub, -1);
}
// Live state paint for the already-built wheel: label, glyph, disabled state,
// hover highlight and the hub picture/name/description. Called every frame
// while the wheel is up so a broadcast (authorization list, bag name/owner)
// updates the labels immediately.
function paintActionRadial(entries, hub, hi = -1) {
  if (!radialEl || !radialFxEl) return;
  const els = radialEl.children;
  for (let k = 0; k < els.length; k++) {
    const w = els[k], e = entries[k] || {};
    w.classList.toggle('hi', k === hi);
    w.classList.toggle('disabled', !!e.disabled);
    w.setAttribute('aria-disabled', e.disabled ? 'true' : 'false');
    w.setAttribute('aria-label', e.ariaLabel || e.label || '');
    w.dataset.enabled = e.disabled ? '0' : '1';
    if (e.key) w.dataset.actionKey = e.key;
    const lbl = w.querySelector('.lbl'); if (lbl) lbl.textContent = e.label || '';
    const ic = w.querySelector('.ic');
    if (ic && e.icon && ic.dataset.icon !== e.icon) { ic.dataset.icon = e.icon; ic.innerHTML = actionRadialSvg(e.icon); }
  }
  const h = radialFxEl.querySelector('.hub'); if (!h) return;
  const icEl = h.querySelector('.ic'); const iconKey = (hub && hub.icon) || 'bag';
  if (icEl && icEl.dataset.icon !== iconKey) { icEl.dataset.icon = iconKey; icEl.innerHTML = actionRadialSvg(iconKey); }
  const nm = h.querySelector('.nm'); if (nm) nm.textContent = (hub && hub.name) || '';
  const ds = h.querySelector('.ds'); if (ds) ds.textContent = (hub && hub.desc) || '';
}
function showActionRadial() {
  if (!radialEl || !radialFxEl) return;
  radialEl.style.display = 'flex';
  radialFxEl.style.display = 'block';
  if (radialCursorEl) radialCursorEl.style.display = 'block';
  document.body.classList.add('radial-open');
  positionRadialCursor();
}
function hideActionRadial() {
  if (radialEl) { radialEl.style.display = 'none'; radialEl.innerHTML = ''; }
  if (radialFxEl) { radialFxEl.style.display = 'none'; radialFxEl.innerHTML = ''; }
  if (radialCursorEl) radialCursorEl.style.display = 'none';
  document.body.classList.remove('radial-open');
  // Put the ten-wedge build-piece wheel DOM back for build mode, exactly like
  // the hammer upgrade wheel does when it closes.
  buildRadial();
}

// ============================================================
