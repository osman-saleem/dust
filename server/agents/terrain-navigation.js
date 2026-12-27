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
// Slice 1b adds the per-room live scenery obstacle overlay (trees, resource
// nodes, logs, boulders, original cabin circles) built by
// buildObstacleOverlay(); TerrainWalker avoids it, replans on catalog
// revisions and can depenetrate from a freshly spawned footprint.
//
// Slice 2: the layered local building graph lives in nav-world.js (NavWorld).
// TerrainWalker asks room.getNavWorld() to plan over [terrain grid + layered
// local floors/stairs] and follows real floor/tread heights on those routes;
// it also drives the authoritative door open/cross/close state machine.
// Slice A makes this the shared mover for AgentActivityRuntime (workers,
// tactics and missions in shared mode) with short-lived per-door leases.
// Explicit legacy arena probes still use their own NavigationRuntime.
const terrain = require('../../shared/terrain-height');
const pieces = require('../../shared/building-pieces');
const { clampNum } = require('../util');
const { moveSpeed } = require('../hunger');
const isDoorType = pieces.isDoorType;

const SQRT2 = Math.SQRT2;
// Physical body radius used only while a walk is following a plan: slightly
// below the planner's CLEAR (0.28) so every graph node/edge is free by
// construction and the pushout only catches mismatches/compressed corners.
const BOT_BODY_RADIUS = 0.25;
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
    this.doorLeases = new Map(); this.doorWaiters = new Map(); this.nextDoorLeaseToken = 1;
    this.stats = { started: 0, arrived: 0, cancelled: 0, failed: 0, worldsBuilt: 0 };
  }
  navigatorFor() { return this.navigator || getTerrainNavigator(); }
  reset() {
    this.paths.clear(); this.lastResults.clear(); this.doorLeases.clear(); this.doorWaiters.clear();
    this.stats = { started: 0, arrived: 0, cancelled: 0, failed: 0, worldsBuilt: 0 };
  }
  isWalking(botId) { return this.paths.has(String(botId)); }
  get(botId) {
    const s = this.paths.get(String(botId)) || this.lastResults.get(String(botId));
    return s ? JSON.parse(JSON.stringify(s)) : null;
  }
  _overlay() { return typeof this.room.getTerrainObstacleOverlay === 'function' ? this.room.getTerrainObstacleOverlay() : null; }
  _world() { return typeof this.room.getNavWorld === 'function' ? this.room.getNavWorld() : null; }

  // ---- short-lived shared door leases -------------------------------------
  // The navigation plan decides which door a body needs. This table decides who
  // may operate that door and cross it right now. It is intentionally small:
  // one lease per door, a FIFO waiter list, and an authoritative-clock timeout
  // so a dead/cancelled bot cannot hold a doorway forever.
  _leaseNow() { return Number(this.runtime.actions && this.runtime.actions.nowMs) || 0; }
  _doorLeaseLive(uid) {
    const lease = this.doorLeases.get(uid);
    if (!lease) return null;
    if (this._leaseNow() > lease.expiresAt) {
      this.doorLeases.delete(uid);
      this.runtime.record('nav:door_lease_expired', { uid, botId: lease.botId, token: lease.token });
      return null;
    }
    return lease;
  }
  _expireDoorLeases() {
    for (const uid of [...this.doorLeases.keys()]) this._doorLeaseLive(uid);
  }
  doorLease(uid) {
    const lease = this._doorLeaseLive(String(uid));
    return lease ? { ...lease } : null;
  }
  doorLeasesSnapshot() {
    this._expireDoorLeases();
    return [...this.doorLeases.values()].map((lease) => ({ ...lease, waiters: (this.doorWaiters.get(lease.uid) || []).slice() }));
  }
  _joinDoorQueue(uid, botId) {
    let queue = this.doorWaiters.get(uid);
    if (!queue) { queue = []; this.doorWaiters.set(uid, queue); }
    if (!queue.includes(botId)) queue.push(botId);
    return queue;
  }
  _leaveDoorQueue(botId, uid = null) {
    const ids = uid === null ? [...this.doorWaiters.keys()] : [uid];
    for (const key of ids) {
      const queue = this.doorWaiters.get(key); if (!queue) continue;
      const i = queue.indexOf(botId); if (i >= 0) queue.splice(i, 1);
      if (!queue.length) this.doorWaiters.delete(key);
    }
  }
  _acquireDoorLease(uid, botId, options = {}) {
    this._expireDoorLeases();
    const current = this.doorLeases.get(uid);
    if (current && current.botId !== botId) return null;
    const queue = this.doorWaiters.get(uid);
    if (!current && queue && queue.length && queue[0] !== botId) return null;
    let lease = current;
    const ttl = Math.max(500, Math.min(30000, Number(options.ttlMs) || 5000));
    if (!lease) {
      lease = { uid, botId, token: this.nextDoorLeaseToken++, purpose: options.purpose || 'cross', policy: options.policy === 'leave-open' ? 'leave-open' : 'close',
        issuedAt: this._leaseNow(), expiresAt: this._leaseNow() + ttl };
      this.doorLeases.set(uid, lease);
      this.runtime.record('nav:door_lease_acquired', { uid, botId, token: lease.token, policy: lease.policy });
    } else {
      lease.expiresAt = this._leaseNow() + ttl;
      lease.policy = options.policy === 'leave-open' ? 'leave-open' : 'close';
    }
    this._leaveDoorQueue(botId, uid);
    return lease;
  }
  _releaseDoorLease(uid, botId, token = null, reason = 'done') {
    const lease = this.doorLeases.get(uid);
    if (!lease || (botId && lease.botId !== botId) || (token !== null && lease.token !== token)) return false;
    this.doorLeases.delete(uid);
    this.runtime.record('nav:door_lease_released', { uid, botId: lease.botId, token: lease.token, reason });
    return true;
  }
  _releaseBotLeases(botId, reason = 'stopped') {
    this._leaveDoorQueue(botId);
    for (const uid of [...this.doorLeases.keys()]) {
      const lease = this.doorLeases.get(uid);
      if (lease && lease.botId === botId) this._releaseDoorLease(uid, botId, lease.token, reason);
    }
  }
  _reservedDoorsFor(botId) {
    this._expireDoorLeases();
    const reserved = new Set();
    for (const lease of this.doorLeases.values()) if (lease.botId !== botId) reserved.add(lease.uid);
    return reserved;
  }

  // ---- open-door close-behind adoption ------------------------------------
  // NavWorld only emits gates for CLOSED doors (or an open door another bot
  // already holds a lease on). A door a human or an earlier walk left open is
  // simply absent from the plan, so a bot used to cross it and walk on,
  // leaving it open for good. Mirror nav-world's closed-door geometry here:
  // for every open door the planned polyline really crosses, insert a near
  // waypoint 0.55 m before the crossing and a clear waypoint 0.55 m after it,
  // and register an adopt gate. At the near point the walker takes the same
  // per-door lease (no open action needed - the door already is open), walks
  // through, and closes it from the far side exactly like a door it opened.
  _openDoorGates(world, waypoints, existingGates, botId, reservedDoorUids) {
    if (!world || !Array.isArray(world.doors) || !world.doors.length || !Array.isArray(waypoints) || waypoints.length < 2) return null;
    const DOOR_HALF_W = 0.75, CLOSE_MARGIN = 0.55, LAT_EPS = DOOR_HALF_W + 0.05, LEVEL_EPS = 0.6;
    const have = new Set((existingGates || []).map((g) => g.uid));
    const reserved = reservedDoorUids ? new Set(Array.from(reservedDoorUids, String)) : null;
    const found = [];
    for (const d of world.doors) {
      if (!d || !d.open || have.has(d.uid)) continue;
      // Another bot's open-door lease already made nav-world emit a gate for
      // this door (reserved): never duplicate it.
      if (reserved && reserved.has(d.uid)) continue;
      const sn = Math.sin(d.yaw), cs = Math.cos(d.yaw);
      const side = (pt) => (pt.x - d.x) * sn + (pt.z - d.z) * cs;
      let crossIdx = -1, crossX = 0, crossY = 0, crossZ = 0;
      for (let k = 1; k < waypoints.length; k++) {
        const a = waypoints[k - 1], b = waypoints[k];
        const s0 = side(a), s1 = side(b);
        if (Math.abs(s0) < 1e-9 || (s0 < 0) === (s1 < 0)) continue;
        const t = s0 / (s0 - s1);
        const cx = a.x + (b.x - a.x) * t, cz = a.z + (b.z - a.z) * t;
        const lat = (cx - d.x) * cs - (cz - d.z) * sn;
        const yy = a.y + (b.y - a.y) * t;
        if (Math.abs(lat) > LAT_EPS || Math.abs(yy - Number(d.base || 0)) > LEVEL_EPS) continue;
        crossIdx = k; crossX = cx; crossY = yy; crossZ = cz; break;
      }
      if (crossIdx < 0) continue;
      const a = waypoints[crossIdx - 1], b = waypoints[crossIdx];
      const segLen = Math.hypot(b.x - a.x, b.z - a.z);
      if (!(segLen > 1e-6)) continue;
      const ux = (b.x - a.x) / segLen, uz = (b.z - a.z) / segLen, uy = (b.y - a.y) / segLen;
      const s0 = side(a), s1 = side(b);
      const t = s0 / (s0 - s1);
      const before = Math.min(CLOSE_MARGIN, segLen * t), after = Math.min(CLOSE_MARGIN, segLen * (1 - t));
      found.push({ door: d, crossIdx,
        nearPt: { x: crossX - ux * before, y: crossY - uy * before, z: crossZ - uz * before },
        clearPt: { x: crossX + ux * after, y: crossY + uy * after, z: crossZ + uz * after } });
    }
    if (!found.length) return null;
    // Rebuild the waypoint list with the near/clear points inserted before the
    // waypoint after each crossing; remap existing closed-door gate indices.
    const insertByCross = new Map(found.map((f) => [f.crossIdx, f]));
    const out = [], oldToNew = new Array(waypoints.length);
    for (let i = 0; i < waypoints.length; i++) {
      const f = insertByCross.get(i);
      if (f) {
        f.nearIndex = out.length; out.push({ ...f.nearPt });
        f.clearIndex = out.length; out.push({ ...f.clearPt });
      }
      oldToNew[i] = out.length; out.push(waypoints[i]);
    }
    const remap = (idx) => (Number.isInteger(idx) && oldToNew[idx] !== undefined ? oldToNew[idx] : idx);
    const gates = (existingGates || []).map((g) => ({ ...g, nearIndex: remap(g.nearIndex), clearIndex: remap(g.clearIndex) }));
    for (const f of found) gates.push({ uid: f.door.uid, x: f.door.x, z: f.door.z, base: f.door.base, yaw: f.door.yaw,
      nearIndex: f.nearIndex, clearIndex: f.clearIndex, stage: 'pending', adoptedOpen: true });
    gates.sort((a, b) => a.nearIndex - b.nearIndex);
    return { waypoints: out, gates };
  }

  // Gates this walker opened (or adopted) that are still physically open and
  // still covered by a lease held by this bot. An aborted or re-planned walk
  // must close these instead of abandoning an open door.
  _carriedOpenGates(rec, state) {
    const id = rec.id, out = [];
    for (const gate of state.gates || []) {
      if (gate.stage !== 'open' && gate.stage !== 'opening') continue;
      const lease = this.doorLeases.get(gate.uid);
      if (!lease || lease.botId !== id) continue;
      const d = this.room.world.deployables.get(gate.uid);
      if (!d || !isDoorType(d.type) || !d.data.open) continue;
      out.push(gate);
    }
    return out;
  }
  // Can this bot run the authoritative close action from where it stands?
  _nearDoor(rec, gate) {
    const d = this.room.world.deployables.get(gate.uid);
    if (!d || !d.data) return false;
    const p = rec.player;
    return Math.hypot(Number(d.data.x) - p.x, (Number(d.data.base) || 0) + 1 - (p.y + 1.7), Number(d.data.z) - p.z) <= 4.0 - 0.04;
  }
  // An aborted (cancel/fail) or re-planning walker that still owns an open
  // door must not simply drop it. If a waiter is queued on that door the lease
  // is handed over: the waiter adopts the ALREADY-OPEN door and closes it
  // behind itself. Otherwise, if the bot is in reach, start the real close
  // action and keep the walker state alive until it completes (tickBot
  // reconciles it like any other door action, then finalizes the abort).
  _beginAbortClose(rec, state, reason, status = 'failed', extra = {}) {
    const id = rec.id, open = this._carriedOpenGates(rec, state);
    if (!open.length || reason === 'removed' || reason === 'dead') return false;
    const gate = open[0];
    const waiters = (this.doorWaiters.get(gate.uid) || []).filter((q) => q !== id);
    if (waiters.length) {
      this.runtime.record('nav:door_close_handoff', { botId: id, uid: gate.uid, waiter: waiters[0], reason });
      return false;
    }
    if (this.runtime.actions.isBusy(id) || !this._nearDoor(rec, gate)) return false;
    state.abortAfterClose = true; state.abortStatus = status; state.abortReason = reason; state.abortExtra = extra || {};
    if (!this._beginDoorAction(rec, state, gate, 'close')) { state.abortAfterClose = false; state.abortReason = null; state.abortExtra = null; return false; }
    return true;
  }
  // The deferred close action has finished (or was skipped): now finish the
  // abort that was waiting on it, exactly once.
  _finalizeAbort(rec, state) {
    const id = rec.id, p = rec.player, status = state.abortStatus || 'cancelled';
    this._releaseBotLeases(id, status === 'failed' ? 'walk_failed' : (state.abortReason || 'cancelled'));
    this.paths.delete(id);
    state.abortAfterClose = false; state.phase = status === 'failed' ? 'failed' : 'cancelled';
    state.status = status; state.reason = state.abortReason || state.reason || status; state.endedAt = Date.now();
    this.lastResults.set(id, state);
    if (status === 'failed') this.stats.failed++; else this.stats.cancelled++;
    p.moving = false; p.speed = 0; p.sprinting = false; p.onGround = true;
    this.runtime._broadcastState(p);
    this.runtime.record(status === 'failed' ? 'nav:terrain_failed' : 'nav:terrain_cancelled', { botId: id, reason: state.reason, ...(state.abortExtra || {}) });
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
    // Level-aware goal spec: explicit `y` (aimed look-ray surface height) or an
    // optional 0-based `level` index among the surfaces at that (x,z) column.
    const goalSpec = { x: g.x, z: g.z };
    if (goal && typeof goal === 'object') {
      if (goal.y !== undefined && goal.y !== null && Number.isFinite(Number(goal.y))) goalSpec.y = Number(goal.y);
      if (goal.level !== undefined && goal.level !== null && Number.isFinite(Number(goal.level))) goalSpec.level = Number(goal.level);
      if (goal.autoDoors === false) goalSpec.autoDoors = false;
    }
    const nav = this.navigatorFor();
    const overlay = options.overlay !== undefined ? options.overlay : this._overlay();
    const world = this._world();
    const planOptions = { ...options, overlay, botId: id, autoDoors: options.autoDoors !== undefined ? options.autoDoors : goalSpec.autoDoors,
      reservedDoorUids: this._reservedDoorsFor(id) };
    const path = world ? world.findPath({ x: p.x, y: p.y, z: p.z }, goalSpec, planOptions) : nav.findPath({ x: p.x, z: p.z }, goal, { ...options, overlay });
    if (!path.ok) return fail(path.reason, { expanded: path.expanded, ...(path.doorUid ? { doorUid: path.doorUid } : {}) });
    // NAV-WORLD-DOOR-ADOPT: open doors crossed by the route are wrapped with a
    // close-behind gate too (see _openDoorGates).
    let waypoints = path.waypoints;
    let gates = path.gates || [];
    if (world && planOptions.autoDoors !== false) {
      const wrapped = this._openDoorGates(world, waypoints, gates, id, planOptions.reservedDoorUids);
      if (wrapped) { waypoints = wrapped.waypoints; gates = wrapped.gates; }
    }
    const speed = clampNum(Number(options.speed) || this.room.agents.defaultNavSpeed || 3.2, 0.1, 12);
    const prev = this.paths.get(id);
    if (prev) { prev.status = 'cancelled'; prev.reason = 'retargeted'; this.lastResults.set(id, prev); }
    this._releaseBotLeases(id, 'retargeted');
    const catalogRevision = this.room.navObstacles ? this.room.navObstacles.revision : 0;
    const goalState = path.goal ? { ...path.goal } : { x: g.x, z: g.z };
    const doorPolicy = options.doorPolicy === 'leave-open' ? 'leave-open' : 'close';
    const doorLeaseTtlMs = Math.max(500, Math.min(30000, Number(options.doorLeaseTtlMs) || 5000));
    const state = { botId: id, goal: goalState, requestedGoal: goalSpec, speed, waypoints, index: 1, status: 'following',
      startedAt: Date.now(), cost: path.cost, nodes: path.nodes, rawNodes: path.rawNodes, expanded: path.expanded || 0, planMs: path.planMs || 0, gridStep: path.gridStep || nav.step,
      obstacleAware: !!overlay, obstacleCircles: overlay ? overlay.count : 0, obstacleRevision: overlay ? overlay.revision : 0, overlayBuildMs: overlay ? overlay.buildMs : 0,
      catalogRevision, replans: 0,
      structureAware: !!path.structureAware, structureRevision: world ? world.revision : 0, doorRevision: world && Number.isFinite(world.doorRevision) ? world.doorRevision : 0, localNodes: path.localNodes || 0, localWaypoints: path.localWaypoints || 0,
      gates, gateCount: gates.length, doorsOpened: 0, doorsClosed: 0, phase: 'walking', doorWait: null, autoDoors: planOptions.autoDoors !== false,
      doorPolicy, doorLeaseTtlMs, gateWaitUid: null, doorsLeftOpen: 0, doorQueueMs: 0,
      collisionRadius: BOT_BODY_RADIUS, collisionHits: 0, collisionReplans: 0, collisionChecks: 0, collisionBlockedMs: 0, checkedWaypointIndex: -1 };
    this.paths.set(id, state); this.lastResults.set(id, state); this.stats.started++;
    this.runtime.record('nav:terrain_started', { botId: id, destination: state.goal, waypoints: path.nodes, rawNodes: path.rawNodes, cost: Math.round(path.cost * 100) / 100, expanded: state.expanded, planMs: state.planMs,
      obstacleAware: state.obstacleAware, obstacleCircles: state.obstacleCircles, obstacleRevision: state.obstacleRevision,
      structureAware: state.structureAware, structureRevision: state.structureRevision, localNodes: state.localNodes, gates: gates.length });
    return { ok: true, botId: id, status: 'following', goal: state.goal, speed, waypoints: waypoints.map((q) => ({ ...q })), cost: path.cost, nodes: path.nodes, rawNodes: path.rawNodes, expanded: state.expanded, planMs: state.planMs,
      obstacleAware: state.obstacleAware, obstacleCircles: state.obstacleCircles, obstacleRevision: state.obstacleRevision, overlayBuildMs: state.overlayBuildMs,
      structureAware: state.structureAware, structureRevision: state.structureRevision, localNodes: state.localNodes, localWaypoints: state.localWaypoints,
      gates: gates.map((q) => ({ ...q })), doorPolicy, doorLeaseTtlMs };
  }
  cancel(botId, reason = 'cancelled') {
    const id = String(botId), state = this.paths.get(id);
    // If this bot holds a door it opened/adopted and has not closed yet, do
    // not abandon it open: start the real close action (or hand the open door
    // to a queued waiter) before the walk goes away. See _beginAbortClose.
    const rec = this.runtime.get(id);
    if (state && rec && this._beginAbortClose(rec, state, reason, 'cancelled')) return true;
    this._releaseBotLeases(id, reason);
    if (!state) return false;
    this.paths.delete(id);
    state.status = 'cancelled'; state.reason = reason; this.lastResults.set(id, state); this.stats.cancelled++;
    if (rec) { rec.player.moving = false; rec.player.speed = 0; rec.player.sprinting = false; this.runtime._broadcastState(rec.player); }
    this.runtime.record('nav:terrain_cancelled', { botId: id, reason });
    return true;
  }

  // Replan from the bot's authoritative current position to its unchanged
  // goal. Used for scenery catalog revisions and structure-world revisions
  // (piece placed/removed, door opened/closed/locked).
  //
  // Conservative cheap check used before a structure-only replan: can the
  // remaining planned route simply be followed in the new world? Every
  // installed build/deployable bumps the NavWorld revision, and replanning
  // every active walker from scratch for each piece was by far the largest
  // planning cost of a building crew. Any route with a door gate, a blocked
  // remaining leg, a waypoint whose floor is gone, an invalid goal or a body
  // overlap still falls back to the full replan (so door add/remove, blocking
  // walls and removed floors are replanned exactly as before).
  _routeStillValid(rec, state, world, overlay) {
    if (!world || !state || !state.structureAware) return false;
    // Gated routes stay valid across unrelated structural changes too. The
    // gate state machine owns opening/crossing/closing these doors, so their
    // closed panels must not count as blockers here; otherwise every new wall
    // or roof piece placed by a teammate forced every gated walker to replan
    // (and builders working at height visibly circled their target as each
    // replan picked a new approach/stance). A removed gate door still fails
    // this check and replans normally.
    let ignoreDoors = null;
    if (state.gates && state.gates.length) {
      ignoreDoors = new Set();
      for (const g of state.gates) {
        const d = g && g.uid ? this.room.world.deployables.get(g.uid) : null;
        if (!d || !isDoorType(d.type)) return false;
        ignoreDoors.add(g.uid);
      }
    }
    const p = rec.player;
    if (typeof world.resolveBody === 'function') {
      const here = world.resolveBody(p.x, p.z, p.y, { radius: BOT_BODY_RADIUS, overlay, ...(ignoreDoors ? { ignoreDoors } : {}) });
      if (here && here.hit) return false;
    }
    const wps = state.waypoints || [];
    let prev = p;
    for (let i = Math.max(1, state.index); i < wps.length; i++) {
      const wp = wps[i];
      if (!wp || !Number.isFinite(wp.x) || !Number.isFinite(wp.z)) return false;
      if (typeof world.segmentBlocked === 'function') {
        try { if (world.segmentBlocked(prev, wp, { radius: BOT_BODY_RADIUS, overlay, step: 0.35, ...(ignoreDoors ? { ignoreDoors } : {}) })) return false; } catch (e) { return false; }
      }
      if (!wp.terrain && Number.isFinite(wp.y)) {
        if (typeof world.supportAtOrBelow !== 'function') return false;
        const sup = world.supportAtOrBelow(wp.x, wp.z, wp.y + 0.35);
        if (sup === null || Math.abs(sup - wp.y) > 0.35) return false;
      }
      prev = wp;
    }
    const g = state.goal;
    if (!g || !Number.isFinite(g.x) || !Number.isFinite(g.z)) return false;
    if (Number.isFinite(g.y) && typeof world.resolveBody === 'function') {
      const fit = world.resolveBody(g.x, g.z, g.y, { radius: BOT_BODY_RADIUS, overlay, ...(ignoreDoors ? { ignoreDoors } : {}) });
      if (fit && fit.hit) return false;
    }
    return true;
  }
  _planFrom(p, state, overlay, world, nav) {
    const goal = state.requestedGoal || state.goal;
    if (world) {
      const opts = { overlay, botId: state.botId, autoDoors: state.autoDoors !== false, reservedDoorUids: this._reservedDoorsFor(state.botId) };
      let res = world.findPath({ x: p.x, y: p.y, z: p.z }, goal, opts);
      // Recovery: a body can sit a few centimetres off the layered graph while
      // crossing a doorway (e.g. pushed down a foundation/doorway step). A
      // re-plan from that exact spot then fails start_blocked and the walk
      // would freeze in the doorway. Retry from the nearest real same-level
      // standing node (real graph node) so the walk can route out again.
      if (!res.ok && (res.reason === 'start_blocked' || res.reason === 'start_not_walkable')) {
        const tries = [];
        try {
          if (typeof world.nearestFreeLocalPoint === 'function') {
            const esc = world.nearestFreeLocalPoint({ x: p.x, y: p.y, z: p.z }, { overlay, botId: state.botId, maxRadius: 3 });
            if (esc) tries.push({ x: esc.x, y: esc.y, z: esc.z });
          }
        } catch (e) { /* optional recovery */ }
        try {
          // nearestFreeLocalPoint only answers with an obstacle overlay; for a
          // plain doorway step fall back to the nearest real same-level graph
          // node directly.
          if (typeof world._getContext === 'function' && world._getContext.length >= 1) {
            const ctx = world._getContext(state.botId, state.autoDoors !== false);
            const near = [];
            for (const nd of ctx.nodes) {
              const dy = Math.abs(nd.y - p.y); if (dy > 0.6) continue;
              const d = Math.hypot(nd.x - p.x, nd.z - p.z); if (d > 3) continue;
              near.push({ x: nd.x, y: nd.y, z: nd.z, d });
            }
            near.sort((a, b) => a.d - b.d);
            for (const t of near.slice(0, 8)) tries.push({ x: t.x, y: t.y, z: t.z });
          }
        } catch (e) { /* optional recovery */ }
        for (const t of tries) {
          if (![t.x, t.y, t.z].every(Number.isFinite)) continue;
          const retry = world.findPath({ x: t.x, y: t.y, z: t.z }, goal, opts);
          if (retry.ok) {
            retry.recoveredStart = { from: [p.x, p.y, p.z], at: [t.x, t.y, t.z] };
            this.runtime.record('nav:terrain_start_recovered', { botId: state.botId, cause: res.reason, from: [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100, Math.round(p.z * 100) / 100], at: [Math.round(t.x * 100) / 100, Math.round(t.y * 100) / 100, Math.round(t.z * 100) / 100] });
            res = retry;
            break;
          }
        }
      }
      return res;
    }
    return nav.findPath({ x: p.x, z: p.z }, state.goal, { overlay });
  }
  _failWalk(rec, state, reason, extra = {}) {
    const id = rec.id, p = rec.player;
    // A failed walk that still owns an open door tries the same close-behind
    // handoff as cancel before cleaning up. The failure is recorded when the
    // deferred close finishes (_finalizeAbort).
    if (this._beginAbortClose(rec, state, reason, 'failed', extra)) {
      p.moving = false; p.speed = 0; p.sprinting = false;
      return;
    }
    this._releaseBotLeases(id, 'walk_failed');
    if (state.gateWaitUid) { this._leaveDoorQueue(id, state.gateWaitUid); state.gateWaitUid = null; }
    this.paths.delete(id);
    state.status = 'failed'; state.reason = reason; state.endedAt = Date.now(); this.lastResults.set(id, state); this.stats.failed++;
    state.phase = 'failed'; state.doorWait = null;
    p.moving = false; p.speed = 0; p.sprinting = false; p.onGround = true; this.runtime._broadcastState(p);
    this.runtime.record('nav:terrain_failed', { botId: id, reason, ...extra });
  }
  _replan(rec, state, cause, extra = {}) {
    const p = rec.player, nav = this.navigatorFor();
    const overlay = this._overlay(), world = this._world();
    // A re-plan must not drop a door this bot opened/adopted and has not yet
    // closed. Keep that lease and carry the open gate into the new plan: if
    // the new route still crosses the door, the open-door wrap (or the pending
    // gate's already-open adoption) closes it after crossing; otherwise append
    // it with zero indices so the state machine closes it right from here.
    const carried = this._carriedOpenGates(rec, state);
    const carriedUids = new Set(carried.map((g) => g.uid));
    if (state.gateWaitUid) { this._leaveDoorQueue(rec.id, state.gateWaitUid); state.gateWaitUid = null; }
    if (carriedUids.size) {
      this._leaveDoorQueue(rec.id);
      for (const uid of [...this.doorLeases.keys()]) {
        const lease = this.doorLeases.get(uid);
        if (lease && lease.botId === rec.id && !carriedUids.has(uid)) this._releaseDoorLease(uid, rec.id, lease.token, 'replanned');
      }
    } else this._releaseBotLeases(rec.id, 'replanned');
    const next = this._planFrom(p, state, overlay, world, nav);
    if (!next.ok) {
      this._failWalk(rec, state, 'replan_' + next.reason, { cause, catalogRevision: state.catalogRevision, ...(next.doorUid ? { doorUid: next.doorUid } : {}), ...extra });
      return false;
    }
    let waypoints = next.waypoints, gates = next.gates || [];
    if (world) {
      const wrapped = this._openDoorGates(world, waypoints, gates, rec.id, this._reservedDoorsFor(rec.id));
      if (wrapped) { waypoints = wrapped.waypoints; gates = wrapped.gates; }
    }
    for (const cg of carried) {
      if (gates.some((g) => g.uid === cg.uid)) continue;
      // The new route no longer crosses this door: close it from where we
      // stand before walking on.
      gates.push({ ...cg, nearIndex: 0, clearIndex: 0, stage: 'open', adoptedOpen: true });
    }
    gates.sort((a, b) => a.nearIndex - b.nearIndex);
    state.waypoints = waypoints; state.index = 1; state.cost = next.cost; state.nodes = next.nodes; state.rawNodes = next.rawNodes;
    state.expanded = next.expanded || 0; state.planMs = next.planMs || 0; state.replans = (state.replans || 0) + 1;
    state.obstacleAware = !!overlay; state.obstacleCircles = overlay ? overlay.count : 0; state.obstacleRevision = overlay ? overlay.revision : 0; state.overlayBuildMs = overlay ? overlay.buildMs : 0;
    state.catalogRevision = this.room.navObstacles ? this.room.navObstacles.revision : 0;
    state.structureAware = !!next.structureAware; state.structureRevision = world ? world.revision : 0;
    state.doorRevision = world && Number.isFinite(world.doorRevision) ? world.doorRevision : 0;
    state.localNodes = next.localNodes || 0; state.localWaypoints = next.localWaypoints || 0;
    state.gates = gates; state.gateCount = gates.length; state.phase = 'walking'; state.doorWait = null; state.gateWaitUid = null;
    state.checkedWaypointIndex = -1; state.collisionBlockedMs = 0;
    if (next.goal) state.goal = { ...next.goal };
    this.runtime.record('nav:terrain_replanned', { botId: rec.id, reason: cause, catalogRevision: state.catalogRevision, waypoints: state.nodes, rawNodes: state.rawNodes, cost: Math.round(state.cost * 100) / 100,
      expanded: state.expanded, planMs: state.planMs, structureRevision: state.structureRevision, gates: gates.length, ...extra });
    return true;
  }

  // ---- door state machine -------------------------------------------------
  _beginDoorAction(rec, state, gate, kind) {
    const p = rec.player, room = this.room, id = rec.id;
    const dx = gate.x - p.x, dz = gate.z - p.z;
    const yaw = Math.atan2(-dx, -dz);
    p.yaw = yaw; p.headYaw = yaw; p.pitch = 0;
    const res = room.agents.actions.start(id, 'open_door', { uid: gate.uid, open: kind === 'open' });
    if (!res.ok) {
      if (kind === 'open') { this._failWalk(rec, state, 'door_' + res.reason, { doorUid: gate.uid, cause: 'door_action' }); }
      else {
        gate.stage = 'done';
        // The close could not start (e.g. locked / out of range): never keep
        // holding the door lease, or every other bot would queue behind a
        // bot that is no longer closing it.
        this._releaseDoorLease(gate.uid, id, null, 'close_' + (res.reason || 'failed'));
        this.runtime.record('nav:door_close_skipped', { botId: id, uid: gate.uid, reason: res.reason,
          x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100, z: Math.round(p.z * 100) / 100,
          gateX: gate.x, gateZ: gate.z, gateBase: gate.base, dist: Math.round(Math.hypot(gate.x - p.x, (gate.base || 0) + 1 - (p.y + 1.7), gate.z - p.z) * 100) / 100,
          stateIndex: state.index, nearIndex: gate.nearIndex, clearIndex: gate.clearIndex, waypointCount: state.waypoints.length, clearWp: state.waypoints[gate.clearIndex] });
      }
      return false;
    }
    state.phase = 'await_door';
    state.doorWait = { actionId: res.id, uid: gate.uid, kind };
    gate.stage = kind === 'open' ? 'opening' : 'closing';
    this.runtime.record(kind === 'open' ? 'nav:door_open_started' : 'nav:door_close_started', { botId: id, uid: gate.uid, actionId: res.id });
    return true;
  }

  // The authoritative timed action has run and the runtime has ticked it to
  // completion: reconcile the walker with real room state.
  _handleDoorWait(rec, state) {
    const id = rec.id, p = rec.player, room = this.room, wait = state.doorWait;
    if (!wait) { state.phase = 'walking'; return true; }
    const actions = room.agents.actions;
    if (actions.isBusy(id)) return true;
    const act = actions.get(id);
    const same = !!act && act.id === wait.actionId;
    const doorRec = room.world.deployables.get(wait.uid);
    const doorOk = !!doorRec && isDoorType(doorRec.type);
    const done = same && act.status === 'done';
    const finish = (stage) => {
      state.phase = 'walking'; state.doorWait = null;
      const g = (state.gates || []).find((x) => x.uid === wait.uid && (x.stage === 'opening' || x.stage === 'closing'));
      if (g) g.stage = stage;
      if (wait.kind === 'close') this._releaseDoorLease(wait.uid, id, null, 'closed');
      const w = this._world(); if (w) { state.structureRevision = w.revision; state.doorRevision = Number.isFinite(w.doorRevision) ? w.doorRevision : 0; }
    };

    if (wait.kind === 'open') {
      if (doorOk && doorRec.data.open) {
        finish('open');
        state.doorsOpened = (state.doorsOpened || 0) + 1;
        state.lastDoorUid = wait.uid;
        this.runtime.record('nav:door_opened', { botId: id, uid: wait.uid });
        return true;
      }
      if (!doorOk) {
        // Door destroyed while the open action was running: drop the stale
        // gate, rebuild the world from reality and replan from here.
        state.phase = 'walking'; state.doorWait = null;
        this.runtime.record('nav:door_failed', { botId: id, uid: wait.uid, kind: 'open', reason: 'door_gone' });
        const ok = this._replan(rec, state, 'door_changed', { doorUid: wait.uid });
        return ok;
      }
      if (same && (act.reason === 'locked' || act.reason === 'needs_code')) {
        this._failWalk(rec, state, 'door_' + act.reason, { doorUid: wait.uid, cause: 'door_action' });
        return false;
      }
      if (same && act.status === 'failed') {
        this._failWalk(rec, state, 'door_' + (act.reason || 'action_failed'), { doorUid: wait.uid, cause: 'door_action' });
        return false;
      }
      if (same && act.status === 'cancelled') {
        this._failWalk(rec, state, 'door_cancelled', { doorUid: wait.uid, cause: 'door_action' });
        return false;
      }
      if (done && !doorRec.data.open) {
        this._failWalk(rec, state, 'door_open_not_applied', { doorUid: wait.uid, cause: 'door_action' });
        return false;
      }
      // Still in progress or the action record was replaced: keep waiting; the
      // runtime only calls tickBot when actions are not busy, so a missing
      // matching record is a real inconsistency.
      if (!same) { this._failWalk(rec, state, 'door_action_lost', { doorUid: wait.uid }); return false; }
      return true;
    }

    // kind === 'close': closing behind is courtesy; never fail the walk over it.
    if (!doorOk) {
      finish('done'); state.doorsClosed = (state.doorsClosed || 0) + 1;
      this.runtime.record('nav:door_gone', { botId: id, uid: wait.uid, kind: 'close' });
      return true;
    }
    if (!doorRec.data.open) {
      finish('done'); state.doorsClosed = (state.doorsClosed || 0) + 1;
      this.runtime.record('nav:door_closed', { botId: id, uid: wait.uid });
      return true;
    }
    if (same && act.status === 'done') {
      finish('done');
      this.runtime.record('nav:door_close_skipped', { botId: id, uid: wait.uid, reason: 'still_open' });
      return true;
    }
    if (!same || act.status === 'failed' || act.status === 'cancelled') {
      const reason = same ? (act.reason || act.status) : 'action_lost';
      finish('done');
      this.runtime.record('nav:door_close_skipped', { botId: id, uid: wait.uid, reason });
      return true;
    }
    return true;
  }

  // Returns true when the bot may keep walking; false when it must stand this
  // tick (door action started, awaiting, replanned or failed).
  _waitForGate(rec, state, gate) {
    const p = rec.player;
    gate.stage = 'pending';
    this._joinDoorQueue(gate.uid, rec.id);
    state.phase = 'queued_door';
    if (state.gateWaitUid !== gate.uid) {
      state.gateWaitUid = gate.uid;
      this.runtime.record('nav:door_wait', { botId: rec.id, uid: gate.uid, holder: (this._doorLeaseLive(gate.uid) || {}).botId || null });
    }
    if (p.moving || p.speed || p.sprinting) {
      p.moving = false; p.speed = 0; p.sprinting = false;
      this.runtime._broadcastState(p);
    }
    return false;
  }
  _grantGate(rec, state, gate) {
    const lease = this._acquireDoorLease(gate.uid, rec.id, { purpose: 'cross', policy: state.doorPolicy, ttlMs: state.doorLeaseTtlMs });
    if (!lease) return null;
    if (state.gateWaitUid) { this._leaveDoorQueue(rec.id, state.gateWaitUid); state.gateWaitUid = null; }
    state.phase = 'walking';
    return lease;
  }
  _processGates(rec, state) {
    const gates = state.gates;
    if (!gates || !gates.length) return true;
    const room = this.room;
    const id = rec.id;
    for (let gi = 0; gi < gates.length; gi++) {
      const gate = gates[gi];
      if (gate.stage === 'done') continue;
      if (gate.stage === 'opening' || gate.stage === 'closing') return false;
      if (gate.stage === 'pending') {
        if (state.index <= gate.nearIndex) return true;
        const doorRec = room.world.deployables.get(gate.uid);
        if (!doorRec || !isDoorType(doorRec.type)) { this._replan(rec, state, 'door_changed', { doorUid: gate.uid }); return false; }
        const holder = this._doorLeaseLive(gate.uid);
        if (holder && holder.botId !== id) return this._waitForGate(rec, state, gate);
        if (doorRec.data.open) {
          // Already open (a human, an earlier walk, a failed/aborted close, or
          // someone else's leave-open): do NOT just mark it done and walk on.
          // Adopt the open door with our own close lease and close it behind
          // us at the clear point, exactly like a door we opened ourselves.
          if (!this._grantGate(rec, state, gate)) return this._waitForGate(rec, state, gate);
          gate.stage = 'open'; gate.adoptedOpen = true;
          state.doorsAdopted = (state.doorsAdopted || 0) + 1;
          state.lastDoorUid = gate.uid;
          this.runtime.record('nav:door_adopted_open', { botId: id, uid: gate.uid });
          continue;
        }
        if (!this._grantGate(rec, state, gate)) return this._waitForGate(rec, state, gate);
        this._beginDoorAction(rec, state, gate, 'open');
        return false;
      }
      if (gate.stage === 'open') {
        if (state.index <= gate.clearIndex) return true;
        const doorRec = room.world.deployables.get(gate.uid);
        if (!doorRec || !isDoorType(doorRec.type)) {
          this._releaseDoorLease(gate.uid, id, null, 'door_gone'); gate.stage = 'done'; continue;
        }
        if (!doorRec.data.open) {
          this._releaseDoorLease(gate.uid, id, null, 'already_closed'); gate.stage = 'done'; continue;
        }
        if (state.doorPolicy === 'leave-open') {
          const lease = this._doorLeaseLive(gate.uid);
          if (lease && lease.botId === id) {
            this._releaseDoorLease(gate.uid, id, lease.token, 'leave_open');
            state.doorsLeftOpen = (state.doorsLeftOpen || 0) + 1;
            this.runtime.record('nav:door_left_open', { botId: id, uid: gate.uid, policy: 'leave-open' });
          }
          gate.stage = 'done'; continue;
        }
        if (!this._grantGate(rec, state, gate)) return this._waitForGate(rec, state, gate);
        this._beginDoorAction(rec, state, gate, 'close');
        return false;
      }
    }
    return true;
  }
  _gatesNeedAttention(state) {
    const gates = state.gates;
    if (!gates || !gates.length) return false;
    for (const gate of gates) {
      if (gate.stage === 'pending' && state.index > gate.nearIndex) return true;
      if (gate.stage === 'open' && state.index > gate.clearIndex) return true;
    }
    return false;
  }

  // Called before the fixed-route fallback. Moves the real player position on
  // the authoritative Room clock along the planned (terrain and/or layered
  // building) waypoint polyline.
  tickBot(rec, dt) {
    const id = rec.id, state = this.paths.get(id);
    if (!state) return false;
    const p = rec.player, nav = this.navigatorFor(), room = this.room;
    this._expireDoorLeases();
    if (!p.alive || !(p.health > 0)) {
      this._releaseBotLeases(id, 'dead');
      this.paths.delete(id); state.status = 'failed'; state.reason = 'dead'; this.lastResults.set(id, state); this.stats.failed++;
      this.runtime.record('nav:terrain_failed', { botId: id, reason: 'dead' }); return true;
    }
    // Phase 1: an authoritative door action is not running (the runtime skips
    // busy-action bots) — reconcile its outcome with the real world state.
    if (state.phase === 'await_door') {
      this._handleDoorWait(rec, state);
      if (!this.paths.has(id)) return true;
      // A cancelled/failed walk that was only still alive to close a door it
      // owned now finishes its abort (stats/events/lease cleanup) and stops.
      if (state.abortAfterClose) { this._finalizeAbort(rec, state); return true; }
    }
    if (state.phase === 'queued_door') state.doorQueueMs = (state.doorQueueMs || 0) + Math.max(0, dt) * 1000;
    // Dynamic world pieces (trees/nodes/logs/rocks) and constructed structures
    // (builds/deployables, door open/lock state) can change while walking.
    // Every complete client collision re-sync increments the scenery catalog
    // revision; structure geometry changes the NavWorld revision.
    const overlay = this._overlay();
    const catalogRevision = room.navObstacles ? room.navObstacles.revision : 0;
    const world = this._world();
    const structureRevision = world ? world.revision : 0;
    const structureChanged = state.structureRevision !== undefined && state.structureRevision !== structureRevision;
    const doorRevision = world && Number.isFinite(world.doorRevision) ? world.doorRevision : 0;
    const catalogChanged = state.catalogRevision !== catalogRevision;
    // Door open/close is a cheap in-place state change on the same NavWorld:
    // it is NOT a structural geometry change. Bots whose route has gates let
    // their own door state machine open/adopt/close the doors they need, so
    // another bot's door swing must never replan them. Non-gated routes only
    // replan if the closed panel now actually blocks their remaining legs.
    const doorChanged = !structureChanged && !catalogChanged && state.doorRevision !== undefined && state.doorRevision !== doorRevision;
    if (structureChanged || catalogChanged || doorChanged) {
      const cause = structureChanged ? 'structure_changed' : (catalogChanged ? 'obstacle_catalog_changed' : 'door_changed');
      const gatedRoute = !!(state.gates && state.gates.length);
      // Scenery catalog changes come from the live client collision catalog:
      // felling/chopping a tree or moving a log changes it constantly while a
      // crew works. Replanning every walker for every such change made bots
      // reverse direction on routes that were still perfectly walkable. Only
      // replan when the remaining route/body/goal actually stopped being
      // valid; otherwise just record the new revision and keep walking.
      if (catalogChanged && !structureChanged && this._routeStillValid(rec, state, world, overlay)) {
        state.catalogRevision = catalogRevision;
        state.doorRevision = doorRevision;
      } else if (!catalogChanged && doorChanged && (gatedRoute || this._routeStillValid(rec, state, world, overlay))) {
        state.doorRevision = doorRevision;
      } else if (structureChanged && state.catalogRevision === catalogRevision && this._routeStillValid(rec, state, world, overlay)) {
        state.structureRevision = structureRevision;
        state.doorRevision = doorRevision;
        // The route (and its gates, normally none) still holds in the new
        // world: no replan needed for this structural change.
      } else {
      let escapedM = 0;
      // A new tree/node/large rock can appear on top of the moving bot before
      // the client sync lands. Resolve that penetration to the nearest free
      // walkable point (small, bounded depenetration), never keep walking from
      // inside the new solid footprint. Record it separately as an escape.
      const inNewObstacle = overlay && (state.structureAware && world && typeof world._localPointFree === 'function' ? !world._localPointFree(p.x, p.z, overlay) : !nav._pointObstacleFree(p.x, p.z, overlay));
      if (inNewObstacle) {
        let escape = null;
        if (world && state.structureAware) escape = typeof world.nearestFreeLocalPoint === 'function' ? world.nearestFreeLocalPoint({ x: p.x, y: p.y, z: p.z }, { overlay, botId: id }) : null;
        if (!escape && Math.abs(p.y - nav.heightAt(p.x, p.z)) <= 0.6) escape = nav.nearestFreePoint({ x: p.x, z: p.z }, overlay, { maxRadius: 12 });
        if (escape && escape.distance > 0) {
          escapedM = escape.distance; p.x = escape.x; p.z = escape.z; p.y = escape.y !== undefined ? escape.y : nav.heightAt(p.x, p.z);
          state.escapes = (state.escapes || 0) + 1; state.lastEscapeM = escapedM;
          this.runtime.record('nav:terrain_escaped_obstacle', { botId: id, reason: 'obstacle_appeared_on_bot', catalogRevision, distance: Math.round(escapedM * 100) / 100, position: [Math.round(p.x * 100) / 100, Math.round(p.z * 100) / 100] });
        }
      }
      const ok = this._replan(rec, state, cause, { catalogRevision, structureRevision, ...(escapedM ? { escapedM: Math.round(escapedM * 100) / 100 } : {}) });
      if (!ok) return true;
      if (escapedM) state.lastEscapeM = escapedM;
      }
    }
    // Door approach / open / cross / close state machine.
    if (!this._processGates(rec, state)) return true;

    // A pending gate's door is still closed in the world, but its near waypoint
    // can sit inside the body radius of the panel (hut: 0.1 m). The walker
    // opens it on reaching that waypoint, so body collision ignores only that
    // gate's panel until the authoritative open action has run.
    let ignoreDoors = null;
    if (state.gates && state.gates.length) for (const g of state.gates) if (g.stage === 'pending' || g.stage === 'opening') { if (!ignoreDoors) ignoreDoors = new Set(); ignoreDoors.add(g.uid); }

    // Proactive physical-collision look-ahead: once per new waypoint, test the
    // straight leg p -> waypoint against the same solids the body collision
    // uses. Normally this is clear (planner clearance 0.28 > body 0.25). If it
    // is not (a compressed corner, or geometry not seen when planning), replan
    // before pushing into it. The pushout below is the hard safety net.
    if (world && typeof world.segmentBlocked === 'function' && state.index < state.waypoints.length && state.checkedWaypointIndex !== state.index) {
      const wp = state.waypoints[state.index];
      let blockedAhead = false;
      try { blockedAhead = world.segmentBlocked(p, wp, { radius: BOT_BODY_RADIUS, overlay, ignoreDoors }); } catch (e) { blockedAhead = false; }
      state.collisionChecks = (state.collisionChecks || 0) + 1;
      state.checkedWaypointIndex = state.index;
      if (blockedAhead && (state.collisionReplans || 0) < 4) {
        state.collisionReplans = (state.collisionReplans || 0) + 1;
        state.checkedWaypointIndex = -1;
        this.runtime.record('nav:collision_ahead', { botId: id, wpIndex: state.index, x: Math.round(wp.x * 100) / 100, y: Math.round(wp.y * 100) / 100, z: Math.round(wp.z * 100) / 100 });
        this._replan(rec, state, 'collision_ahead', { wpIndex: state.index });
        return true;
      }
    }

    // Hunger-gated sprinting: `state.speed` is the controller's base walking
    // pace. A living bot whose hunger is strictly above 20% moves at the
    // player's 1.6x sprint multiplier and replicates `sprinting`, so the same
    // SURVIVAL_RATES sprint drain and the avatar sprint pose apply. Evaluated
    // every tick: a long trip slows back to a walk the moment hunger reaches 20%.
    const move = moveSpeed(state.speed, p);
    let remaining = Math.max(0, dt) * move.speed;
    if (!(remaining > 0)) return true;
    const startX = p.x, startZ = p.z;
    let moved = false, lastHeading = null, gateStop = false, collidedThisTick = false;
    while (remaining > 1e-9 && state.index < state.waypoints.length) {
      const wp = state.waypoints[state.index];
      const dx = wp.x - p.x, dz = wp.z - p.z, d = Math.hypot(dx, dz);
      if (d <= 1e-7) {
        // Same-(x,z) vertical step (a real <= STEP_UP link kept by the local
        // graph): move y at walking speed instead of skipping it silently.
        const dy = wp.y - p.y;
        if (Math.abs(dy) > 1e-7) {
          const need = Math.abs(dy), stepY = Math.min(remaining, need);
          p.y += Math.sign(dy) * stepY; remaining -= stepY; moved = true;
          if (stepY >= need - 1e-9) state.index++; else break;
        } else state.index++;
        if (this._gatesNeedAttention(state)) { gateStop = true; break; }
        continue;
      }
      const step = Math.min(remaining, d);
      lastHeading = Math.atan2(-dx, -dz);
      const ox = p.x, oz = p.z;
      let nx = ox + dx / d * step, nz = oz + dz / d * step;
      let ny;
      if (!state.structureAware) ny = nav.heightAt(nx, nz);
      else {
        const prevWp = state.waypoints[state.index - 1];
        if (prevWp && wp.terrain && prevWp.terrain) ny = nav.heightAt(nx, nz);
        else if (prevWp) {
          const tot = Math.hypot(wp.x - prevWp.x, wp.z - prevWp.z);
          const f = tot > 1e-9 ? Math.min(1, Math.max(0, 1 - Math.hypot(wp.x - nx, wp.z - nz) / tot)) : 1;
          ny = prevWp.y + (wp.y - prevWp.y) * f;
        } else ny = wp.y;
      }
      // Hard physical collision against the same solids the planner uses (plus
      // the live scenery circles): push the circular bot body out of any
      // overlap. The component of motion along the obstacle face survives, so
      // the bot slides instead of ghosting through. This is the safety net
      // even when the look-ahead / planner missed the collidable.
      let crushed = false;
      if (world && typeof world.resolveBody === 'function') {
        const res = world.resolveBody(nx, nz, ny, { radius: BOT_BODY_RADIUS, overlay, ignoreDoors });
        if (res.hit) { nx = res.x; nz = res.z; crushed = true; }
      }
      p.x = nx; p.z = nz; p.y = ny;
      if (crushed) {
        if (!state.structureAware) p.y = nav.heightAt(p.x, p.z);
        else { const prevWp = state.waypoints[state.index - 1]; if (prevWp && wp.terrain && prevWp.terrain) p.y = nav.heightAt(p.x, p.z); }
        state.collisionHits = (state.collisionHits || 0) + 1; collidedThisTick = true;
      }
      const adv = ((p.x - ox) * dx + (p.z - oz) * dz) / d;
      remaining -= Math.max(0, adv);
      moved = true;
      const remWp = Math.hypot(wp.x - p.x, wp.z - p.z);
      if ((!crushed && step >= d - 1e-9) || remWp <= 1e-6) state.index++;
      if (collidedThisTick && adv < 1e-4) break;
      if (this._gatesNeedAttention(state)) { gateStop = true; break; }
    }
    // Stuck against collision long enough: replan from the real position (the
    // pushout/slide alone may not find the way around). Bounded retries; if
    // the planner keeps returning a blocked path, stop safely instead of ever
    // walking through the obstacle.
    if (!gateStop && collidedThisTick && state.index < state.waypoints.length) {
      const prog = Math.hypot(p.x - startX, p.z - startZ);
      if (prog < 0.02) state.collisionBlockedMs = (state.collisionBlockedMs || 0) + dt * 1000; else state.collisionBlockedMs = 0;
      if (state.collisionBlockedMs >= 350) {
        state.collisionBlockedMs = 0;
        const blockedInfo = { blockedMs: 350, collisionHits: state.collisionHits || 0 };
        if ((state.collisionReplans || 0) < 8) {
          state.collisionReplans = (state.collisionReplans || 0) + 1;
          state.checkedWaypointIndex = -1;
          this.runtime.record('nav:collision_blocked', { botId: id, ...blockedInfo });
          if (!this._replan(rec, state, 'collision_blocked', blockedInfo)) return true;
          p.moving = false; p.speed = 0; p.sprinting = false; this.runtime._broadcastState(p);
          return true;
        }
        this._failWalk(rec, state, 'collision_blocked', blockedInfo);
        return true;
      }
    } else if (moved) state.collisionBlockedMs = 0;
    if (gateStop) {
      // Reached a door trigger waypoint: stand there and let the state machine
      // either start the authoritative open/close action or resume next tick.
      p.moving = false; p.speed = 0; p.sprinting = false;
      if (moved && lastHeading !== null) { p.yaw = lastHeading; p.headYaw = lastHeading; p.pitch = 0; p.onGround = true; }
      if (moved) this.runtime._broadcastState(p);
      this._processGates(rec, state);
      return true;
    }
    if (moved && lastHeading !== null) {
      p.yaw = lastHeading; p.headYaw = lastHeading; p.pitch = 0; p.moving = true; p.speed = move.speed; p.onGround = true; p.sprinting = move.sprinting;
    } else if (moved) { p.moving = true; p.speed = move.speed; p.onGround = true; p.sprinting = move.sprinting; }
    if (state.index >= state.waypoints.length) {
      p.x = state.goal.x; p.z = state.goal.z;
      if (state.structureAware) { const lastWp = state.waypoints[state.waypoints.length - 1]; p.y = lastWp ? lastWp.y : nav.heightAt(p.x, p.z); }
      else p.y = nav.heightAt(p.x, p.z);
      p.moving = false; p.speed = 0; p.sprinting = false;
      this._releaseBotLeases(id, 'arrived');
      this.paths.delete(id); state.status = 'arrived'; state.endedAt = Date.now(); this.lastResults.set(id, state); this.stats.arrived++;
      this.runtime._broadcastState(p);
      this.runtime.record('nav:terrain_arrived', { botId: id, destination: state.goal, planMs: state.planMs, expanded: state.expanded, structureAware: state.structureAware, structureRevision: state.structureRevision });
      return true;
    }
    if (moved) this.runtime._broadcastState(p);
    else if (!p.moving) { p.moving = false; p.speed = 0; p.sprinting = false; }
    return true;
  }
}

module.exports = { TerrainNavigator, TerrainWalker, getTerrainNavigator, DIRS, MinHeap };
