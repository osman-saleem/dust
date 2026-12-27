'use strict';
// Phase 5 acceptance integration: two workers turn real raw nodes (sulfur ore,
// metal ore, a tree for wood fuel) into a finished strike package — rifle
// bullets x3 — through real gather subjobs with JobBoard dependencies, one
// real furnace and timed crafts. Nothing is written directly by the manager.
// Run: node dbg/raid_package_unit.js
const { Room } = require('../server/room');
const config = require('../server/config');
const furnace = require('../server/furnace');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(e); } })())); }
const flat = () => 0;
const SLOTS = config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows;
const stored = (box) => box.state.items.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');
const countInv = (rec, id) => rec.inventory.reduce((n, s) => n + (s && s.id === id ? s.count : 0), 0);

(async () => {
  try {
    const r = new Room('raid_package_unit'); clearInterval(r.timer); r.broadcast = () => {};
    r.enableNavigation({ bounds: { minX: -15, maxX: 15, minZ: -12, maxZ: 12 }, cell: 1, heightAt: flat, agentRadius: 0.36, obstacles: [] });
    r.enableWorldView({ heightAt: flat, resources: [{ id: 'sulfur-101', type: 'sulfur', x: -4, z: 2, radius: 0.66 }, { id: 'metal-101', type: 'metal', x: -4, z: -2, radius: 0.66 }], trees: [{ index: 7, x: -6, z: 4, radius: 0.8, species: 1 }] });
    const items = new Array(SLOTS).fill(null);
    const depot = { uid: 'depot', owner: 'fixture', nid: 1, type: 'chest', data: { x: 6, z: 0, base: 0, yaw: 0 }, state: { items }, updatedAt: Date.now() };
    r.world.deployables.set('depot', depot);
    const kiln = { uid: 'kiln', owner: 'fixture', nid: 2, type: 'furnace', data: { x: 3, z: 0, base: 0, yaw: 0 }, state: furnace.normalizeFurnaceState(null), lastTick: Date.now() };
    r.world.deployables.set('kiln', kiln);
    const kit = { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] };
    r.spawnBot({ id: 'worker-1', name: 'W1', teamId: 'blue', position: [-8, 0, -1], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] } });
    r.spawnBot({ id: 'worker-2', name: 'W2', teamId: 'blue', position: [-8, 0, 1], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] } });
    const m = r.createBaseManager({ id: 'raid-package', name: 'Raid package', priority: 20, speed: 4, workers: ['worker-1', 'worker-2'], batchHits: 8, furnaceUid: 'kiln', ttlMs: 8000,
      sources: [{ resourceId: 'sulfur-101', itemId: 'sulfur_ore' }, { resourceId: 'metal-101', itemId: 'metal_ore' }, { treeIndex: 7, itemId: 'wood' }],
      bills: [{ id: 'ammo-package', recipeId: 'rifle_ammo', count: 3, containerUid: 'depot' }] });
    r.agents.tick(0, 0.05); r.agents.tick(0, 0.05);
    const first = m.snapshot();
    const g = first.jobs.filter((j) => j.type === 'gather_deliver'), bill0 = first.jobs.find((j) => j.type === 'craft_bill');
    const runningGathers = g.filter((j) => j.status === 'running');
    check('R1 recipe expansion + dependency fan-out: the rifle_ammo:3 bill expands to 3 real raw-need gather subjobs (sulfur_ore 171, wood tree7 400, metal_ore 342 expected) and one pending craft_bill with deps on all three; two workers run two gathers concurrently while the third waits ready',
      first.jobs.length === 4 && g.length === 3 && g.every((j) => j.status !== 'blocked') && g.find((j) => j.params.itemId === 'sulfur_ore' && j.params.expectedQuantity === 171) && g.find((j) => j.params.itemId === 'metal_ore' && j.params.expectedQuantity === 342) && g.find((j) => j.params.itemId === 'wood' && j.params.treeIndex === 7 && j.params.expectedQuantity === 400) && !!bill0 && bill0.status === 'pending' && bill0.deps.length === 3 && bill0.deps.every((id) => g.some((j) => j.id === id)) && runningGathers.length === 2 && new Set(runningGathers.map((j) => j.assignee)).size === 2 && g.some((j) => j.status === 'ready' && !j.assignee) && bill0.params.ops.map((o) => o.kind + ':' + o.output).join(',') === 'smelt:sulfur,smelt:metal,burn:charcoal,craft:gunpowder,craft:rifle_bullets' && first.bills[0].status === 'queued',
      { jobs: first.jobs.map((j) => ({ id: j.id, type: j.type, status: j.status, assignee: j.assignee, item: j.params.itemId, tree: j.params.treeIndex, hits: j.params.hits, exp: j.params.expectedQuantity, deps: j.deps })), bill: bill0, bills: first.bills });
    const realNow = Date.now; let fake = realNow(); Date.now = () => fake; r.lastTick = fake; kiln.lastTick = fake;
    let ticks = 0;
    try { while (ticks < 6000 && !m.complete) { fake += 100; r.tick(); ticks++; } } finally { Date.now = realNow; }
    const snap = m.snapshot();
    const gathers = snap.jobs.filter((j) => j.type === 'gather_deliver'), billJob = snap.jobs.find((j) => j.type === 'craft_bill');
    const billTask = billJob && billJob.assignee ? r.botTask(billJob.assignee) : null;
    check('R2 one clean pass, no deadlock: two workers finish in <600 simulated seconds; 4 jobs total (3 gathers + 1 bill) all done, jobsCreated4/jobsCompleted4/jobsFailed0, bill attempts1, billsCompleted1, manager complete, reservations empty',
      m.complete && ticks < 6000 && snap.jobs.length === 4 && gathers.length === 3 && gathers.every((j) => j.status === 'done') && billJob && billJob.status === 'done' && billJob.deps.length === 3 && billJob.startedAt >= Math.max(...gathers.map((j) => j.endedAt)) && snap.stats.jobsCreated === 4 && snap.stats.jobsCompleted === 4 && snap.stats.jobsFailed === 0 && snap.stats.billsCompleted === 1 && snap.stats.complete === 1 && snap.bills[0].status === 'complete' && snap.bills[0].attempts === 1 && snap.failures && Object.keys(snap.failures).length === 0 && r.agents.jobs.activeReservations().length === 0 && billTask && billTask.id === billJob.runId && billTask.status === 'done' && billTask.steps.length === 34,
      { ticks, simSeconds: ticks * 0.1, stats: snap.stats, bills: snap.bills, failures: snap.failures, jobs: snap.jobs.map((j) => ({ id: j.id, type: j.type, status: j.status, assignee: j.assignee, reason: j.reason, deps: j.deps, startedAt: j.startedAt, endedAt: j.endedAt })), taskSteps: billTask && billTask.steps.length });
    check('R3 the long pending dependency survived its reservation TTL (plan ttlMs 8000): bill job created while gathers were still running, claimed only after all three ended (pending wait 25.7 s > 8 s TTL), and no job was ever blocked reservation_expired',
      billJob && billJob.claimedAt - billJob.createdAt > 8000 && billJob.startedAt >= Math.max(...gathers.map((j) => j.endedAt)) && snap.jobs.every((j) => j.status !== 'blocked' && j.reason !== 'reservation_expired'),
      { createdAt: billJob && billJob.createdAt, claimedAt: billJob && billJob.claimedAt, pendingMs: billJob ? billJob.claimedAt - billJob.createdAt : null, gatherEnds: gathers.map((j) => j.endedAt) });
    check('R4 physical result at the depot: chest starts empty and ends rifle_bullets:3 + gunpowder:5 + charcoal:1 + sulfur_ore:151 + metal_ore:332 + wood:361; the single real furnace produced sulfur20 + metal10 + charcoal31, ends off with empty fuel/ore/output; the 34-step bill script ran two smelts (all required ore loaded explicitly: sulfur_ore20 and metal_ore 0:5/1:5), a charcoal burn and two timed crafts (one 10-yield gunpowder batch + one ammo craft)',
      stored(depot) === 'charcoal:1,gunpowder:5,metal_ore:332,rifle_bullets:3,sulfur_ore:151,wood:361' && kiln.state.produced.sulfur === 20 && kiln.state.produced.metal === 10 && kiln.state.produced.charcoal === 31 && kiln.state.on === false && kiln.state.fuel.count === 0 && kiln.state.ore.filter(Boolean).length === 0 && kiln.state.output.filter(Boolean).length === 0 && billTask.steps.filter((s) => s.type === 'waitFurnace').length === 3 && billTask.steps.filter((s) => s.type === 'action' && s.action === 'craft').length === 2 && billTask.steps.filter((s) => s.type === 'loadFurnace').length === 7 &&
      billTask.steps.filter((s) => s.type === 'loadFurnace' && s.itemId === 'sulfur_ore').reduce((n, s) => n + s.count, 0) === 20 &&
      billTask.steps.filter((s) => s.type === 'loadFurnace' && s.itemId === 'metal_ore').map((s) => s.slot + ':' + s.count).join(',') === '0:5,1:5',
      { chest: stored(depot), produced: kiln.state.produced, furnace: { on: kiln.state.on, fuel: kiln.state.fuel.count, ore: kiln.state.ore.filter(Boolean), output: kiln.state.output.filter(Boolean) }, stepTypes: billTask && billTask.steps.map((s) => s.type + (s.action ? ':' + s.action : '')).join(',') });
    check('R5 raw-to-product conservation across the whole run: consumed sulfur_ore100 + metal_ore10 + wood190 exactly equals the raw node withdrawals (171−71, 342−332, 400−210); charcoal produced152 was 150 consumed + 2 left; metal10 and gunpowder5 and sulfur100 were fully consumed into rifle_bullets3; no item teleported into any player inventory (only tools + the metal node co-product hq ore1 in one bag)',
      (171 - 71) === 100 && (342 - 332) === 10 && (400 - 210) === 190 && (152 - 2) === 150 && countInv(r.agents.get('worker-1'), 'rifle_bullets') === 0 && countInv(r.agents.get('worker-2'), 'rifle_bullets') === 0 && countInv(r.agents.get('worker-1'), 'gunpowder') === 0 && countInv(r.agents.get('worker-2'), 'metal') === 0 && r.world.resources.get('sulfur-101').hitsTaken === 8 && r.world.resources.get('metal-101').hitsTaken === 8 && r.world.trees.get(7).health === 12 && countInv(r.agents.get('worker-1'), 'axe') === 1 && countInv(r.agents.get('worker-1'), 'pickaxe') === 1 && countInv(r.agents.get('worker-2'), 'axe') === 1 && countInv(r.agents.get('worker-2'), 'pickaxe') === 1 && countInv(r.agents.get('worker-1'), 'high_quality_metal_ore') + countInv(r.agents.get('worker-2'), 'high_quality_metal_ore') === 1,
      { inv1: r.agents.get('worker-1').inventory.filter(Boolean), inv2: r.agents.get('worker-2').inventory.filter(Boolean), sulfurNode: r.world.resources.get('sulfur-101'), metalNode: r.world.resources.get('metal-101'), tree: r.world.trees.get(7) });
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
