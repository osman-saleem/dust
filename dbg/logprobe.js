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
    isl.scene.traverse((o) => { if (o.isInstancedMesh && o.count > 0) meshes.push(o); });
    const logMesh = meshes.find((m) => m.count === isl.logCount);
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const samples = [];
    for (let i = 0; i < 3; i++) {
      logMesh.getMatrixAt(i, m);
      m.decompose(p, q, s);
      samples.push({ pos: [p.x, p.y, p.z].map((v) => +v.toFixed(1)), scale: [s.x, s.y, s.z].map((v) => +v.toFixed(2)) });
    }
    // geometry local radius extent
    const g = logMesh.geometry.attributes.position;
    let rmax = 0, ymin = Infinity, ymax = -Infinity;
    for (let v = 0; v < g.count; v++) {
      rmax = Math.max(rmax, Math.hypot(g.getX(v), g.getZ(v)));
      ymin = Math.min(ymin, g.getY(v));
      ymax = Math.max(ymax, g.getY(v));
    }
    return { samples, localRmax: +rmax.toFixed(3), localY: [+ymin.toFixed(2), +ymax.toFixed(2)] };
  });
  console.log(JSON.stringify(out));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });