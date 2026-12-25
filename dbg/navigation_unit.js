'use strict';
// Phase 3 server-side navigation: deterministic arena, wall/door updates,
// slope capability, polygon A*, funnel/string pulling and bot path following.
// Run from repository root: node dbg/navigation_unit.js
const { Room } = require('../server/room');
const { NavigationMesh, segmentIntersection, closestOnSegment } = require('../server/agents/navigation');
const terrain = require('../shared/terrain-height');

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2200); } catch (e) { return String(detail); } })()));
}
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const distPointSeg = (p, a, b) => { const q = closestOnSegment(p, a, b); return Math.hypot(p.x - q.x, p.z - q.z); };
const segDist = (a, b, c, d) => Math.min(distPointSeg(a, c, d), distPointSeg(b, c, d), distPointSeg(c, a, b), distPointSeg(d, a, b));
const roomCleanup = [];
function makeRoom(name) {
  const r = new Room(name); clearInterval(r.timer); roomCleanup.push(r);
  // Task-4 sprint baseline: bots sprint at hunger >20%. These cases assert the
  // original walking-speed bounds (steps > 100, maxStep <= speed*dt, exact
  // 2.4 m/s walk broadcasts), so pin this probe's test bots to exactly 20%
  // hunger (at the threshold => walk at base pace). Sprint is covered by
  // dbg/bot_sprint_unit.js.
  const spawnBot = r.spawnBot.bind(r);
  r.spawnBot = (options = {}) => {
    const bot = spawnBot(options);
    if (bot) { const rec = r.agents.get(bot.id); if (rec) rec.player.hunger = 20; }
    return bot;
  };
  const id = 'pnavview' + roomCleanup.length;
  const c = { id, name: 'Observer', color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: 'Observer', guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null,
    send(m) { this.sent.push(m); } };
  r.join(c); c.sent.length = 0; r._observer = c;
  // Park the observing human away from the synthetic arena so geometric
  // clearance paths do not need crowd-avoidance detours in these unit cases.
  c.player.x = 1000; c.player.z = 1000;
  return r;
}
function tick(room, dt = 0.05) { room.agents.tick(0, dt); }
function drive(room, nav, botId, maxSteps = 1000, dt = 0.05, each) {
  let steps = 0;
  while (nav.isNavigating(botId) && steps < maxSteps) { room.agents.tick(0, dt); steps++; if (each) each(steps); }
  return steps;
}
const flat = () => 0;

(async () => {
  try {
    // -------------------- shared terrain parity / static arena geometry --------------------
    check('the shared deterministic terrain sampler reproduces known browser samples and continuous heightAt at island coordinates',
      near(terrain.sampleTerrain(210.61981485368946, 115.06212926500872), 96.45082128691251, 1e-9) &&
      near(terrain.sampleTerrain(139, 73), 117.71381312779033, 1e-9) && near(terrain.heightAt(210.6198, 115.0621), 96.39627286288916, 1e-9) &&
      typeof terrain.mulberry32 === 'function' && terrain.SEGMENTS === 320,
      { spawn: terrain.sampleTerrain(210.61981485368946, 115.06212926500872), m: terrain.sampleTerrain(139, 73) });
    check('a fresh flat NavigationMesh bakes convex CCW triangles and bidirectional gentle links with stable polygon ids',
      (() => {
        const m = new NavigationMesh({ bounds: { minX: -12, maxX: 12, minZ: -10, maxZ: 10 }, cell: 1.5, heightAt: flat, obstacles: [] });
        let ccw = true; for (const p of m.polygons) { const [a, b, c] = p.vertices; if ((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x) <= 0) ccw = false; }
        return ccw && m.polygons.length === 416 && m.links.length === 1190 && m.generation === 1 && m.links.every((l) => m.linkAllowed(l, 'someone')) &&
          m.polygons.every((p) => p.vertices.length === 3 && p.grade === 'walk' && p.id.startsWith('t:'));
      })(), { polygons: new NavigationMesh({ bounds: { minX: -12, maxX: 12, minZ: -10, maxZ: 10 }, cell: 1.5, heightAt: flat }).polygons.length });

    // -------------------- rocks/trees outdoor route, funnel tautness, exact following --------------------
    const outdoor = makeRoom('nav_unit_outdoor');
    const obstacles = [{ id: 'oak-tree', x: -2, z: 0, radius: 1.0 }, { id: 'boulder', x: 2, z: 0.5, radius: 0.8 }];
    const nav = outdoor.enableNavigation({ bounds: { minX: -12, maxX: 12, minZ: -10, maxZ: 10 }, cell: 1.5, heightAt: flat, obstacles, agentRadius: 0.36 });
    const mesh = nav.mesh;
    const straightBlocked = obstacles.some((o) => distPointSeg(o, { x: -8, z: 0 }, { x: 8, z: 0 }) < o.radius);
    const raw0 = mesh.polygons.map((p) => ({ id: p.id, x: p.cx, z: p.cz, verts: p.vertices }));
    const path = mesh.findPath({ x: -8, z: 0 }, { x: 8, z: 0 }, { actorId: 'alice' });
    const corners = path.waypoints ? path.waypoints.slice(1, -1) : [];
    const minClear = path.waypoints ? Math.min(...path.waypoints.slice(1).map((q) => Math.min(...obstacles.map((o) => Math.hypot(q.x - o.x, q.z - o.z) - o.radius)))) : -1;
    let segClear = Infinity;
    if (path.ok) for (let i = 0; i < path.waypoints.length - 1; i++) for (const o of obstacles) segClear = Math.min(segClear, distPointSeg(o, path.waypoints[i], path.waypoints[i + 1]) - o.radius);
    check('the direct outdoor line meets both real obstacle circles, yet polygon A* returns a route around them',
      straightBlocked && path.ok && path.startPolygon !== path.goalPolygon && path.polygonIds.length > 10 && path.explored > 0 && path.cost > Math.hypot(16, 0) && path.gates.length === 0, path);
    check('funnel/string-pulling collapses the triangle corridor to a few taut corners, not a zigzag per polygon, with real body clearance around every obstacle',
      path.ok && path.corners === 3 && corners.length === 3 && corners.length < path.polygonIds.length / 4 && minClear >= 0.36 && segClear >= 0.36 &&
      near(path.waypoints[0].x, -8) && near(path.waypoints[path.waypoints.length - 1].x, 8) && path.waypoints.every((q) => q.y === 0),
      { corners, n: path.polygonIds.length, minClear, segClear, waypoints: path.waypoints });
    const polygonWalk = path.polygonIds.reduce((n, id, i) => i ? n + mesh.linksById.get(path.polygonIds[i - 1] + '>' + id).length : 0, 0);
    const tautLength = path.waypoints.slice(1).reduce((n, q, i) => n + Math.hypot(q.x - path.waypoints[i].x, q.z - path.waypoints[i].z), 0);
    check('the funnel string-pull is geometrically shorter than following every triangle-centre link, and keeps only real turning corners',
      path.ok && path.waypoints.length === 5 && tautLength < polygonWalk - 0.01 && tautLength > 16 && path.cost === polygonWalk, { tautLength, polygonWalk, cost: path.cost, wp: path.waypoints });
    check('the baked polygons never contain a vertex inside an obstacle inflated by the clearance margin',
      raw0.every((p) => obstacles.every((o) => p.verts.every((v) => Math.hypot(v.x - o.x, v.z - o.z) >= o.radius + mesh.agentRadius * 0.85 - 1e-9))), { polygons: raw0.length });

    const botStart = outdoor.spawnBot({ id: 'bot-walker', name: 'Walker', teamId: 'blue', position: [-8, 0, 0], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
    const walker = outdoor.agents.get(botStart.id), wp = walker.player;
    const request = outdoor.botNavigateTo(botStart.id, { x: 8, z: 0 }, { speed: 2.4 });
    check('Room.botNavigateTo returns the planned corner list and immediately marks the bot as following', request.ok && request.status === 'following' && request.waypoints.length === 5 && outdoor.botNavigation(botStart.id).status === 'following', request);
    let maxStep = 0, minRuntimeClear = Infinity, last = { x: wp.x, z: wp.z }, headingChanges = 0, lastHeading = wp.yaw;
    const steps = drive(outdoor, nav, botStart.id, 1000, 0.05, () => {
      maxStep = Math.max(maxStep, Math.hypot(wp.x - last.x, wp.z - last.z)); last = { x: wp.x, z: wp.z };
      for (const o of obstacles) minRuntimeClear = Math.min(minRuntimeClear, Math.hypot(wp.x - o.x, wp.z - o.z) - o.radius);
      if (Math.abs(wp.yaw - lastHeading) > 0.02) headingChanges++; lastHeading = wp.yaw;
    });
    const arriveState = outdoor.botNavigation(botStart.id);
    check('the bot follows that polygon route on the Room clock: bounded steps, turns toward each corner, stays clear of both obstacles and arrives exactly at the goal',
      arriveState.status === 'arrived' && nav.stats.arrived === 1 && nav.stats.planned === 1 && nav.stats.blockedSteps === 0 && near(wp.x, 8) && near(wp.y, 0) && near(wp.z, 0) &&
      wp.moving === false && wp.speed === 0 && maxStep <= 2.4 * 0.05 + 1e-7 && maxStep > 0.1 && minRuntimeClear >= 0.36 - 1e-6 && headingChanges >= 3 && steps > 100,
      { steps, position: [wp.x, wp.y, wp.z], maxStep, minRuntimeClear, headingChanges, arriveState, stats: nav.stats });
    const states = outdoor._observer.sent.filter((m) => m.t === 'player:state' && m.state.id === botStart.id);
    check('ordinary player:state packets replicate navigation movement, walk heading, speed and clean stop with no fake client ops',
      states.length >= steps - 1 && states.some((m) => m.state.moving === true && m.state.speed === 2.4 && m.state.onGround === true) && states[states.length - 1].state.moving === false && states.every((m) => m.state.isBot === true),
      { states: states.length, steps, last: states[states.length - 1] && states[states.length - 1].state });

    // -------------------- cancellation / replacement / failure reasons --------------------
    const back = outdoor.botNavigateTo(botStart.id, { x: -8, z: 0 }, { speed: 2.0 });
    for (let i = 0; i < 16; i++) tick(outdoor);
    const midPos = { x: wp.x, z: wp.z };
    const cancelOk = outdoor.botStopNavigation(botStart.id, 'test_stop');
    const stoppedPos = { x: wp.x, z: wp.z };
    for (let i = 0; i < 12; i++) tick(outdoor);
    check('Room.botStopNavigation cancels mid-route, clears moving/speed, and the bot stays put on subsequent ticks',
      back.ok && cancelOk && outdoor.botNavigation(botStart.id).status === 'cancelled' && outdoor.botNavigation(botStart.id).reason === 'test_stop' && wp.moving === false && wp.speed === 0 &&
      near(wp.x, stoppedPos.x, 1e-9) && near(wp.z, stoppedPos.z, 1e-9) && Math.hypot(midPos.x + 8, midPos.z) > 0.2, { back, midPos, stoppedPos, player: [wp.x, wp.z], state: outdoor.botNavigation(botStart.id) });
    const badGoal = outdoor.botNavigateTo(botStart.id, { x: obstacles[0].x, z: obstacles[0].z });
    check('a goal inside a baked-out obstacle is rejected as goal_blocked without moving the bot', badGoal.ok === false && badGoal.reason === 'goal_blocked' && wp.moving === false, badGoal);
    // Command a valid route, then replace its destination mid-route: the newer request wins.
    outdoor.botNavigateTo(botStart.id, { x: -8, z: 6 }, { speed: 2.4 });
    for (let i = 0; i < 8; i++) tick(outdoor);
    const beforeReplacement = nav.stats.planned;
    const replaced = outdoor.botNavigateTo(botStart.id, { x: 6, z: -7 }, { speed: 3 });
    const repSteps = drive(outdoor, nav, botStart.id);
    check('a new botNavigateTo request replaces the old destination/path, and the bot follows to the new goal at the newly requested speed',
      replaced.ok && nav.stats.planned === beforeReplacement + 1 && near(wp.x, 6, 0.02) && near(wp.z, -7, 0.02) && outdoor.botNavigation(botStart.id).status === 'arrived' && outdoor.botNavigation(botStart.id).speed === 3, { replaced, pos: [wp.x, wp.z], status: outdoor.botNavigation(botStart.id), repSteps });

    // -------------------- wall added mid-route: local link update + live replan --------------------
    const wallsRoom = makeRoom('nav_unit_walls');
    const wallNav = wallsRoom.enableNavigation({ bounds: { minX: -12, maxX: 12, minZ: -10, maxZ: 10 }, cell: 1.5, heightAt: flat, obstacles: [], agentRadius: 0.36 });
    const wm = wallNav.mesh;
    const geomBefore = wm.generation, idsBefore = wm.polygons.map((p) => p.id), refsBefore = wm.polygons.slice();
    const wallBotSpawn = wallsRoom.spawnBot({ id: 'bot-wall', name: 'Wall Walker', teamId: 'blue', position: [-8, 0, 0], loadout: { tool: 'axe' } });
    const wbot = wallsRoom.agents.get(wallBotSpawn.id).player;
    const straight = wallsRoom.botNavigateTo(wallBotSpawn.id, { x: 8, z: 0 }, { speed: 2.4 });
    let wallAt = null;
    for (let i = 0; i < 18; i++) tick(wallsRoom);
    const reachedBeforeWall = wbot.x;
    const added = wallNav.mesh.addWall({ id: 'temporary-wall', a: [0, -1.5], b: [0, 1.5] });
    wallAt = wm.lastBarrierUpdate;
    check('adding a wall changes only crossed portal links/rules: generation, polygon count, ids and array objects are unchanged',
      straight.ok && straight.corners === 0 && added && wallAt && wallAt.op === 'add' && wallAt.linksChanged > 0 && wallAt.linksChanged < 40 && wm.generation === geomBefore &&
      wm.polygons.length === idsBefore.length && wm.polygons.every((p, i) => p.id === idsBefore[i] && p === refsBefore[i]) && wm.revision > wallAt.revision - 1 && wm.links.some((l) => l.hardBlockedBy === 'temporary-wall'),
      { wallAt, generation: wm.generation, polygons: wm.polygons.length, reachedBeforeWall });
    tick(wallsRoom); // first tick after revision sees the wall, replans from the real current position
    const wallRep = wallNav.get(wallBotSpawn.id);
    check('the moving bot notices the new revision on its next tick, replans from its current position around the wall and records nav:replanned',
      wallRep.status === 'following' && wallRep.replans === 1 && wallRep.path.corners >= 2 && wallRep.path.cost > 16 && wallNav.stats.replans === 1 && wallsRoom.agents.events.some((e) => e.type === 'nav:replanned' && e.botId === wallBotSpawn.id),
      { state: wallRep, events: wallsRoom.agents.events.filter((e) => e.type.startsWith('nav:')).map((e) => e.type) });
    let wallClear = Infinity, crossedWall = false; const wallTrace = [];
    const restSteps = drive(wallsRoom, wallNav, wallBotSpawn.id, 1000, 0.05, (i) => {
      wallClear = Math.min(wallClear, distPointSeg(wbot, { x: 0, z: -1.5 }, { x: 0, z: 1.5 }));
      if (wbot.x >= 0 && wbot.x < 1 && wbot.z > -1.5 && wbot.z < 1.5) crossedWall = true;
      if (i % 12 === 0) wallTrace.push([+wbot.x.toFixed(2), +wbot.z.toFixed(2)]);
    });
    check('after replanning, deterministic steering carries the bot around the wall endpoint with body clearance, never through its segment, to the original goal',
      wallNav.get(wallBotSpawn.id).status === 'arrived' && near(wbot.x, 8) && near(wbot.z, 0) && wallClear >= 0.36 - 0.005 && crossedWall === false && restSteps > 80,
      { wallClear, crossedWall, pos: [wbot.x, wbot.z], trace: wallTrace });

    // Remove the obstacle while walking the detour: next tick the path becomes straight/taut again.
    wallsRoom.spawnBot({ id: 'bot-remover', name: 'Returner', teamId: 'red', position: [8, 0, 0], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
    const rbot = wallsRoom.agents.get('bot-remover').player;
    const detour = wallsRoom.botNavigateTo('bot-remover', { x: -8, z: 0 }, { speed: 2.4 });
    for (let i = 0; i < 12; i++) tick(wallsRoom);
    const revBeforeRemove = wm.revision;
    const removed = wm.removeWall('temporary-wall');
    const removal = wm.lastBarrierUpdate;
    tick(wallsRoom);
    const restoredState = wallNav.get('bot-remover');
    check('removing that wall updates the crossed links locally (still the same baked polygons) and the active detour replans to a direct taut route on the next tick',
      detour.ok && detour.corners >= 1 && removed && removal.op === 'remove' && removal.linksChanged > 0 && wm.generation === geomBefore && wm.polygons.every((p, i) => p === refsBefore[i]) && wm.revision === revBeforeRemove + 1 &&
      restoredState.status === 'following' && restoredState.replans === 1 && restoredState.path.corners === 0 && restoredState.waypoints.length === 2,
      { detour: { corners: detour.corners, wp: detour.waypoints }, removal, state: restoredState });
    drive(wallsRoom, wallNav, 'bot-remover');
    check('after the route is reopened the bot reaches the opposite side directly', near(rbot.x, -8, 0.02) && near(rbot.z, 0, 0.02) && wallNav.get('bot-remover').status === 'arrived', { pos: [rbot.x, rbot.z], state: wallNav.get('bot-remover') });

    // -------------------- prefab hut: closed/locked gates, authorization, edge-only updates, wall removal --------------------
    const hut = makeRoom('nav_unit_hut');
    const hutDefs = [
      { id: 'hut-west', a: [1.5, -3], b: [1.5, 3] }, { id: 'hut-east', a: [7.5, -3], b: [7.5, 3] },
      { id: 'hut-north', a: [1.5, 3], b: [7.5, 3] }, { id: 'hut-south-west', a: [1.5, -3], b: [4.5, -3] },
      { id: 'hut-south-east', a: [6, -3], b: [7.5, -3] }, { id: 'hut-door-segment', a: [4.5, -3], b: [6, -3], gateId: 'hut-door' },
    ];
    const hnav = hut.enableNavigation({ bounds: { minX: -12, maxX: 12, minZ: -12, maxZ: 12 }, cell: 1.5, heightAt: flat, agentRadius: 0.36,
      obstacles: [{ id: 'yard-stone', x: -5, z: 5.5, radius: 0.75 }], gates: [{ id: 'hut-door', open: false, locked: true, authorized: ['bot-alice'] }], barriers: hutDefs });
    const hm = hnav.mesh, hgen = hm.generation, hids = hm.polygons.map((p) => p.id), hrefs = hm.polygons.slice();
    hut.spawnBot({ id: 'bot-alice', name: 'Alice', teamId: 'blue', position: [-6, 0, 0], loadout: { tool: 'axe' } });
    hut.spawnBot({ id: 'bot-bob', name: 'Bob', teamId: 'red', position: [-6, 0, 2.6], loadout: { tool: 'axe' } });
    const alice = hut.agents.get('bot-alice').player, bob = hut.agents.get('bot-bob').player;
    const inside = { x: 4.5, z: 0 };
    const closedAlice = hut.botNavigateTo('bot-alice', inside);
    const closedBob = hut.botNavigateTo('bot-bob', inside);
    check('prefab hut: hard walls surround it and the closed doorway gate makes the interior unreachable for both bots, with the blocking gate named',
      closedAlice.ok === false && closedAlice.reason === 'door_blocked' && closedAlice.blockedGates.includes('hut-door') && closedBob.ok === false && closedBob.reason === 'door_blocked' &&
      hm.gates.get('hut-door').open === false && hm.gates.get('hut-door').locked === true && hnav.isNavigating('bot-alice') === false && !alice.moving && !bob.moving, { closedAlice, closedBob });
    const revBeforeDoor = hm.revision;
    hm.setDoor('hut-door', { open: true, locked: true });
    const aliceDoor = hm.findPath(alice, inside, { actorId: 'bot-alice' });
    const bobLocked = hm.findPath(bob, inside, { actorId: 'bot-bob' });
    check('door permission is checked per bot without rebuilding geometry: open + locked allows authorized Alice but still refuses Bob',
      aliceDoor.ok === true && bobLocked.ok === false && bobLocked.reason === 'door_blocked' && bobLocked.blockedGates.includes('hut-door') && hm.generation === hgen && hm.revision === revBeforeDoor + 1 &&
      hm.polygons.every((p, i) => p === hrefs[i] && p.id === hids[i]), { alice: aliceDoor.ok, bob: bobLocked, generation: hm.generation, rev: hm.revision });
    const directAlice = hut.botNavigateTo('bot-alice', inside, { speed: 2.6 });
    let insideHut = false, hardWallHit = false, gateCross = null, pathClear = Infinity, aliceTrace = [];
    const aliceSteps = drive(hut, hnav, 'bot-alice', 1000, 0.05, (i) => {
      if (alice.x > 1.5 + 0.36 && alice.x < 7.5 - 0.36 && alice.z > -3 + 0.36 && alice.z < 3 - 0.36) insideHut = true;
      for (const bar of hm.barriers.values()) {
        if (bar.gateId) continue;
        pathClear = Math.min(pathClear, distPointSeg(alice, bar.a, bar.b));
        if (distPointSeg(alice, bar.a, bar.b) < 0.02) hardWallHit = true;
      }
      const hit = segmentIntersection({ x: gateCross ? gateCross.x : aliceDoor.waypoints[0].x, z: gateCross ? gateCross.z : aliceDoor.waypoints[0].z }, alice, hm.barriers.get('hut-door-segment').a, hm.barriers.get('hut-door-segment').b);
      if (!gateCross && alice.z >= -3.1 && alice.z <= -2.9 && alice.x > 4.5 && alice.x < 6) gateCross = { x: alice.x, z: alice.z };
      if (i % 20 === 0) aliceTrace.push([+alice.x.toFixed(2), +alice.z.toFixed(2)]);
    });
    const aliceEnd = hnav.get('bot-alice');
    check('authorized Alice walks the string-pulled route around the wall corner, enters through the real doorway gate, and arrives inside with clearance from every hard wall',
      directAlice.ok && directAlice.corners === 3 && aliceEnd.status === 'arrived' && near(alice.x, inside.x, 0.02) && near(alice.z, inside.z, 0.02) && insideHut && !hardWallHit && pathClear >= 0.36 - 0.005 && gateCross &&
      gateCross.x > 4.5 && gateCross.x < 6 && directAlice.waypoints.some((q) => q.z < -3.05 && q.x > 0.5 && q.x < 6),
      { directAlice, aliceEnd, pos: [alice.x, alice.z], pathClear, gateCross, insideHut, hardWallHit, trace: aliceTrace });
    hm.setDoor('hut-door', { open: true, locked: false });
    const bobUnlocked = hm.findPath(bob, inside, { actorId: 'bot-bob' });
    hm.setDoor('hut-door', { open: false, locked: true });
    const bobClosedAgain = hm.findPath(bob, inside, { actorId: 'bot-bob' });
    check('unlocking removes the per-bot refusal while closing the leaf closes the portal again; all are edge-only changes with zero polygon rebuilds',
      bobUnlocked.ok === true && Array.isArray(bobUnlocked.gates) && bobUnlocked.gates.length === 0 && bobClosedAgain.ok === false && bobClosedAgain.reason === 'door_blocked' && hm.generation === hgen && hm.revision > revBeforeDoor && hm.polygons.every((p, i) => p === hrefs[i]), { bobUnlocked: bobUnlocked.ok, bobClosedAgain, rev: hm.revision });

    // Wall removed while door remains closed: a real new opening.
    hm.setDoor('hut-door', { open: false, locked: true });
    const beforeRemoval = hm.findPath(bob, inside, { actorId: 'bot-bob' });
    const removedHut = hm.removeWall('hut-west');
    const hutUpdate = hm.lastBarrierUpdate;
    const throughGap = hm.findPath(bob, inside, { actorId: 'bot-bob' });
    check('removing the west prefab wall (door still closed) opens a new route through the gap past the wall corner: only local links change, same polygon objects/generation',
      beforeRemoval.ok === false && removedHut && hutUpdate.op === 'remove' && hutUpdate.id === 'hut-west' && hutUpdate.linksChanged > 0 && hutUpdate.linksChanged < 40 && throughGap.ok === true && throughGap.corners <= 1 &&
      throughGap.waypoints.some((q) => q.x < 1.5) && throughGap.waypoints.every((q) => q.y === 0) && hm.generation === hgen && hm.polygons.every((p, i) => p === hrefs[i]), { beforeRemoval, hutUpdate, throughGap });
    hm.addWall({ id: 'hut-west', a: [1.5, -3], b: [1.5, 3] });
    const reclosed = hm.findPath(bob, inside, { actorId: 'bot-bob' });
    check('adding the wall back blocks that gap again and the closed locked door again becomes the reported obstacle',
      reclosed.ok === false && reclosed.reason === 'door_blocked' && reclosed.blockedGates.includes('hut-door') && hm.lastBarrierUpdate.op === 'add' && hm.lastBarrierUpdate.linksChanged > 0 && hm.generation === hgen,
      { reclosed, update: hm.lastBarrierUpdate });

    // An in-flight authorized route is invalidated if the door closes mid-walk.
    hm.setDoor('hut-door', { open: true, locked: true, authorized: ['bot-bob', 'bot-alice'] });
    const bobPath = hut.botNavigateTo('bot-bob', inside, { speed: 2.4 });
    let stalledAt = null;
    for (let i = 0; i < 120 && hnav.isNavigating('bot-bob'); i++) {
      tick(hut);
      if (!stalledAt && bob.x > 2.8 && bob.z < -3.2) { hm.setDoor('hut-door', { open: false, locked: true }); stalledAt = { x: bob.x, z: bob.z }; break; }
    }
    tick(hut); // observe new revision -> replans from current position; no alternate route
    const blockedState = hnav.get('bot-bob');
    const stateCountBefore = hut._observer.sent.filter((m) => m.t === 'player:state' && m.state.id === 'bot-bob').length;
    for (let i = 0; i < 10; i++) tick(hut);
    const stateCountAfter = hut._observer.sent.filter((m) => m.t === 'player:state' && m.state.id === 'bot-bob').length;
    check('closing the authorized door while Bob is mid-route cancels the in-flight path on the next revision check, stops him cleanly, and he makes no further movement',
      bobPath.ok && stalledAt && blockedState.status === 'failed' && blockedState.reason === 'door_blocked' && blockedState.blockedGates.includes('hut-door') && !hnav.isNavigating('bot-bob') &&
      bob.moving === false && bob.speed === 0 && near(bob.x, stalledAt.x, 1e-9) && near(bob.z, stalledAt.z, 1e-9) && stateCountAfter === stateCountBefore && hut.agents.events.some((e) => e.type === 'nav:blocked' && e.botId === 'bot-bob'),
      { bobPath, stalledAt, blockedState, pos: [bob.x, bob.z], stateCountBefore, stateCountAfter });
    hm.setDoor('hut-door', { open: true, locked: true });
    // Alice is still standing at the shared entry point; give Bob a different
    // real interior destination so occupancy steering does not try to put two
    // bodies on one exact point.
    const insideBob = { x: 5.4, z: 1.2 };
    const resumed = hut.botNavigateTo('bot-bob', insideBob, { speed: 2.4 });
    drive(hut, hnav, 'bot-bob');
    check('reopening the authorized door permits a fresh plan and Bob walks through it to a different unoccupied interior goal', resumed.ok && hnav.get('bot-bob').status === 'arrived' && near(bob.x, insideBob.x, 0.02) && near(bob.z, insideBob.z, 0.02), { resumed, bob: [bob.x, bob.z], state: hnav.get('bot-bob') });

    // -------------------- hill: slope-filtered directed capabilities, gentle ramp up, steep slide down only --------------------
    function hill(x, z) {
      if (x <= -2) return 0;
      if (x <= 2) return 0.5 * (x + 2);
      if (x <= 6) return 2;
      if (x <= 7) return 2 - 2 * (x - 6);
      return 0;
    }
    const hillRoom = makeRoom('nav_unit_hill');
    const hillNav = hillRoom.enableNavigation({ bounds: { minX: -10, maxX: 10, minZ: -6, maxZ: 6 }, cell: 1, heightAt: hill, maxSlope: 1.0, maxSlideSlope: 2.2, agentRadius: 0.36, obstacles: [] });
    const hl = hillNav.mesh;
    const walkPolys = hl.polygons.filter((p) => p.grade === 'walk'), slidePolys = hl.polygons.filter((p) => p.grade === 'slide');
    const badUphill = hl.findPath({ x: 8.5, z: 0 }, { x: 4, z: 0 }, { actorId: 'hill-bot' });
    const gentleUp = hl.findPath({ x: -8, z: 0 }, { x: 4, z: 0 }, { actorId: 'hill-bot' });
    const steepDown = hl.findPath({ x: 4, z: 0 }, { x: 8.5, z: 0 }, { actorId: 'hill-bot' });
    check('slope filtering is capability-based: gentle and plateau triangles are two-way walk edges, the too-steep face is omitted above maxSlope and admitted only as downhill slide grades',
      hl.polygons.length === 480 && walkPolys.length === 456 && slidePolys.length === 24 && slidePolys.every((p) => near(p.slope, 2, 0.01)) &&
      walkPolys.filter((p) => p.slope > 0.1).every((p) => near(p.slope, 0.5, 0.01)) && hl.maxSlope === 1 && hl.maxSlideSlope === 2.2 &&
      hl.links.some((l) => l.gateRefs.length === 0) && slidePolys.every((p) => p.cy < 2), { polygons: hl.polygons.length, walk: walkPolys.length, slide: slidePolys.length });
    check('A* uses the gentle west ramp from low ground to the summit (no slide polygons), and refuses the same summit from the steep east foot as unreachable uphill',
      gentleUp.ok && gentleUp.polygonIds.every((id) => hl.polyMap.get(id).grade === 'walk') && gentleUp.waypoints[0].y === 0 && gentleUp.waypoints[gentleUp.waypoints.length - 1].y === 2 &&
      badUphill.ok === false && badUphill.reason === 'unreachable', { gentleUp: { corners: gentleUp.corners, wp: gentleUp.waypoints }, badUphill });
    check('from the summit the same east face is a valid one-way slide route: A* selects slide polygons and the waypoint heights descend 2→0',
      steepDown.ok && steepDown.polygonIds.some((id) => hl.polyMap.get(id).grade === 'slide') && steepDown.waypoints[0].y === 2 && steepDown.waypoints[steepDown.waypoints.length - 1].y === 0 &&
      steepDown.waypoints.every((q, i, a) => i === 0 || q.y <= a[i - 1].y + 1e-9), { steepDown: steepDown.ok && steepDown.polygonIds.map((id) => hl.polyMap.get(id).grade), wp: steepDown.waypoints });
    let directionalViolation = false;
    for (const link of hl.links) {
      const from = hl.polyMap.get(link.from), to = hl.polyMap.get(link.to);
      if ((from.grade === 'slide' || to.grade === 'slide') && hl.linkAllowed(link, 'hill-bot') && !(to.cy < from.cy - 1e-4)) directionalViolation = true;
    }
    check('no allowed link enters or climbs a steep slide upward; high-to-low slide edges exist while reverse edges are unavailable', !directionalViolation && slidePolys.every((p) => hl.outgoing.get(p.id) && hl.outgoing.get(p.id).some((l) => hl.linkAllowed(l, 'hill-bot'))), { violation: directionalViolation });
    hillRoom.spawnBot({ id: 'bot-climber', name: 'Climber', teamId: 'blue', position: [-8, 0, 0], loadout: { tool: 'axe' } });
    hillRoom.spawnBot({ id: 'bot-slider', name: 'Slider', teamId: 'red', position: [5.5, 2, 0], loadout: { tool: 'axe' } });
    const climber = hillRoom.agents.get('bot-climber').player, slider = hillRoom.agents.get('bot-slider').player;
    const climbReq = hillRoom.botNavigateTo('bot-climber', { x: 4, z: 0 }, { speed: 2.2 });
    let monotoneUp = true, previousY = climber.y; drive(hillRoom, hillNav, 'bot-climber', 1200, 0.05, () => { if (climber.y < previousY - 1e-9) monotoneUp = false; previousY = climber.y; if (!near(climber.y, hill(climber.x, climber.z), 1e-9)) monotoneUp = false; });
    check('a bot physically walks up the gentle route on the shared height field, its y follows the ramp monotonically and reaches the raised summit at y=2',
      climbReq.ok && climbReq.polygonIds.every((id) => hl.polyMap.get(id).grade === 'walk') && hillNav.get('bot-climber').status === 'arrived' && near(climber.x, 4, 0.02) && near(climber.y, 2, 1e-9) && monotoneUp,
      { climbReq, final: [climber.x, climber.y, climber.z], monotoneUp });
    const slideReq = hillRoom.botNavigateTo('bot-slider', { x: 8.5, z: 0 }, { speed: 2.6 });
    let descending = true, slideY = slider.y; const slideTraceY = [];
    drive(hillRoom, hillNav, 'bot-slider', 1200, 0.05, () => { if (slider.y > slideY + 1e-9) descending = false; slideY = slider.y; if (!near(slider.y, hill(slider.x, slider.z), 1e-9)) descending = false; if (slideTraceY.length < 8) slideTraceY.push(+slider.y.toFixed(2)); });
    check('the bot uses real directed downhill slides: y follows the steep face down monotonically to the east foot, and the failed uphill request from that foot never moves a bot',
      slideReq.ok && slideReq.polygonIds.some((id) => hl.polyMap.get(id).grade === 'slide') && hillNav.get('bot-slider').status === 'arrived' && near(slider.x, 8.5, 0.02) && near(slider.y, 0, 1e-9) && descending && badUphill.ok === false,
      { slideReq: slideReq.ok && slideReq.polygonIds.map((id) => hl.polyMap.get(id).grade), final: [slider.x, slider.y, slider.z], descending, slideTraceY });

    // -------------------- steering safety nets / action integration --------------------
    const probeBot = outdoor.agents.get(botStart.id).player;
    const from = { x: -4, y: 0, z: 0 };
    const steer = mesh.steerMove(outdoor, probeBot, from, { x: -1.2, z: 0 }, mesh.agentRadius); // into the oak circle (center -2,0 radius1)
    const dd = Math.hypot(steer.x - obstacles[0].x, steer.z - obstacles[0].z) - obstacles[0].radius;
    check('local steering is a real collision safety net: a proposed step into a tree circle is pushed out or refused; the resulting safe position never penetrates the clearance radius',
      steer.blocked === 'oak-tree' && steer.kind === 'obstacle' && dd >= mesh.agentRadius - 1e-4 && Math.hypot(steer.x - from.x, steer.z - from.z) < Math.hypot(-1.2 - from.x, -from.z), { steer, clearance: dd });
    // Active timed action pauses navigation, then it resumes to the same goal.
    wallsRoom.agents.get('bot-wall').player.x = 1000; wallsRoom.agents.get('bot-wall').player.z = 1000;
    wallsRoom.agents.get('bot-remover').player.x = -8; wallsRoom.agents.get('bot-remover').player.z = 0;
    const actionNav = wallsRoom.botNavigateTo('bot-remover', { x: 8, z: 0 }, { speed: 2.4 });
    for (let i = 0; i < 12; i++) tick(wallsRoom);
    const pausedAt = { x: rbot.x, z: rbot.z };
    const equip = wallsRoom.botAct('bot-remover', 'equip', { tool: 'axe' }); // already held, still a real timed action
    for (let i = 0; i < 3; i++) tick(wallsRoom);
    const pausedAfter = { x: rbot.x, z: rbot.z };
    drive(wallsRoom, wallNav, 'bot-remover', 1200);
    check('Phase 2 timed actions integrate safely: an active equip pauses path movement, then the same path resumes and arrives; derived navigation state is not persisted as durable bot keys',
      actionNav.ok && equip.ok && rbot.moving === false && near(pausedAfter.x, pausedAt.x, 1e-9) && near(pausedAfter.z, pausedAt.z, 1e-9) && wallNav.get('bot-remover').status === 'arrived' && near(rbot.x, 8, 0.02) && near(rbot.z, 0, 0.02) &&
      !JSON.stringify(wallsRoom.exportState().agents).includes('polygonIds'),
      { actionOk: actionNav.ok, equipOk: equip.ok, equip: roomCleanup.length && wallsRoom.botAction('bot-remover'), moving: rbot.moving, pausedAt, pausedAfter, final: [rbot.x, rbot.z], status: wallNav.get('bot-remover').status, leak: JSON.stringify(wallsRoom.exportState().agents).includes('polygonIds') });
  } catch (e) {
    check('probe completed without an unexpected exception', false, e && e.stack || String(e));
  } finally {
    for (const r of roomCleanup) clearInterval(r.timer);
  }
  const failed = checks.filter((c) => !c.ok).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
