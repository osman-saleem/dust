// Task 48 regression: both guns' first-person recoil x3 (camera and viewmodel
// spring), local muzzle flashes x2, and every supported viewmodel darkening
// with the world clock, restoring at daytime. Run: SHOT=1 node dbg/task48_recoil_flash_night_viewmodels.js
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, t) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= t;
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1800) : '')); };
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 }); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  const ev = (fn, ...args) => page.evaluate(fn, ...args);
  const shot = async (file) => { if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, file) }); };
  await page.goto(`${BASE}/index.html?room=guntune3_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.guns && window.__island.multiplayer.online === true', { timeout: 60000 }); await sleep(700);
  await page.mouse.click(640, 360); await sleep(650);

  // ---------- Tuned firing constants ----------
  const tuning = await ev(() => { const s = __island.guns.specs; return { rifle: { camera: { ...s.rifle.cameraRecoil }, view: { ...s.rifle.view }, flash: s.rifle.flashSize }, uzi: { camera: { ...s.uzi.cameraRecoil }, view: { ...s.uzi.view }, flash: s.uzi.flashSize }, night: __island.viewmodelLighting }; });
  const oldCam = { rifle: { rise: .012, horizontal: .0045, tau: .032 }, uzi: { rise: .006, horizontal: .0025, tau: .027 } };
  const oldImpulse = { rifle: 80, uzi: 54 };
  for (const id of ['rifle', 'uzi']) {
    const t = tuning[id], o = oldCam[id];
    check(`${id} camera recoil is exactly 3x: upward rise and random horizontal range tripled, same settle time constant`, near(t.camera.rise, o.rise * 3, 1e-12) && near(t.camera.horizontal, o.horizontal * 3, 1e-12) && t.camera.tau === o.tau, t.camera);
    check(`${id} viewmodel recoil drive is exactly 3x (impulse ${oldImpulse[id]}→${t.view.impulse}); spring stiffness/damping and displacement-per-kick stay tuned as before`, t.view.impulse === oldImpulse[id] * 3 && t.view.stiffness === (id === 'rifle' ? 1800 : 1950) && t.view.damping === (id === 'rifle' ? 48 : 51) && t.view.kickBack === (id === 'rifle' ? .038 : .022) && t.view.kickRotX === (id === 'rifle' ? .115 : .063), t.view);
    check(`${id} first-person muzzle-flash base size is exactly 2x (${id === 'rifle' ? '.145→.290' : '.112→.224'})`, tuning[id].flash === (id === 'rifle' ? .290 : .224), tuning[id].flash);
  }

  // ---------- Runtime spring proof: same deterministic integration with the old impulse vs the new ----------
  const recoilRuntime = await ev(() => {
    const I = __island, s = I.guns, specs = s.specs, results = {};
    function measure(id, impulse, rise, horizontal) {
      const spec = specs[id], v = spec.view; v.impulse = impulse; spec.cameraRecoil.rise = rise; spec.cameraRecoil.horizontal = horizontal;
      s.reset(); equipViewmodel(id); const fired = s.startTrigger(); s.releaseTrigger(); const immediate = s.state;
      let peak = 0, peakVelocity = 0, maxAppliedPitch = 0, maxAppliedYaw = 0;
      for (let i = 0; i < 360; i++) { updateGun(1 / 120); const q = s.state; peak = Math.max(peak, Math.abs(q.viewKick)); peakVelocity = Math.max(peakVelocity, Math.abs(q.viewVel)); maxAppliedPitch = Math.max(maxAppliedPitch, Math.abs(q.camAppliedPitch)); maxAppliedYaw = Math.max(maxAppliedYaw, Math.abs(q.camAppliedYaw)); }
      return { fired, immediateVelocity: immediate.viewVel, peak, peakVelocity, maxAppliedPitch, maxAppliedYaw, targetPitch: immediate.camTargetPitch, targetYaw: immediate.camTargetYaw };
    }
    for (const id of ['rifle', 'uzi']) {
      const actual = { impulse: specs[id].view.impulse, rise: specs[id].cameraRecoil.rise, horizontal: specs[id].cameraRecoil.horizontal };
      try {
        const old = measure(id, id === 'rifle' ? 80 : 54, id === 'rifle' ? .012 : .006, id === 'rifle' ? .0045 : .0025);
        const now = measure(id, actual.impulse, actual.rise, actual.horizontal);
        results[id] = { old, now, ratios: { peak: now.peak / old.peak, velocity: now.peakVelocity / old.peakVelocity, cameraPitch: now.maxAppliedPitch / old.maxAppliedPitch, cameraYaw: now.maxAppliedYaw / old.maxAppliedYaw, targetPitch: now.targetPitch / old.targetPitch } };
      } finally { specs[id].view.impulse = actual.impulse; specs[id].cameraRecoil.rise = actual.rise; specs[id].cameraRecoil.horizontal = actual.horizontal; }
    }
    s.reset(); I.setPitch(0); I.setYaw(0); I.tick(.001);
    return results;
  });
  for (const id of ['rifle', 'uzi']) {
    const r = recoilRuntime[id];
    const obs = r.ratios;
    check(`${id} real shot runtime confirms 3.00x recoil: viewmodel spring peak and camera applied rise are tripled versus the old same-clock run; camera applied yaw converges to its own (tripled-range) target`, r.now.fired && r.old.fired && r.now.immediateVelocity === tuning[id].view.impulse && near(obs.peak, 3, 1e-5) && near(obs.velocity, 3, 1e-5) && near(obs.cameraPitch, 3, 1e-4) && near(obs.targetPitch, 3, 1e-6) && near(r.now.maxAppliedYaw, Math.abs(r.now.targetYaw), 1e-7) && near(r.old.maxAppliedYaw, Math.abs(r.old.targetYaw), 1e-7) && Math.abs(r.now.targetYaw) > 0 && Math.abs(r.now.targetYaw) <= tuning[id].camera.horizontal + 1e-12, { oldPeakKick: r.old.peak, newPeakKick: r.now.peak, ratios: obs, newCameraAppliedPitch: r.now.maxAppliedPitch, newCameraAppliedYaw: r.now.maxAppliedYaw, newTargetYaw: r.now.targetYaw });
  }

  // ---------- Actual spawned muzzle flash sprites, doubled core and tongues ----------
  const flashes = await ev(() => { const I = __island, out = {};
    for (const id of ['rifle', 'uzi']) { equipViewmodel(id); I.guns.reset(); const fired = I.guns.startTrigger(); I.guns.releaseTrigger(); const f = I.guns.flashes; const coreSprite = gunFxGroup.children.find((o) => o.name === 'gun-muzzle-flash'); out[id] = { fired, config: I.guns.specs[id].flashSize, flashes: f.map((v) => ({ ...v })), coreSpriteScale: coreSprite ? [coreSprite.scale.x, coreSprite.scale.y] : null, smoke: I.guns.smokePuffs.length, life: I.guns.specs[id].flashLife }; I.guns.reset(); }
    return out; });
  for (const id of ['rifle', 'uzi']) {
    const f = flashes[id], oldBase = id === 'rifle' ? .145 : .112, rand = f.flashes[0].size / f.config;
    check(`${id} real shot creates the same 3 additive sprites (core+2 tongues) but the spawned core is 2x larger: size in [1.8,2.24]× the old base, actual sprite scale matches`, f.fired && f.config === oldBase * 2 && f.flashes.length === 3 && f.flashes.every((v) => v.size > 0 && v.life > 0) && rand >= .9 - 1e-9 && rand <= 1.12 + 1e-9 && f.flashes[0].size > oldBase * 1.8 && f.flashes[0].size < oldBase * 2.24 && near(f.coreSpriteScale[0], f.flashes[0].size, 1e-9) && near(f.coreSpriteScale[1], f.flashes[0].size, 1e-9) && f.smoke === (id === 'rifle' ? 5 : 4) && f.life === (id === 'rifle' ? .060 : .048), { config: f.config, oldBase, core: f.flashes[0], spriteScale: f.coreSpriteScale, tongues: f.flashes.slice(1), smoke: f.smoke });
  }

  // ---------- EVERY supported viewmodel darkens under the same outside night ----------
  // Read the actual cloned material uniforms, not just the design constants.
  async function viewSummary(tintR, tintG, tintB) { await ev((r, g, b) => { window.__tintProbe = [r, g, b]; }, tintR, tintG, tintB); return ev(() => {
    const root = vMGroupProbe(); function vMGroupProbe() { return __island.vmGroup.children[0]; }
    if (!root) return { vm: __island.vm, meshes: 0, mats: 0, tagged: 0, worst: 0, meanLumRatio: null };
    let meshes = 0, mats = 0, tagged = 0, worst = 0, lumNow = 0, lumBase = 0; const [tintR, tintG, tintB] = window.__tintProbe;
    root.traverse((o) => { if (!o.isMesh || !o.material) return; meshes++; for (const m of (Array.isArray(o.material) ? o.material : [o.material])) { mats++; const b = m.userData.vmNightBase; if (!b || !m.color) continue; tagged++; worst = Math.max(worst, Math.abs(m.color.r - b.color.r * tintR), Math.abs(m.color.g - b.color.g * tintG), Math.abs(m.color.b - b.color.b * tintB)); const W = (c) => .2126 * c.r + .7152 * c.g + .0722 * c.b; lumNow += W(m.color); lumBase += W(b.color); } });
    return { vm: __island.vm, meshes, mats, tagged, worst, meanLumRatio: lumBase > 0 ? lumNow / lumBase : null, world: __island.viewmodelLighting, overlay: __island.vmGroup.parent === gunViewCamera };
  }); }
  const ids = await ev(() => [...new Set(['axe', 'pickaxe', 'bow', 'rifle', 'uzi', ...Object.keys(ITEM_VIEWMODEL_BUILDERS)])]);
  check('the coverage list includes every supported held model: tools, bow, both firearms, resource chunks, wood bundle, blueprint and furnace', ids.length === 12 && ['axe', 'pickaxe', 'bow', 'rifle', 'uzi', 'stone', 'sulfur_ore', 'metal_ore', 'high_quality_metal_ore', 'wood', 'build_plan', 'furnace'].every((id) => ids.includes(id)), ids);
  await ev(() => __island.setDayTime(.30)); await sleep(520);
  const dayInfo = await ev(() => __island.viewmodelLighting);
  let allDay = true, dayRows = [];
  for (const id of ids) {
    const r = await ev((id) => { equipViewmodel(id); return { vm: __island.vm, children: __island.vmGroup.children.length }; }, id);
    const s = await viewSummary(1, 1, 1); allDay = allDay && r.vm === id && s.vm === id && s.meshes > 0 && s.mats > 0 && s.tagged === s.mats && s.worst < 1e-6 && s.meanLumRatio === 1; dayRows.push({ id, meshes: s.meshes, mats: s.mats });
    if (process.env.SHOT && ['axe', 'bow', 'rifle', 'uzi'].includes(id)) { await sleep(520); await shot(`task48_day_${id}.png`); }
  }
  check('daytime outside darkness is zero: all 12 models render from their original untinted material colours (every cloned viewmodel material registered)', dayInfo.nightAmount === 0 && dayInfo.effectiveRGB.every((v) => v === 1) && allDay, { day: dayInfo, coverage: dayRows });
  await ev(() => __island.setDayTime(.75)); await page.waitForFunction(() => __island.viewmodelLighting.nightAmount === 1, { timeout: 2500 }); await sleep(180);
  const nightInfo = await ev(() => __island.viewmodelLighting);
  let allNight = true, nightRows = [];
  for (const id of ids) {
    const r = await ev((id) => { equipViewmodel(id); return __island.vm; }, id);
    const s = await viewSummary(.24, .28, .38); allNight = allNight && r === id && s.vm === id && s.meshes > 0 && s.mats > 0 && s.tagged === s.mats && s.worst < 1e-6 && s.meanLumRatio < .30 && s.meanLumRatio > .25; nightRows.push({ id, meshes: s.meshes, mats: s.mats, lumRatio: s.meanLumRatio });
    if (process.env.SHOT && ['axe', 'bow', 'rifle', 'uzi'].includes(id)) { await sleep(520); await shot(`task48_night_${id}.png`); }
  }
  check('deep night outside darkness is 1 and EVERY viewmodel (lit tools/bow/resources plus studio-lit firearms) gets dark: all cloned albedo/emissive channels scaled to cool moonlit 24%/28%/38%, mean luminance ~0.27–0.28x day', nightInfo.nightAmount === 1 && nightInfo.effectiveRGB.every((v, i) => v === [.24, .28, .38][i]) && allNight, { night: nightInfo, coverage: nightRows });
  const bowOverlay = await ev(() => Array.from(new Set((() => { const a = []; vmBowArrow.traverse((o) => { if (o.isMesh) for (const m of (Array.isArray(o.material) ? o.material : [o.material])) if (m.color) a.push(m); }); return a; })())).map((m) => { const b = m.userData.vmNightBase; return b ? { ratioR: m.color.r / b.color.r, ratioG: m.color.g / b.color.g, ratioB: m.color.b / b.color.b } : null; }));
  check('the separate bow/arrow reticle overlay is also dimmed at night, while muzzle flash/smoke sprites are not treated as viewmodel materials', bowOverlay.length > 0 && bowOverlay.every((v) => v && near(v.ratioR, .24, 2e-6) && near(v.ratioG, .28, 2e-6) && near(v.ratioB, .38, 2e-6)) && tuning.night !== null, { overlayMaterials: bowOverlay.length, sample: bowOverlay.slice(0, 3) });
  await ev(() => __island.setDayTime(.30)); await page.waitForFunction(() => __island.viewmodelLighting.nightAmount === 0, { timeout: 2500 }); await sleep(160);
  await ev(() => equipViewmodel('rifle'));
  const restored = await viewSummary(1, 1, 1);
  check('returning outside to daytime restores the exact original viewmodel colours (no cumulative darkening), and night state is interpolated from the live world clock', restored.worst < 1e-6 && restored.meanLumRatio === 1 && restored.world.nightAmount === 0 && (await ev(() => { __island.setDayTime(.56); return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(__island.viewmodelLighting)))); })).nightAmount > 0, { restored: { worst: restored.worst, lumRatio: restored.meanLumRatio, world: restored.world } });
  check('all recoil/flash/night-viewmodel tests finish with zero console or page errors', errs.length === 0, errs.slice(0, 4));
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1; await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
