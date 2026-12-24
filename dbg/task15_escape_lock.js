// Task 15 regression probe: one Escape opens options, one Escape closes it and
// returns to camera control. Browsers consume the physical Escape that exits
// pointer lock, so losing the lock during gameplay must itself open options.
// Some browsers also reject requestPointerLock() from an Escape keydown; the
// soft-lock fallback keeps the cursor hidden and mouse-look immediate, then
// upgrades to real pointer lock on the next allowed gesture.
// Run: node dbg/task15_escape_lock.js   (expects http://localhost:8021)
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
  await page.goto(URL + '?room=escape_lock_' + Date.now(), { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.renderer && window.__island.inventory', { timeout: 60000 });
  await sleep(1300);
  // Base-game handoff: restore the historical 20-stack starter kit (axe in
  // hand) as an explicit fixture.
  await grantLegacyKit(page);

  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail) : ''));
  };
  const state = () => page.evaluate(() => {
    const isl = window.__island, cs = (id) => getComputedStyle(document.getElementById(id));
    return {
      started: isl.started, optionsOpen: isl.optionsOpen, locked: document.pointerLockElement === isl.renderer.domElement,
      softLocked: document.body.classList.contains('soft-locked'), cursor: getComputedStyle(document.body).cursor,
      crosshair: cs('crosshair').display, optionsDisplay: cs('options').display, overlayDisplay: cs('overlay').display,
      active: document.activeElement ? document.activeElement.id : '', fov: isl.camera.fov, yaw: isl.yaw,
      pitch: isl.camera.rotation.x, vm: isl.vm, swingT: isl.swingState.t, buildMode: isl.build.mode,
      invOpen: isl.inventory.open, furnaceOpen: isl.deploy.open, radialOpen: isl.build.radialOpen,
    };
  });

  let s = await state();
  check('fresh boot is on the one-time start title and not yet locked', !s.started && !s.locked && s.overlayDisplay === 'flex', s);
  await page.mouse.click(640, 360); // real click: start the game and acquire pointer lock
  await sleep(650);
  s = await state();
  check('real click starts play with real pointer lock', s.started && s.locked && !s.optionsOpen && s.overlayDisplay === 'none', s);

  // ---- Simulate the first physical Escape exactly as the browser handles it:
  // the browser exits pointer lock itself and sends NO keydown to the page. ----
  await page.evaluate(() => document.exitPointerLock());
  await sleep(500);
  s = await state();
  check('browser-consumed first Escape (lock loss, no keydown) opens options immediately', s.optionsOpen && !s.locked && s.optionsDisplay === 'flex' && s.overlayDisplay === 'none' && s.active === 'fov-slider' && !s.softLocked, s);
  check('options shows the normal visible cursor, hides the crosshair, and is not in soft-lock', s.cursor !== 'none' && s.crosshair === 'none' && !s.softLocked, { cursor: s.cursor, crosshair: s.crosshair });
  check('lock loss opens options only: no inventory/furnace/build dialog is left open', !s.invOpen && !s.furnaceOpen && !s.radialOpen && s.buildMode === null, s);

  // One press closes options and returns to real locked camera control.
  await page.keyboard.press('Escape');
  await sleep(800);
  s = await state();
  check('second Escape closes options and reacquires real pointer lock', !s.optionsOpen && s.locked && s.optionsDisplay === 'none' && s.started && s.crosshair === 'block', s);

  // It repeats: first Escape opens, next closes cleanly again.
  await page.keyboard.press('Escape'); await sleep(500);
  const reopened = await state();
  await page.keyboard.press('Escape'); await sleep(750);
  const reclosed = await state();
  check('Escape toggling repeats cleanly and every close returns the camera lock', reopened.optionsOpen && !reopened.locked && !reclosed.optionsOpen && reclosed.locked && !reclosed.softLocked, { reopened, reclosed });

  // Swing state must remain idle: Escape/options interactions are not gameplay clicks.
  check('opening/closing options never triggers a swing or build action', reclosed.swingT < 0 && reclosed.buildMode === null && reclosed.vm === 'axe', { swingT: reclosed.swingT, vm: reclosed.vm, buildMode: reclosed.buildMode });

  // ---- Soft-lock fallback when the browser refuses requestPointerLock from
  // the Escape keydown (observed in headed Edge on some focus sequences).
  await page.keyboard.press('Escape');
  await sleep(550);
  const openedForFallback = await state();
  await page.evaluate(() => {
    const canvas = window.__island.renderer.domElement;
    window.__origRequestPointerLock = canvas.requestPointerLock;
    canvas.requestPointerLock = function () { return Promise.reject(new DOMException('simulated rejected lock', 'NotAllowedError')); };
  });
  await page.keyboard.press('Escape');
  await sleep(650);
  const soft = await state();
  check('rejected pointer-lock request still closes options immediately into hidden-cursor camera-control grace', openedForFallback.optionsOpen && !soft.optionsOpen && !soft.locked && soft.softLocked && soft.optionsDisplay === 'none' && soft.cursor === 'none' && soft.crosshair === 'block', { soft });
  check('soft-lock hides the cursor without touching gameplay state or opening any GUI', soft.started && !soft.optionsOpen && !soft.invOpen && !soft.furnaceOpen && !soft.radialOpen && soft.overlayDisplay === 'none', soft);

  // Mouse look works at once in soft lock, with no click and no real pointer lock.
  await page.evaluate(() => { window.__island.setYaw(0); window.__island.setPitch(0); });
  await sleep(120);
  const beforeLook = await state();
  await page.mouse.move(640, 360);
  await page.mouse.move(770, 415, { steps: 6 });
  await sleep(260);
  const afterLook = await state();
  check('moving the mouse in soft-lock immediately turns the camera (yaw and pitch)', !afterLook.optionsOpen && !afterLook.locked && afterLook.softLocked && Math.abs(afterLook.yaw - beforeLook.yaw) > 0.15 && Math.abs(afterLook.pitch - beforeLook.pitch) > 0.06, { dyaw: +(afterLook.yaw - beforeLook.yaw).toFixed(3), dpitch: +(afterLook.pitch - beforeLook.pitch).toFixed(3), beforeLook, afterLook });

  // Restore the native API, then give the normal next gameplay key (W). The
  // trusted keydown is allowed to request pointer lock and upgrades silently.
  await page.evaluate(() => { window.__island.renderer.domElement.requestPointerLock = window.__origRequestPointerLock; });
  await page.keyboard.down('KeyW');
  await sleep(180);
  await page.keyboard.up('KeyW');
  await sleep(750);
  const upgraded = await state();
  check('next gameplay key silently upgrades soft-lock to real pointer lock without showing a menu', upgraded.locked && !upgraded.softLocked && !upgraded.optionsOpen && upgraded.optionsDisplay === 'none' && upgraded.cursor !== 'none', upgraded);

  // Esc still opens options from normal play after the upgrade.
  await page.keyboard.press('Escape'); await sleep(550);
  const afterUpgradeEsc = await state();
  check('Escape again opens options normally after soft-lock recovered', afterUpgradeEsc.optionsOpen && !afterUpgradeEsc.locked && afterUpgradeEsc.optionsDisplay === 'flex' && !afterUpgradeEsc.softLocked, afterUpgradeEsc);

  // Opening another GUI while soft-locked must clear the hidden cursor. Open
  // options, reject the lock, close with Escape, then open inventory with Tab.
  await page.evaluate(() => {
    const canvas = window.__island.renderer.domElement;
    window.__origRPL2 = canvas.requestPointerLock;
    canvas.requestPointerLock = function () { return Promise.reject(new DOMException('simulated rejected lock', 'NotAllowedError')); };
  });
  await page.keyboard.press('Escape'); await sleep(550);
  let hidden = await state();
  check('soft-lock fallback can be entered again from normal options close', hidden.softLocked && !hidden.locked && !hidden.optionsOpen, hidden);
  await page.keyboard.press('Tab'); await sleep(450);
  let inv = await state();
  check('opening inventory from soft-lock restores the visible cursor and clears hidden-cursor grace', inv.invOpen && !inv.softLocked && inv.cursor !== 'none' && !inv.optionsOpen, inv);
  await page.evaluate(() => { window.__island.renderer.domElement.requestPointerLock = window.__origRPL2; });
  await page.keyboard.press('Tab'); await sleep(750);
  s = await state();
  check('closing inventory returns to real locked gameplay', !s.invOpen && !s.optionsOpen && s.locked && !s.softLocked, s);

  check('no page errors', errs.length === 0, errs.slice(0, 5));
  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
