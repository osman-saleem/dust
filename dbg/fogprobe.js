const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__island && window.__island.terrain', { timeout: 30000 });

  const out = await page.evaluate(async () => {
    const THREE = await import('three');
    const isl = window.__island;
    // Camera high over open water away from the island. Rows below centre
    // map to water distance d = 300 / tan((v - 0.5) * 72 deg):
    //   v=0.524 -> ~10 km (deep inside the fog far plane, capped region)
    //   v=0.513 -> ~19 km (water plane edge)
    //   v=0.700 -> ~1.2 km (near water, fog barely active)
    const cam = new THREE.PerspectiveCamera(72, 1.6, 0.1, 20000);
    cam.position.set(6000, 300, 0);
    cam.lookAt(26000, 300, 0);
    isl.renderer.render(isl.scene, cam);

    const c = document.createElement('canvas');
    c.width = isl.renderer.domElement.width;
    c.height = isl.renderer.domElement.height;
    c.getContext('2d').drawImage(isl.renderer.domElement, 0, 0);
    const px = (u, v) => {
      const d = c.getContext('2d').getImageData(Math.floor(c.width * u), Math.floor(c.height * v), 1, 1).data;
      return [d[0], d[1], d[2]];
    };
    const rows = [0.524, 0.513, 0.7].map((v) => ({ v, rgb: px(0.5, v) }));
    return { rows };
  });
  console.log(JSON.stringify(out));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });