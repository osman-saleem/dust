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
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.treePositions', { timeout: 60000 });
  const out = await page.evaluate(() => {
    const isl = window.__island;
    const B = isl.boulderPositions || [];
    return {
      treeCount: isl.treeCount,
      boulderCount: isl.boulderCount,
      sample: B.slice(0, 3),
      keys: Object.keys(isl),
    };
  });
  console.log(JSON.stringify(out));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });