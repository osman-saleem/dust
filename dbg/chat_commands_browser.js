'use strict';
// Real-browser /spawnbot proof: two actual Edge pages, real T/typing/Enter,
// camera aimed down at a terrain point, server-validated ground target, bot
// replicated to both clients. Self-hosts an isolated no-disk server.
// Run: node dbg/chat_commands_browser.js
// Optional evidence: $env:SHOT='1'; node dbg/chat_commands_browser.js
const path = require('path');
const { createDustServer } = require('../server.js');
const terrain = require('../shared/terrain-height.js');
const puppeteer = require('./virtual_input.js');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitUntil(fn, ms = 5000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < ms) { if (fn()) return true; await sleep(15); }
  throw new Error('timed out waiting for ' + label);
}
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2400); } catch (e) { return String(detail); } })()));
}
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;

(async () => {
  let server = null, browser = null;
  try {
    server = createDustServer({ persistence: false });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const roomName = 'chatcmdbr_' + Date.now();
    const pages = [];
    async function open(name) {
      const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
      const errs = []; page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
      const p = { page, name, errs }; pages.push(p);
      await page.goto('http://127.0.0.1:' + server.address().port + '/index.html?room=' + roomName + '&name=' + name, { waitUntil: 'domcontentloaded', timeout: 180000 });
      await page.waitForFunction('window.__island && __island.multiplayer && __island.chat && __island.multiplayer.online === true && __island.vitals', { timeout: 75000 });
      await sleep(300);
      await page.evaluate(() => { const o = document.getElementById('overlay'); if (o) o.style.display = 'none'; });
      return p;
    }
    const front = async (p, ms = 260) => { await p.page.bringToFront(); await p.page.waitForFunction(() => document.visibilityState === 'visible', { timeout: 2000 }).catch(() => {}); await sleep(ms); };
    const A = await open('Alice'), B = await open('Bob');
    const room = server.dustRooms.get(roomName);
    const ev = (p, fn, arg) => p.page.evaluate(fn, arg);
    const chatState = (p) => ev(p, () => {
      const I = __island;
      return { open: I.chat.open, input: document.getElementById('chat-input').value, active: document.activeElement && document.activeElement.id,
        messages: I.chat.messages.map((m) => ({ ...m })), dom: [...document.querySelectorAll('#chat-log .chat-line')].map((el) => ({ cls: el.className, name: el.querySelector('.chat-name').textContent, text: el.querySelector('.chat-text').textContent, children: el.children.length })) };
    });
    const frontB = await front(B, 300); await front(A, 300);
    await A.page.mouse.click(640, 360); await sleep(650);
    const ready = await ev(A, () => ({ locked: document.pointerLockElement === __island.renderer.domElement, chatOpen: __island.chat.open, started: __island.started }));
    check('two real browser clients are online in one isolated room; Alice has pointer control, chat is closed, hint advertises /work',
      ready.locked && ready.started && !ready.chatOpen && (await ev(A, () => document.getElementById('chat-input').placeholder)).includes('/work') && (await ev(B, () => __island.multiplayer.online)) && room.clients.size === 2 && room.agents.bots.size === 0,
      { ready, placeholder: await ev(A, () => document.getElementById('chat-input').placeholder), clients: room.clients.size });

    // Aim the actual camera at a chosen ground point ~6 m ahead/right of spawn.
    const targetXZ = { x: 216.25, z: 116.55 };
    const aimAtGround = async (p, x, z) => {
      await ev(p, ({ x, z }) => {
        const I = __island; I.camera.updateMatrixWorld(true);
        const gy = I.groundAt(x, z), c = I.camera.position, dx = x - c.x, dy = gy - c.y, dz = z - c.z;
        I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); I.tick(0.001); I.camera.updateMatrixWorld(true); I.multiplayer.syncNow();
      }, { x, z });
      await sleep(130);
      return ev(p, () => { const I = __island; const v = screenToGround(window.innerWidth / 2, window.innerHeight / 2, { strict: true }); return { hit: v ? { x: v.x, y: v.y, z: v.z } : null, player: I.player.pos.toArray(), yaw: I.yaw, pitch: I.camera.rotation.x }; });
    };
    const aimed = await aimAtGround(A, targetXZ.x, targetXZ.z);
    check('the real camera look ray hits the terrain at the chosen ground spot; strict ground lookup returns a concrete world point (not the sky fallback)',
      aimed.hit && near(aimed.hit.x, targetXZ.x, 0.12) && near(aimed.hit.z, targetXZ.z, 0.12) && near(aimed.hit.y, terrain.sampleTerrain(aimed.hit.x, aimed.hit.z), 0.01) && aimed.pitch < -0.1,
      { aimed, targetXZ, nodeGround: terrain.sampleTerrain(targetXZ.x, targetXZ.z) });
    await sleep(100);
    // Real keyboard path: T opens chat, literal slash command goes into input,
    // Enter hands it to MP.sendChat, which attaches the strict look-ray target.
    await A.page.keyboard.press('KeyT'); await sleep(260);
    const opened = await chatState(A);
    await A.page.keyboard.type('/spawnbot Scout'); await sleep(140);
    const typed = await chatState(A);
    check('real T opens the chat composer and typing /spawnbot Scout is ordinary literal input until Enter',
      opened.open && opened.active === 'chat-input' && typed.open && typed.input === '/spawnbot Scout' && typed.messages.length === 0 && room.agents.bots.size === 0, { opened, typed });
    await A.page.keyboard.press('Enter');
    let spawned = false;
    try { spawned = await waitUntil(() => room.agents.bots.size === 1 && room.world.players.has('bot-1') && room.agents.bots.get('bot-1').player.ready, 3500, 'spawnbot command result'); } catch (e) { spawned = false; }
    const bot = room.world.players.get('bot-1'), rec = room.agents.get('bot-1');
    await A.page.waitForFunction(() => __island.chat.messages.some((m) => m.system === true && m.text.includes('Spawned Scout')), { timeout: 3000 }).catch(() => {});
    const afterSend = await chatState(A);
    check('Enter sends the real chat command; server spawns Scout as a ready server-owned blue player at the exact ray-hit ground point on the authoritative terrain',
      spawned && bot && rec && bot.isBot && bot.name === 'Scout' && bot.teamId === 'blue' && bot.tool === 'axe' && bot.alive && bot.health === 100 &&
      near(bot.x, aimed.hit.x, 0.0001) && near(bot.z, aimed.hit.z, 0.0001) && near(bot.y, terrain.sampleTerrain(bot.x, bot.z), 1e-9) && rec.inventory.filter(Boolean).length === 2 && rec.inventory[0].id === 'axe' && rec.inventory[1].id === 'pickaxe' &&
      !room.clients.has(bot.id) && room.clients.size === 2, { spawned, bot: { id: bot && bot.id, name: bot && bot.name, x: bot && bot.x, y: bot && bot.y, z: bot && bot.z, tool: bot && bot.tool }, aimedHit: aimed.hit });
    check('the UI closes chat back to gameplay on Enter, shows a Dust system confirmation, and does not echo /spawnbot Scout as player chat',
      !afterSend.open && afterSend.input === '' && afterSend.messages.some((m) => m.system === true && m.name === 'Dust' && m.text.includes('Spawned Scout (bot-1)')) &&
      afterSend.dom.some((l) => l.cls.includes('chat-line') && l.cls.includes('system') && l.name === 'Dust' && l.text.includes('Spawned Scout')) &&
      !afterSend.messages.some((m) => m.text.includes('/spawnbot Scout')) && afterSend.messages.filter((m) => m.system).length === 1, afterSend);
    let remoteA = false, remoteB = false;
    for (const p of [A, B]) {
      await p.page.waitForFunction(({ id, hit }) => { const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.id === id); return !!(r && r.ready && r.isBot && r.avatarVisible && r.target && Math.abs(r.target.x - hit.x) < 0.001 && Math.abs(r.target.z - hit.z) < 0.001); }, { timeout: 5000 }, { id: bot.id, hit: aimed.hit }).catch(() => {});
    }
    remoteA = await ev(A, ({ id, hit }) => { const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.id === id); return !!(r && r.ready && r.isBot && r.avatarVisible && r.teamId === 'blue' && r.target && r.target.tool === 'axe' && Math.abs(r.x - hit.x) < 0.15 && Math.abs(r.z - hit.z) < 0.15 && Math.abs(r.y - hit.y) < 0.08); }, { id: bot.id, hit: aimed.hit });
    remoteB = await ev(B, ({ id, hit }) => { const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.id === id); return !!(r && r.ready && r.isBot && r.avatarVisible && r.teamId === 'blue' && r.target && r.target.tool === 'axe' && Math.abs(r.x - hit.x) < 0.15 && Math.abs(r.z - hit.z) < 0.15 && Math.abs(r.y - hit.y) < 0.08); }, { id: bot.id, hit: aimed.hit });
    const views = [];
    for (const p of pages) {
      const remote = await ev(p, (id) => { const r = __island.multiplayer.remotePlayers.find((q) => q.id === id); return r ? { id: r.id, name: r.name, isBot: r.isBot, teamId: r.teamId, x: r.x, y: r.y, z: r.z, ready: r.ready, visible: r.avatarVisible, health: r.health, tool: r.target && r.target.tool } : null; }, bot.id);
      const rows = await ev(p, () => [...document.querySelectorAll('#mp-players .mp-player')].map((e) => ({ text: e.textContent.replace(/\s+/g, ' ').trim(), entity: e.dataset.entity || 'human', team: e.dataset.team || null })));
      views.push({ name: p.name, remote, rows });
    }
    check('the spawned bot appears on BOTH real clients as the normal visible remote avatar (name/tag/tool), at the looked-at position and in the roster as BOT · blue',
      remoteA && remoteB && views.every((v) => v.remote && v.remote.name === 'Scout' && v.remote.isBot && v.remote.teamId === 'blue' && v.remote.ready && v.remote.visible && v.remote.health === 100 && v.remote.tool === 'axe' &&
        v.rows.some((row) => row.entity === 'bot' && row.team === 'blue' && row.text.includes('Scout') && /BOT · blue/i.test(row.text)) && v.rows.length === 3),
      { remoteA, remoteB, views });
    const bobChat = await chatState(B);
    check('Bob receives the same Dust success confirmation live, with no client errors on either page',
      bobChat.messages.some((m) => m.system && m.name === 'Dust' && m.text.includes('Spawned Scout (bot-1)')) && bobChat.dom.some((l) => l.cls.includes('system')) && pages.every((p) => p.errs.length === 0),
      { bobChat, errors: pages.map((p) => p.errs.slice(0, 4)) });
    await front(A, 280);
    if (process.env.SHOT) {
      // Step the observer back and slightly uphill for clear inspection
      // evidence of Scout standing at the commanded ground position.
      await ev(A, (id) => {
        const I = __island; I.warp(212.4, 112.6); I.tick(0.001); I.camera.updateMatrixWorld(true);
        const r = I.multiplayer.remotePlayers.find((q) => q.id === id), c = I.camera.position;
        const dx = r.x - c.x, dy = r.y + 1.15 - c.y, dz = r.z - c.z;
        I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); I.tick(0.001); I.multiplayer.syncNow();
      }, bot.id);
      await sleep(420);
      await A.page.screenshot({ path: path.join(__dirname, 'agents_spawnbot_chat.png') });
    }

    // Optional custom name through actual input, at a second ground spot.
    const aim2 = await aimAtGround(A, 214.9, 118.5);
    await sleep(100);
    await A.page.keyboard.press('KeyT'); await sleep(230);
    await A.page.keyboard.type('/spawnbot   Nova Prime'); await sleep(120);
    await A.page.keyboard.press('Enter');
    let second = false;
    try { second = await waitUntil(() => room.world.players.has('bot-2'), 3000, 'second spawnbot'); } catch (e) { second = false; }
    const nova = room.world.players.get('bot-2');
    await A.page.waitForFunction(() => __island.chat.messages.some((m) => m.system === true && m.text.includes('Spawned Nova Prime')), { timeout: 3000 }).catch(() => {});
    check('a second real chat command accepts a custom trimmed multi-word name and spawns another distinct bot at the newly looked-at ground point',
      second && nova && nova.name === 'Nova Prime' && nova.isBot && nova.teamId === 'blue' && bot.id === 'bot-1' && near(nova.x, aim2.hit.x, 0.0001) && near(nova.z, aim2.hit.z, 0.0001) && near(nova.y, terrain.sampleTerrain(nova.x, nova.z), 1e-9) &&
      room.agents.bots.size === 2 && (await chatState(A)).messages.some((m) => m.system && m.text.includes('Spawned Nova Prime (bot-2)')),
      { second, nova: nova && { id: nova.id, name: nova.name, x: nova.x, y: nova.y, z: nova.z }, aim2 });
    await sleep(180);

    // Sky aim: strict ray has no hit, server explains privately and no bot appears.
    await B.page.waitForFunction(() => document.visibilityState === 'visible').catch(() => {});
    const beforeFail = { bots: room.agents.bots.size, bobMsgs: (await chatState(B)).messages.length, aliceMsgs: (await chatState(A)).messages.length };
    await ev(A, () => { const I = __island; I.setPitch(0.75); I.tick(0.001); I.camera.updateMatrixWorld(true); I.multiplayer.syncNow(); const v = screenToGround(window.innerWidth / 2, window.innerHeight / 2, { strict: true }); window.__strictSkyNull = v === null; });
    const skyNull = await ev(A, () => window.__strictSkyNull === true);
    await sleep(130);
    await A.page.keyboard.press('KeyT'); await sleep(220); await A.page.keyboard.type('/spawnbot SkyBot'); await sleep(110); await A.page.keyboard.press('Enter');
    await sleep(650);
    const aErr = await chatState(A), bAfterFail = await chatState(B);
    check('looking at the sky sends no fabricated target: strict ray is null, the server replies privately "Aim at the ground", no bot is created or chat broadcast to Bob',
      skyNull && aErr.messages.length === beforeFail.aliceMsgs + 1 && aErr.messages[aErr.messages.length - 1].system === true && /Aim at the ground/.test(aErr.messages[aErr.messages.length - 1].text) &&
      room.agents.bots.size === beforeFail.bots && !room.world.players.has('bot-3') && bAfterFail.messages.length === beforeFail.bobMsgs && !bAfterFail.messages.some((m) => /Aim at the ground/.test(m.text)),
      { skyNull, beforeFail, aErr: aErr.messages.slice(-2), bAfterFail: bAfterFail.messages.slice(-2), bots: room.agents.bots.size });
    // /help is also private, and ordinary chat still works after commands.
    await A.page.keyboard.press('KeyT'); await sleep(200); await A.page.keyboard.type('/help'); await sleep(100); await A.page.keyboard.press('Enter'); await sleep(420);
    const helpA = await chatState(A), helpB = await chatState(B);
    await A.page.keyboard.press('KeyT'); await sleep(200); await A.page.keyboard.type('chat still works'); await sleep(100); await A.page.keyboard.press('Enter'); await sleep(500);
    const finalA = await chatState(A), finalB = await chatState(B);
    check('/help is a private system reply naming /spawnbot; normal chat afterward still reaches both clients, and both real pages stayed free of console/page errors',
      helpA.messages.slice(-1)[0].system && helpA.messages.slice(-1)[0].text.includes('/spawnbot [name]') && helpB.messages.length === bAfterFail.messages.length && !helpB.messages.some((m) => m.text.includes('Commands:')) &&
      finalA.messages.some((m) => m.from && m.from !== 'server' && m.text === 'chat still works') && finalB.messages.some((m) => m.text === 'chat still works') && pages.every((p) => p.errs.length === 0) &&
      room.chatLog.every((m) => !m.text.startsWith('/spawnbot')) && room.chatLog.filter((m) => m.system).length === 2, { helpA: helpA.messages.slice(-1), helpB: helpB.messages.slice(-2), finalA: finalA.messages.slice(-1), finalB: finalB.messages.slice(-2), log: room.chatLog, errors: pages.map((p) => p.errs.slice(0, 4)) });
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
