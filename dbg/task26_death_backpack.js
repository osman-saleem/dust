// Task 26 regression probe: death ragdoll limbs + lootable death backpack.
// Bob dies with known carried stacks. His standing remote avatar must vanish
// into seven independent physical limb pieces (head, arms, legs, torso, pelvis)
// that tumble to the ground and disappear ten seconds later. His full 30-slot
// inventory becomes a shared bag that stays for one hour unless emptied.
// Alice really aims at it, presses E, drags a stack out, stores her arrows,
// clicks Take All; server records and every observer update, then empty-remove.
// Run: SHOT=1 node dbg/task26_death_backpack.js  (expects http://localhost:8021)
const path = require('path');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const room = 'deathbag_' + Date.now();
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1900) : ''));
  };
  const allErrs = [];
  async function mk(name) {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720 });
    const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    await page.goto(`${BASE}/index.html?room=${room}&name=${name}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.multiplayer && window.__island.vitals && window.__island.backpacks', { timeout: 60000 });
    await page.waitForFunction('window.__island.multiplayer.online === true', { timeout: 15000 });
    await sleep(300);
    allErrs.push(errs);
    return { page, errs, name };
  }
  const ev = (p, fn, ...args) => p.page.evaluate(fn, ...args);
  const front = async (p, ms = 250) => {
    await p.page.bringToFront();
    await p.page.waitForFunction(() => document.visibilityState === 'visible', { timeout: 1800 }).catch(() => {});
    await sleep(ms);
  };
  const getState = (p) => ev(p, () => {
    const isl = window.__island, m = isl.multiplayer;
    const items = isl.inventory.slots.map((s) => s ? { id: s.id, count: s.count } : null);
    const totals = {};
    for (const s of items) if (s) totals[s.id] = (totals[s.id] || 0) + s.count;
    return {
      id: m.id, online: m.online, started: isl.started, locked: document.pointerLockElement === isl.renderer.domElement,
      pos: isl.player.pos.toArray(), vitals: isl.vitals, items, totals,
      death: { open: document.getElementById('death-screen').classList.contains('open'), message: document.getElementById('death-message').textContent },
      remotes: m.remotePlayers.map((r) => ({ id: r.id, name: r.name, ready: r.ready, x: r.x, y: r.y, z: r.z, alive: r.alive, health: r.health, diedAt: r.diedAt, corpseSpawned: r.corpseSpawned, avatarVisible: r.avatarVisible })),
      corpses: isl.corpses.active.map((r) => ({ ownerId: r.ownerId, part: r.part, pos: r.holder.position.toArray(), quat: r.holder.quaternion.toArray(), vel: r.vel.toArray(), angVel: r.angVel.toArray(), age: r.age, ttl: r.ttl, sleeping: r.sleeping, inScene: !!r.holder.parent })),
      corpseStats: isl.corpses.stats, corpseDuration: isl.corpses.duration,
      backpacks: isl.backpacks.all.map((b) => ({ uid: b.uid, ownerId: b.ownerId, ownerName: b.ownerName, x: b.x, y: b.y, z: b.z, yaw: b.yaw,
        items: b.items.map((s) => s ? { ...s } : null), createdAt: b.createdAt, expiresAt: b.expiresAt, lifetimeMs: b.expiresAt - b.createdAt,
        inScene: !!b.model.parent, modelName: b.model.name, meshCount: (() => { let n = 0; b.model.traverse((o) => { if (o.isMesh) n++; }); return n; })(), modelY: b.model.position.y })),
      bpOpen: isl.backpacks.open, bpOpenId: isl.backpacks.openId, bpConfig: isl.backpacks.config,
      upperOpen: document.getElementById('inv-upper').classList.contains('open'), bpUiOpen: document.getElementById('backpack-ui').classList.contains('open'),
      bpBackdrop: getComputedStyle(document.getElementById('backpack-ui')).display,
      prompt: document.getElementById('pickup').textContent, promptDisplay: document.getElementById('pickup').style.display,
      targetIsBackpack: !!isl.backpacks.underCrosshair(),
      targetIsArrow: !!(isl.inventory.target && isl.inventory.target.arrow),
      keysDown: Object.keys(isl.keys).filter((k) => isl.keys[k]),
      viewport: { w: window.innerWidth, h: window.innerHeight },
      cursor: getComputedStyle(document.body).cursor,
    };
  });
  const ensureControl = async (p) => {
    await front(p);
    let s = await getState(p);
    if (s.optionsOpen) { await p.page.keyboard.press('Escape'); await sleep(650); s = await getState(p); }
    if (!s.locked) { await p.page.mouse.click(640, 360); await sleep(750); }
    await sleep(120);
    return getState(p);
  };
  const totalsOf = (items) => { const o = {}; for (const s of items) if (s) o[s.id] = (o[s.id] || 0) + s.count; return o; };
  const sumTotals = (a, b) => { const o = { ...a }; for (const [k, v] of Object.entries(b)) o[k] = (o[k] || 0) + v; return o; };
  const sameTotals = (a, b) => { const keys = new Set([...Object.keys(a), ...Object.keys(b)]); for (const k of keys) if ((a[k] || 0) !== (b[k] || 0)) return false; return true; };

  // ---------- room + controlled carried inventory ----------
  const A = await mk('Alice'), B = await mk('Bob'), C = await mk('Cara');
  let sa = await ensureControl(A), sb = await ensureControl(B), sc = await getState(C);
  await ev(B, () => {
    const isl = window.__island, s = isl.inventory.slots;
    s[2] = { id: 'stone', count: 137 };
    s[3] = { id: 'wood', count: 42 };
    s[4] = { id: 'metal_ore', count: 19 };
    isl.warp(139, 73); isl.setYaw(0); isl.setPitch(0); isl.tick(0.001); isl.multiplayer.syncNow();
  });
  await sleep(350);
  const bobBefore = await getState(B), aliceBefore = await getState(A);
  sa = await ev(A, async () => {
    window.__island.multiplayer.syncNow();
    await new Promise((r) => setTimeout(r, 250));
    return null;
  }) || sa;
  check('Alice, Bob and observer Cara are online in one shared room; Bob carries a known customized inventory',
    sa.id && sb.id && sc.id && new Set([sa.id, sb.id, sc.id]).size === 3 && sa.online && sb.online && sc.online && !bobBefore.vitals.dead &&
    bobBefore.items[2].id === 'stone' && bobBefore.items[2].count === 137 && bobBefore.items[3].id === 'wood' && bobBefore.items[3].count === 42 && bobBefore.items[4].id === 'metal_ore' && bobBefore.items[4].count === 19 && bobBefore.totals.arrow === 40,
    { ids: [sa.id, sb.id, sc.id], bobTotals: bobBefore.totals, bobPos: bobBefore.pos });

  // ---------- Bob dies ----------
  await front(B, 200);
  const deathAt = Date.now();
  const died = await ev(B, () => {
    const r = window.__island.damagePlayer(100, 'arrow');
    return { r, ownParts: window.__island.corpses.active.map((q) => ({ part: q.part, ownerId: q.ownerId })), ownStats: window.__island.corpses.stats };
  });
  await B.page.waitForFunction((id) => { const b = window.__island.backpacks.all.find((q) => q.ownerId === id); return !!b; }, { timeout: 3000 }, sb.id).catch(() => {});
  await sleep(120);
  const bobDead = await getState(B);
  const labels = bobDead.corpses.filter((r) => r.ownerId === sb.id).map((r) => r.part).sort();
  check('Bob dies with the death screen and his own standing avatar is replaced by seven detached body-part physics pieces',
    died.r.ok && died.r.dead && bobDead.vitals.dead && bobDead.death.open && bobDead.corpseDuration === 10 &&
    labels.length === 7 && ['arm-left', 'arm-right', 'head', 'leg-left', 'leg-right', 'pelvis', 'torso'].every((l) => labels.includes(l)) && bobDead.corpses.filter((r) => r.ownerId === sb.id).every((r) => r.inScene && r.ttl === 10),
    { died, bobDead: { vitals: bobDead.vitals, death: bobDead.death, labels, stats: bobDead.corpseStats, duration: bobDead.corpseDuration } });

  // ---------- observer sees no standing corpse, but real falling limbs ----------
  await front(A, 40);
  const beforeParts = await getState(A);
  const bobRemote = beforeParts.remotes.find((r) => r.id === sb.id);
  const labelsA = beforeParts.corpses.filter((r) => r.ownerId === sb.id).map((r) => r.part).sort();
  check('observer Alice no longer sees Bob standing: his remote avatar is hidden and death spawned the same seven limbs locally',
    bobRemote && bobRemote.ready && bobRemote.alive === false && bobRemote.avatarVisible === false && bobRemote.corpseSpawned === true &&
    labelsA.length === 7 && ['arm-left', 'arm-right', 'head', 'leg-left', 'leg-right', 'pelvis', 'torso'].every((l) => labelsA.includes(l)),
    { bobRemote, labelsA, aliveRemotes: beforeParts.remotes });
  const partsSnap0 = await ev(A, (id) => {
    const parts = window.__island.corpses.active.filter((r) => r.ownerId === id);
    window.__t26parts = parts;
    return parts.map((r) => ({ part: r.part, pos: r.holder.position.toArray(), quat: r.holder.quaternion.toArray(), vel: r.vel.toArray(), angVel: r.angVel.toArray(), age: r.age, sleeping: r.sleeping }));
  }, sb.id);
  await sleep(380);
  const partsSnap1 = await ev(A, (id) => window.__island.corpses.active.filter((r) => r.ownerId === id).map((r) => ({ part: r.part, pos: r.holder.position.toArray(), quat: r.holder.quaternion.toArray(), vel: r.vel.toArray(), sleeping: r.sleeping, age: r.age })), sb.id);
  const partsFinal = await ev(A, async (id) => {
    const isl = window.__island;
    for (let i = 0; i < 80; i++) {
      const ps = isl.corpses.active.filter((r) => r.ownerId === id);
      if (ps.length && ps.every((r) => r.sleeping)) break;
      await new Promise((r) => setTimeout(r, 60));
    }
    return isl.corpses.active.filter((r) => r.ownerId === id).map((r) => ({ part: r.part, pos: r.holder.position.toArray(), quat: r.holder.quaternion.toArray(), vel: r.vel.toArray(), angVel: r.angVel.toArray(), half: r.half.slice(), scale: r.holder.scale.toArray(), upright: r.lastUpright, extentY: r.lastExtentY, sleeping: r.sleeping, age: r.age, ground: isl.groundAt(r.holder.position.x, r.holder.position.z) }));
  }, sb.id);
  const byPart0 = Object.fromEntries(partsSnap0.map((p) => [p.part, p]));
  const displacement = partsFinal.map((p) => ({ part: p.part, dy: +(p.pos[1] - byPart0[p.part].pos[1]).toFixed(3), moved: +Math.hypot(p.pos[0] - byPart0[p.part].pos[0], p.pos[1] - byPart0[p.part].pos[1], p.pos[2] - byPart0[p.part].pos[2]).toFixed(3), sleeping: p.sleeping, y: +p.pos[1].toFixed(3), ground: +p.ground.toFixed(3), gap: +(p.pos[1] - p.ground).toFixed(3), half: p.half.map((v) => +v.toFixed(3)), scale: p.scale, upright: +(p.upright || 0).toFixed(3), extentY: +(p.extentY || 0).toFixed(3), age: +p.age.toFixed(2), vy: +p.vel[1].toFixed(3), roll: +Math.hypot(p.angVel[0], p.angVel[1], p.angVel[2]).toFixed(3) }));
  const quatChanged = partsFinal.filter((p) => { const q0 = byPart0[p.part].quat, q1 = p.quat; return Math.abs(q0.reduce((s, v, i) => s + v * q1[i], 0)) < 0.995; }).length;
  const movedAt380 = partsSnap1.filter((p) => Math.hypot(p.pos[0] - byPart0[p.part].pos[0], p.pos[1] - byPart0[p.part].pos[1], p.pos[2] - byPart0[p.part].pos[2]) > 0.025).length;
  check('limbs have real per-piece velocities and rotate/tumble after detaching (not a static mesh swap)',
    partsSnap0.length === 7 && partsSnap1.length === 7 && partsSnap0.every((p) => Math.hypot(...p.vel) > 0.03 || Math.hypot(...p.angVel) > 0.1) && partsSnap0.filter((p) => Math.hypot(...p.vel) > 0.25).length >= 5 && movedAt380 >= 5 && quatChanged >= 5,
    { atSpawn: partsSnap0.map((p) => ({ part: p.part, vel: p.vel.map((v) => +v.toFixed(2)), y: +p.pos[1].toFixed(2) })), after380ms: partsSnap1.map((p) => ({ part: p.part, vel: p.vel.map((v) => +v.toFixed(2)), y: +p.pos[1].toFixed(2) })), movedAt380, quatChanged, final: displacement });

  // Backpack content/server-owned record visible to Alice and B.
  await A.page.waitForFunction((id) => window.__island.backpacks.all.some((b) => b.ownerId === id), { timeout: 3000 }, sb.id).catch(() => {});
  const aWithBag = await getState(A);
  const bagA = aWithBag.backpacks.find((b) => b.ownerId === sb.id);
  const expectedBackpackItems = bobBefore.items;
  const carriedMatch = !!bagA && bagA.items.length === 30 && bagA.items.every((s, i) => (!s && !expectedBackpackItems[i]) || (s && expectedBackpackItems[i] && s.id === expectedBackpackItems[i].id && s.count === expectedBackpackItems[i].count));
  check('Bob\'s death creates one visible canvas backpack in his place holding an exact copy of all 30 inventory slots',
    !!bagA && bagA.ownerId === sb.id && bagA.ownerName === 'Bob' && carriedMatch && Math.abs(bagA.x - 139) < 0.05 && Math.abs(bagA.z - 73) < 0.05 && bagA.yaw === 0 &&
    bagA.inScene && bagA.modelName === 'death-backpack' && bagA.meshCount >= 8 && bagA.modelY >= bobBefore.pos[1] - 0.05 && bagA.modelY <= bobBefore.pos[1] + 0.05,
    { bagA: bagA && { uid: bagA.uid, ownerName: bagA.ownerName, x: bagA.x, y: bagA.y, z: bagA.z, modelY: bagA.modelY, meshCount: bagA.meshCount, items: bagA.items.map((s, i) => s ? [i, s.id, s.count] : null).filter(Boolean) }, bobPos: bobBefore.pos, carriedMatch });
  check('backpack record is server-stamped with a one-hour lifetime and Alice and Bob agree on its uid/content',
    !!bagA && bagA.lifetimeMs === 3600000 && bagA.expiresAt > Date.now() && bagA.expiresAt <= Date.now() + 3600000 + 5 && bagA.createdAt >= deathAt - 50 &&
    bobDead.backpacks.some((b) => b.uid === bagA.uid && b.ownerId === sb.id) && aWithBag.bpConfig.lifetimeMs === 3600000,
    { bag: bagA && { uid: bagA.uid, createdAt: bagA.createdAt, expiresAt: bagA.expiresAt, lifetime: bagA.lifetimeMs }, now: Date.now(), bobHas: bobDead.backpacks.map((b) => b.uid) });

  // ---------- Alice physically walks up, aims, presses E ----------
  await front(A, 200);
  await ensureControl(A);
  const aimBag = await ev(A, (id) => {
    const isl = window.__island, b = isl.backpacks.all.find((q) => q.ownerId === id);
    isl.warp(b.x, b.z + 1.9); isl.tick(0.001);
    const eye = isl.camera.position, tx = b.x, ty = b.model.position.y + 0.34, tz = b.z;
    const dx = tx - eye.x, dy = ty - eye.y, dz = tz - eye.z;
    isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); isl.tick(0.001); isl.multiplayer.syncNow();
    return { eye: eye.toArray(), target: [tx, ty, tz], dist: Math.hypot(dx, dy, dz) };
  }, sb.id);
  await sleep(360);
  const aimed = await getState(A);
  check('Alice stands near the bag and the normal centre reticle targets it with a loot prompt (nothing is auto-looted)',
    aimed.promptDisplay === 'block' && /loot Bob's Backpack/.test(aimed.prompt) && aimed.targetIsBackpack === true && aimed.backpacks.length === 1 && aimed.bpOpen === false,
    { aimBag, prompt: aimed.prompt, display: aimed.promptDisplay, target: aimed.targetIsBackpack, backpacks: aimed.backpacks.length });
  if (process.env.SHOT) await A.page.screenshot({ path: path.join(__dirname, 'task26_corpse_and_backpack.png') });
  await A.page.keyboard.press('KeyE');
  await A.page.waitForFunction(() => window.__island.backpacks.open === true, { timeout: 2000 }).catch(() => {});
  await sleep(220);
  const opened = await getState(A);
  const domSlots = await ev(A, () => [...document.querySelectorAll('.backpack-slot')].map((el) => ({ i: Number(el.dataset.backpackSlot), bg: !!el.style.backgroundImage, count: el.querySelector('.bp-count').textContent, title: el.title })));
  check('real E opens Bob\'s backpack as a loot dialog with the player inventory alongside and painted storage slots',
    opened.bpOpen === true && opened.bpOpenId === bagA.uid && opened.bpUiOpen && opened.bpBackdrop === 'block' && opened.upperOpen && opened.cursor !== 'none' && opened.locked === false &&
    domSlots.length === 30 && domSlots[2].bg && domSlots[2].count === 'x137' && domSlots[2].title.includes('Stone') && domSlots[5].bg && domSlots[5].count === 'x128' && domSlots[5].title.includes('Rifle Bullets') && domSlots[7].bg === false && domSlots[24].bg === true,
    { opened: { bpOpen: opened.bpOpen, bpOpenId: opened.bpOpenId, bpUiOpen: opened.bpUiOpen, backdrop: opened.bpBackdrop, upperOpen: opened.upperOpen, cursor: opened.cursor, locked: opened.locked }, domSlots: domSlots.filter((s) => s.bg) });
  if (process.env.SHOT) await A.page.screenshot({ path: path.join(__dirname, 'task26_backpack_loot_open.png') });

  // Real mouse drag: backpack slot 2 (stone x137) -> Alice's first empty
  // upper inventory slot 7. Slots 0-6 now hold the starting supplies,
  // including Rifle, Uzi and their 128-round ammunition stacks.
  const rects = await ev(A, () => {
    const s = document.querySelector('.backpack-slot[data-backpack-slot="2"]').getBoundingClientRect();
    const d = document.querySelector('.slot[data-slot="7"]').getBoundingClientRect();
    return { from: [s.left + s.width / 2, s.top + s.height / 2], to: [d.left + d.width / 2, d.top + d.height / 2], s: [s.left, s.top, s.width, s.height], d: [d.left, d.top, d.width, d.height] };
  });
  await A.page.mouse.move(rects.from[0], rects.from[1]); await sleep(70);
  await A.page.mouse.down({ button: 'left' }); await sleep(80);
  await A.page.mouse.move(rects.to[0], rects.to[1], { steps: 12 }); await sleep(100);
  await A.page.mouse.up({ button: 'left' }); await sleep(250);
  const afterWithdraw = await getState(A);
  const bagAfterWithdraw = afterWithdraw.backpacks.find((b) => b.uid === bagA.uid);
  check('dragging a stack from the storage grid into Alice\'s inventory moves all 137 stone into her empty slot 7 and out of the bag, leaving her default gear untouched',
    afterWithdraw.items[7] && afterWithdraw.items[7].id === 'stone' && afterWithdraw.items[7].count === 137 && afterWithdraw.items[2] && afterWithdraw.items[2].id === 'code_lock' && afterWithdraw.items[3].id === 'rifle' && afterWithdraw.items[5].id === 'rifle_bullets' && bagAfterWithdraw && bagAfterWithdraw.items[2] === null && afterWithdraw.bpOpen,
    { aliceSlot7: afterWithdraw.items[7], aliceSlot2: afterWithdraw.items[2], aliceSlot3: afterWithdraw.items[3], backpack2: bagAfterWithdraw && bagAfterWithdraw.items[2], stillOpen: afterWithdraw.bpOpen });
  const bobSawLoot = await B.page.waitForFunction(({ uid }) => { const b = window.__island.backpacks.all.find((q) => q.uid === uid); return b ? { stone: b.items[2], items: b.items.filter(Boolean).length } : false; }, { timeout: 3000 }, { uid: bagA.uid }).then((h) => h.jsonValue()).catch(() => null);
  check('the looted stone stack disappears live from Bob\'s own copy and every client shares the server\'s updated storage',
    !!bobSawLoot && bobSawLoot.stone === null && (await getState(B)).backpacks.find((b) => b.uid === bagA.uid).items[2] === null,
    { bobSawLoot });

  // Real mouse drag: Alice's 40 arrows (hotbar slot 27) -> now-empty backpack slot 2.
  const rects2 = await ev(A, () => {
    const s = document.querySelector('.slot[data-slot="27"]').getBoundingClientRect();
    const d = document.querySelector('.backpack-slot[data-backpack-slot="2"]').getBoundingClientRect();
    return { from: [s.left + s.width / 2, s.top + s.height / 2], to: [d.left + d.width / 2, d.top + d.height / 2] };
  });
  await A.page.mouse.move(rects2.from[0], rects2.from[1]); await sleep(70);
  await A.page.mouse.down({ button: 'left' }); await sleep(80);
  await A.page.mouse.move(rects2.to[0], rects2.to[1], { steps: 12 }); await sleep(100);
  await A.page.mouse.up({ button: 'left' }); await sleep(250);
  const afterDeposit = await getState(A);
  const bagAfterDeposit = afterDeposit.backpacks.find((b) => b.uid === bagA.uid);
  const aliceInitialTotals = aliceBefore.totals;
  check('dragging Alice\'s arrow stack into an empty backpack slot stores it in the container and removes it from her inventory',
    afterDeposit.items[27] === null && bagAfterDeposit && bagAfterDeposit.items[2] && bagAfterDeposit.items[2].id === 'arrow' && bagAfterDeposit.items[2].count === 40 && afterDeposit.bpOpen,
    { aliceSlot27: afterDeposit.items[27], backpack2: bagAfterDeposit && bagAfterDeposit.items[2], backpackStacks: bagAfterDeposit && bagAfterDeposit.items.filter(Boolean).length });

  // Real click Take All: all remaining Bob loot + Alice's stored arrows transfer, bag empties and vanishes.
  await puppeteer.clickSelector(A.page, '#backpack-take-all');
  const emptied = await A.page.waitForFunction((uid) => { const isl = window.__island; return !isl.backpacks.all.some((b) => b.uid === uid) && !isl.backpacks.open ? { open: isl.backpacks.open, remaining: isl.backpacks.all.length } : false; }, { timeout: 4000 }, bagA.uid).then((h) => h.jsonValue()).catch(() => null);
  await sleep(220);
  const afterTake = await getState(A), bobAfterTake = await getState(B);
  const expectedAfterLoot = sumTotals(aliceInitialTotals, bobBefore.totals);
  check('Take All transfers every remaining stack, empties the bag in the same server step, and removes the world model for all clients',
    !!emptied && afterTake.bpOpen === false && afterTake.bpUiOpen === false && afterTake.upperOpen === false && afterTake.backpacks.length === 0 && bobAfterTake.backpacks.length === 0 && sameTotals(afterTake.totals, expectedAfterLoot),
    { emptied, aliceTotals: afterTake.totals, bobOriginal: bobBefore.totals, aliceOriginal: aliceInitialTotals, expectedAfterLoot, bobBackpacks: bobAfterTake.backpacks.length, open: afterTake.bpOpen });
  const modelGone = await ev(A, () => { let n = 0; window.__island.scene.traverse((o) => { if (o.name === 'death-backpack') n++; }); return n; });
  check('the empty backpack\'s canvas model is removed from the scene rather than left as an unlootable husk',
    modelGone === 0 && afterTake.bpConfig.lifetimeMs === 3600000 && afterTake.corpseDuration === 10,
    { sceneBackpackModels: modelGone });

  // ---------- ten-second limb cleanup ----------
  const cleanup = await A.page.waitForFunction(({ id, start }) => {
    const isl = window.__island, active = isl.corpses.active.filter((r) => r.ownerId === id).length;
    return active === 0 && Date.now() - start > 9000 ? { active, stats: isl.corpses.stats, elapsed: Date.now() - start, parents: (window.__t26parts || []).map((p) => ({ part: p.part, parent: !!p.holder.parent, removed: !!p.removed })) } : false;
  }, { timeout: 14000, polling: 100 }, { id: sb.id, start: deathAt }).then((h) => h.jsonValue()).catch(() => null);
  const finalPartState = cleanup || await getState(A);
  check('all seven detached limbs remain physical only for ten seconds, then disappear from the scene and registry',
    !!cleanup && cleanup.active === 0 && cleanup.parents.length === 7 && cleanup.parents.every((p) => !p.parent && p.removed) && cleanup.elapsed >= 10000 && cleanup.elapsed < 14000 && cleanup.stats.removed >= 7,
    { cleanup, corpseDuration: afterTake.corpseDuration, activeAfter: (await getState(A)).corpses.filter((r) => r.ownerId === sb.id).length });
  check('after death all limb pieces came to rest grounded and below their initial standing heights',
    partsFinal.length === 7 && partsFinal.every((p) => p.sleeping) && displacement.every((p) => p.dy < -0.08 && p.y < p.ground + 0.75) && displacement.some((p) => p.dy < -0.6),
    { displacement, finalQuatChanged: quatChanged });

  // ---------- pure Room lifetime/empty semantics (deterministic, one-hour expiry) ----------
  const { Room } = require('../server.js');
  const unit = new Room('bpunit_' + Date.now());
  try {
    const fake = { id: 'punit', name: 'Unit', color: '#fff', send() {}, player: { id: 'punit', name: 'Unit', color: '#fff', x: 4, y: 5, z: 6, yaw: 0.25, health: 100, alive: true, ready: true } };
    unit.handleOp(fake, { op: 'player:death', items: [{ id: 'stone', count: 5 }] });
    const rejectedAlive = unit.world.backpacks.size === 0;
    fake.player.health = 0; fake.player.alive = false;
    unit.handleOp(fake, { op: 'player:death', items: [] });
    const rejectedEmpty = unit.world.backpacks.size === 0;
    unit.handleOp(fake, { op: 'player:death', items: [{ id: 'stone', count: 5 }, { id: 'bogus<>', count: 2 }, null, { id: 'wood', count: 999999 }] });
    const rec = [...unit.world.backpacks.values()][0];
    const created = !!rec && rec.expiresAt - rec.createdAt === 3600000 && rec.x === 4 && rec.y === 5 && rec.z === 6 && rec.items[0].id === 'stone' && rec.items[0].count === 5 && rec.items[1] === null && rec.items[3].id === 'wood' && rec.items[3].count === 1000;
    unit.handleOp(fake, { op: 'player:death', items: [{ id: 'stone', count: 999 }] });
    const noDuplicate = unit.world.backpacks.size === 1;
    rec.expiresAt = Date.now() - 1;
    unit.tick();
    const expired = unit.world.backpacks.size === 0;
    unit.handleOp(fake, { op: 'backpack:set', items: [] });
    check('server room enforces: only dead players leave a bag, empty carries create none, records last exactly 3,600,000 ms, are not duplicated per death, and expire on tick',
      rejectedAlive && rejectedEmpty && created && noDuplicate && expired, { rejectedAlive, rejectedEmpty, created, noDuplicate, expired });
  } finally { clearInterval(unit.timer); }

  const finalA = await getState(A), finalB = await getState(B), finalC = await getState(C);
  check('no console or page errors occurred on Alice, Bob or Cara; death/loot leaves no latched movement keys',
    allErrs.every((e) => e.length === 0) && finalA.keysDown.length === 0 && finalB.keysDown.length === 0 && finalC.keysDown.length === 0,
    { errors: allErrs, keys: [finalA.keysDown, finalB.keysDown, finalC.keysDown] });

  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
