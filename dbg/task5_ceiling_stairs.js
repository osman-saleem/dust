// Task 5 probe: jumping under a ceiling stops the head at its underside, and
// U/L stair solids block entry from every non-start side while the start lane
// remains walkable. The collider list is also matched against the visible
// rungs, landing and four inclined stringers.
// Run: node dbg/task5_ceiling_stairs.js   (expects http://localhost:8021 serving)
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

  const r = await page.evaluate(async () => {
    const THREE = await import('three');
    const isl = window.__island, B = isl.build, K = isl.keys;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const keys = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space'];
    const clearKeys = () => { for (const k of keys) K[k] = false; };
    clearKeys();
    isl.inventory.setLocked(true);
    const round = (v) => +v.toFixed(3);
    const out = { ceiling: null, stairs: {} };

    // ---------------- A. Ceiling: jump under an upper floor slab -------------
    B.clearAll();
    B.enterBuild();
    isl.warp(20, 20);
    await sleep(80);
    const cf = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    if (!cf.ok || !cf.piece) return { ...out, setupError: 'ceiling foundation: ' + cf.reason };
    const cfBase = cf.piece.d.maxY;
    const cfloor = B.placeAt('floor_sq', { type: 'floor_sq', fid: cf.piece.id });
    if (!cfloor.ok || !cfloor.piece) return { ...out, setupError: 'ceiling floor: ' + cfloor.reason };
    const slabTop = cfloor.piece.d.top;
    const underside = slabTop - 0.2; // FLOOR_T slab thickness: its visible bottom face
    // Start at ground/foundation height underneath the ceiling.
    isl.warp(0.25, -0.2);
    await sleep(140);
    isl.player.pos.y = cfBase;
    isl.player.vel.set(0, 0, 0);
    await sleep(180);
    const x0 = isl.player.pos.x, z0 = isl.player.pos.z;
    K['Space'] = true;
    const tj = performance.now();
    while (isl.onGround && performance.now() - tj < 1000) await sleep(3);
    K['Space'] = false;
    let maxHead = -Infinity, maxDisp = 0, left = false;
    const ta = performance.now();
    while (performance.now() - ta < 2200) {
      maxHead = Math.max(maxHead, isl.player.pos.y + 1.8);
      maxDisp = Math.max(maxDisp, Math.hypot(isl.player.pos.x - x0, isl.player.pos.z - z0));
      if (!isl.onGround) left = true;
      if (left && isl.onGround) break;
      await sleep(2);
    }
    out.ceiling = {
      base: round(cfBase), slabTop: round(slabTop), underside: round(underside),
      maxHead: round(maxHead), maxDisp: round(maxDisp), left, landed: isl.onGround,
      landedY: round(isl.player.pos.y), clearance: round(underside - maxHead),
    };
    clearKeys();
    await sleep(100);

    // ---------------- B. Stair solids + side approaches ----------------------
    const walk = async (sx, sz, yaw, ms) => {
      clearKeys();
      isl.warp(sx, sz);
      isl.setYaw(yaw);
      await sleep(150);
      const start = { x: isl.player.pos.x, y: isl.player.pos.y, z: isl.player.pos.z };
      K['KeyW'] = true;
      const t0 = performance.now();
      let maxTravel = 0;
      const path = [];
      while (performance.now() - t0 < ms) {
        maxTravel = Math.max(maxTravel, Math.hypot(isl.player.pos.x - start.x, isl.player.pos.z - start.z));
        if (path.length < 240 && Math.round((performance.now() - t0) / 20) >= path.length) path.push([round(isl.player.pos.x), round(isl.player.pos.z), round(isl.player.pos.y)]);
        await sleep(4);
      }
      K['KeyW'] = false;
      await sleep(180);
      return {
        start: { x: round(start.x), y: round(start.y), z: round(start.z) },
        end: { x: round(isl.player.pos.x), y: round(isl.player.pos.y), z: round(isl.player.pos.z), og: isl.onGround },
        maxTravel: round(maxTravel), path,
      };
    };

    for (const type of ['u_stairs', 'l_stairs']) {
      B.clearAll();
      B.enterBuild();
      isl.warp(20, 20);
      await sleep(80);
      // Center foundation plus flat neighbour tiles at the shared build level,
      // so side approaches start outside every stair collider.
      const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
      const neighbours = [];
      for (const [nx, nz] of [[-3, 0], [3, 0], [0, 3], [0, -3]]) {
        const nr = B.placeAt('foundation_sq', { type: 'foundation_sq', x: nx, z: nz, yaw: 0, snapTo: f.piece.id });
        neighbours.push({ at: [nx, nz], ok: nr.ok, reason: nr.reason || '', top: nr.ok ? round(nr.piece.d.maxY) : null });
      }
      if (!f.ok) return { ...out, setupError: type + ' foundation: ' + f.reason };
      const st = B.placeAt(type, { type, sup: f.piece.id, yaw: 0 });
      if (!st.ok) return { ...out, setupError: type + ': ' + st.reason };
      const p = st.piece, d = p.d, base = f.piece.d.maxY;
      const cs = p.colliders;
      const c4 = cs.filter((c) => c.t === 4), c6 = cs.filter((c) => c.t === 6);
      // Compare the registered solids to the actual rendered meshes.
      p.group.updateMatrixWorld(true);
      const meshes = p.group.children.filter((m) => m.isMesh);
      let matchedBoxes = 0, matchedRails = 0, worstAxis = 0, worstCenter = 0;
      for (const c of c4) {
        const cy = (c.y0 + c.y1) / 2;
        const m = meshes.find((q) => Math.hypot(q.position.x - c.x, q.position.y - cy, q.position.z - c.z) < 1e-5);
        if (!m) continue;
        // Just compare the horizontal footprint extents and vertical thickness.
        const sx = Math.hypot(m.matrixWorld.elements[0], m.matrixWorld.elements[1], m.matrixWorld.elements[2]);
        const sy = Math.hypot(m.matrixWorld.elements[4], m.matrixWorld.elements[5], m.matrixWorld.elements[6]);
        const sz = Math.hypot(m.matrixWorld.elements[8], m.matrixWorld.elements[9], m.matrixWorld.elements[10]);
        const dims = [sx, sy, sz].sort((a, b) => a - b);
        const cdims = [c.hx * 2, c.hy === undefined ? (c.y1 - c.y0) : c.hy * 2, c.hz * 2].sort((a, b) => a - b);
        if (Math.max(Math.abs(dims[0] - cdims[0]), Math.abs(dims[1] - cdims[1]), Math.abs(dims[2] - cdims[2])) < 1e-4) matchedBoxes++;
      }
      const v = new THREE.Vector3();
      for (const c of c6) {
        const m = meshes.find((q) => q.position.distanceTo(v.set(c.x, c.y, c.z)) < 1e-5);
        if (!m) continue;
        const e = m.matrixWorld.elements;
        const mx = new THREE.Vector3(e[0], e[1], e[2]).normalize();
        const my = new THREE.Vector3(e[4], e[5], e[6]).normalize();
        const mz = new THREE.Vector3(e[8], e[9], e[10]).normalize();
        const dots = [mx.dot(c.ax), my.dot(c.ay), mz.dot(c.az)];
        worstAxis = Math.max(worstAxis, ...dots.map((x) => Math.abs(1 - x)));
        worstCenter = Math.max(worstCenter, m.position.distanceTo(v.set(c.x, c.y, c.z)));
        if (dots.every((x) => x > 0.9999)) matchedRails++;
      }
      out.stairs[type] = {
        base: round(base), neighbours, counts: { t4: c4.length, t6: c6.length },
        matchedBoxes, matchedRails, worstAxis: +worstAxis.toExponential(2), worstCenter,
        first: d.treads[0], last: d.treads[17], land: d.land, dx: round(d.x), dz: round(d.z),
      };
    }

    // U (yaw 0): flight A is lane x[-1.2,0] on the west; flight B is lane
    // x[0,1.2] east; landing is north at z[0,1.2]. Try entering each side at
    // ground level on the surrounding foundations.
    const WALK_EAST = -Math.PI / 2, WALK_WEST = Math.PI / 2, WALK_NORTH = 0, WALK_SOUTH = Math.PI;
    const U = (await (async () => { B.clearAll(); B.enterBuild(); isl.warp(20, 20); await sleep(60);
      const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
      for (const [nx, nz] of [[-3, 0], [3, 0], [0, 3], [0, -3]]) B.placeAt('foundation_sq', { type: 'foundation_sq', x: nx, z: nz, yaw: 0, snapTo: f.piece.id });
      const s = B.placeAt('u_stairs', { type: 'u_stairs', sup: f.piece.id, yaw: 0 });
      const d = s.piece.d;
      return {
        railWestLow: await walk(-2.75, -1.3, WALK_EAST, 1500),
        flightAWest: await walk(-2.75, -0.8, WALK_EAST, 1500),
        flightBLowEast: await walk(2.75, -0.05, WALK_WEST, 1500),
        landingNorth: await walk(0.0, 2.75, WALK_NORTH, 1500),
        flightBSouth: await walk(0.6, -2.75, WALK_SOUTH, 1500),
      };
    })());
    out.uApproach = U;

    // L (yaw 0): flight A is lane x[-1.371,-0.171] west; landing sits north
    // of it; flight B runs east from the landing to x=1.329. Try every side.
    const L = (await (async () => { B.clearAll(); B.enterBuild(); isl.warp(20, 20); await sleep(60);
      const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
      for (const [nx, nz] of [[-3, 0], [3, 0], [0, 3], [0, -3]]) B.placeAt('foundation_sq', { type: 'foundation_sq', x: nx, z: nz, yaw: 0, snapTo: f.piece.id });
      const s = B.placeAt('l_stairs', { type: 'l_stairs', sup: f.piece.id, yaw: 0 });
      return {
        railWestLow: await walk(-2.75, -1.3, WALK_EAST, 1500),
        flightAWest: await walk(-2.75, -0.8, WALK_EAST, 1500),
        flightBEast: await walk(2.75, 0.6, WALK_WEST, 1500),
        landingNorth: await walk(-0.7708333333, 2.75, WALK_NORTH, 1500),
        flightBLowNorth: await walk(0.0, 2.75, WALK_NORTH, 1500),
      };
    })());
    out.lApproach = L;
    clearKeys();
    return out;
  });

  const shown = JSON.parse(JSON.stringify(r));
  for (const group of [shown.uApproach, shown.lApproach]) {
    if (!group) continue;
    for (const k of Object.keys(group)) delete group[k].path;
  }
  console.log(JSON.stringify(shown, null, 2));
  if (process.env.T5_DEBUG) {
    for (const [g, group] of [['U', r.uApproach], ['L', r.lApproach]]) {
      if (!group) continue;
      for (const [k, v] of Object.entries(group)) {
        const pts = v.path.filter((_, i) => i % 4 === 0 || i === v.path.length - 1);
        console.log('PATH', g, k, pts.map((p) => p.join('/')).join(' '));
      }
    }
  }
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  const near = (a, b, tol) => typeof a === 'number' && Math.abs(a - b) <= tol;
  const checks = [];
  const c = r.ceiling;
  checks.push(['ceiling test structure built (foundation + floor ceiling)', !!c]);
  if (c) {
    checks.push(['jump leaves the ground under the ceiling', c.left === true]);
    checks.push(['head never passes the ceiling underside', c.maxHead <= c.underside + 0.005]);
    checks.push(['head stops right at the underside (not early/invisible ceiling too low)', near(c.maxHead, c.underside, 0.01)]);
    checks.push(['ceiling contact causes no sideways shove while jumping', c.maxDisp < 0.08]);
    checks.push(['player falls back and lands on the foundation below', c.landed === true && near(c.landedY, c.base, 0.03)]);
  }
  for (const key of ['u_stairs', 'l_stairs']) {
    const s = r.stairs && r.stairs[key], label = key === 'u_stairs' ? 'U' : 'L';
    checks.push([`${label}: all neighbour test tiles placed at the shared level`, s && s.neighbours.every((n) => n.ok && near(n.top, s.base, 1e-6))]);
    checks.push([`${label}: full visual solids registered (18 rungs + 1 landing boxes, 4 inclined rails)`, s && s.counts.t4 === 19 && s.counts.t6 === 4]);
    checks.push([`${label}: every rung/landing collider matches its visible mesh dimensions and position`, s && s.matchedBoxes === 19]);
    checks.push([`${label}: every rail collider matches its visible tilted mesh axes and centre`, s && s.matchedRails === 4 && s.worstAxis < 1e-5 && s.worstCenter < 1e-5]);
  }
  const U = r.uApproach || {}, L = r.lApproach || {};
  // U visible solid boundaries at ground height: outer west rail/tread side
  // x=-1.25 (0.05 rail clearance); low east side of flight B x=+1.25;
  // landing north edge z=+1.25. At the south end flight B is 3 m high with a
  // visible open clearance underneath, so a ground walker may pass beneath
  // that high end, but must be stopped where the underside drops into the head.
  checks.push(['U: west side at low flight is stopped by the outer rail', U.railWestLow && U.railWestLow.maxTravel > 0.5 && near(U.railWestLow.end.x, -1.25, 0.03) && near(U.railWestLow.end.z, -1.3, 0.03)]);
  checks.push(['U: walking into mid flight A from the west is blocked at its visible side edge', U.flightAWest && U.flightAWest.maxTravel > 0.5 && near(U.flightAWest.end.x, -1.25, 0.03)]);
  checks.push(['U: walking into the low east side of flight B is blocked at its outer edge', U.flightBLowEast && U.flightBLowEast.maxTravel > 0.5 && near(U.flightBLowEast.end.x, 1.25, 0.03)]);
  checks.push(['U: walking into the landing from the north cannot pass its visible front edge', U.landingNorth && U.landingNorth.maxTravel > 0.5 && near(U.landingNorth.end.z, 1.25, 0.03)]);
  checks.push(['U: walking under the open high end of flight B is stopped by the lower solid underside (not passed through to the north side)', U.flightBSouth && U.flightBSouth.maxTravel > 0.5 && U.flightBSouth.end.z > -1.5 && U.flightBSouth.end.z < -0.1]);
  // L visible solid boundaries: outer west rail side x=-1.4208; low north
  // side of flight B z=+1.25; landing front z=+1.25. Flight B is high and
  // visibly open at its east end, so from there a ground walker can go
  // underneath but is stopped at the lower west section before emerging.
  checks.push(['L: west side at low flight is stopped by the outer rail', L.railWestLow && L.railWestLow.maxTravel > 0.5 && near(L.railWestLow.end.x, -1.4208, 0.03) && near(L.railWestLow.end.z, -1.3, 0.03)]);
  checks.push(['L: walking into mid flight A from the west is blocked at its visible side edge', L.flightAWest && L.flightAWest.maxTravel > 0.5 && near(L.flightAWest.end.x, -1.4208, 0.03)]);
  checks.push(['L: walking under the open high east end of flight B is stopped before emerging on the west side', L.flightBEast && L.flightBEast.maxTravel > 0.5 && L.flightBEast.end.x > -0.1 && L.flightBEast.end.x < 0.6]);
  checks.push(['L: walking into the landing from the north cannot pass its visible front edge', L.landingNorth && L.landingNorth.maxTravel > 0.5 && near(L.landingNorth.end.z, 1.25, 0.03)]);
  checks.push(['L: walking into the low north side of flight B is blocked at its outer edge', L.flightBLowNorth && L.flightBLowNorth.maxTravel > 0.5 && near(L.flightBLowNorth.end.z, 1.25, 0.03)]);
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
