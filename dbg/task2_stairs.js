// Todo task 2 probe: L/U stairs rebuild and placement rules.
//
//   * placement: L/U seat on square foundations / square floors only — the
//     triangular tile and bare ground offer no slot; a hand-made slot on a
//     triangular support is refused
//   * snap: the piece anchors flush to the support tile edge on the climbing
//     side (first step starts right on the edge) with its perpendicular extent
//     centred on the tile; yaw is the support's yaw offset by the quarter turns
//     cycled with R; stacked supports (floor over foundation) resolve to the
//     topmost surface; a free floor_sq is a valid support too
//   * geometry: 18 risers (9 per flight) of WALL_H/18 each on a 45-degree
//     slope (tread depth = riser height); every step edge differs by one
//     riser; last tread lands exactly on the next slab height; footprint stays
//     inside the 3 m tile; mesh census 18 treads + 4 stringers + 1 landing
//   * R: cycles stairRot while the aim is over a support, falls through to the
//     pieces wheel otherwise (the wheel regression in task7_stairs.js)
//   * walking: up flight A, across the landing, up flight B for both pieces
//   * cascade: removing the support removes the stairs with it
//   * screenshots: dbg/shot_l.png and dbg/shot_u.png for visual comparison
//     against the reference photos
// Run: node dbg/task2_stairs.js   (expects http://localhost:8021 already serving)
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';

let failures = 0;
function check(name, cond) {
  console.log((cond ? 'PASS' : 'FAIL') + '  ' + name);
  if (!cond) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (v, t, tol) => v !== undefined && Math.abs(v - t) <= tol;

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
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 30000 });
  await sleep(300);

  // ---- A. supports, validation, candidate slots ------------------------------
  const A = await page.evaluate(async () => {
    const isl = window.__island, B = isl.build;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // Put the eye on a point P outside the support and tilt it down so the
    // screen-centre ray crosses the support's top plane 55% of the way from P
    // to its centre — i.e. strictly inside the tile. A fixed pitch from a
    // fixed distance is not reliable: the support tops sit ~1.2 m above the
    // surrounding ground, so the crossing point slides with the viewpoint.
    const aimAt = (px, pz, sx, sz, top) => {
      isl.warp(px, pz);
      const eye = isl.player.pos.y + 1.7;
      const h = Math.hypot(sx - px, sz - pz);
      const dx = sx - px, dz = sz - pz;
      isl.setYaw(Math.atan2(-dx, -dz));
      isl.setPitch(-Math.atan2(eye - top, h * 0.55));
    };
    // For placing pieces ON a support the reliable viewpoint is standing on
    // the support's top plane in its uncovered corner notch (the strip the
    // L/U flight footprints leave open) and looking straight down: the ray
    // meets the top plane exactly there, inside the tile, and the player is
    // far enough from the flight polys that "you are standing there" does not
    // fire. Eye-from-ground aims cannot work for tops that sit above eye
    // level (a stacked floor is WALL_H over the foundation top).
    const lookDown = (x, z) => {
      isl.warp(x, z);
      isl.setPitch(-1.45);
    };
    const res = {};
    window.__aimAt = aimAt;
    window.__lookDown = lookDown;
    B.clearAll();
    B.enterBuild(); // candidates only update in build mode; updateGhost runs per frame
    const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const tri = B.placeAt('foundation_tri', { type: 'foundation_tri', x: 10, z: 0, yaw: 0 });
    res.placed = !!(f.ok && tri.ok);
    const fId = f.piece.id, triId = tri.piece.id;
    res.base = f.piece.d.maxY;

    // a hand-made slot seated on a triangular top is refused
    res.triRefused = B.validate({ type: 'l_stairs', sup: triId, x: 10, z: 0, yaw: 0 }).ok === false;

    // aim on the square tile: one candidate, seated on the foundation, yaw 0
    lookDown(0.8, -0.8);
    B.setPiece('l_stairs');
    await sleep(200);
    let c = B.candidates;
    res.squareCandidate = c.length === 1 && c[0].slot.sup === fId &&
      Math.abs(c[0].slot.yaw) < 1e-9;

    // aim on the triangular tile: no candidate
    aimAt(12.5, 0, 10, 0, tri.piece.d.maxY);
    await sleep(200);
    res.triNoCandidate = B.candidates.length === 0;

    // aim on bare ground: no candidate
    isl.warp(20, 20); isl.setYaw(0); isl.setPitch(-0.6);
    await sleep(200);
    res.groundNoCandidate = B.candidates.length === 0;
    // Park stairRot back at 0 without relying on the previous section's
    // leftover state: stand on a support top and aim straight down so
    // candidatesFor(aim) is non-empty — the contextual R handler only
    // rotates while a candidate is aimed at, otherwise it opens the wheel —
    // then cycle R until stairRot is 0. Callers set the aim first.
    window.__spinTo0 = async () => {
      const down = (code) => document.dispatchEvent(new KeyboardEvent('keydown', { code }));
      const up = (code) => document.dispatchEvent(new KeyboardEvent('keyup', { code }));
      for (let i = 0; i < 4; i++) {
        if (B.stairRot === 0) break;
        down('KeyR'); await sleep(40); up('KeyR'); await sleep(40);
      }
      return B.stairRot;
    };
    return res;
  });
  check('square foundation and triangular tile both place', A.placed);
  check('a slot seated on a triangular top is refused', A.triRefused);
  check('aiming on the square tile offers one seated candidate', A.squareCandidate);
  check('aiming on the triangular tile offers none', A.triNoCandidate);
  check('aiming on bare ground offers none', A.groundNoCandidate);

  // ---- B. snap, geometry, mesh census -----------------------------------------
  const B = await page.evaluate(async () => {
    const isl = window.__island, B = isl.build;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const res = {};
    const f = B.pieces.find((p) => p.type === 'foundation_sq');
    window.__lookDown(0.8, -0.8);
    B.setPiece('l_stairs');
    await sleep(200);
    const placed = B.placeAt(B.candidates[0].slot.type, B.candidates[0].slot);
    res.placedOk = placed.ok === true;
    const pc = placed.piece, d = pc.d;
    window.__l0 = pc.id;
    res.yaw0 = Math.abs(pc.yaw) < 1e-9;
    res.risers = d.n === 18 && d.treads.length === 18;
    res.rise = Math.abs(d.rise - 3 / 18) < 1e-9;
    const tops = d.treads.map((t) => t.top);
    let uniform = true;
    for (let k = 1; k < tops.length; k++)
      if (Math.abs((tops[k] - tops[k - 1]) - d.rise) > 1e-6) uniform = false;
    res.uniformRise = uniform;
    res.firstTop = Math.abs(tops[0] - (f.d.maxY + d.rise)) < 1e-6;
    res.lastTop = Math.abs(tops[17] - (f.d.maxY + 3)) < 1e-6;
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (const q of d.polys)
      for (const [px, pz] of q) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (pz < minZ) minZ = pz;
        if (pz > maxZ) maxZ = pz;
      }
    res.footprint = (maxX - minX) <= 2.9 && (maxZ - minZ) <= 2.9;
    // snap means the seat-side face sits flush with the tile edge on the
    // climbing side (here yaw 0: the south edge at z = -1.5) while the
    // perpendicular extent stays centred on the tile centre (x = 0)
    res.flushSouth = Math.abs(minZ - -1.5) < 1e-6;
    res.centrePerp = Math.abs((minX + maxX) / 2) < 1e-6;
    res.slope45 = Math.abs(Math.atan2(d.rise, d.tread) * 180 / Math.PI - 45) < 1e-9;
    // the first tread's south face is the footprint's south edge: it must
    // start right on the tile edge, not inset
    res.firstFlush = Math.abs((d.treads[0].z - d.tread / 2) - -1.5) < 1e-6;
    const ms = pc.group.children.filter((m) => m.isMesh).map((m) => ({
      sx: m.scale.x, sy: m.scale.y, sz: m.scale.z,
    }));
    res.treadMeshes = ms.filter((m) => m.sz < 0.2 && m.sx > 1 && m.sy < 0.15).length;
    res.railMeshes = ms.filter((m) => m.sx < 0.2 && m.sy > 0.1 && m.sy < 0.2 && m.sz > 0.5).length;
    res.meshCount = ms.length;
    res.ladderFloors = pc.floors.length > 0 && pc.floors.every((fl) => fl.ladder === true);
    return res;
  });
  check('the candidate places', B.placedOk);
  check('the footprint sits flush with the tile edge on the climbing side', B.flushSouth);
  check('the perpendicular extent stays centred on the tile', B.centrePerp);
  check('the slope is 45 degrees', B.slope45);
  check('the first tread starts right on the tile edge', B.firstFlush);
  check('yaw 0 copies the support yaw', B.yaw0);
  check('18 risers over 18 treads', B.risers);
  check('riser height is WALL_H/18', B.rise);
  check('every step edge differs by exactly one riser', B.uniformRise);
  check('first tread sits one riser above the seat', B.firstTop);
  check('last tread lands at seat + WALL_H', B.lastTop);
  check('footprint fits inside the 3 m tile', B.footprint);
  check('18 thin rung meshes', B.treadMeshes === 18);
  check('4 stringer rails', B.railMeshes === 4);
  check('mesh census is 18 rungs + 4 rails + 1 landing', B.meshCount === 23);
  check('walkable surfaces are marked as ladder', B.ladderFloors);

  // ---- C. R rotation -----------------------------------------------------------
  const C = await page.evaluate(async () => {
    const isl = window.__island, B = isl.build;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const res = {};
    const wrap = (a) => ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    const down = (code) => document.dispatchEvent(new KeyboardEvent('keydown', { code }));
    const up = (code) => document.dispatchEvent(new KeyboardEvent('keyup', { code }));
    // the stair placed in section B would conflict with any new one on the
    // same tile, so clear it before cycling the rotation
    B.removePieceById(window.__l0);
    B.setPiece('l_stairs');
    window.__lookDown(0.8, -0.8);
    await sleep(200);
    const rot0 = B.stairRot;
    down('KeyR');
    await sleep(120);
    res.rotAfterKey = B.stairRot === (rot0 + 1) % 4 && B.radialOpen === false;
    res.rotCandYaw = Math.abs(wrap(B.candidates[0].slot.yaw - (rot0 + 1) * Math.PI / 2)) < 1e-9;
    up('KeyR');
    for (let i = 0; i < 3; i++) { down('KeyR'); up('KeyR'); await sleep(30); }
    res.rotFullCircle = B.stairRot === rot0;
    // aim off any support: R falls through to the pieces wheel
    isl.warp(20, 20); isl.setYaw(0); isl.setPitch(-0.6);
    await sleep(150);
    down('KeyR');
    await sleep(120);
    res.radialFallthrough = B.radialOpen === true;
    B.closeRadial(false);
    up('KeyR');
    // place at rot 1 and confirm the placed yaw; at yaw pi/2 the flight A+pad
    // band covers (0.8, -0.8), so the aim notch is the free corner instead.
    // The R press must come after the aim is over the support: the contextual
    // handler only rotates stairRot while candidatesFor(aim) is non-empty and
    // otherwise opens the pieces wheel, so pressing it over bare ground would
    // leave stairRot at 0 and the rot-0 footprint would cover the notch.
    window.__lookDown(-1.0, -1.0);
    B.setPiece('l_stairs');
    await sleep(200);
    down('KeyR'); up('KeyR'); await sleep(60);
    res.rot1Rot = B.stairRot;
    res.rot1Cands = B.candidates.length;
    const p = B.candidates.length ?
      B.placeAt(B.candidates[0].slot.type, B.candidates[0].slot) :
      { ok: false, reason: 'no candidates' };
    res.rot1Yaw = p.ok && p.piece && Math.abs(wrap(p.piece.yaw - Math.PI / 2)) < 1e-9;
    res.rot1Refusal = p.ok ? null : p.reason;
    if (p.ok && p.piece) B.removePieceById(p.piece.id);
    return res;
  });
  check('R cycles stairRot without opening the wheel', C.rotAfterKey);
  check('the candidate yaw follows the quarter turns', C.rotCandYaw);
  check('four presses come back around', C.rotFullCircle);
  check('R opens the wheel when the aim is off a support', C.radialFallthrough);
  check('placing at rot 1 yields a 90-degree yaw', C.rot1Yaw);
  if (!C.rot1Yaw) console.log('  C diagnostics: rot=' + C.rot1Rot + ' cands=' +
    C.rot1Cands + ' refusal=' + C.rot1Refusal);

  // ---- D. floor supports -------------------------------------------------------
  const D = await page.evaluate(async () => {
    const isl = window.__island, B = isl.build;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const res = {};
    const f = B.pieces.find((p) => p.type === 'foundation_sq');
    const fl = B.placeAt('floor_sq', { type: 'floor_sq', fid: f.id });
    res.floorPlaced = fl.ok === true;
    // stacked supports: the floor (topmost surface) wins. That top sits
    // WALL_H over the foundation, far above any ground eye line, so the aim
    // is taken standing on the slab and only the selection is checked — a
    // player standing on the tile would conflict with a stair centred on it.
    window.__lookDown(0.8, -0.8);
    B.setPiece('l_stairs');
    await sleep(200);
    const c = B.candidates;
    res.floorCandidate = c.length === 1 && c[0].slot.sup === fl.piece.id;
    B.removePieceById(fl.piece.id);
    // A free floor_sq with no foundation underneath is a support too. Its
    // top sits WALL_H + FOUND_RISE over the terrain, so a ground eye line
    // cannot aim at it, and the anchored footprint leaves no standable notch
    // on its own tile (every point of the tile is within PLAYER_RADIUS of a
    // tread poly). Stand on a second free slab of the same height beside the
    // support and aim down-axis at it: the eye is ~1.7 m above the target
    // plane, the ray crosses it strictly inside the tile, and it clears the
    // support's east face before that.
    const ff = B.placeAt('floor_sq', { type: 'floor_sq', x: 6, z: 6, yaw: 0 });
    res.freeFloorPlaced = ff.ok === true;
    res.freeFloorReason = ff.ok ? null : ff.reason;
    const st = B.placeAt('floor_sq', { type: 'floor_sq', x: 10, z: 6, yaw: 0 });
    res.standPlaced = st.ok === true;
    // the quarter turn depends on earlier sections, so park stairRot back at
    // 0 while a candidate is aimed at (the contextual R handler only rotates
    // then), then take the off-tile aim at the free support's top plane.
    window.__lookDown(6, 6);
    await sleep(200);
    await window.__spinTo0();
    window.__aimAt(10, 6, 3, 6, ff.piece.d.top);
    await sleep(200);
    const c2 = B.candidates;
    res.freeFloorCands = c2.length;
    res.freeFloorOk = c2.length === 1 && c2[0].ok === true && c2[0].slot.sup === ff.piece.id;
    const p = c2.length && c2[0].ok ?
      B.placeAt(c2[0].slot.type, c2[0].slot) : { ok: false, reason: 'no valid candidate' };
    res.freeFloorRefusal = p.ok ? null : p.reason;
    if (p.ok && p.piece) {
      let cMinX = 1e9, cMaxX = -1e9, cMinZ = 1e9, cMaxZ = -1e9;
      for (const q of p.piece.d.polys)
        for (const [px, pz] of q) {
          if (px < cMinX) cMinX = px;
          if (px > cMaxX) cMaxX = px;
          if (pz < cMinZ) cMinZ = pz;
          if (pz > cMaxZ) cMaxZ = pz;
        }
      // rot 0 anchored at (6,6): the perpendicular extent is centred on the
      // tile (x centre 6) and the climbing extent starts flush with the
      // south edge (z = 4.5), seated on the floor top.
      res.floorSeat = Math.abs((cMinX + cMaxX) / 2 - 6) < 1e-6 &&
        Math.abs(cMinZ - 4.5) < 1e-6 &&
        Math.abs(p.piece.d.base - ff.piece.d.top) < 1e-6;
      B.removePieceById(p.piece.id);
    }
    if (st.ok) B.removePieceById(st.piece.id);
    if (ff.ok) B.removePieceById(ff.piece.id);
    B.clearAll();
    return res;
  });
  check('a floor_sq seats on the foundation', D.floorPlaced);
  check('aiming over stacked supports picks the floor', D.floorCandidate);
  check('the staircase seats on the floor top, flush and centred', D.floorSeat);
  check('a free floor_sq places', D.freeFloorPlaced);
  check('the standing slab places', D.standPlaced);
  check('a free floor_sq is a valid support', D.freeFloorOk);
  if (!D.freeFloorPlaced || !D.standPlaced || !D.freeFloorOk || !D.floorSeat)
    console.log('  D diagnostics: placed=' + D.freeFloorPlaced + ' reason=' + D.freeFloorReason +
      ' stand=' + D.standPlaced + ' cands=' + D.freeFloorCands +
      ' ok=' + D.freeFloorOk + ' refusal=' + D.freeFloorRefusal + ' seat=' + D.floorSeat);

  // ---- E. walking up the L -----------------------------------------------------
  await page.evaluate(async () => {
    const isl = window.__island, B = isl.build;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    B.clearAll();
    window.__wf = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 }).piece;
    B.setPiece('l_stairs');
    // park stairRot at 0 (the notch (0.8,-0.8) is only free at rot 0)
    window.__lookDown(0, 0);
    await sleep(200);
    await window.__spinTo0();
    window.__lookDown(0.8, -0.8);
    await sleep(200);
  });
  await sleep(250);
  const walk = await page.evaluate(async () => {
    const isl = window.__island, B = isl.build;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const p = B.candidates.length ?
      B.placeAt(B.candidates[0].slot.type, B.candidates[0].slot) :
      { ok: false, reason: 'no candidates' };
    if (!p.ok || !p.piece)
      return { base: 0, land: { z: 9, top: 9 }, laneX: 9, lastZ: 9, lastY: 9,
               bTops: [], reachedLand: false, reachedTop: false,
               mid: { x: 0, y: 0, z: 0, og: false }, end: { x: 0, y: 0, z: 0, og: false } };
    window.__wl = p.piece;
    const d = p.piece.d;
    // Hold W until a threshold is met (or give up): fixed sleeps are useless
    // here — the whole L is ~3 m of treads and the walk speed is 4.55 m/s.
    // Reports whether the threshold was actually reached.
    const hold = async (test, maxMs) => {
      isl.keys['KeyW'] = true;
      const t0 = performance.now();
      let reached = false;
      while (performance.now() - t0 < maxMs) {
        if (test()) { reached = true; break; }
        await sleep(5); // fine poll: one 20 ms step at walk speed is ~1.3 tread
        // pitches, too coarse to aim the inertial slide at the top tread
      }
      isl.keys['KeyW'] = false;
      await sleep(60);
      return reached;
    };
    // After the walk stops the body can still be mid step-up: sample only
    // once physics has grounded it (or give up after 1.2 s).
    const settle = async (maxMs) => {
      const t0 = performance.now();
      while (!isl.onGround && performance.now() - t0 < maxMs) await sleep(20);
    };
    // stand on the first tread of flight A, facing +Z
    isl.warp(d.treads[0].x, d.treads[0].z);
    isl.setYaw(Math.PI);
    const r1 = await hold(() => isl.player.pos.z >= d.land.z - 0.2, 1500);
    await settle(1200);
    const mid = { x: isl.player.pos.x, y: isl.player.pos.y, z: isl.player.pos.z, og: isl.onGround };
    // across the landing, then up flight B (which climbs toward +X). Release
    // three treads below the top: the ~0.5 m inertial slide adds two treads,
    // settling on tread 16 or 17 instead of carrying the player off the last
    // tread edge.
    isl.setYaw(-Math.PI / 2);
    const r2 = await hold(() => isl.player.pos.y >= d.treads[14].top - 0.01, 1500);
    await settle(1200);
    const end = { x: isl.player.pos.x, y: isl.player.pos.y, z: isl.player.pos.z, og: isl.onGround };
    return {
      base: window.__wf.d.maxY,
      land: { z: d.land.z, top: d.land.top },
      laneX: d.treads[10].x,
      lastZ: d.treads[17].z,
      lastY: d.treads[17].top,
      bTops: d.treads.slice(9).map((t) => t.top),
      reachedLand: r1, reachedTop: r2,
      mid, end,
    };
  });
  check('reached the landing of the L', walk.mid.z > walk.land.z - 0.2 && near(walk.mid.y, walk.land.top, 0.35) && walk.mid.og);
  check('climbed flight B to seat + WALL_H', near(walk.end.y, walk.lastY, 0.35) && walk.end.og && walk.end.x > walk.laneX);
  if (!walk.reachedLand || !walk.reachedTop || !near(walk.end.y, walk.lastY, 0.35) ||
      !walk.end.og || walk.end.x <= walk.laneX)
    console.log('  E diagnostics: land=' + walk.reachedLand + ' top=' + walk.reachedTop +
      ' mid=' + JSON.stringify(walk.mid) + ' end=' + JSON.stringify(walk.end) +
      ' landTop=' + walk.land.top + ' lastY=' + walk.lastY + ' laneX=' + walk.laneX +
      ' bTops=' + walk.bTops.join(','));

  // ---- F. screenshots (visual comparison with the reference photos) ------------
  // leave build mode for the shot: the ghost preview and the HUD banner are
  // not part of the piece and tint the frame red whenever the aim conflicts
  await page.evaluate(() => {
    const isl = window.__island;
    isl.build.exitBuild();
    isl.warp(0, -3.1);
    isl.setYaw(Math.PI);
    isl.setPitch(0.28);
  });
  await sleep(300);
  await page.screenshot({ path: 'dbg/shot_l.png' });
  await page.evaluate(() => window.__island.build.enterBuild());

  // ---- G. U stairs: placement + walking ---------------------------------------
  const G = await page.evaluate(async () => {
    const isl = window.__island, B = isl.build;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const res = {};
    B.clearAll();
    const fw = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    B.setPiece('u_stairs');
    // The U pad spans the tile's full width, so every point on the foundation
    // top is within PLAYER_RADIUS (0.6 m) of a footprint poly — standing on
    // the tile to aim always fires "you are standing there". Stand on a free
    // floor slab beside the foundation and aim along -X: an axis-aligned ray
    // enters the tile at its edge (x=1.5) instead of its corner, and the pitch
    // is chosen so the ray crosses the foundation top plane at x=-0.3 —
    // strictly inside the tile for any eye height, so the crossing is gradual
    // and deterministic (diagonal or steep off-tile aims bisect the groundAt
    // jump at the tile edge and land on the boundary coin-flip).
    const ff = B.placeAt('floor_sq', { type: 'floor_sq', x: 4, z: 0, yaw: 0 });
    if (!ff.ok) { console.log('  G diagnostics: free floor refused: ' + ff.reason); return Object.assign(res, { base: 0, land: { z: 9, top: 9 }, laneX: 9, lastZ: 9, lastY: 9, mid: { x: 0, y: 0, z: 0, og: false }, lane: { x: 0, y: 0, z: 0 }, end: { x: 0, y: 0, z: 0, og: false } }); }
    isl.warp(3.0, 0.0); // on the free slab, 1.5 m from the foundation tile edge
    isl.setYaw(Math.PI / 2); // face -X, straight at the foundation
    const eye = isl.player.pos.y + 1.7;
    isl.setPitch(-Math.atan((eye - fw.piece.d.maxY) / 3.3)); // cross the top plane at x=-0.3
    await sleep(200);
    const p = B.candidates.length ?
      B.placeAt(B.candidates[0].slot.type, B.candidates[0].slot) :
      { ok: false, reason: 'no candidates' };
    res.placedOk = p.ok === true;
    res.refusal = p.ok ? null : p.reason;
    if (!p.ok || !p.piece)
      return Object.assign(res, {
        base: 0, land: { z: 9, top: 9 }, laneX: 9, lastZ: 9, lastY: 9,
        mid: { x: 0, y: 0, z: 0, og: false }, lane: { x: 0, y: 0, z: 0 },
        end: { x: 0, y: 0, z: 0, og: false },
      });
    const d = p.piece.d;
    const ms = p.piece.group.children.filter((m) => m.isMesh).length;
    res.meshCount = ms;
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (const q of d.polys)
      for (const [px, pz] of q) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (pz < minZ) minZ = pz;
        if (pz > maxZ) maxZ = pz;
      }
    res.footprint = (maxX - minX) <= 2.9 && (maxZ - minZ) <= 2.9;
    const hold = async (test, maxMs) => {
      isl.keys['KeyW'] = true;
      const t0 = performance.now();
      while (performance.now() - t0 < maxMs && !test()) await sleep(5);
      isl.keys['KeyW'] = false;
      await sleep(60);
    };
    const settle = async (maxMs) => {
      const t0 = performance.now();
      while (!isl.onGround && performance.now() - t0 < maxMs) await sleep(20);
    };
    // stand on the first tread of flight A, facing +Z
    isl.warp(d.treads[0].x, d.treads[0].z);
    isl.setYaw(Math.PI);
    await hold(() => isl.player.pos.z >= d.land.z - 0.2, 1500);
    await settle(1200);
    const mid = { x: isl.player.pos.x, y: isl.player.pos.y, z: isl.player.pos.z, og: isl.onGround };
    // across the pad into the return lane, which climbs back toward -Z:
    // release one short of the lane so the inertial slide lands on the lane
    // treads (the slide covers ~0.3 m on the flat pad)
    isl.setYaw(-Math.PI / 2);
    await hold(() => isl.player.pos.x >= d.treads[9].x - 0.15, 1500);
    const lane = { x: isl.player.pos.x, y: isl.player.pos.y, z: isl.player.pos.z };
    // release three treads below the top: the ~0.5 m inertial slide adds two,
    // settling on tread 16 or 17
    isl.setYaw(0); // face -Z, up the return flight; stop by height
    await hold(() => isl.player.pos.y >= d.treads[14].top - 0.01, 1500);
    await settle(1200);
    const end = { x: isl.player.pos.x, y: isl.player.pos.y, z: isl.player.pos.z, og: isl.onGround };
    // hand the slab back before the screenshot and the cascade check: it does
    // not cascade with the foundation, so it would pollute shot_u.png and
    // leave a stray piece in the removal count
    if (p.ok && p.piece) B.removePieceById(ff.piece.id);
    return Object.assign(res, {
      base: fw.piece.d.maxY,
      land: { z: d.land.z, top: d.land.top },
      laneX: d.treads[9].x,
      lastZ: d.treads[17].z,
      lastY: d.treads[17].top,
      mid, lane, end,
    });
  });
  check('U stairs place', G.placedOk);
  if (!G.placedOk || G.meshCount !== 23 || !G.footprint || G.lane.x <= G.laneX - 0.1)
    console.log('  G diagnostics: placed=' + G.placedOk + ' refusal=' + G.refusal +
      ' mesh=' + G.meshCount + ' foot=' + G.footprint +
      ' laneX=' + G.laneX + ' lane=' + JSON.stringify(G.lane) +
      ' mid=' + JSON.stringify(G.mid) + ' end=' + JSON.stringify(G.end) +
      ' land=' + JSON.stringify(G.land) + ' lastZ=' + G.lastZ + ' lastY=' + G.lastY);
  check('U mesh census is 23', G.meshCount === 23);
  check('U footprint fits inside the 3 m tile', G.footprint);
  check('U: reached the landing', G.mid.z > G.land.z - 0.2 && near(G.mid.y, G.land.top, 0.35) && G.mid.og);
  check('U: stepped into the return lane', G.lane.x > G.laneX - 0.1);
  check('U: climbed the return flight to seat + WALL_H', near(G.end.y, G.lastY, 0.35) && G.end.og && G.end.z < G.lastZ + 0.4);

  await page.evaluate(() => {
    const isl = window.__island;
    isl.build.exitBuild();
    isl.warp(0, -3.1);
    isl.setYaw(Math.PI);
    isl.setPitch(0.28);
  });
  await sleep(300);
  await page.screenshot({ path: 'dbg/shot_u.png' });
  await page.evaluate(() => window.__island.build.enterBuild());

  // ---- H. cascade removal --------------------------------------------------------
  const H = await page.evaluate(() => {
    const B = window.__island.build;
    const sup = B.pieces.find((p) => p.type === 'foundation_sq');
    const before = B.pieces.length;
    B.removePieceById(sup.id);
    return { before, after: B.pieces.length };
  });
  check('removing the support cascades the stairs away', H.after === 0);

  check('no page errors', errs.length === 0);
  if (errs.length) console.log(errs.slice(0, 10).join('\n'));

  await browser.close();
  console.log(failures === 0 ? 'TASK2 STAIRS TESTS PASS' : failures + ' CHECK(S) FAILED');
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });