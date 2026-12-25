'use strict';
const { Room } = require('../server/room'); const { countInventory } = require('../server/agents/actions');
const flat = () => 0, r = new Room('breach_tactics'); clearInterval(r.timer); r.broadcast = () => {};
r.enableWorldView({ heightAt: flat, perceptionRange: 40 });
r.world.builds.set('red:wall', { uid: 'red:wall', owner: 'red', nid: 1, type: 'wall', tier: 'stone', d: { type: 'wall', mid: [2.4, 0], base: 0, top: 3, yaw: Math.PI / 2 } });
r.spawnBot({ id: 'bot-b1', name: 'Breacher', teamId: 'blue', position: [0, 0, 0], loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }, { id: 'c4', count: 1 }] } });
// The raider stands off to the side with a clear line of fire on the breacher:
// bot gunfire now traces authoritative world obstruction, so an enemy directly
// behind the wall being breached would (correctly) have its rounds stopped by
// that wall instead of damaging the breacher.
r.spawnBot({ id: 'bot-enemy', name: 'Raider', teamId: 'red', position: [6, 0, 6], loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }] } });
const t = r.enableTactics({ reactionMs: 150, aimErrorDeg: 0, forgetMs: 1000, retreatHealth: 0 }); t.register('bot-b1', { weapon: 'rifle', squadId: 'blue', reactionMs: 150, aimErrorDeg: 0 });
const rec = r.agents.get('bot-b1'), p = rec.player; let ok = true; let lastDetail = null; const ck = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d ? ' ' + JSON.stringify(d) : '')); ok = ok && !!c; };
(async () => { try {
  await new Promise((res) => setTimeout(res, 310)); // real gun cadence for first test shot, no human timing dependency afterwards
  ck('breach order requires a real existing build/door target', r.setSquadOrder('bot-b1', 'breach', { targetKind: 'build', targetUid: 'missing' }) === false && r.setSquadOrder('bot-b1', 'breach', { targetKind: 'build', targetUid: 'red:wall' }) === true);
  r.agents.tick(1000, .05);
  let fs = t.get('bot-b1'), task = r.botTask('bot-b1'); const runId = fs.breachRunId;
  ck('breach order starts a real WorkerRunner plantC4 job and records breaching status/squad order', fs.status === 'breaching' && fs.breachStarted && task && task.status === 'running' && task.steps[0].type === 'plantC4' && runId === task.id && r.squadSnapshot('blue').orders.some((o) => o.order === 'breach' && o.targetUid === 'red:wall'));
  let now = 1050; while (now < 1600 && !r.agents.actions.isBusy('bot-b1')) { r.agents.tick(now, .05); now += 50; }
  const active = r.agents.actions.activeAction('bot-b1');
  ck('real planting wind-up is active before impact with physical C4 still in inventory', active && active.type === 'plant_c4' && active.impactDone === false && countInventory(rec, 'c4') === 1 && r.world.drops.size === 0, active);
  const shot = r.botFireGun('bot-enemy', { targetId: 'bot-b1', weapon: 'rifle' }); r.agents.tick(now, .05); now += 50; fs = t.get('bot-b1'); task = r.botTask('bot-b1');
  ck('incoming real rifle damage breaks the breacher off before impact: plant action cancelled, charge retained, no armed drop, worker run interrupted combat:bot-enemy', shot.accepted && shot.hit && p.health === 80 && task.status === 'interrupted' && task.reason === 'combat:bot-enemy' && fs.pausedWorker && fs.status === 'reacting' && !r.agents.actions.isBusy('bot-b1') && countInventory(rec, 'c4') === 1 && r.world.drops.size === 0, { shot, task, fs, p: p.health, drops: [...r.world.drops.values()], inv: rec.inventory.filter(Boolean) });
  await new Promise((res) => setTimeout(res, 310)); // independent real gun-cadence wall clock for return shot
  r.agents.tick(now + 150, .05); now += 200; fs = t.get('bot-b1');
  ck('while suppressed by the breach order the breacher prioritises safety: its real planting run stays interrupted and it does not arm the charge during the reaction window', r.botTask('bot-b1').status === 'interrupted' && countInventory(rec, 'c4') === 1 && r.world.drops.size === 0);
  r.removeBot('bot-enemy'); r.agents.tick(now + 1200, .05); now += 1200; fs = t.get('bot-b1'); task = r.botTask('bot-b1');
  ck('when threat memory expires tactical layer resumes the SAME breach run rather than starting a new charge', fs.pausedWorker === false && fs.resumed === 1 && task.id === runId && (task.status === 'running' || task.status === 'done') && countInventory(rec, 'c4') === 1);
  let guard = 0; while (guard++ < 200 && r.botTask('bot-b1').status === 'running') { r.agents.tick(now, .05); now += 50; }
  r.agents.tick(now, .05); now += 50; // one idle decision tick exposes the completed worker result to the tactical layer
  task = r.botTask('bot-b1'); fs = t.get('bot-b1'); const drop = [...r.world.drops.values()][0];
  ck('resumed bot completes real planting: inventory C4 consumed, real armed drop attached to wall, HUD task done and tactical breach_complete', task.status === 'done' && task.id === runId && countInventory(rec, 'c4') === 0 && drop && drop.c4Armed && drop.c4TargetUid === 'red:wall' && drop.c4TargetKind === 'build' && fs.status === 'breach_complete' && fs.breachRunId === null, { task, fs, drops: [...r.world.drops.values()] });
  const realNow = Date.now; Date.now = () => drop.c4EndsAt + 1; r.tick(); Date.now = realNow; const wall = r.world.builds.get('red:wall');
  ck('the armed charge still detonates on the real room fuse after the interrupted planting resumed and damaged wall persisted', wall && wall.c4Damage === 1 && r.world.drops.size === 0);
  process.exit(ok ? 0 : 1);
} catch (e) { console.error(e.stack || e); process.exit(1); } })();
