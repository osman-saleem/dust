// Bandage recipe, held application, healing and shared reload-style timer.
// Run with a fresh project server: SHOT=1 node dbg/task59_bandage.js
'use strict';
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { Room } = require('../server/room');
const rules = require('../shared/game-rules');
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1700) : '')); };
  let browser; const errs = [];
  try {
    const recipe = rules.CRAFT_RECIPES.find((r) => r.id === 'bandage');
    check('shared catalog defines a Medical Bandage recipe costing exactly 5 Cloth, yielding 1 stackable bandage, with 5s default craft time', rules.ITEMS.bandage && rules.ITEMS.bandage.name === 'Bandage' && rules.ITEMS.bandage.medical === true && rules.ITEMS.bandage.stack === 1000 && recipe && recipe.category === 'medical' && recipe.outId === 'bandage' && recipe.outCount === 1 && JSON.stringify(recipe.cost) === '{"cloth":5}' && recipe.timeMs === 5000 && rules.BANDAGE_APPLY_MS === 3000 && rules.BANDAGE_HEAL === 5, recipe);

    // Deterministic authoritative boundary checks.
    const room = new Room('bandage_unit_' + Date.now()); clearInterval(room.timer);
    const c = { id: 'pbandageunit', name: 'Medic', color: '#9dd8ff', guestId: 'pbandageunit', guestName: 'Medic', guestColor: '#9dd8ff', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
    room.join(c); c.sent.length = 0;
    room.handleOp(c, { op: 'player:state', state: { x: 0, y: 10, z: 0, yaw: 0, pitch: 0, health: 60, alive: true } });
    room.handleOp(c, { op: 'player:loadout', inventory: Array.from({ length: 30 }, (_, i) => i === 0 ? { id: 'bandage', count: 1 } : null), selected: 0 });
    room.handleOp(c, { op: 'player:bandage:start' });
    room.handleOp(c, { op: 'player:bandage:finish' });
    const early = { health: c.player.health, bag: c.profile.inventory[0], pending: !!c.bandageUse };
    check('server rejects an early finish: at 0s health stays 60 and the bandage is not consumed', early.health === 60 && early.bag.count === 1 && early.pending, early);
    c.bandageUse.endsAt = Date.now() - 1;
    room.handleOp(c, { op: 'player:bandage:finish' });
    const done = c.sent.find((m) => m.t === 'player:heal');
    check('server-authoritative completion after the 3s timer consumes exactly one physical bandage and heals exactly 5 (60→65), broadcast to the room', done && done.target === c.id && done.amount === 5 && done.health === 65 && c.player.health === 65 && c.profile.inventory[0] === null && !c.bandageUse, { done, hp: c.player.health, bag: c.profile.inventory[0] });
    room.handleOp(c, { op: 'player:bandage:start' }); room.handleOp(c, { op: 'player:bandage:finish' });
    check('with no bandage left, a repeat start/finish cannot heal further or start a timer', c.player.health === 65 && !c.bandageUse, { hp: c.player.health, pending: c.bandageUse || null });
    room.leave(c); clearInterval(room.timer);

    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const roomName = 'bandage_browser_' + Date.now();
    const open = async (query = '') => {
      const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
      page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
      await page.goto(`${BASE}/index.html?room=${roomName}${query}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
      await page.waitForFunction('window.__island && window.__island.multiplayer.online === true', { timeout: 90000 }); await sleep(650); return page;
    };
    const ev = (page, fn, ...args) => page.evaluate(fn, ...args);
    const page = await open('&name=Medic'); await page.mouse.click(640, 360); await sleep(400);
    await ev(page, () => { __island.damagePlayer(40); __island.addItem('cloth', 5); renderSlots(); });
    await sleep(420);
    const initial = await ev(page, () => ({ health: __island.vitals.health, clothIcon: __island.items.bandage.iconUrl.slice(0, 30), duration: __island.bandage.durationMs, heal: __island.bandage.heal }));
    const observer = await open('&name=Observer'); await observer.mouse.click(640, 360); await sleep(300);
    const hurtObs = await ev(observer, (id) => { const r=__island.multiplayer.remotePlayers.find((p)=>p.id===id); return r ? { health:r.health, alive:r.alive } : null; }, await ev(page, () => __island.multiplayer.id));
    check('a real player can be reduced to 60 health and both connected clients see it; Bandage has its own drawn icon and exposes a 3000 ms / +5 config', initial.health === 60 && initial.clothIcon.startsWith('data:image/png') && initial.duration === 3000 && initial.heal === 5 && hurtObs && hurtObs.health === 60 && hurtObs.alive, { initial, hurtObs });
    // Close the second tab for the single-client visual captures (headless
    // SwiftShader can corrupt shared canvas resources in background tabs).
    await observer.close(); await page.bringToFront(); await sleep(500);

    // Craft through the actual Q menu / Medical tab / recipe card click.
    await page.keyboard.press('KeyQ'); await sleep(220);
    await puppeteer.clickSelector(page, '[data-craft-category="medical"]'); await sleep(120);
    const medical = await ev(page, () => { const c=document.querySelector('.craft-recipe'); const icon=document.querySelector('.craft-recipe-icon'); return { count:document.querySelectorAll('.craft-recipe').length, id:c.dataset.recipe, name:c.querySelector('.craft-recipe-name').textContent, costs:[...c.querySelectorAll('.craft-cost')].map((x)=>x.textContent), missing:[...c.querySelectorAll('.craft-cost.missing')].length, craftable:c.classList.contains('craftable'), time:c.querySelector('.craft-recipe-time').textContent, icon:getComputedStyle(icon).backgroundImage.slice(0,35), iconSize:getComputedStyle(icon).backgroundImage }; });
    check('Q > Medical shows one actual Bandage recipe card: 5 Cloth, 5s, cloth icon, affordable after foraging', medical.count === 1 && medical.id === 'bandage' && medical.name === 'Bandage' && medical.costs.join('|') === '5 Cloth' && medical.missing === 0 && medical.craftable && medical.time === '5s' && medical.icon.includes('data:image/png;base64,') && medical.iconSize.length > 100, { ...medical, iconSize: undefined });
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task59_bandage_recipe.png') });
    const t0 = Date.now(); await puppeteer.clickSelector(page, '[data-recipe="bandage"]'); await sleep(220);
    const crafting = await ev(page, () => ({ q:__island.crafting.queue.map((j)=>({id:j.recipeId,durationMs:j.durationMs,remainingMs:j.remainingMs})), cloth:__island.crafting.count('cloth'), bandages:__island.crafting.count('bandage'), tile:document.querySelector('.craft-queue-item')?.getAttribute('style')||'' }));
    check('clicking the real recipe enqueues one 5000 ms Bandage job, consumes the exact 5 Cloth up front and shows its icon in the queue', crafting.q.length === 1 && crafting.q[0].id === 'bandage' && crafting.q[0].durationMs === 5000 && crafting.q[0].remainingMs > 0 && crafting.q[0].remainingMs < 5000 && crafting.cloth === 0 && crafting.bandages === 0 && crafting.tile.includes('data:image/png;base64,'), { ...crafting, tile: crafting.tile.slice(0,70) });
    const crafted = await page.waitForFunction(() => __island.crafting.count('bandage') === 1 && __island.crafting.queue.length === 0, { timeout: 7500 }).then(() => true).catch(() => false);
    await sleep(450);
    const got = await ev(page, () => ({ count:__island.crafting.count('bandage'), completed:__island.crafting.stats.completed, elapsed:performance.now() }));
    check('the queue completes on real game time (~5s), granting exactly one real Bandage item into the inventory', crafted && got.count === 1 && got.completed === 1 && Date.now() - t0 >= 4900 && Date.now() - t0 < 7500, { ...got, wallMs: Date.now() - t0 });
    // Leave crafting, put the crafted physical stack in the first hotbar slot
    // through the same slot array/render used by drag-and-drop, then equip it.
    await page.keyboard.press('Tab'); await sleep(240);
    const equipped = await ev(page, () => { const I=__island, inv=I.inventory.slots, slot=inv.findIndex((s)=>s&&s.id==='bandage'); const tmp=inv[24]; inv[24]=inv[slot]; inv[slot]=tmp; renderSlots(); I.inventory.selectHotbar(0); return { vm:I.vm, bandageSlot:slot, hotbar:inv[24], vmName:I.vmGroup.children[0]?.name, vmChildren:I.vmGroup.children[0]?.children.length, hasRed:I.vmGroup.children[0]?.children.some((m)=>m.material&&m.material.color&&m.material.color.r>.5&&m.material.color.g<.3) }; });
    await page.keyboard.press('Tab'); await sleep(800);
    check('the crafted Bandage equips in the hand as a visible procedural gauze roll with red cross badge (white cloth + red meshes), not as the axe or an invisible item', equipped.vm === 'bandage' && equipped.vmName === 'bandage-held-model' && equipped.vmChildren >= 7 && equipped.hasRed && equipped.hotbar.id === 'bandage', equipped);
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task59_bandage_holding.png') });

    // Real LMB starts the application; the same radial pie overlays its slot.
    const clickStart = Date.now(); await page.mouse.click(640, 360); await sleep(280);
    const earlyUi = await ev(page, () => { const B=__island.bandage, r=B.active, slot=document.querySelectorAll('#hotbar .slot')[0], pie=slot.querySelector('.reload-pie'), cs=getComputedStyle(pie); return { active:r, health:__island.vitals.health, count:__island.inventory.slots[24].count, cls:slot.classList.contains('reloading'), data:slot.dataset.reloading||'', display:cs.display, gone:pie.style.getPropertyValue('--reload-gone'), progress:pie.dataset.progress, remaining:pie.dataset.remainingMs, weapon:pie.dataset.weapon, bg:cs.backgroundImage.slice(0,85), aria:slot.getAttribute('aria-label'), stats:B.stats, iconUrl:__island.items.bandage.iconUrl }; });
    check('real LMB while holding the Bandage starts one 3000 ms timer; the hotbar icon keeps its cloth icon and gains the gun-reload radial pie (clockwise transparent sweep over gold) with live progress attributes', earlyUi.active && earlyUi.active.durationMs === 3000 && earlyUi.active.remainingMs > 2300 && earlyUi.active.remainingMs < 3000 && earlyUi.cls && earlyUi.data === 'bandage' && earlyUi.display === 'block' && earlyUi.gone.endsWith('deg') && +parseFloat(earlyUi.gone) > 0 && +parseFloat(earlyUi.gone) < 90 && earlyUi.progress && earlyUi.remaining && earlyUi.weapon === 'bandage' && earlyUi.bg.includes('conic-gradient') && earlyUi.stats.started === 1 && earlyUi.health === 60 && earlyUi.count === 1 && earlyUi.iconUrl.includes('data:image'), { ...earlyUi, active: earlyUi.active, iconUrl: undefined, bg: earlyUi.bg });
    check('at ~0.28s the player is still at 60 health and still owns the bandage; the +5 heal and consumption happen only at completion', earlyUi.health === 60 && earlyUi.count === 1 && earlyUi.active.remainingMs > 2300, earlyUi.active);
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task59_bandage_timing.png') });

    // Open the inventory while applying to exercise and capture the timer
    // directly overtop the inventory icon; the timer keeps using real game time.
    await page.keyboard.press('Tab'); await sleep(260);
    const mid = await ev(page, () => { const B=__island.bandage, slot=document.querySelectorAll('#hotbar .slot')[0], pie=slot.querySelector('.reload-pie'); return { invOpen:__island.inventory.open, active:B.active, health:__island.vitals.health, count:__island.inventory.slots[24].count, gone:+parseFloat(pie.style.getPropertyValue('--reload-gone')), cls:slot.classList.contains('reloading'), pieDisplay:getComputedStyle(pie).display, slotRect:slot.getBoundingClientRect().toJSON(), pieRect:pie.getBoundingClientRect().toJSON(), bg:getComputedStyle(slot).backgroundImage.includes(__island.items.bandage.iconUrl.slice(20,80)) }; });
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task59_bandage_applying.png') });
    check('with inventory open mid-application the same gold radial pie sits centred over the bandage icon, progress has advanced past zero, and health/stack are still untouched', mid.invOpen && mid.active && mid.health === 60 && mid.count === 1 && mid.cls && mid.pieDisplay === 'block' && mid.gone > 15 && mid.gone < 300 && Math.abs((mid.pieRect.left+mid.pieRect.width/2)-(mid.slotRect.left+mid.slotRect.width/2)) < 1 && Math.abs((mid.pieRect.top+mid.pieRect.height/2)-(mid.slotRect.top+mid.slotRect.height/2)) < 1, { ...mid, bg: undefined });
    const healed = await page.waitForFunction(() => __island.vitals.health === 65, { timeout: 5000 }).then(() => true).catch(() => false);
    const completedAt = Date.now(); await sleep(260);
    const after = await ev(page, () => { const I=__island, slot=document.querySelectorAll('#hotbar .slot')[0], pie=slot.querySelector('.reload-pie'); return { health:I.vitals.health, aria:document.getElementById('vital-health').getAttribute('aria-valuenow'), count:I.inventory.slots[24], active:I.bandage.active, cls:slot.classList.contains('reloading'), data:slot.dataset.reloading||null, gone:pie.style.getPropertyValue('--reload-gone'), prog:pie.dataset.progress||null, vm:I.vm, stats:I.bandage.stats, vitals:I.vitals }; });
    check('after the full 3 seconds the application completes: health 60→65 (+5 exactly, capped at 100), one bandage is consumed, the slot clears, the pie disappears and stats record completion', healed && completedAt - clickStart >= 2900 && completedAt - clickStart < 5000 && after.health === 65 && after.aria === '65' && after.count === null && after.active === null && !after.cls && after.gone === '' && after.prog === null && after.slotEmpty === undefined && after.vm !== 'bandage' && after.stats.completed === 1 && after.stats.restored === 5 && after.stats.lastApplication.durationMs === 3000 && after.stats.lastApplication.restored === 5, { wallMs: completedAt - clickStart, after, healed });
    const observer2 = await open('&name=Observer'); await observer2.bringToFront();
    const medicId = await ev(page, () => __island.multiplayer.id);
    const obsHealed = await observer2.waitForFunction((id) => { const r=__island.multiplayer.remotePlayers.find((p)=>p.id===id); return r && r.health === 65; }, { timeout: 3000 }, medicId).then(() => true).catch(() => false);
    check('a new observer joining after completion sees the authoritative healed health (65) in its room snapshot', hurtObs.health === 60 && obsHealed, await ev(observer2, () => __island.multiplayer.remotePlayers.map((r)=>({name:r.name,health:r.health}))));
    check('no page or console errors during recipe, application, inventory HUD or replication', errs.length === 0, errs.slice(0,5));
  } catch (e) { console.error('FATAL', e); checks.push(false); }
  if (browser) await browser.close();
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length); process.exitCode = passed === checks.length ? 0 : 1;
})();
