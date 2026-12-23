// Task 6 probe: after the UI rescale the radial ring matches the doubled
// icons/wedges, inventory and hotbar are doubled too, and opening the radial
// with real RMB releases pointer lock showing the native OS cursor at the hub
// centre instead of a drawn dot. Native pointer movement selects wedges.
// Run: SHOT=1 node dbg/task6_ui_radial.js   (expects http://localhost:8021 serving)
const path = require('path');
const puppeteer = require('./virtual_input');
const { grantLegacyKit } = require('./probe_kit');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = (process.env.BASE_URL || 'http://localhost:8021') + '/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 60000 });
  await sleep(300);
  // Base-game handoff: restore the historical 20-stack starter kit (axe on
  // hotbar 1, bow on hotbar 3, plan on hotbar 2) as an explicit fixture.
  await grantLegacyKit(page);

  // Start the game with a real click so the browser actually enters pointer lock.
  await page.mouse.click(640, 360);
  await sleep(350);
  const lock0 = await page.evaluate(() => document.pointerLockElement === window.__island.renderer.domElement);

  const r = { pointerLockStarted: lock0 };
  r.restCss = await page.evaluate(() => {
    const cs = (el) => getComputedStyle(el);
    const px = (v) => parseFloat(v);
    const ring = document.querySelector('#radialfx .ring'), hub = document.querySelector('#radialfx .hub');
    const wedge = document.querySelector('#radial .wedge'), wsvg = wedge.querySelector('.ic svg');
    const hslot = document.querySelector('#hotbar .slot');
    return {
      ring: { w: px(cs(ring).width), h: px(cs(ring).height), radius: px(cs(ring).width) / 2, display: cs(document.getElementById('radialfx')).display },
      hub: { w: px(cs(hub).width), h: px(cs(hub).height), svg: px(cs(hub.querySelector('.ic svg')).width), name: px(cs(hub.querySelector('.nm')).fontSize), desc: px(cs(hub.querySelector('.ds')).fontSize) },
      wedge: { w: px(cs(wedge).width), h: px(cs(wedge).height), svg: px(cs(wsvg).width), transform: wedge.style.transform },
      hotbarSlot: { w: px(cs(hslot).width), h: px(cs(hslot).height), bg: cs(hslot).backgroundSize, radius: cs(hslot).borderRadius },
      hotbar: { gap: px(cs(document.getElementById('hotbar')).gap), bottom: px(cs(document.getElementById('hotbar')).bottom), display: cs(document.getElementById('hotbar')).display },
      upper: { display: cs(document.getElementById('inv-upper')).display, bottom: px(cs(document.getElementById('inv-upper')).bottom) },
      title: { display: cs(document.getElementById('inv-title')).display, font: px(cs(document.getElementById('inv-title')).fontSize), bottom: px(cs(document.getElementById('inv-title')).bottom) },
      countFont: px(cs(hslot.querySelector('.count')).fontSize), numElements: hslot.querySelectorAll('.num').length,
    };
  });

  // ---- Open the real inventory with Tab and measure doubled live UI --------
  await page.keyboard.press('Tab');
  await sleep(260);
  r.inventory = await page.evaluate(() => {
    const isl = window.__island, cs = (el) => getComputedStyle(el);
    const round = (v) => +(+v).toFixed(1);
    const box = (el) => { const b = el.getBoundingClientRect(); return { l: round(b.left), r: round(b.right), t: round(b.top), b: round(b.bottom), w: round(b.width), h: round(b.height) }; };
    const upper = document.getElementById('inv-upper'), hotbar = document.getElementById('hotbar'), title = document.getElementById('inv-title');
    // Put a stack in an ordinary slot and the selected hotbar slot so counts render.
    const inv = isl.inventory.slots, saved0 = inv[0], saved26 = inv[26];
    inv[0] = { id: 'wood', count: 7 }; inv[26] = { id: 'wood', count: 12 };
    isl.inventory.selectHotbar(0); // axe stays selected as the viewmodel
    const shown = isl.inventory.slots[26];
    const slots = [...document.querySelectorAll('.slot')];
    const samples = [slots[0], slots[5], slots[6], slots[27], slots[28], slots[29]].map((el) => {
      const s = cs(el);
      return { w: s.width, h: s.height, rectW: round(el.getBoundingClientRect().width), bg: s.backgroundSize, count: el.querySelector('.count') ? cs(el.querySelector('.count')).fontSize : null, num: el.querySelector('.num') ? cs(el.querySelector('.num')).fontSize : null };
    });
    const out = {
      open: isl.inventory.open, pointerLocked: !!document.pointerLockElement,
      upperDisplay: cs(upper).display, titleDisplay: cs(title).display,
      upper: box(upper), hotbar: box(hotbar), title: box(title),
      upperSlots: upper.querySelectorAll('.slot').length, hotbarSlots: hotbar.querySelectorAll('.slot').length,
      gap: cs(hotbar).gap, rows: cs(upper).gridTemplateRows, cols: cs(upper).gridTemplateColumns,
      samples, countText: shown && shown.count ? document.querySelector('#hotbar .slot[data-slot="26"] .count').textContent : '',
      viewport: [window.innerWidth, window.innerHeight],
    };
    inv[0] = saved0; inv[26] = saved26;
    isl.inventory.selectHotbar(0); // restore rendered slots as well
    return out;
  });
  if (process.env.SHOT) {
    await sleep(80);
    await page.screenshot({ path: path.join(__dirname, 'task6_inventory_2x.png') });
    await page.evaluate(() => { window.__island.inventory.toggle(false); });
    await sleep(220);
    if (!(await page.evaluate(() => !!document.pointerLockElement))) { await page.mouse.click(640, 360); await sleep(300); }
  } else {
    await page.evaluate(() => window.__island.inventory.toggle(false));
    await sleep(260);
    if (!(await page.evaluate(() => !!document.pointerLockElement))) { await page.mouse.click(640, 360); await sleep(300); }
  }
  r.relockAfterInventory = await page.evaluate(() => !!document.pointerLockElement);

  // ---- Enter build mode and open radial with a real held RMB --------------
  await page.keyboard.press('Digit2');
  await sleep(240);
  r.buildMode = await page.evaluate(() => ({ mode: window.__island.build.mode, piece: window.__island.build.selectedPiece, locked: !!document.pointerLockElement }));
  // Park the real pointer away from centre before opening, to exercise recentre.
  await page.mouse.move(1110, 655);
  await sleep(90);
  await page.mouse.down({ button: 'right' });
  await sleep(380);
  r.open = await page.evaluate(() => {
    const B = window.__island.build;
    const cs = (el) => getComputedStyle(el);
    const curAtCentre = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    const wedge = document.querySelector('#radial .wedge');
    return {
      open: B.radialOpen, pointerLocked: !!document.pointerLockElement, pointer: B.pointer,
      centre: [window.innerWidth / 2, window.innerHeight / 2], hi: B.radialHi, wedgeHiDom: [...document.querySelectorAll('#radial .wedge')].findIndex((w) => w.classList.contains('hi')),
      bodyClass: document.body.classList.contains('radial-open'), radialDisplay: cs(document.getElementById('radial')).display, fxDisplay: cs(document.getElementById('radialfx')).display,
      bodyCursor: cs(document.body).cursor, wedgeCursor: cs(wedge).cursor, centreElement: curAtCentre ? (curAtCentre.id || curAtCentre.tagName) + ' cursor=' + cs(curAtCentre).cursor : null,
      fakeCursorStillInDom: !!document.getElementById('radial-cursor'),
      hubName: document.querySelector('#radialfx .hub .nm').textContent,
    };
  });

  // Live geometry while open: every wedge orbit centre and ring coverage.
  r.live = await page.evaluate(() => {
    const cs = (el) => getComputedStyle(el);
    const ring = document.querySelector('#radialfx .ring'), hub = document.querySelector('#radialfx .hub');
    const rr = ring.getBoundingClientRect(), hr = hub.getBoundingClientRect();
    const wedges = [...document.querySelectorAll('#radial .wedge')].map((w) => {
      const b = w.getBoundingClientRect();
      return { idx: +w.dataset.idx, cx: b.left + b.width / 2, cy: b.top + b.height / 2, w: parseFloat(cs(w).width), h: parseFloat(cs(w).height), svg: parseFloat(cs(w.querySelector('.ic svg')).width), bboxW: b.width, bboxH: b.height };
    });
    return {
      ring: { l: rr.left, t: rr.top, r: rr.right, b: rr.bottom, w: rr.width, h: rr.height },
      hub: { w: hr.width, h: hr.height, cx: hr.left + hr.width / 2, cy: hr.top + hr.height / 2, svg: parseFloat(cs(hub.querySelector('.ic svg')).width) },
      wedges,
    };
  });

  // Real released pointer movement: inside the hub still no wedge, then onto
  // wedge 5 (Square Floor); the real native pointer is what picks it.
  const wedgeCenter = async (idx) => page.evaluate((i) => {
    const b = document.querySelectorAll('#radial .wedge')[i].getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  }, idx);
  await page.mouse.move(640 + 45, 360 + 10);
  await sleep(140);
  r.inHub = await page.evaluate(() => ({
    hi: window.__island.build.radialHi, pointer: window.__island.build.pointer,
    cursor: getComputedStyle(document.elementFromPoint(45 + innerWidth / 2, 10 + innerHeight / 2)).cursor,
  }));
  const w5 = await wedgeCenter(5);
  await page.mouse.move(w5.x, w5.y);
  await sleep(180);
  r.onWedge = await page.evaluate(({ x, y }) => {
    const B = window.__island.build;
    const hit = document.elementFromPoint(x, y);
    return { hi: B.radialHi, hiDom: [...document.querySelectorAll('#radial .wedge')].findIndex((w) => w.classList.contains('hi')), hubName: document.querySelector('#radialfx .hub .nm').textContent, pointer: B.pointer, hitCursor: hit ? getComputedStyle(hit).cursor : null, hitClass: hit ? hit.className : null, pointerLocked: !!document.pointerLockElement };
  }, w5);
  if (process.env.SHOT) {
    await sleep(1700); // let build-mode toast fade
    await page.screenshot({ path: path.join(__dirname, 'task6_radial_2x.png') });
  }
  await page.mouse.up({ button: 'right' });
  await sleep(300);
  r.afterSelect = await page.evaluate(() => {
    const isl = window.__island, B = isl.build, cs = (el) => getComputedStyle(el);
    return { open: B.radialOpen, piece: B.selectedPiece, radialDisplay: cs(document.getElementById('radial')).display, fxDisplay: cs(document.getElementById('radialfx')).display, bodyClass: document.body.classList.contains('radial-open'), pointerLockedAfterRequest: !!document.pointerLockElement, wedgeCursorAfterClose: cs(document.querySelector('#radial .wedge')).cursor, bodyCursorAfterClose: cs(document.body).cursor };
  });

  // ---- Reopen: logical pointer again starts exactly at the hub centre ------
  await page.evaluate(() => { window.__island.build.setPiece('u_stairs'); });
  await page.mouse.down({ button: 'right' });
  await sleep(300);
  r.reopen = await page.evaluate(() => {
    const B = window.__island.build;
    const cur = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    return { open: B.radialOpen, pointerLocked: !!document.pointerLockElement, pointer: B.pointer, centre: [innerWidth / 2, innerHeight / 2], hi: B.radialHi, bodyCursor: getComputedStyle(document.body).cursor, cur: cur ? (cur.id || cur.tagName) + ':' + getComputedStyle(cur).cursor : null };
  });
  await page.mouse.up({ button: 'right' });
  await sleep(250);
  r.reopenRelease = await page.evaluate(() => ({ open: window.__island.build.radialOpen, piece: window.__island.build.selectedPiece }));

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  const C = r.restCss, I = r.inventory, O = r.open, Lv = r.live;
  const near = (v, t, tol) => Math.abs(v - t) <= tol;
  const orbit = Lv.wedges.map((w) => Math.hypot(w.cx - 640, w.cy - 360));
  const halfDiag = Math.hypot(C.wedge.w / 2, C.wedge.h / 2);
  const maxReach = Math.max(...orbit) + halfDiag;
  const ringRadius = C.ring.w / 2;
  const checks = [
    ['real start click acquires pointer lock', r.pointerLockStarted === true],
    ['radial white ring is doubled to 760px, matching the already-doubled 128px wedges', near(C.ring.w, 760, 0.6) && near(C.ring.h, 760, 0.6) && near(C.hub.w, 400, 0.6) && near(C.wedge.w, 128, 0.6) && near(C.wedge.h, 128, 0.6) && near(C.wedge.svg, 72, 0.6) && near(C.hub.svg, 144, 0.6)],
    ['all ten wedges orbit at doubled 280px around screen centre and fit inside the ring', orbit.length === 10 && orbit.every((v) => near(v, 280, 0.8)) && Lv.wedges.every((w) => near(w.w, 128, 0.6) && near(w.svg, 72, 0.6)) && maxReach < ringRadius && ringRadius - maxReach > 5],
    ['live ring is centred on the 1280x720 viewport at 760x760', near(Lv.ring.w, 760, 0.6) && near(Lv.ring.h, 760, 0.6) && near((Lv.ring.l + Lv.ring.r) / 2, 640, 0.6) && near((Lv.ring.t + Lv.ring.b) / 2, 360, 0.6)],
    ['inventory opens with Tab and releases pointer lock', I.open === true && I.pointerLocked === false && I.upperDisplay === 'grid' && I.titleDisplay === 'block'],
    ['inventory has all 24 upper slots plus 6 hotbar slots at doubled 104px size', I.upperSlots === 24 && I.hotbarSlots === 6 && I.samples.every((s) => near(parseFloat(s.w), 104, 0.2) && near(parseFloat(s.h), 104, 0.2) && near(s.rectW, 108, 0.4) && s.bg === '80px 80px')],
    ['inventory/hotbar gaps, title and count fonts are doubled; obsolete printed slot numbers are removed', near(parseFloat(I.gap), 10, 0.1) && near(C.countFont, 22, 0.1) && C.numElements === 0 && near(C.title.font, 30, 0.1) && I.samples.filter((s) => s.count).every((s) => near(parseFloat(s.count), 22, 0.1)) && I.samples.every((s) => s.num === null)],
    ['the doubled inventory and hotbar fit on-screen with no overlap at 1280x720', near(I.upper.w, 698, 1) && near(I.upper.h, 462, 1) && near(I.hotbar.w, 698, 1) && near(I.hotbar.h, 108, 1) && I.upper.l >= 0 && I.upper.r <= 1280 && I.upper.t >= 0 && I.upper.b <= I.hotbar.t && I.hotbar.t >= 0 && I.hotbar.b <= 720 && I.title.t >= 0 && I.title.b <= I.upper.t + 0.6],
    ['inventory closes and game re-locks for play', r.relockAfterInventory === true && r.buildMode.mode === 'build' && r.buildMode.locked === true],
    ['holding RMB opens radial and really releases pointer lock', O.open === true && O.pointerLocked === false && O.bodyClass && O.radialDisplay === 'flex' && O.fxDisplay !== 'none'],
    ['native mouse cursor is visible over the open radial (no hidden cursor, no fake dot)', O.bodyCursor !== 'none' && O.wedgeCursor !== 'none' && O.centreElement && !/cursor=none/.test(O.centreElement) && O.fakeCursorStillInDom === false && !/none/.test(r.inHub.cursor || '') && !/none/.test(r.onWedge.hitCursor || '') && r.afterSelect.bodyCursorAfterClose !== 'none'],
    ['opening starts at exact radial centre with hub only and no wedge highlighted', near(O.pointer.x, 640, 1e-6) && near(O.pointer.y, 360, 1e-6) && near(O.pointer.x, O.centre[0], 1e-6) && near(O.pointer.y, O.centre[1], 1e-6) && O.hi === -1 && O.wedgeHiDom === -1],
    ['moving the real released pointer within the hub still picks nothing', near(r.inHub.pointer.x, 685, 0.6) && near(r.inHub.pointer.y, 370, 0.6) && r.inHub.hi === -1],
    ['moving the real released pointer onto Square Floor highlights wedge 5 under it', r.onWedge.pointerLocked === false && r.onWedge.hi === 5 && r.onWedge.hiDom === 5 && r.onWedge.hubName === 'Square Floor' && near(r.onWedge.pointer.x, w5.x, 0.8) && near(r.onWedge.pointer.y, w5.y, 0.8) && r.onWedge.hitCursor !== 'none' && r.onWedge.hitCursor !== 'hidden'],
    ['releasing RMB with the native pointer on that wedge selects Square Floor and closes the ring', r.afterSelect.open === false && r.afterSelect.piece === 'floor_sq' && r.afterSelect.radialDisplay === 'none' && r.afterSelect.fxDisplay === 'none' && !r.afterSelect.bodyClass && r.afterSelect.pointerLockedAfterRequest === true],
    ['reopening again starts at the exact centre with native cursor visible', r.reopen.open === true && r.reopen.pointerLocked === false && near(r.reopen.pointer.x, 640, 1e-6) && near(r.reopen.pointer.y, 360, 1e-6) && r.reopen.hi === -1 && r.reopen.bodyCursor !== 'none' && r.reopen.cur && !/none/.test(r.reopen.cur)],
    ['releasing at the centre keeps the current piece', r.reopenRelease.open === false && r.reopenRelease.piece === 'u_stairs'],
    ['no page errors', errs.length === 0],
  ];
  let failures = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failures++; }
  console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + ' (' + (checks.length - failures) + '/' + checks.length + ')');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
