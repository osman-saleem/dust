// Task 3 probe: walking speed is 70% of the old 6.5 m/s (= 4.55 m/s);
// sprint (Shift + pure forward) stays at RUN_SPEED = 11; mid-air W stays
// at the AIR_MOVE fraction of the new walk speed (4.55 * 0.2 = 0.91).
// Run: node dbg/task3_walkspeed.js   (expects http://localhost:8021 already serving)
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
    const hspeed = () => Math.hypot(isl.player.vel.x, isl.player.vel.z);

    // A flat patch so speed targets are exact (same search as the other probes).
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

    // 1) Grounded walk: W alone settles at the new WALK_SPEED (4.55).
    K['KeyW'] = true;
    await sleep(500);
    res.walkSpeed = +hspeed().toFixed(2);
    res.grounded = isl.onGround;
    K['KeyW'] = false;
    await sleep(400); // let velocity decay before the sprint measurement

    // 2) Sprint: W + Shift stays at RUN_SPEED (11), unchanged by the task.
    K['KeyW'] = true;
    K['ShiftLeft'] = true;
    await sleep(500);
    res.sprintSpeed = +hspeed().toFixed(2);
    K['KeyW'] = false;
    K['ShiftLeft'] = false;
    await sleep(400);

    // 3) Mid-air W scales with the new walk speed: 4.55 * AIR_MOVE (0.2) = 0.91.
    K['Space'] = true;
    for (let i = 0; i < 20 && isl.onGround; i++) await sleep(50);
    K['Space'] = false;
    K['KeyW'] = true;
    await sleep(400);
    res.airborne = !isl.onGround;
    res.airSpeed = +hspeed().toFixed(2);
    K['KeyW'] = false;
    return res;
  });

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));

  const near = (v, t, tol) => v !== undefined && v >= t - tol && v <= t + tol;
  const checks = [
    ['grounded W walks at 70% of 6.5 (= 4.55)', near(r.walkSpeed, 4.55, 0.5)],
    ['player is grounded while measuring walk', r.grounded === true],
    ['walk speed is not the old 6.5', r.walkSpeed < 5.5],
    ['W+Shift still sprints at run speed (11)', near(r.sprintSpeed, 11, 0.7)],
    ['mid-air W is 20% of the new walk speed (0.91)',
      r.airborne === true && near(r.airSpeed, 0.91, 0.35)],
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