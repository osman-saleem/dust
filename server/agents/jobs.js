'use strict';
// Phase 5 job ledger: explicit work records, dependencies, priorities,
// worker leases and expiring claims on physical resources. This layer does not
// move items or mutate Room world state; workers do that through real actions.
class JobBoard {
  constructor(options = {}) {
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
    this.jobs = new Map();
    this.reservations = new Map();
    this.events = [];
    this.nextJob = 1;
    this.nextReservation = 1;
    this.defaultTtlMs = Number(options.defaultTtlMs) > 0 ? Number(options.defaultTtlMs) : 30000;
    this.stats = { created: 0, completed: 0, failed: 0, cancelled: 0, expired: 0, blocked: 0 };
  }
  _event(type, data = {}) { this.events.push({ type, at: this.now(), ...data }); if (this.events.length > 500) this.events.shift(); }
  _copy(j) { return j ? JSON.parse(JSON.stringify(j)) : null; }
  get(id) { return this._copy(this.jobs.get(String(id))); }
  list() { return [...this.jobs.values()].map((j) => this._copy(j)); }
  addJob({ id, type, label, params = {}, priority = 0, deps = [], plan = null } = {}) {
    const key = id !== undefined ? String(id) : 'job-' + this.nextJob++;
    if (typeof id === 'undefined') { /* sequential id reserved above */ }
    if (!key || this.jobs.has(key) || typeof type !== 'string' || !type || !params || typeof params !== 'object' || Array.isArray(params)) return null;
    const job = { id: key, type, label: typeof label === 'string' ? label.slice(0, 100) : type, params: JSON.parse(JSON.stringify(params)),
      priority: Number.isFinite(Number(priority)) ? Number(priority) : 0, deps: Array.isArray(deps) ? deps.map(String) : [], planId: plan,
      status: 'pending', reason: null, assignee: null, runId: null, attempts: 0, progress: null,
      createdAt: this.now(), readyAt: null, claimedAt: null, startedAt: null, endedAt: null,
      leaseExpiresAt: null, result: null, reservationIds: [] };
    this.jobs.set(key, job); this.stats.created++;
    this._event('job:created', { jobId: key, type });
    this.refresh();
    return this._copy(job);
  }
  refresh() {
    const now = this.now();
    for (const [rid, r] of [...this.reservations.entries()]) {
      if (r.active && now >= r.expiresAt) {
        r.active = false; r.expiredAt = now; this.stats.expired++;
        const j = this.jobs.get(r.jobId);
        if (j && (j.status === 'claimed' || j.status === 'running')) {
          j.status = 'ready'; j.assignee = null; j.reason = 'reservation_expired'; j.claimedAt = null; j.leaseExpiresAt = null;
          this._event('reservation:expired', { jobId: j.id, reservationId: rid });
        } else if (j && (j.status === 'pending' || j.status === 'ready') && j.reservationIds.length && !j.reservationIds.some((id) => this.reservations.get(id)?.active)) {
          j.status = 'blocked'; j.reason = 'reservation_expired';
        }
      }
    }
    for (const j of this.jobs.values()) {
      if (j.status === 'claimed' && j.leaseExpiresAt !== null && now >= j.leaseExpiresAt) {
        j.status = 'ready'; j.reason = 'worker_lease_expired'; j.assignee = null; j.claimedAt = null; j.leaseExpiresAt = null;
        this._event('job:lease_expired', { jobId: j.id });
      }
      if (j.status === 'pending') {
        const depJobs = j.deps.map((id) => this.jobs.get(id));
        if (depJobs.some((d) => d && ['failed', 'cancelled', 'blocked'].includes(d.status))) { j.status = 'blocked'; j.reason = 'dependency_failed'; }
        else if (depJobs.every((d) => d && d.status === 'done')) { j.status = 'ready'; j.readyAt = now; j.reason = null; }
      }
    }
    return this;
  }
  // Claim the highest-priority ready job whose dependency graph is satisfied.
  claimNext(workerId, { types = null, plan = null, ttlMs = this.defaultTtlMs, now = this.now() } = {}) {
    this.refresh();
    const candidates = [...this.jobs.values()].filter((j) => j.status === 'ready' && (!types || types.includes(j.type)) && (!plan || j.planId === plan))
      .sort((a, b) => b.priority - a.priority || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    const job = candidates[0]; if (!job) return null;
    job.status = 'claimed'; job.assignee = String(workerId); job.claimedAt = now; job.leaseExpiresAt = now + Math.max(1, Number(ttlMs) || this.defaultTtlMs); job.reason = null; job.attempts++;
    this._event('job:claimed', { jobId: job.id, workerId: job.assignee });
    return this._copy(job);
  }
  start(jobId, workerId, runId = null) {
    this.refresh(); const j = this.jobs.get(String(jobId));
    if (!j || j.status !== 'claimed' || j.assignee !== String(workerId)) return false;
    j.status = 'running'; j.startedAt = this.now(); j.runId = runId; this._event('job:started', { jobId: j.id, workerId: j.assignee, runId }); return true;
  }
  renew(jobId, ttlMs = this.defaultTtlMs) {
    this.refresh(); const j = this.jobs.get(String(jobId)); if (!j || ['done', 'failed', 'cancelled', 'blocked'].includes(j.status)) return false;
    const now = this.now(), ttl = Math.max(1, Number(ttlMs) || this.defaultTtlMs);
    // Pending/ready jobs with dependencies or waiting for a worker keep their
    // reserved sources alive too; only claimed/running jobs carry a lease.
    if (j.status === 'claimed' || j.status === 'running') j.leaseExpiresAt = now + ttl;
    for (const rid of j.reservationIds) { const r = this.reservations.get(rid); if (r && r.active) r.expiresAt = now + ttl; }
    return true;
  }
  reserve({ jobId, kind, key, quantity = 1, ttlMs = this.defaultTtlMs } = {}) {
    this.refresh(); const j = this.jobs.get(String(jobId)); if (!j || ['done', 'failed', 'cancelled', 'blocked'].includes(j.status)) return null;
    if (!kind || key === undefined || key === null || !(Number(quantity) > 0)) return null;
    const k = String(key), q = Number(quantity), now = this.now();
    for (const r of this.reservations.values()) if (r.active && r.kind === kind && r.key === k) return null;
    const r = { id: 'res-' + this.nextReservation++, jobId: j.id, kind, key: k, quantity: q, createdAt: now, expiresAt: now + Math.max(1, Number(ttlMs) || this.defaultTtlMs), active: true };
    this.reservations.set(r.id, r); j.reservationIds.push(r.id); this._event('reservation:created', { jobId: j.id, reservationId: r.id, kind, key: k, quantity: q });
    return { ...r };
  }
  releaseReservations(jobId) { let n = 0; const now = this.now(); for (const r of this.reservations.values()) if (r.jobId === String(jobId) && r.active) { r.active = false; r.releasedAt = now; n++; } return n; }
  _end(jobId, status, reason = null, result = null) {
    this.refresh(); const j = this.jobs.get(String(jobId)); if (!j || ['done', 'failed', 'cancelled', 'blocked'].includes(j.status)) return null;
    j.status = status; j.reason = reason; j.endedAt = this.now(); j.result = result === undefined ? null : JSON.parse(JSON.stringify(result)); this.releaseReservations(j.id);
    if (status === 'done') this.stats.completed++; else if (status === 'failed') this.stats.failed++; else if (status === 'cancelled') this.stats.cancelled++; else if (status === 'blocked') this.stats.blocked++;
    this._event('job:' + status, { jobId: j.id, workerId: j.assignee, reason });
    this.refresh(); return this._copy(j);
  }
  complete(jobId, result = null) { return this._end(jobId, 'done', null, result); }
  fail(jobId, reason = 'failed', result = null) { return this._end(jobId, 'failed', reason, result); }
  cancel(jobId, reason = 'cancelled') { return this._end(jobId, 'cancelled', reason); }
  block(jobId, reason = 'blocked') { return this._end(jobId, 'blocked', reason); }
  progress(jobId, progress) { const j = this.jobs.get(String(jobId)); if (!j || j.status !== 'running') return false; j.progress = progress && typeof progress === 'object' ? JSON.parse(JSON.stringify(progress)) : null; return true; }
  activeReservations() { this.refresh(); return [...this.reservations.values()].filter((r) => r.active).map((r) => ({ ...r })); }
  snapshot() {
    this.refresh();
    return { jobs: this.list(), reservations: this.activeReservations(), stats: { ...this.stats }, counts: this.list().reduce((a, j) => { a[j.status] = (a[j.status] || 0) + 1; return a; }, {}) };
  }
}
module.exports = { JobBoard };
