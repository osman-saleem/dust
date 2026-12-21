// Berries restore the SAME amount of water as food. Authoritative Room checks
// for normal/capped/empty consumption plus a real Edge held-berry LMB timer
// reading both HUD bars and a live observer. Run fresh project server:
// node dbg/task71_berry_restore_equal.js
'use strict';
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rules = require('../shared/game-rules');
const { Room } = require('../server/room');
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 2000) : '')); };
  let browser; const errs = [];
  try {
    check('shared rules tune Berries to restore equal +5 hunger and +5 water while keeping the 1000 ms eat time', rules.BERRY_HUNGER_RESTORE === 5 && rules.BERRY_WATER_RESTORE === 5 && rules.BERRY_WATER_RESTORE === rules.BERRY_HUNGER_RESTORE && rules.BERRY_EAT_MS === 1000, { hunger: rules.BERRY_HUNGER_RESTORE, water: rules.BERRY_WATER_RESTORE, eatMs: rules.BERRY_EAT_MS });
    const room = new Room('berrywater_unit_' + Date.now()); clearInterval(room.timer);
    const c = { id: 'pberrywater1', name: 'Drinker', color: '#9dd8ff', guestId: 'pberrywater1', guestName: 'Drinker', guestColor: '#9dd8ff', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
    room.join(c); c.player.health = 100; c.player.alive = true; c.player.ready = true; c.player.hunger = 87.6; c.player.water = 91.4;
    room.handleOp(c, { op: 'player:loadout', inventory: Array.from({ length: 30 }, (_, i) => i === 0 ? { id: 'berries', count: 2 } : null), selected: 0 });
    c.sent.length = 0; room.handleOp(c, { op: 'player:eat', food: 'berries' });
    const fed1 = c.sent.find((m) => m.t === 'player:fed');
    check('authoritative Room consumption raises hunger 87.6→92.6 (+5) AND water 91.4→96.4 (+5) in one ate event, consuming exactly one physical berry', fed1 && fed1.food === 'berries' && fed1.amount === 5 && fed1.appliedWater === 5 && fed1.hunger === 92.6 && fed1.water === 96.4 && c.player.hunger === 92.6 && c.player.water === 96.4 && c.profile.inventory[0].count === 1 && c.sent.some((m) => m.t === 'player:state' && m.state.hunger === 92.6 && m.state.water === 96.4), { fed: fed1, player: { hunger: c.player.hunger, water: c.player.water }, stack: c.profile.inventory[0] });
    const saved = JSON.parse(JSON.stringify(room.exportState())); const restored = new Room('berrywater_restore'); clearInterval(restored.timer); restored.restoreState(saved);
    const rp = [...restored.profiles.values()].find((p) => p.player.id === c.id);
    check('both restored vitals and the remaining physical berry persist through export/restore', rp && rp.player.hunger === 92.6 && rp.player.water === 96.4 && rp.inventory[0].count === 1, rp && { hunger: rp.player.hunger, water: rp.player.water, berries: rp.inventory[0] });
    clearInterval(restored.timer);
    c.player.hunger = 98; c.player.water = 99; c.sent.length = 0; room.handleOp(c, { op: 'player:eat', food: 'berries' });
    const fed2 = c.sent.find((m) => m.t === 'player:fed');
    c.sent.length = 0; room.handleOp(c, { op: 'player:eat', food: 'berries' });
    check('near full, each bar is independently capped at 100 while still attempting the same +5 (hunger +2 to 100, water +1 to 100); an empty-stack eat is ignored and changes neither', fed2 && fed2.amount === 2 && fed2.appliedWater === 1 && c.player.hunger === 100 && c.player.water === 100 && c.profile.inventory[0] === null && c.sent.length === 0 && c.player.hunger === 100 && c.player.water === 100, { fed: fed2, player: { hunger: c.player.hunger, water: c.player.water }, afterEmptyMessages: c.sent.length });
    room.leave(c); clearInterval(room.timer);

    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const roomName = 'berrywater_browser_' + Date.now();
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    await page.goto(`${BASE}/index.html?room=${roomName}&name=Drinker`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.multiplayer.online === true', { timeout: 120000 }); await sleep(700);
    await page.mouse.click(640, 360); await sleep(450);
    const observer = await browser.newPage(); await observer.setViewport({ width: 1280, height: 720 }); observer.on('pageerror', (e) => errs.push('OBSERVER PAGEERROR ' + e.message));
    await observer.goto(`${BASE}/index.html?room=${roomName}&name=Watcher`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await observer.waitForFunction('window.__island && window.__island.multiplayer.online === true', { timeout: 120000 }); await observer.bringToFront(); await sleep(350); await page.bringToFront(); await sleep(350);
    const ownerId = await page.evaluate(() => __island.multiplayer.id);
    const remote = () => observer.evaluate((id) => { const r = __island.multiplayer.remotePlayers.find((p) => p.id === id); return r ? { hunger: r.hunger, water: r.water, alive: r.alive } : null; }, ownerId);
    const before = await page.evaluate(() => { const I = __island, inv = I.inventory.slots; I.addItem('berries', 2); const slot = inv.findIndex((s) => s && s.id === 'berries'); if (slot !== 24) { inv[24] = inv[slot]; inv[slot] = null; } I.inventory.selectHotbar(0); renderSlots(); hunger = 90; waterLevel = 80; renderVitals(); return { vm: I.vm, stack: inv[24].count, hunger: I.vitals.hunger, water: I.vitals.water, hudHunger: document.getElementById('vital-hunger').getAttribute('aria-valuenow'), hudWater: document.getElementById('vital-water').getAttribute('aria-valuenow'), cfg: { restore: I.berriesFood.restore, waterRestore: I.berriesFood.waterRestore, config: I.berriesFood.config } }; });
    await sleep(600);
    const beforeRemote = await remote();
    await page.mouse.click(640, 360);
    const ate = await page.waitForFunction(() => __island.berriesFood.stats.completed === 1, { timeout: 3500 }).then(() => true).catch(() => false); await sleep(240);
    const after = await page.evaluate(() => { const I = __island; return { hunger: I.vitals.hunger, water: I.vitals.water, hudHunger: document.getElementById('vital-hunger').getAttribute('aria-valuenow'), hudWater: document.getElementById('vital-water').getAttribute('aria-valuenow'), barHunger: document.querySelector('#vital-hunger .vital-fill').style.width, barWater: document.querySelector('#vital-water .vital-fill').style.width, stack: I.inventory.slots[24]?.count, stats: I.berriesFood.stats, lastFed: I.multiplayer.chat.messages.at(-1)?.text || '' }; });
    check('real held Berries starts the existing one-second timer with both restoration amounts exposed equally (not food-only)', before.vm === 'berries' && before.stack === 2 && before.cfg.restore === 5 && before.cfg.waterRestore === 5 && before.cfg.config.hungerRestore === 5 && before.cfg.config.waterRestore === 5 && before.hunger === 90 && before.water === 80 && before.hudHunger === '90' && before.hudWater === '80', before);
    check('real LMB completion raises BOTH live bars by the same ~+5: hunger 90→~95 and water 80→~85, updates both HUD widths/values, consumes one berry and records equal restored totals', ate && after.hunger - before.hunger > 4.85 && after.hunger - before.hunger <= 5.02 && after.water - before.water > 4.85 && after.water - before.water <= 5.02 && Math.abs((after.hunger - before.hunger) - (after.water - before.water)) < .06 && Math.abs(after.stats.restored - after.stats.waterRestored) < .06 && after.stats.restored > 4.8 && after.stats.waterRestored > 4.8 && parseInt(after.hudHunger, 10) === 95 && parseInt(after.hudWater, 10) === 85 && parseFloat(after.barHunger) > 94 && parseFloat(after.barWater) > 84 && after.stack === 1, { before: { hunger: before.hunger, water: before.water }, after, hungerGain: after.hunger - before.hunger, waterGain: after.water - before.water });
    await observer.bringToFront();
    const afterRemote = await observer.waitForFunction(({ id, h, w }) => { const r = __island.multiplayer.remotePlayers.find((p) => p.id === id); return r && r.hunger >= h - .2 && r.water >= w - .2 ? { hunger: r.hunger, water: r.water, alive: r.alive } : null; }, { timeout: 3000, polling: 80 }, { id: ownerId, h: after.hunger, w: after.water }).then((h) => h.jsonValue()).catch(() => null) || await remote();
    check('a real second client receives BOTH raised hunger and raised water live: observer sees food rise by ~+5 from its earlier value and water rise by ~+5 too', beforeRemote && afterRemote && afterRemote.alive && afterRemote.hunger > beforeRemote.hunger + 4.6 && afterRemote.water > beforeRemote.water + 4.6 && Math.abs(afterRemote.hunger - after.hunger) < .25 && Math.abs(afterRemote.water - after.water) < .25, { beforeRemote, afterRemote, local: { hunger: after.hunger, water: after.water } });
    check('no page or console errors on owner or observer during equal berry restoration', errs.length === 0, errs.slice(0, 6));
  } catch (e) { console.error('FATAL', e); checks.push(false); }
  if (browser) await browser.close();
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length); process.exitCode = passed === checks.length ? 0 : 1;
})();
