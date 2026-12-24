// Task 14 regression probe: equipping or placing a clay furnace must not hitch.
// Before the fix the first equip produced a ~600-750 ms frame and every placed
// furnace added another PointLight, forcing Three.js to recompile every lit
// material (14+ new programs, 630-1160 ms per placement). The furnace now uses
// a permanent light pool plus a one-time startup shader warm-up. This probe
// measures real requestAnimationFrame gaps and the renderer's program/light
// counts around the player-visible actions.
// Run: node dbg/task14_furnace_lag.js   (expects http://localhost:8021)
const puppeteer = require('./virtual_input');
const { grantLegacyKit } = require('./probe_kit');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = (process.env.BASE_URL || 'http://localhost:8021') + '/index.html?room=furnacelag_' + Date.now();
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
  await page.goto(URL + '?room=furnace_lag_' + Date.now(), { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.deploy && window.__island.build && window.__island.inventory', { timeout: 60000 });
  // Base-game handoff: restore the historical 20-stack starter kit (six
  // furnaces in upper slot 1, axe selected) as an explicit fixture.
  await grantLegacyKit(page);

  // Real animation-frame monitor plus a stable snapshot of renderer state.
  await page.evaluate(() => {
    const isl = window.__island;
    window.__lagFrames = [];
    window.__lagSnapshot = () => {
      let lights = 0, hiddenLights = 0, visiblePointLights = 0, poolLights = 0;
      isl.scene.traverse((o) => {
        if (!o.isLight) return;
        lights++;
        if (!o.visible) hiddenLights++;
        if (o.isPointLight && o.visible) visiblePointLights++;
        if (o.isPointLight && o.name.indexOf('furnace-fire-light-pool-') === 0) poolLights++;
      });
      return {
        programs: isl.renderer.info.programs ? isl.renderer.info.programs.length : -1,
        lights, hiddenLights, visiblePointLights, poolLights,
        furnaces: isl.deploy.furnaces.length,
      };
    };
    window.__lagTick = () => {
      window.__lagFrames.push(performance.now() - window.__lagLast);
      window.__lagLast = performance.now();
      requestAnimationFrame(window.__lagTick);
    };
    window.__lagLast = performance.now();
    requestAnimationFrame(window.__lagTick);
  });

  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail) : ''));
  };
  const checks = [];
  const settle = async (ms = 900) => {
    await sleep(ms);
    await page.evaluate(() => { window.__lagFrames.length = 0; window.__lagLast = performance.now(); });
  };
  const pauseFrames = async () => {
    // Wait for three rendered frames so any compile hitch lands in the sample.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
  };

  // Let the initial load and one-time startup warm-up finish first.
  await sleep(1600);
  await settle(700);
  const idle = await page.evaluate(async () => {
    const s0 = window.__lagSnapshot();
    await new Promise((r) => setTimeout(r, 650));
    const frames = window.__lagFrames.splice(0);
    return { s0, frames };
  });
  const idleMax = Math.max(...idle.frames);
  check('idle frame pacing is smooth before any furnace action', idle.frames.length >= 20 && idleMax < 80, { frames: idle.frames.length, maxMs: +idleMax.toFixed(1), state: idle.s0 });

  // ---------- first-ever equip of the furnace viewmodel ----------
  await settle();
  const equip = await page.evaluate(async () => {
    const isl = window.__island, s = isl.inventory.slots;
    s[29] = s[1]; s[1] = null; // six furnaces into hotbar slot 6
    const before = window.__lagSnapshot();
    window.__lagFrames.length = 0; window.__lagLast = performance.now();
    const t0 = performance.now();
    isl.inventory.selectHotbar(5); // equips the furnace for the first time
    const actionMs = performance.now() - t0;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
    const frames = window.__lagFrames.splice(0);
    const after = window.__lagSnapshot();
    return { before, after, frames, actionMs, vm: isl.vm, vmVisible: isl.vmGroup.visible };
  });
  const equipMax = Math.max(...equip.frames);
  check('first furnace equip is immediate and produces no long frame', equip.vm === 'furnace' && equip.vmVisible && equip.actionMs < 25 && equipMax < 80, { actionMs: +equip.actionMs.toFixed(1), maxFrameMs: +equipMax.toFixed(1), frames: equip.frames.map((v) => +v.toFixed(1)) });
  check('equipping uses the existing shader programs and does not change the rendered point-light count', equip.after.programs === equip.before.programs && equip.after.visiblePointLights === equip.before.visiblePointLights && equip.after.poolLights === 10, { before: equip.before, after: equip.after });

  // Switch back to the axe; this must also be hitch-free and reuse programs.
  await settle(900);
  const holster = await page.evaluate(async () => {
    const isl = window.__island; const before = window.__lagSnapshot();
    window.__lagFrames.length = 0; window.__lagLast = performance.now();
    isl.inventory.selectHotbar(0);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
    return { frames: window.__lagFrames.splice(0), before, after: window.__lagSnapshot(), vm: isl.vm };
  });
  check('holstering the furnace back to the axe is also smooth', holster.vm === 'axe' && Math.max(...holster.frames) < 80 && holster.after.programs === holster.before.programs && holster.after.visiblePointLights === holster.before.visiblePointLights, { maxFrameMs: +Math.max(...holster.frames).toFixed(1), before: holster.before, after: holster.after });

  // ---------- actual world placement on a foundation ----------
  const setup = await page.evaluate(async () => {
    const isl = window.__island, p = isl.player.pos;
    // Base-game prerequisite: the foundation below costs 200 Wood and needs the
    // build_plan fixture; stage wood in a free upper slot and sync first.
    isl.inventory.slots[23] = { id: 'wood', count: 400 };
    renderSlots(); isl.multiplayer.syncLoadoutNow(true);
    await new Promise((r) => setTimeout(r, 280));
    let main = null;
    for (const [dx, dz] of [[2, -3], [3, -3], [-2, -3], [2, 3], [-2, -4], [4, -2], [0, -4], [0, 4], [4, 0], [-4, 0], [6, 2], [-6, 2]]) {
      const r = isl.build.placeAt('foundation_sq', { type: 'foundation_sq', x: p.x + dx, z: p.z + dz, yaw: 0 });
      if (r.ok) { main = r.piece; break; }
    }
    if (!main) return { ok: false };
    isl.inventory.selectHotbar(5);
    isl.inventory.setLocked(true);
    document.getElementById('overlay').style.display = 'none';
    // Free placement now rejects a furnace that would clip the player, so stand
    // in one corner and aim at four well-spaced free points away from the body.
    isl.warp(main.x + 1.15, main.z + 1.15);
    return { ok: true, main: { id: main.id, x: main.x, z: main.z, top: main.maxY } };
  });
  check('foundation set up for live furnace placements', setup.ok, setup);
  if (!setup.ok) {
    console.log('ALL PASS 0/' + checks.length);
    await browser.close();
    process.exit(1);
  }
  await sleep(900);

  const aimAt = async (tx, ty, tz) => {
    await page.evaluate(async ({ tx, ty, tz }) => {
      const isl = window.__island, eye = isl.camera.position;
      const dx = tx - eye.x, dy = ty - eye.y, dz = tz - eye.z;
      isl.setYaw(Math.atan2(-dx, -dz));
      isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
      await new Promise((r) => setTimeout(r, 550));
    }, { tx, ty, tz });
  };

  const placements = [];
  const targets = [
    [setup.main.x - 0.95, setup.main.z - 0.95],
    [setup.main.x + 0.05, setup.main.z - 0.95],
    [setup.main.x - 0.95, setup.main.z + 0.05],
    [setup.main.x + 0.05, setup.main.z + 0.05],
  ];
  for (let i = 0; i < targets.length; i++) {
    await aimAt(targets[i][0], setup.main.top + 0.012, targets[i][1]);
    await settle(650);
    const step = await page.evaluate(async () => {
      const isl = window.__island;
      isl.deploy.update(0);
      const pv = isl.deploy.preview;
      const before = window.__lagSnapshot();
      window.__lagFrames.length = 0; window.__lagLast = performance.now();
      const t0 = performance.now();
      const ok = isl.deploy.place();
      const actionMs = performance.now() - t0;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      const frames = window.__lagFrames.splice(0);
      return { pv: pv && { x: pv.x, z: pv.z, valid: pv.valid, type: pv.type }, ok, actionMs, frames, before, after: window.__lagSnapshot() };
    });
    placements.push(step);
    check('furnace placement #' + (i + 1) + ' commits without a frame hitch', step.ok && step.pv && step.pv.valid && step.pv.type === 'furnace' && step.actionMs < 25 && Math.max(...step.frames) < 80, { actionMs: +step.actionMs.toFixed(1), maxFrameMs: +Math.max(...step.frames).toFixed(1), frames: step.frames.map((v) => +v.toFixed(1)), pv: step.pv });
    check('placement #' + (i + 1) + ' adds no shader programs and keeps the rendered light count fixed', step.after.programs === step.before.programs && step.after.visiblePointLights === step.before.visiblePointLights && step.after.furnaces === i + 1, { before: step.before, after: step.after });
    await sleep(650);
  }

  // ---------- burning furnace: real pooled illumination, no recompile ----------
  await settle(750);
  const glow = await page.evaluate(async () => {
    const isl = window.__island, f = isl.deploy.furnaces[0];
    f.fuel.count = 100;
    isl.deploy.toggleFurnace(f, true);
    const before = window.__lagSnapshot();
    window.__lagFrames.length = 0; window.__lagLast = performance.now();
    isl.deploy.toggleFurnace(f, false);
    await new Promise((r) => requestAnimationFrame(r));
    f.fuel.count = 100;
    isl.deploy.toggleFurnace(f, true);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
    const frames = window.__lagFrames.splice(0);
    const after = window.__lagSnapshot();
    let poolLight = null;
    isl.scene.traverse((o) => {
      if (o.isPointLight && o.name.indexOf('furnace-fire-light-pool-') === 0 && o.intensity > 0.1) {
        if (!poolLight || o.intensity > poolLight.intensity) poolLight = { name: o.name, intensity: o.intensity, x: o.position.x, y: o.position.y, z: o.position.z };
      }
    });
    const logical = f.model.parts.light;
    return {
      before, after, frames,
      on: f.on, flames: f.model.parts.flameGroup.visible,
      logical: logical ? { intensity: logical.intensity, visible: logical.visible, parentIsFurnace: logical.parent === f.group } : null,
      poolLight, furnace: { x: f.x, y: f.base, z: f.z },
    };
  });
  const poolDist = glow.poolLight ? Math.hypot(glow.poolLight.x - glow.furnace.x, glow.poolLight.y - (glow.furnace.y + 0.43), glow.poolLight.z - glow.furnace.z) : Infinity;
  check('burning furnace lights via the permanent pool near the kiln without changing lights or programs', glow.on && glow.flames && glow.logical && glow.logical.intensity > 2 && glow.logical.visible === false && glow.logical.parentIsFurnace && glow.poolLight && glow.poolLight.intensity > 2 && poolDist < 1.2 && glow.after.programs === glow.before.programs && glow.after.visiblePointLights === glow.before.visiblePointLights, { pool: glow.poolLight, poolDist: +poolDist.toFixed(2), logical: glow.logical, before: glow.before, after: glow.after });
  check('turning the furnace on is also hitch-free', Math.max(...glow.frames) < 80, { maxFrameMs: +Math.max(...glow.frames).toFixed(1), frames: glow.frames.map((v) => +v.toFixed(1)) });

  await settle(500);
  const off = await page.evaluate(async () => {
    const isl = window.__island, f = isl.deploy.furnaces[0];
    const before = window.__lagSnapshot();
    window.__lagFrames.length = 0; window.__lagLast = performance.now();
    isl.deploy.toggleFurnace(f, false);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
    const frames = window.__lagFrames.splice(0);
    let poolSum = 0;
    isl.scene.traverse((o) => { if (o.isPointLight && o.name.indexOf('furnace-fire-light-pool-') === 0) poolSum += o.intensity; });
    return { on: f.on, flames: f.model.parts.flameGroup.visible, logical: f.model.parts.light.intensity, poolSum, frames, before, after: window.__lagSnapshot() };
  });
  check('turning it off zeroes the pool light, hides flames and leaves the fixed light/program counts intact', !off.on && !off.flames && off.logical === 0 && off.poolSum === 0 && off.after.programs === off.before.programs && off.after.visiblePointLights === off.before.visiblePointLights && off.after.poolLights === 10, { off: { on: off.on, flames: off.flames, logical: off.logical, poolSum: off.poolSum }, before: off.before, after: off.after });
  check('turning the furnace off is hitch-free', Math.max(...off.frames) < 80, { maxFrameMs: +Math.max(...off.frames).toFixed(1) });

  check('no page errors', errs.length === 0, errs.slice(0, 5));
  console.log('SUMMARY', JSON.stringify({ idleMaxMs: +idleMax.toFixed(1), firstEquipMaxMs: +equipMax.toFixed(1), placementMaxMs: placements.map((p) => +Math.max(...p.frames).toFixed(1)), glowMaxMs: +Math.max(...glow.frames).toFixed(1), state: off.after }));
  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
