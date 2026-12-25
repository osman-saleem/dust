'use strict';
// Server-side navigation for Dust (AI roadmap Phase 3).
//
// This is the deliberately small arena/prefab slice from the handoff, not a
// full-island navmesh. A static terrain height function is baked into convex
// triangles on a small internal lattice. Pathfinding uses polygon A* and a
// funnel/string-pull; bots steer along the resulting corner list on the 20 Hz
// room clock. Links are directed capability edges:
//   - ordinary gentle triangles are walkable both ways,
//   - steep triangles are added only as downhill slide edges (reverse absent),
//   - wall segments disable only the portals they cross,
//   - doorway segments gate a portal on open + authorization; changing the
//     door never rebuilds polygons.
// Adding/removing an authored wall updates the affected directed links only.

const { moveSpeed } = require('../hunger');
const EPS = 1e-7;
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const dist2 = (a, b) => { const dx = a.x - b.x, dz = a.z - b.z; return dx * dx + dz * dz; };
const cross2 = (ax, az, bx, bz) => ax * bz - az * bx;
const orient = (a, b, c) => cross2(b.x - a.x, b.z - a.z, c.x - a.x, c.z - a.z);

function segmentIntersection(a, b, c, d) {
  // Proper crossing including endpoint touches on portals. Collinear overlaps
  // also count: a wall laid exactly along a triangle edge blocks it.
  const r = { x: b.x - a.x, z: b.z - a.z }, s = { x: d.x - c.x, z: d.z - c.z };
  const den = cross2(r.x, r.z, s.x, s.z);
  const ac = { x: c.x - a.x, z: c.z - a.z };
  if (Math.abs(den) < 1e-10) {
    if (Math.abs(cross2(ac.x, ac.z, r.x, r.z)) > 1e-8) return null;
    const rr = r.x * r.x + r.z * r.z; if (rr < 1e-12) return null;
    const t0 = (ac.x * r.x + ac.z * r.z) / rr, t1 = t0 + (s.x * r.x + s.z * r.z) / rr;
    const lo = Math.max(0, Math.min(t0, t1)), hi = Math.min(1, Math.max(t0, t1));
    if (lo > hi + 1e-9) return null;
    return { x: a.x + r.x * lo, z: a.z + r.z * lo, t: lo };
  }
  const t = cross2(ac.x, ac.z, s.x, s.z) / den;
  const u = cross2(ac.x, ac.z, r.x, r.z) / den;
  if (t < -1e-8 || t > 1 + 1e-8 || u < -1e-8 || u > 1 + 1e-8) return null;
  return { x: a.x + r.x * t, z: a.z + r.z * t, t, u };
}

function pointInTriangle(pt, poly) {
  const [a, b, c] = poly.vertices;
  const d1 = orient(a, b, pt), d2 = orient(b, c, pt), d3 = orient(c, a, pt);
  const neg = d1 < -1e-8 || d2 < -1e-8 || d3 < -1e-8;
  const pos = d1 > 1e-8 || d2 > 1e-8 || d3 > 1e-8;
  return !(neg && pos);
}

function closestOnSegment(p, a, b) {
  const dx = b.x - a.x, dz = b.z - a.z, len = dx * dx + dz * dz;
  if (len < 1e-12) return { x: a.x, z: a.z };
  const t = clamp(((p.x - a.x) * dx + (p.z - a.z) * dz) / len, 0, 1);
  return { x: a.x + dx * t, z: a.z + dz * t };
}

function pointSegmentDistance(p, a, b) {
  const q = closestOnSegment(p, a, b);
  return Math.hypot(p.x - q.x, p.z - q.z);
}

function segmentDistance(a, b, c, d) {
  if (segmentIntersection(a, b, c, d)) return 0;
  return Math.min(pointSegmentDistance(a, c, d), pointSegmentDistance(b, c, d),
    pointSegmentDistance(c, a, b), pointSegmentDistance(d, a, b));
}

function distanceToPolygon(x, z, poly) {
  const pt = { x, z };
  if (pointInTriangle(pt, poly)) return 0;
  let best = Infinity;
  for (let i = 0; i < poly.vertices.length; i++) {
    const a = poly.vertices[i], b = poly.vertices[(i + 1) % poly.vertices.length];
    const q = closestOnSegment(pt, a, b);
    best = Math.min(best, (q.x - x) * (q.x - x) + (q.z - z) * (q.z - z));
  }
  return Math.sqrt(best);
}

function trianglePlane([a, b, c]) {
  const dx1 = b.x - a.x, dz1 = b.z - a.z, dy1 = b.y - a.y;
  const dx2 = c.x - a.x, dz2 = c.z - a.z, dy2 = c.y - a.y;
  const det = dx1 * dz2 - dx2 * dz1;
  if (Math.abs(det) < 1e-12) return { gx: 0, gz: 0, c: a.y, slope: Infinity };
  const gx = (dy1 * dz2 - dy2 * dz1) / det;
  const gz = (dx1 * dy2 - dx2 * dy1) / det;
  return { gx, gz, c: a.y - gx * a.x - gz * a.z, slope: Math.hypot(gx, gz) };
}

// Mononen's Simple Stupid Funnel. Portals are oriented left/right for the
// direction of travel from CCW triangle edges. Returns a taut corner list.
function funnel(start, end, portals) {
  if (!portals.length) return [start, end];
  // Mononen's triarea2 convention: cross(c-a, b-a).
  const triArea = (a, b, c) => (c.x - a.x) * (b.z - a.z) - (c.z - a.z) * (b.x - a.x);
  const eq = (a, b) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.z - b.z) < 1e-6;
  let apex = start, left = start, right = start;
  let apexIndex = 0, leftIndex = 0, rightIndex = 0;
  const out = [start];
  for (let i = 0; i < portals.length; i++) {
    const p = portals[i], newLeft = p.left, newRight = p.right;
    if (triArea(apex, right, newRight) <= 0) {
      if (eq(apex, right) || triArea(apex, left, newRight) > 0) {
        right = newRight; rightIndex = i;
      } else {
        out.push(left); apex = left; apexIndex = leftIndex; left = apex; right = apex; leftIndex = apexIndex; rightIndex = apexIndex; i = apexIndex; continue;
      }
    }
    if (triArea(apex, left, newLeft) >= 0) {
      if (eq(apex, left) || triArea(apex, right, newLeft) < 0) {
        left = newLeft; leftIndex = i;
      } else {
        out.push(right); apex = right; apexIndex = rightIndex; left = apex; right = apex; leftIndex = apexIndex; rightIndex = apexIndex; i = apexIndex; continue;
      }
    }
  }
  out.push(end);
  const clean = [];
  for (const p of out) if (!clean.length || !eq(clean[clean.length - 1], p)) clean.push(p);
  return clean;
}

class NavigationMesh {
  constructor(options = {}) {
    const b = options.bounds || { minX: -12, maxX: 12, minZ: -10, maxZ: 10 };
    this.bounds = { minX: Number(b.minX), maxX: Number(b.maxX), minZ: Number(b.minZ), maxZ: Number(b.maxZ) };
    this.cell = Number(options.cell) > 0 ? Number(options.cell) : 1.5;
    this.heightAt = typeof options.heightAt === 'function' ? options.heightAt : () => 0;
    this.agentRadius = options.agentRadius === undefined ? 0.36 : Number(options.agentRadius);
    this.maxSlope = options.maxSlope === undefined ? 1.0 : Number(options.maxSlope);
    this.maxSlideSlope = options.maxSlideSlope === undefined ? 1.8 : Number(options.maxSlideSlope);
    // Static outdoor obstacles: circles in world XZ with a height band. They
    // carve polygons out at bake time (rocks/trees on the arena floor).
    this.obstacles = (options.obstacles || []).map((o, i) => ({
      id: o.id || ('obstacle-' + i), x: Number(o.x), z: Number(o.z), radius: Number(o.radius),
      minY: o.minY === undefined ? -Infinity : Number(o.minY), maxY: o.maxY === undefined ? Infinity : Number(o.maxY),
    }));
    this.polygons = []; this.polyMap = new Map(); this.links = []; this.linksById = new Map(); this.outgoing = new Map();
    this.gates = new Map(); this.barriers = new Map();
    this.generation = 0; this.revision = 0; this.lastBarrierUpdate = null;
    this._closedCache = new Map();
    this.buildGeometry();
    if (Array.isArray(options.gates)) for (const gate of options.gates) this.setDoor(gate.id, gate, true);
    if (Array.isArray(options.barriers)) for (const bar of options.barriers) this._addBarrierInternal(bar);
    this.refreshLinks();
  }

  _tid(ix, iz, t) { return 't:' + ix + ':' + iz + ':' + t; }

  buildGeometry() {
    this.generation++;
    this.polygons = []; this.polyMap.clear(); this.links = []; this.linksById.clear(); this.outgoing.clear();
    const { minX, maxX, minZ, maxZ } = this.bounds, c = this.cell;
    const nx = Math.max(1, Math.round((maxX - minX) / c)), nz = Math.max(1, Math.round((maxZ - minZ) / c));
    const dx = (maxX - minX) / nx, dz = (maxZ - minZ) / nz;
    const verts = new Map();
    const vertex = (ix, iz) => {
      const key = ix + ':' + iz;
      if (!verts.has(key)) {
        const x = minX + ix * dx, z = minZ + iz * dz;
        verts.set(key, { x, z, y: Number(this.heightAt(x, z)) || 0 });
      }
      return verts.get(key);
    };
    const blocked = (tri) => {
      let cx = 0, cz = 0; for (const v of tri) { cx += v.x / 3; cz += v.z / 3; }
      for (const o of this.obstacles) {
        const need = o.radius + this.agentRadius * 0.85;
        if (Math.hypot(cx - o.x, cz - o.z) < need) return true;
        // A portal vertex inside the inflated obstacle would let a funnel
        // corner clip a rock/tree. Drop incident triangles to keep clearance.
        for (const v of tri) if (Math.hypot(v.x - o.x, v.z - o.z) < need) return true;
      }
      return false;
    };
    const add = (ix, iz, suffix, tri) => {
      if (blocked(tri)) return;
      const plane = trianglePlane(tri);
      let grade = 'walk';
      if (plane.slope > this.maxSlope + 1e-6) {
        if (plane.slope > this.maxSlideSlope + 1e-6) return;
        grade = 'slide';
      }
      let cx = 0, cy = 0, cz = 0; for (const v of tri) { cx += v.x / 3; cy += v.y / 3; cz += v.z / 3; }
      const id = this._tid(ix, iz, suffix);
      const poly = { id, ix, iz, vertices: tri, cx, cy, cz, plane, grade, slope: plane.slope,
        yAt: (x, z) => plane.gx * x + plane.gz * z + plane.c };
      this.polygons.push(poly); this.polyMap.set(id, poly);
    };
    for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
      const p00 = vertex(ix, iz), p10 = vertex(ix + 1, iz), p01 = vertex(ix, iz + 1), p11 = vertex(ix + 1, iz + 1);
      // Both windings are CCW in [x,z].
      add(ix, iz, 'a', [p00, p10, p11]);
      add(ix, iz, 'b', [p00, p11, p01]);
    }
    // Shared edges create portals. Each polygon's own CCW edge order gives the
    // travel left/right endpoints (interior on left; exit portal L=end/R=start).
    const edgeMap = new Map();
    const keyOf = (a, b) => (a.x < b.x || (a.x === b.x && a.z <= b.z)) ? a.x + ',' + a.z + '|' + b.x + ',' + b.z : b.x + ',' + b.z + '|' + a.x + ',' + a.z;
    for (const poly of this.polygons) {
      const v = poly.vertices;
      for (let i = 0; i < 3; i++) {
        const a = v[i], b = v[(i + 1) % 3], key = keyOf(a, b);
        if (!edgeMap.has(key)) edgeMap.set(key, []);
        edgeMap.get(key).push({ poly, a, b });
      }
    }
    const addDirected = (from, to, left, right) => {
      const id = from.id + '>' + to.id;
      const link = { id, from: from.id, to: to.id, left: { x: left.x, y: left.y, z: left.z }, right: { x: right.x, y: right.y, z: right.z },
        length: Math.hypot(to.cx - from.cx, to.cz - from.cz), cost: 0, gateRefs: [], hardBlockedBy: null, baseCost: 0 };
      link.cost = link.baseCost = link.length * (to.grade === 'slide' ? 1.12 : 1);
      this.links.push(link); this.linksById.set(id, link);
      if (!this.outgoing.has(from.id)) this.outgoing.set(from.id, []);
      this.outgoing.get(from.id).push(link);
    };
    for (const group of edgeMap.values()) if (group.length === 2) {
      const A = group[0], B = group[1];
      // A's stored edge a->b: interior left -> left=q, right=p.
      addDirected(A.poly, B.poly, A.b, A.a);
      addDirected(B.poly, A.poly, B.b, B.a);
    }
    this._closedCache.clear();
  }

  _addBarrierInternal(raw) {
    const id = String(raw.id || '');
    if (!id) return false;
    const a = Array.isArray(raw.a) ? { x: Number(raw.a[0]), z: Number(raw.a[1]) } : raw.a;
    const b = Array.isArray(raw.b) ? { x: Number(raw.b[0]), z: Number(raw.b[1]) } : raw.b;
    if (!a || !b || ![a.x, a.z, b.x, b.z].every(Number.isFinite)) return false;
    const barrier = { id, a: { x: a.x, z: a.z }, b: { x: b.x, z: b.z }, gateId: raw.gateId ? String(raw.gateId) : null,
      ...(raw.clearance !== undefined ? { clearance: Number(raw.clearance) } : {}) };
    this.barriers.set(id, barrier);
    if (barrier.gateId && !this.gates.has(barrier.gateId)) this.gates.set(barrier.gateId, { id: barrier.gateId, open: false, locked: false, authorized: new Set(), doorUid: null });
    return true;
  }

  // Only portal status/cost is refreshed here; triangles and their ids are
  // stable. A wall change touches links whose centroid crossing hits it.
  refreshLinks() {
    this._closedCache.clear();
    let changed = 0;
    for (const link of this.links) {
      const from = this.polyMap.get(link.from), to = this.polyMap.get(link.to);
      const A = { x: from.cx, z: from.cz }, B = { x: to.cx, z: to.cz };
      let hard = null; const refs = []; let extra = 0;
      for (const bar of this.barriers.values()) {
        const clearance = bar.clearance === undefined ? this.agentRadius : Number(bar.clearance);
        if (segmentIntersection(A, B, bar.a, bar.b)) {
          if (bar.gateId) { if (!refs.includes(bar.gateId)) refs.push(bar.gateId); extra += 0.08; }
          else hard = bar.id;
        } else if (clearance > 0 && segmentDistance(A, B, bar.a, bar.b) < clearance - 1e-9) {
          // Centre-path clearance around wall thickness and jambs: a link
          // which only grazes an edge/endpoint is blocked too. A real portal
          // crossing, handled above, is the only gated case.
          hard = bar.id + '~clearance';
        }
      }
      const sig = hard + '|' + refs.join(',');
      const before = link.hardBlockedBy + '|' + link.gateRefs.join(',');
      link.hardBlockedBy = hard; link.gateRefs = refs; link.cost = link.baseCost + extra;
      if (sig !== before) changed++;
    }
    this.revision++;
    return changed;
  }

  addWall(wall) {
    if (!wall || !wall.id || this.barriers.has(String(wall.id))) return false;
    this._addBarrierInternal(wall);
    const changed = this.refreshLinks();
    this.lastBarrierUpdate = { op: 'add', id: String(wall.id), linksChanged: changed, revision: this.revision };
    return true;
  }

  removeWall(id) {
    const key = String(id);
    if (!this.barriers.has(key)) return false;
    this.barriers.delete(key);
    const changed = this.refreshLinks();
    this.lastBarrierUpdate = { op: 'remove', id: key, linksChanged: changed, revision: this.revision };
    return true;
  }

  setDoor(id, patch = {}, initial = false) {
    const key = String(id);
    if (!this.gates.has(key)) {
      if (!initial) return false;
      this.gates.set(key, { id: key, open: false, locked: false, authorized: new Set(), doorUid: null });
    }
    const gate = this.gates.get(key);
    let changed = false;
    if (patch.open !== undefined && !!patch.open !== gate.open) { gate.open = !!patch.open; changed = true; }
    if (patch.locked !== undefined && !!patch.locked !== gate.locked) { gate.locked = !!patch.locked; changed = true; }
    if (patch.authorized !== undefined) {
      const next = new Set(Array.isArray(patch.authorized) ? patch.authorized : [...patch.authorized]);
      if (next.size !== gate.authorized.size || [...next].some((v) => !gate.authorized.has(v))) { gate.authorized = next; changed = true; }
    }
    if (initial && patch.doorUid !== undefined) gate.doorUid = typeof patch.doorUid === 'string' ? patch.doorUid : null;
    // Permission/open changes are edge rules only: zero polygon rebuilds.
    if (changed || initial) this.revision++;
    return true;
  }

  gateAllows(id, actorId) {
    const gate = this.gates.get(id);
    if (!gate) return true;
    if (!gate.open) return false;
    if (gate.locked && !(actorId != null && gate.authorized.has(actorId))) return false;
    return true;
  }

  linkAllowed(link, actorId) {
    if (!link || link.hardBlockedBy) return false;
    const from = this.polyMap.get(link.from), to = this.polyMap.get(link.to);
    if (!from || !to) return false;
    if (from.grade === 'slide' || to.grade === 'slide') {
      // Steep faces may only be entered/traversed downhill. The same edge in
      // the opposite direction is rejected by the height comparison.
      if (!(to.cy < from.cy - 1e-4)) return false;
    }
    for (const g of link.gateRefs || []) if (!this.gateAllows(g, actorId)) return false;
    return true;
  }

  neighbors(polyId, actorId, ignoreGates = false) {
    const out = [];
    for (const link of this.outgoing.get(polyId) || []) {
      let ok = this.linkAllowed(link, actorId);
      if (ignoreGates && !ok && !link.hardBlockedBy) {
        const from = this.polyMap.get(link.from), to = this.polyMap.get(link.to);
        ok = !((from.grade === 'slide' || to.grade === 'slide') && !(to.cy < from.cy - 1e-4));
      }
      if (ok) out.push(link);
    }
    return out;
  }

  nearestPolygon(point, maxDistance = 0.4) {
    const p = { x: Number(point.x), z: Number(point.z) };
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) return null;
    let best = null, bd = Infinity, bestCenter = Infinity;
    for (const poly of this.polygons) {
      const d = distanceToPolygon(p.x, p.z, poly);
      if (d < bd) { bd = d; best = poly; bestCenter = Math.hypot(poly.cx - p.x, poly.cz - p.z); }
      else if (d === 0 && bd === 0) {
        // A point on a shared triangle edge belongs to both polygons. Pick
        // the one whose interior centroid is nearer; starting in the other
        // makes the first funnel portal degenerate on the start point.
        const c = Math.hypot(poly.cx - p.x, poly.cz - p.z);
        if (c < bestCenter) { bestCenter = c; best = poly; }
      }
    }
    return best && bd <= maxDistance + 1e-9 ? { polygon: best, distance: bd } : null;
  }

  // The polygon funnel turns exactly on portal vertices. A wall endpoint is a
  // vertex too, so round those particular corners outward by the agent's
  // clearance: the centre line then passes around a jamb instead of touching
  // it. Corners away from barriers (for example around bake-time rock cells)
  // are already clearance-limited and stay taut.
  _inflateWallCorners(points, actorId) {
    if (points.length <= 2) return points;
    const out = points.map((p) => ({ ...p }));
    // Slightly more than the body radius: the offset corner is connected to
    // the next waypoint by a diagonal, whose closest approach to a jamb is a
    // little shorter than the radial corner offset.
    const r = this.agentRadius + 0.16;
    const blockedSegment = (a, b) => {
      for (const bar of this.barriers.values()) {
        const hit = segmentIntersection(a, b, bar.a, bar.b);
        if (hit && (!bar.gateId || !this.gateAllows(bar.gateId, actorId))) return true;
      }
      return false;
    };
    for (let i = 1; i < out.length - 1; i++) {
      const q = points[i];
      let near = false;
      for (const bar of this.barriers.values()) {
        const need = bar.clearance === undefined ? this.agentRadius : Number(bar.clearance);
        if (pointSegmentDistance(q, bar.a, bar.b) < need + 0.03) { near = true; break; }
      }
      if (!near) continue;
      const origPrev = points[i - 1], a = out[i - 1], b = points[i + 1];
      let ax = origPrev.x - q.x, az = origPrev.z - q.z, bx = b.x - q.x, bz = b.z - q.z;
      const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
      if (la < 1e-6 || lb < 1e-6) continue;
      ax /= la; az /= la; bx /= lb; bz /= lb;
      const sx = ax + bx, sz = az + bz, sl = Math.hypot(sx, sz);
      if (sl < 1e-5) continue; // straight through: no corner to round
      const theta = Math.acos(clamp(ax * bx + az * bz, -1, 1));
      if (theta > Math.PI - 0.08) continue;
      const offset = r / Math.max(0.25, Math.sin(theta / 2));
      const nx = q.x - sx / sl * offset, nz = q.z - sz / sl * offset;
      const inside = this.nearestPolygon({ x: nx, z: nz }, 0.12);
      if (!inside) continue;
      const cand = { x: nx, z: nz, y: this.heightAt(nx, nz) };
      // Adjacent corners are inflated too, so collision is validated on the
      // complete proposed polyline below rather than against a raw wall-
      // touching endpoint neighbor.
      out[i] = cand;
    }
    // If an inflation candidate cannot be connected without hitting a hard
    // barrier (or a gate this actor may not use), fall back to the exact
    // portal vertex for that corner. Normal rectangular wall corners pass.
    for (let i = 1; i < out.length - 1; i++) {
      if (out[i] === points[i]) continue;
      if (blockedSegment(out[i - 1], out[i]) || blockedSegment(out[i], out[i + 1])) out[i] = { ...points[i] };
    }
    return out;
  }

  _search(startId, goalId, actorId, ignoreGates) {
    const open = [{ id: startId, f: 0 }];
    const g = new Map([[startId, 0]]), parent = new Map(), closed = new Set();
    const goal = this.polyMap.get(goalId);
    const h = (p) => Math.hypot(p.cx - goal.cx, p.cz - goal.cz);
    let explored = 0;
    while (open.length) {
      let bi = 0; for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
      const cur = open.splice(bi, 1)[0];
      if (closed.has(cur.id)) continue; closed.add(cur.id); explored++;
      if (cur.id === goalId) {
        const ids = []; let id = goalId; while (id) { ids.push(id); id = parent.get(id); } ids.reverse();
        return { ok: true, ids, explored };
      }
      for (const link of this.neighbors(cur.id, actorId, ignoreGates)) {
        if (closed.has(link.to)) continue;
        const ng = g.get(cur.id) + link.cost;
        if (ng + 1e-9 < (g.has(link.to) ? g.get(link.to) : Infinity)) {
          g.set(link.to, ng); parent.set(link.to, cur.id);
          open.push({ id: link.to, f: ng + h(this.polyMap.get(link.to)) });
        }
      }
    }
    return { ok: false, ids: [], explored };
  }

  findPath(start, goal, options = {}) {
    const s = pointCoord(start), g = pointCoord(goal);
    if (!s || !g) return { ok: false, reason: 'bad_point' };
    const snapStart = options.startSnap === undefined ? Math.max(0.75, this.cell) : Number(options.startSnap);
    const snapGoal = options.goalSnap === undefined ? 0.3 : Number(options.goalSnap);
    const sp = this.nearestPolygon(s, snapStart), gp = this.nearestPolygon(g, snapGoal);
    if (!sp) return { ok: false, reason: 'no_start_polygon' };
    if (!gp) return { ok: false, reason: 'goal_blocked' };
    let search;
    if (sp.polygon.id === gp.polygon.id) search = { ok: true, ids: [sp.polygon.id], explored: 1 };
    else search = this._search(sp.polygon.id, gp.polygon.id, options.actorId, false);
    if (!search.ok) {
      // Diagnose gates: if relaxing only door rules finds a route, report the
      // gate(s) which made it inaccessible. Hard walls remain hard.
      const relaxed = this._search(sp.polygon.id, gp.polygon.id, options.actorId, true);
      const blockedGates = [];
      if (relaxed.ok) for (let i = 0; i < relaxed.ids.length - 1; i++) {
        const link = this.linksById.get(relaxed.ids[i] + '>' + relaxed.ids[i + 1]);
        if (link) for (const gateId of link.gateRefs) if (!this.gateAllows(gateId, options.actorId) && !blockedGates.includes(gateId)) blockedGates.push(gateId);
      }
      return { ok: false, reason: blockedGates.length ? 'door_blocked' : 'unreachable', blockedGates, explored: search.explored,
        startPolygon: sp.polygon.id, goalPolygon: gp.polygon.id };
    }
    const startPoly = sp.polygon, goalPoly = gp.polygon;
    const start3 = { x: s.x, z: s.z, y: options.startY !== undefined ? Number(options.startY) : startPoly.yAt(s.x, s.z) };
    const goal3 = { x: g.x, z: g.z, y: goalPoly.yAt(g.x, g.z) };
    let corners;
    if (search.ids.length === 1) corners = [start3, goal3];
    else {
      const portals = [];
      for (let i = 0; i < search.ids.length - 1; i++) {
        const link = this.linksById.get(search.ids[i] + '>' + search.ids[i + 1]);
        portals.push({ left: link.left, right: link.right });
      }
      corners = funnel(start3, goal3, portals);
    }
    // Collapse collinear/repeated corners; preserve real portal vertex heights.
    // Inflate wall-corner points after the raw taut string is known.
    corners = this._inflateWallCorners(corners, options.actorId);
    // Collapse collinear/repeated corners; preserve real portal vertex heights.
    const clean = [];
    for (const c of corners) {
      if (clean.length && Math.hypot(clean[clean.length - 1].x - c.x, clean[clean.length - 1].z - c.z) < 1e-5) continue;
      if (clean.length >= 2) {
        const a = clean[clean.length - 2], b = clean[clean.length - 1];
        const abx = b.x - a.x, abz = b.z - a.z, bcx = c.x - b.x, bcz = c.z - b.z;
        if (Math.abs(cross2(abx, abz, bcx, bcz)) < 1e-7 && abx * bcx + abz * bcz > 0) { clean[clean.length - 1] = c; continue; }
      }
      clean.push(c);
    }
    // Guarantee the exact requested goal height sample for the final point.
    clean[clean.length - 1] = goal3;
    const waypoints = clean.map((q) => ({ x: q.x, y: q.y !== undefined ? q.y : this.heightAt(q.x, q.z), z: q.z }));
    return { ok: true, polygonIds: search.ids, waypoints, corners: waypoints.length - 2, cost: search.ids.reduce((n, id, i) => i ? n + this.linksById.get(search.ids[i - 1] + '>' + id).cost : 0, 0),
      explored: search.explored, startPolygon: startPoly.id, goalPolygon: goalPoly.id, gates: [] };
  }

  // Local steering/collision for a desired step. The funnel path already has
  // inflated obstacle clearance; this is the safety net for numeric drift and
  // moving bodies. Returns the actual position that can be reached.
  steerMove(room, bot, from, to, radius = this.agentRadius) {
    let x = to.x, z = to.z;
    // Never cross a hard wall or closed gate even if a caller supplied an
    // arbitrary intermediate point: test the real movement segment.
    const A = { x: from.x, z: from.z }, B = { x, z };
    for (const bar of this.barriers.values()) {
      const hit = segmentIntersection(A, B, bar.a, bar.b);
      if (!hit || !(hit.t > 1e-6 || hit.u > 1e-6)) continue;
      // A doorway segment is passable only under the same open/authorized rule
      // as pathfinding; a closed or enemy-locked leaf physically blocks.
      if (bar.gateId && this.gateAllows(bar.gateId, bot.id)) continue;
      return { x: from.x, z: from.z, blocked: bar.id, kind: bar.gateId ? 'gate' : 'wall' };
    }
    const circles = [];
    for (const o of this.obstacles) circles.push({ id: o.id, x: o.x, z: o.z, r: o.radius + radius, kind: 'obstacle' });
    if (room && room.world && room.world.players) {
      for (const other of room.world.players.values()) {
        if (!other || other.id === bot.id || other.alive === false) continue;
        if (Math.abs((other.y || 0) - (bot.y || 0)) > 2.1) continue;
        circles.push({ id: other.id, x: other.x, z: other.z, r: radius + 0.42, kind: other.isBot ? 'bot' : 'player' });
      }
    }
    let hitCircle = null;
    for (let iter = 0; iter < 4; iter++) {
      let moved = false;
      for (const c of circles) {
        let dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz);
        if (d >= c.r - 1e-7) continue;
        if (d < 1e-7) { dx = from.x - c.x; dz = from.z - c.z; d = Math.hypot(dx, dz) || 1; }
        x = c.x + dx / d * (c.r + 1e-5); z = c.z + dz / d * (c.r + 1e-5);
        hitCircle = c; moved = true;
      }
      if (!moved) break;
    }
    // If avoiding a moving body pushed us off the walkable mesh, stay put;
    // the navigator will replan from the actual position next tick.
    if (hitCircle && !this.nearestPolygon({ x, z }, 0.08)) return { x: from.x, z: from.z, blocked: hitCircle.id, kind: hitCircle.kind === 'obstacle' ? 'obstacle' : 'occupancy' };
    return { x, z, blocked: hitCircle ? hitCircle.id : null, kind: hitCircle ? hitCircle.kind : null };
  }
}

function pointCoord(p) {
  if (Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1]))) return { x: Number(p[0]), z: Number(p[1]) };
  if (p && typeof p === 'object') {
    const x = Number(p.x), z = Number(p.z);
    if (Number.isFinite(x) && Number.isFinite(z)) return { x, z };
  }
  return null;
}

class NavigationRuntime {
  constructor(room, options = {}) {
    this.room = room;
    this.mesh = options.mesh instanceof NavigationMesh ? options.mesh : new NavigationMesh(options);
    this.paths = new Map();
    this.lastResults = new Map();
    this.stats = { planned: 0, failed: 0, arrived: 0, replans: 0, blockedSteps: 0 };
  }

  // Path request for one bot. A subsequent request for the same bot replaces
  // the destination. On any mesh revision (wall/door/target) the next tick
  // replans from the bot's current real position.
  navigate(botId, goal, options = {}) {
    const rec = this.room.agents.get(botId);
    if (!rec) return this._fail(botId, null, 'unknown_bot');
    const p = rec.player;
    if (p.alive === false || !(p.health > 0)) return this._fail(botId, null, 'dead_bot');
    const g = pointCoord(goal);
    if (!g) return this._fail(botId, null, 'bad_goal');
    const speed = clamp(Number(options.speed) || this.room.agents?.defaultNavSpeed || 2.4, 0.1, 12);
    const path = this.mesh.findPath(p, g, { actorId: botId, startY: p.y, goalSnap: options.goalSnap, startSnap: options.startSnap });
    if (!path.ok) {
      const hadPath = this.paths.delete(rec.id);
      if (hadPath || p.moving || p.speed) {
        const state = { botId: rec.id, goal: { x: g.x, z: g.z }, status: 'failed', reason: path.reason };
        this._stop(rec, state, 'failed');
      }
      return this._fail(botId, g, path.reason, path);
    }
    const state = { botId: rec.id, goal: { x: g.x, z: g.z }, speed, waypoints: path.waypoints, index: 1, revision: this.mesh.revision,
      status: 'following', replans: 0, startedAt: this.mesh.revision, path: { polygonIds: path.polygonIds, cost: path.cost, corners: path.corners } };
    this.paths.set(rec.id, state); this.lastResults.set(rec.id, state); this.stats.planned++;
    this.room.agents?.record('nav:planned', { botId: rec.id, destination: state.goal, polygons: path.ids ? path.ids.length : path.polygonIds.length, corners: path.corners, cost: path.cost });
    return { ok: true, id: rec.id, status: 'following', waypoints: path.waypoints.map((q) => ({ ...q })), polygonIds: path.polygonIds.slice(), corners: path.corners, cost: path.cost };
  }

  _fail(botId, goal, reason, extra = {}) {
    this.stats.failed++;
    const result = { ok: false, reason, ...(extra.blockedGates ? { blockedGates: extra.blockedGates.slice() } : {}), ...(extra.startPolygon ? { startPolygon: extra.startPolygon, goalPolygon: extra.goalPolygon } : {}) };
    this.lastResults.set(String(botId), { botId: String(botId), goal, status: 'failed', reason, ...result });
    this.room.agents?.record('nav:failed', { botId: String(botId), reason, blockedGates: extra.blockedGates || [] });
    return result;
  }

  get(botId) {
    const s = this.paths.get(String(botId)) || this.lastResults.get(String(botId));
    return s ? JSON.parse(JSON.stringify(s)) : null;
  }
  isNavigating(botId) { return this.paths.has(String(botId)); }

  cancel(botId, reason = 'cancelled') {
    const rec = this.room.agents.get(botId), state = this.paths.get(String(botId));
    if (!state) return false;
    this.paths.delete(String(botId));
    state.status = 'cancelled'; state.reason = reason;
    if (rec) { rec.player.moving = false; rec.player.speed = 0; rec.player.sprinting = false; this.room.agents._broadcastState(rec.player); }
    this.room.agents.record('nav:cancelled', { botId: String(botId), reason });
    return true;
  }

