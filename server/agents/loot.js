'use strict';
// Slice E follow-up: post-combat looting of enemy bots.
//
// A lethal gun hit already drops every inventory stack of the victim as real
// world drops (Room.dropBotLoot) and records `combat:bot_killed`. This module
// tails those runtime events, picks the killer (or a nearby living teammate
// when the killer is gone), and sends that bot back to the real drop positions
// through the ordinary WorkerRunner `pickup` step / authoritative `pickup`
// action. Nothing is teleported and nothing is minted:
//   * drops are only ever removed by the real pickup action (the item arrives
//     in the looter's inventory);
//   * items that do not fit are skipped before the walk and reported as
//     `loot:partial` with the leftover drop uids still on the ground;
//   * when the looter had an interrupted WorkerRunner task (the ordinary
//     combat pause), `worker.startPriority` parks it, the loot run executes,
//     and the same original run is resumed from the same step afterwards;
//   * if the looter had a running low-priority "return home" fallback it is
//     cancelled (it is not a real task); a running real task is interrupted
//     first and then parked/resumed the same way.
// Kills from other combat paths (arrow / tool / human) are attributed through
// the generic `remove` event and the last known team/hit snapshot.
const rules = require('../../shared/game-rules');
const { countInventory, inventoryCapacity, addInventory } = require('./actions');

const LOOT_RADIUS = 24;         // non-killer teammates only walk to drops within this range
const KILL_GIVEUP_MS = 8000;    // no eligible looter nearby: leave the drops and finish
const MAX_ATTEMPTS = 3;         // transient (non-capacity) loot-run failures retry at most this often
const MAX_PLANNED = 14;         // a single loot run handles at most this many real drops

function round(n, p = 2) { const m = 10 ** p; return Math.round(Number(n) * m) / m; }

class LootRuntime {
  constructor(strategy) {
    this.strategy = strategy;
    this.runtime = strategy.runtime;
    this.room = strategy.room;
    this.clock = () => Date.now();
    this.kills = new Map();        // killId -> kill record
    this.byVictim = new Map();     // victimId -> kill record (one loot record per dead bot)
    this.active = new Map();       // botId -> active loot run
    this.finishedRuns = new Map(); // priority/normal runId -> {status, reason, restoredRunId}
    this.live = new Map();         // botId -> last known {teamId, hitBy, hitAt}
    this.seen = new WeakSet();
    this.killSeq = 0;
    this.teamStats = new Map();
    this.stats = { kills: 0, assignments: 0, pickups: 0, items: 0, partial: 0, failed: 0, unclaimed: 0, resumes: 0, resumedByLoot: 0 };
  }
  reset() {
    this.kills.clear(); this.byVictim.clear(); this.active.clear(); this.finishedRuns.clear(); this.live.clear(); this.seen = new WeakSet();
    this.killSeq = 0; this.teamStats.clear();
    this.stats = { kills: 0, assignments: 0, pickups: 0, items: 0, partial: 0, failed: 0, unclaimed: 0, resumes: 0, resumedByLoot: 0 };
  }
  _teamStat(teamId) {
    const key = String(teamId || 'unknown');
    let s = this.teamStats.get(key);
    if (!s) { s = { kills: 0, assignments: 0, pickups: 0, items: 0, partial: 0, failed: 0, unclaimed: 0 }; this.teamStats.set(key, s); }
    return s;
  }
  _dropView(uids) {
    const out = [];
    for (const uid of uids || []) {
      const d = this.room.world.drops.get(uid); if (!d) continue;
      const pos = Array.isArray(d.pos) ? d.pos : [0, 0, 0];
      out.push({ uid, itemId: d.id, count: d.count, x: round(pos[0]), y: round(pos[1]), z: round(pos[2]) });
    }
    return out;
  }
  _deathDrops(victimId) {
    const out = [];
    for (const d of this.room.world.drops.values()) if (d && d.owner === victimId && String(d.uid).startsWith(victimId + ':death-')) out.push(d.uid);
    return out;
  }
  _snapshotLive() {
    for (const rec of this.runtime.bots.values()) {
      const p = rec.player;
      if (!p || p.alive === false || !(p.health > 0)) continue;
      this.live.set(rec.id, { teamId: p.teamId && p.teamId !== 'neutral' ? String(p.teamId) : null, hitBy: p.lastHitBy || null, hitAt: Number(p.lastHitAt) || 0 });
    }
    if (this.live.size > 512) { const keep = new Set(this.live.keys()); let n = 0; for (const id of keep) { if (n++ < 256) this.live.delete(id); } }
  }

  // ---- kill registration ----------------------------------------------------
  _registerKill({ victimId, victimTeam, attackerId, teamId, weapon, dropUids, now, source }) {
    if (!victimId || this.byVictim.has(victimId)) return null;
    if (attackerId && attackerId === victimId) attackerId = null;
    // A team does not loot its own dead member's drops.
    if (attackerId && victimTeam && teamId && teamId === victimTeam) {
      const skip = { id: 'kill-' + (this.killSeq++), victimId, victimTeam, attackerId, teamId, at: now, dropUids: [], status: 'done', skippedFriendly: true, looterId: null, attempts: 0, picked: [] };
      this.byVictim.set(victimId, skip); this.kills.set(skip.id, skip);
      this.runtime.record('loot:none', { killId: skip.id, victimId, reason: 'friendly_kill' });
      return skip;
    }
    const drops = (Array.isArray(dropUids) && dropUids.length ? dropUids : this._deathDrops(victimId)).filter((uid) => this.room.world.drops.has(uid));
    const kill = { id: 'kill-' + (this.killSeq++), victimId, victimTeam: victimTeam || null, attackerId: attackerId || null, teamId: teamId || null,
      at: now, dropUids: drops.slice(), status: 'pending', looterId: null, attempts: 0, picked: [], source: source || 'combat' };
    this.byVictim.set(victimId, kill); this.kills.set(kill.id, kill);
    this.stats.kills++;
    if (!drops.length) {
      kill.status = 'done';
      this.runtime.record('loot:none', { killId: kill.id, victimId, reason: 'no_drops' });
      return kill;
    }
    if (kill.teamId) {
      const ts = this._teamStat(kill.teamId); ts.kills++;
      const group = this.strategy.groups.get(kill.teamId);
      if (group) {
        group.stats.kills = (group.stats.kills || 0) + 1;
        this.strategy._note(group, 'combat_kill', { killId: kill.id, killerId: kill.attackerId, victimId, victimTeam: kill.victimTeam, weapon: weapon || null, drops: drops.length });
      }
    }
    this.runtime.record('loot:kill', { killId: kill.id, victimId, victimTeam: kill.victimTeam, killerId: kill.attackerId, teamId: kill.teamId, weapon: weapon || null, drops: this._dropView(drops) });
    return kill;
  }
  _fallbackKill(ev, now) {
    const victimId = String(ev.botId || '');
    if (!victimId || this.byVictim.has(victimId)) return;
    const info = this.live.get(victimId) || {};
    // Only armed tactical fights are looted through this fallback (arrow or
    // tool kills by an already registered armed fighter). Tool-only defence
    // kills belong to DefenseRuntime, which owns pausing/resuming its own
    // worker runs and must not lose its task to a loot run.
    const attackerId = info.hitBy && info.hitBy !== victimId && now - (info.hitAt || 0) <= 4000 ? String(info.hitBy) : null;
    if (!attackerId) return;
    const attackerRec = this.runtime.get(attackerId);
    const fighter = attackerRec && this.runtime.tactics ? this.runtime.tactics.fighters.get(attackerId) : null;
    if (!attackerRec || !fighter) return;
    if (typeof countInventory === 'function' && !(countInventory(attackerRec, fighter.weapon) > 0)) return;
    const teamId = (this.live.get(attackerId) || {}).teamId || (attackerRec.player.teamId && attackerRec.player.teamId !== 'neutral' ? String(attackerRec.player.teamId) : null);
    this._registerKill({ victimId, victimTeam: info.teamId || null, attackerId, teamId, weapon: null, dropUids: this._deathDrops(victimId), now, source: 'remove_event' });
  }

  _collectEvents(now) {
    const events = this.runtime.events || [];
    const fresh = [];
    for (const ev of events) {
      if (!ev || typeof ev !== 'object' || this.seen.has(ev)) continue;
      this.seen.add(ev); fresh.push(ev);
    }
    if (!fresh.length) return;
    // Worker run completions for runs this module owns (priority runs restore
    // the parked original and point lastByBot back at it, so the run's final
    // status has to come from the event rather than room.botTask()).
    for (const ev of fresh) {
      if (ev.type === 'worker:priority_finished' && ev.runId) this.finishedRuns.set(String(ev.runId), { status: ev.status || 'done', reason: ev.reason || null, restoredRunId: ev.restoredRunId || null });
      else if ((ev.type === 'worker:completed' || ev.type === 'worker:failed' || ev.type === 'worker:cancelled') && ev.runId) {
        const status = ev.type === 'worker:completed' ? 'done' : (ev.type === 'worker:failed' ? 'failed' : 'cancelled');
        if (!this.finishedRuns.has(String(ev.runId))) this.finishedRuns.set(String(ev.runId), { status, reason: ev.reason || null, restoredRunId: null });
      }
    }
    // Lethal gun hits first: they carry the authoritative attacker/team/drops.
    for (const ev of fresh) {
      if (ev.type !== 'combat:bot_killed') continue;
      this._registerKill({ victimId: String(ev.victim || ''), victimTeam: ev.victimTeam || null, attackerId: ev.attacker ? String(ev.attacker) : null,
        teamId: ev.attackerTeam || null, weapon: ev.weapon || null, dropUids: ev.dropUids, now, source: 'gun_kill' });
    }
    // Other combat removals (arrows, tools, human shots) are looted too when
    // they dropped real items; victim team/attacker come from the live snapshot.
    for (const ev of fresh) {
      if (ev.type !== 'remove' || ev.cause !== 'combat' || !(ev.dropped > 0)) continue;
      this._fallbackKill(ev, now);
    }
  }

  // ---- looter selection -----------------------------------------------------
  _pickLooter(kill, dropUids, now) {
    const world = this.room.world, first = world.drops.get(dropUids[0]);
    if (!first || !Array.isArray(first.pos)) return null;
    const pos = first.pos;
    const missionByBot = new Map();
    if (this.runtime.missions && typeof this.runtime.missions.list === 'function') {
      for (const m of this.runtime.missions.list()) {
        if (!m || m.status !== 'active' || !Array.isArray(m.squad)) continue;
        for (const s of m.squad) if (s && s.botId) missionByBot.set(s.botId, m);
      }
    }
    const worker = this.runtime.worker;
    const cands = [];
    for (const rec of this.runtime.bots.values()) {
      const p = rec.player;
      if (!p || p.alive === false || !(p.health > 0)) continue;
      const t = p.teamId && p.teamId !== 'neutral' ? String(p.teamId) : null;
      if (!t) continue;
      if (kill.teamId && t !== kill.teamId) continue;
      if (!kill.teamId && kill.victimTeam && t === kill.victimTeam) continue;
      if (this.active.has(rec.id)) continue;
      if (worker.parked && worker.parked.has(rec.id)) continue;
      const ctx = worker.active.get(rec.id);
      if (ctx && ctx.run && ctx.run.priority) continue;
      if (ctx && ctx.run && !(ctx.run.status === 'running' || ctx.run.status === 'interrupted')) continue;
      const m = missionByBot.get(rec.id);
      if (m && m.phase !== 'assault') continue; // mission batches own their members outside the fight
      const st = this.runtime.tactics && this.runtime.tactics.fighters.get(rec.id);
      if (st && (st.order === 'retreat' || st.order === 'breach')) continue;
      const d = Math.hypot(p.x - pos[0], p.z - pos[2]);
      const isKiller = kill.attackerId === rec.id;
      if (!isKiller && d > LOOT_RADIUS) continue;
      let score = d;
      if (isKiller) score -= 1000;
      if (st) score -= 10;
      cands.push({ rec, score, d, isKiller });
    }
    if (!cands.length) return null;
    cands.sort((a, b) => a.score - b.score || String(a.rec.id).localeCompare(String(b.rec.id)));
    return cands[0];
  }

  _startLootRun(kill, looterRec, planned, skipped, existingUids, now) {
    const botId = looterRec.id, worker = this.runtime.worker;
    let ctx = worker.active.get(botId);
    let priorRunId = null, mode = 'fresh';
    if (ctx) {
      if (ctx.run.priority) return null;
      if (ctx.run.lowPriority && ctx.run.status === 'running') {
        // The home-walk fallback is not a real task: drop it and run the loot
        // as a normal run; the idle-recovery module re-homes the bot later.
        const cr = worker.cancel(botId, 'loot_priority');
        if (!cr || !cr.ok) return null;
        ctx = worker.active.get(botId);
        if (ctx) return null;
        mode = 'fresh'; priorRunId = null;
      } else {
        priorRunId = ctx.run.id;
        if (ctx.run.status === 'running') {
          const ir = worker.interrupt(botId, 'combat_loot');
          if (!ir || !ir.ok) return null;
        } else if (ctx.run.status !== 'interrupted') return null;
        mode = 'priority';
      }
    }
    const steps = planned.map((d) => ({ type: 'pickup', uid: d.uid, label: 'Loot ' + d.itemId }));
    const opts = { name: 'Loot ' + kill.victimId, speed: 3.2 };
    let res;
    if (mode === 'priority') {
      res = worker.startPriority(botId, steps, opts);
      if ((!res || !res.ok) && priorRunId) {
        // Never strand a run we just interrupted: hand it back to its controller.
        this.runtime.record('loot:assign_failed', { killId: kill.id, botId, reason: res && res.reason || 'priority_start_failed', mode });
        const active = worker.active.get(botId);
        if (active && active.run && active.run.id === priorRunId && active.run.status === 'interrupted') {
          const st = this.runtime.tactics && this.runtime.tactics.fighters.get(botId);
          if (!(st && st.pausedWorker)) worker.resume(botId);
        }
        return null;
      }
    } else res = worker.start(botId, steps, opts);
    if (!res || !res.ok) {
      this.runtime.record('loot:assign_failed', { killId: kill.id, botId, reason: res && res.reason || 'start_failed', mode });
      // If we interrupted a running task above and could not start, resume it.
      if (mode === 'priority' && priorRunId) {
        const active = worker.active.get(botId);
        if (active && active.run && active.run.id === priorRunId && active.run.status === 'interrupted') {
          const st = this.runtime.tactics && this.runtime.tactics.fighters.get(botId);
          if (!(st && st.pausedWorker)) worker.resume(botId);
        }
      }
      return null;
    }
    const before = {};
    for (const d of planned) before[d.itemId] = (before[d.itemId] === undefined ? countInventory(looterRec, d.itemId) : before[d.itemId]);
    for (const s of skipped) if (before[s.itemId] === undefined) before[s.itemId] = countInventory(looterRec, s.itemId);
    const rec = { killId: kill.id, victimId: kill.victimId, botId, runId: res.runId, planned: planned.map((d) => ({ ...d })), skipped: skipped.map((s) => ({ ...s })), priorRunId, mode, startedAt: now, teamId: kill.teamId, before };
    this.active.set(botId, rec);
    kill.status = 'looting'; kill.looterId = botId;
    if (!kill.teamId) { kill.teamId = String(looterRec.player.teamId); this._teamStat(kill.teamId).kills++; }
    this.stats.assignments++; this._teamStat(kill.teamId).assignments++;
    this.runtime.record('loot:assigned', { killId: kill.id, victimId: kill.victimId, botId, teamId: kill.teamId, mode, priorRunId, runId: res.runId, planned: rec.planned, skipped: rec.skipped });
    return rec;
  }

  _assignPending(now) {
    const world = this.room.world;
    for (const kill of this.kills.values()) {
      if (kill.status !== 'pending') continue;
      const existing = kill.dropUids.filter((uid) => world.drops.has(uid));
      if (!existing.length) {
        kill.status = 'done'; kill.doneAt = now; kill.unclaimed = true;
        this.stats.unclaimed++;
        this.runtime.record('loot:none', { killId: kill.id, victimId: kill.victimId, reason: 'drops_gone', leftover: [] });
        continue;
      }
      if (kill.attempts >= MAX_ATTEMPTS) {
        kill.status = 'failed'; kill.doneAt = now;
        this.stats.failed++; this._teamStat(kill.teamId).failed++;
        this.runtime.record('loot:failed', { killId: kill.id, victimId: kill.victimId, botId: kill.looterId || null, teamId: kill.teamId, reason: 'attempts_exhausted', leftover: this._dropView(existing) });
        continue;
      }
      const pick = this._pickLooter(kill, existing, now);
      if (!pick) {
        if (now - kill.at >= KILL_GIVEUP_MS) {
          kill.status = 'done'; kill.doneAt = now; kill.unclaimed = true;
          this.stats.unclaimed++; this._teamStat(kill.teamId).unclaimed++;
          this.runtime.record('loot:none', { killId: kill.id, victimId: kill.victimId, reason: 'no_looter', leftover: this._dropView(existing) });
        }
        continue;
      }
      const looterRec = pick.rec, lp = looterRec.player;
      // Sort real drops nearest-first and simulate the physical inventory so
      // only stacks that actually fit are planned; leftovers stay on the ground.
      const drops = existing.map((uid) => ({ uid, drop: world.drops.get(uid) })).filter((x) => x.drop).sort((a, b) => {
        const da = Math.hypot(a.drop.pos[0] - lp.x, a.drop.pos[2] - lp.z), db = Math.hypot(b.drop.pos[0] - lp.x, b.drop.pos[2] - lp.z);
        return da - db || String(a.uid).localeCompare(String(b.uid));
      });
      const sim = { inventory: looterRec.inventory.map((s) => (s ? { ...s } : null)) };
      const planned = [], skipped = [];
      for (const { uid, drop } of drops) {
        if (planned.length >= MAX_PLANNED) { skipped.push({ uid, itemId: drop.id, count: drop.count, reason: 'too_many_drops' }); continue; }
        if (!rules.ITEMS[drop.id]) { skipped.push({ uid, itemId: drop.id, count: drop.count, reason: 'unknown_item' }); continue; }
        if (inventoryCapacity(sim, drop.id) < drop.count) { skipped.push({ uid, itemId: drop.id, count: drop.count, reason: 'inventory_full' }); continue; }
        addInventory(sim, drop.id, drop.count);
        planned.push({ uid, itemId: drop.id, count: drop.count });
      }
      for (const s of skipped) this.runtime.record('loot:skipped', { killId: kill.id, dropUid: s.uid, itemId: s.itemId, count: s.count, reason: s.reason });
      if (!planned.length) {
        kill.status = 'partial'; kill.doneAt = now; kill.skipped = skipped; kill.attempts++;
        this.stats.partial++; this._teamStat(kill.teamId).partial++;
        const leftover = this._dropView(existing);
        this.runtime.record('loot:picked', { killId: kill.id, victimId: kill.victimId, botId: looterRec.id, teamId: kill.teamId, items: [], count: 0 });
        this.runtime.record('loot:partial', { killId: kill.id, victimId: kill.victimId, botId: looterRec.id, teamId: kill.teamId, picked: [], leftover, reason: 'inventory_full' });
        this.runtime.record('loot:complete', { killId: kill.id, victimId: kill.victimId, botId: looterRec.id, teamId: kill.teamId, picked: [], leftover, reason: 'inventory_full' });
        continue;
      }
      const started = this._startLootRun(kill, looterRec, planned, skipped, existing, now);
      if (!started) { kill.attempts++; continue; }
    }
  }

  _finalize(a, status, reason, now) {
    const botId = a.botId, kill = this.kills.get(a.killId), world = this.room.world, worker = this.runtime.worker;
    this.active.delete(botId);
    if (!kill) return;
    const rec = this.runtime.get(botId);
    const all = new Map();
    for (const d of a.planned) all.set(d.uid, d);
    for (const s of a.skipped) if (!all.has(s.uid)) all.set(s.uid, s);
    const picked = [], leftover = [];
    for (const d of all.values()) {
      if (world.drops.has(d.uid)) leftover.push({ uid: d.uid, itemId: d.itemId, count: d.count });
      else picked.push({ uid: d.uid, itemId: d.itemId, count: d.count });
    }
    const failed = status !== 'done';
    const gained = {};
    if (rec) for (const itemId of Object.keys(a.before || {})) {
      const delta = countInventory(rec, itemId) - a.before[itemId];
      if (delta > 0) gained[itemId] = delta;
    }
    const count = picked.reduce((n, p) => n + (Number(p.count) || 0), 0);
    if (picked.length) {
      const g = a.teamId ? this.strategy.groups.get(a.teamId) : null;
      if (g) { g.stats.lootPickups = (g.stats.lootPickups || 0) + picked.length; g.stats.lootItems = (g.stats.lootItems || 0) + count; }
      const ts = this._teamStat(a.teamId || kill.teamId);
      ts.pickups += picked.length; ts.items += count;
      this.stats.pickups += picked.length; this.stats.items += count;
      this.runtime.record('loot:picked', { killId: kill.id, victimId: kill.victimId, botId, teamId: a.teamId || kill.teamId, items: picked, count, gained, runStatus: status });
    }
    // Resume the interrupted original task: when the fighter's combat pause is
    // still recorded, TacticalRuntime retries worker.resume() on its next tick;
    // otherwise (we interrupted a non-combat task ourselves) resume it here.
    const resume = { priorRunId: a.priorRunId || null, restored: false, resumedBy: null, resumed: false };
    if (a.priorRunId && rec) {
      const ctx = worker.active.get(botId);
      if (ctx && ctx.run && ctx.run.id === a.priorRunId) {
        resume.restored = true;
        const st = this.runtime.tactics && this.runtime.tactics.fighters.get(botId);
        if (st && st.pausedWorker) { resume.resumedBy = 'tactics'; resume.resumed = true; }
        else {
          const rr = worker.resume(botId);
          resume.resumedBy = 'loot'; resume.resumed = !!(rr && rr.ok); resume.reason = rr && !rr.ok ? (rr.reason || 'resume_failed') : null;
          if (rr && rr.ok) { this.stats.resumedByLoot++; }
        }
      }
    }
    if (resume.resumedBy) this.stats.resumes++;
    this.runtime.record('loot:resume', { killId: kill.id, botId, runId: a.runId, ...resume });
    kill.picked = (kill.picked || []).concat(picked);
    kill.attempts++;
    const capacityBlocked = a.skipped.some((s) => s.reason === 'inventory_full') || reason === 'inventory_full';
    if (leftover.length) {
      this.stats.partial++; this._teamStat(a.teamId || kill.teamId).partial++;
      this.runtime.record('loot:partial', { killId: kill.id, victimId: kill.victimId, botId, teamId: a.teamId || kill.teamId, picked, leftover: this._dropView(leftover.map((l) => l.uid)), reason: capacityBlocked ? 'inventory_full' : (reason || 'leftover'), runStatus: status });
      if (failed && !capacityBlocked && kill.attempts < MAX_ATTEMPTS) { kill.status = 'pending'; kill.looterId = null; kill.retryAt = now + 300; }
      else { kill.status = 'partial'; kill.doneAt = now; }
    } else {
      kill.status = 'done'; kill.doneAt = now; kill.looterId = botId;
    }
    this.runtime.record('loot:complete', { killId: kill.id, victimId: kill.victimId, botId, teamId: a.teamId || kill.teamId, picked, leftover: this._dropView(leftover.map((l) => l.uid)), runStatus: status, reason: reason || null });
    if (failed && kill.status !== 'pending') {
      this.stats.failed++; this._teamStat(a.teamId || kill.teamId).failed++;
      this.runtime.record('loot:failed', { killId: kill.id, victimId: kill.victimId, botId, teamId: a.teamId || kill.teamId, reason: reason || status, picked: picked.length, leftover: leftover.length });
    }
  }

  _tickActive(now) {
    for (const [botId, a] of [...this.active]) {
      const rec = this.runtime.get(botId), kill = this.kills.get(a.killId);
      if (!kill) { this.active.delete(botId); this.finishedRuns.delete(a.runId); continue; }
      if (!rec || rec.player.alive === false || !(rec.player.health > 0)) {
        this.active.delete(botId); this.finishedRuns.delete(a.runId);
        kill.attempts++;
        if (kill.status === 'looting') { kill.status = 'pending'; kill.looterId = null; }
        this.runtime.record('loot:looter_lost', { killId: kill.id, botId, runId: a.runId });
        continue;
      }
      const fin = this.finishedRuns.get(a.runId);
      if (fin) {
        this.finishedRuns.delete(a.runId);
        this._finalize(a, fin.status, fin.reason, now);
        continue;
      }
      const task = this.room.botTask(botId);
      if (task && task.id === a.runId) {
        if (task.status === 'running' || task.status === 'interrupted') continue;
        this._finalize(a, task.status, task.reason || null, now);
        continue;
      }
      const ctx = this.runtime.worker.active.get(botId) || (this.runtime.worker.parked && this.runtime.worker.parked.get(botId));
      if (ctx && ctx.run && ctx.run.id === a.runId) continue; // still executing (e.g. restored/parked)
      // Run vanished without a completion event (worker reset/removed).
      this.active.delete(botId);
      kill.attempts++;
      if (kill.status === 'looting') { kill.status = 'pending'; kill.looterId = null; }
      this.runtime.record('loot:run_lost', { killId: kill.id, botId, runId: a.runId, mode: a.mode });
    }
    // Drop completion records for runs we never owned (e.g. armament scripts).
    if (this.finishedRuns.size > 64) { let n = 0; for (const key of this.finishedRuns.keys()) { if (n++ >= 32) break; this.finishedRuns.delete(key); } }
  }

  tick(now = Number(this.clock())) {
    this._collectEvents(now);
    this._tickActive(now);
    this._assignPending(now);
    this._snapshotLive();
  }

  snapshotTeam(teamId, now = Number(this.clock())) {
    const kills = [...this.kills.values()].filter((k) => k.teamId === teamId || (k.victimTeam && k.victimTeam === teamId && k.teamId === teamId)).slice(-12).map((k) => ({ id: k.id, victimId: k.victimId, victimTeam: k.victimTeam, killerId: k.attackerId, teamId: k.teamId, status: k.status, looterId: k.looterId, at: k.at, picked: k.picked.length, attempts: k.attempts, source: k.source }));
    const active = [...this.active.values()].filter((a) => a.teamId === teamId).map((a) => ({ botId: a.botId, killId: a.killId, runId: a.runId, mode: a.mode, priorRunId: a.priorRunId, planned: a.planned.slice() }));
    return { stats: { ...this._teamStat(teamId) }, kills, active, at: now };
  }
  snapshot(now = Number(this.clock())) {
    return { at: now, stats: { ...this.stats }, active: [...this.active.values()].map((a) => ({ botId: a.botId, killId: a.killId, runId: a.runId, mode: a.mode, priorRunId: a.priorRunId, teamId: a.teamId })), kills: [...this.kills.values()].slice(-16).map((k) => ({ id: k.id, victimId: k.victimId, victimTeam: k.victimTeam, killerId: k.attackerId, teamId: k.teamId, status: k.status, looterId: k.looterId, at: k.at, source: k.source })) };
  }
}

module.exports = { LootRuntime, LOOT_RADIUS, KILL_GIVEUP_MS };
