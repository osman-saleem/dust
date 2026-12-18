// Task 7 probe: rocks and fallen logs behave like terrain to stand on.
//   * a body dropped onto a rendered rock/log top lands and stays (no slide,
//     no frame-to-frame jitter), including a steep rock facet;
//   * jumping while resting on the top goes airborne and lands back on it;
//   * on a gentle rock surface walking downhill works normally;
//   * on a steep rock surface, grounded uphill input is blocked exactly like
//     terrain steeper than MAX_CLIMB (no sliding down under idle gravity).
// Run: node dbg/task7_object_surfaces.js   (expects http://localhost:8021 serving)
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
  await page.waitForFunction('window.__island && window.__island.terrain', { timeout: 60000 });

  const r = await page.evaluate(async () => {
    const isl = window.__island;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const round = (v) => +v.toFixed(4);
    const out = { samples: {}, rockFlat: {}, rockSteep: {}, log: {}, walk: {} };

    // Same vertical triangle scan as the game's topSurfaceAt; used here only
    // to pick representative accessible surface points and read their gradient.
    function topSurfaceAt(tris, x, z) {
      let bestY = -Infinity, bestGx = 0, bestGz = 0;
      for (let i = 0; i < tris.length; i += 9) {
        const x1 = tris[i], y1 = tris[i + 1], z1 = tris[i + 2];
        const x2 = tris[i + 3], y2 = tris[i + 4], z2 = tris[i + 5];
        const x3 = tris[i + 6], y3 = tris[i + 7], z3 = tris[i + 8];
        const e1x = x2 - x1, e1z = z2 - z1, e2x = x3 - x1, e2z = z3 - z1;
        const det = e1x * e2z - e2x * e1z;
        if (Math.abs(det) < 1e-10) continue;
        const px = x - x1, pz = z - z1;
        const u = (px * e2z - e2x * pz) / det;
        const v = (e1x * pz - px * e1z) / det;
        if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
        const y = y1 + u * (y2 - y1) + v * (y3 - y1);
        if (y <= bestY) continue;
        bestY = y;
        const e1y = y2 - y1, e2y = y3 - y1;
        const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
        bestGx = -nx / ny; bestGz = -nz / ny;
      }
      return bestY > -Infinity ? { y: bestY, gx: bestGx, gz: bestGz } : null;
    }
    function surfaceAt(x, z) {
      let best = null;
      for (const c of isl.colliders) {
        if (!c.tris) continue;
        if (c.t === 2 && (!c.alive || c.tag !== 'log')) continue;
        if (c.t !== 2 && c.t !== 3) continue;
        const s = topSurfaceAt(c.tris, x, z);
        if (s && (!best || s.y > best.y)) best = s;
      }
      return best;
    }

    // Pick real facet centroids rather than inventing coordinates.
    let rockFlat = null, rockSteep = null, logBest = null;
    for (const c of isl.colliders) {
      if (c.t !== 3 || !c.tris) continue;
      const t = c.tris;
      for (let i = 0; i < t.length; i += 9) {
        const x = (t[i] + t[i + 3] + t[i + 6]) / 3, z = (t[i + 2] + t[i + 5] + t[i + 8]) / 3;
        const s = topSurfaceAt(t, x, z);
        if (!s) continue;
        const ter = isl.sampleTerrain(x, z), rise = s.y - ter, g = Math.hypot(s.gx, s.gz);
        if (!rockFlat && rise > 0.6 && rise < 1.0 && g < 0.5) rockFlat = { x, z, y: s.y, ter, gx: s.gx, gz: s.gz, g, rise };
        if (!rockSteep && rise > 0.6 && rise < 1.3 && g > 1.4 && g < 3.5) rockSteep = { x, z, y: s.y, ter, gx: s.gx, gz: s.gz, g, rise };
      }
    }
    for (const c of isl.colliders) {
      if (c.t !== 2 || c.tag !== 'log' || !c.alive || !c.tris) continue;
      const t = c.tris;
      for (let i = 0; i < t.length; i += 9) {
        const x = (t[i] + t[i + 3] + t[i + 6]) / 3, z = (t[i + 2] + t[i + 5] + t[i + 8]) / 3;
        const s = topSurfaceAt(t, x, z);
        if (!s) continue;
        const ter = isl.sampleTerrain(x, z), rise = s.y - ter, g = Math.hypot(s.gx, s.gz);
        if (rise > 0.6 && rise < 1.45 && g < 1.5 && (!logBest || g < logBest.g)) logBest = { x, z, y: s.y, ter, gx: s.gx, gz: s.gz, g, rise, logIndex: c.idx };
      }
    }
    const brief = (s) => s ? { x: round(s.x), z: round(s.z), y: round(s.y), terrain: round(s.ter), rise: round(s.rise), gradient: round(s.g), gx: round(s.gx), gz: round(s.gz) } : null;
    out.samples = { rockFlat: brief(rockFlat), rockSteep: brief(rockSteep), log: brief(logBest) };
    if (!rockFlat || !rockSteep || !logBest) return { ...out, error: 'could not find representative surfaces' };

    const K = isl.keys;
    const clear = () => { for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space']) K[k] = false; };
    clear();
    isl.inventory.setLocked(true);

    const settleOn = async (sample, dropHeight) => {
      clear();
      // Warp only supplies the internal grounded flag; immediately move the
      // feet above the chosen rendered surface so gravity does the landing.
      isl.warp(sample.x, sample.z);
      const groundAtXZ = isl.player.pos.y;
      isl.player.pos.set(sample.x, sample.y + dropHeight, sample.z);
      isl.player.vel.set(0, 0, 0);
      let left = false, landed = false;
      const t0 = performance.now();
      while (performance.now() - t0 < 2600) {
        if (!isl.onGround) left = true;
        if (left && isl.onGround) { landed = true; break; }
        await sleep(2);
      }
      return { groundAtXZ: round(groundAtXZ), left, landed, ms: Math.round(performance.now() - t0) };
    };

    const observeRest = async (sample, ms) => {
      const x0 = isl.player.pos.x, z0 = isl.player.pos.z;
      let maxDrift = 0, minY = Infinity, maxY = -Infinity, allGrounded = true;
      const t0 = performance.now();
      while (performance.now() - t0 < ms) {
        const p = isl.player.pos;
        maxDrift = Math.max(maxDrift, Math.hypot(p.x - x0, p.z - z0));
        minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
        if (!isl.onGround) allGrounded = false;
        await sleep(4);
      }
      return {
        landedY: round(isl.player.pos.y), landedX: round(isl.player.pos.x), landedZ: round(isl.player.pos.z),
        yError: round(isl.player.pos.y - sample.y), restDrift: round(maxDrift),
        yJitter: round(maxY - minY), grounded: allGrounded, onGroundNow: isl.onGround,
      };
    };

    const testSurface = async (sample, dropHeight) => {
      const drop = await settleOn(sample, dropHeight);
      const rest1 = await observeRest(sample, 700);
      // Jump straight up from the rest position and land again.
      let sawAir = false, maxY = -Infinity;
      K['Space'] = true;
      const t0 = performance.now();
      while (isl.onGround && performance.now() - t0 < 800) await sleep(2);
      K['Space'] = false;
      if (!isl.onGround) sawAir = true;
      const airStart = { x: isl.player.pos.x, z: isl.player.pos.z };
      const t1 = performance.now();
      while (performance.now() - t1 < 2600) {
        maxY = Math.max(maxY, isl.player.pos.y);
        if (sawAir && isl.onGround) break;
        await sleep(2);
      }
      const rest2 = await observeRest(sample, 550);
      return {
        drop, rest1, jumped: sawAir, maxJumpHeight: round(maxY - rest1.landedY),
        jumpDrift: round(Math.hypot(isl.player.pos.x - airStart.x, isl.player.pos.z - airStart.z)),
        rest2,
      };
    };

    out.rockFlat = await testSurface(rockFlat, 0.9);
    out.rockSteep = await testSurface(rockSteep, 0.9);
    out.log = await testSurface(logBest, 0.9);
    // Walking tests start again from a fresh stable landing on the given top.
    const walk = async (sample, yaw, ms) => {
      const drop = await settleOn(sample, 0.9);
      await sleep(260); // velocity is zero; let landing settle
      isl.setYaw(yaw);
      await sleep(60);
      const p0 = { x: isl.player.pos.x, y: isl.player.pos.y, z: isl.player.pos.z };
      let maxSpeed = 0;
      K['KeyW'] = true;
      const t0 = performance.now();
      while (performance.now() - t0 < ms) {
        maxSpeed = Math.max(maxSpeed, Math.hypot(isl.player.vel.x, isl.player.vel.z));
        await sleep(4);
      }
      K['KeyW'] = false;
      await sleep(180);
      const dx = isl.player.pos.x - p0.x, dz = isl.player.pos.z - p0.z;
      return { drop, dx: round(dx), dz: round(dz), distance: round(Math.hypot(dx, dz)), moved: round(dx * -Math.sin(yaw) + dz * -Math.cos(yaw)), y0: round(p0.y), y1: round(isl.player.pos.y), groundedEnd: isl.onGround, maxSpeed: round(maxSpeed) };
    };
    const gFlat = Math.hypot(rockFlat.gx, rockFlat.gz);
    const gSteep = Math.hypot(rockSteep.gx, rockSteep.gz);
    // yaw for walking along +gradient (uphill): forward=(-sin,-cos)=g/|g|.
    out.walk.rockGentleDownhill = await walk(rockFlat, Math.atan2(rockFlat.gx / gFlat, rockFlat.gz / gFlat), 320);
    out.walk.rockSteepUphill = await walk(rockSteep, Math.atan2(-rockSteep.gx / gSteep, -rockSteep.gz / gSteep), 600);
    // Project the steep test displacement onto the uphill direction.
    const upx = rockSteep.gx / gSteep, upz = rockSteep.gz / gSteep;
    out.walk.rockSteepUphill.uphillProgress = round(out.walk.rockSteepUphill.dx * upx + out.walk.rockSteepUphill.dz * upz);

    clear();
    return out;
  });

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  const checks = [];
  checks.push(['found rendered-surface samples: gentle rock facet, steep rock facet, gentle log top', r.samples && r.samples.rockFlat && r.samples.rockSteep && r.samples.log]);
  if (r.samples && r.samples.rockFlat) {
    const near = (a, b, tol) => typeof a === 'number' && Math.abs(a - b) <= tol;
    for (const [key, label] of [['rockFlat', 'gentle rock'], ['rockSteep', 'steep rock'], ['log', 'fallen log']]) {
      const s = r.samples[key], v = r[key];
      checks.push([`${label}: feet fell from above, landed, and stayed grounded`, v.drop.left && v.drop.landed && v.rest1.grounded && v.rest1.onGroundNow]);
      checks.push([`${label}: landed at the rendered top height`, near(v.rest1.yError, 0, 0.003)]);
      checks.push([`${label}: idle body does not slide off after landing`, v.rest1.restDrift < 0.002]);
      checks.push([`${label}: idle height is steady with no jitter`, v.rest1.yJitter < 0.003]);
      checks.push([`${label}: Space jumps from the top and lands back on it`, v.jumped && v.maxJumpHeight > 1.2 && v.maxJumpHeight < 1.8 && near(v.rest2.yError, 0, 0.003)]);
      checks.push([`${label}: second landing stays put too`, v.rest2.grounded && v.rest2.restDrift < 0.002 && v.rest2.yJitter < 0.003]);
    }
    const W = r.walk;
    checks.push(['gentle rock top: walking is free and not blocked by a fake cliff', W.rockGentleDownhill.distance > 0.3 && W.rockGentleDownhill.groundedEnd]);
    checks.push(['steep rock top: grounded uphill input is blocked like steep terrain (uphill progress tiny)', W.rockSteepUphill.uphillProgress < 0.12 && W.rockSteepUphill.uphillProgress > -0.02]);
    checks.push(['steep rock top: blocked walker stays grounded, not sliding off', W.rockSteepUphill.groundedEnd === true && Math.abs(W.rockSteepUphill.y1 - r.samples.rockSteep.y) < 0.15]);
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
