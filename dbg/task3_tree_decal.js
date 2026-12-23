// Task 3 probe: axe cut marks are 3x smaller and are real surface decals.
// The patch geometry must hug the trunk's actual triangles (including at a
// facet ridge where a flat quad used to hang in the air), and must ride along
// with the trunk when it falls.
// Run: node dbg/task3_tree_decal.js   (expects http://localhost:8021 serving)
const path = require('path');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = (process.env.BASE_URL || 'http://localhost:8021') + '/index.html';
const SHOT = path.join(__dirname, 'task3_tree_decal.png');

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.terrain', { timeout: 60000 });

  const setup = await page.evaluate(async () => {
    const THREE = await import('three');
    const isl = window.__island;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    isl.inventory.setLocked(true);
    isl.setDayTime(0.30);

    const t = isl.trees.find((x) =>
      x.state === 'alive' &&
      !isl.trees.some((y) => y !== x && Math.hypot(y.base.x - x.base.x, y.base.z - x.base.z) < 12));
    if (!t) return { error: 'no isolated tree' };
    const idx = isl.trees.indexOf(t);
    const geo = t.mesh.geometry;
    const pos = geo.attributes.position;
    const index = geo.index;
    const triCount = index ? index.count / 3 : pos.count / 3;
    const tris = [];
    const key = (v) => [v.x, v.y, v.z].map((n) => Math.round(n * 1e4)).join(',');
    const edges = new Map();
    let yMin = Infinity, yMax = -Infinity;
    for (let ti = 0; ti < triCount; ti++) {
      const ia = index ? index.getX(ti * 3) : ti * 3;
      const ib = index ? index.getX(ti * 3 + 1) : ti * 3 + 1;
      const ic = index ? index.getX(ti * 3 + 2) : ti * 3 + 2;
      const a = new THREE.Vector3().fromBufferAttribute(pos, ia);
      const b = new THREE.Vector3().fromBufferAttribute(pos, ib);
      const c = new THREE.Vector3().fromBufferAttribute(pos, ic);
      const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
      if (n.lengthSq() < 1e-12) continue;
      n.normalize();
      yMin = Math.min(yMin, a.y, b.y, c.y);
      yMax = Math.max(yMax, a.y, b.y, c.y);
      const pts = [a, b, c];
      tris.push({ pts, n });
      const ti2 = tris.length - 1;
      for (const [e0, e1] of [[0, 1], [1, 2], [2, 0]]) {
        const k = [key(pts[e0]), key(pts[e1])].sort().join('|');
        if (!edges.has(k)) edges.set(k, []);
        edges.get(k).push({ ti: ti2, e0, e1 });
      }
    }
    const instM = new THREE.Matrix4();
    t.mesh.getMatrixAt(t.inst, instM);

    // Find facet ridges (edges shared by two triangles that are not coplanar).
    const ridges = [];
    for (const [k, list] of edges) {
      if (list.length !== 2) continue;
      const A = list[0], B = list[1];
      const tA = tris[A.ti], tB = tris[B.ti];
      if (tA.n.dot(tB.n) > 0.999) continue; // internal diagonal of a flat facet
      const p0 = tA.pts[A.e0].clone(), p1 = tA.pts[A.e1].clone();
      if (Math.abs(p0.y - p1.y) < (yMax - yMin) * 0.5) continue;
      ridges.push({ A, B, p0, p1 });
    }
    if (!ridges.length) return { error: 'no facet ridge found' };
    const ridge = ridges[0];

    const groundBase = isl.groundAt(t.base.x, t.base.z);
    const localY = THREE.MathUtils.clamp((groundBase + 1.35 - t.base.y) / t.scale, yMin + 0.12, yMax - 0.12);
    // Point on the ridge at the eye-friendly height where both facets meet.
    const e0 = ridge.p0, e1 = ridge.p1;
    const f = (localY - e0.y) / (e1.y - e0.y);
    const ridgeLocal = e0.clone().lerp(e1, f);
    // The other boundary of the same flat facet: at this height its midpoint
    // is the true facet centre, safely away from every ridge.
    const nAF = tris[ridge.A.ti].n;
    const other = ridges.find((r) => r !== ridge &&
      (tris[r.A.ti].n.dot(nAF) > 0.9999 || tris[r.B.ti].n.dot(nAF) > 0.9999));
    if (!other) return { error: 'no second facet ridge' };
    const atY = (r, y) => r.p0.clone().lerp(r.p1, (y - r.p0.y) / (r.p1.y - r.p0.y));
    const centerLocal = atY(ridge, localY).add(atY(other, localY)).multiplyScalar(0.5);

    const nA = tris[ridge.A.ti].n.clone().transformDirection(instM).normalize();
    const nB = tris[ridge.B.ti].n.clone().transformDirection(instM).normalize();
    const dirA = new THREE.Vector2(nA.x, nA.z).normalize();
    const dirB = new THREE.Vector2(nA.x + nB.x, nA.z + nB.z).normalize();
    const D = 0.3 * t.scale + 1.2; // clear of the trunk collider, face ~1.3m from the eye
    const targets = {
      center: centerLocal.clone().applyMatrix4(instM),
      ridge: ridgeLocal.clone().applyMatrix4(instM),
    };
    const dirs = { center: dirA, ridge: dirB };

    const triLocal = tris.map((tr) => new THREE.Triangle(tr.pts[0], tr.pts[1], tr.pts[2]));
    const q = new THREE.Vector3();
    window.__t3 = {
      idx, targets, dirs, D, triLocal, instM: instM.clone(),
      aim: async (which) => {
        const d = dirs[which];
        isl.warp(t.base.x + d.x * D, t.base.z + d.y * D);
        await sleep(240);
        const eye = isl.camera.position;
        const tg = targets[which];
        const dx = tg.x - eye.x, dy = tg.y - eye.y, dz = tg.z - eye.z;
        isl.setYaw(Math.atan2(-dx, -dz));
        isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
        await sleep(180);
        return {
          eye: eye.toArray(), dist: +Math.hypot(dx, dy, dz).toFixed(3),
          poseDist: +isl.player.pos.distanceTo(new THREE.Vector3(t.base.x, t.base.y, t.base.z)).toFixed(3),
        };
      },
      swingOnce: async () => {
        while (isl.swinging) await sleep(16);
        const before = t.health;
        isl.swing();
        const t0 = performance.now();
        while (t.health >= before && performance.now() - t0 < 2500) await sleep(8);
        return { before, after: t.health, decals: t.decals.length, state: t.state };
      },
      stats: (di) => {
        const d = t.decals[di];
        if (!d) return null;
        const m = d.mesh;
        m.updateMatrixWorld(true);
        const g = m.geometry;
        const ap = g.attributes.position, au = g.attributes.uv, an = g.attributes.normal;
        const inv = t.matrix0.clone().invert();
        const toLocal = new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld);
        const localVerts = [];
        const worldVerts = [];
        for (let i = 0; i < ap.count; i++) {
          const v = new THREE.Vector3().fromBufferAttribute(ap, i);
          worldVerts.push(v.clone().applyMatrix4(m.matrixWorld));
          localVerts.push(v.clone().applyMatrix4(toLocal));
        }
        let maxSpanWorld = 0;
        for (let i = 0; i < worldVerts.length; i++)
          for (let j = i + 1; j < worldVerts.length; j++)
            maxSpanWorld = Math.max(maxSpanWorld, worldVerts[i].distanceTo(worldVerts[j]));
        let maxSurfErrLocal = 0;
        for (const p of localVerts) {
          let best = Infinity;
          for (const tr of triLocal) {
            tr.closestPointToPoint(p, q);
            best = Math.min(best, p.distanceTo(q));
          }
          maxSurfErrLocal = Math.max(maxSurfErrLocal, best);
        }
        let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
        for (let i = 0; i < au.count; i++) {
          uMin = Math.min(uMin, au.getX(i)); uMax = Math.max(uMax, au.getX(i));
          vMin = Math.min(vMin, au.getY(i)); vMax = Math.max(vMax, au.getY(i));
        }
        const normals = [];
        for (let i = 0; i < an.count; i += 3) {
          const nx = an.getX(i), ny = an.getY(i), nz = an.getZ(i);
          if (!normals.some((n) => Math.abs(n[0] - nx) + Math.abs(n[1] - ny) + Math.abs(n[2] - nz) < 0.02))
            normals.push([nx, ny, nz]);
        }
        return {
          vertices: ap.count, triangles: ap.count / 3,
          maxSpanWorld: +maxSpanWorld.toFixed(4),
          maxSpanOverScale: +(maxSpanWorld / t.scale).toFixed(4),
          maxSurfErrLocal: +maxSurfErrLocal.toFixed(5),
          maxSurfErrWorld: +(maxSurfErrLocal * t.scale).toFixed(4),
          uv: [uMin, uMax, vMin, vMax].map((x) => +x.toFixed(3)),
          normals: normals.length,
          matrixAutoUpdate: m.matrixAutoUpdate,
          inScene: m.parent === isl.scene,
        };
      },
      alignDuringFall: () => {
        const arr = t.mesh.instanceMatrix.array;
        const off = t.inst * 16;
        let maxDiff = 0;
        for (const d of t.decals) {
          const e = d.mesh.matrix.elements;
          for (let j = 0; j < 16; j++) maxDiff = Math.max(maxDiff, Math.abs(e[j] - arr[off + j]));
        }
        return { state: t.state, decals: t.decals.length, maxDiff };
      },
    };
    return {
      idx, species: isl.species[t.sp].id, scale: +t.scale.toFixed(3), localY: +localY.toFixed(3),
      tris: tris.length, ridgeWorldNormalA: nA.toArray().map((x) => +x.toFixed(3)),
      ridgeWorldNormalB: nB.toArray().map((x) => +x.toFixed(3)),
    };
  });

  if (!setup || setup.error) {
    console.error('SETUP FAILED', setup);
    await browser.close();
    process.exit(1);
  }
  console.log('setup', JSON.stringify(setup));

  const aimC = await page.evaluate(() => window.__t3.aim('center'));
  console.log('aim center', JSON.stringify(aimC));
  const hitC = await page.evaluate(() => window.__t3.swingOnce());
  console.log('hit center', JSON.stringify(hitC));
  const statC = await page.evaluate(() => window.__t3.stats(0));
  console.log('center decal', JSON.stringify(statC));

  const aimR = await page.evaluate(() => window.__t3.aim('ridge'));
  console.log('aim ridge', JSON.stringify(aimR));
  const hitR = await page.evaluate(() => window.__t3.swingOnce());
  console.log('hit ridge', JSON.stringify(hitR));
  const statR = await page.evaluate(() => window.__t3.stats(1));
  console.log('ridge decal', JSON.stringify(statR));
  await new Promise((r) => setTimeout(r, 350));
  await page.screenshot({ path: SHOT });

  // Fell the same tree and make sure every painted mark follows the trunk.
  const remaining = [];
  for (let i = 0; i < 18; i++) remaining.push(await page.evaluate(() => window.__t3.swingOnce()));
  const lastHit = remaining[remaining.length - 1];
  console.log('last hit', JSON.stringify(lastHit));
  const align0 = await page.evaluate(() => window.__t3.alignDuringFall());
  await new Promise((r) => setTimeout(r, 420));
  const align1 = await page.evaluate(() => window.__t3.alignDuringFall());
  console.log('fall alignment', JSON.stringify({ align0, align1 }));
  await page.waitForFunction((i) => window.__island.trees[i].state === 'gone', { timeout: 12000, polling: 100 }, setup.idx).catch(() => {});
  const gone = await page.evaluate(() => {
    const t = window.__island.trees[window.__t3.idx];
    return { state: t.state, decals: t.decals.length };
  });
  console.log('after fall', JSON.stringify(gone));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));

  const near = (v, t, tol) => v !== undefined && Math.abs(v - t) <= tol;
  const checks = [
    ['setup found a tree and targeted both a facet centre and a facet ridge', !setup.error && setup.tris > 0 && aimC.dist < 4 && aimR.dist < 4],
    ['mid-facet hit landed on the tree and created one decal', hitC.after === hitC.before - 1 && hitC.decals === 1],
    ['ridge hit landed on the tree and created a second decal', hitR.after === hitR.before - 1 && hitR.decals === 2],
    ['tree decal is 3x smaller: full width is 0.10 model units (diagonal ~0.1414*scale)', statC && near(statC.maxSpanOverScale, Math.SQRT2 * 0.1, 0.012)],
    ['ridge decal also stays within the tiny new footprint (chord across bent facets <0.18 units)', statR && statR.maxSpanOverScale <= 0.18],
    ['mid-facet decal vertices lie on the actual trunk surface (only the 0.002-unit paint lift)', statC && statC.maxSurfErrLocal <= 0.0025],
    ['ridge decal hugs the actual trunk surface instead of floating past the edge', statR && statR.maxSurfErrLocal <= 0.0025],
    ['ridge decal is clipped onto both facets meeting at the ridge', statR && statR.normals >= 2 && statR.triangles > statC.triangles - 1],
    ['decal UVs stay inside the texture and the mesh is a non-auto-updated local-space mesh in the scene', statC && statR && statC.uv.every((u) => u >= 0 && u <= 1) && statR.uv.every((u) => u >= 0 && u <= 1) && statC.matrixAutoUpdate === false && statR.inScene],
    ['all 20 hits felled the tree and every hit left a decal in the scene', lastHit && lastHit.after === 0 && lastHit.state === 'falling' && lastHit.decals === 20],
    ['decal matrices follow the falling trunk instance (float32 instance storage tolerance)', align0.state === 'falling' && align0.decals === 20 && align0.maxDiff < 0.001],
    ['decal matrices still match the rotated falling trunk later', align1.state === 'falling' && align1.maxDiff < 0.001],
    ['fallen tree cleanup removes all decals', gone.state === 'gone' && gone.decals === 0],
    ['no page errors', errs.length === 0],
  ];
  let pass = true;
  for (const [name, ok] of checks) {
    console.log((ok ? 'PASS' : 'FAIL') + '  ' + name);
    if (!ok) pass = false;
  }
  console.log(pass ? 'ALL PASS' : 'FAIL');
  await browser.close();
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
