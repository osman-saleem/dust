// Task 35 regression probe: door code locks (item/model/placement/keypad/
// authorization/radial actions/knock/zap/damage and multiplayer sync).
// Run: node dbg/task35_code_lock.js  (expects http://localhost:8021)
// SHOT=1 writes inspected PNG evidence under dbg/task35_*.png.
const path = require('path');
const puppeteer = require('./virtual_input');
const { grantLegacyKit, LEGACY_KIT_NO_CLOTHES } = require('./probe_kit');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const room = 'codelock_' + Date.now();
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2400); } catch (e) { return String(detail); } })() : ''));
  };
  const near = (a, b, tol = 1e-4) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;
  async function mk(name) {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720 });
    const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    await page.goto(`${BASE}/index.html?room=${room}&name=${name}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.multiplayer', { timeout: 60000 });
    await page.waitForFunction('window.__island.multiplayer.online === true', { timeout: 15000 });
    // Base-game handoff: restore the historical starter kit (axe, plan, bow,
    // arrows, pickaxe, door x3; code lock x3 above) as an explicit fixture. This
    // probe was written before the five wardrobe garments were added and counts
    // the pre-wardrobe 15 filled slots, so use the no-clothes variant.
    await grantLegacyKit(page, LEGACY_KIT_NO_CLOTHES);
    return { name, page, errs, id: null };
  }
  const ev = (p, fn, arg) => p.page.evaluate(fn, arg);
  const front = async (p, ms = 250) => {
    await p.page.bringToFront();
    await p.page.waitForFunction(() => document.visibilityState === 'visible', { timeout: 1500 }).catch(() => {});
    await sleep(ms);
  };
  // Keyboard/pointer gameplay requires the page's hidden-cursor control. A
  // backgrounded tab can lose real pointer lock; put it in the game's soft
  // control state (the same state used by its own Escape fallback) if needed.
  const control = async (p) => {
    await front(p, 260);
    let s = await ev(p, () => ({ options: window.__island.optionsOpen, locked: !!document.pointerLockElement }));
    if (s.options) { await p.page.keyboard.press('Escape'); await sleep(300); }
    s = await ev(p, () => ({ locked: !!document.pointerLockElement }));
    if (!s.locked) { await ev(p, () => window.__island.inventory.setLocked(true)); await sleep(90); }
  };
  const aimDoor = (p) => ev(p, async () => {
    const isl = window.__island, d = isl.deploy.placed.find((q) => q.type === 'door'), e = isl.camera.position;
    const dx = d.x - e.x, dy = d.base + 1.05 - e.y, dz = d.z - e.z;
    isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
    await new Promise((r) => setTimeout(r, 380));
  });
  const aimLock = (p) => ev(p, async () => {
    const isl = window.__island, d = isl.deploy.placed.find((q) => q.type === 'door');
    if (!d || !d.lockModel) return null;
    d.group.updateMatrixWorld(true);
    const V = isl.camera.position.constructor, wp = d.lockModel.root.getWorldPosition(new V()), e = isl.camera.position;
    const dx = wp.x - e.x, dy = wp.y - e.y, dz = wp.z - e.z;
    isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
    await new Promise((r) => setTimeout(r, 380));
    return isl.deploy.codeLock.underCrosshair();
  });
  const A = await mk('Alice'), B = await mk('Bob'), C = await mk('Cara');
  for (const p of [A, B, C]) { await front(p, 120); p.id = await ev(p, () => window.__island.multiplayer.id); }
  check('three real clients connected to one shared room', [A, B, C].every((p) => p.id) && new Set([A.id, B.id, C.id]).size === 3, { A: A.id, B: B.id, C: C.id });

  // ---------- default inventory, item metadata and icon ----------
  await front(A, 350);
  const initial = await ev(A, () => {
    const isl = window.__island, inv = isl.inventory.slots, it = isl.items.code_lock;
    return {
      item: it ? { name: it.name, stack: it.stack, category: it.category, icon: String(it.iconUrl || '').slice(0, 32), iconLen: String(it.iconUrl || '').length } : null,
      slot2: inv[2] ? { ...inv[2] } : null, hotbar: inv.slice(24).map((s) => s ? { ...s } : null),
      filled: inv.filter(Boolean).length, totalLocks: inv.reduce((n, s) => n + (s && s.id === 'code_lock' ? s.count : 0), 0),
      countText: document.querySelector('.slot[data-slot="2"] .count').textContent,
      bg: document.querySelector('.slot[data-slot="2"]').style.backgroundImage.slice(0, 30),
    };
  });
  check('code lock is a stackable deployable item with a drawn icon; defaults include exactly 3 in upper slot 3',
    initial.item && initial.item.name === 'Code Lock' && initial.item.category === 'deployable' && initial.item.stack > 3 &&
      initial.item.icon.startsWith('data:image/png') && initial.item.iconLen > 1000 &&
      initial.slot2 && initial.slot2.id === 'code_lock' && initial.slot2.count === 3 && initial.totalLocks === 3 && initial.filled === 15 &&
      initial.countText === 'x3' && initial.bg.startsWith('url("data:image/png'),
    initial);
  check('default hotbar is unchanged (axe, plan, bow, arrows, pickaxe, door)',
    initial.hotbar.map((s) => s && s.id).join(',') === 'axe,build_plan,bow,arrow,pickaxe,door' && initial.hotbar[5].count === 3,
    initial.hotbar);

  // ---------- real start, build a doorway and place its real door ----------
  await A.page.mouse.click(640, 360); await sleep(420);
  const setup = await ev(A, async () => {
    const isl = window.__island, B = isl.build, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // Base-game prerequisite: the foundation+doorway placements below are
    // charged 200+100 Wood and need the build_plan from the fixture. Stage wood
    // in a free upper slot and sync the authoritative profile before building.
    isl.inventory.slots[23] = { id: 'wood', count: 1000 }; renderSlots(); isl.multiplayer.syncLoadoutNow(true); await sleep(280);
    isl.setYaw(0); isl.setPitch(0); B.clearAll();
    const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const frame = B.placeAt('wall_doorway', { type: 'wall_doorway', fid: f.piece.id, e: 2 });
    if (!f.ok || !frame.ok) return { ok: false, f: f.reason, frame: frame.reason };
    const fd = frame.piece.d;
    isl.warp(0, -0.65); await sleep(380);
    const aim = async (x, y, z) => {
      const e = isl.camera.position, dx = x - e.x, dy = y - e.y, dz = z - e.z;
      isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
      await sleep(360);
    };
    const cs = Math.cos(fd.yaw), sn = Math.sin(fd.yaw);
    const W = (lx, ly) => [fd.mid[0] + lx * cs, fd.base + ly, fd.mid[1] - lx * sn];
    window.__t35 = { frameId: frame.piece.id, foundationId: f.piece.id, fd: { mid: fd.mid, base: fd.base, yaw: fd.yaw }, center: W(0, 1.05), aim };
    await aim(...W(0, 1.05));
    return { ok: true, frame: { id: frame.piece.id, mid: fd.mid, base: fd.base, yaw: fd.yaw }, center: window.__t35.center, eye: isl.camera.position.toArray() };
  });
  check('doorway frame built and player aimed at it', setup.ok && setup.frame && setup.frame.id, setup);
  await A.page.keyboard.press('Digit6'); await sleep(420);
  await A.page.mouse.down({ button: 'left' }); await sleep(35); await A.page.mouse.up({ button: 'left' }); await sleep(500);
  const afterDoor = await ev(A, () => {
    const isl = window.__island, d = isl.deploy.placed.find((q) => q.type === 'door');
    if (!d) return { door: null, preview: isl.deploy.preview };
    const wp = d.lockModel ? d.lockModel.root.getWorldPosition(new (isl.camera.position.constructor)()).toArray() : null;
    return { door: { id: d.id, type: d.type, netUid: d.netUid || null, x: d.x, z: d.z, base: d.base, yaw: d.yaw, lock: d.lock, open: d.open }, preview: isl.deploy.preview ? { type: isl.deploy.preview.type, valid: isl.deploy.preview.valid } : null, doorCount: isl.deploy.placed.filter((q) => q.type === 'door').length };
  });
  await B.page.waitForFunction(() => window.__island.deploy.placed.some((q) => q.type === 'door'), { timeout: 5000 }).catch(() => {});
  await C.page.waitForFunction(() => window.__island.deploy.placed.some((q) => q.type === 'door'), { timeout: 5000 }).catch(() => {});
  const doorsRemote = await Promise.all([B, C].map((p) => ev(p, () => window.__island.deploy.placed.filter((q) => q.type === 'door').map((q) => ({ id: q.id, netUid: q.netUid || null, lock: q.lock, open: q.open })))));
  check('real click placed the door and it replicated to both observers', afterDoor.doorCount === 1 && afterDoor.door && afterDoor.door.netUid && doorsRemote.every((x) => x.length === 1 && x[0].lock == null), { door: afterDoor.door, remote: doorsRemote });

  // Temporarily move the default code-lock stack into hotbar slot 6 so the
  // real hotbar key and real LMB placement path can be exercised.
  const moved = await ev(A, () => { const isl = window.__island, inv = isl.inventory.slots; inv[29] = inv[2]; inv[2] = null; isl.inventory.selectHotbar(5); return { vm: isl.vm, selected: isl.inventory.selected, count: inv[29].count }; });
  await sleep(350);
  const ghostInfo = await ev(A, () => { const isl = window.__island, D = isl.deploy, g = D.ghost; return { vm: isl.vm, preview: D.preview ? JSON.parse(JSON.stringify(D.preview)) : null, ghostVisible: D.ghostVisible, ghostExists: !!g, ghostName: g && g.name, ghostChildren: g ? g.children.length : 0, childTypes: g ? g.children.map((c) => c.type + ':' + (c.name || '') + ':' + (c.material ? c.material.color.getHexString() : 'no-material')) : [], ghostHex: g && g.children[0] && g.children[0].material && g.children[0].material.color ? '#' + g.children[0].material.color.getHexString() : null }; });
  check('equipping code lock previews its hardware snapped onto the aimed door with the green valid ghost', moved.vm === 'code_lock' && ghostInfo.preview && ghostInfo.preview.type === 'code_lock' && ghostInfo.preview.valid === true && ghostInfo.ghostVisible && ghostInfo.ghostName === 'code-lock-ghost' && ghostInfo.ghostHex === '#3dff88', { moved, ghostInfo, errors: A.errs.slice(0, 5) });
  if (process.env.SHOT) await A.page.screenshot({ path: path.join(__dirname, 'task35_lock_ghost.png') });
  await A.page.mouse.down({ button: 'left' }); await sleep(35); await A.page.mouse.up({ button: 'left' }); await sleep(650);
  const installed = await ev(A, () => {
    const isl = window.__island, d = isl.deploy.placed.find((q) => q.type === 'door'), D = isl.deploy.codeLock;
    if (!d || !d.lock) return { lock: null, preview: isl.deploy.preview, count: isl.inventory.slots[29] && isl.inventory.slots[29].count };
    const m = d.lockModel, inv = isl.inventory.slots;
    const gp = m.greenMat, rm = m.redMat;
    return {
      lock: JSON.parse(JSON.stringify(d.lock)), count: inv[29] && inv[29].count, totalLocks: inv.reduce((n, s) => n + (s && s.id === 'code_lock' ? s.count : 0), 0),
      mounted: m.root.parent === d.pivot, rootName: m.root.name,
      parts: (() => { const out = {}; m.root.traverse((o) => { if (o.isMesh) out[o.name || '(screw)'] = { geo: o.geometry.type, order: o.renderOrder, depth: o.material.depthTest, side: o.material.side }; }); return out; })(),
      lights: { green: { color: gp.color.getHex(), emissive: gp.emissive.getHex(), intensity: gp.emissiveIntensity }, red: { color: rm.color.getHex(), emissive: rm.emissive.getHex(), intensity: rm.emissiveIntensity }, greenLocalX: m.greenMesh.position.x, redLocalX: m.redMesh.position.x },
      config: D.config, apiLock: D.doorLock(d.id), preview: isl.deploy.preview ? { type: isl.deploy.preview.type, valid: isl.deploy.preview.valid, reason: isl.deploy.preview.reason } : null,
      worldPos: m.root.getWorldPosition(new (isl.camera.position.constructor)()).toArray(),
    };
  });
  await B.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return !!(d && d.lock && d.lockModel); }, { timeout: 6000 }).catch(() => {});
  await C.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return !!(d && d.lock && d.lockModel); }, { timeout: 6000 }).catch(() => {});
  const snapDoor = (p) => ev(p, () => { const isl = window.__island, d = isl.deploy.placed.find((q) => q.type === 'door'); if (!d || !d.lock) return null; const m=d.lockModel; return { lock: JSON.parse(JSON.stringify(d.lock)), mounted:m.root.parent===d.pivot, greenOn:m.greenMat.emissiveIntensity>0.5 && m.greenMat.color.getHex()===isl.deploy.codeLock.config.greenOn, redOn:m.redMat.emissiveIntensity>0.5 && m.redMat.color.getHex()===isl.deploy.codeLock.config.redOn, parts:m.root.children.filter(c=>c.isMesh).map(c=>c.name) }; });
  const remoteInstalled = await Promise.all([snapDoor(B), snapDoor(C)]);
  check('real LMB placed one code lock on the door, consumed one item and left two of the default three',
    installed.lock && installed.lock.locked === false && installed.lock.code === null && installed.lock.authorized.length === 0 && installed.count === 2 && installed.totalLocks === 2 && installed.preview && installed.preview.valid === false && installed.preview.reason === 'occupied',
    { lock: installed.lock, count: installed.count, total: installed.totalLocks, preview: installed.preview });
  check('lock is parented to the door hinge pivot as a board + numberpad + two big lamps; green is on at left, red off at right',
    installed.mounted && installed.rootName === 'code-lock' && installed.parts['code-lock-board'] && installed.parts['code-lock-board'].geo === 'BoxGeometry' &&
      installed.parts['code-lock-keypad'] && installed.parts['code-lock-keypad'].geo === 'PlaneGeometry' &&
      installed.parts['code-lock-green-light'] && installed.parts['code-lock-green-light'].geo === 'SphereGeometry' &&
      installed.parts['code-lock-red-light'] && installed.parts['code-lock-red-light'].geo === 'SphereGeometry' &&
      installed.lights.greenLocalX < installed.lights.redLocalX &&
      installed.lights.green.intensity > 1 && installed.lights.green.color === installed.config.greenOn &&
      installed.lights.red.intensity === 0 && installed.lights.red.color === installed.config.redOff,
    { mounted: installed.mounted, parts: installed.parts, lights: installed.lights });
  check('the installed unlocked lock and its green/red lamps replicate to both observers',
    remoteInstalled.every((s) => s && s.lock && s.lock.locked === false && s.mounted && s.greenOn && !s.redOn && s.parts.includes('code-lock-board') && s.parts.includes('code-lock-keypad') && s.parts.includes('code-lock-green-light') && s.parts.includes('code-lock-red-light')),
    remoteInstalled);
  // Put the axe away so the clean close-up screenshots show the actual dark
  // hardware rather than the red invalid-placement ghost of a still-held stack.
  await A.page.keyboard.press('Digit1'); await sleep(480);
  const cleanView = await ev(A, () => ({ vm: window.__island.vm, ghostVisible: window.__island.deploy.ghostVisible, ghostName: window.__island.deploy.ghost && window.__island.deploy.ghost.name }));
  check('switching away hides the placement ghost so the installed lock is seen unobscured', cleanView.vm === 'axe' && cleanView.ghostVisible === false, cleanView);
  if (process.env.SHOT) await A.page.screenshot({ path: path.join(__dirname, 'task35_code_lock_unlocked.png') });

  // ---------- unlocked: E on door opens the blurred keypad, never the door ----------
  await A.page.mouse.click(640, 360).catch(() => {}); await sleep(200); // ensure canvas focus; already locked normally
  await ev(A, async () => { await window.__t35.aim(...window.__t35.center); });
  await A.page.keyboard.press('KeyE'); await sleep(260);
  const padSet = await ev(A, () => {
    const isl = window.__island, D = isl.deploy.codeLock, el = D.element, cs = getComputedStyle(el), panel = el.querySelector('.codepad-panel');
    return { open: D.padOpen, mode: D.padMode, doorOpen: isl.deploy.placed.find((q) => q.type === 'door').open, locked: D.doorLock(1).locked,
      cls: el.classList.contains('open'), body: document.body.classList.contains('codepad-open'), aria: el.getAttribute('aria-hidden'), display: cs.display,
      blur: cs.backdropFilter || cs.webkitBackdropFilter, background: cs.backgroundColor, title: document.getElementById('codepad-title').textContent,
      prompt: document.getElementById('codepad-prompt').textContent, digits: [...el.querySelectorAll('.codepad-digit')].map((x) => x.textContent).join(''),
      keys: [...el.querySelectorAll('[data-codepad-digit]')].map((x) => x.textContent).join(''), inventoryOpen: isl.inventory.open, furnaceOpen: isl.deploy.open, parent: panel && panel.parentElement === el,
      pointerLocked: !!document.pointerLockElement, crosshair: getComputedStyle(document.getElementById('crosshair')).display,
      chatHidden: getComputedStyle(document.getElementById('chat')).display, boxes: [...el.querySelectorAll('.codepad-digit')].length,
    };
  });
  check('on the unlocked placed lock, pressing E does NOT open the door; it opens only a blurred full-screen numberpad setup modal',
    padSet.open && padSet.mode === 'set' && padSet.doorOpen === false && padSet.locked === false && padSet.cls && padSet.body && padSet.aria === 'false' && padSet.display === 'flex' &&
      /blur/.test(padSet.blur || '') && /rgba?\(/.test(padSet.background || '') && padSet.title === 'SET CODE' && padSet.boxes === 4 && padSet.keys === '123456789' + '0' &&
      padSet.inventoryOpen === false && padSet.furnaceOpen === false && !padSet.pointerLocked && padSet.crosshair === 'none' && padSet.digits === '',
    padSet);
  if (process.env.SHOT) await A.page.screenshot({ path: path.join(__dirname, 'task35_codepad_set.png') });

  // Type digits through real keyboard events; incomplete Enter must not lock.
  for (const d of ['1', '2', '3']) await A.page.keyboard.press('Digit' + d);
  await sleep(90);
  const partial = await ev(A, () => { const D = window.__island.deploy.codeLock; return { entry: D.entry, digits: [...D.element.querySelectorAll('.codepad-digit')].map((x) => x.textContent).join('') }; });
  await A.page.keyboard.press('Enter'); await sleep(100);
  const partialAfter = await ev(A, () => { const isl = window.__island, D = isl.deploy.codeLock; return { open: D.padOpen, notice: D.notice, locked: D.doorLock(1).locked, entry: D.entry }; });
  check('real keyboard digits fill the four-box display live; Enter with only three digits refuses and keeps the lock unlocked',
    partial.entry === '123' && partial.digits === '123' && partialAfter.open && partialAfter.notice === 'ENTER ALL 4 DIGITS' && partialAfter.locked === false && partialAfter.entry === '123', { partial, partialAfter });
  await A.page.keyboard.press('Digit4'); await sleep(70);
  await A.page.keyboard.press('Enter'); await sleep(450);
  const afterSet = await ev(A, () => {
    const isl = window.__island, D = isl.deploy.codeLock, d = isl.deploy.placed.find((q) => q.type === 'door'), m = d.lockModel;
    return { open: D.padOpen, mode: D.padMode, lock: D.doorLock(d.id), api: JSON.parse(JSON.stringify(d.lock)), lights: { green: { color: m.greenMat.color.getHex(), intensity: m.greenMat.emissiveIntensity }, red: { color: m.redMat.color.getHex(), intensity: m.redMat.emissiveIntensity } },
      config: D.config, openT: d.openT, doorOpen: d.open, pointerLocked: !!document.pointerLockElement, body: document.body.classList.contains('codepad-open'),
      auth: D.isAuthorized(d), entry: D.entry, notice: D.notice, me: isl.multiplayer.id, panel: getComputedStyle(D.element).display };
  });
  await B.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return !!(d && d.lock && d.lock.locked && d.lock.code === '1234'); }, { timeout: 5000 }).catch(() => {});
  await C.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return !!(d && d.lock && d.lock.locked && d.lock.code === '1234'); }, { timeout: 5000 }).catch(() => {});
  const setObserved = await Promise.all([snapDoor(B), snapDoor(C)]);
  check('entering 1234 + Enter locks the door: code stored, creator authorized, red lamp replaces green, modal closes and camera control returns',
    !afterSet.open && !afterSet.body && afterSet.api.locked === true && afterSet.api.code === '1234' && afterSet.api.authorized.includes(afterSet.me) && afterSet.auth &&
      afterSet.doorOpen === false && afterSet.openT === 0 && afterSet.lights.green.intensity === 0 && afterSet.lights.green.color === afterSet.config.greenOff &&
      afterSet.lights.red.intensity > 1 && afterSet.lights.red.color === afterSet.config.redOn && afterSet.panel === 'none' && afterSet.entry === '',
    afterSet);
  check('locked red-on/green-off state and matching code replicate to both observers', setObserved.every((s) => s && s.lock && s.lock.locked === true && s.lock.code === '1234' && s.lock.authorized.includes(A.id) && s.redOn && !s.greenOn), setObserved);
  if (process.env.SHOT) await A.page.screenshot({ path: path.join(__dirname, 'task35_code_lock_locked.png') });

  // ---------- authorized creator presses E: toggle freely, no keypad ----------
  await sleep(350);
  await A.page.keyboard.press('KeyE'); await sleep(720);
  const openedByA = await ev(A, () => { const isl = window.__island, D = isl.deploy.codeLock, d = isl.deploy.placed.find((q) => q.type === 'door'), m = d.lockModel; const v = new (isl.camera.position.constructor)(); return { open: d.open, openT: d.openT, angle: d.angle, pivot: d.pivot.rotation.y, mountParent:m.root.parent===d.pivot, pad:D.padOpen, local: m.root.position.toArray(), world:m.root.getWorldPosition(v).toArray() }; });
  await B.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return d && d.open && d.openT === 1; }, { timeout: 5000 }).catch(() => {});
  const openOnB = await snapDoor(B);
  check('authorized creator opens the locked door with a plain E press (no numpad); it swings normally and observers see it open',
    openedByA.open === true && openedByA.openT === 1 && openedByA.angle < -1 && openedByA.pad === false && openOnB && openOnB.lock.locked === true && openOnB.redOn && !openOnB.greenOn,
    { openedByA, openOnB });
  // While open, the code-lock model is still a child of the rotated hinge and visually moves with it.
  const lockMoved = await ev(A, () => {
    const isl = window.__island, d = isl.deploy.placed.find((q) => q.type === 'door'), m = d.lockModel; const V = isl.camera.position.constructor;
    const worldOpen = m.root.getWorldPosition(new V()).toArray();
    const saved = d.openT; d.pivot.rotation.y = 0; d.pivot.updateMatrixWorld(true);
    const worldClosed = m.root.getWorldPosition(new V()).toArray();
    d.pivot.rotation.y = d.angle; d.pivot.updateMatrixWorld(true);
    return { worldOpen, worldClosed, moved: Math.hypot(worldOpen[0] - worldClosed[0], worldOpen[1] - worldClosed[1], worldOpen[2] - worldClosed[2]), local: m.root.position.toArray() };
  });
  check('lock, board and lamps move with the door as it opens (same hinge child; world position shifts around the swing)',
    openedByA.mountParent && lockMoved.moved > 0.5 && lockMoved.local[0] > 0.8, lockMoved);
  if (process.env.SHOT) await A.page.screenshot({ path: path.join(__dirname, 'task35_lock_open_authorized.png') });
  // close again with E (aim uses the virtual closed-leaf footprint so it still targets an open door)
  await A.page.keyboard.press('KeyE'); await sleep(900);
  const closedByA = await ev(A, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return { open: d.open, openT: d.openT, angle: d.angle, pad: window.__island.deploy.codeLock.padOpen, colliderActive: d.colliderActive }; });
  check('authorized creator closes it freely with another E, restoring collider without any code prompt', closedByA.open === false && closedByA.openT === 0 && closedByA.angle === 0 && closedByA.colliderActive === true && closedByA.pad === false, closedByA);

  // ---------- unauthorized Bob: E asks for code, wrong code zaps and hurts ----------
  await front(B, 300);
  await ev(B, async () => { const isl = window.__island; isl.warp(-0.9, -0.65); await new Promise((r) => setTimeout(r, 260)); const e = isl.camera.position, c = window.__island.deploy.placed.find((q) => q.type === 'door'); const x=c.x, y=c.base+1.05, z=c.z; const dx=x-e.x, dy=y-e.y, dz=z-e.z; isl.setYaw(Math.atan2(-dx,-dz)); isl.setPitch(Math.atan2(dy,Math.hypot(dx,dz))); await new Promise((r) => setTimeout(r, 380)); });
  // Bob has not clicked yet in his page; obtain pointer control via the real start click.
  await B.page.mouse.click(640, 360); await sleep(450);
  // Re-aim after clicking.
  await ev(B, async () => { const isl = window.__island, c = isl.deploy.placed.find((q) => q.type === 'door'), e = isl.camera.position, dx=c.x-e.x, dy=c.base+1.05-e.y, dz=c.z-e.z; isl.setYaw(Math.atan2(-dx,-dz)); isl.setPitch(Math.atan2(dy,Math.hypot(dx,dz))); await new Promise((r)=>setTimeout(r,350)); });
  const bBefore = await ev(B, () => ({ vm: window.__island.vm, locked: !!document.pointerLockElement, health: window.__island.vitals.health, auth: window.__island.deploy.codeLock.isAuthorized(window.__island.deploy.placed.find((q) => q.type === 'door')) }));
  await B.page.keyboard.press('KeyE'); await sleep(260);
  const bPad = await ev(B, () => { const isl = window.__island, D = isl.deploy.codeLock, d = isl.deploy.placed.find((q) => q.type === 'door'); return { open: D.padOpen, mode: D.padMode, title: document.getElementById('codepad-title').textContent, doorOpen: d.open, locked: d.lock.locked, health: isl.vitals.health, pointer: !!document.pointerLockElement }; });
  check('unauthorized Bob pressing E on the locked door is asked for the code in authorize mode; door stays closed',
    bBefore.locked && bBefore.health === 100 && bBefore.auth === false && bPad.open && bPad.mode === 'authorize' && bPad.title === 'ENTER CODE' && bPad.doorOpen === false && bPad.locked === true && !bPad.pointer,
    { bBefore, bPad });
  if (process.env.SHOT) await B.page.screenshot({ path: path.join(__dirname, 'task35_codepad_authorize.png') });

  // Wrong code through real keyboard; wait for server-authoritative zap/damage.
  // Put Alice's observer view in front of the lock before the room broadcasts
  // the zap, so her live animation loop (and optional screenshot) samples the
  // electrical effect at real speed. Bob's room/DOM events still run normally.
  await control(A); await aimLock(A); await front(A, 180);
  for (const d of ['9', '9', '9', '9']) await B.page.keyboard.press('Digit' + d);
  await B.page.keyboard.press('Enter');
  const bZapSeen = await B.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return d && d.lockModel && d.lockModel.zapT > 0; }, { timeout: 3500, polling: 20 }).then(() => true).catch(() => false);
  const aZapSeen = await A.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return d && d.lockModel && d.lockModel.zapT > 0; }, { timeout: 3500, polling: 20 }).then(() => true).catch(() => false);
  const zapAnim = await ev(A, async () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'), m = d.lockModel; const first = { t: m.zapT, visible: !!(m.zapMesh && m.zapMesh.visible), opacity: m.zapMat && m.zapMat.opacity, rotation: m.root.rotation.z, pos: m.root.position.toArray() }; await new Promise((r)=>setTimeout(r,130)); return { first, later: { t:m.zapT, visible: !!(m.zapMesh && m.zapMesh.visible) } }; });
  // Capture the actual lock mid-zap from Alice's observer view (no keypad
  // blurring the hardware). Bob's modal error gets its own separate capture.
  if (process.env.SHOT) await A.page.screenshot({ path: path.join(__dirname, 'task35_lock_zap.png') });
  const cZapSeen = await C.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return d && d.lockModel && d.lockModel.zapT > 0; }, { timeout: 3500, polling: 20 }).then(() => true).catch(() => false);
  const wrong = await ev(B, async () => { const isl = window.__island, D = isl.deploy.codeLock, d = isl.deploy.placed.find((q) => q.type === 'door'), m = d.lockModel; const zip = { t: m.zapT, visible: m.zapMesh && m.zapMesh.visible, opacity: m.zapMat && m.zapMat.opacity, rotation: m.root.rotation.z, pos: m.root.position.toArray() }; await new Promise((r)=>setTimeout(r,120)); const later = { zapT:m.zapT, visible:m.zapMesh && m.zapMesh.visible }; return { open:D.padOpen, entry:D.entry, notice:D.notice, error:D.element.classList.contains('error'), health:isl.vitals.health, lastDamage:isl.vitals.lastDamage, alive:isl.vitals.alive, auth:D.isAuthorized(d), doorOpen:d.open, lock:D.doorLock(d.id), zip, later, red:{color:m.redMat.color.getHex(),int:m.redMat.emissiveIntensity}, green:{color:m.greenMat.color.getHex(),int:m.greenMat.emissiveIntensity} }; });
  if (process.env.SHOT) { await B.page.screenshot({ path: path.join(__dirname, 'task35_codepad_wrong.png') }); await front(B, 140); }
  const aAfterZap = await ev(A, (id) => { const r = window.__island.multiplayer.remotePlayers.find((q) => q.id === id); return r ? { id: r.id, name: r.name, health: r.health } : null; }, B.id);
  check('wrong 9999 code: room deals exactly 10 damage to Bob (100→90), triggers lastDamage code_lock, keeps keypad open with cleared entry and WRONG notice',
    bPad.health === 100 && wrong.health === 90 && wrong.lastDamage && wrong.lastDamage.amount === 10 && wrong.lastDamage.cause === 'code_lock' && wrong.alive === true && wrong.open === true && wrong.entry === '' && /WRONG CODE/.test(wrong.notice) && wrong.error && wrong.auth === false && wrong.doorOpen === false && aAfterZap && aAfterZap.health === 90,
    { wrong, aAfterZap });
  check('wrong code briefly plays an electrical zap on the lock itself: visible glowing bolt mesh/opacity and lock shudder, then settles; all three clients see the zap',
    bZapSeen && aZapSeen && cZapSeen && zapAnim.first.t > 0 && zapAnim.first.opacity > 0.1 && zapAnim.later.t < zapAnim.first.t && (zapAnim.first.visible || zapAnim.later.visible) && wrong.zip.t > 0,
    { bZapSeen, aZapSeen, cZapSeen, zapAnim, zip: wrong.zip, later: wrong.later, red: wrong.red, green: wrong.green });

  // ---------- correct code authorizes Bob; multiple authorized users ----------
  // First prove an unauthorized holder cannot use the locked hardware radial to
  // bypass the code: holding E on the lock gives no menu, and release returns
  // to the authorize keypad.
  await front(B, 180);
  await B.page.keyboard.press('Escape'); await sleep(300);
  await control(B); const bLockHit = await aimLock(B);
  await B.page.keyboard.down('KeyE'); await sleep(650);
  const bUnauthRadial = await ev(B, () => ({ radial: window.__island.deploy.codeLock.radialOpen, pad: window.__island.deploy.codeLock.padOpen, auth: window.__island.deploy.codeLock.isAuthorized(window.__island.deploy.placed.find((q) => q.type === 'door')) }));
  await B.page.keyboard.up('KeyE'); await sleep(280);
  const bAfterUnauthHold = await ev(B, () => ({ radial: window.__island.deploy.codeLock.radialOpen, pad: window.__island.deploy.codeLock.padOpen, mode: window.__island.deploy.codeLock.padMode }));
  check('a locked-out Bob cannot bypass the lock with the hardware radial: holding E gives no menu, and releasing asks for the code again',
    bLockHit && bLockHit.doorId && bUnauthRadial.auth === false && bUnauthRadial.radial === false && bUnauthRadial.pad === false && bAfterUnauthHold.radial === false && bAfterUnauthHold.pad === true && bAfterUnauthHold.mode === 'authorize',
    { bLockHit, bUnauthRadial, bAfterUnauthHold });
  for (const d of ['1', '2', '3', '4']) await B.page.keyboard.press('Digit' + d);
  await B.page.keyboard.press('Enter'); await sleep(720);
  await A.page.waitForFunction((id) => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return !!(d && d.lock && d.lock.authorized.includes(id)); }, { timeout: 5000 }, B.id).catch(() => {});
  await C.page.waitForFunction((id) => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return !!(d && d.lock && d.lock.authorized.includes(id)); }, { timeout: 5000 }, B.id).catch(() => {});
  const bAuthorized = await Promise.all([A, B, C].map((p) => ev(p, () => { const isl = window.__island, D = isl.deploy.codeLock, d = isl.deploy.placed.find((q) => q.type === 'door'), m = d.lockModel; return { lock: D.doorLock(d.id), auth: D.isAuthorized(d), pad: D.padOpen, health: isl.vitals.health, green: m.greenMat.emissiveIntensity, red: m.redMat.emissiveIntensity }; })));
  check('after the zap, Bob correctly enters 1234: he is added to the authorized list on every client, stays at 90 health and the modal closes',
    bAuthorized[0].auth && bAuthorized[1].auth && !bAuthorized[2].auth &&
      bAuthorized.every((s) => s.lock.locked && s.lock.code === '1234' && s.lock.authorized.includes(A.id) && s.lock.authorized.includes(B.id) && !s.lock.authorized.includes(C.id) && s.lock.authorized.length === 2 && !s.pad && s.red > 1 && s.green === 0) &&
      bAuthorized[1].health === 90 && bAuthorized[0].health === 100 && bAuthorized[2].health === 100,
    { A: bAuthorized[0], B: bAuthorized[1], C: bAuthorized[2], BId: B.id });

  await control(B); await aimDoor(B);
  await B.page.keyboard.press('KeyE'); await sleep(800);
  const bOpened = await ev(B, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return { open: d.open, openT: d.openT, pad: window.__island.deploy.codeLock.padOpen, auth: window.__island.deploy.codeLock.isAuthorized(d), health: window.__island.vitals.health }; });
  await A.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return d && d.open && d.openT === 1; }, { timeout: 5000 }).catch(() => {});
  const aSeesBobOpen = await ev(A, () => window.__island.deploy.placed.find((q) => q.type === 'door').open);
  await B.page.keyboard.press('KeyE'); await sleep(900);
  const bClosed = await ev(B, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return { open: d.open, openT: d.openT, pad: window.__island.deploy.codeLock.padOpen }; });
  check('authorized Bob opens and closes the locked door freely with E, without a keypad; Alice sees his door swing',
    bOpened.auth && bOpened.pad === false && bOpened.open === true && bOpened.openT === 1 && bOpened.health === 90 && aSeesBobOpen === true && bClosed.open === false && bClosed.openT === 0 && bClosed.pad === false,
    { bOpened, aSeesBobOpen, bClosed });

  // Third player Cara: authorize using real MOUSE CLICKS on the on-screen
  // number pad (not keyboard digits), proving the rendered buttons work.
  await front(C, 280);
  await C.page.mouse.click(640, 360); await sleep(480);
  await ev(C, async () => { window.__island.warp(0.9, -0.65); await new Promise((r) => setTimeout(r, 280)); });
  await control(C); await aimDoor(C);
  await C.page.keyboard.press('KeyE'); await sleep(280);
  const cPad = await ev(C, () => { const D = window.__island.deploy.codeLock; return { open: D.padOpen, mode: D.padMode, entry: D.entry, auth: D.isAuthorized(window.__island.deploy.placed.find((q) => q.type === 'door')) }; });
  for (const d of ['1', '2', '3', '4']) {
    const box = await (await C.page.$(`.codepad-key[data-codepad-digit="${d}"]`)).boundingBox();
    await C.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await sleep(55);
  }
  const cEntry = await ev(C, () => { const D = window.__island.deploy.codeLock; return { entry: D.entry, digits: [...D.element.querySelectorAll('.codepad-digit')].map((x) => x.textContent).join(''), notice: D.notice }; });
  await C.page.keyboard.press('Enter'); await sleep(780);
  await A.page.waitForFunction((id) => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return !!(d && d.lock && d.lock.authorized.includes(id)); }, { timeout: 5000 }, C.id).catch(() => {});
  const cAuthorized = await ev(C, () => { const isl = window.__island, D = isl.deploy.codeLock, d = isl.deploy.placed.find((q) => q.type === 'door'); return { auth: D.isAuthorized(d), lock: D.doorLock(d.id), health: isl.vitals.health, pad: D.padOpen }; });
  const allAuth = await Promise.all([A, B, C].map((p) => ev(p, () => window.__island.deploy.codeLock.doorLock(window.__island.deploy.placed.find((q) => q.type === 'door').id))));
  check('Cara authorizes as a third user through real clicks on the visible on-screen numberpad; all three players are authorized together',
    cPad.open && cPad.mode === 'authorize' && !cPad.auth && cPad.entry === '' && cEntry.entry === '1234' && cEntry.digits === '1234' && cEntry.notice === '' && cAuthorized.auth && !cAuthorized.pad && cAuthorized.health === 100 &&
      allAuth.every((l) => l && l.locked && l.code === '1234' && l.authorized.includes(A.id) && l.authorized.includes(B.id) && l.authorized.includes(C.id) && l.authorized.length === 3),
    { cPad, cEntry, cAuthorized, auth: allAuth.map((l) => l && l.authorized) });
  await C.page.keyboard.press('KeyE'); await sleep(760);
  const cOpened = await ev(C, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return { open: d.open, openT: d.openT, pad: window.__island.deploy.codeLock.padOpen }; });
  await C.page.keyboard.press('KeyE'); await sleep(900);
  check('Cara also opens and closes the same locked door without retyping a code',
    cOpened.open === true && cOpened.openT === 1 && cOpened.pad === false, cOpened);

  // ---------- locked code lock: HOLD E -> 3-option radial with icons ----------
  const radialSnapshot = (p) => ev(p, () => {
    const isl = window.__island, D = isl.deploy.codeLock, el = document.getElementById('lock-radial');
    return { open: D.radialOpen, actions: D.radialActions, labels: D.radialLabels, hi: D.radialHi, cls: el.className, tokens: [...el.classList], aria: el.getAttribute('aria-hidden'), sub: document.getElementById('lock-radial-sub').textContent,
      options: [...el.querySelectorAll('.lr-option')].map((o) => ({ action: o.dataset.lockAction, display: getComputedStyle(o).display, icon: !!o.querySelector('.lr-ic svg'), paths: o.querySelectorAll('.lr-ic svg path, .lr-ic svg rect').length, label: o.querySelector('.lr-label').textContent, hi: o.classList.contains('hi'), dx: o.style.getPropertyValue('--dx'), dy: o.style.getPropertyValue('--dy') })) };
  });
  let knockABefore;
  await control(A); await aimLock(A);
  const aAimLock = await ev(A, () => window.__island.deploy.codeLock.underCrosshair());
  knockABefore = await ev(A, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return { count: d.knockCount, knockT: d.knockT }; });
  await A.page.keyboard.down('KeyE');
  const lockedRadialOpened = await A.page.waitForFunction(() => window.__island.deploy.codeLock.radialOpen === true, { timeout: 2500, polling: 20 }).then(() => true).catch(() => false);
  await sleep(120);
  const lrOpen = await radialSnapshot(A);
  check('holding E on a LOCKED code lock opens its radial menu with exactly Unlock, Open/Close Door and Knock, each with an SVG icon',
    lockedRadialOpened && lrOpen.open && lrOpen.actions.join(',') === 'unlock,toggle,knock' && lrOpen.labels.join(',') === 'Unlock,Open Door,Knock' && lrOpen.tokens.includes('locked') && !lrOpen.tokens.includes('unlocked') && lrOpen.aria === 'false' && lrOpen.sub.includes('LOCKED') &&
      lrOpen.options.filter((o) => o.display !== 'none').length === 3 && lrOpen.options.filter((o) => o.display !== 'none').every((o) => o.icon && o.paths >= 2 && o.action !== 'lock' && o.action !== 'remove'),
    { aAimLock, lrOpen });
  await A.page.mouse.move(640, 360 + 224); await sleep(170);
  const lrHiKnock = await radialSnapshot(A);
  if (process.env.SHOT) await A.page.screenshot({ path: path.join(__dirname, 'task35_lock_radial_locked.png') });
  await A.page.keyboard.up('KeyE'); await sleep(45);
  const knocked = await ev(A, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return { count: d.knockCount, knockT: d.knockT, angle: d.angle, pivot: d.pivot.rotation.y, open: d.open, radial: window.__island.deploy.codeLock.radialOpen, pad: window.__island.deploy.codeLock.padOpen }; });
  await B.page.waitForFunction((c) => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return d && d.knockCount > c; }, { timeout: 3000 }, knockABefore.count).catch(() => {});
  await sleep(160);
  const knockRemotes = await Promise.all([B, C].map((p) => ev(p, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return { count: d.knockCount, knockT: d.knockT }; })));
  check('releasing E on highlighted Knock knocks: door wobble/audio cue fires, counter increments locally and both observers receive the knock, door stays closed',
    lrHiKnock.hi === 2 && lrHiKnock.options.find((o) => o.action === 'knock').hi && knocked.count === knockABefore.count + 1 && knocked.knockT > 0 && Math.abs(knocked.pivot) > 1e-5 && knocked.angle === 0 && knocked.open === false && !knocked.radial && !knocked.pad &&
      knockRemotes.every((s) => s.count >= 1),
    { lrHiKnock: { hi: lrHiKnock.hi, options: lrHiKnock.options }, knocked, knockRemotes });
  await sleep(700);

  // Open via radial (locked menu right-hand toggle), then verify its label changes to Close Door while open.
  await control(A); await aimLock(A);
  await A.page.keyboard.down('KeyE');
  const ro2 = await A.page.waitForFunction(() => window.__island.deploy.codeLock.radialOpen === true, { timeout: 2500, polling: 20 }).then(() => true).catch(() => false);
  await sleep(100);
  await A.page.mouse.move(640 + 224, 360); await sleep(150);
  const lrHiToggle = await radialSnapshot(A);
  await A.page.keyboard.up('KeyE'); await sleep(850);
  const radOpened = await ev(A, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return { open: d.open, openT: d.openT, radial: window.__island.deploy.codeLock.radialOpen, pad: window.__island.deploy.codeLock.padOpen, lock: window.__island.deploy.codeLock.doorLock(d.id) }; });
  check('in the locked radial, Open Door opens the door on release (authorized Alice, no keypad) and closes the radial',
    ro2 && lrHiToggle.hi === 1 && lrHiToggle.labels[1] === 'Open Door' && radOpened.open && radOpened.openT === 1 && !radOpened.radial && !radOpened.pad && radOpened.lock.locked,
    { lrHiToggle: { hi: lrHiToggle.hi, labels: lrHiToggle.labels }, radOpened });
  await control(A); await aimLock(A);
  await A.page.keyboard.down('KeyE');
  const ro3 = await A.page.waitForFunction(() => window.__island.deploy.codeLock.radialOpen === true, { timeout: 2500, polling: 20 }).then(() => true).catch(() => false);
  await sleep(100);
  const lrOpenDoorLabel = await radialSnapshot(A);
  await A.page.mouse.move(640 + 224, 360); await sleep(150);
  await A.page.keyboard.up('KeyE'); await sleep(900);
  const radClosed = await ev(A, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return { open: d.open, openT: d.openT, radial: window.__island.deploy.codeLock.radialOpen, pad: window.__island.deploy.codeLock.padOpen }; });
  check('while the door is open, the locked radial dynamically shows Close Door and choosing it closes the door; lights stay green off / red on',
    ro3 && lrOpenDoorLabel.labels.includes('Close Door') && lrOpenDoorLabel.options.find((o) => o.action === 'toggle').label === 'Close Door' && radClosed.open === false && radClosed.openT === 0 && !radClosed.radial && !radClosed.pad,
    { lrOpenDoorLabel: { hi: lrOpenDoorLabel.hi, labels: lrOpenDoorLabel.labels }, radClosed });

  // ---------- unlock from locked radial: green again, code/auth reset everywhere ----------
  await control(A); await aimLock(A);
  await A.page.keyboard.down('KeyE');
  const ro4 = await A.page.waitForFunction(() => window.__island.deploy.codeLock.radialOpen === true, { timeout: 2500, polling: 20 }).then(() => true).catch(() => false);
  await sleep(100);
  await A.page.mouse.move(640, 360 - 224); await sleep(150);
  const lrHiUnlock = await radialSnapshot(A);
  await A.page.keyboard.up('KeyE'); await sleep(720);
  const unlocked = await Promise.all([A, B, C].map((p) => ev(p, () => { const isl = window.__island, d = isl.deploy.placed.find((q) => q.type === 'door'), m = d.lockModel; return { lock: isl.deploy.codeLock.doorLock(d.id), green: m.greenMat.emissiveIntensity, red: m.redMat.emissiveIntensity, greenColor: m.greenMat.color.getHex(), redColor: m.redMat.color.getHex(), auth: isl.deploy.codeLock.isAuthorized(d), radial: isl.deploy.codeLock.radialOpen }; })));
  const cfgLock = await ev(A, () => window.__island.deploy.codeLock.config);
  check('choosing Unlock turns the lights back to green on, red off on every client and resets the code and all authorizations (same as fresh placement)',
    ro4 && lrHiUnlock.hi === 0 && lrHiUnlock.options.find((o) => o.action === 'unlock').hi && unlocked.every((s) => s.lock && s.lock.locked === false && s.lock.code === null && s.lock.authorized.length === 0 && s.auth === false && s.green > 1 && s.red === 0 && s.greenColor === cfgLock.greenOn && s.redColor === cfgLock.redOff && !s.radial),
    { lrHiUnlock: { hi: lrHiUnlock.hi, labels: lrHiUnlock.labels }, unlocked });

  // ---------- unlocked radial: 4 choices, icons, dynamic toggle, Lock opens set pad ----------
  await control(A); await aimLock(A);
  await A.page.keyboard.down('KeyE');
  const ro5 = await A.page.waitForFunction(() => window.__island.deploy.codeLock.radialOpen === true, { timeout: 2500, polling: 20 }).then(() => true).catch(() => false);
  await sleep(130);
  const urOpen = await radialSnapshot(A);
  check('holding E on the UNLOCKED code lock opens a 4-option radial: Lock, Remove Lock, Knock and Open Door, all with distinct SVG icons',
    ro5 && urOpen.open && urOpen.actions.join(',') === 'lock,remove,knock,toggle' && urOpen.labels.join(',') === 'Lock,Remove Lock,Knock,Open Door' && urOpen.tokens.includes('unlocked') && !urOpen.tokens.includes('locked') && urOpen.aria === 'false' && urOpen.sub.includes('UNLOCKED') &&
      urOpen.options.filter((o) => o.display !== 'none').length === 4 && urOpen.options.filter((o) => o.display !== 'none').every((o) => o.icon && o.paths >= 2),
    urOpen);
  await A.page.mouse.move(640, 360 + 224); await sleep(150);
  if (process.env.SHOT) await A.page.screenshot({ path: path.join(__dirname, 'task35_lock_radial_unlocked.png') });
  // Left-hand toggle opens an unlocked by-code door through the radial path.
  await A.page.mouse.move(640 - 224, 360); await sleep(150);
  const urHiToggle = await radialSnapshot(A);
  await A.page.keyboard.up('KeyE'); await sleep(780);
  const unlockedRadOpen = await ev(A, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return { open: d.open, openT: d.openT, lock: window.__island.deploy.codeLock.doorLock(d.id), pad: window.__island.deploy.codeLock.padOpen }; });
  check('unlocked-state radial includes Open/Close Door; choosing it opens the door without entering the code path',
    urHiToggle.hi === 3 && urHiToggle.options.find((o) => o.action === 'toggle').hi && unlockedRadOpen.open === true && unlockedRadOpen.openT === 1 && unlockedRadOpen.lock.locked === false && unlockedRadOpen.lock.code === null && !unlockedRadOpen.pad,
    { urHiToggle: { hi: urHiToggle.hi, labels: urHiToggle.labels }, unlockedRadOpen });
  // While open, the unlocked radial should now read Close Door; choose it to close again.
  await control(A); await aimLock(A);
  await A.page.keyboard.down('KeyE');
  await A.page.waitForFunction(() => window.__island.deploy.codeLock.radialOpen === true, { timeout: 2500, polling: 20 }).then(() => true).catch(() => false);
  await sleep(120);
  const urOpenLabel = await radialSnapshot(A);
  await A.page.mouse.move(640 - 224, 360); await sleep(150);
  await A.page.keyboard.up('KeyE'); await sleep(900);
  const unlockedRadClosed = await ev(A, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return { open: d.open, openT: d.openT }; });
  check('unlocked open-door radial label changes to Close Door and choosing it closes normally', urOpenLabel.labels.includes('Close Door') && unlockedRadClosed.open === false && unlockedRadClosed.openT === 0, { urOpenLabel: urOpenLabel.labels, unlockedRadClosed });

  // Choose Lock from unlocked radial: opens the blurred SET CODE pad, does not lock until a code is entered.
  await control(A); await aimLock(A);
  await A.page.keyboard.down('KeyE');
  await A.page.waitForFunction(() => window.__island.deploy.codeLock.radialOpen === true, { timeout: 2500, polling: 20 }).then(() => true).catch(() => false);
  await sleep(120);
  await A.page.mouse.move(640, 360 - 224); await sleep(150);
  const urHiLock = await radialSnapshot(A);
  await A.page.keyboard.up('KeyE'); await sleep(300);
  const lockActionPad = await ev(A, () => { const isl = window.__island, D = isl.deploy.codeLock, d = isl.deploy.placed.find((q) => q.type === 'door'); return { padOpen: D.padOpen, mode: D.padMode, title: document.getElementById('codepad-title').textContent, lock: D.doorLock(d.id), radial: D.radialOpen, blur: getComputedStyle(D.element).backdropFilter, inventory: getComputedStyle(document.getElementById('inv-upper')).display, furnace: isl.deploy.open }; });
  check('choosing Lock in the unlocked radial brings up the blurred SET CODE numpad; lock remains unset until a 4-digit code is entered',
    urHiLock.hi === 0 && urHiLock.options.find((o) => o.action === 'lock').hi && lockActionPad.padOpen && lockActionPad.mode === 'set' && lockActionPad.title === 'SET CODE' && lockActionPad.lock && lockActionPad.lock.locked === false && !lockActionPad.radial && /blur/.test(lockActionPad.blur) && lockActionPad.inventory === 'none' && !lockActionPad.furnace,
    { urHiLock: { hi: urHiLock.hi, labels: urHiLock.labels }, lockActionPad });
  for (const d of ['5', '6', '7', '8']) await A.page.keyboard.press('Digit' + d);
  await A.page.keyboard.press('Enter'); await sleep(780);
  const relocked = await Promise.all([A, B, C].map((p) => ev(p, () => { const isl = window.__island, D = isl.deploy.codeLock, d = isl.deploy.placed.find((q) => q.type === 'door'), m = d.lockModel; return { lock: D.doorLock(d.id), pad: D.padOpen, green: m.greenMat.emissiveIntensity, red: m.redMat.emissiveIntensity, auth: D.isAuthorized(d) }; })));
  check('after unlocking, setting the fresh code 5678 relocks with only its setter authorized (old authorized users cleared) and red light on everywhere',
    relocked.every((s) => s.lock && s.lock.locked && s.lock.code === '5678' && s.lock.authorized.length === 1 && s.lock.authorized[0] === A.id && !s.pad && s.green === 0 && s.red > 1) && relocked[0].auth && !relocked[1].auth && !relocked[2].auth,
    { relocked, A: A.id, B: B.id, C: C.id });

  // Bob was authorized under the old code; unlocking cleared that. He must now be challenged again.
  await control(B); await aimDoor(B);
  await B.page.keyboard.press('KeyE'); await sleep(260);
  const bChallengedAgain = await ev(B, () => { const isl = window.__island, D = isl.deploy.codeLock, d = isl.deploy.placed.find((q) => q.type === 'door'); return { pad: D.padOpen, mode: D.padMode, auth: D.isAuthorized(d), doorOpen: d.open, health: isl.vitals.health }; });
  check('after unlock/relock, formerly authorized Bob is challenged for the new code again (authorization was truly reset)',
    bChallengedAgain.pad && bChallengedAgain.mode === 'authorize' && !bChallengedAgain.auth && !bChallengedAgain.doorOpen && bChallengedAgain.health === 90, bChallengedAgain);
  await B.page.keyboard.press('Escape'); await sleep(320);
  const bEscClosed = await ev(B, () => ({ pad: window.__island.deploy.codeLock.padOpen, body: document.body.classList.contains('codepad-open') }));
  check('Escape cancels a code pad without changing the lock', !bEscClosed.pad && !bEscClosed.body, bEscClosed);

  // ---------- unlock again, then Remove Lock from the unlocked radial ----------
  await control(A); await aimLock(A);
  await A.page.keyboard.down('KeyE');
  await A.page.waitForFunction(() => window.__island.deploy.codeLock.radialOpen === true, { timeout: 2500, polling: 20 }).then(() => true).catch(() => false);
  await sleep(110);
  await A.page.mouse.move(640, 360 - 224); await sleep(150);
  const lrUnlock2 = await radialSnapshot(A);
  await A.page.keyboard.up('KeyE'); await sleep(700);
  const unlocked2 = await ev(A, () => window.__island.deploy.codeLock.doorLock(1));
  await control(A); await aimLock(A);
  await A.page.keyboard.down('KeyE');
  await A.page.waitForFunction(() => window.__island.deploy.codeLock.radialOpen === true, { timeout: 2500, polling: 20 }).then(() => true).catch(() => false);
  await sleep(120);
  await A.page.mouse.move(640 + 224, 360); await sleep(170);
  const urHiRemove = await radialSnapshot(A);
  await A.page.keyboard.up('KeyE'); await sleep(760);
  await B.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return d && !d.lock; }, { timeout: 5000 }).catch(() => {});
  await C.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return d && !d.lock; }, { timeout: 5000 }).catch(() => {});
  const removed = await Promise.all([A, B, C].map((p) => ev(p, () => { const isl = window.__island, d = isl.deploy.placed.find((q) => q.type === 'door'), inv = isl.inventory.slots; return { lock: d.lock, model: d.lockModel, child: d.pivot.children.some((c) => c.name === 'code-lock'), total: inv.reduce((n, s) => n + (s && s.id === 'code_lock' ? s.count : 0), 0), hotCount: inv[29] && inv[29].id === 'code_lock' ? inv[29].count : 0, pad: isl.deploy.codeLock.padOpen, radial: isl.deploy.codeLock.radialOpen }; })));
  check('unlocked radial Remove Lock picks it up into inventory (2→3), removes board/lights/model from the door and replicates removal to observers',
    unlocked2 && unlocked2.locked === false && lrUnlock2.hi === 0 && urHiRemove.hi === 1 && urHiRemove.options.find((o) => o.action === 'remove').hi &&
      removed.every((s) => s.lock === null && s.model === null && s.child === false && s.total === 3 && !s.pad && !s.radial) && removed[0].hotCount === 3,
    { unlocked2, urHiRemove: { hi: urHiRemove.hi, labels: urHiRemove.labels }, removed });
  // After removal the door is an ordinary unlocked-by-hardware door again: E toggles directly without any numpad.
  await control(A); await aimDoor(A);
  await A.page.keyboard.press('KeyE'); await sleep(760);
  const plainDoor = await ev(A, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return { open: d.open, openT: d.openT, lock: d.lock, pad: window.__island.deploy.codeLock.padOpen }; });
  check('after removing the code lock, E toggles the door as an ordinary door again (no numpad)', plainDoor.open === true && plainDoor.openT === 1 && plainDoor.lock === null && plainDoor.pad === false, plainDoor);

  check('no page errors occurred on Alice, Bob or Cara', [A, B, C].every((p) => p.errs.length === 0), { A: A.errs.slice(0, 4), B: B.errs.slice(0, 4), C: C.errs.slice(0, 4) });
  const failures = checks.filter((c) => !c.ok).length;
  console.log('ALL DONE: ' + (checks.length - failures) + '/' + checks.length + ' pass, ' + failures + ' failures');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
