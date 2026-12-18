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
    const red = new THREE.MeshBasicMaterial({ color: 0xff0000 });
    const blue = new THREE.MeshBasicMaterial({ color: 0x0000ff });
    const oldLog = logMesh.material, oldBr = brMesh.material;
    logMesh.material = red;
    brMesh.material = blue;

    const L = isl.logPositions;
    let best = null;
    for (const p of L) { if (p.len >= 9 && p.girth >= 1.5) { best = p; break; } }
    if (!best) best = L[0];

    const render = (cam) => {
      isl.renderer.render(isl.scene, cam);
      return isl.renderer.domElement.toDataURL('image/png');
    };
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

    logMesh.material = oldLog;
    brMesh.material = oldBr;
    return { shot: { len: +best.len.toFixed(2), girth: +best.girth.toFixed(2) }, url1, url2 };
  });

  fs.writeFileSync(path.join(OUT, 'dbg', 'red_logs_side.png'), Buffer.from(out.url1.split(',')[1], 'base64'));
  fs.writeFileSync(path.join(OUT, 'dbg', 'red_logs_top.png'), Buffer.from(out.url2.split(',')[1], 'base64'));
  console.log(JSON.stringify({ shot: out.shot }));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });