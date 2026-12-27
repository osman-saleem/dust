'use strict';
// Slice E follow-up: the post-base team armament goal.
//
// Once a team's base is complete (own chest + furnace, and its construction
// site is complete when the base came from a construction site), the group's
// next priority is to put a real gun and matching ammunition into every living
// member's hands. Nothing here mints items:
//   * stock already sitting in the team's own chest is withdrawn by each member
//     through an ordinary WorkerRunner script (withdraw -> withdraw -> equip);
//   * missing stock is produced by a dedicated BaseManager ledger
//     (`strategy-armament-<team>`) whose bills are ONLY the guns/ammo members
//     need - never C4 or gunpowder chunks - so a raid's breach package can
//     never starve the team's armament. It reuses the same knowledge sources,
//     recipe costs, furnace and worker supply contracts as the existing
//     strategy armory.
// If ingredients are unavailable the bills stay visibly blocked; after a short
// no-progress grace the goal is marked `stalled` so the group can still scout
// or prepare while the armament ledger keeps retrying. Any real progress
// (stock arriving, a bill becoming runnable, a member getting armed) revives
// the goal.
//
// Members armed by this goal stay registered with the ordinary
// TacticalRuntime (squadId = teamId, order attack), so any later encounter
// with a different non-neutral team is a real fight that interrupts and later
// resumes their ordinary WorkerRunner work. The roster sync only touches
// groups that have an armament record, leaving explicitly registered
// tactical/defence fixtures untouched.
const rules = require('../../shared/game-rules');
const { countInventory } = require('./actions');

const ARM_WEAPON = 'uzi';
const ARM_AMMO_ID = '9mm_bullets';
const ARM_AMMO = 4;             // one real 9mm craft batch (4 rounds) per member
const STALL_MS = 1500;          // no-progress grace before other goals may proceed
const MERGE_MS = 1500;          // knowledge-source refresh cadence for the ledger
const RETRY_FAILED_MS = 20000;  // stalled bills retry after fresh knowledge appears
const RANGED_ORDER = ['uzi', 'rifle', 'bow'];
const AMMO_OF = { uzi: '9mm_bullets', rifle: 'rifle_bullets', bow: 'arrow' };
const BILL_RECIPE = { uzi: 'uzi', '9mm_bullets': '9mm', rifle: 'rifle', rifle_bullets: 'rifle_ammo' };
// One production chunk per bill: ProductionPlanner batches are rounded up to a
// whole craft, so bills are sized chestStock + chunk to produce exactly one
// chunk beyond live stock. This keeps armament incremental: the first crafted
// uzi / 9mm batch can be withdrawn as soon as it lands in the chest.
const BILL_CHUNK = { uzi: 1, '9mm_bullets': 4, rifle: 1, rifle_bullets: 3 };
const MAX_BILLS_PER_ITEM = 24;

function finite(n) { return Number.isFinite(Number(n)); }
function round(n, p = 2) { const m = 10 ** p; return Math.round(Number(n) * m) / m; }

class ArmamentRuntime {
  constructor(strategy) {
    this.strategy = strategy;
    this.runtime = strategy.runtime;
    this.room = strategy.room;
    this.pending = new Map(); // botId -> active arm script (derived, never persisted)
    this.stats = { managers: 0, armRuns: 0, armed: 0, failed: 0, stalls: 0, revivals: 0, teamsArmed: 0, rosterRegisters: 0 };
  }
  reset() { this.pending.clear(); this.stats = { managers: 0, armRuns: 0, armed: 0, failed: 0, stalls: 0, revivals: 0, teamsArmed: 0, rosterRegisters: 0 }; }

  static get ARM_AMMO() { return ARM_AMMO; }
  static get ARM_WEAPON() { return ARM_WEAPON; }

  ensureGroup(group, now) {
    if (!group.armament) {
      group.armament = { complete: false, since: now, completedAt: null, lastProgressAt: now, lastArmed: -1, lastStockKey: null, lastSourcesKey: undefined,
        lastMergeAt: 0, lastFailedRetryAt: 0, stalled: false, stallReason: null, managerId: null, ready: false, lastGap: null, missing: [],
        total: 0, armed: 0, lastCheckAt: 0 };
    }
    return group.armament;
  }
  isPending(botId) { return this.pending.has(String(botId)); }
  _pendingTeam(teamId) { const out = []; for (const p of this.pending.values()) if (p.teamId === teamId) out.push(p); return out; }

  // A member is armed when it really carries a ranged weapon and matching
  // ammunition in its own inventory (same rule the tactical runtime fires by).
  rangedLoadout(rec) {
    if (!rec || !Array.isArray(rec.inventory)) return null;
    for (const weapon of RANGED_ORDER) {
      if (countInventory(rec, weapon) < 1) continue;
      const ammoId = AMMO_OF[weapon];
      const ammo = countInventory(rec, ammoId);
      if (ammo > 0) return { weapon, ammoId, ammo };
    }
    return null;
  }

  // Base completeness: own chest AND furnace, and the construction site that
  // installed them is complete. Bases registered for sandboxes/tests (or
  // found through knowledge/own deployables) have no construction site and
  // only need the real chest+furnace pair.
  baseStatus(group) {
    const b = group && group.base;
    if (!b || !b.chestUid || !b.furnaceUid) return { ok: false, reason: b && b.chestUid ? 'need_furnace' : 'need_base_chest' };
    const w = this.room.world;
    const chest = w.deployables.get(b.chestUid);
    if (!chest || (chest.type !== 'chest' && chest.type !== 'small_chest') || this.strategy._teamOfOwner(chest.owner) !== group.teamId) return { ok: false, reason: 'base_chest_missing' };
    const furnace = w.deployables.get(b.furnaceUid);
    if (!furnace || furnace.type !== 'furnace' || this.strategy._teamOfOwner(furnace.owner) !== group.teamId) return { ok: false, reason: 'base_furnace_missing' };
    const sites = this.runtime.constructions && typeof this.runtime.constructions.list === 'function' ? this.runtime.constructions.list() : [];
    const teamSites = sites.filter((site) => {
      if (!site || !site.ledger || !site.ledger.slots) return false;
      const ids = Array.isArray(site.crew) && site.crew.length ? site.crew : [site.owner];
      if (!ids.some((id) => { const r = this.runtime.get(id); return r && String(r.player.teamId || 'neutral') === group.teamId; })) return false;
      return Object.values(site.ledger.slots).some((slot) => slot && slot.uid === b.chestUid);
    });
    if (b.siteId) {
      const site = sites.find((s) => s && s.id === b.siteId);
      if (site) {
        if (site.status !== 'complete') return { ok: false, reason: 'site_in_progress', siteId: site.id, siteStatus: site.status };
      } else if (b.source === 'construction_site') return { ok: false, reason: 'site_missing' };
    } else {
      const own = teamSites.find((s) => s.status !== 'complete');
      if (own) return { ok: false, reason: 'site_in_progress', siteId: own.id, siteStatus: own.status };
    }
    return { ok: true };
  }

  _missionActive(teamId) {
    const missions = this.runtime.missions;
    if (!missions || typeof missions.list !== 'function') return false;
    return missions.list().some((m) => m && m.status === 'active' && m.teamId === teamId);
  }

  // What the chest must hold for the members not yet armed or already being
  // armed: one uzi per member with no ranged weapon, ARM_AMMO matching rounds
  // per member still short of reserve, plus the items pending scripts are
  // about to withdraw from the same chest.
  _computeNeeds(group) {
    const need = { uzi: 0, '9mm_bullets': 0, rifle: 0, rifle_bullets: 0 };
    for (const rec of this.strategy.members(group.teamId)) {
      if (this.rangedLoadout(rec)) continue;
      if (this.pending.has(rec.id)) continue;
      const carried = RANGED_ORDER.find((w) => countInventory(rec, w) > 0) || null;
      if (carried) {
        const ammoId = AMMO_OF[carried];
        need[ammoId] = (need[ammoId] || 0) + Math.max(0, ARM_AMMO - countInventory(rec, ammoId));
      } else {
        need.uzi += 1;
        need['9mm_bullets'] += ARM_AMMO;
      }
    }
    for (const p of this._pendingTeam(group.teamId)) for (const [itemId, n] of Object.entries(p.reserve || {})) need[itemId] = (need[itemId] || 0) + n;
    return need;
  }
  _reservedItem(teamId, itemId) {
    let n = 0;
    for (const p of this._pendingTeam(teamId)) n += (p.reserve && p.reserve[itemId]) || 0;
    return n;
  }
  _hasActiveJobs(manager) {
    if (!manager || !this.runtime.jobs || typeof this.runtime.jobs.list !== 'function') return false;
    return this.runtime.jobs.list().some((j) => j && j.planId === manager.id && ['pending', 'ready', 'claimed', 'running'].includes(j.status));
  }
  // Add ONE incremental production chunk for `itemId` when live chest stock is
  // below the target requirement. Bills are sized `chestStock + chunk` so the
  // BaseManager's ProductionPlanner (which rounds up to whole craft batches and
  // consumes existing stock first) produces exactly one chunk beyond what is
  // already in the chest. Only one open bill per item is kept; once it
  // deposits, the next tick's ensure sees the new stock and either stops (target
  // met) or queues the next single chunk. Completed bills are never revived:
  // members withdraw real stock; they do not trigger duplicate production.
  _ensureChunkBill(manager, recipeId, itemId, target, chunk, chestUid, furnaceUid) {
    if (!manager || !(target > 0) || !(chunk > 0)) return null;
    const bills = [...manager.bills.values()].filter((b) => b.itemId === itemId);
    if (bills.length >= MAX_BILLS_PER_ITEM) return null;
    if (bills.some((b) => b.status === 'failed')) return null; // revived by new knowledge / retry timer
    const chestHave = this.strategy._chestCount(chestUid, itemId);
    if (chestHave >= target) return null;
    const active = bills.find((b) => ['open', 'waiting', 'queued', 'blocked'].includes(b.status));
    if (active) {
      // Bind the chunk target to CURRENT live stock. A teammate may have
      // withdrawn stock while this bill was blocked (e.g. it was sized for
      // chestHave 4 but the chest dropped to 0 before the planner saw it, which
      // would ask for two batches and need double the ingredients). A
      // not-yet-planned / blocked bill can safely be resized; a queued/running
      // job keeps the plan it was created with.
      const wantCount = chestHave + chunk;
      if (active.status !== 'queued' && active.count !== wantCount) {
        active.count = wantCount;
        if (active.status === 'blocked') { active.gap = null; active.gapDetail = null; }
      }
      return null;
    }
    let n = 1, id = 'arm-' + recipeId + '-' + n;
    while (manager.bills.has(id)) { n++; id = 'arm-' + recipeId + '-' + n; }
    const raw = { id, recipeId, count: chestHave + chunk, containerUid: chestUid };
    if (furnaceUid) raw.furnaceUid = furnaceUid;
    try { return manager.addBill(raw); } catch (e) { return null; }
  }

  _ensureBills(group, arm, now) {
    const base = group.base;
    if (!base || !base.chestUid) { arm.ready = false; arm.lastGap = 'no_base_chest'; arm.missing = []; return; }
    const chestUid = base.chestUid, furnaceUid = base.furnaceUid || null;
    const managerId = 'strategy-armament-' + group.teamId;
    let manager = this.runtime.baseManagers.get(managerId) || null;
    if (manager && manager.plan && manager.plan.targets && manager.plan.targets[0] && manager.plan.targets[0].containerUid !== chestUid) {
      try { manager.cancel('base_changed'); } catch (e) { /* ignore */ }
      this.runtime.baseManagers.delete(managerId); manager = null; arm.lastProgressAt = now; arm.lastMergeAt = 0;
      this.strategy._note(group, 'armament_reset', { reason: 'base_changed' });
    }
    const need = this._computeNeeds(group);
    const reqItems = [];
    for (const [itemId, count] of Object.entries(need)) if (count > 0 && rules.ITEMS[itemId]) reqItems.push({ itemId, count });
    if (!manager) {
      if (!reqItems.length) { arm.ready = true; arm.lastGap = null; arm.missing = []; arm.managerId = null; return; }
      const items = {}; for (const r of reqItems) items[r.itemId] = r.count;
      const plan = { id: managerId, name: group.teamId + ' team armament', priority: 35, workers: this.strategy.members(group.teamId).map((r) => r.id),
        targets: [{ containerUid: chestUid, items }], bills: [], sources: this.strategy._knowledgeSources(group), furnaceUid: furnaceUid || undefined,
        returnStand: group.home ? { x: group.home.x, z: group.home.z } : undefined, batchHits: 4, speed: 2.8, ttlMs: 60000, maxAttempts: 3,
        // Once a team has a finished base, the TeamSteward posts all production
        // jobs (furnaces, gathering, crafting). The armament ledger stays live
        // for readiness/arming but does not post competing BaseManager jobs.
        passive: !!(this.runtime.steward && this.runtime.steward.teamEnabled(group.teamId)) };
      try { manager = this.room.createBaseManager(plan); } catch (e) { arm.ready = false; arm.lastGap = 'armament_create_failed'; arm.missing = reqItems; return; }
      arm.managerId = managerId; arm.lastMergeAt = 0; arm.lastSourcesKey = undefined; arm.lastStockKey = null; arm.lastProgressAt = now;
      this.stats.managers++;
      this.strategy._note(group, 'armament_created', { managerId, chestUid, furnaceUid, items });
    }
    // Keep the ledger's declarative target in step with the live requirement.
    const target = manager.plan && manager.plan.targets && manager.plan.targets[0];
    if (target && reqItems.length) { const items = {}; for (const r of reqItems) items[r.itemId] = r.count; target.items = items; }
    // Reuse the strategy armory's real knowledge sources (trees/resource nodes
    // observed by living members). Throttled so the armament loop stays cheap.
    if (!arm.lastMergeAt || now - arm.lastMergeAt >= MERGE_MS) {
      arm.lastMergeAt = now;
      try { this.strategy._mergeArmorySources(manager, group); } catch (e) { /* ignore */ }
    }
    const srcKey = ((manager.plan.sources || []).length) + '|' + ((manager.plan.treeSources || []).length);
    if (arm.lastSourcesKey !== undefined && arm.lastSourcesKey !== srcKey) {
      // New knowledge can unblock raw materials: give failed bills a fresh try.
      for (const b of manager.bills.values()) if (b.status === 'failed') { b.status = 'open'; b.gap = null; b.gapDetail = null; if (manager.failures) manager.failures.delete('bill|' + b.id); }
      arm.lastProgressAt = now;
    }
    arm.lastSourcesKey = srcKey;
    for (const r of reqItems) {
      this._ensureChunkBill(manager, BILL_RECIPE[r.itemId], r.itemId, r.count, BILL_CHUNK[r.itemId] || 1, chestUid, furnaceUid);
    }
    if (arm.stalled && now - (arm.lastFailedRetryAt || 0) >= RETRY_FAILED_MS) {
      arm.lastFailedRetryAt = now;
      let reopened = 0;
      for (const b of manager.bills.values()) if (b.status === 'failed') { b.status = 'open'; b.gap = null; b.gapDetail = null; if (manager.failures) manager.failures.delete('bill|' + b.id); reopened++; }
      if (reopened) arm.lastProgressAt = now;
    }
    let ready = false, missing = [];
    try { const rd = manager.readiness(reqItems); ready = !!(rd && rd.ready); missing = rd && Array.isArray(rd.missing) ? rd.missing.slice(0, 8) : []; } catch (e) { ready = false; missing = []; }
    if (!reqItems.length) ready = true;
    let gap = null;
    for (const b of manager.bills.values()) { if (b.status === 'blocked' && b.gap) { gap = b.gap; break; } }
    if (!gap) for (const b of manager.bills.values()) { if (b.status === 'failed' && b.gap) { gap = b.gap; break; } }
    if (!gap && ready) gap = 'members_busy';
    if (!gap) gap = 'waiting_for_stock';
    arm.ready = ready; arm.missing = missing; arm.lastGap = gap;
  }

  // Start real withdraw/equip scripts for every unarmed member the chest can
  // currently supply. Pending scripts reserve what they are about to take so
  // two members never plan to withdraw the same last round.
  _maybeArm(group, arm, now) {
    const base = group.base;
    if (!base || !base.chestUid) return;
    const chest = this.room.world.deployables.get(base.chestUid);
    if (!chest || (chest.type !== 'chest' && chest.type !== 'small_chest')) return;
    if (this._missionActive(group.teamId)) return; // the raid's mission owns its strike package while equipped/looted
    const teamId = group.teamId;
    for (const rec of this.strategy.members(teamId)) {
      if (this.pending.has(rec.id)) continue;
      if (this.rangedLoadout(rec)) continue;
      if (this.runtime.worker.isActive(rec.id) || this.runtime.actions.isBusy(rec.id)) continue;
      if (this.runtime.defense && this.runtime.defense.isEngaged(rec.id)) continue;
      const f = this.runtime.tactics && this.runtime.tactics.fighters.get(rec.id);
      if (f && (f.pausedWorker || ['engaged', 'reacting', 'retreating', 'reloading'].includes(f.status))) continue;
      const carriedW = RANGED_ORDER.find((w) => countInventory(rec, w) > 0) || null;
      let weapon = carriedW;
      if (!weapon) {
        for (const w of ['uzi', 'rifle']) {
          if (this.strategy._chestCount(base.chestUid, w) - this._reservedItem(teamId, w) >= 1) { weapon = w; break; }
        }
      }
      if (!weapon) continue;
      const ammoId = AMMO_OF[weapon];
      const carriedAmmo = countInventory(rec, ammoId);
      const needAmmo = Math.max(0, ARM_AMMO - carriedAmmo);
      const ammoAvail = this.strategy._chestCount(base.chestUid, ammoId) - this._reservedItem(teamId, ammoId);
      const takeAmmo = Math.max(0, Math.min(needAmmo, ammoAvail));
      if (carriedAmmo < 1 && takeAmmo < 1) continue; // no matching ammunition in reach yet
      const steps = [];
      const reserve = {};
      if (!carriedW) {
        steps.push({ type: 'withdraw', containerUid: base.chestUid, itemId: weapon, count: 1, label: 'Take ' + weapon + ' for team armament' });
        reserve[weapon] = 1;
      }
      if (takeAmmo > 0) {
        steps.push({ type: 'withdraw', containerUid: base.chestUid, itemId: ammoId, count: takeAmmo, label: 'Take ' + takeAmmo + ' ' + ammoId + ' for team armament' });
        reserve[ammoId] = (reserve[ammoId] || 0) + takeAmmo;
      }
      if (rec.player.tool !== weapon) steps.push({ type: 'equip', tool: weapon, label: 'Equip ' + weapon });
      if (!steps.length) continue;
      const res = this.room.botRunScript(rec.id, { name: 'Arm ' + rec.id + ' with ' + weapon, speed: 3.0, steps });
      if (!res || !res.ok) { this.runtime.record('armament:arm_start_failed', { botId: rec.id, teamId, reason: res && res.reason || 'run_failed' }); continue; }
      this.pending.set(rec.id, { botId: rec.id, teamId, runId: res.runId, weapon, ammoId, ammo: takeAmmo, carriedAmmo, at: now, reserve, baseChest: base.chestUid });
      this.stats.armRuns++;
      this.runtime.record('armament:arm_started', { botId: rec.id, teamId, runId: res.runId, weapon, ammoId, ammo: takeAmmo, carriedAmmo, steps: steps.map((s) => s.type), source: carriedW ? 'carried' : 'chest' });
    }
  }

  _processPending(group, now) {
    for (const [botId, p] of [...this.pending]) {
      if (p.teamId !== group.teamId) continue;
      const rec = this.runtime.get(botId);
      if (!rec || rec.player.alive === false || !(rec.player.health > 0)) {
        this.pending.delete(botId); this.stats.failed++;
        this.runtime.record('armament:arm_failed', { botId, teamId: p.teamId, runId: p.runId, reason: 'bot_lost' });
        continue;
      }
      const task = this.room.botTask(botId);
      if (!task || task.id !== p.runId) {
        this.pending.delete(botId); this.stats.failed++;
        this.runtime.record('armament:arm_failed', { botId, teamId: p.teamId, runId: p.runId, reason: 'run_lost' });
        continue;
      }
      if (task.status === 'running') continue;
      if (task.status === 'interrupted') {
        // A defence pre-emption or combat pause suspended the arm script.
        // Continue it once the bot is free again (TacticalRuntime restores its
        // own paused runs; an unregistered member's arm run is ours to resume).
        const f = this.runtime.tactics && this.runtime.tactics.fighters.get(botId);
        if (f && f.pausedWorker) continue;
        if (this.runtime.defense && this.runtime.defense.isEngaged(botId)) continue;
        const rr = this.runtime.worker.resume(botId);
        if (rr && rr.ok) this.runtime.record('armament:arm_resumed', { botId, teamId: p.teamId, runId: p.runId });
        continue;
      }
      this.pending.delete(botId);
      const load = task.status === 'done' ? this.rangedLoadout(rec) : null;
      if (load) {
        group.stats.armamentArms = (group.stats.armamentArms || 0) + 1;
        this.stats.armed++;
        const arm = group.armament; if (arm) arm.lastProgressAt = now;
        this.runtime.record('armament:armed', { botId, teamId: p.teamId, runId: p.runId, weapon: load.weapon, ammo: load.ammo, source: p.carriedAmmo > 0 ? 'carried+chest' : 'chest' });
        this.strategy._note(group, 'armament_armed', { botId, weapon: load.weapon, ammo: load.ammo });
      } else {
        this.stats.failed++;
        this.runtime.record('armament:arm_failed', { botId, teamId: p.teamId, runId: p.runId, reason: task.status === 'done' ? 'loadout_incomplete' : (task.reason || task.status) });
      }
    }
  }

