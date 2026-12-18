const fs = require('fs');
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

    // Watertightness of the two wood geos.
    const meshes = [];
    isl.scene.traverse((o) => { if (o.isInstancedMesh && o.count > 0) meshes.push(o); });
    const wood = meshes.filter((m) => m.count === isl.logCount || m.count === isl.branchCount);
    const report = wood.map((m) => {
      const pos = m.geometry.attributes.position;
      const idx = m.geometry.index;
      const triCount = idx ? idx.count / 3 : pos.count / 3;
      const key = (i) => {
        const v = idx ? idx.getX(i) : i;
        const x = Math.round(pos.getX(v) * 2000) / 2000;
        const y = Math.round(pos.getY(v) * 2000) / 2000;
        const z = Math.round(pos.getZ(v) * 2000) / 2000;
        return x + ',' + y + ',' + z;
      };
      const edges = new Map();
      for (let t = 0; t < triCount; t++) {
        const a = key(t * 3), b = key(t * 3 + 1), c = key(t * 3 + 2);
        for (const [p, q] of [[a, b], [b, c], [c, a]]) {
          const k = p < q ? p + '|' + q : q + '|' + p;
          edges.set(k, (edges.get(k) || 0) + 1);
        }
      }
      let bad = 0;
      for (const n of edges.values()) if (n !== 2) bad++;
      return { instances: m.count, tris: triCount, badEdges: bad };
    });

    // Ground-level shot beside the longest-looking log we can find.
    const L = isl.logPositions;
    let best = null;
    for (const p of L) {
      if (p.len >= 9 && p.girth >= 1.5) { best = p; break; }
    }
    if (!best) best = L[Math.floor(L.length / 2)];
    const cam = new THREE.PerspectiveCamera(70, 1.6, 0.1, 20000);
    cam.position.set(best.x + 7, isl.sampleTerrain(best.x + 7, best.z + 7) + 1.7, best.z + 7);
    cam.lookAt(best.x, best.y + 0.5, best.z);
    cam.updateProjectionMatrix();
    isl.renderer.render(isl.scene, cam);
    const url = isl.renderer.domElement.toDataURL('image/png');

    const cam2 = new THREE.PerspectiveCamera(70, 1.6, 0.1, 20000);
    cam2.position.set(best.x + 8, best.y + 9, best.z + 8);
    cam2.lookAt(best.x, best.y, best.z);
    cam2.updateProjectionMatrix();
    isl.renderer.render(isl.scene, cam2);
    const url2 = isl.renderer.domElement.toDataURL('image/png');
    return {
      shot: { len: best.len, girth: +best.girth.toFixed(2), x: best.x, y: +best.y.toFixed(1), z: best.z },
      report, woodDiag: isl.woodDiag, logCount: isl.logCount, branchCount: isl.branchCount, url, url2,
    };
  });

  fs.writeFileSync(OUT + '\\preview_wood.png', Buffer.from(out.url.split(',')[1], 'base64'));
  fs.writeFileSync(OUT + '\\preview_wood2.png', Buffer.from(out.url2.split(',')[1], 'base64'));
  delete out.url;
  delete out.url2;
  console.log(JSON.stringify(out));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });