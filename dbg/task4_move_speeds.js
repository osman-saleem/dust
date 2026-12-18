// Task 4 probe: walking is 80% of the previous 4.55 m/s (3.64 m/s), and
// sprinting is 30% faster than that resulting walk speed (4.732 m/s).
// Run: node dbg/task4_move_speeds.js   (expects http://localhost:8021 serving)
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
  await page.setViewport({ width: 1000, height: 650 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 60000 });

  const r = await page.evaluate(async () => {
    const isl = window.__island, K = isl.keys;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const round = (v, d = 3) => +v.toFixed(d);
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
    const hs = () => Math.hypot(isl.player.vel.x, isl.player.vel.z);
    const run = async (keys, ms) => {
      for (const k of Object.keys(K)) K[k] = false;
      const spot = flat();
      isl.warp(spot.x, spot.z);
      await sleep(180);
      for (const k of keys) K[k] = true;
      const samples = [];
      const t0 = performance.now();
      while (performance.now() - t0 < ms) {
        await sleep(25);
        samples.push(hs());
      }
      for (const k of keys) K[k] = false;
      const out = {
        speed: round(hs()), grounded: isl.onGround, sprinting: isl.sprintingNow,
        vx: round(isl.player.vel.x), vz: round(isl.player.vel.z),
        tailMax: round(Math.max(...samples.slice(-10))), tailMin: round(Math.min(...samples.slice(-10))),
      };
      await sleep(350);
      return out;
    };
    isl.inventory.setLocked(true);
    isl.setYaw(0); isl.setPitch(0);
    const res = { constants: { walk: isl.walkSpeed, run: isl.runSpeed, airMove: isl.airMove, airControl: isl.airControl } };
    res.walk = await run(['KeyW'], 900);
    res.sprint = await run(['KeyW', 'ShiftLeft'], 900);
    res.backward = await run(['KeyS'], 900);
    res.strafe = await run(['KeyD'], 900);
    res.sprintStrafe = await run(['KeyW', 'KeyD', 'ShiftLeft'], 900);
    return res;
  });

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  const OLD_WALK = 4.55, NEW_WALK = OLD_WALK * 0.8, NEW_RUN = NEW_WALK * 1.3;
  const near = (v, t, tol) => Math.abs(v - t) <= tol;
  const checks = [
    ['walking target is exactly 80% of the previous 4.55 m/s (3.64 m/s)', near(r.constants.walk, NEW_WALK, 1e-9)],
    ['sprinting target is exactly 30% faster than the new walking result (4.732 m/s)', near(r.constants.run, NEW_RUN, 1e-9)],
    ['measured grounded walking speed settles at 3.64 m/s', r.walk.grounded && r.walk.sprinting === false && near(r.walk.speed, NEW_WALK, 0.08)],
    ['measured grounded sprinting speed settles at 4.732 m/s', r.sprint.grounded && r.sprint.sprinting === true && near(r.sprint.speed, NEW_RUN, 0.08)],
    ['measured sprint is 1.30x measured walk (within sampling tolerance)', near(r.sprint.speed / r.walk.speed, 1.3, 0.03)],
    ['walking speed is measurably reduced from the old 4.55 m/s', r.walk.speed < OLD_WALK * 0.86],
    ['new sprint still exceeds the new walk speed but is far below the old 11 m/s', r.sprint.speed > r.walk.speed * 1.24 && r.sprint.speed < 5.5],
    ['walk tail holds steady at its target', near(r.walk.tailMin, NEW_WALK, 0.1) && near(r.walk.tailMax, NEW_WALK, 0.1)],
    ['sprint tail holds steady at its target', near(r.sprint.tailMin, NEW_RUN, 0.1) && near(r.sprint.tailMax, NEW_RUN, 0.1)],
    ['backward, strafe and sprint+strafe still use the resulting walk speed', near(r.backward.speed, NEW_WALK, 0.1) && near(r.strafe.speed, NEW_WALK, 0.1) && near(r.sprintStrafe.speed, NEW_WALK * Math.SQRT2, 0.15) && r.sprintStrafe.sprinting === false],
    ['no page errors', errs.length === 0],
  ];
  let failures = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failures++; }
  console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + ' (' + (checks.length - failures) + '/' + checks.length + ')');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
