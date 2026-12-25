'use strict';
// Pose Editor WORLD AVATAR auto-listing unit probe (no browser, no server).
// Verifies the world-model item list derives from the canonical ITEMS table,
// covers every existing item with a real held-model builder, auto-includes a
// synthetic future item, has no stale hard-coded five-item list, and that
// BlockyPlayer accepts/holds/tunes every canonical item plus a synthetic one.
// Run from the repository root: node dbg/pose_tuner_world_list_unit.js
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = path.join(__dirname, '..');
const rules = require('../shared/game-rules.js');

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2400); } catch (e) { return String(detail); } })()));
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const vecNear = (a, b, eps = 1e-6) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((n, i) => near(n, b[i], eps));
const FIVE_LIST = /\[\s*['"]axe['"]\s*,\s*['"]pickaxe['"]\s*,\s*['"]bow['"]\s*,\s*['"]rifle['"]\s*,\s*['"]uzi['"]\s*\]/;

(async () => {
  const opSrc = read('client/stages/17b-operator.js');
  const pmSrc = read('player-models.js');
  const tunerSrc = read('pose-tuner.js');
  const stage07 = read('client/stages/07-items-visuals-icons.js');
  const canonical = Object.keys(rules.ITEMS);

  // ---- 1. Canonical derivation -------------------------------------------
  const derived = rules.holdableItemIds();
  check('shared ITEMS exposes a holdableItemIds() derivation covering every canonical item',
    typeof rules.holdableItemIds === 'function' && JSON.stringify(derived) === JSON.stringify(canonical) && derived.length === 38 &&
    ['rock', 'torch', 'stone_axe', 'stone_pickaxe', 'hammer', 'sleeping_bag', 'tool_cupboard', 'cloth', 'bandage', 'c4', 'berries', 'metal_door', 'armored_door', 'rifle', 'uzi'].every((id) => derived.includes(id)),
    { count: derived.length, canonical: canonical.length, missing: canonical.filter((id) => !derived.includes(id)) });

  const future = { ...rules.ITEMS, synthetic_new_item: { name: 'Synthetic New Item', stack: 1 } };
  const futureIds = rules.holdableItemIds(future);
  check('a synthetic newly-added ITEMS entry is auto-included by the derivation (no pose-tuner list edit)',
    futureIds.length === derived.length + 1 && futureIds[futureIds.length - 1] === 'synthetic_new_item' && futureIds.indexOf('synthetic_new_item') === derived.length,
    { count: futureIds.length, last: futureIds[futureIds.length - 1] });
  const withWorn = { ...future, synthetic_hat: { name: 'Synthetic Hat', wearSlot: 'shirt' } };
  check('worn (wearSlot) entries stay out of the held/world-model list',
    !rules.holdableItemIds(withWorn).includes('synthetic_hat') && rules.holdableItemIds(withWorn).includes('synthetic_new_item'),
    rules.holdableItemIds(withWorn).filter((id) => id.startsWith('synthetic')));

  // ---- 2. No stale hard-coded five-item list ------------------------------
  const opWorldDerive = /const OP_BLOCKY_WORLD_IDS = globalThis\.DustRules\.holdableItemIds\(ITEMS\);/.test(opSrc);
  const opNoArray = !/OP_BLOCKY_WORLD_IDS\s*=\s*\[/.test(opSrc);
  check('17b derives OP_BLOCKY_WORLD_IDS live from canonical ITEMS (no array literal / no stale 5-item list)',
    opWorldDerive && opNoArray, { opWorldDerive, opNoArray });
  check('no hard-coded five-item world list remains in pose-tuner.js, 17b-operator.js or player-models.js',
    !FIVE_LIST.test(tunerSrc) && !FIVE_LIST.test(opSrc) && !FIVE_LIST.test(pmSrc) &&
    !/worldHoldables\(\)\s*\|\|\s*\[\s*['"]axe['"]/.test(tunerSrc),
    { tuner: FIVE_LIST.test(tunerSrc), op: FIVE_LIST.test(opSrc), pm: FIVE_LIST.test(pmSrc), fallback: /worldHoldables\(\)\s*\|\|\s*\[\s*['"]axe['"]/.test(tunerSrc) });
  check('17b worldHoldables/export/import/reset/tuning all run off the derived list',
    /worldHoldables: \(\) => OP_BLOCKY_WORLD_IDS\.slice\(\)/.test(opSrc) &&
    /worldCfg: Object\.fromEntries\(OP_BLOCKY_WORLD_IDS\.map/.test(opSrc) &&
    /if \(OP_BLOCKY_WORLD_IDS\.includes\(id\) && src && typeof src === 'object' && opBlockySetCfg\(id, src\)\) changed = true;/.test(opSrc) &&
    /const OP_BLOCKY_CFG_DEFAULTS = Object\.fromEntries\(OP_BLOCKY_WORLD_IDS\.map/.test(opSrc) &&
    /function opBlockyTuningResolve\(id, state\) \{\s*\n\s*if \(!OP_BLOCKY_WORLD_IDS\.includes\(id\)\) return null;/.test(opSrc) &&
    (opSrc.match(/holdables: OP_BLOCKY_WORLD_IDS\.slice\(\)/g) || []).length === 3,
    { defaults: /const OP_BLOCKY_CFG_DEFAULTS = Object\.fromEntries\(OP_BLOCKY_WORLD_IDS\.map/.test(opSrc) });

  // ---- 3. Every canonical item has a real held/world model builder --------
  const masterBody = opSrc.slice(opSrc.indexOf('function opBuildHeldMaster(id)'), opSrc.indexOf('function opCloneHeldGroup'));
  const looseAt = stage07.indexOf('function buildLooseItemMesh');
  const looseBody = looseAt >= 0 ? stage07.slice(looseAt, looseAt + 6000) : '';
  const builderIds = new Set([
    ...[...masterBody.matchAll(/id === '([a-z_0-9]+)'/g)].map((m) => m[1]),
    ...[...looseBody.matchAll(/id === '([a-z_0-9]+)'/g)].map((m) => m[1]),
  ]);
  const noBuilder = canonical.filter((id) => !builderIds.has(id));
  check('every canonical ITEMS entry has a real shared held-model builder branch (opBuildHeldMaster or buildLooseItemMesh); none lacks a world model',
    noBuilder.length === 0, { noBuilder, builders: builderIds.size });
  check('previously unbuilt newer items are now covered by the shared builder: hammer, metal_door, armored_door, sleeping_bag, tool_cupboard',
    ['hammer', 'metal_door', 'armored_door', 'sleeping_bag', 'tool_cupboard'].every((id) => builderIds.has(id)),
    ['hammer', 'metal_door', 'armored_door', 'sleeping_bag', 'tool_cupboard'].filter((id) => !builderIds.has(id)));
  const hookBody = opSrc.slice(opSrc.indexOf('function opBlockyBuildHeldModel(id)'), opSrc.indexOf('globalThis.DustWorldItemTuning ='));
  check('BlockyPlayer generic held props reuse the real shared held-item builders through DustWorldItemTuning.build (no placeholder branch)',
    /globalThis\.DustWorldItemTuning = \{ resolve: opBlockyTuningResolve, build: opBlockyBuildHeldModel \};/.test(opSrc) &&
    /OP_BLOCKY_WORLD_IDS\.includes\(id\)/.test(hookBody) && /opBuildHeldMaster\(id\)/.test(hookBody) && /opCloneHeldGroup\(proto\)/.test(hookBody) &&
    !/BoxGeometry|placeholder|stand-in/i.test(hookBody),
    { hookBody: hookBody.slice(0, 420) });

  // ---- 4. pose-tuner.js derives its world list from the runtime -----------
  check('pose-tuner.js refreshes worldIds from tuner.worldHoldables() (no hard-coded fallback) and fills names for every world item',
    /function syncWorldIds\(\)/.test(tunerSrc) &&
    /const live = tuner && typeof tuner\.worldHoldables === 'function' \? tuner\.worldHoldables\(\) : null;/.test(tunerSrc) &&
    /worldIds = Array\.isArray\(live\) && live\.length \? live\.slice\(\) : ids\.slice\(\)/.test(tunerSrc) &&
    /if \(isWorld\(\)\) syncWorldIds\(\);/.test(tunerSrc) &&
    /for \(const id of worldIds\) \{/.test(tunerSrc) &&
    /get worldIds\(\) \{ return worldIds\.slice\(\); \}/.test(tunerSrc),
    { sync: /function syncWorldIds\(\)/.test(tunerSrc), call: /if \(isWorld\(\)\) syncWorldIds\(\);/.test(tunerSrc) });
  check('pose-tuner item selection is driven by the derived worldIds list and no UI copy claims only five world props',
    /const list = isWorld\(\) \? worldIds : ids;/.test(tunerSrc) &&
    /itemSel\.innerHTML = list\.map\(\(id\) => `<option value="\$\{escapeAttr\(id\)\}">\$\{escapeAttr\(names\[id\]\.name\)\} — \$\{escapeAttr\(id\)\}<\/option>`\)\.join\(''\);/.test(tunerSrc) &&
    /worldIds\.length \+ ' world-model items'/.test(tunerSrc) &&
    !/axe, pickaxe, bow, rifle and uzi/.test(tunerSrc) &&
    !/world-held items/.test(tunerSrc),
    { list: /const list = isWorld\(\) \? worldIds : ids;/.test(tunerSrc), staleCopy: /axe, pickaxe, bow, rifle and uzi/.test(tunerSrc) });

  // ---- 5. BlockyPlayer really accepts/holds/tunes every canonical item ----
  // Load player-models.js in Node by pointing its bare 'three' import at the
  // bundled three.module.js (the browser resolves the same file via importmap).
  const tmpDir = path.join(ROOT, '.qwen', 'pose-tuner-world-list-unit');
  fs.mkdirSync(tmpDir, { recursive: true });
  const tmp = path.join(tmpDir, 'player-models-' + process.pid + '.mjs');
  const threeUrl = pathToFileURL(path.join(ROOT, 'three.module.js')).href;
  const transformed = pmSrc.replace("from 'three'", "from '" + threeUrl + "'");
  if (transformed === pmSrc) throw new Error('player-models.js no longer has the expected three import');
  fs.writeFileSync(tmp, transformed);
  const savedRules = globalThis.DustRules, savedDoc = globalThis.document, savedGunModels = globalThis.gunModels, savedHook = globalThis.DustWorldItemTuning;
  try {
    const THREE = await import(threeUrl);
    const pm = await import(pathToFileURL(tmp).href);
    globalThis.DustRules = rules;
    globalThis.document = {
      createElement() {
        return { width: 0, height: 0, getContext() { return { font: '', measureText: () => ({ width: 100 }), clearRect() {}, fillRect() {}, beginPath() {}, roundRect() {}, rect() {}, fill() {}, stroke() {}, fillText() {} }; } };
      },
    };
    globalThis.gunModels = {
      create(id) { const g = new THREE.Group(); g.name = 'proxy-gun-' + id; g.userData.proxyGun = id; return g; },
      info() { return { sockets: { muzzle: new THREE.Vector3(0, 0, 0) } }; },
    };
    const isHoldable = (id) => rules.holdableItemIds(globalThis.DustRules.ITEMS).includes(id);
    const tuneCfg = {};
    const DEFAULT_CFG = { off: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] };
    globalThis.DustWorldItemTuning = {
      resolve(id) {
        if (!isHoldable(id)) return null;
        const c = tuneCfg[id] || DEFAULT_CFG;
        return { off: c.off.slice(), rot: c.rot.slice(), scale: c.scale.slice() };
      },
      build(id) {
        if (!isHoldable(id)) return null;
        const g = new THREE.Group();
        g.name = 'held-' + id;
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.24, 0.08), new THREE.MeshBasicMaterial());
        mesh.name = 'model-' + id;
        g.add(mesh);
        g.visible = false;
        return g;
      },
    };

    check('player-models exports isWorldHoldableId backed by canonical holdableItemIds',
      typeof pm.isWorldHoldableId === 'function' && /export function isWorldHoldableId\(id\)/.test(pmSrc) &&
      /rules\.holdableItemIds\(rules\.ITEMS\)\.includes\(id\)/.test(pmSrc) && canonical.every((id) => pm.isWorldHoldableId(id) === true) &&
      pm.isWorldHoldableId('not_a_real_item') === false && pm.isWorldHoldableId('') === false,
      { wood: pm.isWorldHoldableId('wood'), axe: pm.isWorldHoldableId('axe'), unknown: pm.isWorldHoldableId('nope') });
    check('BlockyPlayer.setTool accepts every canonical item (not only the native prop list) via isWorldHoldableId(tool)',
      /let id = isWorldHoldableId\(tool\) \? tool : '';/.test(pmSrc) &&
      !/BLOCKY_TOOL_IDS\.indexOf\(tool\) !== -1 \|\| tool === 'bow' \|\| tool === 'rifle' \|\| tool === 'uzi' \? tool : ''/.test(pmSrc) &&
      /_makeHeldItemModel\(id\)/.test(pmSrc) && /this\.toolAnchorR\.add\(model\);/.test(pmSrc) && /this\.tools\[id\] = model;/.test(pmSrc),
      { setTool: /let id = isWorldHoldableId\(tool\) \? tool : '';/.test(pmSrc) });

    const player = new pm.BlockyPlayer({ id: 'world-list-unit', name: 'World Unit', color: '#6f9b83', seed: 3 });
    const native = Object.keys(player.tools).sort();
    const rows = [];
    for (const id of derived) {
      player.setTool(id);
      let prop = null, visible = false;
      if (id === 'bow') { prop = player.bow; visible = player.bow.visible; }
      else if (id === 'rifle' || id === 'uzi') { prop = player.guns[id]; visible = !!(prop && prop.visible); }
      else { prop = player.tools[id]; visible = !!(prop && prop.visible); }
      const visibleCount = Object.values(player.tools).filter((g) => g.visible).length + (player.bow.visible ? 1 : 0) + Object.values(player.guns).filter((g) => g.visible).length;
      rows.push({
        id, tool: player._tool, userTool: player.root.userData.tool, visible, visibleCount,
        childCount: prop ? prop.children.length : -1, name: prop ? prop.name : '',
      });
    }
    const bad = rows.filter((r) => r.tool !== r.id || r.userTool !== r.id || !r.visible || r.visibleCount !== 1 || r.childCount < 1);
    check('every canonical item is held on BlockyPlayer with a real visible prop (one visible prop at a time); native tools/bow/guns keep their existing props',
      bad.length === 0 && native.join(',') === ['axe', 'pickaxe', 'rock', 'stone_axe', 'stone_pickaxe', 'torch'].join(',') &&
      rows.find((r) => r.id === 'axe').name === 'held-axe' && rows.find((r) => r.id === 'bow').name === 'held-bow' &&
      rows.find((r) => r.id === 'rifle').name === 'remote-held-rifle' && rows.find((r) => r.id === 'wood').name === 'world-held-wood' &&
      rows.find((r) => r.id === 'hammer').name === 'world-held-hammer',
      { bad: bad.slice(0, 8), native, wood: rows.find((r) => r.id === 'wood'), hammer: rows.find((r) => r.id === 'hammer') });

    // Tuning offsets hit generic held props exactly like native tools.
    const woodCfg = { off: [0.05, -0.02, 0.01], rot: [0.1, 0.2, -0.3], scale: [1.2, 0.8, 1.1] };
    tuneCfg.wood = woodCfg;
    player.setTool('wood');
    player.update(0, { x: 0, y: 0, z: 0, yaw: 0, tool: 'wood' });
    const wg = player.tools.wood;
    check('DustWorldItemTuning offsets position/rotation/scale apply to a non-native (generic) held prop on the real BlockyPlayer',
      vecNear(wg.position.toArray(), woodCfg.off, 1e-6) && vecNear([wg.rotation.x, wg.rotation.y, wg.rotation.z], woodCfg.rot, 1e-6) && vecNear(wg.scale.toArray(), woodCfg.scale, 1e-6) && wg.visible === true,
      { pos: wg.position.toArray(), rot: [wg.rotation.x, wg.rotation.y, wg.rotation.z], scale: wg.scale.toArray() });
    delete tuneCfg.wood;
    player.update(0, { x: 0, y: 0, z: 0, yaw: 0, tool: 'wood' });
    check('resetting a generic held prop returns it to identity (zero offset/rotation, unit scale)',
      vecNear(wg.position.toArray(), [0, 0, 0], 1e-6) && vecNear(wg.scale.toArray(), [1, 1, 1], 1e-6), { pos: wg.position.toArray(), scale: wg.scale.toArray() });

    // Synthetic future item: add to the ITEMS table at runtime, no code edits.
    const extended = { ...rules.ITEMS, synthetic_new_item: { name: 'Synthetic New Item', stack: 1 } };
    globalThis.DustRules = { ...rules, ITEMS: extended };
    check('synthetic newly-added item is accepted by isWorldHoldableId from the live ITEMS table',
      pm.isWorldHoldableId('synthetic_new_item') === true && pm.isWorldHoldableId('axe') === true && pm.isWorldHoldableId('not_a_real_item') === false,
      { synth: pm.isWorldHoldableId('synthetic_new_item') });
    const synthCfg = { off: [0.02, 0.03, 0.04], rot: [0, 0.5, 0], scale: [1.1, 1.1, 1.1] };
    tuneCfg.synthetic_new_item = synthCfg;
    player.setTool('synthetic_new_item');
    player.update(0, { x: 0, y: 0, z: 0, yaw: 0, tool: 'synthetic_new_item' });
    const sg = player.tools.synthetic_new_item;
    check('synthetic newly-added item is held on BlockyPlayer and receives its DustWorldItemTuning offsets without any pose-tuner/BlockyPlayer list edit',
      player._tool === 'synthetic_new_item' && player.root.userData.tool === 'synthetic_new_item' && !!sg && sg.visible === true && sg.children.length >= 1 &&
      vecNear(sg.position.toArray(), synthCfg.off, 1e-6) && vecNear(sg.scale.toArray(), synthCfg.scale, 1e-6),
      { tool: player._tool, pos: sg && sg.position.toArray(), scale: sg && sg.scale.toArray() });
    delete tuneCfg.synthetic_new_item;
    globalThis.DustRules = rules;
    player.setTool('synthetic_new_item');
    check('after removing the synthetic item from ITEMS the same id is rejected again (no lingering hard-coded allowance)',
      player._tool === '' && player.root.userData.tool === null && Object.values(player.tools).every((g) => !g.visible) && !player.bow.visible &&
      Object.values(player.guns).every((g) => !g.visible), { tool: player._tool });

    // Worn entries and unknown ids must never be held or rendered.
    globalThis.DustRules = { ...rules, ITEMS: { ...rules.ITEMS, synthetic_hat: { name: 'Synthetic Hat', wearSlot: 'shirt' } } };
    player.setTool('synthetic_hat');
    check('a wearSlot entry is rejected as a held world prop', player._tool === '' && pm.isWorldHoldableId('synthetic_hat') === false && !player.tools.synthetic_hat, { tool: player._tool });
    globalThis.DustRules = rules;
    player.setTool('axe');
    player.setTool('not_a_real_item');
    check('unknown ids are rejected and hide the previous prop (no placeholder prop is ever created)',
      player._tool === '' && player.root.userData.tool === null && Object.values(player.tools).every((g) => !g.visible) && !player.tools.not_a_real_item, { tool: player._tool });
    // Model-less canonical item: builder returns null -> not held, never a flat placeholder.
    const realHook = globalThis.DustWorldItemTuning;
    globalThis.DustWorldItemTuning = { resolve: realHook.resolve, build: () => null };
    const bare = new pm.BlockyPlayer({ id: 'world-list-unit-bare', name: 'Bare Unit', color: '#6f9b83', seed: 4 });
    bare.setTool('cloth');
    check('a canonical item whose shared model cannot be built is treated as not held (no flat placeholder prop)',
      bare._tool === '' && !bare.tools.cloth && Object.values(bare.tools).every((g) => !g.visible), { tool: bare._tool, tools: Object.keys(bare.tools) });
    globalThis.DustWorldItemTuning = realHook;

    // Native fallback without DustRules: the original native props still work.
    globalThis.DustRules = undefined;
    const fallbackOk = pm.isWorldHoldableId('axe') === true && pm.isWorldHoldableId('wood') === false;
    globalThis.DustRules = rules;
    check('without DustRules loaded, the original native BlockyPlayer props remain accepted (robust degraded path)',
      fallbackOk, { fallbackOk });
  } finally {
    globalThis.DustRules = savedRules;
    globalThis.document = savedDoc;
    globalThis.gunModels = savedGunModels;
    globalThis.DustWorldItemTuning = savedHook;
    try { fs.unlinkSync(tmp); } catch (e) {}
    try { fs.rmdirSync(tmpDir); } catch (e) {}
  }

  const failed = checks.filter((c) => !c.ok).length;
  console.log('RESULT ' + (checks.length - failed) + '/' + checks.length + ' passed');
  process.exit(failed ? 1 : 0);
})().catch((err) => { console.error('PROBE ERROR', err); process.exit(1); });
