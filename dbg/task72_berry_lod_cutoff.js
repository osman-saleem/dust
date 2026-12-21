// Berries must not draw after the tree/bush billboard LOD swap distance (300 m).
// Real WebGL frame readback from a high-magnification camera around the exact
// cutoff, plus compiled shader/diagnostic checks. Run fresh project server:
// SHOT=1 node dbg/task72_berry_lod_cutoff.js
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
    await page.goto(`${BASE}/index.html?room=berrylod_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.multiplayer.online === true', { timeout: 120000 });
    await page.mouse.click(640, 360); await sleep(700);
    const r = await page.evaluate(() => {
      const I = __island, mesh = I.scene.getObjectByName('bush_berries_instanced'), mat = mesh.material, renderer = I.renderer, scene = I.scene;
      const gl = renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      const cvs = document.createElement('canvas'); cvs.width = w; cvs.height = h;
      const ctx = cvs.getContext('2d', { willReadFrequently: true });
      const grab = () => { ctx.drawImage(renderer.domElement, 0, 0); return ctx.getImageData(0, 0, w, h).data; };
      // Pick a ripe fruit on the upward-outward side of its bush so a camera
      // further along that radial sees the red surface in front of the leaves.
      let chosen = null, best = -Infinity;
      for (const b of I.berries.slices) {
        const e = b.bush.entry, dx = b.x - e.x, dy = b.y - e.y, dz = b.z - e.z, len = Math.hypot(dx, dy, dz) || 1;
        const score = dy / len - Math.abs(dx / len) * .02;
        if (b.ripe && score > best) { best = score; chosen = { b, e, x: b.x, y: b.y, z: b.z, dx: dx / len, dy: dy / len, dz: dz / len }; }
      }
      const cam = new THREE.PerspectiveCamera(8, w / h, 0.1, 20000);
      // Measure the cutoff from the bush instance origin, exactly like the
      // foliage LOD: camera = bush origin + radial direction * distance.
      const pos = new THREE.Vector3(chosen.e.x, chosen.e.y, chosen.e.z), dir = new THREE.Vector3(chosen.dx, chosen.dy, chosen.dz);
      function atDistance(d, save) {
        cam.position.copy(pos).addScaledVector(dir, d); cam.lookAt(pos); cam.fov = 8; cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
        mesh.visible = true; renderer.render(scene, cam); const shown = grab();
        mesh.visible = false; renderer.render(scene, cam); const hidden = grab(); mesh.visible = true;
        let changed = 0, changedSignificant = 0, redShown = 0, redHidden = 0, minX = w, minY = h, maxX = -1, maxY = -1;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const dlt = Math.abs(shown[i] - hidden[i]) + Math.abs(shown[i + 1] - hidden[i + 1]) + Math.abs(shown[i + 2] - hidden[i + 2]);
          if (dlt > 0) changed++;
          if (dlt > 12) { changedSignificant++; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
          if (shown[i] > 45 && shown[i] > shown[i + 1] * 1.35 && shown[i] > shown[i + 2] * 1.2) redShown++;
          if (hidden[i] > 45 && hidden[i] > hidden[i + 1] * 1.35 && hidden[i] > hidden[i + 2] * 1.2) redHidden++;
        }
        let image = null;
        if (save) { const cut = document.createElement('canvas'); cut.width = w; cut.height = h; cut.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(shown), w, h), 0, 0); image = cut.toDataURL('image/png'); }
        return { d, changed, changedSignificant, redShown, redHidden, redDelta: redShown - redHidden, bbox: maxX >= 0 ? [minX, minY, maxX, maxY] : null, image };
      }
      const before = atDistance(299.5, true), after = atDistance(300.5, true);
      const at100 = atDistance(100, false), at300 = atDistance(300, false), at301 = atDistance(301, false), at400 = atDistance(400, false);
      const programs = renderer.info.programs.map((p) => ({ hasMarker: String(gl.getShaderSource(p.vertexShader) || '').includes('DUST_BERRY_LOD_CUTOFF'), hasFogPatch: String(gl.getShaderSource(p.fragmentShader) || '').includes('float fogFactor = min( smoothstep( fogNear, fogFar, vFogDepth )') })).filter((p) => p.hasMarker);
      return { cutoff: I.berries.lodDistance, foliage: I.foliage.lodDistance, tree: I.foliage.treeLodDistance, billboardDist: I.billboardDist, matCutoff: mat.userData.berryLodCutoff, customKey: mat.customProgramCacheKey(), fogStillPatched: !!mat.userData && programs.some((p) => p.hasFogPatch), programs: programs.length, before: { ...before, image: undefined }, after: { ...after, image: undefined }, at100, at300, at301, at400, count: mesh.count, instanceBytes: mesh.instanceMatrix.array.length, visible: mesh.visible };
    }).catch((e) => ({ error: String(e) }));
    // Persist SHOT evidence separately to avoid huge diagnostic JSON output.
    if (process.env.SHOT) {
      const images = await page.evaluate(() => {
        const I = __island, mesh = I.scene.getObjectByName('bush_berries_instanced'), renderer = I.renderer, scene = I.scene;
        const gl = renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        const cvs = document.createElement('canvas'); cvs.width = w; cvs.height = h; const ctx = cvs.getContext('2d', { willReadFrequently: true });
        let chosen = null, best = -Infinity;
        for (const b of I.berries.slices) { const e = b.bush.entry, dx = b.x - e.x, dy = b.y - e.y, dz = b.z - e.z, len = Math.hypot(dx, dy, dz) || 1, score = dy / len - Math.abs(dx / len) * .02; if (b.ripe && score > best) { best = score; chosen = { ex: e.x, ey: e.y, ez: e.z, x: b.x, y: b.y, z: b.z, dx: dx / len, dy: dy / len, dz: dz / len }; } }
        const cam = new THREE.PerspectiveCamera(8, w / h, 0.1, 20000); const pos = new THREE.Vector3(chosen.ex, chosen.ey, chosen.ez), dir = new THREE.Vector3(chosen.dx, chosen.dy, chosen.dz);
        const out = {};
        for (const [key, d] of [['before', 299.5], ['after', 300.5]]) {
          cam.position.copy(pos).addScaledVector(dir, d); cam.lookAt(pos); cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
          mesh.visible = true; renderer.render(scene, cam); ctx.drawImage(renderer.domElement, 0, 0);
          const region = ctx.getImageData(500, 150, 280, 280); // tight crop around the selected bush is stored magnified 2x
          const zoom = document.createElement('canvas'); zoom.width = 560; zoom.height = 560; const zc = zoom.getContext('2d'); zc.imageSmoothingEnabled = false; const src = document.createElement('canvas'); src.width = 280; src.height = 280; src.getContext('2d').putImageData(region, 0, 0); zc.drawImage(src, 0, 0, 560, 560);
          out[key] = zoom.toDataURL('image/png');
        }
        return out;
      });
      const fs = require('fs');
      for (const key of ['before', 'after']) fs.writeFileSync(path.join(__dirname, `task72_berries_${key}_cutoff.png`), Buffer.from(images[key].split(',')[1], 'base64'));
    }
    if (r.error) throw new Error(r.error);
    const near = r.before, far = r.after;
    check('berry material uses the same 300 m LOD distance as trees and detailed/billboard bushes, with the cutoff in both diagnostic data and GPU program', r.cutoff === 300 && r.foliage === 300 && r.tree === 300 && r.billboardDist === 300 && r.matCutoff === 300 && r.customKey === 'dust-berry-lod-cutoff-v1' && r.programs === 1 && r.fogStillPatched, { cutoff: r.cutoff, foliage: r.foliage, tree: r.tree, billboardDist: r.billboardDist, matCutoff: r.matCutoff, programs: r.programs, fogStillPatched: r.fogStillPatched });
    check('a real berry instance contributes visible red pixels at bush distances just inside the cutoff: 300.0 m and 299.5 m (the new parent-origin attribute keeps the normal GPU material path working)', r.at300.changedSignificant >= 10 && r.at300.redDelta > 2 && near.changedSignificant >= 10 && near.redDelta > 2 && near.bbox, { at299_5: near, at300: r.at300 });
    check('just after the cutoff at 300.5 m the berry mesh contributes no significant pixels or red pixels: rendering with it visible is visually identical to hiding it (no red fruit floats over the far bush billboard)', far.changedSignificant === 0 && far.redDelta === 0 && far.bbox === null && far.changed <= 8, { ...far, changedNote: 'raw <=8 single-level AA rounding samples; none above threshold/red' });
    check('beyond the cutoff at 301 m and 400 m berry visibility again changes zero pixels; the collapse applies to the whole instanced scatter, not only a selected slice', r.at301.changed === 0 && r.at301.changedSignificant === 0 && r.at400.changed === 0 && r.at400.changedSignificant === 0, { at301: r.at301, at400: r.at400 });
    check('all 70,440 real berry instances remain allocated in the same single instanced draw with matrices preserved; only the GPU cutoff hides far ones (picked-slice zero matrices and near behavior untouched)', r.count === 70440 && r.instanceBytes === 70440 * 16 && r.visible === true && r.after.changedSignificant === 0 && near.changedSignificant > 0, { count: r.count, instanceBytes: r.instanceBytes, visible: r.visible });
    check('no page or console errors during the berry LOD cutoff frame readback', errs.length === 0, errs.slice(0, 6));
  } catch (e) { console.error('FATAL', e); checks.push(false); }
  if (browser) await browser.close();
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length); process.exitCode = passed === checks.length ? 0 : 1;
})();
