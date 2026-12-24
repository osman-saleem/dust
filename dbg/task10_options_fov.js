// Task 10 probe: Escape opens a real options menu with a 70..90 FOV slider
// that updates the live camera projection immediately; Escape closes it and
// returns to play while keeping the chosen FOV.
// Run: SHOT=1 node dbg/task10_options_fov.js   (expects http://localhost:8021 serving)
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
  await sleep(350);
  // Base-game handoff: restore the historical 20-stack starter kit (build plan
  // on hotbar 2) as an explicit fixture, so Digit2 still enters build mode.
  await grantLegacyKit(page);
  const r = {};
  const ui = () => page.evaluate(() => {
    const isl = window.__island, cam = isl.camera, el = document.getElementById('options'), s = document.getElementById('fov-slider');
    const cs = getComputedStyle(el), ss = getComputedStyle(s);
    const b = el.querySelector('.options-panel').getBoundingClientRect();
    return {
      optionsOpen: isl.optionsOpen, fov: cam.fov, projectionY: cam.projectionMatrix.elements[5], expectedY: 1 / Math.tan((cam.fov * Math.PI / 180) / 2),
      display: cs.display, overlayDisplay: getComputedStyle(document.getElementById('overlay')).display,
      pointerLocked: !!document.pointerLockElement, active: document.activeElement && document.activeElement.id,
      dialogCursor: cs.cursor, sliderCursor: ss.cursor, panelVisible: b.width > 0 && b.height > 0 && b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight,
      title: document.getElementById('options-title').textContent, hint: el.querySelector('.options-hint').textContent,
      slider: { type: s.type, min: s.min, max: s.max, step: s.step, value: s.value, output: document.getElementById('fov-value').textContent, minAttr: s.getAttribute('min'), maxAttr: s.getAttribute('max') },
      crosshair: getComputedStyle(document.getElementById('crosshair')).display, selected: isl.inventory.selected, buildMode: isl.build.mode, invOpen: isl.inventory.open, keys: Object.keys(isl.keys).filter((k) => isl.keys[k]),
      panel: { x: +b.left.toFixed(1), y: +b.top.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) },
    };
  });
  const setSlider = (value) => page.evaluate((v) => {
    const s = document.getElementById('fov-slider');
    s.value = String(v);
    s.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);

  r.initial = await page.evaluate(() => ({ fov: window.__island.camera.fov, optionsOpen: window.__island.optionsOpen, sliderMin: document.getElementById('fov-slider').min, sliderMax: document.getElementById('fov-slider').max, display: getComputedStyle(document.getElementById('options')).display }));
  // Real click gives real pointer lock; Escape is the real keyboard key.
  await page.mouse.click(640, 360);
  await sleep(350);
  r.lockedBefore = await page.evaluate(() => !!document.pointerLockElement);
  await page.keyboard.press('Escape');
  await sleep(350);
  r.open = await ui();

  // Gameplay hotkeys must be inert while the dialog owns input.
  await page.keyboard.press('Digit2');
  await page.keyboard.press('Tab');
  await page.keyboard.down('KeyW'); await sleep(80); await page.keyboard.up('KeyW');
  await sleep(80);
  r.hotkeysInert = await ui();

  // Programmatic slider input events cover every intermediate value + clamps.
  r.values = {};
  for (const v of [70, 75, 80, 90]) { await setSlider(v); await sleep(50); r.values[v] = await ui(); }
  await setSlider(65); await sleep(50);
  r.belowMin = await ui();
  await setSlider(95); await sleep(50);
  r.aboveMax = await ui();
  await setSlider(80); await sleep(80);
  r.at80 = await ui();
  if (process.env.SHOT) {
    await sleep(1400); // let the initial Axe toast fade behind the modal
    await page.screenshot({ path: path.join(__dirname, 'task10_options_fov.png') });
  }

  // Escape closes and resumes play; the chosen FOV stays in force.
  await page.keyboard.press('Escape');
  await sleep(450);
  r.closed = await ui();
  await page.keyboard.press('Escape');
  await sleep(350);
  r.reopen = await ui();

  // Real pointer drag across the range input: right end should hit 90.
  const rect = await page.evaluate(() => { const b = document.getElementById('fov-slider').getBoundingClientRect(); return { x: b.left, y: b.top + b.height / 2, w: b.width, h: b.height }; });
  await page.mouse.move(rect.x + rect.w * 0.5, rect.y);
  await page.mouse.down({ button: 'left' });
  await page.mouse.move(rect.x + rect.w * 0.98, rect.y, { steps: 10 });
  await sleep(100);
  await page.mouse.up({ button: 'left' });
  await sleep(100);
  r.afterDragToMax = await ui();
  // Drag toward the left limit.
  await page.mouse.move(rect.x + rect.w * 0.5, rect.y);
  await page.mouse.down({ button: 'left' });
  await page.mouse.move(rect.x + 1, rect.y, { steps: 12 });
  await sleep(100);
  await page.mouse.up({ button: 'left' });
  await sleep(100);
  r.afterDragToMin = await ui();
  await setSlider(80); await sleep(80);

  await page.keyboard.press('Escape');
  await sleep(400);
  r.finalPlay = await ui();

  // Integration: Tab inventory gets Esc first (closes inventory, no options);
  // in build mode Esc exits build first, then a second Esc opens options.
  await page.keyboard.press('Tab');
  await sleep(260);
  r.invOpenBeforeEsc = await page.evaluate(() => ({ open: window.__island.inventory.open, options: window.__island.optionsOpen }));
  await page.keyboard.press('Escape');
  await sleep(350);
  r.afterInvEsc = await ui();
  // Base-game handoff: Escape with the inventory open closes the inventory AND
  // opens the OPTIONS dialog (same as furnace/chest/crafting Escape). A second
  // Escape closes options back to locked play before the build-mode check.
  await page.keyboard.press('Escape');
  await sleep(420);
  r.afterInvEscClosed = await ui();
  if (!r.afterInvEscClosed.pointerLocked) { await page.mouse.click(640, 360); await sleep(300); }
  await page.keyboard.press('Digit2');
  await sleep(250);
  r.buildBeforeEsc = await ui();
  await page.keyboard.press('Escape');
  await sleep(350);
  r.afterBuildEsc = await ui();
  await page.keyboard.press('Escape');
  await sleep(350);
  r.optionsAfterBuildEsc = await ui();

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  const O = r.open, H = r.hotkeysInert, V80 = r.at80, C = r.closed, RO = r.reopen, DM = r.afterDragToMax, DN = r.afterDragToMin, F = r.finalPlay;
  const near = (v, t, tol) => Math.abs(v - t) <= tol;
  const projOK = (s) => near(s.projectionY, s.expectedY, 1e-9);
  const checks = [
    ['initial FOV is 72, options closed, slider range attributes are 70..90', r.initial.fov === 72 && r.initial.optionsOpen === false && r.initial.display === 'none' && r.initial.sliderMin === '70' && r.initial.sliderMax === '90'],
    ['real Escape while playing opens the options menu, releases pointer lock, hides start overlay/crosshair, focuses slider', r.lockedBefore && O.optionsOpen === true && O.pointerLocked === false && O.display === 'flex' && O.overlayDisplay === 'none' && O.crosshair === 'none' && O.panelVisible && O.title === 'OPTIONS' && O.active === 'fov-slider'],
    ['slider is a real visible range input from 70 to 90 at current FOV72; native cursor is shown (not none)', O.slider.type === 'range' && O.slider.min === '70' && O.slider.max === '90' && O.slider.step === '1' && O.slider.value === '72' && O.slider.output === '72°' && O.dialogCursor !== 'none' && O.sliderCursor !== 'none' && !/none|hidden/.test(O.sliderCursor)],
    ['while options are open gameplay hotkeys (2/Tab/W) are ignored', H.selected === 0 && H.buildMode === null && H.invOpen === false && H.optionsOpen === true && H.keys.length === 0],
    ['every in-range slider input updates camera.fov, projection matrix and value readout live', [70, 75, 80, 90].every((v) => r.values[v].fov === v && r.values[v].slider.value === String(v) && r.values[v].slider.output === v + '°' && projOK(r.values[v]))],
    ['values below 70 clamp to 70 and above 90 clamp to 90', r.belowMin.fov === 70 && r.belowMin.slider.value === '70' && projOK(r.belowMin) && r.aboveMax.fov === 90 && r.aboveMax.slider.value === '90' && projOK(r.aboveMax)],
    ['chosen 80° FOV updates projection to 1/tan(40°) and readout to 80°', V80.fov === 80 && near(V80.projectionY, 1 / Math.tan(40 * Math.PI / 180), 1e-9) && V80.slider.output === '80°'],
    ['Escape closes options, re-locks pointer for play, and keeps the selected FOV', C.optionsOpen === false && C.display === 'none' && C.pointerLocked === true && C.overlayDisplay === 'none' && C.crosshair === 'block' && C.fov === 80 && projOK(C)],
    ['reopening with Escape shows the slider at the retained FOV', RO.optionsOpen === true && RO.pointerLocked === false && RO.fov === 80 && RO.slider.value === '80' && RO.slider.output === '80°'],
    ['real mouse drag toward the right end reaches the 90 maximum and updates FOV', DM.optionsOpen && DM.fov === 90 && DM.slider.value === '90' && DM.slider.output === '90°' && projOK(DM)],
    ['real mouse drag to the left end reaches the 70 minimum and updates FOV', DN.optionsOpen && DN.fov === 70 && DN.slider.value === '70' && DN.slider.output === '70°' && projOK(DN)],
    ['final play state keeps chosen 80° FOV with pointer locked, options hidden', F.optionsOpen === false && F.pointerLocked === true && F.display === 'none' && F.fov === 80 && projOK(F) && F.overlayDisplay === 'none' && F.crosshair === 'block'],
    ['inventory Esc closes the inventory and opens OPTIONS (same as furnace/chest Escape); a second Esc returns to play keeping FOV 80', r.invOpenBeforeEsc.open === true && r.invOpenBeforeEsc.options === false && r.afterInvEsc.optionsOpen === true && r.afterInvEsc.display === 'flex' && r.afterInvEsc.fov === 80 && r.afterInvEscClosed.optionsOpen === false && r.afterInvEscClosed.display === 'none' && r.afterInvEscClosed.fov === 80],
    ['build-mode Esc still exits build first; another Esc then opens options', r.buildBeforeEsc.buildMode === 'build' && r.buildBeforeEsc.optionsOpen === false && r.afterBuildEsc.buildMode === null && r.afterBuildEsc.optionsOpen === false && r.optionsAfterBuildEsc.optionsOpen === true && r.optionsAfterBuildEsc.display === 'flex' && r.optionsAfterBuildEsc.fov === 80],
    ['no page errors', errs.length === 0],
  ];
  let failures = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failures++; }
  console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + ' (' + (checks.length - failures) + '/' + checks.length + ')');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
