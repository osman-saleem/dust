'use strict';
// Phase 7 defence slice: a registered worker sees a hostile while its timed
// WorkerRunner action (a real 5 s build_plan craft) is busy. TacticalRuntime
// issues a defense order, interrupts the same WorkerRunner run before any
// damage, cancels/refunds the in-flight craft, fights only while the threat is
// fresh, then resumes the SAME run and completes the original craft after the
// enemy is gone. Run: node dbg/tactics_defense_unit.js
const { Room } = require('../server/room');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 5000); } catch (e) { return String(e); } })())); }
const flat = () => 0;
const count = (rec, id) => rec.inventory.reduce((n, s) => n + (s && s.id === id ? s.count : 0), 0);
const invLine = (rec) => rec.inventory.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');

(async () => {
  try {
    const r = new Room('tactics_defense_unit'); clearInterval(r.timer); r.broadcast = () => {};
    r.enableWorldView({ heightAt: flat, perceptionRange: 40 });
    r.enableNavigation({ bounds: { minX: -30, maxX: 30, minZ: -20, maxZ: 20 }, cell: 1, heightAt: flat, agentRadius: 0.36, obstacles: [] });
    r.spawnBot({ id: 'bot-def', name: 'Worker Defender', teamId: 'red', position: [0, 0, 0], yaw: 0, loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }, { id: 'wood', count: 20 }] } });
    // The hostile starts far outside sight; only being moved near makes it visible.
    r.spawnBot({ id: 'bot-enemy', name: 'Raider', teamId: 'blue', position: [150, 0, 150], yaw: 0, loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }, { id: 'rifle_bullets', count: 16 }] } });
    r.agents.get('bot-def').player.health = 150;
    const t = r.enableTactics({ reactionMs: 2500, aimErrorDeg: 0, forgetMs: 1000, retreatHealth: 0 });
    const reg = t.register('bot-def', { weapon: 'rifle', squadId: 'red', reactionMs: 2500, aimErrorDeg: 0, retreatHealth: 0, health: 150 });
    r.setSquadOrder('bot-def', 'attack');
    const rec = r.agents.get('bot-def'), ep = r.agents.get('bot-enemy').player;
    const started = r.botRunScript('bot-def', { name: 'Red reserve job', speed: 2, steps: [{ type: 'action', action: 'craft', params: { recipeId: 'build_plan' }, label: 'Craft reserve build plan' }] });
    let now = 1000; r.agents.tick(now, 0.05); now += 50; r.agents.tick(now, 0.05); now += 50;
    const before = r.botTask('bot-def'), actBefore = r.agents.actions.activeAction('bot-def'), stBefore = t.get('bot-def');
    check('B1 setup: a registered red-squad defender with a real rifle is mid-way through a busy WorkerRunner craft action (5 s build_plan, wood20 already consumed), no enemy is visible yet, order attack, not defending',
      reg && reg.ok && started.ok && before.status === 'running' && before.id === started.runId && actBefore && actBefore.type === 'craft' && actBefore.impactDone === false && r.agents.actions.isBusy('bot-def') === true && aWood(actBefore) && stBefore.order === 'attack' && stBefore.defending === false && stBefore.pausedWorker === false && stBefore.targetId === null && count(rec, 'wood') === 0 && t.stats.defenseOrders === 0,
      { started, before, actBefore: actBefore && { type: actBefore.type, impactDone: actBefore.impactDone }, stBefore, inv: invLine(rec) });

    // Bring the hostile into real line of sight while the craft action is busy.
    ep.x = 5; ep.z = 0;
    const noticeAt = now + 50; now = noticeAt; r.agents.tick(now, 0.05); now += 50;
    const afterNotice = r.botTask('bot-def'), stNotice = t.get('bot-def'), taskAfter = r.botTask('bot-def');
    check('B2 visible-threat defense order: the working defender personally sees the hostile while its craft action is busy; TacticalRuntime records tactic:defense_order (visible_threat), interrupts the SAME WorkerRunner run immediately without any damage (health still 150, reason combat:bot-enemy), cancels/refunds the in-flight craft so wood20 is back, sets defending/pausedWorker and stats defenseOrders1/interruptions1',
      afterNotice.status === 'interrupted' && afterNotice.id === started.runId && afterNotice.reason === 'combat:bot-enemy' && stNotice.defending === true && stNotice.pausedWorker === true && stNotice.pausedWorker && stNotice.defenseTargetId === 'bot-enemy' && stNotice.targetId === 'bot-enemy' && rec.player.health === 150 && r.agents.actions.isBusy('bot-def') === false && count(rec, 'wood') === 20 && count(rec, 'build_plan') === 0 && t.stats.defenseOrders === 1 && t.stats.interruptions === 1 && t.stats.resumed === 0 && t.stats.defenseResumes === 0 &&
      r.agents.events.some((e) => e.type === 'tactic:defense_order' && e.botId === 'bot-def' && e.threatId === 'bot-enemy' && e.runId === started.runId && e.reason === 'visible_threat') && r.agents.events.some((e) => e.type === 'tactic:worker_interrupted' && e.botId === 'bot-def' && e.source === 'defense_order') && r.agents.events.some((e) => e.type === 'worker:interrupted' && e.botId === 'bot-def' && e.reason === 'combat:bot-enemy') && r.agents.events.some((e) => e.type === 'action:cancelled' && e.botId === 'bot-def' && e.action === 'craft' && /worker_interrupted:combat:bot-enemy/.test(e.reason)),
      { afterNotice, stNotice, health: rec.player.health, inv: invLine(rec), stats: { defenseOrders: t.stats.defenseOrders, interruptions: t.stats.interruptions, resumed: t.stats.resumed, defenseResumes: t.stats.defenseResumes }, events: r.agents.events.filter((e) => /worker|defense|action:cancelled/.test(e.type)).slice(-10) });

    // While the threat is fresh the interrupted job must not silently continue.
    now += 400; r.agents.tick(now, 0.05); now += 50;
    const during = r.botTask('bot-def'), stDuring = t.get('bot-def');
    check('B3 while the hostile stays visible/fresh the defender keeps the defense interrupt: same run still interrupted, no craft progress (wood20, no build_plan), no shots during its 2500 ms reaction window, pausedWorker/defending stay true',
      during.status === 'interrupted' && during.id === started.runId && count(rec, 'wood') === 20 && count(rec, 'build_plan') === 0 && stDuring.pausedWorker === true && stDuring.defending === true && stDuring.shots === 0 && r.agents.actions.isBusy('bot-def') === false && t.stats.defenseOrders === 1,
      { during, stDuring, inv: invLine(rec) });

    // Remove the threat; after threat memory expires the same run must resume.
    r.removeBot('bot-enemy');
    now += 1000; r.agents.tick(now, 0.05); now += 50;
    const resumed = t.get('bot-def'), resumedTask = r.botTask('bot-def');
    check('B4 threat cleared + forgetMs expiry: the defender stands down and WorkerRunner.resume restarts the SAME original run (not a replacement job); defending/pausedWorker clear, stats defenseResumes1/defenseOrders1/resumed1, lastInterruptReason combat:bot-enemy, and the craft action is restarted (wood consumed again or already in progress)',
      resumed.defending === false && resumed.pausedWorker === false && resumed.defenseTargetId === null && resumed.status === 'idle' && t.stats.defenseResumes === 1 && t.stats.defenseOrders === 1 && t.stats.resumed === 1 && resumedTask.id === started.runId && resumedTask.lastInterruptReason === 'combat:bot-enemy' && (resumedTask.status === 'running' || resumedTask.status === 'done') && (count(rec, 'wood') === 0 || count(rec, 'build_plan') === 1) &&
      r.agents.events.some((e) => e.type === 'tactic:defense_resumed' && e.botId === 'bot-def' && e.runId === started.runId) && r.agents.events.some((e) => e.type === 'worker:resumed' && e.botId === 'bot-def' && e.runId === started.runId),
      { resumed, resumedTask, stats: { defenseOrders: t.stats.defenseOrders, defenseResumes: t.stats.defenseResumes, resumed: t.stats.resumed }, inv: invLine(rec), events: r.agents.events.slice(-12) });

    // Let the original job finish: it must produce the real crafted item.
    for (let i = 0; i < 200 && r.botTask('bot-def').status === 'running'; i++) { now += 100; r.agents.tick(now, 0.1); }
    const doneTask = r.botTask('bot-def');
    check('B5 the resumed original WorkerRunner job completes normally: run id unchanged and done, the defended worker really crafts build_plan1 from its wood20, inventory is build_plan1 with no wood, stats show one defense order and one resumed defense job, no ammo/shot was fabricated',
      doneTask.id === started.runId && doneTask.status === 'done' && doneTask.name === 'Red reserve job' && count(rec, 'wood') === 0 && count(rec, 'build_plan') === 1 && t.stats.defenseOrders === 1 && t.stats.defenseResumes === 1 && t.stats.resumed === 1 && t.get('bot-def').shots === 0 && rec.player.health === 150 && r.world.builds.size === 0,
      { doneTask, inv: invLine(rec), stats: { defenseOrders: t.stats.defenseOrders, defenseResumes: t.stats.defenseResumes, resumed: t.stats.resumed, shots: t.stats.shots }, health: rec.player.health });

    // Hold is respected even when a worker sees a hostile: no defense interrupt.
    const e2 = r.spawnBot({ id: 'bot-enemy2', name: 'Second Raider', teamId: 'blue', position: [5, 0, 0], loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }] } });
    r.botRunScript('bot-def', { name: 'Hold-order job', speed: 2, steps: [{ type: 'goto', point: [8, 0, 0] }] });
    r.setSquadOrder('bot-def', 'hold');
    const holdBefore = { defenseOrders: t.stats.defenseOrders, interruptions: t.stats.interruptions };
    now += 50; r.agents.tick(now, 0.05); now += 150; r.agents.tick(now, 0.05);
    const holdTask = r.botTask('bot-def'), stHold = t.get('bot-def');
    check('B6 explicit hold is respected: a registered worker on hold with a hostile in sight keeps walking/running its subsequent goto job; no new defense order or interruption is created while holding',
      e2 && holdTask.name === 'Hold-order job' && (holdTask.status === 'running' || holdTask.status === 'done') && stHold.order === 'hold' && stHold.defending === false && stHold.pausedWorker === false && t.stats.defenseOrders === holdBefore.defenseOrders && t.stats.interruptions === holdBefore.interruptions,
      { holdTask, stHold, before: holdBefore, after: { defenseOrders: t.stats.defenseOrders, interruptions: t.stats.interruptions } });
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();

function aWood(act) { return act && act.data && act.data.consumed === true; }
