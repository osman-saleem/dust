// Verifies the building system end to end:
//   - hotbar slot 2 (Building Plan) enters build mode, axe exits it
//   - radial piece menu follows the free mouse cursor: hold R to open, move
//     onto a wedge, release R (or click) to pick — no click on the piece needed;
//     Esc cancels; wedge clicks and canvas clicks both select
//   - free placement: foundations sit exactly at the aim point (off-grid),
//     walls/floors/stairs attach to foundation polygon edges
//   - equilateral triangle foundations (same side length as the square),
//     structural build of a 2x2 square-foundation block + a triangle, 8 walls
//     (incl. doorway, window and a rotated slanted-edge wall), 5 floors
//     (incl. triangle) and stairs
//   - overlap rejection, ghost colour feedback
//   - walking: standing on the foundation/floor with ground queries, through
//     the doorway, against a wall, up the stairs, and off the edge (fall)
//   - foundation removal cascades to everything attached to it
// Screenshots: build_house.png, build_inside.png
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

// The deterministic build plan, in commit order (foundations first so
// BUILD.level is established before walls/floors read it). Positions are
// world coordinates relative to the scanned site origin (X, Z); edge ids on
// a square foundation run 0 = south (-Z), 1 = east (+X), 2 = north (+Z),
// 3 = west (-X). Symbolic names in `ref`/`fidRef` are resolved to real piece
// ids inside the page — foundations commit before anything citing them.
function planSlots(X, Z) {
  const S = [];
  const put = (slot) => { S.push(slot); return slot; };
  put({ type: 'foundation_sq', x: X + 1.5, z: Z + 1.5, yaw: 0, ref: 'F0' });
  put({ type: 'foundation_sq', x: X + 4.5, z: Z + 1.5, yaw: 0, ref: 'F1' });
  put({ type: 'foundation_sq', x: X + 1.5, z: Z + 4.5, yaw: 0, ref: 'F2' });
  put({ type: 'foundation_sq', x: X + 4.5, z: Z + 4.5, yaw: 0, ref: 'F3' });
  put({ type: 'foundation_tri', x: X - 2.6, z: Z + 4.5, yaw: 0, ref: 'FT' });
  put({ type: 'wall_doorway', fidRef: 'F0', e: 0 }); // south face, entry
  put({ type: 'wall', fidRef: 'F0', e: 3 });        // west face
  put({ type: 'wall_window', fidRef: 'F1', e: 1 }); // east face
  put({ type: 'stairs', fidRef: 'F1', e: 0 });      // south face next to door
  put({ type: 'wall', fidRef: 'F3', e: 1 });
  put({ type: 'wall', fidRef: 'F3', e: 2 });
  put({ type: 'wall', fidRef: 'F2', e: 2 });
  put({ type: 'wall', fidRef: 'F2', e: 3 });
  put({ type: 'wall', fidRef: 'FT', e: 0 });        // rotated slanted-edge wall
  put({ type: 'floor_sq', fidRef: 'F0' });
  put({ type: 'floor_sq', fidRef: 'F1' });
  put({ type: 'floor_sq', fidRef: 'F2' });
  put({ type: 'floor_sq', fidRef: 'F3' });
  put({ type: 'floor_tri', fidRef: 'FT' });
  return S;
}

// Shortest signed angle difference, for comparing atan2 results mod 2π.
function angDiff(a, b) {
  let d = (a - b) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return Math.abs(d);
}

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
  await sleep(300); // let a few frames run

  // ---- A. load + hotbar wiring -------------------------------------------------
  let s = await page.evaluate(() => {
    const isl = window.__island;
    return {
      buildPlan: isl.inventory.slots[25] ? isl.inventory.slots[25].id : null,
      count: isl.inventory.slots[25] ? isl.inventory.slots[25].count : 0,
      mode: isl.build.mode,
      radialExists: !!document.getElementById('radial'),
      buildbarExists: !!document.getElementById('buildbar'),
      wedgeCount: document.querySelectorAll('#radial .wedge').length,
      firstWedge: document.querySelector('#radial .wedge') ? document.querySelector('#radial .wedge').textContent : null,
      radialDisplay: getComputedStyle(document.getElementById('radial')).display,
      buildbarDisplay: getComputedStyle(document.getElementById('buildbar')).display,
      errorBanner: !!document.getElementById('error-banner'),
    };
  });
  check('no error banner painted at load', !s.errorBanner);
  check('building plan lives in hotbar slot 2', s.buildPlan === 'build_plan' && s.count === 1);
  check('build mode off at load', s.mode === null);
  check('radial + buildbar DOM present', s.radialExists && s.buildbarExists);
  check('radial pre-built with 8 named wedges', s.wedgeCount === 8 && s.firstWedge === 'Square Foundation');
  check('radial + buildbar hidden at load', s.radialDisplay === 'none' && s.buildbarDisplay === 'none');

  // Selecting the plan (hotbar slot 2, index 1) enters build mode.
  s = await page.evaluate(() => {
    const isl = window.__island;
    isl.inventory.selectHotbar(1);
    return {
      mode: isl.build.mode,
      piece: isl.build.selectedPiece,
      buildbarDisplay: getComputedStyle(document.getElementById('buildbar')).display,
    };
  });
  check('selecting plan enters build mode', s.mode === 'build' && s.piece === 'foundation_sq');
  check('build bar visible in build mode', s.buildbarDisplay === 'block');

  // ---- B. radial menu (cursor-driven) ----------------------------------------
  // While the menu is up the pointer lock is released and the highlight
  // follows the free mouse cursor, so the tests steer it with real mouse
  // positions. Headless Edge grants pointer lock without a user gesture and
  // a locked cursor freezes clientX/Y, so every cursor-driven step releases
  // the lock first (openRadial would release it on open anyway).
  const unlock = async () => {
    await page.evaluate(() => document.exitPointerLock());
    await sleep(80);
  };

  // Measure the (static) on-screen wedge centres once, then cancel.
  await page.evaluate(() => window.__island.build.setPiece('foundation_sq'));
  await page.evaluate(() => window.__island.build.openRadial());
  await sleep(100);
  const geo = await page.evaluate(() => {
    const radialEl = document.getElementById('radial');
    const r = radialEl.getBoundingClientRect();
    const wedges = [...radialEl.children].map((w) => {
      const b = w.getBoundingClientRect();
      return { idx: +w.dataset.idx, name: w.textContent, cx: b.left + b.width / 2, cy: b.top + b.height / 2 };
    });
    window.__island.build.closeRadial(false); // cancel: the piece must not change
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, wedges };
  });
  check('radial shows 8 wedges', geo.wedges.length === 8);
  // Wedge k must sit 118 px from the centre at atan2 angle (45k - 90)° —
  // 0 = top, clockwise — which is exactly the mapping radialWedge() uses.
  check('each wedge sits at its 45-degree sector (0 top, clockwise)',
    geo.wedges.every((w, k) => {
      const dx = w.cx - geo.cx, dy = w.cy - geo.cy;
      return Math.abs(Math.hypot(dx, dy) - 118) < 2.5 &&
        angDiff(Math.atan2(dy, dx), (k * 45 - 90) * Math.PI / 180) < 0.05;
    }));

  // Holding R opens the menu and highlights the wedge under the cursor.
  const w4 = geo.wedges[4]; // Doorway Wall — bottom sector
  await unlock();
  await page.mouse.move(w4.cx, w4.cy);
  await page.keyboard.down('KeyR');
  await sleep(120);
  s = await page.evaluate(() => ({
    open: window.__island.build.radialOpen,
    display: getComputedStyle(document.getElementById('radial')).display,
    hi: window.__island.build.radialHi,
  }));
  check('holding R opens the radial under the cursor',
    s.open === true && s.display === 'flex' && s.hi === 4);
  await page.keyboard.up('KeyR');
  await sleep(120);
  s = await page.evaluate(() => ({
    open: window.__island.build.radialOpen,
    piece: window.__island.build.selectedPiece,
  }));
  check('releasing R picks the highlighted wedge, no click needed',
    s.open === false && s.piece === 'wall_doorway');

  // Esc cancels the radial without changing the selected piece.
  const w1 = geo.wedges[1]; // Triangle Foundation
  await unlock();
  await page.mouse.move(w1.cx, w1.cy);
  await page.keyboard.down('KeyR');
  await sleep(100);
  s = await page.evaluate(() => window.__island.build.radialOpen);
  check('radial re-opens for the cancel test', s === true);
  await page.keyboard.press('Escape');
  await page.keyboard.up('KeyR');
  await sleep(100);
  s = await page.evaluate(() => ({
    open: window.__island.build.radialOpen,
    piece: window.__island.build.selectedPiece,
    display: getComputedStyle(document.getElementById('radial')).display,
  }));
  check('Esc cancels the radial and keeps the piece',
    s.open === false && s.display === 'none' && s.piece === 'wall_doorway');

  // Clicking a wedge directly selects it.
  await unlock();
  await page.mouse.move(w1.cx, w1.cy);
  await page.keyboard.down('KeyR');
  await sleep(100);
  s = await page.evaluate(() => ({
    open: window.__island.build.radialOpen,
    hi: window.__island.build.radialHi,
  }));
  check('radial open again with the triangle wedge highlighted', s.open === true && s.hi === 1);
  await page.mouse.click(w1.cx, w1.cy); // cursor is already over wedge 1
  await page.keyboard.up('KeyR');
  await sleep(100);
  s = await page.evaluate(() => ({
    open: window.__island.build.radialOpen,
    piece: window.__island.build.selectedPiece,
  }));
  check('clicking a wedge selects that piece', s.open === false && s.piece === 'foundation_tri');

  // A click on open canvas (inside the ring hole, no wedge there) confirms
  // the highlighted wedge too. The highlight follows the free cursor, so the
  // cursor must not move between settling on the sector and pressing: move
  // into the hole of the bottom-left sector (wedge 5), let a frame run, then
  // press and release without moving.
  const p5 = { x: geo.cx - 30, y: geo.cy + 45 };
  const onWedge = await page.evaluate((x, y) => {
    const el = document.elementFromPoint(x, y);
    return !!(el && el.closest && el.closest('.wedge'));
  }, p5.x, p5.y);
  check('the confirm point is open canvas, not a wedge', onWedge === false);
  await unlock();
  await page.mouse.move(p5.x, p5.y);
  await page.keyboard.down('KeyR');
  await sleep(120);
  s = await page.evaluate(() => ({
    open: window.__island.build.radialOpen,
    hi: window.__island.build.radialHi,
  }));
  check('cursor in the bottom-left sector highlights wedge 5', s.open === true && s.hi === 5);
  await page.mouse.down();
  await page.keyboard.up('KeyR');
  await page.mouse.up();
  await sleep(100);
  s = await page.evaluate(() => ({
    open: window.__island.build.radialOpen,
    piece: window.__island.build.selectedPiece,
  }));
  check('canvas click confirms the wedge under the cursor',
    s.open === false && s.piece === 'floor_sq');
  await page.evaluate(() => window.__island.build.setPiece('foundation_sq'));

  // ---- C. axe exits build mode; plan re-enters via Digit2 ---------------------
  s = await page.evaluate(() => {
    const isl = window.__island;
    isl.inventory.selectHotbar(0); // axe
    return {
      mode: isl.build.mode,
      buildbarDisplay: getComputedStyle(document.getElementById('buildbar')).display,
    };
  });
  check('selecting the axe leaves build mode', s.mode === null && s.buildbarDisplay === 'none');

  await page.keyboard.press('Digit2'); // real hotbar key path
  s = await page.evaluate(() => ({ mode: window.__island.build.mode }));
  check('Digit2 re-enters build mode', s.mode === 'build');
  // Deterministic baseline piece for the placement tests below.
  await page.evaluate(() => window.__island.build.setPiece('foundation_sq'));

  // ---- D. find a flat, clear site and build the house -------------------------
  const pre = await page.evaluate(() => ({
    colliders: window.__island.colliders.length,
    floors: window.__island.floorRegions.length,
  }));

  const site = await page.evaluate(() => {
    const isl = window.__island;
    const CELL = 3;
    // Cells the house covers, relative to the origin cell (ox, oz).
    const need = [[0, 0], [1, 0], [0, 1], [1, 1], [-1, 1]];
    function cellStat(I, J) {
      let mn = Infinity, mx = -Infinity, slope = 0;
      const x0 = I * CELL, z0 = J * CELL;
      for (let a = 0; a <= 2; a++) {
        for (let b = 0; b <= 2; b++) {
          const x = x0 + (a * CELL) / 2, z = z0 + (b * CELL) / 2;
          const h = isl.sampleTerrain(x, z);
          if (h < mn) mn = h;
          if (h > mx) mx = h;
          const gx = (isl.sampleTerrain(x + 0.5, z) - isl.sampleTerrain(x - 0.5, z));
          const gz = (isl.sampleTerrain(x, z + 0.5) - isl.sampleTerrain(x, z - 0.5));
          const sv = Math.hypot(gx, gz);
          if (sv > slope) slope = sv;
        }
      }
      return { mn, mx, slope };
    }
    for (let ox = -160; ox <= 160; ox += 8) {
      for (let oz = -160; oz <= 160; oz += 8) {
        let mn = Infinity, mx = -Infinity, ok = true;
        for (const [di, dj] of need) {
          const st = cellStat(ox + di, oz + dj);
          if (st.slope > 0.5) { ok = false; break; }
          mn = Math.min(mn, st.mn); mx = Math.max(mx, st.mx);
          const cx = (ox + di) * CELL + CELL / 2, cz = (oz + dj) * CELL + CELL / 2;
          for (const tr of isl.trees) {
            if (tr.state !== 'alive') continue;
            if (Math.hypot(tr.col.x - cx, tr.col.z - cz) < 8) { ok = false; break; }
          }
          if (!ok) break;
          for (const bo of isl.boulderPositions) {
            if (Math.hypot(bo.x - cx, bo.z - cz) < 8) { ok = false; break; }
          }
          if (!ok) break;
        }
        if (ok && Math.hypot(isl.cabin.x - (ox * CELL + CELL), isl.cabin.z - (oz * CELL + CELL)) < 16) ok = false;
        if (ok && mx - mn <= 0.15) return { X: ox * CELL, Z: oz * CELL };
      }
    }
    return null;
  });
  check('found a flat, clear build site', !!site);
  if (!site) { await browser.close(); console.log('BUILD TESTS FAIL'); process.exit(1); }
  const { X, Z } = site;

  // Stand well away so "you are standing there" never blocks placement, then
  // commit the whole plan in one go. Symbolic refs resolve to real piece ids.
  let built2 = await page.evaluate((slots, site) => {
    const isl = window.__island;
    isl.warp(site.X + 18, site.Z + 50);
    const results = [];
    const refToId = {};
    for (const sl of slots) {
      const slot = { type: sl.type, x: sl.x, z: sl.z, yaw: sl.yaw, e: sl.e };
      if (sl.fidRef) slot.fid = refToId[sl.fidRef];
      const r = isl.build.placeAt(sl.type, slot);
      if (r.piece && sl.ref) refToId[sl.ref] = r.piece.id;
      results.push({ type: sl.type, x: sl.x, z: sl.z, fid: slot.fid, e: sl.e, ok: r.ok, reason: r.reason });
    }
    return {
      results,
      count: isl.build.count(),
      level: isl.build.level,
      pieces: isl.build.pieces.map((p) => ({
        type: p.type, id: p.id, fid: p.fid, yaw: p.yaw, e: p.e,
        x: p.x, z: p.z, minY: p.minY, maxY: p.maxY, poly: p.poly,
      })),
      colliders: isl.colliders.length,
      floors: isl.floorRegions.length,
    };
  }, planSlots(X, Z), site);

  const failed = built2.results.filter((r) => !r.ok);
  console.log('failed placements: ' + JSON.stringify(failed));
  check('all ' + built2.results.length + ' pieces placed', failed.length === 0);
  check('piece count is ' + built2.results.length, built2.count === built2.results.length);
  check('level equals first foundation top', Math.abs(built2.level - built2.pieces[0].maxY) < 1e-6);
  const walls = built2.pieces.filter((p) => p.type.startsWith('wall'));
  check('every wall sits on the build level', walls.every((p) => Math.abs(p.minY - built2.level) < 1e-6));
  const floors = built2.pieces.filter((p) => p.type.startsWith('floor'));
  check('every floor top is level + wall height', floors.every((p) => Math.abs(p.maxY - (built2.level + 3)) < 1e-6));
  check('colliders were registered', built2.colliders > pre.colliders);
  check('floor regions were registered', built2.floors > pre.floors);
  const triFound = built2.pieces.find((p) => p.type === 'foundation_tri');
  const triFloor = built2.pieces.find((p) => p.type === 'floor_tri');
  check('triangle foundation + floor carry the same orientation',
    triFound && triFound.yaw === 0 && triFloor && triFloor.yaw === 0);
  // Measured equilateralness: edges of the placed world-space footprints,
  // compared against the square foundation's own edge length.
  const sqFound = built2.pieces.find((p) => p.type === 'foundation_sq');
  const sqSide = Math.hypot(sqFound.poly[1][0] - sqFound.poly[0][0],
                            sqFound.poly[1][1] - sqFound.poly[0][1]);
  const measureTri = (piece) => {
    const P = piece.poly, sides = [], angles = [];
    for (let k = 0; k < P.length; k++) {
      const a = P[k], b = P[(k + 1) % P.length], c = P[(k + 2) % P.length];
      sides.push(Math.hypot(b[0] - a[0], b[1] - a[1]));
      const dot = (a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1]);
      const lb = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const lc = Math.hypot(c[0] - b[0], c[1] - b[1]);
      angles.push(Math.acos(dot / (lb * lc)) * 180 / Math.PI);
    }
    return { sides, angles };
  };
  const mF = measureTri(triFound);
  check('triangle foundation is a triangle with 3 edges', mF.sides.length === 3);
  check('triangle foundation edges equal the square foundation edge',
    mF.sides.every((d) => Math.abs(d - sqSide) < 1e-9));
  check('triangle foundation interior angles are 60° (not a right triangle)',
    mF.angles.every((a) => Math.abs(a - 60) < 1e-6));
  const mT = measureTri(triFloor);
  check('triangle floor edges equal the square foundation edge',
    mT.sides.every((d) => Math.abs(d - sqSide) < 1e-9));
  check('triangle floor interior angles are 60°',
    mT.angles.every((a) => Math.abs(a - 60) < 1e-6));
  // Free placement: every piece sits at its intended world position.
  const expectedTypes = [
    'foundation_sq', 'foundation_sq', 'foundation_sq', 'foundation_sq', 'foundation_tri',
    'wall_doorway', 'wall', 'wall_window', 'stairs',
    'wall', 'wall', 'wall', 'wall', 'wall',
    'floor_sq', 'floor_sq', 'floor_sq', 'floor_sq', 'floor_tri',
  ];
  const actualTypes = built2.pieces.map((p) => p.type);
  check('all intended piece types present',
    expectedTypes.slice().sort().join('|') === actualTypes.slice().sort().join('|'));
  // Attached pieces cite a real foundation, and the slanted wall is on the
  // triangle foundation.
  const ids = new Set(built2.pieces.map((p) => p.id));
  check('attached pieces cite an existing foundation',
    built2.pieces.every((p) => p.fid == null || ids.has(p.fid)));
  check('the rotated slanted-edge wall sits on the triangle foundation',
    triFound && built2.pieces.some((p) => p.type === 'wall' && p.fid === triFound.id));
  // Foundations keep their exact free coordinates.
  check('foundations sit at their exact free positions',
    built2.pieces.filter((p) => p.type === 'foundation_sq').length === 4 &&
    Math.abs(triFound.x - (X - 2.6)) < 1e-6 && Math.abs(triFound.z - (Z + 4.5)) < 1e-6);

  // ---- E. free placement + overlap rejection ------------------------------------
  s = await page.evaluate((X, Z) => {
    const b = window.__island.build;
    b.setPiece('foundation_sq');
    const free = b.socketsAt(X + 8.2, Z + 2.3); // off-grid, empty
    const occ = b.socketsAt(X + 1.5, Z + 1.5);  // centre of the first foundation
    // The aim sits inside F1's snap radius, so the edge-flush join is the
    // default slot here; the free candidate is located by position instead.
    const atAim = free.find((c) => Math.abs(c.slot.x - (X + 8.2)) < 1e-6 &&
                                   Math.abs(c.slot.z - (Z + 2.3)) < 1e-6);
    return {
      freeFirst: atAim ? { x: atAim.slot.x, z: atAim.slot.z, ok: atAim.ok } : null,
      freeCount: free.length,
      occFirst: occ[0] ? { x: occ[0].slot.x, z: occ[0].slot.z, ok: occ[0].ok, reason: occ[0].reason } : null,
    };
  }, X, Z);
  check('free placement: the candidate sits exactly at the aim, off-grid',
    s.freeFirst && s.freeFirst.ok &&
    Math.abs(s.freeFirst.x - (X + 8.2)) < 1e-6 && Math.abs(s.freeFirst.z - (Z + 2.3)) < 1e-6);
  check('overlap on an existing foundation is rejected',
    s.occFirst && !s.occFirst.ok && /overlaps/.test(s.occFirst.reason));

  // ---- E2. foundation preview orientation, terrain height, and joins -----------
  // Foundations carry a continuous yaw. The free preview spins with the view
  // (a triangle always points away from the player, a square stays aligned),
  // levels itself on the ground under the aim rather than on the player's
  // height, and near an existing foundation it snaps to the mirrored centre
  // that shares an edge instead of drifting free.

  // E2a. Preview yaw tracks the camera: turning the head re-aims the ghost,
  // and the triangle's apex always points along the view (away from the player).
  const orient = [];
  for (const yaw of [0, Math.PI / 3, Math.PI, -Math.PI / 4]) {
    orient.push(await page.evaluate(async (y, X, Z) => {
      const isl = window.__island;
      isl.build.setPiece('foundation_tri');
      isl.warp(X + 26, Z + 26); // open ground, far from the house and snap range
      isl.setYaw(y);
      isl.setPitch(-0.35);
      await new Promise((r) => requestAnimationFrame(r)); // one rendered frame:
      // updateGhost runs in the loop, not inside tick()
      const m = isl.camera.matrixWorld.elements;
      const v = Math.atan2(-m[10], -m[8]); // camera looks down -Z, onto XZ
      const gap = (a, b) => {
        let d = (a - b) % (2 * Math.PI);
        if (d < 0) d += 2 * Math.PI;
        return Math.min(d, 2 * Math.PI - d);
      };
      const c = isl.build.candidates[0];
      return c ? { yaw: c.slot.yaw, pointGap: gap(Math.PI / 2 + c.slot.yaw, v) } : null;
    }, yaw, X, Z));
  }
  check('free triangle preview points away from the viewer at every head turn',
    orient.length === 4 && orient.every((o) => o && o.pointGap < 1e-6));
  check('preview yaw is continuous (distinct at every head angle)',
    new Set(orient.map((o) => o.yaw.toFixed(4))).size === 4);
  s = await page.evaluate(async () => {
    const isl = window.__island;
    isl.build.setPiece('foundation_sq');
    isl.setYaw(Math.PI / 3);
    await new Promise((r) => requestAnimationFrame(r));
    const m = isl.camera.matrixWorld.elements;
    const v = Math.atan2(-m[10], -m[8]);
    const c = isl.build.candidates[0];
    let d = (c.slot.yaw + v) % (2 * Math.PI);
    if (d < 0) d += 2 * Math.PI;
    return Math.min(d, 2 * Math.PI - d) < 1e-6;
  });
  check('free square preview stays aligned with the view', s === true);

  // E2b. The preview levels itself on the ground under the aim, not on the
  // player's height: on a slope the ghost climbs when you aim uphill and drops
  // when you aim downhill, and both sit exactly at the sampled footprint level.
  // Once a foundation exists, computePlacement pins every new top to the shared
  // BUILD.level, so this must run on an empty site — the plan is cleared here
  // and re-committed afterwards for the join and cycle tests below.
  await page.evaluate(() => window.__island.build.clearAll());
  const slope = await page.evaluate((X, Z) => {
    const isl = window.__island;
    const h = (x, z) => isl.sampleTerrain(x, z);
    const DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
    let best = null;
    for (let gx = X - 250; gx <= X + 250; gx += 10) {
      for (let gz = Z - 250; gz <= Z + 250; gz += 10) {
        if (h(gx, gz) < 0.5) continue; // open ground, not shoreline
        for (const [dx0, dz0] of DIRS) {
          const l = Math.hypot(dx0, dz0);
          const dx = dx0 / l, dz = dz0 / l;
          for (const L of [5, 6]) {
            let prev = h(gx, gz), up = true, down = true, ok = true;
            for (let u = 1; u <= L; u++) {
              const hh = h(gx + dx * u, gz + dz * u);
              if (hh <= prev) up = false;
              if (hh >= prev) down = false;
              if (!up && !down) { ok = false; break; }
              prev = hh;
            }
            if (!ok) continue;
            const rise = prev - h(gx, gz);
            // Steepest monotonic climb of 0.9 m+ over 5-6 m but no steeper
            // than 0.3 m/m: a big enough drop to tell apart from the 0.3 m
            // foundation rise margin, shallow enough to keep the aim geometry
            // clean over the 4 m the ray travels at pitch -0.4.
            if (rise < 0.9 || rise / L > 0.3) continue;
            if (!best || rise > best.rise) {
              best = { rise, lo: { x: gx, z: gz }, hi: { x: gx + dx * L, z: gz + dz * L } };
            }
          }
        }
      }
    }
    return best;
  }, X, Z);
  check('found a sloped patch for the terrain-following check', !!slope);
  const slopeRes = slope ? await page.evaluate(async (g) => {
    const isl = window.__island;
    const h = (x, z) => isl.sampleTerrain(x, z);
    // Mirrors terrainUnder(): footprint vertices, centroid and edge midpoints
    // all contribute to the sampled min/max.
    const lvl = (poly) => {
      let mn = Infinity, mx = -Infinity;
      const push = (x, z) => { const hh = h(x, z); mn = Math.min(mn, hh); mx = Math.max(mx, hh); };
      let cx = 0, cz = 0;
      for (const p of poly) { push(p[0], p[1]); cx += p[0]; cz += p[1]; }
      push(cx / poly.length, cz / poly.length);
      for (let k = 0; k < poly.length; k++) {
        const a = poly[k], b = poly[(k + 1) % poly.length];
        push((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      }
      return { top: mx + 0.3, bottom: mn - 0.6 };
    };
    const lo = g.lo, hi = g.hi;
    isl.build.setPiece('foundation_sq');
    // Numeric levels at both ends of the segment (socketsAt bypasses the ray).
    const aLo = isl.build.socketsAt(lo.x, lo.z)[0];
    const aHi = isl.build.socketsAt(hi.x, hi.z)[0];
    const eLo = lvl(aLo.d.poly), eHi = lvl(aHi.d.poly);
    // Ghost placement from each end of the slope, aimed across the segment.
    // The downhill aim looks down more steeply: on a 0.3 m/m slope a -0.4
    // ray closes on the ground at only 0.12 m/m and lands ~14 m out — past
    // the build reach — while a player inspecting "the ground a few metres
    // ahead" pitches down harder, so -0.8 matches that view (~2.3 m out).
    const at = async (from, to, pitch) => {
      isl.warp(from.x, from.z);
      isl.setYaw(Math.atan2(-(to.x - from.x), -(to.z - from.z)));
      isl.setPitch(pitch);
      await new Promise((r) => requestAnimationFrame(r)); // updateGhost runs in the loop
      const gm = isl.build.ghost, c = isl.build.candidates[isl.build.candIndex];
      return gm && c && c.d ? {
        y: gm.children[0].position.y,
        top: c.d.top, bottom: c.d.bottom,
        match: Math.abs(c.d.top - lvl(c.d.poly).top) < 1e-9 &&
               Math.abs(c.d.bottom - lvl(c.d.poly).bottom) < 1e-9,
        ok: c.ok, reason: c.reason,
        ah: h(c.slot.x, c.slot.z), // terrain under the aim point (free slot = aim)
        py: h(from.x, from.z), // the player's own ground at this end
      } : null;
    };
    const down = await at(hi, lo, -0.8); // stand high, look steeply down
    const up = await at(lo, hi, -0.4);   // stand low, look uphill
    return {
      loMatch: Math.abs(aLo.d.top - eLo.top) < 1e-9 && Math.abs(aLo.d.bottom - eLo.bottom) < 1e-9,
      hiMatch: Math.abs(aHi.d.top - eHi.top) < 1e-9 && Math.abs(aHi.d.bottom - eHi.bottom) < 1e-9,
      rise: aHi.d.top - aLo.d.top,
      down, up,
    };
  }, slope) : null;
  check('preview levels match the terrain under the footprint, not a fixed height',
    slopeRes && slopeRes.loMatch && slopeRes.hiMatch && slopeRes.rise > 0.4);
  // The footprint reaches back toward the player, so its sampled max stays
  // close to the standing level; the terrain under the aim point — where the
  // preview actually follows the ground — is the honest measure of the drop.
  check('standing high, the preview drops to the downhill ground',
    slopeRes && slopeRes.down && slopeRes.down.match &&
    Math.abs(slopeRes.down.y - (slopeRes.down.top + slopeRes.down.bottom) / 2) < 1e-6 &&
    slopeRes.down.ah < slopeRes.down.py - 0.25);
  check('standing low, the preview climbs to the uphill ground',
    slopeRes && slopeRes.up && slopeRes.up.match &&
    Math.abs(slopeRes.up.y - (slopeRes.up.top + slopeRes.up.bottom) / 2) < 1e-6 &&
    slopeRes.up.top > slopeRes.up.py + 0.1);
  check('looking downhill or uphill the preview stays placeable, not blocked',
    slopeRes && slopeRes.down && slopeRes.down.ok && slopeRes.up && slopeRes.up.ok);
  // Re-commit the house plan so the join, cycle and removal tests see the site.
  const rebuilt = await page.evaluate((slots, site) => {
    const isl = window.__island;
    isl.warp(site.X + 18, site.Z + 50);
    const refToId = {};
    const results = [];
    for (const sl of slots) {
      const slot = { type: sl.type, x: sl.x, z: sl.z, yaw: sl.yaw, e: sl.e };
      if (sl.fidRef) slot.fid = refToId[sl.fidRef];
      const r = isl.build.placeAt(sl.type, slot);
      if (r.piece && sl.ref) refToId[sl.ref] = r.piece.id;
      results.push({ type: sl.type, ok: r.ok });
    }
    return {
      ok: results.every((r) => r.ok),
      count: isl.build.count(),
      level: isl.build.level,
      pieces: isl.build.pieces.map((p) => ({
        type: p.type, id: p.id, fid: p.fid, yaw: p.yaw, e: p.e,
        x: p.x, z: p.z, minY: p.minY, maxY: p.maxY, poly: p.poly,
      })),
    };
  }, planSlots(X, Z), site);
  check('house plan re-committed after the terrain check',
    rebuilt.ok && rebuilt.count === planSlots(X, Z).length);
  built2 = rebuilt;

  // E2c. Edge-flush join: 1.2 m from a neighbouring foundation's mirrored centre
  // the preview snaps onto that edge-flush slot and takes its yaw; further out,
  // placement stays free.
  const join = await page.evaluate((X, Z) => {
    const isl = window.__island;
    isl.build.setPiece('foundation_sq');
    const f1 = isl.build.pieces.find((p) =>
      p.type === 'foundation_sq' && Math.abs(p.x - (X + 4.5)) < 0.01 && Math.abs(p.z - (Z + 1.5)) < 0.01);
    const mid = (poly) => poly.map((a, k) => {
      const b = poly[(k + 1) % poly.length];
      return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    });
    const near = isl.build.socketsAt(X + 8.7, Z + 1.5);
    const snap = near.find((c) => Math.abs(c.slot.x - (X + 7.5)) < 1e-6 && Math.abs(c.slot.z - (Z + 1.5)) < 1e-6);
    const free = near.find((c) => Math.abs(c.slot.x - (X + 8.7)) < 1e-6 && Math.abs(c.slot.z - (Z + 1.5)) < 1e-6);
    const far = isl.build.socketsAt(X + 11, Z + 7); // outside every snap radius
    const joinMid = snap ? mid(snap.d.poly) : null;
    const shared = joinMid && mid(f1.poly).some((m) =>
      joinMid.some((j) => Math.hypot(j[0] - m[0], j[1] - m[1]) < 1e-9));
    return {
      hasSnap: !!snap && snap.ok,
      snapYaw: snap ? snap.slot.yaw : null,
      f1Yaw: f1.yaw,
      shared,
      hasFree: !!free,
      firstIsSnap: near[0] && Math.abs(near[0].slot.x - (X + 7.5)) < 1e-6 &&
                   Math.abs(near[0].slot.z - (Z + 1.5)) < 1e-6,
      farSnap: far.some((c) => Math.abs(c.slot.x - (X + 7.5)) < 1e-6 && Math.abs(c.slot.z - (Z + 1.5)) < 1e-6),
      farFree: far[0] && Math.abs(far[0].slot.x - (X + 11)) < 1e-6 && Math.abs(far[0].slot.z - (Z + 7)) < 1e-6,
    };
  }, X, Z);
  check('near a foundation edge the preview snaps to the edge-flush mirror slot',
    join.hasSnap && join.shared);
  check('the edge-flush join is the default ghost beside a foundation', join.firstIsSnap);
  check('the snap join takes the neighbouring foundation\'s yaw',
    join.snapYaw !== null && Math.abs(join.snapYaw - join.f1Yaw) < 1e-9);
  check('free placement is still offered next to the join', join.hasFree);
  check('far from any foundation edge placement stays free', !join.farSnap && join.farFree);

  // E2d. Q / wheel / cycleCandidate walk the candidate list (walls attach to
  // many edges at once, so a near-house aim yields several candidates).
  await page.evaluate((X, Z) => {
    const isl = window.__island;
    isl.build.setPiece('wall');
    isl.warp(X + 3, Z - 5);
    isl.setYaw(Math.PI); // face north across the house corner
    isl.setPitch(-0.35);
    isl.tick(1 / 60);
    isl.camera.updateMatrixWorld(true);
  }, X, Z);
  await page.waitForFunction(() => window.__island.build.candidates.length >= 2, { timeout: 5000 });
  s = await page.evaluate(() => {
    const b = window.__island.build;
    const before = b.candIndex, n = b.candidates.length;
    b.cycleCandidate(-1);
    return { before, after: b.candIndex, n };
  });
  check('cycleCandidate moves between candidates', s.after !== s.before && s.n >= 2);
  const i0 = s.after;
  await page.keyboard.press('KeyQ');
  const i1 = await page.evaluate(() => window.__island.build.candIndex);
  check('KeyQ cycles to another candidate', i1 !== i0);
  await page.mouse.wheel({ deltaY: 120 });
  const i2 = await page.evaluate(() => window.__island.build.candIndex);
  check('mouse wheel cycles to another candidate', i2 !== i1);
  await page.evaluate((X, Z) => {
    window.__island.build.setPiece('foundation_sq');
    window.__island.warp(X + 7.5, Z - 2);
  }, X, Z);

  // ---- F. ghost colour feedback ------------------------------------------------
  // The ghost follows the aim; each aim first waits for the ray-marched
  // candidate list, then pins candIndex at the candidate under test.
  await page.evaluate((X, Z) => {
    const isl = window.__island;
    isl.build.setPiece('foundation_sq');
    isl.warp(X + 7.5, Z - 2); // south of empty ground east of the house
    isl.setYaw(Math.PI);   // face north
    isl.setPitch(-0.35);   // march the centre ray down into the ground
    isl.tick(1 / 60);
    isl.camera.updateMatrixWorld(true);
  }, X, Z);
  await page.waitForFunction(() => {
    const c = window.__island.build.candidates;
    return c.length > 0 && c[0] && c[0].ok;
  }, { timeout: 5000 });
  await page.evaluate(() => { window.__island.build.candIndex = 0; });
  await page.waitForFunction(() => {
    const g = window.__island.build.ghost;
    return !!g && g.children[0].material.color.getHex() === 0x3dff88;
  }, { timeout: 5000 });
  s = await page.evaluate(() => ({
    ghost: !!window.__island.build.ghost,
    color: window.__island.build.ghost.children[0].material.color.getHex(),
    barText: document.getElementById('buildbar').textContent,
  }));
  check('valid ghost is green', s.ghost && s.color === 0x3dff88);
  check('build bar reports the piece and validity', /Square Foundation/.test(s.barText) && /valid/.test(s.barText));

  await page.evaluate((X, Z) => {
    const isl = window.__island;
    isl.warp(X + 1.5, Z - 2); // south of the first foundation
    isl.setYaw(Math.PI);
    isl.setPitch(-0.35);
    isl.tick(1 / 60);
    isl.camera.updateMatrixWorld(true);
  }, X, Z);
  await page.waitForFunction(() => {
    const c = window.__island.build.candidates;
    return c.length > 0 && c.some((x) => !x.ok);
  }, { timeout: 5000 });
  await page.evaluate(() => {
    window.__island.build.candIndex =
      window.__island.build.candidates.findIndex((x) => !x.ok);
  });
  await page.waitForFunction(() => {
    const g = window.__island.build.ghost;
    return !!g && g.children[0].material.color.getHex() === 0xff4455;
  }, { timeout: 5000 });
  s = await page.evaluate(() => ({
    ghost: !!window.__island.build.ghost,
    color: window.__island.build.ghost.children[0].material.color.getHex(),
  }));
  check('invalid ghost is red', s.ghost && s.color === 0xff4455);

  // ---- G. X removes the aimed piece --------------------------------------------
  const winFid = built2.pieces.find((p) => p.type === 'wall_window');
  await page.evaluate((X, Z) => {
    const isl = window.__island;
    isl.warp(X + 10, Z + 1.5); // stand east of the window wall
    isl.setYaw(Math.PI / 2);   // face west
    isl.setPitch(-0.05);
    isl.tick(1 / 60); // put the camera where the player is
    isl.camera.updateMatrixWorld(true); // the removal raycast needs it now
  }, X, Z);
  await page.keyboard.press('KeyX');
  s = await page.evaluate(() => ({
    count: window.__island.build.count(),
    hasWindow: window.__island.build.pieces.some((p) => p.type === 'wall_window'),
  }));
  check('X removes the aimed window wall', s.count === built2.count - 1 && !s.hasWindow);

  const winPlace = await page.evaluate((X, Z, fid) => {
    const r = window.__island.build.placeAt('wall_window', { type: 'wall_window', fid, e: 1 });
    return { ok: r.ok, count: window.__island.build.count() };
  }, X, Z, winFid.fid);
  check('the window wall can be re-placed', winPlace.ok && winPlace.count === built2.count);

  // ---- H. walking ---------------------------------------------------------------
  const walk = await page.evaluate((site) => {
    const isl = window.__island;
    const b = isl.build;
    const level = b.level;
    const out = {};

    // 1) stand on the foundation top (not the terrain below it)
    const fx = site.X + 1.5, fz = site.Z + 1.5;
    isl.warp(fx, fz);
    isl.player.pos.y = level;
    isl.player.vel.set(0, 0, 0);
    for (let k = 0; k < 30; k++) isl.tick(1 / 60);
    out.stand = { y: isl.player.pos.y, terrain: isl.sampleTerrain(fx, fz) };

    // 1b) Height-aware ground: at foundation height the query must return the
    // foundation top, while plain groundAt() returns the slab 3 m above —
    // the slab has to act as a ceiling under a player standing below it.
    out.ground = {
      terrain: isl.sampleTerrain(fx, fz),
      pgUnder: isl.playerGroundAt(fx, fz, level),
      naive: isl.groundAt(fx, fz),
    };

    // 1c) Feet on the slab top: warp lands there and the query agrees.
    isl.warp(fx, fz);
    for (let k = 0; k < 20; k++) isl.tick(1 / 60);
    out.floor = {
      y: isl.player.pos.y,
      pg: isl.playerGroundAt(fx, fz, isl.player.pos.y),
      top: level + 3,
    };

    // 2) walk north through the doorway
    isl.warp(site.X + 1.5, site.Z - 3);
    isl.setYaw(Math.PI);
    isl.keys.KeyW = true;
    for (let k = 0; k < 120; k++) isl.tick(1 / 60);
    isl.keys.KeyW = false;
    out.door = { x: isl.player.pos.x, z: isl.player.pos.z, y: isl.player.pos.y };

    // 3) walk east into the window wall from inside — the wall must block
    isl.warp(site.X + 3.5, site.Z + 1.5);
    isl.player.pos.y = level;
    isl.setYaw(-Math.PI / 2); // face east
    isl.keys.KeyW = true;
    for (let k = 0; k < 90; k++) isl.tick(1 / 60);
    isl.keys.KeyW = false;
    out.wall = { x: isl.player.pos.x };

    // 4) walk up the stairs from the south, next to the doorway
    isl.warp(site.X + 4.5, site.Z - 2.5);
    isl.setYaw(Math.PI);
    isl.keys.KeyW = true;
    for (let k = 0; k < 120; k++) isl.tick(1 / 60);
    isl.keys.KeyW = false;
    out.stairs = { x: isl.player.pos.x, z: isl.player.pos.z, y: isl.player.pos.y };

    // 5) Walk south off the triangle floor slab. No wall covers that edge and
    // the drop is a full floor height, so the player must go airborne and land
    // on the terrain below instead of snapping back onto a surface.
    isl.warp(site.X - 2.6, site.Z + 5);
    isl.setYaw(0); // face south
    isl.keys.KeyW = true;
    let air = 0;
    for (let k = 0; k < 60; k++) {
      isl.tick(1 / 60);
      if (isl.player.vel.y < -0.5) air++;
    }
    isl.keys.KeyW = false;
    out.fall = {
      z: isl.player.pos.z, y: isl.player.pos.y, air,
      top: level + 3,
      terrain: isl.sampleTerrain(isl.player.pos.x, isl.player.pos.z),
    };

    return out;
  }, site);

  check('player stands on the foundation, not the terrain',
    Math.abs(walk.stand.y - built2.level) < 0.02 && walk.stand.y - walk.stand.terrain > 0.15);
  check('player walked through the doorway into the house',
    walk.door.z > site.Z + 1 && Math.abs(walk.door.y - built2.level) < 0.02);
  check('window wall blocked the walk', walk.wall.x < site.X + 5.6);
  check('stairs carried the player up to the build level',
    walk.stairs.y >= built2.level - 0.02 && walk.stairs.z > site.Z);
  check('height-aware ground sees the foundation top under the slab',
    Math.abs(walk.ground.pgUnder - built2.level) < 0.02 &&
    Math.abs(walk.ground.naive - (built2.level + 3)) < 0.02 &&
    walk.ground.pgUnder < walk.ground.naive - 1);
  check('ground query with feet on the slab returns the slab top',
    Math.abs(walk.floor.y - (built2.level + 3)) < 0.02 &&
    Math.abs(walk.floor.pg - (built2.level + 3)) < 0.02 &&
    walk.floor.pg - walk.ground.terrain > 1);
  check('walked off the floor edge and fell to the terrain below',
    walk.fall.z < site.Z + 3.4 && walk.fall.y < walk.fall.top - 0.6 &&
    Math.abs(walk.fall.y - walk.fall.terrain) < 0.35 && walk.fall.air >= 4);

  // ---- I. the plan is never consumed -------------------------------------------
  s = await page.evaluate(() => {
    const slot = window.__island.inventory.slots[25];
    return slot ? { id: slot.id, count: slot.count } : null;
  });
  check('building plan still held after building', s && s.id === 'build_plan' && s.count === 1);

  // ---- J. screenshots -----------------------------------------------------------
  await page.evaluate((site) => {
    const isl = window.__island;
    isl.warp((site.X + 19), site.Z - 13); // south-east viewpoint
    isl.setYaw(2.4);   // face north-west
    isl.setPitch(-0.06);
    isl.tick(1 / 60);
  }, site);
  await sleep(200);
  await page.screenshot({ path: OUT + '\\build_house.png' });

  await page.evaluate((site) => {
    const isl = window.__island;
    isl.warp(site.X + 1.5, site.Z + 1.5);
    isl.player.pos.y = isl.build.level;
    isl.setYaw(0);   // face south, through the doorway
    isl.setPitch(0);
    isl.tick(1 / 60);
  }, site);
  await sleep(200);
  await page.screenshot({ path: OUT + '\\build_inside.png' });

  // ---- K. foundation removal cascades to everything attached -------------------
  // (Runs after the screenshots so the house photos stay intact.)
  const cascade = await page.evaluate((X, Z) => {
    const isl = window.__island;
    const f1 = isl.build.pieces.find((p) =>
      p.type === 'foundation_sq' && Math.abs(p.x - (X + 4.5)) < 0.01 && Math.abs(p.z - (Z + 1.5)) < 0.01);
    const attached = isl.build.pieces.filter((p) => p.fid === f1.id).length;
    const removed = isl.build.removePieceById(f1.id);
    return {
      attached,
      removed,
      left: isl.build.pieces.filter((p) => p.fid === f1.id).length,
      hasF1: isl.build.pieces.some((p) => p.id === f1.id),
      count: isl.build.count(),
      level: isl.build.level,
    };
  }, X, Z);
  check('removePieceById reports the removal', cascade.removed === true);
  check('cascade removes the foundation itself', cascade.hasF1 === false);
  check('cascade removes every attached piece (window wall, stairs, floor)',
    cascade.left === 0 && cascade.attached === 3);
  check('build level survives because other foundations remain',
    cascade.level !== null && Math.abs(cascade.level - built2.level) < 1e-6);

  // ---- K2. build reach clamp ------------------------------------------------------
  // A free spot is only placeable when it is within BUILD_REACH (8 m) of the
  // player. Beyond that the ground under it may be perfectly valid, but the
  // candidate is refused with the 'too far' reason instead of being placed.
  // Runs on the cleared site (the house photos and cascade are already done),
  // standing in the flat middle of the scanned site.
  const reach = await page.evaluate(async (X, Z) => {
    const isl = window.__island;
    isl.build.clearAll();
    isl.build.setPiece('foundation_sq');
    isl.warp(X, Z); // flat, open middle of the site
    const read = async (yaw, pitch) => {
      isl.setYaw(yaw);
      isl.setPitch(pitch);
      await new Promise((r) => requestAnimationFrame(r)); // updateGhost runs in the loop
      const c = isl.build.candidates[0]; // nearest to the aim = the free candidate
      if (!c || !c.d) return null;
      const px = isl.player.pos.x, pz = isl.player.pos.z;
      return { ok: c.ok, reason: c.reason, dist: Math.hypot(c.d.cx - px, c.d.cz - pz) };
    };
    // A shallow pitch marches the centre ray far across the ground; a steep one
    // aims close enough to place. Sweep directions and pitches until one lands
    // past the reach and one lands inside it.
    let far = null, near = null;
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      for (const pitch of [-0.06, -0.12, -0.3, -0.6]) {
        const r = await read(yaw, pitch);
        if (!r) continue;
        if (!far && r.dist > 8.2) far = r;
        if (!near && r.dist <= 7.8 && r.ok) near = r;
        if (far && near) break;
      }
      if (far && near) break;
    }
    return { far, near };
  }, X, Z);
  check('beyond the build reach a valid spot is refused as too far',
    reach.far && !reach.far.ok && reach.far.reason === 'too far' && reach.far.dist > 8);
  check('within the build reach a valid spot stays placeable',
    reach.near && reach.near.ok && reach.near.dist <= 8);

  // ---- L. Escape exits build mode ------------------------------------------------
  s = await page.evaluate(() => ({ mode: window.__island.build.mode }));
  check('still in build mode before Esc', s.mode === 'build');
  await page.keyboard.press('Escape');
  s = await page.evaluate(() => ({
    mode: window.__island.build.mode,
    buildbarDisplay: getComputedStyle(document.getElementById('buildbar')).display,
  }));
  check('Esc exits build mode', s.mode === null && s.buildbarDisplay === 'none');

  check('no page errors', errors.length === 0);
  if (errors.length) console.log(errors.join('\n'));

  await browser.close();
  console.log(failures === 0 ? 'BUILD TESTS PASS' : failures + ' CHECK(S) FAILED');
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });