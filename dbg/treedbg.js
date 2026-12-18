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
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.terrain', { timeout: 60000 });
  const out = await page.evaluate(() => {
    const isl = window.__island;
    return { treeCount: isl.treeCount, treeDebug: isl.treeDebug };
  });
  console.log(JSON.stringify(out), 'loadMs=' + (Date.now() - t0));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });