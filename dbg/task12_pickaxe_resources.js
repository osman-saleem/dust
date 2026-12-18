// Task 12 probe: default pickaxe; three randomly scattered resource-node
// kinds sharing one geometry but distinct procedural textures; 14 pickaxe hits
// with rewards credited every hit; hold-to-repeat axe/pickaxe cadence; sparks
// on every tool hit; trees give 1000 wood total as 50 per hit.
// Run: SHOT=1 node dbg/task12_pickaxe_resources.js   (expects http://localhost:8021 serving)
const path = require('path');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 60000 });
  await sleep(300);
  const r = {};
  r.defaults = await page.evaluate(() => {
    const isl = window.__island, slots = isl.inventory.slots;
    const nodes = isl.resourceNodes;
    const stats = {};
    for (const kind of ['stone', 'metal', 'sulfur']) {
      const n = nodes.find((q) => q.type === kind), m = n.mesh.material;
      const d = m.map.image.getContext('2d').getImageData(0, 0, 256, 256).data;
      let sr = 0, sg = 0, sb = 0, dark = 0, bright = 0, yellow = 0;
      const N = 256 * 256;
      for (let k = 0; k < d.length; k += 4) {
        const rr = d[k], gg = d[k + 1], bb = d[k + 2];
        sr += rr; sg += gg; sb += bb;
        const lum = 0.2126 * rr + 0.7152 * gg + 0.0722 * bb;
        if (lum < 45) dark++;
        if (lum > 110) bright++;
        if (rr > 170 && gg > 140 && bb < 140 && rr - bb > 60) yellow++;
      }
      stats[kind] = { avg: [sr / N, sg / N, sb / N].map((v) => +v.toFixed(1)), darkFrac: +(dark / N).toFixed(3), brightFrac: +(bright / N).toFixed(3), yellowFrac: +(yellow / N).toFixed(3), roughness: m.roughness, metalness: m.metalness, mapId: m.map.uuid, materialId: m.uuid, geometryId: n.mesh.geometry.uuid };
    }
    const counts = nodes.reduce((a, n) => { a[n.type] = (a[n.type] || 0) + 1; return a; }, {});
    const near = nodes.map((n) => ({ id: n.id, type: n.type, x: +n.x.toFixed(4), z: +n.z.toFixed(4), distSpawn: +Math.hypot(n.x - isl.player.pos.x, n.z - isl.player.pos.z).toFixed(2), scale: +n.scale.toFixed(3), rot: +n.mesh.rotation.y.toFixed(3) })).filter((n) => n.distSpawn < 32);
    return {
      hotbar: slots.slice(24).map((s) => s && { id: s.id, count: s.count }), selected: isl.inventory.selected, vm: isl.vm,
      treePerHit: isl.TREE_WOOD_PER_HIT, nodeHits: isl.RESOURCE_NODE_HITS, chopHits: isl.CHOP_HITS,
      counts, total: nodes.length, stats, uniqueGeoms: new Set(nodes.map((n) => n.mesh.geometry.uuid)).size, uniqueMaps: new Set(nodes.map((n) => n.mesh.material.map.uuid)).size,
      allAlive: nodes.every((n) => n.alive && n.health === 14 && n.maxHealth === 14 && n.mesh.parent === isl.scene),
      allCollidersResource: nodes.every((n) => n.collider && n.collider.resource && isl.colliders.includes(n.collider)),
      radii: [Math.min(...nodes.map((n) => Math.hypot(n.x, n.z))), Math.max(...nodes.map((n) => Math.hypot(n.x, n.z)))].map((v) => +v.toFixed(1)),
      near,
      rewards: JSON.parse(JSON.stringify(isl.resourceTypes)),
    };
  });

  // Real pointer lock + real keys / mouse buttons for hold-to-repeat.
  await page.mouse.click(640, 360);
  await sleep(350);
  await page.keyboard.press('Digit5');
  await sleep(850);
  r.pickaxeModel = await page.evaluate(() => {
    const isl = window.__island, g = isl.vmGroup;
    return { vm: isl.vm, visible: g.visible, pos: g.position.toArray(), rot: g.rotation.toArray().slice(0, 3), children: g.children[0] ? g.children[0].children.length : 0, icon: !!document.querySelector('#hotbar .slot[data-slot="28"]').style.backgroundImage };
  });

  // ---- A. Real held LMB on a stone node: ~1.5 s per hit, no clicking ------
  r.stoneAim = await page.evaluate(async () => {
    const isl = window.__island, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const n = isl.resourceNodes.find((q) => q.id === 'stone-0');
    window.__node = n;
    isl.warp(n.x + 2.2, n.z); await sleep(220);
    const e = isl.camera.position;
    const dx = n.x - e.x, dy = n.mesh.position.y - e.y, dz = n.z - e.z;
    isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
    await sleep(300);
    window.__samples = []; window.__t0 = performance.now();
    window.__sampler = setInterval(() => {
      const stone = isl.inventory.slots.reduce((a, s) => a + (s && s.id === 'stone' ? s.count : 0), 0);
      window.__samples.push({ t: Math.round(performance.now() - window.__t0), hp: n.health, hits: n.hitsTaken, stone, sp: isl.sparkStats.totalSpawned, active: isl.sparkStats.active });
    }, 12);
    return { vm: isl.vm, node: n.id, health: n.health, dist: +Math.hypot(dx, dy, dz).toFixed(3), state: isl.swingState };
  });
  await page.mouse.down({ button: 'left' });
  await sleep(5600);
  await page.mouse.up({ button: 'left' });
  await sleep(350);
  r.pickaxeHold = await page.evaluate(() => {
    const isl = window.__island; clearInterval(window.__sampler);
    const a = window.__samples; const changes = []; let last = 0;
    for (const s of a) if (s.hits !== last) { changes.push({ t: s.t, hits: s.hits, hp: s.hp, stone: s.stone, sparks: s.sp, active: s.active }); last = s.hits; }
    return { changes, first: a[0], last: a[a.length - 1], state: isl.swingState, sparkStats: isl.sparkStats, vm: isl.vm, node: { health: window.__node.health, hits: window.__node.hitsTaken, collected: { ...window.__node.collected } } };
  });

  // Finish the same stone with direct tool contacts: every hit pays, 14 breaks.
  r.stoneFinish = await page.evaluate(async () => {
    const isl = window.__island, n = window.__node, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const sum = (id) => isl.inventory.slots.reduce((a, s) => a + (s && s.id === id ? s.count : 0), 0);
    const startHits = n.hitsTaken, spark0 = isl.sparkStats.totalSpawned, events0 = isl.sparkStats.events;
    const hist = [{ hits: startHits, health: n.health, stone: sum('stone') }];
    while (n.alive) { isl.pickaxeHit(); hist.push({ hits: n.hitsTaken, health: n.health, alive: n.alive, stone: sum('stone'), sparksDelta: isl.sparkStats.totalSpawned - spark0 }); }
    await sleep(80);
    return { startHits, hist, collected: { ...n.collected }, alive: n.alive, inScene: isl.scene.children.includes(n.mesh), colliderStill: isl.colliders.includes(n.collider), totalStone: sum('stone'), stacks: isl.inventory.slots.filter((s) => s && s.id === 'stone').map((s) => s.count), sparksDelta: isl.sparkStats.totalSpawned - spark0, eventsDelta: isl.sparkStats.events - events0, activeSparksNow: isl.sparkStats.active };
  });

  // ---- B. Metal and sulfur nodes: 14 direct contacts each, totals/splits --
  r.otherNodes = await page.evaluate(async () => {
    const isl = window.__island, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const inv = isl.inventory.slots;
    const reset = () => { for (let k = 0; k < inv.length; k++) inv[k] = null; inv[24] = { id: 'axe', count: 1 }; inv[25] = { id: 'build_plan', count: 1 }; inv[26] = { id: 'bow', count: 1 }; inv[27] = { id: 'arrow', count: 40 }; inv[28] = { id: 'pickaxe', count: 1 }; isl.inventory.selectHotbar(4); };
    const sum = (id) => inv.reduce((a, s) => a + (s && s.id === id ? s.count : 0), 0);
    const out = {};
    for (const [kind, id] of [['metal', 'metal-0'], ['sulfur', 'sulfur-0']]) {
      reset();
      const n = isl.resourceNodes.find((q) => q.id === id);
      isl.warp(n.x + 2.2, n.z); await sleep(220);
      const e = isl.camera.position;
      const dx = n.x - e.x, dy = n.mesh.position.y - e.y, dz = n.z - e.z;
      isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
      await sleep(300);
      const ids = Object.keys(n.rewards);
      const spark0 = isl.sparkStats.totalSpawned, events0 = isl.sparkStats.events;
      const hist = [{ hits: 0, health: n.health, totals: Object.fromEntries(ids.map((x) => [x, 0])) }];
      let eachHitPositive = true;
      for (let h = 1; h <= 14; h++) {
        const before = Object.fromEntries(ids.map((x) => [x, sum(x)]));
        isl.pickaxeHit();
        const totals = Object.fromEntries(ids.map((x) => [x, sum(x) - before[x]]));
        const cumulative = Object.fromEntries(ids.map((x) => [x, sum(x)]));
        if (!(Object.values(totals).some((v) => v > 0))) eachHitPositive = false;
        hist.push({ hits: h, health: n.health, alive: n.alive, gained: totals, totals: cumulative, collected: { ...n.collected }, sparksDelta: isl.sparkStats.totalSpawned - spark0 });
      }
      await sleep(80);
      out[kind] = { nodeId: id, hist, eachHitPositive, collected: { ...n.collected }, alive: n.alive, inScene: isl.scene.children.includes(n.mesh), colliderStill: isl.colliders.includes(n.collider), finalSums: Object.fromEntries(ids.map((x) => [x, sum(x)])), stacks: Object.fromEntries(ids.map((x) => [x, inv.filter((s) => s && s.id === x).map((s) => s.count)])), sparksDelta: isl.sparkStats.totalSpawned - spark0, eventsDelta: isl.sparkStats.events - events0, activeSparksNow: isl.sparkStats.active, lastTool: isl.sparkStats.lastTool, lastTarget: isl.sparkStats.lastTarget };
    }
    return out;
  });

  // ---- C. Axe: real hold ~1 s per hit and 50 wood each; 20 hits →1000 ----
  r.axeAim = await page.evaluate(async () => {
    const isl = window.__island, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const inv = isl.inventory.slots;
    for (let k = 0; k < inv.length; k++) inv[k] = null;
    inv[24] = { id: 'axe', count: 1 }; inv[25] = { id: 'build_plan', count: 1 }; inv[26] = { id: 'bow', count: 1 }; inv[27] = { id: 'arrow', count: 40 }; inv[28] = { id: 'pickaxe', count: 1 };
    isl.inventory.setLocked(true); isl.inventory.selectHotbar(0);
    const t = isl.trees.find((x) => x.state === 'alive' && !isl.trees.some((y) => y !== x && Math.hypot(y.base.x - x.base.x, y.base.z - x.base.z) < 12));
    window.__tree = t;
    let dx = isl.cabin.x - 24 - t.base.x, dz = isl.cabin.z - t.base.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const D = 0.3 * t.scale + 1.2;
    isl.warp(t.base.x + dx * D, t.base.z + dz * D); await sleep(240);
    const e = isl.camera.position;
    isl.setYaw(Math.atan2(-(t.base.x - e.x), -(t.base.z - e.z))); isl.setPitch(0);
    await sleep(300);
    window.__samples = []; window.__t0 = performance.now();
    window.__sampler = setInterval(() => {
      const wood = isl.inventory.slots.reduce((a, s) => a + (s && s.id === 'wood' ? s.count : 0), 0);
      window.__samples.push({ t: Math.round(performance.now() - window.__t0), hp: t.health, wood, sp: isl.sparkStats.totalSpawned, events: isl.sparkStats.events });
    }, 12);
    return { vm: isl.vm, treeIndex: isl.trees.indexOf(t), treeHealth: t.health, dist: +isl.player.pos.distanceTo(t.base).toFixed(3), maxHealth: isl.CHOP_HITS, sparkBefore: isl.sparkStats.totalSpawned, eventsBefore: isl.sparkStats.events };
  });
  await page.mouse.down({ button: 'left' });
  await sleep(3650);
  await page.mouse.up({ button: 'left' });
  await sleep(320);
  r.axeHold = await page.evaluate(() => {
    const isl = window.__island; clearInterval(window.__sampler);
    const a = window.__samples, changes = []; let last = 20;
    for (const s of a) if (s.hp !== last) { changes.push({ t: s.t, health: s.hp, wood: s.wood, sparks: s.sp, events: s.events }); last = s.hp; }
    return { changes, first: a[0], last: a[a.length - 1], state: isl.swingState, vm: isl.vm, sparkStats: isl.sparkStats, treeHealth: window.__tree.health };
  });
  r.axeFinish = await page.evaluate(async () => {
    const isl = window.__island, t = window.__tree, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const sumWood = () => isl.inventory.slots.reduce((a, s) => a + (s && s.id === 'wood' ? s.count : 0), 0);
    const spark0 = isl.sparkStats.totalSpawned, events0 = isl.sparkStats.events;
    const hist = [{ health: t.health, wood: sumWood() }];
    let guard = 0;
    while (t.health > 0 && guard++ < 30) { isl.chopHit(); hist.push({ health: t.health, wood: sumWood(), state: t.state, sparksDelta: isl.sparkStats.totalSpawned - spark0 }); }
    await sleep(80);
    return { hist, health: t.health, state: t.state, totalWood: sumWood(), stacks: isl.inventory.slots.filter((s) => s && s.id === 'wood').map((s) => s.count), sparkStats: isl.sparkStats, sparksDelta: isl.sparkStats.totalSpawned - spark0, eventsDelta: isl.sparkStats.events - events0, decals: t.decals.length };
  });

  if (process.env.SHOT) {
    const sp = await browser.newPage();
    await sp.setViewport({ width: 1280, height: 720 });
    await sp.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await sp.waitForFunction('window.__island && window.__island.build', { timeout: 60000 });
    await sleep(300);
    await sp.mouse.click(640, 360);
    await sleep(350);
    await sp.keyboard.press('Digit5');
    await sleep(1800); // pickaxe toast fades: nodes + new default viewmodel
    await sp.screenshot({ path: path.join(__dirname, 'task12_pickaxe_nodes.png') });
    // Close-up on the nearby stone node, then catch the first hit's sparks.
    await sp.evaluate(async () => {
      const isl = window.__island, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
      const n = isl.resourceNodes.find((q) => q.id === 'stone-0');
      isl.warp(n.x + 2.2, n.z); await sleep(220);
      const e = isl.camera.position, dx = n.x - e.x, dy = n.mesh.position.y - e.y, dz = n.z - e.z;
      isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); await sleep(300);
    });
    await sp.evaluate(() => window.__island.swing());
    await sleep(330);
    await sp.screenshot({ path: path.join(__dirname, 'task12_pickaxe_sparks.png') });
    // Switch to the axe and capture sparks from a real trunk hit too.
    await sp.keyboard.press('Digit1');
    await sleep(1700); // pickaxe cadence recovery + let the 'Axe' selection toast fade
    await sp.evaluate(async () => {
      const isl = window.__island, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
      const t = isl.trees.find((x) => x.state === 'alive' && !isl.trees.some((y) => y !== x && Math.hypot(y.base.x - x.base.x, y.base.z - x.base.z) < 12));
      let dx = isl.cabin.x - 24 - t.base.x, dz = isl.cabin.z - t.base.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      const D = 0.3 * t.scale + 1.2;
      isl.setDayTime(0.30); isl.warp(t.base.x + dx * D, t.base.z + dz * D); await sleep(240);
      const e = isl.camera.position; isl.setYaw(Math.atan2(-(t.base.x - e.x), -(t.base.z - e.z))); isl.setPitch(0); await sleep(300);
    });
    await sp.evaluate(() => window.__island.swing());
    await sleep(330);
    await sp.screenshot({ path: path.join(__dirname, 'task12_axe_sparks.png') });
    await sp.close();
  }

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  const D = r.defaults, S = D.stats, PH = r.pickaxeHold, SF = r.stoneFinish, M = r.otherNodes.metal, U = r.otherNodes.sulfur, AH = r.axeHold, AF = r.axeFinish;
  const near = (v, t, tol) => v !== undefined && v !== null && Math.abs(v - t) <= tol;
  const gaps = (arr) => arr.slice(1).map((x, i) => (x.t - arr[i].t) / 1000);
  const pkGaps = PH.changes ? gaps(PH.changes) : [];
  const axGaps = AH.changes ? gaps(AH.changes) : [];
  const sumHistLast = (h,key) => h[h.length - 1][key];
  const checks = [
    ['default hotbar now includes pickaxe in slot 5 alongside axe, plan, bow and arrows x40', D.hotbar[0].id === 'axe' && D.hotbar[1].id === 'build_plan' && D.hotbar[2].id === 'bow' && D.hotbar[3].id === 'arrow' && D.hotbar[3].count === 40 && D.hotbar[4].id === 'pickaxe' && D.hotbar[4].count === 1 && D.selected === 0],
    ['key 5 equips a visible warm-haft/steel-head pickaxe viewmodel with its own hotbar icon', r.pickaxeModel.vm === 'pickaxe' && r.pickaxeModel.visible && r.pickaxeModel.children >= 8 && r.pickaxeModel.icon && near(r.pickaxeModel.rot[0], 0.13, 1e-4) && near(r.pickaxeModel.rot[1], -1.53, 1e-4)],
    ['three resource kinds spawn randomly across the island: 20 stone +20 metal +20 sulfur =60 nodes', D.total === 60 && D.counts.stone === 20 && D.counts.metal === 20 && D.counts.sulfur === 20 && D.radii[1] > 1800 && D.radii[1] <= 2600],
    ['all 60 nodes start alive with14/14 health, in scene, with resource colliders; unique random positions', D.allAlive && D.allCollidersResource && new Set(D.near.map((n) => n.x + ',' + n.z)).size === D.near.length && D.near.length >= 9],
    ['some of every kind are discoverable near spawn (all three in the <32m sample including the opening clearing)', D.near.some((n) => n.type === 'stone') && D.near.some((n) => n.type === 'metal') && D.near.some((n) => n.type === 'sulfur') && new Set(D.near.map((n) => n.type)).size === 3],
    ['all resource nodes reuse exactly the same single 3D geometry object', D.uniqueGeoms === 1 && S.stone.geometryId === S.metal.geometryId && S.metal.geometryId === S.sulfur.geometryId],
    ['three distinct procedural textures/materials carry the types', D.uniqueMaps === 3 && S.stone.mapId !== S.metal.mapId && S.metal.mapId !== S.sulfur.mapId && S.stone.mapId !== S.sulfur.mapId],
    ['stone is neutral mid-grey with fine flecks, no dark metal streaks or yellow sulfur veins', near(S.stone.avg[0], S.stone.avg[1], 16) && near(S.stone.avg[1], S.stone.avg[2], 16) && S.stone.avg[0] > 120 && S.stone.darkFrac < 0.01 && S.stone.yellowFrac < 0.005],
    ['metal is a darker grey with abundant even darker streaks and bright shiny glints; lower roughness/more metallic', S.metal.avg[0] < 80 && S.metal.avg[1] < 90 && S.metal.avg[2] < 100 && S.metal.darkFrac > 0.2 && S.metal.brightFrac > 0.02 && S.metal.avg[1] < S.stone.avg[1] - 50 && S.metal.roughness < 0.35 && S.metal.metalness > 0.3 && S.metal.yellowFrac < 0.005],
    ['sulfur is a grey rock crossed by clearly yellow veins', S.sulfur.yellowFrac > 0.15 && S.sulfur.avg[0] > S.sulfur.avg[2] + 30 && S.sulfur.avg[1] > S.sulfur.avg[2] + 20 && S.sulfur.roughness > 0.6 && S.sulfur.darkFrac < 0.01],
    ['real held LMB pickaxe swings automatically (no re-click): multiple hits at ~1.5 seconds apart', PH.changes.length >= 4 && pkGaps.length >= 3 && pkGaps.every((g) => g >= 1.33 && g <= 1.68) && PH.state.primaryHeld === false],
    ['each real pickaxe hit immediately gives stone: first four hits produce 71,71,71,72 (cumulative71→285) and sparks every hit', PH.changes[0].stone === 71 && PH.changes[1].stone === 142 && PH.changes[2].stone === 214 && PH.changes[3].stone === 285 && PH.changes.every((c) => c.active > 0) && PH.sparkStats.lastTool === 'pickaxe' && PH.sparkStats.lastTarget === 'stone'],
    ['stone node takes14 pickaxe hits total: health1→0, alive→false, mesh removed from scene, collider removed, total exactly1000 stone', SF.startHits === 4 && SF.hist.length === 11 && SF.hist[0].health === 10 && SF.hist[10].health === 0 && SF.collected.stone === 1000 && SF.totalStone === 1000 && SF.alive === false && !SF.inScene && !SF.colliderStill && SF.hist.slice(1).every((h) => h.stone > SF.hist[SF.hist.indexOf(h) - 1].stone)],
    ['stone: every one of the14 hits credits inventory before break; gained sequence totals1000 across stacks', SF.hist.slice(1).every((h, i) => h.stone - SF.hist[i].stone >= 71) && SF.stacks.reduce((a, b) => a + b, 0) === 1000 && SF.sparksDelta === 140 && SF.eventsDelta === 10],
    ['metal node every hit gives metal ore immediately and total reaches exactly600 metal ore +2 high quality metal ore', M.hist.length === 15 && M.eachHitPositive && M.hist.every((h, i) => i === 0 || (h.totals.metal_ore > M.hist[i - 1].totals.metal_ore && h.totals.metal_ore === Math.floor(600 * i / 14))) && M.finalSums.metal_ore === 600 && M.finalSums.high_quality_metal_ore === 2 && M.collected.metal_ore === 600 && M.collected.high_quality_metal_ore === 2 && M.hist[7].collected.high_quality_metal_ore === 1],
    ['metal node breaks only on hit14 and disappears; sparks are larger bursts on hard metal', M.hist.filter((h) => h.alive === false).length === 1 && M.hist[14].alive === false && M.hist[13].alive === true && !M.inScene && !M.colliderStill && M.sparksDelta === 252 && M.eventsDelta === 14 && M.lastTool === 'pickaxe' && M.lastTarget === 'metal'],
    ['sulfur node each hit gives sulfur ore immediately and total reaches exactly300 sulfur ore over14 hits', U.hist.length === 15 && U.eachHitPositive && U.hist.every((h, i) => i === 0 || (h.totals.sulfur_ore > U.hist[i - 1].totals.sulfur_ore && h.totals.sulfur_ore === Math.floor(300 * i / 14))) && U.finalSums.sulfur_ore === 300 && U.collected.sulfur_ore === 300 && U.stacks.sulfur_ore.reduce((a, b) => a + b, 0) === 300],
    ['sulfur node breaks on14th hit, removed from scene/colliders, sparks each hit', U.alive === false && U.hist[13].alive === true && U.hist[14].alive === false && !U.inScene && !U.colliderStill && U.sparksDelta === 196 && U.eventsDelta === 14 && U.lastTarget === 'sulfur'],
    ['real held LMB axe swings automatically around once per second (no re-click)', AH.vm === 'axe' && AH.changes.length >= 4 && axGaps.length >= 3 && axGaps.every((g) => g >= 0.84 && g <= 1.18) && AH.state.primaryHeld === false],
    ['every real axe hit gives50 wood and sparks immediately at the trunk', AH.changes[0].wood === 50 && AH.changes[1].wood === 100 && AH.changes[2].wood === 150 && AH.changes[3].wood === 200 && AH.changes.every((c) => c.events >= 1 && c.sparks >= 15) && AH.sparkStats.lastTool === 'axe' && AH.sparkStats.lastTarget === 'tree'],
    ['tree remains20 axe hits total and yields exactly1000 wood including the felling hit (50 each)', D.treePerHit === 50 && D.chopHits === 20 && AF.hist[0].wood === 200 && AF.hist.length === 17 && AF.health === 0 && AF.state === 'falling' && AF.totalWood === 1000 && AF.hist.every((h, i) => i === 0 || h.wood - AF.hist[i - 1].wood === 50) && AF.stacks.reduce((a, b) => a + b, 0) === 1000],
    ['axe sparks fire on every one of the20 contacts including the final felling hit', r.axeAim.sparkBefore !== undefined && AH.sparkStats.totalSpawned - r.axeAim.sparkBefore === 60 && AH.sparkStats.events - r.axeAim.eventsBefore === 4 && AF.eventsDelta === 16 && AF.sparksDelta === 240 && AF.decals === 20],
    ['no page errors', errs.length === 0],
  ];
  let failures = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failures++; }
  console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + ' (' + (checks.length - failures) + '/' + checks.length + ')');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
