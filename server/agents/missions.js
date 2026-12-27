'use strict';
// Phase 7 first slice: campaign state and a mission controller for one raid.
//
// A campaign states the objective and a strike package as real items. The
// mission controller watches the physical world, checks BaseManager readiness
// against actual chest slots, then drives real bots through the mission using
// the existing WorkerRunner, ActionRuntime, NavigationRuntime and
// TacticalRuntime. Nothing here teleports an item or a bot: every withdrawal,
// movement, C4 plant, shot and deposit is an ordinary server action, and every
// phase change is derived from the resulting world state.
const { cleanText } = require('../util');
const { countInventory } = require('./actions');
const { stockAt } = require('./base-manager');

const MISSION_PHASES = Object.freeze(['preparing', 'equipping', 'scouting', 'staging', 'travel', 'breach', 'assault', 'loot', 'returning', 'depositing', 'complete', 'failed']);
const TERMINAL_PHASES = new Set(['complete', 'failed']);
const AMMO_BY_WEAPON = { rifle: 'rifle_bullets', uzi: '9mm_bullets', bow: 'arrow' };
const PHASE_TIMEOUTS_MS = { equipping: 90000, scouting: 180000, staging: 120000, travel: 180000, breach: 180000, assault: 300000, loot: 120000, returning: 120000, depositing: 120000 };
const FIGHTER_OPTION_KEYS = ['reactionMs', 'aimErrorDeg', 'sightRange', 'attackRange', 'retreatHealth'];

// Allowed state transitions. `failed` is reachable from every live phase.
const MISSION_TRANSITIONS = Object.freeze({
  preparing: Object.freeze(['equipping', 'failed']),
  equipping: Object.freeze(['scouting', 'staging', 'failed']),
  scouting: Object.freeze(['staging', 'failed']),
  staging: Object.freeze(['travel', 'failed']),
  travel: Object.freeze(['breach', 'assault', 'failed']),
  breach: Object.freeze(['assault', 'failed']),
  assault: Object.freeze(['loot', 'failed']),
  loot: Object.freeze(['returning', 'failed']),
  returning: Object.freeze(['depositing', 'failed']),
  depositing: Object.freeze(['complete', 'failed']),
  complete: Object.freeze([]),
  failed: Object.freeze([]),
});

function normalizeItems(raw) {
  const out = [];
  const add = (itemId, count) => {
    if (typeof itemId !== 'string' || !itemId) return;
    const n = Math.floor(Number(count));
    if (!Number.isFinite(n) || n <= 0) return;
    const found = out.find((x) => x.itemId === itemId);
    if (found) found.count += n; else out.push({ itemId, count: n });
  };
  if (Array.isArray(raw)) for (const r of raw) if (r && typeof r === 'object') add(r.itemId !== undefined ? r.itemId : r.id, r.count !== undefined ? r.count : r.want);
  else if (raw && typeof raw === 'object') for (const [itemId, count] of Object.entries(raw)) add(itemId, count);
  return out;
}

function normalizeSquad(raw, breacherId) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (!m || typeof m !== 'object' || Array.isArray(m)) continue;
    const botId = typeof m.botId === 'string' ? m.botId : (typeof m.id === 'string' ? m.id : '');
    if (!botId) continue;
    const weapon = typeof m.weapon === 'string' && m.weapon ? m.weapon : 'rifle';
    let role = ['leader', 'breacher', 'follower'].includes(m.role) ? m.role : (i === 0 ? 'leader' : 'follower');
    if (breacherId && botId === breacherId) role = 'breacher';
    const entry = {
      botId, role, weapon,
      ammoId: typeof m.ammoId === 'string' && m.ammoId ? m.ammoId : (AMMO_BY_WEAPON[weapon] || null),
      ammo: Math.max(0, Math.floor(Number(m.ammo) || 0)),
      charges: Math.max(0, Math.floor(Number(m.charges) || 0)),
      name: cleanText(typeof m.name === 'string' ? m.name : botId, 32, botId),
    };
    for (const k of FIGHTER_OPTION_KEYS) if (m[k] !== undefined && Number.isFinite(Number(m[k]))) entry[k] = Number(m[k]);
    if (m.health !== undefined && Number.isFinite(Number(m.health)) && Number(m.health) > 0) entry.health = Number(m.health);
    out.push(entry);
  }
  return out;
}

function pointOf(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!Number.isFinite(Number(raw.x)) || !Number.isFinite(Number(raw.z))) return null;
  return { x: Number(raw.x), z: Number(raw.z) };
}

class MissionRuntime {
  constructor(room, runtime) {
    this.room = room; this.runtime = runtime;
    this.missions = new Map();
    this.defenses = new Map();
    this.nextMissionSeq = 1;
    this.nextDefenseSeq = 1;
    this.stats = { created: 0, completed: 0, failed: 0, phaseChanges: 0, defensesCreated: 0, defensesArmed: 0 };
  }
  reset() {
    this.missions.clear(); this.defenses.clear(); this.nextMissionSeq = 1; this.nextDefenseSeq = 1;
    this.stats = { created: 0, completed: 0, failed: 0, phaseChanges: 0, defensesCreated: 0, defensesArmed: 0 };
  }
  create(def) {
    if (!def || typeof def !== 'object' || Array.isArray(def)) throw new Error('mission definition required');
    const baseId = cleanText(typeof def.id === 'string' ? def.id : 'mission-' + this.nextMissionSeq++, 48, 'mission-' + this.nextMissionSeq++);
    let id = baseId; let n = 2;
    while (this.missions.has(id)) id = baseId.slice(0, 44) + '-' + (n++);
    const mission = new MissionController(this, { ...def, id });
    this.missions.set(mission.id, mission);
    this.stats.created++;
    this.runtime.record('mission:created', { missionId: mission.id, name: mission.name, teamId: mission.teamId, managerId: mission.managerId, squad: mission.squad.map((m) => m.botId) });
    return mission;
  }
  createDefense(def) {
    if (!def || typeof def !== 'object' || Array.isArray(def)) throw new Error('defense definition required');
    const baseId = cleanText(typeof def.id === 'string' ? def.id : 'defense-' + this.nextDefenseSeq++, 48, 'defense');
    let id = baseId, n = 2;
    while (this.defenses.has(id)) id = baseId.slice(0, 44) + '-' + (n++);
    const defense = new DefenseController(this, { ...def, id });
    this.defenses.set(defense.id, defense);
    this.stats.defensesCreated++;
    this.runtime.record('defense:created', { defenseId: defense.id, teamId: defense.teamId, managerId: defense.managerId, defenders: defense.defenders.map((m) => m.botId) });
    return defense;
  }
  // Called by AgentRuntime.tick before individual bots advance. A finished or
  // failed mission is a passive record; only active campaigns are evaluated.
  tick(now, dt) {
    for (const m of this.missions.values()) if (m.status === 'active') m.tick(now, dt);
    for (const d of this.defenses.values()) if (d.state !== 'disbanded') d.tick(now, dt);
  }
  get(id) { return this.missions.get(String(id)) || null; }
  snapshot(id) { const m = this.get(id); return m ? m.snapshot() : null; }
  list() { return [...this.missions.values()].map((m) => m.snapshot()); }
  getDefense(id) { return this.defenses.get(String(id)) || null; }
  defenseSnapshot(id) { const d = this.getDefense(id); return d ? d.snapshot() : null; }
  listDefenses() { return [...this.defenses.values()].map((d) => d.snapshot()); }
}

class MissionController {
  constructor(runtime, def) {
    this.runtime = runtime; this.agentRuntime = runtime.runtime; this.room = runtime.room;
    this.id = def.id;
    this.name = cleanText(typeof def.name === 'string' ? def.name : 'Raid Red base', 64, 'Raid Red base');
    this.campaign = cleanText(typeof def.campaign === 'string' ? def.campaign : this.name, 64, this.name);
    this.teamId = cleanText(typeof def.teamId === 'string' ? def.teamId : 'blue', 24, 'blue');
    this.squadId = cleanText(typeof def.squadId === 'string' ? def.squadId : this.teamId, 24, this.teamId);
    const manager = this.agentRuntime.baseManagers.get(String(def.managerId || ''));
    if (!manager) throw new Error('mission requires an existing BaseManager');
    this.manager = manager; this.managerId = manager.id;
    this.strikePackage = normalizeItems(def.strikePackage);
    if (!this.strikePackage.length) throw new Error('mission strikePackage required');
    this.breacherId = typeof def.breacherId === 'string' && def.breacherId ? def.breacherId : null;
    this.squad = normalizeSquad(def.squad, this.breacherId);
    if (!this.squad.length) throw new Error('mission squad required');
    if (!this.breacherId) { const b = this.squad.find((m) => m.role === 'breacher'); if (b) this.breacherId = b.botId; }
    this.sourceChestUid = typeof def.sourceChestUid === 'string' && def.sourceChestUid ? def.sourceChestUid : (manager.plan.targets[0] && manager.plan.targets[0].containerUid);
    if (!this.sourceChestUid) throw new Error('mission sourceChestUid required');
    const obj = def.objective && typeof def.objective === 'object' ? def.objective : {};
    this.objective = {
      wallUid: typeof obj.wallUid === 'string' && obj.wallUid ? obj.wallUid : null,
      chestUid: typeof obj.chestUid === 'string' && obj.chestUid ? obj.chestUid : null,
      defenderIds: Array.isArray(obj.defenderIds) ? obj.defenderIds.filter((x) => typeof x === 'string' && x) : [],
      loot: normalizeItems(obj.loot),
      targetKnown: true,
    };
    // Optional scouting: when the target location is not known at campaign
    // creation, the squad must physically search the authored points before
    // moving on. Discovery is a real proximity check to the hidden target; the
    // snapshot redacts target ids until then. Missions with a known target do
    // not use this phase at all.
    const scoutRaw = obj.scout && typeof obj.scout === 'object' ? obj.scout : (def.scout && typeof def.scout === 'object' ? def.scout : null);
    this.scout = null;
    if (scoutRaw) {
      const points = (Array.isArray(scoutRaw.points) ? scoutRaw.points : []).map(pointOf).filter(Boolean).slice(0, 32);
      const targetPoint = pointOf(scoutRaw.target || obj.targetPoint);
      if (points.length && targetPoint) {
        this.scout = { points, target: targetPoint, radius: Math.max(0.5, Math.min(20, Number(scoutRaw.radius) || 2)),
          botId: typeof scoutRaw.botId === 'string' && scoutRaw.botId ? scoutRaw.botId : null, index: 0, discovered: false, discoveredBy: null };
        this.objective.targetKnown = false;
        this.objective.targetPoint = { x: targetPoint.x, z: targetPoint.z };
      }
    }
    this.slots = { staging: {}, travel: {}, return: {} };
    for (const m of this.squad) {
      for (const phase of ['staging', 'travel', 'return']) {
        const map = def[phase + 'Slots'];
        const p = pointOf(map && typeof map === 'object' ? map[m.botId] : null) || pointOf(def[phase + 'Point']) || pointOf(def.stagingPoint);
        if (p) this.slots[phase][m.botId] = p;
      }
    }
    this.moveSpeed = Math.max(0.5, Math.min(8, Number(def.moveSpeed) || 3.4));
    this.phaseTimeoutsMs = { ...PHASE_TIMEOUTS_MS, ...(def.phaseTimeoutsMs && typeof def.phaseTimeoutsMs === 'object' ? def.phaseTimeoutsMs : {}) };
    this.onPhase = typeof def.onPhase === 'function' ? def.onPhase : null;
    this.startedAt = Date.now(); this.now = this.startedAt; this.phaseStartedAt = this.startedAt; this.phaseDeadline = null;
    this.completedAt = null; this.endedAt = null; this.failedAt = null;
    this.phase = 'preparing'; this.status = 'active'; this.failureReason = null; this.failureDetail = null;
    this.readiness = null; this.looterId = null; this.equippedAt = null; this.assaultAt = null; this.lootedAt = null;
    this.stats = { phaseTransitions: 0, ticks: 0, shotsAtStart: null };
    this.history = [{ from: null, to: 'preparing', at: this.startedAt, reason: 'campaign_created' }];
    this._batch = { started: false, label: null, runs: new Map() };
    this._phaseInit = false;
  }

  _alive(botId) { const rec = this.agentRuntime.get(botId); return !!(rec && rec.player.alive !== false && rec.player.health > 0); }
  _livingSquad() { return this.squad.filter((m) => this._alive(m.botId)); }
  _missingSquad() { return this.squad.filter((m) => !this._alive(m.botId)).map((m) => m.botId); }
  _resetBatch() { this._batch = { started: false, label: null, runs: new Map() }; }

  _transition(to, reason, detail) {
    const allowed = MISSION_TRANSITIONS[this.phase] || [];
    if (!allowed.includes(to)) throw new Error('illegal mission transition ' + this.phase + ' -> ' + to);
    const from = this.phase, at = this.now;
    this.phase = to; this.phaseStartedAt = at; this.phaseDeadline = null;
    this.history.push({ from, to, at, reason: reason || null, ...(detail !== undefined ? { detail: JSON.parse(JSON.stringify(detail)) } : {}) });
    this.stats.phaseTransitions++; this.runtime.stats.phaseChanges++;
    this._resetBatch(); this._phaseInit = false;
    if (to === 'complete') {
      this.status = 'complete'; this.completedAt = at; this.endedAt = at; this.runtime.stats.completed++;
      this.agentRuntime.record('mission:complete', { missionId: this.id, name: this.name, at });
    } else if (to === 'failed') {
      this.status = 'failed'; this.failedAt = at; this.endedAt = at; this.runtime.stats.failed++;
      this.agentRuntime.record('mission:failed', { missionId: this.id, reason: this.failureReason || reason || null });
    } else {
      const timeout = Number(this.phaseTimeoutsMs[to]);
      if (Number.isFinite(timeout) && timeout > 0) this.phaseDeadline = at + timeout;
    }
    this.agentRuntime.record('mission:phase', { missionId: this.id, from, to, reason: reason || null });
    if (this.onPhase) {
      try { this.onPhase({ missionId: this.id, name: this.name, from, to, at, reason: reason || null, detail: detail === undefined ? null : detail }); } catch (e) { /* observer must never break the controller */ }
    }
  }

  _fail(reason, detail) {
    if (this.status !== 'active') return false;
    this.failureReason = reason || 'failed'; this.failureDetail = detail === undefined ? null : JSON.parse(JSON.stringify(detail));
    // Stop only scripts this mission started; leave unrelated work alone.
    if (this._batch && this._batch.started) {
      for (const [botId, runId] of this._batch.runs) {
        const task = this.room.botTask(botId);
        if (task && task.id === runId && (task.status === 'running' || task.status === 'interrupted')) this.room.botCancelTask(botId, 'mission:' + this.failureReason);
      }
    }
    if (this.room.tactics) for (const m of this._livingSquad()) this.room.setSquadOrder(m.botId, 'hold');
    this._transition('failed', this.failureReason, this.failureDetail);
    return true;
  }

  _startBatch(label, scripts) {
    if (this._batch.started) return true;
    if (!Array.isArray(scripts) || !scripts.length) { this._fail('no_script_members'); return false; }
    for (const s of scripts) {
      if (!this._alive(s.botId)) { this._fail('squad_member_lost', { botId: s.botId }); return false; }
      if (this.agentRuntime.worker.isActive(s.botId) || this.agentRuntime.actions.isBusy(s.botId)) return false;
    }
    for (const s of scripts) {
      const res = this.room.botRunScript(s.botId, { name: this.name + ' · ' + label, speed: s.speed || this.moveSpeed, steps: s.steps });
      if (!res.ok) { this._fail('script_start_failed', { botId: s.botId, label, reason: res.reason || null }); return false; }
      this._batch.runs.set(s.botId, res.runId);
    }
    this._batch.started = true; this._batch.label = label;
    this.agentRuntime.record('mission:scripts', { missionId: this.id, phase: this.phase, label, bots: [...this._batch.runs.keys()] });
    return true;
  }

  _batchState() {
    const total = this._batch.runs.size;
    if (!this._batch.started) return { status: 'not_started', done: 0, total: 0 };
    let done = 0;
    for (const [botId, runId] of this._batch.runs) {
      const task = this.room.botTask(botId);
      if (!task || task.id !== runId) return { status: 'lost', botId, done, total };
      if (task.status === 'done') { done++; continue; }
      if (task.status === 'running' || task.status === 'interrupted') continue;
      return { status: 'failed', botId, taskStatus: task.status, reason: task.reason || task.status, done, total };
    }
    return done === total ? { status: 'done', done, total } : { status: 'active', done, total };
  }

  _equipSteps(m) {
    const steps = [];
    steps.push({ type: 'withdraw', containerUid: this.sourceChestUid, itemId: m.weapon, count: 1, label: 'Take ' + m.weapon + ' from the raid chest' });
    if (m.ammo > 0 && m.ammoId) steps.push({ type: 'withdraw', containerUid: this.sourceChestUid, itemId: m.ammoId, count: m.ammo, label: 'Take ' + m.ammo + ' ' + m.ammoId });
    if (m.charges > 0) steps.push({ type: 'withdraw', containerUid: this.sourceChestUid, itemId: 'c4', count: m.charges, label: 'Take ' + m.charges + ' C4 charges' });
    steps.push({ type: 'equip', tool: m.weapon, label: 'Equip ' + m.weapon });
    return steps;
  }

  _registerFighter(m) {
    if (!this.room.tactics) this.room.enableTactics({});
    const rec = this.agentRuntime.get(m.botId);
    if (rec && rec.player && m.health !== undefined) rec.player.health = m.health;
    const opts = { weapon: m.weapon, squadId: this.squadId, role: m.role === 'leader' ? 'leader' : 'follower' };
    for (const k of FIGHTER_OPTION_KEYS) if (m[k] !== undefined) opts[k] = m[k];
    const reg = this.room.registerFighter(m.botId, opts);
    if (!reg || !reg.ok) return reg && reg.reason ? reg.reason : 'register_failed';
    this.room.setSquadOrder(m.botId, 'hold');
    return null;
  }

  tick(now, dt) {
    if (this.status !== 'active') return;
    this.now = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    this.stats.ticks++;
    if (this.phaseDeadline !== null && this.now > this.phaseDeadline) { this._fail('phase_timeout', { phase: this.phase, deadline: this.phaseDeadline, now: this.now }); return; }
    switch (this.phase) {
      case 'preparing': return this._tickPreparing();
      case 'equipping': return this._tickEquipping();
      case 'scouting': return this._tickScouting();
      case 'staging': return this._tickStaging();
      case 'travel': return this._tickTravel();
      case 'breach': return this._tickBreach();
      case 'assault': return this._tickAssault();
      case 'loot': return this._tickLoot();
      case 'returning': return this._tickReturning();
      case 'depositing': return this._tickDepositing();
      default: return undefined;
    }
  }

  _tickPreparing() {
    let report;
    try { report = this.manager.readiness(this.strikePackage); } catch (e) { this._fail('readiness_failed', { message: String(e && e.message || e) }); return; }
    this.readiness = report;
    if (report.ready) this._transition('equipping', 'strike_package_ready', { readiness: report });
  }

  _tickEquipping() {
    const missing = this._missingSquad();
    if (missing.length) { this._fail('squad_member_lost', { botIds: missing }); return; }
    if (!this._batch.started) {
      let report;
      try { report = this.manager.readiness(this.strikePackage); } catch (e) { this._fail('readiness_failed', { message: String(e && e.message || e) }); return; }
      this.readiness = report;
      if (!report.ready) { this._fail('strike_package_missing', { missing: report.missing }); return; }
      const scripts = this.squad.map((m) => ({ botId: m.botId, steps: this._equipSteps(m) }));
      this._startBatch('equip from real chest', scripts);
      return;
    }
    const state = this._batchState();
    if (state.status === 'failed' || state.status === 'lost') { this._fail('equip_failed', state); return; }
    if (state.status !== 'done') return;
    // Re-check the physical result before registering fighters: each member
    // must really hold the weapon and the reserve it withdrew.
    for (const m of this.squad) {
      const rec = this.agentRuntime.get(m.botId);
      if (!rec || countInventory(rec, m.weapon) < 1 || (m.ammo > 0 && m.ammoId && countInventory(rec, m.ammoId) < m.ammo) || (m.charges > 0 && countInventory(rec, 'c4') < m.charges)) { this._fail('equip_incomplete', { botId: m.botId }); return; }
    }
    for (const m of this.squad) {
      const bad = this._registerFighter(m);
      if (bad) { this._fail('register_failed', { botId: m.botId, reason: bad }); return; }
    }
    this.equippedAt = this.now;
    this.agentRuntime.record('mission:equipped', { missionId: this.id, bots: this.squad.map((m) => ({ botId: m.botId, weapon: m.weapon, ammo: m.ammo, charges: m.charges })) });
    if (this.scout && !this.scout.discovered) this._transition('scouting', 'equipped_target_location_unknown');
    else this._transition('staging', 'equipped_from_real_chest');
  }

  _slot(phase, botId) { return this.slots[phase][botId] || null; }

  _scoutFinder() {
    if (!this.scout) return null;
    for (const m of this._livingSquad()) {
      const rec = this.agentRuntime.get(m.botId), p = rec && rec.player;
      if (p && Math.hypot(p.x - this.scout.target.x, p.z - this.scout.target.z) <= this.scout.radius) return m.botId;
    }
    return null;
  }

  _finishScoutDiscovery(botId) {
    this.scout.discovered = true; this.scout.discoveredBy = botId; this.objective.targetKnown = true;
    this.agentRuntime.record('mission:scout_found', { missionId: this.id, by: botId, target: { ...this.scout.target }, at: this.now });
    this._transition('staging', 'target_located', { by: botId, target: { ...this.scout.target } });
  }

  // Optional scouting phase: a real squad member walks authored search
  // waypoints with WorkerRunner goto until a living squad member is physically
  // within `radius` of the hidden target. Only then are the objective ids
  // revealed and the mission allowed to proceed to staging.
  _tickScouting() {
    if (!this.scout) { this._fail('scouting_not_configured'); return; }
    const living = this._livingSquad();
    if (!living.length) { this._fail('squad_wiped'); return; }
    if (!this._batch.started) {
      const finder = this._scoutFinder();
      if (finder) { this._finishScoutDiscovery(finder); return; }
      if (this.scout.index >= this.scout.points.length) { this._fail('target_not_found', { searched: this.scout.points.length }); return; }
      const chosen = (this.scout.botId && living.find((m) => m.botId === this.scout.botId)) || living[0];
      this.scout.scoutId = chosen.botId;
      const pt = this.scout.points[this.scout.index];
      this._startBatch('scout waypoint ' + (this.scout.index + 1), [{ botId: chosen.botId, steps: [{ type: 'goto', point: [pt.x, 0, pt.z], label: 'Scout waypoint ' + (this.scout.index + 1) }] }]);
      return;
    }
    const state = this._batchState();
    if (state.status === 'failed' || state.status === 'lost') { this._fail('scouting_failed', state); return; }
    if (state.status !== 'done') return;
    const botId = this.scout.scoutId;
    this.agentRuntime.record('mission:scout_point', { missionId: this.id, botId, index: this.scout.index, point: { ...this.scout.points[this.scout.index] }, at: this.now });
    this.scout.index++;
    this._resetBatch();
    const finder = this._scoutFinder();
    if (finder) { this._finishScoutDiscovery(finder); return; }
    if (this.scout.index >= this.scout.points.length) this._fail('target_not_found', { searched: this.scout.points.length });
  }

  _tickStaging() {
    const missing = this._missingSquad(); if (missing.length) { this._fail('squad_member_lost', { botIds: missing }); return; }
    if (!this._batch.started) {
      const scripts = this.squad.map((m) => { const s = this._slot('staging', m.botId); return { botId: m.botId, steps: [{ type: 'goto', point: [s.x, 0, s.z], label: 'Stage at the blue yard' }] }; });
      this._startBatch('stage', scripts); return;
    }
    const state = this._batchState();
    if (state.status === 'failed' || state.status === 'lost') { this._fail('staging_failed', state); return; }
    if (state.status === 'done') this._transition('travel', 'squad_staged');
  }

  _tickTravel() {
    const missing = this._missingSquad(); if (missing.length) { this._fail('squad_member_lost', { botIds: missing }); return; }
    if (!this._batch.started) {
      const scripts = this.squad.map((m) => { const s = this._slot('travel', m.botId); return { botId: m.botId, steps: [{ type: 'goto', point: [s.x, 0, s.z], label: 'Move to the red wall' }] }; });
      this._startBatch('travel', scripts); return;
    }
    const state = this._batchState();
    if (state.status === 'failed' || state.status === 'lost') { this._fail('travel_failed', state); return; }
    if (state.status === 'done') {
      if (this.objective.wallUid) this._transition('breach', 'squad_at_the_wall');
      else this._transition('assault', 'squad_in_position');
    }
  }

  _tickBreach() {
    const breacher = this.squad.find((m) => m.botId === this.breacherId);
    if (!breacher) { this._fail('no_breacher'); return; }
    if (!this._alive(breacher.botId)) { this._fail('breacher_lost', { botId: breacher.botId }); return; }
    if (!this.objective.wallUid) { this._fail('no_breach_target'); return; }
    if (!this._phaseInit) {
      const ok = this.room.setSquadOrder(breacher.botId, 'breach', { targetKind: 'build', targetUid: this.objective.wallUid });
      if (!ok) { this._fail('breach_order_failed', { wallUid: this.objective.wallUid }); return; }
      this._phaseInit = true;
      this.agentRuntime.record('mission:breach_order', { missionId: this.id, botId: breacher.botId, wallUid: this.objective.wallUid });
    }
    if (!this.room.world.builds.has(this.objective.wallUid)) { this._transition('assault', 'wall_destroyed'); return; }
    const st = this.room.tactics ? this.room.tactics.get(breacher.botId) : null;
    if (!st) { this._fail('breacher_not_registered'); return; }
    if (st.status === 'breach_failed') { this._fail('breach_failed', { reason: st.breachError || null }); return; }
  }

  _tickAssault() {
    if (!this._phaseInit) {
      for (const m of this._livingSquad()) this.room.setSquadOrder(m.botId, 'attack');
      this._phaseInit = true; this.assaultAt = this.now;
      this.agentRuntime.record('mission:assault', { missionId: this.id, wallUid: this.objective.wallUid, defenders: this.objective.defenderIds.slice() });
    }
    if (!this._livingSquad().length) { this._fail('squad_wiped'); return; }
    // Bots auto-respawn 5 s after death. A defender who was really taken down
    // during the raid engagement (including the pre-launch scout skirmish that
    // prompted the raid) must not keep the mission stuck in `assault` forever
    // just because its replacement body is already back on its feet. Count a
    // defender eliminated if it has a recorded death in the raid lead-up
    // window (60 s before assault began). Its respawned body still fights
    // normally and the raid's looter can still be killed by it.
    const eliminatedSince = (id) => {
      const at = Number(this.agentRuntime.lastBotDeaths && this.agentRuntime.lastBotDeaths.get(id));
      return Number.isFinite(at) && at >= (Number(this.assaultAt || this.startedAt) || 0) - 60000;
    };
    const defendersAlive = this.objective.defenderIds.filter((id) => this._alive(id) && !eliminatedSince(id));
    if (!defendersAlive.length) {
      this.agentRuntime.record('mission:objective_secured', { missionId: this.id, blueAlive: this._livingSquad().map((m) => m.botId), casualties: this.squad.filter((m) => !this._alive(m.botId)).map((m) => m.botId) });
      this._transition('loot', 'defenders_eliminated');
    }
  }

  _pickLooter() {
    if (this.looterId && this._alive(this.looterId)) return this.looterId;
    const next = this._livingSquad()[0];
    if (!next) { this._fail('squad_wiped'); return null; }
    this.looterId = next.botId;
    return this.looterId;
  }

  _tickLoot() {
    const looterId = this._pickLooter(); if (!looterId) return;
    if (!this._batch.started) {
      const chest = this.room.world.deployables.get(this.objective.chestUid);
      if (!chest || (chest.type !== 'chest' && chest.type !== 'small_chest')) { this._fail('loot_container_gone', { chestUid: this.objective.chestUid }); return; }
      if (!this.objective.loot.length) { this._transition('returning', 'nothing_to_loot'); return; }
      const steps = this.objective.loot.map((l) => ({ type: 'withdraw', containerUid: chest.uid, itemId: l.itemId, count: l.count, label: 'Loot ' + l.count + ' ' + l.itemId }));
      this._startBatch('loot the red chest', [{ botId: looterId, steps }]); return;
    }
    if (!this._alive(looterId)) { this._fail('looter_lost', { botId: looterId }); return; }
    const state = this._batchState();
    if (state.status === 'failed' || state.status === 'lost') { this._fail('loot_failed', state); return; }
    if (state.status !== 'done') return;
    const rec = this.agentRuntime.get(looterId);
    for (const l of this.objective.loot) if (countInventory(rec, l.itemId) < l.count) { this._fail('loot_incomplete', { botId: looterId, itemId: l.itemId }); return; }
    this.lootedAt = this.now;
    this.agentRuntime.record('mission:looted', { missionId: this.id, botId: looterId, items: this.objective.loot.map((l) => ({ ...l })) });
    this._transition('returning', 'loot_in_hand');
  }

  _tickReturning() {
    if (!this.looterId || !this._alive(this.looterId)) { this._fail('looter_lost', { botId: this.looterId }); return; }
    const living = this._livingSquad();
    if (!this._batch.started) {
      const scripts = living.map((m) => { const s = this._slot('return', m.botId) || this._slot('staging', m.botId); return { botId: m.botId, steps: [{ type: 'goto', point: [s.x, 0, s.z], label: 'Return to the blue yard' }] }; });
      this._startBatch('return home', scripts); return;
    }
    const state = this._batchState();
    if (state.status === 'failed' || state.status === 'lost') { this._fail('return_failed', state); return; }
    if (state.status === 'done') this._transition('depositing', 'squad_back_home');
  }

  _tickDepositing() {
    if (!this.looterId || !this._alive(this.looterId)) { this._fail('looter_lost', { botId: this.looterId }); return; }
    const home = this.room.world.deployables.get(this.sourceChestUid);
    if (!home || (home.type !== 'chest' && home.type !== 'small_chest')) { this._fail('home_chest_gone', { chestUid: this.sourceChestUid }); return; }
    if (!this._batch.started) {
      const steps = this.objective.loot.map((l) => ({ type: 'deposit', containerUid: this.sourceChestUid, itemId: l.itemId, count: l.count, label: 'Deposit ' + l.count + ' ' + l.itemId }));
      this._startBatch('deposit loot in the blue chest', [{ botId: this.looterId, steps }]); return;
    }
    const state = this._batchState();
    if (state.status === 'failed' || state.status === 'lost') { this._fail('deposit_failed', state); return; }
    if (state.status !== 'done') return;
    for (const l of this.objective.loot) if (stockAt(this.room, this.sourceChestUid, l.itemId) < l.count) { this._fail('deposit_not_found', { itemId: l.itemId, want: l.count, have: stockAt(this.room, this.sourceChestUid, l.itemId) }); return; }
    this._transition('complete', 'loot_deposited');
  }

  snapshot() {
    const squad = this.squad.map((m) => {
      const rec = this.agentRuntime.get(m.botId);
      const p = rec && rec.player;
      const st = this.room.tactics ? this.room.tactics.get(m.botId) : null;
      return { ...m, name: p ? p.name : m.name, alive: !!(p && p.alive !== false && p.health > 0), health: p ? p.health : 0,
        x: p ? Math.round(p.x * 100) / 100 : null, y: p ? Math.round(p.y * 100) / 100 : null, z: p ? Math.round(p.z * 100) / 100 : null,
        tool: p ? p.tool : null, magazine: st ? st.magazine : null, order: st ? st.order : null, tacticalStatus: st ? st.status : null,
        inventory: rec ? rec.inventory.filter(Boolean).map((s) => ({ id: s.id, count: s.count })) : [] };
    });
    const defenders = this.objective.defenderIds.map((id) => {
      const rec = this.agentRuntime.get(id), p = rec && rec.player;
      const alive = !!(p && p.alive !== false && p.health > 0);
      // Bots auto-respawn now, so "alive at mission end" no longer means the
      // defender was never taken down. `eliminated` records a real death at
      // or after mission start (persistent lastBotDeaths survives respawn);
      // `respawned` marks an eliminated defender that is already back on its
      // feet by the time this snapshot is read.
      const deathAt = Number(this.agentRuntime.lastBotDeaths && this.agentRuntime.lastBotDeaths.get(id));
      const eliminated = !alive || (Number.isFinite(deathAt) && deathAt >= (Number(this.startedAt) || 0));
      return { botId: id, alive, health: p ? p.health : 0, eliminated: !!eliminated, respawned: !!(eliminated && alive) };
    });
    const targetKnown = this.objective.targetKnown !== false;
    const objective = { ...this.objective, targetKnown,
      wallAlive: !!(targetKnown && this.objective.wallUid && this.room.world.builds.has(this.objective.wallUid)),
      chestAlive: !!(targetKnown && this.objective.chestUid && this.room.world.deployables.has(this.objective.chestUid)), defenders,
      lootRemaining: targetKnown && this.objective.chestUid ? this.objective.loot.map((l) => ({ itemId: l.itemId, count: stockAt(this.room, this.objective.chestUid, l.itemId) })) : [] };
    if (!targetKnown) { objective.wallUid = null; objective.chestUid = null; delete objective.targetPoint; }
    const scout = this.scout ? { searched: this.scout.index, total: this.scout.points.length, radius: this.scout.radius, discovered: this.scout.discovered,
      discoveredBy: this.scout.discoveredBy, target: this.scout.discovered ? { ...this.scout.target } : null } : null;
    return JSON.parse(JSON.stringify({
      id: this.id, name: this.name, campaign: this.campaign, teamId: this.teamId, squadId: this.squadId,
      status: this.status, phase: this.phase, managerId: this.managerId, sourceChestUid: this.sourceChestUid,
      startedAt: this.startedAt, phaseStartedAt: this.phaseStartedAt, phaseDeadline: this.phaseDeadline,
      completedAt: this.completedAt, endedAt: this.endedAt, failedAt: this.failedAt,
      failureReason: this.failureReason, failureDetail: this.failureDetail,
      strikePackage: this.strikePackage, readiness: this.readiness, squad, breacherId: this.breacherId, looterId: this.looterId,
      objective, scout,
      batch: { started: this._batch.started, label: this._batch.label, runs: Object.fromEntries(this._batch.runs) },
      history: this.history, stats: this.stats, equippedAt: this.equippedAt, assaultAt: this.assaultAt, lootedAt: this.lootedAt,
    }));
  }
}

// Phase 7 defending squad: waits until its base's real production manager has
// put a defence package in the real chest, then has those workers physically
// withdraw/equip it and registers them in TacticalRuntime with a standing
// attack (defend) order. After that the workers return to ordinary
// BaseManager/WorkerRunner jobs; TacticalRuntime interrupts those jobs when
// the defender personally sees a threat and resumes them after it clears.
class DefenseController {
  constructor(runtime, def) {
    this.runtime = runtime; this.agentRuntime = runtime.runtime; this.room = runtime.room;
    this.id = def.id;
    this.name = cleanText(typeof def.name === 'string' ? def.name : 'Defenders', 64, 'Defenders');
    this.teamId = cleanText(typeof def.teamId === 'string' ? def.teamId : 'red', 24, 'red');
    this.squadId = cleanText(typeof def.squadId === 'string' ? def.squadId : this.teamId, 24, this.teamId);
    const manager = this.agentRuntime.baseManagers.get(String(def.managerId || ''));
    if (!manager) throw new Error('defense requires an existing BaseManager');
    this.manager = manager; this.managerId = manager.id;
    this.strikePackage = normalizeItems(def.strikePackage);
    if (!this.strikePackage.length) throw new Error('defense strikePackage required');
    this.defenders = normalizeSquad(def.squad, null);
    if (!this.defenders.length) throw new Error('defense squad required');
    this.sourceChestUid = typeof def.sourceChestUid === 'string' && def.sourceChestUid ? def.sourceChestUid : (manager.plan.targets[0] && manager.plan.targets[0].containerUid);
    if (!this.sourceChestUid) throw new Error('defense sourceChestUid required');
    this.armOrder = ['attack', 'hold'].includes(def.order) ? def.order : 'attack';
    this.onArmed = typeof def.onArmed === 'function' ? def.onArmed : null;
    this.alerted = false;
    this.moveSpeed = Math.max(0.5, Math.min(8, Number(def.moveSpeed) || 3.4));
    this.startedAt = Date.now(); this.now = this.startedAt; this.armedAt = null;
    this.state = 'waiting'; this.failureReason = null; this.failureDetail = null; this.readiness = null;
    this._batch = { started: false, label: null, runs: new Map() };
  }
  _alive(botId) { const rec = this.agentRuntime.get(botId); return !!(rec && rec.player.alive !== false && rec.player.health > 0); }
  _resetBatch() { this._batch = { started: false, label: null, runs: new Map() }; }
  _fail(reason, detail) {
    if (this.state === 'failed' || this.state === 'armed') return;
    this.state = 'failed'; this.failureReason = reason || 'defense_failed'; this.failureDetail = detail === undefined ? null : detail;
    for (const [botId, runId] of this._batch.runs) {
      const task = this.room.botTask(botId);
      if (task && task.id === runId && (task.status === 'running' || task.status === 'interrupted')) this.room.botCancelTask(botId, 'defense:' + this.failureReason);
    }
    this.agentRuntime.record('defense:failed', { defenseId: this.id, reason: this.failureReason });
  }
  _equipSteps(m) {
    const steps = [];
    steps.push({ type: 'withdraw', containerUid: this.sourceChestUid, itemId: m.weapon, count: 1, label: 'Take ' + m.weapon + ' from the defence chest' });
    if (m.ammo > 0 && m.ammoId) steps.push({ type: 'withdraw', containerUid: this.sourceChestUid, itemId: m.ammoId, count: m.ammo, label: 'Take ' + m.ammo + ' ' + m.ammoId });
    if (m.charges > 0) steps.push({ type: 'withdraw', containerUid: this.sourceChestUid, itemId: 'c4', count: m.charges, label: 'Take ' + m.charges + ' C4 charges' });
    steps.push({ type: 'equip', tool: m.weapon, label: 'Equip ' + m.weapon });
    return steps;
  }
  _batchState() {
    const total = this._batch.runs.size;
    if (!this._batch.started) return { status: 'not_started', done: 0, total: 0 };
    let done = 0;
    for (const [botId, runId] of this._batch.runs) {
      const task = this.room.botTask(botId);
      if (!task || task.id !== runId) return { status: 'lost', botId, done, total };
      if (task.status === 'done') { done++; continue; }
      if (task.status === 'running' || task.status === 'interrupted') continue;
      return { status: 'failed', botId, taskStatus: task.status, reason: task.reason || task.status, done, total };
    }
    return done === total ? { status: 'done', done, total } : { status: 'active', done, total };
  }
  tick(now, dt) {
    this.now = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    if (this.state === 'waiting') {
      let report;
      try { report = this.manager.readiness(this.strikePackage); } catch (e) { this._fail('readiness_failed', { message: String(e && e.message || e) }); return; }
      this.readiness = report;
      if (!report.ready) return;
      this.state = 'arming';
      this.agentRuntime.record('defense:arming', { defenseId: this.id, teamId: this.teamId, managerId: this.managerId, items: report.items });
    }
    if (this.state !== 'arming') return;
    if (!this._batch.started) {
      let report;
      try { report = this.manager.readiness(this.strikePackage); } catch (e) { this._fail('readiness_failed', { message: String(e && e.message || e) }); return; }
      this.readiness = report;
      if (!report.ready) { this.state = 'waiting'; return; }
      for (const m of this.defenders) if (!this._alive(m.botId)) { this._fail('defender_lost', { botId: m.botId }); return; }
      for (const m of this.defenders) if (this.agentRuntime.worker.isActive(m.botId) || this.agentRuntime.actions.isBusy(m.botId)) return;
      for (const m of this.defenders) {
        const res = this.room.botRunScript(m.botId, { name: this.name + ' · arm', speed: this.moveSpeed, steps: this._equipSteps(m) });
        if (!res.ok) { this._fail('script_start_failed', { botId: m.botId, reason: res.reason || null }); return; }
        this._batch.runs.set(m.botId, res.runId);
      }
      this._batch.started = true; this._batch.label = 'arm';
      this.agentRuntime.record('defense:scripts', { defenseId: this.id, bots: [...this._batch.runs.keys()] });
      return;
    }
    const state = this._batchState();
    if (state.status === 'failed' || state.status === 'lost') { this._fail('arming_failed', state); return; }
    if (state.status !== 'done') return;
    for (const m of this.defenders) {
      const rec = this.agentRuntime.get(m.botId);
      if (!rec || countInventory(rec, m.weapon) < 1 || (m.ammo > 0 && m.ammoId && countInventory(rec, m.ammoId) < m.ammo)) { this._fail('arm_incomplete', { botId: m.botId }); return; }
    }
    if (!this.room.tactics) this.room.enableTactics({});
    for (const m of this.defenders) {
      const rec = this.agentRuntime.get(m.botId);
      if (rec && rec.player && m.health !== undefined) rec.player.health = m.health;
      const opts = { weapon: m.weapon, squadId: this.squadId, role: m.role === 'leader' ? 'leader' : 'follower' };
      for (const k of FIGHTER_OPTION_KEYS) if (m[k] !== undefined) opts[k] = m[k];
      const reg = this.room.registerFighter(m.botId, opts);
      if (!reg || !reg.ok) { this._fail('register_failed', { botId: m.botId, reason: reg && reg.reason || null }); return; }
      this.room.setSquadOrder(m.botId, this.armOrder);
    }
    this.state = 'armed'; this.armedAt = this.now; this.runtime.stats.defensesArmed++;
    this.agentRuntime.record('defense:armed', { defenseId: this.id, teamId: this.teamId, squadId: this.squadId, bots: this.defenders.map((m) => ({ botId: m.botId, weapon: m.weapon, ammo: m.ammo })) });
    this.agentRuntime.record('defense:order', { defenseId: this.id, squadId: this.squadId, order: this.armOrder, bots: this.defenders.map((m) => m.botId) });
    if (this.onArmed) { try { this.onArmed({ defenseId: this.id, teamId: this.teamId, squadId: this.squadId, bots: this.defenders.map((m) => m.botId) }); } catch (e) { /* observer must never break the controller */ } }
  }
  // Defend order: only an explicit alert switches an armed squad from its
  // standing hold/post to attack. Campaign controllers call this when the
  // raider reaches the yard, so a working defender does not open fire on
  // distant staging squad members before the raid's assault phase begins.
  alert(options = {}) {
    if (this.state !== 'armed') return false;
    let count = 0;
    for (const m of this.defenders) if (this._alive(m.botId) && this.room.setSquadOrder(m.botId, 'attack', options || {})) count++;
    this.alerted = true;
    this.agentRuntime.record('defense:alert', { defenseId: this.id, teamId: this.teamId, squadId: this.squadId, order: 'attack', count, reason: options && options.reason || null });
    return count > 0;
  }
  snapshot() {
    const defenders = this.defenders.map((m) => {
      const rec = this.agentRuntime.get(m.botId); const p = rec && rec.player;
      const st = this.room.tactics ? this.room.tactics.get(m.botId) : null;
      return { ...m, name: p ? p.name : m.name, alive: !!(p && p.alive !== false && p.health > 0), health: p ? p.health : 0,
        x: p ? Math.round(p.x * 100) / 100 : null, z: p ? Math.round(p.z * 100) / 100 : null, tool: p ? p.tool : null,
        inventory: rec ? rec.inventory.filter(Boolean).map((s) => ({ id: s.id, count: s.count })) : [],
        order: st ? st.order : null, tacticalStatus: st ? st.status : null, defending: st ? !!st.defending : false,
        pausedWorker: st ? !!st.pausedWorker : false, defenseOrders: st ? this.room.tactics.stats.defenseOrders : 0 };
    });
    return JSON.parse(JSON.stringify({ id: this.id, name: this.name, teamId: this.teamId, squadId: this.squadId, managerId: this.managerId,
      sourceChestUid: this.sourceChestUid, strikePackage: this.strikePackage, state: this.state, failureReason: this.failureReason,
      failureDetail: this.failureDetail, readiness: this.readiness, startedAt: this.startedAt, armedAt: this.armedAt, alerted: this.alerted,
      defenders, stats: { defenseOrders: this.room.tactics ? this.room.tactics.stats.defenseOrders : 0, defenseResumes: this.room.tactics ? this.room.tactics.stats.defenseResumes : 0 } }));
  }
}

module.exports = { MissionRuntime, MissionController, DefenseController, MISSION_PHASES, MISSION_TRANSITIONS, TERMINAL_PHASES, normalizeItems };
