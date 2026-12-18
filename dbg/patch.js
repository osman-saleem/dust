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
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(URL, { waitUntil: 'networkidle0', timeout: 60000 });
  await page.waitForFunction('window.__island && window.__island.terrain', { timeout: 30000 });

  const probe = await page.evaluate(() => {
    const isl = window.__island;
    // 2D height patch around the west coast step (world x -310..-250, z -8..+8).
    const rows = [];
    for (let z = 8; z >= -8; z -= 2) {
      const row = [];
      for (let x = -310; x <= -250; x += 5) row.push(+isl.sampleTerrain(x, z).toFixed(1));
      rows.push(row);
    }
    // Same via the raw mesh vertex data for row z=0 and neighbours.
    const pos = isl.terrain.geometry.attributes.position;
    const s = 321;
    const meshRows = [];
    for (const iy of [158, 159, 160, 161, 162]) {
      const row = [];
      for (let ix = 20; ix <= 36; ix += 2) row.push(+pos.getY(iy * s + ix).toFixed(1));
      meshRows.push(row);
    }
    return { patch: rows, meshRows, xs: Array.from({ length: 13 }, (_, i) => -310 + i * 5) };
  });

  // Wireframe render of the terrain only, top-down.
  const wire = await page.evaluate(async () => {
    const THREE = await import('three');
    const isl = window.__island;
    isl.scene.fog = null;
    isl.water.visible = false;
    isl.terrain.material = new THREE.MeshBasicMaterial({ color: 0x000000, wireframe: true });
    const cam = new THREE.OrthographicCamera(-440, 440, 440, -440, 1, 3000);
    cam.position.set(0, 1200, 0);
    cam.up.set(0, 0, -1);
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix();
    isl.renderer.render(isl.scene, cam);
    return isl.renderer.domElement.toDataURL('image/png');
  });
  fs.writeFileSync(OUT + '\\dbg\\wire_top.png', Buffer.from(wire.split(',')[1], 'base64'));

  console.log(JSON.stringify(probe));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });