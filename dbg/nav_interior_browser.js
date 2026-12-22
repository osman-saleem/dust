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
// Zero page errors. Run: node dbg/nav_interior_browser.js
const { createDustServer } = require('../server.js');
const terrain = require('../shared/terrain-height.js');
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
      const inHut = Math.abs(p.x + 221) < 1.5 && p.z < -134.25 && p.z > -137;
      const hutOk = made && spawned && started && st0 && st0.status === 'following' && st0.structureAware === true && st0.gateCount === 1 && st0.goal.level === 0 && Math.abs(st0.goal.y - base) < 1e-9 &&
        st && st.status === 'arrived' && Math.abs(p.y - base) < 1e-4 && inHut && Math.abs(p.x - st.goal.x) < 1e-6 && Math.abs(p.z - st.goal.z) < 1e-6 &&
        room.world.builds.size === 6 && rendered.pieces === 6 && rendered.doors.length === 1 && door.data.open === false && st.doorsOpened === 1 && st.doorsClosed === 1 && sawOpening && sawOpen && sawClosed && crossing && crossing.open === true &&
        remote && Math.abs(remote.y - base) < 1e-3 && Math.abs(remote.x - p.x) < 0.05 && Math.abs(remote.z - p.z) < 0.05 &&
        aimHit && Math.abs(aimHit.y - base) < 0.06 && Math.abs(aimHit.x + 221) < 0.7 && aimHit.z < -134.3 &&
        cmdEvt && cmdEvt.structureAware === true && errs.length === 0;
      summary.push({ scenario: 'hut', ok: !!hutOk, made, spawned, status: st && st.status, reason: st && st.reason, pos: [p.x, p.y, p.z], baseY: base, goal: st && st.goal, gates: st && st.gateCount, opened: st && st.doorsOpened, closed: st && st.doorsClosed, sawOpening, sawOpen, sawClosed, crossing, aimHit, remote, errs: errs.slice(0, 4) });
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
      const made = await waitFor(() => room.baseBlueprints.length === 1 && room.world.builds.size === 71 && room.world.deployables.size === 4, 15000);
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
  } catch (e) { console.error(e.stack || e); ok = false; }
  finally { if (browser) { try { await browser.close(); } catch (e) { /* ignore */ } } if (server && server.listening) await new Promise((r) => server.close(r)); }
  console.log('LIVE_BROWSER_OK', ok);
  process.exit(ok ? 0 : 1);
})();
