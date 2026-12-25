// Task 13 probe: real multi-client WebSocket shared world.
// Run: node dbg/task13_multiplayer.js   (expects the Dust server on :8021)
// Optional: SHOT=1 node dbg/task13_multiplayer.js
const path = require('path');
const puppeteer = require('./virtual_input');
const { grantLegacyKit } = require('./probe_kit');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const room = 'probe13-' + Date.now();
  const checks = [];
  function check(name, ok, detail) {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 1600); } catch (e) { return String(detail); } })()));
  }
  async function mk(name) {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720 });
    const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    await page.goto(`${BASE}/index.html?room=${room}&name=${name}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.multiplayer', { timeout: 60000 });
    await page.waitForFunction('window.__island.multiplayer.online === true', { timeout: 15000 });
    return { page, errs, name };
  }
  const ev = (p, fn, arg) => p.page.evaluate(fn, arg);
  const front = async (p, ms = 300) => {
    await p.page.bringToFront();
    await p.page.waitForFunction(() => document.visibilityState === 'visible', { timeout: 1500 }).catch(() => {});
    await sleep(ms);
  };
  const near = (a, b, tol = 0.05) => Math.abs(a - b) <= tol;
  const pythag = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  const A = await mk('Alice');
  const B = await mk('Bob');
  // Base-game handoff: fresh joins are Rock+Torch only. Restore the historical
  // 20-stack starter kit as an explicit fixture so the tool/bow/door/furnace
  // replication checks keep exercising the same equipment as before.
  await grantLegacyKit(A.page);
  await grantLegacyKit(B.page);
  await front(A, 400);
  const a0 = await ev(A, () => {
    const isl = window.__island, m = isl.multiplayer;
    document.getElementById('overlay').style.display = 'none';
    const rows = document.querySelectorAll('#mp-players .mp-player');
    return {
      id: m.id, online: m.online, count: m.playerCount, status: document.getElementById('mp-status-text').textContent,
      hudStatus: document.getElementById('multiplayer-hud').dataset.status,
      hudCount: document.getElementById('mp-count').textContent, rows: rows.length,
      hudText: document.getElementById('multiplayer-hud').innerText,
      pos: isl.player.pos.toArray(), remotes: m.remotePlayers.map((r) => ({
        id: r.id, name: r.name, ready: r.ready, x: r.x, y: r.y, z: r.z, modelName: r.model.name,
        modelKind: r.model.userData.playerModel, meshes: (() => { let n = 0, boxes = 0; r.model.traverse((o) => { if (o.isMesh) { n++; if (o.geometry.type === 'BoxGeometry') boxes++; } }); return { n, boxes }; })(),
        // Base-game handoff: the blocky avatar now carries the full tool family
        // (metal + stone axes/pickaxes, rock, torch), so the old fixed 64-box
        // count grew; assert every part is still a box-built 3D mesh and the new
        // held-tool groups exist instead of pinning the old total.
        toolGroups: ['held-axe', 'held-pickaxe', 'held-stone-axe', 'held-stone-pickaxe', 'held-rock', 'held-torch'].filter((n) => !!r.model.getObjectByName(n)),
        inScene: !!r.model.parent, anim: r.animation,
      })),
    };
  });
  await front(B, 400);
  const b0 = await ev(B, () => {
    const m = window.__island.multiplayer;
    return {
      id: m.id, online: m.online, count: m.playerCount,
      status: document.getElementById('mp-status-text').textContent,
      hudCount: document.getElementById('mp-count').textContent,
      rows: document.querySelectorAll('#mp-players .mp-player').length,
      remotes: m.remotePlayers.map((r) => ({ id: r.id, name: r.name, ready: r.ready, x: r.x, y: r.y, z: r.z, inScene: !!r.model.parent, modelName: r.model.name })),
    };
  });
  check('two real browser clients connect to the same shared room', a0.online && b0.online && a0.id !== b0.id && a0.id === b0.remotes[0].id && b0.id === a0.remotes[0].id, { a0: a0.id, b0: b0.id });
  check('each client gets a live roster and shared-world HUD', a0.count === 2 && b0.count === 2 && a0.rows === 2 && b0.rows === 2 && a0.status === 'Online' && b0.status === 'Online' && /2 explorers/.test(a0.hudCount) && /2 explorers/.test(b0.hudCount) && a0.hudText.includes('Bob') && a0.hudText.includes('Alice'), { a0: a0.hudText, b0: b0.hudText });
  check('the other player is a real blocky 3D model in the scene, not a billboard or HUD-only entry', a0.remotes.length === 1 && a0.remotes[0].ready && a0.remotes[0].inScene && a0.remotes[0].modelKind === 'blocky-voxel-player' && a0.remotes[0].meshes.n >= 64 && a0.remotes[0].meshes.n === a0.remotes[0].meshes.boxes && a0.remotes[0].toolGroups.length === 6 && b0.remotes[0].inScene && b0.remotes[0].modelName.startsWith('remote-player-'), a0.remotes[0]);
  check('remote avatar is spawned at the same world position as the real player', pythag(a0.remotes[0] && [a0.remotes[0].x, a0.remotes[0].y, a0.remotes[0].z], a0.pos) < 0.08 && pythag(b0.remotes[0] && [b0.remotes[0].x, b0.remotes[0].y, b0.remotes[0].z], a0.pos) < 0.08, { apos: a0.pos, ar: a0.remotes[0], br: b0.remotes[0] });

  // ---------- movement, walk / jump / tool / bow animations ----------
  await front(A, 250);
  await ev(A, () => { const isl = window.__island; isl.inventory.setLocked(true); isl.setYaw(0); isl.setPitch(0); for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space']) isl.keys[k] = false; });
  const moveBefore = await ev(A, () => window.__island.player.pos.toArray());
  await A.page.keyboard.down('KeyW');
  await sleep(950);
  const moveAfter = await ev(A, () => { const isl = window.__island; isl.multiplayer.syncNow(); return { pos: isl.player.pos.toArray(), speed: Math.hypot(isl.player.vel.x, isl.player.vel.z) }; });
  await front(B, 0);
  const walkSamples = [];
  for (let i = 0; i < 6; i++) { await sleep(110); walkSamples.push(await ev(B, () => { const r = window.__island.multiplayer.remotePlayers[0]; return { x: r.x, z: r.z, anim: r.animation, target: r.target }; })); }
  const walkDistA = Math.hypot(moveAfter.pos[0] - moveBefore[0], moveAfter.pos[2] - moveBefore[2]);
  const walkMovedB = Math.hypot(walkSamples[0].x - b0.remotes[0].x, walkSamples[0].z - b0.remotes[0].z);
  check('walking moves the local player several metres', walkDistA > 1.2 && moveAfter.speed > 1, { dist: walkDistA, speed: moveAfter.speed });
  check('the other client sees the player move in real time', walkMovedB > 0.8 && Math.hypot(walkSamples.at(-1).x - moveAfter.pos[0], walkSamples.at(-1).z - moveAfter.pos[2]) < 0.6, { walkMovedB, aPos: moveAfter.pos, bSeen: walkSamples.at(-1) });
  check('remote walk animation is procedurally animated (moving blend, swinging legs, tool in hand)', walkSamples.some((s) => s.anim && s.anim.moving && s.anim.movingBlend > 0.2 && Math.abs(s.anim.legLeft) > 0.05) && walkSamples.some((s) => s.target && s.target.tool === 'axe'), walkSamples.map((s) => s.anim));
  if (process.env.SHOT) await B.page.screenshot({ path: path.join(__dirname, 'task13_shared_walk.png') });
  await front(A, 180);
  await A.page.keyboard.up('KeyW').catch(() => {});
  const landed0 = await ev(A, () => { const isl = window.__island; for (const k in isl.keys) isl.keys[k] = false; isl.multiplayer.syncNow(); return isl.player.pos.toArray(); });
  await sleep(250);
  await front(B, 350);
  const stopped = await ev(B, () => { const r = window.__island.multiplayer.remotePlayers[0]; return { x: r.x, z: r.z, anim: r.animation, target: r.target }; });
  check('stopping stops the remote walk animation and leaves both views at the same place', stopped.target && stopped.target.moving === false && stopped.anim.movingBlend < 0.35 && Math.hypot(stopped.x - landed0[0], stopped.z - landed0[2]) < 0.5, { stopped, landed0 });

  await front(A, 250);
  await ev(A, async () => { const isl = window.__island; isl.setYaw(0); isl.setPitch(0); await new Promise((r) => setTimeout(r, 250)); for (const k in isl.keys) isl.keys[k] = false; });
  await A.page.keyboard.down('Space');
  await A.page.waitForFunction(() => window.__island.onGround === false, { timeout: 2500, polling: 40 }).catch(() => {});
  const jumpA = await ev(A, () => { const isl = window.__island; isl.multiplayer.syncNow(); return { onGround: isl.onGround, y: isl.player.pos.y, velY: isl.player.vel.y }; });
  await A.page.keyboard.up('Space').catch(() => {});
  await front(B, 80);
  // Background tabs can defer Bob's first frame after he becomes visible; a
  // fixed 300 ms wall-clock sleep may then sample the first airborne frame,
  // before the smoothed leg-tuck blend has moved. Observe Bob's own animation
  // frames until the replicated airborne state and tucked pose are both live.
  const jumpBPose = await B.page.waitForFunction(() => {
    const r = window.__island.multiplayer.remotePlayers[0];
    return r && r.target && r.target.onGround === false && r.animation &&
      r.animation.airborne === true && Math.abs(r.animation.legLeft) > 0.05
      ? { target: r.target, anim: r.animation } : null;
  }, { timeout: 1500, polling: 'raf' }).then((h) => h.jsonValue()).catch(() => null);
  const jumpB = jumpBPose || await ev(B, () => { const r = window.__island.multiplayer.remotePlayers[0]; return { target: r.target, anim: r.animation }; });
  check('jumping is replicated and triggers the airborne avatar pose', jumpA.onGround === false && jumpB.target && jumpB.target.onGround === false && jumpB.anim && jumpB.anim.airborne === true && Math.abs(jumpB.anim.legLeft) > 0.05, { jumpA, jumpB });

  await front(A, 250);
  await A.page.waitForFunction(() => window.__island.onGround === true, { timeout: 4000, polling: 50 }).catch(() => {});
  await sleep(650);
  await ev(A, async () => { const isl = window.__island; for (const k in isl.keys) isl.keys[k] = false; isl.inventory.selectHotbar(0); isl.inventory.setLocked(true); isl.setYaw(Math.PI); await new Promise((r) => setTimeout(r, 180)); isl.swing(); });
  await A.page.waitForFunction(() => { const s = window.__island.swingState; return s.t >= 0.50; }, { timeout: 2000, polling: 'raf' }).catch(() => {});
  const swingA = await ev(A, () => { const isl = window.__island; isl.multiplayer.syncNow(); return { t: isl.swingState.t, tool: isl.swingState.tool }; });
  await front(B, 420);
  const swingB = await ev(B, () => { const r = window.__island.multiplayer.remotePlayers[0]; return { target: r.target, anim: r.animation, tool: r.model.userData.tool }; });
  check('axe swing animation streams to the other player', swingA.tool === 'axe' && swingB.target && swingB.target.swing && swingB.target.swing.tool === 'axe' && swingB.anim.swing && swingB.anim.swing.tool === 'axe' && swingB.anim.armRight > 0.3 && swingB.tool === 'axe', { swingA, swingB });
  if (process.env.SHOT) await B.page.screenshot({ path: path.join(__dirname, 'task13_shared_swing.png') });

  await front(A, 450);
  await ev(A, async () => { const isl = window.__island; isl.bowRelease(); isl.inventory.selectHotbar(2); isl.setYaw(Math.PI); isl.setPitch(0); await new Promise((r) => setTimeout(r, 260)); isl.bowStart(); });
  await A.page.waitForFunction(() => window.__island.bow.drawT >= 0.55, { timeout: 4500, polling: 40 }).catch(() => {});
  const bowA = await ev(A, () => { const isl = window.__island; isl.multiplayer.syncNow(); return { vm: isl.vm, bow: isl.bow }; });
  await front(B, 450);
  const bowB = await ev(B, () => { const r = window.__island.multiplayer.remotePlayers[0]; const bow = r.model.getObjectByName('held-bow'), arrow = r.model.getObjectByName('nocked-arrow'); return { target: r.target, anim: r.animation, tool: r.model.userData.tool, bowVisible: bow && bow.visible, arrowVisible: arrow && arrow.visible, arrowFletch: r.model.getObjectByName('bow-arrow-fletch-a') ? 1 : 0 }; });
  check('drawn bow pose streams to the other player (raised bow, pulling arm, nocked arrow)', bowA.vm === 'bow' && bowA.bow.drawing && bowB.target && bowB.target.tool === 'bow' && bowB.target.bow && bowB.target.bow.drawing && bowB.anim.bowDraw > 0.3 && bowB.tool === 'bow' && bowB.bowVisible && bowB.arrowVisible, { bowA, bowB });
  if (process.env.SHOT) await B.page.screenshot({ path: path.join(__dirname, 'task13_shared_bow.png') });
  await front(A, 250);
  await ev(A, async () => { const isl = window.__island; isl.bowRelease(); await new Promise((r) => setTimeout(r, 160)); isl.multiplayer.syncNow(); });

  // ---------- shared time ----------
  await ev(A, () => window.__island.setDayTime(0.72));
  await sleep(350);
  await front(B, 950);
  const t1 = await ev(B, () => window.__island.timeOfDay);
  await sleep(1150);
  const t2 = await ev(B, () => window.__island.timeOfDay);
  const tA = await ev(A, () => window.__island.timeOfDay);
  // 0.72 is in the dark half, which runs at 1/1800 per second (15-minute night
  // in the 60-minute cycle): ~1.15 s of wall time adds ~0.00064, not the old
  // uniform 1/600 (~0.0019).
  check('setDayTime propagates to the other client, whose clock keeps advancing at the night-half rate (~1/1800 per second)', t1 > 0.718 && t1 < 0.735 && t2 > t1 + 0.00035 && t2 < t1 + 0.0016 && Math.abs(t2 - tA) < 0.035, { t1, t2, tA });

  // ---------- shared resource node ----------
  await front(A, 250);
  const resA = await ev(A, async () => {
    const isl = window.__island, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const n = isl.resourceNodes.find((x) => x.type === 'stone');
    isl.warp(n.x + 2.65, n.z + 0.15); await sleep(320); isl.tick(0.001); const eye = isl.camera.position;
    isl.setYaw(Math.atan2(-(n.x - eye.x), -(n.z - eye.z))); isl.setPitch(Math.atan2(n.mesh.position.y + 0.05 - eye.y, Math.hypot(n.x - eye.x, n.z - eye.z) || 1)); isl.tick(0.001);
    isl.inventory.selectHotbar(4); isl.inventory.setLocked(true); await sleep(400);
    isl.pickaxeHit(); isl.pickaxeHit(); window.__mpResId = n.id;
    return { id: n.id, health: n.health, hits: n.hitsTaken };
  });
  await front(B, 500);
  const resB1 = await ev(B, (id) => { const isl = window.__island, n = isl.resourceNodes.find((x) => x.id === id); return { health: n.health, hits: n.hitsTaken, alive: n.alive, sparks: isl.sparkStats.events, tool: isl.sparkStats.lastTool }; }, resA.id);
  check('pickaxe hits on a resource node replicate with its health, hit count and sparks', resA.health === 12 && resB1.health === 12 && resB1.hits === 2 && resB1.alive && resB1.sparks >= 2 && resB1.tool === 'pickaxe', { resA, resB1 });
  await front(A, 250);
  const resA2 = await ev(A, () => { const isl = window.__island, n = isl.resourceNodes.find((x) => x.id === window.__mpResId); for (let i = 0; i < 12; i++) isl.pickaxeHit(); return { health: n.health, hits: n.hitsTaken, alive: n.alive }; });
  await front(B, 40);
  // Wait for Bob's WebSocket apply + rendered frame rather than sampling at a
  // fixed wall-clock offset under variable headless CPU scheduling.
  const resB2 = await B.page.waitForFunction((id) => { const isl = window.__island, n = isl.resourceNodes.find((x) => x.id === id); return n && n.health === 0 && n.hitsTaken === 14 && !n.alive && !n.mesh.parent && !isl.colliders.includes(n.collider) ? { health: n.health, hits: n.hitsTaken, alive: n.alive, inScene: !!n.mesh.parent, colliderStill: isl.colliders.includes(n.collider) } : null; }, { timeout: 4000, polling: 'raf' }, resA.id).then((h) => h.jsonValue()).catch(() => null) || await ev(B, (id) => { const isl = window.__island, n = isl.resourceNodes.find((x) => x.id === id); return { health: n.health, hits: n.hitsTaken, alive: n.alive, inScene: !!n.mesh.parent, colliderStill: isl.colliders.includes(n.collider) }; }, resA.id);
  check('breaking the node removes it for every player in the room', resA2.alive === false && resA2.health === 0 && resB2.alive === false && resB2.health === 0 && resB2.hits === 14 && !resB2.inScene && !resB2.colliderStill, { resA2, resB2 });

  // ---------- shared tree felling + falling animation ----------
  await front(A, 250);
  const treeA = await ev(A, async () => {
    const isl = window.__island, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    isl.inventory.selectHotbar(0); isl.inventory.setLocked(true);
    const t = isl.trees.find((x) => x.state === 'alive' && !isl.trees.some((y) => y !== x && Math.hypot(y.base.x - x.base.x, y.base.z - x.base.z) < 12));
    window.__mpTree = t;
    let dx = isl.cabin.x - 24 - t.base.x, dz = isl.cabin.z - t.base.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const D = 0.3 * t.scale + 1.2; isl.warp(t.base.x + dx * D, t.base.z + dz * D); await sleep(300); isl.tick(0.001);
    const eye = isl.camera.position; isl.setYaw(Math.atan2(-(t.base.x - eye.x), -(t.base.z - eye.z))); isl.setPitch(0); isl.tick(0.001); await sleep(420);
    isl.chopHit(); isl.chopHit();
    return { index: isl.trees.indexOf(t), health: t.health, decals: t.decals.length, state: t.state };
  });
  await front(B, 40);
  const treeB1 = await B.page.waitForFunction((i) => { const isl = window.__island, t = isl.trees[i]; return t && t.health === 18 && t.decals.length === 2 && t.state === 'alive' && isl.sparkStats.events >= 2 && isl.sparkStats.lastTool === 'axe' ? { health: t.health, decals: t.decals.length, state: t.state, sparks: isl.sparkStats.events, tool: isl.sparkStats.lastTool } : null; }, { timeout: 4000, polling: 'raf' }, treeA.index).then((h) => h.jsonValue()).catch(() => null) || await ev(B, (i) => { const isl = window.__island, t = isl.trees[i]; return { health: t.health, decals: t.decals.length, state: t.state, sparks: isl.sparkStats.events, tool: isl.sparkStats.lastTool }; }, treeA.index);
  check('chopping a tree replicates hit damage, cut-mark decals and axe sparks', treeA.health === 18 && treeB1.health === 18 && treeB1.decals === 2 && treeB1.state === 'alive' && treeB1.sparks >= 2 && treeB1.tool === 'axe', { treeA, treeB1 });
  await front(A, 250);
  const fellA = await ev(A, () => { const isl = window.__island, t = window.__mpTree; let guard = 0; while (t.health > 0 && guard++ < 30) isl.chopHit(); return { health: t.health, state: t.state, decals: t.decals.length }; });
  await front(B, 40);
  const fellB = await B.page.waitForFunction((i) => { const isl = window.__island, t = isl.trees[i]; return t && t.health === 0 && t.state === 'falling' && t.decals.length === 20 && t.fall ? { health: t.health, state: t.state, decals: t.decals.length, fall: t.fall && t.fall.phase } : null; }, { timeout: 4000, polling: 'raf' }, treeA.index).then((h) => h.jsonValue()).catch(() => null) || await ev(B, (i) => { const isl = window.__island, t = isl.trees[i]; return { health: t.health, state: t.state, decals: t.decals.length, fall: t.fall && t.fall.phase }; }, treeA.index);
  check('the twentieth axe hit starts the same falling-tree animation on both clients', fellA.health === 0 && fellA.state === 'falling' && fellB.health === 0 && fellB.state === 'falling' && fellB.decals === 20 && fellB.fall, { fellA, fellB });
  await sleep(5100);
  const goneB = await ev(B, (i) => { const isl = window.__island, t = isl.trees[i], m = t.matrix.elements; return { state: t.state, decals: t.decals.length, scale: Math.hypot(m[0], m[1], m[2]) }; }, treeA.index);
  await front(A, 450);
  const goneA = await ev(A, () => { const isl = window.__island, t = window.__mpTree, m = t.matrix.elements; return { state: t.state, decals: t.decals.length, scale: Math.hypot(m[0], m[1], m[2]) }; });
  check('the felled tree finishes shrinking away and is gone for both players', goneA.state === 'gone' && goneB.state === 'gone' && goneA.decals === 0 && goneB.decals === 0 && goneA.scale < 0.02 && goneB.scale < 0.02, { goneA, goneB });
  if (process.env.SHOT) await A.page.screenshot({ path: path.join(__dirname, 'task13_shared_world.png') });

  // ---------- shared building pieces ----------
  await front(A, 250);
  const buildSetup = await ev(A, async () => {
    const isl = window.__island, Bld = isl.build, p = isl.player.pos, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    isl.inventory.setLocked(true);
    // Structural placement now deducts Wood on the authoritative server; provision
    // the fixture resources and sync the profile before placing (plan is default).
    isl.addItem('wood', 3000); renderSlots(); isl.multiplayer.syncLoadoutNow(true);
    await sleep(300);
    let main = null;
    for (const [dx, dz] of [[2, -3], [3, -3], [-2, -3], [2, 3], [-2, 4], [4, -2], [0, -4], [0, 4], [4, 0], [-4, 0], [6, 2], [-6, 2]]) {
      const r = Bld.placeAt('foundation_sq', { type: 'foundation_sq', x: p.x + dx, z: p.z + dz, yaw: 0 }); if (r.ok) { main = r.piece; break; }
    }
    if (!main) return { error: 'no main foundation' };
    let obs = null;
    for (const [dx, dz] of [[0, 3], [0, -3], [3, 0], [-3, 0]]) { const r = Bld.placeAt('foundation_sq', { type: 'foundation_sq', x: main.x + dx, z: main.z + dz, yaw: 0, snapTo: main.id }); if (r.ok) { obs = r.piece; break; } }
    if (!obs) return { error: 'no observer foundation' };
    const dw = Bld.placeAt('wall_doorway', { type: 'wall_doorway', fid: main.id, e: 0 });
    const wall = Bld.placeAt('wall', { type: 'wall', fid: main.id, e: 1 });
    window.__mpDep = { mainId: main.id, obsId: obs.id, main: { x: main.x, z: main.z, top: main.maxY, base: main.d.base, yaw: main.yaw }, obs: { x: obs.x, z: obs.z, top: obs.maxY }, door: dw.piece ? { id: dw.piece.id, d: dw.piece.d } : null, wall: wall.piece ? { id: wall.piece.id, d: wall.piece.d } : null };
    return { error: null, main: window.__mpDep.main, obs: window.__mpDep.obs, doorOk: dw.ok, wallOk: wall.ok };
  });
  await front(B, 650);
  const buildB = await ev(B, () => { const isl = window.__island, Bld = isl.build; return { pieces: Bld.pieces.map((p) => ({ id: p.id, type: p.type, fid: p.fid, x: p.x, z: p.z, minY: p.minY, maxY: p.maxY, net: p.netOwner })), colliders: isl.colliders.length }; });
  const foundA = buildB.pieces.filter((p) => p.type === 'foundation_sq'), fidsOk = foundA.length === 2 && buildB.pieces.filter((p) => p.type === 'wall_doorway' || p.type === 'wall').every((p) => foundA.some((f) => f.id === p.fid));
  check('foundations, doorway and wall replicate with host references remapped to local IDs', !buildSetup.error && buildSetup.doorOk && buildSetup.wallOk && buildB.pieces.length === 4 && foundA.length === 2 && fidsOk && buildB.pieces.find((p) => p.type === 'wall').maxY - buildB.pieces.find((p) => p.type === 'wall').minY > 2.9, { buildSetup, buildB });

  // ---------- door ----------
  const doorA = await ev(A, async () => {
    const isl = window.__island, D = isl.deploy, dep = window.__mpDep, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), inv = isl.inventory.slots;
    for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) isl.keys[k] = false;
    inv[29] = { id: 'door', count: 3 }; isl.inventory.selectHotbar(5); isl.inventory.setLocked(true);
    isl.warp(dep.main.x, dep.main.z + 0.65); await sleep(300); isl.tick(0.001); const d = dep.door.d, eye = isl.camera.position, x = d.mid[0], y = d.base + 1.05, z = d.mid[1];
    isl.setYaw(Math.atan2(-(x - eye.x), -(z - eye.z))); isl.setPitch(Math.atan2(y - eye.y, Math.hypot(x - eye.x, z - eye.z))); isl.tick(0.001);
    await sleep(400); D.update(0); const pv = D.preview ? { type: D.preview.type, valid: D.preview.valid } : null; const ok = D.place(); await sleep(80);
    const dr = D.placed.find((q) => q.type === 'door');
    return { pv, ok, debug: { vm: isl.vm, held: D.held(), locked: isl.inventory.open ? 'inv-open' : 'locked-or-ui', pos: isl.player.pos.toArray(), eye: isl.camera.position.toArray(), aim: [x, y, z], doorD: d, view: [isl.yaw, isl.pitch] }, door: dr ? { id: dr.id, x: dr.x, z: dr.z, base: dr.base, yaw: dr.yaw, open: dr.open, net: dr.netUid } : null };
  });
  await front(B, 550);
  const doorB = await ev(B, () => { const isl = window.__island, d = isl.deploy.placed.find((q) => q.type === 'door'); return d ? { x: d.x, z: d.z, base: d.base, yaw: d.yaw, open: d.open, colliderActive: d.colliderActive, hostExists: isl.build.pieces.some((p) => p.id === d.hostId), meshes: d.meshes.length, net: d.netUid } : null; });
  check('a placed door appears in the same doorway for the other player', doorA.ok && doorA.pv && doorA.pv.type === 'door' && doorA.pv.valid && doorB && near(doorA.door.x, doorB.x, 0.001) && near(doorA.door.z, doorB.z, 0.001) && near(doorA.door.base, doorB.base, 0.001) && doorA.door.net === doorB.net && doorB.open === false && doorB.colliderActive && doorB.hostExists && doorB.meshes > 10, { doorA, doorB });
  if (!doorB) { console.log('DOOR_DEBUG', JSON.stringify({ doorA, found: foundA, pieces: buildB.pieces, buildSetup })); await browser.close(); process.exit(1); }
  await front(A, 300);
  const openA = await ev(A, () => { const isl = window.__island, d = isl.deploy.placed.find((q) => q.type === 'door'); isl.deploy.update(0); const ok = isl.deploy.interact(); return { ok, open: d.open }; });
  await front(B, 760);
  await B.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return d && d.open && d.openT === 1; }, { timeout: 3000 }).catch(() => {});
  const openB = await ev(B, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return { open: d.open, openT: d.openT, pivot: d.pivot.rotation.y, colliderActive: d.colliderActive }; });
  check('interacting with the door replicates its opening swing and removes the collider remotely', openA.ok && openA.open && openB.open && openB.openT === 1 && openB.pivot < -1 && !openB.colliderActive, { openA, openB });
  const closeB = await ev(B, () => { const isl = window.__island, d = isl.deploy.placed.find((q) => q.type === 'door'); const ok = isl.deploy.toggleDoor(d.id); window.__mpDoor = d; return { ok, open: d.open }; });
  await front(A, 760);
  await A.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return d && !d.open && d.openT === 0; }, { timeout: 3000 }).catch(() => {});
  const closeA = await ev(A, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return { open: d.open, openT: d.openT, colliderActive: d.colliderActive }; });
  check('another player can close the door and the original owner sees the closed collider', closeB.open === false && closeA.open === false && closeA.openT === 0 && closeA.colliderActive === true, { closeB, closeA });

  // ---------- ladder ----------
  await front(A, 250);
  const ladA = await ev(A, async () => {
    const isl = window.__island, D = isl.deploy, dep = window.__mpDep, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), inv = isl.inventory.slots;
    for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) isl.keys[k] = false;
    inv[29] = { id: 'ladder', count: 5 }; isl.inventory.selectHotbar(5); isl.inventory.setLocked(true);
    isl.warp(dep.main.x, dep.main.z + 0.65); await sleep(300); isl.tick(0.001); const w = dep.wall.d, eye = isl.camera.position, x = w.mid[0], y = w.base + 1.5, z = w.mid[1];
    isl.setYaw(Math.atan2(-(x - eye.x), -(z - eye.z))); isl.setPitch(Math.atan2(y - eye.y, Math.hypot(x - eye.x, z - eye.z))); isl.tick(0.001);
    await sleep(400); D.update(0); const pv = D.preview ? { type: D.preview.type, valid: D.preview.valid } : null; const ok = D.place(); await sleep(80);
    const l = D.placed.find((q) => q.type === 'ladder'); return { pv, ok, ladder: l ? { x: l.x, z: l.z, base: l.base, yaw: l.yaw, normal: l.normal, tangent: l.tangent, net: l.netUid } : null };
  });
  await front(B, 550);
  const ladB = await ev(B, () => { const isl = window.__island, l = isl.deploy.placed.find((q) => q.type === 'ladder'); return l ? { x: l.x, z: l.z, base: l.base, yaw: l.yaw, normal: l.normal, tangent: l.tangent, width: l.width, height: l.height, hostExists: isl.build.pieces.some((p) => p.id === l.hostId), meshes: l.meshes.length, net: l.netUid } : null; });
  check('a ladder placed on the wall replicates with its snapped transform and climb geometry', ladA.ok && ladA.pv && ladA.pv.type === 'ladder' && ladA.pv.valid && ladB && near(ladA.ladder.x, ladB.x, 0.001) && near(ladA.ladder.z, ladB.z, 0.001) && near(ladA.ladder.base, ladB.base, 0.001) && near(ladA.ladder.normal.x, ladB.normal.x, 1e-6) && near(ladA.ladder.tangent.z, ladB.tangent.z, 1e-6) && ladA.ladder.net === ladB.net && ladB.hostExists && ladB.meshes === 14, { ladA, ladB });

  // ---------- furnace: state replication + server-side ticking ----------
  await front(A, 250);
  const furnA = await ev(A, async () => {
    const isl = window.__island, D = isl.deploy, dep = window.__mpDep, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), inv = isl.inventory.slots;
    inv[29] = { id: 'furnace', count: 2 }; isl.inventory.selectHotbar(5); isl.inventory.setLocked(true);
    isl.warp(dep.obs.x, dep.obs.z); await sleep(300); isl.tick(0.001); const eye = isl.camera.position, x = dep.main.x, y = dep.main.top + 0.012, z = dep.main.z;
    isl.setYaw(Math.atan2(-(x - eye.x), -(z - eye.z))); isl.setPitch(Math.atan2(y - eye.y, Math.hypot(x - eye.x, z - eye.z))); isl.tick(0.001);
    await sleep(400); D.update(0); const pv = D.preview ? { type: D.preview.type, valid: D.preview.valid } : null; const ok = D.place(); await sleep(80);
    const f = D.furnaces[0];
    if (!f) {
      const rc = new THREE.Raycaster(); rc.setFromCamera(new THREE.Vector2(0, 0), isl.camera);
      const hits = rc.intersectObjects(isl.build.pieces.map((q) => q.group), true).slice(0, 6).map((h) => { let own = h.object, pp = null; while (own) { pp = isl.build.pieces.find((q) => q.group === own) || null; if (pp) break; own = own.parent; } return { d: +h.distance.toFixed(2), y: +h.point.y.toFixed(2), type: pp && pp.type, lod: !!h.object.userData.buildLod, detail: !!h.object.userData.buildDetail, mesh: h.object.isMesh }; });
      return { pv, ok, error: 'no furnace', vm: isl.vm, inv29: inv[29], placed: D.placed.length, dep, pos: [isl.player.pos.x, isl.player.pos.y, isl.player.pos.z], sel: isl.inventory.selected, pieces: isl.build.pieces.map((q) => ({ id: q.id, type: q.type })), hits, stats: isl.multiplayer.stats.lastInventorySet };
    }
    // Furnace control is reach + line-of-sight gated on both client and
    // server. Step onto the main foundation beside the furnace (on the open
    // side, clear of its 0.46 m collider and the walls) before editing it; the
    // aim/placement above still happened from the adjacent observer slab.
    isl.warp(dep.main.x, dep.main.z + 1.05); await sleep(450); isl.tick(0.001);
    f.fuel.id = 'wood'; f.fuel.count = 600; f.ore[0] = { id: 'sulfur_ore', count: 100 }; f.ore[1] = null; f.output[0] = null; f.output[1] = null; f.output[2] = null;
    D.toggleFurnace(f, true); D.tickFurnace(f, 12);
    return { pv, ok, f: { id: f.id, x: f.x, z: f.z, base: f.base, yaw: f.yaw, width: f.width, height: f.height, on: f.on, fuel: f.fuel.count, ore: f.ore.map((s) => s && { ...s }), output: f.output.map((s) => s && { ...s }), net: f.netUid } };
  });
  await front(B, 620);
  const furnB = await ev(B, () => { const isl = window.__island, f = isl.deploy.furnaces[0]; if (!f) return null; window.__mpFurn = f; return { id: f.id, x: f.x, z: f.z, base: f.base, yaw: f.yaw, width: f.width, height: f.height, support: f.supportType, on: f.on, fuel: f.fuel.count, ore: f.ore.map((s) => s && { ...s }), output: f.output.map((s) => s && { ...s }), net: f.netUid, hostExists: isl.build.pieces.some((p) => p.id === f.hostId), flame: f.model.parts.flameGroup.visible, light: f.model.parts.light.intensity, meshes: f.meshes.length }; });
  const sulfurB = furnB && furnB.output.find((s) => s && s.id === 'sulfur'), charcoalB = furnB && furnB.output.find((s) => s && s.id === 'charcoal'), oreB = furnB && furnB.ore[0];
  check('a furnace placed on a foundation replicates its model, position and initial smelting state', furnA.ok && furnA.pv && furnA.pv.type === 'furnace' && furnA.pv.valid && furnB && near(furnA.f.x, furnB.x, 0.001) && near(furnA.f.z, furnB.z, 0.001) && near(furnA.f.base, furnB.base, 0.001) && furnA.f.net === furnB.net && furnB.hostExists && furnB.width === 1 && furnB.height === 1.405 && furnB.meshes >= 30, { furnA, furnB });
  check('furnace fuel, ore and first smelted outputs replicate to the other player', furnB && furnB.on === true && near(furnB.fuel, furnA.f.fuel, 2.5) && oreB && oreB.id === 'sulfur_ore' && oreB.count <= 92 && oreB.count >= 90 && sulfurB && sulfurB.count >= 8 && charcoalB && charcoalB.count >= 5 && furnB.flame === true && furnB.light > 1.5, { a: furnA.f, b: furnB && { fuel: furnB.fuel, ore: furnB.ore, output: furnB.output, flame: furnB.flame, light: furnB.light } });
  const fuelBefore = furnB ? furnB.fuel : 0;
  await sleep(1300);
  const furnB2 = await ev(B, () => { const f = window.__mpFurn; return { on: f.on, fuel: f.fuel.count, output: f.output.map((s) => s && { ...s }), flame: f.model.parts.flameGroup.visible, light: f.model.parts.light.intensity }; });
  check('the server keeps smelting in real time while the furnace owner is in the background', furnB2.on === true && furnB2.fuel < fuelBefore - 0.2 && furnB2.fuel > fuelBefore - 1.5 && furnB2.flame === true && furnB2.output.some((s) => s && s.id === 'sulfur' && s.count >= 9) && furnB2.output.some((s) => s && s.id === 'charcoal' && s.count >= 6), { fuelBefore, furnB2 });
  // The other player also has to be beside the furnace (real reach/LOS) to
  // turn it off under the authoritative container access rule.
  const offB = await ev(B, async () => {
    const isl = window.__island, f = window.__mpFurn, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // B has its own local dep state only for what it rendered; step beside the
    // replicated furnace itself (same open side as A) before toggling it.
    isl.warp(f.x, f.z + 1.05); await sleep(450); isl.tick(0.001);
    isl.deploy.toggleFurnace(f, false); return { on: f.on, fuel: f.fuel.count };
  });
  await front(A, 650);
  const offA = await ev(A, () => { const isl = window.__island, f = isl.deploy.furnaces[0]; return f ? { on: f.on, fuel: f.fuel.count, flame: f.model.parts.flameGroup.visible, light: f.model.parts.light.intensity } : null; });
  check('turning the furnace off from the other client stops it and extinguishes the flame on both', offB.on === false && offA && offA.on === false && offA.flame === false && offA.light === 0 && near(offB.fuel, offA.fuel, 0.5), { offB, offA });

  // ---------- dropped item: throw -> fly -> rest -> remote pickup ----------
  const dropA = await ev(A, async () => {
    const isl = window.__island, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    isl.warp(window.__mpDep.main.x, window.__mpDep.main.z + 5); await sleep(260); isl.tick(0.001); isl.setYaw(0); isl.setPitch(0.05); isl.tick(0.001);
    isl.inventory.slots[24] = { id: 'wood', count: 17 }; isl.inventory.selectHotbar(0); await sleep(240);
    const before = isl.inventory.dropped.length; isl.inventory.throwItem(24); const rec = isl.inventory.dropped[isl.inventory.dropped.length - 1];
    return { before, id: rec.id, count: rec.count, net: rec.netUid, sleeping: rec.sleeping };
  });
  await front(B, 130);
  const dropBEarly = await ev(B, () => { const d = window.__island.inventory.dropped; const r = d.find((q) => q.id === 'wood'); return r ? { id: r.id, count: r.count, remote: !!r.remote, sleeping: r.sleeping, pos: r.mesh.position.toArray() } : null; });
  check('a thrown item starts flying on the other client immediately', dropA.id === 'wood' && dropA.count === 17 && dropBEarly && dropBEarly.remote && dropBEarly.count === 17 && dropBEarly.sleeping === false, { dropA, dropBEarly });
  await front(A, 120);
  await A.page.waitForFunction(() => { const r = window.__island.inventory.dropped.find((q) => q.id === 'wood'); return r && r.sleeping; }, { timeout: 9000 });
  const landA = await ev(A, () => { const r = window.__island.inventory.dropped.find((q) => q.id === 'wood'); return { pos: r.mesh.position.toArray(), quat: r.mesh.quaternion.toArray(), net: r.netUid }; });
  await front(B, 700);
  const pickupB = await ev(B, async () => {
    const isl = window.__island, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), r = isl.inventory.dropped.find((q) => q.id === 'wood'); if (!r) return null;
    const p = r.mesh.position; isl.warp(p.x, p.z + 1.35); await sleep(260); isl.tick(0.001); const eye = isl.camera.position, dx = p.x - eye.x, dy = p.y - eye.y, dz = p.z - eye.z;
    isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); isl.tick(0.001); isl.inventory.setLocked(true); document.getElementById('overlay').style.display = 'none';
    for (let wait = 0; wait < 1600 && !isl.inventory.target; wait += 50) await sleep(50);
    const state = { sleeping: r.sleeping, pos: r.mesh.position.toArray(), target: isl.inventory.target ? { id: isl.inventory.target.id, count: isl.inventory.target.count, remote: !!isl.inventory.target.remote } : null };
    const sumWood0 = isl.inventory.slots.reduce((a, s) => a + (s && s.id === 'wood' ? s.count : 0), 0); const ok = isl.inventory.tryPickup(); const sumWood1 = isl.inventory.slots.reduce((a, s) => a + (s && s.id === 'wood' ? s.count : 0), 0);
    return { ...state, ok, sumWood0, sumWood1, stillThere: isl.inventory.dropped.some((q) => q.id === 'wood' && !q.arrow) };
  });
  await front(A, 600);
  const dropRemovedA = await ev(A, () => ({ woodDrops: window.__island.inventory.dropped.filter((q) => q.id === 'wood' && !q.arrow).length }));
  check('the item comes to rest at the same transform on both clients', dropA.net === landA.net && pickupB && pickupB.sleeping && pythag(landA.pos, pickupB.pos) < 0.08, { landA, pickupB });
  check('another player can pick up the shared item; it leaves both worlds and enters their inventory', pickupB && pickupB.ok && pickupB.target && pickupB.target.remote && pickupB.sumWood1 - pickupB.sumWood0 === 17 && !pickupB.stillThere && dropRemovedA.woodDrops === 0, { pickupB, dropRemovedA });

  // ---------- fired arrow: launch stream -> landing -> shared pickup record ----------
  await front(A, 250);
  const arrowFire = await ev(A, async () => {
    const isl = window.__island, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    isl.warp(100, 100); await sleep(260); isl.tick(0.001); isl.setYaw(0); isl.setPitch(0.09); isl.tick(0.001); isl.inventory.selectHotbar(2); isl.inventory.setLocked(true); document.getElementById('overlay').style.display = 'none'; await sleep(520);
    isl.bowRelease(); await sleep(80); isl.bowStart();
    return { started: isl.bow.drawing, chambered: isl.bow.chambered };
  });
  await A.page.waitForFunction(() => window.__island.bow.ready === true, { timeout: 5000 });
  const shot = await ev(A, () => { const isl = window.__island; const ok = isl.bowFire(); const a = isl.arrowProjectiles[0]; return { ok, count: isl.arrowProjectiles.length, uid: a && a.netUid, dropUid: a && a.netDropUid, vel: a && a.vel.toArray() }; });
  await front(B, 110);
  const arrowB = await ev(B, () => { const isl = window.__island; return { arrows: isl.multiplayer.remoteArrows.map((a) => ({ uid: a.uid, dropUid: a.dropUid, owner: a.owner, age: a.age, tip: a.tip.toArray(), meshInScene: !!a.mesh.parent, meshes: (() => { let n = 0; a.mesh.traverse((o) => { if (o.isMesh) n++; }); return n; })() })), flyingOwn: isl.arrowProjectiles.length }; });
  check('firing a fully drawn bow launches a real shared projectile visible in flight to the other client', arrowFire.started && shot.ok && shot.count === 1 && arrowB.arrows.length === 1 && arrowB.arrows[0].uid === shot.uid && arrowB.arrows[0].dropUid === shot.dropUid && arrowB.arrows[0].meshInScene && arrowB.arrows[0].meshes >= 8 && arrowB.flyingOwn === 0, { arrowFire, shot, arrowB });
  if (process.env.SHOT) await B.page.screenshot({ path: path.join(__dirname, 'task13_shared_arrow.png') });
  await front(A, 100);
  await A.page.waitForFunction(() => window.__island.arrowProjectiles.length === 0, { timeout: 12000 });
  await sleep(350);
  const arrowLandA = await ev(A, () => { const r = window.__island.inventory.dropped.find((q) => q.arrow); return r ? { stuck: !!r.stuck, count: r.count, net: r.netUid, pos: r.mesh.position.toArray(), quat: r.mesh.quaternion.toArray() } : null; });
  await front(B, 750);
  const arrowLandB = await ev(B, () => { const isl = window.__island, r = isl.inventory.dropped.find((q) => q.arrow); return { remoteArrows: isl.multiplayer.remoteArrows.length, landed: r ? { remote: !!r.remote, stuck: !!r.stuck, count: r.count, net: r.netUid, pos: r.mesh.position.toArray(), netPos: r.netPos && r.netPos.toArray() } : null }; });
  check('the arrow sticks at the exact landed transform and becomes a shared pick-up-able arrow', arrowLandA && arrowLandA.stuck && arrowLandA.count === 1 && arrowLandA.net === shot.dropUid && arrowLandB.remoteArrows === 0 && arrowLandB.landed && arrowLandB.landed.remote && arrowLandB.landed.stuck && arrowLandB.landed.net === shot.dropUid && pythag(arrowLandA.pos, arrowLandB.landed.pos) < 0.02 && pythag(arrowLandA.pos, arrowLandB.landed.netPos) < 0.02, { arrowLandA, arrowLandB });

  // Leave one more rested shared drop for the late-joiner snapshot.
  await front(A, 200);
  await ev(A, async () => { const isl = window.__island, sleep = (ms) => new Promise((r) => setTimeout(r, ms)); isl.warp(105, 105); await sleep(220); isl.tick(0.001); isl.setYaw(0); isl.setPitch(0.04); isl.tick(0.001); isl.inventory.slots[24] = { id: 'stone', count: 5 }; isl.inventory.selectHotbar(0); await sleep(220); isl.inventory.throwItem(24); });
  await A.page.waitForFunction(() => { const r = window.__island.inventory.dropped.find((q) => q.id === 'stone'); return r && r.sleeping; }, { timeout: 9000 });
  const stoneDrop = await ev(A, () => { const r = window.__island.inventory.dropped.find((q) => q.id === 'stone'); return { pos: r.mesh.position.toArray(), net: r.netUid }; });

  // Re-open the door so the late join snapshot also exercises a non-default open angle.
  await front(B, 260);
  const reopen = await ev(B, () => { const isl = window.__island, d = isl.deploy.placed.find((q) => q.type === 'door'); isl.deploy.toggleDoor(d.id); return { open: d.open }; });
  await front(A, 700);
  const beforeC = await ev(A, () => {
    const isl = window.__island, f = isl.deploy.furnaces[0], d = isl.deploy.placed.find((q) => q.type === 'door');
    return { time: isl.timeOfDay, furn: f && { fuel: f.fuel.count, ore: f.ore[0], out: f.output }, doorOpen: d.open, pieces: isl.build.pieces.length, deploys: isl.deploy.placed.length, drops: isl.inventory.dropped.map((r) => ({ id: r.id, count: r.count, arrow: !!r.arrow, pos: r.mesh.position.toArray() })) };
  });
  const C = await mk('Cedar');
  await front(C, 1200);
  const c0 = await ev(C, (ctx) => {
    const isl = window.__island, d = isl.inventory.dropped, f = isl.deploy.furnaces[0], door = isl.deploy.placed.find((q) => q.type === 'door'), n = isl.resourceNodes.find((x) => x.id === ctx.resId), t = isl.trees[ctx.treeIndex], m = t.matrix.elements;
    const rows = [...document.querySelectorAll('#mp-players .mp-player')].map((e) => e.textContent.replace(/\s+/g, ' ').trim());
    const arrow = d.find((q) => q.arrow), stone = d.find((q) => q.id === 'stone');
    return {
      online: isl.multiplayer.online, count: isl.multiplayer.playerCount, status: document.getElementById('mp-status-text').textContent,
      hudCount: document.getElementById('mp-count').textContent, rows, time: isl.timeOfDay,
      remotes: isl.multiplayer.remotePlayers.map((r) => ({ name: r.name, ready: r.ready, meshes: (() => { let k = 0, b = 0; r.model.traverse((o) => { if (o.isMesh) { k++; if (o.geometry.type === 'BoxGeometry') b++; } }); return [k, b]; })() })),
      pieces: isl.build.pieces.map((p) => ({ id: p.id, type: p.type, fid: p.fid, x: p.x, z: p.z, net: p.netOwner, inScene: !!p.group.parent })),
      resource: { health: n.health, hits: n.hitsTaken, alive: n.alive, inScene: !!n.mesh.parent },
      tree: { state: t.state, decals: t.decals.length, scale: Math.hypot(m[0], m[1], m[2]) },
      doors: isl.deploy.placed.filter((q) => q.type === 'door').map((q) => ({ open: q.open, openT: q.openT, angle: q.angle, colliderActive: q.colliderActive, hostExists: isl.build.pieces.some((p) => p.id === q.hostId), meshes: q.meshes.length })),
      ladders: isl.deploy.placed.filter((q) => q.type === 'ladder').map((q) => ({ hostExists: isl.build.pieces.some((p) => p.id === q.hostId), width: q.width, height: q.height, nx: q.normal.x, tz: q.tangent.z, meshes: q.meshes.length })),
      furnace: f ? { on: f.on, fuel: f.fuel.count, ore: f.ore[0], out: f.output, hostExists: isl.build.pieces.some((p) => p.id === f.hostId), flame: f.model.parts.flameGroup.visible, light: f.model.parts.light.intensity } : null,
      drops: d.map((r) => ({ id: r.id, count: r.count, remote: !!r.remote, sleeping: r.sleeping, arrow: !!r.arrow, stuck: !!r.stuck, net: r.netUid, pos: r.mesh.position.toArray(), netPos: r.netPos && r.netPos.toArray() })),
      arrowNet: arrow ? arrow.netUid : null, stonePos: stone ? stone.mesh.position.toArray() : null,
    };
  }, { resId: resA.id, treeIndex: treeA.index });
  check('a late joiner receives the live roster and both moving player models', c0.online && c0.count === 3 && c0.status === 'Online' && /3 explorers/.test(c0.hudCount) && c0.rows.length === 3 && c0.rows.some((r) => r.includes('Alice')) && c0.rows.some((r) => r.includes('Bob')) && c0.rows.some((r) => r.includes('Cedar')) && c0.remotes.length === 2 && c0.remotes.every((r) => r.ready && r.meshes[0] >= 64 && r.meshes[0] === r.meshes[1]), c0);
  const cFounds = c0.pieces.filter((p) => p.type === 'foundation_sq');
  check('late join snapshot restores all building pieces with local host IDs and live meshes', c0.pieces.length === 4 && cFounds.length === 2 && c0.pieces.every((p) => p.inScene) && c0.pieces.filter((p) => p.type === 'wall' || p.type === 'wall_doorway').every((p) => cFounds.some((f) => f.id === p.fid)), c0.pieces);
  check('late join snapshot restores broken resource, felled tree, open door, ladder and powered-off furnace state', c0.resource.alive === false && c0.resource.health === 0 && c0.resource.hits === 14 && !c0.resource.inScene && c0.tree.state === 'gone' && c0.tree.scale < 0.02 && c0.tree.decals === 0 && c0.doors.length === 1 && c0.doors[0].open && c0.doors[0].openT === 1 && near(c0.doors[0].angle, -1.822123739, 0.01) && !c0.doors[0].colliderActive && c0.doors[0].hostExists && c0.ladders.length === 1 && c0.ladders[0].hostExists && c0.ladders[0].meshes === 14 && c0.furnace && c0.furnace.on === false && c0.furnace.fuel > 588 && c0.furnace.fuel < 595 && c0.furnace.ore && c0.furnace.ore.id === 'sulfur_ore' && c0.furnace.ore.count <= 92 && c0.furnace.out.some((s) => s && s.id === 'sulfur' && s.count >= 9) && c0.furnace.out.some((s) => s && s.id === 'charcoal' && s.count >= 6) && c0.furnace.hostExists && c0.furnace.flame === false && c0.furnace.light === 0, { resource: c0.resource, tree: c0.tree, doors: c0.doors, ladders: c0.ladders, furnace: c0.furnace });
  const cArrow = c0.drops.find((r) => r.arrow), cStone = c0.drops.find((r) => r.id === 'stone');
  check('late join snapshot restores landed arrows and rested dropped stacks as shared remote items', cArrow && cArrow.remote && cArrow.stuck && cArrow.sleeping && cArrow.count === 1 && cArrow.net === shot.dropUid && pythag(cArrow.pos, arrowLandA.pos) < 0.02 && cStone && cStone.remote && cStone.sleeping && cStone.count === 5 && pythag(cStone.pos, stoneDrop.pos) < 0.08, { cArrow, cStone, arrowLandA, stoneDrop });
  check('the late joiner shares the current day/night clock', Math.abs(c0.time - beforeC.time) < 0.035 && c0.time > 0.70, { c0: c0.time, beforeC: beforeC.time, beforeState: beforeC });

  // ---------- disconnect cleanup ----------
  await front(A, 300);
  const bIdBefore = await ev(B, () => window.__island.multiplayer.id);
  const aBeforeClose = await ev(A, () => { const r = window.__island.multiplayer.remotePlayers.find((q) => q.name === 'Bob'); window.__mpBobModel = r && r.model; return { count: window.__island.multiplayer.playerCount, hasModel: !!(r && r.model.parent) }; });
  const bErrors = B.errs.slice();
  await B.page.close();
  await sleep(900);
  const aLeft = await ev(A, (bId) => { const isl = window.__island, m = isl.multiplayer; return { online: m.online, count: m.playerCount, hasBob: m.remotePlayers.some((r) => r.id === bId), bobStillInScene: !!(window.__mpBobModel && window.__mpBobModel.parent), rows: document.querySelectorAll('#mp-players .mp-player').length, hudCount: document.getElementById('mp-count').textContent, hudText: document.getElementById('multiplayer-hud').innerText }; }, bIdBefore);
  const cLeft = await ev(C, (bId) => { const m = window.__island.multiplayer; return { count: m.playerCount, hasBob: m.remotePlayers.some((r) => r.id === bId), rows: document.querySelectorAll('#mp-players .mp-player').length }; }, bIdBefore);
  check('leaving cleans up the player model, roster row and count for everyone else', aBeforeClose.count === 3 && aBeforeClose.hasModel && aLeft.online && aLeft.count === 2 && !aLeft.hasBob && !aLeft.bobStillInScene && aLeft.rows === 2 && /2 explorers/.test(aLeft.hudCount) && !aLeft.hudText.includes('Bob') && cLeft.count === 2 && !cLeft.hasBob && cLeft.rows === 2, { aBeforeClose, aLeft, cLeft });

  check('no browser page errors on client A', A.errs.length === 0, A.errs);
  check('no browser page errors on client B', bErrors.length === 0, bErrors);
  check('no browser page errors on late-joining client C', C.errs.length === 0, C.errs);

  const passed = checks.filter((c) => c.ok).length;
  console.log('\nSUMMARY ' + passed + '/' + checks.length + ' PASS — room ' + room + ' — checks:');
  for (const c of checks) console.log((c.ok ? '  PASS ' : '  FAIL ') + c.name);
  console.log((passed === checks.length ? 'ALL PASS ' : 'FAILURES ') + passed + '/' + checks.length);
  await browser.close();
  process.exit(passed === checks.length ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
