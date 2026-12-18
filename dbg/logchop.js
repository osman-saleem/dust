// Verifies the fallen-log system: 10 axe swings grind a log away, every hit
// leaves a cut-mark decal and deposits one wood into the inventory, the log
// shrinks out of existence, and its collider stops blocking the player.
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const OUT = 'C:\\Users\\Osman\\Documents\\deepseek-harness\\default-workspace\\qwen4-local\\test_qwen_proj\\dbg';

let failures = 0;
function check(name, cond) {
  console.log((cond ? 'PASS' : 'FAIL') + '  ' + name);
  if (!cond) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__island && window.__island.logCount', { timeout: 30000 });
  await sleep(300);

  // Headless has no pointer lock; pretend we are locked so swings register.
  await page.evaluate(() => window.__island.inventory.setLocked(true));

  // ---- Pick the fattest log with clear ground around it ----
  const target = await page.evaluate(() => {
    const isl = window.__island;
    const logs = isl.colliders.filter((c) => c.tag === 'log');
    if (!logs.length) return null;
    logs.sort((a, b) => (b.r0 + b.r1) - (a.r0 + a.r1));
    for (const L of logs) {
      const maxR = Math.max(L.r0, L.r1) + 0.6;
      const clear =
        !isl.colliders.some((c) => c !== L && c.t === 2 &&
          Math.hypot(c.x - L.x, c.z - L.z) < L.hl + maxR + 8) &&
        !isl.trees.some((t) => t.state === 'alive' &&
          Math.hypot(t.base.x - L.x, t.base.z - L.z) < maxR + 8);
      if (clear) {
        return {
          idx: L.idx, health: L.health, rMid: (L.r0 + L.r1) / 2,
          stand: { x: L.x + maxR + 0.7, z: L.z },
          aim: { x: L.x, y: L.seat + 0.1, z: L.z },
        };
      }
    }
    return null;
  });
  check('found an isolated fallen log', !!target);
  check('log starts at 10 health', target && target.health === 10);
  if (!target) { await browser.close(); process.exit(1); }

  // ---- Pre-check: while alive, the log's footprint blocks the player ----
  await page.evaluate((t) => window.__island.warp(t.aim.x, t.aim.z), target);
  await sleep(400);
  let s = await page.evaluate((idx) => {
    const isl = window.__island;
    const L = isl.colliders.find((c) => c.tag === 'log' && c.idx === idx);
    const p = isl.player.pos;
    const dx = p.x - L.x, dz = p.z - L.z;
    let u = dx * L.hx + dz * L.hz;
    u = Math.max(-L.hl, Math.min(L.hl, u));
    return Math.hypot(p.x - (L.x + L.hx * u), p.z - (L.z + L.hz * u));
  }, target.idx);
  check('alive log blocks the player (pushed off its axis)', s > target.rMid * 0.9);

  // ---- Stand where we can see the trunk, then aim at it ----
  await page.evaluate((t) => window.__island.warp(t.stand.x, t.stand.z), target);
  await sleep(250);
  await page.evaluate((t) => {
    const isl = window.__island;
    const eye = isl.camera.position;
    const dx = t.aim.x - eye.x, dy = t.aim.y - eye.y, dz = t.aim.z - eye.z;
    isl.setYaw(Math.atan2(-dx, -dz));
    isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
  }, target);
  await sleep(150);

  const vm = await page.evaluate(() => window.__island.vm);
  check('axe viewmodel is equipped', vm === 'axe');

  // A swing that lands while another is still active is ignored by the game,
  // so always wait for the previous swing to finish before starting the next.
  async function doSwing(expectHealth) {
    await page.waitForFunction(() => !window.__island.swinging, { timeout: 6000, polling: 50 });
    await page.evaluate(() => window.__island.swing());
    await page.waitForFunction(
      ([idx, h]) => {
        const c = window.__island.colliders.find((x) => x.tag === 'log' && x.idx === idx);
        return c && c.health <= h;
      },
      { timeout: 8000, polling: 50 }, [target.idx, expectHealth]
    ).catch(() => {});
  }

  // ---- One swing: chip health, place a decal, gain one wood ----
  await doSwing(9);
  s = await page.evaluate((idx) => {
    const isl = window.__island;
    const c = isl.colliders.find((x) => x.tag === 'log' && x.idx === idx);
    const wood = isl.inventory.slots.filter((x) => x && x.id === 'wood');
    return {
      health: c.health,
      decals: c.decals.length,
      decalInScene: c.decals.every((m) => m.parent === isl.scene),
      woodSlots: wood.length,
      woodCount: wood.length ? wood[0].count : 0,
    };
  }, target.idx);
  check('first swing chips 1 health', s.health === 9);
  check('a cut-mark decal was placed on the log', s.decals === 1);
  check('decal mesh is in the scene', s.decalInScene);
  check('one wood entered the inventory', s.woodSlots === 1 && s.woodCount === 1);
  await page.screenshot({ path: OUT + '\\loghit.png' });

  // ---- The remaining 9 swings ----
  for (let i = 1; i < 10; i++) {
    await doSwing(10 - 1 - i);
  }

  // ---- Log is destroyed ----
  s = await page.evaluate((idx) => {
    const isl = window.__island;
    const c = isl.colliders.find((x) => x.tag === 'log' && x.idx === idx);
    const wood = isl.inventory.slots.filter((x) => x && x.id === 'wood');
    return { health: c.health, alive: c.alive, woodCount: wood.length ? wood[0].count : 0 };
  }, target.idx);
  check('10 swings destroyed the log', s.health === 0 && s.alive === false);
  check('wood stack totals 10', s.woodCount === 10);

  // ---- It shrinks out of existence ----
  await sleep(1200);
  s = await page.evaluate((idx) => {
    const isl = window.__island;
    const c = isl.colliders.find((x) => x.tag === 'log' && x.idx === idx);
    let mesh = null;
    isl.scene.traverse((o) => {
      if (o.isInstancedMesh && o.count === isl.logCount &&
          o.geometry.parameters.radiusTop === 0.34 && o.geometry.parameters.height === 1) mesh = o;
    });
    const el = mesh ? mesh.instanceMatrix.array : null;
    const o = idx * 16;
    return {
      meshFound: !!mesh,
      zeroed: el && Math.abs(el[o]) < 1e-9 && Math.abs(el[o + 5]) < 1e-9 &&
        Math.abs(el[o + 10]) < 1e-9 && Math.abs(el[o + 3]) < 1e-9,
      decals: c.decals.length,
      decalsInScene: c.decals.length === 0,
    };
  }, target.idx);
  check('log mesh instance zeroed out', s.meshFound && s.zeroed);
  check('cut-mark decal meshes cleaned up', s.decals === 0 && s.decalsInScene);
  await page.screenshot({ path: OUT + '\\loggone.png' });

  // ---- Dead log is walk-through: warping onto its centre no longer pushes ----
  await page.evaluate((t) => window.__island.warp(t.aim.x, t.aim.z), target);
  await sleep(400);
  s = await page.evaluate((idx) => {
    const isl = window.__island;
    const L = isl.colliders.find((c) => c.tag === 'log' && c.idx === idx);
    const p = isl.player.pos;
    const dx = p.x - L.x, dz = p.z - L.z;
    let u = dx * L.hx + dz * L.hz;
    u = Math.max(-L.hl, Math.min(L.hl, u));
    return Math.hypot(p.x - (L.x + L.hx * u), p.z - (L.z + L.hz * u));
  }, target.idx);
  check('dead log no longer blocks the player', s < 1.0);

  // ---- Another log is still fully functional ----
  s = await page.evaluate((idx) => {
    const isl = window.__island;
    const c = isl.colliders.find((x) => x.tag === 'log' && x.idx !== idx && x.alive);
    return c ? { health: c.health, decals: c.decals.length } : null;
  }, target.idx);
  check('other logs untouched', !!s && s.health === 10 && s.decals === 0);

  check('no page errors', errors.length === 0);
  if (errors.length) console.log(errors.join('\n'));

  await browser.close();
  console.log(failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED');
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });