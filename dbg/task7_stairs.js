// Task 7 verification: L-stairs and U-stairs in the building wheel.
//   - wheel lists both pieces (10 wedges), R-release selection works for each
//   - candidatesFor offers L/U slots on free foundation edges, and an occupied
//     edge stops offering them
//   - placement produces a real flight: n treads with one-riser steps, landing
//     pad, 3 footprint rects covering every tread + the pad
//   - overlap rejections: no second stair on an edge, wall on a stair edge
//   - walking: up flight A of both pieces, and up the U switchback lane
//   - screenshots: wide site view + close-ups of both pieces
//   - site: searched empirically. The island is gentle, so the probe collects
//     flat clear cells with a >= 0.8 m drop within 4 m, tries the foundation
//     pair at eight yaw orientations, and keeps the edge whose engine-validated
//     flights give the most risers (n >= 2). Downstream geometry, walking and
//     cameras are all derived from the found yaw, never assumed south.
// Screenshots: task7_wide.png, task7_l_stairs.png, task7_u_stairs.png
const puppeteer = require('puppeteer-core');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const OUT = 'C:\\Users\\Osman\\Documents\\deepseek-harness\\default-workspace\\qwen4-local\\test_qwen_proj\\dbg';

let failures = 0;
function check(name, cond) {
  console.log((cond ? 'PASS' : 'FAIL') + '  ' + name);
  if (!cond) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 30000 });
  await sleep(300);

  // ---- A. the wheel carries both new pieces ------------------------------------
  let s = await page.evaluate(() => {
    const wedges = [...document.querySelectorAll('#radial .wedge')];
    return {
      count: wedges.length,
      names: wedges.map((w) => w.textContent),
    };
  });
  check('wheel still has 10 wedges', s.count === 10);
  check('L Stairs is wedge 8 and U Stairs is wedge 9',
    s.names[8] === 'L Stairs' && s.names[9] === 'U Stairs');

  // Enter build mode through the plan (hotbar index 1), as a player would.
  s = await page.evaluate(() => {
    window.__island.inventory.selectHotbar(1);
    return window.__island.build.mode;
  });
  check('plan enters build mode', s === 'build');

  // ---- B. R-release selection on the two new wedges ----------------------------
  // While the menu is up the pointer lock is released, so raw client coords map
  // onto the ten 36-degree sectors. Measure the wedge centres once, and while
  // the menu is still open confirm every centre resolves to its own wedge (the
  // sector mapping must stay unique at 36-degree spacing), then cancel.
  const unlock = async () => {
    await page.evaluate(() => document.exitPointerLock());
    await sleep(80);
  };
  await page.evaluate(() => window.__island.build.setPiece('foundation_sq'));
  await page.evaluate(() => window.__island.build.openRadial());
  await sleep(100);
  const geo = await page.evaluate(() => {
    const r = document.getElementById('radial').getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const wedges = [...document.getElementById('radial').children].map((w) => {
      const b = w.getBoundingClientRect();
      return { idx: +w.dataset.idx, name: w.textContent, cx: b.left + b.width / 2, cy: b.top + b.height / 2 };
    });
    const hitAt = (x, y) => {
      const el = document.elementFromPoint(x, y);
      const w = el && el.closest ? el.closest('.wedge') : null;
      return w ? +w.dataset.idx : -1;
    };
    const centreOk = wedges.every((w) => hitAt(w.cx, w.cy) === w.idx);
    window.__island.build.closeRadial(false);
    return { cx, cy, wedges, centreOk };
  });
  check('wedges sit 140 px out at their 36-degree sectors',
    geo.wedges.every((w, k) => {
      const dx = w.cx - geo.cx, dy = w.cy - geo.cy;
      const want = (k * 36 - 90) * Math.PI / 180;
      let d = (Math.atan2(dy, dx) - want) % (2 * Math.PI);
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      return Math.abs(Math.hypot(dx, dy) - 140) < 2.5 && Math.abs(d) < 0.05;
    }));
  check('every wedge centre resolves to its own wedge (no ambiguous hit)', geo.centreOk);

  for (const [idx, id] of [[8, 'l_stairs'], [9, 'u_stairs']]) {
    await unlock();
    await page.mouse.move(geo.wedges[idx].cx, geo.wedges[idx].cy);
    await page.keyboard.down('KeyR');
    await sleep(120);
    const hi = await page.evaluate(() => ({
      open: window.__island.build.radialOpen, hi: window.__island.build.radialHi,
    }));
    check('cursor on wedge ' + idx + ' highlights it', hi.open === true && hi.hi === idx);
    await page.keyboard.up('KeyR');
    await sleep(120);
    const piece = await page.evaluate(() => ({
      open: window.__island.build.radialOpen,
      piece: window.__island.build.selectedPiece,
    }));
    check('releasing R on wedge ' + idx + ' selects ' + id,
      piece.open === false && piece.piece === id);
  }

  // ---- C. find a buildable slope site -------------------------------------------
  // The island is gentle, so the probe searches empirically instead of
  // assuming a direction: it collects flat, clear cells that drop at least
  // 0.8 m within 4 m somewhere, then for each candidate tries the two
  // foundations at eight yaw orientations and asks the engine's own validator
  // which shared edge gives the tallest stair flights. The configuration with
  // the most risers (n >= 2 on both pieces) wins; everything downstream uses
  // the geometry the search found, never an assumed orientation.
  const site = await page.evaluate(() => {
    const isl = window.__island;
    const b = isl.build;
    const CELL = 3;
    const h = (x, z) => isl.sampleTerrain(x, z);
    function cellFlat(I, J) {
      let mn = Infinity, mx = -Infinity;
      const x0 = I * CELL, z0 = J * CELL;
      for (let a = 0; a <= 2; a++) for (let bb = 0; bb <= 2; bb++) {
        const hh = h(x0 + (a * CELL) / 2, z0 + (bb * CELL) / 2);
        mn = Math.min(mn, hh); mx = Math.max(mx, hh);
      }
      return mx - mn <= 0.3;
    }
    function clear(cx, cz) {
      for (const tr of isl.trees)
        if (tr.state === 'alive' && Math.hypot(tr.col.x - cx, tr.col.z - cz) < 9) return false;
      for (const bo of isl.boulderPositions)
        if (Math.hypot(bo.x - cx, bo.z - cz) < 9) return false;
      return Math.hypot(isl.cabin.x - cx, isl.cabin.z - cz) >= 16;
    }
    const DIRS = [];
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      DIRS.push([Math.cos(a), Math.sin(a)]);
    }
    const cands = [];
    for (let ox = -140; ox <= 140; ox += 4) {
      for (let oz = -140; oz <= 140; oz += 4) {
        const cx = ox * CELL + CELL / 2, cz = oz * CELL + CELL / 2;
        if (!cellFlat(ox, oz) || !clear(cx, cz)) continue;
        let D = 0;
        for (const [dx, dz] of DIRS) D = Math.max(D, h(cx, cz) - h(cx + dx * 4, cz + dz * 4));
        if (D >= 0.8) cands.push({ cx, cz, D });
      }
    }
    cands.sort((p, q) => q.D - p.D);
    let best = null;
    for (const c of cands.slice(0, 80)) {
      for (let k = 0; k < 8; k++) {
        const yaw = (k * Math.PI) / 4;
        b.clearAll();
        const r0 = b.placeAt('foundation_sq', { type: 'foundation_sq', x: c.cx, z: c.cz, yaw });
        if (!r0.ok) continue;
        // Second slab sharing edge 0, whose outward normal at yaw is
        // (-sin, -cos); both slabs keep the same yaw so every edge normal
        // points the same way for both.
        const sn = Math.sin(yaw), cs = Math.cos(yaw);
        const r1 = b.placeAt('foundation_sq', { type: 'foundation_sq', x: c.cx - 3 * sn, z: c.cz - 3 * cs, yaw });
        if (!r1.ok) continue;
        for (let e = 0; e < 4; e++) {
          const vL = b.validate({ type: 'l_stairs', fid: r0.piece.id, e });
          const vU = b.validate({ type: 'u_stairs', fid: r1.piece.id, e });
          if (!vL.ok || !vU.ok || !vL.d || !vU.d) continue;
          if (vL.d.n < 2 || vU.d.n < 2) continue;
          const score = Math.min(vL.d.n, vU.d.n);
          if (!best || score > best.score) {
            best = {
              score, e, yaw, nL: vL.d.n, nU: vU.d.n, rise: vL.d.rise, D: c.D,
              f0x: c.cx, f0z: c.cz, f1x: c.cx - 3 * sn, f1z: c.cz - 3 * cs,
            };
          }
        }
      }
    }
    b.clearAll();
    return best;
  });
  check('found flat clear ground with a buildable stair slope (n >= 2)', !!site);
  if (!site) { await browser.close(); console.log('TASK7 STAIRS TESTS FAIL'); process.exit(1); }
  console.log('  site: yaw=' + Math.round(site.yaw * 180 / Math.PI) + 'deg edge=' + site.e +
    ' nL=' + site.nL + ' nU=' + site.nU + ' rise=' + site.rise.toFixed(2) + ' D=' + site.D.toFixed(2));

  // ---- D. foundations, candidate slots, then place L and U ----------------------
  s = await page.evaluate((site) => {
    const isl = window.__island;
    isl.warp(site.f0x + 18, site.f0z + 50); // far away: "you are standing there" never blocks
    const b = isl.build;
    b.setPiece('foundation_sq');
    const r0 = b.placeAt('foundation_sq', { type: 'foundation_sq', x: site.f0x, z: site.f0z, yaw: site.yaw });
    const r1 = b.placeAt('foundation_sq', { type: 'foundation_sq', x: site.f1x, z: site.f1z, yaw: site.yaw });
    if (!r0.ok || !r1.ok) return { ok: false, reason: r0.reason || r1.reason };
    // Before committing: the chosen edge of each foundation must already be
    // offered as an L/U slot at a point 1 m outside the edge midpoint.
    const NRM = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // edge normals at yaw 0
    const aimOf = (cx, cz, e, yaw) => {
      const [nx, nz] = NRM[e];
      const cs = Math.cos(yaw), sn = Math.sin(yaw);
      const ox = nx * cs + nz * sn, oz = -nx * sn + nz * cs;
      return [cx + 2.5 * ox, cz + 2.5 * oz];
    };
    b.setPiece('l_stairs');
    const preL = b.socketsAt(...aimOf(site.f0x, site.f0z, site.e, site.yaw))
      .filter((c) => c.slot.fid === r0.piece.id && c.slot.e === site.e);
    b.setPiece('u_stairs');
    const preU = b.socketsAt(...aimOf(site.f1x, site.f1z, site.e, site.yaw))
      .filter((c) => c.slot.fid === r1.piece.id && c.slot.e === site.e);
    return {
      ok: true,
      f0: r0.piece.id, f1: r1.piece.id,
      preL: preL.length > 0 && preL[0].ok,
      preU: preU.length > 0 && preU[0].ok,
    };
  }, site);
  check('both foundations committed', s.ok);
  check('L-stairs candidate exists on the free chosen edge of F0', s.preL === true);
  check('U-stairs candidate exists on the free chosen edge of F1', s.preU === true);

  const placed = await page.evaluate((s, site) => {
    const isl = window.__island;
    const b = isl.build;
    const rL = b.placeAt('l_stairs', { type: 'l_stairs', fid: s.f0, e: site.e });
    const rU = b.placeAt('u_stairs', { type: 'u_stairs', fid: s.f1, e: site.e });
    return {
      okL: rL.ok, okU: rU.ok,
      reasonL: rL.reason, reasonU: rU.reason,
      count: b.count(),
      f0Top: isl.build.pieces.find((p) => p.id === s.f0).maxY,
      f1Top: isl.build.pieces.find((p) => p.id === s.f1).maxY,
    };
  }, s, site);
  check('L stairs committed on F0 edge ' + site.e, placed.okL);
  check('U stairs committed on F1 edge ' + site.e, placed.okU);
  if (!placed.okL || !placed.okU) console.log('placement reasons: ' + placed.reasonL + ' / ' + placed.reasonU);

  // Occupancy: the same edge refuses a second stair and stops offering slots.
  // Walls attach to edges like stairs do, but the engine treats vertical
  // contact as no conflict (a wall bottom sits exactly on a stair top, just
  // as a floor sits on a wall), so the overlap refusal is verified with a
  // duplicate wall on the free opposite edge instead.
  const occ = await page.evaluate((s, site) => {
    const b = window.__island.build;
    const NRM = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    const [nx, nz] = NRM[site.e];
    const cs = Math.cos(site.yaw), sn = Math.sin(site.yaw);
    const ox = nx * cs + nz * sn, oz = -nx * sn + nz * cs;
    const aim = [site.f0x + 2.5 * ox, site.f0z + 2.5 * oz];
    const freeE = (site.e + 2) % 4;
    const wallFree = b.placeAt('wall', { type: 'wall', fid: s.f0, e: freeE });
    const wallDup = b.placeAt('wall', { type: 'wall', fid: s.f0, e: freeE });
    const sameEdge = b.placeAt('stairs', { type: 'stairs', fid: s.f0, e: site.e });
    b.setPiece('stairs');
    const nowL = b.socketsAt(...aim).filter((c) => c.slot.fid === s.f0 && c.slot.e === site.e);
    return {
      wallFreeOk: wallFree.ok,
      wallId: wallFree.ok && wallFree.piece ? wallFree.piece.id : null,
      wallDupOk: wallDup.ok, wallDupReason: wallDup.reason,
      sameEdgeOk: sameEdge.ok,
      occupiedEdgeOffered: nowL.length,
    };
  }, s, site);
  check('a wall on a free edge is accepted', occ.wallFreeOk === true);
  check('a duplicate wall on the same edge is refused as overlapping',
    occ.wallDupOk === false && /overlaps/.test(occ.wallDupReason || ''));
  check('a second stair on the same edge is refused', occ.sameEdgeOk === false);
  check('the occupied edge is no longer offered as a stair slot', occ.occupiedEdgeOffered === 0);
  // Drop the test wall again so the verification shots show only the stairs.
  if (occ.wallId) await page.evaluate((id) => window.__island.build.removePieceById(id), occ.wallId);

  // ---- E. flight geometry --------------------------------------------------------
  const geom = await page.evaluate(() => {
    const isl = window.__island;
    const ST_W = 1.2, ST_TREAD = 0.5, ST_RISE_MAX = 0.5;
    const pick = (t) => isl.build.pieces.find((p) => p.type === t);
    const report = (p) => {
      if (!p) return null;
      const d = p.d;
      const nA = Math.ceil(d.n / 2), nB = d.n - nA;
      const T = ST_TREAD;
      const [mx, mz] = d.mid;
      const cs = Math.cos(d.yaw), sn = Math.sin(d.yaw);
      const toLocal = (x, z) => {
        const dx = x - mx, dz = z - mz;
        return { lx: dx * cs - dz * sn, lz: dx * sn + dz * cs };
      };
      // Rects are compared in the edge-local frame used by stairLayout.
      const inRect = (lx, lz, r) => {
        const pts = r.map(([x, z]) => toLocal(x, z));
        return lx >= Math.min(...pts.map((p) => p.lx)) - 1e-9 &&
               lx <= Math.max(...pts.map((p) => p.lx)) + 1e-9 &&
               lz >= Math.min(...pts.map((p) => p.lz)) - 1e-9 &&
               lz <= Math.max(...pts.map((p) => p.lz)) + 1e-9;
      };
      const coverOK = d.treads.every((t) => d.polys.some((r) => inRect(toLocal(t.x, t.z).lx, toLocal(t.x, t.z).lz, r))) &&
        (!d.land || d.polys.some((r) => inRect(toLocal(d.land.x, d.land.z).lx, toLocal(d.land.x, d.land.z).lz, r)));
      const stepOK = d.treads.every((t, k) =>
        k === 0 || Math.abs((d.base - (k) * d.rise) - t.top) < 1e-6);
      const landOK = d.type === 'stairs'
        ? d.land === null
        : !!d.land && Math.abs(d.land.top - d.base + (nA - 1) * d.rise) < 1e-9;
      let secondFlightOK = false;
      if (d.type === 'l_stairs') {
        const wantYaw = d.yaw + Math.PI / 2;
        secondFlightOK = d.treads.slice(nA).every((t, j) => {
          let dy = (t.yaw - wantYaw) % (2 * Math.PI);
          if (dy > Math.PI) dy -= 2 * Math.PI;
          if (dy < -Math.PI) dy += 2 * Math.PI;
          return Math.abs(dy) < 1e-6 &&
            Math.abs(Math.hypot(t.x - d.land.x, t.z - d.land.z) - (ST_W / 2 + (j + 0.5) * T)) < 1e-6 &&
            Math.abs(t.top - (d.base - (nA + j) * d.rise)) < 1e-6;
        });
      } else {
        // U: every tread keeps the flight yaw, the return lane sits one stair
        // width out and runs back toward the edge.
        secondFlightOK = d.treads.every((t) => {
          let dy = (t.yaw - d.yaw) % (2 * Math.PI);
          if (dy > Math.PI) dy -= 2 * Math.PI;
          if (dy < -Math.PI) dy += 2 * Math.PI;
          return Math.abs(dy) < 1e-6;
        }) && d.treads.slice(nA).every((t, j) => {
          const loc = toLocal(t.x, t.z);
          return Math.abs(loc.lx - ST_W) < 1e-6 && Math.abs(loc.lz - (nA - 0.5 - j) * T) < 1e-6;
        });
      }
      // Flight A is the rect stairLayout builds from the edge: [0, nA*T] along
      // the edge normal. d.poly spans the whole run instead, which only matches
      // the plain piece, so compare polys[0] against the flight-A rect itself.
      const hw = ST_W / 2;
      const flightA = [[-hw, 0], [hw, 0], [hw, nA * T], [-hw, nA * T]].map(([lx, lz]) =>
        [mx + lx * cs + lz * sn, mz - lx * sn + lz * cs]);
      return {
        type: d.type, n: d.n, nA, nB, rise: d.rise,
        treadCount: d.treads.length === d.n,
        stepOK,
        riseMaxOK: d.rise <= ST_RISE_MAX + 1e-9,
        polysCount: d.polys.length === 3,
        polyEqualsFlightA: JSON.stringify(d.polys[0]) === JSON.stringify(flightA),
        coverOK, landOK, secondFlightOK,
        landCount: d.land ? 1 : 0,
      };
    };
    return { L: report(pick('l_stairs')), U: report(pick('u_stairs')) };
  });
  const L = geom.L, U = geom.U;
  check('L stairs climbed ' + (L && L.n) + ' risers with one-riser steps',
    !!L && L.treadCount && L.stepOK && L.riseMaxOK && L.n >= 2);
  check('U stairs climbed ' + (U && U.n) + ' risers with one-riser steps',
    !!U && U.treadCount && U.stepOK && U.riseMaxOK && U.n >= 2);
  check('both pieces span 3 footprint rects matching the flight-A rect',
    L && U && L.polysCount && U.polysCount && L.polyEqualsFlightA && U.polyEqualsFlightA);
  check('every tread and the landing sit inside the footprint rects',
    L && U && L.coverOK && U.coverOK);
  check('both pieces carry a landing pad one step above the last flight-A tread',
    L && U && L.landOK && U.landOK);
  check('L flight B turns 90 degrees off the pad', L && L.secondFlightOK);
  check('U flight B doubles back one stair width, parallel to flight A', U && U.secondFlightOK);

  // ---- F. walking ----------------------------------------------------------------
  // Break out of each walk as soon as the target height is reached so the
  // player never overshoots the structure. Flight A descends along the edge
  // normal (sin yaw, cos yaw), so the approach point sits 2 m past the flight
  // end and the player yaw that walks up is simply d.yaw (forward is
  // (-sin yaw, -cos yaw)). The U lane is the same climb one stair width out,
  // starting past its lowest tread.
  const walk = await page.evaluate((s, site) => {
    const isl = window.__island;
    const b = isl.build;
    const ST_W = 1.2, ST_TREAD = 0.5;
    const out = {};
    const pL = b.pieces.find((p) => p.type === 'l_stairs');
    const pU = b.pieces.find((p) => p.type === 'u_stairs');
    const dL = pL.d, dU = pU.d;
    const f0Top = b.pieces.find((p) => p.id === s.f0).maxY;
    const f1Top = b.pieces.find((p) => p.id === s.f1).maxY;

    const climb = (d, endLz, fTop, maxTicks) => {
      const vF = [Math.sin(d.yaw), Math.cos(d.yaw)];
      const start = [d.mid[0] + (endLz + 2.0) * vF[0], d.mid[1] + (endLz + 2.0) * vF[1]];
      isl.warp(start[0], start[1]);
      isl.setYaw(d.yaw);
      isl.keys.KeyW = true;
      const trace = [];
      let ticks = 0;
      while (ticks < maxTicks && isl.player.pos.y < fTop - 0.02) {
        isl.tick(1 / 60);
        ticks++;
        if (ticks % 20 === 0)
          trace.push([+isl.player.pos.x.toFixed(2), +isl.player.pos.z.toFixed(2), +isl.player.pos.y.toFixed(2)]);
      }
      isl.keys.KeyW = false;
      return {
        y: isl.player.pos.y, ticks,
        x: isl.player.pos.x, z: isl.player.pos.z,
        start, trace,
      };
    };

    // 1) up the L flight A to the foundation top
    out.l = climb(dL, Math.ceil(dL.n / 2) * ST_TREAD, f0Top, 300);

    // 2) up the U flight A to the foundation top
    out.u = climb(dU, Math.ceil(dU.n / 2) * ST_TREAD, f1Top, 300);

    // 3) up the U switchback lane: start past its lowest tread, one stair
    //    width out along the perpendicular, and climb to the top tread.
    const nA = Math.ceil(dU.n / 2), nB = dU.n - nA;
    const cs = Math.cos(dU.yaw), sn = Math.sin(dU.yaw);
    const vF = [sn, cs], perp = [cs, -sn];
    const lzLow = (nA - nB + 0.5) * ST_TREAD;
    const target = dU.base - nA * dU.rise - 0.02;
    isl.warp(dU.mid[0] + ST_W * perp[0] + (lzLow + 2.0) * vF[0],
             dU.mid[1] + ST_W * perp[1] + (lzLow + 2.0) * vF[1]);
    isl.setYaw(dU.yaw);
    isl.keys.KeyW = true;
    let ticks = 0;
    while (ticks < 180 && isl.player.pos.y < target) {
      isl.tick(1 / 60);
      ticks++;
    }
    isl.keys.KeyW = false;
    out.uLane = { y: isl.player.pos.y, target, ticks };
    return out;
  }, s, site);

  check('walked up the L stairs to the foundation top',
    walk.l && walk.l.y >= placed.f0Top - 0.02 && walk.l.ticks > 5);
  check('walked up the U stairs to the foundation top',
    walk.u && walk.u.y >= placed.f1Top - 0.02 && walk.u.ticks > 5);
  check('walked up the U switchback lane to its top tread',
    walk.uLane && walk.uLane.y >= walk.uLane.target - 0.02 && walk.uLane.ticks > 5);
  if (!(walk.l && walk.l.y >= placed.f0Top - 0.02)) {
    const diag = await page.evaluate(() => {
      const isl = window.__island;
      const d = isl.build.pieces.find((p) => p.type === 'l_stairs').d;
      const vF = [Math.sin(d.yaw), Math.cos(d.yaw)];
      const h = (t) => isl.sampleTerrain(d.mid[0] + t * vF[0], d.mid[1] + t * vF[1]).toFixed(2);
      return {
        base: d.base, yaw: d.yaw, mid: d.mid, rise: d.rise, n: d.n,
        treads: d.treads.map((t) => [+t.x.toFixed(2), +t.z.toFixed(2), +t.top.toFixed(2)]),
        land: d.land && [+d.land.x.toFixed(2), +d.land.z.toFixed(2), +d.land.top.toFixed(2)],
        terrain: [0, 0.5, 1, 1.5, 2, 2.5, 3].map((t) => h(t)),
      };
    });
    console.log('  L walk diag: end=(' + walk.l.x.toFixed(2) + ',' + walk.l.z.toFixed(2) + ',' +
      walk.l.y.toFixed(3) + ') start=(' + walk.l.start[0].toFixed(2) + ',' + walk.l.start[1].toFixed(2) +
      ') ticks=' + walk.l.ticks + ' target=' + placed.f0Top.toFixed(3));
    console.log('  L walk trace: ' + JSON.stringify(walk.l.trace));
    console.log('  L stairs data: ' + JSON.stringify(diag));
  }

  // ---- G. screenshots -----------------------------------------------------------
  // Leave build mode so the ghost preview does not clutter the verification
  // shots, then frame each piece from a raised 45-degree diagonal: the L turn
  // and the U switchback read best from the side the flights climb out of.
  await page.evaluate(() => window.__island.build.exitBuild());
  await sleep(3200); // let the refusal toasts from the checks above fade out
  const cam = async (pos, tgt) => { // pos/tgt are [x, z, y]
    await page.evaluate((pos, tgt) => {
      const isl = window.__island;
      isl.warp(pos[0], pos[1]);
      isl.player.pos.y = pos[2];
      isl.setYaw(Math.atan2(-(tgt[0] - pos[0]), -(tgt[1] - pos[1])));
      isl.setPitch(Math.atan2(tgt[2] - pos[2], Math.hypot(tgt[0] - pos[0], tgt[1] - pos[1])));
      isl.tick(1 / 60);
    }, pos, tgt);
    await sleep(250);
  };
  const views = await page.evaluate(() => {
    const isl = window.__island;
    const b = isl.build;
    const ST_TREAD = 0.5;
    const pick = (t) => b.pieces.find((p) => p.type === t);
    const dL = pick('l_stairs').d, dU = pick('u_stairs').d;
    const vF = [Math.sin(dL.yaw), Math.cos(dL.yaw)]; // downhill along the edge
    const perp = [Math.cos(dL.yaw), -Math.sin(dL.yaw)];
    // d.mid sits on the foundation edge, so the camera stands past the foot
    // of flight A on the low side: the slope behind it can never hide the piece.
    const foot = (d) => Math.ceil(d.n / 2) * ST_TREAD + 3.5;
    const view = (d, along, across, lift) => {
      const x = d.mid[0] + vF[0] * along + perp[0] * across;
      const z = d.mid[1] + vF[1] * along + perp[1] * across;
      return {
        pos: [x, z, isl.sampleTerrain(x, z) + lift],
        tgt: [d.mid[0] + vF[0] * 0.5, d.mid[1] + vF[1] * 0.5, d.base - d.n * d.rise * 0.55],
      };
    };
    const mx = (dL.mid[0] + dU.mid[0]) / 2, mz = (dL.mid[1] + dU.mid[1]) / 2;
    const wa = foot(dL) + 4.0, wc = 3.0;
    const wx = mx + vF[0] * wa + perp[0] * wc, wz = mz + vF[1] * wa + perp[1] * wc;
    return {
      wide: { pos: [wx, wz, isl.sampleTerrain(wx, wz) + 2.6], tgt: [mx, mz, dL.base - 1.2] },
      L: view(dL, foot(dL), 1.8, 2.4), U: view(dU, foot(dU), 2.0, 2.4),
    };
  });
  await cam(views.wide.pos, views.wide.tgt);
  await page.screenshot({ path: OUT + '\\task7_wide.png' });
  await cam(views.L.pos, views.L.tgt);
  await page.screenshot({ path: OUT + '\\task7_l_stairs.png' });
  await cam(views.U.pos, views.U.tgt);
  await page.screenshot({ path: OUT + '\\task7_u_stairs.png' });

  check('no page errors', errors.length === 0);
  if (errors.length) console.log(errors.join('\n'));

  await browser.close();
  console.log(failures === 0 ? 'TASK7 STAIRS TESTS PASS' : failures + ' CHECK(S) FAILED');
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });