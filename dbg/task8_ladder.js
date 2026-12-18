// Task 8 probe: default 5× deployable Ladder, equipped via real inventory drag,
// wall-surface preview/placement with clipping rejection, and the full
// zero-gravity / slow / jump-push / exit-momentum movement zone.
// Run: SHOT=1 node dbg/task8_ladder.js   (expects http://localhost:8021 serving)
const path = require('path');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;
const R = (v, d = 3) => +v.toFixed(d);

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
  await page.waitForFunction('window.__island && window.__island.deploy && window.__island.items.ladder', { timeout: 60000 });
  await sleep(300);
  const r = {};

  // ---- A. Item category/defaults, icon, not in building plan ---------------
  r.initial = await page.evaluate(() => {
    const isl = window.__island, inv = isl.inventory.slots, item = isl.items.ladder;
    const labels = [...document.querySelectorAll('#radial .wedge .lbl')].map((e) => e.textContent);
    const old = isl.build.selectedPiece; isl.build.setPiece('ladder'); const rejected = isl.build.selectedPiece === old;
    return {
      item: { name: item.name, stack: item.stack, category: item.category, iconPrefix: String(item.iconUrl).slice(0, 32), iconLen: String(item.iconUrl).length },
      inv0: { ...inv[0] }, total: inv.reduce((a, s) => a + (s && s.id === 'ladder' ? s.count : 0), 0), hotbar: inv.slice(24).map((s) => s && s.id),
      slotCount0: document.querySelector('#inv-upper .slot[data-slot="0"] .count').textContent,
      iconStyle: document.querySelector('#inv-upper .slot[data-slot="0"]').style.backgroundImage.slice(0, 32), rejected,
      labels, wedgeCount: document.querySelectorAll('#radial .wedge').length, cfg: isl.deploy.ladderConfig,
    };
  });

  // Real click → Tab → drag ladder from upper slot 0 onto hotbar slot 6 → Tab → key6.
  await page.mouse.click(640, 360);
  await sleep(420);
  await page.keyboard.press('Tab');
  await sleep(380);
  r.invOpen = await page.evaluate(() => ({ open: window.__island.inventory.open, locked: document.pointerLockElement === window.__island.renderer.domElement,
    src: (() => { const b = document.querySelector('#inv-upper .slot[data-slot="0"]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height }; })(),
    dst: (() => { const b = document.querySelector('#hotbar .slot[data-slot="29"]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })(),
    ghostSrcText: document.querySelector('#inv-upper .slot[data-slot="0"] .count').textContent }));
  await page.mouse.move(r.invOpen.src.x, r.invOpen.src.y);
  await sleep(80);
  await page.mouse.down({ button: 'left' });
  await sleep(100);
  await page.mouse.move(r.invOpen.dst.x, r.invOpen.dst.y, { steps: 14 });
  await sleep(140);
  await page.mouse.up({ button: 'left' });
  await sleep(250);
  r.afterDrag = await page.evaluate(() => { const isl = window.__island, inv = isl.inventory.slots; return { open: isl.inventory.open, inv0: inv[0] && { ...inv[0] }, inv29: inv[29] && { ...inv[29] }, selected: isl.inventory.selected, vm: isl.vm, hotbarCount29: document.querySelector('#hotbar .slot[data-slot="29"] .count').textContent };
  });
  await page.keyboard.press('Tab');
  await sleep(500);
  await page.keyboard.press('Digit6');
  await sleep(380);
  r.equipped = await page.evaluate(() => ({ open: window.__island.inventory.open, vm: window.__island.vm, mode: window.__island.build.mode, locked: document.pointerLockElement === window.__island.renderer.domElement, selected: window.__island.inventory.selected }));

  // ---- B. Build plain north wall + adjacent east wall ----------------------
  r.setup = await page.evaluate(async () => {
    const isl = window.__island, B = isl.build, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    for (const k in isl.keys) isl.keys[k] = false;
    isl.setYaw(0); isl.setPitch(0); B.clearAll();
    const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const wall = B.placeAt('wall', { type: 'wall', fid: f.piece.id, e: 2 });
    const east = B.placeAt('wall', { type: 'wall', fid: f.piece.id, e: 1 });
    if (!f.ok || !wall.ok || !east.ok) return { error: [f.reason, wall.reason, east.reason] };
    isl.warp(0, -0.65); await sleep(420);
    const aim = async (x, y, z) => {
      const e = isl.camera.position, dx = x - e.x, dy = y - e.y, dz = z - e.z;
      isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
      await sleep(380);
    };
    window.__t8 = { aim, wallId: wall.piece.id, eastId: east.piece.id, foundId: f.piece.id };
    const d = wall.piece.d;
    window.__t8.mid = d.mid; window.__t8.base = d.base; window.__t8.yaw = d.yaw;
    await aim(d.mid[0], d.base + 1.5, d.mid[1]);
    return { foundation: { id: f.piece.id, top: f.piece.maxY }, wall: { id: wall.piece.id, type: wall.piece.type, mid: d.mid, base: d.base, top: d.base + 3, yaw: d.yaw, e: d.e }, east: { id: east.piece.id, mid: east.piece.d.mid, base: east.piece.d.base, yaw: east.piece.d.yaw, e: east.piece.d.e }, player: isl.player.pos.toArray(), eye: isl.camera.position.toArray() };
  });

  const rich = () => page.evaluate(() => {
    const isl = window.__island, D = isl.deploy, g = D.ghost;
    const mesh = g ? g.children.find((c) => c.isMesh) : null;
    const p = D.preview;
    return {
      vm: isl.vm, mode: isl.build.mode, ladderCount: isl.inventory.slots[29] ? isl.inventory.slots[29].count : 0,
      preview: p ? JSON.parse(JSON.stringify(p)) : null, ghostVisible: D.ghostVisible, ghostExists: !!g, ghostKind: g ? g.name : null,
      ghostPos: g ? g.position.toArray() : null, ghostYaw: g ? g.rotation.y : null,
      ghostWorldNormal: g ? [Math.sin(g.rotation.y), 0, Math.cos(g.rotation.y)] : null,
      ghostHex: mesh ? '#' + mesh.material.color.getHexString() : null, ghostOpacity: mesh ? mesh.material.opacity : null,
      ghostMeshes: g ? g.children.filter((c) => c.isMesh).length : 0,
      placed: D.placed.map((l) => ({ id: l.id, type: l.type, hostId: l.hostId, x: l.x, z: l.z, base: l.base, yaw: l.yaw, normal: { ...l.normal }, tangent: { ...l.tangent }, width: l.width, height: l.height, meshes: l.meshes.length, inDeployGroup: !!l.group.parent && l.group.parent.name === 'deployables', inScene: !!l.group.parent && !!l.group.parent.parent })),
      pieces: isl.build.pieces.length,
    };
  });
  r.valid = await rich();

  // ---- C. Preview follows the aimed spot across the wall and stays snapped --
  r.follow = await page.evaluate(async () => {
    const t = window.__t8, isl = window.__island;
    await t.aim(0.56, t.base + 2.1, t.mid[1]);
    const a = JSON.parse(JSON.stringify(isl.deploy.preview));
    await t.aim(0, t.base + 0.9, t.mid[1]);
    const b = JSON.parse(JSON.stringify(isl.deploy.preview));
    return { rightHigh: a, centerLow: b };
  });

  // ---- D. Non-building surfaces do not snap; no ghost, no placement -------
  r.negatives = {};
  r.negatives.away = await page.evaluate(async () => { const t = window.__t8, isl = window.__island; isl.setYaw(0); isl.setPitch(0); await new Promise((res) => setTimeout(res, 380)); return { preview: isl.deploy.preview, ghostVisible: isl.deploy.ghostVisible }; });
  r.negatives.floorTop = await page.evaluate(async () => { const t = window.__t8, isl = window.__island; isl.setYaw(Math.PI); isl.setPitch(-1.35); await new Promise((res) => setTimeout(res, 380)); return { preview: isl.deploy.preview, ghostVisible: isl.deploy.ghostVisible }; });
  await page.mouse.down({ button: 'left' }); await sleep(30); await page.mouse.up({ button: 'left' }); await sleep(130);
  r.afterNonBuildingClick = await rich();

  // ---- E. Clipping rejection: adjacent east wall intersects the ladder ------
  await page.evaluate(async () => { const t = window.__t8; await t.aim(1.38, t.base + 1.5, t.mid[1]); });
  r.clipping = await rich();
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task8_ladder_blocked.png') });
  await page.mouse.down({ button: 'left' }); await sleep(30); await page.mouse.up({ button: 'left' }); await sleep(150);
  r.afterClippedClick = await rich();

  // ---- F. Valid green ghost on the middle of the wall; real click places ----
  await page.evaluate(async () => { const t = window.__t8; await t.aim(t.mid[0], t.base + 1.5, t.mid[1]); });
  r.validAgain = await rich();
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task8_ladder_ghost.png') });
  await page.mouse.down({ button: 'left' }); await sleep(30); await page.mouse.up({ button: 'left' }); await sleep(190);
  r.afterPlace = await rich();
  r.installed = await page.evaluate(() => { const l = window.__island.deploy.placed[0]; return l ? { rootPos: l.group.position.toArray(), rootYaw: l.group.rotation.y, childMeshes: l.group.children.filter((c) => c.isMesh).map((m) => ({ geo: m.geometry === window.__island.scene.children[0].constructor || m.geometry.type, w: m.scale.x, h: m.scale.y, d: m.scale.z, mat: m.material.color.getHexString() })), firstMeshMaterial: l.group.children[0].material.type } : null; });
  // Second click on the already-laddered spot is rejected; red preview remains.
  await page.mouse.down({ button: 'left' }); await sleep(30); await page.mouse.up({ button: 'left' }); await sleep(150);
  r.afterSecondClick = await rich();
  await page.keyboard.press('Digit1');
  await sleep(330);
  r.placedClean = await rich();
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task8_ladder_placed.png') });

  // ---- G. Deterministic real-physics ticks in the invisible ladder zone ----
  r.physics = await page.evaluate(() => {
    const isl = window.__island, P = isl.player.pos, v = isl.player.vel, keys = isl.keys, dt = 1 / 60;
    const G = 25, cfg = isl.deploy.ladderConfig, rec = isl.deploy.placed[0];
    const out = { cfg, rec: { x: rec.x, z: rec.z, base: rec.base, normal: rec.normal, tangent: rec.tangent } };
    const resetKeys = () => { for (const k in keys) keys[k] = false; };
    const mid = (along, depth) => { resetKeys(); P.set(rec.x + rec.normal.x * depth, rec.base + along, rec.z + rec.normal.z * depth); v.set(0, 0, 0); isl.setYaw(0); isl.setPitch(0); };
    const snap = () => ({ p: P.toArray(), v: v.toArray(), speed: v.length(), g: isl.onGround, act: isl.deploy.ladderActive, launch: isl.deploy.ladderLaunch, sprint: isl.sprintingNow });
    const r3 = (o) => JSON.parse(JSON.stringify(o, (k, val) => typeof val === 'number' ? +val.toFixed(6) : val));

    // A. Zero-gravity hover for 2 s while freely looking all around (no input).
    mid(1.5, 0.7);
    const hover = { start: snap(), y: [], action: [] };
    for (let i = 0; i < 120; i++) {
      isl.setPitch(-1.25 + 2.5 * (0.5 + 0.5 * Math.sin(i * 0.21)));
      isl.setYaw(i * 0.12);
      isl.tick(dt);
      if (i % 12 === 0) { hover.y.push(+P.y.toFixed(6)); hover.action.push({ i, act: !!isl.deploy.ladderActive, g: isl.onGround, speed: +v.length().toFixed(6) }); }
    }
    hover.end = snap(); out.hover = r3(hover);

    // B. Slow climb straight up (look straight up + W), then identical with Shift.
    const climb = (shift) => {
      mid(1.2, 0.65); isl.setPitch(Math.PI / 2);
      keys.KeyW = true; if (shift) keys.ShiftLeft = true;
      const arr = [];
      for (let i = 0; i < 36; i++) { isl.tick(dt); arr.push(snap()); }
      resetKeys();
      return arr;
    };
    const cW = climb(false), cS = climb(true);
    out.climb = r3({ walk: { first: cW[0], ten: cW[9], last: cW[35] }, sprint: { first: cS[0], ten: cS[9], last: cS[35] }, maxDiff: Math.max(...cW.map((s, i) => Math.abs(s.p[1] - cS[i].p[1]))), anySprintFlag: cS.some((s) => s.sprint) });

    // C. Reverse S while looking up travels downward, not horizontal/forward.
    mid(1.8, 0.62); isl.setYaw(Math.PI); isl.setPitch(1.5); keys.KeyS = true;
    for (let i = 0; i < 24; i++) isl.tick(dt);
    out.reverse = r3(snap()); resetKeys();

    // D. Plain ladder jump with no movement keys: vertical launch, regardless
    // of view pitch; velocity is preserved through the zone, exits the top,
    // then normal gravity arcs the player up and back down.
    mid(1.5, 0.65); isl.setPitch(0.9); isl.tick(dt); // settle latch; pitch alone must not tilt a plain jump
    keys.Space = true; isl.tick(dt); keys.Space = false;
    const plain = { first: snap(), ticks: [] }; let prevSpeed = plain.first.speed;
    for (let i = 1; i < 60; i++) { isl.tick(dt); if ([2, 5, 10, 15, 20, 30, 45, 59].includes(i)) plain.ticks.push({ i, ...r3(snap()) }); }
    plain.end = snap(); plain.rise = Math.max(...plain.ticks.map((s) => s.p[1] - 1.5 - 0)) - (plain.first.p[1] - 1.5);
    out.plainJump = r3(plain);

    // E. Ladder jump holding W while looking up/outward: launch follows the
    // actual look-relative movement direction at full jump speed.
    mid(1.5, 0.68); isl.setYaw(0); isl.setPitch(1.1);
    keys.KeyW = true; keys.Space = true; isl.tick(dt); keys.Space = false; keys.KeyW = false;
    const direct = { first: snap(), ticks: [] };
    for (let i = 1; i < 70; i++) { isl.tick(dt); if ([3, 6, 12, 24, 40, 69].includes(i)) direct.ticks.push({ i, ...r3(snap()) }); }
    direct.end = snap(); direct.rise = direct.ticks.reduce((m, s) => Math.max(m, s.p[1]), direct.first.p[1]) - 1.5 - rec.base;
    out.directedJump = r3(direct);
    const expDir = { x: 0, y: Math.sin(1.1), z: -Math.cos(1.1) };
    out.expectedDirected = { x: 0, y: cfg.jumpSpeed * expDir.y, z: cfg.jumpSpeed * expDir.z };

    // E2. Hold W while looking level, then jump: pure forward launch (v.y=0),
    // no upward component, speed preserved through the zone and full velocity
    // carried out into gravity, giving a much longer forward launch.
    mid(1.5, 0.68); isl.setYaw(0); isl.setPitch(0);
    keys.KeyW = true; keys.Space = true; isl.tick(dt); keys.Space = false;
    const level = { first: snap(), path: [] };
    for (let i = 1; i < 180; i++) {
      isl.tick(dt);
      const s = snap(); level.path.push(s);
      if (level.exitIndex === undefined && !s.act && !s.g && level.path.length > 1) {
        const prev = level.path[level.path.length - 2];
        if (prev && !prev.g) { level.exitIndex = level.path.length - 1; continue; }
      }
      if (level.exitIndex !== undefined && level.exitIndex >= 0 && s.g) { level.landIndex = level.path.length - 1; break; }
    }
    resetKeys();
    const lf = level.first, lp = level.path;
    const lLand = lp[level.landIndex];
    out.levelJump = r3({ first: lf, nextNormal: lp[0], landed: lLand,
      startDepth: 0.68, exitDepthAfterFirstTick: 0.805,
      horizontalTravel: lLand ? Math.hypot(lLand.p[0] - lf.p[0], lLand.p[2] - lf.p[2]) : null,
      samples: lp.filter((_, i) => i % 6 === 0) });

    // F. Look perpendicularly away from the wall + W: tiny travel, leave zone, carry velocity into gravity.
    mid(1.2, 0.6); // 0.60 m out from the mounting surface, hugging the wall
    isl.setYaw(0); isl.setPitch(0); // -Z is the outward perpendicular normal of this wall face
    const startOut = snap(); keys.KeyW = true;
    const path = [];
    for (let i = 0; i < 90; i++) { isl.tick(dt); path.push(snap()); }
    resetKeys();
    const exitI = path.findIndex((s) => !s.act);
    out.exit = r3({ start: startOut, insideFrames: exitI, insideLast: exitI > 0 ? path[exitI - 1] : null, exitTick: exitI >= 0 ? path[exitI] : null, nextNormalTick: exitI >= 0 && exitI + 1 < path.length ? path[exitI + 1] : null, landed: path[path.length - 1], insideDisplacement: exitI > 0 ? Math.hypot(path[exitI - 1].p[0] - startOut.p[0], path[exitI - 1].p[2] - startOut.p[2]) : null, samples: path.filter((_, i) => i % 6 === 0) });

    // G. Carry test on a different exit direction: climb diagonally upward/outward, leave through the top.
    mid(2.55, 0.62); isl.setYaw(Math.PI); isl.setPitch(1.2); keys.KeyW = true; // look toward the wall and up; hold at the surface and climb out of the top
    const topPath = [];
    for (let i = 0; i < 260; i++) { isl.tick(dt); topPath.push(snap()); }
    resetKeys();
    const topI = topPath.findIndex((s) => !s.act);
    out.topExit = r3({ startAlong: 2.55, insideFrames: topI, insideLast: topI > 0 ? topPath[topI - 1] : null, exitTick: topI >= 0 ? topPath[topI] : null, nextNormalTick: topI >= 0 && topI + 1 < topPath.length ? topPath[topI + 1] : null, maxY: Math.max(...topPath.slice(0, Math.max(1, topI + 1)).map((s) => s.p[1])), landed: topPath[topPath.length - 1] });
    return out;
  });

  // ---- H. Removing the host wall removes its deployed ladder and zone ------
  r.cleanup = await page.evaluate(() => {
    const isl = window.__island, id = window.__t8.wallId, l = isl.deploy.placed[0];
    const group = l.group;
    isl.build.removePieceById(id);
    return { hostGone: !isl.build.pieces.some((p) => p.id === id), placed: isl.deploy.placed.length, groupDetached: group.parent === null, deployChildren: isl.scene.getObjectByName('deployables').children.length, activeAfter: isl.deploy.ladderActive, stays: !!isl.deploy.placed.find((q) => q.type === 'ladder') };
  });

  console.log(JSON.stringify({ initial: r.initial, invOpen: r.invOpen, afterDrag: r.afterDrag, equipped: r.equipped, setup: r.setup, valid: r.valid, follow: r.follow, negatives: r.negatives, clipping: r.clipping, validAgain: r.validAgain, afterClippedClick: r.afterClippedClick, afterPlace: r.afterPlace, installed: r.installed, afterSecondClick: r.afterSecondClick, placedClean: r.placedClean, cleanup: r.cleanup }, null, 2));
  console.log('PHYSICS', JSON.stringify(r.physics, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));

  const I = r.initial, S = r.setup, V = r.valid, P = r.physics, C = P.cfg, E = P.exit, T = P.topExit;
  const base = S.wall.base, mid = S.wall.mid, wallId = S.wall.id;
  const acts = r.follow.rightHigh, actc = r.follow.centerLow;
  const validMate = (p) => p && p.type === 'ladder' && p.valid === true && p.hostId === wallId && near(p.base, base + C.bottomGap, 1e-5) && near(p.normal.x, 0, 1e-9) && near(p.normal.z, -1, 1e-9) && near(p.tangent.x, -1, 1e-9) && near(p.tangent.z, 0, 1e-9);
  const checks = [
    ['ladder is a new deployable item: name Ladder, category deployable, stack cap1000, procedural icon; building plan rejects it', I.item.name === 'Ladder' && I.item.category === 'deployable' && I.item.stack === 1000 && I.item.iconPrefix.startsWith('data:image/png') && I.item.iconLen > 400 && I.rejected && I.wedgeCount === 10 && !I.labels.some((x) => /^ladder$/i.test(x))],
    ['inventory starts with exactly 5 ladders (upper slot0 x5) plus the existing tools/door untouched', I.inv0.id === 'ladder' && I.inv0.count === 5 && I.total === 5 && I.slotCount0 === 'x5' && I.iconStyle.includes('data:image/png') && I.hotbar.join(',') === 'axe,build_plan,bow,arrow,pickaxe,door'],
    ['real Tab inventory + drag from slot0 to hotbar slot6 swaps ladder into the hotbar; closing inventory and real key6 equips it', r.invOpen.open && !r.invOpen.locked && r.invOpen.src.w >= 100 && r.afterDrag.open && r.afterDrag.inv0.id === 'door' && r.afterDrag.inv29.id === 'ladder' && r.afterDrag.inv29.count === 5 && r.afterDrag.hotbarCount29 === 'x5' && !r.equipped.open && r.equipped.locked && r.equipped.vm === 'ladder' && r.equipped.mode === null],
    ['aiming at the plain wall shows a valid green ladder ghost with the same translucent ghost material and 14-part rails/rungs/brackets', V.vm === 'ladder' && V.ghostVisible && V.ghostKind === 'ladder-ghost' && validMate(V.preview) && V.ghostHex === '#3dff88' && V.ghostOpacity === 0.5 && V.ghostMeshes === 14 && V.preview.height === 3.05 && V.preview.width === 0.72],
    ['preview lies upright on the wall surface: root at face plane minus standoff, base at wall bottom + gap, yaw follows outward normal', near(V.ghostPos[0], 0, 2e-3) && near(V.ghostPos[1], base + C.bottomGap, 1e-6) && near(V.ghostPos[2], mid[1] - 0.125 - C.standoff, 2e-3) && near(Math.abs(V.ghostYaw), Math.PI, 1e-9) && near(V.ghostWorldNormal[0], 0, 1e-9) && near(V.ghostWorldNormal[2], -1, 1e-9)],
    ['ghost follows the look spot horizontally across the face: aiming right shifts it right, aiming left/center returns to centre', acts && actc && validMate(acts) && validMate(actc) && acts.x > 0.3 && acts.x < 0.8 && near(actc.x, 0, 0.03) && V.ghostPos && acts.base === actc.base],
    ['non-building surfaces (looking away, or at the foundation top) show no ladder preview/ghost and LMB there places nothing', r.negatives.away.preview === null && r.negatives.away.ghostVisible === false && r.negatives.floorTop.preview === null && r.negatives.floorTop.ghostVisible === false && r.afterNonBuildingClick.placed.length === 0 && r.afterNonBuildingClick.ladderCount === 5 && r.afterNonBuildingClick.pieces === 3],
    ['clipping is rejected: aimed near the adjacent east wall, the ladder clamps to the wall edge, snaps to the face, turns red "blocked", and cannot be placed', r.clipping.preview && r.clipping.preview.type === 'ladder' && r.clipping.preview.valid === false && r.clipping.preview.reason === 'blocked' && r.clipping.preview.hostId === wallId && near(r.clipping.preview.x, 1.14, 1e-6) && near(r.clipping.preview.z, mid[1] - 0.125 - C.standoff, 1e-6) && r.clipping.ghostVisible && r.clipping.ghostHex === '#ff4455' && r.afterClippedClick.placed.length === 0 && r.afterClippedClick.ladderCount === 5],
    ['returning to the clear wall centre is green again; real LMB consumes one ladder 5→4 and installs one 14-mesh wooden ladder snapped to that wall', r.validAgain.preview && r.validAgain.preview.valid && r.afterPlace.placed.length === 1 && r.afterPlace.ladderCount === 4 && r.afterPlace.placed[0].type === 'ladder' && r.afterPlace.placed[0].hostId === wallId && r.afterPlace.placed[0].meshes === 14 && r.afterPlace.placed[0].inDeployGroup && r.installed.rootPos[0] === r.afterPlace.placed[0].x && r.installed.rootPos[1] === base + C.bottomGap && r.installed.rootPos[2] === r.afterPlace.placed[0].z && near(Math.abs(r.installed.rootYaw), Math.PI, 1e-9) && r.installed.childMeshes.length === 14 && r.installed.childMeshes.some((m) => m.mat === 'c08f58')],
    ['a second click on the ladder-occupied spot is rejected with red "occupied" preview; count stays4; switching to another hotbar item hides the ghost', r.afterSecondClick.placed.length === 1 && r.afterSecondClick.ladderCount === 4 && r.afterSecondClick.preview && r.afterSecondClick.preview.valid === false && r.afterSecondClick.preview.reason === 'occupied' && r.afterSecondClick.ghostVisible && r.afterSecondClick.ghostHex === '#ff4455' && r.placedClean.vm === 'axe' && !r.placedClean.ghostVisible && r.placedClean.preview === null && r.placedClean.placed.length === 1],
    ['zone config: slow viscous climb; brief 7.5 m/s jump jolt speed upward alone or along the look-relative move direction', near(C.moveSpeed, 1.1, 1e-9) && near(C.viscosity, 14, 1e-9) && near(C.zoneDepth, 0.78, 1e-9) && near(C.zoneHalfWidth, 0.66, 1e-9) && near(C.jumpSpeed, 7.5, 1e-9) && C.jumpSpeed > 3.2 && C.moveSpeed < 1.2],
    ['inside the invisible zone there is no gravity: starting mid-ladder, 2 s (120 ticks) of free look all around with no input keeps position exact, velocity zero, onGround false, zone active', P.hover.start.act && P.hover.action.every((s) => s.act && s.g === false && s.speed < 1e-6) && P.hover.end.g === false && near(P.hover.end.p[0], P.hover.start.p[0], 1e-9) && near(P.hover.end.p[1], P.hover.start.p[1], 1e-9) && near(P.hover.end.p[2], P.hover.start.p[2], 1e-9) && P.hover.end.speed < 1e-6 && P.hover.y.every((y) => near(y, P.hover.start.p[1], 1e-9))],
    ['looking straight up + W starts moving upward slowly and in that direction: after 0.6 s velocity is pure +Y, ~1.1 m/s, far under walk/sprint; position rises', P.climb.walk.first.v[1] > 0.15 && Math.abs(P.climb.walk.first.v[0]) < 1e-9 && Math.abs(P.climb.walk.first.v[2]) < 1e-9 && P.climb.walk.last.v[1] > 1.07 && P.climb.walk.last.v[1] <= 1.100001 && P.climb.walk.last.speed < 1.11 && P.climb.walk.last.speed < 3.64 && P.climb.walk.last.p[1] > P.climb.walk.first.p[1] + 0.3 && P.climb.walk.last.act && P.climb.walk.last.g === false],
    ['sprinting has no effect in the zone: Shift+W produces identical tick-by-tick positions/speeds to W, both max1.1 m/s, sprint flag never true', P.climb.maxDiff < 1e-9 && P.climb.sprint.last.speed < 1.101 && !P.climb.anySprintFlag && near(P.climb.sprint.last.v[1], P.climb.walk.last.v[1], 1e-9)],
    ['S while looking up moves backward along the look vector: dominantly downward slow velocity and descending y (full 3D movement, not just horizontal)', P.reverse.v[1] < -0.9 && Math.abs(P.reverse.v[0]) < 1e-9 && P.reverse.v[2] < 0.05 && P.reverse.v[2] > -0.15 && P.reverse.p[1] < base + C.bottomGap + 1.8 - 0.2 && P.reverse.act],
    ['Space alone is a quick pure +Y jolt at 7.5 m/s regardless of pitch, then molasses drag rapidly eats it inside the zone instead of holding a constant launch speed', near(P.plainJump.first.v[1], 7.5, 1e-9) && near(P.plainJump.first.v[0], 0, 1e-9) && near(P.plainJump.first.v[2], 0, 1e-9) && P.plainJump.first.launch === true && P.plainJump.first.act && P.plainJump.ticks.filter((s) => s.launch === true).length >= 2 && P.plainJump.ticks.filter((s) => s.launch === true).every((s) => s.speed < 7.5 && s.speed > 0.5 && near(s.v[0], 0, 1e-9) && near(s.v[2], 0, 1e-9)) && P.plainJump.ticks[0].speed < 6.2 && P.plainJump.ticks[0].speed > 3.5 && P.plainJump.ticks[1].speed < P.plainJump.ticks[0].speed * 0.7 && P.plainJump.ticks[2].speed < 1.1 && P.plainJump.end.speed < 0.02 && P.plainJump.end.act && P.plainJump.end.g === false && P.plainJump.rise > 0.3 && P.plainJump.rise < 0.7],
    ['W+jump follows the look-relative jolt direction with no added vertical baseline; while still inside the molasses it decays, then leaves carrying exactly that damped velocity into gravity', near(P.directedJump.first.v[0], 0, 1e-9) && near(P.directedJump.first.v[1], P.expectedDirected.y, 0.02) && near(P.directedJump.first.v[2], P.expectedDirected.z, 0.02) && near(P.directedJump.first.speed, 7.5, 1e-6) && P.directedJump.first.launch === true && near(P.expectedDirected.y, 7.5 * Math.sin(1.1), 1e-9) && near(P.expectedDirected.z, -7.5 * Math.cos(1.1), 1e-9) && P.directedJump.ticks[0] && !P.directedJump.ticks[0].act && P.directedJump.ticks[0].v[2] > P.expectedDirected.z * 0.9 && P.directedJump.ticks[0].v[2] < P.expectedDirected.z * 0.688 && near(P.directedJump.ticks[1].v[2], P.directedJump.ticks[0].v[2], 1e-9) && P.directedJump.ticks[1].v[1] < P.directedJump.ticks[0].v[1] - 1.0 && P.directedJump.rise > 0.45 && P.directedJump.rise < 1.2 && P.directedJump.end.g === true],
    ['W+jump while looking level is pure forward (v.y=0, no up kick): 7.5 m/s is preserved out of the zone, gravity then takes over while horizontal velocity stays -7.5 and the landing travels ~3 m', P.levelJump.first && near(P.levelJump.first.v[0], 0, 1e-9) && near(P.levelJump.first.v[1], 0, 1e-9) && near(P.levelJump.first.v[2], -7.5, 1e-9) && near(P.levelJump.first.speed, 7.5, 1e-9) && P.levelJump.first.launch === true && P.levelJump.first.act === null && P.levelJump.nextNormal && near(P.levelJump.nextNormal.v[0], 0, 1e-9) && near(P.levelJump.nextNormal.v[2], -7.5, 1e-9) && near(P.levelJump.nextNormal.v[1], -25 / 60, 0.02) && P.levelJump.nextNormal.launch === false && P.levelJump.landed && P.levelJump.landed.g === true && near(P.levelJump.landed.v[2], -7.5, 1e-9) && P.levelJump.horizontalTravel > 2.5 && P.levelJump.horizontalTravel < 3.6],
    ['looking perpendicularly away + W moves only a tiny distance (~0.2 m) inside the zone, then exits and falls under normal gravity', P.exit.start.act && P.exit.insideFrames >= 3 && P.exit.insideFrames <= 25 && P.exit.insideDisplacement > 0.05 && P.exit.insideDisplacement < 0.3 && P.exit.exitTick && !P.exit.exitTick.act && P.exit.exitTick.g === false && P.exit.exitTick.v[2] < -0.8 && P.exit.insideLast && near(P.exit.exitTick.p[1], P.exit.start.p[1], 0.01)],
    ['exiting carries the just-traveled ladder velocity into normal movement: next tick horizontal velocity unchanged, gravity immediately pulls down, then lands under ordinary walking physics', P.exit.nextNormalTick && near(P.exit.nextNormalTick.v[2], P.exit.exitTick.v[2], 1e-9) && near(P.exit.nextNormalTick.v[0], P.exit.exitTick.v[0], 1e-9) && P.exit.nextNormalTick.v[1] < -0.3 && near(P.exit.nextNormalTick.v[1], P.exit.exitTick.v[1] - 25 / 60, 0.03) && !P.exit.nextNormalTick.act && P.exit.landed.g === true && P.exit.landed.p[1] < P.exit.start.p[1] - 1 && P.exit.landed.speed > 1.5],
    ['exiting through the top of the ladder likewise carries upward/tangent velocity into the air, then normal gravity arcs/falls', P.topExit.insideFrames > 0 && P.topExit.exitTick && !P.topExit.exitTick.act && P.topExit.exitTick.v[1] > 0.3 && P.topExit.nextNormalTick && P.topExit.nextNormalTick.v[1] < P.topExit.exitTick.v[1] - 0.3 && P.topExit.maxY > base + 3.0 && P.topExit.landed.g === true],
    ['removing the host wall removes the deployed ladder, its group and its movement zone cleanly', r.cleanup.hostGone && r.cleanup.placed === 0 && r.cleanup.groupDetached && r.cleanup.deployChildren === 0 && r.cleanup.activeAfter === null && !r.cleanup.stays],
    ['no page errors', errs.length === 0],
  ];
  let failures = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failures++; }
  console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + ' (' + (checks.length - failures) + '/' + checks.length + ')');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
