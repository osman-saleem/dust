// Task 16 regression probe: the clay furnace workbench is opened with E and
// closed with Tab; closing returns straight to hidden-cursor camera control
// without toggling the inventory or leaving a free cursor behind. Also checks
// the soft-lock fallback when the browser refuses pointer lock from the close
// key, so Tab/Tab-like close never strands the player with a visible cursor.
// Run: SHOT=1 node dbg/task16_furnace_tab.js   (expects http://localhost:8021)
const path = require('path');
const puppeteer = require('./virtual_input');
const { grantLegacyKit } = require('./probe_kit');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = (process.env.BASE_URL || 'http://localhost:8021') + '/index.html?room=furnacetab_' + Date.now();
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
  await page.goto(URL + '?room=furnace_tab_' + Date.now(), { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.deploy && window.__island.build && window.__island.inventory', { timeout: 60000 });
  await sleep(1300);
  // Base-game handoff: restore the historical 20-stack starter kit (furnace
  // stack in upper slot 1) as an explicit fixture.
  await grantLegacyKit(page);

  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail) : ''));
  };
  const state = () => page.evaluate(() => {
    const isl = window.__island, cs = (id) => getComputedStyle(document.getElementById(id));
    return {
      started: isl.started, locked: document.pointerLockElement === isl.renderer.domElement,
      softLocked: document.body.classList.contains('soft-locked'), cursor: getComputedStyle(document.body).cursor,
      crosshair: cs('crosshair').display, optionsOpen: isl.optionsOpen, invOpen: isl.inventory.open,
      upperOpen: document.getElementById('inv-upper').classList.contains('open'),
      furnaceOpen: isl.deploy.open, furnaceAria: document.getElementById('furnace-ui').getAttribute('aria-hidden'),
      furnaceDisplay: cs('furnace-ui').display, bodyFurnace: document.body.classList.contains('furnace-open'),
      openFurnaceId: isl.deploy.openFurnaceId, yaw: isl.yaw, pitch: isl.camera.rotation.x,
      vm: isl.vm, selected: isl.inventory.selected, hint: document.getElementById('furnace-hint').textContent,
      active: document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : '',
    };
  });

  // Start through the real title click so pointer lock is genuine.
  let s = await state();
  await page.mouse.click(640, 360);
  await sleep(750);
  s = await state();
  check('real click starts locked gameplay', s.started && s.locked && !s.furnaceOpen && !s.invOpen, s);

  // Place a foundation and a real furnace on it, then put that furnace's model
  // directly under the crosshair so the actual E key opens its GUI.
  const setup = await page.evaluate(async () => {
    const isl = window.__island, p = isl.player.pos;
    // Base-game prerequisite: the foundation below costs 200 Wood and needs the
    // build_plan fixture; stage wood in a free upper slot and sync first.
    isl.inventory.slots[23] = { id: 'wood', count: 400 };
    renderSlots(); isl.multiplayer.syncLoadoutNow(true);
    await new Promise((r) => setTimeout(r, 280));
    let main = null;
    for (const [dx, dz] of [[2, -3], [3, -3], [-2, -3], [2, 3], [-2, -4], [4, -2], [0, -4], [0, 4], [4, 0], [-4, 0], [6, 2], [-6, 2]]) {
      const r = isl.build.placeAt('foundation_sq', { type: 'foundation_sq', x: p.x + dx, z: p.z + dz, yaw: 0 });
      if (r.ok) { main = r.piece; break; }
    }
    if (!main) return { ok: false, stage: 'foundation' };
    // The charged foundation placement makes the room echo an authoritative
    // inventory:set (Wood 400 -> 200). Wait for that echo before moving the
    // furnace stack to hotbar 6, otherwise it would overwrite the local slot
    // swap back to the fixture's door on hotbar 6.
    for (let k = 0; k < 50; k++) {
      const w = isl.inventory.slots.reduce((n, s) => n + (s && s.id === 'wood' ? s.count : 0), 0);
      if (w === 200) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    // Free furnace placement is collision-aware, including the placer's own
    // body: stand clear of the aim point instead of on top of it.
    isl.warp(main.x + 1.05, main.z + 0.95);
    const slots = isl.inventory.slots;
    slots[29] = slots[1]; slots[1] = null; // six furnaces into hotbar slot 6
    isl.inventory.selectHotbar(5);
    await new Promise((r) => setTimeout(r, 500));
    let eye = isl.camera.position;
    let dx = main.x - eye.x, dy = (main.maxY + 0.012) - eye.y, dz = main.z - eye.z;
    isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
    await new Promise((r) => setTimeout(r, 550));
    isl.deploy.update(0);
    const pv = isl.deploy.preview;
    if (!pv || !pv.valid || pv.type !== 'furnace') return { ok: false, stage: 'preview', pv };
    const placed = isl.deploy.place();
    if (!placed) return { ok: false, stage: 'place' };
    const f = isl.deploy.furnaces[0];
    // Step just clear of the kiln (still on the 3 m foundation) and look at the
    // middle of its body; looking from inside the mesh would miss the raycast.
    isl.player.pos.set(f.x, f.base, f.z + 1.25);
    isl.player.vel.set(0, 0, 0);
    await new Promise((r) => setTimeout(r, 300));
    eye = isl.camera.position;
    dx = f.x - eye.x; dy = (f.base + 0.72) - eye.y; dz = f.z - eye.z;
    isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
    await new Promise((r) => setTimeout(r, 450));
    return { ok: true, id: f.id, x: f.x, z: f.z, base: f.base, pv, count: isl.deploy.furnaces.length };
  });
  check('real furnace placed on a foundation and aimed at for E interaction', setup.ok && setup.count === 1, setup);
  if (!setup.ok) {
    console.log('ALL PASS 0/' + checks.length);
    await browser.close();
    process.exit(1);
  }
  check('furnace workbench hint advertises Tab as its close key', s.hint.includes('Tab closes') && !s.hint.includes('E / Esc closes'), s.hint);

  // Open with the real E tap (keydown starts the gesture, keyup opens).
  await page.keyboard.press('KeyE');
  await sleep(550);
  s = await state();
  check('real E opens the furnace workbench GUI', s.furnaceOpen && s.openFurnaceId === setup.id && s.furnaceDisplay === 'block' && s.furnaceAria === 'false' && s.bodyFurnace && s.upperOpen && !s.optionsOpen && !s.invOpen, s);
  check('opened furnace workbench shows the visible cursor and releases pointer lock', s.furnaceOpen && !s.locked && !s.softLocked && s.cursor !== 'none' && s.crosshair === 'none', { cursor: s.cursor, locked: s.locked, softLocked: s.softLocked });
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task16_furnace_tab.png') });

  // Close with the real Tab key. It must close the furnace rather than toggling
  // the inventory, then restore locked gameplay and hidden-cursor camera look.
  await page.keyboard.press('Tab');
  await sleep(850);
  s = await state();
  check('real Tab closes the furnace workbench and does not toggle inventory', !s.furnaceOpen && s.furnaceDisplay === 'none' && s.furnaceAria === 'true' && !s.bodyFurnace && !s.invOpen && !s.upperOpen && !s.optionsOpen && s.active !== 'fov-slider', s);
  check('closing with Tab returns real pointer lock and the gameplay crosshair', s.locked && !s.softLocked && s.crosshair === 'block' && s.started, s);
  check('closing with Tab keeps the same furnace item selected and gameplay GUI-free', s.vm === 'furnace' && s.selected === 5 && !s.furnaceOpen && !s.invOpen && !s.optionsOpen, { vm: s.vm, selected: s.selected });

  // Mouse look must work immediately after Tab with no extra click.
  await page.mouse.move(640, 360);
  await sleep(100);
  await page.evaluate(() => { window.__island.setYaw(0); window.__island.setPitch(0); });
  await sleep(120);
  const beforeLook = await state();
  await page.mouse.move(760, 410, { steps: 5 });
  await sleep(300);
  const afterLook = await state();
  check('mouse movement after Tab turns the camera immediately (real pointer lock)', afterLook.locked && !afterLook.optionsOpen && !afterLook.furnaceOpen && Math.abs(afterLook.yaw - beforeLook.yaw) > 0.15 && Math.abs(afterLook.pitch - beforeLook.pitch) > 0.05, { dyaw: +(afterLook.yaw - beforeLook.yaw).toFixed(3), dpitch: +(afterLook.pitch - beforeLook.pitch).toFixed(3), beforeLook, afterLook });

  // Reopen with E, this time simulate the browser rejecting requestPointerLock
  // on Tab close: camera control must still be immediate with a hidden cursor,
  // then upgrade to real pointer lock on the next allowed key gesture.
  await page.evaluate(({ x, z, base }) => {
    const isl = window.__island, eye = isl.camera.position;
    const dx = x - eye.x, dy = (base + 0.72) - eye.y, dz = z - eye.z;
    isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
  }, setup);
  await sleep(350);
  await page.keyboard.press('KeyE');
  await sleep(550);
  const reopened = await state();
  check('E reopens the furnace workbench for the fallback scenario', reopened.furnaceOpen && !reopened.locked && !reopened.invOpen, reopened);
  await page.evaluate(() => {
    const canvas = window.__island.renderer.domElement;
    window.__origRequestPointerLock = canvas.requestPointerLock;
    canvas.requestPointerLock = function () { return Promise.reject(new DOMException('simulated rejected lock', 'NotAllowedError')); };
  });
  await page.keyboard.press('Tab');
  await sleep(750);
  const soft = await state();
  check('Tab close still returns hidden-cursor camera-control grace when pointer lock is rejected', !soft.furnaceOpen && !soft.invOpen && !soft.upperOpen && !soft.optionsOpen && !soft.locked && soft.softLocked && soft.cursor === 'none' && soft.crosshair === 'block' && soft.furnaceDisplay === 'none', soft);
  // Park the unlocked OS pointer at the centre FIRST, then reset the angles
  // and move outward so the measured deltas are the one-way look response.
  await page.mouse.move(640, 360);
  await sleep(100);
  await page.evaluate(() => { window.__island.setYaw(0); window.__island.setPitch(0); });
  await sleep(120);
  const beforeSoftLook = await state();
  await page.mouse.move(760, 410, { steps: 5 });
  await sleep(300);
  const afterSoftLook = await state();
  check('mouse movement after rejected-lock Tab still turns the camera without any click', !afterSoftLook.locked && afterSoftLook.softLocked && !afterSoftLook.furnaceOpen && !afterSoftLook.optionsOpen && Math.abs(afterSoftLook.yaw - beforeSoftLook.yaw) > 0.15 && Math.abs(afterSoftLook.pitch - beforeSoftLook.pitch) > 0.05, { dyaw: +(afterSoftLook.yaw - beforeSoftLook.yaw).toFixed(3), dpitch: +(afterSoftLook.pitch - beforeSoftLook.pitch).toFixed(3), beforeSoftLook, afterSoftLook });

  await page.evaluate(() => { window.__island.renderer.domElement.requestPointerLock = window.__origRequestPointerLock; });
  await page.keyboard.down('KeyW'); await sleep(160); await page.keyboard.up('KeyW'); await sleep(750);
  s = await state();
  check('next gameplay key silently upgrades Tab-close soft lock to real pointer lock with no menu', s.locked && !s.softLocked && !s.furnaceOpen && !s.invOpen && !s.optionsOpen && s.cursor !== 'none', s);

  check('no page errors', errs.length === 0, errs.slice(0, 5));
  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
