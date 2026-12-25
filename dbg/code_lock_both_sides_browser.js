// Item 1 browser probe: every code-locked door carries the same lock hardware on
// BOTH faces of the leaf. Real Edge clients (A outside, B inside) exercise:
//   * placement from the outside face (primary side) creates TWO models on the
//     hinge pivot (primary + mirrored-orientation duplicate on the other face);
//   * the locked red lamps / unlocked green lamps, keypad and zap animate on
//     both models/cameras (state is still the one authoritative door.lock);
//   * E-tap keypad from outside (set code) and from inside (authorize + wrong
//     code zap, then correct code), hold-E radial from the inside, E toggle of
//     the locked door from the inside;
//   * snapshots: dbg/world_lock_front_locked.png, dbg/world_lock_back_locked.png,
//     dbg/world_lock_back_zap.png, dbg/world_lock_front_zap.png,
//     dbg/world_lock_back_radial.png.
//
// Run against an isolated server (defaults to :8021 like other tracked probes):
//   SHOT=1 BASE_URL=http://localhost:8124 node dbg/code_lock_both_sides_browser.js
'use strict';
const path = require('path');
const puppeteer = require('./virtual_input');
const { grantLegacyKit, LEGACY_KIT_NO_CLOTHES } = require('./probe_kit');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Flat, obstacle-free meadow on the island (terrain relief ~0.02 m over ±8 m;
// nearest boulder ~81 m, nearest sampled tree ~612 m). Building here keeps the
// outside ground level with the foundation so the door and both lock faces are
// viewed square-on and the reach/LOS geometry is clean.
const SITE = { x: 1400, z: 560 };

(async () => {
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2200); } catch (e) { return String(detail); } })() : ''));
  };
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const room = 'lockboth_' + Date.now();
  async function mk(name) {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720 });
    const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    await page.goto(`${BASE}/index.html?room=${room}&name=${name}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.multiplayer', { timeout: 60000 });
    await page.waitForFunction('window.__island.multiplayer.online === true', { timeout: 20000 });
    await grantLegacyKit(page, LEGACY_KIT_NO_CLOTHES);
    return { name, page, errs, id: null };
  }
  const ev = (p, fn, arg) => p.page.evaluate(fn, arg);
  const front = async (p, ms = 200) => { await p.page.bringToFront(); await p.page.waitForFunction(() => document.visibilityState === 'visible', { timeout: 1500 }).catch(() => {}); await sleep(ms); };
  const control = async (p) => {
    await front(p, 260);
    let s = await ev(p, () => ({ options: window.__island.optionsOpen, locked: !!document.pointerLockElement }));
    if (s.options) { await p.page.keyboard.press('Escape'); await sleep(300); }
    s = await ev(p, () => ({ locked: !!document.pointerLockElement }));
    if (!s.locked) { await ev(p, () => window.__island.inventory.setLocked(true)); await sleep(90); }
  };
  // Screenshot helper: floating remote-player name tags are hidden for the
  // capture only (they render through walls and would cover the lock hardware).
  const shot = async (p, name) => {
    if (!process.env.SHOT) return;
    await ev(p, () => { const isl = window.__island; if (isl && isl.scene) isl.scene.traverse((o) => { if (o.name === 'player-name-tag') o.visible = false; }); });
    await sleep(70);
    await p.page.screenshot({ path: path.join(__dirname, name) });
  };

  try {
    const A = await mk('Alice'), B = await mk('Bob'), C = await mk('Cara');
    for (const p of [A, B, C]) { await front(p, 150); p.id = await ev(p, () => window.__island.multiplayer.id); }
    check('three real Edge clients connected to one shared room (A outside, B and C inside the room)', !!A.id && !!B.id && !!C.id && new Set([A.id, B.id, C.id]).size === 3, { A: A.id, B: B.id, C: C.id });

    // ---------- build a 3x3 room with a south doorway ----------
    await front(A, 250);
    await A.page.mouse.click(640, 360);
    await sleep(450);
    // B must also dismiss the start overlay so inside screenshots are clean.
    await front(B, 200); await B.page.mouse.click(640, 360); await sleep(500);
    await front(C, 200); await C.page.mouse.click(640, 360); await sleep(500);
    await front(A, 250);
    const built = await ev(A, async (site) => {
      const isl = window.__island, B = isl.build, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      isl.inventory.slots[23] = { id: 'wood', count: 3000 }; renderSlots(); isl.multiplayer.syncLoadoutNow(true); await sleep(300);
      isl.setYaw(0); isl.setPitch(0); B.clearAll();
      const sx = site.x, sz = site.z;
      const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: sx, z: sz, yaw: 0 });
      if (!f || !f.ok) return { ok: false, stage: 'foundation', reason: f && f.reason };
      const walls = {};
      for (const [name, e, type] of [['north', 0, 'wall'], ['east', 1, 'wall'], ['south', 2, 'wall_doorway'], ['west', 3, 'wall']]) {
        const r = B.placeAt(type, { type, fid: f.piece.id, e });
        walls[name] = r && r.ok ? { id: r.piece.id, type: r.piece.type, d: r.piece.d } : { ok: false, reason: r && r.reason };
      }
      window.__wi = { sx, sz, foundationId: f.piece.id, walls, base: f.piece.maxY };
      return { ok: Object.values(walls).every((w) => w.id), base: f.piece.maxY, walls: Object.fromEntries(Object.entries(walls).map(([k, v]) => [k, { id: v.id, type: v.type, reason: v.reason || null }])) };
    }, SITE);
    await B.page.waitForFunction(() => window.__island.build.pieces.length >= 5, { timeout: 8000 }).catch(() => {});
    await sleep(500);
    const piecesOnB = await ev(B, () => window.__island.build.pieces.length);
    check('real build placement built a foundation + three solid walls + the south doorway wall, replicated to the second client',
      built.ok && built.walls.north.id && built.walls.east.id && built.walls.west.id && built.walls.south.id && built.walls.south.type === 'wall_doorway' && piecesOnB === 5,
      { base: built.base, walls: built.walls, piecesOnB });
    if (!built.ok) throw new Error('room build failed: ' + JSON.stringify(built));

    // ---------- place the door from OUTSIDE the south doorway ----------
    await control(A);
    const aimDoor = () => ev(A, async () => {
      const isl = window.__island, e = isl.camera.position, base = window.__wi.base, sx = window.__wi.sx, sz = window.__wi.sz;
      const dx = sx - e.x, dy = base + 1.05 - e.y, dz = (sz + 1.5) - e.z;
      isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
      await new Promise((r) => setTimeout(r, 380));
    });
    // Aim the outside player at the primary (outside) lock board and report what
    // the shared lock crosshair resolves.
    const aimFront = () => ev(A, async () => {
      const isl = window.__island, d = isl.deploy.placed.find((q) => q.type === 'door');
      if (!d || !d.lockModel) return null;
      d.group.updateMatrixWorld(true);
      const V = isl.camera.position.constructor, wp = d.lockModel.root.getWorldPosition(new V()), e = isl.camera.position;
      const dx = wp.x - e.x, dy = wp.y - e.y, dz = wp.z - e.z;
      isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
      await new Promise((r) => setTimeout(r, 420));
      return isl.deploy.codeLock.underCrosshair();
    });
    await ev(A, async () => { const isl = window.__island; isl.warp(window.__wi.sx, window.__wi.sz + 2.85); isl.player.vel.set(0, 0, 0); isl.tick(0.001); try { isl.multiplayer.syncNow(); } catch (e) {} await new Promise((r) => setTimeout(r, 450)); });
    await aimDoor();
    await A.page.keyboard.press('Digit6'); await sleep(450);
    const doorPreview = await ev(A, () => ({ vm: window.__island.vm, preview: window.__island.deploy.preview ? { type: window.__island.deploy.preview.type, valid: window.__island.deploy.preview.valid, reason: window.__island.deploy.preview.reason } : null }));
    await control(A);
    await A.page.mouse.down({ button: 'left' }); await sleep(35); await A.page.mouse.up({ button: 'left' }); await sleep(700);
    await B.page.waitForFunction(() => window.__island.deploy.placed.some((q) => q.type === 'door'), { timeout: 6000 }).catch(() => {});
    const door0 = await ev(A, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return d ? { id: d.id, x: d.x, z: d.z, base: d.base, yaw: d.yaw, netUid: d.netUid || null, open: d.open } : null; });
    check('real click placed the door in the south doorway from outside; it replicated to the inside observer',
      !!doorPreview.preview && doorPreview.preview.type === 'door' && doorPreview.preview.valid === true && !!door0 && !!door0.netUid &&
      Math.abs(door0.x - SITE.x) < 1e-6 && Math.abs(door0.z - (SITE.z + 1.5)) < 1e-6 && Math.abs(Math.abs(door0.yaw) - Math.PI) < 1e-6,
      { doorPreview, door0 });

    // ---------- place the code lock on the outside face ----------
    await ev(A, () => { const isl = window.__island, inv = isl.inventory.slots; inv[29] = inv[2]; inv[2] = null; renderSlots(); isl.inventory.selectHotbar(5); return { vm: isl.vm, count: inv[29] && inv[29].count }; });
    await sleep(450);
    const lockPreview = await ev(A, () => { const D = window.__island.deploy; return { vm: window.__island.vm, preview: D.preview ? { type: D.preview.type, valid: D.preview.valid, side: D.preview.side, reason: D.preview.reason } : null, ghostVisible: D.ghostVisible }; });
    await control(A);
    await A.page.mouse.down({ button: 'left' }); await sleep(35); await A.page.mouse.up({ button: 'left' }); await sleep(800);
    await B.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return !!(d && d.lock && d.lockModel && d.lockModelBack); }, { timeout: 6000 }).catch(() => {});
    const setup = await ev(A, () => {
      const isl = window.__island, d = isl.deploy.placed.find((q) => q.type === 'door'), D = isl.deploy.codeLock;
      if (!d || !d.lock) return { installed: false, preview: isl.deploy.preview };
      const V = isl.camera.position.constructor, Q = isl.camera.quaternion.constructor;
      const info = (m) => {
        if (!m || !m.root) return null;
        const wp = m.root.getWorldPosition(new V());
        const fwd = new V(0, 0, 1).applyQuaternion(m.root.getWorldQuaternion(new Q())).toArray();
        return { side: m.side, parentIsPivot: m.root.parent === d.pivot, name: m.root.name,
          parts: m.root.children.filter((o) => o.isMesh).map((o) => o.name || 'screw'),
          world: wp.toArray(), forward: fwd, yaw: m.root.rotation.y,
          green: { color: m.greenMat.color.getHex(), emissive: m.greenMat.emissiveIntensity }, red: { color: m.redMat.color.getHex(), emissive: m.redMat.emissiveIntensity },
          zapMesh: !!(m.zapMesh && m.zapMat && m.zapMesh.parent === m.root), zapOpacity: m.zapMat ? m.zapMat.opacity : null };
      };
      const primary = info(d.lockModel), back = info(d.lockModelBack);
      return { installed: true, lock: JSON.parse(JSON.stringify(d.lock)), preview: isl.deploy.preview ? { type: isl.deploy.preview.type, valid: isl.deploy.preview.valid, reason: isl.deploy.preview.reason } : null,
        vm: isl.vm, lockCount: isl.inventory.slots.reduce((n, s) => n + (s && s.id === 'code_lock' ? s.count : 0), 0), primary, back, modelCount: d.lockModels ? d.lockModels.length : 0,
        doorX: d.x, doorZ: d.z, doorYaw: d.yaw, base: d.base, lockedDoors: D.lockedDoors.length };
    });
    check('real LMB placed ONE code lock from the outside face: one authoritative door.lock, one lockedDoors entry, item consumed, preview occupied',
      lockPreview.preview && lockPreview.preview.type === 'code_lock' && lockPreview.preview.valid === true && lockPreview.preview.side === -1 &&
      setup.installed && setup.lock.locked === false && setup.lock.side === -1 && setup.lockCount === 2 && setup.modelCount === 2 && setup.lockedDoors === 1 &&
      setup.preview && setup.preview.valid === false && setup.preview.reason === 'occupied',
      { lockPreview, lock: setup.lock, modelCount: setup.modelCount, lockedDoors: setup.lockedDoors, lockCount: setup.lockCount });

    const partsOK = (m) => !!m && m.parentIsPivot && m.name === 'code-lock' && m.parts.includes('code-lock-board') && m.parts.includes('code-lock-keypad') &&
      m.parts.includes('code-lock-green-light') && m.parts.includes('code-lock-red-light') && m.zapMesh;
    check('BOTH faces of the leaf carry the full lock model on the hinge pivot: board, keypad, green+red lamps, zap mesh; primary side -1 (outside), duplicate side +1 (inside, yaw + PI)',
      partsOK(setup.primary) && partsOK(setup.back) && setup.primary.side === -1 && setup.back.side === 1 &&
      Math.abs(setup.back.yaw - setup.primary.yaw) > 3.1 && Math.abs(Math.abs(setup.back.yaw - setup.primary.yaw) - Math.PI) < 1e-6,
      { primary: setup.primary && { side: setup.primary.side, yaw: setup.primary.yaw, world: setup.primary.world, forward: setup.primary.forward, parts: setup.primary.parts }, back: setup.back && { side: setup.back.side, yaw: setup.back.yaw, world: setup.back.world, forward: setup.back.forward, parts: setup.back.parts } });
    {
      // The two boards sit on opposite faces of the 0.09 m leaf, mounted at the
      // same spot on the door: mirrored across the leaf plane, facing outward
      // (their local +Z fronts point away from the leaf in opposite directions).
      const p = setup.primary, b = setup.back;
      const dz = b.world[2] - p.world[2], dx = b.world[0] - p.world[0];
      const sep = Math.hypot(dx, dz);
      const fdot = p.forward[0] * b.forward[0] + p.forward[1] * b.forward[1] + p.forward[2] * b.forward[2];
      // Door outward normal from the leaf plane toward each board: primary is
      // on the +Z world side of the leaf (z=1.5) and back on the -Z side.
      const outOK = p.world[2] > setup.doorZ + 0.06 && b.world[2] < setup.doorZ - 0.06 && Math.abs(p.forward[2] - 1) < 1e-6 && Math.abs(b.forward[2] + 1) < 1e-6;
      check('the duplicate is mirrored onto the other face facing outward: boards ~0.15 m apart across the leaf plane (z 1.5), world +Z fronts opposite (outside 0,0,+1 / inside 0,0,-1), same mount height/edge',
        Math.abs(sep - 0.154) < 0.01 && Math.abs(p.world[1] - b.world[1]) < 1e-6 && Math.abs(p.world[0] - b.world[0]) < 1e-6 && fdot < -0.999 && outOK,
        { primaryWorld: p.world, backWorld: b.world, sep: +sep.toFixed(4), primaryForward: p.forward, backForward: b.forward, fdot: +fdot.toFixed(4) });
    }
    check('both models are in the unlocked green state and replicate to the second client (both models exist there too)',
      setup.primary.green.emissive > 1 && setup.primary.red.emissive === 0 && setup.back.green.emissive > 1 && setup.back.red.emissive === 0 &&
      await ev(B, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return !!(d && d.lock && d.lockModel && d.lockModelBack && d.lockModel.side === -1 && d.lockModelBack.side === 1 && d.lockModel.greenMat.emissiveIntensity > 1 && d.lockModelBack.greenMat.emissiveIntensity > 1 && d.lockModel.redMat.emissiveIntensity === 0 && d.lockModelBack.redMat.emissiveIntensity === 0); }),
      { A: { primary: setup.primary && setup.primary.green, back: setup.back && setup.back.green } });

    // ---------- A (outside) sets the code 1234 through the real keypad ----------
    await ev(A, () => window.__island.inventory.selectHotbar(0)); // axe, clean view (no placement ghost)
    await sleep(450);
    await control(A);
    const aAim0 = await aimFront();
    await A.page.keyboard.press('KeyE'); await sleep(280);
    const padSet = await ev(A, () => { const D = window.__island.deploy.codeLock; return { open: D.padOpen, mode: D.padMode, title: document.getElementById('codepad-title').textContent, doorOpen: window.__island.deploy.placed.find((q) => q.type === 'door').open }; });
    for (const d of ['1', '2', '3', '4']) await A.page.keyboard.press('Digit' + d);
    await sleep(80); await A.page.keyboard.press('Enter'); await sleep(650);
    await B.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return !!(d && d.lock && d.lock.locked && d.lock.code === '1234'); }, { timeout: 5000 }).catch(() => {});
    await ev(A, async () => { await new Promise((r) => setTimeout(r, 700)); }); // let the zap/lamps settle
    const lockedA = await ev(A, () => {
      const d = window.__island.deploy.placed.find((q) => q.type === 'door'), D = window.__island.deploy.codeLock;
      const lm = (m) => ({ green: +m.greenMat.emissiveIntensity.toFixed(2), red: +m.redMat.emissiveIntensity.toFixed(2), greenColor: m.greenMat.color.getHex(), redColor: m.redMat.color.getHex(), zapT: m.zapT });
      return { lock: JSON.parse(JSON.stringify(d.lock)), api: D.doorLock(d.id), padOpen: D.padOpen, doorOpen: d.open, openT: d.openT, primary: lm(d.lockModel), back: lm(d.lockModelBack), authorized: D.isAuthorized(d), me: __island.multiplayer.id };
    });
    const lockedB = await ev(B, () => {
      const d = window.__island.deploy.placed.find((q) => q.type === 'door'), D = window.__island.deploy.codeLock;
      const lm = (m) => ({ green: +m.greenMat.emissiveIntensity.toFixed(2), red: +m.redMat.emissiveIntensity.toFixed(2), greenColor: m.greenMat.color.getHex(), redColor: m.redMat.color.getHex() });
      return { lock: JSON.parse(JSON.stringify(d.lock)), primary: lm(d.lockModel), back: lm(d.lockModelBack), authB: D.isAuthorized(d), bId: __island.multiplayer.id };
    });
    check('A sets code 1234 from the OUTSIDE keypad: keypad opened in SET CODE mode, door stayed closed, lock becomes locked/authorized for A; red lamps ON and green OFF on BOTH models on A and on B (one shared state)',
      aAim0 && aAim0.side === -1 && padSet.open && padSet.mode === 'set' && padSet.title === 'SET CODE' && padSet.doorOpen === false &&
      lockedA.lock && lockedA.lock.locked === true && lockedA.lock.code === '1234' && lockedA.lock.side === -1 && lockedA.lock.authorized.includes(lockedA.me) && lockedA.authorized && !lockedA.padOpen && lockedA.doorOpen === false &&
      lockedA.primary.red > 1 && lockedA.primary.green === 0 && lockedA.back.red > 1 && lockedA.back.green === 0 &&
      lockedB.lock.locked === true && lockedB.lock.code === '1234' && lockedB.primary.red > 1 && lockedB.primary.green === 0 && lockedB.back.red > 1 && lockedB.back.green === 0 && lockedB.authB === false &&
      JSON.stringify(lockedA.lock) === JSON.stringify(lockedB.lock),
      { aAim0, padSet, lockedA, lockedB });

    // Front (outside) screenshot of the locked door: both models exist; A sees primary face.
    await front(A, 300);
    const aFrontHit = await aimFront();
    const frontView = await ev(A, () => {
      const isl = window.__island, d = isl.deploy.placed.find((q) => q.type === 'door'), D = isl.deploy.codeLock;
      return { vm: isl.vm, under: D.underCrosshair(), ghostVisible: D.ghostVisible, doorOpen: d.open, lock: JSON.parse(JSON.stringify(d.lock)) };
    });
    await shot(A, 'world_lock_front_locked.png');

    // ---------- B (inside) sees and uses the lock on the INSIDE face ----------
    await ev(B, async (site) => { const isl = window.__island; isl.inventory.selectHotbar(0); isl.warp(site.x, site.z + 0.62); isl.player.vel.set(0, 0, 0); isl.tick(0.001); try { isl.multiplayer.syncNow(); } catch (e) {} await new Promise((r) => setTimeout(r, 500)); }, SITE);
    await front(B, 300);
    await control(B);
    const aimBack = () => ev(B, async () => {
      const isl = window.__island, d = isl.deploy.placed.find((q) => q.type === 'door');
      d.group.updateMatrixWorld(true);
      const V = isl.camera.position.constructor, wp = d.lockModelBack.root.getWorldPosition(new V()), e = isl.camera.position;
      const dx = wp.x - e.x, dy = wp.y - e.y, dz = wp.z - e.z;
      isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
      await new Promise((r) => setTimeout(r, 420));
      return { hit: isl.deploy.codeLock.underCrosshair(), backWorld: wp.toArray(), eye: e.toArray() };
    });
    const backAim = await aimBack();
    const backView = await ev(B, () => {
      const isl = window.__island, d = isl.deploy.placed.find((q) => q.type === 'door'), D = isl.deploy.codeLock;
      const wp = d.lockModelBack.root.getWorldPosition(new (isl.camera.position.constructor)());
      return { vm: isl.vm, under: D.underCrosshair(), backWorld: wp.toArray(), primaryWorld: d.lockModel.root.getWorldPosition(new (isl.camera.position.constructor)()).toArray(), doorOpen: d.open, lock: JSON.parse(JSON.stringify(d.lock)), cam: isl.camera.position.toArray() };
    });
    check('outside, A aims at the FRONT hardware (crosshair resolves side -1 = door.lock.side); inside, B aims at the BACK hardware: underCrosshair resolves the inside duplicate (side +1, opposite the primary) and it is nearer to B than the outside model',
      !!aFrontHit && aFrontHit.side === -1 && backView.under && backView.under.side === 1 &&
      backView.under.distance < Math.hypot(backView.primaryWorld[0] - backView.cam[0], backView.primaryWorld[1] - backView.cam[1], backView.primaryWorld[2] - backView.cam[2]) &&
      backView.lock.locked === true && backView.lock.code === '1234' && frontView.lock.locked === true && frontView.lock.code === '1234',
      { aFrontHit, frontView, backView });
    await shot(B, 'world_lock_back_locked.png');

    // C stands inside beside B as an unblurred inside observer of the duplicate
    // hardware (B's own keypad modal blurs B's view while entering a code).
    await ev(C, async (site) => { const isl = window.__island; isl.inventory.selectHotbar(0); isl.warp(site.x - 0.62, site.z + 0.42); isl.player.vel.set(0, 0, 0); isl.tick(0.001); try { isl.multiplayer.syncNow(); } catch (e) {} await new Promise((r) => setTimeout(r, 500)); }, SITE);
    await front(C, 280);
    await ev(C, async () => {
      const isl = window.__island, d = isl.deploy.placed.find((q) => q.type === 'door');
      d.group.updateMatrixWorld(true);
      const V = isl.camera.position.constructor, wp = d.lockModelBack.root.getWorldPosition(new V()), e = isl.camera.position;
      const dx = wp.x - e.x, dy = wp.y - e.y, dz = wp.z - e.z;
      isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
      await new Promise((r) => setTimeout(r, 430));
    });
    const cBackAim = await ev(C, () => window.__island.deploy.codeLock.underCrosshair());
    await front(B, 220);

    // ---------- B (unauthorized) taps E on the back-side lock: authorize keypad ----------
    await B.page.keyboard.press('KeyE'); await sleep(320);
    const bPad = await ev(B, () => { const D = window.__island.deploy.codeLock; return { open: D.padOpen, mode: D.padMode, title: document.getElementById('codepad-title').textContent, prompt: document.getElementById('codepad-prompt').textContent, doorOpen: window.__island.deploy.placed.find((q) => q.type === 'door').open, locked: D.doorLock(1).locked }; });
    check('E on the inside hardware from the unauthorized inside player opens the authorize keypad (ENTER CODE), not the door',
      bPad.open && bPad.mode === 'authorize' && bPad.title === 'ENTER CODE' && bPad.doorOpen === false && bPad.locked === true, bPad);

    // Wrong codes 9999 / 8888 / 7777: the server zaps the lock -> BOTH faces
    // react on every client. Each screenshot gets its own fresh zap so the
    // capture never races the end of a previous one:
    //   9999 (numeric): both models on B (typing), C (inside observer) and A (outside observer);
    //   8888: C, already frontmost inside and NOT typing, captures the unblurred INSIDE face arcing;
    //   7777: A, already frontmost outside, captures the OUTSIDE face arcing.
    const bHealth0 = await ev(B, () => window.__island.vitals.health);
    const typeOnB = async (digits) => { for (const d of digits) await B.page.keyboard.press('Digit' + d); await B.page.keyboard.press('Enter'); };
    const zOf = (p) => ev(p, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); const z = (m) => ({ zapT: m.zapT, visible: !!(m.zapMesh && m.zapMesh.visible), opacity: m.zapMat ? +m.zapMat.opacity.toFixed(2) : null }); return { primary: z(d.lockModel), back: z(d.lockModelBack) }; });
    await typeOnB('9999');
    await B.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return d && d.lockModel.zapT > 0 && d.lockModelBack.zapT > 0; }, { timeout: 3500, polling: 15 }).catch(() => {});
    const zapB = await ev(B, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return { health: window.__island.vitals.health, entry: window.__island.deploy.codeLock.entry, notice: window.__island.deploy.codeLock.notice, padOpen: window.__island.deploy.codeLock.padOpen }; });
    const zapC1 = await zOf(C), zapA1 = await zOf(A);
    check('wrong code 9999 entered from the INSIDE keypad: server deals 10 damage and broadcasts the zap; BOTH models (outside primary + inside duplicate) arc on B, the inside observer C and the outside observer A; keypad stays open with cleared entry',
      cBackAim && cBackAim.side === 1 && zapB.health === bHealth0 - 10 && zapB.padOpen && zapB.entry === '' && /WRONG CODE/.test(zapB.notice || '') &&
      [zapA1, zapC1].every((z) => z.primary.zapT > 0 && z.back.zapT > 0 && z.primary.visible && z.back.visible),
      { cBackAim, zapA1, zapC1, zapB });
    await sleep(650);
    // 8888: inside observer C (not typing, so no blurred modal) is already
    // frontmost and captures the unblurred INSIDE duplicate hardware arcing.
    await front(C, 250);
    await typeOnB('8888');
    await C.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return d && d.lockModel.zapT > 0 && d.lockModelBack.zapT > 0 && d.lockModelBack.zapMesh && d.lockModelBack.zapMesh.visible; }, { timeout: 3500, polling: 10 }).catch(() => {});
    const zapC2 = await zOf(C);
    await shot(C, 'world_lock_back_zap.png');
    const zapA2 = await zOf(A);
    check('wrong code 8888 from the inside while C watches the inside face: C captures the duplicate hardware arcing; both models still zap on the outside observer A too (zapT > 0, visible)',
      zapC2.back.zapT > 0 && zapC2.back.visible && zapC2.primary.zapT > 0 && zapC2.primary.visible && zapA2.primary.zapT > 0 && zapA2.back.zapT > 0 && zapA2.primary.visible && zapA2.back.visible,
      { zapC2, zapA2 });
    await front(B, 30);
    await shot(B, 'world_lock_back_wrongcode.png');
    await sleep(650);
    // 7777: outside observer A (already frontmost) captures the FRONT primary hardware arcing.
    await front(A, 250);
    await typeOnB('7777');
    await A.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return d && d.lockModel.zapT > 0 && d.lockModelBack.zapT > 0 && d.lockModel.zapMesh && d.lockModel.zapMesh.visible; }, { timeout: 3500, polling: 10 }).catch(() => {});
    const zapA3 = await zOf(A);
    await shot(A, 'world_lock_front_zap.png');
    check('wrong code 7777 from the inside: the outside player A captures the electrical arc on the outside primary hardware while the inside duplicate model zaps too (both zapT > 0)',
      zapA3.primary.zapT > 0 && zapA3.back.zapT > 0 && zapA3.primary.visible && zapA3.back.visible, zapA3);
    const bAfterZaps = await ev(B, () => ({ health: window.__island.vitals.health, open: window.__island.deploy.codeLock.padOpen, locked: window.__island.deploy.placed.find((q) => q.type === 'door').lock.locked }));
    check('three wrong codes from the inside cost exactly 30 health on B (100 -> 70); the keypad stays open and the authoritative lock stays locked',
      bAfterZaps.health === bHealth0 - 30 && bAfterZaps.open === true && bAfterZaps.locked === true, { bHealth0, bAfterZaps });
    await front(B, 150);

    // correct code 1234 from the inside keypad -> authorized on the authoritative lock.
    await sleep(500);
    for (const d of ['1', '2', '3', '4']) await B.page.keyboard.press('Digit' + d);
    await B.page.keyboard.press('Enter'); await sleep(700);
    await A.page.waitForFunction((id) => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return !!(d && d.lock && d.lock.authorized.includes(id)); }, { timeout: 5000 }, B.id).catch(() => {});
    await ev(B, async () => { await new Promise((r) => setTimeout(r, 800)); });
    const auth = await Promise.all([A, B].map((p) => ev(p, (bId) => {
      const d = window.__island.deploy.placed.find((q) => q.type === 'door'), D = window.__island.deploy.codeLock, m = d.lockModel, mb = d.lockModelBack;
      return { lock: JSON.parse(JSON.stringify(d.lock)), authB: D.isAuthorized(d), padOpen: D.padOpen, bId, models: { primary: { red: +m.redMat.emissiveIntensity.toFixed(2), green: +m.greenMat.emissiveIntensity.toFixed(2) }, back: { red: +mb.redMat.emissiveIntensity.toFixed(2), green: +mb.greenMat.emissiveIntensity.toFixed(2) } } };
    }, B.id)));
    check('B enters the correct code 1234 on the inside keypad: B becomes authorized on the single authoritative lock (replicated to A), keypad closes, red lamps stay ON on both faces on both clients',
      auth[0].lock.locked && auth[0].lock.code === '1234' && auth[0].lock.authorized.includes(A.id) && auth[0].lock.authorized.includes(B.id) && auth[1].authB === true && !auth[1].padOpen && !auth[0].padOpen &&
      [auth[0], auth[1]].every((s) => s.models.primary.red > 1 && s.models.primary.green === 0 && s.models.back.red > 1 && s.models.back.green === 0) &&
      JSON.stringify(auth[0].lock) === JSON.stringify(auth[1].lock),
      { A: auth[0], B: auth[1] });

    // ---------- B (authorized) hold-E radial from the INSIDE face ----------
    await front(B, 250);
    await control(B);
    await aimBack();
    await B.page.keyboard.down('KeyE'); await sleep(640);
    const radial = await ev(B, () => { const D = window.__island.deploy.codeLock; const el = document.getElementById('lock-radial'); return { open: D.radialOpen, actions: D.radialActions, labels: D.radialLabels, held: D.heldGesture, cls: el.classList.contains('open'), aria: el.getAttribute('aria-hidden'), sub: document.getElementById('lock-radial-sub').textContent, hi: D.radialHi, padOpen: D.padOpen }; });
    await shot(B, 'world_lock_back_radial.png');
    await B.page.keyboard.up('KeyE'); await sleep(320);
    const radialAfter = await ev(B, () => { const D = window.__island.deploy.codeLock, d = window.__island.deploy.placed.find((q) => q.type === 'door'); return { open: D.radialOpen, padOpen: D.padOpen, doorOpen: d.open, lock: JSON.parse(JSON.stringify(d.lock)) }; });
    check('holding E on the inside hardware as an authorized player opens the normal lock radial (Unlock / Open Door / Knock) over the inside view; releasing without a choice cancels without changing the lock',
      radial.open && radial.cls && radial.aria === 'false' && radial.actions.join(',') === 'unlock,toggle,knock' && radial.labels.includes('Open Door') && /LOCKED/.test(radial.sub || '') && !radial.padOpen && radial.held && radial.held.active === true &&
      !radialAfter.open && !radialAfter.padOpen && radialAfter.doorOpen === false && radialAfter.lock.locked === true && radialAfter.lock.code === '1234',
      { radial, radialAfter });

    // ---------- B (authorized) taps E on the inside hardware: door toggles, lock stays locked, hardware rides the leaf ----------
    await control(B);
    const beforeSwing = await ev(B, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); const V = window.__island.camera.position.constructor; return { back: d.lockModelBack.root.getWorldPosition(new V()).toArray(), primary: d.lockModel.root.getWorldPosition(new V()).toArray(), open: d.open, openT: d.openT }; });
    await B.page.keyboard.press('KeyE'); await sleep(850);
    await A.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return !!(d && d.open === true && d.openT === 1); }, { timeout: 5000 }).catch(() => {});
    const swing = await ev(B, () => {
      const isl = window.__island, d = isl.deploy.placed.find((q) => q.type === 'door'), V = isl.camera.position.constructor;
      return { open: d.open, openT: d.openT, angle: d.angle, lock: JSON.parse(JSON.stringify(d.lock)), parents: [d.lockModel.root.parent === d.pivot, d.lockModelBack.root.parent === d.pivot],
        primary: d.lockModel.root.getWorldPosition(new V()).toArray(), back: d.lockModelBack.root.getWorldPosition(new V()).toArray(), padOpen: isl.deploy.codeLock.padOpen, under: isl.deploy.codeLock.underCrosshair() };
    });
    await sleep(180);
    check('B (authorized) taps E on the inside hardware: the locked door swings open without a keypad, the lock stays locked once, and BOTH hardware models move with the leaf about the hinge',
      beforeSwing.open === false && swing.open === true && swing.openT === 1 && Math.abs(swing.angle) > 1 && swing.lock.locked === true && swing.lock.code === '1234' && swing.parents[0] && swing.parents[1] && !swing.padOpen &&
      Math.hypot(swing.back[0] - beforeSwing.back[0], swing.back[2] - beforeSwing.back[2]) > 0.3 && Math.hypot(swing.primary[0] - beforeSwing.primary[0], swing.primary[2] - beforeSwing.primary[2]) > 0.3,
      { beforeSwing, swing });

    await front(B, 250);
    await control(B);
    await B.page.keyboard.press('KeyE'); await sleep(900);
    const closedAgain = await ev(B, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return { open: d.open, openT: d.openT, locked: d.lock.locked, code: d.lock.code }; });
    await A.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return !!(d && d.open === false && d.openT === 0); }, { timeout: 5000 }).catch(() => {});
    check('a second authorized E tap from the inside closes the door again; it remains locked on the single shared state and the outside observer sees it closed',
      closedAgain.open === false && closedAgain.openT === 0 && closedAgain.locked === true && closedAgain.code === '1234' && await ev(A, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return d.open === false && d.openT === 0 && d.lock.locked === true; }), closedAgain);

    check('no page or console errors on any of the three real clients', A.errs.length === 0 && B.errs.length === 0 && C.errs.length === 0, { A: A.errs.slice(0, 5), B: B.errs.slice(0, 5), C: C.errs.slice(0, 5) });
  } catch (e) {
    console.error('FATAL', e);
    checks.push({ name: 'fatal', ok: false });
  }
  await browser.close();
  const passed = checks.filter((c) => c.ok).length;
  console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1;
})();
