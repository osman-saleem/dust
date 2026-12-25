'use strict';
// Slice C: limited-knowledge work choice, exploration and boundary eating.
//
// DiscoveryRuntime sits above the shared mover/activity layer. It never moves a
// body or mutates resources directly: it chooses a job by utility, claims a
// target from the bot's own knowledge, and hands a WorkerRunner script or a real
// ActionRuntime action to the existing single-activity path. Low needs never
// pre-empt an active worker/task run: a genuinely idle bot eats real carried
// berries through the authoritative eat action (hysteresis), or forages/works
// as an ordinary low-priority self-directed job that real work can pre-empt.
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
// Boundary eating (owner revamp): low needs never pause/interrupt a worker run
// and server bots take no zero-need health damage. Food is a normal task or an
// idle-boundary action: when genuinely idle the bot eats carried berries through
// the authoritative eat action until the lowNeedExit hysteresis; with none
// carried, auto work forages real berries as a low-priority job. The per-meal
// cap only stops a pathological loop if the eat action never raises a need.
const SURVIVAL_EAT_LIMIT = 40;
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
    this.survival = new Map();     // botId -> boundary meal state { phase:'eat', actionId, startedAt, eaten, auto } (never pre-empts work)
    this.lastObserve = new Map();
    this.nextExploreAt = new Map(); // botId -> earliest ms for another search start
    this._costCache = null;         // per-tick route-cost memo (exact position+goal)
    this.nextSeq = 1;
    this.stats = { observes: 0, explores: 0, exploreFailures: 0, explorePreempted: 0, gatherJobs: 0, gatherJobsDone: 0, gatherJobsFailed: 0, jobsPreempted: 0, haulJobs: 0, haulJobsDone: 0, haulJobsFailed: 0, berriesEaten: 0, autoMeals: 0, decisions: 0 };
  }
  reset() {
    this.autonomous.clear(); this.searches.clear(); this.jobs.clear(); this.survival.clear(); this.lastObserve.clear(); this.nextExploreAt.clear();
    this._costCache = null;
    this.nextSeq = 1;
    this.stats = { observes: 0, explores: 0, exploreFailures: 0, explorePreempted: 0, gatherJobs: 0, gatherJobsDone: 0, gatherJobsFailed: 0, jobsPreempted: 0, haulJobs: 0, haulJobsDone: 0, haulJobsFailed: 0, berriesEaten: 0, autoMeals: 0, decisions: 0 };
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

  // ---- boundary eating (idle / between orders only) --------------------------
  // Owner revamp: low needs never pre-empt an in-flight worker/task run and
  // server bots take no zero-need health damage. A bot eats real carried berries
  // only when it is genuinely idle between orders (IdleRecovery -> tickAutoIdle
  // -> quickEat) through the same authoritative eat action the client uses,
  // with the lowNeedExit hysteresis. A long order simply finishes and the meal
  // happens at the next boundary; with nothing carried, auto work forages real
  // berries as an ordinary low-priority job.
  _need(rec) { return Math.min(rec.player.hunger, rec.player.water); }
  _startEat(rec, state) {
    const res = this.room.botAct(rec.id, 'eat', { itemId: 'berries' });
    if (res && res.ok) { state.actionId = res.id || null; state.startedAt = Number(this.clock()); return true; }
    state.actionId = null; state.failReason = res && res.reason || 'eat_failed';
    return false;
  }
  // Reusable quick-eat helper for an idle bot (and for any controller that wants
  // a boundary meal for a bot that is truly between orders). Eats real carried
  // berries through the authoritative eat action until the lowNeedExit
  // hysteresis. It never interrupts a worker run or a busy action: callers get
  // a reason instead. Returns { ok, reason, eaten } where `eaten` is the number
  // of berries this meal has consumed so far (0 right after a successful start;
  // _autoEatTick advances the state once per tick) and `reason` is one of
  // 'eating' (ok), or 'dead' | 'no_need' | 'no_berries' | 'busy' | <eat reason>.
  quickEat(rec, options = {}) {
    const id = rec && rec.id !== undefined ? String(rec.id) : '';
    const p = rec && rec.player;
    if (!p || p.alive === false || !(p.health > 0)) return { ok: false, reason: 'dead', eaten: 0 };
    const existing = this.survival.get(id);
    if (existing) return { ok: true, reason: 'eating', eaten: existing.eaten || 0 };
    const need = this._need(rec);
    const below = options.needBelow === undefined ? (Number(POLICY.lowNeedExit) || 60) : Number(options.needBelow);
    if (!(need < below)) return { ok: false, reason: 'no_need', eaten: 0 };
    const carried = count(rec, 'berries');
    if (carried < 1) return { ok: false, reason: 'no_berries', eaten: 0 };
    // Never pre-empt or race a real worker run / another action / home walk.
    if (this.runtime.worker.isActive(id) || this.runtime.actions.isBusy(id) || (this.runtime.worker.active && this.runtime.worker.active.has(id))) {
      return { ok: false, reason: 'busy', eaten: 0 };
    }
    const state = { phase: 'eat', actionId: null, resumeRunId: null, startedAt: Number(this.clock()), eaten: 0, auto: true };
    this.survival.set(id, state);
    if (!this._startEat(rec, state)) {
      const reason = state.failReason || 'eat_failed';
      this.survival.delete(id);
      return { ok: false, reason, eaten: 0 };
    }
    this.stats.autoMeals++;
    this.runtime.record('discovery:auto_eat_started', { botId: id, hunger: Math.round(p.hunger * 10) / 10, water: Math.round(p.water * 10) / 10, berries: carried, ...(options.source ? { source: String(options.source) } : {}) });
    return { ok: true, reason: 'eating', eaten: 0 };
  }
  // Advance the boundary meal: one real eat action per carried berry until the
  // needs reach lowNeedExit or no berries are carried. A real controller/worker
  // run that claims the bot wins immediately and the meal is abandoned (it will
  // be restarted at the next idle boundary); nothing here pauses work.
  _autoEatTick(rec, now) {
    const p = rec.player, id = rec.id, state = this.survival.get(id);
    if (!state) return false;
    if (!p.alive || !(p.health > 0)) { this.survival.delete(id); return false; }
    if (this.runtime.worker.isActive(id)) { this.survival.delete(id); return false; }
    const act = this.room.botAction(id);
    if (state.actionId) {
      if (act && act.id === state.actionId && act.status === 'in_progress') return true;
      if (act && act.id === state.actionId && act.status === 'done') {
        state.eaten = (state.eaten || 0) + 1;
        this.stats.berriesEaten++;
        state.actionId = null;
      } else {
        // Cancelled/failed (e.g. a tactic or defence move took over): stop the
        // meal; the next idle boundary will try again.
        state.actionId = null; state.lastFailed = true;
      }
    }
    const need = this._need(rec), carried = count(rec, 'berries');
    if (!this.runtime.actions.isBusy(id) && need < POLICY.lowNeedExit && carried > 0 && (state.eaten || 0) < SURVIVAL_EAT_LIMIT) {
      if (this._startEat(rec, state)) return true;
      state.lastFailed = true;
    }
    this.survival.delete(id);
    return false;
  }
  _beginAutoEat(rec, now) { return this.quickEat(rec, { now }).ok; }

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

  _exploreGoal(rec, item, options = {}) {
    const k = this.runtime.knowledge, id = rec.id;
    // Prefer a stale remembered location for the needed item: route there and
    // look again (an old sighting is a destination, never a live target).
    if (item) {
      const near = options.near && finite(options.near.x) && finite(options.near.z) ? options.near : null;
      const stale = k.recall(id, { item, maxAgeMs: RECORD_TTL_MS }).filter((r) => r.ageMs > TARGET_MAX_AGE_MS)
        .filter((r) => !near || Math.hypot(Number(r.x) - Number(near.x), Number(r.z) - Number(near.z)) <= Number(near.r))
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
    // Auto-idle searches are anchored on the team's home base with a short
    // radius so working bots stay near the base they may be recalled to
    // (armament / raid / defence) instead of drifting across the island.
    const anchor = options.anchor && finite(options.anchor.x) && finite(options.anchor.z) ? options.anchor : p;
    const radii = Array.isArray(options.radii) && options.radii.length ? options.radii : [14, 22, 32, 40];
    for (let attempt = 0; attempt < 24; attempt++) {
      const h = hashText(id + '|explore|' + seq + '|' + attempt);
      const a = h * Math.PI * 2;
      const r = radii[(seq + attempt) % radii.length];
      const x = anchor.x + Math.cos(a) * r, z = anchor.z + Math.sin(a) * r;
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
  _startExplore(rec, now, reason, item, options = {}) {
    if (this.searches.has(rec.id)) return false;
    if (now < (this.nextExploreAt.get(rec.id) || 0)) return false;
    if (this.runtime.actions.isBusy(rec.id) || this.runtime.worker.isActive(rec.id)) return false;
    const goal = this._exploreGoal(rec, item, options);
    if (!goal) { this.nextExploreAt.set(rec.id, now + EXPLORE_RETRY_MS); return false; }
    const res = this.room.botRunScript(rec.id, { name: 'explore ' + (item || 'area'), speed: 2.4, steps: [{ type: 'goto', x: goal.x, z: goal.z }], ...(options.lowPriority ? { lowPriority: true } : {}) });
    if (!res || !res.ok) {
      this.stats.exploreFailures++;
      this.runtime.knowledge.fail(rec.id, goal.failKey || ('explore:' + goal.cell), res && res.reason || 'explore_failed', 5000);
      this.nextExploreAt.set(rec.id, now + EXPLORE_RETRY_MS);
      return false;
    }
    this.searches.set(rec.id, { runId: res.runId, goal, reason, item: item || null, startedAt: now, seq: this.nextSeq, auto: !!options.auto, lowPriority: !!options.lowPriority });
    this.stats.explores++;
    this.runtime.record('discovery:explore_started', { botId: rec.id, reason, item: item || null, goal: [goal.x, goal.z], ...(options.auto ? { auto: true } : {}) });
    return true;
  }
  _searchTick(rec, now) {
    const s = this.searches.get(rec.id);
    if (!s) return false;
    const task = this._taskOf(rec);
    // An interrupted run is still ours (combat/low-need pause): keep tracking
    // it instead of treating the pause as a failed trip and forgetting it.
    if (task && task.id === s.runId && (task.status === 'running' || task.status === 'interrupted')) {
      if (task.status === 'running' && now - s.startedAt > 60000) {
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
      const why = task && task.reason || 'explore_failed';
      // Low-priority auto searches can be pre-empted by a real worker run; the
      // worker's lastByBot is then the NEW run (different id), so a replaced
      // auto search is a pre-emption too, not a failed trip.
      const replaced = !!(s.auto && task && task.id !== s.runId);
      // A low-priority auto search pre-empted by real work (construction,
      // armament, raid, scout, combat) is not a failed trip: do not poison the
      // goal; it can be retried when the bot is idle again.
      if (why === 'preempted_by_work' || replaced || (s.auto && task && task.status === 'cancelled' && why === 'worker_cancelled')) {
        this.stats.explorePreempted++;
        this.nextExploreAt.set(rec.id, now + 500);
      } else {
        this.runtime.knowledge.fail(rec.id, s.goal.failKey || ('explore:' + s.goal.cell), why, 5000);
        this.nextExploreAt.set(rec.id, now + EXPLORE_RETRY_MS);
      }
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
    // A paused/interrupted run is still the bot's current job; wait for it to
    // resume or be cancelled instead of failing the target on the pause.
    if (task && task.id === j.runId && (task.status === 'running' || task.status === 'interrupted')) return true;
    this.jobs.delete(rec.id);
    const k = this.runtime.knowledge;
    const why = task && task.reason || (task && task.status) || 'job_failed';
    // Real work pre-empts low-priority auto jobs: never record a pre-emption as
    // "target gone/depleted" or a failed attempt.
    // A replaced auto run shows up as a DIFFERENT lastByBot run (the real job
    // that pre-empted it), so any non-matching task for an auto job counts too.
    const replaced = !!(j.auto && task && task.id !== j.runId);
    const preempted = why === 'preempted_by_work' || (j.auto && (replaced || (task && task.status === 'cancelled' && (why === 'worker_cancelled' || why === 'preempted_by_work'))));
    if (j.kind === 'haul') {
      if (task && task.id === j.runId && task.status === 'done') this.stats.haulJobsDone++;
      else {
        if (preempted) this.stats.jobsPreempted++;
        else {
          this.stats.haulJobsFailed++;
          if (j.key && task && task.status !== 'cancelled') k.markGone(rec.id, j.key, why);
        }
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
      if (preempted) this.stats.jobsPreempted++;
      else { this.stats.gatherJobsFailed++; k.markGone(rec.id, j.key, why); }
    }
    return false;
  }
  // Highest-utility known candidate across the requested items. With
  // options.near ({ x, z, r }) only targets within r of the local anchor are
  // eligible, so idle work stays local to the base/site instead of walking a
  // bot 100 m away.
  _pickBest(rec, items, weights, options = {}) {
    const near = options.near && finite(options.near.x) && finite(options.near.z) ? options.near : null;
    let best = null;
    for (const item of items) {
      for (const c of this.candidates(rec, item, { value: () => weights[item], limit: 16 })) {
        if (near && Math.hypot(Number(c.x) - Number(near.x), Number(c.z) - Number(near.z)) > Number(near.r)) continue;
        if (!best || c.utility > best.utility) best = { ...c, item };
      }
    }
    return best;
  }
  // Worker steps for one chosen candidate. Berries are picked in the quantity
  // that covers the remaining need and the carried reserve (capped by the
  // bush's real ripe slices); trees are chopped / nodes are hit for a few
  // swings per trip so the bot returns to decide again.
  _planForCandidate(rec, best, need, berryWant) {
    if (best.kind === 'tree') {
      const tool = this._toolFor(rec, 'tree'); if (!tool) return null;
      return [{ type: 'equip', tool }, { type: 'chopTree', treeIndex: best.index, hits: Math.max(1, Math.min(4, Number(best.health) || 1)) }];
    }
    if (best.kind === 'resource') {
      const tool = this._toolFor(rec, 'node'); if (!tool) return null;
      return [{ type: 'equip', tool }, { type: 'gather', resourceId: best.id, hits: Math.max(1, Math.min(3, Number(best.health) || 1)) }];
    }
    if (best.kind === 'hemp') return [{ type: 'pickHemp', hempId: best.id }];
    if (best.kind === 'berry') {
      const fallback = Math.max(1, Math.ceil((POLICY.lowNeedExit - need) / rules.BERRY_HUNGER_RESTORE) || 1);
      const want = Math.max(1, Math.min(Number(best.ripe) || 1, Number(berryWant) || fallback));
      return [{ type: 'pickBerry', berryId: best.id, count: want }];
    }
    return null;
  }
  _launchSelfJob(rec, now, best, steps, options = {}) {
    const k = this.runtime.knowledge, id = rec.id;
    const claim = k.claim(id, best.key, 90000);
    if (!claim.ok) return { started: false, claimed: true };
    const res = this.room.botRunScript(id, { name: 'discover ' + best.item, speed: 2.4, steps, ...(options.lowPriority ? { lowPriority: true } : {}) });
    if (!res || !res.ok) { k.release(id, best.key); k.fail(id, best.key, res && res.reason || 'job_start_failed', 10000); return { started: false }; }
    this.jobs.set(id, { runId: res.runId, key: best.key, id: best.id, item: best.item, kind: best.kind, utility: best.utility, at: now, auto: !!options.auto, lowPriority: !!options.lowPriority });
    this.stats.gatherJobs++; this.stats.decisions++;
    this.runtime.record('discovery:job_started', { botId: id, item: best.item, key: best.key, utility: best.utility, ...(options.auto ? { auto: true } : {}) });
    return { started: true, runId: res.runId, item: best.item, kind: best.kind };
  }
  // Explicit /explore autonomy: keep its original mixed utility choice
  // (berries rank up when hungry, otherwise wood/stone/cloth/berries).
  _startSelfJob(rec, now) {
    const p = rec.player;
    const need = Math.min(p.hunger, p.water);
    const items = need < 70 ? ['berries', 'wood', 'stone', 'cloth'] : ['wood', 'stone', 'cloth', 'berries'];
    const weights = { berries: need < 70 ? 1.8 : 0.7, wood: 1, stone: 1, cloth: 1 };
    const best = this._pickBest(rec, items, weights);
    if (!best) return false;
    const steps = this._planForCandidate(rec, best, need);
    if (!steps) return false;
    return this._launchSelfJob(rec, now, best, steps).started;
  }
  // ---- universal idle self-directed work (owner revamp) ---------------------
  // Auto work is handed out by IdleRecoveryRuntime to any genuinely idle bot
  // (strategy-auto or not, armed or not, active crew in a dispatch gap,
  // completed-site crew, ordinary bots with no queued work). Every run is
  // lowPriority WorkerRunner work: a real construction / armament / raid /
  // scout / defence / mission order always pre-empts it, and a pre-empted
  // auto target is never marked gone/depleted.
  _hasFoodScenery() {
    const w = this.runtime.worldView;
    return !!(w && w.berryCatalog && w.berryCatalog.size > 0);
  }
  // Is there any real world scenery the non-food auto gather can work? A
  // berry-only world has no work scenery; trees/hemp/stone nodes do. Checking
  // the live catalogs keeps an empty sandbox ("truly nothing to do") from
  // starting pointless search walks.
  _hasWorkScenery() {
    const w = this.runtime.worldView;
    if (!w) return false;
    if (w.treeCatalog && w.treeCatalog.size > 0) return true;
    if (w.hempCatalog && w.hempCatalog.size > 0) return true;
    if (w.resourceCatalog && w.resourceCatalog.size > 0) {
      for (const info of w.resourceCatalog.values()) if (info && info.type === 'stone') return true;
    }
    return false;
  }
  // Non-food gathering only (wood/stone/cloth): berries are handled by the
  // food-first branch so an idle bot never eats into a food shortage by
  // choosing cloth/wood at random.
  _startAutoGather(rec, now, items = ['wood', 'stone', 'cloth'], options = {}) {
    const weights = { wood: 1, stone: 1, cloth: 1 };
    const best = this._pickBest(rec, items, weights, { near: options.near });
    if (!best) return { started: false };
    const steps = this._planForCandidate(rec, best, this._need(rec));
    if (!steps) return { started: false };
    const r = this._launchSelfJob(rec, now, best, steps, { auto: true, lowPriority: true });
    return { ...r, item: best.item };
  }
  // Food first: pick ripe berries from the best known bush. The count covers
  // both eating back up to lowNeedExit (when hungry/thirsty) and the carried
  // berry reserve; it is capped by the bush's real ripe slice count.
  _startAutoFood(rec, now, options = {}) {
    const p = rec.player, need = this._need(rec), berries = count(rec, 'berries');
    const reserve = Math.max(0, Number(POLICY.berryReserve) || 0);
    const deficit = Math.max(0, reserve - berries);
    const eatTo = need < POLICY.lowNeedExit ? Math.ceil((POLICY.lowNeedExit - need) / rules.BERRY_HUNGER_RESTORE) : 0;
    const want = Math.max(1, deficit + eatTo, eatTo || deficit || 1);
    const best = this._pickBest(rec, ['berries'], { berries: 2 }, { near: options.near });
    if (!best) return { started: false };
    const steps = this._planForCandidate(rec, best, need, want);
    if (!steps) return { started: false };
    const r = this._launchSelfJob(rec, now, best, steps, { auto: true, lowPriority: true });
    return { ...r, item: 'berries' };
  }
  _autoChestUid(rec, options = {}) {
    const group = options.group || null;
    const uid = group && group.base && group.base.chestUid ? String(group.base.chestUid) : null;
    if (!uid) return null;
    const c = this.room.world.deployables.get(uid);
    return c && (c.type === 'chest' || c.type === 'small_chest') ? uid : null;
  }
  // Universal self-directed idle work. Options (all optional):
  //   group        strategy group for the team (anchor fallback + base chest)
  //   anchor       { x, z } local anchor: active site, else own/team home/base
  //   homeChestUid own/team/base chest to haul surplus into
  //   site         active construction site anchor { x, z, id }
  //   activeSite   true when the bot is an idle crew member of an active site
  // Order: boundary meal of carried berries -> food forage/search -> haul
  // surplus -> wood/stone/cloth gather -> local scenery search -> 'none'.
  // Returns { status: 'started', kind, item, runId } | { status:'pending', reason }
  // | { status:'none' } (caller may then fall back to home/hold).
  tickAutoIdle(rec, now, options = {}) {
    const id = rec.id, p = rec.player, k = this.runtime.knowledge;
    if (!k || !p || p.alive === false || !(p.health > 0)) return { status: 'none' };
    if (this.survival.has(id)) return { status: 'pending', reason: 'eating' };
    if (this.searches.has(id) || this.jobs.has(id)) return { status: 'pending', reason: 'tracked' };
    if (this.runtime.actions.isBusy(id) || this.runtime.worker.isActive(id)) return { status: 'pending', reason: 'busy' };
    if (this.runtime.worker.active && this.runtime.worker.active.has(String(id))) return { status: 'pending', reason: 'busy' };
    const need = this._need(rec), berries = count(rec, 'berries');
    const reserve = Math.max(0, Number(POLICY.berryReserve) || 0);
    const lowNeedExit = Number(POLICY.lowNeedExit) || 60;
    const foodSearchEnter = Number(POLICY.foodSearchEnter) || 55;
    // Active construction crew: stay local to the site. Otherwise anchor on the
    // bot's own/team home base when it has one, else the bot's own position.
    const site = options.site && finite(options.site.x) && finite(options.site.z) ? { x: Number(options.site.x), z: Number(options.site.z) } : null;
    const activeSite = !!site && options.activeSite !== false;
    const group = options.group || null;
    const rawAnchor = options.anchor && finite(options.anchor.x) && finite(options.anchor.z) ? { x: Number(options.anchor.x), z: Number(options.anchor.z) } : null;
    const hb = rawAnchor || (group && (group.home || group.base)) || null;
    const anchor = activeSite ? site : (hb && finite(hb.x) && finite(hb.z) ? { x: Number(hb.x), z: Number(hb.z) } : null);
    // Local anchor for auto jobs: active site, else own/team home/base, else
    // the bot's own position. Auto work never picks a known target or stale
    // recall outside this radius, so idle bots stay near home/site instead of
    // wandering 100 m away (and an active crew stays local to the build).
    const localCenter = anchor || { x: Number(rec.player.x), z: Number(rec.player.z) };
    const near = { x: localCenter.x, z: localCenter.z, r: activeSite ? 30 : 46 };
    // Food may reach a bit farther than work/haul so a known bush just
    // outside the tight site ring (bench: 32 m) can actually be foraged; the
    // food job is still low-priority and anchored/local.
    const foodNear = { x: localCenter.x, z: localCenter.z, r: activeSite ? 52 : 46 };
    const searchOptions = { lowPriority: true, auto: true, anchor, near, radii: activeSite ? [6, 10, 15] : [8, 12, 18] };
    // Food is the one idle job allowed a somewhat wider local ring: the
    // nearest berry bush is often just outside a tight 22 m site ring (bench
    // fixture: 32 m), and a search that can never reach it just repeats as
    // useless wandering. Work/haul stay tight to the site; food search may
    // reach the nearest real bush within ~46 m while the crew is hungry.
    const foodSearchOptions = { lowPriority: true, auto: true, anchor, near, radii: activeSite ? [8, 14, 22, 32, 46] : [10, 16, 24, 32, 44] };
    const foodScenery = this._hasFoodScenery();
    const workScenery = this._hasWorkScenery();
    // 1. Food first at an idle boundary: eat carried berries quickly through the
    //    authoritative eat action (hysteresis to lowNeedExit).
    if (need < lowNeedExit && berries > 0) {
      const eat = this.quickEat(rec, { now });
      if (eat.ok) return { status: 'started', kind: 'eat', item: 'berries', runId: null };
      if (eat.reason === 'eating') return { status: 'pending', reason: 'eating' };
    }
    // 2. Forage real berries when hungry/thirsty (need below foodSearchEnter)
    //    or short of the carried reserve. A known (near) bush is always tried
    //    first. A blind local search only runs while the bot is actually hungry
    //    AND the world has berry scenery: with needs fine and only the reserve
    //    short, an endless search for a scarce bush must not starve
    //    hauling/gathering — a failed food search falls through to real work and
    //    is retried at the next idle boundary.
    const hungry = need < foodSearchEnter;
    if (hungry || berries < reserve) {
      const knownFood = this._pickBest(rec, ['berries'], { berries: 2 }, { near: foodNear });
      if (knownFood && this._startAutoFood(rec, now, { near: foodNear }).started) {
        const j = this.jobs.get(id);
        return { status: 'started', kind: 'food', item: 'berries', runId: j ? j.runId : null };
      }
      if (hungry && foodScenery && this._startExplore(rec, now, 'auto_food', 'berries', foodSearchOptions)) {
        const s = this.searches.get(id);
        return { status: 'started', kind: 'search', item: 'berries', runId: s ? s.runId : null };
      }
    }
    // 3. Haul surplus to the bot's own/team/base chest. An active-site crew only
    //    hauls to a chest that is itself near the site: no long trips off-site
    //    while a build is running. With no chest at all, gathering still runs.
    const homeChestUid = options.homeChestUid ? String(options.homeChestUid) : this._autoChestUid(rec, options);
    let haulUid = homeChestUid;
    if (activeSite && haulUid && anchor) {
      const c = this.room.world.deployables.get(haulUid);
      const cx = c && c.data ? Number(c.data.x) : NaN, cz = c && c.data ? Number(c.data.z) : NaN;
      if (!finite(cx) || !finite(cz) || Math.hypot(cx - anchor.x, cz - anchor.z) > 34) haulUid = null;
    }
    if (haulUid && this._startHaul(rec, now, { homeChestUid: haulUid, lowPriority: true, auto: true, ownOnly: true })) {
      const j = this.jobs.get(id);
      return { status: 'started', kind: 'haul', runId: j ? j.runId : null };
    }
    // 4. Wood / stone / cloth gathering from known real targets near the anchor,
    //    using only tools the bot really carries.
    const gatherable = ['wood', 'stone', 'cloth'].filter((item) => item === 'cloth' || this._toolFor(rec, item === 'wood' ? 'tree' : 'node'));
    const g = this._startAutoGather(rec, now, gatherable, { near });
    if (g.started) return { status: 'started', kind: 'gather', item: g.item, runId: g.runId };
    // 5. Nothing known yet: walk a real local search for resource scenery (low
    //    priority; the next idle decision re-plans from what was perceived).
    if (workScenery) {
      if (this._startExplore(rec, now, 'auto_work', null, searchOptions)) {
        const s = this.searches.get(id);
        return { status: 'started', kind: 'search', item: null, runId: s ? s.runId : null };
      }
      if (now < (this.nextExploreAt.get(id) || 0)) return { status: 'pending', reason: 'work_search_backoff' };
    }
    return { status: 'none' };
  }

  // ---- Slice D owner decision: haul harvested goods to a known chest -------
  // Only autonomous self-directed bots haul; ordinary builders already deposit
  // through their construction ledger. A bot uses only a chest it has actually
  // perceived (knowledge structure record) and keeps its berry reserve.
  _startHaul(rec, now, options = {}) {
    const k = this.runtime.knowledge, id = rec.id;
    const want = [];
    for (const item of ['wood', 'stone', 'cloth', 'berries']) {
      let n = count(rec, item);
      if (item === 'berries') n -= Math.min(n, rules.SURVIVAL_POLICY.berryReserve);
      if (n > 0) want.push({ itemId: item, count: n });
    }
    if (!want.length) return false;
    // Strategy-auto idle hauls target the group's own registered base chest
    // (real chest record required); explicit /explore autonomy keeps choosing
    // among chests the bot actually perceived.
    let chest = null;
    if (options.homeChestUid) {
      const c = this.room.world.deployables.get(String(options.homeChestUid));
      if (c && (c.type === 'chest' || c.type === 'small_chest') && c.data) chest = { uid: String(c.uid), key: 'structure:' + c.uid, x: Number(c.data.x), z: Number(c.data.z) };
    }
    if (!chest) {
      // Universal auto work only hauls to the bot's own/team/base chest (passed
      // in as homeChestUid); without one the bot keeps its stock and keeps
      // working locally instead of handing it to an arbitrary perceived chest.
      if (options.ownOnly) return false;
      const chests = k.recall(id, { kind: 'structure', maxAgeMs: 5 * 60 * 1000 })
        .filter((r) => r.uid && r.structureType === 'container' && (r.type === 'chest' || r.type === 'small_chest'))
        .filter((r) => { const c = this.room.world.deployables.get(r.uid); return c && (c.type === 'chest' || c.type === 'small_chest'); })
        // Route cost is computed once per chest (decorate-sort-undecorate) rather
        // than inside every comparison of the sort.
        .map((r) => ({ r, cost: this.navCost(rec, r.x, r.z) }))
        .sort((a, b) => a.cost - b.cost)
        .map((x) => x.r);
      if (!chests.length) return false;
      chest = chests[0];
    }
    const steps = want.map((w) => ({ type: 'deposit', containerUid: String(chest.uid), itemId: w.itemId, count: w.count }));
    const res = this.room.botRunScript(id, { name: 'haul to chest', speed: 2.4, steps, ...(options.lowPriority ? { lowPriority: true } : {}) });
    if (!res || !res.ok) { if (res && res.reason !== 'busy' && res.reason !== 'preempted_by_work') k.fail(id, chest.key, res && res.reason || 'haul_start_failed', 10000); return false; }
    this.jobs.set(id, { runId: res.runId, kind: 'haul', chestUid: String(chest.uid), key: chest.key, at: now, auto: !!options.auto, lowPriority: !!options.lowPriority });
    this.stats.haulJobs++;
    this.runtime.record('discovery:haul_started', { botId: id, chestUid: chest.uid, items: want, ...(options.auto ? { auto: true } : {}) });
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
      // Boundary meals run only for a bot that is not on a real worker run:
      // low needs never pre-empt an in-flight order.
      this._autoEatTick(rec, now);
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
        survival: sv ? { phase: sv.phase, eaten: sv.eaten, auto: !!sv.auto } : null });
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
