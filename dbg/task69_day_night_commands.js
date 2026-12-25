// `/day` and `/night` authoritative shared-clock commands. Unit persistence
// plus two real Edge clients observing sky/night lighting, confirmation and
// resumed normal clock advance. Run fresh server: SHOT=1 node dbg/task69_day_night_commands.js
'use strict';
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { Room } = require('../server/room');
const { handleChatCommand, DAY_COMMAND_TIME, NIGHT_COMMAND_TIME } = require('../server/commands');
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 2000) : '')); };
  let browser; const errs = [];
  try {
    const room = new Room('timecmd_unit_' + Date.now()); clearInterval(room.timer);
    // Slash commands are operator-only; the fixture identifies as host-local
    // (loopback) exactly like a real browser on the server machine.
    const c = { id: 'ptimecmd0001', name: 'Time Admin', color: '#9dd8ff', remoteAddress: '127.0.0.1', guestId: 'ptimecmd0001', guestName: 'Time Admin', guestColor: '#9dd8ff', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
    room.join(c); c.sent.length = 0;
    const initial = room.world.timeOfDay;
    const night = handleChatCommand(room, c, '/night', {});
    const nightClock = c.sent.find((m) => m.t === 'clock'), nightReply = c.sent.find((m) => m.t === 'chat');
    const nightRecord = room.agents.events ? null : (room.agents.records && room.agents.records.at ? room.agents.records.at(-1) : null);
    check('/night is a real server command: it jumps the shared room clock to midnight (0.75) and broadcasts a clock event to clients', initial === 0.30 && NIGHT_COMMAND_TIME === 0.75 && night.handled && night.command === 'night' && night.ok && night.timeOfDay === 0.75 && room.world.timeOfDay === 0.75 && nightClock && nightClock.timeOfDay === 0.75 && nightReply && /night/i.test(nightReply.text) && nightReply.system === true, { initial, night, nightClock, nightReply });
    check('the command clock change is recorded by the server and included in persistent export/restore', (() => { const saved = JSON.parse(JSON.stringify(room.exportState())); const restored = new Room('timecmd_restore_' + Date.now()); clearInterval(restored.timer); restored.restoreState(saved); const ok = saved.clock && saved.clock.timeOfDay === 0.75 && restored.world.timeOfDay === 0.75; clearInterval(restored.timer); return ok; })(), { exported: room.exportState().clock });
    c.sent.length = 0;
    const day = handleChatCommand(room, c, '  /DAY  ', {});
    const dayClock = c.sent.find((m) => m.t === 'clock'), dayReply = c.sent.find((m) => m.t === 'chat');
    check('/day (case-insensitive with surrounding whitespace) sets authoritative noon 0.25, broadcasts it, and privately confirms the change', day.handled && day.command === 'day' && day.ok && day.timeOfDay === 0.25 && DAY_COMMAND_TIME === 0.25 && room.world.timeOfDay === 0.25 && dayClock && dayClock.timeOfDay === 0.25 && dayReply && /day/i.test(dayReply.text) && dayReply.system === true, { day, dayClock, dayReply });
    c.sent.length = 0; room.world.timeOfDay = 0.61;
    const wrong = handleChatCommand(room, c, '/daylight', {});
    check('a lookalike unknown command is refused normally and does not change the clock or broadcast a clock event', wrong.handled && wrong.ok === false && wrong.reason === 'unknown_command' && room.world.timeOfDay === 0.61 && !c.sent.some((m) => m.t === 'clock'), wrong);
    const help = handleChatCommand(room, c, '/help', {});
    check('/help advertises /day and /night alongside the existing commands', help.ok && /\/day\b/.test(help.message) && /\/night\b/.test(help.message) && help.message.includes('/give'), help.message);
    room.leave(c); clearInterval(room.timer);

    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const roomName = 'timecmd_browser_' + Date.now();
    async function open(name) {
      const p = await browser.newPage(); await p.setViewport({ width: 1280, height: 720 });
      p.on('pageerror', (e) => errs.push('PAGEERROR ' + name + ' ' + e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(name + ' ' + m.text()); });
      await p.goto(`${BASE}/index.html?room=${roomName}&name=${name}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
      await p.waitForFunction('window.__island && window.__island.multiplayer.online === true', { timeout: 120000 });
      await p.bringToFront(); await sleep(180); await p.mouse.click(640, 360); await sleep(650); return p;
    }
    const A = await open('Sunset'), B = await open('Moonrise');
    // Both pages default to the same spawn point. Move the observer a few
    // metres aside so the intentional day/night captures show the sky, island
    // and lighting rather than the inside of a co-located avatar.
    await B.evaluate(() => { const I = __island, p = I.player.pos; I.warp(p.x + 9, p.z + 6); I.tick(0.001); I.multiplayer.syncNow(); });
    await sleep(400);
    const state = (p) => p.evaluate(() => ({ timeOfDay: __island.timeOfDay, dayLength: __island.dayLength, daytime: typeof DustDayCycle !== 'undefined' ? DustDayCycle.isDaytime(__island.timeOfDay) : null, night: __island.viewmodelLighting.nightAmount, sky: '#' + __island.scene.background.getHexString(), starts: __island.inventory.slots.filter(Boolean).length, last: __island.multiplayer.chat.messages.at(-1)?.text || '' }));
    async function talk(p, text) { await p.bringToFront(); await sleep(120); await p.keyboard.press('t'); await sleep(140); await p.keyboard.type(text); await sleep(80); await p.keyboard.press('Enter'); }
    async function shot(name) { if (process.env.SHOT) await A.screenshot({ path: path.join(__dirname, name) }); }
    await talk(A, '/day');
    await A.waitForFunction(() => __island.timeOfDay >= 0.25 && __island.timeOfDay < 0.27 && __island.viewmodelLighting.nightAmount === 0, { timeout: 5000 });
    const aDay = await state(A);
    check('real A chat `/day` immediately makes A daytime: clock near noon, darkness factor 0, bright daytime sky, private Dust confirmation', aDay.timeOfDay >= 0.25 && aDay.timeOfDay < 0.27 && aDay.dayLength === 3600 && aDay.daytime === true && aDay.night === 0 && aDay.sky !== '#0a1230' && /day/i.test(aDay.last), aDay);
    await shot('task69_day_command.png');
    // The shared clock keeps running through the 45-minute light half at
    // 1/5400 per second (not the old 1/600): ~0.9 s of wall time adds ~0.000167.
    const dayAdv1 = (await state(A)).timeOfDay; await sleep(900); const dayAdv2 = (await state(A)).timeOfDay;
    check('after /day the clock resumes the 45-minute light-half rate (~1/5400 per second; 0.9 s adds ~0.00017) instead of the old 1/600 rate', dayAdv2 - dayAdv1 > 0.00007 && dayAdv2 - dayAdv1 < 0.00036 && dayAdv2 < 0.27, { before: dayAdv1, after: dayAdv2, advanceOver900ms: +(dayAdv2 - dayAdv1).toFixed(6) });
    await B.bringToFront();
    await B.waitForFunction(() => __island.timeOfDay >= 0.25 && __island.timeOfDay < 0.275 && __island.viewmodelLighting.nightAmount === 0, { timeout: 5000 });
    const bDay = await state(B), aStillDay = await state(A);
    check('second real client B receives the shared /day clock without sending a command and renders the same daytime', Math.abs(bDay.timeOfDay - aStillDay.timeOfDay) < 0.035 && bDay.night === 0 && aStillDay.night === 0, { bDay, aStillDay });
    await talk(A, '/night');
    await A.waitForFunction(() => __island.timeOfDay >= 0.75 && __island.timeOfDay < 0.775 && __island.viewmodelLighting.nightAmount === 1, { timeout: 5000 });
    const aNight = await state(A);
    check('real A chat `/night` immediately makes A midnight: clock near 0.75, deep-night darkness factor 1, moonlit sky and private Dust confirmation', aNight.timeOfDay >= 0.75 && aNight.timeOfDay < 0.78 && aNight.night === 1 && aNight.sky === '#0a1230' && /night/i.test(aNight.last) && aNight.timeOfDay > 0.75, aNight);
    await shot('task69_night_command.png');
    await B.bringToFront();
    await B.waitForFunction(() => __island.timeOfDay >= 0.75 && __island.timeOfDay < 0.785 && __island.viewmodelLighting.nightAmount === 1, { timeout: 5000 });
    const bNight = await state(B), aNightLater = await state(A), n1 = bNight.timeOfDay; await sleep(1200); const n2 = (await state(B)).timeOfDay;
    check('second real client B renders the same night; the shared clock then keeps advancing at the 15-minute night-half rate (~1/1800 per second; 1.2 s adds ~0.00067) instead of freezing or using the old 1/600 rate', Math.abs(bNight.timeOfDay - aNightLater.timeOfDay) < 0.04 && bNight.night === 1 && aNightLater.night === 1 && bNight.daytime === false && n2 > n1 + 0.0004 && n2 < n1 + 0.0016, { bNight, aNightLater, advanceOver1200ms: +(n2 - n1).toFixed(6) });
    await talk(B, '/day');
    await B.bringToFront();
    await B.waitForFunction(() => __island.timeOfDay >= 0.25 && __island.timeOfDay < 0.275 && __island.viewmodelLighting.nightAmount === 0, { timeout: 5000 });
    const bBackDay = await state(B); await A.bringToFront();
    await A.waitForFunction(() => __island.timeOfDay >= 0.25 && __island.timeOfDay < 0.285 && __island.viewmodelLighting.nightAmount === 0, { timeout: 5000 });
    const aBackDay = await state(A);
    check('the other real client B can issue `/day` too: both return from midnight to bright daytime through the same authoritative command', Math.abs(bBackDay.timeOfDay - aBackDay.timeOfDay) < 0.035 && bBackDay.night === 0 && aBackDay.night === 0 && bBackDay.sky !== '#0a1230' && /day/i.test(bBackDay.last), { bBackDay, aBackDay });
    check('no page or console errors across the two real day/night command clients', errs.length === 0, errs.slice(0, 6));
  } catch (e) { console.error('FATAL', e); checks.push(false); }
  if (browser) await browser.close();
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length); process.exitCode = passed === checks.length ? 0 : 1;
})();
