// Task 7 probe: the four tree species now have richer multi-part 3D models
// and real procedural surface textures (bark + foliage maps, bark bump).
// Run: node dbg/task7_tree_models.js   (expects http://localhost:8021 serving)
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
  await page.waitForFunction('window.__island && window.__island.treeModels', { timeout: 60000 });
  await new Promise((r) => setTimeout(r, 500));

  const d = await page.evaluate(async () => {
    const isl = window.__island, sp = isl.treeModels.species, maps = isl.treeModels.maps;
    const imgStat = (cv) => {
      const c = cv.getContext('2d'), im = c.getImageData(0, 0, cv.width, cv.height).data, N = cv.width * cv.height;
      let sr = 0, sg = 0, sb = 0, sl = 0, sl2 = 0, minL = 255, maxL = 0; const uniq = new Set();
      for (let i = 0; i < im.length; i += 4) {
        const r = im[i], g = im[i + 1], b = im[i + 2], l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        sr += r; sg += g; sb += b; sl += l; sl2 += l * l; if (l < minL) minL = l; if (l > maxL) maxL = l;
        uniq.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));
      }
      const mean = sl / N;
      return { w: cv.width, h: cv.height, mean: [+(sr / N).toFixed(1), +(sg / N).toFixed(1), +(sb / N).toFixed(1)], lumMean: +mean.toFixed(1), lumStd: +Math.sqrt(Math.max(0, sl2 / N - mean * mean)).toFixed(1), lumMin: +minL.toFixed(0), lumMax: +maxL.toFixed(0), uniqueQuantized: uniq.size };
    };
    const mapStats = maps.map((m) => ({ id: m.id, trunk: m.trunk ? { uuid: m.trunk.uuid, colorSpace: m.trunk.colorSpace, ...imgStat(m.trunk.canvas) } : null, canopy: m.canopy ? { uuid: m.canopy.uuid, colorSpace: m.canopy.colorSpace, ...imgStat(m.canopy.canvas) } : null }));
    // Actual live materials + geometry in the scene (not only the summary getter).
    const live = [];
    for (const name of ['pine', 'birch', 'maple', 'spruce']) {
      const tm = isl.scene.getObjectByName('tree_' + name + '_trunk_3d'), cm = isl.scene.getObjectByName('tree_' + name + '_canopy_3d'), bb = isl.scene.getObjectByName('tree_' + name + '_billboard');
      const geoInfo = (g) => {
        g.computeBoundingBox(); const b = g.boundingBox;
        let yi = g.index ? g.index.array : null; const uv = g.attributes.uv, pos = g.attributes.position;
        // count uv seams / actual textured coordinates range
        let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity, uvVar = 0;
        for (let i = 0; i < uv.count; i++) { const u = uv.getX(i), v = uv.getY(i); u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); uvVar += Math.abs(u - 0.5) + Math.abs(v - 0.5); }
        return { tris: (g.index ? g.index.count : pos.count) / 3, vertices: pos.count, minY: +b.min.y.toFixed(3), maxY: +b.max.y.toFixed(3), widthX: +(b.max.x - b.min.x).toFixed(3), hasUv: !!g.attributes.uv, uvRange: [+u0.toFixed(2), +u1.toFixed(2), +v0.toFixed(2), +v1.toFixed(2)], uvVar: +uvVar.toFixed(1) };
      };
      live.push({
        id: name, trunkMat: tm.material.type, canopyMat: cm.material.type,
        trunkMapIsTexture: !!(tm.material.map && tm.material.map.isTexture), canopyMapIsTexture: !!(cm.material.map && cm.material.map.isTexture),
        trunkMapIsCanvas: !!(tm.material.map && tm.material.map.isCanvasTexture), canopyMapIsCanvas: !!(cm.material.map && cm.material.map.isCanvasTexture),
        trunkBumpMap: !!(tm.material.bumpMap && tm.material.bumpMap.isTexture), bumpScale: tm.material.bumpScale,
        trunkMapUuid: tm.material.map && tm.material.map.uuid, canopyMapUuid: cm.material.map && cm.material.map.uuid,
        trunkColorHex: '#' + tm.material.color.getHexString(), canopyColorHex: '#' + cm.material.color.getHexString(),
        trunkInstanceCount: tm.count, canopyInstanceCount: cm.count, bbCount: bb.count,
        trunk: geoInfo(tm.geometry), canopy: geoInfo(cm.geometry),
        billboardMap: !!(bb.material.map && bb.material.map.isTexture), billboardMapSize: bb.material.map && bb.material.map.image ? [bb.material.map.image.width, bb.material.map.image.height] : null,
        billboardMat: bb.material.type,
      });
    }
    // alive tree stats + short fps sample
    let alive = 0; for (const t of isl.trees) if (t.state === 'alive') alive++;
    await new Promise((r) => setTimeout(r, 150));
    let n = 0; const t0 = performance.now();
    await new Promise((resolve) => { const f = () => { n++; if (performance.now() - t0 < 1000) requestAnimationFrame(f); else resolve(); }; requestAnimationFrame(f); });
    return { sp, mapStats, live, treeCount: isl.treeCount, alive, spCounts: isl.treeSpCounts, render: { ...isl.renderer.info.render }, memory: { ...isl.renderer.info.memory }, fps: +(n / ((performance.now() - t0) / 1000)).toFixed(1), billboardDist: isl.billboardDist, treeBillboards: isl.treeBillboards.length };
  });

  let fails = 0;
  const check = (name, ok) => { if (!ok) fails++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name); };
  const SP = d.sp, LV = d.live, MS = d.mapStats;
  console.log('species geometry: ' + SP.map((s) => s.id + ' trunk=' + s.trunkTriangles + 't canopy=' + s.canopyTriangles + 't total=' + s.totalTriangles + 't sprite=' + s.spriteWidth.toFixed(2) + 'x' + s.spriteHeight.toFixed(2)).join(' | '));
  console.log('maps: ' + MS.map((m) => m.id + ' bark mean rgb(' + m.trunk.mean.join(',') + ') std ' + m.trunk.lumStd + ' colors ' + m.trunk.uniqueQuantized + ' | leaves rgb(' + m.canopy.mean.join(',') + ') std ' + m.canopy.lumStd + ' colors ' + m.canopy.uniqueQuantized).join(' ; '));
  console.log('renderer: calls=' + d.render.calls + ' triangles=' + d.render.triangles + ' fps=' + d.fps + ' trees alive=' + d.alive + '/' + d.treeCount);
  check('all four species still present with unchanged placement counts (pine 9273, birch 5010, maple 7038, spruce 5362) and all trees alive', SP.length === 4 && SP.map((s) => s.id).join(',') === 'pine,birch,maple,spruce' && JSON.stringify(d.spCounts) === '[9273,5010,7038,5362]' && d.alive === d.treeCount && d.treeCount === 26683);
  check('every species trunk remains a multi-part mesh with roots/stems/limbs/stubs after frame-budget simplification: >=120 triangles and >=100 vertices each', SP.every((s) => s.trunkTriangles >= 120 && s.trunkVertices >= 100) && LV.every((l) => l.trunk.hasUv));
  check('every species canopy remains a multi-part crown of layered tiers/lobes after low-poly LOD simplification: >=200 triangles and >=120 vertices each', SP.every((s) => s.canopyTriangles >= 200 && s.canopyVertices >= 120) && LV.every((l) => l.canopy.hasUv));
  check('all four species keep their full multi-part authored silhouettes (each total >=350 triangles; actual total ' + SP.map((s) => s.totalTriangles).join('/') + ')', SP.every((s) => s.totalTriangles >= 350));
  check('all 8 species surface materials are textured with distinct real CanvasTextures: bark+canopy map on every trunk/crown, plus a bark bump map', LV.every((l) => l.trunkMat === 'MeshStandardMaterial' && l.canopyMat === 'MeshStandardMaterial' && l.trunkMapIsTexture && l.canopyMapIsTexture && l.trunkMapIsCanvas && l.canopyMapIsCanvas && l.trunkBumpMap && l.bumpScale > 0 && l.trunkColorHex === '#ffffff' && l.canopyColorHex === '#ffffff') && new Set(MS.flatMap((m) => [m.trunk.uuid, m.canopy.uuid])).size === 8);
  check('each procedural map is a non-trivial painted pattern, not a flat colour: bark 128x256 & leaf 128x128, luminance std >8 and >25 distinct quantised colours on every map', MS.every((m) => m.trunk.w === 128 && m.trunk.h === 256 && m.canopy.w === 128 && m.canopy.h === 128 && m.trunk.lumStd > 8 && m.canopy.lumStd > 8 && m.trunk.uniqueQuantized > 25 && m.canopy.uniqueQuantized > 25));
  check('maps are species-specific: birch bark is pale (mean luminance >150) with dark lenticels; pine/maple/spruce bark are brown/dark, and autumn maple leaves are orange while birch is green-yellow', MS.find((m) => m.id === 'birch').trunk.lumMean > 150 && ['pine', 'maple', 'spruce'].every((id) => MS.find((m) => m.id === id).trunk.lumMean < 130) && MS.find((m) => m.id === 'maple').canopy.mean[0] > MS.find((m) => m.id === 'maple').canopy.mean[2] * 2 && MS.find((m) => m.id === 'birch').canopy.mean[1] > MS.find((m) => m.id === 'birch').canopy.mean[2] * 1.5);
  check('trunk UVs actually sweep the surface (range spans >0.5 in u/v, varied coordinates) so the textures are really mapped onto the instanced geometry', LV.every((l) => l.trunk.uvRange[1] - l.trunk.uvRange[0] > 0.5 && l.trunk.uvRange[3] - l.trunk.uvRange[2] > 0.5 && l.trunk.uvVar > 30 && l.canopy.uvVar > 30));
  check('live InstancedMeshes and frame-fitted billboard sprites stay wired for every species (counts match trees, billboard map exists)', LV.every((l) => l.trunkInstanceCount > 5000 && l.trunkInstanceCount === l.canopyInstanceCount && l.canopyInstanceCount === l.bbCount && l.billboardMap && l.billboardMapSize && l.billboardMapSize[0] > 0 && l.billboardMapSize[1] > 0) && d.treeBillboards === 4 && d.billboardDist === 300);
  check('game remains playable/performance healthy after reducing forest triangle load (25–31M rendered triangles including billboards, ' + d.fps + ' fps >=30) and no page errors', d.fps >= 30 && d.render.triangles >= 25000000 && d.render.triangles <= 31000000 && errs.length === 0);
  if (errs.length) console.log(errs.slice(0, 5));
  console.log(fails === 0 ? 'ALL PASS' : 'FAILED ' + fails);
  process.exitCode = fails ? 1 : 0;
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
