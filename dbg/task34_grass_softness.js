// Task 34 regression probe: grass blades are thin, double-sided leaves. Their
// back faces must not be lit with an inverted/downward normal (which made them
// nearly black against the bright ground). Both sides use the same sky-biased
// normal and receive soft fill; verify the compiled materials and real pixels.
// Run: node dbg/task34_grass_softness.js  (expects http://localhost:8021)
// SHOT=1 writes dbg/task34_short_grass.png and dbg/task34_tall_grass.png.
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(`${BASE}/index.html?room=grasssoft_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.shortGrass && window.__island.shortGrass.totalInstances > 0', { timeout: 60000 });
  await sleep(450);
  await page.mouse.click(640, 360);
  await sleep(500);
  const ev = (fn, ...args) => page.evaluate(fn, ...args);
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 2400) : ''));
  };

  // Fixed morning light and a steep downward look: the WebGL frame is almost
  // entirely the short-grass carpet over its own substrate, with no HUD in canvas.
  await ev(() => {
    const isl = window.__island;
    isl.build.exitBuild(); isl.setDayTime(0.33);
    isl.warp(0, 0); isl.setYaw(0); isl.setPitch(-0.72);
  });
  await sleep(900);

  const short = await ev(async () => {
    const isl = window.__island, renderer = isl.renderer, scene = isl.scene, camera = isl.camera;
    const mesh = scene.getObjectByName('short_grass_instances'), mat = mesh.material;
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    const grab = () => { ctx.drawImage(renderer.domElement, 0, 0); return ctx.getImageData(0, 0, w, h).data; };
    // Render the same frozen frame twice (grass hidden, grass visible). The
    // difference isolates blade pixels from the terrain beneath them.
    renderer.render(scene, camera);
    const oldVis = mesh.visible; mesh.visible = false; renderer.render(scene, camera); const ground = grab();
    mesh.visible = true; renderer.render(scene, camera); const grass = grab();
    mesh.visible = oldVis;
    const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    const ratios = [], bladeLums = [], groundLums = [];
    let blades = 0;
    // Middle of the canvas (world floor, no sky): all pixels here are lawn/blades.
    for (let y = 20; y < h - 20; y += 2) {
      for (let x = 20; x < w - 20; x += 2) {
        const i = (y * w + x) * 4;
        const diff = Math.abs(grass[i] - ground[i]) + Math.abs(grass[i + 1] - ground[i + 1]) + Math.abs(grass[i + 2] - ground[i + 2]);
        if (diff < 24) continue;
        const gl2 = lum(grass, i), tl = lum(ground, i);
        if (gl2 < 6) continue; // silhouette transparency / tiny antialias edge
        ratios.push(gl2 / Math.max(1, tl)); bladeLums.push(gl2); groundLums.push(tl); blades++;
      }
    }
    ratios.sort((a, b) => a - b); bladeLums.sort((a, b) => a - b);
    const q = (arr, p) => arr[Math.min(arr.length - 1, Math.floor(arr.length * p))];
    const dark = bladeLums.filter((v) => v < 48).length;
    const soft = ratios.filter((v) => v < 0.42).length;
    return {
      w, h, blades, ratio: { p01: q(ratios, 0.01), p05: q(ratios, 0.05), p10: q(ratios, 0.10), p25: q(ratios, 0.25), p50: q(ratios, 0.50) },
      lum: { p01: q(bladeLums, 0.01), p05: q(bladeLums, 0.05), p10: q(bladeLums, 0.10), p50: q(bladeLums, 0.50) },
      darkFrac: dark / Math.max(1, blades), lowContrastFrac: soft / Math.max(1, blades),
      material: {
        type: mat.type, side: mat.side, doubleSided: mat.side === THREE.DoubleSide, vertexColors: mat.vertexColors,
        transparent: mat.transparent, fog: mat.fog, userData: { ...mat.userData },
      },
      normals: (() => {
        const n = mesh.geometry.attributes.normal, ny = [];
        for (let i = 0; i < n.count; i++) ny.push(n.getY(i));
        return { count: n.count, minY: Math.min(...ny), maxY: Math.max(...ny) };
      })(),
      programs: renderer.info.programs.map((p) => ({ name: p.name, id: p.id, hasMarker: String(gl.getShaderSource(p.fragmentShader) || '').includes('DUST_SOFT_GRASS_NORMALS') })),
    };
  });
  if (process.env.SHOT) await page.screenshot({ path: __dirname + '/task34_short_grass.png' });
  check('short grass remains dense opaque double-sided vertex-coloured Lambert geometry with upward vertex normals',
    short.material.type === 'MeshLambertMaterial' && short.material.doubleSided && short.material.vertexColors && short.material.transparent === false &&
      short.normals.minY > 0.85 && short.blades > 4000,
    short);
  check('short-grass blade back faces are softly lit: dark underside ratio lifted and very dark blade pixels are rare',
    short.ratio.p05 > 0.55 && short.ratio.p10 > 0.62 && short.darkFrac < 0.04 && short.lowContrastFrac < 0.03,
    { blades: short.blades, ratio: short.ratio, lum: short.lum, darkFrac: short.darkFrac, lowContrastFrac: short.lowContrastFrac });
  check('compiled short-grass shader uses the dust soft-normal path (no back-face normal flip)',
    short.material.userData.softGrassNormals === true && short.programs.some((p) => p.hasMarker),
    { material: short.material.userData, matchedPrograms: short.programs.filter((p) => p.hasMarker) });

  // Tall grass near the player: show one real tall-grass variant, compare its
  // rendered pixels with the identical frame with only that detail hidden.
  const near = await ev(async () => {
    const isl = window.__island, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const all = isl.foliage.instances.filter((e) => e.type === 'tall_grass');
    const p0 = isl.player.pos;
    all.sort((a, b) => ((a.x - p0.x) ** 2 + (a.z - p0.z) ** 2) - ((b.x - p0.x) ** 2 + (b.z - p0.z) ** 2));
    const target = all[0];
    // Stand 3.2 m south of it, look up slightly toward its blades.
    isl.warp(target.x, target.z + 3.2); await sleep(220);
    const cam = isl.camera; cam.updateMatrixWorld(true);
    const dx = target.x - cam.position.x, dz = target.z - cam.position.z, dy = (target.y + 0.80) - cam.position.y;
    isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
    return { target: { type: target.type, variant: target.variant, x: target.x, y: target.y, z: target.z, scale: target.scale } };
  });
  await sleep(750);
  const tall = await ev(async () => {
    const isl = window.__island, renderer = isl.renderer, scene = isl.scene, camera = isl.camera;
    const variants = isl.foliage.variants.filter((v) => v.type === 'tall_grass');
    const gl = renderer.getContext(); const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    const grab = () => { ctx.drawImage(renderer.domElement, 0, 0); return ctx.getImageData(0, 0, w, h).data; };
    // Pick the variant whose detail contributes the most visible pixels from
    // this camera (the nearest instance is one of them).
    renderer.render(scene, camera); const base = grab();
    let best = null;
    for (const v of variants) {
      const m = scene.getObjectByName(v.detailName);
      if (!m) continue;
      const old = m.visible; m.visible = false; renderer.render(scene, camera); const hidden = grab(); m.visible = old;
      let count = 0, lumSum = 0;
      for (let i = 0; i < base.length; i += 4) {
        const diff = Math.abs(base[i] - hidden[i]) + Math.abs(base[i + 1] - hidden[i + 1]) + Math.abs(base[i + 2] - hidden[i + 2]);
        if (diff >= 24) { count++; lumSum += 0.2126 * base[i] + 0.7152 * base[i + 1] + 0.0722 * base[i + 2]; }
      }
      if (!best || count > best.count) best = { variant: v, count, lumAvg: lumSum / Math.max(1, count), hidden };
    }
    const v = best.variant, m = scene.getObjectByName(v.detailName);
    // Now measure the actual detail pixels against the same frame hidden.
    const ratios = [], lum = [], under = [];
    for (let i = 0; i < base.length; i += 4) {
      const diff = Math.abs(base[i] - best.hidden[i]) + Math.abs(base[i + 1] - best.hidden[i + 1]) + Math.abs(base[i + 2] - best.hidden[i + 2]);
      if (diff < 24) continue;
      const a = 0.2126 * base[i] + 0.7152 * base[i + 1] + 0.0722 * base[i + 2];
      const b = 0.2126 * best.hidden[i] + 0.7152 * best.hidden[i + 1] + 0.0722 * best.hidden[i + 2];
      if (a < 5) continue;
      lum.push(a); under.push(b); ratios.push(a / Math.max(1, b));
    }
    ratios.sort((a, b) => a - b); lum.sort((a, b) => a - b);
    const q = (arr, p) => arr[Math.min(arr.length - 1, Math.floor(arr.length * p))];
    return {
      chosen: { type: v.type, variant: v.variant, name: v.name, detailName: v.detailName, count: best.count },
      pixels: lum.length, lum: { p05: q(lum, 0.05), p10: q(lum, 0.10), p50: q(lum, 0.50) },
      ratio: { p05: q(ratios, 0.05), p10: q(ratios, 0.10), p25: q(ratios, 0.25), p50: q(ratios, 0.50) },
      darkFrac: lum.filter((x) => x < 42).length / Math.max(1, lum.length),
      variants: variants.map((x) => ({ name: x.name, variant: x.variant, detailName: x.detailName, softNormals: x.materialUserData || null })),
      material: { type: v.materialType || null, side: m.material.side, doubleSided: m.material.side === THREE.DoubleSide, userData: { ...m.material.userData } },
      programs: renderer.info.programs.filter((p) => String(gl.getShaderSource(p.fragmentShader) || '').includes('DUST_SOFT_GRASS_NORMALS')).map((p) => p.id),
    };
  });
  if (process.env.SHOT) await page.screenshot({ path: __dirname + '/task34_tall_grass.png' });
  check('tall grass 3D blades use a real depth-lit material with sky-biased normals on both faces',
    tall.pixels > 150 && tall.chosen.type === 'tall_grass' && tall.material.doubleSided &&
      tall.material.userData.softGrassNormals === true &&
      tall.variants.length === 3 && tall.variants.every((v) => v.softNormals && v.softNormals.softGrassNormals === true) &&
      tall.programs.length >= 2,
    tall);
  check('tall-grass back faces are softly lit instead of near-black against the lawn',
    tall.lum.p05 > 65 && tall.lum.p10 > 72 && tall.ratio.p05 > 0.50 && tall.ratio.p10 > 0.55 && tall.darkFrac < 0.005,
    { chosen: tall.chosen, pixels: tall.pixels, lum: tall.lum, ratio: tall.ratio, darkFrac: tall.darkFrac });
  check('no page errors occurred', errs.length === 0, errs.slice(0, 4));
  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
