'use strict';
// Phase 6 tactical advance/search: opt-in squad patrol waypoints. Idle,
// threat-free attack-order members walk authored points in order with real
// navigation; loop true cycles, otherwise stops at the last point. Hold order
// suppresses movement; clearPatrol stops searches. Run:
//   node dbg/tactics_patrol_unit.js
const { Room } = require('../server/room');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(e); } })())); }
const flat = () => 0;
const near = (p, q, eps) => Math.hypot(p.x - q.x, p.z - q.z) <= eps;
const posOf = (r) => { const p = r.agents.get('bot-scout').player; return { x: p.x, z: p.z }; };

(async () => {
  try {
    const r = new Room('tactics_patrol_unit'); clearInterval(r.timer); r.broadcast = () => {};
    r.enableNavigation({ bounds: { minX: -18, maxX: 18, minZ: -12, maxZ: 12 }, cell: 1.5, heightAt: flat, agentRadius: 0.36, obstacles: [] });
    r.enableWorldView({ heightAt: flat, perceptionRange: 40 });
    r.spawnBot({ id: 'bot-scout', name: 'Scout', teamId: 'blue', position: [0, 0, 0], loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }] } });
    const t = r.enableTactics({ reactionMs: 0, aimErrorDeg: 0 });
    t.register('bot-scout', { weapon: 'rifle', reactionMs: 0, aimErrorDeg: 0 });
    check('P0 setPatrol validates: rejects empty / non-array point lists, accepts ordered finite waypoints with loop option; clearPatrol reports whether a patrol was present',
      t.setPatrol('blue', []) === false && t.setPatrol('blue', null) === false && t.patrols.size === 0 && t.setPatrol('blue', [{ x: 4, z: 0 }, { x: 4, z: 4 }], { loop: false }) === true && t.patrols.get('blue').points.length === 2 && t.patrols.get('blue').loop === false && t.get('bot-scout').searchIndex === 0 && t.clearPatrol('blue') === true && t.clearPatrol('blue') === false,
      { patrols: [...t.patrols.values()], state: t.get('bot-scout') });
    t.setPatrol('blue', [{ x: 4, z: 0 }, { x: 4, z: 4 }], { loop: false });
    let now = 1000, reach1 = null, reach2 = null;
    for (let i = 0; i < 400; i++) {
      now += 50; r.agents.tick(now, 0.05);
      const p = posOf(r);
      if (!reach1 && near(p, { x: 4, z: 0 }, 0.2)) reach1 = now;
      if (reach1 && !reach2 && near(p, { x: 4, z: 4 }, 0.2) && r.agents.navigation.isNavigating('bot-scout') === false) { reach2 = now; break; }
    }
    let s = t.get('bot-scout');
    check('P1 an opt-in two-point search route is walked with real navigation: scout starts at (0,0), reaches waypoint1 (4,0) then waypoint2 (4,4) within 0.2 m; searchIndex advances to 1 and searchMoves counts the two legs',
      reach1 !== null && reach2 !== null && reach2 > reach1 && near(posOf(r), { x: 4, z: 4 }, 0.2) && s.searchIndex === 1 && t.stats.searchMoves >= 2 && s.status === 'idle' && s.orderedNav === false,
      { reach1, reach2, pos: posOf(r), s, stats: { searchMoves: t.stats.searchMoves } });
    const endPos = posOf(r);
    for (let i = 0; i < 30; i++) { now += 50; r.agents.tick(now, 0.05); }
    check('P2 loop=false stops the search at the final waypoint: after 1.5 s of further ticks the scout has not moved, no navigation is active and status stays idle',
      near(posOf(r), endPos, 1e-9) && s.status === 'idle' && t.get('bot-scout').status === 'idle' && t.patrols.get('blue').loop === false && t.stats.searchMoves === 2,
      { pos: posOf(r), endPos, stats: { searchMoves: t.stats.searchMoves }, state: t.get('bot-scout') });
    // Loop: from (4,4) → back to (4,0) → (4,4) → (4,0) again.
    t.setPatrol('blue', [{ x: 4, z: 0 }, { x: 4, z: 4 }], { loop: true });
    let back1 = null, re2 = null, back2 = null;
    for (let i = 0; i < 400; i++) {
      now += 50; r.agents.tick(now, 0.05);
      const p = posOf(r);
      if (!back1 && near(p, { x: 4, z: 0 }, 0.2)) back1 = now;
      if (back1 && !re2 && near(p, { x: 4, z: 4 }, 0.2) && !r.agents.navigation.isNavigating('bot-scout')) re2 = now;
      if (re2 && near(p, { x: 4, z: 0 }, 0.2)) { back2 = now; break; }
    }
    check('P3 loop=true cycles the search: from the end point the scout walks back to (4,0), forward to (4,4) and back to (4,0) again with real navigation and counted searchMoves',
      back1 !== null && re2 !== null && back2 !== null && back1 > reach2 && re2 > back1 && back2 > re2 && t.stats.searchMoves >= 4 && t.patrols.get('blue').loop === true,
      { back1, re2, back2, moves: t.stats.searchMoves, pos: posOf(r) });
    // Hold order must suppress the search (let the current nav leg finish first).
    for (let i = 0; i < 60 && r.agents.navigation.isNavigating('bot-scout'); i++) { now += 50; r.agents.tick(now, 0.05); }
    const holdPos = posOf(r); r.setSquadOrder('bot-scout', 'hold');
    for (let i = 0; i < 30; i++) { now += 50; r.agents.tick(now, 0.05); }
    check('P4 a hold order suppresses the patrol: while holding, 1.5 s of ticks leave the scout exactly where it was, status holding, no active navigation (patrol still stored)',
      near(posOf(r), holdPos, 1e-9) && t.get('bot-scout').status === 'holding' && !r.agents.navigation.isNavigating('bot-scout') && t.patrols.has('blue'),
      { pos: posOf(r), holdPos, state: t.get('bot-scout') });
    r.setSquadOrder('bot-scout', 'attack'); t.clearPatrol('blue');
    const clearPos = posOf(r);
    for (let i = 0; i < 20; i++) { now += 50; r.agents.tick(now, 0.05); }
    check('P5 after clearPatrol the attack-order scout stops searching and stays idle at its current position; hold earlier had not destroyed the stored patrol until cleared',
      t.patrols.has('blue') === false && near(posOf(r), clearPos, 1e-9) && t.get('bot-scout').status === 'idle',
      { patrols: t.patrols.size, pos: posOf(r), clearPos, state: t.get('bot-scout') });
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
