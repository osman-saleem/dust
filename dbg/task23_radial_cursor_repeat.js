// Task 23 regression probe: the building radial must never release native
// pointer lock. Releasing it lets the cursor hit screen edges (limited aiming)
// and Edge may hide the OS cursor when re-entering lock. Instead the game stays
// pointer-locked and draws an arrow at a virtual pointer driven by relative
// mouse movement. That arrow must be visible at the exact hub centre on every
// opening, including the first opening after actually placing a block, and
// camera look must be unlimited again immediately on release.
// Run: node dbg/task23_radial_cursor_repeat.js
// Optional SHOT=1 writes dbg/task23_radial_cursor_center.png and
// dbg/task23_radial_cursor_after_place.png.
const path = require('path');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1850) : ''));
  };
  await page.goto(`${BASE}/index.html?room=radialrepeat_${Date.now()}&name=Tester`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 60000 });
  await sleep(350);
  await page.evaluate(() => {
    window.__plc = 0;
    window.__plcLog = [];
    document.addEventListener('pointerlockchange', () => { window.__plc++; window.__plcLog.push({ at: Math.round(performance.now()), locked: !!document.pointerLockElement }); });
  });
  const state = () => page.evaluate(() => {
    const isl = window.__island, B = isl.build;
    const cs = (el) => getComputedStyle(el);
    const cur = document.getElementById('radial-cursor');
    const cr = cur.getBoundingClientRect();
    const wedges = [...document.querySelectorAll('#radial .wedge')];
    const arrow = cur.querySelector('svg path');
    return {
      locked: document.pointerLockElement === isl.renderer.domElement, soft: document.body.classList.contains('soft-locked'),
      bodyClass: document.body.className, started: isl.started, mode: B.mode, piece: B.selectedPiece,
      open: B.radialOpen, hi: B.radialHi, hiDom: wedges.filter((w) => w.classList.contains('hi')).map((w) => +w.dataset.idx),
      pointer: B.pointer, centre: [innerWidth / 2, innerHeight / 2], yaw: isl.yaw, pitch: isl.pitch, pieces: B.pieces.length,
      candidateOk: !!(B.candidates[0] && B.candidates[0].ok),
      plc: window.__plc, plcLog: window.__plcLog,
      bodyCursor: cs(document.body).cursor, wedgeCursor: cs(wedges[0]).cursor,
      radialDisplay: cs(document.getElementById('radial')).display, fxDisplay: cs(document.getElementById('radialfx')).display,
      crosshair: cs(document.getElementById('crosshair')).display, prompt: document.getElementById('overlay').style.display,
      cursorDisplay: cs(cur).display, cursorVisibility: cs(cur).visibility, cursorOpacity: cs(cur).opacity,
      cursorLeft: parseFloat(cs(cur).left), cursorTop: parseFloat(cs(cur).top), cursorRect: { x: cr.x, y: cr.y, w: cr.width, h: cr.height },
      arrow: arrow ? { fill: cs(arrow).fill, stroke: cs(arrow).stroke, strokeWidth: cs(arrow).strokeWidth } : null,
      hubName: document.querySelector('#radialfx .hub .nm').textContent,
      keysDown: Object.keys(isl.keys).filter((k) => isl.keys[k]),
    };
  });
  const wedgeCenter = (idx) => page.evaluate((i) => {
    const b = document.querySelectorAll('#radial .wedge')[i].getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  }, idx);
  const P = ['foundation_sq', 'foundation_tri', 'wall', 'wall_window', 'wall_doorway', 'floor_sq', 'floor_tri', 'stairs', 'l_stairs', 'u_stairs'];
  const shot = async (name) => { if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, name) }); };
  // Native pointer lock emits relative movementX/Y even though clientX/Y stay
  // fixed. Track Puppeteer's internal absolute position so each move generates
  // the exact desired relative delta for the virtual radial pointer.
  const pos = { x: 640, y: 360 };
  const moveBy = async (dx, dy, steps = 0) => { pos.x += dx; pos.y += dy; await page.mouse.move(pos.x, pos.y, steps ? { steps } : undefined); };
  const visibleCentre = (s) => s.open && s.locked && !s.soft && s.plc === startPLC &&
    s.cursorDisplay === 'block' && s.cursorVisibility === 'visible' && s.cursorOpacity === '1' &&
    s.cursorRect.w > 20 && s.cursorRect.h > 20 && s.cursorRect.x > 0 && s.cursorRect.y > 0 &&
    s.cursorRect.x + s.cursorRect.w <= 1280 && s.cursorRect.y + s.cursorRect.h <= 720 &&
    s.bodyCursor === 'none' && s.wedgeCursor === 'none' && s.hi === -1 && s.hiDom.length === 0 &&
    Math.abs(s.pointer.x - s.centre[0]) < 1e-6 && Math.abs(s.pointer.y - s.centre[1]) < 1e-6 &&
    Math.abs(s.cursorRect.x - (s.pointer.x - 2)) < 1e-6 && Math.abs(s.cursorRect.y - (s.pointer.y - 1)) < 1e-6 &&
    s.arrow && s.arrow.fill === 'rgb(255, 255, 255)' && s.arrow.stroke === 'rgb(17, 17, 17)' && s.arrow.strokeWidth === '1.8px';

  // ---------- real start and build mode ----------
  await page.mouse.click(640, 360);
  await sleep(750);
  let s = await state();
  const startPLC = s.plc;
  check('real start click acquires native pointer lock; closing the start overlay leaves camera control free', s.started && s.locked && !s.soft && s.prompt === 'none' && s.plc === 1, { started: s.started, locked: s.locked, soft: s.soft, plc: s.plc });
  await page.keyboard.press('Digit2');
  await sleep(550);
  s = await state();
  check('real hotbar Digit2 enters build mode with native pointer lock, a valid default placement and hidden overlay', s.mode === 'build' && s.piece === 'foundation_sq' && s.locked && !s.soft && s.candidateOk && s.cursorDisplay === 'none', { mode: s.mode, piece: s.piece, locked: s.locked, candidateOk: s.candidateOk, cursorDisplay: s.cursorDisplay });

  const log = [];
  // ---------- opening 1: before any placement, choose Wall via relative motion ----------
  await page.mouse.down({ button: 'right' });
  await sleep(320);
  let o = await state();
  log.push({ opening: 1, beforePlace: true, open: { locked: o.locked, soft: o.soft, pointer: o.pointer, hi: o.hi, cursorDisplay: o.cursorDisplay, cursorRect: o.cursorRect, plc: o.plc } });
  await shot('task23_radial_cursor_center.png');
  const firstVisible = visibleCentre(o);
  const w2 = await wedgeCenter(2);
  await moveBy(w2.x - 640, w2.y - 360, 3);
  await sleep(220);
  let h = await state();
  const firstPick = h.open && h.locked && h.plc === startPLC && h.hi === 2 && h.hiDom.length === 1 && h.hiDom[0] === 2 && h.hubName === 'Wall' &&
    Math.abs(h.pointer.x - w2.x) <= 0.75 && Math.abs(h.pointer.y - w2.y) <= 0.75 && Math.abs(h.cursorRect.x - (h.pointer.x - 2)) < 1e-6 && Math.abs(h.cursorRect.y - (h.pointer.y - 1)) < 1e-6;
  await page.mouse.up({ button: 'right' });
  await sleep(420);
  let c = await state();
  check('before placement the radial shows its drawn white arrow at exact hub centre with native pointer lock still held and no wedge highlighted', firstVisible && c.piece === 'wall' && c.locked && !c.soft && c.cursorDisplay === 'none' && c.plc === startPLC, { open: log[0].open, after: { piece: c.piece, locked: c.locked, soft: c.soft, cursorDisplay: c.cursorDisplay, plc: c.plc } });
  check('physical-style relative movement drives the visible arrow over wedge 2; releasing selects Wall without any pointer-lock event', firstPick && c.piece === 'wall' && c.plc === startPLC, { pointer: h.pointer, expected: w2, hi: h.hi, cursorRect: h.cursorRect, piece: c.piece, plc: c.plc });

  // ---------- opening 2: switch back to Square Foundation, then really place a block ----------
  await page.mouse.down({ button: 'right' });
  await sleep(320);
  o = await state();
  log.push({ opening: 2, beforePlace: true, open: { locked: o.locked, soft: o.soft, pointer: o.pointer, hi: o.hi, cursorDisplay: o.cursorDisplay, cursorRect: o.cursorRect, plc: o.plc } });
  const secondVisible = visibleCentre(o);
  const w0 = await wedgeCenter(0);
  await moveBy(w0.x - 640, w0.y - 360, 3);
  await sleep(200);
  h = await state();
  const secondPick = h.open && h.locked && h.hi === 0 && h.hiDom.length === 1 && h.hiDom[0] === 0 && h.hubName === 'Square Foundation' && h.plc === startPLC && Math.abs(h.pointer.x - w0.x) <= 0.75 && Math.abs(h.pointer.y - w0.y) <= 0.75;
  await page.mouse.up({ button: 'right' });
  await sleep(420);
  c = await state();
  check('second opening also starts with the visible arrow exactly centred; relative motion highlights and releases Square Foundation while lock never changes', secondVisible && secondPick && c.piece === 'foundation_sq' && c.locked && c.plc === startPLC, { secondVisible, secondPick, pointer: h.pointer, hi: h.hi, piece: c.piece, plc: c.plc });
  const validBefore = c.candidateOk;
  const piecesBefore = c.pieces;
  // A real left-button press on the locked game view places the selected piece.
  await page.mouse.down({ button: 'left' });
  await sleep(90);
  await page.mouse.up({ button: 'left' });
  await sleep(500);
  c = await state();
  const placed = c.pieces === piecesBefore + 1;
  log.push({ placed: { validBefore, piecesBefore, piecesAfter: c.pieces, locked: c.locked, soft: c.soft, plc: c.plc } });
  check('a real left-button press actually places the selected block before the next opening', validBefore && placed && c.locked && !c.soft && c.plc === startPLC, { validBefore, piecesBefore, piecesAfter: c.pieces, locked: c.locked, soft: c.soft, plc: c.plc });

  // ---------- opening 3: THE first opening immediately after placement ----------
  await page.mouse.down({ button: 'right' });
  await sleep(350);
  o = await state();
  log.push({ opening: 3, afterPlace: true, open: { locked: o.locked, soft: o.soft, pointer: o.pointer, hi: o.hi, cursorDisplay: o.cursorDisplay, cursorRect: o.cursorRect, plc: o.plc } });
  await shot('task23_radial_cursor_after_place.png');
  const afterPlaceVisible = visibleCentre(o) && o.pieces === piecesBefore + 1;
  await page.mouse.up({ button: 'right' });
  await sleep(430);
  c = await state();
  check('the very first radial opening immediately after placing a block still shows the arrow exactly at hub centre; releasing in the hub keeps the piece', afterPlaceVisible && c.piece === 'foundation_sq' && !c.open && c.locked && !c.soft && c.cursorDisplay === 'none' && c.plc === startPLC, { opening: log[2].open, after: { piece: c.piece, locked: c.locked, soft: c.soft, cursorDisplay: c.cursorDisplay, plc: c.plc } });

  // ---------- camera look after closing: native relative motion is unlimited ----------
  const yawStart = c.yaw;
  const yawSamples = [yawStart];
  for (let k = 0; k < 5; k++) {
    await moveBy(500, 0);
    await sleep(70);
    yawSamples.push((await state()).yaw);
  }
  const afterLook = await state();
  const turned = yawStart - afterLook.yaw; // positive rightward rotation in radians
  log.push({ look: { yawStart, yawSamples, yawEnd: afterLook.yaw, turned, locked: afterLook.locked, soft: afterLook.soft, plc: afterLook.plc } });
  check('immediately after closing the radial, native-locked relative mouse look turns far beyond a screen-edge-limited soft cursor (2500px sweep)', afterLook.locked && !afterLook.soft && afterLook.plc === startPLC && afterLook.cursorDisplay === 'none' && turned > Math.PI, { yawStart: +yawStart.toFixed(4), yawEnd: +afterLook.yaw.toFixed(4), turnedRadians: +turned.toFixed(4), sweepPx: 2500, locked: afterLook.locked, soft: afterLook.soft, plc: afterLook.plc, yawSamples: yawSamples.map((v) => +v.toFixed(3)) });
  // Reverse a long sweep too, proving free aiming both ways.
  await moveBy(-1500, 0);
  await sleep(120);
  const back = await state();
  check('a long reverse mouse sweep immediately looks back past the starting angle without hitting an invisible screen edge', back.locked && back.plc === startPLC && (back.yaw - afterLook.yaw) > 2.5, { beforeReverse: +afterLook.yaw.toFixed(4), afterReverse: +back.yaw.toFixed(4), reversedRadians: +(back.yaw - afterLook.yaw).toFixed(4), locked: back.locked, plc: back.plc });

  // ---------- opening 4 after camera movement and placement ----------
  await page.mouse.down({ button: 'right' });
  await sleep(330);
  o = await state();
  log.push({ opening: 4, afterPlaceAndLook: true, open: { locked: o.locked, soft: o.soft, pointer: o.pointer, hi: o.hi, cursorDisplay: o.cursorDisplay, cursorRect: o.cursorRect, plc: o.plc } });
  const fourthVisible = visibleCentre(o);
  const w8 = await wedgeCenter(8);
  await moveBy(w8.x - 640, w8.y - 360, 3);
  await sleep(200);
  h = await state();
  const fourthPick = h.open && h.locked && h.hi === 8 && h.hiDom.length === 1 && h.hiDom[0] === 8 && h.hubName === 'L Stairs' && h.plc === startPLC && Math.abs(h.pointer.x - w8.x) <= 0.75 && Math.abs(h.pointer.y - w8.y) <= 0.75;
  await page.mouse.up({ button: 'right' });
  await sleep(420);
  c = await state();
  check('a later opening after placement and a large camera turn again starts visible at exact centre, tracks to L Stairs and selects it with zero pointer-lock churn', fourthVisible && fourthPick && c.piece === 'l_stairs' && c.locked && !c.soft && c.cursorDisplay === 'none' && c.plc === startPLC, { opening: log[3].open, highlight: { hi: h.hi, pointer: h.pointer, expected: w8, hubName: h.hubName }, after: { piece: c.piece, locked: c.locked, soft: c.soft, cursorDisplay: c.cursorDisplay, plc: c.plc } });

  check('native pointer lock was acquired once at start and never released or re-requested during all radial openings, placement and aiming', c.plc === 1 && c.plcLog.length === 1 && c.plcLog[0].locked === true && c.locked === true && c.soft === false, { plc: c.plc, log: c.plcLog, finalLocked: c.locked });
  check('every tested opening (including immediately after placement) had display:block, opaque visible arrow geometry at centre and clean state on close', firstVisible && secondVisible && afterPlaceVisible && fourthVisible && c.cursorDisplay === 'none' && c.crosshair === 'block' && !c.open && c.pieces === piecesBefore + 1 && c.keysDown.length === 0, { openings: log, finalCursor: c.cursorDisplay, finalCrosshair: c.crosshair });
  check('no console or page errors occurred', errs.length === 0, { errors: errs.slice(0, 5) });

  const failures = checks.filter((x) => !x.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
