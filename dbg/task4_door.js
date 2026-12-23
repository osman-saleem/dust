// Task 4 probe: deployable door item, snapping only to doorway frames,
// placement from its own item preview (not the building plan), and E opening
// and closing over 0.5 seconds.
// Run: SHOT=1 node dbg/task4_door.js   (expects http://localhost:8021 serving)
const path = require('path');
const puppeteer = require('./virtual_input');
const { grantLegacyKit } = require('./probe_kit');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = (process.env.BASE_URL || 'http://localhost:8021') + '/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;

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
  await page.waitForFunction('window.__island && window.__island.build && window.__island.deploy', { timeout: 60000 });
  await sleep(300);
  // Base-game handoff: restore the historical 20-stack starter kit (door x3 on
  // hotbar 6, build plan, axe) as an explicit fixture.
  await grantLegacyKit(page);
  const r = {};

  // ---- A. Default item, icon and separate building radial -----------------
  r.initial = await page.evaluate(() => {
    const isl = window.__island, B = isl.build, inv = isl.inventory.slots;
    const labels = [...document.querySelectorAll('#radial .wedge .lbl')].map((e) => e.textContent);
    const wedgeCount = document.querySelectorAll('#radial .wedge').length;
    B.enterBuild(); const before = B.selectedPiece; B.setPiece('door'); const after = B.selectedPiece; B.exitBuild();
    const slotEl = document.querySelector('#hotbar .slot[data-slot="29"]');
    return {
      door: { ...isl.items.door, iconUrl: String(isl.items.door.iconUrl).slice(0, 32), iconLen: String(isl.items.door.iconUrl).length }, slot29: inv[29] ? { ...inv[29] } : null,
      hotbar: inv.slice(24).map((s) => s ? { id: s.id, count: s.count } : null),
      countText: document.querySelector('#hotbar .slot[data-slot="29"] .count').textContent,
      icon: slotEl.style.backgroundImage.slice(0, 36), labels, wedgeCount, before, after,
      vm: isl.vm, mode: B.mode,
    };
  });

  await page.mouse.click(640, 360); // real pointer lock + dismiss start overlay
  await sleep(420);
  await page.keyboard.press('Digit6');
  await sleep(380);
  r.held = await page.evaluate(() => ({ vm: window.__island.vm, mode: window.__island.build.mode, invOpen: window.__island.inventory.open, locked: !!document.pointerLockElement }));

  // ---- B. Build one doorway and other surfaces to aim at ------------------
  r.setup = await page.evaluate(async () => {
    const isl = window.__island, B = isl.build, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    isl.setYaw(0); isl.setPitch(0);
    B.clearAll();
    // Structural fixture placement is charged by the authoritative room now.
    isl.addItem('wood', 2000); renderSlots(); isl.multiplayer.syncLoadoutNow(true); await sleep(300);
    const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const frame = B.placeAt('wall_doorway', { type: 'wall_doorway', fid: f.piece.id, e: 2 });
    const wall = B.placeAt('wall', { type: 'wall', fid: f.piece.id, e: 1 });
    const win = B.placeAt('wall_window', { type: 'wall_window', fid: f.piece.id, e: 3 });
    isl.warp(0, -0.65); await sleep(380); // step back inside the foundation for a clear view of the frame
    const fd = frame.piece && frame.piece.d;
    const aim = async (x, y, z) => {
      const e = isl.camera.position;
      const dx = x - e.x, dy = y - e.y, dz = z - e.z;
      isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
      await sleep(360);
      return { eye: isl.camera.position.toArray(), point: [x, y, z] };
    };
    window.__t4 = { aim };
    if (!f.ok || !frame.ok || !wall.ok || !win.ok || !fd) return { errors: [f, frame, wall, win].map((q) => q && q.reason), ok: [f.ok, frame.ok, wall.ok, win.ok] };
    const cs = Math.cos(fd.yaw), sn = Math.sin(fd.yaw);
    const W = (lx, ly) => [fd.mid[0] + lx * cs, fd.base + ly, fd.mid[1] - lx * sn];
    window.__t4.frameId = frame.piece.id; window.__t4.wallId = wall.piece.id; window.__t4.foundationId = f.piece.id;
    window.__t4.center = W(0, 1.05);
    window.__t4.offCenter = W(1.03, 1.86);
    window.__t4.otherPillar = W(-1.13, 1.2);
    window.__t4.wallCenter = [wall.piece.d.mid[0], wall.piece.d.base + 1.5, wall.piece.d.mid[1]];
    window.__t4.windowCenter = [win.piece.d.mid[0], win.piece.d.base + 1.6, win.piece.d.mid[1]];
    window.__t4.aimResult = await aim(...window.__t4.center);
    await sleep(100);
    return {
      foundation: { id: f.piece.id, maxY: f.piece.maxY }, frame: { id: frame.piece.id, type: frame.piece.type, mid: fd.mid, base: fd.base, yaw: fd.yaw, e: fd.e },
      wall: { id: wall.piece.id, type: wall.piece.type, mid: wall.piece.d.mid, base: wall.piece.d.base, yaw: wall.piece.d.yaw, e: wall.piece.d.e }, window: { id: win.piece.id, type: win.piece.type, mid: win.piece.d.mid, base: win.piece.d.base, yaw: win.piece.d.yaw, e: win.piece.d.e },
      player: isl.player.pos.toArray(), eye: window.__t4.aimResult.eye, aimResult: window.__t4.aimResult,
    };
  });

  // Read the shared ghost material color through the existing building API/debug view.
  const richState = () => page.evaluate(() => {
    const isl = window.__island, D = isl.deploy, g = D.ghost;
    const pieceCount = (() => { let n = 0; const visit = (p) => { n++; for (const q of isl.build.pieces) if (q.fid === p.id || (q.d && q.d.sup === p.id)) visit(q); }; for (const p of isl.build.pieces) if (p.type === 'foundation_sq' || p.type === 'foundation_tri') visit(p); return isl.build.pieces.length; })();
    return {
      vm: isl.vm, mode: isl.build.mode, pieces: pieceCount, doorCount: isl.inventory.slots[29] ? isl.inventory.slots[29].count : 0,
      preview: D.preview ? JSON.parse(JSON.stringify(D.preview)) : null, ghostVisible: D.ghostVisible, ghostExists: !!g,
      ghostPos: g ? g.position.toArray() : null, ghostYaw: g ? g.rotation.y : null,
      ghostHex: g && g.children[0] && g.children[0].children[0] ? '#' + g.children[0].children[0].material.color.getHexString() : null,
      ghostOpacity: g && g.children[0] && g.children[0].children[0] ? g.children[0].children[0].material.opacity : null,
      ghostMeshes: g ? g.children[0].children.filter((c) => c.isMesh).length : 0,
      placed: D.placed.map((d) => ({ id: d.id, type: d.type, hostId: d.hostId, x: d.x, z: d.z, base: d.base, yaw: d.yaw, open: d.open, openT: d.openT, angle: d.angle, moving: d.openT !== (d.open ? 1 : 0), colliderActive: d.colliderActive, duration: d.animDuration, meshes: d.meshes.length, inScene: d.group.parent === isl.scene || !!(d.group.parent && d.group.parent.parent === isl.scene), children: isl.deploy.placed.length })),
    };
  });

  r.valid = await richState();

  // ---- C. Snapping magnet: other doorway spots still snap to the frame ----
  r.snaps = {};
  for (const [name, pt] of [['openingCenter', 'center'], ['nearPillar', 'offCenter'], ['otherPillar', 'otherPillar']]) {
    r.snaps[name] = await page.evaluate(async (key) => { await window.__t4.aim(...window.__t4[key]); return { preview: JSON.parse(JSON.stringify(window.__island.deploy.preview)), ghostVisible: window.__island.deploy.ghostVisible }; }, pt);
  }
  await page.evaluate(async () => { await window.__t4.aim(...window.__t4.center); });
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task4_door_ghost.png') });

  // ---- D. No snapping to other surfaces; clicking there places nothing ----
  r.nonDoor = {};
  for (const [name, key] of [['wall', 'wallCenter'], ['window', 'windowCenter']]) {
    r.nonDoor[name] = await page.evaluate(async (k) => { await window.__t4.aim(...window.__t4[k]); return { preview: window.__island.deploy.preview, ghostVisible: window.__island.deploy.ghostVisible }; }, key);
  }
  // Look down at the foundation slab.
  r.nonDoor.ground = await page.evaluate(async () => {
    const isl = window.__island; isl.setPitch(-1.45); await new Promise((res) => setTimeout(res, 360));
    return { preview: isl.deploy.preview, ghostVisible: isl.deploy.ghostVisible };
  });
  await page.mouse.down({ button: 'left' }); await sleep(35); await page.mouse.up({ button: 'left' }); await sleep(130);
  r.afterNonDoorClick = await richState();

  // ---- E. Real click places one door exactly snapped into the frame -------
  await page.evaluate(async () => { await window.__t4.aim(...window.__t4.center); });
  r.beforePlace = await richState();
  await page.mouse.down({ button: 'left' }); await sleep(35); await page.mouse.up({ button: 'left' }); await sleep(170);
  r.afterPlace = await richState();
  if (!r.afterPlace.placed.length) {
    console.log('PAGE ERRORS:', errs);
    await browser.close();
    process.exit(1);
  }
  r.doorWorld = await page.evaluate(() => {
    const isl = window.__island, d = isl.deploy.placed[0];
    d.group.updateMatrixWorld(true);
    const box = new (d.group.position.constructor)(); // placeholder not needed
    return { groupPos: d.group.position.toArray(), groupYaw: d.group.rotation.y, pivotRot: d.pivot.rotation.y, hostExists: isl.build.pieces.some((p) => p.id === d.hostId), deployChildren: d.group.parent.children.length, ghostsInScene: isl.scene.children.includes(isl.deploy.ghost), collidersHasDoor: isl.colliders.includes(d.collider) };
  });
  // Second click on the now-occupied frame is rejected (red preview, no extra item).
  await page.mouse.down({ button: 'left' }); await sleep(35); await page.mouse.up({ button: 'left' }); await sleep(130);
  r.afterOccupiedClick = await richState();

  // ---- F. Clean closed screenshot then real E open timing ----------------
  await page.keyboard.press('Digit1'); // axe: hide deploy ghost but stay facing the door
  await sleep(300);
  r.cleanClosed = await richState();
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task4_door_closed.png') });

  const installSampler = () => page.evaluate(() => {
    if (window.__t4.raf) cancelAnimationFrame(window.__t4.raf);
    window.__t4.samples = []; window.__t4.t0 = performance.now(); window.__t4.eT = null;
    if (window.__t4.onKey) window.removeEventListener('keydown', window.__t4.onKey, true);
    window.__t4.onKey = (e) => { if (e.code === 'KeyE') window.__t4.eT = performance.now(); };
    window.addEventListener('keydown', window.__t4.onKey, true);
    const isl = window.__island;
    const sample = () => {
      const d = isl.deploy.placed[0], now = performance.now();
      window.__t4.samples.push({ t: now - window.__t4.t0, open: d.open, openT: d.openT, angle: d.pivot.rotation.y, collider: d.colliderActive, inColliders: isl.colliders.includes(d.collider) });
      if (now - window.__t4.t0 < 1100) window.__t4.raf = requestAnimationFrame(sample);
    };
    window.__t4.raf = requestAnimationFrame(sample);
  });
  const readAnim = () => page.evaluate(() => {
    const S = window.__t4.samples, eT = window.__t4.eT - window.__t4.t0;
    return { eT, samples: S, n: S.length };
  });

  // Opening: real E press, sampled every animation frame.
  await installSampler();
  await page.keyboard.press('KeyE');
  await sleep(820);
  r.openAnim = await readAnim();
  r.afterOpen = await richState();
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task4_door_open.png') });

  // Closing: real E again from the open state.
  await installSampler();
  await page.keyboard.press('KeyE');
  await sleep(900);
  r.closeAnim = await readAnim();
  r.afterClose = await richState();
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task4_door_closed_again.png') });

  // Looking away means E does not toggle the door.
  r.aimAway = await page.evaluate(async () => { await window.__t4.aim(...window.__t4.wallCenter); const d = window.__island.deploy.placed[0]; return { preview: window.__island.deploy.preview ? window.__island.deploy.preview.type : null }; });
  await page.keyboard.press('KeyE'); await sleep(250);
  r.afterAwayE = await richState();

  // ---- G. Removing the host doorway removes its door and collider ----------
  r.removedHost = await page.evaluate(() => {
    const isl = window.__island, id = window.__t4.frameId, d = isl.deploy.placed[0], col = d.collider;
    isl.build.removePieceById(id);
    return { frameGone: !isl.build.pieces.some((p) => p.id === id), placed: isl.deploy.placed.length, colliderStill: isl.colliders.includes(col), deployGroupChildren: isl.deploy.placed.length, ghostVisible: isl.deploy.ghostVisible };
  });

  // Compact console report (no THREE objects).
  const compactAnim = (a) => {
    const S = a.samples, nz = S.filter((s) => s.openT > 0 && s.openT < 1), first = S.find((s) => s.openT > 0 && s.openT < 1), last = S.find((s) => s.openT === 1);
    return { eT: a.eT, n: a.n, firstOpenT: S.find((s) => s.openT !== 0), mid: nz[Math.floor(nz.length / 2)] || null, done: S.find((s) => s.openT === 1) || null, tail: S.slice(-3) };
  };
  const summary = { initial: r.initial, held: r.held, setup: r.setup, valid: r.valid, snaps: r.snaps, nonDoor: r.nonDoor, afterNonDoorClick: r.afterNonDoorClick, beforePlace: r.beforePlace, afterPlace: r.afterPlace, doorWorld: r.doorWorld, afterOccupiedClick: r.afterOccupiedClick, afterOpen: r.afterOpen, openAnim: compactAnim(r.openAnim), closeAnim: compactAnim(r.closeAnim), afterClose: r.afterClose, afterAwayE: r.afterAwayE, removedHost: r.removedHost };
  console.log(JSON.stringify(summary, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));

  const I = r.initial, S = r.setup, V = r.valid, A = r.afterPlace, PD = r.afterPlace.placed[0];
  const frame = S.frame, base = frame.base, yaw = frame.yaw, angle = await page.evaluate(() => window.__island.deploy.doorOpenAngle);
  const openS = r.openAnim.samples, openBefore = openS.filter((s) => s.t < r.openAnim.eT - 1), openAfter = openS.filter((s) => s.t > r.openAnim.eT);
  const openFirst = openAfter.find((s) => s.openT > 0 && s.openT < 1), openDone = openAfter.find((s) => s.openT === 1);
  const openMid = openAfter.filter((s) => s.openT > 0 && s.openT < 1);
  const openSeq = openAfter.filter((s, i, arr) => i === 0 || s.openT !== arr[i - 1].openT).map((s) => s.openT);
  const closeS = r.closeAnim.samples, closeAfter = closeS.filter((s) => s.t > r.closeAnim.eT);
  const closeFirst = closeAfter.find((s) => s.openT > 0 && s.openT < 1), closeDone = closeAfter.find((s) => s.openT === 0);
  const closeMid = closeAfter.filter((s) => s.openT > 0 && s.openT < 1);
  const closeSeq = closeAfter.filter((s, i, arr) => i === 0 || s.openT !== arr[i - 1].openT).map((s) => s.openT);
  const openElapsed = openDone ? (openDone.t - r.openAnim.eT) / 1000 : NaN;
  const closeElapsed = closeDone ? (closeDone.t - r.closeAnim.eT) / 1000 : NaN;
  const animLinear = (arr) => arr.length >= 6 && arr.every((s) => near(s.angle, -angle * s.openT, 1e-9)) && arr.every((s) => s.openT >= 0 && s.openT <= 1);
  const checks = [
    ['Wood Door item is a new deployable category item with stack cap 1000 and its own procedural icon', I.door && I.door.name === 'Wood Door' && I.door.category === 'deployable' && I.door.stack === 1000 && I.door.iconUrl.startsWith('data:image/png') && I.door.iconLen > 500],
    ['inventory starts with 3 doors in hotbar slot 6, rendered with x3 and the door icon', I.slot29 && I.slot29.id === 'door' && I.slot29.count === 3 && I.countText === 'x3' && I.icon.includes('data:image/png')],
    ['building plan radial lists only the ten building pieces (no Door/deployables) and rejects Door as a piece', I.wedgeCount === 10 && I.labels.length === 10 && I.labels.includes('Doorway Wall') && !I.labels.some((x) => /^(door|ladder)$/i.test(x)) && I.before === 'foundation_sq' && I.after === 'foundation_sq'],
    ['real key 6 equips the door while build mode stays off', r.held.vm === 'door' && r.held.mode === null && r.held.invOpen === false && r.held.locked === true],
    ['holding the door while aiming through its doorway door shows a valid, green snapped preview with the same translucent ghost material', V.vm === 'door' && V.ghostVisible && V.preview && V.preview.type === 'door' && V.preview.valid === true && V.preview.hostId === frame.id && V.ghostHex === '#3dff88' && V.ghostOpacity === 0.5 && V.ghostMeshes >= 10],
    ['snapping is magnetic across the doorway face: center, off-center near pillar and opposite pillar all snap to the same frame pose', ['openingCenter', 'nearPillar', 'otherPillar'].every((k) => r.snaps[k].preview && r.snaps[k].preview.valid && r.snaps[k].preview.hostId === frame.id && near(r.snaps[k].preview.x, frame.mid[0], 1e-9) && near(r.snaps[k].preview.z, frame.mid[1], 1e-9) && near(r.snaps[k].preview.base, base, 1e-9) && near(r.snaps[k].preview.yaw, yaw, 1e-9))],
    ['preview ghost is positioned/rotated on the frame coordinates (midpoint, base, yaw)', V.ghostPos && near(V.ghostPos[0], frame.mid[0], 1e-4) && near(V.ghostPos[1], base, 1e-4) && near(V.ghostPos[2], frame.mid[1], 1e-4) && near(V.ghostYaw, yaw, 1e-6)],
  ];
  checks.push(['ordinary wall, window wall and ground do not snap: no preview, ghost hidden, LMB places nothing or consumes a door', r.nonDoor.wall.preview === null && r.nonDoor.wall.ghostVisible === false && r.nonDoor.window.preview === null && r.nonDoor.window.ghostVisible === false && r.nonDoor.ground.preview === null && r.nonDoor.ground.ghostVisible === false && r.afterNonDoorClick.placed.length === 0 && r.afterNonDoorClick.doorCount === 3 && r.afterNonDoorClick.pieces >= 3]);
  checks.push(['real left click consumes exactly one door (3→2) and adds exactly one placed door attached to the doorway host', r.beforePlace.placed.length === 0 && A.placed.length === 1 && A.doorCount === 2 && PD.type === 'door' && PD.hostId === frame.id && PD.meshes >= 15 && PD.inScene]);
  checks.push(['placed door is snapped to exact frame midpoint/base/yaw and starts closed with its collider active', near(PD.x, frame.mid[0], 1e-9) && near(PD.z, frame.mid[1], 1e-9) && near(PD.base, base, 1e-9) && near(PD.yaw, yaw, 1e-9) && r.doorWorld.groupPos[0] === frame.mid[0] && r.doorWorld.groupPos[1] === base && r.doorWorld.groupPos[2] === frame.mid[1] && near(r.doorWorld.groupYaw, yaw, 1e-9) && r.doorWorld.pivotRot === 0 && PD.open === false && PD.openT === 0 && PD.angle === 0 && PD.colliderActive === true && r.doorWorld.collidersHasDoor && r.doorWorld.hostExists && r.doorWorld.deployChildren === 1]);
  checks.push(['a second placement on the occupied frame is rejected with red preview and no extra door/count loss', r.afterOccupiedClick.preview && r.afterOccupiedClick.preview.valid === false && r.afterOccupiedClick.preview.reason === 'occupied' && r.afterOccupiedClick.ghostVisible && r.afterOccupiedClick.ghostHex === '#ff4455' && r.afterOccupiedClick.placed.length === 1 && r.afterOccupiedClick.doorCount === 2]);
  checks.push(['door animation duration is 0.5 s and the ghost clears when another hotbar item is equipped', (await page.evaluate(() => window.__island.deploy.doorDuration)) === 0.5 && r.cleanClosed.vm === 'axe' && r.cleanClosed.ghostVisible === false && r.cleanClosed.preview === null]);
  checks.push(['real E on a closed door starts opening: starts closed; angles advance gradually through many intermediate values, never instant', r.cleanClosed.placed[0].open === false && r.cleanClosed.placed[0].openT === 0 && r.cleanClosed.placed[0].colliderActive === true && openFirst && openMid.length >= 5 && openSeq.length >= 6 && openSeq.every((v, i) => i === 0 || v >= openSeq[i - 1] - 1e-9) && animLinear(openAfter.filter((s) => s.t >= openFirst.t), 1)]);
  checks.push(['opening completes in about 0.5 s of real elapsed animation time (measured first completed frame − keydown)', openDone && openElapsed >= 0.47 && openElapsed <= 0.57 && Math.abs(openMid[Math.floor(openMid.length / 2)].openT - 0.5) < 0.14]);
  checks.push(['open door is fully rotated to the open angle, state open, its collider removed so the doorway is passable', r.afterOpen.placed[0].open === true && r.afterOpen.placed[0].openT === 1 && near(r.afterOpen.placed[0].angle, -angle, 1e-9) && r.afterOpen.placed[0].colliderActive === false && r.afterOpen.placed[0].moving === false && openDone.collider === false]);
  checks.push(['second real E closes gradually from open: samples run through intermediate angles, decreasing monotonically to closed', closeFirst && closeMid.length >= 5 && closeSeq.length >= 6 && closeSeq.every((v, i) => i === 0 || v <= closeSeq[i - 1] + 1e-9) && animLinear(closeAfter.filter((s) => s.t >= closeFirst.t), -1)]);
  checks.push(['closing also takes about 0.5 s, ending at exact closed pose with collider restored', closeDone && closeElapsed >= 0.47 && closeElapsed <= 0.57 && Math.abs(closeMid[Math.floor(closeMid.length / 2)].openT - 0.5) < 0.14 && r.afterClose.placed[0].open === false && r.afterClose.placed[0].openT === 0 && r.afterClose.placed[0].angle === 0 && r.afterClose.placed[0].colliderActive === true]);
  checks.push(['looking away and pressing E does not operate the door', r.afterAwayE.placed[0].open === false && r.afterAwayE.placed[0].openT === 0 && r.aimAway.preview === null]);
  checks.push(['removing the doorway building piece removes its door and collider cleanly', r.removedHost.frameGone && r.removedHost.placed === 0 && r.removedHost.colliderStill === false && r.removedHost.deployGroupChildren === 0]);
  checks.push(['no page errors', errs.length === 0]);
  let failures = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failures++; }
  console.log('TIMING open=' + (openElapsed * 1000).toFixed(1) + 'ms close=' + (closeElapsed * 1000).toFixed(1) + 'ms openSeq=' + openSeq.map((v) => v.toFixed(3)).join(','));
  console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + ' (' + (checks.length - failures) + '/' + checks.length + ')');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
