'use strict';
// Phase 6 flanking movement: a fighter with role 'flanker' and a visible threat
// walks a real navigation path once per target to a lateral flank point (6 m
// to its side, 2 m short of the target) and then fires from there; a follower
// ally just fights from where it stands. Run: node dbg/tactics_flanking_unit.js
const { Room } = require('../server/room');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(e); } })())); }
const flat = () => 0;
const near = (p, q, eps) => Math.hypot(p.x - q.x, p.z - q.z) <= eps;
const posOf = (r, id) => { const p = r.agents.get(id).player; return { x: p.x, z: p.z }; };
let FAKE = 0; const REAL_NOW = Date.now;

(async () => {
  try {
    Date.now = () => FAKE;
    const r = new Room('tactics_flanking_unit'); clearInterval(r.timer); r.broadcast = () => {};
    r.enableNavigation({ bounds: { minX: -18, maxX: 18, minZ: -12, maxZ: 12 }, cell: 1.5, heightAt: flat, agentRadius: 0.36, obstacles: [] });
    r.enableWorldView({ heightAt: flat, perceptionRange: 40 });
    const rifle = { tool: 'rifle', items: [{ id: 'rifle', count: 1 }] };
    r.spawnBot({ id: 'bot-flank', name: 'Flank', teamId: 'blue', position: [0, 0, 0], loadout: rifle });
    r.spawnBot({ id: 'bot-line', name: 'Line', teamId: 'blue', position: [0, 0, 2], loadout: rifle });
    r.spawnBot({ id: 'bot-red', name: 'Red', teamId: 'red', position: [8, 0, 0], loadout: rifle });
    r.world.players.get('bot-red').health = 100000;
    const t = r.enableTactics({ reactionMs: 0, aimErrorDeg: 0 });
    t.register('bot-flank', { weapon: 'rifle', reactionMs: 0, aimErrorDeg: 0, role: 'flanker' });
    t.register('bot-line', { weapon: 'rifle', reactionMs: 0, aimErrorDeg: 0, role: 'follower' });
    FAKE = 1000; r.agents.tick(1000, 0.05);
    let f = t.get('bot-flank'), ln = t.get('bot-line');
    const goal = { x: 6, z: -6 };
    check('F1 on first visible contact the flanker (role flanker, bot id length odd → side -1) does not fire from the spot: it starts a real navigation flank move to the lateral point (6,-6) — 6 m to the side and 2 m short of the threat at (8,0) — status flanking, orderedNav true, flankMoves 1; the follower ally fights from its place (no nav) and fires',
      f.role === 'flanker' && f.status === 'flanking' && f.orderedNav === true && r.agents.navigation.isNavigating('bot-flank') === true && f.shots === 0 && f.flankMoves === 1 && f.flankTargetId === 'bot-red' && f.flankSettled === false && f.flankGoal && near(f.flankGoal, goal, 1e-6) && t.stats.flankMoves === 1 && ln.orderedNav === false && ln.status === 'engaged' && ln.shots === 1 && near(posOf(r, 'bot-line'), { x: 0, z: 2 }, 1e-9),
      { flank: f, line: ln, goal, pos: posOf(r, 'bot-flank'), stats: { flankMoves: t.stats.flankMoves } });
    let arrivedAt = null;
    for (let i = 0; i < 200; i++) {
      FAKE = 1000 + (i + 1) * 50; r.agents.tick(FAKE, 0.05);
      const s = t.get('bot-flank');
      if (!s.orderedNav && !r.agents.navigation.isNavigating('bot-flank')) { arrivedAt = FAKE; break; }
    }
    f = t.get('bot-flank');
    check('F2 the flank move is a real navigation path: the flanker arrives at the flank point (6,-6) within 0.2 m, orderedNav clears, status settles to engaged with flankSettled true and it then fires (shots ≥1) while the follower never flanked',
      arrivedAt !== null && near(posOf(r, 'bot-flank'), goal, 0.2) && f.orderedNav === false && f.flankSettled === true && f.status === 'engaged' && f.shots >= 1 && f.flankMoves === 1 && t.get('bot-line').orderedNav === false && t.get('bot-line').flankMoves === 0 && t.stats.flankMoves === 1,
      { arrivedAt, pos: posOf(r, 'bot-flank'), f, line: t.get('bot-line') });
    const shotsAtArrival = f.shots;
    for (let i = 0; i < 30; i++) { FAKE += 50; r.agents.tick(FAKE, 0.05); }
    f = t.get('bot-flank');
    check('F3 the flank happens only once per target: after arrival 1.5 s of further combat ticks add shots but no new flank move (flankMoves stays 1, stats.flankMoves 1, orderedNav false, no navigation) and the fighter holds its flank position',
      f.shots > shotsAtArrival && f.flankMoves === 1 && t.stats.flankMoves === 1 && f.orderedNav === false && r.agents.navigation.isNavigating('bot-flank') === false && near(posOf(r, 'bot-flank'), goal, 0.2) && f.flankTargetId === 'bot-red',
      { shotsAtArrival, f, pos: posOf(r, 'bot-flank') });
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  Date.now = REAL_NOW;
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
