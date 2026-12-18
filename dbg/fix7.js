// Verification probes for the seven placement/collision fixes.
// Run: node dbg/fix7.js   (expects http://localhost:8021 already serving)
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
  await page.setViewport({ width: 900, height: 620 });
  page.on('console', (m) => { if (m.type() === 'error') console.log('PAGE ERR', m.text()); });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 60000 });

  const r = await page.evaluate(async () => {
    const isl = window.__island, B = isl.build;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const raf = () => new Promise((res) => requestAnimationFrame(res));
    const h = (x, z) => isl.sampleTerrain(x, z);
    const HALF3 = Math.sqrt(3) / 2; // TRI_R/2, centroid-to-edge of the triangle
    const res = {};
    let SECTION = 'setup';
    try {

    // ---- shared geometry helpers (mirror main.js) ------------------------
    const edgeOf = (poly, k) => [poly[k], poly[(k + 1) % poly.length]];
    const midOf = (poly, k) => { const [a, b] = edgeOf(poly, k); return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; };
    const normalOf = (poly, k) => {
      const [a, b] = edgeOf(poly, k);
      const ex = b[0] - a[0], ez = b[1] - a[1], l = Math.hypot(ex, ez) || 1;
      return [ez / l, -ex / l];
    };
    const segDist = (p, a, b) => {
      const ex = b[0] - a[0], ez = b[1] - a[1], l2 = ex * ex + ez * ez;
      let t = l2 > 1e-12 ? ((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(p[0] - (a[0] + ex * t), p[1] - (a[1] + ez * t));
    };
    // Gap between two polygons' shared face: matching edge midpoints, then
    // the largest endpoint-to-shared-edge distance on either side.
    const flushGap = (p1, p2) => {
      let best = Infinity;
      for (let i = 0; i < p1.length; i++) for (let j = 0; j < p2.length; j++) {
        const m1 = midOf(p1, i), m2 = midOf(p2, j);
        if (Math.hypot(m1[0] - m2[0], m1[1] - m2[1]) > 1e-6) continue;
        const [a1, b1] = edgeOf(p1, i), [a2, b2] = edgeOf(p2, j);
        const d = Math.max(segDist(a1, a2, b2), segDist(b1, a2, b2),
          segDist(a2, a1, b1), segDist(b2, a1, b1));
        best = Math.min(best, d);
      }
      return best === Infinity ? null : +best.toFixed(9);
    };
    const polyDist = (poly, x, z) => {
      let best = Infinity;
      for (let k = 0; k < poly.length; k++) {
        const [a, b] = edgeOf(poly, k);
        const d = segDist([x, z], a, b);
        if (d < best) best = d;
      }
      return best;
    };
    const inPoly = (p, poly) => {
      let s = 0;
      for (let k = 0; k < poly.length; k++) {
        const a = poly[k], b = poly[(k + 1) % poly.length];
        const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
        if (cross > 1e-9) s |= 1; else if (cross < -1e-9) s |= 2;
      }
      return s !== 3;
    };
    const clearOfScenery = (x, z, rad) => {
      if (Math.hypot(x - isl.cabin.x, z - isl.cabin.z) < 25) return false;
      for (const t of isl.trees) if (t.state === 'alive' && Math.hypot(t.col.x - x, t.col.z - z) < rad) return false;
      for (const b of isl.boulderPositions) if (Math.hypot(b.x - x, b.z - z) < rad) return false;
      return true;
    };
    const findFlat = () => {
      for (let rad = 120; rad <= 1600; rad += 50)
        for (let a = 0; a < 6.283; a += 0.3) {
          const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
          if (!clearOfScenery(x, z, 10)) continue;
          let mn = 1e9, mx = -1e9;
          for (let k = 0; k < 16; k++) {
            const aa = (k * Math.PI) / 8;
            mn = Math.min(mn, h(x + Math.cos(aa) * 4.5, z + Math.sin(aa) * 4.5));
            mx = Math.max(mx, h(x + Math.cos(aa) * 4.5, z + Math.sin(aa) * 4.5));
          }
          if (mx - mn <= 0.12) return { x, z };
        }
      return null;
    };
    const findSlopes = () => {
      const cands = [];
      for (let x = -2400; x <= 2400; x += 50) for (let z = -2400; z <= 2400; z += 50) {
        if (!clearOfScenery(x, z, 12)) continue;
        const h0 = h(x, z);
        for (let k = 0; k < 8; k++) {
          const a = (k * Math.PI) / 4, ux = Math.cos(a), uz = Math.sin(a);
          const d3 = h0 - h(x + ux * 3, z + uz * 3), d6 = h0 - h(x + ux * 6, z + uz * 6);
          if (d3 > 1.2 && d6 > 2.4) cands.push({ x, z, ux, uz, d3, d6 });
        }
      }
      cands.sort((p, q) => q.d6 - p.d6);
      return cands;
    };

    // ================= issue 4: tri<->sq snap has zero gap =================
    SECTION = 'i4';
    const flat1 = findFlat();
    B.clearAll();
    B.setPiece('foundation_sq');
    SECTION = 'i4.sq';
    const sq = B.placeAt('foundation_sq', { type: 'foundation_sq', x: flat1.x, z: flat1.z, yaw: 0 }).piece;
    const sqPoly = sq.poly;
    let e = 0, bestDot = -Infinity;
    for (let k = 0; k < 4; k++) { const n = normalOf(sqPoly, k); const d = n[0] * 1 + n[1] * 0; if (d > bestDot) { bestDot = d; e = k; } }
    const M0 = midOf(sqPoly, e), N0 = normalOf(sqPoly, e);
    B.setPiece('foundation_tri');
    const candsTri = B.socketsAt(M0[0] + N0[0] * HALF3, M0[1] + N0[1] * HALF3);
    const snapTri = candsTri.find((c) => c.slot.snapTo === sq.id);
    res.i4_triToSq = {
      found: !!snapTri,
      ok: !!(snapTri && snapTri.ok),
      gap: snapTri ? flushGap(sqPoly, snapTri.d.poly) : null,
    };
    // reverse direction: triangle standing, square snapping onto its edge
    B.clearAll();
    B.setPiece('foundation_tri');
    SECTION = 'i4.tri';
    const tri = B.placeAt('foundation_tri', { type: 'foundation_tri', x: flat1.x, z: flat1.z, yaw: 0 }).piece;
    let e2 = 0, bestN = [0, 999]; // steepest-downward edge normal
    for (let k = 0; k < 3; k++) { const n = normalOf(tri.poly, k); if (n[1] < bestN[1]) { bestN = n; e2 = k; } }
    const M1 = midOf(tri.poly, e2), N1 = normalOf(tri.poly, e2);
    B.setPiece('foundation_sq');
    const candsSq = B.socketsAt(M1[0] + N1[0] * 1.5, M1[1] + N1[1] * 1.5);
    const snapSq = candsSq.find((c) => c.slot.snapTo === tri.id);
    res.i4_sqToTri = {
      found: !!snapSq,
      ok: !!(snapSq && snapSq.ok),
      gap: snapSq ? flushGap(tri.poly, snapSq.d.poly) : null,
    };

    // ================= issue 1: snapped top matches target =================
    B.clearAll();
    B.setPiece('foundation_sq');
    SECTION = 'i1.fa';
    const fa = B.placeAt('foundation_sq', { type: 'foundation_sq', x: flat1.x, z: flat1.z, yaw: 0 }).piece;
    B.setPiece('foundation_tri');
    const faSnap = B.socketsAt(fa.x + 2.366, fa.z).find((c) => c.slot.snapTo === fa.id);
    SECTION = 'i1.fb';
    const fb = faSnap ? B.placeAt(faSnap.slot.type, faSnap.slot).piece : null;
    res.i1_level = {
      placed: !!fb,
      sameTop: !!(fb && Math.abs(fb.maxY - fa.maxY) < 1e-9),
      topA: +fa.maxY.toFixed(3), topB: fb ? +fb.maxY.toFixed(3) : null,
    };

    // ================= issue 1: pillar rejection on a slope =================
    const slopes = findSlopes();
    res.i1_pillar = { sites: slopes.length };
    if (slopes.length) {
      for (const s of slopes.slice(0, 8)) {
        B.clearAll();
        B.setPiece('foundation_sq');
        SECTION = 'i1.hi';
        const hi = B.placeAt('foundation_sq', { type: 'foundation_sq', x: s.x, z: s.z, yaw: 0 }).piece;
        if (!hi) continue;
        // the edge facing the steepest downhill: a tri snapped there has its
        // top held up by the target while its own ground falls away
        let ee = 0, nd = -Infinity;
        for (let k = 0; k < 4; k++) { const n = normalOf(hi.poly, k); const d = n[0] * s.ux + n[1] * s.uz; if (d > nd) { nd = d; ee = k; } }
        const Mi = midOf(hi.poly, ee), Ni = normalOf(hi.poly, ee);
        B.setPiece('foundation_tri');
        const aim = [Mi[0] + Ni[0] * HALF3, Mi[1] + Ni[1] * HALF3];
        const v = B.validate({ type: 'foundation_tri', x: aim[0], z: aim[1], yaw: 0, snapTo: hi.id });
        // re-run through socketsAt so the produced slot is the real one
        const sn = B.socketsAt(aim[0], aim[1]).find((c) => c.slot.snapTo === hi.id);
        const v2 = sn ? B.validate(sn.slot) : v;
        res.i1_pillar = {
          sites: slopes.length,
          reason: v2 ? v2.reason : null,
          ok: v2 ? v2.ok : null,
          rejected: !!(v2 && !v2.ok && v2.reason === 'too far off the ground'),
          hiTop: +hi.maxY.toFixed(2),
          dropAt6m: +s.d6.toFixed(2),
        };
        if (res.i1_pillar.rejected) break;
      }
    }

    // ================= issue 2: walking into a high foundation =================
    if (slopes.length) {
      // gentlest of the steep sites: steep enough that feet meet the side far
      // below the top, shallow enough that MAX_CLIMB still allows the approach
      const s = slopes.slice(-16).find((q) => q.d6 <= 5.5) || slopes[slopes.length - 1];
      B.clearAll();
      B.setPiece('foundation_sq');
      SECTION = 'i2.hs';
      const hs = B.placeAt('foundation_sq', { type: 'foundation_sq', x: s.x, z: s.z, yaw: 0 }).piece;
      const startX = s.x + s.ux * 4.5, startZ = s.z + s.uz * 4.5;
      isl.warp(startX, startZ);
      isl.setYaw(Math.atan2(-(s.x - startX), -(s.z - startZ)));
      isl.setPitch(0);
      let violation = false, contact = false, onTop = false;
      isl.keys['KeyW'] = true;
      const t0 = performance.now();
      while (performance.now() - t0 < 2200) {
        const inF = inPoly([isl.player.pos.x, isl.player.pos.z], hs.poly);
        if (inF && isl.player.pos.y < hs.maxY - 0.30) violation = true;
        if (polyDist(hs.poly, isl.player.pos.x, isl.player.pos.z) < 0.75) contact = true;
        if (inF && isl.player.pos.y >= hs.maxY - 0.31) onTop = true;
        await sleep(25);
      }
      isl.keys['KeyW'] = false;
      res.i2_side = { violation, contact, onTop, pos: [+isl.player.pos.x.toFixed(2), +isl.player.pos.z.toFixed(2)] };
    } else res.i2_side = { violation: true, contact: false, onTop: false, note: 'no slope site' };

    // flat ground: stepping up onto a low foundation must still work
    B.clearAll();
    B.setPiece('foundation_sq');
    SECTION = 'i2.fs';
    const fs = B.placeAt('foundation_sq', { type: 'foundation_sq', x: flat1.x, z: flat1.z, yaw: 0 }).piece;
    let ax = 3.5, az = 0;
    if (Math.abs(h(flat1.x + ax, flat1.z + az) - h(flat1.x, flat1.z)) > 0.1) { ax = 0; az = 3.5; }
    if (Math.abs(h(flat1.x + ax, flat1.z + az) - h(flat1.x, flat1.z)) > 0.1) { ax = -3.5; }
    if (Math.abs(h(flat1.x + ax, flat1.z + az) - h(flat1.x, flat1.z)) > 0.1) { ax = 0; az = -3.5; }
    isl.warp(flat1.x + ax, flat1.z + az);
    isl.setYaw(Math.atan2(-(flat1.x - (flat1.x + ax)), -(flat1.z - (flat1.z + az))));
    isl.keys['KeyW'] = true;
    const tS = performance.now();
    let onTop = false;
    while (performance.now() - tS < 1200) {
      if (inPoly([isl.player.pos.x, isl.player.pos.z], fs.poly) && isl.player.pos.y >= fs.maxY - 0.31) onTop = true;
      await sleep(30);
    }
    isl.keys['KeyW'] = false;
    res.i2_stepUp = { onTop };

    // ================= issue 3: floors block from below, pass under =================
    B.clearAll();
    B.setPiece('foundation_sq');
    const fs2 = B.placeAt('foundation_sq', { type: 'foundation_sq', x: flat1.x, z: flat1.z, yaw: 0 }).piece;
    SECTION = 'i3.wall';
    const wall = B.placeAt('wall', { type: 'wall', fid: fs2.id, e: 0 }).piece;
    const floor = B.placeAt('floor_sq', { type: 'floor_sq', fid: fs2.id }).piece;
    const fTop = floor.maxY, fBot = floor.maxY - 0.2;
    const underX = fs2.x + 1.0, underZ = fs2.z;
    const groundY = h(underX, underZ);
    isl.warp(underX, underZ);
    isl.player.pos.y = groundY; // stand on the ground directly under the slab
    isl.keys['Space'] = true;
    await raf();
    isl.keys['Space'] = false;
    let jumped = false, passThrough = false, maxY = -1e9;
    const t1 = performance.now();
    while (performance.now() - t1 < 1500) {
      const p = isl.player.pos;
      if (p.y > groundY + 0.05) jumped = true;
      maxY = Math.max(maxY, p.y);
      if (inPoly([p.x, p.z], floor.poly) && p.y > fBot - 0.01) passThrough = true;
      await sleep(20);
    }
    res.i3_jumpUnder = {
      jumped,
      passThrough,
      notOnTop: maxY < fTop - 0.3,
      settled: isl.player.pos.y < fBot - 0.5,
    };
    // standing on top still solid
    isl.warp(fs2.x, fs2.z);
    await raf(); await raf();
    res.i3_standOnTop = { y: +isl.player.pos.y.toFixed(3), at: +fTop.toFixed(3), ok: Math.abs(isl.player.pos.y - fTop) < 0.05 };
    // walking underneath stays underneath (head 1.8 m clears the 2.8 m underside)
    isl.warp(underX, underZ);
    isl.player.pos.y = groundY;
    isl.setYaw(Math.atan2(-(fs2.x - underX), -(fs2.z - underZ)));
    const x0 = isl.player.pos.x;
    isl.keys['KeyW'] = true;
    await sleep(900);
    isl.keys['KeyW'] = false;
    res.i3_walkUnder = {
      moved: Math.hypot(isl.player.pos.x - x0, isl.player.pos.z - underZ) > 0.4,
      low: isl.player.pos.y < fBot,
    };

    // ================= issue 5: place a floor while standing under it ==========
    B.clearAll();
    const flat2 = findFlat();
    B.setPiece('foundation_sq');
    SECTION = 'i5.fs3';
    const fs3 = B.placeAt('foundation_sq', { type: 'foundation_sq', x: flat2.x, z: flat2.z, yaw: 0 }).piece;
    isl.warp(fs3.x, fs3.z); // feet on the foundation, right where the floor will seat
    isl.setPitch(0);
    const v5 = B.validate({ type: 'floor_sq', fid: fs3.id });
    B.setPiece('floor_sq');
    const c5 = B.socketsAt(fs3.x, fs3.z).find((c) => c.slot.fid === fs3.id);
    res.i5_under = {
      validateOk: !!(v5 && v5.ok), reason: v5 ? v5.reason : null,
      candidateOk: !!(c5 && c5.ok),
    };

    // ================= issue 6: free floors, no foundation required ==========
    B.clearAll();
    const flat3 = findFlat();
    B.setPiece('floor_sq');
    const c6 = B.socketsAt(flat3.x, flat3.z);
    const free6 = c6.find((c) => c.slot.x != null);
    res.i6_free = {
      candidates: c6.length,
      hasFree: !!free6,
      ok: !!(free6 && free6.ok),
    };
    if (free6) {
      SECTION = 'i6.p6';
      const p6 = B.placeAt(free6.slot.type, free6.slot).piece;
      res.i6_committed = {
        ok: !!p6, noFid: !p6 || p6.fid == null, count: B.count(),
        standable: null,
      };
      isl.warp(p6.x, p6.z);
      await raf();
      res.i6_committed.standable = Math.abs(isl.player.pos.y - p6.maxY) < 0.05;
    }

    // ================= issue 7: axe head rotation =================
    const countForward = () => {
      let n = 0;
      const vm = isl.camera.children.find((o) => o.type === 'Group');
      if (vm) vm.traverse((o) => { if (o.isMesh && Math.abs(o.rotation.y - (-Math.PI / 2 - 0.5)) < 1e-9) n++; });
      return n;
    };
    let forward = countForward();
    if (forward < 2) { isl.inventory.selectHotbar(0); forward = countForward(); } // equip the axe
    res.i7_axe = { meshes: forward };

      return res;
    } catch (e) {
      return { __error: { section: SECTION, message: e.message, stack: String(e.stack) } };
    }
  });

  console.log(JSON.stringify(r, null, 2));
  if (r.__error) {
    console.log('SECTION FAILED: ' + r.__error.section);
    console.log(r.__error.stack);
    await browser.close();
    process.exit(1);
  }

  const checks = [
    ['i4 tri->sq snaps with zero gap', r.i4_triToSq.found && r.i4_triToSq.ok && r.i4_triToSq.gap !== null && r.i4_triToSq.gap < 1e-6],
    ['i4 sq->tri snaps with zero gap', r.i4_sqToTri.found && r.i4_sqToTri.ok && r.i4_sqToTri.gap !== null && r.i4_sqToTri.gap < 1e-6],
    ['i1 snapped foundation levels with its target', r.i1_level.placed && r.i1_level.sameTop],
    ['i1 pillar snap rejected as too far off the ground', r.i1_pillar.rejected === true],
    ['i2 high foundation side blocks walking through', r.i2_side && !r.i2_side.violation],
    ['i2 player actually met the foundation', r.i2_side && (r.i2_side.contact || r.i2_side.onTop)],
    ['i2 low foundation still steps up onto', r.i2_stepUp.onTop],
    ['i3 jump under floor blocked (no pass-through)', r.i3_jumpUnder.jumped && !r.i3_jumpUnder.passThrough && r.i3_jumpUnder.notOnTop],
    ['i3 standing on floor top works', r.i3_standOnTop.ok],
    ['i3 walking under floor works', r.i3_walkUnder.moved && r.i3_walkUnder.low],
    ['i5 floor placeable while standing under it', r.i5_under.validateOk && r.i5_under.candidateOk],
    ['i6 free floor offered with no foundation', r.i6_free.hasFree && r.i6_free.ok],
    ['i6 free floor commits and is standable', r.i6_committed && r.i6_committed.ok && r.i6_committed.noFid && r.i6_committed.standable],
    ['i7 axe head+bevel rotated forward', r.i7_axe.meshes >= 2],
  ];
  let pass = true;
  for (const [name, ok] of checks) {
    console.log((ok ? 'PASS' : 'FAIL') + '  ' + name);
    if (!ok) pass = false;
  }
  console.log(pass ? 'ALL PASS' : 'FAIL');

  // axe screenshot for a visual check
  await page.evaluate(() => {
    const isl = window.__island;
    isl.warp(isl.cabin.x + 14, isl.cabin.z + 14);
    isl.setYaw(Math.atan2(-(isl.cabin.x - isl.player.pos.x), -(isl.cabin.z - isl.player.pos.z)));
    isl.setPitch(-0.1);
  });
  await page.screenshot({ path: __dirname + '/fix7_axe.png' });
  console.log('screenshot: dbg/fix7_axe.png');
  await browser.close();
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });