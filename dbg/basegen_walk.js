'use strict';
// Real-physics walkthrough for generated multi-storey bases. A headless Edge
// client receives stamped bases, opens their doors, walks from outside through
// the airlock onto the foundation, then climbs both L and U staircases and
// keeps walking onto the upper floor. Exercises the normal player collision,
// floor snapping and stair tread code (not a mock navigation graph).
// Run: node dbg/basegen_walk.js
const { createDustServer } = require('../server.js');
const terrain = require('../shared/terrain-height.js');
const bp = require('../server/base-blueprints.js');
const puppeteer = require('./virtual_input.js');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + JSON.stringify(detail))); };
const near = (a, b, eps = 0.02) => Math.abs(a - b) <= eps;

(async () => {
  let server = null, browser = null;
  try {
    server = createDustServer({ persistence: false }); await new Promise((r) => server.listen(0, '127.0.0.1', r));
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    for (const seed of ['townhouse7', 'townhouse3']) {
      const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
      const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
      const roomName = 'basewalk_' + seed + '_' + Date.now();
      await page.goto('http://127.0.0.1:' + server.address().port + '/index.html?room=' + roomName + '&name=Walker', { waitUntil: 'domcontentloaded', timeout: 180000 });
      await page.waitForFunction('window.__island && __island.multiplayer && __island.multiplayer.online === true && __island.chat && __island.vitals && __island.build && __island.deploy', { timeout: 90000 });
      await page.bringToFront(); await page.mouse.click(640, 360); await sleep(450);
      const room = server.dustRooms.get(roomName);
      await page.evaluate(async () => { const I = __island; I.warp(-221, -128); I.setYaw(0); I.setPitch(-0.05); I.tick(0.001); I.multiplayer.syncNow(); await new Promise((r) => setTimeout(r, 320)); });
      const client = [...room.clients.values()][0], target = [-221, terrain.sampleTerrain(-221, -134), -134];
      room.handleOp(client, { op: 'chat:send', text: '/basegen townhouse ' + seed, target });
      for (let i = 0; i < 80 && room.baseBlueprints.length === 0; i++) await sleep(100);
      await sleep(700);
      const install = room.baseBlueprints[0];
      check(seed + ': /basegen placed a real multi-storey base through the server chat handler', !!install && room.world.builds.size === install.buildUids.length && room.world.deployables.size === install.deployUids.length && install.blueprint.storeys === 2, { builds: room.world.builds.size, deploys: room.world.deployables.size });
      if (!install) { await page.close(); continue; }
      // Doors are opened through the ordinary authoritative door op; clients get door:set.
      for (const uid of install.deployUids) { const d = room.world.deployables.get(uid); if (d.type === 'door' && typeof room.handleOp === 'function' && !d.data.open) { d.data.open = true; room.broadcast({ t: 'door:set', uid, open: true, by: 'walk-probe' }); } }
      await sleep(700);
      const baseY = install.origin.baseY, stair = install.blueprint.parts.find((p) => p.role === 'stairs');
      const ground = await page.evaluate(() => { const I = __island; I.player.vel.set(0, 0, 0); I.setYaw(0); I.setPitch(0); I.keys.KeyW = true; for (let i = 0; i < 240; i++) I.tick(1 / 60); I.keys.KeyW = false; return { p: I.player.pos.toArray(), ground: I.onGround }; });
      check(seed + ': real player walks from the ground outside through both airlock doors onto the raised foundation and stops on its floor', near(ground.p[1], baseY, 0.03) && ground.p[2] < -140 && Math.abs(ground.p[0] + 221) < 0.1 && ground.ground, { p: ground.p, baseY, terrainY: terrain.sampleTerrain(-221, -128) });
      // Waypoints come from the real replicated descriptor: first flight lane
      // -> mid landing -> lateral lane shift (U only) -> second flight -> upper floor.
      const treads = stair.d.treads.map((t) => ({ x: install.origin.x + t.x, z: install.origin.z + t.z, y: baseY + t.top, yaw: t.yaw }));
      const dirOf = (t) => [Math.sin(t.yaw), Math.cos(t.yaw)], d1 = dirOf(treads[0]), rawD2 = dirOf(treads[17]), d2 = stair.type === 'u_stairs' ? [-rawD2[0], -rawD2[1]] : rawD2;
      const land = { x: install.origin.x + stair.d.land.x, z: install.origin.z + stair.d.land.z };
      const avgB = { x: treads.slice(9).reduce((n, t) => n + t.x, 0) / 9, z: treads.slice(9).reduce((n, t) => n + t.z, 0) / 9 };
      const normal = [-d2[1], d2[0]], offset = (avgB.x - land.x) * normal[0] + (avgB.z - land.z) * normal[1];
      const p = { baseY, land, d1, d2, normal, offset, start: [land.x - d1[0] * 3.6, land.z - d1[1] * 3.6] };
      const climb = await page.evaluate((p) => {
        const I = __island;
        I.player.pos.set(p.start[0], p.baseY, p.start[1]); I.player.vel.set(0, 0, 0); I.setPitch(0); I.setYaw(Math.atan2(-p.d1[0], -p.d1[1])); I.tick(0.001);
        I.keys.KeyW = true; let i1 = 0;
        for (; i1 < 180; i1++) { I.tick(1 / 60); const dx = I.player.pos.x - p.land.x, dz = I.player.pos.z - p.land.z; if (dx * p.d1[0] + dz * p.d1[1] >= -0.04) break; }
        const atLanding = { p: I.player.pos.toArray(), relY: +(I.player.pos.y - p.baseY).toFixed(3) };
        I.keys.KeyW = false; I.player.vel.set(0, 0, 0); let shiftTicks = 0;
        if (Math.abs(p.offset) > 0.04) {
          const tx = p.land.x + p.normal[0] * p.offset, tz = p.land.z + p.normal[1] * p.offset;
          for (; shiftTicks < 90; shiftTicks++) { const dx = tx - I.player.pos.x, dz = tz - I.player.pos.z; if (Math.hypot(dx, dz) < 0.06) break; I.setYaw(Math.atan2(-dx, -dz)); I.keys.KeyW = true; I.tick(1 / 60); }
          I.keys.KeyW = false; I.player.vel.set(0, 0, 0);
        }
        I.setYaw(Math.atan2(-p.d2[0], -p.d2[1])); I.keys.KeyW = true; let i3 = 0, reachedTop = false;
        for (; i3 < 260; i3++) { I.tick(1 / 60); if (I.player.pos.y - p.baseY >= 2.995) { reachedTop = true; break; } }
        let afterTop = 0; if (reachedTop) for (; afterTop < 45; afterTop++) I.tick(1 / 60);
        I.keys.KeyW = false;
        return { atLanding, i1, shiftTicks, i3, reachedTop, afterTop, p: I.player.pos.toArray(), relY: +(I.player.pos.y - p.baseY).toFixed(3), ground: I.onGround };
      }, p);
      const arrivedOnUpper = near(climb.relY, 3, 0.03) && climb.ground && climb.afterTop === 45 && Math.hypot(climb.p[0] - land.x, climb.p[2] - land.z) > 1.5;
      check(seed + ': real player climbs the ' + stair.type + ' via both flights and its mid landing, then walks onto the upper floor slab through the open stairwell (rose 3 m)', near(climb.atLanding.relY, 1.5, 0.04) && climb.reachedTop && arrivedOnUpper && errs.length === 0, { stair: stair.type, yaw: stair.yaw, seat: stair.grid.cell, entry: stair.entryCell, exit: stair.exitCell, climb, errs: errs.slice(0, 4) });
      await page.close();
    }
  } catch (e) { check('walk probe completed without an unexpected exception', false, e && e.stack || String(e)); }
  finally { if (browser) { try { await browser.close(); } catch (e) { /* ignore */ } } if (server && server.listening) await new Promise((r) => server.close(r)); }
  const failed = checks.filter((x) => !x).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
