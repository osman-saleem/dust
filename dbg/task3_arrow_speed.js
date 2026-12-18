// Task 3 probe: a really fired arrow starts at triple the previous 46 m/s speed.
// Run: node dbg/task3_arrow_speed.js   (expects http://localhost:8021 serving)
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

  const r = {};
  r.before = await page.evaluate(() => ({ speed: window.__island.arrowSpeed }));
  await page.mouse.click(640, 360); // real pointer lock + dismiss start overlay
  await sleep(350);
  await page.keyboard.press('Digit3');
  await sleep(350);
  await page.evaluate(() => {
    const isl = window.__island;
    isl.build.clearAll(); isl.build.exitBuild(); isl.warp(0, 0);
    isl.setYaw(0); isl.setPitch(1.35); // steep upward open-sky shot so the sample cannot hit terrain
  });
  await sleep(380);
  r.readyBefore = await page.evaluate(() => ({ vm: window.__island.vm, locked: !!document.pointerLockElement, bow: window.__island.bow }));

  await page.mouse.down({ button: 'right' });
  await page.waitForFunction('window.__island.bow.ready === true', { timeout: 5000 });
  await sleep(70);
  r.drawn = await page.evaluate(() => ({ bow: window.__island.bow, flying: window.__island.arrowProjectiles.length }));
  await page.mouse.down({ button: 'left' });

  r.launch = await page.evaluate(() => {
    const isl = window.__island, a = isl.arrowProjectiles[0];
    isl.camera.updateMatrixWorld(true);
    const dir = isl.camera.getWorldDirection(isl.camera.position.clone());
    if (!a) return { flying: isl.arrowProjectiles.length, bow: isl.bow };
    return {
      flying: isl.arrowProjectiles.length, shots: isl.bow.shots, ammo: isl.bow.ammo,
      speed: a.vel.length(), vel: a.vel.toArray(), tip: a.tip.toArray(), dir: dir.toArray(), speedConstant: isl.arrowSpeed,
      meshInScene: isl.scene.children.includes(a.mesh), age: a.age,
      dip: dir.clone().multiplyScalar(isl.arrowSpeed).distanceTo(a.vel),
    };
  });
  r.flight = await page.evaluate(() => new Promise((resolve) => {
    const isl = window.__island, out = [], t0 = performance.now();
    let n = 0;
    function step() {
      const a = isl.arrowProjectiles[0];
      if (a) out.push({ t: +(performance.now() - t0).toFixed(2), speed: a.vel.length(), vel: a.vel.toArray(), tip: a.tip.toArray(), age: a.age });
      if (++n < 9) requestAnimationFrame(step); else resolve(out);
    }
    requestAnimationFrame(step);
  }));
  await page.mouse.up({ button: 'left' });
  await page.mouse.up({ button: 'right' });
  await sleep(80);

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  const L = r.launch, F = r.flight;
  const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
  const vlen = (v) => Math.hypot(...v);
  const near = (a, b, tol) => Math.abs(a - b) <= tol;
  const unitDot = L.vel && L.dir ? dot(L.vel.map((x) => x / vlen(L.vel)), L.dir) : 0;
  const first = F[0] || {};
  const checks = [
    ['configured arrow muzzle speed is now 138 m/s (3 x previous 46 m/s)', r.before.speed === 138],
    ['real RMB draw + LMB fires exactly one world-space projectile and consumes one arrow', r.readyBefore.vm === 'bow' && r.readyBefore.locked && r.drawn.bow.ready && r.drawn.bow.chambered === 1 && r.drawn.bow.ammo === 39 && r.drawn.flying === 0 && L.flying === 1 && L.shots === 1 && L.ammo === 39 && L.meshInScene],
    ['the freshly fired arrow velocity magnitude is 138 m/s (within one gravity frame of launch)', L.speed >= 137.0 && L.speed <= 138.0001],
    ['launch velocity points along the camera aim and is the configured speed before gravity', near(L.dip, 0, 0.35) && unitDot > 0.99998],
    ['subsequent animation frames keep the fast flight velocity (about 138 m/s, not the old 46)', F.length >= 5 && first.speed >= 136.5 && first.speed <= 138.01 && F.every((s) => s.speed >= 134 && s.speed <= 138.01)],
    ['the arrow visibly advances through the world at the new fast speed', F.length >= 5 && F.every((s, i) => i === 0 || s.tip[1] > F[i - 1].tip[1] + 0.3)],
    ['no page errors', errs.length === 0],
  ];
  let failures = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failures++; }
  console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + ' (' + (checks.length - failures) + '/' + checks.length + ')');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
