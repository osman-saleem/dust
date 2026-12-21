// Held-item depth regression: both chest types and the bandage previously
// joined the legacy painter-order path (material.depthTest/depthWrite=false),
// so nearer opaque parts were overwritten by shapes behind them. Verify the
// real depth-buffer contract for every non-firearm held model, inspect real
// WebGL frames with/without depth, and capture the three reported items.
// Run fresh server: SHOT=1 node dbg/task70_held_item_depth.js
'use strict';
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 2200) : '')); };
  let browser; const errs = [];
  try {
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    await page.goto(`${BASE}/index.html?room=helddepth_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.multiplayer.online === true', { timeout: 120000 });
    await page.mouse.click(640, 360); await sleep(650);
    const ev = (fn, ...args) => page.evaluate(fn, ...args);
    await ev(() => { __island.setDayTime(0.30); __island.setYaw(0); __island.setPitch(0.03); });

    // ---------- Contract coverage for every non-firearm held viewmodel ----------
    const coverage = await ev(async () => {
      const I = __island, ids = [...new Set(['axe', 'pickaxe', 'bow', ...Object.keys(ITEM_VIEWMODEL_BUILDERS)])];
      const rows = [];
      for (const id of ids) {
        equipViewmodel(id); await new Promise((r) => setTimeout(r, 35));
        const root = I.vmGroup.children[0]; let meshes = 0, solidDepth = 0, tagged = 0, opaque = 0;
        if (root) root.traverse((o) => {
          if (!o.isMesh) return; meshes++;
          if (o.material.depthTest === true && o.material.depthWrite === true) solidDepth++;
          if (o.userData.vmDepthTest === true) tagged++;
          if (o.material.transparent !== true) opaque++;
        });
        rows.push({ id, vm: I.vm, root: root && root.name, meshes, solidDepth, tagged, opaque });
      }
      return rows;
    });
    check('every supported non-firearm held model (tools, bow, resource chunks, wood, blueprint, furnace, both chests, bandage, C4, berries) follows the solid depth-tested viewmodel contract', coverage.length === 15 && coverage.every((r) => r.vm === r.id && r.meshes > 0 && r.solidDepth === r.meshes), { coverage });
    const cov = Object.fromEntries(coverage.map((r) => [r.id, r]));
    check('both chest models and the bandage carry explicit depth flags on every underlying mesh, and their materials are opaque with depthTest+depthWrite enabled', ['chest', 'small_chest', 'bandage'].every((id) => cov[id].opaque === cov[id].meshes && cov[id].tagged === cov[id].meshes && cov[id].solidDepth === cov[id].meshes) && cov.chest.meshes >= 45 && cov.small_chest.meshes >= 30 && cov.bandage.meshes === 8, { chest: cov.chest, small: cov.small_chest, bandage: cov.bandage });

    async function inspect(id, screenshot) {
      await ev(async (id) => {
        const I = __island;
        // Put the real item in the selected hotbar slot and go through the
        // ordinary equip path used by drawn inventory items.
        I.inventory.slots[24] = { id, count: id === 'bandage' ? 5 : 3 };
        I.inventory.selectHotbar(0);
        await new Promise((r) => setTimeout(r, 650));
      }, id);
      if (process.env.SHOT && screenshot) await page.screenshot({ path: path.join(__dirname, screenshot) });
      return ev(async (id) => {
        const I = __island, r = I.renderer, s = I.scene, c = I.camera, root = I.vmGroup.children[0];
        root.updateMatrixWorld(true); c.updateMatrixWorld(true);
        const gl = r.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        const ctx = cv.getContext('2d', { willReadFrequently: true });
        const grab = () => { ctx.drawImage(r.domElement, 0, 0); return ctx.getImageData(0, 0, w, h).data; };
        const rows = [], mats = [];
        root.traverse((o) => {
          if (!o.isMesh) return;
          rows.push({ depthTest: o.material.depthTest, depthWrite: o.material.depthWrite, transparent: o.material.transparent, tag: o.userData.vmDepthTest === true, order: o.renderOrder, name: o.name || '', type: o.material.type });
          mats.push(o.material);
        });
        // Actual displayed frame with the fixed depth-buffer state.
        r.render(s, c); const correct = grab();
        let center = null, reds = [];
        if (id === 'bandage') {
          root.traverse((o) => { if (o.isMesh && o.material.color && o.material.color.r > o.material.color.g * 2 && o.material.color.r > o.material.color.b * 2) reds.push(o); });
          if (reds[0]) {
            const v = new THREE.Vector3(); reds[0].getWorldPosition(v); v.project(c);
            center = { x: Math.round((v.x * 0.5 + 0.5) * w), y: Math.round((-v.y * 0.5 + 0.5) * h), ndc: [v.x, v.y, v.z] };
            const i = (center.y * w + center.x) * 4; center.correctRGB = [correct[i], correct[i + 1], correct[i + 2]];
          }
        }
        // Re-create ONLY the reported pre-fix painter-order failure by turning
        // off depth test/write on these viewmodel materials for one frozen frame.
        for (const m of mats) { m.depthTest = false; m.depthWrite = false; }
        r.render(s, c); const buggy = grab();
        for (const m of mats) { m.depthTest = true; m.depthWrite = true; }
        r.render(s, c); const restored = grab();
        let diff = 0, changedBright = 0, maxDelta = 0, redCorrect = 0, redBuggy = 0;
        for (let i = 0; i < correct.length; i += 4) {
          const d = Math.abs(correct[i] - buggy[i]) + Math.abs(correct[i + 1] - buggy[i + 1]) + Math.abs(correct[i + 2] - buggy[i + 2]);
          if (d > 12) { diff++; if (Math.max(correct[i], correct[i + 1], correct[i + 2]) > 35) changedBright++; if (d > maxDelta) maxDelta = d; }
          if (correct[i] > 70 && correct[i] > correct[i + 1] * 1.5 && correct[i] > correct[i + 2] * 1.5) redCorrect++;
          if (buggy[i] > 70 && buggy[i] > buggy[i + 1] * 1.5 && buggy[i] > buggy[i + 2] * 1.5) redBuggy++;
        }
        let restoreDiff = 0, restoreMaxDelta = 0;
        for (let i = 0; i < correct.length; i += 4) {
          const d = Math.abs(correct[i] - restored[i]) + Math.abs(correct[i + 1] - restored[i + 1]) + Math.abs(correct[i + 2] - restored[i + 2]);
          if (d > restoreMaxDelta) restoreMaxDelta = d;
          if (d > 12) restoreDiff++; // ignore at most sub-visible antialias rounding
        }
        if (center) { const i = (center.y * w + center.x) * 4; center.buggyRGB = [buggy[i], buggy[i + 1], buggy[i + 2]]; center.correctIsRed = correct[i] > 70 && correct[i] > correct[i + 1] * 1.5 && correct[i] > correct[i + 2] * 1.5; center.buggyIsRed = buggy[i] > 70 && buggy[i] > buggy[i + 1] * 1.5 && buggy[i] > buggy[i + 2] * 1.5; }
        return { id, vm: I.vm, root: root.name, w, h, rows: { count: rows.length, allDepth: rows.every((q) => q.depthTest && q.depthWrite), allTagged: rows.every((q) => q.tag), allOpaque: rows.every((q) => !q.transparent), orders: [...new Set(rows.map((q) => q.order))], types: [...new Set(rows.map((q) => q.type))] }, changedByDepth: diff, changedBright, maxChannelDelta: maxDelta, redCorrect, redBuggy, center, restoreDiff, restoreMaxDelta };
      }, id);
    }
    const chest = await inspect('chest', 'task70_chest_held.png');
    check('held Chest equips the real multi-part trunk with depth enabled/written on every mesh and no transparent painter-order materials', chest.vm === 'chest' && chest.root === 'chest-model' && chest.rows.count >= 45 && chest.rows.allDepth && chest.rows.allTagged && chest.rows.allOpaque && chest.rows.orders.length === 1 && chest.rows.types.length === 1 && chest.restoreDiff === 0, { vm: chest.vm, root: chest.root, rows: chest.rows, restoreDiff: chest.restoreDiff, restoreMaxDelta: chest.restoreMaxDelta });
    check('Chest pixels really depend on depth: removing depth re-exposes rear planks/iron parts through the front, while restoring flags reproduces the correct frame exactly', chest.changedByDepth > 50 && chest.changedBright > 20 && chest.maxChannelDelta > 20 && chest.restoreDiff === 0, { changedPixels: chest.changedByDepth, changedBright: chest.changedBright, maxChannelDelta: chest.maxChannelDelta });
    const small = await inspect('small_chest', 'task70_small_chest_held.png');
    check('held Small Chest equips its real multi-part model with depth enabled/written on every mesh and no transparent materials', small.vm === 'small_chest' && small.root === 'small-chest-model' && small.rows.count >= 30 && small.rows.allDepth && small.rows.allTagged && small.rows.allOpaque && small.rows.orders.length === 1 && small.restoreDiff === 0, { vm: small.vm, root: small.root, rows: small.rows, restoreDiff: small.restoreDiff, restoreMaxDelta: small.restoreMaxDelta });
    check('Small Chest pixels really depend on depth: removing depth allows rear shapes to bleed over nearer faces; restore is pixel-exact', small.changedByDepth > 50 && small.changedBright > 20 && small.maxChannelDelta > 20 && small.restoreDiff === 0, { changedPixels: small.changedByDepth, changedBright: small.changedBright, maxChannelDelta: small.maxChannelDelta });
    const bandage = await inspect('bandage', 'task70_bandage_held.png');
    check('held Bandage equips the eight-mesh gauze roll/tail with depth enabled/written on every mesh and no transparent materials', bandage.vm === 'bandage' && bandage.root === 'bandage-held-model' && bandage.rows.count === 8 && bandage.rows.allDepth && bandage.rows.allTagged && bandage.rows.allOpaque && bandage.rows.orders.length === 1 && bandage.restoreDiff === 0, { vm: bandage.vm, root: bandage.root, rows: bandage.rows, restoreDiff: bandage.restoreDiff, restoreMaxDelta: bandage.restoreMaxDelta });
    check('the real front red cross badge stays in front of the white gauze roll in the depth-tested frame; painter ordering visibly lets shapes behind overwrite it', bandage.center && bandage.center.correctIsRed === true && bandage.redCorrect > bandage.redBuggy + 20 && bandage.changedByDepth > 50 && bandage.restoreDiff === 0, { center: bandage.center, redPixelsCorrect: bandage.redCorrect, redPixelsBuggy: bandage.redBuggy, changedPixels: bandage.changedByDepth, changedBright: bandage.changedBright, maxChannelDelta: bandage.maxChannelDelta });
    check('no page or console errors during all held-item material, depth-buffer and screenshot checks', errs.length === 0, errs.slice(0, 6));
  } catch (e) { console.error('FATAL', e); checks.push(false); }
  if (browser) await browser.close();
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length); process.exitCode = passed === checks.length ? 0 : 1;
})();
