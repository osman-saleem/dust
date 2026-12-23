'use strict';
// Task 4 persistent-world-state browser probe (self-contained).
//
// Run from the project root:   node dbg/persistence_browser.js
// Optional port override:       $env:DUST_PROBE_PORT='8158'; node dbg/persistence_browser.js
//
// The probe starts its OWN isolated Dust server on a non-default port with a
// fresh temporary DUST_STATE_FILE, so it never touches the shared 8021 server
// or the default .dust/state.json. It drives two real headless browser pages
// (Alice and Bob) through window.__island / real DOM clicks, stops the server
// with the real CLI signal path, restarts it, and checks the auto-reconnecting
// page, a full page reload, dead-player restoration + respawn, new placements
// after restore, and finally deletion of the state file (full dynamic wipe).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const puppeteer = require('./virtual_input.js');
const { grantLegacyKit } = require('./probe_kit');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = Number(process.env.DUST_PROBE_PORT || 8157);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dust-persistence-browser-'));
const STATE = path.join(TMP, 'state.json');
const WRAPPER = path.join(TMP, 'server-wrapper.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 1900); } catch (e) { return String(detail); } })()));
}
function readState() { return JSON.parse(fs.readFileSync(STATE, 'utf8')); }

// Run the real server.js CLI entry in a child process. Module.runMain with
// argv[1]=server.js makes require.main === module inside it, so its actual
// SIGINT/SIGTERM handlers and state-path env handling are exercised. A Windows
// child cannot be delivered a POSIX signal by child.kill(), so IPC messages
// call process.emit('SIGTERM') — the exact function the signal handler runs.
fs.writeFileSync(WRAPPER, [
  "'use strict';",
  "const path = require('path');",
  "const Module = require('module');",
  "process.argv = [process.execPath, path.join(process.env.DUST_ROOT, 'server.js'), String(process.env.PORT)];",
  "Module.runMain();",
  "process.on('message', (msg) => { if (msg === 'SIGINT' || msg === 'SIGTERM' || msg === 'SIGBREAK') process.emit(msg); });",
].join('\n'));

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [WRAPPER], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: { ...process.env, DUST_ROOT: ROOT, PORT: String(PORT), DUST_STATE_FILE: STATE,
        DUST_SAVE_INTERVAL_MS: '400', DUST_SAVE_DEBOUNCE_MS: '180' },
    });
    let out = '', err = '', ready = false;
    child.stdout.on('data', (d) => { out += d; if (!ready && out.includes('running at')) { ready = true; resolve(child); } });
    child.stderr.on('data', (d) => { err += d; });
    child.on('exit', (code, signal) => { if (!ready) reject(new Error('server exited early ' + code + '/' + signal + ': ' + out + ' ' + err)); });
    child.getOutput = () => out + err;
    setTimeout(() => { if (!ready) reject(new Error('server start timed out: ' + out + ' ' + err)); }, 12000);
  });
}
function stopServer(child, signal = 'SIGTERM') {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) { resolve({ code: child ? child.exitCode : null, signal: null }); return; }
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    child.once('exit', (code, sig) => finish({ code, signal: sig }));
    child.send(signal);
    setTimeout(() => { if (!done && child.exitCode === null) { try { child.kill('SIGKILL'); } catch (e) { /* ignore */ } finish({ code: child.exitCode, signal: 'timeout-kill' }); } }, 6000);
  });
}

(async () => {
  let server = null, browser = null;
  const pages = [];
  try {
    server = await startServer();
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const room = 'persistbr' + Date.now();
    async function open(name) {
      const page = await browser.newPage();
      await page.setViewport({ width: 1280, height: 720 });
      const errs = [];
      page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
      page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
      const entry = { page, errs, name };
      pages.push(entry);
      await page.goto(`http://localhost:${PORT}/index.html?room=${room}&name=${name}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await page.waitForFunction('window.__island && window.__island.multiplayer && window.__island.multiplayer.online === true', { timeout: 60000 });
      await sleep(350);
      return entry;
    }
    const front = async (page, ms = 220) => {
      await page.bringToFront();
      await page.waitForFunction(() => document.visibilityState === 'visible', { timeout: 1500 }).catch(() => {});
      await sleep(ms);
    };
    const ev = (entry, fn, arg) => entry.page.evaluate(fn, arg);

    const A = await open('Alice');
    await front(A.page, 350);
    const a0 = await ev(A, () => {
      const isl = window.__island, m = isl.multiplayer;
      document.getElementById('overlay').style.display = 'none';
      return { id: m.id, token: m.playerToken, stored: localStorage.getItem('dust.playerToken'), name: m.name, online: m.online,
        operator: m.operator === true,
        slots: isl.inventory.slots.map((s) => s ? s.id + 'x' + s.count : null), selected: isl.inventory.selected, vm: isl.vm,
        health: isl.vitals.health, pieces: isl.build.pieces.length };
    });
    // Base-game prerequisites: a fresh join's ONLY inventory is one Rock + one
    // Torch (hotbar 0/1 = indices 24/25, Rock selected). This run is a
    // persistence/reconnect probe, so after asserting that real starter kit we
    // restore the historical 20-stack kit as an EXPLICIT fixture for the rest of
    // the flow (build_plan, bow/arrows, tools, deployables) through the ordinary
    // client inventory + authoritative loadout sync.
    check('B1 a real page joins with a fresh server profile, stores the server-issued persistent token, is auto-operator over loopback and starts with EXACTLY the Rock+Torch starter kit (Rock selected)',
      a0.online === true && /^pt_[A-Za-z0-9_-]+$/.test(a0.token) && a0.stored === a0.token && a0.name === 'Alice' &&
      a0.operator === true && a0.pieces === 0 && a0.selected === 0 && a0.vm === 'rock' && a0.health === 100 &&
      a0.slots[24] === 'rockx1' && a0.slots[25] === 'torchx1' && a0.slots.filter(Boolean).length === 2 &&
      a0.slots[0] === null && a0.slots[3] === null && a0.slots[26] === null,
      a0);
    await grantLegacyKit(A.page);

    // Second page shares the browser's localStorage but gets its own tab-scoped token.
    const B = await open('Bob');
    await front(B.page, 250);
    const b0 = await ev(B, () => {
      const isl = window.__island, m = isl.multiplayer;
      document.getElementById('overlay').style.display = 'none';
      // Move Bob well away from Alice's arrow lane and out of the building site.
      isl.warp(isl.cabin.x + 17, isl.cabin.z + 3); isl.tick(0.001); m.syncNow();
      return { id: m.id, token: m.playerToken, session: sessionStorage.getItem('dust.playerToken.session'),
        local: localStorage.getItem('dust.playerToken'), name: m.name, operator: m.operator === true, opponents: m.remotePlayers.map((r) => r.name) };
    });
    check('B2 a second tab in the same browser gets its own session token and identity while localStorage keeps the first tab token; it is also a host-loopback operator',
      b0.id !== a0.id && b0.token !== a0.token && b0.session === b0.token && b0.local === a0.token && b0.name === 'Bob' && b0.operator === true && b0.opponents.includes('Alice'),
      { a: { id: a0.id, token: a0.token }, b: b0 });
    // Explicit legacy-kit fixture for Bob: he dies later and the probe expects a
    // substantial lootable backpack (the new starter kit is only 2 items).
    await grantLegacyKit(B.page);

    // ---------------- Author dynamic state as Alice (own records) ----------
    await front(A.page, 250);
    const created = await ev(A, async () => {
      const isl = window.__island, B = isl.build, D = isl.deploy, MP = isl.multiplayer, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      B.exitBuild();
      // Base-game prerequisites: structural placement is charged real Wood
      // (foundation 200 + floor 100 + doorway 100 + wall 200 = 600) and needs a
      // build_plan (supplied by the explicit legacy-kit fixture). Stage 1000
      // fixture Wood in a dedicated upper slot and sync the authoritative
      // profile before placing; the leftover slot is cleared after the build.
      isl.inventory.slots[23] = { id: 'wood', count: 1000 }; renderSlots(); MP.syncLoadoutNow(true); await sleep(250);
      const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
      const fl = f.ok ? B.placeAt('floor_sq', { type: 'floor_sq', fid: f.piece.id }) : { ok: false };
      // Wall pieces may anchor to the floor slab; fall back to the foundation if needed.
      let wd = fl.ok ? B.placeAt('wall_doorway', { type: 'wall_doorway', fid: fl.piece.id, e: 0 }) : { ok: false };
      if (!wd.ok) wd = B.placeAt('wall_doorway', { type: 'wall_doorway', fid: f.piece.id, e: 0 });
      let w = fl.ok ? B.placeAt('wall', { type: 'wall', fid: fl.piece.id, e: 1 }) : { ok: false };
      if (!w.ok) w = B.placeAt('wall', { type: 'wall', fid: f.piece.id, e: 1 });
      await sleep(120);
      // The four charged placements spent 600 of the 1000 fixture Wood; drop
      // the remaining fixture stack so the later addItem(wood,13)/addItem(stone,5)
      // land as the recorded woodSlot/stoneSlot stacks (13 and 5).
      isl.inventory.slots[23] = null; renderSlots();
      let door = null, furnace = null, chest = null;
      if (wd.ok && wd.piece && wd.piece.d && Array.isArray(wd.piece.d.mid)) {
        const d = wd.piece.d;
        door = placeDoor({ hostId: wd.piece.id, x: d.mid[0], z: d.mid[1], base: d.base, yaw: d.yaw });
      }
      if (door) {
        MP.publishLockPlace(door, 1);
        await sleep(200);
        MP.publishLockSetCode(door, '2468');
        await sleep(220);
      }
      if (fl.ok && fl.piece) {
        furnace = placeFurnace({ supportId: fl.piece.id, x: 0, z: 0, base: fl.piece.maxY, yaw: 0.35 });
        if (furnace) {
          furnace.fuel = { id: 'wood', count: 40 };
          furnace.ore = [{ id: 'metal_ore', count: 3 }, null];
          furnace.on = true;
          D.tickFurnace(furnace, 6);
          await sleep(150);
        }
        // A large chest with dynamic contents stored in its deployable state.
        chest = placeChest({ type: 'chest', hostId: fl.piece.id, supportId: fl.piece.id, x: 1.05, z: 1.05, base: fl.piece.maxY, yaw: 0.3 });
        if (chest) {
          chest.items[0] = { id: 'stone', count: 12 };
          chest.items[1] = { id: 'wood', count: 77 };
          chest.items[47] = { id: '9mm_bullets', count: 128 };
          MP.publishChest(chest);
          await sleep(180);
        }
      }
      // Tree + resource damage directly on the authoritative server path.
      const tr = isl.trees.find((t) => t && t.state === 'alive' && Number.isFinite(t.netIndex));
      for (let i = 0; i < 3; i++) MP.client.op('tree:hit', { i: tr.netIndex, fallDir: [1, 0] });
      const res = isl.resourceNodes.find((n) => n.alive && n.id);
      for (let i = 0; i < 2; i++) MP.client.op('resource:hit', { id: res.id });
      // Resting dropped stack owned by Alice.
      const dp = spawnDroppedStack('stone', 7, isl.cabin.x + 5, isl.cabin.z + 1, groundAt(isl.cabin.x + 5, isl.cabin.z + 1));
      // An arrow that sticks into the ground (launch + client world-contact report).
      const mid = MP.id, arrowUid = mid + ':a901', arrowDropUid = mid + ':d901';
      MP.client.op('arrow:launch', { uid: arrowUid, dropUid: arrowDropUid });
      await sleep(180);
      const ap = [isl.player.pos.x + 1.1, isl.player.pos.y + 1.35, isl.player.pos.z - 1.1];
      MP.client.op('arrow:stick', { uid: arrowUid, dropUid: arrowDropUid, rec: { uid: arrowDropUid, id: 'arrow', count: 1, pos: ap, quat: [0, 0, 0, 1],
        sleeping: true, stuck: true, arrow: true, supportKind: 'terrain', supportPoint: ap } });
      await sleep(220);
      // Inventory / hotbar / gun magazines / bow chamber / vitals / pose / chat / clock.
      const woodSlot = isl.addItem('wood', 13); const stoneSlot = isl.addItem('stone', 5);
      isl.inventory.slots[27].count = 33; // hotbar 4: arrows 40 -> 33
      GUN.magazines.rifle = 7; GUN.magazines.uzi = 21; BOW.chambered = 1;
      isl.damagePlayer(18, 'persistence-probe');
      isl.warp(isl.cabin.x + 6, isl.cabin.z + 6); isl.tick(0.001);
      isl.setYaw(0.7); isl.setPitch(0.13);
      isl.inventory.selectHotbar(4); // pickaxe
      MP.setClock(0.4123);
      MP.sendChat('persisted chat before restart');
      MP.syncLoadoutNow(true); MP.syncNow();
      await sleep(150);
      // One arrow still in flight at shutdown (launched with the synced pose);
      // it must come back through the snapshot and be simulated by the room.
      const flyingUid = mid + ':a902', flyingDropUid = mid + ':d902';
      MP.client.op('arrow:launch', { uid: flyingUid, dropUid: flyingDropUid });
      await sleep(250);
      return {
        ok: { f: f.ok, fl: fl.ok, wd: wd.ok, w: w.ok, door: !!door, furnace: !!furnace, chest: !!chest },
        chest: chest ? { uid: chest.netUid, type: chest.type, items: chest.items.map((s) => s ? s.id + 'x' + s.count : null), owner: chest.netOwner } : null,
        pieceTypes: B.pieces.map((p) => p.type), pieceUids: B.pieces.map((p) => p.netUid),
        door: door ? { uid: door.netUid, locked: !!(door.lock && door.lock.locked), code: door.lock && door.lock.code, hasModel: !!door.lockModel, lockSide: door.lock && door.lock.side } : null,
        furnace: furnace ? { uid: furnace.netUid, on: furnace.on, fuel: furnace.fuel.count, ore: furnace.ore[0] && furnace.ore[0].count,
          output: furnace.output.map((s) => s ? s.id + 'x' + s.count : null), smelt: { ...furnace.smeltProgress }, produced: furnace.produced.metal || 0 } : null,
        tree: { i: tr.netIndex, health: tr.health }, resource: { id: res.id, health: res.health },
        dropUid: dp.netUid, arrowDropUid, arrowDropInList: isl.inventory.dropped.some((d) => d.netUid === arrowDropUid), flyingUid,
        woodSlot, stoneSlot,
        inv: isl.inventory.slots.map((s) => s ? { id: s.id, count: s.count } : null),
        selected: isl.inventory.selected, vm: isl.vm, mags: { rifle: GUN.magazines.rifle, uzi: GUN.magazines.uzi }, bow: BOW.chambered,
        health: isl.vitals.health, alive: isl.vitals.alive, pos: isl.player.pos.toArray(), yaw: isl.yaw,
      };
    });
    check('B3 the real page can author buildings, a locked door, a smelting furnace, tree/node damage, a resting drop, a stuck arrow, an in-flight arrow and a customized character',
      created.ok.f && created.ok.fl && created.ok.wd && created.ok.w && created.ok.door && created.ok.furnace && created.ok.chest &&
      !!created.chest.uid && created.chest.owner === a0.id && created.chest.type === 'chest' &&
      created.chest.items.length === 48 && created.chest.items[0] === 'stonex12' && created.chest.items[1] === 'woodx77' && created.chest.items[47] === '9mm_bulletsx128' &&
      created.pieceTypes.includes('foundation_sq') && created.pieceTypes.includes('floor_sq') && created.pieceTypes.includes('wall_doorway') &&
      created.door.locked === true && created.door.code === '2468' && created.door.lockSide === 1 && created.door.hasModel === true &&
      created.furnace.on === true && created.furnace.fuel < 40 && created.furnace.ore >= 1 && created.furnace.fuel > 20 &&
      created.tree.health === 17 && created.resource.health === 12 && !!created.dropUid && created.arrowDropInList === true &&
      created.woodSlot >= 9 && created.stoneSlot >= 9 && created.inv[created.woodSlot].id === 'wood' && created.inv[created.woodSlot].count === 13 &&
      created.inv[created.stoneSlot].id === 'stone' && created.inv[created.stoneSlot].count === 5 &&
      created.inv[27].count === 33 && created.selected === 4 && created.vm === 'pickaxe' && created.mags.rifle === 7 && created.mags.uzi === 21 &&
      created.bow === 1 && created.health === 82 && Math.abs(created.yaw - 0.7) < 0.05, created);

    // Bob dies for real (own enterDeath -> publishDeath), creating a persisted backpack; Alice sees it.
    await front(B.page, 250);
    await ev(B, () => { const isl = window.__island; isl.damagePlayer(500, 'persistence-probe'); return isl.vitals; });
    await sleep(350);
    await front(A.page, 250);
    const bagBefore = await ev(A, () => { const b = window.__island.backpacks.all[0]; return b ? { uid: b.uid, ownerName: b.ownerName, stacks: b.items.filter(Boolean).length, stone: (b.items.find((s) => s && s.id === 'stone') || {}).count || 0, total: b.items.reduce((n, s) => n + (s ? s.count : 0), 0) } : null; });
    check('B4 Bob dying through the real death flow publishes one shared backpack and Alice sees it before the restart',
      !!bagBefore && bagBefore.ownerName === 'Bob' && bagBefore.stacks > 5 && bagBefore.total > 100, bagBefore);

    // Wait for an automatic/debounced save to include everything, then graceful CLI SIGTERM save.
    await sleep(450);
    const signalExit = await stopServer(server, 'SIGTERM');
    server = null;
    const doc = readState();
    const sr = doc.rooms[room];
    const aliceSaved = sr.profiles.find((p) => p.token === a0.token), bobSaved = sr.profiles.find((p) => p.token === b0.token);
    check('B5 SIGTERM on the real server process exits 0 after a final save; the v3 state file holds all authored world and player state, the starter revision marker and the persisted operator flags (own profile + dead player\'s backpack)',
      signalExit.code === 0 && doc.format === 'dust-state' && doc.version === 3 && sr.starterKitRevision === 1 &&
      sr.builds.length === 4 && sr.deployables.length === 3 && sr.trees.length === 1 && sr.trees[0].health === 17 && sr.resources.length === 1 && sr.resources[0].health === 12 &&
      sr.drops.length === 2 && sr.drops.some((d) => d.uid === created.dropUid && d.id === 'stone' && d.count === 7) &&
      sr.drops.some((d) => d.uid === created.arrowDropUid && d.arrow === true && d.stuck === true) &&
      sr.arrows.some((a) => a.uid === created.flyingUid) && sr.backpacks.length === 1 && sr.backpacks[0].ownerName === 'Bob' &&
      sr.deployables.some((d) => d.type === 'door' && d.data.lock.locked === true && d.data.lock.code === '2468' && d.data.lock.side === 1) &&
      sr.deployables.some((d) => d.type === 'furnace' && d.state.on === true && d.state.fuel.count < 40 && d.state.ore[0].count >= 1) &&
      sr.deployables.some((d) => d.type === 'chest' && d.uid === created.chest.uid && Array.isArray(d.state.items) && d.state.items.length === 48 &&
        d.state.items[0].id === 'stone' && d.state.items[0].count === 12 && d.state.items[1].id === 'wood' && d.state.items[1].count === 77 &&
        d.state.items[47].id === '9mm_bullets' && d.state.items[47].count === 128) &&
      aliceSaved && aliceSaved.player.health === 82 && aliceSaved.player.name === 'Alice' && aliceSaved.selected === 4 &&
      aliceSaved.operator === true && bobSaved && bobSaved.operator === true &&
      aliceSaved.inventory[created.woodSlot].id === 'wood' && aliceSaved.inventory[created.woodSlot].count === 13 && aliceSaved.inventory[created.stoneSlot].count === 5 && aliceSaved.inventory[27].count === 33 &&
      aliceSaved.guns.magazines.rifle === 7 && aliceSaved.guns.magazines.uzi === 21 && aliceSaved.bow.chambered === 1 &&
      bobSaved && bobSaved.player.alive === false && bobSaved.player.health === 0 &&
      sr.chat.log.some((m) => m.text === 'persisted chat before restart') && sr.clock.timeOfDay >= 0.4123 && sr.clock.timeOfDay < 0.46,
      { exit: signalExit, counts: { builds: sr.builds.length, deploys: sr.deployables.length, trees: sr.trees.length, resources: sr.resources.length, drops: sr.drops.length, arrows: sr.arrows.length, backpacks: sr.backpacks.length },
        alice: aliceSaved && { health: aliceSaved.player.health, invWood: aliceSaved.inventory[created.woodSlot], inv27: aliceSaved.inventory[27], selected: aliceSaved.selected, guns: aliceSaved.guns, bow: aliceSaved.bow },
        bob: bobSaved && { alive: bobSaved.player.alive, health: bobSaved.player.health, inv: bobSaved.inventory }, clock: sr.clock });

    // ---------------- Restart: same pages auto-reconnect --------------------
    server = await startServer();
    await A.page.waitForFunction((oldId) => { const m = window.__island && window.__island.multiplayer; return m && m.online === true && m.id === oldId; }, { timeout: 30000 }, a0.id).catch(async () => {
      throw new Error('Alice did not auto-reconnect/restore: ' + JSON.stringify(await ev(A, () => ({ online: window.__island.multiplayer.online, id: window.__island.multiplayer.id, status: window.__island.multiplayer.status }))));
    });
    await sleep(650);
    const a1 = await ev(A, (created) => {
      const isl = window.__island, m = isl.multiplayer, B = isl.build, D = isl.deploy;
      return {
        id: m.id, token: m.playerToken, name: m.name, online: m.online,
        pieces: B.pieces.map((p) => ({ type: p.type, uid: p.netUid, owner: p.netOwner, children: p.group.children.length, inScene: !!p.group.parent })),
        deploys: D.placed.map((d) => ({ type: d.type, uid: d.netUid, owner: d.netOwner, hostExists: B.pieces.some((p) => p.id === d.hostId),
          open: d.open, lock: d.lock ? { locked: d.lock.locked, code: d.lock.code, side: d.lock.side, model: !!d.lockModel } : null,
          on: d.on, fuel: d.fuel && d.fuel.count, ore: d.ore && d.ore[0] && { id: d.ore[0].id, count: d.ore[0].count },
          output: d.output && d.output.map((s) => s ? s.id + 'x' + s.count : null), smelt: d.smeltProgress && { ...d.smeltProgress },
          items: Array.isArray(d.items) ? d.items.map((s) => s ? s.id + 'x' + s.count : null) : null, chestLid: !!d.lidPivot })),
        dropped: isl.inventory.dropped.map((d) => ({ id: d.id, count: d.count, uid: d.netUid, remote: !!d.remote, sleeping: !!d.sleeping, arrow: !!d.arrow, inScene: !!d.mesh.parent, x: d.mesh.position.x })),
        remoteArrows: m.remoteArrows.map((a) => a.uid),
        backpacks: isl.backpacks.all.map((b) => ({ uid: b.uid, ownerName: b.ownerName, stacks: b.items.filter(Boolean).length,
          stone: (b.items.find((s) => s && s.id === 'stone') || {}).count || 0, inScene: !!(b.model && b.model.parent) })),
        tree: { health: isl.trees[created.tree.i].health, state: isl.trees[created.tree.i].state },
        resource: { health: (isl.resourceNodes.find((n) => n.id === created.resource.id) || {}).health, alive: (isl.resourceNodes.find((n) => n.id === created.resource.id) || {}).alive },
        inv: isl.inventory.slots.map((s) => s ? { id: s.id, count: s.count } : null), selected: isl.inventory.selected, vm: isl.vm,
        mags: { rifle: GUN.magazines.rifle, uzi: GUN.magazines.uzi }, bow: BOW.chambered,
        health: isl.vitals.health, alive: isl.vitals.alive, pos: isl.player.pos.toArray(), yaw: isl.yaw, timeOfDay: isl.timeOfDay,
        chat: isl.chat.messages.map((x) => x.text),
        bob: (() => { const r = m.remotePlayers.find((p) => p.name === 'Bob'); return r ? { alive: r.alive, health: r.health } : null; })(),
      };
    }, created);
    const a1Door = a1.deploys.find((d) => d.type === 'door'), a1Furnace = a1.deploys.find((d) => d.type === 'furnace'), a1Chest = a1.deploys.find((d) => d.type === 'chest');
    const a1Drop = a1.dropped.find((d) => d.uid === created.dropUid), a1ArrowDrop = a1.dropped.find((d) => d.uid === created.arrowDropUid);
    check('B6 the already-open page auto-reconnects after restart with the same id/token/name and renders every restored building, locked door, furnace, tree/node health, drop and stuck arrow',
      a1.online === true && a1.id === a0.id && a1.token === a0.token && a1.name === 'Alice' &&
      a1.pieces.length === 4 && ['foundation_sq', 'floor_sq', 'wall_doorway', 'wall'].every((t) => a1.pieces.some((p) => p.type === t && p.uid && p.owner === a0.id && p.children > 0 && p.inScene)) &&
      a1.deploys.length === 3 && a1Door && a1Door.hostExists && a1Door.lock && a1Door.lock.locked === true && a1Door.lock.code === '2468' && a1Door.lock.side === 1 && a1Door.lock.model === true && a1Door.uid === created.door.uid &&
      a1Chest && a1Chest.uid === created.chest.uid && a1Chest.hostExists === true && a1Chest.chestLid === true && a1Chest.items &&
      a1Chest.items.length === 48 && a1Chest.items[0] === 'stonex12' && a1Chest.items[1] === 'woodx77' && a1Chest.items[47] === '9mm_bulletsx128' &&
      a1Furnace && a1Furnace.hostExists && a1Furnace.on === true && a1Furnace.fuel < created.furnace.fuel && a1Furnace.fuel > 15 &&
      (!a1Furnace.ore || a1Furnace.ore.id === 'metal_ore') && Array.isArray(a1Furnace.output) && a1Furnace.output.some((s) => s && s.startsWith('metalx')) && !!a1Furnace.smelt &&
      a1.tree.health === 17 && a1.resource.health === 12 && a1.resource.alive === true &&
      a1Drop && a1Drop.id === 'stone' && a1Drop.count === 7 && a1Drop.inScene && a1Drop.sleeping === true && a1Drop.remote === false &&
      a1ArrowDrop && a1ArrowDrop.id === 'arrow' && a1ArrowDrop.arrow === true && a1ArrowDrop.inScene && a1ArrowDrop.remote === false &&
      a1.remoteArrows.includes(created.flyingUid) && a1.backpacks.length === 1 && a1.backpacks[0].ownerName === 'Bob' && a1.backpacks[0].inScene === true,
      { a1: { ...a1, inv: undefined, chat: undefined }, door: created.door, furnace: created.furnace, dropUid: created.dropUid, arrowDropUid: created.arrowDropUid });

    check('B7 after restart the restored character has the exact saved inventory, selected hotbar slot/tool, gun magazines, chambered bow, position/yaw, health, chat and clock',
      a1.inv[0].id === 'ladder' && a1.inv[0].count === 5 && a1.inv[created.woodSlot].id === 'wood' && a1.inv[created.woodSlot].count === 13 &&
      a1.inv[created.stoneSlot].id === 'stone' && a1.inv[created.stoneSlot].count === 5 && a1.inv[27].count === 33 && a1.inv[24].id === 'axe' && a1.inv[29].id === 'door' &&
      a1.selected === 4 && a1.vm === 'pickaxe' && a1.mags.rifle === 7 && a1.mags.uzi === 21 && a1.bow === 1 &&
      a1.health === 82 && a1.alive === true && Math.abs(a1.pos[0] - created.pos[0]) < 0.05 && Math.abs(a1.pos[2] - created.pos[2]) < 0.05 &&
      Math.abs(a1.yaw - created.yaw) < 0.05 && Math.abs(a1.timeOfDay - sr.clock.timeOfDay) < 0.02 &&
      a1.chat.includes('persisted chat before restart') && a1.bob && a1.bob.alive === false,
      { inv: a1.inv, selected: a1.selected, vm: a1.vm, mags: a1.mags, bow: a1.bow, health: a1.health, pos: a1.pos, yaw: a1.yaw, timeOfDay: a1.timeOfDay, savedClock: sr.clock.timeOfDay, chat: a1.chat, bob: a1.bob });

    // Bob's page auto-reconnects dead: the death screen must come back from the saved dead profile.
    await B.page.waitForFunction((oldId) => { const m = window.__island && window.__island.multiplayer; return m && m.online === true && m.id === oldId; }, { timeout: 30000 }, b0.id);
    await sleep(450);
    const b1 = await ev(B, () => {
      const isl = window.__island, m = isl.multiplayer;
      return { online: m.online, id: m.id, token: m.playerToken, health: isl.vitals.health, alive: isl.vitals.alive,
        deadClass: document.body.classList.contains('player-dead'), deathOpen: document.getElementById('death-screen').classList.contains('open'),
        armor: isl.inventory.slots.map((s) => s ? s.id : null).filter(Boolean), bagCount: isl.backpacks.all.length };
    });
    check('B8 a dead player auto-reconnecting is restored as dead (0 health + death screen) with no duplicated inventory; the backpack remains lootable for Alice',
      b1.online === true && b1.id === b0.id && b1.token === b0.token && b1.health === 0 && b1.alive === false && b1.deadClass === true && b1.deathOpen === true &&
      b1.armor.length === 0 && b1.bagCount === 1, b1);

    // Real RESPAWN click on the restored death screen: fresh loadout + alive, synced to Alice; backpack survives.
    await front(B.page, 200);
    await puppeteer.clickSelector(B.page, '#respawn-btn');
    await sleep(550);
    const b2 = await ev(B, () => { const isl = window.__island; return { health: isl.vitals.health, alive: isl.vitals.alive, deadClass: document.body.classList.contains('player-dead'),
      vm: isl.vm,
      deathOpen: document.getElementById('death-screen').classList.contains('open'), slots: isl.inventory.slots.map((s) => s ? s.id + 'x' + s.count : null), selected: isl.inventory.selected }; });
    await front(A.page, 300);
    const a2Bob = await ev(A, () => { const r = window.__island.multiplayer.remotePlayers.find((p) => p.name === 'Bob'); return r ? { alive: r.alive, health: r.health } : null; });
    check('B9 clicking RESPAWN on the restored B page gives a fresh Rock+Torch character (Rock selected, old kit gone) synced to Alice, while Bob\'s saved backpack is still present',
      b2.health === 100 && b2.alive === true && b2.deadClass === false && b2.deathOpen === false && b2.selected === 0 &&
      b2.slots[24] === 'rockx1' && b2.slots[25] === 'torchx1' && b2.slots.filter(Boolean).length === 2 && b2.slots[0] === null && b2.slots[27] === null && b2.vm === 'rock' &&
      a2Bob && a2Bob.alive === true && a2Bob.health === 100, { b2, a2Bob });

    // Place one more building piece AFTER restore: own network ids must not collide with restored own nids.
    const newPiece = await ev(A, async (created) => {
      const isl = window.__island, B = isl.build, m = isl.multiplayer, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      // Base-game prerequisites: structural placement is charged 200 Wood and
      // needs a build_plan (present in the restored legacy-kit fixture). The
      // server consumes from the FIRST wood stack, so top up the existing
      // recorded wood stack (13 + 400) and sync it before placing: after the
      // 200-Wood charge the same slot holds 213, which B11 then verifies.
      const ws = isl.inventory.slots[created.woodSlot];
      if (ws && ws.id === 'wood') ws.count += 400;
      renderSlots(); m.syncLoadoutNow(true); await sleep(250);
      let r = null, used = null;
      for (const [x, z] of [[6, 0], [-6, 0], [0, 6], [0, -6]]) {
        r = B.placeAt('foundation_sq', { type: 'foundation_sq', x, z, yaw: 0 });
        if (r.ok) { used = [x, z]; break; }
      }
      await sleep(450);
      return { ok: !!(r && r.ok), reason: r && r.reason || null, used, id: r && r.piece && r.piece.id, uid: r && r.piece && r.piece.netUid, count: B.pieces.length,
        types: B.pieces.map((p) => p.type), uidList: B.pieces.map((p) => p.netUid) };
    }, created);
    check('B10 a new building placed after restore gets a fresh non-colliding id/uid, replicates and stays in the world (no collision with restored own records)',
      newPiece.ok === true && newPiece.count === 5 && newPiece.uid === a0.id + ':b' + newPiece.id && new Set(newPiece.uidList).size === 5, newPiece);

    // Real full page reload (new client state, same token in storage) must restore again, including the new building.
    await A.page.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
    await A.page.waitForFunction('window.__island && window.__island.multiplayer && window.__island.multiplayer.online === true', { timeout: 60000 });
    await sleep(700);
    const a3 = await ev(A, (created) => {
      const isl = window.__island, m = isl.multiplayer;
      return { online: m.online, id: m.id, token: m.playerToken, name: m.name, stored: localStorage.getItem('dust.playerToken'),
        pieces: isl.build.pieces.map((p) => ({ type: p.type, uid: p.netUid, owner: p.netOwner })),
        deploys: isl.deploy.placed.map((d) => ({ type: d.type, uid: d.netUid, lock: d.lock && { locked: d.lock.locked, code: d.lock.code },
          items: Array.isArray(d.items) ? d.items.map((s) => s ? s.id + 'x' + s.count : null) : null })),
        dropped: isl.inventory.dropped.map((d) => ({ id: d.id, count: d.count, uid: d.netUid, remote: !!d.remote, arrow: !!d.arrow })),
        remoteArrows: m.remoteArrows.map((a) => a.uid), backpacks: isl.backpacks.all.length,
        inv: isl.inventory.slots.map((s) => s ? { id: s.id, count: s.count } : null), selected: isl.inventory.selected, vm: isl.vm,
        mags: { rifle: GUN.magazines.rifle, uzi: GUN.magazines.uzi }, bow: BOW.chambered, health: isl.vitals.health, pos: isl.player.pos.toArray(), yaw: isl.yaw,
        timeOfDay: isl.timeOfDay, treeHealth: isl.trees[created.tree.i].health, chat: isl.chat.messages.map((x) => x.text) };
    }, created);
    check('B11 a full page reload reconnects with the stored token and restores everything again, including the post-restore building, locked door, backpack, drops, in-flight arrow and character',
      a3.online === true && a3.id === a0.id && a3.token === a0.token && a3.stored === a0.token && a3.name === 'Alice' &&
      a3.pieces.length === 5 && a3.pieces.some((p) => p.type === 'foundation_sq' && p.uid === newPiece.uid) &&
      a3.deploys.length === 3 && a3.deploys.some((d) => d.lock && d.lock.locked === true && d.lock.code === '2468') &&
      a3.deploys.some((d) => d.type === 'chest' && d.uid === created.chest.uid && Array.isArray(d.items) && d.items.length === 48 &&
        d.items[0] === 'stonex12' && d.items[1] === 'woodx77' && d.items[47] === '9mm_bulletsx128') &&
      a3.dropped.some((d) => d.uid === created.dropUid && d.count === 7 && d.remote === false) &&
      a3.dropped.some((d) => d.uid === created.arrowDropUid && d.arrow === true) &&
      a3.remoteArrows.includes(created.flyingUid) && a3.backpacks === 1 &&
      a3.inv[created.woodSlot].id === 'wood' && a3.inv[created.woodSlot].count === 213 && a3.inv[created.stoneSlot].count === 5 && a3.inv[27].count === 33 &&
      a3.selected === 4 && a3.vm === 'pickaxe' && a3.mags.rifle === 7 && a3.mags.uzi === 21 && a3.bow === 1 &&
      a3.health === 82 && Math.abs(a3.pos[0] - created.pos[0]) < 0.05 && Math.abs(a3.pos[2] - created.pos[2]) < 0.05 &&
      Math.abs(a3.yaw - created.yaw) < 0.05 && Math.abs(a3.timeOfDay - sr.clock.timeOfDay) < 0.04 && a3.treeHealth === 17 &&
      a3.chat.includes('persisted chat before restart'), { a3: { ...a3, inv: undefined, chat: undefined, pieces: a3.pieces } });

    // ---------------- Delete the state file: everything tracked resets -----
    const preWipeId = a3.id;
    await stopServer(server, 'SIGTERM');
    server = null;
    fs.unlinkSync(STATE);
    server = await startServer();
    // No page reload: the same open pages auto-reconnect into a fresh world.
    await A.page.waitForFunction((oldId) => { const m = window.__island && window.__island.multiplayer; return m && m.online === true && m.id !== oldId; }, { timeout: 30000 }, preWipeId);
    await sleep(700);
    const a4 = await ev(A, (created) => {
      const isl = window.__island, m = isl.multiplayer;
      return { online: m.online, id: m.id, token: m.playerToken, name: m.name, pieces: isl.build.pieces.length, deploys: isl.deploy.placed.length,
        dropped: isl.inventory.dropped.length, backpacks: isl.backpacks.all.length, arrows: m.remoteArrows.length,
        inv: isl.inventory.slots.map((s) => s ? s.id + 'x' + s.count : null), selected: isl.inventory.selected, vm: isl.vm,
        mags: { rifle: GUN.magazines.rifle, uzi: GUN.magazines.uzi }, bow: BOW.chambered, health: isl.vitals.health, alive: isl.vitals.alive,
        deadClass: document.body.classList.contains('player-dead'), pos: isl.player.pos.toArray(), yaw: isl.yaw,
        treeHealth: isl.trees[created.tree.i].health, treeState: isl.trees[created.tree.i].state, chat: isl.chat.messages.length, timeOfDay: isl.timeOfDay };
    }, created);
    check('B12 deleting the state file and restarting wipes every tracked dynamic thing even in the still-open auto-reconnecting page: no buildings/deployables/drops/backpacks/arrows/tree damage, fresh Rock+Torch starter inventory (Rock selected), guns/bow, health, position and fresh identity/clock',
      a4.online === true && a4.id !== preWipeId && a4.name === 'Alice' && a4.pieces === 0 && a4.deploys === 0 && a4.dropped === 0 && a4.backpacks === 0 &&
      a4.arrows === 0 && a4.selected === 0 && a4.vm === 'rock' && a4.mags.rifle === 16 && a4.mags.uzi === 30 && a4.bow === 0 &&
      a4.health === 100 && a4.alive === true && a4.deadClass === false && a4.inv[created.woodSlot] === null && a4.inv[created.stoneSlot] === null &&
      a4.inv[7] === null && a4.inv[8] === null && a4.inv[0] === null && a4.inv[22] === null &&
      a4.inv[24] === 'rockx1' && a4.inv[25] === 'torchx1' && a4.inv.filter(Boolean).length === 2 && a4.treeHealth === 20 && a4.treeState === 'alive' &&
      a4.chat === 0 && a4.timeOfDay < 0.45 && Math.hypot(a4.pos[0] - created.pos[0], a4.pos[2] - created.pos[2]) > 20,
      a4);

    // Reloading once more in the wiped world uses the newly-issued identity (still fresh) and produces no errors.
    await A.page.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
    await A.page.waitForFunction('window.__island && window.__island.multiplayer && window.__island.multiplayer.online === true', { timeout: 60000 });
    await sleep(500);
    const a5 = await ev(A, () => ({ id: window.__island.multiplayer.id, token: window.__island.multiplayer.playerToken,
      pieces: window.__island.build.pieces.length, inv24: window.__island.inventory.slots[24], inv25: window.__island.inventory.slots[25], inv7: window.__island.inventory.slots[7],
      count: window.__island.inventory.slots.filter(Boolean).length, vm: window.__island.vm, selected: window.__island.inventory.selected,
      health: window.__island.vitals.health, stored: localStorage.getItem('dust.playerToken') }));
    const errors = pages.flatMap((p) => p.errs.map((e) => p.name + ': ' + e));
    check('B13 the freshly reset world persists as a new clean profile across reload and the whole browser run logged zero console/page errors',
      a5.pieces === 0 && a5.inv24 && a5.inv24.id === 'rock' && a5.inv24.count === 1 && a5.inv25 && a5.inv25.id === 'torch' && a5.inv25.count === 1 && a5.inv7 === null && a5.count === 2 &&
      a5.vm === 'rock' && a5.selected === 0 && a5.health === 100 && a5.token === a4.token && a5.stored === a4.token && errors.length === 0,
      { a5, a4Token: a4.token, a4Id: a4.id, errors: errors.slice(0, 8) });

    await stopServer(server, 'SIGTERM');
    server = null;
  } finally {
    if (server) { try { await stopServer(server, 'SIGTERM'); } catch (e) { /* ignore */ } }
    await browser.close().catch(() => {});
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
  const failed = checks.filter((c) => !c.ok).length;
  console.log((failed === 0 ? 'ALL PASS ' : failed + ' FAILURES ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
