'use strict';
// Opt-in "see the bots" launcher checks: CLI flag parsing, direct Room seeding,
// no duplicate seeding, loop patrol and persistence, plus a real browser view.
// Run from the project root: node dbg/agents_demo.js
// Optional evidence: $env:SHOT='1'; node dbg/agents_demo.js
const path = require('path');
const { createDustServer, parseCliArgs, Room } = require('../server.js');
const { installDemoBots, nearDefaultSpawn } = require('../server/agents/demo');
const puppeteer = require('./virtual_input.js');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2200); } catch (e) { return String(detail); } })()));
}
let fakeCounter = 0;
function human(room, name = 'Demo Human') {
  fakeCounter++;
  const id = 'pdemotest' + String(fakeCounter).padStart(3, '0');
  const c = { id, name, color: '#4f8fc0', guestId: id, guestName: name, guestColor: '#4f8fc0',
    tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  room.join(c); c.sent.length = 0;
  return c;
}
const state = (x, y, z, yaw = 0, health = 100) => ({ state: { x, y, z, yaw, headYaw: yaw, pitch: 0, moving: false, sprinting: false, onGround: true, speed: 0, tool: '', health } });
const SP = { x: 210.61981485368946, y: 96.45082128691251, z: 115.06212926500872 };
const blueGround = (x) => 95.55 + (x - 216.62) * (0.45 / -3);
const redGround = (x) => 94.5 + (x - 219.5) * (0.45 / -3);

(async () => {
  const rooms = [];
  let server = null, browser = null;
  try {
    // -------------------- CLI / env switches --------------------
    const a0 = parseCliArgs([], {});
    const a1 = parseCliArgs(['--demo-bots'], {});
    const a2 = parseCliArgs(['8123', '--demo-bots'], {});
    const a3 = parseCliArgs(['--bots', '9000'], {});
    const a4 = parseCliArgs([], { PORT: '8045', DUST_DEMO_BOTS: '1' });
    check('CLI defaults remain normal Dust; --demo-bots, --bots and DUST_DEMO_BOTS=1 enable the seeder and all accept numeric port placement',
      a0.port === 8021 && a0.demoBots === false && a1.port === 8021 && a1.demoBots === true && a2.port === 8123 && a2.demoBots === true &&
      a3.port === 9000 && a3.demoBots === true && a4.port === 8045 && a4.demoBots === true, { a0, a1, a2, a3, a4 });

    // -------------------- direct Room seeding, patrol, persistence --------------------
    const r = new Room('demo_unit_a'); rooms.push(r); clearInterval(r.timer);
    const h = human(r, 'Explorer');
    const installed = installDemoBots(r);
    check('installing the demo hook alone spawns nothing; the first living player state is what seeds the two bots',
      installed && r.agents.bots.size === 0 && r.world.players.size === 1 && typeof r.onPlayerReady === 'function', { count: r.agents.bots.size });
    r.playerState(h, state(SP.x, SP.y, SP.z, -Math.PI / 2));
    const blue = r.world.players.get('demo-blue-scout'), red = r.world.players.get('demo-red-runner');
    check('first real owner state triggers Blue Scout and Red Runner as ordinary ready bot players at the spawn-side slope',
      r.agents.bots.size === 2 && blue && red && blue.isBot && red.isBot && blue.teamId === 'blue' && red.teamId === 'red' &&
      blue.name === 'Blue Scout' && red.name === 'Red Runner' && blue.ready && red.ready && blue.alive && red.alive && blue.health === 100 && red.health === 100 &&
      blue.tool === 'rifle' && red.tool === 'axe' && near(blue.x, 216.62) && near(blue.y, 95.55) && near(blue.z, 115.06) &&
      near(red.x, 219.5) && near(red.y, 94.5) && near(red.z, 118.0), { blue, red });
    const joins = h.sent.filter((m) => m.t === 'player:join').map((m) => m.player.id);
    check('both new bots arrive over normal player:join broadcasts and have looping authored routes in front of the player',
      joins.length === 2 && joins.includes(blue.id) && joins.includes(red.id) && r.agents.get(blue.id).route.loop === true && r.agents.get(red.id).route.loop === true &&
      r.agents.get(blue.id).route.points.length === 2 && r.agents.get(red.id).route.points.length === 2, joins);
    check('the default spawn is recognized as the designed ground-aware demo location', nearDefaultSpawn(h.player) === true, { p: h.player, spawn: SP });
    r.playerState(h, state(SP.x + 0.05, SP.y, SP.z, -Math.PI / 2));
    check('later owner state packets never duplicate the demo bots', r.agents.bots.size === 2 && r.world.players.size === 3, [...r.world.players.keys()]);

    let grounded = true, bounded = true, bothMoved = false, wasBlue = blue.x, wasRed = red.x, blueMoves = 0, redMoves = 0;
    for (let i = 0; i < 150; i++) {
      r.agents.tick(i * 50, 0.05);
      if (!near(blue.z, 115.06) || blue.x < 213.62 - 1e-6 || blue.x > 216.62 + 1e-6 || !near(blue.y, blueGround(blue.x), 0.002)) grounded = false;
      if (!near(red.z, 118.0) || red.x < 216.5 - 1e-6 || red.x > 219.5 + 1e-6 || !near(red.y, redGround(red.x), 0.002)) grounded = false;
      if (Math.abs(blue.x - (wasBlue ?? blue.x)) > 1.15 * 0.05 + 1e-6 || Math.abs(red.x - red.x) > 0.9 * 0.05 + 1e-6) bounded = false;
      if (!near(blue.x, wasBlue ?? blue.x, 1.15 * 0.05 + 1e-6) || !near(red.x, wasRed ?? red.x, 0.9 * 0.05 + 1e-6)) bounded = false;
      if (blue.x !== wasBlue) blueMoves++;
      if (red.x !== wasRed) redMoves++;
      wasBlue = blue.x; wasRed = red.x;
    }
    bothMoved = blueMoves > 40 && redMoves > 40;
    const stateCount = h.sent.filter((m) => m.t === 'player:state' && m.state && m.state.isBot).length;
    check('both demo controllers walk smoothly on their sampled ground planes, reverse at their endpoints and keep looping with ordinary state packets',
      grounded && bounded && bothMoved && blue.moving && red.moving && blue.speed === 1.15 && red.speed === 0.9 && blueMoves === redMoves && stateCount >= 149 &&
      r.agents.get(blue.id).routeIndex >= 0 && r.agents.get(red.id).routeIndex >= 0,
      { grounded, bounded, bothMoved, blueMoves, redMoves, blue: { x: blue.x, y: blue.y, z: blue.z, idx: r.agents.get(blue.id).routeIndex, moving: blue.moving, speed: blue.speed }, red: { x: red.x, y: red.y, z: red.z, idx: r.agents.get(red.id).routeIndex, moving: red.moving, speed: red.speed }, stateCount });

    const saved = JSON.parse(JSON.stringify(r.exportState()));
    const r2 = new Room('demo_unit_a'); rooms.push(r2); clearInterval(r2.timer);
    r2.restoreState(saved);
    const reinstalled = installDemoBots(r2);
    check('restoring a saved demo room keeps exactly the durable bots already present; installing the hook again does not duplicate or reseed them',
      reinstalled === false && r2.agents.bots.size === 2 && r2.world.players.get('demo-blue-scout') && r2.world.players.get('demo-red-runner') &&
      r2.world.players.get('demo-blue-scout').isBot && near(r2.world.players.get('demo-blue-scout').x, blue.x, 1e-9), { reinstalled, ids: [...r2.agents.bots.keys()] });

    // -------------------- dead first player, then a living one --------------------
    const r3 = new Room('demo_unit_b'); rooms.push(r3); clearInterval(r3.timer);
    const dead = human(r3, 'Ghost'); installDemoBots(r3);
    r3.playerState(dead, state(100, 20, 100, 0, 0));
    const afterDead = r3.agents.bots.size;
    const living = human(r3, 'Arriver');
    r3.playerState(living, state(100, 20, 100, 0, 100));
    check('a dead first update does not consume the seeder; the next living human gets the demo bots', afterDead === 0 && r3.agents.bots.size === 2 && r3.world.players.has('demo-blue-scout'), { afterDead, after: r3.agents.bots.size });

    // -------------------- fallback near an arbitrary first player --------------------
    const r4 = new Room('demo_unit_c'); rooms.push(r4); clearInterval(r4.timer);
    const far = human(r4, 'Far'); installDemoBots(r4);
    r4.playerState(far, state(50, 12, 60, Math.PI / 2, 100));
    const fb = r4.world.players.get('demo-blue-scout'), fr = r4.world.players.get('demo-red-runner');
    // yaw +PI/2 faces -X; right is -Z. Blue = forward6/right-0.9 => (44,12,60.9); red = forward7.5/right1.5 => (42.5,12,58.5).
    check('away from default spawn the fallback still places both bots ahead in the player-facing frame using their foot elevation',
      fb && fr && r4.agents.bots.size === 2 && near(fb.x, 44, 1e-6) && near(fb.z, 60.9, 1e-6) && near(fr.x, 42.5, 1e-6) && near(fr.z, 58.5, 1e-6) && near(fb.y, 12) && near(fr.y, 12) &&
      r4.agents.get(fb.id).route.loop && r4.agents.get(fr.id).route.loop, { fb, fr });

    // -------------------- real browser sees them immediately --------------------
    server = createDustServer({ persistence: false, demoBots: true });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const BASE = 'http://127.0.0.1:' + server.address().port;
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    const errs = []; page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    const roomName = 'demoview_' + Date.now();
    await page.goto(BASE + '/index.html?room=' + roomName + '&name=Demo', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && __island.multiplayer && __island.multiplayer.online && __island.vitals', { timeout: 75000 });
    const appeared = await page.waitForFunction(() => __island.multiplayer.remotePlayers.filter((r) => r.isBot && r.ready && r.avatarVisible).length === 2, { timeout: 6000 }).then(() => true).catch(() => false);
    const room = server.dustRooms.get(roomName);
    await page.evaluate(() => { const o = document.getElementById('overlay'); if (o) o.style.display = 'none'; });
    await sleep(360);
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'agents_demo_spawn.png') });
    const first = await page.evaluate(() => { const I = __island; return { pos: I.player.pos.toArray(), yaw: I.yaw, remotes: I.multiplayer.remotePlayers.map((r) => ({ id: r.id, name: r.name, isBot: r.isBot, botId: r.botId, teamId: r.teamId, ready: r.ready, visible: r.avatarVisible, x: r.x, y: r.y, z: r.z, ground: I.sampleTerrain(r.x, r.z), health: r.health, alive: r.alive,
      ndc: (() => { const V = r.model.position.clone(); V.y += 1; V.project(I.camera); return [V.x, V.y, V.z]; })(),
      animation: r.animation ? { moving: r.animation.moving, movingBlend: r.animation.movingBlend, tool: r.animation.tool, gunInHand: r.animation.gunInHand } : null })),
      roster: [...document.querySelectorAll('#mp-players .mp-player')].map((e) => ({ text: e.textContent.replace(/\s+/g, ' ').trim(), entity: e.dataset.entity || 'human', team: e.dataset.team || null })), count: document.getElementById('mp-count').textContent }; });
    check('opening the normal URL with --demo-bots auto-spawns two visible bots in front of the fresh player with no console commands or extra clicks',
      appeared && room && room.clients.size === 1 && room.agents.bots.size === 2 && first.remotes.length === 2 && first.remotes.every((r) => r.isBot && r.ready && r.visible && r.alive && r.health === 100) &&
      first.remotes.find((r) => r.name === 'Blue Scout').teamId === 'blue' && first.remotes.find((r) => r.name === 'Red Runner').teamId === 'red' && near(first.pos[0], SP.x, 0.02) && near(first.pos[1], SP.y, 0.02),
      { appeared, first, room: room && { clients: room.clients.size, bots: room.agents.bots.size } });
    const blueView = first.remotes.find((r) => r.id === 'demo-blue-scout'), redView = first.remotes.find((r) => r.id === 'demo-red-runner');
    check('both demo bots are actually in the forward camera view on the rendered ground (terrain height matches at their displayed positions)',
      near(blueView.ground, blueView.y, 0.025) && near(redView.ground, redView.y, 0.025) && first.yaw < -1.5 && first.pos[0] < blueView.x &&
      blueView.ndc[0] >= -1 && blueView.ndc[0] <= 1 && blueView.ndc[1] >= -1 && blueView.ndc[1] <= 1 && blueView.ndc[2] < 1 &&
      redView.ndc[0] >= -1 && redView.ndc[0] <= 1 && redView.ndc[1] >= -1 && redView.ndc[1] <= 1 && redView.ndc[2] < 1 &&
      Math.abs(redView.z - blueView.z) > 2 && Math.abs(redView.z - first.pos[2]) > 2, { blue: blueView, red: redView });
    check('existing avatar walk/tool animation and roster labels make the demo self-explanatory: Blue Scout BOT · blue (rifle), Red Runner BOT · red (axe)',
      blueView.animation && blueView.animation.moving === true && blueView.animation.movingBlend > 0 && blueView.animation.gunInHand === 'rifle' && blueView.animation.tool === 'rifle' &&
      redView.animation && redView.animation.moving === true && redView.animation.movingBlend > 0 && redView.animation.tool === 'axe' && redView.animation.gunInHand === null &&
      first.roster.length === 3 && /3 explorers/.test(first.count) && first.roster.some((r) => r.entity === 'bot' && r.team === 'blue' && r.text.includes('Blue Scout') && /BOT · blue/i.test(r.text)) &&
      first.roster.some((r) => r.entity === 'bot' && r.team === 'red' && r.text.includes('Red Runner') && /BOT · red/i.test(r.text)), { roster: first.roster, first: first.remotes });

    const samples = [];
    for (let i = 0; i < 11; i++) {
      samples.push(await page.evaluate(() => __island.multiplayer.remotePlayers.map((r) => ({ id: r.id, x: r.x, y: r.y, z: r.z, moving: r.animation && r.animation.moving }))));
      await sleep(75);
    }
    let travelled = { 'demo-blue-scout': 0, 'demo-red-runner': 0 }, smoothView = true, maxStep = { 'demo-blue-scout': 0, 'demo-red-runner': 0 };
    for (let i = 1; i < samples.length; i++) for (const id of Object.keys(travelled)) {
      const a = samples[i - 1].find((q) => q.id === id), b = samples[i].find((q) => q.id === id);
      const d = Math.hypot(b.x - a.x, b.z - a.z); travelled[id] += d; maxStep[id] = Math.max(maxStep[id], d);
      if (d > 0.6 || !b.moving) smoothView = false;
    }
    check('the real client keeps rendering both bots as smoothly moving patrols (no teleport between sampled frames)',
      smoothView && travelled['demo-blue-scout'] > 0.25 && travelled['demo-red-runner'] > 0.2 && maxStep['demo-blue-scout'] < 0.5 && maxStep['demo-red-runner'] < 0.5 && room.agents.bots.size === 2,
      { travelled, maxStep });
    check('demo seeding stays idempotent in the real server after hundreds of owner state packets and the browser logged zero errors',
      room.agents.bots.size === 2 && room.world.players.size === 3 && errs.length === 0, { bots: room.agents.bots.size, players: room.world.players.size, errs });
  } catch (e) {
    check('probe completed without an unexpected exception', false, e && e.stack || String(e));
  } finally {
    if (browser) { try { await browser.close(); } catch (e) { /* ignore */ } }
    if (server && server.listening) await new Promise((resolve) => server.close(resolve));
    for (const r of rooms) clearInterval(r.timer);
  }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
