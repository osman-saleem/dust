// Item 2 browser probe: chests and furnaces behind solid walls / a closed door
// cannot be opened or mutated through them, while legitimate in-room use (and
// reaching through an actually open doorway) still works.
//
// One real Edge player (A) builds a 3x3 walled room with a south doorway and a
// closed door, places a chest and a furnace inside, then:
//   * in the room: aims at the chest, E opens the chest UI (screenshot), deposits
//     17 wood, and the observer (B) sees the authoritative chest:set;
//   * walks behind the north wall with the chest still open -> the panel
//     auto-closes (lost line of sight); aiming/E at the chest through the wall
//     does nothing and the crosshair never resolves it (screenshot); a raw
//     chest:set from behind the wall is refused by the server (container:
//     rejected, occluded/wall), the observer sees nothing, and an optimistic
//     local edit is rolled back to the authoritative contents;
//   * same denial through the closed south door (occluded/closed_door);
//   * opens the door through the real E interaction and reaches the chest
//     through the open doorway (allowed; sensible opening behaviour), then
//     closes the door and is denied again;
//   * furnace: denied through the north wall (crosshair, E tap, raw furnace:set
//     + optimistic rollback), then opened in-room with E, wood deposited and
//     switched on, replicated to the observer (screenshot); walking away closes
//     the panel and a further write is refused.
// Local-only request counter is not trusted: assertions read the room-replicated
// state on both real clients.
//
// Run against an isolated server (defaults to :8021 like other tracked probes):
//   SHOT=1 BASE_URL=http://localhost:8124 node dbg/container_access_browser.js
'use strict';
const path = require('path');
const puppeteer = require('./virtual_input');
const { grantLegacyKit, LEGACY_KIT_NO_CLOTHES } = require('./probe_kit');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Flat, obstacle-free meadow on the island (terrain relief ~0.02 m over ±8 m;
// nearest boulder ~81 m). The outside ground is level with the foundation, so
// a player just outside each wall is squarely within arm's reach of the chest
// and furnace inside: only the wall / closed door / window blocks the view.
const SITE = { x: 1400, z: 560 };
const FRESH_FURNACE = { on: false, fuel: { id: 'wood', count: 0 }, ore: [null, null], output: [null, null, null], burnedWood: 0, burnTime: 0, charcoalProgress: 0, smeltProgress: { metal_ore: 0, sulfur_ore: 0, high_quality_metal_ore: 0 }, produced: { metal: 0, high_quality_metal: 0, sulfur: 0, charcoal: 0 }, blocked: false, stopReason: null };

(async () => {
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2200); } catch (e) { return String(detail); } })() : ''));
  };
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const room = 'containerwall_' + Date.now();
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
    await front(p, 220);
    const s = await ev(p, () => ({ options: window.__island.optionsOpen, locked: !!document.pointerLockElement }));
    if (s.options) { await p.page.keyboard.press('Escape'); await sleep(300); }
    const s2 = await ev(p, () => ({ locked: !!document.pointerLockElement, soft: window.__island.deploy ? true : true }));
    if (!s2.locked) { await ev(p, () => window.__island.inventory.setLocked(true)); await sleep(90); }
  };
  const shot = async (p, name) => { if (process.env.SHOT) await p.page.screenshot({ path: path.join(__dirname, name) }); };

  try {
    const A = await mk('Alice'), B = await mk('Bob');
    for (const p of [A, B]) { await front(p, 150); p.id = await ev(p, () => window.__island.multiplayer.id); }
    check('two real Edge clients connected to one shared room', !!A.id && !!B.id && A.id !== B.id, { A: A.id, B: B.id });

    // ---------- build the walled room with the south doorway ----------
    await front(A, 250);
    await A.page.mouse.click(640, 360);
    await sleep(450);
    const built = await ev(A, async (site) => {
      const isl = window.__island, B = isl.build, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      isl.inventory.slots[23] = { id: 'wood', count: 3000 }; renderSlots(); isl.multiplayer.syncLoadoutNow(true); await sleep(300);
      isl.setYaw(0); isl.setPitch(0); B.clearAll();
      const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: site.x, z: site.z, yaw: 0 });
      if (!f || !f.ok) return { ok: false, stage: 'foundation', reason: f && f.reason };
      const walls = {};
      for (const [name, e, type] of [['north', 0, 'wall'], ['east', 1, 'wall'], ['south', 2, 'wall_doorway'], ['west', 3, 'wall']]) {
        const r = B.placeAt(type, { type, fid: f.piece.id, e });
        walls[name] = r && r.ok ? { id: r.piece.id, type: r.piece.type, d: r.piece.d } : { ok: false, reason: r && r.reason };
      }
      window.__wi = { sx: site.x, sz: site.z, foundationId: f.piece.id, walls, base: f.piece.maxY };
      return { ok: Object.values(walls).every((w) => w.id), base: f.piece.maxY, walls: Object.fromEntries(Object.entries(walls).map(([k, v]) => [k, { id: v.id, type: v.type, reason: v.reason || null }])) };
    }, SITE);
    await B.page.waitForFunction(() => window.__island.build.pieces.length >= 5, { timeout: 8000 }).catch(() => {});
    await sleep(500);
    const piecesOnB = await ev(B, () => window.__island.build.pieces.length);
    check('real build placement built the 3x3 room: foundation + three solid walls + south doorway wall, replicated to the observer',
      built.ok && built.walls.north.id && built.walls.east.id && built.walls.west.id && built.walls.south.id && built.walls.south.type === 'wall_doorway' && piecesOnB === 5,
      { base: built.base, walls: built.walls, piecesOnB });
    if (!built.ok) throw new Error('room build failed: ' + JSON.stringify(built));
    const base = built.base;
    const sx = SITE.x, sz = SITE.z;

    // ---------- place the closed door from outside the south doorway ----------
    await control(A);
    const aimAt = (p, tx, ty, tz) => ev(p, async ({ tx, ty, tz }) => {
      const isl = window.__island, e = isl.camera.position;
      const dx = tx - e.x, dy = ty - e.y, dz = tz - e.z;
      isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
      await new Promise((r) => setTimeout(r, 430));
      return { eye: e.toArray(), yaw: isl.yaw, pitch: isl.pitch };
    }, { tx, ty, tz });
    const warp = async (p, x, z, ms = 460) => {
      await front(p, 120);
      await ev(p, async ({ x, z }) => {
        const isl = window.__island; isl.warp(x, z); isl.player.vel.set(0, 0, 0); isl.tick(0.001);
        try { isl.multiplayer.syncNow(); } catch (e) { /* ignore */ }
        await new Promise((r) => setTimeout(r, 360));
      }, { x, z });
      await sleep(ms);
    };
    await warp(A, sx, sz + 2.85);
    await aimAt(A, sx, base + 1.05, sz + 1.5);
    await control(A);
    await A.page.keyboard.press('Digit6'); await sleep(450);
    await A.page.mouse.down({ button: 'left' }); await sleep(35); await A.page.mouse.up({ button: 'left' }); await sleep(800);
    await B.page.waitForFunction(() => window.__island.deploy.placed.some((q) => q.type === 'door'), { timeout: 6000 }).catch(() => {});
    const door0 = await ev(A, () => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return d ? { id: d.id, netUid: d.netUid, x: d.x, z: d.z, base: d.base, yaw: d.yaw, open: d.open } : null; });
    check('a real click placed the closed wooden door in the south doorway', !!door0 && !!door0.netUid && door0.open === false && Math.abs(door0.x - sx) < 1e-6 && Math.abs(door0.z - (sz + 1.5)) < 1e-6, door0);

    // ---------- place the chest and furnace inside through the real preview/place path ----------
    const placed = await ev(A, async ({ base, sx, sz }) => {
      const isl = window.__island, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const out = {};
      const placeFurniture = async (id, tx, tz, sx, sz) => {
        const inv = isl.inventory.slots;
        inv[29] = { id, count: 1 }; renderSlots(); isl.inventory.selectHotbar(5);
        isl.warp(sx, sz); isl.player.vel.set(0, 0, 0); isl.tick(0.001);
        await sleep(480);
        const e = isl.camera.position, dx = tx - e.x, dy = base + 0.015 - e.y, dz = tz - e.z;
        isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
        await sleep(480); isl.deploy.update(0);
        const pv = isl.deploy.preview ? { type: isl.deploy.preview.type, valid: isl.deploy.preview.valid, reason: isl.deploy.preview.reason, x: +isl.deploy.preview.x.toFixed(3), z: +isl.deploy.preview.z.toFixed(3), base: +isl.deploy.preview.base.toFixed(3) } : null;
        const ok = !!(pv && pv.valid && pv.type === id && isl.deploy.place());
        await sleep(650);
        const rec = isl.deploy.placed.filter((q) => q.type === id).slice(-1)[0];
        out[id] = { ok, pv, rec: rec ? { id: rec.id, netUid: rec.netUid || null, x: rec.x, z: rec.z, base: rec.base, yaw: rec.yaw } : null };
      };
      // Furniture auto-faces its placer: standing on the same x for the chest
      // gives it yaw 0 (flush with the room walls) at (sx, sz-0.9); the furnace
      // (a circle) is placed from a stance that clears the chest and walls.
      await placeFurniture('chest', sx, sz - 0.9, sx, sz + 0.72);
      await placeFurniture('furnace', sx + 0.85, sz + 0.3, sx - 0.3, sz + 0.72);
      isl.inventory.selectHotbar(0); await sleep(200);
      return out;
    }, { base, sx, sz });
    const chestUid = placed.chest.rec && placed.chest.rec.netUid, furnaceUid = placed.furnace.rec && placed.furnace.rec.netUid;
    await B.page.waitForFunction((uids) => { const d = window.__island.deploy; return !!d.chests.find((c) => c.netUid === uids.chest) && !!d.furnaces.find((f) => f.netUid === uids.furnace); }, { timeout: 8000 }, { chest: chestUid, furnace: furnaceUid }).catch(() => {});
    await sleep(350);
    const seenOnB = await ev(B, (uids) => { const d = window.__island.deploy; const c = d.chests.find((q) => q.netUid === uids.chest), f = d.furnaces.find((q) => q.netUid === uids.furnace); return { chest: c ? { id: c.id, base: c.base, x: c.x, z: c.z, items: c.items.filter(Boolean).length } : null, furnace: f ? { id: f.id, base: f.base, x: f.x, z: f.z, on: f.on, fuel: f.fuel.count } : null }; }, { chest: chestUid, furnace: furnaceUid });
    check('chest at (0,-0.9) and furnace at (0.85,0.3) placed inside the room on the foundation; both replicate to the observer',
      placed.chest.ok && placed.furnace.ok && placed.chest.pv.valid && placed.furnace.pv.valid && !!chestUid && !!furnaceUid &&
      seenOnB.chest && seenOnB.furnace && Math.abs(seenOnB.chest.base - base) < 1e-6 && Math.abs(seenOnB.furnace.base - base) < 1e-6,
      { placed, seenOnB, base });

    const readA = () => ev(A, () => {
      const isl = window.__island, d = isl.deploy, c = d.chests.find((q) => q.netUid === window.__wi.chestUid), f = d.furnaces.find((q) => q.netUid === window.__wi.furnaceUid);
      return { chestOpen: d.chestOpen, openChestId: d.openChestId, chestUnder: d.chestUnderCrosshair() ? d.chestUnderCrosshair().netUid : null,
        chestItems: c ? c.items.map((s) => s ? { id: s.id, count: s.count } : null).filter(Boolean) : null,
        furnaceOpen: d.open, openFurnaceId: d.openFurnaceId, furnaceRadialOpen: d.radialOpen,
        furnaceUnder: d.furnaceUnderCrosshair() ? (d.furnaceUnderCrosshair().netUid || null) : null,
        furnace: f ? { on: f.on, fuel: f.fuel.count } : null, doorOpen: d.placed.find((q) => q.type === 'door').open,
        invWood: isl.inventory.slots.filter((s) => s && s.id === 'wood').reduce((n, s) => n + s.count, 0),
        lastReject: isl.multiplayer.stats.lastContainerReject || null,
        feedback: isl.multiplayer.chat.messages.map((m) => m.text).filter((t) => /Container access|line of sight|out of reach/i.test(t || '')).slice(-3),
        optionsOpen: isl.optionsOpen, playerDead: isl.vitals.health <= 0, playerPos: [isl.player.pos.x, isl.player.pos.y, isl.player.pos.z], cam: isl.camera.position.toArray() };
    });
    const readB = (uids) => ev(B, (uids) => {
      const d = window.__island.deploy, c = d.chests.find((q) => q.netUid === uids.chest), f = d.furnaces.find((q) => q.netUid === uids.furnace);
      return { chestItems: c ? c.items.map((s) => s ? { id: s.id, count: s.count } : null).filter(Boolean) : null, furnace: f ? { on: f.on, fuel: f.fuel.count } : null, doorOpen: d.placed.find((q) => q.type === 'door').open };
    }, uids);
    const uids = { chest: chestUid, furnace: furnaceUid };
    await ev(A, (u) => { window.__wi.chestUid = u.chest; window.__wi.furnaceUid = u.furnace; }, uids);

    // ---------- in-room, legitimate chest flow ----------
    await warp(A, sx - 0.45, sz + 0.72);
    await ev(A, async () => { const isl = window.__island; isl.inventory.slots[23] = { id: 'wood', count: 17 }; renderSlots(); isl.multiplayer.syncLoadoutNow(true); await new Promise((r) => setTimeout(r, 220)); });
    await control(A);
    await aimAt(A, sx, base + 0.5, sz - 0.9);
    const aimChestIn = await readA();
    await A.page.keyboard.press('KeyE'); await sleep(320);
    const chestOpened = await readA();
    check('in the room, aiming at the chest resolves it through the shared policy; real E opens the chest UI (sidebar, lid up)',
      aimChestIn.chestUnder === chestUid && chestOpened.chestOpen === true && chestOpened.openChestId === placed.chest.rec.id, { aimChestIn: { chestUnder: aimChestIn.chestUnder }, chestOpened: { chestOpen: chestOpened.chestOpen, openChestId: chestOpened.openChestId } });
    const dep = await ev(A, () => window.__island.deploy.chestDeposit(23, 0));
    await sleep(500);
    const afterDeposit = await readA(), afterDepositB = await readB(uids);
    check('legitimate in-room edit: dragging 17 wood into the open chest sends chest:set, the server accepts it and the observer converges on {wood:17}',
      dep === true && afterDeposit.chestOpen === true && afterDeposit.chestItems.length === 1 && afterDeposit.chestItems[0].id === 'wood' && afterDeposit.chestItems[0].count === 17 &&
      afterDepositB.chestItems.length === 1 && afterDepositB.chestItems[0].id === 'wood' && afterDepositB.chestItems[0].count === 17,
      { dep, chestA: afterDeposit.chestItems, chestB: afterDepositB.chestItems });
    await shot(A, 'world_chest_in_room.png');

    // ---------- walk behind the north wall while the panel is open: must auto-close ----------
    await ev(A, () => window.__island.optionsOpen || document.getElementById('overlay').style.display === 'none' ? null : null);
    await warp(A, sx + 0.2, sz - 2.5, 500);
    const autoClosed = await readA();
    check('walking out of line of sight (behind the north wall) while the chest panel is open auto-closes it before any further edit and tells the player',
      autoClosed.chestOpen === false && autoClosed.openChestId === null && autoClosed.feedback.some((t) => /Lost line of sight to the container/.test(t)),
      { chestOpen: autoClosed.chestOpen, openChestId: autoClosed.openChestId, feedback: autoClosed.feedback });

    // ---------- outside the solid north wall: aim/E/raw write all denied ----------
    await control(A);
    const aimWall = await aimAt(A, sx, base + 0.5, sz - 0.9);
    const wallAim = await readA();
    await shot(A, 'world_chest_through_wall.png');
    await A.page.keyboard.press('KeyE'); await sleep(360);
    const wallAfterE = await readA();
    check('outside the solid north wall, aiming exactly at the chest centre: chestUnderCrosshair() is null (occluded), the chest is NOT opened by the crosshair or a real E press',
      wallAim.chestUnder === null && wallAim.chestOpen === false && wallAfterE.chestOpen === false && wallAfterE.openChestId === null && wallAfterE.optionsOpen === false && wallAfterE.playerDead === false,
      { eye: aimWall.eye, wallAim: { chestUnder: wallAim.chestUnder, chestOpen: wallAim.chestOpen }, wallAfterE: { chestUnder: wallAfterE.chestUnder, chestOpen: wallAfterE.chestOpen, openChestId: wallAfterE.openChestId } });

    // Raw op with an optimistic local edit (as a modified client could send).
    await ev(A, (uid) => {
      const isl = window.__island, rec = isl.deploy.chests.find((q) => q.netUid === uid);
      rec.items[0] = { id: 'stone', count: 99 }; rec.items[1] = null; // optimistic local edit
      isl.multiplayer.client.op('chest:set', { uid, items: rec.items.map((s) => s ? { id: s.id, count: s.count } : null) });
    }, chestUid);
    await A.page.waitForFunction(() => { const r = window.__island.multiplayer.stats.lastContainerReject; return !!(r && r.op === 'chest:set'); }, { timeout: 4000 }).catch(() => {});
    await sleep(350);
    const wallRejectA = await readA(), wallRejectB = await readB(uids);
    check('a forged/raw chest:set from behind the solid north wall is refused by the server: container:rejected (occluded, blocker wall); the optimistic local edit is rolled back to {wood:17}, the observer and authoritative room stay {wood:17}',
      wallRejectA.lastReject && wallRejectA.lastReject.op === 'chest:set' && wallRejectA.lastReject.reason === 'occluded' && wallRejectA.lastReject.blocker === 'wall' &&
      wallRejectA.chestItems.length === 1 && wallRejectA.chestItems[0].id === 'wood' && wallRejectA.chestItems[0].count === 17 &&
      wallRejectB.chestItems.length === 1 && wallRejectB.chestItems[0].id === 'wood' && wallRejectB.chestItems[0].count === 17 &&
      wallRejectA.feedback.some((t) => /Container access denied: no clear line of sight/.test(t)),
      { reject: wallRejectA.lastReject, chestA: wallRejectA.chestItems, chestB: wallRejectB.chestItems, feedback: wallRejectA.feedback });

    // ---------- closed south door also blocks (occluded/closed_door) ----------
    await warp(A, sx, sz + 2.55);
    await control(A);
    await aimAt(A, sx, base + 0.5, sz - 0.9);
    const doorAim = await readA();
    check('outside the CLOSED south door, aiming at the chest inside: the crosshair is null (closed door leaf blocks) and the chest is not opened',
      doorAim.doorOpen === false && doorAim.chestUnder === null && doorAim.chestOpen === false && doorAim.openChestId === null,
      { doorOpen: doorAim.doorOpen, chestUnder: doorAim.chestUnder, chestOpen: doorAim.chestOpen });
    await ev(A, (uid) => {
      const isl = window.__island, rec = isl.deploy.chests.find((q) => q.netUid === uid);
      rec.items[0] = { id: 'stone', count: 55 }; // optimistic local edit
      isl.multiplayer.client.op('chest:set', { uid, items: rec.items.map((s) => s ? { id: s.id, count: s.count } : null) });
    }, chestUid);
    await A.page.waitForFunction(() => { const r = window.__island.multiplayer.stats.lastContainerReject; return !!(r && r.op === 'chest:set' && r.blocker === 'closed_door'); }, { timeout: 4000 }).catch(() => {});
    await sleep(320);
    const doorRejectA = await readA(), doorRejectB = await readB(uids);
    check('a raw chest:set through the closed south door is refused as occluded/closed_door, rolled back locally, and the observer still sees {wood:17}',
      doorRejectA.lastReject && doorRejectA.lastReject.op === 'chest:set' && doorRejectA.lastReject.reason === 'occluded' && doorRejectA.lastReject.blocker === 'closed_door' &&
      doorRejectA.chestItems.length === 1 && doorRejectA.chestItems[0].id === 'wood' && doorRejectA.chestItems[0].count === 17 &&
      doorRejectB.chestItems.length === 1 && doorRejectB.chestItems[0].id === 'wood' && doorRejectB.chestItems[0].count === 17,
      { reject: doorRejectA.lastReject, chestA: doorRejectA.chestItems, chestB: doorRejectB.chestItems });

    // ---------- the closed door itself still takes E; the OPEN doorway is passable ----------
    // Still aiming at the chest centre behind the closed door: E operates the
    // opaque door in front of the player (never the hidden chest), opening it.
    await A.page.keyboard.press('KeyE'); await sleep(950);
    await B.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return !!(d && d.open === true && d.openT === 1); }, { timeout: 5000 }).catch(() => {});
    const doorOpened = await readA();
    check('E while the closed door is in front opens that door (it never opens the chest behind it); the door opens on both clients',
      doorOpened.doorOpen === true && doorOpened.chestOpen === false && doorOpened.openChestId === null && (await readB(uids)).doorOpen === true,
      { doorOpen: doorOpened.doorOpen, chestOpen: doorOpened.chestOpen });
    await control(A);
    await aimAt(A, sx, base + 0.5, sz - 0.9);
    const openAim = await readA();
    await shot(A, 'world_chest_through_doorway.png');
    await A.page.keyboard.press('KeyE'); await sleep(420);
    const openAfterE = await readA();
    check('with the door OPEN, the real 1.5x2.1 doorway is passable to a player: the chest resolves through the opening and E opens the chest from outside (the open door does not steal E); the door stays open',
      openAim.doorOpen === true && openAim.chestUnder === chestUid && openAfterE.chestOpen === true && openAfterE.openChestId === placed.chest.rec.id && openAfterE.doorOpen === true,
      { doorOpen: openAim.doorOpen, chestUnder: openAim.chestUnder, chestOpen: openAfterE.chestOpen });
    await ev(A, () => window.__island.deploy.closeChest(false)); await sleep(250);
    // close the door again with the real E path. Aim at the UPPER doorway
    // (above the chest): an accessible chest directly behind the open doorway
    // now wins E over the door, so aiming at the doorway centre would open the
    // chest; the upper doorway is the open door's virtual panel only.
    await control(A);
    await aimAt(A, sx, base + 1.9, sz + 1.5);
    await A.page.keyboard.press('KeyE'); await sleep(950);
    await B.page.waitForFunction(() => { const d = window.__island.deploy.placed.find((q) => q.type === 'door'); return !!(d && d.open === false && d.openT === 0); }, { timeout: 5000 }).catch(() => {});
    await control(A);
    await aimAt(A, sx, base + 0.5, sz - 0.9);
    const reclosed = await readA();
    check('closing the door seals the doorway again: the same aim no longer resolves the chest (closed_door) and the chest is closed',
      reclosed.doorOpen === false && reclosed.chestUnder === null && reclosed.chestOpen === false,
      { doorOpen: reclosed.doorOpen, chestUnder: reclosed.chestUnder, chestOpen: reclosed.chestOpen });

    // ---------- furnace: denied through the north wall ----------
    await warp(A, sx + 0.2, sz - 2.5);
    await control(A);
    await aimAt(A, sx + 0.85, base + 0.64, sz + 0.3);
    const fWallAim = await readA();
    await shot(A, 'world_furnace_through_wall.png');
    await A.page.keyboard.down('KeyE'); await sleep(70); await A.page.keyboard.up('KeyE'); await sleep(420);
    const fWallAfterE = await readA();
    check('outside the solid north wall, aiming at the furnace centre inside: furnaceUnderCrosshair() is null and a real E tap opens nothing (no furnace panel, no hold-E radial)',
      fWallAim.furnaceUnder === null && fWallAim.furnaceOpen === false && fWallAim.furnaceRadialOpen === false && fWallAfterE.furnaceOpen === false && fWallAfterE.openFurnaceId === null && fWallAfterE.furnaceRadialOpen === false,
      { furnaceUnder: fWallAim.furnaceUnder, open: fWallAim.furnaceOpen, radial: fWallAim.furnaceRadialOpen, afterE: { open: fWallAfterE.furnaceOpen, radial: fWallAfterE.furnaceRadialOpen } });
    // Raw furnace:set from behind the wall with a local optimistic edit.
    await ev(A, ({ uid, state }) => {
      const isl = window.__island, rec = isl.deploy.furnaces.find((q) => q.netUid === uid);
      rec.on = true; rec.fuel.count = 50; rec.fuel.id = 'wood'; // optimistic local edit
      isl.multiplayer.client.op('furnace:set', { uid, state, seq: 1 });
    }, { uid: furnaceUid, state: Object.assign({}, FRESH_FURNACE, { on: true, fuel: { id: 'wood', count: 50 } }) });
    await A.page.waitForFunction(() => { const r = window.__island.multiplayer.stats.lastContainerReject; return !!(r && r.op === 'furnace:set'); }, { timeout: 4000 }).catch(() => {});
    await sleep(350);
    const fWallRejectA = await readA(), fWallRejectB = await readB(uids);
    check('a forged/raw furnace:set from behind the solid north wall is refused (occluded, blocker wall); the optimistic local furnace edit is rolled back to off/0 wood and the observer stays off/0',
      fWallRejectA.lastReject && fWallRejectA.lastReject.op === 'furnace:set' && fWallRejectA.lastReject.reason === 'occluded' && fWallRejectA.lastReject.blocker === 'wall' &&
      fWallRejectA.furnace.on === false && fWallRejectA.furnace.fuel === 0 && fWallRejectB.furnace.on === false && fWallRejectB.furnace.fuel === 0,
      { reject: fWallRejectA.lastReject, furnaceA: fWallRejectA.furnace, furnaceB: fWallRejectB.furnace });

    // ---------- furnace: legitimate in-room flow ----------
    await warp(A, sx - 0.45, sz + 0.72);
    await ev(A, async () => { const isl = window.__island; isl.inventory.slots[23] = { id: 'wood', count: 17 }; renderSlots(); isl.multiplayer.syncLoadoutNow(true); await new Promise((r) => setTimeout(r, 220)); });
    await control(A);
    await aimAt(A, sx + 0.85, base + 0.64, sz + 0.3);
    const fInAim = await readA();
    await A.page.keyboard.down('KeyE'); await sleep(70); await A.page.keyboard.up('KeyE'); await sleep(420);
    const fOpened = await readA();
    check('in the room, aiming at the furnace resolves it; a real E tap opens the furnace sidebar UI (not the hold-E radial)',
      fInAim.furnaceUnder === furnaceUid && fOpened.furnaceOpen === true && fOpened.openFurnaceId === placed.furnace.rec.id && fOpened.furnaceRadialOpen === false,
      { furnaceUnder: fInAim.furnaceUnder, open: fOpened.furnaceOpen, openFurnaceId: fOpened.openFurnaceId, radial: fOpened.furnaceRadialOpen });
    const fdep = await ev(A, () => window.__island.deploy.deposit(23, 'fuel', 0));
    await sleep(500);
    const fAfterDep = await readA(), fAfterDepB = await readB(uids);
    check('legitimate in-room furnace edit: dragging 17 wood into the fuel slot is accepted by the server and the observer sees fuel 17',
      fdep === true && fAfterDep.furnace.fuel === 17 && fAfterDep.furnace.on === false && fAfterDepB.furnace.fuel === 17 && fAfterDep.openFurnaceId === placed.furnace.rec.id,
      { fdep, furnaceA: fAfterDep.furnace, furnaceB: fAfterDepB.furnace });
    const toggled = await ev(A, () => { const isl = window.__island; return isl.deploy.toggleFurnace(isl.deploy.furnaces.find((f) => f.netUid === window.__wi.furnaceUid)); });
    await sleep(600);
    const fOnA = await readA(), fOnB = await readB(uids);
    check('the furnace power toggle from the open in-room panel is accepted: on=true, fuel 17, replicated to the observer',
      toggled === true && fOnA.furnace.on === true && fOnA.furnace.fuel >= 16.5 && fOnB.furnace.on === true && fOnB.furnace.fuel >= 16.5,
      { toggled, furnaceA: fOnA.furnace, furnaceB: fOnB.furnace });
    await shot(A, 'world_furnace_in_room.png');

    // ---------- walking out of LOS closes the furnace panel; further write refused, burning stock preserved ----------
    await warp(A, sx + 0.2, sz - 2.5, 500);
    const fAutoClosed = await readA();
    const beforeState = { on: fAutoClosed.furnace.on, fuel: fAutoClosed.furnace.fuel };
    // Raw attempt to switch the burning furnace off / dump its fuel from outside.
    await ev(A, ({ uid, state }) => {
      const isl = window.__island, rec = isl.deploy.furnaces.find((q) => q.netUid === uid);
      rec.on = false; rec.fuel.count = 0; // optimistic local edit
      isl.multiplayer.client.op('furnace:set', { uid, state, seq: 2 });
    }, { uid: furnaceUid, state: Object.assign({}, FRESH_FURNACE, { on: false, fuel: { id: 'wood', count: 0 } }) });
    await A.page.waitForFunction(() => { const r = window.__island.multiplayer.stats.lastContainerReject; return !!(r && r.op === 'furnace:set' && r.blocker === 'wall'); }, { timeout: 4000 }).catch(() => {});
    await sleep(900);
    const fOutsideA = await readA(), fOutsideB = await readB(uids);
    check('walking behind the wall closes the open furnace panel; a raw furnace:set from outside is refused (occluded/wall), the optimistic off/0 edit is rolled back and the burning fuel stock survives on both clients',
      fAutoClosed.furnaceOpen === false && fAutoClosed.openFurnaceId === null && fAutoClosed.feedback.some((t) => /Lost line of sight to the container/.test(t)) &&
      beforeState.on === true && beforeState.fuel >= 16 && beforeState.fuel <= 17 &&
      fOutsideA.lastReject && fOutsideA.lastReject.op === 'furnace:set' && fOutsideA.lastReject.reason === 'occluded' && fOutsideA.lastReject.blocker === 'wall' &&
      fOutsideA.furnace.on === true && fOutsideA.furnace.fuel >= 15.5 && fOutsideA.furnace.fuel <= 17 && fOutsideB.furnace.on === true && fOutsideB.furnace.fuel >= 15.5 && fOutsideB.furnace.fuel <= 17 &&
      fOutsideA.lastReject.op && fOutsideA.feedback.some((t) => /Container access denied/.test(t)),
      { autoClosed: { open: fAutoClosed.furnaceOpen, feedback: fAutoClosed.feedback }, beforeState, reject: fOutsideA.lastReject, furnaceA: fOutsideA.furnace, furnaceB: fOutsideB.furnace });

    check('no page or console errors on either real client', A.errs.length === 0 && B.errs.length === 0, { A: A.errs.slice(0, 6), B: B.errs.slice(0, 6) });
  } catch (e) {
    console.error('FATAL', e);
    checks.push({ name: 'fatal', ok: false });
  }
  await browser.close();
  const passed = checks.filter((c) => c.ok).length;
  console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1;
})();
