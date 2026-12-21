'use strict';
// Phase 5 wood sourcing: BaseManager tree sources cover a bill's raw wood need
// with a real gather subjob (equip axe → WorkerRunner chopTree → deposit wood).
// WorkerRunner chopTree runs the authoritative tree gather action per swing
// and stops when the requested hits are done or the tree falls. Run:
//   node dbg/wood_source_unit.js
const { Room } = require('../server/room');
const config = require('../server/config');
const { normalizeSteps } = require('../server/agents/worker');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(e); } })())); }
const flat = () => 0;
const SLOTS = config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows;
const TREE = { index: 7, x: -4, z: 2, radius: 0.8, species: 1 };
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
function addBot(r, id, x, z, items) { r.spawnBot({ id, teamId: 'blue', name: id, position: [x, 0, z], loadout: { tool: 'axe', items: items || [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] } }); }
function driveClock(r, done, max = 6000) {
  const realNow = Date.now; let fake = realNow(); let n = 0;
  Date.now = () => fake; r.lastTick = fake;
  try { while (n++ < max && !done()) { fake += 100; r.tick(); } } finally { Date.now = realNow; }
  return n;
}
const stored = (box) => box.state.items.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');

(async () => {
  try {
    {
      const ok = normalizeSteps([{ type: 'chopTree', treeIndex: 3, hits: 2 }]);
      const badIdx = normalizeSteps([{ type: 'chopTree', treeIndex: -1, hits: 2 }]);
      const badHits = normalizeSteps([{ type: 'chopTree', treeIndex: 3, hits: 0 }]);
      check('W0 WorkerRunner validates chopTree (numeric treeIndex>=0, hits>=1) and rejects bad index/hits with bad_chop_tree/bad_chop_hits',
        ok.ok && ok.steps[0].treeIndex === 3 && ok.steps[0].hits === 2 && !badIdx.ok && badIdx.reason === 'bad_chop_tree' && !badHits.ok && badHits.reason === 'bad_chop_hits', { ok, badIdx, badHits });
    }
    // A — bill needing raw wood: tree source covers it with a real chop gather subjob.
    {
      const r = makeRoom('wood_source_a', [TREE]); const box = addChest(r, 'yard', 6, 0); addBot(r, 'crafter', -8, 0);
      const m = r.createBaseManager({ id: 'wood-bill', name: 'Wood bill', priority: 20, speed: 4, workers: ['crafter'], batchHits: 4, sources: [{ treeIndex: 7, itemId: 'wood' }],
        bills: [{ id: 'make-plan', recipeId: 'build_plan', count: 1, containerUid: 'yard' }] });
      r.agents.tick(0, 0.05); r.agents.tick(0, 0.05);
      const mid = m.snapshot(); const gather0 = mid.jobs.find((j) => j.type === 'gather_deliver'), bill0 = mid.jobs.find((j) => j.type === 'craft_bill');
      const res = r.agents.jobs.activeReservations();
      check('W1 a bill whose ProductionPlanner raw need is wood (build_plan needs 20 wood, chest empty) with a configured tree source posts a real gather_deliver subjob: item wood, treeIndex 7, hits4, expected 200 wood (4×50), tree reservation; the dependent craft bill stays pending with deps on it',
        mid.jobs.length === 2 && !!gather0 && !!bill0 && gather0.params.itemId === 'wood' && gather0.params.treeIndex === 7 && gather0.params.resourceId === undefined && gather0.params.hits === 4 && gather0.params.expectedQuantity === 200 && ['running', 'claimed', 'ready'].includes(gather0.status) && bill0.status === 'pending' && bill0.deps.length === 1 && bill0.deps[0] === gather0.id && res.some((x) => x.kind === 'tree' && x.key === 'tree:7' && x.jobId === gather0.id) && mid.bills[0].status === 'queued' && stored(box) === '',
        { jobs: mid.jobs.map((j) => ({ id: j.id, type: j.type, status: j.status, params: j.params, deps: j.deps })), reservations: res.map((x) => ({ kind: x.kind, key: x.key, jobId: x.jobId })), bills: mid.bills });
      const ticks = driveClock(r, () => m.complete, 6000);
      const snap = m.snapshot(), task = r.botTask('crafter'), rec = r.agents.get('crafter');
      const gather = snap.jobs.find((j) => j.type === 'gather_deliver'), billJob = snap.jobs.find((j) => j.type === 'craft_bill');
      const tree = r.world.trees.get(7);
      check('W2 the gather subjob really chops the tree with the axe: 4 actions swing and tree health goes 20→16, the worker deposits 200 wood, then the dependent craft bill withdraws 20 wood, runs the timed build_plan craft and deposits the plan; both jobs/bill complete, reservations empty',
        m.complete && ticks < 6000 && snap.jobs.length === 2 && gather.status === 'done' && billJob.status === 'done' && gather.endedAt <= billJob.startedAt + 1 && tree && tree.health === 16 && tree.state === 'alive' && stored(box) === 'build_plan:1,wood:180' && countInv(rec, 'wood') === 0 && countInv(rec, 'build_plan') === 0 && countInv(rec, 'axe') === 1 && r.agents.jobs.activeReservations().length === 0 && snap.stats.jobsCompleted === 2 && snap.stats.billsCompleted === 1,
        { ticks, items: stored(box), tree: r.world.trees.get(7), inv: rec.inventory.filter(Boolean), jobs: snap.jobs.map((j) => ({ id: j.id, type: j.type, status: j.status, deps: j.deps, startedAt: j.startedAt, endedAt: j.endedAt })), stats: snap.stats });
    }
    // B — chopTree stops when the tree falls before the requested hit count.
    {
      const r = makeRoom('wood_source_b', [TREE]); const box = addChest(r, 'yard', 6, 0); addBot(r, 'lumberjack', -8, 0);
      const started = r.botRunScript('lumberjack', [{ type: 'equip', tool: 'axe' }, { type: 'chopTree', treeIndex: 7, hits: 25 }]);
      const realNow = Date.now; let fake = realNow(); let ticks = 0;
      Date.now = () => fake; r.lastTick = fake;
      try { while (ticks++ < 4000 && r.botTask('lumberjack').status === 'running') { fake += 100; r.tick(); } } finally { Date.now = realNow; }
      const task = r.botTask('lumberjack'), rec = r.agents.get('lumberjack'), tree = r.world.trees.get(7), last = task.steps && task.steps[task.steps.length - 1];
      check('W3 WorkerRunner chopTree with hits 25 on a 20-health tree stops when the tree actually falls: task done, last result fell=true, hits 20, gained wood 1000, tree state falling/health 0, worker holds exactly 1000 wood',
        started.ok && task.status === 'done' && last && last.type === 'chopTree' && last['result'] && last['result'].fell === true && last['result'].hits === 20 && last['result'].gained && last['result'].gained.wood === 1000 && tree && tree.health === 0 && tree.state === 'falling' && rec.inventory.filter(Boolean).reduce((n, s) => n + (s.id === 'wood' ? s.count : 0), 0) === 1000,
        { status: task.status, reason: task.reason, last: last, tree: r.world.trees.get(7), inv: rec.inventory.filter(Boolean), ticks });
    }
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
function countInv(rec, id) { let n = 0; for (const s of rec.inventory) if (s && s.id === id) n += s.count; return n; }
