// Pose Editor WORLD AVATAR all-items probe. Verifies the world-model item list
// is derived from canonical ITEMS (all 38 holdables, including the newer
// rock/torch/stone tools, hammer, deployables, materials and consumables),
// that every item selects its real BlockyPlayer held prop and populates the
// world grip editor, that sliders move/rotate/scale a non-native prop, that a
// future item added to the runtime world list appears automatically, and that
// save/export/reload covers every item.
//
// Run against an ISOLATED server (never the owner's live 8021 / .dust state):
//   $env:DUST_STATE_FILE='.qwen/pose-tuner-probe/state.json'; node server.js 8137
//   $env:BASE_URL='http://localhost:8137'; node dbg/pose_tuner_all_items_probe.js
const fs = require('fs');
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const OUT = path.join(__dirname, 'pose_tuner_all_items_shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const close = (a, b, eps = 0.002) => Math.abs(a - b) <= eps;
const vecClose = (a, b, eps = 0.002) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => close(v, b[i], eps));
const D2R = Math.PI / 180;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1800) : '')); };
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 600000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1500, height: 940, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) { errors.push(m.text()); console.log('CONSOLE', m.text()); } });
  // Hermetic code-default expectations: the owner-tuned shipped override file
  // (assets/operator/operator_grip_overrides.json) must not leak into this
  // probe. Serve an empty override file; the browser save/reload path below
  // still runs for real.
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (/operator_grip_overrides\.json(\?|$)/.test(req.url())) req.respond({ status: 200, contentType: 'application/json', body: '{}' }).catch(() => {});
    else req.continue().catch(() => {});
  });

  async function load() {
    await page.goto(BASE + '/pose-tuner.html', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__poseTunerReady === true', { timeout: 180000 });
    await sleep(650);
  }
  async function select(id, value) {
    await page.evaluate(({ id, value }) => { const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); }, { id, value });
    await sleep(450);
  }
  async function setSlider(key, axis, value) {
    await page.evaluate(({ key, axis, value }) => { const el = document.querySelector(`input[data-vec="${key}"][data-axis="${axis}"]`); if (!el) throw new Error('missing ' + key + '[' + axis + ']'); el.value = String(value); el.dispatchEvent(new Event('input', { bubbles: true })); }, { key, axis, value });
    await sleep(450);
  }
  // Real BlockyPlayer prop lookup in the preview iframe (the actual game model).
  const withProp = (id) => `(()=>{const a=OP_TUNER_BLOCKY; const id=${JSON.stringify(id)}; const h=id==='bow'?a.bow:(id==='rifle'||id==='uzi'?a.guns[id]:a.tools[id]); if(!h) return null; let meshes=0; h.traverse((o)=>{ if(o.isMesh || o.isLine) meshes++; }); return { name:h.name, meshes, visible:h.visible, children:h.children.length, pos:h.position.toArray(), rot:[h.rotation.x,h.rotation.y,h.rotation.z], scale:h.scale.toArray(), tool:a._tool, userTool:a.root.userData.tool };})()`;
  // Select an item in WORLD AVATAR mode and let the editor rebuild/render.
  async function selectWorld(id) {
    return page.evaluate(async (id) => {
      const sel = document.getElementById('item-select');
      sel.value = id; sel.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      await new Promise((r) => setTimeout(r, 40));
      const PT = window.poseTuner, t = PT.tuner;
      const info = t.world();
      return {
        id, stateId: PT.state.id, currentId: PT.current && PT.current.id, mode: PT.current && PT.current.mode, sel: sel.value,
        info: info && { world: info.world, id: info.id, avatarModel: info.avatarModel, avatarId: info.avatarId, clip: info.clip, holder: info.holder },
        poseText: document.getElementById('pose-card').innerText,
        animText: document.getElementById('anim-card').innerText,
        sliders: { p: document.querySelectorAll('input[data-vec="world-p"]').length, r: document.querySelectorAll('input[data-vec="world-r"]').length, s: document.querySelectorAll('input[data-vec="world-s"]').length },
        cfg: t.worldCfg(id),
      };
    }, id);
  }

  await load();
  const boot = await page.evaluate(() => {
    const PT = window.poseTuner, w = PT.win, I = w.__island;
    return {
      ready: PT.ready, canonical: w.DustRules.holdableItemIds(I.items),
      viewItems: [...document.querySelectorAll('#item-select option')].map((o) => o.value),
      holdables: PT.tuner.state('rifle').holdables, poseIds: PT.ids,
      counter: document.getElementById('item-count').textContent,
    };
  });
  check('editor boots with every canonical holdable in first-person mode (38: all ITEMS entries, including new tools, hammer, deployables, materials, consumables)',
    boot.ready && boot.canonical.length === 38 && JSON.stringify(boot.holdables) === JSON.stringify(boot.canonical) &&
    boot.viewItems.length === 38 && boot.canonical.every((id) => boot.viewItems.includes(id)) &&
    ['rock', 'torch', 'stone_axe', 'stone_pickaxe', 'hammer', 'stone', 'metal_ore', 'metal', 'cloth', 'bandage', 'c4', 'berries', 'rifle_bullets', '9mm_bullets', 'sleeping_bag', 'tool_cupboard', 'metal_door', 'armored_door'].every((id) => boot.viewItems.includes(id)),
    { n: boot.viewItems.length, canonical: boot.canonical.length, missing: boot.canonical.filter((id) => !boot.viewItems.includes(id)) });

  // ---- enter WORLD AVATAR mode: the list must be ALL canonical ITEMS -------
  await page.evaluate(() => { const w = window.poseTuner.win; w.__island.setDayTime(0.25); w.eval('updateSky(0.016)'); document.getElementById('mode-world').click(); });
  await sleep(1800);
  const mode = await page.evaluate(() => {
    const PT = window.poseTuner, t = PT.tuner, w = PT.win;
    const opts = [...document.querySelectorAll('#item-select option')].map((o) => ({ value: o.value, label: o.textContent }));
    return {
      mode: PT.state.mode, currentMode: PT.current && PT.current.mode, id: PT.state.id,
      items: opts.map((o) => o.value), labels: opts.map((o) => o.label),
      worldIds: t.worldHoldables(), uiWorldIds: PT.worldIds, canonical: w.DustRules.holdableItemIds(w.__island.items),
      counter: document.getElementById('item-count').textContent, note: document.getElementById('mode-note').textContent,
      poseText: document.getElementById('pose-card').innerText, animText: document.getElementById('anim-card').innerText,
      info: t.world(), blockyVisible: w.eval('OP_TUNER_BLOCKY && OP_TUNER_BLOCKY.root.visible'), blockyModel: w.eval('OP_TUNER_BLOCKY && OP_TUNER_BLOCKY.root.userData.playerModel'),
    };
  });
  check('WORLD AVATAR selector lists ALL 38 canonical ITEMS holdables (derived live from ITEMS, not the old 5-item list) and every label is populated',
    mode.mode === 'world' && mode.currentMode === 'world' && JSON.stringify(mode.items) === JSON.stringify(mode.canonical) &&
    JSON.stringify(mode.worldIds) === JSON.stringify(mode.canonical) && JSON.stringify(mode.uiWorldIds) === JSON.stringify(mode.canonical) &&
    mode.items.length === 38 && ['axe', 'pickaxe', 'bow', 'rifle', 'uzi', 'rock', 'torch', 'stone_axe', 'stone_pickaxe', 'hammer', 'stone', 'metal_ore', 'metal', 'cloth', 'bandage', 'c4', 'berries', 'rifle_bullets', '9mm_bullets', 'sleeping_bag', 'tool_cupboard', 'metal_door', 'armored_door', 'furnace', 'chest', 'small_chest', 'wood', 'build_plan', 'arrow', 'door', 'ladder', 'code_lock', 'high_quality_metal', 'high_quality_metal_ore', 'sulfur', 'sulfur_ore', 'charcoal', 'gunpowder'].every((id) => mode.items.includes(id)) &&
    mode.labels.every((l, i) => l && l.includes(mode.items[i])) &&
    /38 world-model items/.test(mode.counter) && /every item in the ITEMS table/.test(mode.note) && /automatically/.test(mode.note) &&
    mode.blockyVisible === true && mode.blockyModel === 'blocky-voxel-player' && mode.info && mode.info.world === true,
    { n: mode.items.length, canonical: mode.canonical.length, counter: mode.counter, note: mode.note, missingLabels: mode.labels.filter((l, i) => !l.includes(mode.items[i])).length });
  check('world editor shows the real BlockyPlayer (not the Operator rig), the world grip card and no stale "only five props" copy',
    /WORLD HELD ITEM/.test(mode.poseText) && /BlockyPlayer/.test(mode.poseText) && /player-models\.js/.test(mode.poseText) && /ITEMS/.test(mode.poseText) && /newly added items show up here automatically/.test(mode.poseText) &&
    !/Live remote players display held props for axe, pickaxe, bow, rifle and uzi/.test(mode.poseText) && !/axe, pickaxe, bow, rifle and uzi/.test(mode.note) && !/Operator rig/.test(mode.poseText) &&
    mode.info.avatarModel === 'blocky-voxel-player' && mode.info.avatarId === 'pose-tuner-world',
    { pose: mode.poseText.slice(0, 420), anim: mode.animText.slice(0, 180) });

  // ---- every canonical item: selection populates the editor + real prop ----
  const rows = []; const rowFailures = [];
  for (const id of boot.canonical) {
    const r = await selectWorld(id);
    const prop = await page.evaluate((fn) => window.poseTuner.win.eval(fn), withProp(id));
    const ok = r.stateId === id && r.currentId === id && r.sel === id && r.mode === 'world' &&
      r.info && r.info.world === true && r.info.id === id && r.info.avatarModel === 'blocky-voxel-player' && r.info.holder && r.info.holder.visible === true &&
      prop && prop.visible === true && prop.meshes >= 1 && prop.tool === id && prop.userTool === id &&
      /WORLD HELD ITEM/.test(r.poseText) && r.sliders.p === 3 && r.sliders.r === 3 && r.sliders.s === 3 &&
      r.cfg && Array.isArray(r.cfg.off) && r.cfg.off.length === 3 && r.cfg.rot.length === 3 && r.cfg.scale.length === 3;
    rows.push({ id, ok, propName: prop && prop.name, meshes: prop && prop.meshes, holder: r.info && r.info.holder, selected: r.info && r.info.id, cfg: r.cfg });
    if (!ok) rowFailures.push({ id, stateId: r.stateId, currentId: r.currentId, info: r.info, prop, sliders: r.sliders, pose: r.poseText.slice(0, 120) });
  }
  const distinctProps = new Set(rows.filter((r) => r.ok).map((r) => r.propName));
  check('selecting each of the 38 canonical items populates the world editor (WORLD HELD ITEM + 3x position/rotation/scale sliders) and renders that item\'s own real prop on the live BlockyPlayer (never silently falling back to Axe)',
    rowFailures.length === 0 && rows.length === 38 && rows.every((r) => r.ok) && distinctProps.size === 38,
    { failures: rowFailures.slice(0, 6), distinctProps: distinctProps.size, sample: rows.filter((r) => ['wood', 'hammer', 'sleeping_bag', 'tool_cupboard', 'cloth', 'stone', 'rifle_bullets', 'metal_door'].includes(r.id)).map((r) => ({ id: r.id, prop: r.propName, meshes: r.meshes, holder: r.holder && { visible: r.holder.visible } })) });

  // ---- real sliders on a non-native item: wood is held on the BlockyPlayer ----
  await select('item-select', 'wood'); await sleep(350);
  const wood0 = await page.evaluate(() => {
    const PT = window.poseTuner, w = PT.win;
    return { cfg: PT.tuner.worldCfg('wood'), prop: w.eval('(()=>{const h=OP_TUNER_BLOCKY.tools.wood; return {pos:h.position.toArray(), rot:[h.rotation.x,h.rotation.y,h.rotation.z], scale:h.scale.toArray(), name:h.name};})()'), text: document.getElementById('pose-card').innerText };
  });
  check('Wood (a non-native world prop) opens with the code-default zero offset / rotation / unit scale on its real BlockyPlayer held prop',
    JSON.stringify(wood0.cfg) === JSON.stringify({ off: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] }) &&
    vecClose(wood0.prop.pos, [0, 0, 0], 1e-6) && vecClose(wood0.prop.rot, [0, 0, 0], 1e-6) && vecClose(wood0.prop.scale, [1, 1, 1], 1e-6) &&
    wood0.prop.name === 'world-held-wood' && /right-hand carry anchor/.test(wood0.text),
    { cfg: wood0.cfg, prop: wood0.prop });
  await page.screenshot({ path: path.join(OUT, '01_world_mode_all_items.png'), type: 'png' });
  await setSlider('world-p', 0, 0.05); await setSlider('world-r', 1, 10); await setSlider('world-s', 0, 1.15);
  await sleep(350);
  const wood1 = await page.evaluate(() => {
    const PT = window.poseTuner, w = PT.win, t = PT.tuner;
    return { cfg: t.worldCfg('wood'), info: t.world(), prop: w.eval('(()=>{const h=OP_TUNER_BLOCKY.tools.wood; return {pos:h.position.toArray(), rot:[h.rotation.x,h.rotation.y,h.rotation.z], scale:h.scale.toArray(), visible:h.visible};})()') };
  });
  check('World sliders move, rotate and scale the real non-native Wood prop on the BlockyPlayer model (live preview + saved config agree)',
    close(wood1.cfg.off[0], 0.05, 0.001) && close(wood1.cfg.rot[1], 10 * D2R, 0.002) && close(wood1.cfg.scale[0], 1.15, 0.001) &&
    vecClose(wood1.prop.pos, wood1.cfg.off, 0.001) && vecClose(wood1.prop.rot, wood1.cfg.rot, 0.002) && vecClose(wood1.prop.scale, wood1.cfg.scale, 0.001) &&
    vecClose(wood1.info.holder.position, wood1.cfg.off, 0.001) && wood1.prop.visible === true,
    { cfg: wood1.cfg, prop: wood1.prop, holder: wood1.info.holder });
  await page.screenshot({ path: path.join(OUT, '02_world_wood_tuned.png'), type: 'png' });

  // Another item must stay independent (no shared default/reference leak).
  await select('item-select', 'cloth'); await sleep(400);
  const cloth0 = await page.evaluate(() => ({ cfg: window.poseTuner.tuner.worldCfg('cloth'), prop: window.poseTuner.win.eval('(()=>{const h=OP_TUNER_BLOCKY.tools.cloth; return {pos:h.position.toArray(), scale:h.scale.toArray(), visible:h.visible};})()') }));
  check('tuning Wood does not leak into another generic item: Cloth keeps its own default grip and identity transform',
    JSON.stringify(cloth0.cfg) === JSON.stringify({ off: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] }) && vecClose(cloth0.prop.pos, [0, 0, 0], 1e-6) && vecClose(cloth0.prop.scale, [1, 1, 1], 1e-6) && cloth0.prop.visible === true,
    cloth0);
  await page.screenshot({ path: path.join(OUT, '06_world_cloth.png'), type: 'png' });
  await select('item-select', 'wood'); await sleep(400);
  const wood2 = await page.evaluate(() => ({ cfg: window.poseTuner.tuner.worldCfg('wood'), prop: window.poseTuner.win.eval('(()=>{const h=OP_TUNER_BLOCKY.tools.wood; return {pos:h.position.toArray(), rot:[h.rotation.x,h.rotation.y,h.rotation.z], scale:h.scale.toArray()};})()') }));
  check('re-selecting Wood restores its tuned grip and real prop transform independently of Cloth',
    close(wood2.cfg.off[0], 0.05, 0.001) && vecClose(wood2.prop.pos, wood2.cfg.off, 0.001),
    { cfg: wood2.cfg, prop: wood2.prop });

  // ---- screenshots of the newer/non-tool items on the real BlockyPlayer ----
  for (const [id, file] of [['hammer', '03_world_hammer.png'], ['sleeping_bag', '04_world_sleeping_bag.png'], ['tool_cupboard', '05_world_tool_cupboard.png'], ['stone_pickaxe', '08_world_stone_pickaxe.png'], ['bandage', '09_world_bandage.png'], ['berries', '10_world_berries.png']]) {
    await select('item-select', id); await sleep(600);
    await page.screenshot({ path: path.join(OUT, file), type: 'png' });
  }
  // ---- future item: the runtime list is the single source for the dropdown --
  const future = await page.evaluate(async () => {
    const PT = window.poseTuner, t = PT.tuner, w = PT.win;
    const synthetic = 'synthetic_new_item';
    const derivedWithFuture = w.DustRules.holdableItemIds({ ...w.DustRules.ITEMS, [synthetic]: { name: 'Synthetic New Item', stack: 1 } });
    const baseList = t.worldHoldables();
    const orig = t.worldHoldables;
    let listed = false, label = '', ids = [];
    // Simulate a real future item: present in the canonical ITEMS table (for
    // its display name) and in the runtime world list, with no pose-tuner edit.
    const hadItem = Object.prototype.hasOwnProperty.call(w.__island.items, synthetic);
    const prevItem = w.__island.items[synthetic];
    w.__island.items[synthetic] = { name: 'Synthetic New Item', stack: 1 };
    try {
      t.worldHoldables = () => orig().concat([synthetic]);
      document.getElementById('mode-view').click(); await new Promise((r) => setTimeout(r, 700));
      document.getElementById('mode-world').click(); await new Promise((r) => setTimeout(r, 1500));
      ids = [...document.querySelectorAll('#item-select option')].map((o) => o.value);
      const opt = [...document.querySelectorAll('#item-select option')].find((o) => o.value === synthetic);
      listed = !!opt; label = opt ? opt.textContent : '';
    } finally {
      t.worldHoldables = orig;
      if (hadItem) w.__island.items[synthetic] = prevItem; else delete w.__island.items[synthetic];
    }
    document.getElementById('mode-view').click(); await new Promise((r) => setTimeout(r, 700));
    document.getElementById('mode-world').click(); await new Promise((r) => setTimeout(r, 1500));
    const restored = [...document.querySelectorAll('#item-select option')].map((o) => o.value);
    return { derivedWithFuture, syntheticInDerivation: derivedWithFuture.includes(synthetic), baseCount: baseList.length, listed, label, ids: ids.slice(-3), restored, restoredCount: restored.length };
  });
  check('a future item added to the canonical ITEMS derivation is auto-included by the runtime world list and appears in the WORLD AVATAR dropdown without any pose-tuner list edit',
    future.syntheticInDerivation === true && future.baseCount === 38 && future.listed === true && future.ids.includes('synthetic_new_item') && /Synthetic New Item/.test(future.label) &&
    future.restoredCount === 38 && !future.restored.includes('synthetic_new_item'),
    future);

  // ---- save / export / reload for a non-native world prop ------------------
  await select('item-select', 'wood'); await sleep(350);
  await page.evaluate(() => document.getElementById('save-local').click()); await sleep(400);
  const exported = await page.evaluate(() => {
    const w = window.poseTuner.win, j = window.poseTuner.tuner.exportConfig();
    return { worldKeys: Object.keys(j.worldCfg || {}).sort(), canonical: w.DustRules.holdableItemIds(w.__island.items).slice().sort(), wood: j.worldCfg.wood, cloth: j.worldCfg.cloth, axe: j.worldCfg.axe, top: Object.keys(j).sort(), anim: Object.keys(j.anim || {}).sort(), parts: Object.keys(j.parts || {}) };
  });
  check('save/export covers every canonical item: worldCfg has all 38 ids with the tuned Wood grip and untouched defaults for the rest (no legacy hand/fp/world sections)',
    JSON.stringify(exported.worldKeys) === JSON.stringify(exported.canonical) && exported.worldKeys.length === 38 &&
    close(exported.wood.off[0], 0.05, 0.001) && close(exported.wood.rot[1], 10 * D2R, 0.002) && close(exported.wood.scale[0], 1.15, 0.001) &&
    JSON.stringify(exported.cloth) === JSON.stringify({ off: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] }) &&
    JSON.stringify(exported.axe) === JSON.stringify({ off: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] }) &&
    JSON.stringify(exported.top) === JSON.stringify(['anim', 'parts', 'savedAt', 'version', 'viewPose', 'worldCfg']) && JSON.stringify(exported.anim) === JSON.stringify(['deletedStock', 'view', 'world']) && JSON.stringify(exported.parts) === JSON.stringify(['view']),
    { worldKeys: exported.worldKeys, wood: exported.wood, cloth: exported.cloth, top: exported.top });

  await load();
  await page.evaluate(() => { const w = window.poseTuner.win; w.__island.setDayTime(0.25); w.eval('updateSky(0.016)'); document.getElementById('mode-world').click(); });
  await sleep(1800);
  await select('item-select', 'wood'); await sleep(500);
  const reloaded = await page.evaluate(() => {
    const PT = window.poseTuner, t = PT.tuner, w = PT.win;
    return { items: [...document.querySelectorAll('#item-select option')].map((o) => o.value), mode: PT.state.mode, id: PT.state.id, cfg: t.worldCfg('wood'), prop: w.eval('(()=>{const h=OP_TUNER_BLOCKY.tools.wood; return {pos:h.position.toArray(), rot:[h.rotation.x,h.rotation.y,h.rotation.z], scale:h.scale.toArray(), visible:h.visible};})()'), info: t.world() };
  });
  check('Save + reload restores the tuned non-native Wood world grip on the real BlockyPlayer and the full 38-item selector',
    reloaded.mode === 'world' && reloaded.id === 'wood' && reloaded.items.length === 38 &&
    close(reloaded.cfg.off[0], 0.05, 0.001) && close(reloaded.cfg.rot[1], 10 * D2R, 0.002) && close(reloaded.cfg.scale[0], 1.15, 0.001) &&
    vecClose(reloaded.prop.pos, reloaded.cfg.off, 0.001) && vecClose(reloaded.prop.rot, reloaded.cfg.rot, 0.002) && vecClose(reloaded.prop.scale, reloaded.cfg.scale, 0.001) && reloaded.prop.visible === true,
    { items: reloaded.items.length, cfg: reloaded.cfg, prop: reloaded.prop });
  await page.screenshot({ path: path.join(OUT, '07_world_reload_wood.png'), type: 'png' });

  // ---- reset a non-native item's world grip --------------------------------
  await page.evaluate(() => document.getElementById('world-reset-grip').click()); await sleep(700);
  const reset = await page.evaluate(() => {
    const t = window.poseTuner.tuner, w = window.poseTuner.win;
    return { cfg: t.worldCfg('wood'), prop: w.eval('(()=>{const h=OP_TUNER_BLOCKY.tools.wood; return {pos:h.position.toArray(), rot:[h.rotation.x,h.rotation.y,h.rotation.z], scale:h.scale.toArray()};})()') };
  });
  check('Reset world grip restores the non-native Wood prop to its code default (zero offset/rotation, unit scale)',
    JSON.stringify(reset.cfg) === JSON.stringify({ off: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] }) &&
    vecClose(reset.prop.pos, [0, 0, 0], 1e-6) && vecClose(reset.prop.rot, [0, 0, 0], 1e-6) && vecClose(reset.prop.scale, [1, 1, 1], 1e-6),
    reset);

  check('no page errors during all-item world selection, tuning, future-item inclusion, save/reload or reset', errors.length === 0, errors.slice(0, 8));
  const failed = checks.filter((c) => !c).length;
  console.log('RESULT ' + (checks.length - failed) + '/' + checks.length + ' passed');
  fs.writeFileSync(path.join(OUT, 'all_items_result.json'), JSON.stringify({ checks, errors, rows }, null, 1));
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FATAL', e && e.stack || e); process.exit(1); });
