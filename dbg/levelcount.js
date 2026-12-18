const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.colliders', { timeout: 60000 });
  const loadMs = Date.now() - t0;
  const out = await page.evaluate(() => {
    const isl = window.__island;
    const rocks = isl.colliders.filter((c) => c.t === 3);
    const logs = isl.colliders.filter((c) => c.t === 2);
    let levels = 0, verts = 0, maxLevels = 0;
    for (const c of rocks) {
      levels += c.levels.length;
      maxLevels = Math.max(maxLevels, c.levels.length);
      for (const l of c.levels) verts += l.poly.length;
    }
    let logVerts = 0;
    for (const c of logs) logVerts += c.poly.length;
    return {
      rocks: rocks.length, levels, avgLevels: +(levels / rocks.length).toFixed(1), maxLevels, rockVerts: verts,
      logs: logs.length, logVerts,
      heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
    };
  });
  console.log(JSON.stringify({ loadMs, ...out }, null, 1));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
