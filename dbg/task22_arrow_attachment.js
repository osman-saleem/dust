// Task 22 regression probe: an arrow that hits a player must stay embedded in
// that player and follow them. Alice fires a real RMB/LMB bow shot at Bob while
// Cara observes. After the hit Bob really walks with S and turns; the stuck
// arrow must move/rotate with him for the shooter, victim and observer, a late
// joiner must find it still in Bob (not at the old impact point), and Bob must
// be able to pick up the arrow while it is embedded. Run: node dbg/task22_arrow_attachment.js
// Optional SHOT=1 saves dbg/task22_arrow_stuck_to_moved_player.png.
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
  const room = 'arrowattach_' + Date.now();
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 1900); } catch (e) { return String(detail); } })() : ''));
  };
  const allErrs = [];
  async function mk(name) {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720 });
    const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    await page.goto(`${BASE}/index.html?room=${room}&name=${name}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.multiplayer && window.__island.vitals', { timeout: 60000 });
    await page.waitForFunction('window.__island.multiplayer.online === true', { timeout: 15000 });
    await sleep(300);
    const p = { page, errs, name };
    allErrs.push(errs);
    return p;
  }
  const ev = (p, fn, ...args) => p.page.evaluate(fn, ...args);
  const front = async (p, ms = 300) => {
    await p.page.bringToFront();
    await p.page.waitForFunction(() => document.visibilityState === 'visible', { timeout: 1800 }).catch(() => {});
    await sleep(ms);
  };
  // Headless background tabs may pause requestAnimationFrame. Bring a page
  // forward for its own world/pickup update before reading its rendered state.
  const visibleState = async (p, ms = 500) => { await front(p, ms); return getState(p); };
  const getState = (p) => ev(p, () => {
    const isl = window.__island, m = isl.multiplayer;
    const remotes = {};
    for (const r of m.remotePlayers) remotes[r.name] = {
      id: r.id, ready: r.ready, x: r.x, y: r.y, z: r.z, health: r.health, alive: r.alive,
      modelYaw: r.model ? r.model.rotation.y : null,
    };
    return {
      id: m.id, name: m.name, online: m.online, pos: isl.player.pos.toArray(), yaw: isl.yaw, pitch: isl.pitch,
      vm: isl.vm, bow: { ...isl.bow }, hitStats: { ...isl.arrowHitStats }, vitals: isl.vitals, remotes,
      flying: isl.arrowProjectiles.length, remoteArrows: m.remoteArrows.length,
      drops: isl.inventory.dropped.filter((q) => q.arrow).map((q) => ({
        netUid: q.netUid || null, remote: !!q.remote, stuck: !!q.stuck, sleeping: !!q.sleeping, playerHit: !!q.playerHit,
        stuckTo: q.stuckTo || null,
        embedPos: Array.isArray(q.embedPos) ? q.embedPos.slice() : null,
        embedQuat: Array.isArray(q.embedQuat) ? q.embedQuat.slice() : null,
        pos: q.mesh.position.toArray(), quat: q.mesh.quaternion.toArray(), inScene: !!q.mesh.parent,
      })),
      started: isl.started, locked: document.pointerLockElement === isl.renderer.domElement, optionsOpen: isl.optionsOpen,
      keysDown: Object.keys(isl.keys).filter((k) => isl.keys[k]), targetIsArrow: !!(isl.inventory.target && isl.inventory.target.arrow),
      pickupText: document.getElementById('pickup').textContent,
    };
  });
  const ensureControl = async (p) => {
    await front(p);
    let s = await getState(p);
    if (s.optionsOpen) { await p.page.keyboard.press('Escape'); await sleep(650); s = await getState(p); }
    if (!s.locked) { await p.page.mouse.click(640, 360); await sleep(750); }
    await sleep(120);
    return getState(p);
  };
  const place = (p, x, z, yaw = 0, pitch = 0) => ev(p, ({ x, z, yaw, pitch }) => {
    const isl = window.__island;
    isl.warp(x, z); isl.setYaw(yaw); isl.setPitch(pitch); isl.tick(0.001);
    if (isl.multiplayer.online) isl.multiplayer.syncNow();
    return { pos: isl.player.pos.toArray(), yaw: isl.yaw };
  }, { x, z, yaw, pitch });
  const sub = (a, b) => a.map((v, i) => v - b[i]);
  const len = (v) => Math.hypot(...v);
  const dist = (a, b) => len(sub(a, b));
  const r3 = (a) => a && a.map((v) => +v.toFixed(4));
  const quatDot = (a, b) => Math.abs(a.reduce((sum, v, i) => sum + v * b[i], 0));
  const brief = (s) => s && ({ id: s.id, pos: r3(s.pos), yaw: s.yaw, health: s.vitals.health, remotes: s.remotes, drops: s.drops.map((d) => ({ stuckTo: d.stuckTo, remote: d.remote, embedPos: r3(d.embedPos), pos: r3(d.pos) })), targetIsArrow: s.targetIsArrow, bow: s.bow && { ammo: s.bow.ammo, shots: s.bow.shots } });
  const hasEmbed = (d) => d && d.stuckTo && Array.isArray(d.embedPos) && d.embedPos.length === 3 && d.embedPos.every(Number.isFinite) && Array.isArray(d.embedQuat) && d.embedQuat.length === 4 && d.embedQuat.every(Number.isFinite);
  let C = null, D = null;

  // ---------- shared room, clear lane, real bow shot ----------
  const A = await mk('Alice'), B = await mk('Bob');
  C = await mk('Cara');
  let sa = await ensureControl(A), sb = await ensureControl(B), sc = await ensureControl(C);
  check('shooter, victim and observer start in the same shared room with real pointer-lock gameplay',
    sa.online && sb.online && sc.online && sa.started && sb.started && sc.started && sa.locked && sb.locked && sc.locked && new Set([sa.id, sb.id, sc.id]).size === 3,
    { ids: [sa.id, sb.id, sc.id], started: [sa.started, sb.started, sc.started], locked: [sa.locked, sb.locked, sc.locked] });
  const targetSpot = { x: 139, z: 73 }, shooterSpot = { x: 133, z: 73 };
  await place(B, targetSpot.x, targetSpot.z, Math.PI / 2, 0);
  await sleep(250);
  await front(A, 250);
  await place(A, shooterSpot.x, shooterSpot.z, -Math.PI / 2, 0);
  const bobSeen = await A.page.waitForFunction((id) => {
    const r = window.__island.multiplayer.remotePlayers.find((q) => q.id === id);
    return r && r.name === 'Bob' && r.ready && Math.abs(r.x - 139) < 0.05 && Math.abs(r.z - 73) < 0.05;
  }, { timeout: 5000 }, sb.id).then(() => true).catch(() => false);
  await sleep(400);
  await ensureControl(A);
  await A.page.keyboard.press('Digit3');
  await sleep(750);
  sa = await getState(A);
  check('Alice equips the bow with 40 arrows and sees Bob ready on the verified clear lane', bobSeen && sa.vm === 'bow' && sa.bow.ammo === 40 && sa.bow.shots === 0 && sa.hitStats.hits === 0 && sa.remotes.Bob && sa.remotes.Bob.ready,
    { bobSeen, bow: sa.bow, hitStats: sa.hitStats, bob: sa.remotes.Bob });

  const aim = await ev(A, () => {
    const isl = window.__island, r = isl.multiplayer.remotePlayers.find((q) => q.name === 'Bob');
    r.model.updateMatrixWorld(true); isl.camera.updateMatrixWorld(true);
    const mesh = r.model.getObjectByName('torso');
    const target = new isl.camera.position.constructor().setFromMatrixPosition(mesh.matrixWorld);
    const cam = isl.camera.position.clone();
    const dx = target.x - cam.x, dy = target.y - cam.y, dz = target.z - cam.z;
    isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); isl.tick(0.001);
    isl.camera.updateMatrixWorld(true);
    return { target: target.toArray(), distance: Math.hypot(dx, dy, dz) };
  });
  await sleep(180);
  await A.page.mouse.down({ button: 'right' });
  const drawn = await A.page.waitForFunction(() => { const b = window.__island.bow; return b.ready === true && b.rmbHeld && b.chambered === 1 && b.drawT >= b.drawTime; }, { timeout: 6000 }).then(() => true).catch(() => false);
  await A.page.mouse.down({ button: 'left' });
  await sleep(18);
  await A.page.mouse.up({ button: 'left' });
  await A.page.waitForFunction(() => window.__island.arrowHitStats.hits >= 1, { timeout: 5000 }).catch(() => {});
  await A.page.mouse.up({ button: 'right' });
  const confirmed = await A.page.waitForFunction(() => window.__island.arrowHitStats.confirmedHits >= 1, { timeout: 3000 }).then(() => true).catch(() => false);
  await sleep(500);
  let a0 = await getState(A), b0 = await getState(B), c0 = await getState(C);
  check('real RMB draw + LMB release hits Bob\'s torso for a server-confirmed 40 damage (100 -> 60 health)',
    drawn && aim.distance > 5 && confirmed && a0.hitStats.hits === 1 && a0.hitStats.confirmedHits === 1 && a0.hitStats.bodyHits === 1 && a0.hitStats.lastTarget === sb.id && a0.hitStats.lastDamage === 40 && a0.hitStats.lastServerHealth === 60 && a0.hitStats.lastMesh !== 'neck' &&
    a0.bow.shots === 1 && a0.bow.ammo === 39 && b0.vitals.health === 60 && b0.vitals.alive === true && a0.remotes.Bob.health === 60 && c0.remotes.Bob.health === 60,
    { drawn, aim, confirmed, hit: a0.hitStats, aliceBow: a0.bow, bob: b0.vitals, seenByAlice: a0.remotes.Bob, seenByCara: c0.remotes.Bob });
  check('the shot stops as one shared embedded arrow on Alice, Bob and Cara; it records the victim and a player-local anchor',
    [a0, b0, c0].every((s) => s.flying === 0 && s.remoteArrows === 0 && s.drops.length === 1 && s.drops[0].stuck === true && s.drops[0].sleeping === true && s.drops[0].inScene && hasEmbed(s.drops[0]) && s.drops[0].stuckTo === sb.id) &&
    a0.drops[0].remote === false && b0.drops[0].remote === true && c0.drops[0].remote === true &&
    a0.drops[0].netUid === b0.drops[0].netUid && a0.drops[0].netUid === c0.drops[0].netUid &&
    a0.drops[0].embedPos.every((v, i) => Math.abs(v - b0.drops[0].embedPos[i]) < 1e-9) && b0.drops[0].embedPos.every((v, i) => Math.abs(v - c0.drops[0].embedPos[i]) < 1e-9),
    { alice: a0.drops, bob: b0.drops, cara: c0.drops, bobId: sb.id });

  // ---------- real movement: Bob backpedals east with S ----------
  await front(B, 300);
  await ensureControl(B);
  const bPre = await getState(B);
  await B.page.keyboard.down('KeyS');
  await sleep(850);
  await B.page.keyboard.up('KeyS');
  await sleep(1100);
  let bMove = await visibleState(B, 350);
  let aMove = await visibleState(A, 550);
  let cMove = await visibleState(C, 550);
  const dBobMove = sub(bMove.pos, bPre.pos);
  const dArrowBob = sub(bMove.drops[0].pos, b0.drops[0].pos);
  const dArrowAlice = sub(aMove.drops[0].pos, a0.drops[0].pos);
  const dBobAlice = sub([aMove.remotes.Bob.x, aMove.remotes.Bob.y, aMove.remotes.Bob.z], [a0.remotes.Bob.x, a0.remotes.Bob.y, a0.remotes.Bob.z]);
  const dArrowCara = sub(cMove.drops[0].pos, c0.drops[0].pos);
  const dBobCara = sub([cMove.remotes.Bob.x, cMove.remotes.Bob.y, cMove.remotes.Bob.z], [c0.remotes.Bob.x, c0.remotes.Bob.y, c0.remotes.Bob.z]);
  check('real held S moves Bob more than a metre while health remains 60 and no arrow becomes a free/flying projectile',
    len(dBobMove) > 1 && bMove.vitals.health === 60 && bMove.keysDown.length === 0 && [aMove, bMove, cMove].every((s) => s.flying === 0 && s.remoteArrows === 0 && s.drops.length === 1 && s.drops[0].sleeping === true && s.drops[0].stuck === true && s.drops[0].stuckTo === sb.id),
    { move: r3(dBobMove), bobBefore: r3(bPre.pos), bobAfter: r3(bMove.pos), aliceSeesBob: r3([aMove.remotes.Bob.x, aMove.remotes.Bob.y, aMove.remotes.Bob.z]), drops: [aMove.drops.length, bMove.drops.length, cMove.drops.length] });
  check('Bob\'s own embedded arrow translates exactly with his moved body instead of floating at the old impact point',
    dist(dArrowBob, dBobMove) < 1e-4 && len(dArrowBob) > 1 && quatDot(bMove.drops[0].quat, b0.drops[0].quat) > 0.999999,
    { bobMove: r3(dBobMove), bobArrowMove: r3(dArrowBob), error: +dist(dArrowBob, dBobMove).toFixed(6), quatDot: +quatDot(bMove.drops[0].quat, b0.drops[0].quat).toFixed(7) });
  check('shooter Alice and observer Cara each see the arrow travel the same world displacement as Bob\'s body',
    len(dArrowAlice) > 1 && len(dArrowCara) > 1 && dist(dArrowAlice, dBobAlice) < 0.12 && dist(dArrowCara, dBobCara) < 0.12 && dist(dArrowAlice, dBobMove) < 0.12 && dist(dArrowCara, dBobMove) < 0.12 && quatDot(aMove.drops[0].quat, a0.drops[0].quat) > 0.99999 && quatDot(cMove.drops[0].quat, c0.drops[0].quat) > 0.99999,
    { alice: { arrowMove: r3(dArrowAlice), bobMove: r3(dBobAlice), error: +dist(dArrowAlice, dBobAlice).toFixed(4), quatDot: +quatDot(aMove.drops[0].quat, a0.drops[0].quat).toFixed(6) }, cara: { arrowMove: r3(dArrowCara), bobMove: r3(dBobCara), error: +dist(dArrowCara, dBobCara).toFixed(4), quatDot: +quatDot(cMove.drops[0].quat, c0.drops[0].quat).toFixed(6) } });

  // Optional visual evidence: Alice looks at the moved Bob with the arrow still in him.
  if (process.env.SHOT) {
    await front(A, 250);
    await ev(A, () => {
      const isl = window.__island, r = isl.multiplayer.remotePlayers.find((q) => q.name === 'Bob');
      r.model.updateMatrixWorld(true);
      const target = new isl.camera.position.constructor().setFromMatrixPosition(r.model.getObjectByName('torso').matrixWorld);
      const cam = isl.camera.position.clone();
      const dx = target.x - cam.x, dy = target.y - cam.y, dz = target.z - cam.z;
      isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); isl.tick(0.001);
      isl.camera.updateMatrixWorld(true);
    });
    await sleep(220);
    await A.page.screenshot({ path: path.join(__dirname, 'task22_arrow_stuck_to_moved_player.png') });
  }

  // ---------- late joiner sees the arrow already in the moved target ----------
  D = await mk('Dina');
  let d0 = await visibleState(D, 500);
  check('late joiner Dina receives Bob at his moved position and the arrow already embedded in him, not at the old hit spot',
    d0.remotes.Bob && d0.remotes.Bob.ready && d0.remotes.Bob.health === 60 && dist([d0.remotes.Bob.x, d0.remotes.Bob.y, d0.remotes.Bob.z], bMove.pos) < 0.08 &&
    d0.drops.length === 1 && d0.drops[0].remote === true && d0.drops[0].stuck === true && d0.drops[0].stuckTo === sb.id && hasEmbed(d0.drops[0]) && d0.drops[0].inScene &&
    dist(d0.drops[0].pos, bMove.drops[0].pos) < 0.08 && dist(d0.drops[0].pos, b0.drops[0].pos) > 1 &&
    d0.drops[0].embedPos.every((v, i) => Math.abs(v - bMove.drops[0].embedPos[i]) < 1e-9) && d0.drops[0].embedQuat.every((v, i) => Math.abs(v - bMove.drops[0].embedQuat[i]) < 1e-6),
    { dinaSeesBob: d0.remotes.Bob, bobPos: r3(bMove.pos), dinaArrow: d0.drops[0], distanceFromOldHit: +dist(d0.drops[0].pos, b0.drops[0].pos).toFixed(3) });

  // ---------- turn in place: the arrow must rotate around the player, not stay world-static ----------
  await front(B, 220);
  const bTurnBefore = await visibleState(B, 350), aTurnBefore = await visibleState(A, 500), dTurnBefore = await visibleState(D, 500);
  await front(B, 250);
  const newYaw = Math.PI / 2 + 0.9;
  await ev(B, (yaw) => { window.__island.setYaw(yaw); window.__island.multiplayer.syncNow(); }, newYaw);
  await sleep(500);
  const bTurnAfter = await visibleState(B, 350);
  const aTurnAfter = await visibleState(A, 650);
  const cTurnAfter = await visibleState(C, 600);
  const dTurnAfter = await visibleState(D, 650);
  const turnArrowBob = sub(bTurnAfter.drops[0].pos, bTurnBefore.drops[0].pos);
  const turnArrowAlice = sub(aTurnAfter.drops[0].pos, aTurnBefore.drops[0].pos);
  const turnArrowDina = sub(dTurnAfter.drops[0].pos, dTurnBefore.drops[0].pos);
  check('turning Bob in place rotates his attached arrow and its orientation with his body on victim, shooter and observer views',
    Math.abs(bTurnAfter.yaw - bTurnBefore.yaw) > 0.8 && dist(bTurnAfter.pos, bTurnBefore.pos) < 0.02 && len(turnArrowBob) > 0.2 && quatDot(bTurnAfter.drops[0].quat, bTurnBefore.drops[0].quat) < 0.96 &&
    len(turnArrowAlice) > 0.2 && dist(turnArrowAlice, turnArrowBob) < 0.08 && quatDot(aTurnAfter.drops[0].quat, aTurnBefore.drops[0].quat) < 0.97 &&
    len(turnArrowDina) > 0.2 && dist(turnArrowDina, turnArrowBob) < 0.08 && cTurnAfter.drops.length === 1 && cTurnAfter.drops[0].stuckTo === sb.id,
    { yaw: [bTurnBefore.yaw, bTurnAfter.yaw], bob: { bodyMove: dist(bTurnAfter.pos, bTurnBefore.pos), arrowMove: r3(turnArrowBob), quatBefore: r3(bTurnBefore.drops[0].quat), quatAfter: r3(bTurnAfter.drops[0].quat) }, alice: { arrowMove: r3(turnArrowAlice), quatDot: +quatDot(aTurnAfter.drops[0].quat, aTurnBefore.drops[0].quat).toFixed(5) }, dina: { arrowMove: r3(turnArrowDina) }, caraStuckTo: cTurnAfter.drops[0] && cTurnAfter.drops[0].stuckTo });

  // Face west again so the embedded arrow sits directly ahead for Bob's real pickup.
  await ev(B, (yaw) => { window.__island.setYaw(yaw); window.__island.multiplayer.syncNow(); }, Math.PI / 2);
  await sleep(700);
  await front(B, 250);
  let bAim = await ensureControl(B);
  const aimPickup = await ev(B, () => {
    const isl = window.__island, rec = isl.inventory.dropped.find((q) => q.arrow);
    if (!rec) return { error: 'no embedded arrow to aim at' };
    const p = rec.mesh.position, cam = isl.camera.position;
    const dx = p.x - cam.x, dy = p.y - cam.y, dz = p.z - cam.z;
    const pitch = Math.atan2(dy, Math.hypot(dx, dz));
    isl.setPitch(pitch); isl.tick(0.001); isl.camera.updateMatrixWorld(true);
    return { pitch, arrowPos: p.toArray(), cam: cam.toArray(), distance: Math.hypot(dx, dy, dz), yaw: isl.yaw };
  });
  const targetReady = await B.page.waitForFunction(() => !!(window.__island.inventory.target && window.__island.inventory.target.arrow), { timeout: 4000 }).then(() => true).catch(() => false);
  const bPickupBefore = await getState(B);
  if (targetReady) await B.page.keyboard.press('KeyE');
  await sleep(850);
  const bFinal = await visibleState(B, 350);
  const aFinal = await visibleState(A, 600), cFinal = await visibleState(C, 600), dFinal = await visibleState(D, 600);
  check('victim Bob can really aim at and press E to pick up the still-embedded arrow; it adds one arrow to his inventory',
    targetReady && bPickupBefore.targetIsArrow === true && bPickupBefore.locked === true && bPickupBefore.vitals.health === 60 && bPickupBefore.bow.ammo === 40 && bFinal.bow.ammo === 41 && bFinal.drops.length === 0 && bFinal.targetIsArrow === false,
    { aim: aimPickup, targetReady, before: { ammo: bPickupBefore.bow.ammo, target: bPickupBefore.targetIsArrow, prompt: bPickupBefore.pickupText, locked: bPickupBefore.locked }, after: { ammo: bFinal.bow.ammo, drops: bFinal.drops.length, target: bFinal.targetIsArrow } });
  const finalDetail = (s) => ({
    drops: s.drops.length, flying: s.flying, remoteArrows: s.remoteArrows, health: s.vitals.health,
    bobHeard: s.remotes.Bob ? s.remotes.Bob.health : null, optionsOpen: s.optionsOpen, keys: s.keysDown,
  });
  const finalStates = [aFinal, bFinal, cFinal, dFinal];
  check('picking the embedded arrow up removes it from every other player\'s world and leaves all four clients error-free',
    [aFinal, cFinal, dFinal].every((s) => s.drops.length === 0 && s.flying === 0 && s.remoteArrows === 0) && aFinal.vitals.health === 100 && cFinal.vitals.health === 100 && dFinal.remotes.Bob && dFinal.remotes.Bob.health === 60 &&
    // Background observers may legitimately get the options dialog when
    // focus changes release their pointer lock; that UI state is unrelated to
    // arrow pickup. Gameplay keys must not remain latched for anyone.
    allErrs.every((e) => e.length === 0) && finalStates.every((s) => s.keysDown.length === 0),
    { states: finalStates.map(finalDetail), errors: allErrs.map((e) => e.slice(0, 4)) });

  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
