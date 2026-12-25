'use strict';
// Phase 4 interruptible worker runner, deterministic Room clock only.
// Run from repository root: node dbg/worker_unit.js
const { Room } = require('../server/room');
const config = require('../server/config');
const rules = require('../shared/game-rules');
const { countInventory } = require('../server/agents/actions');

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(detail); } })()));
}
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const rooms = [];
const flat = () => 0;
const TICK = 0.05;
function tick(r, dt = TICK) { r.agents.tick(0, dt); }
function chestRecord(uid, x, z) {
  return { uid, owner: 'fixture', nid: 1, type: 'chest', data: { hostNid: 1, x, z, base: 0, yaw: 0, supportType: 'foundation_sq' }, updatedAt: Date.now(), state: { items: new Array(config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows).fill(null) } };
}
function boot(name, opts = {}) {
  const r = new Room(name); clearInterval(r.timer); rooms.push(r);
  r.messages = []; r.broadcast = (m) => { r.messages.push(m); };
  if (opts.nav !== false) r.enableNavigation({ bounds: opts.bounds || { minX: -15, maxX: 15, minZ: -12, maxZ: 12 }, cell: opts.cell || 1, heightAt: opts.heightAt || flat, agentRadius: 0.36, maxSlope: 1, obstacles: opts.obstacles || [] });
  r.enableWorldView({ heightAt: opts.heightAt || flat, perceptionRange: 48, resources: opts.resources || [], trees: opts.trees || [] });
  if (opts.chest !== null) r.world.deployables.set('chest-yard', chestRecord('chest-yard', opts.chestX === undefined ? 6 : opts.chestX, opts.chestZ === undefined ? 0 : opts.chestZ));
  return r;
}
const workerKit = { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] };
function standard(name, hits = 4) {
  const r = boot(name, { resources: [{ id: 'stone-101', type: 'stone', x: -4, z: 2, radius: 0.66 }] });
  r.spawnBot({ id: 'bot-worker', name: 'Worker', teamId: 'blue', position: [-10, 0, 0], loadout: workerKit });
  // Task-4 sprint baseline: this blocked loop asserts the original exact
  // walking-speed timing (247 ticks, maxStep <= 2.4*TICK, 0.1 m state steps).
  // Pin this fixture's worker to exactly 20% hunger (at the threshold => walk
  // at the configured 2.4 m/s). Sprinting bots are covered by
  // dbg/bot_sprint_unit.js; the remaining worker_unit cases still run at the
  // default 100% hunger and exercise worker actions while sprinting.
  r.agents.get('bot-worker').player.hunger = 20;
  const steps = { name: 'Stone run', speed: 2.4, steps: [
    { type: 'equip', tool: 'pickaxe', label: 'Ready pickaxe' },
    { type: 'gather', resourceId: 'stone-101', hits, label: 'Mine stone' },
    { type: 'goto', point: [5, 0, 1.5], label: 'Return to yard' },
    { type: 'deposit', containerUid: 'chest-yard', itemId: 'stone', label: 'Store stone' },
  ] };
  return { r, steps };
}
function finish(r, id, max = 2000, each) {
  let t = 0;
  while (t < max) {
    const state = r.botTask(id);
    if (!state || state.status !== 'running') break;
    r.agents.tick(0, TICK); t++;
    if (each) each(t);
  }
  return { ticks: t, task: r.botTask(id) };
}
const stepTypes = (task) => task.steps.map((s) => s.type + ':' + s.status);

(async () => {
  try {
    // ---------------- complete real gather -> return -> deposit ----------------
    const { r, steps } = standard('worker_unit_loop');
    const rec = r.agents.get('bot-worker'), p = rec.player;
    check('a spawned worker starts with real tools and empty stone inventory; the runner accepts a validated ordered script',
      countInventory(rec, 'pickaxe') === 1 && countInventory(rec, 'axe') === 1 && countInventory(rec, 'stone') === 0 && rec.player.tool === 'axe' && r.world.drops.size === 0,
      rec.inventory.filter(Boolean));
    const started = r.botRunScript('bot-worker', steps);
    check('Room.botRunScript starts a transient named run with pending typed steps and returns its stable run id/status',
      started.ok && started.runId === 'worker-1' && started.botId === 'bot-worker' && started.status === 'running' && started.name === 'Stone run' && started.steps === 4 && started.repeats === 1 && r.agents.worker.isRunning('bot-worker') && r.botTask('bot-worker').steps.every((s) => s.status === 'pending'),
      { started, task: r.botTask('bot-worker') });
    let maxStep = 0, movedTicks = 0, swingSamples = 0, sawMoving = false, sawGatherHeld = false, last = { x: p.x, z: p.z };
    const loop = finish(r, 'bot-worker', 2000, (t) => {
      const d = Math.hypot(p.x - last.x, p.z - last.z); maxStep = Math.max(maxStep, d); if (d > 1e-8) movedTicks++; last = { x: p.x, z: p.z };
      if (p.swing && p.swing.tool === 'pickaxe') swingSamples++;
      if (p.moving) sawMoving = true;
      if (r.botTask('bot-worker').stepIndex === 1 && r.agents.actions.isBusy('bot-worker') && p.tool === 'pickaxe') sawGatherHeld = true;
    });
    const task = loop.task, chest = r.world.deployables.get('chest-yard'), node = r.world.resources.get('stone-101');
    check('the scripted loop completes on the Room clock: equip -> four real pickaxe hits -> navigated return -> real chest deposit',
      task.status === 'done' && task.reason === null && task.cyclesCompleted === 1 && task.stepIndex === 4 && task.startedAt > 0 && task.endedAt >= task.startedAt && loop.ticks === 247 &&
      stepTypes(task).join(',') === 'equip:done,gather:done,goto:done,deposit:done' && task.steps.every((s) => s.attempts === 1 && s.reason === null && s.startedAt > 0 && s.endedAt >= s.startedAt),
      { ticks: loop.ticks, task, loop });
    check('the gathered result is physically authoritative: four hits consume real node health/hits, the bot temporarily carries 285 stone, then returns to the yard and ends with zero stone',
      task.steps[1].result.resourceId === 'stone-101' && task.steps[1].result.hits === 4 && task.steps[1].result.gained.stone === 285 && task.steps[1].result.depleted === false &&
      node.health === 10 && node.hitsTaken === 4 && node.alive === true && countInventory(rec, 'stone') === 0 && p.tool === 'pickaxe' && countInventory(rec, 'pickaxe') === 1 && countInventory(rec, 'axe') === 1,
      { result: task.steps[1].result, node, inv: rec.inventory.filter(Boolean) });
    const chestItems = chest.state.items.filter(Boolean);
    check('the deposit lands in the actual chest slot array exactly once: 285 stone, no other item, no drop or duplication (285 = gathered = stored; bot holds 0)',
      task.steps[3].result.direction === 'deposit' && task.steps[3].result.count === 285 && task.steps[3].result.itemId === 'stone' && task.steps[3].result.uid === 'chest-yard' && task.result.cycles === 1 && task.result.steps === 4 && task.result.lastResult.count === 285 &&
      chestItems.length === 1 && chestItems[0].id === 'stone' && chestItems[0].count === 285 && r.world.drops.size === 0 && task.steps[2].result.x === 5 && task.steps[2].result.y === 0 && task.steps[2].result.z === 1.5 && near(p.x, 5) && near(p.z, 1.5) && near(p.y, 0),
      { chest: chestItems, deposit: task.steps[3].result, goto: task.steps[2].result, pos: [p.x, p.y, p.z] });
    check('the runner never teleports the body or fabricates an action: actual walk steps are bounded by speed*dt, moving state is replicated, swings come from action runtime and pickaxe is actually held during gather',
      maxStep <= 2.4 * TICK + 1e-7 && maxStep > 0.1 && movedTicks > 100 && sawMoving && sawGatherHeld && swingSamples > 10 && task.steps[0].result.tool === 'pickaxe' &&
      r.messages.filter((m) => m.t === 'player:state' && m.state.moving === true).length > 50 && r.agents.actions.get('bot-worker').type === 'deposit' && r.agents.actions.get('bot-worker').status === 'done',
      { maxStep, movedTicks, swingSamples, sawMoving, sawGatherHeld });
    const hits = r.messages.filter((m) => m.t === 'resource:hit'), chestSets = r.messages.filter((m) => m.t === 'chest:set');
    check('ordinary replicated world messages are the only mutations: exactly four resource:hit from the worker with descending real health, then one chest:set with the final physical contents',
      hits.length === 4 && hits.every((m) => m.by === 'bot-worker' && m.id === 'stone-101' && m.alive === true) && hits.map((m) => m.health).join(',') === '13,12,11,10' && hits.map((m) => m.hitsTaken).join(',') === '1,2,3,4' &&
      chestSets.length === 1 && chestSets[0].by === 'bot-worker' && chestSets[0].uid === 'chest-yard' && chestSets[0].items.filter(Boolean).length === 1 && chestSets[0].items.filter(Boolean)[0].count === 285,
      { hits: hits.map((m) => [m.health, m.hitsTaken]), chestSets });
    check('Room clock telemetry keeps planned/arrived routes and action/worker lifecycle events; derived runs/steps live only in memory and never become durable bot or room-save keys',
      r.agents.navigation.stats.planned === 2 && r.agents.navigation.stats.arrived === 2 && r.agents.worker.stats.started === 1 && r.agents.worker.stats.completed === 1 && r.agents.worker.stats.stepsDone === 4 && r.agents.worker.stats.actions === 6 && r.agents.worker.stats.navs === 2 &&
      ['worker:started', 'worker:step_started', 'worker:step_done', 'worker:completed', 'action:start', 'action:done', 'nav:planned', 'nav:arrived'].every((type) => r.agents.events.some((e) => e.type === type)) &&
      !Object.keys(r.exportState().agents).includes('worker') && !Object.keys(r.exportState().agents).includes('worldView') && !JSON.stringify(r.exportState().agents).includes('worker-1'),
      { nav: r.agents.navigation.stats, worker: r.agents.worker.stats, eventTypes: [...new Set(r.agents.events.map((e) => e.type))] });
    const returned = r.botTask('bot-worker'); returned.status = 'tampered'; returned.steps[0].status = 'tampered'; const freshTask = r.botTask('bot-worker');
    check('botTask() returns a detached public snapshot; callers cannot mutate the runner state through it', freshTask.status === 'done' && freshTask.steps[0].status === 'done', freshTask);
    check('the finished bot stops moving and becomes available to the next script instead of resuming an old fixed route',
      !p.moving && p.speed === 0 && r.agents.actions.isBusy('bot-worker') === false && r.agents.navigation.isNavigating('bot-worker') === false && r.agents.worker.isActive('bot-worker') === false, { moving: p.moving, speed: p.speed });

    // ---------------- input validation and failure clarity ----------------
    const invalid = [
      [[], 'bad_steps'], [[{ type: 'dance' }], 'bad_step'], [[{ type: 'goto', x: 'nope', z: 1 }], 'bad_goto'], [[{ type: 'equip', tool: 'laser' }], 'bad_equip'],
      [[{ type: 'gather', resourceId: 'stone-1', hits: 0 }], 'bad_gather'], [[{ type: 'deposit', uid: 'chest-yard', itemId: 'stone', count: 0 }], 'bad_deposit_count'], [[{ type: 'openDoor' }], 'bad_open_door'], [[{ type: 'action', action: 'fly' }], 'bad_action_step'],
    ];
    const invalids = invalid.map(([list, reason]) => { const res = r.botRunScript('bot-worker', list); return res.ok === false && res.reason === reason; });
    const badRepeat = r.botRunScript('bot-worker', steps.steps, { repeats: 0 });
    check('malformed scripts, unsupported steps, bad goto/equip/gather/deposit/door/action args and invalid repeats are rejected before changing worker state or consuming a run id',
      invalids.every(Boolean) && badRepeat.ok === false && badRepeat.reason === 'bad_repeats' && r.agents.worker.stats.started === 1 && r.botTask('bot-worker').id === 'worker-1' && !r.agents.worker.isActive('bot-worker'), { invalids, badRepeat });
    check('script variants are normalized: a bare plan array works and plan.options/name are accepted without mutating the caller input',
      (() => {
        const raw = [{ type: 'goto', point: [4, 0, -2], label: 'step' }, { type: 'goto', x: 4.2, z: -2.1 }];
        const rawJson = JSON.stringify(raw), s = r.botRunScript('bot-worker', raw, { name: 'Two steps', speed: 3 });
        const okStart = s.ok && s.name === 'Two steps' && s.steps === 2;
        let t = 0; while (t++ < 500 && r.botTask('bot-worker').status === 'running') tick(r);
        const done = r.botTask('bot-worker');
        return okStart && JSON.stringify(raw) === rawJson && done.status === 'done' && done.id === 'worker-2' && done.speed === 3 && near(p.x, 4.2, 0.02) && near(p.z, -2.1, 0.02) && done.steps.every((x) => x.status === 'done' && x.attempts === 1);
      })(), r.botTask('bot-worker'));
    // Built-but-missing tools / no navigation / missing target are terminal with explicit reasons.
    const f = boot('worker_unit_failures', { nav: false, resources: [{ id: 'stone-102', type: 'stone', x: -4, z: 2 }, { id: 'stone-103', type: 'stone', x: 2, z: 2 }, { id: 'stone-104', type: 'stone', x: 2, z: -2 }], chest: 8 });
    f.spawnBot({ id: 'bot-wrongtool', name: 'Wrong Tool', teamId: 'blue', position: [-9, 0, 0], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
    f.botRunScript('bot-wrongtool', [{ type: 'gather', resourceId: 'stone-102', hits: 1 }]); tick(f);
    const wt = f.botTask('bot-wrongtool'), wtRec = f.agents.get('bot-wrongtool');
    check('gather without a held pickaxe fails immediately and terminally with wrong_tool, leaves the node untouched and never tries to move the body',
      wt.status === 'failed' && wt.reason === 'wrong_tool' && wt.steps[0].status === 'failed' && wt.steps[0].result && wt.steps[0].result.expected === 'pickaxe' && wt.steps[0].result.held === 'axe' &&
      f.world.resources.get('stone-102').health === rules.RESOURCE_NODE_HITS && f.world.resources.get('stone-102').hitsTaken === 0 && wtRec.player.x === -9 && f.agents.worker.isActive('bot-wrongtool') === false, { wt, node: f.world.resources.get('stone-102') });
    f.spawnBot({ id: 'bot-nonav', name: 'No Nav', teamId: 'blue', position: [-9, 0, 0], loadout: { ...workerKit, tool: 'pickaxe' } });
    f.botRunScript('bot-nonav', [{ type: 'gather', resourceId: 'stone-102', hits: 1 }]);
    let nonavTicks = 0; while (nonavTicks++ < 5 && f.botTask('bot-nonav').status === 'running') tick(f);
    const nonav = f.botTask('bot-nonav');
    check('a target outside arm reach without an installed navigation runtime fails promptly with no_navigation instead of hanging or teleporting', nonav.status === 'failed' && nonav.reason === 'no_navigation' && f.agents.get('bot-nonav').player.x === -9 && f.agents.get('bot-nonav').inventory.filter((s) => s && s.id === 'stone').length === 0, nonav);
    f.spawnBot({ id: 'bot-unknownres', name: 'Unknown Node', teamId: 'blue', position: [-9, 0, 0], loadout: workerKit });
    f.botRunScript('bot-unknownres', [{ type: 'gather', resourceId: 'stone-999', hits: 1 }]); tick(f);
    const unknown = f.botTask('bot-unknownres');
    check('a script naming a resource absent from the registered world catalog fails with unknown_resource without mutation', unknown.status === 'failed' && unknown.reason === 'unknown_resource' && !f.world.resources.has('stone-999'), unknown);

    // ---------------- node disappears while approaching, mid-gather, or depletes from own hit ----------------
    const g = standard('worker_unit_disappear');
    g.steps.steps[1].hits = 3;
    g.r.botRunScript('bot-worker', g.steps);
    let gTicks = 0; while (gTicks++ < 100 && !g.r.agents.navigation.isNavigating('bot-worker') && g.r.botTask('bot-worker').status === 'running') tick(g.r);
    const pGone = g.r.agents.get('bot-worker').player;
    const movingBefore = g.r.agents.navigation.isNavigating('bot-worker');
    g.r.world.resources.set('stone-101', { health: 0, hitsTaken: rules.RESOURCE_NODE_HITS, alive: false, type: 'stone' });
    tick(g.r);
    const goneApproach = g.r.botTask('bot-worker');
    check('a node that disappears while the worker is walking is noticed on the next tick: navigation is cancelled, the run fails target_gone promptly, and no hit is fabricated',
      movingBefore && goneApproach.status === 'failed' && goneApproach.reason === 'target_gone' && goneApproach.stepIndex === 1 && goneApproach.steps[1].status === 'failed' && !g.r.agents.navigation.isNavigating('bot-worker') && !pGone.moving && pGone.speed === 0 && countInventory(g.r.agents.get('bot-worker'), 'stone') === 0 && g.r.messages.filter((m) => m.t === 'resource:hit').length === 0,
      { movingBefore, goneApproach, pos: [pGone.x, pGone.z], hits: g.r.messages.filter((m) => m.t === 'resource:hit') });
    // In reach + first hit succeeds, then external depletion before the next swing.
    const m = boot('worker_unit_midgone', { resources: [{ id: 'stone-105', type: 'stone', x: 2, z: 2 }], chest: 8 });
    m.spawnBot({ id: 'bot-mid', name: 'Mid', teamId: 'blue', position: [2, 0, 0], loadout: { ...workerKit, tool: 'pickaxe' } });
    m.botRunScript('bot-mid', [{ type: 'gather', resourceId: 'stone-105', hits: 3 }]);
    let midTicks = 0; while (midTicks++ < 200 && m.botTask('bot-mid').status === 'running' && !(m.world.resources.get('stone-105')?.hitsTaken >= 1)) tick(m);
    const afterFirst = { ...(m.world.resources.get('stone-105') || {}), stone: countInventory(m.agents.get('bot-mid'), 'stone') };
    // Let the first action finish recovery, then remove the real node externally.
    while (midTicks++ < 200 && m.agents.actions.isBusy('bot-mid')) tick(m);
    m.world.resources.set('stone-105', { ...m.world.resources.get('stone-105'), health: 0, alive: false, hitsTaken: rules.RESOURCE_NODE_HITS });
    let afterGoneTicks = 0; while (afterGoneTicks++ < 5 && m.botTask('bot-mid').status === 'running') tick(m);
    const midGone = m.botTask('bot-mid'), midRec = m.agents.get('bot-mid');
    check('a node that disappears after one successful hit fails on the next decision with target_gone; only the physically completed hit remains in inventory and no extra hit occurs',
      afterFirst.hitsTaken === 1 && afterFirst.stone === 71 && midGone.status === 'failed' && midGone.reason === 'target_gone' && midGone.stepIndex === 0 && m.messages.filter((x) => x.t === 'resource:hit').length === 1 &&
      countInventory(midRec, 'stone') === 71 && midGone.steps[0].status === 'failed' && !m.agents.actions.isBusy('bot-mid') && m.agents.worker.isActive('bot-mid') === false,
      { afterFirst, afterGoneTicks, midGone, inv: midRec.inventory.filter(Boolean), hits: m.messages.filter((x) => x.t === 'resource:hit').length });
    // Natural depletion by our own second hit is successful completion, not target_gone.
    const d = boot('worker_unit_deplete', { resources: [{ id: 'stone-104', type: 'stone', x: 2, z: -2 }], chest: 8 });
    d.world.resources.set('stone-104', { ...d.world.resources.get('stone-104'), health: 2, hitsTaken: rules.RESOURCE_NODE_HITS - 2, alive: true, type: 'stone' });
    d.spawnBot({ id: 'bot-deplete', name: 'Depleter', teamId: 'blue', position: [2, 0, 0], loadout: { ...workerKit, tool: 'pickaxe' } });
    d.botRunScript('bot-deplete', [{ type: 'gather', resourceId: 'stone-104', hits: 5 }]);
    let depleteTicks = 0; while (depleteTicks++ < 300 && d.botTask('bot-deplete').status === 'running') tick(d);
    const dep = d.botTask('bot-deplete'), depRec = d.agents.get('bot-deplete'), depNode = d.world.resources.get('stone-104');
    check('depleting a node with the worker\'s own finishing hits completes the gather step with depleted:true and exact remaining rewards, rather than misreporting the expected break as target_gone',
      dep.status === 'done' && dep.reason === null && dep.steps[0].status === 'done' && dep.steps[0].result.hits === 2 && dep.steps[0].result.depleted === true && dep.steps[0].result.gained.stone === 143 && depNode.alive === false && depNode.health === 0 && depNode.hitsTaken === 14 && countInventory(depRec, 'stone') === 143 && depRec.player.tool === 'pickaxe',
      { dep, depNode, inv: depRec.inventory.filter(Boolean) });

    // ---------------- interruption/resume is interruption of the real action/nav, not a fake pause ----------------
    const ir = standard('worker_unit_interrupt', 3);
    const irRec = ir.r.agents.get('bot-worker'), ip = irRec.player;
    ir.r.botRunScript('bot-worker', ir.steps);
    let beforeInterrupt = 0;
    while (beforeInterrupt++ < 400 && ir.r.botTask('bot-worker').status === 'running') {
      if (ir.r.botTask('bot-worker').stepIndex === 1 && ir.r.agents.navigation.isNavigating('bot-worker') && ip.x > -8.7) break;
      tick(ir.r);
    }
    const posAtInterrupt = { x: ip.x, z: ip.z }, navWasActive = ir.r.agents.navigation.isNavigating('bot-worker');
    const busyIdle = ir.r.botRunScript('bot-worker', ir.steps);
    const intResult = ir.r.botInterruptTask('bot-worker', 'check_higher_priority');
    const pausedTask = ir.r.botTask('bot-worker');
    let resumedPos = { x: ip.x, z: ip.z };
    for (let i = 0; i < 20; i++) tick(ir.r);
    check('interrupt during navigation cancels the real path and stops the body immediately; the run remains active as interrupted with its current gather step pending, ready to resume',
      busyIdle.ok === false && busyIdle.reason === 'busy' && navWasActive && intResult.ok && intResult.status === 'interrupted' && intResult.stepIndex === 1 && pausedTask.status === 'interrupted' && pausedTask.reason === 'check_higher_priority' && pausedTask.canResume === true && pausedTask.interruptions === 1 && pausedTask.endedAt === null && !pausedTask.steps[1].result &&
      ip.moving === false && ip.speed === 0 && !ir.r.agents.navigation.isNavigating('bot-worker') && near(ip.x, posAtInterrupt.x, 1e-9) && near(ip.z, posAtInterrupt.z, 1e-9) && countInventory(irRec, 'stone') === 0 && stepTypes(pausedTask).join(',') === 'equip:done,gather:in_progress,goto:pending,deposit:pending',
      { beforeInterrupt, posAtInterrupt, navWasActive, busyIdle, intResult, pausedTask, after: [ip.x, ip.z] });
    const resumed = ir.r.botResumeTask('bot-worker');
    const irEnd = finish(ir.r, 'bot-worker', 2000).task;
    check('resume reissues real navigation from the stopped position and completes the same gather-return-deposit loop without losing/duplicating items',
      resumed.ok && resumed.status === 'running' && irEnd.status === 'done' && irEnd.interruptions === 1 && irEnd.lastInterruptReason === 'check_higher_priority' && irEnd.reason === null &&
      irEnd.steps[1].result.hits === 3 && irEnd.steps[1].result.gained.stone === 214 && countInventory(ir.r.agents.get('bot-worker'), 'stone') === 0 && ir.r.world.deployables.get('chest-yard').state.items.filter(Boolean).reduce((n, s) => n + (s.id === 'stone' ? s.count : 0), 0) === 214 &&
      ir.r.agents.worker.stats.interrupted === 1 && ir.r.agents.worker.stats.resumed === 1 && ir.r.agents.worker.stats.completed === 1,
      { resumed, task: irEnd, chest: ir.r.world.deployables.get('chest-yard').state.items.filter(Boolean), stats: ir.r.agents.worker.stats });
    // Interrupt during an action wind-up: no impact yet, so no resource is consumed until resume.
    const ia = boot('worker_unit_action_interrupt', { resources: [{ id: 'stone-202', type: 'stone', x: -4, z: 2 }], chest: 6 });
    ia.spawnBot({ id: 'bot-ia', name: 'Action Interrupt', teamId: 'blue', position: [-10, 0, 0], loadout: workerKit });
    ia.botRunScript('bot-ia', [{ type: 'equip', tool: 'pickaxe' }, { type: 'gather', resourceId: 'stone-202', hits: 2 }]);
    let iaTicks = 0, active = null;
    while (iaTicks++ < 800) {
      tick(ia); const a = ia.agents.actions.activeAction('bot-ia');
      if (a && a.type === 'gather' && !a.impactDone) { active = a; break; }
    }
    const beforeImpact = { elapsedMs: active && active.elapsedMs, windupMs: active && active.windupMs, node: ia.world.resources.get('stone-202'), inv: countInventory(ia.agents.get('bot-ia'), 'stone') };
    const iaInt = ia.botInterruptTask('bot-ia', 'dodge');
    const canceledAct = ia.agents.actions.get('bot-ia'), iaPaused = ia.botTask('bot-ia'), iaP = ia.agents.get('bot-ia').player, iaPos = { x: iaP.x, z: iaP.z };
    for (let i = 0; i < 8; i++) tick(ia);
    check('interrupt during a gather wind-up cancels the real Phase 2 action before impact: no swing lands, no resource health is consumed, and the interrupted step stays current',
      active && active.impactDone === false && beforeImpact.node.health === rules.RESOURCE_NODE_HITS && beforeImpact.node.hitsTaken === 0 && beforeImpact.inv === 0 && iaInt.ok && iaInt.stepIndex === 1 && canceledAct.status === 'cancelled' && canceledAct.reason === 'worker_interrupted:dodge' && canceledAct.impactDone === false &&
      iaPaused.status === 'interrupted' && iaPaused.steps[1].status === 'in_progress' && iaPaused.steps[1].result === null && iaPaused.steps[1].reason === null && ia.agents.actions.isBusy('bot-ia') === false && ia.world.resources.get('stone-202').health === rules.RESOURCE_NODE_HITS && ia.world.resources.get('stone-202').hitsTaken === 0 && countInventory(ia.agents.get('bot-ia'), 'stone') === 0 && ia.messages.filter((m) => m.t === 'resource:hit').length === 0 &&
      near(iaP.x, iaPos.x, 1e-9) && near(iaP.z, iaPos.z, 1e-9),
      { active, beforeImpact, iaInt, canceledAct, iaPaused, node: ia.world.resources.get('stone-202') });
    const iaResume = ia.botResumeTask('bot-ia'), iaEnd = finish(ia, 'bot-ia', 1000).task, iaNode = ia.world.resources.get('stone-202');
    check('resuming the wind-up interruption executes the canceled hit for real and finishes both requested hits with exact yields (no consumed prep, no duplication)',
      iaResume.ok && iaEnd.status === 'done' && iaEnd.steps[1].result.hits === 2 && iaEnd.steps[1].result.gained.stone === 142 && iaNode.hitsTaken === 2 && iaNode.health === 12 && countInventory(ia.agents.get('bot-ia'), 'stone') === 142 && ia.messages.filter((m) => m.t === 'resource:hit').length === 2,
      { iaResume, iaEnd, iaNode, inv: ia.agents.get('bot-ia').inventory.filter(Boolean) });

    // ---------------- cancel, removal, repeats ----------------
    const cr = standard('worker_unit_cancel');
    const crP = cr.r.agents.get('bot-worker').player;
    cr.r.botRunScript('bot-worker', [{ type: 'goto', x: 10, z: 4 }, { type: 'goto', x: 10, z: 4 }]);
    for (let i = 0; i < 15; i++) tick(cr.r);
    const cancelMoving = cr.r.agents.navigation.isNavigating('bot-worker'), cp = { x: crP.x, z: crP.z };
    const cancelRes = cr.r.botCancelTask('bot-worker', 'shift_over');
    for (let i = 0; i < 8; i++) tick(cr.r);
    const canceled = cr.r.botTask('bot-worker');
    check('cancel is terminal: it stops the owned navigation, records cancelled/reason, leaves the bot where it was and cannot be resumed',
      cancelMoving && cancelRes.ok && cancelRes.status === 'cancelled' && canceled.status === 'cancelled' && canceled.reason === 'shift_over' && canceled.steps[0].status === 'in_progress' && !cr.r.agents.navigation.isNavigating('bot-worker') && !cr.r.agents.worker.isActive('bot-worker') &&
      cr.r.botResumeTask('bot-worker').ok === false && !crP.moving && near(crP.x, cp.x, 1e-9) && near(crP.z, cp.z, 1e-9) && cr.r.botCancelTask('bot-worker').ok === false,
      { cancelRes, canceled, cp, pos: [crP.x, crP.z] });
    cr.r.botRunScript('bot-worker', [{ type: 'equip', tool: 'axe' }, { type: 'equip', tool: 'pickaxe' }], { repeats: 3, name: 'Repeat equip' });
    const rep = finish(cr.r, 'bot-worker', 500).task;
    check('repeats rerun the full ordered script for a bounded number of cycles and report cycle accounting; a new run works after cancellation',
      rep.status === 'done' && rep.id === 'worker-2' && rep.repeats === 3 && rep.cycle === 3 && rep.cyclesCompleted === 3 && rep.stepIndex === 2 && rep.steps[1].attempts === 1 && cr.r.agents.worker.stats.cancelled === 1 && cr.r.botTask('bot-worker').reason === null,
      { rep, stats: cr.r.agents.worker.stats });
    cr.r.botRunScript('bot-worker', [{ type: 'goto', x: -10, z: -8 }]);
    tick(cr.r); tick(cr.r);
    const rmOk = cr.r.removeBot('bot-worker'), removedTask = cr.r.botTask('bot-worker');
    check('removing a bot cancels its active worker run and owned path with reason removed', rmOk && removedTask.status === 'cancelled' && removedTask.reason === 'removed' && !cr.r.world.players.has('bot-worker') && !cr.r.agents.worker.isActive('bot-worker') && !cr.r.agents.navigation.isNavigating('bot-worker'), { removedTask });
    // Dead bot while running is likewise terminal, without further movement.
    const dr = standard('worker_unit_dead');
    const dP = dr.r.agents.get('bot-worker').player;
    dr.r.botRunScript('bot-worker', dr.steps); tick(dr.r); tick(dr.r);
    dP.health = 0; dP.alive = false; tick(dr.r); const deadTask = dr.r.botTask('bot-worker');
    check('a bot that dies during a run is failed with reason dead and its action/path are no longer active', deadTask.status === 'failed' && deadTask.reason === 'dead' && !dr.r.agents.actions.isBusy('bot-worker') && !dr.r.agents.navigation.isNavigating('bot-worker') && !dr.r.agents.worker.isActive('bot-worker'), deadTask);

    // ---------------- closed / authorized / enemy door + live gate sync ----------------
    const hutDefs = [
      { id: 'hut-west', a: [1.5, -3], b: [1.5, 3] }, { id: 'hut-east', a: [7.5, -3], b: [7.5, 3] }, { id: 'hut-north', a: [1.5, 3], b: [7.5, 3] },
      { id: 'hut-south-west', a: [1.5, -3], b: [4.5, -3] }, { id: 'hut-south-east', a: [6, -3], b: [7.5, -3] }, { id: 'hut-door-seg', a: [4.5, -3], b: [6, -3], gateId: 'hut-door-gate' },
    ];
    const doorRoom = new Room('worker_unit_doors'); clearInterval(doorRoom.timer); rooms.push(doorRoom); doorRoom.messages = []; doorRoom.broadcast = (m) => { doorRoom.messages.push(m); };
    doorRoom.enableWorldView({ heightAt: flat, perceptionRange: 40 });
    doorRoom.enableNavigation({ bounds: { minX: -12, maxX: 12, minZ: -12, maxZ: 12 }, cell: 1.5, heightAt: flat, agentRadius: 0.36, maxSlope: 1, gates: [{ id: 'hut-door-gate', open: false, locked: true, authorized: [], doorUid: 'door-front' }], barriers: hutDefs });
    const realDoor = { uid: 'door-front', owner: 'fixture', nid: 10, type: 'door', data: { hostNid: 1, x: 5.25, z: -3, base: 0, yaw: 0, open: false, lock: { locked: true, code: '2468', authorized: ['bot-worker'], side: 1 } } };
    doorRoom.world.deployables.set(realDoor.uid, realDoor);
    doorRoom.spawnBot({ id: 'bot-worker', name: 'Worker', teamId: 'blue', position: [-6, 0, 0], loadout: workerKit });
    doorRoom.agents.tick(0, TICK); // real door -> linked gate sync before any command
    const gate = () => doorRoom.agents.navigation.mesh.gates.get('hut-door-gate');
    check('room clock synchronizes a linked real authorized-locked closed door into the Phase 3 gate without rebuilding polygons',
      gate().doorUid === 'door-front' && gate().open === false && gate().locked === true && gate().authorized.has('bot-worker') && doorRoom.agents.navigation.mesh.generation === 1, gate());
    doorRoom.botRunScript('bot-worker', [{ type: 'goto', x: 5.25, z: 0 }]);
    tick(doorRoom);
    const blockedClosed = doorRoom.botTask('bot-worker');
    check('a door that starts closed blocks the route: worker fails on its first decision with door_blocked and the gate id, without hanging, moving through or opening anything',
      blockedClosed.status === 'failed' && blockedClosed.reason === 'door_blocked' && blockedClosed.reasonDetail && blockedClosed.reasonDetail.blockedGates.includes('hut-door-gate') && doorRoom.agents.worker.isActive('bot-worker') === false && !realDoor.data.open && doorRoom.agents.get('bot-worker').player.x === -6 && doorRoom.agents.navigation.stats.planned === 0,
      { blockedClosed, gate: gate(), pos: doorRoom.agents.get('bot-worker').player.x });
    // Explicit openDoor step auto-approaches, uses the real action lock check, opens leaf and syncs the link, then goto succeeds.
    const openedScript = doorRoom.botRunScript('bot-worker', [{ type: 'openDoor', doorUid: 'door-front' }, { type: 'goto', x: 5.25, z: 0 }]);
    const openedResult = finish(doorRoom, 'bot-worker', 1500).task, doorP = doorRoom.agents.get('bot-worker').player;
    check('authorized closed door recovers through the runner: auto-approach to the door, real open_door action, same-tick link update, then navigation through the now-open doorway to the inside goal',
      openedScript.ok && openedResult.status === 'done' && openedResult.steps[0].type === 'openDoor' && openedResult.steps[0].result.open === true && openedResult.steps[1].status === 'done' && realDoor.data.open === true && gate().open === true && gate().locked === true && gate().authorized.has('bot-worker') &&
      near(doorP.x, 5.25, 0.03) && near(doorP.z, 0, 0.03) && doorRoom.agents.navigation.stats.arrived >= 2 && doorRoom.agents.navigation.mesh.generation === 1,
      { openedResult, door: realDoor.data, gate: gate(), pos: [doorP.x, doorP.z], nav: doorRoom.agents.navigation.stats });
    // Enemy: close it and remove authorization. A later tick syncs closed+unauthorized. openDoor maps action reason locked.
    realDoor.data.open = false; realDoor.data.lock.authorized = ['someone-else'];
    doorRoom.spawnBot({ id: 'bot-enemy', name: 'Enemy', teamId: 'red', position: [-6, 0, 0], loadout: workerKit });
    tick(doorRoom);
    const beforeLocked = { gate: { open: gate().open, locked: gate().locked, authorized: [...gate().authorized] }, rev: doorRoom.agents.navigation.mesh.revision };
    doorRoom.botRunScript('bot-enemy', [{ type: 'openDoor', doorUid: 'door-front' }]);
    let lockedTicks = 0; while (lockedTicks++ < 1000 && doorRoom.botTask('bot-enemy').status === 'running') tick(doorRoom);
    const enemyTask = doorRoom.botTask('bot-enemy'), enemyP = doorRoom.agents.get('bot-enemy').player;
    check('an unauthorized bot at the closed door gets a prompt explicit door_locked failure from the real Phase 2 lock check; the leaf and linked gate stay closed and the bot never crosses',
      beforeLocked.gate.open === false && beforeLocked.gate.locked === true && !beforeLocked.gate.authorized.includes('bot-enemy') && lockedTicks < 500 && enemyTask.status === 'failed' && enemyTask.reason === 'door_locked' && enemyTask.steps[0].status === 'failed' && enemyTask.steps[0].result && enemyTask.steps[0].result.stage === 'prepare_action' && enemyTask.steps[0].result.actionReason === 'locked' && enemyTask.steps[0].result.action === 'open_door' &&
      realDoor.data.open === false && doorRoom.agents.actions.isBusy('bot-enemy') === false && !doorRoom.agents.navigation.isNavigating('bot-enemy') && enemyP.z < -3 && !enemyTask.steps.some((s) => s.status === 'done'),
      { lockedTicks, enemyTask, pos: [enemyP.x, enemyP.z], door: realDoor.data.open, beforeLocked });
    // Human-ish external open updates real state, next Room tick sync reopens gate for authorized route again.
    realDoor.data.lock.authorized.push('bot-enemy'); realDoor.data.open = true;
    tick(doorRoom);
    doorRoom.botRunScript('bot-enemy', [{ type: 'goto', x: 4.5, z: 1.2 }]);
    const extEnd = finish(doorRoom, 'bot-enemy', 1000).task;
    check('external real-door changes are observed by the per-tick link sync: authorizing/opening the actual leaf opens the bot gate and a plain goto now enters, still without geometry rebuild',
      gate().open === true && gate().authorized.has('bot-enemy') && extEnd.status === 'done' && near(doorRoom.agents.get('bot-enemy').player.x, 4.5, 0.03) && near(doorRoom.agents.get('bot-enemy').player.z, 1.2, 0.03) && doorRoom.agents.navigation.mesh.generation === 1,
      { gate: gate(), extEnd, pos: [doorRoom.agents.get('bot-enemy').player.x, doorRoom.agents.get('bot-enemy').player.z] });
  } catch (e) {
    check('probe completed without an unexpected exception', false, e && e.stack || String(e));
  } finally {
    for (const rr of rooms) clearInterval(rr.timer);
  }
  const failed = checks.filter((c) => !c.ok).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
