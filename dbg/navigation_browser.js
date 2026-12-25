'use strict';
// Phase 3 real-browser proof: a bot plans through a server-baked polygon nav
// mesh of Dust's actual terrain around the spawn clearing and walks around
// two real deterministic trees. Self-hosts an isolated no-disk server on an
// ephemeral port. Run: node dbg/navigation_browser.js
// Optional evidence: $env:SHOT='1'; node dbg/navigation_browser.js
const path = require('path');
const { createDustServer } = require('../server.js');
const terrain = require('../shared/terrain-height.js');
const { NavigationMesh, closestOnSegment } = require('../server/agents/navigation.js');
const puppeteer = require('./virtual_input.js');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitUntil(fn, ms, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < ms) { if (fn()) return true; await sleep(15); }
  throw new Error('timed out waiting for ' + label);
}
const checks = [];
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2400); } catch (e) { return String(detail); } })()));
}
const pointSegDist = (p, a, b) => { const q = closestOnSegment(p, a, b); return Math.hypot(p.x - q.x, p.z - q.z); };

(async () => {
  let server = null, browser = null;
  try {
    server = createDustServer({ persistence: false });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    const roomName = 'navbr_' + Date.now();
    await page.goto('http://127.0.0.1:' + server.address().port + '/index.html?room=' + roomName + '&name=Observer', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && __island.multiplayer && __island.multiplayer.online && __island.vitals', { timeout: 75000 });
    await sleep(300);
    const ev = (fn, arg) => page.evaluate(fn, arg);
    const room = server.dustRooms.get(roomName);
    await ev(() => { const o = document.getElementById('overlay'); if (o) o.style.display = 'none'; });
    const world0 = await ev(() => {
      const I = __island, spawn = I.player.pos.toArray();
      const bounds = { minX: 190, maxX: 216, minZ: 106, maxZ: 128 };
      const trees = I.trees.filter((t) => t.state === 'alive' && t.base.x > bounds.minX && t.base.x < bounds.maxX && t.base.z > bounds.minZ && t.base.z < bounds.maxZ)
        .map((t) => ({ id: 'tree-' + t.netIndex, index: t.netIndex, x: t.base.x, z: t.base.z, radius: t.col.r, scale: t.scale, species: t.sp }));
      return { spawn, bounds, trees, terrainLoaded: !!globalThis.DustTerrain,
        terrainImpl: globalThis.DustTerrain && globalThis.DustTerrain.SEGMENTS, treeCount: I.trees.length,
        samples: [[210.62, 115.06], [197.31, 123.88], [191.65, 118.75], [205, 110], [133, 73], [-100, 100], [500, -300]].map(([x, z]) => ({ x, z, y: I.sampleTerrain(x, z) })) };
    });
    let maxTerrainDiff = 0;
    for (const s of world0.samples) maxTerrainDiff = Math.max(maxTerrainDiff, Math.abs(terrain.sampleTerrain(s.x, s.z) - s.y));
    check('the live browser terrain mesh uses the shared deterministic height field and Node sampleTerrain matches every compared world height exactly',
      world0.terrainLoaded && world0.terrainImpl === 320 && maxTerrainDiff === 0 && world0.treeCount > 1000, { terrainLoaded: world0.terrainLoaded, maxTerrainDiff, trees: world0.treeCount, samples: world0.samples });
    check('two real deterministic trees (collider circles from the rendered world) exist inside the small navigation arena around spawn',
      world0.trees.length >= 2 && world0.trees.every((t) => t.radius > 1 && t.index >= 0), world0.trees);

    const start = { x: 210.5, z: 117 }; start.y = terrain.sampleTerrain(start.x, start.z);
    const nearest = world0.trees.slice().sort((a, b) => Math.hypot(a.x - start.x, a.z - start.z) - Math.hypot(b.x - start.x, b.z - start.z))[0];
    let dx = nearest.x - start.x, dz = nearest.z - start.z; const len = Math.hypot(dx, dz); dx /= len; dz /= len;
    const goal = { x: nearest.x + dx * (nearest.radius + 3), z: nearest.z + dz * (nearest.radius + 3) }; goal.y = terrain.sampleTerrain(goal.x, goal.z);
    const obstacles = world0.trees.map((t) => ({ id: t.id, x: t.x, z: t.z, radius: t.radius }));
    const nav = room.enableNavigation({ bounds: world0.bounds, cell: 1, heightAt: terrain.sampleTerrain, obstacles, agentRadius: 0.36, maxSlope: 1.0 });
    const mesh = nav.mesh;
    const bare = new NavigationMesh({ bounds: world0.bounds, cell: 1, heightAt: terrain.sampleTerrain, obstacles: [], agentRadius: 0.36, maxSlope: 1.0 });
    const planWith = mesh.findPath(start, goal, { actorId: 'pathfinder' });
    const planBare = bare.findPath(start, goal, { actorId: 'pathfinder' });
    const lineHitsTree = pointSegDist({ x: nearest.x, z: nearest.z }, start, goal) < nearest.radius;
    let minTreeClear = Infinity;
    if (planWith.ok) for (let i = 0; i < planWith.waypoints.length - 1; i++) {
      const a = planWith.waypoints[i], b = planWith.waypoints[i + 1];
      for (let k = 0; k <= 100; k++) {
        const t = k / 100, q = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
        for (const o of obstacles) minTreeClear = Math.min(minTreeClear, Math.hypot(q.x - o.x, q.z - o.z) - o.radius);
      }
    }
    const slopes = mesh.polygons.map((p) => p.slope);
    check('Server bakes the real sloping island terrain (Float32-sample parity) into a walkable polygon mesh, carving the actual tree circles out of the floor',
      mesh.polygons.length > 700 && bare.polygons.length > mesh.polygons.length && mesh.polygons.every((p) => p.grade === 'walk') && Math.min(...slopes) > 0.1 && Math.max(...slopes) < 1.0 && mesh.obstacles.length === obstacles.length &&
      world0.trees.every((t) => mesh.polygons.every((p) => p.vertices.every((v) => Math.hypot(v.x - t.x, v.z - t.z) >= t.radius + mesh.agentRadius * 0.85 - 1e-9))),
      { polygons: mesh.polygons.length, bare: bare.polygons.length, slope: [Math.min(...slopes), Math.max(...slopes)], near: nearest });
    check('A straight browser-world route to the far side would hit the real nearest tree, while polygon A* + funnel detours around its collider with body clearance and uses non-trivial real terrain heights',
      lineHitsTree && planWith.ok && planWith.corners >= 3 && minTreeClear >= mesh.agentRadius && planWith.waypoints.length >= 5 &&
      planWith.waypoints.some((q, i) => i > 0 && i < planWith.waypoints.length - 1 && Math.abs(q.y - start.y) > 0.3) && planBare.ok && planBare.corners < planWith.corners,
      { nearest, start, goal, lineHitsTree, minTreeClear, with: { corners: planWith.corners, cost: planWith.cost, wp: planWith.waypoints }, bare: { corners: planBare.corners, wp: planBare.waypoints } });

    room.spawnBot({ id: 'bot-pathfinder', name: 'Pathfinder', teamId: 'blue', position: [start.x, start.y, start.z], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
    const rec = room.agents.get('bot-pathfinder'), p = rec.player;
    // Task-4 sprint baseline: bots sprint at hunger >20%. This probe asserts
    // the original walking-speed step bound (<= 2.6 m/s * observation dt) and
    // a >=20-sample route, so pin this fixture's bot to exactly 20% hunger
    // (at the threshold => walks its requested 2.6 m/s base pace). Sprinting
    // is covered by dbg/bot_sprint_unit.js.
    p.hunger = 20;
    await page.waitForFunction(() => { const r = __island.multiplayer.remotePlayers.find((q) => q.id === 'bot-pathfinder'); return !!(r && r.ready && r.isBot && r.avatarVisible); }, { timeout: 6000 });
    const look = async () => ev((id) => {
      const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.id === id); if (!r) return;
      I.camera.updateMatrixWorld(true); const c = I.camera.position, target = [r.x, r.y + 1.15, r.z];
      const dx = target[0] - c.x, dy = target[1] - c.y, dz = target[2] - c.z;
      I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); I.tick(0.001); I.multiplayer.syncNow();
    }, 'bot-pathfinder');
    await look(); await sleep(250);
    const started = Date.now();
    const request = room.botNavigateTo('bot-pathfinder', { x: goal.x, z: goal.z }, { speed: 2.6 });
    check('Room.botNavigateTo plans the route for the real replicated bot and starts normal path following; the observer human has not moved',
      request.ok && request.status === 'following' && request.waypoints.length === planWith.waypoints.length && near(rec.player.x, start.x) && near(rec.player.z, start.z) && await ev(() => __island.multiplayer.remotePlayers.some((r) => r.id === 'bot-pathfinder' && r.isBot)), request);
    const observations = [];
    let screenshotDone = false;
    while (nav.isNavigating('bot-pathfinder') && Date.now() - started < 16000) {
      const remote = await ev((id) => { const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.id === id); return r ? { x: r.x, y: r.y, z: r.z, ready: r.ready, visible: r.avatarVisible, moving: r.target && r.target.moving, speed: r.target && r.target.speed, tool: r.target && r.target.tool, animation: r.animation ? { moving: r.animation.moving, movingBlend: r.animation.movingBlend } : null } : null; }, 'bot-pathfinder');
      observations.push({ t: Date.now() - started, server: { x: p.x, y: p.y, z: p.z, moving: p.moving, speed: p.speed, yaw: p.yaw }, remote });
      if (!screenshotDone && p.x < 207.6) {
        screenshotDone = true;
        await look(); await sleep(120);
        if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'agents_phase3_tree_detour.png') });
      }
      await sleep(95);
    }
    const arrived = await waitUntil(() => !nav.isNavigating('bot-pathfinder'), 2500, 'navigation finish').then(() => true).catch(() => false);
    await sleep(500); await look(); await sleep(140);
    const finalRemote = await ev((id) => { const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.id === id); return r ? { x: r.x, y: r.y, z: r.z, ready: r.ready, visible: r.avatarVisible, moving: r.target && r.target.moving, speed: r.target && r.target.speed, tool: r.target && r.target.tool, animationMoving: r.animation && r.animation.moving, ndc: (() => { const V = r.model.position.clone(); V.y += 1; V.project(I.camera); return [V.x, V.y, V.z]; })() } : null; }, 'bot-pathfinder');
    const navState = nav.get('bot-pathfinder');
    let minObservedClear = Infinity, serverMaxYerr = 0, remoteLagMax = 0, serverMoved = 0, remoteMoved = 0, remoteMovingSamples = 0, remoteMinY = Infinity, remoteMaxY = -Infinity;
    let lastS = observations[0].server, lastR = observations[0].remote;
    for (let i = 0; i < observations.length; i++) {
      const o = observations[i], s = o.server, r = o.remote;
      for (const ob of obstacles) minObservedClear = Math.min(minObservedClear, Math.hypot(s.x - ob.x, s.z - ob.z) - ob.radius);
      serverMaxYerr = Math.max(serverMaxYerr, Math.abs(s.y - terrain.sampleTerrain(s.x, s.z)));
      if (r) { remoteMinY = Math.min(remoteMinY, r.y); remoteMaxY = Math.max(remoteMaxY, r.y); remoteLagMax = Math.max(remoteLagMax, Math.hypot(r.x - s.x, r.z - s.z)); if (r.moving) remoteMovingSamples++; }
      if (i) { serverMoved += Math.hypot(s.x - lastS.x, s.z - lastS.z); if (r && lastR) remoteMoved += Math.hypot(r.x - lastR.x, r.z - lastR.z); }
      lastS = s; lastR = r;
    }
    check('the real 20 Hz Room clock moved the bot along many observed points with bounded path step length, exact terrain height every sample, and real clearance around both trees',
      navState.status === 'arrived' && arrived && observations.length >= 20 && serverMoved > 20 && serverMaxYerr < 1e-9 && minObservedClear >= mesh.agentRadius - 1e-6 &&
      observations.every((o, i) => i === 0 || Math.hypot(o.server.x - observations[i - 1].server.x, o.server.z - observations[i - 1].server.z) <= 2.6 * ((o.t - observations[i - 1].t) / 1000) + 0.14) &&
      nav.stats.arrived === 1 && near(p.x, goal.x, 0.02) && near(p.z, goal.z, 0.02) && Math.abs(p.y - goal.y) < 1e-9 && !p.moving && p.speed === 0,
      { observations: observations.length, serverMoved, serverMaxYerr, minObservedClear, final: { x: p.x, y: p.y, z: p.z, goal }, state: navState, dtms: observations.map((o) => o.t).slice(0, 8) });
    check('the real browser interpolates the remote avatar along the terrain: many moving samples, varying elevation on the real slope, low lag, and a visible final pose at the goal height',
      observations.length >= 20 && remoteMovingSamples >= Math.floor(observations.length * 0.5) && remoteMoved > 20 && remoteLagMax < 2 && remoteMaxY - remoteMinY > 0.4 &&
      finalRemote && finalRemote.visible && finalRemote.ready && !finalRemote.moving && finalRemote.speed === 0 && finalRemote.tool === 'axe' &&
      Math.hypot(finalRemote.x - goal.x, finalRemote.z - goal.z) < 0.08 && Math.abs(finalRemote.y - goal.y) < 0.08 && finalRemote.ndc.every((v) => Math.abs(v) <= 1),
      { samples: observations.length, remoteMovingSamples, remoteMoved, remoteLagMax, remoteMinY, remoteMaxY, finalRemote, goal });
    check('the observer client stayed live with zero console/page errors; no synthetic client or browser input drove the bot',
      errs.length === 0 && (await ev(() => __island.vitals.health)) === 100 && observations.every((o) => o.remote && o.remote.ready), errs.slice(0, 8));
  } catch (e) {
    check('probe completed without an unexpected exception', false, e && e.stack || String(e));
  } finally {
    if (browser) { try { await browser.close(); } catch (e) { /* ignore */ } }
    if (server && server.listening) await new Promise((resolve) => server.close(resolve));
  }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
