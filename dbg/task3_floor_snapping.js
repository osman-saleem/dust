// Task 3 probe: floors snap to other floors at the same level and place flush
// against the slab underfoot in the direction the player is facing. No free
// mid-air floor is offered when there is no floor/foundation to snap to.
// Run: SHOT=1 node dbg/task3_floor_snapping.js   (expects http://localhost:8021 serving)
const path = require('path');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 60000 });
  await sleep(250);

  const r = await page.evaluate(async () => {
    const isl = window.__island, B = isl.build;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const r3 = (v) => +v.toFixed(3), r6 = (v) => +v.toFixed(6);
    const res = {};
    isl.inventory.setLocked(true);
    isl.setDayTime(0.30);
    const cv = (c) => {
      if (!c) return null;
      const d = c.d || {};
      return {
        ok: c.ok, reason: c.reason || '', type: c.slot.type,
        fid: c.slot.fid == null ? null : c.slot.fid,
        snapFloor: c.slot.snapFloor == null ? null : c.slot.snapFloor,
        cx: r3(d.cx), cz: r3(d.cz), top: r6(d.top), yaw: r6(d.yaw),
        tier: c._floorTier == null ? null : c._floorTier,
        align: c._floorAlign == null ? null : r3(c._floorAlign),
        lateral: c._floorLateral == null ? null : r3(c._floorLateral),
        along: c._floorAlong == null ? null : r3(c._floorAlong),
      };
    };
    const ghostInfo = () => {
      if (!B.ghost || !B.ghost.children.length) return null;
      const m = B.ghost.children[0];
      return { x: r3(m.position.x), y: r3(m.position.y), z: r3(m.position.z), color: B.candidates[0] && B.candidates[0].ok ? 'green' : 'red' };
    };
    const fresh = async () => {
      B.exitBuild(); B.clearAll(); isl.warp(20, 20); await sleep(70);
      B.enterBuild(); await sleep(40);
    };
    const layered = async () => {
      await fresh();
      const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
      const fl = B.placeAt('floor_sq', { type: 'floor_sq', fid: f.piece.id });
      isl.warp(0, 0); await sleep(180);
      return { f: f.piece, fl: fl.piece, setup: [f.ok, fl.ok] };
    };

    // ---- A. Standing on a floor, facing north: ghost fills north tile ------
    {
      const { f, fl, setup } = await layered();
      B.setPiece('floor_sq');
      isl.setYaw(0); isl.setPitch(-0.3); await sleep(320);
      const c0 = B.candidates[0];
      res.square = {
        setup, foundationTop: r6(f.maxY), standingTop: r6(fl.maxY), standingY: r6(isl.player.pos.y),
        pos: isl.player.pos.toArray().map(r3), candidateCount: B.candidates.length,
        first: cv(c0), ghost: ghostInfo(),
      };
      const before = B.pieces.length;
      B.placeFromAim(); await sleep(240);
      const added = B.pieces[B.pieces.length - 1];
      res.square.placed = {
        ok: B.pieces.length === before + 1, type: added.type, id: added.id,
        cx: r3(added.d.cx), cz: r3(added.d.cz), top: r6(added.maxY), yaw: r6(added.yaw),
        anchorId: fl.id, groundAtNew: r6(isl.groundAt(added.d.cx, added.d.cz)),
        poly: added.d.poly.map((q) => q.map(r3)),
      };
      // Keep the platform growing forward: next valid spot is the next tile in
      // line, now supplied by the newly laid neighbour rather than raw aim.
      await sleep(220);
      res.square.next = { first: cv(B.candidates[0]), count: B.candidates.length };
      B.placeFromAim(); await sleep(220);
      const third = B.pieces[B.pieces.length - 1];
      res.square.third = { type: third.type, cx: r3(third.d.cx), cz: r3(third.d.cz), top: r6(third.maxY) };
      // Turning around must present the opposite edge of the slab underfoot.
      const turns = {};
      for (const [name, yaw] of [['south', Math.PI], ['west', Math.PI / 2], ['east', -Math.PI / 2]]) {
        isl.setYaw(yaw); isl.setPitch(-0.3); await sleep(300);
        turns[name] = { first: cv(B.candidates[0]), count: B.candidates.length };
      }
      res.square.turns = turns;
    }

    // ---- B. Triangle floor snapping to the square floor underfoot ----------
    {
      const { fl, setup } = await layered();
      B.setPiece('floor_tri');
      isl.setYaw(-Math.PI / 2); // forward = +X
      isl.setPitch(-0.3); await sleep(320);
      const c0 = B.candidates[0];
      res.triangle = {
        setup, anchorId: fl.id, standingTop: r6(fl.maxY), first: cv(c0), ghost: ghostInfo(), candidateCount: B.candidates.length,
      };
      const before = B.pieces.length;
      B.placeFromAim(); await sleep(250);
      const added = B.pieces[B.pieces.length - 1];
      const edgeEnds = [[1.5, -1.5], [1.5, 1.5]];
      const shared = added.d.poly.filter((v) => edgeEnds.some((e) => Math.hypot(v[0] - e[0], v[1] - e[1]) < 1e-4)).length;
      res.triangle.placed = {
        ok: B.pieces.length === before + 1, type: added.type, id: added.id,
        cx: r3(added.d.cx), cz: r3(added.d.cz), top: r6(added.maxY), yaw: r6(added.yaw),
        sharedSquareEdgeVertices: shared, poly: added.d.poly.map((q) => q.map(r3)),
        groundAtNew: r6(isl.groundAt(added.d.cx, added.d.cz)),
      };
      // From the triangle the same rule offers a flush square on a forward
      // edge; both are valid, visible candidates around that anchor.
      isl.warp(added.d.cx, added.d.cz); await sleep(180);
      B.setPiece('floor_sq'); isl.setYaw(-Math.PI / 2); isl.setPitch(-0.3); await sleep(320);
      res.ontoTriangle = { standingY: r6(isl.player.pos.y), top: r6(added.maxY), cands: B.candidates.map(cv) };
    }

    // ---- C. Standing on a foundation: floor extends its walkable top ------
    {
      await fresh();
      const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
      isl.warp(0, 0); await sleep(180);
      B.setPiece('floor_sq'); isl.setYaw(0); isl.setPitch(-0.3); await sleep(320);
      const c0 = B.candidates[0];
      res.onFoundation = { setup: f.ok, top: r6(f.piece.maxY), standingY: r6(isl.player.pos.y), first: cv(c0), ghost: ghostInfo(), count: B.candidates.length };
      const before = B.pieces.length;
      B.placeFromAim(); await sleep(230);
      const added = B.pieces[B.pieces.length - 1];
      res.onFoundation.placed = { ok: B.pieces.length === before + 1, type: added.type, id: added.id, cx: r3(added.d.cx), cz: r3(added.d.cz), top: r6(added.maxY) };
    }

    // ---- D. Existing ceiling-on-foundation flow (with walls/window/door) ----
    {
      await fresh();
      const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
      const fid = f.piece.id;
      const walls = [
        B.placeAt('wall', { type: 'wall', fid, e: 0 }),
        B.placeAt('wall_window', { type: 'wall_window', fid, e: 1 }),
        B.placeAt('wall_doorway', { type: 'wall_doorway', fid, e: 3 }),
      ];
      B.setPiece('floor_sq'); isl.warp(0, 4); await sleep(180);
      const eye = isl.camera.position;
      const dx = 0 - eye.x, dy = f.piece.maxY - eye.y, dz = 0.3 - eye.z;
      isl.setYaw(Math.atan2(-dx, -dz));
      isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
      await sleep(340);
      const before = B.pieces.length;
      const first = cv(B.candidates[0]), count = B.candidates.length;
      B.placeFromAim(); await sleep(230);
      const added = B.pieces[B.pieces.length - 1];
      res.ceiling = {
        anchorFid: fid, foundationTop: r6(f.piece.maxY), wallsPlaced: walls.map((w) => w.ok), first, count,
        placed: B.pieces.length === before + 1, type: added.type, fid: added.fid,
        cx: r3(added.d.cx), cz: r3(added.d.cz), top: r6(added.maxY), expectedTop: r6(f.piece.maxY + 3),
      };
    }

    // ---- E. No anchor: absolutely no mid-air free floor ---------------------
    {
      await fresh();
      isl.warp(20, 20); await sleep(140);
      B.setPiece('floor_sq'); isl.setYaw(0); isl.setPitch(-0.25); await sleep(300);
      const freeSlot = { type: 'floor_sq', x: 4.25, z: -6.5, yaw: 0.4 };
      const api = B.placeAt('floor_sq', freeSlot);
      res.noAnchor = {
        pos: isl.player.pos.toArray().map(r3), squareCandidates: B.candidates.length, squareGhost: ghostInfo(),
        apiOk: api.ok, apiReason: api.reason || '', piecesAfterApi: B.pieces.length,
      };
      B.setPiece('floor_tri'); await sleep(280);
      res.noAnchor.triCandidates = B.candidates.length;
      res.noAnchor.triGhost = ghostInfo();
      const before = B.pieces.length;
      B.placeFromAim(); await sleep(160);
      res.noAnchor.piecesAfterAim = B.pieces.length;
      res.noAnchor.aimUnchangedCount = before;
    }
    return res;
  });

  if (process.env.SHOT) {
    await page.evaluate(async () => {
      const isl = window.__island, B = isl.build;
      const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
      B.exitBuild(); B.clearAll(); isl.warp(20, 20); await sleep(80);
      B.enterBuild(); await sleep(40);
      const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
      B.placeAt('floor_sq', { type: 'floor_sq', fid: f.piece.id });
      isl.setDayTime(0.30);
      isl.warp(0, 0); await sleep(200);
      B.setPiece('floor_sq'); isl.setYaw(0); isl.setPitch(-0.42); await sleep(360);
      await sleep(1400); // let the build-mode toast fade so it does not cover the preview
      isl.setYaw(0); isl.setPitch(-0.42); await sleep(80);
    });
    await page.screenshot({ path: path.join(__dirname, 'task3_floor_snap.png') });
  }

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  const sq = r.square, pl = sq && sq.placed, n = sq && sq.next && sq.next.first, sd = sq && sq.third;
  const tr = r.triangle, tp = tr && tr.placed, ot = r.ontoTriangle, of = r.onFoundation, ce = r.ceiling, na = r.noAnchor;
  const near = (a, b, tol = 1e-3) => a !== undefined && a !== null && Math.abs(a - b) <= tol;
  const checks = [
    ['layered setup places a foundation and an elevated square floor', sq && sq.setup && sq.setup.every(Boolean) && near(sq.standingY, sq.standingTop) && sq.standingTop > sq.foundationTop + 2.9],
    ['standing on the floor, the ghost snaps to its north edge instead of raw mid-air aim', sq && sq.candidateCount === 1 && sq.first && sq.first.ok && sq.first.type === 'floor_sq' && sq.first.snapFloor === pl.anchorId && near(sq.first.cx, 0) && near(sq.first.cz, -3) && near(sq.first.yaw, 0) && sq.first.tier === 1],
    ['the snapped ghost is at the same top elevation as the floor underfoot', sq && near(sq.first.top, sq.standingTop, 1e-5) && sq.ghost && near(sq.ghost.x, 0) && near(sq.ghost.z, -3) && near(sq.ghost.y, sq.standingTop - 0.1) && sq.ghost.color === 'green'],
    ['placing from aim really commits the flush north neighbour at the same top', pl && pl.ok && pl.type === 'floor_sq' && near(pl.cx, 0) && near(pl.cz, -3) && near(pl.top, sq.standingTop, 1e-5) && near(pl.yaw, 0) && near(pl.groundAtNew, sq.standingTop, 1e-5)],
    ['the placed slab is edge-flush with the anchor (square centres 3 m apart, yaw aligned)', pl && near(pl.yaw, 0) && pl.poly && pl.poly.length === 4],
    ['after placing, the next forward tile (z=-6) snaps to the new floor, not to mid-air aim', n && n.ok && near(n.cx, 0) && near(n.cz, -6) && near(n.top, sq.standingTop, 1e-5) && n.tier === 2 && n.snapFloor !== pl.anchorId],
    ['the platform keeps growing forward and the third floor lands at z=-6', sd && sd.type === 'floor_sq' && near(sd.cx, 0) && near(sd.cz, -6) && near(sd.top, sq.standingTop, 1e-5)],
    ['turning south presents the south edge tile (0,+3) from the slab underfoot', sq.turns && sq.turns.south.first && sq.turns.south.first.ok && near(sq.turns.south.first.cx, 0) && near(sq.turns.south.first.cz, 3) && sq.turns.south.first.tier === 1],
    ['turning west presents the west edge tile (-3,0) from the slab underfoot', sq.turns && sq.turns.west.first && sq.turns.west.first.ok && near(sq.turns.west.first.cx, -3) && near(sq.turns.west.first.cz, 0) && sq.turns.west.first.tier === 1],
    ['turning east presents the east edge tile (+3,0) from the slab underfoot', sq.turns && sq.turns.east.first && sq.turns.east.first.ok && near(sq.turns.east.first.cx, 3) && near(sq.turns.east.first.cz, 0) && sq.turns.east.first.tier === 1],
    ['triangle floor aimed east snaps to the square floor underfoot, same top, yaw π/6', tr && tr.candidateCount === 1 && tr.first && tr.first.ok && tr.first.type === 'floor_tri' && tr.first.snapFloor === tr.anchorId && near(tr.first.cx, 2.366, 2e-3) && near(tr.first.cz, 0) && near(tr.first.top, tr.standingTop, 1e-5) && near(tr.first.yaw, Math.PI / 6, 2e-3)],
    ['triangle ghost preview sits on the same level and at the snapped centroid', tr && tr.ghost && near(tr.ghost.x, 2.366, 2e-3) && near(tr.ghost.z, 0, 2e-3) && near(tr.ghost.y, tr.standingTop - 0.2, 2e-3) && tr.ghost.color === 'green'],
    ['placing the triangle commits at the snapped centroid, same top, flush with the whole square edge', tp && tp.ok && tp.type === 'floor_tri' && near(tp.cx, 2.366, 2e-3) && near(tp.cz, 0) && near(tp.top, tr.standingTop, 1e-5) && near(tp.yaw, Math.PI / 6, 2e-3) && tp.sharedSquareEdgeVertices === 2 && near(tp.groundAtNew, tr.standingTop, 1e-5)],
    ['standing on the triangle, a square floor snaps flush to a forward triangle edge at the same top', ot && near(ot.standingY, ot.top, 1e-4) && ot.cands.length >= 1 && ot.cands.every((c) => c.ok && c.type === 'floor_sq' && near(c.top, ot.top, 1e-5) && c.tier === 1 && c.align > 0.4 && c.snapFloor === tp.id) && ot.cands.some((c) => near(c.yaw, Math.PI / 3, 2e-3)) && ot.cands.some((c) => near(c.yaw, Math.PI / 6, 2e-3))],
    ['standing on a foundation, a new square floor snaps to its front edge at the foundation walking top', of && of.setup && near(of.standingY, of.top) && of.count === 1 && of.first && of.first.ok && of.first.type === 'floor_sq' && of.first.snapFloor !== null && of.first.tier === 1 && near(of.first.cx, 0) && near(of.first.cz, -3) && near(of.first.top, of.top, 1e-5) && of.ghost && near(of.ghost.z, -3)],
    ['placing it adds a walkable same-level neighbour floor beside the foundation', of && of.placed && of.placed.ok && of.placed.type === 'floor_sq' && near(of.placed.cx, 0) && near(of.placed.cz, -3) && near(of.placed.top, of.top, 1e-5)],
    ['existing floor-on-foundation snap still places the ceiling over walls/window/door', ce && ce.wallsPlaced.every(Boolean) && ce.first && ce.first.ok && ce.first.type === 'floor_sq' && ce.first.fid === ce.anchorFid && ce.first.tier === 0 && ce.placed && ce.type === 'floor_sq' && ce.fid === ce.anchorFid && near(ce.cx, 0) && near(ce.cz, 0) && near(ce.top, ce.expectedTop, 1e-4)],
    ['with no floor or foundation underfoot, no free mid-air floor candidate or ghost is offered', na && na.squareCandidates === 0 && na.squareGhost === null && na.triCandidates === 0 && na.triGhost === null],
    ['free-floating floors cannot be placed or committed from aim', na && na.apiOk === false && na.piecesAfterApi === 0 && na.piecesAfterAim === 0],
    ['no page errors', errs.length === 0],
  ];
  let failures = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failures++; }
  console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + ' (' + (checks.length - failures) + '/' + checks.length + ')');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
