// Pose Editor UI + persistence probe. Run with the Dust server on BASE_URL.
// Verifies the editor owns only first-person ITEM data: the default item pose
// and the keyframe editor. It must expose no hand/grip/world-avatar controls,
// and the project must load/render no first-person viewmodel hands or arms.
const fs = require('fs');
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const OUT = path.join(__dirname, 'operator_pose_tuner_shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const D2R = Math.PI / 180;
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1300) : '')); };
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 600000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1500, height: 940, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) { errors.push(m.text()); console.log('CONSOLE', m.text()); } });
  // Hermetic code-default checks: the owner's tuned shipped overrides file is
  // normal-play data; serve an empty file here so those saved values do not
  // leak into the defaults/export assertions. Browser save/reload still runs
  // through the real localStorage path.
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (/operator_grip_overrides\.json(\?|$)/.test(req.url())) req.respond({ status: 200, contentType: 'application/json', body: '{}' }).catch(() => {});
    else req.continue().catch(() => {});
  });
  async function load() {
    await page.goto(BASE + '/pose-tuner.html', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__poseTunerReady === true', { timeout: 180000 });
    await sleep(550);
  }
  const selectOption = async (id, value) => { await page.evaluate(({ id, value }) => { const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, { id, value }); await sleep(550); };
  const addSlider = async (key, axis, delta) => { await page.evaluate(({ key, axis, delta }) => { const el = document.querySelector(`input[data-vec="${key}"][data-axis="${axis}"]`); if (!el) throw new Error('no slider ' + key + '[' + axis + ']'); el.value = String(Number(el.value) + delta); el.dispatchEvent(new Event('input', { bubbles: true })); }, { key, axis, delta }); await sleep(450); };
  const setAnimTime = async (v) => { await page.evaluate((v) => { const el = document.getElementById('anim-time'); el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })); }, v); await sleep(500); };

  await load();
  const info = await page.evaluate(() => {
    const w = window.poseTuner.win, I = w.__island, O = I.operator;
    let armNodes = 0; I.scene.traverse((o) => { if (/operator-first-person-arms|fp-operator-|viewmodel-arms/i.test(o.name || '')) armNodes++; });
    return {
      ready: window.poseTuner.ready, id: window.poseTuner.state.id,
      items: [...document.querySelectorAll('#item-select option')].map((o) => o.value),
      current: window.poseTuner.current && { id: window.poseTuner.current.id, viewPose: window.poseTuner.current.viewPose, hasLocal: window.poseTuner.current.hasLocal, keys: Object.keys(window.poseTuner.current).sort() },
      cardIds: [...document.querySelectorAll('#sidebar .card')].map((c) => c.id).filter(Boolean),
      fpCard: !!document.getElementById('fp-card'), worldCard: !!document.getElementById('world-card'), orientCard: !!document.getElementById('orient-card'),
      viewTabs: !!document.getElementById('view-tabs'), outfitCheck: !!document.getElementById('outfit-check'), angleSelect: !!document.getElementById('angle-select'),
      handInputs: document.querySelectorAll('input[data-vec^="fp-"],input[data-vec^="world-"],input[data-vec^="ori-"],input[data-vec^="hint-"],input[data-fpbool],select[data-fpprop],select[data-worldprop],#btn-manual-fp,#btn-auto-fp,#btn-nock-fp').length,
      sidebarText: document.getElementById('sidebar').innerText,
      apiKeys: Object.keys(window.poseTuner.tuner).sort(),
      hasFirstPersonApi: 'firstPerson' in O, hasViewmodelApi: O.viewmodel && typeof O.viewmodel.visible === 'boolean',
      viewmodelVisible: O.viewmodel.visible, viewmodelState: O.viewmodel.state,
      armNodes, armScript: [...w.document.scripts].some((s) => /viewmodel-arms/.test(s.src || '')),
      armsGlobal: typeof w.viewmodelArmsAsset !== 'undefined' || typeof w.ViewmodelArms !== 'undefined',
      fpGlobals: typeof w.eval('typeof OP_FP_GRIP') === 'string' ? w.eval('typeof OP_FP_GRIP') : 'unknown',
      iframeFrame: I.renderer.info.render.frame,
    };
  });
  check('pose editor page boots the real game runtime and reaches ready state with every current holdable', info.ready && info.id === 'rifle' && info.items.length >= 29 && info.items.includes('cloth') && info.items.includes('bandage') && !!info.current && info.iframeFrame > 0, { id: info.id, items: info.items.length });
  check('editor has only the default item pose and keyframe editor cards', info.cardIds.includes('pose-card') && info.cardIds.includes('anim-card') && !info.fpCard && !info.worldCard && !info.orientCard && !info.viewTabs && !info.outfitCheck && !info.angleSelect, { cardIds: info.cardIds });
  check('no hand/grip/world-avatar inputs or labels exist anywhere in the editor UI', info.handInputs === 0 && !/PALM TARGET|HAND ROTATION|FOREARM|FINGER CURL|ANCHOR OFFSET|HAND ORIENTATION|FULL OUTFIT|WORLD \/ THIRD/i.test(info.sidebarText), { handInputs: info.handInputs });
  const forbiddenApi = ['setHand', 'resetHand', 'setFp', 'useManualFp', 'useAutoFp', 'tp', 'setOutfit', 'forceAction'];
  const viewApi = ['setViewPose', 'animSetKey', 'animPatchKey', 'animRemoveKeyPart', 'animSeedStock', 'animDeleteKey', 'exportConfig', 'select', 'fp'];
  const worldApi = ['worldState', 'setWorld', 'worldSetCfg', 'worldAnimSetKey', 'worldAnimPatchKey', 'worldAnimDeleteKey', 'worldAnimSeedStock', 'worldAnimClearClip', 'world'];
  check('tuner API exposes first-person and world-avatar item methods but no character hand, outfit or force-action controls',
    !forbiddenApi.some((k) => info.apiKeys.includes(k)) && viewApi.concat(worldApi).every((k) => info.apiKeys.includes(k)), info.apiKeys);
  check('runtime exposes the first-person item viewmodel and no firstPerson arms API', !info.hasFirstPersonApi && info.hasViewmodelApi && info.viewmodelVisible === true && info.viewmodelState && info.viewmodelState.carry === 'rifle', info.viewmodelState);
  check('no first-person arms nodes, module, asset or globals are loaded into the page', info.armNodes === 0 && info.armScript === false && info.armsGlobal === false && info.fpGlobals === 'undefined', { armNodes: info.armNodes, armScript: info.armScript, armsGlobal: info.armsGlobal, fpGlobals: info.fpGlobals });
  check('editor state has only item fields (viewPose + parts), with no fp/world/handStyles data', info.current && !('fp' in info.current) && !('world' in info.current) && !('handStyles' in info.current) && !('lastFp' in info.current) && Array.isArray(info.current.viewPose.p), info.current.keys);
  await page.screenshot({ path: path.join(OUT, '01_editor_default.png'), type: 'png' });

  // Every editable number is a range slider with a readout (no number spinners).
  const audit = await page.evaluate(() => ({
    numbers: document.querySelectorAll('input[type=number]').length,
    sliders: document.querySelectorAll('input[type=range]').length,
    vecNonRange: [...document.querySelectorAll('input[data-vec]')].filter((i) => i.type !== 'range').length,
    nonSlider: [...document.querySelectorAll('input:not([type=range]):not([type=checkbox]):not([type=file])')].map((i) => (i.id || i.name || 'unnamed') + ':' + i.type),
    outputs: document.querySelectorAll('.slider-row output, .slider-single output').length,
    vecKeys: [...new Set([...document.querySelectorAll('input[data-vec]')].map((i) => i.dataset.vec))].sort(),
  }));
  check('every editable numeric value is a range slider with a readout', audit.numbers === 0 && audit.vecNonRange === 0 && audit.nonSlider.length === 0 && audit.sliders === 6 && audit.outputs === 6 && JSON.stringify(audit.vecKeys) === JSON.stringify(['view-p', 'view-r']), audit);

  // ---- default item pose: edits the resting pose and moves the real viewmodel ----
  const vp0 = await page.evaluate(() => JSON.parse(JSON.stringify(window.poseTuner.current.viewPose)));
  const vm0 = await page.evaluate(() => ({ x: window.poseTuner.win.eval('vmGroup.position.x'), rz: window.poseTuner.win.eval('vmGroup.rotation.z') }));
  await addSlider('view-p', 0, 0.03);
  await addSlider('view-r', 2, 5);
  const vp = await page.evaluate(() => ({
    v: JSON.parse(JSON.stringify(window.poseTuner.current.viewPose)),
    restP: JSON.parse(window.poseTuner.win.eval('JSON.stringify(GUN_VIEW_POSES.rifle.rest.p)')),
    restR: JSON.parse(window.poseTuner.win.eval('JSON.stringify(GUN_VIEW_POSES.rifle.rest.r)')),
    state: JSON.parse(JSON.stringify(window.poseTuner.tuner.state('rifle').viewPose)),
    vm: { x: window.poseTuner.win.eval('vmGroup.position.x'), rz: window.poseTuner.win.eval('vmGroup.rotation.z') },
    xOut: document.querySelector('input[data-vec="view-p"][data-axis="0"]').parentElement.querySelector('output').textContent,
    readoutRz: document.querySelector('input[data-vec="view-r"][data-axis="2"]').parentElement.querySelector('output').textContent,
  }));
  const movedX = vp.vm.x - vm0.x, movedRz = vp.vm.rz - vm0.rz;
  check('default item position/rotation sliders move the held item in the real first-person renderer',
    Math.abs(vp.v.p[0] - (vp0.p[0] + 0.03)) < 0.0006 && Math.abs(vp.v.r[2] - (vp0.r[2] + 5 * D2R)) < 0.0006 &&
    Math.abs(vp.restP[0] - vp.v.p[0]) < 1e-6 && Math.abs(vp.restR[2] - vp.v.r[2]) < 1e-6 &&
    Math.abs(movedX - 0.03) < 0.002 && Math.abs(movedRz - 5 * D2R) < 0.01 && vp.xOut === '0.201',
    { before: vp0, after: vp.v, movedX, movedRz, xOut: vp.xOut, readoutRz: vp.readoutRz });
  await page.screenshot({ path: path.join(OUT, '02_rifle_default_pose_tuned.png'), type: 'png' });

  // ---- item switch + clip list ----
  await selectOption('item-select', 'axe');
  let st = await page.evaluate(() => ({
    id: window.poseTuner.state.id, cur: window.poseTuner.current && window.poseTuner.current.id,
    viewPose: JSON.parse(JSON.stringify(window.poseTuner.current.viewPose)),
    clipOptions: [...document.querySelectorAll('#anim-clip-select option')].map((o) => o.value),
    vmId: window.poseTuner.win.eval('vmId'),
    hasWorld: 'world' in window.poseTuner.current, hasFp: 'fp' in window.poseTuner.current,
  }));
  const axeDefaultPose = await page.evaluate(() => JSON.parse(window.poseTuner.win.eval('JSON.stringify(ITEM_VIEWMODEL_POSES.axe.rest)')));
  check('item selector rebuilds the editor for another holdable (axe) and lists its clips',
    st.id === 'axe' && st.cur === 'axe' && st.vmId === 'axe' && !st.hasWorld && !st.hasFp && st.clipOptions.includes('swing_tool') && st.clipOptions.includes('carry_tool') && st.clipOptions.includes('draw_tool') && JSON.stringify(st.viewPose) === JSON.stringify(axeDefaultPose),
    { clipOptions: st.clipOptions });

  // ---- choosing a clip still renders only item controls ----
  await selectOption('anim-clip-select', 'swing_tool');
  const afterClip = await page.evaluate(() => ({
    clip: window.poseTuner.state.clip,
    hasTime: !!document.getElementById('anim-time'),
    action: window.poseTuner.win.__island.operator.viewmodel.state && window.poseTuner.win.__island.operator.viewmodel.state.action,
    vecKeys: [...new Set([...document.querySelectorAll('input[data-vec]')].map((i) => i.dataset.vec))].sort(),
    handInputs: document.querySelectorAll('input[data-vec^="fp-"],input[data-vec^="world-"],input[data-fpbool],select[data-fpprop],select[data-worldprop]').length,
    partsVisible: getComputedStyle(document.getElementById('parts-card')).display !== 'none',
  }));
  check('selecting a clip keeps only item sliders and mirrors the clip in the first-person item viewmodel',
    afterClip.clip === 'swing_tool' && afterClip.hasTime && afterClip.action === 'swing_tool' && afterClip.handInputs === 0 && JSON.stringify(afterClip.vecKeys) === JSON.stringify(['view-p', 'view-r']) && afterClip.partsVisible === false,
    afterClip);

  // ---- Save in this browser / reload / Forget browser save ----
  await page.evaluate(() => document.getElementById('save-local').click()); await sleep(350);
  const saved = await page.evaluate(() => ({ hasLocal: window.poseTuner.tuner.state('axe').hasLocal, raw: (window.poseTuner.win.localStorage.getItem(window.poseTuner.tuner.storageKey) || '').length, badge: document.getElementById('override-badge').className }));
  check('Save in this browser writes item poses/keyframes to localStorage and turns on the badge', saved.hasLocal && saved.raw > 500 && /on/.test(saved.badge), saved);
  await load();
  const reloaded = await page.evaluate(() => ({
    hasLocal: window.poseTuner.current.hasLocal,
    rifle: JSON.parse(JSON.stringify(window.poseTuner.tuner.state('rifle').viewPose)),
    keys: window.poseTuner.tuner.animList('axe'),
  }));
  check('reloading re-applies the saved default item pose and clip keys from this browser', reloaded.hasLocal && Math.abs(reloaded.rifle.p[0] - vp.v.p[0]) < 1e-6 && Math.abs(reloaded.rifle.r[2] - vp.v.r[2]) < 1e-6, { rifle: reloaded.rifle });
  await page.evaluate(() => document.getElementById('forget-local').click()); await sleep(250);
  await load();
  const cleared = await page.evaluate(() => ({ hasLocal: window.poseTuner.current.hasLocal, rifle: JSON.parse(JSON.stringify(window.poseTuner.tuner.state('rifle').viewPose)), axp: JSON.parse(JSON.stringify(window.poseTuner.tuner.state('axe').viewPose)), badge: document.getElementById('override-badge').className }));
  check('Forget browser save clears persistence; a fresh load returns to code-default item poses', !cleared.hasLocal && Math.abs(cleared.rifle.p[0] - vp0.p[0]) < 1e-6 && JSON.stringify(cleared.axp) === JSON.stringify(axeDefaultPose) && !/on/.test(cleared.badge), { rifle: cleared.rifle });

  // ---- Reset this item / Reset everything ----
  await selectOption('item-select', 'axe');
  await selectOption('anim-clip-select', 'swing_tool');
  await setAnimTime(0.4);
  await page.evaluate(() => document.getElementById('anim-add-key').click()); await sleep(550);
  await page.evaluate(() => { window.poseTuner.tuner.setViewPose('axe', { p: [0.4, -0.1, -0.6] }); window.poseTuner.tuner.setViewPose('rifle', { p: [0.2, -0.13, -0.61] }); window.poseTuner.queueRender(false, true); }); await sleep(500);
  const preReset = await page.evaluate(() => ({ axeKeys: Object.keys(window.poseTuner.tuner.animList('axe')).length, axeP: window.poseTuner.tuner.state('axe').viewPose.p, rifleP: window.poseTuner.tuner.state('rifle').viewPose.p }));
  await page.evaluate(() => document.getElementById('reset-item').click()); await sleep(500);
  const postResetItem = await page.evaluate(() => ({ axeKeys: Object.keys(window.poseTuner.tuner.animList('axe')).length, axeP: window.poseTuner.tuner.state('axe').viewPose.p, rifleP: window.poseTuner.tuner.state('rifle').viewPose.p, clip: window.poseTuner.state.clip, keyIndex: window.poseTuner.state.keyIndex }));
  await page.evaluate(() => document.getElementById('reset-all').click()); await sleep(500);
  const postResetAll = await page.evaluate(() => ({ rifleP: window.poseTuner.tuner.state('rifle').viewPose.p, axeKeys: Object.keys(window.poseTuner.tuner.animList('axe')).length }));
  check('Reset this item restores that item\'s resting pose and clears its keys without touching other items',
    preReset.axeKeys === 1 && preReset.axeP[0] === 0.4 && preReset.rifleP[0] === 0.2 && postResetItem.axeKeys === 0 && JSON.stringify(postResetItem.axeP) === JSON.stringify(axeDefaultPose.p) && postResetItem.rifleP[0] === 0.2 && postResetItem.clip === '' && postResetItem.keyIndex === -1,
    { preReset, postResetItem });
  check('Reset everything restores every item pose and all keyframes', Math.abs(postResetAll.rifleP[0] - vp0.p[0]) < 1e-6 && postResetAll.axeKeys === 0, postResetAll);

  // ---- export shape: item data only; legacy hand sections are ignored ----
  const exp = await page.evaluate(() => {
    const t = window.poseTuner.tuner;
    t.setViewPose('axe', { p: [0.41, -0.091, -0.6] });
    t.animSetKey('axe', 'swing_tool', 0.5, null);
    t.animPatchKey('axe', 'swing_tool', 0, { viewOffset: { p: [0.01, 0.02, 0.03], r: [0, 0.1, 0] } });
    t.animPatchKey('axe', 'swing_tool', 0, { parts: { Body_Axe: { p: [0, 0, 0], r: [0, 0, 0] } } });
    const j = t.exportConfig();
    return {
      keys: Object.keys(j).sort(), version: j.version, viewPoseCount: Object.keys(j.viewPose || {}).length,
      holdableCount: window.poseTuner.tuner.state('rifle').holdables.length,
      axePose: j.viewPose.axe.p, animTopKeys: Object.keys(j.anim || {}).sort(), partsTopKeys: Object.keys(j.parts || {}).sort(),
      worldCfgKeys: Object.keys(j.worldCfg || {}).sort(),
      canonicalWorldKeys: window.poseTuner.win.DustRules.holdableItemIds(window.poseTuner.win.__island.items).slice().sort(),
      viewKey: j.anim.view.axe.swing_tool[0], jsonLen: JSON.stringify(j).length,
      legacyTop: ['hand', 'fp', 'world'].filter((k) => k in j),
      legacyKey: ['fp', 'viewPose', 'world'].filter((k) => k in j.anim.view.axe.swing_tool[0].pose),
    };
  });
  check('exportConfig is item-only: version 2 with view poses/keyframes plus BlockyPlayer world grip/offsets for every canonical item (no legacy hand/fp/world data)',
    exp.version === 2 && exp.keys.includes('viewPose') && exp.keys.includes('anim') && exp.keys.includes('parts') && exp.keys.includes('worldCfg') && exp.legacyTop.length === 0 && exp.viewPoseCount === exp.holdableCount && exp.holdableCount >= 29 && exp.axePose[0] === 0.41 &&
    JSON.stringify(exp.animTopKeys) === JSON.stringify(['deletedStock', 'view', 'world']) && JSON.stringify(exp.partsTopKeys) === JSON.stringify(['view']) && JSON.stringify(exp.worldCfgKeys) === JSON.stringify(exp.canonicalWorldKeys) && exp.canonicalWorldKeys.length === exp.holdableCount &&
    ['axe', 'bow', 'pickaxe', 'rifle', 'uzi', 'rock', 'torch', 'stone_axe', 'stone_pickaxe', 'hammer', 'sleeping_bag', 'tool_cupboard', 'cloth', 'bandage', 'c4', 'berries'].every((id) => exp.worldCfgKeys.includes(id)) &&
    exp.viewKey.t === 0.5 && JSON.stringify(exp.viewKey.pose.viewOffset) === JSON.stringify({ p: [0.01, 0.02, 0.03], r: [0, 0.1, 0] }) && exp.legacyKey.length === 0 && exp.jsonLen > 500,
    exp);

  const legacy = await page.evaluate(() => {
    const t = window.poseTuner.tuner, w = window.poseTuner.win;
    const before = JSON.stringify(t.exportConfig().viewPose);
    const cradleBefore = w.eval('JSON.stringify(OP_HAND_ORIENT.cradleR.F)');
    t.applyConfig({ hand: { cradleR: { F: [1, 0, 0], B: [0, 1, 0] } }, fp: { axe: { r: [9, 9, 9] } }, world: { axe: { off: [9, 9, 9], orient: [9, 9, 9] } } });
    const after = JSON.stringify(t.exportConfig().viewPose);
    return { same: before === after, cradleSame: cradleBefore === w.eval('JSON.stringify(OP_HAND_ORIENT.cradleR.F)'), fpType: w.eval('typeof OP_FP_GRIP'), axeWorldOff: JSON.parse(w.eval('JSON.stringify(OP_WORLD_CFG.axe.off)')), hasFp: 'fp' in t.state('axe') };
  });
  check('legacy hand/fp/world JSON sections are ignored by the item-only editor (world avatar config is untouched)',
    legacy.same && legacy.cradleSame && legacy.fpType === 'undefined' && legacy.hasFp === false && JSON.stringify(legacy.axeWorldOff) === JSON.stringify([0, 0.02, -0.02]), legacy);

  check('no page errors during pose editor interactions', errors.length === 0, errors.slice(0, 6));
  const failed = checks.filter((c) => !c).length;
  console.log(`RESULT ${checks.length - failed}/${checks.length} passed`);
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify({ checks, errors }, null, 1));
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
