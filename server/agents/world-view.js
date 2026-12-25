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

function finite(n) { return Number.isFinite(Number(n)); }
function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
function round3(n) { return Math.round(Number(n) * 1000) / 1000; }
function distance(a, b) { return Math.hypot(Number(a.x) - b.x, Number(a.y) - b.y, Number(a.z) - b.z); }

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
    this.resourceCatalog = new Map();
    this.treeCatalog = new Map();
    // Wild hemp bushes are a provisioned raw-cloth source (farmed with E, no
    // tool). Only identity/location live here; alive state is world truth.
    this.hempCatalog = new Map();
    // Wild berry bushes: identity/location only; each bush has six individual
    // berry slices regrowing on the shared BERRY_REGROW_MS clock in world.berries.
    this.berryCatalog = new Map();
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
    this.occluders.push({ id: typeof raw.id === 'string' ? raw.id.slice(0, 64) : 'occluder-' + this.occluders.length, a: [Number(a[0]), Number(a[1])], b: [Number(b[0]), Number(b[1])], minY, maxY });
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
    for (const [item, total] of Object.entries(RESOURCE_TYPES[type].rewards)) remainingRewards[item] = Math.floor(total * health / RESOURCE_NODE_HITS);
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

  _localRectBlock(eye, target, x, z, yaw, halfX, halfZ, base, top) {
    const cs = Math.cos(yaw || 0), sn = Math.sin(yaw || 0);
    const toLocal = (px, pz) => { const dx = px - x, dz = pz - z; return [dx * cs - dz * sn, dx * sn + dz * cs]; };
    const o = toLocal(eye.x, eye.z), d = [(target.x - eye.x) * cs - (target.z - eye.z) * sn, (target.x - eye.x) * sn + (target.z - eye.z) * cs];
    const hit = this._slab(o, d, [-halfX, -halfZ], [halfX, halfZ]);
    if (!hit) return false;
    const t = hit[0] > 0.0005 ? hit[0] : (hit[1] > 0.0005 ? 0.0005 : null);
    if (t === null || t >= 0.9995) return false;
    const y = eye.y + (target.y - eye.y) * t;
    return y >= base - 0.02 && y <= top + 0.02;
  }

  _segmentOccluder(eye, target, o) {
    const rx = target.x - eye.x, rz = target.z - eye.z, ex = o.b[0] - o.a[0], ez = o.b[1] - o.a[1];
    const den = rx * ez - rz * ex;
    if (Math.abs(den) < 1e-12) return false;
    const qx = o.a[0] - eye.x, qz = o.a[1] - eye.z;
    const t = (qx * ez - qz * ex) / den, u = (qx * rz - qz * rx) / den;
    if (!(t > 0.0005 && t < 0.9995 && u >= 0 && u <= 1)) return false;
    const y = eye.y + (target.y - eye.y) * t;
    return y >= o.minY - 0.02 && y <= o.maxY + 0.02;
  }

  _lineBlock(actor, target, ignoreOccluder = null) {
    const eye = { x: actor.x, y: actor.y + ARROW_EYE_HEIGHT, z: actor.z };
    const horizontal = Math.hypot(target.x - eye.x, target.z - eye.z);
    if (horizontal > 0.05 && horizontal <= MAX_RANGE) {
      const n = Math.max(6, Math.min(180, Math.ceil(horizontal / 0.65)));
      for (let i = 1; i < n; i++) {
        const t = i / n, x = eye.x + (target.x - eye.x) * t, z = eye.z + (target.z - eye.z) * t;
        const y = eye.y + (target.y - eye.y) * t;
        if (Number(this.heightAt(x, z)) > y + 0.08) return 'terrain';
      }
    }
    for (const o of this.occluders) if (this._segmentOccluder(eye, target, o)) return 'occluder:' + o.id;
    if (this.useWorldOccluders) {
      for (const rec of this.room.world.builds.values()) {
        const d = rec && rec.d;
        // Free-standing wall pieces are opaque. Doorways have their own
        // deployable leaf below; windows are treated as opaque wall panes.
        if (!d || (rec.type !== 'wall' && rec.type !== 'wall_window')) continue;
        if (this._localRectBlock(eye, target, finite(d.mid ? d.mid[0] : d.cx) ? Number(d.mid ? d.mid[0] : d.cx) : Number(d.x),
          finite(d.mid ? d.mid[1] : d.cz) ? Number(d.mid ? d.mid[1] : d.cz) : Number(d.z), Number(d.yaw) || 0,
          finite(d.halfWidth) ? Number(d.halfWidth) : 1.5, 0.125, finite(d.base) ? Number(d.base) : Number(d.minY) || 0, finite(d.top) ? Number(d.top) : Number(d.maxY) || (Number(d.base || 0) + 3))) return 'wall:' + rec.uid;
      }
      for (const rec of this.room.world.deployables.values()) {
        if (!rec || !isDoorType(rec.type) || !rec.data || rec.data.open) continue;
        const d = rec.data;
        if (ignoreOccluder !== 'door:' + rec.uid && this._localRectBlock(eye, target, Number(d.x), Number(d.z), Number(d.yaw) || 0, finite(d.halfWidth) ? Number(d.halfWidth) : 0.62, 0.12, Number(d.base) || 0, (Number(d.base) || 0) + 2.25)) return 'door:' + rec.uid;
      }
    }
    return null;
  }

  observe(actorId, target, range, options = {}) {
    const actor = this.room.world.players.get(String(actorId));
    if (!actor) return { visible: false, reason: 'unknown_actor', distance: Infinity };
    const dist = distance(actor, target);
    if (dist > range + 1e-9) return { visible: false, reason: 'out_of_range', distance: dist };
    if (dist < 0.05) return { visible: true, distance: dist, occludedBy: null };
    const blocked = this._lineBlock(actor, target, options.ignoreOccluder || null);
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
      contents, items: clone(contents), usedSlots: contents.length, capacity: slots.length,
      revision: finite(rec.updatedAt) ? Number(rec.updatedAt) : null };
  }
  _station(rec, actorId, now, dist) {
    const d = rec.data;
    return { key: 'station:' + rec.uid, kind: 'station', uid: rec.uid, type: rec.type, owner: rec.owner, x: Number(d.x), y: Number(d.base), z: Number(d.z),
      state: rec.type === 'furnace' ? furnace.cloneFurnaceState(rec.state) : clone(rec.state || null) };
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

  _finish(data, visible, now, dist, occludedBy) {
    const observedAt = visible ? now : data.observedAt;
    return { ...clone(data), distance: round3(dist), visible, stale: !visible, freshness: visible ? 'live' : 'stale', observedAt, ageMs: Math.max(0, now - observedAt), occludedBy: visible ? null : occludedBy };
  }

  // Refresh perception for one actor and return a detached snapshot. Stale
  // recall is opt-in; callers must explicitly ask for non-live knowledge.
  snapshot(actorId, options = {}) {
    const key = String(actorId), actor = this.room.world.players.get(key);
    if (!actor) return null;
    const now = Number(this.clock());
    const radius = options.radius === undefined ? this.perceptionRange : clampNum(options.radius, 0, MAX_RANGE, this.perceptionRange);
    const includeStale = options.includeStale === true;
    const fresh = { resources: [], trees: [], hemp: [], berries: [], containers: [], stations: [], doors: [], players: [] };
    let mem = this.memory.get(key);
    if (!mem) { mem = new Map(); this.memory.set(key, mem); }
    const tryFresh = (category, data, targetPoint, ignoreOccluder = null) => {
      data.observedAt = now;
      const seen = this.observe(key, targetPoint, radius, { ignoreOccluder });
      if (!seen.visible) return false;
      const rec = this._finish(data, true, now, seen.distance, null);
      fresh[category].push(rec);
      mem.set(data.key, { category, observedAt: now, data: clone(rec) });
      return true;
    };
    for (const info of this.resourceCatalog.values()) {
      if (Math.abs(info.x - actor.x) > radius || Math.abs(info.z - actor.z) > radius) continue;
      const data = this.resourceState(info.id);
      if (!data) continue; // catalog identity without an authoritative world record is not a target
      const types = options.resourceTypes || options.types;
      if (types && !(Array.isArray(types) ? types : [types]).includes(data.type)) continue;
      if (!options.includeDepleted && !data.alive) continue;
      tryFresh('resources', data, { x: data.x, y: data.y + 0.45, z: data.z });
    }
    for (const info of this.treeCatalog.values()) {
      if (Math.abs(info.x - actor.x) > radius || Math.abs(info.z - actor.z) > radius) continue;
      const data = this.treeState(info.index);
      if (!data) continue;
      if (!options.includeFelled && !data.alive) continue;
      tryFresh('trees', data, { x: data.x, y: data.y + 1, z: data.z });
    }
    for (const info of this.hempCatalog.values()) {
      if (Math.abs(info.x - actor.x) > radius || Math.abs(info.z - actor.z) > radius) continue;
      if (options.includeHemp === false) continue;
      const data = this.hempState(info.id);
      if (!data) continue;
      if (!options.includePickedHemp && !data.alive) continue;
      tryFresh('hemp', data, { x: data.x, y: data.y + 0.6, z: data.z });
    }
    for (const info of this.berryCatalog.values()) {
      if (Math.abs(info.x - actor.x) > radius || Math.abs(info.z - actor.z) > radius) continue;
      if (options.includeBerries === false) continue;
      const data = this.berryState(info.id);
      if (!data) continue;
      if (!options.includeEmptyBerries && !(data.ripe > 0)) continue;
      tryFresh('berries', data, { x: data.x, y: data.y + 0.5, z: data.z });
    }
    for (const rec of this.room.world.deployables.values()) {
      const d = rec && rec.data;
      if (!d || !finite(d.x) || !finite(d.z)) continue;
      if (rec.type === 'chest' || rec.type === 'small_chest') {
        if (options.includeContainers === false) continue;
        tryFresh('containers', this._container(rec, key, now), { x: Number(d.x), y: Number(d.base) + 0.55, z: Number(d.z) });
      } else if (rec.type === 'furnace') {
        if (options.includeStations === false) continue;
        tryFresh('stations', this._station(rec, key, now), { x: Number(d.x), y: Number(d.base) + 0.7, z: Number(d.z) });
      } else if (isDoorType(rec.type)) {
        if (options.includeDoors === false) continue;
        tryFresh('doors', this._door(rec, key, now), { x: Number(d.x), y: Number(d.base) + 1, z: Number(d.z) }, 'door:' + rec.uid);
      }
    }
    if (options.includeSelf === true || options.includePlayers !== false) {
      for (const p of this.room.world.players.values()) {
        if (!options.includeSelf && p.id === actor.id) continue;
        const data = this._player(p, actor, now);
        if (options.playersOnly && !options.playersOnly.includes(p.id)) continue;
        tryFresh('players', data, { x: Number(p.x), y: Number(p.y) + 1.1, z: Number(p.z) });
      }
    }
    // Add only remembered facts that were not freshly perceived this refresh.
    const freshKeys = new Set();
    for (const category of CATEGORIES) {
      fresh[category].sort((a, b) => a.distance - b.distance || String(a.key).localeCompare(String(b.key)));
      for (const e of fresh[category]) freshKeys.add(e.key);
    }
    for (const [mkey, rec] of [...mem.entries()]) {
      const age = now - rec.observedAt;
      if (age > this.memoryMs) { mem.delete(mkey); continue; }
      if (!includeStale || freshKeys.has(mkey)) continue;
      const last = rec.data;
      fresh[rec.category].push(this._finish(last, false, now, last.distance, last.occludedBy || 'not_visible'));
    }
    if (includeStale) for (const category of CATEGORIES) fresh[category].sort((a, b) => Number(b.visible) - Number(a.visible) || a.distance - b.distance || String(a.key).localeCompare(String(b.key)));
    this.revision++;
    this.lastSnapshotAt = now;
    const players = fresh.players;
    return { ok: true, actorId: key, at: now, timestamp: new Date(now).toISOString(), radius, memoryMs: this.memoryMs, revision: this.revision,
      resources: fresh.resources, trees: fresh.trees, hemp: fresh.hemp, berries: fresh.berries, containers: fresh.containers, stations: fresh.stations, doors: fresh.doors, players,
      enemies: players.filter((p) => p.visible && p.alive && p.relation === 'enemy'), allies: players.filter((p) => p.visible && p.alive && p.relation === 'ally'),
      counts: Object.fromEntries(CATEGORIES.map((c) => [c, fresh[c].filter((e) => e.visible).length])), staleCount: CATEGORIES.reduce((n, c) => n + fresh[c].filter((e) => e.stale).length, 0) };
  }

  // Category conveniences refresh the same perception memory and return copies.
  _category(actorId, category, options) {
    const snap = this.snapshot(actorId, options || {});
    return snap ? snap[category].map((e) => clone(e)) : null;
  }
  nearbyResources(actorId, options = {}) { return this._category(actorId, 'resources', options); }
  nearbyTrees(actorId, options = {}) { return this._category(actorId, 'trees', options); }
  containers(actorId, options = {}) { return this._category(actorId, 'containers', options); }
  stations(actorId, options = {}) { return this._category(actorId, 'stations', options); }
  doors(actorId, options = {}) { return this._category(actorId, 'doors', options); }
  nearbyPlayers(actorId, options = {}) { return this._category(actorId, 'players', options); }
  enemies(actorId, options = {}) { return this._category(actorId, 'enemies', options); }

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
      out.push({ ...clone(last), visible: false, stale: true, freshness: 'remembered', occludedBy: 'not_refreshed', ageMs: Math.max(0, age) });
    }
    return clone(out.sort((a, b) => a.observedAt - b.observedAt || String(a.key).localeCompare(String(b.key))));
  }
}

module.exports = { WorldView, CATEGORIES, relationOf };
