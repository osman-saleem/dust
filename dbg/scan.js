const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const OUT = 'C:\\Users\\Osman\\Documents\\deepseek-harness\\default-workspace\\qwen4-local\\test_qwen_proj';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(URL, { waitUntil: 'networkidle0', timeout: 60000 });
  await page.waitForFunction('window.__island && window.__island.terrain', { timeout: 30000 });

  const scan = await page.evaluate(() => {
    const isl = window.__island;
    const pos = isl.terrain.geometry.attributes.position;
    const s = 321; // 321 columns per row
    const Y = (iy, ix) => pos.getY(iy * s + ix);
    const X = (ix) => -420 + ix * (840 / 320);
    const Z = (iy) => -420 + iy * (840 / 320);

    // ASCII map: every 8th vertex both ways (41x41), heights quantized.
    const levels = ['~', '.', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'A'];
    let map = '';
    for (let iy = 0; iy < s; iy += 8) {
      let row = '';
      for (let ix = 0; ix < s; ix += 8) {
        const h = Y(iy, ix);
        if (h <= -1.5) row += '~';
        else {
          const q = Math.min(10, Math.floor(h / 8));
          row += levels[q + 1];
        }
      }
      map += row + '\n';
    }

    // Row-to-row discontinuities: max |dy| between consecutive rows, and count of big jumps.
    const rowDiff = [];
    for (let iy = 0; iy < s - 1; iy++) {
      let mx = 0, big = 0, at = -1;
      for (let ix = 0; ix < s; ix++) {
        const d = Math.abs(Y(iy + 1, ix) - Y(iy, ix));
        if (d > mx) { mx = d; at = ix; }
        if (d > 6) big++;
      }
      rowDiff.push({ iy, max: +mx.toFixed(1), big, atX: at >= 0 ? +X(at).toFixed(0) : null });
    }
    const worstRows = rowDiff.slice().sort((a, b) => b.max - a.max).slice(0, 6);

    // Column-to-column discontinuities (should be small everywhere).
    const colDiff = [];
    for (let ix = 0; ix < s - 1; ix++) {
      let mx = 0;
      for (let iy = 0; iy < s; iy++) mx = Math.max(mx, Math.abs(Y(iy, ix + 1) - Y(iy, ix)));
      colDiff.push(mx);
    }
    const worstCol = colDiff.indexOf(Math.max(...colDiff));

    return { map, worstRows, maxColDiff: +Math.max(...colDiff).toFixed(1), worstColX: +X(worstCol + 1).toFixed(0) };
  });

  // White wireframe on dark background via compositor screenshot.
  await page.evaluate(async () => {
    const THREE = await import('three');
    const isl = window.__island;
    window.requestAnimationFrame = () => 0;
    isl.scene.fog = null;
    isl.water.visible = false;
    isl.terrain.material = new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true });
    const cam = new THREE.OrthographicCamera(-440, 440, 440, -440, 1, 3000);
    cam.position.set(0, 1200, 0);
    cam.up.set(0, 0, -1);
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix();
    isl.renderer.render(isl.scene, cam);
  });
  await new Promise((r) => setTimeout(r, 300));
  await page.screenshot({ path: OUT + '\\dbg\\wire_top.png' });

  console.log('=== ASCII HEIGHT MAP (x -420..420 left-to-right, z -420..420 top-to-bottom; ~=water, digits=m/8) ===');
  console.log(scan.map);
  console.log('=== worst row diffs (iy -> z, max dy m, #jumps>6m, x of max) ===');
  for (const r of scan.worstRows) console.log(JSON.stringify(r));
  console.log('=== max col diff ===', scan.maxColDiff, 'at x=', scan.worstColX);
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });