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

  const shots = await page.evaluate(async () => {
    const THREE = await import('three');
    const isl = window.__island;
    isl.scene.fog = null;
    const orig = isl.terrain.material;

    const mkTop = () => {
      const cam = new THREE.OrthographicCamera(-300, 300, 300, -300, 1, 3000);
      cam.position.set(0, 1200, 0);
      cam.up.set(0, 0, -1);
      cam.lookAt(0, 0, 0);
      cam.updateProjectionMatrix();
      return cam;
    };

    const out = {};
    const cam = mkTop();

    isl.terrain.material = new THREE.MeshBasicMaterial({ vertexColors: true });
    isl.renderer.render(isl.scene, cam);
    out.basic = isl.renderer.domElement.toDataURL('image/png');

    isl.terrain.material = new THREE.MeshNormalMaterial({ flatShading: true });
    isl.renderer.render(isl.scene, cam);
    out.normal = isl.renderer.domElement.toDataURL('image/png');

    isl.terrain.material = orig;
    isl.renderer.render(isl.scene, cam);
    out.shaded = isl.renderer.domElement.toDataURL('image/png');

    return out;
  });

  for (const [k, v] of Object.entries(shots)) {
    fs.writeFileSync(OUT + '\\dbg\\iso_' + k + '.png', Buffer.from(v.split(',')[1], 'base64'));
  }
  console.log('saved', Object.keys(shots).join(', '));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });