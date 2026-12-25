'use strict';
// Slice C: limited-knowledge work choice, exploration and survival.
//
// DiscoveryRuntime sits above the shared mover/activity layer. It never moves a
// body or mutates resources directly: it chooses a job by utility, claims a
// target from the bot's own knowledge, and hands a WorkerRunner script or a real
// ActionRuntime action to the existing single-activity path. Low needs
// pre-empt an active worker run at a safe point, the bot eats real carried
// berries through the authoritative eat action (hysteresis), then resumes the
// interrupted run.
const rules = require('../../shared/game-rules');
const terrain = require('../../shared/terrain-height');
const { TARGET_MAX_AGE_MS, RECORD_TTL_MS } = require('./knowledge');

const POLICY = rules.SURVIVAL_POLICY || { lowNeedEnter: 35, lowNeedExit: 60, foodSearchEnter: 55, berryReserve: 2 };
// An exploration trip is a real walk, not a retry timer. Failed searches are
// failed trips too: back off before asking for another one so a rejected goal
// can never restart/fail on every server tick (and spam worker:task updates).
const EXPLORE_RETRY_MS = 2000;
const EXPLORE_RECALL_LIMIT = 4;
const EXPLORE_RECALL_STANDOFF = 1.8;
function finite(n) { return Number.isFinite(Number(n)); }
function hashText(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; }
// Deterministic per-bot phase offset (0..900 ms in 50 ms steps) for the 1 Hz
// perception refresh. FNV alone barely separates ids that differ in one digit,
// so finish with an integer avalanche mix before folding into the phase.
function observePhase(id) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13; h = Math.imul(h, 3266489909); h ^= h >>> 16;
  return Math.round(((h >>> 0) / 4294967296) * 900 / 50) * 50;
}
function count(rec, id) { return rec.inventory.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0); }
function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

class DiscoveryRuntime {
  constructor(runtime) {
    this.runtime = runtime;
    this.room = runtime.room;
    this.clock = () => Date.now();
    this.autonomous = new Set();   // explicit self-directed bots (/explore)
    this.searches = new Map();     // botId -> { runId, goal, reason, item, startedAt, seq }
    this.jobs = new Map();         // botId -> { runId, key, item } self-directed gather
    this.survival = new Map();     // botId -> { phase:'eat', actionId, resumeRunId, startedAt, eaten }
    this.lastObserve = new Map();
    this.nextExploreAt = new Map(); // botId -> earliest ms for another search start
    this._costCache = null;         // per-tick route-cost memo (exact position+goal)
    this.nextSeq = 1;
    this.stats = { observes: 0, explores: 0, exploreFailures: 0, gatherJobs: 0, gatherJobsDone: 0, gatherJobsFailed: 0, haulJobs: 0, haulJobsDone: 0, haulJobsFailed: 0, preempts: 0, berriesEaten: 0, resumed: 0, decisions: 0 };
  }
  reset() {
    this.autonomous.clear(); this.searches.clear(); this.jobs.clear(); this.survival.clear(); this.lastObserve.clear(); this.nextExploreAt.clear();
    this._costCache = null;
    this.nextSeq = 1;
    this.stats = { observes: 0, explores: 0, exploreFailures: 0, gatherJobs: 0, gatherJobsDone: 0, gatherJobsFailed: 0, haulJobs: 0, haulJobsDone: 0, haulJobsFailed: 0, preempts: 0, berriesEaten: 0, resumed: 0, decisions: 0 };
  }
  setAutonomous(botId, on) {
    const id = String(botId);
    if (on) this.autonomous.add(id); else this.autonomous.delete(id);
    return this.autonomous.has(id);
  }
  isAutonomous(botId) { return this.autonomous.has(String(botId)); }
  // /groupbuild takes over discovery-owned work. Cancel the bot's self-directed
  // search/gather run (its current resources stay in inventory; it never marks a
  // target gone), drop its autonomous flag and let construction dispatch it.
  // Other worker runs (e.g. /work, tactics) are never touched here.
  yieldToCrew(botIds, reason = 'crew') {
    const out = [];
    for (const raw of Array.isArray(botIds) ? botIds : []) {
      const id = String(raw);
      this.autonomous.delete(id);
      let cancelled = false;
      for (const map of [this.searches, this.jobs]) {
        const owned = map.get(id);
        if (!owned) continue;
        map.delete(id);
        const task = this.room.botTask(id);
        if (task && task.id === owned.runId && (task.status === 'running' || task.status === 'interrupted')) {
          this.room.botCancelTask(id, reason); cancelled = true;
        }
        if (map === this.jobs && this.runtime.knowledge && owned.key) this.runtime.knowledge.release(id, owned.key);
      }
      out.push({ botId: id, cancelled });
    }
    return out;
  }
  hasSelfDirectedWork(botId) {
    const id = String(botId);
    if (this.searches.has(id) || this.jobs.has(id) || this.survival.has(id)) return true;
    const task = this.room.botTask(id);
    return !!(task && (task.status === 'running' || task.status === 'interrupted') && /^(explore |discover |haul to chest)/.test(task.name || ''));
  }

  // Distance used by utility = the terrain navigator's route cost when it can
  // answer; otherwise a conservative straight-line estimate. It is only a
  // score - the shared mover still derives and follows the real route.
  navCost(rec, x, z) {
    const p = rec.player, straight = Math.hypot(x - p.x, z - p.z);
    // Utility scoring can ask for the same (bot pose, goal) more than once in a
    // single decision pass; memoise exact keys for the duration of one tick
    // only, so stale routes can never leak across ticks.
    const cache = this._costCache;
    const cacheKey = cache ? (rec.id + '|' + p.x + '|' + p.y + '|' + p.z + '|' + x + '|' + z) : null;
    if (cache && cache.has(cacheKey)) return cache.get(cacheKey);
    let value = straight * 1.25;
    try {
      const nav = this.runtime.terrainWalker && this.runtime.terrainWalker.navigatorFor && this.runtime.terrainWalker.navigatorFor();
      if (nav && typeof nav.findPath === 'function') {
        const res = nav.findPath([p.x, p.y, p.z], [x, p.y, z], { maxExpanded: 6000 });
        if (res && res.ok) value = Number(res.cost) || straight;
        else if (res && (res.reason === 'unreachable' || res.reason === 'goal_not_walkable' || res.reason === 'out_of_bounds')) value = Infinity;
      }
    } catch (e) { /* terrain navigator is optional in legacy arena fixtures */ }
    if (cache) cache.set(cacheKey, value);
    return value;
  }

  candidates(rec, item, options = {}) {
    const k = this.runtime.knowledge;
    if (!k) return [];
    return k.candidates(rec.id, item, {
      maxAgeMs: options.maxAgeMs === undefined ? TARGET_MAX_AGE_MS : options.maxAgeMs,
      includeGroup: options.includeGroup,
      value: options.value,
      limit: options.limit || 12,
      seed: options.seed,
      cost: (r) => this.navCost(rec, r.x, r.z),
    });
  }

  pickAndClaim(rec, item, options = {}) {
    const k = this.runtime.knowledge;
    for (const c of this.candidates(rec, item, options).slice(0, 5)) {
      // Caller-side exclusivity: e.g. construction skips a remembered target
      // another crew order already owns under a different order key.
      if (typeof options.skip === 'function' && options.skip(c)) continue;
      const claim = k.claim(rec.id, c.key, options.ttlMs || 90000);
      if (claim.ok) return c;
    }
    return null;
  }

  // ---- perception -----------------------------------------------------------
  _observeDue(rec, now) {
    const last = this.lastObserve.get(rec.id);
    if (last !== undefined && now - last < 1000) return false;
    const res = this.runtime.knowledge.observe(rec.id);
    if (res) {
      // The first observation is immediate (as before); afterwards each bot's
      // 1 Hz refresh is anchored to a deterministic per-bot phase so a whole
      // crew's perception snapshots do not all land in the same tick as a
      // periodic spike. Steady-state cadence stays ~1 s per bot.
      if (last === undefined) this.lastObserve.set(rec.id, now - observePhase(String(rec.id)));
      else this.lastObserve.set(rec.id, now);
      this.stats.observes++;
      return true;
    }
    this.lastObserve.set(rec.id, now);
    return false;
  }

  // Live WorkerRunner run record for read-only status checks. room.botTask()
  // returns a detached JSON clone; the discovery loop only reads status/result
  // for the bot's own run every tick, so use the live record when available
  // (falling back to the public accessor for alternative runner fixtures).
  _taskOf(rec) {
    const w = this.runtime.worker;
    if (w && w.lastByBot && typeof w.lastByBot.get === 'function') return w.lastByBot.get(String(rec.id)) || null;
    return this.room.botTask(rec.id);
  }

  // ---- low-need pre-emption / eating with hysteresis ------------------------
  _pauseWorker(rec) {
    const task = this.room.botTask(rec.id);
    if (!task || task.status !== 'running') return null;
    const res = this.runtime.worker.interrupt(rec.id, 'low_need');
    if (res && res.ok) { this.stats.preempts++; return task.id; }
    return null;
  }
  _resume(rec, runId) {
    if (!runId) return false;
    const task = this.room.botTask(rec.id);
    if (!task || task.id !== runId || task.status !== 'interrupted') return false;
    const res = this.runtime.worker.resume(rec.id);
    if (res && res.ok) { this.stats.resumed++; return true; }
    return false;
  }
  _startEat(rec, state) {
    const res = this.room.botAct(rec.id, 'eat', { itemId: 'berries' });
    if (res && res.ok) { state.actionId = res.id || null; state.startedAt = Number(this.clock()); return true; }
    state.actionId = null; state.failReason = res && res.reason || 'eat_failed';
    return false;
  }
  _finishSurvival(rec, state) {
    this.survival.delete(rec.id);
    this._resume(rec, state.resumeRunId);
  }
  _survivalTick(rec, now) {
    const p = rec.player, id = rec.id, state = this.survival.get(id);
    if (!p.alive || !(p.health > 0)) { if (state) this.survival.delete(id); return; }
    if (state) {
      const act = this.room.botAction(id);
      if (state.actionId && act && act.id === state.actionId && act.status === 'in_progress') return;
      if (state.actionId && act && act.id === state.actionId && act.status === 'done') { state.eaten++; this.stats.berriesEaten++; state.actionId = null; }
      else if (state.actionId) { state.actionId = null; state.lastFailed = true; }
      const need = Math.min(p.hunger, p.water);
      if (need < POLICY.lowNeedExit && count(rec, 'berries') > 0 && state.eaten < 20) {
        if (this._startEat(rec, state)) return;
      }
      this._finishSurvival(rec, state);
      return;
    }
    if (Math.min(p.hunger, p.water) > POLICY.lowNeedEnter) return;
    if (count(rec, 'berries') < 1) return; // no carried food: never abandon work for an unknown meal
    // Only start when no other action is active; interrupting an active timed
    // action is exactly what WorkerRunner.interrupt does cleanly at the next
    // safe point (before impact, refund/reissue semantics preserved).
    if (this.runtime.actions.isBusy(id) && !this.runtime.worker.isActive(id)) return;
    const resumeRunId = this._pauseWorker(rec);
    const next = { phase: 'eat', actionId: null, resumeRunId, startedAt: now, eaten: 0 };
    this.survival.set(id, next);
    if (!this._startEat(rec, next)) this._finishSurvival(rec, next);
  }

