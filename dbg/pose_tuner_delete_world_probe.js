// Pose Editor follow-up probe: real keyframe deletion (stock + custom) and
// restored world-avatar held-item grip/animation tuning, persistence, and
// application in the normal third-person game loop.
const fs = require('fs');
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const OUT = path.join(__dirname, 'pose_tuner_keyframe_shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const close = (a, b, eps = 0.002) => Math.abs(a - b) <= eps;
const vecClose = (a, b, eps = 0.002) => a.length === b.length && a.every((v, i) => close(v, b[i], eps));
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1600) : '')); };
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 600000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1500, height: 940, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) { errors.push(m.text()); console.log('CONSOLE', m.text()); } });

  async function load() {
    await page.goto(BASE + '/pose-tuner.html', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__poseTunerReady === true', { timeout: 180000 });
    await sleep(600);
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
  async function worldInfo() {
    return page.evaluate(() => {
      const w = window.poseTuner.win, info = window.poseTuner.tuner.world();
      // Re-run the attachment solve at dt=0 so the avatar pose is frozen. The
      // arm IK then converges on the holder target and holder.position minus
      // the solved palm equals cfg.off (+ any world position offset).
      const rel = JSON.parse(w.eval(`JSON.stringify((()=>{const a=__island.operator.avatar;if(!a)return null;a.anim.time=0;a.anim.locoCycle=0;a.anim.carryTime=0;for(let i=0;i<4;i++)updateOperatorLocal(0);const h=a._opProps[vmId];if(!h)return null;return {position:h.position.toArray(),rotation:h.rotation.toArray().slice(0,3),scale:h.scale.toArray(),rawNock:h.userData.mesh&&h.userData.mesh.userData&&h.userData.mesh.userData.bow?h.userData.mesh.userData.bow.nockLocal.toArray():null,rawRest:h.userData.mesh&&h.userData.mesh.userData&&h.userData.mesh.userData.bow?h.userData.mesh.userData.bow.nockRest.toArray():null,holderVisible:h.visible};})())`));
      return { ...info, rel };
    });
  }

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
    cs.length === 4 && !cs.some((c) => /Hit/.test(c.text)) && cs.map((c) => c.text).join('|') === '◆ Rest 0.0%|◆ Windup 27.0%|◆ Follow-through 69.0%|◆ Rest 100.0%' &&
    st.del.length === 1 && close(st.del[0], 0.5, 1e-9) && st.raw.length === 4 && /1 deleted/.test(st.status) && st.btn === 'Reset clip to stock', { chips: cs, rawTimes: st.raw.map((k) => k.t), deleted: st.del, status: st.status });

  await setTime(0.46);
  const vmRemoved = await readVm();
  const windStock = await stockPose('axe', 'swing_tool', 0.27), followStock = await stockPose('axe', 'swing_tool', 0.69);
  const u = (0.46 - 0.27) / (0.69 - 0.27);
  const lerp3 = (a, b) => a.map((n, i) => n + (b[i] - n) * u);
  const expectedRemoved = { p: lerp3(windStock.p, followStock.p), r: lerp3(windStock.r, followStock.r), s: lerp3(windStock.s, followStock.s) };
  check('With Hit deleted, the real 46% preview no longer uses the hit pose; it interpolates Windup -> Follow-through instead',
    vecClose(vmRemoved.p, expectedRemoved.p, 0.002) && vecClose(vmRemoved.r, expectedRemoved.r, 0.003) && vecClose(vmRemoved.s, expectedRemoved.s, 0.003) &&
    Math.hypot(vmRemoved.p[0] - hitStock.p[0], vmRemoved.p[1] - hitStock.p[1], vmRemoved.p[2] - hitStock.p[2]) > 0.1,
    { at46: vmRemoved, expected: expectedRemoved, removedStockHit: hitStock });
  await setTime(0);
  const vmRestAfterDelete = await readVm(); const restStock = await stockPose('axe', 'swing_tool', 0);
  await setTime(0.69);
  const vmFollowAfterDelete = await readVm();
  check('Remaining stock keys still render: Rest at 0% and Follow-through at 69% stay anchored',
    vecClose(vmRestAfterDelete.p, restStock.p, 0.001) && vecClose(vmRestAfterDelete.r, restStock.r, 0.001) && vecClose(vmFollowAfterDelete.p, followStock.p, 0.002) && vecClose(vmFollowAfterDelete.r, followStock.r, 0.003),
    { rest: vmRestAfterDelete, restStock, follow: vmFollowAfterDelete, followStock });
  await page.evaluate(() => document.getElementById('anim-clear-clip').click()); await sleep(750);
  cs = await chips(); st = await page.evaluate(() => ({ raw: (window.poseTuner.tuner.animList('axe').swing_tool || []).length, del: window.poseTuner.tuner.animDeletedStock('axe', 'swing_tool').length }));
  await setTime(0.46); const vmRestored = await readVm(); const restoredStock = await stockPose('axe', 'swing_tool', 0.46);
  check('Reset clip to stock restores the deleted built-in Hit key and the exact original non-linear swing',
    cs.length === 5 && cs.some((c) => /Hit 50.0%/.test(c.text)) && st.raw === 0 && st.del === 0 && vecClose(vmRestored.p, restoredStock.p, 0.001) && vecClose(vmRestored.r, restoredStock.r, 0.002), { chips: cs, vmRestored, restoredStock });

  // Delete again, save in this browser, reload, verify the deletion persists.
  await clickChip('Hit'); await page.evaluate(() => document.getElementById('anim-del-key').click()); await sleep(700);
  await page.evaluate(() => document.getElementById('save-local').click()); await sleep(350);
  await load(); await select('item-select', 'axe'); await select('anim-clip-select', 'swing_tool');
  cs = await chips(); st = await page.evaluate(() => ({ del: window.poseTuner.tuner.animDeletedStock('axe', 'swing_tool'), raw: window.poseTuner.tuner.animList('axe').swing_tool || [] }));
  await setTime(0.46); const vmReloadRemoved = await readVm();
  check('A deleted built-in key stays deleted after browser save + reload, with the same interpolated swing',
    cs.length === 4 && !cs.some((c) => /Hit 50.0%/.test(c.text)) && st.del.length === 1 && close(st.del[0], 0.5, 1e-9) && st.raw.length === 4 &&
    vecClose(vmReloadRemoved.p, expectedRemoved.p, 0.002) && vecClose(vmReloadRemoved.r, expectedRemoved.r, 0.003), { chips: cs, deleted: st.del, vm: vmReloadRemoved, expected: expectedRemoved });
  await page.evaluate(() => document.getElementById('anim-clear-clip').click()); await sleep(750);
  cs = await chips();
  check('Resetting the clip clears tombstones and returns to the clean five-key Axe stock timeline',
    cs.length === 5 && cs.every((c) => c.stock && !c.edited && c.index === -1) && (await page.evaluate(() => window.poseTuner.tuner.animDeletedStock('axe', 'swing_tool').length)) === 0, cs);

  // ================= world-avatar item tuning =================
  await page.evaluate(() => {
    const w = window.poseTuner.win;
    w.__island.setDayTime(0.25);
    w.eval('updateSky(0.016)');
    document.getElementById('mode-world').click();
  }); await sleep(1700);
  let wi = await worldInfo();
  let mode = await page.evaluate(() => { const I = window.poseTuner.win.__island, c = window.poseTuner.current; return { mode: window.poseTuner.state.mode, currentMode: c && c.mode, third: I.operator.thirdPerson, avatarVisible: I.operator.avatar && I.operator.avatar.root.visible, vm: window.poseTuner.win.eval('vmGroup.visible'), tab: document.getElementById('mode-world').classList.contains('active'), poseText: document.getElementById('pose-card').innerText, animText: document.getElementById('anim-card').innerText, controls: ['world-anchor', 'world-r-orient', 'world-left-mode', 'world-pitch', 'world-palm', 'world-reset-grip'].every((id) => !!document.getElementById(id)) }; });
  check('WORLD AVATAR mode switches the real frozen preview to the local rigged player, hides the first-person viewmodel and shows grip controls',
    mode.mode === 'world' && mode.currentMode === 'world' && mode.third === true && mode.avatarVisible === true && mode.vm === false && mode.tab && mode.controls &&
    /WORLD HELD ITEM/.test(mode.poseText) && /WORLD ITEM KEYFRAMES/.test(mode.animText) && wi.rel && wi.rel.holderVisible === true && wi.id === 'axe', { mode: { ...mode, poseText: mode.poseText.slice(0, 160), animText: mode.animText.slice(0, 100) }, world: { cfg: wi.cfg, rel: wi.rel } });
  const axeCfg0 = await page.evaluate(() => window.poseTuner.tuner.worldCfg('axe'));
  const worldPos0 = wi.rel.position;
  check('Axe world grip starts from its code default (right hand, verticalR grip, offset/orientation values) on the rendered world avatar holder',
    axeCfg0.anchor === 'r' && axeCfg0.rOrient === 'verticalR' && vecClose(axeCfg0.off, [0, 0.02, -0.02], 1e-6) && Array.isArray(worldPos0) && worldPos0.every(Number.isFinite) && vecClose(wi.rel.rotation, axeCfg0.orient, 0.002) && vecClose(wi.rel.scale, [1, 1, 1], 0.001), { cfg: axeCfg0, rel: wi.rel });

  await setSlider('world-p', 0, 0.05);
  wi = await worldInfo();
  let axeCfg = await page.evaluate(() => window.poseTuner.tuner.worldCfg('axe'));
  const posAfterMove = wi.rel.position;
  check('World position slider moves the held axe +0.05 m along root X on the real avatar and updates the holder offset',
    close(axeCfg.off[0], 0.05, 0.001) && close(posAfterMove[0] - worldPos0[0], 0.05, 0.002),
    { cfgOff: axeCfg.off, before: worldPos0, after: posAfterMove, delta: posAfterMove.map((n, i) => n - worldPos0[i]) });
  const beforeRot = wi.rel.rotation;
  await setSlider('world-r', 0, axeCfg0.orient[0] / (Math.PI / 180) + 10);
  wi = await worldInfo(); axeCfg = await page.evaluate(() => window.poseTuner.tuner.worldCfg('axe'));
  check('World rotation slider tilts the visible held axe +10 degrees around root X and updates OP_WORLD_CFG orientation',
    close(axeCfg.orient[0], axeCfg0.orient[0] + 10 * Math.PI / 180, 0.006) && close(wi.rel.rotation[0], beforeRot[0] + 10 * Math.PI / 180, 0.006) && close(wi.rel.position[0] - worldPos0[0], 0.05, 0.002), { cfgOrient: axeCfg.orient, holderRot: wi.rel.rotation, beforeRot });
  await page.screenshot({ path: path.join(OUT, '06_world_avatar_axe_grip.png'), type: 'png' });

  // Anchor select, grip preset, pitch/palm sliders and reset.
  const posBeforeAnchor = (await worldInfo()).rel.position;
  await select('world-anchor', 'l'); await sleep(550);
  wi = await worldInfo(); axeCfg = await page.evaluate(() => window.poseTuner.tuner.worldCfg('axe'));
  const anchorMove = Math.hypot(...wi.rel.position.map((n, i) => n - posBeforeAnchor[i]));
  check('Anchor select moves the world item to the left-hand target and updates OP_WORLD_CFG.anchor',
    axeCfg.anchor === 'l' && anchorMove > 0.05, { anchor: axeCfg.anchor, move: anchorMove, before: posBeforeAnchor, after: wi.rel.position });
  await select('world-r-orient', 'pistolR'); await sleep(500);
  await select('world-left-mode', 'foregrip'); await sleep(500);
  axeCfg = await page.evaluate(() => window.poseTuner.tuner.worldCfg('axe'));
  check('Grip preset and left-hand support selects update the world-avatar hand targets',
    axeCfg.rOrient === 'pistolR' && axeCfg.leftMode === 'foregrip' && axeCfg.lOrient === 'supportL', axeCfg);
  await page.evaluate(() => { for (const [id, val] of [['world-pitch', '0.25'], ['world-palm', '0.08']]) { const el = document.getElementById(id); el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); } }); await sleep(700);
  axeCfg = await page.evaluate(() => window.poseTuner.tuner.worldCfg('axe'));
  check('Look-pitch response and palm-offset sliders tune their world config values', close(axeCfg.pitchK, 0.25, 0.001) && close(axeCfg.palmOffset, 0.08, 0.001), axeCfg);
  await page.evaluate(() => document.getElementById('world-reset-grip').click()); await sleep(750);
  axeCfg = await page.evaluate(() => window.poseTuner.tuner.worldCfg('axe'));
  check('Reset world grip restores the Axe code default', JSON.stringify(axeCfg) === JSON.stringify(axeCfg0), axeCfg);
  // Re-apply a custom grip after checking Reset; this is the configuration we
  // persist and then verify in the normal third-person game loop.
  await setSlider('world-p', 0, 0.05);
  await setSlider('world-r', 0, axeCfg0.orient[0] / (Math.PI / 180) + 10);
  axeCfg = await page.evaluate(() => window.poseTuner.tuner.worldCfg('axe'));

  // World keyframes on the rigged avatar.
  await select('anim-clip-select', 'swing_tool');
  cs = await chips();
  check('World animation timeline exposes the existing swing clip phases for hand-relative item offsets',
    cs.length === 5 && cs.every((c) => c.stock && c.index === -1) && cs.some((c) => /Hit 50.0%/.test(c.text)) && (await page.evaluate(() => Object.keys(window.poseTuner.tuner.worldAnimList('axe')).length)) === 0, cs);
  await clickChip('Hit');
  const wHit0 = await worldInfo();
  let worldRaw = await page.evaluate(() => window.poseTuner.tuner.worldAnimList('axe').swing_tool || []);
  check('Selecting world Hit seeds zero-offset anchor keys and leaves the real world pose at its baseline rotation/scale',
    worldRaw.length === 5 && vecClose(wHit0.rel.rotation, [0.9625, axeCfg.orient[1], -0.4510351303831147], 0.003) && vecClose(wHit0.rel.scale, [1, 1, 1], 0.001) && worldRaw.every((k) => !k.pose.worldOffset || Object.values(k.pose.worldOffset).every((a) => a.every((n) => n === 0))), { rawCount: worldRaw.length, rel: wHit0.rel, cfgOrient: axeCfg.orient });
  await setSlider('key-p', 0, 0.05); await setSlider('key-r', 1, 10); await setSlider('key-s', 2, 0.1);
  const wHit1 = await worldInfo(); worldRaw = await page.evaluate(() => window.poseTuner.tuner.worldAnimList('axe').swing_tool || []);
  const wHitKey = worldRaw.find((k) => close(k.t, 0.5, 1e-6));
  check('Editing the world Hit key layers +0.05 m X, +10 deg Y and Z scale +0.1 onto the real third-person axe after hand/rig motion',
    wHitKey && close(wHitKey.pose.worldOffset.p[0], 0.05, 0.0007) && close(wHitKey.pose.worldOffset.r[1], 10 * Math.PI / 180, 0.003) && close(wHitKey.pose.worldOffset.s[2], 0.1, 0.0002) &&
    vecClose(wHit1.rel.position, wHit0.rel.position.map((n, i) => n + wHitKey.pose.worldOffset.p[i]), 0.002) && vecClose(wHit1.rel.rotation, wHit0.rel.rotation.map((n, i) => n + wHitKey.pose.worldOffset.r[i]), 0.002) && close(wHit1.rel.scale[2], 1.1, 0.001) && vecClose(wHit1.rel.scale.slice(0, 2), [1, 1], 0.001),
    { raw: wHitKey && wHitKey.pose.worldOffset, rel: wHit1.rel, baseRel: wHit0.rel, cfgOff: axeCfg.off });
  await page.screenshot({ path: path.join(OUT, '07_world_avatar_axe_animated.png'), type: 'png' });
  await page.evaluate(() => document.getElementById('mode-view').click()); await sleep(1300);
  const backView = await page.evaluate(() => { const w = window.poseTuner.win, I = w.__island; return { mode: window.poseTuner.state.mode, current: window.poseTuner.current && window.poseTuner.current.mode, third: I.operator.thirdPerson, vmVisible: w.eval('vmGroup.visible'), poseText: document.getElementById('pose-card').innerText, animTitle: document.getElementById('anim-card').innerText }; });
  check('Switching back to FIRST-PERSON ITEM hides the rig, restores the real item viewmodel and rebuilds the first-person editor',
    backView.mode === 'view' && backView.current === 'view' && backView.third === false && backView.vmVisible === true && /DEFAULT ITEM POSE/.test(backView.poseText) && /KEYFRAME EDITOR/.test(backView.animTitle), { mode: backView.mode, current: backView.current, third: backView.third, vmVisible: backView.vmVisible, animTitle: backView.animTitle.slice(0, 80) });
  await page.evaluate(() => document.getElementById('mode-world').click()); await sleep(1400);
  const backWorld = await page.evaluate(() => { const w = window.poseTuner.win, I = w.__island; return { mode: window.poseTuner.state.mode, third: I.operator.thirdPerson, vmVisible: w.eval('vmGroup.visible'), rootVisible: I.operator.avatar && I.operator.avatar.root.visible, rawCount: (window.poseTuner.tuner.worldAnimList('axe').swing_tool || []).length }; });
  check('Switching to WORLD AVATAR again returns to the rig preview with the world key edits intact',
    backWorld.mode === 'world' && backWorld.third === true && backWorld.vmVisible === false && backWorld.rootVisible === true && backWorld.rawCount === 5, backWorld);
  // Mode changes reset the selected clip control; reselect the same seeded Hit
  // key to continue the mid-swing interpolation check with the stored raw keys.
  await select('anim-clip-select', 'swing_tool'); await clickChip('Hit');

  await setTime(0.35);
  const wMid = await worldInfo();
  const wMidOff = await page.evaluate(() => window.poseTuner.tuner.worldAnimResolve('axe', 'swing_tool', 0.35));
  const wu = (0.35 - 0.27) / (0.5 - 0.27);
  check('At 35% the real third-person item blends the world offset from Windup (zero) toward Hit and still includes procedural swing',
    close(wMidOff.worldOffset.p[0], 0.05 * wu, 0.002) && close(wMid.rel.rotation[0], -0.25625, 0.003) && close(wMid.rel.rotation[1], axeCfg.orient[1] + 10 * Math.PI / 180 * wu, 0.002) && wMid.rel.scale[2] < 1.08 && wMid.rel.scale[2] > 1.01,
    { resolved: wMidOff.worldOffset, rel: wMid.rel, cfg: axeCfg, u: wu });

  // World movable part: bowstring nock on the real world-avatar bow mesh.
  await select('item-select', 'bow'); await sleep(500); await select('anim-clip-select', 'bow_draw'); await clickChip('Full draw');
  st = await page.evaluate(() => ({ parts: window.poseTuner.current.parts, stock: window.poseTuner.tuner.worldStockParts('bow', 'bow_draw', 1), raw: window.poseTuner.tuner.worldAnimList('bow').bow_draw, partOpts: [...document.querySelectorAll('#part-select option')].map((o) => o.value) }));
  check('World Bow Full draw starts its nock part from the existing pull offset scaled to the world held-bow model',
    st.parts['@bow-nock'] && close(st.parts['@bow-nock'].p[0], -0.2016, 0.001) && close(st.parts['@bow-nock'].p[2], 0.1908, 0.001) && st.partOpts.includes('@bow-nock') && st.raw.length === 5, { currentPart: st.parts['@bow-nock'], stock: st.stock, rawParts: st.raw.find((k) => close(k.t, 1, 1e-6)).pose.parts });
  await select('part-select', '@bow-nock'); await sleep(500);
  const bow0 = await worldInfo();
  await setSlider('part-p', 2, 0.24);
  const bow1 = await worldInfo(); const bowRaw = await page.evaluate(() => { const t = window.poseTuner.tuner, k = (t.worldAnimList('bow').bow_draw || []).find((x) => Math.abs(x.t - 1) < 1e-4); return { part: k && k.pose.parts && k.pose.parts['@bow-nock'], resolved: t.worldAnimResolve('bow', 'bow_draw', 1).parts }; });
  check('A world keyed bowstring nock override reshapes the actual third-person bowstring and nock beyond the stock pull',
    bowRaw.part && close(bowRaw.part.p[2], 0.24, 0.004) && close(bow1.rel.rawNock[2], bow1.rel.rawRest[2] + bowRaw.part.p[2], 0.003) && bow1.rel.rawNock[2] > bow0.rel.rawNock[2] + 0.04 && bowRaw.resolved && bowRaw.resolved['@bow-nock'],
    { rawPart: bowRaw.part, before: bow0.rel.rawNock, after: bow1.rel.rawNock, rest: bow1.rel.rawRest });
  await page.screenshot({ path: path.join(OUT, '08_world_avatar_bow_nock.png'), type: 'png' });

  // ================= persistence + real third-person game loop =================
  await page.evaluate(() => document.getElementById('save-local').click()); await sleep(350);
  const exported = await page.evaluate(() => window.poseTuner.tuner.exportConfig());
  check('Export includes world tuning without restoring legacy hand/fp/world fields',
    exported.worldCfg && exported.worldCfg.axe && exported.worldCfg.bow && exported.anim.world && exported.anim.world.axe && exported.anim.world.bow && exported.parts.world &&
    !('hand' in exported) && !('fp' in exported) && !('world' in exported), { top: Object.keys(exported), axeCfg: exported.worldCfg.axe, axeTracks: exported.anim.world.axe && Object.keys(exported.anim.world.axe), bowParts: exported.anim.world.bow.bow_draw && exported.anim.world.bow.bow_draw.length });
  await load();
  await page.evaluate(() => document.getElementById('mode-world').click()); await sleep(1700);
  await select('item-select', 'axe'); await select('anim-clip-select', 'swing_tool');
  cs = await chips(); axeCfg = await page.evaluate(() => window.poseTuner.tuner.worldCfg('axe'));
  check('Save + reload restores the world Axe grip and marks its world Hit key edited on the clip phase timeline',
    close(axeCfg.off[0], 0.05, 0.001) && close(axeCfg.orient[0], axeCfg0.orient[0] + 10 * Math.PI / 180, 0.006) && cs.length === 5 && cs.find((c) => /Hit/.test(c.text)).edited === true && cs.find((c) => /Hit/.test(c.text)).stock === true, { cfg: axeCfg, chips: cs });
  await clickChip('Hit'); const reloadedWorld = await worldInfo();
  check('Reloaded world Hit key still applies the saved offsets to the real rendered avatar-holder',
    close(reloadedWorld.rel.scale[2], 1.1, 0.001) && close(reloadedWorld.rel.rotation[1], axeCfg.orient[1] + 10 * Math.PI / 180, 0.003) && close(reloadedWorld.rel.rotation[0], 0.9625, 0.003) && close(reloadedWorld.rel.position[0], wHit1.rel.position[0], 0.003), { rel: reloadedWorld.rel, savedRel: wHit1.rel, cfg: axeCfg });
  await select('item-select', 'bow'); await select('anim-clip-select', 'bow_draw');
  const bowSave = await page.evaluate(() => { const t = window.poseTuner.tuner; const k = (t.worldAnimList('bow').bow_draw || []).find((x) => Math.abs(x.t - 1) < 1e-4); return { part: k && k.pose.parts && k.pose.parts['@bow-nock'], chips: [...document.querySelectorAll('.key-chip')].map((c) => c.textContent.trim()) }; });
  check('Reload also restores the Bow world nock part override on its Full draw key', bowSave.part && close(bowSave.part.p[2], 0.24, 0.004) && bowSave.chips.some((x) => /Full draw/.test(x) && /edited/.test(x)), bowSave);

  // Leave the frame and load the normal game page in the same browser profile.
  const room = 'pose_world_game_' + Date.now();
  await page.goto(`${BASE}/index.html?room=${room}&name=WorldTuneCheck`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.operator && window.__operatorPoseTuner', { timeout: 120000 });
  await page.waitForFunction('window.__island.multiplayer.online === true', { timeout: 30000 }).catch(() => {});
  await sleep(650);
  const normalLoaded = await page.evaluate(() => { const t = window.__operatorPoseTuner, I = window.__island; I.operator.setThirdPerson(true); return { third: I.operator.thirdPerson, cfg: t.worldCfg('axe'), axeKeys: (t.worldAnimList('axe').swing_tool || []).length, bowPart: ((t.worldAnimList('bow').bow_draw || []).find((k) => Math.abs(k.t - 1) < 1e-4) || {}).pose }; });
  check('The normal game page loads the saved world grip and world keyframes, and V third-person preview becomes available',
    normalLoaded.third === true && close(normalLoaded.cfg.off[0], 0.05, 0.001) && normalLoaded.axeKeys === 5 && normalLoaded.bowPart && normalLoaded.bowPart.parts && close(normalLoaded.bowPart.parts['@bow-nock'].p[2], 0.24, 0.004), { cfgOff: normalLoaded.cfg.off, axeKeys: normalLoaded.axeKeys, bowPart: normalLoaded.bowPart && normalLoaded.bowPart.parts });
  await sleep(1200);
  await page.evaluate(() => { window.__operatorPoseTuner.setClip('swing_tool', 0.5); }); await sleep(450);
  const normalWorld = await page.evaluate(() => {
    const w = window, I = w.__island, a = I.operator.avatar, h = a && a._opProps && a._opProps.axe;
    if (!h) return { noHolder: true };
    return { vm: w.eval('vmId'), third: I.operator.thirdPerson, rootVisible: a.root.visible, propVisible: h.visible,
      rel: JSON.parse(w.eval('(()=>{const a=__island.operator.avatar,h=a._opProps.axe;return JSON.stringify({position:h.position.toArray(),rotation:h.rotation.toArray().slice(0,3),scale:h.scale.toArray()})})()')), viewmodelVisible: I.operator.viewmodel.visible };
  });
  check('In the normal game loop the third-person axe holder uses the saved +0.05 m X / +10 deg Y / +0.1 Z-scale Hit offsets while the first-person viewmodel stays hidden',
    !normalWorld.noHolder && normalWorld.third === true && normalWorld.rootVisible === true && normalWorld.propVisible === true && normalWorld.viewmodelVisible === false &&
    close(normalWorld.rel.rotation[1], normalLoaded.cfg.orient[1] + 10 * Math.PI / 180, 0.004) && close(normalWorld.rel.scale[2], 1.1, 0.002), normalWorld);
  const normalPosDelta = await page.evaluate(async () => {
    const T = window.__operatorPoseTuner, I = window.__island, h = I.operator.avatar._opProps.axe, wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const withX = h.position.x;
    T.worldAnimPatchKey('axe', 'swing_tool', 2, { worldOffset: { p: [0, 0, 0] } }); await wait(450);
    const withoutX = h.position.x;
    T.worldAnimPatchKey('axe', 'swing_tool', 2, { worldOffset: { p: [0.05, 0, 0] } }); await wait(300);
    return { withX, withoutX, delta: withX - withoutX, restoredX: h.position.x };
  });
  check('Removing only the world key\'s position X offset in the normal loop moves the third-person axe back ~0.04 m, proving it is applied live',
    normalPosDelta.delta > 0.02 && normalPosDelta.delta < 0.07 && normalPosDelta.restoredX > normalPosDelta.withoutX + 0.02, normalPosDelta);
  await page.evaluate(() => window.__operatorPoseTuner.setClip(null, 0));

  check('no page errors during key deletion, world tuning, persistence or normal-game verification', errors.length === 0, errors.slice(0, 8));
  const failed = checks.filter((c) => !c).length;
  console.log(`RESULT ${checks.length - failed}/${checks.length} passed`);
  fs.writeFileSync(path.join(OUT, 'delete_world_result.json'), JSON.stringify({ checks, errors }, null, 1));
  await browser.close(); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FATAL', e && e.stack || e); process.exit(1); });
