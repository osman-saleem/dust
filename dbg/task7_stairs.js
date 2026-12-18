// Task 7 (old numbering) regression: the building wheel still carries the
// L/U stairs wedges and R-release selection still picks them.
//
// The original task 7 verified the OLD L/U design (edge-attached, climbing
// off a foundation side). Todo task 1 replaces that design: L/U stairs now
// seat on a foundation or floor top and are rebuilt as plank-and-rail
// ladders. The geometry, walking and screenshot sections of the old probe
// therefore no longer describe the game and have moved to
// dbg/task1_lu_stairs.js, which verifies the current design end to end.
// This file keeps only the wheel/UI checks that are still valid.
// Screenshots: none (UI-only checks).
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';

let failures = 0;
function check(name, cond) {
  console.log((cond ? 'PASS' : 'FAIL') + '  ' + name);
  if (!cond) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 30000 });
  await sleep(300);

  // ---- A. the wheel carries both pieces -----------------------------------------
  let s = await page.evaluate(() => {
    const wedges = [...document.querySelectorAll('#radial .wedge')];
    return {
      count: wedges.length,
      names: wedges.map((w) => w.textContent),
    };
  });
  check('wheel still has 10 wedges', s.count === 10);
  check('L Stairs is wedge 8 and U Stairs is wedge 9',
    s.names[8] === 'L Stairs' && s.names[9] === 'U Stairs');

  // Enter build mode through the plan (hotbar index 1), as a player would.
  s = await page.evaluate(() => {
    window.__island.inventory.selectHotbar(1);
    return window.__island.build.mode;
  });
  check('plan enters build mode', s === 'build');

  // ---- B. R-release selection on the two new wedges ------------------------------
  // While the menu is up the pointer lock is released, so raw client coords map
  // onto the ten 36-degree sectors. Measure the wedge centres once, and while
  // the menu is still open confirm every centre resolves to its own wedge (the
  // sector mapping must stay unique at 36-degree spacing), then cancel.
  const unlock = async () => {
    await page.evaluate(() => document.exitPointerLock());
    await sleep(80);
  };
  await page.evaluate(() => window.__island.build.setPiece('foundation_sq'));
  await page.evaluate(() => window.__island.build.openRadial());
  await sleep(100);
  const geo = await page.evaluate(() => {
    const r = document.getElementById('radial').getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const wedges = [...document.getElementById('radial').children].map((w) => {
      const b = w.getBoundingClientRect();
      return { idx: +w.dataset.idx, name: w.textContent, cx: b.left + b.width / 2, cy: b.top + b.height / 2 };
    });
    const hitAt = (x, y) => {
      const el = document.elementFromPoint(x, y);
      const w = el && el.closest ? el.closest('.wedge') : null;
      return w ? +w.dataset.idx : -1;
    };
    const centreOk = wedges.every((w) => hitAt(w.cx, w.cy) === w.idx);
    window.__island.build.closeRadial(false);
    return { cx, cy, wedges, centreOk };
  });
  check('wedges sit 140 px out at their 36-degree sectors',
    geo.wedges.every((w, k) => {
      const dx = w.cx - geo.cx, dy = w.cy - geo.cy;
      const want = (k * 36 - 90) * Math.PI / 180;
      let d = (Math.atan2(dy, dx) - want) % (2 * Math.PI);
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      return Math.abs(Math.hypot(dx, dy) - 140) < 2.5 && Math.abs(d) < 0.05;
    }));
  check('every wedge centre resolves to its own wedge (no ambiguous hit)', geo.centreOk);

  for (const [idx, id] of [[8, 'l_stairs'], [9, 'u_stairs']]) {
    await unlock();
    await page.mouse.move(geo.wedges[idx].cx, geo.wedges[idx].cy);
    await page.keyboard.down('KeyR');
    await sleep(120);
    const hi = await page.evaluate(() => ({
      open: window.__island.build.radialOpen, hi: window.__island.build.radialHi,
    }));
    check('cursor on wedge ' + idx + ' highlights it', hi.open === true && hi.hi === idx);
    await page.keyboard.up('KeyR');
    await sleep(120);
    const piece = await page.evaluate(() => ({
      open: window.__island.build.radialOpen,
      piece: window.__island.build.selectedPiece,
    }));
    check('releasing R on wedge ' + idx + ' selects ' + id,
      piece.open === false && piece.piece === id);
  }

  check('no page errors', errors.length === 0);
  if (errors.length) console.log(errors.join('\n'));

  await browser.close();
  console.log(failures === 0 ? 'TASK7 STAIRS TESTS PASS' : failures + ' CHECK(S) FAILED');
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });