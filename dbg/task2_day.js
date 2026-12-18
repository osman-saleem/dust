// Task 2 probe: one full day/night cycle is 600 s (5 min day + 5 min night).
// Run: node dbg/task2_day.js   (expects http://localhost:8021 already serving)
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
  await page.setViewport({ width: 900, height: 620 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.terrain', { timeout: 60000 });

  const r = await page.evaluate(async () => {
    const isl = window.__island;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const res = {};

    res.dayLength = isl.dayLength;

    // Measure the cycle rate over 3 s of wall-clock time: expected 3/600.
    const t0 = isl.timeOfDay;
    const w0 = performance.now();
    await sleep(3000);
    res.rate = (isl.timeOfDay - t0) / ((performance.now() - w0) / 1000);

    // The mapping must survive: noon sky bright, midnight sky dark.
    const lum = () => {
      const c = isl.scene.background;
      return c ? 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b : -1;
    };
    isl.setDayTime(0.25); await sleep(350);
    const noon = lum();
    isl.setDayTime(0.75); await sleep(350);
    const midnight = lum();
    res.noonLum = +noon.toFixed(3);
    res.midnightLum = +midnight.toFixed(3);
    isl.setDayTime(0.30); // restore morning light
    return res;
  });

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));

  const checks = [
    ['full cycle length is 600 s (5 min day + 5 min night)', r.dayLength === 600],
    ['timeOfDay advances at ~1/600 per second', r.rate > 0.001 && r.rate < 0.0025],
    ['noon sky is bright and midnight sky is dark', r.noonLum > 0.3 && r.midnightLum < 0.15],
    ['no page errors', errs.length === 0],
  ];
  let pass = true;
  for (const [name, ok] of checks) {
    console.log((ok ? 'PASS' : 'FAIL') + '  ' + name);
    if (!ok) pass = false;
  }
  console.log(pass ? 'ALL PASS' : 'FAIL');
  await browser.close();
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });