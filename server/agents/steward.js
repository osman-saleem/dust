'use strict';
// TeamStewardRuntime: the always-on, needs-driven job board for a team that
// owns a finished base. Construction crews and the armament ledger are
// order-driven; once the tower is finished nobody was posting the everyday
// work. The steward watches the real world every tick and turns deficits into
// short, claimable jobs that ANY idle/free team member can take:
//
//   food      feed a hungry member: pick ripe berries + eat until restored
//   deliver   bring carried ore / wood / intermediates home to the base chest
//   furnace   collect finished outputs, light an idle furnace with ore + fuel,
//             relight a stopped furnace with ore still in it
//   gather    real metal/sulfur nodes and trees when raw stock is short
//   craft     gunpowder -> 9mm bullets -> uzi once the chest has ingredients
//
// Jobs are ordinary WorkerRunner scripts over the real world/actions; the
// steward never teleports items, fills furnaces directly or changes stock.
// It only decides "what needs doing next", hands out short jobs (workers stay
// free to eat / gather while furnaces burn), and retries after failures.
// It never touches human players; only non-neutral team bots with a completed
// construction site and an owned chest are managed.

const rules = require('../../shared/game-rules');
const config = require('../config');
const furnace = require('../furnace');
const { countInventory } = require('./actions');

const FOOD_ENTER = 60;
const FOOD_EXIT = 80;
const BERRY_RESTORE = Math.max(1, Number(rules.BERRY_HUNGER_RESTORE) || 5);
const ARM_UZI_TARGET = 4;
const ARM_AMMO_TARGET = 16;
const WOOD_TARGET = 240;
const METAL_ORE_TARGET = 300;
const SULFUR_ORE_TARGET = 80;
const PICK_TYPES = new Set(['metal_ore', 'sulfur_ore', 'high_quality_metal_ore']);
const DEPOSITABLE = ['wood', 'metal_ore', 'high_quality_metal_ore', 'sulfur_ore', 'metal', 'high_quality_metal', 'sulfur', 'charcoal', 'gunpowder', 'stone'];
const ORE_LOAD = {
  metal_ore: { max: 60, burnPerItem: 3, tool: 'stone_pickaxe' },
  sulfur_ore: { max: 24, burnPerItem: 1.5, tool: 'stone_pickaxe' },
  high_quality_metal_ore: { max: 20, burnPerItem: 9, tool: 'stone_pickaxe' },
};
const MAX_STEP_JOBLIST = 20;
const JOB_TIMEOUT_MS = 240000;

function chestStock(rec) {
  const out = {};
  const items = rec && rec.state && Array.isArray(rec.state.items) ? rec.state.items : [];
  for (const s of items) if (s && s.id && s.count > 0) out[s.id] = (out[s.id] || 0) + s.count;
  return out;
}
function invCount(rec, id) { return countInventory(rec, id); }
function fmt(n) { return Math.round(Number(n) || 0); }
function finite(n) { return Number.isFinite(Number(n)); }
function botName(rec) { return (rec && rec.player && rec.player.name) || (rec && rec.name) || (rec && rec.id) || 'bot'; }

class TeamStewardRuntime {
  constructor(runtime) {
    this.runtime = runtime;
    this.room = runtime.room;
    this.byId = new Map(); // active jobs id -> job
    this.recent = []; // completed/failed jobs for diagnostics
    this.failures = new Map(); // cooldown key -> until ms
    this.failCounts = new Map();
    this.nextJobSeq = 1;
    this.stats = { jobsCreated: 0, jobsDone: 0, jobsFailed: 0, fed: 0, berriesEaten: 0, furnaceLights: 0, furnaceOutputs: 0, crafts: 0, gathered: 0, delivered: 0, notes: 0 };
    this.lastTickAt = 0;
    this.lastTeams = {};
  }

  reset() {
    this.byId.clear(); this.recent = []; this.failures.clear(); this.failCounts.clear();
    this.nextJobSeq = 1; this.lastTickAt = 0; this.lastTeams = {};
    this.stats = { jobsCreated: 0, jobsDone: 0, jobsFailed: 0, fed: 0, berriesEaten: 0, furnaceLights: 0, furnaceOutputs: 0, crafts: 0, gathered: 0, delivered: 0, notes: 0 };
  }

  _cool(key, ms) { this.failures.set(String(key), Date.now() + Math.max(0, ms)); }
  _isCool(key) { const until = this.failures.get(String(key)); if (!until) return false; if (Date.now() >= until) { this.failures.delete(String(key)); return false; } return true; }
  _failKey(job) { return job.kind + '|' + (job.targetKey || job.itemId || job.furnaceUid || ''); }

  _teamBots(team) { return [...this.runtime.bots.values()].filter((r) => r && r.player && String(r.player.teamId || 'neutral') === String(team) && r.player.alive !== false && r.player.health > 0); }

  // The steward is a post-build economy: only teams with at least one
  // completed construction site (crew member belongs to the team) and a real
  // owned chest/furnace participate. Construction crews and unit fixtures
  // without a finished base keep their existing behaviour untouched.
  teamEnabled(team) {
    if (!team || team === 'neutral') return false;
    // Steward is the post-build economy for an opted-in strategy team (the
    // live two-team setup uses /strategy auto). Pure construction/BuildManager
    // fixtures without a strategy group keep their original behaviour.
    const st = this.runtime.strategy;
    const grp = st && st.groups ? (typeof st.groups.get === 'function' ? st.groups.get(team) : st.groups[team]) : null;
    if (!grp || !(grp.enabled || grp.auto)) return false;
    const bots = this._teamBots(team);
    if (!bots.length) return false;
    const ids = new Set(bots.map((r) => r.id));
    let chest = null, furn = 0;
    for (const d of this.room.world.deployables.values()) {
      if (!d || !ids.has(d.owner)) continue;
      if (d.type === 'chest' || d.type === 'small_chest') chest = chest || d;
      else if (d.type === 'furnace') furn++;
    }
    if (!chest || !furn) return false;
    let complete = false;
    const list = this.runtime.constructions && typeof this.runtime.constructions.list === 'function' ? this.runtime.constructions.list() : [];
    for (const s of list) {
      if (!s || s.status !== 'complete') continue;
      const crew = Array.isArray(s.crew) ? s.crew : [];
      if (crew.some((id) => ids.has(id))) { complete = true; break; }
    }
    return complete;
  }

  _baseInfo(team, bots) {
    const ids = new Set(bots.map((r) => r.id));
    let chest = null; const furnaces = [];
    for (const d of this.room.world.deployables.values()) {
      if (!d || !ids.has(d.owner)) continue;
      if (d.type === 'chest' || d.type === 'small_chest') chest = chest || d;
      else if (d.type === 'furnace') furnaces.push(d);
    }
    if (!chest) return null;
    // Prefer the chest the strategy layer treats as this team's base, when it
    // is actually owned by a team member; otherwise the first owned chest.
    const st = this.runtime.strategy;
    if (st && st.groups) {
      const g = typeof st.groups.get === 'function' ? st.groups.get(team) : (st.groups[team] || null);
      const preferred = g && g.base && g.base.chestUid;
      if (preferred && ids.has(this.room.world.deployables.get(preferred)?.owner)) chest = this.room.world.deployables.get(preferred);
    }
    const d = chest.data || {};
    return { team, bots, ids, chest, chestUid: chest.uid, stock: chestStock(chest), x: Number(d.x) || 0, z: Number(d.z) || 0, furnaces };
  }

  _active(team) { return [...this.byId.values()].filter((j) => j.team === team && j.status === 'running'); }
  _reservations(team) {
    const r = { items: {}, furnaces: new Set(), resources: new Set(), trees: new Set(), berries: {}, workers: new Set() };
    for (const j of this._active(team)) {
      r.workers.add(j.workerId);
      if (j.furnaceUid) r.furnaces.add(j.furnaceUid);
      if (j.resourceId) r.resources.add(j.resourceId);
      if (j.treeIndex !== undefined && j.treeIndex !== null) r.trees.add(Number(j.treeIndex));
      if (j.berryId) r.berries[j.berryId] = (r.berries[j.berryId] || 0) + (Number(j.pickCount) || 0);
      for (const [k, v] of Object.entries(j.reserveItems || {})) r.items[k] = (r.items[k] || 0) + (Number(v) || 0);
    }
    return r;
  }

  _teamItemTotal(bots, chestRec, id) {
    let n = chestStock(chestRec)[id] || 0;
    for (const r of bots) n += invCount(r, id);
    return n;
  }

  _record(job, status, extra = {}) {
    if (job.status === 'done') return;
    job.status = status; job.endedAt = Date.now();
    const row = { ...job, ...extra, status };
    this.recent.push(row);
    if (this.recent.length > 60) this.recent.splice(0, this.recent.length - 60);
    this.byId.delete(job.id);
    if (status === 'done') {
      this.stats.jobsDone++;
      this.failCounts.delete(this._failKey(job));
    } else {
      this.stats.jobsFailed++;
      const key = this._failKey(job);
      const n = (this.failCounts.get(key) || 0) + 1;
      this.failCounts.set(key, n);
      this._cool(key, Math.min(120000, 5000 * Math.pow(2, Math.min(4, n - 1))));
    }
    this.runtime.record('steward:job_' + status, { jobId: job.id, team: job.team, kind: job.kind, workerId: job.workerId, label: job.label, reason: extra.reason || null });
  }

  // Advance jobs already owned by the steward. A worker that finished, lost or
  // failed its run releases the job (and its reservations) immediately.
  _monitor() {
    const now = Date.now();
    for (const job of [...this.byId.values()]) {
      const task = this.room.botTask(job.workerId);
      if (!task || task.id !== job.runId) {
        const rec = this.runtime.get(job.workerId);
        // A completed script can disappear from lastByBot only if the bot was
        // removed; treat lost ownership as failure (nothing is completed).
        this._record(job, 'failed', { reason: 'worker_task_lost', botPresent: !!rec });
        continue;
      }
      if (task.status === 'interrupted') {
        // Combat/defence suspended this WorkerRunner run on purpose. The
        // claimant (TacticalRuntime) owns the parked run and will resume it
        // when the threat clears; the steward must NOT cancel it as a stale
        // job while the bot is fighting/standing guard. (Previously a 30 s
        // food timeout turned combat-paused jobs into cancelled:steward_timeout
        // and left bots with no run to resume.)
        continue;
      }
      if (task.status === 'running') {
        if (now - job.startedAt > (job.timeoutMs || JOB_TIMEOUT_MS)) {
          try { this.room.botCancelTask(job.workerId, 'steward_timeout'); } catch (e) { /* ignore */ }
          this._record(job, 'failed', { reason: 'timeout' });
        }
        continue;
      }
      if (task.status === 'done') {
        const reason = task.reason || null;
        if (job.kind === 'food') {
          this.stats.fed++;
          this.stats.berriesEaten += Math.max(0, Number(job.eatCount) || 0);
        } else if (job.kind === 'light') this.stats.furnaceLights++;
        else if (job.kind === 'collect') this.stats.furnaceOutputs++;
        else if (job.kind === 'craft') this.stats.crafts++;
        else if (job.kind === 'gather') this.stats.gathered++;
        else if (job.kind === 'deliver') this.stats.delivered++;
        this._record(job, 'done', { reason: reason || undefined });
      } else {
        this._record(job, 'failed', { reason: task.reason || task.status || 'worker_failed' });
      }
    }
  }

  _workerFree(rec) {
    const id = rec.id, rt = this.runtime;
    if (!rec.player || rec.player.alive === false || !(rec.player.health > 0)) return false;
    if (rt.defense && typeof rt.defense.isEngaged === 'function' && rt.defense.isEngaged(id)) return false;
    const f = rt.tactics && rt.tactics.fighters && rt.tactics.fighters.get ? rt.tactics.fighters.get(id) : null;
    if (f && ['engaged', 'reacting', 'retreating', 'reloading'].includes(f.status)) return false;
    if (rt.actions.isBusy(id)) return false;
    const ctx = rt.worker.active && rt.worker.active.get ? rt.worker.active.get(id) : null;
    if (ctx) {
      const run = ctx.run || {};
      // Only idle/auto-search/return-home low-priority work may be preempted.
      // Real jobs (construction, armament, scout, raid, defence) are never
      // interrupted by the steward.
      if (run.lowPriority === true && run.status === 'running') return true;
      return false;
    }
    return true;
  }

  _available(bots, reservations) {
    return bots.filter((r) => {
      if (reservations.workers.has(r.id)) return false;
      if (this.byId.has(r.id)) return false;
      return this._workerFree(r);
    });
  }

  _pickWorker(want, available, target) {
    if (want) {
      const i = available.findIndex((r) => r.id === want);
      return i >= 0 ? available.splice(i, 1)[0] : null;
    }
    if (!available.length) return null;
    if (target && finite(target.x) && finite(target.z)) {
      let bi = 0, bd = Infinity;
      for (let i = 0; i < available.length; i++) {
        const p = available[i].player;
        const d = Math.hypot((Number(p.x) || 0) - target.x, (Number(p.z) || 0) - target.z);
        if (d < bd) { bd = d; bi = i; }
      }
      return available.splice(bi, 1)[0];
    }
    return available.shift();
  }

  _startJob(team, spec, rec, timeoutMs) {
    const speed = spec.speed || 2.9;
    const res = this.room.botRunScript(rec.id, { name: 'Steward · ' + spec.label, speed, steps: spec.steps });
    if (!res || !res.ok) {
      this._cool('start|' + spec.kind + '|' + (spec.targetKey || ''), 2500);
      this.runtime.record('steward:start_failed', { team, kind: spec.kind, workerId: rec.id, reason: res && res.reason || 'run_failed' });
      return null;
    }
    const job = { id: 'steward-' + (this.nextJobSeq++), team, kind: spec.kind, label: spec.label, priority: spec.priority || 0,
      workerId: rec.id, workerName: botName(rec), runId: res.runId, startedAt: Date.now(), status: 'running',
      timeoutMs: timeoutMs || spec.timeoutMs || JOB_TIMEOUT_MS,
      itemId: spec.itemId || null, targetKey: spec.targetKey || null, furnaceUid: spec.furnaceUid || null,
      resourceId: spec.resourceId || null, treeIndex: spec.treeIndex !== undefined ? spec.treeIndex : null,
      berryId: spec.berryId || null, pickCount: spec.pickCount || 0, eatCount: spec.eatCount || 0,
      reserveItems: spec.reserveItems || {}, steps: spec.steps.length };
    this.byId.set(job.id, job);
    this.stats.jobsCreated++;
    this.runtime.record('steward:job_started', { jobId: job.id, team, kind: job.kind, label: job.label, workerId: rec.id, runId: res.runId, steps: spec.steps.length });
    return job;
  }

  // Find a real ripe berry bush in the local base area (<=160 m from home),
  // preferring bushes with more ripe slices and less travel from the bot.
  // Uses world truth (berry state); never sends a hungry bot across the island
  // to chase a lone far berry. If every nearby bush is empty it returns null
  // and the bot waits/eats carried food until a slice regrows.
  _findBerry(team, base, rec, want, reservations) {
    const view = this.runtime.worldView;
    if (!view || !view.berryCatalog) return null;
    const p = rec.player || {};
    const bx = Number(p.x) || 0, bz = Number(p.z) || 0;
    let best = null, bestD = Infinity;
    for (const info of view.berryCatalog.values()) {
      if (this._isCool('food|' + info.id)) continue;
      let st = null; try { st = view.berryState(info.id); } catch (e) { st = null; }
      if (!st || !(st.ripe > 0)) continue;
      const ripe = Math.max(0, st.ripe - (reservations.berries[info.id] || 0));
      if (ripe <= 0) continue;
      const ix = Number(info.x) || 0, iz = Number(info.z) || 0;
      const dBase = Math.hypot(ix - base.x, iz - base.z);
      if (dBase > 160) continue;
      const dBot = Math.hypot(ix - bx, iz - bz);
      // Prefer local + a bush that can actually feed the bot (more ripe
      // slices), but never let a far bush beat a nearby one on ripeness alone.
      const score = dBase * 0.55 + dBot * 0.45 - Math.min(ripe, want) * 5;
      if (score < bestD) { bestD = score; best = { id: info.id, x: ix, z: iz, ripe }; }
    }
    return best;
  }

  _foodSpec(rec, base, reservations) {
    const p = rec.player;
    const need = Math.max(0, FOOD_EXIT - Math.min(Number(p.hunger) || 0, Number(p.water) || 0));
    const eatWanted = Math.max(1, Math.ceil(need / BERRY_RESTORE));
    const carried = invCount(rec, 'berries');
    if (carried > 0) {
      const n = Math.min(carried, eatWanted);
      const steps = [];
      for (let i = 0; i < n; i++) steps.push({ type: 'eat', itemId: 'berries', label: 'Eat berries' });
      return { kind: 'food', priority: 110, label: 'Eat ' + n + ' berries (' + botName(rec) + ')', steps, eatCount: n, timeoutMs: 30000,
        targetKey: 'carried', itemId: 'berries' };
    }
    const want = Math.min(6, eatWanted);
    const bush = this._findBerry(base.team, base, rec, want, reservations);
    if (!bush) return null;
    const pick = Math.min(bush.ripe, Math.max(1, eatWanted));
    reservations.berries[bush.id] = (reservations.berries[bush.id] || 0) + pick;
    const steps = [{ type: 'pickBerry', berryId: bush.id, count: pick, label: 'Pick ripe berries for food' }];
    for (let i = 0; i < pick; i++) steps.push({ type: 'eat', itemId: 'berries', label: 'Eat berries' });
    return { kind: 'food', priority: 110, label: 'Get food · ' + pick + ' berries (' + botName(rec) + ')', steps,
      berryId: bush.id, pickCount: pick, eatCount: pick, targetKey: bush.id, itemId: 'berries', timeoutMs: 110000 };
  }

  _furnaceOutputs(state) {
    const out = [];
    for (const s of Array.isArray(state && state.output) ? state.output : []) if (s && s.id && s.count > 0) out.push({ id: s.id, count: s.count });
    return out;
  }
  _furnaceOre(state) {
    const out = [];
    for (const s of Array.isArray(state && state.ore) ? state.ore : []) if (s && s.id && s.count > 0) out.push({ id: s.id, count: s.count });
    return out;
  }

  _fuelFor(oreType, count) {
    const cfg = ORE_LOAD[oreType] || ORE_LOAD.metal_ore;
    return Math.max(4, Math.ceil(count * cfg.burnPerItem * config.FURNACE_WOOD_PER_SECOND * 1.15) + 8);
  }

  // Collect finished furnace outputs into the base chest. Unload is followed
  // by a deposit for every output kind actually present when planned.
  _collectSpec(f, base) {
    const state = f.state || {};
    const outs = this._furnaceOutputs(state);
    if (!outs.length) return null;
    const ids = [...new Set(outs.map((o) => o.id))];
    const steps = [{ type: 'unloadFurnace', furnaceUid: f.uid, label: 'Unload finished furnace outputs' }];
    for (const id of ids) steps.push({ type: 'deposit', containerUid: base.chestUid, itemId: id, label: 'Store ' + id });
    return { kind: 'collect', priority: 100, label: 'Collect furnace outputs (' + ids.join(', ') + ')', steps, furnaceUid: f.uid,
      targetKey: f.uid, itemId: ids[0], timeoutMs: 60000 };
  }

  // Lit-but-empty/idle furnace: withdraw fuel + ore from the chest, physically
  // load and light it, then leave. The worker does NOT wait by the furnace.
  _lightSpec(f, oreType, count, fuelWood, base, priority = 94) {
    let orePlan;
    try { orePlan = furnace.planFurnaceOreLoads(f.state, oreType, count); } catch (e) { return null; }
    if (!orePlan || !orePlan.ok) return null;
    const steps = [
      { type: 'withdraw', containerUid: base.chestUid, itemId: 'wood', count: fuelWood, label: 'Take ' + fuelWood + ' wood for furnace fuel' },
      { type: 'withdraw', containerUid: base.chestUid, itemId: oreType, count, label: 'Take ' + count + ' ' + oreType },
      { type: 'loadFurnace', furnaceUid: f.uid, itemId: 'wood', count: fuelWood, label: 'Fill furnace with wood' },
    ];
    for (const load of orePlan.loads) steps.push({ type: 'loadFurnace', furnaceUid: f.uid, itemId: oreType, count: load.count, slot: load.slot, label: 'Load ' + oreType + ' ore slot ' + (load.slot + 1) });
    steps.push({ type: 'operateFurnace', furnaceUid: f.uid, on: true, label: 'Light the furnace' });
    return { kind: 'light', priority, label: 'Get furnace running · ' + count + ' ' + oreType, steps, furnaceUid: f.uid,
      targetKey: f.uid, itemId: oreType, reserveItems: { wood: fuelWood, [oreType]: count }, timeoutMs: 120000 };
  }

  _relightSpec(f, fuelWood, base) {
    const steps = [
      { type: 'withdraw', containerUid: base.chestUid, itemId: 'wood', count: fuelWood, label: 'Take ' + fuelWood + ' wood for furnace fuel' },
      { type: 'loadFurnace', furnaceUid: f.uid, itemId: 'wood', count: fuelWood, label: 'Fill furnace with wood' },
      { type: 'operateFurnace', furnaceUid: f.uid, on: true, label: 'Relight the furnace' },
    ];
    return { kind: 'light', priority: 92, label: 'Relight furnace with ore still inside', steps, furnaceUid: f.uid,
      targetKey: f.uid, itemId: 'wood', reserveItems: { wood: fuelWood }, timeoutMs: 90000 };
  }

