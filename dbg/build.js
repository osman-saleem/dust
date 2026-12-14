// Verifies the building system end to end:
//   - hotbar slot 2 (Building Plan) enters build mode, axe exits it
//   - radial piece menu (R hold / release / click, Esc cancel),
//     Q/wheel cycling between valid snap sockets, X removal, Esc exit
//   - structural build of a 2x2 square-foundation block + triangle foundation,
//     8 walls (incl. doorway + window), 5 floors (incl. triangle), and stairs
//   - snapping to the 3 m grid, overlap rejection, ghost colour feedback
//   - walking: standing on the foundation/floor with ground queries, through
//     the doorway, against a wall, up the stairs, and off the edge (fall)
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

// The deterministic build plan, in commit order (foundations first so
// BUILD.level is established before walls/floors read it).
// Cells are relative to the scanned site origin (I, J); edge ids:
// 0 = south (-Z), 1 = east (+X), 2 = north (+Z), 3 = west (-X).
function buildSlots(I, J) {
  return [
    { type: 'foundation_sq', i: I,     j: J },
    { type: 'foundation_sq', i: I + 1, j: J },
    { type: 'foundation_sq', i: I,     j: J + 1 },
    { type: 'foundation_sq', i: I + 1, j: J + 1 },
    { type: 'foundation_tri', i: I - 1, j: J + 1, q: 3 },
    { type: 'wall_doorway', i: I,     j: J,     e: 0 }, // south face, entry
    { type: 'wall',        i: I,     j: J,     e: 3 },
    { type: 'wall_window', i: I + 1, j: J,     e: 1 }, // east face
    { type: 'stairs',      i: I + 1, j: J,     e: 0 }, // south face next to door
    { type: 'wall',        i: I + 1, j: J + 1, e: 1 },
    { type: 'wall',        i: I + 1, j: J + 1, e: 2 },
    { type: 'wall',        i: I,     j: J + 1, e: 2 },
    { type: 'wall',        i: I,     j: J + 1, e: 3 },
    { type: 'wall',        i: I - 1, j: J + 1, e: 3 },
    { type: 'floor_sq',    i: I,     j: J },
    { type: 'floor_sq',    i: I + 1, j: J },
    { type: 'floor_sq',    i: I,     j: J + 1 },
    { type: 'floor_sq',    i: I + 1, j: J + 1 },
    { type: 'floor_tri',   i: I - 1, j: J + 1, q: 0 },
  ];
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
  await new Promise((r) => setTimeout(r, 300)); // let a few frames run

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

  // ---- B. radial menu ---------------------------------------------------------
  // Pin the yaw so wedge 0 (top wedge) is deterministically under the
  // crosshair when R is released.
  await page.evaluate(() => window.__island.setYaw(0));
  await page.keyboard.down('KeyR');
  await new Promise((r) => setTimeout(r, 120));
  s = await page.evaluate(() => ({
    open: window.__island.build.radialOpen,
    display: getComputedStyle(document.getElementById('radial')).display,
    hi: window.__island.build.radialHi,
  }));
  check('holding R opens the radial', s.open === true && s.display === 'flex');
  await page.keyboard.up('KeyR');
  await new Promise((r) => setTimeout(r, 120));
  s = await page.evaluate(() => ({ open: window.__island.build.radialOpen, piece: window.__island.build.selectedPiece }));
  check('releasing R closes it and picks a piece', s.open === false && s.piece === 'foundation_sq');

  // Esc cancels the radial without changing the selected piece.
  await page.keyboard.down('KeyR');
  await new Promise((r) => setTimeout(r, 100));
  s = await page.evaluate(() => window.__island.build.radialOpen);
  check('radial re-opens for the cancel test', s === true);
  await page.keyboard.press('Escape');
  await new Promise((r) => setTimeout(r, 100));
  s = await page.evaluate(() => ({
    open: window.__island.build.radialOpen,
    piece: window.__island.build.selectedPiece,
    display: getComputedStyle(document.getElementById('radial')).display,
  }));
  check('Esc cancels the radial and keeps the piece',
    s.open === false && s.display === 'none' && s.piece === 'foundation_sq');

  // A click while the menu is open selects the highlighted wedge.
  // setLocked(true) hides the start overlay so the click reaches the canvas.
  await page.evaluate(() => window.__island.inventory.setLocked(true));
  await page.evaluate(() => {
    window.__island.build.setPiece('stairs');
    window.__island.setYaw(0); // wedge 0 ends up under the crosshair
  });
  await page.keyboard.down('KeyR');
  await new Promise((r) => setTimeout(r, 100));
  s = await page.evaluate(() => ({ open: window.__island.build.radialOpen, hi: window.__island.build.radialHi }));
  check('radial open again for the click test', s.open === true && s.hi === 0);
  const c = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  await page.mouse.move(c.w / 2, c.h / 2);
  await page.mouse.down();
  await page.mouse.up();
  await new Promise((r) => setTimeout(r, 100));
  s = await page.evaluate(() => ({
    open: window.__island.build.radialOpen,
    piece: window.__island.build.selectedPiece,
  }));
  check('clicking selects the highlighted wedge', s.open === false && s.piece === 'foundation_sq');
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
  // Deterministic baseline piece for the snapping tests below.
  await page.evaluate(() => window.__island.build.setPiece('foundation_sq'));

  // ---- D. find a flat, clear site and build the house -------------------------
  const pre = await page.evaluate(() => ({
    colliders: window.__island.colliders.length,
    floors: window.__island.floorRegions.length,
  }));

  const site = await page.evaluate(() => {
    const isl = window.__island;
    const CELL = 3;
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
        if (ok && mx - mn <= 0.15) return { I: ox, J: oz };
      }
    }
    return null;
  });
  check('found a flat, clear build site', !!site);
  if (!site) { await browser.close(); console.log('BUILD TESTS FAIL'); process.exit(1); }

  const built = await page.evaluate((site) => {
    const isl = window.__island;
    const slots = [
      { type: 'foundation_sq', i: site.I,     j: site.J },
      { type: 'foundation_sq', i: site.I + 1, j: site.J },
      { type: 'foundation_sq', i: site.I,     j: site.J + 1 },
      { type: 'foundation_sq', i: site.I + 1, j: site.J + 1 },
      { type: 'foundation_tri', i: site.I - 1, j: site.J + 1, q: 3 },
      { type: 'wall_doorway', i: site.I,     j: site.J,     e: 0 },
      { type: 'wall',        i: site.I,     j: site.J,     e: 3 },
      { type: 'wall_window', i: site.I + 1, j: site.J,     e: 1 },
      { type: 'stairs',      i: site.I + 1, j: site.J,     e: 0 },
      { type: 'wall',        i: site.I + 1, j: site.J + 1, e: 1 },
      { type: 'wall',        i: site.I + 1, j: site.J + 1, e: 2 },
      { type: 'wall',        i: site.I,     j: site.J + 1, e: 2 },
      { type: 'wall',        i: site.I,     j: site.J + 1, e: 3 },
      { type: 'wall',        i: site.I - 1, j: site.J + 1, e: 3 },
      { type: 'floor_sq',    i: site.I,     j: site.J },
      { type: 'floor_sq',    i: site.I + 1, j: site.J },
      { type: 'floor_sq',    i: site.I,     j: site.J + 1 },
      { type: 'floor_sq',    i: site.I + 1, j: site.J + 1 },
      { type: 'floor_tri',   i: site.I - 1, j: site.J + 1, q: 0 },
    ];
    // Stand well away so "you are standing there" never blocks placement.
    isl.warp((site.I + 6) * 3, (site.J + 6) * 3 + 45);
    const results = [];
    for (const sl of slots) {
      const r = isl.build.placeAt(sl.type, sl);
      results.push({ type: sl.type, i: sl.i, j: sl.j, ok: r.ok, reason: r.reason });
    }
    return {
      results,
      count: isl.build.count(),
      level: isl.build.level,
      pieces: isl.build.pieces.map((p) => ({
        type: p.type, i: p.i, j: p.j, q: p.q, e: p.e,
        minY: p.minY, maxY: p.maxY,
      })),
      colliders: isl.colliders.length,
      floors: isl.floorRegions.length,
    };
  }, site);

  const failed = built.results.filter((r) => !r.ok);
  console.log('failed placements: ' + JSON.stringify(failed));
  check('all ' + built.results.length + ' pieces placed', failed.length === 0);
  check('piece count is ' + built.results.length, built.count === built.results.length);
  check('level equals first foundation top', Math.abs(built.level - built.pieces[0].maxY) < 1e-6);
  const walls = built.pieces.filter((p) => p.type.startsWith('wall'));
  check('every wall sits on the build level', walls.every((p) => Math.abs(p.minY - built.level) < 1e-6));
  const floors = built.pieces.filter((p) => p.type.startsWith('floor'));
  check('every floor top is level + wall height', floors.every((p) => Math.abs(p.maxY - (built.level + 3)) < 1e-6));
  check('colliders were registered', built.colliders > pre.colliders);
  check('floor regions were registered', built.floors > pre.floors);
  check('tri pieces carry their orientation',
    built.pieces.some((p) => p.type === 'foundation_tri' && p.q === 3) &&
    built.pieces.some((p) => p.type === 'floor_tri' && p.q === 0));
  const expected = buildSlots(site.I, site.J).map((sl) => sl.type + '@' + sl.i + ',' + sl.j);
  const actual = built.pieces.map((p) => p.type + '@' + p.i + ',' + p.j);
  check('every piece snapped to its intended grid cell',
    expected.sort().join('|') === actual.sort().join('|'));

  // ---- E. snapping + overlap rejection ----------------------------------------
  s = await page.evaluate((site) => {
    const b = window.__island.build;
    const free = b.socketsAt((site.I + 2) * 3 + 1.5, site.J * 3 + 1.5); // empty cell east
    const occ = b.socketsAt(site.I * 3 + 1.5, site.J * 3 + 1.5);        // filled cell
    return {
      freeFirst: free[0] ? { i: free[0].slot.i, j: free[0].slot.j, ok: free[0].ok } : null,
      freeCount: free.length,
      occFirst: occ[0] ? { i: occ[0].slot.i, j: occ[0].slot.j, ok: occ[0].ok, reason: occ[0].reason } : null,
    };
  }, site);
  check('aiming at an empty cell snaps candidates to that cell',
    s.freeFirst && s.freeFirst.ok && s.freeFirst.i === site.I + 2 && s.freeFirst.j === site.J);
  check('overlap on a filled cell is rejected',
    s.occFirst && !s.occFirst.ok && s.occFirst.i === site.I && s.occFirst.j === site.J &&
    /overlaps/.test(s.occFirst.reason));

  // ---- E2. Q / wheel cycle between valid snap candidates ----------------------
  // Stand south of the free cell looking at it; aim should see several valid
  // sockets there. Retry a bit farther south if the first aim is too sparse.
  let okCount = 0;
  for (const dz of [3.5, 6.5, 9.5]) {
    await page.evaluate((site, d) => {
      const isl = window.__island;
      isl.warp((site.I + 2) * 3 + 1.5, site.J * 3 - d);
      isl.setYaw(Math.PI);
      isl.setPitch(-0.35);
      isl.tick(1 / 60);
      isl.camera.updateMatrixWorld(true); // ray casts need a fresh matrix
    }, site, dz);
    try {
      await page.waitForFunction(() => {
        const c = window.__island.build.candidates;
        return c.length > 0 && c[0] && c[0].ok;
      }, { timeout: 5000 });
    } catch (e) { /* keep the last candidates and judge them */ }
    okCount = await page.evaluate(() =>
      window.__island.build.candidates.filter((c) => c.ok).length);
    if (okCount >= 2) break;
  }
  check('aim yields at least two valid snap sockets', okCount >= 2);
  s = await page.evaluate(() => {
    const b = window.__island.build;
    const before = b.candIndex;
    b.cycleCandidate(-1);
    return { before, after: b.candIndex, ok: b.candidates[b.candIndex] ? b.candidates[b.candIndex].ok : false };
  });
  check('cycleCandidate moves between valid snap sockets',
    s.after !== s.before && s.ok);
  const i0 = s.after;
  await page.keyboard.press('KeyQ');
  const i1 = await page.evaluate(() => window.__island.build.candIndex);
  check('KeyQ cycles to another valid candidate', i1 !== i0);
  await page.mouse.wheel({ deltaY: 120 });
  const i2 = await page.evaluate(() => window.__island.build.candIndex);
  check('mouse wheel cycles to another valid candidate', i2 !== i1);

  // ---- F. ghost colour feedback ------------------------------------------------
  // The ghost follows the cycled candidate, so each aim first waits for the
  // ray-marched candidate list, then pins candIndex at the cell under test.
  await page.evaluate((site) => {
    const isl = window.__island;
    isl.warp((site.I + 2) * 3 + 1.5, site.J * 3 - 3.5); // south of the free cell
    isl.setYaw(Math.PI);   // face north
    isl.setPitch(-0.35);   // march the centre ray down into the cell
    isl.tick(1 / 60);
    isl.camera.updateMatrixWorld(true);
  }, site);
  await page.waitForFunction((site) => {
    const c = window.__island.build.candidates;
    return c.length > 0 && c[0] && c[0].slot.i === site.I + 2 && c[0].slot.j === site.J && c[0].ok;
  }, { timeout: 5000 }, site);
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

  await page.evaluate((site) => {
    const isl = window.__island;
    isl.warp(site.I * 3 + 1.5, site.J * 3 - 3.5); // south of the filled cell
    isl.setYaw(Math.PI);
    isl.setPitch(-0.35);
    isl.tick(1 / 60);
    isl.camera.updateMatrixWorld(true);
  }, site);
  await page.waitForFunction((site) => {
    const c = window.__island.build.candidates;
    return c.some((x) => x.slot.i === site.I && x.slot.j === site.J && !x.ok);
  }, { timeout: 5000 }, site);
  await page.evaluate((site) => {
    window.__island.build.candIndex =
      window.__island.build.candidates.findIndex((x) => x.slot.i === site.I && x.slot.j === site.J);
  }, site);
  await page.waitForFunction(() => {
    const g = window.__island.build.ghost;
    return !!g && g.children[0].material.color.getHex() === 0xff4455;
  }, { timeout: 5000 });
  s = await page.evaluate(() => ({
    ghost: !!window.__island.build.ghost,
    color: window.__island.build.ghost.children[0].material.color.getHex(),
  }));
  check('invalid ghost is red', s.ghost && s.color === 0xff4455);

  // ---- G. X removes the aimed piece, and it can be re-placed -------------------
  await page.evaluate((site) => {
    const isl = window.__island;
    isl.warp((site.I + 2) * 3 + 4, site.J * 3 + 1.5); // stand east of the window wall
    isl.setYaw(Math.PI / 2); // face west
    isl.setPitch(-0.05);
    isl.tick(1 / 60); // put the camera where the player is
    isl.camera.updateMatrixWorld(true); // the removal raycast needs it now
  }, site);
  await page.keyboard.press('KeyX');
  s = await page.evaluate(() => ({
    count: window.__island.build.count(),
    hasWindow: window.__island.build.pieces.some((p) => p.type === 'wall_window'),
  }));
  check('X removes the aimed window wall', s.count === built.count - 1 && !s.hasWindow);

  s = await page.evaluate((site) => {
    const r = window.__island.build.placeAt('wall_window', { type: 'wall_window', i: site.I + 1, j: site.J, e: 1 });
    return { ok: r.ok, count: window.__island.build.count() };
  }, site);
  check('the window wall can be re-placed', s.ok && s.count === built.count);

  // ---- H. walking ---------------------------------------------------------------
  const walk = await page.evaluate((site) => {
    const isl = window.__island;
    const b = isl.build;
    const level = b.level;
    const out = {};

    // 1) stand on the foundation top (not the terrain below it)
    const fx = site.I * 3 + 1.5, fz = site.J * 3 + 1.5;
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
    isl.warp(site.I * 3 + 1.5, site.J * 3 - 3);
    isl.setYaw(Math.PI);
    isl.keys.KeyW = true;
    for (let k = 0; k < 120; k++) isl.tick(1 / 60);
    isl.keys.KeyW = false;
    out.door = { x: isl.player.pos.x, z: isl.player.pos.z, y: isl.player.pos.y };

    // 3) walk east into the window wall from inside — the wall must block
    isl.warp((site.I + 2) * 3 - 2.5, site.J * 3 + 1.5);
    isl.player.pos.y = level;
    isl.setYaw(-Math.PI / 2); // face east
    isl.keys.KeyW = true;
    for (let k = 0; k < 90; k++) isl.tick(1 / 60);
    isl.keys.KeyW = false;
    out.wall = { x: isl.player.pos.x };

    // 4) walk up the stairs from the south
    isl.warp((site.I + 1) * 3 + 1.5, site.J * 3 - 2.5);
    isl.setYaw(Math.PI);
    isl.keys.KeyW = true;
    for (let k = 0; k < 120; k++) isl.tick(1 / 60);
    isl.keys.KeyW = false;
    out.stairs = { x: isl.player.pos.x, z: isl.player.pos.z, y: isl.player.pos.y };

    // 5) Walk south off the triangle floor slab. No wall covers that edge and
    // the drop is a full floor height, so the player must go airborne and land
    // on the terrain below instead of snapping back onto a surface.
    isl.warp((site.I - 1) * 3 + 1.5, (site.J + 1) * 3 + 0.8);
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
    Math.abs(walk.stand.y - built.level) < 0.02 && walk.stand.y - walk.stand.terrain > 0.15);
  check('player walked through the doorway into the house',
    walk.door.z > site.J * 3 + 1 && Math.abs(walk.door.y - built.level) < 0.02);
  check('window wall blocked the walk', walk.wall.x < (site.I + 2) * 3 - 0.4);
  check('stairs carried the player up to the build level',
    walk.stairs.y >= built.level - 0.02 && walk.stairs.z > site.J * 3);
  check('height-aware ground sees the foundation top under the slab',
    Math.abs(walk.ground.pgUnder - built.level) < 0.02 &&
    Math.abs(walk.ground.naive - (built.level + 3)) < 0.02 &&
    walk.ground.pgUnder < walk.ground.naive - 1);
  check('ground query with feet on the slab returns the slab top',
    Math.abs(walk.floor.y - (built.level + 3)) < 0.02 &&
    Math.abs(walk.floor.pg - (built.level + 3)) < 0.02 &&
    walk.floor.pg - walk.ground.terrain > 1);
  check('walked off the floor edge and fell to the terrain below',
    walk.fall.z < (site.J + 1) * 3 - 0.5 && walk.fall.y < walk.fall.top - 0.6 &&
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
    isl.warp((site.I + 2) * 3 + 13, site.J * 3 - 13); // south-east viewpoint
    isl.setYaw(2.4);   // face north-west
    isl.setPitch(-0.06);
    isl.tick(1 / 60);
  }, site);
  await new Promise((r) => setTimeout(r, 200));
  await page.screenshot({ path: OUT + '\\build_house.png' });

  await page.evaluate((site) => {
    const isl = window.__island;
    isl.warp(site.I * 3 + 1.5, site.J * 3 + 1.5);
    isl.player.pos.y = isl.build.level;
    isl.setYaw(0);   // face south, through the doorway
    isl.setPitch(0);
    isl.tick(1 / 60);
  }, site);
  await new Promise((r) => setTimeout(r, 200));
  await page.screenshot({ path: OUT + '\\build_inside.png' });

  // ---- K. Escape exits build mode ------------------------------------------------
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