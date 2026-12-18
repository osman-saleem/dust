// Task 5 probe: camera-look sway translates the held viewmodel opposite to
// the camera's angular velocity, proportional up to the maximum at 90°/s, is
// smoothed on ramp-in/out, and returns exactly to its default pose at rest.
// Run: SHOT=1 node dbg/task5_look_sway.js   (expects http://localhost:8021 serving)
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

  // Expose the drive helper on the page so the optional screenshot section can
  // also use it while its rAF loop is still running.
  await page.evaluate(() => {
    window.__lookDrive = ({ degPerSec = 90, pitchDegPerSec = 0, frames = 48, onFrame = null } = {}) =>
      new Promise((resolve) => {
        const isl = window.__island;
        const yawRate = degPerSec * Math.PI / 180;
        const pitchRate = pitchDegPerSec * Math.PI / 180;
        const yaw0 = isl.yaw, pitch0 = isl.camera.rotation.x;
        const start = performance.now();
        // MouseEvent.movementX/Y are integer pixels. Keep the fractional
        // remainder so the average angular velocity is exactly the requested
        // request rate instead of being skewed by per-frame truncation.
        let remX = 0, remY = 0, last = 0, n = 0;
        function snap() {
          const s = isl.vmLookSway, g = isl.vmGroup;
          return {
            t: +(performance.now() - start).toFixed(1), yaw: isl.yaw, pitch: isl.camera.rotation.x,
            yawVel: s.yawVel, pitchVel: s.pitchVel, rawYawVel: s.rawYawVel, rawPitchVel: s.rawPitchVel,
            targetX: s.targetX, targetY: s.targetY, x: s.x, y: s.y,
            groupPos: g.position.toArray(), groupRot: g.rotation.toArray().slice(0, 3),
          };
        }
        function step(now) {
          if (n >= frames) { resolve({ samples: samples, end: snap() }); return; }
          const dt = last ? (now - last) / 1000 : 1 / 60;
          last = now;
          // Positive yawRate means a turn to the right: positive movementX
          // decreases yaw. Positive pitchRate means look up: negative
          // movementY increases pitch.
          remX += yawRate * dt / 0.0022;
          remY += -pitchRate * dt / 0.0022;
          const mx = Math.round(remX), my = Math.round(remY);
          remX -= mx; remY -= my;
          document.dispatchEvent(new MouseEvent('mousemove', { movementX: mx, movementY: my }));
          n++;
          requestAnimationFrame((t) => {
            const cur = snap();
            if (onFrame) onFrame(cur);
            samples.push(cur);
            step(t);
          });
        }
        const samples = [];
        requestAnimationFrame((t) => { last = t; step(t); });
      });
  });

  const r = await page.evaluate(async () => {
    const isl = window.__island, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const round = (v, d = 5) => +v.toFixed(d);
    const res = {};
    const snap = () => {
      const s = isl.vmLookSway, g = isl.vmGroup;
      return {
        yaw: round(isl.yaw), pitch: round(isl.camera.rotation.x), alt: isl.altHeld,
        yawVel: round(s.yawVel), pitchVel: round(s.pitchVel), rawYawVel: round(s.rawYawVel),
        targetX: round(s.targetX), targetY: round(s.targetY), x: round(s.x, 6), y: round(s.y, 6),
        maxX: s.maxX, maxY: s.maxY, ref: s.ref, velTau: s.velTau, offsetTau: s.offsetTau,
        groupPos: g.position.toArray().map((v) => round(v, 6)), groupRot: g.rotation.toArray().slice(0, 3).map((v) => round(v, 6)),
      };
    };
    const settle = async () => {
      for (let i = 0; i < 180; i++) {
        const s = isl.vmLookSway;
        if (s.x === 0 && s.y === 0 && s.yawVel === 0 && s.pitchVel === 0) return i * 16;
        await sleep(16);
      }
      return -1;
    };
    const reset = async () => {
      isl.setYaw(0); isl.setPitch(0);
      isl.keys['AltLeft'] = false; isl.keys['AltRight'] = false;
      await sleep(80); // let the next animation frame observe the reset
      return await settle();
    };
    const REST = [0.312, -0.085, -0.55], ROT = [0.13, -1.53, 0.075];
    isl.inventory.setLocked(true);
    isl.inventory.selectHotbar(0);
    isl.warp(0, 0);
    await sleep(650);
    res.rest = snap();
    res.restPosMatchesDefault = res.rest.groupPos.every((v, i) => Math.abs(v - REST[i]) < 1e-5) && res.rest.groupRot.every((v, i) => Math.abs(v - ROT[i]) < 1e-5);

    // ---- Right turn at 90°/s: full left translation = -maxX ---------------
    await reset();
    const right = await window.__lookDrive({ degPerSec: 90, frames: 50 });
    res.right90 = { end: snap(), first: right.samples[0], early: right.samples[1], mid: right.samples[12], quarter: right.samples[23] };
    res.right90.actualYawRate = round((right.end.yaw - 0) / ((right.samples[49].t - right.samples[0].t) / 1000), 4);
    // Smooth decay samples after releasing the turn input (no mouse events).
    const decay = [];
    for (let i = 0; i < 24; i++) { await sleep(16); decay.push(snap()); }
    res.right90.decay = decay.map((s) => ({ x: s.x, y: s.y, yawVel: s.yawVel, targetX: s.targetX }));
    res.right90.settledAfterMs = await settle();
    res.right90.stop = snap();

    // ---- Half speed 45°/s: half of maxX ------------------------------------
    await reset();
    const half = await window.__lookDrive({ degPerSec: 45, frames: 60 });
    res.right45 = { end: snap() };
    res.right45.actualYawRate = round(half.end.yaw / ((half.samples[59].t - half.samples[0].t) / 1000), 4);
    await settle();

    // ---- Left turn at 90°/s: equal and opposite right translation ---------
    await reset();
    const left = await window.__lookDrive({ degPerSec: -90, frames: 50 });
    res.left90 = { end: snap(), actualYawRate: round(left.end.yaw / ((left.samples[49].t - left.samples[0].t) / 1000), 4) };
    await settle();

    // ---- Faster than reference: clamped at maxX ---------------------------
    await reset();
    const fast = await window.__lookDrive({ degPerSec: 180, frames: 50 });
    res.right180 = { end: snap(), actualYawRate: round(fast.end.yaw / ((fast.samples[49].t - fast.samples[0].t) / 1000), 4) };
    await settle();

    // ---- Vertical pitch: opposite Y response, also clamped ----------------
    await reset();
    const up = await window.__lookDrive({ degPerSec: 0, pitchDegPerSec: 90, frames: 36 });
    res.up90 = { end: snap() };
    await reset();
    const down = await window.__lookDrive({ degPerSec: 0, pitchDegPerSec: -90, frames: 36 });
    res.down90 = { end: snap() };
    await reset();

    // ---- Alt free-look turns only the head: no body look-sway trigger ------
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'AltLeft' }));
    await sleep(60);
    const alt = await window.__lookDrive({ degPerSec: 90, frames: 36 });
    res.altLook = { end: snap(), headMoved: round(isl.headYaw, 3), stillAlt: isl.altHeld };
    document.dispatchEvent(new KeyboardEvent('keyup', { code: 'AltLeft' }));
    await sleep(350);
    res.altLook.afterRelease = snap();

    // ---- Return to rest: exact default transforms --------------------------
    await reset();
    res.finalRest = snap();
    res.finalRestMatchesDefault = Math.abs(res.finalRest.groupPos[0] - REST[0]) < 1e-5 && Math.abs(res.finalRest.groupPos[1] - REST[1]) < 1e-5 && Math.abs(res.finalRest.groupPos[2] - REST[2]) < 1e-5;
    return res;
  });

  if (process.env.SHOT) {
    await page.evaluate(async () => {
      const isl = window.__island, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
      isl.setYaw(0); isl.setPitch(0);
      for (let i = 0; i < 120 && (isl.vmLookSway.x !== 0 || isl.vmLookSway.y !== 0); i++) await sleep(16);
      await sleep(300);
    });
    await page.screenshot({ path: path.join(__dirname, 'task5_look_rest.png') });
    await page.evaluate(() => { window.__lookDrive({ degPerSec: 90, frames: 120 }); });
    await sleep(720); // well into a sustained right turn: viewmodel at max left sway
    await page.screenshot({ path: path.join(__dirname, 'task5_look_right_sway.png') });
    await sleep(1700); // let the fixed 120-frame drive finish before resetting
    await page.evaluate(async () => {
      const isl = window.__island;
      isl.setYaw(0); isl.setPitch(0);
      for (let i = 0; i < 200 && (isl.vmLookSway.x !== 0 || isl.vmLookSway.y !== 0); i++) await new Promise((r) => setTimeout(r, 16));
    });
  }

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  const R = r.right90.end, H = r.right45.end, L = r.left90.end, F = r.right180.end, U = r.up90.end, D = r.down90.end;
  const mx = r.rest.maxX, my = r.rest.maxY, ref = r.rest.ref;
  const near = (v, t, tol) => Math.abs(v - t) <= tol;
  // Ramp samples are chronological after each frame while movement is active.
  // (They are returned separately below via compact fields to keep output small.)
  const decay = r.right90.decay.map((s) => s.x);
  const decayMonotonic = decay.every((v, i) => i === 0 || Math.abs(v) <= Math.abs(decay[i - 1]) + 1e-7);
  const checks = [
    ['at rest the viewmodel is at its exact default pose with zero look sway', r.rest.x === 0 && r.rest.y === 0 && r.rest.yawVel === 0 && r.rest.targetX === 0 && r.restPosMatchesDefault],
    ['reference is 90°/s and maximum horizontal translation is a visible 0.075 m', near(ref, Math.PI / 2, 1e-9) && mx === 0.075],
    ['turning right at 90°/s drives negative (left) sway', R.yawVel < -ref * 0.9 && R.targetX < -mx * 0.95 && R.x < -mx * 0.9],
    ['right turn at 90°/s settles at the full max left translation X', near(R.x, -mx, 0.003) && near(R.targetX, -mx, 0.001) && near(R.groupPos[0], 0.312 - mx, 0.003)],
    ['measured yaw velocity during the right turn is ~ -90°/s', near(R.yawVel, -ref, 0.12) && r.right90.actualYawRate < -1.35],
    ['half-speed right turn 45°/s gives half the translation', H.yawVel < -0.65 && H.yawVel > -0.9 && near(H.x, -mx * 0.5, 0.004) && near(H.targetX, -mx * 0.5, 0.003)],
    ['horizontal sway is proportional to angular velocity from 45 to 90°/s', near(H.x / R.x, 0.5, 0.08) && near(H.yawVel / R.yawVel, 0.5, 0.06)],
    ['turning left at 90°/s gives equal and opposite positive (right) sway', L.yawVel > ref * 0.9 && near(L.x, mx, 0.003) && near(L.targetX, mx, 0.001) && near(L.groupPos[0], 0.312 + mx, 0.003)],
    ['turning faster (180°/s) clamps at the same maximum instead of overshooting', r.right180.actualYawRate < -2.8 && near(F.yawVel, -Math.PI, 0.25) && near(F.targetX, -mx, 1e-5) && near(F.x, -mx, 0.003) && F.x >= -mx - 1e-6],
    ['pitch up at 90°/s gives opposite downward maxY sway, pitch down gives upward', near(U.y, -my, 0.003) && near(U.groupPos[1], -0.085 - my, 0.003) && near(D.y, my, 0.003) && near(D.groupPos[1], -0.085 + my, 0.003)],
    ['horizontal ramp-in is gradual, not an instant snap (reaches full sway over several frames; tolerates rAF timing jitter)', r.right90.first && Math.abs(r.right90.first.x) < mx * 0.4 && Math.abs(r.right90.early.x) < mx * 0.6 && Math.abs(r.right90.mid.x) > Math.abs(r.right90.early.x) * 1.5 && Math.max(Math.abs(r.right90.mid.x), Math.abs(r.right90.quarter.x)) >= Math.abs(R.x) * 0.85],
    ['after camera stops the sway eases down monotonically and reaches zero', decayMonotonic && Math.abs(decay[Math.floor(decay.length / 2)]) < Math.abs(R.x) * 0.5 && Math.abs(decay[decay.length - 1]) < 0.004 && r.right90.stop.x === 0 && r.right90.stop.y === 0 && r.right90.settledAfterMs >= 0],
    ['stopping leaves the held item exactly in its default position and orientation', r.right90.stop.yawVel === 0 && r.right90.stop.targetX === 0 && r.right90.stop.groupPos.every((v, i) => Math.abs(v - [0.312, -0.085, -0.55][i]) < 1e-5) && r.right90.stop.groupRot.every((v, i) => Math.abs(v - [0.13, -1.53, 0.075][i]) < 1e-5)],
    ['Alt free-look moves the head but does not sway the body-held axe', r.altLook.stillAlt && r.altLook.end.alt === true && Math.abs(r.altLook.headMoved) > 0.8 && r.altLook.end.x === 0 && r.altLook.end.y === 0 && r.altLook.end.yawVel === 0],
    ['final rest pose is exactly restored to defaults', r.finalRestMatchesDefault && r.finalRest.x === 0 && r.finalRest.y === 0 && r.finalRest.targetX === 0 && r.finalRest.targetY === 0],
    ['no page errors', errs.length === 0],
  ];
  let failures = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failures++; }
  console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + ' (' + (checks.length - failures) + '/' + checks.length + ')');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
