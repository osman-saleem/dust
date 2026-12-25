'use strict';
// Owner-feedback commands/crafting/chat real-browser probe. Self-hosts an
// isolated in-memory server on an ephemeral loopback port (never port 8021 or
// owner state) and uses real Edge pages + the existing isolated virtual input.
// Run from the repository root:
//   node dbg/owner_feedback_commands_browser.js
// Optional screenshots under .qwen/owner-feedback-commands/:
//   $env:SHOT='1'; node dbg/owner_feedback_commands_browser.js
// Covers:
//   - chat wheel scrolling of #chat-log, containment (canvas/window wheel does
//     not fire), scroll preservation while reading history vs following at
//     the bottom, PageUp/PageDown/Home/End, T/Escape/Enter/Tab behavior
//   - /team_create 3 Red through real T/typing/Enter, replicated to a second
//     browser page
//   - Q crafting UI: Items now includes Furnace/Chest/Small Chest; Weapons
//     shows Bow 200 Wood + 50 Cloth; Ammo shows Arrow 25 Wood + 10 Stone,
//     makes 2; Construction no longer lists chests/furnace
const fs = require('fs');
const path = require('path');
const { createDustServer } = require('../server.js');
const terrain = require('../shared/terrain-height.js');
const puppeteer = require('./virtual_input.js');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SHOT = !!process.env.SHOT;
const SHOT_DIR = process.env.SHOT_DIR || path.join(__dirname, '..', '.qwen', 'owner-feedback-commands');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitUntil(fn, ms = 6000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < ms) { if (await fn()) return true; await sleep(20); }
  throw new Error('timed out waiting for ' + label);
}
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(detail); } })()));
}
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;

(async () => {
  let server = null, browser = null;
  try {
    if (SHOT) fs.mkdirSync(SHOT_DIR, { recursive: true });
    server = createDustServer({ persistence: false });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const port = server.address().port;
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const roomName = 'ucbr_' + Date.now();
    const pages = [];
    async function open(name) {
      const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
      const errs = []; page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
      const p = { page, name, errs }; pages.push(p);
      await page.goto('http://127.0.0.1:' + port + '/index.html?room=' + roomName + '&name=' + name, { waitUntil: 'domcontentloaded', timeout: 180000 });
      await page.waitForFunction('window.__island && __island.multiplayer && __island.chat && __island.multiplayer.online === true && __island.vitals', { timeout: 75000 });
      await sleep(300);
      await page.evaluate(() => { const o = document.getElementById('overlay'); if (o) o.style.display = 'none'; });
      return p;
    }
    const shot = async (p, file) => { if (SHOT) await p.page.screenshot({ path: path.join(SHOT_DIR, file) }); };
    const front = async (p, ms = 240) => { await p.page.bringToFront(); await p.page.waitForFunction(() => document.visibilityState === 'visible', { timeout: 2000 }).catch(() => {}); await sleep(ms); };
    const A = await open('Alice'), B = await open('Bob');
    const room = server.dustRooms.get(roomName);
    const ev = (p, fn, arg) => p.page.evaluate(fn, arg);
    await front(B, 250); await front(A, 250);
    await A.page.mouse.click(640, 360); await sleep(650);
    const ready = await ev(A, () => ({ locked: document.pointerLockElement === __island.renderer.domElement, chatOpen: __island.chat.open, started: __island.started }));
    check('two isolated browser pages are online; Alice has pointer control, chat is closed and the server is self-hosted on an ephemeral port (not 8021)',
      ready.locked && ready.started && !ready.chatOpen && room && room.clients.size === 2 && port !== 8021 && (await ev(B, () => __island.multiplayer.online === true)),
      { ready, port, clients: room && room.clients.size });

    // ---- Build a real chat backlog through the server's ordinary broadcast ----
    const pushServerChat = (text, name = 'Backlog') => {
      const rec = { id: ++room.chatSeq, from: 'p_backlog', name, color: '#9dd8ff', text, at: Date.now() };
      room.chatLog.push(rec);
      while (room.chatLog.length > 200) room.chatLog.shift();
      room.broadcast({ t: 'chat', ...rec });
    };
    for (let i = 1; i <= 45; i++) pushServerChat('backlog line ' + String(i).padStart(2, '0') + ' - scrollable chat history entry');
    await waitUntil(async () => (await ev(A, () => document.querySelectorAll('#chat-log .chat-line').length)) === 45, 5000, '45 backlog lines');
    const closedStyle = await ev(A, () => { const c = document.getElementById('chat'), l = document.getElementById('chat-log'); return { chatPe: getComputedStyle(c).pointerEvents, logPe: getComputedStyle(l).pointerEvents, visible: c.classList.contains('visible'), open: __island.chat.open, max: l.scrollHeight - l.clientHeight, top: l.scrollTop }; });
    check('with chat closed, the log is not wheel-interactive (pointer-events none) and already follows the newest backlog line at the bottom',
      closedStyle.visible && !closedStyle.open && closedStyle.chatPe === 'none' && closedStyle.logPe === 'none' && closedStyle.max > 200 && Math.abs(closedStyle.top - closedStyle.max) <= 2,
      closedStyle);

    // Real T opens the composer; the log becomes scrollable and starts at newest.
    await A.page.keyboard.press('KeyT'); await sleep(280);
    const opened = await ev(A, () => {
      const I = __island, c = document.getElementById('chat'), l = document.getElementById('chat-log');
      return { open: I.chat.open, cls: c.classList.contains('open'), active: document.activeElement && document.activeElement.id, input: document.getElementById('chat-input').value,
        chatPe: getComputedStyle(c).pointerEvents, logPe: getComputedStyle(l).pointerEvents, overflowY: getComputedStyle(l).overflowY,
        top: l.scrollTop, max: l.scrollHeight - l.clientHeight, height: l.scrollHeight, client: l.clientHeight, locked: !!document.pointerLockElement };
    });
    check('real T opens chat: composer focused, cursor released, #chat/#chat-log pointer-events auto with an overflowing scrollable log positioned at the newest line',
      opened.open && opened.cls && opened.active === 'chat-input' && opened.input === '' && opened.chatPe === 'auto' && opened.logPe === 'auto' && opened.overflowY === 'auto' &&
      opened.max > 200 && Math.abs(opened.top - opened.max) <= 2 && !opened.locked, opened);

    // Instrument wheel routing: any leak to the canvas/build listener or window
    // bubble phase is a failure; a capture listener records the real target.
    await ev(A, () => {
      window.__ucWheel = { windowBubble: 0, canvas: 0, logWheel: 0, docTargets: [], logTargets: [] };
      window.addEventListener('wheel', () => { window.__ucWheel.windowBubble++; });
      __island.renderer.domElement.addEventListener('wheel', () => { window.__ucWheel.canvas++; });
      document.addEventListener('wheel', (e) => { window.__ucWheel.docTargets.push(e.target && (e.target.id || e.target.className || e.target.tagName) || ''); }, true);
      document.getElementById('chat-log').addEventListener('wheel', (e) => { window.__ucWheel.logWheel++; window.__ucWheel.logTargets.push(e.target && (e.target.id || e.target.className || e.target.tagName) || ''); });
    });
    const rects = await ev(A, () => { const l = document.getElementById('chat-log').getBoundingClientRect(), i = document.getElementById('chat-input').getBoundingClientRect(); return { log: { x: l.left + l.width / 2, y: l.top + l.height / 2, left: l.left, top: l.top, width: l.width, height: l.height }, input: { x: i.left + i.width / 2, y: i.top + i.height / 2 } }; });
    // A real WheelEvent (with a proper deltaY) dispatched at the on-screen point
    // through elementFromPoint, exactly the target a native mouse wheel hits.
    // virtual_input's generic wheel helper builds a MouseEvent, which drops
    // wheel deltas; other wheel probes dispatch WheelEvent for the same reason.
    const wheelAt = (x, y, deltaY) => ev(A, ({ x, y, deltaY }) => {
      const target = document.elementFromPoint(x, y) || document.documentElement;
      const e = new WheelEvent('wheel', { deltaY, deltaX: 0, deltaMode: 0, bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y });
      target.dispatchEvent(e);
      return { target: target.id || target.className || target.tagName, deltaY: e.deltaY, defaultPrevented: e.defaultPrevented };
    }, { x, y, deltaY });

    // ---- Mouse wheel over the log scrolls it and stays contained ----
    await A.page.mouse.move(rects.log.x, rects.log.y);
    const wUp = await wheelAt(rects.log.x, rects.log.y, -120); await sleep(120);
    const afterUp = await ev(A, () => { const l = document.getElementById('chat-log'); return { top: l.scrollTop, max: l.scrollHeight - l.clientHeight }; });
    const wDown = await wheelAt(rects.log.x, rects.log.y, 60); await sleep(120);
    const afterDown = await ev(A, () => { const l = document.getElementById('chat-log'); return { top: l.scrollTop, max: l.scrollHeight - l.clientHeight }; });
    const wheelState = await ev(A, () => ({ ...window.__ucWheel, chatOpen: __island.chat.open, top: document.getElementById('chat-log').scrollTop }));
    check('mouse wheel up/down over the open #chat-log scrolls it by the wheel delta (synthetic wheel events reach the log target), stays contained: zero canvas wheel handler calls and zero window-bubble leaks',
      afterUp.top < opened.max - 40 && near(afterUp.top, Math.max(0, opened.top - 120), 4) &&
      near(afterDown.top, Math.min(afterUp.max, afterUp.top + 60), 4) && afterDown.top > afterUp.top &&
      wheelState.logWheel === 2 && wheelState.windowBubble === 0 && wheelState.canvas === 0 && wheelState.chatOpen === true &&
      wheelState.logTargets.every((t) => /chat-log|chat-line|chat-text|chat-name/.test(String(t))) && wUp.deltaY === -120 && wUp.defaultPrevented && wDown.defaultPrevented,
      { opened, afterUp, afterDown, wheelState, wUp, wDown });
    await shot(A, 'chat_scrolled_up.png');

    // Wheel over the composer is swallowed (no scroll, no leak to world/build).
    await A.page.mouse.move(rects.input.x, rects.input.y);
    const wForm = await wheelAt(rects.input.x, rects.input.y, 120); await sleep(100);
    const wheelForm = await ev(A, () => ({ ...window.__ucWheel, top: document.getElementById('chat-log').scrollTop, open: __island.chat.open }));
    check('wheeling over the chat composer is swallowed: the log does not jump, the canvas/window wheel handlers still never fire, and chat stays open',
      wheelForm.top === wheelState.top && wheelForm.logWheel === 2 && wheelForm.windowBubble === 0 && wheelForm.canvas === 0 && wheelForm.open === true && wheelForm.docTargets.length >= 3 && wForm.defaultPrevented && wheelForm.docTargets[wheelForm.docTargets.length - 1] === 'chat-input',
      { wheelForm, wheelState, wForm });

    // ---- New messages: preserve a scrolled-up reader's place, follow at bottom ----
    await ev(A, () => { const l = document.getElementById('chat-log'); l.scrollTop = Math.round((l.scrollHeight - l.clientHeight) * 0.35); });
    const mid = await ev(A, () => { const l = document.getElementById('chat-log'); return { top: l.scrollTop, max: l.scrollHeight - l.clientHeight, lines: l.children.length }; });
    pushServerChat('new message while the reader is scrolled up');
    await waitUntil(async () => (await ev(A, () => document.querySelectorAll('#chat-log .chat-line').length)) === mid.lines + 1 && (await ev(A, () => __island.chat.messages.some((m) => m.text === 'new message while the reader is scrolled up'))), 4000, 'new message while scrolled up');
    await sleep(80);
    const afterMidMsg = await ev(A, () => { const l = document.getElementById('chat-log'); return { top: l.scrollTop, max: l.scrollHeight - l.clientHeight, lines: l.children.length }; });
    check('a new message arriving while the reader is scrolled up preserves their scroll position and does NOT yank the log to the bottom',
      mid.top > 0 && mid.top < mid.max - 40 && near(afterMidMsg.top, mid.top, 2) && afterMidMsg.top < afterMidMsg.max - 40 && afterMidMsg.lines === mid.lines + 1,
      { mid, afterMidMsg });
    await ev(A, () => { const l = document.getElementById('chat-log'); l.scrollTop = l.scrollHeight; });
    const atBottom = await ev(A, () => { const l = document.getElementById('chat-log'); return { top: l.scrollTop, max: l.scrollHeight - l.clientHeight, lines: l.children.length }; });
    pushServerChat('new message while the reader is at the bottom');
    await waitUntil(async () => (await ev(A, () => document.querySelectorAll('#chat-log .chat-line').length)) === atBottom.lines + 1 && (await ev(A, () => __island.chat.messages.some((m) => m.text === 'new message while the reader is at the bottom'))), 4000, 'new message at bottom');
    await sleep(80);
    const afterBottomMsg = await ev(A, () => { const l = document.getElementById('chat-log'); return { top: l.scrollTop, max: l.scrollHeight - l.clientHeight }; });
    check('a new message arriving while the reader is at the bottom follows the newest line (log stays pinned to the bottom)',
      Math.abs(atBottom.top - atBottom.max) <= 2 && afterBottomMsg.top >= atBottom.max && Math.abs(afterBottomMsg.top - afterBottomMsg.max) <= 2,
      { atBottom, afterBottomMsg });

    // ---- Keyboard scrolling while chat is open (input keeps focus/value) ----
    await A.page.keyboard.press('PageUp'); await sleep(100);
    const kPageUp = await ev(A, () => { const l = document.getElementById('chat-log'); return { top: l.scrollTop, max: l.scrollHeight - l.clientHeight, client: l.clientHeight, active: document.activeElement && document.activeElement.id, input: document.getElementById('chat-input').value, open: __island.chat.open }; });
    await A.page.keyboard.press('Home'); await sleep(90);
    const kHome = await ev(A, () => { const l = document.getElementById('chat-log'); return { top: l.scrollTop, active: document.activeElement && document.activeElement.id }; });
    await A.page.keyboard.press('PageDown'); await sleep(100);
    const kPageDown = await ev(A, () => { const l = document.getElementById('chat-log'); return { top: l.scrollTop, max: l.scrollHeight - l.clientHeight, client: l.clientHeight }; });
    await A.page.keyboard.press('End'); await sleep(90);
    const kEnd = await ev(A, () => { const l = document.getElementById('chat-log'); return { top: l.scrollTop, max: l.scrollHeight - l.clientHeight, active: document.activeElement && document.activeElement.id, input: document.getElementById('chat-input').value, open: __island.chat.open }; });
    const pageStep = Math.max(40, kPageUp.client - 32);
    check('PageUp/PageDown/Home/End scroll the open chat log: PageUp steps up by a page, Home jumps to oldest, PageDown steps down, End jumps to newest; focus stays in the composer and chat stays open',
      kPageUp.top < atBottom.max - 30 && near(kPageUp.top, Math.max(0, kPageUp.max - pageStep), 3) && kPageUp.active === 'chat-input' && kPageUp.open && kPageUp.input === '' &&
      kHome.top === 0 && kHome.active === 'chat-input' &&
      kPageDown.top > 0 && near(kPageDown.top, Math.min(kPageDown.max, pageStep), 3) &&
      Math.abs(kEnd.top - kEnd.max) <= 2 && kEnd.active === 'chat-input' && kEnd.open && kEnd.input === '',
      { atBottom, kPageUp, kHome, kPageDown, kEnd, pageStep });

    // ---- T / Escape / Tab / Enter behavior kept ----
    await A.page.keyboard.press('Escape'); await sleep(320);
    const escClosed = await ev(A, () => ({ open: __island.chat.open, cls: document.getElementById('chat').classList.contains('open'), active: document.activeElement && document.activeElement.id, input: document.getElementById('chat-input').value, locked: !!document.pointerLockElement }));
    await A.page.keyboard.press('KeyT'); await sleep(260);
    const reopened = await ev(A, () => ({ open: __island.chat.open, active: document.activeElement && document.activeElement.id }));
    await A.page.keyboard.type('discard with tab'); await sleep(100);
    await A.page.keyboard.press('Tab'); await sleep(320);
    const tabClosed = await ev(A, () => ({ open: __island.chat.open, cls: document.getElementById('chat').classList.contains('open'), input: document.getElementById('chat-input').value, sentTab: __island.chat.messages.some((m) => m.text === 'discard with tab') }));
    const tabServerSent = room.chatLog.some((m) => m.text === 'discard with tab');
    check('Escape closes chat (drops focus); T reopens it; Tab closes and discards typed text without sending it to the server',
      escClosed.open === false && escClosed.cls === false && escClosed.active !== 'chat-input' && escClosed.input === '' &&
      reopened.open === true && reopened.active === 'chat-input' &&
      tabClosed.open === false && tabClosed.cls === false && tabClosed.input === '' && tabClosed.sentTab === false && tabServerSent === false,
      { escClosed, reopened, tabClosed, tabServerSent });
    await sleep(260); // closeChat(Tab) requests lock; give the emulated lock a beat
    await A.page.keyboard.press('KeyT'); await sleep(260);
    await A.page.keyboard.type('hello chat scroll'); await sleep(100);
    const beforeEnter = await ev(A, () => ({ open: __island.chat.open, input: document.getElementById('chat-input').value, active: document.activeElement && document.activeElement.id }));
    await A.page.keyboard.press('Enter');
    const sentOk = await waitUntil(async () => room.chatLog.some((m) => m.text === 'hello chat scroll'), 3000, 'Enter chat send').catch(() => false);
    await sleep(200);
    const afterEnter = await ev(A, () => ({ open: __island.chat.open, input: document.getElementById('chat-input').value, own: [...document.querySelectorAll('#chat-log .chat-line.own .chat-text')].some((e) => e.textContent === 'hello chat scroll'), messages: __island.chat.messages.filter((m) => m.text === 'hello chat scroll').length }));
    const aliceId = await ev(A, () => __island.multiplayer.id);
    check('T + typing + Enter still sends ordinary chat: the server logs/broadcasts the message, the closed composer clears, and the own line is rendered',
      beforeEnter.open && beforeEnter.input === 'hello chat scroll' && beforeEnter.active === 'chat-input' && sentOk &&
      afterEnter.open === false && afterEnter.input === '' && afterEnter.own === true && afterEnter.messages === 1 && room.chatLog.some((m) => m.text === 'hello chat scroll' && m.from === aliceId),
      { beforeEnter, sentOk, afterEnter });
    await sleep(300);

    // ---- /team_create through real T/typing/Enter, replicated to both pages ----
    const targetXZ = { x: 216.25, z: 116.55 };
    await ev(A, ({ x, z }) => {
      const I = __island; I.camera.updateMatrixWorld(true);
      const gy = I.groundAt(x, z), c = I.camera.position, dx = x - c.x, dy = gy - c.y, dz = z - c.z;
      I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); I.tick(0.001); I.camera.updateMatrixWorld(true); I.multiplayer.syncNow();
    }, targetXZ);
    await sleep(180);
    await A.page.keyboard.press('KeyT'); await sleep(260);
    await A.page.keyboard.type('/team_create 3 Red'); await sleep(120);
    const typedTeam = await ev(A, () => ({ open: __island.chat.open, input: document.getElementById('chat-input').value, bots: __island.multiplayer.remotePlayers.filter((r) => r.isBot).length }));
    await A.page.keyboard.press('Enter');
    let teamSpawned = false;
    try { teamSpawned = await waitUntil(() => room.agents.bots.size === 3 && ['bot-1', 'bot-2', 'bot-3'].every((id) => room.agents.get(id) && room.agents.get(id).player.ready), 5000, 'team_create bots'); } catch (e) { teamSpawned = false; }
    await A.page.waitForFunction(() => __island.chat.messages.some((m) => m.system === true && m.text.includes('Created team "Red" with 3 bots')), { timeout: 4000 }).catch(() => {});
    const teamRecs = ['bot-1', 'bot-2', 'bot-3'].map((id) => room.agents.get(id)).filter(Boolean);
    const team = teamRecs.map((rec) => ({ id: rec.id, name: rec.player.name, teamId: rec.player.teamId, tool: rec.player.tool, x: rec.player.x, y: rec.player.y, z: rec.player.z, alive: rec.player.alive, inv: rec.inventory.filter(Boolean).map((s) => s.id + 'x' + s.count).sort().join(',') }));
    const tPts = team.map((b) => ({ x: b.x, z: b.z }));
    const adjacent = tPts.length === 3 ? [Math.hypot(tPts[1].x - tPts[0].x, tPts[1].z - tPts[0].z), Math.hypot(tPts[2].x - tPts[1].x, tPts[2].z - tPts[1].z)] : [];
    const teamMid = tPts.length === 3 ? { x: (tPts[0].x + tPts[2].x) / 2, z: (tPts[0].z + tPts[2].z) / 2 } : null;
    const afterTeam = await ev(A, () => ({ open: __island.chat.open, input: document.getElementById('chat-input').value, sys: __island.chat.messages.filter((m) => m.system === true).map((m) => m.text).filter((t) => t.includes('Created team')), echo: __island.chat.messages.some((m) => m.text.includes('/team_create')), remoteBots: __island.multiplayer.remotePlayers.filter((r) => r.isBot).map((r) => ({ id: r.id, name: r.name, teamId: r.teamId, ready: r.ready, visible: r.avatarVisible })) }));
    check('real chat `/team_create 3 Red` spawns three Rock + Torch starter bots on team Red in a perpendicular 1.4 m-spaced line at the aimed ground; A sees the Dust confirmation and the closed composer, with no slash echo',
      typedTeam.open && typedTeam.input === '/team_create 3 Red' && typedTeam.bots === 0 && teamSpawned &&
      team.map((b) => b.name).join('|') === 'Red 1|Red 2|Red 3' && team.every((b) => b.teamId === 'Red' && b.tool === 'rock' && b.alive && b.inv === 'rockx1,torchx1') &&
      adjacent.every((d) => near(d, 1.4, 0.02)) && teamMid && Math.hypot(teamMid.x - targetXZ.x, teamMid.z - targetXZ.z) < 0.6 &&
      team.every((b) => near(b.y, terrain.sampleTerrain(b.x, b.z), 0.12)) &&
      afterTeam.open === false && afterTeam.input === '' && afterTeam.sys.length === 1 && afterTeam.sys[0].includes('Red 1 (bot-1)') && afterTeam.sys[0].includes('Red 3 (bot-3)') && afterTeam.echo === false &&
      afterTeam.remoteBots.length === 3 && afterTeam.remoteBots.every((r) => r.teamId === 'Red' && r.ready && r.visible),
      { typedTeam, teamSpawned, team, adjacent, teamMid, targetXZ, afterTeam });
    let bobBots = [];
    try { await waitUntil(async () => (await ev(B, () => __island.multiplayer.remotePlayers.filter((r) => r.isBot && r.ready).length)) >= 3, 5000, 'Bob remote bots'); } catch (e) { /* checked below */ }
    bobBots = await ev(B, () => __island.multiplayer.remotePlayers.filter((r) => r.isBot).map((r) => ({ id: r.id, name: r.name, teamId: r.teamId, ready: r.ready, visible: r.avatarVisible })));
    check('the /team_create bots are replicated to the second real browser page as visible ready Red bots (ordinary remote players)',
      bobBots.length === 3 && bobBots.every((r) => r.teamId === 'Red' && r.ready && r.visible) && bobBots.map((r) => r.name).sort().join('|') === 'Red 1|Red 2|Red 3',
      { bobBots });
    await sleep(300);

    // ---- Q crafting UI: dynamic categories/recipes, new Items groups + bow/arrow ----
    await front(A, 220);
    await A.page.keyboard.press('KeyQ'); await sleep(320);
    const craftOpen = await ev(A, () => ({ open: __island.crafting.open, active: __island.crafting.activeCategory, nav: [...document.querySelectorAll('#craft-nav .craft-nav-btn')].map((b) => ({ text: b.textContent, cat: b.dataset.craftCategory })) }));
    const readCards = () => ev(A, () => [...document.querySelectorAll('#craft-recipes .craft-recipe')].map((c) => ({
      id: c.dataset.recipe, name: c.querySelector('.craft-recipe-name').textContent,
      costs: [...c.querySelectorAll('.craft-cost')].map((x) => x.textContent),
      yieldText: c.querySelector('.craft-yield') ? c.querySelector('.craft-yield').textContent : '',
      time: c.querySelector('.craft-recipe-time').textContent, icon: (c.querySelector('.craft-recipe-icon') || {}).style ? c.querySelector('.craft-recipe-icon').style.backgroundImage : '',
    })));
    const itemsCards = await readCards();
    await shot(A, 'crafting_items.png');
    await puppeteer.clickSelector(A.page, '[data-craft-category="weapons"]'); await sleep(180);
    const weaponsCards = await readCards();
    const weaponsTitle = await ev(A, () => document.getElementById('craft-category-title').textContent);
    await shot(A, 'crafting_weapons.png');
    await puppeteer.clickSelector(A.page, '[data-craft-category="ammo"]'); await sleep(180);
    const ammoCards = await readCards();
    const ammoTitle = await ev(A, () => document.getElementById('craft-category-title').textContent);
    await shot(A, 'crafting_ammo.png');
    await puppeteer.clickSelector(A.page, '[data-craft-category="construction"]'); await sleep(180);
    const constructionCards = await readCards();
    const bowCard = weaponsCards.find((c) => c.id === 'bow'), arrowCard = ammoCards.find((c) => c.id === 'arrow');
    check('real Q crafting UI renders all 8 categories dynamically and the Items tab now holds Furnace, Sleeping Bag, Chest and Small Chest (not Construction) with the shared names/icons/costs',
      craftOpen.open && craftOpen.nav.length === 8 && craftOpen.nav.map((n) => n.cat).join(',') === 'items,tools,construction,clothing,ammo,medical,weapons,miscellaneous' &&
      itemsCards.map((c) => c.id).join(',') === 'furnace,sleeping_bag,chest,small_chest' &&
      itemsCards.map((c) => c.name).join('|') === 'Furnace|Sleeping Bag|Chest|Small Chest' &&
      itemsCards.every((c) => c.time === '5s' && /data:image\/png;base64,/.test(c.icon)) &&
      itemsCards.find((c) => c.id === 'chest').costs.join('|') === '250 Wood' && itemsCards.find((c) => c.id === 'small_chest').costs.join('|') === '100 Wood' &&
      itemsCards.find((c) => c.id === 'furnace').costs.join('|') === '200 Stone|100 Wood',
      { craftOpen, itemsCards });
    check('real Weapons tab shows Bow costing exactly 200 Wood + 50 Cloth (1 bow, 5 s) alongside Rifle/Uzi/C4; Ammo tab shows Arrow costing 25 Wood + 10 Stone and explicitly making 2 arrows',
      weaponsTitle === 'Weapons' && bowCard && bowCard.name === 'Bow' && bowCard.costs.join('|') === '200 Wood|50 Cloth' && bowCard.yieldText === '' && bowCard.time === '5s' && /data:image\/png;base64,/.test(bowCard.icon) &&
      ['rifle', 'uzi', 'c4'].every((id) => weaponsCards.some((c) => c.id === id)) &&
      ammoTitle === 'Ammo' && arrowCard && arrowCard.name === 'Arrow' && arrowCard.costs.join('|') === '25 Wood|10 Stone' && arrowCard.yieldText === 'makes 2' && arrowCard.time === '5s' && /data:image\/png;base64,/.test(arrowCard.icon) &&
      ['gunpowder', '9mm', 'rifle_ammo'].every((id) => ammoCards.some((c) => c.id === id)),
      { weaponsTitle, bowCard, ammoTitle, arrowCard, weapons: weaponsCards.map((c) => c.id), ammo: ammoCards.map((c) => c.id) });
    check('real Construction tab no longer lists Furnace, Chest or Small Chest; it still lists building recipes (Building Plan, Hammer, Ladder, Code Lock, Wood/Metal/Armored Door, Tool Cupboard)',
      !constructionCards.some((c) => ['furnace', 'chest', 'small_chest'].includes(c.id)) &&
      ['build_plan', 'hammer', 'ladder', 'code_lock', 'door', 'metal_door', 'armored_door', 'tool_cupboard'].every((id) => constructionCards.some((c) => c.id === id)),
      { constructionCards: constructionCards.map((c) => c.id) });

    const allErrs = pages.flatMap((p) => p.errs);
    check('no console or page errors occurred during chat scrolling, key handling, /team_create, replication or crafting-tab rendering',
      allErrs.length === 0, allErrs.slice(0, 8));
  } catch (e) {
    check('probe completed without an unexpected exception', false, e && e.stack || String(e));
  } finally {
    try { if (browser) await browser.close(); } catch (e) { /* ignore */ }
    try { if (server) await server.dustShutdown(); } catch (e) { /* ignore */ }
  }
  const passed = checks.filter(Boolean).length;
  console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1;
})();