  _craftSpec(recipeId, batches, base, priority) {
    const recipe = rules.CRAFT_RECIPES.find((r) => r.id === recipeId || r.outId === recipeId);
    if (!recipe || batches < 1) return null;
    const cost = {}; for (const [id, n] of Object.entries(recipe.cost || {})) cost[id] = n * batches;
    const steps = [];
    for (const [id, n] of Object.entries(cost)) steps.push({ type: 'withdraw', containerUid: base.chestUid, itemId: id, count: n, label: 'Take ' + n + ' ' + id + ' to craft ' + recipe.label });
    for (let b = 0; b < batches; b++) steps.push({ type: 'action', action: 'craft', params: { recipeId: recipe.id }, label: 'Craft ' + recipe.label + ' (' + (b + 1) + '/' + batches + ')' });
    steps.push({ type: 'deposit', containerUid: base.chestUid, itemId: recipe.outId, count: recipe.outCount * batches, label: 'Store ' + (recipe.outCount * batches) + ' ' + recipe.outId });
    return { kind: 'craft', priority, label: 'Craft ' + (recipe.outCount * batches) + ' ' + recipe.label, steps,
      targetKey: recipe.id, itemId: recipe.outId, reserveItems: cost, batches, timeoutMs: 90000 + batches * 8000 };
  }

  _gatherSpec(kind, node, base, priority) {
    // kind: 'metal' | 'sulfur' | 'stone' | 'hqmetal' | 'wood'
    const rv = this.room.worldView;
    if (kind === 'wood') {
      let st = null; try { st = rv.treeState(node.index); } catch (e) { st = null; }
      if (!st || !st.alive || st.health !== rules.TREE_HITS) return null;
      const tool = base.bots.some((r) => invCount(r, 'stone_axe') > 0) ? 'stone_axe' : 'rock';
      const gain = Math.max(1, rules.toolYieldTotal(tool, rules.TREE_WOOD_TOTAL));
      const steps = [{ type: 'equip', tool, label: 'Equip ' + tool }, { type: 'chopTree', treeIndex: st.index, hits: rules.TREE_HITS, label: 'Chop wood (' + gain + ')' }, { type: 'deposit', containerUid: base.chestUid, itemId: 'wood', label: 'Bring wood home' }];
      return { kind: 'gather', priority, label: 'Get wood · chop tree', steps, treeIndex: st.index, itemId: 'wood', targetKey: 'tree:' + st.index, timeoutMs: 180000 };
    }
    const typeMap = { metal: 'metal', sulfur: 'sulfur', stone: 'stone', hqmetal: 'high_quality_metal' };
    let st = null; try { st = rv.resourceState(node.id); } catch (e) { st = null; }
    if (!st || !st.alive || st.health !== rules.RESOURCE_NODE_HITS || st.type !== typeMap[kind]) return null;
    const tool = base.bots.some((r) => invCount(r, 'stone_pickaxe') > 0) ? 'stone_pickaxe' : 'rock';
    const rewards = rules.RESOURCE_TYPES[st.type].rewards;
    const gain = {};
    for (const [id, baseTotal] of Object.entries(rewards)) {
      const n = rules.toolYieldTotal(tool, baseTotal);
      if (n > 0) gain[id] = n;
    }
    if (!Object.keys(gain).length) return null;
    const steps = [{ type: 'equip', tool, label: 'Equip ' + tool }, { type: 'gather', resourceId: st.id, hits: rules.RESOURCE_NODE_HITS, label: 'Harvest ' + st.type + ' node' }];
    for (const [id, n] of Object.entries(gain)) steps.push({ type: 'deposit', containerUid: base.chestUid, itemId: id, label: 'Bring home ' + n + ' ' + id });
    return { kind: 'gather', priority, label: 'Get ' + st.type + ' · ' + Object.keys(gain).join(' + '), steps, resourceId: st.id, itemId: Object.keys(gain)[0], targetKey: st.id, timeoutMs: 180000 };
  }

  // Build the current menu of non-food jobs from real chest/furnace/world state.
  _buildSpecs(base, bots, reservations) {
    const specs = [];
    const stock = base.stock;
    const avail = (id) => Math.max(0, (Number(stock[id]) || 0) - (Number(reservations.items[id]) || 0));
    const chest = base.chest;
    const total = (id) => this._teamItemTotal(bots, chest, id);
    const haveUzi = total('uzi'), haveAmmo = total('9mm_bullets'), haveGP = total('gunpowder');
    const haveMetal = total('metal'), haveHQ = total('high_quality_metal'), haveSulfur = total('sulfur'), haveCharcoal = total('charcoal');
    const missingUzi = Math.max(0, ARM_UZI_TARGET - haveUzi);
    const missingAmmo = Math.max(0, ARM_AMMO_TARGET - haveAmmo);
    const ammoBatchesWanted = Math.ceil(missingAmmo / 4);
    const gpWanted = ammoBatchesWanted * 5;
    const gpShort = Math.max(0, gpWanted - haveGP);
    const metalForGuns = missingUzi * 200 + ammoBatchesWanted * 10;
    const metalShort = Math.max(0, metalForGuns - haveMetal);
    const hqShort = Math.max(0, missingUzi * 10 - haveHQ);
    const sulfurShort = Math.max(0, gpShort * 20 - haveSulfur);

    // 1) Active furnace handling: collect finished outputs first, then light
    //    idle empty furnaces (or relight one that still holds ore).
    const activeFurnaces = reservations.furnaces;
    const idle = [];
    for (const f of base.furnaces) {
      if (activeFurnaces.has(f.uid)) continue;
      const st = f.state || {};
      if (st.on) continue;
      const outs = this._furnaceOutputs(st);
      if (outs.length) {
        const spec = this._collectSpec(f, base);
        if (spec) { specs.push(spec); activeFurnaces.add(f.uid); }
        continue;
      }
      idle.push(f);
    }

    // Choose which ore each idle furnace should run. Priorities follow the
    // actual gun bottleneck: HQ for uzi, sulfur for gunpowder/ammo, then metal.
    let pickedAny = false;
    for (const f of idle) {
      if (activeFurnaces.has(f.uid)) continue;
      const oreIn = this._furnaceOre(f.state || {});
      if (oreIn.length) {
        // Stopped with ore still inside: just add fuel and relight it.
        const remaining = oreIn.reduce((n, o) => n + o.count, 0);
        const fuel = Math.max(8, Math.ceil(remaining * 9 * config.FURNACE_WOOD_PER_SECOND * 1.15) + 8); // worst-case HQ burn (longest)
        if (avail('wood') >= fuel) {
          const spec = this._relightSpec(f, fuel, base);
          if (spec) { specs.push(spec); activeFurnaces.add(f.uid); reservations.items.wood = (reservations.items.wood || 0) + fuel; pickedAny = true; }
        }
        if (pickedAny) continue;
      }
      const wants = [];
      if (hqShort > 0 && avail('high_quality_metal_ore') > 0) wants.push({ ore: 'high_quality_metal_ore', need: hqShort, priority: 93 });
      if (sulfurShort > 0 && avail('sulfur_ore') > 0) wants.push({ ore: 'sulfur_ore', need: Math.ceil(sulfurShort), priority: 92 });
      if (metalShort > 0 && avail('metal_ore') > 0) wants.push({ ore: 'metal_ore', need: metalShort, priority: 91 });
      if (!wants.length) continue;
      wants.sort((a, b) => b.priority - a.priority);
      for (const w of wants) {
        const cfg = ORE_LOAD[w.ore];
        let count = Math.min(cfg.max, avail(w.ore), Math.ceil(w.need));
        if (count < 1) continue;
        let fuel = this._fuelFor(w.ore, count);
        if (avail('wood') < fuel) {
          // Shrink the load to fit available wood (keep a little reserve).
          const perWood = cfg.burnPerItem * config.FURNACE_WOOD_PER_SECOND * 1.15;
          count = Math.min(count, Math.floor((avail('wood') - 8) / perWood));
          if (count < 1) continue;
          fuel = this._fuelFor(w.ore, count);
          if (avail('wood') < fuel) continue;
        }
        const spec = this._lightSpec(f, w.ore, count, fuel, base, w.priority);
        if (spec) {
          specs.push(spec); activeFurnaces.add(f.uid);
          reservations.items[w.ore] = (reservations.items[w.ore] || 0) + count;
          reservations.items.wood = (reservations.items.wood || 0) + fuel;
          pickedAny = true; break;
        }
      }
    }
    // If no furnace could be lit, report the real reason for /jobs diagnostics.
    if (!idle.length && !pickedAny) { /* all running / collecting */ }
    this.lastTeams[base.team] = { stock, missingUzi, missingAmmo, gpShort, metalShort, hqShort, sulfurShort };

    // 2) Crafting: keep intermediate and final gun production moving whenever
    //    the chest can physically pay for it. Reservations stop double-spend.
    let n = Math.min(3, Math.floor(avail('sulfur') / 20), Math.floor(avail('charcoal') / 30), Math.ceil(gpShort / 5));
    if (n > 0 && gpShort > 0) {
      for (let k = 0; k < Math.ceil(n / 3); k++) {
        const b = Math.min(3, n - k * 3);
        const spec = this._craftSpec('gunpowder', b, base, 88);
        if (!spec) break;
        specs.push(spec);
        for (const [id, q] of Object.entries(spec.reserveItems)) reservations.items[id] = (reservations.items[id] || 0) + q;
      }
    }
    let ab = Math.min(4, ammoBatchesWanted, Math.floor(avail('gunpowder') / 5), Math.floor(avail('metal') / 10));
    if (ab > 0) {
      const spec = this._craftSpec('9mm_bullets', ab, base, 90);
      if (spec) { specs.push(spec); for (const [id, q] of Object.entries(spec.reserveItems)) reservations.items[id] = (reservations.items[id] || 0) + q; }
    }
    if (missingUzi > 0 && avail('metal') >= 200 && avail('high_quality_metal') >= 10) {
      const maxCraft = Math.min(missingUzi, Math.floor(avail('metal') / 200), Math.floor(avail('high_quality_metal') / 10));
      for (let i = 0; i < maxCraft; i++) {
        const spec = this._craftSpec('uzi', 1, base, 95);
        if (!spec) break;
        specs.push(spec);
        for (const [id, q] of Object.entries(spec.reserveItems)) reservations.items[id] = (reservations.items[id] || 0) + q;
      }
    }

    // 3) Raw material gathering from real live scenery. Only fresh/full nodes
    //    are targeted so deposits can be exact; each node is reserved once.
    const view = this.runtime.worldView;
    const chooseNode = (types, maxDist = 260) => {
      if (!view || !view.resourceCatalog) return null;
      let best = null, bestD = Infinity;
      for (const info of view.resourceCatalog.values()) {
        if (!types.includes(info.type)) continue;
        if (reservations.resources.has(info.id) || this._isCool('gather|' + info.id)) continue;
        let st = null; try { st = view.resourceState(info.id); } catch (e) { st = null; }
        if (!st || !st.alive || st.health !== rules.RESOURCE_NODE_HITS) continue;
        const d = Math.hypot((Number(st.x) || 0) - base.x, (Number(st.z) || 0) - base.z);
        if (d > maxDist || d >= bestD) continue;
        bestD = d; best = { id: st.id, type: st.type };
      }
      return best;
    };
    const addGather = (kind, types, priority) => {
      const node = chooseNode(types);
      if (!node) return false;
      const spec = this._gatherSpec(kind, node, base, priority);
      if (!spec) return false;
      specs.push(spec); reservations.resources.add(node.id);
      return true;
    };
    // Metal nodes are the source of both metal_ore and the rare HQ ore. Count
    // jobs already in flight: the board must never pile six identical metal
    // trips onto every free bot while fuel/crafting/furnace work waits.
    const activeGathers = [...this.byId.values()].filter((j) => j.team === base.team && j.kind === 'gather');
    let metalJobs = activeGathers.filter((j) => j.itemId === 'metal_ore' || j.itemId === 'high_quality_metal_ore' || j.itemId === 'metal').length;
    if (metalShort > 0 || hqShort > 0) {
      const wantedMetalJobs = Math.min(2, Math.ceil(Math.max(metalShort / 450, hqShort / 1, 0)));
      for (let i = metalJobs; i < wantedMetalJobs; i++) if (addGather('metal', ['metal', 'high_quality_metal'], 84)) metalJobs++;
    }
    // High-quality metal nodes (when present in the live world) are far better
    // HQ sources than ordinary metal nodes; prefer them when the goal is HQ.
    if (hqShort > 0 && metalJobs < 2) { if (addGather('hqmetal', ['high_quality_metal'], 86)) metalJobs++; }
    const activeSulfurGathers = activeGathers.filter((j) => j.itemId === 'sulfur_ore').length;
    if ((sulfurShort > 0 || (stock.sulfur_ore || 0) < SULFUR_ORE_TARGET * 0.5) && activeSulfurGathers < 1 && !this._isCool('gather|sulfur')) addGather('sulfur', ['sulfur'], 82);
    // Wood: always keep a working fuel reserve. One tree yields ~750 with a
    // stone axe, so only post a wood job when the chest is actually low.
    const woodLow = avail('wood') < WOOD_TARGET;
    const woodJobs = [...this.byId.values()].filter((j) => j.team === base.team && j.kind === 'gather' && j.itemId === 'wood').length;
    // Keep one tree job in flight at normal reserve; when fuel nears empty
    // allow a second so furnaces never idle waiting for wood.
    const wantWoodJobs = avail('wood') < 110 ? 2 : 1;
    for (let wi = woodJobs; wi < wantWoodJobs && woodLow && view && view.treeCatalog; wi++) {
      let best = null, bestD = Infinity;
      for (const info of view.treeCatalog.values()) {
        const idx = Number(info.index);
        if (reservations.trees.has(idx) || this._isCool('gather|tree:' + idx)) continue;
        let st = null; try { st = view.treeState(idx); } catch (e) { st = null; }
        if (!st || !st.alive || st.health !== rules.TREE_HITS) continue;
        const d = Math.hypot((Number(st.x) || 0) - base.x, (Number(st.z) || 0) - base.z);
        if (d > 220 || d >= bestD) continue;
        bestD = d; best = st;
      }
      if (!best) break;
      const spec = this._gatherSpec('wood', best, base, avail('wood') < 110 ? 86 : 76);
      if (!spec) break;
      specs.push(spec); reservations.trees.add(best.index);
    }
    // Keep a metal_ore reserve even when immediate gun math is already covered
    // (so the next furnace load does not wait on a gather trip).
    if ((stock.metal_ore || 0) - (reservations.items.metal_ore || 0) < Math.min(120, METAL_ORE_TARGET * 0.5) && metalJobs < 2) addGather('metal', ['metal', 'high_quality_metal'], 72);

    specs.sort((a, b) => b.priority - a.priority);
    return specs;
  }

  _deliverSpec(rec, base) {
    const ids = [];
    for (const id of DEPOSITABLE) {
      if (id === 'stone') continue; // leave loose stone where it is; only fuel/ore/intermediates come home
      if (invCount(rec, id) > 0) ids.push(id);
    }
    if (!ids.length) return null;
    const steps = [];
    for (const id of ids) steps.push({ type: 'deposit', containerUid: base.chestUid, itemId: id, label: 'Bring home ' + id });
    return { kind: 'deliver', priority: 87, label: 'Bring home ' + ids.join(', '), steps, targetKey: rec.id, timeoutMs: 90000 };
  }

  _tickTeam(team) {
    const bots = this._teamBots(team);
    if (!bots.length) return;
    const base = this._baseInfo(team, bots);
    if (!base) return;
    const reservations = this._reservations(team);
    let available = this._available(bots, reservations);
    if (!available.length) return;

    // ---- Priority 1: food for every hungry/thirsty free bot ----
    // Any bot may take a posted food job, but a hungry bot should never be
    // handed a chore while it is starving: each hungry worker gets its own
    // eat/forage job first (jobs still remain claimable in general).
    for (const rec of [...available]) {
      const p = rec.player;
      if (Math.min(Number(p.hunger) || 0, Number(p.water) || 0) >= FOOD_ENTER) continue;
      if (this._isCool('foodstart|' + rec.id)) continue;
      const spec = this._foodSpec(rec, base, reservations);
      if (!spec) continue;
      available = available.filter((r) => r.id !== rec.id);
      const job = this._startJob(team, spec, rec, spec.timeoutMs);
      if (!job) { this._cool('foodstart|' + rec.id, 4000); if (!available.includes(rec)) { /* leave unavailable this tick */ } }
    }
    if (!available.length) return;

    // ---- Priority 2: bring carried ore/wood/intermediates home ----
    // Checked before generating other chores so these bots are not sent to
    // gather more while already carrying a load that the furnaces need.
    for (const rec of [...available]) {
      if (this._isCool('deliver|' + rec.id)) continue;
      const spec = this._deliverSpec(rec, base);
      if (!spec) continue;
      available = available.filter((r) => r.id !== rec.id);
      const job = this._startJob(team, spec, rec, spec.timeoutMs);
      if (!job) this._cool('deliver|' + rec.id, 4000);
    }
    if (!available.length) return;

    // ---- Remaining needs-driven jobs, assigned to any free team member ----
    const specs = this._buildSpecs(base, bots, reservations);
    for (const spec of specs) {
      if (!available.length) break;
      const coolKey = spec.kind === 'gather' ? 'gather|' + (spec.resourceId || 'tree:' + spec.treeIndex)
        : spec.kind === 'craft' ? 'craft|' + spec.targetKey : spec.kind === 'light' ? 'light|' + spec.targetKey : spec.kind + '|' + (spec.targetKey || '');
      if (this._isCool(coolKey)) continue;
      let target = null;
      if (spec.resourceId) { const st = this.room.worldView.resourceState(spec.resourceId); if (st) target = { x: st.x, z: st.z }; }
      else if (spec.treeIndex !== null && spec.treeIndex !== undefined) { const st = this.room.worldView.treeState(spec.treeIndex); if (st) target = { x: st.x, z: st.z }; }
      else if (spec.kind === 'craft' || spec.kind === 'collect' || spec.kind === 'light') target = { x: base.x, z: base.z };
      const rec = this._pickWorker(spec.workerId, available, target);
      if (!rec) break;
      const job = this._startJob(team, spec, rec, spec.timeoutMs);
      if (!job) {
        this._cool('start|' + spec.kind + '|' + (spec.targetKey || ''), 2500);
        // Worker was not actually claimed by the failed start; put it back for
        // the next candidate, but cool the spec so we do not spin on it.
        available.push(rec);
      }
    }
  }

  tick() {
    this._monitor();
    const teams = new Set();
    for (const rec of this.runtime.bots.values()) if (rec && rec.player && rec.player.teamId && rec.player.teamId !== 'neutral') teams.add(String(rec.player.teamId));
    for (const team of teams) {
      try { if (this.teamEnabled(team)) this._tickTeam(team); } catch (e) {
        this.stats.notes++;
        if (!this._notedAt || Date.now() - this._notedAt > 5000) { this._notedAt = Date.now(); this.runtime.record('steward:error', { team, message: String(e && e.message || e).slice(0, 200) }); }
      }
    }
    this.lastTickAt = Date.now();
  }

  snapshot() {
    return JSON.parse(JSON.stringify({
      active: [...this.byId.values()].map((j) => ({ id: j.id, team: j.team, kind: j.kind, label: j.label, workerId: j.workerId, workerName: j.workerName, priority: j.priority, ageMs: Date.now() - j.startedAt, itemId: j.itemId, furnaceUid: j.furnaceUid, resourceId: j.resourceId, berryId: j.berryId, treeIndex: j.treeIndex, reserveItems: j.reserveItems })),
      recent: this.recent.slice(-20),
      stats: { ...this.stats },
      teams: this.lastTeams,
      cooldowns: [...this.failures.entries()].filter(([, until]) => until > Date.now()).map(([k, until]) => ({ key: k, msLeft: until - Date.now() })),
    }));
  }

  // Human-readable /jobs output for operators and tests.
  format(team = null) {
    const s = this.snapshot();
    const lines = [];
    const active = team ? s.active.filter((j) => j.team === team) : s.active;
    const st = s.stats;
    lines.push('Team steward jobs: ' + active.length + ' active · created ' + st.jobsCreated + ' · done ' + st.jobsDone + ' · failed ' + st.jobsFailed + ' · fed ' + st.fed + ' · furnace lights ' + st.furnaceLights + ' · outputs ' + st.furnaceOutputs + ' · crafts ' + st.crafts + ' · gathers ' + st.gathered + ' · deliveries ' + st.delivered);
    if (!active.length) lines.push('  (no active steward jobs)');
    for (const j of active) lines.push('  [' + j.team + '] ' + j.label + ' — ' + j.workerName + ' (' + Math.round(j.ageMs / 1000) + 's)');
    const t = team && s.teams[team] ? s.teams[team] : null;
    if (t) lines.push('  [' + team + '] stock: wood ' + fmt(t.stock.wood) + ', metal_ore ' + fmt(t.stock.metal_ore) + ', sulfur_ore ' + fmt(t.stock.sulfur_ore) + ', HQ_ore ' + fmt(t.stock.high_quality_metal_ore) + ', metal ' + fmt(t.stock.metal) + ', HQ ' + fmt(t.stock.high_quality_metal) + ', sulfur ' + fmt(t.stock.sulfur) + ', charcoal ' + fmt(t.stock.charcoal) + ', gunpowder ' + fmt(t.stock.gunpowder) + ' | needs: uzi -' + t.missingUzi + ', ammo -' + t.missingAmmo + ', gp -' + t.gpShort + ', metal -' + fmt(t.metalShort) + ', HQ -' + fmt(t.hqShort) + ', sulfur -' + fmt(t.sulfurShort));
    if (s.recent.length) { const last = s.recent.slice(-3); lines.push('  recent: ' + last.map((j) => j.kind + ' ' + (j.status === 'done' ? 'done' : 'failed:' + j.reason)).join(' · ')); }
    return lines.join('\n');
  }
}

module.exports = { TeamStewardRuntime, FOOD_ENTER, FOOD_EXIT, ARM_UZI_TARGET, ARM_AMMO_TARGET };
