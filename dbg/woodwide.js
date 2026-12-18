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
    const L = isl.logPositions;
    let best = null;
    for (const p of L) { if (p.len >= 9 && p.girth >= 1.5) { best = p; break; } }
    if (!best) best = L[0];
    const render = (cam) => { isl.renderer.render(isl.scene, cam); return isl.renderer.domElement.toDataURL('image/png'); };
    const cam = new THREE.PerspectiveCamera(70, 1.6, 0.1, 20000);
    cam.position.set(best.x + 30, best.y + 5, best.z + 30);
    cam.lookAt(best.x, best.y + 1, best.z);
    cam.updateProjectionMatrix();
    const url1 = render(cam);
    // ground-level eye height a few meters away to see logs + branches together
    const cam2 = new THREE.PerspectiveCamera(70, 1.6, 0.1, 20000);
    const gy = isl.sampleTerrain(best.x + 12, best.z + 12) + 1.7;
    cam2.position.set(best.x + 12, gy, best.z + 12);
    cam2.lookAt(best.x, best.y + 0.5, best.z);
    cam2.updateProjectionMatrix();
    const url2 = render(cam2);
    return { url1, url2 };
  });

  fs.writeFileSync(path.join(OUT, 'dbg', 'woodwide.png'), Buffer.from(out.url1.split(',')[1], 'base64'));
  fs.writeFileSync(path.join(OUT, 'dbg', 'woodground.png'), Buffer.from(out.url2.split(',')[1], 'base64'));
  console.log('ok');
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });