// Temporary diagnostic: what slopes does the island actually offer?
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
  await page.waitForFunction('window.__island', { timeout: 30000 });
  const out = await page.evaluate(() => {
    const isl = window.__island;
    const CELL = 3;
    const h = (x, z) => isl.sampleTerrain(x, z);
    const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, 1], [-1, -1], [1, -1], [-1, 1]];
    const stats = { maxD: 0, maxDAt: null, countFlat: 0, countClear: 0, samples: [] };
    for (let ox = -160; ox <= 160; ox += 4) {
      for (let oz = -160; oz <= 160; oz += 4) {
        const cx = ox * CELL + CELL / 2, cz = oz * CELL + CELL / 2;
        if (h(cx, cz) < 0.6) continue; // not shoreline-adjacent guess
        let flat = true;
        let mn = Infinity, mx = -Infinity;
        for (let a = 0; a <= 2; a++) for (let b = 0; b <= 2; b++) {
          const hh = h(cx - 1.5 + a * 1.5, cz - 1.5 + b * 1.5);
          mn = Math.min(mn, hh); mx = Math.max(mx, hh);
        }
        if (mx - mn > 0.4) flat = false;
        let clear = true;
        for (const tr of isl.trees) if (tr.state === 'alive' && Math.hypot(tr.col.x - cx, tr.col.z - cz) < 9) { clear = false; break; }
        for (const bo of isl.boulderPositions) if (Math.hypot(bo.x - cx, bo.z - cz) < 9) { clear = false; break; }
        if (flat) stats.countFlat++;
        if (flat && clear) stats.countClear++;
        // best drop over 4 m in any direction from this cell
        for (const [dx, dz] of DIRS) {
          const D = h(cx, cz) - h(cx + dx * 4, cz + dz * 4);
          let rises = 0;
          for (let u = 1; u < 4; u++) if (h(cx + dx * u, cz + dz * u) > h(cx + dx * (u - 1), cz + dz * (u - 1)) + 0.05) rises++;
          if (D > stats.maxD) stats.maxD = D;
          if (D > 1.2 && rises === 0 && flat && clear) {
            stats.samples.push({ D: +D.toFixed(2), rises, dir: [dx, dz], X: ox * CELL, Z: oz * CELL });
            if (stats.samples.length > 12) stats.samples.length = 12;
          }
        }
      }
    }
    return stats;
  });
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });