// Screenshot the first-person axe viewmodel at the reference's framing:
// viewport 1463x704 CSS at DPR 2 => 2926x1408 px, same as correct-axe.jpeg
// (aspect 2.078, vertical FOV 72).  Morning light + look-up matches the ref.
// Usage: node dbg/axe_probe.js [out.png] [--swing]
const puppeteer = require('./virtual_input');
const path = require('path');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8022/index.html';
const out = process.argv[2] || path.join(__dirname, 'axe_now.png');
const swing = process.argv.includes('--swing');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1463, height: 704, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 30000 });
  await sleep(300);
  await page.mouse.click(731, 352); // dismiss the start overlay
  await sleep(300);
  const argVal = (name, dflt) => {
    const hit = process.argv.find((a) => a.startsWith('--' + name + '='));
    return hit ? Number(hit.split('=')[1]) : dflt;
  };
  const pitch = argVal('pitch', 0.9), yaw = argVal('yaw', 0);
  await page.evaluate((p, y) => {
    const isl = window.__island;
    isl.setDayTime(0.30);
    isl.setPitch(p);
    isl.setYaw(y);
  }, pitch, yaw);
  await sleep(900); // let the raise-into-view animation settle
  if (swing) { await page.evaluate(() => window.__island.swing()); await sleep(220); }
  await page.screenshot({ path: out });
  const info = await page.evaluate(() => {
    const isl = window.__island;
    const names = [];
    let meshes = 0;
    isl.camera.traverse((o) => { if (o.isMesh) { meshes++; names.push(o.userData.vmOrder + ':' + o.renderOrder); } });
    return { vm: isl.vm, aspect: isl.camera.aspect, fov: isl.camera.fov, meshes, names, w: window.innerWidth, h: window.innerHeight };
  });
  console.log(JSON.stringify(info));
  if (errors.length) console.log('PAGE ERRORS:\n' + errors.join('\n'));
  else console.log('no page errors');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
