'use strict';
// Phase 2 authoritative action primitives: deterministic server-only harness.
// Run from repository root: node dbg/actions_unit.js
// One real browser is NOT needed here; dbg/actions_browser.js checks visible
// replicated effects. Furnace smelting uses the real Room timer for a few
// seconds; all other actions advance on the deterministic action clock.
const assert = require('assert');
const { Room } = require('../server/room');
const rules = require('../shared/game-rules');
const P = require('../shared/building-pieces');
const config = require('../server/config');
const furnace = require('../server/furnace');

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2200); } catch (e) { return String(detail); } })()));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitUntil(fn, ms = 7000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < ms) { if (fn()) return true; await sleep(20); }
  throw new Error('timeout waiting for ' + label);
}
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const count = (rec, id) => rec.inventory.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0);
const itemsOf = (rec) => Object.fromEntries(rec.inventory.filter(Boolean).map((s) => [s.id, (count(rec, s.id))]));
const item = (rec, id) => rec.inventory.find((s) => s && s.id === id) || null;
const chestStacks = (rec) => rec.state.items.filter(Boolean);

const rooms = [];
function makeRoom(name) { const r = new Room(name); rooms.push(r); clearInterval(r.timer); return r; }
function advance(room, ms) {
  let left = Math.max(0, ms) / 1000;
  while (left > 1e-9) { const sec = Math.min(left, 0.25); room.agents.actions.tick(sec); left -= sec; }
}
function finishCooldown(room, botId) {
  const wait = room.agents.actions.cooldowns.get(botId) - room.agents.actions.nowMs;
  if (wait > 0) advance(room, Math.ceil(wait));
}

