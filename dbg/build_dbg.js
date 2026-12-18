// Debug helper: rebuild at a fixed site and dump, for each failing wall,
// which existing pieces it is reported to overlap and why.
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
  page.on('pageerror', (e) => console.log('PAGEERROR', String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 30000 });

  const out = await page.evaluate(() => {
    // Copy of the game's separating-axis test, so the dump can say exactly
    // which piece-pair penetrates and by how much.
    const polysOverlap = (A, B) => {
      const EPS = 1e-3;
      let minPen = Infinity;
      for (const poly of [A, B]) {
        for (let k = 0; k < poly.length; k++) {
          const a = poly[k], b2 = poly[(k + 1) % poly.length];
          const ex = b2[0] - a[0], ez = b2[1] - a[1];
          const nl = Math.hypot(ex, ez) || 1;
          const nx = ez / nl, nz = -ex / nl;
          let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
          for (const p of A) { const d = p[0] * nx + p[1] * nz; if (d < minA) minA = d; if (d > maxA) maxA = d; }
          for (const p of B) { const d = p[0] * nx + p[1] * nz; if (d < minB) minB = d; if (d > maxB) maxB = d; }
          if (maxA < minB - EPS || maxB < minA - EPS) return false;
          minPen = Math.min(minPen, Math.min(maxA, maxB) - Math.max(minA, minB));
        }
      }
      return minPen > EPS;
    };
    const isl = window.__island;
    const b = isl.build;
    b.enterBuild();
    const I = 112, J = -152;
    const slots = [
      { type: 'foundation_sq', i: I,     j: J },
      { type: 'foundation_sq', i: I + 1, j: J },
      { type: 'foundation_sq', i: I,     j: J + 1 },
      { type: 'foundation_sq', i: I + 1, j: J + 1 },
      { type: 'foundation_tri', i: I - 1, j: J + 1, q: 3 },
      { type: 'wall_doorway', i: I,     j: J,     e: 0 },
      { type: 'wall',        i: I,     j: J,     e: 3 },
      { type: 'wall_window', i: I + 1, j: J,     e: 1 },
      { type: 'stairs',      i: I + 1, j: J,     e: 0 },
      { type: 'wall',        i: I + 1, j: J + 1, e: 1 },
      { type: 'wall',        i: I + 1, j: J + 1, e: 2 },
      { type: 'wall',        i: I,     j: J + 1, e: 2 },
      { type: 'wall',        i: I,     j: J + 1, e: 3 },
      { type: 'wall',        i: I - 1, j: J + 1, e: 3 },
      { type: 'floor_sq',    i: I,     j: J },
      { type: 'floor_sq',    i: I + 1, j: J },
      { type: 'floor_sq',    i: I,     j: J + 1 },
      { type: 'floor_sq',    i: I + 1, j: J + 1 },
      { type: 'floor_tri',   i: I - 1, j: J + 1, q: 0 },
    ];
    isl.warp((I + 6) * 3, (J + 6) * 3 + 45);
    const log = [];
    for (const sl of slots) {
      const r = b.placeAt(sl.type, sl);
      if (r.ok) continue;
      const v = b.validate(sl);
      const entry = { slot: sl, commitReason: r.reason, validateReason: v.reason, suspects: [] };
      if (v.d) {
        for (const p of b.pieces) {
          const vOver = !(v.d.maxY <= p.minY + 1e-3 || v.d.minY >= p.maxY - 1e-3);
          if (!vOver) continue;
          entry.suspects.push({
            type: p.type, i: p.i, j: p.j, q: p.q, e: p.e,
            minY: p.minY, maxY: p.maxY,
            polyOverlap: polysOverlap(v.d.poly, p.poly),
          });
        }
      }
      log.push(entry);
    }
    return { level: b.level, count: b.count(), log };
  });

  console.log(JSON.stringify(out, null, 1));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });