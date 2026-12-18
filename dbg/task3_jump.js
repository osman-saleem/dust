// Task 3 probe: after landing from a jump/fall, jumping is blocked for 0.4 s.
// Run: node dbg/task3_jump.js   (expects http://localhost:8021 already serving)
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

    // A flat patch so landing is unambiguous.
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
    isl.warp(flat().x, flat().z);
    isl.inventory.setLocked(true);
    await sleep(150);
    res.grounded = isl.onGround;

    // Jump: hold Space until airborne, then release.
    isl.keys['Space'] = true;
    for (let i = 0; i < 20 && isl.onGround; i++) await sleep(50);
    isl.keys['Space'] = false;
    res.jumped = !isl.onGround;

    // Wait for the landing.
    const tLand = performance.now();
    for (let i = 0; i < 40 && !isl.onGround; i++) await sleep(50);
    res.landed = isl.onGround;
    res.landPauseAfterLanding = +isl.landPause.toFixed(3);

    // Hold Space through the whole pause: no jump may happen.
    isl.keys['Space'] = true;
    await sleep(300); // less than the 0.4 s pause
    res.noJumpDuringPause = isl.onGround === true;
    isl.keys['Space'] = false;

    // Once the pause expires, the same held-then-released Space jumps again.
    for (let i = 0; i < 20 && isl.landPause > 0; i++) await sleep(25);
    res.pauseExpired = isl.landPause === 0;
    isl.keys['Space'] = true;
    for (let i = 0; i < 10 && isl.onGround; i++) await sleep(30);
    isl.keys['Space'] = false;
    res.jumpedAgain = !isl.onGround;
    return res;
  });

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));

  const checks = [
    ['player starts grounded on flat terrain', r.grounded === true],
    ['Space jumps', r.jumped === true],
    ['landing sets a ~0.4 s pause', r.landPauseAfterLanding > 0.2 && r.landPauseAfterLanding <= 0.4],
    ['Space held through the pause does not jump', r.noJumpDuringPause === true],
    ['pause expires and the next Space jumps again', r.pauseExpired && r.jumpedAgain],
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