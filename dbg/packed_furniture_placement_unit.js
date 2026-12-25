'use strict';
// Focused real WorkerRunner + ActionRuntime placement probe for the dense
// packed furniture banks (scratch; not a tracked test).
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const construction = require('../server/agents/construction');
const blueprints = require('../server/base-blueprints');

const FLAT = 5, flat = () => FLAT;
const clone = (v) => JSON.parse(JSON.stringify(v));
function mkRoom(name) {
  const r = new Room(name); clearInterval(r.timer);
  r._msgs = []; r.broadcast = (m) => { r._msgs.push(m); };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: [], trees: [], hemp: [] });
  return r;
}
function give(rec, id, n) { const i = rec.inventory.findIndex((s) => !s); if (i >= 0) rec.inventory[i] = { id, count: n }; else rec.inventory.push({ id, count: n }); }
function clockBegin() { const real = Date.now; const env = { real, fake: real() }; env.restore = () => { Date.now = real; }; Date.now = () => env.fake; return env; }
function step(r, env, ms = 100) { env.fake += ms; r.lastTick = env.fake - ms; r.tick(); }

async function runScenario(label, opts, orderMode = 'blueprint') {
  const bp = blueprints.generateBlueprint(opts);
  const fit = construction.fitBlueprintToSite(bp, { x: 0, z: 0 }, { sampler: flat });
  if (!fit.ok) { console.log('FAIL', label, 'fit', fit.reason); return false; }
  const pl = fit.placement;
  const r = mkRoom('packed_' + label);
  const botId = 'packed-bot';
  const mat = blueprints.materializeBlueprint(bp, { x: pl.x, z: pl.z, yaw: pl.yaw, baseY: pl.baseY, owner: botId, now: 1000 });
  for (const b of mat.builds) r.world.builds.set(b.uid, clone(b));
  for (const d of mat.deployables) if (d.type === 'door') { const rec = clone(d); rec.data.open = true; r.world.deployables.set(rec.uid, rec); }
  r.spawnBot({ id: botId, name: 'Packed Builder', teamId: 'blue', position: [pl.x, FLAT, pl.z + 7], yaw: 0, loadout: { tool: 'rock', items: [] } });
  const bot = r.agents.get(botId);
  bot.inventory.fill(null);
  const reqSlots = bp.slots.filter((s) => s.required && !s.accepts.includes('door'));
  for (const s of reqSlots) give(bot, s.accepts[0], 1);
  r.enableActivities();
  const buildByPart = new Map(mat.builds.map((b) => [b.blueprintPartId, b]));
  const storageFirst = (s) => s.accepts.includes('chest') || s.accepts.includes('sleeping_bag') || s.accepts.includes('tool_cupboard');
  const ordered = orderMode === 'storage-first'
    ? reqSlots.slice().sort((a, b) => (storageFirst(a) ? 0 : 1) - (storageFirst(b) ? 0 : 1))
    : reqSlots;
  const steps = [];
  for (const s of ordered) {
    const host = buildByPart.get(s.pose.hostPartId);
    const [wx, wz] = blueprints.transformXZ(s.pose.x, s.pose.z, pl);
    steps.push({ type: 'place', kind: s.accepts[0], x: wx, z: wz, yaw: (Number(s.pose.yaw) || 0) + pl.yaw, hostUid: host.uid, label: 'Install ' + s.id + ' (' + s.accepts[0] + ')' });
  }
  // Report the bank tiles and their free neighbours for the evidence log.
  const bankInfo = blueprints.furnitureBanks(bp).filter((b) => b.required).map((b) => {
    const freeN = [];
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nk = (b.cell[0] + dc) + ',' + (b.cell[1] + dr);
      if (bp.parts.some((p) => p.role === 'foundation' && p.grid.cell.join(',') === nk) && !bp.slots.some((s) => s.access && s.access.storey === 0 && s.access.cell.join(',') === nk)) freeN.push(nk);
    }
    return b.cell.join(',') + '[' + b.slotIds.map((x) => x.replace('-required-', '')).join('+') + '] free:' + freeN.join('|');
  });
  const env = clockBegin();
  let ticks = 0, attempts = 0, pending = steps.slice(), authCount = 0, failReason = null;
  try {
    while (pending.length && attempts < 5) {
      attempts++;
      const started = r.botRunScript(botId, { name: 'packed furniture ' + label, speed: 2.8, steps: pending });
      if (!started || !started.ok) { failReason = 'runScript:' + JSON.stringify(started); break; }
      let done = false;
      for (let i = 0; i < 9000; i++) {
        ticks++;
        step(r, env);
        const task = r.botTask(botId);
        if (task && ['done', 'failed', 'cancelled'].includes(task.status)) { done = true; if (task.status !== 'done') failReason = task.reason; break; }
      }
      if (!done) { failReason = 'timeout'; break; }
      const placedNow = [...r.world.deployables.values()].filter((d) => d.owner === botId && d.type !== 'door').length;
      const task = r.botTask(botId) || {};
      if (task.status === 'done') { pending = []; break; }
      // Mimic ConstructionRuntime._authDispatch: after installing the Tool
      // Cupboard the bot must self-authorize with the real cupboard_authorize
      // action before any further placement inside its 30 m circle.
      const cup = [...r.world.deployables.values()].find((d) => d.owner === botId && d.type === 'tool_cupboard');
      if (task.reason === 'cupboard_unauthorized' && cup && !cup.authorized.includes(botId)) {
        pending = [{ type: 'authorizeCupboard', cupboardUid: cup.uid, label: 'Authorize at Tool Cupboard' }].concat(steps.slice(placedNow));
        authCount++;
        continue;
      }
      break;
    }
  } finally { env.restore(); }
  const task = r.botTask(botId) || {};
  const placed = [...r.world.deployables.values()].filter((d) => d.owner === botId && d.type !== 'door');
  const missing = [];
  for (const s of reqSlots) {
    const type = s.accepts[0]; const [wx, wz] = blueprints.transformXZ(s.pose.x, s.pose.z, pl);
    const wantBase = pl.baseY + (Number(s.pose.base) || 0);
    const hit = placed.filter((d) => d.type === type && Math.abs(Number(d.data.x) - wx) < 0.03 && Math.abs(Number(d.data.z) - wz) < 0.03 && Math.abs(Number(d.data.base) - wantBase) < 0.02);
    if (hit.length !== 1) missing.push({ id: s.id, type, wx: +wx.toFixed(3), wz: +wz.toFixed(3), wantBase: +wantBase.toFixed(3), got: hit.length });
  }
  const astats = r.agents.actions && r.agents.actions.stats ? clone(r.agents.actions.stats) : null;
  const ok = placed.length === reqSlots.length && missing.length === 0 && pending.length === 0;
  const cup = [...r.world.deployables.values()].find((d) => d.owner === botId && d.type === 'tool_cupboard');
  console.log((ok ? 'PASS ' : 'FAIL ') + label + ' [' + opts.style + ' seed=' + opts.seed + ' crew=' + opts.crewSize + ' order=' + orderMode + ']',
    'ticks=' + ticks, 'placed=' + placed.length + '/' + reqSlots.length, 'attempts=' + attempts, 'authSteps=' + authCount,
    'cupboardAuthorized=' + (cup ? cup.authorized.includes(botId) : 'none'), 'missing=' + JSON.stringify(missing),
    'task=' + task.status + (task.reason ? ':' + task.reason : '') + ' (last run)', 'actionStats=' + JSON.stringify(astats));
  console.log('  banks: ' + bankInfo.join('  ||  '));
  if (!ok) {
    console.log('  bot pos', [bot.player.x, bot.player.y, bot.player.z], 'inventory', bot.inventory.filter(Boolean).map((s) => s.id + ':' + s.count).join(','));
    console.log('  task:', JSON.stringify({ status: task.status, reason: task.reason, stepIndex: task.stepIndex, stepCount: task.stepCount, stepType: task.stepType }).slice(0, 400));
  }
  return ok;
}

(async () => {
  const scenarios = [
    ['shed_crew4', { style: 'shed', seed: 'crew-far#22', crewSize: 4 }, 'blueprint'],
    ['shed_crew4_storagefirst', { style: 'shed', seed: 'crew-far#22', crewSize: 4 }, 'storage-first'],
    ['shed_crew8', { style: 'shed', seed: 'furnace-shed-8', crewSize: 8 }, 'blueprint'],
    ['townhouse_solo', { style: 'townhouse', seed: 'townhouse1', crewSize: 1 }, 'blueprint'],
    ['townhouse_crew12', { style: 'townhouse', seed: 'townhouse1', crewSize: 12 }, 'blueprint'],
    ['tower_crew16', { style: 'tower', seed: 'tower1', crewSize: 16 }, 'blueprint'],
    ['lodge_solo', { style: 'lodge', seed: 'furnace-lodge', crewSize: 1 }, 'blueprint']
  ];
  // fresh process per scenario keeps materialize uid counters deterministic
  let pass = 0;
  for (const [label, opts, order] of scenarios) { try { if (await runScenario(label, opts, order)) pass++; } catch (e) { console.log('FAIL', label, 'EXC', e && e.stack || e); } }
  console.log('SUMMARY', pass + '/' + scenarios.length);
  process.exit(pass === scenarios.length ? 0 : 1);
})();


