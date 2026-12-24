// Task 5 probe: Escape takes play directly to the options/FOV menu; the old
// controls list is removed and no controls/pause screen returns after play starts.
// Run: SHOT=1 node dbg/task5_escape_options.js   (expects http://localhost:8021 serving)
const path = require('path');
const puppeteer = require('./virtual_input');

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
  await page.waitForFunction('window.__island && window.__island.build && window.__island.deploy', { timeout: 60000 });
  await sleep(300);

  const ui = () => page.evaluate(() => {
    const isl = window.__island, cs = (id) => getComputedStyle(document.getElementById(id));
    const vis = (el) => { if (!el) return false; const s = getComputedStyle(el), b = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && +s.opacity !== 0 && b.width > 0 && b.height > 0; };
    const modalIds = [...document.querySelectorAll('body > div')].filter((el) => el.id === 'options' || el.id === 'overlay' || /control|help|pause|guide/i.test(el.id));
    return {
      started: isl.started, optionsOpen: isl.optionsOpen, fov: isl.camera.fov, locked: document.pointerLockElement === isl.renderer.domElement,
      optionsDisplay: cs('options').display, optionsVisible: vis(document.getElementById('options')), overlayDisplay: cs('overlay').display, overlayVisible: vis(document.getElementById('overlay')),
      overlayText: document.getElementById('overlay').innerText.trim(), optionsText: document.getElementById('options').innerText.replace(/\s+/g, ' ').trim(), bodyText: document.body.innerText.replace(/\s+/g, ' ').trim(),
      keysEls: document.querySelectorAll('#overlay .keys, .keys, kbd').length,
      // Count only VISIBLE control/help/pause elements and dialogs: the newer
      // (hidden) furnace/backpack control rows and crafting/furnace/backpack/
      // chest/code-pad/death/bag dialogs stay in the DOM but are not a controls screen.
      controlEls: [...document.querySelectorAll('[id*="control" i], [id*="help" i], [id*="pause" i], [class*="control" i], [class*="help" i]')].filter(vis).length,
      dialogs: [...document.querySelectorAll('[role="dialog"]')].filter(vis).map((e) => ({ id: e.id, visible: true })), modalIds: modalIds.map((e) => e.id),
      active: document.activeElement ? document.activeElement.id : null, slider: document.getElementById('fov-slider').value, output: document.getElementById('fov-value').textContent,
      visibleTexts: [...document.querySelectorAll('body > div')].filter(vis).map((e) => ({ id: e.id, text: e.innerText.replace(/\s+/g, ' ').trim().slice(0, 180) })),
    };
  });

  const r = {};
  r.boot = await ui();
  r.source = await page.evaluate(async () => {
    const h = await (await fetch('./index.html')).text(), m = await (await fetch('./main.js')).text();
    return { htmlKeys: /class=["']keys["']/.test(h) || /<kbd>/i.test(h), htmlControlsWords: /W A S D|swing axe|building plan: hold/i.test(h), mainControlsMenu: /controlsMenu|showControls|controlsEl|helpMenu|pauseMenu/i.test(m) };
  });
  await page.mouse.click(640, 360); // real click locks pointer and dismisses one-time start title
  await sleep(450);
  r.started = await ui();
  // Watch every style/class mutation of the start overlay while Escape is tapped repeatedly.
  await page.evaluate(() => {
    const el = document.getElementById('overlay');
    window.__ovEvents = [];
    window.__ovT0 = performance.now();
    window.__ovObs = new MutationObserver(() => {
      window.__ovEvents.push({ t: Math.round(performance.now() - window.__ovT0), display: getComputedStyle(el).display, inline: el.style.display, options: window.__island.optionsOpen, started: window.__island.started });
    });
    window.__ovObs.observe(el, { attributes: true, attributeFilter: ['style', 'class'] });
  });

  await page.keyboard.press('Escape');
  await sleep(500);
  r.open1 = await ui();
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task5_escape_options.png') });

  // The menu really is the live FOV options dialog.
  r.fov = await page.evaluate(async () => {
    const isl = window.__island, sl = document.getElementById('fov-slider');
    sl.value = '84'; sl.dispatchEvent(new Event('input', { bubbles: true })); sl.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 180));
    return { fov: isl.camera.fov, slider: sl.value, output: document.getElementById('fov-value').textContent };
  });
  await page.keyboard.press('Escape');
  await sleep(550);
  r.closed1 = await ui();

  await page.keyboard.press('Escape');
  await sleep(420);
  r.open2 = await ui();
  await page.keyboard.press('Escape');
  await sleep(520);
  r.closed2 = await ui();

  await page.keyboard.press('Escape');
  await sleep(420);
  r.open3 = await ui();
  await page.keyboard.press('Escape');
  await sleep(520);
  r.closed3 = await ui();
  r.overlayEvents = await page.evaluate(() => { window.__ovObs.disconnect(); return window.__ovEvents; });
  r.after = await ui();

  // Focus/pointer-lock loss after starting: no controls screen returns, and a
  // real click on the game view simply recaptures the mouse for gameplay.
  r.swingBeforeLoss = await page.evaluate(() => window.__island.swingState);
  await page.evaluate(() => { if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock(); });
  await sleep(380);
  r.lockLost = await ui();
  await page.mouse.click(640, 360);
  await sleep(520);
  r.relocked = await ui();
  r.swingAfterRelockClick = await page.evaluate(() => window.__island.swingState);

  console.log(JSON.stringify({ boot: r.boot, source: r.source, started: r.started, open1: r.open1, fov: r.fov, closed1: r.closed1, open2: r.open2, closed2: r.closed2, open3: r.open3, closed3: r.closed3, overlayEvents: r.overlayEvents, lockLost: r.lockLost, relocked: r.relocked, swingBeforeLoss: r.swingBeforeLoss, swingAfterRelockClick: r.swingAfterRelockClick }, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));

  const B = r.boot, S = r.started, O = r.open1, C = r.closed1;
  const noControls = (u) => u.keysEls === 0 && u.controlEls === 0 && u.overlayText.replace(/\s+/g, ' ').trim() === 'DUST Click anywhere to start' && !/W A S D|swing axe|Mouse look|hotbar|pick up|Building plan|Left Click|close menu/i.test(u.overlayText);
  const checkOnlyOptions = (u) => u.optionsOpen && u.optionsVisible && u.optionsDisplay === 'flex' && !u.locked && u.overlayDisplay === 'none' && !u.overlayVisible && u.dialogs.length === 1 && u.dialogs[0].id === 'options' && u.dialogs[0].visible && /^OPTIONS Field of View/.test(u.optionsText) && !/W A S D|swing axe|pick up|Building plan|close menu/i.test(u.bodyText);
  const backToPlay = (u) => !u.optionsOpen && u.optionsDisplay === 'none' && !u.optionsVisible && u.overlayDisplay === 'none' && !u.overlayVisible && u.locked && u.started;
  const checks = [
    ['fresh boot shows only the one-time DUST / Click anywhere to start title, with the entire controls list/menu markup gone', !B.started && !B.optionsOpen && B.overlayVisible && B.overlayDisplay === 'flex' && B.optionsDisplay === 'none' && noControls(B)],
    ['source contains no controls list markup or controls/help/pause menu code', !r.source.htmlKeys && !r.source.htmlControlsWords && !r.source.mainControlsMenu],
    ['real click starts the game, locks pointer, sets started and hides the title', S.started && S.locked && !S.optionsOpen && S.overlayDisplay === 'none' && !S.overlayVisible],
    ['first real Escape with gameplay active opens ONLY the options dialog: no controls screen behind/alongside it', checkOnlyOptions(O) && r.overlayEvents.filter((e) => e.display !== 'none').length === 0 && r.overlayEvents.every((e) => e.options === true && e.started === true)],
    ['options is the working FOV menu: title OPTIONS, Field of View slider focused, live FOV value and 84° update applied', O.active === 'fov-slider' && O.optionsText.startsWith('OPTIONS Field of View') && O.fov === 72 && r.fov.fov === 84 && r.fov.slider === '84' && r.fov.output === '84°'],
    ['closing options with Escape returns straight to locked gameplay and NEVER brings back a controls/title screen', backToPlay(C) && C.fov === 84 && r.overlayEvents.filter((e) => e.display !== 'none').length === 0],
    ['subsequent Escape taps repeat options-only → play cleanly, with overlay hidden throughout', checkOnlyOptions(r.open2) && backToPlay(r.closed2) && checkOnlyOptions(r.open3) && backToPlay(r.closed3) && r.open2.fov === 84 && r.open3.slider === '84' && r.after.started && r.after.locked],
    ['overlay was never displayed after first start: zero post-start overlay mutation samples had display other than none', r.overlayEvents.every((e) => e.display === 'none')],
    ['losing pointer lock after starting leaves the title/controls hidden (no pause screen appears)', !r.lockLost.locked && r.lockLost.started && !r.lockLost.optionsOpen && r.lockLost.overlayDisplay === 'none' && !r.lockLost.overlayVisible && r.lockLost.optionsDisplay === 'none' && r.lockLost.keysEls === 0],
    ['a real click on the title-less game view recaptures pointer lock without triggering a swing or showing any menu', r.relocked.locked && r.relocked.started && !r.relocked.optionsOpen && r.relocked.overlayDisplay === 'none' && r.relocked.optionsDisplay === 'none' && r.relocked.keysEls === 0 && r.swingBeforeLoss.t < 0 && r.swingAfterRelockClick.t < 0],
    ['no page errors', errs.length === 0],
  ];
  let failures = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failures++; }
  console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + ' (' + (checks.length - failures) + '/' + checks.length + ')');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
