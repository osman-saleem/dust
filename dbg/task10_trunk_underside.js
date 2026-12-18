// Task 10 probe: every tree species' main trunk has a solid closed bottom
// face, so a felled tree tipping over never reveals a see-through underside.
// Run: node dbg/task10_trunk_underside.js   (expects http://localhost:8021 serving)
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.treeModels', { timeout: 60000 });
  await new Promise((r) => setTimeout(r, 350));

  const r = await page.evaluate(async () => {
    const THREE = await import('three'); const isl = window.__island;
    const out = [];
    for (const S of isl.treeModels.species) {
      const tm = isl.scene.getObjectByName('tree_' + S.id + '_trunk_3d');
      const cm = isl.scene.getObjectByName('tree_' + S.id + '_canopy_3d');
      const geo = tm.geometry, pos = geo.attributes.position, idx = geo.index;
      const triCount = idx ? idx.count / 3 : pos.count / 3;
      let bottomTris = 0, bottomArea = 0, bottomRadius = 0, mostUpFacingBottom = -1, bottomMinY = Infinity, bottomMaxY = -Infinity, bottomVertices = new Set();
      const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), ab = new THREE.Vector3(), ac = new THREE.Vector3(), N = new THREE.Vector3();
      for (let ti = 0; ti < triCount; ti++) {
        const ia = idx ? idx.getX(ti * 3) : ti * 3, ib = idx ? idx.getX(ti * 3 + 1) : ti * 3 + 1, ic = idx ? idx.getX(ti * 3 + 2) : ti * 3 + 2;
        a.fromBufferAttribute(pos, ia); b.fromBufferAttribute(pos, ib); c.fromBufferAttribute(pos, ic);
        ab.subVectors(b, a); ac.subVectors(c, a); N.crossVectors(ab, ac); const twice = N.length(); if (twice < 1e-10) continue;
        N.multiplyScalar(1 / twice);
        const cy = (a.y + b.y + c.y) / 3;
        if (cy < 0.02 && N.y < -0.5) {
          bottomTris++; bottomArea += twice / 2;
          mostUpFacingBottom = Math.max(mostUpFacingBottom, N.y);
          for (const v of [a, b, c]) { bottomRadius = Math.max(bottomRadius, Math.hypot(v.x, v.z)); bottomMinY = Math.min(bottomMinY, v.y); bottomMaxY = Math.max(bottomMaxY, v.y); }
          bottomVertices.add(ia); bottomVertices.add(ib); bottomVertices.add(ic);
        }
      }
      // A real front-face raycast from underneath, at the centre and several
      // points across the disk: each must hit the solid bottom lid at y≈0.
      const testMesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.FrontSide }));
      testMesh.updateMatrixWorld(true);
      const rc = new THREE.Raycaster();
      const rays = [];
      const pts = [[0, 0], [bottomRadius * 0.55, 0], [-bottomRadius * 0.55, 0], [0, bottomRadius * 0.55], [0, -bottomRadius * 0.55], [bottomRadius * 0.35, bottomRadius * 0.35], [-bottomRadius * 0.35, -bottomRadius * 0.35]];
      for (const [x, z] of pts) {
        rc.set(new THREE.Vector3(x, -2, z), new THREE.Vector3(0, 1, 0));
        const hits = rc.intersectObject(testMesh, false);
        const h = hits[0];
        rays.push(h ? { x: +x.toFixed(3), z: +z.toFixed(3), hitY: +h.point.y.toFixed(5), dist: +h.distance.toFixed(5), normalY: +h.face.normal.y.toFixed(3) } : { x: +x.toFixed(3), z: +z.toFixed(3), hit: false });
      }
      out.push({
        id: S.id, trees: S.trees, triangles: triCount, trunkVertices: pos.count, material: tm.material.type, hasTexture: !!tm.material.map,
        bottomTris, bottomArea: +bottomArea.toFixed(5), bottomRadius: +bottomRadius.toFixed(4), bottomMinY: +bottomMinY.toFixed(6), bottomMaxY: +bottomMaxY.toFixed(6), mostUpFacingBottom: +mostUpFacingBottom.toFixed(4), bottomVertices: bottomVertices.size,
        rays, allRaysHitLid: rays.every((q) => q.hitY !== undefined && Math.abs(q.hitY) < 1e-4 && q.normalY < -0.5),
        canopyTris: cm.geometry.index ? cm.geometry.index.count / 3 : cm.geometry.attributes.position.count / 3,
      });
    }
    return out;
  });

  let fails = 0;
  const check = (name, ok) => { if (!ok) fails++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name); };
  for (const s of r) console.log(s.id + ': trunkTris=' + s.triangles + ' bottomFacingTris=' + s.bottomTris + ' bottomArea=' + s.bottomArea + 'm² bottomRadius=' + s.bottomRadius + 'm bottomY=' + s.bottomMinY + '..' + s.bottomMaxY + ' maxNormalY=' + s.mostUpFacingBottom + ' raysHit=' + s.rays.filter((q) => q.hitY !== undefined && Math.abs(q.hitY) < 1e-4).length + '/' + s.rays.length);
  check('all four tree species still present with live textured instanced trunk meshes', r.length === 4 && r.map((s) => s.id).join(',') === 'pine,birch,maple,spruce' && r.every((s) => s.trees > 5000 && s.material === 'MeshStandardMaterial' && s.hasTexture));
  check('every species trunk now contains a solid bottom lid made of downward-facing triangles at y=0 (8–10-triangle fan; tri count ' + r.map((s) => s.bottomTris).join('/') + ')', r.every((s) => s.bottomTris >= 8 && s.bottomVertices >= 9));
  check('whole disk is covered with real area, not a thin rim: bottom area ' + r.map((s) => s.bottomArea).join('/') + ' m² matches each trunk foot radius ' + r.map((s) => s.bottomRadius).join('/') + ' m', r.every((s) => s.bottomArea > 0.15 && s.bottomRadius > 0.22 && s.bottomArea > 0.70 * Math.PI * s.bottomRadius * s.bottomRadius * 0.78));
  check('bottom cap is flat at local y≈0 and faces straight down (so it is the lit/textured underside seen when the tree tips)', r.every((s) => Math.abs(s.bottomMaxY) < 1e-5 && Math.abs(s.bottomMinY) < 1e-5 && s.mostUpFacingBottom < -0.9));
  check('front-face raycasts from underneath hit the solid bottom lid at every tested point across the disk (centre + inner ring) — no see-through hole', r.every((s) => s.allRaysHitLid));
  check('the closed main trunk belongs to every one of the ' + r.reduce((a, s) => a + s.trees, 0) + ' live trees (same shared trunk geometry; no placement/tree count changes)', r.reduce((a, s) => a + s.trees, 0) === 26683 && r.every((s) => s.canopyTris > 500));
  check('no page errors', errs.length === 0);
  if (errs.length) console.log(errs.slice(0, 5));
  console.log(fails === 0 ? 'ALL PASS' : 'FAILED ' + fails);
  process.exitCode = fails ? 1 : 0;
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
