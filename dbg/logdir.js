// Compare a log's collider footprint with its projected mesh footprint.
// node dbg/logdir.js <logIndex> [tag]
const fs = require('fs');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const OUT = 'C:\\Users\\Osman\\Documents\\deepseek-harness\\default-workspace\\qwen4-local\\test_qwen_proj\\dbg';

const idx = Number(process.argv[2] || 342);
const tag = process.argv[3] || 'log';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.colliders', { timeout: 60000 });

  const out = await page.evaluate(async (idx) => {
    const THREE = await import('three');
    const isl = window.__island;
    const logCols = isl.colliders.filter((c) => c.t === 2);
    const c = logCols[idx];
    const p = isl.logPositions[idx];
    const meshes = [];
    isl.scene.traverse((o) => { if (o.isInstancedMesh && o.count === isl.logCount && o.geometry.type === 'CylinderGeometry') meshes.push(o); });
    const m = new THREE.Matrix4();
    let found = -1;
    for (let i = 0; i < meshes[0].count; i++) {
      meshes[0].getMatrixAt(i, m);
      if (Math.abs(m.elements[12] - c.x) < 0.05 && Math.abs(m.elements[14] - c.z) < 0.05) { found = i; meshes[0].getMatrixAt(i, m); break; }
    }
    if (found < 0) {
      let nd = Infinity, ni = -1;
      for (let i = 0; i < meshes[0].count; i++) {
        const mm = new THREE.Matrix4();
        meshes[0].getMatrixAt(i, mm);
        const dd = Math.hypot(mm.elements[12] - c.x, mm.elements[14] - c.z);
        if (dd < nd) { nd = dd; ni = i; }
      }
      return { error: 'instance not found', c: [+c.x.toFixed(3), +c.z.toFixed(3)], p: [+p.x.toFixed(3), +p.z.toFixed(3)], nearest: +nd.toFixed(3), ni, meshCount: meshes[0].count, meshes: meshes.length, logCols: isl.colliders.filter((q) => q.t === 2).length, logCount: isl.logCount };
    }
    const mesh = meshes[0];
    const g = mesh.geometry.attributes.position;
    const v = new THREE.Vector3();
    const projected = [];
    for (let j = 0; j < g.count; j++) {
      v.set(g.getX(j), g.getY(j), g.getZ(j)).applyMatrix4(m);
      projected.push([v.x, v.z]);
    }
    // hull of projected mesh
    const pts = projected.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [];
    for (const q of pts) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
    const upper = [];
    for (let j = pts.length - 1; j >= 0; j--) { const q = pts[j]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
    const hull = lower.slice(0, -1).concat(upper.slice(0, -1));

    const rayExit = (poly, dx, dz) => {
      let best = Infinity;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const ex = b[0] - a[0], ez = b[1] - a[1];
        const den = dx * ez - dz * ex;
        if (Math.abs(den) < 1e-12) continue;
        const ax = a[0] - c.x, az = a[1] - c.z;
        const t = (ax * ez - az * ex) / den;
        const u = (ax * dz - az * dx) / den;
        if (t > 1e-6 && u >= -1e-6 && u <= 1 + 1e-6 && t < best) best = t;
      }
      return best;
    };
    const rows = [];
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const dx = Math.cos(a), dz = Math.sin(a);
      rows.push({ a: +(a * 180 / Math.PI).toFixed(0), col: +rayExit(c.poly, dx, dz).toFixed(2), mesh: +rayExit(hull, dx, dz).toFixed(2) });
    }

    // draw both footprints
    const g0 = isl.sampleTerrain(c.x, c.z);
    const draw = (poly, color, lift) => {
      const lp = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(poly.map((q) => new THREE.Vector3(q[0], isl.sampleTerrain(q[0], q[1]) + lift, q[1]))),
        new THREE.LineBasicMaterial({ color, depthTest: false })
      );
      lp.renderOrder = 999;
      isl.scene.add(lp);
      return lp;
    };
    draw(c.poly, 0xff2020, 0.5);
    draw(hull, 0x20ff40, 0.4);

    const render = (cam) => { isl.renderer.render(isl.scene, cam); return isl.renderer.domElement.toDataURL('image/png'); };
    const top = new THREE.PerspectiveCamera(60, 1.5, 0.1, 20000);
    top.position.set(c.x, g0 + 70, c.z + 0.1);
    top.lookAt(c.x, g0, c.z);
    top.updateProjectionMatrix();
    const urlTop = render(top);
    return { idx, x: +c.x.toFixed(1), z: +c.z.toFixed(1), len: +(c.hl * 2).toFixed(1), slope: +c.slope.toFixed(3), axisDeg: +(Math.atan2(c.hz, c.hx) * 180 / Math.PI).toFixed(1), r0: +c.r0.toFixed(2), r1: +c.r1.toFixed(2), poly: c.poly, hull, rows, urlTop };
  }, idx);

  if (out.error) { console.error(JSON.stringify(out)); process.exit(1); }
  fs.writeFileSync(`${OUT}\\${tag}_top.png`, Buffer.from(out.urlTop.split(',')[1], 'base64'));
  delete out.urlTop;
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });


