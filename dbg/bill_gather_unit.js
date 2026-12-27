'use strict';
// Phase 5 recipe-expanding BaseManager: a production bill with a missing raw
// input posts real gather_deliver subjobs against configured live source nodes
// into the bill's chest; the bill job depends on those subjobs (JobBoard deps)
// and can only run after the materials have physically arrived. Covers the
// full raw-node → ore → smelt → charcoal burn → craft chain and dependency
// failure/recovery. Run: node dbg/bill_gather_unit.js
const { Room } = require('../server/room');
const config = require('../server/config');
const furnace = require('../server/furnace');
const { countInventory } = require('../server/agents/actions');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(detail); } })())); }
const flat = () => 0;
const SLOTS = config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows;
const SULFUR_SOURCE = [{ id: 'sulfur-101', type: 'sulfur', x: -4, z: 2, radius: 0.66 }];
function makeRoom(name, resources) {
  const r = new Room(name); clearInterval(r.timer); r.broadcast = () => {};
  r.enableNavigation({ bounds: { minX: -15, maxX: 15, minZ: -12, maxZ: 12 }, cell: 1, heightAt: flat, agentRadius: 0.36, obstacles: [] });
  r.enableWorldView({ heightAt: flat, ...(resources ? { resources } : {}) });
  return r;
}
function addChest(r, uid, x, z, stacks) {
  const items = new Array(SLOTS).fill(null);
  stacks.forEach(([id, count], i) => { items[i] = { id, count }; });
  const box = { uid, owner: 'fixture', nid: 1, type: 'chest', data: { x, z, base: 0, yaw: 0 }, state: { items }, updatedAt: Date.now() };
  r.world.deployables.set(uid, box); return box;
}
function addFurnace(r, uid, x, z) {
  const f = { uid, owner: 'fixture', nid: 2, type: 'furnace', data: { x, z, base: 0, yaw: 0 }, state: furnace.normalizeFurnaceState(null), lastTick: Date.now() };
  r.world.deployables.set(uid, f); return f;
}
const stored = (box) => box.state.items.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');
function addBot(r, id, x, z) { r.spawnBot({ id, teamId: 'blue', name: id, position: [x, 0, z], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] } }); }
// Advance the real Room clock (furnace simulation + agents) in 100 ms steps.
function driveClock(r, furnaces, done, max = 8000) {
  const realNow = Date.now; let fake = realNow(); let n = 0;
  Date.now = () => fake; r.lastTick = fake; for (const f of furnaces) f.lastTick = fake;
  try { while (n++ < max && !done()) { fake += 100; r.tick(); } } finally { Date.now = realNow; }
  return n;
}
function gunpowderPlan(r) {
  return r.createBaseManager({ id: 'gp-chain', name: 'GP chain', priority: 20, speed: 4, workers: ['smelter'], furnaceUid: 'kiln', batchHits: 4,
    sources: [{ resourceId: 'sulfur-101', itemId: 'sulfur_ore' }],
    bills: [{ id: 'make-gp', recipeId: 'gunpowder', count: 1, containerUid: 'yard' }] });
}

(async () => {
  try {
    // G — full raw-node → gunpowder chain through gather subjob + dependency.
    {
      const r = makeRoom('bill_gather_g', SULFUR_SOURCE); const box = addChest(r, 'yard', 6, 0, [['wood', 300]]); const kiln = addFurnace(r, 'kiln', 3, 0); addBot(r, 'smelter', -8, 0);
      const m = gunpowderPlan(r);
      r.agents.tick(0, 0.05); r.agents.tick(0, 0.05);
      const mid = m.snapshot(); const gather0 = mid.jobs.find((j) => j.type === 'gather_deliver'), bill0 = mid.jobs.find((j) => j.type === 'craft_bill');
      check('G1 a raw-need bill with a live configured source posts a real gather_deliver subjob into the bill chest (sulfur_ore, hits4, expected85) and the craft_bill job is created with that gather job as a dependency, still pending (not running) until the ore physically arrives',
        mid.jobs.length === 2 && !!gather0 && !!bill0 && gather0.params.itemId === 'sulfur_ore' && gather0.params.resourceId === 'sulfur-101' && gather0.params.containerUid === 'yard' && gather0.params.hits === 4 && gather0.params.expectedQuantity === 85 && ['running', 'claimed', 'ready'].includes(gather0.status) && bill0.status === 'pending' && Array.isArray(bill0.deps) && bill0.deps.length === 1 && bill0.deps[0] === gather0.id && bill0.params.ops.map((o) => o.kind + ':' + o.output).join(',') === 'smelt:sulfur,burn:charcoal,craft:gunpowder' && m.snapshot().bills[0].status === 'queued' && stored(box) === 'wood:300',
        { mid: { jobs: mid.jobs.map((j) => ({ id: j.id, type: j.type, status: j.status, deps: j.deps, params: { itemId: j.params.itemId, resourceId: j.params.resourceId, expected: j.params.expectedQuantity, ops: j.params.ops && j.params.ops.map((o) => o.kind + ':' + o.output) } })), reservations: r.agents.jobs.activeReservations().map((x) => ({ kind: x.kind, key: x.key, jobId: x.jobId })), bills: mid.bills, items: stored(box) } });
      const ticks = driveClock(r, [kiln], () => m.complete, 8000);
      const snap = m.snapshot(); const rec = r.agents.get('smelter'); const gather = snap.jobs.find((j) => j.type === 'gather_deliver'), billJob = snap.jobs.find((j) => j.type === 'craft_bill');
      check('G2 the gather subjob really mines the source node and deposits 85 sulfur_ore into the chest; only then does the dependent craft_bill job run the 19-step smelt/burn/craft script and finish the bill',
        m.complete && ticks < 8000 && snap.jobs.length === 2 && gather.status === 'done' && billJob.status === 'done' && billJob.deps.length === 1 && billJob.deps[0] === gather.id && gather.startedAt <= billJob.startedAt && gather.endedAt <= billJob.startedAt + 1 && snap.bills[0].status === 'complete' && snap.bills[0].attempts === 1 && snap.stats.jobsCreated === 2 && snap.stats.jobsCompleted === 2 && snap.stats.jobsFailed === 0 && snap.stats.billsCompleted === 1 && r.agents.jobs.activeReservations().length === 0,
        { ticks, jobs: snap.jobs.map((j) => ({ id: j.id, type: j.type, status: j.status, deps: j.deps, startedAt: j.startedAt, endedAt: j.endedAt })), stats: snap.stats, bills: snap.bills });
      check('G3 end-to-end physical conservation from raw node to gunpowder: sulfur node took exactly 4 hits; chest starts wood300 and ends gunpowder10 + charcoal1 + sulfur_ore65 + wood261; furnace produced sulfur20 + charcoal31; worker ends tools-only (axe+pickaxe) with no loose ingredients',
        r.world.resources.get('sulfur-101').hitsTaken === 4 && stored(box) === 'charcoal:1,gunpowder:10,sulfur_ore:65,wood:261' && kiln.state.produced.sulfur === 20 && kiln.state.produced.charcoal === 31 && kiln.state.on === false && kiln.state.fuel.count === 0 && kiln.state.ore.filter(Boolean).length === 0 && kiln.state.output.filter(Boolean).length === 0 && countInventory(rec, 'axe') === 1 && countInventory(rec, 'pickaxe') === 1 && rec.inventory.filter(Boolean).length === 2 && countInventory(rec, 'sulfur_ore') === 0 && countInventory(rec, 'sulfur') === 0,
        { hitsTaken: r.world.resources.get('sulfur-101'), stored: stored(box), produced: kiln.state.produced, inv: rec.inventory.filter(Boolean) });
    }
    // H — raw need with no configured source stays an honest gap.
    {
      const r = makeRoom('bill_gather_h'); const box = addChest(r, 'yard', 6, 0, [['wood', 300]]); addFurnace(r, 'kiln', 3, 0); addBot(r, 'smelter', -8, 0);
      const m = r.createBaseManager({ id: 'gp-gap', name: 'GP gap', priority: 20, speed: 4, workers: ['smelter'], furnaceUid: 'kiln', bills: [{ recipeId: 'gunpowder', count: 1, containerUid: 'yard' }] });
      for (let n = 0; n < 20; n++) r.agents.tick(0, 0.05);
      const snap = m.snapshot();
      check('H a raw-need bill with NO configured source stays blocked raw_materials_needed with gapDetail sulfur_ore20: no gather/craft job posted, chest untouched, nothing completes',
        !m.complete && snap.jobs.length === 0 && snap.bills[0].status === 'blocked' && snap.bills[0].gap === 'raw_materials_needed' && snap.bills[0].gapDetail && snap.bills[0].gapDetail.sulfur_ore === 20 && stored(box) === 'wood:300',
        { bills: snap.bills, jobs: snap.jobs, items: stored(box) });
    }
    // I — gather subjob fails → dependent bill job blocks → source restored → retry completes physically.
    {
      const r = makeRoom('bill_gather_i', SULFUR_SOURCE); const box = addChest(r, 'yard', 6, 0, [['wood', 300]]); const kiln = addFurnace(r, 'kiln', 3, 0); addBot(r, 'smelter', -8, 0);
      const m = gunpowderPlan(r);
      r.agents.tick(0, 0.05);
      // Source vanishes while the worker is on its way (record exists only after a hit).
      const srcHad = r.world.resources.get('sulfur-101');
      r.world.resources.set('sulfur-101', { ...(srcHad || {}), id: 'sulfur-101', type: 'sulfur', health: 0, alive: false, hitsTaken: 0 });
      let depBlocked = false, failed = false;
      const realNow = Date.now; let fake = realNow(); Date.now = () => fake; r.lastTick = fake; kiln.lastTick = fake;
      try {
        for (let k = 0; k < 500; k++) { fake += 100; r.tick(); const s = m.snapshot(); if (s.jobs.some((j) => j.type === 'gather_deliver' && j.status === 'failed')) failed = true; if (s.jobs.some((j) => j.type === 'craft_bill' && j.status === 'blocked' && j.reason === 'dependency_failed') && s.bills[0].status === 'blocked' && s.bills[0].gap === 'raw_materials_needed') { depBlocked = true; break; } }
        const afterFail = m.snapshot();
        check('I1 when the real gather subjob fails (node vanished → target_gone), the dependent bill job becomes blocked with dependency_failed and the manager re-reports raw_materials_needed instead of running a bill on missing ore',
          failed && depBlocked && afterFail.jobs.length === 2 && afterFail.jobs[0].status === 'failed' && afterFail.jobs[1].type === 'craft_bill' && afterFail.jobs[1].status === 'blocked' && afterFail.jobs[1].reason === 'dependency_failed' && afterFail.stats.jobsFailed === 1 && stored(box) === 'wood:300' && r.agents.jobs.activeReservations().length === 0,
          { failed, depBlocked, jobs: afterFail.jobs.map((j) => ({ id: j.id, type: j.type, status: j.status, reason: j.reason })), bills: afterFail.bills, stats: afterFail.stats, items: stored(box) });
        if (srcHad) r.world.resources.set('sulfur-101', srcHad); else r.world.resources.delete('sulfur-101');
        let ticks = 0; while (ticks++ < 8000 && !m.complete) { fake += 100; r.tick(); }
        const snap = m.snapshot(), rec = r.agents.get('smelter');
        const statuses = snap.jobs.map((j) => j.type + ':' + j.status).join(',');
        check('I2 restoring the source lets the manager post fresh gather+craft jobs (deps again wired) that really mine the node, smelt, burn charcoal and craft gunpowder: chest gunpowder10+charcoal1+sulfur_ore65+wood261, attempts2, one failed job recorded, reservations empty, worker tools-only',
          m.complete && ticks < 8000 && statuses === 'gather_deliver:failed,craft_bill:blocked,gather_deliver:done,craft_bill:done' && snap.stats.jobsFailed === 1 && snap.stats.jobsCompleted === 2 && snap.stats.billsCompleted === 1 && snap.bills[0].status === 'complete' && snap.bills[0].attempts === 2 && stored(box) === 'charcoal:1,gunpowder:10,sulfur_ore:65,wood:261' && kiln.state.produced.sulfur === 20 && kiln.state.produced.charcoal === 31 && countInventory(rec, 'axe') === 1 && countInventory(rec, 'pickaxe') === 1 && rec.inventory.filter(Boolean).length === 2 && r.agents.jobs.activeReservations().length === 0,
          { ticks, statuses, stats: snap.stats, bills: snap.bills, items: stored(box), produced: kiln.state.produced, inv: rec.inventory.filter(Boolean), jobs: snap.jobs.map((j) => ({ id: j.id, type: j.type, status: j.status, deps: j.deps, reason: j.reason })) });
      } finally { Date.now = realNow; }
    }
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
