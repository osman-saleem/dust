// C4 recipe, code model, held-left-click throw, sticky 7-second fuse, 2-hit
// building / 1-hit door demolition, and inert inventory drag-out drops.
// Run with a fresh project server on 8021:
//   SHOT=1 node dbg/task60_c4.js
'use strict';
const path = require('path');
const puppeteer = require('./virtual_input');
const { grantLegacyKit, LEGACY_KIT_NO_CLOTHES } = require('./probe_kit');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { Room } = require('../server/room');
const rules = require('../shared/game-rules');
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1800) : '')); };
  let browser; const errs = [];
  try {
    const recipe = rules.CRAFT_RECIPES.find((r) => r.id === 'c4');
    const P = require('../shared/building-pieces');
    check('shared catalog defines code-named C4, Weapons recipe costing exactly 2000 Gunpowder and yielding one stackable charge, with 7000 ms fuse and the manifest per-tier structural (1/2/4/8) / door (1/1/2) thresholds', rules.ITEMS.c4 && rules.ITEMS.c4.name === 'C4' && rules.ITEMS.c4.explosive === true && recipe && recipe.category === 'weapons' && recipe.outId === 'c4' && recipe.outCount === 1 && JSON.stringify(recipe.cost) === '{"gunpowder":2000}' && recipe.timeMs === 5000 && rules.C4_FUSE_MS === 7000 && P.buildC4Hits('wood') === 1 && P.buildC4Hits('stone') === 2 && P.buildC4Hits('high_quality_metal') === 8 && P.doorC4Hits('door') === 1 && P.doorC4Hits('armored_door') === 2, recipe);

    // Deterministic authoritative room rule check (no real-time waits).
    const room = new Room('c4_unit_' + Date.now()); clearInterval(room.timer);
    const c = { id: 'pc4unit0001', name: 'Sapper', color: '#9dd8ff', guestId: 'pc4unit0001', guestName: 'Sapper', guestColor: '#9dd8ff', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
    room.join(c); c.sent.length = 0;
    const buildUid = `${c.id}:b2`, doorUid = `${c.id}:e1`;
    // Real authoritative build setup: profile inventory must carry the plan,
    // Wood costs, hammer and Stone upgrade cost. The target wall is upgraded
    // to Stone (2 C4 hits) so the existing two-explosion room flow stays valid
    // under the new per-tier thresholds; Wood is covered by building_tiers_unit.
    c.profile.inventory = new Array(30).fill(null);
    c.profile.inventory[0] = { id: 'build_plan', count: 1 }; c.profile.inventory[1] = { id: 'wood', count: 1000 };
    c.profile.inventory[2] = { id: 'hammer', count: 1 }; c.profile.inventory[3] = { id: 'stone', count: 300 };
    c.player.x = 0; c.player.y = 0.3; c.player.z = 4; c.player.alive = true; c.player.health = 100;
    const fp = [[-1.5, -1.5], [1.5, -1.5], [1.5, 1.5], [-1.5, 1.5]];
    room.handleOp(c, { op: 'build:add', nid: 1, d: { type: 'foundation_sq', x: 0, z: 0, cx: 0, cz: 0, yaw: 0, top: 0.3, bottom: -0.5, minY: -0.5, maxY: 0.3, poly: fp } });
    room.handleOp(c, { op: 'build:add', nid: 2, d: { type: 'wall', fid: 1, e: 2, mid: [0, 1.5], cx: 0, cz: 1.5, yaw: 0, base: 0.3, top: 3.3, minY: 0.3, maxY: 3.3, poly: [[-1.5, 1.375], [1.5, 1.375], [1.5, 1.625], [-1.5, 1.625]] } });
    room.handleOp(c, { op: 'build:upgrade', uid: buildUid, tier: 'stone' });
    room.handleOp(c, { op: 'deploy:add', nid: 1, type: 'door', data: { hostNid: 1, x: 0, z: 0, base: 0, yaw: 0 } });
    let seq = 0;
    const dropC4 = (extra) => {
      const uid = `${c.id}:d${++seq}`;
      room.handleOp(c, { op: 'drop:add', uid, id: 'c4', count: 1, pos: [1, 2, 3], quat: [0, 0, 0, 1], sleeping: false, ...(extra || {}) });
      return uid;
    };
    const arm = (uid, targetKind, targetUid) => room.handleOp(c, { op: 'c4:arm', uid, targetKind, targetUid });
    // A dragged-out / inert C4 is an ordinary drop: no c4Live flag, no fuse.
    const inertUid = dropC4();
    const inertRec = room.world.drops.get(inertUid);
    arm(inertUid, 'build', buildUid);
    room.tick();
    check('an inert C4 drop (no c4Live) is stored unarmed and a c4:arm request for it is ignored: no fuse, no broadcast, still an ordinary drop', inertRec && inertRec.c4Live === undefined && !inertRec.c4Armed && !inertRec.c4TargetKind && !c.sent.some((m) => m.t === 'c4:armed' && m.uid === inertUid) && !c.sent.some((m) => m.t === 'c4:explode') && room.world.drops.has(inertUid), inertRec || null);
    const charge = (targetKind, targetUid) => {
      const uid = dropC4({ c4Live: true });
      arm(uid, targetKind, targetUid);
      return room.world.drops.get(uid);
    };
    const first = charge('build', buildUid);
    const now = Date.now();
    check('a live thrown C4 (c4Live) owned by the thrower arms on an existing building UID: stuck, 7-second authoritative end time, broadcast to everyone', first && first.c4Live === true && first.c4Armed === true && first.c4TargetKind === 'build' && first.c4TargetUid === buildUid && first.c4EndsAt - now >= 6950 && first.c4EndsAt - now <= 7050 && c.sent.some((m) => m.t === 'c4:armed' && m.uid === first.uid && m.endsAt === first.c4EndsAt), first);
    room.tick();
    check('the room tick before expiry does not explode, remove the charge, or damage the wall', room.world.drops.has(first.uid) && room.world.builds.has(buildUid) && !c.sent.some((m) => m.t === 'c4:explode'), { endsIn: first.c4EndsAt - Date.now(), drops: room.world.drops.size });
    first.c4EndsAt = Date.now() - 1; room.tick();
    const boom1 = c.sent.find((m) => m.t === 'c4:explode');
    check('first C4 explosion removes the spent charge but leaves an ordinary building piece standing with one damage recorded', boom1 && boom1.destroyed === false && boom1.damage === 1 && room.world.builds.get(buildUid)?.c4Damage === 1 && !room.world.drops.has(first.uid) && c.sent.some((m) => m.t === 'drop:remove' && m.uid === first.uid && m.reason === 'exploded'), { boom1, build: room.world.builds.get(buildUid) });
    const second = charge('build', buildUid); second.c4EndsAt = Date.now() - 1; room.tick();
    const boom2 = c.sent.filter((m) => m.t === 'c4:explode').pop();
    check('the second C4 on the same building piece destroys it (2 C4 total), broadcasts build:remove once and removes the spent charge', boom2 && boom2.destroyed === true && boom2.damage === 2 && !room.world.builds.has(buildUid) && c.sent.filter((m) => m.t === 'build:remove' && m.uid === buildUid).length === 1 && !room.world.drops.has(second.uid), { boom2, builds: room.world.builds.size });
    const doorCharge = charge('door', doorUid); doorCharge.c4EndsAt = Date.now() - 1; room.tick();
    const boomDoor = c.sent.filter((m) => m.t === 'c4:explode').pop();
    check('one C4 on a door destroys that door immediately, broadcasts deploy:remove and removes the spent charge', boomDoor && boomDoor.destroyed === true && boomDoor.targetKind === 'door' && boomDoor.targetUid === doorUid && !room.world.deployables.has(doorUid) && c.sent.some((m) => m.t === 'deploy:remove' && m.uid === doorUid) && !room.world.drops.has(doorCharge.uid), { boomDoor, deployables: room.world.deployables.size });
    const ghost = charge('build', `${c.id}:b999`);
    check('invalid/forged arming against a nonexistent building target is ignored (live charge stays flying and unarmed)', ghost && ghost.c4Live === true && !ghost.c4Armed && !ghost.c4TargetKind, ghost || null);
    // Persisted/snapshot records keep the liveness distinction for late joins.
    const saved = room.exportState();
    const room2 = new Room('c4_restore_' + Date.now()); clearInterval(room2.timer);
    const restored = room2.restoreState(saved);
    const restoredLive = room2.world.drops.get(ghost.uid), restoredInert = room2.world.drops.get(inertUid);
    check('saved-state restore keeps a live C4 marked c4Live and an inert dragged-out C4 without it', restored && restoredLive && restoredLive.c4Live === true && restoredInert && restoredInert.c4Live === undefined, { restored, restoredLive: restoredLive ? { c4Live: restoredLive.c4Live, c4Armed: restoredLive.c4Armed } : null, restoredInert: restoredInert ? { c4Live: restoredInert.c4Live, c4Armed: restoredInert.c4Armed } : null });
    clearInterval(room2.timer);
    room.leave(c); clearInterval(room.timer);

    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    const ev = (fn, ...args) => page.evaluate(fn, ...args);
    await page.goto(`${BASE}/index.html?room=c4_browser_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.c4 && __island.multiplayer.online === true', { timeout: 90000 }); await sleep(700);
    // Base-game handoff: restore the historical starter fixture as an explicit
    // legacy kit WITHOUT the five starter garments (upper slots 9..13 empty), so
    // addItem('gunpowder',...) / crafted C4 land in upper slot 9 as this probe's
    // pre-wardrobe slot layout expects.
    await grantLegacyKit(page, LEGACY_KIT_NO_CLOTHES);
    await page.mouse.click(640, 360); await sleep(350);
    const init = await ev(() => ({ icon: __island.items.c4.iconUrl.startsWith('data:image/png'), iconLen: __island.items.c4.iconUrl.length, cfg: { fuse: __island.c4.durationMs, build: __island.c4.buildHitsByTier, door: __island.c4.doorHitsByType }, started: __island.c4.stats }));
    check('browser C4 exposes its drawn icon, 7000 ms fuse, per-tier 1/2/4/8 building and 1/1/2 door threshold tables and an empty charge list', init.icon && init.iconLen > 1500 && init.cfg.fuse === 7000 && init.cfg.build.wood === 1 && init.cfg.build.stone === 2 && init.cfg.build.metal === 4 && init.cfg.build.high_quality_metal === 8 && init.cfg.door.door === 1 && init.cfg.door.metal_door === 1 && init.cfg.door.armored_door === 2 && init.started.thrown === 0 && init.started.dropped === 0 && init.started.armed === 0, init);

    // Real crafting menu recipe: 2000 gunpowder -> C4 after real 5-second queue.
    await ev(() => { const I = __island; I.addItem('gunpowder', 2000); renderSlots(); });
    await sleep(300); await page.keyboard.press('KeyQ'); await sleep(220); await puppeteer.clickSelector(page, '[data-craft-category="weapons"]'); await sleep(140);
    const card = await ev(() => { const cs = [...document.querySelectorAll('.craft-recipe')]; const c = cs.find((n) => n.dataset.recipe === 'c4'); return c ? { count: cs.length, id: c.dataset.recipe, name: c.querySelector('.craft-recipe-name').textContent, cost: [...c.querySelectorAll('.craft-cost')].map((x) => x.textContent).join(' + '), time: c.querySelector('.craft-recipe-time').textContent, icon: getComputedStyle(c.querySelector('.craft-recipe-icon')).backgroundImage.slice(0, 35) } : { count: cs.length }; });
    check('Weapons category shows a real C4 recipe card with its drawn icon, 2000 Gunpowder cost and 5s duration', card.id === 'c4' && card.name === 'C4' && card.cost === '2000 Gunpowder' && card.time === '5s' && card.icon.includes('data:image/png;base64,'), card);
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task60_c4_recipe.png') });
    const tCraft = Date.now(); await puppeteer.clickSelector(page, '[data-recipe="c4"]'); await sleep(200);
    const q = await ev(() => ({ queue: __island.crafting.queue.map((j) => j.recipeId), gp: __island.crafting.count('gunpowder'), c4: __island.crafting.count('c4') }));
    const crafted = await page.waitForFunction(() => __island.crafting.count('c4') === 1 && __island.crafting.queue.length === 0, { timeout: 7500 }).then(() => true).catch(() => false);
    check('clicking the real recipe consumes exactly 2000 Gunpowder and after real game time grants one physical C4 item', q.queue.join() === 'c4' && q.gp === 0 && q.c4 === 0 && crafted && Date.now() - tCraft >= 4900 && Date.now() - tCraft < 7500, { q, crafted, wallMs: Date.now() - tCraft });

    // Three more charges so the stack survives two throws and a drag-out drop.
    await ev(() => { __island.addItem('c4', 3); renderSlots(); });
    await sleep(160);
    await page.keyboard.press('Tab'); await sleep(320);

    const drag = async (fromSel, to) => {
      const a = await page.$eval(fromSel, (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      const b = typeof to === 'string' ? await page.$eval(to, (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }) : to;
      await page.mouse.move(a.x, a.y); await page.mouse.down(); await sleep(55);
      await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 6 }); await sleep(50);
      await page.mouse.move(b.x, b.y, { steps: 6 }); await sleep(70); await page.mouse.up(); await sleep(240);
    };

    const beforeDrag = await ev(() => { const I = __island, inv = I.inventory.slots; return { open: I.inventory.open, craftOpen: I.crafting.open, selected: I.inventory.selected, upper9: inv[9], hotbar0: inv[24], vm: I.vm }; });
    check('after crafting, the real Tab key has opened the inventory with the 4-charge C4 stack in upper slot 9 and the axe still held', beforeDrag.open && !beforeDrag.craftOpen && beforeDrag.selected === 0 && beforeDrag.upper9 && beforeDrag.upper9.id === 'c4' && beforeDrag.upper9.count === 4 && beforeDrag.hotbar0.id === 'axe' && beforeDrag.vm === 'axe', beforeDrag);

    // A real drag moves the C4 stack into the selected hotbar slot (swapping
    // with the axe) so the player is actually holding the C4.
    await drag('#inv-upper .slot[data-slot="9"]', '#hotbar .slot[data-slot="24"]');
    const held = await ev(() => { const I = __island, inv = I.inventory.slots, m = I.vmGroup.children[0]; return { selected: I.inventory.selected, hotbar0: inv[24], upper9: inv[9], vm: I.vm, visible: I.vmGroup.visible, model: m ? m.name : null, open: I.inventory.open }; });
    check('a real mouse drag moves the C4 stack into selected hotbar slot 1 and equips its held model in hand', held.selected === 0 && held.hotbar0 && held.hotbar0.id === 'c4' && held.hotbar0.count === 4 && held.upper9 && held.upper9.id === 'axe' && held.vm === 'c4' && held.visible && held.model === 'c4-held-model' && held.open, held);
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task60_c4_held.png') });

    await page.keyboard.press('Tab'); await sleep(350);
    const closed = await ev(() => ({ open: __island.inventory.open, vm: __island.vm, locked: document.pointerLockElement === __island.renderer.domElement }));
    check('closing the inventory keeps C4 equipped in hand and re-locks the pointer for a world click', !closed.open && closed.vm === 'c4' && closed.locked, closed);

    // A genuine foundation+wall pair in open terrain; stand on the slab and
    // face the wall, so a charge thrown from the hand arcs into its face.
    // Deliberately flat inland site so the foundation sits on the terrain and
    // the short throw reaches the wall face instead of hitting uphill ground.
    const setup = await ev(() => { const I = __island, B = I.build, SX = 300, SZ = -500; B.exitBuild(); while (B.pieces.length) B.removePieceById(B.pieces[0].id); I.addItem('wood', 2000); I.addItem('stone', 400); renderSlots(); I.multiplayer.syncLoadoutNow(true); const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: SX, z: SZ, yaw: 0 }); const w = B.placeAt('wall', { type: 'wall', fid: f.piece.id, e: 2 }); const p = I.player.pos; I.warp(SX, SZ - 0.75); p.y = w.piece.d.base; I.player.vel.set(0, 0, 0); I.setYaw(Math.PI); I.setPitch(0.12); I.tick(.001); return { f: f.ok, w: w.ok, fid: f.piece.id, wid: w.piece.id, wallUid: w.piece.netUid, base: w.piece.d.base, top: w.piece.d.top, pos: p.toArray(), ground: I.playerGroundAt(p.x, p.z, p.y).y }; });
    // Upgrade the fixture wall to Stone (2 C4 hits) through the real hammer
    // radial/server op, then return to holding C4 for the throw flow.
    const upgraded = await ev(async (wid) => {
      const I = __island, inv = I.inventory.slots;
      // The two charged build:add placements above consume 400 Wood and the
      // room echoes an authoritative inventory:set for each; wait for both to
      // land (wood 2000 -> 1600) before swapping the hammer in, so a late echo
      // cannot overwrite slot 29 back to the door and silently un-equip it.
      for (let k = 0; k < 50; k++) {
        const wood = inv.reduce((n, s) => n + (s && s.id === 'wood' ? s.count : 0), 0);
        if (wood === 1600) break;
        await new Promise((r) => setTimeout(r, 60));
      }
      inv[29] = { id: 'hammer', count: 1 }; renderSlots(); I.inventory.selectHotbar(5); I.multiplayer.syncLoadoutNow(true);
      await new Promise((r) => setTimeout(r, 260));
      if (I.vm !== 'hammer') { inv[29] = { id: 'hammer', count: 1 }; renderSlots(); I.inventory.selectHotbar(5); I.multiplayer.syncLoadoutNow(true); await new Promise((r) => setTimeout(r, 160)); }
      I.setYaw(Math.PI); I.setPitch(0.12); I.tick(0.001); await new Promise((r) => setTimeout(r, 180));
      const tgt = I.upgrade.targetAtCrosshair(); const open = I.upgrade.openRadial(); const hov = I.upgrade.hoverTier('stone'); const rel = I.upgrade.release();
      await new Promise((r) => setTimeout(r, 520));
      const p = I.build.pieces.find((q) => q.id === wid);
      I.inventory.selectHotbar(0); I.setYaw(Math.PI); I.setPitch(0.12); I.tick(0.001);
      return { tgt, open, hov, rel, tier: p ? p.tier : null, reject: I.multiplayer.stats.lastUpgradeReject };
    }, setup.wid);
    if (!(upgraded.open && upgraded.rel && upgraded.tier === 'stone')) check('fixture wall upgraded to Stone through the real hammer radial/server op', false, upgraded);
    await sleep(420);
    const stable = await ev(() => ({ pos: __island.player.pos.toArray(), onGround: __island.onGround, buildMode: __island.build.mode, vm: __island.vm, pieces: __island.build.pieces.map((p) => ({ id: p.id, type: p.type, uid: p.netUid })) }));
    check('real foundation and wall stand for the throw test, the player is grounded on the slab facing the wall, and C4 is still held', setup.f && setup.w && !!setup.wallUid && stable.pieces.length === 2 && stable.pieces.some((p) => p.uid === setup.wallUid) && stable.onGround && Math.abs(stable.pos[1] - setup.base) < .12 && stable.buildMode !== 'build' && stable.vm === 'c4', { setup, stable });

    // Park the virtual cursor on the click point first: moving it under pointer
    // lock is camera look, and the probe delivers the whole jump as one
    // mousemove. Then aim at the wall with a settled camera so the left click
    // below carries zero look delta (as a real held mouse would).
    await page.mouse.move(640, 360); await sleep(140);
    await ev(() => { const I = __island; I.setYaw(Math.PI); I.setPitch(0.12); I.tick(0.001); });
    await sleep(220);
    const aimReady = await ev(() => { const I = __island, d = new THREE.Vector3(); I.camera.getWorldDirection(d); return { yaw: I.yaw, camRotX: I.camera.rotation.x, dir: d.toArray(), mouse: window.__virtualInput.getState(), vm: I.vm }; });
    check('with the cursor parked on the click point and the camera settled, the view points straight at the wall and C4 is still held', Math.abs(aimReady.yaw - Math.PI) < 1e-6 && Math.abs(aimReady.camRotX - 0.12) < 1e-6 && aimReady.dir[2] > 0.985 && Math.abs(aimReady.dir[1] - Math.sin(0.12)) < 1e-4 && Math.abs(aimReady.dir[0]) < 1e-6 && aimReady.mouse.x === 640 && aimReady.mouse.y === 360 && aimReady.vm === 'c4', aimReady);

    // LEFT CLICK while holding C4: one live charge leaves the hand and the
    // rest of the stack stays in the hotbar.
    const tClick1 = Date.now();
    await page.mouse.click(640, 360);
    await sleep(70);
    const click1 = await ev(() => { const I = __island, inv = I.inventory.slots; return { hotbar0: inv[24] ? { id: inv[24].id, count: inv[24].count } : null, vm: I.vm, visible: I.vmGroup.visible, c4s: I.inventory.dropped.filter((d) => d.id === 'c4').map((d) => ({ id: d.id, count: d.count, live: d.c4Live === true, phase: d.c4Phase || null, stuck: !!d.stuck })), charges: I.c4.charges.length, stats: I.c4.stats }; });
    check('a real left click while holding C4 throws exactly one live charge from the selected stack (4 -> 3) with the rest still held', click1.hotbar0 && click1.hotbar0.id === 'c4' && click1.hotbar0.count === 3 && click1.vm === 'c4' && click1.visible && click1.c4s.length === 1 && click1.c4s[0].count === 1 && click1.c4s[0].live === true && (click1.c4s[0].phase === 'flying' || click1.c4s[0].phase === 'armed') && click1.charges === 1 && click1.stats.thrown === 1 && click1.stats.dropped === 0, click1);
    await sleep(560);
    const armed1 = await ev((wid) => { const I = __island, p = I.build.pieces.find((q) => q.id === wid), live = I.inventory.dropped.find((d) => d.id === 'c4' && d.c4Live === true), r = I.c4.charges[0]; return { charge: r, wallParent: !!p && r ? r.parentName === (p.group.name || 'Group') : false, childOfWall: !!p && !!live && p.group.children.includes(live.mesh), stats: I.c4.stats, wallStill: I.build.pieces.some((q) => q.id === wid), hotbar0: I.inventory.slots[24] ? { ...I.inventory.slots[24] } : null, vm: I.vm }; }, setup.wid);
    check('the left-click-thrown C4 is a code-built multi-part model that catches the wall collider, attaches as a child of that building piece with the 7-second fuse running, and leaves 3 charges in hand', armed1.charge && armed1.charge.phase === 'armed' && armed1.charge.targetKind === 'build' && armed1.charge.targetUid === setup.wallUid && armed1.charge.stuck && armed1.childOfWall && armed1.charge.remainingMs > 6000 && armed1.charge.remainingMs <= 7000 && armed1.stats.thrown === 1 && armed1.stats.dropped === 0 && armed1.stats.armed === 1 && armed1.wallStill && armed1.hotbar0 && armed1.hotbar0.id === 'c4' && armed1.hotbar0.count === 3 && armed1.vm === 'c4', { armed1 });
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task60_c4_stuck.png') });

    const boom1Seen = await page.waitForFunction(() => __island.c4.stats.detonated >= 1, { timeout: 8500 }).then(() => true).catch(() => false); const boom1WallMs = Date.now() - tClick1;
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task60_c4_explosion.png') });
    const after1 = await ev((wid) => { const I = __island, p = I.build.pieces.find((q) => q.id === wid); return { stats: I.c4.stats, charges: I.c4.charges.length, walls: I.build.pieces.filter((q) => q.type === 'wall').length, wallHits: p ? p.c4Hits : null, shards: I.buildingShards.stats.events, hotbar0: I.inventory.slots[24] ? { ...I.inventory.slots[24] } : null, vm: I.vm }; }, setup.wid);
    check('the first charged C4 explodes on its real ~7s timer with visible expanding fireball/smoke/ember/shockwave effects, is consumed, and leaves the wall standing after only one hit', boom1Seen && boom1WallMs >= 6000 && boom1WallMs <= 9500 && after1.stats.detonated === 1 && after1.stats.thrown === 1 && after1.stats.armed === 1 && after1.charges === 0 && after1.stats.lastTargetKind === 'build' && after1.walls === 1 && after1.wallHits === 1 && after1.shards === 0 && after1.stats.activeFx >= 1 && after1.stats.structuresDestroyed === 0 && after1.hotbar0 && after1.hotbar0.id === 'c4' && after1.hotbar0.count === 3 && after1.vm === 'c4', { boom1WallMs, after1 });

    // Second real left click: the next charge in the stack is thrown and the
    // second wall hit destroys the building piece.
    const tClick2 = Date.now();
    await page.mouse.click(640, 360);
    await sleep(70);
    const click2 = await ev(() => { const I = __island, inv = I.inventory.slots; return { hotbar0: inv[24] ? { id: inv[24].id, count: inv[24].count } : null, vm: I.vm, visible: I.vmGroup.visible, c4s: I.inventory.dropped.filter((d) => d.id === 'c4').map((d) => ({ count: d.count, live: d.c4Live === true, phase: d.c4Phase || null })), charges: I.c4.charges.length, stats: I.c4.stats }; });
    check('a second real left click throws the next single live charge from the still-held stack (3 -> 2)', click2.hotbar0 && click2.hotbar0.id === 'c4' && click2.hotbar0.count === 2 && click2.vm === 'c4' && click2.visible && click2.c4s.length === 1 && click2.c4s[0].count === 1 && click2.c4s[0].live === true && click2.charges === 1 && click2.stats.thrown === 2 && click2.stats.dropped === 0, click2);
    await sleep(560);
    const armed2 = await ev((wid) => { const I = __island, p = I.build.pieces.find((q) => q.id === wid), live = I.inventory.dropped.find((d) => d.id === 'c4' && d.c4Live === true), r = I.c4.charges[0]; return { charge: r, childOfWall: !!p && !!live && p.group.children.includes(live.mesh), stats: I.c4.stats }; }, setup.wid);
    check('the second left-click-thrown C4 also sticks to the same still-standing wall and starts its own authoritative timer', armed2.charge && armed2.charge.phase === 'armed' && armed2.charge.targetKind === 'build' && armed2.charge.targetUid === setup.wallUid && armed2.childOfWall && armed2.stats.thrown === 2 && armed2.stats.armed === 2, armed2);
    const boom2Seen = await page.waitForFunction(() => __island.c4.stats.detonated >= 2, { timeout: 8500 }).then(() => true).catch(() => false); await sleep(320);
    const after2 = await ev((wid) => { const I = __island; return { stats: I.c4.stats, walls: I.build.pieces.filter((q) => q.type === 'wall').length, wallExists: I.build.pieces.some((q) => q.id === wid), foundations: I.build.pieces.filter((q) => q.type === 'foundation_sq').length, charges: I.c4.charges.length, shards: I.buildingShards.stats.events, activeShards: I.buildingShards.stats.active, hotbar0: I.inventory.slots[24] ? { ...I.inventory.slots[24] } : null, vm: I.vm }; }, setup.wid);
    check('the second C4 on the same building piece destroys it (two left-click throws total), removing it from real room state, taking its trapped mesh with it, and producing the existing five-shard break animation while the separate foundation remains', boom2Seen && after2.wallExists === false && after2.walls === 0 && after2.foundations === 1 && after2.charges === 0 && after2.stats.detonated === 2 && after2.stats.thrown === 2 && after2.stats.dropped === 0 && after2.stats.structuresDestroyed === 1 && after2.shards >= 1 && after2.activeShards >= 5 && after2.hotbar0 && after2.hotbar0.id === 'c4' && after2.hotbar0.count === 2 && after2.vm === 'c4', after2);

    // DRAG OUT of inventory: ordinary inert stack drop, NOT a throw/activation.
    await ev(() => { const I = __island; I.setYaw(0); I.setPitch(0); I.tick(0.001); });
    await sleep(240);
    await page.keyboard.press('Tab'); await sleep(300);
    const beforeDrop = await ev(() => ({ open: __island.inventory.open, vm: __island.vm, hotbar0: __island.inventory.slots[24] ? { ...__island.inventory.slots[24] } : null, stats: __island.c4.stats }));
    const tDragOut = Date.now();
    await drag('#hotbar .slot[data-slot="24"]', { x: 1100, y: 450 });
    const droppedOut = await ev(() => { const I = __island, inv = I.inventory.slots, c4s = I.inventory.dropped.filter((d) => d.id === 'c4'); return { hotbar0: inv[24], vm: I.vm, visible: I.vmGroup.visible, open: I.inventory.open, c4s: c4s.map((d) => ({ id: d.id, count: d.count, live: d.c4Live === true, phase: d.c4Phase || null, stuck: !!d.stuck, sleeping: !!d.sleeping, parentIsScene: d.mesh.parent === I.scene })), charges: I.c4.charges, inert: I.c4.inert, stats: I.c4.stats }; });
    check('dragging the remaining C4 stack out of the inventory drops the whole stack (2) as an ordinary inert world item: no live flag/phase, no fuse, hand emptied, and no new throw counted', beforeDrop.open && beforeDrop.vm === 'c4' && beforeDrop.hotbar0 && beforeDrop.hotbar0.count === 2 && droppedOut.hotbar0 === null && droppedOut.vm === null && !droppedOut.visible && droppedOut.c4s.length === 1 && droppedOut.c4s[0].count === 2 && droppedOut.c4s[0].live === false && droppedOut.c4s[0].phase === null && droppedOut.c4s[0].stuck === false && droppedOut.c4s[0].parentIsScene === true && droppedOut.charges.length === 0 && droppedOut.inert.length === 1 && droppedOut.inert[0].count === 2 && droppedOut.stats.thrown === 2 && droppedOut.stats.dropped === 1 && droppedOut.stats.armed === 2 && droppedOut.stats.detonated === 2, { beforeDrop, droppedOut });
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task60_c4_dropped_inert.png') });

    await page.keyboard.press('Tab'); await sleep(300);
    const rested = await page.waitForFunction(() => { const I = __island; const d = I.inventory.dropped.find((x) => x.id === 'c4'); return !!d && d.sleeping === true; }, { timeout: 6000 }).then(() => true).catch(() => false);
    const inertRest = await ev(() => { const I = __island, d = I.inventory.dropped.find((x) => x.id === 'c4'); return d ? { id: d.id, count: d.count, sleeping: !!d.sleeping, live: d.c4Live === true, phase: d.c4Phase || null, stuck: !!d.stuck, x: d.mesh.position.x, y: d.mesh.position.y, z: d.mesh.position.z, groundY: groundAt(d.mesh.position.x, d.mesh.position.z), lift: itemRestLift(d.mesh), parentIsScene: d.mesh.parent === I.scene, charges: I.c4.charges.length, inert: I.c4.inert.length, stats: I.c4.stats } : null; });
    check('the dragged-out C4 lands and sleeps flat on the ground like any other item: not attached to the wall, no charge phase, no fuse started', rested && inertRest && inertRest.count === 2 && inertRest.sleeping && !inertRest.live && inertRest.phase === null && !inertRest.stuck && inertRest.parentIsScene && Math.abs(inertRest.y - (inertRest.groundY + inertRest.lift)) < 0.03 && inertRest.charges === 0 && inertRest.inert === 1 && inertRest.stats.thrown === 2 && inertRest.stats.dropped === 1 && inertRest.stats.armed === 2 && inertRest.stats.detonated === 2, inertRest);

    // Wait past a full 7 s fuse window: the inert drop must never start a fuse.
    const remainWait = 7700 - (Date.now() - tDragOut);
    if (remainWait > 0) await sleep(remainWait);
    const afterFuse = await ev(() => { const I = __island, d = I.inventory.dropped.find((x) => x.id === 'c4'); return { exists: !!d, sleeping: d ? !!d.sleeping : false, live: d ? d.c4Live === true : null, phase: d ? (d.c4Phase || null) : null, stuck: d ? !!d.stuck : null, y: d ? d.mesh.position.y : null, parentIsScene: d ? d.mesh.parent === I.scene : false, charges: I.c4.charges.length, inert: I.c4.inert.length, inventoryC4: I.inventory.slots.reduce((n, s) => n + (s && s.id === 'c4' ? s.count : 0), 0), stats: I.c4.stats }; });
    check('more than a full fuse after the drag-out drop the C4 still never armed or detonated: no live charge, no explosion, stats unchanged, stack still resting on the ground', afterFuse.exists && afterFuse.sleeping && !afterFuse.live && afterFuse.phase === null && !afterFuse.stuck && afterFuse.parentIsScene && afterFuse.charges === 0 && afterFuse.inert === 1 && afterFuse.inventoryC4 === 0 && afterFuse.stats.thrown === 2 && afterFuse.stats.dropped === 1 && afterFuse.stats.armed === 2 && afterFuse.stats.detonated === 2 && afterFuse.stats.structuresDestroyed === 1, afterFuse);

    // Inert C4 is pickable like any other dropped stack.
    await ev(() => { const I = __island, d = I.inventory.dropped.find((x) => x.id === 'c4'), p = d.mesh.position; I.warp(p.x, p.z + 1.6); });
    await sleep(300);
    await ev(() => { const I = __island, d = I.inventory.dropped.find((x) => x.id === 'c4'), p = I.player.pos; const dx = d.mesh.position.x - p.x, dz = d.mesh.position.z - p.z, dy = d.mesh.position.y - (p.y + 1.7); I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); });
    await sleep(280);
    const promptInfo = await ev(() => { const I = __island; return { target: I.inventory.target ? I.inventory.target.id : null, prompt: getComputedStyle(document.getElementById('pickup')).display, text: document.getElementById('pickup').textContent, locked: document.pointerLockElement === I.renderer.domElement, onGround: I.onGround, pos: I.player.pos.toArray() }; });
    check('the resting inert C4 is a normal pickup target: aiming at it shows the C4 pickup prompt', promptInfo.target === 'c4' && promptInfo.prompt !== 'none' && /C4/.test(promptInfo.text) && promptInfo.onGround, promptInfo);
    await page.keyboard.press('KeyE'); await sleep(320);
    const picked = await ev(() => { const I = __island, inv = I.inventory.slots; return { c4: inv.map((s, i) => s && s.id === 'c4' ? { slot: i, count: s.count } : null).filter(Boolean), selected: I.inventory.selected, vm: I.vm, visible: I.vmGroup.visible, droppedC4: I.inventory.dropped.filter((d) => d.id === 'c4').length, inert: I.c4.inert.length, charges: I.c4.charges.length, stats: I.c4.stats }; });
    check('pressing E picks the inert stack back up intact (2 C4) into selected hotbar slot 1, re-equips its held viewmodel, and leaves no live charge or fuse', picked.c4.length === 1 && picked.c4[0].slot === 24 && picked.c4[0].count === 2 && picked.selected === 0 && picked.vm === 'c4' && picked.visible && picked.droppedC4 === 0 && picked.inert === 0 && picked.charges === 0 && picked.stats.thrown === 2 && picked.stats.dropped === 1 && picked.stats.armed === 2 && picked.stats.detonated === 2, picked);
    check('no page or console errors during C4 crafting, model/held throw, sticking, fuses, explosions, inert drag-drop or pickup', errs.length === 0, errs.slice(0, 6));
  } catch (e) { console.error('FATAL', e); checks.push(false); }
  if (browser) await browser.close();
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length); process.exitCode = passed === checks.length ? 0 : 1;
})();
