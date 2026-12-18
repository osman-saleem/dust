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
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') pageErrors.push(m.text()); });

  // networkidle0 can hang if an idle keep-alive connection lingers; the page
  // is fully loaded by domcontentloaded and the script waits on __island next.
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.terrain', { timeout: 30000 });

  const stats = await page.evaluate(() => {
    const isl = window.__island;
    const posAttr = isl.terrain.geometry.attributes.position;
    const nrmAttr = isl.terrain.geometry.attributes.normal;
    let min = Infinity, max = -Infinity, nan = 0;
    for (let i = 0; i < posAttr.count; i++) {
      const y = posAttr.getY(i);
      if (!Number.isFinite(y)) nan++;
      min = Math.min(min, y); max = Math.max(max, y);
    }

    // Elevation histogram over land vertices (h > 0), plus flat-area split
    // between low (coastal flats) and high (mountain benches).
    const bands = [0, 34, 60, 100, 150, 250, 350, 500, 1000];
    const hist = new Array(bands.length).fill(0);
    let landVerts = 0, lowFlat = 0, highFlat = 0, flatVerts = 0;
    for (let i = 0; i < posAttr.count; i++) {
      const h = posAttr.getY(i);
      const ny = Math.max(nrmAttr.getY(i), 1e-4);
      const s = Math.sqrt(Math.max(0, 1 / (ny * ny) - 1));
      if (h > 0) {
        landVerts++;
        let b = 0;
        while (b < bands.length - 1 && h >= bands[b + 1]) b++;
        hist[b]++;
        if (s < 0.35) { flatVerts++; if (h < 60) lowFlat++; if (h > 150) highFlat++; }
      }
    }

    // Multi-peak check: local maxima along 72 rays from the island centre.
    // An organic island should show several distinct peaks, not one cone.
    const rays = [];
    for (let a = 0; a < 72; a++) {
      const ang = (a / 72) * Math.PI * 2;
      const hs = [];
      for (let r = 0; r <= 4300; r += 30) hs.push(isl.sampleTerrain(Math.cos(ang) * r, Math.sin(ang) * r));
      let peaks = 0, highest = 0;
      for (let i = 1; i < hs.length - 1; i++) {
        if (hs[i] < 60) continue;
        let isPeak = true;
        for (let j = Math.max(0, i - 3); j <= Math.min(hs.length - 1, i + 3); j++) {
          if (hs[j] > hs[i]) { isPeak = false; break; }
        }
        if (isPeak) peaks++;
        highest = Math.max(highest, hs[i]);
      }
      rays.push({ peaks, highest: +highest.toFixed(1) });
    }

    // Shoreline radius and sand-band width by angle: varied R and widths
    // mean a lobed organic coast instead of one circle with a uniform strip.
    const shore = [];
    for (let a = 0; a < 24; a++) {
      const ang = (a / 24) * Math.PI * 2;
      let R = null, waterline = null;
      for (let r = 0; r <= 4300; r += 20) {
        const h = isl.sampleTerrain(Math.cos(ang) * r, Math.sin(ang) * r);
        if (h > -15) R = r; // outermost land point
        if (h > 0) waterline = r; // outermost dry land
      }
      // Contiguous beach band: from the waterline inward until the ground
      // rises above sand level, so the metric describes the shore strip.
      let width = 0;
      for (let r = waterline; r !== null && r >= 0; r -= 20) {
        const h = isl.sampleTerrain(Math.cos(ang) * r, Math.sin(ang) * r);
        if (h < 34) width += 20; else break;
      }
      shore.push({ R: R, sandWidth: width });
    }
    const Rs = shore.map((s) => s.R).filter((v) => v !== null);
    const Ws = shore.map((s) => s.sandWidth);
    const mean = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
    const spread = (arr) => Math.round(Math.sqrt(mean(arr.map((v) => (v - mean(arr)) ** 2))));

    return {
      heightMin: +min.toFixed(2),
      heightMax: +max.toFixed(2),
      nanCount: nan,
      landVerts,
      hist: bands.map((b, i) => `${b}-${bands[i + 1] || 'inf'}:${hist[i]}`).join('  '),
      flatSlopePct: +(100 * flatVerts / landVerts).toFixed(1),
      lowFlatPct: +(100 * lowFlat / landVerts).toFixed(1),
      highFlatPct: +(100 * highFlat / landVerts).toFixed(1),
      peaksPerRay: rays.map((r) => r.peaks),
      meanPeaksPerRay: +(mean(rays.map((r) => r.peaks))).toFixed(2),
      maxRayPeak: Math.max(...rays.map((r) => r.highest)),
      shoreStats: {
        minR: Math.min(...Rs), maxR: Math.max(...Rs),
        meanR: Math.round(mean(Rs)), stdR: spread(Rs),
        minSand: Math.min(...Ws), maxSand: Math.max(...Ws), stdSand: spread(Ws),
        perAngle: shore,
      },
      spawn: isl.player.pos.toArray().map((v) => +v.toFixed(2)),
      spawnHeight: +isl.sampleTerrain(isl.player.pos.x, isl.player.pos.z).toFixed(2),
      treeCount: isl.treeCount,
    };
  });

  // Capture two preview shots: top-down orthographic and an oblique aerial.
  const shots = await page.evaluate(async () => {
    const THREE = await import('three');
    const isl = window.__island;
    const savedFog = isl.scene.fog;
    isl.scene.fog = null;

    const top = new THREE.OrthographicCamera(-4400, 4400, 4400, -4400, 1, 30000);
    top.position.set(0, 12000, 0);
    top.up.set(0, 0, -1);
    top.lookAt(0, 0, 0);
    top.updateProjectionMatrix();
    isl.renderer.render(isl.scene, top);
    const topUrl = isl.renderer.domElement.toDataURL('image/png');

    const oblique = new THREE.PerspectiveCamera(60, 1.6, 0.1, 40000);
    oblique.position.set(3300, 1500, 3300);
    oblique.lookAt(-300, 200, -300);
    oblique.updateProjectionMatrix();
    isl.renderer.render(isl.scene, oblique);
    const obliqueUrl = isl.renderer.domElement.toDataURL('image/png');

    // Ground-level view with the scene's real fog enabled: verifies the
    // depth-based gradient fades distant terrain to white instead of a cutoff.
    isl.scene.fog = savedFog;
    const ground = new THREE.PerspectiveCamera(72, 1.6, 0.1, 20000);
    ground.position.set(2600, isl.sampleTerrain(2600, 400) + 1.7, 400);
    ground.lookAt(-300, 260, -300);
    ground.updateProjectionMatrix();
    isl.renderer.render(isl.scene, ground);
    const groundUrl = isl.renderer.domElement.toDataURL('image/png');

    return { topUrl, obliqueUrl, groundUrl };
  });

  fs.writeFileSync(OUT + '\\preview_topdown.png', Buffer.from(shots.topUrl.split(',')[1], 'base64'));
  fs.writeFileSync(OUT + '\\preview_aerial.png', Buffer.from(shots.obliqueUrl.split(',')[1], 'base64'));
  fs.writeFileSync(OUT + '\\preview_ground.png', Buffer.from(shots.groundUrl.split(',')[1], 'base64'));

  console.log(JSON.stringify({ stats, pageErrors }, null, 2));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });