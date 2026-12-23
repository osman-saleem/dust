// Task 2 probe: resource/wood/blueprint viewmodels + identical world models.
// Run: SHOT=1 node dbg/task2_item_models.js   (expects http://localhost:8021)
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = (process.env.BASE_URL || 'http://localhost:8021') + '/index.html?room=task2models_' + Date.now();
const IDS = ['wood', 'stone', 'sulfur_ore', 'metal_ore', 'high_quality_metal_ore', 'build_plan'];
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.itemModels', { timeout: 60000 });
  await new Promise((r) => setTimeout(r, 400));
  const checks = [];
  const check = (name, ok, detail) => { checks.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail) : '')); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------- Viewmodels in the real game ----------
  const views = {};
  for (const id of IDS) {
    const v = await page.evaluate(async (id) => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const isl = window.__island;
      isl.inventory.slots[24] = { id, count: 50 };
      isl.inventory.selectHotbar(0);
      if (id === 'build_plan') isl.build.exitBuild();
      // The 0.22 s raise-into-view animation advances by frame dt; under
      // headless SwiftShader a fixed wall-clock sleep can sample mid-raise
      // (the blueprint is still sliding up into its low-right rest pose).
      // Wait for the pose to settle before measuring the screen projection.
      for (let k = 0; k < 80 && (typeof vmT !== 'number' || vmT < 1); k++) await sleep(50);
      await sleep(100);
      isl.camera.updateMatrixWorld(true);
      const meshes = [];
      isl.vmGroup.updateMatrixWorld(true);
      isl.vmGroup.traverse((o) => { if (o.isMesh) meshes.push(o); });
      const box = { minX: 1e9, minY: 1e9, maxX: -1e9, maxY: -1e9 };
      const v3 = new isl.camera.position.constructor();
      let allSolidDepth = true, allClonedFromLit = true, mats = new Set();
      for (const m of meshes) {
        if (!m.userData.vmDepthTest) allSolidDepth = false;
        if (m.material.depthTest !== true || m.material.depthWrite !== true) allSolidDepth = false;
        m.geometry.computeBoundingBox();
        const bb = m.geometry.boundingBox;
        for (let k = 0; k < 8; k++) {
          v3.set(k & 1 ? bb.max.x : bb.min.x, k & 2 ? bb.max.y : bb.min.y, k & 4 ? bb.max.z : bb.min.z).applyMatrix4(m.matrixWorld).project(isl.camera);
          box.minX = Math.min(box.minX, v3.x); box.maxX = Math.max(box.maxX, v3.x);
          box.minY = Math.min(box.minY, v3.y); box.maxY = Math.max(box.maxY, v3.y);
        }
        mats.add(m.material.type + (m.material.map ? '+map' : ''));
      }
      const px = { left: Math.round((box.minX + 1) * 640), right: Math.round((box.maxX + 1) * 640), top: Math.round((1 - box.maxY) * 360), bottom: Math.round((1 - box.minY) * 360) };
      px.cx = Math.round((px.left + px.right) / 2); px.cy = Math.round((px.top + px.bottom) / 2);
      const sig = []; isl.vmGroup.traverse((o) => { if (o.isMesh) sig.push(o.name + ':' + o.geometry.type); });
      const out = {
        id, vm: isl.vm, visible: isl.vmGroup.visible, meshCount: meshes.length, allSolidDepth, px,
        geometryTypes: [...new Set(meshes.map((m) => m.geometry.type))], materials: [...mats], sig,
        names: meshes.map((m) => m.name).filter(Boolean).slice(0, 30),
        model: { modelType: meshes[0] && meshes[0].parent && isl.vmGroup.children[0].userData.modelType, logs: isl.vmGroup.children[0].userData.logCount, rolls: isl.vmGroup.children[0].userData.rolledEdges },
        mapInfo: meshes.map((m) => ({ name: m.name, map: !!m.material.map, metal: m.material.metalness, rough: m.material.roughness })).filter((m) => m.map).slice(0, 4),
      };
      // Exact node geometry/material for resource viewmodels.
      if (id !== 'wood' && id !== 'build_plan') {
        const kind = isl.itemModels.RESOURCE_ITEM_KIND[id];
        out.sameNodeGeo = meshes.length === 1 && meshes[0].geometry === isl.resourceNodes[0].mesh.geometry;
        const nm = isl.resourceNodes.find((n) => n.type === kind).mesh.material;
        out.sameTexture = meshes[0].material.map === nm.map;
        out.sameMaterialParams = meshes[0].material.metalness === nm.metalness && meshes[0].material.roughness === nm.roughness;
      }
      return out;
    }, id);
    views[id] = v;
    console.log('VIEW ' + JSON.stringify(v));
    check(id + ': equipped viewmodel is visible and built', v.vm === id && v.visible && v.meshCount > 0, { meshCount: v.meshCount, model: v.model, px: v.px });
    if (id === 'wood') check('wood held as real bundle of cut logs', v.meshCount >= 25 && v.model.logs === 5 && v.names.filter((n) => n.startsWith('wood-log-bark-')).length === 5, v.names);
    if (id === 'build_plan') {
      check('blueprint is blue textured paper with visible drawings', v.materials.some((m) => m.includes('MeshStandardMaterial+map')) && v.model.rolls === 4 && v.meshCount === 13, { mats: v.materials, model: v.model });
      check('blueprint viewmodel is held low in the right-hand, entirely outside the centre reticle zone', v.px.cx > 850 && v.px.cx < 1000 && v.px.cy > 540 && v.px.top > 400 && v.px.bottom > 700 && v.px.left > 650 && v.px.right < 1210, v.px);
    }
    if (id === 'stone' || id === 'sulfur_ore' || id === 'metal_ore' || id === 'high_quality_metal_ore') {
      check(id + ': looks like the real node (same geometry as world node + same PBR material/texture)', v.sameNodeGeo && v.sameTexture && v.sameMaterialParams, { sameNodeGeo: v.sameNodeGeo, sameTexture: v.sameTexture, sameMaterialParams: v.sameMaterialParams, mats: v.materials });
    }
  }

  // ---------- World models after genuinely throwing each item ----------
  const worlds = {};
  for (const id of IDS) {
    const w = await page.evaluate(async (id) => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const isl = window.__island;
      isl.setDayTime(0.30);
      isl.inventory.slots[24] = { id, count: 50 };
      isl.inventory.selectHotbar(0);
      if (id === 'build_plan') isl.build.exitBuild();
      await sleep(380);
      const viewSig = []; isl.vmGroup.traverse((o) => { if (o.isMesh) viewSig.push(o.geometry.type + '|' + (o.name || '').replace(/-\d+.*$/, '-')); });
      const before = isl.inventory.dropped.length;
      isl.inventory.throwItem(24);
      let t0 = performance.now();
      while ((isl.inventory.dropped.length <= before || !isl.inventory.dropped[isl.inventory.dropped.length - 1].sleeping) && performance.now() - t0 < 8000) await sleep(60);
      await sleep(150);
      const it = isl.inventory.dropped[isl.inventory.dropped.length - 1];
      const meshes = []; it.mesh.traverse((o) => { if (o.isMesh) meshes.push(o); });
      it.mesh.updateMatrixWorld(true);
      const Three = await import('three');
      const bb = new Three.Box3().setFromObject(it.mesh);
      const gy = isl.groundAt(it.mesh.position.x, it.mesh.position.z);
      const sig = []; it.mesh.traverse((o) => { if (o.isMesh) sig.push(o.geometry.type + '|' + (o.name || '').replace(/-\d+.*$/, '-')); });
      return {
        requested: id, id: it.id, sleeping: it.sleeping, count: it.count, isGroup: it.mesh.isGroup === true,
        model: it.mesh.userData.itemModel, modelType: it.mesh.userData.modelType,
        meshCount: meshes.length, geomTypes: [...new Set(meshes.map((m) => m.geometry.type))],
        isBoxPlaceholder: meshes.length === 1 && meshes[0].geometry.type === 'BoxGeometry',
        size: { x: +(bb.max.x - bb.min.x).toFixed(3), y: +(bb.max.y - bb.min.y).toFixed(3), z: +(bb.max.z - bb.min.z).toFixed(3) },
        bottomAboveGround: +(bb.min.y - gy).toFixed(3), y: +it.mesh.position.y.toFixed(3),
        sameAsHeld: sig.length === viewSig.length && sig.every((s, i) => s === viewSig[i]),
        sig, viewSig,
        mats: [...new Set(meshes.flatMap((m) => Array.isArray(m.material) ? m.material : [m.material]).map((m) => m.type + (m.map ? '+map' : '')))],
      };
    }, id);
    worlds[id] = w;
    const expected = id === 'wood' ? 37 : id === 'build_plan' ? 13 : 1;
    check(id + ': thrown world model is its real model, not box placeholder', w.id === id && w.sleeping && !w.isBoxPlaceholder && w.model === id && w.meshCount === expected, { count: w.meshCount, geomTypes: w.geomTypes, modelType: w.modelType, size: w.size });
    check(id + ': world model matches held model geometry', w.sameAsHeld, { held: w.viewSig.length, world: w.sig.length });
    check(id + ': world model rests visibly on ground', w.bottomAboveGround > -0.09 && w.bottomAboveGround < 0.09, { bottomAboveGround: w.bottomAboveGround, sizeY: w.size.y });
  }
  // Exact resource geometry + textures shared in world form too.
  const worldRes = await page.evaluate(() => {
    const isl = window.__island;
    const out = {};
    for (const n of isl.inventory.dropped) {
      if (!isl.itemModels.RESOURCE_ITEM_KIND[n.id]) continue;
      let m = null; n.mesh.traverse((o) => { if (o.isMesh) m = o; });
      const kind = isl.itemModels.RESOURCE_ITEM_KIND[n.id];
      out[n.id] = { sameGeo: m.geometry === isl.resourceNodes[0].mesh.geometry, sameMat: m.material === isl.resourceNodes.find((q) => q.type === kind).mesh.material, metal: m.material.metalness, rough: m.material.roughness, type: m.material.type };
    }
    return out;
  });
  for (const id of ['stone', 'sulfur_ore', 'metal_ore', 'high_quality_metal_ore']) {
    check('world ' + id + ': exact miniature node geometry and material', worldRes[id] && worldRes[id].sameGeo && worldRes[id].sameMat, worldRes[id]);
  }
  check('high-quality ore model retains its glossy physical material', worldRes.high_quality_metal_ore.type === 'MeshPhysicalMaterial' && worldRes.high_quality_metal_ore.metal >= 0.8 && worldRes.high_quality_metal_ore.rough <= 0.25, worldRes.high_quality_metal_ore);

  if (process.env.SHOT) {
    // Viewmodel portraits: clean first-person frame, HUD kept for scale reference.
    const vp = await browser.newPage(); await vp.setViewport({ width: 1280, height: 720 });
    await vp.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await vp.waitForFunction('window.__island && window.__island.itemModels', { timeout: 60000 });
    await vp.evaluate(() => { document.getElementById('overlay').style.display = 'none'; window.__island.setDayTime(0.30); });
    for (const id of IDS) {
      await vp.evaluate(async (id) => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const isl = window.__island;
        isl.inventory.slots[24] = { id, count: 50 }; isl.inventory.selectHotbar(0);
        if (id === 'build_plan') isl.build.exitBuild();
        document.getElementById('buildbar').style.display = 'none';
        await sleep(520);
      }, id);
      await sleep(150);
      await vp.screenshot({ path: path.join(__dirname, 'task2_view_' + id + '.png') });
    }
    // World gallery: throw one of each onto a campfire-lit? no: clear patch at spawn, arrange by teleporting after genuine throws.
    const wp = await browser.newPage(); await wp.setViewport({ width: 1280, height: 720 });
    await wp.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await wp.waitForFunction('window.__island && window.__island.itemModels', { timeout: 60000 });
    await wp.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const isl = window.__island; document.getElementById('overlay').style.display = 'none'; isl.setDayTime(0.30);
      // Flat clear table of ground on the spawn meadow; keep real thrown models, just arrange for a class photo.
      const bx = isl.player.pos.x + 2.0, bz = isl.player.pos.z - 3.0;
      const spots = { stone: [-1.03, 0], sulfur_ore: [-0.36, 0], metal_ore: [0.30, 0], high_quality_metal_ore: [0.97, 0], wood: [-0.56, -0.93], build_plan: [0.53, -0.98] };
      for (const id of Object.keys(spots)) {
        isl.inventory.slots[24] = { id, count: 1 }; isl.inventory.selectHotbar(0); if (id === 'build_plan') isl.build.exitBuild(); await sleep(300);
        isl.inventory.throwItem(24);
        const it = isl.inventory.dropped[isl.inventory.dropped.length - 1];
        await sleep(60);
        it.mesh.position.set(bx + spots[id][0], isl.groundAt(bx + spots[id][0], bz + spots[id][1]) + (it.mesh.userData.restLift || 0.12) + 0.02, bz + spots[id][1]);
        it.vel.set(0, 0, 0);
        let t0 = performance.now(); while (!it.sleeping && performance.now() - t0 < 5000) await sleep(40);
      }
      // Look down from a close vantage point.
      isl.warp(bx - 0.02, bz + 2.05); await sleep(300);
      isl.setYaw(0); isl.setPitch(-0.62); isl.inventory.selectHotbar(0); await sleep(400);
      window.__gallery = { bx, bz };
    });
    await sleep(300);
    await wp.screenshot({ path: path.join(__dirname, 'task2_world_models.png') });
    await wp.evaluate(async () => { const isl = window.__island; const { bx, bz } = window.__gallery; isl.warp(bx + 0.53, bz - 0.30); await new Promise((r) => setTimeout(r, 250)); isl.setYaw(0); isl.setPitch(-1.13); await new Promise((r) => setTimeout(r, 350)); });
    await wp.screenshot({ path: path.join(__dirname, 'task2_world_wood_blueprint.png') });
    await vp.close(); await wp.close();
  }
  check('no page errors', errs.length === 0, errs);
  const passed = checks.filter((c) => c.ok).length;
  console.log((passed === checks.length ? 'ALL PASS ' : 'FAILURES ') + passed + '/' + checks.length);
  await browser.close();
  process.exit(passed === checks.length ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
