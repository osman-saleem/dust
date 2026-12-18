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
  await page.waitForFunction('window.__island && window.__island.boulderPositions', { timeout: 60000 });

  const out = await page.evaluate(async () => {
    const THREE = await import('three');
    const isl = window.__island;
    const meshes = [];
    isl.scene.traverse((o) => { if (o.isInstancedMesh && o.count > 0) meshes.push(o); });

    const report = meshes.map((m, mi) => {
      const pos = m.geometry.attributes.position;
      const key = (i) => {
        const x = Math.round(pos.getX(i) * 2000) / 2000;
        const y = Math.round(pos.getY(i) * 2000) / 2000;
        const z = Math.round(pos.getZ(i) * 2000) / 2000;
        return x + ',' + y + ',' + z;
      };
      const edges = new Map();
      for (let t = 0; t < pos.count; t += 3) {
        const a = key(t), b = key(t + 1), c = key(t + 2);
        const e = [[a, b], [b, c], [c, a]];
        for (const [p, q] of e) {
          const k = p < q ? p + '|' + q : q + '|' + p;
          edges.set(k, (edges.get(k) || 0) + 1);
        }
      }
      let bad = 0;
      for (const n of edges.values()) if (n !== 2) bad++;
      return { mesh: mi, tris: pos.count / 3, uniqueEdges: edges.size, badEdges: bad, instances: m.count };
    });

    // Close-up of the first boulder to eyeball the facets.
    const B = isl.boulderPositions[0];
    const cam = new THREE.PerspectiveCamera(60, 1.6, 0.1, 20000);
    cam.position.set(B.x + 14, isl.sampleTerrain(B.x + 14, B.z + 14) + 2.0, B.z + 14);
    cam.lookAt(B.x, B.y + 6, B.z);
    cam.updateProjectionMatrix();
    isl.renderer.render(isl.scene, cam);
    const url = isl.renderer.domElement.toDataURL('image/png');
    return { report, boulderCount: isl.boulderCount, treeCount: isl.treeCount, url };
  });

  fs.writeFileSync(OUT + '\\preview_rock.png', Buffer.from(out.url.split(',')[1], 'base64'));
  delete out.url;
  console.log(JSON.stringify(out));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });