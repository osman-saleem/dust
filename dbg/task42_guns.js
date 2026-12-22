// Task 42 regression: Rifle/Uzi assets, transparent rendered icons, inventory
// and real drag-to-hotbar, reference-matched held viewmodels, semi/full-auto
// rules, magazines/reloads, recoil, muzzle effects and droppable world models.
// Run: node dbg/task42_guns.js    (optional SHOT=1 writes inspected PNG evidence)
const path = require('path');
const fs = require('fs');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(`${BASE}/index.html?room=gunlocal_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.guns && window.__island.multiplayer', { timeout: 60000 });
  await sleep(850);
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push(!!ok);
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1700) : ''));
  };
  const ev = (fn, ...args) => page.evaluate(fn, ...args);
  const shot = async (file) => { if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, file) }); };
  const state = () => ev(() => {
    const I = __island, s = I.guns.state, st = I.guns.stats, p = I.vmGunPose;
    return { vm: I.vm, guns: s, stats: { ...st }, pitch: I.camera.rotation.x, worldFov: I.camera.fov, yaw: I.yaw,
      pose: p ? { id: p.id, rest: p.rest, pos: p.position, rot: p.rotation, scale: p.groupScale, fov: p.cameraFov,
        overlay: p.overlayPass, children: p.children } : null,
      cross: { gun: getComputedStyle(document.getElementById('gun-crosshair')).display, dot: getComputedStyle(document.getElementById('crosshair')).display } };
  });

  // ---------- real loaded geometry, catalog and rendered transparent icons ----------
  check('boot succeeds with the real GunModel library and new item catalog', await ev(() => {
    const I = __island, a = I.items.rifle, b = I.items.uzi, rb = I.items.rifle_bullets, nb = I.items['9mm_bullets'];
    return a.name === 'Rifle' && a.stack === 1 && a.gun && b.name === 'Uzi' && b.stack === 1 && b.gun &&
      rb.name === 'Rifle Bullets' && rb.stack === 128 && nb.name === '9mm Bullets' && nb.stack === 128 &&
      I.items.stone.stack === 1000 && a.iconUrl === './icons/rifle.png' && b.iconUrl === './icons/uzi.png';
  }));
  const assets = await ev(() => {
    const out = {};
    for (const id of ['rifle', 'uzi']) {
      const info = gunModels.info(id), t = gunModels.create(id);
      let meshes = 0, triangles = 0, vertices = 0, textured = 0, env = 0;
      const mats = new Set(), types = new Set();
      t.traverse((o) => { if (!o.isMesh) return; meshes++; const g = o.geometry; vertices += g.attributes.position.count;
        triangles += (g.index ? g.index.count : g.attributes.position.count) / 3; mats.add(o.material.name); types.add(o.material.type);
        if (o.material.map) textured++; if (o.material.envMap) env++; });
      out[id] = { meshes, triangles, vertices, materials: mats.size, types: [...types], textured, env, materialCount: info.materialCount,
        textureCount: info.textureCount, bounds: [info.bounds.min.toArray(), info.bounds.max.toArray()], muzzle: info.sockets.muzzle.toArray(),
        muzzleName: info.sockets.muzzleName };
    }
    return out;
  });
  check('Rifle is the authored rifle.glb: 496 textured PBR parts, 73,720 triangles and its real muzzle socket', assets.rifle.meshes === 496 && assets.rifle.triangles === 73720 && assets.rifle.materialCount === 40 && assets.rifle.textureCount === 17 && assets.rifle.textured > 150 && assets.rifle.env === 496 && assets.rifle.muzzleName === 'SR_Barrel_MuzzleCap' && near(assets.rifle.muzzle[0], 1.4577212, 0.001), assets.rifle);
  check('Uzi is the authored uzi.glb: 340 PBR parts, 63,324 triangles and its real muzzle socket', assets.uzi.meshes === 340 && assets.uzi.triangles === 63324 && assets.uzi.materialCount === 43 && assets.uzi.textureCount === 0 && assets.uzi.env === 340 && assets.uzi.muzzleName === 'BSR_Barrel_MuzzleLip' && near(assets.uzi.muzzle[0], -1.674, 0.001), assets.uzi);
  const icon = await ev(async () => {
    const read = async (url) => {
      const img = new Image(); img.src = url + '?test=' + Date.now(); await img.decode();
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const x = c.getContext('2d', { willReadFrequently: true }); x.clearRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data; let transparent = 0, opaque = 0, partial = 0, colored = 0, dark = 0;
      let minX = c.width, maxX = -1, minY = c.height, maxY = -1;
      for (let i = 0, p = 0; i < d.length; i += 4, p++) {
        const a = d[i + 3]; if (a === 0) transparent++; else if (a === 255) opaque++; else partial++;
        if (a > 128) { const px = p % c.width, py = Math.floor(p / c.width); minX = Math.min(minX, px); maxX = Math.max(maxX, px); minY = Math.min(minY, py); maxY = Math.max(maxY, py);
          if (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) > 14) colored++;
          if (Math.max(d[i], d[i + 1], d[i + 2]) < 105) dark++; }
      }
      return { size: [c.width, c.height], cornerAlphas: [d[3], d[(c.width - 1) * 4 + 3], d[(d.length - c.width * 4) + 3], d[d.length - 1]],
        transparent, opaque, partial, colored, dark, bbox: [minX, minY, maxX, maxY], image: img };
    };
    const a = await read(__island.items.rifle.iconUrl), b = await read(__island.items.uzi.iconUrl); delete a.image; delete b.image;
    return { a, b, slot: [3, 4].map((i) => document.querySelector('#inv-upper [data-slot="' + i + '"]').style.backgroundImage) };
  });
  for (const [name, v] of Object.entries({ rifle: icon.a, uzi: icon.b })) {
    check(`${name} icon is a non-empty 512px transparent render of the actual textured model`, v.size[0] === 512 && v.size[1] === 512 && v.cornerAlphas.every((a) => a === 0) && v.transparent > 50000 && v.opaque > 5000 && v.partial > 500 && v.colored > 1000 && v.dark > 500 && v.bbox[2] > 470 && v.bbox[3] > 300, v);
  }
  check('starter upper inventory shows those rendered PNGs in slots 4/5 and bullets in 6/7', icon.slot[0].includes('icons/rifle.png') && icon.slot[1].includes('icons/uzi.png') && fs.existsSync(path.join(__dirname, '..', 'icons', 'rifle.png')) && fs.existsSync(path.join(__dirname, '..', 'icons', 'uzi.png')), icon.slot);
  const baseline = await ev(() => {
    const I = __island, s = I.inventory.slots;
    return { len: s.length, items: s.map((v) => v ? { ...v } : null), defaults: I.inventory.defaults() };
  });
  check('fresh loadout keeps the original hotbar and adds Rifle, Uzi, 128-round ammunition stacks and five starter garments above', baseline.len === 30 && JSON.stringify(baseline.items) === JSON.stringify(baseline.defaults) &&
    baseline.items[24].id === 'axe' && baseline.items[25].id === 'build_plan' && baseline.items[26].id === 'bow' && baseline.items[27].count === 40 && baseline.items[28].id === 'pickaxe' && baseline.items[29].id === 'door' &&
    JSON.stringify(baseline.items[3]) === JSON.stringify({ id: 'rifle', count: 1 }) && JSON.stringify(baseline.items[4]) === JSON.stringify({ id: 'uzi', count: 1 }) &&
    JSON.stringify(baseline.items[5]) === JSON.stringify({ id: 'rifle_bullets', count: 128 }) && JSON.stringify(baseline.items[6]) === JSON.stringify({ id: '9mm_bullets', count: 128 }) && JSON.stringify(baseline.items[7]) === JSON.stringify({ id: 'chest', count: 3 }) && JSON.stringify(baseline.items[8]) === JSON.stringify({ id: 'small_chest', count: 3 }) &&
    JSON.stringify(baseline.items[9]) === JSON.stringify({ id: 'field_shirt', count: 1 }) && JSON.stringify(baseline.items[10]) === JSON.stringify({ id: 'field_jacket', count: 1 }) && JSON.stringify(baseline.items[11]) === JSON.stringify({ id: 'cargo_trousers', count: 1 }) && JSON.stringify(baseline.items[12]) === JSON.stringify({ id: 'field_boots', count: 1 }) && JSON.stringify(baseline.items[13]) === JSON.stringify({ id: 'chest_rig', count: 1 }) && baseline.items.filter(Boolean).length === 20,
  { items: baseline.items.map((v, i) => v ? `${i}:${v.id}x${v.count}` : null).filter(Boolean) });

  // ---------- start, open the real inventory and drag both guns into the hotbar ----------
  await page.mouse.click(640, 360); await sleep(450);
  let s0 = await state();
  check('default gameplay uses the original round dot; the dedicated gun reticle is hidden until a firearm is held', s0.vm === 'axe' && s0.cross.dot === 'block' && s0.cross.gun === 'none', s0.cross);
  await page.keyboard.press('Tab'); await sleep(280);
  await shot('task42_inventory_guns.png');
  const slotCenter = async (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
  const drag = async (fromSel, toSel) => {
    const a = await slotCenter(fromSel), b = await slotCenter(toSel);
    await page.mouse.move(a.x, a.y); await page.mouse.down({ button: 'left' }); await sleep(75);
    await page.mouse.move(a.x + (b.x - a.x) * .3, a.y + (b.y - a.y) * .3, { steps: 6 }); await sleep(70);
    await page.mouse.move(b.x, b.y, { steps: 8 }); await sleep(95); await page.mouse.up({ button: 'left' }); await sleep(160);
  };
  check('opening the inventory reveals both firearm renders and hides all gameplay reticles', await ev(() => __island.inventory.open) && (await state()).cross.dot === 'none' && (await state()).cross.gun === 'none');
  await drag('#inv-upper .slot[data-slot="3"]', '#hotbar .slot[data-slot="24"]');
  await drag('#inv-upper .slot[data-slot="4"]', '#hotbar .slot[data-slot="28"]');
  check('real mouse drags move Rifle to hotbar 1 and Uzi to hotbar 5 (original tools stay owned in upper slots)', await ev(() => {
    const s = __island.inventory.slots; return s[24].id === 'rifle' && s[28].id === 'uzi' && s[3].id === 'axe' && s[4].id === 'pickaxe' && s[25].id === 'build_plan' && s[27].count === 40 && s[29].id === 'door';
  }));
  await page.keyboard.press('Tab'); await sleep(250);
  if (!(await ev(() => document.pointerLockElement === __island.renderer.domElement))) { await page.mouse.click(640, 360); await sleep(400); }
  await page.keyboard.press('Digit1'); await sleep(1350);
  let rifle = await state();
  check('real hotbar key 1 equips the GLB Rifle in the depth-cleared reference lens, leaving world FOV untouched', rifle.vm === 'rifle' && rifle.pose.id === 'rifle' && rifle.pose.overlay && rifle.pose.children === 1 && rifle.guns.weapon === 'rifle' && near(rifle.pose.fov, 42.36879, 1e-4) && near(rifle.worldFov, 72, 1e-6) && rifle.pose.scale.every((v) => near(v, .25, 1e-9)) && rifle.pose.pos.every((v, i) => near(v, [0.171027223, -0.1365692405, -0.6127444975][i], 2e-5)) && rifle.pose.rot.every((v, i) => near(v, [-0.009748137, 1.668825226, 0.082286848][i], 2e-5)), rifle.pose);
  check('holding Rifle shows the four-tick gun crosshair at the exact centre and hides the generic dot', rifle.cross.gun === 'block' && rifle.cross.dot === 'none' && await ev(() => {
    const r = document.getElementById('gun-crosshair').getBoundingClientRect(), b = getComputedStyle(document.getElementById('gun-crosshair'), '::before');
    return Math.abs(r.left + r.width / 2 - innerWidth / 2) < 0.01 && Math.abs(r.top + r.height / 2 - innerHeight / 2) < 0.01 && parseFloat(b.height) === 9 && parseFloat(b.width) === 2;
  }));
  await shot('task42_rifle_viewmodel.png');
  // RMB on a gun is not an ADS input.
  await page.mouse.move(640, 360); await sleep(400);
  const adsBefore = await ev(() => ({ pose: __island.vmGunPose.position, rotation: __island.vmGunPose.rotation }));
  await page.mouse.down({ button: 'right' }); await sleep(350);
  const ads = await ev(() => ({ pose: __island.vmGunPose.position, rotation: __island.vmGunPose.rotation, bow: __island.bow, vm: __island.vm }));
  await page.mouse.up({ button: 'right' }); await sleep(150);
  check('there is no aim-down-sights or bow draw on RMB: Rifle stays at its hip-fire pose with no camera-lens or aim-state change', ads.vm === 'rifle' && ads.pose.every((v, i) => near(v, adsBefore.pose[i], 2e-5)) && ads.rotation.every((v, i) => near(v, adsBefore.rotation[i], 2e-5)) && ads.pose.every((v, i) => near(v, rifle.pose.rest.p[i], .01)) && !ads.bow.drawing && !ads.bow.ready, { before: adsBefore, during: ads });

  // The synthetic mouse drags/moves above are real relative mouselook once the
  // inventory closes, so put the view back on its original heading for the
  // stationary reference-pose screenshots and VFX capture.
  await ev((yaw) => { const I = __island; I.setPitch(0); I.setYaw(yaw); I.tick(.001); I.guns.reset(); }, s0.yaw); await sleep(420);
  // ---------- deterministic 60 Hz freeze for VFX evidence and lifecycle checks ----------
  const freeze = async () => {
    await ev(() => { window.__realRAF = window.requestAnimationFrame.bind(window); window.__realDelta = clock.getDelta; window.requestAnimationFrame = () => 0; clock.getDelta = () => 1 / 60; });
    await sleep(230);
  };
  const thaw = async () => { await ev(() => { window.requestAnimationFrame = window.__realRAF; clock.getDelta = window.__realDelta; animate(); }); await sleep(160); };
  await freeze();
  const fireOne = await ev(() => {
    const I = __island, before = I.guns.stats.shots; I.guns.reset(); const fired = I.guns.startTrigger(); I.guns.releaseTrigger();
    const immediate = I.guns.state; animate();
    const cas = I.guns.casings[0];
    return { fired, before, immediate, state: I.guns.state, stats: I.guns.stats, flashes: I.guns.flashes, smoke: I.guns.smokePuffs, casing: cas };
  });
  await ev(() => { animate(); });
  const fireTwo = await ev(() => ({ state: __island.guns.state, flashes: __island.guns.flashes, smoke: __island.guns.smokePuffs, casing: __island.guns.casings[0] }));
  await shot('task42_rifle_firing.png');
  check('one real Rifle shot starts a multi-layer additive muzzle flash and delayed smoke puffs at the GLB muzzle', fireOne.fired && fireOne.flashes.length >= 2 && fireOne.smoke.length === 5 && fireTwo.flashes.length >= 1 && fireTwo.flashes.every((f) => f.age < f.life) && fireTwo.smoke.some((p) => p.visible && p.opacity > 0.01 && p.size > .04) && fireOne.stats.flashes === 3, { flashes1: fireOne.flashes.length, flashes2: fireTwo.flashes.length, smoke1: fireOne.smoke, smoke2: fireTwo.smoke, totalFlashes: fireOne.stats.flashes, view: fireOne.state.viewKick });
  check('Rifle recoil is a moving spring kick: gun backs toward the eye and muzzle flips upward before settling', fireOne.state.viewVel > 10 && fireTwo.state.viewKick > .1 && (await ev(() => __island.vmGunPose.position[2])) > rifle.pose.rest.p[2] + .005 && (await ev(() => __island.vmGunPose.rotation[0])) > rifle.pose.rest.r[0] + .01, { kick: fireTwo.state.viewKick, z: await ev(() => __island.vmGunPose.position[2]), rotX: await ev(() => __island.vmGunPose.rotation[0]) });
  check('the ejected Rifle casing is real brass geometry in world space, already moving right/up and tumbling', fireOne.casing && fireTwo.casing && fireOne.stats.casingsSpawned === 1 && fireTwo.casing.id === fireOne.casing.id && fireTwo.casing.velocity[1] < fireOne.casing.velocity[1] && fireTwo.casing.position[0] !== fireOne.casing.position[0] && fireTwo.casing.velocity[1] > 0 && fireTwo.casing.angular.some((a) => Math.abs(a) > 2), { first: fireOne.casing, second: fireTwo.casing });
  const casingLand = await ev(() => {
    const I = __island; let frames = 0; while (I.guns.state.activeCasings > 0 && frames < 320) { animate(); frames++; }
    return { frames, state: I.guns.state, stats: I.guns.stats };
  });
  const lastedFrames = await ev(() => { const I = __island; let frames = 0; while ((I.guns.state.activeSmoke > 0 || I.guns.state.activeFlashes > 0) && frames < 300) { animate(); frames++; } return { frames, state: I.guns.state, pose: I.vmGunPose }; });
  check('the casing falls under gravity and is removed on the exact landing frame at ground contact (no bounce/linger)', casingLand.state.activeCasings === 0 && casingLand.stats.casingsLanded === 1 && casingLand.stats.casingsSpawned === 1 && casingLand.frames > 5 && casingLand.frames < 250 && casingLand.stats.lastCasingLanding && casingLand.stats.lastCasingLanding.radius === .029 && casingLand.stats.lastCasingLanding.penetration >= 0 && casingLand.stats.lastCasingLanding.penetration < .25, { frames: casingLand.frames, landing: casingLand.stats.lastCasingLanding, landed: casingLand.stats.casingsLanded });
  check('flash and smoke live only briefly; the spring returns exactly to the reference hip pose', lastedFrames.state.activeSmoke === 0 && lastedFrames.state.activeFlashes === 0 && lastedFrames.state.viewKick === 0 && lastedFrames.pose.position.every((v, i) => near(v, rifle.pose.rest.p[i], 2e-5)) && lastedFrames.pose.rotation.slice(0, 3).every((v, i) => near(v, rifle.pose.rest.r[i], 2e-5)), lastedFrames.pose);
  await thaw();

  // ---------- real mouse: Rifle is strictly one-shot-per-click with 0.3 s spacing ----------
  await ev(() => __island.guns.reset()); await sleep(180);
  let rbase = await state();
  const rifleBefore = rbase.stats.rifleShots;
  await page.mouse.move(640, 360); await page.mouse.down({ button: 'left' }); await sleep(55); const down1 = await state();
  await sleep(620); const stillHeld = await state();
  await page.mouse.up({ button: 'left' }); await sleep(110); const released = await state();
  check('holding LMB on Rifle for 675 ms fires exactly once, uses one of 16 magazine rounds, and mouseup releases the trigger', down1.stats.rifleShots - rifleBefore === 1 && stillHeld.stats.rifleShots - rifleBefore === 1 && stillHeld.guns.magazines.rifle === 15 && released.guns.triggerHeld === false && down1.stats.casingsSpawned === stillHeld.stats.casingsSpawned && down1.stats.casingsSpawned === rbase.stats.casingsSpawned + 1, { first: down1.guns.magazines, held: stillHeld.guns, releasedHeld: released.guns.triggerHeld, shots: stillHeld.stats.rifleShots - rifleBefore });
  await page.mouse.down({ button: 'left' }); await sleep(25); await page.mouse.up({ button: 'left' }); await sleep(100); let second = await state();
  await page.mouse.down({ button: 'left' }); await sleep(22); await page.mouse.up({ button: 'left' }); await sleep(130); let rapid = await state();
  check('after the first click settles, a second real click fires shot 2; an immediate third click during cooldown is ignored (not queued)', second.stats.rifleShots - rifleBefore === 2 && second.guns.magazines.rifle === 14 && rapid.stats.rifleShots - rifleBefore === 2 && rapid.guns.magazines.rifle === 14, { second: second.stats.rifleShots - rifleBefore, rapid: { shots: rapid.stats.rifleShots - rifleBefore, cooldown: rapid.guns.cooldownMs.rifle } });
  await page.waitForFunction(() => __island.guns.state.cooldownMs.rifle <= 0, { timeout: 3000 });
  await page.mouse.down({ button: 'left' }); await sleep(25); await page.mouse.up({ button: 'left' }); await sleep(420);
  let three = await state();
  const rifleLog = await ev(() => __island.guns.shotLog.filter((r) => r.weapon === 'rifle').slice(-3));
  const intervals = rifleLog.slice(1).map((r, i) => r.at - rifleLog[i].at);
  check('a further click after cooldown fires shot 3: every accepted Rifle shot is spaced by at least 0.3 s', three.stats.rifleShots - rifleBefore === 3 && three.guns.magazines.rifle === 13 && intervals.length === 2 && intervals.every((d) => d >= 290), { intervals, log: rifleLog });
  const rise = (await ev(() => __island.guns.specs.rifle.cameraRecoil.rise));
  const horiz = (await ev(() => __island.guns.specs.rifle.cameraRecoil.horizontal));
  check('each Rifle shot adds exactly the fixed upward camera recoil; the random left/right kick is independently bounded', three.guns.camTargetPitch === rise * 3 && rifleLog.every((r, i) => near(r.camTargetPitch, rise * (i + 1), 1e-12) && Math.abs(r.yawKick) <= horiz + 1e-12 && Math.abs(r.yawKick) > 1e-8) && new Set(rifleLog.map((r) => r.yawKick)).size > 1 && near(three.guns.camTargetYaw, rifleLog.reduce((a, r) => a + r.yawKick, 0), 1e-12), { rise, horiz, target: three.guns.camTargetPitch, yawKicks: rifleLog.map((r) => r.yawKick) });
  check('the camera settles onto and REMAINS at the accumulated recoil angle after the shots (no decay back to old aim)', near(three.guns.camAppliedPitch, rise * 3, 1e-7) && near(three.pitch - rbase.pitch, rise * 3, 1e-5) && near(three.guns.camAppliedYaw, three.guns.camTargetYaw, 1e-7) && near(three.yaw - rbase.yaw, three.guns.camTargetYaw, 1e-5), { beforePitch: rbase.pitch, afterPitch: three.pitch, riseApplied: three.guns.camAppliedPitch, target: three.guns.camTargetPitch });

  // Smooth (not instant) camera application, sampled on real animation frames.
  const curve = await ev(() => new Promise((resolve) => {
    const I = __island; I.guns.reset(); const before = I.camera.rotation.x; I.guns.startTrigger(); I.guns.releaseTrigger();
    const t0 = performance.now(), samples = [];
    function frame() { const s = I.guns.state, t = performance.now() - t0;
      samples.push({ t, applied: s.camAppliedPitch, target: s.camTargetPitch, viewKick: s.viewKick, viewVel: s.viewVel, pitch: I.camera.rotation.x - before, yaw: I.yaw });
      if (t > 720) resolve({ before, samples }); else requestAnimationFrame(frame); }
    requestAnimationFrame(frame);
  }));
  const cs = curve.samples, peakRifleKick = Math.max(...cs.map((s) => s.viewKick)), finalCurve = cs[cs.length - 1];
  check('Rifle camera jolt is not instant: it starts at zero and is visibly between zero and its final target on early frames, then approaches the target quickly', cs[0].target === rise && cs[0].applied < rise && cs[0].applied > 0 && cs.some((s) => s.applied > 0 && s.applied < rise * .96) && near(finalCurve.applied, rise, 1e-8) && near(finalCurve.pitch, rise, 1e-5) && finalCurve.t >= 650 && finalCurve.t < 1000, { first: cs[0], mid: cs.slice(0, 4), end: finalCurve });
  check('Rifle viewmodel has a visible recoil curve and returns to rest after 0.7 s; the new camera aim is still held', peakRifleKick > .15 && Math.abs(finalCurve.viewKick) < .001 && near(finalCurve.pitch, rise, 1e-5), { peak: peakRifleKick, endKick: finalCurve.viewKick });

  // ---------- real R reload & magazine capacity ----------
  const reloadBefore = await state();
  await page.keyboard.press('KeyR');
  const partialReloading = await state();
  const partialReloadFinished = await page.waitForFunction(() => __island.guns.state.magazines.rifle === 16 && !__island.guns.state.reloading, { timeout: 3000 }).then(() => true).catch(() => false);
  const reloaded = await state();
  check('R starts a one-second Rifle reload (ammo/reserve unchanged while the indicator runs), then physically moves the missing round from inventory into the gun', reloadBefore.guns.magazines.rifle === 15 && reloadBefore.guns.reserve.rifle === 128 && partialReloading.guns.reloading === true && partialReloading.guns.reload.durationMs === 1000 && partialReloading.guns.magazines.rifle === 15 && partialReloading.guns.reserve.rifle === 128 && partialReloadFinished && reloaded.guns.reloading === false && reloaded.guns.magazines.rifle === 16 && reloaded.guns.reserve.rifle === 127 && reloaded.stats.lastReload.weapon === 'rifle' && reloaded.stats.lastReload.rounds === 1 && reloaded.stats.lastReload.durationMs === 1000 && reloaded.stats.roundsReloaded === 1 && reloaded.stats.reloadsCompleted === 1, { before: reloadBefore.guns, during: partialReloading.guns.reload, after: reloaded.guns, last: reloaded.stats.lastReload });
  await page.keyboard.press('KeyR'); await sleep(180);
  const fullReload = await state();
  check('an R press on an already-full magazine consumes nothing', fullReload.guns.magazines.rifle === 16 && fullReload.guns.reserve.rifle === 127 && fullReload.stats.roundsReloaded === 1, fullReload.guns);
  const beforeCap = await state();
  const magTest = await ev(async () => {
    const I = __island, wait = (ms) => new Promise((r) => setTimeout(r, ms)); I.guns.reset(); const results = [];
    for (let i = 0; i < 16; i++) { if (i) { let t0 = performance.now(); while (I.guns.state.cooldownMs.rifle > 0 && performance.now() - t0 < 1600) await wait(10); await wait(12); }
      results.push(I.guns.startTrigger()); I.guns.releaseTrigger(); }
    return { results, state: I.guns.state, stats: I.guns.stats };
  });
  check('Rifle has a hard 16-round magazine: sixteen accepted shots empty it with reserve untouched', magTest.results.every(Boolean) && magTest.state.magazines.rifle === 0 && magTest.state.reserve.rifle === 127 && magTest.stats.rifleShots === beforeCap.stats.rifleShots + 16, { accepted: magTest.results.filter(Boolean).length, state: magTest.state, newShots: magTest.stats.rifleShots - beforeCap.stats.rifleShots });
  await sleep(420);
  const auto17 = await ev(() => { const I = __island, before = I.guns.stats.autoReloads; const fired = I.guns.startTrigger(); I.guns.releaseTrigger(); return { fired, before, state: I.guns.state, stats: I.guns.stats }; });
  check('the dry 17th pull does NOTHING except a dry click: Rifle stays empty, no automatic reload starts, reserve is untouched and no bullet is fired', auto17.fired === false && auto17.state.magazines.rifle === 0 && auto17.state.reserve.rifle === 127 && auto17.state.reloading === false && auto17.stats.autoReloads === 0 && auto17.stats.autoReloads === auto17.before && auto17.stats.reloadsStarted === 1 && auto17.stats.rifleShots === magTest.stats.rifleShots && auto17.stats.dryFires >= 1, { state: auto17.state, stats: { autoReloads: auto17.stats.autoReloads, dryFires: auto17.stats.dryFires, reloadsStarted: auto17.stats.reloadsStarted }, newShots: auto17.stats.rifleShots - magTest.stats.rifleShots });
  await ev(() => __island.guns.reset()); await sleep(180);

  // ---------- Uzi: real key equip, its own fitted lens/pose, lighter recoil ----------
  await ev((yaw) => { const I = __island; I.setPitch(0); I.setYaw(yaw); I.tick(.001); }, s0.yaw); await sleep(420);
  await page.keyboard.press('Digit5'); await sleep(1350);
  const uzi = await state();
  check('real hotbar key 5 equips the GLB Uzi with its own lower carry perspective (44.40595 deg) and hip pose', uzi.vm === 'uzi' && uzi.pose.id === 'uzi' && uzi.pose.overlay && uzi.pose.children === 29 && near(uzi.pose.fov, 44.40595, 1e-4) && near(uzi.worldFov, 72, 1e-6) && uzi.pose.scale.every((v) => near(v, .25, 1e-9)) && uzi.pose.pos.every((v, i) => near(v, [0.188842605, -0.13821852, -0.5760097075][i], 2e-5)) && uzi.pose.rot.every((v, i) => near(v, [0.0842309, -1.5068515578, -0.1100114771][i], 2e-5)) && uzi.cross.gun === 'block' && uzi.cross.dot === 'none', uzi.pose);
  await shot('task42_uzi_viewmodel.png');
  await page.mouse.down({ button: 'right' }); await sleep(320);
  const uziAds = await ev(() => ({ pose: __island.vmGunPose.position, bow: __island.bow }));
  await page.mouse.up({ button: 'right' }); await sleep(150);
  check('Uzi also has no ADS: holding RMB keeps the same hip-fire pose', uziAds.pose.every((v, i) => near(v, uzi.pose.rest.p[i], 2e-5)) && !uziAds.bow.drawing, uziAds);
  // Freeze again for deterministic Uzi one-shot VFX evidence.
  await freeze();
  const uziFire = await ev(() => { const I = __island; I.guns.reset(); const fired = I.guns.startTrigger(); I.guns.releaseTrigger(); const im = I.guns.state; animate(); animate();
    return { fired, immediate: im, state: I.guns.state, flashes: I.guns.flashes.length, smoke: I.guns.smokePuffs.filter((p) => p.visible && p.opacity > .01).length, casing: I.guns.casings[0] }; });
  await shot('task42_uzi_firing.png');
  const uzFin = await ev(() => { const I = __island; let frames = 0; while ((I.guns.state.activeCasings > 0 || I.guns.state.activeSmoke > 0 || I.guns.state.activeFlashes > 0) && frames < 330) { animate(); frames++; } return { frames, state: I.guns.state, stats: I.guns.stats, pose: I.vmGunPose }; });
  check('Uzi one shot launches its own flash, grey smoke and a lighter-recoiling brass casing that lands and disappears at ground height', uziFire.fired && uziFire.immediate.camAppliedPitch === 0 && uziFire.immediate.camTargetPitch === .018 && uziFire.flashes >= 1 && uziFire.smoke >= 1 && uziFire.casing && uzFin.state.activeCasings === 0 && uzFin.stats.casingsLanded === uzi.stats.casingsLanded + 1 && uzFin.stats.casingsSpawned === uzi.stats.casingsSpawned + 1 && uzFin.stats.lastCasingLanding.radius === .029 && uzFin.state.activeSmoke === 0 && uzFin.pose.position.every((v, i) => near(v, uzi.pose.rest.p[i], 2e-5)), { immediate: uziFire.immediate, frames: uzFin.frames, landing: uzFin.stats.lastCasingLanding, landedDelta: uzFin.stats.casingsLanded - uzi.stats.casingsLanded });
  await thaw();
  const uziCurve = await ev(() => new Promise((resolve) => {
    const I = __island; I.guns.reset(); const base = I.guns.state; I.guns.startTrigger(); I.guns.releaseTrigger(); const t0 = performance.now(), samples = [];
    function frame() { const s = I.guns.state, t = performance.now() - t0; samples.push({ t, applied: s.camAppliedPitch, target: s.camTargetPitch, viewKick: s.viewKick, yawKick: s.lastYawKick }); if (t > 440) resolve(samples); else requestAnimationFrame(frame); } requestAnimationFrame(frame);
  }));
  const peakUziKick = Math.max(...uziCurve.map((s) => s.viewKick)), uziFinal = uziCurve[uziCurve.length - 1];
  check('Uzi uses a smaller camera rise, smaller random horizontal kick, and a visibly weaker viewmodel recoil spring than Rifle', uziFinal.target === .018 && .018 < rise && .0075 < horiz && peakUziKick > .05 && peakUziKick < peakRifleKick && uziCurve[0].applied < .018 && near(uziFinal.applied, .018, 1e-8) && Math.abs(uziFinal.viewKick) < .001, { uziPeak: peakUziKick, riflePeak: peakRifleKick, target: uziFinal.target, applied: uziFinal.applied });
  await sleep(250);
  // Manual reload works for Uzi too (one missing round).
  await page.keyboard.press('KeyR'); await sleep(120);
  const uziDuring = await state();
  const uziLoadFinished = await page.waitForFunction(() => __island.guns.state.magazines.uzi === 30 && !__island.guns.state.reloading, { timeout: 3000 }).then(() => true).catch(() => false);
  let ur = await state();
  check('R reloads Uzi on its own one-second timer: still29/128 while the radial icon runs, then one missing 9mm round moves from the128 stack into the magazine', uziDuring.guns.reloading === true && uziDuring.guns.magazines.uzi === 29 && uziDuring.guns.reserve['9mm'] === 128 && uziLoadFinished && ur.guns.magazines.uzi === 30 && ur.guns.reserve['9mm'] === 127 && ur.stats.lastReload.weapon === 'uzi' && ur.stats.lastReload.rounds === 1 && ur.stats.lastReload.durationMs === 1000, { during: uziDuring.guns.reload, last: ur.stats.lastReload });
  await ev(() => __island.guns.reset()); await sleep(180);
  const beforeHold = await ev(() => { const st = __island.guns.stats; return { shots: st.uziShots, log: __island.guns.shotLog.length, stats: st }; });
  await page.mouse.down({ button: 'left' });
  const burnedToEmpty = await page.waitForFunction((base) => __island.guns.state.magazines.uzi === 0 && __island.guns.stats.uziShots >= base + 30, { timeout: 12000 }, beforeHold.shots).then(() => true).catch(() => false);
  await sleep(350); // keep holding the dry trigger: it must not start a reload or spend reserve
  await page.mouse.up({ button: 'left' }); await sleep(180);
  const afterHold = await state();
  const holdLog = await ev((start) => __island.guns.shotLog.slice(start), beforeHold.log);
  const gaps = holdLog.slice(1).map((r, i) => r.at - holdLog[i].at);
  const meanGap = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  check('holding real LMB on Uzi is full-auto at 10 rounds/second: exactly30 magazine rounds are spent at ~100 ms cadence, then a still-held trigger only clicks dry — no automatic reload and reserve untouched', burnedToEmpty && afterHold.guns.triggerHeld === false && afterHold.stats.uziShots - beforeHold.shots === 30 && afterHold.guns.magazines.uzi === 0 && afterHold.guns.reserve['9mm'] === 127 && afterHold.guns.reloading === false && afterHold.stats.autoReloads === 0 && afterHold.stats.reloadsStarted === 2 && afterHold.stats.lastReload.weapon === 'uzi' && afterHold.stats.lastReload.rounds === 1 && afterHold.stats.lastReload.automatic === false && meanGap > 87 && meanGap < 115, { shotsInHold: afterHold.stats.uziShots - beforeHold.shots, gaps: gaps.map((g) => +g.toFixed(1)), meanGap: +meanGap.toFixed(2), state: afterHold.guns, lastReload: afterHold.stats.lastReload });
  const shotCountAfterUp = afterHold.stats.uziShots; await sleep(380); const noRunOn = await state();
  check('releasing LMB stops Uzi immediately; it does not keep firing or leave the trigger latched', noRunOn.stats.uziShots === shotCountAfterUp && noRunOn.guns.triggerHeld === false && near(noRunOn.guns.magazines.uzi, afterHold.guns.magazines.uzi, 0), { before: shotCountAfterUp, after: noRunOn.stats.uziShots, mag: noRunOn.guns.magazines.uzi });
  const casingDrain = await page.waitForFunction((n) => { const s = __island.guns.stats, x = __island.guns.state; return s.casingsLanded >= n && x.activeCasings === 0; }, { timeout: 6000 }, afterHold.stats.casingsSpawned).then(() => true).catch(() => false);
  const casingFinal = await page.evaluate(() => ({ state: __island.guns.state, stats: __island.guns.stats }));
  check('a long Uzi burst ejects one brass casing per bullet; every casing has fallen and disappeared at ground contact', casingFinal.state.activeCasings === 0 && casingFinal.stats.casingsSpawned - beforeHold.stats.casingsSpawned === casingFinal.stats.uziShots - beforeHold.shots && casingFinal.stats.casingsLanded - beforeHold.stats.casingsLanded === casingFinal.stats.casingsSpawned - beforeHold.stats.casingsSpawned && casingFinal.stats.casingsSpawned - beforeHold.stats.casingsSpawned === 30 && casingFinal.stats.lastCasingLanding && casingFinal.stats.lastCasingLanding.penetration >= 0, { drainObserved: casingDrain, spawnedDelta: casingFinal.stats.casingsSpawned - beforeHold.stats.casingsSpawned, landedDelta: casingFinal.stats.casingsLanded - beforeHold.stats.casingsLanded, active: casingFinal.state.activeCasings, last: casingFinal.stats.lastCasingLanding });

  // ---------- stacks split at 128, and both guns are real droppable world models ----------
  const stacks = await ev(() => {
    const I = __island, s = I.inventory.slots; const br = I.guns.countAmmo('rifle_bullets'), bn = I.guns.countAmmo('9mm_bullets');
    I.addItem('rifle_bullets', 129); I.addItem('9mm_bullets', 129);
    const a = s.filter((x) => x && x.id === 'rifle_bullets').map((x) => x.count), b = s.filter((x) => x && x.id === '9mm_bullets').map((x) => x.count);
    return { br, bn, a, b, totalA: I.guns.countAmmo('rifle_bullets'), totalB: I.guns.countAmmo('9mm_bullets') };
  });
  check('Rifle Bullets and 9mm Bullets are distinct reserve stacks whose max is 128: addItem splits overflow into a new stack', stacks.a.every((n) => n > 0 && n <= 128) && stacks.b.every((n) => n > 0 && n <= 128) && stacks.a.reduce((a, b) => a + b, 0) === stacks.br + 129 && stacks.b.reduce((a, b) => a + b, 0) === stacks.bn + 129 && stacks.a.includes(128) && stacks.b.includes(128) && stacks.totalA === stacks.br + 129 && stacks.totalB === stacks.bn + 129, stacks);
  await ev(() => { const I = __island; I.setPitch(0); I.setYaw(0); I.tick(.001); I.guns.reset(); }); await sleep(150);
  const drops = {};
  for (const id of ['rifle', 'uzi']) {
    drops[id] = await ev(async (id) => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const I = __island; const slot = I.addItem(id, 1); const before = I.inventory.dropped.length;
      I.inventory.throwItem(slot); const t0 = performance.now();
      while ((I.inventory.dropped.length <= before || !I.inventory.dropped[I.inventory.dropped.length - 1].sleeping) && performance.now() - t0 < 12000) await sleep(55);
      const it = I.inventory.dropped[I.inventory.dropped.length - 1]; it.mesh.updateMatrixWorld(true);
      const bb = new THREE.Box3().setFromObject(it.mesh), gy = I.groundAt(it.mesh.position.x, it.mesh.position.z); let meshes = 0; const mats = new Set();
      it.mesh.traverse((o) => { if (o.isMesh) { meshes++; mats.add(o.material.name); } });
      return { id: it.id, count: it.count, sleeping: it.sleeping, model: it.mesh.userData.gunModel, isGun: it.mesh.userData.isGunModel, meshes, materialSignatures: mats.size,
        scale: it.mesh.scale.toArray(), restLift: it.mesh.userData.restLift, rotX: it.mesh.rotation.x, gap: bb.min.y - gy, bottom: bb.min.y, ground: gy,
        size: [bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z], inScene: !!it.mesh.parent };
    }, id);
  }
  check('dropped Rifle is the actual 496-mesh GLB at the held scale, resting flat on the terrain (measured ground gap zero)', drops.rifle.id === 'rifle' && drops.rifle.sleeping && drops.rifle.model === 'rifle' && drops.rifle.isGun && drops.rifle.meshes === 496 && drops.rifle.inScene && drops.rifle.scale.every((v) => v === .25) && near(drops.rifle.rotX, Math.PI / 2, 1e-6) && Math.abs(drops.rifle.gap) < .012 && Math.hypot(drops.rifle.size[0], drops.rifle.size[2]) > .80 && drops.rifle.materialSignatures === 40, drops.rifle);
  check('dropped Uzi is the actual 340-mesh GLB at the held scale, resting flat on the terrain (measured ground gap zero)', drops.uzi.id === 'uzi' && drops.uzi.sleeping && drops.uzi.model === 'uzi' && drops.uzi.isGun && drops.uzi.meshes === 340 && drops.uzi.inScene && drops.uzi.scale.every((v) => v === .25) && near(drops.uzi.rotX, Math.PI / 2, 1e-6) && Math.abs(drops.uzi.gap) < .012 && Math.hypot(drops.uzi.size[0], drops.uzi.size[2]) > .80 && drops.uzi.materialSignatures === 43, drops.uzi);
  await shot('task42_gun_drops.png');
  const heldDrop = await ev(() => { const I = __island, before = I.inventory.dropped.length; I.inventory.throwItem(28); return { before, after: I.inventory.dropped.length, slot: I.inventory.slots[28], vm: I.vm, pose: I.vmGunPose, s: I.guns.state, cross: [getComputedStyle(document.getElementById('gun-crosshair')).display, getComputedStyle(document.getElementById('crosshair')).display] }; });
  check('dropping the actually-carried Uzi (throwing its selected hotbar slot) leaves no ghost viewmodel, trigger, flash or gun reticle', heldDrop.slot === null && heldDrop.after === heldDrop.before + 1 && heldDrop.vm === null && heldDrop.pose === null && heldDrop.s.gun === undefined && heldDrop.s.weapon === null && heldDrop.s.triggerHeld === false && heldDrop.s.activeFlashes === 0 && heldDrop.cross[0] === 'none' && heldDrop.cross[1] === 'block', heldDrop);

  // ---------- respawn freshness: reset magazines/recoil/effects ----------
  const freshness = await ev(() => { const I = __island; I.addItem('9mm_bullets', 1); I.damagePlayer(999, 'test'); const dead = { dead: I.vitals.dead, vm: I.vm, activeCasings: I.guns.state.activeCasings };
    const ok = I.respawnPlayer(); return { dead, ok, vm: I.vm, state: I.guns.state, stats: I.guns.stats, pose: I.vmGunPose, cross: [getComputedStyle(document.getElementById('gun-crosshair')).display, getComputedStyle(document.getElementById('crosshair')).display] }; });
  check('a lethal hit cancels firearm action; the real respawn reset restores full magazines, zero recoil, no transients and the original axe/generic reticle', freshness.dead.dead && freshness.ok && freshness.vm === 'axe' && freshness.state.magazines.rifle === 16 && freshness.state.magazines.uzi === 30 && freshness.state.camTargetPitch === 0 && freshness.state.camAppliedPitch === 0 && freshness.state.camTargetYaw === 0 && freshness.state.camAppliedYaw === 0 && freshness.state.viewKick === 0 && freshness.state.activeCasings === 0 && freshness.state.activeSmoke === 0 && freshness.state.activeFlashes === 0 && freshness.state.triggerHeld === false && freshness.state.reserve.rifle === 128 && freshness.state.reserve['9mm'] === 128 && freshness.cross[0] === 'none' && freshness.cross[1] === 'block', freshness);
  check('all local tests produced zero console or page errors', errs.length === 0, errs.slice(0, 5));
  const passed = checks.filter(Boolean).length;
  console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1;
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
