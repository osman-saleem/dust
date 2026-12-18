// Task 1 probe: the held item sways while the player walks and switches to a
// quicker, stronger cadence when sprinting, returning smoothly to its rest
// pose when movement stops.
// Run: SHOT=1 node dbg/task1_held_sway.js   (expects http://localhost:8021 serving)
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
    const isl = window.__island, K = isl.keys;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const round = (v, d = 4) => +v.toFixed(d);
    const res = {};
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
    isl.setYaw(0);
    isl.setPitch(0);
    isl.inventory.selectHotbar(0);
    const spot = flat();
    isl.warp(spot.x, spot.z);
    await sleep(900); // let the raise animation and any residual sway settle
    const restPos = isl.vmGroup.position.toArray().map((v) => round(v));
    const restRot = isl.vmGroup.rotation.toArray().slice(0, 3).map((v) => round(v));
    const restSway = isl.vmSway;

    async function sample(label, ms, settleMs) {
      const t0 = performance.now(), p0 = isl.vmSway.phase;
      const xs = [], ys = [], rzs = [], phases = [];
      let pxMin = Infinity, pxMax = -Infinity, pyMin = Infinity, pyMax = -Infinity;
      let rzMin = Infinity, rzMax = -Infinity;
      while (performance.now() - t0 < ms) {
        xs.push(isl.vmSway.offset.x); ys.push(isl.vmSway.offset.y); rzs.push(isl.vmSway.offset.rz);
        phases.push(isl.vmSway.phase);
        pxMin = Math.min(pxMin, isl.vmGroup.position.x); pxMax = Math.max(pxMax, isl.vmGroup.position.x);
        pyMin = Math.min(pyMin, isl.vmGroup.position.y); pyMax = Math.max(pyMax, isl.vmGroup.position.y);
        rzMin = Math.min(rzMin, isl.vmGroup.rotation.z); rzMax = Math.max(rzMax, isl.vmGroup.rotation.z);
        await sleep(16);
      }
      const elapsed = (performance.now() - t0) / 1000;
      const sw = isl.vmSway;
      return {
        label, elapsed: round(elapsed, 3), speed: round(Math.hypot(isl.player.vel.x, isl.player.vel.z), 3),
        grounded: isl.onGround, sprinting: isl.sprintingNow,
        rate: round(sw.rate, 3), measuredRate: round((sw.phase - p0) / elapsed, 3),
        blendMin: round(sw.blend), blendMax: round(sw.blend), sprintMix: round(sw.sprintMix),
        offsetXRange: round(Math.max(...xs) - Math.min(...xs)), offsetYRange: round(Math.max(...ys) - Math.min(...ys)),
        offsetRZRange: round(Math.max(...rzs) - Math.min(...rzs)),
        offsetXPeak: round(Math.max(...xs.map(Math.abs))), offsetYPeak: round(Math.max(...ys.map(Math.abs))),
        groupXRange: round(pxMax - pxMin), groupYRange: round(pyMax - pyMin), groupRZRange: round(rzMax - rzMin),
        groupXPeak: round(Math.max(Math.abs(pxMin - restPos[0]), Math.abs(pxMax - restPos[0]))),
        groupYPeak: round(Math.max(Math.abs(pyMin - restPos[1]), Math.abs(pyMax - restPos[1]))),
        distinctXSigns: Math.min(...xs) < -0.002 && Math.max(...xs) > 0.002,
      };
    }

    // Walk straight ahead on flat ground.
    K['KeyW'] = true;
    await sleep(380);
    res.walk = await sample('walk', 760, 380);
    K['KeyW'] = false;
    await sleep(1200);
    const afterWalk = isl.vmSway;
    res.stopAfterWalk = { blend: round(afterWalk.blend), x: round(Math.abs(afterWalk.offset.x)), y: round(Math.abs(afterWalk.offset.y)) };
    res.groupsMatchRestAfterWalk = isl.vmGroup.position.toArray().every((v, i) => Math.abs(v - restPos[i]) < 2e-4) &&
      isl.vmGroup.rotation.toArray().slice(0, 3).every((v, i) => Math.abs(v - restRot[i]) < 2e-4);

    // Sprint forward: same movement, clearly faster cadence and bigger sway.
    K['KeyW'] = true; K['ShiftLeft'] = true;
    await sleep(500);
    res.sprint = await sample('sprint', 760, 500);
    K['KeyW'] = false; K['ShiftLeft'] = false;
    await sleep(1300);
    const afterSprint = isl.vmSway;
    res.stopAfterSprint = { blend: round(afterSprint.blend), x: round(Math.abs(afterSprint.offset.x)), y: round(Math.abs(afterSprint.offset.y)) };
    res.groupsMatchRestAfterSprint = isl.vmGroup.position.toArray().every((v, i) => Math.abs(v - restPos[i]) < 2e-4) &&
      isl.vmGroup.rotation.toArray().slice(0, 3).every((v, i) => Math.abs(v - restRot[i]) < 2e-4);

    // Strafing is movement too: sway must also play without a forward key.
    K['KeyD'] = true;
    await sleep(380);
    res.strafe = await sample('strafe', 650, 380);
    K['KeyD'] = false;
    await sleep(1200);

    res.restPos = restPos; res.restRot = restRot;
    res.constants = { walk: isl.walkSpeed, run: isl.runSpeed };
    res.restSway = { phase: round(restSway.phase), blend: round(restSway.blend), x: round(restSway.offset.x), y: round(restSway.offset.y) };
    res.restSettled = restSway.blend < 1e-3 && Math.abs(restSway.offset.x) < 1e-4 && Math.abs(restSway.offset.y) < 1e-4;
    return res;
  });

  if (process.env.SHOT) {
    await page.keyboard.down('w');
    await sleep(520);
    await page.waitForFunction('window.__island.vmSway.offset.x > 0.013', { timeout: 3000 }).catch(() => {});
    await page.screenshot({ path: path.join(__dirname, 'task1_sway_walk.png') });
    await page.keyboard.up('w');
    await sleep(1100);
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await sleep(650);
    await page.waitForFunction('window.__island.vmSway.offset.x > 0.022', { timeout: 3000 }).catch(() => {});
    await page.screenshot({ path: path.join(__dirname, 'task1_sway_sprint.png') });
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
  }

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  const w = r.walk, s = r.sprint, st = r.strafe;
  const near = (v, t, tol) => Math.abs(v - t) <= tol;
  const checks = [
    ['at rest the held item starts in its default pose with no sway', r.restSettled && near(r.restSway.x, 0, 1e-4) && near(r.restSway.y, 0, 1e-4)],
    ['walking on flat ground reaches the configured normal walking speed (3.64 m/s after task 4)', w && w.grounded && near(w.speed, r.constants.walk, 0.12)],
    ['walk sway blends in fully', w && w.blendMin > 0.97 && w.blendMax > 0.98 && w.sprintMix < 0.02],
    ['walk sway uses the walking cadence (~8.4 rad/s)', w && near(w.rate, 8.4, 0.15) && near(w.measuredRate, 8.4, 0.8)],
    ['walk sway visibly moves/rocks the held item in a side-to-side cycle', w && w.distinctXSigns && w.offsetXRange > 0.024 && w.offsetYRange > 0.016 && w.offsetRZRange > 0.035],
    ['the actual camera-child viewmodel receives the sway offsets', w && w.groupXRange > 0.024 && w.groupYRange > 0.016 && w.groupRZRange > 0.035],
    ['sway stops and the item returns exactly to its default pose', r.stopAfterWalk.blend === 0 && r.stopAfterWalk.x < 1e-4 && r.stopAfterWalk.y < 1e-4 && r.groupsMatchRestAfterWalk],
    ['sprinting reaches the configured run speed (4.732 m/s after task 4) and is flagged as sprinting', s && s.grounded && s.sprinting && near(s.speed, r.constants.run, 0.12)],
    ['sprint sway has a faster cadence than walking', s && near(s.rate, 13.6, 0.2) && s.rate > w.rate * 1.5 && s.measuredRate > w.measuredRate * 1.5],
    ['sprint sway uses the stronger sprint amplitude', s && s.offsetXRange > w.offsetXRange * 1.4 && s.offsetYRange > w.offsetYRange * 1.4 && s.offsetRZRange > w.offsetRZRange * 1.4 && s.groupXPeak > w.groupXPeak * 1.4],
    ['sprinting sway makes multiple visible cycles', s && s.sprintMix > 0.9 && s.offsetXRange > 0.05 && s.groupYRange > 0.035],
    ['sway also plays while strafing', st && st.blendMin > 0.97 && st.sprinting === false && st.offsetXRange > 0.024 && st.groupRZRange > 0.03],
    ['after sprinting the viewmodel again rests exactly at default', r.stopAfterSprint.blend === 0 && r.stopAfterSprint.x < 1e-4 && r.stopAfterSprint.y < 1e-4 && r.groupsMatchRestAfterSprint],
    ['no page errors', errs.length === 0],
  ];
  let failures = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failures++; }
  console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + ' (' + (checks.length - failures) + '/' + checks.length + ')');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
