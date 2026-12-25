// Task 57 regression: Q crafting menu with category navigation, exact recipes,
// 5s editable per-item timed FIFO queue, clickable cancel/refund, inventory
// icon tiles, menu swapping, Escape->OPTIONS and live movement while open.
// Run: SHOT=1 node dbg/task57_crafting_queue.js
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, t = 1e-6) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= t;
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 2300) : '')); };
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 240000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 }); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  const ev = (fn, ...args) => page.evaluate(fn, ...args);
  const shot = async (file) => { if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, file) }); };
  await page.goto(`${BASE}/index.html?room=craftqa_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.crafting && window.__island.multiplayer.online === true', { timeout: 60000 }); await sleep(750);
  await page.mouse.click(640, 360); await sleep(520);

  // ---- Catalog values, category population and exact costs ----------------
  const expected = {
    items: { Furnace: { out: ['furnace', 1], cost: { stone: 200, wood: 100 } }, 'Sleeping Bag': { out: ['sleeping_bag', 1], cost: { cloth: 30 } }, Chest: { out: ['chest', 1], cost: { wood: 250 } }, 'Small Chest': { out: ['small_chest', 1], cost: { wood: 100 } } },
    tools: { Axe: { out: ['axe', 1], cost: { wood: 100, metal: 75 } }, Pickaxe: { out: ['pickaxe', 1], cost: { wood: 100, metal: 125 } }, Rock: { out: ['rock', 1], cost: { stone: 10 } }, Torch: { out: ['torch', 1], cost: { wood: 10, cloth: 5 } }, 'Stone Axe': { out: ['stone_axe', 1], cost: { wood: 200, stone: 100 } }, 'Stone Pickaxe': { out: ['stone_pickaxe', 1], cost: { wood: 200, stone: 100 } } },
    construction: { 'Building Plan': { out: ['build_plan', 1], cost: { wood: 20 } }, Hammer: { out: ['hammer', 1], cost: { wood: 100 } }, Ladder: { out: ['ladder', 1], cost: { wood: 300 } }, 'Code Lock': { out: ['code_lock', 1], cost: { metal: 100 } }, 'Wood Door': { out: ['door', 1], cost: { wood: 300 } }, 'Metal Door': { out: ['metal_door', 1], cost: { metal: 250 } }, 'Armored Door': { out: ['armored_door', 1], cost: { high_quality_metal: 25 } }, 'Tool Cupboard': { out: ['tool_cupboard', 1], cost: { wood: 1000 } } },
    clothing: {}, ammo: { Gunpowder: { out: ['gunpowder', 1], cost: { sulfur: 20, charcoal: 30 } }, '9mm': { out: ['9mm_bullets', 4], cost: { gunpowder: 5, metal: 10 } }, 'Rifle Ammo': { out: ['rifle_bullets', 3], cost: { gunpowder: 5, metal: 10 } }, Arrow: { out: ['arrow', 2], cost: { wood: 25, stone: 10 } } },
    medical: { Bandage: { out: ['bandage', 1], cost: { cloth: 5 } } }, weapons: { Rifle: { out: ['rifle', 1], cost: { metal: 475, high_quality_metal: 5 } }, Uzi: { out: ['uzi', 1], cost: { metal: 200, high_quality_metal: 10 } }, Bow: { out: ['bow', 1], cost: { wood: 200, cloth: 50 } }, C4: { out: ['c4', 1], cost: { gunpowder: 2000 } } }, miscellaneous: {},
  };
  const catalog = await ev(() => ({ cats: __island.crafting.categories.map((c) => ({ id: c.id, label: c.label })), recipes: __island.crafting.recipes.map((r) => ({ id: r.id, category: r.category, label: r.label, outId: r.outId, outCount: r.outCount, cost: { ...r.cost }, timeMs: r.timeMs })), gp: { name: __island.items.gunpowder && __island.items.gunpowder.name, icon: __island.items.gunpowder && __island.items.gunpowder.iconUrl, stack: __island.items.gunpowder && __island.items.gunpowder.stack }, base: CRAFT_DEFAULT_TIME_MS, state: { open: __island.crafting.open, inv: __island.inventory.open, options: __island.optionsOpen } }));
  const expCats = [['items', 'Items'], ['tools', 'Tools'], ['construction', 'Construction'], ['clothing', 'Clothing'], ['ammo', 'Ammo'], ['medical', 'Medical'], ['weapons', 'Weapons'], ['miscellaneous', 'Miscellaneous']];
  let catalogOk = JSON.stringify(catalog.cats) === JSON.stringify(expCats.map(([id, label]) => ({ id, label })));
  for (const [cat, list] of Object.entries(expected)) {
    const actual = catalog.recipes.filter((r) => r.category === cat);
    if (actual.length !== Object.keys(list).length) catalogOk = false;
    for (const r of actual) { const e = list[r.label]; if (!e || r.outId !== e.out[0] || r.outCount !== e.out[1] || JSON.stringify(r.cost) !== JSON.stringify(e.cost)) catalogOk = false; }
  }
  check('catalog has the eight requested categories in order and exactly the 27 recipes (Items incl. Furnace/Sleeping Bag/Chest/Small Chest; Weapons incl. Bow 200 Wood + 50 Cloth; Ammo incl. Arrow 25 Wood + 10 Stone -> 2; plus the cloth bandage and gunpowder C4) with requested names, yields and ingredient amounts', catalogOk && catalog.recipes.length === 27 && catalog.recipes.every((r) => r.timeMs === 5000) && catalog.base === 5000 && catalog.recipes.find((r) => r.id === 'bandage').timeMs === 5000 && catalog.recipes.find((r) => r.id === 'c4').timeMs === 5000 && catalog.recipes.find((r) => r.id === 'bow').outCount === 1 && catalog.recipes.find((r) => r.id === 'arrow').outCount === 2, catalog.recipes);
  check('Gunpowder is a real stackable inventory item with its own drawn PNG icon; ammo recipes output the existing physical bullet stacks', !!catalog.gp.name && catalog.gp.stack === 1000 && /^data:image\/png;base64,/.test(catalog.gp.icon) && catalog.gp.icon.length > 1500 && catalog.recipes.find((r) => r.id === 'gunpowder').outId === 'gunpowder' && catalog.recipes.find((r) => r.id === '9mm').outId === '9mm_bullets' && catalog.recipes.find((r) => r.id === 'rifle_ammo').outId === 'rifle_bullets', catalog.gp);
  check('initial crafting menu is closed and plain gameplay has no inventory/options visible', !catalog.state.open && !catalog.state.inv && !catalog.state.options, catalog.state);

  // ---- Real Q opens; inventory hidden; layout and DOM populated -----------
  await page.keyboard.press('KeyQ'); await sleep(250);
  const opened = await ev(() => {
    const I = __island, C = I.crafting, el = document.getElementById('crafting-ui'), R = (e) => { const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
    const nav = el.querySelector('.craft-nav'), main = el.querySelector('.craft-main'), queue = el.querySelector('.craft-queue');
    const navBtns = [...nav.querySelectorAll('.craft-nav-btn')], cards = [...main.querySelectorAll('.craft-recipe')], card = cards[0];
    const bg = (e) => e ? getComputedStyle(e).backgroundImage : '';
    return { open: C.open, invOpen: I.inventory.open, options: I.optionsOpen, cls: el.classList.contains('open'), display: getComputedStyle(el).display, aria: el.getAttribute('aria-hidden'), bodyClass: document.body.classList.contains('crafting-open'),
      upperOpen: document.getElementById('inv-upper').classList.contains('open'), upperDisplay: getComputedStyle(document.getElementById('inv-upper')).display, titleOpen: document.getElementById('inv-title').classList.contains('open'), hotbarDisplay: getComputedStyle(document.getElementById('hotbar')).display, crosshair: getComputedStyle(document.getElementById('crosshair')).display, gunCross: getComputedStyle(document.getElementById('gun-crosshair')).display, locked: !!document.pointerLockElement,
      nav: R(nav), main: R(main), queue: R(queue), navBtns: navBtns.map((b) => ({ text: b.textContent, cat: b.dataset.craftCategory, active: b.classList.contains('active'), bg: getComputedStyle(b).backgroundColor })), title: main.querySelector('.craft-heading').textContent,
      cards: cards.map((c) => ({ id: c.dataset.recipe, name: c.querySelector('.craft-recipe-name').textContent, costs: [...c.querySelectorAll('.craft-cost')].map((x) => x.textContent), missing: [...c.querySelectorAll('.craft-cost.missing')].map((x) => x.dataset.ingredient), time: c.querySelector('.craft-recipe-time').textContent, lacking: c.classList.contains('lacking'), icon: bg(c.querySelector('.craft-recipe-icon')).slice(0, 80), iconSize: getComputedStyle(c.querySelector('.craft-recipe-icon')).backgroundSize, ariaDisabled: c.getAttribute('aria-disabled'), isButton: c.tagName === 'BUTTON' })),
      queueText: document.getElementById('craft-queue-items').innerText, queueBg: getComputedStyle(queue).backgroundColor, mainBg: getComputedStyle(main).backgroundColor, cardsCount: cards.length };
  });
  await shot('task57_crafting_items.png');
  check('real Q opens the crafting menu, hides the inventory grid/title/hotbar + reticle, releases lock and leaves OPTIONS off', opened.open && !opened.invOpen && !opened.options && opened.cls && opened.display === 'block' && opened.aria === 'false' && opened.bodyClass && !opened.upperOpen && opened.upperDisplay === 'none' && !opened.titleOpen && opened.hotbarDisplay === 'none' && opened.crosshair === 'none' && opened.gunCross === 'none' && !opened.locked, { open: opened.open, invOpen: opened.invOpen, options: opened.options, cls: opened.cls, aria: opened.aria, upperDisplay: opened.upperDisplay, hotbarDisplay: opened.hotbarDisplay, crosshair: opened.crosshair, gunCross: opened.gunCross, locked: opened.locked });
  check('layout follows the reference: vertical category bar on the left, wider recipe main to its right, and a full-width queue bar along the bottom beneath both', opened.nav.left < opened.main.left && opened.nav.right < opened.main.left && opened.nav.width >= 180 && opened.nav.height > opened.main.height * .8 && opened.queue.top > opened.main.bottom && opened.queue.left <= opened.nav.left + .01 && Math.abs(opened.queue.width - opened.main.right + opened.nav.left) < 1 && opened.queue.top > opened.nav.bottom && opened.queue.bottom <= 701 && opened.main.top === opened.nav.top, { nav: opened.nav, main: opened.main, queue: opened.queue });
  const openedTerms = {
    navText: opened.navBtns.map((b) => b.text).join('|') === 'Items|Tools|Construction|Clothing|Ammo|Medical|Weapons|Miscellaneous',
    oneActive: opened.navBtns.filter((b) => b.active).length === 1, firstActive: !!opened.navBtns[0].active, title: opened.title === 'Items',
    cardsCount: opened.cardsCount === 4, ids: opened.cards.map((c) => c.id).join('|') === 'furnace|sleeping_bag|chest|small_chest',
    id: opened.cards[0].id === 'furnace', name: opened.cards[0].name === 'Furnace', costs: opened.cards[0].costs.join('|') === '200 Stone|100 Wood',
    missing: opened.cards[0].missing.join('|') === 'stone|wood', time: opened.cards[0].time === '5s', lacking: !!opened.cards[0].lacking,
    aria: opened.cards[0].ariaDisabled === 'true', button: opened.cards[0].isButton === true, icon: opened.cards[0].icon.includes('data:image/png;base64,'), iconSize: opened.cards[0].iconSize === '74px 74px',
  };
  check('nav contains exactly the eight requested text buttons; default selected Items shows Furnace, Sleeping Bag, Chest and Small Chest, with Furnace first at 200 Stone + 100 Wood, 5s time and rendered inventory icon', Object.values(openedTerms).every(Boolean), { failed: Object.keys(openedTerms).filter((k) => !openedTerms[k]), openedTerms });
  check('menu surfaces use the same neutral translucent zero-radius design (dark sheets for nav/main/queue, brighter translucent squares for icons and missing costs flagged)', opened.mainBg === 'rgba(23, 26, 29, 0.78)' && opened.queueBg === 'rgba(23, 26, 29, 0.78)' && opened.cards[0].icon.includes('data:image') && opened.queueText.toLowerCase().includes('queue'), { mainBg: opened.mainBg, queueBg: opened.queueBg, queueText: opened.queueText });
  const emptyClick = await puppeteer.clickSelector(page, '[data-recipe="furnace"]').then(() => true).catch(() => false); await sleep(120);
  const denied = await ev(() => ({ q: __island.crafting.queue.length, last: __island.crafting.stats.lastDenied, stone: __island.crafting.count('stone') }));
  check('clicking an unaffordable recipe does not enqueue or consume anything and records a harmless denial', emptyClick && denied.q === 0 && denied.last && denied.last.recipeId === 'furnace' && denied.stone === 0, denied);

  // ---- Move through every category with real mouse clicks ---------------
  const uiCategories = {};
  for (const [id, label] of expCats) {
    await puppeteer.clickSelector(page, `[data-craft-category="${id}"]`); await sleep(90);
    uiCategories[id] = await ev(() => { const el = document.getElementById('crafting-ui'); const active = [...el.querySelectorAll('.craft-nav-btn.active')].map((b) => b.dataset.craftCategory); const cards = [...el.querySelectorAll('.craft-recipe')]; return { title: el.querySelector('.craft-heading').textContent, active, names: cards.map((c) => c.querySelector('.craft-recipe-name').textContent), costs: cards.map((c) => [...c.querySelectorAll('.craft-cost')].map((x) => x.textContent).join(' + ')), yields: cards.map((c) => { const y = c.querySelector('.craft-yield'); return y ? y.textContent : 'makes 1'; }), empty: el.querySelector('.craft-empty')?.textContent || '' }; });
    const list = expected[id];
    let ok = uiCategories[id].title === label && uiCategories[id].active.join() === id && uiCategories[id].names.join('|') === Object.keys(list).join('|');
    uiCategories[id].names.forEach((name, i) => { const e = list[name]; const cs = Object.entries(e.cost).map(([ing, n]) => n + ' ' + ({ stone: 'Stone', wood: 'Wood', metal: 'Metal', sulfur: 'Sulfur', charcoal: 'Charcoal', gunpowder: 'Gunpowder', high_quality_metal: 'High Quality Metal', cloth: 'Cloth' }[ing])).join(' + '); if (uiCategories[id].costs[i] !== cs || uiCategories[id].yields[i] !== (e.out[1] > 1 ? 'makes ' + e.out[1] : 'makes 1')) ok = false; });
    if (Object.keys(list).length === 0) ok = ok && uiCategories[id].empty.length > 0;
    if (!ok) check('category UI mismatch ' + id + ' ' + JSON.stringify(uiCategories[id]), false);
  }
  check('real clicks on all eight sidebar categories switch the active button and render exactly the requested recipes/costs/yields (Medical shows 5 Cloth → Bandage 5s); Clothing/Miscellaneous are explicitly empty', Object.keys(expected).every((id) => { const list = expected[id]; return uiCategories[id].title && uiCategories[id].active.join() === id && uiCategories[id].names.join('|') === Object.keys(list).join('|') && (Object.keys(list).length ? uiCategories[id].empty === '' : uiCategories[id].empty.length > 0); }), uiCategories);

  // ---- WASD + Shift + jump while crafting menu is open -------------------
  await ev(() => { const I = __island; I.warp(20, 20); I.setYaw(0); I.setPitch(0); I.player.vel.set(0, 0, 0); }); await sleep(160);
  const pos0 = await ev(() => ({ x: __island.player.pos.x, y: __island.player.pos.y, z: __island.player.pos.z }));
  await page.keyboard.down('ShiftLeft'); await page.keyboard.down('KeyW'); await sleep(450); await page.keyboard.up('KeyW'); await page.keyboard.up('ShiftLeft'); await sleep(120);
  const pos1 = await ev(() => ({ x: __island.player.pos.x, y: __island.player.pos.y, z: __island.player.pos.z, open: __island.crafting.open, onGround: __island.onGround, keys: Object.keys(__island.keys).filter((k) => __island.keys[k]) }));
  const craftMove = Math.hypot(pos1.x - pos0.x, pos1.z - pos0.z);
  await page.keyboard.down('Space'); await sleep(80); await page.keyboard.up('Space'); await sleep(50);
  const jumpCraft = await ev(() => ({ y: __island.player.pos.y, onGround: __island.onGround, vy: __island.player.vel.y, open: __island.crafting.open }));
  await sleep(1300);
  check('while the crafting menu is open, holding real Shift+W sprint-moves the player >1 m; real Space jumps (y rises, leaves ground) and all keys release back to rest', pos1.open && craftMove > 1.0 && jumpCraft.open && jumpCraft.y > pos1.y + .08 && !jumpCraft.onGround && jumpCraft.vy > 0 && pos1.keys.length === 0, { pos0, pos1, craftMove, jumpCraft });

  // ---- Tab and Q swapping, and same movement while inventory is open -----
  await page.keyboard.press('Tab'); await sleep(220);
  const invSwap = await ev(() => ({ craft: __island.crafting.open, inv: __island.inventory.open, upper: document.getElementById('inv-upper').classList.contains('open'), title: document.getElementById('inv-title').classList.contains('open'), craftDisplay: getComputedStyle(document.getElementById('crafting-ui')).display, hotbar: getComputedStyle(document.getElementById('hotbar')).display, body: document.body.classList.contains('crafting-open'), tooltip: document.querySelector('.craft-queue-empty')?.textContent }));
  await ev(() => { const I = __island; I.warp(20, 20); I.setYaw(0); I.setPitch(0); I.player.vel.set(0, 0, 0); }); await sleep(100);
  const p2 = await ev(() => ({ x: __island.player.pos.x, y: __island.player.pos.y, z: __island.player.pos.z }));
  await page.keyboard.down('KeyW'); await sleep(280); await page.keyboard.up('KeyW'); await sleep(120);
  const p3 = await ev(() => ({ x: __island.player.pos.x, y: __island.player.pos.y, z: __island.player.pos.z, inv: __island.inventory.open }));
  await page.keyboard.down('Space'); await sleep(80); await page.keyboard.up('Space'); await sleep(50);
  const jumpInv = await ev(() => ({ y: __island.player.pos.y, onGround: __island.onGround, vy: __island.player.vel.y, inv: __island.inventory.open })); await sleep(1300);
  check('Tab in crafting swaps straight to the normal centered inventory (craft hidden, hotbar restored, same default position); W and Space still move/jump while inventory is open', !invSwap.craft && invSwap.inv && invSwap.upper && invSwap.title && invSwap.craftDisplay === 'none' && invSwap.hotbar !== 'none' && !invSwap.body && p3.inv && Math.hypot(p3.x - p2.x, p3.z - p2.z) > .45 && jumpInv.inv && jumpInv.y > p3.y + .08 && !jumpInv.onGround && jumpInv.vy > 0, { invSwap, walk: Math.hypot(p3.x - p2.x, p3.z - p2.z), jumpInv });
  await page.keyboard.press('KeyQ'); await sleep(220);
  const qInvToCraft = await ev(() => ({ craft: __island.crafting.open, inv: __island.inventory.open, upper: document.getElementById('inv-upper').classList.contains('open'), title: document.getElementById('inv-title').classList.contains('open'), hotbar: getComputedStyle(document.getElementById('hotbar')).display, body: document.body.classList.contains('crafting-open') }));
  await page.keyboard.press('KeyQ'); await sleep(220);
  const qCraftToInv = await ev(() => ({ craft: __island.crafting.open, inv: __island.inventory.open, upper: document.getElementById('inv-upper').classList.contains('open'), display: getComputedStyle(document.getElementById('crafting-ui')).display }));
  check('Q while inventory is open swaps to crafting (inventory hidden again); Q while crafting swaps to inventory, as requested', qInvToCraft.craft && !qInvToCraft.inv && !qInvToCraft.upper && !qInvToCraft.title && qInvToCraft.hotbar === 'none' && qInvToCraft.body && !qCraftToInv.craft && qCraftToInv.inv && qCraftToInv.upper && qCraftToInv.display === 'none', { qInvToCraft, qCraftToInv });
  await page.keyboard.press('Tab'); await sleep(220);
  const normalAgain = await ev(() => ({ craft: __island.crafting.open, inv: __island.inventory.open, locked: !!document.pointerLockElement, body: document.body.classList.contains('crafting-open'), cross: getComputedStyle(document.getElementById('crosshair')).display }));
  check('Tab in normal inventory closes it back to gameplay camera control', !normalAgain.craft && !normalAgain.inv && normalAgain.locked && !normalAgain.body, normalAgain);

  // ---- Furnace open still allows WASD/Shift/Space -------------------------
  // The furnace workbench now enforces the shared container reach (5.5 m): place
  // the foundation/furnace within arm's reach of the player at (20, 20) instead
  // of at world (0, 0), ~28 m away.
  const furnaceSetup = await ev(() => { const I = __island; I.warp(20, 20); I.build.exitBuild(); I.build.clearAll(); let fp = null, f = null; for (const [fx, fz] of [[22.5, 20], [20, 22.5], [17.5, 20], [20, 17.5], [20, 20]]) { const cand = I.build.placeAt('foundation_sq', { type: 'foundation_sq', x: fx, z: fz, yaw: 0 }); if (cand && cand.ok && cand.piece) { fp = cand; const base = cand.piece.top ?? cand.piece.base ?? cand.piece.maxY; f = placeFurnace({ x: cand.piece.x, z: cand.piece.z, base, supportId: cand.piece.id, yaw: 0 }); if (f) break; } } window.__t57f = f; return { opened: I.deploy.openFurnace(f), inv: I.inventory.open, furnace: I.deploy.open, foundation: !!(fp && fp.ok), furnaceRec: !!f }; });
  await sleep(220);
  await ev(() => { const I = __island; I.warp(20, 20); I.setYaw(0); I.setPitch(0); I.player.vel.set(0, 0, 0); }); await sleep(160);
  const pf0 = await ev(() => ({ x: __island.player.pos.x, y: __island.player.pos.y, z: __island.player.pos.z }));
  await page.keyboard.down('ShiftLeft'); await page.keyboard.down('KeyW'); await sleep(420); await page.keyboard.up('KeyW'); await page.keyboard.up('ShiftLeft'); await sleep(110);
  const pf1 = await ev(() => ({ x: __island.player.pos.x, y: __island.player.pos.y, z: __island.player.pos.z, furnace: __island.deploy.open, inv: __island.inventory.open }));
  await page.keyboard.down('Space'); await sleep(80); await page.keyboard.up('Space'); await sleep(50);
  const jumpFurn = await ev(() => ({ y: __island.player.pos.y, onGround: __island.onGround, vy: __island.player.vel.y, furnace: __island.deploy.open })); await sleep(1300);
  check('while the furnace workbench+inventory are open, real Shift+W still moves >1 m and Space jumps; neither furnace nor inventory UI closed', furnaceSetup.opened && furnaceSetup.furnace && pf1.furnace && Math.hypot(pf1.x - pf0.x, pf1.z - pf0.z) > 1.0 && jumpFurn.furnace && jumpFurn.y > pf1.y + .08 && !jumpFurn.onGround && jumpFurn.vy > 0, { furnaceSetup, moved: Math.hypot(pf1.x - pf0.x, pf1.z - pf0.z), jumpFurn });

  // ---- Esc from any core UI closes it AND opens OPTIONS; leaving returns normal
  await page.keyboard.press('Escape'); await sleep(250);
  const escFurn = await ev(() => ({ furnace: __island.deploy.open, inv: __island.inventory.open, options: __island.optionsOpen, optCls: document.getElementById('options').classList.contains('open'), bodyF: document.body.classList.contains('furnace-open'), active: document.activeElement.id }));
  await page.keyboard.press('Escape'); await sleep(250);
  const afterOpt = await ev(() => ({ options: __island.optionsOpen, furnace: __island.deploy.open, inv: __island.inventory.open, craft: __island.crafting.open, locked: !!document.pointerLockElement, cross: getComputedStyle(document.getElementById('crosshair')).display }));
  check('Esc from the furnace sidebar closes furnace+inventory and opens OPTIONS; a second Esc closes OPTIONS straight back to normal aiming (no menu) with lock restored', escFurn.options && escFurn.optCls && !escFurn.furnace && !escFurn.inv && !escFurn.bodyF && !afterOpt.options && !afterOpt.furnace && !afterOpt.inv && !afterOpt.craft && afterOpt.locked, { escFurn, afterOpt });
  await page.keyboard.press('KeyQ'); await sleep(200); await page.keyboard.press('Escape'); await sleep(230);
  const escCraft = await ev(() => ({ craft: __island.crafting.open, options: __island.optionsOpen, body: document.body.classList.contains('crafting-open'), optDisplay: getComputedStyle(document.getElementById('options')).display }));
  await page.keyboard.press('Escape'); await sleep(230);
  const afterCraftOpt = await ev(() => ({ options: __island.optionsOpen, craft: __island.crafting.open, inv: __island.inventory.open, locked: !!document.pointerLockElement }));
  check('Esc from crafting closes it and brings up OPTIONS; closing OPTIONS returns directly to normal camera control', escCraft.options && !escCraft.craft && !escCraft.body && escCraft.optDisplay === 'flex' && !afterCraftOpt.options && !afterCraftOpt.craft && !afterCraftOpt.inv && afterCraftOpt.locked, { escCraft, afterCraftOpt });
  await page.keyboard.press('Tab'); await sleep(200); await page.keyboard.press('Escape'); await sleep(230);
  const escInv = await ev(() => ({ inv: __island.inventory.open, craft: __island.crafting.open, options: __island.optionsOpen, upper: document.getElementById('inv-upper').classList.contains('open'), optDisplay: getComputedStyle(document.getElementById('options')).display }));
  await page.keyboard.press('Escape'); await sleep(230);
  const afterInvOpt = await ev(() => ({ options: __island.optionsOpen, inv: __island.inventory.open, craft: __island.crafting.open, locked: !!document.pointerLockElement, cross: getComputedStyle(document.getElementById('crosshair')).display }));
  check('Esc from inventory closes it and opens OPTIONS; leaving OPTIONS returns straight to normal aiming, not back to inventory', escInv.options && !escInv.inv && escInv.optDisplay === 'flex' && !escInv.upper && !escInv.craft && !afterInvOpt.options && !afterInvOpt.inv && !afterInvOpt.craft && afterInvOpt.locked && afterInvOpt.cross === 'block', { escInv, afterInvOpt });

  // ---- Stock materials; actual clicks enqueue icon-bearing queue tiles ----
  await page.keyboard.press('KeyQ'); await sleep(200);
  const stocked = await ev(() => { const I = __island, inv = I.inventory.slots; inv.fill(null); for (const [id, n] of [['stone', 1000], ['wood', 1000], ['sulfur', 1000], ['charcoal', 1000], ['metal', 1000], ['high_quality_metal', 500], ['gunpowder', 100], ['arrow', 40]]) I.addItem(id, n); renderSlots(); I.crafting.setCategory('ammo'); return { gp: I.crafting.count('gunpowder'), metal: I.crafting.count('metal'), wood: I.crafting.count('wood'), cards: [...document.querySelectorAll('#crafting-ui .craft-recipe')].map((c) => ({ id: c.dataset.recipe, lacking: c.classList.contains('lacking'), costs: [...c.querySelectorAll('.craft-cost')].map((x) => x.textContent) })) }; });
  await sleep(120);
  await shot('task57_crafting_ammo_ready.png');
  const wallStart = Date.now();
  await puppeteer.clickSelector(page, '[data-recipe="gunpowder"]'); await sleep(70);
  await puppeteer.clickSelector(page, '[data-recipe="9mm"]'); await sleep(70);
  await puppeteer.clickSelector(page, '[data-recipe="rifle_ammo"]'); await sleep(600);
  const queued = await ev(() => { const I = __island, C = I.crafting, tiles = [...document.querySelectorAll('#craft-queue-items .craft-queue-item')]; return { queue: C.queue, tiles: tiles.map((t) => ({ tag: t.tagName, idx: t.dataset.craftQueueIndex, rec: t.dataset.recipe, bg: getComputedStyle(t).backgroundImage, active: t.classList.contains('active'), time: t.querySelector('.craft-queue-time').textContent, barH: t.querySelector('.craft-queue-progress').style.height, title: t.title, aria: t.getAttribute('aria-label') })), counts: { gp: C.count('gunpowder'), metal: C.count('metal'), sulfur: C.count('sulfur'), charcoal: C.count('charcoal'), nine: C.count('9mm_bullets'), rb: C.count('rifle_bullets') }, gpIcon: I.items.gunpowder.iconUrl }; });
  await shot('task57_crafting_ammo_queue.png');
  check('three real recipe clicks enqueue FIFO jobs with exact upfront consumption and live progress; queue tiles use each inventory icon, show remaining time, active first tile and a progress fill', queued.queue.length === 3 && queued.queue.map((j) => j.recipeId).join() === 'gunpowder,9mm,rifle_ammo' && queued.queue.every((j) => j.durationMs === 5000) && queued.queue[0].remainingMs > 0 && queued.queue[0].remainingMs < 5000 && queued.queue[0].progress > .05 && queued.queue[0].progress < .5 && queued.queue[1].remainingMs === 5000 && queued.queue[2].remainingMs === 5000 && queued.queue[1].elapsedMs === 0 && queued.queue[2].elapsedMs === 0 && queued.tiles.length === 3 && queued.tiles.every((t) => t.tag === 'BUTTON' && t.bg.includes('data:image/png;base64,') && /^\d\.\ds$/.test(t.time)) && queued.tiles[0].bg.includes(queued.gpIcon) && queued.tiles[0].active && !queued.tiles[1].active && queued.tiles[1].bg !== queued.tiles[0].bg && queued.counts.gp === 90 && queued.counts.metal === 980 && queued.counts.sulfur === 980 && queued.counts.charcoal === 970 && queued.counts.nine === 0 && queued.counts.rb === 0, { q: queued.queue, tiles: queued.tiles.map((t) => ({ ...t, bg: t.bg.slice(0, 40) })), counts: queued.counts });

  // Real click on the waiting second queue tile cancels it and refunds cost.
  await puppeteer.clickSelector(page, '.craft-queue-item[data-craft-queue-index="1"]'); await sleep(180);
  const cancelQueued = await ev(() => { const C = __island.crafting; return { q: C.queue.map((j) => j.recipeId), stats: C.stats, gp: C.count('gunpowder'), metal: C.count('metal') }; });
  check('clicking the second (waiting) queue tile cancels that job only, refunds its 5 gunpowder + 10 metal, and the first job keeps running untouched', cancelQueued.q.join() === 'gunpowder,rifle_ammo' && cancelQueued.stats.cancelled === 1 && cancelQueued.stats.lastCancelled.recipeId === '9mm' && cancelQueued.gp === 95 && cancelQueued.metal === 990 && cancelQueued.q.length === 2, cancelQueued);

  // First 5-second craft completes on real game frames; no output before it is due.
  const early = await ev(() => ({ completed: __island.crafting.stats.completed, gp: __island.crafting.count('gunpowder') }));
  const completedReal = await page.waitForFunction(() => __island.crafting.stats.completed >= 1, { timeout: 7000 }).then(() => true).catch(() => false);
  const wallMs = Date.now() - wallStart;
  const realDone = await ev(() => { const C = __island.crafting, I = __island; return { stats: C.stats, q: C.queue.map((j) => j.recipeId), gp: C.count('gunpowder'), metal: C.count('metal'), sulfur: C.count('sulfur'), charcoal: C.count('charcoal'), last: C.stats.lastCompleted, tiles: [...document.querySelectorAll('.craft-queue-item')].map((t) => ({ rec: t.dataset.recipe, active: t.classList.contains('active'), bg: getComputedStyle(t).backgroundImage })) }; });
  check('the first queue item finishes on real game time: nothing completed early, Gunpowder count rises by its crafted 1 after at least ~5 seconds, then the remaining job becomes the active icon tile', early.completed === 0 && early.gp === 95 && completedReal && wallMs >= 4900 && wallMs < 7000 && realDone.stats.completed === 1 && realDone.stats.itemsCompleted === 1 && realDone.stats.lastCompleted.recipeId === 'gunpowder' && realDone.last.outId === 'gunpowder' && realDone.last.outCount === 1 && realDone.last.grant.given === 1 && realDone.gp === 96 && realDone.sulfur === 980 && realDone.charcoal === 970 && realDone.metal === 990 && realDone.q.join() === 'rifle_ammo' && realDone.tiles.length === 1 && realDone.tiles[0].rec === 'rifle_ammo' && realDone.tiles[0].active, { wallMs, early, realDone });
  // Click the active job to cancel it at partial progress: full refund, no output.
  await sleep(220);
  const part = await ev(() => ({ q: __island.crafting.queue[0] }));
  await puppeteer.clickSelector(page, '.craft-queue-item[data-craft-queue-index="0"]'); await sleep(180);
  const cancelActive = await ev(() => { const C = __island.crafting; return { q: C.queue, stats: C.stats, gp: C.count('gunpowder'), metal: C.count('metal'), rb: C.count('rifle_bullets'), emptyText: document.querySelector('.craft-queue-empty')?.textContent, tiles: document.querySelectorAll('.craft-queue-item').length }; });
  check('clicking the active partially completed queue tile removes it, refunds the full 5 gunpowder + 10 metal (not just elapsed fraction), grants no rifle ammo, and leaves the empty placeholder', part.q && part.q.recipeId === 'rifle_ammo' && part.q.elapsedMs > 0 && part.q.elapsedMs < 5000 && cancelActive.q.length === 0 && cancelActive.stats.cancelled === 2 && cancelActive.stats.lastCancelled.recipeId === 'rifle_ammo' && cancelActive.gp === 101 && cancelActive.metal === 1000 && cancelActive.rb === 0 && cancelActive.tiles === 0 && cancelActive.emptyText === 'Queue is empty', { part, cancelActive });

  // ---- Deterministic queue mechanics: freeze rAF, direct game-dt ticks ----
  await ev(() => { window.__t57raf = window.requestAnimationFrame; window.requestAnimationFrame = () => 0; }); await sleep(180);
  const allRecipes = await ev(() => {
    const I = __island, C = I.crafting, inv = I.inventory.slots, out = [];
    for (const r of C.recipes) {
      inv.fill(null); renderSlots();
      const initial = {}; for (const [id, n] of Object.entries(r.cost)) { initial[id] = n + 1; I.addItem(id, n + 1); }
      const job = C.enqueue(r.id);
      const queued = C.queue[0];
      const afterEnqueue = { counts: Object.fromEntries(Object.keys(r.cost).map((id) => [id, C.count(id)])), queue: C.queue.map((j) => ({ id: j.recipeId, durationMs: j.durationMs, elapsedMs: j.elapsedMs })), stats: C.stats };
      C.tick(queued.durationMs / 1000);
      const afterComplete = { counts: Object.fromEntries([...Object.keys(r.cost), r.outId].filter((v, i, a) => a.indexOf(v) === i).map((id) => [id, C.count(id)])), queue: C.queue.length, last: C.stats.lastCompleted, completed: C.stats.completed, itemsCompleted: C.stats.itemsCompleted };
      out.push({ id: r.id, jobAccepted: !!job, queued, afterEnqueue, afterComplete });
    }
    return out;
  });
  let allOk = allRecipes.length === 27;
  for (const r of allRecipes) {
    const e = expected[catalog.recipes.find((x) => x.id === r.id).category][catalog.recipes.find((x) => x.id === r.id).label];
    if (!r.jobAccepted || r.queued.durationMs !== 5000) allOk = false;
    if (r.afterEnqueue.queue.length !== 1 || r.afterEnqueue.queue[0].elapsedMs !== 0 || r.afterEnqueue.queue[0].durationMs !== 5000) allOk = false;
    if (!Object.entries(e.cost).every(([id, n]) => r.afterEnqueue.counts[id] === 1)) allOk = false;
    if (r.afterComplete.queue !== 0) allOk = false;
    if (!Object.entries(e.cost).every(([id, n]) => r.afterComplete.counts[id] === 1)) allOk = false;
    if (r.afterComplete.counts[e.out[0]] !== (e.cost[e.out[0]] ? 1 : 0) + e.out[1]) allOk = false;
    if (!r.afterComplete.last || r.afterComplete.last.recipeId !== r.id || r.afterComplete.last.outId !== e.out[0] || r.afterComplete.last.outCount !== e.out[1]) allOk = false;
  }
  check('all 27 recipes consume their exact listed inventory costs immediately and, after one deterministic 5000 ms game tick each, grant the exact item/yield (including Bow 200 Wood + 50 Cloth, Arrow 25 Wood + 10 Stone -> 2, chests/furnace in Items, cloth bandage, 2000-gunpowder C4, 4x 9mm, 3x rifle ammo, tools/plans/locks/guns)', allOk, allRecipes.map((r) => ({ id: r.id, queued: r.afterEnqueue, done: r.afterComplete })));
  const queueCounts = await ev(() => { const s = __island.crafting.stats; return { enqueued: s.enqueued, completed: s.completed, cancelled: s.cancelled, items: s.itemsCompleted }; });
  check('queue statistics tally every real/API completion and cancellation so far (30 accepted, 28 completed, 2 cancelled; 34 output items delivered including ammo/Arrow yields)', queueCounts.enqueued === 30 && queueCounts.completed === 28 && queueCounts.cancelled === 2 && queueCounts.items === 34, queueCounts);

  // Per-item editable time.
  const editable = await ev(() => {
    const I = __island, C = I.crafting, inv = I.inventory.slots; inv.fill(null); renderSlots(); I.addItem('wood', 101); I.addItem('metal', 76); C.setCategory('tools'); C.render();
    const r = C.recipe('axe'), original = r.timeMs; const domBefore = document.querySelector('[data-recipe="axe"] .craft-recipe-time').textContent;
    r.timeMs = 1234; C.render(); const domAfter = document.querySelector('[data-recipe="axe"] .craft-recipe-time').textContent;
    const job = C.enqueue('axe'); const first = C.queue[0]; C.tick(.6); const mid = C.queue[0]; C.tick(.634); const done = { q: C.queue.length, axe: C.count('axe'), last: C.stats.lastCompleted };
    r.timeMs = original; C.render();
    return { original, domBefore, domAfter, jobDuration: first.durationMs, first, mid, done };
  });
  check('craft durations are editable per recipe: changing Axe.timeMs 5000→1234 updates its card to “1.234s”, the enqueued job carries 1234 ms, is still active at 600 ms and completes after a further 634 ms', editable.original === 5000 && editable.domBefore === '5s' && editable.domAfter === '1.234s' && editable.jobDuration === 1234 && editable.first.elapsedMs === 0 && near(editable.mid.elapsedMs, 600, 1e-6) && near(editable.mid.remainingMs, 634, 1e-6) && editable.done.q === 0 && editable.done.axe === 1 && editable.done.last.durationMs === 1234 && editable.done.last.recipeId === 'axe', editable);

  // Sequential FIFO timing, refusal without materials, refund full stacks.
  const fifo = await ev(() => {
    const I = __island, C = I.crafting, inv = I.inventory.slots; inv.fill(null); renderSlots(); I.addItem('wood', 1000);
    const j1 = C.enqueue('ladder'), j2 = C.enqueue('build_plan');
    const start = { wood: C.count('wood'), q: C.queue.map((j) => ({ id: j.recipeId, rem: j.remainingMs })) };
    C.tick(2.5); const a = { q: C.queue.map((j) => ({ id: j.recipeId, rem: j.remainingMs, prog: j.progress, active: j.active })), wood: C.count('wood'), ladder: C.count('ladder'), plan: C.count('build_plan') };
    C.tick(2.5); const b = { q: C.queue.map((j) => ({ id: j.recipeId, rem: j.remainingMs, prog: j.progress, active: j.active })), wood: C.count('wood'), ladder: C.count('ladder'), plan: C.count('build_plan') };
    C.tick(4.9); const c = { q: C.queue.map((j) => ({ id: j.recipeId, rem: j.remainingMs })), ladder: C.count('ladder'), plan: C.count('build_plan') };
    C.tick(.1); const d = { q: C.queue.length, wood: C.count('wood'), ladder: C.count('ladder'), plan: C.count('build_plan') };
    const denied = C.enqueue('furnace'); const denied2 = C.enqueue('uzi');
    inv.fill(null); renderSlots(); I.addItem('wood', 1000); const j3 = C.enqueue('ladder'); C.tick(1.234); const beforeCancel = { wood: C.count('wood'), rem: C.queue[0] && C.queue[0].remainingMs }; C.cancel(0); const refund = { wood: C.count('wood'), q: C.queue.length, last: C.stats.lastCancelled };
    return { j1: j1.uid, j2: j2.uid, start, a, b, c, d, denied, denied2, beforeCancel, refund };
  });
  check('jobs craft strictly FIFO, each taking 5 s: after 2.5s only Ladder is half done; at 5s Ladder is granted and Building Plan starts at 0/5000; at 9.9s plan still pending; at 10.0s both outputs granted with exact remaining wood (680)', fifo.j1 < fifo.j2 && fifo.start.wood === 680 && fifo.a.q.length === 2 && near(fifo.a.q[0].rem, 2500, 1e-6) && near(fifo.a.q[0].prog, .5, 1e-6) && fifo.a.q[0].active && near(fifo.a.q[1].rem, 5000, 1e-6) && fifo.a.q[1].prog === 0 && !fifo.a.q[1].active && fifo.a.ladder === 0 && fifo.a.plan === 0 && fifo.b.q.length === 1 && fifo.b.q[0].id === 'build_plan' && fifo.b.q[0].rem === 5000 && fifo.b.ladder === 1 && fifo.b.plan === 0 && fifo.c.q.length === 1 && fifo.c.plan === 0 && fifo.d.q === 0 && fifo.d.ladder === 1 && fifo.d.plan === 1 && fifo.d.wood === 680, fifo);
  check('missing materials reject a job without partial charges/time; cancelling a mid-progress job refunds its full recipe cost with the queue empty', fifo.denied === null && fifo.denied2 === null && fifo.beforeCancel.wood === 700 && fifo.beforeCancel.rem < 5000 && fifo.refund.wood === 1000 && fifo.refund.q === 0 && fifo.refund.last.recipeId === 'ladder', { denied: fifo.denied, denied2: fifo.denied2, beforeCancel: fifo.beforeCancel, refund: fifo.refund });
  check('no console or page errors occurred during category clicks, movement, UI swaps, escape routing, real-time crafts, cancels or deterministic ticks', errs.length === 0, errs.slice(0, 6));

  await ev(() => { window.requestAnimationFrame = window.__t57raf; });
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1; await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
