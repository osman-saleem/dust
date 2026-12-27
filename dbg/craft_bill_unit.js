'use strict';
// Phase 5 recipe-driven craft bills: BaseManager expands a desired output with
// the pure ProductionPlanner, then a real worker withdraws every ingredient
// from a real chest, runs the real timed craft action and deposits the product
// back into that chest. Smelting-dependent bills stay explicit gaps until real
// smelt jobs exist. Run: node dbg/craft_bill_unit.js
const { Room } = require('../server/room');
const config = require('../server/config');
const { countInventory } = require('../server/agents/actions');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2400); } catch (e) { return String(detail); } })())); }
const flat = () => 0;
const SLOTS = config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows;
function makeRoom(name) {
  const r = new Room(name); clearInterval(r.timer); r.broadcast = () => {};
  r.enableNavigation({ bounds: { minX: -15, maxX: 15, minZ: -12, maxZ: 12 }, cell: 1, heightAt: flat, agentRadius: 0.36, obstacles: [] });
  r.enableWorldView({ heightAt: flat });
  return r;
}
function addChest(r, uid, x, z, stacks) {
  const items = new Array(SLOTS).fill(null);
  stacks.forEach(([id, count], i) => { items[i] = { id, count }; });
  const box = { uid, owner: 'fixture', nid: 1, type: 'chest', data: { x, z, base: 0, yaw: 0 }, state: { items }, updatedAt: Date.now() };
  r.world.deployables.set(uid, box); return box;
}
const itemCount = (box, id) => box.state.items.reduce((n, s) => n + (s && s.id === id ? s.count : 0), 0);
const stored = (box) => box.state.items.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');
function addBot(r, id, x, z) { r.spawnBot({ id, teamId: 'blue', name: id, position: [x, 0, z], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } }); }
function drive(r, m, max = 4000) { let n = 0; while (n < max && !m.complete) { r.agents.tick(0, 0.05); n++; } return n; }

(async () => {
  try {
    // A — one build_plan bill from a real chest of 20 wood.
    {
      const r = makeRoom('craft_bill_a'); const box = addChest(r, 'yard', 6, 0, [['wood', 20]]); addBot(r, 'crafter', -8, 0);
      const m = r.createBaseManager({ id: 'bill-yard', name: 'Bill yard', priority: 20, speed: 4, workers: ['crafter'], bills: [{ id: 'make-plan', recipeId: 'build_plan', count: 1, containerUid: 'yard' }] });
      const ticks = drive(r, m); const snap = m.snapshot(); const rec = r.agents.get('crafter'); const task = r.botTask('crafter'); const job = snap.jobs[0];
      check('A1 a craft bill is expanded by ProductionPlanner into one real craft_bill job executed by the worker through withdraw → timed craft → deposit',
        m.complete && ticks < 4000 && snap.jobs.length === 1 && job.type === 'craft_bill' && job.status === 'done' && job.params.batches === 1 && job.params.ops.length === 1 && job.params.ops[0].recipeId === 'build_plan' && JSON.stringify(job.params.ops[0].cost) === '{"wood":20}' && task.status === 'done' && task.steps.map((s) => s.type).join(',') === 'withdraw,action,deposit' && task.steps[1].action === 'craft' && task.steps[1].result && task.steps[1].result.outId === 'build_plan' && task.steps[1].result.durationMs === 5000 && task.steps[2].result && task.steps[2].result.count === 1,
        { ticks, job, steps: task.steps.map((s) => ({ type: s.type, status: s.status, action: s.action, result: s.result })) });
      check('A2 physical conservation: chest 20 wood → 0 wood + 1 build_plan, worker ends tools-only, bill completes, reservations empty and no derived ledger leaks into the save export',
        itemCount(box, 'wood') === 0 && itemCount(box, 'build_plan') === 1 && stored(box) === 'build_plan:1' && countInventory(rec, 'wood') === 0 && countInventory(rec, 'build_plan') === 0 && countInventory(rec, 'axe') === 1 && rec.inventory.filter(Boolean).length === 1 && snap.bills.length === 1 && snap.bills[0].status === 'complete' && snap.stats.billsCompleted === 1 && snap.stats.jobsCompleted === 1 && r.agents.jobs.activeReservations().length === 0 && !JSON.stringify(r.exportState().agents).includes('"jobs"') && !JSON.stringify(r.exportState()).includes('"reservations"'),
        { items: stored(box), inv: rec.inventory.filter(Boolean), stats: snap.stats, bills: snap.bills });
    }
    // B — a two-batch bill must scale the planner cost and run the timed craft twice.
    {
      const r = makeRoom('craft_bill_b'); const box = addChest(r, 'yard', 6, 0, [['wood', 50]]); addBot(r, 'crafter', -8, 0);
      const m = r.createBaseManager({ id: 'bill-multi', name: 'Bill multi', priority: 20, speed: 4, workers: ['crafter'], bills: [{ recipeId: 'build_plan', count: 2, containerUid: 'yard' }] });
      drive(r, m); const snap = m.snapshot(); const task = r.botTask('crafter'); const job = snap.jobs[0];
      check('B1 a two-batch bill scales the planner cost to 40 wood, runs two separate 5 s craft actions and deposits the whole 2-plan output while 10 wood stays in the chest',
        m.complete && snap.jobs.length === 1 && job.params.batches === 2 && job.params.ops[0].batches === 2 && job.params.ops[0].cost.wood === 40 && task.steps.filter((s) => s.type === 'action').length === 2 && task.steps.map((s) => s.type).join(',') === 'withdraw,action,action,deposit' && task.steps[1].result.outCount === 1 && task.steps[2].result.outCount === 1 && task.steps[3].result.count === 2 && itemCount(box, 'build_plan') === 2 && box.state.items.filter((s) => s && s.id === 'build_plan').length === 2 && itemCount(box, 'wood') === 10 && stored(box) === 'build_plan:1,build_plan:1,wood:10',
        { items: stored(box), stats: snap.stats, params: job && job.params, stepResults: task.steps.map((s) => s.result) });
    }
    // C — missing ingredients are an explicit gap; restocking makes the manager replan from live stock.
    {
      const r = makeRoom('craft_bill_c'); const box = addChest(r, 'yard', 6, 0, [['wood', 5]]); addBot(r, 'crafter', -8, 0);
      const m = r.createBaseManager({ id: 'bill-gap', name: 'Bill gap', priority: 20, speed: 4, workers: ['crafter'], bills: [{ recipeId: 'build_plan', count: 1, containerUid: 'yard' }] });
      for (let n = 0; n < 40; n++) r.agents.tick(0, 0.05);
      const b0 = m.snapshot();
      check('C1 a bill whose craft ingredients are missing is reported as a blocked plan gap (raw_materials_needed) with no job, no stock change and no completion',
        !m.complete && b0.bills[0].status === 'blocked' && b0.bills[0].gap === 'raw_materials_needed' && b0.bills[0].gapDetail && b0.bills[0].gapDetail.wood === 15 && b0.jobs.length === 0 && stored(box) === 'wood:5',
        { bills: b0.bills, jobs: b0.jobs, items: stored(box) });
      box.state.items[0].count = 20;
      const ticks = drive(r, m); const snap = m.snapshot();
      check('C2 restocking the missing wood makes the next tick replan from live stock and complete the same bill physically (20 wood → 1 plan)',
        m.complete && ticks < 4000 && snap.jobs.length === 1 && snap.jobs[0].status === 'done' && stored(box) === 'build_plan:1' && snap.bills[0].status === 'complete' && snap.bills[0].gap === null && snap.bills[0].gapDetail === null,
        { ticks, items: stored(box), bills: snap.bills, stats: snap.stats });
    }
    // D — a smelting-dependent bill is an honest gap; with real smelted intermediates it executes.
    {
      const r = makeRoom('craft_bill_d'); const box = addChest(r, 'yard', 6, 0, [['sulfur_ore', 40], ['wood', 200]]); addBot(r, 'crafter', -8, 0);
      const m = r.createBaseManager({ id: 'bill-gunpowder', name: 'Bill gunpowder', priority: 20, speed: 4, workers: ['crafter'], bills: [{ id: 'make-gp', recipeId: 'gunpowder', count: 1, containerUid: 'yard' }] });
      for (let n = 0; n < 20; n++) r.agents.tick(0, 0.05);
      const b0 = m.snapshot();
      check('D1 a smelt-dependent bill (gunpowder from raw sulfur_ore/wood) with no furnace configured is an explicit unknown_furnace gap: no fabricated job, nothing consumed, no completion',
        !m.complete && b0.jobs.length === 0 && b0.bills[0].status === 'blocked' && b0.bills[0].gap === 'unknown_furnace' && stored(box) === 'sulfur_ore:40,wood:200',
        { bills: b0.bills, jobs: b0.jobs, items: stored(box) });
      box.state.items.push({ id: 'sulfur', count: 20 }, { id: 'charcoal', count: 30 });
      drive(r, m); const snap = m.snapshot(); const task = r.botTask('crafter'); const job = snap.jobs[0];
      check('D2 once real sulfur 20 + charcoal 30 sit in the chest the same bill plans one gunpowder craft, withdraws both intermediates, runs the 5 s craft and deposits gunpowder 10 (one craft batch yields 10; ore/wood untouched)',
        m.complete && snap.jobs.length === 1 && job.type === 'craft_bill' && job.status === 'done' && job.params.ops.length === 1 && job.params.ops[0].recipeId === 'gunpowder' && job.params.ops[0].cost.sulfur === 20 && job.params.ops[0].cost.charcoal === 30 && itemCount(box, 'gunpowder') === 10 && stored(box) === 'gunpowder:10,sulfur_ore:40,wood:200' && task.steps.map((s) => s.type).join(',') === 'withdraw,withdraw,action,deposit' && task.steps[2].result.outId === 'gunpowder',
        { job: job && { type: job.type, status: job.status, ops: job.params.ops }, items: stored(box), steps: task.steps.map((s) => ({ type: s.type, action: s.action, status: s.status })) });
    }
    // E — human steals the reserved ingredient before the withdraw; the real worker fails, the bill reopens, then recovers when stock returns.
    {
      const r = makeRoom('craft_bill_e'); const box = addChest(r, 'yard', 6, 0, [['wood', 20]]); addBot(r, 'crafter', -8, 0);
      const m = r.createBaseManager({ id: 'bill-theft', name: 'Bill theft', priority: 20, speed: 4, workers: ['crafter'], maxAttempts: 2, bills: [{ id: 'make-plan', recipeId: 'build_plan', count: 1, containerUid: 'yard' }] });
      let sawRunning = false;
      for (let n = 0; n < 600; n++) { r.agents.tick(0, 0.05); const s = m.snapshot(); if (s.jobs.length === 1 && s.jobs[0].status === 'running') { sawRunning = true; break; } }
      box.state.items[0].count = 0; // stolen while the job holds the craft_container reservation
      let failed = false, blocked = false;
      for (let n = 0; n < 1200; n++) { r.agents.tick(0, 0.05); const s = m.snapshot(); if (s.jobs.some((j) => j.status === 'failed')) failed = true; if (s.bills[0].status === 'blocked' && s.bills[0].gap === 'raw_materials_needed') { blocked = true; break; } }
      const afterFail = m.snapshot();
      check('E1 stealing the reserved wood mid-job makes the real withdraw fail insufficient_items: job failed, bill reopens then reports raw_materials_needed instead of pretending stock exists',
        sawRunning && failed && blocked && afterFail.stats.jobsFailed === 1 && afterFail.bills[0].status === 'blocked' && afterFail.bills[0].gap === 'raw_materials_needed' && afterFail.jobs.length === 1 && afterFail.jobs[0].status === 'failed' && itemCount(box, 'build_plan') === 0,
        { sawRunning, failed, blocked, jobs: afterFail.jobs.map((j) => ({ id: j.id, status: j.status, reason: j.reason })), bills: afterFail.bills, stats: afterFail.stats });
      box.state.items[0].count = 20; // owner puts the stolen wood back
      const ticks = drive(r, m); const snap = m.snapshot();
      check('E2 restored ingredients let the manager retry the bill from live stock; a second real job completes (20 wood → 1 plan), attempts and failure counts stay honest, no reservation remains',
        m.complete && ticks < 4000 && snap.jobs.length === 2 && snap.jobs[0].status === 'failed' && snap.jobs[1].status === 'done' && snap.stats.jobsFailed === 1 && snap.stats.jobsCompleted === 1 && snap.bills[0].attempts === 2 && snap.bills[0].status === 'complete' && stored(box) === 'build_plan:1' && r.agents.jobs.activeReservations().length === 0,
        { ticks, items: stored(box), jobs: snap.jobs.map((j) => ({ id: j.id, status: j.status, reason: j.reason })), bills: snap.bills, stats: snap.stats });
    }
    // F — two bills sharing one chest are serialized by the craft_container reservation, then both finish.
    {
      const r = makeRoom('craft_bill_f'); const box = addChest(r, 'yard', 6, 0, [['wood', 120], ['stone', 200]]); addBot(r, 'crafter', -8, 0);
      const m = r.createBaseManager({ id: 'bill-two', name: 'Bill two', priority: 20, speed: 4, workers: ['crafter'], bills: [{ id: 'plans', recipeId: 'build_plan', count: 1, containerUid: 'yard' }, { id: 'kiln', recipeId: 'furnace', count: 1, containerUid: 'yard' }] });
      const ticks = drive(r, m); const snap = m.snapshot(); const task = r.botTask('crafter');
      check('F1 two bills on one chest are serialized by the craft_container reservation and both physically complete: build_plan (20 wood) first, then furnace (200 stone + 100 wood) → chest holds build_plan 1 + furnace 1',
        m.complete && ticks < 8000 && snap.jobs.length === 2 && snap.jobs.every((j) => j.status === 'done' && j.type === 'craft_bill') && snap.jobs.map((j) => j.params.itemId).join(',') === 'build_plan,furnace' && snap.bills.every((b) => b.status === 'complete') && stored(box) === 'build_plan:1,furnace:1' && r.agents.jobs.activeReservations().length === 0 && snap.stats.billsCompleted === 2 && task.status === 'done',
        { ticks, jobs: snap.jobs.map((j) => ({ id: j.id, item: j.params.itemId, status: j.status, created: j.createdAt, started: j.startedAt, ended: j.endedAt })), bills: snap.bills, items: stored(box), stats: snap.stats });
    }
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
