// Task 4 probe: Shift sprints only while moving straight forward.
// Run: node dbg/task4_sprint.js   (expects http://localhost:8021 already serving)
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 900, height: 620 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.terrain', { timeout: 60000 });

  const r = await page.evaluate(async () => {
    const isl = window.__island;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const res = {};
    const K = isl.keys;
    const speed = () => Math.hypot(isl.player.vel.x, isl.player.vel.z);
    // Reset to the flat spot and hold the given keys for `ms`, then report
    // the settled horizontal speed. Each measurement starts from standstill
    // on flat ground so slope correction and drift can't skew it.
    const measure = async (spot, codes, ms) => {
      for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight']) K[k] = false;
      isl.warp(spot.x, spot.z);
      await sleep(80);
      for (const c of codes) K[c] = true;
      await sleep(ms);
      const s = +speed().toFixed(2);
      for (const c of codes) K[c] = false;
      return s;
    };

    // A flat patch so speed targets are exact.
    const flat = () => {
      let best = null, bestVar = Infinity;
      for (let rad = 0; rad <= 400; rad += 8) {
        for (let k = 0; k < 32; k++) {
          const a = (k * Math.PI) / 16;
          const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
          let mn = Infinity, mx = -Infinity;
          for (let j = 0; j < 8; j++) {
            const aa = (j * Math.PI) / 4;
            const hh = isl.sampleTerrain(x + Math.cos(aa) * 4, z + Math.sin(aa) * 4);
            mn = Math.min(mn, hh); mx = Math.max(mx, hh);
          }
          const v = mx - mn;
          if (v <= 0.1) return { x, z };
          if (v < bestVar) { bestVar = v; best = { x, z }; }
        }
      }
      return best;
    };
    isl.inventory.setLocked(true);
    const spot = flat();
    isl.warp(spot.x, spot.z);
    await sleep(150);

    res.runFwd = await measure(spot, ['KeyW', 'ShiftLeft'], 500);           // sprint forward
    // Diagonal input is not normalized by the engine, so a diagonal walk
    // covers 4.55 * sqrt(2) ≈ 6.43 m/s; the gate must still drop the sprint.
    res.runFwdStrafe = await measure(spot, ['KeyW', 'KeyD', 'ShiftLeft'], 500); // W+D+Shift
    res.walkFwdShift = await measure(spot, ['KeyW', 'ShiftLeft'], 500);      // back to pure forward
    res.walkBack = await measure(spot, ['KeyS', 'ShiftLeft'], 500);          // S+Shift
    res.walkStrafe = await measure(spot, ['KeyA', 'ShiftLeft'], 500);        // A+Shift
    return res;
  });

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));

  const near = (v, t, tol) => v !== undefined && v >= t - tol && v <= t + tol;
  const checks = [
    ['W+Shift sprints at run speed', near(r.runFwd, 11, 0.7)],
    ['W+D+Shift drops to (diagonal) walk speed', near(r.runFwdStrafe, 4.55 * Math.SQRT2, 0.7)],
    ['W+Shift alone sprints again', near(r.walkFwdShift, 11, 0.7)],
    ['S+Shift walks (no backward sprint)', near(r.walkBack, 4.55, 0.7)],
    ['A+Shift walks', near(r.walkStrafe, 4.55, 0.7)],
    ['no page errors', errs.length === 0],
  ];
  let pass = true;
  for (const [name, ok] of checks) {
    console.log((ok ? 'PASS' : 'FAIL') + '  ' + name);
    if (!ok) pass = false;
  }
  console.log(pass ? 'ALL PASS' : 'FAIL');
  await browser.close();
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });