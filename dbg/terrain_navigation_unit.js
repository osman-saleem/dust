'use strict';
// Navigation slice 1 acceptance: global terrain-only walking.
//   N1  whole-island 8 m walkability graph (dry + slope, edge mask) is built
//   N2  unwalkable/water/out-of-bounds endpoints are rejected honestly
//   N3  direct nearby route: terrain A*, exact start/goal, sampled heights
//   N4  winding and cross-map routes detour real terrain and string-pull to a
//       small number of natural waypoints, every segment terrain-walkable
//   N5  deterministic random-pair sweep: valid paths or clean unreachable
//   C1  /spawnbot stores owner; /walkto with no botId and look-ray target
//       walks that bot; /navstatus follows; it really arrives on the terrain
//   C2  /walkto stop cancels; bad destinations/busy state fail cleanly
//   C3  /walkto explicit X Z makes a fresh spawned bot walk a real detour and
//       pass each smoothed waypoint, never stepping on unwalkable terrain
// Run: node dbg/terrain_navigation_unit.js
const fs = require('fs');
const path = require('path');
const { Room } = require('../server/room');
const terrain = require('../shared/terrain-height');
const config = require('../server/config');
const commands = require('../server/commands');
const { TerrainNavigator, getTerrainNavigator } = require('../server/agents/terrain-navigation');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 5000); } catch (e) { return String(e); } })())); }
const rooms = [];
let pn = 0;
function humanAt(room, name, px, pz, aimx, aimz) {
  const id = 'pnav' + String(++pn).padStart(4, '0');
  const c = { id, name, color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: name, guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  room.join(c); c.sent.length = 0;
  const p = c.player, y = terrain.sampleTerrain(px, pz), targetY = terrain.sampleTerrain(aimx, aimz);
  const dx = aimx - px, dz = aimz - pz, dy = targetY - (y + config.ARROW_EYE_HEIGHT);
  Object.assign(p, { x: px, y, z: pz, yaw: Math.atan2(-dx, -dz), headYaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)), ready: true, alive: true, health: 100 });
  return c;
}
function aimAt(c, tx, tz) {
  const p = c.player, ty = terrain.sampleTerrain(tx, tz), dx = tx - p.x, dz = tz - p.z, dy = ty - (p.y + config.ARROW_EYE_HEIGHT), h = Math.hypot(dx, dz);
  p.yaw = Math.atan2(-dx, -dz); p.headYaw = p.yaw; p.pitch = Math.atan2(dy, h);
}
const msgs = (c) => c.sent.filter((m) => m.t === 'chat' && m.system).map((m) => m.text);
const round1 = (n) => Math.round(n * 10) / 10;
function tickRoom(room, ticks, stepMs = 50, each = null) {
  const realNow = Date.now, base = realNow(); let fake = base; Date.now = () => fake; room.lastTick = fake;
  try { for (let i = 0; i < ticks; i++) { fake += stepMs; room.tick(); if (each && each(i) === false) return i + 1; } return ticks; } finally { Date.now = realNow; }
}

(async () => {
  try {
    // N1 - deterministic full-island graph bake.
    const t0 = Date.now(), nav = new TerrainNavigator(), buildWall = Date.now() - t0;
    let walkable = 0, maskEdges = 0; for (let i = 0; i < nav.count; i++) { walkable += nav.walkable[i]; if (nav.edges[i]) maskEdges++; }
    check('N1 whole-island terrain graph bakes deterministically: 8400 m square at 8 m spacing = 1051x1051 = 1104601 samples; 372258 dry nodes pass local maxSlope1.0; 372k+ nodes have traversable edge bits; shared getTerrainNavigator() returns the same cached instance; bake fast enough for lazy first command use',
      nav.worldSize === 8400 && nav.step === 8 && nav.cols === 1051 && nav.count === 1104601 && walkable === 372258 && maskEdges > 370000 && nav.heights.length === nav.count && nav.walkable.length === nav.count && nav.edges.length === nav.count && getTerrainNavigator() === getTerrainNavigator() && buildWall < 5000,
      { worldSize: nav.worldSize, step: nav.step, cols: nav.cols, count: nav.count, walkable, maskEdges, buildMs: nav.buildMs, wallMs: buildWall });
    check('N1b actual grid constants: start (160,-160) and detour endpoints are walkable grid-backed dry ground; sea points are below waterLevel and flagged unwalkable',
      nav._pointWalkable(160, -160) && nav._pointWalkable(-2432, -304) && nav._pointWalkable(-2232, -240) && terrain.sampleTerrain(160, -4000) <= nav.waterLevel && !nav._pointWalkable(160, -4000),
      { a: nav._pointWalkable(160, -160), seaH: terrain.sampleTerrain(160, -4000) });

    // N2 - invalid endpoints.
    const sea = nav.findPath({ x: 160, z: -160 }, { x: 160, z: -4000 });
    const outside = nav.findPath({ x: 160, z: -160 }, { x: 99999, z: 0 });
    const badStart = nav.findPath({ x: 160, z: -4000 }, { x: 160, z: -160 });
    check('N2 unwalkable destinations are refused with clear reasons and no fabricated straight line: sea endpoint goal_not_walkable, out-of-world endpoint out_of_bounds, sea start start_not_walkable',
      sea.ok === false && sea.reason === 'goal_not_walkable' && outside.ok === false && outside.reason === 'out_of_bounds' && badStart.ok === false && badStart.reason === 'start_not_walkable', { sea, outside, badStart });

    // N3 - nearby direct route.
    const start = { x: 160, z: -160 }, nearGoal = { x: 180, z: -160 };
    const direct = nav.findPath(start, nearGoal);
    const directTerrainValid = direct.ok && direct.waypoints.every((q) => Math.abs(q.y - terrain.sampleTerrain(q.x, q.z)) < 1e-4 && nav._pointWalkable(q.x, q.z));
    check('N3 nearby command-scale route (160,-160)->(180,-160): found in the 8 m graph, A* explores a handful of nodes, terrain heights attached, smoothed to exact start+goal (2 waypoints, ~20.15 m); every point and the whole segment are walkable sampled terrain',
      direct.ok === true && direct.nodes === 2 && direct.rawNodes > 2 && direct.expanded > 0 && direct.expanded < 100 && Math.abs(direct.cost - 20.1466) < 0.02 && Math.abs(direct.waypoints[0].x - 160) < 1e-9 && Math.abs(direct.waypoints[1].x - 180) < 1e-9 && direct.waypoints[1].z === -160 && directTerrainValid && nav.segmentWalkable(start, nearGoal) && direct.planMs < 1000,
      { direct, directTerrainValid });

    // N4 - winding short route and long cross-map route.
    const dStart = { x: -2432, z: -304 }, dGoal = { x: -2232, z: -240 };
    const detour = nav.findPath(dStart, dGoal);
    let detourSegs = true; if (detour.ok) for (let i = 1; i < detour.waypoints.length; i++) if (!nav.segmentWalkable(detour.waypoints[i - 1], detour.waypoints[i])) detourSegs = false;
    check('N4 short winding route (-2432,-304)->(-2232,-240): straight line is NOT terrain-walkable (water/steep barrier); A* finds a ~280 m route, string-pulls 26 raw grid nodes to 3 natural waypoints via the real corner (~-2280,-208); every smoothed waypoint is walkable and every consecutive segment passes continuous terrain sampling; no grid staircase in the output',
      detour.ok === true && !nav.segmentWalkable(dStart, dGoal) && detour.nodes === 3 && detour.rawNodes >= 20 && detour.cost > 250 && detour.cost < 320 && detour.waypoints.length === 3 && Math.abs(detour.waypoints[1].x - (-2280)) < 1 && Math.abs(detour.waypoints[1].z - (-208)) < 1 && detourSegs && detour.waypoints.every((q) => nav._pointWalkable(q.x, q.z)) && detour.expanded < 1000 && detour.planMs < 1000,
      { detour, detourSegs, straightWalkable: nav.segmentWalkable(dStart, dGoal) });
    const lStart = { x: -432, z: -1168 }, lGoal = { x: -2064, z: -2024 };
    const long = nav.findPath(lStart, lGoal);
    let longSegs = true; if (long.ok) for (let i = 1; i < long.waypoints.length; i++) if (!nav.segmentWalkable(long.waypoints[i - 1], long.waypoints[i])) longSegs = false;
    check('N4b cross-map query (-432,-1168)->(-2064,-2024), ~1.86 km apart: found on the whole-island graph in <1 s by expanding only a small A* corridor, ~2.24 km smoothed route with 5 natural waypoints (269 raw grid nodes); all segments sampled-walkable; route respects the real terrain rather than drawing a straight line over blocked ground',
      long.ok === true && long.nodes === 5 && long.rawNodes >= 200 && long.cost > 2100 && long.cost < 2400 && long.expanded < 5000 && long.planMs < 1000 && longSegs && long.waypoints.every((q) => nav._pointWalkable(q.x, q.z)) && !nav.segmentWalkable(lStart, lGoal),
      { long, longSegs });

    // N5 - deterministic random-pair sweep; every success obeys walkability.
    let seed = 42 >>> 0; const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const sample = []; for (let i = 0; i < nav.count; i += 997) if (nav.walkable[i]) sample.push(i);
    let good = 0, unreachable = 0, badReason = 0, badSeg = 0, maxMs = 0; let sampleOk = true;
    for (let k = 0; k < 60; k++) {
      const a = nav.nodePoint(sample[Math.floor(rnd() * sample.length)]), b = nav.nodePoint(sample[Math.floor(rnd() * sample.length)]);
      const p = nav.findPath(a, b); maxMs = Math.max(maxMs, p.planMs || 0);
      if (p.ok) { good++; for (let i = 1; i < p.waypoints.length; i++) if (!nav.segmentWalkable(p.waypoints[i - 1], p.waypoints[i])) badSeg++; if (p.waypoints[0].x !== a.x || p.waypoints[p.waypoints.length - 1].x !== b.x) sampleOk = false; }
      else if (p.reason === 'unreachable') unreachable++; else badReason++;
    }
    check('N5 deterministic 60-pair random walkable-node sweep: no exceptions, both outcomes only valid routes (every smoothed segment terrain-walkable, exact endpoints) or clean unreachable for separated terrain islands; max single query <1 s',
      good > 45 && good + unreachable === 60 && badReason === 0 && badSeg === 0 && sampleOk && maxMs < 1000, { good, unreachable, badReason, badSeg, sampleOk, maxMs });

    // C1 - in-game /spawnbot then /walkto via latest owned bot + aimed ground.
    {
      const r = new Room('terrain_nav_cmd'); clearInterval(r.timer); rooms.push(r);
      const TX = 160, TZ = -160, TY = terrain.sampleTerrain(TX, TZ);
      const c = humanAt(r, 'Pathfinder', TX, TZ + 6.5, TX, TZ);
      const help = commands.handleChatCommand(r, c, '/help');
      const clientSrc = fs.readFileSync(path.join(__dirname, '..', 'client', 'stages', '17-loop-multiplayer.js'), 'utf8');
      const targetLine = clientSrc.split('\n').find((l) => l.includes('i.test(raw.trim())') && l.includes('spawnbot'));
      const targetTypes = targetLine ? targetLine.slice(targetLine.indexOf('(?:') + 3, targetLine.indexOf(')(?:')).split('|') : [];
      const spawn = commands.handleChatCommand(r, c, '/spawnbot Walker', { target: [TX, TY, TZ] });
      const rec = spawn.ok && r.agents.get(spawn.bot.id);
      const ownerMarked = !!(rec && rec._extra && rec._extra.spawnedBy === c.id);
      aimAt(c, 180, -160);
      const gy = terrain.sampleTerrain(180, -160);
      const walk = commands.handleChatCommand(r, c, '/walkto', { target: [180, gy, -160] });
      const p = rec && rec.player;
      check('C1 /spawnbot marks its bot as owned by that player; /help lists walkto/navstatus; client sendChat includes walkto in the strict look-ray target regex. /walkto with NO botId and NO coords picks the latest bot this player spawned and uses the aimed ground target (180,-160): accepted, 2 terrain waypoints ~20.15 m, state following; private reply states bot/destination/metrics and that this terrain-only slice does not model walls/doors/trees',
        spawn.ok && ownerMarked && help.ok && help.message.includes('/walkto [botId]') && help.message.includes('/navstatus [botId]') && targetTypes.includes('walkto') &&
        walk.ok === true && walk.botId === spawn.bot.id && walk.goal.x === 180 && walk.goal.z === -160 && walk.waypoints.length === 2 && Math.abs(walk.cost - 20.1466) < 0.02 && r.botWalkState(walk.botId).status === 'following' &&
        msgs(c).some((s) => /Walking Walker/.test(s) && /terrain route 20\.1 m/.test(s) && /Terrain-only slice: walls, doors and trees are not modelled yet/.test(s) && s.includes('/navstatus ' + spawn.bot.id)),
        { spawnOk: spawn.ok, ownerMarked, helpHas: /\/walkto \[botId\]/.test(help.message || ''), targetTypes, walk, msgs: msgs(c).slice(-3) });
      const mid = commands.handleChatCommand(r, c, '/navstatus');
      // Real room ticks; character-speed 3.2 m/s over ~20.15 m -> about 6.3 s simulated.
      let yErr = 0, walkStateSeen = false; const ticks = tickRoom(r, 500, 50, (i) => {
        const e = Math.abs(p.y - terrain.sampleTerrain(p.x, p.z)); if (e > yErr) yErr = e;
        const st = r.botWalkState(walk.botId); if (st && st.status === 'following') walkStateSeen = true;
        return st && st.status === 'arrived' ? false : true;
      });
      const arrived = r.botWalkState(walk.botId), arrivedStatus = commands.handleChatCommand(r, c, '/navstatus ' + spawn.bot.id);
      check('C2 the bot really walks there on normal Room.tick: /navstatus (latest owned bot) reports walking with goal/distance/waypoint before arrival; state is following mid-route, final status arrived, real position equals aimed destination (180,-160) within 1e-6, y is exact terrain height every sampled tick (max error <1e-3), moving false/speed0 on arrival, under 500 x 50 ms ticks; event log has terrain started/arrived and arrive reply shows in status',
        mid.ok === true && mid.status === 'following' && /is walking: goal 180\.0, -160\.0/.test(mid.message) && /waypoint 2\/2/.test(mid.message) && walkStateSeen && arrived && arrived.status === 'arrived' && ticks < 500 && Math.hypot(p.x - 180, p.z - (-160)) < 1e-6 && Math.abs(p.y - terrain.sampleTerrain(p.x, p.z)) < 1e-4 && yErr < 1e-3 && p.moving === false && p.speed === 0 && r.agents.events.some((e) => e.type === 'nav:terrain_started' && e.botId === spawn.bot.id) && r.agents.events.some((e) => e.type === 'nav:terrain_arrived' && e.botId === spawn.bot.id) && arrivedStatus.ok && /arrived at 180\.0, -160\.0/.test(arrivedStatus.message),
        { mid: mid.message, arrived: arrived && { status: arrived.status, goal: arrived.goal, nodes: arrived.nodes, cost: arrived.cost }, ticks, pos: [p.x, p.y, p.z], yErr, state: arrivedStatus.state, msgs: msgs(c).slice(-2) });
      // stop cancels a real in-progress walk and movement really stops.
      const again = commands.handleChatCommand(r, c, '/walkto ' + spawn.bot.id + ' 200 -170');
      tickRoom(r, 25, 50);
      const beforeStop = { x: p.x, z: p.z }, stop = commands.handleChatCommand(r, c, '/walkto ' + spawn.bot.id + ' stop');
      tickRoom(r, 20, 50);
      const cancelled = r.botWalkState(spawn.bot.id);
      const waterCmd = commands.handleChatCommand(r, c, '/walkto ' + spawn.bot.id + ' 160 -4000');
      const unknownCmd = commands.handleChatCommand(r, c, '/walkto bot-999 180 -160');
      check('C3 /walkto stop cancels the in-progress walk: state cancelled reason command, bot is stationary and stays at the exact stop position for 20 more ticks; explicit sea destination is refused as not walkable dry land; unknown botId is refused; none of these corrupt the bot or throw',
        again.ok && stop.ok && stop.cancelled === true && cancelled && cancelled.status === 'cancelled' && cancelled.reason === 'command' && Math.abs(p.x - beforeStop.x) < 1e-9 && Math.abs(p.z - beforeStop.z) < 1e-9 && p.moving === false && p.speed === 0 && waterCmd.ok === false && /not walkable dry land/.test(waterCmd.reason) && unknownCmd.ok === false && /Unknown bot/.test(unknownCmd.reason),
        { again: again.ok, stop, state: cancelled && { status: cancelled.status, reason: cancelled.reason }, beforeStop, after: [p.x, p.z], waterCmd: waterCmd.reason, unknown: unknownCmd.reason });
    }

    // C3b - explicit coordinates + real winding route on a fresh /spawnbot.
    {
      const r = new Room('terrain_nav_detour'); clearInterval(r.timer); rooms.push(r);
      const sx = -2432, sz = -304, gx = -2232, gz = -240, sy = terrain.sampleTerrain(sx, sz);
      const c = humanAt(r, 'Detour Tester', sx, sz + 6, sx, sz);
      const spawn = commands.handleChatCommand(r, c, '/spawnbot Detourist', { target: [sx, sy, sz] });
      const rec = spawn.ok && r.agents.get(spawn.bot.id), p = rec.player;
      // Task-4 sprint baseline: this long terrain detour asserts the original
      // walking-speed bounds (max 0.32 m per 100 ms tick, arrival in <1400
      // ticks). Pin this fixture's bot to exactly 20% hunger (at the threshold
      // => walks at 3.2 m/s). Sprinting is covered by dbg/bot_sprint_unit.js.
      p.hunger = 20;
      const walk = commands.handleChatCommand(r, c, '/walkto ' + spawn.bot.id + ' ' + gx + ' ' + gz);
      const wps = walk.ok ? walk.waypoints.map((q) => ({ x: q.x, z: q.z })) : [];
      let interiorClosest = Infinity, offTerrain = 0, maxStep = 0, prevX = p.x, prevZ = p.z, crossedInterior = false;
      const ticks = walk.ok ? tickRoom(r, 1400, 100, (i) => {
        if (!nav._pointWalkable(p.x, p.z)) offTerrain++;
        const step = Math.hypot(p.x - prevX, p.z - prevZ); if (step > maxStep) maxStep = step; prevX = p.x; prevZ = p.z;
        if (wps.length > 2) { const md = Math.hypot(p.x - wps[1].x, p.z - wps[1].z); if (md < interiorClosest) interiorClosest = md; if (md < 0.35) crossedInterior = true; }
        const st = r.botWalkState(spawn.bot.id); return st && st.status === 'arrived' ? false : true;
      }) : 0;
      const st = r.botWalkState(spawn.bot.id);
      check('C4 /walkto <botId> <x> <z> on a fresh /spawnbot bot makes it walk a real winding terrain detour: from (-2432,-304) to (-2232,-240), straight is blocked, command returns the 3-waypoint smoothed route (~280 m, 26 raw nodes), the bot passes within 0.35 m of the real corner waypoint, every sampled position stays terrain-walkable (zero off-terrain ticks), max per-100ms displacement <0.33 m (no teleport), arrives exactly at the far destination in <1400 ticks',
        spawn.ok && walk.ok && walk.botId === spawn.bot.id && walk.nodes === 3 && wps.length === 3 && walk.rawNodes >= 20 && walk.cost > 250 && walk.cost < 320 && !nav.segmentWalkable({ x: sx, z: sz }, { x: gx, z: gz }) && st && st.status === 'arrived' && ticks < 1400 && Math.hypot(p.x - gx, p.z - gz) < 1e-6 && Math.abs(p.y - terrain.sampleTerrain(gx, gz)) < 1e-2 && crossedInterior && interiorClosest < 0.35 && offTerrain === 0 && maxStep <= 0.321 && msgs(c).some((s) => /Walking Detourist/.test(s) && /3 waypoints/.test(s) && /Terrain-only slice/.test(s)),
        { spawn: spawn.ok, walk: walk.ok && { botId: walk.botId, goal: walk.goal, nodes: walk.nodes, rawNodes: walk.rawNodes, cost: walk.cost, waypoints: wps }, ticks, state: st && { status: st.status, goal: st.goal }, pos: [p.x, p.y, p.z], crossedInterior, interiorClosest, offTerrain, maxStep, msgs: msgs(c).slice(-2) });
    }
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  for (const r of rooms) { try { clearInterval(r.timer); } catch (e) {} }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
