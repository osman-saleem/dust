// Task 2 probe: the Alt free-look head yaw must stay clamped at ±150° even
// for huge/fast mouse deltas, and must not wrap around the circle to escape
// the clamp when the pointer is already at a boundary.
// Run: node dbg/task2_alt_clamp.js   (expects http://localhost:8021 serving)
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
    const round = (v) => +v.toFixed(4);
    const wrap = (a) => ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    const off = () => wrap(isl.headYaw - isl.yaw);
    const sendMouse = (mx) => document.dispatchEvent(new MouseEvent('mousemove', { movementX: mx, movementY: 0 }));
    const key = (code, type) => document.dispatchEvent(new KeyboardEvent(type, { code }));

    isl.inventory.setLocked(true);
    isl.setYaw(0);
    await sleep(80);
    key('AltLeft', 'keydown');
    await sleep(30);
    res.altDown = isl.altHeld;

    // A normal small turn works and changes only the head.
    sendMouse(500); // -1.1 rad
    res.smallTurn = { off: round(off()), bodyYaw: round(isl.yaw) };

    // Huge single-event movement in one direction: must sit at the limit.
    isl.setYaw(0);
    sendMouse(100000);
    res.hugeLeft = { off: round(off()), atLeftLimit: Math.abs(off() + Math.PI * 150 / 180) < 1e-6 };

    // Already pegged at the left limit; more fast movement in the SAME outward
    // direction must stay pegged there, not wrap around through ±π.
    sendMouse(100000);
    res.moreLeft = { off: round(off()) };
    sendMouse(1500); // ordinary outward push from the boundary
    res.pushLeft = { off: round(off()) };

    // Opposite huge movement hits the other limit exactly.
    sendMouse(-100000);
    res.hugeRight = { off: round(off()), atRightLimit: Math.abs(off() - Math.PI * 150 / 180) < 1e-6 };

    // From the right boundary, faster movement further right remains clamped.
    sendMouse(-100000);
    res.moreRight = { off: round(off()) };

    // Returning from the right boundary works by the expected small step.
    sendMouse(500); // +1.1 rad toward centre
    res.backFromBoundary = { off: round(off()), expected: round(Math.PI * 150 / 180 - 1.1) };

    // Non-zero body yaw and a large accumulated heading: identical clamp.
    isl.setYaw(123.456);
    sendMouse(-100000); // delta +220 rad (would wrap)
    res.rotatedBodyHuge = { off: round(off()), yaw: round(isl.yaw) };
    sendMouse(-250); // +0.55 rad outward -> still at limit
    res.rotatedBodyMore = { off: round(off()) };
    sendMouse(1000); // -2.2 rad inward -> 150° - 126° = 24°
    res.rotatedBodyInward = { off: round(off()) };

    // Many alternating fast events in one burst: every intermediate sample is
    // checked from inside the event handler, before the next event arrives.
    isl.setYaw(-7.5);
    const LIMIT = (Math.PI * 150) / 180;
    const deltas = [1e6, -1e6, 99999, -77777, 50000, -250000, 88888, -99999, 123456, -654321];
    let worst = 0;
    for (const d of deltas) {
      sendMouse(d);
      worst = Math.max(worst, Math.abs(off()));
    }
    res.burst = { worst: round(worst), limit: round(LIMIT), final: round(off()) };

    // Existing release behaviour: flags clear and the head returns to body.
    key('AltLeft', 'keyup');
    await sleep(300);
    res.release = { altHeld: isl.altHeld, off: round(off()) };
    return res;
  });

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));

  const near = (v, t, tol) => v !== undefined && Math.abs(v - t) <= tol;
  const L = (Math.PI * 150) / 180;
  const checks = [
    ['Alt keydown enters free-look', r.altDown === true],
    ['small head turn works and keeps body yaw fixed', near(r.smallTurn.off, -1.1, 0.01) && r.smallTurn.bodyYaw === 0],
    ['one huge mouse movement saturates at the -150° limit', r.hugeLeft.atLeftLimit === true],
    ['pushing further outward from -150° stays at -150° (no wrap)', near(r.moreLeft.off, -L, 1e-4) && near(r.pushLeft.off, -L, 1e-4)],
    ['a huge opposite movement reaches the +150° limit exactly', r.hugeRight.atRightLimit === true],
    ['pushing further outward from +150° stays at +150° (no wrap)', near(r.moreRight.off, L, 1e-4)],
    ['small reverse movement returns inward from the boundary', near(r.backFromBoundary.off, r.backFromBoundary.expected, 0.02)],
    ['clamp holds with a rotated body yaw and huge accumulated heading', near(r.rotatedBodyHuge.off, L, 1e-4) && near(r.rotatedBodyMore.off, L, 1e-4)],
    ['head can turn back inward after saturation', near(r.rotatedBodyInward.off, L - 2.2, 0.02)],
    ['rapid burst never exceeds ±150°', r.burst.worst <= r.burst.limit + 1e-6 && near(r.burst.worst, r.burst.limit, 1e-3)],
    ['releasing Alt still clears free-look and returns head to body', r.release.altHeld === false && near(r.release.off, 0, 1e-6)],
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
