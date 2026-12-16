// Task 9 probe: every gameplay UI surface is doubled, while the escape/start
// overlay keeps its original dimensions.
//   * inventory + hotbar: 104 px slots (was 52), 80 px icons (was 40), 10 px
//     gaps (was 5), doubled fonts/offsets; 24-slot inventory and hotbar both
//     fit on a 1280x720 viewport without overlap.
//   * radial: 760 px ring (was 380), 400 px hub (was 200), 280 px wedge orbit
//     (was 140), 128 px wedges (was 64), doubled icons/fonts/pointer.
//   * drag ghost, pickup prompt, toast, crosshair and build bar also doubled.
//   * overlay h1/p/keys/kbd and gap/max-width are unchanged.
// Run: SHOT=1 node dbg/task9_ui_scale.js   (expects http://localhost:8021 serving)
const path = require('path');
const puppeteer = require('puppeteer-core');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 60000 });
  await sleep(250);

  const r = await page.evaluate(() => {
    const out = {};
    const cs = (el) => getComputedStyle(el);
    const px = (v) => parseFloat(v);
    const overlay = document.getElementById('overlay');
    out.overlay = {
      display: cs(overlay).display, gap: cs(overlay).gap,
      h1Font: cs(overlay.querySelector('h1')).fontSize,
      pFont: cs(overlay.querySelector('p')).fontSize,
      keysSpanFont: cs(overlay.querySelector('.keys span')).fontSize,
      keysMaxWidth: cs(overlay.querySelector('.keys')).maxWidth,
      kbdFont: cs(overlay.querySelector('kbd')).fontSize,
      title: overlay.querySelector('h1').textContent,
    };
    const slot = document.querySelector('#hotbar .slot');
    const count = slot.querySelector('.count'), num = slot.querySelector('.num');
    out.inventory = {
      slotW: cs(slot).width, slotH: cs(slot).height,
      slotIcon: cs(slot).backgroundSize, slotRadius: cs(slot).borderRadius,
      countFont: cs(count).fontSize, numFont: cs(num).fontSize,
      hotbarGap: cs(document.getElementById('hotbar')).gap,
      hotbarBottom: cs(document.getElementById('hotbar')).bottom,
      upperBottom: cs(document.getElementById('inv-upper')).bottom,
      upperDisplay: cs(document.getElementById('inv-upper')).display,
      titleFont: cs(document.getElementById('inv-title')).fontSize,
      titleBottom: cs(document.getElementById('inv-title')).bottom,
      hotbarSlots: document.querySelectorAll('#hotbar .slot').length,
      upperSlots: document.querySelectorAll('#inv-upper .slot').length,
      ghostW: cs(document.getElementById('drag-ghost')).width,
      ghostH: cs(document.getElementById('drag-ghost')).height,
      ghostIcon: cs(document.getElementById('drag-ghost')).backgroundSize,
      crosshairW: cs(document.getElementById('crosshair')).width,
      crosshairH: cs(document.getElementById('crosshair')).height,
    };
    const pickup = document.getElementById('pickup'), toast = document.getElementById('toast'), bar = document.getElementById('buildbar');
    out.other = {
      pickupFont: cs(pickup).fontSize, pickupBottom: cs(pickup).bottom, pickupPad: cs(pickup).padding, pickupRadius: cs(pickup).borderRadius,
      toastFont: cs(toast).fontSize,
      barBottom: cs(bar).bottom, barFont: cs(bar).fontSize,
      barPad: cs(bar).padding, barRadius: cs(bar).borderRadius,
    };
    const ring = document.querySelector('#radialfx .ring'), hub = document.querySelector('#radialfx .hub');
    const wedge = document.querySelector('#radial .wedge');
    out.radialClosed = {
      ringW: cs(ring).width, ringH: cs(ring).height,
      hubW: cs(hub).width, hubH: cs(hub).height,
      hubIconW: cs(hub.querySelector('.ic svg')).width,
      hubNameFont: cs(hub.querySelector('.nm')).fontSize,
      hubDescFont: cs(hub.querySelector('.ds')).fontSize,
      wedgeW: cs(wedge).width, wedgeH: cs(wedge).height,
      wedgeIconW: cs(wedge.querySelector('.ic svg')).width,
      cursorW: cs(document.getElementById('radial-cursor')).width,
      cursorBorder: cs(document.getElementById('radial-cursor')).borderWidth,
      ringHidden: cs(document.getElementById('radialfx')).display === 'none',
    };
    return out;
  });

  // ---- Inventory open + populated for the screenshot and box checks --------
  const inv = await page.evaluate(async () => {
    const isl = window.__island;
    isl.inventory.setLocked(true);
    const inv = isl.inventory.slots;
    inv[0] = { id: 'wood', count: 12 };
    inv[1] = { id: 'axe', count: 1 };
    inv[8] = { id: 'wood', count: 3 };
    inv[26] = { id: 'wood', count: 7 };
    isl.inventory.selectHotbar(0);
    isl.inventory.toggle(true);
    await new Promise((r) => setTimeout(r, 220));
    const upper = document.getElementById('inv-upper'), hotbar = document.getElementById('hotbar'), title = document.getElementById('inv-title');
    const ur = upper.getBoundingClientRect(), hr = hotbar.getBoundingClientRect(), tr = title.getBoundingClientRect();
    const cs = getComputedStyle;
    const count26 = document.querySelector('#hotbar .slot[data-slot="26"] .count');
    return {
      open: isl.inventory.open, upperDisplay: cs(upper).display, titleDisplay: cs(title).display,
      upper: { l: +ur.left.toFixed(1), r: +ur.right.toFixed(1), t: +ur.top.toFixed(1), b: +ur.bottom.toFixed(1), w: +ur.width.toFixed(1), h: +ur.height.toFixed(1) },
      hotbar: { l: +hr.left.toFixed(1), r: +hr.right.toFixed(1), t: +hr.top.toFixed(1), b: +hr.bottom.toFixed(1), w: +hr.width.toFixed(1), h: +hr.height.toFixed(1) },
      title: { l: +tr.left.toFixed(1), r: +tr.right.toFixed(1), t: +tr.top.toFixed(1), b: +tr.bottom.toFixed(1), w: +tr.width.toFixed(1), h: +tr.height.toFixed(1) },
      count26Text: count26.textContent, count26Font: cs(count26).fontSize,
      viewport: [window.innerWidth, window.innerHeight],
    };
  });
  if (process.env.SHOT) { await sleep(1550); await page.screenshot({ path: path.join(__dirname, 'task9_ui_inventory.png') }); }
  await page.evaluate(() => window.__island.inventory.toggle(false));
  await sleep(120);

  // ---- Build plan radial open with real held RMB ---------------------------
  await page.evaluate(() => { const isl = window.__island; isl.inventory.selectHotbar(1); isl.build.setPiece('u_stairs'); });
  await page.mouse.move(640, 360);
  await page.mouse.down({ button: 'right' });
  await sleep(220);
  const radialOpen = await page.evaluate(() => {
    const isl = window.__island, B = isl.build;
    const cs = (el) => getComputedStyle(el);
    const ring = document.querySelector('#radialfx .ring'), hub = document.querySelector('#radialfx .hub');
    const rr = ring.getBoundingClientRect(), hr = hub.getBoundingClientRect();
    const wedges = [...document.querySelectorAll('#radial .wedge')].map((w) => {
      const b = w.getBoundingClientRect();
      return { idx: +w.dataset.idx, cx: b.left + b.width / 2, cy: b.top + b.height / 2, w: b.width, h: b.height };
    });
    const cur = document.getElementById('radial-cursor'), cb = cur.getBoundingClientRect(), ccs = cs(cur);
    return {
      open: B.radialOpen, hi: B.radialHi, piece: B.selectedPiece,
      centre: [window.innerWidth / 2, window.innerHeight / 2],
      ring: { l: rr.left, t: rr.top, r: rr.right, b: rr.bottom, w: +rr.width.toFixed(1), h: +rr.height.toFixed(1) },
      hub: { l: hr.left, t: hr.top, r: hr.right, b: hr.bottom, w: +hr.width.toFixed(1), h: +hr.height.toFixed(1) },
      wedges,
      cursorAtOpen: { l: cb.left, t: cb.top, w: ccs.width, h: ccs.height, cx: cb.left + cb.width / 2, cy: cb.top + cb.height / 2 },
      buildbarRect: (() => { const b = document.getElementById('buildbar').getBoundingClientRect(); return { l: +b.left.toFixed(1), r: +b.right.toFixed(1), t: +b.top.toFixed(1), b: +b.bottom.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) }; })(),
      hubIconW: cs(hub.querySelector('.ic svg')).width,
      hubNameFont: cs(hub.querySelector('.nm')).fontSize,
      hubDescFont: cs(hub.querySelector('.ds')).fontSize,
      barHintFont: cs(document.querySelector('#buildbar .hint')).fontSize,
    };
  });
  const target = radialOpen.wedges[9]; // U Stairs, upper-left
  await page.mouse.move(target.cx, target.cy);
  await sleep(260);
  const radialHighlight = await page.evaluate((idx) => {
    const cs = (el) => getComputedStyle(el);
    const w = document.querySelectorAll('#radial .wedge')[idx];
    const svg = w.querySelector('.ic svg'), plate = w.querySelector('.plate');
    const cur = document.getElementById('radial-cursor'), cb = cur.getBoundingClientRect();
    return {
      hi: window.__island.build.radialHi,
      iconW: cs(svg).width, iconColor: cs(svg).color,
      plateDisplay: cs(plate).display, plateRadius: cs(plate).borderRadius,
      cursorCentre: [+(cb.left + cb.width / 2).toFixed(2), +(cb.top + cb.height / 2).toFixed(2)],
      cursorW: cs(cur).width, cursorH: cs(cur).height,
    };
  }, 9);
  if (process.env.SHOT) { await sleep(2200); await page.screenshot({ path: path.join(__dirname, 'task9_ui_radial.png') }); }
  await page.mouse.up({ button: 'right' });
  await sleep(200);
  const radialAfter = await page.evaluate(() => ({ open: window.__island.build.radialOpen, piece: window.__island.build.selectedPiece }));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  console.log(JSON.stringify({ css: r, inv, radialOpen, radialHighlight, radialAfter }, null, 2));

  const checks = [];
  const near = (a, b, tol = 0.02) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;
  const E = r.overlay;
  checks.push(['escape/start overlay keeps original layout metrics (title 35.2px, body16px, keys12.8px, gap14px, max-width520px)', E.display === 'flex' && E.h1Font === '35.2px' && E.pFont === '16px' && E.keysSpanFont === '12.8px' && E.gap === '14px' && E.keysMaxWidth === '520px' && E.kbdFont === '12px' && E.title === 'ISLAND WALK']);
  const I = r.inventory;
  checks.push(['hotbar slots doubled from 52px to 104px with 10px gaps', I.slotW === '104px' && I.slotH === '104px' && I.hotbarGap === '10px' && I.hotbarSlots === 6]);
  checks.push(['slot icons doubled 40px to 80px; slot radius doubled', I.slotIcon === '80px 80px' && I.slotRadius === '6px']);
  checks.push(['stack-count and slot-number fonts doubled to 22px and 20px', I.countFont === '22px' && I.numFont === '20px']);
  checks.push(['inventory upper grid hidden at rest, title doubled, offsets doubled (upper bottom192, hotbar bottom28, title bottom654)', I.upperDisplay === 'none' && I.upperSlots === 24 && I.upperBottom === '192px' && I.hotbarBottom === '28px' && I.titleFont === '30px' && I.titleBottom === '654px']);
  checks.push(['drag ghost doubled (112px, icon88px) and crosshair doubled to 8px', I.ghostW === '112px' && I.ghostH === '112px' && I.ghostIcon === '88px 88px' && I.crosshairW === '8px' && I.crosshairH === '8px']);
  const O = r.other;
  checks.push(['pickup prompt doubled (28px font, bottom176, padding12x28, radius12)', O.pickupFont === '28px' && O.pickupBottom === '176px' && O.pickupPad === '12px 28px' && O.pickupRadius === '12px']);
  checks.push(['toast font doubled to 36px', O.toastFont === '36px']);
  checks.push(['build bar doubled (bottom168, font26, hint22, radius16, padding16x32)', O.barBottom === '168px' && O.barFont === '26px' && radialOpen.barHintFont === '22px' && O.barRadius === '16px' && O.barPad === '16px 32px']);
  const RC = r.radialClosed;
  checks.push(['radial art doubled at rest: ring760, hub400, hub icon144, wedge128, wedge icon72, pointer28 with4px border', RC.ringW === '760px' && RC.ringH === '760px' && RC.hubW === '400px' && RC.hubH === '400px' && RC.hubIconW === '144px' && RC.wedgeW === '128px' && RC.wedgeH === '128px' && RC.wedgeIconW === '72px' && RC.cursorW === '28px' && RC.cursorBorder === '4px' && RC.ringHidden]);
  checks.push(['radial hub fonts doubled to 40px name and 24px description', RC.hubNameFont === '40px' && RC.hubDescFont === '24px']);
  checks.push(['inventory opens with 24 upper slots in a doubled 698x462 outer grid (108px outer slots = 2x old 54px) inside viewport', inv.open && inv.upperDisplay === 'grid' && inv.titleDisplay === 'block' && near(inv.upper.w, 698, 0.5) && near(inv.upper.h, 462, 0.5) && inv.upper.l >= 0 && inv.upper.r <= 1280 && inv.upper.t >= 0 && inv.upper.b <= 720]);
  checks.push(['open inventory, hotbar and title are fully on-screen, apart/non-overlapping (title touches inventory top as before)', inv.hotbar.w === 698 && near(inv.hotbar.h, 108, 0.5) && inv.hotbar.l >= 0 && inv.hotbar.r <= 1280 && inv.hotbar.t >= 0 && inv.hotbar.b <= 720 && inv.title.t >= 0 && inv.title.b <= inv.upper.t + 0.01 && inv.upper.b < inv.hotbar.t && near(inv.hotbar.b, 692, 0.6)]);
  checks.push(['stack count renders at doubled 22px font on the hotbar (x7)', inv.count26Text === 'x7' && inv.count26Font === '22px']);
  checks.push(['right-hold radial opens with doubled live geometry (ring760x760, hub400x400)', radialOpen.open && radialOpen.hi === -1 && near(radialOpen.ring.w, 760, 0.6) && near(radialOpen.ring.h, 760, 0.6) && near(radialOpen.hub.w, 400, 0.6) && near(radialOpen.hub.h, 400, 0.6)]);
  checks.push(['all ten wedge centres orbit at doubled radius 280px around the viewport centre', radialOpen.wedges.length === 10 && radialOpen.wedges.every((w) => near(Math.hypot(w.cx - 640, w.cy - 360), 280, 1.5))]);
  checks.push(['radial pointer opens at exact centre with doubled 28px content / 36px visible size', near(radialOpen.cursorAtOpen.cx, 640, 0.05) && near(radialOpen.cursorAtOpen.cy, 360, 0.05) && radialOpen.cursorAtOpen.w === '28px' && radialOpen.cursorAtOpen.h === '28px']);
  checks.push(['radial hub uses doubled live icons/fonts (icon144, name40, desc24)', radialOpen.hubIconW === '144px' && radialOpen.hubNameFont === '40px' && radialOpen.hubDescFont === '24px']);
  checks.push(['highlighted wedge uses doubled 80px icon and follows the large-ring cursor', radialHighlight.hi === 9 && radialHighlight.iconW === '80px' && radialHighlight.iconColor === 'rgb(255, 255, 255)' && radialHighlight.plateDisplay === 'block' && radialHighlight.plateRadius === '10px' && near(radialHighlight.cursorCentre[0], target.cx, 1) && near(radialHighlight.cursorCentre[1], target.cy, 1)]);
  checks.push(['doubled radial still releases to select the hovered piece', radialAfter.open === false && radialAfter.piece === 'u_stairs']);
  checks.push(['doubled build bar remains within the 1280 viewport', radialOpen.buildbarRect.l >= 0 && radialOpen.buildbarRect.r <= 1280 && radialOpen.buildbarRect.b <= 720 && radialOpen.buildbarRect.t >= 0 && radialOpen.buildbarRect.w > 500]);
  checks.push(['no page errors', errs.length === 0]);
  for (const [name, ok] of checks) console.log((ok ? 'PASS' : 'FAIL') + '  ' + name);
  const pass = checks.every((c) => c[1]);
  console.log(pass ? 'ALL PASS' : 'FAIL');
  await browser.close();
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
