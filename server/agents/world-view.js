'use strict';
// Read-only world view + per-actor last-seen memory (AI roadmap Phase 4).
//
// A view never keeps references to mutable room records in its answers. Fresh
// facts are derived from the authoritative world each refresh; an entity that
// leaves the perception range or line of sight becomes stale last-seen data
// with its original timestamp, never continuously updated current state.
//
// The game world is deterministic client-side for scenery, so server adapters
// register the small resource/tree catalog they are responsible for. A
// registered row is also where the room first admits that deterministic
// scenery entity into room.world (once; existing state always wins). Every
// state read - existence, position, health, depletion - comes from that
// authoritative world record and never from the catalog snapshot.
const terrain = require('../../shared/terrain-height');
const rules = require('../../shared/game-rules');
const pieces = require('../../shared/building-pieces');
const config = require('../config');
const { cleanText, clampNum } = require('../util');
const furnace = require('../furnace');

const { ARROW_EYE_HEIGHT, CHOP_HITS } = config;
const { RESOURCE_TYPES, RESOURCE_NODE_HITS, BERRY_REGROW_MS, BERRY_SLICES_PER_BUSH } = rules;
const isDoorType = pieces.isDoorType;
const MAX_RANGE = 256;
const MAX_CATALOG = 10000;
const CATEGORIES = ['resources', 'trees', 'hemp', 'berries', 'containers', 'stations', 'doors', 'players'];
const INDEX_CELL = 16;

function finite(n) { return Number.isFinite(Number(n)); }
function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
// Hot-path deep copy for the small plain JSON-like records built here. JSON
// round-tripping is several times slower than walking these shallow shapes.
function fastClone(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    const n = v.length, out = new Array(n);
    for (let i = 0; i < n; i++) { const x = v[i]; out[i] = (x !== null && typeof x === 'object') ? fastClone(x) : x; }
    return out;
  }
  const out = {};
  for (const k in v) { const x = v[k]; out[k] = (x !== null && typeof x === 'object') ? fastClone(x) : x; }
  return out;
}
function keyLess(a, b) { return a < b ? -1 : (a > b ? 1 : 0); }
// Detach a fresh perception record for last-seen memory. Most categories are
// flat primitive records; only resources/containers/stations own nested data,
// so copying by shape is far cheaper than a generic deep walk for every
// visible entity on every refresh.
function memoryCopy(rec) {
  switch (rec.kind) {
    case 'resource': return { ...rec, remainingRewards: { ...rec.remainingRewards } };
    case 'container': return { ...rec, contents: rec.contents.map((c) => ({ slot: c.slot, id: c.id, count: c.count })), items: rec.items.map((c) => ({ slot: c.slot, id: c.id, count: c.count })) };
    case 'station': return { ...rec, state: fastClone(rec.state) };
    default: return { ...rec };
  }
}
function round3(n) { return Math.round(Number(n) * 1000) / 1000; }
function distance(a, b) { const dx = Number(a.x) - b.x, dy = Number(a.y) - b.y, dz = Number(a.z) - b.z; return Math.sqrt(dx * dx + dy * dy + dz * dz); }

// A Map that keeps a uniform-grid spatial index of its values. Catalogs are
// read on every perception query, so scanning the whole island catalog per bot
// per tick does not scale; the grid narrows a 32 m query to the nearby cells.
// Subclassing Map keeps ordinary map semantics (set/delete/clear/size/values)
// so tests or adapters that clear/repopulate a catalog stay correct.
class CatalogMap extends Map {
  constructor() { super(); this._grid = new Map(); }
  _bucket(ix, iz) { return (ix + 1024) * 2048 + (iz + 1024); }
  _index(key, info) {
    if (!info || !Number.isFinite(info.x) || !Number.isFinite(info.z)) return;
    const bk = this._bucket(Math.floor(info.x / INDEX_CELL), Math.floor(info.z / INDEX_CELL));
    let arr = this._grid.get(bk);
    if (!arr) { arr = []; this._grid.set(bk, arr); }
    arr.push({ key, info });
  }
  _unindex(key, info) {
    if (!info || !Number.isFinite(info.x) || !Number.isFinite(info.z)) return;
    const bk = this._bucket(Math.floor(info.x / INDEX_CELL), Math.floor(info.z / INDEX_CELL));
    const arr = this._grid.get(bk);
    if (!arr) return;
    for (let i = 0; i < arr.length; i++) if (arr[i].key === key) { arr.splice(i, 1); break; }
    if (!arr.length) this._grid.delete(bk);
  }
  set(key, info) {
    const had = super.has(key);
    if (had) this._unindex(key, super.get(key));
    super.set(key, info);
    if (info !== undefined) this._index(key, info);
    return this;
  }
  delete(key) {
    const had = super.has(key);
    if (had) this._unindex(key, super.get(key));
    return super.delete(key);
  }
  clear() { super.clear(); this._grid.clear(); return this; }
  // Candidate values whose grid cell intersects the query square. Callers
  // still apply the exact radius test; order is not significant because every
  // snapshot category is sorted by distance/key before it is returned.
  near(x, z, radius) {
    const out = [];
    if (!(radius >= 0) || radius > INDEX_CELL * 4) {
      for (const info of this.values()) out.push(info);
      return out;
    }
    const x0 = Math.floor((x - radius) / INDEX_CELL), x1 = Math.floor((x + radius) / INDEX_CELL);
    const z0 = Math.floor((z - radius) / INDEX_CELL), z1 = Math.floor((z + radius) / INDEX_CELL);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const arr = this._grid.get(this._bucket(ix, iz));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) out.push(arr[i].info);
      }
    }
    return out;
  }
}

function relationOf(actor, other) {
  if (actor.id === other.id) return 'self';
  const a = actor.teamId && actor.teamId !== 'neutral' ? actor.teamId : null;
  const b = other.teamId && other.teamId !== 'neutral' ? other.teamId : null;
  if (a && b) return a === b ? 'ally' : 'enemy';
  return 'neutral';
}

