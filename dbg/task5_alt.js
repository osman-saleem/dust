// Task 5 probe: Alt frees the head to look around (±150°) while the body
// keeps moving forward; releasing Alt snaps the body back around.
// Run: node dbg/task5_alt.js   (expects http://localhost:8021 already serving)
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
    const wrap = (a) => THREE_wrap(a); // placeholder replaced below
    function THREE_wrap(a) {
      return ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    }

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
    const spot = flat();
    isl.warp(spot.x, spot.z);
    isl.inventory.setLocked(true);
    await sleep(150);

    // 1) Without Alt: mouse look turns body and head together.
    isl.setYaw(0);
    await sleep(60);
    const y0 = isl.yaw, h0 = isl.headYaw;
    sendMouse(500); // -1.1 rad
    await sleep(60);
    res.normalLook = {
      dyaw: +(isl.yaw - y0).toFixed(3),
      dhead: +(isl.headYaw - h0).toFixed(3),
      movedTogether: Math.abs(isl.yaw - isl.headYaw) < 1e-6,
    };

    // 2) Alt held: mouse turns the head only, clamped to ±150° of the body.
    isl.setYaw(0);
    key('AltLeft', 'keydown');
    await sleep(60);
    res.altDown = isl.altHeld;
    sendMouse(1000); // head -2.2 rad, body untouched
    await sleep(60);
    res.headTurn = { yaw: +isl.yaw.toFixed(3), head: +isl.headYaw.toFixed(3) };

    // Past the limit in each direction; each demand starts from a fresh
    // yaw=0/headYaw=0 so the accumulated angle stays inside (-pi, pi) and
    // the clamp is exercised on the intended side.
    isl.setYaw(0);
    sendMouse(1400); // -3.08 rad: past the limit
    await sleep(60);
    res.clamped = { off: +wrap(isl.headYaw - isl.yaw).toFixed(3) };

    isl.setYaw(0);
    sendMouse(-1400); // +3.08 rad: past the limit on the other side
    await sleep(60);
    res.otherSide = { off: +wrap(isl.headYaw - isl.yaw).toFixed(3) };

    // 3) Camera follows the head, not the body.
    await sleep(120);
    res.cameraFollowsHead = Math.abs(isl.camera.rotation.y - isl.headYaw) < 1e-4;

    // 4) With the head 150° away from the body, W still moves along the body.
    isl.setYaw(0);
    key('AltLeft', 'keydown'); // (already down; harmless)
    sendMouse(1300); // head clamped to -2.618 rad off the body
    await sleep(120);
    isl.keys['KeyW'] = true;
    await sleep(400);
    res.moveWhileHeadTurned = {
      vx: +isl.player.vel.x.toFixed(2),
      vz: +isl.player.vel.z.toFixed(2),
      onGround: isl.onGround,
    };
    isl.keys['KeyW'] = false;

    // 5) Releasing Alt eases the head back to the body yaw over ~0.2 s (task 1),
    //    then mouse turns body and head together again.
    key('AltLeft', 'keyup');
    await sleep(60);
    res.releaseMid = {
      altHeld: isl.altHeld,
      off: +wrap(isl.yaw - isl.headYaw).toFixed(3),
    };
    await sleep(260); // let the 0.2 s smoothstep tween finish
    res.release = { altHeld: isl.altHeld, snap: +wrap(isl.yaw - isl.headYaw).toFixed(6) };
    const yR = isl.yaw, hR = isl.headYaw;
    sendMouse(500);
    await sleep(60);
    res.afterRelease = { dyaw: +(isl.yaw - yR).toFixed(3), dhead: +(isl.headYaw - hR).toFixed(3) };
    return res;
  });

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));

  const LIMIT = (Math.PI * 150) / 180; // 2.618
  const near = (v, t, tol) => v !== undefined && Math.abs(v - t) <= tol;
  const checks = [
    ['without Alt, body and head turn together',
      near(r.normalLook.dyaw, -1.1, 0.05) && near(r.normalLook.dhead, -1.1, 0.05) && r.normalLook.movedTogether],
    ['Alt is tracked on keydown', r.altDown === true],
    ['with Alt, head turns and body stays (1000 px -> -2.2 rad)',
      near(r.headTurn.yaw, 0, 1e-6) && near(r.headTurn.head, -2.2, 0.05)],
    ['head yaw clamps at 150° from the body', near(r.clamped.off, -LIMIT, 0.01)],
    ['head clamps at 150° on the other side too', near(r.otherSide.off, LIMIT, 0.01)],
    ['camera follows the head yaw', r.cameraFollowsHead === true],
    ['W moves along the body while the head looks 150° away',
      Math.abs(r.moveWhileHeadTurned.vx) < 0.5 && near(r.moveWhileHeadTurned.vz, -4.55, 0.9) && r.moveWhileHeadTurned.onGround],
    ['releasing Alt clears the flag and eases the head back, not instantly',
      r.releaseMid.altHeld === false && r.releaseMid.off > 0.5 && r.releaseMid.off < 2.6],
    ['after the ease, body and head are aligned again',
      r.release.altHeld === false && near(r.release.snap, 0, 1e-6)],
    ['after release, mouse turns body and head together again',
      near(r.afterRelease.dyaw, -1.1, 0.05) && near(r.afterRelease.dhead, -1.1, 0.05)],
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