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
// Survival foraging (owner items 4 + 8): a bot whose hunger/water hits the
// existing lowNeedEnter threshold pauses its worker run at a safe point, eats
// carried berries, and otherwise goes to a known ripe bush or walks a real
// search for one. All of it is bounded so a bot never abandons work forever
// when no food exists, and it never loops preempt/resume every tick.
const SURVIVAL_FORAGE_TRIPS = 6;
const SURVIVAL_RETRY_MS = 15000;
const SURVIVAL_TRAVEL_TIMEOUT_MS = 45000;
const SURVIVAL_PICK_REACH = 4.0;   // = actions.CHOP_REACH, the pick_berry reach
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
    this.survival = new Map();     // botId -> { phase:'eat', actionId, resumeRunId, startedAt, eaten }
    this.lastObserve = new Map();
    this.nextExploreAt = new Map(); // botId -> earliest ms for another search start
    this.nextSurvivalAt = new Map(); // botId -> earliest ms for another survival episode after giving up
    this._costCache = null;         // per-tick route-cost memo (exact position+goal)
    this.nextSeq = 1;
    this.stats = { observes: 0, explores: 0, exploreFailures: 0, explorePreempted: 0, gatherJobs: 0, gatherJobsDone: 0, gatherJobsFailed: 0, jobsPreempted: 0, haulJobs: 0, haulJobsDone: 0, haulJobsFailed: 0, preempts: 0, berriesEaten: 0, autoMeals: 0, survivalForages: 0, survivalSearches: 0, survivalBerriesPicked: 0, resumed: 0, decisions: 0 };
  }
  reset() {
    this.autonomous.clear(); this.searches.clear(); this.jobs.clear(); this.survival.clear(); this.lastObserve.clear(); this.nextExploreAt.clear(); this.nextSurvivalAt.clear();
    this._costCache = null;
    this.nextSeq = 1;
    this.stats = { observes: 0, explores: 0, exploreFailures: 0, explorePreempted: 0, gatherJobs: 0, gatherJobsDone: 0, gatherJobsFailed: 0, jobsPreempted: 0, haulJobs: 0, haulJobsDone: 0, haulJobsFailed: 0, preempts: 0, berriesEaten: 0, autoMeals: 0, survivalForages: 0, survivalSearches: 0, survivalBerriesPicked: 0, resumed: 0, decisions: 0 };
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
  _releaseSurvivalClaim(rec, state) {
    if (state && state.claimKey && this.runtime.knowledge) this.runtime.knowledge.release(rec.id, state.claimKey);
    if (state) state.claimKey = null;
  }
  _finishSurvival(rec, state) {
    const id = rec.id;
    this.survival.delete(id);
    this._releaseSurvivalClaim(rec, state);
    state.target = null;
    // Stop any travel this survival episode still owns.
    if (state.phase === 'travel' || state.phase === 'search') {
      try {
        if (this.runtime.activities && this.runtime.activities.enabled && this.runtime.terrainWalker && this.runtime.terrainWalker.isWalking(id)) this.runtime.activities.cancelMove(id, 'survival_done');
      } catch (e) { /* optional */ }
    }
    // Ended below the hysteresis (no reachable food / gave up / could not
    // finish eating): give the bot a work window before another attempt so it
    // never loops preempt -> resume every tick. A successful meal sets no
    // cooldown because need has reached lowNeedExit.
    if (Math.min(rec.player.hunger, rec.player.water) < POLICY.lowNeedExit) this.nextSurvivalAt.set(id, Number(this.clock()) + SURVIVAL_RETRY_MS);
    this._resume(rec, state.resumeRunId);
  }
  _survivalNeed(rec) { return Math.min(rec.player.hunger, rec.player.water); }
  // Active combat/defence owns the bot; survival must not pull it out to eat.
  _inCombat(id) {
    const d = this.runtime.defense;
    if (d && typeof d.isEngaged === 'function' && d.isEngaged(id)) return true;
    const t = this.runtime.tactics;
    if (t && t.fighters && typeof t.fighters.get === 'function') {
      const st = t.fighters.get(id);
      if (st) {
        if (st.pausedWorker) return true;
        if (st.order === 'breach' || st.order === 'retreat') return true;
        if (/^(engaged|reacting|reloading|retreating|responding|taking_cover|flanking|searching|out_of_ammo|breaching|breach_armed|defending|suppressed)$/.test(String(st.status || ''))) return true;
      }
    }
    return false;
  }
  // Can this bot go get real food right now? Requires a real berry bush in
  // the room's scenery catalog (otherwise there is nothing to find and the
  // old no-preemption behaviour is kept), shared movement, and either a worker
  // run (normal/low-priority/priority/interrupted) or a truly idle body. A
  // direct /walkto or authored fixed route is never hijacked.
  _canForage(rec) {
    const w = this.runtime.worldView;
    if (!w || !w.berryCatalog || w.berryCatalog.size < 1) return false;
    if (!(this.runtime.activities && this.runtime.activities.enabled)) return false;
    const wctx = this.runtime.worker && this.runtime.worker.active ? this.runtime.worker.active.get(rec.id) : null;
    if (wctx) return true;
    if (rec.route && Array.isArray(rec.route.points) && rec.route.points.length && rec.route.speed > 0) return false;
    if (this.runtime.terrainWalker && this.runtime.terrainWalker.isWalking(rec.id)) return false;
    if (this.runtime.navigation && typeof this.runtime.navigation.isNavigating === 'function' && this.runtime.navigation.isNavigating(rec.id)) return false;
    return true;
  }
  // Walk to the best KNOWN ripe bush (own or team sighting; never the world
  // map) and pick it. Claims the target, chooses a reachable stance by the
  // real pick reach and sends the bot there with the shared walker.
  _survivalGoPick(rec, state) {
    const k = this.runtime.knowledge, id = rec.id, acts = this.runtime.activities, view = this.runtime.worldView;
    const need = this._survivalNeed(rec);
    const reserve = Math.max(0, Number(POLICY.berryReserve) || 0);
    const want = Math.max(1, Math.ceil(Math.max(0, POLICY.lowNeedExit - need) / rules.BERRY_HUNGER_RESTORE) + reserve);
    for (let attempt = 0; attempt < 4; attempt++) {
      const best = this._pickBest(rec, ['berries'], { berries: 2 });
      if (!best) return false;
      const live = view && typeof view.berryState === 'function' ? view.berryState(best.id) : null;
      if (!live || !(live.ripe > 0)) { k.markObserved(id, best.key, { ripe: 0, alive: true }); continue; }
      const claim = k.claim(id, best.key, 150000);
      if (!claim.ok) continue;
      const standoff = Math.max(0.7, (Number(live.radius) || 0.6) + 1.0);
      const point = [Number(live.x), Number(live.y) + 0.5, Number(live.z)];
      const pick = acts.chooseApproach(rec, Number(live.x), Number(live.z), point, SURVIVAL_PICK_REACH, standoff, Number(live.y), {});
      if (!pick || !pick.ok) { k.release(id, best.key); k.fail(id, best.key, (pick && pick.reason) || 'no_approach', 15000); continue; }
      const goal = { x: Number(pick.goal.x), z: Number(pick.goal.z) };
      if (Number.isFinite(Number(pick.goal.y))) goal.y = Number(pick.goal.y);
      const move = acts.requestMove(rec, goal, { speed: 2.8, doorPolicy: 'close' });
      if (!move || !move.ok) { k.release(id, best.key); k.fail(id, best.key, (move && move.reason) || 'no_route', 15000); continue; }
      state.phase = 'travel'; state.travelKind = 'pick';
      state.target = { berryId: String(live.id || best.id), key: best.key, point, x: Number(live.x), y: Number(live.y), z: Number(live.z), radius: Number(live.radius) || 0.6 };
      state.claimKey = best.key; state.want = want;
      state.navGoal = { x: move.goal ? Number(move.goal.x) : goal.x, z: move.goal ? Number(move.goal.z) : goal.z };
      state.travelStartedAt = Number(this.clock()); state.trips = (state.trips || 0) + 1;
      state.actionId = null; state.aimed = false; state.pickFails = 0; state.travelTimedOut = false;
      this.stats.survivalForages = (this.stats.survivalForages || 0) + 1;
      this.runtime.record('discovery:survival_forage_started', { botId: id, kind: 'pick', berryId: state.target.berryId, count: want, runId: state.resumeRunId || null, hunger: Math.round(rec.player.hunger * 10) / 10, water: Math.round(rec.player.water * 10) / 10 });
      return true;
    }
    return false;
  }
  // No known ripe bush: walk a real search around the current position (stale
  // remembered berry spots first, then reachable ring points). Nothing is
  // picked from the world map; only what perception actually reveals.
  _survivalGoSearch(rec, state) {
    const acts = this.runtime.activities;
    const goal = this._exploreGoal(rec, 'berries');
    if (!goal) return false;
    const move = acts.requestMove(rec, { x: goal.x, z: goal.z }, { speed: 2.8, doorPolicy: 'close' });
    if (!move || !move.ok) return false;
    state.phase = 'travel'; state.travelKind = 'search'; state.target = null;
    state.navGoal = { x: move.goal ? Number(move.goal.x) : goal.x, z: move.goal ? Number(move.goal.z) : goal.z };
    state.travelStartedAt = Number(this.clock()); state.trips = (state.trips || 0) + 1;
    state.actionId = null; state.aimed = false; state.travelTimedOut = false;
    this.stats.survivalSearches = (this.stats.survivalSearches || 0) + 1;
    this.runtime.record('discovery:survival_search_started', { botId: rec.id, goal: [Math.round(goal.x * 10) / 10, Math.round(goal.z * 10) / 10], runId: state.resumeRunId || null, hunger: Math.round(rec.player.hunger * 10) / 10, water: Math.round(rec.player.water * 10) / 10 });
    return true;
  }
  // Decide the next foraging step: eat carried berries; else a known bush;
  // else a real search; bounded by SURVIVAL_FORAGE_TRIPS. Returns false when
  // there is nothing (more) to do.
  _survivalNextTrip(rec, state) {
    if (count(rec, 'berries') > 0) { state.phase = 'eat'; state.actionId = null; return true; }
    if (!this._canForage(rec)) return false;
    if ((state.trips || 0) >= SURVIVAL_FORAGE_TRIPS) return false;
    if (this._survivalGoPick(rec, state)) return true;
    if ((state.trips || 0) >= SURVIVAL_FORAGE_TRIPS) return false;
    if (this._survivalGoSearch(rec, state)) return true;
    return false;
  }
  _survivalTravelTick(rec, state, now) {
    const id = rec.id, acts = this.runtime.activities, walker = this.runtime.terrainWalker;
    if (walker && walker.isWalking(id)) {
      if (state.travelStartedAt !== undefined && now - state.travelStartedAt > SURVIVAL_TRAVEL_TIMEOUT_MS) {
        state.travelTimedOut = true;
        try { acts.cancelMove(id, 'survival_travel_timeout'); } catch (e) { /* optional */ }
      }
      return;
    }
    const w = walker && typeof walker.get === 'function' ? walker.get(id) : null;
    const arrived = !!(w && w.status === 'arrived') && !state.travelTimedOut;
    const kind = state.travelKind || 'search';
    if (arrived && kind === 'pick' && state.target) {
      const p = rec.player, t = state.target;
      const inReach = Math.hypot(t.point[0] - p.x, t.point[1] - (p.y + 1.7), t.point[2] - p.z) <= SURVIVAL_PICK_REACH - 0.04;
      if (inReach) { state.phase = 'pick'; state.actionId = null; state.aimed = false; state.pickFails = 0; return; }
    }
    if (arrived && kind === 'search') {
      // Look around for real berries, then pick a known bush or search again.
      try { this.runtime.knowledge.observe(id); } catch (e) { /* optional */ }
    } else if (kind === 'pick' && state.target && state.claimKey) {
      // Could not reach the bush: remember it as temporarily unreachable (not
      // gone) so another bush is tried; the cooldown expires by itself.
      try { this.runtime.knowledge.fail(id, state.claimKey, state.travelTimedOut ? 'travel_timeout' : 'no_route', 20000); } catch (e) { /* optional */ }
    }
    this._releaseSurvivalClaim(rec, state);
    state.target = null; state.travelTimedOut = false;
    if (!this._survivalNextTrip(rec, state)) this._finishSurvival(rec, state);
  }
  _survivalPickTick(rec, state, now) {
    const id = rec.id, t = state.target, view = this.runtime.worldView, k = this.runtime.knowledge;
    if (!t) { state.phase = 'gather'; if (!this._survivalNextTrip(rec, state)) this._finishSurvival(rec, state); return; }
    const info = view && typeof view.berryState === 'function' ? view.berryState(t.berryId) : null;
    const act = this.room.botAction(id);
    if (state.actionId) {
      if (act && act.id === state.actionId && act.status === 'in_progress') return;
      if (act && act.id === state.actionId && act.status === 'done') {
        state.actionId = null;
        this.stats.survivalBerriesPicked = (this.stats.survivalBerriesPicked || 0) + 1;
        const st = view && typeof view.berryState === 'function' ? view.berryState(t.berryId) : null;
        if (k && t.key) { if (st) k.markObserved(id, t.key, { ripe: Number(st.ripe) || 0, alive: true }); else k.markDepleted(id, t.key); }
      } else {
        state.actionId = null; state.pickFails = (state.pickFails || 0) + 1; state.lastFailed = true;
      }
    }
    const need = this._survivalNeed(rec), carried = count(rec, 'berries');
    const want = Math.max(1, Number(state.want) || 1);
    if (need >= POLICY.lowNeedExit || carried >= want) { state.phase = 'eat'; state.actionId = null; return; }
    if (!info || !(info.ripe > 0)) {
      // Bush exhausted (or another bot took the last slices): eat what we have
      // and continue with another known bush / a real search.
      this._releaseSurvivalClaim(rec, state); state.target = null;
      if (carried > 0) { state.phase = 'eat'; state.actionId = null; return; }
      state.phase = 'gather';
      if (!this._survivalNextTrip(rec, state)) this._finishSurvival(rec, state);
      return;
    }
    if ((state.pickFails || 0) >= 3) {
      if (k && state.claimKey) k.fail(id, state.claimKey, 'pick_failed', 15000);
      this._releaseSurvivalClaim(rec, state); state.target = null; state.pickFails = 0; state.phase = 'gather';
      if (!this._survivalNextTrip(rec, state)) this._finishSurvival(rec, state);
      return;
    }
    if (!state.aimed) { try { this.room.botAimAt(id, t.point); } catch (e) { /* optional */ } state.aimed = true; }
    const res = this.room.botAct(id, 'pick_berry', { id: t.berryId, point: t.point });
    if (res && res.ok) { state.actionId = res.id || null; state.pickFails = 0; return; }
    if (res && res.reason === 'cooldown') return;
    state.pickFails = (state.pickFails || 0) + 1; state.aimed = false;
    state.lastFailReason = res && res.reason || 'pick_failed';
  }
  _survivalTick(rec, now) {
    const p = rec.player, id = rec.id, state = this.survival.get(id);
    if (!p.alive || !(p.health > 0)) { if (state) { this._releaseSurvivalClaim(rec, state); this.survival.delete(id); } return; }
    if (state) {
      if (state.phase === 'travel' || state.phase === 'search') { this._survivalTravelTick(rec, state, now); return; }
      if (state.phase === 'pick') { this._survivalPickTick(rec, state, now); return; }
      // phase 'eat'
      const act = this.room.botAction(id);
      if (state.actionId && act && act.id === state.actionId && act.status === 'in_progress') return;
      if (state.actionId && act && act.id === state.actionId && act.status === 'done') { state.eaten = (state.eaten || 0) + 1; this.stats.berriesEaten++; state.actionId = null; }
      else if (state.actionId) { state.actionId = null; state.lastFailed = true; }
      const need = this._survivalNeed(rec);
      if (need < POLICY.lowNeedExit && count(rec, 'berries') > 0 && (state.eaten || 0) < SURVIVAL_EAT_LIMIT) {
        if (this._startEat(rec, state)) return;
      }
      if (need < POLICY.lowNeedExit && count(rec, 'berries') < 1) {
        // Carried food is exhausted but hysteresis is not reached yet: keep the
        // interrupted run paused and go get real food instead of resuming a
        // starving bot.
        if (this._survivalNextTrip(rec, state) && state.phase !== 'eat') return;
      }
      this._finishSurvival(rec, state);
      return;
    }
    if (this._survivalNeed(rec) > POLICY.lowNeedEnter) return;
    if (now < (this.nextSurvivalAt.get(id) || 0)) return;
    if (this._inCombat(id)) return;
    const carried = count(rec, 'berries');
    // No carried food and no real food source / movement: keep the old
    // behaviour (do not abandon work for an unknown meal).
    if (carried < 1 && !this._canForage(rec)) return;
    // Only start when no other action is active; interrupting an active timed
    // action is exactly what WorkerRunner.interrupt does cleanly at the next
    // safe point (before impact, refund/reissue semantics preserved).
    if (this.runtime.actions.isBusy(id) && !this.runtime.worker.isActive(id)) return;
    const wctx = this.runtime.worker && this.runtime.worker.active ? this.runtime.worker.active.get(id) : null;
    const task = this.room.botTask(id);
    let resumeRunId = null;
    if (task && task.status === 'interrupted' && wctx) resumeRunId = task.id; // already paused (e.g. combat/tactic): keep the same run to resume
    else resumeRunId = this._pauseWorker(rec);
    const next = { phase: carried > 0 ? 'eat' : 'gather', actionId: null, resumeRunId, startedAt: now, eaten: 0, trips: 0, claimKey: null, target: null, travelKind: null };
    this.survival.set(id, next);
    if (carried > 0) {
      if (!this._startEat(rec, next)) {
        next.actionId = null;
        if (!this._survivalNextTrip(rec, next)) this._finishSurvival(rec, next);
      }
      return;
    }
    if (!this._survivalNextTrip(rec, next)) this._finishSurvival(rec, next);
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

  _exploreGoal(rec, item, options = {}) {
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
  // Highest-utility claimed-target candidate across the requested items.
  _pickBest(rec, items, weights) {
    let best = null;
    for (const item of items) {
      for (const c of this.candidates(rec, item, { value: () => weights[item], limit: 8 }).slice(0, 3)) if (!best || c.utility > best.utility) { best = { ...c, item }; }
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
  // ---- strategy-auto idle self-directed work (owner item 10) ---------------
  // Non-food gathering only (wood/stone/cloth): berries are handled by the
  // food-first branch above so an idle bot never eats into a food shortage by
  // choosing cloth/wood at random.
  _startAutoGather(rec, now, items = ['wood', 'stone', 'cloth']) {
    const weights = { wood: 1, stone: 1, cloth: 1 };
    const best = this._pickBest(rec, items, weights);
    if (!best) return { started: false };
    const steps = this._planForCandidate(rec, best, Math.min(rec.player.hunger, rec.player.water));
    if (!steps) return { started: false };
    const r = this._launchSelfJob(rec, now, best, steps, { auto: true, lowPriority: true });
    return { ...r, item: best.item };
  }
  // Food first: pick ripe berries from the best known bush. The count covers
  // both eating back up to lowNeedExit (when hungry/thirsty) and the carried
  // berry reserve; it is capped by the bush's real ripe slice count.
  _startAutoFood(rec, now) {
    const p = rec.player, need = Math.min(p.hunger, p.water), berries = count(rec, 'berries');
    const reserve = Math.max(0, Number(POLICY.berryReserve) || 0);
    const deficit = Math.max(0, reserve - berries);
    const eatTo = need < POLICY.lowNeedExit ? Math.ceil((POLICY.lowNeedExit - need) / rules.BERRY_HUNGER_RESTORE) : 0;
    const want = Math.max(1, deficit + eatTo, eatTo || deficit || 1);
    const best = this._pickBest(rec, ['berries'], { berries: 2 });
    if (!best) return { started: false };
    const steps = this._planForCandidate(rec, best, need, want);
    if (!steps) return { started: false };
    const r = this._launchSelfJob(rec, now, best, steps, { auto: true, lowPriority: true });
    return { ...r, item: 'berries' };
  }
  // Eat carried berries through the existing authoritative eat + hysteresis
  // state machine when needs are low but above the survival pre-emption
  // threshold (lowNeedEnter). Survival pre-emption keeps owning the critical
  // case; this only starts the same state for a low-but-not-critical idle bot.
  _beginAutoEat(rec, now) {
    const id = rec.id;
    if (this.survival.has(id)) return true;
    if (this.runtime.actions.isBusy(id) || this.runtime.worker.isActive(id)) return false;
    const state = { phase: 'eat', actionId: null, resumeRunId: null, startedAt: now, eaten: 0, auto: true };
    this.survival.set(id, state);
    if (!this._startEat(rec, state)) { this.survival.delete(id); return false; }
    this.stats.autoMeals++;
    this.runtime.record('discovery:auto_eat_started', { botId: id, hunger: Math.round(rec.player.hunger * 10) / 10, water: Math.round(rec.player.water * 10) / 10, berries: count(rec, 'berries') });
    return true;
  }
  _autoChestUid(rec, options = {}) {
    const group = options.group || null;
    const uid = group && group.base && group.base.chestUid ? String(group.base.chestUid) : null;
    if (!uid) return null;
    const c = this.room.world.deployables.get(uid);
    return c && (c.type === 'chest' || c.type === 'small_chest') ? uid : null;
  }
  // Called by IdleRecoveryRuntime for a living, idle member of an enabled
  // strategy-auto team. Every run starts as lowPriority WorkerRunner work, so
  // construction / armament / raid / scout / defence can pre-empt it at any
  // time; the discovery maps still track and reconcile it.
  tickAutoIdle(rec, now, options = {}) {
    const id = rec.id, p = rec.player, k = this.runtime.knowledge;
    if (!k || !p || p.alive === false || !(p.health > 0)) return { status: 'none' };
    if (this.survival.has(id)) return { status: 'pending', reason: 'eating' };
    if (this.searches.has(id) || this.jobs.has(id)) return { status: 'pending', reason: 'tracked' };
    if (this.runtime.actions.isBusy(id) || this.runtime.worker.isActive(id)) return { status: 'pending', reason: 'busy' };
    const need = Math.min(p.hunger, p.water), berries = count(rec, 'berries');
    const reserve = Math.max(0, Number(POLICY.berryReserve) || 0);
    const lowNeedExit = Number(POLICY.lowNeedExit) || 60;
    // Keep self-directed searches local to the group's home base (fall back to
    // the bot's own position when no base/home is registered).
    const group = options.group || null;
    const hb = group && (group.home || group.base) || null;
    const anchor = hb && finite(hb.x) && finite(hb.z) ? { x: Number(hb.x), z: Number(hb.z) } : null;
    const searchOptions = { lowPriority: true, auto: true, anchor, radii: [8, 12, 18] };
    // 1. Food first: eat what is carried when low, then forage when low on
    //    needs or out of the berry reserve (known ripe bush, else real search).
    if (need < lowNeedExit && berries > 0) {
      if (this._beginAutoEat(rec, now)) return { status: 'started', kind: 'eat', item: 'berries', runId: null };
    }
    const wantFood = need < (Number(POLICY.foodSearchEnter) || 55) || berries < reserve;
    if (wantFood) {
      if (this._startAutoFood(rec, now).started) {
        const j = this.jobs.get(id);
        return { status: 'started', kind: 'food', item: 'berries', runId: j ? j.runId : null };
      }
      if (this._startExplore(rec, now, 'auto_food', 'berries', searchOptions)) {
        const s = this.searches.get(id);
        return { status: 'started', kind: 'search', item: 'berries', runId: s ? s.runId : null };
      }
      return now < (this.nextExploreAt.get(id) || 0) ? { status: 'pending', reason: 'food_search_backoff' } : { status: 'none' };
    }
    // 2. Haul surplus to the group's real base chest so gathered stock is
    //    actually useful (berries keep the reserve; bots never deposit tools).
    if (this._startHaul(rec, now, { homeChestUid: this._autoChestUid(rec, options), lowPriority: true, auto: true })) {
      const j = this.jobs.get(id);
      return { status: 'started', kind: 'haul', runId: j ? j.runId : null };
    }
    // 3. Wood / stone / cloth gathering from known real targets.
    const g = this._startAutoGather(rec, now, ['wood', 'stone', 'cloth']);
    if (g.started) return { status: 'started', kind: 'gather', item: g.item, runId: g.runId };
    // 4. Nothing known yet: look for real resource scenery (low priority; the
    //    next idle decision re-plans from what was actually perceived).
    if (this._startExplore(rec, now, 'auto_work', null, searchOptions)) {
      const s = this.searches.get(id);
      return { status: 'started', kind: 'search', item: null, runId: s ? s.runId : null };
    }
    if (now < (this.nextExploreAt.get(id) || 0)) return { status: 'pending', reason: 'work_search_backoff' };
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
