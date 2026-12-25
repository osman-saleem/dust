// Pose Editor keyframe workflow probe. Run against a Dust server at BASE_URL.
// Confirms the editor exposes the real built-in keyframes for tool swings and
// bow draw/release, edits those in place, lets several items keep independent
// tracks, supports authoring custom keys on clips with no built-in item motion,
// and persists all of it through browser save + reload.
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
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1500) : '')); };
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 600000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1500, height: 940, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) { errors.push(m.text()); console.log('CONSOLE', m.text()); } });
  // Hermetic code-default checks: serve an empty shipped override file so the
  // owner's tuned assets/operator/operator_grip_overrides.json cannot leak into
  // the stock-keyframe/default assertions. Browser save/reload still runs for
  // real through localStorage.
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
  async function select(id, value) {
    await page.evaluate(({ id, value }) => { const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); }, { id, value });
    await sleep(650);
  }
  async function setTime(value) {
    await page.evaluate((value) => { const el = document.getElementById('anim-time'); el.value = String(value); el.dispatchEvent(new Event('input', { bubbles: true })); }, value);
    await sleep(550);
  }
  async function setSlider(key, axis, value) {
    await page.evaluate(({ key, axis, value }) => {
      const el = document.querySelector(`input[data-vec="${key}"][data-axis="${axis}"]`);
      if (!el) throw new Error('missing slider ' + key + '[' + axis + ']');
      el.value = String(value); el.dispatchEvent(new Event('input', { bubbles: true }));
    }, { key, axis, value });
    await sleep(500);
  }
  async function clickChip(label) {
    const clicked = await page.evaluate((label) => {
      const el = [...document.querySelectorAll('.key-chip')].find((c) => c.textContent.includes(label));
      if (!el) return false; el.click(); return true;
    }, label);
    if (!clicked) throw new Error('no key chip for ' + label);
    await sleep(650);
  }
  const chips = () => page.evaluate(() => [...document.querySelectorAll('.key-chip')].map((c) => ({
    text: c.textContent.replace(/\s+/g, ' ').trim(),
    index: Number(c.dataset.keyIndex), t: Number(c.dataset.keyT), stock: c.classList.contains('stock'),
    active: c.classList.contains('active'), edited: c.classList.contains('edited'),
  })));
  const labelsOf = (cs) => cs.map((c) => c.text.replace(/^◆\s*/, '').replace(/\s+[0-9.]+%/, '').replace(/\s+edited$/, '').trim());
  const readVm = () => page.evaluate(() => {
    const w = window.poseTuner.win;
    return {
      p: JSON.parse(w.eval('JSON.stringify(vmGroup.position.toArray())')),
      r: JSON.parse(w.eval('JSON.stringify(vmGroup.rotation.toArray().slice(0, 3))')),
      s: JSON.parse(w.eval('JSON.stringify(vmGroup.scale.toArray())')),
    };
  });
  const snapshot = () => page.evaluate(() => {
    const t = window.poseTuner.tuner, s = window.poseTuner.state, c = window.poseTuner.current;
    return {
      id: s.id, clip: s.clip, time: s.time, keyIndex: s.keyIndex,
      status: document.getElementById('anim-status') && document.getElementById('anim-status').textContent,
      keyPose: c && c.keyPose, keyOffset: c && c.keyOffset, parts: c && c.parts,
      raw: (t.animList(s.id)[s.clip] || []).map((k) => JSON.parse(JSON.stringify(k))),
      vecKeys: [...new Set([...document.querySelectorAll('input[data-vec]')].map((i) => i.dataset.vec))].sort(),
    };
  });
  const stockPose = (id, clip, t) => page.evaluate(({ id, clip, t }) => window.poseTuner.tuner.animStockPose(id, clip, t), { id, clip, t });

  await load();
  const initial = await page.evaluate(() => ({
    ready: window.poseTuner.ready, id: window.poseTuner.state.id,
    items: [...document.querySelectorAll('#item-select option')].map((o) => o.value),
    holdables: window.poseTuner.tuner.state('rifle').holdables,
    cardIds: [...document.querySelectorAll('#sidebar .card')].map((c) => c.id).filter(Boolean),
  }));
  check('pose editor boots with every current holdable and only item pose/keyframe cards',
    initial.ready && initial.items.length === initial.holdables.length && initial.items.length >= 29 &&
    ['cloth', 'bandage', 'c4', 'berries'].every((id) => initial.items.includes(id)) &&
    JSON.stringify(initial.cardIds) === JSON.stringify(['pose-card', 'anim-card', 'parts-card']), initial);
  const missingViewmodels = [];
  for (const id of initial.items) {
    await select('item-select', id);
    const has = await page.evaluate(() => ({
      id: window.poseTuner.win.eval('vmId'), mesh: window.poseTuner.win.eval('!!vmMesh'),
      visible: window.poseTuner.win.eval('vmGroup.visible'), parentChildren: window.poseTuner.win.eval('vmGroup.children.length'),
    }));
    if (has.id !== id || !has.mesh || !has.visible || has.parentChildren < 1) missingViewmodels.push({ id, ...has });
  }
  check('every current holdable (including cloth, bandage, C4 and berries) builds a visible first-person held-item model in the tuner',
    missingViewmodels.length === 0, missingViewmodels);
  const newMasterModels = await page.evaluate((ids) => ids.map((id) => {
    try {
      return window.poseTuner.win.eval('(()=>{const g=opBuildHeldMaster(' + JSON.stringify(id) + '); return g ? { id: g.userData.id, children: g.children.length, kind: g.userData.kind } : null;})()');
    } catch (e) { return { id, error: e.message }; }
  }), ['cloth', 'bandage', 'c4', 'berries']);
  check('the new main-branch items also have shared world-avatar held models for Operator rigs',
    newMasterModels.every((m) => m && m.id && m.children >= 1 && !m.error), newMasterModels);

  // ---- stock tool keyframes: axe and pickaxe both show their real controls ----
  await select('item-select', 'axe');
  await select('anim-clip-select', 'swing_tool');
  let cs = await chips();
  check('Axe swing opens with its existing five control keys and no authored override yet',
    cs.length === 5 && cs.every((c) => c.stock) && JSON.stringify(labelsOf(cs)) === JSON.stringify(['Rest', 'Windup', 'Hit', 'Follow-through', 'Rest']) &&
    cs.every((c) => c.index === -1) && cs.map((c) => Math.round(c.t * 1000) / 10).join(',') === '0,27,50,69,100' &&
    (await snapshot()).raw.length === 0, { chips: cs });
  await select('item-select', 'pickaxe');
  await select('anim-clip-select', 'swing_tool');
  cs = await chips();
  check('Pickaxe has its own swing timing (24.8% windup, 46% hit, 65% follow-through), not the axe copy',
    cs.length === 5 && cs.every((c) => c.stock) && JSON.stringify(labelsOf(cs)) === JSON.stringify(['Rest', 'Windup', 'Hit', 'Follow-through', 'Rest']) &&
    close(cs[1].t, 0.2484, 1e-6) && close(cs[2].t, 0.46, 1e-6) && close(cs[3].t, 0.65, 1e-6), { chips: cs });
  const pickRest0 = await stockPose('pickaxe', 'swing_tool', 0);
  const pickDefaults = await page.evaluate(() => JSON.parse(JSON.stringify(window.poseTuner.tuner.state('pickaxe').viewPose)));

  await clickChip('Hit');
  let st = await snapshot();
  const hit = await page.evaluate(() => JSON.parse(window.poseTuner.win.eval('JSON.stringify(SWING_ANIM.pickaxe.hit)')));
  check('Clicking built-in Hit shows the actual authored hit pose in position, rotation and scale sliders',
    st.time === 0.46 && st.keyIndex === 2 && vecClose(st.keyPose.p, hit.p, 0.0006) && vecClose(st.keyPose.r, hit.r, 0.002) && vecClose(st.keyPose.s, hit.s, 0.011) &&
    st.vecKeys.join(',') === 'key-p,key-r,key-s,view-p,view-r' && st.raw.length === 5 &&
    st.raw.every((k) => Object.values(k.pose.viewOffset).every((a) => a.every((n) => n === 0))), { keyPose: st.keyPose, hit, vecKeys: st.vecKeys, rawCount: st.raw.length });
  let vm = await readVm();
  check('A fresh built-in Hit selection previews the real hit pose unchanged and leaves the static default alone',
    vecClose(vm.p, hit.p, 0.0006) && vecClose(vm.r, hit.r, 0.0006) && vecClose(vm.s, hit.s, 0.0006) &&
    JSON.stringify(await page.evaluate(() => window.poseTuner.tuner.state('pickaxe').viewPose)) === JSON.stringify(pickDefaults), { vm, hit });
  await page.evaluate(() => document.getElementById('keys-anchor') || document.getElementById('anim-keys').scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: path.join(OUT, '01_pickaxe_hit_builtin.png'), type: 'png' });

  // ---- edit the built-in pickaxe key: stock anchors keep every other pose intact ----
  await setSlider('key-p', 0, hit.p[0] + 0.12);
  await setSlider('key-r', 1, hit.r[1] / D2R + 8);
  await setSlider('key-s', 0, hit.s[0] + 0.05);
  st = await snapshot();
  vm = await readVm();
  const hitKey = st.raw.find((k) => close(k.t, 0.46, 1e-6));
  check('Editing Hit writes only that key\'s delta: +0.12 m X, +8 deg Y, +0.05 scale X',
    hitKey && close(hitKey.pose.viewOffset.p[0], 0.12, 0.0007) && close(hitKey.pose.viewOffset.r[1], 8 * D2R, 0.003) && close(hitKey.pose.viewOffset.s[0], 0.05, 0.0001) &&
    vecClose(vm.p, [hit.p[0] + hitKey.pose.viewOffset.p[0], hit.p[1] + hitKey.pose.viewOffset.p[1], hit.p[2] + hitKey.pose.viewOffset.p[2]], 0.001) &&
    vecClose(vm.r, [hit.r[0] + hitKey.pose.viewOffset.r[0], hit.r[1] + hitKey.pose.viewOffset.r[1], hit.r[2] + hitKey.pose.viewOffset.r[2]], 0.001) &&
    close(vm.s[0], hit.s[0] + 0.05, 0.001), { rawHit: hitKey && hitKey.pose.viewOffset, vm, hit });
  check('The edited Hit key is still a key of the Pickaxe swing (5 anchors remain), and the global default pose is untouched',
    st.raw.length === 5 && st.raw.filter((k) => Math.abs(k.t - 0.46) < 1e-6).length === 1 &&
    JSON.stringify(await page.evaluate(() => window.poseTuner.tuner.state('pickaxe').viewPose)) === JSON.stringify(pickDefaults), { rawTimes: st.raw.map((k) => k.t) });
  await page.screenshot({ path: path.join(OUT, '02_pickaxe_hit_edited.png'), type: 'png' });

  await setTime(0);
  const vmRest = await readVm();
  await setTime(0.2484);
  const vmWind = await readVm();
  await setTime(0.65);
  const vmFollow = await readVm();
  const follow = await page.evaluate(() => JSON.parse(window.poseTuner.win.eval('JSON.stringify(SWING_ANIM.pickaxe.follow)')));
  const wind = await page.evaluate(() => JSON.parse(window.poseTuner.win.eval('JSON.stringify(SWING_ANIM.pickaxe.windup)')));
  check('Untouched built-in Rest, Windup and Follow-through keys are exactly unchanged after editing Hit',
    vecClose(vmRest.p, pickRest0.p, 0.0004) && vecClose(vmRest.r, pickRest0.r, 0.0004) && vecClose(vmWind.p, wind.p, 0.0005) && vecClose(vmWind.r, wind.r, 0.0005) &&
    vecClose(vmFollow.p, follow.p, 0.003) && vecClose(vmFollow.r, follow.r, 0.003), { vmRest: vmRest.p, pickRest0: pickRest0.p, vmWind: vmWind.p, wind: wind.p, vmFollow: vmFollow.p, follow: follow.p });
  await setTime(0.35);
  const vmMid = await readVm(); const baseMid = await stockPose('pickaxe', 'swing_tool', 0.35);
  const u = (0.35 - 0.2484) / (0.46 - 0.2484);
  const expMidX = baseMid.p[0] + (hitKey.pose.viewOffset.p[0] - 0) * u;
  check('Mid-strike at 35% blends the original non-linear swing with a partial Stroke edit (not a constant whole-clip shift)',
    close(vmMid.p[0], expMidX, 0.003) && Math.abs(expMidX - baseMid.p[0]) > 0.035 && Math.abs(vmMid.p[0] - (baseMid.p[0] + 0.12)) > 0.03,
    { baseMidX: baseMid.p[0], midX: vmMid.p[0], expected: expMidX, interpolationU: u });

  // ---- switching items is independent ----
  await select('item-select', 'axe'); await select('anim-clip-select', 'swing_tool');
  cs = await chips();
  st = await snapshot();
  check('Pickaxe edits do not leak into Axe: Axe still has only unedited stock keys',
    cs.length === 5 && cs.every((c) => c.stock && !c.edited && c.index === -1) && st.raw.length === 0, { chips: cs });

  // ---- bow draw has built-in keys and all three transform sliders ----
  await select('item-select', 'bow'); await select('anim-clip-select', 'bow_draw');
  cs = await chips();
  check('Bow draw opens with five stock keys (rest, quarter, half, three-quarter, full draw)',
    cs.length === 5 && cs.every((c) => c.stock) && JSON.stringify(labelsOf(cs)) === JSON.stringify(['Rest', 'Quarter draw', 'Half draw', 'Three-quarter draw', 'Full draw']) &&
    cs.map((c) => c.t).join(',') === '0,0.25,0.5,0.75,1' && (await snapshot()).raw.length === 0, { chips: cs });
  await clickChip('Full draw');
  st = await snapshot();
  const bowAim = await page.evaluate(() => JSON.parse(window.poseTuner.win.eval('JSON.stringify({p:VM_BOW_AIM.p,r:VM_BOW_AIM.r,scale:VM_BOW_AIM_SCALE})')));
  const nockFull = await page.evaluate(() => JSON.parse(window.poseTuner.win.eval('JSON.stringify({rest:vmMesh.userData.bow.nockRest.toArray(),drawn:vmMesh.userData.bow.nockDrawn.toArray(),nock:vmMesh.userData.bow.nockLocal.toArray()})')));
  check('Full draw stock key shows the real aim pose, 0.23 aim scale and existing full bowstring pull',
    st.time === 1 && st.keyIndex === 4 && st.raw.length === 5 && vecClose(st.keyPose.p, bowAim.p, 0.0006) && vecClose(st.keyPose.r, bowAim.r, 0.0006) && vecClose(st.keyPose.s, [bowAim.scale, bowAim.scale, bowAim.scale], 0.001) &&
    close(st.parts['@bow-nock'].p[0], -0.28, 0.0006) && close(st.parts['@bow-nock'].p[2], 0.265, 0.0006) &&
    vecClose(nockFull.nock, nockFull.drawn, 0.0005), { keyPose: st.keyPose, nock: st.parts, bowAim, nockFull });
  vm = await readVm();
  check('Bow preview at built-in Full draw already renders only the held bow at the authored aim pose',
    vecClose(vm.p, bowAim.p, 0.0005) && vecClose(vm.r, bowAim.r, 0.0005) && vecClose(vm.s, [bowAim.scale, bowAim.scale, bowAim.scale], 0.0005), { vm, bowAim });
  await page.screenshot({ path: path.join(OUT, '03_bow_full_draw_builtin.png'), type: 'png' });

  await setSlider('key-p', 1, bowAim.p[1] + 0.06);
  await setSlider('key-s', 0, bowAim.scale + 0.07);
  st = await snapshot(); vm = await readVm();
  const fullKey = st.raw.find((k) => close(k.t, 1, 1e-6));
  check('Bow pose sliders edit the Full draw key: Y +0.06 m and aim scale 0.23 -> 0.30 in the real preview',
    fullKey && close(vm.p[1], bowAim.p[1] + fullKey.pose.viewOffset.p[1], 0.001) && close(vm.p[1], bowAim.p[1] + 0.06, 0.0015) &&
    close(fullKey.pose.viewOffset.p[1], 0.06, 0.0015) && close(vm.s[0], 0.30, 0.001) && close(fullKey.pose.viewOffset.s[0], 0.07, 0.001), { offset: fullKey && fullKey.pose.viewOffset, vm });
  await select('part-select', '@bow-nock');
  st = await snapshot();
  check('Selecting Bowstring nock on the stock key starts from the existing pull offset, not zero',
    st.parts['@bow-nock'] && close(st.parts['@bow-nock'].p[2], 0.265, 0.0006) && st.raw.find((k) => close(k.t, 1, 1e-6)).pose.parts['@bow-nock'] &&
    close(st.raw.find((k) => close(k.t, 1, 1e-6)).pose.parts['@bow-nock'].p[2], 0.265, 0.0006), { parts: st.parts, rawParts: st.raw.find((k) => close(k.t, 1, 1e-6)).pose.parts });
  await setSlider('part-p', 2, 0.315);
  vm = await readVm();
  const nockEdited = await page.evaluate(() => JSON.parse(window.poseTuner.win.eval('JSON.stringify({nock:vmMesh.userData.bow.nockLocal.toArray(),rest:vmMesh.userData.bow.nockRest.toArray(),arrow:vmBowArrow.position.toArray(),arrowVisible:vmBowArrow.visible})')));
  check('Editing the Full draw nock reshapes the string to Z=0.315 beyond rest and keeps the nocked arrow on it',
    close(nockEdited.nock[2], nockEdited.rest[2] + 0.315, 0.002) && nockEdited.nock[2] > nockFull.drawn[2] + 0.04 && nockEdited.arrowVisible === true, { nockEdited, nockFull });
  await page.screenshot({ path: path.join(OUT, '04_bow_full_draw_edited.png'), type: 'png' });

  await setTime(0.25);
  const vmBowQuarter = await readVm(); const stockQuarter = await stockPose('bow', 'bow_draw', 0.25);
  check('Untouched bow keys stay on the original animation after editing Full draw (Quarter draw at 25% is unchanged)',
    vecClose(vmBowQuarter.p, stockQuarter.p, 0.002) && vecClose(vmBowQuarter.r, stockQuarter.r, 0.002) && close(vmBowQuarter.s[0], stockQuarter.s[0], 0.002), { vmQuarter: vmBowQuarter, stockQuarter });

  await select('anim-clip-select', 'bow_release');
  cs = await chips();
  await setTime(0.5);
  const releaseVm = await readVm(); const releaseStock = await stockPose('bow', 'bow_release', 0.5);
  check('Bow release has its own built-in keys in reverse order and its midpoint preview matches the stock release pose',
    cs.length === 5 && JSON.stringify(labelsOf(cs)) === JSON.stringify(['Full draw', 'Three-quarter release', 'Half release', 'Quarter release', 'Rest']) &&
    vecClose(releaseVm.p, releaseStock.p, 0.001) && close(releaseVm.s[0], releaseStock.s[0], 0.001), { chips: cs, releaseP: releaseVm.p, releaseStock: releaseStock.p });

  // ---- draw clips also expose the existing raise animation ----
  await select('anim-clip-select', 'draw_bow');
  cs = await chips();
  await setTime(0);
  const drawStart = await readVm();
  check('A bow draw-from-raised clip exposes its existing raise animation as stock keys and starts at the raised pose',
    cs.length === 2 && cs.every((c) => c.stock) && JSON.stringify(labelsOf(cs)) === JSON.stringify(['Raised', 'Resting']) && vecClose(drawStart.p, [0.34, -0.78, -0.42], 0.001), { chips: cs, drawStart });
  await setTime(0.25);
  const drawQuarter = await readVm(); const stockDrawQuarter = await stockPose('bow', 'draw_bow', 0.25);
  check('Scrubbing the existing draw clip to 25% shows the partially raised stock animation',
    vecClose(drawQuarter.p, stockDrawQuarter.p, 0.001) && vecClose(drawQuarter.r, stockDrawQuarter.r, 0.001), { drawQuarter, stockDrawQuarter });
  await select('anim-clip-select', 'carry_bow');
  const afterDraw = await readVm(); const bowRest = await stockPose('bow', 'carry_bow', 0);
  check('Leaving a draw clip restores the carried pose immediately instead of leaving the preview half-raised',
    vecClose(afterDraw.p, bowRest.p, 0.001) && vecClose(afterDraw.r, bowRest.r, 0.001), { afterDraw, bowRest });

  // ---- author a brand-new keyframed animation on a clip with no built-in item motion ----
  await select('item-select', 'rifle'); await select('anim-clip-select', 'reload_rifle');
  st = await snapshot();
  const emptyText = await page.evaluate(() => document.getElementById('anim-keys').textContent.trim());
  check('Rifle reload has no built-in first-person item motion, so its timeline starts empty and ready for custom keys',
    st.raw.length === 0 && (await chips()).length === 0 && /No built-in clip phases/.test(emptyText), { emptyText });
  const rifleRest = await stockPose('rifle', 'reload_rifle', 0.5);
  await setTime(0.5);
  await page.evaluate(() => document.getElementById('anim-add-key').click()); await sleep(650);
  st = await snapshot();
  check('Add key creates a custom Rifle reload key at 50% whose sliders show the real rest pose including rifle scale 0.25',
    st.raw.length === 1 && st.time === 0.5 && st.keyIndex === 0 && JSON.stringify(labelsOf(await chips())) === JSON.stringify(['Custom']) &&
    vecClose(st.keyPose.p, rifleRest.p, 0.0006) && vecClose(st.keyPose.r, rifleRest.r, 0.002) && vecClose(st.keyPose.s, [0.25, 0.25, 0.25], 0.001), { keyPose: st.keyPose, rifleRest, chips: await chips() });
  await setSlider('key-p', 0, rifleRest.p[0] + 0.05);
  await setSlider('key-r', 2, rifleRest.r[2] / D2R + 6);
  await setSlider('key-s', 0, 0.35);
  vm = await readVm(); st = await snapshot();
  check('Custom Rifle reload key can key position, rotation and scale independently (X +0.05 m, Z +6 deg, X scale 0.25 -> 0.35)',
    absClose(vm.p[0], rifleRest.p[0] + 0.05, 0.001) && absClose(vm.p[0], st.keyPose.p[0], 0.001) && absClose(vm.r[2], rifleRest.r[2] + 6 * D2R, 0.003) &&
    absClose(vm.s[0], 0.35, 0.001) && absClose(vm.s[1], 0.25, 0.001) && absClose(st.raw[0].pose.viewOffset.p[0], 0.05, 0.001) && absClose(st.raw[0].pose.viewOffset.s[0], 0.10, 0.001),
    { vm, keyPose: st.keyPose, keyOffset: st.keyOffset });
  await page.screenshot({ path: path.join(OUT, '05_rifle_custom_key.png'), type: 'png' });
  await setTime(1);
  await page.evaluate(() => document.getElementById('anim-add-key').click()); await sleep(650);
  st = await snapshot();
  await setTime(0.75);
  vm = await readVm();
  const rk0 = st.raw[0].pose.viewOffset;
  check('A second custom key at 100% bounds the motion: at 75% the real preview is halfway between the 50% key and rest',
    st.raw.length === 2 && close(st.raw[1].t, 1, 1e-6) && absClose(vm.p[0], rifleRest.p[0] + rk0.p[0] * 0.5, 0.002) && absClose(vm.r[2], rifleRest.r[2] + rk0.r[2] * 0.5, 0.003) && absClose(vm.s[0], 0.25 + rk0.s[0] * 0.5, 0.002),
    { raw: st.raw.map((k) => ({ t: k.t, off: k.pose.viewOffset })), vm, rifleRest });

  // ---- save in browser + reload: every item's edits persist independently ----
  await page.evaluate(() => document.getElementById('save-local').click()); await sleep(300);
  await load();
  await select('item-select', 'pickaxe'); await select('anim-clip-select', 'swing_tool');
  cs = await chips();
  const pickHitChip = cs.find((c) => /Hit/.test(c.text));
  await clickChip('Hit');
  st = await snapshot(); vm = await readVm();
  check('Reload restores the edited Pickaxe Hit key (marked edited on the stock chip) at its modified pose',
    cs.length === 5 && pickHitChip && pickHitChip.stock && pickHitChip.edited && st.raw.length === 5 &&
    absClose(st.keyPose.p[0], hit.p[0] + 0.12, 0.001) && absClose(vm.p[0], hit.p[0] + 0.12, 0.001) && absClose(vm.s[0], hit.s[0] + 0.05, 0.001),
    { chip: pickHitChip, keyPose: st.keyPose, vm });
  await select('item-select', 'bow'); await select('anim-clip-select', 'bow_draw');
  cs = await chips(); const bowFullChip = cs.find((c) => /Full draw/.test(c.text));
  await clickChip('Full draw'); st = await snapshot(); vm = await readVm();
  check('Reload restores the edited Bow Full draw pose, scale and nock pull without mixing into Pickaxe',
    cs.length === 5 && bowFullChip && bowFullChip.stock && bowFullChip.edited && st.raw.length === 5 &&
    absClose(vm.p[1], bowAim.p[1] + 0.06, 0.002) && absClose(vm.s[0], 0.30, 0.001) && absClose(st.parts['@bow-nock'].p[2], 0.315, 0.001),
    { chip: bowFullChip, vm, parts: st.parts });
  await select('item-select', 'rifle'); await select('anim-clip-select', 'reload_rifle');
  cs = await chips(); st = await snapshot();
  check('Reload restores the two custom Rifle reload keys alongside the untouched stock clips of other items',
    cs.length === 2 && cs.every((c) => !c.stock && c.index >= 0) && st.raw.length === 2 && close(st.raw[0].t, 0.5, 1e-6) && close(st.raw[1].t, 1, 1e-6), { chips: cs });

  // ---- reset one stock key / reset the clip returns to the shipped animation ----
  await select('item-select', 'pickaxe'); await select('anim-clip-select', 'swing_tool');
  await clickChip('Hit');
  await page.evaluate(() => document.getElementById('anim-zero-key').click()); await sleep(650);
  vm = await readVm(); cs = await chips();
  check('Reset this key restores the built-in Pickaxe Hit pose and clears its edited marker while keeping all stock keys visible',
    cs.length === 5 && cs.find((c) => /Hit/.test(c.text)).edited === false && vecClose(vm.p, hit.p, 0.0005) && vecClose(vm.s, hit.s, 0.0005) && (await snapshot()).raw.length === 5, { vm, chips: cs });
  await page.evaluate(() => document.getElementById('anim-clear-clip').click()); await sleep(650);
  cs = await chips(); st = await snapshot();
  check('Reset clip to stock removes the authored override entirely and leaves the built-in Pickaxe keys visible and original',
    cs.length === 5 && cs.every((c) => c.stock && !c.edited && c.index === -1) && st.raw.length === 0, { chips: cs });

  check('no page errors during stock-key, custom-key, multi-item and persistence checks', errors.length === 0, errors.slice(0, 8));
  const failed = checks.filter((c) => !c).length;
  console.log(`RESULT ${checks.length - failed}/${checks.length} passed`);
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify({ checks, errors }, null, 1));
  await browser.close();
  process.exit(failed ? 1 : 0);
  function absClose(a, b, eps = 0.002) { return Math.abs(a - b) <= eps; }
})();
