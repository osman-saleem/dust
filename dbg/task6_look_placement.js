// Task 6 probe: the placement outline follows the gaze only.
//   * wall-family sockets are actual oriented wall volumes; looking at the top
//     of any wall selects that wall's next-storey socket (nearest valid aimed
//     socket along the ray when several are in line);
//   * Q/U/wheel no longer cycle an outline;
//   * in a 2x1 foundation room, standing on one foundation and looking at the
//     other selects a valid L/U stair outline on the aimed foundation, even
//     when the player stands within the old radius margin of its footprint;
//   * nothing behind the camera is offered, and simply looking elsewhere
//     changes the outline without any key press.
// Run: node dbg/task6_look_placement.js   (expects http://localhost:8021 serving)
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
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 60000 });
  // Let the initial multiplayer welcome/snapshot reset finish before building
  // test pieces; otherwise a late welcome can legitimately clear the room's
  // world in the middle of the first synchronous test section.
  await page.waitForFunction('window.__island.multiplayer && window.__island.multiplayer.online === true', { timeout: 15000 });

  const r = await page.evaluate(async () => {
    const isl = window.__island, B = isl.build;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const round = (v) => (typeof v === 'number' ? +v.toFixed(3) : null);
    isl.inventory.setLocked(true);
    const out = { walls: {}, line: {}, stairs: {} };
    try {

    const snap = (c) => {
      if (!c) return null;
      const d = c.d || {};
      return { ok: c.ok, reason: c.reason || '', type: c.slot.type, sup: c.slot.sup || null, fid: c.slot.fid || null,
        e: c.slot.e == null ? null : c.slot.e, cx: round(d.cx), cz: round(d.cz), base: round(d.base), top: round(d.top),
        mid: d.mid ? d.mid.map(round) : null };
    };
    const list = () => B.candidates.map(snap);
    const lookAt = async (px, pz, tx, ty, tz) => {
      isl.warp(px, pz);
      await sleep(160);
      const eye = isl.camera.position;
      const dx = tx - eye.x, dy = ty - eye.y, dz = tz - eye.z;
      isl.setYaw(Math.atan2(-dx, -dz));
      isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
      // Wait for the aim-driven updateGhost refresh instead of assuming a
      // fixed frame time: software WebGL startup can delay the first rendered
      // frames on a busy host. If no valid candidate ever arrives, the
      // deadline expires and the original assertions still fail normally.
      const deadline = performance.now() + 2500;
      while (performance.now() < deadline) {
        await sleep(40);
        if (B.candidates.length && B.candidates.some((c) => c.ok)) break;
      }
      await sleep(80);
    };
    const fresh = async () => { B.clearAll(); B.enterBuild(); isl.warp(20, 20); await sleep(70); };

    // ---------------- A. Several walls: aim selects that wall's top ----------
    await fresh();
    const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const base = f.piece.d.maxY;
    const wS = B.placeAt('wall', { type: 'wall', fid: f.piece.id, e: 0 });
    const wE = B.placeAt('wall', { type: 'wall', fid: f.piece.id, e: 1 });
    const wW = B.placeAt('wall', { type: 'wall', fid: f.piece.id, e: 3 });
    out.walls.placed = [wS.ok, wE.ok, wW.ok];
    out.walls.ids = { S: wS.piece && wS.piece.id, E: wE.piece && wE.piece.id, W: wW.piece && wW.piece.id };
    out.walls.base = round(base);
    B.setPiece('wall');
    await lookAt(0, 0, 0, base + 3, -1.5); // top centre of the south wall
    out.walls.atSouthTop = { idx: B.candIndex, cands: list(), ghost: !!B.ghost };
    await lookAt(0, 0, 0, base + 3.25, -1.5); // a little above that top
    out.walls.aboveSouthTop = { idx: B.candIndex, cands: list() };
    await lookAt(0, 0, 1.5, base + 3, 0); // turn to the east wall top
    out.walls.atEastTop = { idx: B.candIndex, cands: list() };
    await lookAt(0, 0, -1.5, base + 3, 0); // turn to the west wall top
    out.walls.atWestTop = { idx: B.candIndex, cands: list() };
    await lookAt(0, 0, 1.5, base + 3, 0);

    // Pressing every old/claimed cycle input must not change the outline.
    const before = JSON.stringify({ gate: B.candidates, idx: B.candIndex, ghostPos: B.ghost && B.ghost.children[0].position.toArray() });
    const key = (type, code) => document.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }));
    for (const code of ['KeyQ', 'KeyU']) { key('keydown', code); key('keyup', code); }
    const canvas = isl.renderer.domElement;
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }));
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true }));
    await sleep(160);
    const after = JSON.stringify({ gate: B.candidates, idx: B.candIndex, ghostPos: B.ghost && B.ghost.children[0].position.toArray() });
    out.walls.cycleIgnored = before === after;
    out.walls.afterCycle = { idx: B.candIndex, cands: list() };

    // ---------------- B. Nearest valid aimed socket along one ray -------------
    await fresh();
    const fl = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const flBase = fl.piece.d.maxY;
    const flS = B.placeAt('wall', { type: 'wall', fid: fl.piece.id, e: 0 });
    const flN = B.placeAt('wall', { type: 'wall', fid: fl.piece.id, e: 2 });
    const southTile = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: -3, yaw: 0, snapTo: fl.piece.id });
    out.line.setup = [fl.ok, flS.ok, flN.ok, southTile.ok];
    out.line.ids = { S: flS.piece && flS.piece.id, N: flN.piece && flN.piece.id };
    out.line.southTileTop = southTile.ok ? round(southTile.piece.d.maxY) : null;
    B.setPiece('wall');
    // Stand far enough south that one upward glance passes through the upper
    // wall-volume above both opposing walls.
    await lookAt(0, -4.35, 0, flBase + 3.12, -1.5);
    out.line.look = { idx: B.candIndex, cands: list(), ghost: !!B.ghost, aimDistance: 0 };

    // ---------------- C. 2x1 room: stairs on the other foundation -----------
    for (const type of ['u_stairs', 'l_stairs']) {
      await fresh();
      const fa = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
      if (!fa.ok || !fa.piece) return { ...out, error: type + ' fa: ' + JSON.stringify({ ok: fa.ok, reason: fa.reason, has: !!fa.piece }), pieces: B.pieces.map((p) => p.type) };
      const fb = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 3, z: 0, yaw: 0, snapTo: fa.piece.id });
      if (!fb.ok || !fb.piece) return { ...out, error: type + ' fb: ' + JSON.stringify({ ok: fb.ok, reason: fb.reason, has: !!fb.piece, fa: !!fa.piece, pieces: B.pieces.map((p) => p.type) }) };
      B.setPiece(type);
      B.stairRot = 0;
      const info = { setup: [fa.ok, fb.ok], ids: { A: fa.piece.id, B: fb.piece.id }, base: round(fa.piece.d.maxY) };
      // Horizontal gaze from the middle of A straight at B: the view ray
      // enters B's stair tile volume. A is underfoot and is not selected.
      isl.warp(0, 0); await sleep(160);
      isl.setYaw(-Math.PI / 2); // forward +X
      isl.setPitch(0);
      await sleep(280);
      info.fromCenterHorizontal = { pos: isl.player.pos.toArray().map(round), idx: B.candIndex, cands: list(), ghost: !!B.ghost };
      // Stand on A but within 0.6 m of B's stair footprint across the seam:
      // the old radius veto rejected this even though the player is not on
      // the aimed foundation. Aiming horizontally still points at B.
      isl.warp(1.3, 0); await sleep(160);
      isl.setYaw(-Math.PI / 2); isl.setPitch(0);
      await sleep(300);
      info.fromNearSeam = { pos: isl.player.pos.toArray().map(round), idx: B.candIndex, cands: list(), ghost: !!B.ghost };
      // Also aim downward at B's top from near the seam; should be the same.
      await lookAt(1.3, 0, 3, fa.piece.d.maxY, 0);
      info.fromNearSeamDown = { idx: B.candIndex, cands: list(), ghost: !!B.ghost };
      // Place from the gaze-selected outline and confirm the actual piece is
      // on B (not A, not a different socket).
      B.placeFromAim();
      await sleep(100);
      const newPieces = B.pieces.filter((p) => p.type === type);
      info.placed = { count: newPieces.length, sup: newPieces.length ? newPieces[0].d.sup : null, base: newPieces.length ? round(newPieces[0].d.base) : null };
      // Looking back at own tile A: B is behind the camera and must not appear.
      // Recreate the two empty foundations for the behind-camera check.
      isl.warp(20, 20); await sleep(60);
      B.clearAll(); B.enterBuild();
      const fa2 = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
      if (!fa2.ok || !fa2.piece) return { ...out, error: type + ' fa2 failed: ' + fa2.reason };
      const fb2 = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 3, z: 0, yaw: 0, snapTo: fa2.piece.id });
      if (!fb2.ok || !fb2.piece) return { ...out, error: type + ' fb2 failed: ' + fb2.reason };
      info.idsAfter = { A: fa2.piece.id, B: fb2.piece.id };
      B.setPiece(type); B.stairRot = 0;
      // Stand near the west edge of A, face west (away from B), look down at
      // A's own top surface. Only A is in front; B is behind the camera.
      await lookAt(-1.2, 0, -1.2, fa.piece.d.maxY, 0.4);
      info.lookOwnAwayFromB = { idx: B.candIndex, cands: list(), ghost: !!B.ghost };
      // Sweep around: now look east at B again from the same spot.
      await lookAt(-1.2, 0, 3, fa.piece.d.maxY, 0);
      info.lookAcrossToB = { idx: B.candIndex, cands: list(), ghost: !!B.ghost };
      out.stairs[type] = info;
    }
    return out;
    } catch (e) { return { ...out, thrown: String(e.stack || e) }; }
  });

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  const checks = [];
  const W = r.walls;
  checks.push(['wall setup: foundation plus south/east/west walls placed', JSON.stringify(W.placed) === '[true,true,true]']);
  const one = (v, id) => v && v.cands && v.cands.length === 1 && v.cands[0].ok === true && v.cands[0].sup === id && v.idx === 0;
  checks.push(['aiming at the south wall top outlines the new wall on that wall (valid, index 0)', one(W.atSouthTop, W.ids.S)]);
  checks.push(['aiming slightly above the same wall top still outlines its wall-top socket', one(W.aboveSouthTop, W.ids.S)]);
  checks.push(['looking at the east wall top automatically switches to the east wall-top socket', one(W.atEastTop, W.ids.E)]);
  checks.push(['looking at the west wall top automatically switches to the west wall-top socket', one(W.atWestTop, W.ids.W)]);
  checks.push(['Q, U and both wheel directions never cycle the placement outline', W.cycleIgnored === true && one(W.afterCycle, W.ids.E)]);
  const LN = r.line;
  checks.push(['line-of-sight setup: opposing walls + outer standing tile placed', !!(LN.setup && LN.setup.every(Boolean) && LN.southTileTop !== null)]);
  checks.push(['two valid wall-top sockets lie along the upward gaze', LN.look && LN.look.cands.length >= 2 && LN.look.cands.every((c) => c.ok && [LN.ids.S, LN.ids.N].includes(c.sup))]);
  checks.push(['the nearest valid aimed socket (south wall) is chosen as the outline', LN.look && LN.look.cands.length >= 2 && LN.look.cands[0].sup === LN.ids.S && LN.look.cands[1].sup === LN.ids.N && LN.look.idx === 0]);
  for (const type of ['u_stairs', 'l_stairs']) {
    const S = r.stairs[type], L = type === 'u_stairs' ? 'U' : 'L';
    checks.push([`${L}: 2x1 foundations placed at the shared level`, S && S.setup && S.setup.every(Boolean)]);
    checks.push([`${L}: horizontal gaze from the middle of A selects a valid stair outline on B only`, S.fromCenterHorizontal && S.fromCenterHorizontal.cands.length === 1 && S.fromCenterHorizontal.cands[0].ok && S.fromCenterHorizontal.cands[0].sup === S.ids.B && S.fromCenterHorizontal.idx === 0 && S.fromCenterHorizontal.ghost]);
    checks.push([`${L}: standing on A within 0.6 m of B's footprint still gets a valid aimed outline on B`, S.fromNearSeam && S.fromNearSeam.cands.length === 1 && S.fromNearSeam.cands[0].ok && S.fromNearSeam.cands[0].sup === S.ids.B]);
    checks.push([`${L}: downward aim onto B's top also chooses B`, S.fromNearSeamDown && S.fromNearSeamDown.cands.length === 1 && S.fromNearSeamDown.cands[0].ok && S.fromNearSeamDown.cands[0].sup === S.ids.B]);
    checks.push([`${L}: placing the selected outline puts the stair on the aimed foundation B`, S.placed && S.placed.count === 1 && S.placed.sup === S.ids.B && Math.abs(S.placed.base - S.base) < 1e-6]);
    checks.push([`${L}: looking away at own A never counts B behind the camera`, S.lookOwnAwayFromB && S.lookOwnAwayFromB.cands.every((c) => c.sup === S.idsAfter.A)]);
    checks.push([`${L}: simply turning back to B selects B again (no key press)`, S.lookAcrossToB && S.lookAcrossToB.cands.length === 1 && S.lookAcrossToB.cands[0].ok && S.lookAcrossToB.cands[0].sup === S.idsAfter.B]);
  }
  checks.push(['no page errors', errs.length === 0]);
  let pass = true;
  for (const [name, ok] of checks) {
    console.log((ok ? 'PASS' : 'FAIL') + '  ' + name);
    if (!ok) pass = false;
  }
  console.log(pass ? 'ALL PASS' : 'FAIL');
  await browser.close();
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
