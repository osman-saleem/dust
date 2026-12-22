'use strict';
// Slice 1 of map-scale bot navigation: terrain-only walking over the whole
// shared island. This is deliberately separate from the small-arena
// NavigationMesh in navigation.js. Terrain height is the same deterministic
// sampler the browser renders (shared/terrain-height.js), so a route here is
// walkable ground in the real game, not in a hand-made rectangle.
//
// The world lattice is 8400 m square. A regular 8 m graph is baked once per
// process (~1.1M samples, ~372k walkable nodes); queries use binary-heap A*
// with octile distance and 8-neighbour edges that respect water, surface
// slope, step height and diagonal corner cutting. The grid route is then
// string-pulled with continuous terrain line-of-sight sampling so the bot
// walks natural straight runs instead of grid staircases.
//
// Scope of this slice: terrain only. Player-built walls/doors/floors, trees,
// rocks and dynamic actor avoidance are NOT in this mesh yet; those are the
// following navigation slices. TerrainWalker only moves a free bot; it does
// not take over WorkerRunner/TacticalRuntime-controlled bots.
const terrain = require('../../shared/terrain-height');
const { clampNum } = require('../util');

const SQRT2 = Math.SQRT2;
const DIRS = [
  { dx: 1, dz: 0, dist: 1 },
  { dx: -1, dz: 0, dist: 1 },
  { dx: 0, dz: 1, dist: 1 },
  { dx: 0, dz: -1, dist: 1 },
  { dx: 1, dz: 1, dist: SQRT2 },
  { dx: -1, dz: 1, dist: SQRT2 },
  { dx: 1, dz: -1, dist: SQRT2 },
  { dx: -1, dz: -1, dist: SQRT2 },
];

class MinHeap {
  constructor() { this.ids = []; this.fs = []; }
  get size() { return this.ids.length; }
  push(id, f) {
    let i = this.ids.length;
    this.ids.push(id); this.fs.push(f);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.fs[p] <= f) break;
      this.ids[i] = this.ids[p]; this.fs[i] = this.fs[p]; i = p;
    }
    this.ids[i] = id; this.fs[i] = f;
  }
  pop() {
    const ids = this.ids, fs = this.fs, top = ids[0];
    const lastId = ids.pop(), lastF = fs.pop();
    if (ids.length) {
      let i = 0;
      const n = ids.length;
      while (true) {
        const l = i * 2 + 1, r = l + 1; let m = i, mf = lastF;
        if (l < n && fs[l] < mf) { m = l; mf = fs[l]; }
        if (r < n && fs[r] < mf) { m = r; }
        if (m === i) break;
        ids[i] = ids[m]; fs[i] = fs[m]; i = m;
      }
      ids[i] = lastId; fs[i] = lastF;
    }
    return top;
  }
}

function pointOf(raw) {
  if (Array.isArray(raw) && raw.length >= 2 && Number.isFinite(Number(raw[0])) && Number.isFinite(Number(raw[1]))) return { x: Number(raw[0]), z: Number(raw[1]) };
  if (raw && typeof raw === 'object' && Number.isFinite(Number(raw.x)) && Number.isFinite(Number(raw.z))) return { x: Number(raw.x), z: Number(raw.z) };
  return null;
}

class TerrainNavigator {
  constructor(options = {}) {
    this.heightAt = typeof options.heightAt === 'function' ? options.heightAt : terrain.sampleTerrain;
    this.worldSize = Number(options.worldSize) > 0 ? Number(options.worldSize) : terrain.WORLD_SIZE;
    this.half = this.worldSize / 2;
    this.step = Number(options.step) > 0 ? Number(options.step) : 8;
    this.cols = Math.round(this.worldSize / this.step) + 1;
    this.count = this.cols * this.cols;
    this.waterLevel = options.waterLevel !== undefined ? Number(options.waterLevel) : 0.2;
    this.maxSlope = options.maxSlope !== undefined ? Number(options.maxSlope) : 1.0;
    this.slopeProbe = options.slopeProbe !== undefined ? Number(options.slopeProbe) : 0.75;
    this.turnPenalty = options.turnPenalty !== undefined ? Number(options.turnPenalty) : 0.35;
    this.heights = new Float32Array(this.count);
    this.walkable = new Uint8Array(this.count);
    this.edges = new Uint8Array(this.count);
    this.gScore = new Float64Array(this.count);
    this.stamp = new Uint32Array(this.count);
    this.closed = new Uint32Array(this.count);
    this.cameFrom = new Int32Array(this.count);
    this.querySeq = 0;
    this.stats = { queries: 0, found: 0, failed: 0, expanded: 0, maxExpanded: 0, totalPlanMs: 0 };
    const t0 = Date.now();
    this._build();
    this.buildMs = Date.now() - t0;
    this.builtAt = Date.now();
  }

  _x(ix) { return -this.half + ix * this.step; }
  _z(iz) { return -this.half + iz * this.step; }
  _id(ix, iz) { return iz * this.cols + ix; }
  nodePoint(id) { const ix = id % this.cols, iz = (id / this.cols) | 0; return { x: this._x(ix), y: this.heights[id], z: this._z(iz) }; }

  _localSlope(x, z) {
    const e = this.slopeProbe;
    const gx = (this.heightAt(x + e, z) - this.heightAt(x - e, z)) / (2 * e);
    const gz = (this.heightAt(x, z + e) - this.heightAt(x, z - e)) / (2 * e);
    return Math.hypot(gx, gz);
  }

  _pointWalkable(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > this.half + 1e-9 || Math.abs(z) > this.half + 1e-9) return false;
    if (!(this.heightAt(x, z) > this.waterLevel)) return false;
    return this._localSlope(x, z) <= this.maxSlope + 1e-9;
  }

  _edgeMidClear(x1, z1, x2, z2) {
    for (const t of [0.25, 0.5, 0.75]) {
      const x = x1 + (x2 - x1) * t, z = z1 + (z2 - z1) * t;
      if (!(this.heightAt(x, z) > this.waterLevel)) return false;
      // Endpoint gradients can be softened by averaging across a ridge. Check
      // the actual surface along the edge too, otherwise a grid link could
      // legally straddle a steep strip that continuous walking rejects.
      if (this._localSlope(x, z) > this.maxSlope + 1e-9) return false;
    }
    return true;
  }

  _build() {
    const { cols, step, half } = this;
    for (let iz = 0; iz < cols; iz++) for (let ix = 0; ix < cols; ix++) {
      const id = iz * cols + ix, x = this._x(ix), z = this._z(iz);
      const h = Number(this.heightAt(x, z)) || 0;
      this.heights[id] = h;
    }
    // A node is walkable only on dry ground whose local surface gradient is at
    // most maxSlope. This rejects steep hillside contours that happen to
    // connect two similar-height samples.
    for (let iz = 0; iz < cols; iz++) for (let ix = 0; ix < cols; ix++) {
      const id = iz * cols + ix;
      if (this.heights[id] <= this.waterLevel) continue;
      if (this._localSlope(this._x(ix), this._z(iz)) <= this.maxSlope + 1e-9) this.walkable[id] = 1;
    }
    // Undirected edges, each stored in both endpoint bitmasks. Forward half of
    // the 8-neighbourhood is enough to visit every pair once.
    const forward = [0, 2, 4, 5, 6, 7]; // E, N(+z), NE, NW, SE, SW
    const opp = [1, 3, 7, 6, 5, 4];
    for (let iz = 0; iz < cols; iz++) for (let ix = 0; ix < cols; ix++) {
      const id = iz * cols + ix;
      if (!this.walkable[id]) continue;
      for (let k = 0; k < forward.length; k++) {
        const d = forward[k], dir = DIRS[d], nx = ix + dir.dx, nz = iz + dir.dz;
        if (nx < 0 || nx >= cols || nz < 0 || nz >= cols) continue;
        const nid = nz * cols + nx;
        if (!this.walkable[nid]) continue;
        const dist = dir.dist * step;
        if (Math.abs(this.heights[nid] - this.heights[id]) > this.maxSlope * dist + 1e-6) continue;
        if (dir.dx !== 0 && dir.dz !== 0) {
          // Never cut a diagonal corner through a blocked cardinal cell.
          if (!this.walkable[iz * cols + nx] || !this.walkable[nz * cols + ix]) continue;
        }
        if (!this._edgeMidClear(this._x(ix), this._z(iz), this._x(nx), this._z(nz))) continue;
        this.edges[id] |= 1 << d;
        this.edges[nid] |= 1 << opp[k];
      }
    }
  }

  // Build a per-room static-obstacle overlay on top of the immutable terrain
  // graph. Obstacles are conservative circles in world metres (client-synced
  // static collision footprints); the agent body clearance is added here.
  // blockedNodes/blockedEdges take part in A*; `cells` is a sparse bucket index
  // used for exact point/segment clearance checks (including string-pulling).
  buildObstacleOverlay(circles, options = {}) {
    const t0 = Date.now(), { cols, step, half } = this;
    const agentRadius = options.agentRadius === undefined ? 0.36 : Math.max(0, Number(options.agentRadius) || 0);
    const padding = options.padding === undefined ? 0.04 : Math.max(0, Number(options.padding) || 0);
    const clearance = agentRadius + padding;
    const blockedNodes = new Uint8Array(this.count), blockedEdges = new Uint8Array(this.count);
    const cells = new Map(), normalized = [];
    let maxR = 0;
    for (const raw of Array.isArray(circles) ? circles : []) {
      const x = Number(raw && raw.x), z = Number(raw && raw.z), r = Number(raw && raw.r);
      if (![x, z, r].every(Number.isFinite) || !(r > 0) || !(r < this.worldSize)) continue;
      const c = { x, z, r, R: r + clearance, source: raw.source || null };
      const idx = normalized.length; normalized.push(c); if (c.R > maxR) maxR = c.R;
      // Sparse bucket index: any point inside the inflated circle is in a
      // cell that appears in its bounding box below.
      const bx0 = Math.max(0, Math.floor((x - c.R + half) / step)), bx1 = Math.min(cols - 1, Math.floor((x + c.R + half) / step));
      const bz0 = Math.max(0, Math.floor((z - c.R + half) / step)), bz1 = Math.min(cols - 1, Math.floor((z + c.R + half) / step));
      for (let iz = bz0; iz <= bz1; iz++) for (let ix = bx0; ix <= bx1; ix++) {
        const key = iz * cols + ix; let list = cells.get(key); if (!list) { list = []; cells.set(key, list); } list.push(idx);
      }
      // Mark every graph node whose centre is covered and every outgoing grid
      // edge whose segment comes within clearance of the circle. Checking an
      // edge from both endpoints writes the directed bit for each direction.
      const reach = c.R + step * SQRT2 + 1e-6;
      const ix0 = Math.max(0, Math.floor((x - reach + half) / step)), ix1 = Math.min(cols - 1, Math.ceil((x + reach + half) / step));
      const iz0 = Math.max(0, Math.floor((z - reach + half) / step)), iz1 = Math.min(cols - 1, Math.ceil((z + reach + half) / step));
      const R2 = c.R * c.R;
      for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
        const id = iz * cols + ix, ax = this._x(ix), az = this._z(iz), adx = ax - x, adz = az - z;
        if (adx * adx + adz * adz <= R2) blockedNodes[id] = 1;
        const mask = this.edges[id]; if (!mask) continue;
        for (let d = 0; d < 8; d++) {
          if (!(mask & (1 << d))) continue;
          const dir = DIRS[d], bx = ax + dir.dx * step, bz = az + dir.dz * step;
          const vx = bx - ax, vz = bz - az, vv = vx * vx + vz * vz;
          let t = ((x - ax) * vx + (z - az) * vz) / vv;
          t = t < 0 ? 0 : (t > 1 ? 1 : t);
          const qx = ax + vx * t - x, qz = az + vz * t - z;
          if (qx * qx + qz * qz <= R2) blockedEdges[id] |= 1 << d;
        }
      }
    }
    return { blockedNodes, blockedEdges, cells, circles: normalized, clearance, maxR, count: normalized.length, revision: options.revision || 0, buildMs: Date.now() - t0 };
  }

  _pointObstacleFree(x, z, overlay) {
    if (!overlay) return true;
    const ix = Math.floor((x + this.half) / this.step), iz = Math.floor((z + this.half) / this.step);
    if (ix < 0 || ix >= this.cols || iz < 0 || iz >= this.cols) return true;
    const list = overlay.cells.get(iz * this.cols + ix);
    if (!list) return true;
    for (const index of list) {
      const c = overlay.circles[index], dx = x - c.x, dz = z - c.z;
      if (dx * dx + dz * dz <= c.R * c.R) return false;
    }
    return true;
  }

  _segmentObstacleFree(p, q, overlay) {
    if (!overlay || !overlay.count) return true;
    const dx = q.x - p.x, dz = q.z - p.z, dist = Math.hypot(dx, dz);
    const n = Math.max(1, Math.ceil(dist / 0.2));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      if (!this._pointObstacleFree(p.x + dx * t, p.z + dz * t, overlay)) return false;
    }
    return true;
  }

  // Resolve a point that a newly spawned/changed obstacle now covers: push it
  // out of the union of inflated circles (or, in dense overlaps, take the
  // nearest sampled free walkable point) so a live replan can start legally.
  nearestFreePoint(p, overlay, options = {}) {
    if (!overlay || !overlay.count) return { x: p.x, z: p.z, distance: 0 };
    const free = (x, z) => this._pointWalkable(x, z) && this._pointObstacleFree(x, z, overlay);
    if (free(p.x, p.z)) return { x: p.x, z: p.z, distance: 0 };
    const q = { x: p.x, z: p.z };
    for (let iter = 0; iter < 16; iter++) {
      const ix = Math.floor((q.x + this.half) / this.step), iz = Math.floor((q.z + this.half) / this.step);
      const list = ix >= 0 && ix < this.cols && iz >= 0 && iz < this.cols ? overlay.cells.get(iz * this.cols + ix) : null;
      let moved = false, best = null;
      for (const index of list || []) {
        const c = overlay.circles[index], dx = q.x - c.x, dz = q.z - c.z, d2 = dx * dx + dz * dz;
        if (d2 > c.R * c.R) continue;
        const d = Math.sqrt(d2);
        // A piece can appear exactly on the bot; pick a deterministic side.
        const ax = d > 1e-9 ? dx / d : 1, az = d > 1e-9 ? dz / d : 0;
        const nx = c.x + ax * (c.R + 0.01), nz = c.z + az * (c.R + 0.01);
        // If several circles overlap here, move clear of the largest needed
        // push first; the loop repeats until no inflated circle contains q.
        const travel = Math.hypot(nx - q.x, nz - q.z);
        if (!best || travel > best.travel) best = { nx, nz, travel };
        moved = true;
      }
      if (!moved) break;
      q.x = best.nx; q.z = best.nz;
    }
    if (free(q.x, q.z)) return { x: q.x, z: q.z, distance: Math.hypot(q.x - p.x, q.z - p.z) };
    const maxRadius = Math.max(1, Math.min(48, Number(options.maxRadius) || 12));
    for (let radius = 0.25; radius <= maxRadius + 1e-9; radius += 0.25) {
      const count = Math.max(16, Math.ceil(radius * 12));
      for (let k = 0; k < count; k++) {
        const angle = k / count * Math.PI * 2, x = p.x + Math.cos(angle) * radius, z = p.z + Math.sin(angle) * radius;
        if (free(x, z)) return { x, z, distance: radius };
      }
    }
    return null;
  }

  _nearestConnectedNode(p, maxRing = 3, overlay = null) {
    const ix = Math.round((p.x + this.half) / this.step), iz = Math.round((p.z + this.half) / this.step);
    const candidates = [];
    for (let dz = -maxRing; dz <= maxRing; dz++) for (let dx = -maxRing; dx <= maxRing; dx++) {
      const nx = ix + dx, nz = iz + dz;
      if (nx < 0 || nx >= this.cols || nz < 0 || nz >= this.cols) continue;
      const id = nz * this.cols + nx;
      if (!this.walkable[id]) continue;
      if (overlay && overlay.blockedNodes[id]) continue;
      const q = { x: this._x(nx), z: this._z(nz) };
      candidates.push({ id, dist: Math.hypot(q.x - p.x, q.z - p.z), point: q });
    }
    candidates.sort((a, b) => a.dist - b.dist);
    for (const c of candidates) if (c.dist < 1e-9 || this.segmentWalkable(p, c.point, overlay)) return c;
    return null;
  }

  // Sample the real terrain along a proposed straight movement segment. Used
  // both to connect exact start/goal points to grid nodes and to string-pull
  // the A* grid route into natural straight runs.
  segmentWalkable(a, b, overlay = null) {
    const p = pointOf(a), q = pointOf(b);
    if (!p || !q) return false;
    const dx = q.x - p.x, dz = q.z - p.z, dist = Math.hypot(dx, dz);
    if (dist < 1e-9) return this._pointWalkable(p.x, p.z) && this._pointObstacleFree(p.x, p.z, overlay);
    const n = Math.max(1, Math.ceil(dist / 2));
    let prevH = this.heightAt(p.x, p.z);
    if (!(prevH > this.waterLevel)) return false;
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = p.x + dx * t, z = p.z + dz * t;
      const h = this.heightAt(x, z);
      if (!(h > this.waterLevel)) return false;
      if (this._localSlope(x, z) > this.maxSlope + 1e-9) return false;
      if (i > 0 && Math.abs(h - prevH) > this.maxSlope * (dist / n) + 1e-6) return false;
      prevH = h;
    }
    if (overlay && !this._segmentObstacleFree(p, q, overlay)) return false;
    return true;
  }

  _fail(reason, extra, t0) {
    this.stats.failed++;
    const ms = Date.now() - t0; this.stats.totalPlanMs += ms;
    return { ok: false, reason, planMs: ms, ...extra };
  }

  findPath(start, goal, options = {}) {
    const t0 = Date.now(); this.stats.queries++;
    const overlay = options.overlay || null;
    const s = pointOf(start), g = pointOf(goal);
    if (!s || !g) return this._fail('bad_point', {}, t0);
    if (Math.abs(s.x) > this.half || Math.abs(s.z) > this.half || Math.abs(g.x) > this.half || Math.abs(g.z) > this.half) return this._fail('out_of_bounds', {}, t0);
    if (!this._pointWalkable(s.x, s.z)) return this._fail('start_not_walkable', {}, t0);
    if (!this._pointWalkable(g.x, g.z)) return this._fail('goal_not_walkable', {}, t0);
    if (overlay && !this._pointObstacleFree(s.x, s.z, overlay)) return this._fail('start_blocked', { overlayRevision: overlay.revision }, t0);
    if (overlay && !this._pointObstacleFree(g.x, g.z, overlay)) return this._fail('goal_blocked', { overlayRevision: overlay.revision }, t0);
    if (Math.hypot(g.x - s.x, g.z - s.z) < 1e-6) {
      this.stats.found++;
      return { ok: true, waypoints: [{ x: s.x, y: this.heightAt(s.x, s.z), z: s.z }, { x: g.x, y: this.heightAt(g.x, g.z), z: g.z }], alreadyThere: true, cost: 0, expanded: 0, rawNodes: 1, nodes: 2, planMs: Date.now() - t0 };
    }
    const maxRing = Math.max(1, Math.min(8, Math.floor(options.snapRing === undefined ? 3 : Number(options.snapRing))));
    const sn = this._nearestConnectedNode(s, maxRing, overlay), gn = this._nearestConnectedNode(g, maxRing, overlay);
    if (!sn) return this._fail('start_not_walkable', {}, t0);
    if (!gn) return this._fail('goal_not_walkable', {}, t0);

    let nodeIds;
    let expanded = 0;
    if (sn.id === gn.id) {
      if (!this.segmentWalkable(s, g, overlay)) return this._fail('unreachable', { startNode: sn.id, goalNode: gn.id }, t0);
      nodeIds = [sn.id];
    } else {
      const q = ++this.querySeq || (this.querySeq = 1);
      const cols = this.cols, gIx = gn.id % cols, gIz = (gn.id / cols) | 0;
      const h = (id) => { const ix = id % cols, iz = (id / cols) | 0, dx = Math.abs(ix - gIx), dz = Math.abs(iz - gIz); return (Math.max(dx, dz) + (SQRT2 - 1) * Math.min(dx, dz)) * this.step; };
      const heap = new MinHeap();
      this.stamp[sn.id] = q; this.gScore[sn.id] = 0; this.cameFrom[sn.id] = -1;
      heap.push(sn.id, h(sn.id));
      let found = false;
      while (heap.size) {
        const cur = heap.pop();
        if (this.closed[cur] === q) continue;
        this.closed[cur] = q; expanded++;
        if (cur === gn.id) { found = true; break; }
        if (options.maxExpanded && expanded > options.maxExpanded) break;
        const mask = this.edges[cur], cg = this.gScore[cur], ch = this.heights[cur];
        for (let d = 0; d < 8; d++) {
          if (!(mask & (1 << d))) continue;
          const dir = DIRS[d], nid = cur + dir.dz * cols + dir.dx;
          if (this.closed[nid] === q) continue;
          if (overlay && (overlay.blockedNodes[nid] || (overlay.blockedEdges[cur] & (1 << d)))) continue;
          const dist = dir.dist * this.step;
          const slope = Math.abs(this.heights[nid] - ch) / dist;
          const ng = cg + dist * (1 + this.turnPenalty * slope * slope);
          if (this.stamp[nid] !== q || ng + 1e-9 < this.gScore[nid]) {
            this.stamp[nid] = q; this.gScore[nid] = ng; this.cameFrom[nid] = cur;
            heap.push(nid, ng + h(nid));
          }
        }
      }
      this.stats.expanded += expanded; if (expanded > this.stats.maxExpanded) this.stats.maxExpanded = expanded;
      if (!found) return this._fail('unreachable', { expanded }, t0);
      nodeIds = [];
      for (let cur = gn.id; cur !== -1; cur = this.cameFrom[cur]) { nodeIds.push(cur); if (cur === sn.id) break; }
      nodeIds.reverse();
    }

    // Raw polyline: exact start, grid node centres, exact goal. Then greedy
    // farthest-visible string pulling limited to a bounded number of nodes.
    const raw = [{ x: s.x, y: this.heightAt(s.x, s.z), z: s.z }];
    for (const id of nodeIds) {
      const p = this.nodePoint(id);
      if (Math.hypot(p.x - raw[raw.length - 1].x, p.z - raw[raw.length - 1].z) > 1e-6) raw.push(p);
    }
    if (Math.hypot(g.x - raw[raw.length - 1].x, g.z - raw[raw.length - 1].z) > 1e-6) raw.push({ x: g.x, y: this.heightAt(g.x, g.z), z: g.z });
    else raw[raw.length - 1] = { x: g.x, y: this.heightAt(g.x, g.z), z: g.z };
    const out = [raw[0]];
    let i = 0;
    const maxLook = Math.max(2, Math.min(256, Math.floor(options.maxLook === undefined ? 96 : Number(options.maxLook))));
    while (i < raw.length - 1) {
      let j = Math.min(raw.length - 1, i + maxLook);
      while (j > i + 1 && !this.segmentWalkable(raw[i], raw[j], overlay)) j--;
      out.push(raw[j]); i = j;
    }
    let cost = 0;
    for (let k = 1; k < out.length; k++) cost += Math.hypot(out[k].x - out[k - 1].x, out[k].y - out[k - 1].y, out[k].z - out[k - 1].z);
    this.stats.found++;
    const ms = Date.now() - t0; this.stats.totalPlanMs += ms;
    return { ok: true, waypoints: out, cost, expanded, rawNodes: raw.length, nodes: out.length, planMs: ms, startNode: sn.id, goalNode: gn.id, gridStep: this.step,
      obstacleAware: !!overlay, obstacleCircles: overlay ? overlay.count : 0, obstacleRevision: overlay ? overlay.revision : 0 };
  }
}

let sharedTerrainNavigator = null;
function getTerrainNavigator() {
  if (!sharedTerrainNavigator) sharedTerrainNavigator = new TerrainNavigator();
  return sharedTerrainNavigator;
}

class TerrainWalker {
  constructor(runtime, options = {}) {
    this.runtime = runtime; this.room = runtime.room;
    this.navigator = options.navigator || null;
    this.paths = new Map(); this.lastResults = new Map();
    this.stats = { started: 0, arrived: 0, cancelled: 0, failed: 0 };
  }
  navigatorFor() { return this.navigator || getTerrainNavigator(); }
  reset() { this.paths.clear(); this.lastResults.clear(); this.stats = { started: 0, arrived: 0, cancelled: 0, failed: 0 }; }
  isWalking(botId) { return this.paths.has(String(botId)); }
  get(botId) {
    const s = this.paths.get(String(botId)) || this.lastResults.get(String(botId));
    return s ? JSON.parse(JSON.stringify(s)) : null;
  }
  walk(botId, goal, options = {}) {
    const rec = this.runtime.get(botId), id = String(botId), g = pointOf(goal);
    const fail = (reason, extra = {}) => {
      this.stats.failed++;
      const result = { ok: false, botId: id, goal: g, reason, ...extra };
      this.lastResults.set(id, { botId: id, goal: g, status: 'failed', reason, ...extra, at: Date.now() });
      this.runtime.record('nav:terrain_failed', { botId: id, reason, ...extra });
      return result;
    };
    if (!rec) return fail('unknown_bot');
    const p = rec.player;
    if (p.alive === false || !(p.health > 0)) return fail('dead_bot');
    if (!g) return fail('bad_goal');
    const nav = this.navigatorFor();
    const overlay = options.overlay !== undefined ? options.overlay : (typeof this.room.getTerrainObstacleOverlay === 'function' ? this.room.getTerrainObstacleOverlay() : null);
    const path = nav.findPath({ x: p.x, z: p.z }, g, { ...options, overlay });
    if (!path.ok) return fail(path.reason, { expanded: path.expanded });
    const speed = clampNum(Number(options.speed) || this.room.agents.defaultNavSpeed || 3.2, 0.1, 12);
    const prev = this.paths.get(id);
    if (prev) { prev.status = 'cancelled'; prev.reason = 'retargeted'; this.lastResults.set(id, prev); }
    const catalogRevision = this.room.navObstacles ? this.room.navObstacles.revision : 0;
    const state = { botId: id, goal: { x: g.x, z: g.z }, speed, waypoints: path.waypoints, index: 1, status: 'following',
      startedAt: Date.now(), cost: path.cost, nodes: path.nodes, rawNodes: path.rawNodes, expanded: path.expanded || 0, planMs: path.planMs || 0, gridStep: path.gridStep || nav.step,
      obstacleAware: !!overlay, obstacleCircles: overlay ? overlay.count : 0, obstacleRevision: overlay ? overlay.revision : 0, overlayBuildMs: overlay ? overlay.buildMs : 0,
      catalogRevision, replans: 0 };
    this.paths.set(id, state); this.lastResults.set(id, state); this.stats.started++;
    this.runtime.record('nav:terrain_started', { botId: id, destination: state.goal, waypoints: path.nodes, rawNodes: path.rawNodes, cost: Math.round(path.cost * 100) / 100, expanded: state.expanded, planMs: state.planMs, obstacleAware: state.obstacleAware, obstacleCircles: state.obstacleCircles, obstacleRevision: state.obstacleRevision });
    return { ok: true, botId: id, status: 'following', goal: state.goal, speed, waypoints: path.waypoints.map((q) => ({ ...q })), cost: path.cost, nodes: path.nodes, rawNodes: path.rawNodes, expanded: state.expanded, planMs: state.planMs,
      obstacleAware: state.obstacleAware, obstacleCircles: state.obstacleCircles, obstacleRevision: state.obstacleRevision, overlayBuildMs: state.overlayBuildMs };
  }
  cancel(botId, reason = 'cancelled') {
    const id = String(botId), state = this.paths.get(id);
    if (!state) return false;
    this.paths.delete(id);
    state.status = 'cancelled'; state.reason = reason; this.lastResults.set(id, state); this.stats.cancelled++;
    const rec = this.runtime.get(id);
    if (rec) { rec.player.moving = false; rec.player.speed = 0; this.runtime._broadcastState(rec.player); }
    this.runtime.record('nav:terrain_cancelled', { botId: id, reason });
    return true;
  }
  // Called before the fixed-route fallback. Moves the real player position on
  // the authoritative Room clock along the terrain-sampled waypoint polyline.
  tickBot(rec, dt) {
    const id = rec.id, state = this.paths.get(id);
    if (!state) return false;
    const p = rec.player, nav = this.navigatorFor();
    if (!p.alive || !(p.health > 0)) {
      this.paths.delete(id); state.status = 'failed'; state.reason = 'dead'; this.lastResults.set(id, state); this.stats.failed++;
      this.runtime.record('nav:terrain_failed', { botId: id, reason: 'dead' }); return true;
    }
    // Dynamic world pieces (trees/nodes/logs/rocks) can spawn, be chopped,
    // destroyed or respawn while the bot is walking. Every complete client
    // collision re-sync increments the room catalog revision; rebuild/use the
    // new overlay, then replan from the bot's authoritative current position.
    const catalogRevision = this.room.navObstacles ? this.room.navObstacles.revision : 0;
    if (state.catalogRevision !== catalogRevision) {
      const overlay = typeof this.room.getTerrainObstacleOverlay === 'function' ? this.room.getTerrainObstacleOverlay() : null;
      let escapedM = 0;
      // A new tree/node/large rock can appear on top of the moving bot before
      // the client sync lands. Resolve that penetration to the nearest free
      // walkable point (small, bounded depenetration), never keep walking from
      // inside the new solid footprint. Record it separately as an escape.
      if (overlay && !nav._pointObstacleFree(p.x, p.z, overlay)) {
        const escape = nav.nearestFreePoint({ x: p.x, z: p.z }, overlay, { maxRadius: 12 });
        if (escape && escape.distance > 0) {
          escapedM = escape.distance; p.x = escape.x; p.z = escape.z; p.y = nav.heightAt(p.x, p.z);
          state.escapes = (state.escapes || 0) + 1; state.lastEscapeM = escapedM;
          this.runtime.record('nav:terrain_escaped_obstacle', { botId: id, reason: 'obstacle_appeared_on_bot', catalogRevision, distance: Math.round(escapedM * 100) / 100, position: [Math.round(p.x * 100) / 100, Math.round(p.z * 100) / 100] });
        }
      }
      const next = nav.findPath({ x: p.x, z: p.z }, state.goal, { overlay });
      if (!next.ok) {
        this.paths.delete(id);
        state.status = 'failed'; state.reason = 'replan_' + next.reason; state.endedAt = Date.now(); this.lastResults.set(id, state); this.stats.failed++;
        p.moving = false; p.speed = 0; p.onGround = true; this.runtime._broadcastState(p);
        this.runtime.record('nav:terrain_failed', { botId: id, reason: state.reason, cause: 'obstacle_catalog_changed', catalogRevision });
        return true;
      }
      state.waypoints = next.waypoints; state.index = 1; state.cost = next.cost; state.nodes = next.nodes; state.rawNodes = next.rawNodes;
      state.expanded = next.expanded || 0; state.planMs = next.planMs || 0; state.replans = (state.replans || 0) + 1;
      state.catalogRevision = catalogRevision; state.obstacleAware = !!overlay; state.obstacleCircles = overlay ? overlay.count : 0;
      state.obstacleRevision = overlay ? overlay.revision : 0; state.overlayBuildMs = overlay ? overlay.buildMs : 0;
      this.runtime.record('nav:terrain_replanned', { botId: id, reason: 'obstacle_catalog_changed', catalogRevision, waypoints: state.nodes, rawNodes: state.rawNodes, cost: Math.round(state.cost * 100) / 100, expanded: state.expanded, planMs: state.planMs, escapedM: Math.round(escapedM * 100) / 100 });
    }
    let remaining = Math.max(0, dt) * state.speed;
    if (!(remaining > 0)) return true;
    let moved = false, lastHeading = null;
    while (remaining > 1e-9 && state.index < state.waypoints.length) {
      const wp = state.waypoints[state.index];
      const dx = wp.x - p.x, dz = wp.z - p.z, d = Math.hypot(dx, dz);
      if (d <= 1e-7) { state.index++; continue; }
      const step = Math.min(remaining, d);
      lastHeading = Math.atan2(-dx, -dz);
      p.x += dx / d * step; p.z += dz / d * step; p.y = nav.heightAt(p.x, p.z);
      remaining -= step; moved = true;
      if (step >= d - 1e-9) state.index++;
    }
    if (moved && lastHeading !== null) {
      p.yaw = lastHeading; p.headYaw = lastHeading; p.pitch = 0; p.moving = true; p.speed = state.speed; p.onGround = true; p.sprinting = false;
    }
    if (state.index >= state.waypoints.length) {
      p.x = state.goal.x; p.z = state.goal.z; p.y = nav.heightAt(p.x, p.z);
      p.moving = false; p.speed = 0;
      this.paths.delete(id); state.status = 'arrived'; state.endedAt = Date.now(); this.lastResults.set(id, state); this.stats.arrived++;
      this.runtime._broadcastState(p);
      this.runtime.record('nav:terrain_arrived', { botId: id, destination: state.goal, planMs: state.planMs, expanded: state.expanded });
      return true;
    }
    if (moved) this.runtime._broadcastState(p);
    else if (!p.moving) { p.moving = false; p.speed = 0; }
    return true;
  }
}

module.exports = { TerrainNavigator, TerrainWalker, getTerrainNavigator, DIRS };
