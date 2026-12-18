// Top-down comparison for one boulder: the old single above-ground hull (red)
// vs the new collider's actual stop curve (green), over the rendered rock.
// node dbg/compare.js <colliderIndex> [tag]
const fs = require('fs');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const OUT = 'C:\\Users\\Osman\\Documents\\deepseek-harness\\default-workspace\\qwen4-local\\test_qwen_proj\\dbg';

const idx = Number(process.argv[2] || 161);
const tag = process.argv[3] || 'compare';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.colliders', { timeout: 60000 });

  const out = await page.evaluate(async (idx) => {
    const THREE = await import('three');
    const isl = window.__island;
    const PR = 0.6, H = 1.8;
    const c = isl.colliders.filter((q) => q.t === 3)[idx];
    const g0 = isl.sampleTerrain(c.x, c.z);

    // --- the old collider: hull of every above-ground vertex ---
    let mtx = null, geo = null, bestD = Infinity;
    isl.scene.traverse((o) => {
      if (!o.isInstancedMesh || !/Icosahedron|Dodecahedron/.test(o.geometry.type)) return;
      for (let i = 0; i < o.count; i++) {
        const m = new THREE.Matrix4();
        o.getMatrixAt(i, m);
        const dd = Math.hypot(m.elements[12] - c.x, m.elements[14] - c.z);
        if (dd < bestD) { bestD = dd; mtx = m; geo = o.geometry; }
      }
    });
    const oldPts = [];
    {
      const pos = geo.attributes.position;
      const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(mtx);
        if (v.y >= isl.sampleTerrain(v.x, v.z)) oldPts.push([v.x, v.z]);
      }
    }
    const hullOf = (pts) => {
      if (pts.length < 3) return [];
      pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
      const lo = [];
      for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
      const up = [];
      for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
      return lo.slice(0, -1).concat(up.slice(0, -1));
    };
    const oldHull = hullOf(oldPts);

    // --- the new collider's actual stop curve ---
    const polyDist = (poly, x, z) => {
      let best = Infinity;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const ex = b[0] - a[0], ez = b[1] - a[1];
        const l2 = ex * ex + ez * ez;
        let t = l2 > 1e-12 ? ((x - a[0]) * ex + (z - a[1]) * ez) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = a[0] + ex * t, qz = a[1] + ez * t;
        const d2 = (x - qx) * (x - qx) + (z - qz) * (z - qz);
        if (d2 < best) best = d2;
      }
      return Math.sqrt(best);
    };
    const blocked = (x, z) => {
      const feet = isl.sampleTerrain(x, z);
      for (const lv of c.levels) {
        if (lv.y >= feet && lv.y <= feet + H && polyDist(lv.poly, x, z) < PR) return true;
      }
      return false;
    };
    const curve = [];
    const N = 180;
    for (let k = 0; k < N; k++) {
      const a = (k / N) * Math.PI * 2;
      const dx = Math.cos(a), dz = Math.sin(a);
      let hi = null, lo = null, prev = 34;
      for (let t = 34; t > 0.3; t -= 0.25) {
        if (blocked(c.x + dx * t, c.z + dz * t)) { hi = t; lo = prev; break; }
        prev = t;
      }
      if (hi === null) continue;
      for (let it = 0; it < 8; it++) {
        const mid = (lo + hi) / 2;
        if (blocked(c.x + dx * mid, c.z + dz * mid)) hi = mid; else lo = mid;
      }
      curve.push([c.x + dx * hi, c.z + dz * hi]);
    }

    const draw = (poly, color, lift) => {
      if (!poly.length) return;
      const pts = poly.map((p) => new THREE.Vector3(p[0], isl.sampleTerrain(p[0], p[1]) + lift, p[1]));
      const loop = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color, depthTest: false })
      );
      loop.renderOrder = 999;
      isl.scene.add(loop);
    };
    draw(oldHull, 0xff2020, 0.45);
    if (curve.length > 2) draw(curve, 0x20ff40, 0.35);

    const render = (cam) => { isl.renderer.render(isl.scene, cam); return isl.renderer.domElement.toDataURL('image/png'); };
    const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 20000);
    cam.position.set(c.x, g0 + 90, c.z + 0.1);
    cam.lookAt(c.x, g0, c.z);
    cam.updateProjectionMatrix();
    const url = render(cam);
    let oldR = 0, newR = 0;
    for (const p of oldHull) oldR = Math.max(oldR, Math.hypot(p[0] - c.x, p[1] - c.z));
    for (const p of curve) newR = Math.max(newR, Math.hypot(p[0] - c.x, p[1] - c.z));
    return { x: +c.x.toFixed(1), z: +c.z.toFixed(1), oldVerts: oldHull.length, oldMaxR: +oldR.toFixed(2), newMaxR: +newR.toFixed(2), newPts: curve.length, url };
  }, idx);

  fs.writeFileSync(`${OUT}\\${tag}_top.png`, Buffer.from(out.url.split(',')[1], 'base64'));
  delete out.url;
  console.log(JSON.stringify(out));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
