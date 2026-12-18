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
    const savedFog = isl.scene.fog;
    isl.scene.fog = null;

    const mkTop = () => {
      const cam = new THREE.OrthographicCamera(-440, 440, 440, -440, 1, 3000);
      cam.position.set(0, 1200, 0);
      cam.up.set(0, 0, -1);
      cam.lookAt(0, 0, 0);
      cam.updateProjectionMatrix();
      return cam;
    };
    const grab = () => isl.renderer.domElement.toDataURL('image/png');

    const out = {};

    // A: top-down, water visible (baseline)
    isl.renderer.render(isl.scene, mkTop());
    out.A_water = grab();

    // B: top-down, water hidden
    isl.water.visible = false;
    isl.renderer.render(isl.scene, mkTop());
    out.B_no_water = grab();
    isl.water.visible = true;

    // C: same ortho but terrain hidden (water only)
    isl.terrain.visible = false;
    isl.renderer.render(isl.scene, mkTop());
    out.C_water_only = grab();
    isl.terrain.visible = true;

    // D: perspective looking straight down (no ortho projection)
    isl.scene.fog = null;
    const persp = new THREE.PerspectiveCamera(60, 1, 0.1, 4000);
    persp.position.set(0, 1100, 0.001);
    persp.lookAt(0, 0, 0);
    persp.updateProjectionMatrix();
    isl.renderer.render(isl.scene, persp);
    out.D_persp_down = grab();

    isl.scene.fog = savedFog;
    return out;
  });

  for (const [k, v] of Object.entries(shots)) {
    fs.writeFileSync(OUT + '\\dbg\\shot_' + k + '.png', Buffer.from(v.split(',')[1], 'base64'));
  }
  console.log('saved', Object.keys(shots).join(', '));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });