'use strict';
// Task 75 — low-end / integrated-GPU rendering profile and gameplay smoke.
//
// Loads a full-detail (quality=high) reference room, then the low-end profile
// (!quality=low) on the same server/hardware and verifies:
//   - the low-end profile is actually active (no MSAA, reduced internal render
//     scale, Lambert world materials, small fixed light pool);
//   - submitted triangles / draw calls / scene lights drop dramatically while
//     the deterministic world (trees, foliage, berries, resources, ordering)
//     stays identical so multiplayer IDs and authoritative state still agree;
//   - camera-distance compaction really shrinks drawn instance counts;
//   - real gameplay through the compacted meshes still works: axe chop + decal
//     + felling lifecycle, culled ore-node harvest, berry pick, hemp pick;
//   - capped rAF fps reaches the owner's >45 fps target in low-end mode.
//
// Run against a fresh isolated Dust server:
//   BASE_URL=http://localhost:8140 node dbg/task75_low_end_performance.js
// Optional screenshot evidence: SHOT=1 (writes dbg/task75_low_end_world.png).
// On the owner's Intel laptop the default auto-detection already selects low;
// the explicit `quality=low` here makes this probe deterministic on any GPU.
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push(!!ok);
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1700) : ''));
  };
  let browser;
  const errs = [];
  try {
    browser = await puppeteer.launch({
      executablePath: EDGE, headless: 'shell', protocolTimeout: 300000,
      args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
    });
    const roomBase = 'lowend_' + Date.now();
    async function openProfile(quality) {
      const page = await browser.newPage();
      await page.setViewport({ width: 1280, height: 720 });
      page.on('pageerror', (e) => errs.push(quality + ' PAGEERROR ' + e.message));
      page.on('console', (m) => { if (m.type() === 'error') errs.push(quality + ' ' + m.text()); });
      await page.goto(`${BASE}/index.html?room=${roomBase}_${quality}&quality=${quality}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
      await page.waitForFunction('window.__island && window.__island.multiplayer && window.__island.multiplayer.online === true', { timeout: 120000 });
      await sleep(1000);
      return page;
    }
    const worldSignature = async (page) => page.evaluate(() => {
      const I = window.__island;
      return {
        treeCount: I.treeCount, treeSpCounts: I.treeSpCounts.slice(), treePositions: I.treePositions.map((p) => [p.x, p.y, p.z]),
        foliageTotal: I.foliage.total,
        foliageSample: I.foliage.instances.slice(0, 4).map((e) => [e.type, e.variant, e.x, e.y, e.z]),
        berryTotal: I.berries.stats.total,
        resourceCount: I.resourceNodes.length,
      };
    });

    // ---------- Full-detail reference ----------
    const high = await openProfile('high');
    const highState = await high.evaluate(() => {
      const I = window.__island, s = I.scene; const r = I.renderer; const gl = r.getContext();
      let standard = 0, lambert = 0, basic = 0, pointLights = 0, dirLights = 0, totalLights = 0, instanced = 0, instancedTri = 0;
      s.traverse((o) => {
        if (o.isLight) { totalLights++; if (o.isPointLight) pointLights++; if (o.isDirectionalLight) dirLights++; }
        if (o.isMesh && o.material) {
          const m = Array.isArray(o.material) ? o.material[0] : o.material;
          if (m && m.isMeshStandardMaterial) standard++; else if (m && m.isMeshLambertMaterial) lambert++; else if (m && m.isMeshBasicMaterial) basic++;
          if (o.isInstancedMesh) { instanced++; const g = o.geometry; instancedTri += Math.round((g.index ? g.index.count : g.attributes.position.count) / 3 * o.count); }
        }
      });
      const attrs = gl.getContextAttributes();
      return {
        mode: I.quality.mode, source: I.quality.source, render: { ...r.info.render }, programs: r.info.programs ? r.info.programs.length : null,
        pixelRatio: r.getPixelRatio(), antialias: attrs.antialias, standard, lambert, basic, pointLights, dirLights, totalLights, instanced, instancedTri,
        world: null, treesUnchanged: I.treeCount,
      };
    });
    highState.world = await worldSignature(high);
    await high.close();
    const highWorld = highState.world;

    // ---------- Low-end profile ----------
    const low = await openProfile('low');
    await low.mouse.click(640, 360); // start the real game (hides the title overlay)
    await sleep(500);
    const lowState = await low.evaluate(async () => {
      const I = window.__island, s = I.scene, r = I.renderer, gl = r.getContext();
      let standard = 0, lambert = 0, basic = 0, pointLights = 0, dirLights = 0, totalLights = 0, instanced = 0, instancedTri = 0;
      s.traverse((o) => {
        if (o.isLight) { totalLights++; if (o.isPointLight) pointLights++; if (o.isDirectionalLight) dirLights++; }
        if (o.isMesh && o.material) {
          const m = Array.isArray(o.material) ? o.material[0] : o.material;
          if (m && m.isMeshStandardMaterial) standard++; else if (m && m.isMeshLambertMaterial) lambert++; else if (m && m.isMeshBasicMaterial) basic++;
          if (o.isInstancedMesh) { instanced++; const g = o.geometry; instancedTri += Math.round((g.index ? g.index.count : g.attributes.position.count) / 3 * o.count); }
        }
      });
      const attrs = gl.getContextAttributes();
      // Capped rAF sample (the same 60 Hz condition as gameplay).
      const fps = await new Promise((resolve) => {
        let n = 0; const t = performance.now();
        function f() { n++; const e = performance.now(); if (e - t >= 3000) resolve(+(n / ((e - t) / 1000)).toFixed(2)); else requestAnimationFrame(f); }
        requestAnimationFrame(f);
      });
      const q = I.quality;
      return {
        mode: q.mode, source: q.source, lowEnd: q.lowEnd, renderScale: q.renderScale, renderScaleMax: q.renderScaleMax,
        antialias: attrs.antialias, pixelRatio: r.getPixelRatio(), render: { ...r.info.render }, programs: r.info.programs ? r.info.programs.length : null,
        fps, reportedFps: q.fps, standard, lambert, basic, pointLights, dirLights, totalLights, instanced, instancedTri,
        materials: q.materials, forest: q.forestLOD, resource: q.resourceLOD, berry: q.berryLOD, hemp: q.hempLOD,
        litPrograms: r.info.programs ? r.info.programs.length : null,
      };
    });
    const lowWorld = await worldSignature(low);

    check('low-end profile is active through ?quality=low with MSAA off and bounded internal render scale',
      lowState.mode === 'low' && lowState.lowEnd && lowState.source === 'url' && lowState.antialias === false && lowState.pixelRatio <= 0.81 && lowState.pixelRatio >= 0.39,
      { mode: lowState.mode, source: lowState.source, antialias: lowState.antialias, pixelRatio: lowState.pixelRatio, renderScale: lowState.renderScale, renderScaleMax: lowState.renderScaleMax });
    const triRatio = highState.render.triangles / Math.max(1, lowState.render.triangles);
    check('submitted triangles collapse from full detail to low-end (>=30x fewer; target <1.2M)',
      triRatio >= 30 && lowState.render.triangles <= 1200000 && lowState.render.triangles > 100000,
      { highTriangles: highState.render.triangles, lowTriangles: lowState.render.triangles, reduction: +triRatio.toFixed(1), lowInstancedTri: lowState.instancedTri, lowInstancedMeshes: lowState.instanced });
    check('draw calls fall sharply (383 -> about 136; <=180) and no resource-node crowd remains',
      lowState.render.calls <= 180 && highState.render.calls - lowState.render.calls >= 180,
      { highCalls: highState.render.calls, lowCalls: lowState.render.calls, saved: highState.render.calls - lowState.render.calls });
    check('PBR world materials are replaced by Lambert while held viewmodels/overlays remain authored (low: >=2000 Lambert, <=150 Standard)',
      lowState.lambert >= 2000 && lowState.standard <= 150 && highState.standard >= 1500 && lowState.materials && lowState.materials.replaced > 1000,
      { high: { standard: highState.standard, lambert: highState.lambert }, low: { standard: lowState.standard, lambert: lowState.lambert, basic: lowState.basic, replaced: lowState.materials && lowState.materials.replaced, unique: lowState.materials && lowState.materials.unique } });
    check('fixed light pool shrinks from 11 point lights to 3 (cabin + two furnace pool lights)',
      highState.pointLights === 11 && lowState.pointLights === 3 && lowState.totalLights <= 6 && highState.totalLights >= 14,
      { high: { point: highState.pointLights, total: highState.totalLights }, low: { point: lowState.pointLights, dir: lowState.dirLights, total: lowState.totalLights } });
    const near = { tree: lowState.forest.treeNear, foliage: lowState.forest.foliageNear, berry: lowState.berry.drawn, hemp: lowState.hemp.drawn, resourcesVisible: lowState.resource.visible, resourcesHidden: lowState.resource.hidden };
    check('camera-distance compaction really shrinks drawn instance ranges at spawn',
      near.tree >= 10 && near.tree <= 250 && near.foliage >= 20 && near.foliage <= 450 && near.berry >= 20 && near.berry <= 700 && near.hemp >= 0 && near.hemp <= 80 && near.resourcesVisible >= 1 && near.resourcesVisible <= 40 && near.resourcesHidden >= 1900,
      { near, lodDistance: lowState.forest.nearDist, totals: { trees: lowWorld.treeCount, foliage: lowWorld.foliageTotal, berries: lowWorld.berryTotal, resources: lowWorld.resourceCount } });
    check('deterministic world and multiplayer identifiers are identical in high and low profiles',
      JSON.stringify(highWorld) === JSON.stringify(lowWorld),
      { high: { trees: highWorld.treeCount, foliage: highWorld.foliageTotal, berries: highWorld.berryTotal, resources: highWorld.resourceCount }, low: { trees: lowWorld.treeCount, foliage: lowWorld.foliageTotal, berries: lowWorld.berryTotal, resources: lowWorld.resourceCount } });
    check('low-end profile reaches the >45 fps gameplay target in capped 60 Hz rAF',
      lowState.fps >= 45, { lowFps: lowState.fps, reportedFps: lowState.reportedFps, adaptTarget: 50, renderScale: lowState.renderScale });
    if (process.env.SHOT) await low.screenshot({ path: path.join(__dirname, 'task75_low_end_world.png') });

    // ---------- Gameplay through the compacted meshes ----------
    const play = await low.evaluate(async () => {
      const I = window.__island, THREE = await import('three');
      const out = { checks: [] };
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const check = (name, ok, detail) => out.checks.push({ name, ok: !!ok, detail });
      I.setDayTime(0.30); I.inventory.setLocked(true);

      // --- Chop a compacted near tree, decal it, fell it and watch it go ---
      const p0 = I.player.pos.clone();
      let tree = null;
      for (const t of I.trees) {
        if (t.state !== 'alive') continue;
        if (Math.hypot(t.base.x - p0.x, t.base.z - p0.z) > 90) continue;
        if (I.trees.some((y) => y !== t && Math.hypot(y.base.x - t.base.x, y.base.z - t.base.z) < 12)) continue;
        tree = t; break;
      }
      if (!tree) { check('found isolated tree near spawn', false); return out; }
      const groundBase = I.groundAt(tree.base.x, tree.base.z);
      const localY = THREE.MathUtils.clamp((groundBase + 1.35 - tree.base.y) / tree.scale, 1.0, 8.0);
      const target = new THREE.Vector3(0, localY, 0).applyMatrix4(tree.matrix);
      let dx = p0.x - tree.base.x, dz = p0.z - tree.base.z; const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
      const D = 0.3 * tree.scale + 1.2;
      I.warp(tree.base.x + dx * D, tree.base.z + dz * D);
      await sleep(400);
      const eye = I.camera.position;
      const tx = target.x - eye.x, ty = target.y - eye.y, tz = target.z - eye.z;
      I.setYaw(Math.atan2(-tx, -tz)); I.setPitch(Math.atan2(ty, Math.hypot(tx, tz)));
      await sleep(400);
      const before = { health: tree.health, inst: tree.inst, count: tree.mesh.count };
      I.chopHit();
      await sleep(100);
      check('axe raycast maps the compact instance slot back to the real tree; first hit lands and paints a decal',
        tree.health === before.health - 1 && tree.decals.length === 1 && tree.inst >= 0 && tree.inst < tree.mesh.count,
        { before, after: { health: tree.health, inst: tree.inst, count: tree.mesh.count, decals: tree.decals.length } });
      let guard = 0; while (tree.health > 0 && guard++ < 40) I.chopHit();
      check('tree enters falling state after 20 axe hits', tree.health === 0 && tree.state === 'falling', { health: tree.health, state: tree.state, guard });
      let waited = 0; while (tree.state !== 'gone' && waited < 16000) { await sleep(100); waited += 100; }
      check('felled tree completes fall + shrink to gone on the compacted mesh', tree.state === 'gone', { state: tree.state, waitedMs: waited });

      // --- Harvest a near-culled ore node with the pickaxe ---
      let node = null, nd = Infinity;
      for (const n of I.resourceNodes) { if (!n.alive) continue; const d = Math.hypot(n.x - p0.x, n.z - p0.z); if (d < nd) { nd = d; node = n; } }
      if (!node) { check('found resource node', false); return out; }
      I.warp(node.x + 2.2, node.z); await sleep(400);
      const ne = I.camera.position;
      const nx = node.x - ne.x, ny = (node.y + 0.7) - ne.y, nz = node.z - ne.z;
      I.setYaw(Math.atan2(-nx, -nz)); I.setPitch(Math.atan2(ny, Math.hypot(nx, nz)));
      await sleep(350);
      const shownBefore = node.mesh.visible;
      let hits = 0; while (node.alive && hits++ < 20) I.pickaxeHit();
      await sleep(120);
      check('pickaxe hits break a resource node that distance culling had hidden and re-shown',
        !node.alive && hits === 14 && node.mesh.parent === null && shownBefore === true,
        { hits, alive: node.alive, shownBefore, visibleAfter: node.mesh.visible, removed: node.mesh.parent === null });

      // --- Pick a near berry: compact slot + online authoritative round-trip ---
      let berry = null, bd = Infinity;
      for (const b of I.berries.slices) { const d = Math.hypot(b.x - p0.x, b.z - p0.z); if (b.ripe && d < bd) { bd = d; berry = b; } }
      const berryInvBefore = I.inventory.slots.reduce((n, s) => n + (s && s.id === 'berries' ? s.count : 0), 0);
      I.warp(berry.x + 1.4, berry.z); await sleep(350);
      const berryPicked = I.berries.pick(berry.id, berry.index);
      let bw = 0; while (berry.ripe && bw < 4000) { await sleep(80); bw += 80; }
      const berryInvAfter = I.inventory.slots.reduce((n, s) => n + (s && s.id === 'berries' ? s.count : 0), 0);
      check('berry pick through compact near-only instances stays authoritative and adds one berry',
        berryPicked && !berry.ripe && bw < 4000 && berryInvAfter === berryInvBefore + 1,
        { picked: berryPicked, ripeAfter: berry.ripe, waitedMs: bw, invBefore: berryInvBefore, invAfter: berryInvAfter, compactInstance: berry.instance, drawn: I.berries.stats.meshInstances });

      // --- Pick a near hemp bush and verify it leaves the compact draw range ---
      let hemp = null, hd = Infinity;
      for (const b of I.hemp.bushes) { if (!b.alive) continue; const d = Math.hypot(b.x - p0.x, b.z - p0.z); if (d < hd) { hd = d; hemp = b; } }
      I.warp(hemp.x + 1.2, hemp.z); await sleep(350);
      const drawnBefore = I.quality.hempLOD.drawn;
      const hempPicked = I.hemp.pick(hemp.id);
      await sleep(450);
      check('hemp pick hides the compact instance and reduces the drawn hemp range',
        hempPicked && !hemp.alive && hemp.inst === -1 && I.quality.hempLOD.drawn === drawnBefore - 1,
        { picked: hempPicked, alive: hemp.alive, instAfter: hemp.inst, drawnBefore, drawnAfter: I.quality.hempLOD.drawn });
      return out;
    });
    for (const c of play.checks) check(c.name, c.ok, c.detail);

    check('no page or console errors in either profile or during low-end gameplay', errs.length === 0, errs.slice(0, 6));
  } catch (e) {
    console.error('FATAL', e);
    checks.push(false);
  }
  if (browser) await browser.close();
  const passed = checks.filter(Boolean).length;
  console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1;
})();
