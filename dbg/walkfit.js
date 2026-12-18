// Walks the player into boulders and logs in the live game and measures the
// body's clearance to the rendered mesh at the stopping point.
//   clearance = distance from the body centre to the nearest mesh surface
//   gap       = clearance - PLAYER_RADIUS
// A good hitbox leaves gap ~0 (body just touching); gap > 0 = invisible wall,
// gap < 0 = body sunk into the mesh.
// Run: node dbg/walkfit.js [rocks] [logs] [dirsPerObject]
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const nRocks = Number(process.argv[2] || 6);
const nLogs = Number(process.argv[3] || 5);
const DIRS = Number(process.argv[4] || 4);

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error') console.log('PAGE ERR', m.text()); });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.colliders', { timeout: 60000 });

  const out = await page.evaluate(async (nRocks, nLogs, DIRS) => {
    const THREE = await import('three');
    const isl = window.__island;
    const PR = 0.6;
    const HEIGHTS = [0.05, 0.35, 0.65, 0.95, 1.25, 1.55, 1.78];
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    const inst = [];
    isl.scene.traverse((o) => {
      if (!o.isInstancedMesh) return;
      for (let i = 0; i < o.count; i++) {
        const m = new THREE.Matrix4();
        o.getMatrixAt(i, m);
        inst.push({ type: o.geometry.type, geo: o.geometry, m, count: o.count, x: m.elements[12], z: m.elements[14] });
      }
    });
    const rocks = inst.filter((r) => /Icosahedron|Dodecahedron/.test(r.type));
    const logs = inst.filter((r) => r.count === isl.logCount && r.type === 'CylinderGeometry');
    const key = (x, z) => x.toFixed(2) + '|' + z.toFixed(2);
    const rockMap = new Map();
    for (const r of rocks) rockMap.set(key(r.x, r.z), r);
    const logMap = new Map();
    for (const r of logs) logMap.set(key(r.x, r.z), r);

    // World-space geometry for a mesh instance, and the distance from an XZ
    // point to its horizontal cross-section at world height y.
    const worldGeo = (geo, m) => geo.clone().applyMatrix4(m);
    const sectionDist = (geo, y, px, pz) => {
      const pos = geo.attributes.position;
      const idx = geo.index;
      const triCount = idx ? idx.count / 3 : Math.floor(pos.count / 3);
      const V = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      let best = Infinity;
      for (let t = 0; t < triCount; t++) {
        let lo = Infinity, hi = -Infinity;
        for (let k = 0; k < 3; k++) {
          const vi = idx ? idx.getX(t * 3 + k) : t * 3 + k;
          V[k][0] = pos.getX(vi); V[k][1] = pos.getY(vi); V[k][2] = pos.getZ(vi);
          if (V[k][1] < lo) lo = V[k][1];
          if (V[k][1] > hi) hi = V[k][1];
        }
        if (y < lo || y > hi) continue;
        const pts = [];
        for (let e = 0; e < 3; e++) {
          const p = V[e], q = V[(e + 1) % 3];
          if (p[1] === q[1]) continue;
          const u = (y - p[1]) / (q[1] - p[1]);
          if (u < 0 || u > 1) continue;
          pts.push([p[0] + (q[0] - p[0]) * u, p[2] + (q[2] - p[2]) * u]);
        }
        for (let i = 0; i < pts.length; i++) {
          const dx = pts[i][0] - px, dz = pts[i][1] - pz;
          const d2 = dx * dx + dz * dz;
          if (d2 < best) best = d2;
        }
        if (pts.length >= 2) {
          const a = pts[0], b = pts[pts.length - 1];
          const ex = b[0] - a[0], ez = b[1] - a[1];
          const l2 = ex * ex + ez * ez;
          let u = l2 > 1e-12 ? ((px - a[0]) * ex + (pz - a[1]) * ez) / l2 : 0;
          u = u < 0 ? 0 : u > 1 ? 1 : u;
          const dx = px - (a[0] + ex * u), dz = pz - (a[1] + ez * u);
          const d2 = dx * dx + dz * dz;
          if (d2 < best) best = d2;
        }
      }
      return Math.sqrt(best);
    };
    const clearance = (geo, px, pz, feet) => {
      let best = Infinity;
      for (const h of HEIGHTS) {
        const d = sectionDist(geo, feet + h, px, pz);
        if (d < best) best = d;
      }
      return best;
    };

    const walk = async (x, z, yaw, ms) => {
      isl.warp(x, z);
      isl.setYaw(yaw);
      isl.keys['KeyW'] = true;
      await sleep(ms);
      isl.keys['KeyW'] = false;
      await sleep(120);
    };

    const maxR = (c) => {
      let r = 0;
      if (c.levels) for (const lv of c.levels) for (const p of lv.poly) r = Math.max(r, Math.hypot(p[0] - c.x, p[1] - c.z));
      if (c.poly) for (const p of c.poly) r = Math.max(r, Math.hypot(p[0] - c.x, p[1] - c.z));
      return r;
    };
    // Where the collider boundary sits along direction d, from the centre.
    const rayExit = (poly, cx, cz, dx, dz) => {
      let best = Infinity;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const ex = b[0] - a[0], ez = b[1] - a[1];
        const den = dx * ez - dz * ex;
        if (Math.abs(den) < 1e-12) continue;
        const ax = a[0] - cx, az = a[1] - cz;
        const t = (ax * ez - az * ex) / den;
        const u = (ax * dz - az * dx) / den;
        if (t > 1e-6 && u >= -1e-6 && u <= 1 + 1e-6 && t < best) best = t;
      }
      return best;
    };
    const boundaryAlong = (c, dx, dz) => {
      let best = -Infinity;
      const polys = c.levels ? c.levels.map((l) => l.poly) : [c.poly];
      for (const poly of polys) {
        const e = rayExit(poly, c.x, c.z, dx, dz);
        if (Number.isFinite(e) && e > best) best = e;
      }
      return best;
    };

    const rockCols = isl.colliders.filter((c) => c.t === 3);
    const stepR = Math.max(1, Math.floor(rockCols.length / nRocks));
    const logCols = isl.colliders.filter((c) => c.t === 2 && c.r0 > 1.8);

    const results = [];
    const test = async (c, meshGeo, kind, idx) => {
      for (let k = 0; k < DIRS; k++) {
        const a = (k / DIRS) * Math.PI * 2 + idx * 0.37;
        const dx = Math.cos(a), dz = Math.sin(a);
        const edge = boundaryAlong(c, dx, dz);
        if (!Number.isFinite(edge) || edge < 0) continue;
        const startR = edge + 5;
        const sx = c.x + dx * startR;
        const sz = c.z + dz * startR;
        const yaw = Math.atan2(-(c.x - sx), -(c.z - sz));
        await walk(sx, sz, yaw, 2600);
        const p = isl.player.pos;
        const feet = isl.sampleTerrain(p.x, p.z);
        const cl = clearance(meshGeo, p.x, p.z, feet);
        const eyeGap = sectionDist(meshGeo, feet + 1.7, p.x, p.z) - PR;
        results.push({
          kind, i: idx, a: +(a * 180 / Math.PI).toFixed(0),
          x: +p.x.toFixed(1), z: +p.z.toFixed(1),
          centreDist: +Math.hypot(p.x - c.x, p.z - c.z).toFixed(2),
          edge: +edge.toFixed(2),
          gap: +(cl - PR).toFixed(2),
          eyeGap: +eyeGap.toFixed(2),
          reached: +(startR - Math.hypot(p.x - c.x, p.z - c.z)).toFixed(2),
        });
      }
    };

    for (let i = 0; i < rockCols.length; i += stepR) {
      const c = rockCols[i];
      const r = rockMap.get(key(c.x, c.z));
      if (!r) continue;
      await test(c, worldGeo(r.geo, r.m), 'rock', results.length);
    }
    for (let j = 0; j < Math.min(nLogs, logCols.length); j++) {
      const c = logCols[Math.floor((j * logCols.length) / nLogs)];
      const r = logMap.get(key(c.x, c.z));
      if (!r) continue;
      await test(c, worldGeo(r.geo, r.m), 'log', results.length);
    }
    return results;
  }, nRocks, nLogs, DIRS);

  const by = (k) => out.filter((r) => r.kind === k);
  const stat = (arr) => {
    const gaps = arr.map((r) => r.gap).sort((a, b) => a - b);
    const eyes = arr.map((r) => r.eyeGap).sort((a, b) => a - b);
    const q = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
    return {
      n: gaps.length,
      min: gaps[0], p50: q(gaps, 0.5), p90: q(gaps, 0.9), max: gaps[gaps.length - 1],
      eyeMin: eyes[0], eyeP50: q(eyes, 0.5), eyeMax: eyes[eyes.length - 1],
      sunk: gaps.filter((g) => g < -0.35).length,
      far: gaps.filter((g) => g > 1.2).length,
    };
  };
  console.log(JSON.stringify({ rocks: stat(by('rock')), logs: stat(by('log')), worst: out.slice().sort((a, b) => a.gap - b.gap).slice(0, 8), furthest: out.slice().sort((a, b) => b.gap - a.gap).slice(0, 8) }, null, 2));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
