const fs = require('fs');
const path = require('path');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const OUT = 'C:\\Users\\Osman\\Documents\\deepseek-harness\\default-workspace\\qwen4-local\\test_qwen_proj';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.logPositions', { timeout: 60000 });

  const out = await page.evaluate(async () => {
    const THREE = await import('three');
    const isl = window.__island;
    const meshes = [];
    isl.scene.traverse((o) => { if (o.isInstancedMesh && o.count > 0) meshes.push(o); });
    const logMesh = meshes.find((m) => m.count === isl.logCount);
    const brMesh = meshes.find((m) => m.count === isl.branchCount);
    // hide everything else so the silhouette is unambiguous
    const hidden = [];
    isl.scene.traverse((o) => {
      if (o.isMesh && !o.isInstancedMesh && o.visible) { o.visible = false; hidden.push(o); }
      if (o.isInstancedMesh && o !== logMesh) { o.visible = false; hidden.push(o); }
    });
    brMesh.visible = false;
    const red = new THREE.MeshBasicMaterial({ color: 0xff0000, side: THREE.DoubleSide });
    logMesh.material = red;

    const L = isl.logPositions;
    let best = null;
    for (const p of L) { if (p.len >= 9 && p.girth >= 1.5) { best = p; break; } }
    if (!best) best = L[0];

    // transform the geometry extremes through this instance's matrix
    const m = new THREE.Matrix4();
    logMesh.getMatrixAt(0, m);
    // find the instance whose matrix matches best's position
    let idx = -1;
    const tmpM = new THREE.Matrix4();
    for (let i = 0; i < logMesh.count; i++) {
      logMesh.getMatrixAt(i, tmpM);
      const x = tmpM.elements[12], y = tmpM.elements[13], z = tmpM.elements[14];
      if (Math.abs(x - best.x) < 1e-6 && Math.abs(z - best.z) < 1e-6) { idx = i; break; }
    }
    let info = null;
    if (idx >= 0) {
      logMesh.getMatrixAt(idx, m);
      const g = logMesh.geometry.attributes.position;
      let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, minZ = 1e9, maxZ = -1e9;
      let rmin = 1e9, rmax = -1e9;
      const v = new THREE.Vector3();
      for (let j = 0; j < g.count; j++) {
        v.set(g.getX(j), g.getY(j), g.getZ(j)).applyMatrix4(m);
        minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
        minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
        minZ = Math.min(minZ, v.z); maxZ = Math.max(maxZ, v.z);
        const dxz = Math.hypot(v.x - best.x, v.z - best.z);
        rmin = Math.min(rmin, dxz); rmax = Math.max(rmax, dxz);
      }
      info = {
        idx,
        worldSize: [+(maxX - minX).toFixed(2), +(maxY - minY).toFixed(2), +(maxZ - minZ).toFixed(2)],
        rmin: +rmin.toFixed(2), rmax: +rmax.toFixed(2),
        len: best.len, girth: +best.girth.toFixed(2),
      };
    }

    const render = (cam) => { isl.renderer.render(isl.scene, cam); return isl.renderer.domElement.toDataURL('image/png'); };
    const cam = new THREE.PerspectiveCamera(70, 1.6, 0.1, 20000);
    cam.position.set(best.x + 7, best.y + 2.5, best.z + 7);
    cam.lookAt(best.x, best.y + 0.5, best.z);
    cam.updateProjectionMatrix();
    const url1 = render(cam);
    const cam2 = new THREE.PerspectiveCamera(70, 1.6, 0.1, 20000);
    cam2.position.set(best.x + 6, best.y + 14, best.z + 6);
    cam2.lookAt(best.x, best.y, best.z);
    cam2.updateProjectionMatrix();
    const url2 = render(cam2);

    logMesh.material = red;
    return { info, url1, url2 };
  });

  fs.writeFileSync(path.join(OUT, 'dbg', 'solo_side.png'), Buffer.from(out.url1.split(',')[1], 'base64'));
  fs.writeFileSync(path.join(OUT, 'dbg', 'solo_top.png'), Buffer.from(out.url2.split(',')[1], 'base64'));
  console.log(JSON.stringify({ info: out.info }));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });