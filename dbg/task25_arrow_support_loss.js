// Task 25 regression probe: arrows stuck into removable hosts must let go and
// fall to the ground when that host disappears, instead of hovering mid-air.
// Alice really fires a bow at a built wall, a living tree trunk and Bob. The
// wall is removed, the tree is felled with a real axe contact, and Bob leaves
// the room. Each arrow must detach, descend under gravity, settle as a normal
// pick-up-able drop, and remain landed for an observer/late joiner.
// Run: node dbg/task25_arrow_support_loss.js  (expects http://localhost:8021)
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const room = 'arrowsupport_' + Date.now();
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1850) : ''));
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
  const front = async (p, ms = 250) => {
    if (p.page.isClosed()) return;
    await p.page.bringToFront();
    await p.page.waitForFunction(() => document.visibilityState === 'visible', { timeout: 1800 }).catch(() => {});
    await sleep(ms);
  };
  const getState = (p) => ev(p, () => {
    const isl = window.__island, m = isl.multiplayer;
    return {
      id: m.id, online: m.online, started: isl.started, locked: document.pointerLockElement === isl.renderer.domElement,
      optionsOpen: isl.optionsOpen, vm: isl.vm, bowShots: isl.bow.shots, ammo: isl.bow.ammo,
      pos: isl.player.pos.toArray(), vitals: isl.vitals, hitStats: { ...isl.arrowHitStats },
      remotes: m.remotePlayers.map((r) => ({ id: r.id, name: r.name, ready: r.ready, alive: r.alive, health: r.health })),
      flying: isl.arrowProjectiles.length,
      drops: isl.inventory.dropped.filter((q) => q.arrow).map((q) => ({
        netUid: q.netUid || null, remote: !!q.remote, arrow: !!q.arrow, stuck: !!q.stuck, sleeping: !!q.sleeping,
        detached: !!q.detached, detachReason: q.detachReason || null, playerHit: !!q.playerHit,
        supportKind: q.supportKind || null, supportPoint: q.supportPoint || null,
        supportType: q.supportRef ? q.supportRef.t : null, hasSupportRef: !!q.supportRef,
        stuckTo: q.stuckTo || null, pos: q.mesh.position.toArray(), quat: q.mesh.quaternion.toArray(),
        inScene: !!q.mesh.parent, groundAt: isl.groundAt(q.mesh.position.x, q.mesh.position.z),
      })),
      keysDown: Object.keys(isl.keys).filter((k) => isl.keys[k]),
    };
  });
  const ensureControl = async (p) => {
    await front(p);
    let s = await getState(p);
    if (s.optionsOpen) { await p.page.keyboard.press('Escape'); await sleep(650); s = await getState(p); }
    if (!s.locked) { await p.page.mouse.click(640, 360); await sleep(750); }
    await sleep(100);
    return getState(p);
  };
  const place = (p, x, z, yaw = 0, pitch = 0) => ev(p, ({ x, z, yaw, pitch }) => {
    const isl = window.__island;
    isl.warp(x, z); isl.setYaw(yaw); isl.setPitch(pitch); isl.tick(0.001);
    isl.multiplayer.syncNow();
    return isl.player.pos.toArray();
  }, { x, z, yaw, pitch });

  // Aim camera at a world point, wait for the 20 Hz state stream, then use the
  // real right-button draw and left-button release to fire one arrow.
  async function aimAt(tx, ty, tz) {
    return ev(A, ({ tx, ty, tz }) => {
      const isl = window.__island, eye = isl.camera.position;
      const dx = tx - eye.x, dy = ty - eye.y, dz = tz - eye.z;
      isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); isl.tick(0.001);
      return { yaw: isl.yaw, pitch: isl.pitch, eye: eye.toArray() };
    }, { tx, ty, tz });
  }
  async function fireReal() {
    await front(A);
    if (!(await getState(A)).locked) await ensureControl(A);
    const before = (await getState(A)).drops.length;
    await A.page.mouse.down({ button: 'right' });
    const drawn = await A.page.waitForFunction(() => { const b = window.__island.bow; return b.ready && b.rmbHeld && b.chambered === 1; }, { timeout: 6000 }).then(() => true).catch(() => false);
    await A.page.mouse.down({ button: 'left' });
    await sleep(18);
    await A.page.mouse.up({ button: 'left' });
    await A.page.mouse.up({ button: 'right' });
    const landed = await A.page.waitForFunction(({ before }) => {
      const isl = window.__island; return isl.inventory.dropped.filter((q) => q.arrow).length > before && isl.arrowProjectiles.length === 0;
    }, { timeout: 5000 }, { before }).then(() => true).catch(() => false);
    await sleep(320);
    const state = await getState(A);
    return { drawn, landed, rec: state.drops[state.drops.length - 1], state };
  }

  // ---------- room, real gameplay and bow ----------
  const A = await mk('Alice'), B = await mk('Bob');
  let sa = await ensureControl(A), sb = await ensureControl(B);
  check('shooter Alice and observer Bob start real gameplay in the same shared room',
    sa.online && sb.online && sa.started && sb.started && sa.locked && sb.locked && sa.id !== sb.id,
    { a: { id: sa.id, started: sa.started, locked: sa.locked }, b: { id: sb.id, started: sb.started, locked: sb.locked } });
  await A.page.keyboard.press('Digit3');
  await sleep(700);
  sa = await getState(A);
  check('Alice equips the bow with her starting arrows', sa.vm === 'bow' && sa.ammo === 40 && sa.bowShots === 0, { vm: sa.vm, ammo: sa.ammo });

  // ---------- 1. built wall: real arrow, then the wall piece is removed ----------
  const wall = await ev(A, async () => {
    const isl = window.__island, Bld = isl.build;
    Bld.clearAll(); isl.warp(0, 3.5); isl.setYaw(0); isl.setPitch(0); isl.tick(0.001); isl.multiplayer.syncNow();
    await new Promise((r) => setTimeout(r, 220));
    const f = Bld.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const w = Bld.placeAt('wall', { type: 'wall', fid: f.piece.id, e: 2 });
    window.__t25wall = w.piece;
    return { fOk: f.ok, wOk: w.ok, wallId: w.piece && w.piece.id, mid: w.piece && w.piece.d.mid, ty: w.piece && w.piece.d.base + 1.45 };
  });
  await sleep(400); // let the remote piece replicate and Bob process it
  await front(A, 250);
  await aimAt(wall.mid[0], wall.ty, wall.mid[1]);
  await sleep(260);
  const wallShot = await fireReal();
  const wallRec = wallShot.rec;
  check('real bow shot sticks in the built wall and records that collider host at the impact point',
    wall.fOk && wall.wOk && wallShot.drawn && wallShot.landed && wallRec && wallRec.stuck && !wallRec.detached && !wallRec.playerHit &&
    wallRec.supportKind === 'collider' && wallRec.supportType === 4 && wallRec.hasSupportRef && wallRec.supportPoint && wallRec.supportPoint.length === 3,
    { wall, wallRec, flying: wallShot.state.flying });

  const removedWall = await ev(A, async () => {
    const isl = window.__island, rec = isl.inventory.dropped.filter((q) => q.arrow).slice(-1)[0];
    const before = rec.mesh.position.toArray();
    const ok = isl.build.removePieceById(window.__t25wall.id);
    await new Promise((r) => setTimeout(r, 100));
    return { ok, wallGone: !isl.build.pieces.some((p) => p.id === window.__t25wall.id), before, after: rec.mesh.position.toArray(), detached: !!rec.detached, stuck: !!rec.stuck, sleeping: !!rec.sleeping, reason: rec.detachReason, piecesLeft: isl.build.pieces.length };
  });
  const wallFall = await ev(A, async () => {
    const isl = window.__island, rec = isl.inventory.dropped.filter((q) => q.arrow).slice(-1)[0];
    const ys = [];
    for (let i = 0; i < 45; i++) { await new Promise((r) => setTimeout(r, 70)); ys.push(+rec.mesh.position.y.toFixed(4)); if (rec.sleeping) break; }
    return { ys, sleeping: rec.sleeping, detached: rec.detached, stuck: rec.stuck, pos: rec.mesh.position.toArray(), ground: isl.groundAt(rec.mesh.position.x, rec.mesh.position.z), inScene: !!rec.mesh.parent };
  });
  check('removing the wall immediately releases its arrow: stale stuck flag clears and the arrow enters falling physics',
    removedWall.ok && removedWall.wallGone && removedWall.detached && !removedWall.stuck && removedWall.reason === 'host-gone' && removedWall.after[1] < removedWall.before[1] + 1e-6,
    removedWall);
  check('the orphaned arrow falls under gravity and settles on the ground as a normal sleeping drop, not hovering at wall height',
    wallFall.detached && wallFall.sleeping && !wallFall.stuck && wallFall.inScene && wallFall.pos[1] < removedWall.before[1] - 0.45 && Math.abs(wallFall.pos[1] - wallFall.ground) <= 0.2 && wallFall.ys.length >= 2,
    { beforeY: removedWall.before[1], ...wallFall, dropFromStuck: +(removedWall.before[1] - wallFall.pos[1]).toFixed(3) });

  // Observer Bob: the same arrow is remote-owned for him, must detach and land.
  await front(B, 250);
  const bobSawFall = await B.page.waitForFunction(() => {
    const a = window.__island.inventory.dropped.find((q) => q.arrow);
    return a && a.detached && a.sleeping && !a.stuck ? { pos: a.mesh.position.toArray(), remote: !!a.remote, detached: !!a.detached, sleeping: !!a.sleeping, ground: window.__island.groundAt(a.mesh.position.x, a.mesh.position.z) } : false;
  }, { timeout: 5000 }).then((h) => h.jsonValue()).catch(() => null);
  check('observer Bob sees the wall arrow detach, fall and come to rest at the same low ground position',
    !!bobSawFall && bobSawFall.remote && bobSawFall.detached && bobSawFall.sleeping && bobSawFall.pos[1] < removedWall.before[1] - 0.45 && Math.abs(bobSawFall.pos[1] - bobSawFall.ground) <= 0.2,
    { bobSawFall, aliceFinal: wallFall.pos });

  // Late joiner receives the server's updated, no-longer-stuck position/state.
  await sleep(200);
  const C = await mk('Cara');
  const caraWall = await ev(C, () => {
    const isl = window.__island, a = isl.inventory.dropped.find((q) => q.arrow);
    return a ? { remote: !!a.remote, detached: !!a.detached, sleeping: !!a.sleeping, stuck: !!a.stuck, pos: a.mesh.position.toArray(), ground: isl.groundAt(a.mesh.position.x, a.mesh.position.z) } : null;
  });
  check('late joiner Cara restores the arrow as an already detached sleeping ground drop, never as a mid-air stuck arrow',
    !!caraWall && caraWall.remote && caraWall.detached && caraWall.sleeping && !caraWall.stuck && Math.abs(caraWall.pos[1] - caraWall.ground) <= 0.2 &&
    Math.hypot(caraWall.pos[0] - wallFall.pos[0], caraWall.pos[2] - wallFall.pos[2]) < 0.05,
    { caraWall, aliceFinal: wallFall.pos });

  // ---------- 1b. deployable clay furnace: real arrow, then pickup/removal ----------
  await front(A, 220);
  await ensureControl(A);
  const furnaceSetup = await ev(A, async () => {
    const isl = window.__island, base = isl.build.pieces.find((p) => p.type === 'foundation_sq');
    if (!base) return null;
    let obs = null;
    for (const [dx, dz] of [[-3, 0], [3, 0], [0, -3], [0, 3]]) {
      const r = isl.build.placeAt('foundation_sq', { type: 'foundation_sq', x: base.x + dx, z: base.z + dz, yaw: 0, snapTo: base.id });
      if (r.ok) { obs = r.piece; break; }
    }
    if (!obs) return { base: { x: base.x, z: base.z, maxY: base.maxY, type: base.type }, obs: null };
    isl.inventory.slots[29] = { id: 'furnace', count: 1 };
    isl.inventory.selectHotbar(5);
    isl.warp(obs.x, obs.z); isl.tick(0.001); isl.multiplayer.syncNow();
    await new Promise((r) => setTimeout(r, 250));
    const eye = isl.camera.position, tx = base.x, tz = base.z, ty = base.maxY + 0.012;
    const dx = tx - eye.x, dz = tz - eye.z;
    isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(ty - eye.y, Math.hypot(dx, dz))); isl.tick(0.001);
    await new Promise((r) => setTimeout(r, 240));
    isl.deploy.update(0);
    const pv = isl.deploy.preview;
    const dbg = { held: isl.deploy.held(), locked: !!document.pointerLockElement, hasControl: !!document.pointerLockElement || document.body.classList.contains('soft-locked'), selected: isl.inventory.selected, ghost: isl.deploy.ghostVisible, options: isl.optionsOpen, inv: isl.inventory.open, vm: isl.vm };
    const placed = pv && pv.valid ? isl.deploy.place() : false;
    const f = isl.deploy.furnaces[isl.deploy.furnaces.length - 1];
    isl.multiplayer.syncNow();
    if (f) window.__t25furnace = f;
    return { vm: isl.vm, dbg, base: { x: base.x, z: base.z, maxY: base.maxY, type: base.type }, obs: { x: obs.x, z: obs.z, maxY: obs.maxY }, eye: eye.toArray(), aim: { tx, ty, tz, yaw: isl.yaw, pitch: isl.pitch }, preview: pv && { type: pv.type, valid: pv.valid, x: pv.x, z: pv.z, base: pv.base }, placed, furnace: f ? { id: f.id, type: f.type, x: f.x, z: f.z, base: f.base, height: f.height, hasCollider: !!f.collider } : null };
  });
  await A.page.keyboard.press('Digit3');
  await sleep(700);
  if (furnaceSetup && furnaceSetup.furnace) {
    await aimAt(furnaceSetup.furnace.x, furnaceSetup.furnace.base + 0.68, furnaceSetup.furnace.z);
    await sleep(280);
  }
  const furnaceShot = furnaceSetup && furnaceSetup.furnace ? await fireReal() : { rec: null };
  const furnaceHit = furnaceSetup && furnaceSetup.furnace ? await ev(A, () => {
    const isl = window.__island, f = window.__t25furnace, rec = isl.inventory.dropped.filter((q) => q.arrow).slice(-1)[0];
    return { isFurnaceCollider: !!rec && rec.supportKind === 'collider' && rec.supportRef === f.collider, supportType: rec && rec.supportRef && rec.supportRef.t, furnaceFlag: !!(rec && rec.supportRef && rec.supportRef.furnace), stuck: !!rec.stuck, detached: !!rec.detached };
  }) : null;
  check('real bow shot sticks in a deployed clay furnace and records its deployable collider as the removable host',
    !!furnaceSetup && !!furnaceSetup.dbg && furnaceSetup.dbg.vm === 'furnace' && furnaceSetup.dbg.held === 'furnace' && furnaceSetup.placed && !!furnaceSetup.furnace && !!furnaceShot.rec && furnaceShot.rec.stuck && !furnaceShot.rec.detached &&
    !!furnaceHit && furnaceHit.isFurnaceCollider && furnaceHit.supportType === 0 && furnaceHit.furnaceFlag && furnaceHit.stuck && !furnaceHit.detached,
    { furnaceSetup, rec: furnaceShot.rec, furnaceHit });
  const furnaceGone = furnaceSetup && furnaceSetup.furnace ? await ev(A, async () => {
    const isl = window.__island, f = window.__t25furnace, rec = isl.inventory.dropped.filter((q) => q.arrow).slice(-1)[0];
    const beforeY = rec.mesh.position.y;
    const r = isl.deploy.pickUpFurnace(f);
    await new Promise((res) => setTimeout(res, 120));
    return { r: !!(r && (r.ok || r.pickedUp)), beforeY, afterY: rec.mesh.position.y, placedStill: isl.deploy.furnaces.some((q) => q.id === f.id), detached: !!rec.detached, stuck: !!rec.stuck, reason: rec.detachReason };
  }) : null;
  const furnaceFall = furnaceSetup && furnaceSetup.furnace ? await ev(A, async () => {
    const isl = window.__island, rec = isl.inventory.dropped.filter((q) => q.arrow).slice(-1)[0];
    for (let i = 0; i < 50; i++) { await new Promise((r) => setTimeout(r, 70)); if (rec.sleeping) break; }
    return { sleeping: rec.sleeping, detached: rec.detached, stuck: rec.stuck, pos: rec.mesh.position.toArray(), ground: isl.groundAt(rec.mesh.position.x, rec.mesh.position.z) };
  }) : null;
  check('removing the furnace releases its stuck arrow, which falls from the kiln and sleeps on the ground',
    !!furnaceGone && furnaceGone.r && !furnaceGone.placedStill && furnaceGone.detached && !furnaceGone.stuck && furnaceGone.reason === 'host-gone' && furnaceGone.afterY < furnaceGone.beforeY + 1e-6 &&
    !!furnaceFall && furnaceFall.detached && furnaceFall.sleeping && !furnaceFall.stuck && furnaceFall.pos[1] < furnaceGone.beforeY - 0.25 && Math.abs(furnaceFall.pos[1] - furnaceFall.ground) <= 0.2,
    { furnaceGone, furnaceFall });

  // ---------- 2. tree trunk: real arrow, then an actual axe felling ----------
  await front(A, 250);
  const treePick = await ev(A, () => {
    const isl = window.__island;
    let best = null, bestScore = Infinity;
    for (const t of isl.trees) {
      if (!t || t.state !== 'alive' || !t.col || !(t.col.r > 0)) continue;
      const x = t.base.x + 3, z = t.base.z;
      const h = isl.groundAt(x, z), d = Math.abs(h - isl.groundAt(t.base.x, t.base.z));
      if (d > 2.2) continue;
      const rough = Math.max(Math.abs(isl.groundAt(x + 0.8, z) - h), Math.abs(isl.groundAt(x - 0.8, z) - h), Math.abs(isl.groundAt(x, z + 0.8) - h), Math.abs(isl.groundAt(x, z - 0.8) - h));
      const score = rough + d * 0.2 + Math.hypot(t.base.x, t.base.z) * 0.0001;
      if (score < bestScore) { bestScore = score; best = t; }
    }
    if (!best) return null;
    window.__t25tree = best;
    isl.warp(best.base.x + 3, best.base.z); isl.setYaw(0); isl.setPitch(0); isl.tick(0.001); isl.multiplayer.syncNow();
    return { x: best.base.x, y: best.base.y, z: best.base.z, r: best.col.r, px: isl.player.pos.x, py: isl.player.pos.y, pz: isl.player.pos.z, score: bestScore };
  });
  await sleep(300);
  if (treePick) await aimAt(treePick.x, treePick.py + 1.25, treePick.z);
  await sleep(260);
  const treeShot = await fireReal();
  const treeRec = treeShot.rec;
  const treeHit = await ev(A, () => {
    const isl = window.__island, rec = isl.inventory.dropped.filter((q) => q.arrow).slice(-1)[0], t = window.__t25tree;
    return { isTargetCollider: rec && rec.supportKind === 'collider' && rec.supportRef === t.col, supportType: rec && rec.supportRef && rec.supportRef.t, supportR: rec && rec.supportRef && rec.supportRef.r, before: rec && rec.mesh.position.toArray(), state: t.state, health: t.health };
  });
  check('real arrow embeds in a living tree trunk and tracks that trunk collider as its removable host',
    !!treePick && treeShot.drawn && treeShot.landed && treeRec && treeRec.stuck && !treeRec.detached && treeHit.isTargetCollider && treeHit.supportType === 0 && treeHit.supportR > 0 && treeHit.state === 'alive',
    { treePick, treeRec, treeHit });

  const felled = await ev(A, async () => {
    const isl = window.__island, rec = isl.inventory.dropped.filter((q) => q.arrow).slice(-1)[0], t = window.__t25tree;
    t.health = 1; // one real axe contact shortens the 20-hit felling test
    isl.chopHit();
    await new Promise((r) => setTimeout(r, 120));
    return { state: t.state, colR: t.col.r, arrowDetached: !!rec.detached, arrowStuck: !!rec.stuck, arrowSleeping: !!rec.sleeping, reason: rec.detachReason, y: rec.mesh.position.y, beforeY: rec.mesh.position.y };
  });
  const treeFall = await ev(A, async () => {
    const isl = window.__island, rec = isl.inventory.dropped.filter((q) => q.arrow).slice(-1)[0];
    const ys = [];
    for (let i = 0; i < 50; i++) { await new Promise((r) => setTimeout(r, 70)); ys.push(+rec.mesh.position.y.toFixed(4)); if (rec.sleeping) break; }
    return { ys, sleeping: rec.sleeping, detached: rec.detached, pos: rec.mesh.position.toArray(), ground: isl.groundAt(rec.mesh.position.x, rec.mesh.position.z) };
  });
  check('real axe felling the trunk immediately drops its arrow (trunk collider disabled => host gone)',
    felled.state === 'falling' && felled.colR === 0 && felled.arrowDetached && !felled.arrowStuck && felled.reason === 'host-gone', felled);
  check('tree arrow falls to the ground and sleeps there instead of hanging where the trunk used to be',
    treeFall.detached && treeFall.sleeping && treeFall.ys.length >= 2 && treeFall.pos[1] < treeHit.before[1] - 0.35 && Math.abs(treeFall.pos[1] - treeFall.ground) <= 0.2,
    { stuckPos: treeHit.before, ...treeFall });

  // ---------- 3. embedded player: real server hit, then the victim disappears ----------
  await place(B, 139, 73, Math.PI / 2, 0);
  await sleep(260); await front(A, 250);
  await place(A, 133, 73, -Math.PI / 2, 0);
  await sleep(400);
  await ensureControl(A);
  const bobReady = await A.page.waitForFunction((id) => { const r = window.__island.multiplayer.remotePlayers.find((q) => q.id === id); return r && r.ready && r.alive && Math.abs(r.x - 139) < 0.05 && Math.abs(r.z - 73) < 0.05; }, { timeout: 5000 }, sb.id).then(() => true).catch(() => false);
  await ev(A, () => {
    const isl = window.__island, r = isl.multiplayer.remotePlayers.find((q) => q.name === 'Bob');
    r.model.updateMatrixWorld(true); isl.camera.updateMatrixWorld(true);
    const target = new isl.camera.position.constructor().setFromMatrixPosition(r.model.getObjectByName('torso').matrixWorld);
    const dx = target.x - isl.camera.position.x, dy = target.y - isl.camera.position.y, dz = target.z - isl.camera.position.z;
    isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); isl.tick(0.001);
  });
  await sleep(220);
  const beforeHits = (await getState(A)).hitStats.confirmedHits;
  const bobShot = await fireReal();
  const confirmedBob = await A.page.waitForFunction((n) => window.__island.arrowHitStats.confirmedHits > n, { timeout: 3000 }, beforeHits).then(() => true).catch(() => false);
  await sleep(270);
  const afterBobHit = await ev(A, () => {
    const isl = window.__island, rec = isl.inventory.dropped.filter((q) => q.arrow).slice(-1)[0];
    return { rec: { stuck: !!rec.stuck, detached: !!rec.detached, sleeping: !!rec.sleeping, stuckTo: rec.stuckTo || null, pos: rec.mesh.position.toArray(), stuckToType: typeof rec.stuckTo }, bobHealth: isl.multiplayer.remotePlayers.find((q) => q.name === 'Bob').health };
  });
  check('Alice really hits Bob and the server-confirmed arrow stays embedded in him before he disappears',
    bobReady && confirmedBob && bobShot.landed && afterBobHit.bobHealth === 60 && afterBobHit.rec.stuck && !afterBobHit.rec.detached && afterBobHit.rec.sleeping && afterBobHit.rec.stuckTo === sb.id,
    { bobReady, confirmedBob, hit: afterBobHit, hitStats: (await getState(A)).hitStats });

  await B.page.close();
  await front(A, 200);
  const playerLost = await A.page.waitForFunction(() => {
    const isl = window.__island, rec = isl.inventory.dropped.filter((q) => q.arrow).slice(-1)[0];
    return rec && rec.detached ? { detached: !!rec.detached, reason: rec.detachReason, stuck: !!rec.stuck, stuckTo: rec.stuckTo || null, pos: rec.mesh.position.toArray() } : false;
  }, { timeout: 5000 }).then((h) => h.jsonValue()).catch(() => null);
  const playerFall = await ev(A, async () => {
    const isl = window.__island, rec = isl.inventory.dropped.filter((q) => q.arrow).slice(-1)[0];
    for (let i = 0; i < 50; i++) { await new Promise((r) => setTimeout(r, 70)); if (rec.sleeping) break; }
    return { sleeping: rec.sleeping, detached: rec.detached, stuck: rec.stuck, pos: rec.mesh.position.toArray(), ground: isl.groundAt(rec.mesh.position.x, rec.mesh.position.z), bobStillListed: isl.multiplayer.remotePlayers.some((r) => r.name === 'Bob') };
  });
  check('when Bob leaves, the arrow embedded in him detaches with reason player-gone instead of hanging in empty air',
    !!playerLost && playerLost.detached && playerLost.reason === 'player-gone' && !playerLost.stuck && playerLost.stuckTo === null && !playerFall.bobStillListed, { playerLost, playerFall });
  check('the disconnected player\'s arrow falls from torso height and comes to rest on the ground as a normal drop',
    playerFall.detached && playerFall.sleeping && Math.abs(playerFall.pos[1] - playerFall.ground) <= 0.2 && playerFall.pos[1] < afterBobHit.rec.pos[1] - 0.6,
    { embeddedPos: afterBobHit.rec.pos, ...playerFall, fell: +(afterBobHit.rec.pos[1] - playerFall.pos[1]).toFixed(3) });

  // ---------- 4. terrain is permanent: a normal ground arrow must remain stuck ----------
  await front(A, 200);
  await ev(A, () => { const isl = window.__island; isl.build.clearAll(); });
  await sleep(250);
  await place(A, 0, 0, 0, -1.25);
  await sleep(260);
  const groundShot = await fireReal();
  const groundRec = groundShot.rec;
  await sleep(450);
  const groundStill = await getState(A);
  const groundAfter = groundStill.drops[groundStill.drops.length - 1];
  check('control: an arrow in permanent terrain stays stuck and sleeping, with no false detachment',
    groundShot.drawn && groundShot.landed && groundRec && groundRec.stuck && !groundRec.detached && groundRec.sleeping && groundRec.supportKind === 'terrain' && groundAfter && groundAfter.stuck && !groundAfter.detached && groundAfter.sleeping && Math.abs(groundAfter.pos[1] - groundRec.pos[1]) < 1e-6,
    { fired: groundRec, later: groundAfter });

  check('all browser clients stayed free of console/page errors and no movement keys remain latched',
    allErrs.every((e) => e.length === 0) && (await getState(A)).keysDown.length === 0 && (await getState(C)).keysDown.length === 0,
    { errors: allErrs, alice: (await getState(A)).keysDown, cara: (await getState(C)).keysDown });

  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
