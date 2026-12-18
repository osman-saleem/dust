// Task 9 probe: transient short-grass carpet around the player on all green
// ground, with wind sway and a soft distance fade / cutoff. Nothing is saved
// to the map: the instance list is rebuilt from world-space hashes as the
// player moves and old ring cells are simply discarded.
// Run: SHOT=1 node dbg/task9_short_grass.js   (expects http://localhost:8021 serving)
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.shortGrass && window.__island.shortGrass.totalInstances > 0', { timeout: 60000 });
  await page.mouse.click(640, 360); await sleep(450);
  await page.evaluate(() => window.__island.setDayTime(0.33));
  await sleep(650);
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task9_short_grass.png') });

  const inspect = () => page.evaluate(() => {
    const isl = window.__island, G = isl.shortGrass, mesh = isl.scene.getObjectByName('short_grass_instances');
    const cfg = G.config, arr = mesh.instanceMatrix.array, N = mesh.count;
    const center = G.uniforms.center;
    const slopeAt = (x, z) => { const e = 2; return Math.hypot((isl.sampleTerrain(x + e, z) - isl.sampleTerrain(x - e, z)) / (2 * e), (isl.sampleTerrain(x, z + e) - isl.sampleTerrain(x, z - e)) / (2 * e)); };
    let badGreen = 0, badY = 0, tooFar = 0, maxR = 0, minH = Infinity, maxSlope = 0, throughFloor = 0, badScale = 0;
    const keys = new Set(); let unique = 0;
    for (let i = 0; i < N; i++) {
      const x = arr[i * 16 + 12], y = arr[i * 16 + 13], z = arr[i * 16 + 14];
      const dx = x - center[0], dz = z - center[2], r = Math.hypot(dx, dz);
      maxR = Math.max(maxR, r); if (r > cfg.fadeEnd + cfg.padding + 1e-6) tooFar++;
      const h = isl.sampleTerrain(x, z), sl = slopeAt(x, z);
      if (h < 38 || sl > 0.42 + 1e-9) badGreen++;
      if (Math.abs(y - (h - 0.008)) > 1e-5) badY++;
      if (isl.groundAt(x, z) > h + 0.02 + 1e-6) throughFloor++;
      minH = Math.min(minH, h); maxSlope = Math.max(maxSlope, sl);
      const sx = Math.hypot(arr[i * 16], arr[i * 16 + 1], arr[i * 16 + 2]);
      if (!(sx > 0.5 && sx < 1.5)) badScale++;
      const k = x.toFixed(4) + ',' + z.toFixed(4) + ',' + arr[i * 16].toFixed(5) + ',' + y.toFixed(4);
      if (!keys.has(k)) { keys.add(k); unique++; }
    }
    const mat = mesh.material;
    return {
      cfg, uniforms: G.uniforms, total: N, capacity: G.maxInstances, visible: G.visibleInstances, regen: G.regenCount, regenMs: +G.lastRebuildMs.toFixed(2), regenCenter: G.regenCenter, candidates: G.lastCandidateCount,
      persisted: G.persistedOnMap, meshName: G.meshName, meshInScene: G.meshInScene, meshIsInstanced: !!mesh.isInstancedMesh, meshUserData: !!mesh.userData.shortGrass,
      maxR: +maxR.toFixed(3), tooFar, badGreen, badY, throughFloor, minH: +minH.toFixed(2), maxSlope: +maxSlope.toFixed(3), unique, badScale,
      geometry: { vertices: mesh.geometry.attributes.position.count, triangles: mesh.geometry.attributes.position.count / 3, hasColorAttr: !!mesh.geometry.attributes.color, hasNormal: !!mesh.geometry.attributes.normal },
      material: { type: mat.type, vertexColors: mat.vertexColors, doubleSided: mat.side === 2, transparent: mat.transparent, fog: mat.fog, patched: G.shaderPatched, hasInstanceColor: !!mesh.instanceColor, instanceColorLen: mesh.instanceColor ? mesh.instanceColor.array.length : 0 },
      sway: G.sway, fade: G.fade, fadeCurve: [0, 10, 23, 24, 25, 26, 28, 30, 32, 33, 34, 40].map((d) => [d, +G.fadeAt(d).toFixed(5)]),
      fps: null,
      counts: { foliage: isl.foliage.total, trees: isl.treeCount, resourceNodes: isl.resourceNodes.length, dropped: isl.inventory.dropped.length },
      render: { ...isl.renderer.info.render },
      hashKeys: [...keys],
    };
  });

  const r = {};
  r.initial = await inspect();
  const H0 = r.initial.hashKeys; delete r.initial.hashKeys;
  const beforeSet = new Set(H0);
  const beforePosSet = new Set(H0.map((k) => k.split(',').slice(0, 2).join(',')));
  // Sway time advances and FPS stays healthy.
  const t1 = r.initial.uniforms.time;
  r.fps = await page.evaluate(async () => {
    let n = 0; const t0 = performance.now();
    await new Promise((resolve) => { const f = () => { n++; if (performance.now() - t0 < 1200) requestAnimationFrame(f); else resolve(); }; requestAnimationFrame(f); });
    return +(n / ((performance.now() - t0) / 1000)).toFixed(1);
  });
  r.afterSway = await page.evaluate(() => window.__island.shortGrass.uniforms);
  // Small move (< regenStep): uniform tracks player, instances stay identical.
  await page.evaluate(() => { const isl = window.__island, p = isl.player.pos; isl.warp(p.x + 0.4, p.z); });
  await sleep(260);
  r.smallMove = await page.evaluate(() => { const isl = window.__island, G = isl.shortGrass; return { p: isl.player.pos.toArray(), center: G.uniforms.center, regen: G.regenCount, total: G.totalInstances, visible: G.visibleInstances }; });
  r.smallMoveSample = await page.evaluate(() => { const G = window.__island.shortGrass, m = window.__island.scene.getObjectByName('short_grass_instances'), a = m.instanceMatrix.array; const out = []; for (let i = 0; i < m.count; i += 97) out.push(a[i * 16 + 12].toFixed(4) + ',' + a[i * 16 + 14].toFixed(4)); return out; });
  // Larger move (> regenStep): local list rebuilt, deterministic overlapping world cells survive unchanged.
  await page.evaluate(() => { const isl = window.__island, p = isl.player.pos; isl.warp(p.x + 4.0, p.z); });
  await sleep(320);
  const r2 = await inspect();
  const H1 = r2.hashKeys; delete r2.hashKeys;
  const afterSet = new Set(H1); let overlap = 0; for (const k of H0) if (afterSet.has(k)) overlap++;
  r.largeMove = { ...r2, overlapKeys: overlap, beforeN: H0.length, afterN: H1.length };

  let fails = 0;
  const check = (name, ok) => { if (!ok) fails++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name); };
  const I = r.initial, C = I.cfg, SM = r.smallMove, LM = r.largeMove;
  console.log('config=' + JSON.stringify(C));
  console.log('initial: total=' + I.total + ' visible(<fadeEnd)=' + I.visible + ' capacity=' + I.capacity + ' rebuildMs=' + I.regenMs + ' maxR=' + I.maxR + ' minHeight=' + I.minH + ' maxSlope=' + I.maxSlope);
  console.log('fade curve: ' + I.fadeCurve.map(([d, v]) => d + 'm:' + v).join(' ') + ' | fps=' + r.fps + ' triangles=' + I.render.triangles);
  console.log('large move: before=' + r.largeMove.beforeN + ' after=' + r.largeMove.afterN + ' identicalKeysSurvived=' + r.largeMove.overlapKeys + ' regen=' + I.regen + '→' + LM.regen + ' rebuildMs=' + LM.regenMs + ' maxR=' + LM.maxR);
  check('transient single InstancedMesh exists in scene (name short_grass_instances, userData flag) and is NOT saved to the map: foliage/tree/resource/dropped counts unchanged, persistedOnMap=false', I.meshInScene && I.meshName === 'short_grass_instances' && I.meshIsInstanced && I.meshUserData && I.persisted === false && JSON.stringify(I.counts) === JSON.stringify({ foliage: 35152, trees: 26683, resourceNodes: 60, dropped: 0 }) && JSON.stringify(LM.counts) === JSON.stringify(I.counts));
  check('dense living carpet around player initially: ' + I.total + ' tufts allocated, ' + I.visible + ' within the fade cutoff, unique positions, none over capacity, single added draw call', I.total > 20000 && I.total <= I.capacity && I.visible > 15000 && I.unique === I.total && I.badScale === 0 && I.render.calls === 140);
  check('each tuft is real multi-blade geometry with vertex colours/normals and an opaque double-sided Lambert material (8 blades ×3 segments = 48 triangles/tuft)', I.geometry.triangles === 48 && I.geometry.hasColorAttr && I.geometry.hasNormal && I.material.type === 'MeshLambertMaterial' && I.material.vertexColors && I.material.doubleSided && I.material.transparent === false && I.material.fog && I.material.hasInstanceColor && I.material.instanceColorLen >= I.total * 3);
  check('every tuft is on green ground only: height ≥38 m, terrain slope ≤0.42, root y = terrain−8 mm; none poke through cabin/foundation/floor surfaces', I.badGreen === 0 && I.badY === 0 && I.throughFloor === 0 && I.minH >= 38 && I.maxSlope <= 0.42 + 1e-9 && LM.badGreen === 0 && LM.badY === 0 && LM.throughFloor === 0);
  check('all allocated tufts stay inside the local ring (max radius ' + I.maxR + ' m ≤ fadeEnd+padding ' + (C.fadeEnd + C.padding) + ' m), so it only renders nearby the player and covers the full visible radius between rebuilds', I.tooFar === 0 && I.maxR <= C.fadeEnd + C.padding + 1e-6 && I.maxR >= C.fadeEnd && LM.tooFar === 0 && LM.maxR <= C.fadeEnd + C.padding + 1e-6);
  check('wind sway is live in the vertex shader: positive wind amplitude, uniform clock advances between frames', I.material.patched && I.sway.vertexShader && C.windAmp > 0 && I.uniforms.wind === C.windAmp && I.uniforms.time > 0 && r.afterSway.time > t1 + 0.2 && r.afterSway.wind === C.windAmp);
  check('distance fade is smooth with a real cutoff: fade=1 until ' + C.fadeStart + ' m, monotonically falls through intermediate values, reaches 0 at ' + C.fadeEnd + ' m and stays 0 beyond (smoothstep + ordered dither dissolve in shader)', I.fadeCurve[0][1] === 1 && I.fadeCurve[1][1] === 1 && I.fadeCurve[2][1] === 1 && [24, 25, 26, 28, 30, 32, 33].every((d, i, arr) => { const v = I.fadeCurve.find((x) => x[0] === d)[1]; return v > 0 && v < 1; }) && I.fadeCurve.every((x, i, arr) => i === 0 || x[1] <= arr[i - 1][1]) && I.fadeCurve.find((x) => x[0] === 34)[1] === 0 && I.fadeCurve.find((x) => x[0] === 40)[1] === 0 && I.uniforms.fadeStart === C.fadeStart && I.uniforms.fadeEnd === C.fadeEnd && I.fade.mode.includes('ordered dither') && I.fade.hardCutoffAtOrBeyond === 'fadeEnd');
  check('moving a little (< regenStep) just slides the distance-fade centre with the player; instance data stays put', SM.regen === I.regen && SM.total === I.total && Math.abs(SM.center[0] - SM.p[0]) < 1e-6 && Math.abs(SM.center[2] - SM.p[2]) < 1e-6 && r.smallMoveSample.length > 50 && r.smallMoveSample.every((s) => beforePosSet.has(s)));
  check('walking further rebuilds the local list transiently: regen counter increments, centre follows player, old far cells are dropped and world-stable cells survive identically (' + r.largeMove.overlapKeys + '/' + Math.min(r.largeMove.beforeN, r.largeMove.afterN) + ' keys identical)', LM.regen === I.regen + 1 && LM.total > 20000 && Math.abs(LM.uniforms.center[0] - SM.p[0] - 4.0) < 1e-4 && LM.regenMs < 100 && r.largeMove.overlapKeys > Math.min(r.largeMove.beforeN, r.largeMove.afterN) * 0.80 && LM.tooFar === 0);
  check('performance healthy: ' + r.fps + ' fps headless with the full 3D forest, building-ready game and carpet active (>=30)', r.fps >= 30);
  check('no page errors', errs.length === 0);
  if (errs.length) console.log(errs.slice(0, 5));
  console.log(fails === 0 ? 'ALL PASS' : 'FAILED ' + fails);
  process.exitCode = fails ? 1 : 0;
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
