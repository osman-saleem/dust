// Task 7 probe: L/U stairs are horizontally mirrored, can be placed against a
// wall/window/doorway on the entrance edge, and can be walked right off
// without a rail hitbox blocking the fall. Both mirrored models remain fully
// climbable to wall-top height.
// Run: SHOT=1 node dbg/task7_stair_mirror.js   (expects http://localhost:8021 serving)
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
    const round = (v, d = 4) => +v.toFixed(d);
    const res = {};
    isl.inventory.setLocked(true);
    isl.setDayTime(0.30);
    const clear = async (px = 20, pz = 20) => {
      for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'Space']) isl.keys[k] = false;
      B.clearAll(); B.enterBuild(); isl.warp(px, pz); await sleep(80);
    };
    const summarize = (piece, base) => {
      const d = piece.d;
      return {
        id: piece.id, type: piece.type, base: round(base - base), x: round(d.x), z: round(d.z), yaw: round(d.yaw),
        treadCount: d.treads.length,
        treads: d.treads.map((t) => ({ x: round(t.x), z: round(t.z), yaw: round(t.yaw), top: round(t.top - base) })),
        land: { x: round(d.land.x), z: round(d.land.z), yaw: round(d.land.yaw), top: round(d.land.top - base), hx: d.land.hx, hz: d.land.hz },
        flights: d.flights.map((f) => ({ x: round(f.x), z: round(f.z), yaw: round(f.yaw), len: round(f.len), y0: round(f.y0 - base), y1: round(f.y1 - base) })),
        meshCount: piece.group.children.filter((m) => m.isMesh).length,
        colliderTypes: piece.colliders.reduce((a, c) => { a[c.t] = (a[c.t] || 0) + 1; return a; }, {}),
        railVisuals: piece.group.children.filter((m) => m.isMesh && m.scale.x < 0.2 && m.scale.y > 0.1 && m.scale.y < 0.2 && m.scale.z > 0.5).length,
        polys: d.polys.map((poly) => poly.map(([x, z]) => [round(x), round(z)])),
      };
    };

    // ---- A. Mirrored model geometry at support yaw 0 -----------------------
    res.mirror = {};
    for (const type of ['l_stairs', 'u_stairs']) {
      await clear();
      const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
      const base = f.piece.maxY;
      isl.warp(20, 20); await sleep(30);
      const pr = B.placeAt(type, { type, sup: f.piece.id, yaw: 0 });
      res.mirror[type] = { ok: pr.ok, reason: pr.reason || '', model: pr.ok ? summarize(pr.piece, base) : null };
    }
    // The mirror is local to an arbitrary support yaw, not a world-X flip.
    {
      await clear();
      const yawS = Math.PI / 2;
      const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: yawS });
      const base = f.piece.maxY;
      isl.warp(20, 20); await sleep(30);
      const pr = B.placeAt('u_stairs', { type: 'u_stairs', sup: f.piece.id, yaw: yawS });
      const d = pr.piece && pr.piece.d;
      const local = (x, z) => {
        const dx = x - d.x, dz = z - d.z, cs = Math.cos(d.yaw), sn = Math.sin(d.yaw);
        return [round(dx * cs - dz * sn), round(dx * sn + dz * cs)];
      };
      res.mirror.rotatedU = pr.ok ? {
        dYaw: round(d.yaw), A0: local(d.treads[0].x, d.treads[0].z), A8: local(d.treads[8].x, d.treads[8].z),
        B9: local(d.treads[9].x, d.treads[9].z), B17: local(d.treads[17].x, d.treads[17].z), land: local(d.land.x, d.land.z),
        base: round(base),
      } : { error: pr.reason };
    }

    // ---- B. Wall/window/doorway on the entrance edge is not a conflict -----
    res.walls = { forward: [], reverse: [] };
    const entranceEdge = (rot) => ((4 - rot) % 4); // yaw0 edge0 south; 90deg edge3 west; 180 edge2 north; 270 edge1 east
    const r6 = (v) => +v.toFixed(6);
    for (const type of ['l_stairs', 'u_stairs']) {
      for (const wallType of ['wall', 'wall_window', 'wall_doorway']) {
        for (let rot = 0; rot < 4; rot++) {
          const e = entranceEdge(rot);
          // Wall first, then stair through the real gaze candidate path.
          await clear();
          const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
          const w = B.placeAt(wallType, { type: wallType, fid: f.piece.id, e });
          B.setPiece(type); B.stairRot = rot;
          const socks = B.socketsAt(0, 0);
          const c = socks.find((q) => q.slot.sup === f.piece.id);
          const placed = c ? B.placeAt(c.slot.type, c.slot) : { ok: false, reason: 'no socket' };
          res.walls.forward.push({
            type, wallType, rot, e, wallOk: w.ok, socketOk: !!(c && c.ok), socketYaw: c ? r6(c.slot.yaw) : null,
            placeOk: placed.ok, reason: placed.reason || '', count: B.count(), pieceTypes: B.pieces.map((p) => p.type),
            wallId: w.piece && w.piece.id, stairSup: placed.piece && placed.piece.d.sup, wallStill: !!(w.piece && B.pieces.includes(w.piece)),
          });
          // Stair first, then placing the wall against it must also work.
          await clear();
          const f2 = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
          const s = B.placeAt(type, { type, sup: f2.piece.id, yaw: rot * Math.PI / 2 });
          const w2 = B.placeAt(wallType, { type: wallType, fid: f2.piece.id, e });
          res.walls.reverse.push({ type, wallType, rot, e, stairOk: s.ok, wallOk: w2.ok, reason: w2.reason || '', count: B.count(), types: B.pieces.map((p) => p.type) });
        }
      }
    }
    B.stairRot = 0;

    // ---- C. Walking right off both stair models (no rail hitboxes) ---------
    res.walkOff = {};
    const walkOff = async (piece, tidx, key, ms = 560) => {
      const tr = piece.d.treads[tidx];
      for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) isl.keys[k] = false;
      isl.warp(tr.x, tr.z); isl.setYaw(0); isl.setPitch(0);
      await sleep(180);
      const start = { x: isl.player.pos.x, y: isl.player.pos.y, z: isl.player.pos.z };
      isl.keys[key] = true;
      let everAir = false, minY = start.y, maxD = 0, firstAir = null;
      const t0 = performance.now();
      while (performance.now() - t0 < ms) {
        await sleep(12);
        const p = isl.player.pos, dx = p.x - start.x, dz = p.z - start.z;
        if (!isl.onGround) { if (!everAir) firstAir = { dx: round(dx), dz: round(dz), drop: round(start.y - p.y) }; everAir = true; }
        if (p.y < minY) minY = p.y;
        maxD = Math.max(maxD, Math.hypot(dx, dz));
      }
      isl.keys[key] = false;
      const t1 = performance.now();
      while (!isl.onGround && performance.now() - t1 < 1500) await sleep(20);
      const e = isl.player.pos;
      return {
        key, tread: tidx, startRelTop: r6(tr.top - piece.d.base), startGround: true,
        everAir, firstAir, minDrop: round(start.y - minY), maxHoriz: round(maxD),
        dx: round(e.x - start.x), dz: round(e.z - start.z), endRelBase: round(e.y - piece.d.base), endGrounded: isl.onGround,
      };
    };
    for (const type of ['l_stairs', 'u_stairs']) {
      await clear();
      const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
      const pr = B.placeAt(type, { type, sup: f.piece.id, yaw: 0 });
      const pc = pr.piece, o = { colliderTypes: pc.colliders.reduce((a, c) => { a[c.t] = (a[c.t] || 0) + 1; return a; }, {}), cases: {} };
      if (type === 'l_stairs') {
        o.cases.flightA_right_D = await walkOff(pc, 4, 'KeyD');
        o.cases.flightA_left_A = await walkOff(pc, 4, 'KeyA');
        o.cases.flightB_north_W = await walkOff(pc, 12, 'KeyW');
        o.cases.flightB_south_S = await walkOff(pc, 12, 'KeyS');
        o.cases.landing_right_D = await walkOff(pc, 8, 'KeyD'); // index8 last A tread sits at landing edge; also test landing center below via warp override
      } else {
        o.cases.flightA_outerRight_D = await walkOff(pc, 4, 'KeyD');
        o.cases.flightB_outerLeft_A = await walkOff(pc, 12, 'KeyA');
        o.cases.flightB_innerRight_D = await walkOff(pc, 12, 'KeyD');
        o.cases.landing_right_D = await (async () => {
          const data = await walkOff(pc, 8, 'KeyD');
          return data;
        })();
      }
      // Explicitly start on the landing slabs (index8 is the last flight-A tread;
      // warp directly to the real landing center for the outward +X fall).
      {
        const land = pc.d.land;
        for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) isl.keys[k] = false;
        isl.warp(land.x, land.z); isl.setYaw(0); await sleep(180);
        const start = { x: isl.player.pos.x, y: isl.player.pos.y, z: isl.player.pos.z };
        isl.keys['KeyD'] = true; let everAir = false, minY = start.y, maxD = 0;
        const t0 = performance.now();
        while (performance.now() - t0 < 600) { await sleep(12); const p = isl.player.pos; if (!isl.onGround) everAir = true; if (p.y < minY) minY = p.y; maxD = Math.max(maxD, Math.hypot(p.x - start.x, p.z - start.z)); }
        isl.keys['KeyD'] = false;
        const t1 = performance.now(); while (!isl.onGround && performance.now() - t1 < 1500) await sleep(20);
        o.cases.realLanding_right_D = { key: 'KeyD', startRelTop: r6(isl.player.pos.y - pc.d.land.top), startRelBase: round(start.y - pc.d.base), everAir, minDrop: round(start.y - minY), maxHoriz: round(maxD), dx: round(isl.player.pos.x - start.x), dz: round(isl.player.pos.z - start.z), endRelBase: round(isl.player.pos.y - pc.d.base), endGrounded: isl.onGround, landTop: r6(pc.d.land.top - pc.d.base) };
      }
      res.walkOff[type] = o;
    }

    // ---- D. Mirrored stairs still climb to the top, landing included ------
    const climb = async (type) => {
      await clear();
      const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
      const base = f.piece.maxY;
      const pr = B.placeAt(type, { type, sup: f.piece.id, yaw: 0 });
      if (!pr.ok) return { placed: false, reason: pr.reason };
      const d = pr.piece.d;
      const hold = async (test, maxMs) => {
        isl.keys['KeyW'] = true; const t0 = performance.now(); let reached = false;
        while (performance.now() - t0 < maxMs) { if (test()) { reached = true; break; } await sleep(5); }
        isl.keys['KeyW'] = false; await sleep(60); return reached;
      };
      const settle = async (maxMs) => { const t0 = performance.now(); while (!isl.onGround && performance.now() - t0 < maxMs) await sleep(15); };
      isl.warp(d.treads[0].x, d.treads[0].z); isl.setYaw(Math.PI); // face +Z, up flight A
      const r1 = await hold(() => isl.player.pos.z >= d.land.z - 0.2, 1800);
      await settle(1200);
      const mid = { x: round(isl.player.pos.x), y: round(isl.player.pos.y - base), z: round(isl.player.pos.z), onGround: isl.onGround };
      isl.setYaw(Math.PI / 2); // face -X, toward mirrored flight B / its lane across the landing
      const r2 = await hold(() => isl.player.pos.x <= d.treads[9].x + 0.15, 1800);
      await sleep(60);
      const lane = { x: round(isl.player.pos.x), y: round(isl.player.pos.y - base), z: round(isl.player.pos.z), onGround: isl.onGround };
      if (type === 'u_stairs') isl.setYaw(0); // face -Z, up the switchback return lane
      const r3 = await hold(() => isl.player.pos.y >= d.treads[14].top - 0.01, 1900);
      await settle(1500);
      return {
        placed: true, r1, r2, r3, mid, lane,
        end: { x: round(isl.player.pos.x), y: round(isl.player.pos.y - base), z: round(isl.player.pos.z), onGround: isl.onGround },
        landTop: round(d.land.top - base), t9: { x: round(d.treads[9].x), y: round(d.treads[9].top - base), z: round(d.treads[9].z) }, t14: { y: round(d.treads[14].top - base) }, lastTop: round(d.treads[17].top - base),
      };
    };
    res.climb = { L: await climb('l_stairs'), U: await climb('u_stairs') };
    return res;
  });

  if (process.env.SHOT) {
    for (const [type, name] of [['l_stairs', 'l'], ['u_stairs', 'u']]) {
      await page.evaluate(async (type) => {
        const isl = window.__island, B = isl.build, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        B.exitBuild(); B.clearAll(); isl.warp(20, 20); await sleep(80);
        const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
        B.placeAt(type, { type, sup: f.piece.id, yaw: 0 });
        isl.setDayTime(0.30);
        isl.warp(0, -3.4); isl.setYaw(Math.PI); isl.setPitch(0.18); await sleep(350);
      }, type);
      await sleep(1500); // let any toast fade
      await page.evaluate(() => { const i = window.__island; i.setYaw(Math.PI); i.setPitch(0.18); });
      await sleep(280);
      await page.screenshot({ path: path.join(__dirname, `task7_${name}_mirrored.png`) });
    }
  }

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  const M = r.mirror, L = M.l_stairs.model, U = M.u_stairs.model, RU = M.rotatedU;
  const near = (a, b, tol = 0.002) => a !== undefined && a !== null && Math.abs(a - b) <= tol;
  const wallFail = (arr) => arr.filter((o) => !(o.socketOk === undefined ? (o.stairOk && o.wallOk && o.count === 3) : (o.wallOk && o.socketOk && o.placeOk && o.count === 3 && o.wallStill && o.stairSup)));
  const revFail = r.walls.reverse.filter((o) => !(o.stairOk && o.wallOk && o.count === 3 && o.types.filter((t) => t === 'foundation_sq').length === 1));
  const checks = [
    ['both mirrored stair pieces still place with 23 visible meshes (18 rungs + 4 visible rails + landing)', M.l_stairs.ok && M.u_stairs.ok && L.meshCount === 23 && U.meshCount === 23 && L.railVisuals === 4 && U.railVisuals === 4],
    ['stair colliders are only treads/landing now: 19 boxes, zero rail OBBs', L.colliderTypes['4'] === 19 && !L.colliderTypes['6'] && U.colliderTypes['4'] === 19 && !U.colliderTypes['6']],
    ['L is horizontally mirrored: flight A/landing moved from -0.7708 to +0.7708, turn flight now runs toward -X', near(L.x, 0.770833) && near(L.z, -1.5) && L.treads.slice(0, 9).every((t) => near(t.x, 0.770833) && near(t.yaw, 0)) && near(L.land.x, 0.770833) && near(L.land.z, 0.6) && L.treads.slice(9).every((t, i) => near(t.x, 0.0875 - i * 0.166667, 0.003) && near(t.z, 0.6) && near(Math.abs(t.yaw), Math.PI / 2)) && near(L.treads[17].x, -1.25, 0.01)],
    ['L mirrored flight A still climbs +Z with 18 uniform risers to +3m top', L.treads.every((t, i) => near(t.z, -1.5 + (i < 9 ? (i + 0.5) : i >= 9 ? 0 : 0) * 0.166667, 0.004) || i >= 9) && near(L.treads[0].z, -1.4167, 0.003) && near(L.treads[8].z, -0.0833, 0.003) && near(L.treads[6].top, 1.167, 0.003) && near(L.treads[17].top, 3, 0.003)],
    ['U is horizontally mirrored: flight A is the right lane at +0.6, return flight B the left lane at -0.6', near(U.x, 0.6) && near(U.z, -1.5) && U.treads.slice(0, 9).every((t, i) => near(t.x, 0.6) && near(t.z, -1.4167 + i * 0.166667, 0.003) && near(t.yaw, 0)) && U.treads.slice(9).every((t, i) => near(t.x, -0.6) && near(t.z, -0.0833 - i * 0.166667, 0.003) && near(t.yaw, 0))],
    ['U pad spans both mirrored lanes (-1.2..+1.2) and tops out at +3m on the return lane', near(U.land.x, 0) && near(U.land.z, 0.6) && near(U.land.hx, 1.2) && near(U.land.hz, 0.6) && near(U.treads[0].top, 1 / 6, 0.003) && near(U.treads[17].top, 3, 0.003) && U.polys.length === 3],
    ['mirroring follows arbitrary support yaw: rotated U has flight A local x=0, flight B local x=-1.2, landing local x=-0.6', RU && near(RU.dYaw, Math.PI / 2) && near(RU.A0[0], 0) && near(RU.A8[0], 0) && near(RU.B9[0], -1.2) && near(RU.B17[0], -1.2) && near(RU.land[0], -0.6)],
    ['wall in front of the stair entrance no longer blocks placement (wall-type × L/U × all 4 rotations)', wallFail(r.walls.forward).length === 0],
    ['placing the wall after the stair is also allowed on that entrance edge (reverse order all combos)', revFail.length === 0],
    ['L flight A: walking right (+X) or left (-X) goes straight over the edge into a fall', r.walkOff.l_stairs.cases.flightA_right_D.everAir && r.walkOff.l_stairs.cases.flightA_right_D.dx > 0.55 && r.walkOff.l_stairs.cases.flightA_right_D.minDrop > 0.08 && r.walkOff.l_stairs.cases.flightA_left_A.everAir && r.walkOff.l_stairs.cases.flightA_left_A.dx < -0.55 && r.walkOff.l_stairs.cases.flightA_left_A.minDrop > 0.08],
    ['L flight B and landing: walking sideways off either exposed edge falls freely', r.walkOff.l_stairs.cases.flightB_north_W.everAir && Math.abs(r.walkOff.l_stairs.cases.flightB_north_W.dz) > 0.55 && r.walkOff.l_stairs.cases.flightB_south_S.everAir && Math.abs(r.walkOff.l_stairs.cases.flightB_south_S.dz) > 0.55 && r.walkOff.l_stairs.cases.realLanding_right_D.everAir && r.walkOff.l_stairs.cases.realLanding_right_D.dx > 0.55 && r.walkOff.l_stairs.cases.realLanding_right_D.minDrop > 0.08],
    ['U flight A outer side: walking right (+X) off the low lane falls without a rail blocking', r.walkOff.u_stairs.cases.flightA_outerRight_D.everAir && r.walkOff.u_stairs.cases.flightA_outerRight_D.dx > 0.55 && r.walkOff.u_stairs.cases.flightA_outerRight_D.minDrop > 0.08],
    ['U flight B outer side: walking left (-X) off the high lane falls without a rail blocking', r.walkOff.u_stairs.cases.flightB_outerLeft_A.everAir && r.walkOff.u_stairs.cases.flightB_outerLeft_A.dx < -0.55 && r.walkOff.u_stairs.cases.flightB_outerLeft_A.minDrop > 0.08],
    ['U: walking off the high return lane toward the inner/lower flight also proceeds (no fence)', r.walkOff.u_stairs.cases.flightB_innerRight_D.dx > 0.25 && (r.walkOff.u_stairs.cases.flightB_innerRight_D.everAir || r.walkOff.u_stairs.cases.flightB_innerRight_D.endRelBase < r.walkOff.u_stairs.cases.flightB_innerRight_D.startRelTop - 0.1)],
    ['U landing: walking right (+X) off the pad falls freely', r.walkOff.u_stairs.cases.realLanding_right_D.everAir && r.walkOff.u_stairs.cases.realLanding_right_D.dx > 0.55 && r.walkOff.u_stairs.cases.realLanding_right_D.minDrop > 0.08],
    ['mirrored L stairs remain climbable up flight A, across landing, up flight B to wall-top height', r.climb.L.placed && r.climb.L.r1 && r.climb.L.r2 && r.climb.L.r3 && near(r.climb.L.mid.y, r.climb.L.landTop, 0.35) && r.climb.L.mid.onGround && r.climb.L.end.onGround && near(r.climb.L.end.y, r.climb.L.lastTop, 0.36) && r.climb.L.end.x < r.climb.L.t9.x],
    ['mirrored U stairs remain climbable up flight A, across pad, back up flight B to wall-top height', r.climb.U.placed && r.climb.U.r1 && r.climb.U.r2 && r.climb.U.r3 && near(r.climb.U.mid.y, r.climb.U.landTop, 0.35) && r.climb.U.mid.onGround && r.climb.U.end.onGround && near(r.climb.U.end.y, r.climb.U.lastTop, 0.36) && near(r.climb.U.end.x, -0.6, 0.25) && r.climb.U.end.z < r.climb.U.t9.z - 0.5],
    ['no page errors', errs.length === 0],
  ];
  let failures = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failures++; }
  console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + ' (' + (checks.length - failures) + '/' + checks.length + ')');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
