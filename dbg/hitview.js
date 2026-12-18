// Renders one boulder from above and from eye height, with its current
// collider polygon drawn in red.  Usage: node dbg/hitview.js <colliderIndex> [tag]
const fs = require('fs');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const OUT = 'C:\\Users\\Osman\\Documents\\deepseek-harness\\default-workspace\\qwen4-local\\test_qwen_proj\\dbg';

const idx = Number(process.argv[2] || 161);
const tag = process.argv[3] || 'rock';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.colliders', { timeout: 60000 });

  const out = await page.evaluate(async (idx) => {
    const THREE = await import('three');
    const isl = window.__island;
    const c = isl.colliders.filter((q) => q.t === 3)[idx];
    if (!c) return { error: 'no collider ' + idx };
    const g0 = isl.sampleTerrain(c.x, c.z);

    // Collider cross-sections the player's body overlaps when standing at the
    // rock's own ground height, floated just above the terrain.
    const active = c.levels.filter((l) => l.y >= g0 && l.y <= g0 + 1.8);
    let maxR = 0;
    for (const s of active) {
      const pts = s.poly.map((p) => new THREE.Vector3(p[0], isl.sampleTerrain(p[0], p[1]) + 0.35, p[1]));
      const loop = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0xff2020, depthTest: false })
      );
      loop.renderOrder = 999;
      isl.scene.add(loop);
      for (const p of s.poly) maxR = Math.max(maxR, Math.hypot(p[0] - c.x, p[1] - c.z));
    }

    const render = (cam) => {
      isl.renderer.render(isl.scene, cam);
      return isl.renderer.domElement.toDataURL('image/png');
    };
    const top = new THREE.PerspectiveCamera(50, 1.5, 0.1, 20000);
    top.position.set(c.x, g0 + 90, c.z + 1);
    top.lookAt(c.x, g0, c.z);
    top.updateProjectionMatrix();
    const urlTop = render(top);

    const eye = new THREE.PerspectiveCamera(65, 1.5, 0.1, 20000);
    const ex = c.x + maxR + 7, ez = c.z;
    eye.position.set(ex, isl.sampleTerrain(ex, ez) + 1.7, ez);
    eye.lookAt(c.x, g0 + 2.0, c.z);
    eye.updateProjectionMatrix();
    const urlEye = render(eye);

    return {
      index: idx, x: +c.x.toFixed(1), z: +c.z.toFixed(1), ground: +g0.toFixed(1),
      verts: active.reduce((s, q) => s + q.poly.length, 0), maxR: +maxR.toFixed(2), urlTop, urlEye,
    };
  }, idx);

  if (out.error) { console.error(out.error); process.exit(1); }
  fs.writeFileSync(`${OUT}\\${tag}_top.png`, Buffer.from(out.urlTop.split(',')[1], 'base64'));
  fs.writeFileSync(`${OUT}\\${tag}_eye.png`, Buffer.from(out.urlEye.split(',')[1], 'base64'));
  delete out.urlTop; delete out.urlEye;
  console.log(JSON.stringify(out));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
