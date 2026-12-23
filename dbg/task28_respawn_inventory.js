// Task 28 regression probe (base-game prerequisites): fresh join + death respawn
// must be a genuinely fresh character holding EXACTLY one Rock + one Torch
// (hotbar slots 0/1 = inventory indices 24/25, Rock selected in hand), with any
// custom/deleted loadout from the previous life gone into the lootable backpack.
// The online RESPAWN button now requests a server-authoritative random BEACH
// spawn, so it must land alive on dry, low, gently sloped shoreline terrain (not
// the old local SPAWN point). The legacy direct `__island.respawnPlayer()` debug
// path still resets synchronously for direct calls.
//
// Run: node dbg/task28_respawn_inventory.js  (BASE_URL, default http://localhost:8021)
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Shared server beach/dryness thresholds (server/room.js): a valid beach spawn
// is dry ground 0.45..6.0 m above the water line, slope <= 0.45/m and within
// 160 m of open water walking seaward.
const BEACH_MIN_H = 0.45, BEACH_MAX_H = 6.0, BEACH_MAX_SLOPE = 0.45;
const WATER_LEVEL = 0.2;

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  const room = 'respawninv_' + Date.now();
  await page.goto(`${BASE}/index.html?room=${room}&name=Alice`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.inventory && window.__island.inventory.defaults && window.__island.multiplayer', { timeout: 60000 });
  await page.waitForFunction('window.__island.multiplayer.online === true', { timeout: 20000 });
  await sleep(450);
  await page.mouse.click(640, 360);
  await sleep(650);
  const checks = [];
  const check = (name, ok, detail) => { checks.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1900) : '')); };
  const ev = (fn, ...args) => page.evaluate(fn, ...args);

  const state = () => ev(() => {
    const isl = window.__island, inv = isl.inventory.slots;
    const hotbar = [...document.querySelectorAll('#hotbar .slot')].map((el) => ({ slot: Number(el.dataset.slot), bg: !!el.style.backgroundImage, count: el.querySelector('.count').textContent, sel: el.classList.contains('sel') }));
    const upper = [...document.querySelectorAll('#inv-upper .slot')].map((el) => ({ slot: Number(el.dataset.slot), bg: !!el.style.backgroundImage, count: el.querySelector('.count').textContent }));
    return {
      id: isl.multiplayer.id, online: isl.multiplayer.online, started: isl.started,
      vitals: { health: isl.vitals.health, hunger: isl.vitals.hunger, water: isl.vitals.water, alive: isl.vitals.alive, dead: isl.vitals.dead },
      deathOpen: document.getElementById('death-screen').classList.contains('open'),
      deadClass: document.body.classList.contains('player-dead'),
      items: inv.map((s) => s ? { id: s.id, count: s.count } : null), selected: isl.inventory.selected, vm: isl.vm,
      bow: { ...isl.bow }, hotbar, upper,
      backpacks: isl.backpacks.all.map((b) => ({ uid: b.uid, ownerId: b.ownerId, ownerName: b.ownerName, items: b.items.map((s) => s ? { ...s } : null) })),
      bodies: isl.corpses.stats.active,
      pos: isl.player.pos.toArray(),
    };
  });
  // Dry, low, gently sloped shoreline check computed from the same client
  // terrain height field: the server's random beach spawn must satisfy the same
  // rules the room enforces before replying.
  const beachInfo = () => ev((waterLevel) => {
    const isl = window.__island, p = isl.player.pos, x = p.x, y = p.y, z = p.z;
    const h = isl.sampleTerrain(x, z), step = 1.2;
    let slope = 0;
    for (const [dx, dz] of [[step, 0], [-step, 0], [0, step], [0, -step]]) slope = Math.max(slope, Math.abs(isl.sampleTerrain(x + dx, z + dz) - h) / step);
    const len = Math.hypot(x, z) || 1, ox = x / len, oz = z / len;
    let seaDist = -1;
    for (let d = 4; d <= 160; d += 4) if (isl.sampleTerrain(x + ox * d, z + oz * d) < waterLevel) { seaDist = d; break; }
    return { x: +x.toFixed(3), y: +y.toFixed(3), z: +z.toFixed(3), h: +h.toFixed(3), dy: +(y - h).toFixed(4), slope: +slope.toFixed(3), seaDist, radius: +Math.hypot(x, z).toFixed(1), onGround: isl.onGround };
  }, WATER_LEVEL);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const isStarter = (items) => Array.isArray(items) && items.length === 30 && items.filter(Boolean).length === 2 &&
    same(items[24], { id: 'rock', count: 1 }) && same(items[25], { id: 'torch', count: 1 }) &&
    items.every((s, i) => i === 24 || i === 25 || s === null);
  const starterDetail = (items) => items.map((v, i) => v ? [i, v.id, v.count] : null).filter(Boolean);
  const beachOk = (b) => b && b.h >= BEACH_MIN_H && b.h <= BEACH_MAX_H && b.slope <= BEACH_MAX_SLOPE + 1e-6 && b.seaDist >= 4 && Math.abs(b.dy) < 0.05 && b.onGround === true;

  // ---------- 1. Fresh join: exactly Rock + Torch on hotbar 0/1 ----------
  const defaults = await ev(() => window.__island.inventory.defaults());
  let s0 = await state();
  check('fresh join starts with EXACTLY one Rock + one Torch at hotbar slots 0/1 (indices 24/25), nothing else in the 30 slots',
    isStarter(s0.items) && same(s0.items, defaults), { items: starterDetail(s0.items), defaults: starterDetail(defaults) });
  check('fresh join selects the Rock (selection 0, vm rock), full health and no drawn/chambered bow',
    s0.started && s0.selected === 0 && s0.vm === 'rock' && s0.vitals.health === 100 && s0.vitals.alive === true && s0.bow.chambered === 0 && s0.bow.drawing === false && s0.bow.ammo === 0 && s0.bow.ready === false,
    { selected: s0.selected, vm: s0.vm, vitals: s0.vitals, bow: s0.bow });
  check('fresh hotbar UI paints only Rock (selected) and Torch; upper inventory and count labels are empty',
    s0.hotbar[0].bg && s0.hotbar[1].bg && s0.hotbar[0].sel && s0.hotbar.slice(1).every((h) => !h.sel) && s0.hotbar.slice(2).every((h) => !h.bg) &&
    s0.hotbar[0].count === '' && s0.hotbar[1].count === '' && s0.upper.every((u) => !u.bg) && s0.upper.every((u) => u.count === ''),
    { hotbar: s0.hotbar, upperBg: s0.upper.filter((u) => u.bg).length });
  const oldKit = await ev(() => { const s = window.__island.inventory.slots; return s.filter((x) => x && ['axe', 'build_plan', 'bow', 'arrow', 'pickaxe', 'door', 'ladder', 'furnace', 'rifle', 'uzi'].includes(x.id)).map((x) => x.id); });
  check('none of the old 20-stack starter kit (axe/build_plan/bow/arrow/pickaxe/door/tools/guns/deployables) is present on a fresh join', oldKit.length === 0, oldKit);

  // ---------- 2. defaults() returns independent fresh copies ----------
  const defTest = await ev(() => {
    const d = window.__island.inventory.defaults();
    d[24].count = 777; d[25] = null; d[0] = { id: 'stone', count: 9 };
    const d2 = window.__island.inventory.defaults();
    return { d2: d2.map((s) => s ? { ...s } : null), live: window.__island.inventory.slots.map((s) => s ? { ...s } : null) };
  });
  check('defaults() returns independent fresh copies on every call; mutating a returned copy cannot corrupt later defaults or the live inventory',
    isStarter(defTest.d2) && same(defTest.live, defaults), { d2: starterDetail(defTest.d2), live: starterDetail(defTest.live) });

  // ---------- 3. Give Alice a deliberately non-default carried state ----------
  const custom = await ev(() => {
    const isl = window.__island, s = isl.inventory.slots;
    s.fill(null);
    s[0] = { id: 'stone', count: 321 }; s[5] = { id: 'metal_ore', count: 42 }; s[11] = { id: 'wood', count: 87 };
    s[24] = { id: 'furnace', count: 2 }; s[25] = { id: 'stone', count: 999 }; s[26] = { id: 'bow', count: 1 }; s[27] = { id: 'arrow', count: 7 }; s[28] = { id: 'wood', count: 13 }; s[29] = { id: 'door', count: 3 };
    renderSlots();
    isl.inventory.selectHotbar(2); // bow / selected index 2
    const started = isl.bowStart();
    isl.multiplayer.syncLoadoutNow(true);
    return { started, items: s.map((x) => x ? { ...x } : null), bow: { ...isl.bow }, selected: isl.inventory.selected, vm: isl.vm };
  });
  await sleep(220);
  const customNow = await state();
  check('before death Alice holds a customized, depleted loadout (stone/metal/wood, bow drawn + chambered, non-default hotbar selection, old items gone)',
    custom.started && customNow.vm === 'bow' && customNow.selected === 2 && customNow.bow.ammo === 6 && customNow.bow.chambered === 1 && customNow.bow.drawing === true && customNow.bow.rmbHeld === true &&
    customNow.items[0].id === 'stone' && customNow.items[0].count === 321 && customNow.items[5].count === 42 && customNow.items[11].count === 87 && customNow.items[24].id === 'furnace' && customNow.items[25].count === 999 && customNow.items[26].id === 'bow' && customNow.items[27].count === 6 && customNow.items[28].count === 13 && customNow.items[29].id === 'door' && customNow.items[1] === null && customNow.items[2] === null,
    { vm: customNow.vm, selected: customNow.selected, bow: customNow.bow, items: starterDetail(customNow.items) });
  const preDeathPos = customNow.pos;

  // ---------- 4. Die: customized loadout becomes a lootable backpack ----------
  const died1 = await ev(() => window.__island.damagePlayer(100, 'arrow'));
  await page.waitForFunction(() => document.getElementById('death-screen').classList.contains('open'), { timeout: 5000 }).catch(() => {});
  await sleep(350);
  const dead1 = await state();
  const bag1 = dead1.backpacks.find((b) => b.ownerId === dead1.id);
  check('Alice dies: death screen opens, vitals hit zero and the customized loadout is left in a lootable backpack',
    died1.ok && died1.dead && dead1.deathOpen && dead1.deadClass && dead1.vitals.alive === false && dead1.vitals.health === 0 && !!bag1 && same(bag1.items, customNow.items) && bag1.items[27].count === 6 && bag1.items[25].id === 'stone',
    { died: died1, bag: bag1 && { uid: bag1.uid, nonempty: bag1.items.filter(Boolean).length, arrow: bag1.items[27], stone: bag1.items[25] }, deathOpen: dead1.deathOpen });

  // ---------- 5. Real RESPAWN click -> server random beach spawn + fresh Rock+Torch ----------
  await puppeteer.clickSelector(page, '#respawn-btn');
  await page.waitForFunction(() => { const isl = window.__island; return isl.vitals.alive === true && !document.getElementById('death-screen').classList.contains('open'); }, { timeout: 8000 }).catch(() => {});
  await sleep(500);
  const after1 = await state();
  const beach1 = await beachInfo();
  const dist1 = Math.hypot(after1.pos[0] - preDeathPos[0], after1.pos[2] - preDeathPos[2]);
  check('after a REAL RESPAWN click all 30 slots are reset to EXACTLY Rock (index 24) + Torch (index 25); the custom stone/metal/wood/furnace/bow/door vanish',
    isStarter(after1.items) && after1.items.filter(Boolean).length === 2 && after1.vm === 'rock' && after1.selected === 0 &&
    !after1.items.some((x) => x && ['stone', 'wood', 'metal_ore', 'furnace', 'bow', 'door'].includes(x.id)),
    { items: starterDetail(after1.items), sameAsDefault: same(after1.items, defaults) });
  // Survival drains hunger/water slowly every frame, so accept "fresh, full"
  // within the sub-second post-respawn decay instead of requiring exact 100.
  check('respawn restores a fresh character: full health and ~full hunger/water, alive, death screen closed, bow/gun state cleared, Rock selected',
    after1.vitals.health === 100 && after1.vitals.hunger >= 99.5 && after1.vitals.hunger <= 100 && after1.vitals.water >= 99.5 && after1.vitals.water <= 100 && after1.vitals.alive === true && !after1.deathOpen && !after1.deadClass &&
    after1.selected === 0 && after1.vm === 'rock' && after1.bow.chambered === 0 && after1.bow.drawing === false && after1.bow.rmbHeld === false && after1.bow.ready === false && after1.bow.ammo === 0 && after1.bow.drawT === 0 && after1.bow.returnT === 0,
    { vitals: after1.vitals, deathOpen: after1.deathOpen, vm: after1.vm, selected: after1.selected, bow: after1.bow });
  check('respawn repaints the hotbar UI: only Rock (selected) and Torch have icons; old hotbar/upper icons are cleared',
    after1.hotbar[0].bg && after1.hotbar[1].bg && after1.hotbar[0].sel && after1.hotbar.slice(1).every((h) => !h.sel) && after1.hotbar.slice(2).every((h) => !h.bg) &&
    after1.hotbar.every((h) => h.count === '') && after1.upper.every((u) => !u.bg) && after1.upper.every((u) => u.count === ''),
    { hotbar: after1.hotbar, upperBg: after1.upper.filter((u) => u.bg).length });
  check('the online #respawn-btn lands Alice at a server-chosen DRY shoreline point (low height 0.45..6 m, gentle slope, open water within 160 m, on the ground)',
    beachOk(beach1) && Math.hypot(after1.pos[0], after1.pos[2]) > 300 && dist1 > 100,
    { beach: beach1, distFromPreDeath: +dist1.toFixed(1), preDeathPos: preDeathPos.map((v) => +v.toFixed(2)) });
  check('the old death backpack is not emptied or overwritten by the respawn reset; it remains independent loot',
    after1.backpacks.some((b) => b.uid === bag1.uid && same(b.items, customNow.items)), { backpacks: after1.backpacks.map((b) => ({ uid: b.uid, nonempty: b.items.filter(Boolean).length })) });

  // ---------- 6. Second cycle: use supplies, select Torch, die, RESPAWN again ----------
  const secondPrep = await ev(() => {
    const isl = window.__island, s = isl.inventory.slots;
    isl.addItem('stone', 444); isl.addItem('wood', 21); isl.addItem('berries', 2);
    s[29] = { id: 'arrow', count: 3 };
    renderSlots(); isl.inventory.selectHotbar(1); // Torch selected
    return { vm: isl.vm, selected: isl.inventory.selected, items: s.map((x) => x ? { ...x } : null) };
  });
  await sleep(160);
  check('between lives Alice can hold extra supplies and select the Torch (fixture before the second death)',
    secondPrep.vm === 'torch' && secondPrep.selected === 1 && secondPrep.items.filter(Boolean).length === 6 && secondPrep.items[24].id === 'rock' && secondPrep.items[25].id === 'torch' && secondPrep.items[26].id === 'stone' && secondPrep.items[26].count === 444 && secondPrep.items[27].id === 'wood' && secondPrep.items[28].id === 'berries' && secondPrep.items[29].id === 'arrow',
    { vm: secondPrep.vm, selected: secondPrep.selected, items: starterDetail(secondPrep.items) });
  const died2 = await ev(() => window.__island.damagePlayer(100, 'fall'));
  await page.waitForFunction(() => document.getElementById('death-screen').classList.contains('open'), { timeout: 5000 }).catch(() => {});
  await sleep(300);
  await puppeteer.clickSelector(page, '#respawn-btn');
  await page.waitForFunction(() => { const isl = window.__island; return isl.vitals.alive === true && !document.getElementById('death-screen').classList.contains('open'); }, { timeout: 8000 }).catch(() => {});
  await sleep(500);
  const after2 = await state();
  const beach2 = await beachInfo();
  check('a second death + real RESPAWN click again returns EXACTLY Rock+Torch / Rock selected / full vitals; carried stone, wood, berries and arrows are gone',
    died2.ok && died2.dead && isStarter(after2.items) && after2.vm === 'rock' && after2.selected === 0 && after2.vitals.health === 100 && after2.vitals.alive === true && !after2.deathOpen && after2.bow.ammo === 0 && after2.bow.chambered === 0 &&
    after2.hotbar[0].sel && after2.hotbar[0].bg && after2.hotbar[1].bg && after2.hotbar.slice(2).every((h) => !h.bg) && after2.upper.every((u) => !u.bg),
    { died: died2, items: starterDetail(after2.items), vm: after2.vm, selected: after2.selected, vitals: after2.vitals });
  check('the second online RESPAWN again lands on a dry, gently sloped shoreline point (server-chosen; not the old SPAWN point)',
    beachOk(beach2) && Math.hypot(after2.pos[0], after2.pos[2]) > 300, beach2);

  // ---------- 7. Legacy direct respawnPlayer() stays synchronous for callers ----------
  const direct = await ev(() => {
    const isl = window.__island, s = isl.inventory.slots;
    isl.addItem('stone', 123); isl.addItem('wood', 9); renderSlots();
    isl.inventory.slots[27] = { id: 'stone', count: 123 }; isl.inventory.selectHotbar(1);
    isl.damagePlayer(100, 'test');
    const dead = { dead: isl.vitals.dead, open: document.getElementById('death-screen').classList.contains('open') };
    const ok = isl.respawnPlayer();
    return { dead, ok, aliveNow: isl.vitals.alive === true, healthNow: isl.vitals.health, deadOpenNow: document.getElementById('death-screen').classList.contains('open'), items: s.map((x) => x ? { ...x } : null), selected: isl.inventory.selected, vm: isl.vm, pos: isl.player.pos.toArray() };
  });
  await sleep(350);
  const afterDirect = await state();
  check('legacy direct __island.respawnPlayer() still resets synchronously: immediate alive/full health, starter-only inventory, Rock selected, death screen closed',
    direct.dead.dead && direct.dead.open && direct.ok === true && direct.aliveNow && direct.healthNow === 100 && !direct.deadOpenNow && isStarter(direct.items) && direct.selected === 0 && direct.vm === 'rock' && isStarter(afterDirect.items) && afterDirect.vitals.alive === true,
    { dead: direct.dead, ok: direct.ok, aliveNow: direct.aliveNow, healthNow: direct.healthNow, deadOpenNow: direct.deadOpenNow, items: starterDetail(direct.items), afterItems: starterDetail(afterDirect.items) });
  check('no console or page errors occurred during the death/respawn inventory resets', errs.length === 0, errs.slice(0, 5));

  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
