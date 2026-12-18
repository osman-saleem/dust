// Task 4 probe: walking up L or U stairs onto the floor that meets the top
// must not be stopped by an invisible barrier at the last step.
// Run: node dbg/task4_stair_top.js   (expects http://localhost:8021 serving)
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
    const isl = window.__island, B = isl.build;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const K = isl.keys;
    for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space']) K[k] = false;
    isl.inventory.setLocked(true);
    const round = (v) => +v.toFixed(3);
    const snap = () => ({ x: round(isl.player.pos.x), y: round(isl.player.pos.y), z: round(isl.player.pos.z), og: isl.onGround, vx: round(isl.player.vel.x), vz: round(isl.player.vel.z) });
    const out = {};

    const hold = async (test, maxMs) => {
      K['KeyW'] = true;
      const t0 = performance.now();
      let reached = false;
      while (performance.now() - t0 < maxMs) {
        if (test()) { reached = true; break; }
        await sleep(4);
      }
      K['KeyW'] = false;
      await sleep(60);
      return reached;
    };
    const settle = async (maxMs) => {
      const t0 = performance.now();
      while (!isl.onGround && performance.now() - t0 < maxMs) await sleep(20);
      await sleep(220); // let residual input velocity die out
    };

    const run = async (type) => {
      B.clearAll();
      B.enterBuild();
      isl.warp(20, 20);
      await sleep(80);
      const a = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
      if (!a.ok) return { setupError: 'foundation: ' + a.reason };
      const base = a.piece.d.maxY;
      const stairRes = B.placeAt(type, { type, sup: a.piece.id, yaw: 0 });
      if (!stairRes.ok) return { setupError: 'stairs: ' + stairRes.reason };
      const sp = stairRes.piece, d = sp.d;
      const top = base + 3;
      const last = d.treads[d.treads.length - 1];
      // The connected floor tile sits directly beyond the top of the return
      // flight, at the same walking height as the last tread.
      const dest = type === 'u_stairs' ? { x: 0, z: -3 } : { x: 3, z: 0 };
      const fr = B.placeAt('floor_sq', { type: 'floor_sq', x: dest.x, z: dest.z, yaw: 0 });
      if (!fr.ok) return { setupError: 'floor: ' + fr.reason };
      const info = {
        type, base: round(base), top: round(top), lastTop: round(last.top), lastX: round(last.x), lastZ: round(last.z),
        floorTop: round(fr.piece.d.top), dest,
        floorColliders: fr.piece.colliders.map((c) => ({ y0: round(c.y0), y1: round(c.y1), stepAllow: c.stepAllow || 0 })),
        pieces: B.pieces.length,
      };
      // Start on the first tread and follow the same route the stair probe uses.
      isl.warp(d.treads[0].x, d.treads[0].z);
      await sleep(200);
      info.start = snap();
      isl.setYaw(Math.PI); // up flight A (+Z)
      const aLand = await hold(() => isl.player.pos.z >= d.land.z - 0.2, 1700);
      await settle(1200);
      info.landing = { reached: aLand, pos: snap() };

      if (type === 'u_stairs') {
        isl.setYaw(-Math.PI / 2); // across pad into the return lane (+X)
        const aLane = await hold(() => isl.player.pos.x >= d.treads[9].x - 0.15, 1700);
        info.lane = { reached: aLane, pos: snap() };
        isl.setYaw(0); // up return flight toward -Z / the connected floor
      } else {
        isl.setYaw(-Math.PI / 2); // across pad and straight up flight B (+X)
      }
      // Track progress right before the top and onto the destination tile.
      const across = type === 'u_stairs' ? () => isl.player.pos.z < -1.50 : () => isl.player.pos.x > 1.50;
      const targetCenter = type === 'u_stairs' ? () => isl.player.pos.z <= dest.z + 0.9 : () => isl.player.pos.x >= dest.x - 0.9;
      let sawTopHeight = false, stalls = 0, lastX = NaN, lastZ = NaN;
      const t0 = performance.now();
      K['KeyW'] = true;
      let onFloor = false;
      while (performance.now() - t0 < 3200) {
        const p = isl.player.pos;
        if (p.y >= top - 0.02) sawTopHeight = true;
        if (across() && Math.abs(p.y - top) < 0.08 && isl.onGround) { onFloor = true; break; }
        if (Math.abs(p.x - lastX) < 0.0005 && Math.abs(p.z - lastZ) < 0.0005) stalls++; else stalls = 0;
        lastX = p.x; lastZ = p.z;
        await sleep(5);
      }
      K['KeyW'] = false;
      info.final = snap();
      info.sawTopHeight = sawTopHeight;
      info.crossedBoundaryOnFloor = onFloor;
      info.floorYError = round(isl.player.pos.y - fr.piece.d.top);
      info.insideDest = dest.x - 1.5 < isl.player.pos.x && isl.player.pos.x < dest.x + 1.5 &&
        dest.z - 1.5 < isl.player.pos.z && isl.player.pos.z < dest.z + 1.5;
      // Continue briefly to see whether it is only a stall right at the seam.
      if (!onFloor) {
        K['KeyW'] = true;
        await sleep(500);
        K['KeyW'] = false;
        info.afterExtraPush = snap();
      }
      await settle(1200);
      info.settled = snap();
      return info;
    };

    out.l = await run('l_stairs');
    out.u = await run('u_stairs');
    return out;
  });

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));

  const near = (a, b, tol) => typeof a === 'number' && Math.abs(a - b) <= tol;
  const checks = [];
  for (const key of ['l', 'u']) {
    const s = r[key], label = key.toUpperCase();
    checks.push([`${label}: test structure built (foundation + stairs + connected square floor)`,
      s && !s.setupError && s.pieces === 3 && near(s.floorTop, s.top, 1e-6)]);
    checks.push([`${label}: climbed to the landing normally`,
      s && s.landing && s.landing.reached && s.landing.pos.og]);
    checks.push([`${label}: reached the last tread height without jumping`, s && s.sawTopHeight === true]);
    checks.push([`${label}: walked across the stair/floor seam onto the connected floor (no invisible barrier)`,
      s && s.crossedBoundaryOnFloor === true && s.insideDest === true]);
    checks.push([`${label}: ended grounded at floor height on the destination tile`,
      s && s.settled && s.settled.og && near(s.settled.y, s.floorTop, 0.02) && s.insideDest === true]);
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
