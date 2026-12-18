// Task 56 regression: the inventory never moves when a furnace (or loot bag)
// UI opens; the furnace is a compact neutral left sidebar with only the
// Furnace title, square slots and a bottom Turn On/Off button.
// Run: SHOT=1 node dbg/task56_furnace_sidebar_ui.js
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, t = .02) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= t;
const rectNear = (a, b) => ['left', 'right', 'top', 'bottom', 'width', 'height'].every((k) => near(a[k], b[k]));
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 2300) : '')); };
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 240000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 }); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  const ev = (fn, ...args) => page.evaluate(fn, ...args);
  const shot = async (file) => { if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, file) }); };
  await page.goto(`${BASE}/index.html?room=furnaceui_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.deploy && window.__island.multiplayer.online === true', { timeout: 60000 }); await sleep(750);
  await page.mouse.click(640, 360); await sleep(550);

  // Real inventory opened with Tab: this is the canonical position.
  await page.keyboard.press('Tab'); await sleep(280);
  const geom = () => ev(() => {
    const R = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: +r.left.toFixed(3), top: +r.top.toFixed(3), right: +r.right.toFixed(3), bottom: +r.bottom.toFixed(3), width: +r.width.toFixed(3), height: +r.height.toFixed(3) }; };
    const inv = document.getElementById('inv-upper'), title = document.getElementById('inv-title'), hot = document.getElementById('hotbar'), p = document.querySelector('.furnace-panel'), btn = document.getElementById('furnace-toggle');
    const s = inv.querySelector('.slot'), fs = document.querySelector('#furnace-ui .furnace-slot');
    return { w: innerWidth, h: innerHeight, inv: R(inv), title: R(title), hot: R(hot), invDisplay: getComputedStyle(inv).display, invSlot: s ? R(s) : null,
      panel: R(p), backpackPanel: R(document.querySelector('.backpack-panel')), backpackSlot: R(document.querySelector('.backpack-slot')), btn: R(btn), slot: fs ? R(fs) : null, invTransform: getComputedStyle(inv).transform, titleTransform: getComputedStyle(title).transform,
      invCss: { bg: getComputedStyle(s || inv).backgroundColor, radius: getComputedStyle(s || inv).borderRadius }, furnaceCss: fs ? { bg: getComputedStyle(fs).backgroundColor, radius: getComputedStyle(fs).borderRadius, panelBg: getComputedStyle(p).backgroundColor, panelRadius: getComputedStyle(p).borderRadius, btnRadius: getComputedStyle(btn).borderRadius, btnBg: getComputedStyle(btn).backgroundColor, titleFont: getComputedStyle(document.querySelector('.furnace-title')).fontFamily } : null };
  });
  const base1280 = await geom();
  await shot('task56_inventory_default.png');
  await page.keyboard.press('Tab'); await sleep(250);

  const setup = await ev(() => {
    const I = __island; I.build.exitBuild(); I.build.clearAll(); I.warp(20, 20);
    const fp = I.build.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    if (!fp.ok) return { error: 'foundation failed' };
    const base = fp.piece.top ?? fp.piece.base;
    const f = placeFurnace({ x: fp.piece.x, z: fp.piece.z, base, supportId: fp.piece.id, yaw: 0 });
    if (!f) return { error: 'placeFurnace failed', piece: Object.keys(fp.piece) };
    window.__t56f = f;
    const s = I.inventory.slots; s[10] = { id: 'wood', count: 1000 }; s[11] = { id: 'metal_ore', count: 500 }; s[12] = { id: 'sulfur_ore', count: 500 }; s[13] = { id: 'stone', count: 5 }; renderSlots();
    const opened = I.deploy.openFurnace(f);
    return { opened, id: f.id, inventoryOpen: I.inventory.open, furnaceOpen: I.deploy.open, base, x: f.x, z: f.z };
  });
  await sleep(250);
  const open1280 = await geom();
  check('opening the real furnace UI shows the same inventory grid and INVENTORY title at the exact same pixel rectangle as plain Tab inventory (no shift, resize, transform or bottom change)', setup.opened && open1280.invDisplay === 'grid' && rectNear(open1280.inv, base1280.inv) && rectNear(open1280.title, base1280.title) && rectNear(open1280.hot, base1280.hot) && rectNear(open1280.invSlot, base1280.invSlot) && open1280.invTransform === base1280.invTransform && open1280.titleTransform === base1280.titleTransform && near(open1280.inv.left, 640 - open1280.inv.width / 2, .05), { base: { inv: base1280.inv, title: base1280.title, slot: base1280.invSlot, transform: base1280.invTransform }, furnaceOpen: { inv: open1280.inv, title: open1280.title, slot: open1280.invSlot, transform: open1280.invTransform } });
  check('furnace panel is on the left side of the screen, fully to the left of the inventory and title with a clear gap, and clear of the hotbar/viewport at 1280×720', open1280.panel.left >= 0 && open1280.panel.right < open1280.inv.left - 8 && open1280.panel.right < open1280.title.left - 8 && open1280.panel.bottom < open1280.hot.top - 8 && open1280.panel.bottom < 720 && open1280.btn.bottom <= open1280.panel.bottom && open1280.panel.right < 640, { panel: open1280.panel, inv: open1280.inv, title: open1280.title, hot: open1280.hot, gapToInventory: +(open1280.inv.left - open1280.panel.right).toFixed(2) });

  const txt = await ev(() => {
    const root = document.getElementById('furnace-ui');
    const visible = (el) => { if (!el) return false; const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const labels = [...root.querySelectorAll('.furnace-label, .f-readout, .f-tag')].filter(visible).length;
    const title = root.querySelector('.furnace-title'), btn = document.getElementById('furnace-toggle');
    const btnR = btn.getBoundingClientRect(), panel = document.querySelector('.furnace-panel').getBoundingClientRect(), slots = [...root.querySelectorAll('.furnace-slot')];
    const lastSlotBottom = Math.max(...slots.map((s) => s.getBoundingClientRect().bottom));
    return { innerText: root.innerText.trim(), lines: root.innerText.trim().split(/\n+/).map((s) => s.trim()).filter(Boolean), titleText: title.textContent.trim(), titleVisible: visible(title), btnVisible: visible(btn), btnText: btn.textContent.trim(), takeExists: !!document.getElementById('furnace-take'), takeButtons: [...root.querySelectorAll('button')].map((b) => b.textContent.trim()), labelsVisible: [...root.querySelectorAll('.furnace-label, .f-tag')].filter(visible).length, stateVisible: visible(document.getElementById('furnace-state')), readoutVisible: visible(document.querySelector('.furnace-readout')), hintVisible: visible(document.getElementById('furnace-hint')), slots: slots.length, btnAtBottom: btnR.top > lastSlotBottom && btnR.bottom <= panel.bottom, slotKinds: slots.map((s) => s.dataset.kind), slotParentButtons: slots.filter((s) => s.closest('button')).length };
  });
  check('furnace sidebar title is simply “Furnace”; empty state visibly contains only that title and the bottom “Turn On” button — no slot labels, tags, state/readout/hint, and no Take Outputs button exists', txt.titleText === 'Furnace' && txt.titleVisible && txt.btnVisible && txt.btnText === 'Turn On' && txt.takeExists === false && txt.takeButtons.join(',') === 'Turn On' && txt.labelsVisible === 0 && txt.slots === 6 && txt.stateVisible === false && txt.readoutVisible === false && txt.hintVisible === false && txt.btnAtBottom && txt.lines.join('|') === 'Furnace|Turn On', txt);
  check('furnace shares the inventory design language: same neutral raw square slot colour and zero radius, same dark translucent sheet, flat button and white sans-serif heading', open1280.furnaceCss && open1280.furnaceCss.bg === open1280.invCss.bg && open1280.furnaceCss.radius === '0px' && open1280.invCss.radius === '0px' && open1280.furnaceCss.panelRadius === '0px' && open1280.furnaceCss.panelBg === 'rgba(23, 26, 29, 0.82)' && open1280.furnaceCss.btnRadius === '0px' && /sans-serif/i.test(open1280.furnaceCss.titleFont) && !/Georgia|Times New Roman/i.test(open1280.furnaceCss.titleFont), { inventory: open1280.invCss, furnace: open1280.furnaceCss });

  // Responsive: inventory stays fixed, panel stays left with no overlap.
  const widths = [];
  for (const [w, h] of [[1366, 768], [1440, 900], [1920, 1080], [1120, 720], [1280, 720]]) {
    await page.setViewport({ width: w, height: h }); await sleep(220);
    const open = await geom();
    await ev(() => { const I = __island; I.deploy.closeFurnace(false); I.inventory.toggle(true, false); }); await sleep(180);
    const base = await geom();
    await ev(() => { const I = __island; I.inventory.toggle(false, false); I.deploy.openFurnace(window.__t56f); }); await sleep(180);
    widths.push({ w, h, base: base.inv, opened: open.inv, panel: open.panel, title: open.title, gap: +(open.inv.left - open.panel.right).toFixed(2), screenLeftHalf: open.panel.right < w / 2, sameInv: rectNear(open.inv, base.inv), sameTitle: rectNear(open.title, base.title), clear: open.panel.right < open.inv.left - 4 && open.inv.left > 0 && open.inv.right < w && open.panel.left >= 0 });
  }
  check('across 1366×768, 1440×900, 1920×1080, 1120×720 and back to 1280×720 the inventory rectangle is pixel-identical with the furnace open, and the left sidebar never overlaps it', widths.every((r) => r.sameInv && r.sameTitle && r.clear && r.screenLeftHalf && r.gap >= 4), widths);

  // Use the real fuel/ore slots, then click the real button.
  const fill = await ev(() => { const I = __island, f = window.__t56f; const a = I.deploy.deposit(10, 'fuel', 0), b = I.deploy.deposit(11, 'ore', 0), c = I.deploy.deposit(12, 'ore', 1); return { a, b, c, fuel: f.fuel, ore: f.ore, inv: [I.inventory.slots[10], I.inventory.slots[11], I.inventory.slots[12]] }; });
  await puppeteer.clickSelector(page, '#furnace-toggle'); await sleep(180);
  const on = await ev(() => { const I = __island, f = window.__t56f, root = document.getElementById('furnace-ui'); return { on: f.on, btn: document.getElementById('furnace-toggle').textContent.trim(), lines: root.innerText.trim().split(/\n+/).map((s) => s.trim()).filter(Boolean), bg: getComputedStyle(document.getElementById('furnace-toggle')).backgroundColor }; });
  const produced = await ev(() => { const I = __island, f = window.__t56f; I.deploy.tickFurnace(f, 120); const root = document.getElementById('furnace-ui'); return { wood: f.fuel.count, out: f.output.map((s) => s && ({ id: s.id, count: s.count })), outEls: [...document.querySelectorAll('#furnace-output-slot-0,#furnace-output-slot-1,#furnace-output-slot-2')].map((e) => ({ item: e.dataset.item, count: e.querySelector('.f-count').textContent, icon: !!e.querySelector('.f-icon').style.backgroundImage })), lines: root.innerText.trim().split(/\n+/).map((s) => s.trim()).filter(Boolean), labelsVisible: [...root.querySelectorAll('.furnace-label,.f-tag')].filter((e) => getComputedStyle(e).display !== 'none').length }; });
  check('dragged-in stacks render via the square slots and the real bottom button switches to “Turn Off”; after smelting, outputs show only their icons/counts with no restored labels or extra text', fill.a && fill.b && fill.c && on.on && on.btn === 'Turn Off' && produced.wood < 1000 && produced.out.some((s) => s && s.count > 0) && produced.outEls.some((e) => e.item && e.icon && /^x\d+$/.test(e.count)) && produced.labelsVisible === 0 && produced.lines.every((t) => /^(Furnace|Turn On|Turn Off|x\d+)$/.test(t)) && on.lines.every((t) => /^(Furnace|Turn On|Turn Off|x\d+)$/.test(t)) && on.lines.includes('Turn Off'), { fill, on, produced });
  await shot('task56_furnace_sidebar.png');

  // The loot backpack shares the sidebar rule: adding its real body class must
  // not move the inventory either (visual regression for the same fixed rule).
  await ev(() => { document.body.classList.add('backpack-open'); document.getElementById('backpack-ui').classList.add('open'); }); await sleep(150);
  const bp = await geom();
  check('the same fixed-inventory CSS rule holds for the loot-backpack-open state: inventory/title boxes unchanged and its compact sidebar still sits left of them', rectNear(bp.inv, open1280.inv) && rectNear(bp.title, open1280.title) && bp.backpackPanel.right < bp.inv.left - 4 && bp.backpackSlot.width >= 25 && bp.backpackSlot.height >= 25, { invOpen: bp.inv, invBase: open1280.inv, titleOpen: bp.title, titleBase: open1280.title, backpackPanel: bp.backpackPanel, backpackSlot: bp.backpackSlot });
  await ev(() => { document.body.classList.remove('backpack-open'); document.getElementById('backpack-ui').classList.remove('open'); });
  check('no console or page errors during furnace opening, text/style inspection, responsive resizing, deposits, button toggles or smelting display', errs.length === 0, errs.slice(0, 4));

  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1; await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