  // ---- exploration ----------------------------------------------------------
  // A remembered item's (x,z) is the item's own centre, which sits inside its
  // collider and is refused by the obstacle-aware navigator as goal_blocked.
  // Choose a reachable standing point in the neighbourhood instead: arriving
  // there is what lets perception refresh the record and the next tick decide
  // whether the item is still there. The legacy non-shared arena keeps the raw
  // point (it has no obstacle overlay and no approach planner).
  _exploreStandPoint(rec, x, z, standoff) {
    const acts = this.runtime.activities;
    if (!acts || !acts.enabled) return { ok: true, x, z };
    const pick = acts.chooseApproach(rec, x, z, [x, rec.player.y, z], 10, standoff, undefined, {});
    if (!pick || !pick.ok) return { ok: false, reason: pick && pick.reason || 'no_approach' };
    return { ok: true, x: pick.goal.x, z: pick.goal.z };
  }

  _exploreGoal(rec, item) {
    const k = this.runtime.knowledge, id = rec.id;
    // Prefer a stale remembered location for the needed item: route there and
    // look again (an old sighting is a destination, never a live target).
    if (item) {
      const stale = k.recall(id, { item, maxAgeMs: RECORD_TTL_MS }).filter((r) => r.ageMs > TARGET_MAX_AGE_MS)
        .sort((a, b) => Math.hypot(a.x - rec.player.x, a.z - rec.player.z) - Math.hypot(b.x - rec.player.x, b.z - rec.player.z));
      // Try the nearest few. A point that cannot be approached is remembered
      // against that sighting so the next tick does not plan it all over again.
      for (const old of stale.slice(0, EXPLORE_RECALL_LIMIT)) {
        const reach = this._exploreStandPoint(rec, old.x, old.z, EXPLORE_RECALL_STANDOFF);
        if (reach.ok) return { x: reach.x, z: reach.z, cell: 'recall:' + old.key, remembered: true, failKey: old.key, lookAt: [old.x, old.z] };
        k.fail(id, old.key, reach.reason || 'no_approach', 30000);
      }
    }
    const seq = this.nextSeq++;
    const p = rec.player;
    const radii = [14, 22, 32, 40];
    for (let attempt = 0; attempt < 24; attempt++) {
      const h = hashText(id + '|explore|' + seq + '|' + attempt);
      const a = h * Math.PI * 2;
      const r = radii[(seq + attempt) % radii.length];
      const x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r;
      if (!finite(x) || !finite(z)) continue;
      if (Math.abs(x) > 9000 || Math.abs(z) > 9000) continue;
      let hgt = NaN; try { hgt = Number(terrain.sampleTerrain(x, z)); } catch (e) { hgt = NaN; }
      if (!finite(hgt) || hgt <= 0.25) continue; // dry land only; never route into the sea
      // The pseudo-random point is only a wish. Let the shared navigator find
      // a free, reachable standing point near it, instead of handing the walker
      // a point inside a tree/node collider only to fail with goal_blocked.
      const reach = this._exploreStandPoint(rec, x, z, 0.6);
      if (!reach.ok) continue;
      const cell = 'ring:' + Math.round(x) + ',' + Math.round(z);
      return { x: reach.x, z: reach.z, cell, failKey: 'explore:' + cell };
    }
    return null;
  }
  _startExplore(rec, now, reason, item) {
    if (this.searches.has(rec.id)) return false;
    if (now < (this.nextExploreAt.get(rec.id) || 0)) return false;
    if (this.runtime.actions.isBusy(rec.id) || this.runtime.worker.isActive(rec.id)) return false;
    const goal = this._exploreGoal(rec, item);
    if (!goal) { this.nextExploreAt.set(rec.id, now + EXPLORE_RETRY_MS); return false; }
    const res = this.room.botRunScript(rec.id, { name: 'explore ' + (item || 'area'), speed: 2.4, steps: [{ type: 'goto', x: goal.x, z: goal.z }] });
    if (!res || !res.ok) {
      this.stats.exploreFailures++;
      this.runtime.knowledge.fail(rec.id, goal.failKey || ('explore:' + goal.cell), res && res.reason || 'explore_failed', 5000);
      this.nextExploreAt.set(rec.id, now + EXPLORE_RETRY_MS);
      return false;
    }
    this.searches.set(rec.id, { runId: res.runId, goal, reason, item: item || null, startedAt: now, seq: this.nextSeq });
    this.stats.explores++;
    this.runtime.record('discovery:explore_started', { botId: rec.id, reason, item: item || null, goal: [goal.x, goal.z] });
    return true;
  }
  _searchTick(rec, now) {
    const s = this.searches.get(rec.id);
    if (!s) return false;
    const task = this._taskOf(rec);
    if (task && task.id === s.runId && task.status === 'running') {
      if (now - s.startedAt > 60000) {
        this.room.botCancelTask(rec.id, 'explore_timeout');
        this.runtime.knowledge.fail(rec.id, s.goal.failKey || ('explore:' + s.goal.cell), 'explore_timeout', 10000);
        this.nextExploreAt.set(rec.id, now + EXPLORE_RETRY_MS);
        this.searches.delete(rec.id);
      }
      return true;
    }
    this.searches.delete(rec.id);
    this.runtime.knowledge.observe(rec.id);
    if (!task || task.id !== s.runId || task.status !== 'done') {
      this.runtime.knowledge.fail(rec.id, s.goal.failKey || ('explore:' + s.goal.cell), task && task.reason || 'explore_failed', 5000);
      this.nextExploreAt.set(rec.id, now + EXPLORE_RETRY_MS);
    }
    return false;
  }

  // ---- self-directed harvest jobs ------------------------------------------
  _toolFor(rec, kind) {
    const inv = (id) => count(rec, id) > 0;
    if (kind === 'tree') return inv('stone_axe') ? 'stone_axe' : inv('axe') ? 'axe' : inv('rock') ? 'rock' : null;
    return inv('stone_pickaxe') ? 'stone_pickaxe' : inv('pickaxe') ? 'pickaxe' : inv('rock') ? 'rock' : null;
  }
  _jobTick(rec, now) {
    const j = this.jobs.get(rec.id);
    if (!j) return false;
    const task = this._taskOf(rec);
    if (task && task.id === j.runId && task.status === 'running') return true;
    this.jobs.delete(rec.id);
    const k = this.runtime.knowledge;
    if (j.kind === 'haul') {
      if (task && task.id === j.runId && task.status === 'done') this.stats.haulJobsDone++;
      else {
        this.stats.haulJobsFailed++;
        if (j.key && task && task.status !== 'cancelled') k.markGone(rec.id, j.key, task.reason || 'haul_failed');
      }
      return false;
    }
    k.release(rec.id, j.key);
    if (task && task.id === j.runId && task.status === 'done') {
      this.stats.gatherJobsDone++;
      const r = task.result && task.result.lastResult || null;
      k.observe(rec.id);
      if (r && (r.fell || r.depleted)) k.markDepleted(rec.id, j.key);
      else if (r && r.picked !== undefined) {
        const st = this.runtime.worldView.berryState(j.id || String(j.key || '').replace(/^berry:/, ''));
        if (st) k.markObserved(rec.id, j.key, { ripe: st.ripe, alive: true }); else k.markDepleted(rec.id, j.key);
      }
    } else {
      this.stats.gatherJobsFailed++;
      k.markGone(rec.id, j.key, task && task.reason || 'job_failed');
    }
    return false;
  }
  _startSelfJob(rec, now) {
    const k = this.runtime.knowledge, id = rec.id, p = rec.player;
    const need = Math.min(p.hunger, p.water);
    const items = need < 70 ? ['berries', 'wood', 'stone', 'cloth'] : ['wood', 'stone', 'cloth', 'berries'];
    const weights = { berries: need < 70 ? 1.8 : 0.7, wood: 1, stone: 1, cloth: 1 };
    let best = null;
    for (const item of items) {
      for (const c of this.candidates(rec, item, { value: () => weights[item], limit: 8 }).slice(0, 3)) if (!best || c.utility > best.utility) { best = { ...c, item }; }
    }
    if (!best) return false;
    const claim = k.claim(id, best.key, 90000);
    if (!claim.ok) return false;
    let steps = null, tool = null;
    if (best.kind === 'tree') {
      tool = this._toolFor(rec, 'tree'); if (!tool) { k.release(id, best.key); return false; }
      steps = [{ type: 'equip', tool }, { type: 'chopTree', treeIndex: best.index, hits: Math.max(1, Math.min(4, Number(best.health) || 1)) }];
    } else if (best.kind === 'resource') {
      tool = this._toolFor(rec, 'node'); if (!tool) { k.release(id, best.key); return false; }
      steps = [{ type: 'equip', tool }, { type: 'gather', resourceId: best.id, hits: Math.max(1, Math.min(3, Number(best.health) || 1)) }];
    } else if (best.kind === 'hemp') {
      steps = [{ type: 'pickHemp', hempId: best.id }];
    } else if (best.kind === 'berry') {
      const want = Math.max(1, Math.min(Number(best.ripe) || 1, Math.ceil((POLICY.lowNeedExit - need) / rules.BERRY_HUNGER_RESTORE) || 1));
      steps = [{ type: 'pickBerry', berryId: best.id, count: want }];
    }
    if (!steps) { k.release(id, best.key); return false; }
    const res = this.room.botRunScript(id, { name: 'discover ' + best.item, speed: 2.4, steps });
    if (!res || !res.ok) { k.release(id, best.key); k.fail(id, best.key, res && res.reason || 'job_start_failed', 10000); return false; }
    this.jobs.set(id, { runId: res.runId, key: best.key, id: best.id, item: best.item, kind: best.kind, utility: best.utility, at: now });
    this.stats.gatherJobs++; this.stats.decisions++;
    this.runtime.record('discovery:job_started', { botId: id, item: best.item, key: best.key, utility: best.utility });
    return true;
  }

  // ---- Slice D owner decision: haul harvested goods to a known chest -------
  // Only autonomous self-directed bots haul; ordinary builders already deposit
  // through their construction ledger. A bot uses only a chest it has actually
  // perceived (knowledge structure record) and keeps its berry reserve.
  _startHaul(rec, now) {
    const k = this.runtime.knowledge, id = rec.id;
    const want = [];
    for (const item of ['wood', 'stone', 'cloth', 'berries']) {
      let n = count(rec, item);
      if (item === 'berries') n -= Math.min(n, rules.SURVIVAL_POLICY.berryReserve);
      if (n > 0) want.push({ itemId: item, count: n });
    }
    if (!want.length) return false;
    const chests = k.recall(id, { kind: 'structure', maxAgeMs: 5 * 60 * 1000 })
      .filter((r) => r.uid && r.structureType === 'container' && (r.type === 'chest' || r.type === 'small_chest'))
      .filter((r) => { const c = this.room.world.deployables.get(r.uid); return c && (c.type === 'chest' || c.type === 'small_chest'); })
      // Route cost is computed once per chest (decorate-sort-undecorate) rather
      // than inside every comparison of the sort.
      .map((r) => ({ r, cost: this.navCost(rec, r.x, r.z) }))
      .sort((a, b) => a.cost - b.cost)
      .map((x) => x.r);
    if (!chests.length) return false;
    const chest = chests[0];
    const steps = want.map((w) => ({ type: 'deposit', containerUid: String(chest.uid), itemId: w.itemId, count: w.count }));
    const res = this.room.botRunScript(id, { name: 'haul to chest', speed: 2.4, steps });
    if (!res || !res.ok) { if (res && res.reason !== 'busy') k.fail(id, chest.key, res && res.reason || 'haul_start_failed', 10000); return false; }
    this.jobs.set(id, { runId: res.runId, kind: 'haul', chestUid: String(chest.uid), key: chest.key, at: now });
    this.stats.haulJobs++;
    this.runtime.record('discovery:haul_started', { botId: id, chestUid: chest.uid, items: want });
    return true;
  }

  _siteSearchGap(rec) {
    const list = this.runtime.constructions ? this.runtime.constructions.list() : [];
    for (const s of list) {
      const crew = Array.isArray(s.crew) && s.crew.length ? s.crew : [s.owner];
      if (!crew.includes(rec.id) || s.status !== 'active' || s.legacy || s.paused) continue;
      const own = s.ledger.gapsByBot && s.ledger.gapsByBot[rec.id];
      const gap = own && own.gap;
      if (typeof gap === 'string' && gap.startsWith('search_for_')) return gap.slice('search_for_'.length) || null;
    }
    return null;
  }

  tick() {
    const now = Number(this.clock()), k = this.runtime.knowledge;
    if (!k) return;
    this._costCache = new Map();
    try {
    for (const rec of this.runtime.bots.values()) {
      const p = rec.player;
      if (this.room.world.players.get(rec.id) !== p) continue;
      if (!p.alive || !(p.health > 0)) { this.survival.delete(rec.id); continue; }
      this._observeDue(rec, now);
      // Slice D: combat owns the bot until the threat clears. Both tool-only
      // defence and TacticalRuntime fighters resume interrupted work themselves.
      if (this.runtime.defense && this.runtime.defense.isEngaged(rec.id)) continue;
      this._survivalTick(rec, now);
      if (this.survival.has(rec.id)) continue;
      if (this._searchTick(rec, now)) continue;
      if (this._jobTick(rec, now)) continue;
      if (p.onGround === false) continue;
      const idle = !this.runtime.actions.isBusy(rec.id) && !this.runtime.worker.isActive(rec.id);
      if (!idle) continue;
      // Construction asked for a raw item it has no known live source for:
      // the next move is a real search activity, not a made-up target.
      const gapItem = this._siteSearchGap(rec);
      if (gapItem) { this._startExplore(rec, now, 'construction', gapItem); continue; }
      if (this.autonomous.has(rec.id)) {
        if (this._startHaul(rec, now)) continue;
        if (this._startSelfJob(rec, now)) continue;
        this._startExplore(rec, now, 'autonomy', null);
      }
    }
    } finally { this._costCache = null; }
  }

  snapshot() {
    const now = Number(this.clock());
    const list = [];
    for (const rec of this.runtime.bots.values()) {
      const s = this.searches.get(rec.id), j = this.jobs.get(rec.id), sv = this.survival.get(rec.id);
      list.push({ botId: rec.id, autonomous: this.autonomous.has(rec.id), hunger: Math.round(rec.player.hunger * 10) / 10, water: Math.round(rec.player.water * 10) / 10,
        search: s ? { reason: s.reason, item: s.item, goal: s.goal, startedAt: s.startedAt } : null,
        job: j ? { item: j.item, key: j.key, utility: j.utility, at: j.at } : null,
        survival: sv ? { phase: sv.phase, eaten: sv.eaten, resumeRunId: sv.resumeRunId || null } : null });
    }
    return clone({ at: now, stats: this.stats, autonomous: [...this.autonomous], bots: list });
  }
  exportState() { return { version: 1, autonomous: [...this.autonomous] }; }
  restoreState(raw) {
    this.reset();
    if (!raw || typeof raw !== 'object') return;
    for (const id of Array.isArray(raw.autonomous) ? raw.autonomous.slice(0, 64) : []) if (typeof id === 'string' && this.runtime.get(id)) this.autonomous.add(id);
  }
}

module.exports = { DiscoveryRuntime, POLICY };
