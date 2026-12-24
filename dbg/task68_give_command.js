// `/give [item] [amount]` authority, every catalog item at oversized stack
// sizes, persistence, and real browser inline grey item-name completion.
// Run with a fresh project server: SHOT=1 node dbg/task68_give_command.js
'use strict';
const path = require('path');
const puppeteer = require('./virtual_input');
const { grantLegacyKit, LEGACY_KIT_NO_CLOTHES } = require('./probe_kit');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rules = require('../shared/game-rules');
const { Room } = require('../server/room');
const { handleChatCommand, parseGiveArgs } = require('../server/commands');
const { sanitizeInventory } = require('../server/util');
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 2200) : '')); };
  let browser; const errs = [];
  try {
    // ---------- Authoritative command / parser unit coverage ----------
    const room = new Room('give_unit_' + Date.now()); clearInterval(room.timer);
    // Loopback connection => automatically an operator (command-gate fixture).
    const c = { id: 'pgiveunit001', name: 'Admin', color: '#9dd8ff', guestId: 'pgiveunit001', remoteAddress: '127.0.0.1', guestName: 'Admin', guestColor: '#9dd8ff', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
    room.join(c); c.player.health = 100; c.player.alive = true; c.player.ready = true;
    c.profile.inventory = new Array(30).fill(null); c.sent.length = 0;
    const g1 = handleChatCommand(room, c, '/give cloth 5000', {});
    const grant1 = c.sent.find((m) => m.t === 'inventory:grant');
    check('/give cloth 5000 creates an authoritative stack beyond the ordinary 1000 cap, updates the persistent profile, and privately sends the grant and confirmation', g1.ok && g1.item === 'cloth' && g1.amount === 5000 && g1.slot === 24 && g1.count === 5000 && c.profile.inventory[24].id === 'cloth' && c.profile.inventory[24].count === 5000 && grant1 && grant1.item === 'cloth' && grant1.count === 5000 && grant1.slot === 24 && c.sent.some((m) => m.t === 'chat' && m.text.includes('Gave 5000 × Cloth (cloth)') && m.text.includes('now holds 5000')), { g1, grant1, profile: c.profile.inventory[24] });
    c.sent.length = 0;
    const g2 = handleChatCommand(room, c, '/GIVE Cloth +250000', {});
    check('commands/ids are case-insensitive and another give adds to the existing stack in place rather than creating a second one', g2.ok && g2.slot === 24 && g2.count === 255000 && c.profile.inventory[24].count === 255000 && c.profile.inventory.filter((s) => s && s.id === 'cloth').length === 1 && c.sent.filter((m) => m.t === 'inventory:grant').length === 1, { g2, cloth: c.profile.inventory[24] });
    c.sent.length = 0;
    const beforeBad = JSON.stringify(c.profile.inventory);
    const bad = ['/give', '/give not_an_item', '/give cloth 0', '/give cloth -5', '/give cloth 1.5', '/give cloth lots', '/give cloth 9007199254740992', '/give cloth 5 6', '/give cloth 99999999999999999999999999999'];
    const badResults = bad.map((text) => handleChatCommand(room, c, text, {}));
    const badReplies = c.sent.filter((m) => m.t === 'chat' && m.from === 'server');
    check('missing/unknown items, zero/negative/fractional/non-numeric/unsafe/extra arguments are refused with private feedback and no inventory change or grant event', badResults.every((r) => r.handled && r.command === 'give' && r.ok === false && typeof r.reason === 'string') && badReplies.length === bad.length && badReplies.every((m) => m.text.length > 5) && c.sent.filter((m) => m.t === 'inventory:grant').length === 0 && JSON.stringify(c.profile.inventory) === beforeBad, { reasons: badResults.map((r) => r.reason), replies: badReplies.length });
    c.sent.length = 0;
    // Every real catalog entry can be given, including stack=1 tools/guns and
    // limited ammunition, at amounts larger than its ordinary cap. The catalog
    // (now 38 items incl. the base-game rock/torch/stone tools/bags/cupboard) is
    // larger than the 30-slot pack, so exercise each item against its own empty
    // 30-slot inventory on the same real operator client/room.
    const others = Object.keys(rules.ITEMS).filter((id) => id !== 'cloth');
    let allOk = true; const rows = [];
    for (let i = 0; i < others.length; i++) {
      const id = others[i], amount = 1001 + i * 137;
      c.profile.inventory = new Array(30).fill(null); c.sent.length = 0;
      const r = handleChatCommand(room, c, '/give ' + id + ' ' + amount, {});
      const s = r.ok ? c.profile.inventory[r.slot] : null;
      if (!r.ok || !s || s.id !== id || s.count !== amount || r.count !== amount || r.slot !== 24 || c.sent.filter((m) => m.t === 'inventory:grant').length !== 1) allOk = false;
      rows.push({ id, amount, slot: r.slot, count: s && s.count });
    }
    check('all remaining catalog items (tools, guns, ammo, deployables, resources, consumables) accept amounts above their normal cap into a fresh pack (hotbar slot 0 first)', others.length === Object.keys(rules.ITEMS).length - 1 && allOk && rows.every((r) => r.count === r.amount && r.slot === 24), { totalItems: Object.keys(rules.ITEMS).length, rows: rows.slice(0, 6), last: rows.slice(-3) });
    // Existing stack at the safe integer edge: adding one more is refused
    // atomically; the maximum exact stack survives an ordinary loadout echo.
    c.profile.inventory = new Array(30).fill(null); c.profile.inventory[24] = { id: 'cloth', count: rules.GIVE_MAX_STACK }; c.sent.length = 0;
    const overflow = handleChatCommand(room, c, '/give cloth 1', {});
    const echo = c.profile.inventory.map((s) => s && { ...s }); echo[24].count = rules.GIVE_MAX_STACK;
    room.handleOp(c, { op: 'player:loadout', inventory: echo, selected: 0 });
    check('safe-integer maximum stack is exact and one-more-unit overflow is refused atomically; player:loadout keeps a legitimately oversized stack intact', rules.GIVE_MAX_STACK === Number.MAX_SAFE_INTEGER && overflow.ok === false && c.profile.inventory[24].count === rules.GIVE_MAX_STACK && c.profile.inventory[24].id === 'cloth' && c.sent.filter((m) => m.t === 'inventory:grant').length === 0 && c.profile.inventory[24].count === Number.MAX_SAFE_INTEGER && c.profile.inventory.filter(Boolean).length === 1, { max: rules.GIVE_MAX_STACK, overflow: overflow.reason, after: c.profile.inventory[24] });
    // A second oversized stack beside it (bullets beyond their usual 128 cap)
    // so export/restore checks both kinds of oversized stack survive.
    c.sent.length = 0;
    const bullets = handleChatCommand(room, c, '/give rifle_bullets 5000', {});
    const saved = JSON.parse(JSON.stringify(room.exportState()));
    const restored = new Room('give_restore_' + Date.now()); clearInterval(restored.timer); restored.restoreState(saved);
    const restoredProfile = restored.profiles.get(c.playerToken), bulletSlot = bullets.ok ? bullets.slot : -1;
    check('export/restore persistence preserves oversized given stacks: the MAX_SAFE_INTEGER cloth stack and rifle bullets beyond their usual 128 cap', restoredProfile && Array.isArray(restoredProfile.inventory) && restoredProfile.inventory[24].id === 'cloth' && restoredProfile.inventory[24].count === rules.GIVE_MAX_STACK && restoredProfile.inventory.length === 30 && bullets.ok && bulletSlot !== 24 && restoredProfile.inventory[bulletSlot] && restoredProfile.inventory[bulletSlot].id === 'rifle_bullets' && restoredProfile.inventory[bulletSlot].count === 5000 && restoredProfile.inventory.filter(Boolean).length === 2, { cloth: restoredProfile && restoredProfile.inventory[24], bullets: restoredProfile && bulletSlot >= 0 ? restoredProfile.inventory[bulletSlot] : null });
    clearInterval(restored.timer);
    // Parser accepts display names/id variants; normal containers still enforce
    // their own caps (death bags remain capped exactly as before).
    const named = [parseGiveArgs('High Quality Metal 4321'), parseGiveArgs('9mm bullets 99999'), parseGiveArgs('build plan'), parseGiveArgs('small_chest 17')];
    check('human display names with spaces, numeric-leading ids, punctuation variants and default amount are accepted', named[0].ok && named[0].id === 'high_quality_metal' && named[0].amount === 4321 && named[1].ok && named[1].id === '9mm_bullets' && named[1].amount === 99999 && named[2].ok && named[2].id === 'build_plan' && named[2].amount === 1 && named[3].ok && named[3].id === 'small_chest' && named[3].amount === 17, named);
    const normalCap = sanitizeInventory([{ id: 'wood', count: 99999 }]), raisedCap = sanitizeInventory([{ id: 'wood', count: 99999 }], rules.GIVE_MAX_STACK);
    const fullRoom = new Room('give_full_' + Date.now()); clearInterval(fullRoom.timer);
    const fc = { id: 'pgivefull001', name: 'Full', color: '#9dd8ff', guestId: 'pgivefull001', remoteAddress: '127.0.0.1', guestName: 'Full', guestColor: '#9dd8ff', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
    fullRoom.join(fc); fc.player.health = 100; fc.player.alive = true; fc.player.ready = true; fc.profile.inventory = Array.from({ length: 30 }, () => ({ id: 'stone', count: 1000 })); fc.sent.length = 0;
    const fullFail = handleChatCommand(fullRoom, fc, '/give cloth 5', {}), fullReply = fc.sent.find((m) => m.t === 'chat');
    const fullAdd = handleChatCommand(fullRoom, fc, '/give stone 5', {});
    check('full inventory refuses a new item with private feedback, while giving an already-held item still grows that stack; ordinary inventory/death-bag sanitizer caps stay 1000', fullFail.ok === false && /full/i.test(fullFail.reason) && fullReply && /full/i.test(fullReply.text) && !fc.sent.some((m) => m.t === 'inventory:grant' && m.count === 5 && m.item === 'cloth') && fullAdd.ok && fullAdd.count === 1005 && fc.profile.inventory[fullAdd.slot].count === 1005 && normalCap[0].count === 1000 && raisedCap[0].count === 99999 && rules.MAX_STACK === 1000, { fullFail: fullFail.reason, fullAdd: { slot: fullAdd.slot, count: fullAdd.count }, normalCap: normalCap[0], raisedCap: raisedCap[0] });
    room.leave(c); clearInterval(room.timer); fullRoom.leave(fc); clearInterval(fullRoom.timer);

    // ---------- Real browser: inline grey completion, chat command, inventory ----------
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const roomName = 'give_browser_' + Date.now();
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    await page.goto(`${BASE}/index.html?room=${roomName}&name=Giver`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.multiplayer.online === true', { timeout: 120000 });
    // Base-game handoff: restore the historical starter fixture as an explicit
    // legacy kit WITHOUT the five starter garments (upper slots 9..13 empty), so
    // /give lands Cloth in upper slot 9 and High Quality Metal in slot 10 as the
    // probe's historical slot expectations describe.
    await grantLegacyKit(page, LEGACY_KIT_NO_CLOTHES);
    await page.mouse.click(640, 360); await sleep(750);
    const ev = (fn, ...args) => page.evaluate(fn, ...args);
    const snapshot = () => ev(() => {
      const I = __island, i = document.getElementById('chat-input'), g = document.getElementById('chat-autocomplete');
      const is = getComputedStyle(i), gs = getComputedStyle(g), ir = i.getBoundingClientRect(), gr = g.getBoundingClientRect();
      return { value: i.value, inputColor: is.color, inputWeight: is.fontWeight, inputSize: is.fontSize, ghostText: g.textContent, ghostDisplay: gs.display, ghostColor: gs.color, ghostWeight: gs.fontWeight, ghostSize: gs.fontSize, ghostLeft: gr.left, ghostRight: gr.right, inputLeft: ir.left, inputRight: ir.right, dataset: i.dataset.autocompleteItem || null, state: I.commands.autocomplete, chatOpen: I.chat.open, messages: I.chat.messages.slice(-2).map((m) => ({ name: m.name, text: m.text, system: m.system })) };
    });
    const clearInput = async () => { let n = await ev(() => document.getElementById('chat-input').value.length); while (n-- > 0) await page.keyboard.press('Backspace'); await sleep(50); };
    await page.keyboard.press('t'); await sleep(140); await page.keyboard.type('/give clo'); await sleep(120);
    const auto = await snapshot();
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task68_give_autocomplete.png') });
    check('real T and typing `/give clo` leaves the actual input text unchanged and paints only the untyped remainder `th` in muted grey after it, with matching font metrics', auto.chatOpen && auto.value === '/give clo' && auto.ghostText === 'th' && auto.ghostDisplay === 'block' && auto.dataset === 'cloth' && auto.state.active && auto.state.suggestion === '/give cloth' && auto.state.suffix === 'th' && auto.ghostColor !== auto.inputColor && auto.ghostColor.includes('0.58') && auto.ghostWeight === auto.inputWeight && auto.ghostSize === auto.inputSize && auto.ghostLeft > auto.inputLeft + 45 && auto.ghostRight < auto.inputRight && auto.ghostRight > auto.ghostLeft + 5, { auto });
    await clearInput(); await page.keyboard.type('/give zzz'); await sleep(100); const noMatch = await snapshot();
    check('an unknown item prefix shows no ghost completion and does not alter what was typed', noMatch.value === '/give zzz' && noMatch.ghostText === '' && noMatch.ghostDisplay === 'none' && noMatch.dataset === null && noMatch.state.active === false, noMatch);
    await clearInput(); await page.keyboard.type('/give cloth'); await sleep(100); const exact = await snapshot();
    check('a fully typed item name shows no redundant remainder', exact.value === '/give cloth' && exact.ghostText === '' && exact.ghostDisplay === 'none' && exact.state.active === false, exact);
    await page.keyboard.type(' 5000'); await sleep(100); const amountTyped = await snapshot();
    check('typing the amount ends inline name completion and preserves the full command', amountTyped.value === '/give cloth 5000' && amountTyped.ghostDisplay === 'none' && amountTyped.state.active === false, amountTyped);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => { const s = __island.inventory.slots[9]; return s && s.id === 'cloth' && s.count === 5000 && __island.commands.inventoryGrants.applied >= 1; }, { timeout: 5000 });
    const first = await ev(() => { const I = __island, s = I.inventory.slots[9], c = document.querySelector('.slot[data-slot="9"] .count'); return { stack: { ...s }, text: c.textContent, fontSize: getComputedStyle(c).fontSize, icon: getComputedStyle(document.querySelector('.slot[data-slot="9"]')).backgroundImage.slice(0, 32), chat: I.chat.open, input: I.chat.input, last: I.multiplayer.chat.messages.at(-1)?.text, grants: I.commands.inventoryGrants, slotSel: document.querySelector('.slot[data-slot="9"]').classList.contains('sel') }; });
    check('real chat Enter `/give cloth 5000` gives the sender a real Cloth stack in the first empty inventory slot, paints its icon/count, closes chat and shows Dust confirmation', first.stack.id === 'cloth' && first.stack.count === 5000 && first.text === 'x5000' && parseFloat(first.fontSize) === 22 && first.icon.includes('data:image') && first.chat === false && first.input === '' && /Gave 5000 × Cloth \(cloth\)/.test(first.last || '') && /now holds 5000/.test(first.last || '') && first.grants.applied === 1 && first.grants.last.ok === true && first.slotSel === false, first);

    async function give(text) { await page.keyboard.press('t'); await sleep(140); await page.keyboard.type(text); await sleep(100); await page.keyboard.press('Enter'); await sleep(120); }
    await give('/give cloth 995000');
    await page.waitForFunction(() => { const s = __island.inventory.slots[9]; return s && s.count === 1000000; }, { timeout: 5000 });
    const million = await ev(() => { const I = __island, c = document.querySelector('.slot[data-slot="9"] .count'); return { stack: I.inventory.slots[9], text: c.textContent, fontSize: parseFloat(getComputedStyle(c).fontSize), grants: I.commands.inventoryGrants }; });
    check('a second real `/give cloth 995000` stacks onto the same physical slot to exactly 1,000,000; its exact count stays visible with reduced fit font', million.stack.id === 'cloth' && million.stack.count === 1000000 && million.text === 'x1000000' && million.fontSize < 20 && million.grants.applied === 2, million);
    await give('/give High Quality Metal 4321');
    await page.waitForFunction(() => { const s = __island.inventory.slots[10]; return s && s.id === 'high_quality_metal' && s.count === 4321; }, { timeout: 5000 });
    await give('/give Arrow 5000');
    await page.waitForFunction(() => { const s = __island.inventory.slots[27]; return s && s.id === 'arrow' && s.count === 5040; }, { timeout: 5000 });
    const more = await ev(() => { const I = __island; return { hq: { ...I.inventory.slots[10] }, hqText: document.querySelector('.slot[data-slot="10"] .count').textContent, arrows: { ...I.inventory.slots[27] }, arrowText: document.querySelector('.slot[data-slot="27"] .count').textContent, applied: I.commands.inventoryGrants.applied, rejected: I.commands.inventoryGrants.rejected }; });
    check('real display-name command `/give High Quality Metal 4321` creates that item, and `/give Arrow 5000` merges with the starter arrow stack (40 -> 5040) while updating rendered counts', more.hq.id === 'high_quality_metal' && more.hq.count === 4321 && more.hqText === 'x4321' && more.arrows.id === 'arrow' && more.arrows.count === 5040 && more.arrowText === 'x5040' && more.applied === 4 && more.rejected === 0, more);
    if (process.env.SHOT) {
      await page.keyboard.press('Tab'); await sleep(350);
      await page.screenshot({ path: path.join(__dirname, 'task68_give_inventory.png') });
      await page.keyboard.press('Tab'); await sleep(300);
    }
    // Invalid live command stays private and grants nothing.
    await page.keyboard.press('t'); await sleep(140); await page.keyboard.type('/give not_an_item 5'); await sleep(100); await page.keyboard.press('Enter'); await sleep(250);
    const invalid = await ev(() => ({ last: __island.multiplayer.chat.messages.at(-1)?.text, applied: __island.commands.inventoryGrants.applied, values: __island.inventory.slots.filter(Boolean).map((s) => s.id + ':' + s.count) }));
    check('an invalid real command returns a private Dust explanation without granting or changing any stack', /Unknown item/.test(invalid.last || '') && invalid.applied === 4 && invalid.values.includes('cloth:1000000') && invalid.values.includes('high_quality_metal:4321') && invalid.values.includes('arrow:5040') && !invalid.values.includes('not_an_item'), invalid);
    // Reload reuses this tab's identity: the oversized stacks survive the
    // authoritative profile round-trip without being clamped.
    const beforeReload = await ev(() => ({ cloth: __island.inventory.slots[9] && { ...__island.inventory.slots[9] }, hq: __island.inventory.slots[10] && { ...__island.inventory.slots[10] }, arrow: __island.inventory.slots[27] && { ...__island.inventory.slots[27] } }));
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.multiplayer.online === true', { timeout: 120000 }); await sleep(900);
    const reloaded = await ev(() => { const I = __island; return { cloth: I.inventory.slots[9] && { ...I.inventory.slots[9] }, hq: I.inventory.slots[10] && { ...I.inventory.slots[10] }, arrow: I.inventory.slots[27] && { ...I.inventory.slots[27] }, clothText: document.querySelector('.slot[data-slot="9"] .count').textContent, hqText: document.querySelector('.slot[data-slot="10"] .count').textContent }; });
    check('reloading as the same player restores the exact oversized Cloth/High Quality Metal/Arrow stacks from the server profile and paints them (no 1000/128 clamping on restore)', reloaded.cloth?.id === 'cloth' && reloaded.cloth.count === beforeReload.cloth.count && reloaded.cloth.count === 1000000 && reloaded.hq?.id === 'high_quality_metal' && reloaded.hq.count === 4321 && reloaded.arrow?.id === 'arrow' && reloaded.arrow.count === 5040 && reloaded.clothText === 'x1000000' && reloaded.hqText === 'x4321', { beforeReload, reloaded });
    check('no page or console errors during give/autocomplete/reload checks', errs.length === 0, errs.slice(0, 6));
  } catch (e) { console.error('FATAL', e); checks.push(false); }
  if (browser) await browser.close();
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length); process.exitCode = passed === checks.length ? 0 : 1;
})();
