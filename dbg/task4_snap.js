// task4_snap.js — todo.txt task 4: "the snapping points for walls/windows/
// doorways are not correct … i want to be able to place walls/windows/doors on
// top of other walls/windows/doors, or the edges of square or triangle floors.
// right now it only allows me to place … on the edges of … foundations, which
// only allows me to build 1 storey buildings."
//
// The fix gives walls three snap families and never lets one land free:
//   sup is a wall  -> stack on the same mid/yaw, base at the wall's top
//   sup is a floor -> seat on the floor's edge, base at the slab top
//   fid is a foundation edge -> the ground storey (unchanged baseline)
// candidatesFor() now offers all three, so the build UI can grow a building
// past one storey.
//
// One scene at (0,0) builds a four-storey column on foundation edge 0 and a
// two-piece column (window then doorway) on the opposite edge 2, then checks:
//   geometry   — each storey seats at the right height on the right line
//   candidates — socketsAt exposes foundation-edge, floor-edge and wall-top slots
//   refusals   — free wall, missing support, foundation-as-support, bad edge
//   cascade    — removing a wall drops the storeys stacked on it; removing the
//                floor drops the walls seated on it (and the doorway above them)
//                while the foundation and ground-storey wall survive.
//
// Run: node dbg/task4_snap.js   (needs the static server on :8021)
const puppeteer = require('./virtual_input');

const URL = 'http://localhost:8021/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    headless: 'shell',
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 900, height: 620 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 30000 });
  await sleep(300);

  const res = await page.evaluate(async () => {
    const isl = window.__island;
    const B = isl.build;
    const WALL_H = 3, FLOOR_T = 0.2;
    const checks = [];
    const near = (a, b) => Math.abs(a - b) < 1e-3;
    const get = (id) => B.pieces.find((q) => q.id === id) || null;
    const has = (id) => get(id) !== null;
    const chk = (name, pass, got, expect) => checks.push({ name, pass, got, expect });

    // Keep the player far from the build so 'you are standing there' never fires.
    isl.warp(30, 30);
    B.clearAll();
    B.enterBuild();

    // ---- build the multi-storey structure -------------------------------
    const F = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const fTop = F.ok ? F.piece.maxY : null;
    const fid = F.ok ? F.piece.id : null;

    // Ground storey: wall on foundation edge 0 (the baseline that must keep working).
    const W1 = B.placeAt('wall', { type: 'wall', fid, e: 0 });
    // Slab over the foundation: its top is the second storey's floor.
    const FL = B.placeAt('floor_sq', { type: 'floor_sq', fid });
    const flTop = FL.ok ? FL.piece.maxY : null;
    const flId = FL.ok ? FL.piece.id : null;

    // Second storey: wall on the floor's edge 0 (sup = floor) — the fix.
    const W2 = B.placeAt('wall', { type: 'wall', sup: flId, e: 0 });
    // Third storey: wall stacked straight up on W2 (sup = wall) — the fix.
    const W3 = B.placeAt('wall', { type: 'wall', sup: W2.ok ? W2.piece.id : null });
    // Fourth storey: stacked again.
    const W4 = B.placeAt('wall', { type: 'wall', sup: W3.ok ? W3.piece.id : null });
    // Window on the opposite floor edge (edge 2, clear of the edge-0 column).
    const WIN = B.placeAt('wall_window', { type: 'wall_window', sup: flId, e: 2 });
    // Doorway stacked on the window (same edge-2 line, one storey up).
    const DOOR = B.placeAt('wall_doorway', { type: 'wall_doorway', sup: WIN.ok ? WIN.piece.id : null });

    const ids = { F, W1, FL, W2, W3, W4, WIN, DOOR };
    const pid = (r) => (r && r.ok) ? r.piece.id : null;

    // ---- geometry checks ------------------------------------------------
    const d = (r) => (r && r.ok) ? r.piece.d : null;
    const base = (r) => (r && r.ok) ? r.piece.d.base : null;

    chk('foundation placed', F.ok === true, F.ok, true);
    chk('ground wall on foundation edge', W1.ok === true && near(base(W1), fTop),
      `ok=${W1.ok} base=${base(W1)} fTop=${fTop}`, 'ok, base=fTop');
    chk('floor slab on foundation', FL.ok === true && near(flTop, fTop + WALL_H),
      `ok=${FL.ok} top=${flTop} fTop+3=${fTop + WALL_H}`, 'ok, top=fTop+3');

    // Second storey seats on the slab top, on the same line as the ground wall.
    chk('wall on floor edge (2nd storey)', W2.ok === true && near(base(W2), flTop) && near(d(W2).top, flTop + WALL_H),
      `ok=${W2.ok} reason=${W2.reason} base=${base(W2)} flTop=${flTop}`, 'ok, base=flTop');
    chk('  2nd-storey line matches ground wall', W2.ok && W1.ok &&
      near(d(W2).mid[0], d(W1).mid[0]) && near(d(W2).mid[1], d(W1).mid[1]) && near(d(W2).yaw, d(W1).yaw),
      `mid=${JSON.stringify(d(W2) && d(W2).mid)} yaw=${d(W2) && d(W2).yaw}`, 'same mid+yaw as W1');

    // Third / fourth storeys stack straight up on the wall below.
    chk('wall stacked on wall (3rd storey)', W3.ok === true && near(base(W3), W2.ok ? W2.piece.maxY : null),
      `ok=${W3.ok} reason=${W3.reason} base=${base(W3)} w2Top=${W2.ok ? W2.piece.maxY : null}`, 'ok, base=W2.top');
    chk('wall stacked on wall (4th storey)', W4.ok === true && near(base(W4), W3.ok ? W3.piece.maxY : null),
      `ok=${W4.ok} reason=${W4.reason} base=${base(W4)} w3Top=${W3.ok ? W3.piece.maxY : null}`, 'ok, base=W3.top');
    chk('  stacked storeys keep the same line', W3.ok && W2.ok && near(d(W3).mid[0], d(W2).mid[0]) && near(d(W3).yaw, d(W2).yaw),
      `mid=${JSON.stringify(d(W3) && d(W3).mid)} yaw=${d(W3) && d(W3).yaw}`, 'same mid+yaw as W2');

    // Window + doorway variants go through the same snap path.
    chk('window on floor edge', WIN.ok === true && near(base(WIN), flTop) && WIN.piece.type === 'wall_window',
      `ok=${WIN.ok} reason=${WIN.reason} base=${base(WIN)} type=${WIN.piece && WIN.piece.type}`, 'ok, base=flTop, wall_window');
    chk('doorway stacked on window', DOOR.ok === true && near(base(DOOR), WIN.ok ? WIN.piece.maxY : null) &&
      DOOR.piece.type === 'wall_doorway' && near(d(DOOR).mid[0], d(WIN).mid[0]),
      `ok=${DOOR.ok} reason=${DOOR.reason} base=${base(DOOR)} winTop=${WIN.ok ? WIN.piece.maxY : null} type=${DOOR.piece && DOOR.piece.type}`, 'ok, base=WIN.top, wall_doorway');

    // The whole column reaches four storeys above the foundation — past one.
    const colTop = W4.ok ? W4.piece.maxY : null;
    chk('column tops out past one storey', colTop !== null && colTop >= fTop + 3 * WALL_H - 1e-3,
      `colTop=${colTop} fTop+9=${fTop + 9}`, '>= fTop+9');

    // ---- candidate sockets expose all three families --------------------
    B.setPiece('wall');
    const cands = B.socketsAt(0, 0);
    let nFid = 0, nFloorEdge = 0, nWallTop = 0;
    for (const c of cands) {
      const s = c.slot;
      if (s.fid != null && s.sup == null) nFid++;
      else if (s.sup != null && s.e != null) nFloorEdge++;
      else if (s.sup != null && s.e == null) nWallTop++;
    }
    chk('candidates: foundation-edge slots', nFid > 0, `nFid=${nFid}`, '>0');
    chk('candidates: floor-edge slots (upper storeys)', nFloorEdge > 0, `nFloorEdge=${nFloorEdge}`, '>0');
    chk('candidates: wall-top slots (stacking)', nWallTop > 0, `nWallTop=${nWallTop}`, '>0');

    // ---- refusals: walls never land free or on a bad support ------------
    const free = B.placeAt('wall', { type: 'wall', x: 60, z: 60, yaw: 0 });
    chk('free wall refused', free.ok === false && free.reason === 'blocked',
      `ok=${free.ok} reason=${free.reason}`, 'ok=false, blocked');
    const badSup = B.placeAt('wall', { type: 'wall', sup: 999999 });
    chk('missing support refused', badSup.ok === false && badSup.reason === 'blocked',
      `ok=${badSup.ok} reason=${badSup.reason}`, 'ok=false, blocked');
    const supFound = B.placeAt('wall', { type: 'wall', sup: fid });
    chk('foundation-as-support refused', supFound.ok === false && supFound.reason === 'blocked',
      `ok=${supFound.ok} reason=${supFound.reason}`, 'ok=false, blocked');
    const badEdge = B.placeAt('wall', { type: 'wall', sup: flId, e: 42 });
    chk('bad edge index refused', badEdge.ok === false && badEdge.reason === 'blocked',
      `ok=${badEdge.ok} reason=${badEdge.reason}`, 'ok=false, blocked');

    // ---- removal cascades ----------------------------------------------
    // Removing the third-storey wall drops the fourth (stacked on it) but the
    // support (W2) survives.
    const rW3 = B.removePieceById(pid(W3));
    chk('remove 3rd storey: true + drops 4th, keeps support',
      rW3 === true && !has(pid(W3)) && !has(pid(W4)) && has(pid(W2)),
      `removed=${rW3} w3Gone=${!has(pid(W3))} w4Gone=${!has(pid(W4))} w2Alive=${has(pid(W2))}`, 'true, W3/W4 gone, W2 alive');

    // Removing the floor tears down the walls seated on it (2nd storey + the
    // window, and the doorway stacked on the window) — the foundation and the
    // ground-storey wall (fid-based) survive.
    const rFL = B.removePieceById(pid(FL));
    chk('remove floor: drops seated walls + doorway, keeps foundation + ground wall',
      rFL === true && !has(pid(FL)) && !has(pid(W2)) && !has(pid(WIN)) && !has(pid(DOOR)) && has(pid(F)) && has(pid(W1)),
      `removed=${rFL} flGone=${!has(pid(FL))} w2Gone=${!has(pid(W2))} winGone=${!has(pid(WIN))} doorGone=${!has(pid(DOOR))} fAlive=${has(pid(F))} w1Alive=${has(pid(W1))}`, 'true, FL/W2/WIN/DOOR gone, F/W1 alive');

    return { checks, fTop, colTop, counts: { pieces: B.count() } };
  });

  console.log(`foundation top fTop=${res.fTop && res.fTop.toFixed(3)}  column top=${res.colTop && res.colTop.toFixed(3)}  pieces left=${res.counts.pieces}`);
  let pass = 0, fail = 0;
  for (const c of res.checks) {
    const tag = c.pass ? 'OK ' : 'BAD';
    console.log(`  [${tag}] ${c.name}  (got: ${c.got} | expect: ${c.expect})`);
    c.pass ? pass++ : fail++;
  }
  console.log(errs.length ? 'PAGE ERRORS: ' + errs.join(' | ') : 'no page errors');
  if (fail) {
    console.log(`TASK4 SNAP TESTS FAIL (${fail} of ${res.checks.length})`);
    await browser.close();
    process.exit(1);
  }
  console.log(`TASK4 SNAP TESTS PASS (${pass}/${res.checks.length} checks)`);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });