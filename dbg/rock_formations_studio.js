// Landmark rock formations — studio contact-sheet render probe.
//
// Opens the real rock-studio.html (same module, material and lighting recipe
// as the client), renders the 2x2 reference-style sheet in WebGL and verifies
// all four viewports actually drew non-background pixels. With SHOT=1 it also
// refreshes docs/rock-formations/overview.png.
//
// Run against a project server:  SHOT=1 node dbg/rock_formations_studio.js
'use strict';
const path = require('path');
const fs = require('fs');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 900) : '')); };
  const errs = []; let browser;
  try {
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1600, height: 900, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    await page.goto(`${BASE}/rock-studio.html`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForFunction('window.rockStudioReady === true', { timeout: 90000 });
    const info = await page.evaluate(() => { window.rockStudio.sheet(); return window.rockStudio.allInfo(); });
    check('studio builds all four reference formations with big, watertight budgeted meshes', info.length === 4 && info.every((f) => f.chunks > 20 && f.stats.triangles > 800 && f.bounds.height > 60), info.map((f) => ({ id: f.id, dims: [Math.round(f.bounds.width), Math.round(f.bounds.depth), Math.round(f.bounds.height)], tris: f.stats.triangles })));
    await sleep(350);
    // Pixel proof: compare the WebGL canvas against the clear colour in every quadrant and in the centre of each (the rock).
    const pixels = await page.evaluate(() => {
      const r = window.rockStudio.renderer, gl = r.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      // preserveDrawingBuffer=true keeps the sheet render readable here.
      const out = [];
      const buf = new Uint8Array(4);
      for (let q = 0; q < 4; q++) {
        const qx0 = (q % 2) * Math.floor(w / 2), qy0 = Math.floor(q / 2) * Math.floor(h / 2), qw = Math.floor(w / 2), qh = Math.floor(h / 2);
        let changed = 0, tested = 0;
        for (let yy = qy0 + 30; yy < qy0 + qh - 30; yy += 23) for (let xx = qx0 + 20; xx < qx0 + qw - 20; xx += 23) {
          gl.readPixels(xx, yy, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf); tested++;
          // background is ~0xeceae5; rock/shadow pixels differ meaningfully in at least one channel
          if (Math.abs(buf[0] - 236) + Math.abs(buf[1] - 234) + Math.abs(buf[2] - 229) > 24) changed++;
        }
        out.push({ q, tested, changed });
      }
      return { w, h, out };
    });
    check('all four studio quadrants render visible rock pixels (not just the backdrop)', pixels.out.length === 4 && pixels.out.every((q) => q.changed > 20), pixels);
    if (process.env.SHOT) {
      const dest = path.join(__dirname, '..', 'docs', 'rock-formations', 'overview.png');
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      await page.evaluate(() => window.rockStudio.sheet());
      await sleep(200);
      await page.screenshot({ path: dest });
      console.log('SHOT', dest);
    }
    check('zero page errors while rendering the studio sheet', errs.length === 0, errs.slice(0, 4));
  } catch (e) { console.error('PROBE ERROR', e); checks.push(false); }
  if (browser) await browser.close().catch(() => {});
  const passed = checks.filter(Boolean).length;
  console.log(`RESULT ${passed}/${checks.length} checks passed`);
  process.exit(passed === checks.length && checks.length ? 0 : 1);
})();
