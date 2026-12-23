// Task 28 regression probe: dying and clicking RESPAWN must give a genuinely
// fresh default loadout in every inventory slot (not retain the custom/deleted
// items from before death). Also verifies hotbar equipment, bow chamber state,
// UI paint, repeated deaths, and that the template cannot be mutated by play.
// Run: node dbg/task28_respawn_inventory.js  (expects http://localhost:8021)
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  await page.waitForFunction('window.__island.multiplayer.online === true', { timeout: 15000 });
  await sleep(350);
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
      id: isl.multiplayer.id, online: isl.multiplayer.online, started: isl.started, locked: document.pointerLockElement === isl.renderer.domElement,
      vitals: isl.vitals, deathOpen: document.getElementById('death-screen').classList.contains('open'),
      items: inv.map((s) => s ? { id: s.id, count: s.count } : null), selected: isl.inventory.selected, vm: isl.vm,
      bow: { ...isl.bow }, hotbar, upper,
      backpacks: isl.backpacks.all.map((b) => ({ uid: b.uid, ownerId: b.ownerId, items: b.items.map((s) => s ? { ...s } : null) })),
      bodies: isl.corpses.stats.active,
    };
  });
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const baseline = await ev(() => window.__island.inventory.defaults());
  let s0 = await state();
  check('joining starts with the canonical default inventory: axe, plan, bow, 40 arrows, pickaxe, 3 doors on hotbar; tools, guns, ammo, storage and five starter garments above',
    same(s0.items, baseline) && baseline.length === 30 && same(baseline[24], { id: 'axe', count: 1 }) && same(baseline[25], { id: 'build_plan', count: 1 }) && same(baseline[26], { id: 'bow', count: 1 }) && same(baseline[27], { id: 'arrow', count: 40 }) && same(baseline[28], { id: 'pickaxe', count: 1 }) && same(baseline[29], { id: 'door', count: 3 }) && same(baseline[0], { id: 'ladder', count: 5 }) && same(baseline[1], { id: 'furnace', count: 6 }) && same(baseline[2], { id: 'code_lock', count: 3 }) && same(baseline[3], { id: 'rifle', count: 1 }) && same(baseline[4], { id: 'uzi', count: 1 }) && same(baseline[5], { id: 'rifle_bullets', count: 128 }) && same(baseline[6], { id: '9mm_bullets', count: 128 }) && same(baseline[7], { id: 'chest', count: 3 }) && same(baseline[8], { id: 'small_chest', count: 3 }) && same(baseline[9], { id: 'field_shirt', count: 1 }) && same(baseline[10], { id: 'field_jacket', count: 1 }) && same(baseline[11], { id: 'cargo_trousers', count: 1 }) && same(baseline[12], { id: 'field_boots', count: 1 }) && same(baseline[13], { id: 'chest_rig', count: 1 }) && baseline.filter(Boolean).length === 20,
    { baseline: baseline.map((v, i) => v ? [i, v.id, v.count] : null).filter(Boolean) });
  check('initial equipment/UI matches the default (slot 1 axe selected, hotbar icons/counts painted, bow not chambered, full health)',
    s0.started && s0.vm === 'axe' && s0.selected === 0 && s0.hotbar.every((h) => h.bg) && s0.hotbar[0].sel && s0.hotbar[3].count === 'x40' && s0.hotbar[5].count === 'x3' && s0.upper[0].bg && s0.upper[0].count === 'x5' && s0.upper[1].count === 'x6' && s0.upper[2].bg && s0.upper[2].count === 'x3' && s0.upper[3].bg && s0.upper[3].count === '' && s0.upper[4].bg && s0.upper[4].count === '' && s0.upper[5].bg && s0.upper[5].count === 'x128' && s0.upper[6].bg && s0.upper[6].count === 'x128' && s0.bow.ammo === 40 && s0.bow.chambered === 0 && s0.vitals.health === 100,
    { started: s0.started, locked: s0.locked, vm: s0.vm, selected: s0.selected, hotbar: s0.hotbar, upper: s0.upper, bow: s0.bow });

  // Give Alice a deliberately non-default carried state: remove default gear,
  // duplicate resources into odd slots, replace hotbar entries, consume ammo
  // into the bow chamber and select the bow.
  const custom = await ev(() => {
    const isl = window.__island, s = isl.inventory.slots;
    s.fill(null);
    s[0] = { id: 'stone', count: 321 }; s[5] = { id: 'metal_ore', count: 42 }; s[11] = { id: 'wood', count: 87 };
    s[24] = null; s[25] = { id: 'stone', count: 999 }; s[26] = { id: 'bow', count: 1 }; s[27] = { id: 'arrow', count: 7 }; s[28] = { id: 'wood', count: 13 }; s[29] = { id: 'furnace', count: 2 };
    isl.inventory.selectHotbar(2); // bow / selected index 2
    const started = isl.bowStart();
    return { started, items: s.map((x) => x ? { ...x } : null), bow: { ...isl.bow }, selected: isl.inventory.selected, vm: isl.vm };
  });
  await sleep(160);
  const customNow = await state();
  check('before death Alice holds a customized, depleted loadout with bow drawn/chambered, non-default hotbar selection and no default axe/plan/pickaxe/doors/ladders',
    custom.started && custom.vm === 'bow' && customNow.vm === 'bow' && customNow.selected === 2 && customNow.bow.ammo === 6 && customNow.bow.chambered === 1 && customNow.bow.drawing === true && customNow.bow.rmbHeld === true &&
    customNow.items[24] === null && customNow.items[25].id === 'stone' && customNow.items[25].count === 999 && customNow.items[26].id === 'bow' && customNow.items[27].count === 6 && customNow.items[28].id === 'wood' && customNow.items[28].count === 13 && customNow.items[29].id === 'furnace' && customNow.items[29].count === 2 && customNow.items[0].id === 'stone' && customNow.items[1] === null && customNow.items[2] === null,
    { custom: { vm: custom.vm, bow: custom.bow, items: custom.items }, now: { vm: customNow.vm, selected: customNow.selected, bow: customNow.bow } });

  // Die with that custom inventory, then really click RESPAWN.
  const died1 = await ev(() => window.__island.damagePlayer(100, 'arrow'));
  await sleep(350);
  const dead1 = await state();
  const bag1 = dead1.backpacks.find((b) => b.ownerId === dead1.id);
  check('Alice dies and leaves the customized loadout in a lootable backpack while the death screen is open',
    died1.ok && died1.dead && dead1.deathOpen && !dead1.vitals.alive && dead1.vitals.health === 0 && !!bag1 && same(bag1.items, customNow.items) && bag1.items[27].count === 6 && bag1.items[25].id === 'stone',
    { died: died1, bag: bag1 && { uid: bag1.uid, nonempty: bag1.items.filter(Boolean).length, arrow: bag1.items[27], stone: bag1.items[25] } });
  await puppeteer.clickSelector(page, '#respawn-btn');
  await sleep(800);
  const after1 = await state();
  check('after a REAL RESPAWN click every one of the 30 slots is reset to a fresh copy of the default inventory (custom stone/metal/wood vanish)',
    after1.vitals.health === 100 && after1.vitals.alive === true && !after1.deathOpen && same(after1.items, baseline) && after1.items.filter(Boolean).length === 20 && after1.items[7].id === 'chest' && after1.items[7].count === 3 && after1.items[8].id === 'small_chest' && after1.items[8].count === 3 && after1.items[0].id === 'ladder' && after1.items[0].count === 5 && after1.items[1].id === 'furnace' && after1.items[1].count === 6 && after1.items[2].id === 'code_lock' && after1.items[2].count === 3 && after1.items[3].id === 'rifle' && after1.items[3].count === 1 && after1.items[4].id === 'uzi' && after1.items[4].count === 1 && after1.items[5].id === 'rifle_bullets' && after1.items[5].count === 128 && after1.items[6].id === '9mm_bullets' && after1.items[6].count === 128 && after1.items[9].id === 'field_shirt' && after1.items[10].id === 'field_jacket' && after1.items[11].id === 'cargo_trousers' && after1.items[12].id === 'field_boots' && after1.items[13].id === 'chest_rig' && after1.items[14] === null && after1.items[24].id === 'axe' && after1.items[25].id === 'build_plan' && after1.items[26].id === 'bow' && after1.items[27].id === 'arrow' && after1.items[27].count === 40 && after1.items[28].id === 'pickaxe' && after1.items[29].id === 'door',
    { vitals: after1.vitals, items: after1.items.map((v, i) => v ? [i, v.id, v.count] : null).filter(Boolean), sameAsFresh: same(after1.items, baseline) });
  check('respawn also restores fresh equipment and UI: axe in hand/slot 1 selected, no chambered/drawn bow, full arrow stack and all hotbar/upper icons repainted',
    after1.vm === 'axe' && after1.selected === 0 && after1.bow.chambered === 0 && after1.bow.drawing === false && after1.bow.rmbHeld === false && after1.bow.ready === false && after1.bow.ammo === 40 && after1.bow.drawT === 0 && after1.bow.returnT === 0 &&
    after1.hotbar[0].sel && after1.hotbar.every((h) => h.bg) && after1.hotbar[3].count === 'x40' && after1.upper[0].count === 'x5' && after1.upper[1].count === 'x6' && after1.upper[2].count === 'x3' && after1.upper[3].bg && after1.upper[4].bg && after1.upper[5].count === 'x128' && after1.upper[6].count === 'x128',
    { vm: after1.vm, selected: after1.selected, bow: after1.bow, hotbar: after1.hotbar, upper: after1.upper });
  check('the old death backpack is not mistakenly emptied or overwritten by the respawn reset; it remains as independent loot',
    after1.backpacks.some((b) => b.uid === bag1.uid && same(b.items, customNow.items)), { backpacks: after1.backpacks.map((b) => ({ uid: b.uid, nonempty: b.items.filter(Boolean).length })) });

  // Second cycle: use some default supplies, alter a free slot, die again and
  // respawn -> must come back complete again. Also mutate a returned template
  // copy to prove each call produces new stack objects.
  const secondPrep = await ev(() => {
    const isl = window.__island, s = isl.inventory.slots;
    s[27] = { id: 'arrow', count: 3 }; s[24] = null; s[25] = null; s[26] = null; s[28] = null; s[29] = null;
    s[3] = { id: 'stone', count: 444 }; s[0] = null;
    isl.inventory.selectHotbar(1); // empty hand (plan was removed)
    const d = isl.inventory.defaults(); d[24].count = 777; d[27].count = 1; d[1] = null;
    return { defaultsStill: isl.inventory.defaults(), items: s.map((x) => x ? { ...x } : null), vm: isl.vm, selected: isl.inventory.selected };
  });
  check('defaults() returns independent fresh stacks on every call; mutating a returned copy cannot corrupt later defaults or the live inventory',
    secondPrep.defaultsStill[24].id === 'axe' && secondPrep.defaultsStill[24].count === 1 && secondPrep.defaultsStill[27].count === 40 && secondPrep.defaultsStill[1].id === 'furnace' && secondPrep.items[27].count === 3 && secondPrep.items[0] === null && secondPrep.items[3].id === 'stone' && secondPrep.vm === null && secondPrep.selected === 1,
    { defaultsAfterMutation: secondPrep.defaultsStill.map((v, i) => v ? [i, v.id, v.count] : null).filter(Boolean), liveChangedSlots: secondPrep.items.map((v, i) => v ? [i, v.id, v.count] : null).filter(Boolean) });
  const died2 = await ev(() => window.__island.damagePlayer(100, 'arrow'));
  await sleep(350);
  await puppeteer.clickSelector(page, '#respawn-btn');
  await sleep(800);
  const after2 = await state();
  check('a second death + real RESPAWN click again returns exactly the full default loadout (no depletion, deleted defaults, or added stone carried across lives)',
    died2.ok && died2.dead && after2.vitals.health === 100 && after2.vitals.alive === true && !after2.deathOpen && same(after2.items, baseline) && after2.vm === 'axe' && after2.selected === 0 && after2.bow.ammo === 40 && after2.bow.chambered === 0 && after2.hotbar[0].sel && after2.hotbar.every((h) => h.bg),
    { died: died2, vm: after2.vm, selected: after2.selected, items: after2.items.map((v, i) => v ? [i, v.id, v.count] : null).filter(Boolean), sameAsFresh: same(after2.items, baseline) });
  check('no console or page errors occurred during either death/respawn inventory reset',
    errs.length === 0, errs.slice(0, 5));

  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
