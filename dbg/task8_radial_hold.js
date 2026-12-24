// Task 8 probe: held right mouse drives the building radial menu.
//   * with the building plan held, RMB down opens the ring for every piece
//     (including U and L stairs); releasing RMB selects the wedge under the
//     cursor at that moment, with no click;
//   * every opening puts our visible cursor at the exact radial centre and
//     highlights no wedge until the pointer leaves the hub;
//   * releasing at the centre keeps the current piece; moving to A then B and
//     releasing at B selects B;
//   * R rotates selected U/L stairs while trying to place them, and does
//     nothing for the symmetric other pieces or outside build mode.
// Run: node dbg/task8_radial_rotate.js   (expects http://localhost:8021 serving)
const path = require('path');
const puppeteer = require('./virtual_input');
const { grantLegacyKit } = require('./probe_kit');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = (process.env.BASE_URL || 'http://localhost:8021') + '/index.html';
const SHOT = process.env.SHOT ? path.join(__dirname, 'task8_radial_hold.png') : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PIECES = ['foundation_sq', 'foundation_tri', 'wall', 'wall_window', 'wall_doorway', 'floor_sq', 'floor_tri', 'stairs', 'l_stairs', 'u_stairs'];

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
  // Base-game handoff: restore the historical 20-stack starter kit (build plan
  // on hotbar 2) as an explicit fixture for the build radial probe.
  await grantLegacyKit(page);

  const wedgeCenter = (idx) => page.evaluate((i) => {
    const w = document.querySelectorAll('#radial .wedge')[i];
    const b = w.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  }, idx);
  const state = () => page.evaluate(() => {
    const B = window.__island.build;
    const cur = document.getElementById('radial-cursor');
    const cs = getComputedStyle(cur);
    const wedges = [...document.querySelectorAll('#radial .wedge')];
    return {
      open: B.radialOpen, hi: B.radialHi, piece: B.selectedPiece, rot: B.stairRot, mode: B.mode,
      radialDisplay: getComputedStyle(document.getElementById('radial')).display,
      fxDisplay: getComputedStyle(document.getElementById('radialfx')).display,
      radialHiDom: wedges.findIndex((w) => w.classList.contains('hi')),
      cursorDisplay: cs.display, cursorLeft: parseFloat(cs.left), cursorTop: parseFloat(cs.top),
      centreX: window.innerWidth / 2, centreY: window.innerHeight / 2,
      hubName: document.querySelector('#radialfx .hub .nm').textContent,
      bodyClass: document.body.classList.contains('radial-open'),
      hint: document.getElementById('buildbar').textContent,
    };
  });
  const checks = [];
  const record = await page.evaluate(() => {
    const isl = window.__island;
    isl.inventory.setLocked(true);
    // The plan is a real hotbar item: selecting it enters build mode and equips the plan.
    const slot = isl.inventory.slots.findIndex((s) => s && s.id === 'build_plan');
    isl.inventory.selectHotbar(slot - 24);
    return { slot, mode: isl.build.mode, piece: isl.build.selectedPiece, selected: isl.inventory.selected };
  });
  checks.push(['selecting the building-plan hotbar item enters build mode', record.slot >= 24 && record.mode === 'build']);

  // ---- A. Hold RMB with U stairs (and then L stairs) selected ---------------
  const openChecks = [];
  for (const [type, from] of [['u_stairs', [1100, 650]], ['l_stairs', [180, 650]]]) {
    await page.evaluate((t) => { window.__island.build.setPiece(t); window.__island.build.stairRot = 0; }, type);
    await page.mouse.move(from[0], from[1]); // park the real pointer far away first
    await sleep(80);
    await page.mouse.down({ button: 'right' });
    await sleep(180);
    const s = await state();
    openChecks.push({ type, ...s });
    // While still held, move inside the hub (but away from exact centre): no wedge.
    await page.mouse.move(s.centreX + 45, s.centreY + 10);
    await sleep(100);
    const hubState = await state();
    // Then move to wedge 8 (L stairs): highlight follows but no selection yet.
    const w8 = await wedgeCenter(8);
    await page.mouse.move(w8.x, w8.y);
    await sleep(120);
    const on8 = await state();
    // Move to wedge 9 (U stairs) before releasing: release there must pick U.
    const w9 = await wedgeCenter(9);
    await page.mouse.move(w9.x, w9.y);
    await sleep(120);
    const on9 = await state();
    if (type === 'u_stairs' && SHOT) { await sleep(2200); await page.screenshot({ path: SHOT }); }
    await page.mouse.up({ button: 'right' });
    await sleep(220);
    const after = await state();
    openChecks[openChecks.length - 1] = { ...openChecks[openChecks.length - 1], hubState, on8, on9, after };
  }
  for (const o of openChecks) {
    const L = o.type === 'u_stairs' ? 'U' : 'L';
    checks.push([`${L} stairs selected: RMB down opens the radial without any click`, o.open && o.radialDisplay === 'flex' && o.fxDisplay !== 'none']);
    checks.push([`${L}: opening cursor is at exact radial centre and no wedge is highlighted`, o.hi === -1 && o.radialHiDom === -1 && Math.abs(o.cursorLeft - o.centreX) < 1e-6 && Math.abs(o.cursorTop - o.centreY) < 1e-6 && o.cursorDisplay !== 'none' && o.bodyClass]);
    checks.push([`${L}: cursor inside hub still highlights nothing`, o.hubState.hi === -1 && o.hubState.radialHiDom === -1]);
    checks.push([`${L}: moving onto L-stairs wedge highlights it while RMB stays held`, o.on8.open && o.on8.hi === 8 && o.on8.radialHiDom === 8 && o.on8.hubName === 'L Stairs']);
    checks.push([`${L}: moving straight to U-stairs wedge changes highlight, still no click`, o.on9.open && o.on9.hi === 9 && o.on9.radialHiDom === 9]);
    checks.push([`${L}: releasing RMB picks the wedge then under cursor (U stairs) and hides menu`, !o.after.open && o.after.piece === 'u_stairs' && o.after.radialDisplay === 'none' && o.after.fxDisplay === 'none' && o.after.cursorDisplay === 'none' && !o.after.bodyClass && o.after.radialHiDom === -1]);
  }

  // ---- B. Each fresh opening recentres, even after the pointer was far away
  await page.evaluate(() => window.__island.build.setPiece('u_stairs'));
  await page.mouse.move(1120, 660);
  await sleep(60);
  await page.mouse.down({ button: 'right' });
  await sleep(160);
  const reopen = await state();
  checks.push(['reopening after pointer was far away resets cursor exactly to centre again', reopen.open && reopen.hi === -1 && Math.abs(reopen.cursorLeft - reopen.centreX) < 1e-6 && Math.abs(reopen.cursorTop - reopen.centreY) < 1e-6]);
  // Right button released with cursor still in centre: no wedge -> current piece stays.
  await page.mouse.up({ button: 'right' });
  await sleep(180);
  const centredRelease = await state();
  checks.push(['releasing RMB at the centre selects nothing and keeps the current piece', !centredRelease.open && centredRelease.piece === 'u_stairs']);

  // ---- C. Arbitrary wedge picks, selected on release with no click ----------
  const pickResults = [];
  for (const idx of [3, 6, 8, 9, 0, 5]) {
    await page.mouse.move(100 + idx * 37, 630); // park anywhere
    await page.mouse.down({ button: 'right' });
    await sleep(130);
    const before = await state();
    const target = await wedgeCenter(idx);
    await page.mouse.move(target.x, target.y);
    await sleep(100);
    const whileHeld = await state();
    await page.mouse.up({ button: 'right' });
    await sleep(160);
    const after = await state();
    pickResults.push({ idx, id: PIECES[idx], beforeHi: before.hi, heldHi: whileHeld.hi, pieceBefore: before.piece, pieceHeld: whileHeld.piece, pieceAfter: after.piece, openAfter: after.open, cursorAtOpen: [before.cursorLeft, before.cursorTop] });
  }
  checks.push(['every wedge tested (window, triangle floor, L, U, square foundation, square floor) is highlighted while held and selected only on RMB release', pickResults.every((p) => p.beforeHi === -1 && p.heldHi === p.idx && p.pieceHeld === p.pieceBefore && p.pieceAfter === p.id && !p.openAfter)]);

  // ---- D. R only rotates U/L stairs while building; other pieces ignore it --
  const rot = await page.evaluate(async () => {
    const isl = window.__island, B = isl.build;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    B.clearAll(); isl.warp(20, 20);
    await sleep(80);
    const fa = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const fb = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 3, z: 0, yaw: 0, snapTo: fa.piece.id });
    isl.warp(0, 0); await sleep(160);
    isl.setYaw(-Math.PI / 2); isl.setPitch(0); // look horizontally at B
    await sleep(260);
    const out = { setup: !!(fa.ok && fb.ok), stairs: {}, others: {} };
    for (const type of ['u_stairs', 'l_stairs']) {
      B.setPiece(type); B.stairRot = 0;
      await sleep(220);
      const c0 = B.candidates[0] ? B.candidates[0].d.yaw : null;
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', bubbles: true, cancelable: true }));
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyR', bubbles: true }));
      await sleep(220);
      const c1 = B.candidates[0] ? B.candidates[0].d.yaw : null;
      const after1 = { rot: B.stairRot, yaw: c1, radial: B.radialOpen, count: B.candidates.length, ok: B.candidates[0] && B.candidates[0].ok };
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', bubbles: true, cancelable: true }));
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyR', bubbles: true }));
      await sleep(200);
      const c2 = B.candidates[0] ? B.candidates[0].d.yaw : null;
      const after2 = { rot: B.stairRot, yaw: c2 };
      // Restore rot0 without pressing R by direct setter (test-only), then place through normal R path.
      B.stairRot = 0; await sleep(100);
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', bubbles: true, cancelable: true }));
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyR', bubbles: true }));
      await sleep(220);
      const beforeCount = B.pieces.length;
      B.placeFromAim(); await sleep(120);
      const placed = B.pieces.length > beforeCount ? B.pieces[B.pieces.length - 1] : null;
      out.stairs[type] = { c0, after1, after2, placedYaw: placed ? placed.yaw : null, placedType: placed ? placed.type : null };
      if (placed) B.removePieceById(placed.id);
      B.stairRot = 0;
    }
    for (const type of ['foundation_sq', 'foundation_tri', 'wall', 'wall_window', 'wall_doorway', 'floor_sq', 'floor_tri', 'stairs']) {
      B.setPiece(type); B.stairRot = 0;
      await sleep(80);
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', bubbles: true, cancelable: true }));
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyR', bubbles: true }));
      await sleep(100);
      out.others[type] = { rot: B.stairRot, radial: B.radialOpen, selected: B.selectedPiece, mode: B.mode };
    }
    return out;
  });
  checks.push(['R rotation setup: two foundations and live aimed stair candidate exist', rot.setup]);
  for (const type of ['u_stairs', 'l_stairs']) {
    const R = rot.stairs[type], L = type === 'u_stairs' ? 'U' : 'L';
    const wrap = (a) => ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    checks.push([`${L}: R while holding plan rotates stair orientation a quarter turn and keeps radial closed`, R.after1.rot === 1 && Math.abs(wrap(R.after1.yaw - R.c0) - Math.PI / 2) < 1e-6 && R.after1.radial === false && R.after1.count >= 1 && R.after1.ok]);
    checks.push([`${L}: second R adds another quarter turn (state and outline both update)`, R.after2.rot === 2 && Math.abs(wrap(R.after2.yaw - R.c0 - Math.PI)) < 1e-6]);
    checks.push([`${L}: placing after R commits the rotated stair orientation`, R.placedType === type && Math.abs(wrap(R.placedYaw - Math.PI / 2)) < 1e-6]);
  }
  checks.push(['R does nothing for all symmetry/non-rotatable pieces (no rot change, no radial open)', Object.values(rot.others).every((o) => o.rot === 0 && o.radial === false && o.mode === 'build' && o.selected)]);
  const othersKeys = Object.keys(rot.others);
  checks.push(['all 8 non-rotatable piece types were exercised', othersKeys.length === 8]);

  // Outside the building plan (axe in hand) RMB must not open the building radial.
  const outside = await page.evaluate(() => {
    const isl = window.__island;
    isl.inventory.selectHotbar(0);
    return { mode: isl.build.mode, selected: isl.inventory.target };
  });
  await page.mouse.move(600, 300);
  await page.mouse.down({ button: 'right' });
  await sleep(170);
  const outsideDown = await state();
  await page.mouse.up({ button: 'right' });
  await sleep(120);
  checks.push(['RMB outside the building plan does not open the radial', outside.mode !== 'build' && outsideDown.open === false && outsideDown.radialDisplay === 'none']);
  const hintOk = /RMB/.test(openChecks[0].hint) && /release/i.test(openChecks[0].hint) && /R rotate/i.test(openChecks[0].hint);
  checks.push(['build HUD hint documents hold-RMB release selection and R rotation', hintOk]);
  checks.push(['no page errors', errs.length === 0]);

  for (const [name, ok] of checks) console.log((ok ? 'PASS' : 'FAIL') + '  ' + name);
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  if (pickResults.length || openChecks.length) console.log('diagnostics', JSON.stringify({ openChecks: openChecks.map((o) => ({ type: o.type, hi: o.hi, cursor: [o.cursorLeft, o.cursorTop], hub: o.hubState.hi, on8: o.on8.hi, on9: o.on9.hi, after: o.after.piece })), pickResults, rot }).slice(0, 3500));
  const pass = checks.every((c) => c[1]);
  console.log(pass ? 'ALL PASS' : 'FAIL');
  await browser.close();
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
