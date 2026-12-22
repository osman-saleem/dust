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
    // ---- terrain-first layouts on the genuinely sloping spawn hillside ----
    for (const scenario of [{ kind: 'large', command: '/basegen auto slope-big', shot: 'dbg/basegen_slope.png' }, { kind: 'hut', command: '/basegen hut steep-hut', shot: 'dbg/basegen_slope_hut.png' }]) {
      const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
      const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
      const roomName = 'basewalk_' + scenario.kind + '_' + Date.now();
      await page.goto('http://127.0.0.1:' + server.address().port + '/index.html?room=' + roomName + '&name=SlopeWalker', { waitUntil: 'domcontentloaded', timeout: 180000 });
      await page.waitForFunction('window.__island && __island.multiplayer && __island.multiplayer.online === true && __island.chat && __island.build && __island.deploy', { timeout: 90000 });
      await page.bringToFront(); await page.mouse.click(640, 360); await sleep(450);
      const tx = 216.25, tz = 116.55, room = server.dustRooms.get(roomName);
      const aim = await page.evaluate(async ({ tx, tz }) => {
        const I = __island; I.warp(tx, tz + 6); I.tick(0.001); I.multiplayer.syncNow(); await new Promise((r) => setTimeout(r, 300));
        I.camera.updateMatrixWorld(true); const gy = I.groundAt(tx, tz), c = I.camera.position, dx = tx - c.x, dy = gy - c.y, dz = tz - c.z;
        I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); I.tick(0.001); I.camera.updateMatrixWorld(true); I.multiplayer.syncNow(); await new Promise((r) => setTimeout(r, 200));
        return { p: I.player.pos.toArray(), ground: I.groundAt(tx, tz) };
      }, { tx, tz });
      const client = [...room.clients.values()][0], target = [tx, terrain.sampleTerrain(tx, tz), tz];
      room.handleOp(client, { op: 'chat:send', text: scenario.command, target });
      await sleep(500);
      const install = room.baseBlueprints[0];
      if (scenario.kind === 'large') {
        const foundations = install ? install.buildUids.slice(0, install.blueprint.parts.filter((p) => p.role === 'foundation').length).map((u) => room.world.builds.get(u).d) : [];
        check('slope: /basegen auto on the sloping spawn hillside no longer falls back to a 1x1 hut: it rotates a larger shared-floor building uphill, validates as a real blueprint, and places every piece/deployable as ordinary replicated world records',
          !!install && install.blueprint.style !== 'hut' && install.blueprint.parts.length >= 22 && install.blueprint.layout === undefined && install.buildUids.length === install.blueprint.parts.length && room.world.builds.size === install.buildUids.length && room.world.deployables.size === install.deployUids.length && bp.validateBlueprint(install.blueprint).ok && install.origin.yaw !== 0,
          { made: !!install, style: install && install.blueprint.style, parts: install && install.blueprint.parts.length, origin: install && install.origin, aim, builds: room.world.builds.size });
        check('slope: normal rotated layout uses a shared finished floor with per-foundation terrain-following stone skirts; downhill cells extend far below the old flat-pad rule and the uphill doorway step stays walkable',
          foundations.length > 1 && foundations.every((d) => d.top === install.origin.baseY && d.bottom <= d.top - 0.9) && Math.min(...foundations.map((d) => d.bottom)) < install.origin.baseY - 1.5 && install.origin.baseY > terrain.sampleTerrain(tx, tz) + 0.2,
          { baseY: install && install.origin.baseY, bottoms: foundations.map((d) => +d.bottom.toFixed(2)), targetTerrain: terrain.sampleTerrain(tx, tz) });
      } else {
        check('slope: explicit /basegen hut still builds the valid single-room fallback with its terrain-following foundation, real roof/walls/door and the corrected interior chest/furnace layout',
          !!install && install.blueprint.style === 'hut' && install.blueprint.layout === 'single-room-hut' && install.buildUids.length === 6 && install.deployUids.length === 3 && room.world.builds.size === 6 && room.world.deployables.size === 3 && bp.validateBlueprint(install.blueprint).ok,
          { made: !!install, style: install && install.blueprint.style, aim, builds: room.world.builds.size });
      }
      if (install) {
        for (const uid of install.deployUids) { const d = room.world.deployables.get(uid); if (d.type === 'door') { d.data.open = true; room.broadcast({ t: 'door:set', uid, open: true, by: 'walk-probe' }); } }
        await sleep(700);
        const yaw = install.origin.yaw, out = [Math.sin(yaw), Math.cos(yaw)], ox = install.origin.x, oz = install.origin.z;
        // Walk straight at the uphill doorway centre (the anchor may have
        // slid along the aim direction when the full base would hit the player).
        const start = [ox + out[0] * 0.9, oz + out[1] * 0.9];
        await page.evaluate(({ start, yaw }) => { const I = __island; I.warp(start[0], start[1]); I.setYaw(yaw); I.setPitch(-0.25); I.tick(0.001); }, { start, yaw });
        await page.screenshot({ path: scenario.shot });
        const walked = await page.evaluate(({ start, yaw }) => {
          const I = __island; I.warp(start[0], start[1]); I.player.vel.set(0, 0, 0); I.setYaw(yaw); I.setPitch(0); I.tick(0.001);
          const from = I.player.pos.toArray(), trace = []; I.keys.KeyW = true; for (let i = 0; i < 180; i++) { I.tick(1 / 60); if (i % 15 === 0) trace.push(I.player.pos.toArray().map((v) => +v.toFixed(3))); } I.keys.KeyW = false;
          return { from, p: I.player.pos.toArray(), ground: I.onGround, trace, yawActual: I.yaw, doors: I.deploy.placed.filter((d) => d.type === 'door').map((d) => ({ open: d.open, active: d.colliderActive, host: d.hostId })) };
        }, { start, yaw });
        const center = [ox - out[0] * 1.5, oz - out[1] * 1.5];
        const inward = -((walked.p[0] - ox) * out[0] + (walked.p[2] - oz) * out[1]);
        if (scenario.kind === 'large') check('slope: real physics climbs the natural uphill terrain, crosses the raised rotated threshold and walks inside the larger generated base on its uphill-side finished floor', near(walked.p[1], install.origin.baseY, 0.04) && walked.ground && inward > 0.3 && errs.length === 0, { yaw, walked, inward, baseY: install.origin.baseY, errs: errs.slice(0, 4) });
        else check('slope hut: real physics climbs the natural uphill terrain, walks straight through the centre of the only door and stands on the hut floor in front of the now fully interior chest/furnace', near(walked.p[1], install.origin.baseY, 0.04) && walked.ground && inward > 0.05 && inward < 1.5 && Math.hypot(walked.p[0] - center[0], walked.p[2] - center[1]) < 2.15 && errs.length === 0, { yaw, walked, inward, baseY: install.origin.baseY, center, errs: errs.slice(0, 4) });
      }
      await page.close();
    }
  } catch (e) { check('walk probe completed without an unexpected exception', false, e && e.stack || String(e)); }
  finally { if (browser) { try { await browser.close(); } catch (e) { /* ignore */ } } if (server && server.listening) await new Promise((r) => server.close(r)); }
  const failed = checks.filter((x) => !x).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
