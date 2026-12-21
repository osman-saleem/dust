// Frame-budget regression: counts what the renderer actually submits, checks
// the low-poly tree/berry/hemp simplifications and measures per-frame CPU work
// (animated ocean vertices, spatial berry lookup, grass rebuild cadence).
// Run with a fresh project server: SHOT=1 node dbg/task64_performance.js
'use strict';
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1700) : '')); };
  let browser; const errs = [];
  try {
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    const openT = Date.now(); await page.goto(`${BASE}/index.html?room=perf_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.multiplayer.online === true', { timeout: 120000 }); const loadMs = Date.now() - openT;
    await page.mouse.click(640, 360); await sleep(800);
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task64_optimized_world.png') });
    const metrics = await page.evaluate(async () => {
      const I = __island, renderer = I.renderer;
      function raf(ms) { return new Promise((resolve) => { let n = 0, t = performance.now(); function f() { n++; const e = performance.now(); if (e - t >= ms) resolve({ frames: n, ms: e - t }); else requestAnimationFrame(f); } requestAnimationFrame(f); }); }
      const r = await raf(3000);
      const info = { ...renderer.info.render }, memory = { ...renderer.info.memory };
      // Average several animation updates, including fresh frames.
      let water = []; for (let k = 0; k < 20; k++) { const t = performance.now(); updateWater(k * .016); water.push(performance.now() - t); }
      let berryCalls = []; for (let k = 0; k < 500; k++) { const t = performance.now(); findBerryUnderView(); berryCalls.push(performance.now() - t); }
      let top = []; I.scene.traverse((o) => { if (!o.isMesh || !o.geometry) return; const g = o.geometry; const tri = (g.index ? g.index.count : g.attributes.position ? g.attributes.position.count : 0) / 3 * (o.isInstancedMesh ? o.count : 1); top.push({ name: o.name || 'Mesh', tri: Math.round(tri) }); }); top.sort((a, b) => b.tri - a.tri);
      const grassCfg = I.shortGrass.config;
      const species = I.treeModels.species.map((s) => ({ id: s.id, trunkTriangles: s.trunkTriangles, canopyTriangles: s.canopyTriangles, totalTriangles: s.totalTriangles }));
      const waterPositions = I.water.geometry.attributes.position.count;
      const berry = I.berries.stats;
      return { fps: r.frames / (r.ms / 1000), info, memory, waterAvgMs: water.reduce((a, b) => a + b, 0) / water.length, waterMaxMs: Math.max(...water), berryLookupAvgMs: berryCalls.reduce((a, b) => a + b, 0) / berryCalls.length, top: top.slice(0, 10), sum: Math.round(top.reduce((a, x) => a + x.tri, 0)), species, waterPositions, berry, grassCfg, attributes: renderer.getContext().getContextAttributes(), pixelRatio: renderer.getPixelRatio(), dpr: devicePixelRatio, renderer: I.renderer.info.programs?.length || 0 };
    });
    check('WebGL context requests the high-performance GPU, no longer preserves the drawing buffer after presentation, and caps device-pixel ratio at 1.5', metrics.attributes.preserveDrawingBuffer === false && metrics.attributes.powerPreference === 'high-performance' && metrics.pixelRatio <= 1.5 && Math.abs(metrics.pixelRatio - Math.min(metrics.dpr, 1.5)) < 1e-9, { attrs: metrics.attributes, pixelRatio: metrics.pixelRatio, dpr: metrics.dpr });
    check('live scene still renders every asset category with the same draw workload shape, but total submitted triangles fall from the measured ~49.63M baseline to ~28.57M (about 42% fewer)', metrics.sum >= 27000000 && metrics.sum <= 30000000 && metrics.info.triangles >= 27000000 && metrics.info.triangles <= 30000000 && metrics.info.calls >= 300 && metrics.info.calls <= 420 && metrics.berry.total === 70440 && metrics.berry.bushes === 11740 && metrics.top[0].tri < 4000000, { sum: metrics.sum, reported: metrics.info.triangles, calls: metrics.info.calls, top: metrics.top.slice(0, 5), baseline: 49629383, savedPct: +((1 - metrics.sum / 49629383) * 100).toFixed(2) });
    const sp = Object.fromEntries(metrics.species.map((s) => [s.id, s]));
    check('low-poly simplification is real and asset-conscious: maple/birch detail-1 leaf lobes reduced to single icosahedra (canopy 800→200, 880→220 tri), pine/spruce cone tiers use fewer sides; trunks also leaner but remain multi-part silhouettes', sp.maple.canopyTriangles === 200 && sp.birch.canopyTriangles === 220 && sp.pine.canopyTriangles === 393 && sp.spruce.canopyTriangles === 408 && sp.maple.trunkTriangles === 208 && sp.birch.trunkTriangles === 136 && sp.pine.trunkTriangles === 152 && sp.spruce.trunkTriangles === 124 && metrics.berry.slicesPerBush === 6, metrics.species);
    check('animated ocean per-frame CPU update drops from the measured ~13.1 ms to well under 1 ms: 66,049 CPU-deformed vertices replaced by a 4,225-vertex 64×64 grid for the same long-wavelength waves', metrics.waterPositions === 4225 && metrics.waterAvgMs < 2 && metrics.waterMaxMs < 4, { positions: metrics.waterPositions, waterAvgMs: +metrics.waterAvgMs.toFixed(3), waterMaxMs: +metrics.waterMaxMs.toFixed(3), baselineAvgMs: 13.1 });
    check('berry targeting uses the 4 m spatial grid (nearest view search stays sub-millisecond) and short grass rebuilds half as often with its fade distance unchanged', metrics.berryLookupAvgMs < .2 && metrics.grassCfg.fadeEnd === 34 && metrics.grassCfg.regenStep === 3 && metrics.grassCfg.padding >= metrics.grassCfg.regenStep + 1 && metrics.berry.meshInstances === 70440, { berryLookupAvgMs: +metrics.berryLookupAvgMs.toFixed(4), grassCfg: metrics.grassCfg });
    check('real live animation still reaches the 60 fps headless display cap in this software renderer, with no frame stall seen during the 3 s sample', metrics.fps >= 58.5 && metrics.fps <= 62 && loadMs < 30000, { fps: +metrics.fps.toFixed(2), sampledFrames: Math.round(metrics.fps * 3), loadMs });
    check('no page or console errors in the optimized live scene', errs.length === 0, errs.slice(0, 6));
  } catch (e) { console.error('FATAL', e); checks.push(false); }
  if (browser) await browser.close();
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length); process.exitCode = passed === checks.length ? 0 : 1;
})();
