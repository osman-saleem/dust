// Task 2 probe: during Alt free-look only the head turns. The arm/viewmodel
// stays attached to the body in world space instead of remaining glued to the
// camera screen position.
// Run: SHOT=1 node dbg/task2_alt_viewmodel.js   (expects http://localhost:8021 serving)
const path = require('path');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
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
  await sleep(300);

  const r = await page.evaluate(async () => {
    const isl = window.__island;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const round = (v, d = 5) => +v.toFixed(d);
    const sendMouse = (mx, my = 0) =>
      document.dispatchEvent(new MouseEvent('mousemove', { movementX: mx, movementY: my }));
    const key = (code, type) => document.dispatchEvent(new KeyboardEvent(type, { code }));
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
    isl.inventory.selectHotbar(0);
    isl.setYaw(0);
    const spot = flat();
    isl.warp(spot.x, spot.z);
    isl.setPitch(0.28); // exercise the pitched camera as well as the yaw offset
    await sleep(950); // raise completes and no locomotion sway is active
    const rest = { p: [0.312, -0.085, -0.55], r: [0.13, -1.53, 0.075] };
    const sample = () => {
      isl.scene.updateMatrixWorld(true);
      const g = isl.vmGroup, c = isl.camera;
      const wp = g.getWorldPosition(g.position.clone());
      const wq = g.getWorldQuaternion(g.quaternion.clone());
      const ndc = wp.clone().project(c);
      return {
        yaw: round(isl.yaw), headYaw: round(isl.headYaw), alt: isl.altHeld,
        camRot: [round(c.rotation.x), round(c.rotation.y), round(c.rotation.z)],
        localP: g.position.toArray().map((v) => round(v)), localR: g.rotation.toArray().slice(0, 3).map((v) => round(v)),
        worldP: wp.toArray().map((v) => round(v)), worldQ: wq.toArray().map((v) => round(v)),
        ndc: [round(ndc.x), round(ndc.y), round(ndc.z)],
      };
    };
    const dist = (a, b) => Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) * (v - b[i]), 0));
    const qdot = (a, b) => Math.abs(a.reduce((s, v, i) => s + v * b[i], 0));
    const res = { rest };
    // Task 5 adds a transient camera-look sway for normal mouse look. Let
    // that settle before measuring the resting camera-local pose this probe
    // is about; Alt free-look itself must not trigger it.
    const settleLookSway = async () => {
      await sleep(70);
      for (let i = 0; i < 120; i++) {
        const s = isl.vmLookSway;
        if (s.x === 0 && s.y === 0 && s.yawVel === 0 && s.pitchVel === 0) return true;
        await sleep(16);
      }
      return false;
    };
    res.initialLookSwaySettled = isl.vmLookSway.x === 0 && isl.vmLookSway.y === 0;
    res.base = sample();

    // Normal camera look: body and head both turn, so the held axe keeps its
    // screen position exactly as a first-person viewmodel normally does.
    sendMouse(500);
    await sleep(90);
    res.normalLookSwaySettled = await settleLookSway();
    res.normal = sample();
    res.normal.localShift = round(dist(res.normal.localP, res.base.localP));
    res.normal.screenShift = round(dist(res.normal.ndc.slice(0, 2), res.base.ndc.slice(0, 2)));
    res.normal.worldShift = round(dist(res.normal.worldP, res.base.worldP));

    // Alt look right by ~63 degrees (500 px): only the head turns.
    isl.setYaw(0);
    isl.setPitch(0.28);
    await sleep(100);
    res.resetLookSwaySettled = await settleLookSway();
    const beforeAlt = sample();
    key('AltLeft', 'keydown');
    await sleep(40);
    sendMouse(500);
    await sleep(180);
    res.altRight = sample();
    res.altRight.worldShift = round(dist(res.altRight.worldP, beforeAlt.worldP));
    res.altRight.worldQDot = round(qdot(res.altRight.worldQ, beforeAlt.worldQ), 8);
    res.altRight.localShift = round(dist(res.altRight.localP, beforeAlt.localP));
    res.altRight.screenDx = round(res.altRight.ndc[0] - beforeAlt.ndc[0]);
    res.altRight.screenShift = round(dist(res.altRight.ndc.slice(0, 2), beforeAlt.ndc.slice(0, 2)));
    res.altRight.bodyUnchanged = isl.yaw === 0;

    // Keep looking right, toward directly behind: the arm is still in exactly
    // the same world pose and its axe is now behind the camera, not on-screen.
    sendMouse(500); // head yaw ~ -2.2 rad
    await sleep(150);
    res.altFar = sample();
    res.altFar.worldShift = round(dist(res.altFar.worldP, beforeAlt.worldP));
    res.altFar.worldQDot = round(qdot(res.altFar.worldQ, beforeAlt.worldQ), 8);
    sendMouse(500); // saturate at -150 degrees
    await sleep(150);
    res.altBehind = sample();
    res.altBehind.worldShift = round(dist(res.altBehind.worldP, beforeAlt.worldP));
    res.altBehind.worldQDot = round(qdot(res.altBehind.worldQ, beforeAlt.worldQ), 8);
    res.altBehind.localZ = res.altBehind.localP[2];

    // Release: while the head eases back over 0.2 s the arm remains world-fixed
    // (so it slides back onto the screen with the returning head), then resumes
    // its normal camera-local pose once body and head align.
    key('AltLeft', 'keyup');
    await sleep(55);
    res.releaseMid = sample();
    res.releaseMid.worldShift = round(dist(res.releaseMid.worldP, beforeAlt.worldP));
    await sleep(320);
    res.afterRelease = sample();
    res.afterRelease.worldShift = round(dist(res.afterRelease.worldP, beforeAlt.worldP));
    res.afterRelease.localShift = round(dist(res.afterRelease.localP, beforeAlt.localP));
    res.afterRelease.rotShift = round(dist(res.afterRelease.localR, beforeAlt.localR));
    res.afterRelease.headBodyGap = round(Math.abs(res.afterRelease.headYaw - res.afterRelease.yaw), 6);
    return res;
  });

  if (process.env.SHOT) {
    await page.evaluate(async () => {
      const isl = window.__island;
      const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
      isl.setYaw(0); isl.setPitch(0.28);
      await sleep(180);
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'AltLeft' }));
      await sleep(50);
      document.dispatchEvent(new MouseEvent('mousemove', { movementX: 500 }));
      await sleep(220);
    });
    await page.screenshot({ path: path.join(__dirname, 'task2_alt_viewmodel.png') });
    await page.evaluate(async () => {
      document.dispatchEvent(new MouseEvent('mousemove', { movementX: 1000 }));
      await new Promise((res) => setTimeout(res, 220));
    });
    await page.screenshot({ path: path.join(__dirname, 'task2_alt_behind.png') });
    await page.evaluate(async () => {
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'AltLeft' }));
      await new Promise((res) => setTimeout(res, 380));
    });
  }

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  const n = r.normal, ar = r.altRight, af = r.altFar, ab = r.altBehind, rm = r.releaseMid, rr = r.afterRelease;
  const near = (v, t, tol) => Math.abs(v - t) <= tol;
  const checks = [
    ['at rest the camera-child viewmodel is at its default local pose',
      r.base.localP.every((v, i) => near(v, r.rest.p[i], 1e-4)) && r.base.localR.every((v, i) => near(v, r.rest.r[i], 1e-4))],
    ['normal mouse look turns body and head together', near(n.yaw, -1.1, 0.04) && near(n.headYaw, n.yaw, 1e-5) && near(n.camRot[1], n.yaw, 1e-4)],
    ['normal look keeps the viewmodel fixed relative to the camera screen once look-sway eases', r.normalLookSwaySettled === true && r.resetLookSwaySettled === true && n.localShift < 1e-4 && n.screenShift < 1e-3],
    ['normal look does move the held item in world space with the turning body', n.worldShift > 0.3],
    ['Alt look right changes head/camera yaw while body yaw stays fixed', ar.alt === true && ar.bodyUnchanged && near(ar.yaw, 0, 1e-6) && near(ar.headYaw, -1.1, 0.04) && near(ar.camRot[1], ar.headYaw, 1e-4)],
    ['Alt look right detaches the axe from its old screen position', ar.localShift > 0.3 && ar.screenShift > 0.5 && ar.screenDx < -0.4],
    ['Alt look right leaves the held item at the exact same world position', ar.worldShift < 3e-4],
    ['Alt look right leaves the held item at the exact same world orientation', ar.worldQDot > 0.999999],
    ['looking far right keeps the arm world-fixed while the axe leaves the view', af.worldShift < 3e-4 && af.worldQDot > 0.999999 && af.localP[2] > 0],
    ['at full 150-degree Alt look the body-fixed axe sits behind the camera', ab.worldShift < 3e-4 && ab.worldQDot > 0.999999 && ab.localZ > 0.1 && near(ab.headYaw, -2.618, 0.02)],
    ['during Alt release ease the held item stays world-fixed while the head returns', rm.alt === false && Math.abs(rm.headYaw - rm.yaw) > 0.3 && rm.worldShift < 3e-4],
    ['after the ease the head realigns and the axe resumes its normal local resting pose', rr.headBodyGap < 1e-5 && rr.localShift < 2e-4 && rr.rotShift < 2e-4 && rr.worldShift < 3e-4],
    ['no page errors', errs.length === 0],
  ];
  let failures = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failures++; }
  console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + ' (' + (checks.length - failures) + '/' + checks.length + ')');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
