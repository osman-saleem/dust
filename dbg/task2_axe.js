// Todo task 2 verification: the axe viewmodel matches correct-axe.jpeg —
// a chunky faceted wedge head with a pale bright cutting-edge flare, on a
// thick 8-sided wooden handle whose knob pokes out above the head.
// The viewmodel is a child of the camera, so its screen pose is fixed; the
// screenshots (rest, mid-chop) are the visual comparison against the ref.
//   - axe is the equipped viewmodel on startup
//   - the mesh is handle + head + bevel (3 meshes)
//   - no page errors
// Screenshots: task2_rest.png, task2_swing.png
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const OUT = 'C:\\Users\\Osman\\Documents\\deepseek-harness\\default-workspace\\qwen4-local\\test_qwen_proj\\dbg';

let failures = 0;
function check(name, cond) {
  console.log((cond ? 'PASS' : 'FAIL') + '  ' + name);
  if (!cond) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 30000 });
  await sleep(300);

  await page.mouse.click(640, 360); // start the game so the overlay hides
  await sleep(300);
  const info = await page.evaluate(() => {
    const isl = window.__island;
    isl.setDayTime(0.30); // the game's morning light, blue sky like the reference
    isl.setPitch(0.9); // look up so the sky frames the axe
    isl.setYaw(0);
    let meshes = 0;
    isl.scene.traverse((o) => {
      // camera > vmGroup > vmMesh(group) > handle/head/bevel
      if (o.isMesh && o.parent && o.parent.parent && o.parent.parent.parent === isl.camera) meshes++;
    });
    return { vm: isl.vm, meshes, overlay: getComputedStyle(document.getElementById('overlay') || document.body).display };
  });
  check('axe is the equipped viewmodel on startup', info.vm === 'axe');
  check('viewmodel builds handle + head + bevel (3 meshes)', info.meshes === 3);
  check('no page errors before screenshots', errors.length === 0);

  await sleep(600); // let the raise-into-view animation settle
  await page.screenshot({ path: OUT + '\\task2_rest.png' });

  await page.evaluate(() => window.__island.swing());
  await sleep(220); // mid-chop
  await page.screenshot({ path: OUT + '\\task2_swing.png' });

  check('no page errors overall', errors.length === 0);
  if (errors.length) console.log(errors.join('\n'));
  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})();