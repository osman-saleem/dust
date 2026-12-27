'use strict';
// Phase 5 recipe-driven furnace execution: BaseManager smelt bills run a real
// furnace through load → light → waitFurnace → unload → deposit, including the
// charcoal coproduct burn that a following craft needs. The real raw chain
// sulfur_ore + wood → sulfur (+ charcoal) → gunpowder completes physically.
// Run: node dbg/smelt_bill_unit.js
const { Room } = require('../server/room');
const config = require('../server/config');
const furnace = require('../server/furnace');
const { countInventory } = require('../server/agents/actions');
const { normalizeSteps } = require('../server/agents/worker');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(detail); } })())); }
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
function addFurnace(r, uid, x, z) {
  const f = { uid, owner: 'fixture', nid: 2, type: 'furnace', data: { x, z, base: 0, yaw: 0 }, state: furnace.normalizeFurnaceState(null), lastTick: Date.now() };
  r.world.deployables.set(uid, f); return f;
}
const itemCount = (box, id) => box.state.items.reduce((n, s) => n + (s && s.id === id ? s.count : 0), 0);
const stored = (box) => box.state.items.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');
function addBot(r, id, x, z) { r.spawnBot({ id, teamId: 'blue', name: id, position: [x, 0, z], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } }); }
// Advance the real Room clock (furnace simulation + agents) in 100 ms steps.
function driveClock(r, furnaces, done, max = 6000) {
  const realNow = Date.now; let fake = realNow(); let n = 0;
  Date.now = () => fake; r.lastTick = fake; for (const f of furnaces) f.lastTick = fake;
  try { while (n++ < max && !done()) { fake += 100; r.tick(); } } finally { Date.now = realNow; }
  return n;
}

(async () => {
  try {
    // step normalization contract for the new wait step.
    {
      const okStep = normalizeSteps([{ type: 'waitFurnace', furnaceUid: 'kiln', itemId: 'metal', count: 10, timeoutMs: 60000 }]);
      const badUid = normalizeSteps([{ type: 'waitFurnace', itemId: 'metal' }]);
      const badItem = normalizeSteps([{ type: 'waitFurnace', furnaceUid: 'kiln', itemId: 'nope' }]);
      check('S0 WorkerRunner accepts a validated waitFurnace step (uid, itemId, count, timeoutMs) and rejects a missing furnace uid or unknown item',
        okStep.ok && okStep.steps[0].type === 'waitFurnace' && okStep.steps[0].furnaceUid === 'kiln' && okStep.steps[0].itemId === 'metal' && okStep.steps[0].count === 10 && okStep.steps[0].timeoutMs === 60000 && !badUid.ok && badUid.reason === 'bad_wait_furnace' && !badItem.ok && badItem.reason === 'bad_furnace_item',
        { okStep, badUid, badItem });
    }
    // A — direct smelt bill: 10 metal from 10 metal_ore + furnace fuel wood.
    {
      const r = makeRoom('smelt_bill_a'); const box = addChest(r, 'yard', 6, 0, [['metal_ore', 20], ['wood', 300]]); const kiln = addFurnace(r, 'kiln', 3, 0); addBot(r, 'smelter', -8, 0);
      const m = r.createBaseManager({ id: 'smelt-metal', name: 'Smelt metal', priority: 20, speed: 4, workers: ['smelter'], furnaceUid: 'kiln', bills: [{ id: 'make-metal', itemId: 'metal', count: 10, containerUid: 'yard' }] });
      const ticks = driveClock(r, [kiln], () => m.complete, 4000);
      const snap = m.snapshot(), task = r.botTask('smelter'), rec = r.agents.get('smelter'), job = snap.jobs[0];
      check('A1 a smelt bill for metal 10 expands to one real smelt op (metal_ore 10, burn 30 s, fuel wood 17) executed by the worker through withdraw → load fuel/ore → light → waitFurnace → unload → deposit, filling BOTH real ore slots explicitly (slot 0: 5, slot 1: 5)',
        m.complete && ticks < 4000 && snap.jobs.length === 1 && job.type === 'craft_bill' && job.status === 'done' && job.params.ops.length === 1 && job.params.ops[0].kind === 'smelt' && job.params.ops[0].input === 'metal_ore' && job.params.ops[0].output === 'metal' && job.params.ops[0].count === 10 && job.params.ops[0].fuelWood === 17 && job.params.ops[0].burnSeconds === 30 && job.params.furnaceUid === 'kiln' && task.status === 'done' && task.steps.map((s) => s.type).join(',') === 'withdraw,withdraw,loadFurnace,loadFurnace,loadFurnace,operateFurnace,waitFurnace,unloadFurnace,deposit,deposit' && task.steps.filter((s) => s.type === 'loadFurnace' && s.itemId === 'metal_ore').map((s) => s.slot + ':' + s.count).join(',') === '0:5,1:5',
        { ticks, job: job && { type: job.type, status: job.status, ops: job.params.ops, furnaceUid: job.params.furnaceUid }, task: task && { status: task.status, reason: task.reason, steps: task.steps.map((s) => ({ type: s.type, status: s.status, reason: s.reason })) } });
      check('A2 physical conservation: chest metal_ore 20→10, wood 300→283, metal 10 and charcoal 13 deposited by the worker; the real furnace burned to empty (on=false, fuel0, ore empty, output empty) and recorded produced metal10/charcoal13; worker ends tools-only; reservations empty',
        stored(box) === 'charcoal:13,metal:10,metal_ore:10,wood:283' && kiln.state.on === false && kiln.state.fuel.count === 0 && kiln.state.ore.filter(Boolean).length === 0 && kiln.state.output.filter(Boolean).length === 0 && kiln.state.produced.metal === 10 && kiln.state.produced.charcoal === 13 && countInventory(rec, 'metal') === 0 && countInventory(rec, 'charcoal') === 0 && countInventory(rec, 'axe') === 1 && rec.inventory.filter(Boolean).length === 1 && snap.bills[0].status === 'complete' && snap.stats.billsCompleted === 1 && snap.stats.jobsCompleted === 1 && r.agents.jobs.activeReservations().length === 0,
        { stored: stored(box), furnace: { on: kiln.state.on, fuel: kiln.state.fuel.count, ore: kiln.state.ore.filter(Boolean), output: kiln.state.output.filter(Boolean), produced: kiln.state.produced }, inv: rec.inventory.filter(Boolean), stats: snap.stats, bills: snap.bills });
    }
    // B — the full intermediate chain: raw sulfur_ore + wood → smelt sulfur → charcoal co-product burn → craft gunpowder.
    {
      const r = makeRoom('smelt_bill_b'); const box = addChest(r, 'yard', 6, 0, [['sulfur_ore', 40], ['wood', 300]]); const kiln = addFurnace(r, 'kiln', 3, 0); addBot(r, 'crafter', -8, 0);
      const m = r.createBaseManager({ id: 'smelt-chain', name: 'Smelt chain', priority: 20, speed: 4, workers: ['crafter'], furnaceUid: 'kiln', bills: [{ id: 'make-gp', recipeId: 'gunpowder', count: 1, containerUid: 'yard' }] });
      const ticks = driveClock(r, [kiln], () => m.complete, 6000);
      const snap = m.snapshot(), task = r.botTask('crafter'), rec = r.agents.get('crafter'), job = snap.jobs[0];
      const kinds = job ? job.params.ops.map((o) => o.kind + ':' + o.output).join(',') : '';
      check('B1 raw gunpowder bill is expanded into smelt:sulfur (sulfur_ore 20, fuel wood 17, 30 s) → burn:charcoal (extra 17 charcoal from wood 22) → craft:gunpowder (sulfur 20 + charcoal 30), all in one bottom-up executable job',
        m.complete && ticks < 6000 && snap.jobs.length === 1 && job.type === 'craft_bill' && job.status === 'done' && kinds === 'smelt:sulfur,burn:charcoal,craft:gunpowder' && job.params.ops[0].input === 'sulfur_ore' && job.params.ops[0].count === 20 && job.params.ops[0].fuelWood === 17 && job.params.ops[0].charcoalProduced === 13 && job.params.ops[1].count === 17 && job.params.ops[1].wood === 22 && job.params.ops[2].recipeId === 'gunpowder' && job.params.ops[2].cost.sulfur === 20 && job.params.ops[2].cost.charcoal === 30 && task.status === 'done',
        { ticks, kinds, ops: job && job.params.ops, task: task && { status: task.status, reason: task.reason } });
      check('B2 the worker physically ran every stage in order: withdraw ore+wood, load fuel + both ore slots (sulfur_ore 10 in slot 0 + 10 in slot 1), light, waitFurnace, unload, deposit sulfur+charcoal, withdraw wood, load fuel, light, waitFurnace, unload, deposit charcoal, withdraw sulfur+charcoal, timed craft, deposit gunpowder',
        task.steps.map((s) => s.type).join(',') === 'withdraw,withdraw,loadFurnace,loadFurnace,loadFurnace,operateFurnace,waitFurnace,unloadFurnace,deposit,deposit,withdraw,loadFurnace,operateFurnace,waitFurnace,unloadFurnace,deposit,withdraw,withdraw,action,deposit' && task.steps.filter((s) => s.type === 'loadFurnace' && s.itemId === 'sulfur_ore').map((s) => s.slot + ':' + s.count).join(',') === '0:10,1:10' && task.steps.filter((s) => s.type === 'waitFurnace').length === 2 && task.steps.filter((s) => s.type === 'waitFurnace').every((s) => s.status === 'done' && s.result && s.result.on === false) && task.steps.filter((s) => s.type === 'action').every((s) => s.action === 'craft' && s.result && s.result.outId === 'gunpowder'),
        { steps: task.steps.map((s) => ({ type: s.type, status: s.status, reason: s.reason, action: s.action })) });
      check('B3 physical result: the real chest starts sulfur_ore40+wood300 and ends gunpowder10+sulfur_ore20+wood261+charcoal1 (one 10-yield gunpowder batch); the furnace really smelted sulfur20 and burned charcoal31 (planner-credited 30 plus one whole unit from carried fractional charcoal progress); furnace empty/off, worker tools-only; bill complete and reservations released',
        stored(box) === 'charcoal:1,gunpowder:10,sulfur_ore:20,wood:261' && kiln.state.produced.sulfur === 20 && kiln.state.produced.charcoal === 31 && kiln.state.on === false && kiln.state.fuel.count === 0 && kiln.state.ore.filter(Boolean).length === 0 && kiln.state.output.filter(Boolean).length === 0 && countInventory(rec, 'gunpowder') === 0 && countInventory(rec, 'sulfur') === 0 && countInventory(rec, 'charcoal') === 0 && countInventory(rec, 'axe') === 1 && rec.inventory.filter(Boolean).length === 1 && snap.bills[0].status === 'complete' && snap.stats.billsCompleted === 1 && snap.stats.jobsCompleted === 1 && snap.stats.jobsFailed === 0 && r.agents.jobs.activeReservations().length === 0,
        { stored: stored(box), produced: kiln.state.produced, furnace: { on: kiln.state.on, fuel: kiln.state.fuel.count, ore: kiln.state.ore.filter(Boolean), output: kiln.state.output.filter(Boolean) }, inv: rec.inventory.filter(Boolean), stats: snap.stats, bills: snap.bills });
    }
    // C — smelt bill without a real furnace / with missing fuel is a gap, not a fake job.
    {
      const r = makeRoom('smelt_bill_c'); const box = addChest(r, 'yard', 6, 0, [['metal_ore', 20], ['wood', 300]]); addBot(r, 'smelter', -8, 0);
      const m = r.createBaseManager({ id: 'smelt-gap', name: 'Smelt gap', priority: 20, speed: 4, workers: ['smelter'], bills: [{ itemId: 'metal', count: 10, containerUid: 'yard' }] });
      for (let n = 0; n < 30; n++) r.agents.tick(0, 0.05);
      const b0 = m.snapshot();
      check('C1 a smelt bill with neither a configured nor existing furnace reports blocked unknown_furnace with no job and no stock change',
        !m.complete && b0.jobs.length === 0 && b0.bills[0].status === 'blocked' && b0.bills[0].gap === 'unknown_furnace' && stored(box) === 'metal_ore:20,wood:300',
        { bills: b0.bills, jobs: b0.jobs, items: stored(box) });
      const r2 = makeRoom('smelt_bill_c2'); const box2 = addChest(r2, 'yard', 6, 0, [['metal_ore', 20], ['wood', 5]]); addFurnace(r2, 'kiln', 3, 0); addBot(r2, 'smelter', -8, 0);
      const m2 = r2.createBaseManager({ id: 'smelt-fuel-gap', name: 'Smelt fuel gap', priority: 20, speed: 4, workers: ['smelter'], furnaceUid: 'kiln', bills: [{ itemId: 'metal', count: 10, containerUid: 'yard' }] });
      for (let n = 0; n < 30; n++) r2.agents.tick(0, 0.05);
      const b1 = m2.snapshot();
      check('C2 a smelt bill with a real furnace but insufficient fuel wood is blocked raw_materials_needed (gapDetail wood 12) with no job, no consumption, no completion',
        !m2.complete && b1.jobs.length === 0 && b1.bills[0].status === 'blocked' && b1.bills[0].gap === 'raw_materials_needed' && b1.bills[0].gapDetail && b1.bills[0].gapDetail.wood === 12 && stored(box2) === 'metal_ore:20,wood:5',
        { bills: b1.bills, jobs: b1.jobs, items: stored(box2) });
    }
    // D — a running smelt job whose furnace is removed fails through the real worker path and recovers after the furnace returns.
    {
      const r = makeRoom('smelt_bill_d'); const box = addChest(r, 'yard', 6, 0, [['metal_ore', 20], ['wood', 300]]); const kiln = addFurnace(r, 'kiln', 3, 0); addBot(r, 'smelter', -8, 0);
      const m = r.createBaseManager({ id: 'smelt-recover', name: 'Smelt recover', priority: 20, speed: 4, workers: ['smelter'], furnaceUid: 'kiln', maxAttempts: 2, bills: [{ id: 'make-metal', itemId: 'metal', count: 10, containerUid: 'yard' }] });
      const realNow = Date.now; let fake = realNow(); Date.now = () => fake; r.lastTick = fake; kiln.lastTick = fake; let sawRunning = false, failed = false, blocked = false, n = 0;
      try {
        while (n++ < 2000 && !m.complete) { fake += 100; r.tick(); const s = m.snapshot(); if (s.jobs.length === 1 && s.jobs[0].status === 'running') { sawRunning = true; break; } }
        // Remove the furnace while the worker is walking to it: the next loadFurnace step fails as unknown_furnace.
        const saved = r.world.deployables.get('kiln'); r.world.deployables.delete('kiln');
        for (let k = 0; k < 600; k++) { fake += 100; r.tick(); const s = m.snapshot(); if (s.jobs.some((j) => j.status === 'failed')) failed = true; if (s.bills[0].status === 'blocked' && s.bills[0].gap === 'unknown_furnace') { blocked = true; break; } }
        const afterFail = m.snapshot(), recFail = r.agents.get('smelter');
        check('D1 removing the real furnace mid-job makes the worker fail unknown_furnace, the job is recorded failed and the bill reopens then blocks unknown_furnace with no metal produced; the ore+wood already withdrawn physically stay in the worker inventory',
          sawRunning && failed && blocked && afterFail.stats.jobsFailed === 1 && afterFail.jobs.length === 1 && afterFail.jobs[0].status === 'failed' && afterFail.jobs[0].reason === 'unknown_furnace' && stored(box) === 'metal_ore:10,wood:283' && countInventory(recFail, 'metal_ore') === 10 && countInventory(recFail, 'wood') === 17 && r.agents.jobs.activeReservations().length === 0,
          { sawRunning, failed, blocked, jobs: afterFail.jobs.map((j) => ({ id: j.id, status: j.status, reason: j.reason })), bills: afterFail.bills, items: stored(box), inv: recFail.inventory.filter(Boolean) });
        r.world.deployables.set('kiln', saved); saved.lastTick = fake;
        let ticks = 0; while (ticks++ < 4000 && !m.complete) { fake += 100; r.tick(); }
        const snap = m.snapshot(), rec = r.agents.get('smelter');
        check('D2 putting the furnace back lets the manager retry from live chest stock: a second real smelt job burns its own ore+wood to metal10+charcoal13, stats/failures honest, bill complete, no reservation; the earlier withdrawn ore10+wood17 remain physically in the worker bag (no duplication, no teleport)',
          m.complete && ticks < 4000 && snap.jobs.length === 2 && snap.jobs[0].status === 'failed' && snap.jobs[1].status === 'done' && snap.stats.jobsFailed === 1 && snap.stats.jobsCompleted === 1 && snap.bills[0].status === 'complete' && snap.bills[0].attempts === 2 && stored(box) === 'charcoal:13,metal:10,wood:266' && countInventory(rec, 'axe') === 1 && countInventory(rec, 'metal_ore') === 10 && countInventory(rec, 'wood') === 17 && rec.inventory.filter(Boolean).length === 3 && r.agents.jobs.activeReservations().length === 0,
          { ticks, items: stored(box), jobs: snap.jobs.map((j) => ({ id: j.id, status: j.status, reason: j.reason })), bills: snap.bills, stats: snap.stats, inv: rec.inventory.filter(Boolean) });
      } finally { Date.now = realNow; }
    }
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
