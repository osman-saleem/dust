// Pose Editor follow-up probe: real keyframe deletion (built-in + custom) and
// world-model tuning against the live game's BlockyPlayer avatar, free world
// camera, persistence and application to an actual remote player.
const fs = require('fs');
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const OUT = path.join(__dirname, 'pose_tuner_keyframe_shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const close = (a, b, eps = 0.002) => Math.abs(a - b) <= eps;
const vecClose = (a, b, eps = 0.002) => a.length === b.length && a.every((v, i) => close(v, b[i], eps));
const D2R = Math.PI / 180;
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1600) : '')); };
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 600000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1500, height: 940, deviceScaleFactor: 1 });
  const errors = [];
  const watch = (pg, label) => {
    pg.on('pageerror', (e) => { errors.push(label + ': ' + e.message); console.log('PAGEERROR', label, e.message); });
    pg.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) { errors.push(label + ': ' + m.text()); console.log('CONSOLE', label, m.text()); } });
  };
  // Hermetic code-default checks: the owner's tuned shipped override file is
  // normal-play data; serve an empty file on every probe page (editor + remote
  // peer) so it cannot leak into the stock-key/default expectations. Browser
  // save/reload still runs for real through localStorage.
  async function hermetic(pg) {
    await pg.setRequestInterception(true);
    pg.on('request', (req) => {
      if (/operator_grip_overrides\.json(\?|$)/.test(req.url())) req.respond({ status: 200, contentType: 'application/json', body: '{}' }).catch(() => {});
      else req.continue().catch(() => {});
    });
  }
  await hermetic(page);
  watch(page, 'editor');

  async function load() {
    await page.goto(BASE + '/pose-tuner.html', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__poseTunerReady === true', { timeout: 180000 });
    await sleep(650);
  }
  async function select(id, value) {
    await page.evaluate(({ id, value }) => { const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); }, { id, value });
    await sleep(700);
  }
  async function setTime(value) {
    await page.evaluate((value) => { const el = document.getElementById('anim-time'); el.value = String(value); el.dispatchEvent(new Event('input', { bubbles: true })); }, value);
    await sleep(600);
  }
  async function setSlider(key, axis, value) {
    await page.evaluate(({ key, axis, value }) => { const el = document.querySelector(`input[data-vec="${key}"][data-axis="${axis}"]`); if (!el) throw new Error('missing ' + key + '[' + axis + ']'); el.value = String(value); el.dispatchEvent(new Event('input', { bubbles: true })); }, { key, axis, value });
    await sleep(550);
  }
  async function clickChip(label) {
    const ok = await page.evaluate((label) => { const el = [...document.querySelectorAll('.key-chip')].find((c) => c.textContent.includes(label)); if (!el) return false; el.click(); return true; }, label);
    if (!ok) throw new Error('no chip ' + label);
    await sleep(700);
  }
  const chips = () => page.evaluate(() => [...document.querySelectorAll('.key-chip')].map((c) => ({ text: c.textContent.replace(/\s+/g, ' ').trim(), index: Number(c.dataset.keyIndex), t: Number(c.dataset.keyT), stock: c.classList.contains('stock'), edited: c.classList.contains('edited'), active: c.classList.contains('active') })));
  const readVm = () => page.evaluate(() => { const w = window.poseTuner.win; return { p: JSON.parse(w.eval('JSON.stringify(vmGroup.position.toArray())')), r: JSON.parse(w.eval('JSON.stringify(vmGroup.rotation.toArray().slice(0, 3))')), s: JSON.parse(w.eval('JSON.stringify(vmGroup.scale.toArray())')) }; });
  const stockPose = (id, clip, t) => page.evaluate(({ id, clip, t }) => window.poseTuner.tuner.animStockPose(id, clip, t), { id, clip, t });
  const world = () => page.evaluate(() => window.poseTuner.tuner.world());

  // ================= real delete of a built-in keyframe =================
  await load();
  await select('item-select', 'axe'); await select('anim-clip-select', 'swing_tool');
  let cs = await chips();
  check('Axe swing starts with five stock keys and no authored data', cs.length === 5 && cs.every((c) => c.stock && !c.edited) && (await page.evaluate(() => (window.poseTuner.tuner.animList('axe').swing_tool || []).length)) === 0, cs);
  await clickChip('Hit');
  const hitBase = await readVm();
  const hitStock = await stockPose('axe', 'swing_tool', 0.5);
  let st = await page.evaluate(() => ({ raw: window.poseTuner.tuner.animList('axe').swing_tool, del: window.poseTuner.tuner.animDeletedStock('axe', 'swing_tool'), btn: document.getElementById('anim-del-key').textContent, disabled: document.getElementById('anim-del-key').disabled }));
  check('Selecting the built-in Hit key enables the same red Delete selected key button used for custom keys',
    st.btn === 'Delete selected key' && st.disabled === false && st.raw.length === 5 && st.del.length === 0 && vecClose(hitBase.p, hitStock.p, 0.0006) && vecClose(hitBase.r, hitStock.r, 0.0006), st);
  await page.evaluate(() => document.getElementById('anim-del-key').click()); await sleep(750);
  cs = await chips();
  st = await page.evaluate(() => ({ raw: window.poseTuner.tuner.animList('axe').swing_tool || [], del: window.poseTuner.tuner.animDeletedStock('axe', 'swing_tool'), status: document.getElementById('anim-status').textContent, btn: document.getElementById('anim-clear-clip').textContent }));
  check('Delete removes Hit from the timeline and records a real deletion instead of merely resetting its values',
    cs.length === 4 && !cs.some((c) => /Hit/.test(c.text)) && cs.map((c) => c.text).join('|') === '◆ Rest 0.0%|◆ Windup 27.0%|◆ Follow-through 69.0%|◆ Rest 100.0%' && st.del.length === 1 && close(st.del[0], 0.5, 1e-9) && st.raw.length === 4 && /1 deleted/.test(st.status) && st.btn === 'Reset clip to stock', { chips: cs, rawTimes: st.raw.map((k) => k.t), deleted: st.del, status: st.status });
  await setTime(0.46);
  const vmRemoved = await readVm();
  const windStock = await stockPose('axe', 'swing_tool', 0.27), followStock = await stockPose('axe', 'swing_tool', 0.69);
  const u = (0.46 - 0.27) / (0.69 - 0.27), lerp3 = (a, b) => a.map((n, i) => n + (b[i] - n) * u);
  const expectedRemoved = { p: lerp3(windStock.p, followStock.p), r: lerp3(windStock.r, followStock.r), s: lerp3(windStock.s, followStock.s) };
  check('With Hit deleted, the real 46% preview no longer uses the hit pose; it interpolates Windup -> Follow-through instead',
    vecClose(vmRemoved.p, expectedRemoved.p, 0.002) && vecClose(vmRemoved.r, expectedRemoved.r, 0.003) && vecClose(vmRemoved.s, expectedRemoved.s, 0.003) && Math.hypot(vmRemoved.p[0] - hitStock.p[0], vmRemoved.p[1] - hitStock.p[1], vmRemoved.p[2] - hitStock.p[2]) > 0.1,
    { at46: vmRemoved, expected: expectedRemoved, removedStockHit: hitStock });
  await setTime(0); const vmRestAfterDelete = await readVm(), restStock = await stockPose('axe', 'swing_tool', 0);
  await setTime(0.69); const vmFollowAfterDelete = await readVm();
  check('Remaining stock keys still render: Rest at 0% and Follow-through at 69% stay anchored',
    vecClose(vmRestAfterDelete.p, restStock.p, 0.001) && vecClose(vmRestAfterDelete.r, restStock.r, 0.001) && vecClose(vmFollowAfterDelete.p, followStock.p, 0.002) && vecClose(vmFollowAfterDelete.r, followStock.r, 0.003), { rest: vmRestAfterDelete, restStock, follow: vmFollowAfterDelete, followStock });
  await page.evaluate(() => document.getElementById('anim-clear-clip').click()); await sleep(750);
  cs = await chips(); st = await page.evaluate(() => ({ raw: (window.poseTuner.tuner.animList('axe').swing_tool || []).length, del: window.poseTuner.tuner.animDeletedStock('axe', 'swing_tool').length }));
  await setTime(0.46); const vmRestored = await readVm(), restoredStock = await stockPose('axe', 'swing_tool', 0.46);
  check('Reset clip to stock restores the deleted built-in Hit key and the exact original non-linear swing',
    cs.length === 5 && cs.some((c) => /Hit 50.0%/.test(c.text)) && st.raw === 0 && st.del === 0 && vecClose(vmRestored.p, restoredStock.p, 0.001) && vecClose(vmRestored.r, restoredStock.r, 0.002), { chips: cs, vmRestored, restoredStock });
  await clickChip('Hit'); await page.evaluate(() => document.getElementById('anim-del-key').click()); await sleep(700);
  await page.evaluate(() => document.getElementById('save-local').click()); await sleep(350);
  await load(); await select('item-select', 'axe'); await select('anim-clip-select', 'swing_tool');
  cs = await chips(); st = await page.evaluate(() => ({ del: window.poseTuner.tuner.animDeletedStock('axe', 'swing_tool'), raw: window.poseTuner.tuner.animList('axe').swing_tool || [] }));
  await setTime(0.46); const vmReloadRemoved = await readVm();
  check('A deleted built-in key stays deleted after browser save + reload, with the same interpolated swing',
    cs.length === 4 && !cs.some((c) => /Hit 50.0%/.test(c.text)) && st.del.length === 1 && close(st.del[0], 0.5, 1e-9) && st.raw.length === 4 && vecClose(vmReloadRemoved.p, expectedRemoved.p, 0.002) && vecClose(vmReloadRemoved.r, expectedRemoved.r, 0.003), { chips: cs, deleted: st.del, vm: vmReloadRemoved, expected: expectedRemoved });
  await page.evaluate(() => document.getElementById('anim-clear-clip').click()); await sleep(750);
  cs = await chips();
  check('Resetting the clip clears tombstones and returns to the clean five-key Axe stock timeline',
    cs.length === 5 && cs.every((c) => c.stock && !c.edited && c.index === -1) && (await page.evaluate(() => window.poseTuner.tuner.animDeletedStock('axe', 'swing_tool').length)) === 0, cs);

  // ================= actual BlockyPlayer world preview =================
  const liveLoopSource = fs.readFileSync(path.join(__dirname, '..', 'client', 'stages', '17-loop-multiplayer.js'), 'utf8');
  check('live remote-player creation code uses player-models.js BlockyPlayer, not the Operator rig',
    /const avatar = new BlockyPlayer\(\{ id: p\.id/.test(liveLoopSource) && !/\?\s*operatorCreateAvatar\(\{ id: p\.id/.test(liveLoopSource), { blockyCreation: /new BlockyPlayer\(\{ id: p\.id/.test(liveLoopSource), operatorCreation: /operatorCreateAvatar\(\{ id: p\.id/.test(liveLoopSource) });
  await page.evaluate(() => { const w = window.poseTuner.win; w.__island.setDayTime(0.25); w.eval('updateSky(0.016)'); document.getElementById('mode-world').click(); }); await sleep(1800);
  let mode = await page.evaluate(() => {
    const t = window.poseTuner.tuner, w = window.poseTuner.win, I = w.__island, c = window.poseTuner.current;
    return { mode: window.poseTuner.state.mode, current: c && c.mode, id: window.poseTuner.state.id, items: [...document.querySelectorAll('#item-select option')].map((o) => o.value),
      worldIds: t.worldHoldables(), canonical: w.DustRules.holdableItemIds(I.items), uiWorldIds: window.poseTuner.worldIds, info: t.world(), camUi: !document.getElementById('world-camera-ui').classList.contains('hidden'), camButtons: [...document.querySelectorAll('[data-world-cam]')].map((b) => b.dataset.worldCam),
      poseText: document.getElementById('pose-card').innerText, animText: document.getElementById('anim-card').innerText, partsDisplay: getComputedStyle(document.getElementById('parts-card')).display,
      operatorThird: I.operator.thirdPerson, vmVisible: w.eval('vmGroup.visible'), blockyVisible: w.eval('OP_TUNER_BLOCKY && OP_TUNER_BLOCKY.root.visible'), operatorVisible: w.eval('OP_LOCAL_AVATAR ? OP_LOCAL_AVATAR.root.visible : false') };
  });
  check('WORLD AVATAR mode renders the real BlockyPlayer used by live remote players, not the dormant Operator rig',
    mode.mode === 'world' && mode.current === 'world' && mode.info.avatarModel === 'blocky-voxel-player' && mode.info.avatarId === 'pose-tuner-world' && mode.blockyVisible === true && mode.operatorVisible === false && mode.operatorThird === false && mode.vmVisible === false && mode.info.holder && mode.info.holder.visible === true,
    { mode: mode.mode, info: mode.info, blockyVisible: mode.blockyVisible, operatorVisible: mode.operatorVisible, operatorThird: mode.operatorThird, vmVisible: mode.vmVisible });
  check('World item selector lists every canonical ITEMS holdable (all 38: new tools, hammer, deployables, materials, consumables, ammo, guns) derived live from ITEMS',
    JSON.stringify(mode.items) === JSON.stringify(mode.canonical) && JSON.stringify(mode.worldIds) === JSON.stringify(mode.canonical) && JSON.stringify(mode.uiWorldIds) === JSON.stringify(mode.canonical) &&
    mode.items.length === 38 && ['rock', 'torch', 'stone_axe', 'stone_pickaxe', 'hammer', 'metal_door', 'armored_door', 'sleeping_bag', 'tool_cupboard', 'cloth', 'bandage', 'c4', 'berries', 'rifle', 'uzi'].every((id) => mode.items.includes(id)) &&
    /BlockyPlayer/.test(mode.poseText) && /player-models\.js/.test(mode.poseText) && /BlockyPlayer clip/.test(mode.animText) && !/Operator rig/.test(mode.poseText) && !/axe, pickaxe, bow, rifle and uzi/.test(mode.poseText),
    { n: mode.items.length, items: mode.items, missing: mode.canonical.filter((id) => !mode.items.includes(id)), pose: mode.poseText.slice(0, 260) });
  check('World camera overlay is present in world mode with drag/pan/zoom/WASD hints and preset buttons',
    mode.camUi === true && JSON.stringify(mode.camButtons) === JSON.stringify(['front', 'back', 'left', 'right', 'top', 'reset']) && /Drag: orbit/.test(await page.evaluate(() => document.querySelector('.cam-hint').innerText)) && mode.partsDisplay === 'none', { camUi: mode.camUi, camButtons: mode.camButtons, partsDisplay: mode.partsDisplay });
  await select('item-select', 'axe'); await sleep(250);
  let wi = await world();
  const axeCfg0 = await page.evaluate(() => window.poseTuner.tuner.worldCfg('axe'));
  check('Axe world grip starts at built-in BlockyPlayer hold: real held axe group at zero offset/rotation, scale 1',
    axeCfg0.off.every((n) => n === 0) && axeCfg0.rot.every((n) => n === 0) && vecClose(axeCfg0.scale, [1, 1, 1], 1e-6) && wi.id === 'axe' && wi.avatarModel === 'blocky-voxel-player' && vecClose(wi.holder.position, [0, 0, 0], 1e-6) && vecClose(wi.holder.rotation, [0, 0, 0], 1e-6) && vecClose(wi.holder.scale, [1, 1, 1], 1e-6), { cfg: axeCfg0, holder: wi.holder });

  await setSlider('world-p', 0, 0.05); await setSlider('world-r', 1, 10); await setSlider('world-s', 0, 1.15);
  wi = await world(); let axeCfg = await page.evaluate(() => window.poseTuner.tuner.worldCfg('axe'));
  check('World sliders move, rotate and scale the real Axe prop on the BlockyPlayer model',
    close(axeCfg.off[0], 0.05, 0.001) && close(axeCfg.rot[1], 10 * D2R, 0.002) && close(axeCfg.scale[0], 1.15, 0.001) && close(wi.holder.position[0], 0.05, 0.001) && close(wi.holder.rotation[1], 10 * D2R, 0.002) && close(wi.holder.scale[0], 1.15, 0.001) && vecClose(wi.holder.position.slice(1), [0, 0], 0.001),
    { cfg: axeCfg, holder: wi.holder });
  await page.screenshot({ path: path.join(OUT, '06_world_avatar_axe_grip.png'), type: 'png' });
  await page.evaluate(() => document.getElementById('world-reset-grip').click()); await sleep(750);
  axeCfg = await page.evaluate(() => window.poseTuner.tuner.worldCfg('axe')); wi = await world();
  check('Reset world grip restores the Axe to BlockyPlayer code default and zeroes the actual item group transform',
    JSON.stringify(axeCfg) === JSON.stringify(axeCfg0) && vecClose(wi.holder.position, [0, 0, 0], 1e-6) && vecClose(wi.holder.rotation, [0, 0, 0], 1e-6) && vecClose(wi.holder.scale, [1, 1, 1], 1e-6), { cfg: axeCfg, holder: wi.holder });

  // ---- free camera: orbit, zoom, pan, WASD/QE move, presets, reset ----
  let cam = await page.evaluate(() => window.poseTuner.worldCamera);
  const defaultCam = { yaw: Math.PI, pitch: 0.16, distance: 2.35 };
  check('World camera starts in a close front three-quarter view aimed at the BlockyPlayer',
    close(cam.yaw, defaultCam.yaw, 0.001) && close(cam.pitch, defaultCam.pitch, 0.001) && close(cam.distance, defaultCam.distance, 0.001) && cam.target.every(Number.isFinite) && close(cam.target[1], wi.camera.target[1], 0.001), cam);
  const stageBox = await page.evaluate(() => { const r = document.getElementById('stage').getBoundingClientRect(); return { x: r.left + r.width * 0.48, y: r.top + r.height * 0.53 }; });
  await page.mouse.move(stageBox.x, stageBox.y); await page.mouse.down({ button: 'left' }); await page.mouse.move(stageBox.x + 120, stageBox.y + 30, { steps: 8 }); await page.mouse.up({ button: 'left' }); await sleep(550);
  let camOrbit = await page.evaluate(() => window.poseTuner.worldCamera);
  check('Dragging in WORLD AVATAR freely orbits the camera around the BlockyPlayer',
    close(camOrbit.yaw, cam.yaw - 120 * 0.008, 0.01) && close(camOrbit.pitch, cam.pitch + 30 * 0.007, 0.01) && vecClose(camOrbit.target, cam.target, 0.002), { before: cam, after: camOrbit });
  await page.evaluate(() => { document.getElementById('stage').dispatchEvent(new WheelEvent('wheel', { deltaY: 300, bubbles: true, cancelable: true })); }); await sleep(550);
  let camZoom = await page.evaluate(() => window.poseTuner.worldCamera);
  check('Mouse-wheel zoom changes the orbit distance without moving its target', close(camZoom.distance, camOrbit.distance * Math.exp(0.3), 0.01) && camZoom.distance > camOrbit.distance + 0.5 && vecClose(camZoom.target, camOrbit.target, 0.002), { before: camOrbit.distance, after: camZoom.distance });
  await page.mouse.move(stageBox.x, stageBox.y); await page.mouse.down({ button: 'right' }); await page.mouse.move(stageBox.x + 70, stageBox.y + 40, { steps: 8 }); await page.mouse.up({ button: 'right' }); await sleep(550);
  let camPan = await page.evaluate(() => window.poseTuner.worldCamera);
  check('Right-dragging pans the world camera target in the view plane',
    Math.hypot(...camPan.target.map((n, i) => n - camZoom.target[i])) > 0.05 && close(camPan.yaw, camZoom.yaw, 1e-6) && close(camPan.pitch, camZoom.pitch, 1e-6), { before: camZoom.target, after: camPan.target });
  await page.keyboard.down('w'); await sleep(360); await page.keyboard.up('w'); await sleep(250);
  let camW = await page.evaluate(() => window.poseTuner.worldCamera);
  const fwd = [-Math.sin(camPan.yaw), 0, -Math.cos(camPan.yaw)];
  const wDist = Math.hypot(...camW.target.map((n, i) => n - camPan.target[i]));
  check('Holding W flies the camera forward like /noclip while keeping its orbit angle', wDist > 0.15 && camW.target[0] - camPan.target[0] < 0 && close(camW.yaw, camPan.yaw, 1e-6), { moved: wDist, vector: [fwd[0], fwd[2]], before: camPan.target, after: camW.target });
  await page.keyboard.down('e'); await sleep(260); await page.keyboard.up('e'); await sleep(250);
  let camE = await page.evaluate(() => window.poseTuner.worldCamera);
  check('Holding E raises the free camera target vertically', camE.target[1] > camW.target[1] + 0.12, { beforeY: camW.target[1], afterY: camE.target[1] });
  await page.click('[data-world-cam="right"]'); await sleep(600);
  let camRight = await page.evaluate(() => window.poseTuner.worldCamera);
  check('RIGHT preset shows the player side view at the current target', close(camRight.yaw, Math.PI / 2, 0.001) && close(camRight.pitch, 0.12, 0.001) && close(camRight.distance, 2.35, 0.001), camRight);
  await page.click('[data-world-cam="reset"]'); await sleep(650);
  let camReset = await page.evaluate(() => window.poseTuner.worldCamera);
  check('RESET returns the world camera to its default front view and recenters it on the BlockyPlayer',
    close(camReset.yaw, defaultCam.yaw, 0.001) && close(camReset.pitch, defaultCam.pitch, 0.001) && close(camReset.distance, defaultCam.distance, 0.001) && vecClose(camReset.target, cam.target, 0.002), { reset: camReset, original: cam.target });
  // Clean side-angle evidence from the recentered, default-distance target.
  await page.click('[data-world-cam="right"]'); await sleep(600);
  await page.screenshot({ path: path.join(OUT, '08_world_avatar_camera_side.png'), type: 'png' });
  await page.click('[data-world-cam="reset"]'); await sleep(400);

  // ---- actual BlockyPlayer swing phases + world animation keys ----
  const clipsAxe = await page.evaluate(() => window.poseTuner.tuner.worldAnimClips('axe'));
  await select('anim-clip-select', 'swing_tool'); cs = await chips();
  check('Axe world clips and phase keys mirror BlockyPlayer: swing_tool with Rest/Wind-up/Hit/Follow-through/Rest at 0/28/52/72/100%',
    JSON.stringify(clipsAxe) === JSON.stringify(['swing_tool']) && cs.length === 5 && cs.every((c) => c.stock && c.index === -1) && JSON.stringify(cs.map((c) => c.text.replace(/^◆\s*/, ''))) === JSON.stringify(['Rest 0.0%', 'Wind-up 28.0%', 'Hit 52.0%', 'Follow-through 72.0%', 'Rest 100.0%']) && (await page.evaluate(() => getComputedStyle(document.getElementById('parts-card')).display)) === 'none', { clipsAxe, chips: cs });

  // Re-apply a small saved base grip after the reset check, then author world Hit.
  await setSlider('world-p', 0, 0.04); await setSlider('world-r', 1, 5); await setSlider('world-s', 0, 1.1);
  axeCfg = await page.evaluate(() => window.poseTuner.tuner.worldCfg('axe'));
  await clickChip('Hit');
  let wHit0 = await world(); let worldRaw = await page.evaluate(() => window.poseTuner.tuner.worldAnimList('axe').swing_tool || []);
  const progHit = await page.evaluate(() => { const w = window.poseTuner.win; return JSON.parse(w.eval('JSON.stringify({arm:OP_TUNER_BLOCKY.armR.rotation.x,tool:OP_TUNER_BLOCKY.toolAnchorR.rotation.x,anim:OP_TUNER_BLOCKY.root.userData.animation})')); });
  check('Clicking world Hit seeds zero-offset anchors on the actual BlockyPlayer and leaves its real arm/tool swing running underneath',
    worldRaw.length === 5 && vecClose(wHit0.holder.position, [0.04, 0, 0], 0.001) && close(wHit0.holder.rotation[1], 5 * D2R, 0.003) && close(wHit0.holder.scale[0], 1.1, 0.001) && close(progHit.anim.swing.t, 0.52, 1e-6) && progHit.arm > 0.7 && progHit.tool < -0.6,
    { rawCount: worldRaw.length, holder: wHit0.holder, arm: progHit.arm, tool: progHit.tool, swing: progHit.anim.swing });
  await setSlider('key-p', 0, 0.1); await setSlider('key-r', 1, 10); await setSlider('key-s', 2, 0.1);
  let wHit1 = await world(); worldRaw = await page.evaluate(() => window.poseTuner.tuner.worldAnimList('axe').swing_tool || []);
  const wHitKey = worldRaw.find((k) => close(k.t, 0.52, 1e-6));
  check('Editing world Hit adds +0.1 m X, +10 deg Y and +0.1 Z-scale to the actual held axe after its procedural BlockyPlayer motion',
    wHitKey && close(wHitKey.pose.worldOffset.p[0], 0.1, 0.0007) && close(wHitKey.pose.worldOffset.r[1], 10 * D2R, 0.003) && close(wHitKey.pose.worldOffset.s[2], 0.1, 0.0002) &&
    vecClose(wHit1.holder.position, wHit0.holder.position.map((n, i) => n + wHitKey.pose.worldOffset.p[i]), 0.002) && vecClose(wHit1.holder.rotation, wHit0.holder.rotation.map((n, i) => n + wHitKey.pose.worldOffset.r[i]), 0.002) && vecClose(wHit1.holder.scale, wHit0.holder.scale.map((n, i) => n + wHitKey.pose.worldOffset.s[i]), 0.002),
    { raw: wHitKey && wHitKey.pose.worldOffset, holderBefore: wHit0.holder, holderAfter: wHit1.holder });
  await page.screenshot({ path: path.join(OUT, '07_world_avatar_axe_animated.png'), type: 'png' });
  await setTime(0.35);
  const wMid = await world(); const wMidOff = await page.evaluate(() => window.poseTuner.tuner.worldAnimResolve('axe', 'swing_tool', 0.35)).catch(() => null);
  const wu = (0.35 - 0.28) / (0.52 - 0.28);
  const midArm = await page.evaluate(() => window.poseTuner.win.eval('OP_TUNER_BLOCKY.armR.rotation.x'));
  check('At 35% the BlockyPlayer still performs its own wind-up->hit arm motion while the held axe offsets interpolate from zero toward Hit',
    close(wMid.holder.position[0], 0.04 + 0.1 * wu, 0.003) && close(wMid.holder.rotation[1], 5 * D2R + 10 * D2R * wu, 0.004) && close(wMid.holder.scale[2], 1 + 0.1 * wu, 0.003) && midArm < -1.3 && midArm > -2,
    { u: wu, holder: wMid.holder, midArm, expectedX: 0.04 + 0.1 * wu });

  // ---- Bow procedural draw + tuned held prop ----
  await select('item-select', 'bow'); await sleep(350); const clipsBow = await page.evaluate(() => window.poseTuner.tuner.worldAnimClips('bow'));
  await select('anim-clip-select', 'bow_draw'); cs = await chips();
  check('Bow world mode exposes BlockyPlayer bow_draw/bow_release with five draw phase keys',
    JSON.stringify(clipsBow) === JSON.stringify(['bow_draw', 'bow_release']) && cs.length === 5 && cs[4].text === '◆ Full draw 100.0%' && cs[0].text === '◆ Rest 0.0%', { clipsBow, chips: cs });
  await clickChip('Full draw');
  const bow0 = await world(); const bowProg0 = await page.evaluate(() => { const a = window.poseTuner.win.eval('OP_TUNER_BLOCKY'); return { draw: a._bowDraw, arrow: a.bowArrow.visible, rot: a.bow.rotation.toArray().slice(0, 3), model: a.root.userData.playerModel }; });
  await setSlider('key-r', 0, 15); await setSlider('key-p', 2, 0.05);
  const bow1 = await world(); const bowRaw = await page.evaluate(() => { const t = window.poseTuner.tuner, k = (t.worldAnimList('bow').bow_draw || []).find((x) => Math.abs(x.t - 1) < 1e-4); return k && k.pose.worldOffset; });
  check('At full draw the real BlockyPlayer raises its bow and nocks the arrow; world key offsets layer rotation +15 deg X and +0.05 m Z onto that held bow',
    close(bowProg0.draw, 1, 1e-6) && bowProg0.arrow === true && bowProg0.model === 'blocky-voxel-player' && bowRaw && close(bowRaw.r[0], 15 * D2R, 0.003) && close(bowRaw.p[2], 0.05, 0.001) && close(bow1.holder.rotation[0], bow0.holder.rotation[0] + bowRaw.r[0], 0.002) && close(bow1.holder.position[2], bow0.holder.position[2] + bowRaw.p[2], 0.001),
    { bowBase: bow0.holder, bowEdited: bow1.holder, procedural: bowProg0, raw: bowRaw });

  // ================= save/export/reload =================
  await page.evaluate(() => document.getElementById('save-local').click()); await sleep(350);
  const exported = await page.evaluate(() => {
    const w = window.poseTuner.win, j = window.poseTuner.tuner.exportConfig();
    return { ...j, worldKeys: Object.keys(j.worldCfg || {}).sort(), canonical: w.DustRules.holdableItemIds(w.__island.items).slice().sort() };
  });
  check('Export stores actual-world BlockyPlayer tuning under worldCfg/anim.world without legacy hand/fp/world sections or unsupported world parts',
    JSON.stringify(exported.worldKeys) === JSON.stringify(exported.canonical) && exported.canonical.length === 38 &&
    ['axe', 'bow', 'pickaxe', 'rifle', 'uzi', 'rock', 'torch', 'stone_axe', 'stone_pickaxe', 'hammer', 'sleeping_bag', 'tool_cupboard', 'cloth', 'bandage', 'c4', 'berries'].every((id) => exported.worldKeys.includes(id)) &&
    exported.worldCfg.axe && close(exported.worldCfg.axe.off[0], 0.04, 0.001) &&
    JSON.stringify(exported.worldCfg.cloth) === JSON.stringify({ off: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] }) &&
    Array.isArray(exported.anim.world.axe.swing_tool) && Array.isArray(exported.anim.world.bow.bow_draw) && !('world' in exported.parts) && !('hand' in exported) && !('fp' in exported) && !('world' in exported),
    { top: Object.keys(exported), worldIds: exported.worldKeys, axeCfg: exported.worldCfg.axe, clothCfg: exported.worldCfg.cloth, parts: Object.keys(exported.parts || {}) });
  await load(); await page.evaluate(() => { const w = window.poseTuner.win; w.__island.setDayTime(0.25); w.eval('updateSky(0.016)'); document.getElementById('mode-world').click(); }); await sleep(1700);
  await select('item-select', 'axe'); await select('anim-clip-select', 'swing_tool');
  cs = await chips(); await clickChip('Hit'); const reloadedAxe = await world();
  axeCfg = await page.evaluate(() => window.poseTuner.tuner.worldCfg('axe'));
  check('Save + reload restores the tuned BlockyPlayer axe grip and edited world Hit key on the real preview',
    close(axeCfg.off[0], 0.04, 0.001) && close(axeCfg.rot[1], 5 * D2R, 0.004) && close(axeCfg.scale[0], 1.1, 0.001) && cs.length === 5 && cs.find((c) => /Hit/.test(c.text)).edited === true && vecClose(reloadedAxe.holder.position, wHit1.holder.position, 0.003) && vecClose(reloadedAxe.holder.rotation, wHit1.holder.rotation, 0.004) && vecClose(reloadedAxe.holder.scale, wHit1.holder.scale, 0.002),
    { cfg: axeCfg, holder: reloadedAxe.holder, expected: wHit1.holder, chips: cs });
  await select('item-select', 'bow'); await select('anim-clip-select', 'bow_draw'); await clickChip('Full draw'); const reloadBow = await world(); const reloadBowRaw = await page.evaluate(() => (window.poseTuner.tuner.worldAnimList('bow').bow_draw || []).find((k) => Math.abs(k.t - 1) < 1e-4));
  check('Reload also restores the world Bow draw offsets on the actual BlockyPlayer held bow',
    reloadBowRaw && close(reloadBowRaw.pose.worldOffset.r[0], 15 * D2R, 0.003) && close(reloadBow.holder.rotation[0], bow1.holder.rotation[0], 0.003) && reloadBow.avatarModel === 'blocky-voxel-player', { holder: reloadBow.holder, expected: bow1.holder, raw: reloadBowRaw && reloadBowRaw.pose.worldOffset });

  // ================= actual remote BlockyPlayer uses saved tuning =================
  const room = 'pose_blocky_remote_' + Date.now();
  await page.goto(`${BASE}/index.html?room=${room}&name=Owner`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.multiplayer && window.__operatorPoseTuner', { timeout: 120000 });
  await page.waitForFunction('window.__island.multiplayer.online === true', { timeout: 30000 }).catch(() => {}); await sleep(500);
  const page2 = await browser.newPage(); watch(page2, 'peer'); await page2.setViewport({ width: 1100, height: 720 });
  await hermetic(page2);
  await page2.goto(`${BASE}/index.html?room=${room}&name=Bob`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page2.waitForFunction('window.__island && window.__island.multiplayer && window.__operatorPoseTuner', { timeout: 120000 });
  await page2.waitForFunction('window.__island.multiplayer.online === true', { timeout: 30000 }).catch(() => {});
  await page2.bringToFront(); await page2.mouse.click(550, 360); await sleep(500);
  // The current starter kit is rock + torch. Give Bob a real axe on his hotbar
  // through the ordinary inventory/equip path so the remote BlockyPlayer axe
  // world-tuning path is actually exercised.
  await page2.evaluate(() => { const I = window.__island; I.inventory.slots[24] = { id: 'axe', count: 1 }; I.inventory.selectHotbar(0); });
  await sleep(500);
  await page2.waitForFunction('window.__island.vm === "axe"', { timeout: 5000 }).catch(() => {});
  await page.bringToFront();
  await page.waitForFunction(() => { const I = window.__island, r = I.multiplayer.remotePlayers.find((p) => p.name === 'Bob'); return r && r.avatar && r.tool === 'axe'; }, { timeout: 30000 }).catch(() => {});
  await sleep(700);
  const remoteBase = await page.evaluate(() => {
    const I = window.__island, r = I.multiplayer.remotePlayers.find((p) => p.name === 'Bob'), a = r && r.avatar;
    if (!a) return null;
    return { model: a.root.userData.playerModel, isOperator: !!a.isOperatorAvatar, tool: a._tool, visible: a.tools.axe.visible, pos: a.tools.axe.position.toArray(), rot: a.tools.axe.rotation.toArray().slice(0, 3), scale: a.tools.axe.scale.toArray(), cfg: window.__operatorPoseTuner.worldCfg('axe') };
  });
  check('A real second player is rendered for Owner as a BlockyPlayer and already uses the saved Axe world grip offsets',
    remoteBase && remoteBase.model === 'blocky-voxel-player' && remoteBase.isOperator === false && remoteBase.tool === 'axe' && remoteBase.visible === true && vecClose(remoteBase.pos, [0.04, 0, 0], 0.001) && close(remoteBase.rot[1], 5 * D2R, 0.003) && close(remoteBase.scale[0], 1.1, 0.001), remoteBase);
  // Drive Bob through the real operator state path for swing_tool at Hit. Owner's replicated state carries anim={action:'swing_tool',t:.52}; BlockyPlayer's remote update consumes it through the tuning hook.
  await page2.bringToFront();
  await page2.evaluate(() => window.__operatorPoseTuner.setClip('swing_tool', 0.52));
  await sleep(900);
  await page.bringToFront();
  await page.waitForFunction(() => { const I = window.__island, r = I.multiplayer.remotePlayers.find((p) => p.name === 'Bob'), a = r && r.avatar; return !!(a && a._tool === 'axe' && a.tools.axe.position.x > 0.13 && a.tools.axe.scale.z > 1.05); }, { timeout: 15000 }).catch(() => {});
  await sleep(500);
  const remoteHit = await page.evaluate(() => {
    const I = window.__island, r = I.multiplayer.remotePlayers.find((p) => p.name === 'Bob'), a = r && r.avatar;
    if (!a) return null;
    return { model: a.root.userData.playerModel, isOperator: !!a.isOperatorAvatar, tool: a._tool, pos: a.tools.axe.position.toArray(), rot: a.tools.axe.rotation.toArray().slice(0, 3), scale: a.tools.axe.scale.toArray(), state: r.target && r.target.anim };
  });
  check('The real remote BlockyPlayer applies the saved world Hit key offsets on top of its own procedural model during a replicated swing state',
    remoteHit && remoteHit.model === 'blocky-voxel-player' && remoteHit.isOperator === false && vecClose(remoteHit.pos, wHit1.holder.position, 0.004) && vecClose(remoteHit.rot, wHit1.holder.rotation, 0.004) && vecClose(remoteHit.scale, wHit1.holder.scale, 0.003) && remoteHit.state && remoteHit.state.action === 'swing_tool',
    { remote: remoteHit, expectedTunerHolder: wHit1.holder });
  await page2.evaluate(() => window.__operatorPoseTuner.setClip(null, 0));
  await page2.close();

  // ---- world key deletion also works (based on Blocky phase anchors) ----
  // Return to the editor for the final world-deletion/reset check.
  await page.goto(`${BASE}/pose-tuner.html`, { waitUntil: 'domcontentloaded', timeout: 180000 }); await page.waitForFunction('window.__poseTunerReady === true', { timeout: 180000 }); await sleep(600);
  await page.evaluate(() => { const w = window.poseTuner.win; w.__island.setDayTime(0.25); w.eval('updateSky(0.016)'); document.getElementById('mode-world').click(); }); await sleep(1600);
  await select('item-select', 'axe'); await select('anim-clip-select', 'swing_tool'); await clickChip('Hit');
  await page.evaluate(() => document.getElementById('anim-del-key').click()); await sleep(700);
  cs = await chips(); const afterDel = await world(); st = await page.evaluate(() => ({ del: window.poseTuner.tuner.worldAnimDeletedStock('axe', 'swing_tool'), raw: window.poseTuner.tuner.worldAnimList('axe').swing_tool || [], status: document.getElementById('anim-status').textContent }));
  check('Deleting the world Hit key removes its phase chip and offsets, returning the BlockyPlayer held axe to the tuned base grip while the arm swing still runs',
    cs.length === 4 && !cs.some((c) => /Hit/.test(c.text)) && st.del.length === 1 && close(st.del[0], 0.52, 1e-6) && st.raw.length === 4 && vecClose(afterDel.holder.position, [0.04, 0, 0], 0.003) && close(afterDel.holder.rotation[1], 5 * D2R, 0.004) && close(afterDel.holder.scale[2], 1, 0.003) && /1 deleted/.test(st.status),
    { chips: cs, state: st, holder: afterDel.holder });
  await page.evaluate(() => document.getElementById('anim-clear-clip').click()); await sleep(700);
  cs = await chips(); st = await page.evaluate(() => ({ del: window.poseTuner.tuner.worldAnimDeletedStock('axe', 'swing_tool').length, raw: (window.poseTuner.tuner.worldAnimList('axe').swing_tool || []).length }));
  check('Reset clip to stock restores all five BlockyPlayer world phase anchors and removes the world deletion', cs.length === 5 && cs.every((c) => c.stock && c.index === -1) && st.del === 0 && st.raw === 0, { chips: cs, state: st });

  check('no page errors during key deletion, BlockyPlayer world tuning, free camera, persistence or real remote-player verification', errors.length === 0, errors.slice(0, 8));
  const failed = checks.filter((c) => !c).length;
  console.log(`RESULT ${checks.length - failed}/${checks.length} passed`);
  fs.writeFileSync(path.join(OUT, 'delete_world_result.json'), JSON.stringify({ checks, errors }, null, 1));
  await browser.close(); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FATAL', e && e.stack || e); process.exit(1); });
