'use strict';
// Phase 5 multi-container sourcing: a bill may name several candidate chests
// (containerUids, or containerUid + containerUids). BaseManager ranks free
// candidates by rule — fully executable live stock first, then raw-need plans
// whose missing inputs are sourceable, then others (authored order ties) —
// skips chests another active bill already holds, and reports containers_busy
// when every candidate is reserved. The chosen chest becomes the bill's
// container for that attempt. Run: node dbg/multi_container_unit.js
const { Room } = require('../server/room');
const config = require('../server/config');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(e); } })())); }
const flat = () => 0;
const SLOTS = config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows;
function makeRoom(name, trees) {
  const r = new Room(name); clearInterval(r.timer); r.broadcast = () => {};
  r.enableNavigation({ bounds: { minX: -15, maxX: 15, minZ: -12, maxZ: 12 }, cell: 1, heightAt: flat, agentRadius: 0.36, obstacles: [] });
  r.enableWorldView({ heightAt: flat, ...(trees ? { trees } : {}) });
  return r;
}
function addChest(r, uid, x, z, stacks) {
  const items = new Array(SLOTS).fill(null);
  (stacks || []).forEach(([id, count], i) => { items[i] = { id, count }; });
  const box = { uid, owner: 'fixture', nid: 1, type: 'chest', data: { x, z, base: 0, yaw: 0 }, state: { items }, updatedAt: Date.now() };
  r.world.deployables.set(uid, box); return box;
}
function addBot(r, id, x, z) { r.spawnBot({ id, teamId: 'blue', name: id, position: [x, 0, z], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] } }); }
const stored = (box) => box.state.items.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');
function driveAgents(r, m, max = 6000) { let n = 0; while (n < max && !m.complete) { r.agents.tick(0, 0.05); n++; } return n; }
function driveClock(r, done, max = 6000) {
  const realNow = Date.now; let fake = realNow(); let n = 0;
  Date.now = () => fake; r.lastTick = fake;
  try { while (n++ < max && !done()) { fake += 100; r.tick(); } } finally { Date.now = realNow; }
  return n;
}

(async () => {
  try {
    // A — prefer the candidate whose live stock can execute the plan.
    {
      const r = makeRoom('multi_container_a'); const ca = addChest(r, 'ca', 6, 0, [['wood', 5]]); const cb = addChest(r, 'cb', 6, 3, [['wood', 20]]); addBot(r, 'crafter', -8, 0);
      const m = r.createBaseManager({ id: 'pick-stocked', name: 'Pick stocked', priority: 20, speed: 4, workers: ['crafter'],
        bills: [{ id: 'plan-bill', recipeId: 'build_plan', count: 1, containerUid: 'ca', containerUids: ['ca', 'cb'] }] });
      r.agents.tick(0, 0.05); r.agents.tick(0, 0.05);
      const mid = m.snapshot();
      check('A1 candidate ranking: with chest ca holding only wood5 (not enough for build_plan) and cb holding wood20, the bill chooses cb (fully executable live stock first) — bills[0].containerUid becomes cb and the craft_bill job targets cb, not the first-authored ca',
        mid.bills[0].containerUid === 'cb' && mid.jobs.length === 1 && mid.jobs[0].type === 'craft_bill' && mid.jobs[0].params.containerUid === 'cb' && mid.jobs[0].status === 'running' && stored(ca) === 'wood:5' && stored(cb) === 'wood:20',
        { bills: mid.bills, jobs: mid.jobs.map((j) => ({ id: j.id, type: j.type, status: j.status, containerUid: j.params.containerUid })), ca: stored(ca), cb: stored(cb) });
      const ticks = driveAgents(r, m);
      check('A2 the chosen cb chest physically turns its wood20 into build_plan1 while the insufficient ca chest is untouched; bill complete with no gathers/jobs failed',
        m.complete && ticks < 6000 && stored(ca) === 'wood:5' && stored(cb) === 'build_plan:1' && m.snapshot().stats.jobsCompleted === 1 && m.snapshot().stats.jobsFailed === 0 && m.snapshot().stats.billsCompleted === 1 && r.agents.jobs.activeReservations().length === 0,
        { ticks, ca: stored(ca), cb: stored(cb), stats: m.snapshot().stats });
    }
    // B — no candidate can run from stock; prefer the first raw-coverable candidate (tree) in authored order.
    {
      const tree = { index: 7, x: -4, z: 2, radius: 0.8, species: 1 };
      const r = makeRoom('multi_container_b', [tree]); const ca = addChest(r, 'ca', 6, 0); const cb = addChest(r, 'cb', 6, 3); addBot(r, 'crafter', -8, 0);
      const m = r.createBaseManager({ id: 'pick-raw', name: 'Pick raw', priority: 20, speed: 4, workers: ['crafter'], batchHits: 4, sources: [{ treeIndex: 7, itemId: 'wood' }],
        bills: [{ id: 'plan-bill', recipeId: 'build_plan', count: 1, containerUids: ['ca', 'cb'] }] });
      r.agents.tick(0, 0.05); r.agents.tick(0, 0.05);
      const mid = m.snapshot(); const gather = mid.jobs.find((j) => j.type === 'gather_deliver'), bill = mid.jobs.find((j) => j.type === 'craft_bill');
      check('B1 when neither empty chest can execute from stock, both are raw-coverable via the tree source and authored order breaks the tie: bill stays on ca (first authored), the tree gather subjob deposits into ca, and the pending craft_bill depends on that gather into ca',
        mid.bills[0].containerUid === 'ca' && !!gather && gather.params.containerUid === 'ca' && gather.params.treeIndex === 7 && gather.params.expectedQuantity === 200 && !!bill && bill.status === 'pending' && bill.deps.length === 1 && bill.params.containerUid === 'ca',
        { bills: mid.bills, jobs: mid.jobs.map((j) => ({ id: j.id, type: j.type, status: j.status, containerUid: j.params.containerUid, tree: j.params.treeIndex, deps: j.deps })) });
      const ticks = driveClock(r, () => m.complete, 6000);
      check('B2 the raw-coverable choice completes physically: ca ends build_plan1 + wood180, cb stays empty; tree health 16; bill complete attempts1, reservations empty',
        m.complete && ticks < 6000 && stored(ca) === 'build_plan:1,wood:180' && stored(cb) === '' && r.world.trees.get(7).health === 16 && m.snapshot().stats.billsCompleted === 1 && m.snapshot().bills[0].attempts === 1 && r.agents.jobs.activeReservations().length === 0,
        { ticks, ca: stored(ca), cb: stored(cb), tree: r.world.trees.get(7), bills: m.snapshot().bills, stats: m.snapshot().stats });
    }
    // C — skip a chest held by another active bill; all candidates busy → containers_busy gap.
    {
      const r = makeRoom('multi_container_c'); const ca = addChest(r, 'ca', 6, 0, [['wood', 20]]); const cb = addChest(r, 'cb', 6, 3, [['wood', 20]]); addBot(r, 'crafter', -8, 0);
      const m = r.createBaseManager({ id: 'busy-skip', name: 'Busy skip', priority: 20, speed: 4, workers: ['crafter'],
        bills: [{ id: 'bill-a', recipeId: 'build_plan', count: 1, containerUid: 'ca' },
          { id: 'bill-b', recipeId: 'build_plan', count: 1, containerUids: ['ca', 'cb'] },
          { id: 'bill-c', recipeId: 'build_plan', count: 1, containerUids: ['ca'] }] });
      r.agents.tick(0, 0.05); r.agents.tick(0, 0.05);
      const mid = m.snapshot(), bA = mid.bills.find((b) => b.id === 'bill-a'), bB = mid.bills.find((b) => b.id === 'bill-b'), bC = mid.bills.find((b) => b.id === 'bill-c');
      check('C1 a busy chest is skipped: bill-a takes its fixed chest ca (craft_container ca reserved), bill-b with candidates [ca,cb] skips the reserved ca and chooses the free executable cb, while bill-c whose only candidate ca is busy reports blocked gap containers_busy with no job and no consumption',
        bA.status === 'queued' && bA.containerUid === 'ca' && bB.status === 'queued' && bB.containerUid === 'cb' && bC.status === 'blocked' && bC.gap === 'containers_busy' && mid.jobs.length === 2 && mid.jobs.some((j) => j.params.billId === 'bill-a' && j.params.containerUid === 'ca') && mid.jobs.some((j) => j.params.billId === 'bill-b' && j.params.containerUid === 'cb') && !mid.jobs.some((j) => j.params.billId === 'bill-c') && stored(ca) === 'wood:20' && stored(cb) === 'wood:20',
        { bills: mid.bills.map((b) => ({ id: b.id, status: b.status, gap: b.gap, containerUid: b.containerUid, jobId: b.jobId })), jobs: mid.jobs.map((j) => ({ id: j.id, billId: j.params.billId, status: j.status, containerUid: j.params.containerUid, assignee: j.assignee })), reservations: r.agents.jobs.activeReservations().map((x) => ({ kind: x.kind, key: x.key, jobId: x.jobId })) });
      const ticks = driveAgents(r, m);
      const end = m.snapshot();
      check('C2 after the first bill frees ca, one worker completes all three bills physically: ca ends build_plan1 (from bill-a; bill-c then finds the output already stocked and completes), cb ends build_plan1 (bill-b), all bills complete, stats jobsCompleted2/jobsFailed0/billsCompleted3, reservations empty',
        m.complete && ticks < 8000 && end.bills.every((b) => b.status === 'complete') && stored(ca) === 'build_plan:1' && stored(cb) === 'build_plan:1' && end.stats.jobsCreated === 2 && end.stats.jobsCompleted === 2 && end.stats.jobsFailed === 0 && end.stats.billsCompleted === 3 && r.agents.jobs.activeReservations().length === 0,
        { ticks, bills: end.bills.map((b) => ({ id: b.id, status: b.status, gap: b.gap, containerUid: b.containerUid, attempts: b.attempts, jobId: b.jobId })), jobs: end.jobs.map((j) => ({ id: j.id, billId: j.params.billId, status: j.status, assignee: j.assignee })), stats: end.stats, ca: stored(ca), cb: stored(cb) });
    }
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
