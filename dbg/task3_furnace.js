// Task 3 probe: clay furnace deployable, GUI/smelting, hold-E radial, pickup.
// Run: SHOT=1 node dbg/task3_furnace.js   (BASE_URL, default http://localhost:8021)
const path = require('path');
const puppeteer = require('./virtual_input');
const { grantLegacyKit } = require('./probe_kit');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = (process.env.BASE_URL || 'http://localhost:8021') + '/index.html?room=task3furnace_' + Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.deploy && window.__island.furnace', { timeout: 60000 });
  await sleep(350);
  // Base-game handoff: fresh joins are Rock+Torch only. Restore the historical
  // 20-stack starter kit (six furnaces, build plan, axe, ...) as an explicit fixture.
  await grantLegacyKit(page);
  const checks = [];
  const check = (name, ok, detail) => { checks.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail) : '')); };
  const ev = (fn, ...args) => page.evaluate(fn, ...args);

  // ---------- 1. Default inventory + item/config contract ----------
  const init = await ev(() => {
    const isl = window.__island; const slots = isl.inventory.slots;
    let furn = 0, furnaceStacks = 0;
    for (const s of slots) if (s && s.id === 'furnace') { furn += s.count; furnaceStacks++; }
    const c = isl.deploy.furnaceConfig;
    return {
      furn, furnaceStacks, item: isl.items.furnace, cfg: c,
      outputs: ['metal', 'high_quality_metal', 'sulfur', 'charcoal'].map((id) => isl.items[id] && isl.items[id].name),
      domSlots: [...document.querySelectorAll('#furnace-ui [data-furnace-slot]')].map((e) => e.dataset.furnaceSlot),
      radialOptions: [...document.querySelectorAll('#furnace-radial [data-fradial]')].map((e) => ({ idx: e.dataset.fradial, label: e.textContent.trim() })),
    };
  });
  check('default inventory contains exactly six furnaces', init.furn === 6 && init.furnaceStacks >= 1, { furn: init.furn, stacks: init.furnaceStacks });
  check('furnace is an equipped-able deployable item', init.item.name === 'Furnace' && init.item.category === 'deployable' && init.item.iconUrl && init.item.iconUrl.startsWith('data:image/png'), { name: init.item.name, category: init.item.category });
  check('furnace is still 1.00 m wide (one third of a 3 m wall) but placement is now free: no lattice, R rotates in 90-degree steps', init.cfg.width === 1 && init.cfg.width * 3 === 3 && init.cfg.freePlacement === true && init.cfg.rotationStep === Math.PI / 2 && init.cfg.shape === 'circle' && init.cfg.colliderRadius === 0.46, { width: init.cfg.width, freePlacement: init.cfg.freePlacement, rotationStep: init.cfg.rotationStep, shape: init.cfg.shape });
  check('config durations: 1000 wood burns 1800 s; 1200 sulfur / 200 HQ / 600 metal; 800 charcoal', init.cfg.burnSecondsForFullStack === 1800 && init.cfg.woodCapacity === 1000 && init.cfg.charcoalFromFullStack === 800 && init.cfg.recipes.sulfur_ore.perFullFuel === 1200 && init.cfg.recipes.high_quality_metal_ore.perFullFuel === 200 && init.cfg.recipes.metal_ore.perFullFuel === 600, init.cfg.recipes);
  check('per-item times are 1.5 s sulfur, 3 s metal, 9 s high-quality metal', init.cfg.smeltSecondsPerItem.sulfur_ore === 1.5 && init.cfg.smeltSecondsPerItem.metal_ore === 3 && init.cfg.smeltSecondsPerItem.high_quality_metal_ore === 9, init.cfg.smeltSecondsPerItem);
  check('GUI has 1 wood slot, 2 ore slots and 3 output slots in that order', JSON.stringify(init.domSlots) === JSON.stringify(['fuel', 'ore', 'ore', 'output', 'output', 'output']), init.domSlots);
  check('radial menu has exactly two options', init.radialOptions.length === 2, init.radialOptions);
  check('four refined output item types are defined with icons', init.outputs.every(Boolean), init.outputs);
  check('furnace model materials/parts available: same builder reused', await ev(() => typeof window.__island.deploy.furnaceConfig.width === 'number'));

  // ---------- 2. Viewmodel: same model smaller ----------
  const vm = await ev(async () => {
    const isl = window.__island; const s = isl.inventory.slots;
    s[29] = s[1]; s[1] = null; // move the six-stack to hotbar slot 6 (same objects)
    isl.inventory.selectHotbar(5); isl.inventory.setLocked(true); isl.setDayTime(0.30);
    document.getElementById('overlay').style.display = 'none';
    // Let the 0.22 s raise-to-hand animation finish even on a slow headless frame loop.
    for (let k = 0; k < 30 && Math.abs(isl.vmGroup.position.y - (-0.255)) > 0.004; k++) await new Promise((r) => setTimeout(r, 80));
    await new Promise((r) => setTimeout(r, 140));
    isl.camera.updateMatrixWorld(true); isl.vmGroup.updateMatrixWorld(true);
    const root = isl.vmGroup.children[0];
    const meshes = []; isl.vmGroup.traverse((o) => { if (o.isMesh) meshes.push(o); });
    const box = { minX: 1e9, minY: 1e9, maxX: -1e9, maxY: -1e9 }; const v = isl.camera.position.clone();
    for (const m of meshes) {
      if (!m.parent || !m.parent.visible) continue; // hidden flame group is not rendered while held off
      const pos = m.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).project(isl.camera);
        box.minX = Math.min(box.minX, v.x); box.maxX = Math.max(box.maxX, v.x); box.minY = Math.min(box.minY, v.y); box.maxY = Math.max(box.maxY, v.y);
      }
    }
    return {
      id: isl.vm, visible: isl.vmGroup.visible, rootName: root && root.name, furnaceModel: root && root.userData.furnaceModel,
      modelType: root && root.userData.modelType, width: root && root.userData.furnaceWidth, height: root && root.userData.furnaceHeight,
      scale: root && root.scale.x, meshCount: meshes.length, visibleMeshCount: meshes.filter((m) => m.visible).length,
      flamesVisible: !!(root && root.userData.parts && root.userData.parts.flameGroup && root.userData.parts.flameGroup.visible),
      px: { left: Math.round((box.minX + 1) * 640), right: Math.round((box.maxX + 1) * 640), top: Math.round((1 - box.maxY) * 360), bottom: Math.round((1 - box.minY) * 360) },
      pose: { p: isl.vmGroup.position.toArray(), r: [isl.vmGroup.rotation.x, isl.vmGroup.rotation.y, isl.vmGroup.rotation.z] },
      materials: [...new Set(meshes.filter((m) => m.visible).map((m) => m.material.type))],
    };
  });
  check('holding furnace shows visible clay model viewmodel', vm.id === 'furnace' && vm.visible && vm.furnaceModel && vm.modelType === 'clay-furnace' && vm.meshCount >= 25, vm);
  check('viewmodel uses the same full furnace model at smaller uniform scale', vm.width === 1 && vm.height === 1.405 && vm.scale === 0.2 && vm.scale < 1 && vm.meshCount === 37, { width: vm.width, height: vm.height, scale: vm.scale, meshes: vm.meshCount });
  check('viewmodel is camera-local lower right (positive x, negative y, in front) and off (no flames)', vm.flamesVisible === false && vm.pose.p[0] > 0.2 && vm.pose.p[1] < 0 && vm.pose.p[2] < -0.5 && vm.px.left > 750 && vm.px.right < 1150 && (vm.px.bottom - vm.px.top) > 250, { pose: vm.pose, spanPx: vm.px.right - vm.px.left });
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task3_view_furnace.png') });

  // ---------- 3. World model when thrown ----------
  const world = await ev(async () => {
    const isl = window.__island; const s = isl.inventory.slots;
    s[2] = { id: 'furnace', count: 1 }; isl.inventory.throwItem(2);
    const t0 = performance.now(); let it = null;
    while (performance.now() - t0 < 7000) { it = isl.inventory.dropped[isl.inventory.dropped.length - 1]; if (it && it.sleeping) break; await new Promise((r) => setTimeout(r, 60)); }
    const Three = await import('three'); it.mesh.updateMatrixWorld(true); const bb = new Three.Box3().setFromObject(it.mesh);
    const g = isl.groundAt(it.mesh.position.x, it.mesh.position.z);
    let meshCount = 0; it.mesh.traverse((o) => { if (o.isMesh) meshCount++; });
    return { id: it.id, count: it.count, sleeping: it.sleeping, isGroup: it.mesh.isGroup, furnaceModel: it.mesh.userData.furnaceModel, upright: it.mesh.userData.restUpright, rotX: it.mesh.rotation.x, meshCount, w: +(bb.max.x - bb.min.x).toFixed(3), h: +(bb.max.y - bb.min.y).toFixed(3), bottom: +(bb.min.y - g).toFixed(3), boxPlaceholder: meshCount === 1 && it.mesh.geometry && it.mesh.geometry.type === 'BoxGeometry' };
  });
  check('thrown furnace is a real clay world model, not a box', world.id === 'furnace' && world.count === 1 && world.sleeping && world.furnaceModel && !world.boxPlaceholder && world.meshCount === 37, world);
  check('dropped furnace stands upright on its base at full size', world.upright && Math.abs(world.rotX) < 1e-6 && world.w >= 1 && world.w <= 1.45 && Math.abs(world.h - 1.405) < 0.06 && Math.abs(world.bottom) < 0.04, { rotX: world.rotX, w: world.w, h: world.h, bottom: world.bottom });

  // ---------- 4. Placement: terrain invalid; free aim, R rotation, collision-aware validity ----------
  const pre = await ev(async () => {
    const isl = window.__island; isl.setPitch(-1.1); await new Promise((r) => setTimeout(r, 180));
    isl.deploy.update(0); const prev = isl.deploy.preview; const before = isl.inventory.slots[29].count; const ok = isl.deploy.place();
    return { prev, ok, before, after: isl.inventory.slots[29].count, ghostVisible: isl.deploy.ghostVisible };
  });
  check('cannot place furnace on bare terrain', pre.prev === null && pre.ok === false && pre.before === 6 && pre.after === 6, pre);

  const setup = await ev(async () => {
    const isl = window.__island; const p = isl.player.pos;
    // Human structural placement is now charged: give the player real Wood
    // (the reusable build_plan is already in the default hotbar) and sync the
    // authoritative profile inventory before the debug placeAt fixtures.
    isl.addItem('wood', 2000); renderSlots(); isl.multiplayer.syncLoadoutNow(true);
    await new Promise((r) => setTimeout(r, 280));
    let main = null;
    for (const [dx, dz] of [[2, -3], [3, -3], [-2, -3], [2, 3], [-2, -4], [4, -2], [0, -4], [0, 4], [4, 0], [-4, 0], [6, 2], [-6, 2]]) {
      const x = p.x + dx, z = p.z + dz; const r = isl.build.placeAt('foundation_sq', { type: 'foundation_sq', x, z, yaw: 0 });
      if (r.ok) { main = r.piece; break; }
    }
    if (!main) return { main: null };
    let obs = null;
    for (const [dx, dz] of [[0, 3], [0, -3], [3, 0], [-3, 0]]) {
      const r = isl.build.placeAt('foundation_sq', { type: 'foundation_sq', x: main.x + dx, z: main.z + dz, yaw: 0, snapTo: main.id });
      if (r.ok) { obs = r.piece; break; }
    }
    if (!obs) return { main: { id: main.id, x: main.x, z: main.z, top: main.maxY }, obs: null };
    isl.addItem('furnace', 3); // 6 held + 3 added = 9: enough to fill the entire 3x3 cell
    isl.inventory.selectHotbar(5); isl.inventory.setLocked(true); document.getElementById('overlay').style.display = 'none';
    isl.warp(obs.x, obs.z); await new Promise((r) => setTimeout(r, 260));
    const eye = isl.camera.position;
    return { main: { id: main.id, x: main.x, z: main.z, top: main.maxY }, obs: { id: obs.id, x: obs.x, z: obs.z, top: obs.maxY }, eye: eye.toArray(), wood: isl.inventory.slots[29].count, vm: isl.vm };
  });
  check('set up foundation plus an adjacent observer foundation', setup.main && setup.obs, setup);
  if (!setup.main || !setup.obs) { console.log('SETUP FAILED'); await browser.close(); process.exit(1); }
  // The observer foundation may be on any adjacent edge that the terrain
  // permits (the shared height rule can refuse some neighbours). Build the
  // aim offsets in the observer's frame: fwd points at the main foundation's
  // centre and right is the observer's screen-right edge. The test wall sits
  // on that right edge so it clips the near-wall aim without ever standing
  // between the observer and the furniture spots being tested.
  const _fdx = setup.main.x - setup.obs.x, _fdz = setup.main.z - setup.obs.z, _fl = Math.hypot(_fdx, _fdz) || 1;
  const _fwd = { x: _fdx / _fl, z: _fdz / _fl };
  const _right = { x: -_fwd.z, z: _fwd.x };
  const _off = (r, f) => ({ x: setup.main.x + _right.x * r + _fwd.x * f, z: setup.main.z + _right.z * r + _fwd.z * f });
  const _wallEdge = _right.x > 0.9 ? 1 : (_right.x < -0.9 ? 3 : (_right.z > 0.9 ? 2 : 0));
  // Free aim: preview sits exactly on the aimed floor point, with no lattice
  // snap, and R turns the intended placement angle in 90-degree steps.
  const aimFurnace = (tx, ty, tz) => ev(async ({ tx, ty, tz }) => {
    const isl = window.__island; const eye = isl.camera.position;
    const dx = tx - eye.x, dy = ty - eye.y, dz = tz - eye.z;
    isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
    await new Promise((r) => setTimeout(r, 120));
    isl.deploy.update(0);
    const pv = isl.deploy.preview;
    return pv ? { type: pv.type, valid: pv.valid, reason: pv.reason || null, x: pv.x, z: pv.z, base: pv.base, yaw: pv.yaw, top: pv.top, width: pv.width, height: pv.height, radius: pv.radius || null, shape: pv.shape, free: !!pv.free, snapped: !!pv.snapped, supportType: pv.supportType, hostId: pv.hostId, rotationQuarter: pv.rotationQuarter, ghostVisible: isl.deploy.ghostVisible } : null;
  }, { tx, ty, tz });
  const pressR = async () => { await page.keyboard.press('KeyR'); await sleep(130); await ev(() => __island.deploy.update(0)); };
  const topY = setup.main.top + 0.012;
  const freeTarget = _off(0.37, 0.23);
  const pFree0 = await aimFurnace(freeTarget.x, topY, freeTarget.z);
  check('preview sits freely at the aimed floor point (no third-of-tile lattice snap)', pFree0 && pFree0.type === 'furnace' && pFree0.valid && Math.abs(pFree0.x - freeTarget.x) < 0.035 && Math.abs(pFree0.z - freeTarget.z) < 0.035 && pFree0.free === true && pFree0.snapped === false && pFree0.shape === 'circle' && pFree0.supportType === 'foundation_sq' && pFree0.base === setup.main.top && pFree0.width === 1 && pFree0.radius === 0.46 && pFree0.ghostVisible, pFree0);
  const yaw0 = pFree0 && pFree0.yaw;
  const turns = [];
  for (let k = 1; k <= 4; k++) {
    await pressR();
    turns.push(await ev(() => { const p = window.__island.deploy.preview; return { q: window.__island.deploy.rotationQuarter, yaw: p && p.yaw, valid: p && p.valid }; }));
  }
  const angleDelta = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
  check('R rotates the furnace placement angle by 90 degrees per press and cycles through four quarter turns back to the start',
    turns.map((t) => t.q).join(',') === '1,2,3,0' && Math.abs(angleDelta(turns[0].yaw, yaw0) - Math.PI / 2) < 1e-3 && Math.abs(angleDelta(turns[1].yaw, turns[0].yaw) - Math.PI / 2) < 1e-3 && Math.abs(angleDelta(turns[2].yaw, turns[1].yaw) - Math.PI / 2) < 1e-3 && Math.abs(angleDelta(turns[3].yaw, turns[2].yaw) - Math.PI / 2) < 1e-3 && Math.abs(angleDelta(turns[3].yaw, yaw0)) < 1e-3,
    { yaw0, turns });
  const placedFree = await ev(() => {
    const isl = window.__island; const before = isl.deploy.furnaces.length; const slotBefore = isl.inventory.slots[29].count;
    const ok = isl.deploy.place(); const f = isl.deploy.furnaces[isl.deploy.furnaces.length - 1];
    return { ok, before, after: isl.deploy.furnaces.length, slotBefore, slotAfter: isl.inventory.slots[29] && isl.inventory.slots[29].count,
      rec: f && { id: f.id, x: f.x, z: f.z, base: f.base, yaw: f.yaw, width: f.width, supportType: f.supportType, hostId: f.hostId, colliderActive: f.colliderActive, radius: f.collider && f.collider.r, baseY: f.collider && f.collider.baseY, topY: f.collider && f.collider.topY, inColliders: isl.colliders.includes(f.collider) } };
  });
  check('placing commits the furnace at the free aim point (not on the old 1 m lattice), consumes one item and registers its collider',
    placedFree.ok && placedFree.after === placedFree.before + 1 && placedFree.slotAfter === placedFree.slotBefore - 1 && Math.abs(placedFree.rec.x - pFree0.x) < 1e-9 && Math.abs(placedFree.rec.z - pFree0.z) < 1e-9 && Math.abs((placedFree.rec.x - setup.main.x) - Math.round(placedFree.rec.x - setup.main.x)) > 0.2 && placedFree.rec.supportType === 'foundation_sq' && placedFree.rec.colliderActive && placedFree.rec.radius === 0.46 && placedFree.rec.inColliders && placedFree.rec.baseY === setup.main.top && Math.abs(placedFree.rec.topY - (setup.main.top + 1.405)) < 1e-6, placedFree);

  // A second furnace aimed 0.55 m from the first overlaps its solid body.
  const overlapPrev = await aimFurnace(placedFree.rec.x + 0.55, topY, placedFree.rec.z);
  const overlapPlace = await ev(() => { const isl = window.__island; const n = isl.deploy.furnaces.length; const s = isl.inventory.slots[29].count; const ok = isl.deploy.place(); return { ok, n, n2: isl.deploy.furnaces.length, s, s2: isl.inventory.slots[29].count }; });
  check('a furnace whose body would overlap an existing furnace is invalid and cannot be placed', overlapPrev && overlapPrev.type === 'furnace' && overlapPrev.valid === false && overlapPrev.reason === 'blocked' && overlapPlace.ok === false && overlapPlace.n2 === overlapPlace.n && overlapPlace.s2 === overlapPlace.s && overlapPrev.ghostVisible, { overlapPrev, overlapPlace });

  // Aiming down at your own feet would put the kiln inside the player body.
  const selfPrev = await ev(async () => { const isl = window.__island; isl.setPitch(-1.45); await new Promise((r) => setTimeout(r, 140)); isl.deploy.update(0); const p = isl.deploy.preview; return p ? { type: p.type, valid: p.valid, reason: p.reason, supportType: p.supportType, x: p.x, z: p.z } : null; });
  const selfPlace = await ev(() => { const isl = window.__island; const n = isl.deploy.furnaces.length; const ok = isl.deploy.place(); return { ok, n, n2: isl.deploy.furnaces.length }; });
  check('a furnace aimed so it would clip the player is rejected (not placed inside a body)', selfPrev && selfPrev.type === 'furnace' && selfPrev.supportType === 'foundation_sq' && selfPrev.valid === false && selfPrev.reason === 'blocked by player' && selfPlace.ok === false && selfPlace.n2 === selfPlace.n, { selfPrev, selfPlace });

  // A real wall on the right edge of the main foundation: aim near that wall
  // (fully on the slab, but the 1 m body would cut into the wall).
  const wallRes = await ev((fid, edge) => { const isl = window.__island; const r = isl.build.placeAt('wall', { type: 'wall', fid, e: edge }); return { ok: r.ok, type: r.piece && r.piece.type, id: r.piece && r.piece.id }; }, setup.main.id, _wallEdge);
  const nearWall = _off(0.99, -0.62), wallCentre = _off(1.5, -0.62);
  const wallPrev = await aimFurnace(nearWall.x, topY, nearWall.z);
  const atWall = await aimFurnace(wallCentre.x, setup.main.top + 1.2, wallCentre.z);
  const wallPlace = await ev(() => { const isl = window.__island; const n = isl.deploy.furnaces.length; const s = isl.inventory.slots[29].count; const ok = isl.deploy.place(); return { ok, n, n2: isl.deploy.furnaces.length, s, s2: isl.inventory.slots[29].count }; });
  check('furnace previews reject a spot whose footprint would clip a wall, and aiming at the wall itself places nothing', wallRes.ok && wallPrev && wallPrev.valid === false && wallPrev.reason === 'blocked' && atWall === null && wallPlace.ok === false && wallPlace.n2 === wallPlace.n && wallPlace.s2 === wallPlace.s, { wallRes, wallPrev, atWall, wallPlace });

  // The rejection is specific: another free spot on the same foundation is valid.
  const secondTarget = _off(-0.62, -0.74);
  const secondPrev = await aimFurnace(secondTarget.x, topY, secondTarget.z);
  const secondPlace = await ev(() => { const isl = window.__island; const before = isl.deploy.furnaces.length; const ok = isl.deploy.place(); const f = isl.deploy.furnaces[isl.deploy.furnaces.length - 1]; return { ok, before, after: isl.deploy.furnaces.length, rec: f && { id: f.id, x: f.x, z: f.z, base: f.base, supportType: f.supportType } }; });
  check('a second valid free-aim spot on the same foundation still accepts a furnace after the rejected attempts', secondPrev && secondPrev.valid === true && secondPlace.ok && secondPlace.after === secondPlace.before + 1 && Math.abs(secondPlace.rec.x - secondPrev.x) < 1e-9 && Math.abs(secondPlace.rec.z - secondPrev.z) < 1e-9 && secondPlace.rec.supportType === 'foundation_sq', { secondPrev, secondPlace });
  const twoFurnacePos = await ev(() => window.__island.deploy.furnaces.map((f) => ({ x: +f.x.toFixed(3), z: +f.z.toFixed(3), base: +f.base.toFixed(3), support: f.supportType, width: f.width, yaw: +f.yaw.toFixed(3) })));
  check('the two placed furnaces stand at two arbitrary non-lattice aim points, both on the main foundation top', twoFurnacePos.length === 2 && twoFurnacePos.every((p) => p.width === 1 && p.base === +setup.main.top.toFixed(3) && p.support === 'foundation_sq') && twoFurnacePos.some((p) => Math.abs(p.x - freeTarget.x) < 0.04 && Math.abs(p.z - freeTarget.z) < 0.04) && twoFurnacePos.some((p) => Math.abs(p.x - secondTarget.x) < 0.04 && Math.abs(p.z - secondTarget.z) < 0.04), twoFurnacePos);
  if (process.env.SHOT) {
    await ev(async ({ mx, my, mz }) => { const isl = window.__island; isl.inventory.setLocked(true); const eye = isl.camera.position; const dx = mx - eye.x, dz = mz - eye.z; isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2((my + 0.55) - eye.y, Math.hypot(dx, dz))); document.getElementById('overlay').style.display = 'none'; await new Promise((r) => setTimeout(r, 350)); }, { mx: setup.main.x, my: setup.main.top, mz: setup.main.z });
    await page.screenshot({ path: path.join(__dirname, 'task3_free_furnaces.png') });
  }

  // ---------- 5. Furnace on a floor, view/model/GUI tests use this lone one ----------
  const floorInfo = await ev(async () => {
    const isl = window.__island; const p = isl.player.pos;
    const countBefore = isl.deploy.furnaces.length;
    let base = null;
    for (const [dx, dz] of [[8, 0], [-8, 0], [0, 8], [0, -8], [7, 4], [-7, 4], [7, -4], [-7, -4], [5, 6], [-5, 6], [10, 3], [-10, 3]]) {
      let x = p.x + dx, z = p.z + dz;
      // use first valid free foundation position, not necessarily relative to current pos after warps: anchor around original main
      const r = isl.build.placeAt('foundation_sq', { type: 'foundation_sq', x, z, yaw: 0 });
      if (r.ok) { base = r.piece; break; }
    }
    if (!base) return { base: null };
    const fl = isl.build.placeAt('floor_sq', { type: 'floor_sq', fid: base.id });
    if (!fl.ok) return { base: { id: base.id, x: base.x, z: base.z }, fl: fl.reason, countBefore };
    // Stand clear of the aimed footprint: free placement now includes the
    // placer's own body in its collision-aware validity (no kiln inside you).
    isl.warp(base.x + 1.05, base.z + 0.95); await new Promise((r) => setTimeout(r, 250));
    isl.addItem('furnace', 3); isl.inventory.selectHotbar(5); isl.inventory.setLocked(true); document.getElementById('overlay').style.display = 'none';
    await new Promise((r) => setTimeout(r, 200));
    const eye = isl.camera.position; const ty = fl.piece.maxY + 0.012;
    const dx = base.x - eye.x, dy = ty - eye.y, dz = base.z - eye.z;
    isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
    await new Promise((r) => setTimeout(r, 160)); isl.deploy.update(0);
    const pv = isl.deploy.preview; const ok = pv && pv.valid ? isl.deploy.place() : false;
    return { base: { id: base.id, x: base.x, z: base.z, top: base.maxY }, floor: { id: fl.piece.id, top: fl.piece.maxY }, eye: eye.toArray(), pv: pv && { type: pv.type, valid: pv.valid, reason: pv.reason || null, x: pv.x, z: pv.z, base: pv.base, supportType: pv.supportType, hostId: pv.hostId, free: pv.free }, ok, countBefore, count: isl.deploy.furnaces.length, furnaceId: isl.deploy.furnaces[isl.deploy.furnaces.length - 1].id };
  });
  check('furnace can be placed freely on a floor_sq piece (not only foundations)', !!floorInfo.floor && floorInfo.pv && floorInfo.pv.valid && floorInfo.pv.supportType === 'floor_sq' && floorInfo.ok && floorInfo.count === floorInfo.countBefore + 1, floorInfo);
  if (!floorInfo.floor || floorInfo.count !== floorInfo.countBefore + 1) { console.log('FLOOR SETUP FAILED'); await browser.close(); process.exit(1); }

  // Screenshot-only helper: temporarily deselect the held furnace so its green
  // placement ghost and viewmodel do not photobomb the clean beauty shots.
  const hideHeldForShot = async () => ev(() => { const isl = window.__island; window.__savedAxe = window.__savedAxe || isl.inventory.slots[24]; isl.inventory.slots[24] = null; isl.inventory.selectHotbar(0); document.getElementById('overlay').style.display = 'none'; });
  const restoreHeldAfterShot = async () => ev(() => { const isl = window.__island; if (window.__savedAxe) { isl.inventory.slots[24] = window.__savedAxe; window.__savedAxe = null; isl.inventory.selectHotbar(0); } });
  // Close-up off screenshot before GUI manipulation.
  if (process.env.SHOT) {
    await ev(async () => { const isl = window.__island; const f = isl.deploy.furnaces[isl.deploy.furnaces.length - 1]; const top = f.base; isl.warp(f.x, f.z + 1.28); await new Promise((r) => setTimeout(r, 240)); const eye = isl.camera.position; const dx = f.x - eye.x, dz = f.z - eye.z; isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(top + 0.40 - eye.y, Math.hypot(dx, dz))); document.getElementById('overlay').style.display = 'none'; await new Promise((r) => setTimeout(r, 280)); });
    await hideHeldForShot();
    await page.screenshot({ path: path.join(__dirname, 'task3_furnace_off.png') });
    await restoreHeldAfterShot();
  }

  // Aim at the lone floor furnace, seed inventory material, then tap E for GUI.
  await ev(async () => {
    const isl = window.__island; const f = isl.deploy.furnaces[isl.deploy.furnaces.length - 1]; const s = isl.inventory.slots;
    s[10] = { id: 'wood', count: 1000 }; s[11] = { id: 'stone', count: 5 }; s[12] = { id: 'metal_ore', count: 1000 };
    s[13] = { id: 'sulfur_ore', count: 1000 }; s[14] = { id: 'high_quality_metal_ore', count: 1000 }; s[15] = { id: 'charcoal', count: 7 }; s[16] = { id: 'wood', count: 7 };
    isl.inventory.selectHotbar(0); isl.inventory.setLocked(true); isl.warp(f.x, f.z + 1.28); isl.setDayTime(0.30); await new Promise((r) => setTimeout(r, 260));
    const eye = isl.camera.position; const dx = f.x - eye.x, dz = f.z - eye.z; isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(f.base + 0.62 - eye.y, Math.hypot(dx, dz))); isl.inventory.setLocked(true);
    document.getElementById('overlay').style.display = 'none'; await new Promise((r) => setTimeout(r, 220));
  });
  await page.keyboard.down('KeyE'); await sleep(55); await page.keyboard.up('KeyE'); await sleep(220);
  const gui = await ev(() => { const isl = window.__island; const el = document.getElementById('furnace-ui'); return { open: isl.deploy.open, id: isl.deploy.openFurnaceId, cls: el.classList.contains('open'), aria: el.getAttribute('aria-hidden'), display: getComputedStyle(el).display, invShown: document.getElementById('inv-upper').classList.contains('open'), body: document.body.classList.contains('furnace-open'), state: document.getElementById('furnace-state').textContent, toggleDisabled: document.getElementById('furnace-toggle').disabled, toggleLabel: document.getElementById('furnace-toggle').textContent, radial: isl.deploy.radialOpen }; });
  check('tapping E while looking at a furnace opens its GUI (and reveals player inventory)', gui.open && gui.cls && gui.aria === 'false' && gui.display !== 'none' && gui.invShown && gui.body && gui.id === floorInfo.furnaceId, gui);
  check('empty furnace starts OFF with disabled Turn On button', gui.state === 'OFF' && gui.toggleDisabled === true && gui.toggleLabel === 'Turn On', gui);

  // ---------- 6. Real mouse drags through DOM slots ----------
  const drag = async (from, to) => {
    const a = await page.$eval(from, (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    const b = await page.$eval(to, (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await sleep(45);
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 5 }); await sleep(45);
    await page.mouse.move(b.x, b.y, { steps: 5 }); await sleep(55); await page.mouse.up(); await sleep(110);
  };
  const inv = (i) => `#inv-upper .slot[data-slot="${i}"]`;
  const F = { fuel: '#furnace-fuel-slot', ore0: '#furnace-ore-slot-0', ore1: '#furnace-ore-slot-1', out0: '#furnace-output-slot-0', out1: '#furnace-output-slot-1', out2: '#furnace-output-slot-2' };
  const fs = () => ev(() => { const f = window.__island.deploy.furnaces[window.__island.deploy.furnaces.length - 1]; const s = window.__island.inventory.slots; return { fuel: f.fuel.count, ore: f.ore.map((x) => x && { id: x.id, count: x.count }), out: f.output.map((x) => x && { id: x.id, count: x.count }), inv: { 10: s[10], 11: s[11], 12: s[12], 13: s[13], 14: s[14], 15: s[15], 16: s[16], 20: s[20], 21: s[21], 22: s[22] }, on: f.on }; });

  await drag(inv(10), F.fuel); let s1 = await fs();
  check('mouse drag deposits wood into the top fuel slot (wood slot accepts wood)', s1.fuel === 1000 && s1.inv[10] === null, { fuel: s1.fuel, woodSlot: s1.inv[10] });
  await drag(inv(11), F.fuel); let s2 = await fs();
  check('fuel slot rejects non-wood (stone)', s2.fuel === 1000 && s2.inv[11] && s2.inv[11].count === 5, { fuel: s2.fuel, stone: s2.inv[11] });
  await drag(inv(16), F.fuel); let s3 = await fs();
  check('fuel slot caps at one stack (1000 wood); extra wood stays in inventory', s3.fuel === 1000 && s3.inv[16] && s3.inv[16].count === 7, { fuel: s3.fuel, extra: s3.inv[16] });
  await drag(inv(11), F.ore0); let s4 = await fs();
  check('ore slots reject non-ore (stone)', s4.ore[0] === null && s4.inv[11] && s4.inv[11].count === 5, s4.ore);
  await drag(inv(12), F.ore0); let s5 = await fs();
  check('first ore slot accepts a full metal_ore stack', s5.ore[0] && s5.ore[0].id === 'metal_ore' && s5.ore[0].count === 1000 && s5.inv[12] === null, s5.ore);
  await drag(inv(13), F.ore0); let s6 = await fs();
  check('occupied ore slot with a different ore rejects deposit (use the other slot)', s6.ore[0].id === 'metal_ore' && s6.ore[0].count === 1000 && s6.inv[13] && s6.inv[13].count === 1000, s6.ore);
  await drag(inv(13), F.ore1); let s7 = await fs();
  check('second ore slot accepts another kind (sulfur_ore) as its own stack', s7.ore[1] && s7.ore[1].id === 'sulfur_ore' && s7.ore[1].count === 1000 && s7.inv[13] === null, s7.ore);
  await drag(inv(14), F.ore0); let s8 = await fs();
  check('high-quality metal ore cannot go into a slot filled with another ore', s8.inv[14] && s8.inv[14].count === 1000 && s8.ore[0].id === 'metal_ore', s8.ore);
  await drag(inv(14), F.ore1); let s9 = await fs();
  check('high-quality metal ore cannot go into the other occupied slot either', s9.inv[14] && s9.inv[14].count === 1000 && s9.ore[1].id === 'sulfur_ore', s9.ore);
  await drag(F.ore0, inv(20)); let s10 = await fs();
  check('dragging an ore stack out of furnace returns whole stack to inventory', s10.ore[0] === null && s10.inv[20] && s10.inv[20].id === 'metal_ore' && s10.inv[20].count === 1000, { ore: s10.ore, slot20: s10.inv[20] });
  await drag(inv(14), F.ore0); let s11 = await fs();
  check('first ore slot accepts high_quality_metal_ore too', s11.ore[0] && s11.ore[0].id === 'high_quality_metal_ore' && s11.ore[0].count === 1000 && s11.inv[14] === null, s11.ore);
  await drag(inv(15), F.out0); let s12 = await fs();
  check('output slots reject player deposits (charcoal cannot be put in)', s12.inv[15] && s12.inv[15].id === 'charcoal' && s12.out.every((x) => x === null), { out: s12.out, inv15: s12.inv[15] });

  // Button toggles only with fuel.
  await puppeteer.clickSelector(page, '#furnace-toggle'); await sleep(140);
  let on1 = await ev(() => { const isl = window.__island; const f = isl.deploy.furnaces[isl.deploy.furnaces.length - 1]; return { on: f.on, state: document.getElementById('furnace-state').textContent, label: document.getElementById('furnace-toggle').textContent, hot: document.getElementById('furnace-state').classList.contains('on'), disabled: document.getElementById('furnace-toggle').disabled }; });
  check('GUI Turn On button turns the fueled furnace on and reflects ON state', on1.on && on1.state === 'ON' && on1.label === 'Turn Off' && on1.hot && !on1.disabled, on1);
  await puppeteer.clickSelector(page, '#furnace-toggle'); await sleep(160);
  let off1 = await ev(() => { const isl = window.__island; const f = isl.deploy.furnaces[isl.deploy.furnaces.length - 1]; return { on: f.on, state: document.getElementById('furnace-state').textContent, label: document.getElementById('furnace-toggle').textContent }; });
  check('same button turns it back off', !off1.on && off1.state === 'OFF' && off1.label === 'Turn On', off1);
  await drag(F.fuel, inv(22)); let emptyFuel = await fs();
  const noWood = await ev(() => { const isl = window.__island; const f = isl.deploy.furnaces[isl.deploy.furnaces.length - 1]; const btn = document.getElementById('furnace-toggle'); btn.click(); return { w: f.fuel.count, onAfterClick: f.on, disabled: btn.disabled, title: btn.title, api: isl.deploy.toggleFurnace(f), inv22: isl.inventory.slots[22] }; });
  check('without wood the furnace cannot be turned on (button disabled + API refuses)', noWood.w === 0 && !noWood.onAfterClick && noWood.disabled && noWood.api === false && noWood.inv22.id === 'wood' && noWood.inv22.count === 999 && Number.isInteger(noWood.inv22.count), noWood);
  await drag(inv(22), F.fuel); let refuel = await fs();
  check('fuel withdrawn as 999 whole wood, then re-deposited as a whole 999-wood stack', Math.floor(refuel.fuel + 1e-9) === 999 && refuel.fuel <= 999 + 1e-9 && refuel.inv[22] === null, { fuel: refuel.fuel });

  // ---------- 7. Deterministic smelting/fuel chemistry (pure live furnace records) ----------
  const sim = await ev(() => {
    const isl = window.__island; const f = isl.deploy.furnaces[isl.deploy.furnaces.length - 1]; const cfg = isl.deploy.furnaceConfig;
    const stack = (id, count) => ({ id, count });
    const reset = (fuel, o0, o1) => {
      f.on = false; f.fuel.id = 'wood'; f.fuel.count = fuel; f.ore[0] = o0; f.ore[1] = o1; f.output[0] = null; f.output[1] = null; f.output[2] = null;
      f.burnedWood = 0; f.burnTime = 0; f.charcoalProgress = 0; f.blocked = false; f.stopReason = null;
      for (const id of Object.keys(f.smeltProgress)) f.smeltProgress[id] = 0;
      for (const id of Object.keys(f.produced)) f.produced[id] = 0;
    };
    const sumOut = (id) => f.output.reduce((a, s) => a + (s && s.id === id ? s.count : 0), 0);
    const oreLeft = (id) => f.ore.reduce((a, s) => a + (s && s.id === id ? s.count : 0), 0);
    const snap = () => ({ on: f.on, wood: +f.fuel.count.toFixed(6), charcoal: sumOut('charcoal'), metal: sumOut('metal'), sulfur: sumOut('sulfur'), hq: sumOut('high_quality_metal'), oreMetal: oreLeft('metal_ore'), oreSulfur: oreLeft('sulfur_ore'), oreHq: oreLeft('high_quality_metal_ore'), produced: { ...f.produced }, outSlots: f.output.map((s) => s && ({ id: s.id, count: s.count })), blocked: f.blocked, stopReason: f.stopReason, burnedWood: +f.burnedWood.toFixed(6), burnTime: +f.burnTime.toFixed(5) });
    const out = {};
    reset(1000, null, null); isl.deploy.toggleFurnace(f, true); isl.deploy.tickFurnace(f, 900); out.half = snap();
    isl.deploy.tickFurnace(f, 900); out.charOnly = snap();

    reset(1000, stack('sulfur_ore', 1000), stack('sulfur_ore', 1000)); isl.deploy.toggleFurnace(f, true); isl.deploy.tickFurnace(f, 1800); out.sulfur = snap();
    reset(1000, stack('metal_ore', 1000), stack('metal_ore', 1000)); isl.deploy.toggleFurnace(f, true); isl.deploy.tickFurnace(f, 1800); out.metal = snap();
    reset(1000, stack('high_quality_metal_ore', 1000), stack('high_quality_metal_ore', 1000)); isl.deploy.toggleFurnace(f, true); isl.deploy.tickFurnace(f, 1800); out.hq = snap();

    reset(1000, stack('sulfur_ore', 1000), stack('metal_ore', 1000)); isl.deploy.toggleFurnace(f, true); isl.deploy.tickFurnace(f, 1800); out.mix = snap();
    reset(1000, stack('metal_ore', 1000), stack('high_quality_metal_ore', 1000)); isl.deploy.toggleFurnace(f, true); isl.deploy.tickFurnace(f, 1800); out.mix2 = snap();
    reset(1000, stack('sulfur_ore', 100), stack('metal_ore', 1000)); isl.deploy.toggleFurnace(f, true); isl.deploy.tickFurnace(f, 1800); out.mixLimited = snap();

    // Pause/resume keeps partial fuel, charcoal and per-ore clocks.
    reset(1000, stack('metal_ore', 1000), null); isl.deploy.toggleFurnace(f, true); isl.deploy.tickFurnace(f, 3); out.pauseA = snap();
    isl.deploy.toggleFurnace(f, false); isl.deploy.tickFurnace(f, 120); out.paused = snap();
    isl.deploy.toggleFurnace(f, true); isl.deploy.tickFurnace(f, 3); out.resumed = snap();

    // Output back-pressure: only one charcoal of room, other two stacks full.
    reset(1000, null, null); f.output[0] = stack('charcoal', 999); f.output[1] = stack('metal', 1000); f.output[2] = stack('sulfur', 1000);
    isl.deploy.toggleFurnace(f, true); isl.deploy.tickFurnace(f, 1800); out.backpressure = snap();

    // Leave a fresh mixed batch in the furnace for take-output tests/screenshots.
    reset(1000, stack('sulfur_ore', 1000), stack('metal_ore', 1000)); isl.deploy.toggleFurnace(f, true); isl.deploy.tickFurnace(f, 1800); out.ready = snap();
    return out;
  });
  const near = (a, b, tol = 1e-4) => Math.abs(a - b) <= tol;
  check('after 15 min (900 s) exactly half the wood is burnt: 500 wood left, 400 charcoal produced, still on', near(sim.half.wood, 500) && sim.half.charcoal === 400 && sim.half.on === true, sim.half);
  check('1000 wood burns out at 30 min: wood 0, auto OFF, 800 charcoal even with no ore', sim.charOnly.wood === 0 && sim.charOnly.on === false && sim.charOnly.charcoal === 800 && near(sim.charOnly.burnTime, 1800, 1e-3) && near(sim.charOnly.burnedWood, 1000), sim.charOnly);
  check('1000 wood smelts 1200 sulfur (2 stacks fed) + 800 charcoal in 1800 s', sim.sulfur.sulfur === 1200 && sim.sulfur.charcoal === 800 && sim.sulfur.wood === 0 && !sim.sulfur.on && sim.sulfur.oreSulfur === 800 && sim.sulfur.produced.sulfur === 1200, sim.sulfur);
  check('1000 wood smelts 600 metal + 800 charcoal in 1800 s', sim.metal.metal === 600 && sim.metal.charcoal === 800 && sim.metal.wood === 0 && !sim.metal.on && sim.metal.oreMetal === 1400 && sim.metal.produced.metal === 600, sim.metal);
  check('1000 wood smelts 200 high-quality metal + 800 charcoal in 1800 s', sim.hq.hq === 200 && sim.hq.charcoal === 800 && sim.hq.wood === 0 && !sim.hq.on && sim.hq.oreHq === 1800 && sim.hq.produced.high_quality_metal === 200, sim.hq);
  check('mixed sulfur+metal preserves both per-wood ratios: 600 sulfur + 300 metal + 800 charcoal', sim.mix.sulfur === 600 && sim.mix.metal === 300 && sim.mix.charcoal === 800 && sim.mix.oreSulfur === 400 && sim.mix.oreMetal === 700 && sim.mix.wood === 0 && sim.mix.outSlots.length === 3, sim.mix);
  check('mixed metal+high-quality keeps their ratios: 300 metal + 100 HQ + 800 charcoal', sim.mix2.metal === 300 && sim.mix2.hq === 100 && sim.mix2.charcoal === 800 && sim.mix2.oreMetal === 700 && sim.mix2.oreHq === 900, sim.mix2);
  check('limited sulfur finishes first, then freed capacity goes to metal: 100 sulfur + 550 metal + 800 charcoal', sim.mixLimited.sulfur === 100 && sim.mixLimited.metal === 550 && sim.mixLimited.oreSulfur === 0 && sim.mixLimited.oreMetal === 450 && sim.mixLimited.charcoal === 800, sim.mixLimited);
  check('turning OFF freezes all progress and fuel; turning ON resumes exactly', sim.pauseA.metal === 1 && sim.paused.metal === sim.pauseA.metal && sim.paused.wood === sim.pauseA.wood && sim.paused.charcoal === sim.pauseA.charcoal && sim.resumed.metal === 2 && near(sim.paused.wood - sim.resumed.wood, 3 * cfgRate(), 1e-4), { a: sim.pauseA, paused: sim.paused, resumed: sim.resumed });
  function cfgRate() { return 1000 / 1800; }
  check('output is capped at three stacks with no overflow; burning pauses when charcoal storage is full', sim.backpressure.blocked === true && sim.backpressure.outSlots.length === 3 && sim.backpressure.outSlots.every((s) => s.count <= 1000) && sim.backpressure.charcoal === 1000 && sim.backpressure.produced.charcoal === 1 && sim.backpressure.outSlots[0].count === 1000 && sim.backpressure.wood > 998 && sim.backpressure.wood < 1000, sim.backpressure);
  check('fresh mixed batch ready: output slots hold charcoal/sulfur/metal stacks', sim.ready.outSlots.length === 3 && sim.ready.sulfur === 600 && sim.ready.metal === 300 && sim.ready.charcoal === 800, sim.ready.outSlots);

  // ---------- 8. GUI with smelted results + take outputs by drag and button ----------
  if (process.env.SHOT) { await sleep(250); await page.screenshot({ path: path.join(__dirname, 'task3_furnace_gui.png') }); }
  const outState = await ev(() => { const f = window.__island.deploy.furnaces[window.__island.deploy.furnaces.length - 1]; const root = document.getElementById('furnace-ui'); return { out: f.output.map((s) => s && ({ id: s.id, count: s.count })), labels: ['#furnace-output-slot-0', '#furnace-output-slot-1', '#furnace-output-slot-2'].map((q) => document.querySelector(q).dataset.item), takeExists: !!document.getElementById('furnace-take'), buttons: [...root.querySelectorAll('button')].map((b) => b.textContent.trim()), on: f.on }; });
  const firstIdx = outState.out.findIndex((s) => s && s.id === 'metal');
  check('GUI reflects the output stacks in the three compact output slots; the old Take Outputs button and slot labels are gone (only the title, slot counts and Turn button remain)', outState.labels.join(',') === outState.out.map((s) => s.id).join(',') && outState.takeExists === false && outState.buttons.join(',') === (outState.on ? 'Turn Off' : 'Turn On'), outState);
  const invBeforeTake = await ev(() => { const isl = window.__island; const c = (id) => isl.inventory.slots.reduce((a, s) => a + (s && s.id === id ? s.count : 0), 0); return { charcoal: c('charcoal'), sulfur: c('sulfur'), metal: c('metal') }; });
  await drag(F['out' + firstIdx], inv(21)); await sleep(100);
  const afterDragOut = await ev((idx) => { const isl = window.__island; const f = isl.deploy.furnaces[isl.deploy.furnaces.length - 1]; const c = (id) => isl.inventory.slots.reduce((a, s) => a + (s && s.id === id ? s.count : 0), 0); return { slot: f.output[idx], inv21: isl.inventory.slots[21], metalTotal: c('metal'), invIcon: isl.inventory.slots[21] && isl.items[isl.inventory.slots[21].id].iconUrl.startsWith('data:image/png') }; }, firstIdx);
  check('refined metal output can be dragged out into inventory; slot becomes empty', afterDragOut.slot === null && afterDragOut.inv21 && afterDragOut.inv21.id === 'metal' && afterDragOut.inv21.count === 300 && afterDragOut.metalTotal === 300 && afterDragOut.invIcon, afterDragOut);
  // No Take Outputs button exists anymore: withdraw every remaining output
  // through real mouse drags into empty inventory slots.
  const afterMetalDrag = await ev(() => { const isl = window.__island; const f = isl.deploy.furnaces[isl.deploy.furnaces.length - 1]; return { remaining: f.output.map((s, i) => s && ({ i, id: s.id, count: s.count })).filter(Boolean), empties: isl.inventory.slots.map((s, i) => s ? -1 : i).filter((i) => i >= 0 && i < 24) }; });
  for (const item of afterMetalDrag.remaining) { const dst = afterMetalDrag.empties.shift(); if (dst === undefined) break; await drag(F['out' + item.i], inv(dst)); await sleep(90); }
  const afterTake = await ev(() => { const isl = window.__island; const f = isl.deploy.furnaces[isl.deploy.furnaces.length - 1]; const c = (id) => isl.inventory.slots.reduce((a, s) => a + (s && s.id === id ? s.count : 0), 0); return { out: f.output.map((s) => s && ({ id: s.id, count: s.count })), charcoal: c('charcoal'), sulfur: c('sulfur'), metal: c('metal'), takeExists: !!document.getElementById('furnace-take') }; });
  check('with no Take Outputs button, real mouse drags withdraw every remaining output stack into the inventory (charcoal +800, sulfur +600, metal +300; all three output slots empty)', afterMetalDrag.remaining.length === 2 && afterTake.takeExists === false && afterTake.out.every((s) => s === null) && afterTake.charcoal === invBeforeTake.charcoal + 800 && afterTake.sulfur === invBeforeTake.sulfur + 600 && afterTake.metal === invBeforeTake.metal + 300, { afterTake, invBeforeTake, afterMetalDrag });

  // Escape closes the furnace UI AND brings up OPTIONS; leaving OPTIONS
  // returns straight to normal aiming (no previous menu restored).
  await page.keyboard.press('Escape'); await sleep(220);
  const escapeFurnace = await ev(() => ({ furnace: __island.deploy.open, inv: __island.inventory.open, options: __island.optionsOpen, openCls: document.getElementById('furnace-ui').classList.contains('open'), invCls: document.getElementById('inv-upper').classList.contains('open'), body: document.body.classList.contains('furnace-open'), optDisplay: getComputedStyle(document.getElementById('options')).display }));
  check('Escape closes the furnace GUI and inventory grid and opens the OPTIONS dialog', !escapeFurnace.furnace && !escapeFurnace.inv && !escapeFurnace.openCls && !escapeFurnace.invCls && !escapeFurnace.body && escapeFurnace.options && escapeFurnace.optDisplay === 'flex', escapeFurnace);
  await page.keyboard.press('Escape'); await sleep(220);
  const leaveFurnaceOptions = await ev(() => ({ options: __island.optionsOpen, furnace: __island.deploy.open, invOpen: __island.inventory.open, locked: !!document.pointerLockElement }));
  check('leaving OPTIONS returns directly to normal aiming with the furnace UI closed', !leaveFurnaceOptions.options && !leaveFurnaceOptions.furnace && !leaveFurnaceOptions.invOpen && leaveFurnaceOptions.locked, leaveFurnaceOptions);

  // ---------- 9. Burning visuals: visible flame + real warm point light ----------
  const flameState = await ev(async () => {
    const isl = window.__island; const f = isl.deploy.furnaces[isl.deploy.furnaces.length - 1];
    f.on = false; f.fuel.count = 600; f.ore[0] = { id: 'metal_ore', count: 100 }; f.ore[1] = null; f.output[0] = null; f.output[1] = null; f.output[2] = null;
    isl.deploy.toggleFurnace(f, true); isl.inventory.setLocked(true); isl.warp(f.x, f.z + 1.28); await new Promise((r) => setTimeout(r, 200));
    const eye = isl.camera.position; const dx = f.x - eye.x, dz = f.z - eye.z; isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(f.base + 0.62 - eye.y, Math.hypot(dx, dz)));
    isl.inventory.selectHotbar(5); document.getElementById('overlay').style.display = 'none'; await new Promise((r) => setTimeout(r, 430));
    const parts = f.model.parts; let pointLights = 0, visibleFlames = 0;
    f.group.traverse((o) => { if (o.isPointLight) pointLights++; if (o.isMesh && o.parent === parts.flameGroup && o.visible) visibleFlames++; });
    return { on: f.on, wood: f.fuel.count, flameVisible: parts.flameGroup.visible, visibleFlames, lightIntensity: parts.light.intensity, lightColor: '#' + parts.light.color.getHexString(), lightDistance: parts.light.distance, lightParent: parts.light.parent === f.group, pointLights, emberIntensity: parts.emberMat.emissiveIntensity, glowOpacity: parts.glowMat.opacity, meshIntensityAfterRender: f.group.children.find((o) => o.isPointLight)?.intensity };
  });
  check('ON furnace shows visible flame meshes inside its firebox', flameState.on && flameState.flameVisible && flameState.visibleFlames >= 8 && flameState.emberIntensity > 0.5, flameState);
  check('ON furnace has an active warm point light attached (glow illuminates surroundings)', flameState.pointLights === 1 && flameState.lightParent && flameState.lightIntensity > 2 && flameState.lightDistance >= 5 && flameState.lightColor.startsWith('#ff'), flameState);
  if (process.env.SHOT) {
    await hideHeldForShot();
    await ev(async () => { const isl = window.__island; const f = isl.deploy.furnaces[isl.deploy.furnaces.length - 1]; const eye = isl.camera.position; const dx = f.x - eye.x, dz = f.z - eye.z; isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(f.base + 0.40 - eye.y, Math.hypot(dx, dz))); isl.setDayTime(0.50); document.getElementById('overlay').style.display = 'none'; await new Promise((r) => setTimeout(r, 340)); });
    await page.screenshot({ path: path.join(__dirname, 'task3_furnace_on.png') });
    await ev(async () => { const isl = window.__island; isl.setDayTime(0.30); document.getElementById('overlay').style.display = 'none'; await new Promise((r) => setTimeout(r, 220)); });
    await restoreHeldAfterShot();
  }
  // ---------- 10. Hold-E radial: dynamic Turn On/Off vs Needs Wood + Pick Up ----------
  const aimFloorFurnace = async () => {
    await ev(async () => {
      const isl = window.__island; const f = isl.deploy.furnaces[isl.deploy.furnaces.length - 1];
      isl.inventory.setLocked(true); isl.warp(f.x, f.z + 1.28); await new Promise((r) => setTimeout(r, 230));
      const eye = isl.camera.position; const dx = f.x - eye.x, dz = f.z - eye.z; isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(f.base + 0.62 - eye.y, Math.hypot(dx, dz))); isl.inventory.setLocked(true);
      document.getElementById('overlay').style.display = 'none'; await new Promise((r) => setTimeout(r, 190));
    });
  };
  await ev(() => { const isl = window.__island; const f = isl.deploy.furnaces[isl.deploy.furnaces.length - 1]; isl.deploy.toggleFurnace(f, false); f.fuel.count = 1000; });
  await aimFloorFurnace();
  await page.keyboard.down('KeyE'); await sleep(500);
  const radialOn = await ev(() => { const isl = window.__island; const el = document.getElementById('furnace-radial'); const opts = [...el.querySelectorAll('[data-fradial]')]; return { open: isl.deploy.radialOpen, cls: el.classList.contains('open'), display: getComputedStyle(el).display, guiOpen: isl.deploy.open, labels: opts.map((e) => e.textContent.trim()), ids: opts.map((e) => e.dataset.fradial), actionLabel: document.getElementById('furnace-radial-action-label').textContent, pickupLabel: opts[1].textContent.trim(), sub: document.getElementById('furnace-radial-sub').textContent, disabled: opts[0].classList.contains('disabled'), hi: isl.deploy.radialHi, gesture: isl.deploy.heldGesture }; });
  check('holding E on the furnace opens a two-option radial menu (not the GUI)', radialOn.open && radialOn.cls && radialOn.display !== 'none' && !radialOn.guiOpen && radialOn.labels.length === 2 && radialOn.actionLabel === 'Turn On' && radialOn.pickupLabel === 'Pick Up' && !radialOn.disabled && radialOn.gesture && radialOn.gesture.active, radialOn);
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task3_radial.png') });
  await page.mouse.move(640, 360); await sleep(70); await page.mouse.move(650, 140); await sleep(160);
  const hiTop = await ev(() => ({ hi: window.__island.deploy.radialHi, cls: document.getElementById('furnace-radial-fr-action').classList.contains('hi') }));
  await page.keyboard.up('KeyE'); await sleep(240);
  const afterRadialOn = await ev(() => { const isl = window.__island; const f = isl.deploy.furnaces[isl.deploy.furnaces.length - 1]; return { radial: isl.deploy.radialOpen, on: f.on, label: isl.deploy.radialOpen ? '' : 'closed' }; });
  check('holding and releasing E over Turn On highlights option and turns furnace ON', hiTop.hi === 0 && hiTop.cls && !afterRadialOn.radial && afterRadialOn.on, { hiTop, afterRadialOn });

  await aimFloorFurnace();
  await page.keyboard.down('KeyE'); await sleep(500);
  const radialOff = await ev(() => { const isl = window.__island; const el = document.getElementById('furnace-radial'); return { open: isl.deploy.radialOpen, actionLabel: document.getElementById('furnace-radial-action-label').textContent, sub: document.getElementById('furnace-radial-sub').textContent, labels: [...el.querySelectorAll('[data-fradial]')].map((e) => e.textContent.trim()) }; });
  check('while ON the radial first option reads Turn Off with only two choices', radialOff.open && radialOff.actionLabel === 'Turn Off' && radialOff.labels.length === 2 && radialOff.labels[1] === 'Pick Up' && radialOff.sub.startsWith('ON'), radialOff);
  await page.mouse.move(640, 360); await sleep(70); await page.mouse.move(650, 140); await sleep(160); await page.keyboard.up('KeyE'); await sleep(260);
  const afterRadialOff = await ev(() => { const isl = window.__island; const f = isl.deploy.furnaces[isl.deploy.furnaces.length - 1]; return { radial: isl.deploy.radialOpen, on: f.on, fuel: f.fuel.count, flameVisible: f.model.parts.flameGroup.visible, light: f.model.parts.light.intensity }; });
  check('releasing E over Turn Off switches furnace off and hides flames/light', !afterRadialOff.radial && !afterRadialOff.on && afterRadialOff.flameVisible === false && afterRadialOff.light === 0, afterRadialOff);

  await ev(() => { const f = window.__island.deploy.furnaces[window.__island.deploy.furnaces.length - 1]; f.on = false; f.fuel.count = 0; }); await aimFloorFurnace();
  await page.keyboard.down('KeyE'); await sleep(500);
  const radialNoWood = await ev(() => { const isl = window.__island; const el = document.getElementById('furnace-radial'); const o = el.querySelector('[data-fradial="0"]'); return { open: isl.deploy.radialOpen, actionLabel: document.getElementById('furnace-radial-action-label').textContent, disabled: o.classList.contains('disabled'), ariaDisabled: o.getAttribute('aria-disabled'), labels: [...el.querySelectorAll('[data-fradial]')].map((e) => e.textContent.trim()), sub: document.getElementById('furnace-radial-sub').textContent }; });
  check('with no wood the power option is unavailable/disabled and explains Needs Wood', radialNoWood.open && radialNoWood.actionLabel === 'Needs Wood' && radialNoWood.disabled && radialNoWood.ariaDisabled === 'true' && radialNoWood.labels.length === 2 && radialNoWood.labels[1] === 'Pick Up' && radialNoWood.sub.includes('0 wood'), radialNoWood);
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task3_radial_nowood.png') });
  await page.mouse.move(640, 360); await sleep(70); await page.mouse.move(650, 140); await sleep(160); await page.keyboard.up('KeyE'); await sleep(220);

  // Radial Pick Up with inventory room: also returns stored resources.
  const beforePick = await ev(() => { const isl = window.__island; const f = isl.deploy.furnaces[isl.deploy.furnaces.length - 1]; f.on = false; f.fuel.count = 237; f.ore[0] = { id: 'metal_ore', count: 123 }; f.ore[1] = null; f.output[0] = { id: 'charcoal', count: 45 }; f.output[1] = null; f.output[2] = null; const sum = (id) => isl.inventory.slots.reduce((a, s) => a + (s && s.id === id ? s.count : 0), 0); return { furnace: sum('furnace'), wood: sum('wood'), metalOre: sum('metal_ore'), charcoal: sum('charcoal'), id: f.id, placed: isl.deploy.placed.length, furnaces: isl.deploy.furnaces.length }; });
  await aimFloorFurnace();
  await page.keyboard.down('KeyE'); await sleep(500);
  await page.mouse.move(640, 360); await sleep(70); await page.mouse.move(650, 590); await sleep(170);
  const hiBottom = await ev(() => ({ hi: window.__island.deploy.radialHi, cls: document.getElementById('furnace-radial-fr-pickup').classList.contains('hi') }));
  await page.keyboard.up('KeyE'); await sleep(260);
  const afterPick = await ev((id) => { const isl = window.__island; const sum = (id) => isl.inventory.slots.reduce((a, s) => a + (s && s.id === id ? s.count : 0), 0); return { furnace: sum('furnace'), wood: sum('wood'), metalOre: sum('metal_ore'), charcoal: sum('charcoal'), stillPlaced: isl.deploy.furnaces.some((f) => f.id === id), placed: isl.deploy.placed.length, furnaces: isl.deploy.furnaces.length, radial: isl.deploy.radialOpen }; }, beforePick.id);
  check('holding E and releasing over Pick Up highlights it and removes the placed furnace', hiBottom.hi === 1 && hiBottom.cls && !afterPick.radial && !afterPick.stillPlaced && afterPick.furnaces === beforePick.furnaces - 1 && afterPick.placed === beforePick.placed - 1, { hiBottom, afterPick });
  check('picked-up furnace goes into inventory (+1); stored wood/ore/charcoal returned to inventory', afterPick.furnace === beforePick.furnace + 1 && afterPick.wood === beforePick.wood + 237 && afterPick.metalOre === beforePick.metalOre + 123 && afterPick.charcoal === beforePick.charcoal + 45, { beforePick, afterPick });

  // ---------- 11. Pickup with full inventory drops an ordinary takeable item ----------
  const dropPick = await ev(async () => {
    const isl = window.__island; const s = isl.inventory.slots;
    for (let i = 0; i < s.length; i++) s[i] = { id: 'axe', count: 1 }; // every slot full, nothing stackable
    isl.inventory.selectHotbar(0); // render slots, equip axe; still full
    const rec = isl.deploy.furnaces[0]; rec.on = false; rec.fuel.count = 50;
    const before = { furnaces: isl.deploy.furnaces.length, placed: isl.deploy.placed.length, dropped: isl.inventory.dropped.length, invFurn: 0 };
    const r = isl.deploy.pickUpFurnace(rec);
    const last = r.drop;
    const Three = await import('three'); last.mesh.updateMatrixWorld(true); const bb = new Three.Box3().setFromObject(last.mesh);
    return { before, r: { ok: r.ok, pickedUp: r.pickedUp, dropped: r.dropped }, after: { furnaces: isl.deploy.furnaces.length, placed: isl.deploy.placed.length, dropped: isl.inventory.dropped.length, invFurn: s.reduce((a, x) => a + (x && x.id === 'furnace' ? x.count : 0), 0) }, drop: { id: last.id, count: last.count, sleeping: last.sleeping, fuelModel: last.mesh.userData.furnaceModel, upright: last.mesh.userData.restUpright, rotX: last.mesh.rotation.x, h: bb.max.y - bb.min.y, pos: last.mesh.position.toArray(), base: rec.base, x: rec.x, z: rec.z, inDropped: isl.inventory.dropped.includes(last) }, spilledWood: isl.inventory.dropped.some((it) => it !== last && it.id === 'wood' && it.count === 50), contents: s.filter((x) => x && (x.id === 'wood' || x.id === 'charcoal')).reduce((a, x) => a + x.count, 0) };
  });
  check('full inventory: Pick Up cannot add furnace, removes placed one and drops it on the ground', dropPick.r.ok && dropPick.r.dropped && !dropPick.r.pickedUp && dropPick.after.invFurn === 0 && dropPick.after.furnaces === dropPick.before.furnaces - 1 && dropPick.after.placed === dropPick.before.placed - 1 && dropPick.after.dropped >= dropPick.before.dropped + 1 && dropPick.drop.inDropped && dropPick.spilledWood, { before: dropPick.before, after: dropPick.after, r: dropPick.r, spilledWood: dropPick.spilledWood });
  check('dropped furnace is a sleeping upright clay world model at its old base spot', dropPick.drop.id === 'furnace' && dropPick.drop.count === 1 && dropPick.drop.sleeping && dropPick.drop.fuelModel && dropPick.drop.upright && Math.abs(dropPick.drop.rotX) < 1e-6 && Math.abs(dropPick.drop.h - 1.405) < 0.07 && Math.abs(dropPick.drop.pos[0] - dropPick.drop.x) < 1e-6 && Math.abs(dropPick.drop.pos[2] - dropPick.drop.z) < 1e-6, dropPick.drop);
  const takeDrop = await ev(async () => {
    const isl = window.__island; const s = isl.inventory.slots; const d = isl.inventory.dropped.filter((it) => it.id === 'furnace').pop();
    s[0] = null; // free one inventory slot so the dropped item can be picked up with the normal E flow
    isl.inventory.setLocked(true); isl.inventory.selectHotbar(0);
    // Stand next to the dropped furnace, on its slab if needed.
    isl.warp(d.mesh.position.x, d.mesh.position.z + 1.4); await new Promise((r) => setTimeout(r, 300));
    const eye = isl.camera.position; const cx = d.mesh.position.x, cy = d.mesh.position.y + 0.68, cz = d.mesh.position.z;
    isl.setYaw(Math.atan2(-(cx - eye.x), -(cz - eye.z))); isl.setPitch(Math.atan2(cy - eye.y, Math.hypot(cx - eye.x, cz - eye.z))); isl.inventory.setLocked(true);
    document.getElementById('overlay').style.display = 'none'; await new Promise((r) => setTimeout(r, 300));
    const target = isl.inventory.target; const before = s.filter((x) => x && x.id === 'furnace').reduce((a, x) => a + x.count, 0); const nDrop = isl.inventory.dropped.length;
    const picked = isl.inventory.tryPickup();
    return { targetId: target && target.id, targetCount: target && target.count, picked, furnBefore: before, furnAfter: s.filter((x) => x && x.id === 'furnace').reduce((a, x) => a + x.count, 0), droppedBefore: nDrop, droppedAfter: isl.inventory.dropped.length, prompt: document.getElementById('pickup').textContent };
  });
  check('dropped furnace can be picked up with the ordinary E pickup path like any dropped item', takeDrop.targetId === 'furnace' && takeDrop.targetCount === 1 && takeDrop.picked === true && takeDrop.furnAfter === takeDrop.furnBefore + 1 && takeDrop.droppedAfter === takeDrop.droppedBefore - 1, takeDrop);

  check('no page errors', errs.length === 0, errs);
  const passed = checks.filter((c) => c.ok).length;
  console.log((passed === checks.length ? 'ALL PASS ' : 'FAILURES ') + passed + '/' + checks.length);
  await browser.close();
  process.exit(passed === checks.length ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
