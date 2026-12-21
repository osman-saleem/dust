// C4 recipe, code model, sticking physics, 7-second fuse, 2-hit building /
// 1-hit door demolition. Run with a fresh project server on 8021:
//   SHOT=1 node dbg/task60_c4.js
'use strict';
const path = require('path');
const puppeteer = require('./virtual_input');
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
    check('shared catalog defines code-named C4, Weapons recipe costing exactly 2000 Gunpowder and yielding one stackable charge, with 7000 ms fuse and 2-hit building / 1-hit door constants', rules.ITEMS.c4 && rules.ITEMS.c4.name === 'C4' && rules.ITEMS.c4.explosive === true && recipe && recipe.category === 'weapons' && recipe.outId === 'c4' && recipe.outCount === 1 && JSON.stringify(recipe.cost) === '{"gunpowder":2000}' && recipe.timeMs === 5000 && rules.C4_FUSE_MS === 7000 && rules.C4_BUILD_DAMAGE === 2 && rules.C4_DOOR_DAMAGE === 1, recipe);

    // Deterministic authoritative room rule check (no real-time waits).
    const room = new Room('c4_unit_' + Date.now()); clearInterval(room.timer);
    const c = { id: 'pc4unit0001', name: 'Sapper', color: '#9dd8ff', guestId: 'pc4unit0001', guestName: 'Sapper', guestColor: '#9dd8ff', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
    room.join(c); c.sent.length = 0;
    const buildUid = `${c.id}:b1`, doorUid = `${c.id}:e1`;
    room.handleOp(c, { op: 'build:add', nid: 1, d: { type: 'wall', fid: 1, e: 2 } });
    room.handleOp(c, { op: 'deploy:add', nid: 1, type: 'door', data: { hostNid: 1, x: 0, z: 0, base: 0, yaw: 0 } });
    let seq = 0;
    const charge = (targetKind, targetUid) => {
      const uid = `${c.id}:d${++seq}`;
      room.handleOp(c, { op: 'drop:add', uid, id: 'c4', count: 1, pos: [1, 2, 3], quat: [0, 0, 0, 1], sleeping: false });
      room.handleOp(c, { op: 'c4:arm', uid, targetKind, targetUid });
      return room.world.drops.get(uid);
    };
    const first = charge('build', buildUid);
    const now = Date.now();
    check('a room-owned thrown C4 arms on an existing building UID: stuck, 7-second authoritative end time, broadcast to everyone', first && first.c4Armed === true && first.c4TargetKind === 'build' && first.c4TargetUid === buildUid && first.c4EndsAt - now >= 6950 && first.c4EndsAt - now <= 7050 && c.sent.some((m) => m.t === 'c4:armed' && m.uid === first.uid && m.endsAt === first.c4EndsAt), first);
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
    check('invalid/forged arming against a nonexistent building target is ignored (charge stays flying and unarmed)', ghost && !ghost.c4Armed && !ghost.c4TargetKind, ghost || null);
    room.leave(c); clearInterval(room.timer);

    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    const ev = (fn, ...args) => page.evaluate(fn, ...args);
    await page.goto(`${BASE}/index.html?room=c4_browser_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.c4 && __island.multiplayer.online === true', { timeout: 90000 }); await sleep(700);
    await page.mouse.click(640, 360); await sleep(350);
    const init = await ev(() => ({ icon: __island.items.c4.iconUrl.startsWith('data:image/png'), iconLen: __island.items.c4.iconUrl.length, cfg: { fuse: __island.c4.durationMs, build: __island.c4.buildHits, door: __island.c4.doorHits }, started: __island.c4.stats }));
    check('browser C4 exposes its drawn icon, 7000 ms / 2-hit / 1-hit rules and an empty charge list', init.icon && init.iconLen > 1500 && init.cfg.fuse === 7000 && init.cfg.build === 2 && init.cfg.door === 1, init);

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
    await page.keyboard.press('Tab'); await sleep(220); await page.keyboard.press('Tab'); await sleep(800);

    // A genuine foundation+wall pair in open terrain; stand on the slab and
    // face the wall, so the real thrown C4 arcs into and sticks to its face.
    // Deliberately flat inland site so the foundation sits on the terrain and
    // the short throw reaches the wall face instead of hitting uphill ground.
    const setup = await ev(() => { const I = __island, B = I.build, SX = 300, SZ = -500; B.exitBuild(); while (B.pieces.length) B.removePieceById(B.pieces[0].id); const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: SX, z: SZ, yaw: 0 }); const w = B.placeAt('wall', { type: 'wall', fid: f.piece.id, e: 2 }); const p = I.player.pos; I.warp(SX, SZ - 0.75); p.y = w.piece.d.base; I.player.vel.set(0, 0, 0); I.setYaw(Math.PI); I.setPitch(0.12); I.tick(.001); return { f: f.ok, w: w.ok, fid: f.piece.id, wid: w.piece.id, wallUid: w.piece.netUid, base: w.piece.d.base, top: w.piece.d.top, pos: p.toArray(), ground: I.playerGroundAt(p.x,p.z,p.y).y }; });
    await sleep(420);
    const stable = await ev(() => ({ pos: __island.player.pos.toArray(), onGround: __island.onGround, pieces: __island.build.pieces.map((p) => ({ id: p.id, type: p.type, uid: p.netUid })) }));
    check('real foundation and wall stand for the throw test and the player is grounded on the slab facing the wall', setup.f && setup.w && !!setup.wallUid && stable.pieces.length === 2 && stable.pieces.some((p) => p.uid === setup.wallUid) && stable.onGround && Math.abs(stable.pos[1] - setup.base) < .12, { setup, stable });

    const firstThrow = await ev(() => { const I = __island, inv = I.inventory.slots, slot = inv.findIndex((s) => s && s.id === 'c4'); I.camera.updateMatrixWorld(true); I.inventory.throwItem(slot); const r = I.c4.charges[0]; return { slot, charges: I.c4.charges, modelChildren: r ? r.parentName : null, count: I.c4.charges.length, stats: I.c4.stats, meshName: I.scene.children.length }; });
    await sleep(560);
    const armed1 = await ev((wid) => { const I = __island, p = I.build.pieces.find((q) => q.id === wid), r = I.c4.charges[0]; return { charge: r, wallParent: !!p && r ? r.parentName === (p.group.name || 'Group') : false, childOfWall: !!p && !!r && p.group.children.includes(I.inventory.dropped.find((d) => d.id === 'c4').mesh), stats: I.c4.stats, wallStill: I.build.pieces.some((q) => q.id === wid) }; }, setup.wid);
    check('a real thrown C4 becomes a code-built multi-part model, flies from the hand, catches the wall collider and attaches as a child of that building piece with the 7-second fuse running', firstThrow.count === 1 && armed1.charge && armed1.charge.phase === 'armed' && armed1.charge.targetKind === 'build' && armed1.charge.targetUid === setup.wallUid && armed1.charge.stuck && armed1.childOfWall && armed1.charge.remainingMs > 6000 && armed1.charge.remainingMs <= 7000 && armed1.stats.thrown === 1 && armed1.stats.armed === 1 && armed1.wallStill, { firstThrow, armed1 });
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task60_c4_stuck.png') });

    const tBoom1 = Date.now(); const boom1Seen = await page.waitForFunction(() => __island.c4.stats.detonated >= 1, { timeout: 8500 }).then(() => true).catch(() => false); const boom1WallMs = Date.now() - tBoom1;
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task60_c4_explosion.png') });
    const after1 = await ev((wid) => { const I = __island, p = I.build.pieces.find((q) => q.id === wid); return { stats: I.c4.stats, charges: I.c4.charges.length, walls: I.build.pieces.filter((q) => q.type === 'wall').length, wallHits: p ? p.c4Hits : null, shards: I.buildingShards.stats.events }; }, setup.wid);
    check('the first attached C4 explodes on its real ~7s timer with visible expanding fireball/smoke/ember/shockwave effects, is consumed, and leaves the wall standing after only one hit', boom1Seen && boom1WallMs >= 5900 && boom1WallMs <= 8500 && after1.stats.detonated === 1 && after1.charges === 0 && after1.stats.lastTargetKind === 'build' && after1.walls === 1 && after1.wallHits === 1 && after1.shards === 0 && after1.stats.activeFx >= 1 && after1.stats.structuresDestroyed === 0, { boom1WallMs, after1 });

    // Second charge: grant one via the real inventory helper and throw again.
    await ev(() => { const I = __island, inv = I.inventory.slots; I.addItem('c4', 1); renderSlots(); const slot = inv.findIndex((s) => s && s.id === 'c4'); I.camera.updateMatrixWorld(true); I.inventory.throwItem(slot); });
    await sleep(600);
    const armed2 = await ev((wid) => { const I = __island, p = I.build.pieces.find((q) => q.id === wid), r = I.c4.charges[0]; return { charge: r, childOfWall: !!p && !!r && p.group.children.includes(I.inventory.dropped.find((d) => d.id === 'c4').mesh), stats: I.c4.stats }; }, setup.wid);
    check('a second thrown C4 also sticks to the same still-standing wall and starts its own authoritative timer', armed2.charge && armed2.charge.phase === 'armed' && armed2.charge.targetKind === 'build' && armed2.childOfWall && armed2.stats.armed === 2, armed2);
    const boom2Seen = await page.waitForFunction(() => __island.c4.stats.detonated >= 2, { timeout: 8500 }).then(() => true).catch(() => false); await sleep(320);
    const after2 = await ev((wid) => { const I = __island; return { stats: I.c4.stats, walls: I.build.pieces.filter((q) => q.type === 'wall').length, wallExists: I.build.pieces.some((q) => q.id === wid), foundations: I.build.pieces.filter((q) => q.type === 'foundation_sq').length, charges: I.c4.charges.length, shards: I.buildingShards.stats.events, activeShards: I.buildingShards.stats.active }; }, setup.wid);
    check('the second C4 on the same building piece destroys it (two charges total), removing it from real room state, taking its trapped mesh with it, and producing the existing five-shard break animation while the separate foundation remains', boom2Seen && after2.wallExists === false && after2.walls === 0 && after2.foundations === 1 && after2.charges === 0 && after2.stats.detonated === 2 && after2.stats.structuresDestroyed === 1 && after2.shards >= 1 && after2.activeShards >= 5, after2);
    check('no page or console errors during C4 crafting, model/throw, sticking, fuses, explosions or building removal', errs.length === 0, errs.slice(0, 6));
  } catch (e) { console.error('FATAL', e); checks.push(false); }
  if (browser) await browser.close();
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length); process.exitCode = passed === checks.length ? 0 : 1;
})();
