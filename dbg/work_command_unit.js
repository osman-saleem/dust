'use strict';
// In-game `/work [name]` sandbox worker camp: server-only deterministic probe.
// Uses the actual deterministic sulfur-50 area/catalog values observed from
// the browser, but no browser is needed here. Run: node dbg/work_command_unit.js
const { Room } = require('../server/room');
const terrain = require('../shared/terrain-height');
const rules = require('../shared/game-rules');
const config = require('../server/config');
const commands = require('../server/commands');

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(detail); } })()));
}
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const rooms = [];
const NODE = { id: 'sulfur-50', type: 'sulfur', x: 150.8799605742097, y: 122.70837556204876, z: 34.314796566963196, radius: 0.6447935933346861, scale: 1.0234818941820414 };
const TREES = [
  { index: 16035, x: 139.26416425350115, y: 124.64244997303535, z: 30.910113155188935, radius: 1.7604171645711175, species: 3 },
  { index: 16242, x: 167.25, y: 113.7, z: 28.16, radius: 1.63, species: 0 },
];
const target = [147, terrain.sampleTerrain(147, 38), 38];
let n = 0;
function human(room, name) {
  const id = 'pwork' + String(++n).padStart(4, '0');
  const c = { id, name, color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: name, guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  room.join(c); c.sent.length = 0;
  const x = 148.5, z = 40, eyeY = terrain.sampleTerrain(x, z) + config.ARROW_EYE_HEIGHT;
  const dx = target[0] - x, dy = target[1] - eyeY, dz = target[2] - z;
  Object.assign(c.player, { x, y: terrain.sampleTerrain(x, z), z, yaw: Math.atan2(-dx, -dz), headYaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)), ready: true, alive: true, health: 100 });
  return c;
}
function payload(extra = {}) {
  return { target: target.slice(), scene: { resources: [NODE], trees: TREES }, ...extra };
}
function run(room, id, max = 2000) {
  let ticks = 0;
  while (ticks < max && room.botTask(id).status === 'running') { room.agents.tick(0, 0.05); ticks++; }
  return { ticks, task: room.botTask(id) };
}

(async () => {
  try {
    const room = new Room('work_command_unit'); clearInterval(room.timer); rooms.push(room);
    const alice = human(room, 'Alice');
    const beforeView = room.worldView.resourceCatalog.size;
    const noOre = commands.handleChatCommand(room, alice, '/work Rigin', payload({ scene: { resources: [], trees: [] } }));
    check('/work on open ground without a real nearby ore gives private guidance and leaves bots/world/navigation untouched',
      noOre.ok === false && /No ore boulder within 18 m/.test(noOre.reason) && room.agents.bots.size === 0 && room.world.builds.size === 0 && room.world.deployables.size === 0 && room.agents.navigation === null && room._workerCamp === undefined && room.worldView.resourceCatalog.size === beforeView && alice.sent.filter((m) => m.t === 'chat').length === 1 && !room.chatLog.length,
      { noOre, msgs: alice.sent, builds: room.world.builds.size });
    alice.sent.length = 0;
    const res = commands.handleChatCommand(room, alice, '/work Rigin', payload());
    const bot = res.bot, rec = bot && room.agents.get(bot.id), camp = room._workerCamp;
    check('/work registers the actual client-observed sulfur/tree locations, enables the shared map/layered activity mover with no old arena, and spawns a named blue Miner at the looked-at ground with the ordinary Rock + Torch starter kit (no free axe/pickaxe)',
      res.ok === true && res.command === 'work' && res.nodeId === 'sulfur-50' && res.itemId === 'sulfur_ore' && bot && bot.id === 'bot-1' && bot.name === 'Rigin' && bot.teamId === 'blue' && bot.isBot && rec.player.tool === 'rock' && rec.inventory.filter(Boolean).length === 2 &&
      rec.inventory.filter(Boolean).some((s) => s.id === 'rock') && rec.inventory.filter(Boolean).some((s) => s.id === 'torch') && !rec.inventory.some((s) => s && (s.id === 'axe' || s.id === 'pickaxe')) && near(rec.player.x, target[0], 1e-9) && near(rec.player.z, target[2], 1e-9) && near(rec.player.y, target[1], 1e-12) &&
      camp && camp.resourceIds.has('sulfur-50') && room.agents.activities.enabled === true && room.agents.navigation === null && room.worldView.resourceCatalog.size === beforeView + 1 && room.worldView.treeCatalog.size === 2,
      { res, camp: camp && { ...camp, resourceIds: [...camp.resourceIds] }, shared: room.agents.activities.enabled, legacyNavigation: room.agents.navigation, catalog: [room.worldView.resourceCatalog.size, room.worldView.treeCatalog.size] });
    const chest = camp && room.world.deployables.get(camp.chestUid), foundation = camp && room.world.builds.get(camp.buildUid);
    check('/work provisions a real rendered yard fixture through authoritative world records + ordinary build:add/deploy:add: square foundation sampled on actual terrain and an empty 48-slot chest behind the spawn toward the yard',
      chest && chest.type === 'chest' && chest.owner === camp.owner && chest.state.items.length === config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows && chest.state.items.every((s) => s === null) && foundation && foundation.type === 'foundation_sq' && foundation.owner === camp.owner &&
      near(chest.data.base, terrain.sampleTerrain(chest.data.x, chest.data.z) + 0.3, 1e-9) && foundation.d.poly.length === 4 && foundation.d.poly.every((p) => Math.abs(p[0] - chest.data.x) <= 1.501 && Math.abs(p[1] - chest.data.z) <= 1.501) &&
      alice.sent.some((m) => m.t === 'build:add' && m.uid === camp.buildUid && m.type === 'foundation_sq') && alice.sent.some((m) => m.t === 'deploy:add' && m.uid === camp.chestUid && m.type === 'chest' && m.state.items.length === 48 && m.data.hostNid === 1) &&
      room.world.builds.size === 1 && room.world.deployables.size === 1,
      { camp: camp && { chestUid: camp.chestUid, yard: camp.yard, owner: camp.owner }, chest, foundation: foundation && foundation.d });
    const task0 = room.botTask(bot.id), firstTaskMsg = alice.sent.find((m) => m.t === 'worker:task');
    check('/work starts the real four-step five-hit rock-mining physical loop and immediately broadcasts a public worker:task progress projection plus logged Dust confirmation (not the slash text)',
      res.run.ok && res.run.status === 'running' && task0.status === 'running' && task0.name === 'sulfur work loop' && task0.speed === 2.5 && task0.steps.map((s) => s.type).join(',') === 'equip,gather,goto,deposit' && task0.steps[1].resourceId === 'sulfur-50' && task0.steps[1].hits === 5 && task0.steps[3].itemId === 'sulfur_ore' && task0.steps[3].containerUid === camp.chestUid &&
      firstTaskMsg && firstTaskMsg.task.botId === bot.id && firstTaskMsg.task.status === 'running' && firstTaskMsg.task.stepIndex === 0 && firstTaskMsg.task.stepCount === 4 && firstTaskMsg.task.stepType === 'equip' && firstTaskMsg.task.tool === 'rock' &&
      /^Started Rigin \(bot-1\): 5 rock hits on sulfur node sulfur-50/.test(res.message) && room.chatLog[room.chatLog.length - 1].system === true && room.chatLog[room.chatLog.length - 1].text === res.message && alice.sent.some((m) => m.t === 'chat' && m.system && m.text === res.message) && !alice.sent.some((m) => m.text === '/work Rigin'),
      { res, task0, firstTaskMsg, log: room.chatLog });
    const busyAttempt = commands.handleChatCommand(room, alice, '/work Second', payload());
    check('a second /work at the same camp while its only ore node is assigned gives a clear private reason and creates no second bot or fixture', busyAttempt.ok === false && /already assigned to a working bot/.test(busyAttempt.reason) && room.agents.bots.size === 1 && room.world.builds.size === 1 && room.world.deployables.size === 1, busyAttempt);
    const finished = run(room, bot.id); const end = finished.task;
    const taskMsgs = alice.sent.filter((m) => m.t === 'worker:task').map((m) => m.task);
    const gatherMsgs = taskMsgs.filter((t) => t.status === 'running' && t.stepType === 'gather');
    const currentSet = [...new Set(gatherMsgs.map((t) => t.current))].sort((a, b) => a - b);
    const finalMsg = taskMsgs[taskMsgs.length - 1];
    check('the chat-started worker really completes on the actual terrain through the shared layered mover: five rock hits yield 53 sulfur ore (rock = 50% of the metal baseline, cumulative integer schedule 10+11+11+10+11), returns to the yard within chest reach, deposits exactly 53 in the yard chest, bot ends empty-handed with its Rock + Torch intact',
      end.status === 'done' && end.reason === null && finished.ticks > 100 && finished.ticks < 2000 && end.steps[1].result.hits === 5 && end.steps[1].result.gained.sulfur_ore === 53 && end.steps[1].result.depleted === false && end.steps[3].result.count === 53 && end.steps[3].result.uid === camp.chestUid &&
      chest.state.items.filter(Boolean).length === 1 && chest.state.items.filter(Boolean)[0].id === 'sulfur_ore' && chest.state.items.filter(Boolean)[0].count === 53 && rec.inventory.filter(Boolean).length === 2 && !rec.inventory.some((s) => s && s.id === 'sulfur_ore') && rec.player.tool === 'rock' &&
      room.world.resources.get('sulfur-50').hitsTaken === 5 && room.world.resources.get('sulfur-50').health === 9 && near(rec.player.x, target[0], 0.03) && near(rec.player.z, target[2], 0.03) && Math.abs(rec.player.y - terrain.sampleTerrain(rec.player.x, rec.player.z)) < 0.12 && Math.hypot(rec.player.x - chest.data.x, rec.player.z - chest.data.z) < 2.3,
      { ticks: finished.ticks, end, chest: chest.state.items.filter(Boolean), inv: rec.inventory.filter(Boolean), node: room.world.resources.get('sulfur-50'), pos: [rec.player.x, rec.player.y, rec.player.z], parts: {
        status: end.status === 'done' && end.reason === null, ticks: finished.ticks > 100 && finished.ticks < 2000, hits: end.steps[1].result && end.steps[1].result.hits === 5, gained: end.steps[1].result && end.steps[1].result.gained && end.steps[1].result.gained.sulfur_ore === 53, notDepleted: end.steps[1].result && end.steps[1].result.depleted === false,
        dep: end.steps[3].result && end.steps[3].result.count === 53 && end.steps[3].result.uid === camp.chestUid, chestOk: chest.state.items.filter(Boolean).length === 1 && chest.state.items.filter(Boolean)[0].id === 'sulfur_ore' && chest.state.items.filter(Boolean)[0].count === 53, invOk: rec.inventory.filter(Boolean).length === 2 && !rec.inventory.some((s) => s && s.id === 'sulfur_ore') && rec.player.tool === 'rock',
        nodeOk: room.world.resources.get('sulfur-50').hitsTaken === 5 && room.world.resources.get('sulfur-50').health === 9, posOk: near(rec.player.x, target[0], 0.03) && near(rec.player.z, target[2], 0.03) && Math.abs(rec.player.y - terrain.sampleTerrain(rec.player.x, rec.player.z)) < 0.12 && Math.hypot(rec.player.x - chest.data.x, rec.player.z - chest.data.z) < 2.3,
      } });
    check('public progress updates show useful intermediate state in order: equip -> gather hit counts 0..4/5 with gained ore -> pending/return/deposit -> final done result; fields are bounded numeric/text projection without internals',
      currentSet.join(',') === '0,1,2,3,4' && gatherMsgs.some((t) => t.current === 2 && t.total === 5 && t.unit === 'hits' && t.gained.sulfur_ore === 21) && gatherMsgs.some((t) => t.current === 4 && t.gained.sulfur_ore === 42) &&
      taskMsgs.some((t) => t.status === 'running' && t.stepType === 'goto' && t.remainingDistance !== null && t.stepDistance > t.remainingDistance) && taskMsgs.some((t) => t.status === 'running' && t.stepType === 'deposit' && t.total === 53 && t.itemId === 'sulfur_ore') &&
      finalMsg && finalMsg.status === 'done' && finalMsg.stepIndex === 4 && finalMsg.completedSteps === 4 && finalMsg.result && finalMsg.result.direction === 'deposit' && finalMsg.result.count === 53 && finalMsg.current === null && finalMsg.stepType === null && !('steps' in finalMsg) && !('inventory' in finalMsg) && !JSON.stringify(taskMsgs).includes('polygonIds') && !JSON.stringify(taskMsgs).includes('_extra'),
      { taskMsgs: taskMsgs.length, currentSet, gather: gatherMsgs.map((t) => [t.current, t.gained]), moves: taskMsgs.filter((t) => t.stepType === 'goto').map((t) => [t.remainingDistance, t.stepDistance]), finalMsg });
    // Repeat at the same established camp, without rebuilding or adding fixtures.
    alice.sent.length = 0;
    const sameSpot = commands.handleChatCommand(room, alice, '/work Second', payload());
    const target2 = [148.2, terrain.sampleTerrain(148.2, 37.1), 37.1];
    check('after completion the old Miner still stands at its yard stop, so /work at that exact occupied patch refuses privately instead of overlapping two bots',
      sameSpot.ok === false && /already standing on that spot/.test(sameSpot.reason) && room.agents.bots.size === 1, sameSpot);
    const eyeY2 = alice.player.y + config.ARROW_EYE_HEIGHT, dx2 = target2[0] - alice.player.x, dz2 = target2[2] - alice.player.z;
    alice.player.yaw = alice.player.headYaw = Math.atan2(-dx2, -dz2);
    alice.player.pitch = Math.atan2(target2[1] - eyeY2, Math.hypot(dx2, dz2));
    const again = commands.handleChatCommand(room, alice, '/work Second', payload({ target: target2 }));
    const bot2 = again.bot;
    check('/work can be used again at the same camp by aiming at another open patch after a completed cycle; it reuses mesh/fixture with no rebuild and gives the new Miner its own task/progress identity',
      again.ok && bot2 && bot2.id === 'bot-2' && bot2.name === 'Second' && room.agents.bots.size === 2 && room.world.builds.size === 1 && room.world.deployables.size === 1 && room.agents.activities.enabled === true && room.agents.navigation === null && room._workerCamp === camp &&
      again.run.ok && Math.abs(room.agents.get(bot2.id).player.x - target2[0]) < 1e-9 && Math.abs(room.agents.get(bot2.id).player.z - target2[2]) < 1e-9 && room.botTask(bot2.id).status === 'running' && room.botTask(bot2.id).steps[1].hits === 5 && alice.sent.some((m) => m.t === 'worker:task' && m.task.botId === bot2.id && m.task.status === 'running'),
      { again, counts: [room.agents.bots.size, room.world.builds.size, room.world.deployables.size], legacyNavigation: room.agents.navigation });
    const paused = room.botInterruptTask(bot2.id, 'hud_pause_check');
    const pausedMsg = alice.sent.filter((m) => m.t === 'worker:task').map((m) => m.task).filter((t) => t.botId === bot2.id).slice(-1)[0];
    check('in-game progress broadcasts also reflect interrupt/resume/cancel state for HUD rendering', paused.ok && pausedMsg && pausedMsg.status === 'interrupted' && pausedMsg.reason === 'hud_pause_check' && pausedMsg.stepType === 'equip' && pausedMsg.total === null, { paused, pausedMsg });
    room.botCancelTask(bot2.id, 'done_testing');
    const canceledMsg = alice.sent.filter((m) => m.t === 'worker:task').map((m) => m.task).filter((t) => t.botId === bot2.id).slice(-1)[0];
    check('terminal cancel publishes a final cancelled task card with a reason; welcome/listTasks exposes only still-existing bots', canceledMsg.status === 'cancelled' && canceledMsg.reason === 'done_testing' && room.agents.worker.listTasks().length === 2 && (() => { room.removeBot(bot2.id); return room.agents.worker.listTasks().length === 1; })(), { canceledMsg, tasks: room.agents.worker.listTasks() });
  } catch (e) {
    check('probe completed without an unexpected exception', false, e && e.stack || String(e));
  } finally {
    for (const r of rooms) clearInterval(r.timer);
  }
  const failed = checks.filter((c) => !c.ok).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
