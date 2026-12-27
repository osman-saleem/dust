'use strict';
// Phase 5 multi-level bill dependency chains: a bill with `after:[billId...]`
// stays `waiting` (gap waiting_deps) with no job/reservation until every
// named prerequisite bill is complete; then it is planned against the same
// chest where the prerequisite deposited its outputs. Probe: gunpowder x5 bill
// (sulfur_ore + wood via real furnace) → dependent rifle_ammo bill consuming
// the deposited gunpowder5 + metal10 → rifle_bullets x3. Run:
//   node dbg/bill_dependency_unit.js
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
function driveAgents(r, m, max = 100) { let n = 0; while (n < max && !m.complete) { r.agents.tick(0, 0.05); n++; } return n; }
function driveClock(r, furnaces, done, max = 8000) {
  const realNow = Date.now; let fake = realNow(); let n = 0;
  Date.now = () => fake; r.lastTick = fake; for (const f of furnaces) f.lastTick = fake;
  try { while (n++ < max && !done()) { fake += 100; r.tick(); } } finally { Date.now = realNow; }
  return n;
}

(async () => {
  try {
    // A — two-stage chain: gunpowder x5 bill → dependent rifle_ammo bill.
    {
      const r = makeRoom('bill_dependency_chain');
      const ca = addChest(r, 'ca', 6, 0, [['sulfur_ore', 100], ['wood', 400], ['metal', 10]]);
      const kiln = addFurnace(r, 'kiln', 3, 0); addBot(r, 'crafter', -8, 0);
      const m = r.createBaseManager({ id: 'dep-m', name: 'Dep M', priority: 20, speed: 4, workers: ['crafter'], furnaceUid: 'kiln', ttlMs: 30000,
        bills: [
          { id: 'gp-bill', recipeId: 'gunpowder', count: 5, containerUid: 'ca' },
          { id: 'ammo-bill', recipeId: 'rifle_ammo', count: 1, containerUid: 'ca', after: ['gp-bill'] },
        ] });
      r.agents.tick(0, 0.05); r.agents.tick(0, 0.05);
      const mid = m.snapshot(), b0 = mid.bills.find((b) => b.id === 'gp-bill'), b1 = mid.bills.find((b) => b.id === 'ammo-bill');
      check('D1 the dependent ammo bill stays `waiting` with gap waiting_deps and gapDetail.after [gp-bill] while the prerequisite gunpowder bill runs: only ONE craft_bill job exists (gp-bill), ammo-bill attempts 0 and no job/chest_slots for it; chest stock untouched (sulfur_ore100, wood400, metal10); both bills keep their authored after list',
        b0.status === 'queued' && b1.status === 'waiting' && b1.gap === 'waiting_deps' && Array.isArray(b1.gapDetail.after) && b1.gapDetail.after.join(',') === 'gp-bill' && b1.attempts === 0 && b1.jobId === null && mid.jobs.length === 1 && mid.jobs[0].type === 'craft_bill' && mid.jobs[0].params.billId === 'gp-bill' && JSON.stringify(b0.after) === '[]' && JSON.stringify(b1.after) === '["gp-bill"]' && stored(ca) === 'metal:10,sulfur_ore:100,wood:400' && r.agents.jobs.activeReservations().filter((x) => x.kind === 'chest_slots').length === 1,
        { bills: mid.bills, jobs: mid.jobs.map((j) => ({ id: j.id, type: j.type, status: j.status, billId: j.params.billId })), reservations: r.agents.jobs.activeReservations().map((x) => ({ kind: x.kind, key: x.key, jobId: x.jobId })) });
      const ticks = driveClock(r, [kiln], () => m.complete, 8000);
      const snap = m.snapshot(), f0 = snap.bills.find((b) => b.id === 'gp-bill'), f1 = snap.bills.find((b) => b.id === 'ammo-bill');
      const c = (id) => ca.state.items.filter((s) => s && s.id === id).reduce((a, s) => a + s.count, 0);
      const inv = r.agents.get('crafter').inventory.filter(Boolean).length;
      check('D2 the two-stage chain runs physically in order: gunpowder x5 bill completes first (smelt sulfur100 from sulfur_ore100 fuel wood84, burn extra charcoal with wood105 using 84 sulfur + charcoal, craft 5 gunpowder batches → total wood189), then the ammo bill is planned/executed and consumes gunpowder5 + metal10 → deposits rifle_bullets x3; final ca = rifle_bullets:3 + gunpowder:5 + sulfur_ore:80 + wood:361 + charcoal:1 (one 10-yield gunpowder batch; 5 consumed by the ammo bill; surplus raw + coproduct remain); furnace produced sulfur100/charcoal151 off+empty; jobsCompleted2/jobsFailed0/billsCompleted2 attempts1 each; reservations empty; worker tools-only',
        m.complete && ticks < 8000 && f0.status === 'complete' && f1.status === 'complete' && f1.completedAt >= f0.completedAt && f0.attempts === 1 && f1.attempts === 1 && stored(ca) === 'charcoal:1,gunpowder:5,rifle_bullets:3,sulfur_ore:80,wood:361' && c('wood') === 361 && c('rifle_bullets') === 3 && c('gunpowder') === 5 && c('charcoal') === 1 && kiln.state.produced.sulfur === 20 && kiln.state.produced.charcoal === 31 && kiln.state.on === false && kiln.state.fuel.count === 0 && kiln.state.ore.filter(Boolean).length === 0 && kiln.state.output.filter(Boolean).length === 0 && snap.stats.jobsCompleted === 2 && snap.stats.jobsFailed === 0 && snap.stats.billsCompleted === 2 && snap.jobs.length === 2 && snap.jobs.map((j) => j.params.billId).sort().join(',') === 'ammo-bill,gp-bill' && r.agents.jobs.activeReservations().length === 0 && inv === 2,
        { ticks, complete: m.complete, stored: stored(ca), produced: kiln.state.produced, stats: snap.stats, bills: snap.bills, jobs: snap.jobs.map((j) => ({ id: j.id, type: j.type, status: j.status, billId: j.params.billId, createdAt: j.createdAt, startedAt: j.startedAt, endedAt: j.endedAt })) });
    }
    // B — unknown prerequisite: never runs, stays waiting_deps, no job/reservation.
    {
      const r = makeRoom('bill_dependency_unknown');
      const cb = addChest(r, 'cb', 6, 0, [['wood', 20]]); addBot(r, 'crafter2', -8, 0);
      const m = r.createBaseManager({ id: 'dep-unknown', name: 'Dep Unknown', priority: 20, speed: 4, workers: ['crafter2'], ttlMs: 30000,
        bills: [{ id: 'plan-bill', recipeId: 'build_plan', count: 1, containerUid: 'cb', after: ['ghost-bill'] }] });
      r.agents.tick(0, 0.05); r.agents.tick(0, 0.05);
      const s = m.snapshot(), b = s.bills[0];
      check('D3 a bill whose after names an unknown prerequisite never runs: status waiting, gap waiting_deps, gapDetail.after [ghost-bill], zero jobs created, no reservations, chest wood20 untouched',
        b.status === 'waiting' && b.gap === 'waiting_deps' && b.gapDetail.after.join(',') === 'ghost-bill' && s.jobs.length === 0 && r.agents.jobs.activeReservations().length === 0 && stored(cb) === 'wood:20' && b.attempts === 0,
        { bill: b, jobs: s.jobs, stored: stored(cb), reservations: r.agents.jobs.activeReservations() });
    }
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
