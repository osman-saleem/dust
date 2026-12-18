// Task 7 probe: firing an arrow no longer snaps the bow viewmodel from aim to
// rest; it eases smoothly from the aimed pose back to the lowered resting pose.
// Run: SHOT=1 node dbg/task7_bow_return_smooth.js   (expects http://localhost:8021 serving)
const path = require('path');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;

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
  await page.waitForFunction('window.__island && window.__island.bow && window.__island.vmBowRest', { timeout: 60000 });
  await sleep(300);

  const r = {};
  r.config = await page.evaluate(() => ({ rest: window.__island.vmBowRest, aim: window.__island.vmBowAim, returnTime: window.__island.bow.returnTime }));
  await page.mouse.click(640, 360);
  await sleep(400);
  await page.keyboard.press('Digit3');
  await sleep(900);
  await page.evaluate(() => { const isl = window.__island; isl.build.clearAll(); isl.build.exitBuild(); isl.warp(0, 0); isl.setYaw(0); isl.setPitch(1.15); });
  await sleep(700);
  r.restBefore = await page.evaluate(() => { const isl = window.__island, g = isl.vmGroup; return { pos: g.position.toArray(), rot: g.rotation.toArray().slice(0, 3), bow: isl.bow, sway: isl.vmSway.offset, look: { x: isl.vmLookSway.x, y: isl.vmLookSway.y } }; });

  await page.mouse.down({ button: 'right' });
  await page.waitForFunction('window.__island.bow.ready === true', { timeout: 5000 });
  await sleep(90);
  r.aimBefore = await page.evaluate(() => { const isl = window.__island, g = isl.vmGroup; return { pos: g.position.toArray(), rot: g.rotation.toArray().slice(0, 3), bow: isl.bow, arrowVisible: !!(isl.bowArrowView && isl.bowArrowView.visible), tip: isl.bowTipNdc, nockZ: isl.vmGroup.children[0].userData.bow.nockLocal.z }; });
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task7_bow_aim_before_shot.png') });

  // Sample the real rendered pose every animation frame around the real LMB shot.
  await page.evaluate(() => {
    const isl = window.__island, g = isl.vmGroup;
    const T = window.__t7 = { samples: [], t0: performance.now(), eT: null };
    T.onDown = (e) => { if (e.button === 0 && isl.bow.ready) T.eT = performance.now() - T.t0; };
    window.addEventListener('mousedown', T.onDown, true);
    const tick = () => {
      const now = performance.now(), bow = isl.bow;
      T.samples.push({ t: now - T.t0, pos: g.position.toArray(), rot: g.rotation.toArray().slice(0, 3), returnT: bow.returnT, drawing: bow.drawing, ready: bow.ready, shots: bow.shots, chambered: bow.chambered, ammo: bow.ammo, arrows: isl.arrowProjectiles.length, arrowVisible: !!(isl.bowArrowView && isl.bowArrowView.visible), nockZ: g.children[0].userData.bow.nockLocal.z });
      if (now - T.t0 < 1500) T.raf = requestAnimationFrame(tick);
    };
    T.raf = requestAnimationFrame(tick);
  });
  // The fresh headless page can receive the next Puppeteer command before its
  // first animation frame. Wait for actual pre-shot rendered samples here:
  // the assertion below requires them, and relying on protocol timing made a
  // valid held aim intermittently see pre=[] and fail for having no frame.
  await page.waitForFunction(() => window.__t7 && window.__t7.samples.length >= 2, { timeout: 1500 });
  await page.mouse.down({ button: 'left' });
  await sleep(35);
  await page.mouse.up({ button: 'left' });
  await page.waitForFunction('window.__island.bow.shots === 1 && window.__island.bow.returnT === 0', { timeout: 4000 });
  await sleep(240);
  r.afterShot = await page.evaluate(() => {
    const isl = window.__island, g = isl.vmGroup, T = window.__t7;
    cancelAnimationFrame(T.raf); window.removeEventListener('mousedown', T.onDown, true);
    return { eT: T.eT, samples: T.samples, final: { pos: g.position.toArray(), rot: g.rotation.toArray().slice(0, 3), bow: isl.bow, arrowVisible: !!(isl.bowArrowView && isl.bowArrowView.visible), arrowProjectiles: isl.arrowProjectiles.length } };
  });
  await page.mouse.up({ button: 'right' });
  await sleep(120);
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task7_bow_returned_rest.png') });

  // Early release (no shot) uses the same smooth return from its partial raise.
  // Run before opening any extra screenshot page so the main page keeps focus
  // and its real pointer lock.
  await page.mouse.down({ button: 'right' });
  await sleep(430);
  r.beforeEarlyRelease = await page.evaluate(() => { const isl = window.__island, g = isl.vmGroup; return { pos: g.position.toArray(), rot: g.rotation.toArray().slice(0, 3), bow: isl.bow }; });
  await page.evaluate(() => {
    const isl = window.__island, g = isl.vmGroup;
    const T = window.__t7b = { samples: [], t0: performance.now(), eT: null };
    T.onUp = (e) => { if (e.button === 2) T.eT = performance.now() - T.t0; };
    window.addEventListener('mouseup', T.onUp, true);
    const tick = () => {
      const now = performance.now(), bow = isl.bow;
      T.samples.push({ t: now - T.t0, pos: g.position.toArray(), returnT: bow.returnT, drawing: bow.drawing, ready: bow.ready, shots: bow.shots });
      if (now - T.t0 < 1100) T.raf = requestAnimationFrame(tick);
    };
    T.raf = requestAnimationFrame(tick);
  });
  await page.mouse.up({ button: 'right' });
  await sleep(720);
  r.earlyReturn = await page.evaluate(() => { const T = window.__t7b; cancelAnimationFrame(T.raf); window.removeEventListener('mouseup', T.onUp, true); return { eT: T.eT, samples: T.samples, bow: window.__island.bow }; });

  // A fresh page for the mid-lowering visual: real shot, screenshot ~0.13 s later.
  if (process.env.SHOT) {
    const sp = await browser.newPage();
    await sp.setViewport({ width: 1280, height: 720 });
    await sp.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await sp.waitForFunction('window.__island && window.__island.bow && window.__island.vmBowRest', { timeout: 60000 });
    await sleep(300);
    await sp.mouse.click(640, 360); await sleep(380);
    await sp.keyboard.press('Digit3'); await sleep(900);
    await sp.evaluate(() => { const isl = window.__island; isl.warp(0, 0); isl.setYaw(0); isl.setPitch(1.15); });
    await sleep(650);
    await sp.mouse.down({ button: 'right' });
    await sp.waitForFunction('window.__island.bow.ready === true', { timeout: 5000 });
    await sleep(80);
    await sp.mouse.down({ button: 'left' }); await sleep(15); await sp.mouse.up({ button: 'left' });
    await sleep(125);
    r.midShot = await sp.evaluate(() => ({ pos: window.__island.vmGroup.position.toArray(), rot: window.__island.vmGroup.rotation.toArray().slice(0, 3), bow: window.__island.bow }));
    await sp.screenshot({ path: path.join(__dirname, 'task7_bow_returning.png') });
    await sp.mouse.up({ button: 'right' });
    await sp.close();
  }

  const R = r.restBefore, A = r.aimBefore, S = r.afterShot.samples, eT = r.afterShot.eT;
  const frac = (s) => (R.pos[0] - s.pos[0]) / (R.pos[0] - A.pos[0]);
  const smooth = (x) => x * x * (3 - 2 * x);
  const pre = S.filter((s) => s.t < eT), post = S.filter((s) => s.t >= eT);
  const after = post.filter((s) => s.shots === 1);
  const fx = after.map((s) => frac(s));
  const first = after[0], done = after.find((s) => s.returnT === 0);
  const intermediate = after.filter((s) => frac(s) > 0.03 && frac(s) < 0.97);
  const distinctInter = [...new Set(intermediate.map((s) => +frac(s).toFixed(5)))];
  const duration = done ? (done.t - eT) / 1000 : NaN;
  const monotonic = fx.every((v, i) => i === 0 || v <= fx[i - 1] + 1e-9);
  const curveErr = Math.max(...after.map((s) => Math.abs(frac(s) - smooth(s.returnT))));
  const rotErr = Math.max(...after.map((s) => Math.abs((R.rot[0] - s.rot[0]) / (R.rot[0] - A.rot[0]) - frac(s))));
  const early = r.earlyReturn.samples, earlyAfter = early.filter((s) => s.t >= r.earlyReturn.eT && s.drawing === false);
  const earlyFx = earlyAfter.map((s) => frac(s));
  const earlyFirst = earlyAfter[0], earlyDone = earlyAfter.find((s) => s.returnT === 0);
  const earlyInter = [...new Set(earlyAfter.filter((s) => frac(s) > 0.02 && frac(s) < 0.97).map((s) => +frac(s).toFixed(4)))];

  console.log(JSON.stringify({ config: r.config, restBefore: R, aimBefore: A, eT, afterShot: { firstPostShot: first, sampleEveryNth: after.filter((_, i) => i % 3 === 0).map((s) => ({ t: Math.round(s.t), returnT: +s.returnT.toFixed(3), fx: +frac(s).toFixed(3), x: +s.pos[0].toFixed(4) })), final: r.afterShot.final, doneT: done && done.t }, early: { before: r.beforeEarlyRelease, eT: r.earlyReturn.eT, first: earlyFirst, done: earlyDone, samples: earlyAfter.length, bow: r.earlyReturn.bow }, midShot: r.midShot || null }, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  const F = r.afterShot.final;
  const restExact = (pos, rot) => near(pos[0], R.pos[0], 1e-5) && near(pos[1], R.pos[1], 1e-5) && near(pos[2], R.pos[2], 1e-5) && near(rot[0], R.rot[0], 1e-5) && near(rot[1], R.rot[1], 1e-5) && near(rot[2], R.rot[2], 1e-5);
  const checks = [
    ['smooth return duration is configured (0.35 s) and freshly at rest before drawing', r.config.returnTime === 0.35 && R.bow.returnT === 0 && restExact(R.pos, R.rot) && near(R.look.x, 0, 1e-5) && near(R.look.y, 0, 1e-5)],
    ['real RMB pull reaches the aimed pose: position and rotation at full aim, visible nocked arrow, string pulled', A.bow.ready && A.bow.drawing && near(A.pos[0], 0.065, 1e-4) && near(A.pos[1], -0.235, 1e-4) && near(A.pos[2], -0.56, 1e-4) && near(A.rot[0], 0.10, 1e-4) && near(A.rot[1], -0.12, 1e-4) && near(A.rot[2], -0.52, 1e-4) && A.arrowVisible && A.tip && Math.hypot(A.tip.x, A.tip.y) < 1e-7 && A.nockZ > 0.3],
    ['pre-shot frames are still at the aimed pose (nothing moved before the trigger)', pre.length >= 1 && pre.every((s) => s.shots === 0 && s.ready && near(frac(s), 1, 1e-4))],
    ['real LMB shot fires one real arrow and immediately enters the smooth lowering state (not instant rest)', r.afterShot.eT != null && after.length >= 10 && first && first.t - eT <= 30 && first.shots === 1 && first.chambered === 0 && first.ammo === 39 && first.arrows === 1 && first.returnT > 0.8 && frac(first) > 0.96 && first.drawing === false && !first.arrowVisible],
    ['every rendered post-shot frame lies on the continuous aim→rest interpolation: fraction toward aim equals smoothstep(returnT), not a jump', curveErr < 2e-4 && rotErr < 2e-4],
    ['pose travels through many intermediate positions and decreases monotonically from aim toward rest', intermediate.length >= 8 && distinctInter.length >= 8 && monotonic && first && frac(first) > 0.97 && frac(after[after.length - 1]) < 0.001],
    ['return is gradual and finishes in about 0.35 s (measured trigger to first at-rest frame)', done && duration >= 0.335 && duration <= 0.40 && done.t - eT > 300],
    ['after return finishes, bow is exactly at the lowered resting pose with zero residual and no arrow overlay', F.bow.returnT === 0 && restExact(F.pos, F.rot) && near(F.pos[1], -0.25, 1e-5) && !F.arrowVisible && F.bow.drawing === false && F.bow.ready === false && F.bow.shots === 1 && F.bow.chambered === 0 && F.bow.ammo === 39],
    ['early RMB release (without firing) also returns gradually from its partial raise through multiple intermediate poses to rest', r.beforeEarlyRelease.bow.drawing && frac(r.beforeEarlyRelease) > 0.08 && earlyFirst && earlyFirst.returnT > 0.1 && frac(earlyFirst) > 0.08 && earlyInter.length >= 4 && earlyDone && earlyFx.every((v, i) => i === 0 || v <= earlyFx[i - 1] + 1e-9) && r.earlyReturn.bow.shots === 1 && r.earlyReturn.bow.chambered === 1 && r.earlyReturn.bow.ammo === 38 && r.earlyReturn.bow.returnT === 0 && restExact(earlyDone.pos, [R.rot[0], R.rot[1], R.rot[2]])],
    ['no page errors', errs.length === 0],
  ];
  let failures = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failures++; }
  console.log('TIMING shotReturn=' + (duration * 1000).toFixed(1) + 'ms intermediatePoses=' + distinctInter.length + ' maxCurveErr=' + curveErr.toExponential(2) + ' maxRotErr=' + rotErr.toExponential(2));
  console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + ' (' + (checks.length - failures) + '/' + checks.length + ')');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
