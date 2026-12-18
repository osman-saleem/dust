const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';

const TX = +(process.argv[2] || -1278.5);
const TZ = +(process.argv[3] || -1489);
const KIND = process.argv[4] || 'log';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.logPositions', { timeout: 60000 });

  const out = await page.evaluate(async (tx, tz, kind) => {
    const THREE = await import('three');
    const isl = window.__island;
    const meshes = [];
    isl.scene.traverse((o) => { if (o.isInstancedMesh) meshes.push(o); });
    const n = kind === 'log' ? isl.logCount : isl.branchCount;
    const mesh = meshes.filter((m) => m.instanceMatrix.count === n)[0];
    const m4 = new THREE.Matrix4();
    let bestI = -1, bestD = 1e9;
    for (let i = 0; i < mesh.instanceMatrix.count; i++) {
      mesh.getMatrixAt(i, m4);
      const d = (m4.elements[12] - tx) ** 2 + (m4.elements[14] - tz) ** 2;
      if (d < bestD) { bestD = d; bestI = i; }
    }
    mesh.getMatrixAt(bestI, m4);
    const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();
    m4.decompose(pos, quat, scl);
    const axY = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);
    const axX = new THREE.Vector3(1, 0, 0).applyQuaternion(quat);
    const half = scl.y / 2;
    // terrain along the cylinder axis vs the axis centreline
    const axisPts = [];
    for (let s = -1; s <= 1; s += 0.125) {
      const x = pos.x + axY.x * s * half, z = pos.z + axY.z * s * half;
      axisPts.push({ h: +isl.sampleTerrain(x, z).toFixed(2), cy: +(pos.y + axY.y * s * half).toFixed(2) });
    }
    // 2D grid around the instance (8 m span, 1 m steps)
    const grid = [];
    for (let dz = -4; dz <= 4; dz += 1) {
      const row = [];
      for (let dx = -4; dx <= 4; dx += 1) row.push(+isl.sampleTerrain(pos.x + dx, pos.z + dz).toFixed(1));
      grid.push(row);
    }
    // perpendicular terrain change across the axis at 0.5 r offsets
    const rW = scl.x * 0.5;
    const perp = [];
    for (const o of [-rW, -rW / 2, 0, rW / 2, rW]) {
      perp.push(+isl.sampleTerrain(pos.x + axX.x * o, pos.z + axX.z * o).toFixed(2));
    }
    return {
      i: bestI, dist: +Math.sqrt(bestD).toFixed(1),
      pos: { x: +pos.x.toFixed(2), y: +pos.y.toFixed(2), z: +pos.z.toFixed(2) },
      scl: { x: +scl.x.toFixed(2), y: +scl.y.toFixed(2), z: +scl.z.toFixed(2) },
      axisY: { x: +axY.x.toFixed(2), y: +axY.y.toFixed(2), z: +axY.z.toFixed(2) },
      axisPts, perp, grid,
    };
  }, TX, TZ, KIND);
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });