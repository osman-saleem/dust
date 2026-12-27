'use strict';
// Slice D: universal threat perception and early-game defence for ordinary bots.
//
// Every living bot is observed (hit metadata + visible hostile + trusted team
// callout). Bots carrying a real ranged weapon are handed to the existing
// TacticalRuntime as auto-defenders (real gun/bow fire + real ammo, and their
// previous tool is restored before interrupted work resumes). Tool-only bots
// use the same shared mover/cover query/action clock: react, call nearby
// allies, evade/take cover when hurt or outranged, or close and make a real
// authoritative tool_attack. Work is interrupted through WorkerRunner and
// resumed only after the threat is gone; the worker revalidates its target.
const rules = require('../../shared/game-rules');
const { countInventory } = require('./actions');
const { TacticalRuntime, findCoverCandidates } = require('./tactics');

const DEFAULTS = {
  sightRange: 32,
  reactionMs: 350,
  forgetMs: 3000,
  alertTtlMs: 8000,
  assistRange: 20,
  retreatHealth: 45,
  approachRange: 10,
  evadeDistance: 8,
  coverRange: 9,
};

function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
const NO_ENEMIES = Object.freeze([]);

class DefenseRuntime {
  constructor(runtime) {
    this.runtime = runtime;
    this.room = runtime.room;
    this.clock = () => Date.now();
    this.config = { ...DEFAULTS };
    this.states = new Map(); // botId -> active defence state (tool-only bots)
    this.alerts = new Map(); // teamId -> Map<targetPlayerId, {targetId,x,y,z,at,until,by}>
    this.sightings = new Map(); // botId -> last-seen visible hostiles (awareness only; no auto aggression)
    // botId -> newest attacker hit timestamp already turned into a threat.
    // Survives defence-state forget/end so an old lastHitBy/lastHitAt pair is
    // not re-processed as a brand new attack after the state is cleared.
    this.handledHits = new Map();
    this.stats = { observed: 0, threats: 0, alerts: 0, preempts: 0, toolAttacks: 0, toolHits: 0, evades: 0, approaches: 0, coverMoves: 0, resumes: 0, autoArmed: 0 };
  }
  reset() {
    this.states.clear(); this.alerts.clear(); this.sightings.clear(); this.handledHits.clear();
    this.stats = { observed: 0, threats: 0, alerts: 0, preempts: 0, toolAttacks: 0, toolHits: 0, evades: 0, approaches: 0, coverMoves: 0, resumes: 0, autoArmed: 0 };
  }
  _team(rec) { const t = rec && rec.player && rec.player.teamId; return t && t !== 'neutral' ? String(t) : null; }
  // Threat perception includes real human players (neutral team ids) as well
  // as enemy-team players. This does not make an ordinary working bot attack
  // on sight: observe() still needs real damage or a trusted callout to start
  // a defence state; an already active defence may engage any visible hostile.
  _hostiles(rec, radius) {
    const wv = this.runtime.worldView; if (!wv) return NO_ENEMIES;
    if (typeof wv.hostiles === 'function') return wv.hostiles(rec.id, { radius }) || NO_ENEMIES;
    return wv.enemies(rec.id, { radius }) || NO_ENEMIES;
  }
  _rangedWeapon(rec) {
    for (const w of ['rifle', 'uzi', 'bow']) {
      if (countInventory(rec, w) < 1) continue;
      const ammo = w === 'bow' ? 'arrow' : rules.GUN_SPECS[w].ammoId;
      if (countInventory(rec, ammo) > 0) return w;
    }
    return null;
  }
  _recordAlert(rec, threat, now) {
    const team = this._team(rec); if (!team) return;
    let m = this.alerts.get(team); if (!m) { m = new Map(); this.alerts.set(team, m); }
    const prev = m.get(String(threat.id));
    if (!prev || prev.until <= now || prev.by !== rec.id) this.stats.alerts++;
    if (!prev || prev.until <= now || Math.hypot(prev.x - threat.x, prev.z - threat.z) > 0.5) this.stats.alerts++;
    m.set(String(threat.id), { targetId: String(threat.id), x: threat.x, y: threat.y, z: threat.z, at: now, until: now + this.config.alertTtlMs, by: rec.id });
  }
  _freshTeamAlert(rec, now) {
    const team = this._team(rec); if (!team) return null;
    const m = this.alerts.get(team); if (!m) return null;
    let best = null;
    for (const [key, a] of m) {
      // Drop expired alert entries while scanning so abandoned threats do not
      // accumulate forever in the per-team table.
      if (a.until <= now) { m.delete(key); continue; }
      if (a.by === rec.id || a.targetId === rec.id) continue;
      const t = this.room.world.players.get(a.targetId);
      if (!t || t.alive === false || !(t.health > 0)) continue;
      const d = Math.hypot(a.x - rec.player.x, a.z - rec.player.z);
      if (d > this.config.assistRange) continue;
      if (!best || d < best.distance) best = { ...a, distance: d };
    }
    if (!m.size) this.alerts.delete(team);
    return best;
  }
  _tryAutoArm(rec, threat, now) {
    const tactics = this.runtime.tactics;
    if (tactics && tactics.fighters.has(rec.id)) return true;
    const weapon = this._rangedWeapon(rec); if (!weapon) return false;
    if (!this.runtime.tactics) this.runtime.tactics = new TacticalRuntime(this.room, this.runtime);
    const reg = this.runtime.tactics.register(rec.id, { weapon, squadId: rec.player.teamId || 'default', autoDefense: true });
    if (!reg || !reg.ok) return false;
    this.runtime.tactics.setOrder(rec.id, 'attack', {});
    const st = this.runtime.tactics.fighters.get(rec.id);
    if (st && threat) {
      // Give the freshly auto-armed defender the same real last-seen/callout
      // context so it turns toward the attacker without an omniscient target.
      st.targetId = String(threat.id); st.lastSeen = { x: threat.x, y: threat.y, z: threat.z }; st.lastSeenAt = now; st.lastThreatAt = now;
      st.forcedThreatId = String(threat.id); // a player who attacked us is a target even if their team is neutral
      st.alertedAt = now; st.reactAt = now + (st.reactionMs || 0); if (st.status === 'idle') st.status = 'alerted';
      this.runtime.tactics.squad(String(st.squadId)).reportContact('defense:' + rec.id, String(threat.id), { x: threat.x, y: threat.y, z: threat.z }, now, this.config.alertTtlMs);
    }
    this.stats.autoArmed++;
    this.runtime.record('defense:auto_armed', { botId: rec.id, weapon });
    return true;
  }

  // Called before the busy check for EVERY living bot, before tactics.observe.
  observe(rec, now) {
    const p = rec.player, id = rec.id;
    if (!p || p.alive === false || !(p.health > 0)) { this.states.delete(id); return; }
    this.stats.observed++;
    if (this.runtime.tactics && this.runtime.tactics.fighters.has(id)) return;
    let s = this.states.get(id) || null;
    const enemies = this._hostiles(rec, this.config.sightRange);
    // Steady state is "no hostile visible": avoid allocating a filtered/sorted
    // copy and a new sightings row every 50 ms for every living bot. The
    // sighting timestamp still advances exactly as before.
    let visibleEnemies = NO_ENEMIES;
    if (enemies.length) {
      visibleEnemies = [];
      for (let i = 0; i < enemies.length; i++) { const e = enemies[i]; if (e.visible && e.alive) visibleEnemies.push(e); }
      if (visibleEnemies.length > 1) visibleEnemies.sort((a, b) => a.distance - b.distance);
    }
    if (visibleEnemies.length) {
      this.sightings.set(id, { at: now, enemies: visibleEnemies.slice(0, 6).map((e) => ({ id: e.id, x: e.x, y: e.y, z: e.z, distance: e.distance, health: e.health })) });
    } else {
      const prev = this.sightings.get(id);
      if (prev && prev.enemies.length === 0) prev.at = now;
      else this.sightings.set(id, { at: now, enemies: [] });
    }
    const seen = visibleEnemies[0] || null;
    // Awareness is not aggression: merely seeing a hostile team member does
    // not abandon work. A NEW threat exists only after real damage taken or a
    // trusted team callout; an already-engaged defender continues on sight.
    // Provenance of the current threat: 'sight' (personal line of sight),
    // 'hit' (real damage metadata) or 'callout' (trusted team alert). Only
    // sight/damage may publish a team alert (see _recordAlert below).
    let threat = (seen && s && s.active) ? { id: seen.id, x: seen.x, y: seen.y, z: seen.z } : null;
    let threatSource = threat ? 'sight' : null;
    const handledHitAt = Math.max((s && s.lastHitAt) || 0, this.handledHits.get(id) || 0);
    if (p.lastHitBy && p.lastHitAt && p.lastHitBy !== id && p.lastHitAt > handledHitAt) {
      const attacker = this.room.world.players.get(String(p.lastHitBy));
      if (attacker && attacker.isBot !== true && attacker.noclip === true) {
        // /noclip humans are invisible: damage from one never becomes a
        // target/alert for a bot that cannot perceive that player.
        this.handledHits.set(id, p.lastHitAt);
      } else if (attacker && attacker.alive !== false && attacker.health > 0) {
        if (!threat) { threat = { id: attacker.id, x: attacker.x, y: attacker.y, z: attacker.z }; threatSource = 'hit'; }
        if (!s) s = this._newState(id);
        s.lastHitAt = p.lastHitAt; s.lastSeen = { x: attacker.x, y: attacker.y, z: attacker.z }; s.lastSeenAt = now;
        this.handledHits.set(id, p.lastHitAt);
      }
    }
    if (!threat) {
      const a = this._freshTeamAlert(rec, now);
      if (a) { threat = { id: a.targetId, x: a.x, y: a.y, z: a.z, callout: true }; threatSource = 'callout'; }
    }
    if (threat) {
      const fresh = !s || !s.active || s.threatId !== String(threat.id);
      if (!s) s = this._newState(id);
      if (fresh) {
        s.active = true; s.threatId = String(threat.id); s.alertedAt = now; s.reactAt = now + this.config.reactionMs; s.lastThreatAt = now; s.lastSeenAt = now;
        s.lastSeen = { x: threat.x, y: threat.y, z: threat.z }; s.mode = 'alert'; s.actionId = null; s.evadeGoal = null; s.cover = null; s.moveGoal = null; s.nextEvadeDecisionAt = 0; s.nextAttackAt = 0;
        this.stats.threats++;
        this.runtime.record('defense:threat', { botId: id, threatId: s.threatId, callout: !!threat.callout, fromHit: p.lastHitBy === s.threatId });
      } else { s.lastThreatAt = Math.max(s.lastThreatAt || 0, now); s.lastSeen = { x: threat.x, y: threat.y, z: threat.z }; s.lastSeenAt = now; }
      // Only a bot that was actually hit or personally sees the attacker
      // publishes/extends the team alert. An ally acting on a heard callout
      // must not re-record it: with two alerted allies each would overwrite the
      // single per-team alert entry with itself every tick (by:A -> by:B ->
      // by:A), keeping both in active defence forever after the attacker
      // leaves line of sight and never resuming their interrupted work.
      // A callout-heard threat still refreshes the listener's own contact
      // memory below, so it stays engaged while the caller's alert TTL is
      // live and then forgets it after forgetMs.
      if (threatSource !== 'callout') this._recordAlert(rec, threat, now);
      if (this._tryAutoArm(rec, threat, now)) { this.states.delete(id); return; }
      if (fresh) this._preempt(rec, s, now);
      this.states.set(id, s);
    } else if (s && s.active && now - (s.lastThreatAt || 0) > this.config.forgetMs) {
      this._end(rec, s, 'forgotten');
    }
  }
  _newState(botId) {
    return { botId, active: false, threatId: null, lastSeen: null, lastSeenAt: 0, alertedAt: 0, reactAt: 0, lastThreatAt: 0, lastHitAt: 0,
      mode: 'idle', actionId: null, pausedWorker: false, pausedRunId: null, evadeGoal: null, cover: null, moveGoal: null, nextEvadeDecisionAt: 0, nextAttackAt: 0, lastAttackAt: 0 };
  }
  _preempt(rec, s, now) {
    const task = this.room.botTask(rec.id);
    if (task && task.status === 'running' && this.runtime.worker.isActive(rec.id)) {
      const res = this.runtime.worker.interrupt(rec.id, 'combat:' + s.threatId);
      if (res && res.ok) { s.pausedWorker = true; s.pausedRunId = task.id; this.stats.preempts++; this.runtime.record('defense:worker_interrupted', { botId: rec.id, runId: task.id, threatId: s.threatId }); }
    }
    if (this.runtime.actions.isBusy(rec.id) && !s.pausedWorker) {
      const a = this.room.botAction(rec.id);
      if (a && a.type !== 'tool_attack') this.runtime.actions.cancel(rec.id, 'combat_interrupt');
    }
    if (this.runtime.activities && this.runtime.activities.enabled && this.runtime.terrainWalker && this.runtime.terrainWalker.isWalking(rec.id)) this.runtime.activities.cancelMove(rec.id, 'combat_interrupt');
  }
  _end(rec, s, reason) {
    this.states.delete(rec.id);
    if (this.runtime.activities && this.runtime.activities.enabled && this.runtime.terrainWalker && this.runtime.terrainWalker.isWalking(rec.id)) this.runtime.activities.cancelMove(rec.id, 'defense_clear');
    if (s.pausedWorker) {
      const task = this.room.botTask(rec.id);
      if (task && task.id === s.pausedRunId && task.status === 'interrupted') {
        const res = this.runtime.worker.resume(rec.id);
        if (res && res.ok) this.stats.resumes++; else s.resumeFailed = res && res.reason || 'resume_failed';
      }
    }
    this.runtime.record('defense:cleared', { botId: rec.id, reason, resumedRunId: s.pausedWorker ? s.pausedRunId : null });
  }
  _move(rec, goal) {
    if (!this.runtime.activities || !this.runtime.activities.enabled) return false;
    // Close doors behind defensive moves too (owner feedback: bots left doors
    // open). A fast combat/evade move still closes the door on the way through;
    // interrupting it mid-door hands the close to the next waiter (walker).
    const res = this.runtime.activities.requestMove(rec, goal, { speed: 3.4, doorPolicy: 'close' });
    return !!(res && res.ok);
  }
  _attack(rec, s, target, now) {
    if (this.runtime.terrainWalker && this.runtime.terrainWalker.isWalking(rec.id)) this.runtime.activities.cancelMove(rec.id, 'defense_engage');
    if (now < (s.nextAttackAt || 0)) return true;
    if (this.runtime.actions.isBusy(rec.id)) return true;
    const real = this.room.world.players.get(String(target.id)); if (!real) return true;
    this.runtime.aimGunAt(rec.player, real, 'body');
    const res = this.room.botAct(rec.id, 'tool_attack', { targetId: real.id });
    if (res && res.ok) { s.actionId = res.id; s.mode = 'fight'; this.stats.toolAttacks++; this.runtime.record('defense:tool_attack', { botId: rec.id, targetId: real.id }); return true; }
    if (res && res.reason === 'cooldown') { s.nextAttackAt = now + ((res.detail && res.detail.remainingMs) || 200); return true; }
    s.nextAttackAt = now + 250; s.lastAttackError = res && res.reason || 'attack_failed';
    return true;
  }
  _evade(rec, s, target, now) {
    if (this.runtime.terrainWalker && this.runtime.terrainWalker.isWalking(rec.id)) { s.mode = 'evade'; return true; }
    if (s.mode === 'evade' && s.nextEvadeDecisionAt && now < s.nextEvadeDecisionAt) return true;
    const p = rec.player, covers = findCoverCandidates(this.room, this.runtime, rec, target, { radius: this.config.coverRange });
    s.mode = 'evade'; s.nextEvadeDecisionAt = now + 2000;
    if (covers.length) {
      if (this._move(rec, covers[0])) { s.evadeGoal = { x: covers[0].x, z: covers[0].z }; s.cover = covers[0]; s.moveGoal = s.evadeGoal; this.stats.evades++; this.stats.coverMoves++; return true; }
    }
    const dx = p.x - target.x, dz = p.z - target.z, len = Math.hypot(dx, dz) || 1;
    const goal = { x: p.x + dx / len * this.config.evadeDistance, z: p.z + dz / len * this.config.evadeDistance };
    if (this._move(rec, goal)) { s.evadeGoal = { x: goal.x, z: goal.z }; s.moveGoal = s.evadeGoal; this.stats.evades++; return true; }
    return true;
  }
  tickBot(rec, now, dt) {
    const s = this.states.get(rec.id); if (!s || !s.active) return false;
    if (this.runtime.tactics && this.runtime.tactics.fighters.has(rec.id)) { this.states.delete(rec.id); return false; }
    const p = rec.player; if (p.alive === false || !(p.health > 0)) return false;
    if (s.actionId) {
      const a = this.room.botAction(rec.id);
      if (a && a.id === s.actionId && a.status === 'in_progress') return true;
      if (a && a.id === s.actionId && a.status === 'done') { this.stats.toolHits++; s.lastAttackAt = now; }
      s.actionId = null;
    }
    const rawEnemies = this._hostiles(rec, this.config.sightRange);
    let target = null;
    for (let i = 0; i < rawEnemies.length; i++) {
      const e = rawEnemies[i];
      if (!e.visible || !e.alive) continue;
      if (!target || e.distance < target.distance) target = e;
    }
    if (!target && s.threatId) {
      // A real human attacker is usually neutral in the team relation model;
      // once they have actually hit this bot they are still a visible threat.
      const attacker = this.room.world.players.get(String(s.threatId));
      if (attacker && attacker.isBot !== true && attacker.noclip === true) { /* invisible /noclip human */ } else if (attacker && attacker.alive !== false && attacker.health > 0 && this.runtime.worldView.canSee(rec.id, { x: attacker.x, y: attacker.y + 1.1, z: attacker.z }, this.config.sightRange)) {
        target = { id: attacker.id, x: attacker.x, y: attacker.y, z: attacker.z, distance: Math.hypot(attacker.x - p.x, attacker.z - p.z) };
      }
    }
    if (!target) {
      const t = s.threatId ? this.room.world.players.get(s.threatId) : null;
      if (!t || t.alive === false || !(t.health > 0)) { this._end(rec, s, 'threat_gone'); return false; }
      if (now - (s.lastThreatAt || 0) > this.config.forgetMs) { this._end(rec, s, 'forgotten'); return false; }
      return true;
    }
    if (s.threatId !== target.id) { s.threatId = target.id; s.reactAt = now + this.config.reactionMs; }
    s.lastSeen = { x: target.x, y: target.y, z: target.z }; s.lastSeenAt = now; s.lastThreatAt = now;
    if (now < (s.reactAt || 0)) return true;
    const real = this.room.world.players.get(String(target.id)) || target;
    const dist = Math.hypot(real.x - p.x, real.z - p.z);
    if (p.health <= this.config.retreatHealth) return this._evade(rec, s, real, now);
    if (dist <= this.config.approachRange) {
      if (dist <= rules.TOOL_ATTACK_REACH - 0.15) return this._attack(rec, s, real, now);
      if (this.runtime.terrainWalker && this.runtime.terrainWalker.isWalking(rec.id)) {
        if (s.mode !== 'approach') s.mode = 'approach';
        return true;
      }
      const dx = real.x - p.x, dz = real.z - p.z, d = dist || 1, stop = Math.max(1.2, rules.TOOL_ATTACK_REACH - 0.7);
      const goal = { x: real.x - dx / d * stop, z: real.z - dz / d * stop };
      if (this._move(rec, goal)) { s.mode = 'approach'; s.moveGoal = goal; s.evadeGoal = null; this.stats.approaches++; return true; }
    }
    return this._evade(rec, s, real, now);
  }
  isEngaged(botId) {
    const s = this.states.get(String(botId)); if (s && s.active) return true;
    // Read the live tactical record: this runs for every bot from
    // discovery.tick, so do not deep-clone a whole fighter state via get().
    const t = this.runtime.tactics && this.runtime.tactics.fighters && this.runtime.tactics.fighters.get(String(botId));
    if (!t) return false;
    return t.pausedWorker === true || ['engaged', 'reacting', 'in_cover', 'holding', 'alerted', 'taking_cover', 'retreating', 'responding', 'flanking', 'reloading', 'out_of_ammo'].includes(t.status);
  }
  snapshot() {
    const states = [...this.states.values()].map((s) => clone({ botId: s.botId, threatId: s.threatId, mode: s.mode, active: s.active, pausedWorker: s.pausedWorker, pausedRunId: s.pausedRunId, lastThreatAt: s.lastThreatAt, reactAt: s.reactAt }));
    return clone({ at: Number(this.clock()), config: this.config, stats: this.stats, states, sightings: Object.fromEntries(this.sightings) });
  }
}

module.exports = { DefenseRuntime, DEFENSE_DEFAULTS: DEFAULTS };
