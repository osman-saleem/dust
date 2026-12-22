'use strict';
// Phase 6 call-out-driven help: an attack-order ally that only HEARS a squad
// call-out advances a real navigation path to a stand-off point near the
// called-out last-seen position (no personal line of sight, no extra fire
// permission); hold-order allies stay put; the alert clears when the contact
// expires. Run: node dbg/tactics_callout_help_unit.js
const { Room } = require('../server/room');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(e); } })())); }
const flat = () => 0;
const near = (a, b, eps) => Math.hypot(a.x - b.x, a.z - b.z) <= eps;
const posOf = (r, id) => { const p = r.agents.get(id).player; return { x: p.x, z: p.z }; };

(async () => {
  try {
    const r = new Room('tactics_callout_help'); clearInterval(r.timer); r.broadcast = () => {};
    r.enableNavigation({ bounds: { minX: -18, maxX: 18, minZ: -12, maxZ: 12 }, cell: 1.5, heightAt: flat, agentRadius: 0.36, obstacles: [] });
    r.enableWorldView({ heightAt: flat, perceptionRange: 40 });
    const rifle = { tool: 'rifle', items: [{ id: 'rifle', count: 1 }, { id: 'pickaxe', count: 1 }] };
    r.spawnBot({ id: 'bot-spot', name: 'Spot', teamId: 'blue', position: [0, 0, 4], loadout: rifle });
    r.spawnBot({ id: 'bot-red', name: 'Red', teamId: 'red', position: [8, 0, 0], loadout: rifle });
    r.spawnBot({ id: 'bot-help', name: 'Help', teamId: 'blue', position: [-12, 0, 0], loadout: rifle });
    r.spawnBot({ id: 'bot-hold', name: 'Hold', teamId: 'blue', position: [-12, 0, 2], loadout: rifle });
    const t = r.enableTactics({ reactionMs: 0, aimErrorDeg: 0 });
    t.register('bot-spot', { weapon: 'rifle', reactionMs: 10000, aimErrorDeg: 0 });
    t.register('bot-help', { weapon: 'rifle', reactionMs: 0, aimErrorDeg: 0, sightRange: 2 });
    t.register('bot-hold', { weapon: 'rifle', reactionMs: 0, aimErrorDeg: 0, sightRange: 2 });
    r.setSquadOrder('bot-hold', 'hold');
    let now = 1000; r.agents.tick(now, 0.05);
    const s0 = t.get('bot-spot'), h0 = t.get('bot-help'), hold0 = t.get('bot-hold');
    const board = r.squadSnapshot('blue');
    check('H1 the spotter makes real visible contact and reports it on the squad blackboard (no shot yet: reaction 10 s); the distant ally (sightRange 2, 20 m away, no personal line of sight) hears the call-out — targetId/lastSeen/alert set, heardCallout true — and starts a real help move toward a stand-off point; the hold-order ally hears but stays put',
      t.stats.contacts === 1 && s0.shots === 0 && board.contacts.length === 1 && board.contacts[0].targetId === 'bot-red' && h0.heardCallout === true && h0.targetId === 'bot-red' && h0.lastSeen && h0.lastSeen.x === 8 && h0.status === 'responding' && h0.orderedNav === true && r.agents.navigation.isNavigating('bot-help') === true && t.stats.calloutMoves === 1 && hold0.heardCallout === true && hold0.status === 'holding' && hold0.orderedNav === false && r.agents.navigation.isNavigating('bot-hold') === false,
      { s0, h0, hold0, board, moves: t.stats.calloutMoves });
    const holdPos0 = posOf(r, 'bot-hold');
    let arrivedAt = null;
    for (let i = 0; i < 240; i++) {
      now += 50; r.agents.tick(now, 0.05);
      const hs = t.get('bot-help');
      if (!arrivedAt && !hs.orderedNav && !r.agents.navigation.isNavigating('bot-help')) { arrivedAt = now; break; }
    }
    const h1 = t.get('bot-help'), hp = posOf(r, 'bot-help'), spotAfter = t.get('bot-spot');
    check('H2 the help move is a real navigation path: starting at (-12,0) the ally walks to the 4 m stand-off point (4,0) near lastSeen (8,0) — not into the enemy — arrives with orderedNav cleared, status alerted, heardCallout still true and target remembered; it fired no shots because it has no personal line of sight',
      arrivedAt !== null && h1.heardCallout === true && h1.targetId === 'bot-red' && h1.lastSeen && near(hp, { x: 4, z: 0 }, 0.15) && Math.abs(Math.hypot(hp.x - 8, hp.z) - 4) <= 0.15 && h1.status === 'alerted' && h1.orderedNav === false && h1.shots === 0 && r.agents.navigation.isNavigating('bot-help') === false && spotAfter && spotAfter.shots === 0,
      { arrivedAt, hp, h1, spotShots: spotAfter && spotAfter.shots });
    check('H3 the hold-order ally never moved while hearing the same call-out (still exactly at its spawn point, holding status, no help move counted for it)',
      near(posOf(r, 'bot-hold'), holdPos0, 1e-9) && t.get('bot-hold').status === 'holding' && t.get('bot-hold').orderedNav === false && t.stats.calloutMoves === 1,
      { hold: posOf(r, 'bot-hold'), holdPos0, state: t.get('bot-hold'), moves: t.stats.calloutMoves });
    // Remove the refreshing spotter, then let the 8000 ms contact TTL expire.
    r.removeBot('bot-spot');
    const expireFrom = now;
    for (let i = 0; i < 200 && now < expireFrom + 8300; i++) { now += 50; r.agents.tick(now, 0.05); }
    const h2 = t.get('bot-help');
    check('H4 after the contact TTL (8000 ms) expires the heard call-out clears: heardCallout false, targetId null, lastSeen null, status back to idle and no pending navigation — the ally does not stay permanently alerted on stale knowledge',
      h2.heardCallout === false && h2.targetId === null && h2.lastSeen === null && h2.status === 'idle' && h2.orderedNav === false && r.agents.navigation.isNavigating('bot-help') === false && r.squadSnapshot('blue').contacts.length === 0,
      { h2, contacts: r.squadSnapshot('blue').contacts });
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
