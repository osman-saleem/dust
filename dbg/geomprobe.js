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
    isl.scene.traverse((o) => { if (o.isInstancedMesh) meshes.push({ count: o.count, name: o.name || '(anon)' }); });
    const inst = meshes.find((m) => m.count === isl.logCount);
    const L = isl.logPositions;
    // find the actual mesh object
    let logMesh = null;
    isl.scene.traverse((o) => { if (o.isInstancedMesh && o.count === isl.logCount) logMesh = o; });
    const m = new THREE.Matrix4();
    const first = [];
    for (let i = 0; i < 3; i++) {
      logMesh.getMatrixAt(i, m);
      first.push({
        t: [m.elements[12], m.elements[13], m.elements[14]].map((v) => +v.toFixed(2)),
        L: [L[i].x.toFixed(2), L[i].y.toFixed(2), L[i].z.toFixed(2)],
        scale: [m.elements[0], m.elements[5], m.elements[10]].map((v) => +v.toFixed(2)),
      });
    }
    // local bbox of the geometry
    const g = logMesh.geometry;
    const pos = g.attributes.position;
    let lx = [1e9, -1e9], ly = [1e9, -1e9], lz = [1e9, -1e9];
    for (let v = 0; v < pos.count; v++) {
      lx[0] = Math.min(lx[0], pos.getX(v)); lx[1] = Math.max(lx[1], pos.getX(v));
      ly[0] = Math.min(ly[0], pos.getY(v)); ly[1] = Math.max(ly[1], pos.getY(v));
      lz[0] = Math.min(lz[0], pos.getZ(v)); lz[1] = Math.max(lz[1], pos.getZ(v));
    }
    // world bbox of instance 0
    logMesh.getMatrixAt(0, m);
    let wx = [1e9, -1e9], wy = [1e9, -1e9], wz = [1e9, -1e9];
    const v = new THREE.Vector3();
    for (let j = 0; j < pos.count; j++) {
      v.set(pos.getX(j), pos.getY(j), pos.getZ(j)).applyMatrix4(m);
      wx[0] = Math.min(wx[0], v.x); wx[1] = Math.max(wx[1], v.x);
      wy[0] = Math.min(wy[0], v.y); wy[1] = Math.max(wy[1], v.y);
      wz[0] = Math.min(wz[0], v.z); wz[1] = Math.max(wz[1], v.z);
    }
    return {
      instMeshes: meshes,
      counts: { log: isl.logCount, branch: isl.branchCount, L: L.length },
      first,
      localBBox: { x: lx, y: ly, z: lz },
      worldBBox0: { x: wx.map((a) => +a.toFixed(2)), y: wy.map((a) => +a.toFixed(2)), z: wz.map((a) => +a.toFixed(2)) },
      index00: logMesh.index ? logMesh.index.count : null,
      geoType: g.type,
    };
  });
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });