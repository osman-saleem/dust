'use strict';
const { polygonDistance } = require('./actions');
// Approach planning tuning. Stance candidates stay the same 12 bearings x 3
// rings, but they are tried nearest-to-the-bot first and the search stops as
// soon as a good stance is found instead of always paying for all 12 A*
// queries per ring. The path memo is scoped to one NavWorld instance + one
// scenery overlay (both are immutable between structure/overlay revisions) and
// expires after 6 simulated seconds, so repeated retries of the same stance
// are free while the structure/overlay world is unchanged.
const APPROACH_RINGS = [0, 0.65, 1.3];
const APPROACH_ANGLES = 12;
const APPROACH_RING_TOL = 0.28;
const APPROACH_MAX_FREE_TRIES = 2;
const APPROACH_GOOD_DETOUR = 1.2;
const APPROACH_GOOD_SLACK = 1.5;
const APPROACH_PATH_TTL_MS = 6000;
const APPROACH_PATH_CACHE_MAX = 1024;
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
    this.stats = { ticks: 0, tacticalTicks: 0, workerTicks: 0, movesRequested: 0, approachPlans: 0, approachFailures: 0, approachPathCalls: 0, approachPathHits: 0 };
    this._approachPathCache = null;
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
    this.stats = { ticks: 0, tacticalTicks: 0, workerTicks: 0, movesRequested: 0, approachPlans: 0, approachFailures: 0, approachPathCalls: 0, approachPathHits: 0 };
    this._approachPathCache = null;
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
  //
  // The 12 bearings around each standoff ring are visited nearest-to-the-bot
  // first. A stance already occupied by another body is only used as a
  // fallback (the old +50 crowding penalty made free stances always win, so
  // this preserves the preference without planning paths for occupied sides).
  // The first valid unoccupied stance is used when it is already a near
  // straight walk; otherwise up to APPROACH_MAX_FREE_TRIES valid stances are
  // compared by the old score (path cost + ring + crowding). An inner ring is
  // still always preferred over outer rings, and every candidate still has to
  // pass the exact same acceptGoal / body-fit / surface / ring-snap / avoidPoly
  // / reach checks as before. Rings are only skipped when even the maximum
  // inward goal snap cannot satisfy reach.
  chooseApproach(rec, targetX, targetZ, actionPoint, reach, standoff, standY, options = {}) {
    this.stats.approachPlans++;
    const p = rec.player, room = this.room;
    const world = typeof room.getNavWorld === 'function' ? room.getNavWorld() : null;
    if (!world) { this.stats.approachFailures++; return { ok: false, reason: 'no_navigation' }; }
    const overlay = typeof room.getTerrainObstacleOverlay === 'function' ? room.getTerrainObstacleOverlay() : null;
    const reservedDoorUids = this.walker()._reservedDoorsFor(rec.id);
    let start = { x: p.x, y: p.y, z: p.z };
    // Optional caller predicate: a candidate working stance is only usable if
    // it is physically allowed by the interaction (e.g. a container inside a
    // walled room requires an interior stance, never one outside the wall).
    const acceptGoal = typeof options.acceptGoal === 'function' ? options.acceptGoal : null;
    const avoidPoly = Array.isArray(options.avoidPoly) ? options.avoidPoly : null;
    const avoidMargin = Number.isFinite(Number(options.avoidMargin)) ? Number(options.avoidMargin) : 0.3;
    const autoDoors = options.autoDoors !== false;
    const standYValue = Number(standY);
    const requireSurface = Number.isFinite(standYValue);
    // ---- short-lived, world/overlay-scoped path memo ----------------------
    // A new NavWorld is built by room.getNavWorld() whenever build/deployable
    // membership or door passability changes, and a new overlay whenever the
    // scenery catalog revision changes; key on those identities so a cached
    // route can never outlive the geometry it was planned against. The query
    // key also covers botId/autoDoors/reservedDoors and the exact start, goal
    // and standY, i.e. every input world.findPath reads.
    const nowMs = Date.now();
    const overlayRevision = overlay ? overlay.revision : 0;
    let cache = this._approachPathCache;
    if (!cache || cache.world !== world || cache.overlay !== overlay || cache.worldRevision !== world.revision || cache.overlayRevision !== overlayRevision) {
      cache = this._approachPathCache = { world, overlay, worldRevision: world.revision, overlayRevision, entries: new Map() };
    }
    const entries = cache.entries;
    const reservedKey = reservedDoorUids && reservedDoorUids.size ? [...reservedDoorUids].sort().join(',') : '';
    // Prefer NavWorld's door-passability signature over the raw bot id: crews
    // whose doors do not distinguish them can share routes for identical
    // starts/stances. Fall back to a per-bot key for minimal stub worlds.
    const doorSig = typeof world.doorSignature === 'function' ? world.doorSignature(rec.id, autoDoors, reservedDoorUids) : null;
    const keyPrefix = (doorSig !== null ? 'd:' + doorSig : 'b:' + rec.id + '|' + (autoDoors ? '1' : '0') + (reservedKey ? '|' + reservedKey : '')) + '|';
    let queryKey = keyPrefix + p.x + ',' + p.y + ',' + p.z + '|';
    const pathOptions = { overlay, botId: rec.id, reservedDoorUids, ...(autoDoors ? {} : { autoDoors: false }), ...(requireSurface ? { requireGoalY: standYValue } : {}) };
    let escapedStart = false;
    const pathAt = (gx, gz) => {
      const key = queryKey + gx + ',' + gz + ',' + (requireSurface ? standYValue : '');
      const hit = entries.get(key);
      if (hit) {
        if (nowMs - hit.at <= APPROACH_PATH_TTL_MS) { this.stats.approachPathHits++; return hit.path; }
        entries.delete(key);
      }
      const spec = { x: gx, z: gz };
      if (requireSurface) spec.y = standYValue;
      this.stats.approachPathCalls++;
      let path = world.findPath(start, spec, pathOptions);
      // WorkerRunner approaches bypass TerrainWalker's doorway recovery. A bot
      // that just hung a door or stepped onto a threshold can sit a few
      // centimetres off the layered graph/overlay, making every plan fail
      // start_blocked (the old 3x3 packed shed looped 598 failed furnace
      // collects this way). Escape once to the nearest real same-storey free
      // node, exactly like TerrainWalker._plan's recovery, then keep planning
      // from there. This never teleports the body; it only picks the planning
      // origin the worker will first walk from.
      if (!path.ok && !escapedStart && (path.reason === 'start_blocked' || path.reason === 'start_not_walkable') && typeof world.nearestFreeLocalPoint === 'function') {
        escapedStart = true;
        try {
          // nearestFreeLocalPoint returns null when there is no scenery overlay;
          // pass an empty overlay so doorway-threshold recovery also works on a
          // clean map (the 3x3 shed probe has no scenery overlay at its door).
          const escOverlay = overlay || { count: 0, circles: [], cells: new Map(), revision: 0 };
          const esc = world.nearestFreeLocalPoint(start, { overlay: escOverlay, botId: rec.id, maxRadius: 3 });
          if (esc && Number.isFinite(Number(esc.x)) && Number.isFinite(Number(esc.z))) {
            start = { x: Number(esc.x), y: Number.isFinite(Number(esc.y)) ? Number(esc.y) : p.y, z: Number(esc.z) };
            queryKey = keyPrefix + start.x + ',' + start.y + ',' + start.z + '|';
            this.stats.approachStartEscapes = (this.stats.approachStartEscapes || 0) + 1;
            path = world.findPath(start, spec, pathOptions);
          }
        } catch (e) { /* keep the original failure */ }
      }
      entries.set(key, { at: nowMs, path });
      if (entries.size > APPROACH_PATH_CACHE_MAX) entries.delete(entries.keys().next().value);
      return path;
    };
    // ---- stance bearings, nearest to the bot first ------------------------
    const ANGLE = Math.PI * 2 / APPROACH_ANGLES;
    const baseIndex = Math.round(Math.atan2(p.z - targetZ, p.x - targetX) / ANGLE);
    const angleOrder = [];
    for (let k = 0; k < APPROACH_ANGLES; k++) {
      const offset = k === 0 ? 0 : (k % 2 === 1 ? (k + 1) / 2 : -(k / 2));
      angleOrder.push(((baseIndex + offset) % APPROACH_ANGLES + APPROACH_ANGLES) % APPROACH_ANGLES);
    }
    const reachLimit = Number.isFinite(Number(reach)) ? Number(reach) - 0.04 : Infinity;
    const agentRadius = 0.25;
    const players = room.world.players;
    const finish = (b) => ({ ok: true, goal: b.goal, pathCost: b.path.cost, ring: b.ring, snapped: Math.hypot(b.goal.x - targetX, b.goal.z - targetZ) });
    let best = null, diagnostic = null;
    for (const ring of APPROACH_RINGS) {
      const beforeRing = best;
      const r = standoff + ring;
      // A goal snapped to the same ring can sit at most 0.28 m closer to the
      // target than the requested ring; if even that is outside reach, no
      // stance of this ring can be used.
      if (r - APPROACH_RING_TOL > reachLimit + 1e-9) continue;
      let freeTries = 0;
      for (let pass = 0; pass < 2; pass++) {
        // Pass 0: stance points no other living body occupies. Pass 1: crowded
        // fallback only when pass 0 produced no valid stance in this ring.
        if (pass === 1 && best && best !== beforeRing) break;
        for (const idx of angleOrder) {
          const a = idx * ANGLE;
          const gx = targetX + Math.cos(a) * r, gz = targetZ + Math.sin(a) * r;
          let crowdPenalty = 0;
          for (const q of players.values()) {
            if (!q || q.id === rec.id || q.alive === false) continue;
            if (Math.abs((q.y || 0) - p.y) > 2.1) continue;
            const gap = Math.hypot(gx - q.x, gz - q.z) - (agentRadius + 0.42 + 0.15);
            if (gap < 0) crowdPenalty += 50 + (-gap) * 20;
          }
          if (pass === 0 ? crowdPenalty > 0 : crowdPenalty <= 0) continue;
          const path = pathAt(gx, gz);
          if (!path.ok) {
            if (!diagnostic) diagnostic = path.reason === 'goal_surface_mismatch' ? { reason: 'wrong_surface_height', wantedY: standYValue } : path;
            continue;
          }
          const end = path.goal || { x: gx, z: gz, ...(requireSurface ? { y: standYValue } : {}) };
          if (acceptGoal && !acceptGoal({ x: Number(end.x), y: Number(end.y), z: Number(end.z) })) {
            if (!diagnostic) diagnostic = { reason: 'stance_not_inside' };
            continue;
          }
          // A planned goal is only usable if the real body actually fits there:
          // the navigator can snap a goal onto a nearby node that grazes a
          // closed door or wall clearance. Such a stance must be rejected here
          // (pick the next ring/angle) instead of walking into a collision loop.
          if (world && typeof world.resolveBody === 'function' && Number.isFinite(Number(end.x)) && Number.isFinite(Number(end.z))) {
            const fit = world.resolveBody(Number(end.x), Number(end.z), Number(end.y !== undefined ? end.y : p.y), { radius: agentRadius });
            if (fit && fit.hit) { if (!diagnostic) diagnostic = { reason: 'goal_body_collision' }; continue; }
          }
          // A working stance must be on the intended surface. The navigator
          // accepts a nearby surface height within its 0.35 m goal tolerance;
          // for physical work (standing on a foundation/floor, not on the
          // terrain 0.3 m below it) require the actual resolved y to match.
          if (requireSurface && Number.isFinite(Number(end.y)) && Math.abs(Number(end.y) - standYValue) > 0.06) {
            if (!diagnostic) diagnostic = { reason: 'wrong_surface_height', wantedY: standYValue, gotY: Number(end.y) };
            continue;
          }
          // The navigator may snap a request to a nearby node on the same
          // surface. Keep the returned working stance close to the requested
          // ring: a goal snapped far inward would violate the caller's standoff
          // (for example standing inside the furniture footprint it is placing).
          const ringError = Math.abs(Math.hypot(end.x - targetX, end.z - targetZ) - r);
          if (ringError > APPROACH_RING_TOL) {
            if (!diagnostic) diagnostic = { reason: 'stance_ring_snap', wantedRing: r, gotDistance: Math.hypot(end.x - targetX, end.z - targetZ) };
            continue;
          }
          if (avoidPoly && polygonDistance(end.x, end.z, avoidPoly) < avoidMargin) {
            if (!diagnostic) diagnostic = { reason: 'stance_in_build_footprint' };
            continue;
          }
          if (Math.hypot(end.x - targetX, end.z - targetZ) > reachLimit) continue;
          const score = path.cost + ring * 0.5 + crowdPenalty;
          const goal = { x: Number(end.x), z: Number(end.z), ...(Number.isFinite(Number(end.y)) ? { y: Number(end.y) } : {}), ...(end.level !== undefined ? { level: end.level } : {}) };
          if (!best || score < best.score) best = { score, goal, path, ring };
          if (pass === 0) {
            freeTries++;
            // The preferred stance already walks a near-straight route: no need
            // to compare more angles. Otherwise compare up to a few valid ones.
            const straight = Math.hypot(best.goal.x - p.x, best.goal.z - p.z);
            if (best.path.cost <= straight * APPROACH_GOOD_DETOUR + APPROACH_GOOD_SLACK) return finish(best);
            if (freeTries >= APPROACH_MAX_FREE_TRIES) break;
          } else {
            // Crowded fallback: the first valid occupied stance is enough.
            break;
          }
        }
        if (pass === 0 && best && best !== beforeRing) break;
      }
      // An inner ring is always preferred. No need to explore more expensive
      // outer candidates once this ring produced at least one reachable stance.
      if (best && best !== beforeRing) break;
    }
    if (!best) { this.stats.approachFailures++; return { ok: false, reason: diagnostic && diagnostic.reason || 'no_approach', blockedGates: diagnostic && diagnostic.blockedGates || [] }; }
    return finish(best);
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
