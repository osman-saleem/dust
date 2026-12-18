// Task 4 probe: wherever a fired arrow lands it throws the same bright spark
// burst as axe/pickaxe contacts. Real RMB draw + LMB shot at ground and a wall.
// Run: SHOT=1 node dbg/task4_arrow_sparks.js   (expects http://localhost:8021 serving)
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.deploy && window.__island.items.bow', { timeout: 60000 });
  await sleep(300);

  // Start game, equip the bow with real input.
  await page.mouse.click(640, 360); await sleep(420);
  await page.keyboard.press('Digit3'); await sleep(700);

  // Clean ground shot: stare steeply down at terrain near origin.
  await page.evaluate(() => {
    const isl = window.__island;
    isl.build.clearAll(); isl.build.exitBuild(); isl.warp(0, 0);
    isl.setYaw(0); isl.setPitch(-1.25);
    window.__sparkLog = []; window.__baseSpark = { ...isl.sparkStats }; window.__baseDropped = isl.inventory.dropped.length;
    let le = isl.sparkStats.events, lt = isl.sparkStats.totalSpawned, lc = 0;
    const sample = () => {
      const isl = window.__island, s = isl.sparkStats;
      if (s.events !== le || s.totalSpawned !== lt) {
        const meshes = isl.scene.children.filter((o) => o.name === 'spark');
        window.__sparkLog.push({ t: performance.now(), stats: { ...s }, spawnedDelta: s.totalSpawned - lt, eventsDelta: s.events - le,
          meshes: meshes.map((m) => ({ pos: m.position.toArray(), scale: m.scale.x, color: '#' + m.material.color.getHexString(), opacity: m.material.opacity,
            blending: m.material.blending, depthWrite: m.material.depthWrite, transparent: m.material.transparent, geoType: m.geometry.type,
            geoUuid: m.geometry.uuid, radius: m.geometry.parameters && m.geometry.parameters.radius, inScene: !!m.parent })) });
        le = s.events; lt = s.totalSpawned;
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await sleep(350);
  const r = {};
  r.groundBefore = await page.evaluate(() => ({ stats: { ...window.__island.sparkStats }, active: window.__island.scene.children.filter((o) => o.name === 'spark').length, dropped: window.__island.inventory.dropped.length, ammo: window.__island.bow.ammo }));
  await page.mouse.down({ button: 'right' });
  await page.waitForFunction('window.__island.bow.ready === true', { timeout: 5000 });
  await sleep(40);
  await page.mouse.down({ button: 'left' });
  await page.mouse.up({ button: 'left' });
  await page.waitForFunction('window.__sparkLog.length >= 1 && window.__island.arrowProjectiles.length === 0', { timeout: 5000 });
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task4_arrow_sparks_ground.png') });
  await sleep(80);
  await page.mouse.up({ button: 'right' });
  r.groundLog = await page.evaluate(() => {
    const isl = window.__island, d = isl.inventory.dropped[isl.inventory.dropped.length - 1];
    return { log: window.__sparkLog[0], dropped: { id: d && d.id, stuck: !!(d && d.stuck), sleeping: !!(d && d.sleeping), pos: d ? d.mesh.position.toArray() : null }, droppedCount: isl.inventory.dropped.length, allDropped: isl.inventory.dropped.map((q) => ({ id: q.id, pos: q.mesh.position.toArray(), stuck: !!q.stuck })), ammo: isl.bow.ammo, flying: isl.arrowProjectiles.length };
  });

  // Solid shot: put a plain wall in front and shoot its face.
  r.wallSetup = await page.evaluate(async () => {
    const isl = window.__island, B = isl.build;
    B.clearAll();
    isl.warp(0, -8);
    const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    if (!f.ok) return { ok: false, stage: 'foundation', f: JSON.parse(JSON.stringify(f)), w: null };
    const w = B.placeAt('wall', { type: 'wall', fid: f.piece.id, e: 2 });
    if (!w.ok) return { ok: false, stage: 'wall', f: JSON.parse(JSON.stringify(f)), w: JSON.parse(JSON.stringify(w)) };
    isl.warp(0, -0.65);
    const d = w.piece.d; window.__wall = { mid: d.mid, base: d.base, top: d.base + 3 };
    const aimAt = (x, y, z) => { const e = isl.camera.position, dx = x - e.x, dy = y - e.y, dz = z - e.z; isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); };
    aimAt(d.mid[0], d.base + 1.55, d.mid[1]);
    await new Promise((r) => setTimeout(r, 420));
    return { ok: f.ok && w.ok, base: d.base, mid: d.mid, player: isl.player.pos.toArray(), eye: isl.camera.position.toArray() };
  });
  await sleep(400);
  await page.mouse.down({ button: 'right' });
  await page.waitForFunction('window.__island.bow.ready === true', { timeout: 5000 });
  await sleep(40);
  await page.mouse.down({ button: 'left' });
  await page.mouse.up({ button: 'left' });
  await page.waitForFunction('window.__sparkLog.length >= 2 && window.__island.arrowProjectiles.length === 0', { timeout: 5000 });
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task4_arrow_sparks_wall.png') });
  await sleep(80);
  await page.mouse.up({ button: 'right' });
  r.wallLog = await page.evaluate(() => {
    const isl = window.__island, d = isl.inventory.dropped[isl.inventory.dropped.length - 1];
    return { log: window.__sparkLog[1], dropped: { id: d && d.id, stuck: !!(d && d.stuck), sleeping: !!(d && d.sleeping), pos: d ? d.mesh.position.toArray() : null }, droppedCount: isl.inventory.dropped.length, allDropped: isl.inventory.dropped.map((q) => ({ id: q.id, pos: q.mesh.position.toArray(), stuck: !!q.stuck })), wall: window.__wall, finalStats: { ...isl.sparkStats }, ammo: isl.bow.ammo };
  });

  let fails = 0;
  const check = (name, ok) => { if (!ok) fails++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name); };
  if (process.env.DEBUG) console.log(JSON.stringify({ errs, groundBefore: r.groundBefore, groundLog: r.groundLog, wallSetup: r.wallSetup, wallLog: r.wallLog }, null, 1).slice(0, 8000));
  const G = r.groundLog.log, W = r.wallLog.log, GB = r.groundBefore;
  const colors = ['#fff0a0', '#ffad32', '#ff6b1c'];
  const sparkShapeOK = (L) => L && L.meshes.length === 15 && L.meshes.every((m) => m.inScene && m.geoType === 'OctahedronGeometry' && near(m.radius, 0.038, 1e-9) && colors.includes(m.color) && near(m.opacity, [0.98, 0.96][0], 0.021) && m.transparent === true && m.blending === 2 && m.depthWrite === false && m.scale > 0);
  const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  console.log('ground event:', JSON.stringify({ spawnedDelta: G.spawnedDelta, eventsDelta: G.eventsDelta, stats: G.stats, n: G.meshes.length, dropped: r.groundLog.dropped }));
  console.log('wall event:', JSON.stringify({ spawnedDelta: W.spawnedDelta, eventsDelta: W.eventsDelta, stats: W.stats, n: W.meshes.length, dropped: r.wallLog.dropped }));
  check('no sparks before any shot; bow fires and arrow lands on ground (stuck, sleeping, ammo 40→39)', GB.stats.events === 0 && GB.active === 0 && r.groundLog.dropped.stuck && r.groundLog.dropped.sleeping && r.groundLog.ammo === 39);
  check('arrow landing on terrain emits one spark event of the same bright burst: 15 live octahedron sparks with additive orange/yellow materials', G.spawnedDelta === 15 && G.eventsDelta === 1 && G.stats.events === GB.stats.events + 1 && G.stats.totalSpawned === GB.stats.totalSpawned + 15 && G.stats.lastTool === 'arrow' && G.stats.lastTarget === 'arrow-landing' && sparkShapeOK(G));
  const gd = G.meshes.map((m) => dist3(m.pos, r.groundLog.dropped.pos));
  check('ground sparks spawn right where the arrow lands, not at the player/camera or origin default', G.meshes.every((m) => dist3(m.pos, r.groundLog.dropped.pos) < 1.2) && Math.max(...gd) < 1.2 && G.meshes.every((m) => m.pos[1] < r.groundLog.dropped.pos[1] + 1.0));
  check('real second shot sticks in the wall and emits the identical 15-spark burst', r.wallSetup.ok && r.wallLog.dropped.stuck && r.wallLog.ammo === 38 && W.spawnedDelta === 15 && W.eventsDelta === 1 && W.stats.totalSpawned === G.stats.totalSpawned + 15 && W.stats.lastTool === 'arrow' && W.stats.lastTarget === 'arrow-landing' && sparkShapeOK(W));
  const wallZ = r.wallLog.wall.mid[1] - 0.125;
  const wz = W.meshes.map((m) => m.pos[2]);
  check('wall sparks appear at the wall impact face (near z≈wall−0.125) rather than at the shooter', W.meshes.every((m) => dist3(m.pos, r.wallLog.dropped.pos) < 1.2) && W.meshes.every((m) => m.pos[2] > wallZ - 0.6 && m.pos[2] < wallZ + 0.6) && W.meshes.every((m) => Math.abs(m.pos[1] - (r.wallLog.wall.base + 1.55)) < 1.2));
  check('sparks reuse the same shared geometry uuid for every spark (the axe/pickaxe spark effect pipeline)', G.meshes.every((m) => m.geoUuid === G.meshes[0].geoUuid) && W.meshes.every((m) => m.geoUuid === G.meshes[0].geoUuid));
  check('both landings count as arrow spark events in final stats (2 events, 30 spawned)', r.wallLog.finalStats.events === 2 && r.wallLog.finalStats.totalSpawned === 30 && r.wallLog.finalStats.lastTool === 'arrow');
  check('no page errors', errs.length === 0);
  if (errs.length) console.log(errs.slice(0, 5));
  console.log(fails === 0 ? 'ALL PASS' : 'FAILED ' + fails);
  process.exitCode = fails ? 1 : 0;
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
