// Keyframe editor + first-person item animation probe. Run with the Dust server
// on BASE_URL. Covers the rebuilt Animation Lab: clip playback, additive item
// view-offset keys (position + rotation), interpolation, the part-key card
// gating, bow draw layering, delete/clear, persistence and export shape.
// There are no hand/arm controls or arm clips any more.
const fs = require('fs'); const path = require('path'); const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const OUT = path.join(__dirname, 'operator_pose_tuner_shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const D2R = Math.PI / 180;
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const checks = []; const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1400) : '')); };
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 600000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1500, height: 940, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) { errors.push(m.text()); console.log('CONSOLE', m.text()); } });
  async function load() { await page.goto(BASE + '/pose-tuner.html', { waitUntil: 'domcontentloaded', timeout: 180000 }); await page.waitForFunction('window.__poseTunerReady === true', { timeout: 180000 }); await sleep(550); }
  const selectOption = async (id, value) => { await page.evaluate(({ id, value }) => { const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); }, { id, value }); await sleep(600); };
  const setVec = async (key, axis, value) => { await page.evaluate(({ key, axis, value }) => { const el = document.querySelector(`input[data-vec="${key}"][data-axis="${axis}"]`); if (!el) throw new Error('no slider ' + key + '[' + axis + ']'); el.value = String(value); el.dispatchEvent(new Event('input', { bubbles: true })); }, { key, axis, value }); await sleep(500); };
  const setAnimTime = async (value) => { await page.evaluate((value) => { const el = document.getElementById('anim-time'); el.value = String(value); el.dispatchEvent(new Event('input', { bubbles: true })); }, value); await sleep(550); };
  const clickId = async (id) => { await page.evaluate((id) => { const el = document.getElementById(id); if (!el) throw new Error('missing #' + id); el.click(); }, id); await sleep(550); };
  const readVm = () => page.evaluate(() => {
    const w = window.poseTuner.win;
    return { p: JSON.parse(w.eval('JSON.stringify(vmGroup.position.toArray())')), r: JSON.parse(w.eval('JSON.stringify(vmGroup.rotation.toArray().slice(0, 3))')), viewmodel: JSON.parse(w.eval('JSON.stringify(__island.operator.viewmodel)')) };
  });
  const diff = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  await load();
  const axeDefault = await page.evaluate(() => JSON.parse(window.poseTuner.win.eval('JSON.stringify(ITEM_VIEWMODEL_POSES.axe.rest)')));
  await selectOption('item-select', 'axe');
  let clips = await page.evaluate(() => [...document.querySelectorAll('#anim-clip-select option')].map((o) => o.value));
  check('Animation Lab lists the axe clips (carry/draw/swing) and not rifle clips', ['carry_tool', 'draw_tool', 'swing_tool'].every((c) => clips.includes(c)) && !clips.includes('reload_rifle'), clips);

  // ---------------------------------------------------------- swing_tool preview
  await selectOption('anim-clip-select', 'swing_tool');
  let animState = await page.evaluate(() => ({ clip: window.poseTuner.state.clip, time: window.poseTuner.state.time, hasTime: !!document.getElementById('anim-time'), vm: window.poseTuner.win.__island.operator.viewmodel.state, partsHidden: getComputedStyle(document.getElementById('parts-card')).display === 'none' }));
  check('Choosing swing_tool loads the authored clip preview, time slider and clip state (no key => no part card)', animState.clip === 'swing_tool' && animState.hasTime && animState.time === 0 && animState.vm && animState.vm.action === 'swing_tool' && animState.partsHidden, animState);
  await setAnimTime(0.25);
  animState = await page.evaluate(() => ({ time: window.poseTuner.state.time, timeText: document.getElementById('anim-time-out').textContent, vm: window.poseTuner.win.__island.operator.viewmodel.state }));
  check('Scrubbing the clip time slider plays swing_tool to exactly 25%', animState.time === 0.25 && animState.timeText === '25.0%' && animState.vm.action === 'swing_tool', animState);

  const base25 = await readVm(); await setAnimTime(0.5); const base50 = await readVm(); await setAnimTime(0.75); const base75 = await readVm();
  check('the authored swing animation is live and non-linear across the clip (base samples differ)',
    diff(base25.p, base50.p) > 0.01 && diff(base50.p, base75.p) > 0.01 && diff(base25.p, base75.p) > 0.02, { base25: base25.p, base50: base50.p, base75: base75.p });

  // ---------------------------------------------------------- add a key at 25%
  await setAnimTime(0.25);
  await clickId('anim-add-key');
  let keyState = await page.evaluate(() => { const t = window.poseTuner.tuner; const keys = t.animList('axe').swing_tool || []; const c = window.poseTuner.current; return { keyIndex: window.poseTuner.state.keyIndex, keys, status: document.getElementById('anim-status').textContent, keyMode: !!c.__keyMode, vecKeys: [...new Set([...document.querySelectorAll('input[data-vec]')].map((i) => i.dataset.vec))].sort(), partsVisible: getComputedStyle(document.getElementById('parts-card')).display !== 'none' }; });
  check('Add key snapshots a zero-offset item key {viewOffset, parts} at 25% and selects it', keyState.keyIndex === 0 && keyState.keys.length === 1 && keyState.keys[0].t === 0.25 && JSON.stringify(keyState.keys[0].pose) === JSON.stringify({ viewOffset: { p: [0, 0, 0], r: [0, 0, 0] }, parts: {} }) && keyState.keyMode && /Editing keyframe 1\/1/.test(keyState.status), keyState.status);
  check('the keyframe editor exposes only item offset sliders (key-p/key-r) plus the default pose sliders', JSON.stringify(keyState.vecKeys) === JSON.stringify(['key-p', 'key-r', 'view-p', 'view-r']) && keyState.partsVisible, keyState.vecKeys);
  let vmAfterKey = await readVm();
  check('a fresh zero-offset key leaves the authored swing animation completely unchanged', diff(vmAfterKey.p, base25.p) < 0.002 && Math.abs(vmAfterKey.r[0] - base25.r[0]) < 0.002, { base: base25.p, after: vmAfterKey.p });
  await page.screenshot({ path: path.join(OUT, '02_fp_keyframe_editing.png'), type: 'png' });

  // ---------------------------------------------------------- edit key 0 offsets
  await setVec('key-p', 0, 0.04);
  await setVec('key-r', 1, 10);
  let afterKeyEdit = await page.evaluate(() => { const t = window.poseTuner.tuner; const keys = t.animList('axe').swing_tool; const stats = { key: keys[0], base: t.state('axe') }; const cur = window.poseTuner.current; return { key: stats.key, base: stats.base, curOff: cur.keyOffset, xOut: document.querySelector('input[data-vec="key-p"][data-axis="0"]').parentElement.querySelector('output').textContent, rYOut: document.querySelector('input[data-vec="key-r"][data-axis="1"]').parentElement.querySelector('output').textContent }; });
  vmAfterKey = await readVm();
  check('editing the selected key updates only that key\'s additive position/rotation offset, never the static default pose',
    Math.abs(afterKeyEdit.key.pose.viewOffset.p[0] - 0.04) < 1e-6 && Math.abs(afterKeyEdit.key.pose.viewOffset.r[1] - 10 * D2R) < 1e-6 &&
    afterKeyEdit.key.pose.viewOffset.r[0] === 0 && JSON.stringify(afterKeyEdit.base.viewPose) === JSON.stringify(axeDefault) && afterKeyEdit.xOut === '0.040' && afterKeyEdit.rYOut === '10.00',
    { keyOff: afterKeyEdit.key.pose.viewOffset, basePose: afterKeyEdit.base.viewPose, xOut: afterKeyEdit.xOut, rYOut: afterKeyEdit.rYOut });
  check('the real viewmodel is posed by the authored swing PLUS the keyed offset (position + rotation)',
    Math.abs((vmAfterKey.p[0] - base25.p[0]) - 0.04) < 0.002 && Math.abs((vmAfterKey.r[1] - base25.r[1]) - 10 * D2R) < 0.0008 && diff(vmAfterKey.r, base25.r) > 0.15,
    { baseP: base25.p, posedP: vmAfterKey.p, baseRy: base25.r[1], posedRy: vmAfterKey.r[1] });

  // ---------------------------------------------------------- second key at 75%
  await setAnimTime(0.75);
  let deselected = await page.evaluate(() => ({ keyIndex: window.poseTuner.state.keyIndex, keyMode: !!(window.poseTuner.current && window.poseTuner.current.__keyMode), time: window.poseTuner.state.time, vecKeys: [...new Set([...document.querySelectorAll('input[data-vec]')].map((i) => i.dataset.vec))].sort(), partsHidden: getComputedStyle(document.getElementById('parts-card')).display === 'none' }));
  check('Scrubbing time deselects the key: offset sliders and part card disappear, leaving only the item pose controls', deselected.keyIndex === -1 && !deselected.keyMode && deselected.time === 0.75 && JSON.stringify(deselected.vecKeys) === JSON.stringify(['view-p', 'view-r']) && deselected.partsHidden, deselected);
  await clickId('anim-add-key');
  let twoKeys = await page.evaluate(() => { const t = window.poseTuner.tuner; const keys = t.animList('axe').swing_tool; return { keyIndex: window.poseTuner.state.keyIndex, keys, mid: t.animResolve('axe', 'swing_tool', 0.5) }; });
  check('Adding a second key at 75% creates an independent zero-offset key (first key untouched)', twoKeys.keys.length === 2 && twoKeys.keyIndex === 1 && JSON.stringify(twoKeys.keys[1].pose.viewOffset) === JSON.stringify({ p: [0, 0, 0], r: [0, 0, 0] }) && Math.abs(twoKeys.keys[0].pose.viewOffset.p[0] - 0.04) < 1e-6 && Math.abs(twoKeys.keys[0].pose.viewOffset.r[1] - 10 * D2R) < 1e-6, { k0: twoKeys.keys[0].pose.viewOffset, k1: twoKeys.keys[1].pose.viewOffset });
  check('Runtime sampler linearly interpolates the additive offsets at the midpoint (p 0.02 m, r 5°)', Math.abs(twoKeys.mid.viewOffset.p[0] - 0.02) < 1e-6 && Math.abs(twoKeys.mid.viewOffset.r[1] - 5 * D2R) < 1e-6 && twoKeys.mid.viewOffset.p[1] === 0, twoKeys.mid.viewOffset);
  let vmSecond = await readVm();
  check('a fresh zero-offset second key leaves the authored pose at 75% unchanged', diff(vmSecond.p, base75.p) < 0.002, { base: base75.p, after: vmSecond.p });

  await setAnimTime(0.5);
  let midPreview = await page.evaluate(() => { const t = window.poseTuner.tuner, w = window.poseTuner.win; return { resolved: t.animResolve('axe', 'swing_tool', 0.5), time: window.poseTuner.state.time, keyMode: !!window.poseTuner.current.__keyMode, vecKeys: [...new Set([...document.querySelectorAll('input[data-vec]')].map((i) => i.dataset.vec))].sort() }; });
  const vmMid = await readVm();
  const baseMidLinearity = Math.abs(base50.p[0] - ((base25.p[0] + base75.p[0]) / 2));
  check('At 50% the real viewmodel = its own non-linear clip pose + interpolated offset (not an absolute pose override)',
    Math.abs((vmMid.p[0] - base50.p[0]) - 0.02) < 0.002 && Math.abs((vmMid.r[1] - base50.r[1]) - 5 * D2R) < 0.0008 && baseMidLinearity > 0.005 && Math.abs(vmMid.p[0] - 0.02) > 0.02 &&
    !midPreview.keyMode && JSON.stringify(midPreview.vecKeys) === JSON.stringify(['view-p', 'view-r']),
    { baseMidX: base50.p[0], posedMidX: vmMid.p[0], expectedOffset: 0.02, baseNonLinearBy: baseMidLinearity, baseRy: base50.r[1], posedRy: vmMid.r[1] });
  await page.screenshot({ path: path.join(OUT, '03_item_keyframes_interpolated.png'), type: 'png' });

  // ---------------------------------------------------------- playback
  await clickId('anim-play');
  await sleep(650);
  let playing = await page.evaluate(() => ({ playing: window.poseTuner.state.playing, time: window.poseTuner.state.time, label: document.getElementById('anim-play') && document.getElementById('anim-play').textContent, vm: window.poseTuner.win.__island.operator.viewmodel.state }));
  check('Play advances clip time, keeps forcing swing_tool on the item viewmodel, and becomes Pause', playing.playing === true && Math.abs(playing.time - 0.5) > 0.02 && /Pause/.test(playing.label || '') && playing.vm && playing.vm.action === 'swing_tool' && playing.vm.clip === 'swing_tool', playing);
  await page.screenshot({ path: path.join(OUT, '04_playback_running.png'), type: 'png' });
  await clickId('anim-play');
  const p1 = await page.evaluate(() => ({ playing: window.poseTuner.state.playing, time: window.poseTuner.state.time, label: document.getElementById('anim-play').textContent }));
  await sleep(350);
  const p2 = await page.evaluate(() => ({ playing: window.poseTuner.state.playing, time: window.poseTuner.state.time }));
  check('Pause stops the play loop and holds the current time', p1.playing === false && p2.playing === false && Math.abs(p2.time - p1.time) < 0.002 && !/Pause/.test(p1.label), { p1, p2 });

  // ---------------------------------------------------------- key chip selects its exact time
  await page.evaluate(() => document.querySelector('.key-chip[data-key-index="0"]').click()); await sleep(600);
  const chip = await page.evaluate(() => ({ keyIndex: window.poseTuner.state.keyIndex, time: window.poseTuner.state.time, keyMode: !!window.poseTuner.current.__keyMode, active: document.querySelector('.key-chip.active') && document.querySelector('.key-chip.active').dataset.keyIndex }));
  check('Clicking a ◆ key chip selects that key and parks the preview at its time', chip.keyIndex === 0 && chip.time === 0.25 && chip.keyMode && chip.active === '0', chip);

  // ---------------------------------------------------------- persistence
  await clickId('save-local');
  await load();
  const persisted = await page.evaluate(() => { const t = window.poseTuner.tuner; const keys = t.animList('axe').swing_tool || []; return { hasLocal: window.poseTuner.current.hasLocal, keys, base: t.state('axe').viewPose, exported: t.exportConfig() }; });
  check('Saved keyframes persist through reload while the static default item pose remains the code default',
    persisted.hasLocal && persisted.keys.length === 2 && Math.abs(persisted.keys[0].pose.viewOffset.p[0] - 0.04) < 1e-6 && Math.abs(persisted.keys[0].pose.viewOffset.r[1] - 10 * D2R) < 1e-6 && Math.abs(persisted.keys[1].t - 0.75) < 1e-6 &&
    JSON.stringify(persisted.base) === JSON.stringify(axeDefault) && persisted.exported.version === 2 && persisted.exported.keys === undefined && !('hand' in persisted.exported) && !('fp' in persisted.exported) && !('world' in persisted.exported) &&
    JSON.stringify(Object.keys(persisted.keys[0].pose).sort()) === JSON.stringify(['parts', 'viewOffset']),
    { keys: persisted.keys, base: persisted.base });

  // ---------------------------------------------------------- delete + clear via the UI
  await selectOption('item-select', 'axe'); await selectOption('anim-clip-select', 'swing_tool');
  const chipsAfterReload = await page.evaluate(() => [...document.querySelectorAll('.key-chip')].map((c) => c.textContent.trim()));
  await page.evaluate(() => document.querySelector('.key-chip[data-key-index="1"]').click()); await sleep(600);
  const selectedSecond = await page.evaluate(() => ({ keyIndex: window.poseTuner.state.keyIndex, time: window.poseTuner.state.time, keyMode: !!window.poseTuner.current.__keyMode }));
  await clickId('anim-del-key');
  let afterDelete = await page.evaluate(() => ({ keyIndex: window.poseTuner.state.keyIndex, keys: window.poseTuner.tuner.animList('axe').swing_tool || [], status: document.getElementById('anim-status').textContent, vecKeys: [...new Set([...document.querySelectorAll('input[data-vec]')].map((i) => i.dataset.vec))].sort() }));
  check('Delete selected key removes only that key from the clip track', chipsAfterReload.length === 2 && selectedSecond.keyIndex === 1 && Math.abs(selectedSecond.time - 0.75) < 1e-6 && afterDelete.keys.length === 1 && Math.abs(afterDelete.keys[0].t - 0.25) < 1e-6 && afterDelete.keyIndex === -1 && JSON.stringify(afterDelete.vecKeys) === JSON.stringify(['view-p', 'view-r']), { chipsAfterReload, selectedSecond, afterDelete });
  await clickId('anim-clear-clip');
  const afterClear = await page.evaluate(() => ({ keys: window.poseTuner.tuner.animList('axe'), clip: window.poseTuner.state.clip, keyIndex: window.poseTuner.state.keyIndex }));
  check('Clear clip keys removes the clip track while keeping the editor on the clip', Object.keys(afterClear.keys).length === 0 && afterClear.clip === 'swing_tool' && afterClear.keyIndex === -1, afterClear);

  // ---------------------------------------------------------- bow draw: additive on the procedural aim
  await selectOption('item-select', 'bow');
  const bowRest = await page.evaluate(() => JSON.parse(window.poseTuner.win.eval('JSON.stringify(VM_BOW_REST)')));
  await selectOption('anim-clip-select', 'bow_draw');
  await setAnimTime(0.5);
  const bowBase = await readVm();
  let bowClip = await page.evaluate(() => ({ bow: JSON.parse(window.poseTuner.win.eval('JSON.stringify({ drawing: BOW.drawing, drawT: BOW.drawT, ready: BOW.ready })')), vm: window.poseTuner.win.__island.operator.viewmodel.state }));
  check('Bow draw clip preview drives the real procedural bow aim (pose differs from the resting bow, BOW.drawing is on)', bowClip.bow.drawing === true && bowClip.vm.clip === 'bow_draw' && bowClip.vm.action === 'bow_draw' && diff(bowBase.p, bowRest.p) > 0.05, { restP: bowRest.p, drawP: bowBase.p });
  await clickId('anim-add-key');
  let bowKey0 = await page.evaluate(() => window.poseTuner.tuner.animList('bow').bow_draw);
  const bowAfterAdd = await readVm();
  check('Adding a zero-offset key to bow_draw keeps the procedural draw pose untouched', bowKey0.length === 1 && bowKey0[0].t === 0.5 && JSON.stringify(bowKey0[0].pose.viewOffset) === JSON.stringify({ p: [0, 0, 0], r: [0, 0, 0] }) && diff(bowAfterAdd.p, bowBase.p) < 0.002, { key: bowKey0[0], base: bowBase.p, after: bowAfterAdd.p });
  await setVec('key-p', 1, 0.03);
  const bowPosed = await readVm();
  const bowKey1 = await page.evaluate(() => ({ keys: window.poseTuner.tuner.animList('bow').bow_draw, bow: JSON.parse(window.poseTuner.win.eval('JSON.stringify({ drawing: BOW.drawing, drawT: BOW.drawT })')) }));
  check('A keyed bow_draw offset adds to the still-playing procedural draw (Y +0.03 m) while BOW.drawing stays on',
    Math.abs((bowPosed.p[1] - bowBase.p[1]) - 0.03) < 0.002 && Math.abs(bowKey1.keys[0].pose.viewOffset.p[1] - 0.03) < 1e-6 && bowKey1.bow.drawing === true && bowPosed.viewmodel.state.clip === 'bow_draw',
    { baseY: bowBase.p[1], posedY: bowPosed.p[1], key: bowKey1.keys[0].pose.viewOffset });
  await page.screenshot({ path: path.join(OUT, '05_bow_draw_keyframed.png'), type: 'png' });

  check('no page errors during the keyframe editor and item animation checks', errors.length === 0, errors.slice(0, 6));
  const failed = checks.filter((c) => !c).length;
  console.log(`RESULT ${checks.length - failed}/${checks.length} passed`);
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify({ checks, errors }, null, 1));
  await browser.close(); process.exit(failed ? 1 : 0);
})();
