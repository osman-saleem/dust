// Measures how well each collider's blocking boundary matches the rendered
// mesh surface over the player's body height, without simulating walking.
//
// Along a ray from the object's centre the collider stops the player's body at
// the polygon's ray exit.  The body edge is therefore at  tExit  from the
// centre while the visible surface sits at  s.  The signed error is
//      err = tExit - s
//   err > 0 : collider stops the player early (gap between body and rock)
//   err < 0 : collider lets the body sink into the visible mesh
//
// Run: node dbg/hitfit.js [rockLimit] [logLimit] [dirs]
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';

const rockLimit = Number(process.argv[2] || 160);
const logLimit = Number(process.argv[3] || 80);
const DIRS = Number(process.argv[4] || 24);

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

  const out = await page.evaluate(async (rockLimit, logLimit, DIRS) => {
    const THREE = await import('three');
    const isl = window.__island;
    const PR = 0.6;
    // Body samples above the feet; the top one is just under eye height.
    const HEIGHTS = [0.05, 0.35, 0.65, 0.95, 1.25, 1.55, 1.78];

    const inst = [];
    isl.scene.traverse((o) => {
      if (!o.isInstancedMesh) return;
      const type = o.geometry.type;
      for (let i = 0; i < o.count; i++) {
        const m = new THREE.Matrix4();
        o.getMatrixAt(i, m);
        inst.push({ type, geo: o.geometry, m, count: o.count, x: m.elements[12], z: m.elements[14] });
      }
    });
    const rockInst = inst.filter((r) => /Icosahedron|Dodecahedron/.test(r.type));
    const logInst = inst.filter((r) => r.count === isl.logCount && r.type === 'CylinderGeometry');

    const key = (x, z) => x.toFixed(3) + '|' + z.toFixed(3);
    const rockMap = new Map();
    for (const r of rockInst) rockMap.set(key(r.x, r.z), r);
    const logMap = new Map();
    for (const r of logInst) {
      const k = key(r.x, r.z);
      if (!logMap.has(k)) logMap.set(k, []);
      logMap.get(k).push(r);
    }

    // Distance from the polygon origin to where a ray leaves the polygon.
    // The origin is inside every asset footprint, so exactly one edge gives a
    // positive exit parameter.
    const rayExit = (poly, cx, cz, dx, dz) => {
      let best = Infinity;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const ex = b[0] - a[0], ez = b[1] - a[1];
        const denom = dx * ez - dz * ex;
        if (Math.abs(denom) < 1e-12) continue;
        const ax = a[0] - cx, az = a[1] - cz;
        const t = (ax * ez - az * ex) / denom;
        const u = (ax * dz - az * dx) / denom;
        if (t > 1e-6 && u >= -1e-6 && u <= 1 + 1e-6 && t < best) best = t;
      }
      return best;
    };

    const probeMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    const raycaster = new THREE.Raycaster();
    raycaster.far = 400;
    const origin = new THREE.Vector3();
    const dir = new THREE.Vector3();

    const makeProbe = (geo, m) => {
      const g = geo.clone().applyMatrix4(m);
      const mesh = new THREE.Mesh(g, probeMat);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrixWorld(true);
      return mesh;
    };
    const surfaceDist = (mesh, x, z, y, dx, dz) => {
      origin.set(x, y, z);
      dir.set(dx, 0, dz);
      raycaster.set(origin, dir);
      const hits = raycaster.intersectObject(mesh, false);
      return hits.length ? hits[0].distance : -1;
    };

    // Distance from an XZ point to the mesh's horizontal cross-section at
    // world height y (i.e. to the silhouette of the rock at that height).
    // Works whether the point is inside or outside the silhouette.
    const sectionDist = (geo, y, px, pz) => {
      const pos = geo.attributes.position;
      const idx = geo.index;
      const triCount = idx ? idx.count / 3 : Math.floor(pos.count / 3);
      const V = [[0, 0], [0, 0], [0, 0]];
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
          const dx0 = pts[i][0] - px, dz0 = pts[i][1] - pz;
          const d2 = dx0 * dx0 + dz0 * dz0;
          if (d2 < best) best = d2;
        }
        if (pts.length >= 2) {
          const a = pts[0], b = pts[pts.length - 1];
          const ex = b[0] - a[0], ez = b[1] - a[1];
          const l2 = ex * ex + ez * ez;
          let u = l2 > 1e-12 ? ((px - a[0]) * ex + (pz - a[1]) * ez) / l2 : 0;
          u = u < 0 ? 0 : u > 1 ? 1 : u;
          const dx0 = px - (a[0] + ex * u), dz0 = pz - (a[1] + ez * u);
          const d2 = dx0 * dx0 + dz0 * dz0;
          if (d2 < best) best = d2;
        }
      }
      return Math.sqrt(best);
    };

    // ---- rocks ----
    // Replicate the game: march the body straight in from outside, feet on the
    // terrain, selecting only the slices the body height overlaps. The first
    // point where the body disk touches a slice is where the game stops it.
    // Then measure, from that point, the distance to the visible surface in
    // front of the body: gap < 0 means the body is sunk into the mesh.
    const rockCols = isl.colliders.filter((c) => c.t === 3);
    const step = Math.max(1, Math.floor(rockCols.length / rockLimit));
    const rocks = [];
    const H = 1.8;
    const distToPoly = (poly, x, z) => {
      let best = Infinity;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const ex = b[0] - a[0], ez = b[1] - a[1];
        const l2 = ex * ex + ez * ez;
        let t = l2 > 1e-12 ? ((x - a[0]) * ex + (z - a[1]) * ez) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const dx = x - (a[0] + ex * t), dz = z - (a[1] + ez * t);
        const d2 = dx * dx + dz * dz;
        if (d2 < best) best = d2;
      }
      return Math.sqrt(best);
    };
    const blockedAt = (c, x, z, feet) => {
      const lo = feet, hi = feet + H;
      for (const s of c.levels) {
        if (s.y >= lo && s.y <= hi && distToPoly(s.poly, x, z) < PR) return true;
      }
      return false;
    };
    for (let i = 0; i < rockCols.length; i += step) {
      const c = rockCols[i];
      if (!Array.isArray(c.levels) || !c.levels.length) continue;
      const r = rockMap.get(key(c.x, c.z));
      if (!r) { rocks.push({ i, missing: true }); continue; }
      const mesh = makeProbe(r.geo, r.m);
      let worstEarly = -Infinity, worstSink = Infinity, sum = 0, n = 0, misses = 0, through = 0;
      for (let k = 0; k < DIRS; k++) {
        const a = (k / DIRS) * Math.PI * 2;
        const dx = Math.cos(a), dz = Math.sin(a);
        // Find first contact coming in from 45 m.
        let prev = 45, contact = null;
        for (let t = 45; t > 0.25; t -= 0.5) {
          const x = c.x + dx * t, z = c.z + dz * t;
          if (blockedAt(c, x, z, isl.sampleTerrain(x, z))) { contact = t; break; }
          prev = t;
        }
        if (contact === null) { through++; continue; }
        for (let it = 0; it < 8; it++) {
          const mid = (prev + contact) / 2;
          const x = c.x + dx * mid, z = c.z + dz * mid;
          if (blockedAt(c, x, z, isl.sampleTerrain(x, z))) contact = mid;
          else prev = mid;
        }
        const px = c.x + dx * contact, pz = c.z + dz * contact;
        const feet = isl.sampleTerrain(px, pz);
        let clearance = Infinity;
        for (const h of HEIGHTS) {
          const d = sectionDist(mesh.geometry, feet + h, px, pz);
          if (d < clearance) clearance = d;
        }
        if (!Number.isFinite(clearance)) { misses++; continue; }
        const gap = clearance - PR;
        if (gap > worstEarly) worstEarly = gap;
        if (gap < worstSink) worstSink = gap;
        sum += gap; n++;
      }
      rocks.push({
        i, x: +c.x.toFixed(1), z: +c.z.toFixed(1), levels: c.levels.length,
        early: +worstEarly.toFixed(2), sink: +worstSink.toFixed(2),
        mean: +(n ? sum / n : 0).toFixed(2), n, misses, through,
      });
    }

    // ---- logs: ground-projected footprint ----
    const logCols = isl.colliders.filter((c) => c.t === 2);
    const logStep = Math.max(1, Math.floor(isl.logPositions.length / logLimit));
    const logs = [];
    const v = new THREE.Vector3();
    for (let i = 0; i < isl.logPositions.length; i += logStep) {
      const p = isl.logPositions[i];
      const c = logCols[i];
      if (!c || c.t !== 2 || !Array.isArray(c.poly)) { logs.push({ i, missing: true }); continue; }
      const list = logMap.get(key(c.x, c.z)) || [];
      let r = list.find((q) => Math.abs(q.m.elements[13] - p.y) < 1e-3) || list[0];
      if (!r) { logs.push({ i, missing: true }); continue; }
      const gp = r.geo.attributes.position;
      const projected = [];
      for (let j = 0; j < gp.count; j++) {
        v.set(gp.getX(j), gp.getY(j), gp.getZ(j)).applyMatrix4(r.m);
        projected.push([v.x, v.z]);
      }
      // hull of the projected log
      projected.sort((a1, b1) => a1[0] - b1[0] || a1[1] - b1[1]);
      const cross = (o, a1, b1) => (a1[0] - o[0]) * (b1[1] - o[1]) - (a1[1] - o[1]) * (b1[0] - o[0]);
      const lower = [];
      for (const q of projected) {
        while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
        lower.push(q);
      }
      const upper = [];
      for (let j = projected.length - 1; j >= 0; j--) {
        const q = projected[j];
        while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
        upper.push(q);
      }
      const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
      let worstEarly = -Infinity, worstSink = Infinity, sum = 0, n = 0;
      for (let k = 0; k < DIRS; k++) {
        const a = (k / DIRS) * Math.PI * 2;
        const dx = Math.cos(a), dz = Math.sin(a);
        const tCol = rayExit(c.poly, c.x, c.z, dx, dz);
        const tMesh = rayExit(hull, c.x, c.z, dx, dz);
        if (!Number.isFinite(tCol) || !Number.isFinite(tMesh)) continue;
        const err = tCol - tMesh;
        if (err > worstEarly) worstEarly = err;
        if (err < worstSink) worstSink = err;
        sum += err; n++;
      }
      logs.push({ i, x: +c.x.toFixed(1), z: +c.z.toFixed(1), len: +(c.hl * 2).toFixed(1), r0: +c.r0.toFixed(2), verts: c.poly.length, early: +worstEarly.toFixed(2), sink: +worstSink.toFixed(2), mean: +(n ? sum / n : 0).toFixed(2), n, misses: 0 });
    }

    const summary = (arr) => {
      const ok = arr.filter((a) => !a.missing);
      const absSorted = ok.map((a) => Math.max(Math.abs(a.early), Math.abs(a.sink))).sort((x, y) => x - y);
      const pct = (p) => absSorted.length ? +absSorted[Math.min(absSorted.length - 1, Math.floor(absSorted.length * p))].toFixed(2) : 0;
      return {
        n: ok.length,
        earlyWorst: +Math.max(...ok.map((a) => a.early)).toFixed(2),
        sinkWorst: +Math.min(...ok.map((a) => a.sink)).toFixed(2),
        p50: pct(0.5), p90: pct(0.9), p99: pct(0.99),
        misses: ok.reduce((s, a) => s + a.misses, 0),
        through: ok.reduce((s, a) => s + (a.through || 0), 0),
      };
    };

    const worstRocks = rocks.filter((r) => !r.missing)
      .sort((a, b) => Math.max(Math.abs(b.early), Math.abs(b.sink)) - Math.max(Math.abs(a.early), Math.abs(a.sink)))
      .slice(0, 8);
    const worstLogs = logs.filter((r) => !r.missing)
      .sort((a, b) => Math.max(Math.abs(b.early), Math.abs(b.sink)) - Math.max(Math.abs(a.early), Math.abs(a.sink)))
      .slice(0, 8);

    return {
      rockCount: rockCols.length, boulderCount: isl.boulderCount,
      logCount: isl.logCount, branchCount: isl.branchCount,
      rockSummary: summary(rocks), logSummary: summary(logs),
      worstRocks, worstLogs,
    };
  }, rockLimit, logLimit, DIRS);

  console.log(JSON.stringify(out, null, 2));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