  // Keep every armed member of an armament-tracked group registered with the
  // ordinary TacticalRuntime (team squad, attack order) so a peacetime
  // encounter with another team is a real fight. Missions own their squad's
  // orders while active; after a mission ends a surviving armed member's
  // post-mission `hold` is promoted back to `attack` for the next encounter.
  _syncRoster(group, now) {
    const arm = group.armament; if (!arm) return;
    if (!this.runtime.tactics) this.room.enableTactics({});
    const tactics = this.runtime.tactics; if (!tactics) return;
    tactics.nowValue = now;
    const teamId = String(group.teamId);
    const missionByBot = new Map();
    if (this.runtime.missions && typeof this.runtime.missions.list === 'function') {
      for (const m of this.runtime.missions.list()) if (m && m.status === 'active' && Array.isArray(m.squad)) for (const s of m.squad) if (s && s.botId) missionByBot.set(s.botId, m);
    }
    for (const rec of this.strategy.members(group.teamId)) {
      const load = this.rangedLoadout(rec); if (!load) continue;
      const st = tactics.fighters.get(rec.id);
      if (!st) {
        const hasLeader = [...tactics.fighters.values()].some((o) => o.squadId === teamId && o.role === 'leader');
        const reg = tactics.register(rec.id, { weapon: load.weapon, squadId: teamId, role: hasLeader ? 'follower' : 'leader' });
        if (reg && reg.ok) {
          tactics.setOrder(rec.id, 'attack', {});
          this.stats.rosterRegisters++;
          this.runtime.record('armament:fighter_registered', { botId: rec.id, teamId, weapon: load.weapon, source: 'team_roster' });
        }
        continue;
      }
      if (st.autoDefense) continue;
      if (missionByBot.has(rec.id)) continue;
      if (st.order === 'hold') {
        tactics.setOrder(rec.id, 'attack', {});
        this.runtime.record('armament:order_restored', { botId: rec.id, teamId, previous: 'hold' });
      } else if (st.order === 'retreat' && !st.targetId && !st.pausedWorker && now - (st.lastThreatAt || 0) > (tactics.defaults.forgetMs || 0)) {
        tactics.setOrder(rec.id, 'attack', {});
        this.runtime.record('armament:order_restored', { botId: rec.id, teamId, previous: 'retreat' });
      }
    }
  }

  _updateState(group, now) {
    const arm = group.armament; if (!arm) return;
    const members = this.strategy.members(group.teamId);
    const armed = members.filter((r) => this.rangedLoadout(r)).length;
    arm.total = members.length; arm.armed = armed;
    if (arm.lastArmed === undefined || arm.lastArmed === null) arm.lastArmed = -1;
    let progressed = false;
    if (armed !== arm.lastArmed) { arm.lastArmed = armed; progressed = true; }
    const chestUid = group.base && group.base.chestUid;
    const manager = arm.managerId ? this.runtime.baseManagers.get(arm.managerId) : null;
    const activeJobs = manager ? this._hasActiveJobs(manager) : false;
    const pendingHere = this._pendingTeam(group.teamId).length > 0;
    const stockKey = manager && chestUid ? [this.strategy._chestCount(chestUid, 'uzi'), this.strategy._chestCount(chestUid, '9mm_bullets'), this.strategy._chestCount(chestUid, 'rifle'), this.strategy._chestCount(chestUid, 'rifle_bullets'), (manager.plan.sources || []).length, (manager.plan.treeSources || []).length].join('|') : '';
    if (stockKey !== arm.lastStockKey) { arm.lastStockKey = stockKey; progressed = true; }
    const billBusy = !!manager && [...manager.bills.values()].some((b) => ['open', 'waiting', 'queued', 'claimed', 'running'].includes(b.status));
    if (activeJobs || pendingHere || billBusy) progressed = true;
    if (progressed) arm.lastProgressAt = now;
    if (armed >= arm.total && arm.total > 0 && !pendingHere) {
      if (!arm.complete) {
        arm.complete = true; arm.completedAt = now; arm.stalled = false; arm.stallReason = null; arm.lastProgressAt = now; arm.ready = true; arm.lastGap = null; arm.missing = [];
        this.stats.teamsArmed++;
        this.strategy._note(group, 'armament_complete', { armed, total: arm.total });
        if (manager) { try { manager.cancel('team_armed'); } catch (e) { /* ignore */ } this.runtime.baseManagers.delete(arm.managerId); }
        arm.managerId = null;
      }
      return;
    }
    if (arm.complete) {
      arm.complete = false; arm.completedAt = null; arm.lastProgressAt = now; arm.lastArmed = armed;
      this.strategy._note(group, 'armament_reopened', { armed, total: arm.total });
      group.nextDecisionAt = 0;
      return;
    }
    if (arm.stalled && progressed) {
      arm.stalled = false; arm.stallReason = null; this.stats.revivals++;
      this.strategy._note(group, 'armament_resumed', { armed, total: arm.total });
      group.nextDecisionAt = 0;
    }
    if (!arm.stalled && !progressed && arm.lastProgressAt && now - arm.lastProgressAt >= STALL_MS) {
      arm.stalled = true; arm.stallReason = arm.ready ? 'members_busy' : (arm.lastGap || 'no_progress');
      this.stats.stalls++;
      this.strategy._note(group, 'armament_stalled', { reason: arm.stallReason, armed, total: arm.total });
      group.nextDecisionAt = 0;
    }
  }

  tick(now) {
    for (const group of this.strategy.groups.values()) {
      const auto = !!(group.enabled || group.auto);
      if (!group.armament) {
        if (!auto) continue;
        if (!this.baseStatus(group).ok) continue;
        this.ensureGroup(group, now);
        this.strategy._note(group, 'armament_goal', { total: this.strategy.members(group.teamId).length });
      }
      const arm = group.armament;
      if (!auto) {
        // Operator stood the group down: stop the production ledger and cancel
        // in-flight arm scripts, but keep armed members as registered fighters.
        for (const p of this._pendingTeam(group.teamId)) {
          const t = this.room.botTask(p.botId);
          if (t && t.id === p.runId && (t.status === 'running' || t.status === 'interrupted')) this.room.botCancelTask(p.botId, 'strategy_disabled');
          this.pending.delete(p.botId);
        }
        const mid = arm.managerId ? this.runtime.baseManagers.get(arm.managerId) : null;
        if (mid) { try { mid.cancel('strategy_disabled'); } catch (e) { /* ignore */ } this.runtime.baseManagers.delete(arm.managerId); arm.managerId = null; }
        arm.ready = false; arm.lastGap = 'strategy_disabled';
        this._syncRoster(group, now);
        this._updateState(group, now);
        continue;
      }
      this._processPending(group, now);
      this._ensureBills(group, arm, now);
      this._maybeArm(group, arm, now);
      this._syncRoster(group, now);
      this._updateState(group, now);
    }
  }

  status(group, now = Date.now()) {
    const arm = group.armament;
    const members = this.strategy.members(group.teamId).map((rec) => {
      const load = this.rangedLoadout(rec);
      const pend = this.pending.get(rec.id);
      return { botId: rec.id, armed: !!load, weapon: load ? load.weapon : null, ammo: load ? load.ammo : 0, pending: !!pend, pendingRunId: pend ? pend.runId : null };
    });
    const armed = members.filter((m) => m.armed).length;
    const base = this.baseStatus(group);
    const manager = arm && arm.managerId ? this.runtime.baseManagers.get(arm.managerId) : null;
    const bills = manager ? [...manager.bills.values()].map((b) => ({ id: b.id, itemId: b.itemId, count: b.count, status: b.status, gap: b.gap || null })) : [];
    const pending = members.filter((m) => m.pending).map((m) => m.botId);
    return {
      tracked: !!arm, complete: members.length > 0 && armed === members.length && pending.length === 0,
      armed, total: members.length, members, pending,
      baseComplete: base.ok, baseReason: base.ok ? null : base.reason,
      managerId: manager ? manager.id : null, bills,
      ready: arm ? !!arm.ready : false, stalled: !!(arm && arm.stalled), stallReason: arm ? (arm.stallReason || null) : null,
      missing: arm && Array.isArray(arm.missing) ? arm.missing.map((m) => ({ itemId: m.itemId, want: m.want, have: m.have, missing: m.missing })) : [],
      plan: { weapon: ARM_WEAPON, ammoId: ARM_AMMO_ID, ammo: ARM_AMMO },
      at: round(now / 1000, 0),
    };
  }
}

module.exports = { ArmamentRuntime, ARMAMENT_AMMO: ARM_AMMO, ARMAMENT_WEAPON: ARM_WEAPON, ARMAMENT_AMMO_ID: ARM_AMMO_ID, ARMAMENT_STALL_MS: STALL_MS };
