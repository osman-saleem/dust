'use strict';
// WorkerRunner support probe for post-combat looting:
//  - a first-class pickup step walks to a real world drop, aims and uses the
//    ordinary authoritative pickup action (so the drop leaves the ground and
//    the item enters the real inventory);
//  - startPriority parks an interrupted original run, executes the loot run,
//    restores the original still interrupted, and resume() continues it to
//    completion. Run: node dbg/worker_priority_pickup_unit.js
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const FLAT = 5, flat = () => FLAT;
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 4000); } catch (e) { return String(e); } })()));
}

function mk(name) {
  const r = new Room(name); clearInterval(r.timer); r.broadcast = () => {};
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: [], trees: [], hemp: [], berries: [] });
  r.enableActivities();
  r.spawnBot({ id: 'looter', name: 'Looter', teamId: 'blue', position: [0, FLAT, 0], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
  return r;
}
function count(rec, id) { return rec.inventory.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0); }
function tickUntil(r, done, max = 1600) { let n = 0; while (n++ < max && !done()) r.agents.tick(Date.now() + n * 100, 0.05); return n; }

(async () => {
  const realNow = Date.now; let fake = realNow(); Date.now = () => fake;
  try {
    {
      const r = mk('worker_priority_pickup_a');
      r.world.drops.set('dead-1:death-1', { uid: 'dead-1:death-1', owner: 'dead-1', id: 'rifle', count: 1,
        pos: [7, FLAT + 0.25, 0], quat: [0, 0, 0, 1], sleeping: false, stuck: false, arrow: false });
      r.world.drops.set('dead-1:death-2', { uid: 'dead-1:death-2', owner: 'dead-1', id: 'rifle_bullets', count: 17,
        pos: [6.5, FLAT + 0.25, 0.4], quat: [0, 0, 0, 1], sleeping: false, stuck: false, arrow: false });
      const w = r.agents.worker, rec = r.agents.get('looter');
      // Original task: walk away to (10,0), which the priority loot run must pause.
      const orig = w.start('looter', { name: 'original gather trip', speed: 2.4, steps: [{ type: 'goto', x: 10, z: 0 }] });
      for (let i = 0; i < 8; i++) { fake += 100; r.agents.tick(fake, 0.1); }
      const movedBefore = rec.player.x > 0.1;
      const int = w.interrupt('looter', 'combat_loot');
      const loot = w.startPriority('looter', { name: 'loot dead-1', speed: 3.0, steps: [
        { type: 'pickup', uid: 'dead-1:death-1' },
        { type: 'pickup', uid: 'dead-1:death-1' }, // duplicate must be a harmless skipped step
        { type: 'pickup', uid: 'dead-1:death-2' },
      ] });
      check('A1 startPriority accepts a bot whose original run is interrupted, parks the original and starts the loot run',
        orig.ok && int.ok && loot.ok && w.parked.has('looter') && w.active.get('looter').run.id === loot.runId && w.active.get('looter').run.priority === true,
        { orig, int, loot, parked: w.parked.size, active: w.active.get('looter') && w.active.get('looter').run.id });
      const blocked = w.startPriority('looter', [{ type: 'pickup', uid: 'nope' }], { name: 'second loot' });
      check('A2 a second priority run is refused busy while one is already active; it never overwrites the parked original',
        blocked.ok === false && blocked.reason === 'priority_active' && w.parked.has('looter'),
        { blocked });
      const n = tickUntil(r, () => w.active.get('looter') && w.active.get('looter').run.id === orig.runId, 1600);
      const active = w.active.get('looter'), task = r.botTask('looter');
      check('A3 loot run physically walks to both real drops and picks them up: rifle1 + rifle_bullets17 are in the looter inventory, drops are gone, duplicate pickup was skipped, worker:priority_finished recorded',
        count(rec, 'rifle') === 1 && count(rec, 'rifle_bullets') === 17 && r.world.drops.size === 0 &&
        r.agents.events.some((e) => e.type === 'worker:priority_finished' && e.botId === 'looter' && e.status === 'done' && e.restoredRunId === orig.runId),
        { n, inv: rec.inventory.filter(Boolean), drops: [...r.world.drops.keys()], events: r.agents.events.filter((e) => e.type.startsWith('worker:priority')).slice(-3) });
      check('A4 when the loot run finishes the original run is restored to active, still interrupted at its paused step, and lastByBot points at it again',
        active && active.run.id === orig.runId && active.run.status === 'interrupted' && w.parked.size === 0 && task && task.id === orig.runId && task.status === 'interrupted' && movedBefore,
        { active: active && { id: active.run.id, status: active.run.status, stepIndex: active.run.stepIndex }, task: task && { id: task.id, status: task.status }, parked: w.parked.size });
      const resumed = w.resume('looter');
      tickUntil(r, () => !w.isActive('looter'), 1600);
      const ended = w.lastByBot.get('looter');
      check('A5 resume() continues the original goto and it finishes done at the original destination; picked-up loot stays in the real inventory',
        resumed.ok === true && ended && ended.id === orig.runId && ended.status === 'done' && Math.hypot(rec.player.x - 10, rec.player.z) < 0.2 &&
        count(rec, 'rifle') === 1 && count(rec, 'rifle_bullets') === 17,
        { resumed, ended: ended && { id: ended.id, status: ended.status, reason: ended.reason }, pos: [rec.player.x, rec.player.y, rec.player.z], inv: rec.inventory.filter(Boolean) });
    }
    {
      // A running (not yet interrupted) original is not silently pre-empted by startPriority.
      const r = mk('worker_priority_pickup_b'); const w = r.agents.worker;
      w.start('looter', { name: 'original running', steps: [{ type: 'goto', x: 10, z: 0 }] });
      const res = w.startPriority('looter', [{ type: 'goto', x: 2, z: 0 }], { name: 'should not preempt' });
      check('B1 startPriority never pre-empts a running non-priority task by itself (caller must interrupt first); original remains active and parked is empty',
        res.ok === false && res.reason === 'busy' && w.parked.size === 0 && w.active.get('looter').run.priority !== true,
        { res, parked: w.parked.size });
    }
  } catch (e) { console.error(e.stack || e); check('probe completed without unexpected exception', false, e.stack || e); }
  Date.now = realNow;
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
