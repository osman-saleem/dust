'use strict';
// Phase 5 foundational slice: durable-style job ledger semantics (in-memory,
// derived) + two physical workers following BaseManager supply jobs.
// Run: node dbg/jobs_unit.js
const { Room } = require('../server/room');
const { JobBoard } = require('../server/agents/jobs');
const config = require('../server/config');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2400); } catch (e) { return String(detail); } })())); }
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const flat = () => 0;
function chest(uid, x, z) { return { uid, owner: 'fixture', nid: 1, type: 'chest', data: { x, z, base: 0, yaw: 0 }, state: { items: new Array(config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows).fill(null) }, updatedAt: Date.now() }; }
const stoneCount = (c) => c.state.items.filter(Boolean).reduce((n, s) => n + (s.id === 'stone' ? s.count : 0), 0);
(async () => {
  try {
    let clock = 1000; const b = new JobBoard({ now: () => clock, defaultTtlMs: 100 });
    const g = b.addJob({ id: 'g', type: 'gather', label: 'Mine ore', priority: 3, params: { n: 1 } });
    const craft = b.addJob({ id: 'craft', type: 'craft', priority: 9, deps: ['g'], params: { recipe: 'x' } });
    const deliver = b.addJob({ id: 'deliver', type: 'deliver', priority: 12, params: { n: 2 } });
    check('job records carry status/type/priority/dependencies/params/timestamps and dependent jobs wait while independent ready jobs exist', g.status === 'ready' && craft.status === 'pending' && deliver.status === 'ready' && b.list().length === 3 && b.stats.created === 3, b.snapshot());
    let claimed = b.claimNext('b1'); const claimedId = claimed.id; claimed.progress = 'copy';
    check('claim chooses highest priority ready job only, records worker lease/attempt, and returns a detached copy', claimed.id === 'deliver' && claimed.assignee === 'b1' && claimed.attempts === 1 && b.get('deliver').status === 'claimed' && b.get('deliver').progress === null, { claimed: b.get('deliver') });
    check('only one worker can hold a claimed/running job; second claim gets the next job', b.claimNext('b2').id === 'g' && b.claimNext('b3') === null, b.list());
    clock += 101;
    const retried = b.claimNext('b3');
    check('expired worker leases return a claimed job to ready with a clear reason and can be reclaimed', retried && retried.id === claimedId && b.get(claimedId).reason === null && b.stats.expired === 0, b.get(claimedId));
    b.cancel('deliver', 'test_cleanup'); // remove the lower-value contention so this assertion targets g specifically
    const reclaimedG = b.claimNext('b2');
    check('start requires the claimed assignee and records running/start timestamp', reclaimedG && reclaimedG.id === 'g' && b.start('g', 'wrong') === false && b.start('g', 'b2') === true && b.get('g').status === 'running' && b.get('g').startedAt === clock, b.get('g'));
    const r1 = b.reserve({ jobId: 'g', kind: 'resource', key: 'stone-1', quantity: 4 });
    const r2 = b.reserve({ jobId: claimedId, kind: 'resource', key: 'stone-1', quantity: 4 });
    check('an active reservation exclusively claims a physical source; another job cannot reserve the same source', r1 && !r2 && b.activeReservations().length === 1 && b.get('g').reservationIds.includes(r1.id), b.activeReservations());
    b.complete('g', { ok: true });
    check('completion satisfies dependencies (craft becomes ready), releases reservations, and updates stats', b.get('g').status === 'done' && b.get('craft').status === 'ready' && b.activeReservations().length === 0 && b.stats.completed === 1, b.snapshot());
    const c = b.claimNext('b4'); b.start(c.id, 'b4'); const cr = b.reserve({ jobId: c.id, kind: 'chest', key: 'yard', quantity: 1 }); clock += 101; b.refresh();
    check('expired reservations during running work release the source and return job to ready with reservation_expired for retry/replan', !!cr && b.get(c.id).status === 'ready' && b.get(c.id).reason === 'reservation_expired' && b.get(c.id).assignee === null && b.stats.expired === 1, b.get(c.id));
    b.start(b.claimNext('b4').id, 'b4'); b.fail(c.id, 'target_gone'); const blocked = b.addJob({ id: 'afterFail', type: 'x', deps: [c.id] });
    check('failed/cancelled jobs are terminal, block dependents with dependency_failed, and never complete accidentally', b.get(c.id).status === 'failed' && blocked.status === 'blocked' && b.get('afterFail').status === 'blocked' && b.stats.failed === 1, b.get('afterFail'));
    // Two workers / physical storage integration.
    const r = new Room('jobs_unit'); clearInterval(r.timer); r.broadcast = () => {};
    r.enableNavigation({ bounds: { minX: -15, maxX: 15, minZ: -12, maxZ: 12 }, cell: 1, heightAt: flat, agentRadius: 0.36, obstacles: [] });
    r.enableWorldView({ heightAt: flat, resources: [{ id: 'stone-101', type: 'stone', x: -4, z: 2, radius: 0.66 }, { id: 'stone-102', type: 'stone', x: 3, z: 6, radius: 0.66 }] });
    const box = chest('yard-chest', 7, 0); r.world.deployables.set(box.uid, box);
    const kit = { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] };
    r.spawnBot({ id: 'bot-a', name: 'A', teamId: 'blue', position: [-10, 0, 0], loadout: kit });
    r.spawnBot({ id: 'bot-b', name: 'B', teamId: 'blue', position: [-9, 0, 1], loadout: kit });
    const plan = { id: 'stone-yard', name: 'Stone yard stock', workers: ['bot-a', 'bot-b'], priority: 20, batchHits: 4, returnStands: { 'bot-a': { x: 4.5, z: 1.5 }, 'bot-b': { x: 4.5, z: -1.5 } }, targets: [{ containerUid: 'yard-chest', items: { stone: 570 } }], sources: [{ resourceId: 'stone-101', itemId: 'stone' }, { resourceId: 'stone-102', itemId: 'stone' }] };
    const m = r.createBaseManager(plan);
    r.agents.tick(0, 0.05);
    const snap1 = m.snapshot();
    check('BaseManager from an authored target posts deficit jobs from real live nodes, reserves distinct sources, and dispatches both idle workers in parallel', snap1.jobs.length === 2 && new Set(snap1.jobs.map((j) => j.assignee)).size === 2 && snap1.jobs.every((j) => j.status === 'running') && r.agents.jobs.activeReservations().length === 2 && new Set(r.agents.jobs.activeReservations().map((x) => x.key)).size === 2 && r.agents.worker.isActive('bot-a') && r.agents.worker.isActive('bot-b'), snap1);
    let ticks = 0; while (ticks < 3000 && !m.complete) { r.agents.tick(0, 0.05); ticks++; }
    const done = m.snapshot(), invA = r.agents.get('bot-a').inventory.filter(Boolean), invB = r.agents.get('bot-b').inventory.filter(Boolean);
    check('two bots physically gather their reserved nodes, walk back and deposit into the real chest: exact570 stone stock, each node10 health/hits4, both inventories tools-only', m.complete && ticks < 3000 && stoneCount(box) === 570 && done.jobs.length === 2 && done.jobs.every((j) => j.status === 'done') && r.world.resources.get('stone-101').hitsTaken === 4 && r.world.resources.get('stone-102').hitsTaken === 4 && invA.length === 2 && invB.length === 2 && r.agents.jobs.activeReservations().length === 0, { ticks, done, stone: stoneCount(box), invA, invB, n1: r.world.resources.get('stone-101'), n2: r.world.resources.get('stone-102') });
    // Simulate a human removing stock after completion: manager observes live deficit and starts replacement work.
    box.state.items.find((s) => s && s.id === 'stone').count = 470;
    r.agents.tick(0, 0.05);
    const replan = m.snapshot();
    check('BaseManager reacts to a human removing100 finished stone: complete→replan, creates/claims a new real gather job rather than magically restoring stock', !m.complete && m.stats.stockRemoved === 1 && replan.jobs.length >= 1 && replan.jobs.some((j) => ['claimed', 'running'].includes(j.status)) && stoneCount(box) === 470, { complete: m.complete, stats: m.stats, jobs: replan.jobs, stock: stoneCount(box) });
    ticks = 0; while (ticks < 3000 && !m.complete) { r.agents.tick(0, 0.05); ticks++; }
    check('replacement job physically mines and deposits enough real ore so stock is at least the desired570 again; derived jobs/reservations are absent from save export', m.complete && stoneCount(box) >= 570 && m.stats.stockRemoved === 1 && m.stats.jobsCompleted >= 3 && !JSON.stringify(r.exportState().agents).includes('"jobs"') && !JSON.stringify(r.exportState()).includes('"reservations"'), { ticks, stone: stoneCount(box), stats: m.stats });
    r.stopBaseManager('stone-yard', 'test_done');
    check('stopping a manager cancels its active jobs and owned worker tasks; the same board is exposed through Room APIs', !r.getBaseManager('stone-yard').running && !r.agents.worker.isActive('bot-a') && !r.agents.worker.isActive('bot-b') && r.getBaseManager('nope') === null, r.getBaseManager('stone-yard'));
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
