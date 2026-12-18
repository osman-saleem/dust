// Task 29 regression probe: floor snapping must prefer the valid edge tile the
// reticle actually aims at, not a different snapped side chosen only from the
// horizontal heading dot product / "underfoot first" tier. Reproduces both
// off-centre diagonal aiming and aiming at a forward tile belonging to another
// floor slab of the same platform.
// Run: node dbg/task29_floor_snap_aim.js  (expects http://localhost:8021)
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(`${BASE}/index.html?room=floorsnapaim_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build && window.__island.build.setPiece', { timeout: 60000 });
  await sleep(500);
  await page.mouse.click(640, 360); // dismiss the start title for a clean live HUD/screenshot
  await sleep(500);
  const ev = (fn, ...args) => page.evaluate(fn, ...args);
  const checks = [];
  const check = (name, ok, detail) => { checks.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1950) : '')); };
  const near = (a, b, tol = 1e-4) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;

  const cv = (c) => {
    const d = c.d || {};
    return { ok: c.ok, reason: c.reason || null, type: c.slot.type, snapFloor: c.slot.snapFloor == null ? null : c.slot.snapFloor,
      cx: d.cx, cz: d.cz, top: d.top, yaw: d.yaw, poly: d.poly,
      tier: c._floorTier, align: c._floorAlign, aimDist: c._floorAimDist, aimX: c._floorAimX, aimZ: c._floorAimZ };
  };

  // ---------- Scenario 1: off-centre on one floor, looking diagonally with a
  // heading dot product that favours north, but the centre ray hits the floor-
  // top plane inside the WEST candidate tile. ----------
  const one = await ev(async () => {
    const isl = window.__island, B = isl.build, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    B.exitBuild(); B.clearAll(); isl.warp(20, 20); await sleep(100);
    const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const fl = B.placeAt('floor_sq', { type: 'floor_sq', fid: f.piece.id });
    B.enterBuild(); B.setPiece('floor_sq'); isl.setDayTime(0.30);
    isl.warp(-1.2, 1.2); await sleep(220);
    isl.setYaw(0.70); isl.setPitch(-0.60); await sleep(430);
    const cands = B.candidates.map((c) => {
      const d = c.d || {};
      return { ok: c.ok, reason: c.reason || null, type: c.slot.type, snapFloor: c.slot.snapFloor == null ? null : c.slot.snapFloor, cx: d.cx, cz: d.cz, top: d.top, yaw: d.yaw,
        poly: d.poly, tier: c._floorTier, align: c._floorAlign, aimDist: c._floorAimDist, aimX: c._floorAimX, aimZ: c._floorAimZ };
    });
    const ghost = B.ghost && B.ghost.children[0] ? { x: B.ghost.children[0].position.x, z: B.ghost.children[0].position.z, color: c0Color(B.candidates[0].ok) } : null;
    function c0Color(ok) { return ok ? 'green' : 'red'; }
    const before = B.pieces.length;
    return { setup: [f.ok, fl.ok], floorId: fl.piece && fl.piece.id, pos: isl.player.pos.toArray(), yaw: isl.yaw, pitch: isl.pitch, cam: isl.camera.position.toArray(), cands, ghost, before };
  });
  const c1 = one.cands || [], west = c1.find((c) => c.cx === -3 && c.cz === 0), north = c1.find((c) => c.cx === 0 && c.cz === -3);
  check('off-centre diagonal setup offers BOTH valid snapped floor tiles: west (where the reticle lands) and north (larger heading dot product)',
    one.setup.every(Boolean) && near(one.pos[0], -1.2, 0.05) && near(one.pos[2], 1.2, 0.05) && west && north && west.ok && north.ok && west.tier === 1 && north.tier === 1 && north.align > west.align,
    { pos: one.pos, yaw: one.yaw, pitch: one.pitch, candidates: c1.map((c) => ({ ok: c.ok, snapFloor: c.snapFloor, cx: +c.cx.toFixed(3), cz: +c.cz.toFixed(3), tier: c.tier, align: +c.align.toFixed(3), aimDist: c.aimDist == null ? null : +c.aimDist.toFixed(4), aim: [c.aimX == null ? null : +c.aimX.toFixed(3), c.aimZ == null ? null : +c.aimZ.toFixed(3)] })) });
  check('the actual centre-ray target on the floor plane is INSIDE the west tile but not the north tile; aim-distance ranks west clearly closer',
    west && north && west.aimDist === 0 && north.aimDist > 1 && west.aimX > west.poly[0][0] && west.aimX < west.poly[1][0] && west.aimZ > west.poly[0][1] && west.aimZ < west.poly[2][1],
    { target: [west.aimX, west.aimZ], westPoly: west.poly, northPoly: north.poly, westAimDist: west.aimDist, northAimDist: north.aimDist });
  check('the selected ghost is the aimed WEST tile (-3,0), not the merely heading-preferred NORTH tile (0,-3)',
    one.ghost && near(one.ghost.x, -3, 1e-6) && near(one.ghost.z, 0, 1e-6) && one.ghost.color === 'green' && near(c1[0].cx, -3, 1e-6) && near(c1[0].cz, 0, 1e-6) && near(c1[0].top, west.top, 1e-6),
    { ghost: one.ghost, first: { cx: c1[0].cx, cz: c1[0].cz, top: c1[0].top, tier: c1[0].tier, aimDist: c1[0].aimDist, align: c1[0].align } });
  if (process.env.SHOT) await page.screenshot({ path: __dirname + '/task29_floor_snap_aim.png' });
  const placed1 = await ev(async () => {
    const isl = window.__island, B = isl.build, before = B.pieces.length;
    B.placeFromAim(); await new Promise((r) => setTimeout(r, 220));
    const p = B.pieces[B.pieces.length - 1];
    return { count: B.pieces.length, before, type: p && p.type, cx: p && p.d.cx, cz: p && p.d.cz, top: p && p.maxY };
  });
  check('placing from the live aim commits that aimed west slab flush to the floor, not the wrong side',
    placed1.count === placed1.before + 1 && placed1.type === 'floor_sq' && near(placed1.cx, -3, 1e-4) && near(placed1.cz, 0, 1e-4) && near(placed1.top, west.top, 1e-5),
    { placed1 });

  // ---------- Scenario 2: 2-tile platform. Standing on the original slab,
  // heading northeast makes its east tile a valid closer-heading candidate,
  // but the reticle plane target is beside the tile attached to the OTHER
  // (north) floor, so aim-distance must let that valid tile win. ----------
  const two = await ev(async () => {
    const isl = window.__island, B = isl.build, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    B.exitBuild(); B.clearAll(); isl.warp(20, 20); await sleep(100);
    const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const orig = B.placeAt('floor_sq', { type: 'floor_sq', fid: f.piece.id });
    const north = B.placeAt('floor_sq', { type: 'floor_sq', x: 0, z: -3, yaw: 0, snapFloor: orig.piece.id });
    if (!f.ok || !orig.ok || !north.ok) return { setup: [f.ok, orig.ok, north.ok], north: north.reason };
    B.enterBuild(); B.setPiece('floor_sq'); isl.setDayTime(0.30);
    isl.warp(0, 0); await sleep(220);
    isl.setYaw(-0.5); isl.setPitch(-0.3); await sleep(450);
    const cands = B.candidates.map((c) => {
      const d = c.d || {};
      return { ok: c.ok, reason: c.reason || null, type: c.slot.type, snapFloor: c.slot.snapFloor == null ? null : c.slot.snapFloor, cx: d.cx, cz: d.cz, top: d.top, yaw: d.yaw,
        tier: c._floorTier, align: c._floorAlign, aimDist: c._floorAimDist, aimX: c._floorAimX, aimZ: c._floorAimZ };
    });
    const first = B.candidates[0];
    const ghost = B.ghost && B.ghost.children[0] ? { x: B.ghost.children[0].position.x, z: B.ghost.children[0].position.z, color: first.ok ? 'green' : 'red' } : null;
    const before = B.pieces.length;
    B.placeFromAim(); await sleep(220);
    const p = B.pieces[B.pieces.length - 1];
    return { setup: [f.ok, orig.ok, north.ok], orig: orig.piece && orig.piece.id, north: north.piece && north.piece.id, pos: isl.player.pos.toArray(), yaw: isl.yaw, pitch: isl.pitch, cands, ghost,
      placed: { count: B.pieces.length, before, cx: p && p.d.cx, cz: p && p.d.cz, top: p && p.maxY, type: p && p.type } };
  });
  const c2 = two.cands || [];
  const eastUnderfoot = c2.find((c) => near(c.cx, 3, 1e-6) && near(c.cz, 0, 1e-6));
  const aimed = c2.find((c) => near(c.cx, 3, 1e-6) && near(c.cz, -3, 1e-6));
  const northNext = c2.find((c) => near(c.cx, 0, 1e-6) && near(c.cz, -6, 1e-6));
  check('two-tile platform offers valid floor candidates around BOTH the underfoot original and the other north slab; the reticle target is closest to the valid tile at (3,-3)',
    two.setup && two.setup.every(Boolean) && eastUnderfoot && aimed && northNext && eastUnderfoot.ok && aimed.ok && northNext.ok && eastUnderfoot.tier === 1 && aimed.tier === 2 && northNext.tier === 2 && aimed.aimDist < eastUnderfoot.aimDist && aimed.aimDist < northNext.aimDist && aimed.aimDist < 0.5,
    { pos: two.pos, yaw: two.yaw, candidates: c2.map((c) => ({ ok: c.ok, cx: c.cx, cz: c.cz, tier: c.tier, align: +c.align.toFixed(3), aimDist: c.aimDist == null ? null : +c.aimDist.toFixed(4) })) });
  check('the selected green ghost follows the aimed valid tile attached to the other slab (3,-3), not the underfoot-first heading choice east (3,0)',
    two.ghost && near(two.ghost.x, 3, 1e-6) && near(two.ghost.z, -3, 1e-6) && two.ghost.color === 'green' && near(c2[0].cx, 3, 1e-6) && near(c2[0].cz, -3, 1e-6),
    { ghost: two.ghost, first: c2[0] && { ok: c2[0].ok, cx: c2[0].cx, cz: c2[0].cz, tier: c2[0].tier, snapFloor: c2[0].snapFloor, aimDist: c2[0].aimDist, align: c2[0].align } });
  check('placing from aim commits the aimed tile (3,-3), edge-flush at the same elevated top',
    two.placed && two.placed.count === two.placed.before + 1 && two.placed.type === 'floor_sq' && near(two.placed.cx, 3, 1e-4) && near(two.placed.cz, -3, 1e-4) && near(two.placed.top, aimed.top, 1e-5),
    { placed: two.placed, aimed: aimed && { cx: aimed.cx, cz: aimed.cz, top: aimed.top } });

  check('no page errors occurred', errs.length === 0, errs.slice(0, 4));
  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
