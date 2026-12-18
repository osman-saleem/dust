const fs = require('fs');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const OUT = 'C:\\Users\\Osman\\Documents\\deepseek-harness\\default-workspace\\qwen4-local\\test_qwen_proj';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text()); });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__island && window.__island.terrain', { timeout: 120000, polling: 500 });

  const res = await page.evaluate(async () => {
    const isl = window.__island;
    const T = isl.cabin;
    const out = {};
    window.requestAnimationFrame = () => 0; // freeze the loop; we drive ticks manually
    await new Promise((r) => setTimeout(r, 150));

    const { pos, vel } = isl.player;
    const dt = 1 / 30;
    const hold = (code, ms) => {
      isl.keys[code] = true;
      const n = Math.round(ms / 1000 / dt);
      for (let i = 0; i < n; i++) isl.tick(dt);
      isl.keys[code] = false;
    };
    const cs = T.cs, sn = T.sn;
    const toWorld = (lx, lz) => [T.x + lx * cs + lz * sn, T.z - lx * sn + lz * cs];
    const toLocal = (wx, wz) => {
      const dx = wx - T.x, dz = wz - T.z;
      return [dx * cs - dz * sn, dx * sn + dz * cs];
    };

    // --- Probe 1: approach the doorway and walk inside ---
    const dirX = -sn, dirZ = -cs; // direction the door faces (local -Z)
    const profile = [];
    for (let z = -16; z <= -2; z += 2) {
      const [px2, pz2] = toWorld(0, z);
      profile.push(+isl.groundAt(px2, pz2).toFixed(2));
    }
    out.profile = profile; // terrain + stoops along the door axis, z=-16..-2
    const [ax, az] = toWorld(0, -11); // a few meters in front of the stoops
    isl.warp(ax, az);
    const groundApproach = isl.groundAt(ax, az);
    isl.setYaw(T.yaw + Math.PI); // face the cabin
    hold('KeyW', 5000);
    const [lxFinal, lzFinal] = toLocal(pos.x, pos.z);
    out.walkIn = {
      finalWorld: [+pos.x.toFixed(2), +pos.y.toFixed(2), +pos.z.toFixed(2)],
      local: [+lxFinal.toFixed(2), +lzFinal.toFixed(2)],
      insideFootprint: Math.abs(lxFinal) < 3.4 && lzFinal > -3.0 && lzFinal < 3.4,
      y: +pos.y.toFixed(2),
      platformTop: +(T.plat + 0.06).toFixed(2),
      onPlatform: pos.y >= T.plat - 0.05,
      groundAtApproach: +groundApproach.toFixed(2),
      stepUp: +(T.plat + 0.06 - groundApproach).toFixed(2),
    };

    // --- Probe 2: side wall blocks (walk into the +X wall from outside) ---
    const [wx2, wz2] = toWorld(9, 0);
    isl.warp(wx2, wz2);
    isl.setYaw(T.yaw + Math.PI / 2); // forward = local -X
    hold('KeyW', 1600);
    const [lx2] = toLocal(pos.x, pos.z);
    out.wallBlock = {
      localX: +lx2.toFixed(2),
      expectedRest: +(4.24 + 0.31 + 0.6).toFixed(2),
      blocked: lx2 > 4.5,
    };

    // --- Probe 3: scenery clearing around the cabin ---
    let nearTrees = 0, minTree = Infinity;
    for (const c of isl.colliders) {
      if (c.t === 0 && c.r > 0.5) { // tree trunks (stools are r=0.26)
        const d = Math.hypot(c.x - T.x, c.z - T.z);
        if (d < 35) nearTrees++;
        minTree = Math.min(minTree, d);
      }
    }
    let nearRocks = 0, minRock = Infinity;
    for (const b of isl.boulderPositions) {
      const d = Math.hypot(b.x - T.x, b.z - T.z);
      if (d < 35) nearRocks++;
      minRock = Math.min(minRock, d);
    }
    let nearWood = 0, minWood = Infinity;
    for (const l of isl.logPositions) {
      const d = Math.hypot(l.x - T.x, l.z - T.z);
      if (d < 35) nearWood++;
      minWood = Math.min(minWood, d);
    }
    out.clearing = { nearTrees, minTree: +minTree.toFixed(1), nearRocks, minRock: +minRock.toFixed(1), nearWood, minWood: +minWood.toFixed(1) };

    // --- Screenshots ---
    const look = (cam, px, py, pz, tx, ty, tz) => {
      cam.position.set(px, py, pz);
      const dx = tx - px, dy = ty - py, dz = tz - pz;
      const len = Math.hypot(dx, dy, dz);
      cam.rotation.set(Math.asin(dy / len), Math.atan2(-dx, -dz), 0);
      cam.updateProjectionMatrix();
      isl.renderer.render(isl.scene, cam);
      return cam;
    };
    const shots = {};
    const grab = () => isl.renderer.domElement.toDataURL('image/png');
    const THREE = await import('three');
    const shotCam = new THREE.PerspectiveCamera(70, 1280 / 720, 0.1, 20000);
    const plat = T.plat;
    // Exterior 3/4 view from the door side
    const [e1x, e1z] = toWorld(9, -14);
    look(shotCam, e1x, plat + 6, e1z, T.x, plat + 2, T.z);
    shots.exterior = grab();
    // Doorway view: stand in front, look at the opening
    const [d1x, d1z] = toWorld(0, -7.5);
    look(shotCam, d1x, plat + 1.7, d1z, T.x, plat + 1.2, T.z);
    shots.door = grab();
    // Interior: just inside the doorway, look at the fireplace
    const [ix, iz] = toWorld(0, -2.2);
    const [fx, fz] = toWorld(-3.0, -1.1);
    look(shotCam, ix, plat + 1.7, iz, fx, plat + 1.0, fz);
    shots.inside = grab();

    return { out, shots };
  });

  for (const [k, v] of Object.entries(res.shots)) {
    fs.writeFileSync(OUT + '\\cabin_' + k + '.png', Buffer.from(v.split(',')[1], 'base64'));
  }
  console.log(JSON.stringify(res.out, null, 2));
  console.log('saved cabin_exterior, cabin_door, cabin_inside');
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });