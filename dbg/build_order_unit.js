'use strict';
// Phase 5 build/place slice: BaseManager build orders run real WorkerRunner
// `build` and `place` steps — withdraw a build_plan + deployable from a supply
// chest, build a real foundation, then place the deployable on its top via the
// authoritative build/place actions (hostStep references the new foundation
// uid). Run: node dbg/build_order_unit.js
const { Room } = require('../server/room');
const config = require('../server/config');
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
function addBot(r, id, x, z, items) { r.spawnBot({ id, teamId: 'blue', name: id, position: [x, 0, z], loadout: { tool: 'axe', items: items || [{ id: 'axe', count: 1 }] } }); }
function driveClock(r, done, max = 6000) {
  const realNow = Date.now; let fake = realNow(); let n = 0;
  Date.now = () => fake; r.lastTick = fake;
  try { while (n++ < max && !done()) { fake += 100; r.tick(); } } finally { Date.now = realNow; }
  return n;
}

(async () => {
  try {
    // A — build a foundation, then place a furnace from supply-chest items.
    {
      const r = makeRoom('build_order_a'); const supply = addChest(r, 'supply', 5, 0, [['build_plan', 1], ['wood', 30], ['stone', 30], ['furnace', 1]]); addBot(r, 'builder', -8, 0);
      const m = r.createBaseManager({ id: 'kiln-build', name: 'Kiln build', priority: 20, speed: 4, workers: ['builder'],
        builds: [{ id: 'kiln-pad', containerUid: 'supply', foundation: { type: 'foundation_sq', x: -2, z: 2, yaw: 0 }, deploy: [{ type: 'furnace', x: -2, z: 2, yaw: 0 }] }] });
      const ticks = driveClock(r, () => m.complete, 6000);
      const snap = m.snapshot(), task = r.botTask('builder'), rec = r.agents.get('builder');
      const builds = [...r.world.builds.values()], deploys = [...r.world.deployables.values()].filter((d) => d.owner === 'builder');
      const foundation = builds[0], kiln = deploys[0], job = snap.jobs[0];
      check('A1 a BaseManager build order becomes one real build_order job whose worker withdraws build_plan + the shared foundation material cost (wood 30, stone 30) + furnace from the supply chest, runs build (foundation_sq) then place (furnace) using the new foundation uid via hostStep',
        m.complete && ticks < 6000 && snap.jobs.length === 1 && job.type === 'build_order' && job.status === 'done' && task.status === 'done' && task.steps.map((s) => s.type).join(',') === 'withdraw,withdraw,withdraw,build,withdraw,place' && task.steps[3].result && task.steps[3].result.type === 'foundation_sq' && task.steps[5].result && task.steps[5].result.type === 'furnace' && task.steps[5].result.hostUid === task.steps[3].result.uid,
        { ticks, job: job && { type: job.type, status: job.status, params: job.params }, steps: task.steps.map((s) => ({ type: s.type, kind: s.kind, piece: s.piece, status: s.status, reason: s.reason, result: s.result })) });
      check('A2 the real world now holds a builder-owned foundation_sq at (-2,2) top 0.3 and a real furnace deployable owned by the builder sitting on that foundation top (base 0.3), with normalized off furnace state; both result uids match the script results',
        builds.length === 1 && deploys.length === 1 && foundation.owner === 'builder' && foundation.type === 'foundation_sq' && Math.abs(foundation.d.x + 2) < 1e-9 && Math.abs(foundation.d.z - 2) < 1e-9 && Math.abs(foundation.d.top - 0.3) < 1e-9 && kiln.type === 'furnace' && Math.abs(kiln.data.x + 2) < 1e-9 && Math.abs(kiln.data.z - 2) < 1e-9 && Math.abs(kiln.data.base - 0.3) < 1e-9 && kiln.state && kiln.state.on === false && foundation.uid === task.steps[3].result.uid && kiln.uid === task.steps[5].result.uid && snap.buildOrders.length === 1 && snap.buildOrders[0].status === 'complete' && snap.buildOrders[0].resultUid === kiln.uid,
        { builds, kiln: { uid: kiln && kiln.uid, type: kiln && kiln.type, data: kiln && kiln.data, on: kiln && kiln.state && kiln.state.on }, orders: snap.buildOrders, resultUids: [task.steps[3].result && task.steps[3].result.uid, task.steps[5].result && task.steps[5].result.uid] });
      check('A3 conservation/cleanup: supply chest is emptied of its build_plan + foundation material cost + furnace; builder inventory holds axe + the reusable build_plan (wood/stone were consumed by the real build and furnace by placement); stats jobsCreated1/jobsCompleted1/buildsCompleted1/jobsFailed0; no active reservations; furnace is registered as a real furnace deployable',
        supply.state.items.filter(Boolean).length === 0 && rec.inventory.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',') === 'axe:1,build_plan:1' && snap.stats.jobsCreated === 1 && snap.stats.jobsCompleted === 1 && snap.stats.buildsCompleted === 1 && snap.stats.jobsFailed === 0 && r.agents.jobs.activeReservations().length === 0 && r.world.deployables.get(kiln.uid) === kiln,
        { supply: supply.state.items.filter(Boolean), inv: rec.inventory.filter(Boolean), stats: snap.stats, reservations: r.agents.jobs.activeReservations() });
    }
    // B — no blueprint and no supply: the build order fails honestly and never invents structures.
    {
      const r = makeRoom('build_order_b'); addBot(r, 'builder', -8, 0);
      const m = r.createBaseManager({ id: 'no-blueprint', name: 'No blueprint', priority: 20, speed: 4, workers: ['builder'], maxAttempts: 2,
        builds: [{ id: 'kiln-pad', foundation: { type: 'foundation_sq', x: -2, z: 2, yaw: 0 }, deploy: [{ type: 'furnace', x: -2, z: 2, yaw: 0 }] }] });
      for (let n = 0; n < 6; n++) r.agents.tick(0, 0.05);
      const snap = m.snapshot();
      check('B1 a build order whose worker has no build_plan (and no supply container) fails through the real worker path with missing_build_plan, retries up to maxAttempts then marks the order failed with that gap; no build/deployable is created and no item is consumed',
        !m.complete && snap.buildOrders[0].status === 'failed' && snap.buildOrders[0].gap === 'missing_build_plan' && snap.stats.jobsFailed === 2 && snap.stats.buildsCompleted === 0 && snap.jobs.length === 2 && snap.jobs.every((j) => j.type === 'build_order' && j.status === 'failed') && r.world.builds.size === 0 && [...r.world.deployables.values()].length === 0 && r.world.players.get('builder').health === 100,
        { orders: snap.buildOrders, stats: snap.stats, jobs: snap.jobs.map((j) => ({ id: j.id, type: j.type, status: j.status, reason: j.reason })), builds: [...r.world.builds.values()], deployables: [...r.world.deployables.values()] });
    }
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
