// Task 47 regression: replicated bullet landings make sparks on the shooter
// and every observer (solid-world impacts and player hits), at the
// authoritative point, without duplicating feedback on the shooter's echo.
// Run: SHOT=1 node dbg/task47_bullet_impact_sparks_multiplayer.js
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dist = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const room = 'gunsparksmp_' + Date.now(), checks = [], allErrs = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1850) : '')); };
  async function mk(name) {
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 }); const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    await page.goto(`${BASE}/index.html?room=${room}&name=${name}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.guns && window.__island.multiplayer.online === true', { timeout: 60000 }); await sleep(380); allErrs.push({ name, errs }); return page;
  }
  const A = await mk('Alice'), B = await mk('Bob'); const ev = (p, fn, ...a) => p.evaluate(fn, ...a);
  await A.bringToFront(); await sleep(250); await A.mouse.click(640, 360); await sleep(480);
  await B.bringToFront(); await sleep(250); await B.mouse.click(640, 360); await sleep(480);
  await ev(B, () => { const I = __island; I.warp(133, 69); I.setYaw(Math.PI - .18); I.setPitch(-.20); I.tick(.001); I.multiplayer.syncNow(); });
  await A.bringToFront(); await sleep(260);
  await ev(A, () => { const I = __island, s = I.inventory.slots, i = s.findIndex((x) => x && x.id === 'rifle'); [s[24], s[i]] = [s[i], s[24]]; I.inventory.selectHotbar(0); I.warp(133, 73); I.setYaw(Math.PI / 2); I.setPitch(-.38); I.tick(.001); I.multiplayer.syncNow(); });
  await sleep(1900); await B.bringToFront(); await sleep(1000);
  const before = { A: await ev(A, () => ({ guns: __island.guns.stats, spark: __island.sparkStats })), B: await ev(B, () => ({ guns: __island.guns.stats, spark: __island.sparkStats })) };
  check('before firing both clients have clean spark diagnostics: this probe measures only bullet impacts (shooter is already holding the Rifle)', before.A.spark.events === 0 && before.B.spark.events === 0 && before.B.guns.remoteShotsReceived === 0 && before.A.guns.shots === 0, { alice: before.A.spark, bob: before.B.spark });

  // ---------- Alice misses Bob and lands a Rifle round on the world ----------
  await ev(A, () => { const I = __island; I.guns.startTrigger(); I.guns.releaseTrigger(); });
  let got = true; await B.waitForFunction(() => __island.sparkStats.events > 0, { timeout: 2500 }).catch(() => { got = false; }); await sleep(25);
  const world = { A: await ev(A, () => ({ guns: __island.guns.stats, spark: __island.sparkStats, ray: __island.guns.state.lastShotRay, particles: __island.scene.children.filter((o) => o.name === 'spark').length })), B: await ev(B, () => ({ guns: __island.guns.stats, spark: __island.sparkStats, particles: __island.scene.children.filter((o) => o.name === 'spark').map((o) => o.position.toArray()), lastRemote: __island.guns.stats.lastRemote, state: __island.guns.state })) };
  if (process.env.SHOT) await B.screenshot({ path: path.join(__dirname, 'task47_observer_impact_sparks.png') });
  check('the observer receives Alice’s replicated world hit (gun:fire worldHit=true) and spawns a full 16-particle spark burst on his own client at that shot’s endpoint', got && world.B.spark.events === 1 && world.B.spark.totalSpawned === 16 && world.B.spark.lastTool === 'rifle' && world.B.spark.lastTarget === 'gun-impact' && world.B.particles.length === 16 && world.B.guns.remoteShotsReceived === 1 && world.B.guns.remoteFlashes === 1 && world.B.guns.lastSparkSource === 'remote' && world.B.guns.lastSparkWeapon === 'rifle' && world.B.state.lastRemote && world.B.state.lastRemote.filtered === false, { spark: world.B.spark, particles: world.B.particles.length, remote: world.B.guns.lastRemote });
  check('shooter local spark landing and each observer’s landing coincide with the replicated world endpoint within server rounding, and sparks are real world-scene children', world.A.particles === 16 && world.A.spark.events === 1 && world.A.guns.sparkBursts === 1 && world.A.guns.lastSparkSource === 'local' && world.B.particles.every((p) => dist(p, world.B.guns.lastSparkPoint) < 3 && p[1] > world.B.guns.lastSparkPoint[1] - .5) && dist(world.A.guns.lastSparkPoint, world.B.guns.lastSparkPoint) < .035 && dist(world.B.guns.lastSparkPoint, world.B.state.lastRemote.end) < 1e-6 && world.A.ray.blockedAt > .5 && dist(world.B.guns.lastSparkPoint, world.A.ray.end) < .035, { alicePoint: world.A.guns.lastSparkPoint, bobPoint: world.B.guns.lastSparkPoint, serverEnd: world.B.state.lastRemote.end, aliceLocalEnd: world.A.ray.end, difference: dist(world.A.guns.lastSparkPoint, world.B.guns.lastSparkPoint) });
  // Chrome throttles rAF in a background tab. B (foreground) burns out first;
  // bring A forward so its real animation loop can finish its own pool too.
  const bobDrain = await B.waitForFunction(() => __island.sparkStats.active === 0, { timeout: 4000 }).then(() => true).catch(() => false);
  await A.bringToFront(); await sleep(220);
  const aliceDrain = await A.waitForFunction(() => __island.sparkStats.active === 0, { timeout: 4000 }).then(() => true).catch(() => false);
  check('both shooter and observer spark pools burn out and clear naturally after the landing', aliceDrain && bobDrain && await ev(A, () => __island.sparkStats.active) === 0 && await ev(B, () => __island.sparkStats.active) === 0, { bothDrain: [aliceDrain, bobDrain] });

  // ---------- Alice now hits Bob: blood remains, plus landing sparks at hitPoint ----------
  await sleep(330);
  await ev(A, () => { const I = __island; I.setYaw(0); I.setPitch(0); I.tick(.001); I.multiplayer.syncNow(); }); await sleep(210);
  const beforeHit = { A: await ev(A, () => ({ guns: __island.guns.stats, spark: __island.sparkStats, blood: __island.bloodStats.events })), B: await ev(B, () => ({ guns: __island.guns.stats, spark: __island.sparkStats, health: __island.vitals.health })) };
  await ev(A, () => { const I = __island; I.guns.startTrigger(); I.guns.releaseTrigger(); });
  let hitOk = true; await A.waitForFunction((n) => __island.guns.stats.confirmedHits > n, { timeout: 3000 }, beforeHit.A.guns.confirmedHits).catch(() => { hitOk = false; }); await sleep(22);
  const hit = { A: await ev(A, () => ({ guns: __island.guns.stats, spark: __island.sparkStats, blood: __island.bloodStats.events, particles: __island.scene.children.filter((o) => o.name === 'spark').length })), B: await ev(B, () => ({ guns: __island.guns.stats, spark: __island.sparkStats, health: __island.vitals.health, particles: __island.scene.children.filter((o) => o.name === 'spark').length })) };
  const hp = hit.A.guns.lastPoint;
  check('shooting a player still applies the normal authoritative damage and the shooter’s blood animation, and also sparks at the exact server hitPoint on both shooter and victim', hitOk && hit.A.guns.hits === beforeHit.A.guns.hits + 1 && hit.B.health < beforeHit.B.health && hit.A.blood > beforeHit.A.blood && hit.A.spark.events === beforeHit.A.spark.events + 1 && hit.A.spark.totalSpawned === beforeHit.A.spark.totalSpawned + 16 && hit.A.spark.active === 16 && hit.A.particles === 16 && hit.A.guns.lastSparkSource === 'local' && dist(hit.A.guns.lastSparkPoint, hp) < .0015 && hit.B.spark.events === beforeHit.B.spark.events + 1 && hit.B.spark.totalSpawned === beforeHit.B.spark.totalSpawned + 16 && hit.B.spark.active === 16 && hit.B.particles === 16 && hit.B.guns.lastSparkSource === 'remote' && dist(hit.B.guns.lastSparkPoint, hp) < .0015, { hitOk, serverPoint: hp, aliceSparkPoint: hit.A.guns.lastSparkPoint, bobSparkPoint: hit.B.guns.lastSparkPoint, aliceSparkDelta: hit.A.spark.events - beforeHit.A.spark.events, bobSparkDelta: hit.B.spark.events - beforeHit.B.spark.events, shooterBloodBefore: beforeHit.A.blood, shooterBloodAfter: hit.A.blood, healthBefore: beforeHit.B.health, healthAfter: hit.B.health });
  check('the hit sparks are a single burst per client (not duplicated by player:hit), and no second/echo burst is generated for the shooter', hit.A.spark.events === 2 && hit.B.spark.events === 2 && hit.A.guns.sparkBursts === 2 && hit.B.guns.remoteShotsReceived === 2 && hit.A.guns.shots === 2 && hit.A.particles === 16 && hit.B.particles === 16, { shooterEvents: hit.A.spark.events, observerEvents: hit.B.spark.events, shooterShots: hit.A.guns.shots, observerRemote: hit.B.guns.remoteShotsReceived });
  await sleep(800);
  check('no errors on either client during local/replicated spark, hit, and audio feedback', allErrs.every((e) => e.errs.length === 0), allErrs.map((e) => ({ name: e.name, errors: e.errs.slice(0, 4) })));
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1; await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
