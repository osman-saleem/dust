'use strict';
// Real-Edge navigation slice 1b browser probe (not part of the fast unit sweep).
// Served game page: wait for automatic full static-collision sync from the
// rendered scene (32k+ footprints); type /spawnbot Walker and /walkto to the
// aimed180,-160 while only terrain+catalog has no blockers on the line; type
// /spawntree pine aimed exactly at170,-160 mid-walk. The spawned dynamic tree
// must reach the server through the client's automatic collision re-sync
// (catalog rawCount +1, next revision), trigger live replanning/depenetration,
// and the bot must still arrive at180,-160 without entering the r1.5 tree
// footprint. Hunger/water must be below100 on the server and on the client's
// replicated remote-bot snapshot; zero page errors.
// Run: node dbg/nav_obstacles_browser.js
const { createDustServer } = require('../server.js');
const terrain = require('../shared/terrain-height.js');
const puppeteer = require('../dbg/virtual_input.js');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  let server = null, browser = null;
  try {
    server = createDustServer({ persistence: false }); await new Promise((r) => server.listen(0, '127.0.0.1', r));
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    const rn = 'obbr' + Date.now();
    await page.goto('http://127.0.0.1:' + server.address().port + '/index.html?room=' + rn + '&name=ObsTester', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && __island.multiplayer && __island.multiplayer.online === true && __island.chat', { timeout: 90000 });
    await page.evaluate(() => { const o = document.getElementById('overlay'); if (o) o.style.display = 'none'; });
    const room = server.dustRooms.get(rn);
    for (let i = 0; i < 80 && room.navObstacles.rawCount === 0; i++) await sleep(100);
    const cat0 = { rev: room.navObstacles.revision, raw: room.navObstacles.rawCount };
    console.log('auto initial sync', cat0, 'client', await page.evaluate(() => __island.multiplayer.stats.navSync));
    async function aim(tx, tz) {
      await page.evaluate(async ({ tx, tz }) => {
        const I = __island, gy = I.groundAt(tx, tz), c = I.camera.position, dx = tx - c.x, dy = gy - c.y, dz = tz - c.z;
        I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); I.tick(0.01); I.camera.updateMatrixWorld(true); I.multiplayer.syncNow();
        await new Promise((r) => setTimeout(r, 240));
      }, { tx, tz });
    }
    async function say(text) { await page.keyboard.press('KeyT'); await sleep(180); await page.keyboard.type(text); await sleep(100); await page.keyboard.press('Enter'); }
    await page.evaluate(async () => { const I = __island; I.warp(160, -153.5); I.tick(0.01); I.multiplayer.syncNow(); await new Promise((r) => setTimeout(r, 280)); });
    await aim(160, -160);
    await page.bringToFront(); await page.mouse.click(640, 360); await sleep(320);
    await say('/spawnbot Walker'); await sleep(650);
    const bot = [...room.agents.bots.values()][0], p = bot.player;
    // Task-4 sprint baseline: bots sprint at hunger >20%. This timed walk/tree
    // spawn depends on the original walking pace (bot near the 170,-160 tree
    // spot when the pine sync lands, and hunger/water below 100): pin hunger
    // and water to exactly 20% (threshold => walks at base 3.2 m/s, normal
    // 1/min drain). Sprinting is covered by dbg/bot_sprint_unit.js.
    p.hunger = 20; p.water = 20;
    console.log('spawned', bot.id, [p.x, p.z]);
    await aim(180, -160);
    await say('/walkto'); await sleep(650);
    const w1 = room.botWalkState(bot.id);
    console.log('plain walk started', { status: w1.status, nodes: w1.nodes, obstacleAware: w1.obstacleAware, goal: w1.goal, pos: [p.x.toFixed(2), p.z.toFixed(2)] });
    // Give the bot enough time to be right at the later tree spot when the
    // catalog re-sync lands: the test checks depenetration of an r1.5 tree
    // spawned onto the walking line. 950 ms was timing-borderline (the walk
    // had not reached the inflated footprint when the sync arrived on slower
    // runs, so the escape assertion failed even on the pre-fix commit).
    await sleep(1250);
    const preTree = { x: p.x, z: p.z, hunger: p.hunger, water: p.water, tick: room.agents.events.filter((e) => e.type === 'nav:terrain_started').length };
    await aim(170, -160);
    await say('/spawntree pine'); await sleep(350);
    const treesNow = [...room.world.trees.values()].map((t) => ({ id: t.id, x: t.x, z: t.z, state: t.state, health: t.health }));
    console.log('spawn request trees', treesNow);
    let sawUpdate = false;
    for (let i = 0; i < 50; i++) { await sleep(100); if (room.navObstacles.revision > cat0.rev && room.navObstacles.rawCount > cat0.raw) { sawUpdate = true; break; } }
    const afterTree = { rev: room.navObstacles.revision, raw: room.navObstacles.rawCount, syncCount: await page.evaluate(() => __island.multiplayer.stats.navSyncCount), treesInClient: await page.evaluate(() => __island.trees.length) };
    const postSync = room.botWalkState(bot.id);
    console.log('after dynamic tree spawn', { sawUpdate, afterTree, state: { status: postSync.status, reason: postSync.reason, replans: postSync.replans, nodes: postSync.nodes, cost: postSync.cost, obstacleAware: postSync.obstacleAware, obstacleRevision: postSync.obstacleRevision, obsCircles: postSync.obstacleCircles }, pos: [p.x, p.z], newCircles: room.navObstacles.circles.filter((c) => Math.hypot(c.x - 170, c.z + 160) < 3) });
    // Sample distance to every tree on the same 100 ms poll until the walk
    // reports arrived. (The old nested per-tree loop kept sleeping 100 ms for
    // every remaining tree after arrival — ~3 s of extra idle time — during
    // which the normal 1/min idle drain pushed server water >0.05 below the
    // last replicated remote snapshot, failing the unchanged freshness check.
    // Same samples and 140-poll cap, but no post-arrival idle drift.)
    let minTreeDist = Infinity;
    for (let i = 0; i < 140; i++) {
      await sleep(100);
      for (const t of treesNow) minTreeDist = Math.min(minTreeDist, Math.hypot(p.x - t.x, p.z - t.z));
      const st = room.botWalkState(bot.id); if (st && st.status === 'arrived') break;
    }
    const st = room.botWalkState(bot.id);
    await sleep(1200);
    const remote = await page.evaluate((id) => { const r = __island.multiplayer.remotePlayers.find((x) => x.botId === id || x.id === id); return r ? { health: r.health, hunger: r.hunger, water: r.water, alive: r.alive, x: r.x, z: r.z } : null; }, bot.id);
    console.log('final', { status: st.status, pos: [p.x.toFixed(3), p.y.toFixed(3), p.z.toFixed(3)], expectedY: terrain.sampleTerrain(180, -160).toFixed(3), moving: p.moving, speed: p.speed, replans: st.replans, escapes: st.escapes, nodes: st.nodes, cost: st.cost, minTreeDist, hunger: p.hunger, water: p.water, health: p.health, remote, replannedEvent: room.agents.events.some((e) => e.type === 'nav:terrain_replanned'), escapedEvent: room.agents.events.some((e) => e.type === 'nav:terrain_escaped_obstacle') });
    console.log('errors', errs.slice(0, 6));
    const ok = cat0.raw > 32000 && w1.status === 'following' && w1.obstacleAware === true && w1.nodes === 2 && sawUpdate === true && afterTree.raw === cat0.raw + 1 && st.status === 'arrived' && st.replans >= 1 && st.nodes >= 3 && st.escapes >= 1 && Math.abs(p.x - 180) < 1e-4 && Math.abs(p.z + 160) < 1e-4 && p.hunger < 100 && Math.abs(p.hunger - p.water) < 1e-12 && p.health === 100 && minTreeDist >= 1.9 - 1e-6 && remote && remote.hunger < 100 && remote.water < 100 && Math.abs(remote.water - p.water) < 0.05 && Math.abs(remote.x - 180) < 0.01 && errs.length === 0;
    console.log('LIVE_BROWSER_OK', ok);
    if (!ok) process.exitCode = 1;
  } catch (e) { console.error(e.stack || e); process.exitCode = 1; }
  finally { if (browser) try { await browser.close(); } catch (e) {} if (server) await new Promise((r) => server.close(r)); }
})();
