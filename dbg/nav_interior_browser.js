'use strict';
// Real-Edge navigation slice 2 browser probe (not part of the fast unit sweep).
// A served game page types the real chat commands:
//   A) /basegen hut -> /spawnbot Walker outside -> aim through the doorway and
//      /walkto. The bot must walk to the real closed door, open it through the
//      authoritative open_door timed action, cross onto the raised foundation
//      at floor height and close the door behind; the client must show the
//      replicated bot inside at floor height.
//   B) /basegen townhouse townhouse7 -> /spawnbot outside -> explicit
//      `/walkto <bot> -221 -138.5 1` (storey 1). The bot must pass both real
//      airlock doors, climb the real U staircase and arrive on the upper floor
//      at base+3, with both doors closed again.
//   C) /basegen tower tower1 (rotated -45°, 3 storeys, two staircases) ->
//      /spawnbot outside -> `/walkto <bot> <upper floor> 2`: climbs both real
//      staircases through the seam-bridged stair-top/exit-tile gaps and
//      arrives at base+6 without a vertical jump.
// Zero page errors. Run: node dbg/nav_interior_browser.js
const { createDustServer } = require('../server.js');
const terrain = require('../shared/terrain-height.js');
const { pointInPoly } = require('../server/agents/nav-world');
const blueprints = require('../server/base-blueprints');
const puppeteer = require('../dbg/virtual_input.js');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, eps) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;

(async () => {
  let server = null, browser = null;
  const summary = [];
  let ok = true;
  try {
    server = createDustServer({ persistence: false });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const port = server.address().port;
    // The townhouse blueprint's required deployable count now includes the
    // per-member sleeping bags / protection added with bot construction parity
    // (it was hard-coded as 4 here). Derive it from the same generator the
    // server's /basegen uses so this probe tracks the canonical blueprint.
    const TOWN_DEPLOYS = blueprints.generateBlueprint({ style: 'townhouse', seed: 'townhouse7' }).slots.filter((s) => s.required).length;

    async function openRoom(tag, who) {
      const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
      const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
      const roomName = 'navint_' + tag + '_' + Date.now();
      await page.goto('http://127.0.0.1:' + port + '/index.html?room=' + roomName + '&name=' + who, { waitUntil: 'domcontentloaded', timeout: 180000 });
      await page.waitForFunction('window.__island && __island.multiplayer && __island.multiplayer.online === true && __island.chat && __island.build && __island.deploy && __island.vitals', { timeout: 90000 });
      await page.evaluate(() => { const o = document.getElementById('overlay'); if (o) o.style.display = 'none'; });
      await page.bringToFront(); await page.mouse.click(640, 360); await sleep(400);
      return { page, errs, room: server.dustRooms.get(roomName) };
    }
    async function aimAt(page, tx, tz, ty) {
      const hit = await page.evaluate(async ({ tx, tz, ty }) => {
        const I = __island; const gy = ty === undefined ? I.groundAt(tx, tz) : ty, c = I.camera.position, dx = tx - c.x, dy = gy - c.y, dz = tz - c.z;
        I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); I.tick(0.01); I.camera.updateMatrixWorld(true); I.multiplayer.syncNow();
        await new Promise((r) => setTimeout(r, 260));
        return { x: tx, y: gy, z: tz, eye: [c.x, c.y, c.z] };
      }, { tx, tz, ty });
      return hit;
    }
    async function say(page, text) { await page.keyboard.press('KeyT'); await sleep(200); await page.keyboard.type(text); await sleep(120); await page.keyboard.press('Enter'); }
    async function waitFor(fn, ms, step = 100) { for (let waited = 0; waited < ms; waited += step) { if (await fn()) return true; await sleep(step); } return false; }

    // ---------------------------------------------------------------- A: hut
    {
      const { page, errs, room } = await openRoom('hut', 'NavInteriorTester');
      await page.evaluate(async () => { const I = __island; I.warp(-221, -128); I.tick(0.01); I.multiplayer.syncNow(); await new Promise((r) => setTimeout(r, 280)); });
      await aimAt(page, -221, -134);
      await say(page, '/basegen hut navhut');
      const made = await waitFor(() => room.baseBlueprints.length === 1 && room.world.builds.size === 6 && room.world.deployables.size === 3, 12000);
      await sleep(800);
      const base = room.baseBlueprints[0].origin.baseY, door = [...room.world.deployables.values()].find((d) => d.type === 'door');
      const rendered = await page.evaluate(() => ({ pieces: __island.build.pieces.length, doors: __island.deploy.placed.filter((d) => d.type === 'door').map((d) => ({ open: d.open, x: d.x, z: d.z })) }));
      await aimAt(page, -221, -130);
      await say(page, '/spawnbot Walker');
      const spawned = await waitFor(() => room.agents.bots.size === 1, 8000);
      const bot = [...room.agents.bots.values()][0], p = bot ? bot.player : null;
      // Walk the human camera a little closer to the hut (as a player would)
      // so the crosshair has a clear sight-line through the doorway to the
      // visible interior floor at (-221, base, -135.6).
      await page.evaluate(async () => { const I = __island; I.warp(-221, -131); I.tick(0.01); I.multiplayer.syncNow(); await new Promise((r) => setTimeout(r, 300)); });
      // Aim at the visible ground-floor surface through the real doorway (the
      // crosshair is on the foundation top, below the 2.1 m door header).
      await aimAt(page, -221, -135.6, base);
      const aimHit = await page.evaluate(() => { const h = screenToWalkSurface(window.innerWidth / 2, window.innerHeight / 2); return h ? { x: h.x, y: h.y, z: h.z } : null; });
      await say(page, '/walkto');
      const started = await waitFor(() => { const st = room.botWalkState(bot.id); return !!st && (st.status === 'following' || st.status === 'failed'); }, 2500);
      if (!started) {
        const chatTail = await page.evaluate(() => __island.chat.messages.slice(-3).map((m) => m.text));
        const cmdEvts = room.agents.events.filter((e) => /^command:/.test(e.type)).slice(-3);
        const pstate = await page.evaluate(() => ({ yaw: __island.yaw, pitch: __island.player.pos.toArray() }));
        console.log('hut walkto not started', JSON.stringify({ aimHit, chatTail, cmdEvts, pstate, botPos: [p.x, p.y, p.z] }));
      }
      const st0 = room.botWalkState(bot.id);
      if (st0 && st0.status === 'failed') {
        const goalSpec = { x: aimHit.x, z: aimHit.z, y: aimHit.y };
        const noOv = room.getNavWorld().findPath({ x: p.x, y: p.y, z: p.z }, goalSpec, { botId: bot.id, overlay: null });
        const withOv = room.getNavWorld().findPath({ x: p.x, y: p.y, z: p.z }, goalSpec, { botId: bot.id, overlay: room.getTerrainObstacleOverlay() });
        console.log('hut walk failed diagnostics', JSON.stringify({ reason: st0.reason, noOv: { ok: noOv.ok, reason: noOv.reason, expanded: noOv.expanded }, withOv: { ok: withOv.ok, reason: withOv.reason, expanded: withOv.expanded },
          cat: { rawCount: room.navObstacles.rawCount, rev: room.navObstacles.revision }, near: room.navObstacles.circles.filter((c) => Math.hypot(c.x + 221, c.z + 134) < 10).slice(0, 12) }));
      }
      const cmdEvt = room.agents.events.filter((e) => e.type === 'command:walkto').slice(-1)[0] || null;
      let arrived = false, sawOpen = false, sawClosed = false, sawOpening = false, crossing = null;
      for (let i = 0; i < 250 && !arrived; i++) {
        await sleep(100);
        const st = room.botWalkState(bot.id);
        if (!st) break;
        if (st.phase === 'await_door') sawOpening = true;
        if (door.data.open) sawOpen = true;
        if (sawOpen && !door.data.open) sawClosed = true;
        if (!crossing && p.z < -134.0 && p.z > -136 && p.y > base - 0.05) crossing = { open: door.data.open, x: p.x, y: p.y, z: p.z };
        arrived = st.status === 'arrived' || st.status === 'failed';
      }
      const st = room.botWalkState(bot.id);
      await sleep(700);
      const remote = await page.evaluate((id) => { const r = __island.multiplayer.remotePlayers.find((x) => x.botId === id || x.id === id); return r ? { x: r.x, y: r.y, z: r.z, alive: r.alive } : null; }, bot.id);
      // /navmesh through the real chat: a nearby-only THREE.Points overlay must
      // appear in the scene and disappear again on /navmesh off.
      await say(page, '/navmesh');
      let navState = null;
      for (let i = 0; i < 50 && !navState; i++) {
        await sleep(150);
        navState = await page.evaluate(() => {
          const o = __island.scene.getObjectByName('navmesh-debug-points'); if (!o) return null;
          const a = o.geometry.attributes.position, cam = __island.camera.position; let far = 0;
          for (let k = 0; k < a.count; k++) { const d = Math.hypot(a.getX(k) - cam.x, a.getZ(k) - cam.z); if (d > far) far = d; }
          return { count: a.count, far, size: o.material.size, depthTest: o.material.depthTest };
        });
      }
      await say(page, '/navmesh off');
      let navOff = false;
      for (let i = 0; i < 50 && !navOff; i++) { await sleep(100); navOff = await page.evaluate(() => !__island.scene.getObjectByName('navmesh-debug-points')); }
      const inHut = Math.abs(p.x + 221) < 1.5 && p.z < -134.25 && p.z > -137;
      const hutOk = made && spawned && started && st0 && st0.status === 'following' && st0.structureAware === true && st0.gateCount === 1 && st0.goal.level === 0 && Math.abs(st0.goal.y - base) < 1e-9 &&
        st && st.status === 'arrived' && Math.abs(p.y - base) < 1e-4 && inHut && Math.abs(p.x - st.goal.x) < 1e-6 && Math.abs(p.z - st.goal.z) < 1e-6 &&
        room.world.builds.size === 6 && rendered.pieces === 6 && rendered.doors.length === 1 && door.data.open === false && st.doorsOpened === 1 && st.doorsClosed === 1 && sawOpening && sawOpen && sawClosed && crossing && crossing.open === true &&
        remote && Math.abs(remote.y - base) < 1e-3 && Math.abs(remote.x - p.x) < 0.05 && Math.abs(remote.z - p.z) < 0.05 &&
        aimHit && Math.abs(aimHit.y - base) < 0.06 && Math.abs(aimHit.x + 221) < 0.7 && aimHit.z < -134.3 &&
        navState && navState.count > 500 && navState.count < 40000 && navState.far <= 13.5 && navState.depthTest === false && navOff &&
        cmdEvt && cmdEvt.structureAware === true && errs.length === 0;
      summary.push({ scenario: 'hut', ok: !!hutOk, made, spawned, status: st && st.status, reason: st && st.reason, pos: [p.x, p.y, p.z], baseY: base, goal: st && st.goal, gates: st && st.gateCount, opened: st && st.doorsOpened, closed: st && st.doorsClosed, sawOpening, sawOpen, sawClosed, crossing, aimHit, remote, navmesh: { on: navState, off: navOff }, errs: errs.slice(0, 4) });
      console.log('hut flow', JSON.stringify(summary[summary.length - 1]));
      ok = ok && !!hutOk;
      await page.close();
    }

    // ---------------------------------------------------- B: townhouse, storey 1
    {
      const { page, errs, room } = await openRoom('town', 'NavInteriorTesterB');
      await page.evaluate(async () => { const I = __island; I.warp(-221, -128); I.tick(0.01); I.multiplayer.syncNow(); await new Promise((r) => setTimeout(r, 280)); });
      await aimAt(page, -221, -134);
      await say(page, '/basegen townhouse townhouse7');
      const made = await waitFor(() => room.baseBlueprints.length === 1 && room.world.builds.size === 71 && room.world.deployables.size === TOWN_DEPLOYS, 15000);
      await sleep(900);
      const base = room.baseBlueprints[0].origin.baseY;
      const stairs = room.baseBlueprints[0].blueprint.parts.find((q) => q.role === 'stairs');
      await aimAt(page, -221, -130);
      await say(page, '/spawnbot Walker');
      const spawned = await waitFor(() => room.agents.bots.size === 1, 8000);
      const bot = [...room.agents.bots.values()][0], p = bot ? bot.player : null;
      await say(page, '/walkto ' + bot.id + ' -221 -138.5 1');
      const started = await waitFor(() => { const st = room.botWalkState(bot.id); return !!st && (st.status === 'following' || st.status === 'failed'); }, 6000);
      const st0 = room.botWalkState(bot.id);
      let arrived = false, maxRel = -Infinity, climbedAt = null;
      for (let i = 0; i < 320 && !arrived; i++) {
        await sleep(100);
        const st = room.botWalkState(bot.id); if (!st) break;
        const rel = p.y - base; if (rel > maxRel) maxRel = rel;
        if (!climbedAt && rel > 0.2) climbedAt = { rel, x: p.x, z: p.z, i };
        arrived = st.status === 'arrived' || st.status === 'failed';
      }
      const st = room.botWalkState(bot.id);
      await sleep(700);
      const remote = await page.evaluate((id) => { const r = __island.multiplayer.remotePlayers.find((x) => x.botId === id || x.id === id); return r ? { x: r.x, y: r.y, z: r.z } : null; }, bot.id);
      const doors = [...room.world.deployables.values()].filter((d) => d.type === 'door');
      const townOk = made && spawned && started && st0 && st0.status === 'following' && st0.structureAware === true && st0.gateCount === 2 && st0.goal.level === 1 && Math.abs(st0.goal.y - (base + 3)) < 1e-9 &&
        st && st.status === 'arrived' && Math.abs(p.y - (base + 3)) < 1e-4 && Math.abs(p.x + 221) < 1e-6 && Math.abs(p.z + 138.5) < 1e-6 &&
        st.doorsOpened === 2 && st.doorsClosed === 2 && doors.length === 2 && doors.every((d) => d.data.open === false) && stairs && stairs.type === 'u_stairs' &&
        maxRel >= 2.9 && maxRel <= 3.0001 && remote && Math.abs(remote.y - (base + 3)) < 1e-3 && errs.length === 0;
      summary.push({ scenario: 'townhouse-storey1', ok: !!townOk, made, spawned, status: st && st.status, reason: st && st.reason, pos: [p.x, p.y - base, p.z], baseY: base, goal: st && st.goal, gates: st && st.gateCount, opened: st && st.doorsOpened, closed: st && st.doorsClosed, maxRel, climbedAt, remote, errs: errs.slice(0, 4) });
      console.log('townhouse flow', JSON.stringify(summary[summary.length - 1]));
      ok = ok && !!townOk;
      await page.close();
    }

    // ---------------------------------------------------- C: rotated 3-storey tower, storey 2
    {
      const { page, errs, room } = await openRoom('tower', 'NavInteriorTesterC');
      await page.evaluate(async () => { const I = __island; I.warp(-221, -128); I.tick(0.01); I.multiplayer.syncNow(); await new Promise((r) => setTimeout(r, 280)); });
      await aimAt(page, -221, -134);
      await say(page, '/basegen tower tower1');
      const made = await waitFor(() => room.baseBlueprints.length === 1 && room.world.builds.size === 103, 18000);
      await sleep(1000);
      const install = room.baseBlueprints[0], base = install.origin.baseY;
      const part = install.blueprint.parts.find((q) => q.slabRole === 'floor' && q.storey === 2);
      const bld = [...room.world.builds.values()].find((q) => q.nid === part.nid);
      const gx = bld.d.cx, gz = bld.d.cz;
      await aimAt(page, -221, -130);
      await say(page, '/spawnbot Walker');
      const spawned = await waitFor(() => room.agents.bots.size === 1, 8000);
      const bot = [...room.agents.bots.values()][0], p = bot ? bot.player : null;
      // Task-4 sprint baseline: bots sprint at hunger >20%. This rotated
      // tower flow is the stair walk that asserts the original walking
      // vertical-step bound (maxDy < 0.6 per 100 ms poll and >=6 elevated
      // samples), so pin this Walker to exactly 20% hunger (threshold => walks
      // at base 3.2 m/s). The hut/townhouse/gravity flows keep default 100%
      // hunger and exercise doors/floors while sprinting; dedicated sprint
      // coverage is in dbg/bot_sprint_unit.js.
      p.hunger = 20;
      await say(page, '/walkto ' + bot.id + ' ' + gx.toFixed(3) + ' ' + gz.toFixed(3) + ' 2');
      const started = await waitFor(() => { const st = room.botWalkState(bot.id); return !!st && (st.status === 'following' || st.status === 'failed'); }, 6000);
      const st0 = room.botWalkState(bot.id);
      let arrived = false, maxRel = -Infinity, sawElevated = 0, lastY = p.y, maxDy = 0;
      for (let i = 0; i < 360 && !arrived; i++) {
        await sleep(100);
        const st = room.botWalkState(bot.id); if (!st) break;
        const rel = p.y - base; if (rel > maxRel) maxRel = rel;
        if (rel > 0.2 && rel < 5.9) sawElevated++;
        const dy = Math.abs(p.y - lastY); if (dy > maxDy) maxDy = dy; lastY = p.y;
        arrived = st.status === 'arrived' || st.status === 'failed';
      }
      const st = room.botWalkState(bot.id);
      await sleep(700);
      const remote = await page.evaluate((id) => { const r = __island.multiplayer.remotePlayers.find((x) => x.botId === id || x.id === id); return r ? { x: r.x, y: r.y, z: r.z } : null; }, bot.id);
      const doors = [...room.world.deployables.values()].filter((d) => d.type === 'door');
      const towerOk = made && spawned && started && st0 && st0.status === 'following' && st0.structureAware === true && st0.gateCount >= 1 && st0.goal.level === 2 && Math.abs(st0.goal.y - (base + 6)) < 1e-9 &&
        st && st.status === 'arrived' && Math.abs(p.y - (base + 6)) < 1e-4 && Math.abs(p.x - st.goal.x) < 1e-6 && Math.abs(p.z - st.goal.z) < 1e-6 && Math.abs(p.x - gx) < 1e-3 && Math.abs(p.z - gz) < 1e-3 &&
        st.doorsOpened >= 1 && st.doorsClosed === st.doorsOpened && doors.every((d) => d.data.open === false) && maxRel >= 5.9 && maxRel <= 6.0001 && sawElevated >= 6 && maxDy < 0.6 &&
        remote && Math.abs(remote.y - (base + 6)) < 1e-3 && errs.length === 0;
      const tparts = { made: !!made, spawned: !!spawned, started: !!started, st0following: !!(st0 && st0.status === 'following'), st0aware: !!(st0 && st0.structureAware === true), st0gates: st0 && st0.gateCount,
        st0level: st0 && st0.goal && st0.goal.level, st0y: st0 && st0.goal && Math.abs(st0.goal.y - (base + 6)), arrived: !!(st && st.status === 'arrived'),
        y: Math.abs(p.y - (base + 6)) < 1e-4, x: Math.abs(p.x - st.goal.x) < 1e-6 && Math.abs(p.x - gx) < 1e-3, z: Math.abs(p.z - st.goal.z) < 1e-6 && Math.abs(p.z - gz) < 1e-3, opened: st && st.doorsOpened,
        closedMatch: !!(st && st.doorsClosed === st.doorsOpened), doorsClosed: doors.every((d) => d.data.open === false),
        maxRel: maxRel >= 5.9 && maxRel <= 6.0001, elev: sawElevated >= 6, dy: maxDy < 0.6,
        remote: !!(remote && Math.abs(remote.y - (base + 6)) < 1e-3), errs: errs.length === 0 };
      summary.push({ scenario: 'tower-storey2', ok: !!towerOk, made, spawned, started, parts: tparts, status: st && st.status, reason: st && st.reason, pos: [p.x, p.y - base, p.z], baseY: base, goal: st && st.goal, gates: st && st.gateCount, opened: st && st.doorsOpened, closed: st && st.doorsClosed, maxRel, sawElevated, maxDy: +maxDy.toFixed(2), remote, errs: errs.slice(0, 4) });
      console.log('tower flow', JSON.stringify(summary[summary.length - 1]));
      ok = ok && !!towerOk;
      await page.close();
    }

    // ---------------------------------------------------- D: gravity after removing the floor under a standing bot
    {
      const { page, errs, room } = await openRoom('gravity', 'NavGravityTester');
      await page.evaluate(async () => { const I = __island; I.warp(-221, -128); I.tick(0.01); I.multiplayer.syncNow(); await new Promise((r) => setTimeout(r, 280)); });
      await aimAt(page, -221, -134);
      await say(page, '/basegen townhouse townhouse7');
      const made = await waitFor(() => room.baseBlueprints.length === 1 && room.world.builds.size === 71 && room.world.deployables.size === TOWN_DEPLOYS, 15000);
      await sleep(900);
      const install = room.baseBlueprints[0], base = install.origin.baseY;
      const part = install.blueprint.parts.find((q) => q.slabRole === 'floor' && q.storey === 1);
      const bld = [...room.world.builds.values()].find((q) => q.nid === part.nid);
      const gx = bld.d.cx, gz = bld.d.cz;
      await aimAt(page, -221, -130);
      await say(page, '/spawnbot Walker');
      const spawned = await waitFor(() => room.agents.bots.size === 1, 8000);
      const bot = [...room.agents.bots.values()][0], p = bot ? bot.player : null;
      await say(page, '/walkto ' + bot.id + ' ' + gx.toFixed(3) + ' ' + gz.toFixed(3) + ' 1');
      let arrived = false;
      for (let i = 0; i < 400 && !arrived; i++) { await sleep(100); const st = room.botWalkState(bot.id); arrived = !!st && (st.status === 'arrived' || st.status === 'failed'); }
      const stUp = room.botWalkState(bot.id);
      const upperY = p.y;
      const lowerY = room.getNavWorld().supportAtOrBelow(p.x, p.z, p.y - 0.1);
      const floor = [...room.world.builds.values()].find((q) => (q.type === 'floor_sq' || q.type === 'floor_tri') && Math.abs(Number(q.d.top) - p.y) < 0.05 && q.d.poly && pointInPoly(p.x, p.z, q.d.poly));
      const beforeRemote = await page.evaluate((id) => { const r = __island.multiplayer.remotePlayers.find((x) => x.botId === id || x.id === id); return r ? { x: r.x, y: r.y, z: r.z, targetY: r.target.y, onGround: r.target.onGround } : null; }, bot.id);
      // Real authoritative removal path (same op the client uses when it breaks a piece).
      const human = [...room.clients.values()][0];
      if (floor) room.handleOp(human, { op: 'build:remove', uid: floor.uid });
      let sawServerAir = false, sawServerDrop = false, sawClientAir = false, sawClientTargetDrop = false, midClient = null, ticks = 0;
      const samples = [];
      for (let i = 0; i < 50; i++) {
        await sleep(35);
        if (!p.onGround) sawServerAir = true;
        if (p.y < upperY - 0.01) sawServerDrop = true;
        const r = await page.evaluate((id) => { const q = __island.multiplayer.remotePlayers.find((x) => x.botId === id || x.id === id); return q ? { y: q.y, targetY: q.target.y, targetOnGround: q.target.onGround } : null; }, bot.id);
        samples.push({ i, serverY: p.y - upperY, serverGround: p.onGround, r });
        if (r && r.targetOnGround === false) sawClientAir = true;
        if (r && r.targetY < upperY - 0.01) sawClientTargetDrop = true;
        if (r && !midClient && r.targetOnGround === false && r.targetY < upperY - 0.2) midClient = r;
        ticks++;
        if (p.onGround === true && p.y < upperY - 0.2) break;
      }
      await sleep(900);
      const afterRemote = await page.evaluate((id) => { const q = __island.multiplayer.remotePlayers.find((x) => x.botId === id || x.id === id); return q ? { x: q.x, y: q.y, z: q.z, targetY: q.target?.y, targetOnGround: q.target?.onGround } : null; }, bot.id);
      const events = room.agents.events.filter((e) => e.botId === bot.id && /gravity/.test(e.type));
      const started = events.find((e) => e.type === 'nav:gravity_fall_started'), landed = events.find((e) => e.type === 'nav:gravity_landed');
      const gravityOk = made && spawned && floor && stUp && stUp.status === 'arrived' && Math.abs(upperY - (base + 3)) < 1e-5 &&
        lowerY !== null && Math.abs(lowerY - base) < 1e-6 && sawServerAir && sawServerDrop && sawClientAir && sawClientTargetDrop && midClient &&
        p.onGround === true && Math.abs(p.y - lowerY) < 1e-5 && started && Math.abs(started.fromY - upperY) < 1e-6 && landed && Math.abs(landed.y - lowerY) < 1e-6 &&
        beforeRemote && Math.abs(beforeRemote.y - upperY) < 0.05 && beforeRemote.onGround === true &&
        afterRemote && Math.abs(afterRemote.y - lowerY) < 0.05 && Math.abs(afterRemote.targetY - lowerY) < 1e-4 && afterRemote.targetOnGround === true && errs.length === 0;
      summary.push({ scenario: 'gravity-after-floor-removal', ok: !!gravityOk, made, spawned, floor: floor && floor.uid, upperY, lowerY, base, sawServerAir, sawServerDrop, sawClientAir, sawClientTargetDrop, midClient, afterRemote, final: [p.x, p.y, p.z], onGround: p.onGround, events: events.map((e) => ({ type: e.type, fromY: e.fromY, y: e.y })), samples: samples.filter((s) => s.r && (s.r.targetOnGround === false || s.r.targetY < upperY - 0.01)).slice(0, 12), errs: errs.slice(0, 4) });
      console.log('gravity flow', JSON.stringify(summary[summary.length - 1]));
      ok = ok && !!gravityOk;
      await page.close();
    }
  } catch (e) { console.error(e.stack || e); ok = false; }
  finally { if (browser) { try { await browser.close(); } catch (e) { /* ignore */ } } if (server && server.listening) await new Promise((r) => server.close(r)); }
  console.log('LIVE_BROWSER_OK', ok);
  process.exit(ok ? 0 : 1);
})();
