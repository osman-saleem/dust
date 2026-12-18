// Todo task 1 probe: releasing Alt eases the head back to the direction it
// faced before Alt was pressed over ~0.2 s — a fast return, not the old
// instant `yaw = headYaw` snap.
//
// Checks, in order:
//   * Alt held still turns the head only, body yaw untouched
//   * right after release the head has NOT jumped to the body yaw (not instant)
//   * body yaw never changes at any point in the sequence
//   * ~100 ms after release the head is caught mid-tween between the two angles
//   * ~280 ms after release the head has settled onto the body yaw
//   * mouse look (no Alt) turns body and head together again afterwards
//   * re-pressing Alt mid-tween cancels the return; a later release still
//     settles back to the pre-Alt direction
// Run: node dbg/task1_altsnap.js   (expects http://localhost:8021 already serving)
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
    const sendMouse = (mx) =>
      document.dispatchEvent(new MouseEvent('mousemove', { movementX: mx, movementY: 0 }));
    const key = (code, type) =>
      document.dispatchEvent(new KeyboardEvent(type, { code }));
    const wrap = (a) => ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;

    isl.warp(0, 60);
    isl.inventory.setLocked(true); // let synthetic mousemove events through
    await sleep(150);

    // 1) Alt held: head turns ~-1.32 rad, body stays put.
    isl.setYaw(0);
    await sleep(60);
    key('AltLeft', 'keydown');
    await sleep(40);
    res.altDown = isl.altHeld;
    sendMouse(600);
    await sleep(60);
    res.turn = { yaw: +isl.yaw.toFixed(3), head: +wrap(isl.headYaw).toFixed(3) };

    // 2) Release and sample the tween.
    key('AltLeft', 'keyup');
    await sleep(40);
    res.immediate = {
      altHeld: isl.altHeld,
      off: +wrap(isl.headYaw - 0).toFixed(3),   // distance from the body yaw
      yaw: +isl.yaw.toFixed(3),
    };
    await sleep(60); // ~100 ms after release
    res.mid = { off: +wrap(isl.headYaw).toFixed(3) };
    await sleep(180); // ~280 ms after release
    res.settled = {
      altHeld: isl.altHeld,
      off: +wrap(isl.headYaw - 0).toFixed(4),
      yaw: +isl.yaw.toFixed(3),
    };

    // 3) Without Alt the mouse turns body and head together again.
    const yR = isl.yaw, hR = isl.headYaw;
    sendMouse(300);
    await sleep(60);
    res.afterMouse = {
      dyaw: +(isl.yaw - yR).toFixed(3),
      dhead: +(isl.headYaw - hR).toFixed(3),
    };

    // 4) Re-pressing Alt mid-tween cancels the return; a later release still
    //    settles back to the pre-Alt direction.
    isl.setYaw(0);
    key('AltLeft', 'keydown');
    await sleep(30);
    sendMouse(600);
    await sleep(60);
    key('AltLeft', 'keyup');
    await sleep(50); // tween is now ~25% done
    key('AltLeft', 'keydown');
    await sleep(20);
    const h1 = isl.headYaw;
    await sleep(120);
    res.repress = {
      altHeld: isl.altHeld,
      frozen: Math.abs(isl.headYaw - h1) < 1e-6, // tween did not advance
    };
    key('AltLeft', 'keyup');
    await sleep(260);
    res.resettle = { off: +wrap(isl.headYaw - 0).toFixed(4), yaw: +isl.yaw.toFixed(3) };
    return res;
  });

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));

  const near = (v, t, tol) => v !== undefined && Math.abs(v - t) <= tol;
  const checks = [
    ['Alt is tracked on keydown', r.altDown === true],
    ['with Alt, head turns -1.32 rad and body stays at 0',
      near(r.turn.yaw, 0, 1e-6) && near(r.turn.head, -1.32, 0.05)],
    ['release clears Alt and head does NOT snap instantly (still ~1.3 rad off)',
      r.immediate.altHeld === false && Math.abs(r.immediate.off) > 0.8 && near(r.immediate.yaw, 0, 1e-6)],
    ['~100 ms after release the head is mid-tween (between 0.2 and 1.15 rad off)',
      Math.abs(r.mid.off) > 0.2 && Math.abs(r.mid.off) < 1.15],
    ['~280 ms after release the head has settled onto the body yaw',
      Math.abs(r.settled.off) < 0.03 && near(r.settled.yaw, 0, 1e-6) && r.settled.altHeld === false],
    ['after settling, mouse look turns body and head together again',
      near(r.afterMouse.dyaw, r.afterMouse.dhead, 1e-6) && Math.abs(r.afterMouse.dyaw) > 0.3],
    ['re-pressing Alt mid-tween cancels the return (head frozen while held)',
      r.repress.altHeld === true && r.repress.frozen === true],
    ['after the second release the head settles back onto the body yaw',
      Math.abs(r.resettle.off) < 0.03 && near(r.resettle.yaw, 0, 1e-6)],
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