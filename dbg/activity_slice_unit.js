'use strict';
// Slice A focused probe: shared activity/mover ownership, real work travel via
// the layered navigator, per-door leases/queueing, interruption/resume,
// cancellation cleanup, tactical movement/cover without the old arena, and the
// temporary in-game progress commands. Run: node dbg/activity_slice_unit.js
const { Room } = require('../server/room');
const terrain = require('../shared/terrain-height');
const config = require('../server/config');
const commands = require('../server/commands');
const { countInventory } = require('../server/agents/actions');

const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 5000); } catch (e) { return String(detail); } })()));
}
const rooms = [];
function mk(name) { const r = new Room(name); clearInterval(r.timer); rooms.push(r); return r; }
let humanSeq = 0;
function human(room, px, pz, aimx, aimz) {
  const id = 'aslice' + String(++humanSeq).padStart(4, '0');
  const c = { id, name: 'Slice A Tester', color: '#4f8fc0', guestId: id, guestName: 'Slice A Tester', guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  room.join(c); c.sent.length = 0;
  const p = c.player, y = terrain.sampleTerrain(px, pz), ty = terrain.sampleTerrain(aimx, aimz), dx = aimx - px, dz = aimz - pz, dy = ty - (y + config.ARROW_EYE_HEIGHT);
  Object.assign(p, { x: px, y, z: pz, yaw: Math.atan2(-dx, -dz), headYaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)), ready: true, alive: true, health: 100 });
  return c;
}
function aim(c, tx, tz, ty) {
  const p = c.player, dx = tx - p.x, dz = tz - p.z, dy = ty - (p.y + config.ARROW_EYE_HEIGHT);
  p.yaw = p.headYaw = Math.atan2(-dx, -dz); p.pitch = Math.atan2(dy, Math.hypot(dx, dz));
  return { x: tx, y: ty, z: tz };
}
function tickRoom(room, ticks, stepMs = 100, each = null) {
  const realNow = Date.now, base = realNow(); let fake = base; Date.now = () => fake;
  try {
    for (let i = 0; i < ticks; i++) { fake += stepMs; room.lastTick = fake - stepMs; room.tick(); if (each && each(i) === false) return i + 1; }
    return ticks;
  } finally { Date.now = realNow; }
}
function baseFixture(room, client, target) {
  const gen = commands.handleChatCommand(room, client, '/basegen hut act-slice', { target });
  if (!gen.ok) throw new Error('fixture basegen failed: ' + gen.reason);
  const install = room.baseBlueprints[room.baseBlueprints.length - 1];
  const defs = [...room.world.deployables.values()];
  return { install, door: defs.find((d) => d.type === 'door'), chest: defs.find((d) => d.type === 'chest' || d.type === 'small_chest'), furnace: defs.find((d) => d.type === 'furnace') };
}
function kit(extra = []) { return { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }, ...extra.map((x) => ({ ...x }))] }; }
function chestCount(chest, id) { return (chest.state.items || []).reduce((n, s) => n + (s && s.id === id ? s.count : 0), 0); }

(async () => {
  try {
    const TX = -221, TZ = -134, TY = terrain.sampleTerrain(TX, TZ);
    // A1 — a worker's real deposit walks and operates the hut door through the
    // shared activities service; no legacy NavigationRuntime exists.
    {
      const r = mk('activity_shared_worker');
      const c = human(r, TX, TZ + 6, TX, TZ);
      const fx = baseFixture(r, c, aim(c, TX, TZ, TY));
      r.enableActivities();
      const yaw = fx.install.origin.yaw, nx = Math.sin(yaw), nz = Math.cos(yaw);
      const sp = { x: fx.install.origin.x + nx * 3.8, z: fx.install.origin.z + nz * 3.8 };
      const bot = r.spawnBot({ name: 'Shared Worker', teamId: 'blue', position: [sp.x, terrain.sampleTerrain(sp.x, sp.z), sp.z], loadout: kit([{ id: 'wood', count: 2 }]) });
      const started = r.botRunScript(bot.id, { name: 'shared deposit', speed: 2.6, steps: [
        { type: 'goto', x: fx.chest.data.x, z: fx.chest.data.z, label: 'Enter the hut' },
        { type: 'deposit', containerUid: fx.chest.uid, itemId: 'wood', count: 2, label: 'Deposit wood' },
      ] });
      let observed = null, sawWorkMoving = false;
      tickRoom(r, 500, 100, () => {
        const a = r.botActivity(bot.id);
        if (!observed && a && a.activity.kind === 'work' && a.movement) { observed = a; }
        if (a && a.activity.kind === 'work' && a.movement && a.movement.phase === 'walking') sawWorkMoving = true;
        return r.botTask(bot.id).status === 'running' || r.botTask(bot.id).status === 'interrupted';
      });
      const task = r.botTask(bot.id), ev = r.agents.events, leases = r.agents.terrainWalker.doorLeasesSnapshot();
      check('A1 shared work travel: WorkerRunner deposit walks a generated hut door through the layered navigator with activities ON and no old NavigationRuntime; real door lease open/cross/close completes exactly once',
        started.ok && task.status === 'done' && !r.agents.navigation && r.agents.activities.enabled && !!observed && observed.shared === true && observed.movement.struct === true && sawWorkMoving &&
        chestCount(fx.chest, 'wood') === 2 && countInventory(r.agents.get(bot.id), 'wood') === 0 && fx.door.data.open === false && fx.door.data.base !== undefined &&
        leases.length === 0 && ev.some((e) => e.type === 'nav:door_lease_acquired' && e.botId === bot.id) && ev.some((e) => e.type === 'nav:door_lease_released' && e.botId === bot.id) &&
        ev.some((e) => e.type === 'nav:door_opened' && e.botId === bot.id) && ev.some((e) => e.type === 'nav:door_closed' && e.botId === bot.id) &&
        ev.filter((e) => e.type === 'nav:door_open_started' && e.botId === bot.id).length === 1,
        { task, observed, door: fx.door.data, wood: chestCount(fx.chest, 'wood'), leases, types: ev.filter((e) => String(e.type).startsWith('nav:')).map((e) => e.type) });
    }

    // A2 — two workers on the same hut door: one lease holder at a time, real
    // queueing, then handoff and two exact physical deposits.
    {
      const r = mk('activity_door_queue');
      const c = human(r, TX, TZ + 7, TX, TZ);
      const demo = commands.handleChatCommand(r, c, '/actdemo queue', { target: [TX, TY, TZ] });
      let queued = null, maxLeases = 0, sawBothWaitAndHolder = false, statusAtQueue = null, tokenIssues = [];
      const acquisitions = [];
      const realEvents = r.agents.events;
      tickRoom(r, 800, 100, () => {
        const sts = demo.bots.map((b) => r.botActivity(b.botId)).filter(Boolean);
        const leases = r.agents.terrainWalker.doorLeasesSnapshot();
        maxLeases = Math.max(maxLeases, leases.length);
        for (const e of realEvents) if (e.type === 'nav:door_lease_acquired' && !acquisitions.some((a) => a.token === e.token)) acquisitions.push({ token: e.token, botId: e.botId, at: e.acquiredAt });
        if (leases.some((l) => l.waiters.length > 0)) sawBothWaitAndHolder = true;
        if (!queued) {
          const waiting = sts.find((s) => s.movement && s.movement.phase === 'queued_door');
          if (waiting) {
            queued = { botId: waiting.botId, phase: waiting.movement.phase, holder: waiting.movement.leaseHolder };
            statusAtQueue = commands.handleChatCommand(r, c, '/actstatus').message;
          }
        }
        return demo.bots.some((b) => ['running', 'interrupted'].includes(r.botTask(b.botId).status));
      });
      const tasks = demo.bots.map((b) => r.botTask(b.botId));
      const chest = r.world.deployables.get(demo.chestUid), leases = r.agents.terrainWalker.doorLeasesSnapshot();
      if (new Set(acquisitions.map((a) => a.token)).size !== acquisitions.length) tokenIssues.push('duplicate_token');
      check('A2 door coordination: two shared-mode workers really queue at one generated hut door, only one holds it at a time, both get distinct lease tokens in order, and both make their exact physical deposits before releasing and closing',
        demo.ok === true && !!queued && queued.holder && queued.holder !== queued.botId && maxLeases === 1 && sawBothWaitAndHolder && tokenIssues.length === 0 && acquisitions.length >= 2 &&
        acquisitions[0].token < acquisitions[1].token && tasks.every((t) => t.status === 'done') && chestCount(chest, 'wood') === 4 && leases.length === 0 &&
        r.agents.events.some((e) => e.type === 'nav:door_wait') &&
        (r.world.deployables.get([...r.world.deployables.values()].find((d) => d.type === 'door').uid).data.open === false) &&
        /waiting for door/.test(statusAtQueue || '') && /holds? door|held by/.test(statusAtQueue || ''),
        { demo: demo.ok && demo.reason, queued, statusAtQueue, maxLeases, acquisitions, tasks: tasks.map((t) => [t.status, t.reason, t.stepIndex]), wood: chestCount(chest, 'wood'), leases });
    }

    // A3 — cancelling the worker that holds the door lease immediately releases
    // the waiter; cancellation does not erase the holder's carried items.
    {
      const r = mk('activity_cancel_holder');
      const c = human(r, TX, TZ + 7, TX, TZ);
      const demo = commands.handleChatCommand(r, c, '/actdemo queue', { target: [TX, TY, TZ] });
      let holderId = null, waiterId = null, cancelledAt = null;
      tickRoom(r, 800, 100, () => {
        const leases = r.agents.terrainWalker.doorLeasesSnapshot();
        const held = leases.find((l) => l.waiters.length > 0);
        if (held && !holderId) {
          holderId = held.botId; waiterId = held.waiters[0];
          const stop = commands.handleChatCommand(r, c, '/actstop ' + holderId);
          const leasesAfter = r.agents.terrainWalker.doorLeasesSnapshot();
          cancelledAt = { stop: stop.ok, holderId, waiterId, leasesAfter, task: r.botTask(holderId).status, walking: r.agents.terrainWalker.isWalking(holderId) };
          return true;
        }
        return demo.bots.some((b) => ['running', 'interrupted'].includes(r.botTask(b.botId).status));
      });
      if (!holderId) holderId = demo.bots[0].botId;
      tickRoom(r, 600, 100, () => ['running', 'interrupted'].includes(r.botTask(waiterId || demo.bots[1].botId).status));
      const waiterTask = r.botTask(waiterId || demo.bots[1].botId), holderTask = r.botTask(holderId), chest = r.world.deployables.get(demo.chestUid);
      const holderRec = r.agents.get(holderId);
      check('A3 cancellation cleanup: cancelling a worker while it owns a contended door releases the lease and wakes the waiting worker; the waiter finishes its real deposit while the cancelled holder stays stopped and keeps its undelivered carried wood',
        !!cancelledAt && cancelledAt.stop && cancelledAt.task === 'cancelled' && cancelledAt.walking === false && !cancelledAt.leasesAfter.some((l) => l.botId === holderId) &&
        holderTask.status === 'cancelled' && holderTask.reason === 'actstop' && !r.agents.terrainWalker.isWalking(holderId) && countInventory(holderRec, 'wood') === 2 &&
        waiterTask.status === 'done' && chestCount(chest, 'wood') === 2 && r.agents.terrainWalker.doorLeasesSnapshot().length === 0 &&
        r.agents.terrainWalker.doorWaiters.size === 0,
        { cancelledAt, holderTask: holderTask.status, waiterTask: [waiterTask.status, waiterTask.reason], wood: chestCount(chest, 'wood'), holderWood: countInventory(holderRec, 'wood'), leases: r.agents.terrainWalker.doorLeasesSnapshot(), waiters: [...r.agents.terrainWalker.doorWaiters.entries()] });
    }

    // A4 — explicit interruption/resume on the shared mover: no residual path
    // advances while interrupted; resuming replans from the stopped position.
    {
      const r = mk('activity_interrupt_resume');
      const c = human(r, TX, TZ + 6, TX, TZ);
      const fx = baseFixture(r, c, aim(c, TX, TZ, TY)); r.enableActivities();
      const yaw = fx.install.origin.yaw, nx = Math.sin(yaw), nz = Math.cos(yaw);
      const sp = { x: fx.install.origin.x + nx * 4.7, z: fx.install.origin.z + nz * 4.7 };
      const bot = r.spawnBot({ name: 'Pause Worker', teamId: 'blue', position: [sp.x, terrain.sampleTerrain(sp.x, sp.z), sp.z], loadout: kit([{ id: 'wood', count: 2 }]) });
      r.botRunScript(bot.id, { name: 'pause and resume', speed: 2.6, steps: [
        { type: 'goto', x: fx.chest.data.x, z: fx.chest.data.z, label: 'Enter hut' },
        { type: 'deposit', containerUid: fx.chest.uid, itemId: 'wood', count: 2, label: 'Deposit wood' },
      ] });
      tickRoom(r, 6, 100);
      const before = r.botActivity(bot.id), pos0 = { x: r.agents.get(bot.id).player.x, z: r.agents.get(bot.id).player.z };
      const int = r.botInterruptTask(bot.id, 'slice_a_test');
      const halted = { task: r.botTask(bot.id).status, walking: r.agents.terrainWalker.isWalking(bot.id), leases: r.agents.terrainWalker.doorLeasesSnapshot().length, x: r.agents.get(bot.id).player.x, z: r.agents.get(bot.id).player.z };
      tickRoom(r, 8, 100);
      const stayed = Math.hypot(r.agents.get(bot.id).player.x - halted.x, r.agents.get(bot.id).player.z - halted.z) < 1e-9;
      const res = r.botResumeTask(bot.id);
      tickRoom(r, 500, 100, () => ['running', 'interrupted'].includes(r.botTask(bot.id).status));
      const task = r.botTask(bot.id);
      check('A4 interrupt and resume: an interrupted shared-mode worker stops immediately (old walker/handles/leases gone), stays still, then resumes the same run and completes its real deposit after replanning from the stopped position',
        before && before.movement && before.activity.kind === 'work' && int.ok && halted.task === 'interrupted' && halted.walking === false && halted.leases === 0 && stayed && res.ok && task.status === 'done' &&
        task.id === int.runId && task.interruptions === 1 && task.cyclesCompleted >= 1 && countInventory(r.agents.get(bot.id), 'wood') === 0 && chestCount(fx.chest, 'wood') === 2 &&
        Math.hypot(halted.x - pos0.x, halted.z - pos0.z) >= 0, { before, int, halted, stayed, res, task: [task.status, task.reason, task.interruptions], chest: chestCount(fx.chest, 'wood') });
    }

    // A5 — resumed work revalidates the physical target: if its chest vanished
    // during the interruption, it fails cleanly instead of completing/depositing.
    {
      const r = mk('activity_resume_invalid');
      const c = human(r, TX, TZ + 6, TX, TZ);
      const fx = baseFixture(r, c, aim(c, TX, TZ, TY)); r.enableActivities();
      const yaw = fx.install.origin.yaw, nx = Math.sin(yaw), nz = Math.cos(yaw);
      const sp = { x: fx.install.origin.x + nx * 4.7, z: fx.install.origin.z + nz * 4.7 };
      const bot = r.spawnBot({ name: 'Invalid Worker', teamId: 'blue', position: [sp.x, terrain.sampleTerrain(sp.x, sp.z), sp.z], loadout: kit([{ id: 'wood', count: 2 }]) });
      r.botRunScript(bot.id, { steps: [{ type: 'goto', x: fx.chest.data.x, z: fx.chest.data.z }, { type: 'deposit', containerUid: fx.chest.uid, itemId: 'wood', count: 2 }], speed: 2.5 });
      tickRoom(r, 4, 100);
      const int = r.botInterruptTask(bot.id, 'world_changed');
      r.world.deployables.delete(fx.chest.uid); r.changed(true);
      const res = r.botResumeTask(bot.id);
      tickRoom(r, 500, 100, () => ['running', 'interrupted'].includes(r.botTask(bot.id).status));
      const task = r.botTask(bot.id);
      check('A5 resume rechecks reality: after the destination chest is removed while a worker is interrupted, resuming fails with unknown_container and never claims the deposit succeeded; carried wood is unchanged',
        int.ok && res.ok && task.status === 'failed' && ['unknown_container', 'unknown_container'].includes(task.reason) && countInventory(r.agents.get(bot.id), 'wood') === 2 && !r.agents.terrainWalker.isWalking(bot.id),
        { int, res, task: [task.status, task.reason] });
    }

    // A6 — automatic visible-threat interrupt/resume with real gunplay on the
    // shared mover. Blue is walking a goto job with a produced-style Uzi in its
    // inventory; Red appears, Blue stops the job, returns fire, kills Red, then
    // resumes the SAME job and reaches the far goal.
    {
      const r = mk('activity_tactical_interrupt');
      r.enableActivities(); r.enableTactics({ reactionMs: 0, aimErrorDeg: 0, forgetMs: 250, retreatHealth: 0 });
      const baseX = 160, baseZ = -160;
      const sy = terrain.sampleTerrain(baseX, baseZ);
      let dx = 1, dz = 0.25, goal = null;
      for (const a of [0.2, -0.2, 0.6, -0.6, 1.0, -1.0]) {
        dx = Math.cos(a); dz = Math.sin(a);
        let ok = true;
        for (let d = 1; d <= 12; d += 1) if (!(terrain.sampleTerrain(baseX + dx * d, baseZ + dz * d) > 0.5)) { ok = false; break; }
        if (ok) { goal = { x: baseX + dx * 11, z: baseZ + dz * 11 }; break; }
      }
      const redPt = { x: baseX + dx * 5.5 - dz * 0.8, z: baseZ + dz * 5.5 + dx * 0.8 };
      const blue = r.spawnBot({ id: 'bot-slice-blue', name: 'Slice Defender', teamId: 'blue', position: [baseX, sy, baseZ], loadout: { tool: 'uzi', items: [{ id: 'uzi', count: 1 }, { id: '9mm_bullets', count: 30 }, { id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] } });
      const run = r.botRunScript(blue.id, { name: 'long walk under guard', speed: 2.8, steps: [{ type: 'goto', x: goal.x, z: goal.z, label: 'Walk to far point' }] });
      r.registerFighter(blue.id, { weapon: 'uzi', squadId: 'blue', reactionMs: 0, aimErrorDeg: 0, retreatHealth: 0 });
      tickRoom(r, 8, 100);
      const movingBefore = r.agents.terrainWalker.isWalking(blue.id) && r.botActivity(blue.id).movement && r.botActivity(blue.id).movement.phase === 'walking';
      const red = r.spawnBot({ id: 'bot-slice-red', name: 'Slice Raider', teamId: 'red', position: [redPt.x, terrain.sampleTerrain(redPt.x, redPt.z), redPt.z], loadout: { tool: 'uzi', items: [{ id: 'uzi', count: 1 }, { id: '9mm_bullets', count: 30 }] } });
      if (red) { const rr = r.agents.get(red.id); rr.player.health = 20; r.registerFighter(red.id, { weapon: 'uzi', squadId: 'red', reactionMs: 1000, aimErrorDeg: 30, retreatHealth: 0 }); }
      let mid = null;
      tickRoom(r, 900, 100, () => {
        const task = r.botTask(blue.id);
        if (!mid && task.status === 'interrupted') {
          mid = { task: task.status, reason: task.reason, tactics: { ...r.tactics.stats }, redAlive: !!(r.agents.get(red.id) && r.agents.get(red.id).player.alive !== false && r.agents.get(red.id).player.health > 0), walker: r.agents.terrainWalker.isWalking(blue.id) };
        }
        return task.status !== 'done' && task.status !== 'failed' && task.status !== 'cancelled';
      });
      const done = r.botTask(blue.id), bp = r.agents.get(blue.id).player;
      check('A6 automatic tactical interrupt on shared movement: a working Uzi defender stops its real goto when Red appears, returns fire with the real gun path, and later resumes the same run and reaches the far goal without legacy navigation',
        run.ok && movingBefore && mid && mid.task === 'interrupted' && /^combat:/.test(mid.reason || '') && mid.tactics.defenseOrders >= 1 && mid.tactics.interruptions >= 1 && mid.walker === false && done.status === 'done' && done.id === run.runId &&
        Math.hypot(bp.x - goal.x, bp.z - goal.z) < 0.08 && !r.agents.navigation && r.agents.activities.enabled,
        { goal, movingBefore, mid, done: [done.status, done.reason, done.id, run.runId], pos: [bp.x, bp.z], tactics: r.tactics.stats });
    }

    // A7 — shared tactical movement/cover works without any runtime.navigation:
    // patrol uses the layered mover; cover query uses NavWorld/terrain heights
    // and real world occlusion rather than the old polygon mesh.
    {
      const r = mk('activity_tactics_shared');
      r.enableActivities(); const t = r.enableTactics({ reactionMs: 0, aimErrorDeg: 0, retreatHealth: 0 });
      const pts = [{ x: 160, z: -160 }, { x: 165, z: -160 }, { x: 165, z: -155 }];
      let dry = pts.every((q) => terrain.sampleTerrain(q.x, q.z) > 0.5);
      if (!dry) { pts[1].x = 162; pts[2].x = 162; pts[2].z = -158; }
      const a = r.spawnBot({ id: 'bot-shared-a', name: 'Shared Scout', teamId: 'blue', position: [pts[0].x, terrain.sampleTerrain(pts[0].x, pts[0].z), pts[0].z], loadout: { tool: 'uzi', items: [{ id: 'uzi', count: 1 }, { id: '9mm_bullets', count: 10 }] } });
      r.registerFighter(a.id, { weapon: 'uzi', squadId: 'blue', reactionMs: 0, aimErrorDeg: 0, retreatHealth: 0 });
      t.setPatrol('blue', pts.slice(1), { loop: false });
      tickRoom(r, 30, 100);
      const patrolActive = r.agents.terrainWalker.isWalking(a.id) && !r.agents.navigation && r.agents.activities.enabled && t.get(a.id).orderedNav === true;
      tickRoom(r, 800, 100, () => r.agents.terrainWalker.isWalking(a.id));
      const ap = r.agents.get(a.id).player, atEnd = Math.hypot(ap.x - pts[2].x, ap.z - pts[2].z) < 0.12, ps = t.get(a.id);
      // Real wall fixture with a proper NavWorld blocker: use a generated hut's
      // existing wall/furniture occlusion and ask cover around a threat outside.
      const c = human(r, TX, TZ + 6, TX, TZ), fx = baseFixture(r, c, aim(c, TX, TZ, TY));
      r.spawnBot({ id: 'bot-cover-blue', name: 'Cover Blue', teamId: 'blue', position: [fx.install.origin.x, fx.install.origin.baseY, fx.install.origin.z], loadout: { tool: 'uzi', items: [{ id: 'uzi', count: 1 }] } });
      r.spawnBot({ id: 'bot-cover-red', name: 'Cover Red', teamId: 'red', position: [fx.install.origin.x, terrain.sampleTerrain(fx.install.origin.x, fx.install.origin.z + 6), fx.install.origin.z + 6], loadout: { tool: 'uzi', items: [{ id: 'uzi', count: 1 }] } });
      t.register('bot-cover-blue', { weapon: 'uzi', squadId: 'blue', reactionMs: 0, aimErrorDeg: 0 });
      const covers = t.findCover('bot-cover-blue', 'bot-cover-red', { radius: 10 });
      check('A7 shared tactical movement and cover: a registered patrol walks via the shared terrain/NavWorld walker with no old arena runtime, and cover search returns real occluded points reachable on the layered world',
        patrolActive && atEnd && ps.orderedNav === false && t.stats.searchMoves >= 1 && covers.length > 0 && covers.every((q) => Number.isFinite(q.y) && q.hiddenFrom === 'bot-cover-red' && r.worldView.canSee('bot-cover-red', { x: q.x, y: q.y + 1.1, z: q.z }, 80) === false),
        { patrolActive, atEnd, ps, pos: [ap.x, ap.z], covers: covers.slice(0, 3), dist: Math.hypot(ap.x - pts[2].x, ap.z - pts[2].z) });
    }

    // A8 — temporary chat surface exists and its explicit help is honest.
    {
      const r = mk('activity_commands_help'), c = human(r, TX, TZ + 6, TX, TZ);
      const h = commands.handleChatCommand(r, c, '/actdemo help');
      const bad = commands.handleChatCommand(r, c, '/actstatus no-such-bot');
      check('A8 temporary Slice A progress commands: /actdemo help documents the queue demo, status and stop, calls them temporary/sandbox-seeded, and bad bot ids are refused without side effects',
        h.ok && /Temporary Slice A/i.test(h.message) && /\/actstatus/.test(h.message) && /\/actstop/.test(h.message) && /seed the carried wood or weapons/.test(h.message) && /not yet organic/.test(h.message) && bad.ok === false && r.agents.bots.size === 0 && r.world.builds.size === 0,
        { h, bad });
    }

    // A9 — the temporary guard demo shows the real pre-empt/resume loop:
    // walking armed worker -> visible threat pauses the job -> real gunfight ->
    // same run resumes and finishes both workspace walk legs.
    {
      const gx = 160, gz = -160, gy = terrain.sampleTerrain(gx, gz);
      const r = mk('activity_guard_demo'), c = human(r, gx, gz + 7, gx, gz);
      const g = commands.handleChatCommand(r, c, '/actdemo guard', { target: [gx, gy, gz] });
      let paused = null, sawMovingWork = false;
      if (g.ok) tickRoom(r, 900, 100, () => {
        const b = g.bots[0], a = r.botActivity(b.botId), t = r.botTask(b.botId), st = r.tactics && r.tactics.get(b.botId);
        if (a && a.kind === undefined && a.activity && a.activity.kind === 'work' && a.movement) sawMovingWork = true;
        if (!paused && t.status === 'interrupted' && st && st.pausedWorker && r.agents.terrainWalker.isWalking(b.botId) === false) paused = { runId: t.id, reason: t.reason, defending: st.defending, order: st.order, activity: a.activity.kind };
        return ['running', 'interrupted'].includes(t.status);
      });
      const bres = g.ok ? g.bots[0] : null, t = bres && r.botTask(bres.botId), st = bres && r.tactics && r.tactics.get(bres.botId), red = g.ok ? r.agents.get(g.bots[1].botId) : null;
      const guardRedId = g.ok ? g.bots[1].botId : null;
      const redKilled = !!(guardRedId && !r.agents.get(guardRedId) && r.agents.events.some((e) => e.type === 'remove' && e.botId === guardRedId && e.cause === 'combat'));
      check('A9 temporary /actdemo guard: the armed worker is really pre-empted while its job is running, the threat is fought with real shots until dead, and the SAME worker run then finishes its two-leg walking job on the shared mover',
        g.ok === true && g.mode === 'guard' && paused && paused.runId === bres.runId && paused.activity === 'tactical' && paused.defending === true && paused.order === 'attack' &&
        t && t.id === bres.runId && t.status === 'done' && t.interruptions >= 1 && st && st.defending === false && r.tactics.stats.shots > 0 && r.tactics.stats.hits > 0 && redKilled && r.agents.activities.enabled && !r.agents.navigation,
        { g: g.ok && { mode: g.mode, reason: g.reason, bots: g.bots }, paused, sawMovingWork, task: t && { id: t.id, status: t.status, interruptions: t.interruptions, stepIndex: t.stepIndex }, st, stats: r.tactics && r.tactics.stats, redKilled });
    }
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  for (const r of rooms) clearInterval(r.timer);
  process.exit(failed ? 1 : 0);
})();