  _stop(rec, state, status) {
    state.status = status; rec.player.moving = false; rec.player.speed = 0; rec.player.sprinting = false;
    this.room.agents._broadcastState(rec.player);
  }

  // Called by AgentRuntime.tick after actions. Returns true while this bot had
  // a navigation state this tick (so fixed-route walking is skipped).
  tickBot(rec, dt) {
    const id = rec.id, state = this.paths.get(id);
    if (!state) return false;
    const p = rec.player;
    if (!p.alive || !(p.health > 0)) { this.paths.delete(id); state.status = 'failed'; state.reason = 'dead'; return true; }
    if (state.revision !== this.mesh.revision) {
      const path = this.mesh.findPath(p, state.goal, { actorId: id, startY: p.y });
      state.revision = this.mesh.revision;
      if (!path.ok) {
        this.paths.delete(id); state.status = 'failed'; state.reason = path.reason; state.blockedGates = path.blockedGates || [];
        this._stop(rec, state, 'failed'); this.room.agents.record('nav:blocked', { botId: id, reason: path.reason, blockedGates: state.blockedGates });
        return true;
      }
      state.waypoints = path.waypoints; state.index = 1; state.replans++; this.stats.replans++;
      state.path = { polygonIds: path.polygonIds.slice(), cost: path.cost, corners: path.corners };
      this.room.agents.record('nav:replanned', { botId: id, revision: this.mesh.revision, corners: path.corners, cost: path.cost });
    }
    // Same hunger-gated player sprint rule as the shared TerrainWalker: the
    // configured `speed` is the base walking pace, and a living bot above 20%
    // hunger moves at the player's 1.6x sprint multiplier and replicates
    // `sprinting` (sprint survival drain + avatar sprint pose).
    const move = moveSpeed(state.speed, p);
    let remaining = Math.max(0, dt) * move.speed;
    if (!(remaining > 0)) return true;
    let moved = false, guards = 0;
    while (remaining > 1e-9 && state.index < state.waypoints.length && guards++ < 48) {
      const wp = state.waypoints[state.index];
      const dx = wp.x - p.x, dz = wp.z - p.z, d = Math.hypot(dx, dz);
      if (d <= 1e-6) { state.index++; continue; }
      const step = Math.min(remaining, d);
      const to = { x: p.x + dx / d * step, z: p.z + dz / d * step };
      const actual = this.mesh.steerMove(this.room, p, p, to, this.mesh.agentRadius);
      const ax = actual.x - p.x, az = actual.z - p.z, ad = Math.hypot(ax, az);
      if (actual.blocked && ad < 1e-6) { this.stats.blockedSteps++; break; }
      p.x = actual.x; p.z = actual.z; p.y = this.mesh.heightAt(p.x, p.z);
      const hd = Math.atan2(-ax, -az); p.yaw = hd; p.headYaw = hd; p.pitch = 0; p.moving = true; p.speed = move.speed; p.onGround = true; p.sprinting = move.sprinting;
      moved = true; remaining -= ad || step;
      if (Math.hypot(wp.x - p.x, wp.z - p.z) < 0.035) state.index++;
      if (ad < 1e-7) break;
    }
    if (state.index >= state.waypoints.length) {
      p.x = state.goal.x; p.z = state.goal.z; p.y = this.mesh.heightAt(p.x, p.z);
      this.paths.delete(id); state.status = 'arrived'; this.stats.arrived++;
      this._stop(rec, state, 'arrived');
      this.room.agents.record('nav:arrived', { botId: id, destination: state.goal, replans: state.replans });
      return true;
    }
    if (moved) this.room.agents._broadcastState(p);
    else if (!p.moving) { p.moving = false; p.speed = 0; p.sprinting = false; }
    return true;
  }
}

module.exports = { NavigationMesh, NavigationRuntime, funnel, segmentIntersection, pointInTriangle, distanceToPolygon, closestOnSegment };
