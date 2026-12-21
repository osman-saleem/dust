'use strict';
// Phase 5 first production slice: deterministic physical supply contracts.
// A BasePlan authors real yard chest targets and source nodes. The manager
// reads live stock, creates priority job records with resource reservations,
// assigns idle workers through WorkerRunner, monitors their real task results
// and replenishes deficits again if stock is removed later. It never moves an
// item itself. Recipe/craft/furnace chains are intentionally a later slice.
const rules = require('../../shared/game-rules');
const { cleanText } = require('../util');
const { countInventory } = require('./actions');
const { JobBoard } = require('./jobs');

function storageCount(items, id) { let n = 0; for (const s of items || []) if (s && s.id === id) n += s.count; return n; }
function stockAt(room, uid, id) { const c = room.world.deployables.get(uid); return c && c.state && Array.isArray(c.state.items) ? storageCount(c.state.items, id) : 0; }

class BaseManager {
  constructor(room, runtime, plan, options = {}) {
    this.room = room; this.runtime = runtime; this.board = options.board || runtime.jobs || new JobBoard(options);
    this.id = ''; this.plan = null; this.running = false; this.complete = false; this.startedAt = null; this.completedAt = null;
    this.failures = new Map(); this.cycle = 0; this.lastError = null;
    this.stats = { jobsCreated: 0, jobsCompleted: 0, jobsFailed: 0, stockRemoved: 0, complete: 0 };
    this._load(plan, options);
  }
  _load(plan, options = {}) {
    if (!plan || typeof plan !== 'object' || Array.isArray(plan)) throw new Error('BasePlan required');
    const id = cleanText(plan.id, 48, 'base-plan-' + (this.runtime.baseManagers.size + 1));
    if (this.runtime.baseManagers.has(id)) throw new Error('duplicate BasePlan id');
    this.id = id;
    const targets = [];
    for (const t of Array.isArray(plan.targets) ? plan.targets : []) {
      if (!t || typeof t.containerUid !== 'string' || !t.items || typeof t.items !== 'object') continue;
      const items = {};
      for (const [item, qty] of Object.entries(t.items)) if (rules.ITEMS[item] && Number.isFinite(Number(qty)) && Number(qty) > 0) items[item] = Math.floor(Number(qty));
      if (Object.keys(items).length) targets.push({ containerUid: t.containerUid, items });
    }
    const sources = [];
    for (const s of Array.isArray(plan.sources) ? plan.sources : []) {
      if (!s || typeof s.resourceId !== 'string') continue;
      const state = this.runtime.worldView.resourceState(s.resourceId);
      if (!state) continue;
      for (const item of (Array.isArray(s.items) ? s.items : [s.itemId || s.item]).filter(Boolean)) {
        if (rules.ITEMS[item] && rules.RESOURCE_TYPES[state.type].rewards[item] > 0) sources.push({ resourceId: state.id, itemId: item });
      }
    }
    this.plan = { id, name: cleanText(plan.name || id, 64, id), workers: (Array.isArray(plan.workers) ? plan.workers : []).map(String).slice(0, 16), targets, sources,
      priority: Number.isFinite(Number(plan.priority)) ? Number(plan.priority) : 10,
      batchHits: Math.max(1, Math.min(rules.RESOURCE_NODE_HITS, Math.floor(Number(options.batchHits !== undefined ? options.batchHits : plan.batchHits !== undefined ? plan.batchHits : 4)) || 4)),
      speed: Math.max(0.1, Math.min(12, Number(options.speed !== undefined ? options.speed : plan.speed) || 2.5)),
      ttlMs: Math.max(200, Number(options.ttlMs !== undefined ? options.ttlMs : plan.ttlMs) || 30000),
      maxAttempts: Math.max(1, Math.min(10, Math.floor(Number(plan.maxAttempts) || 2))),
      returnStand: plan.returnStand && Number.isFinite(Number(plan.returnStand.x)) && Number.isFinite(Number(plan.returnStand.z)) ? { x: Number(plan.returnStand.x), z: Number(plan.returnStand.z) } : null,
      returnStands: Object.fromEntries(Object.entries(plan.returnStands && typeof plan.returnStands === 'object' ? plan.returnStands : {}).filter(([, v]) => v && Number.isFinite(Number(v.x)) && Number.isFinite(Number(v.z))).map(([k, v]) => [k, { x: Number(v.x), z: Number(v.z) }])) };
    this.running = true; this.startedAt = Date.now(); this.runtime.baseManagers.set(id, this);
  }

  _yieldForHits(state, itemId, hits) {
    const total = rules.RESOURCE_TYPES[state.type].rewards[itemId] || 0, start = state.hitsTaken || 0;
    let gained = 0;
    for (let k = start + 1; k <= Math.min(rules.RESOURCE_NODE_HITS, start + hits); k++) gained += Math.floor(total * k / rules.RESOURCE_NODE_HITS) - Math.floor(total * (k - 1) / rules.RESOURCE_NODE_HITS);
    return gained;
  }
  stock() {
    const out = {};
    for (const t of this.plan.targets) for (const [item, want] of Object.entries(t.items)) {
      const key = t.containerUid + '|' + item; out[key] = { containerUid: t.containerUid, itemId: item, want, have: stockAt(this.room, t.containerUid, item) };
    }
    return out;
  }
  _activeJobs() { return this.board.list().filter((j) => j.planId === this.id && ['pending', 'ready', 'claimed', 'running'].includes(j.status)); }
  _failKey(sourceId, itemId) { return sourceId + '|' + itemId; }
  _inflight() { const out = {}; for (const j of this._activeJobs()) if (j.type === 'gather_deliver') { const k = j.params.containerUid + '|' + j.params.itemId; out[k] = (out[k] || 0) + (j.params.expectedQuantity || 0); } return out; }

  _createJobs() {
    this.board.refresh();
    const inflight = this._inflight(), reserved = new Set(this.board.activeReservations().filter((r) => r.kind === 'resource').map((r) => r.key));
    for (const t of this.plan.targets) for (const [item, want] of Object.entries(t.items)) {
      let deficit = want - stockAt(this.room, t.containerUid, item) - (inflight[t.containerUid + '|' + item] || 0);
      while (deficit > 0) {
        let chosen = null;
        for (const src of this.plan.sources) {
          if (src.itemId !== item || reserved.has(src.resourceId) || (this.failures.get(this._failKey(src.resourceId, item)) || 0) >= this.plan.maxAttempts) continue;
          const state = this.runtime.worldView.resourceState(src.resourceId);
          if (!state || !state.alive || state.health <= 0) continue;
          const hits = Math.min(this.plan.batchHits, state.health);
          const expected = this._yieldForHits(state, item, hits);
          if (expected <= 0) continue;
          chosen = { src, state, hits, expected };
          // Prefer sources whose batch does not wildly overshoot a nearly met stock target only after matching.
          if (expected >= deficit) break;
        }
        if (!chosen) break;
        const job = this.board.addJob({ type: 'gather_deliver', label: 'Gather ' + item + ' from ' + chosen.src.resourceId + ' → ' + t.containerUid,
          priority: this.plan.priority, plan: this.id, params: { itemId: item, resourceId: chosen.src.resourceId, nodeType: chosen.state.type, hits: chosen.hits, expectedQuantity: chosen.expected, containerUid: t.containerUid } });
        if (!job) break;
        const reservation = this.board.reserve({ jobId: job.id, kind: 'resource', key: chosen.src.resourceId, quantity: chosen.hits, ttlMs: this.plan.ttlMs });
        if (!reservation) { this.board.cancel(job.id, 'source_unavailable'); break; }
        reserved.add(chosen.src.resourceId); inflight[t.containerUid + '|' + item] = (inflight[t.containerUid + '|' + item] || 0) + chosen.expected;
        deficit -= chosen.expected; this.stats.jobsCreated++; this.cycle++;
        this.room.agents.record('manager:job_created', { manager: this.id, jobId: job.id, resourceId: chosen.src.resourceId, itemId: item, expected: chosen.expected });
      }
    }
  }

  _monitor() {
    for (const j of this._activeJobs().filter((j) => j.status === 'running')) {
      const task = this.room.botTask(j.assignee);
      if (!task || task.id !== j.runId) { this._jobFailed(j, 'worker_task_lost', task); continue; }
      if (task.status === 'running' || task.status === 'interrupted') {
        this.board.renew(j.id, this.plan.ttlMs);
        this.board.progress(j.id, { stepIndex: task.stepIndex, stepCount: task.stepCount, stepType: task.stepType, current: task.current, total: task.total, status: task.status });
        continue;
      }
      if (task.status === 'done') {
        this.board.complete(j.id, { itemId: j.params.itemId, deposited: task.result && task.result.lastResult ? task.result.lastResult.count || 0 : 0, runId: task.id, cycles: task.cyclesCompleted });
        this.stats.jobsCompleted++;
        this.room.agents.record('manager:job_done', { manager: this.id, jobId: j.id, workerId: j.assignee, itemId: j.params.itemId });
      } else this._jobFailed(j, task.reason || task.status, task);
    }
  }
  _jobFailed(j, reason, task) {
    this.board.fail(j.id, reason, task ? { runId: task.id } : null);
    const key = this._failKey(j.params.resourceId, j.params.itemId); this.failures.set(key, (this.failures.get(key) || 0) + 1); this.stats.jobsFailed++;
    this.room.agents.record('manager:job_failed', { manager: this.id, jobId: j.id, workerId: j.assignee, reason });
  }
  _dispatch() {
    for (const worker of this.plan.workers) {
      const rec = this.runtime.get(worker); if (!rec || rec.player.alive === false || !(rec.player.health > 0)) continue;
      if (this.runtime.worker.isActive(worker) || this.runtime.actions.isBusy(worker)) continue;
      const job = this.board.claimNext(worker, { types: ['gather_deliver'], plan: this.id, ttlMs: this.plan.ttlMs });
      if (!job) continue;
      const state = this.runtime.worldView.resourceState(job.params.resourceId);
      if (!state || !state.alive) { this._jobFailed(job, 'target_gone', null); continue; }
      const steps = [{ type: 'equip', tool: 'pickaxe', label: 'Take pickaxe' },
        { type: 'gather', resourceId: job.params.resourceId, hits: job.params.hits, label: 'Harvest ' + job.params.itemId + ' for ' + job.id }];
      const stand = this.plan.returnStands[worker] || this.plan.returnStand;
      if (stand) steps.push({ type: 'goto', point: [stand.x, 0, stand.z], label: 'Return to yard' });
      steps.push({ type: 'deposit', containerUid: job.params.containerUid, itemId: job.params.itemId, label: 'Store ' + job.params.itemId + ' for ' + job.id });
      const started = this.room.botRunScript(worker, { name: this.plan.name + ' · ' + job.id, speed: this.plan.speed, steps });
      if (!started.ok) { this._jobFailed(job, started.reason || 'worker_start_failed', null); continue; }
      if (this.board.start(job.id, worker, started.runId)) this.room.agents.record('manager:job_started', { manager: this.id, jobId: job.id, workerId: worker, runId: started.runId });
      else this.room.botCancelTask(worker, 'job_start_race');
    }
  }
  tick() {
    if (!this.running) return;
    this.board.refresh(); this._monitor();
    const snap = this.stock(), active = this._activeJobs();
    if (!this.complete && active.length === 0 && Object.values(snap).every((s) => s.have >= s.want)) {
      this.complete = true; this.completedAt = Date.now(); this.stats.complete++; this.stats.stockRemoved = Math.max(0, this.stats.stockRemoved);
      this.room.agents.record('manager:complete', { manager: this.id, plan: this.id });
    } else if (this.complete && Object.values(snap).some((s) => s.have < s.want)) {
      this.complete = false; this.completedAt = null; this.stats.stockRemoved++;
      this.room.agents.record('manager:replan', { manager: this.id, reason: 'stock_removed', stock: snap });
    }
    this._createJobs(); this._dispatch();
  }
  cancel(reason = 'cancelled') {
    this.running = false;
    for (const j of this._activeJobs()) {
      if (j.status === 'running' && j.assignee) this.room.botCancelTask(j.assignee, 'manager:' + reason);
      this.board.cancel(j.id, reason);
    }
  }
  snapshot() { return JSON.parse(JSON.stringify({ id: this.id, name: this.plan.name, running: this.running, complete: this.complete, startedAt: this.startedAt, completedAt: this.completedAt,
    plan: this.plan, stock: this.stock(), jobs: this.board.list().filter((j) => j.planId === this.id), activeJobs: this._activeJobs().map((j) => j.id), stats: this.stats, failures: Object.fromEntries(this.failures) })); }
}
module.exports = { BaseManager, stockAt, storageCount };
