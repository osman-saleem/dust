'use strict';
// Idle recovery after a task completes (owner revamp: universal idle work).
//
// The manager / construction / exploration controllers all assign the next
// job when there is one. Sometimes there is not: a site is complete, a gather
// node was exhausted, a bill is blocked waiting for resources, or the bot is an
// ordinary team member with nothing queued. Previously the bot simply stood
// wherever its last task ended ("completed" in the HUD) and did nothing.
//
// This layer runs after every higher-priority controller. For a genuinely idle
// bot it first offers real self-directed work through Discovery.tickAutoIdle
// (food first when needs are low or the carried berry reserve is short, then
// hauling surplus to the bot's own/team/base chest, then wood/stone/cloth
// gathering, then a local search for real scenery). Every auto run is
// lowPriority WorkerRunner work, so any real construction / armament / raid /
// scout / defence / mission order pre-empts it. When there is truly nothing to
// do (empty world, no base stock, no health/needs issue) it falls back to the
// original default: walk home (inside its own base, at its team's chest when
// one exists) using the ordinary WorkerRunner + layered navigator + real door
// gates. It never teleports, never moves items, and never cancels work.
const interior = require('./interior');

const CHESTS = new Set(['chest', 'small_chest']);
// Short universal idle grace: let managers / construction dispatch a real order
// due this tick before self-directed low-priority work starts. Active
// construction crews are only eligible when they have no claim/worker run.
const IDLE_GRACE_MS = 700;
const HOME_RETRY_MS = 9000;      // a failed/unreachable home is retried later
const AT_HOME_RADIUS = 3.6;      // inside the room and near the home chest
const OPEN_HOME_RADIUS = 2.0;
const AUTO_TASK_RE = /^(discover |explore |haul to chest)/;

function finite(n) { return Number.isFinite(Number(n)); }
function round(n, p = 2) { const m = 10 ** p; return Math.round(Number(n) * m) / m; }

class IdleRecoveryRuntime {
  constructor(runtime) {
    this.runtime = runtime;
    this.room = runtime.room;
    this.states = new Map();
    this.stats = { homeReturnsStarted: 0, homeReturnsDone: 0, homeReturnsFailed: 0, atHome: 0, autoWorks: 0 };
  }
  reset() { this.states.clear(); this.stats = { homeReturnsStarted: 0, homeReturnsDone: 0, homeReturnsFailed: 0, atHome: 0, autoWorks: 0 }; }

  _team(rec) {
    const t = rec && rec.player && rec.player.teamId;
    return t && t !== 'neutral' ? String(t) : null;
  }
  _teamOfOwner(owner) {
    const b = this.runtime.get(owner);
    if (b && b.player) return String(b.player.teamId || 'neutral');
    const p = this.room.world.players.get(owner);
    return p && p.teamId ? String(p.teamId) : null;
  }
  _chestHome(rec, chest, kind) {
    if (!chest || !CHESTS.has(chest.type) || !chest.data) return null;
    const x = Number(chest.data.x), y = Number(chest.data.base), z = Number(chest.data.z);
    if (![x, y, z].every(Number.isFinite)) return null;
    return { key: 'chest:' + chest.uid, kind, chestUid: chest.uid, x, y, z };
  }
  // Multi-bot mission/defence batches observe their members' completed worker
  // runs by id (`room.botTask` reads lastByBot). Starting an unrelated home
  // run for a squad member whose short leg already finished would replace
  // lastByBot and make the batch look "lost", so bots owned by an active
  // mission or an arming defence are never touched here. Once the controller
  // finishes, normal idle recovery applies again. A crew member with an
  // in-flight construction claim is likewise owned by construction; an active
  // site's *idle* crew member (no claim/worker run: a dispatch gap) is NOT
  // blocked here and may take low-priority auto work, which the next real
  // construction order pre-empts through WorkerRunner.start.
  // Strategy-auto's post-base armament ledger (`strategy-armament-<team>`,
  // plan name `<team> team armament`) is a BaseManager only so its bills get
  // the ordinary production/gather supply contracts. Its workers have NOT
  // been shown to conflict with low-priority universal idle work: the armament
  // bills need metal/HQ/sulfur and sit blocked/queued while the team is hungry
  // and unarmed. Such a manager therefore does NOT own its workers' idle tick
  // (an armament worker with a real running job is already skipped by the
  // worker.isActive gate before idle recovery runs; a ready armament order
  // pre-empts the low-priority auto run through WorkerRunner.start). Ordinary
  // campaign/armory managers keep the general ownership rule below.
  _isStrategyArmamentManager(m) {
    const plan = m && m.plan ? m.plan : null;
    if (!plan) return false;
    const planId = String(plan.id || (m && m.id) || '');
    const planName = String(plan.name || '').trim();
    return planId.startsWith('strategy-armament-') || /team armament$/i.test(planName);
  }
  _ownedByBatchController(rec) {
    const id = rec.id;
    // BaseManager production crews are owned by their active bill plan: their
    // workers must wait for the manager's next gather/craft order, not wander
    // off on universal idle work (chopping the manager's remaining raw trees /
    // carrying its ore away broke independent campaign production). Once the
    // manager is complete or stopped, normal idle work applies again. The
    // dedicated strategy armament manager is the one exception (see
    // _isStrategyArmamentManager): its idle workers take universal idle work.
    const managers = this.runtime.baseManagers;
    if (managers) {
      for (const m of (managers.values ? managers.values() : [])) {
        if (!m || m.running === false || m.complete || !m.plan || !Array.isArray(m.plan.workers) || !m.plan.workers.includes(id)) continue;
        if (this._isStrategyArmamentManager(m)) continue;
        return true;
      }
    }
    const missions = this.runtime.missions;
    if (missions) {
      for (const m of missions.missions ? missions.missions.values() : []) {
        if (m && m.status === 'active' && Array.isArray(m.squad) && m.squad.some((q) => q && q.botId === id)) return true;
      }
      for (const d of missions.defenses ? missions.defenses.values() : []) {
        if (d && d.state === 'arming' && Array.isArray(d.defenders) && d.defenders.some((q) => q && q.botId === id)) return true;
      }
    }
    const tactics = this.runtime.tactics;
    if (tactics && tactics.fighters) {
      const st = tactics.fighters.get(id);
      if (st && (st.order === 'breach' || st.pausedWorker)) return true;
    }
    return false;
  }
  // Active construction site the bot is crew on (if any) plus whether it has a
  // real in-flight claim/order. Filled sites (status complete/paused/legacy)
  // are not active work, so completed-site crews fall through to normal idle
  // recovery and get universal auto work.
  _constructionContext(rec) {
    const constructions = this.runtime.constructions;
    if (!constructions || typeof constructions.list !== 'function') return null;
    for (const site of constructions.list()) {
      if (!site || site.status !== 'active' || site.paused || site.legacy) continue;
      const crew = Array.isArray(site.crew) && site.crew.length ? site.crew : [site.owner];
      if (!crew.includes(rec.id)) continue;
      const claims = site.ledger && site.ledger.claims ? Object.values(site.ledger.claims) : [];
      const hasClaim = claims.some((c) => c && c.botId === rec.id);
      const x = Number(site.placement && site.placement.x), z = Number(site.placement && site.placement.z);
      return { site, hasClaim, anchor: Number.isFinite(x) && Number.isFinite(z) ? { x, z } : null };
    }
    return null;
  }
  // Hostile contact close to home (fresh belief of an enemy base or defender
  // within 40 m, or a live group alert): auto-idle must not send members off
  // to forage/gather where they would lose observation and readiness. Those
  // members keep the ordinary home/hold fallback; armament, scouting and
  // defence own the situation. Non-strategy teams have no group/beliefs here.
  _closeContact(group, now) {
    if (!group) return false;
    if (group.alert) return true;
    const base = group.home || group.base || null;
    if (!base || !Number.isFinite(Number(base.x)) || !Number.isFinite(Number(base.z))) return false;
    const bx = Number(base.x), bz = Number(base.z), R = 40;
    for (const belief of Object.values(group.beliefs || {})) {
      if (!belief) continue;
      for (const b of Array.isArray(belief.bases) ? belief.bases : []) {
        if (!b || now - Number(b.observedAt || 0) > 90000) continue;
        if (Math.hypot(Number(b.x) - bx, Number(b.z) - bz) <= R) return true;
      }
      for (const d of Object.values(belief.defenders || {})) {
        if (!d || now - Number(d.observedAt || 0) > 45000) continue;
        if (Math.hypot(Number(d.x) - bx, Number(d.z) - bz) <= R) return true;
      }
    }
    return false;
  }
  // Pick the bot's home in priority order: own strategy base chest, a completed
  // construction site's chest (or site centre), another own-team chest, then
  // an own-team sleeping bag. Returns null when the bot has no home at all.
  _homeFor(rec) {
    const p = rec.player, team = this._team(rec), world = this.room.world;
    if (!team) return null;
    const strategy = this.runtime.strategy;
    const group = strategy && strategy.groups ? strategy.groups.get(team) : null;
    if (group && group.base && group.base.chestUid) {
      const home = this._chestHome(rec, world.deployables.get(group.base.chestUid), 'base');
      if (home) return home;
    }
    // Completed crew site (the owner-visible "task complete" case).
    const sites = this.runtime.constructions && typeof this.runtime.constructions.list === 'function' ? this.runtime.constructions.list() : [];
    const mine = sites.filter((s) => s && Array.isArray(s.crew) && s.crew.includes(rec.id));
    const done = mine.filter((s) => s.status === 'complete').sort((a, b) => Number((b.stats && b.stats.completedAt) || 0) - Number((a.stats && a.stats.completedAt) || 0))[0];
    if (done) {
      const chests = this.runtime.constructions._siteChests(done);
      for (const c of chests || []) {
        const home = this._chestHome(rec, world.deployables.get(c.uid), 'site');
        if (home) return home;
      }
      if (done.placement && finite(done.placement.x) && finite(done.placement.z)) {
        return { key: 'site:' + done.id, kind: 'site', x: Number(done.placement.x), y: Number(done.placement.baseY) || 0, z: Number(done.placement.z) };
      }
    }
    // Another own-team chest (e.g. a manually-built base or sandbox fixtures
    // without a construction site). Prefer the nearest to this bot.
    if (world.deployables) {
      let best = null, bestD = Infinity;
      for (const d of world.deployables.values()) {
        if (!d || !CHESTS.has(d.type) || !d.data) continue;
        if (this._teamOfOwner(d.owner) !== team) continue;
        const x = Number(d.data.x), z = Number(d.data.z);
        if (!finite(x) || !finite(z)) continue;
        const dd = Math.hypot(x - p.x, z - p.z);
        if (dd < bestD) { bestD = dd; best = d; }
      }
      if (best) return this._chestHome(rec, best, 'team-chest');
    }
    return null;
  }
  _isHome(rec, home) {
    const p = rec.player;
    if (home.chestUid) {
      const c = this.room.world.deployables.get(home.chestUid);
      if (!c || !c.data) return false;
      return Math.hypot(p.x - Number(c.data.x), p.z - Number(c.data.z)) <= AT_HOME_RADIUS &&
        interior.isPointInside(this.room, c, { x: p.x, y: p.y, z: p.z });
    }
    return Math.hypot(p.x - home.x, p.z - home.z) <= OPEN_HOME_RADIUS && Math.abs(p.y - home.y) <= 1.2;
  }
  _startHome(rec, home, now) {
    const activities = this.runtime.activities;
    if (!activities || !activities.enabled || !this.runtime.worker) return null;
    let pick = null;
    if (home.chestUid) {
      const c = this.room.world.deployables.get(home.chestUid);
      if (!c || !c.data) return null;
      const base = Number(c.data.base), point = [Number(c.data.x), base + 0.4, Number(c.data.z)];
      const accept = (pt) => interior.isPointInside(this.room, c, pt);
      // Prefer an interior stance at the home chest (so a bot finishing work
      // ends up inside its base, not outside against the wall). Open-platform
      // chests accept every stance, so the same call covers both.
      pick = activities.chooseApproach(rec, Number(c.data.x), Number(c.data.z), point, 4.2, 1.5, base, { acceptGoal: accept });
      if (!pick || !pick.ok) pick = activities.chooseApproach(rec, Number(c.data.x), Number(c.data.z), point, 4.2, 1.5, base, {});
    } else {
      pick = activities.chooseApproach(rec, home.x, home.z, [home.x, home.y + 0.6, home.z], 3.0, 1.2, Number.isFinite(home.y) ? home.y : undefined, {});
    }
    if (!pick || !pick.ok) return { ok: false, reason: pick && pick.reason || 'no_approach' };
    const steps = [{ type: 'goto', x: pick.goal.x, z: pick.goal.z, label: 'Return home', ...(Number.isFinite(Number(pick.goal.y)) ? { y: Number(pick.goal.y) } : {}) }];
    // lowPriority marks this fallback as pre-emptible: any manager,
    // construction, armory, raid or combat controller that claims the bot
    // cancels it and starts real work. The home walk never blocks real work.
    const res = this.runtime.worker.start(rec.id, { name: 'return home', speed: 2.4, steps, lowPriority: true });
    if (!res || !res.ok) return { ok: false, reason: res && res.reason || 'worker_start_failed' };
    return { ok: true, runId: res.runId, goal: pick.goal, ring: pick.ring };
  }
  _record(rec, type, data) { try { this.runtime.record(type, { botId: rec.id, ...data }); } catch (e) { /* ignore */ } }

  // Context for universal self-directed work (any team: strategy-auto is not
  // required and armament completion is not a gate). Returns null when hostile
  // contact close to home says "hold", or when there is no Discovery runtime.
  _autoWorkContext(rec, now, siteCtx) {
    const team = this._team(rec);
    const strategy = this.runtime.strategy;
    const group = team && strategy && strategy.groups ? strategy.groups.get(team) : null;
    if (this._closeContact(group, now === undefined ? Date.now() : now)) return null;
    const home = this._homeFor(rec);
    if (siteCtx && siteCtx.site) {
      // Active construction crew without a claim: anchor on the site so any
      // fallback food/resource work is short and local while the build runs.
      return { group, site: siteCtx.anchor ? { x: siteCtx.anchor.x, z: siteCtx.anchor.z } : null, activeSite: true, anchor: siteCtx.anchor, homeChestUid: home && home.chestUid ? home.chestUid : null };
    }
    return { group, site: null, activeSite: false, anchor: home ? { x: home.x, z: home.z } : null, homeChestUid: home && home.chestUid ? home.chestUid : null };
  }
  // One universal auto-idle decision. Returns { started, handled }: `started`
  // when a low-priority Discovery run was begun this tick; `handled` when the
  // bot stays on self-directed duty / idle grace and the home fallback must not
  // run. handled=false lets the ordinary home walk logic below take over.
  _autoIdleStep(rec, now, options) {
    const id = rec.id, st = this.states.get(id);
    const onDuty = !!(st && (st.status === 'auto_work' || st.status === 'auto_wait'));
    // Home walk / at-home / retry states belong to the home fallback: do not
    // reset their grace. An at-home bot is probed for new work once per idle
    // beat, so it starts working as soon as real work/resources are available.
    if (st && st.status === 'going_home') return { started: false, handled: false };
    if (st && (st.status === 'idle' || st.status === 'cooldown')) return { started: false, handled: false };
    if (st && st.status === 'at_home') {
      const probeAt = Number(st.probedAt || st.atHomeSince || 0);
      if (now - probeAt < IDLE_GRACE_MS) return { started: false, handled: true };
    } else if (!onDuty) {
      // Short ~700 ms idle grace so a construction/manager/strategy order due
      // this tick wins before self-directed work starts.
      let since = st && st.autoSince !== undefined ? Number(st.autoSince) : null;
      if (since === null) {
        const lastTask = this.room.botTask(id);
        let endedAt = now;
        if (lastTask && !AUTO_TASK_RE.test(lastTask.name || '') && ['done', 'failed', 'cancelled'].includes(lastTask.status)) {
          const e = Number(lastTask.endedAt) || Number(lastTask.updatedAt) || now;
          endedAt = now - e < IDLE_GRACE_MS ? e : now;
        }
        since = endedAt;
      }
      if (now - since < IDLE_GRACE_MS) {
        this.states.set(id, { status: 'auto_idle', homeKey: 'auto', homeKind: 'auto', autoSince: since });
        return { started: false, handled: true };
      }
    }
    const res = this.runtime.discovery.tickAutoIdle(rec, now, options);
    if (res && res.status === 'started') {
      const prev = this.states.get(id);
      if (!prev || prev.status !== 'auto_work' || prev.runId !== res.runId || prev.kind !== res.kind) {
        this.stats.autoWorks = (this.stats.autoWorks || 0) + 1;
        this._record(rec, 'idle:auto_work', { kind: res.kind, item: res.item || null, runId: res.runId || null });
      }
      this.states.set(id, { status: 'auto_work', homeKey: 'auto', homeKind: 'auto', kind: res.kind, item: res.item || null, runId: res.runId || null, startedAt: now });
      return { started: true, handled: true };
    }
    if (res && res.status === 'pending') {
      // Waiting on a short search backoff, a boundary meal or a tracked run:
      // stay on self-directed duty rather than starting a home walk.
      this.states.set(id, { status: 'auto_wait', homeKey: 'auto', homeKind: 'auto', reason: res.reason || null, at: now });
      return { started: false, handled: true };
    }
    // Nothing self-directed to do now. An at-home bot keeps its at_home state
    // and retries after the next idle beat; anything else falls to home logic.
    if (st && st.status === 'at_home') { st.probedAt = now; return { started: false, handled: true }; }
    return { started: false, handled: false };
  }

  // Called once per living, grounded, non-busy bot after all work controllers
  // had their chance to assign something. Returns true when it starts a home
  // walk or self-directed work run (the caller stops routing for this tick).
  tickBot(rec, now) {
    const p = rec.player, id = rec.id;
    if (!p || p.alive === false || !(p.health > 0)) { this.states.delete(id); return false; }
    // A boundary meal of real carried berries owns the bot only for the short
    // eat action; never start a home walk or auto job on top of it. Ordinary
    // idle recovery resumes as soon as the meal finishes.
    if (this.runtime.discovery && this.runtime.discovery.survival && this.runtime.discovery.survival.has(id)) { this.states.delete(id); return false; }
    // Authored fixed routes and autonomous exploration own themselves.
    if (rec.route && Array.isArray(rec.route.points) && rec.route.points.length && rec.route.speed > 0) { this.states.delete(id); return false; }
    if (this.runtime.discovery && this.runtime.discovery.autonomous && this.runtime.discovery.autonomous.has(id)) { this.states.delete(id); return false; }
    // A direct /walkto or other terrain-walker route owns the bot while it is
    // walking. Starting low-priority auto work underneath it would replace the
    // walker (the bot would appear to "arrive" while actually being carried to
    // a resource), so idle recovery stays completely out of the way until the
    // route really ends.
    const terrainWalker = this.runtime.terrainWalker;
    if (terrainWalker && typeof terrainWalker.isWalking === 'function' && terrainWalker.isWalking(id)) { this.states.delete(id); return false; }
    // Active construction crew: a member with a real claim/order in flight is
    // owned by construction (never stolen); an idle member with no order (a
    // dispatch gap) is eligible for low-priority auto work anchored on the site.
    const siteCtx = this._constructionContext(rec);
    if (siteCtx && siteCtx.hasClaim) { this.states.delete(id); return false; }
    if (this._ownedByBatchController(rec)) { this.states.delete(id); return false; }
    if (this.runtime.discovery && typeof this.runtime.discovery.tickAutoIdle === 'function') {
      const auto = this._autoWorkContext(rec, now, siteCtx);
      if (auto) {
        const step = this._autoIdleStep(rec, now, auto);
        if (step.started || step.handled) return step.started;
      }
    }
    // Active construction crew without a dispatchable order this tick stays on
    // its site (never walks home mid-build); a real order is dispatched by
    // construction.tick before idle next tick and pre-empts auto work.
    if (siteCtx && siteCtx.site) {
      const prev = this.states.get(id);
      if (!prev || prev.status !== 'site_idle' || prev.siteId !== siteCtx.site.id) {
        this.states.set(id, { status: 'site_idle', siteId: siteCtx.site.id, homeKey: 'site', homeKind: 'site', since: now });
      }
      return false;
    }
    // Ordinary home fallback: only reached when there is truly nothing useful
    // to do (no food/forage, no surplus haul, no known resource, no work
    // scenery in the world, no own/team home -> nothing at all).
    const home = this._homeFor(rec);
    if (!home) { this.states.delete(id); return false; }
    let st = this.states.get(id);
    // A previous home walk finished/failed while we were not looking.
    if (st && st.status === 'going_home') {
      const task = this.room.botTask(id);
      if (task && task.id === st.runId && task.status === 'done') {
        const finishedRunId = st.runId;
        st.status = 'at_home'; st.atHomeSince = now; st.homeKey = home.key; st.runId = null;
        this.stats.homeReturnsDone++;
        this._record(rec, 'idle:home_arrived', { homeKind: home.kind, runId: finishedRunId });
        return false; // next tick verifies actual position; re-walks if it stopped short
      }
      if (task && task.id === st.runId && (task.status === 'failed' || task.status === 'cancelled')) {
        st.status = 'cooldown'; st.retryAt = now + HOME_RETRY_MS; st.reason = task.reason || task.status;
        this.stats.homeReturnsFailed++;
        this._record(rec, 'idle:home_failed', { reason: st.reason, runId: st.runId });
        return false;
      }
      if (!task || task.id !== st.runId) {
        // The run was replaced (priority looting) or the worker reset: look again.
        st = null;
      } else return false;
    }
    if (st && st.status === 'cooldown' && now < st.retryAt) return false;
    if (this._isHome(rec, home)) {
      if (!st || st.status !== 'at_home' || st.homeKey !== home.key) {
        this.states.set(id, { status: 'at_home', homeKey: home.key, homeKind: home.kind, atHomeSince: now });
        this.stats.atHome++;
        this._record(rec, 'idle:at_home', { homeKind: home.kind });
      } else { st.runId = null; if (st.probedAt === undefined) st.probedAt = st.atHomeSince || now; }
      return false;
    }
    const staleAtHome = st && st.status === 'at_home';
    if (!st || st.status !== 'idle' || st.homeKey !== home.key || staleAtHome) {
      // First idle observation (or the bot has been away from home): wait a
      // short grace period so a manager/construction order due this tick wins.
      this.states.set(id, { status: 'idle', homeKey: home.key, homeKind: home.kind, idleSince: now });
      return false;
    }
    if (now - st.idleSince < IDLE_GRACE_MS) return false;
    const started = this._startHome(rec, home, now);
    if (!started || !started.ok) {
      st.status = 'cooldown'; st.retryAt = now + HOME_RETRY_MS; st.reason = started && started.reason || 'start_failed';
      this.stats.homeReturnsFailed++;
      this._record(rec, 'idle:home_unreachable', { reason: st.reason, homeKind: home.kind });
      return false;
    }
    this.states.set(id, { status: 'going_home', homeKey: home.key, homeKind: home.kind, runId: started.runId, startedAt: now });
    this.stats.homeReturnsStarted++;
    this._record(rec, 'idle:return_home', { homeKind: home.kind, home: [round(home.x), round(home.z)], goal: [round(started.goal.x), round(started.goal.z)] });
    return true;
  }

  describe(botId) {
    const st = this.states.get(String(botId));
    if (!st) return null;
    return { status: st.status, homeKind: st.homeKind || null, homeKey: st.homeKey || null, runId: st.runId || null,
      atHomeSince: st.atHomeSince || null, retryAt: st.retryAt || null, reason: st.reason || null,
      ...(st.status === 'auto_work' || st.status === 'auto_wait' ? { autoKind: st.kind || null, autoItem: st.item || null } : {}),
      ...(st.status === 'site_idle' ? { siteId: st.siteId || null } : {}) };
  }
  snapshot() { return { stats: { ...this.stats }, bots: [...this.states.entries()].map(([botId, s]) => ({ botId, ...this.describe(botId) })) }; }
}

module.exports = { IdleRecoveryRuntime, IDLE_GRACE_MS, HOME_RETRY_MS, AT_HOME_RADIUS };
