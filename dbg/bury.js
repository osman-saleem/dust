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

    const measure = (mesh, nInst, rTop, rBot) => {
      const m4 = new THREE.Matrix4();
      const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();
      const lp = new THREE.Vector3();
      const flat = [], rough = [];
      for (let i = 0; i < nInst; i++) {
        mesh.getMatrixAt(i, m4);
        m4.decompose(pos, quat, scl);
        let depth = 0;
        for (let a = 0; a <= 16; a++) {
          const y = -0.5 + (a / 16); // local axis param
          const rl = THREE.MathUtils.lerp(rBot, rTop, (y + 0.5));
          for (let k = 0; k < 12; k++) {
            const th = (k / 12) * Math.PI * 2;
            lp.set(Math.cos(th) * rl * 1.15, y, Math.sin(th) * rl * 1.15);
            lp.multiply(scl).applyQuaternion(quat).add(pos);
            const g = isl.sampleTerrain(lp.x, lp.z);
            depth = Math.max(depth, g - lp.y);
          }
        }
        // terrain range along the log's own axis
        const ax = new THREE.Vector3(0, 1, 0).applyQuaternion(quat).multiply(scl.y);
        const h0 = isl.sampleTerrain(pos.x, pos.z);
        let lo = h0, hi = h0;
        for (let s = -1; s <= 1; s += 0.125) {
          const g = isl.sampleTerrain(pos.x + ax.x * s, pos.z + ax.z * s);
          lo = Math.min(lo, g); hi = Math.max(hi, g);
        }
        const rec = { x: +pos.x.toFixed(1), z: +pos.z.toFixed(1), depth: +depth.toFixed(2), ratio: +(depth / (scl.x * rBot * 1.15)).toFixed(2), len: +scl.y.toFixed(1), girth: +scl.x.toFixed(2) };
        const rg = hi - lo;
        (isFinite(rg) && rg > 1.5 ? rough : flat).push(rec);
      }
      const sum = (arr) => {
        if (!arr.length) return { n: 0 };
        const r = arr.map((e) => e.ratio).sort((a, b) => a - b);
        const q = (p) => arr.length ? +r[Math.floor(p * r.length)].toFixed(2) : 0;
        return { n: arr.length, med: q(0.5), p90: q(0.9), buried30: arr.filter((e) => e.ratio > 0.3).length, buried60: arr.filter((e) => e.ratio > 0.6).length };
      };
      return { flat: sum(flat), rough: sum(rough), flatWorst: flat.sort((a, b) => b.ratio - a.ratio).slice(0, 5), roughWorst: rough.sort((a, b) => b.ratio - a.ratio).slice(0, 5) };
    };

    const find = (n) => meshes.find((m) => m.instanceMatrix.count === n) || meshes.filter((m) => m.instanceMatrix.count === n)[0];
    const logMesh = meshes.filter((m) => m.instanceMatrix.count === isl.logCount)[0];
    const brMesh = meshes.filter((m) => m.instanceMatrix.count === isl.branchCount)[0];
    return {
      logs: measure(logMesh, isl.logCount, 0.34, 0.5),
      branches: measure(brMesh, isl.branchCount, 0.05, 0.15),
    };
  });
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });