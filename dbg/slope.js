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
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__island && window.__island.terrain', { timeout: 30000 });

  const out = await page.evaluate(() => {
    const pos = window.__island.terrain.geometry.attributes.position;
    const nrm = window.__island.terrain.geometry.attributes.normal;
    // Slope histogram over land vertices (h > 0). slope = |grad h| = tan(angle),
    // so 0.6 is a 60% grade (~31 deg) and 1.6 is ~58 deg.
    const edges = [0.2, 0.4, 0.6, 0.8, 1.0, 1.2, 1.6, 2.0, 3.0];
    const hist = new Array(edges.length + 1).fill(0);
    let land = 0, max = 0;
    for (let i = 0; i < pos.count; i++) {
      const h = pos.getY(i);
      if (h <= 0) continue;
      land++;
      const ny = Math.max(nrm.getY(i), 1e-4);
      const s = Math.sqrt(Math.max(0, 1 / (ny * ny) - 1));
      max = Math.max(max, s);
      let b = 0;
      while (b < edges.length && s >= edges[b]) b++;
      hist[b]++;
    }
    // hist[b] bins vertices with edges[b-1] <= s < edges[b], so vertices at
    // or above edges[i] are the ones binned into b > i:
    const ge = (i) => hist.slice(i + 1).reduce((a, b) => a + b, 0);
    return {
      land,
      maxSlope: +max.toFixed(2),
      pct: edges.map((e, i) => `>=${e}:${(100 * ge(i) / land).toFixed(1)}%`).join('  '),
    };
  });
  console.log(JSON.stringify(out));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });