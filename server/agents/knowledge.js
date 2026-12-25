'use strict';
// Slice C: limited knowledge for bots.
//
// A bot only learns from what it actually perceived through WorldView (LOS +
// range) or from a trusted callout from another bot on its own team.  Nothing
// here enumerates room.world or a scenery catalog: unseen world state is not
// knowledge.  Records carry their own observedAt timestamp and are expired or
// invalidated; target claims and failed trips live beside them so two bots do
// not chase the same tree and a failed trip is not retried in a tight loop.
const rules = require('../../shared/game-rules');
const { RESOURCE_TYPES } = rules;

const RECORD_TTL_MS = 15 * 60 * 1000;
const TARGET_MAX_AGE_MS = 180000;
const FAIL_COOLDOWN_MS = 30000;
const CLAIM_TTL_MS = 60000;
const KINDS = new Set(['resource', 'tree', 'hemp', 'berry', 'structure']);
const RECORD_FIELDS = ['key', 'kind', 'id', 'index', 'type', 'uid', 'structureType', 'x', 'y', 'z', 'health', 'hitsTaken', 'alive', 'ripe', 'state', 'species', 'observedAt', 'reportedBy', 'source'];

function finite(n) { return Number.isFinite(Number(n)); }
function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
function hashText(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}
function teamOf(rec) {
  const t = rec && rec.player && rec.player.teamId;
  return t && t !== 'neutral' ? String(t) : null;
}

function matchesItem(rec, item) {
  if (!rec || !item) return false;
  if (item === 'wood') return rec.kind === 'tree';
  if (item === 'cloth') return rec.kind === 'hemp';
  if (item === 'berries') return rec.kind === 'berry';
  if (rec.kind === 'resource') {
    const def = RESOURCE_TYPES[rec.type];
    return !!(def && def.rewards && def.rewards[item] > 0);
  }
  return false;
}

class KnowledgeRuntime {
  constructor(runtime) {
    this.runtime = runtime;
    this.room = runtime.room;
    this.clock = () => Date.now();
    this.perBot = new Map();   // botId -> Map<key, record>
    this.perGroup = new Map(); // teamId -> Map<key, record>
    this.claims = new Map();   // key -> { botId, until, at }
    this.failures = new Map(); // botId -> Map<key, { count, until, reason, at }>
    this.stats = { observations: 0, callouts: 0, claims: 0, claimDenied: 0, depleted: 0, gone: 0, failures: 0, expired: 0 };
  }

  reset() {
    this.perBot.clear(); this.perGroup.clear(); this.claims.clear(); this.failures.clear();
    this._lastPruneAt = null;
    this.stats = { observations: 0, callouts: 0, claims: 0, claimDenied: 0, depleted: 0, gone: 0, failures: 0, expired: 0 };
  }

  _botStore(botId) {
    const id = String(botId);
    let m = this.perBot.get(id);
    if (!m) { m = new Map(); this.perBot.set(id, m); }
    return m;
  }
  _groupStore(teamId) {
    const id = String(teamId);
    let m = this.perGroup.get(id);
    if (!m) { m = new Map(); this.perGroup.set(id, m); }
    return m;
  }
  _failureStore(botId) {
    const id = String(botId);
    let m = this.failures.get(id);
    if (!m) { m = new Map(); this.failures.set(id, m); }
    return m;
  }

  // ---- perception -> records -------------------------------------------------
  observe(botId, options = {}) {
    const id = String(botId), bot = this.runtime.get(id);
    if (!bot || !this.room.worldView || bot.player.alive === false || !(bot.player.health > 0)) return null;
    // Knowledge only reads scenery/structure facts; skip the players scan (and
    // its LOS) that nothing below consumes. WorldView.snapshot remains the
    // full perception-memory refresh for direct callers.
    const snap = this.room.worldView.snapshot(id, { radius: options.radius, includePlayers: false });
    if (!snap) return null;
    const now = Number(this.clock()), store = this._botStore(id);
    const team = teamOf(bot), group = team ? this._groupStore(team) : null;
    const failStore = this._failureStore(id);
    const counts = { resource: 0, tree: 0, hemp: 0, berry: 0, structure: 0 };
    const put = (rec) => {
      rec.observedAt = now; rec.source = 'perception';
      this._put(store, rec, now);
      if (group) { this._put(group, { ...rec, source: 'callout', reportedBy: id }, now); this.stats.callouts++; }
      counts[rec.kind]++;
      failStore.delete(rec.key);
    };
    for (const e of snap.resources || []) if (e.visible === true) put({ key: e.key, kind: 'resource', id: e.id, type: e.type, x: Number(e.x), y: Number(e.y), z: Number(e.z), health: Number(e.health), hitsTaken: Number(e.hitsTaken) || 0, alive: !!e.alive });
    for (const e of snap.trees || []) if (e.visible === true) put({ key: e.key, kind: 'tree', index: e.index, id: e.id, x: Number(e.x), y: Number(e.y), z: Number(e.z), health: Number(e.health), state: e.state, species: e.species, alive: !!e.alive });
    for (const e of snap.hemp || []) if (e.visible === true) put({ key: e.key, kind: 'hemp', id: e.id, x: Number(e.x), y: Number(e.y), z: Number(e.z), alive: !!e.alive });
    for (const e of snap.berries || []) if (e.visible === true) put({ key: e.key, kind: 'berry', id: e.id, x: Number(e.x), y: Number(e.y), z: Number(e.z), ripe: Number(e.ripe) || 0, alive: true });
    for (const list of [snap.containers || [], snap.stations || [], snap.doors || []]) {
      for (const e of list) if (e.visible === true && e.uid) put({ key: 'structure:' + e.uid, kind: 'structure', uid: e.uid, structureType: e.kind, type: e.type, x: Number(e.x), y: Number(e.y), z: Number(e.z), observedAt: now });
    }
    this.stats.observations++;
    this._pruneExpired(now);
    return { at: now, counts };
  }

  _put(store, rec, now) {
    const existing = store.get(rec.key);
    if (existing && Number(existing.observedAt) > now) return;
    // Callers hand us owned flat records (perception builds each one fresh and
    // the group copy is a fresh spread), so the store can own the object
    // directly: no JSON round-trip or extra copy per visible entity.
    store.set(rec.key, rec);
  }

  _pruneExpired(now) {
    // Pruning every per-bot/group store on every observation is O(bots x
    // records) for a 15-minute TTL; once per simulated second is plenty and
    // recall/claim/failure checks already enforce their own windows exactly.
    if (this._lastPruneAt !== null && now >= this._lastPruneAt && now - this._lastPruneAt < 1000) return;
    this._lastPruneAt = now;
    for (const store of this.perBot.values()) for (const [k, r] of store) if (now - Number(r.observedAt) > RECORD_TTL_MS) { store.delete(k); this.stats.expired++; }
    for (const store of this.perGroup.values()) for (const [k, r] of store) if (now - Number(r.observedAt) > RECORD_TTL_MS) store.delete(k);
    for (const [k, c] of this.claims) if (!(c.until > now)) this.claims.delete(k);
    for (const [bid, m] of this.failures) for (const [k, f] of m) if (!(f.until > now)) m.delete(k);
  }

  // ---- recall / candidate selection -----------------------------------------
  // Shared recall filter used by recall() and candidates(): returns raw
  // references + ages, no copies. Callers decide how to detach the output.
  _recallEntries(id, bot, now, options) {
    const maxAge = finite(options.maxAgeMs) ? Number(options.maxAgeMs) : TARGET_MAX_AGE_MS;
    const team = bot ? teamOf(bot) : null;
    const merged = new Map();
    const take = (store) => { if (!store) return; for (const [k, r] of store) { const p = merged.get(k); if (!p || Number(r.observedAt) > Number(p.observedAt)) merged.set(k, r); } };
    take(this.perBot.get(id));
    if (team && options.includeGroup !== false) take(this.perGroup.get(team));
    const out = [], failures = this.failures.get(id);
    for (const r of merged.values()) {
      const age = now - Number(r.observedAt);
      if (!(age <= maxAge)) continue;
      if (options.kind && r.kind !== options.kind) continue;
      if (options.item && !matchesItem(r, options.item)) continue;
      if (r.alive === false) continue;
      if (r.kind === 'resource' && !(r.health > 0)) continue;
      if (r.kind === 'tree' && (r.state && r.state !== 'alive' || r.health !== undefined && !(r.health > 0))) continue;
      if (r.kind === 'berry' && !(r.ripe > 0)) continue;
      const claim = this.claims.get(r.key);
      if (claim && claim.until > now && claim.botId !== id) continue;
      const fail = failures && failures.get(r.key);
      if (fail && fail.until > now) continue;
      out.push({ r, age });
    }
    return out;
  }

  recall(botId, options = {}) {
    const id = String(botId), bot = this.runtime.get(id), now = Number(this.clock());
    const entries = this._recallEntries(id, bot, now, options);
    const freshMs = options.freshMs === undefined ? 30000 : options.freshMs;
    const out = new Array(entries.length);
    for (let i = 0; i < entries.length; i++) { const e = entries[i]; out[i] = { ...e.r, ageMs: e.age, stale: e.age > freshMs }; }
    return out;
  }

  candidates(botId, item, options = {}) {
    const id = String(botId), bot = this.runtime.get(id), now = Number(this.clock());
    const maxAge = finite(options.maxAgeMs) ? Number(options.maxAgeMs) : TARGET_MAX_AGE_MS;
    if (!bot) return [];
    let list = this._recallEntries(id, bot, now, { item, maxAgeMs: maxAge, includeGroup: options.includeGroup });
    if (!list.length) return [];
    const p = bot.player, own = this.perBot.get(id) || new Map(), seed = options.seed === undefined ? this.runtime.knowledgeSeed || 0 : options.seed;
    const valueFn = typeof options.value === 'function' ? options.value : () => 1;
    const costFn = typeof options.cost === 'function' ? options.cost : null;
    // Path cost is the expensive part: only route-score the nearest handful
    // (straight-line pre-sort); utility then ranks those using real route cost.
    if (costFn) {
      const p0 = bot.player;
      for (let i = 0; i < list.length; i++) { const r = list[i].r; list[i].straight = Math.hypot(r.x - p0.x, r.z - p0.z); }
      list.sort((a, b) => a.straight - b.straight);
      list = list.slice(0, Math.max(1, Math.min(64, Math.floor(Number(options.limit) || 12))));
    }
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const entry = list[i], r = entry.r, ageMs = entry.age;
      const straight = entry.straight !== undefined ? entry.straight : Math.hypot(r.x - p.x, r.z - p.z);
      const cost = costFn ? Number(costFn(r)) : straight;
      if (!Number.isFinite(cost)) continue;
      const freshness = Math.max(0, 1 - ageMs / Math.max(1, maxAge));
      const familiar = own.has(r.key) ? 1 : 0;
      const jitter = hashText(id + '|' + r.key + '|' + seed);
      const quantity = r.kind === 'resource' ? Math.max(1, Number(r.health) || 1) : r.kind === 'tree' ? Math.max(1, Number(r.health) || 1) : r.kind === 'berry' ? Math.max(1, Number(r.ripe) || 1) : 4;
      const utility = Number(valueFn(r)) * quantity * (0.75 + 0.5 * freshness + 0.2 * familiar) * (0.9 + 0.2 * jitter) / (8 + cost);
      out.push({ ...r, ageMs, stale: ageMs > 30000, distance: straight, pathCost: cost, utility: Math.round(utility * 1000) / 1000 });
    }
    out.sort((a, b) => b.utility - a.utility || a.pathCost - b.pathCost || String(a.key).localeCompare(String(b.key)));
    return out;
  }

  // ---- claims and failure memory --------------------------------------------
  claim(botId, key, ttlMs = CLAIM_TTL_MS) {
    const id = String(botId), k = String(key), now = Number(this.clock());
    const c = this.claims.get(k);
    if (c && c.until > now && c.botId !== id) { this.stats.claimDenied++; return { ok: false, reason: 'claimed', by: c.botId }; }
    this.claims.set(k, { botId: id, until: now + Math.max(1000, Number(ttlMs) || CLAIM_TTL_MS), at: now });
    this.stats.claims++;
    return { ok: true };
  }
  renewClaim(botId, key, ttlMs = CLAIM_TTL_MS) {
    const c = this.claims.get(String(key));
    if (!c || c.botId !== String(botId)) return false;
    c.until = Number(this.clock()) + Math.max(1000, Number(ttlMs) || CLAIM_TTL_MS);
    return true;
  }
  release(botId, key) {
    const k = String(key), c = this.claims.get(k);
    if (c && c.botId === String(botId)) { this.claims.delete(k); return true; }
    return false;
  }
  releaseAll(botId) {
    let n = 0;
    for (const [k, c] of [...this.claims]) if (c.botId === String(botId)) { this.claims.delete(k); n++; }
    return n;
  }
  claimOf(key) { const c = this.claims.get(String(key)); if (!c) return null; return clone(c); }

  markDepleted(botId, key) {
    const now = Number(this.clock()), k = String(key), id = String(botId);
    for (const store of [this.perBot.get(id), ...this._groupStoresFor(id)]) {
      const r = store && store.get(k);
      if (r) { r.alive = false; r.health = 0; r.state = 'gone'; r.ripe = 0; r.observedAt = now; }
    }
    this.release(id, k);
    this.stats.depleted++;
  }
  markGone(botId, key, reason = 'target_gone') {
    const now = Number(this.clock()), k = String(key), id = String(botId);
    for (const store of [this.perBot.get(id), ...this._groupStoresFor(id)]) {
      const r = store && store.get(k);
      if (r) { r.alive = false; r.health = 0; r.ripe = 0; r.observedAt = now; }
    }
    this.release(id, k);
    this.fail(id, k, reason, FAIL_COOLDOWN_MS);
    this.stats.gone++;
  }
  markObserved(botId, key, patch = {}) {
    const now = Number(this.clock()), k = String(key), id = String(botId);
    for (const store of [this.perBot.get(id), ...this._groupStoresFor(id)]) {
      const r = store && store.get(k);
      if (r) Object.assign(r, patch, { observedAt: now });
    }
  }
  _groupStoresFor(botId) {
    const bot = this.runtime.get(String(botId)); const team = bot ? teamOf(bot) : null;
    return team && this.perGroup.has(team) ? [this.perGroup.get(team)] : [];
  }
  fail(botId, key, reason = 'failed', cooldownMs = FAIL_COOLDOWN_MS) {
    const id = String(botId), k = String(key), now = Number(this.clock());
    const m = this._failureStore(id), prev = m.get(k);
    const rec = { key: k, reason: String(reason || 'failed').slice(0, 80), at: now, until: now + Math.max(0, Number(cooldownMs) || FAIL_COOLDOWN_MS), count: (prev ? prev.count : 0) + 1 };
    m.set(k, rec); this.stats.failures++;
    return rec;
  }
  failuresOf(botId) { return [...(this.failures.get(String(botId)) || new Map()).values()].map(clone); }

  // ---- inspection -----------------------------------------------------------
  snapshot(botId) {
    const id = String(botId), bot = this.runtime.get(id), now = Number(this.clock());
    const own = this.perBot.get(id) || new Map(), team = bot ? teamOf(bot) : null, grp = team ? this.perGroup.get(team) : null;
    const counts = { self: {}, group: {} };
    for (const r of own.values()) counts.self[r.kind] = (counts.self[r.kind] || 0) + 1;
    if (grp) for (const r of grp.values()) counts.group[r.kind] = (counts.group[r.kind] || 0) + 1;
    const claims = [...this.claims.entries()].filter(([, c]) => c.botId === id && c.until > now).map(([key, c]) => ({ key, until: c.until }));
    const fresh = this.recall(id, { maxAgeMs: TARGET_MAX_AGE_MS }).sort((a, b) => b.observedAt - a.observedAt).slice(0, 12)
      .map((r) => ({ key: r.key, kind: r.kind, x: r.x, z: r.z, ageMs: r.ageMs, stale: r.stale, alive: r.alive !== false }));
    return clone({
      botId: id, at: now, teamId: team, hunger: bot ? Math.round(bot.player.hunger * 10) / 10 : null, water: bot ? Math.round(bot.player.water * 10) / 10 : null,
      berries: bot ? bot.inventory.filter((s) => s && s.id === 'berries').reduce((n, s) => n + s.count, 0) : 0,
      counts, claims, failures: this.failuresOf(id), fresh, stats: { ...this.stats },
    });
  }

  // ---- durability -----------------------------------------------------------
  _exportStore(store) { return [...store.values()].map(clone); }
  exportState() {
    const bots = []; for (const [id, m] of this.perBot) bots.push([id, this._exportStore(m)]);
    const groups = []; for (const [id, m] of this.perGroup) groups.push([id, this._exportStore(m)]);
    const failures = []; for (const [id, m] of this.failures) failures.push([id, [...m.values()].map(clone)]);
    return { version: 1, bots, groups, failures };
  }
  _cleanRecord(raw) {
    if (!raw || typeof raw !== 'object' || KINDS.has(raw.kind) === false) return null;
    const key = typeof raw.key === 'string' ? raw.key.slice(0, 96) : ''; if (!key) return null;
    if (!finite(raw.x) || !finite(raw.z) || !finite(raw.observedAt)) return null;
    const out = {};
    for (const f of RECORD_FIELDS) if (raw[f] !== undefined) out[f] = (typeof raw[f] === 'number' ? Number(raw[f]) : (typeof raw[f] === 'boolean' ? raw[f] : (typeof raw[f] === 'string' ? raw[f].slice(0, 96) : raw[f])));
    if (!finite(out.y)) out.y = 0;
    return out;
  }
  restoreState(raw) {
    this.reset();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
    const now = Number(this.clock());
    for (const pair of Array.isArray(raw.bots) ? raw.bots : []) {
      if (!Array.isArray(pair) || typeof pair[0] !== 'string' || !Array.isArray(pair[1])) continue;
      const m = this._botStore(pair[0]);
      for (const rr of pair[1].slice(0, 4000)) { const r = this._cleanRecord(rr); if (r && now - r.observedAt <= RECORD_TTL_MS) m.set(r.key, r); }
    }
    for (const pair of Array.isArray(raw.groups) ? raw.groups : []) {
      if (!Array.isArray(pair) || typeof pair[0] !== 'string' || !Array.isArray(pair[1])) continue;
      const m = this._groupStore(pair[0]);
      for (const rr of pair[1].slice(0, 8000)) { const r = this._cleanRecord(rr); if (r && now - r.observedAt <= RECORD_TTL_MS) m.set(r.key, r); }
    }
    for (const pair of Array.isArray(raw.failures) ? raw.failures : []) {
      if (!Array.isArray(pair) || typeof pair[0] !== 'string' || !Array.isArray(pair[1])) continue;
      const m = this._failureStore(pair[0]);
      for (const f of pair[1].slice(0, 256)) if (f && typeof f.key === 'string' && finite(f.until) && f.until > now) m.set(f.key, { key: f.key, reason: String(f.reason || 'failed').slice(0, 80), at: Number(f.at) || now, until: Number(f.until), count: Math.max(1, Number(f.count) || 1) });
    }
    // Claims are live commitments only; a restored room re-derives them.
    this.claims.clear();
  }
}

module.exports = { KnowledgeRuntime, RECORD_TTL_MS, TARGET_MAX_AGE_MS, FAIL_COOLDOWN_MS, CLAIM_TTL_MS, matchesItem };
