'use strict';
// Phase 5 cross-container aggregation: when no single candidate chest can run
// a bill, BaseManager plans from the summed live stock of the free candidates
// and the worker withdraws each ingredient from whichever chest holds it,
// depositing outputs into the primary (first free candidate) chest.
// Run: node dbg/cross_container_unit.js
const { Room } = require('../server/room');
const config = require('../server/config');
const furnace = require('../server/furnace');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(e); } })())); }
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
  (stacks || []).forEach(([id, count], i) => { items[i] = { id, count }; });
  const box = { uid, owner: 'fixture', nid: 1, type: 'chest', data: { x, z, base: 0, yaw: 0 }, state: { items }, updatedAt: Date.now() };
  r.world.deployables.set(uid, box); return box;
}
function addFurnace(r, uid, x, z) {
  const f = { uid, owner: 'fixture', nid: 2, type: 'furnace', data: { x, z, base: 0, yaw: 0 }, state: furnace.normalizeFurnaceState(null), lastTick: Date.now() };
  r.world.deployables.set(uid, f); return f;
}
function addBot(r, id, x, z) { r.spawnBot({ id, teamId: 'blue', name: id, position: [x, 0, z], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] } }); }
const stored = (box) => box.state.items.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');
function driveAgents(r, m, max = 6000) { let n = 0; while (n < max && !m.complete) { r.agents.tick(0, 0.05); n++; } return n; }
function driveClock(r, furnaces, done, max = 8000) {
  const realNow = Date.now; let fake = realNow(); let n = 0;
  Date.now = () => fake; r.lastTick = fake; for (const f of furnaces) f.lastTick = fake;
  try { while (n++ < max && !done()) { fake += 100; r.tick(); } } finally { Date.now = realNow; }
  return n;
}

(async () => {
  try {
    // A — neither chest alone has 20 wood; together they do (craft-only).
    {
      const r = makeRoom('cross_container_a'); const ca = addChest(r, 'ca', 6, 0, [['wood', 10]]); const cb = addChest(r, 'cb', 6, 3, [['wood', 10]]); addBot(r, 'crafter', -8, 0);
      const m = r.createBaseManager({ id: 'cross-a', name: 'Cross A', priority: 20, speed: 4, workers: ['crafter'],
        bills: [{ id: 'plan-bill', recipeId: 'build_plan', count: 1, containerUid: 'ca', containerUids: ['ca', 'cb'] }] });
      r.agents.tick(0, 0.05); r.agents.tick(0, 0.05);
      const mid = m.snapshot(), job = mid.jobs[0];
      check('A1 with ca wood10 and cb wood10 (neither alone suffices for build_plan needing 20; neither is source-coverable) the bill aggregates the free candidates: snapshot aggregate=true, containerUid ca (primary/first free), job params aggregateContainers [ca,cb], craft_bill running, and the expanded plan is one build_plan craft from 20 wood',
        mid.bills[0].aggregate === true && mid.bills[0].containerUid === 'ca' && mid.bills[0].status === 'queued' && mid.jobs.length === 1 && job.type === 'craft_bill' && Array.isArray(job.params.aggregateContainers) && job.params.aggregateContainers.join(',') === 'ca,cb' && job.params.ops.length === 1 && job.params.ops[0].recipeId === 'build_plan' && job.params.ops[0].cost.wood === 20 && stored(ca) === 'wood:10' && stored(cb) === 'wood:10',
        { bills: mid.bills, job: job && { type: job.type, status: job.status, params: { containerUid: job.params.containerUid, aggregateContainers: job.params.aggregateContainers, ops: job.params.ops } }, ca: stored(ca), cb: stored(cb) });
      const ticks = driveAgents(r, m);
      const snap = m.snapshot(), task = r.botTask('crafter'), rec = r.agents.get('crafter');
      check('A2 the aggregate script really withdraws 10 wood from ca and 10 from cb, runs the timed craft and deposits build_plan1 into the primary ca; both chests end ca=build_plan1, cb=empty; worker tools-only; jobsCompleted1/jobsFailed0/billsCompleted1, reservations empty',
        m.complete && ticks < 6000 && stored(ca) === 'build_plan:1' && stored(cb) === '' && snap.stats.jobsCompleted === 1 && snap.stats.jobsFailed === 0 && snap.stats.billsCompleted === 1 && snap.bills[0].attempts === 1 && r.agents.jobs.activeReservations().length === 0 && rec.inventory.filter(Boolean).length === 2 && task.status === 'done' && task.steps.filter((s) => s.type === 'withdraw').length === 2 && task.steps[0].containerUid === 'ca' && task.steps[1].containerUid === 'cb' && task.steps[0].result.count === 10 && task.steps[1].result.count === 10 && task.steps[2].action === 'craft',
        { ticks, ca: stored(ca), cb: stored(cb), stats: snap.stats, bills: snap.bills, inv: rec.inventory.filter(Boolean), steps: task.steps.map((s) => ({ t: s.type, c: s.containerUid, item: s.itemId, n: s.count, status: s.status })) });
    }
    // B — smelt/burn chain aggregated across a sulfur-ore chest and a wood chest.
    {
      const r = makeRoom('cross_container_b'); const ca = addChest(r, 'ca', 6, 0, [['sulfur_ore', 40]]); const cb = addChest(r, 'cb', 6, 3, [['wood', 300]]); const kiln = addFurnace(r, 'kiln', 3, 0); addBot(r, 'crafter', -8, 0);
      const m = r.createBaseManager({ id: 'cross-b', name: 'Cross B', priority: 20, speed: 4, workers: ['crafter'], furnaceUid: 'kiln', ttlMs: 8000,
        bills: [{ id: 'gp-bill', recipeId: 'gunpowder', count: 1, containerUids: ['ca', 'cb'] }] });
      r.agents.tick(0, 0.05); r.agents.tick(0, 0.05);
      const mid = m.snapshot(), job = mid.jobs[0];
      check('B1 a raw gunpowder bill whose sulfur_ore lives in ca and wood lives in cb (neither chest alone can run it) aggregates both: aggregate=true, primary ca, aggregateContainers [ca,cb], ops smelt:sulfur, burn:charcoal, craft:gunpowder; pending/ready/running job with a furnace_use reservation',
        mid.bills[0].aggregate === true && mid.bills[0].containerUid === 'ca' && mid.jobs.length === 1 && job.type === 'craft_bill' && job.params.aggregateContainers.join(',') === 'ca,cb' && job.params.ops.map((o) => o.kind + ':' + o.output).join(',') === 'smelt:sulfur,burn:charcoal,craft:gunpowder' && ['ready', 'claimed', 'running'].includes(job.status) && r.agents.jobs.activeReservations().some((x) => x.kind === 'furnace_use' && x.key === 'kiln'),
        { bills: mid.bills, job: job && { status: job.status, params: { containerUid: job.params.containerUid, aggregateContainers: job.params.aggregateContainers, ops: job.params.ops.map((o) => o.kind + ':' + o.output) } }, reservations: r.agents.jobs.activeReservations().map((x) => ({ kind: x.kind, key: x.key })) });
      const ticks = driveClock(r, [kiln], () => m.complete, 8000);
      const snap = m.snapshot(), rec = r.agents.get('crafter'), task = r.botTask('crafter');
      check('B2 the aggregated smelt/burn/craft script works physically: all sulfur ore comes from ca and all fuel wood from cb (total wood 39 → cb wood261), outputs deposit into primary ca → ca ends gunpowder10 + charcoal1 + sulfur_ore20; the real furnace produced sulfur20 + charcoal31, off/empty; worker tools-only; job/bill complete attempts1 failures0',
        m.complete && ticks < 8000 && stored(ca) === 'charcoal:1,gunpowder:10,sulfur_ore:20' && stored(cb) === 'wood:261' && kiln.state.produced.sulfur === 20 && kiln.state.produced.charcoal === 31 && kiln.state.on === false && kiln.state.fuel.count === 0 && kiln.state.ore.filter(Boolean).length === 0 && kiln.state.output.filter(Boolean).length === 0 && snap.stats.jobsCompleted === 1 && snap.stats.jobsFailed === 0 && snap.stats.billsCompleted === 1 && snap.bills[0].attempts === 1 && snap.bills[0].aggregate === true && r.agents.jobs.activeReservations().length === 0 && rec.inventory.filter(Boolean).length === 2 && task.status === 'done',
        { ticks, ca: stored(ca), cb: stored(cb), produced: kiln.state.produced, stats: snap.stats, bills: snap.bills, inv: rec.inventory.filter(Boolean), task: task && { status: task.status, steps: task.steps.length } });
    }
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
