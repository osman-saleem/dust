// Task 23 regression probe: holding RMB must release/restore a visible native
// cursor on every building-radial opening, not only the first. After a radial
// closes, build mode stays in hidden-cursor soft-lock camera control instead
// of requesting native pointer lock again (re-locking there makes Edge hide the
// OS cursor on the next unlock). Each opening uses the real cursor CSS, starts
// its logical pointer at the hub centre with no wedge highlighted, and accepts
// real mouse movement/release selection. Also checks mouselook after closing
// and that leaving build mode lets the next gameplay input upgrade to native
// pointer lock normally.
// Run: node dbg/task23_radial_cursor_repeat.js   (expects http://localhost:8021)
const puppeteer = require('puppeteer-core');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1800) : ''));
  };
  await page.goto(`${BASE}/index.html?room=radialrepeat_${Date.now()}&name=Tester`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 60000 });
  await page.waitForFunction(() => document.getElementById('overlay') !== null, { timeout: 10000 });
  await sleep(350);

  const state = () => page.evaluate(() => {
    const isl = window.__island, B = isl.build;
    const cs = (el) => getComputedStyle(el);
    const wedges = [...document.querySelectorAll('#radial .wedge')];
    return {
      locked: document.pointerLockElement === isl.renderer.domElement, soft: document.body.classList.contains('soft-locked'),
      bodyClass: document.body.className, started: isl.started, mode: B.mode, piece: B.selectedPiece,
      open: B.radialOpen, hi: B.radialHi, hiDom: wedges.filter((w) => w.classList.contains('hi')).map((w) => +w.dataset.idx),
      pointer: B.pointer, centre: [innerWidth / 2, innerHeight / 2], yaw: isl.yaw, pitch: isl.pitch,
      bodyCursor: cs(document.body).cursor, wedgeCursor: cs(wedges[0]).cursor,
      radialDisplay: cs(document.getElementById('radial')).display, fxDisplay: cs(document.getElementById('radialfx')).display,
      crosshair: cs(document.getElementById('crosshair')).display,
      hubName: document.querySelector('#radialfx .hub .nm').textContent,
      prompt: document.getElementById('overlay').style.display,
      keysDown: Object.keys(isl.keys).filter((k) => isl.keys[k]),
    };
  });
  const wedgeCenter = (idx) => page.evaluate((i) => {
    const b = document.querySelectorAll('#radial .wedge')[i].getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  }, idx);
  const P = ['foundation_sq', 'foundation_tri', 'wall', 'wall_window', 'wall_doorway', 'floor_sq', 'floor_tri', 'stairs', 'l_stairs', 'u_stairs'];

  // ---------- enter real gameplay and build mode ----------
  await page.mouse.click(640, 360);
  await sleep(750);
  let s = await state();
  check('real start click acquires native pointer lock and clears the start overlay', s.started && s.locked && !s.soft && s.prompt === 'none', { started: s.started, locked: s.locked, soft: s.soft, prompt: s.prompt });
  await page.keyboard.press('Digit2');
  await sleep(500);
  s = await state();
  const initialPiece = s.piece;
  check('real hotbar Digit2 equips the plan and enters build mode with native pointer lock active', s.mode === 'build' && s.locked && !s.soft && s.piece === 'foundation_sq', { mode: s.mode, piece: s.piece, locked: s.locked });

  // Five openings: first, second, third, fourth, fifth. Cycle 2 releases in
  // the hub and must keep the previous choice; the others pick a real wedge.
  const picks = [2, null, 5, 0, 8];
  let expectedPiece = initialPiece;
  const cycleLog = [];
  let allOpenOk = true, allPickOk = true, allCloseOk = true;
  for (let cycle = 0; cycle < picks.length; cycle++) {
    let yawBefore = (await state()).yaw;
    if (cycle > 0) {
      // Under soft-lock the real unlocked pointer moves the camera. Move it
      // away from the previous wedge so each opening also exercises recentring.
      await page.mouse.move(640 + (cycle % 2 ? -130 : 120), 360 + cycle * 9, { steps: 3 });
      await sleep(260);
      const afterLook = await state();
      if (!afterLook.soft || afterLook.locked || Math.abs(afterLook.yaw - yawBefore) < 0.08) allCloseOk = false;
      cycleLog.push({ cycle: cycle + 1, phase: 'look', dyaw: +(afterLook.yaw - yawBefore).toFixed(4), soft: afterLook.soft, locked: afterLook.locked });
    }
    await page.mouse.down({ button: 'right' });
    await sleep(380);
    const o = await state();
    const openOk = o.open && !o.locked && !o.soft && o.bodyClass === 'radial-open' && o.bodyCursor === 'default' && o.wedgeCursor === 'default' &&
      o.radialDisplay === 'flex' && o.fxDisplay !== 'none' && o.hi === -1 && o.hiDom.length === 0 &&
      Math.abs(o.pointer.x - o.centre[0]) < 1e-6 && Math.abs(o.pointer.y - o.centre[1]) < 1e-6;
    if (!openOk) allOpenOk = false;
    if (picks[cycle] === null) {
      await sleep(120);
      const still = await state();
      if (still.pointer.x !== o.centre[0] || still.pointer.y !== o.centre[1] || still.hi !== -1) allOpenOk = false;
      await page.mouse.up({ button: 'right' });
      await sleep(420);
      const c = await state();
      if (c.piece !== expectedPiece) allPickOk = false;
      cycleLog.push({ cycle: cycle + 1, phase: 'open', open: o.open, locked: o.locked, soft: o.soft, pointer: o.pointer, hi: o.hi, cursor: o.bodyCursor, afterRelease: { locked: c.locked, soft: c.soft, piece: c.piece } });
      continue;
    }
    const idx = picks[cycle];
    const w = await wedgeCenter(idx);
    await page.mouse.move(w.x, w.y, { steps: 3 });
    await sleep(180);
    const held = await state();
    const pickOk = held.open && held.hi === idx && held.hiDom.length === 1 && held.hiDom[0] === idx && held.hubName !== '' && Math.abs(held.pointer.x - w.x) <= 0.75 && Math.abs(held.pointer.y - w.y) <= 0.75 && held.bodyCursor === 'default';
    if (!pickOk) allPickOk = false;
    await page.mouse.up({ button: 'right' });
    await sleep(450);
    const c = await state();
    expectedPiece = P[idx];
    const closeOk = !c.open && c.piece === expectedPiece && c.hiDom.length === 0 && c.radialDisplay === 'none' && c.fxDisplay === 'none' &&
      c.locked === false && c.soft === true && c.bodyClass === 'soft-locked' && c.bodyCursor === 'none' && c.wedgeCursor === 'none' && c.crosshair === 'block' && c.mode === 'build' && c.keysDown.length === 0;
    if (!closeOk) allCloseOk = false;
    cycleLog.push({ cycle: cycle + 1, phase: 'picked', wedge: idx, piece: c.piece, openState: { open: o.open, locked: o.locked, soft: o.soft, pointer: o.pointer, hi: o.hi, hiDom: o.hiDom, cursor: o.bodyCursor, wedgeCursor: o.wedgeCursor, radialDisplay: o.radialDisplay }, held: { hi: held.hi, hiDom: held.hiDom, pointer: held.pointer, hubName: held.hubName }, closeState: { locked: c.locked, soft: c.soft, bodyClass: c.bodyClass, cursor: c.bodyCursor, wedgeCursor: c.wedgeCursor, crosshair: c.crosshair, mode: c.mode } });
  }
  check('every RMB opening shows the native cursor CSS over the ring with pointer lock truly released and logical cursor exactly at the hub centre (5/5 openings)', allOpenOk, cycleLog.map((c) => c.cycle + ':' + (c.piece || '')));
  check('every real wedge movement highlights only the wedge under the pointer and releases select it; releasing in the hub keeps the previous piece', allPickOk && expectedPiece === 'l_stairs', { expectedPiece, picks, log: cycleLog.filter((c) => c.phase === 'picked').map((c) => ({ cycle: c.cycle, wedge: c.wedge, piece: c.piece, hi: c.held.hi })) });
  check('after every release build mode returns to hidden-cursor soft-lock camera control, never another native lock that breaks later cursor visibility', allCloseOk, cycleLog);
  check('logical pointer recentres on every opening instead of immediately highlighting the previous wedge after a parked cursor or camera-look movement', cycleLog.filter((c) => c.phase === 'picked').every((c) => c.openState.hi === -1 && c.openState.hiDom.length === 0 && Math.abs(c.openState.pointer.x - 640) < 1e-6 && Math.abs(c.openState.pointer.y - 360) < 1e-6), cycleLog.filter((c) => c.phase === 'picked').map((c) => ({ cycle: c.cycle, pointer: c.openState.pointer, hi: c.openState.hi })));

  // ---------- exit build: soft-lock is not a trap ----------
  let beforeExit = await state();
  await page.keyboard.press('Digit1');
  await sleep(350);
  let exited = await state();
  check('leaving build mode with Digit1 holsters the plan, remains in hidden-cursor camera control and latches no keys', exited.mode === null && !exited.locked && exited.soft && exited.bodyCursor === 'none' && exited.piece === expectedPiece && exited.keysDown.length === 0, { before: { mode: beforeExit.mode, locked: beforeExit.locked, soft: beforeExit.soft }, after: { mode: exited.mode, locked: exited.locked, soft: exited.soft, cursor: exited.bodyCursor, piece: exited.piece } });
  await page.keyboard.press('KeyW');
  await sleep(750);
  let relocked = await state();
  check('the next normal gameplay input after leaving build mode upgrades the soft lock back to native pointer lock', relocked.mode === null && relocked.locked && !relocked.soft && relocked.bodyCursor === 'auto' && relocked.keysDown.length === 0, { locked: relocked.locked, soft: relocked.soft, cursor: relocked.bodyCursor, keysDown: relocked.keysDown });
  check('no console or page errors occurred', errs.length === 0, { errors: errs.slice(0, 5) });

  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
