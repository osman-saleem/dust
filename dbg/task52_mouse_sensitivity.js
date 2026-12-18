// Task 52 regression: Escape-menu Mouse Sensitivity slider, live multiplier
// on real mouse-look, independent of FOV, clamped and retained across closes.
// Run: SHOT=1 node dbg/task52_mouse_sensitivity.js
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, t) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= t;
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1800) : '')); };
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 }); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  const ev = (fn, ...args) => page.evaluate(fn, ...args);
  const shot = async (file) => { if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, file) }); };
  await page.goto(`${BASE}/index.html?room=mousesens_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.multiplayer.online === true', { timeout: 60000 }); await sleep(800);
  await page.mouse.click(640, 360); await sleep(600);

  const ui = () => ev(() => {
    const o = document.getElementById('options'), s = document.getElementById('mouse-sensitivity-slider'), out = document.getElementById('mouse-sensitivity-value');
    const r = o.getBoundingClientRect(), b = s.getBoundingClientRect(), cs = getComputedStyle(s), ocs = getComputedStyle(out);
    const rows = [...o.querySelectorAll('.options-row')].map((row) => row.querySelector('.label').textContent.trim());
    return { optionsOpen: __island.optionsOpen, open: o.classList.contains('open'), display: getComputedStyle(o).display, locked: !!document.pointerLockElement,
      active: document.activeElement ? document.activeElement.id : '', title: o.querySelector('h2').textContent, rows,
      exists: !!s, type: s.type, min: s.min, max: s.max, step: s.step, value: s.value, output: out.textContent, outFor: out.htmlFor.value,
      valueAttr: s.value, optionsDisplay: getComputedStyle(o).display, display: cs.display, width: b.width, height: b.height, accent: cs.accentColor, cursor: cs.cursor, outWidth: ocs.width, panel: [r.width, r.height], sens: __island.mouseSensitivity, fov: __island.camera.fov };
  });
  const initial = await ui();
  await page.keyboard.press('Escape'); await sleep(250);
  const opened = await ui();
  check('Escape opens the existing options dialog and focuses the unchanged Field of View slider first', opened.optionsOpen && opened.optionsDisplay === 'flex' && opened.active === 'fov-slider' && opened.title === 'OPTIONS', opened);
  check('OPTIONS now contains a second labelled native range slider: Mouse Sensitivity, 0.2–3.0 multiplier at 0.05 steps, default 1.0 shown as 100%', opened.exists && opened.type === 'range' && opened.min === '0.2' && opened.max === '3' && opened.step === '0.05' && opened.value === '1' && opened.output === '100%' && opened.outFor === 'mouse-sensitivity-slider' && opened.rows.length === 2 && opened.rows[0] === 'Field of View' && opened.rows[1] === 'Mouse Sensitivity', opened);
  check('the sensitivity slider is a real visible, styled, interactive control inside the options panel; initial sensitivity is 1.0 and FOV stays 72°', initial.sens === 1 && opened.sens === 1 && opened.fov === 72 && opened.display !== 'none' && opened.width > 150 && opened.height >= 16 && opened.cursor === 'pointer' && opened.accent !== 'auto' && opened.panel[1] > 150, { initial, opened });
  await shot('task52_mouse_sensitivity_default.png');

  // Native range keyboard interaction through real browser key events:
  // End jumps to the maximum, Home to the minimum, each firing the live
  // input/change slider path. (The probe wrapper's DOM-synthesized mouse is
  // not trusted input for Chromium's native slider drag gesture.)
  await ev(() => document.getElementById('mouse-sensitivity-slider').focus()); await sleep(50);
  await page.keyboard.press('End'); await sleep(120);
  const draggedMax = await ui();
  await page.keyboard.press('Home'); await sleep(120);
  const draggedMin = await ui();
  check('real keyboard interaction on the focused sensitivity slider reaches both ends: End hits 3.0 → 300%, Home hits 0.2 → 20%; both update the live multiplier, active element stays on it, and projection FOV remains untouched', draggedMax.value === '3' && draggedMax.output === '300%' && near(draggedMax.sens, 3, 1e-9) && draggedMax.fov === 72 && draggedMax.active === 'mouse-sensitivity-slider' && draggedMin.value === '0.2' && draggedMin.output === '20%' && near(draggedMin.sens, .2, 1e-9) && draggedMin.fov === 72 && draggedMin.active === 'mouse-sensitivity-slider', { draggedMax, draggedMin });

  // Set exact values through the same DOM input path a keyboard/assistive
  // user produces; also exercise diagnostic clamping.
  const setSlider = async (value, kind = 'input') => ev((value, kind) => { const s = document.getElementById('mouse-sensitivity-slider'); s.value = value; s.dispatchEvent(new Event(kind, { bubbles: true })); return { slider: s.value, out: document.getElementById('mouse-sensitivity-value').textContent, sens: __island.mouseSensitivity, fov: __island.camera.fov }; }, value, kind);
  const changed = await setSlider('2');
  const changedAgain = await setSlider('2', 'change');
  const diagClamp = await ev(() => { const I = __island; I.mouseSensitivity = 99; const hi = { s: I.mouseSensitivity, slider: document.getElementById('mouse-sensitivity-slider').value, out: document.getElementById('mouse-sensitivity-value').textContent }; I.mouseSensitivity = -1; const lo = { s: I.mouseSensitivity, slider: document.getElementById('mouse-sensitivity-slider').value, out: document.getElementById('mouse-sensitivity-value').textContent }; I.mouseSensitivity = NaN; const bad = { s: I.mouseSensitivity, slider: document.getElementById('mouse-sensitivity-slider').value }; I.mouseSensitivity = 2; return { hi, lo, bad }; });
  check('input/change set exact 2.0 → 200% and live multiplier 2.0; diagnostic values clamp to 3.0 (300%) and 0.2 (20%), NaN is ignored, and the readout always follows the multiplier', changed.slider === '2' && changed.out === '200%' && changed.sens === 2 && changedAgain.sens === 2 && diagClamp.hi.s === 3 && diagClamp.hi.slider === '3' && diagClamp.hi.out === '300%' && diagClamp.lo.s === .2 && diagClamp.lo.slider === '0.2' && diagClamp.lo.out === '20%' && diagClamp.bad.s === .2 && diagClamp.bad.slider === '0.2', { changed, changedAgain, diagClamp });
  await ev(() => { __island.mouseSensitivity = 2; }); await sleep(80);
  await shot('task52_mouse_sensitivity_options.png');

  // Escape back to play; the slider state is retained. Use real DOM mouse
  // movement (virtual pointer lock) and compare against the original 0.0022.
  await page.keyboard.press('Escape'); await sleep(250);
  const closed = await ui();
  check('Escape closes OPTIONS, relocks the camera and retains 2.0 / 200% for the next opening', !closed.optionsOpen && closed.optionsDisplay === 'none' && closed.locked && closed.sens === 2 && closed.value === '2' && closed.output === '200%' && closed.fov === 72, closed);
  await page.mouse.move(640, 360); await ev(() => { __island.setYaw(0); __island.setPitch(0); __island.tick(.001); }); await page.evaluate(() => __virtualInput.reset());
  // Reset only the virtual tracker's remembered position without sending a delta.
  await page.mouse.move(640, 360);
  await ev(() => { __island.setYaw(0); __island.setPitch(0); });
  await page.mouse.move(740, 410); await sleep(120); await ev(() => __island.tick(.001));
  const look2 = await ev(() => ({ yaw: __island.yaw, headYaw: __island.headYaw, pitch: __island.camera.rotation.x, locked: !!document.pointerLockElement }));
  check('with the slider at 2.0 a real relative mouse movement of +100px X / +50px Y turns exactly twice the original amount: yaw −0.440 rad and pitch −0.220 rad', near(look2.yaw, -100 * .0022 * 2, 1e-7) && near(look2.pitch, -50 * .0022 * 2, 1e-7) && look2.locked, look2);

  // Alt independent head-look uses the same live multiplier while the body stays put.
  await ev(() => { __island.setYaw(0); __island.setPitch(0); }); await sleep(50);
  await page.keyboard.down('AltLeft'); await sleep(60); await page.mouse.move(790, 410); await sleep(120);
  const altLook = await ev(() => ({ yaw: __island.yaw, headYaw: __island.headYaw, alt: __island.altHeld }));
  await page.keyboard.up('AltLeft'); await sleep(60);
  check('holding Alt uses the same 2.0 sensitivity for real free head-look: +50px turns the head −0.220 rad while the body yaw stays 0', near(altLook.yaw, 0, 1e-7) && near(altLook.headYaw, -50 * .0022 * 2, 1e-6) && altLook.alt === true, altLook);

  // 0.5× is slower than default, live without reopening, and FOV still independent.
  await page.keyboard.press('Escape'); await sleep(200); await setSlider('0.5'); await page.keyboard.press('Escape'); await sleep(200);
  await page.evaluate(() => __virtualInput.reset()); await page.mouse.move(700, 380); await ev(() => { __island.setYaw(0); __island.setPitch(0); }); await page.mouse.move(800, 430); await sleep(120); await ev(() => __island.tick(.001));
  const lookHalf = await ev(() => ({ yaw: __island.yaw, headYaw: __island.headYaw, pitch: __island.camera.rotation.x, fov: __island.camera.fov, sens: __island.mouseSensitivity, out: document.getElementById('mouse-sensitivity-value').textContent }));
  check('at 0.5 → 50% the same real +100/+50 movement produces half the original yaw/pitch (−0.110 / −0.055 rad), FOV stays 72° and the label stays 50%', near(lookHalf.yaw, -100 * .0022 * .5, 1e-7) && near(lookHalf.pitch, -50 * .0022 * .5, 1e-7) && lookHalf.fov === 72 && lookHalf.sens === .5 && lookHalf.out === '50%', lookHalf);

  check('no console or page errors during slider interaction, options toggling or sensitive mouse-look', errs.length === 0, errs.slice(0, 4));
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1; await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
