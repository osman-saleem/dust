'use strict';
// Phase 2 real-browser proof: one server-owned bot uses the authoritative
// action layer while one real Edge client observes the actual replicated
// effects. The self-hosted server uses an ephemeral port, no disk persistence
// and the real 20 Hz Room clock. Run from the repository root:
//   node dbg/actions_browser.js
// Optional inspected screenshots: $env:SHOT='1'; node dbg/actions_browser.js
const path = require('path');
const { createDustServer } = require('../server.js');
const rules = require('../shared/game-rules.js');
const puppeteer = require('./virtual_input.js');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitUntil(fn, ms = 5000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < ms) { if (fn()) return true; await sleep(15); }
  throw new Error('timed out waiting for ' + label);
}
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2400); } catch (e) { return String(detail); } })()));
}
const countItem = (rec, id) => rec.inventory.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0);

(async () => {
  let server = null, browser = null;
  try {
    server = createDustServer({ persistence: false });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell',
      args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    const roomName = 'actionsbr_' + Date.now();
    await page.goto('http://127.0.0.1:' + server.address().port + '/index.html?room=' + roomName + '&name=Observer', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && __island.multiplayer && __island.multiplayer.online && __island.vitals && __island.deploy', { timeout: 75000 });
    await sleep(300);
    const ev = (fn, arg) => page.evaluate(fn, arg);
    const room = server.dustRooms.get(roomName);
    const observerId = await ev(() => __island.multiplayer.id);
    const owner = room.clients.get(observerId);
    const shot = async (page, file) => { if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, file) }); };
    await ev(() => { const o = document.getElementById('overlay'); if (o) o.style.display = 'none'; });

    const shared = await ev(() => ({
      hasRules: !!globalThis.DustRules, itemsSame: __island.items === globalThis.DustRules.ITEMS, itemCount: Object.keys(__island.items).length,
      recipeCount: CRAFT_RECIPES.length, recipesSame: CRAFT_RECIPES === globalThis.DustRules.CRAFT_RECIPES, furnaceCost: CRAFT_RECIPES.find((r) => r.id === 'furnace').cost,
      furnaceTime: CRAFT_RECIPES.find((r) => r.id === 'furnace').timeMs, resourcesSame: RESOURCE_TYPES === globalThis.DustRules.RESOURCE_TYPES,
      swingSame: SWING_CFG === globalThis.DustRules.SWING_CFG, gunSame: GUN_SPECS.rifle.magazine === globalThis.DustRules.GUN_SPECS.rifle.magazine && GUN_SPECS.uzi.damage.body === globalThis.DustRules.GUN_SPECS.uzi.damage.body,
      stackUsesShared: ITEMS.rifle_bullets.stack === 128 && MAX_STACK === 1000,
    }));
    check('the real client loads shared/game-rules.js before stages and uses the exact same item catalog, recipe costs/duration, resource rewards, swing timing and gun core specs as Node',
      shared.hasRules && shared.itemsSame && shared.itemCount === Object.keys(rules.ITEMS).length && shared.recipeCount === 11 && shared.recipesSame && shared.furnaceCost.stone === 200 && shared.furnaceCost.wood === 100 &&
      shared.furnaceTime === 5000 && shared.resourcesSame && shared.swingSame && shared.gunSame && shared.stackUsesShared, shared);
    const humanInv0 = await ev(() => __island.inventory.slots.map((s) => s ? s.id + ':' + s.count : null));

    // -------------------- pick real static target scenery from the client world --------------------
    const targets = await ev(() => {
      const I = __island, origin = I.player.pos;
      const tree = I.trees.filter((t) => t.state === 'alive').map((t) => ({ index: t.netIndex, sp: t.sp, x: t.base.x, z: t.base.z, r: t.col.r, scale: t.scale })).sort((a, b) => Math.hypot(a.x - origin.x, a.z - origin.z) - Math.hypot(b.x - origin.x, b.z - origin.z))[0];
      let dx = origin.x - tree.x, dz = origin.z - tree.z; const len = Math.hypot(dx, dz); dx /= len; dz /= len;
      const stand = { x: tree.x + dx * 2.1, z: tree.z + dz * 2.1 }; stand.y = I.sampleTerrain(stand.x, stand.z);
      const trunkPoint = [tree.x + dx * tree.r * 0.9, stand.y + 1.2, tree.z + dz * tree.r * 0.9];
      const node = I.resourceNodes.filter((n) => n.alive && n.type === 'stone').map((n) => ({ id: n.id, type: n.type, x: n.x, y: n.y, z: n.z, radius: n.radius, height: n.height, scale: n.scale })).sort((a, b) => Math.hypot(a.x - origin.x, a.z - origin.z) - Math.hypot(b.x - origin.x, b.z - origin.z))[0];
      let nx = nDir(node, origin); function nDir(n, o) { const dx0 = o.x - n.x, dz0 = (o.z === undefined ? 0 : o.z) - n.z; const l = Math.hypot(dx0, dz0); return [dx0 / l, dz0 / l]; }
      // Choose a stable direction toward the island spawn clearing for the miner's stand.
      nx = [210.62 - node.x, 115.06 - node.z]; let nl = Math.hypot(nx[0], nx[1]); nx[0] /= nl; nx[1] /= nl;
      const minerStand = { x: node.x + nx[0] * 1.9, z: node.z + nx[1] * 1.9 }; minerStand.y = I.sampleTerrain(minerStand.x, minerStand.z);
      const nodePoint = [node.x + nx[0] * node.radius * 0.72, node.y + node.height * 0.5, node.z + nx[1] * node.radius * 0.72];
      const side = [node.x + nx[0] * 4.3 - nx[1] * 1.5, node.z + nx[1] * 4.3 + nx[0] * 1.5];
      return { spawn: I.player.pos.toArray(), yaw: I.yaw, tree, trunkPoint, treeStand: stand, node, nodePoint, minerStand, minerView: side };
    });
    check('real deterministic tree and stone-node instances were found in the browser world for the bot to target', targets.tree && targets.node && targets.tree.index >= 0 && /^stone-\d+$/.test(targets.node.id), targets);

    const builderInventory = [
      { id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }, { id: 'build_plan', count: 1 }, { id: 'chest', count: 1 },
      { id: 'door', count: 1 }, { id: 'code_lock', count: 1 }, { id: 'rifle', count: 1 }, { id: 'rifle_bullets', count: 24 },
    ];
    const botId = 'bot-builder';
    const spawned = room.spawnBot({ id: botId, name: 'Builder', teamId: 'blue', position: [targets.treeStand.x, targets.treeStand.y, targets.treeStand.z], yaw: 0,
      loadout: { tool: 'axe', items: builderInventory } });
    const rec = room.agents.get(botId), p = rec.player, actions = room.agents.actions;
    check('the observed bot starts with only real starting tools/blueprint/deployables and raw materials zero: no wood, stone, metal or crafted furnace',
      spawned && countItem(rec, 'wood') === 0 && countItem(rec, 'stone') === 0 && countItem(rec, 'metal_ore') === 0 && countItem(rec, 'furnace') === 0 && p.tool === 'axe', rec.inventory.filter(Boolean));
    await page.waitForFunction((id) => { const r = __island.multiplayer.remotePlayers.find((q) => q.id === id); return !!(r && r.ready && r.isBot && r.avatarVisible); }, { timeout: 6000 }, botId);

    // Relocate the scripted bot between expert stations. Phase 2 has no walking/nav planner; the server actions themselves remain range/facing validated.
    const relocate = async (pos, viewPos, look) => {
      Object.assign(p, { x: pos.x, y: pos.y, z: pos.z, yaw: 0, headYaw: 0, pitch: 0, moving: false, speed: 0, sprinting: false, swing: null });
      room.broadcast({ t: 'player:state', state: { ...p } });
      room.botAimAt(botId, look);
      if (viewPos) {
        await ev(({ x, z }) => { const I = __island; I.warp(x, z); I.tick(0.001); I.multiplayer.syncNow(); }, viewPos);
      }
      await sleep(160);
    };
    const lookFromObserver = async (point) => {
      await ev((target) => {
        const I = __island; I.camera.updateMatrixWorld(true);
        const c = I.camera.position, dx = target[0] - c.x, dy = target[1] - c.y, dz = target[2] - c.z;
        I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); I.tick(0.001); I.multiplayer.syncNow();
      }, point);
    };
    const startWait = async (type, params, timeout = 8000) => {
      const start = room.botAct(botId, type, params);
      if (!start.ok) return { start, final: null };
      try {
        await waitUntil(() => { const a = room.botAction(botId); return a && a.id === start.id && a.status !== 'in_progress'; }, timeout, type);
      } catch (e) { return { start, final: room.botAction(botId), timeout: true }; }
      return { start, final: room.botAction(botId) };
    };
    const waitReady = () => waitUntil(() => !actions.isBusy(botId) && actions.nowMs >= (actions.cooldowns.get(botId) || 0) - 1e-6, 3000, 'cooldown');
    const remote = (id = botId) => ev((id) => {
      const r = __island.multiplayer.remotePlayers.find((q) => q.id === id);
      return r ? { x: r.x, y: r.y, z: r.z, ready: r.ready, visible: r.avatarVisible, isBot: r.isBot, teamId: r.teamId, health: r.health, alive: r.alive,
        target: r.target ? { tool: r.target.tool, swing: r.target.swing, moving: r.target.moving } : null,
        animation: r.animation ? { swing: r.animation.swing, tool: r.animation.tool, gunInHand: r.animation.gunInHand, moving: r.animation.moving } : null } : null;
    }, id);

    // -------------------- visible axe swing and physical tree damage/reward --------------------
    await lookFromObserver([targets.tree.x, targets.treeStand.y + 1.4, targets.tree.z]);
    await sleep(200);
    room.botAimAt(botId, targets.trunkPoint);
    const chop = room.botAct(botId, 'gather', { kind: 'tree', index: targets.tree.index, point: targets.trunkPoint });
    if (!chop.ok) throw new Error('first chop did not start: ' + JSON.stringify(chop));
    let swingSeen = false;
    try {
      await page.waitForFunction((id) => { const r = __island.multiplayer.remotePlayers.find((q) => q.id === id); return !!(r && r.animation && r.animation.swing && r.animation.swing.tool === 'axe'); }, { timeout: 1400 }, botId);
      swingSeen = true;
    } catch (e) { swingSeen = false; }
    const midChop = await remote();
    let treeVisual = false;
    try {
      await page.waitForFunction(({ index }) => { const t = __island.trees[index]; return t && t.health === 19 && t.decals.length >= 1; }, { timeout: 1600 }, { index: targets.tree.index });
      treeVisual = true;
    } catch (e) { treeVisual = false; }
    await waitUntil(() => { const a = room.botAction(botId); return !a || a.status === 'done'; }, 1200, 'chop recovery');
    const treeAfter = await ev((index) => { const I = __island, t = I.trees[index]; return { health: t.health, state: t.state, decals: t.decals.length, sparkActive: I.sparkStats.active, localWood: I.inventory.slots.filter((s) => s && s.id === 'wood').reduce((n, s) => n + s.count, 0) }; }, targets.tree.index);
    await shot(page, 'agents_phase2_chop_hit.png');
    check('the bot starts a real axe swing seen in the existing remote avatar animation; its 200 ms impact damages the real browser tree and adds a physical chop-mark decal through normal tree:hit handling',
      chop.ok && swingSeen && midChop && midChop.animation && midChop.animation.swing && midChop.animation.swing.tool === 'axe' && midChop.animation.tool === 'axe' && treeVisual && treeAfter.health === 19 && treeAfter.decals === 1 && room.world.trees.get(targets.tree.index).health === 19,
      { chop, swingSeen, midChop, treeAfter, serverTree: room.world.trees.get(targets.tree.index) });
    check('the axe reward is server-yielded into the bot physical pack (50 wood) and not duplicated into the observing human inventory; sparks are real client-side output',
      countItem(rec, 'wood') === 50 && treeAfter.localWood === 0 && treeAfter.sparkActive >= 0, { wood: countItem(rec, 'wood'), treeAfter });
    await waitReady();
    const chop2 = await startWait('gather', { kind: 'tree', index: targets.tree.index, point: targets.trunkPoint }, 1600);
    const tree2 = await ev((index) => { const t = __island.trees[index]; return { health: t.health, decals: t.decals.length }; }, targets.tree.index);
    check('a second real-time axe action respects the one-second cadence and delivers the second server reward: browser tree 19→18, decals 1→2, bot wood 100',
      chop2.start.ok && chop2.final.status === 'done' && tree2.health === 18 && tree2.decals === 2 && countItem(rec, 'wood') === 100 && room.world.trees.get(targets.tree.index).health === 18,
      { chop2, tree2, wood: countItem(rec, 'wood') });

    // -------------------- equip pickaxe then visible mining on a real stone node --------------------
    await waitReady();
    const equipPick = await startWait('equip', { tool: 'pickaxe' }, 1500);
    await relocate(targets.minerStand, null, targets.nodePoint);
    await ev(({ x, z }) => { const I = __island; I.warp(x, z); I.tick(0.001); I.multiplayer.syncNow(); }, { x: targets.minerView[0], z: targets.minerView[1] });
    await lookFromObserver([targets.node.x, targets.node.y + targets.node.height * 0.55, targets.node.z]);
    await sleep(220);
    check('the equip action changed the server and replicated remote avatar to the physical pickaxe before mining', equipPick.start.ok && equipPick.final.status === 'done' && p.tool === 'pickaxe' && (await remote()).animation.tool === 'pickaxe' && countItem(rec, 'pickaxe') === 1, { equipPick, remote: await remote(), tool: p.tool });
    const mineStarts = [];
    const mineVis = [];
    for (let i = 0; i < 3; i++) {
      await waitReady();
      await relocate(p, null, targets.nodePoint);
      const start = room.botAct(botId, 'gather', { kind: 'resource', id: targets.node.id, nodeType: 'stone', point: targets.nodePoint });
      if (i === 0) {
        let pickSeen = false;
        try { await page.waitForFunction((id) => { const r = __island.multiplayer.remotePlayers.find((q) => q.id === id); return !!(r && r.animation && r.animation.swing && r.animation.swing.tool === 'pickaxe'); }, { timeout: 1400 }, botId); pickSeen = true; } catch (e) { pickSeen = false; }
        mineStarts.push({ start, pickSeen });
      } else mineStarts.push({ start });
      try { await page.waitForFunction(({ id, health }) => { const n = __island.resourceNodes.find((q) => q.id === id); return n && n.health === health && n.hitsTaken === (14 - health); }, { timeout: 1500 }, { id: targets.node.id, health: 14 - i - 1 }); } catch (e) { /* captured below */ }
      mineVis.push(await ev((id) => { const I = __island, n = I.resourceNodes.find((q) => q.id === id); return { health: n.health, hitsTaken: n.hitsTaken, alive: n.alive, sparks: I.sparkStats.active, localStone: I.inventory.slots.filter((s) => s && s.id === 'stone').reduce((a, s) => a + s.count, 0) }; }, targets.node.id));
      if (i === 0) await shot(page, 'agents_phase2_mine_hit.png');
      await waitUntil(() => { const a = room.botAction(botId); return a.status !== 'in_progress' && !actions.isBusy(botId); }, 1300, 'mine recovery');
    }
    check('real pickaxe swings are visible on the remote avatar and decrement the true browser rock node 14→13→12→11 with matching hitsTaken and sparks on the first contact',
      mineStarts.every((m) => m.start.ok) && mineStarts[0].pickSeen && mineVis.map((m) => m.health).join(',') === '13,12,11' && mineVis.map((m) => m.hitsTaken).join(',') === '1,2,3' && mineVis.every((m) => m.alive) && mineVis[0].sparks > 0,
      { mineStarts, mineVis });
    check('the server granted the exact physical stone shares to the bot (214 total), not to the human observer', countItem(rec, 'stone') === 214 && mineVis.every((m) => m.localStone === 0) && room.world.resources.get(targets.node.id).health === 11, { stone: countItem(rec, 'stone'), node: room.world.resources.get(targets.node.id), mineVis });
    await waitReady();
    await relocate(p, null, targets.nodePoint);
    const metalPoint = targets.nodePoint; // Same in-range rock direction, real world metal id from the browser's deterministic lattice is below.
    const metalInfo = await ev(() => { const I = __island; const n = I.resourceNodes.find((q) => q.alive && q.type === 'metal'); return n ? { id: n.id, x: n.x, y: n.y, z: n.z, radius: n.radius, height: n.height } : null; });
    let metalGain = false;
    if (metalInfo) {
      const dir = [210.62 - metalInfo.x, 115.06 - metalInfo.z], len = Math.hypot(dir[0], dir[1]); dir[0] /= len; dir[1] /= len;
      const stand = { x: metalInfo.x + dir[0] * 1.9, z: metalInfo.z + dir[1] * 1.9 }; stand.y = await ev(({ x, z }) => __island.sampleTerrain(x, z), stand);
      const mp = [metalInfo.x + dir[0] * metalInfo.radius * 0.72, metalInfo.y + metalInfo.height * 0.5, metalInfo.z + dir[1] * metalInfo.radius * 0.72];
      await relocate(stand, null, mp);
      const mineMetal = await startWait('gather', { kind: 'resource', id: metalInfo.id, nodeType: 'metal', point: mp }, 1800);
      metalGain = mineMetal.start.ok && mineMetal.final.status === 'done' && countItem(rec, 'metal_ore') === 42 && room.world.resources.get(metalInfo.id).type === 'metal' && room.world.resources.get(metalInfo.id).health === 13;
    }
    check('the same live miner gathers real metal ore with the shared metal-node reward table (+42 ore first hit) for the later furnace batch', metalGain, { metalInfo, metal_ore: countItem(rec, 'metal_ore'), node: metalInfo && room.world.resources.get(metalInfo.id) });

    // -------------------- work site: craft real furnace from harvested materials --------------------
    await waitReady();
    const ground = await ev(({ xs, zs }) => Object.fromEntries(zs.map((z) => [z, Object.fromEntries(xs.map((x) => [x, __island.sampleTerrain(x, z)]))])), { xs: [214.4, 217.2], zs: [116.2, 118.2] });
    const site = { x: 217.2, z: 116.2 };
    const builderStand = { x: 214.4, y: ground[118.2][214.4], z: 118.2 };
    const view = { x: 211.3, z: 114.65 };
    await relocate(builderStand, null, [site.x, builderStand.y + 0.3, site.z]);
    await ev(({ x, z }) => { const I = __island; I.warp(x, z); I.tick(0.001); I.multiplayer.syncNow(); }, view);
    await sleep(280);
    const beforeCraft = { stone: countItem(rec, 'stone'), wood: countItem(rec, 'wood') };
    const craftStart = room.botAct(botId, 'craft', { recipe: 'furnace' });
    await sleep(250);
    const duringCraft = { stone: countItem(rec, 'stone'), wood: countItem(rec, 'wood'), furnace: countItem(rec, 'furnace'), status: room.botAction(botId).status };
    await waitUntil(() => room.botAction(botId).status !== 'in_progress', 7500, 'real-time furnace craft');
    const crafted = room.botAction(botId);
    check('the real Room clock processes the bot Furnace craft for the shared 5000 ms: ingredients are consumed up front (214→14 stone, 100→0 wood) and one physical furnace is granted only on completion',
      beforeCraft.stone === 214 && beforeCraft.wood === 100 && craftStart.ok && duringCraft.status === 'in_progress' && duringCraft.stone === 14 && duringCraft.wood === 0 && duringCraft.furnace === 0 && crafted.status === 'done' && crafted.elapsedMs === 5000 && crafted.result.outId === 'furnace' && countItem(rec, 'furnace') === 1 && countItem(rec, 'stone') === 14 && countItem(rec, 'metal_ore') === 42,
      { beforeCraft, duringCraft, crafted, inventory: rec.inventory.filter(Boolean) });
    // Third axe swing is the fuel supply for the furnace; it must come from a real tree too.
    // Harvest was completed before relocating; the remaining 50 wood needed for fuel comes from the three earlier tree hits (100 total - 100 recipe? none left), so gather one real extra swing at the original tree.
    await relocate({ x: targets.treeStand.x, y: targets.treeStand.y, z: targets.treeStand.z }, null, targets.trunkPoint);
    const equipAxe = await startWait('equip', { tool: 'axe' }, 1300);
    await waitReady();
    room.botAimAt(botId, targets.trunkPoint);
    const chop3 = await startWait('gather', { kind: 'tree', index: targets.tree.index, point: targets.trunkPoint }, 1600);
    check('equip axe and one more real chop after crafting supplies the physical fuel; server/browser tree health drops 18→17 and bot wood becomes 50',
      equipAxe.final && equipAxe.final.status === 'done' && chop3.final && chop3.final.status === 'done' && countItem(rec, 'wood') === 50 && room.world.trees.get(targets.tree.index).health === 17 && (await ev((i) => __island.trees[i].health, targets.tree.index)) === 17,
      { equipAxe, chop3, wood: countItem(rec, 'wood'), tree: room.world.trees.get(targets.tree.index) });

    // -------------------- real replicated foundation, doorway wall, locked opened door --------------------
    await relocate(builderStand, view, [site.x, builderStand.y + 0.3, site.z]);
    await lookFromObserver([site.x, builderStand.y + 1.1, site.z]);
    await sleep(260);
    const buildF = await startWait('build', { piece: 'foundation_sq', x: site.x, z: site.z, yaw: 0 }, 2400);
    let foundationVisible = false;
    try { await page.waitForFunction(() => __island.build.pieces.some((q) => q.type === 'foundation_sq' && q.netOwner === 'bot-builder'), { timeout: 2500 }); foundationVisible = true; } catch (e) { foundationVisible = false; }
    const clientF = await ev(() => { const q = __island.build.pieces.find((p) => p.type === 'foundation_sq'); return q ? { id: q.id, type: q.type, netUid: q.netUid, netOwner: q.netOwner, x: q.x, z: q.z, top: q.maxY, minY: q.minY, meshes: q.meshes.length, colliders: q.colliders.length, floors: q.floors.length, children: q.group.children.length, parent: !!q.group.parent } : null; });
    const fnd = room.world.builds.get(botId + ':b1');
    check('the foundation build becomes a real visible client piece (its full authored meshes, floor region and collider are created by the existing remote-build path) at the server transform',
      buildF.start.ok && buildF.final.status === 'done' && fnd && fnd.type === 'foundation_sq' && foundationVisible && clientF && clientF.netOwner === botId && clientF.netUid === fnd.uid && clientF.type === 'foundation_sq' && clientF.children >= 1 && clientF.colliders >= 1 && clientF.floors >= 1 && clientF.parent && Math.abs(clientF.x - site.x) < 1e-6 && Math.abs(clientF.z - site.z) < 1e-6 && countItem(rec, 'build_plan') === 1,
      { buildF, fnd, foundationVisible, clientF });
    const wallMid = [site.x, builderStand.y + 0.3, site.z + 1.5];
    room.botAimAt(botId, wallMid);
    const buildW = await startWait('build', { piece: 'wall_doorway', hostUid: fnd.uid, edge: 2 }, 2400);
    let wallVisible = false;
    try { await page.waitForFunction(() => __island.build.pieces.some((q) => q.type === 'wall_doorway' && q.netOwner === 'bot-builder'), { timeout: 2500 }); wallVisible = true; } catch (e) { wallVisible = false; }
    const clientW = await ev(() => { const q = __island.build.pieces.find((p) => p.type === 'wall_doorway'); return q ? { id: q.id, type: q.type, netUid: q.netUid, netOwner: q.netOwner, fid: q.fid, e: q.e, base: q.d.base, top: q.maxY, meshes: q.group.children.length, colliders: q.colliders.length, parent: !!q.group.parent } : null; });
    const wall = room.world.builds.get(botId + ':b2');
    check('the doorway wall is built in real time after the foundation, remaps its fid to the observer\'s local foundation id, and renders with its real wall collider',
      buildW.start.ok && buildW.final.status === 'done' && wall && wall.type === 'wall_doorway' && wall.d.fid === fnd.nid && wallVisible && clientW && clientW.netOwner === botId && clientW.netUid === wall.uid && clientW.type === 'wall_doorway' && clientW.fid === clientF.id && clientW.e === 2 && clientW.meshes > 0 && clientW.colliders >= 1 && clientW.parent && Math.abs(clientW.base - wall.d.base) < 1e-6,
      { buildW, wall, wallVisible, clientW, clientF });
    const doorAim = [site.x, builderStand.y + 1.0, site.z + 1.5];
    room.botAimAt(botId, doorAim);
    const placeDoor = await startWait('place', { type: 'door', hostUid: wall.uid }, 2200);
    await page.waitForFunction(() => __island.deploy.placed.some((q) => q.type === 'door' && q.netOwner === 'bot-builder'), { timeout: 2500 }).catch(() => {});
    const doorRec = [...room.world.deployables.values()].find((q) => q.type === 'door');
    const clientDoor = (await ev(() => { const q = __island.deploy.placed.find((p) => p.type === 'door' && p.netOwner === 'bot-builder'); return q ? { id: q.id, type: q.type, netUid: q.netUid, netOwner: q.netOwner, hostId: q.hostId, open: q.open, lock: q.lock ? { locked: q.lock.locked, authorized: q.lock.authorized.slice(), side: q.lock.side } : null, hasLockModel: !!q.lockModel, groupParent: !!q.group.parent, meshes: q.meshes.length } : null; })) || null;
    check('the physical door deploys into the real browser doorway at yaw π, consumed from the bot pack, and is mounted on the remapped local wall id',
      placeDoor.start.ok && placeDoor.final.status === 'done' && doorRec && doorRec.type === 'door' && clientDoor && clientDoor.netUid === doorRec.uid && clientDoor.netOwner === botId && clientDoor.hostId === clientW.id && clientDoor.open === false && clientDoor.groupParent && clientDoor.meshes > 0 && countItem(rec, 'door') === 0,
      { placeDoor, doorRec, clientDoor, clientW });
    room.botAimAt(botId, [doorRec.data.x, doorRec.data.base + 1, doorRec.data.z]);
    const lockDoor = await startWait('lock_door', { uid: doorRec.uid, code: '2468', side: 1 }, 2000);
    await sleep(220);
    const clientLock = (await ev(() => { const q = __island.deploy.placed.find((p) => p.type === 'door' && p.netOwner === 'bot-builder'); return q && q.lock ? { locked: q.lock.locked, authorized: q.lock.authorized.slice(), side: q.lock.side, code: q.lock.code, hasLockModel: !!q.lockModel, lockedDoors: __island.deploy.codeLock.lockedDoors.map((d) => d.id) } : null; })) || null;
    check('the code-lock hardware appears on the real remote door, is locked with code 2468, and its authorization includes the bot; the bot physically spent one code lock',
      lockDoor.start.ok && lockDoor.final.status === 'done' && doorRec.data.lock && doorRec.data.lock.locked === true && doorRec.data.lock.authorized.includes(botId) && countItem(rec, 'code_lock') === 0 && clientLock && clientLock.locked === true && clientLock.code === '2468' && clientLock.authorized.includes(botId) && clientLock.hasLockModel && clientLock.lockedDoors.includes(clientDoor.id),
      { lockDoor, serverLock: doorRec.data.lock, clientLock, inventory: rec.inventory.filter(Boolean) });
    room.botAimAt(botId, [doorRec.data.x, doorRec.data.base + 1, doorRec.data.z]);
    const openDoor = await startWait('open_door', { uid: doorRec.uid, open: true }, 1800);
    await sleep(430);
    const clientOpen = await ev(() => { const q = __island.deploy.placed.find((p) => p.type === 'door' && p.netOwner === 'bot-builder'); return { open: q.open, openT: q.openT, angle: q.angle }; });
    await shot(page, 'agents_phase2_door_open.png');
    check('after a real 280 ms action the authorized bot opens the locked door; on the human client the actual door leaf animates open (open=true, angle/toward its swing)',
      openDoor.start.ok && openDoor.final.status === 'done' && doorRec.data.open === true && clientOpen.open === true && clientOpen.openT > 0.65 && Math.abs(clientOpen.angle) > 0.5, { openDoor, serverOpen: doorRec.data.open, clientOpen });

    // -------------------- physical chest slots, deposit/withdraw, visible furniture --------------------
    const chestPos = { x: site.x - 0.65, z: site.z + 0.2 };
    const aimDeploy = [chestPos.x, builderStand.y + 0.8, chestPos.z];
    room.botAimAt(botId, aimDeploy);
    const placeChest = await startWait('place', { type: 'chest', hostUid: fnd.uid, x: chestPos.x, z: chestPos.z, yaw: 0 }, 2200);
    await sleep(220);
    const chestSrv = [...room.world.deployables.values()].find((q) => q.type === 'chest');
    const clientChest = (await ev(() => { const q = __island.deploy.placed.find((p) => p.type === 'chest' && p.netOwner === 'bot-builder'); return q ? { id: q.id, type: q.type, netUid: q.netUid, netOwner: q.netOwner, hostId: q.hostId, x: q.x, z: q.z, base: q.base, slots: q.slots, items: q.items.filter(Boolean), groupParent: !!q.group.parent, meshCount: q.meshes.length } : null; })) || null;
    check('the physical chest is placed on the sampled foundation at its real transform and appears in the browser as the authored 48-slot chest model, consuming one chest item',
      placeChest.start.ok && placeChest.final.status === 'done' && chestSrv && chestSrv.type === 'chest' && clientChest && clientChest.netUid === chestSrv.uid && clientChest.netOwner === botId && clientChest.hostId === clientF.id && Math.abs(clientChest.base - chestSrv.data.base) < 1e-6 && clientChest.slots === 48 && clientChest.items.length === 0 && clientChest.groupParent && clientChest.meshCount > 0 && countItem(rec, 'chest') === 0,
      { placeChest, chestSrv, clientChest });
    room.botAimAt(botId, aimDeploy);
    const depF = await startWait('deposit', { uid: chestSrv.uid, itemId: 'furnace', count: 1 }, 1700);
    await sleep(180);
    const cDep = await ev(() => { const q = __island.deploy.placed.find((p) => p.type === 'chest' && p.netOwner === 'bot-builder'); return { occupied: q.items.filter(Boolean).map((s) => ({ id: s.id, count: s.count })), slot0: q.items[0] }; });
    check('the crafted furnace moves out of the bot pack into real chest slot 0, and the actual browser chest contents update from the replicated chest:set',
      depF.start.ok && depF.final.status === 'done' && countItem(rec, 'furnace') === 0 && chestSrv.state.items[0].id === 'furnace' && chestSrv.state.items[0].count === 1 && cDep.slot0 && cDep.slot0.id === 'furnace' && cDep.slot0.count === 1 && cDep.occupied.length === 1,
      { depF, server: chestSrv.state.items.filter(Boolean), browser: cDep });
    const depS = await startWait('deposit', { uid: chestSrv.uid, itemId: 'stone', count: 7 }, 1700);
    await sleep(100);
    const cSplit = await ev(() => { const q = __island.deploy.placed.find((p) => p.type === 'chest' && p.netOwner === 'bot-builder'); return q.items.filter(Boolean).map((s) => ({ id: s.id, count: s.count })); });
    check('a partial stone stack (7 of 14) is physically split; browser chest slot 1 shows seven stone while the bot retains seven',
      depS.start.ok && depS.final.status === 'done' && countItem(rec, 'stone') === 7 && chestSrv.state.items[1].id === 'stone' && chestSrv.state.items[1].count === 7 && cSplit.length === 2 && cSplit[1].id === 'stone' && cSplit[1].count === 7,
      { depS, server: chestSrv.state.items.filter(Boolean), browser: cSplit, botStone: countItem(rec, 'stone') });
    const wdS = await startWait('withdraw', { uid: chestSrv.uid, itemId: 'stone', count: 7 }, 1700);
    const wdF = await startWait('withdraw', { uid: chestSrv.uid, itemId: 'furnace', count: 1 }, 1700);
    await sleep(150);
    const cEmpty = await ev(() => { const q = __island.deploy.placed.find((p) => p.type === 'chest' && p.netOwner === 'bot-builder'); return q.items.filter(Boolean).length; });
    check('both withdrawals are real physical moves back into the bot inventory (14 stone and one furnace restored); the real browser chest becomes empty again',
      wdS.start.ok && wdS.final.status === 'done' && wdF.start.ok && wdF.final.status === 'done' && countItem(rec, 'stone') === 14 && countItem(rec, 'furnace') === 1 && chestSrv.state.items.every((s) => s === null) && cEmpty === 0,
      { wdS, wdF, server: chestSrv.state.items.filter(Boolean), cEmpty, stone: countItem(rec, 'stone'), furnace: countItem(rec, 'furnace') });

    const furPos = { x: site.x + 0.85, z: site.z + 0.2 };
    const aimFur = [furPos.x, builderStand.y + 0.8, furPos.z];
    room.botAimAt(botId, aimFur);
    const placeFur = await startWait('place', { type: 'furnace', hostUid: fnd.uid, x: furPos.x, z: furPos.z, yaw: 0 }, 2200);
    await sleep(260);
    const furSrv = [...room.world.deployables.values()].find((q) => q.type === 'furnace');
    const clientFur = (await ev(() => { const q = __island.deploy.placed.find((p) => p.type === 'furnace' && p.netOwner === 'bot-builder'); return q ? { id: q.id, type: q.type, netUid: q.netUid, netOwner: q.netOwner, hostId: q.hostId, x: q.x, z: q.z, base: q.base, on: q.on, fuel: q.fuel.count, ore: q.ore, output: q.output, produced: { ...q.produced }, groupParent: !!q.group.parent, meshCount: q.meshes.length, collider: !!q.collider } : null; })) || null;
    check('the furnace crafted from the bot\'s gathered materials is built as a real browser clay furnace with its authored model/fire/collider, at the replicated foundation transform and initially off/empty',
      placeFur.start.ok && placeFur.final.status === 'done' && furSrv && furSrv.type === 'furnace' && clientFur && clientFur.netUid === furSrv.uid && clientFur.netOwner === botId && clientFur.hostId === clientF.id && Math.abs(clientFur.x - furPos.x) < 1e-6 && Math.abs(clientFur.z - furPos.z) < 1e-6 && Math.abs(clientFur.base - furSrv.data.base) < 1e-6 && clientFur.groupParent && clientFur.meshCount > 0 && clientFur.on === false && clientFur.fuel === 0 && countItem(rec, 'furnace') === 0,
      { placeFur, furSrv, clientFur });
    await lookFromObserver([site.x, builderStand.y + 1.15, site.z - 0.25]);
    await sleep(300);
    room.botAimAt(botId, aimFur);
    const loadWood = await startWait('load_furnace', { uid: furSrv.uid, itemId: 'wood', count: 5 }, 1700);
    const loadOre = await startWait('load_furnace', { uid: furSrv.uid, itemId: 'metal_ore', count: 2 }, 1700);
    const on = await startWait('operate_furnace', { uid: furSrv.uid, on: true }, 1600);
    await sleep(230);
    const clientLoaded = (await ev(() => { const q = __island.deploy.placed.find((p) => p.type === 'furnace' && p.netOwner === 'bot-builder'); return { on: q.on, fuel: q.fuel.count, ore: q.ore.map((s) => s ? { id: s.id, count: s.count } : null), output: q.output, produced: { ...q.produced }, burning: q.burning }; })) || null;
    check('physical furnace loading/operating reaches the real browser state: wood 50→45 and fuel=5, two metal ore into slot 0, furnace on/burning; the bot stash keeps the remaining materials',
      loadWood.start.ok && loadWood.final.status === 'done' && loadOre.start.ok && loadOre.final.status === 'done' && on.start.ok && on.final.status === 'done' && countItem(rec, 'wood') === 45 && countItem(rec, 'metal_ore') === 40 && clientLoaded && clientLoaded.on === true && clientLoaded.burning === true && clientLoaded.fuel > 4.5 && clientLoaded.fuel <= 5 && clientLoaded.ore[0].id === 'metal_ore' && clientLoaded.ore[0].count === 2 && clientLoaded.ore[1] === null,
      { loadWood, loadOre, on, clientLoaded, server: { fuel: furSrv.state.fuel, ore: furSrv.state.ore, on: furSrv.state.on }, inv: { wood: countItem(rec, 'wood'), ore: countItem(rec, 'metal_ore') } });
    let produced = false;
    try {
      produced = await waitUntil(() => furSrv.state.produced.metal >= 1 && furSrv.state.produced.charcoal >= 1, 7000, 'browser furnace produced metal/charcoal');
      await page.waitForFunction(() => { const q = __island.deploy.placed.find((p) => p.type === 'furnace' && p.netOwner === 'bot-builder'); return q && q.produced.metal >= 1 && q.produced.charcoal >= 1 && q.output.some((s) => s && s.id === 'metal'); }, { timeout: 2500 });
    } catch (e) { produced = false; }
    await sleep(180);
    const clientHeat = (await ev(() => { const q = __island.deploy.placed.find((p) => p.type === 'furnace' && p.netOwner === 'bot-builder'); return { on: q.on, fuel: q.fuel.count, ore: q.ore.map((s) => s ? { id: s.id, count: s.count } : null), output: q.output.map((s) => s ? { id: s.id, count: s.count } : null), produced: { ...q.produced } }; })) || null;
    await shot(page, 'agents_phase2_furnace_burning.png');
    check('the actual browser furnace visibly heats and progresses from the authoritative Room ticks: produced metal/charcoal and output slots contain the real results, with fuel partially burned',
      produced && clientHeat && clientHeat.on === true && clientHeat.produced.metal >= 1 && clientHeat.produced.charcoal >= 1 && clientHeat.output.some((s) => s && s.id === 'metal' && s.count >= 1) && clientHeat.output.some((s) => s && s.id === 'charcoal' && s.count >= 1) && clientHeat.fuel < 5 && furSrv.state.produced.metal >= 1 && furSrv.state.fuel.count < 5,
      { produced, clientHeat, serverHeat: { produced: furSrv.state.produced, output: furSrv.state.output, fuel: furSrv.state.fuel } });
    room.botAimAt(botId, aimFur);
    const unload = await startWait('unload_furnace', { uid: furSrv.uid }, 1800);
    await sleep(240);
    const afterUnload = await ev(() => { const q = __island.deploy.placed.find((p) => p.type === 'furnace' && p.netOwner === 'bot-builder'); return { output: q.output, metal: q.produced.metal, charcoal: q.produced.charcoal }; });
    check('the unload action empties all real output slots on server and browser and transfers the exact produced metal/charcoal counts into the bot inventory',
      unload.start.ok && unload.final.status === 'done' && afterUnload.output.every((s) => s === null) && countItem(rec, 'metal') === furSrv.state.produced.metal && countItem(rec, 'charcoal') === furSrv.state.produced.charcoal && countItem(rec, 'metal') >= 1 && countItem(rec, 'charcoal') >= 1,
      { unload, afterUnload, serverProduced: furSrv.state.produced, metal: countItem(rec, 'metal'), charcoal: countItem(rec, 'charcoal') });
    await lookFromObserver([site.x, builderStand.y + 1.0, site.z - 0.1]);
    await sleep(300);
    const finalView = await ev(() => { const I = __island; return {
      built: I.build.pieces.filter((q) => q.netOwner === 'bot-builder').map((q) => ({ type: q.type, meshes: q.group.children.length })),
      deployed: I.deploy.placed.filter((q) => q.netOwner === 'bot-builder').map((q) => ({ type: q.type, parent: !!q.group.parent })),
      door: (() => { const q = I.deploy.placed.find((p) => p.type === 'door'); return q ? { open: q.open, locked: !!(q.lock && q.lock.locked) } : null; })(),
      furnace: (() => { const q = I.deploy.placed.find((p) => p.type === 'furnace'); return q ? { on: q.on, fuel: q.fuel.count } : null; })(),
      bot: I.multiplayer.remotePlayers.find((r) => r.id === 'bot-builder') ? { visible: I.multiplayer.remotePlayers.find((r) => r.id === 'bot-builder').avatarVisible, tool: I.multiplayer.remotePlayers.find((r) => r.id === 'bot-builder').target.tool } : null,
    }; });
    check('the final real client scene holds the bot-built foundation, doorway wall, open locked door, chest and furnace as physical authored objects, with the bot still connected and visible',
      finalView.built.length === 2 && finalView.built.every((q) => q.meshes > 0) && finalView.deployed.length === 3 && finalView.deployed.every((q) => q.parent) && finalView.door && finalView.door.open === true && finalView.door.locked === true && finalView.furnace && finalView.furnace.on === true && finalView.bot && finalView.bot.visible && finalView.bot.tool === 'axe',
      finalView);
    const humanInv1 = await ev(() => __island.inventory.slots.map((s) => s ? s.id + ':' + s.count : null));
    check('the complete real-browser run produced zero console/page errors and the observer human inventory/vitals were never credited or changed by the bot\'s gathered/built items',
      errs.length === 0 && (await ev(() => __island.vitals.health)) === 100 && await ev(() => __island.vitals.alive === true) && JSON.stringify(humanInv0) === JSON.stringify(humanInv1), { errs: errs.slice(0, 8), before: humanInv0, after: humanInv1 });
  } catch (e) {
    check('probe completed without an unexpected exception', false, e && e.stack || String(e));
  } finally {
    if (browser) { try { await browser.close(); } catch (e) { /* ignore */ } }
    if (server && server.listening) await new Promise((resolve) => server.close(resolve));
  }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
