// Task 6 probe: real axe and pickaxe swings lunge the whole tool from the
// rest/wind-up pose through screen centre on the hit frame, with the toolhead
// on the crosshair, impact hit-stop/scale pop, follow-through and elastic
// recovery. Run: node dbg/task6_hit_animation.js (expects http://localhost:8021 serving)
const puppeteer = require('./virtual_input');
const { grantLegacyKit } = require('./probe_kit');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = (process.env.BASE_URL || 'http://localhost:8021') + '/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;
const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.swingPoseAt && window.__island.swingCfg', { timeout: 60000 });
  await sleep(300);
  // Base-game handoff: fresh joins are Rock+Torch only. Restore the historical
  // starter kit as an explicit fixture (key 1 = axe, key 5 = pickaxe).
  await grantLegacyKit(page);
  await page.mouse.click(640, 360); await sleep(450);
  await page.evaluate(() => {
    const isl = window.__island; isl.setDayTime(0.33); isl.warp(0, -8); isl.setYaw(0); isl.setPitch(-0.05);
    window.__swingSamples = []; window.__sampleOn = false; window.__toolTag = '';
    let prevT = -1;
    const tick = () => {
      const isl = window.__island, st = isl.swingState;
      if (window.__sampleOn && st.t >= 0) {
        const g = isl.vmGroup, cam = isl.camera;
        g.updateMatrixWorld(true); cam.updateMatrixWorld(true);
        const head = g.getWorldPosition(cam.position.clone()).project(cam).toArray();
        window.__swingSamples.push({ tag: window.__toolTag, t: st.t, tool: st.tool, pos: g.position.toArray(), rot: g.rotation.toArray().slice(0, 3), scale: g.scale.toArray(),
          head, sparks: isl.sparkStats.events, cooldown: st.cooldown, cfg: isl.swingCfg[st.tool] });
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await sleep(250);
  const readRest = () => page.evaluate(() => { const isl = window.__island, g = isl.vmGroup; g.updateMatrixWorld(true); isl.camera.updateMatrixWorld(true); return { vm: isl.vm, pos: g.position.toArray(), rot: g.rotation.toArray().slice(0, 3), scale: g.scale.toArray(), head: g.getWorldPosition(isl.camera.position.clone()).project(isl.camera).toArray() }; });
  const runTool = async (tool, key) => {
    await page.keyboard.press(key);
    await sleep(650);
    const rest = await readRest();
    await page.evaluate((tool) => { window.__swingSamples = []; window.__toolTag = tool; window.__sampleOn = true; }, tool);
    await page.mouse.down({ button: 'left' }); await sleep(28); await page.mouse.up({ button: 'left' });
    await page.waitForFunction('window.__swingSamples.length > 8 && window.__island.swingState.t < 0', { timeout: 6000 });
    await page.evaluate(() => { window.__sampleOn = false; });
    await sleep(450);
    const after = await readRest();
    const samples = await page.evaluate(() => window.__swingSamples);
    return { tool, rest, after, samples, cfg: samples[0].cfg };
  };
  // Let the first raise settle completely and run real single-click swings.
  const axe = await runTool('axe', 'Digit1');
  await page.waitForFunction('window.__island.swingState.cooldown === 0', { timeout: 4000 });
  const pick = await runTool('pickaxe', 'Digit5');

  let fails = 0;
  const check = (name, ok) => { if (!ok) fails++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name); };
  const analyze = (R) => {
    const S = R.samples, cfg = R.cfg;
    const hitIdx = S.findIndex((s) => s.t >= cfg.impact);
    const hit = S[hitIdx];
    // Wind-up peak: furthest right sample before the hit.
    let wind = S[0]; for (let i = 0; i < hitIdx; i++) if (S[i].head[0] > wind.head[0]) wind = S[i];
    // Follow-through: lowest-left sample after the hit.
    let follow = hit; for (let i = hitIdx; i < S.length; i++) if (S[i].head[1] < follow.head[1] && S[i].head[0] < 0) follow = S[i];
    // Frame nearest the exact hit pose (smallest distance to screen centre).
    let closest = S[0]; for (const s of S) if (dist2(s.head, [0, 0]) < dist2(closest.head, [0, 0])) closest = s;
    const hitWindow = S.filter((s) => s.t >= cfg.impact - 0.055 && s.t <= cfg.impact + 0.060);
    const nearRestEnd = S[S.length - 1];
    return { hitIdx, hit, wind, follow, closest, hitWindow, nearRestEnd, n: S.length };
  };
  const summary = {};
  for (const R of [axe, pick]) {
    const A = analyze(R), tool = R.tool, S = R.samples, cfg = R.cfg;
    summary[tool] = { samples: S.length, restNdc: R.rest.head.map((v) => +v.toFixed(3)), windupNdc: A.wind.head.map((v) => +v.toFixed(3)), hitFrameT: +A.hit.t.toFixed(4), hitNdc: A.hit.head.map((v) => +v.toFixed(4)), hitPos: A.hit.pos.map((v) => +v.toFixed(4)), hitScale: +A.hit.scale[0].toFixed(3), closestNdc: A.closest.head.map((v) => +v.toFixed(4)), followNdc: A.follow.head.map((v) => +v.toFixed(3)), followT: +A.follow.t.toFixed(3), afterSwing: R.after };
    console.log(tool + ': ' + JSON.stringify(summary[tool]));
    check(tool + ': real click plays one full swing to completion; rest head starts well off-centre on the right', R.rest.vm === tool && R.rest.head[0] > 0.35 && R.rest.head[1] < -0.1 && S.length >= 12 && S.every((s) => s.tool === tool));
    check(tool + ': early anticipation cocks the tool up and further right (windup head NDC right/up) and squashes slightly', A.wind.head[0] > 0.58 && A.wind.head[1] > 0.25 && A.wind.pos[0] > R.rest.pos[0] + 0.05 && A.wind.pos[1] > R.rest.pos[1] + 0.12 && A.wind.scale[0] < 0.99 && A.wind.t < cfg.impact);
    check(tool + ': on the actual hit frame (first frame swing time reaches impact ' + cfg.impact + ') the toolhead is on the crosshair: NDC distance ' + dist2(A.hit.head, [0, 0]).toFixed(3) + ' (<0.12), near centre and closer to camera than rest', dist2(A.hit.head, [0, 0]) < 0.12 && Math.abs(A.hit.head[0]) < 0.09 && Math.abs(A.hit.head[1]) < 0.1 && A.hit.pos[2] > R.rest.pos[2] + 0.05 && A.hit.pos[2] < -0.40 && A.hit.scale[0] > 1.08);
    check(tool + ': the approaching frames just before and the short hit-stop just after impact all keep the head near screen centre (<0.16 NDC)', A.hitWindow.length >= 2 && A.hitWindow.every((s) => dist2(s.head, [0, 0]) < 0.16) && A.hitWindow.some((s) => s.t < cfg.impact) && A.hitWindow.some((s) => s.t > cfg.impact) && A.hitWindow.every((s) => s.pos[2] > -0.50));
    const strikeMs = (A.hit.t - A.wind.t) * cfg.duration * 1000;
    check(tool + ': strike is snappy — from the cocked windup peak to the hit frame takes ' + strikeMs.toFixed(0) + ' ms (<175 ms), moving the head from NDC x ' + A.wind.head[0].toFixed(2) + ' to ' + A.hit.head[0].toFixed(2) + ' while the total swing lasts ' + cfg.duration + ' s', strikeMs > 25 && strikeMs < 175 && A.wind.head[0] > 0.58 && Math.abs(A.hit.head[0]) < 0.09);
    check(tool + ': follow-through carries the tool past the target down-left (head NDC y < -0.15, x < -0.09), then elastic recovery returns through near-rest', A.follow.t > A.hit.t && A.follow.head[1] < -0.15 && A.follow.head[0] < -0.09 && A.follow.pos[2] < -0.40 && A.follow.pos[2] > -0.58 && A.nearRestEnd.pos[0] > 0.2 && dist2(A.nearRestEnd.head, R.rest.head) < 0.15);
    check(tool + ': after the swing vmGroup returns exactly to its resting carried pose and normal scale', R.after.vm === tool && R.after.pos.every((v, i) => near(v, R.rest.pos[i], 1e-6)) && R.after.rot.every((v, i) => near(v, R.rest.rot[i], 1e-6)) && R.after.scale.every((v) => near(v, 1, 1e-6)) && dist2(R.after.head, R.rest.head) < 1e-6);
    check(tool + ': whole swing stays in front of the camera (z between -0.60 and -0.40) and keeps a substantial rotation change from rest at contact', S.every((s) => s.pos[2] < -0.40 && s.pos[2] > -0.62 && s.scale[0] > 0.90 && s.scale[0] < 1.25) && A.hit.rot.some((v, i) => Math.abs(v - R.rest.rot[i]) > 0.25));
  }
  check('both tools have distinct tuned animations (different hit rotation/pose and pickaxe slower duration) while both reach the same centre target', JSON.stringify(axe.samples[analyze(axe).hitIdx].rot) !== JSON.stringify(pick.samples[analyze(pick).hitIdx].rot) && axe.cfg.duration < pick.cfg.duration && Math.abs(axe.cfg.impact - pick.cfg.impact) > 0.02);
  check('no page errors', errs.length === 0);
  if (errs.length) console.log(errs.slice(0, 5));
  console.log(fails === 0 ? 'ALL PASS' : 'FAILED ' + fails);
  process.exitCode = fails ? 1 : 0;
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
