// Task 46 regression: bullet-impact sparks at actual world landings, faster
// requested cadences (Rifle 300 ms / Uzi 100 ms), the lowered Uzi first-person
// pose, and reduced locomotion/sprint/look sway for both firearms.
// Run: SHOT=1 node dbg/task46_gun_tuning_impact_sparks.js
const path = require('path');
const puppeteer = require('./virtual_input');
const { GUN_SPECS: SERVER_GUNS } = require('../server/config');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, t) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= t;
const len = (a) => Math.hypot(...a);
const subtract = (a, b) => a.map((v, i) => v - b[i]);

(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1750) : '')); };
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
  const errs = []; page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  const ev = (fn, ...args) => page.evaluate(fn, ...args);
  const shot = async (file) => { if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, file) }); };
  await page.goto(`${BASE}/index.html?room=gunspark_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.guns && window.__island.multiplayer.online === true', { timeout: 60000 });
  await page.evaluate(() => __island.guns.audioEngine.ready); await sleep(420);
  await page.mouse.click(640, 360); await sleep(500);
  await ev(() => { const I = __island, s = I.inventory.slots; for (const [hot, id] of [[24, 'rifle'], [28, 'uzi']]) { const i = s.findIndex((x) => x && x.id === id); [s[hot], s[i]] = [s[i], s[hot]]; } I.inventory.selectHotbar(0); I.setYaw(.4); I.setPitch(-.38); I.tick(.001); });
  await sleep(1450);
  const cadence = await ev(() => ({ rifle: __island.guns.specs.rifle.intervalMs, uzi: __island.guns.specs.uzi.intervalMs, range: __island.guns.specs.rifle.range, uziAutomatic: __island.guns.specs.uzi.automatic, rifleAutomatic: __island.guns.specs.rifle.automatic }));
  check('client firearm tables use the requested cadence: Rifle one shot per 0.3 s (300 ms, still semi-auto), Uzi every 0.1 s (100 ms, automatic)', cadence.rifle === 300 && cadence.uzi === 100 && cadence.rifleAutomatic === false && cadence.uziAutomatic === true, cadence);
  check('server-authoritative replica tables match exactly 300 ms Rifle / 100 ms Uzi, so the faster fire is accepted rather than rate-limited', SERVER_GUNS.rifle.intervalMs === 300 && SERVER_GUNS.uzi.intervalMs === 100 && SERVER_GUNS.rifle.automatic === false && SERVER_GUNS.uzi.automatic === true, { rifle: SERVER_GUNS.rifle, uzi: SERVER_GUNS.uzi });

  // ---------- A local online shot lands on real ground: its echo sparks there ----------
  const beforeRifle = await ev(() => ({ s: __island.guns.stats, sp: __island.sparkStats }));
  await page.mouse.down({ button: 'left' }); await sleep(32); await page.mouse.up({ button: 'left' });
  let landed = true; await page.waitForFunction(() => __island.guns.stats.sparkBursts > 0, { timeout: 3000 }).catch(() => { landed = false; }); await sleep(25);
  // Snapshot live particles before screenshot transport time passes.
  const hitRifle = await ev(() => { const I = __island, s = I.guns.stats, st = I.guns.state; return { stats: s, ray: st.lastShotRay, sparks: I.sparkStats, particles: I.scene.children.filter((o) => o.name === 'spark').map((o) => ({ p: o.position.toArray(), scale: o.scale.toArray(), parent: o.parent === I.scene })) }; });
  await shot('task46_rifle_ground_sparks.png');
  const ray = hitRifle.ray, rp = hitRifle.stats.lastSparkPoint;
  const endErr = ray && rp ? len(subtract(rp, ray.end)) : Infinity;
  const proj = ray && rp ? rp.reduce((sum, n, i) => sum + (n - ray.origin[i]) * ray.dir[i], 0) : 0;
  const offsetFromLine = ray && rp ? len(subtract(subtract(rp, ray.origin), ray.dir.map((v) => v * proj))) : Infinity;
  check('a real Rifle shot into the ground produces one spark burst in the main world at the authoritative landing point (not at the camera/muzzle)', landed && hitRifle.stats.sparkBursts === beforeRifle.s.sparkBursts + 1 && hitRifle.stats.sparksSpawned === beforeRifle.s.sparksSpawned + 16 && hitRifle.stats.lastSparkWeapon === 'rifle' && hitRifle.stats.lastSparkSource === 'local' && ray.blockedAt > .8 && ray.blockedAt < 20 && endErr < .035 && offsetFromLine < .035 && rp[1] < ray.origin[1], { burst: hitRifle.stats.sparkBursts, spawned: hitRifle.stats.sparksSpawned, lastSparkPoint: rp, localRayEnd: ray.end, endErr, offsetFromLine, blockedAt: ray.blockedAt });
  check('the impact sparks are real scene children using the shared additive gold-orange spark pool; 16 live particles spread above the landing surface', hitRifle.sparks.events === beforeRifle.sp.events + 1 && hitRifle.sparks.totalSpawned === beforeRifle.sp.totalSpawned + 16 && hitRifle.sparks.lastTool === 'rifle' && hitRifle.sparks.lastTarget === 'gun-impact' && hitRifle.particles.length === 16 && hitRifle.particles.every((q) => q.parent) && hitRifle.particles.some((q) => len(subtract(q.p, rp)) > .02) && hitRifle.particles.some((q) => q.p[1] > rp[1] + .03), { sparks: hitRifle.sparks, particleCount: hitRifle.particles.length, sample: hitRifle.particles.slice(0, 4) });
  const drained = await page.waitForFunction((base) => __island.sparkStats.active === 0 && __island.sparkStats.totalSpawned === base, { timeout: 3500 }, beforeRifle.sp.totalSpawned + 16).then(() => true).catch(() => false);
  check('impact sparks obey the existing short particle lifetime and are removed after burning out (no permanent scene clutter)', drained && (await ev(() => __island.sparkStats.active)) === 0 && (await ev(() => __island.scene.children.filter((o) => o.name === 'spark').length)) === 0, { drained });
  await sleep(320);

  // ---------- Sky miss has no surface: no invented landing sparks ----------
  await ev(() => { const I = __island; I.setPitch(1.25); I.tick(.001); }); await sleep(220);
  const beforeSky = await ev(() => ({ stats: __island.guns.stats, sparks: __island.sparkStats }));
  await page.mouse.down({ button: 'left' }); await sleep(28); await page.mouse.up({ button: 'left' }); await sleep(420);
  const sky = await ev(() => ({ stats: __island.guns.stats, sparks: __island.sparkStats, ray: __island.guns.state.lastShotRay, audio: __island.guns.audio.stats.events.slice(-1)[0], active: __island.scene.children.filter((o) => o.name === 'spark').length }));
  check('a range/sky miss produces its normal shot/audio/tracer but no fake mid-air sparks; only solid world/player landings emit them', sky.stats.shots === beforeSky.stats.shots + 1 && sky.ray.blockedAt === null && sky.stats.sparkBursts === beforeSky.stats.sparkBursts && sky.stats.sparksSpawned === beforeSky.stats.sparksSpawned && sky.sparks.events === beforeSky.sparks.events && sky.active === 0 && sky.audio && sky.audio.scheduled, { blockedAt: sky.ray.blockedAt, bursts: sky.stats.sparkBursts, audioWeapon: sky.audio && sky.audio.weapon, activeSparks: sky.active });

  // ---------- Uzi lowered hold pose, then its own lighter burst ----------
  await ev(() => { const I = __island; I.setPitch(0); I.setYaw(.4); I.tick(.001); }); await sleep(520);
  await page.keyboard.press('Digit5'); await page.waitForFunction(() => __island.vmGunPose.id === 'uzi', { timeout: 2500 });
  await page.waitForFunction(() => { const I = __island, p = I.vmGunPose, r = I.vmGunPose.rest; return Math.hypot(p.position[0] - r.p[0], p.position[1] - r.p[1], p.position[2] - r.p[2]) < 2e-4; }, { timeout: 3000 }).catch(() => {});
  const uziIdle = await ev(() => { const I = __island; return { pose: I.vmGunPose, specs: I.GUN_VIEW_POSES.uzi }; });
  const oldUziY = -0.11021852, newUziY = -0.13821852;
  check('Uzi’s equipped hip pose is lowered by 0.028 m in camera-local Y (~43 px lower at 720p); X, depth, rotation and scale are unchanged', uziIdle.pose.id === 'uzi' && near(uziIdle.pose.rest.p[1], newUziY, 1e-9) && near(uziIdle.pose.rest.p[0], .188842605, 1e-9) && near(uziIdle.pose.rest.p[2], -.5760097075, 1e-9) && near(newUziY - oldUziY, -.028, 1e-9) && uziIdle.pose.rest.r.every((v, i) => near(v, [0.0842309, -1.5068515578, -0.1100114771][i], 1e-9)) && uziIdle.pose.position[1] < oldUziY && near(uziIdle.pose.position[1], newUziY, 2e-4), { oldY: oldUziY, newY: newUziY, deltaY: newUziY - oldUziY, idlePose: uziIdle.pose.position });
  await shot('task46_uzi_lower_viewmodel.png');
  await ev(() => { const I = __island; I.setPitch(-.38); I.tick(.001); I.guns.reset(); }); await sleep(230);
  const beforeUzi = await ev(() => ({ shots: __island.guns.stats.uziShots, bursts: __island.guns.stats.sparkBursts, spawned: __island.guns.stats.sparksSpawned, ev: __island.sparkStats.events }));
  const uStart = await ev(() => { const I = __island; const fired = I.guns.startTrigger(); I.guns.releaseTrigger(); return fired; });
  await page.waitForFunction((n) => __island.guns.stats.sparkBursts > n, { timeout: 2200 }, beforeUzi.bursts).catch(() => {}); await sleep(30);
  const uHit = await ev(() => ({ stats: __island.guns.stats, sparks: __island.sparkStats, ray: __island.guns.state.lastShotRay, particles: __island.scene.children.filter((o) => o.name === 'spark').length }));
  check('an actual Uzi round produces its own 10-particle landing burst at its world impact point, lighter than Rifle’s 16', uStart && uHit.stats.uziShots === beforeUzi.shots + 1 && uHit.stats.sparkBursts === beforeUzi.bursts + 1 && uHit.stats.sparksSpawned === beforeUzi.spawned + 10 && uHit.stats.lastSparkWeapon === 'uzi' && uHit.stats.lastSparkSource === 'local' && uHit.sparks.events === beforeUzi.ev + 1 && uHit.sparks.lastTool === 'uzi' && uHit.sparks.lastTarget === 'gun-impact' && uHit.sparks.active === 10 && uHit.particles === 10 && uHit.ray.blockedAt > .5 && len(subtract(uHit.stats.lastSparkPoint, uHit.ray.end)) < .035, { shots: uHit.stats.uziShots - beforeUzi.shots, bursts: uHit.stats.sparkBursts - beforeUzi.bursts, spawned: uHit.stats.sparksSpawned - beforeUzi.spawned, point: uHit.stats.lastSparkPoint, rayEnd: uHit.ray.end, active: uHit.sparks.active });
  await page.waitForFunction(() => __island.sparkStats.active === 0, { timeout: 3500 }).catch(() => {});

  // ---------- Real walking, real sprinting, and real relative mouse look ----------
  await ev(() => { const I = __island; I.guns.reset(); I.setYaw(0); I.setPitch(0); I.tick(.001); }); await sleep(1100);
  const sampleMove = async (sprint, ms) => {
    await page.keyboard.down('KeyW'); if (sprint) await page.keyboard.down('ShiftLeft');
    const samples = await ev((sprint, ms) => new Promise((resolve) => {
      const I = __island, t0 = performance.now(), out = [];
      function frame() { const p = I.vmGunPose; out.push({ t: performance.now() - t0, sprint: I.sprintingNow, sway: I.vmSway, look: I.vmLookSway, pose: { id: p.id, position: p.position, rotation: p.rotation, rest: p.rest } }); if (performance.now() - t0 >= ms) resolve(out); else requestAnimationFrame(frame); }
      requestAnimationFrame(frame);
    }), sprint, ms);
    await page.keyboard.up('KeyW'); if (sprint) await page.keyboard.up('ShiftLeft'); return samples;
  };
  const analyze = (samples, wantSprint) => samples.filter((s) => s.pose.id && (wantSprint ? s.sprint === true : s.sprint === false)).map((s) => {
    const posDelta = subtract(s.pose.position, s.pose.rest.p), rotDelta = subtract(s.pose.rotation, s.pose.rest.r);
    const rawPos = [s.sway.offset.x, s.sway.offset.y, s.sway.offset.z], rawRot = [s.sway.offset.rx, s.sway.offset.ry, s.sway.offset.rz];
    return { ...s, posDelta, rotDelta, rawPos, rawRot, rawPosNorm: len(rawPos), rawRotNorm: len(rawRot), actualPosNorm: len(posDelta), actualRotNorm: len(rotDelta) };
  }).sort((a, b) => b.rawPosNorm - a.rawPosNorm)[0];
  const poseExpected = (s, scale, lookScale) => ({ pos: s.pose.rest.p.map((v, i) => v + s.sway.offset[['x', 'y', 'z'][i]] * scale + (i === 0 ? s.look.x * lookScale : i === 1 ? s.look.y * lookScale : 0)), rot: s.pose.rest.r.map((v, i) => v + s.sway.offset[['rx', 'ry', 'rz'][i]] * scale) });
  for (const [id, key] of [['uzi', 'Digit5'], ['rifle', 'Digit1']]) {
    await ev(() => { const I = __island; I.setYaw(0); I.setPitch(0); I.tick(.001); }); await sleep(650);
    await page.keyboard.press(key); await page.waitForFunction((id) => __island.vmGunPose.id === id, { timeout: 2500 }, id); await sleep(1250);
    const cfg = await ev((id) => __island.GUN_VIEW_POSES[id].sway, id);
    const walk = analyze(await sampleMove(false, 950), false); await sleep(650);
    await ev(() => { __island.setPitch(0); __island.tick(.001); }); await sleep(480);
    const sprint = analyze(await sampleMove(true, 1000), true); await sleep(650);
    for (const [mode, s] of [['walk', walk], ['sprint', sprint]]) {
      if (!s) { check(`${id} ${mode} sway sample exists`, false); continue; }
      const exp = poseExpected(s, cfg.walkSprint, cfg.look);
      const posErr = Math.max(...exp.pos.map((v, i) => Math.abs(v - s.pose.position[i]))), rotErr = Math.max(...exp.rot.map((v, i) => Math.abs(v - s.pose.rotation[i])));
      const ok = cfg.walkSprint === .38 && cfg.look === .32 && s.rawPosNorm > .002 && s.rawRotNorm > .001 && posErr < 3e-5 && rotErr < 3e-5 && s.actualPosNorm < .5 * s.rawPosNorm && s.actualRotNorm < .5 * s.rawRotNorm;
      check(`${id} ${mode}: actual viewmodel sway is scaled to 38% of the old locomotion amplitude (both position and rotation), not merely a reduced base pose`, ok, { blend: s.sway.blend, sprintMix: s.sway.sprintMix, sprintFlag: s.sprint, cfg, rawPosNorm: s.rawPosNorm, actualPosNorm: s.actualPosNorm, ratio: s.actualPosNorm / s.rawPosNorm, rotRatio: s.actualRotNorm / s.rawRotNorm, posErr, rotErr, look: [s.look.x, s.look.y], rawSample: { pos: s.rawPos, rot: s.rawRot }, actualDelta: s.posDelta });
    }
  }
  // Look-lag: real relative mouse sweeps while a rAF sampler reads VM_LOOK and the actual gun pose.
  for (const [id, key] of [['uzi', 'Digit5'], ['rifle', 'Digit1']]) {
    await ev(() => { const I = __island; I.setYaw(0); I.setPitch(0); I.tick(.001); }); await sleep(500);
    await page.keyboard.press(key); await page.waitForFunction((id) => __island.vmGunPose.id === id, { timeout: 2500 }, id); await sleep(1200);
    await ev(() => __island.guns.reset()); await sleep(250);
    const lookPromise = ev(() => new Promise((resolve) => {
      const I = __island, out = [], t0 = performance.now();
      function frame() { const p = I.vmGunPose, l = I.vmLookSway; out.push({ t: performance.now() - t0, look: { x: l.x, y: l.y }, sway: { x: I.vmSway.offset.x, y: I.vmSway.offset.y, z: I.vmSway.offset.z, rx: I.vmSway.offset.rx, ry: I.vmSway.offset.ry, rz: I.vmSway.offset.rz }, pose: { position: p.position, rotation: p.rotation, rest: p.rest } }); if (performance.now() - t0 >= 1400) resolve(out); else requestAnimationFrame(frame); }
      requestAnimationFrame(frame);
    }));
    await sleep(180);
    await page.mouse.move(700, 350, { steps: 5 }); await sleep(110);
    await page.mouse.move(900, 390, { steps: 14 }); await sleep(180);
    await page.mouse.move(560, 320, { steps: 18 }); await sleep(160);
    await page.mouse.move(760, 370, { steps: 10 });
    const lookSamples = await lookPromise;
    const best = lookSamples.slice().sort((a, b) => Math.abs(b.look.x) + Math.abs(b.look.y) - Math.abs(a.look.x) - Math.abs(a.look.y))[0];
    const cfg = await ev((id) => __island.GUN_VIEW_POSES[id].sway, id);
    const actualX = best.pose.position[0] - best.pose.rest.p[0], actualY = best.pose.position[1] - best.pose.rest.p[1];
    const rawX = best.look.x, rawY = best.look.y;
    check(`${id} look-sway: actual held-gun pose follows the reduced 32% look-lag response to real mouse movement`, Math.abs(rawX) + Math.abs(rawY) > .0004 && near(actualX, rawX * cfg.look + best.sway.x * cfg.walkSprint, 4e-5) && near(actualY, rawY * cfg.look + best.sway.y * cfg.walkSprint, 4e-5) && Math.abs(actualX) < Math.abs(rawX) && Math.abs(actualY) < Math.abs(rawY), { cfg, rawLook: [rawX, rawY], actualDelta: [actualX, actualY], expected: [rawX * cfg.look + best.sway.x * cfg.walkSprint, rawY * cfg.look + best.sway.y * cfg.walkSprint], maxX: lookSamples.reduce((m, v) => Math.max(m, Math.abs(v.look.x)), 0), maxY: lookSamples.reduce((m, v) => Math.max(m, Math.abs(v.look.y)), 0) });
  }
  check('all tuning/sway/spark tests finish with zero console or page errors', errs.length === 0, errs.slice(0, 4));
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1; await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
