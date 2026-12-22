'use strict';
// Phase 6 squad roles and formations: opt-in formation slots relative to the
// squad leader's facing (line/column/wedge), leader/follower/flanker roles,
// idle threat-free followers walk real navigation paths to their slot.
// Run: node dbg/tactics_formation_unit.js
const { Room } = require('../server/room');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(e); } })())); }
const flat = () => 0;
const near = (a, b, eps) => Math.hypot(a.x - b.x, a.z - b.z) <= eps;
function setup(name) {
  const r = new Room(name); clearInterval(r.timer); r.broadcast = () => {};
  r.enableNavigation({ bounds: { minX: -18, maxX: 18, minZ: -12, maxZ: 12 }, cell: 1.5, heightAt: flat, agentRadius: 0.36, obstacles: [] });
  r.enableWorldView({ heightAt: flat, perceptionRange: 40 });
  const rifle = { tool: 'rifle', items: [{ id: 'rifle', count: 1 }, { id: 'pickaxe', count: 1 }] };
  r.spawnBot({ id: 'bot-blue', name: 'Blue', teamId: 'blue', position: [0, 0, 0], loadout: rifle });
  r.spawnBot({ id: 'bot-wing', name: 'Wing', teamId: 'blue', position: [-4, 0, -1], loadout: rifle });
  r.spawnBot({ id: 'bot-flank', name: 'Flank', teamId: 'blue', position: [-4, 0, 1], loadout: rifle });
  return r;
}
function advance(r, fromNow, ticks) { let now = fromNow; for (let i = 0; i < ticks; i++) { now += 50; r.agents.tick(now, 0.05); } return now; }
const pos = (r, id) => ({ x: r.agents.get(id).player.x, z: r.agents.get(id).player.z });

(async () => {
  try {
    const r = setup('tactics_formation');
    const t = r.enableTactics({ reactionMs: 150, aimErrorDeg: 0 });
    const r1 = t.register('bot-blue', { weapon: 'rifle' });
    const r2 = t.register('bot-wing', { weapon: 'rifle' });
    const r3 = t.register('bot-flank', { weapon: 'rifle' });
    check('F1 opt-in role assignment: first registered squad member becomes leader, later members followers; assignRole validates and changes role (flanker), invalid role rejected',
      r1.ok && r2.ok && r3.ok && t.get('bot-blue').role === 'leader' && t.get('bot-wing').role === 'follower' && t.get('bot-flank').role === 'follower' && t.assignRole('bot-flank', 'flanker') === true && t.get('bot-flank').role === 'flanker' && t.assignRole('bot-wing', 'king') === false && t.get('bot-wing').role === 'follower' && t.assignRole('nobody', 'leader') === false,
      { blue: t.get('bot-blue').role, wing: t.get('bot-wing').role, flank: t.get('bot-flank').role });
    check('F2 formation API validates: setFormation accepts line/column/wedge with a clamped spacing and rejects an unknown type',
      t.setFormation('blue', { type: 'blob' }) === false && t.setFormation('blue', { type: 'wedge', spacing: 2 }) === true && t.formations.get('blue').type === 'wedge' && t.formations.get('blue').spacing === 2, { formation: t.formations.get('blue') });
    let now = advance(r, 1000, 500);
    const wedgeFlank = { x: -4, z: -2 }, wedgeWing = { x: 2, z: -2 };
    check('F3 wedge formation with spacing 2: idle followers really walk to their slots relative to the leader facing yaw 0 — flanker (wide outer slot) at (-4,-2), wing at (2,-2); leader stays at origin; followers arrive idle with formation moves counted',
      near(pos(r, 'bot-blue'), { x: 0, z: 0 }, 1e-6) && near(pos(r, 'bot-flank'), wedgeFlank, 0.12) && near(pos(r, 'bot-wing'), wedgeWing, 0.12) && t.get('bot-wing').status === 'idle' && t.get('bot-flank').status === 'idle' && t.stats.formationMoves >= 2,
      { blue: pos(r, 'bot-blue'), wing: pos(r, 'bot-wing'), flank: pos(r, 'bot-flank'), stats: t.stats, ws: t.get('bot-wing').status, fs: t.get('bot-flank').status });
    t.setFormation('blue', { type: 'column', spacing: 1.5 });
    now = advance(r, now, 500);
    check('F4 switching to column spacing 1.5 re-routes both followers behind the leader: flanker (outer multiplier only affects side offset; column has none) lands at (0,-1.5) as index0 and wing at (0,-3) as index1; leader unchanged',
      near(pos(r, 'bot-blue'), { x: 0, z: 0 }, 1e-6) && near(pos(r, 'bot-flank'), { x: 0, z: -1.5 }, 0.12) && near(pos(r, 'bot-wing'), { x: 0, z: -3 }, 0.12),
      { blue: pos(r, 'bot-blue'), wing: pos(r, 'bot-wing'), flank: pos(r, 'bot-flank') });
    check('F5 leader handoff: assigning bot-wing as leader demotes the previous leader to follower, keeps squad uniqueness, and flips the recorded roles; invalid input leaves state intact',
      t.assignRole('bot-wing', 'leader') === true && t.get('bot-wing').role === 'leader' && t.get('bot-blue').role === 'follower' && t.get('bot-flank').role === 'flanker' && t.assignRole('bot-blue', 'admiral') === false && t.get('bot-blue').role === 'follower',
      { blue: t.get('bot-blue').role, wing: t.get('bot-wing').role, flank: t.get('bot-flank').role });
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
