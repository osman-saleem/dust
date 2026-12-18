// Task 51 regression: first-person gun smoke is down-range world-like smoke,
// depth-tested behind the nearer opaque gun instead of rendered on top of it.
// Run: SHOT=1 node dbg/task51_gun_smoke_depth.js
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1900) : '')); };
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 }); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  const ev = (fn, ...args) => page.evaluate(fn, ...args);
  const shot = async (file) => { if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, file) }); };
  await page.goto(`${BASE}/index.html?room=smokedepth_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.guns && window.__island.multiplayer.online === true', { timeout: 60000 }); await sleep(800);
  await page.mouse.click(640, 360); await sleep(600);

  await ev(() => { const I = __island, s = I.inventory.slots; for (const [hot, id] of [[24, 'rifle'], [28, 'uzi']]) { const i = s.findIndex((x) => x && x.id === id); [s[hot], s[i]] = [s[i], s[hot]]; } renderSlots(); I.inventory.selectHotbar(0); });
  await sleep(1050);
  // Deterministic render stepping, after the real wall-clock equip animation.
  // Calls to animate() below render real frames with a fixed game dt and no
  // wall-clock rAF racing the screenshots.
  await ev(() => { window.__smokeRaf = window.requestAnimationFrame; window.__smokeDelta = clock.getDelta; window.requestAnimationFrame = () => 0; clock.getDelta = () => .025; });

  for (const [id, slot, puffs] of [['rifle', 0, 5], ['uzi', 4, 4]]) {
    if (id === 'uzi') { await ev(() => { equipViewmodel('uzi'); for (let i = 0; i < 40; i++) animate(); }); }
    const fired = await ev(() => { const I = __island, g = I.guns; I.setPitch(0); I.setYaw(.7); g.reset(); I.tick(.001); const ok = g.startTrigger(); g.releaseTrigger(); window.__smokeShotMuzzle = g.muzzleLocal(); return { ok, muzzle: window.__smokeShotMuzzle, state: g.state, puffs: g.smokePuffs }; });
    const materialOk = fired.ok && fired.puffs.length === puffs && fired.puffs.every((p) => p.depthTest === true && p.depthWrite === false && p.renderOrder > 10 && p.position[2] < fired.muzzle.z);
    check(`${id} shot spawns ${puffs} puffs in the gun overlay with depth testing on, depth writes off, drawn in the transparent pass and starting farther from the eye than the muzzle (camera -Z)`, materialOk, { muzzle: fired.muzzle, puffs: fired.puffs.map((p) => ({ z: p.position[2], depthTest: p.depthTest, depthWrite: p.depthWrite, order: p.renderOrder })) });

    // Advance to visible smoke after the brief flash is completely gone.
    const stepped = await ev(() => { const I = __island; for (let i = 0; i < 8; i++) animate(); return { flashes: I.guns.state.activeFlashes, puffs: I.guns.smokePuffs, tracers: I.guns.tracers.length }; });
    const visible = stepped.puffs.filter((p) => p.visible && p.opacity > .01);
    check(`${id} at .1–.2s the additive flash has expired, smoke is visible, and every visible puff has drifted farther down-range instead of toward the player's eye`, stepped.flashes === 0 && visible.length >= puffs - 1 && visible.every((p) => p.position[2] < fired.muzzle.z - .02), { muzzleZ: fired.muzzle.z, visible: visible.map((p) => ({ z: p.position[2], opacity: p.opacity, size: p.size })) });

    // GPU evidence. Render the real main scene plus gun overlay, capturing
    // pixels after each pass. gunMask = where the opaque gun changed the world
    // frame. smokeDelta = where visible smoke changed the gun-only frame.
    // Correct depth ordering must yield zero smoke over the opaque gun pixels
    // while still showing smoke outside the silhouette.
    const pixels = await ev(() => {
      const I = __island, r = I.renderer, gl = r.getContext();
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      const smoke = GUN_FX.smoke.map((s) => s.sprite);
      const saved = smoke.map((s) => s.visible);
      function capture(showSmoke, showGun) {
        for (let i = 0; i < smoke.length; i++) smoke[i].visible = showSmoke && saved[i];
        const vg = I.vmGroup, was = vg.visible; vg.visible = showGun;
        r.autoClear = true; r.render(scene, camera);
        if (showGun) { r.autoClear = false; r.clearDepth(); r.render(gunViewScene, gunViewCamera); r.autoClear = true; }
        vg.visible = was;
        const b = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, b);
        return b;
      }
      const world = capture(false, false), gunOnly = capture(false, true), smokeNow = capture(true, true);
      for (let i = 0; i < smoke.length; i++) smoke[i].visible = saved[i];
      r.render(scene, camera); r.autoClear = false; r.clearDepth(); r.render(gunViewScene, gunViewCamera); r.autoClear = true;
      let gunPixels = 0, smokePixels = 0, onOpaqueGun = 0, outsideGun = 0;
      const diff = (a, b, i) => Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
      for (let i = 0; i < w * h * 4; i += 4) {
        const gun = diff(gunOnly, world, i) > 12;
        const d = diff(smokeNow, gunOnly, i);
        if (gun) gunPixels++;
        if (d > 8) { smokePixels++; if (gun) onOpaqueGun++; else outsideGun++; }
      }
      return { w, h, gunPixels, smokePixels, onOpaqueGun, outsideGun };
    });
    // A handful of pixels at antialiased silhouette/translucent trim edges can
    // legitimately receive the billboard. The old always-on-top path covered
    // ~3,200–3,600 gun pixels (well over a quarter of all smoke); depth-tested
    // smoke leaves only this sub-2% fringe, while still showing outside.
    check(`${id} GPU frame proof: the nearer gun occludes its smoke (only <3% silhouette fringe remains, down from thousands of bleed-through pixels) and real smoke is still visible outside it`, pixels.gunPixels > 1000 && pixels.smokePixels > 200 && pixels.onOpaqueGun < pixels.smokePixels * .03 && pixels.outsideGun > 200, pixels);
    if (process.env.SHOT) { await sleep(80); await shot(`task51_smoke_${id}.png`); }
    await ev(() => __island.guns.reset());
  }

  check('no console or page errors during smoke spawning, drift, depth-tested overlay rendering or screenshots', errs.length === 0, errs.slice(0, 4));
  await ev(() => { window.requestAnimationFrame = window.__smokeRaf; clock.getDelta = window.__smokeDelta; });
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1; await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
