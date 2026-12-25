'use strict';
// Idle recovery after a task completes.
//
// The manager / construction / exploration controllers all assign the next
// job when there is one. Sometimes there is not: a site is complete, a gather
// node was exhausted, or a bill is blocked waiting for resources. Previously
// the bot simply stood wherever its last task ended ("completed" in the HUD)
// and did nothing. This layer runs after every higher-priority controller and
// gives such a bot one useful default: walk home (inside its own base, at its
// team's chest when one exists), using the ordinary WorkerRunner + layered
// navigator + real door gates. It never teleports, never moves items, and
// never cancels work: it only starts a goto run when the bot has no worker
// run, no action, no move, no fight and no autonomous exploration.
const interior = require('./interior');

const CHESTS = new Set(['chest', 'small_chest']);
const IDLE_GRACE_MS = 700;       // let managers/construction assign next work first
// Strategy-auto self-directed work starts only after the team member has been
// genuinely idle for a moment (and after any real job it just finished), so a
// short gap between armament and the raid that follows is never filled by a
// foraging trip that would pull the bot away.
const AUTO_IDLE_GRACE_MS = 3000;
const HOME_RETRY_MS = 9000;      // a failed/unreachable home is retried later
const AT_HOME_RADIUS = 3.6;      // inside the room and near the home chest
const OPEN_HOME_RADIUS = 2.0;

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
  // finishes, normal idle recovery applies again.
  _ownedByBatchController(rec) {
    const id = rec.id;
    // A crew on an in-progress construction site is still owned by that site:
    // even between orders its members stay on the work site (and their routes
    // to/from the chest cross pending placement spots such as sleeping bags).
    // Sending them on a fallback home walk mid-build can collide with a
    // teammate's placement. Once the site is complete, normal idle recovery
    // takes them home. A paused/stopped site is no longer active work.
    const constructions = this.runtime.constructions;
    if (constructions && typeof constructions.list === 'function') {
      for (const site of constructions.list()) {
        if (!site || site.status !== 'active') continue;
        const crew = Array.isArray(site.crew) && site.crew.length ? site.crew : [site.owner];
        if (crew.includes(id)) return true;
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
  // Strategy auto: a team whose enabled strategy group has auto ON wants its
  // otherwise idle members doing real self-directed work (food first, then
  // wood/stone/cloth) instead of standing at base. The scout and any pending
  // home-defence arming run keep their own bot; everyone else who is not owned
  // by a construction/raid/defence controller is handed to Discovery, whose
  // low-priority runs any real job can pre-empt.
  // Hostile contact close to home (fresh belief of an enemy base or defender
  // within 40 m, or a live group alert): auto-idle must not send members off
  // to forage/gather where they would lose observation and readiness. Those
  // members keep the ordinary home/hold fallback; armament, scouting and
  // defence own the situation.
  _closeContact(group, now) {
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
  _autoGroupFor(rec, now) {
    const team = this._team(rec);
    if (!team) return null;
    const strategy = this.runtime.strategy;
    const group = strategy && strategy.groups ? strategy.groups.get(team) : null;
    if (!group || !group.enabled || !group.auto) return null;
    // Team armament is the group's first post-base goal: until every living
    // member is really armed the team still needs its people on the armory /
    // gather work, so low-priority foraging must not pull them away.
    const arm = group.armament;
    if (!arm || !arm.complete) return null;
    if (this._closeContact(group, now === undefined ? Date.now() : now)) return null;
    const trip = strategy.trips && typeof strategy.trips.get === 'function' ? strategy.trips.get(team) : null;
    if (trip && trip.botId === rec.id) return null;
    if (strategy.pendingDefenders && typeof strategy.pendingDefenders.has === 'function' && strategy.pendingDefenders.has(rec.id)) return null;
    return group;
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

  // Called once per living, grounded, non-busy bot after all work controllers
  // had their chance to assign something. Returns true when it starts a home
  // walk (the caller stops routing for this tick).
  tickBot(rec, now) {
    const p = rec.player, id = rec.id;
    if (!p || p.alive === false || !(p.health > 0)) { this.states.delete(id); return false; }
    // A low-need survival episode (eat / forage / travel for real food) owns
    // the bot even between actions; never start a home walk or auto job on top
    // of it. Ordinary idle recovery resumes as soon as it finishes.
    if (this.runtime.discovery && this.runtime.discovery.survival && this.runtime.discovery.survival.has(id)) { this.states.delete(id); return false; }
    // Authored fixed routes and autonomous exploration own themselves.
    if (rec.route && Array.isArray(rec.route.points) && rec.route.points.length && rec.route.speed > 0) { this.states.delete(id); return false; }
    if (this.runtime.discovery && this.runtime.discovery.autonomous && this.runtime.discovery.autonomous.has(id)) { this.states.delete(id); return false; }
    if (this._ownedByBatchController(rec)) { this.states.delete(id); return false; }
    // Strategy auto: hand an otherwise idle team member to Discovery for real
    // self-directed work (food first when low/out of reserve, otherwise
    // wood/stone/cloth gathering, hauling surplus to the base chest). Every
    // run is low-priority WorkerRunner work, so construction, armament, raids
    // and scouts pre-empt it. Non-auto teams never enter this branch and keep
    // the original walk-home fallback below unchanged.
    const autoGroup = this._autoGroupFor(rec, now);
    if (autoGroup && this.runtime.discovery && typeof this.runtime.discovery.tickAutoIdle === 'function') {
      // Only after a real idle beat: a freshly finished non-auto job (armament,
      // mission, construction, scouting run) or a freshly idle bot waits
      // AUTO_IDLE_GRACE_MS before self-directed work starts.
      const isAutoTask = (t) => !!t && /^(discover |explore |haul to chest)/.test(t.name || '');
      const lastTask = this.room.botTask(id);
      let ast = this.states.get(id);
      if (lastTask && !isAutoTask(lastTask) && ['done', 'failed', 'cancelled'].includes(lastTask.status)) {
        const endedAt = Number(lastTask.endedAt) || Number(lastTask.updatedAt) || now;
        if (now - endedAt < AUTO_IDLE_GRACE_MS) {
          this.states.set(id, { status: 'auto_idle', homeKey: 'auto', homeKind: 'auto', autoSince: endedAt });
          return false;
        }
        if (!ast || (ast.status !== 'auto_work' && ast.status !== 'auto_wait')) {
          const since = ast && ast.autoSince !== undefined ? ast.autoSince : endedAt;
          if (!ast || ast.autoSince === undefined) { this.states.set(id, { status: 'auto_idle', homeKey: 'auto', homeKind: 'auto', autoSince: since }); return false; }
        }
      }
      if (!ast || (ast.status !== 'auto_work' && ast.status !== 'auto_wait')) {
        if (!ast || ast.status !== 'auto_idle' || ast.autoSince === undefined) {
          this.states.set(id, { status: 'auto_idle', homeKey: 'auto', homeKind: 'auto', autoSince: now });
          return false;
        }
        if (now - ast.autoSince < AUTO_IDLE_GRACE_MS) return false;
      }
      const res = this.runtime.discovery.tickAutoIdle(rec, now, { group: autoGroup });
      if (res && res.status === 'started') {
        const prev = this.states.get(id);
        if (!prev || prev.status !== 'auto_work' || prev.runId !== res.runId || prev.kind !== res.kind) {
          this.stats.autoWorks = (this.stats.autoWorks || 0) + 1;
          this._record(rec, 'idle:auto_work', { kind: res.kind, item: res.item || null, runId: res.runId || null });
        }
        this.states.set(id, { status: 'auto_work', homeKey: 'auto', homeKind: 'auto', kind: res.kind, item: res.item || null, runId: res.runId || null, startedAt: now });
        return true;
      }
      if (res && res.status === 'pending') {
        // Waiting on a short search backoff or a food/eat action: stay on
        // self-directed duty rather than starting a home walk.
        this.states.set(id, { status: 'auto_wait', homeKey: 'auto', homeKind: 'auto', reason: res.reason || null, at: now });
        return false;
      }
      // status 'none': no known self-directed work at all -> fall through to
      // the ordinary home fallback.
    }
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
      } else st.runId = null;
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
      ...(st.status === 'auto_work' || st.status === 'auto_wait' ? { autoKind: st.kind || null, autoItem: st.item || null } : {}) };
  }
  snapshot() { return { stats: { ...this.stats }, bots: [...this.states.entries()].map(([botId, s]) => ({ botId, ...this.describe(botId) })) }; }
}

module.exports = { IdleRecoveryRuntime, IDLE_GRACE_MS, HOME_RETRY_MS, AT_HOME_RADIUS };
