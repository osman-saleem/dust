// Task 57 probe: chest + small chest as deployable storage items, plus free
// placement / R rotation / collision-aware validity for chests AND furnaces.
// Run: SHOT=1 BASE_URL=http://localhost:8097 node dbg/task57_chests_free_deployables.js
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const ROOT = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, t = 0.02) => typeof a === 'number' && typeof b === 'number' && Number.isFinite(a) && Math.abs(a - b) <= t;
const sinCosDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
function rectNear(a, b) { return !!a && !!b && ['left', 'right', 'top', 'bottom', 'width', 'height'].every((k) => near(a[k], b[k], 0.02)); }
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 1700); } catch (e) { return String(detail); } })() : '')); };
  const iconB64 = {}, iconFile = {};
  for (const id of ['chest', 'small_chest']) {
    const buf = fs.readFileSync(path.join(ROOT, 'icons', id + '.png'));
    iconB64[id] = buf.toString('base64'); iconFile[id] = buf;
  }
  check('Chest and Small Chest have distinct tracked 256x256 RGBA model-render PNGs under icons/', ['chest', 'small_chest'].every((id) => iconFile[id].slice(0, 8).toString('hex') === '89504e470d0a1a0a' && iconFile[id].readUInt32BE(16) === 256 && iconFile[id].readUInt32BE(20) === 256 && iconFile[id][24] === 8 && iconFile[id][25] === 6) && !iconFile.chest.equals(iconFile.small_chest), { chest: iconFile.chest.length, small: iconFile.small_chest.length, sha: [crypto.createHash('sha256').update(iconFile.chest).digest('hex').slice(0, 10), crypto.createHash('sha256').update(iconFile.small_chest).digest('hex').slice(0, 10)] });

  // ---- deterministic server unit: fixed-slot state record + sanitizer ------
  const { Room } = require('../server.js');
  const room = new Room('probe57-unit');
  const umsgs = [];
  const mkClient = (id) => ({ id, name: id, color: '#9dd8ff', player: { id, name: id, color: '#9dd8ff', ready: false }, send: (o) => { (id === 'u1' ? umsgs : umsgs).push(o); } });
  const u1 = mkClient('u1'); room.join(u1);
  // chest:set is authorised by real reach + line of sight: this fixture writer
  // stands beside u1:e1 (1.25, -2.5, base 3) on the open test ground.
  u1.player.x = 0; u1.player.y = 3; u1.player.z = -0.9; u1.player.alive = true; u1.player.health = 100;
  const junk = Array.from({ length: 60 }, () => null);
  junk[0] = { id: 'wood', count: 99999 }; junk[1] = { id: 'bogus_item', count: 5 }; junk[2] = { id: 'rifle', count: 3 };
  junk[3] = { id: 'stone', count: 2.9 }; junk[4] = { id: 'axe', count: -4 }; junk[55] = { id: 'wood', count: 5 };
  room.handleOp(u1, { op: 'deploy:add', nid: 1, type: 'chest', data: { hostNid: 7, x: 1.25, z: -2.5, base: 3, yaw: 1.5, evil: 'no' }, state: { items: junk } });
  room.handleOp(u1, { op: 'deploy:add', nid: 2, type: 'small_chest', data: { hostNid: 7, x: 0, z: 0, base: 3, yaw: 0 }, state: { items: Array.from({ length: 48 }, () => ({ id: 'stone', count: 1 })) } });
  room.handleOp(u1, { op: 'deploy:add', nid: 3, type: 'mystery_box', data: {} });
  const rec = room.world.deployables.get('u1:e1'), recSmall = room.world.deployables.get('u1:e2');
  const initialItems = rec ? rec.state.items.map((s) => s ? { ...s } : null) : null;
  const initialData = rec ? { ...rec.data } : null;
  const u2 = mkClient('u2'); room.join(u2);
  const welcome = umsgs.find((m) => m.t === 'welcome' && Array.isArray(m.snapshot.deployables) && m.snapshot.deployables.some((d) => d.uid === 'u1:e1'));
  const snapRec = welcome && welcome.snapshot.deployables.find((d) => d.uid === 'u1:e1');
  const snapBefore = JSON.stringify(snapRec && snapRec.state);
  if (snapRec) snapRec.state.items[0].count = 1;
  const snapshotIsClone = JSON.stringify({ items: initialItems }) === snapBefore && rec.state.items[0].count === 1000;
  room.handleOp(u1, { op: 'chest:set', uid: 'u1:e1', items: [{ id: 'wood', count: 777.7 }, { id: 'nope', count: 9 }, null, { id: '9mm_bullets', count: 500 } ] });
  const sanitized2 = rec.state.items;
  const broadcast = umsgs.filter((m) => m.t === 'chest:set' && m.uid === 'u1:e1').pop();
  const serverOk = !!rec && !!recSmall && rec.type === 'chest' && initialItems.length === 48 && recSmall.state.items.length === 18 && initialItems[0].id === 'wood' && initialItems[0].count === 1000 && initialItems[1] === null && initialItems[2].id === 'rifle' && initialItems[2].count === 1 && initialItems[3].id === 'stone' && initialItems[3].count === 2 && initialItems[4] === null && initialItems.length === 48 && initialItems[55] == null && initialData.evil === undefined && initialData.hostNid === 7 && initialData.x === 1.25 && recSmall.state.items.every((s) => s && s.id === 'stone' && s.count === 1) && !room.world.deployables.has('u1:e3') && !!snapRec && snapRec.state.items.length === 48 && snapshotIsClone && sanitized2.length === 48 && sanitized2[0].id === 'wood' && sanitized2[0].count === 777 && sanitized2[1] === null && sanitized2[3].id === '9mm_bullets' && sanitized2[3].count === 128 && broadcast && broadcast.items.length === 48 && broadcast.items[0].count === 777;
  clearInterval(room.timer);
  check('server room keeps chest contents in a sanitized fixed-slot state record (48/18 slots), scopes deploy:add data, drops unknown ids/counts beyond stack caps and deep-clones snapshot/welcome state', serverOk, { initialData, initial: initialItems && initialItems.slice(0, 5), smallLen: recSmall && recSmall.state.items.length, snapshotIsClone, sanitized2: sanitized2 && sanitized2.slice(0, 4) });

  // ---- browser session ------------------------------------------------------
  const roomName = 'chestprobe_' + Date.now() + '_' + Math.floor(Math.random() * 1e4);
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  async function mk(name) {
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    const errs = []; page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    await page.goto(`${BASE}/index.html?room=${roomName}&name=${name}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.deploy && window.__island.multiplayer', { timeout: 60000 });
    await page.waitForFunction('window.__island.multiplayer.online === true', { timeout: 20000 });
    await sleep(700);
    return { page, errs, name };
  }
  const ev = (p, fn, arg) => p.page.evaluate(fn, arg);
  const front = async (p, ms = 120) => { await p.page.bringToFront(); await p.page.waitForFunction(() => document.visibilityState === 'visible', { timeout: 1500 }).catch(() => {}); await sleep(ms); };
  const A = await mk('Alice');
  await front(A, 200);
  await A.page.mouse.click(640, 360); await sleep(300);

  // ---- catalog, defaults, icon bytes, pixel cutout quality, config --------
  const init = await ev(A, async (iconB64) => {
    const I = __island, s = I.inventory.slots;
    const total = (arr, id) => arr.reduce((a, x) => a + (x && x.id === id ? x.count : 0), 0);
    const defs = I.inventory.defaults();
    const meta = (id) => { const it = I.items[id]; return { name: it.name, category: it.category, stack: it.stack, iconKind: it.iconKind, iconModel: it.iconModel, url: it.iconUrl }; };
    const pixels = {};
    for (const id of ['chest', 'small_chest']) {
      const img = new Image(); img.src = I.items[id].iconUrl; await img.decode();
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data; let visible = 0, minX = c.width, minY = c.height, maxX = -1, maxY = -1; const colors = new Set();
      for (let yy = 0; yy < c.height; yy++) for (let xx = 0; xx < c.width; xx++) { const i = (yy * c.width + xx) * 4, a = d[i + 3]; if (a > 16) { visible++; if (xx < minX) minX = xx; if (xx > maxX) maxX = xx; if (yy < minY) minY = yy; if (yy > maxY) maxY = yy; if (colors.size < 5000) colors.add((d[i] >> 3) + ',' + (d[i + 1] >> 3) + ',' + (d[i + 2] >> 3)); } }
      const alpha = (xx, yy) => d[(yy * c.width + xx) * 4 + 3];
      pixels[id] = { w: img.naturalWidth, h: img.naturalHeight, visible, colors: colors.size, bbox: [minX, minY, maxX, maxY], corners: [alpha(0, 0), alpha(255, 0), alpha(0, 255), alpha(255, 255)], hasAlpha: Array.from({ length: 400 }, (_, k) => d[((k * 37) % (256 * 256)) * 4 + 3]).some((a) => a > 0 && a < 255) };
    }
    const c = I.deploy.chestConfig, fc = I.deploy.furnaceConfig;
    return {
      chest: total(s, 'chest'), small: total(s, 'small_chest'), chestStacks: s.filter((x) => x && x.id === 'chest').length, smallStacks: s.filter((x) => x && x.id === 'small_chest').length,
      defsChest: total(defs, 'chest'), defsSmall: total(defs, 'small_chest'), defsLen: defs.length,
      selected: I.inventory.selected, vm: I.vm,
      starterItems: s.map((x) => x ? x.id + 'x' + x.count : null).filter(Boolean), defaultsItems: defs.map((x) => x ? x.id + 'x' + x.count : null).filter(Boolean),
      chestMeta: meta('chest'), smallMeta: meta('small_chest'),
      exactBytes: I.items.chest.iconUrl === 'data:image/png;base64,' + iconB64.chest && I.items.small_chest.iconUrl === 'data:image/png;base64,' + iconB64.small_chest,
      renderedIds: RENDERED_MODEL_ICON_IDS.slice(), pixels, config: c, fc: { freePlacement: fc.freePlacement, rotationStep: fc.rotationStep, shape: fc.shape, width: fc.width, colliderRadius: fc.colliderRadius },
    };
  }, iconB64);
  // Base-game handoff: fresh joins (and defaults()) are now EXACTLY Rock+Torch.
  // The chest/small-chest stacks this probe places are written as an explicit
  // inventory fixture in the "prepare inventory / hotbar" step below.
  check('fresh join inventory and defaults() are EXACTLY the Rock+Torch starter kit (Rock selected, nothing else); chest stacks are supplied by the explicit fixture below',
    JSON.stringify(init.starterItems) === JSON.stringify(['rockx1', 'torchx1']) && JSON.stringify(init.defaultsItems) === JSON.stringify(['rockx1', 'torchx1']) &&
    init.defsLen === 30 && init.selected === 0 && init.vm === 'rock',
    { starterItems: init.starterItems, defaultsItems: init.defaultsItems, selected: init.selected, vm: init.vm });
  check('Chest and Small Chest are deployable items whose catalog icons are the embedded model-render PNGs of icons/<id>.png (rendered-model)', init.chestMeta.name === 'Chest' && init.smallMeta.name === 'Small Chest' && init.chestMeta.category === 'deployable' && init.smallMeta.category === 'deployable' && init.chestMeta.stack === 1000 && init.smallMeta.stack === 1000 && init.chestMeta.iconKind === 'rendered-model' && init.smallMeta.iconKind === 'rendered-model' && init.chestMeta.iconModel === 'icons/chest.png' && init.smallMeta.iconModel === 'icons/small_chest.png' && init.exactBytes && init.renderedIds.includes('chest') && init.renderedIds.includes('small_chest') && init.renderedIds.length === 36 && init.renderedIds.includes('sleeping_bag') && init.renderedIds.includes('tool_cupboard') && init.renderedIds.includes('rock') && init.renderedIds.includes('torch') && init.renderedIds.includes('stone_axe') && init.renderedIds.includes('stone_pickaxe'), { chest: init.chestMeta && { name: init.chestMeta.name, kind: init.chestMeta.iconKind, model: init.chestMeta.iconModel }, small: init.smallMeta && { name: init.smallMeta.name, kind: init.smallMeta.iconKind, model: init.smallMeta.iconModel }, exactBytes: init.exactBytes, n: init.renderedIds.length });
  const pxOk = ['chest', 'small_chest'].every((id) => init.pixels[id].w === 256 && init.pixels[id].h === 256 && init.pixels[id].corners.every((a) => a === 0) && init.pixels[id].visible > 2500 && init.pixels[id].visible < 256 * 256 * 0.92 && init.pixels[id].colors > 24 && init.pixels[id].bbox[0] >= 4 && init.pixels[id].bbox[1] >= 4 && init.pixels[id].bbox[2] <= 251 && init.pixels[id].bbox[3] <= 251);
  check('both chest icons are real transparent 256x256 cutouts with substantial antialiased, colour-rich rendered model coverage', pxOk, init.pixels);
  const cfg = init.config, cc = cfg.chests;
  check('storage grids are exactly 6 wide x 8 tall (48) for Chest and 6 wide x 3 tall (18) for Small Chest; R rotates in 90-degree steps', cc.chest.cols === 6 && cc.chest.rows === 8 && cc.chest.slots === 48 && cc.small_chest.cols === 6 && cc.small_chest.rows === 3 && cc.small_chest.slots === 18 && near(cfg.rotationStep, Math.PI / 2, 1e-9) && cc.chest.width === 1.5 && cc.chest.depth === 0.84 && cc.chest.height === 0.84 && cc.small_chest.width === 1 && cc.small_chest.depth === 0.58 && cc.small_chest.height === 0.56, { chest: cc.chest, small: cc.small_chest, rotationStep: cfg.rotationStep });
  check('furnace keeps its 1.00 m round body while placement is now free (freePlacement, circle footprint, 90-degree R rotation, no lattice config)', init.fc.freePlacement === true && near(init.fc.rotationStep, Math.PI / 2, 1e-9) && init.fc.shape === 'circle' && init.fc.width === 1 && init.fc.colliderRadius === 0.46, init.fc);

  // ---- size reference arithmetic for a 1x1 room (3 m foundation + 0.25 m walls -> 2.75 m interior) ----
  const INTERIOR = 3 - 0.25, L = cc.chest.width, D = cc.chest.depth, SL = cc.small_chest.width, SD = cc.small_chest.depth;
  check('large chest reference geometry: long + rotated depth fit the 2.75 m interior with slack (not an exact fit), while two unrotated do not fit',
    L + D <= INTERIOR && (INTERIOR - (L + D)) >= 0.25 && (INTERIOR - (L + D)) <= 0.55 && 2 * L > INTERIOR,
    { interior: INTERIOR, sum: +(L + D).toFixed(3), slack: +(INTERIOR - L - D).toFixed(3), twoUnrotated: 2 * L });
  check('small chest reference geometry: two fit length-side along the back wall, two plus one rotated fit with slack, three unrotated do not fit',
    2 * SL <= INTERIOR && 2 * SL + SD <= INTERIOR - 0.1 && 3 * SL > INTERIOR,
    { interior: INTERIOR, two: 2 * SL, twoPlusRotated: +(2 * SL + SD).toFixed(3), slack: +(INTERIOR - 2 * SL - SD).toFixed(3), threeUnrotated: 3 * SL });

  // ---- build two walled 1x1 rooms (+ one open foundation) via the real build API ----
  const setup = await ev(A, async () => {
    const I = __island, B = I.build; B.exitBuild(); B.clearAll();
    // Base-game prerequisite: every structural placement below is charged Wood
    // and needs a build_plan in the authoritative profile. Seed a generous
    // fixture (the two 1x1 rooms + open foundation cost 2600; failed placement
    // candidates are removed without refund) and sync before placing.
    I.inventory.slots[22] = { id: 'build_plan', count: 1 };
    I.inventory.slots[23] = { id: 'wood', count: 20000 };
    renderSlots(); I.multiplayer.syncLoadoutNow(true);
    await new Promise((r) => setTimeout(r, 320));
    const p = I.player.pos, tried = [];
    const offsets = [];
    for (let r = 0; r <= 30; r += 5) for (const [ax, az] of [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]]) offsets.push([Math.round((p.x + ax * (r + 3)) / 3) * 3, Math.round((p.z + az * (r + 3)) / 3) * 3]);
    offsets.unshift([Math.round(p.x / 3) * 3, Math.round(p.z / 3) * 3]);
    const seen = new Set();
    const buildRoom = () => {
      for (const [x, z] of offsets) {
        if (seen.has(x + ',' + z)) continue; seen.add(x + ',' + z);
        const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x, z, yaw: 0 });
        if (!f.ok) { tried.push([x, z, 'foundation']); continue; }
        const walls = [], okWalls = [];
        for (const e of [0, 1, 2, 3]) { const w = B.placeAt('wall', { type: 'wall', fid: f.piece.id, e }); if (!w.ok) { tried.push([x, z, 'wall' + e]); break; } walls.push(w.piece); }
        if (walls.length === 4) return { x: f.piece.x, z: f.piece.z, top: f.piece.maxY, id: f.piece.id, walls: walls.map((w) => w.id) };
        for (const w of walls.slice().reverse()) B.removePieceById(w.id);
        B.removePieceById(f.piece.id);
      }
      return null;
    };
    const roomA = buildRoom(), roomB = buildRoom();
    let open = null;
    for (const [x, z] of offsets) {
      const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x, z, yaw: 0 });
      if (f.ok) { open = { x: f.piece.x, z: f.piece.z, top: f.piece.maxY, id: f.piece.id }; break; }
      tried.push([x, z, 'open']);
    }
    return { roomA, roomB, open, tried: tried.slice(0, 12), pieces: B.pieces.length };
  });
  check('built two real 1x1 rooms (foundation + four walls each) and an open foundation on clear terrain', !!setup.roomA && !!setup.roomB && !!setup.open && setup.roomA.walls.length === 4 && setup.roomB.walls.length === 4, setup);
  if (!setup.roomA || !setup.roomB || !setup.open) { await browser.close(); process.exit(1); }

  // ---- model + drop + viewmodel checks (dropped item placed far from the rooms) ----
  const model = await ev(A, ({ dpx, dpz }) => {
    const I = __island, T = THREE;
    const fresh = (kind) => {
      const b = buildChestModel(kind, {}); const root = b.root; root.updateMatrixWorld(true); const bb = new T.Box3().setFromObject(root); const sz = bb.getSize(new T.Vector3());
      let meshes = 0, tris = 0; root.traverse((o) => { if (o.isMesh) { meshes++; const g = o.geometry; tris += (g.index ? g.index.count : g.attributes.position.count) / 3; } });
      return { name: root.name, meshes, tris: Math.round(tris), size: sz.toArray(), minY: +bb.min.y.toFixed(4), user: { kind: root.userData.chestModel, type: root.userData.modelType, upright: root.userData.restUpright, w: root.userData.chestWidth, d: root.userData.chestDepth, h: root.userData.chestHeight }, lid: !!b.lidPivot && b.lidPivot.parent === root, lidChild: root.children.indexOf(b.lidPivot), lidChildren: b.lidPivot ? b.lidPivot.children.length : -1, childMeshes: b.meshes.length };
    };
    const c0 = fresh('chest'), s0 = fresh('small_chest');
    const itemC = buildItemMesh('chest'), itemS = buildItemMesh('small_chest');
    let itemMeshes = 0, itemSMeshes = 0; itemC.traverse((o) => { if (o.isMesh) itemMeshes++; }); itemS.traverse((o) => { if (o.isMesh) itemSMeshes++; });
    const g = I.groundAt(dpx, dpz);
    const dropC = I.deploy.spawnDroppedStack('chest', 1, dpx, dpz, g + 0.0, 0.7);
    const dropS = I.deploy.spawnDroppedStack('small_chest', 1, dpx + 2.0, dpz, I.groundAt(dpx + 2.0, dpz), 0.4);
    const dInfo = (rec, ground) => { rec.mesh.updateMatrixWorld(true); const bb = new T.Box3().setFromObject(rec.mesh); const sz = bb.getSize(new T.Vector3()); let n = 0, lid = null; rec.mesh.traverse((o) => { if (o.isMesh) n++; }); lid = rec.mesh.children.find((o) => o.name && o.name.endsWith('-lid')); return { id: rec.id, sleeping: rec.sleeping, name: rec.mesh.name, meshes: n, size: sz.toArray(), upright: rec.mesh.userData.restUpright === true, rotX: rec.mesh.rotation.x, rotY: rec.mesh.rotation.y, bottomGap: +(bb.min.y - ground).toFixed(4), lidChildren: lid ? lid.children.length : -1 }; };
    return { c0, s0, itemC: { name: itemC.name, meshes: itemMeshes, upright: itemC.userData.restUpright === true, kind: itemC.userData.chestModel }, itemS: { name: itemS.name, meshes: itemSMeshes, upright: itemS.userData.restUpright === true, kind: itemS.userData.chestModel }, dropC: dInfo(dropC, g), dropS: dInfo(dropS, I.groundAt(dpx + 2.0, dpz)) };
  }, { dpx: setup.open.x - 24, dpz: setup.open.z + 24 });
  const within = (v, target, tol = 0.06) => Math.abs(v - target) <= tol;
  check('procedural chest/small-chest world models match the design sizes, are multi-part with a hinged lid, and the dropped item is that exact same upright model',
    model.c0.user.kind === 'chest' && model.c0.user.type === 'wooden-chest' && model.c0.lid && model.c0.meshes >= 45 && within(model.c0.size[0], 1.5 + 0.09, 0.1) && within(model.c0.size[1], 0.84, 0.05) && within(model.c0.size[2], 0.84, 0.05) && model.s0.user.kind === 'small_chest' && model.s0.lid && model.s0.meshes >= 30 && within(model.s0.size[0], 1.0, 0.06) && within(model.s0.size[1], 0.56, 0.04) && within(model.s0.size[2], 0.58, 0.05) && model.itemC.name === 'chest-model' && model.itemC.meshes === model.c0.meshes && model.itemC.kind === 'chest' && model.itemS.name === 'small-chest-model' && model.itemS.meshes === model.s0.meshes && model.dropC.id === 'chest' && model.dropC.name === 'chest-model' && model.dropC.meshes === model.c0.meshes && model.dropC.upright && Math.abs(model.dropC.rotX) < 1e-6 && model.dropC.lidChildren === model.c0.lidChildren && model.dropC.lidChildren > 5 && near(model.dropC.bottomGap, 0, 0.02) && model.dropS.id === 'small_chest' && model.dropS.name === 'small-chest-model' && model.dropS.meshes === model.s0.meshes && model.dropS.upright && near(model.dropS.bottomGap, 0, 0.02),
    { large: model.c0, small: model.s0, itemC: model.itemC, itemS: model.itemS, dropC: model.dropC, dropS: model.dropS });

  // ---- prepare inventory / hotbar for placement and drags -----------------
  await ev(A, ({ roomA }) => {
    const I = __island, s = I.inventory.slots;
    s[7] = null; s[8] = null; // chest stacks move onto the hotbar for equipping
    s[24] = { id: 'chest', count: 3 }; s[25] = { id: 'small_chest', count: 3 }; s[26] = { id: 'bow', count: 1 }; s[27] = { id: 'arrow', count: 40 }; s[28] = { id: 'pickaxe', count: 1 }; s[29] = { id: 'door', count: 3 };
    s[9] = { id: 'wood', count: 500 }; s[10] = { id: 'stone', count: 50 }; s[11] = { id: 'metal_ore', count: 250 }; s[12] = { id: 'charcoal', count: 100 };
    s[13] = null; s[14] = { id: 'wood', count: 300 }; s[15] = { id: 'wood', count: 900 }; s[16] = null; s[17] = { id: 'axe', count: 1 }; s[18] = null; s[19] = null; s[20] = null; s[21] = null; s[22] = null; s[23] = null;
    I.warp(roomA.x + 0.05, roomA.z + 0.74);
    I.inventory.selectHotbar(0); renderSlots();
    document.getElementById('overlay').style.display = 'none';
  }, { roomA: setup.roomA });
  await sleep(450);
  await ev(A, () => { const I = __island; I.inventory.setLocked(true); I.deploy.update(0); });
  const startA = await ev(A, () => { const I = __island; return { pos: I.player.pos.toArray(), vm: I.vm, held: I.deploy.held(), q: I.deploy.rotationQuarter, roomX: 0, yaw: I.yaw, pitch: I.pitch }; });
  check('equipping the chest puts its world model in hand and the placement ghost on the room floor; player stands clear of the walls', startA.vm === 'chest' && startA.held === 'chest' && startA.q === 0 && await ev(A, ({ roomA }) => { const I = __island, p = I.player.pos; return Math.abs(p.x - roomA.x - 0.05) < 0.25 && Math.abs(p.z - roomA.z - 0.74) < 0.25 && Math.abs(p.y - roomA.top) < 0.05; }, { roomA: setup.roomA }), startA);
  // The original geometry-placement checks below intentionally aim from a
  // chosen bearing around each target. Player-facing previews depend on that
  // bearing, so use noclip to hold the scripted observer at those test points
  // without wall pushout. New player-facing behavior itself is covered by the
  // dedicated task73 probe; here facing=0 keeps the historical world-aligned
  // room-fit geometry assertions comparable.
  await ev(A, () => __island.commands.setNoclip(true));

  const aim = async (tx, ty, tz, faceYaw) => ev(A, async ({ tx, ty, tz, faceYaw }) => {
    const I = __island;
    if (faceYaw !== undefined) { const r = 2.15; I.warp(tx + Math.sin(faceYaw) * r, tz + Math.cos(faceYaw) * r); I.setYaw(faceYaw); I.player.vel.set(0, 0, 0); I.tick(0.001); }
    const e = I.camera.position, dx = tx - e.x, dy = ty - e.y, dz = tz - e.z;
    I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
    await new Promise((r) => setTimeout(r, 150)); I.deploy.update(0);
    const p = I.deploy.preview;
    return p ? { type: p.type, valid: p.valid, reason: p.reason || null, x: p.x, z: p.z, base: p.base, top: p.top, yaw: p.yaw, width: p.width, depth: p.depth, height: p.height, radius: p.radius || null, shape: p.shape, free: !!p.free, snapped: !!p.snapped, rotationQuarter: p.rotationQuarter, supportType: p.supportType, hostId: p.hostId, ghostVisible: I.deploy.ghostVisible, ghostKind: I.deploy.ghostKind } : null;
  }, { tx, ty, tz, faceYaw });
  const pressR = async () => { await A.page.keyboard.press('KeyR'); await sleep(150); await ev(A, () => __island.deploy.update(0)); };
  const place = async () => ev(A, () => { const I = __island; const b = { chests: I.deploy.chests.length, smalls: I.deploy.chests.filter((c) => c.type === 'small_chest').length, slot24: I.inventory.slots[24] && I.inventory.slots[24].count, slot25: I.inventory.slots[25] && I.inventory.slots[25].count, furnaces: I.deploy.furnaces.length }; const ok = I.deploy.place(); const a = { chests: I.deploy.chests.length, smalls: I.deploy.chests.filter((c) => c.type === 'small_chest').length, slot24: I.inventory.slots[24] && I.inventory.slots[24].count, slot25: I.inventory.slots[25] && I.inventory.slots[25].count, furnaces: I.deploy.furnaces.length }; const last = I.deploy.chests[I.deploy.chests.length - 1]; return { ok, before: b, after: a, rec: last && { id: last.id, type: last.type, x: last.x, z: last.z, base: last.base, yaw: last.yaw, width: last.width, depth: last.depth, height: last.height, slots: last.slots, cols: last.cols, rows: last.rows, itemCount: last.items.length, nonNull: last.items.filter(Boolean).length, supportType: last.supportType, hostId: last.hostId, colliderActive: last.colliderActive, inColliders: I.colliders.includes(last.collider), colliderY0: last.collider.y0, colliderY1: last.collider.y1 } }; });
  const RA = setup.roomA, topA = RA.top + 0.012;

  // ---- own-player collision before anything else is in the room -----------
  const selfBefore = await ev(A, async (RA) => { const I = __island; I.warp(RA.x, RA.z); I.setYaw(0); I.setPitch(-1.47); I.tick(0.001); await new Promise((r) => setTimeout(r, 160)); I.deploy.update(0); const p = I.deploy.preview; const n = I.deploy.chests.length, s = I.inventory.slots[24].count; const ok = I.deploy.place(); return { pv: p && { type: p.type, valid: p.valid, reason: p.reason, shape: p.shape, free: p.free }, ok, n, n2: I.deploy.chests.length, s, s2: I.inventory.slots[24].count }; }, { x: setup.roomA.x, z: setup.roomA.z });
  check('a chest aimed down at the placer\'s own body is invalid ("blocked by player") and cannot be placed or consumed', selfBefore.pv && selfBefore.pv.type === 'chest' && selfBefore.pv.valid === false && selfBefore.pv.reason === 'blocked by player' && selfBefore.ok === false && selfBefore.n2 === selfBefore.n && selfBefore.s2 === selfBefore.s, selfBefore);

  // ---- large chest 1 tucked into the left-back corner, length along the back wall ----
  const t1 = { x: RA.x - 0.625, z: RA.z - 0.945 };
  const pv1 = await aim(t1.x, topA, t1.z, 0);
  check('free aim previews a Chest at the exact aimed floor point: 1.50x0.84x0.84, supported by the foundation, no snapping, valid ghost', pv1 && pv1.type === 'chest' && pv1.valid === true && pv1.free === true && pv1.snapped === false && pv1.shape === 'box' && pv1.width === 1.5 && pv1.depth === 0.84 && pv1.height === 0.84 && pv1.supportType === 'foundation_sq' && pv1.hostId === RA.id && pv1.base === RA.top && pv1.rotationQuarter === 0 && near(pv1.yaw, 0, 1e-6) && Math.abs(pv1.x - t1.x) < 0.04 && Math.abs(pv1.z - t1.z) < 0.04 && pv1.ghostVisible && pv1.ghostKind === 'chest', pv1);
  const placed1 = await place();
  check('placing the first large chest consumes one Chest item and commits a 48-slot record at the free aim point with an active box collider', placed1.ok && placed1.before.chests === 0 && placed1.after.chests === 1 && placed1.after.slot24 === 2 && placed1.rec.type === 'chest' && placed1.rec.slots === 48 && placed1.rec.cols === 6 && placed1.rec.rows === 8 && placed1.rec.itemCount === 48 && placed1.rec.nonNull === 0 && placed1.rec.colliderActive && placed1.rec.inColliders && placed1.rec.hostId === RA.id && placed1.rec.supportType === 'foundation_sq' && Math.abs(placed1.rec.x - pv1.x) < 1e-9 && Math.abs(placed1.rec.z - pv1.z) < 1e-9 && placed1.rec.colliderY0 === RA.top && near(placed1.rec.colliderY1, RA.top + 0.84, 1e-6), placed1);
  const c1 = placed1.rec;

  // ---- R rotation on the still-equipped chest -----------------------------
  const yawA = await ev(A, () => { __island.deploy.update(0); const p = __island.deploy.preview; return p ? p.yaw : null; });
  const turns = [];
  for (let k = 1; k <= 4; k++) { await pressR(); turns.push(await ev(A, () => { const I = __island, p = I.deploy.preview; return { q: I.deploy.rotationQuarter, yaw: p && p.yaw, pvQ: p && p.rotationQuarter, ghostYaw: I.deploy.ghost && I.deploy.ghost.rotation.y }; })); }
  check('pressing R with the chest equipped turns the intended placement yaw +90° per press, cycles 4 quarter turns back to the start and rotates the ghost', yawA !== null && turns.map((t) => t.q).join(',') === '1,2,3,0' && turns.every((t) => t.pvQ === t.q) && Math.abs(sinCosDiff(turns[0].yaw, yawA) - Math.PI / 2) < 1e-3 && Math.abs(sinCosDiff(turns[1].yaw, turns[0].yaw) - Math.PI / 2) < 1e-3 && Math.abs(sinCosDiff(turns[2].yaw, turns[1].yaw) - Math.PI / 2) < 1e-3 && Math.abs(sinCosDiff(turns[3].yaw, turns[2].yaw) - Math.PI / 2) < 1e-3 && Math.abs(sinCosDiff(turns[3].yaw, yawA)) < 1e-3 && turns[0].ghostYaw !== undefined, { yawA, turns });

  // ---- second large chest, rotated 90 degrees, in the gap along the right wall ----
  const t2 = { x: RA.x + 0.945, z: RA.z - 0.625 };
  const pv2flat = await aim(t2.x, topA, t2.z, 0);
  const flatTry = await ev(A, () => { const I = __island; const n = I.deploy.chests.length, s = I.inventory.slots[24].count; const ok = I.deploy.place(); return { ok, n, n2: I.deploy.chests.length, s, s2: I.inventory.slots[24].count }; });
  check('an unrotated second chest aimed into the right-hand gap is rejected by collision/support validation and is not placed', pv2flat && pv2flat.type === 'chest' && pv2flat.valid === false && pv2flat.reason && flatTry.ok === false && flatTry.n2 === flatTry.n && flatTry.s2 === flatTry.s, { pv2flat, flatTry });
  await pressR();
  const pv2 = await aim(t2.x, topA, t2.z, 0);
  const placed2 = await place();
  const gap12 = (placed2.rec.x - placed2.rec.depth / 2) - (c1.x + c1.width / 2);
  const fitOk = placed2.ok && pv2 && pv2.valid && pv2.rotationQuarter === 1 && near(pv2.yaw, Math.PI / 2, 1e-6) && placed2.before.chests === 1 && placed2.after.chests === 2 && placed2.after.slot24 === 1 && placed2.rec.type === 'chest' && placed2.rec.yaw === pv2.yaw && Math.abs(placed2.rec.x - pv2.x) < 1e-9 && Math.abs(placed2.rec.z - pv2.z) < 1e-9 && gap12 > 0.25 && gap12 < 0.55 && (c1.x - c1.width / 2) >= RA.x - 1.375 - 0.02 && (placed2.rec.x + placed2.rec.depth / 2) <= RA.x + 1.375 + 0.02 && (placed2.rec.z - placed2.rec.width / 2) >= RA.z - 1.375 - 0.02;
  check('after R rotates it 90°, the second large chest fits beside the first in the same 1x1 room with a clear 0.25–0.55 m gap to the right wall (not an exact fit)', fitOk, { pv2, placed2, gap: +(gap12 || 0).toFixed(3) });
  const c2 = placed2.rec;
  if (process.env.SHOT) { await ev(A, async () => { const I = __island; I.setPitch(-0.55); await new Promise((r) => setTimeout(r, 250)); }); await A.page.screenshot({ path: path.join(__dirname, 'task57_large_chests_room.png') }); }

  // ---- wall collision: return rotation to 0 and aim just inside the front wall (fully on slab) ----
  await pressR(); await pressR(); await pressR(); // q 1 -> 0
  const qNow = await ev(A, () => __island.deploy.rotationQuarter);
  // Stand inside the room in front of the target so the camera can see the
  // floor; its bearing is straight -Z, and a 180° facing has the same
  // world-axis-aligned footprint as the original wall-clipping check.
  await ev(A, async (RA) => { const I = __island; I.warp(RA.x - 0.35, RA.z + 0.74); I.player.vel.set(0, 0, 0); I.tick(0.001); await new Promise((r) => setTimeout(r, 120)); }, RA);
  const wallPv = await aim(RA.x - 0.35, topA, RA.z + 1.03);
  const wallTry = await ev(A, () => { const I = __island; const n = I.deploy.chests.length, s = I.inventory.slots[24].count; const ok = I.deploy.place(); return { ok, n, n2: I.deploy.chests.length, s, s2: I.inventory.slots[24].count }; });
  check('a chest preview whose supported footprint would clip the front wall is invalid ("blocked") and cannot be placed', qNow === 0 && wallPv && wallPv.type === 'chest' && wallPv.valid === false && wallPv.reason === 'blocked' && wallTry.ok === false && wallTry.n2 === wallTry.n && wallTry.s2 === wallTry.s, { qNow, wallPv, wallTry });

  // ---- dropped items have no collision and are ignored by placement --------
  const O = setup.open, topO = O.top + 0.012;
  await ev(A, async ({ O }) => { const I = __island; I.warp(O.x + 1.0, O.z + 1.05); await new Promise((r) => setTimeout(r, 420)); I.inventory.setLocked(true); }, { O });
  const dropInfo = await ev(A, ({ O, tx, tz }) => {
    const I = __island; const before = I.colliders.length, nDrop = I.inventory.dropped.length;
    const rec = I.deploy.spawnDroppedStack('stone', 1, tx, tz, O.top, 0.4);
    return { before, after: I.colliders.length, nDrop, nDrop2: I.inventory.dropped.length, pos: [rec.mesh.position.x, rec.mesh.position.y, rec.mesh.position.z], id: rec.id, hasCollider: !!rec.collider };
  }, { O, tx: O.x - 0.40, tz: O.z - 0.30 });
  const pvDrop = await aim(O.x - 0.40, topO, O.z - 0.30, 0);
  const placedDrop = await place();
  check('a dropped item (no collider) under a chest footprint does not block placement: the preview is valid, the chest is placed and the drop stays', dropInfo.after === dropInfo.before && dropInfo.nDrop2 === dropInfo.nDrop + 1 && dropInfo.id === 'stone' && pvDrop && pvDrop.type === 'chest' && pvDrop.valid === true && placedDrop.ok === true && placedDrop.before.chests === 2 && placedDrop.after.chests === 3 && placedDrop.rec.type === 'chest' && placedDrop.rec.itemCount === 48 && Math.abs(placedDrop.rec.x - pvDrop.x) < 1e-9 && Math.abs(placedDrop.rec.z - pvDrop.z) < 1e-9, { dropInfo, pvDrop, placedDrop });
  const openChestRec = placedDrop.rec;

  // ---- small chests: two along the back wall, third only fits rotated ------
  const RB = setup.roomB;
  await ev(A, async ({ RB }) => { const I = __island; I.warp(RB.x + 0.05, RB.z + 0.74); await new Promise((r) => setTimeout(r, 450)); I.inventory.selectHotbar(1); I.inventory.setLocked(true); document.getElementById('overlay').style.display = 'none'; }, { RB });
  await sleep(250);
  const topB = RB.top + 0.012;
  const sT1 = { x: RB.x - 0.875, z: RB.z - 1.085 }, sT2 = { x: RB.x + 0.125, z: RB.z - 1.085 };
  const pvS1 = await aim(sT1.x, topB, sT1.z, 0);
  const ps1 = await place();
  const pvS2 = await aim(sT2.x, topB, sT2.z, 0);
  const ps2 = await place();
  const backWallB = RB.z - 1.375;
  const s1 = ps1.rec, s2 = ps2.rec;
  check('two Small Chests placed unrotated sit length-side along the back wall: each is 1.00x0.58x0.56, 18 slots, and together they fit in the 1x1 room',
    pvS1 && pvS1.valid && pvS1.type === 'small_chest' && pvS1.rotationQuarter === 0 && near(pvS1.yaw, 0, 1e-6) && ps1.ok && s1.type === 'small_chest' && s1.slots === 18 && s1.cols === 6 && s1.rows === 3 && s1.width === 1 && s1.depth === 0.58 && s1.height === 0.56 && ps1.after.slot25 === 2 && ps1.after.smalls === 1 && pvS2 && pvS2.valid && pvS2.type === 'small_chest' && ps2.ok && ps2.after.slot25 === 1 && ps2.after.smalls === 2 && near(s1.z - s1.depth / 2, backWallB, 0.035) && near(s2.z - s2.depth / 2, backWallB, 0.035) && Math.abs((s1.x + s1.width / 2) - (s2.x - s2.width / 2)) <= 0.04 && (s1.x - s1.width / 2) >= RB.x - 1.375 - 0.02 && (s2.x - RB.x) + s2.width / 2 <= 0.65 && (s2.x - RB.x) + s2.width / 2 >= 0.59, { pvS1, ps1, pvS2, ps2, backWallB });
  const t3flat = { x: RB.x + 0.98, z: RB.z - 1.085 };
  const pvS3flat = await aim(t3flat.x, topB, t3flat.z, 0);
  const s3flatTry = await ev(A, () => { const I = __island; const n = I.deploy.chests.length, s = I.inventory.slots[25].count; const ok = I.deploy.place(); return { ok, n, n2: I.deploy.chests.length, s, s2: I.inventory.slots[25].count }; });
  check('the third Small Chest cannot fit unrotated in the remaining gap between the second chest and the right wall', pvS3flat && pvS3flat.type === 'small_chest' && pvS3flat.valid === false && !!pvS3flat.reason && s3flatTry.ok === false && s3flatTry.n2 === s3flatTry.n && s3flatTry.s2 === s3flatTry.s, { pvS3flat, s3flatTry });
  await pressR();
  const t3 = { x: RB.x + 1.085, z: RB.z - 0.875 };
  const pvS3 = await aim(t3.x, topB, t3.z, 0);
  const ps3 = await place();
  const s3 = ps3.rec;
  const gapSmall = (s3.x - s3.depth / 2) - (s2.x + s2.width / 2);
  const smallFit = ps3.ok && pvS3 && pvS3.valid && pvS3.rotationQuarter === 1 && near(pvS3.yaw, Math.PI / 2, 1e-6) && ps3.before.smalls === 2 && ps3.after.smalls === 3 && ps3.after.slot25 === null && s3.type === 'small_chest' && s3.slots === 18 && near(s3.yaw, Math.PI / 2, 1e-6) && near(s3.z - s3.width / 2, backWallB, 0.035) && gapSmall >= 0.1 && gapSmall <= 0.3 && (s3.x + s3.depth / 2) <= RB.x + 1.375 + 0.025 && (s3.x + s3.depth / 2) >= RB.x + 1.375 - 0.04;
  check('after R rotates the third Small Chest 90°, it fits between the second chest and the right wall with slack while still touching the back wall', smallFit, { pvS3, ps3, gapSmall: +(gapSmall || 0).toFixed(3) });

  // ---- stairs: real l_stairs colliders block a chest footprint; stair surfaces never host placement ----
  const stairs = await ev(A, async ({ O }) => {
    const I = __island, B = I.build;
    // The local inventory fixture cleared the build_plan/wood slots above, and
    // the periodic loadout sync pushed that to the room: re-seed both for the
    // extra charged foundation + L stairs placed here (300 Wood). The room
    // consumes Wood from the LOWEST-index wood stack, so temporarily stash the
    // three displayed wood stacks (slots 9/14/15 = 500/300/900) while the charge
    // lands, then restore them for the later drag/deposit UI checks.
    const s = I.inventory.slots;
    const stash = { 9: s[9], 14: s[14], 15: s[15] };
    s[9] = null; s[14] = null; s[15] = null;
    s[22] = { id: 'build_plan', count: 1 };
    s[23] = { id: 'wood', count: 3000 };
    renderSlots(); I.multiplayer.syncLoadoutNow(true);
    await new Promise((r) => setTimeout(r, 300));
    // Use a fresh foundation far from the open chest/test foundation.
    let f = null;
    for (const [dx, dz] of [[0, -9], [0, 9], [-9, 0], [9, 0], [9, -9], [-9, -9], [9, 9], [-9, 9], [18, 0], [0, 18]]) {
      const r = B.placeAt('foundation_sq', { type: 'foundation_sq', x: O.x + dx, z: O.z + dz, yaw: 0 });
      if (r.ok) { f = r.piece; break; }
    }
    if (!f) return null;
    const before = I.colliders.length;
    const st = B.placeAt('l_stairs', { type: 'l_stairs', sup: f.id, yaw: 0 });
    if (!st.ok) return { f: { id: f.id, x: f.x, z: f.z }, stairOk: false };
    const added = I.colliders.length - before;
    const v = I.deploy.validatePlacement('chest', f.x + 0.05, f.z - 0.85, 0, f.id);
    const far = I.deploy.validatePlacement('chest', f.x - 0.70, f.z + 0.90, 0, f.id);
    const vf = I.deploy.validatePlacement('furnace', f.x + 0.05, f.z - 0.85, 0, f.id);
    // Wait for the charged build's authoritative inventory:set (3000 -> 2700),
    // then put the displayed wood stacks back and sync that fixture to the room.
    for (let k = 0; k < 60; k++) {
      const w = I.inventory.slots.reduce((n, q) => n + (q && q.id === 'wood' ? q.count : 0), 0);
      if (w === 2700) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    s[9] = stash[9]; s[14] = stash[14]; s[15] = stash[15]; s[22] = null; s[23] = null;
    renderSlots(); I.multiplayer.syncLoadoutNow(true);
    await new Promise((r) => setTimeout(r, 180));
    // Aim at the stair mesh from a nearby external vantage: its first build hit is not a support.
    return { f: { id: f.id, x: f.x, z: f.z, top: f.maxY }, stairOk: true, stairId: st.piece.id, added, v, far, vf, treadCount: st.piece.d.treads.length };
  }, { O });
  let stairsAim = null;
  if (stairs && stairs.stairOk) {
    await ev(A, async ({ f }) => { const I = __island; I.addItem('chest', 2); I.warp(f.x + 1.05, f.z + 1.3); I.inventory.selectHotbar(0); I.inventory.setLocked(true); await new Promise((r) => setTimeout(r, 420)); }, { f: stairs.f });
    stairsAim = await aim(stairs.f.x + 0.05, stairs.f.top + 0.35, stairs.f.z - 0.85, 0);
    const nBefore = await ev(A, () => __island.deploy.chests.length);
    await ev(A, () => __island.deploy.place());
    const nAfter = await ev(A, () => __island.deploy.chests.length);
    stairsAim = { pv: stairsAim, nBefore, nAfter };
  }
  check('real l_stairs tread colliders reject a supported chest AND furnace footprint as "blocked", while a free spot on the same foundation validates, and aiming at stair geometry never offers a preview or places anything', !!stairs && stairs.stairOk === true && stairs.added > 10 && stairs.v && stairs.v.valid === false && stairs.v.reason === 'blocked' && stairs.vf && stairs.vf.valid === false && stairs.vf.reason === 'blocked' && stairs.far && stairs.far.valid === true && !!stairsAim && (stairsAim.pv === null || stairsAim.pv.valid === false) && stairsAim.nAfter === stairsAim.nBefore, { stairs, stairsAim });

  // ================= storage UI, inventory invariance, drag/drop =================
  const plain = (async () => {
    await ev(A, () => { const I = __island; I.commands.setNoclip(false); if (I.deploy.chestOpen) I.deploy.closeChest(false); I.inventory.toggle(true, false); });
    await sleep(180);
    return ev(A, () => { const R = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: +r.left.toFixed(2), top: +r.top.toFixed(2), right: +r.right.toFixed(2), bottom: +r.bottom.toFixed(2), width: +r.width.toFixed(2), height: +r.height.toFixed(2) }; }; const inv = document.getElementById('inv-upper'), title = document.getElementById('inv-title'), hot = document.getElementById('hotbar'); return { inv: R(inv), title: R(title), hot: R(hot), slot: R(inv.querySelector('.slot')), invTransform: getComputedStyle(inv).transform, titleTransform: getComputedStyle(title).transform }; });
  })();
  const plainGeom = await plain;
  await ev(A, () => { const I = __island; I.inventory.toggle(false, false); });
  // Back to room A and open chest 1 with a real E tap aimed at its lid/body.
  await ev(A, async ({ RA, c1 }) => {
    const I = __island; I.warp(RA.x + 0.05, RA.z + 0.74); await new Promise((r) => setTimeout(r, 450));
    const e = I.camera.position, dx = c1.x - e.x, dz = c1.z - e.z;
    I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(c1.base + 0.42 - e.y, Math.hypot(dx, dz)));
    I.inventory.setLocked(true); document.getElementById('overlay').style.display = 'none'; renderSlots();
    await new Promise((r) => setTimeout(r, 220));
  }, { RA, c1 });
  await A.page.keyboard.down('KeyE'); await sleep(55); await A.page.keyboard.up('KeyE'); await sleep(300);
  const open1 = await ev(A, () => {
    const I = __island, R = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: +r.left.toFixed(2), top: +r.top.toFixed(2), right: +r.right.toFixed(2), bottom: +r.bottom.toFixed(2), width: +r.width.toFixed(2), height: +r.height.toFixed(2) }; };
    const root = document.getElementById('chest-ui'), slots = [...root.querySelectorAll('.chest-slot')], invSlot = document.querySelector('#inv-upper .slot'), cs = slots[0], panel = document.querySelector('.chest-panel');
    const xs = [...new Set(slots.map((s) => Math.round(s.getBoundingClientRect().left)))], ys = [...new Set(slots.map((s) => Math.round(s.getBoundingClientRect().top)))].sort((a, b) => a - b);
    const r0 = cs.getBoundingClientRect(), r1 = slots[1].getBoundingClientRect();
    return { open: I.deploy.chestOpen, id: I.deploy.openChestId, body: document.body.classList.contains('chest-open'), cls: root.classList.contains('open'), aria: root.getAttribute('aria-hidden'), label: root.getAttribute('aria-label'), display: getComputedStyle(root).display, invOpen: I.inventory.open, invCls: document.getElementById('inv-upper').classList.contains('open'), titleCls: document.getElementById('inv-title').classList.contains('open'), title: document.getElementById('chest-title').textContent.trim(), lines: root.innerText.trim().split(/\n+/).map((s) => s.trim()).filter(Boolean), slotCount: slots.length, lens: [...new Set(slots.map((s) => s.dataset.chestSlot.length))], xs: xs.length, ys: ys.length, slot0: R(cs), square: Math.abs(r0.width - r0.height) <= 0.4, rowGap: +(ys[1] - ys[0]).toFixed(1) - +r0.height.toFixed(1), colGap: +(r1.left - r0.right).toFixed(1), style: { bg: getComputedStyle(cs).backgroundColor, radius: getComputedStyle(cs).borderRadius, border: getComputedStyle(cs).borderColor, panelBg: getComputedStyle(panel).backgroundColor, panelRadius: getComputedStyle(panel).borderRadius, titleFont: getComputedStyle(document.getElementById('chest-title')).fontFamily, titleSize: getComputedStyle(document.getElementById('chest-title')).fontSize, slotsPerRowBg: getComputedStyle(document.querySelector('#chest-grid')).gridTemplateColumns.split(' ').length, invSlotBg: getComputedStyle(invSlot).backgroundColor, invSlotRadius: getComputedStyle(invSlot).borderRadius }, geom: { inv: R(document.getElementById('inv-upper')), title: R(document.getElementById('inv-title')), hot: R(document.getElementById('hotbar')), slot: R(invSlot), panel: R(panel), invTransform: getComputedStyle(document.getElementById('inv-upper')).transform, titleTransform: getComputedStyle(document.getElementById('inv-title')).transform }, lid: I.deploy.chests[0].lidOpen || 0, lidRot: I.deploy.chests[0].lidPivot.rotation.x, buttons: root.querySelectorAll('button').length };
  });
  check('tapping E on a placed chest opens its storage UI beside the revealed inventory (body.chest-open, dialog open, aria, 48 plain slots, only the title "Chest")', open1.open === true && open1.id === c1.id && open1.body && open1.cls && open1.aria === 'false' && open1.display !== 'none' && open1.label === 'Chest' && open1.invCls && open1.titleCls && open1.title === 'Chest' && open1.lines.join('|') === 'Chest' && open1.slotCount === 48 && open1.buttons === 0, open1);
  check('the open Chest storage is a 6-wide x 8-tall grid of square plain slots using the inventory slot colour/zero radius and the neutral translucent sheet', open1.xs === 6 && open1.ys === 8 && open1.square && open1.style.bg === open1.style.invSlotBg && open1.style.bg === 'rgba(225, 228, 228, 0.2)' && open1.style.radius === '0px' && open1.style.invSlotRadius === '0px' && open1.style.panelBg === 'rgba(23, 26, 29, 0.82)' && open1.style.panelRadius === '0px' && /sans-serif/i.test(open1.style.titleFont) && open1.style.slotsPerRowBg === 6 && open1.slot0.width >= 25, open1.style);
  check('with the chest open the centered inventory, INVENTORY title, hotbar and inventory slot keep their exact default rectangles/transforms, and the chest panel sits fully to the left with a clear gap', open1.geom.invCls !== false && rectNear(open1.geom.inv, plainGeom.inv) && rectNear(open1.geom.title, plainGeom.title) && rectNear(open1.geom.hot, plainGeom.hot) && rectNear(open1.geom.slot, plainGeom.slot) && open1.geom.invTransform === plainGeom.invTransform && open1.geom.titleTransform === plainGeom.titleTransform && near(open1.geom.inv.left, 640 - open1.geom.inv.width / 2, 0.05) && open1.geom.panel.right < open1.geom.inv.left - 8 && open1.geom.panel.right < open1.geom.title.left - 8 && open1.geom.panel.left >= 0 && open1.geom.panel.bottom < 720 && open1.geom.panel.bottom < open1.geom.hot.top - 8, { base: plainGeom, opened: open1.geom });
  check('the opened chest lifts its lid in the world (local lid animation) while other chests stay closed', open1.lid > 0.4 && open1.lidRot < -0.4, { lid: open1.lid, lidRot: open1.lidRot });
  if (process.env.SHOT) await A.page.screenshot({ path: path.join(__dirname, 'task57_chest_ui_inventory.png') });

  // ---- responsive: inventory stays pixel-identical with chest open vs plain inventory ----
  await ev(A, ({ c1 }) => { window.__t57c1 = __island.deploy.chests.find((c) => c.id === c1.id); }, { c1 });
  const widths = [];
  for (const [w, h] of [[1440, 900], [1920, 1080], [1120, 720], [1280, 720]]) {
    await A.page.setViewport({ width: w, height: h }); await sleep(220);
    const opened = await ev(A, () => { const R = (el) => { const r = el.getBoundingClientRect(); return { left: +r.left.toFixed(2), top: +r.top.toFixed(2), right: +r.right.toFixed(2), bottom: +r.bottom.toFixed(2), width: +r.width.toFixed(2), height: +r.height.toFixed(2) }; }; return { inv: R(document.getElementById('inv-upper')), title: R(document.getElementById('inv-title')), panel: R(document.querySelector('.chest-panel')), slot: R(document.querySelector('#chest-ui .chest-slot')), gap: +(document.getElementById('inv-upper').getBoundingClientRect().left - document.querySelector('.chest-panel').getBoundingClientRect().right).toFixed(2) }; });
    const base = await ev(A, () => { const I = __island; const R = (el) => { const r = el.getBoundingClientRect(); return { left: +r.left.toFixed(2), top: +r.top.toFixed(2), right: +r.right.toFixed(2), bottom: +r.bottom.toFixed(2), width: +r.width.toFixed(2), height: +r.height.toFixed(2) }; }; I.deploy.closeChest(false); I.inventory.toggle(true, false); const o = { inv: R(document.getElementById('inv-upper')), title: R(document.getElementById('inv-title')) }; I.inventory.toggle(false, false); I.deploy.openChest(window.__t57c1); return o; });
    widths.push({ w, h, sameInv: rectNear(opened.inv, base.inv), sameTitle: rectNear(opened.title, base.title), gap: opened.gap, panel: opened.panel, slot: opened.slot, clear: opened.panel.left >= 0 && opened.panel.right < opened.inv.left - 4 && opened.inv.left > 0 && opened.inv.right < w && opened.panel.bottom < h });
    await sleep(160);
  }
  check('across 1440x900, 1920x1080, 1120x720 and back to 1280x720 the inventory/title stay pixel-identical with the chest sidebar open and the panel never overlaps or leaves the viewport', widths.every((r) => r.sameInv && r.sameTitle && r.clear && r.gap >= 4 && r.slot.width >= 20), widths);

  // ---- real mouse drag/drop between inventory and chest ----
  const invSel = (i) => `#inv-upper .slot[data-slot="${i}"]`, chestSel = (i) => `#chest-ui .chest-slot[data-chest-slot="${i}"]`;
  async function drag(fromSel, toSel) {
    const a = await A.page.$eval(fromSel, (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    const b = await A.page.$eval(toSel, (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await A.page.mouse.move(a.x, a.y); await A.page.mouse.down(); await sleep(45);
    await A.page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 5 }); await sleep(45);
    await A.page.mouse.move(b.x, b.y, { steps: 5 }); await sleep(60); await A.page.mouse.up(); await sleep(150);
  }
  const cstate = () => ev(A, ({ id }) => { const I = __island, rec = I.deploy.chests.find((c) => c.id === id), s = I.inventory.slots; const dom = (i) => { const el = document.querySelector(`#chest-ui .chest-slot[data-chest-slot="${i}"]`); return el ? { item: el.dataset.item || '', cnt: el.querySelector('.chest-count').textContent, bg: !!el.style.backgroundImage } : null; }; return { items: rec.items.map((x) => x && { id: x.id, count: x.count }), inv: { 9: s[9] && { ...s[9] }, 10: s[10] && { ...s[10] }, 11: s[11] && { ...s[11] }, 12: s[12] && { ...s[12] }, 13: s[13] && { ...s[13] }, 14: s[14] && { ...s[14] }, 15: s[15] && { ...s[15] }, 16: s[16] && { ...s[16] }, 17: s[17] && { ...s[17] }, 18: s[18] && { ...s[18] } }, dom: { 0: dom(0), 1: dom(1), 2: dom(2), 7: dom(7), 20: dom(20), 22: dom(22) } }; }, { id: c1.id });
  await drag(invSel(9), chestSel(0));
  let st = await cstate();
  check('real mouse drag from inventory to chest slot 0 deposits the whole wood stack and paints its rendered icon + ×500 count in the slot', st.items[0] && st.items[0].id === 'wood' && st.items[0].count === 500 && st.inv[9] === null && st.dom[0].item === 'wood' && st.dom[0].cnt === 'x500' && st.dom[0].bg, { items0: st.items[0], inv9: st.inv[9], dom0: st.dom[0] });
  await drag(invSel(10), chestSel(0));
  st = await cstate();
  check('depositing a different item onto an occupied chest slot is rejected (items unchanged, stone stays in the inventory)', st.items[0] && st.items[0].id === 'wood' && st.items[0].count === 500 && st.inv[10] && st.inv[10].id === 'stone' && st.inv[10].count === 50, { items0: st.items[0], inv10: st.inv[10] });
  await drag(invSel(10), chestSel(1));
  await drag(invSel(11), chestSel(7));
  await drag(invSel(12), chestSel(2));
  st = await cstate();
  check('more inventory stacks land in their own chest slots (stone in slot 1, metal ore in slot 7, charcoal in slot 2) and leave the inventory', st.items[1] && st.items[1].id === 'stone' && st.items[1].count === 50 && st.items[7] && st.items[7].id === 'metal_ore' && st.items[7].count === 250 && st.items[2] && st.items[2].id === 'charcoal' && st.items[2].count === 100 && st.inv[10] === null && st.inv[11] === null && st.inv[12] === null, { i1: st.items[1], i7: st.items[7], i2: st.items[2], inv: st.inv });
  await drag(chestSel(0), invSel(13));
  st = await cstate();
  check('dragging a chest stack out into an empty inventory slot moves the entire 500 wood back and empties the chest slot (DOM icon/count cleared)', st.items[0] === null && st.inv[13] && st.inv[13].id === 'wood' && st.inv[13].count === 500 && st.dom[0].item === '' && st.dom[0].cnt === '' && !st.dom[0].bg, { item0: st.items[0], inv13: st.inv[13], dom0: st.dom[0] });
  await drag(invSel(14), chestSel(0)); // wood 300 into slot 0
  await drag(invSel(15), chestSel(0)); // wood 900 merges into the same stack: 1000 + 200 left
  st = await cstate();
  check('same-item chest deposits merge up to the item stack cap (300 + 900 wood -> chest stack 1000, 200 remains in inventory)', st.items[0] && st.items[0].id === 'wood' && st.items[0].count === 1000 && st.inv[14] === null && st.inv[15] && st.inv[15].id === 'wood' && st.inv[15].count === 200 && st.dom[0].cnt === 'x1000', { item0: st.items[0], inv14: st.inv[14], inv15: st.inv[15], dom0: st.dom[0] });
  await drag(chestSel(1), chestSel(20));
  st = await cstate();
  check('a stack can be rearranged from one chest slot to another empty slot inside the same grid', st.items[1] === null && st.items[20] && st.items[20].id === 'stone' && st.items[20].count === 50 && st.dom[20].item === 'stone' && st.dom[20].cnt === 'x50', { i1: st.items[1], i20: st.items[20], dom20: st.dom[20] });
  await drag(chestSel(2), invSel(17));
  st = await cstate();
  check('dragging a chest stack onto a different occupied inventory item is rejected (both stacks unchanged)', st.items[2] && st.items[2].id === 'charcoal' && st.items[2].count === 100 && st.inv[17] && st.inv[17].id === 'axe' && st.inv[17].count === 1, { item2: st.items[2], inv17: st.inv[17] });
  await drag(chestSel(2), invSel(18));
  st = await cstate();
  check('a chest stack withdraws into an empty inventory slot (charcoal 100 -> slot 18)', st.items[2] === null && st.inv[18] && st.inv[18].id === 'charcoal' && st.inv[18].count === 100, { item2: st.items[2], inv18: st.inv[18] });
  // Leave a known, non-trivial final layout in chest 1 for replication:
  // slot 0 wood 1000, slot 7 metal ore 250, slot 20 stone 50.
  // Close with the real Tab key.
  await A.page.keyboard.press('Tab'); await sleep(220);
  const closed = await ev(A, () => { const I = __island; return { open: I.deploy.chestOpen, cls: document.getElementById('chest-ui').classList.contains('open'), invOpen: document.getElementById('inv-upper').classList.contains('open'), invCls: document.getElementById('inv-upper').classList.contains('open'), body: document.body.classList.contains('chest-open'), title: document.getElementById('chest-title').textContent, uiText: document.getElementById('chest-ui').innerText.trim() }; });
  check('Tab closes the chest UI and the revealed inventory, removes body.chest-open, and returns to normal camera control', closed.open === false && closed.cls === false && closed.invCls === false && closed.body === false && closed.open === false, closed);

  // ---- small chest UI: 18 slots, 6x3, same inventory anchor ----
  // The small chests live inside room B, and openChest() now requires real
  // reach + line of sight (the same policy as the crosshair/server): stand
  // inside room B in front of them (the placement stance used above) rather
  // than in room A. Noclip is on for this scripted stance; the walls are real.
  await ev(A, async ({ RB }) => { const I = __island; I.warp(RB.x + 0.05, RB.z + 0.74); await new Promise((r) => setTimeout(r, 350)); I.deploy.update(0); }, { RB });
  // (The small chest is in room B; open its sidebar through the same public openChest path, then check its real DOM.)
  const smallOpen = await ev(A, () => { const I = __island; const rec = I.deploy.chests.find((c) => c.type === 'small_chest' && c.x > 0 && false) || I.deploy.chests.find((c) => c.type === 'small_chest'); const ok = I.deploy.openChest(rec); return { ok, recId: rec.id, openId: I.deploy.openChestId }; });
  await sleep(200);
  const smallUi = await ev(A, () => { const I = __island, R = (el) => { const r = el.getBoundingClientRect(); return { left: +r.left.toFixed(2), top: +r.top.toFixed(2), right: +r.right.toFixed(2), bottom: +r.bottom.toFixed(2), width: +r.width.toFixed(2), height: +r.height.toFixed(2) }; }; const root = document.getElementById('chest-ui'), slots = [...root.querySelectorAll('.chest-slot')]; const ys = [...new Set(slots.map((s) => Math.round(s.getBoundingClientRect().top)))], xs = [...new Set(slots.map((s) => Math.round(s.getBoundingClientRect().left)))]; const inv = R(document.getElementById('inv-upper')); const panel = R(document.querySelector('.chest-panel')); return { open: I.deploy.chestOpen, title: document.getElementById('chest-title').textContent.trim(), slots: slots.length, xs: xs.length, ys: ys.length, inv, panel, slot: R(slots[0]), titleRect: R(document.getElementById('inv-title')), hot: R(document.getElementById('hotbar')), aria: root.getAttribute('aria-label') }; });
  check('the Small Chest opens the same left sidebar with its own title, 18 square slots laid out 6 wide x 3 tall, and the inventory/hotbar untouched', smallOpen.ok && smallUi.open && smallUi.title === 'Small Chest' && smallUi.aria === 'Small Chest' && smallUi.slots === 18 && smallUi.xs === 6 && smallUi.ys === 3 && near(smallUi.slot.width, smallUi.slot.height, 0.4) && rectNear(smallUi.inv, plainGeom.inv) && rectNear(smallUi.hot, plainGeom.hot) && rectNear(smallUi.titleRect, plainGeom.title) && smallUi.panel.right < smallUi.inv.left - 8, { smallOpen, smallUi });
  if (process.env.SHOT) await A.page.screenshot({ path: path.join(__dirname, 'task57_small_chest_ui.png') });
  await ev(A, () => { const I = __island; I.deploy.closeChest(false); I.inventory.selectHotbar(2); });

  // ================= multi-client live replication + late join =================
  // Re-open chest 1 on Alice (this also proves items persist across open/close locally).
  // openChest() enforces real reach + line of sight: Alice was last standing in
  // room B for the Small Chest UI, so walk (noclip scripted stance) back inside
  // room A beside the large chest first.
  await ev(A, async ({ RA }) => { const I = __island; I.warp(RA.x + 0.05, RA.z + 0.74); await new Promise((r) => setTimeout(r, 350)); I.deploy.update(0); }, { RA });
  const reopen = await ev(A, ({ c1 }) => { const I = __island; const rec = I.deploy.chests.find((c) => c.id === c1.id); const ok = I.deploy.openChest(rec); return { ok, openId: I.deploy.openChestId, items: rec.items.map((s) => s && { id: s.id, count: s.count }) }; }, { c1 });
  check('closing and reopening keeps the stored stacks; the chest sidebar re-renders them (slot 0 wood ×1000, slot 7 metal ore ×250, slot 20 stone ×50)', reopen.ok && reopen.openId === c1.id && reopen.items[0] && reopen.items[0].id === 'wood' && reopen.items[0].count === 1000 && reopen.items[7] && reopen.items[7].id === 'metal_ore' && reopen.items[7].count === 250 && reopen.items[20] && reopen.items[20].id === 'stone' && reopen.items[20].count === 50, { reopen });

  const B = await mk('Bob');
  await front(B, 450);
  const worldA = await ev(A, () => __island.deploy.chests.map((c) => ({ uid: c.netUid || null, type: c.type, x: +c.x.toFixed(4), z: +c.z.toFixed(4), yaw: +c.yaw.toFixed(4), items: c.items.map((s) => s ? { id: s.id, count: s.count } : null) })).sort((a, b) => (a.uid || '').localeCompare(b.uid || '')));
  const worldB = await ev(B, () => __island.deploy.chests.map((c) => ({ uid: c.netUid || null, type: c.type, x: +c.x.toFixed(4), z: +c.z.toFixed(4), yaw: +c.yaw.toFixed(4), items: c.items.map((s) => s ? { id: s.id, count: s.count } : null) })).sort((a, b) => (a.uid || '').localeCompare(b.uid || '')));
  const sameWorld = worldA.length === 6 && worldB.length === 6 && JSON.stringify(worldA) === JSON.stringify(worldB) && worldA.every((c) => c.uid);
  check('a late-joining second client receives all 6 placed chests with identical positions/yaws and full live contents from the snapshot/welcome state', sameWorld, { nA: worldA.length, nB: worldB.length, types: worldA.map((c) => c.type), firstA: worldA[0] && worldA[0].items.slice(0, 2) });
  // Bob walks into room A, aims at chest 1 and taps E for real.
  await ev(B, async ({ RA, c1 }) => {
    const I = __island; I.warp(RA.x + 0.05, RA.z + 0.74); await new Promise((r) => setTimeout(r, 500));
    const target = I.deploy.chests.find((c) => c.type === 'chest' && Math.abs(c.x - c1.x) < 0.05 && Math.abs(c.z - c1.z) < 0.05) || I.deploy.chests.find((c) => c.type === 'chest');
    window.__bChest = target.id; const e = I.camera.position, dx = target.x - e.x, dz = target.z - e.z;
    I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(target.base + 0.42 - e.y, Math.hypot(dx, dz)));
    I.inventory.setLocked(true); document.getElementById('overlay').style.display = 'none'; renderSlots();
    await new Promise((r) => setTimeout(r, 220));
  }, { RA, c1 });
  await B.page.keyboard.down('KeyE'); await sleep(55); await B.page.keyboard.up('KeyE'); await sleep(320);
  const bOpen = await ev(B, () => { const I = __island; const dom = [...document.querySelectorAll('#chest-ui .chest-slot')].map((e) => ({ item: e.dataset.item || '', cnt: e.querySelector('.chest-count').textContent })); const rec = I.deploy.chests.find((c) => c.id === window.__bChest); return { open: I.deploy.chestOpen, openId: I.deploy.openChestId, targetId: window.__bChest, title: document.getElementById('chest-title').textContent.trim(), slots: dom.length, dom0: dom[0], dom7: dom[7], dom20: dom[20], invOpen: I.inventory.open, invCls: document.getElementById('inv-upper').classList.contains('open'), recItems: rec.items.map((s) => s && { id: s.id, count: s.count }), body: document.body.classList.contains('chest-open') }; });
  check('a second client opens the same placed chest from the world: its own inventory reveals, its sidebar shows 48 slots, and it sees Alice\'s stored stacks in the right slots', bOpen.open && bOpen.openId === bOpen.targetId && bOpen.title === 'Chest' && bOpen.slots === 48 && bOpen.dom0.item === 'wood' && bOpen.dom0.cnt === 'x1000' && bOpen.dom7.item === 'metal_ore' && bOpen.dom7.cnt === 'x250' && bOpen.dom20.item === 'stone' && bOpen.dom20.cnt === 'x50' && bOpen.invCls && bOpen.body && bOpen.recItems[0].count === 1000, bOpen);

  // Bob drags the wood stack out of the shared chest into his inventory slot 9.
  const aliceInvBeforeB = await ev(A, () => JSON.stringify(__island.inventory.slots));
  await front(B, 80);
  const dragOn = async (page, fromSel, toSel) => {
    const a = await page.$eval(fromSel, (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    const b = await page.$eval(toSel, (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await sleep(45);
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 5 }); await sleep(45);
    await page.mouse.move(b.x, b.y, { steps: 5 }); await sleep(60); await page.mouse.up(); await sleep(160);
  };
  await dragOn(B.page, '#chest-ui .chest-slot[data-chest-slot="0"]', '#inv-upper .slot[data-slot="9"]');
  await sleep(450);
  const afterB = await ev(B, () => { const I = __island; const s = I.inventory.slots[9]; const rec = I.deploy.chests.find((c) => c.id === window.__bChest); return { inv9: s && { ...s }, item0: rec.items[0], dom0: document.querySelector('#chest-ui .chest-slot[data-chest-slot="0"]').dataset.item || '', cnt0: document.querySelector('#chest-ui .chest-slot[data-chest-slot="0"] .chest-count').textContent }; });
  await front(A, 300);
  const afterB_A = await ev(A, ({ c1 }) => { const I = __island; const rec = I.deploy.chests.find((c) => c.id === c1.id); const el = document.querySelector('#chest-ui .chest-slot[data-chest-slot="0"]'); const inv = I.inventory.slots.reduce((a, s) => a + (s && s.id === 'wood' ? s.count : 0), 0); return { open: I.deploy.chestOpen, item0: rec.items[0], domItem: el.dataset.item || '', domCnt: el.querySelector('.chest-count').textContent, woodInv: inv, invJson: JSON.stringify(I.inventory.slots) }; }, { c1 });
  check('Bob\'s drag from the shared chest into his inventory removes the stack for both clients live: Alice\'s open sidebar updates without any input and Alice\'s own inventory is untouched', afterB.inv9 && afterB.inv9.id === 'wood' && afterB.inv9.count === 1000 && afterB.item0 === null && afterB.dom0 === '' && afterB_A.open === true && afterB_A.item0 === null && afterB_A.domItem === '' && afterB_A.domCnt === '' && afterB_A.invJson === aliceInvBeforeB, { afterB, afterB_A, invUnchanged: afterB_A.invJson === aliceInvBeforeB });

  // Alice deposits sulfur ore (seeded into her slot 16) into chest slot 3 with a real drag.
  await ev(A, () => { const I = __island, s = I.inventory.slots; s[16] = { id: 'sulfur_ore', count: 77 }; renderSlots(); });
  await sleep(120);
  await dragOn(A.page, '#inv-upper .slot[data-slot="16"]', '#chest-ui .chest-slot[data-chest-slot="3"]');
  await sleep(450);
  const afterA = await ev(A, () => { const I = __island; const rec = I.deploy.chests.find((c) => c.id === __island.deploy.openChestId); return { item3: rec.items[3], inv16: I.inventory.slots[16], dom: document.querySelector('#chest-ui .chest-slot[data-chest-slot="3"]').dataset.item || '', cnt: document.querySelector('#chest-ui .chest-slot[data-chest-slot="3"] .chest-count').textContent }; });
  await front(B, 300);
  const afterA_B = await ev(B, () => { const I = __island; const rec = I.deploy.chests.find((c) => c.id === window.__bChest); const el = document.querySelector('#chest-ui .chest-slot[data-chest-slot="3"]'); return { item3: rec.items[3], dom: el.dataset.item || '', cnt: el.querySelector('.chest-count').textContent, open: I.deploy.chestOpen }; });
  check('Alice\'s drag into the shared chest appears live in Bob\'s already-open sidebar (sulfur ore ×77 in slot 3), both clients converging on the same record', afterA.item3 && afterA.item3.id === 'sulfur_ore' && afterA.item3.count === 77 && afterA.inv16 === null && afterA.dom === 'sulfur_ore' && afterA.cnt === 'x77' && afterA_B.open && afterA_B.item3 && afterA_B.item3.id === 'sulfur_ore' && afterA_B.item3.count === 77 && afterA_B.dom === 'sulfur_ore' && afterA_B.cnt === 'x77', { afterA, afterA_B });

  // ---- raw client op: server-side sanitization broadcast to all open clients ----
  const bad = await ev(A, async () => { const I = __island; const rec = I.deploy.chests.find((c) => c.id === I.deploy.openChestId); const items = []; items[0] = { id: 'axe', count: 5 }; items[1] = { id: 'wood', count: 99999 }; items[2] = { id: 'bogus_item', count: 5 }; items[3] = { id: 'rifle', count: 3 }; items[4] = { id: 'stone', count: 2.9 }; items[55] = { id: 'wood', count: 5 }; const sent = I.multiplayer.client.op('chest:set', { uid: rec.netUid, items }); await new Promise((r) => setTimeout(r, 450)); return { sent, items: rec.items.map((s) => s && { id: s.id, count: s.count }), dom2: document.querySelector('#chest-ui .chest-slot[data-chest-slot="2"]').dataset.item || '', dom4cnt: document.querySelector('#chest-ui .chest-slot[data-chest-slot="4"] .chest-count').textContent }; });
  await front(B, 300);
  const badB = await ev(B, () => { const I = __island; const rec = I.deploy.chests.find((c) => c.id === window.__bChest); return { items: rec.items.map((s) => s && { id: s.id, count: s.count }), dom0: document.querySelector('#chest-ui .chest-slot[data-chest-slot="0"]').dataset.item || '', dom4cnt: document.querySelector('#chest-ui .chest-slot[data-chest-slot="4"] .chest-count').textContent }; });
  const sanOk = bad.sent && bad.items.length === 48 && JSON.stringify(bad.items[0]) === JSON.stringify({ id: 'axe', count: 1 }) && JSON.stringify(bad.items[1]) === JSON.stringify({ id: 'wood', count: 1000 }) && bad.items[2] === null && JSON.stringify(bad.items[3]) === JSON.stringify({ id: 'rifle', count: 1 }) && JSON.stringify(bad.items[4]) === JSON.stringify({ id: 'stone', count: 2 }) && bad.items.length === 48 && bad.items[55] == null && bad.dom2 === '' && bad.dom4cnt === 'x2' && JSON.stringify(bad.items) === JSON.stringify(badB.items) && badB.dom0 === 'axe' && badB.dom4cnt === 'x2';
  check('a client-authored chest:set with bogus ids, oversize/over-cap/fractional counts and out-of-grid slots is sanitized by the server and the normalized 48-slot list is broadcast to both open clients', sanOk, { a: bad.items && bad.items.slice(0, 5), aLen: bad.items && bad.items.length, dom2: bad.dom2, dom4cnt: bad.dom4cnt, b: badB.items && badB.items.slice(0, 5), bDom0: badB.dom0 });
  if (process.env.SHOT) await B.page.screenshot({ path: path.join(__dirname, 'task57_chest_ui_shared.png') });

  // ---- third client: late join after all edits sees the latest state ----
  const buildsA = await ev(A, () => __island.build.pieces.length);
  const C = await mk('Cara');
  await front(C, 450);
  const late = await ev(C, () => { const I = __island; const chests = I.deploy.chests.map((c) => ({ type: c.type, x: +c.x.toFixed(4), z: +c.z.toFixed(4), yaw: +c.yaw.toFixed(4), n: c.items.length, items: c.items.map((s) => s ? { id: s.id, count: s.count } : null) })); const c1 = chests.find((c) => c.items[0] && c.items[0].id === 'axe'); return { online: I.multiplayer.online, chests, c1, count: chests.length, builds: I.build.pieces.length, furnaces: I.deploy.furnaces.length }; });
  const sanExpected = [JSON.stringify({ id: 'axe', count: 1 }), JSON.stringify({ id: 'wood', count: 1000 }), 'null', JSON.stringify({ id: 'rifle', count: 1 }), JSON.stringify({ id: 'stone', count: 2 })];
  const geoC = JSON.stringify(late.chests.map((c) => c.type + ':' + c.x + ':' + c.z + ':' + c.yaw).sort()), geoA = JSON.stringify(worldA.map((c) => c.type + ':' + c.x + ':' + c.z + ':' + c.yaw).sort());
  check('a third browser client joining after every edit gets the whole chest world from scratch: 6 chests, correct geometry and the latest server-sanitized 48-slot contents', late.online && late.count === 6 && late.builds === buildsA && late.c1 && late.c1.n === 48 && sanExpected.every((e, i) => JSON.stringify(late.c1.items[i]) === e) && late.c1.items[55] == null && geoC === geoA, { online: late.online, count: late.count, builds: late.builds, buildsA, n: late.c1 && late.c1.n, buildsCheck: late.builds === buildsA, geoEq: geoC === geoA, geoC, geoA, exp: late.c1 && sanExpected.map((e, i) => [i, e, JSON.stringify(late.c1.items[i])]) });

  check('no console errors or page errors on Alice, Bob or Cara during the whole chest/free-placement run', A.errs.length === 0 && B.errs.length === 0 && C.errs.length === 0, { A: A.errs.slice(0, 4), B: B.errs.slice(0, 4), C: C.errs.slice(0, 4) });

  const passed = checks.filter((c) => c.ok).length;
  console.log((passed === checks.length ? 'ALL PASS ' : 'FAILURES ') + passed + '/' + checks.length);
  await browser.close();
  process.exit(passed === checks.length ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
