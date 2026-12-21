'use strict';
// Phase 5 furnace/slot contention: bills whose ops need the real furnace hold
// an exclusive `furnace_use` reservation for its duration. A second smelt bill
// on another chest waits with gap `furnace_busy`; a craft-only bill on another
// chest still runs concurrently on the second worker. Run:
//   node dbg/furnace_reservation_unit.js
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
  stacks.forEach(([id, count], i) => { items[i] = { id, count }; });
  const box = { uid, owner: 'fixture', nid: 1, type: 'chest', data: { x, z, base: 0, yaw: 0 }, state: { items }, updatedAt: Date.now() };
  r.world.deployables.set(uid, box); return box;
}
function addFurnace(r, uid, x, z) {
  const f = { uid, owner: 'fixture', nid: 2, type: 'furnace', data: { x, z, base: 0, yaw: 0 }, state: furnace.normalizeFurnaceState(null), lastTick: Date.now() };
  r.world.deployables.set(uid, f); return f;
}
const stored = (box) => box.state.items.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');
function addBot(r, id, x, z) { r.spawnBot({ id, teamId: 'blue', name: id, position: [x, 0, z], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } }); }
function driveClock(r, furnaces, done, max = 8000) {
  const realNow = Date.now; let fake = realNow(); let n = 0;
  Date.now = () => fake; r.lastTick = fake; for (const f of furnaces) f.lastTick = fake;
  try { while (n++ < max && !done()) { fake += 100; r.tick(); } } finally { Date.now = realNow; }
  return n;
}

(async () => {
  try {
    const r = makeRoom('furnace_reservation');
    const ya = addChest(r, 'ya', 6, -3, [['metal_ore', 10], ['wood', 300]]);
    const yb = addChest(r, 'yb', 6, 3, [['metal_ore', 10], ['wood', 300]]);
    const yc = addChest(r, 'yc', 0, -7, [['wood', 20]]);
    const kiln = addFurnace(r, 'kiln', 3, 0);
    addBot(r, 'worker-a', -8, 0); addBot(r, 'worker-b', -8, 2);
    const m = r.createBaseManager({ id: 'furnace-queue', name: 'Furnace queue', priority: 20, speed: 4, workers: ['worker-a', 'worker-b'], furnaceUid: 'kiln',
      bills: [{ id: 'metal-a', itemId: 'metal', count: 10, containerUid: 'ya' },
        { id: 'metal-b', itemId: 'metal', count: 10, containerUid: 'yb' },
        { id: 'make-plan', recipeId: 'build_plan', count: 1, containerUid: 'yc' }] });
    r.agents.tick(0, 0.05); r.agents.tick(0, 0.05);
    const mid = m.snapshot();
    const jobsA = mid.jobs.find((j) => j.params.billId === 'metal-a'), jobsB = mid.jobs.find((j) => j.params.billId === 'metal-b'), jobsC = mid.jobs.find((j) => j.params.billId === 'make-plan');
    const res = r.agents.jobs.activeReservations();
    check('F1 two smelt bills on different chests targeting one real furnace: the first takes the furnace_use reservation and runs; the second is explicitly blocked furnace_busy; a craft-only bill on a third chest is not blocked and runs concurrently on the second worker',
      mid.jobs.length === 2 && !!jobsA && jobsA.status === 'running' && !jobsB && !!jobsC && jobsC.status === 'running' && jobsA.assignee !== jobsC.assignee && mid.bills.find((b) => b.id === 'metal-a').status === 'queued' && mid.bills.find((b) => b.id === 'metal-b').status === 'blocked' && mid.bills.find((b) => b.id === 'metal-b').gap === 'furnace_busy' && mid.bills.find((b) => b.id === 'make-plan').status === 'queued' && res.some((x) => x.kind === 'furnace_use' && x.key === 'kiln' && x.jobId === jobsA.id) && res.filter((x) => x.kind === 'craft_container').length === 2,
      { jobs: mid.jobs.map((j) => ({ id: j.id, status: j.status, assignee: j.assignee, billId: j.params.billId })), bills: mid.bills, reservations: res.map((x) => ({ kind: x.kind, key: x.key, jobId: x.jobId })) });
    const ticks = driveClock(r, [kiln], () => m.complete, 8000);
    const snap = m.snapshot(); const doneA = snap.jobs.find((j) => j.params.billId === 'metal-a'), doneB = snap.jobs.find((j) => j.params.billId === 'metal-b'), doneC = snap.jobs.find((j) => j.params.billId === 'make-plan');
    check('F2 both furnace bills physically finish serialized by the furnace_use reservation (second job started only after the first ended), the craft-only bill finishes too, all three bills complete, and the reservation is released at the end',
      m.complete && ticks < 8000 && snap.jobs.length === 3 && snap.jobs.every((j) => j.status === 'done') && !!doneA && !!doneB && !!doneC && doneB.startedAt >= doneA.endedAt && doneB.endedAt > doneA.endedAt && snap.bills.every((b) => b.status === 'complete') && snap.bills.find((b) => b.id === 'metal-b').gap === null && snap.stats.billsCompleted === 3 && snap.stats.jobsCreated === 3 && snap.stats.jobsCompleted === 3 && snap.stats.jobsFailed === 0 && r.agents.jobs.activeReservations().length === 0,
      { ticks, jobs: snap.jobs.map((j) => ({ id: j.id, billId: j.params.billId, status: j.status, assignee: j.assignee, startedAt: j.startedAt, endedAt: j.endedAt })), bills: snap.bills, stats: snap.stats });
    check('F3 physical result: both chests independently turned metal_ore10+wood300 into metal10+charcoal+wood283 via the one shared real furnace (first burn charcoal13, second carries fractional progress → charcoal14; produced metal20, charcoal27, off/empty); the craft-only chest ends build_plan1; workers end tools-only',
      stored(ya) === 'charcoal:13,metal:10,wood:283' && stored(yb) === 'charcoal:14,metal:10,wood:283' && stored(yc) === 'build_plan:1' && kiln.state.produced.metal === 20 && kiln.state.produced.charcoal === 27 && kiln.state.on === false && kiln.state.fuel.count === 0 && kiln.state.ore.filter(Boolean).length === 0 && kiln.state.output.filter(Boolean).length === 0 && r.agents.get('worker-a').inventory.filter(Boolean).length === 1 && r.agents.get('worker-b').inventory.filter(Boolean).length === 1,
      { ya: stored(ya), yb: stored(yb), yc: stored(yc), produced: kiln.state.produced, furnace: { on: kiln.state.on, fuel: kiln.state.fuel.count, ore: kiln.state.ore.filter(Boolean), output: kiln.state.output.filter(Boolean) }, wa: r.agents.get('worker-a').inventory.filter(Boolean), wb: r.agents.get('worker-b').inventory.filter(Boolean) });
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
