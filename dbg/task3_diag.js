// task3_diag.js — instrumented reproduction of the S5 "free slab -Z" failure.
// Prints the seam pair location, everything around the walker (colliders,
// floor regions, terrain gradient), and position samples during the walk.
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
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 30000 });
  await sleep(300);

  const setup = await page.evaluate(async () => {
    const isl = window.__island;
    const B = isl.build;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const hold = (r) => new Promise((r2) => setTimeout(r2, r));
    const res = {};
    B.clearAll();
    B.enterBuild();
    const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const w = B.placeAt('wall', { type: 'wall', fid: f.piece.id, e: 0 });
    const fl = B.placeAt('floor_sq', { type: 'floor_sq', fid: f.piece.id });
    const probeWalk = async (x, z, yaw) => {
      isl.warp(x, z);
      isl.setYaw(yaw);
      isl.player.vel.x = 0; isl.player.vel.z = 0;
      const sx = isl.player.pos.x, sz = isl.player.pos.z;
      isl.keys['KeyW'] = true;
      await hold(300);
      isl.keys['KeyW'] = false;
      await hold(120);
      return +Math.hypot(isl.player.pos.x - sx, isl.player.pos.z - sz).toFixed(3);
    };
    let pair = null;
    const tries = [];
    for (let x = 24; x <= 33 && !pair; x += 3)
      for (let z = 24; z <= 33 && !pair; z += 3) {
        const g1 = B.placeAt('floor_sq', { type: 'floor_sq', x, z, yaw: 0 });
        const g2 = B.placeAt('floor_sq', { type: 'floor_sq', x: x + 3, z, yaw: 0 });
        if (!g1.ok || !g2.ok) { tries.push(`x${x}z${z} place-fail`); continue; }
        const d1 = await probeWalk(x + 3, z, Math.PI / 2);
        const d2 = await probeWalk(x + 3, z, 0);
        tries.push(`x${x}z${z} d1=${d1} d2=${d2}`);
        if (d1 > 1 && d2 > 1) { pair = [x, z]; continue; }
        B.removePieceById(g1.piece.id);
        B.removePieceById(g2.piece.id);
      }
    res.pair = pair;
    res.tries = tries.slice(0, 20);
    res.nTries = tries.length;
    const fb = B.placeAt('foundation_sq', { type: 'foundation_sq', x: -20, z: 0, yaw: 0 });
    const fw = B.placeAt('foundation_sq', { type: 'foundation_sq', x: -24, z: 0, yaw: 0 });
    const fw2 = B.placeAt('wall', { type: 'wall', fid: fw.piece.id, e: 0 });
    res.bare = fb.ok && fw.ok && fw2.ok;
    res.wallMid = fw2.ok ? fw2.piece.d.mid : null;
    B.exitBuild();
    await sleep(200);
    return res;
  });
  console.log('pair:', JSON.stringify(setup.pair), 'tries:', setup.nTries);
  console.log(setup.tries.join('\n  '));

  if (!setup.pair) { console.log('NO PAIR — fallback path'); }

  const spot = setup.pair || [40, 40];
  const x = spot[0] + 3, z = spot[1];

  const env = await page.evaluate((p) => {
    const isl = window.__island;
    const near = [];
    for (const c of isl.colliders) {
      const cx = c.x !== undefined ? c.x : (c.poly ? c.poly.reduce((s, v) => s + v[0], 0) / c.poly.length : 0);
      const cz = c.z !== undefined ? c.z : (c.poly ? c.poly.reduce((s, v) => s + v[1], 0) / c.poly.length : 0);
      const d = Math.hypot(cx - p[0], cz - p[1]);
      if (d < 5) near.push({ t: c.t, d: +d.toFixed(2), y0: c.y0, y1: c.y1, step: c.stepAllow });
    }
    const regions = isl.floorRegions.filter((f) =>
      Math.abs(f.cx - p[0]) < 6 && Math.abs(f.cz - p[1]) < 6)
      .map((f) => ({ cx: f.cx, cz: f.cz, top: +f.top.toFixed(2), ladder: !!f.ladder }));
    const g = {
      here: +isl.groundAt(p[0], p[1]).toFixed(3),
      zPlus2: +isl.groundAt(p[0], p[1] + 2).toFixed(3),
      zMinus2: +isl.groundAt(p[0], p[1] - 2).toFixed(3),
      xPlus2: +isl.groundAt(p[0] + 2, p[1]).toFixed(3),
      xMinus2: +isl.groundAt(p[0] - 2, p[1]).toFixed(3),
    };
    return { near, regions, g };
  }, [x, z]);
  console.log('environment at walker', JSON.stringify(env, null, 1));

  const walkTrace = await page.evaluate(async (a) => {
    const isl = window.__island;
    const hold = (r) => new Promise((r2) => setTimeout(r2, r));
    isl.warp(a.x, a.z);
    isl.setYaw(0);
    isl.player.vel.x = 0; isl.player.vel.z = 0;
    const sy = isl.player.pos.y, sx = isl.player.pos.x, sz = isl.player.pos.z;
    const trace = [{ t: 0, x: +sx.toFixed(3), z: +sz.toFixed(3), y: +sy.toFixed(3) }];
    isl.keys['KeyW'] = true;
    for (let i = 1; i <= 6; i++) {
      await hold(50);
      trace.push({ t: i * 50, x: +isl.player.pos.x.toFixed(3), z: +isl.player.pos.z.toFixed(3), y: +isl.player.pos.y.toFixed(3), vx: +isl.player.vel.x.toFixed(3), vz: +isl.player.vel.z.toFixed(3) });
    }
    isl.keys['KeyW'] = false;
    await hold(120);
    return { trace, final: +Math.hypot(isl.player.pos.x - sx, isl.player.pos.z - sz).toFixed(3) };
  }, { x, z });
  console.log('walk trace:', JSON.stringify(walkTrace.trace));
  console.log('final dist:', walkTrace.final);

  // Second scenario: the deterministic d1 failure — seam crossing, yaw PI/2.
  // Place a fresh pair, dump descriptors/colliders/regions, trace the walk.
  const seam = await page.evaluate(async () => {
    const isl = window.__island;
    const B = isl.build;
    const hold = (r) => new Promise((r2) => setTimeout(r2, r));
    const g1 = B.placeAt('floor_sq', { type: 'floor_sq', x: 30, z: 30, yaw: 0 });
    const g2 = B.placeAt('floor_sq', { type: 'floor_sq', x: 33, z: 30, yaw: 0 });
    const info = {
      g1: g1.ok ? { id: g1.piece.id, d: g1.piece.d } : null,
      g2: g2.ok ? { id: g2.piece.id, d: g2.piece.d } : null,
    };
    const walkTrace = async (x, z, yaw) => {
      isl.warp(x, z);
      isl.setYaw(yaw);
      isl.player.vel.x = 0; isl.player.vel.z = 0;
      const sy = isl.player.pos.y, sx = isl.player.pos.x, sz = isl.player.pos.z;
      const trace = [{ t: 0, x: +sx.toFixed(3), z: +sz.toFixed(3), y: +sy.toFixed(3) }];
      isl.keys['KeyW'] = true;
      for (let i = 1; i <= 8; i++) {
        await hold(50);
        trace.push({ t: i * 50, x: +isl.player.pos.x.toFixed(3), z: +isl.player.pos.z.toFixed(3), y: +isl.player.pos.y.toFixed(3), vx: +isl.player.vel.x.toFixed(3), vz: +isl.player.vel.z.toFixed(3) });
      }
      isl.keys['KeyW'] = false;
      await hold(120);
      return { trace, final: +Math.hypot(isl.player.pos.x - sx, isl.player.pos.z - sz).toFixed(3) };
    };
    const t = await walkTrace(33, 30, Math.PI / 2);
    const p = [33, 30];
    const near = [];
    for (const c of isl.colliders) {
      const d = Math.hypot((c.x || 0) - p[0], (c.z || 0) - p[1]);
      if (d < 6) near.push({ t: c.t, d: +d.toFixed(2), x: c.x, z: c.z, y0: c.y0, y1: c.y1, step: c.stepAllow, hx: c.hx, hz: c.hz });
    }
    const regions = isl.floorRegions.filter((f) => Math.abs(f.cx - p[0]) < 8 && Math.abs(f.cz - p[1]) < 8)
      .map((f) => ({ cx: f.cx, cz: f.cz, top: +f.top.toFixed(3), hx: f.hx, hz: f.hz }));
    const g = {
      xPlus2: +isl.playerGroundAt(p[0] + 2, p[1], isl.player.pos.y).toFixed(3),
      xMinus2: +isl.playerGroundAt(p[0] - 2, p[1], isl.player.pos.y).toFixed(3),
      zPlus2: +isl.playerGroundAt(p[0], p[1] + 2, isl.player.pos.y).toFixed(3),
      zMinus2: +isl.playerGroundAt(p[0], p[1] - 2, isl.player.pos.y).toFixed(3),
      feet: +isl.player.pos.y.toFixed(3),
    };
    return { info, trace: t.trace, final: t.final, near, regions, g };
  });
  console.log('seam descriptors:', JSON.stringify(seam.info, null, 1));
  console.log('seam colliders/regions/gradient:', JSON.stringify({ near: seam.near, regions: seam.regions, g: seam.g }, null, 1));
  console.log('seam trace:', JSON.stringify(seam.trace));
  console.log('seam final dist:', seam.final);

  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });