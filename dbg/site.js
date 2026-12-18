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
  await page.waitForFunction('window.__island && window.__island.terrain', { timeout: 120000, polling: 500 });

  const res = await page.evaluate(() => {
    const isl = window.__island;
    const T = isl.cabin;
    const st = isl.sampleTerrain;
    const spawn = [T.x - 24, T.z]; // fallback site => cabin placed at SPAWN + (24, 0)
    const out = {
      cabin: { x: T.x, z: T.z, cs: T.cs, sn: T.sn, plat: T.plat },
      fallbackSuspected: Math.abs(T.sn) < 1e-6 && Math.abs(T.cs - 1) < 1e-6,
      spawnGuess: spawn,
      spawnH: +st(spawn[0], spawn[1]).toFixed(2),
      lowPass: 0, gradPass: 0, scored: 0, steps: [],
    };
    for (let r = 24; r <= 96; r += 12) {
      for (let i = 0; i < 32; i++) {
        const a = (i / 32) * Math.PI * 2;
        const cx = spawn[0] + Math.cos(a) * r, cz = spawn[1] + Math.sin(a) * r;
        const h = st(cx, cz);
        if (h < 12) { out.lowPass++; continue; }
        const e = 4;
        const gx = (st(cx + e, cz) - st(cx - e, cz)) / (2 * e);
        const gz = (st(cx, cz + e) - st(cx, cz - e)) / (2 * e);
        const g = Math.hypot(gx, gz);
        if (g > 1.2) { out.gradPass++; continue; }
        out.scored++;
        const yawS = Math.atan2(gx, gz);
        const csS = Math.cos(yawS), snS = Math.sin(yawS);
        let maxS = -Infinity, minS = Infinity;
        for (let ix = -9; ix <= 9; ix++) {
          for (let iz = -8; iz <= 8; iz++) {
            const lx = ix * 0.75, lz = iz * 0.75;
            const v = st(cx + lx * csS + lz * snS, cz - lx * snS + lz * csS);
            maxS = Math.max(maxS, v); minS = Math.min(minS, v);
          }
        }
        const step = (maxS + 0.35) + 0.06 - st(cx - snS * 7, cz - csS * 7);
        out.steps.push({ r, h: +h.toFixed(1), g: +g.toFixed(2), maxS: +maxS.toFixed(1), minS: +minS.toFixed(1), flat: +(maxS - minS).toFixed(2), step: +step.toFixed(2) });
      }
    }
    out.steps.sort((a, b) => a.step - b.step);
    out.best5 = out.steps.slice(0, 5);
    out.stepStats = out.steps.length ? { min: out.steps[0].step, median: out.steps[Math.floor(out.steps.length / 2)].step, max: out.steps[out.steps.length - 1].step } : null;
    return out;
  });

  console.log(JSON.stringify(res, null, 2));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
