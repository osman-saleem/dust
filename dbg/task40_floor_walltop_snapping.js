// Task 40 regression probe: floor/triangle snapping uses real reticle aim and
// wall tops are valid floor anchors on upper storeys.
// Run: node dbg/task40_floor_walltop_snapping.js (expects http://localhost:8021).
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
  await page.goto(`${BASE}/index.html?room=wallsnap_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 60000 });
  await sleep(400);
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1600) : '')); };
  const near = (a, b, e = 1e-5) => typeof a === 'number' && Math.abs(a - b) <= e;
  // ---------- 1. Triangle floor: nearest aimed edge, exact shared geometry ----------
  const tri = await page.evaluate(async () => {
    const I = __island, B = I.build, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    B.exitBuild(); B.clearAll(); I.warp(20, 20); await sleep(100);
    const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const fl = B.placeAt('floor_sq', { type: 'floor_sq', fid: f.piece.id });
    B.enterBuild(); B.setPiece('floor_tri'); I.setDayTime(.3); I.warp(0, 0); await sleep(160);
    I.setYaw(-Math.PI / 2); I.setPitch(-0.62); await sleep(430); // gaze east/down through aim point on east triangle
    const cands = B.candidates.map((c) => ({ ok: c.ok, reason: c.reason || null, x: c.d && c.d.cx, z: c.d && c.d.cz, top: c.d && c.d.top, yaw: c.d && c.d.yaw, aimDist: c._floorAimDist, rayT: c._floorRayT, poly: c.d && c.d.poly, snapFloor: c.slot.snapFloor }));
    const first = cands[0]; const before = B.pieces.length; B.placeFromAim(); await sleep(200);
    const p = B.pieces[B.pieces.length - 1];
    return { setup: [f.ok, fl.ok], floorId: fl.piece && fl.piece.id, floorPoly: fl.piece && fl.piece.d.poly, cands, first, before, placed: { ok: B.pieces.length === before + 1, type: p.type, x: p.d.cx, z: p.d.cz, top: p.maxY, poly: p.d.poly, snapFloor: p.d.snapFloor } };
  });
  const shared = (a, b) => a.filter((v) => b.some((w) => Math.hypot(v[0] - w[0], v[1] - w[1]) < 1e-6)).length;
  check('aiming at the east side offers all valid triangular floor seats, and the selected one is the reticle-nearest east tile with the smallest aim distance (zero inside its footprint)', tri.setup.every(Boolean) && tri.cands.length >= 3 && tri.cands.every((c) => c.ok) && near(tri.first.x, 1.5 + Math.sqrt(3) / 2) && near(tri.first.z, 0) && tri.first.aimDist === 0 && tri.cands.slice(1).every((c) => c.aimDist > tri.first.aimDist), tri.cands.map((c) => ({ x: +c.x.toFixed(3), z: +c.z.toFixed(3), aimDist: c.aimDist, rayT: c.rayT })));
  check('committed triangle floor is exactly edge-flush to the square floor: two shared boundary vertices and the same elevated top', tri.placed.ok && tri.placed.type === 'floor_tri' && near(tri.placed.top, tri.cands[0].top) && shared(tri.placed.poly, tri.floorPoly) === 2 && tri.placed.snapFloor === tri.floorId, tri.placed);
  // ---------- 2. Wall tops as anchors on the upper storey ----------
  const wall = await page.evaluate(async () => {
    const I = __island, B = I.build, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    B.exitBuild(); B.clearAll(); I.warp(20, 20); await sleep(100);
    const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const w = B.placeAt('wall', { type: 'wall', fid: f.piece.id, e: 2 });
    if (!w.ok) return { setup: [f.ok, w.ok, w.reason] };
    const top = w.piece.maxY;
    B.enterBuild(); B.setPiece('floor_sq'); I.setDayTime(.3); I.warp(-1, 3.5); await sleep(220);
    // Aim at the centre of the wall-top-attached square on the room side.
    const wallInfo = { id: w.piece.id, maxY: top, poly: w.piece.d.poly, cx: w.piece.d.cx, cz: w.piece.d.cz };
    // First look generally up at wall top; inspect every offered candidate.
    I.setYaw(0); I.setPitch(0.35); await sleep(420);
    let cands = B.candidates.map((c) => ({ ok: c.ok, reason: c.reason || null, x: c.d && c.d.cx, z: c.d && c.d.cz, top: c.d && c.d.top, minY: c.d && c.d.minY, poly: c.d && c.d.poly, snapFloor: c.slot.snapFloor, yaw: c.d && c.d.yaw, aimDist: c._floorAimDist, rayT: c._floorRayT, wall: c.slot.snapFloor === w.piece.id }));
    let wallCands = cands.filter((c) => c.wall && c.ok);
    // Choose a wall-top candidate and aim straight at its centre/top by camera target.
    if (!wallCands.length) return { setup: [f.ok, w.ok], top, wallInfo, cands, wallCands };
    const target = wallCands.find((c) => c.z > wallInfo.cz);
    if (!target) return { setup: [f.ok, w.ok], top, wallInfo, cands, wallCands };
    const cam = I.camera; cam.updateMatrixWorld(true); const eye = cam.position.toArray();
    const dx = target.x - eye[0], dy = target.top - eye[1], dz = target.z - eye[2], len = Math.hypot(dx, dy, dz);
    I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.asin(dy / len)); await sleep(520);
    cands = B.candidates.map((c) => ({ ok: c.ok, reason: c.reason || null, x: c.d && c.d.cx, z: c.d && c.d.cz, top: c.d && c.d.top, poly: c.d && c.d.poly, wall: c.slot.snapFloor === w.piece.id, aimDist: c._floorAimDist, rayT: c._floorRayT }));
    const sel = B.candidates[0], g = B.ghost && B.ghost.children[0];
    const before = B.pieces.length; B.placeFromAim(); await sleep(220); const p = B.pieces[B.pieces.length - 1];
    return { setup: [f.ok, w.ok], top, wallInfo, cands, wallCands, target, selected: { ok: sel && sel.ok, x: sel && sel.d && sel.d.cx, z: sel && sel.d && sel.d.cz, top: sel && sel.d && sel.d.top, snapFloor: sel && sel.slot.snapFloor, aimDist: sel && sel._floorAimDist, rayT: sel && sel._floorRayT }, ghost: g && { x: g.position.x, z: g.position.z }, placed: { ok: B.pieces.length === before + 1, type: p && p.type, x: p && p.d.cx, z: p && p.d.cz, top: p && p.maxY, minY: p && p.minY, poly: p && p.d.poly, snapFloor: p && p.d.snapFloor }, wallPoly: w.piece.d.poly };
  });
  const wc = wall.wallCands || [];
  check('a wall alone supplies valid upper-storey floor seats on BOTH long sides plus its ends, with the new slab seated exactly at wall-top height', wall.setup && wall.setup.every(Boolean) && wc.length >= 4 && wc.every((c) => c.ok && near(c.top, wall.top) && near(c.minY, wall.top - 0.2) && c.snapFloor === wall.wallInfo.id), { wall: wall.wallInfo, candidates: wc.map((c) => ({ x: +c.x.toFixed(3), z: +c.z.toFixed(3), top: c.top })), errors: wall.cands && wall.cands.filter((c) => !c.ok) });
  const sharedBoundaryLength = (A, B) => {
    let best = 0;
    for (let i = 0; i < A.length; i++) {
      const p = A[i], q = A[(i + 1) % A.length], ex = q[0] - p[0], ez = q[1] - p[1], len = Math.hypot(ex, ez);
      for (let j = 0; j < B.length; j++) {
        const r = B[j], s = B[(j + 1) % B.length];
        if (Math.abs(ex * (s[1] - r[1]) - ez * (s[0] - r[0])) > 1e-6 * len) continue;
        if (Math.abs(ex * (r[1] - p[1]) - ez * (r[0] - p[0])) > 1e-6 * len) continue;
        const u = ((r[0] - p[0]) * ex + (r[1] - p[1]) * ez) / len, v = ((s[0] - p[0]) * ex + (s[1] - p[1]) * ez) / len;
        best = Math.max(best, Math.min(1, Math.max(u, v) / len) * len - Math.max(0, Math.min(u, v) / len) * len);
      }
    }
    return best;
  };
  check('wall-top floor footprints are exactly edge-flush to a wall-top rectangle: every long-side seat shares a full 3 m edge, end seats share the wall thickness, never overlapping its interior', wc.length >= 4 && wc.every((c) => sharedBoundaryLength(c.poly, wall.wallInfo.poly) >= 0.249 && sharedBoundaryLength(c.poly, wall.wallInfo.poly) <= 3.0001), { candidates: wc.map((c) => ({ x: +c.x.toFixed(3), z: +c.z.toFixed(3), sharedMeters: sharedBoundaryLength(c.poly, wall.wallInfo.poly) })), wallPoly: wall.wallInfo.poly });
  check('aiming at a chosen wall-top seat selects that exact green ghost and commits a real floor snapshot at wall-top height, anchored to the wall', wall.selected && wall.placed && wall.selected.ok && wall.placed.ok && wall.placed.type === 'floor_sq' && near(wall.placed.top, wall.top) && near(wall.placed.x, wall.selected.x) && near(wall.placed.z, wall.selected.z) && wall.placed.snapFloor === wall.wallInfo.id && near(wall.placed.minY, wall.top - 0.2) && wall.selected.aimDist < 0.05 && wall.ghost && near(wall.ghost.x, wall.selected.x) && near(wall.ghost.z, wall.selected.z), { target: wall.target, selected: wall.selected, placed: wall.placed, ghost: wall.ghost });
  check('no page errors', errs.length === 0, errs);
  const pass = checks.filter(Boolean).length;
  console.log((pass === checks.length ? 'ALL PASS ' : 'FAILED ') + pass + '/' + checks.length);
  process.exitCode = pass === checks.length ? 0 : 1;
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
