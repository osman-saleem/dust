// Task 2 probe: sprinting is exactly 60% faster than walking speed.
// Run: node dbg/task2_sprint_speed.js   (expects http://localhost:8021 serving)
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const near = (a, b, tol) => typeof a === 'number' && Math.abs(a - b) <= tol;

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 900, height: 620 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.terrain', { timeout: 60000 });
  await new Promise((r) => setTimeout(r, 300));

  const r = await page.evaluate(() => {
    const isl = window.__island, K = isl.keys;
    for (const k in K) K[k] = false;
    isl.inventory.setLocked(true);
    // Find a flat collision-free patch away from the coast.
    const flat = () => {
      let best = null, bestVar = Infinity;
      for (let rad = 0; rad <= 400; rad += 8) {
        for (let k = 0; k < 32; k++) {
          const a = (k * Math.PI) / 16, x = Math.cos(a) * rad, z = Math.sin(a) * rad;
          let mn = Infinity, mx = -Infinity;
          for (let j = 0; j < 8; j++) {
            const aa = (j * Math.PI) / 4;
            const h = isl.sampleTerrain(x + Math.cos(aa) * 4, z + Math.sin(aa) * 4);
            mn = Math.min(mn, h); mx = Math.max(mx, h);
          }
          if (mx - mn <= 0.1) return { x, z };
          if (mx - mn < bestVar) { bestVar = mx - mn; best = { x, z }; }
        }
      }
      return best;
    };
    const spot = flat();
    const N = 60, dt = 1 / 60;
    const run = (codes) => {
      for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space']) K[k] = false;
      isl.setYaw(0); isl.setPitch(0);
      isl.warp(spot.x, spot.z);
      isl.tick(dt);
      for (const c of codes) K[c] = true;
      const samples = [];
      for (let i = 0; i < N; i++) {
        isl.tick(dt);
        if (i === 9 || i === 29 || i === N - 1) samples.push({ i, p: isl.player.pos.toArray(), speed: Math.hypot(isl.player.vel.x, isl.player.vel.z), sprint: isl.sprintingNow, onGround: isl.onGround });
      }
      for (const c of codes) K[c] = false;
      const zTravel = Math.abs(samples[2].p[2] - isl.sampleTerrain(spot.x, spot.z));
      return { speed: samples[2].speed, speed10: samples[0].speed, sprint: samples[2].sprint, samples, groundedAll: samples.every((s) => s.onGround), p: samples[2].p };
    };
    const walk = run(['KeyW']);
    const sprint = run(['KeyW', 'ShiftLeft']);
    const sprintR = run(['KeyW', 'ShiftRight']);
    const diag = run(['KeyW', 'KeyD', 'ShiftLeft']);
    const back = run(['KeyS', 'ShiftLeft']);
    const strafe = run(['KeyD', 'ShiftLeft']);
    return {
      constants: { walk: isl.walkSpeed, run: isl.runSpeed },
      walk, sprint, sprintR, diag, back, strafe,
      groundY: isl.sampleTerrain(spot.x, spot.z), spot,
    };
  });

  if (process.env.DEBUG) console.log(JSON.stringify({ walk: r.walk, sprint: r.sprint, sprintR: r.sprintR, diag: r.diag.sprint, back: r.back.sprint, strafe: r.strafe.sprint }, null, 1));
  let fails = 0;
  const check = (name, ok) => { if (!ok) fails++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name); };
  const C = r.constants, W = r.walk, S = r.sprint, SR = r.sprintR;
  if (process.env.DEBUG) console.log('parts', near(W.speed, C.walk, 1e-4), W.sprint, W.groundedAll, near(S.speed, C.run, 1e-4), S.speed - C.run, near(S.speed / W.speed, 1.6, 1e-5), S.sprint, S.groundedAll, SR.sprint, r.diag.sprint, r.back.sprint, r.strafe.sprint);
  console.log('measured: walk=' + W.speed.toFixed(6) + ' m/s, sprint=' + S.speed.toFixed(6) + ' m/s, ratio=' + (S.speed / W.speed).toFixed(9) + ', constants walk=' + C.walk + ' run=' + C.run);
  check('walk speed constant unchanged at 3.64 m/s', near(C.walk, 3.64, 1e-9));
  check('sprint speed constant is exactly 1.6x walk: 5.824 m/s (60% faster)', near(C.run, C.walk * 1.6, 1e-9) && near(C.run, 5.824, 1e-9));
  check('holding W alone walks at the 3.64 m/s walk target and never flags sprint', near(W.speed, C.walk, 2e-4) && W.sprint === false && W.groundedAll);
  check('holding ShiftLeft+W sprints at the new 5.824 m/s target, 60% faster than measured walking', near(S.speed, C.run, 2e-4) && near(S.speed / W.speed, 1.6, 1e-5) && S.sprint === true && S.groundedAll);
  check('holding ShiftRight+W gives the identical 1.6x sprint speed', near(SR.speed, S.speed, 1e-9) && SR.sprint === true && near(SR.speed / W.speed, 1.6, 1e-5));
  check('acceleration response is unchanged: after 10 ticks walk and sprint have the same early factor (1-(5/6)^10) and 1.6 ratio', near(W.speed10, C.walk * (1 - Math.pow(5 / 6, 10)), 1e-3) && near(S.speed10 / W.speed10, 1.6, 1e-6));
  check('diagonal Shift+W+D still does not sprint (no sprint diagonal/backward/strafe)', r.diag.sprint === false && r.back.sprint === false && r.strafe.sprint === false);
  check('no page errors', errs.length === 0);
  if (errs.length) console.log(errs.slice(0, 5));
  console.log(fails === 0 ? 'ALL PASS' : 'FAILED ' + fails);
  process.exitCode = fails ? 1 : 0;
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
