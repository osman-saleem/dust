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
  await page.goto(URL, { waitUntil: 'networkidle0', timeout: 60000 });
  await page.waitForFunction('window.__island && window.__island.terrain', { timeout: 30000 });

  // Kill the rAF loop so our manual render stays on screen.
  await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
  await page.waitForFunction('window.__rafStopped = true', { timeout: 1000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, 200));

  await page.evaluate(async () => {
    const THREE = await import('three');
    const isl = window.__island;
    window.__rafStopped = true;
    isl.scene.fog = null;
    const cam = new THREE.OrthographicCamera(-440, 440, 440, -440, 1, 3000);
    cam.position.set(0, 1200, 0);
    cam.up.set(0, 0, -1);
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix();
    isl.renderer.render(isl.scene, cam);
  });
  await page.screenshot({ path: OUT + '\\dbg\\page_shot.png' });
  console.log('saved page_shot');
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });