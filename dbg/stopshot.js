// First-person view from where the collider actually stops the player next to
// a boulder, with the active hitbox cross-sections drawn as red contours at
// their real heights.  node dbg/stopshot.js <colliderIndex> <angleDeg> [tag]
const fs = require('fs');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const OUT = 'C:\\Users\\Osman\\Documents\\deepseek-harness\\default-workspace\\qwen4-local\\test_qwen_proj\\dbg';

const idx = Number(process.argv[2] || 0);
const angle = (Number(process.argv[3] || 40) * Math.PI) / 180;
const tag = process.argv[4] || 'stop';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.colliders', { timeout: 60000 });

  const out = await page.evaluate(async (idx, angle) => {
    const THREE = await import('three');
    const isl = window.__island;
    const PR = 0.6, H = 1.8;
    const c = isl.colliders.filter((q) => q.t === 3)[idx];
    const dx = Math.cos(angle), dz = Math.sin(angle);
    const polyDist = (poly, x, z) => {
      let best = Infinity;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const ex = b[0] - a[0], ez = b[1] - a[1];
        const l2 = ex * ex + ez * ez;
        let t = l2 > 1e-12 ? ((x - a[0]) * ex + (z - a[1]) * ez) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = a[0] + ex * t, qz = a[1] + ez * t;
        const d2 = (x - qx) * (x - qx) + (z - qz) * (z - qz);
        if (d2 < best) best = d2;
      }
      return Math.sqrt(best);
    };
    const blocked = (x, z) => {
      const feet = isl.sampleTerrain(x, z);
      for (const lv of c.levels) {
        if (lv.y >= feet && lv.y <= feet + H && polyDist(lv.poly, x, z) < PR) return true;
      }
      return false;
    };
    // March in from 40 m to find the stop point.
    let stop = null, prev = 40;
    for (let t = 40; t > 0.2; t -= 0.1) {
      if (blocked(c.x + dx * t, c.z + dz * t)) { stop = t; break; }
      prev = t;
    }
    if (stop === null) return { error: 'no stop' };
    for (let it = 0; it < 10; it++) {
      const mid = (prev + stop) / 2;
      if (blocked(c.x + dx * mid, c.z + dz * mid)) stop = mid; else prev = mid;
    }
    const px = c.x + dx * stop, pz = c.z + dz * stop;
    const feet = isl.sampleTerrain(px, pz);
    const yaw = Math.atan2(-(c.x - px), -(c.z - pz));

    const cam = new THREE.PerspectiveCamera(72, 1.5, 0.1, 20000);
    cam.rotation.order = 'YXZ';
    cam.position.set(px, feet + 1.7, pz);
    cam.rotation.set(0, yaw, 0);
    cam.updateProjectionMatrix();

    // Active hitbox cross-sections at their real heights.
    let lines = 0;
    for (const lv of c.levels) {
      if (lv.y < feet - 0.05 || lv.y > feet + H + 0.05) continue;
      const pts = lv.poly.map((p) => new THREE.Vector3(p[0], lv.y, p[1]));
      const loop = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0xff2020, depthTest: false })
      );
      loop.renderOrder = 999;
      isl.scene.add(loop);
      lines++;
    }
    isl.renderer.render(isl.scene, cam);
    const urlEye = isl.renderer.domElement.toDataURL('image/png');

    // Top-down: near-ground cross-sections only, at their real heights.
    const top = new THREE.PerspectiveCamera(55, 1.5, 0.1, 20000);
    top.position.set(c.x, feet + 55, c.z + 0.1);
    top.lookAt(c.x, feet, c.z);
    top.updateProjectionMatrix();
    isl.renderer.render(isl.scene, top);
    const urlTop = isl.renderer.domElement.toDataURL('image/png');

    return {
      idx, x: +c.x.toFixed(1), z: +c.z.toFixed(1), stop: +stop.toFixed(2), feet: +feet.toFixed(1),
      levels: c.levels.length, active: lines, urlEye, urlTop,
    };
  }, idx, angle);

  if (out.error) { console.error(out.error); process.exit(1); }
  fs.writeFileSync(`${OUT}\\${tag}_eye.png`, Buffer.from(out.urlEye.split(',')[1], 'base64'));
  fs.writeFileSync(`${OUT}\\${tag}_top.png`, Buffer.from(out.urlTop.split(',')[1], 'base64'));
  delete out.urlEye; delete out.urlTop;
  console.log(JSON.stringify(out));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
