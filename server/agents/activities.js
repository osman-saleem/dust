'use strict';
const { polygonDistance } = require('./actions');
// Slice A of the post-navigation bot work: one shared activity/movement layer.
//
// This module does not replace WorkerRunner, tactics or missions. It gives them
// one place that owns movement for each bot and lets the runtime tick the
// layered navigator exactly once. Worker/tactical state remains authoritative
// for what the bot is trying to do; paths, door leases and reachable approach
// points are derived from the real room state on demand.
class AgentActivityRuntime {
  constructor(runtime) {
    this.runtime = runtime;
    this.room = runtime.room;
    // Explicit opt-in so legacy arena probes that never enable the shared
    // navigator keep their old no_navigation failure contract.
    this.enabled = false;
    this.stats = { ticks: 0, tacticalTicks: 0, workerTicks: 0, movesRequested: 0, approachPlans: 0, approachFailures: 0 };
  }

  enable() {
    this.enabled = true;
    this.runtime.legacyArena = false;
    return this;
  }

  disableForLegacyArena() {
    this.enabled = false;
    this.runtime.legacyArena = true;
  }

  reset() {
    this.stats = { ticks: 0, tacticalTicks: 0, workerTicks: 0, movesRequested: 0, approachPlans: 0, approachFailures: 0 };
  }

  shared() { return this.enabled === true; }
  walker() { return this.runtime.terrainWalker; }

  requestMove(rec, goal, options = {}) {
    if (!this.enabled || !rec) return { ok: false, reason: 'shared_activities_off' };
    const res = this.walker().walk(rec.id, goal, options);
    if (res.ok) this.stats.movesRequested++;
    return res;
  }

  cancelMove(botId, reason = 'activity_stopped') {
    return this.walker().cancel(String(botId), reason);
  }

  // Called once per living, grounded, non-busy bot in shared mode. The new
  // layered walker advances first; controllers then observe its result and may
  // start the next move/action. No controller calls tickBot on the walker.
  tickBot(rec, now, elapsed) {
    if (!this.enabled) return false;
    this.stats.ticks++;
    const id = rec.id;
    this.walker().tickBot(rec, elapsed);
    if (this.runtime.defense && this.runtime.defense.tickBot(rec, now, elapsed)) return true;
    if (this.runtime.tactics && this.runtime.tactics.tickBot(rec, now, elapsed)) {
      this.stats.tacticalTicks++;
      return true;
    }
    if (this.runtime.worker && this.runtime.worker.tickBot(rec, elapsed)) {
      this.stats.workerTicks++;
      return true;
    }
    if (this.walker().isWalking(id)) return true;
    return false;
  }

  // Find a reachable standing point for an interaction. The old WorkerRunner
  // chose these against the small arena mesh. In shared mode candidates are
  // tested by the real layered navigator at the intended surface height.
  chooseApproach(rec, targetX, targetZ, actionPoint, reach, standoff, standY, options = {}) {
    this.stats.approachPlans++;
    const p = rec.player, room = this.room;
    const world = typeof room.getNavWorld === 'function' ? room.getNavWorld() : null;
    if (!world) { this.stats.approachFailures++; return { ok: false, reason: 'no_navigation' }; }
    const overlay = typeof room.getTerrainObstacleOverlay === 'function' ? room.getTerrainObstacleOverlay() : null;
    const reservedDoorUids = this.walker()._reservedDoorsFor(rec.id);
    const start = { x: p.x, y: p.y, z: p.z };
    // Optional caller predicate: a candidate working stance is only usable if
    // it is physically allowed by the interaction (e.g. a container inside a
    // walled room requires an interior stance, never one outside the wall).
    const acceptGoal = typeof options.acceptGoal === 'function' ? options.acceptGoal : null;
    let best = null, diagnostic = null;
    for (const ring of [0, 0.65, 1.3]) {
      const beforeRing = best;
      const r = standoff + ring;
      for (let i = 0; i < 12; i++) {
        const a = i * Math.PI / 6;
        const gx = targetX + Math.cos(a) * r, gz = targetZ + Math.sin(a) * r;
        const spec = { x: gx, z: gz };
        if (Number.isFinite(Number(standY))) spec.y = Number(standY);
        const path = world.findPath(start, spec, { overlay, botId: rec.id, reservedDoorUids, ...(options.autoDoors === false ? { autoDoors: false } : {}) });
        if (!path.ok) { if (!diagnostic) diagnostic = path; continue; }
        const end = path.goal || spec;
        if (acceptGoal && !acceptGoal({ x: Number(end.x), y: Number(end.y), z: Number(end.z) })) {
          if (!diagnostic) diagnostic = { reason: 'stance_not_inside' };
          continue;
        }
        // A planned goal is only usable if the real body actually fits there:
        // the navigator can snap a goal onto a nearby node that grazes a
        // closed door or wall clearance. Such a stance must be rejected here
        // (pick the next ring/angle) instead of walking into a collision loop.
        if (world && typeof world.resolveBody === 'function' && Number.isFinite(Number(end.x)) && Number.isFinite(Number(end.z))) {
          const fit = world.resolveBody(Number(end.x), Number(end.z), Number(end.y !== undefined ? end.y : p.y), { radius: 0.25 });
          if (fit && fit.hit) { if (!diagnostic) diagnostic = { reason: 'goal_body_collision' }; continue; }
        }
        // A working stance must be on the intended surface. The navigator
        // accepts a nearby surface height within its 0.35 m goal tolerance;
        // for physical work (standing on a foundation/floor, not on the
        // terrain 0.3 m below it) require the actual resolved y to match.
        if (Number.isFinite(Number(standY)) && Number.isFinite(Number(end.y)) && Math.abs(Number(end.y) - Number(standY)) > 0.06) {
          if (!diagnostic) diagnostic = { reason: 'wrong_surface_height', wantedY: Number(standY), gotY: Number(end.y) };
          continue;
        }
        // The navigator may snap a request to a nearby node on the same
        // surface. Keep the returned working stance close to the requested
        // ring: a goal snapped far inward would violate the caller's standoff
        // (for example standing inside the furniture footprint it is placing).
        const ringError = Math.abs(Math.hypot(end.x - targetX, end.z - targetZ) - r);
        if (ringError > 0.28) {
          if (!diagnostic) diagnostic = { reason: 'stance_ring_snap', wantedRing: r, gotDistance: Math.hypot(end.x - targetX, end.z - targetZ) };
          continue;
        }
        if (Array.isArray(options.avoidPoly) && polygonDistance(end.x, end.z, options.avoidPoly) < (Number.isFinite(Number(options.avoidMargin)) ? Number(options.avoidMargin) : 0.3)) {
          if (!diagnostic) diagnostic = { reason: 'stance_in_build_footprint' };
          continue;
        }
        if (Math.hypot(end.x - targetX, end.z - targetZ) > reach - 0.04) continue;
        let score = path.cost + ring * 0.5;
        const agentRadius = 0.25;
        for (const q of room.world.players.values()) {
          if (!q || q.id === rec.id || q.alive === false) continue;
          if (Math.abs((q.y || 0) - p.y) > 2.1) continue;
          const gap = Math.hypot(gx - q.x, gz - q.z) - (agentRadius + 0.42 + 0.15);
          if (gap < 0) score += 50 + (-gap) * 20;
        }
        if (!best || score < best.score) best = { score, goal: { x: Number(end.x), z: Number(end.z), ...(Number.isFinite(Number(end.y)) ? { y: Number(end.y) } : {}), ...(end.level !== undefined ? { level: end.level } : {}) }, path, ring };
      }
      // An inner ring is always preferred. No need to explore more expensive
      // outer candidates once this ring produced at least one reachable stance.
      if (best && best !== beforeRing) break;
    }
    if (!best) { this.stats.approachFailures++; return { ok: false, reason: diagnostic && diagnostic.reason || 'no_approach', blockedGates: diagnostic && diagnostic.blockedGates || [] }; }
    return { ok: true, goal: best.goal, pathCost: best.path.cost, ring: best.ring, snapped: Math.hypot(best.goal.x - targetX, best.goal.z - targetZ) };
  }

  // Read-only progress used by chat commands and the temporary demo command.
  describe(botId, now = Date.now()) {
    const id = String(botId), rec = this.runtime.get(id);
    if (!rec) return null;
    const p = rec.player;
    const walk = this.walker().get(id);
    const workerCtx = this.runtime.worker.active.get(id) || null;
    const workerRun = workerCtx ? workerCtx.run : this.runtime.worker.lastByBot.get(id) || null;
    const worker = workerRun ? this.runtime.worker._summary(workerRun, workerCtx) : null;
    const tactic = this.runtime.tactics ? this.runtime.tactics.get(id) : null;
    const walking = this.walker().isWalking(id);
    const tacticalOwns = !!(tactic && (tactic.orderedNav || tactic.pausedWorker || tactic.defending || (tactic.status && tactic.status !== 'idle')));
    let activity;
    if (tacticalOwns) {
      activity = { kind: 'tactical', label: 'Tactical response', status: tactic.status, targetId: tactic.targetId || null, defending: !!tactic.defending,
        pausedWork: !!tactic.pausedWorker, order: tactic.order };
    } else if (worker && workerCtx) {
      activity = { kind: 'work', label: worker.name || 'Work', status: worker.status, reason: worker.reason || null, runId: worker.runId,
        stepIndex: worker.stepIndex, stepCount: worker.stepCount, stepType: worker.stepType, stepLabel: worker.stepLabel || null, current: worker.current, total: worker.total,
        interruptions: worker.interruptions || 0 };
    } else if (walking) {
      activity = { kind: 'walk', label: 'Walk to a point', status: 'moving', reason: null };
    } else if (tactic) {
      activity = { kind: 'tactical-ready', label: 'Armed and watching', status: tactic.status, order: tactic.order };
    } else {
      const idle = this.runtime.idle ? this.runtime.idle.describe(id) : null;
      const label = idle && idle.status === 'going_home' ? 'Returning home' : (idle && idle.status === 'at_home' ? 'At home' : 'Idle');
      activity = { kind: 'idle', label, status: 'idle', reason: idle && idle.status === 'cooldown' ? (idle.reason || 'home_unreachable') : null,
        ...(idle ? { idle: { status: idle.status, homeKind: idle.homeKind, runId: idle.runId } } : {}) };
    }
    const lease = walk && Array.isArray(walk.gates) ? walk.gates.find((g) => g.stage !== 'done') || null : null;
    const liveLease = lease ? this.walker().doorLease(lease.uid) : null;
    return {
      botId: id, name: p.name, position: [p.x, p.y, p.z], moving: !!p.moving, speed: p.speed || 0,
      activity, movement: walking ? {
        status: walk.status, phase: walk.phase, goal: walk.goal, index: walk.index, waypoints: walk.waypoints.length || 0,
        gates: walk.gateCount || 0, gateWaitUid: walk.gateWaitUid || null, doorQueueMs: Math.round(walk.doorQueueMs || 0),
        struct: !!walk.structureAware, replans: walk.replans || 0, doorPolicy: walk.doorPolicy || 'close',
        leaseUid: lease ? lease.uid : null, leaseHolder: liveLease ? liveLease.botId : null,
      } : null,
      activeDoorLease: liveLease, legacyArena: this.runtime.legacyArena === true, shared: this.enabled, at: now,
    };
  }
}

module.exports = { AgentActivityRuntime };
