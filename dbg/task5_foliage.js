// Task 5 probe: bush, fern and tall grass ground foliage, 3 shape/size variants
// each, instanced 3D + billboard LOD at the tree distance, scattered over all
// green ground. Run: node dbg/task5_foliage.js   (expects http://localhost:8021 serving)
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = (process.env.BASE_URL || 'http://localhost:8021') + '/index.html';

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
  await page.waitForFunction('window.__island && window.__island.foliage', { timeout: 60000 });
  await new Promise((r) => setTimeout(r, 400));

  const d = await page.evaluate(() => {
    const isl = window.__island, F = isl.foliage, E = F.instances, V = F.variants;
    const slopeAt = (x, z) => { const e = 2; return Math.hypot((isl.sampleTerrain(x + e, z) - isl.sampleTerrain(x - e, z)) / (2 * e), (isl.sampleTerrain(x, z + e) - isl.sampleTerrain(x, z - e)) / (2 * e)); };
    let hMin = Infinity, hMax = -Infinity, slopeMax = 0, offGreen = 0, inClearing = 0, yMismatch = 0, badVariant = 0;
    const quad = {}, bands = {}, stats = {};
    for (const t of F.types) { quad[t] = { '++': 0, '-+': 0, '--': 0, '+-': 0 }; bands[t] = {}; stats[t] = { rMin: Infinity, rMax: 0, rSum: 0, n: 0 }; }
    for (const e of E) {
      const h = isl.sampleTerrain(e.x, e.z), s = slopeAt(e.x, e.z);
      if (h < 38 || h > 900 || s > 0.42 + 1e-9) offGreen++;
      if (Math.hypot(e.x - isl.cabin.x, e.z - isl.cabin.z) < 29.999) inClearing++;
      if (Math.abs(e.y - (h - 0.015)) > 1e-6) yMismatch++;
      if (!(e.variant >= 0 && e.variant < 3) || !stats[e.type]) badVariant++;
      hMin = Math.min(hMin, h); hMax = Math.max(hMax, h); slopeMax = Math.max(slopeMax, s);
      if (stats[e.type]) {
        const r = Math.hypot(e.x, e.z), b = Math.floor(r / 500) * 500;
        quad[e.type][(e.x >= 0 ? '+' : '-') + (e.z >= 0 ? '+' : '-')]++;
        bands[e.type][b] = (bands[e.type][b] || 0) + 1;
        const st = stats[e.type]; st.n++; st.rMin = Math.min(st.rMin, r); st.rMax = Math.max(st.rMax, r); st.rSum += r;
      }
    }
    const byTypeVariant = {};
    for (const v of V) { (byTypeVariant[v.type] = byTypeVariant[v.type] || []).push({ variant: v.variant, name: v.name, count: v.count, triangles: v.triangles, frameW: v.frameW, frameH: v.frameH, vertices: v.vertexCount, detailName: v.detailName, billboardName: v.billboardName, detailIsInstanced: v.detailIsInstanced, billboardIsInstanced: v.billboardIsInstanced, detailInScene: v.detailInScene, billboardInScene: v.billboardInScene, detailInstances: v.detailInstances, billboardInstances: v.billboardInstances, billboardHasTexture: v.billboardHasTexture, doubleSided: v.doubleSided, shaderPatched: v.shaderPatched }); }
    // actual scene listing and material/instance checks
    const sceneInfo = { foliage3D: [], foliageBB: [] };
    for (const o of isl.scene.children) {
      if (o.isInstancedMesh && /^foliage_/.test(o.name)) {
        if (/_3d$/.test(o.name)) sceneInfo.foliage3D.push({ name: o.name, count: o.count, color: '#' + o.material.color.getHexString(), transparent: o.material.transparent, vertexColors: o.material.vertexColors, roughness: o.material.roughness, side: o.material.side });
        if (/_billboard$/.test(o.name)) sceneInfo.foliageBB.push({ name: o.name, count: o.count, hasMap: !!(o.material.map && o.material.map.isTexture), mapW: o.material.map && o.material.map.image ? o.material.map.image.width : 0, mapH: o.material.map && o.material.map.image ? o.material.map.image.height : 0, blending: o.material.blending, hasTint: !!o.material.color, depthWrite: o.material.depthWrite });
      }
    }
    const treeBB = isl.treeBillboards.map((m) => ({ name: m.name, count: m.count, hasMap: !!(m.material && m.material.map) }));
    return {
      types: F.types, lodDistance: F.lodDistance, treeLodDistance: F.treeLodDistance, billboardDist: isl.billboardDist, treeBillboardsCount: isl.treeBillboards.length, treeBB,
      total: F.total, entries: E.length, countsByType: F.countsByType, variants: V, byTypeVariant, sceneInfo,
      placement: { hMin, hMax, slopeMax, offGreen, inClearing, yMismatch, badVariant, quadrants: quad, bands, stats },
      render: { calls: isl.renderer.info.render.calls, triangles: isl.renderer.info.render.triangles },
    };
  });

  let fails = 0;
  const check = (name, ok) => { if (!ok) fails++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name); };
  const V = d.variants, VT = d.byTypeVariant, P = d.placement;
  console.log('types=' + d.types.join(',') + ' total=' + d.total + ' counts=' + JSON.stringify(d.countsByType));
  console.log('variants: ' + V.map((v) => v.type + '#' + v.variant + '[' + v.name + ' n=' + v.count + ' tris=' + v.triangles + ' verts=' + v.vertexCount + ' size=' + v.frameW.toFixed(2) + 'x' + v.frameH.toFixed(2) + ']').join(' | '));
  console.log('quadrants=' + JSON.stringify(P.quadrants));
  console.log('bands=' + JSON.stringify(P.bands));
  console.log('ground: h=' + P.hMin.toFixed(2) + '..' + P.hMax.toFixed(2) + ' maxSlope=' + P.slopeMax.toFixed(3) + ' offGreen=' + P.offGreen + ' clearing=' + P.inClearing + ' yMismatch=' + P.yMismatch);
  console.log('scene: 3D=' + d.sceneInfo.foliage3D.length + ' billboards=' + d.sceneInfo.foliageBB.length + ' renderCalls=' + d.render.calls + ' triangles=' + d.render.triangles);

  check('three ground foliage types exist: bush, fern, tall_grass', JSON.stringify(d.types) === JSON.stringify(['bush', 'fern', 'tall_grass']));
  check('exactly nine variants: three per type, all present and well populated (>3000 instances each), total >30000', V.length === 9 && ['bush', 'fern', 'tall_grass'].every((t) => VT[t] && VT[t].length === 3 && VT[t].every((v) => v.count > 3000) && VT[t].map((v) => v.variant).join(',') === '0,1,2') && d.total > 30000 && d.entries === d.total && d.total === V.reduce((a, v) => a + v.count, 0));
  check('types are evenly represented all over (each >10000) and each variant has its own distinct mesh geometry', ['bush', 'fern', 'tall_grass'].every((t) => d.countsByType[t] > 10000) && ['bush', 'fern', 'tall_grass'].every((t) => new Set(VT[t].map((v) => v.triangles)).size === 3 && new Set(VT[t].map((v) => v.vertices)).size === 3));
  check('within each type the three variants differ in shape/complexity and size (distinct triangle counts and bounding dimensions)', ['bush', 'fern', 'tall_grass'].every((t) => new Set(VT[t].map((v) => v.triangles)).size === 3 && new Set(VT[t].map((v) => v.frameW.toFixed(2) + 'x' + v.frameH.toFixed(2))).size === 3));
  check('every variant is a real instanced 3D mesh plus an instanced billboard mesh with baked texture, in the scene with matching instances', V.every((v) => v.detailIsInstanced && v.billboardIsInstanced && v.detailInScene && v.billboardInScene && v.detailInstances === v.count && v.billboardInstances === v.count && v.billboardHasTexture && v.detailName.endsWith('_3d') && v.billboardName.endsWith('_billboard')) && d.sceneInfo.foliage3D.length === 9 && d.sceneInfo.foliageBB.length === 9 && d.sceneInfo.foliageBB.every((b) => b.hasMap && b.mapW > 0 && b.mapH > 0));
  check('all foliage uses distance-LOD shaders at the same 300 m distance as trees (BILLBOARD_DIST shared by both)', d.lodDistance === 300 && d.treeLodDistance === d.lodDistance && d.billboardDist === d.lodDistance && V.every((v) => v.shaderPatched) && d.treeBillboardsCount === 4);
  check('3D foliage meshes are lit textured-color instanced geometry; double-sided ribbon materials used for fern and grass blades', d.sceneInfo.foliage3D.every((m) => !m.transparent && m.roughness === 1) && V.filter((v) => v.type !== 'bush').every((v) => v.doubleSided) && V.filter((v) => v.type === 'bush').every((v) => !v.doubleSided));
  check('all ' + d.total + ' foliage instances are on green ground only: height >=38 m, slope <=0.42, none in cabin clearing', P.offGreen === 0 && P.inClearing === 0 && P.badVariant === 0 && P.hMin >= 38 && P.slopeMax <= 0.42 + 1e-9 && P.hMax < 900);
  check('every instance sits on the terrain surface at its x/z (root y = terrain − 1.5 cm)', P.yMismatch === 0);
  check('each type spawns all over the map: present in every quadrant (>=100 each), every 500 m band 0–2.5 km, farthest >2 km', d.types.every((t) => Object.values(P.quadrants[t]).every((c) => c >= 100) && [0, 500, 1000, 1500, 2000, 2500].every((b) => P.bands[t][b] > 0) && P.stats[t].rMax > 2000));
  check('no page errors', errs.length === 0);
  if (errs.length) console.log(errs.slice(0, 5));
  console.log(fails === 0 ? 'ALL PASS' : 'FAILED ' + fails);
  process.exitCode = fails ? 1 : 0;
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