function pointOf(raw) {
  if (Array.isArray(raw) && raw.length >= 3 && [0, 1, 2].every((i) => finite(raw[i]))) return raw.slice(0, 3).map(Number);
  if (raw && typeof raw === 'object' && [raw.x, raw.y, raw.z].every((v) => finite(v))) return [Number(raw.x), Number(raw.y), Number(raw.z)];
  return null;
}

class WorldView {
  constructor(room, options = {}) {
    this.room = room;
    this.resourceCatalog = new CatalogMap();
    this.treeCatalog = new CatalogMap();
    // Wild hemp bushes are a provisioned raw-cloth source (farmed with E, no
    // tool). Only identity/location live here; alive state is world truth.
    this.hempCatalog = new CatalogMap();
    // Wild berry bushes: identity/location only; each bush has six individual
    // berry slices regrowing on the shared BERRY_REGROW_MS clock in world.berries.
    this.berryCatalog = new CatalogMap();
    this.occluders = [];
    this.memory = new Map();
    this.revision = 0;
    this.lastSnapshotAt = null;
    this.heightAt = terrain.sampleTerrain;
    this.perceptionRange = 32;
    this.memoryMs = 30000;
    this.useWorldOccluders = true;
    this.clock = () => Date.now();
    this.configure(options);
  }

  configure(options = {}) {
    if (!options || typeof options !== 'object') return this;
    if (typeof options.heightAt === 'function') this.heightAt = options.heightAt;
    if (typeof options.now === 'function') this.clock = options.now;
    if (finite(options.perceptionRange) && Number(options.perceptionRange) >= 0) this.perceptionRange = Math.min(MAX_RANGE, Number(options.perceptionRange));
    if (finite(options.memoryMs) && Number(options.memoryMs) >= 0) this.memoryMs = Number(options.memoryMs);
    if (options.useWorldOccluders !== undefined) this.useWorldOccluders = options.useWorldOccluders !== false;
    if (Array.isArray(options.resources || options.resourceNodes)) this.addResources(options.resources || options.resourceNodes);
    if (Array.isArray(options.trees)) this.addTrees(options.trees);
    if (Array.isArray(options.hemp)) for (const raw of options.hemp) this.addHemp(raw);
    if (Array.isArray(options.berries)) for (const raw of options.berries) this.addBerry(raw);
    if (Array.isArray(options.occluders)) {
      for (const o of options.occluders) this.addOccluder(o);
    }
    return this;
  }

  // Server-owned static catalog entries. These only describe physical identity
  // and location; mutable condition is always read from room.world.
  addResource(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || this.resourceCatalog.size >= MAX_CATALOG) return null;
    const id = cleanText(raw.id, 64, '');
    if (!/^[a-z_]+-\d+$/.test(id)) return null;
    let type = typeof raw.type === 'string' ? raw.type : '';
    if (type) { if (!RESOURCE_TYPES[type]) return null; }
    else type = Object.keys(RESOURCE_TYPES).filter((k) => id.startsWith(k + '-')).sort((a, b) => b.length - a.length)[0] || '';
    if (!RESOURCE_TYPES[type]) return null;
    const x = Number(raw.x), z = Number(raw.z);
    if (!Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > 10000 || Math.abs(z) > 10000) return null;
    const y = finite(raw.y) ? Number(raw.y) : Number(this.heightAt(x, z));
    if (!Number.isFinite(y)) return null;
    const radius = finite(raw.radius) && Number(raw.radius) > 0 ? clampNum(raw.radius, 0.05, 20, 0.66) : 0.63 * clampNum(raw.scale, 0.1, 10, 1);
    const info = { id, type, x, y, z, radius, scale: finite(raw.scale) ? Number(raw.scale) : radius / 0.63 };
    this.resourceCatalog.set(id, info);
    this._admitResource(info);
    return clone(info);
  }
  addResources(list) { if (!Array.isArray(list)) return 0; let n = 0; for (const raw of list) if (this.addResource(raw)) n++; return n; }
  addResourceNode(raw) { return this.addResource(raw); }

  addTree(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || this.treeCatalog.size >= MAX_CATALOG) return null;
    const index = Number(raw.index !== undefined ? raw.index : (raw.netIndex !== undefined ? raw.netIndex : raw.i));
    if (!Number.isSafeInteger(index) || index < 0 || index > 200000) return null;
    const x = finite(raw.x) ? Number(raw.x) : (raw.base && finite(raw.base.x) ? Number(raw.base.x) : NaN);
    const z = finite(raw.z) ? Number(raw.z) : (raw.base && finite(raw.base.z) ? Number(raw.base.z) : NaN);
    if (!Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > 10000 || Math.abs(z) > 10000) return null;
    const y = finite(raw.y) ? Number(raw.y) : (raw.base && finite(raw.base.y) ? Number(raw.base.y) : Number(this.heightAt(x, z)));
    const info = { index, x, y, z, radius: finite(raw.radius) ? clampNum(raw.radius, 0.1, 30, 1) : 1, species: raw.species !== undefined ? Number(raw.species) || 0 : (raw.sp !== undefined ? Number(raw.sp) || 0 : 0) };
    this.treeCatalog.set(index, info);
    this._admitTree(info);
    return clone(info);
  }
  addTrees(list) { if (!Array.isArray(list)) return 0; let n = 0; for (const raw of list) if (this.addTree(raw)) n++; return n; }

  addHemp(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || this.hempCatalog.size >= MAX_CATALOG) return null;
    const id = cleanText(raw.id, 64, '');
    if (!/^hemp-\d+$/.test(id)) return null;
    const x = Number(raw.x), z = Number(raw.z);
    if (!Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > 10000 || Math.abs(z) > 10000) return null;
    const y = finite(raw.y) ? Number(raw.y) : Number(this.heightAt(x, z));
    if (!Number.isFinite(y)) return null;
    const info = { id, x, y, z, radius: finite(raw.radius) ? clampNum(raw.radius, 0.05, 20, 0.5) : 0.5,
      scale: finite(raw.scale) ? Number(raw.scale) : 1, yaw: finite(raw.yaw) ? Number(raw.yaw) : 0 };
    this.hempCatalog.set(id, info);
    this._admitHemp(info);
    return clone(info);
  }

  // A client-reported LIVE scenery row is the room's authority for that
  // deterministic entity existing. Admit it to room.world exactly once; from
  // then on the world record is the only truth. Existing records are never
  // reset (health, depletion state and a client-respawn-relocated position
  // always win). A legacy live record created before positions were stored is
  // backfilled from this report without touching its health/state.
  _admitResource(info) {
    const w = this.room.world, rec = w.resources.get(info.id);
    if (!rec) {
      w.resources.set(info.id, { type: info.type, health: RESOURCE_NODE_HITS, hitsTaken: 0, alive: true,
        x: info.x, y: info.y, z: info.z, radius: info.radius, scale: info.scale });
      return;
    }
    if (rec.alive === false) return;
    if (!finite(rec.x)) rec.x = info.x;
    if (!finite(rec.y)) rec.y = info.y;
    if (!finite(rec.z)) rec.z = info.z;
    if (!RESOURCE_TYPES[rec.type]) rec.type = info.type;
    if (!finite(rec.radius)) rec.radius = info.radius;
    if (!finite(rec.scale)) rec.scale = info.scale;
  }
  _admitTree(info) {
    const w = this.room.world, rec = w.trees.get(info.index);
    if (!rec) {
      w.trees.set(info.index, { health: CHOP_HITS, state: 'alive', x: info.x, y: info.y, z: info.z,
        radius: info.radius, species: info.species });
      return;
    }
    if (typeof rec.state === 'string' && rec.state !== 'alive') return;
    if (!finite(rec.x)) rec.x = info.x;
    if (!finite(rec.y)) rec.y = info.y;
    if (!finite(rec.z)) rec.z = info.z;
    if (!finite(rec.radius)) rec.radius = info.radius;
    if (!finite(rec.species)) rec.species = info.species;
  }
  _admitHemp(info) {
    const w = this.room.world, rec = w.hemp.get(info.id);
    if (!rec) {
      w.hemp.set(info.id, { alive: true, x: info.x, y: info.y, z: info.z, radius: info.radius, scale: info.scale, yaw: info.yaw });
      return;
    }
    if (rec.alive === false) return;
    if (!finite(rec.x)) rec.x = info.x;
    if (!finite(rec.y)) rec.y = info.y;
    if (!finite(rec.z)) rec.z = info.z;
    if (!finite(rec.radius)) rec.radius = info.radius;
    if (!finite(rec.scale)) rec.scale = info.scale;
    if (!finite(rec.yaw)) rec.yaw = info.yaw;
  }
  hempState(id) {
    const info = this.hempCatalog.get(String(id));
    if (!info) return null;
    const rec = this.room.world.hemp.get(info.id);
    if (!rec) return null;
    return { key: 'hemp:' + info.id, kind: 'hemp', id: info.id,
      x: finite(rec.x) ? Number(rec.x) : info.x, y: finite(rec.y) ? Number(rec.y) : info.y, z: finite(rec.z) ? Number(rec.z) : info.z,
      radius: finite(rec.radius) ? Number(rec.radius) : info.radius, scale: finite(rec.scale) ? Number(rec.scale) : info.scale,
      yaw: finite(rec.yaw) ? Number(rec.yaw) : info.yaw, alive: rec.alive !== false };
  }

  addBerry(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || this.berryCatalog.size >= MAX_CATALOG) return null;
    const id = cleanText(raw.id, 64, '');
    if (!/^berry-\d+$/.test(id)) return null;
    // Slice D owner decision: only 1 in 10 bushes bear fruit. A stale/forged
    // row for a normal foliage bush is not a world berry source.
    if (typeof rules.berryBushBearsFruit === 'function' && !rules.berryBushBearsFruit(Number(id.slice('berry-'.length)))) return null;
    const x = Number(raw.x), z = Number(raw.z);
    if (!Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > 10000 || Math.abs(z) > 10000) return null;
    const y = finite(raw.y) ? Number(raw.y) : Number(this.heightAt(x, z));
    if (!Number.isFinite(y)) return null;
    const info = { id, x, y, z, radius: finite(raw.radius) ? clampNum(raw.radius, 0.05, 20, 0.6) : 0.6,
      scale: finite(raw.scale) ? Number(raw.scale) : 1, yaw: finite(raw.yaw) ? Number(raw.yaw) : 0 };
    this.berryCatalog.set(id, info);
    this._admitBerry(info);
    return clone(info);
  }
  _admitBerry(info) {
    const w = this.room.world, rec = w.berries.get(info.id);
    if (!rec) {
      w.berries.set(info.id, { x: info.x, y: info.y, z: info.z, radius: info.radius, scale: info.scale, yaw: info.yaw, picked: {} });
      return;
    }
    if (!rec.picked || typeof rec.picked !== 'object') rec.picked = {};
    if (!finite(rec.x)) rec.x = info.x;
    if (!finite(rec.y)) rec.y = info.y;
    if (!finite(rec.z)) rec.z = info.z;
    if (!finite(rec.radius)) rec.radius = info.radius;
    if (!finite(rec.scale)) rec.scale = info.scale;
    if (!finite(rec.yaw)) rec.yaw = info.yaw;
  }
  // Ripe slices are derived from the authoritative picked timestamps, never
  // from a client-side "alive" flag.
  berryState(id) {
    const info = this.berryCatalog.get(String(id));
    if (!info) return null;
    const rec = this.room.world.berries.get(info.id);
    if (!rec) return null;
    const now = Number(this.clock());
    const picked = rec.picked && typeof rec.picked === 'object' ? rec.picked : {};
    let taken = 0;
    for (let i = 0; i < BERRY_SLICES_PER_BUSH; i++) { const at = Number(picked[String(i)]); if (Number.isFinite(at) && now - at < BERRY_REGROW_MS) taken++; }
    const ripe = Math.max(0, BERRY_SLICES_PER_BUSH - taken);
    return { key: 'berry:' + info.id, kind: 'berry', id: info.id,
      x: finite(rec.x) ? Number(rec.x) : info.x, y: finite(rec.y) ? Number(rec.y) : info.y, z: finite(rec.z) ? Number(rec.z) : info.z,
      radius: finite(rec.radius) ? Number(rec.radius) : info.radius, scale: finite(rec.scale) ? Number(rec.scale) : info.scale,
      ripe, total: BERRY_SLICES_PER_BUSH, alive: true, state: ripe > 0 ? 'ripe' : 'empty' };
  }

  addOccluder(raw) {
    if (!raw || typeof raw !== 'object' || this.occluders.length >= MAX_CATALOG) return false;
    const a = Array.isArray(raw.a) ? raw.a : [raw.x1 !== undefined ? raw.x1 : raw.ax, raw.z1 !== undefined ? raw.z1 : raw.az];
    const b = Array.isArray(raw.b) ? raw.b : [raw.x2 !== undefined ? raw.x2 : raw.bx, raw.z2 !== undefined ? raw.z2 : raw.bz];
    if (![a[0], a[1], b[0], b[1]].every(finite)) return false;
    const minY = finite(raw.minY) ? Number(raw.minY) : (finite(raw.base) ? Number(raw.base) : -Infinity);
    const maxY = finite(raw.maxY) ? Number(raw.maxY) : (finite(raw.top) ? Number(raw.top) : Infinity);
    if (!(maxY > minY)) return false;
    const ax = Number(a[0]), az = Number(a[1]), bx = Number(b[0]), bz = Number(b[1]);
    this.occluders.push({ id: typeof raw.id === 'string' ? raw.id.slice(0, 64) : 'occluder-' + this.occluders.length, a: [ax, az], b: [bx, bz], ax, az, bx, bz, minY, maxY });
    return true;
  }

  forget(actorId) { this.memory.delete(String(actorId)); }
  resetMemory() { this.memory.clear(); }

  resourceState(id) {
    const info = this.resourceCatalog.get(String(id));
    if (!info) return null;
    const rec = this.room.world.resources.get(info.id);
    if (!rec) return null;
    const health = finite(rec.health) ? Math.max(0, Math.min(RESOURCE_NODE_HITS, Number(rec.health))) : 0;
    const hitsTaken = finite(rec.hitsTaken) ? Math.max(0, Math.min(RESOURCE_NODE_HITS, Number(rec.hitsTaken))) : Math.max(0, RESOURCE_NODE_HITS - health);
    const alive = rec.alive !== false && health > 0;
    const type = RESOURCE_TYPES[rec.type] ? rec.type : info.type;
    const remainingRewards = {};
    const rewards = RESOURCE_TYPES[type].rewards;
    for (const item in rewards) remainingRewards[item] = Math.floor(rewards[item] * health / RESOURCE_NODE_HITS);
    return { key: 'resource:' + info.id, kind: 'resource', id: info.id, type,
      x: finite(rec.x) ? Number(rec.x) : info.x, y: finite(rec.y) ? Number(rec.y) : info.y, z: finite(rec.z) ? Number(rec.z) : info.z,
      radius: finite(rec.radius) ? Number(rec.radius) : info.radius, scale: finite(rec.scale) ? Number(rec.scale) : info.scale,
      health, maxHealth: RESOURCE_NODE_HITS, hitsTaken, alive, depleted: !alive, remainingRewards };
  }

  treeState(index) {
    const info = this.treeCatalog.get(Number(index));
    if (!info) return null;
    const rec = this.room.world.trees.get(info.index);
    if (!rec) return null;
    const health = finite(rec.health) ? Math.max(0, Math.min(CHOP_HITS, Number(rec.health))) : 0;
    const state = typeof rec.state === 'string' ? rec.state : (health > 0 ? 'alive' : 'falling');
    return { key: 'tree:' + info.index, kind: 'tree', index: info.index, id: 'tree-' + info.index,
      x: finite(rec.x) ? Number(rec.x) : info.x, y: finite(rec.y) ? Number(rec.y) : info.y, z: finite(rec.z) ? Number(rec.z) : info.z,
      radius: finite(rec.radius) ? Number(rec.radius) : info.radius, species: finite(rec.species) ? Number(rec.species) : info.species,
      health, maxHealth: CHOP_HITS, hitsTaken: CHOP_HITS - health, alive: state === 'alive' && health > 0, state };
  }

  // ---- Visibility -------------------------------------------------------
  _slab(origin, delta, min, max) {
    let enter = 0, exit = 1;
    for (let axis = 0; axis < 2; axis++) {
      const o = origin[axis], d = delta[axis];
      if (Math.abs(d) < 1e-12) { if (o < min[axis] || o > max[axis]) return null; continue; }
      let t1 = (min[axis] - o) / d, t2 = (max[axis] - o) / d;
      if (t1 > t2) { const swap = t1; t1 = t2; t2 = swap; }
      if (t1 > enter) enter = t1;
      if (t2 < exit) exit = t2;
      if (enter > exit) return null;
    }
    return exit >= 0 && enter <= 1 ? [Math.max(0, enter), Math.min(1, exit)] : null;
  }

  // Allocation-free ray/axis-aligned-local-rectangle test used by the hot LOS
  // path. `cs`/`sn` are the precomputed cos/sin of the rectangle yaw; the
  // centre and half extents are passed numerically so a single wall/door
  // check allocates nothing (the old helper built closures and arrays per
  // wall per sight line).
  _rectBlock(ex, ey, ez, tx, ty, tz, x, z, cs, sn, halfX, halfZ, base, top) {
    const rx = tx - ex, rz = tz - ez;
    const ox = (ex - x) * cs - (ez - z) * sn;
    const oz = (ex - x) * sn + (ez - z) * cs;
    const dx = rx * cs - rz * sn;
    const dz = rx * sn + rz * cs;
    let enter = 0, exit = 1;
    if (Math.abs(dx) < 1e-12) { if (ox < -halfX || ox > halfX) return false; }
    else {
      let t1 = (-halfX - ox) / dx, t2 = (halfX - ox) / dx;
      if (t1 > t2) { const swap = t1; t1 = t2; t2 = swap; }
      if (t1 > enter) enter = t1;
      if (t2 < exit) exit = t2;
      if (enter > exit) return false;
    }
    if (Math.abs(dz) < 1e-12) { if (oz < -halfZ || oz > halfZ) return false; }
    else {
      let t1 = (-halfZ - oz) / dz, t2 = (halfZ - oz) / dz;
      if (t1 > t2) { const swap = t1; t1 = t2; t2 = swap; }
      if (t1 > enter) enter = t1;
      if (t2 < exit) exit = t2;
      if (enter > exit) return false;
    }
    if (!(exit >= 0 && enter <= 1)) return false;
    const lo = enter > 0 ? enter : 0, hi = exit < 1 ? exit : 1;
    const t = lo > 0.0005 ? lo : (hi > 0.0005 ? 0.0005 : null);
    if (t === null || t >= 0.9995) return false;
    const y = ey + (ty - ey) * t;
    return y >= base - 0.02 && y <= top + 0.02;
  }

  _localRectBlock(eye, target, x, z, yaw, halfX, halfZ, base, top) {
    const cs = Math.cos(yaw || 0), sn = Math.sin(yaw || 0);
    return this._rectBlock(eye.x, eye.y, eye.z, target.x, target.y, target.z, x, z, cs, sn, halfX, halfZ, base, top);
  }

  _segmentOccluder(eye, target, o) {
    return this._segmentOccluderNums(eye.x, eye.y, eye.z, target.x, target.y, target.z, o);
  }

  _segmentOccluderNums(ex, ey, ez, tx, ty, tz, o) {
    const rx = tx - ex, rz = tz - ez, sx = o.bx - o.ax, sz = o.bz - o.az;
    const den = rx * sz - rz * sx;
    if (Math.abs(den) < 1e-12) return false;
    const qx = o.ax - ex, qz = o.az - ez;
    const t = (qx * sz - qz * sx) / den, u = (qx * rz - qz * rx) / den;
    if (!(t > 0.0005 && t < 0.9995 && u >= 0 && u <= 1)) return false;
    const y = ey + (ty - ey) * t;
    return y >= o.minY - 0.02 && y <= o.maxY + 0.02;
  }

  // Precompute the opaque world geometry once per snapshot/query: only walls
  // and closed door leaves can block sight, so filtering the whole built-base
  // record list and all deployables per candidate ray was pure overhead.
  _lineBlockPlan() {
    if (!this.useWorldOccluders) return { walls: [], doors: [] };
    const walls = [];
    for (const rec of this.room.world.builds.values()) {
      const d = rec && rec.d;
      // Free-standing wall pieces are opaque. Doorways have their own
      // deployable leaf below; windows are treated as opaque wall panes.
      // Half walls are solid to their cap: the height-banded rect test blocks
      // sight below the cap and lets it pass over the top.
      if (!d || !pieces.isWallType(rec.type) || rec.type === 'wall_doorway') continue;
      const mx = finite(d.mid ? d.mid[0] : d.cx) ? Number(d.mid ? d.mid[0] : d.cx) : Number(d.x);
      const mz = finite(d.mid ? d.mid[1] : d.cz) ? Number(d.mid ? d.mid[1] : d.cz) : Number(d.z);
      const yaw = Number(d.yaw) || 0;
      walls.push({ uid: rec.uid, x: mx, z: mz, cs: Math.cos(yaw), sn: Math.sin(yaw),
        halfX: finite(d.halfWidth) ? Number(d.halfWidth) : 1.5,
        base: finite(d.base) ? Number(d.base) : Number(d.minY) || 0,
        top: finite(d.top) ? Number(d.top) : Number(d.maxY) || (Number(d.base || 0) + pieces.pieceHeight(rec.type)) });
    }
    const doors = [];
    for (const rec of this.room.world.deployables.values()) {
      if (!rec || !isDoorType(rec.type) || !rec.data || rec.data.open) continue;
      const d = rec.data;
      const base = Number(d.base) || 0;
      const yaw = Number(d.yaw) || 0;
      doors.push({ uid: rec.uid, x: Number(d.x), z: Number(d.z), cs: Math.cos(yaw), sn: Math.sin(yaw),
        halfX: finite(d.halfWidth) ? Number(d.halfWidth) : 0.62, base, top: base + 2.25 });
    }
    return { walls, doors };
  }

  _lineBlock(actor, target, ignoreOccluder = null, plan = null) {
    const ex = actor.x, ey = actor.y + ARROW_EYE_HEIGHT, ez = actor.z;
    const tx = target.x, ty = target.y, tz = target.z;
    const horizontal = Math.hypot(tx - ex, tz - ez);
    if (horizontal > 0.05 && horizontal <= MAX_RANGE) {
      const n = Math.max(6, Math.min(180, Math.ceil(horizontal / 0.65)));
      for (let i = 1; i < n; i++) {
        const t = i / n, x = ex + (tx - ex) * t, z = ez + (tz - ez) * t;
        const y = ey + (ty - ey) * t;
        if (Number(this.heightAt(x, z)) > y + 0.08) return 'terrain';
      }
    }
    const occluders = this.occluders;
    for (let i = 0; i < occluders.length; i++) {
      const o = occluders[i];
      if (this._segmentOccluderNums(ex, ey, ez, tx, ty, tz, o)) return 'occluder:' + o.id;
    }
    if (this.useWorldOccluders) {
      if (!plan) plan = this._lineBlockPlan();
      const walls = plan.walls;
      for (let i = 0; i < walls.length; i++) {
        const g = walls[i];
        if (this._rectBlock(ex, ey, ez, tx, ty, tz, g.x, g.z, g.cs, g.sn, g.halfX, 0.125, g.base, g.top)) return 'wall:' + g.uid;
      }
      const doors = plan.doors;
      for (let i = 0; i < doors.length; i++) {
        const g = doors[i];
        if (ignoreOccluder === 'door:' + g.uid) continue;
        if (this._rectBlock(ex, ey, ez, tx, ty, tz, g.x, g.z, g.cs, g.sn, g.halfX, 0.12, g.base, g.top)) return 'door:' + g.uid;
      }
    }
    return null;
  }

  observe(actorId, target, range, options = {}) {
    const actor = this.room.world.players.get(String(actorId));
    if (!actor) return { visible: false, reason: 'unknown_actor', distance: Infinity };
    const dx = Number(actor.x) - target.x, dy = Number(actor.y) - target.y, dz = Number(actor.z) - target.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist > range + 1e-9) return { visible: false, reason: 'out_of_range', distance: dist };
    if (dist < 0.05) return { visible: true, distance: dist, occludedBy: null };
    const blocked = this._lineBlock(actor, target, options.ignoreOccluder || null, options._plan || null);
    return blocked ? { visible: false, reason: 'occluded', occludedBy: blocked, distance: dist } : { visible: true, distance: dist, occludedBy: null };
  }
  lineOfSight(actorId, target) {
    const actor = this.room.world.players.get(String(actorId)), p = pointOf(target);
    if (!actor || !p) return null;
    return this.observe(actorId, { x: p[0], y: p[1], z: p[2] }, MAX_RANGE);
  }
  canSee(actorId, target, range = this.perceptionRange) { return !!this.observe(actorId, target, clampNum(range, 0, MAX_RANGE, this.perceptionRange)).visible; }

  // ---- Authoritative facts (cloned, never live references) ----------------
  _container(rec, actorId, now, dist) {
    const d = rec.data, slots = Array.isArray(rec.state && rec.state.items) ? rec.state.items : [];
    const contents = [];
    for (let i = 0; i < slots.length; i++) if (slots[i]) contents.push({ slot: i, id: slots[i].id, count: slots[i].count });
    return { key: 'container:' + rec.uid, kind: 'container', uid: rec.uid, type: rec.type, owner: rec.owner, x: Number(d.x), y: Number(d.base), z: Number(d.z),
      contents, items: contents.map((c) => ({ slot: c.slot, id: c.id, count: c.count })), usedSlots: contents.length, capacity: slots.length,
      revision: finite(rec.updatedAt) ? Number(rec.updatedAt) : null };
  }
  _station(rec, actorId, now, dist) {
    const d = rec.data;
    return { key: 'station:' + rec.uid, kind: 'station', uid: rec.uid, type: rec.type, owner: rec.owner, x: Number(d.x), y: Number(d.base), z: Number(d.z),
      state: rec.type === 'furnace' ? furnace.cloneFurnaceState(rec.state) : fastClone(rec.state || null) };
  }
  _door(rec, actorId, now, dist) {
    const d = rec.data, lock = d.lock && typeof d.lock === 'object' ? d.lock : null;
    return { key: 'door:' + rec.uid, kind: 'door', uid: rec.uid, type: rec.type, owner: rec.owner, x: Number(d.x), y: Number(d.base), z: Number(d.z), yaw: Number(d.yaw) || 0,
      open: !!d.open, locked: !!(lock && lock.locked), authorized: !lock || !lock.locked || (Array.isArray(lock.authorized) && lock.authorized.includes(String(actorId))),
      access: !lock || !lock.locked ? 'open_access' : (Array.isArray(lock.authorized) && lock.authorized.includes(String(actorId)) ? 'authorized' : 'unauthorized') };
  }
  _player(p, actor, now, dist) {
    return { key: 'player:' + p.id, kind: 'player', id: p.id, name: p.name, isBot: !!p.isBot, teamId: p.teamId || null, relation: relationOf(actor, p),
      x: Number(p.x), y: Number(p.y), z: Number(p.z), health: p.health, alive: p.alive !== false && p.health > 0, tool: p.tool || null };
  }

  // Fresh records are built as owned plain objects and moved into the result
  // in place (no JSON round-trip). Stale recalls are detached with fastClone so
  // a caller mutating a returned stale record can never edit perception memory.
  _finish(data, visible, now, dist, occludedBy, detach = false) {
    const observedAt = visible ? now : data.observedAt;
    const rec = detach ? fastClone(data) : data;
    rec.distance = round3(dist);
    rec.visible = visible;
    rec.stale = !visible;
    rec.freshness = visible ? 'live' : 'stale';
    rec.observedAt = observedAt;
    rec.ageMs = Math.max(0, now - observedAt);
    rec.occludedBy = visible ? null : occludedBy;
    return rec;
  }

  // Refresh perception for one actor and return a detached snapshot. Stale
  // recall is opt-in; callers must explicitly ask for non-live knowledge.
  snapshot(actorId, options = {}) {
    const key = String(actorId), actor = this.room.world.players.get(key);
    if (!actor) return null;
    const now = Number(this.clock());
    const radius = options.radius === undefined ? this.perceptionRange : clampNum(options.radius, 0, MAX_RANGE, this.perceptionRange);
    const r2 = radius * radius;
    const includeStale = options.includeStale === true;
    const includeDepleted = !!options.includeDepleted, includeFelled = !!options.includeFelled;
    const includeHemp = options.includeHemp !== false, includePickedHemp = !!options.includePickedHemp;
    const includeBerries = options.includeBerries !== false, includeEmptyBerries = !!options.includeEmptyBerries;
    const includeContainers = options.includeContainers !== false, includeStations = options.includeStations !== false, includeDoors = options.includeDoors !== false;
    const includePlayers = options.includeSelf === true || options.includePlayers !== false;
    const includeSelf = options.includeSelf === true, playersOnly = options.playersOnly || null;
    const types = options.resourceTypes || options.types;
    const typesList = types ? (Array.isArray(types) ? types : [types]) : null;
    const fresh = { resources: [], trees: [], hemp: [], berries: [], containers: [], stations: [], doors: [], players: [] };
    const counts = { resources: 0, trees: 0, hemp: 0, berries: 0, containers: 0, stations: 0, doors: 0, players: 0 };
    let staleCount = 0;
    let mem = this.memory.get(key);
    if (!mem) { mem = new Map(); this.memory.set(key, mem); }
    const ax = actor.x, az = actor.z;
    // One world-occluder plan and one reusable probe point/options object per
    // refresh: no per-candidate wall/deployable scans or target allocations.
    const plan = this._lineBlockPlan();
    const probeTarget = { x: 0, y: 0, z: 0 };
    const probeOptions = { ignoreOccluder: null, _plan: plan };
    const tryFresh = (category, data, tx, ty, tz, ignoreOccluder = null) => {
      data.observedAt = now;
      probeTarget.x = tx; probeTarget.y = ty; probeTarget.z = tz;
      if (ignoreOccluder !== null) probeOptions.ignoreOccluder = ignoreOccluder; else probeOptions.ignoreOccluder = null;
      const seen = this.observe(key, probeTarget, radius, probeOptions);
      if (!seen.visible) return false;
      const rec = this._finish(data, true, now, seen.distance, null);
      fresh[category].push(rec);
      counts[category]++;
      mem.set(data.key, { category, observedAt: now, data: memoryCopy(rec) });
      return true;
    };
    let list = this.resourceCatalog.near(ax, az, radius);
    for (let i = 0; i < list.length; i++) {
      const info = list[i];
      const dx = info.x - ax, dz = info.z - az;
      if (dx * dx + dz * dz > r2) continue;
      const data = this.resourceState(info.id);
      if (!data) continue; // catalog identity without an authoritative world record is not a target
      if (typesList && !typesList.includes(data.type)) continue;
      if (!includeDepleted && !data.alive) continue;
      tryFresh('resources', data, data.x, data.y + 0.45, data.z);
    }
    list = this.treeCatalog.near(ax, az, radius);
    for (let i = 0; i < list.length; i++) {
      const info = list[i];
      const dx = info.x - ax, dz = info.z - az;
      if (dx * dx + dz * dz > r2) continue;
      const data = this.treeState(info.index);
      if (!data) continue;
      if (!includeFelled && !data.alive) continue;
      tryFresh('trees', data, data.x, data.y + 1, data.z);
    }
    if (includeHemp) {
      list = this.hempCatalog.near(ax, az, radius);
      for (let i = 0; i < list.length; i++) {
        const info = list[i];
        const dx = info.x - ax, dz = info.z - az;
        if (dx * dx + dz * dz > r2) continue;
        const data = this.hempState(info.id);
        if (!data) continue;
        if (!includePickedHemp && !data.alive) continue;
        tryFresh('hemp', data, data.x, data.y + 0.6, data.z);
      }
    }
    if (includeBerries) {
      list = this.berryCatalog.near(ax, az, radius);
      for (let i = 0; i < list.length; i++) {
        const info = list[i];
        const dx = info.x - ax, dz = info.z - az;
        if (dx * dx + dz * dz > r2) continue;
        const data = this.berryState(info.id);
        if (!data) continue;
        if (!includeEmptyBerries && !(data.ripe > 0)) continue;
        tryFresh('berries', data, data.x, data.y + 0.5, data.z);
      }
    }
    for (const rec of this.room.world.deployables.values()) {
      const d = rec && rec.data;
      if (!d || !finite(d.x) || !finite(d.z)) continue;
      const dx = Number(d.x) - ax, dz = Number(d.z) - az;
      if (dx * dx + dz * dz > r2) continue;
      if (rec.type === 'chest' || rec.type === 'small_chest') {
        if (!includeContainers) continue;
        tryFresh('containers', this._container(rec, key, now), Number(d.x), Number(d.base) + 0.55, Number(d.z));
      } else if (rec.type === 'furnace') {
        if (!includeStations) continue;
        tryFresh('stations', this._station(rec, key, now), Number(d.x), Number(d.base) + 0.7, Number(d.z));
      } else if (isDoorType(rec.type)) {
        if (!includeDoors) continue;
        tryFresh('doors', this._door(rec, key, now), Number(d.x), Number(d.base) + 1, Number(d.z), 'door:' + rec.uid);
      }
    }
    if (includePlayers) {
      for (const p of this.room.world.players.values()) {
        if (!includeSelf && p.id === actor.id) continue;
        // /noclip humans are invisible to bot perception (snapshots, nearby
        // players, knowledge, scouting targets and combat scans).
        if (!p.isBot && p.noclip === true) continue;
        if (playersOnly && !playersOnly.includes(p.id)) continue;
        const tx = Number(p.x), tz = Number(p.z);
        const dx = tx - ax, dz = tz - az;
        if (dx * dx + dz * dz > r2) continue;
        tryFresh('players', this._player(p, actor, now), tx, Number(p.y) + 1.1, tz);
      }
    }
    for (let c = 0; c < CATEGORIES.length; c++) {
      const category = CATEGORIES[c];
      fresh[category].sort((a, b) => a.distance - b.distance || keyLess(String(a.key), String(b.key)));
    }
    // Add only remembered facts that were not freshly perceived this refresh.
    if (includeStale) {
      const freshKeys = new Set();
      for (let c = 0; c < CATEGORIES.length; c++) for (const e of fresh[CATEGORIES[c]]) freshKeys.add(e.key);
      for (const [mkey, rec] of mem) {
        const age = now - rec.observedAt;
        if (age > this.memoryMs) { mem.delete(mkey); continue; }
        if (freshKeys.has(mkey)) continue;
        const last = rec.data;
        fresh[rec.category].push(this._finish(last, false, now, last.distance, last.occludedBy || 'not_visible', true));
        staleCount++;
      }
      for (let c = 0; c < CATEGORIES.length; c++) {
        const category = CATEGORIES[c];
        fresh[category].sort((a, b) => Number(b.visible) - Number(a.visible) || a.distance - b.distance || keyLess(String(a.key), String(b.key)));
      }
    } else {
      for (const [mkey, rec] of mem) if (now - rec.observedAt > this.memoryMs) mem.delete(mkey);
    }
    this.revision++;
    this.lastSnapshotAt = now;
    const players = fresh.players;
    const enemies = [], allies = [];
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (p.visible && p.alive) { if (p.relation === 'enemy') enemies.push(p); else if (p.relation === 'ally') allies.push(p); }
    }
    return { ok: true, actorId: key, at: now, timestamp: new Date(now).toISOString(), radius, memoryMs: this.memoryMs, revision: this.revision,
      resources: fresh.resources, trees: fresh.trees, hemp: fresh.hemp, berries: fresh.berries, containers: fresh.containers, stations: fresh.stations, doors: fresh.doors, players,
      enemies, allies, counts, staleCount };
  }

  // Category conveniences refresh the same perception memory and return copies.
  _category(actorId, category, options) {
    const snap = this.snapshot(actorId, options || {});
    return snap ? snap[category].map((e) => fastClone(e)) : null;
  }
  nearbyResources(actorId, options = {}) { return this._category(actorId, 'resources', options); }
  nearbyTrees(actorId, options = {}) { return this._category(actorId, 'trees', options); }
  containers(actorId, options = {}) { return this._category(actorId, 'containers', options); }
  stations(actorId, options = {}) { return this._category(actorId, 'stations', options); }
  doors(actorId, options = {}) { return this._category(actorId, 'doors', options); }
  nearbyPlayers(actorId, options = {}) { return this._category(actorId, 'players', options); }
  // Live combat-target perception. With `includeHumans` (used through
  // hostiles() below), real human players are valid targets even though they
  // have no team id: an ordinary human joins as neutral. A human who shares
  // the actor's non-neutral team is still protected, and an unready human
  // (still loading in) is never a target. Without the option this remains the
  // original team-relation-only enemy scan.
  // The old category convenience built a
  // complete eight-category snapshot (every nearby resource/tree/hemp/berry,
  // container, station and door, including terrain LOS and detached memory
  // copies) just to filter `players` for enemies; the defence runtime asks for
  // this on every living bot every 50 ms tick. Enemy scan now touches ONLY
  // players: no catalog/deployable scans, no memory writes, no snapshot
  // revision. Returned facts are identical (same fields, distance rounding,
  // team relation, LOS/occlusion and sort order) and still fresh/detached.
  // Full snapshot() remains the perception-memory refresh for knowledge.
  enemies(actorId, options = {}) {
    const key = String(actorId), actor = this.room.world.players.get(key);
    if (!actor) return null;
    if (options.includePlayers === false) return [];
    const includeHumans = options.includeHumans === true;
    // relationOf only reports 'enemy' when both sides have a real team; a
    // neutral actor (or a room with no hostile team) has no team enemies.
    // Real human players are the exception when explicitly requested.
    const a = actor.teamId && actor.teamId !== 'neutral' ? actor.teamId : null;
    if (!a && !includeHumans) return [];
    const now = Number(this.clock());
    const radius = options.radius === undefined ? this.perceptionRange : clampNum(options.radius, 0, MAX_RANGE, this.perceptionRange);
    const r2 = radius * radius;
    const playersOnly = options.playersOnly || null;
    const out = [];
    const ax = actor.x, az = actor.z;
    const probeTarget = { x: 0, y: 0, z: 0 };
    const probeOptions = { ignoreOccluder: null, _plan: null };
    let plan = null;
    for (const p of this.room.world.players.values()) {
      if (p.id === actor.id) continue;
      // Invisible to bots while the human is in /noclip inspection flight.
      if (!p.isBot && p.noclip === true) continue;
      const b = p.teamId && p.teamId !== 'neutral' ? p.teamId : null;
      const human = includeHumans && !p.isBot;
      // Team-relation enemies keep their existing rules. Real humans are
      // valid targets unless they belong to this bot's own team.
      if (!human && (!b || b === a)) continue;
      if (human && a && b === a) continue;
      if (playersOnly && !playersOnly.includes(p.id)) continue;
      if (p.alive === false || !(p.health > 0)) continue;
      if (human && p.ready !== true) continue;
      const tx = Number(p.x), ty = Number(p.y) + 1.1, tz = Number(p.z);
      const hdx = tx - ax, hdz = tz - az, dy = ty - actor.y;
      if (hdx * hdx + dy * dy + hdz * hdz > r2) continue;
      if (!plan) { plan = this._lineBlockPlan(); probeOptions._plan = plan; }
      probeTarget.x = tx; probeTarget.y = ty; probeTarget.z = tz;
      const seen = this.observe(key, probeTarget, radius, probeOptions);
      if (!seen.visible) continue;
      const data = this._player(p, actor, now);
      data.observedAt = now;
      const rec = this._finish(data, true, now, seen.distance, null);
      if (rec.alive && (rec.relation === 'enemy' || (human && !(a && b === a)))) out.push(rec);
    }
    out.sort((x, y) => x.distance - y.distance || keyLess(String(x.key), String(y.key)));
    return out;
  }
  // Who a bot may actually shoot: ordinary enemy-team players plus visible,
  // alive, ready real human players. Used by TacticalRuntime and
  // DefenseRuntime; enemies() keeps its team-relation-only perception contract.
  hostiles(actorId, options = {}) { return this.enemies(actorId, { ...options, includeHumans: true }); }

  // Remembered facts only. recall() never refreshes: every returned entry is
  // marked remembered/stale with the timestamp of its last actual perception.
  recall(actorId, options = {}) {
    const mem = this.memory.get(String(actorId));
    if (!mem) return [];
    const now = Number(this.clock()), out = [];
    for (const rec of mem.values()) {
      const age = now - rec.observedAt;
      if (age > this.memoryMs) continue;
      const last = rec.data;
      if (last.visible === false && options.includeStale === false) continue;
      if (options.category && rec.category !== options.category) continue;
      // recall() does not refresh perception: preserve the remembered
      // timestamp but mark it as remembered rather than currently verified.
      const copy = fastClone(last);
      copy.visible = false; copy.stale = true; copy.freshness = 'remembered'; copy.occludedBy = 'not_refreshed'; copy.ageMs = Math.max(0, age);
      out.push(copy);
    }
    return out.sort((a, b) => a.observedAt - b.observedAt || String(a.key).localeCompare(String(b.key)));
  }
}

module.exports = { WorldView, CATEGORIES, relationOf };
