'use strict';
// Navigation slice 2 — layered NavWorld built from real world.builds /
// world.deployables records. Bots enter and move around /basegen bases.
//
//   I1  authoritative geometry: NavWorld is derived from the real placed
//       records only (clearing baseBlueprints metadata changes nothing), cached
//       until the structure signature changes; hut surfaces/walls/door exist
//   I2  layered hut route: walls block, the open doorway is the only entry,
//       floor waypoints follow the real foundation top height, every interior
//       node respects furniture clearance; a closed door blocks when the
//       planner may not operate doors (autoDoors:false) and is a gate otherwise
//   I3  the real command flow /basegen hut -> /spawnbot -> /walkto (aimed at
//       the interior floor) makes the bot walk to the doorway, open the real
//       door through the authoritative timed action, cross at floor height and
//       close the door behind; nothing teleports
//   I4  explicit x,z defaults to storey 0; snapped furniture-blocked goals;
//       optional storey argument validation
//   I5  two-storey townhouse (U stairs, seed townhouse7): storey 1 goal at the
//       same xz as storey 0 -> climbs the real 18-tread staircase, passes both
//       airlock doors; every elevated waypoint rests on a real slab/tread;
//       same x,z without a storey goes to the ground floor instead
//   I5b same with L stairs (seed townhouse3)
//   I6  lock handling: locked+unauthorized refused cleanly (door untouched),
//       locked+authorized (bot id in lock.authorized) opens via the action,
//       mounted-but-unlocked code lock -> door_needs_code
//   I7  door destroyed during the open action: stop that step, rebuild and
//       replan from reality -> arrives through the now doorless doorway
//   I8  live structure revision: door removed mid-walk -> replan
//       (structure_changed); a new blocking wall built across the route
//       mid-walk -> replan around it and still arrive
//   I9  scenery collision catalog composes with the layered graph: an imported
//       overlay circle blocking the hut corridor makes the interior
//       unreachable; an upper-floor tree circle in the townhouse forces a
//       detour that keeps the inflated clearance
//   I10 room export/restore keeps the derived NavWorld working (rebuilt
//       lazily) and the restored plan reaches the same floor
//   I11 rotated 3-storey tower (seed tower1): same-level seam bridges connect
//       the stair top to its upper-floor exit tile; storey 1 + storey 2 are
//       reachable and the walk arrives at base+6 without a vertical jump
//   I12 far-away aimed /walkto: a bot spawned at (160,-160) (~385 m away)
//       walks the whole way into the hut — the old 120 m /spawnbot look-ray
//       limit no longer rejects /walkto, and connectors cannot cut walls
//   I13 multi-cluster contexts: adjacency targets are offset per graph;
//       storeys of a second separate building are reachable and walkable
//   I14 collision primitives: resolveBody pushout, segmentBlocked lookahead
//   I15 forced illegal route: lookahead replan, else hard collision/slide
//       and a collision_blocked stop (never a ghosted crossing)
//   I16 /navmesh: nearby-only point snapshot, radius and toggle validation
//   I17 bot gravity: the floor under a standing bot is removed through the
//       real build:remove path; the bot loses support, falls with the
//       player's GRAVITY=25 (semi-implicit drops 0.25 m then 0.50 m per
//       100 ms), lands on the next real floor and stays there (not floating)
//   I18 gravity while a walk is active: the falling bot is paused, lands,
//       the structure_changed replan runs from the new floor, and the walk
//       still arrives at its (lower) original goal
// Run: node dbg/nav_interior_unit.js
const { Room } = require('../server/room');
const terrain = require('../shared/terrain-height');
const config = require('../server/config');
const commands = require('../server/commands');
const navWorld = require('../server/agents/nav-world');
const { pointInPoly, blockerDist, buildPieceGeometry, _constants: NWC } = navWorld;

const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 6000); } catch (e) { return String(detail); } })())); }
const rooms = [];
function mk(name) {
  const r = new Room(name); clearInterval(r.timer); rooms.push(r);
  // Task-4 sprint baseline: bots sprint at hunger >20%. These layered-hut /
  // staircase cases assert the original walking-speed bounds (max 0.32-0.33 m
  // per 100 ms tick, max stair dy 0.55, walking tick counts), so pin this
  // probe's test bots to exactly 20% hunger (at the threshold => walk at base
  // pace). Sprinting bots through doors/stairs are covered by the dedicated
  // dbg/bot_sprint_unit.js probe and the unpinned work-crew/strategy probes.
  const spawnBot = r.spawnBot.bind(r);
  r.spawnBot = (options = {}) => {
    const bot = spawnBot(options);
    if (bot) { const rec = r.agents.get(bot.id); if (rec) rec.player.hunger = 20; }
    return bot;
  };
  return r;
}
let hn = 0;
function human(room, name, px, pz, aimx, aimz) {
  const id = 'pint' + String(++hn).padStart(4, '0');
  const c = { id, name, color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: name, guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  room.join(c); c.sent.length = 0;
  const p = c.player, y = terrain.sampleTerrain(px, pz), ty = terrain.sampleTerrain(aimx, aimz), dx = aimx - px, dz = aimz - pz, dy = ty - (y + config.ARROW_EYE_HEIGHT);
  Object.assign(p, { x: px, y, z: pz, yaw: Math.atan2(-dx, -dz), headYaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)), ready: true, alive: true, health: 100 });
  return c;
}
function aim(c, tx, tz, ty) {
  const p = c.player, dx = tx - p.x, dz = tz - p.z, dy = ty - (p.y + config.ARROW_EYE_HEIGHT);
  p.yaw = p.headYaw = Math.atan2(-dx, -dz); p.pitch = Math.atan2(dy, Math.hypot(dx, dz));
  return { x: tx, y: ty, z: tz };
}
const msgs = (c) => c.sent.filter((m) => m.t === 'chat' && m.system).map((m) => m.text);
function tickRoom(room, ticks, stepMs = 100, each = null) {
  const realNow = Date.now, base = realNow(); let fake = base; Date.now = () => fake; room.lastTick = fake;
  try { for (let i = 0; i < ticks; i++) { fake += stepMs; room.tick(); if (each && each(i) === false) return i + 1; } return ticks; } finally { Date.now = realNow; }
}
function setupBase(tag, style, seed, tx = -221, tz = -134) {
  const room = mk('nav_interior_' + tag);
  const c = human(room, 'Base Builder', tx, tz + 6, tx, tz);
  const gen = commands.handleChatCommand(room, c, '/basegen ' + style + ' ' + seed, { target: [tx, terrain.sampleTerrain(tx, tz), tz] });
  const install = room.baseBlueprints[0] || null, origin = install ? install.origin : null;
  return { room, c, gen, install, origin };
}
function boxPts(x, z, yaw, hx, hz) { const cs = Math.cos(yaw), sn = Math.sin(yaw); return [[hx, hz], [hx, -hz], [-hx, -hz], [-hx, hz]].map(([lx, lz]) => [x + lx * cs + lz * sn, z - lx * sn + lz * cs]); }
// Walkable geometry actually present at (x,z,y): foundation/floor top, stair
// tread or landing — same rectangles the client registers as floor regions.
function coveredAtY(room, x, z, y) {
  for (const b of room.world.builds.values()) {
    const d = b.d; if (!d) continue; const t = b.type || d.type;
    if ((t === 'foundation_sq' || t === 'foundation_tri' || t === 'floor_sq' || t === 'floor_tri') && Math.abs(d.top - y) < 0.03 && pointInPoly(x, z, d.poly || [])) return true;
    if (t === 'stairs' || t === 'l_stairs' || t === 'u_stairs') {
      for (const tr of d.treads || []) {
        // the nav stair ramp is a continuous interpolation between real tread
        // tops: a point inside a tread rect may sit within one riser of its top
        if (Math.abs(tr.top - y) > 0.2) continue;
        const cs = Math.cos(tr.yaw), sn = Math.sin(tr.yaw), dx = x - tr.x, dz = z - tr.z;
        const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
        if (Math.abs(lx) <= 0.6 + 1e-6 && Math.abs(lz) <= (d.tread || 0.1667) / 2 + 0.06) return true;
      }
      const L = d.land;
      if (L && Math.abs(L.top - y) < 0.02) {
        const cs = Math.cos(L.yaw), sn = Math.sin(L.yaw), dx = x - L.x, dz = z - L.z;
        const lx = dx * cs - dz * sn - (L.ox || 0), lz = dx * sn + dz * cs - (L.oz || 0);
        if (Math.abs(lx) <= L.hx + 1e-6 && Math.abs(lz) <= L.hz + 1e-6) return true;
      }
    }
  }
  return false;
}
// Sample a polyline every 5 cm and call fn(x,z,y,t). Returns the sample list.
function samplePath(wps, fn) {
  const out = [];
  for (let k = 1; k < wps.length; k++) {
    const a = wps[k - 1], b = wps[k], d = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.ceil(d / 0.05));
    for (let i = 0; i <= n; i++) { const t = i / n, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t; const r = fn(x, y, z, t); if (r !== undefined) out.push(r); }
  }
  return out;
}

(async () => {
  try {
    // ------------------------------------------------------------------ I1
    {
      const { room, c, gen, install, origin } = setupBase('hut_world', 'hut', 'int-hut-1');
      const base = origin.baseY;
      room.baseBlueprints.length = 0; // metadata only — NavWorld must not need it
      const w = room.getNavWorld();
      const doorRec = [...room.world.deployables.values()].find((d) => d.type === 'door');
      const same = room.getNavWorld() === w;
      const sigBefore = room._navWorldSig;
      const ctx = w._getContext('bot-1', true);
      const g = ctx.graphs[0].graph;
      const groundNodes = g.nodes.filter((nd) => !nd.terrain && Math.abs(nd.y - base) < 0.01).length;
      const roofNodes = g.nodes.filter((nd) => !nd.terrain && Math.abs(nd.y - (base + 3)) < 0.01).length;
      check('I1 NavWorld is built only from the real placed world.builds/world.deployables records: /basegen hut installs 6 builds + 3 deployables, the world is cached until its signature changes, and the hut yields 1 local cluster (48x47 cells, 2215 layered nodes with closed-door body clearance and the widened hut aisle) with a foundation-level floor, roof/wall-cap nodes, one real door and no dependency on baseBlueprints metadata',
        gen.ok && install && room.world.builds.size === 6 && room.world.deployables.size === 3 && w.hasLocal === true && w.stats.pieces === 9 && w.clusters.length === 1 && !w.clusters[0].skipped &&
        w.clusters[0].cols === 48 && w.clusters[0].rows === 47 && g.nodes.length === 2215 && groundNodes > 50 && roofNodes > 50 && w.doors.length === 1 && w.doors[0].uid === doorRec.uid &&
        Math.abs(w.doors[0].x + 221) < 1e-9 && Math.abs(w.doors[0].z + 134) < 1e-9 && Math.abs(w.doors[0].base - base) < 1e-9 && w.doors[0].lock === null && same === true && room._navWorldSig === sigBefore,
        { gen: gen.ok, builds: room.world.builds.size, deploys: room.world.deployables.size, stats: w.stats, cols: w.clusters[0].cols, rows: w.clusters[0].rows, nodes: g.nodes.length, groundNodes, roofNodes, doors: w.doors, same });
    }

    // ------------------------------------------------------------------ I2
    {
      const { room, origin } = setupBase('hut_geom', 'hut', 'int-hut-1');
      const base = origin.baseY, CLEAR = NWC.CLEAR;
      const start = { x: -221, y: terrain.sampleTerrain(-221, -129), z: -129 }, goalIn = { x: -221, z: -135.5 };
      const w = room.getNavWorld();
      const doorRevBefore = w.doorRevision || 0, worldRevBefore = w.revision;
      const closedPlan = w.findPath(start, goalIn, { botId: 'bot-1' });
      const noAuto = w.findPath(start, goalIn, { botId: 'bot-1', autoDoors: false });
      // authoritative door state: open it (what a player's E interaction would send)
      [...room.world.deployables.values()].find((d) => d.type === 'door').data.open = true;
      const w2 = room.getNavWorld();
      const open = w2.findPath(start, goalIn, { botId: 'bot-1' });
      // real solids of the current (open-door) world for sampling
      const solids = [];
      for (const b of room.world.builds.values()) { const gg = buildPieceGeometry(b); if (gg) solids.push(...gg.solids); }
      for (const d of room.world.deployables.values()) {
        if (d.type === 'chest' || d.type === 'small_chest') { const sp = d.type === 'chest' ? { w: 1.5, d: 0.84, h: 0.84 } : { w: 1.0, d: 0.58, h: 0.56 }; solids.push({ shape: 'poly', pts: boxPts(d.data.x, d.data.z, d.data.yaw, sp.w / 2, sp.d / 2), bbox: null, y0: d.data.base, y1: d.data.base + sp.h, alwaysBlock: true, tag: 'furniture' }); }
        else if (d.type === 'furnace') solids.push({ shape: 'circle', x: d.data.x, z: d.data.z, r: 0.46, y0: d.data.base, y1: d.data.base + 1.405, alwaysBlock: true, tag: 'furnace' });
      }
      for (const s of solids) if (s.shape === 'poly' && !s.bbox) { let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity; for (const [x, z] of s.pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); } s.bbox = { minX, maxX, minZ, maxZ }; }
      let insideSolid = 0, doorwayCross = 0, doorwayMaxLat = 0, interiorSamples = 0;
      if (open.ok) samplePath(open.waypoints, (x, y, z) => {
        // wall / furniture bodies only: the foundation lip is the step-up ramp
        for (const s of solids) if ((s.tag === 'wall' || s.tag === 'furniture' || s.tag === 'furnace') && blockerDist(s, x, z) < 0.01 && y > s.y0 + 0.02 && y < s.y1 - 0.02) insideSolid++;
        if (Math.abs(z + 134) < 0.125 && y > base - 0.2) { doorwayCross++; doorwayMaxLat = Math.max(doorwayMaxLat, Math.abs(x + 221)); }
        if (Math.abs(x + 221) < 1.5 && z < -134 && z > -137 && y > base - 0.05) interiorSamples++;
      });
      // every floor-level local node keeps the clearance from furniture and walls
      const ctx = w2._getContext('bot-1', true), g = ctx.graphs[0].graph;
      let minFurn = Infinity, minWall = Infinity;
      for (const nd of g.nodes) {
        if (nd.terrain || Math.abs(nd.y - base) > 0.01) continue;
        for (const s of solids) {
          if (s.tag === 'wall' && !(s.y0 < nd.y + 1.7 && s.y1 > nd.y + 0.05)) continue; // header/upper wall not in this body band
          const d = blockerDist(s, nd.x, nd.z);
          if (s.tag === 'furniture' || s.tag === 'furnace') { if (d < minFurn) minFurn = d; } else if (s.tag === 'wall' && d < minWall) minWall = d;
        }
      }
      const floorWps = open.ok ? open.waypoints.filter((q) => !q.terrain) : [];
      const floorYErr = floorWps.reduce((m, q) => Math.max(m, Math.abs(q.y - base)), 0);
      const lastWp = open.ok ? open.waypoints[open.waypoints.length - 1] : null;
      check('I2 the authoritative layered route enters the hut only through the real 1.5 m doorway at the foundation top height: closed door = gate with autoDoors (1 gate) but blocked with autoDoors:false; with the door really open the route is 7 waypoints/11.9 m, every floor waypoint sits exactly at foundation top ' + base.toFixed(2) + ', route samples never enter wall furniture solids, doorway crossing max lateral ' + doorwayMaxLat.toFixed(2) + ' m, and all floor nodes keep >= ' + CLEAR.toFixed(2) + ' m clearance from furniture/walls',
        closedPlan.ok === true && closedPlan.gates.length === 1 && closedPlan.structureAware === true && closedPlan.goal.level === 0 && Math.abs(closedPlan.goal.y - base) < 1e-9 &&
        noAuto.ok === false && open.ok === true && open.gates.length === 0 && open.structureAware === true && Math.abs(open.goal.y - base) < 1e-9 && open.goal.level === 0 && open.goal.terrain === false && !(open.goal.snapped > 0.3) &&
        insideSolid === 0 && doorwayCross > 0 && doorwayMaxLat <= 0.75 + 1e-6 && interiorSamples > 2 && floorWps.length >= 2 && floorYErr < 1e-6 && lastWp && lastWp.y === base && lastWp.z < -134.4 &&
        minFurn >= CLEAR - 1e-6 && minWall >= CLEAR - 1e-6 && open.localWaypoints >= 2 && w2 === w && w2.revision === worldRevBefore && w2.doorRevision === doorRevBefore + 1 && w2.stats.solids === 10,
        { closed: { ok: closedPlan.ok, gates: closedPlan.gates && closedPlan.gates.length, goal: closedPlan.goal }, noAuto: noAuto.reason, open: open.ok && { nodes: open.nodes, cost: open.cost, goal: open.goal, localWaypoints: open.localWaypoints, wps: open.waypoints }, insideSolid, doorwayCross, doorwayMaxLat, interiorSamples, minFurn, minWall, floorYErr });
    }

    // ------------------------------------------------------------------ I2b
    // A closed operable door is passable only through an explicit crossing
    // gate. Ordinary interior routes must not reuse nodes that graze the
    // closed panel: the old autoDoors graph did, so an approach path that ran
    // parallel to the door could open no gate, hit the real panel, and trap a
    // hut builder in a collision/replan loop before it could place the furnace.
    {
      const room = mk('nav_interior_hut_grazing');
      const tx = 216.5524, tz = 125.5065;
      const c = human(room, 'Hut Grazing Tester', tx, tz + 6, tx, tz);
      const gen = commands.handleChatCommand(room, c, '/basegen hut builddemo-1798057766035', { target: [tx, terrain.sampleTerrain(tx, tz), tz] });
      const install = room.baseBlueprints[0], origin = install && install.origin;
      // Before the furnace exists (the real furnace-placement order), only the
      // small chest + closed door remain. This reproduces the exact rotated
      // hut orientation/lattice that made the old furnace approach graze.
      const furnace = [...room.world.deployables.values()].find((d) => d.type === 'furnace');
      if (furnace) room.world.deployables.delete(furnace.uid);
      const w = gen.ok && origin ? room.getNavWorld() : null;
      const lw = (x, z) => { const cs = Math.cos(origin.yaw), sn = Math.sin(origin.yaw); return [origin.x + x * cs + z * sn, origin.z - x * sn + z * cs]; };
      const [sx, sz] = lw(-0.5134, -0.3776), [gx, gz] = lw(0.802, -0.437);
      const plan = w ? w.findPath({ x: sx, y: origin.baseY, z: sz }, { x: gx, z: gz, y: origin.baseY }, { botId: 'bot-1' }) : null;
      let collisionSegs = 0, samples = 0;
      if (plan && plan.ok) for (let i = 1; i < plan.waypoints.length; i++) {
        const a = plan.waypoints[i - 1], b = plan.waypoints[i], len = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.ceil(len / 0.05));
        for (let k = 1; k <= n; k++) {
          const t = k / n; samples++;
          if (w.resolveBody(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, a.y + (b.y - a.y) * t, { radius: 0.25 }).hit) { collisionSegs++; break; }
        }
      }
      check('I2b closed-door body clearance on a rotated hut: an interior autoDoors route that does NOT cross the doorway opens no gate and every leg stays physically clear of the closed panel (the former furnace-approach grazing loop is gone); a genuine doorway crossing still has its gate covered by I2',
        gen.ok && !!origin && Math.abs(origin.yaw - 3.730641276137879) < 1e-8 && w && plan && plan.ok === true && plan.gates.length === 0 && plan.nodes >= 7 && samples > 10 && collisionSegs === 0,
        { gen: gen.ok, reason: gen.reason, origin: origin && { x: origin.x, z: origin.z, baseY: origin.baseY, yaw: origin.yaw }, plan: plan && { ok: plan.ok, reason: plan.reason, nodes: plan.nodes, gates: plan.gates && plan.gates.length, wps: plan.waypoints }, samples, collisionSegs });
    }

    // ------------------------------------------------------------------ I2c
    // The 1x1 hut's back wall strip must stay connected to the door after
    // BOTH the small chest and furnace exist. The old furniture x positions
    // left only a 0.61 m gap between their footprints: enough for the visual
    // body, not for the 0.28 m navigation clearance, so the room split into
    // two components and a builder behind the furniture was unreachable from
    // the door. The widened 0.78 m aisle restores a real path.
    {
      const room = mk('nav_interior_hut_aisle');
      const tx = 216.5524, tz = 125.5065;
      const c = human(room, 'Hut Aisle Tester', tx, tz + 6, tx, tz);
      const gen = commands.handleChatCommand(room, c, '/basegen hut builddemo-1798057766035', { target: [tx, terrain.sampleTerrain(tx, tz), tz] });
      const install = room.baseBlueprints[0], origin = install && install.origin;
      const w = gen.ok && origin ? room.getNavWorld() : null;
      const lw = (x, z) => { const cs = Math.cos(origin.yaw), sn = Math.sin(origin.yaw); return [origin.x + x * cs + z * sn, origin.z - x * sn + z * cs]; };
      const [sx, sz] = lw(-0.45, -1.75), [gx, gz] = lw(0, 1.2);
      const plan = w ? w.findPath({ x: sx, y: origin.baseY, z: sz }, { x: gx, z: gz, level: 0 }, { botId: 'bot-1', autoDoors: true }) : null;
      check('I2c the finished 1x1 hut is one connected room: with both the real small chest and furnace installed, the former back-wall pocket routes to the exterior through the closed door (1 gate) over the widened 0.78 m furniture aisle; the builder can no longer be sealed behind its furniture',
        gen.ok && !!origin && w && plan && plan.ok === true && plan.gates.length === 1 && plan.nodes >= 7 && w.resolveBody(sx, sz, origin.baseY, { radius: 0.25 }).hit === false,
        { gen: gen.ok, reason: gen.reason, origin: origin && { x: origin.x, z: origin.z, yaw: origin.yaw, baseY: origin.baseY }, plan: plan && { ok: plan.ok, reason: plan.reason, nodes: plan.nodes, gates: plan.gates && plan.gates.length, wps: plan.waypoints }, start: [sx, sz], goal: [gx, gz] });
    }

    // ------------------------------------------------------------------ I3
    {
      const { room, c, gen, origin } = setupBase('hut_walk', 'hut', 'int-hut-1');
      const base = origin.baseY, door = [...room.world.deployables.values()].find((d) => d.type === 'door');
      // /spawnbot outside: aim at the terrain ground 4 m from the doorway
      const sx = -221, sz = -130;
      Object.assign(c.player, { x: sx, y: terrain.sampleTerrain(sx, sz + 5), z: sz + 5 });
      aim(c, sx, sz, terrain.sampleTerrain(sx, sz));
      const spawn = commands.handleChatCommand(room, c, '/spawnbot Walker', { target: [sx, terrain.sampleTerrain(sx, sz), sz] });
      const rec = spawn.ok ? room.agents.get(spawn.bot.id) : null, p = rec && rec.player;
      // /walkto aimed at the hut interior: the client ground height at that xz is the roof-top height field
      const gx = -221, gz = -135.6, gyAim = commands.groundHeightAt(room, gx, gz);
      Object.assign(c.player, { x: gx, y: terrain.sampleTerrain(gx, gz + 6), z: gz + 6 });
      aim(c, gx, gz, gyAim);
      const walk = commands.handleChatCommand(room, c, '/walkto', { target: [gx, gyAim, gz] });
      let crossingOpen = false, crossedAt = -1, maxStep = 0, openWhileCrossing = false, stationaryDuringAction = true, minFloorY = Infinity, finalStatus = null;
      let prevX = p ? p.x : 0, prevZ = p ? p.z : 0;
      if (walk.ok) {
        const ticks = tickRoom(room, 400, 100, (i) => {
          const st = room.botWalkState(rec.id);
          const step = Math.hypot(p.x - prevX, p.z - prevZ); if (step > maxStep) maxStep = step; prevX = p.x; prevZ = p.z;
          if (st.phase === 'await_door' && (Math.abs(p.x - prevX) > 1e-9)) stationaryDuringAction = true; // pos unchanged by definition of prev
          if (!crossingOpen && p.z < -134.0 && Math.abs(p.x + 221) < 0.75) { crossingOpen = true; crossedAt = i; openWhileCrossing = door.data.open === true; }
          if (p.y >= base - 0.01 && p.y < minFloorY) minFloorY = p.y;
          if (st.status === 'arrived' || st.status === 'failed') { finalStatus = st; return false; }
          return true;
        });
        finalStatus = finalStatus || room.botWalkState(rec.id);
        var ticksUsed = ticks;
      }
      const st = room.botWalkState(rec.id);
      const ev = room.agents.events.map((e) => e.type);
      const order = ['nav:door_open_started', 'nav:door_opened', 'nav:door_close_started', 'nav:door_closed'].map((t) => ev.indexOf(t));
      const inside = rec && (p.x + 221) > -1.5 && (p.x + 221) < 1.5 && (p.z + 134) < -0.2 && (p.z + 134) > -3;
      const statusCmd = commands.handleChatCommand(room, c, '/navstatus ' + (rec ? rec.id : 'bot-1'));
      check('I3 /basegen hut -> /spawnbot outside -> aimed /walkto to the interior floor: accepted as a layered building route (1 closed-door gate, storey 0, aimed roof-height surface adjusted to the reachable ground-floor surface). On real Room.tick the bot walks to the door, opens it through the authoritative timed action, crosses while the door is open, closes it behind and arrives inside at exact foundation-top height ' + base.toFixed(2) + '; door ends closed, 1 opened / 1 closed, events in order, no tick moves > 0.33 m',
        gen.ok && spawn.ok && walk.ok === true && walk.structureAware === true && walk.gates && walk.gates.length === 1 && walk.goal.level === 0 && Math.abs(walk.goal.y - base) < 1e-9 && walk.goal.adjusted === true && !(walk.goal.snapped > 0.3) &&
        st && st.status === 'arrived' && ticksUsed < 400 && Math.abs(p.x - st.goal.x) < 1e-9 && Math.abs(p.z - st.goal.z) < 1e-9 && Math.abs(p.y - base) < 1e-7 && inside === true &&
        door.data.open === false && st.doorsOpened === 1 && st.doorsClosed === 1 && order.every((v) => v >= 0) && order[0] < order[1] && order[1] < order[2] && order[2] < order[3] &&
        crossingOpen === true && openWhileCrossing === true && maxStep <= 0.3301 && stationaryDuringAction === true && minFloorY >= base - 1e-6 && p.moving === false && p.speed === 0 &&
        msgs(c).some((s) => /Walking Walker/.test(s) && /building-aware route/.test(s) && /Layered building navigation ON/.test(s) && /1 closed door on the route/.test(s)) &&
        statusCmd.ok && /arrived at/.test(statusCmd.message) && /storey 0/.test(statusCmd.message) && /opened 1, closed 1/.test(statusCmd.message) && /Needs: hunger/.test(statusCmd.message),
        { gen: gen.ok, spawn: spawn.ok, walk: walk.ok ? { goal: walk.goal, gates: walk.gates, message: walk.message } : walk.reason, st: st && { status: st.status, reason: st.reason, goal: st.goal, doorsOpened: st.doorsOpened, doorsClosed: st.doorsClosed, replans: st.replans }, ticksUsed, pos: p && [p.x, p.y, p.z], base, inside, doorOpen: door.data.open, order, crossingOpen, openWhileCrossing, maxStep, minFloorY, status: statusCmd.message && statusCmd.message.slice(0, 600) });
    }

    // ------------------------------------------------------------------ I4
    {
      const { room, c, origin } = setupBase('hut_explicit', 'hut', 'int-hut-1');
      const base = origin.baseY;
      [...room.world.deployables.values()].find((d) => d.type === 'door').data.open = true;
      room.spawnBot({ name: 'Walker', teamId: 'blue', position: [-221, terrain.sampleTerrain(-221, -129), -129], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      const rec = [...room.agents.bots.values()][0];
      rec._extra.spawnedBy = c.id;
      const w1 = commands.handleChatCommand(room, c, '/walkto ' + rec.id + ' -221 -135.5');
      const chestCenter = { x: -220.16, z: -135.04 };
      const w2 = commands.handleChatCommand(room, c, '/walkto ' + rec.id + ' ' + chestCenter.x + ' ' + chestCenter.z);
      const w3 = commands.handleChatCommand(room, c, '/walkto ' + rec.id + ' -221 -135.5 1');
      const w4 = commands.handleChatCommand(room, c, '/walkto ' + rec.id + ' -221 -135.5 abc');
      const w5 = commands.handleChatCommand(room, c, '/walkto ' + rec.id + ' -221 -135.5 -1');
      check('I4 explicit /walkto x z picks the ground storey (level 0, real foundation-top height); a goal at the small-chest centre is snapped ' + (w2.ok && w2.goal.snapped ? w2.goal.snapped.toFixed(2) : '?') + ' m to the nearest walkable floor point of that storey (never into the furniture); the optional storey argument is validated (non-integer and negative are refused with the usage text); the hut has no route to its roof storey 1 from outside',
        w1.ok === true && w1.structureAware === true && w1.goal.level === 0 && Math.abs(w1.goal.y - base) < 1e-9 && !(w1.goal.snapped > 0.3) &&
        w2.ok === true && w2.goal.level === 0 && Math.abs(w2.goal.y - base) < 1e-9 && w2.goal.snapped > 0.4 && w2.goal.snapped < 2.3 && Math.hypot(w2.goal.x - chestCenter.x, w2.goal.z - chestCenter.z) > 0.4 &&
        w3.ok === false && w3.reason.includes('No walkable route') && w4.ok === false && /whole number/.test(w4.reason) && w5.ok === false && /whole number/.test(w5.reason),
        { w1: w1.ok && w1.goal, w2: w2.ok && w2.goal, chestCenter, w3: w3.reason, w4: w4.reason, w5: w5.reason });
    }

    // ------------------------------------------------------------------ I5 (U stairs) & I5b (L stairs)
    for (const [label, seed, gx, gz] of [['I5 U-stairs townhouse7', 'townhouse7', -221, -138.5], ['I5b L-stairs townhouse3', 'townhouse3', -218, -138.5]]) {
      const { room, c, gen, install, origin } = setupBase('town_' + seed, 'townhouse', seed);
      const base = origin.baseY;
      const sy = terrain.sampleTerrain(-221, -129);
      const spawn = room.spawnBot({ name: 'Walker', teamId: 'blue', position: [-221, sy, -129], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      const rec = room.agents.get(spawn.id), p = rec.player;
      rec._extra.spawnedBy = c.id;
      const walk = commands.handleChatCommand(room, c, '/walkto ' + rec.id + ' ' + gx + ' ' + gz + ' 1');
      const stairs = install.blueprint.parts.find((q) => q.role === 'stairs');
      let ticksUsed = 0, finalStatus = null, maxStep = 0, elevSamples = 0, uncovered = 0, minRel = Infinity, seenFloor = false, prevX = p.x, prevZ = p.z;
      const distinctY = new Set();
      if (walk.ok) {
        // every elevated waypoint must rest on a real slab / stair tread / landing
        for (const wp of walk.waypoints) if (wp.y > base + 0.05) { if (!coveredAtY(room, wp.x, wp.z, wp.y)) uncovered++; distinctY.add(wp.y.toFixed(2)); }
        ticksUsed = tickRoom(room, 1200, 100, (i) => {
          const st = room.botWalkState(rec.id);
          const step = Math.hypot(p.x - prevX, p.z - prevZ); if (step > maxStep) maxStep = step; prevX = p.x; prevZ = p.z;
          const rel = p.y - base;
          if (rel > 0.15 && rel < 2.9) elevSamples++;
          if (rel >= -0.05) seenFloor = true;
          if (seenFloor && rel < minRel) minRel = rel;
          if (st.status === 'arrived' || st.status === 'failed') { finalStatus = st; return false; }
          return true;
        });
        finalStatus = finalStatus || room.botWalkState(rec.id);
      }
      const st = finalStatus, doors = [...room.world.deployables.values()].filter((d) => d.type === 'door');
      const upperPos = { x: p.x, y: p.y, z: p.z };
      // same x,z with no storey argument must go to the ground floor at base height
      let groundWalk = { ok: false }, groundArrived = false, groundY = null;
      if (st && st.status === 'arrived') {
        groundWalk = commands.handleChatCommand(room, c, '/walkto ' + rec.id + ' ' + gx + ' ' + gz);
        if (groundWalk.ok) {
          let gs = null;
          tickRoom(room, 1200, 100, (i) => { gs = room.botWalkState(rec.id); return gs.status === 'arrived' || gs.status === 'failed' ? false : true; });
          groundArrived = gs && gs.status === 'arrived'; groundY = gs && gs.goal && gs.goal.y;
        }
      }
      const climbed = elevSamples >= 6 && distinctY.size >= 5;
      const cparts = {
        gen: gen.ok, walkOk: walk.ok === true, aware: walk.ok && walk.structureAware === true, gates2: !!(walk.ok && walk.gates && walk.gates.length === 2),
        goalLevel1: walk.ok && walk.goal.level === 1, goalY3: walk.ok && Math.abs(walk.goal.y - (base + 3)) < 1e-9, notTerrain: walk.ok && walk.goal.terrain === false,
        uncovered0: uncovered === 0, localWp: walk.ok && walk.localWaypoints > 10, arrived: !!(st && st.status === 'arrived'),
        y3: Math.abs(upperPos.y - (base + 3)) < 1e-6, xg: Math.abs(upperPos.x - gx) < 1e-6, zg: Math.abs(upperPos.z - gz) < 1e-6,
        stairsOk: !!(stairs && (stairs.type === 'u_stairs' || stairs.type === 'l_stairs')), opened2: !!st && st.doorsOpened === 2, closed2: !!st && st.doorsClosed === 2,
        doorsClosed: doors.length === 2 && doors.every((d) => d.data.open === false), climbed, maxStep: maxStep <= 0.33001, minRel: minRel >= -0.02,
        groundOk: groundWalk.ok === true, groundLevel: !!(groundWalk.ok && groundWalk.goal.level === 0), groundYbase: !!(groundWalk.ok && Math.abs(groundWalk.goal.y - base) < 1e-9),
        groundArrived, groundY: groundY !== null && Math.abs(groundY - base) < 1e-9 };
      const ok = Object.values(cparts).every(Boolean);
      check(label + ': /walkto ' + gx + ' ' + gz + ' 1 on the two-storey /basegen townhouse plans a storey-1 route with both real airlock door gates, climbs the real ' + (stairs ? stairs.type : '?') + ' staircase through intermediate tread heights (no teleport; every elevated waypoint rests on a real slab/tread/landing: uncovered ' + uncovered + '), reaches the upper floor at base+3 ' + (base + 3).toFixed(2) + ' through both doors (opened 2, closed 2), max per-tick step ' + maxStep.toFixed(3) + ' m; the same x,z with no storey argument later walks to the ground-floor surface instead (level 0, y ' + (groundY === null ? '?' : groundY.toFixed(2)) + ')',
        ok, { cparts, gen: gen.ok, walk: walk.ok ? { goal: walk.goal, gates: walk.gates && walk.gates.length, nodes: walk.nodes, localWaypoints: walk.localWaypoints, cost: walk.cost } : walk.reason, ticksUsed, pos: [upperPos.x, upperPos.y - base, upperPos.z], st: st && { status: st.status, reason: st.reason, goal: st.goal, doorsOpened: st.doorsOpened, doorsClosed: st.doorsClosed, replans: st.replans }, stairType: stairs && stairs.type, stairCell: stairs && stairs.grid && stairs.grid.cell, uncovered, distinctY: distinctY.size, elevSamples, maxStep, minRel, groundWalk: groundWalk.ok && groundWalk.goal, groundArrived, doors: doors.map((d) => d.data.open) });
    }

    // ------------------------------------------------------------------ I6 locks
    {
      const { room, c, origin } = setupBase('locks', 'hut', 'int-lock-1');
      const base = origin.baseY, door = [...room.world.deployables.values()].find((d) => d.type === 'door');
      room.spawnBot({ name: 'Walker', teamId: 'blue', position: [-221, terrain.sampleTerrain(-221, -130), -130], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      const rec = [...room.agents.bots.values()][0];
      door.data.lock = { locked: true, code: '2468', authorized: ['some-other-player'], side: 1 };
      room.chatSeq = room.chatSeq; c.sent.length = 0;
      const denied = commands.handleChatCommand(room, c, '/walkto ' + rec.id + ' -221 -135.5');
      const deniedState = room.botWalkState(rec.id);
      const deniedDoor = { open: door.data.open, locked: door.data.lock.locked, auth: door.data.lock.authorized.slice() };
      // authorize this bot on the lock (what lock:authorize would do after the code)
      door.data.lock.authorized.push(rec.id);
      const allowed = commands.handleChatCommand(room, c, '/walkto ' + rec.id + ' -221 -135.5');
      let st = null, doorOpenedByBot = false;
      if (allowed.ok) tickRoom(room, 400, 100, (i) => { st = room.botWalkState(rec.id); return st.status === 'arrived' || st.status === 'failed' ? false : true; });
      st = room.botWalkState(rec.id);
      doorOpenedByBot = room.agents.events.some((e) => e.type === 'nav:door_opened' && e.uid === door.uid);
      // mounted but unlocked code lock: the bot's door action would return needs_code
      const { room: r2, origin: o2 } = setupBase('locks_code', 'hut', 'int-lock-1');
      const door2 = [...r2.world.deployables.values()].find((d) => d.type === 'door');
      door2.data.lock = { locked: false, code: null, authorized: [], side: 1 };
      r2.spawnBot({ name: 'Walker', teamId: 'blue', position: [-221, terrain.sampleTerrain(-221, -130), -130], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      const rec2 = [...r2.agents.bots.values()][0];
      const codeLocked = commands.handleChatCommand(r2, c, '/walkto ' + rec2.id + ' -221 -135.5');
      check('I6 lock handling uses the real authoritative lock/action semantics: a locked door the bot is not authorized for is refused before walking (state failed reason door_locked, door stays closed/unlocked unchanged); once the bot id is in lock.authorized the same /walkto succeeds, the authoritative open_door action opens it, the bot crosses and closes behind (arrives at floor height); a mounted-but-unlocked code lock (needs_code in the action) is refused as door_needs_code and does not open the door',
        denied.ok === false && /locked door/.test(denied.reason) && deniedState && deniedState.status === 'failed' && deniedState.reason === 'door_locked' && deniedDoor.open === false && deniedDoor.locked === true && deniedDoor.auth.length === 1 && deniedDoor.auth[0] === 'some-other-player' &&
        allowed.ok === true && allowed.gates && allowed.gates.length === 1 && st && st.status === 'arrived' && Math.abs(st.goal.y - base) < 1e-9 && st.doorsOpened === 1 && st.doorsClosed === 1 && doorOpenedByBot === true && door.data.lock.locked === true && door.data.open === false &&
        codeLocked.ok === false && /code lock/.test(codeLocked.reason) && r2.botWalkState(rec2.id).reason === 'door_needs_code' && door2.data.open === false,
        { denied: denied.reason, deniedState: deniedState && { status: deniedState.status, reason: deniedState.reason }, deniedDoor, allowed: allowed.ok && { goal: allowed.goal, gates: allowed.gates && allowed.gates.length }, st: st && { status: st.status, reason: st.reason, doorsOpened: st.doorsOpened, doorsClosed: st.doorsClosed }, doorOpenedByBot, codeLocked: codeLocked.reason, state2: r2.botWalkState(rec2.id) });
    }

    // ------------------------------------------------------------------ I7 door destroyed mid-open-action
    {
      const { room, c, origin } = setupBase('door_gone', 'hut', 'int-hut-1');
      const base = origin.baseY, door = [...room.world.deployables.values()].find((d) => d.type === 'door');
      room.spawnBot({ name: 'Walker', teamId: 'blue', position: [-221, terrain.sampleTerrain(-221, -130), -130], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      const rec = [...room.agents.bots.values()][0], p = rec.player;
      const walk = commands.handleChatCommand(room, c, '/walkto ' + rec.id + ' -221 -135.5');
      let removed = false, ticksUsed = 0;
      if (walk.ok) ticksUsed = tickRoom(room, 300, 100, (i) => {
        const st = room.botWalkState(rec.id);
        if (!removed && st.phase === 'await_door' && st.doorWait && st.doorWait.kind === 'open') { room.world.deployables.delete(door.uid); room.broadcast({ t: 'deploy:remove', uid: door.uid }); removed = true; }
        return st.status === 'arrived' || st.status === 'failed' || i === 299 ? (st.status === 'arrived' || st.status === 'failed' ? false : true) : true;
      });
      const st = room.botWalkState(rec.id);
      check('I7 door destroyed while its authoritative open action is running: the walker sees the action fail on the real world state, records nav:door_failed (door_gone), rebuilds the structure world (the doorway now has no door panel), replans once from its current position (reason door_changed) and arrives through the now door-less doorway at foundation-top height; nothing is left waiting for the dead door',
        walk.ok === true && walk.gates && walk.gates.length === 1 && removed === true && st && st.status === 'arrived' && st.replans === 1 && Math.abs(p.y - base) < 1e-6 && Math.abs(p.x - st.goal.x) < 1e-9 && Math.abs(p.z - st.goal.z) < 1e-9 &&
        room.agents.events.some((e) => e.type === 'nav:door_failed' && e.reason === 'door_gone' && e.uid === door.uid) &&
        room.agents.events.some((e) => e.type === 'nav:terrain_replanned' && e.reason === 'door_changed' && e.doorUid === door.uid) &&
        (st.doorsOpened || 0) === 0 && room.world.deployables.has(door.uid) === false,
        { walk: walk.ok && { gates: walk.gates && walk.gates.length, goal: walk.goal }, removed, st: st && { status: st.status, reason: st.reason, replans: st.replans, doorsOpened: st.doorsOpened, goal: st.goal }, pos: [p.x, p.y, p.z], events: room.agents.events.filter((e) => /^nav:(door|terrain_replanned|terrain_failed)/.test(e.type)).map((e) => e.type + ':' + (e.reason || '')) });
    }

    // ------------------------------------------------------------------ I8 live structure revision: remove door mid-walk, then add a blocking wall mid-walk
    {
      const { room, c, origin } = setupBase('struct_change', 'hut', 'int-hut-1');
      const base = origin.baseY, door = [...room.world.deployables.values()].find((d) => d.type === 'door');
      door.data.open = true;
      room.spawnBot({ name: 'Walker', teamId: 'blue', position: [-221, terrain.sampleTerrain(-221, -130), -130], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      const rec = [...room.agents.bots.values()][0], p = rec.player;
      const walk = commands.handleChatCommand(room, c, '/walkto ' + rec.id + ' -221 -135.5');
      let removed = false, ticksUsed = 0;
      if (walk.ok) ticksUsed = tickRoom(room, 300, 100, (i) => {
        const st = room.botWalkState(rec.id);
        if (i === 10 && !removed) { room.world.deployables.delete(door.uid); room.broadcast({ t: 'deploy:remove', uid: door.uid }); removed = true; }
        return st.status === 'arrived' || st.status === 'failed' ? false : true;
      });
      const st = room.botWalkState(rec.id);
      const removedOk = walk.ok === true && removed && st && st.status === 'arrived' && st.replans === 1 && st.gates.length === 0 && Math.abs(p.y - base) < 1e-6 &&
        room.agents.events.some((e) => e.type === 'nav:terrain_replanned' && e.reason === 'structure_changed') && room.agents.events.some((e) => e.type === 'nav:world_built' && e.revision >= 2);
      // second room: add a new standalone wall across the outside approach mid-walk
      const { room: r2, c: c2, origin: o2 } = setupBase('struct_add', 'hut', 'int-hut-1');
      const door2 = [...r2.world.deployables.values()].find((d) => d.type === 'door'); door2.data.open = true;
      r2.spawnBot({ name: 'Walker', teamId: 'blue', position: [-221, terrain.sampleTerrain(-221, -130), -130], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      const rec2 = [...r2.agents.bots.values()][0], p2 = rec2.player;
      const walk2 = commands.handleChatCommand(r2, c2, '/walkto ' + rec2.id + ' -221 -135.5');
      let added = false, ticks2 = 0;
      if (walk2.ok) ticks2 = tickRoom(r2, 300, 100, (i) => {
        const s2 = r2.botWalkState(rec2.id);
        if (i === 8 && !added) {
          const wx = -223.3, wz = -131.3, yaw = Math.atan2(5.3, 2.5);
          // Authoritative build:add now validates foundation tops against the
          // real terrain and charges the Wood cost from the real profile
          // inventory. Build a PLAYER-LEGAL blocking piece instead of the old
          // forged high pillar: a real foundation at its local terrain nominal
          // (client terrainUnder sample set: max + 0.3, skirt = min - 0.6) plus
          // a real wall on its route-facing edge, rising 3 m above the slab.
          if (c2.profile) { c2.profile.inventory = new Array(30).fill(null); c2.profile.inventory[0] = { id: 'build_plan', count: 1 }; c2.profile.inventory[1] = { id: 'wood', count: 900 }; }
          const sharedBp = require('../shared/building-pieces');
          const fpoly = boxPts(wx, wz, yaw, 1.5, 1.5);
          const ffit = sharedBp.foundationTerrainFit(fpoly, terrain.sampleTerrain);
          const top = ffit.high + sharedBp.FOUNDATION_RISE, bottom = ffit.low - sharedBp.FOUNDATION_SINK;
          const d = { type: 'foundation_sq', x: wx, z: wz, cx: wx, cz: wz, yaw, bottom, top, minY: bottom, maxY: top, poly: fpoly };
          r2.handleOp(c2, { op: 'build:add', nid: 900, d });
          const fRec = r2.world.builds.get(c2.id + ':b900');
          // Wall on the foundation edge that faces the outdoor route (east side:
          // for boxPts' winding that is edge 3, the local +Z face).
          const E = require('../server/base-blueprints').polyEdges(fpoly)[3];
          const wcs = Math.cos(E.wallYaw), wsn = Math.sin(E.wallYaw);
          const wpoly = [[-1.5, -0.125], [1.5, -0.125], [1.5, 0.125], [-1.5, 0.125]].map(([lx, lz]) => [E.mid[0] + lx * wcs + lz * wsn, E.mid[1] - lx * wsn + lz * wcs]);
          const wd = { type: 'wall', fid: 900, e: 3, mid: E.mid.slice(), cx: E.mid[0], cz: E.mid[1], yaw: E.wallYaw, base: top, top: top + sharedBp.WALL_HEIGHT, minY: top, maxY: top + sharedBp.WALL_HEIGHT, poly: wpoly };
          r2.handleOp(c2, { op: 'build:add', nid: 901, d: wd });
          added = !!fRec && r2.world.builds.has(c2.id + ':b901') && Math.abs(fRec.d.top - top) < 1e-6;
        }
        return s2.status === 'arrived' || s2.status === 'failed' ? false : true;
      });
      const st2 = r2.botWalkState(rec2.id);
      const addedOk = walk2.ok === true && added && st2 && st2.status === 'arrived' && st2.replans === 1 && Math.abs(p2.y - o2.baseY) < 1e-6 && r2.world.builds.size === 8 &&
        r2.agents.events.some((e) => e.type === 'nav:terrain_replanned' && e.reason === 'structure_changed') && r2.getNavWorld().stats.pieces >= 11;
      check('I8 live structure revision replans an active walk from its real current position: (a) removing the (already open) door mid-walk bumps the NavWorld revision -> nav:terrain_replanned structure_changed, the gate list is rebuilt empty and the bot still arrives; (b) adding a new standalone wall across the outdoor approach through a real build:add mid-walk bumps the revision -> replans around the wall and arrives at the same hut floor height',
        removedOk && addedOk,
        { removedOk, a: { walk: walk.ok, removed, ticksUsed, st: st && { status: st.status, reason: st.reason, replans: st.replans, gates: st.gates && st.gates.length } }, addedOk, b: { walk: walk2.ok, added, ticks2, st: st2 && { status: st2.status, reason: st2.reason, replans: st2.replans }, builds: r2.world.builds.size, goal: st2 && st2.goal } });
    }

    // ------------------------------------------------------------------ I9 scenery catalog composes with local layers
    {
      const { room: hr, origin: ho } = setupBase('overlay_hut', 'hut', 'int-hut-1');
      [...hr.world.deployables.values()].find((d) => d.type === 'door').data.open = true;
      const w = hr.getNavWorld(), nav = w.nav;
      const start = { x: -221, y: terrain.sampleTerrain(-221, -129), z: -129 }, goalIn = { x: -221.1, z: -135.5 };
      const plain = w.findPath(start, goalIn, { botId: 'bot-1' });
      const ov = nav.buildObstacleOverlay([{ x: -221.1, z: -134.9, r: 0.15 }], { revision: 31 });
      const blocked = w.findPath(start, goalIn, { botId: 'bot-1', overlay: ov });
      // an upper floor tree circle: baseline vs overlay detour keeps R = 0.15? use r 0.30 -> R 0.70
      const { room: tr, origin: to } = setupBase('overlay_town', 'townhouse', 'townhouse7');
      const tw = tr.getNavWorld(), tnav = tw.nav, tb = to.baseY;
      const s2 = { x: -221, y: terrain.sampleTerrain(-221, -129), z: -129 }, g2 = { x: -221, z: -138.5, level: 1 };
      const basePlan = tw.findPath(s2, g2, { botId: 'bot-1' });
      let detourOk = false, minClear = Infinity, detail = null;
      if (basePlan.ok) {
        const upperWp = basePlan.waypoints.filter((q) => q.y > tb + 0.5 && !q.terrain);
        const mid = upperWp[Math.floor(upperWp.length / 2)];
        const R = 0.30 + 0.40;
        const ov2 = tnav.buildObstacleOverlay([{ x: mid.x, z: mid.z, r: 0.30 }], { revision: 32 });
        const d2 = tw.findPath(s2, g2, { botId: 'bot-1', overlay: ov2 });
        detail = d2.ok ? { nodes: d2.nodes, cost: d2.cost, gates: d2.gates.length } : d2.reason;
        if (d2.ok) {
          // The multi-furnace / half-wall townhouse layout bends near the mid
          // waypoint, so the legal R=0.70 m clearance detour is a small but
          // real cost increase (with the old sparser layout it was > 0.2 m).
          detourOk = d2.cost > basePlan.cost + 0.02 && d2.gates.length === 2;
          let worst = Infinity;
          for (let k = 1; k < d2.waypoints.length; k++) {
            const a = d2.waypoints[k - 1], b = d2.waypoints[k], dd = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.ceil(dd / 0.05));
            for (let i = 0; i <= n; i++) { const t = i / n, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t; if (Math.abs(y - mid.y) < 0.3) worst = Math.min(worst, Math.hypot(x - mid.x, z - mid.z)); }
          }
          minClear = worst; detourOk = detourOk && worst >= R - 1e-6;
        }
      }
      check('I9 the live scenery collision catalog composes with layered local layers at query time: the baseline hut route is direct/11 m, but an imported inflated circle over the single-file interior corridor makes the hut interior unreachable (the bot cannot ghost through a tree placed inside the base); on the townhouse upper floor a tree circle at the middle of the baseline route forces a real detour that stays at least R=0.70 m from the trunk centre (min sampled clearance ' + (minClear === Infinity ? '?' : minClear.toFixed(3)) + ') and keeps both door gates',
        plain.ok === true && blocked.ok === false && blocked.reason === 'unreachable' && basePlan.ok === true && detourOk === true,
        { plain: plain.ok && plain.nodes, blocked: blocked.reason, base: basePlan.ok && { nodes: basePlan.nodes, cost: basePlan.cost }, detail, minClear });
    }

    // ------------------------------------------------------------------ I10 export/restore keeps the derived world working
    {
      const { room, origin } = setupBase('restore', 'hut', 'int-hut-1');
      const base = origin.baseY;
      [...room.world.deployables.values()].find((d) => d.type === 'door').data.open = true;
      const r2 = mk('nav_interior_restored');
      r2.restoreState(JSON.parse(JSON.stringify(room.exportState())));
      const w = r2.getNavWorld();
      const plan = w.findPath({ x: -221, y: terrain.sampleTerrain(-221, -129), z: -129 }, { x: -221, z: -135.5 }, { botId: 'bot-2' });
      check('I10 structure navigation is derived, not persisted: a room export/restore round-trip rebuilds the layering lazily from the restored real build/deployable records and the restored hut still plans the same interior route at foundation-top height ' + base.toFixed(2),
        w.hasLocal === true && w.doors.length === 1 && w.doors[0].open === true && plan.ok === true && plan.structureAware === true && plan.gates.length === 0 && Math.abs(plan.goal.y - base) < 1e-9 && plan.waypoints[plan.waypoints.length - 1].y === base,
        { hasLocal: w.hasLocal, doors: w.doors, plan: plan.ok ? { goal: plan.goal, nodes: plan.nodes } : plan.reason });
    }

    // ------------------------------------------------------------------ I11 rotated 3-storey tower: seam bridges, upper storeys, no vertical teleport
    {
      const { room, c, install, origin } = setupBase('tower_seam', 'tower', 'tower1');
      const base = origin.baseY, sy = terrain.sampleTerrain(-221, -129);
      const floorPart = (st) => install.blueprint.parts.find((q) => q.slabRole === 'floor' && q.storey === st);
      const p2 = floorPart(2) || floorPart(1), b2 = [...room.world.builds.values()].find((q) => q.nid === p2.nid);
      const gx = b2.d.cx, gz = b2.d.cz, goalLvl = p2.storey;
      const w = room.getNavWorld();
      const p1 = floorPart(1), b1 = [...room.world.builds.values()].find((q) => q.nid === p1.nid);
      const r1 = w.findPath({ x: -221, y: sy, z: -129 }, { x: b1.d.cx, z: b1.d.cz, level: 1 }, { botId: 'bot-t' });
      const spawn = room.spawnBot({ name: 'TowerWalker', teamId: 'blue', position: [-221, sy, -129], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      const rec = room.agents.get(spawn.id), p = rec.player;
      rec._extra.spawnedBy = c.id;
      const walk = commands.handleChatCommand(room, c, '/walkto ' + rec.id + ' ' + gx + ' ' + gz + ' ' + goalLvl);
      let maxDyTick = 0, lastY = p.y, ticksUsed = 0, finalStatus = null, elev = 0, maxRel = -1e9, towerDistinct = 0;
      if (walk.ok) {
        const wy = walk.waypoints.map((q) => q.y - base);
        towerDistinct = new Set(wy.map((v) => v.toFixed(2))).size;
        ticksUsed = tickRoom(room, 1200, 100, (i) => {
          const st = room.botWalkState(rec.id);
          const dy = Math.abs(p.y - lastY); if (dy > maxDyTick) maxDyTick = dy; lastY = p.y;
          const rel = p.y - base;
          if (rel > 0.15 && rel < goalLvl * 3 - 0.1) elev++;
          if (rel > maxRel) maxRel = rel;
          if (st.status === 'arrived' || st.status === 'failed') { finalStatus = st; return false; } return true;
        });
        finalStatus = finalStatus || room.botWalkState(rec.id);
      }
      const st = finalStatus;
      const doors = [...room.world.deployables.values()].filter((d) => d.type === 'door');
      const ok11 = install.blueprint.storeys === 3 && r1.ok === true && walk.ok === true && walk.structureAware === true && walk.goal.level === goalLvl && Math.abs(walk.goal.y - (base + goalLvl * 3)) < 1e-9 &&
        st && st.status === 'arrived' && Math.abs(p.y - (base + goalLvl * 3)) < 1e-6 && maxRel >= goalLvl * 3 - 1e-6 && maxDyTick <= 0.55 + 1e-6 &&
        elev >= 6 && towerDistinct >= 5 && walk.gates.length >= 1 && st.doorsOpened >= 1 && st.doorsClosed === st.doorsOpened && doors.every((d) => d.data.open === false) && ticksUsed < 1200;
      check('I11 rotated 3-storey /basegen tower (seed tower1, yaw -45 deg): seam bridges reconnect the stair-top / upper-floor surface gap; storey 1 and storey ' + goalLvl + ' are reachable from outside, the real /walkto storey-' + goalLvl + ' walk opens the route door gates, climbs the real staircases and arrives at base+' + (goalLvl * 3) + ' (' + (base + goalLvl * 3).toFixed(2) + ') through intermediate heights (' + elev + ' ticks) with no vertical teleport (max dy per 100 ms tick ' + maxDyTick.toFixed(2) + ' <= 0.55)',
        ok11, { r1: r1.ok, walk: walk.ok ? { goal: walk.goal, gates: walk.gates && walk.gates.length, nodes: walk.nodes } : walk.reason, ticksUsed, st: st && { status: st.status, reason: st.reason, doorsOpened: st.doorsOpened, doorsClosed: st.doorsClosed, replans: st.replans }, maxDyTick, elev, maxRel, distinct: towerDistinct, final: [p.x, p.y - base, p.z] });
    }

    // ------------------------------------------------------------------ I12 far-away aimed /walkto (beyond the old 120 m /spawnbot reach)
    {
      const { room, c, origin } = setupBase('far_walk', 'hut', 'int-hut-1');
      const base = origin.baseY, sx = 160, sz = -160, sy = terrain.sampleTerrain(sx, sz);
      room.spawnBot({ name: 'Far', teamId: 'blue', position: [sx, sy, sz], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      const rec = [...room.agents.bots.values()][0], p = rec.player;
      rec._extra.spawnedBy = c.id;
      Object.assign(c.player, { x: sx, y: terrain.sampleTerrain(sx, sz + 6), z: sz + 6, ready: true, alive: true, health: 100 });
      const tx = -221, tz = -135.5, ty = commands.groundHeightAt(room, tx, tz);
      aim(c, tx, tz, ty);
      const dist = Math.hypot(tx - c.player.x, ty - (c.player.y + config.ARROW_EYE_HEIGHT), tz - c.player.z);
      const aimed = commands.handleChatCommand(room, c, '/walkto ' + rec.id, { target: [tx, ty, tz] });
      let aimArrived = false, ticksUsed = 0;
      if (aimed.ok) ticksUsed = tickRoom(room, 2500, 100, (i) => { const st = room.botWalkState(rec.id); if (st.status === 'arrived' || st.status === 'failed') { aimArrived = st.status === 'arrived'; return false; } return true; });
      const st = room.botWalkState(rec.id);
      const r = room.getNavWorld().findPath({ x: sx, y: sy, z: sz }, { x: -221, z: -135.5 }, { botId: rec.id });
      check('I12 far-away building: a bot spawned at (160,-160) (~385 m from the hut) can /walkto an aimed interior target across the island — the old 120 m /spawnbot look-ray limit no longer rejects /walkto (distance ' + dist.toFixed(0) + ' m); the building-aware route is accepted (1 closed-door gate, storey 0, foundation-top height) and the bot really walks the whole way to arrive inside at floor height ' + base.toFixed(2) + ' (' + ticksUsed + ' ticks); direct far findPath also succeeds (expanded ' + (r.expanded || '?') + ')',
        dist > 300 && aimed.ok === true && aimed.structureAware === true && aimed.cost > 300 && aimed.goal.level === 0 && Math.abs(aimed.goal.y - base) < 1e-9 && aimed.gates.length === 1 && aimArrived === true && ticksUsed < 2500 &&
        st.status === 'arrived' && Math.abs(p.y - base) < 1e-6 && Math.abs(p.x - st.goal.x) < 1e-9 && Math.abs(p.z - st.goal.z) < 1e-9 && r.ok === true && r.structureAware === true,
        { dist, aimed: aimed.ok ? { goal: aimed.goal, cost: aimed.cost, nodes: aimed.nodes, gates: aimed.gates.length, msg: aimed.message.slice(0, 400) } : aimed.reason, aimArrived, ticksUsed, st: st && { status: st.status, reason: st.reason, doorsOpened: st.doorsOpened, doorsClosed: st.doorsClosed }, pos: [p.x, p.y, p.z], base, direct: r.ok && { expanded: r.expanded, nodes: r.nodes } });
    }
    // ------------------------------------------------------------------ I13 multi-cluster: offsets, second base storeys, cross-cluster walk
    {
      const { room, c, origin } = setupBase('multi_cluster', 'tower', 'tower1');
      // second separate /basegen site 31 m away = a second cluster (graph offset > 0)
      Object.assign(c.player, { x: -190, y: terrain.sampleTerrain(-190, -128), z: -128 });
      const gen2 = commands.handleChatCommand(room, c, '/basegen townhouse townhouse7', { target: [-190, terrain.sampleTerrain(-190, -134), -134] });
      const w = room.getNavWorld(), ctx = w._getContext('bot-m', true);
      let badEdges = 0, edgeCount = 0;
      for (const ent of ctx.graphs) {
        for (let i = 0; i < ent.graph.nodes.length; i++) for (const e of ctx.adj[ent.offset + i]) { edgeCount++; if (!(e.to >= ent.offset && e.to < ent.offset + ent.graph.nodes.length)) badEdges++; }
      }
      const g2 = ctx.graphs[1] ? ctx.graphs[1].graph : null;
      let goalNode = null, gy = 0;
      if (g2 && Number.isFinite(g2.floorBase)) {
        gy = g2.floorBase + 3;
        const top = g2.nodes.filter((nd) => !nd.terrain && Math.abs(nd.y - gy) < 0.02);
        if (top.length) {
          let mx = 0, mz = 0; for (const nd of top) { mx += nd.x; mz += nd.z; } mx /= top.length; mz /= top.length;
          goalNode = top.reduce((best, nd) => { const d = Math.hypot(nd.x - mx, nd.z - mz); return !best || d < best.d ? { d, nd } : best; }, null).nd;
        }
      }
      const startNear = { x: -190, y: terrain.sampleTerrain(-190, -121), z: -121 };
      const rNear = goalNode ? w.findPath(startNear, { x: goalNode.x, z: goalNode.z, level: 1 }, { botId: 'bot-m' }) : { ok: false, reason: 'no_goal' };
      const rFar = goalNode ? w.findPath({ x: -221, y: terrain.sampleTerrain(-221, -129), z: -129 }, { x: goalNode.x, z: goalNode.z, level: 1 }, { botId: 'bot-m' }) : { ok: false, reason: 'no_goal' };
      // real walk from the far (first) base area to the second base's storey 1
      room.spawnBot({ name: 'MultiWalker', teamId: 'blue', position: [-221, terrain.sampleTerrain(-221, -129), -129], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      const rec = [...room.agents.bots.values()][0], p = rec.player;
      rec._extra.spawnedBy = c.id;
      const walk = goalNode ? commands.handleChatCommand(room, c, '/walkto ' + rec.id + ' ' + goalNode.x + ' ' + goalNode.z + ' 1') : { ok: false, reason: 'no_goal' };
      let ticksUsed = 0;
      if (walk.ok) ticksUsed = tickRoom(room, 1500, 100, (i) => { const st = room.botWalkState(rec.id); if (st.status === 'arrived' || st.status === 'failed') return false; return true; });
      const st = walk.ok ? room.botWalkState(rec.id) : null;
      check('I13 multi-cluster (two separate /basegen sites = two NavWorld clusters): flat-context adjacency targets are offset into their own graph block (all ' + edgeCount + ' edges in-range, 0 bad); the second cluster\'s storey 1 is reachable from beside it and from the first base area (expanded ' + (rNear.expanded || '?') + '/' + (rFar.expanded || '?') + '), and a real /walkto from the first base area climbs the second townhouse\'s stairs, passes its ' + (walk.gates ? walk.gates.length : '?') + ' door gates and arrives at storey 1 base+' + gy.toFixed(2) + ' — the multi-cluster offset bug left every cluster after the first unreachable (user: 2x2 tower storey 2 and the open foundation gave "No walkable route")',
        gen2.ok === true && w.clusters.length === 2 && ctx.graphs.length === 2 && ctx.graphs[1].offset > 0 && g2 && g2.nodes.length > 1000 && badEdges === 0 && edgeCount > 1000 && goalNode &&
        rNear.ok === true && rNear.structureAware === true && rNear.goal.level === 1 && Math.abs(rNear.goal.y - gy) < 1e-9 && rNear.localWaypoints >= 3 && rFar.ok === true && walk.ok === true && walk.structureAware === true && walk.goal.level === 1 &&
        st && st.status === 'arrived' && Math.abs(p.y - gy) < 1e-6 && Math.abs(p.x - st.goal.x) < 1e-9 && Math.abs(p.z - st.goal.z) < 1e-9 && ticksUsed < 1500 && st.doorsOpened >= 1 && st.doorsClosed === st.doorsOpened,
        { gen2: gen2.ok, clusters: w.clusters.map((cl) => [cl.id, cl.cols, cl.rows]), graphs: ctx.graphs.map((e) => [e.offset, e.graph.nodes.length]), badEdges, edgeCount, goalNode: goalNode && [goalNode.x, goalNode.y, goalNode.z], rNear: rNear.ok && { goal: rNear.goal, gates: rNear.gates && rNear.gates.length, localWaypoints: rNear.localWaypoints }, rFar: rFar.ok, walk: walk.ok ? { goal: walk.goal, gates: walk.gates && walk.gates.length } : walk.reason, ticksUsed, st: st && { status: st.status, reason: st.reason, doorsOpened: st.doorsOpened, doorsClosed: st.doorsClosed, collisionHits: st.collisionHits }, final: [p.x, p.y, p.z] });
    }

    // ------------------------------------------------------------------ I14 physical collision primitives (body pushout + segment lookahead)
    {
      const { room, origin } = setupBase('collision_prim', 'hut', 'int-hut-1');
      const base = origin.baseY, w = room.getNavWorld();
      const walls = w.clusters[0].solids.filter((s) => s.tag === 'wall');
      const f = w.clusters[0].surfaces.find((s) => s.kind === 'foundation');
      let hx = 0, hz = 0; for (const q of f.pts) { hx += q[0]; hz += q[1]; } hx /= f.pts.length; hz /= f.pts.length;
      let worst = null;
      for (const wall of walls) { let wx = 0, wz = 0; for (const q of wall.pts) { wx += q[0]; wz += q[1]; } wx /= wall.pts.length; wz /= wall.pts.length; const dx = hx - wx, dz = hz - wz, L = Math.hypot(dx, dz); if (L > 0.5 && (!worst || L > worst.L)) worst = { wall, wx, wz, dx: dx / L, dz: dz / L, L }; }
      const wall = worst.wall, R = NWC.BOT_RADIUS;
      const pushed = w.resolveBody(worst.wx, worst.wz, base, {});
      const afterDist = blockerDist(wall, pushed.x, pushed.z);
      const free = w.resolveBody(hx - 12, hz, base, {});
      const a = { x: worst.wx + worst.dx * 0.5, y: base, z: worst.wz + worst.dz * 0.5 };
      const b = { x: worst.wx - worst.dx * 0.5, y: base, z: worst.wz - worst.dz * 0.5 };
      const blocked = w.segmentBlocked(a, b, {});
      // a legal route (with the real door open) must have zero blocked legs
      const door = [...room.world.deployables.values()].find((d) => d.type === 'door'); door.data.open = true;
      const w2 = room.getNavWorld();
      const plan = w2.findPath({ x: -221, y: terrain.sampleTerrain(-221, -129), z: -129 }, { x: hx, z: hz }, { botId: 'bot-c' });
      let planBlocked = 0, planLegs = 0;
      if (plan.ok) for (let i = 1; i < plan.waypoints.length; i++) { planLegs++; if (w2.segmentBlocked(plan.waypoints[i - 1], plan.waypoints[i], { radius: R })) planBlocked++; }
      const aboveWall = w.resolveBody(worst.wx, worst.wz, wall.y1 + 1e-6, {});
      check('I14 physical collision primitives: resolveBody pushes a body at the centre of a real hut wall out to the ' + R + ' m body radius (hit=true, clearance ' + afterDist.toFixed(3) + ' m), leaves a free point untouched, segmentBlocked() flags a straight leg crossing that wall, the legal door-open hut route has 0 blocked legs out of ' + planLegs + ', and a body standing on top of the wall (feet at wall top) is not blocked',
        pushed.hit === true && afterDist >= R - 0.005 && afterDist <= R + 0.05 && Math.hypot(free.x - (hx - 12), free.z - hz) < 1e-9 && free.hit === false && blocked === true && plan.ok === true && planBlocked === 0 && planLegs >= 3 && aboveWall.hit === false,
        { pushed, afterDist, free, blocked, plan: plan.ok && { nodes: plan.nodes, planBlocked, planLegs }, aboveWall });
    }

    // ------------------------------------------------------------------ I15 forced illegal route: lookahead replan, else hard collision
    {
      // (a) a bot whose planned leg was replaced by a straight line through the
      // north wall notices in the look-ahead, replans before touching, and
      // reaches its original interior goal through the real door.
      const { room, c, origin } = setupBase('collision_force', 'hut', 'int-hut-1');
      const base = origin.baseY, sx = -222.5, sz = -130;
      room.spawnBot({ name: 'Force', teamId: 'blue', position: [sx, terrain.sampleTerrain(sx, sz), sz], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      const rec = [...room.agents.bots.values()][0], p = rec.player; rec._extra.spawnedBy = c.id;
      const walk = commands.handleChatCommand(room, c, '/walkto ' + rec.id + ' -221 -135.6');
      // botWalkState() returns a cloned snapshot: mutate the live walker state
      // so the forced illegal leg is what the walker actually follows.
      const live0 = walk.ok ? room.agents.terrainWalker.paths.get(rec.id) : null;
      if (live0) { live0.gates = []; live0.gateCount = 0; live0.waypoints = [{ x: p.x, y: p.y, z: p.z, terrain: true }, { x: sx, y: base, z: -135.5 }]; live0.index = 1; live0.checkedWaypointIndex = -1; }
      let ticksA = 0;
      if (live0) ticksA = tickRoom(room, 500, 100, () => { const s = room.botWalkState(rec.id); return !(s.status === 'arrived' || s.status === 'failed'); });
      const stA = walk.ok ? room.botWalkState(rec.id) : null, evA = room.agents.events.map((e) => e.type);
      const aok = walk.ok && stA && stA.status === 'arrived' && Math.abs(p.y - base) < 1e-6 && Math.abs(p.x - stA.goal.x) < 1e-9 && evA.includes('nav:collision_ahead') && stA.collisionReplans >= 1 && stA.doorsOpened >= 1 && stA.collisionHits === 0 && ticksA < 500;

      // (b) same forced leg but look-ahead replans are exhausted: the body must
      // hit the wall head-on and be stopped (never penetrate); it then fails
      // collision_blocked rather than passing through.
      const s2 = setupBase('collision_hard', 'hut', 'int-hut-1');
      s2.room.spawnBot({ name: 'Force2', teamId: 'blue', position: [sx, terrain.sampleTerrain(sx, sz), sz], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      const rec2 = [...s2.room.agents.bots.values()][0], p2 = rec2.player; rec2._extra.spawnedBy = s2.c.id;
      const walk2 = commands.handleChatCommand(s2.room, s2.c, '/walkto ' + rec2.id + ' -221 -135.6');
      const live2 = walk2.ok ? s2.room.agents.terrainWalker.paths.get(rec2.id) : null;
      if (live2) { live2.gates = []; live2.gateCount = 0; live2.waypoints = [{ x: p2.x, y: p2.y, z: p2.z, terrain: true }, { x: sx, y: base, z: -135.5 }]; live2.index = 1; live2.checkedWaypointIndex = -1; live2.collisionReplans = 8; }
      let penTicks = 0, minZ = Infinity, ticksB = 0;
      if (live2) ticksB = tickRoom(s2.room, 300, 100, () => {
        const s = s2.room.botWalkState(rec2.id), w = s2.room.getNavWorld();
        if (w.resolveBody(p2.x, p2.z, p2.y, { radius: NWC.BOT_RADIUS - 0.01 }).hit) penTicks++;
        if (p2.z < minZ) minZ = p2.z;
        return !(s.status === 'arrived' || s.status === 'failed');
      });
      const stB = walk2.ok ? s2.room.botWalkState(rec2.id) : null;
      const evB = s2.room.agents.events.map((e) => e.type);
      // It slid around the outside corner (legitimately, never crossing a wall)
      // but must not be inside the hut interior — the straight leg was illegal.
      const insideHutB = Math.abs(p2.x + 221) < 1.5 && p2.z < -134.2 && p2.z > -136.9;
      const bok = walk2.ok && stB && stB.status === 'failed' && stB.reason === 'collision_blocked' && stB.collisionHits > 0 && penTicks === 0 && !insideHutB && stB.doorsOpened === 0;
      check('I15 forced illegal straight leg through the hut north wall (not the door): (a) with normal look-ahead the walker records nav:collision_ahead once, replans BEFORE touching (collisionHits 0), then opens the real door and arrives at its interior goal; (b) with look-ahead replan budget exhausted the body hits the wall head-on and slides around the OUTSIDE corner (penetration ticks ' + penTicks + ', final outside hut interior=' + !insideHutB + ', it never reaches the goal), opens no door and ends failed=collision_blocked after ' + ticksB + ' ticks — physically impossible to ghost through',
        aok && bok, { a: { ok: aok, ticksA, st: stA && { status: stA.status, reason: stA.reason, collisionReplans: stA.collisionReplans, collisionHits: stA.collisionHits, doorsOpened: stA.doorsOpened }, hasEvent: evA.includes('nav:collision_ahead') }, b: { ok: bok, ticksB, penTicks, insideHutB, minZ, st: stB && { status: stB.status, reason: stB.reason, collisionHits: stB.collisionHits, collisionReplans: stB.collisionReplans, doorsOpened: stB.doorsOpened }, hasEvent: evB.includes('nav:collision_blocked'), pos: [p2.x, p2.y, p2.z] } });
    }

    // ------------------------------------------------------------------ I16 /navmesh command: nearby-only point snapshot and toggling
    {
      const { room, c } = setupBase('navmesh_cmd', 'tower', 'tower1');
      const w = room.getNavWorld(), total = w._getContext(null, true).total;
      const r1 = commands.handleChatCommand(room, c, '/navmesh');
      const m1 = c.sent.filter((m) => m.t === 'navmesh').pop();
      let farMax = 0; const cats = new Set();
      if (m1 && Array.isArray(m1.nodes)) for (let i = 0; i < m1.nodes.length; i += 4) {
        const d = Math.hypot(m1.nodes[i] - c.player.x, m1.nodes[i + 2] - c.player.z); if (d > farMax) farMax = d; cats.add(m1.nodes[i + 3]);
      }
      const n1 = m1 && m1.nodes ? m1.nodes.length / 4 : 0;
      const r2 = commands.handleChatCommand(room, c, '/navmesh off');
      const m2 = c.sent.filter((m) => m.t === 'navmesh').pop();
      const offNow = c._navMeshOn === false;
      const r3 = commands.handleChatCommand(room, c, '/navmesh on 8');
      const m3 = c.sent.filter((m) => m.t === 'navmesh').pop();
      let farMax8 = 0; if (m3 && m3.nodes) for (let i = 0; i < m3.nodes.length; i += 4) farMax8 = Math.max(farMax8, Math.hypot(m3.nodes[i] - c.player.x, m3.nodes[i + 2] - c.player.z));
      const n3 = m3 && m3.nodes ? m3.nodes.length / 4 : 0;
      // walking >3.5 m away while ON re-sends a fresh nearby window (throttled)
      const navMsgCount0 = c.sent.filter((m) => m.t === 'navmesh').length, oldFx = c._navMeshFocusX;
      c.player.x += 6; tickRoom(room, 10, 100);
      const autoMsg = c.sent.filter((m) => m.t === 'navmesh').slice(navMsgCount0).pop();
      const autoRefreshed = !!autoMsg && autoMsg.on === true && Math.abs(c._navMeshFocusX - c.player.x) < 1e-9 && Math.abs(c._navMeshFocusX - oldFx) > 5;
      const r4 = commands.handleChatCommand(room, c, '/navmesh on 500');
      const r5 = commands.handleChatCommand(room, c, '/navmesh bogus');
      check('I16 /navmesh toggle + nearby-only point snapshot: first /navmesh sends {t:"navmesh",on:true} with ' + n1 + ' points inside the default 12 m window around the player (tower1 whole ctx ' + total + ' nodes — only ' + (100 * n1 / total).toFixed(1) + '% sent, max distance ' + farMax.toFixed(2) + ' m), categories include terrain green(0) and storey 0..3; /navmesh off sends {on:false}; /navmesh on 8 shrinks it to ' + n3 + ' points (max dist ' + farMax8.toFixed(2) + ' m); radius 500 and unknown tokens are refused cleanly. This is a renderable nearby-node window, not the whole mesh',
        r1.ok === true && r1.on === true && m1 && m1.on === true && n1 > 1000 && n1 < total * 0.6 && farMax <= 12 + 0.02 && cats.has(0) && cats.has(1) && cats.has(2) && cats.has(3) &&
        r2.ok === true && r2.on === false && m2 && m2.on === false && offNow && r3.ok === true && m3 && m3.on === true && n3 < n1 && n3 > 100 && farMax8 <= 8 + 0.02 && autoRefreshed && r4.ok === false && r4.reason === 'bad_radius' && r5.ok === false && r5.reason === 'usage',
        (() => { const p1 = { r1ok: r1.ok === true, r1on: r1.on === true, m1on: !!(m1 && m1.on === true), n1min: n1 > 1000, n1frac: n1 < total * 0.6, farMax: farMax <= 12 + 0.02, cats: cats.has(0) && cats.has(1) && cats.has(2) && cats.has(3), r2: r2.ok === true && r2.on === false, m2: !!(m2 && m2.on === false), onOff: c._navMeshOn === false ? 'off?' : 'on?' };
          return { parts1: p1, r1on: r1.on, m1on: m1 && m1.on, total, n1, farMax, cats: [...cats], r2on: r2.on, m2on: m2 && m2.on, r3on: r3.on, m3on: m3 && m3.on, n3, n1gt: n3 < n1, n3gt: n3 > 100, farMax8, autoRefreshed, r3ok: r3.ok === true, r4ok: r4.ok === false, r4reason: r4.reason === 'bad_radius', r5ok: r5.ok === false, r5reason: r5.reason === 'usage' }; })());
    }

    // ------------------------------------------------------------------ I17 gravity: floor removed under a standing bot
    {
      const { room, c, origin, install } = setupBase('gravity_floor', 'townhouse', 'townhouse7');
      const base = origin.baseY;
      const upperPart = install.blueprint.parts.find((q) => q.slabRole === 'floor' && q.storey === 1);
      const upperBuild = [...room.world.builds.values()].find((q) => q.nid === upperPart.nid);
      const gx = upperBuild.d.cx, gz = upperBuild.d.cz;
      room.spawnBot({ name: 'TopFloor', teamId: 'blue', position: [-221, terrain.sampleTerrain(-221, -129), -129], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      const rec = [...room.agents.bots.values()][0], p = rec.player;
      rec._extra.spawnedBy = c.id;
      const walk = commands.handleChatCommand(room, c, '/walkto ' + rec.id + ' ' + gx + ' ' + gz + ' 1');
      let upTicks = 0;
      if (walk.ok) tickRoom(room, 400, 100, (i) => { upTicks = i + 1; const st = room.botWalkState(rec.id); return !(st.status === 'arrived' || st.status === 'failed'); });
      const stUp = room.botWalkState(rec.id);
      const upperY = p.y;
      const w0 = room.getNavWorld();
      const supportBefore = w0.supportAtOrBelow(p.x, p.z, p.y + 0.6);
      const lowerSupport = w0.supportAtOrBelow(p.x, p.z, p.y - 0.1);
      const floors = [...room.world.builds.values()].filter((q) => (q.type === 'floor_sq' || q.type === 'floor_tri') && Math.abs(Number(q.d.top) - p.y) < 0.05 && pointInPoly(p.x, p.z, q.d.poly || []));
      for (const f of floors) room.handleOp(c, { op: 'build:remove', uid: f.uid });
      const w1 = room.getNavWorld();
      const supportAfter = w1.supportAtOrBelow(p.x, p.z, p.y + 0.6);
      const y0 = p.y;
      tickRoom(room, 1, 100);
      const firstDrop = y0 - p.y, vy1 = rec._vy, firstGround = p.onGround;
      const stateMsg = c.sent.filter((m) => m.t === 'player:state' && m.state && m.state.id === rec.id).pop();
      const drops = [firstDrop];
      let ticks = 1, maxDrop = firstDrop, landed = p.onGround === true;
      while (!landed && ticks < 30) {
        const beforeY = p.y;
        tickRoom(room, 1, 100); ticks++;
        const drop = beforeY - p.y; drops.push(drop); if (drop > maxDrop) maxDrop = drop;
        landed = p.onGround === true;
      }
      const landedY = p.y;
      tickRoom(room, 3, 100);
      const restY = p.y, restGround = p.onGround;
      const airStates = c.sent.filter((m) => m.t === 'player:state' && m.state && m.state.id === rec.id && m.state.onGround === false).map((m) => m.state.y);
      const airReplicated = airStates.length >= 3 && airStates.every((y, i) => i === 0 || y < airStates[i - 1]);
      const ev = room.agents.events.filter((e) => e.type === 'nav:gravity_fall_started' || e.type === 'nav:gravity_landed');
      const gs = ev.find((e) => e.type === 'nav:gravity_fall_started' && e.botId === rec.id);
      const gl = ev.find((e) => e.type === 'nav:gravity_landed' && e.botId === rec.id);
      const ok17 = walk.ok === true && stUp && stUp.status === 'arrived' && Math.abs(upperY - (base + 3)) < 1e-6 &&
        Math.abs(supportBefore - upperY) < 1e-6 && lowerSupport !== null && Math.abs(lowerSupport - base) < 1e-6 &&
        floors.length === 1 && supportAfter !== null && Math.abs(supportAfter - lowerSupport) < 1e-6 &&
        firstGround === false && Math.abs(firstDrop - 0.25) < 1e-6 && Math.abs(vy1 + 2.5) < 1e-6 &&
        drops.length >= 3 && Math.abs(drops[1] - 0.5) < 1e-6 && stateMsg && stateMsg.state.onGround === false &&
        airReplicated &&
        landed && Math.abs(landedY - lowerSupport) < 1e-6 && ticks === 5 && maxDrop <= 1.000001 &&
        Math.abs(restY - lowerSupport) < 1e-7 && restGround === true && rec._vy === 0 &&
        gs && Math.abs(gs.fromY - upperY) < 1e-6 && gl && Math.abs(gl.fromY - upperY) < 1e-6 && Math.abs(gl.y - lowerSupport) < 1e-6;
      check('I17 bot gravity after a real build:remove of the storey-1 floor under a standing townhouse bot: supportAtOrBelow falls from the upper floor to storey 0 (base ' + base.toFixed(2) + '), tick 1 starts the fall at rest — GRAVITY=25 shared with the player gives drop 0.25 m and vy=-2.5 at 100 ms, tick 2 drops 0.50 m — and the bot lands on the real lower floor after ' + ticks + ' ticks (sample drops ' + drops.map((d) => d.toFixed(2)).join(', ') + '), not at its old height; 3 further ticks stay there onGround=true with vy=0. Physics starts via build:remove; ' + airStates.length + ' airborne player:state broadcasts carry onGround=false and successively lower y (every fall tick is replicated)',
        ok17, { upTicks, upperY, base, supportBefore, lowerSupport, supportAfter, floors: floors.map((f) => f.uid), drops, ticks, landedY, restY, restGround, firstGround, airStates, stateOnGround: stateMsg && stateMsg.state.onGround, firstEvent: gs && { fromY: gs.fromY }, landedEvent: gl && { fromY: gl.fromY, y: gl.y } });
    }

    // ------------------------------------------------------------------ I18 gravity during an active /walkto: pause, land, replan, arrive
    {
      const { room, c, origin, install } = setupBase('gravity_walking', 'townhouse', 'townhouse7');
      const base = origin.baseY;
      const upperPart = install.blueprint.parts.find((q) => q.slabRole === 'floor' && q.storey === 1);
      const ub = [...room.world.builds.values()].find((q) => q.nid === upperPart.nid);
      room.spawnBot({ name: 'Faller', teamId: 'blue', position: [-221, terrain.sampleTerrain(-221, -129), -129], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      const rec = [...room.agents.bots.values()][0], p = rec.player;
      rec._extra.spawnedBy = c.id;
      const up = commands.handleChatCommand(room, c, '/walkto ' + rec.id + ' ' + ub.d.cx + ' ' + ub.d.cz + ' 1');
      let upTicks = 0;
      if (up.ok) tickRoom(room, 400, 100, (i) => { upTicks = i + 1; const st = room.botWalkState(rec.id); return !(st.status === 'arrived' || st.status === 'failed'); });
      const stUp = room.botWalkState(rec.id);
      const upperY = p.y;
      const down = commands.handleChatCommand(room, c, '/walkto ' + rec.id + ' -221 -134 0');
      const floors = [...room.world.builds.values()].filter((q) => (q.type === 'floor_sq' || q.type === 'floor_tri') && Math.abs(Number(q.d.top) - p.y) < 0.05 && pointInPoly(p.x, p.z, q.d.poly || []));
      for (const f of floors) room.handleOp(c, { op: 'build:remove', uid: f.uid });
      tickRoom(room, 1, 100);
      const stMid = room.botWalkState(rec.id);
      const mid = { y: p.y, onGround: p.onGround, moving: p.moving, speed: p.speed, status: stMid.status, phase: stMid.phase };
      let fallTicks = 1, landedTick = 0;
      while (p.onGround !== true && fallTicks < 30) { tickRoom(room, 1, 100); fallTicks++; if (p.onGround) landedTick = fallTicks; }
      let afterTicks = 0;
      if (p.onGround) tickRoom(room, 600, 100, (i) => { afterTicks = i + 1; const st = room.botWalkState(rec.id); return !(st.status === 'arrived' || st.status === 'failed'); });
      const st = room.botWalkState(rec.id);
      const ev = room.agents.events;
      const fallStartIdx = ev.findIndex((e) => e.type === 'nav:gravity_fall_started' && e.botId === rec.id);
      const landedIdx = ev.findIndex((e) => e.type === 'nav:gravity_landed' && e.botId === rec.id);
      const replanIdx = ev.findIndex((e, i) => i > landedIdx && landedIdx >= 0 && e.type === 'nav:terrain_replanned' && e.botId === rec.id && e.reason === 'structure_changed');
      const failedEv = ev.some((e) => e.type === 'nav:terrain_failed' && e.botId === rec.id);
      const ok18 = up.ok === true && stUp && stUp.status === 'arrived' && down.ok === true && down.goal.level === 0 && floors.length === 1 &&
        mid.onGround === false && mid.moving === false && mid.speed === 0 && Math.abs(mid.y - (upperY - 0.25)) < 1e-6 && mid.status === 'following' &&
        landedTick > 0 && fallTicks === 5 && replanIdx > landedIdx && fallStartIdx >= 0 && st && st.status === 'arrived' && st.replans >= 1 &&
        Math.abs(p.y - down.goal.y) < 1e-6 && p.y < base - 0.05 && failedEv === false;
      check('I18 gravity while a /walkto is active: after arriving on storey 1 the bot is told to walk to the ground outside; its floor is removed via build:remove. Tick 1 pauses the walker mid-flight (still following, moving=false, onGround=false, y dropped 0.25 m), the gravity pass lands it on storey 0 after ' + fallTicks + ' ticks, then the structure_changed replan runs AFTER the landing and the same walk arrives at its lower ground goal (' + p.y.toFixed(2) + ', ' + afterTicks + ' more ticks, replans ' + st.replans + ') — no failed walk and no hovering at the old floor',
        ok18, { upTicks, upperY, base, down: down.ok ? { goal: down.goal } : down.reason, floors: floors.length, mid, fallTicks, landedTick, afterTicks, st: st && { status: st.status, reason: st.reason, replans: st.replans, goal: st.goal }, final: [p.x, p.y, p.z], eventOrder: { fallStartIdx, landedIdx, replanIdx }, failedEv });
    }
  } catch (e) { check('probe completed without unexpected exception', false, e && e.stack || String(e)); }
  for (const r of rooms) { try { clearInterval(r.timer); } catch (e) {} }
  const failed = checks.filter((x) => !x).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
