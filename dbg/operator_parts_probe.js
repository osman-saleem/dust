// Keyframe movable-part probe: bowstring nock pull + rifle magazine transforms
// on the first-person item viewmodel. Movable parts now live inside the
// Keyframe Editor only (per-key `pose.parts`), so there is no static/world part
// editor and no hand target to follow.
const fs = require('fs'); const path = require('path'); const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const OUT = path.join(__dirname, 'operator_pose_tuner_shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const checks = []; const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1400) : '')); };
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 600000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1500, height: 940, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) { errors.push(m.text()); console.log('CONSOLE', m.text()); } });
  async function load() { await page.goto(BASE + '/pose-tuner.html', { waitUntil: 'domcontentloaded', timeout: 180000 }); await page.waitForFunction('window.__poseTunerReady === true', { timeout: 180000 }); await sleep(600); }
  const selectOption = async (id, value) => { await page.evaluate(({ id, value }) => { const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); }, { id, value }); await sleep(650); };
  const setSlider = async (key, axis, value) => { await page.evaluate(({ key, axis, value }) => { const el = document.querySelector(`input[data-vec="${key}"][data-axis="${axis}"]`); if (!el) throw new Error('no slider ' + key + '[' + axis + ']'); el.value = String(value); el.dispatchEvent(new Event('input', { bubbles: true })); }, { key, axis, value }); await sleep(650); };
  const setAnimTime = async (value) => { await page.evaluate((value) => { const el = document.getElementById('anim-time'); el.value = String(value); el.dispatchEvent(new Event('input', { bubbles: true })); }, value); await sleep(600); };
  const addKey = async () => { await page.evaluate(() => document.getElementById('anim-add-key').click()); await sleep(600); };
  const avg = (arr) => arr.reduce((a, v) => [a[0] + v[0], a[1] + v[1], a[2] + v[2]], [0, 0, 0]).map((n) => n / Math.max(1, arr.length));
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  async function localPositions(prefix) {
    return page.evaluate((prefix) => {
      const w = window.poseTuner.win;
      const code = `JSON.stringify((function(prefix){
        const root = vmMesh, T = THREE, out = [];
        root.updateMatrixWorld(true);
        const match = (o) => o && o.name && (o.name.split(':')[0] === prefix || o.name.startsWith(prefix + '_') || o.name.startsWith(prefix + ':'));
        root.traverse((o) => {
          if (o === root || !match(o)) return;
          let p = o.parent, nested = false;
          while (p && p !== root) { if (match(p)) { nested = true; break; } p = p.parent; }
          if (nested) return;
          const v = new T.Vector3().setFromMatrixPosition(o.matrixWorld); root.worldToLocal(v); out.push(v.toArray());
        });
        return out;
      })(${JSON.stringify(prefix)}))`;
      return JSON.parse(w.eval(code));
    }, prefix);
  }

  await load();
  // ---------------------------------------------------------- bow nock keyframe
  await selectOption('item-select', 'bow');
  let preParts = await page.evaluate(() => ({ display: getComputedStyle(document.getElementById('parts-card')).display, select: !!document.getElementById('part-select') }));
  check('movable parts card is hidden outside a selected keyframe (no static part editing UI)', preParts.display === 'none' && !preParts.select, preParts);

  await selectOption('anim-clip-select', 'bow_draw');
  await setAnimTime(0.5);
  await addKey();
  let partsUi = await page.evaluate(() => ({ display: getComputedStyle(document.getElementById('parts-card')).display, opts: [...document.querySelectorAll('#part-select option')].map((o) => o.value), card: document.getElementById('parts-card').innerText.slice(0, 260), hasHandText: /right hand|following.nock|nock tracking/i.test(document.getElementById('parts-card').innerText) }));
  check('Selecting a key makes the Movable Parts card appear with the special bowstring nock and node-prefix parts', partsUi.display !== 'none' && partsUi.opts.includes('@bow-nock') && partsUi.opts.includes('bow-string-upper') && partsUi.opts.length > 3 && !partsUi.hasHandText, { display: partsUi.display, optionCount: partsUi.opts.length });

  await selectOption('part-select', '@bow-nock');
  const nock0 = await page.evaluate(() => {
    const w = window.poseTuner.win;
    const b = JSON.parse(w.eval('JSON.stringify({nock:vmMesh.userData.bow.nockLocal.toArray(),rest:vmMesh.userData.bow.nockRest.toArray(),upper:vmMesh.userData.bow.stringUpper.position.toArray(),upperScale:vmMesh.userData.bow.stringUpper.scale.toArray()})'));
    const t = window.poseTuner.tuner, s = window.poseTuner.state; const key = t.animList('bow').bow_draw[s.keyIndex];
    return { b, keyIndex: s.keyIndex, keyPart: key && key.pose.parts && key.pose.parts['@bow-nock'], stockPart: t.animStockParts('bow', 'bow_draw', 0.5)['@bow-nock'], baseParts: t.state('bow').parts.view, vecKeys: [...new Set([...document.querySelectorAll('input[data-vec]')].map((i) => i.dataset.vec))].sort() };
  });
  check('Selecting Bowstring nock on the built-in Half draw key starts from its existing pull offset (not zero) and adds no static track',
    nock0.keyIndex === 2 && nock0.keyPart && nock0.keyPart.p.length === 3 && Math.abs(nock0.keyPart.p[0] + 0.14) < 0.001 && Math.abs(nock0.keyPart.p[2] - 0.1325) < 0.001 && nock0.keyPart.r.length === 3 &&
    Math.abs(nock0.keyPart.p[2] - nock0.stockPart.p[2]) < 1e-9 && Object.keys(nock0.baseParts).length === 0 &&
    JSON.stringify(nock0.vecKeys) === JSON.stringify(['key-p', 'key-r', 'key-s', 'part-p', 'view-p', 'view-r']), { keyIndex: nock0.keyIndex, keyPart: nock0.keyPart, stockPart: nock0.stockPart, baseParts: nock0.baseParts, vecKeys: nock0.vecKeys });

  const nockBefore = nock0.b.nock, nockRest = nock0.b.rest;
  const targetOffset = Math.round(((nockBefore[2] - nockRest[2]) + 0.06) * 1000) / 1000;
  await setSlider('part-p', 2, targetOffset);
  const nock1 = await page.evaluate(() => {
    const w = window.poseTuner.win;
    const b = JSON.parse(w.eval('JSON.stringify({nock:vmMesh.userData.bow.nockLocal.toArray(),rest:vmMesh.userData.bow.nockRest.toArray(),upper:vmMesh.userData.bow.stringUpper.position.toArray(),upperScale:vmMesh.userData.bow.stringUpper.scale.toArray()})'));
    const t = window.poseTuner.tuner, s = window.poseTuner.state; const key = t.animList('bow').bow_draw[s.keyIndex];
    return { b, keyPart: key.pose.parts['@bow-nock'], stockPart: t.animStockParts('bow', 'bow_draw', 0.5)['@bow-nock'], resolved: t.animResolve('bow', 'bow_draw', 0.5).parts['@bow-nock'], state: window.poseTuner.state, currentParts: window.poseTuner.current.parts };
  });
  const nockMoved = dist(nockBefore, nock1.b.nock);
  check('Animating the bowstring nock reshapes the string and moves it beyond the built-in Half draw pull',
    Math.abs(nock1.keyPart.p[2] - targetOffset) <= 0.003 && Math.abs(nock1.keyPart.p[2] - nock1.stockPart.p[2] - 0.06) <= 0.003 && Math.abs(nock1.b.nock[2] - (nockRest[2] + nock1.keyPart.p[2])) < 0.002 && nockMoved > 0.03 && dist(nock0.b.upper, nock1.b.upper) > 0.005 && Array.isArray(nock1.b.upperScale),
    { before: nockBefore, after: nock1.b.nock, rest: nockRest, targetOffset, keyPart: nock1.keyPart, stockPart: nock1.stockPart, nockMoved });
  check('The keyed nock track resolves from the bow_draw keyframe and shows on the selected built-in Half draw key',
    !!(nock1.resolved && Math.abs(nock1.resolved.p[2] - nock1.keyPart.p[2]) < 0.0012 && nock1.state.clip === 'bow_draw' && nock1.state.keyIndex === 2 && nock1.currentParts['@bow-nock'] && Math.abs(nock1.currentParts['@bow-nock'].p[2] - nock1.keyPart.p[2]) < 1e-6),
    { resolved: nock1.resolved, state: nock1.state });
  await page.screenshot({ path: path.join(OUT, '06_bow_nock_keyframed.png'), type: 'png' });

  // ------------------------------------------- rifle magazine: viewmodel keyframe
  await selectOption('item-select', 'rifle');
  await selectOption('anim-clip-select', 'reload_rifle');
  await setAnimTime(0.5);
  const preRifle = await page.evaluate(() => ({ partsHidden: getComputedStyle(document.getElementById('parts-card')).display === 'none', clip: window.poseTuner.state.clip }));
  await addKey();
  const partsUiRifle = await page.evaluate(() => ({ opts: [...document.querySelectorAll('#part-select option')].map((o) => o.value), key: window.poseTuner.tuner.animList('rifle').reload_rifle[0] }));
  check('Rifle part picker offers the magazine family and individual sub-parts inside a reload keyframe',
    preRifle.partsHidden && preRifle.clip === 'reload_rifle' && partsUiRifle.opts.includes('SR_Mag') && partsUiRifle.opts.includes('SR_Barrel') && partsUiRifle.opts.filter((k) => k.startsWith('SR_Mag_')).length > 2 && JSON.stringify(partsUiRifle.key.pose.parts) === '{}',
    { optionCount: partsUiRifle.opts.length, hasMag: partsUiRifle.opts.includes('SR_Mag'), sample: partsUiRifle.opts.filter((k) => k.startsWith('SR_Mag')).slice(0, 6) });

  await selectOption('part-select', 'SR_Mag');
  const magBefore = await localPositions('SR_Mag');
  check('Selecting SR_Mag adds a movable magazine track at the selected reload keyframe and finds its multi-node assembly', magBefore.length >= 5, { nodeCount: magBefore.length });
  await setSlider('part-p', 2, 0.2);
  const magAfter = await localPositions('SR_Mag');
  const avgB = avg(magBefore), avgA = avg(magAfter);
  let movedCount = 0; for (let i = 0; i < magBefore.length; i++) if (dist(magBefore[i], magAfter[i]) > 0.05) movedCount++;
  const partState = await page.evaluate(() => { const t = window.poseTuner.tuner; const keys = t.animList('rifle').reload_rifle; return { keyPart: keys[0].pose.parts.SR_Mag, current: window.poseTuner.current.parts['SR_Mag'], base: t.state('rifle').parts.view }; });
  check('Magazine position slider moves the whole viewmodel magazine family rigidly by +0.2 on Z in that keyframe',
    movedCount === magBefore.length && Math.abs((avgA[2] - avgB[2]) - 0.2) < 0.01 && Math.abs(avgA[0] - avgB[0]) < 0.005 && Math.abs(partState.keyPart.p[2] - 0.2) < 0.0012 && Object.keys(partState.base).length === 0 && Math.abs(partState.current.p[2] - 0.2) < 0.0012,
    { movedCount, nodes: magBefore.length, avgBefore: avgB, avgAfter: avgA, keyPart: partState.keyPart, base: partState.base });
  await page.screenshot({ path: path.join(OUT, '07_rifle_magazine_keyframed.png'), type: 'png' });
  await setSlider('part-r', 1, 20);
  const magRotated = await localPositions('SR_Mag');
  const d0 = dist(magAfter[0], magAfter[Math.floor(magAfter.length / 2)]), d1 = dist(magRotated[0], magRotated[Math.floor(magRotated.length / 2)]);
  const partState2 = await page.evaluate(() => window.poseTuner.tuner.animList('rifle').reload_rifle[0].pose.parts.SR_Mag);
  check('Magazine rotation slider rotates the assembly around its shared pivot (rigid spacing, changed layout)',
    Math.abs(d0 - d1) < 0.003 && magRotated.some((v, i) => dist(v, magAfter[i]) > 0.01) && Math.abs(partState2.r[1] - 20 * Math.PI / 180) < 0.001,
    { d0, d1, r: partState2.r });

  // ------------------------------------------------- persistence of keyed parts
  await page.evaluate(() => document.getElementById('save-local').click()); await sleep(300);
  await load();
  const saved = await page.evaluate(() => {
    const t = window.poseTuner.tuner;
    const bowKey = (t.animList('bow').bow_draw || []).find((k) => Math.abs(k.t - 0.5) < 1e-4);
    const rifleKey = t.animList('rifle').reload_rifle[0];
    const ex = t.exportConfig();
    return { bowNock: bowKey && bowKey.pose.parts && bowKey.pose.parts['@bow-nock'], rifleMag: rifleKey && rifleKey.pose.parts && rifleKey.pose.parts.SR_Mag, hasLocal: window.poseTuner.current.hasLocal, baseParts: t.state('rifle').parts.view, expAnimKeys: Object.keys(ex.anim.view || {}).sort(), expPartsKeys: Object.keys((ex.parts && ex.parts.view) || {}) };
  });
  check('Keyed bow nock and rifle magazine tracks persist through save + reload as keyframe data (no static part overrides)',
    saved.hasLocal && saved.bowNock && Math.abs(saved.bowNock.p[2] - targetOffset) <= 0.003 && saved.rifleMag && Math.abs(saved.rifleMag.p[2] - 0.2) < 0.0012 && Math.abs(saved.rifleMag.r[1] - 20 * Math.PI / 180) < 0.0005 && Object.keys(saved.baseParts).length === 0 && saved.expAnimKeys.includes('bow') && saved.expAnimKeys.includes('rifle') && saved.expPartsKeys.length === 0,
    { bowNock: saved.bowNock, rifleMag: saved.rifleMag, expAnimKeys: saved.expAnimKeys, expPartsKeys: saved.expPartsKeys, baseParts: saved.baseParts, hasLocal: saved.hasLocal, targetOffset });

  await selectOption('item-select', 'bow');
  await selectOption('anim-clip-select', 'bow_draw');
  await setAnimTime(0.5);
  const replay = await page.evaluate(() => { const w = window.poseTuner.win; const t = window.poseTuner.tuner; const b = JSON.parse(w.eval('JSON.stringify({nock:vmMesh.userData.bow.nockLocal.toArray(),rest:vmMesh.userData.bow.nockRest.toArray()})')); return { b, keyIndex: window.poseTuner.state.keyIndex, resolved: t.animResolve('bow', 'bow_draw', 0.5) }; });
  check('After reload, playing bow_draw without a selected chip still applies the persisted keyed nock transform',
    replay.keyIndex === -1 && Math.abs(replay.b.nock[2] - (replay.b.rest[2] + replay.resolved.parts['@bow-nock'].p[2])) < 0.002, { nock: replay.b.nock, rest: replay.b.rest, resolved: replay.resolved.parts['@bow-nock'] });
  await page.screenshot({ path: path.join(OUT, '08_bow_nock_playing_after_reload.png'), type: 'png' });

  // Reset removes keyed part tracks with the item's keyframes.
  await page.evaluate(() => document.getElementById('reset-item').click()); await sleep(500);
  const reset = await page.evaluate(() => ({ keys: window.poseTuner.tuner.animList('bow'), baseParts: window.poseTuner.tuner.state('bow').parts.view }));
  check('Reset this item clears its keyed part tracks along with its keyframes', Object.keys(reset.keys).length === 0 && Object.keys(reset.baseParts).length === 0, reset);

  check('no page errors during the movable-part keyframe checks', errors.length === 0, errors.slice(0, 6));
  const failed = checks.filter((c) => !c).length;
  console.log(`RESULT ${checks.length - failed}/${checks.length} passed`);
  fs.writeFileSync(path.join(OUT, 'parts_result.json'), JSON.stringify({ checks, errors }, null, 1));
  await browser.close(); process.exit(failed ? 1 : 0);
})();