(async () => {
  try {
    // -------------------- shared rules and server parity --------------------
    check('shared/game-rules.js is the single Node/browser catalog for items, recipes, resource yields, tool swings and core firearm specs',
      rules.MAX_STACK === 1000 && Object.keys(rules.ITEMS).length === 38 && rules.ITEMS.cloth.stack === 1000 && rules.ITEMS.bandage.stack === 1000 && rules.ITEMS.c4.stack === 1000 && rules.ITEMS.berries.food === true && rules.BERRY_REGROW_MS === 300000 && rules.BERRY_EAT_MS === 1000 && rules.ITEMS.rifle_bullets.stack === 128 && rules.ITEMS['9mm_bullets'].stack === 128 &&
      rules.CRAFT_RECIPES.length === 25 && rules.CRAFT_RECIPES.find((r) => r.id === 'c4').cost.gunpowder === 2000 && rules.C4_FUSE_MS === 7000 && P.buildC4Hits('wood') === 1 && P.buildC4Hits('high_quality_metal') === 8 && P.doorC4Hits('armored_door') === 2 && rules.CRAFT_RECIPES.find((r) => r.id === 'bandage').cost.cloth === 5 && rules.BANDAGE_APPLY_MS === 3000 && rules.BANDAGE_HEAL === 5 && rules.CRAFT_RECIPES.find((r) => r.id === 'furnace').cost.stone === 200 && rules.CRAFT_RECIPES.find((r) => r.id === 'furnace').cost.wood === 100 &&
      // Building-piece/tier manifest: doors/chests are ordinary producible items, structural costs/tier rules live in shared/building-pieces.js.
      rules.CRAFT_RECIPES.find((r) => r.id === 'door').cost.wood === 300 && rules.CRAFT_RECIPES.find((r) => r.id === 'metal_door').cost.metal === 250 && rules.CRAFT_RECIPES.find((r) => r.id === 'armored_door').cost.high_quality_metal === 25 && rules.CRAFT_RECIPES.find((r) => r.id === 'hammer').cost.wood === 100 && rules.CRAFT_RECIPES.find((r) => r.id === 'chest').cost.wood === 250 && rules.CRAFT_RECIPES.find((r) => r.id === 'small_chest').cost.wood === 100 &&
      P.buildCost('foundation_sq', 'wood').wood === 200 && P.buildCost('wall', 'wood').wood === 200 && P.buildCost('floor_sq', 'wood').wood === 100 && P.buildCost('floor_tri', 'wood').wood === 50 && P.buildCost('u_stairs', 'wood').wood === 100 && rules.BUILD_COSTS === undefined && rules.C4_BUILD_DAMAGE === undefined &&
      rules.CRAFT_RECIPES.every((r) => r.timeMs === 5000) && rules.CRAFT_RECIPES.find((r) => r.id === 'rifle_ammo').outCount === 3 &&
      rules.RESOURCE_NODE_HITS === 14 && rules.RESOURCE_TYPES.stone.rewards.stone === 1000 && rules.RESOURCE_TYPES.metal.rewards.metal_ore === 600 &&
      rules.RESOURCE_TYPES.high_quality_metal.rewards.high_quality_metal_ore === 20 && rules.TREE_WOOD_PER_HIT === 50 && rules.SWING_CFG.axe.interval === 1 && rules.SWING_CFG.pickaxe.impact === 0.46 &&
      // New starter/stone tools + new deployables live in the same shared tables.
      ['rock', 'torch', 'stone_axe', 'stone_pickaxe', 'sleeping_bag', 'tool_cupboard'].every((id) => !!rules.ITEMS[id] && rules.ITEMS[id].name) &&
      rules.CRAFT_RECIPES.find((r) => r.id === 'rock').cost.stone === 10 && rules.CRAFT_RECIPES.find((r) => r.id === 'torch').cost.cloth === 5 &&
      rules.CRAFT_RECIPES.find((r) => r.id === 'stone_axe').cost.wood === 200 && rules.CRAFT_RECIPES.find((r) => r.id === 'stone_axe').cost.stone === 100 &&
      rules.CRAFT_RECIPES.find((r) => r.id === 'stone_pickaxe').cost.wood === 200 && rules.CRAFT_RECIPES.find((r) => r.id === 'stone_pickaxe').cost.stone === 100 &&
      rules.CRAFT_RECIPES.find((r) => r.id === 'sleeping_bag').cost.cloth === 30 && rules.CRAFT_RECIPES.find((r) => r.id === 'tool_cupboard').cost.wood === 1000 &&
      rules.TOOL_TABLE.rock.yield === 0.5 && rules.TOOL_TABLE.stone_axe.yield === 0.75 && rules.TOOL_TABLE.stone_pickaxe.yield === 0.75 &&
      rules.toolSwingInterval('rock', 'node') === 2.1 && rules.toolSwingInterval('stone_axe', 'tree') === 0.8 && rules.toolSwingInterval('stone_pickaxe', 'node') === 1.2 &&
      rules.toolCanHarvest('rock', 'tree') && rules.toolCanHarvest('rock', 'node') && !rules.toolCanHarvest('stone_axe', 'node') &&
      config.GUN_SPECS === rules.GUN_SPECS && config.GUN_SPECS.rifle.magazine === 16 && config.GUN_SPECS.rifle.damage.headshot === 50 && config.GUN_SPECS.uzi.range === 180 &&
      config.ITEM_STACK_LIMITS.rifle_bullets === rules.ITEMS.rifle_bullets.stack && config.ITEM_STACK_LIMITS.gunpowder === 1000,
      { items: Object.keys(rules.ITEMS).length, recipes: rules.CRAFT_RECIPES.length, gun: config.GUN_SPECS });

    // -------------------- setup: physical bot inventory and a real observer --------------------
    const r = makeRoom('actions_unit_chain');
    let viewerCounter = 0;
    function viewer(room, name) {
      viewerCounter++;
      const id = 'pactview' + String(viewerCounter).padStart(4, '0');
      const c = { id, name, color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: name, guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null,
        send(m) { this.sent.push(m); } };
      room.join(c); c.sent.length = 0;
      return c;
    }
    const watch = viewer(r, 'Watcher');
    const bot = r.spawnBot({ id: 'bot-builder', name: 'Builder', teamId: 'blue', position: [0, 10, 0], yaw: 0,
      loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }, { id: 'build_plan', count: 1 },
        { id: 'chest', count: 1 }, { id: 'door', count: 1 }, { id: 'code_lock', count: 1 }, { id: 'rifle', count: 1 }, { id: 'rifle_bullets', count: 24 }] } });
    const rec = r.agents.get(bot.id), p = rec.player, actions = r.agents.actions;
    const act = (type, params) => r.botAct(bot.id, type, params);
    const last = () => r.botAction(bot.id);
    const botStates = () => watch.sent.filter((m) => m.t === 'player:state' && m.state && m.state.id === bot.id);
    check('a spawned bot owns a real 30-slot physical inventory (the existing loadout.items) and starts with its held tool',
      rec.inventory === rec.loadout.items && rec.inventory.length === 30 && count(rec, 'axe') === 1 && count(rec, 'chest') === 1 && count(rec, 'furnace') === 0 && p.tool === 'axe',
      rec.inventory.filter(Boolean));
    check('unknown actions are rejected cleanly without occupying the bot', act('dance', {}).ok === false && act('dance', {}).reason === 'unknown_action' && !actions.isBusy(bot.id), act('dance', {}));

    // -------------------- gather: precondition failures, windup, impact, recovery, cooldown --------------------
    const withAxe = act('gather', { kind: 'resource', id: 'stone-42', nodeType: 'stone', point: [0, 11.2, -2] });
    check('gather rejects the wrong held tool before starting any swing or cooldown', withAxe.ok === false && withAxe.reason === 'wrong_tool' && withAxe.detail.expected === 'pickaxe' && withAxe.detail.held === 'axe' && !actions.isBusy(bot.id) && !actions.cooldowns.has(bot.id), withAxe);
    p.yaw = 0; p.headYaw = 0; p.pitch = 0;
    // The room owns the target's existence/position before any swing: tree 7
    // is a real world record (the action no longer invents one on impact).
    r.world.trees.set(7, { health: config.CHOP_HITS, state: 'alive', x: 0, y: 10.8, z: -2 });
    const behind = act('gather', { kind: 'tree', index: 7, point: [0, 11.3, 2] });
    r.botAimAt(bot.id, [0, 11.3, -5]);
    const far = act('gather', { kind: 'tree', index: 7, point: [0, 11.3, -5] });
    check('gather validates authoritative eye-to-hit-point reach and facing before consuming a swing', behind.ok === false && behind.reason === 'not_facing' && far.ok === false && far.reason === 'out_of_range' && !actions.isBusy(bot.id), { behind, far });
    const treePoint = [0, 11.3, -2];
    r.botAimAt(bot.id, treePoint);
    const chop1 = act('gather', { kind: 'tree', index: 7, point: treePoint });
    check('a valid axe chop starts as an in-progress state machine with swing pose and no immediate world/inventory mutation',
      chop1.ok && chop1.status === 'in_progress' && last().elapsedMs === 0 && last().windupMs === 200 && last().durationMs === 400 && p.swing && p.swing.tool === 'axe' && p.swing.t === 0 &&
      r.world.trees.get(7).health === config.CHOP_HITS && count(rec, 'wood') === 0 && botStates().some((m) => m.state.swing && m.state.swing.tool === 'axe'), { chop1, act: last(), swing: p.swing });
    const busy = act('equip', { tool: 'pickaxe' });
    advance(r, 100);
    const midTree = r.world.trees.get(7);
    check('mid-windup blocks another action, streams an interpolated swing, and has not applied damage or reward yet',
      busy.ok === false && busy.reason === 'busy' && busy.activeId === chop1.id && last().status === 'in_progress' && near(p.swing.t, 0.25, 0.001) && midTree.health === config.CHOP_HITS && count(rec, 'wood') === 0 &&
      botStates().some((m) => m.state.swing && near(m.state.swing.t, 0.25, 0.001)),
      { busy, swing: p.swing, midTree, wood: count(rec, 'wood') });
    advance(r, 100);
    const atImpact = botStates()[0];
    const treeHit1 = watch.sent.find((m) => m.t === 'tree:hit');
    check('the axe impact lands at 200 ms, not before: tree loses one hit, physical wood +50, one replicated tree:hit with the bot as author',
      r.world.trees.get(7).health === 19 && r.world.trees.get(7).state === 'alive' && count(rec, 'wood') === 50 && item(rec, 'wood').count === 50 &&
      last().status === 'in_progress' && near(p.swing.t, 0.5, 0.001) && treeHit1 && treeHit1.i === 7 && treeHit1.health === 19 && treeHit1.by === bot.id && treeHit1.fell === false && treeHit1.hit && treeHit1.hit.ray.length === 3,
      { tree: r.world.trees.get(7), wood: count(rec, 'wood'), action: last(), hit: treeHit1 });
    advance(r, 200);
    const firstDone = last();
    check('the swing completes its recovery at 400 ms, clears the pose, and sets the one-second start-to-start cooldown',
      firstDone.status === 'done' && firstDone.elapsedMs === 400 && firstDone.result.health === 19 && firstDone.result.gained.wood === 50 && p.swing === null && near(actions.cooldowns.get(bot.id), 1000) &&
      botStates().length > 0 && botStates()[botStates().length - 1].state.swing === null, { firstDone, swing: p.swing, cooldown: actions.cooldowns.get(bot.id) });
    const early = act('gather', { kind: 'tree', index: 7, point: treePoint });
    check('an immediate repeat swing is refused with a concrete cooldown remaining value; it does not mutate the tree or inventory',
      early.ok === false && early.reason === 'cooldown' && early.detail.remainingMs === 600 && r.world.trees.get(7).health === 19 && count(rec, 'wood') === 50, early);
    advance(r, 600);
    const chop2 = act('gather', { kind: 'tree', index: 7, point: treePoint });
    advance(r, 400);
    check('the next permitted axe hit lands after its full windup and adds another exact 50 wood', chop2.ok && last().status === 'done' && r.world.trees.get(7).health === 18 && r.world.trees.get(7).state === 'alive' && count(rec, 'wood') === 100, { action: last(), tree: r.world.trees.get(7), wood: count(rec, 'wood') });
    advance(r, 600);
    const cancelChop = act('gather', { kind: 'tree', index: 7, point: treePoint });
    advance(r, 100);
    const cancelled = r.botCancelAction(bot.id, 'test_cancel');
    check('cancelling before impact aborts cleanly: no damage, no reward, no lingering swing pose, reason recorded',
      cancelChop.ok && cancelled.ok && cancelled.status === 'cancelled' && last().status === 'cancelled' && last().reason === 'test_cancel' && p.swing === null &&
      r.world.trees.get(7).health === 18 && count(rec, 'wood') === 100 && !actions.isBusy(bot.id), { cancelChop, cancelled, action: last(), tree: r.world.trees.get(7) });

    // -------------------- equip --------------------
    const equipPick = act('equip', { tool: 'pickaxe' });
    check('equip starts a timed state change and leaves the old held tool until its impact', equipPick.ok && p.tool === 'axe' && last().status === 'in_progress', { equipPick, tool: p.tool });
    advance(r, 250);
    check('equip completes through the action clock, changes the replicated held tool, keeps the physical pickaxe in inventory',
      last().status === 'done' && last().result.tool === 'pickaxe' && p.tool === 'pickaxe' && rec.loadout.tool === 'pickaxe' && count(rec, 'pickaxe') === 1 && botStates().some((m) => m.state.tool === 'pickaxe'),
      { action: last(), tool: p.tool });
    const equipMissing = act('equip', { tool: 'furnace' });
    check('equip cannot hold an item that is not physically in the bot inventory, and rejects unknown ids', equipMissing.ok === false && equipMissing.reason === 'item_not_in_inventory' && act('equip', { tool: 'not_an_item' }).reason === 'unknown_item', equipMissing);
    finishCooldown(r, bot.id);

    // -------------------- pickaxe mining rewards are server-yielded --------------------
    const nodePoint = [0, 11.2, -2];
    r.botAimAt(bot.id, nodePoint);
    // Real authoritative world records for the two nodes this sequence mines
    // (the action runtime never invents a target on impact).
    r.world.resources.set('stone-42', { type: 'stone', health: rules.RESOURCE_NODE_HITS, hitsTaken: 0, alive: true, x: 0, y: 10.7, z: -2 });
    r.world.resources.set('metal-7', { type: 'metal', health: rules.RESOURCE_NODE_HITS, hitsTaken: 0, alive: true, x: 0, y: 10.7, z: -2 });
    const wrongNodeType = act('gather', { kind: 'resource', id: 'tree-99', nodeType: 'stone', point: nodePoint });
    const wrongNodeId = act('gather', { kind: 'resource', id: 'stone-99', nodeType: 'metal', point: nodePoint });
    check('resource gathering validates the known node kind and its typed id before starting', wrongNodeType.ok === false && wrongNodeType.reason === 'bad_resource_id' && wrongNodeId.ok === false && wrongNodeId.reason === 'bad_resource_id', { wrongNodeType, wrongNodeId });
    const stoneHits = [];
    for (let i = 0; i < 3; i++) {
      if (i) finishCooldown(r, bot.id);
      const before = count(rec, 'stone');
      const start = act('gather', { kind: 'resource', id: 'stone-42', nodeType: 'stone', point: nodePoint });
      if (i === 0) {
        advance(r, 250);
        const beforeHit = { has: r.world.resources.has('stone-42'), health: r.world.resources.get('stone-42').health, stone: count(rec, 'stone') };
        advance(r, 10);
        stoneHits.push({ start, beforeHit, atHit: { node: { ...r.world.resources.get('stone-42') }, stone: count(rec, 'stone') }, state: last().status });
        advance(r, 300);
      } else { advance(r, 560); stoneHits.push({ start, gained: count(rec, 'stone') - before, node: { ...r.world.resources.get('stone-42') } }); }
      stoneHits[i].done = last().status; stoneHits[i].after = count(rec, 'stone');
    }
    const stoneEvents = watch.sent.filter((m) => m.t === 'resource:hit');
    const stoneNode = r.world.resources.get('stone-42');
    check('pickaxe windup is 257.6 ms: no ore/stone is granted at 250 ms, then the first hit awards its exact cumulative floor share of 71 stone',
      stoneHits[0].start.ok && stoneHits[0].beforeHit.has === true && stoneHits[0].beforeHit.health === rules.RESOURCE_NODE_HITS && stoneHits[0].beforeHit.stone === 0 && stoneHits[0].atHit.node.health === 13 && stoneHits[0].atHit.node.hitsTaken === 1 && stoneHits[0].atHit.node.alive === true &&
      stoneHits[0].atHit.stone === 71 && stoneHits[0].state === 'in_progress' && stoneHits[0].done === 'done',
      stoneHits[0]);
    check('three physical pickaxe swings yield exactly 214 stone (71+71+72), update real node health/hits, and replicate normal sparks events',
      stoneHits.every((h) => h.done === 'done') && count(rec, 'stone') === 214 && stoneNode.health === 11 && stoneNode.hitsTaken === 3 && stoneNode.alive === true && stoneNode.type === 'stone' &&
      stoneEvents.length === 3 && stoneEvents.every((m, i) => m.id === 'stone-42' && m.by === bot.id && m.health === 13 - i && m.hitsTaken === i + 1 && m.alive === true && m.hit && m.hit.point) && p.tool === 'pickaxe',
      { stoneHits, stoneNode, events: stoneEvents.map((m) => ({ health: m.health, hitsTaken: m.hitsTaken, by: m.by, alive: m.alive })) });
    finishCooldown(r, bot.id);
    const metalPoint = [0, 11.2, -2];
    r.botAimAt(bot.id, [0, 11.2, -2]);
    const metalStart = act('gather', { kind: 'resource', id: 'metal-7', nodeType: 'metal', point: metalPoint });
    advance(r, 560);
    check('a metal node uses the shared reward table: first hit gives 42 metal ore and records its real type', metalStart.ok && last().status === 'done' && count(rec, 'metal_ore') === 42 && count(rec, 'high_quality_metal_ore') === 0 &&
      r.world.resources.get('metal-7').health === 13 && r.world.resources.get('metal-7').type === 'metal' && last().result.gained.metal_ore === 42, { action: last(), node: r.world.resources.get('metal-7') });
    finishCooldown(r, bot.id);
    r.world.resources.set('stone-999', { health: 0, hitsTaken: rules.RESOURCE_NODE_HITS, alive: false, type: 'stone' });
    const deadNodeStart = act('gather', { kind: 'resource', id: 'stone-999', nodeType: 'stone', point: nodePoint });
    advance(r, 560);
    check('a node that was already broken rejects a new swing at precondition time rather than consuming tool durability or cooldown', deadNodeStart.ok === false && deadNodeStart.reason === 'target_gone', deadNodeStart);

    // -------------------- third axe chop supplies fuel after craft --------------------
    const equipAxe = act('equip', { tool: 'axe' });
    advance(r, 250);
    r.botAimAt(bot.id, treePoint);
    const chop3 = act('gather', { kind: 'tree', index: 7, point: treePoint });
    advance(r, 400);
    check('re-equipping the physical axe allows another clean chop; the third granted +50 wood is real inventory now at 150',
      equipAxe.ok && last().status === 'done' && count(rec, 'wood') === 150 && r.world.trees.get(7).health === 17 && item(rec, 'wood').count === 150, { action: last(), wood: count(rec, 'wood'), tree: r.world.trees.get(7) });

    // -------------------- timed crafting, exact costs, cancellation refund --------------------
    const badRecipe = act('craft', { recipe: 'rocket_launcher' });
    const unaffordable = act('craft', { recipe: 'rifle' });
    check('crafting rejects unknown recipes and missing ingredients before consuming anything', badRecipe.ok === false && badRecipe.reason === 'unknown_recipe' && unaffordable.ok === false && unaffordable.reason === 'missing_ingredients' && count(rec, 'wood') === 150 && count(rec, 'stone') === 214, { badRecipe, unaffordable });
    const craft1 = act('craft', { recipe: 'furnace' });
    check('starting the Furnace recipe consumes its shared exact cost up front (200 stone + 100 wood) into an in-progress reservation; no output yet',
      craft1.ok && last().type === 'craft' && last().status === 'in_progress' && last().durationMs === 5000 && count(rec, 'stone') === 14 && count(rec, 'wood') === 50 && count(rec, 'furnace') === 0 && item(rec, 'stone').count === 14,
      { craft1, inventory: rec.inventory.filter(Boolean) });
    check('the crafting bot is busy while processing', act('equip', { tool: 'pickaxe' }).reason === 'busy', act('equip', { tool: 'pickaxe' }));
    advance(r, 2500);
    const midCraft = last();
    check('at 2.5 s the craft is still reserved/in progress and its furnace output has not appeared', midCraft.status === 'in_progress' && midCraft.elapsedMs === 2500 && count(rec, 'furnace') === 0, midCraft);
    const refunded = r.botCancelAction(bot.id, 'test_refund');
    check('cancelling an unfinished craft refunds every exact ingredient to physical inventory and delivers no product',
      refunded.ok && last().status === 'cancelled' && count(rec, 'stone') === 214 && count(rec, 'wood') === 150 && count(rec, 'furnace') === 0 && item(rec, 'stone').count === 214 && item(rec, 'wood').count === 150,
      { refunded, inventory: rec.inventory.filter(Boolean) });
    const craft2 = act('craft', { recipe: 'furnace' });
    advance(r, 4999);
    const at4999 = { status: last().status, furnace: count(rec, 'furnace') };
    advance(r, 1);
    check('a fresh craft completes at exactly 5000 ms and grants the shared one furnace output into a real inventory slot',
      craft2.ok && at4999.status === 'in_progress' && at4999.furnace === 0 && last().status === 'done' && last().result.outId === 'furnace' && last().result.outCount === 1 &&
      count(rec, 'furnace') === 1 && count(rec, 'stone') === 14 && count(rec, 'wood') === 50 && item(rec, 'furnace').count === 1 && rec.inventory.filter(Boolean).filter((s) => s.id === 'furnace').length === 1,
      { at4999, after: last(), inventory: rec.inventory.filter(Boolean) });
    const secondFurnace = act('craft', { recipe: 'furnace' });
    check('a depleted recipe is refused without partially consuming the remaining stone or wood', secondFurnace.ok === false && secondFurnace.reason === 'missing_ingredients' && count(rec, 'stone') === 14 && count(rec, 'wood') === 50, secondFurnace);

    // -------------------- structural build: foundation + doorway wall --------------------
    const fndPoint = [0, 10.3, -2.4];
    r.botAimAt(bot.id, fndPoint);
    const unsupported = act('build', { piece: 'ramp', x: 0, z: -2.4 });
    check('unsupported structural request is rejected cleanly and the build plan stays in inventory', unsupported.ok === false && unsupported.reason === 'unsupported_piece' && count(rec, 'build_plan') === 1, unsupported);
    const noMats = act('build', { piece: 'foundation_sq', x: 0, z: -2.4, yaw: 0 });
    check('manifest Wood build cost is authoritative: without enough physical materials the foundation wind-up never starts, the reason names the missing items and nothing is consumed', noMats.ok === false && noMats.reason === 'missing_materials' && noMats.detail.missing.wood === 150 && noMats.detail.missing.stone === undefined && count(rec, 'stone') === 14 && count(rec, 'wood') === 50 && r.world.builds.size === 0, noMats);
    // Fixture hands the bot exactly the public foundation material cost so the
    // authoritative build itself still consumes real inventory items.
    rec.inventory[rec.inventory.indexOf(null)] = { id: 'wood', count: 250 };
    const buildFnd = act('build', { piece: 'foundation_sq', x: 0, z: -2.4, yaw: 0 });
    advance(r, 325);
    const beforeFound = r.world.builds.size;
    advance(r, 325);
    const fnd = [...r.world.builds.values()][0];
    const buildEvents = watch.sent.filter((m) => m.t === 'build:add');
    check('at 650 ms the foundation becomes a real replicated build: uid/nid stable, owned by bot, front-edge ground fit, full descriptor for the existing client visuals',
      buildFnd.ok && last().status === 'done' && beforeFound === 0 && r.world.builds.size === 1 && fnd && fnd.uid === bot.id + ':b1' && fnd.nid === 1 && fnd.owner === bot.id && fnd.type === 'foundation_sq' &&
      fnd.d.type === 'foundation_sq' && fnd.d.x === 0 && fnd.d.z === -2.4 && fnd.d.yaw === 0 && fnd.d.top === 10.3 && fnd.d.bottom === 9.4 && fnd.d.minY === 9.4 && fnd.d.maxY === 10.3 && fnd.d.poly.length === 4 &&
      buildEvents.length === 1 && buildEvents[0].uid === fnd.uid && buildEvents[0].d.type === 'foundation_sq' && count(rec, 'build_plan') === 1,
      { beforeFound, fnd, buildEvents, action: last() });
    const wallPoint = [fnd.d.mid ? fnd.d.mid[0] : 0, 10.3, -0.9];
    r.botAimAt(bot.id, wallPoint);
    // Fixture gives enough physical wood for the 200-wood wall cost checks
    // (a rejected build never charges); the 100-wood doorway build then leaves 150.
    rec.inventory[rec.inventory.indexOf(null)] = { id: 'wood', count: 150 };
    const badHost = act('build', { piece: 'wall', hostUid: 'bot-builder:b999', edge: 2 });
    const badEdge = act('build', { piece: 'wall', hostUid: fnd.uid, edge: 99 });
    const buildWall = act('build', { piece: 'wall_doorway', hostUid: fnd.uid, edge: 2 });
    advance(r, 300);
    const wallsAtHalf = [...r.world.builds.values()].filter((b) => b.type === 'wall_doorway').length;
    advance(r, 300);
    const wall = [...r.world.builds.values()].find((b) => b.type === 'wall_doorway');
    check('a doorway wall seats on the requested foundation edge after its 600 ms build; descriptor matches the client builder and remaps fid/e correctly',
      badHost.reason === 'unknown_host' && badEdge.reason === 'bad_edge' && buildWall.ok && last().status === 'done' && wallsAtHalf === 0 && wall && wall.uid === bot.id + ':b2' && wall.nid === 2 && wall.owner === bot.id &&
      wall.type === 'wall_doorway' && wall.d.fid === fnd.nid && wall.d.e === 2 && near(wall.d.mid[0], 0) && near(wall.d.mid[1], -0.9) && near(Math.abs(wall.d.yaw), Math.PI) && wall.d.base === 10.3 && wall.d.top === 13.3 && wall.d.poly.length === 4 &&
      near(wall.d.cx, 0) && near(wall.d.cz, -0.9) && r.world.builds.size === 2 && watch.sent.filter((m) => m.t === 'build:add').length === 2,
      { badHost, badEdge, buildWall, wallsAtHalf, wall, action: last() });
    r.botAimAt(bot.id, wallPoint);
    rec.inventory[rec.inventory.indexOf(null)] = { id: 'wood', count: 50 };
    check('the same foundation edge cannot be built twice', act('build', { piece: 'wall', hostUid: fnd.uid, edge: 2 }).reason === 'edge_occupied', r.world.builds.size);
    // -------------------- door, code lock, authorization, owner open --------------------
    const doorPoint = [0, 11.3, -0.9];
    r.botAimAt(bot.id, doorPoint);
    const placeDoor = act('place', { type: 'door', hostUid: wall.uid });
    advance(r, 225);
    const doorsHalf = [...r.world.deployables.values()].filter((d) => d.type === 'door').length;
    advance(r, 225);
    const door = [...r.world.deployables.values()].find((d) => d.type === 'door');
    check('placing a physical door consumes one door item and at 450 ms creates the real door deployable on the doorway wall',
      placeDoor.ok && last().status === 'done' && doorsHalf === 0 && door && door.uid === bot.id + ':e1' && door.nid === 1 && door.owner === bot.id && door.type === 'door' &&
      door.data.hostNid === wall.nid && near(door.data.x, 0) && near(door.data.z, -0.9) && door.data.base === 10.3 && near(Math.abs(door.data.yaw), Math.PI) && door.data.open === false && count(rec, 'door') === 0 && item(rec, 'door') === null &&
      watch.sent.filter((m) => m.t === 'deploy:add' && m.uid === door.uid && m.type === 'door').length === 1, { placeDoor, doorsHalf, door, action: last() });
    const badCode = act('lock_door', { uid: door.uid, code: '12' });
    const lockStart = act('lock_door', { uid: door.uid, code: '2468', side: 1 });
    check('a four-digit code is required to start locking; while a lock action is in progress no second action can start',
      badCode.ok === false && badCode.reason === 'bad_code' && lockStart.ok && last().status === 'in_progress' && !door.data.lock && act('lock_door', { uid: door.uid, code: '2468' }).reason === 'busy', { lockStart, badCode, lock: door.data.lock });
    advance(r, 400);
    check('after 400 ms the door carries a real locked code lock authorized to the bot; exactly one physical code-lock item was consumed',
      last().status === 'done' && door.data.lock && door.data.lock.locked === true && door.data.lock.code === '2468' && door.data.lock.authorized.includes(bot.id) && door.data.lock.side === 1 &&
      count(rec, 'code_lock') === 0 && item(rec, 'code_lock') === null && watch.sent.filter((m) => m.t === 'lock:set' && m.uid === door.uid && m.by === bot.id).length === 1,
      { action: last(), lock: door.data.lock, inventory: rec.inventory.filter(Boolean) });
    const intruderSpawn = r.spawnBot({ id: 'bot-intruder', name: 'Intruder', teamId: 'red', position: [2.2, 10, -1], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
    const intr = r.agents.get(intruderSpawn.id);
    r.botAimAt(intruderSpawn.id, [0, 11.3, -0.9]);
    const blocked = r.botAct(intruderSpawn.id, 'open_door', { uid: door.uid, open: true });
    check('another bot without authorization is refused at precondition time: a locked door does not change or broadcast open', blocked.ok === false && blocked.reason === 'locked' && door.data.open === false && !watch.sent.some((m) => m.t === 'door:set'), blocked);
    const openStart = act('open_door', { uid: door.uid, open: true });
    advance(r, 140);
    const halfwayOpen = door.data.open;
    advance(r, 140);
    check('the authorized bot opens the locked door after a real 280 ms action; ordinary door:set replicates open=true',
      openStart.ok && halfwayOpen === false && last().status === 'done' && last().result.open === true && door.data.open === true && watch.sent.some((m) => m.t === 'door:set' && m.uid === door.uid && m.open === true && m.by === bot.id),
      { openStart, halfwayOpen, action: last(), door });
    r.botAimAt(intruderSpawn.id, [0, 11.3, -0.9]);
    const wrongAuth = r.botAct(intruderSpawn.id, 'authorize_door', { uid: door.uid, code: '0000' });
    advance(r, 300);
    const wrongOutcome = r.botAction(intruderSpawn.id);
    const zap = watch.sent.find((m) => m.t === 'lock:zap' && m.target === intruderSpawn.id);
    check('an incorrect code fails authorization through the real action state machine and applies the normal authoritative 10-damage lock zap to that bot only',
      wrongAuth.ok && wrongOutcome.status === 'failed' && wrongOutcome.reason === 'wrong_code' && intr.player.health === 90 && intr.player.alive === true && zap && zap.damage === 10 && zap.health === 90 && zap.by === intruderSpawn.id &&
      !door.data.lock.authorized.includes(intruderSpawn.id) && p.health === 100, { wrongAuth, wrongOutcome, zap, intruder: { health: intr.player.health, alive: intr.player.alive } });
    r.botAimAt(intruderSpawn.id, [0, 11.3, -0.9]);
    const goodAuth = r.botAct(intruderSpawn.id, 'authorize_door', { uid: door.uid, code: '2468' });
    advance(r, 300);
    const authEvent = watch.sent.filter((m) => m.t === 'lock:set' && m.authorizedBy === intruderSpawn.id).pop();
    const closeStart = r.botAct(intruderSpawn.id, 'open_door', { uid: door.uid, open: false });
    advance(r, 280);
    check('entering the right code really adds the intruder to the lock authorization and lets that bot close the same door',
      goodAuth.ok && r.botAction(intruderSpawn.id).status === 'done' && door.data.lock.authorized.includes(intruderSpawn.id) && door.data.lock.authorized.includes(bot.id) && authEvent && authEvent.lock.authorized.includes(intruderSpawn.id) &&
      closeStart.ok && r.botAction(intruderSpawn.id).status === 'done' && door.data.open === false && watch.sent.some((m) => m.t === 'door:set' && m.open === false && m.by === intruderSpawn.id),
      { goodAuth, result: r.botAction(intruderSpawn.id), lock: door.data.lock, doorOpen: door.data.open });

    // -------------------- furniture placement, real chest slots and transfers --------------------
    r.botAimAt(bot.id, [-0.65, 10.8, -2.2]);
    const invalidSupport = act('place', { type: 'furnace', hostUid: wall.uid, x: 0, z: -0.9 });
    const outside = act('place', { type: 'furnace', hostUid: fnd.uid, x: 2.9, z: -2.2, yaw: 0 });
    const noDoorLeft = act('place', { type: 'door', hostUid: fnd.uid });
    check('placement refuses invalid supports, positions outside the foundation, and missing physical items without consuming anything',
      invalidSupport.reason === 'invalid_support' && outside.reason === 'outside_support' && noDoorLeft.reason === 'item_not_in_inventory' && count(rec, 'furnace') === 1 && count(rec, 'chest') === 1,
      { invalidSupport, outside, noDoorLeft });
    const placeChest = act('place', { type: 'chest', hostUid: fnd.uid, x: -0.65, z: -2.2, yaw: 0 });
    advance(r, 225);
    const chestsHalf = [...r.world.deployables.values()].filter((d) => d.type === 'chest').length;
    advance(r, 225);
    const chest = [...r.world.deployables.values()].find((d) => d.type === 'chest');
    check('at 450 ms the bot spends one chest item and places a real 6x8 chest with empty physical slots on its foundation',
      placeChest.ok && last().status === 'done' && chestsHalf === 0 && chest && chest.uid === bot.id + ':e2' && chest.nid === 2 && chest.owner === bot.id && chest.type === 'chest' &&
      chest.data.hostNid === fnd.nid && chest.data.x === -0.65 && chest.data.z === -2.2 && chest.data.base === 10.3 && chest.data.yaw === 0 && chest.data.supportType === 'foundation_sq' &&
      chest.state.items.length === 48 && chest.state.items.every((s) => s === null) && count(rec, 'chest') === 0 && watch.sent.some((m) => m.t === 'deploy:add' && m.uid === chest.uid && m.state.items.length === 48),
      { placeChest, chestsHalf, chest, action: last() });
    r.botAimAt(bot.id, [-0.65, 10.8, -2.2]);
    const depositFurnace = act('deposit', { uid: chest.uid, itemId: 'furnace', count: 1 });
    advance(r, 150);
    const midDeposit = { botHas: count(rec, 'furnace'), chestHas: chest.state.items[0] };
    advance(r, 150);
    const depEvent = watch.sent.filter((m) => m.t === 'chest:set' && m.uid === chest.uid && m.by === bot.id)[0];
    check('deposit applies only on its 300 ms impact: the crafted furnace leaves the bot pack and appears in chest slot 0, replicated as chest:set',
      depositFurnace.ok && midDeposit.botHas === 1 && midDeposit.chestHas === null && last().status === 'done' && count(rec, 'furnace') === 0 && item(rec, 'furnace') === null &&
      chest.state.items[0].id === 'furnace' && chest.state.items[0].count === 1 && depEvent && depEvent.items[0].id === 'furnace' && depEvent.items[0].count === 1,
      { depositFurnace, midDeposit, chest: chestStacks(chest), action: last() });
    const depositStone = act('deposit', { uid: chest.uid, itemId: 'stone', count: 7 });
    advance(r, 300);
    check('a partial physical stack deposit (7 of 14 stone) splits correctly between bot and real chest slots',
      depositStone.ok && last().status === 'done' && count(rec, 'stone') === 7 && chest.state.items[1].id === 'stone' && chest.state.items[1].count === 7 && chest.state.items.filter(Boolean).length === 2,
      { action: last(), chest: chestStacks(chest), invStone: count(rec, 'stone') });
    const oversized = act('deposit', { uid: chest.uid, itemId: 'stone', count: 999 });
    check('deposit refuses more than the bot physically carries, with no partial removal', oversized.ok === false && oversized.reason === 'insufficient_items' && count(rec, 'stone') === 7 && chest.state.items[1].count === 7, oversized);
    const withdrawStone = act('withdraw', { uid: chest.uid, itemId: 'stone', count: 7 });
    advance(r, 300);
    check('withdraw moves the physical stone stack back into the bot inventory and clears its chest slot', withdrawStone.ok && last().status === 'done' && count(rec, 'stone') === 14 && chest.state.items[1] === null && chest.state.items[0].id === 'furnace', { action: last(), chest: chestStacks(chest), inventory: rec.inventory.filter(Boolean) });
    const withdrawFurnace = act('withdraw', { uid: chest.uid, itemId: 'furnace', count: 1 });
    advance(r, 300);
    const missingWithdraw = act('withdraw', { uid: chest.uid, itemId: 'furnace', count: 1 });
    check('withdrawing the furnace returns the same real item to the bot pack, empties the chest and refuses a second withdraw with insufficient_items',
      withdrawFurnace.ok && last().status === 'done' && count(rec, 'furnace') === 1 && item(rec, 'furnace').count === 1 && chest.state.items.every((s) => s === null) && missingWithdraw.ok === false && missingWithdraw.reason === 'insufficient_items',
      { action: last(), chest: chest.state.items.filter(Boolean), actionNow: last(), missingWithdraw });
    r.botAimAt(bot.id, [0.85, 10.8, -2.2]);
    const placeFurnace = act('place', { type: 'furnace', hostUid: fnd.uid, x: 0.85, z: -2.2, yaw: 0 });
    advance(r, 450);
    const fur = [...r.world.deployables.values()].find((d) => d.type === 'furnace');
    check('the bot spends its crafted furnace item to build a real clay furnace at its free-placement transform on the same foundation',
      placeFurnace.ok && last().status === 'done' && fur && fur.uid === bot.id + ':e3' && fur.nid === 3 && fur.owner === bot.id && fur.type === 'furnace' && fur.data.hostNid === fnd.nid && fur.data.x === 0.85 && fur.data.z === -2.2 &&
      fur.data.base === 10.3 && fur.data.yaw === 0 && fur.data.supportType === 'foundation_sq' && fur.state.on === false && fur.state.fuel.count === 0 && fur.state.ore.every((s) => s === null) && fur.state.output.every((s) => s === null) &&
      count(rec, 'furnace') === 0 && item(rec, 'furnace') === null && watch.sent.some((m) => m.t === 'deploy:add' && m.uid === fur.uid && m.state.on === false && m.state.ore.length === 2),
      { placeFurnace, fur, action: last(), inventory: rec.inventory.filter(Boolean) });

    // -------------------- furnace load / operate / real tick / unload --------------------
    r.botAimAt(bot.id, [0.85, 10.8, -2.2]);
    const onEmpty = act('operate_furnace', { uid: fur.uid, on: true });
    const stoneFuel = act('load_furnace', { uid: fur.uid, itemId: 'stone', count: 1 });
    check('an empty furnace cannot be turned on and non-fuel/non-ore material is refused by the load action', onEmpty.ok === false && onEmpty.reason === 'no_fuel' && stoneFuel.ok === false && stoneFuel.reason === 'not_furnace_fuel_or_ore' && fur.state.on === false, { onEmpty, stoneFuel });
    const loadWood = act('load_furnace', { uid: fur.uid, itemId: 'wood', count: 5 });
    advance(r, 150);
    const woodHalf = { fuel: fur.state.fuel.count, botWood: count(rec, 'wood') };
    advance(r, 150);
    const woodEvent = watch.sent.filter((m) => m.t === 'furnace:set' && m.uid === fur.uid && m.appliedBy === bot.id).pop();
    check('loading five wood is a timed physical move: unchanged at 150 ms, then bot wood 200→195 and real fuel slot 0→5 by 300 ms, broadcast through the normal furnace state',
      loadWood.ok && woodHalf.fuel === 0 && woodHalf.botWood === 200 && last().status === 'done' && fur.state.fuel.id === 'wood' && fur.state.fuel.count === 5 && count(rec, 'wood') === 195 &&
      woodEvent && woodEvent.state.fuel.count === 5 && woodEvent.seq >= 1 && woodEvent.appliedSeq === woodEvent.seq, { loadWood, woodHalf, action: last(), fuel: fur.state.fuel, woodEvent });
    const loadOre = act('load_furnace', { uid: fur.uid, itemId: 'metal_ore', count: 2 });
    advance(r, 300);
    check('the bot loads two of its 42 physically mined metal ore into furnace ore slot 0, leaving 40 in inventory',
      loadOre.ok && last().status === 'done' && fur.state.ore[0].id === 'metal_ore' && fur.state.ore[0].count === 2 && fur.state.ore[1] === null && count(rec, 'metal_ore') === 40 && last().result.target === 'ore' && last().result.slot === 0,
      { loadOre, action: last(), ore: fur.state.ore, metalOre: count(rec, 'metal_ore') });
    const powerOn = act('operate_furnace', { uid: fur.uid, on: true });
    advance(r, 250);
    check('the operating action switches the real normalized furnace state on after 250 ms and broadcasts it',
      powerOn.ok && last().status === 'done' && last().result.on === true && fur.state.on === true && fur.state.fuel.count === 5 && fur.lastSetBy === bot.id && watch.sent.some((m) => m.t === 'furnace:set' && m.uid === fur.uid && m.state.on === true),
      { powerOn, action: last(), state: furnace.cloneFurnaceState(fur.state) });

    // Let the real 20 Hz Room clock simulate furnace smelting for a few seconds.
    r.lastTick = Date.now();
    r.timer = setInterval(() => r.tick(), 50); if (r.timer.unref) r.timer.unref();
    let smelted = false;
    try { smelted = await waitUntil(() => fur.state.produced.metal >= 1 && fur.state.produced.charcoal >= 1, 6500, 'furnace metal + charcoal'); }
    catch (e) { smelted = false; }
    clearInterval(r.timer);
    const outputCount = (id) => fur.state.output.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0);
    check('the ordinary Room.tick furnace simulation (not an action shortcut) burns the loaded fuel and produces real metal + charcoal in its output slots',
      smelted && fur.state.produced.metal >= 1 && fur.state.produced.charcoal >= 1 && outputCount('metal') === fur.state.produced.metal && outputCount('charcoal') === fur.state.produced.charcoal &&
      fur.state.fuel.count < 5 && fur.state.fuel.count > 0 && fur.state.on === true && watch.sent.some((m) => m.t === 'furnace:update' && m.uid === fur.uid && m.by === 'server'),
      { smelted, fuel: fur.state.fuel, output: fur.state.output, produced: fur.state.produced, on: fur.state.on });
    const metalBefore = count(rec, 'metal'), charcoalBefore = count(rec, 'charcoal');
    const unload = act('unload_furnace', { uid: fur.uid });
    advance(r, 150);
    const halfUnload = fur.state.output.some((s) => s && (s.id === 'metal' || s.id === 'charcoal'));
    advance(r, 150);
    const unloadEvent = watch.sent.filter((m) => m.t === 'furnace:set' && m.uid === fur.uid && m.appliedBy === bot.id).pop();
    check('unload takes all actual furnace output into the bot inventory after its 300 ms action, leaving output slots empty and replicating the changed state',
      unload.ok && halfUnload && last().status === 'done' && fur.state.output.every((s) => s === null) && count(rec, 'metal') === metalBefore + fur.state.produced.metal && count(rec, 'charcoal') === charcoalBefore + fur.state.produced.charcoal &&
      last().result.unloaded.metal === fur.state.produced.metal && last().result.unloaded.charcoal === fur.state.produced.charcoal && unloadEvent && unloadEvent.state.output.every((s) => s === null) && fur.state.produced.metal >= 1,
      { unload, halfUnload, action: last(), output: fur.state.output, inventory: rec.inventory.filter(Boolean), produced: fur.state.produced });
    const powerOff = act('operate_furnace', { uid: fur.uid, on: false });
    advance(r, 250);
    check('turning the furnace off is another real timed state change; its produced totals and unloaded inventory remain exact',
      powerOff.ok && last().status === 'done' && fur.state.on === false && count(rec, 'metal') === fur.state.produced.metal && count(rec, 'charcoal') === fur.state.produced.charcoal && count(rec, 'metal_ore') === 40,
      { powerOff, action: last(), fuel: fur.state.fuel, on: fur.state.on, produced: fur.state.produced });

    // -------------------- optional ground pickup uses the same physical inventory --------------------
    const drop = { uid: 'ground:test', owner: 'world', id: 'wood', count: 7, pos: [0, 10.1, -1], quat: [0, 0, 0, 1], sleeping: true, stuck: false, arrow: false };
    r.world.drops.set(drop.uid, drop);
    r.botAimAt(bot.id, [0, 10.1, -1]);
    const pickup = act('pickup', { uid: drop.uid });
    advance(r, 220);
    check('pickup of a real ground stack adds its 7 wood to the bot pack and removes the shared drop with normal drop:remove',
      pickup.ok && last().status === 'done' && count(rec, 'wood') === 202 && !r.world.drops.has(drop.uid) && last().result.uid === drop.uid && watch.sent.some((m) => m.t === 'drop:remove' && m.uid === drop.uid && m.by === bot.id),
      { pickup, action: last(), wood: count(rec, 'wood'), drops: [...r.world.drops.keys()] });

    // -------------------- death during wind-up interrupts without effects --------------------
    const doomed = r.spawnBot({ id: 'bot-doomed', name: 'Doomed', teamId: 'red', position: [3, 10, 0], yaw: 0, loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
    const drec = r.agents.get(doomed.id);
    r.world.trees.set(8, { health: config.CHOP_HITS, state: 'alive', x: 3, y: 10.8, z: -2 });
    r.botAimAt(doomed.id, [3, 11.3, -2]);
    const doomedStart = r.botAct(doomed.id, 'gather', { kind: 'tree', index: 8, point: [3, 11.3, -2] });
    advance(r, 100);
    drec.player.health = 0; drec.player.alive = false; drec.player.diedAt = Date.now();
    advance(r, 50);
    check('death during wind-up cleanly interrupts the action before impact: no tree damage, no wood, no stuck swing or active runner entry',
      doomedStart.ok && r.botAction(doomed.id).status === 'cancelled' && r.botAction(doomed.id).reason === 'dead' && !actions.isBusy(doomed.id) && drec.player.swing === null &&
      r.world.trees.get(8).health === config.CHOP_HITS && r.world.trees.get(8).state === 'alive' && count(drec, 'wood') === 0, { action: r.botAction(doomed.id), swing: drec.player.swing, tree: r.world.trees.get(8) });

    // -------------------- replicated animation/event evidence and persistence --------------------
    const states = botStates();
    const swings = states.filter((m) => m.state.swing);
    check('observed clients received the full bot action output stream: walking/swing pose states and normal world/container/door/furnace events authored by the bot',
      swings.some((m) => m.state.swing.tool === 'axe' && m.state.swing.t >= 0.5) && swings.some((m) => m.state.swing.tool === 'pickaxe' && m.state.swing.t > 0.4) &&
      watch.sent.filter((m) => m.t === 'tree:hit' && m.by === bot.id).length === 3 && watch.sent.filter((m) => m.t === 'resource:hit' && m.by === bot.id).length === 4 &&
      watch.sent.filter((m) => m.t === 'build:add' && m.owner === bot.id).length === 2 && watch.sent.filter((m) => m.t === 'deploy:add' && m.owner === bot.id).length === 3 &&
      watch.sent.filter((m) => m.t === 'chest:set' && m.by === bot.id).length === 4 && watch.sent.filter((m) => m.t === 'door:set').length >= 2 &&
      watch.sent.filter((m) => m.t === 'lock:set' && m.by === bot.id).length === 1 && watch.sent.filter((m) => m.t === 'furnace:set' && m.appliedBy === bot.id).length >= 5 && watch.sent.some((m) => m.t === 'furnace:update' && m.by === 'server'),
      { swingSamples: swings.length, counts: Object.fromEntries(['tree:hit', 'resource:hit', 'build:add', 'deploy:add', 'chest:set', 'door:set', 'lock:set', 'furnace:set', 'furnace:update', 'drop:remove'].map((t) => [t, watch.sent.filter((m) => m.t === t).length])), stats: actions.stats });

    const saved = JSON.parse(JSON.stringify(r.exportState()));
    const r2 = makeRoom('actions_unit_chain');
    const restoredOk = r2.restoreState(saved);
    const rec2 = r2.agents.get(bot.id), savedRec = saved.agents.bots.find((b) => b.id === bot.id);
    check('the complete physical result is durable: restored bot inventory equals its saved stacks and numeric build/deploy counters are preserved with the world records',
      restoredOk && rec2 && rec2.inventory.every((s, i) => JSON.stringify(s) === JSON.stringify(savedRec.loadout.items[i])) && rec2.nextBuildNid === 3 && rec2.nextDeployNid === 4 &&
      count(rec2, 'metal') === fur.state.produced.metal && count(rec2, 'charcoal') === fur.state.produced.charcoal && count(rec2, 'stone') === 14 && count(rec2, 'wood') === 202 && r2.world.builds.size === 2 && r2.world.deployables.size === 3 && r2.agents.actions.active.size === 0,
      { restoredOk, saved: savedRec.loadout.items.filter(Boolean), counters: rec2 && { b: rec2.nextBuildNid, e: rec2.nextDeployNid }, world: { builds: r2.world.builds.size, deployables: r2.world.deployables.size } });
    let sameAgents = true;
    try { assert.deepStrictEqual(r2.exportState().agents, saved.agents); } catch (e) { sameAgents = false; }
    check('export → restore → export leaves every durable bot/action-result field identical (no transient actions serialized)', sameAgents && !('active' in saved.agents), { saved: saved.agents.nextBotSeq, restored: r2.exportState().agents.nextBotSeq });
    r2.botAimAt(bot.id, [0, 10.3, 3.2]);
    // The restored bot receives exactly the public foundation material cost in its physical pack.
    rec2.inventory[rec2.inventory.indexOf(null)] = { id: 'wood', count: 250 };
    const afterRestore = r2.botAct(bot.id, 'build', { piece: 'foundation_sq', x: 0, z: 3.2, yaw: 0 });
    let afterActionNow = r2.agents.actions.nowMs;
    while (r2.agents.actions.nowMs - afterActionNow < 700) r2.agents.actions.tick(0.05);
    const extra = r2.world.builds.get(bot.id + ':b3');
    check('a restored bot continues crafting the physical world with the next fresh id instead of colliding with its saved b1/b2 buildings',
      afterRestore.ok && r2.botAction(bot.id).status === 'done' && extra && extra.nid === 3 && r2.world.builds.size === 3 && r2.agents.get(bot.id).nextBuildNid === 4, { afterRestore, action: r2.botAction(bot.id), extra, next: r2.agents.get(bot.id).nextBuildNid });
  } catch (e) {
    check('probe completed without an unexpected exception', false, e && e.stack || String(e));
  } finally {
    for (const rr of rooms) clearInterval(rr.timer);
  }
  const failed = checks.filter((c) => !c.ok).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
