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
  await page.waitForFunction('window.__island && window.__island.logPositions', { timeout: 60000 });

  const out = await page.evaluate(async () => {
    const THREE = await import('three');
    const isl = window.__island;
    const stats = (L, vRad) => {
      let buried = 0, sliver = 0, exposed = 0;
      let min = Infinity;
      for (const p of L) {
        const g = isl.sampleTerrain(p.x, p.z);
        const e = p.y + vRad * p.girth - g;
        min = Math.min(min, e);
        if (e < 0) buried++;
        else if (e < 0.2) sliver++;
        else exposed++;
      }
      return { n: L.length, buried, sliver, exposed, minExp: +min.toFixed(2) };
    };
    return { logs: stats(isl.logPositions, 0.42), branches: stats(isl.branchPositions, 0.1) };
  });
  console.log(JSON.stringify(out));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });