const fs = require('fs');
const path = require('path');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const OUT = path.join(__dirname, '..');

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
    const render = (cam) => { isl.renderer.render(isl.scene, cam); return isl.renderer.domElement.toDataURL('image/png'); };

    // aerial over the centroid of all wood
    let cx = 0, cz = 0;
    for (const p of isl.logPositions) { cx += p.x; cz += p.z; }
    cx /= isl.logPositions.length; cz /= isl.logPositions.length;
    const camA = new THREE.PerspectiveCamera(60, 1.6, 0.1, 20000);
    camA.position.set(cx + 260, 320, cz + 260);
    camA.lookAt(cx, isl.sampleTerrain(cx, cz), cz);
    camA.updateProjectionMatrix();
    const urlA = render(camA);

    // eye height among branches
    const b = isl.branchPositions[40];
    const gy = isl.sampleTerrain(b.x + 10, b.z) + 1.7;
    const camB = new THREE.PerspectiveCamera(70, 1.6, 0.1, 20000);
    camB.position.set(b.x + 10, gy, b.z);
    camB.lookAt(b.x, b.y + 0.6, b.z);
    camB.updateProjectionMatrix();
    const urlB = render(camB);
    return { urlA, urlB, cx, cz };
  });

  fs.writeFileSync(path.join(OUT, 'dbg', 'wood_aerial.png'), Buffer.from(out.urlA.split(',')[1], 'base64'));
  fs.writeFileSync(path.join(OUT, 'dbg', 'wood_forest.png'), Buffer.from(out.urlB.split(',')[1], 'base64'));
  console.log('ok', out.cx.toFixed(0), out.cz.toFixed(0));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });