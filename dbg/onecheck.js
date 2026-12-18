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
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.logPositions', { timeout: 60000 });

  const out = await page.evaluate(async () => {
    const THREE = await import('three');
    const isl = window.__island;
    const meshes = [];
    isl.scene.traverse((o) => { if (o.isInstancedMesh) meshes.push(o); });
    const desc = meshes.map((m) => ({ count: m.instanceMatrix.count, geo: JSON.stringify(m.geometry.parameters) }));
    const rec = isl.logPositions[0];
    const logMesh = meshes.filter((m) => m.instanceMatrix.count === isl.logCount)[0];
    const m4 = new THREE.Matrix4();
    logMesh.getMatrixAt(0, m4);
    const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();
    m4.decompose(pos, quat, scl);
    const ground = isl.sampleTerrain(rec.x, rec.z);
    // terrain along +/- of the matrix's own Y axis (the cylinder axis)
    const axY = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);
    const along = [];
    for (let s = -1; s <= 1; s += 0.25) along.push(+isl.sampleTerrain(rec.x + axY.x * s * 20, rec.z + axY.z * s * 20).toFixed(2));
    return {
      counts: desc,
      rec: { x: rec.x, y: rec.y, z: rec.z, len: rec.len, girth: rec.girth },
      matrixPos: { x: +pos.x.toFixed(2), y: +pos.y.toFixed(2), z: +pos.z.toFixed(2) },
      scl: { x: +scl.x.toFixed(2), y: +scl.y.toFixed(2), z: +scl.z.toFixed(2) },
      axisY: { x: +axY.x.toFixed(2), y: +axY.y.toFixed(2), z: +axY.z.toFixed(2) },
      groundAtRec: +ground.toFixed(2),
      alongAxis: along,
    };
  });
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });