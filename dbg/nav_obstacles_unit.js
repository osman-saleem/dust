'use strict';
// Navigation slice 1b: dynamic collision obstacles + bot survival vitals.
//   O1  static terrain route is straight; overlay circles inflate by body
//       clearance, block edges, detour/string-pull around a tree, reject goals
//       inside the trunk; removing the overlay restores the direct route
//   O2  client op nav:obstacles chunks install a validated room catalog;
//       /walkto becomes obstacle-aware and really drives around the tree
//   O3  a tree/obstacle added while the bot is walking increments revision:
//       TerrainWalker replans from the real current position on Room.tick and
//       arrives without ever entering the new solid footprint
//   O4  removing that obstacle (empty re-sync) replans back to the direct
//       route (obstacleAware false, 2 waypoints) and still arrives
//   V1  bots drain hunger/water on real game time at the same normal rate as
//       the owner client (1/min walking/idle), carry values in player:state,
//       clamp at 0 and apply the shared owner zero-need drain (1 hp/s total
//       while hunger or water is 0), persist across restore
// Run: node dbg/nav_obstacles_unit.js
const { Room } = require('../server/room');
const terrain = require('../shared/terrain-height');
const config = require('../server/config');
const rules = require('../shared/game-rules');
const commands = require('../server/commands');
const { getTerrainNavigator } = require('../server/agents/terrain-navigation');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 5000); } catch (e) { return String(e); } })())); }
const rooms = [];
let pn = 0;
function mk(name) { const r = new Room(name); clearInterval(r.timer); rooms.push(r); return r; }
function humanAt(room, name, px, pz, aimx, aimz) {
  const id = 'pobs' + String(++pn).padStart(4, '0');
  const c = { id, name, color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: name, guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  room.join(c); c.sent.length = 0;
  const p = c.player, y = terrain.sampleTerrain(px, pz), ty = terrain.sampleTerrain(aimx, aimz), dx = aimx - px, dz = aimz - pz, dy = ty - (y + config.ARROW_EYE_HEIGHT);
  Object.assign(p, { x: px, y, z: pz, yaw: Math.atan2(-dx, -dz), headYaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)), ready: true, alive: true, health: 100 });
  return c;
}
const msgs = (c) => c.sent.filter((m) => m.t === 'chat' && m.system).map((m) => m.text);
function tickRoom(room, ticks, stepMs = 100, each = null) {
  const realNow = Date.now, base = realNow(); let fake = base; Date.now = () => fake; room.lastTick = fake;
  try { for (let i = 0; i < ticks; i++) { fake += stepMs; room.tick(); if (each && each(i) === false) return i + 1; } return ticks; } finally { Date.now = realNow; }
}
function sendObstacleSnapshot(room, client, circles, seq) {
  const flat = []; for (const c of circles) flat.push(Math.round(c.x * 10), Math.round(c.z * 10), Math.ceil(c.r * 100));
  const per = 3000, parts = Math.max(1, Math.ceil(circles.length / per));
  for (let part = 0; part < parts; part++) room.handleOp(client, { op: 'nav:obstacles', v: 1, seq, total: circles.length, parts, part, circles: flat.slice(part * per * 3, (part + 1) * per * 3) });
}

(async () => {
  try {
    const nav = getTerrainNavigator();
    // O1 - overlay geometry on the real terrain graph.
    const s = { x: 160, z: -160 }, g = { x: 180, z: -160 }, tree = { x: 170, z: -160, r: 0.26 };
    const plain = nav.findPath(s, g), ov = nav.buildObstacleOverlay([tree], { revision: 7 });
    const around = nav.findPath(s, g, { overlay: ov });
    let minD = Infinity, maxSampleStep = 0;
    for (let k = 1; k < around.waypoints.length; k++) {
      const a = around.waypoints[k - 1], b = around.waypoints[k], d = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.ceil(d / 0.1));
      for (let i = 0; i <= n; i++) { const t = i / n, x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t; minD = Math.min(minD, Math.hypot(x - tree.x, z - tree.z)); }
    }
    check('O1 synthetic tree-on-straight-route overlay: plain terrain path is direct (2 waypoints, 20.15 m); buildObstacleOverlay inflates trunk r0.26 by body clearance0.40 -> R0.66, blocks 2 grid edges, A* detours via (168,-168) with 3 waypoints / 25.85 m (raw4/expanded5); every 10 cm of the route keeps >=R from the trunk; the old straight line is not walkable with overlay; goal at the trunk gives goal_blocked and start inside gives start_blocked; without overlay direct route is unchanged',
      plain.ok && plain.nodes === 2 && Math.abs(plain.cost - 20.1466) < 0.02 && ov.clearance > 0.399 && ov.clearance < 0.401 && ov.maxR > 0.659 && ov.maxR < 0.661 && ov.blockedEdges.filter((x) => x).length === 2 && around.ok === true && around.nodes === 3 && around.rawNodes === 4 && around.expanded === 5 && around.waypoints[1].x === 168 && around.waypoints[1].z === -168 && Math.abs(around.cost - 25.85005) < 0.01 && around.obstacleAware === true && around.obstacleCircles === 1 && around.obstacleRevision === 7 &&
      minD >= 0.66 - 1e-6 && nav.segmentWalkable(s, g, ov) === false && nav.findPath(s, { x: 170, z: -160 }, { overlay: ov }).reason === 'goal_blocked' && nav.findPath({ x: 170, z: -160 }, g, { overlay: ov }).reason === 'start_blocked' && nav.segmentWalkable(s, g) === true,
      { plainCost: plain.cost, around, clearance: ov.clearance, maxR: ov.maxR, blockedEdges: ov.blockedEdges.filter((x) => x).length, minD });

    // O2 - actual chunk op + command + obstacle-following walk.
    const r = mk('nav_obstacles_walk'), c = humanAt(r, 'Obstacle Tester', 160, -153.5, 160, -160);
    const spawn = commands.handleChatCommand(r, c, '/spawnbot Walker', { target: [160, terrain.sampleTerrain(160, -160), -160] });
    const rec = r.agents.get(spawn.bot.id), p = rec.player, id = rec.id;
    // Task-4 sprint baseline: bots sprint at hunger >20% (draining 10/min);
    // this fixture asserts the original walking speed/timing (0.32 m/tick,
    // 10-tick positions, normal 1/min walking drain). Pin hunger and water to
    // exactly 20% (at the threshold => walk at base pace, normal drain).
    // Sprinting + its sprint-rate drain are covered by dbg/bot_sprint_unit.js.
    p.hunger = 20; p.water = 20;
    const badMsg = r.handleOp(c, { op: 'nav:obstacles', v: 1, seq: 99, total: 2, parts: 1, part: 1, circles: [1700, -1600, 26] });
    sendObstacleSnapshot(r, c, [tree], 1);
    const cat = r.navObstacles, o2 = r.getTerrainObstacleOverlay();
    const w1 = commands.handleChatCommand(r, c, '/walkto ' + id + ' 180 -160');
    check('O2 room nav:obstacles chunks: invalid nonzero first part refused, valid 1-circle snapshot installs revision1 rawCount1 with normalized {x170,z-160,r0.26}; overlay built (1 circle); /walkto 180 -160 succeeds obstacleAware with 3 waypoints/25.85 m via (168,-168) instead of the plain 2-waypoint line; private reply explicitly says Static collision avoidance ON: 1 synced collision footprint, conservative circles revision1, and that constructed walls/doors/floors are not modelled yet',
      badMsg === false && spawn.ok && cat.revision === 1 && cat.rawCount === 1 && cat.circles.length === 1 && cat.circles[0].x === 170 && cat.circles[0].z === -160 && cat.circles[0].r === 0.26 && o2 && o2.count === 1 && o2.revision === 1 &&
      w1.ok === true && w1.obstacleAware === true && w1.obstacleCircles === 1 && w1.obstacleRevision === 1 && w1.nodes === 3 && w1.waypoints[1].x === 168 && w1.waypoints[1].z === -168 && Math.abs(w1.cost - 25.85005) < 0.01 &&
      msgs(c).some((m) => m.includes('Static collision avoidance ON: 1 synced collision footprints') && m.includes('revision 1') && m.includes('Constructed walls/doors/floors and other dynamic structures are not modelled yet')) && r.agents.events.some((e) => e.type === 'nav:obstacles_synced' && e.count === 1 && e.revision === 1),
      { badMsg, cat, overlay: o2 && { count: o2.count, revision: o2.revision, ms: o2.buildMs }, w1, msgs: msgs(c).slice(-2) });
    let blockedTicks = 0, minClear = Infinity;
    const ticks1 = tickRoom(r, 300, 100, (i) => {
      if (!nav._pointObstacleFree(p.x, p.z, o2)) blockedTicks++;
      const d = Math.hypot(p.x - tree.x, p.z - tree.z); if (d < minClear) minClear = d;
      const st = r.botWalkState(id); return st && st.status === 'arrived' ? false : true;
    });
    const stArr = r.botWalkState(id), clearAfter = r.getTerrainObstacleOverlay();
    check('O2b the bot physically walks the detour on normal Room.tick: 100 ms steps reach the goal in <300 ticks exactly at180,-160 on terrain, no sampled tick is inside the inflated tree circle (blockedTicks0), closest approach >=0.66 m, state arrived has obstacleAware/replan0',
      stArr && stArr.status === 'arrived' && ticks1 < 300 && Math.hypot(p.x - 180, p.z + 160) < 1e-6 && Math.abs(p.y - terrain.sampleTerrain(180, -160)) < 1e-4 && blockedTicks === 0 && minClear >= 0.66 - 1e-6 && stArr.replans === 0 && stArr.obstacleAware === true && r.getTerrainObstacleOverlay() === clearAfter,
      { ticks1, pos: [p.x, p.y, p.z], blockedTicks, minClear, stArr: stArr && { status: stArr.status, replans: stArr.replans, nodes: stArr.nodes, cost: stArr.cost } });
    // V1 - vitals on the same real walking bot.
    const walkedSeconds1 = ticks1 * 0.1, expH = 20 - walkedSeconds1 * rules.SURVIVAL_RATES.normalPerMinute / 60;
    const statusAfterWalk = commands.handleChatCommand(r, c, '/navstatus ' + id);
    check('V1 walking bot at exactly 20% hunger (not sprinting) drains vitals on real game time at the same normal rate as a human owner: after ~'+walkedSeconds1.toFixed(1)+' s walking, hunger and water are both 20 - seconds/60 = '+expH.toFixed(4)+' (dropped '+ (20 - expH).toFixed(4) +'), never the sprint 10/min rate; health stays100; the authoritative player:state broadcast includes those hunger/water values; /navstatus shows the arrived obstacle-aware walk and its Needs line reports hunger '+p.hunger.toFixed(2)+'/100, water '+p.water.toFixed(2)+'/100 so the player can watch depletion in-game',
      Math.abs(p.hunger - expH) < 1e-6 && Math.abs(p.water - expH) < 1e-6 && p.hunger < 20 && p.health === 100 && p.hunger === p.water &&
      (() => { const ev = c.sent.filter((m) => m.t === 'player:state' && m.state && m.state.id === id); const last = ev[ev.length - 1]; return !!last && Math.abs(last.state.hunger - p.hunger) < 1e-9 && Math.abs(last.state.water - p.water) < 1e-9 && last.state.moving === false; })() &&
      statusAfterWalk.ok === true && statusAfterWalk.message.includes('arrived at 180.0, -160.0') && statusAfterWalk.message.includes('Needs: hunger ' + p.hunger.toFixed(2) + '/100, water ' + p.water.toFixed(2) + '/100'),
      { ticks1, walkedSeconds1, hunger: p.hunger, water: p.water, expected: expH, health: p.health, lastBroadcast: (c.sent.filter((m) => m.t === 'player:state' && m.state && m.state.id === id).slice(-1)[0] || {}).state, statusMessage: statusAfterWalk.message });

    // O3 - spawn a new obstacle while walking: revision -> live replan.
    // First retarget along the now-clear straight line after removing the old tree.
    sendObstacleSnapshot(r, c, [], 2);
    const cleared = r.getTerrainObstacleOverlay();
    const w2 = commands.handleChatCommand(r, c, '/walkto ' + id + ' 200 -160');
    // Walk ~1 s straight, then add a tree at (173,-160) right on the remaining straight route.
    tickRoom(r, 10, 100);
    const beforeAdd = { x: p.x, z: p.z, hunger: p.hunger, water: p.water, rev: r.navObstacles.revision };
    sendObstacleSnapshot(r, c, [{ x: 190, z: -160, r: 0.26 }], 3);
    let blockedTicks3 = 0, minClear3 = Infinity, sawReplanState = false;
    const ticksAfterAdd = tickRoom(r, 350, 100, (i) => {
      const st = r.botWalkState(id);
      if (st && st.replans >= 1) sawReplanState = true;
      const overlay = r.getTerrainObstacleOverlay(); if (overlay && !nav._pointObstacleFree(p.x, p.z, overlay)) blockedTicks3++;
      const d = Math.hypot(p.x - 190, p.z + 160); if (d < minClear3) minClear3 = d;
      return st && st.status === 'arrived' ? false : true;
    });
    const st3 = r.botWalkState(id);
    check('O3 dynamic spawn during a walk: clearing the old obstacle re-syncs to empty catalog (overlay null) and the bot starts a plain 2-waypoint walk 180 -> 200; after 1 s a new tree (190,-160,r0.26) is synced as revision'+r.navObstacles.revision+' while the bot is mid-route. Next Room.tick rebuilds the overlay and replans from the real current position; state replans1, event nav:terrain_replanned reason obstacle_catalog_changed, route detours (nodes>=3, cost>20.15), bot walks on to arrive exactly at200,-160 with zero ticks inside the inflated new tree and closest approach >=R',
      cleared === null && w2.ok === true && w2.obstacleAware === false && w2.nodes === 2 && beforeAdd.x > 181 && beforeAdd.x < 187 && beforeAdd.rev === 2 && r.navObstacles.revision === 3 && r.navObstacles.rawCount === 1 && sawReplanState === true && st3 && st3.status === 'arrived' && st3.replans === 1 && st3.nodes >= 3 && st3.cost > 20.15 && Math.hypot(p.x - 200, p.z + 160) < 1e-6 && blockedTicks3 === 0 && minClear3 >= 0.66 - 1e-6 && r.agents.events.some((e) => e.type === 'nav:terrain_replanned' && e.reason === 'obstacle_catalog_changed' && e.catalogRevision === 3),
      { cleared: cleared === null, w2: w2.ok && { obstacleAware: w2.obstacleAware, nodes: w2.nodes, cost: w2.cost }, beforeAdd, revision: r.navObstacles.revision, ticksAfterAdd, blockedTicks3, minClear3, st3: st3 && { status: st3.status, replans: st3.replans, nodes: st3.nodes, cost: st3.cost, obstacleAware: st3.obstacleAware, obstacleRevision: st3.obstacleRevision }, events: r.agents.events.filter((e) => e.type === 'nav:terrain_replanned').slice(-2) });

    // O4 - remove the blocking tree while mid-detour: replan back to direct.
    const w3 = commands.handleChatCommand(r, c, '/walkto ' + id + ' 180 -160');
    // Bot is at200,-160 and tree190,-160 lies on the straight way back; after
    // 1.5 s of the detour remove the tree and re-sync empty.
    tickRoom(r, 15, 100);
    const beforeClear = { x: p.x, z: p.z, replans: r.botWalkState(id).replans };
    sendObstacleSnapshot(r, c, [], 4);
    let ticksAfterClear = tickRoom(r, 350, 100, (i) => { const st = r.botWalkState(id); return st && st.status === 'arrived' ? false : true; });
    const st4 = r.botWalkState(id);
    check('O4 dynamic removal while mid-detour: bot at200,-160 retargets back to180,-160 with the tree at190,-160 present so the new walk is obstacle-aware (3 waypoints); after 1.5 s the tree is removed and an empty re-sync (revision4) arrives. Next tick replans with overlay null (obstacleAware false/circles0), this walk state gets replans1, it finishes at180,-160 on terrain in budget; getTerrainObstacleOverlay stays null; no old obstacle blocks routes anymore',
      w3.ok === true && w3.obstacleAware === true && w3.nodes === 3 && beforeClear.replans === 0 && r.navObstacles.revision === 4 && r.navObstacles.rawCount === 0 && r.getTerrainObstacleOverlay() === null && st4 && st4.status === 'arrived' && st4.replans === 1 && st4.obstacleAware === false && st4.obstacleCircles === 0 && Math.hypot(p.x - 180, p.z + 160) < 1e-6 && ticksAfterClear < 350,
      { w3: w3.ok && { nodes: w3.nodes, cost: w3.cost, obstacleAware: w3.obstacleAware }, beforeClear, rev: r.navObstacles.revision, ticksAfterClear, st4: st4 && { status: st4.status, replans: st4.replans, obstacleAware: st4.obstacleAware, obstacleCircles: st4.obstacleCircles, obstacleRevision: st4.obstacleRevision } });

    // O5 - a real-size tree spawns exactly on the walking bot: resolve the
    // penetration to the nearest free walkable point, then replan and arrive.
    const w5 = commands.handleChatCommand(r, c, '/walkto ' + id + ' 200 -160');
    tickRoom(r, 10, 100);
    const beforeEscape = { x: p.x, z: p.z };
    const onBot = { x: p.x, z: p.z, r: 1.5 };
    sendObstacleSnapshot(r, c, [onBot], 5);
    const ov5 = r.getTerrainObstacleOverlay(), R5 = onBot.r + ov5.clearance;
    let blockedAfter5 = 0, min5 = Infinity;
    const ticks5 = tickRoom(r, 350, 100, (i) => {
      const st = r.botWalkState(id);
      if (nav._pointObstacleFree(p.x, p.z, ov5)) { const d = Math.hypot(p.x - onBot.x, p.z - onBot.z); if (d < min5) min5 = d; } else blockedAfter5++;
      return st && st.status === 'arrived' ? false : true;
    });
    const st5 = r.botWalkState(id);
    check('O5 dynamic large tree (r1.5, like a real pine trunk) spawns directly on the moving bot: next tick the walker resolves penetration via nearestFreePoint to the nearest free walkable point (escape distance '+((st5 && st5.lastEscapeM) || 0).toFixed(2)+' m >0, bounded), records nav:terrain_escaped_obstacle, replans around the new footprint and reaches200,-160 in budget. No post-escape simulated tick is ever inside the inflated R='+R5.toFixed(2)+' footprint and closest approach >=R; state has escapes1/replans1, obstacleRevision5',
      w5.ok === true && w5.obstacleAware === false && beforeEscape.x > 181 && beforeEscape.x < 185 && r.navObstacles.revision === 5 && ov5 && Math.abs(R5 - 1.9) < 1e-6 && st5 && st5.status === 'arrived' && st5.replans === 1 && st5.escapes === 1 && st5.lastEscapeM > 0 && st5.lastEscapeM <= 12 && st5.obstacleRevision === 5 && blockedAfter5 === 0 && min5 >= R5 - 1e-6 && Math.hypot(p.x - 200, p.z + 160) < 1e-6 && r.agents.events.some((e) => e.type === 'nav:terrain_escaped_obstacle' && e.reason === 'obstacle_appeared_on_bot' && e.catalogRevision === 5 && e.distance > 0),
      { w5: w5.ok && { nodes: w5.nodes, cost: w5.cost }, beforeEscape, onBot, R5, ticks5, blockedAfter5, min5, st5: st5 && { status: st5.status, replans: st5.replans, escapes: st5.escapes, lastEscapeM: st5.lastEscapeM, cost: st5.cost, nodes: st5.nodes }, events: r.agents.events.filter((e) => e.type === 'nav:terrain_escaped_obstacle') });

    // O6 - if the goal itself becomes blocked mid-walk, fail cleanly and stop.
    const w6 = commands.handleChatCommand(r, c, '/walkto ' + id + ' 220 -160');
    tickRoom(r, 10, 100);
    const goalTree = { x: 220, z: -160, r: 1.5 };
    sendObstacleSnapshot(r, c, [onBot, goalTree], 6);
    const beforeStop = { x: p.x, z: p.z };
    tickRoom(r, 1, 100);
    const st6 = r.botWalkState(id), stopAt = { x: p.x, z: p.z };
    const stillMovingTick = tickRoom(r, 20, 100);
    const remains = { x: p.x, z: p.z, moving: p.moving, speed: p.speed, hunger: p.hunger };
    check('O6 new obstacle lands on the destination while walking: replan fails honestly as replan_goal_blocked, state failed, event nav:terrain_failed cause obstacle_catalog_changed; the bot stops immediately (moving false, speed0), broadcasts a stopped state, and remains at the same position/movingfalse/speed0 for the next20 ticks instead of continuing toward the blocked goal; health still100',
      w6.ok === true && w6.obstacleAware === true && r.navObstacles.revision === 6 && st6 && st6.status === 'failed' && st6.reason === 'replan_goal_blocked' && st6.endedAt > 0 && p.moving === false && p.speed === 0 && Math.abs(remains.x - stopAt.x) < 1e-9 && Math.abs(remains.z - stopAt.z) < 1e-9 && remains.moving === false && remains.speed === 0 && stillMovingTick === 20 && p.alive === true && p.health === 100 &&
      (() => { const ev = c.sent.filter((m) => m.t === 'player:state' && m.state && m.state.id === id); const last = ev[ev.length - 1]; return !!last && last.state.moving === false && last.state.speed === 0 && last.state.hunger < 100 && last.state.water < 100; })() &&
      r.agents.events.some((e) => e.type === 'nav:terrain_failed' && e.reason === 'replan_goal_blocked' && e.cause === 'obstacle_catalog_changed' && e.catalogRevision === 6),
      { w6: w6.ok && { nodes: w6.nodes, cost: w6.cost }, st6: st6 && { status: st6.status, reason: st6.reason, endedAt: st6.endedAt }, stopAt, remains, stillMovingTick, lastBroadcast: (c.sent.filter((m) => m.t === 'player:state' && m.state && m.state.id === id).slice(-1)[0] || {}).state, events: r.agents.events.filter((e) => e.type === 'nav:terrain_failed').slice(-2) });

    // V2 - idle depletion continues on real time; needs stay >0 here; state persists/restores.
    const hBeforeIdle = p.hunger, wBeforeIdle = p.water;
    tickRoom(r, 100, 100); // 10 s idle
    const expectedIdle = hBeforeIdle - 10 * rules.SURVIVAL_RATES.normalPerMinute / 60;
    check('V2 bots do not only drain while moving: after a further 10 s idle on Room.tick, hunger and water both fall another 10/60 = 0.16667 points (same normal game-time rate as a walking human), from the already-depleted walking values; both needs stay above zero so health remains 100',
      Math.abs(p.hunger - expectedIdle) < 1e-6 && Math.abs(p.water - expectedIdle) < 1e-6 && hBeforeIdle < 100 && p.hunger < hBeforeIdle && p.health === 100 && p.hunger === p.water,
      { hBeforeIdle, wBeforeIdle, expectedIdle, after: [p.hunger, p.water], health: p.health });
    const saved = r.exportState(), savedVitals = { hunger: p.hunger, water: p.water };
    const r2 = mk('nav_vitals_restore'); const restoredOk = r2.restoreState(JSON.parse(JSON.stringify(saved))); const rp = r2.agents.get(id) ? r2.agents.get(id).player : null;
    let afterRestore = null;
    if (rp) { tickRoom(r2, 10, 100); afterRestore = { hunger: rp.hunger, water: rp.water, health: rp.health }; }
    check('V3 bot hunger/water persist across room export/restore instead of resetting to100, and resume draining from the restored values on subsequent ticks; still alive health100',
      restoredOk === true && rp && Math.abs(rp.hunger - (savedVitals.hunger - 1 / 60)) < 1e-6 && Math.abs(rp.water - (savedVitals.water - 1 / 60)) < 1e-6 && afterRestore.health === 100 && rp.alive === true,
      { restoredOk, savedVitals, afterRestore, rp: rp && { hunger: rp.hunger, water: rp.water, alive: rp.alive } });
    // Clamp at zero, then the shared zero-need drain applies from the next tick.
    p.hunger = 0.01; p.water = 0.01; tickRoom(r, 10, 100); // 1 s -> normal drain 1/60=0.016667
    check('V4 zero-need rules mirror the owner client: from hunger0.01 and water0.01, tick 6 of 10 brings both to 0 exactly at its end (never negative); the remaining 4 full ticks at zero drain 1 hp/s total = 0.4 health (both empty is still 1/s, not 2), so health is 99.6 and the bot stays alive',
      p.hunger === 0 && p.water === 0 && Math.abs(p.health - 99.6) < 1e-9 && p.alive === true, { hunger: p.hunger, water: p.water, health: p.health, alive: p.alive });
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  for (const r of rooms) { try { clearInterval(r.timer); } catch (e) {} }
  const failed = checks.filter((x) => !x).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
