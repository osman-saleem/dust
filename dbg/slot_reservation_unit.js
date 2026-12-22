'use strict';
// Phase 5 fine-grained chest slot reservations: a craft bill reserves enough
// free slots in its primary chest for its final output (chest_slots
// reservation tied to the bill job, quantity = new slots needed). Deposits
// from any OTHER job/run must leave those reserved slots free (worker step
// fails with reserved_slots); the owning bill job may still deposit its
// output into the reserved slot and complete. Run:
//   node dbg/slot_reservation_unit.js
const { Room } = require('../server/room');
const config = require('../server/config');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(e); } })())); }
const flat = () => 0;
const SLOTS = config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows;
let FAKE = 1000; const REAL_NOW = Date.now;

(async () => {
  try {
    const r = new Room('slot_reservation_unit'); clearInterval(r.timer); r.broadcast = () => {};
    r.enableNavigation({ bounds: { minX: -15, maxX: 15, minZ: -12, maxZ: 12 }, cell: 1, heightAt: flat, agentRadius: 0.36, obstacles: [] });
    r.enableWorldView({ heightAt: flat });
    const items = new Array(SLOTS).fill(null);
    items[0] = { id: 'wood', count: 20 };
    for (let i = 1; i <= SLOTS - 3; i++) items[i] = { id: 'stone', count: 1 }; // 45 fillers → used 46, free 2
    const ca = { uid: 'ca', owner: 'fixture', nid: 1, type: 'chest', data: { x: 6, z: 0, base: 0, yaw: 0 }, state: { items }, updatedAt: Date.now() };
    r.world.deployables.set('ca', ca);
    // Hauler is spawned first (ticks first) and right next to the chest.
    r.spawnBot({ id: 'hauler', teamId: 'blue', name: 'Hauler', position: [6, 0, 2.2], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'cloth', count: 1 }, { id: 'bow', count: 1 }] } });
    r.spawnBot({ id: 'crafter', teamId: 'blue', name: 'Crafter', position: [-8, 0, 0], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] } });
    const m = r.createBaseManager({ id: 'slot-m', name: 'Slot M', priority: 20, speed: 4, workers: ['crafter'], ttlMs: 30000,
      bills: [{ id: 'plan-bill', recipeId: 'build_plan', count: 1, containerUid: 'ca' }] });
    Date.now = () => FAKE;
    r.agents.tick(1000, 0.05); r.agents.tick(1050, 0.05);
    const snap = m.snapshot(), job = snap.jobs[0], res = r.agents.jobs.activeReservations();
    const slotRes = res.find((x) => x.kind === 'chest_slots');
    check('R1 a queued build_plan bill (chest ca: wood20 + 45 filler stacks → 46/48 slots used, 2 free) creates a fine-grained chest_slots reservation tied to the bill job: key ca, quantity 1 (one NEW slot for its final output), alongside craft_container; job active/claimed, bill queued',
      snap.bills[0].status === 'queued' && job && job.type === 'craft_bill' && slotRes && slotRes.key === 'ca' && slotRes.quantity === 1 && slotRes.jobId === job.id && res.some((x) => x.kind === 'craft_container' && x.key === 'ca') && snap.bills[0].containerUid === 'ca',
      { bills: snap.bills, job: job && { id: job.id, status: job.status, type: job.type, runId: job.runId }, reservations: res.map((x) => ({ kind: x.kind, key: x.key, q: x.quantity, jobId: x.jobId })) });
    const freeNow = ca.state.items.filter((s) => !s).length;
    // Hauler deposits: cloth (1 slot, allowed: free2−1=1 ≥ reserved1), then bow (1 slot, would leave 0 < reserved1 → refused).
    const started = r.botRunScript('hauler', { name: 'slot-probe', speed: 4, steps: [{ type: 'deposit', containerUid: 'ca', itemId: 'cloth', count: 1, label: 'Deposit cloth' }, { type: 'deposit', containerUid: 'ca', itemId: 'bow', count: 1, label: 'Deposit bow' }] });
    let ht = null, ticks = 0;
    for (let i = 0; i < 300; i++) { FAKE += 50; r.agents.tick(FAKE, 0.05); ticks++; ht = r.botTask('hauler'); if (ht && ['done', 'failed', 'cancelled', 'interrupted'].includes(ht.status)) break; }
    const haulerInv = r.agents.get('hauler').inventory.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');
    check('R2 the chest-slot reservation is enforced on other runs: a hauler next to ca deposits cloth1 into the last-but-one free slot (allowed, 1→ free1), then its second deposit (bow, would take the reserved last slot leaving 0 < reserved1) FAILS with step reason reserved_slots; bow stays in hauler inventory; chest still has exactly 1 free slot, wood20 intact, cloth added',
      started.ok === true && ht && ht.status === 'failed' && ht.steps[0].status === 'done' && ht.steps[1].status === 'failed' && ht.steps[1].reason === 'reserved_slots' && /bow:1/.test(haulerInv) && ca.state.items.filter((s) => !s).length === 1 && ca.state.items.some((s) => s && s.id === 'cloth' && s.count === 1) && ca.state.items.some((s) => s && s.id === 'wood' && s.count === 20) && r.agents.jobs.activeReservations().some((x) => x.kind === 'chest_slots' && x.quantity === 1),
      { started, ticks, task: ht && { status: ht.status, reason: ht.reason, steps: ht.steps && ht.steps.map((s) => ({ type: s.type, status: s.status, reason: s.reason, detail: s.detail })) }, inv: haulerInv, free: ca.state.items.filter((s) => !s).length });
    // Let the bill run to completion: it withdraws wood20 (frees a slot), crafts and deposits build_plan via its own job (owns the reservation).
    let n = 0; while (n < 800 && !m.complete) { FAKE += 50; r.agents.tick(FAKE, 0.05); n++; }
    const snap2 = m.snapshot(), stored = ca.state.items.filter(Boolean).map((s) => s.id + ':' + s.count);
    const cnt = (id) => ca.state.items.filter((s) => s && s.id === id).reduce((a, s) => a + s.count, 0);
    const crafterInv = r.agents.get('crafter').inventory.filter(Boolean).length;
    check('R3 the owning bill job may still use its reserved slot: it withdraws wood20, crafts, deposits build_plan1 into ca (reservation jobId === its own job via runId) and completes; ca has build_plan1, cloth1, 45 fillers, 1 free slot; reservations released; jobsCompleted1/jobsFailed0; worker tools-only',
      m.complete === true && cnt('build_plan') === 1 && cnt('cloth') === 1 && cnt('wood') === 0 && cnt('stone') === 45 && ca.state.items.filter((s) => !s).length === 1 && snap2.bills[0].status === 'complete' && snap2.stats.jobsCompleted === 1 && snap2.stats.jobsFailed === 0 && r.agents.jobs.activeReservations().length === 0 && crafterInv === 2,
      { complete: m.complete, n, cnt: { build_plan: cnt('build_plan'), cloth: cnt('cloth'), wood: cnt('wood'), stone: cnt('stone') }, free: ca.state.items.filter((s) => !s).length, stats: snap2.stats, bills: snap2.bills, reservations: r.agents.jobs.activeReservations(), stored });
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  Date.now = REAL_NOW;
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
