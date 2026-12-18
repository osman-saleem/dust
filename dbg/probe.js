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
    const st = isl.sampleTerrain;
    const along = (z) => {
      const out = [];
      for (let x = -420; x <= 420; x += 30) out.push(+st(x, z).toFixed(2));
      return out;
    };
    const z0 = along(0), z4 = along(4), zm4 = along(-4);
    let maxDiff = 0, diffAt = null;
    for (let i = 0; i < z0.length; i++) {
      const d = Math.max(Math.abs(z0[i] - z4[i]), Math.abs(z0[i] - zm4[i]));
      if (d > maxDiff) { maxDiff = d; diffAt = -420 + i * 30; }
    }
    // Also scan the raw vertex rows for a discontinuity at row z=0.
    const pos = isl.terrain.geometry.attributes.position;
    let rowMax = 0;
    for (let ix = 0; ix <= 320; ix++) {
      const a = pos.getY(ix * 321 + 160);      // row z=0
      const b = pos.getY(ix * 321 + 159);      // row just above
      const c = pos.getY(ix * 321 + 161);      // row just below
      const d = Math.max(Math.abs(a - b), Math.abs(a - c));
      if (d > rowMax) rowMax = d;
    }
    return { z0, z4, zm4, maxDiff, diffAt, rowMax };
  });

  const shot = await page.evaluate(async () => {
    const THREE = await import('three');
    const isl = window.__island;
    isl.scene.fog = null;
    const cam = new THREE.PerspectiveCamera(55, 1, 0.1, 4000);
    cam.position.set(250, 800, 250);
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix();
    isl.renderer.render(isl.scene, cam);
    return isl.renderer.domElement.toDataURL('image/png');
  });
  fs.writeFileSync(OUT + '\\dbg\\shot_offset.png', Buffer.from(shot.split(',')[1], 'base64'));

  console.log(JSON.stringify(probe, null, 1));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });