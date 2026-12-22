'use strict';
// Phase 6 first tactical slice deterministic probe (no browser).
const { Room } = require('../server/room');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2400); } catch (e) { return String(e); } })())); }
const flat = () => 0;
function setup(name) {
  const r = new Room(name); clearInterval(r.timer); r.broadcast = () => {};
  r.enableNavigation({ bounds: { minX: -18, maxX: 18, minZ: -12, maxZ: 12 }, cell: 1.5, heightAt: flat, agentRadius: 0.36, obstacles: [] });
  r.enableWorldView({ heightAt: flat, perceptionRange: 40 });
  r.spawnBot({ id: 'bot-blue', name: 'Blue', teamId: 'blue', position: [0, 0, 0], loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }, { id: 'pickaxe', count: 1 }] } });
  r.spawnBot({ id: 'bot-red', name: 'Red', teamId: 'red', position: [8, 0, 0], loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }] } });
  return r;
}
(async () => {
  try {
    const r = setup('tactics_core'), t = r.enableTactics({ reactionMs: 200, aimErrorDeg: 0 });
    const reg = t.register('bot-blue', { reactionMs: 200, aimErrorDeg: 0, weapon: 'rifle' });
    check('opt-in tactical runtime registers an armed fighter with real weapon/inventory, squad id, default attack order, full magazine, reaction delay/aim-error settings', reg.ok && r.registerFighter('bot-blue').weapon === 'rifle' && t.get('bot-blue').magazine === 16 && t.get('bot-blue').squadId === 'blue' && t.get('bot-blue').reactionMs === 200 && t.get('bot-blue').aimErrorDeg === 0 && t.register('bot-red', { weapon: 'pickaxe' }).ok === false, t.get('bot-blue'));
    r.agents.tick(1000, 0.05);
    let s = t.get('bot-blue'), red = r.world.players.get('bot-red');
    check('visible hostile contact is called out on the squad blackboard and holds fire for the configured human-like reaction delay', s.status === 'reacting' && s.targetId === 'bot-red' && s.shots === 0 && s.reactAt === 1200 && red.health === 100 && t.squad('blue').contactsFresh(1000).length === 1 && r.squadSnapshot('blue').contacts[0].sourceId === 'bot-blue', { s, board: r.squadSnapshot('blue') });
    r.agents.tick(1100, 0.05);
    check('still inside the reaction window no shot is invented', t.get('bot-blue').shots === 0 && red.health === 100);
    r.agents.tick(1200, 0.05);
    s = t.get('bot-blue');
    check('after reaction delay the bot aims through the authoritative gun API and lands a real20-damage body shot, consumes magazine/tracks shot+hit stats', s.shots === 1 && s.hits === 1 && s.magazine === 15 && red.health === 80 && t.stats.shots === 1 && t.stats.hits === 1 && s.status === 'engaged', { s, red: red.health });
    r.setSquadOrder('bot-blue', 'hold'); r.agents.tick(1900, 0.05);
    check('hold order suppresses firing even with a visible target while preserving awareness', t.get('bot-blue').shots === 1 && red.health === 80 && r.fighterState('bot-blue').order === 'hold' && r.fighterState('bot-blue').status === 'holding' && r.squadSnapshot('blue').orders.some((o) => o.workerId === 'bot-blue' && o.order === 'hold'));
    r.setSquadOrder('bot-blue', 'attack');
    // Second friendly behind wall hears contact but cannot see the target.
    r.spawnBot({ id: 'bot-two', name: 'Wing', teamId: 'blue', position: [-10, 0, 0], loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }] } });
    t.register('bot-two', { squadId: 'blue', weapon: 'rifle', sightRange: 2, reactionMs: 0 });
    r.setSquadOrder('bot-two', 'hold'); r.agents.tick(1300, 0.05);
    const wing = t.get('bot-two');
    check('a second squad member with no personal line of sight still reacts to the first bot call-out: targetId/last seen heard, heardCallout true, explicit hold keeps it from moving/firing', wing.targetId === 'bot-red' && wing.heardCallout === true && wing.status === 'holding' && wing.order === 'hold' && wing.lastSeen && wing.shots === 0 && r.squadSnapshot('blue').contacts.length >= 1, wing);
    const freshContacts = t.squad('blue').contactsFresh(1300);
    t.nowValue = 10000; const expired = r.squadSnapshot('blue'); t.nowValue = 1300;
    check('contact reports carry source/target/last-seen timestamp and expire from the shared blackboard rather than becoming permanent wallhack knowledge', freshContacts.length === 1 && freshContacts[0].ttlMs === 8000 && freshContacts[0].at === 1300 && expired.contacts.length === 0, { freshContacts, expired });

    // Combat priority suspends real Phase4 work and resumes it when threat clears.
    const w = setup('tactics_interrupt'); const wt = w.enableTactics({ reactionMs: 150, aimErrorDeg: 0, forgetMs: 1000 });
    w.agents.get('bot-red').player.x = 12;
    w.botRunScript('bot-blue', [{ type: 'goto', x: 10, z: 0 }]);
    for (let i = 0; i < 12; i++) w.agents.tick(i * 50, 0.05);
    const before = w.botTask('bot-blue'), bp = w.agents.get('bot-blue').player;
    wt.register('bot-blue', { reactionMs: 150, aimErrorDeg: 0, weapon: 'rifle' });
    const shotIn = w.botFireGun('bot-red', { targetId: 'bot-blue', weapon: 'rifle' });
    const posHit = { x: bp.x, z: bp.z };
    w.agents.tick(1000, 0.05);
    let fs = wt.get('bot-blue'), task = w.botTask('bot-blue');
    check('authoritative incoming rifle damage records attacker metadata and immediately interrupts the running gather/goto worker via WorkerRunner (path cancelled, body stops, fire held during reaction window)', shotIn.accepted && shotIn.hit && bp.health === 80 && task.status === 'interrupted' && task.reason === 'combat:bot-red' && task.lastInterruptReason === undefined && wt.get('bot-blue').pausedWorker && !w.agents.navigation.isNavigating('bot-blue') && !bp.moving && fs.shots === 0 && fs.status === 'reacting' && fs.interruptions === 1 && wt.stats.interruptions === 1 && Math.hypot(bp.x - posHit.x, bp.z - posHit.z) < 0.151, { shotIn, task, fs, pos: [bp.x, bp.z], posHit });
    w.agents.tick(1150, 0.05); fs = wt.get('bot-blue');
    check('after reaction window the interrupted worker returns fire using real botFireGun, hitting the attacker at low aim error', fs.shots === 1 && fs.hits === 1 && w.world.players.get('bot-red').health === 80, { fs, red: w.world.players.get('bot-red').health });
    // Remove the threat, let contact memory expire, expect automatic resume and completion.
    w.removeBot('bot-red'); w.agents.tick(2200, 0.05);
    const resumed = wt.get('bot-blue'), resumedTask = w.botTask('bot-blue');
    check('once the threat is gone and contact memory expires, tactical priority clears and resumes only the interrupted work with counters recorded', resumed.pausedWorker === false && resumed.status === 'idle' && resumed.resumed === 1 && wt.stats.resumed === 1 && resumedTask.lastInterruptReason === 'combat:bot-red' && (resumedTask.status === 'running' || resumedTask.status === 'done'), { resumed, resumedTask });
    let done = false; for (let i = 0; i < 400; i++) { w.agents.tick(2200 + i * 50, 0.05); if (w.botTask('bot-blue').status === 'done') { done = true; break; } }
    check('the same worker physically completes its original goto destination after resuming (no fake teleport, path replanned from stopped position)', done && Math.hypot(bp.x - 10, bp.z) < 0.03 && wt.get('bot-blue').shots === 1, { task: w.botTask('bot-blue'), pos: [bp.x, bp.z], shots: wt.get('bot-blue').shots });

    // Cover query with a real opaque wall and low-health retreat.
    const c = setup('tactics_cover'); const ct = c.enableTactics({ reactionMs: 0, aimErrorDeg: 0, retreatHealth: 35 });
    c.world.builds.set('fixture:wall', { uid: 'fixture:wall', owner: 'fixture', nid: 1, type: 'wall', d: { type: 'wall', mid: [2.5, 0], yaw: Math.PI / 2, base: 0, top: 3, minY: 0, maxY: 3 } });
    ct.register('bot-blue', { reactionMs: 0, aimErrorDeg: 0, weapon: 'rifle', retreatHealth: 35 });
    const covers = ct.findCover('bot-blue', 'bot-red', { radius: 9 });
    check('cover query returns reachable real mesh points occluded from the threat by an actual built wall, with height/distance', covers.length > 0 && covers.every((q) => !c.worldView.canSee('bot-red', { x: q.x, y: q.y + 1.1, z: q.z }, 80)) && covers.every((q) => q.y === 0 && q.hiddenFrom === 'bot-red') && c.agents.navigation.mesh.findPath({ x: 0, z: 0 }, covers[0], { actorId: 'bot-blue' }).ok, covers.slice(0, 3));
    c.world.builds.clear(); c.agents.get('bot-blue').player.health = 30;
    ct.tickBot(c.agents.get('bot-blue'), 5000, 0.05); ct.tickBot(c.agents.get('bot-blue'), 5050, 0.05);
    let rs = ct.get('bot-blue');
    check('badly hurt fighter automatically gets a retreat order and starts real navigation away from the threat', rs.order === 'retreat' && rs.status === 'retreating' && c.agents.navigation.isNavigating('bot-blue') && ct.stats.retreats === 1 && c.squadSnapshot('blue').orders.some((o) => o.order === 'retreat'), rs);
    for (let i = 0; i < 300 && c.agents.navigation.isNavigating('bot-blue'); i++) c.agents.tick(5100 + i * 50, 0.05);
    rs = ct.get('bot-blue'); const cp = c.agents.get('bot-blue').player;
    check('retreat physically moves the fighter farther from the attacker then holds rather than resuming fire while critically hurt', !c.agents.navigation.isNavigating('bot-blue') && rs.status === 'holding' && Math.hypot(cp.x - 8, cp.z) > 8.5 && Math.hypot(cp.x - 8, cp.z) > 8.01 && ct.get('bot-blue').shots === 0, { rs, pos: [cp.x, cp.z], dist: Math.hypot(cp.x - 8, cp.z) });
    check('unknown fighters/orders are rejected, and snapshots are detached copies', ct.register('nobody') === null && ct.setOrder('bot-blue', 'dance') === false && (() => { const a = ct.get('bot-blue'); a.status = 'tampered'; return ct.get('bot-blue').status !== 'tampered'; })() && ct.get('nobody') === null);
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length; console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length); process.exit(failed ? 1 : 0);
})();
