// Task 32 regression probe: when the player looks up at a floor on an elevated
// storey, the reticle's real 3D ray must choose the slab it actually crosses.
// Previously the upward ray missed the ground/top-plane fallback, so an
// unrelated lower-scoring tile was chosen by ground projection/tier preference.
// Run: node dbg/task32_floor_snap_elevated.js  (expects http://localhost:8021)
// SHOT=1 writes dbg/task32_floor_snap_elevated.png.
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
  await page.goto(`${BASE}/index.html?room=floorsnapelevated_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build && window.__island.build.setPiece', { timeout: 60000 });
  await sleep(500);
  await page.mouse.click(640, 360); // dismiss the start title, as a real player
  await sleep(500);

  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1950) : ''));
  };
  const near = (a, b, tol = 1e-4) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;
  const ev = (fn, ...args) => page.evaluate(fn, ...args);

  // A two-tile floor at wall-top height (floor over foundation, plus a north
  // neighbour). From the ground southwest of it, aim at the far north-west
  // candidate (-3,-3) on top of the north slab. The nearer-west candidate
  // (-3,0) is also valid and has the smaller legacy ground-projected aim
  // distance, which is what the pre-fix code selected.
  const view = await ev(async () => {
    const isl = window.__island, B = isl.build, wait = (ms) => new Promise((r) => setTimeout(r, ms));
    B.exitBuild(); B.clearAll(); isl.warp(20, 20); await wait(120);
    const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const orig = B.placeAt('floor_sq', { type: 'floor_sq', fid: f.piece.id });
    const north = B.placeAt('floor_sq', { type: 'floor_sq', x: 0, z: -3, yaw: 0, snapFloor: orig.piece.id });
    B.enterBuild(); B.setPiece('floor_sq'); isl.setDayTime(0.30);
    isl.warp(-1, 4); await wait(260);
    const cam = isl.camera;
    cam.updateMatrixWorld(true);
    const eye = cam.position.toArray();
    const top = orig.piece.maxY;
    const target = [-3, top, -3];
    const dx = target[0] - eye[0], dy = target[1] - eye[1], dz = target[2] - eye[2];
    const len = Math.hypot(dx, dy, dz);
    const yaw = Math.atan2(-dx, -dz), pitch = Math.asin(dy / len);
    isl.setYaw(yaw); isl.setPitch(pitch); await wait(600);
    const dir = cam.getWorldDirection(cam.position.clone()).toArray();
    const cands = B.candidates.map((c) => {
      const d = c.d || {};
      return { ok: c.ok, reason: c.reason || null, snapFloor: c.slot.snapFloor == null ? null : c.slot.snapFloor,
        cx: d.cx, cz: d.cz, top: d.top, minY: d.minY, yaw: d.yaw,
        aimDist: c._floorAimDist == null ? null : +c._floorAimDist.toFixed(3),
        align: c._floorAlign == null ? null : +c._floorAlign.toFixed(3), tier: c._floorTier };
    });
    const g = B.ghost && B.ghost.children[0];
    return { setup: [f.ok, orig.ok, north.ok], eye, top, target, yaw, pitch, dir, len,
      pos: isl.player.pos.toArray(), cands, before: B.pieces.length,
      selected: g ? [g.position.x, g.position.z] : null, selectedOk: g ? B.candidates[0].ok : false,
      ghostVisible: !!(B.ghost && B.ghost.visible) };
  });
  const aimed = (view.cands || []).find((c) => near(c.cx, -3) && near(c.cz, -3));
  const closerGround = (view.cands || []).find((c) => near(c.cx, -3) && near(c.cz, 0));
  check('elevated two-tile platform and upward gaze are set up below the floor',
    view.setup.every(Boolean) && near(view.eye[1], view.pos[1] + 1.7, 1e-3) && view.eye[1] < view.top - 2 &&
      view.pitch > 0.25 && view.dir[1] > 0.25 && aimed && closerGround,
    { setup: view.setup, eye: view.eye, top: view.top, pitch: view.pitch, dir: view.dir });
  check('centre ray passes through the aimed north-west tile (-3,-3) on the elevated plane',
    aimed && near(view.eye[0] + view.dir[0] * view.len, -3, 1e-3) &&
      near(view.eye[1] + view.dir[1] * view.len, view.top, 1e-3) &&
      near(view.eye[2] + view.dir[2] * view.len, -3, 1e-3),
    { target: view.target, rayAtTarget: [view.eye[0] + view.dir[0] * view.len, view.eye[1] + view.dir[1] * view.len, view.eye[2] + view.dir[2] * view.len] });
  check('both edge-flush candidates are valid; projecting the real reticle onto each elevated top plane now favours the actually aimed tile (-3,-3) instead of the old ground-favoured (-3,0)',
    aimed && closerGround && aimed.ok && closerGround.ok && aimed.top === view.top && closerGround.top === view.top &&
      aimed.aimDist < closerGround.aimDist - 1,
    { aimed: { ok: aimed && aimed.ok, aimDist: aimed && aimed.aimDist, align: aimed && aimed.align, top: aimed && aimed.top },
      wrong: { ok: closerGround && closerGround.ok, aimDist: closerGround && closerGround.aimDist, align: closerGround && closerGround.align, top: closerGround && closerGround.top } });
  check('selected green ghost is the looked-at elevated tile (-3,-3), not the ground-favoured (-3,0)',
    view.ghostVisible && view.selectedOk && near(view.cands[0].cx, -3) && near(view.cands[0].cz, -3) &&
      view.selected && near(view.selected[0], -3, 1e-5) && near(view.selected[1], -3, 1e-5),
    { selected: view.selected, first: view.cands[0] && { cx: view.cands[0].cx, cz: view.cands[0].cz, aimDist: view.cands[0].aimDist } });
  if (process.env.SHOT) await page.screenshot({ path: __dirname + '/task32_floor_snap_elevated.png' });

  const placed = await ev(async () => {
    const isl = window.__island, B = isl.build;
    B.placeFromAim(); await new Promise((r) => setTimeout(r, 240));
    const p = B.pieces[B.pieces.length - 1];
    return { count: B.pieces.length, type: p && p.type, cx: p && p.d.cx, cz: p && p.d.cz, top: p && p.maxY,
      snapFloor: p && p.snapFloor };
  });
  check('placing from that live aim commits the elevated north-west slab flush at the shared top',
    placed.count === view.before + 1 && placed.type === 'floor_sq' && near(placed.cx, -3) && near(placed.cz, -3) && near(placed.top, aimed.top, 1e-5),
    placed);
  check('no page errors occurred', errs.length === 0, errs.slice(0, 4));
  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
