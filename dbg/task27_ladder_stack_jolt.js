// Task 27 regression probe: stacked ladders are one continuous climb and a
// ladder jump is a QUICK, BRIEF viscosity-damped velocity jolt.
// Real click/equip + programmatic placement builds a two-storey wall with two
// vertically stacked ladders. Deterministic updatePlayer ticks then verify:
//  - the upper ladder owns the overlap/seam (never a gap or stale lower pin),
//  - ordinary WASD/molasses climb flows from lower ladder through upper to top,
//  - a Space jolt near the lower ladder's top exits after being damped inside,
//    and the exact residual exit velocity carries into normal gravity,
//  - Space alone mid-ladder peaks at 7.5 m/s for one tick then decays rapidly
//    (never a sustained constant-speed push); W+jump follows look direction.
// Run: node dbg/task27_ladder_stack_jolt.js  (expects http://localhost:8021)
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(`${BASE}/index.html?room=ladderjolt_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.deploy && window.__island.items.ladder', { timeout: 60000 });
  await sleep(400);
  await page.mouse.click(640, 360);
  await sleep(550);
  // Equip the starting ladder stack in slot 6, then construct/place with the
  // real deployment preview in a controlled clear site.
  await page.evaluate(() => { const isl = window.__island; isl.inventory.slots[29] = { id: 'ladder', count: 5 }; isl.inventory.selectHotbar(5); });
  await sleep(420);
  const setup = await page.evaluate(async () => {
    const isl = window.__island, B = isl.build, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (const k in isl.keys) isl.keys[k] = false;
    isl.setYaw(0); isl.setPitch(0); B.clearAll();
    const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const w1 = B.placeAt('wall', { type: 'wall', fid: f.piece.id, e: 2 });
    const w2 = B.placeAt('wall', { type: 'wall', sup: w1.piece.id });
    if (!f.ok || !w1.ok || !w2.ok) return { error: [f, w1, w2].map((x) => x.reason) };
    isl.warp(0, -0.65); await sleep(480);
    const aim = async (x, y, z) => {
      const e = isl.camera.position, dx = x - e.x, dy = y - e.y, dz = z - e.z;
      isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); await sleep(300);
    };
    const W1 = { mid: w1.piece.d.mid, base: w1.piece.d.base }, W2 = { mid: w2.piece.d.mid, base: w2.piece.d.base };
    await aim(W1.mid[0], W1.base + 1.5, W1.mid[1]); isl.deploy.update(0);
    const p1 = isl.deploy.preview && JSON.parse(JSON.stringify(isl.deploy.preview)); const ok1 = isl.deploy.place();
    await aim(W2.mid[0], W2.base + 1.5, W2.mid[1]); isl.deploy.update(0);
    const p2 = isl.deploy.preview && JSON.parse(JSON.stringify(isl.deploy.preview)); const ok2 = isl.deploy.place();
    await sleep(230);
    const L = isl.deploy.placed.filter((q) => q.type === 'ladder');
    return { ok1, ok2, p1, p2, count: isl.inventory.slots[29] && isl.inventory.slots[29].count, vm: isl.vm, cfg: isl.deploy.ladderConfig, walls: [w1.piece.d.base, w2.piece.d.base], ladders: L.map((l) => ({ id: l.id, base: l.base, top: l.base + l.height, x: l.x, z: l.z, normal: { x: l.normal.x, z: l.normal.z }, tangent: { x: l.tangent.x, z: l.tangent.z }, height: l.height })) };
  });
  const L = setup.ladders || [], a = L[0], b = L[1];
  const checks = [];
  const check = (name, ok, detail) => { checks.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1900) : '')); };
  check('two real ladder deployments stack directly above one another on two wall storeys; second starts exactly at the first ladder top',
    setup.ok1 && setup.ok2 && setup.count === 3 && setup.vm === 'ladder' && L.length === 2 && near(b.base, a.top, 1e-6) && near(b.x, a.x, 1e-6) && near(b.z, a.z, 1e-6) && near(b.base - a.base, 3.05, 1e-6),
    { setup });

  const result = await page.evaluate(() => {
    const isl = window.__island, P = isl.player.pos, v = isl.player.vel, keys = isl.keys, dt = 1 / 60, G = 25;
    const cfg = isl.deploy.ladderConfig, L = isl.deploy.placed.filter((q) => q.type === 'ladder'), a = L[0], b = L[1];
    const r6 = (o) => JSON.parse(JSON.stringify(o, (k, val) => typeof val === 'number' ? +val.toFixed(6) : val));
    const resetKeys = () => { for (const k in keys) keys[k] = false; };
    const place = (along, depth) => { resetKeys(); P.set(a.x + a.normal.x * depth, a.base + along, a.z + a.normal.z * depth); v.set(0, 0, 0); };
    const snap = () => ({ p: P.toArray(), v: v.toArray(), speed: v.length(), g: isl.onGround, act: isl.deploy.ladderActive, launch: isl.deploy.ladderLaunch, age: isl.deploy.ladderJumpAge });
    const out = { cfg, ladders: L.map((l) => ({ id: l.id, base: l.base })) };

    // A. Fine-grained zone coverage from below the lower ladder through the
    // seam and up to the upper ladder's top. Every sample must be active and
    // the seam/upper portion must pick the upper ladder (the higher base).
    const coverage = { gap: 0, wrong: 0, lowerSamples: 0, upperSamples: 0, lower: [], atSeam: null };
    for (let dy = -0.1; dy <= 6.10 + 1e-9; dy += 0.005) {
      resetKeys(); P.set(a.x + a.normal.x * 0.6, a.base + dy, a.z + a.normal.z * 0.6); v.set(0, 0, 0);
      const z = isl.deploy.ladderActive;
      if (!z) { coverage.gap++; continue; }
      const expected = dy >= -0.1 ? (dy >= a.height - 0.1 + 1e-9 ? b.id : a.id) : a.id;
      if (z.id !== expected) coverage.wrong++;
      if (z.id === a.id) coverage.lowerSamples++; else coverage.upperSamples++;
      if (Math.abs(dy - a.height) < 0.004 || Math.abs(dy - (a.height - 0.1)) < 0.004) {
        if (!coverage.lower) coverage.lower.push({ dy: +dy.toFixed(3), id: z.id });
        else coverage.atSeam = { dy: +dy.toFixed(3), id: z.id };
      }
    }
    out.coverage = coverage;

    // B. Wasd/molasses climb straight up while looking at the wall: must flow
    // continuously through lower zone, overlap, upper zone and leave the top.
    place(0.25, 0.65); isl.setYaw(Math.PI); isl.setPitch(1.1); keys.KeyW = true;
    const climb = { samples: [], switchTick: null, gapTicks: 0, maxY: -Infinity, stuckAtUpperBottom: false };
    for (let i = 0; i < 480; i++) {
      isl.tick(dt); const s = snap();
      if (s.p[1] > climb.maxY) climb.maxY = s.p[1];
      if (i > 15 && !s.act && s.p[1] < b.base) climb.gapTicks++;
      if (climb.switchTick === null && s.act && s.act.id === b.id) climb.switchTick = i;
      if (i > 150 && Math.abs(s.p[1] - b.base) < 0.03 && s.speed < 0.1) climb.stuckAtUpperBottom = true;
      if (i % 30 === 0 || (s.act && s.act.id === b.id && i - climb.switchTick < 3)) climb.samples.push({ i, along: +(s.p[1] - a.base).toFixed(3), act: s.act && s.act.id, alongLadder: s.act && +s.act.along.toFixed(3), vy: +s.v[1].toFixed(3), g: s.g });
      if (s.p[1] > a.base + 5.65 && !s.act) break; // climbed out beyond upper ladder
    }
    resetKeys(); out.climb = r6(climb);

    // C. Brief pure-up jolt mid-ladder: peak one tick, then exponential
    // molasses decay (factor exp(-viscosity*dt) each tick) and zero-g hover.
    place(1.5, 0.65); isl.setYaw(0); isl.setPitch(0.9); isl.tick(dt); // settle latch without pressing Space
    keys.Space = true; isl.tick(dt); keys.Space = false;
    const brief = { ticks: [snap()] };
    for (let i = 1; i <= 24; i++) { isl.tick(dt); brief.ticks.push(snap()); }
    out.brief = r6(brief);

    // D. Same pure-up Space jolt started close enough to the top to leave the
    // zone after being dragged: exit keeps exactly its residual boundary velocity.
    place((b.base - a.base) + b.height - 0.35, 0.65); isl.setYaw(Math.PI); isl.setPitch(1.2); isl.tick(dt); // upper ladder top; looking toward wall/up must not tilt plain Space
    keys.Space = true; isl.tick(dt); keys.Space = false;
    const exitJ = { ticks: [snap()], exitIndex: null };
    for (let i = 1; i <= 45; i++) {
      isl.tick(dt); const s = snap(); exitJ.ticks.push(s);
      if (exitJ.exitIndex === null && !s.act) { exitJ.exitIndex = i; isl.tick(dt); exitJ.after = snap(); break; }
    }
    resetKeys(); out.exitJ = r6(exitJ);

    // E. W + Space looking level toward the wall is a brief jolt in that
    // facing direction, not an up kick; it decays hard inside the molasses.
    place(1.5, 0.65); isl.setYaw(Math.PI / 2); isl.setPitch(0); isl.tick(dt);
    keys.KeyW = true; keys.Space = true; isl.tick(dt); keys.Space = false; keys.KeyW = false;
    const forward = { ticks: [snap()] };
    for (let i = 1; i <= 16; i++) { isl.tick(dt); forward.ticks.push(snap()); }
    resetKeys(); out.forward = r6(forward);

    // F. A jump from just below the upper ladder's zone reaches/crosses into
    // upper ownership quickly and cannot stall on its bottom edge.
    place(a.height - 0.2, 0.65); isl.setYaw(0); isl.setPitch(0); isl.tick(dt);
    keys.Space = true; isl.tick(dt); keys.Space = false;
    const seamJump = { ticks: [snap()], crossedAt: null, maxAlong: -Infinity };
    for (let i = 1; i <= 30; i++) {
      isl.tick(dt); const s = snap(); seamJump.ticks.push(s);
      const along = s.p[1] - a.base; seamJump.maxAlong = Math.max(seamJump.maxAlong, along);
      if (seamJump.crossedAt === null && s.act && s.act.id === b.id) seamJump.crossedAt = i;
    }
    resetKeys(); out.seamJump = r6(seamJump);

    // Leave a known clean hover for any later inspector.
    place(1.5, 0.65); isl.tick(dt);
    return out;
  });

  // ---------- checks for stacked continuity ----------
  check('the movement zone is continuous across every 5 mm sample of both stacked ladders and the upper ladder owns the overlap/seam (no lower-ladder pin)',
    result.coverage.gap === 0 && result.coverage.wrong === 0 && result.coverage.lowerSamples > 10 && result.coverage.upperSamples > 100 && result.coverage.lower.every((x) => x.id === a.id) && result.coverage.atSeam && result.coverage.atSeam.id === b.id,
    { cfg: setup.cfg, coverage: { gap: result.coverage.gap, wrong: result.coverage.wrong, lowerSamples: result.coverage.lowerSamples, upperSamples: result.coverage.upperSamples, lower: result.coverage.lower, atSeam: result.coverage.atSeam } });
  check('ordinary WASD-only molasses climb flows from the bottom of the lower ladder through the seam and upper ladder to above its top without a gap or stall at the underside',
    result.climb.switchTick !== null && result.climb.gapTicks === 0 && result.climb.stuckAtUpperBottom === false && result.climb.maxY > b.top + 0.001 && result.climb.samples.some((s) => s.act === b.id),
    { switchTick: result.climb.switchTick, gapTicks: result.climb.gapTicks, stuckAtUpperBottom: result.climb.stuckAtUpperBottom, maxAlong: +(result.climb.maxY - a.base).toFixed(3), upperTop: +(b.top - a.base).toFixed(3), samples: result.climb.samples.slice(0, 18) });
  check('a fresh Space jolt just below the upper ladder crosses into upper-ladder ownership without sticking on its bottom side, then is damped in mid-zone',
    result.seamJump.crossedAt !== null && result.seamJump.crossedAt <= 10 && result.seamJump.maxAlong > a.height - 0.1 && result.seamJump.ticks[result.seamJump.ticks.length - 1].speed < 0.15 && result.seamJump.ticks[result.seamJump.ticks.length - 1].act && result.seamJump.ticks[result.seamJump.ticks.length - 1].act.id === b.id,
    { crossedAt: result.seamJump.crossedAt, maxAlong: +result.seamJump.maxAlong.toFixed(3), last: result.seamJump.ticks[result.seamJump.ticks.length - 1], first: result.seamJump.ticks.slice(0, 6) });

  // ---------- checks for quick/brief jolt physics ----------
  const bt = result.brief.ticks, v0 = 7.5, decay = Math.exp(-result.cfg.viscosity / 60);
  check('Space alone mid-ladder peaks at exactly 7.5 m/s pure upward for the fresh jolt, then loses ~21% of speed on the very next frame and keeps decaying rapidly',
    near(bt[0].v[0], 0, 1e-9) && near(bt[0].v[2], 0, 1e-9) && near(bt[0].v[1], v0, 1e-9) && bt[0].launch === true && bt[1].v[1] < v0 * decay + 0.001 && bt[1].v[1] > v0 * decay - 0.001 && bt[3].v[1] < bt[1].v[1] * decay + 0.002 && bt[5].v[1] < 2.6 && bt[10].v[1] < 0.78 && bt[24].speed < 0.05,
    { decayPer60HzFrame: +decay.toFixed(6), firstSpeeds: bt.slice(0, 8).map((s) => +s.v[1].toFixed(4)), at10: +bt[10].v[1].toFixed(4), at24: +bt[24].speed.toFixed(6) });

  const e = result.exitJ, et = e.ticks, exit = e.exitIndex !== null ? et[e.exitIndex] : null, prev = e.exitIndex ? et[e.exitIndex - 1] : null, next = e.after || null;
  const expectedExitVy = v0 * Math.pow(decay, Math.max(0, e.exitIndex));
  check('Space close to the top receives the same brief jolt while still inside the zone; molasses drag reduces its speed on every in-zone frame before it exits',
    near(et[0].v[1], v0, 1e-9) && e.exitIndex !== null && e.exitIndex >= 3 && et.slice(1, e.exitIndex).every((s, i) => s.act && s.v[1] < et[i].v[1] && s.v[1] > 0) && prev && prev.act && prev.v[1] > 0.2 && prev.v[1] < v0,
    { exitIndex: e.exitIndex, inZoneVelocities: et.slice(0, (e.exitIndex || 0) + 1).map((s) => +s.v[1].toFixed(4)), expectedExitVy: +expectedExitVy.toFixed(4), exitAlong: exit ? +(exit.p[1] - a.base).toFixed(4) : null });

  check('leaving the ladder with that residual jolt velocity carries the exact same vector into normal gravity on the next tick (no boost, no extra drag)',
    exit && !exit.act && near(exit.v[1], expectedExitVy, 0.06) && exit.v[1] > 0.2 && exit.v[1] < 4 && next && near(next.v[0], exit.v[0], 1e-9) && near(next.v[2], exit.v[2], 1e-9) && near(next.v[1], exit.v[1] - 25 / 60, 0.06) && next.act === null,
    { exit: exit && { v: exit.v, speed: exit.speed, p: exit.p, launch: exit.launch }, expectedBeforeGravity: +expectedExitVy.toFixed(4), nextNormal: next && { v: next.v, g: next.g } });

  const ft = result.forward.ticks;
  check('W+Space looking level is a brief pure-forward jolt at 7.5 m/s (no upward component) that is immediately damped by the ladder molasses, not sustained high speed',
    near(ft[0].v[0], -v0, 1e-9) && near(ft[0].v[1], 0, 1e-9) && near(ft[0].v[2], 0, 1e-9) && ft[0].launch === true && ft[1].act && ft[1].v[0] > -v0 * decay - 0.002 && ft[1].v[0] < -v0 * decay + 0.002 && near(ft[1].v[1], 0, 1e-9) && ft[4].speed < 3.1 && ft[8].speed < 1.35 && ft[16].speed < 1.15,
    { first: ft[0].v, after1: ft[1].v, after4: ft[4].speed, after8: ft[8].speed, after16: ft[16].speed });

  check('no page errors occurred', errs.length === 0, errs.slice(0, 3));
  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
