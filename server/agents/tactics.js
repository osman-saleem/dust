'use strict';
// Phase 6 first tactical slice: perception, cover queries, squad contact
// call-outs, human-like reaction delay, deterministic aim error and combat
// priority interrupts/resume. Movement uses the shared activity/mover when it
// is enabled (otherwise the explicit legacy arena test backend), firing uses
// the real Room.botFireGun path, and planning jobs stay in WorkerRunner.
const rules = require('../../shared/game-rules');
const pieces = require('../../shared/building-pieces');
const config = require('../config');
const { clampNum } = require('../util');
const { countInventory, removeInventory } = require('./actions');
const isDoorType = pieces.isDoorType;

class SquadBlackboard {
  constructor(teamId) { this.teamId = teamId; this.contacts = new Map(); this.orders = new Map(); this.revision = 0; }
  reportContact(sourceId, targetId, position, now, ttlMs = 8000) {
    this.contacts.set(targetId, { sourceId, targetId, x: position.x, y: position.y, z: position.z, at: now, expiresAt: now + ttlMs, ttlMs }); this.revision++;
  }
  contactsFresh(now) { for (const [id, c] of this.contacts) if (now >= c.expiresAt) this.contacts.delete(id); return [...this.contacts.values()].map((c) => ({ ...c })); }
  order(workerId, order, options = {}) { this.orders.set(String(workerId), { workerId: String(workerId), order, targetId: options.targetId || null, targetKind: options.targetKind || null, targetUid: options.targetUid || null, issuedAt: options.now || 0 }); this.revision++; }
  snapshot(now = Date.now()) { return { teamId: this.teamId, revision: this.revision, contacts: this.contactsFresh(now), orders: [...this.orders.values()].map((o) => ({ ...o })) }; }
}

class TacticalRuntime {
  constructor(room, runtime, options = {}) {
    this.room = room; this.runtime = runtime;
    this.squads = new Map(); this.fighters = new Map(); this.formations = new Map(); this.patrols = new Map();
    this.defaults = { reactionMs: options.reactionMs ?? 280, aimErrorDeg: options.aimErrorDeg ?? 2.5, sightRange: options.sightRange ?? 36,
      attackRange: options.attackRange ?? 28, forgetMs: options.forgetMs ?? 1800, coverRange: options.coverRange ?? 9, retreatHealth: options.retreatHealth ?? 35, retreatDistance: options.retreatDistance ?? 6, contactTtlMs: options.contactTtlMs ?? 8000,
      reloadMs: options.reloadMs ?? 2500, flinchMs: options.flinchMs ?? 450, flinchMaxMs: options.flinchMaxMs ?? 1500, calloutStop: clampNum(options.calloutStop, 0.5, 12, 4), bowReloadMs: clampNum(options.bowReloadMs, 100, 10000, 900),
      suppressRadius: clampNum(options.suppressRadius, 0.2, 10, 2.2), suppressMs: clampNum(options.suppressMs, 100, 10000, 1400), suppressErrorScale: clampNum(options.suppressErrorScale, 1, 5, 1.6) };
    this.stats = { registered: 0, contacts: 0, interruptions: 0, resumed: 0, shots: 0, hits: 0, retreats: 0, coverMoves: 0, reloads: 0, roundsLoaded: 0, dryReloads: 0, flinches: 0, formationMoves: 0, calloutMoves: 0, searchMoves: 0, flankMoves: 0, suppressions: 0, defenseOrders: 0, defenseResumes: 0 };
  }
  _shared() { return !!(this.runtime.activities && this.runtime.activities.enabled); }
  // Derived weapon/tuning baseline for balancing: shots to kill a 100 hp
  // target and time-to-kill (first shot at t=0, then weapon shot spacing or
  // bow nock time), plus the currently active tunables. Pure read-only copy.
  balanceSnapshot() {
    const targetHealth = 100, weapons = {};
    for (const id of ['rifle', 'uzi', 'bow']) {
      const dmg = id === 'bow' ? { body: config.ARROW_DAMAGE_BODY, headshot: config.ARROW_DAMAGE_HEADSHOT } : rules.GUN_SPECS[id].damage;
      const spacing = id === 'bow' ? this.defaults.bowReloadMs : rules.GUN_SPECS[id].intervalMs;
      const shotsBody = Math.ceil(targetHealth / dmg.body), shotsHead = Math.ceil(targetHealth / dmg.headshot);
      weapons[id] = { damageBody: dmg.body, damageHead: dmg.headshot, shotsBody, shotsHead, shotSpacingMs: spacing, timeToKillBodyMs: (shotsBody - 1) * spacing, timeToKillHeadMs: (shotsHead - 1) * spacing,
        magazine: id === 'bow' ? 1 : rules.GUN_SPECS[id].magazine, ammoId: id === 'bow' ? 'arrow' : rules.GUN_SPECS[id].ammoId };
    }
    const t = this.defaults, tunables = {};
    for (const k of ['reactionMs', 'aimErrorDeg', 'sightRange', 'attackRange', 'forgetMs', 'coverRange', 'retreatHealth', 'retreatDistance', 'contactTtlMs', 'reloadMs', 'bowReloadMs', 'flinchMs', 'flinchMaxMs', 'calloutStop', 'suppressRadius', 'suppressMs', 'suppressErrorScale']) tunables[k] = t[k];
    return JSON.parse(JSON.stringify({ targetHealth, weapons, tunables }));
  }
  // Live tuning: changes the defaults used by FUTURE registrations (already
  // registered fighters keep their captured values). Known keys are clamped
  // to safe ranges; unknown / non-numeric values are ignored. Returns count.
  setTuning(patch = {}) {
    if (!patch || typeof patch !== 'object') return 0;
    const BOUNDS = { reactionMs: [0, 10000], aimErrorDeg: [0, 45], sightRange: [1, 180], attackRange: [1, 180], forgetMs: [0, 60000], coverRange: [1, 50], retreatHealth: [0, 100], retreatDistance: [0, 50], contactTtlMs: [1000, 60000], reloadMs: [100, 10000], flinchMs: [0, 2000], flinchMaxMs: [100, 5000], calloutStop: [0.5, 12], bowReloadMs: [100, 10000], suppressRadius: [0.2, 10], suppressMs: [100, 10000], suppressErrorScale: [1, 5] };
    let changed = 0;
    for (const [key, range] of Object.entries(BOUNDS)) {
      if (patch[key] === undefined) continue;
      const v = Number(patch[key]); if (!Number.isFinite(v)) continue;
      this.defaults[key] = clampNum(v, range[0], range[1]); changed++;
    }
    if (changed) this.runtime.record('tactic:tuning', { changed });
    return changed;
  }
  squad(id) { const key = String(id || 'default'); if (!this.squads.has(key)) this.squads.set(key, new SquadBlackboard(key)); return this.squads.get(key); }
  register(botId, options = {}) {
    const rec = this.runtime.get(botId); if (!rec) return null;
    const weapon = options.weapon || rec.player.tool;
    if (!['rifle', 'uzi', 'bow'].includes(weapon) || !rules.ITEMS[weapon]) return { ok: false, reason: 'unsupported_weapon' };
    if (!rec.inventory.some((s) => s && s.id === weapon && s.count > 0)) return { ok: false, reason: 'weapon_not_in_inventory' };
    const prevTool = rec.player.tool;
    rec.player.tool = weapon; rec.loadout.tool = weapon;
    const spec = this._specFor(weapon);
    const st = { botId: rec.id, squadId: String(options.squadId || rec.player.teamId || 'default'), weapon, magazine: spec.magazine, status: 'idle', order: 'attack', targetId: null,
      autoDefense: options.autoDefense === true, previousTool: options.autoDefense === true && prevTool !== weapon ? prevTool : null,
      lastSeen: null, lastSeenAt: null, alertedAt: null, reactAt: null, lastThreatAt: null, lastShotAt: -Infinity, lastHitAt: 0, reloadUntil: 0, shots: 0, hits: 0, interruptions: 0, resumed: 0,
      cover: null, orderedNav: false, goal: null, pausedWorker: false, defending: false, defenseTargetId: null, heardCallout: false, orderTarget: null, breachRunId: null, breachStarted: false,
      reloads: 0, roundsLoaded: 0, dryReloads: 0, flinchUntil: 0, flinchDmg: 0, flinchErrorScale: 1, suppressedUntil: 0, lastHealth: rec.player.health, searchIndex: 0, flankTargetId: null, flankSettled: false, flankGoal: null, flankMoves: 0, reactionMs: clampNum(options.reactionMs, 0, 10000, this.defaults.reactionMs), aimErrorDeg: clampNum(options.aimErrorDeg, 0, 45, this.defaults.aimErrorDeg),
      sightRange: clampNum(options.sightRange, 1, 180, this.defaults.sightRange), attackRange: clampNum(options.attackRange, 1, 180, this.defaults.attackRange), retreatHealth: clampNum(options.retreatHealth, 0, 100, this.defaults.retreatHealth) };
    // Role assignment: explicit leader/follower/flanker, otherwise the first
    // registered member of a squad leads and later members follow.
    let role = ['leader', 'follower', 'flanker'].includes(options.role) ? options.role : null;
    if (!role) role = [...this.fighters.values()].some((o) => o.squadId === st.squadId && o.role === 'leader') ? 'follower' : 'leader';
    if (role === 'leader') for (const o of this.fighters.values()) if (o.squadId === st.squadId && o.role === 'leader') o.role = 'follower';
    st.role = role; st.formationSlot = null;
    this.fighters.set(rec.id, st); this.stats.registered++; return { ok: true, ...this._public(st) };
  }
  _public(st) { return JSON.parse(JSON.stringify(st)); }
  get(botId) { const st = this.fighters.get(String(botId)); return st ? this._public(st) : null; }
  setOrder(botId, order, options = {}) {
    const st = this.fighters.get(String(botId)); if (!st || !['attack', 'hold', 'retreat', 'breach'].includes(order)) return false;
    if (order === 'breach') {
      if (!options || (options.targetKind !== 'build' && options.targetKind !== 'door') || typeof options.targetUid !== 'string' || !options.targetUid) return false;
      const exists = options.targetKind === 'build' ? this.room.world.builds.has(options.targetUid) : !!this.room.world.deployables.get(options.targetUid) && isDoorType(this.room.world.deployables.get(options.targetUid).type);
      if (!exists) return false;
      st.orderTarget = { targetKind: options.targetKind, targetUid: options.targetUid }; st.breachRunId = null; st.breachStarted = false; st.status = 'breaching';
    } else st.orderTarget = null;
    st.order = order; st.alertedAt = this.nowValue; const board = this.squad(st.squadId); board.order(st.botId, order, { ...options, now: this.nowValue });
    if (order === 'attack') { st.reactAt = (this.nowValue || 0) + st.reactionMs; if (st.status === 'holding' || st.status === 'in_cover') st.status = 'engaged'; }
    return true;
  }
  _sees(st, rec) {
    // Combat targets are enemy-team players plus real human players. Humans
    // join without a team id, so a team-relation-only scan would never let an
    // armed bot open fire on a person. hostiles() still excludes same-team
    // humans and requires a real, live, ready, visible target.
    const wv = this.runtime.worldView;
    const enemies = wv ? (typeof wv.hostiles === 'function' ? wv.hostiles(rec.id, { radius: st.sightRange }) : wv.enemies(rec.id, { radius: st.sightRange })) : [];
    const out = enemies.filter((e) => e.visible && e.alive && Math.abs(e.y - rec.player.y) < 8).sort((a, b) => a.distance - b.distance);
    // Slice D auto-defence: a player who actually attacked this bot is a valid
    // visible target even when their team relation is neutral (ordinary human).
    if (st.forcedThreatId && !out.some((e) => e.id === st.forcedThreatId)) {
      const p = this.room.world.players.get(String(st.forcedThreatId));
      if (p && p.noclip !== true && p.alive !== false && p.health > 0 && Math.abs(p.y - rec.player.y) < 8 && this.runtime.worldView.canSee(rec.id, { x: p.x, y: p.y + 1.1, z: p.z }, st.sightRange)) {
        out.push({ id: p.id, x: p.x, y: p.y, z: p.z, health: p.health, alive: true, visible: true, distance: Math.hypot(p.x - rec.player.x, p.y - rec.player.y, p.z - rec.player.z) });
        out.sort((a, b) => a.distance - b.distance);
      }
    }
    return out;
  }
  _contact(board, st, targetId, now) {
    const target = this.room.world.players.get(String(targetId)); if (!target) return;
    const before = st.targetId; st.lastSeen = { x: target.x, y: target.y, z: target.z }; st.lastSeenAt = now; st.lastThreatAt = now; st.targetId = target.id;
    if (before !== target.id || !st.alertedAt) { st.alertedAt = now; st.reactAt = now + st.reactionMs; }
    board.reportContact(st.botId, target.id, target, now, this.defaults.contactTtlMs); this.stats.contacts++;
  }
  // Called before the busy check. Authoritative damage metadata comes from
  // Room.fireGunFor/resolveServerArrowHit; a hit source is known even if the
  // attacker is behind cover when the next AI tick runs.
  observe(rec, now) {
    const st = this.fighters.get(rec.id); if (!st) return;
    this.nowValue = now; const p = rec.player; if (p.alive === false || !(p.health > 0)) return;
    const board = this.squad(st.squadId);
    // A /noclip human is invisible: even if they shoot a bot, the hit does not
    // create a target/contact/alert for a player the bot cannot perceive.
    const hitAttacker = p.lastHitBy ? this.room.world.players.get(String(p.lastHitBy)) : null;
    if (hitAttacker && hitAttacker.isBot !== true && hitAttacker.noclip === true) st.lastHitAt = Math.max(st.lastHitAt || 0, p.lastHitAt || 0);
    if (p.lastHitBy && p.lastHitAt && p.lastHitAt > st.lastHitAt && p.lastHitBy !== rec.id) {
      // Damage-sensitive aim flinch: the real health drop sizes a short window
      // in which this fighter's deterministic shot error is scaled up.
      const dmg = Math.max(1, (Number.isFinite(st.lastHealth) ? st.lastHealth : p.health) - p.health);
      st.flinchDmg = dmg; st.flinchErrorScale = Math.min(4, 1 + dmg / 20);
      st.flinchUntil = now + clampNum(Math.round(this.defaults.flinchMs * (0.5 + dmg / 40)), 100, this.defaults.flinchMaxMs);
      this.stats.flinches++; this.runtime.record('tactic:flinch', { botId: rec.id, damage: dmg, until: st.flinchUntil, errorScale: st.flinchErrorScale });
      st.lastHitAt = p.lastHitAt; this._contact(board, st, p.lastHitBy, now); st.alertedAt = now;
      // React once to the opening hit. Resetting the full reaction window on
      // every landed shot would make a defender permanently unable to return
      // fire against a fast automatic weapon; damage already adds flinch/suppression.
      if (!(st.reactAt && st.reactAt >= now)) st.reactAt = now + st.reactionMs;
      st.status = 'reacting';
      const ctx = this.runtime.worker.active.get(rec.id);
      if (ctx && ctx.run.status === 'running' && this.runtime.worker.interrupt(rec.id, 'combat:' + p.lastHitBy)) { st.pausedWorker = true; st.interruptions++; this.stats.interruptions++; }
      if (this.runtime.actions.isBusy(rec.id) && !ctx) this.runtime.actions.cancel(rec.id, 'combat_interrupt');
      if (!ctx) {
        if (this._shared()) {
          if (this.runtime.terrainWalker.isWalking(rec.id)) { this.runtime.activities.cancelMove(rec.id, 'combat_interrupt'); st.orderedNav = false; }
        } else if (this.runtime.navigation && this.runtime.navigation.isNavigating(rec.id)) { this.runtime.navigation.cancel(rec.id, 'combat_interrupt'); st.orderedNav = false; }
      }
      // An armed team member may be in the middle of an ordinary work task
      // holding its work tool (pickaxe, hammer, ...). Swap to the real carried
      // weapon before returning fire; the old tool is restored before the
      // interrupted worker run resumes (see _restoreAutoTool).
      this._equipWeaponForCombat(rec, st);
      this.runtime.record('tactic:damaged', { botId: rec.id, attacker: p.lastHitBy, health: p.health });
    }
    // A working defender reacts to a *visible* hostile even while a timed
    // WorkerRunner action is in wind-up (the runtime skips tickBot while
    // actions.isBusy, so detection has to live here). Only an attack-order
    // fighter with a normal WorkerRunner run is interrupted this way; breach
    // jobs keep their own dedicated priority path.
    this._tryDefenseInterrupt(st, rec);
    st.lastHealth = p.health;
  }
  _tryDefenseInterrupt(st, rec) {
    if (st.order !== 'attack' || st.defending || st.pausedWorker) return false;
    const ctx = this.runtime.worker.active.get(rec.id);
    if (!ctx || ctx.run.status !== 'running') return false;
    // Only interrupt real work when the threat is inside the weapon's actual
    // attack range. Previously any hostile inside sightRange (36 m) parked a
    // worker even though the bot cannot fire past attackRange (28 m): two
    // armed teams at ~34 m froze each other mid-meal forever (and far allies
    // were parked by squad call-outs from the stand-off). Visible-but-out-of-
    // range enemies leave workers alone; they engage once actually in range.
    const enemies = this._sees(st, rec).filter((e) => e.distance <= st.attackRange + 2);
    if (!enemies.length) return false;
    if (st.magazine <= 0 && !(countInventory(rec, this._specFor(st.weapon).ammoId) > 0)) return false;
    const threat = enemies.find((x) => x.id === st.targetId) || enemies[0];
    const int = this.runtime.worker.interrupt(rec.id, 'combat:' + threat.id);
    if (!int.ok) return false;
    // The interrupted work task may have equipped a work tool; put the real
    // weapon back in hand so the fighter can actually fire. previousTool is
    // restored by _restoreAutoTool before the worker run resumes.
    this._equipWeaponForCombat(rec, st);
    st.pausedWorker = true; st.defending = true; st.defenseTargetId = threat.id;
    st.interruptions++; this.stats.interruptions++; this.stats.defenseOrders++;
    this.runtime.record('tactic:defense_order', { botId: rec.id, squadId: st.squadId, threatId: threat.id, reason: 'visible_threat', runId: ctx.run.id, stepIndex: int.stepIndex });
    this.runtime.record('tactic:worker_interrupted', { botId: rec.id, runId: ctx.run.id, reason: int.reason, source: 'defense_order', threatId: threat.id });
    return true;
  }
  // Ensure a registered fighter holds its registered firearm. Bots pre-armed
  // by team armament keep their uzi in the pack while a WorkerRunner step has
  // them holding an axe/pickaxe/hammer; the worker action is either already
  // interrupted or about to be, so switching the replicated tool changes no
  // work state. Returns true when the weapon is in hand afterwards.
  _equipWeaponForCombat(rec, st) {
    const p = rec.player;
    if (p.tool === st.weapon) return true;
    if (!(countInventory(rec, st.weapon) > 0)) return false;
    if (st.previousTool === null || st.previousTool === undefined) st.previousTool = p.tool || null;
    p.tool = st.weapon; rec.loadout.tool = st.weapon; this.runtime._broadcastState(p);
    this.runtime.record('tactic:combat_equip', { botId: rec.id, weapon: st.weapon, replaced: st.previousTool });
    return true;
  }
  findCover(botId, threatId, options = {}) {
    const rec = this.runtime.get(botId), threat = this.room.world.players.get(String(threatId)); const st = this.fighters.get(String(botId));
    if (!rec || !threat || !st) return [];
    return findCoverCandidates(this.room, this.runtime, rec, threat, { radius: options.radius === undefined ? this.defaults.coverRange : options.radius });
  }
  // Weapon specs: firearms use the shared GUN_SPECS; the bow is a single-arrow
  // weapon that nocks from real inventory `arrow` items between shots.
  _specFor(weapon) {
    if (weapon === 'bow') return { id: 'bow', ammoId: 'arrow', magazine: 1, intervalMs: 0, isBow: true };
    return rules.GUN_SPECS[weapon];
  }
  _reloadMs(st) { return st.weapon === 'bow' ? this.defaults.bowReloadMs : this.defaults.reloadMs; }
  _aimAndFire(st, rec, target, now) {
    const p = rec.player, spec = this._specFor(st.weapon);
    // Never waste a cadence slot or count a hit on a bot still holding a work
    // tool: swap to the carried weapon first (no-op for a fighter already
    // holding it). If the weapon was lost, there is nothing real to fire.
    if (!this._equipWeaponForCombat(rec, st)) return;
    if (st.magazine <= 0) {
      // An empty magazine can only be refilled from the fighter's real
      // inventory reserve. No reserve → out_of_ammo (no invented shots).
      if (!(countInventory(rec, spec.ammoId) > 0)) { st.status = 'out_of_ammo'; return; }
      if (now >= (st.reloadUntil || 0)) { st.status = 'reloading'; st.reloadUntil = now + this._reloadMs(st); }
      return;
    }
    if (now - st.lastShotAt < spec.intervalMs) return;
    st.lastShotAt = now;
    if (spec.isBow) this.runtime.aimBowAt(p, target); else this.runtime.aimGunAt(p, target, 'body');
    // Deterministic human-like error (no runtime randomness): each shot uses a
    // low-discrepancy pair scaled by configured degrees. Zero error is allowed
    // for controlled tests; production defaults intentionally include several.
    // While recovering from a real hit the configured error is multiplied by
    // the damage-sized flinch factor.
    const flinching = now < (st.flinchUntil || 0), suppressed = now < (st.suppressedUntil || 0);
    let errorMult = flinching ? (st.flinchErrorScale || 1) : 1;
    if (suppressed) errorMult = Math.max(errorMult, this.defaults.suppressErrorScale);
    const errorDeg = st.aimErrorDeg * errorMult;
    const h = ((st.shots + 1) * 2654435761) >>> 0, rad = errorDeg * Math.PI / 180;
    p.yaw += Math.sin(h) * rad; p.headYaw = p.yaw; p.pitch = clampNum(p.pitch + Math.cos(h * 1.37) * rad, -1.6, 1.6);
    if (spec.isBow) {
      // Real arrow launch through Room.botFireArrow (no targetId: it keeps the
      // ballistic aim + our deterministic error); the arrow is simulated by
      // Room.tick like any other arrow.
      const arrow = this.room.botFireArrow(rec.id, {});
      if (!arrow) return;
      st.shots++; this.stats.shots++; st.magazine--;
      if (st.magazine <= 0) { st.status = 'reloading'; st.reloadUntil = now + this._reloadMs(st); }
      return;
    }
    const result = this.room.botFireGun(rec.id, { weapon: st.weapon });
    if (!result.accepted) return;
    st.shots++; this.stats.shots++; st.magazine--; if (result.hit) { st.hits++; this.stats.hits++; }
    if (!result.hit) this._suppressNearMiss(st, rec, p, now);
    if (st.magazine <= 0) { st.status = 'reloading'; st.reloadUntil = now + this._reloadMs(st); }
  }
  // Suppressing fire: a missed shot passing within suppressRadius of another
  // registered fighter's body centre suppresses it for suppressMs, scaling
  // its own deterministic aim error by suppressErrorScale until expiry.
  _suppressNearMiss(st, rec, p, now) {
    const cp = Math.cos(p.pitch), sp = Math.sin(p.pitch), sy = Math.sin(p.headYaw), cy = Math.cos(p.headYaw);
    const dx = -sy * cp, dy = sp, dz = -cy * cp, ox = p.x, oy = p.y + config.ARROW_EYE_HEIGHT, oz = p.z;
    for (const o of this.fighters.values()) {
      if (o.botId === rec.id) continue;
      const orec = this.runtime.get(o.botId), q = orec && orec.player;
      if (!q || q.alive === false || !(q.health > 0)) continue;
      const tx = q.x - ox, ty = q.y + 1.1 - oy, tz = q.z - oz, along = tx * dx + ty * dy + tz * dz;
      if (along <= 0) continue;
      const d = Math.hypot(q.x - (ox + dx * along), q.y + 1.1 - (oy + dy * along), q.z - (oz + dz * along));
      if (d <= this.defaults.suppressRadius) {
        const until = now + this.defaults.suppressMs;
        if (until > (o.suppressedUntil || 0)) o.suppressedUntil = until;
        this.stats.suppressions++;
        this.runtime.record('tactic:suppressed', { by: rec.id, botId: o.botId, distance: Math.round(d * 100) / 100, until });
      }
    }
  }
  // Reload completion: move real rounds from the bot inventory into the
  // magazine (partial reload allowed). With no reserve left the fighter ends
  // out_of_ammo rather than receiving free bullets.
  _finishReload(st, rec) {
    const spec = this._specFor(st.weapon);
    const need = Math.max(0, spec.magazine - st.magazine);
    const take = Math.min(need, countInventory(rec, spec.ammoId));
    if (take > 0) removeInventory(rec, spec.ammoId, take);
    st.magazine += take; st.reloads++; st.roundsLoaded += take;
    this.stats.reloads++; this.stats.roundsLoaded += take;
    if (st.magazine <= 0) { st.status = 'out_of_ammo'; st.dryReloads++; this.stats.dryReloads++; st.reloadUntil = 0; }
    else st.status = 'engaged';
    this.runtime.record('tactic:reloaded', { botId: rec.id, weapon: st.weapon, loaded: take, magazine: st.magazine, reserve: countInventory(rec, spec.ammoId) });
  }
  _startMove(st, rec, goal) {
    if (this._shared()) {
      // Every tactical move (including retreat/evade) closes the door behind
      // the bot; no tactical state leaves a base door open (owner feedback).
      const res = this.runtime.activities.requestMove(rec, goal, { speed: 3.2, doorPolicy: 'close' });
      if (!res.ok) return false;
      st.goal = res.goal ? { x: res.goal.x, z: res.goal.z } : { x: goal.x, z: goal.z }; st.orderedNav = true; return true;
    }
    if (!this.runtime.navigation) return false;
    const res = this.room.botNavigateTo(rec.id, goal, { speed: 3.2 }); if (!res.ok) return false;
    st.goal = { x: goal.x, z: goal.z }; st.orderedNav = true; return true;
  }
  assignRole(botId, role) {
    const st = this.fighters.get(String(botId));
    if (!st || !['leader', 'follower', 'flanker'].includes(role)) return false;
    if (role === 'leader') for (const o of this.fighters.values()) if (o.botId !== st.botId && o.squadId === st.squadId && o.role === 'leader') o.role = 'follower';
    st.role = role; this.runtime.record('tactic:role', { botId: st.botId, role, squadId: st.squadId });
    return true;
  }
  // Opt-in formation for a squad. `line` abreast, `column` single file behind
  // the leader, `wedge` alternating to both sides; `flankers` take the wide
  // outer slot. Offsets are rotated by the leader's facing (headYaw).
  setFormation(squadId, options = {}) {
    const key = String(squadId || 'default'), type = options.type || 'wedge', spacing = clampNum(options.spacing, 0.8, 10, 1.8);
    if (!['line', 'wedge', 'column'].includes(type)) return false;
    this.formations.set(key, { type, spacing }); this.runtime.record('tactic:formation', { squadId: key, type, spacing });
    return true;
  }
  // Opt-in squad advance/search route (authored waypoints). Idle, threat-free
  // attack-order squad members walk the points in order with real navigation;
  // loop=true cycles back to the first point, otherwise they stop at the end.
  // hold/retreat/cover/combat/callout states are never overridden.
  setPatrol(squadId, points, options = {}) {
    const key = String(squadId || 'default');
    const pts = (Array.isArray(points) ? points : []).filter((q) => q && Number.isFinite(Number(q.x)) && Number.isFinite(Number(q.z))).map((q) => ({ x: Number(q.x), z: Number(q.z) }));
    if (!pts.length || pts.length > 64) return false;
    this.patrols.set(key, { points: pts, loop: options.loop !== false });
    for (const st of this.fighters.values()) if (st.squadId === key) st.searchIndex = 0;
    this.runtime.record('tactic:patrol', { squadId: key, points: pts.length, loop: options.loop !== false });
    return true;
  }
  clearPatrol(squadId) { return this.patrols.delete(String(squadId || 'default')); }
  _formationSlot(st, leader, index) {
    const f = this.formations.get(st.squadId); if (!f) return null;
    const lp = leader.player || (leader.botId ? ((this.runtime.get(leader.botId) || {}).player) : null) || leader;
    const yaw = Number.isFinite(lp.headYaw) ? lp.headYaw : (Number(lp.yaw) || 0);
    const fwd = [-Math.sin(yaw), -Math.cos(yaw)], right = [Math.cos(yaw), -Math.sin(yaw)];
    let r = 0, k = 0;
    if (f.type === 'column') k = index + 1;
    else if (f.type === 'line') r = (index % 2 === 0 ? 1 : -1) * Math.ceil((index + 1) / 2);
    else { r = (index % 2 === 0 ? -1 : 1) * Math.ceil((index + 1) / 2); k = Math.ceil((index + 1) / 2); }
    if (st.role === 'flanker') r *= 2;
    return { x: lp.x + right[0] * r * f.spacing + fwd[0] * k * f.spacing, z: lp.z + right[1] * r * f.spacing + fwd[1] * k * f.spacing };
  }
  tickBot(rec, now, dt) {
    const st = this.fighters.get(rec.id); if (!st) return false;
    this.nowValue = now; const p = rec.player; if (p.alive === false || !(p.health > 0)) return false;
    if (now < st.reloadUntil) { st.status = 'reloading'; return true; }
    if (st.status === 'reloading' && now >= st.reloadUntil) this._finishReload(st, rec);
    // Explicit breach order owns its physical WorkerRunner job. Combat damage
    // above sets pausedWorker and cancels it; after disengage the same run is
    // resumed below/then normal worker ticking continues it from the real pose.
    if (st.order === 'breach' && !st.pausedWorker) {
      if (!st.breachRunId) {
        const target = st.orderTarget; if (!target || (target.targetKind === 'build' ? !this.room.world.builds.has(target.targetUid) : !this.room.world.deployables.has(target.targetUid))) { st.status = 'breach_target_gone'; return true; }
        // A planted charge is already counting down on the real room fuse:
        // wait for it to detonate instead of sending the breacher back with
        // another charge in the same tick. If the target survives its hit
        // (per-tier structural threshold Wood 1 / Stone 2 / Metal 4 / HQM 8,
        // or 1/1/2 for deployable doors) the next decision tick starts a fresh
        // planting run.
        const armed = [...this.room.world.drops.values()].some((d) => d && d.c4Armed &&
          d.c4TargetKind === target.targetKind && d.c4TargetUid === target.targetUid && d.c4EndsAt > now);
        if (armed) { st.status = 'breach_armed'; return true; }
        const res = this.room.botRunScript(rec.id, [{ type: 'plantC4', targetKind: target.targetKind, targetUid: target.targetUid }], { name: 'Breach ' + target.targetUid, speed: 3 });
        if (!res.ok) { st.status = 'breach_failed'; st.breachError = res.reason || 'worker_start_failed'; return true; }
        st.breachRunId = res.runId; st.breachStarted = true; st.status = 'breaching'; st.alertedAt = now; st.reactAt = now + st.reactionMs; st.lastThreatAt = now;
        return true;
      }
      const task = this.room.botTask(rec.id);
      if (task && task.id === st.breachRunId && task.status === 'running') return false;
      if (task && task.id === st.breachRunId && task.status === 'done') { st.status = 'breach_complete'; st.breachRunId = null; return false; }
      if (task && task.id === st.breachRunId && ['failed', 'cancelled'].includes(task.status)) { st.status = 'breach_failed'; st.breachError = task.reason || task.status; st.breachRunId = null; return true; }
    }
    const board = this.squad(st.squadId);
    // Attack decisions use the real weapon range. A hostile merely visible
    // beyond attackRange must not freeze a worker or feed a permanent
    // "engaged/holding" no-fire stand-off.
    let enemies = this._sees(st, rec).filter((e) => e.distance <= st.attackRange + 2);
    const workerCtx = this.runtime.worker && this.runtime.worker.active ? this.runtime.worker.active.get(rec.id) : null;
    const holdingWorkRun = st.pausedWorker || !!(workerCtx && (workerCtx.run.status === 'running' || workerCtx.run.status === 'interrupted'));
    // A working bot whose weapon is truly empty cannot win a stand-off: give
    // its work back to it rather than leaving it frozen/blocked forever. This
    // covers both a combat-paused run and a run that was still "running" when
    // the last round went out and the bot ended dry in front of an enemy.
    // (Idle/free fighters keep the existing out_of_ammo combat contract.)
    if (holdingWorkRun && st.status === 'out_of_ammo' && st.magazine <= 0
        && !(countInventory(rec, this._specFor(st.weapon).ammoId) > 0)) {
      enemies = []; st.targetId = null; st.heardCallout = false; st.lastThreatAt = 0; st.status = 'idle';
    }
    // Slice D auto-defence: an ordinary working bot that picks a carried gun to
    // answer a threat returns to its previous tool when clear (restored below)
    // and re-equips the real weapon here on a later threat.
    if (st.autoDefense && enemies.length && p.tool !== st.weapon && countInventory(rec, st.weapon) > 0) this._equipWeaponForCombat(rec, st);
    if (enemies.length && st.order !== 'hold') {
      const e = enemies.find((x) => x.id === st.targetId) || enemies[0]; this._contact(board, st, e.id, now); st.heardCallout = false;
    } else if (!enemies.length && !holdingWorkRun) {
      // Idle/ordered bots still respond to squad call-outs. A bot with a real
      // (running or combat-paused) work run keeps working unless it personally
      // sees a threat inside attack range; far call-outs must not hold its
      // parked run hostage indefinitely while the spotter keeps refreshing.
      const calls = board.contactsFresh(now).filter((c) => c.sourceId !== rec.id && c.targetId !== rec.id);
      if (calls.length) { const c = calls[calls.length - 1]; st.targetId = c.targetId; st.lastSeen = { x: c.x, y: c.y, z: c.z }; st.lastThreatAt = Math.max(st.lastThreatAt || 0, c.at); st.heardCallout = true; if (st.status === 'idle') st.status = 'alerted'; }
      else if (st.heardCallout) st.heardCallout = false;
    } else if (!enemies.length && holdingWorkRun && st.heardCallout) {
      st.heardCallout = false;
    }
    // Take/keep cover when hurt; otherwise retreat away from the threat when badly hurt.
    const target = st.targetId ? this.room.world.players.get(st.targetId) : null;
    if (st.order === 'retreat' && !st.orderedNav && target) {
      const dx = p.x - target.x, dz = p.z - target.z, d = Math.hypot(dx, dz) || 1, goal = { x: p.x + dx / d * this.defaults.retreatDistance, z: p.z + dz / d * this.defaults.retreatDistance };
      if (this._startMove(st, rec, goal)) { st.status = 'retreating'; this.stats.retreats++; }
    }
    if (st.orderedNav) {
      if (this._shared()) {
        if (!this.runtime.terrainWalker.isWalking(rec.id)) {
          st.orderedNav = false; st.cover = st.status === 'retreating' ? st.goal : st.cover;
          if (st.status === 'retreating') st.status = 'holding'; else if (st.status === 'taking_cover') st.status = 'in_cover'; else if (st.status === 'forming') st.status = 'idle'; else if (st.status === 'responding') st.status = 'alerted'; else if (st.status === 'searching') st.status = 'idle'; else if (st.status === 'flanking') { st.status = 'engaged'; st.flankSettled = true; st.flankGoal = null; }
        } else return true;
      } else if (!this.runtime.navigation) { st.orderedNav = false; } else {
        this.runtime.navigation.tickBot(rec, dt);
        if (this.runtime.navigation.isNavigating(rec.id)) return true;
        st.orderedNav = false; st.cover = st.status === 'retreating' ? st.goal : st.cover;
        if (st.status === 'retreating') st.status = 'holding'; else if (st.status === 'taking_cover') st.status = 'in_cover'; else if (st.status === 'forming') st.status = 'idle'; else if (st.status === 'responding') st.status = 'alerted'; else if (st.status === 'searching') st.status = 'idle'; else if (st.status === 'flanking') { st.status = 'engaged'; st.flankSettled = true; st.flankGoal = null; }
      }
    }
    if (st.order === 'hold') { st.status = 'holding'; return st.heardCallout || !!st.targetId; }
    // Call-out-driven help: an attack-order ally that only HEARD a contact
    // (no personal line of sight) advances to a stand-off point near the
    // called-out last-seen position. It still needs its own sight to fire;
    // hold/retreat/paused/cover states are untouched.
    if (st.heardCallout && st.order === 'attack' && !st.pausedWorker && !enemies.length && st.lastSeen && !st.orderedNav) {
      const hdx = st.lastSeen.x - p.x, hdz = st.lastSeen.z - p.z, hdist = Math.hypot(hdx, hdz), stop = this.defaults.calloutStop;
      if (hdist > stop + 0.05) {
        const goal = { x: st.lastSeen.x - hdx / hdist * stop, z: st.lastSeen.z - hdz / hdist * stop };
        if (this._startMove(st, rec, goal)) { st.status = 'responding'; this.stats.calloutMoves++; }
      }
    }
    if (target && p.health <= st.retreatHealth && st.order !== 'retreat') { this.setOrder(rec.id, 'retreat'); return true; }
    if (target && p.health < 65 && st.status === 'engaged' && !st.cover) {
      const covers = this.findCover(rec.id, target.id, { radius: this.defaults.coverRange });
      if (covers.length && this._startMove(st, rec, covers[0])) { st.cover = covers[0]; st.status = 'taking_cover'; this.stats.coverMoves++; return true; }
    }
    // Flankers: once per target, a flanker with a visible threat walks a real
    // navigation path to a lateral flank point (6 m to its side, 2 m short of
    // the threat) before settling to fire from there. It still needs personal
    // sight to fire; cover/retreat/hold/paused states are untouched.
    if (st.role === 'flanker' && enemies.length && target && st.order === 'attack' && !st.pausedWorker && p.health > st.retreatHealth) {
      if (st.flankTargetId !== target.id) { st.flankTargetId = target.id; st.flankSettled = false; st.flankGoal = null; }
      if (!st.flankSettled && !st.orderedNav && now >= (st.reactAt || 0)) {
        const fdx = target.x - p.x, fdz = target.z - p.z, fd = Math.hypot(fdx, fdz) || 1;
        const side = st.botId.length % 2 === 0 ? 1 : -1;
        const goal = { x: target.x + (-fdz / fd) * 6 * side - (fdx / fd) * 2, z: target.z + (fdx / fd) * 6 * side - (fdz / fd) * 2 };
        if (this._startMove(st, rec, goal)) { st.status = 'flanking'; st.flankGoal = goal; st.flankMoves = (st.flankMoves || 0) + 1; this.stats.flankMoves++; return true; }
        st.flankSettled = true; // no walkable flank route: fight from here
      }
    }
    if (enemies.length && target && (st.order === 'attack' || (st.order === 'breach' && st.pausedWorker))) {
      if (now < (st.reactAt || 0)) { st.status = 'reacting'; return true; }
      const dist = Math.hypot(target.x - p.x, target.y - p.y, target.z - p.z);
      // Small vertical/terrain tolerance: attackRange is the engagement band,
      // the real weapon accepts shots far beyond it. Without this a 27.7 m
      // horizontal pair on different floor heights was interrupted but never
      // allowed to fire, freezing both workers indefinitely.
      if (dist <= st.attackRange + 2) { st.status = 'engaged'; this._aimAndFire(st, rec, target, now); return true; }
    }
    if (st.status === 'holding' && st.order === 'attack') { st.status = 'engaged'; return true; }
    // Combat finished/forgotten: only now resume suspended work. WorkerRunner
    // revalidates preconditions naturally; a vanished node produces target_gone.
    const threatFresh = st.lastThreatAt !== null && now - st.lastThreatAt <= this.defaults.forgetMs;
    if (!threatFresh && !enemies.length && !st.heardCallout && ['engaged', 'reacting', 'in_cover', 'holding', 'alerted', 'taking_cover', 'retreating', 'out_of_ammo'].includes(st.status)) {
      st.status = 'idle'; st.targetId = null; st.cover = null; st.lastSeen = null; st.flankTargetId = null; st.flankSettled = false; st.flankGoal = null; st.forcedThreatId = null;
      // Restore the work tool (axe/pickaxe/hammer) BEFORE any worker run is
      // resumed so a resumed gather/build step never sees the gun as its tool.
      if (st.previousTool) this._restoreAutoTool(rec, st);
      if (!st.pausedWorker) return false;
    }
    // Resume/retry suspended work once combat is clear. This is kept outside
    // the status branch above because a post-combat looting run
    // (WorkerRunner.startPriority) temporarily owns the worker slot while the
    // original run is parked interrupted: the first resume attempt fails with
    // `not_interrupted`, and must be retried on later ticks after the priority
    // run restores the original. While that priority run is active the tick is
    // released so WorkerRunner can advance it.
    if (st.pausedWorker && !threatFresh && !enemies.length && !st.heardCallout) {
      const ctx = this.runtime.worker.active.get(rec.id);
      if (ctx && ctx.run && ctx.run.priority) return false;
      const resumed = this.runtime.worker.resume(rec.id);
      if (resumed.ok) {
        st.pausedWorker = false; st.resumed++; this.stats.resumed++; this.runtime.record('tactic:worker_resumed', { botId: rec.id });
        if (st.defending) { st.defending = false; st.defenseTargetId = null; this.stats.defenseResumes++; this.runtime.record('tactic:defense_resumed', { botId: rec.id, runId: resumed.runId }); }
      } else if (!ctx) {
        // The paused run no longer exists (cancelled/removed): do not strand
        // the fighter in a permanent pausedWorker state.
        st.pausedWorker = false; st.defending = false; st.defenseTargetId = null;
        this.runtime.record('tactic:worker_resume_lost', { botId: rec.id, reason: resumed.reason || 'not_running' });
      }
      return false;
    }
    // Opt-in squad advance/search route: with no threat, no callout, no
    // hold/retreat/paused state and no ordered navigation, attack-order
    // members walk their squad's authored waypoints with real navigation
    // (per-member searchIndex). Stops at the last point unless loop is true.
    if (this.patrols.has(st.squadId) && st.order === 'attack' && !st.pausedWorker && !st.targetId && !enemies.length && !st.heardCallout && !st.orderedNav) {
      const patrol = this.patrols.get(st.squadId), pts = patrol.points;
      const idx = Math.min(st.searchIndex || 0, pts.length - 1), goal = pts[idx];
      const pd = Math.hypot(goal.x - p.x, goal.z - p.z);
      if (pd > 0.4) {
        if (this._startMove(st, rec, goal)) { st.status = 'searching'; this.stats.searchMoves++; return true; }
      } else if (idx < pts.length - 1) { st.searchIndex = idx + 1; return true; }
      else if (patrol.loop) { st.searchIndex = 0; return true; }
    }
    // Opt-in squad formation: idle, threat-free followers walk a real
    // navigation path to their slot relative to the squad leader and wait
    // there. Hold/retreat/cover/combat states are never overridden.
    if (this.formations.has(st.squadId) && st.order === 'attack' && !st.pausedWorker && !st.targetId && !enemies.length && !st.heardCallout) {
      const members = [...this.fighters.values()].filter((o) => o.squadId === st.squadId);
      const leader = members.find((o) => o.role === 'leader');
      if (leader && leader.botId !== st.botId && this.runtime.get(leader.botId)) {
        const others = members.filter((o) => o.role !== 'leader').sort((a, b) => a.botId.localeCompare(b.botId));
        const index = Math.max(0, others.findIndex((o) => o.botId === st.botId));
        const slot = this._formationSlot(st, leader, index);
        if (slot) {
          const dist = Math.hypot(slot.x - p.x, slot.z - p.z);
          if (dist > 0.35) {
            if (!st.orderedNav || !st.goal || Math.hypot(st.goal.x - slot.x, st.goal.z - slot.z) > 0.2) {
              if (this._startMove(st, rec, slot)) { st.status = 'forming'; st.formationSlot = { x: slot.x, z: slot.z }; this.stats.formationMoves++; }
            }
            return true;
          } else if (st.status === 'forming') { st.status = 'idle'; st.formationSlot = null; }
        }
      }
    }
    return st.status !== 'idle' || st.pausedWorker || st.heardCallout;
  }
  _restoreAutoTool(rec, st) {
    const prev = st.previousTool;
    if (!prev || rec.player.tool !== st.weapon || !(countInventory(rec, prev) > 0)) return false;
    rec.player.tool = prev; rec.loadout.tool = prev; this.runtime._broadcastState(rec.player);
    this.runtime.record(st.autoDefense ? 'tactic:auto_tool_restored' : 'tactic:tool_restored', { botId: rec.id, tool: prev, from: st.weapon });
    st.previousTool = null;
    return true;
  }
}
// Shared cover query (Slice D reuses this for tool-only defenders too): real
// current NavWorld/terrain LOS + live path cost, never the old arena mesh in
// shared-mode rooms. A candidate is hidden from the threat's own eye line.
function findCoverCandidates(room, runtime, rec, threat, options = {}) {
  if (!rec || !threat) return [];
  const p = rec.player, radius = clampNum(options.radius, 1, 20, 9), found = [];
  if (runtime.activities && runtime.activities.enabled) {
    if (typeof room.getNavWorld !== 'function') return [];
    const world = room.getNavWorld();
    const overlay = typeof room.getTerrainObstacleOverlay === 'function' ? room.getTerrainObstacleOverlay() : null;
    for (const r of [1.5, 2.5, 3.5, 5]) for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6, x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r;
      if (Math.hypot(x - threat.x, z - threat.z) > radius) continue;
      let y = world.supportAtOrBelow(x, z, p.y + 1.2);
      if (y === null) y = runtime.terrainWalker.navigatorFor().heightAt(x, z);
      if (!Number.isFinite(Number(y))) continue;
      if (runtime.worldView.canSee(threat.id, { x, y: y + 1.1, z }, 80)) continue;
      const path = world.findPath({ x: p.x, y: p.y, z: p.z }, { x, z, y }, { overlay, botId: rec.id });
      if (!path.ok) continue;
      found.push({ x, y, z, distance: path.cost, hiddenFrom: threat.id });
    }
    found.sort((a, b) => a.distance - b.distance); return found;
  }
  if (!runtime.navigation) return [];
  const mesh = runtime.navigation.mesh;
  for (const r of [1.5, 2.5, 3.5, 5]) for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6, x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r;
    if (Math.hypot(x - threat.x, z - threat.z) > radius) continue;
    if (mesh.nearestPolygon({ x, z }, 0.2) === null) continue;
    if (runtime.worldView.canSee(threat.id, { x, y: mesh.heightAt(x, z) + 1.1, z }, 80)) continue;
    const path = mesh.findPath(p, { x, z }, { actorId: rec.id }); if (!path.ok) continue;
    found.push({ x, y: mesh.heightAt(x, z), z, distance: path.cost, hiddenFrom: threat.id });
  }
  found.sort((a, b) => a.distance - b.distance); return found;
}

module.exports = { TacticalRuntime, SquadBlackboard, findCoverCandidates };
