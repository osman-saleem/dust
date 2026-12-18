// task3_walk.js — todo.txt task 3: "walking on top of floor building pieces;
// not able to move freely around like I am with foundations".
//
// Two distinct bugs make floor pieces block walking that foundations allow:
//   A) invisible wall — a wall collider entirely below the feet used to stay
//      active (strict > gate) when a floor slab top sits flush with the wall
//      top (slab over a walled foundation), shoving the player sideways.
//   B) fabricated cliff — the terrain climb rule samples +-2 m around the
//      feet; on an elevated slab that straddles the slab edge onto terrain
//      metres below, fabricating an unwalkable gradient that cancels the
//      walking velocity near the edge. Foundations (FOUND_RISE = 0.3 m up)
//      never trip it; floors (WALL_H up) do.
//
// One scene holds every surface under test:
//   S1 foundation top alone ((-20,0))            — the free baseline
//   S2 floor slab on the walled foundation (0,0) — bug A: slab top flush
//      with wall top; walking the slab crosses the wall's edge band with
//      feet exactly at the box top.
//   S3 same wall on a bare foundation ((-24,0))  — the band blocks at
//      mid-body height: intended wall behaviour, must stay blocked.
//   S4 seam of two adjacent free slabs           — walking across it.
//   S5 a free slab alone, four directions        — bug B: flat slab surface
//      must stay walkable toward every edge, including the side whose
//      +-2 m sample lands on terrain below.
//
// Thresholds: a 300 ms hold covers ~1.37 m at WALK_SPEED minus the ~0.1 m
// accel ramp, so "free" is > 1.0 m of travel. Walking into a wall band
// stalls at PLAYER_RADIUS short of it (~0.8 m), so "blocked" is < 1.0 m.
//
// The free-slab pair is chosen empirically: place it, walk both test
// directions, keep it only if both come out free, else tear it down and try
// the next spot. Terrain is seed-deterministic; if nothing validates, fall
// back to (30,30) — a scenery-free slab pair on a cliff plateau used to
// reproduce bug B — and say so.
//
// Run: node dbg/task3_walk.js   (needs the static server on :8021)
const puppeteer = require('./virtual_input');

const URL = 'http://localhost:8021/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    headless: 'shell',
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 900, height: 620 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 30000 });
  await sleep(300);

  const walk = async (x, z, yaw, key, ms) => {
    const r = await page.evaluate(async (a) => {
      const isl = window.__island;
      const hold = (res) => new Promise((r2) => setTimeout(r2, res));
      isl.warp(a.x, a.z);
      isl.setYaw(a.yaw);
      isl.player.vel.x = 0; isl.player.vel.z = 0;
      const sy = isl.player.pos.y, sx = isl.player.pos.x, sz = isl.player.pos.z;
      isl.keys[a.key] = true;
      await hold(a.ms);
      isl.keys[a.key] = false;
      await hold(120);
      return { dist: +Math.hypot(isl.player.pos.x - sx, isl.player.pos.z - sz).toFixed(3),
        dy: +(isl.player.pos.y - sy).toFixed(3), onGround: isl.onGround };
    }, { x, z, yaw, key, ms });
    return r;
  };

  const setup = await page.evaluate(async () => {
    const isl = window.__island;
    const B = isl.build;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const res = {};
    B.clearAll();
    B.enterBuild();
    const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    res.found = f.ok === true;
    const w = B.placeAt('wall', { type: 'wall', fid: f.piece.id, e: 0 });
    res.wall = w.ok === true;
    res.wallMid = w.ok ? w.piece.d.mid : null;
    const fl = B.placeAt('floor_sq', { type: 'floor_sq', fid: f.piece.id });
    res.floor = fl.ok === true;
    res.slabTop = fl.ok ? fl.piece.d.top : null;
    res.wallTop = w.ok ? w.piece.d.top : null;
    // Free slabs must sit on scenery-free ground; the island's trees are
    // scattered, so pick the pair empirically (walk both test directions,
    // keep only if free), else fall back to the known cliff-plateau spot.
    const hold = (res) => new Promise((r) => setTimeout(r, res));
    const probeWalk = async (x, z, yaw) => {
      isl.warp(x, z);
      isl.setYaw(yaw);
      isl.player.vel.x = 0; isl.player.vel.z = 0;
      const sx = isl.player.pos.x, sz = isl.player.pos.z;
      isl.keys['KeyW'] = true;
      await hold(300);
      isl.keys['KeyW'] = false;
      await hold(120);
      return Math.hypot(isl.player.pos.x - sx, isl.player.pos.z - sz);
    };
    const tryPair = async (x, z) => {
      const g1 = B.placeAt('floor_sq', { type: 'floor_sq', x, z, yaw: 0 });
      const g2 = B.placeAt('floor_sq', { type: 'floor_sq', x: x + 3, z, yaw: 0 });
      if (!g1.ok || !g2.ok) return null;
      const d1 = await probeWalk(x + 3, z, Math.PI / 2); // -X across the seam
      const d2 = await probeWalk(x + 3, z, 0);           // -Z within the slab
      if (d1 > 1 && d2 > 1) return { x, z, validated: true };
      B.removePieceById(g1.piece.id);
      B.removePieceById(g2.piece.id);
      return null;
    };
    let pair = null;
    for (let x = 24; x <= 60 && !pair; x += 3)
      for (let z = 24; z <= 60 && !pair; z += 3) {
        pair = await tryPair(x, z);
      }
    res.seamValidated = pair !== null;
    if (!pair) {
      const fixed = await tryPair(30, 30);
      pair = fixed ? { x: 30, z: 30, validated: false } : null;
    }
    res.seam = pair !== null;
    res.seamAt = pair ? [pair.x, pair.z] : null;
    const fb = B.placeAt('foundation_sq', { type: 'foundation_sq', x: -20, z: 0, yaw: 0 });
    const fw = B.placeAt('foundation_sq', { type: 'foundation_sq', x: -24, z: 0, yaw: 0 });
    const fw2 = B.placeAt('wall', { type: 'wall', fid: fw.piece.id, e: 0 });
    res.bare = fb.ok === true && fw.ok === true && fw2.ok === true;
    res.bareMid = fw2.ok ? fw2.piece.d.mid : null;
    B.exitBuild();
    await sleep(200);
    return res;
  });
  console.log(`setup: found=${setup.found} wall=${setup.wall} floor=${setup.floor} bare=${setup.bare} seam=${setup.seam} (validated=${setup.seamValidated})`);
  console.log(`  slabTop=${setup.slabTop && setup.slabTop.toFixed(2)} wallTop=${setup.wallTop && setup.wallTop.toFixed(2)} flush=${setup.slabTop !== null && Math.abs(setup.slabTop - setup.wallTop) < 1e-6}`);
  if (setup.seamAt) console.log(`  seam pair at ${JSON.stringify(setup.seamAt)}`);

  const results = [];
  const note = (name, r, expect) => {
    const ok = expect === 'free' ? (r.dist > 1.0 && Math.abs(r.dy) < 0.6 && r.onGround)
      : r.dist < 1.0;
    results.push({ name, ...r, expect, ok });
    console.log(`  ${name}: dist=${r.dist.toFixed(2)} dy=${r.dy.toFixed(2)} onGround=${r.onGround} expect=${expect} ${ok ? 'OK' : 'BAD'}`);
  };

  // S1 — bare foundation top: the free baseline in all four directions.
  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2])
    note('S1 foundation bare yaw' + yaw.toFixed(1), await walk(-20, 0, yaw, 'KeyW', 300), 'free');

  // S2 — slab on the walled foundation: aim straight at the wall band mid
  // (feet end up flush with the band top), then the three side directions.
  const toward = Math.atan2(-setup.wallMid[0], -setup.wallMid[1]);
  note('S2 slab over wall band', await walk(0, 0, toward, 'KeyW', 300), 'free');
  for (const yaw of [Math.PI / 2, Math.PI, -Math.PI / 2])
    note('S2 slab side yaw' + yaw.toFixed(1), await walk(0, 0, yaw, 'KeyW', 300), 'free');

  // S3 — same wall on a bare foundation: the band blocks at mid-body height.
  // The walker starts at (-24, 0), so the facing yaw aims from there.
  const towardBare = Math.atan2(-(setup.bareMid[0] + 24), -setup.bareMid[1]);
  note('S3 foundation band (blocked)', await walk(-24, 0, towardBare, 'KeyW', 300), 'blocked');

  // S4/S5 — free slabs. Without a pair there is nothing to test: fail loudly
  // rather than silently probing the cabin platform.
  if (!setup.seam) {
    results.push({ name: 'S4 slab seam', dist: 0, dy: 0, onGround: false, expect: 'free', ok: false });
    results.push({ name: 'S5 free slab (no pair placed)', dist: 0, dy: 0, onGround: false, expect: 'free', ok: false });
    console.log('  S4/S5: BAD — no scenery-free slab pair could be placed');
  } else {
    const [sx, sz] = setup.seamAt;
    // S4 — across the seam of the two adjacent slabs (+X travel from the seam).
    note('S4 slab seam', await walk(sx + 1.5, sz, -Math.PI / 2, 'KeyW', 300), 'free');
    // S5 — the free slab alone, free in all four directions (a 300 ms hold
    // stays inside the 3 m slab from its centre in every direction).
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2])
      note('S5 free slab yaw' + yaw.toFixed(1), await walk(sx + 3, sz, yaw, 'KeyW', 300), 'free');
  }

  console.log(errs.length ? 'PAGE ERRORS: ' + errs.join(' | ') : 'no page errors');
  const bad = results.filter((r) => !r.ok);
  if (bad.length) {
    console.log('TASK3 WALK TESTS FAIL\n' + bad.map((r) => `  ${r.name} dist=${r.dist.toFixed(2)} expect=${r.expect}`).join('\n'));
    process.exit(1);
  }
  console.log(`TASK3 WALK TESTS PASS (${results.length} checks)`);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });