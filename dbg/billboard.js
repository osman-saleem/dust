const fs = require('fs');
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
  await page.setViewport({ width: 800, height: 600 });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push('PAGEERROR ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') pageErrors.push('CONSOLE.' + m.type() + ' ' + m.text().slice(0, 400));
  });

  await page.goto(URL, { waitUntil: 'networkidle0', timeout: 60000 });
  await page.waitForFunction('window.__island && window.__island.treeBillboards', { timeout: 30000 });

  const result = await page.evaluate(async () => {
    const THREE = await import('three');
    const isl = window.__island;
    const bb = isl.treeBillboards;
    const sampleTerrain = isl.sampleTerrain;
    const HEIGHT_EST = 55;

    // ---- structural report ----
    const structure = {
      treeCount: isl.treeCount,
      billboardCount: bb.count,
      hasMap: !!bb.material.map,
      mapSize: bb.material.map && bb.material.map.image ? [bb.material.map.image.width, bb.material.map.image.height] : null,
      alphaTest: bb.material.alphaTest,
    };

    const cam = new THREE.PerspectiveCamera(72, 800 / 600, 0.1, 20000);
    const grab = () => isl.renderer.domElement.toDataURL('image/png');
    const renderAt = (pos, lookAt) => {
      cam.position.copy(pos);
      cam.lookAt(lookAt);
      cam.updateProjectionMatrix();
      isl.renderer.render(isl.scene, cam);
      return grab();
    };

    // ---- pick spots: tree + camera position at given distance, clear sight line ----
    const losClear = (t, camX, camZ, eyeY) => {
      for (let s = 0.12; s < 0.96; s += 0.06) {
        const px = t.x + (camX - t.x) * s;
        const pz = t.z + (camZ - t.z) * s;
        if (sampleTerrain(px, pz) > eyeY * s + (t.y + HEIGHT_EST * 0.4) * (1 - s) - 1.0) return false;
      }
      return true;
    };
    const findSpot = (dist) => {
      for (const t of isl.treePositions) {
        for (let a = 0; a < 48; a++) {
          const ang = (a / 48) * Math.PI * 2;
          const cx = t.x + Math.cos(ang) * dist;
          const cz = t.z + Math.sin(ang) * dist;
          const eyeY = sampleTerrain(cx, cz) + 1.7;
          if (losClear(t, cx, cz, eyeY)) return { t, cam: new THREE.Vector3(cx, eyeY, cz), aim: new THREE.Vector3(t.x, t.y + HEIGHT_EST * 0.4, t.z) };
        }
      }
      return null;
    };

    const spotNear = findSpot(70);
    const spotFar = findSpot(160);
    if (!spotNear || !spotFar) return { structure, error: 'no clear spot' };

    // ---- isolation test: render ONLY the billboard mesh ----
    const savedVis = [];
    isl.scene.traverse((o) => {
      if (o.isMesh && o !== bb) { savedVis.push([o, o.visible]); o.visible = false; }
    });
    const isoFarOn = renderAt(spotFar.cam, spotFar.aim);
    const isoNearOn = renderAt(spotNear.cam, spotNear.aim); // billboard must collapse at 70m -> empty frame
    for (const [o, v] of savedVis) o.visible = v;

    const loadImage = (src) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
    const pxStats = async (srcA, srcB) => {
      const [a, b] = await Promise.all([loadImage(srcA), loadImage(srcB)]);
      const w = a.width, h = a.height;
      const ca = document.createElement('canvas'); ca.width = w; ca.height = h;
      const cb = document.createElement('canvas'); cb.width = w; cb.height = h;
      ca.getContext('2d').drawImage(a, 0, 0);
      cb.getContext('2d').drawImage(b, 0, 0);
      const da = ca.getContext('2d').getImageData(0, 0, w, h).data;
      const db = cb.getContext('2d').getImageData(0, 0, w, h).data;
      let diffPx = 0, sum = 0, max = 0, minX = w, maxX = -1, minY = h, maxY = -1;
      for (let i = 0; i < da.length; i += 4) {
        const d = Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2]));
        if (d > 8) {
          diffPx++;
          const p = (i / 4) | 0, x = p % w, y = (p / w) | 0;
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
        sum += d;
        if (d > max) max = d;
      }
      return {
        diffFrac: +(diffPx / (w * h)).toFixed(4),
        meanDiff: +(sum / (w * h)).toFixed(2),
        maxDiff: max,
        bbox: diffPx ? [minX, minY, maxX, maxY] : null,
      };
    };

    const isoDiff = await pxStats(isoFarOn, isoNearOn); // far (sprite drawn) vs near (sprite collapsed)
    const isoNearUniform = await (async () => {
      const [a] = await Promise.all([loadImage(isoNearOn)]);
      const w = a.width, h = a.height;
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(a, 0, 0);
      const d = c.getContext('2d').getImageData(0, 0, w, h).data;
      let minL = 255, maxL = 0;
      for (let i = 0; i < d.length; i += 4) { const l = d[i]; if (l < minL) minL = l; if (l > maxL) maxL = l; }
      return maxL - minL; // 0 => perfectly uniform (nothing drawn)
    })();

    // ---- scene-level A/B at the far spot, scanning angles for a non-occluded view ----
    let sceneFar = null;
    for (let a = 0; a < 24; a++) {
      const ang = (a / 24) * Math.PI * 2;
      const cx = spotFar.t.x + Math.cos(ang) * 160;
      const cz = spotFar.t.z + Math.sin(ang) * 160;
      const eyeY = sampleTerrain(cx, cz) + 1.7;
      const pos = new THREE.Vector3(cx, eyeY, cz);
      const aim = new THREE.Vector3(spotFar.t.x, spotFar.t.y + HEIGHT_EST * 0.4, spotFar.t.z);
      bb.visible = true;
      const on = renderAt(pos, aim);
      bb.visible = false;
      const off = renderAt(pos, aim);
      bb.visible = true;
      const d = await pxStats(on, off);
      if (!sceneFar || d.diffFrac > sceneFar.d.diffFrac) sceneFar = { on, off, d, ang: +(ang * 180 / Math.PI).toFixed(1) };
      if (d.diffFrac > 0.01) break;
    }

    return {
      structure,
      isolation: { isoDiff, isoNearUniformLumaSpread: isoNearUniform },
      sceneFar,
      shots: { iso_far: isoFarOn, iso_near: isoNearOn, scene_far_on: sceneFar.on, scene_far_off: sceneFar.off },
    };
  });

  if (result.shots) {
    for (const [k, v] of Object.entries(result.shots)) {
      fs.writeFileSync(OUT + '\\dbg\\bb_' + k + '.png', Buffer.from(v.split(',')[1], 'base64'));
    }
  }

  console.log(JSON.stringify(result, (k, v) => (k === 'shots' ? undefined : v), 2));
  if (pageErrors.length) console.log('PAGE ERRORS:\n' + pageErrors.join('\n'));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });