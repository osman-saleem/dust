// Task 1 probe: a sprint jump keeps horizontal momentum; WASD still gives a
// small mid-air steering influence instead of acting as a low-speed drag.
// Run: node dbg/task1_sprint_jump.js   (expects http://localhost:8021 serving)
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
    const K = isl.keys;
    const allKeys = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space', 'AltLeft'];
    const clear = () => { for (const k of allKeys) K[k] = false; };
    const speed = () => Math.hypot(isl.player.vel.x, isl.player.vel.z);
    const round = (v) => +v.toFixed(3);
    const res = {};

    // Prefer a wide, level patch clear of colliders so a sprint jump stays in
    // free flight for the measurements.
    const flat = () => {
      let best = null, bestVar = Infinity;
      for (let rad = 0; rad <= 400; rad += 8) {
        for (let k = 0; k < 32; k++) {
          const a = (k * Math.PI) / 16;
          const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
          let mn = Infinity, mx = -Infinity;
          for (let j = 0; j < 16; j++) {
            const aa = (j * Math.PI) / 8;
            const rr = j < 8 ? 4 : 10;
            const hh = isl.sampleTerrain(x + Math.cos(aa) * rr, z + Math.sin(aa) * rr);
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
    isl.setYaw(0);
    const spot = flat();

    const reset = async () => {
      clear();
      isl.warp(spot.x, spot.z);
      await sleep(160);
    };
    const jumpFromGround = async () => {
      K['Space'] = true;
      const t0 = performance.now();
      while (isl.onGround && performance.now() - t0 < 1000) await sleep(5);
      K['Space'] = false;
      return !isl.onGround;
    };

    // A) Sprint, jump, and keep holding W+Shift through the flight.
    await reset();
    K['KeyW'] = true; K['ShiftLeft'] = true;
    await sleep(650);
    res.sprintGroundSpeed = round(speed());
    res.takeoff = await jumpFromGround();
    res.speedJustAfterTakeoff = round(speed());
    await sleep(140);
    res.air140 = { speed: round(speed()), grounded: isl.onGround, y: round(isl.player.pos.y) };
    await sleep(160);
    res.air300 = { speed: round(speed()), grounded: isl.onGround, y: round(isl.player.pos.y) };
    res.velAir300 = { x: round(isl.player.vel.x), z: round(isl.player.vel.z) };
    clear();
    await sleep(800);
    res.landed;

    // B) Sprint, jump, release all inputs: pure ballistic horizontal inertia.
    await reset();
    K['KeyW'] = true; K['ShiftLeft'] = true;
    await sleep(650);
    const takeoffB = speed();
    const jumpB = await jumpFromGround();
    clear();
    const vx0 = isl.player.vel.x, vz0 = isl.player.vel.z;
    await sleep(280);
    res.noInput = {
      takeoff: round(takeoffB), jump: jumpB,
      before: { vx: round(vx0), vz: round(vz0) },
      after: { vx: round(isl.player.vel.x), vz: round(isl.player.vel.z) },
      speed: round(speed()), grounded: isl.onGround,
    };
    await sleep(800);

    // C) Stationary jump, then hold W mid-air: the old small (20%) air input
    // still works from rest and reaches roughly 1/5 walking speed.
    await reset();
    res.takeoffC = await jumpFromGround();
    await sleep(50);
    K['KeyW'] = true;
    await sleep(320);
    res.airFromRest = { speed: round(speed()), grounded: isl.onGround };
    clear();
    await sleep(800);

    // D) Sprint jump, release W+Shift and hold A mid-air: momentum stays,
    // while a small sideways velocity is added by WASD steering.
    await reset();
    K['KeyW'] = true; K['ShiftLeft'] = true;
    await sleep(650);
    const takeoffD = speed();
    const jumpD = await jumpFromGround();
    clear();
    K['KeyA'] = true;
    await sleep(280);
    res.airSteer = {
      takeoff: round(takeoffD), jump: jumpD,
      vx: round(isl.player.vel.x), vz: round(isl.player.vel.z),
      speed: round(speed()), grounded: isl.onGround,
    };
    clear();
    await sleep(800);

    // E) Grounded acceleration is unchanged: after landing, W+Shift returns
    // to sprint speed (air control must not have altered ground movement).
    await reset();
    K['KeyW'] = true; K['ShiftLeft'] = true;
    await sleep(650);
    res.groundStillSprints = round(speed());
    clear();
    await sleep(500);
    return res;
  });

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));

  const near = (v, t, tol) => v !== undefined && v >= t - tol && v <= t + tol;
  const speedA = r.air300 && r.air300.speed;
  const checks = [
    ['ground sprint still reaches ~11 m/s', near(r.sprintGroundSpeed, 11, 0.7) && near(r.groundStillSprints, 11, 0.7)],
    ['Space takes off into the air', r.takeoff === true && r.air300 && r.air300.grounded === false],
    ['holding W+Shift through a jump keeps ~sprint horizontal speed at 140 ms', r.air140 && r.air140.grounded === false && r.air140.speed >= 0.94 * r.speedJustAfterTakeoff],
    ['momentum is still kept near the jump apex (300 ms)', speedA >= 0.94 * r.speedJustAfterTakeoff],
    ['forward flight stays forward (-Z at yaw 0), not slowed toward the old 2.2 air target', r.velAir300 && Math.abs(r.velAir300.x) < 0.8 && r.velAir300.z < -10],
    ['with no input, sprint horizontal velocity is preserved in mid-air',
      r.noInput && r.noInput.jump && r.noInput.grounded === false && Math.hypot(r.noInput.after.vx, r.noInput.after.vz) >= 0.97 * r.noInput.takeoff],
    ['W still gives a slight (~0.91 m/s) air influence from rest',
      r.takeoffC === true && r.airFromRest && r.airFromRest.grounded === false && r.airFromRest.speed > 0.55 && r.airFromRest.speed <= 1.15],
    ['A mid-air adds only small sideways velocity while carrying sprint momentum',
      r.airSteer && r.airSteer.jump && r.airSteer.grounded === false && Math.abs(r.airSteer.vx) > 0.35 && Math.abs(r.airSteer.vx) <= 1.15 && r.airSteer.vz < -10 && r.airSteer.speed < 12.2],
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
