// Task 11 probe: a normal jump from the half-height L/U stair ledge next to a
// wall reaches the narrow wall top with comfortable height/time margin and the
// player lands and stays standing on top. Tuned jump height remains unable to
// hop straight onto a wall from its base.
// Run: node dbg/task11_jump_wall.js   (expects http://localhost:8021 serving)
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
    const round = (v, d = 3) => +v.toFixed(d);
    const out = { constants: { jumpVelocity: isl.jumpVelocity, gravity: 25, jumpHeight: isl.jumpHeight, wallTopMargin: isl.wallTopMargin, stepOver: 0.55 } };
    isl.inventory.setLocked(true);
    isl.setYaw(0); isl.setPitch(0);

    const runCase = async (label, type, wallEdge, key, sx, sz, wallType = 'wall') => {
      B.clearAll(); isl.warp(20, 20); await sleep(50);
      const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
      const base = f.piece.maxY;
      const s = B.placeAt(type, { type, sup: f.piece.id, yaw: 0 });
      const w = B.placeAt(wallType, { type: wallType, fid: f.piece.id, e: wallEdge });
      if (!s.ok || !w.ok) return { error: 'place ' + (s.reason || w.reason) };
      const wall = w.piece;
      for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space']) isl.keys[k] = false;
      isl.warp(sx, sz);
      await sleep(620); // clear any previous landing jump-cooldown, settle on ledge
      const start = { x: round(isl.player.pos.x), y: round(isl.player.pos.y - base), z: round(isl.player.pos.z), onGround: isl.onGround, landPause: round(isl.landPause, 4) };
      isl.keys[key] = true;
      isl.keys['Space'] = true;
      const t0 = performance.now();
      let maxRel = start.y, firstAboveTop = null, landed = null, spaceReleased = false;
      const samples = [];
      while (performance.now() - t0 < 1600) {
        await sleep(9);
        const t = (performance.now() - t0) / 1000;
        if (!spaceReleased && t > 0.019 && !isl.onGround) { isl.keys['Space'] = false; spaceReleased = true; }
        const p = isl.player.pos, rel = p.y - base;
        if (rel > maxRel) maxRel = rel;
        if (firstAboveTop === null && rel >= 3) firstAboveTop = t;
        if (samples.length < 120) samples.push({ t: round(t, 3), rel: round(rel), grounded: isl.onGround });
        if (isl.onGround && rel > start.y + 0.5) {
          landed = { t: round(t), x: round(p.x), y: round(rel), z: round(p.z) };
          isl.keys[key] = false; isl.keys['Space'] = false;
          break;
        }
      }
      isl.keys[key] = false; isl.keys['Space'] = false;
      const settleT0 = performance.now();
      while (performance.now() - settleT0 < 420) await sleep(20);
      const e = isl.player.pos;
      return {
        label, start, maxRel: round(maxRel), apexClearance: round(maxRel - 3), apexGain: round(maxRel - start.y),
        firstAboveTop: firstAboveTop === null ? null : round(firstAboveTop), landed,
        timeAboveTop: firstAboveTop !== null && landed ? round(landed.t - firstAboveTop) : null,
        final: { x: round(e.x), y: round(e.y - base), z: round(e.z), onGround: isl.onGround, vy: round(isl.player.vel.y) },
        wall: { type: wallType, topRel: round(wall.maxY - base), floorRegions: wall.floors.length, topRect: wall.floors[0] ? { cx: round(wall.floors[0].cx), cz: round(wall.floors[0].cz), hx: round(wall.floors[0].hx), hz: round(wall.floors[0].hz), topRel: round(wall.floors[0].top - base) } : null },
        fewSamples: samples.filter((_, i) => i % 4 === 0).slice(0, 16),
      };
    };

    // Mirrored yaw0 geometry: L flight A/landing are on the +X side; U low
    // flight A is the +X lane and its wide landing spans -1.2..+1.2 in X.
    // Start on the half-height ledge (feet +1.5 above foundation, wall top +3).
    out.cases = {};
    out.cases.L_east_wall = await runCase('L east wall', 'l_stairs', 1, 'KeyD', 0.771, -0.083);
    out.cases.L_north_wall = await runCase('L north wall', 'l_stairs', 2, 'KeyS', 0.771, 0.775);
    out.cases.U_east_wall = await runCase('U east wall', 'u_stairs', 1, 'KeyD', 0.6, -0.083);
    out.cases.U_north_wall = await runCase('U north wall', 'u_stairs', 2, 'KeyS', 0, 0.775);
    out.cases.U_west_wall = await runCase('U west wall', 'u_stairs', 3, 'KeyA', -0.775, 0.6);
    out.cases.U_north_window = await runCase('U north window wall', 'u_stairs', 2, 'KeyS', 0, 0.775, 'wall_window');
    out.cases.U_west_doorway = await runCase('U west doorway wall', 'u_stairs', 3, 'KeyA', -0.775, 0.6, 'wall_doorway');

    // Balance check: the new jump from the foundation top (wall base) still
    // cannot reach a 3 m wall top directly, so wall tops are ledge rewards.
    B.clearAll(); isl.warp(20, 20); await sleep(60);
    const fg = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const wg = B.placeAt('wall', { type: 'wall', fid: fg.piece.id, e: 1 });
    const base = fg.piece.maxY;
    for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space']) isl.keys[k] = false;
    isl.warp(0.775, 0); // on foundation top, hugging east wall side
    await sleep(650);
    const gStart = { x: round(isl.player.pos.x), y: round(isl.player.pos.y - base), onGround: isl.onGround };
    isl.keys['KeyD'] = true; isl.keys['Space'] = true;
    const gt0 = performance.now(); let gMax = gStart.y, gSpaceOff = false;
    while (performance.now() - gt0 < 1200) {
      await sleep(9); const t = (performance.now() - gt0) / 1000;
      if (!gSpaceOff && t > 0.019 && !isl.onGround) { isl.keys['Space'] = false; gSpaceOff = true; }
      gMax = Math.max(gMax, isl.player.pos.y - base);
    }
    isl.keys['KeyD'] = false; isl.keys['Space'] = false;
    await sleep(350);
    out.fromWallBase = { start: gStart, maxRel: round(gMax), clearanceBelowWallTop: round(3 - gMax), final: { x: round(isl.player.pos.x), y: round(isl.player.pos.y - base), onGround: isl.onGround } };
    return out;
  });

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  const C = r.constants, cases = Object.entries(r.cases);
  const near = (v, t, tol) => v !== undefined && v !== null && Math.abs(v - t) <= tol;
  const okCase = (c) => c && !c.error && near(c.start.y, 1.5, 0.004) && c.start.onGround && near(c.final.y, 3, 0.003) && c.final.onGround && c.landed && near(c.landed.y, 3, 0.004) && c.apexClearance > 0.8 && c.timeAboveTop > 0.3 && c.wall.topRel === 3 && c.wall.floorRegions === 1 && c.maxRel >= 3;
  const checks = [
    ['jump was raised to 11.2 m/s: ideal apex ~2.51 m versus old 1.62 m', C.jumpVelocity === 11.2 && near(C.jumpHeight, 11.2 * 11.2 / 50, 1e-9) && C.jumpHeight > 2.5],
    ['wall caps are registered as walkable tops at +3 m with a small 0.33 m landing margin for the 1.2 m-wide body', near(C.wallTopMargin, 0.33, 1e-9) && cases.every(([, c]) => c && !c.error && c.wall.topRel === 3 && c.wall.floorRegions === 1)],
    ['all probe cases started grounded on stair/landing ledges with feet exactly halfway up the 3 m wall (+1.5 m)', cases.length === 7 && cases.every(([, c]) => c && !c.error && near(c.start.y, 1.5, 0.004) && c.start.onGround && c.start.landPause === 0)],
    ['L stairs: from the east-side half-height ledge, holding toward wall + jump lands and stays on wall top', okCase(r.cases.L_east_wall)],
    ['L stairs: from the north-adjacent landing ledge, holding toward wall + jump lands and stays on wall top', okCase(r.cases.L_north_wall)],
    ['U stairs: low flight right-lane half-height ledge → east wall top succeeds', okCase(r.cases.U_east_wall)],
    ['U stairs: landing adjacent to north wall → wall top succeeds', okCase(r.cases.U_north_wall)],
    ['U stairs: landing adjacent to west wall → wall top succeeds', okCase(r.cases.U_west_wall)],
    ['window wall top is likewise landable from the U landing ledge', okCase(r.cases.U_north_window)],
    ['doorway wall top is likewise landable from the U landing ledge', okCase(r.cases.U_west_doorway)],
    ['the ledge jumps are comfortable: apex clears wall top by >0.8 m and player is above top >0.3 s', cases.every(([, c]) => okCase(c) && c.apexClearance > 0.8 && c.timeAboveTop > 0.3)],
    ['after landing and releasing input the player remains standing on the wall (no slide-through/fall-back)', cases.every(([, c]) => okCase(c) && near(c.final.y, 3, 0.003) && c.final.onGround && Math.abs(c.final.vy) < 1e-6)],
    ['higher jump did not make walls climbable from their base: apex from foundation stays below +3 wall top', r.fromWallBase && near(r.fromWallBase.start.y, 0, 0.01) && r.fromWallBase.maxRel > 2.2 && r.fromWallBase.maxRel < 2.8 && r.fromWallBase.clearanceBelowWallTop > 0.2 && near(r.fromWallBase.final.y, 0, 0.05) && r.fromWallBase.final.onGround],
    ['no page errors', errs.length === 0],
  ];
  let failures = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failures++; }
  console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + ' (' + (checks.length - failures) + '/' + checks.length + ')');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
