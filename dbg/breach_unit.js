'use strict';
const { Room } = require('../server/room'); const rules = require('../shared/game-rules'); const { countInventory } = require('../server/agents/actions');
const flat = () => 0, r = new Room('breach_unit'); clearInterval(r.timer); r.messages = []; r.broadcast = (m) => r.messages.push(m); r.enableWorldView({ heightAt: flat });
r.world.builds.set('red:wall', { uid: 'red:wall', owner: 'red', nid: 1, type: 'wall', tier: 'stone', d: { type: 'wall', mid: [2.4, 0], base: 0, top: 3, yaw: Math.PI / 2 } });
r.world.deployables.set('red:door', { uid: 'red:door', owner: 'red', nid: 1, type: 'door', data: { x: 2.4, z: 0, base: 0, yaw: 0, open: false } });
r.spawnBot({ id: 'breacher', name: 'Breacher', teamId: 'blue', position: [0, 0, 0], loadout: { tool: 'axe', items: [{ id: 'c4', count: 3 }] } }); const rec = r.agents.get('breacher'); const realNow = Date.now;
const drive = () => { let n = 0; while (n++ < 500 && r.botTask('breacher').status === 'running') r.agents.tick(0, .05); return n; };
(async () => { try {
  const a = r.botRunScript('breacher', [{ type: 'plantC4', targetKind: 'build', targetUid: 'red:wall' }]); drive(); let t = r.botTask('breacher'); const d1 = [...r.world.drops.values()][0];
  let ok1 = a.ok && t.status === 'done' && countInventory(rec, 'c4') === 2 && d1 && d1.id === 'c4' && d1.c4Armed && d1.c4TargetKind === 'build' && d1.c4TargetUid === 'red:wall' && d1.c4EndsAt - Date.now() > 6000 && r.messages.some((m) => m.t === 'c4:armed' && m.uid === d1.uid && m.by === 'breacher') && t.steps[0].result.targetKind === 'build';
  Date.now = () => d1.c4EndsAt + 1; r.tick(); Date.now = realNow;
  ok1 = ok1 && !r.world.drops.has(d1.uid) && r.world.builds.has('red:wall') && r.world.builds.get('red:wall').c4Damage === 1 && r.messages.some((m) => m.t === 'c4:explode' && m.uid === d1.uid && m.destroyed === false && m.damage === 1);
  console.log((ok1 ? 'PASS' : 'FAIL') + ' first planted C4 consumes physical charge, arms on real wall, fuse explosion damages but does not destroy'); if (!ok1) console.log(JSON.stringify({ t, drops: [...r.world.drops.values()], wall: r.world.builds.get('red:wall'), msgs: r.messages.filter((m) => /c4|drop/.test(m.t)) }));
  const b = r.botRunScript('breacher', [{ type: 'plantC4', targetKind: 'door', targetUid: 'red:door' }]); drive(); const t2 = r.botTask('breacher'), d2 = [...r.world.drops.values()][0]; console.log((b.ok && t2.status === 'done' && d2 && d2.c4TargetKind === 'door' && countInventory(rec, 'c4') === 1 ? 'PASS' : 'FAIL') + ' second charge targets real door');
  Date.now = () => d2.c4EndsAt + 1; r.tick(); Date.now = realNow; const doorGone = !r.world.deployables.has('red:door');
  const c = r.botRunScript('breacher', [{ type: 'plantC4', targetKind: 'build', targetUid: 'red:wall' }]); drive(); const t3 = r.botTask('breacher'), d3 = [...r.world.drops.values()][0]; const armedThird = c.ok && t3.status === 'done' && countInventory(rec, 'c4') === 0 && d3;
  Date.now = () => d3.c4EndsAt + 1; r.tick(); Date.now = realNow; const wallGone = !r.world.builds.has('red:wall');
  console.log((doorGone && armedThird && wallGone ? 'PASS' : 'FAIL') + ' door destroyed by one real blast; second C4 destroys the Stone wall after prior damage'); if (!(doorGone && armedThird && wallGone)) console.log(JSON.stringify({ t2, t3, drops: [...r.world.drops.values()], doorGone, wallGone, inv: rec.inventory.filter(Boolean) }));
  // Unarmed interruption: direct authoritative action windup cancelled before impact keeps item and creates no drop.
  r.world.deployables.set('red:door2', { uid: 'red:door2', owner: 'red', nid: 2, type: 'door', data: { x: 2.4, z: 0, base: 0, yaw: 0, open: false } }); r.world.builds.delete('red:wall');
  rec.inventory[0] = { id: 'c4', count: 1 };
  const started = r.botAct('breacher', 'plant_c4', { targetKind: 'door', targetUid: 'red:door2' }); r.agents.tick(0, .1); const cancelled = r.botCancelAction('breacher', 'interrupted_before_arming');
  const interruptOk = started.ok && cancelled.ok && countInventory(rec, 'c4') === 1 && r.world.drops.size === 0 && !r.messages.some((m) => m.t === 'c4:armed' && m.targetUid === 'red:door2');
  console.log((interruptOk ? 'PASS' : 'FAIL') + ' cancel before impact keeps physical C4 and creates no armed charge'); if (!interruptOk) console.log(JSON.stringify({ started, cancelled, inv: rec.inventory.filter(Boolean), drops: [...r.world.drops.values()] }));
  process.exit(ok1 && doorGone && armedThird && wallGone && interruptOk ? 0 : 1);
} catch (e) { console.error(e); process.exit(1); } })();
