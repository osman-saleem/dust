// Task 3 probe: resource nodes are spread across the whole island, never on
// the beach or on steep ground. Run: node dbg/task3_resource_distribution.js
// (expects http://localhost:8021 serving)
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1000, height: 640 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.resourceNodes', { timeout: 60000 });
  await new Promise((r) => setTimeout(r, 300));

  const d = await page.evaluate(() => {
    const isl = window.__island, N = isl.resourceNodes, cabin = { x: isl.cabin.x, z: isl.cabin.z };
    const slopeAt = (x, z) => { const e = 2; return Math.hypot((isl.sampleTerrain(x + e, z) - isl.sampleTerrain(x - e, z)) / (2 * e), (isl.sampleTerrain(x, z + e) - isl.sampleTerrain(x, z - e)) / (2 * e)); };
    const nodes = N.map((n) => {
      const h = isl.sampleTerrain(n.x, n.z);
      const dCabin = Math.hypot(n.x - cabin.x, n.z - cabin.z);
      return { id: n.id, kind: n.kind, x: n.x, y: n.y, z: n.z, h, slope: slopeAt(n.x, n.z), rOrigin: Math.hypot(n.x, n.z), dCabin,
        alive: n.alive, health: n.health, inScene: !!n.mesh.parent, colliderResource: !!(n.collider && n.collider.resource), colliderInWorld: isl.colliders.includes(n.collider), scale: n.scale, radius: n.radius };
    });
    const countKind = (k) => nodes.filter((n) => n.kind === k).length;
    const quadrants = { '++': 0, '-+': 0, '--': 0, '+-': 0 };
    for (const n of nodes) quadrants[(n.x >= 0 ? '+' : '-') + (n.z >= 0 ? '+' : '-')]++;
    const bins = {};
    for (const n of nodes) { const b = Math.floor(n.rOrigin / 500) * 500; bins[b] = (bins[b] || 0) + 1; }
    const near = nodes.filter((n) => n.rOrigin < 400).length;
    const maxR = Math.max(...nodes.map((n) => n.rOrigin));
    const meanR = nodes.reduce((a, n) => a + n.rOrigin, 0) / nodes.length;
    const meanCabin = nodes.reduce((a, n) => a + n.dCabin, 0) / nodes.length;
    const far = {};
    for (const t of [500, 1000, 1500, 2000, 2500]) far[t] = nodes.filter((n) => n.dCabin >= t).length;
    const unit = nodes.map((n) => n.x + ',' + n.z);
    return {
      nodes, cabin, counts: Object.fromEntries(['total', 'stone', 'metal', 'sulfur', 'high_quality_metal'].map((k) => [k, k === 'total' ? N.length : countKind(k)])),
      unique: new Set(unit).size, quadrants, bins, near, maxR, meanR, meanCabin, far,
      hMin: Math.min(...nodes.map((n) => n.h)), hMax: Math.max(...nodes.map((n) => n.h)), slopeMax: Math.max(...nodes.map((n) => n.slope)), slopeOver045: nodes.filter((n) => n.slope > 0.45).length,
      prefixOk: nodes.every((n) => n.id === n.kind + '-' + nodes.filter((q) => q.kind === n.kind).indexOf(n)),
    };
  });

  const N = d.nodes;
  let fails = 0;
  const check = (name, ok) => { if (!ok) fails++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name); };
  console.log('distribution: total=' + d.counts.total + ' maxRadiusFromOrigin=' + d.maxR.toFixed(1) + 'm mean=' + d.meanR.toFixed(1) + 'm meanFromCabin=' + d.meanCabin.toFixed(1) + 'm');
  console.log('quadrants=' + JSON.stringify(d.quadrants) + ' radialBins(500m)=' + JSON.stringify(d.bins) + ' farFromCabin=' + JSON.stringify(d.far));
  console.log('ground: h=' + d.hMin.toFixed(2) + '..' + d.hMax.toFixed(2) + ' maxSlope=' + d.slopeMax.toFixed(3));
  check('large resource field with all four kinds: common kinds plentiful, high-quality rare but present; all alive at 14 health in scene with resource colliders', d.counts.total >= 200 && d.counts.stone >= 60 && d.counts.metal >= 60 && d.counts.sulfur >= 60 && d.counts.high_quality_metal >= 8 && d.counts.high_quality_metal / d.counts.total < 0.1 && N.every((n) => n.alive && n.health === 14 && n.inScene && n.colliderResource && n.colliderInWorld));
  check('all positions are unique and ids keep the per-kind numbering', d.unique === d.counts.total && d.prefixOk);
  check('nodes reach the far side of the island, not just around spawn: farthest > 2.5 km from origin and mean > 1.2 km', d.maxR > 2500 && d.meanR > 1200);
  check('every quadrant around the world origin has a meaningful share of nodes (>= 30 each)', Object.values(d.quadrants).every((c) => c >= 30));
  check('each of the four node kinds occurs in every world quadrant', ['stone', 'metal', 'sulfur', 'high_quality_metal'].every((kind) => {
    const q = { '++': 0, '-+': 0, '--': 0, '+-': 0 };
    for (const n of N) if (n.kind === kind) q[(n.x >= 0 ? '+' : '-') + (n.z >= 0 ? '+' : '-')]++;
    return Object.values(q).every((c) => c >= 1);
  }));
  check('nodes occupy every 500 m distance band from 0 to 2.5 km; fewer than a quarter sit in the nearest 400 m', [0, 500, 1000, 1500, 2000, 2500].every((b) => d.bins[b] > 0) && d.near < d.counts.total * 0.25);
  check('most nodes are genuinely far from the starting cabin: >= 45 beyond 500 m, >= 35 beyond 1 km, >= 15 beyond 2 km', d.far[500] >= 45 && d.far[1000] >= 35 && d.far[1500] >= 20 && d.far[2000] >= 15);
  check('none spawn on the beach: every node is above the sand band (height >= 38 m, sand top is 34 m)', N.every((n) => n.h >= 38));
  check('none spawn on too-steep ground: every node slope <= 0.45 and none over the fully-rocky 0.6 threshold', d.slopeMax <= 0.45 && d.slopeOver045 === 0 && N.every((n) => n.h < 600));
  check('no page errors', errs.length === 0);
  if (errs.length) console.log(errs.slice(0, 5));
  console.log(fails === 0 ? 'ALL PASS' : 'FAILED ' + fails);
  process.exitCode = fails ? 1 : 0;
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
