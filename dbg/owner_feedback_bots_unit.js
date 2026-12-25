'use strict';
// Owner-feedback round: bot runtime fixes (items 1, 2, 4, 10).
//  1) bots close doors behind them even when the door was already open, when a
//     walk is cancelled/failed/re-planned while holding an open door, when a
//     waiter takes over the open door, and defensive/tactical moves no longer
//     use a leave-open policy;
//  2) both real furnace ore slots are physically filled and smelted together
//     (explicit slot 0/1 loads from BaseManager bills and construction orders,
//     up to 2 stacks per burn);
//  4) strategy-auto idle team members forage real berries when food is low or
//     out of reserve, pick them from real bushes and eat them through the
//     authoritative eat action;
// 10) after being genuinely idle under strategy auto (armed, no close hostile
//     contact), a team member takes real self-directed work through Discovery:
//     food first, then wood/stone/cloth gathering, hauling surplus to the base
//     chest, and any real job pre-empts the low-priority auto run. A team with
//     auto off keeps the original idle home-walk behaviour.
// Run from the repository root: node dbg/owner_feedback_bots_unit.js
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const baseBlueprints = require('../server/base-blueprints');
const interior = require('../server/agents/interior');
const furnace = require('../server/furnace');
const config = require('../server/config');
const rules = require('../shared/game-rules');

const FLAT = 5, flat = () => FLAT, zero = () => 0;
const SLOTS = config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows;
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  let text = '';
  if (!ok) { try { text = ' | ' + JSON.stringify(detail).slice(0, 2400); } catch (e) { text = ' | ' + String(detail); } }
  console.log((ok ? 'PASS ' : 'FAIL ') + name + text);
}
const realNow = Date.now; let fake = realNow();
Date.now = () => fake;
function step(r, ms = 100) { fake += ms; r.lastTick = fake - ms; r.tick(); }
function count(rec, id) { return rec.inventory.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0); }
function stored(box) { return box.state.items.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(','); }
function itemCount(box, id) { return box.state.items.reduce((n, s) => n + (s && s.id === id ? s.count : 0), 0); }
function mkRoom(name, opts = {}) {
  const r = new Room(name); clearInterval(r.timer); r.broadcast = () => {};
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: opts.resources || [], trees: opts.trees || [], hemp: opts.hemp || [], berries: opts.berries || [] });
  r.enableActivities();
  return r;
}
function placeBase(r, owner, x, z, seed, baseY = 5.3) {
  const blueprint = baseBlueprints.generateCompactBlueprint(seed);
  const made = baseBlueprints.materializeBlueprint(blueprint, { x, z, yaw: 0, baseY, owner, installId: owner });
  for (const rec of made.builds) r.world.builds.set(rec.uid, rec);
  for (const d of made.deployables) r.world.deployables.set(d.uid, d);
  return { made, chest: made.deployables.find((d) => d.type === 'chest' || d.type === 'small_chest'),
    furnace: made.deployables.find((d) => d.type === 'furnace'),
    door: made.deployables.find((d) => ['door', 'metal_door', 'armored_door'].includes(d.type)) };
}
function fillChest(chest, stacks) {
  const slots = chest.state && Array.isArray(chest.state.items) ? chest.state.items : [];
  for (let i = 0; i < slots.length; i++) slots[i] = null;
  let i = 0;
  for (const [id, count] of stacks) {
    let left = count, max = (rules.ITEMS[id] && rules.ITEMS[id].stack) || 1;
    while (left > 0 && i < slots.length) { const take = Math.min(left, max); slots[i++] = { id, count: take }; left -= take; }
  }
  chest.state = { items: slots };
  return chest.state.items;
}

(async () => {
  try {
    // =====================================================================
    // ITEM 1 — doors: close behind even when already open / cancelled / leased
    // =====================================================================
    // D1: the door is ALREADY OPEN before the bot plans its walk. The bot must
    // still take the door lease, walk through, close it behind and end inside.
    {
      const r = mkRoom('of_door_adopt');
      const base = placeBase(r, 'blue-1', 0, 0, 'of-door-a');
      base.door.data.lock = null; base.door.data.open = true;
      r.spawnBot({ id: 'blue-1', name: 'blue-1', teamId: 'blue', position: [8, FLAT, 5], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      const bot = r.agents.get('blue-1'), chest = base.chest;
      const res = r.botRunScript('blue-1', { name: 'go inside', speed: 2.6, steps: [{ type: 'goto', x: chest.data.x, z: chest.data.z }] });
      let n = 0; while (n++ < 900 && r.agents.worker.isActive('blue-1')) step(r, 100);
      const task = r.botTask('blue-1'), ev = r.agents.events.filter((e) => e.botId === 'blue-1').map((e) => e.type);
      check('D1 a door that was already open before the walk is adopted with a real lease, crossed and CLOSED behind the bot (nav:door_adopted_open -> nav:door_closed, door ends closed, lease released, bot inside near the chest)',
        res.ok && task && task.status === 'done' && base.door.data.open === false && r.agents.terrainWalker.doorLeasesSnapshot().length === 0 &&
        ev.includes('nav:door_adopted_open') && ev.includes('nav:door_close_started') && ev.includes('nav:door_closed') && !ev.includes('nav:door_opened') &&
        interior.isPointInside(r, chest, { x: bot.player.x, y: bot.player.y, z: bot.player.z }) && Math.hypot(bot.player.x - chest.data.x, bot.player.z - chest.data.z) <= 3.6,
        { res, task: task && [task.status, task.reason], doorOpen: base.door.data.open, leases: r.agents.terrainWalker.doorLeasesSnapshot(), pos: [bot.player.x, bot.player.y, bot.player.z], ev });
    }
    // D2: cancelling a walk (worker cancelled by a controller) while the bot
    // holds an open adopted door closes the door instead of leaving it open.
    {
      const r = mkRoom('of_door_cancel_close');
      const base = placeBase(r, 'blue-1', 0, 0, 'of-door-b');
      base.door.data.lock = null; base.door.data.open = true;
      r.spawnBot({ id: 'blue-1', name: 'blue-1', teamId: 'blue', position: [8, FLAT, 5], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      const bot = r.agents.get('blue-1'), chest = base.chest;
      r.botRunScript('blue-1', { name: 'go inside', speed: 2.6, steps: [{ type: 'goto', x: chest.data.x, z: chest.data.z }] });
      let cancelled = false, stageAt = null, n = 0;
      while (n++ < 900 && !cancelled) {
        step(r, 100);
        const w = r.agents.terrainWalker.get('blue-1');
        const g = w && Array.isArray(w.gates) ? w.gates.find((q) => q.uid === base.door.uid) : null;
        if (g && g.stage === 'open' && base.door.data.open) {
          stageAt = g.stage;
          cancelled = r.botCancelTask('blue-1', 'controller_cancel').ok;
        }
      }
      for (let k = 0; k < 40; k++) step(r, 100);
      const task = r.botTask('blue-1'), ev = r.agents.events.filter((e) => e.botId === 'blue-1').map((e) => e.type);
      const w = r.agents.terrainWalker.get('blue-1');
      check('D2 cancelling a worker while its walk holds an open door runs the real close action first: door ends closed, lease released, walker no longer walking, task stays cancelled and nav:terrain_cancelled is recorded',
        cancelled && stageAt === 'open' && task && task.status === 'cancelled' && task.reason === 'controller_cancel' && base.door.data.open === false &&
        r.agents.terrainWalker.doorLeasesSnapshot().length === 0 && r.agents.terrainWalker.isWalking('blue-1') === false &&
        ev.includes('nav:door_adopted_open') && ev.includes('nav:door_close_started') && ev.includes('nav:door_closed') && ev.includes('nav:terrain_cancelled') &&
        w && w.status === 'cancelled' && /worker_cancelled|controller_cancel/.test(w.reason || ''),
        { cancelled, stageAt, task: task && [task.status, task.reason], doorOpen: base.door.data.open, leases: r.agents.terrainWalker.doorLeasesSnapshot(), walking: r.agents.terrainWalker.isWalking('blue-1'), state: w && [w.status, w.reason], ev });
    }
    // D3: cancel with a queued waiter: the lease is handed over and the waiter
    // adopts the ALREADY-OPEN door, crosses and closes it behind itself.
    {
      const r = mkRoom('of_door_handoff');
      const base = placeBase(r, 'blue-1', 0, 0, 'of-door-c');
      base.door.data.lock = null; base.door.data.open = false;
      const chest = base.chest;
      r.spawnBot({ id: 'blue-1', name: 'blue-1', teamId: 'blue', position: [5.2, FLAT, 0.5], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      r.spawnBot({ id: 'blue-2', name: 'blue-2', teamId: 'blue', position: [5.2, FLAT, -1.2], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      const a = r.agents.get('blue-1'), b = r.agents.get('blue-2');
      r.botRunScript('blue-1', { name: 'a inside', speed: 2.6, steps: [{ type: 'goto', x: chest.data.x, z: chest.data.z }] });
      r.botRunScript('blue-2', { name: 'b inside', speed: 2.6, steps: [{ type: 'goto', x: chest.data.x, z: chest.data.z }] });
      let holder = null, waiter = null, stAt = null, cancelled = false, n = 0, sawWait = false;
      while (n++ < 1500 && !(cancelled && r.botTask('blue-2') && r.botTask('blue-2').status === 'done')) {
        step(r, 100);
        const ls = r.agents.terrainWalker.doorLeasesSnapshot();
        const held = ls.find((l) => l.waiters.length > 0);
        if (held) {
          sawWait = true; holder = held.botId; waiter = held.waiters[0];
          if (!cancelled) {
            const w = r.agents.terrainWalker.get(holder);
            const g = w && Array.isArray(w.gates) ? w.gates.find((q) => q.uid === base.door.uid) : null;
            if (g && g.stage === 'open' && base.door.data.open) {
              stAt = { holder, waiter, stage: g.stage, doorOpen: base.door.data.open };
              cancelled = r.botCancelTask(holder, 'test_handoff').ok;
            }
          }
        }
      }
      for (let k = 0; k < 20; k++) step(r, 100);
      const ta = r.botTask('blue-1'), tb = r.botTask('blue-2'), ev = r.agents.events.filter((e) => /^nav:door|^nav:terrain_cancel/.test(e.type));
      check('D3 with a waiter queued on an open door, cancelling the holder hands the open door over (nav:door_close_handoff): the waiter adopts the ALREADY-OPEN door, closes it behind itself and finishes inside; no lease/waiters remain and the door ends closed',
        sawWait && stAt && cancelled && ta && ta.status === 'cancelled' && tb && tb.status === 'done' && base.door.data.open === false &&
        r.agents.terrainWalker.doorLeasesSnapshot().length === 0 && r.agents.terrainWalker.doorWaiters.size === 0 &&
        ev.some((e) => e.type === 'nav:door_close_handoff' && e.botId === stAt.holder && e.uid === base.door.uid) &&
        ev.some((e) => e.type === 'nav:door_adopted_open' && e.botId === stAt.waiter && e.uid === base.door.uid) &&
        ev.some((e) => e.type === 'nav:door_closed' && e.botId === stAt.waiter && e.uid === base.door.uid) &&
        interior.isPointInside(r, chest, { x: a.player.x, y: a.player.y, z: a.player.z }) && interior.isPointInside(r, chest, { x: b.player.x, y: b.player.y, z: b.player.z }),
        { sawWait, stAt, cancelled, ta: ta && [ta.status, ta.reason], tb: tb && [tb.status, tb.reason], doorOpen: base.door.data.open, leases: r.agents.terrainWalker.doorLeasesSnapshot(), waiters: r.agents.terrainWalker.doorWaiters.size, ev: ev.map((e) => e.type + ':' + (e.botId || '')) });
    }
    // D4: a re-plan while the walk holds an open door (scenery catalog changed
    // mid-crossing) must still close the door; the walk then arrives inside.
    {
      const r = mkRoom('of_door_replan_close');
      const base = placeBase(r, 'blue-1', 0, 0, 'of-door-d');
      base.door.data.lock = null; base.door.data.open = true;
      r.spawnBot({ id: 'blue-1', name: 'blue-1', teamId: 'blue', position: [8, FLAT, 5], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      const bot = r.agents.get('blue-1'), chest = base.chest;
      r.botRunScript('blue-1', { name: 'go inside', speed: 2.6, steps: [{ type: 'goto', x: chest.data.x, z: chest.data.z }] });
      let bumped = false, n = 0;
      while (n++ < 900) {
        step(r, 100);
        const w = r.agents.terrainWalker.get('blue-1');
        const g = w && Array.isArray(w.gates) ? w.gates.find((q) => q.uid === base.door.uid) : null;
        if (!bumped && g && g.stage === 'open' && base.door.data.open) {
          if (r.navObstacles) { r.navObstacles.revision = (r.navObstacles.revision || 0) + 1; bumped = true; }
        }
        if (bumped && r.agents.worker.isActive('blue-1') === false && n > 4) break;
      }
      for (let k = 0; k < 20; k++) step(r, 100);
      const task = r.botTask('blue-1'), ev = r.agents.events.filter((e) => e.botId === 'blue-1').map((e) => e.type);
      check('D4 a mid-crossing re-plan (catalog revision changed while the open-door gate was held) keeps the close obligation: nav:terrain_replanned happens, the door is closed behind the bot, the lease is released and the walk still arrives inside',
        bumped && task && task.status === 'done' && ev.includes('nav:terrain_replanned') && base.door.data.open === false &&
        r.agents.terrainWalker.doorLeasesSnapshot().length === 0 &&
        ev.includes('nav:door_adopted_open') && ev.includes('nav:door_closed') &&
        interior.isPointInside(r, chest, { x: bot.player.x, y: bot.player.y, z: bot.player.z }),
        { bumped, task: task && [task.status, task.reason], doorOpen: base.door.data.open, leases: r.agents.terrainWalker.doorLeasesSnapshot(), ev });
    }
    // D5: no leave-open policy remains in defensive or tactical movement.
    {
      const r = mkRoom('of_door_policy');
      r.spawnBot({ id: 'blue-1', name: 'blue-1', teamId: 'blue', position: [0, FLAT, 0], loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }] } });
      const rec = r.agents.get('blue-1');
      const seen = [];
      r.agents.activities.requestMove = (who, goal, opts) => { seen.push(opts && opts.doorPolicy); return { ok: true, goal: { x: goal.x, z: goal.z } }; };
      r.enableTactics({ reactionMs: 0 });
      const defRes = r.agents.defense._move(rec, { x: 2, z: 2 });
      const t = r.agents.tactics;
      const tacRes = t._startMove({ order: 'retreat', status: 'retreating', orderedNav: false }, rec, { x: 1, z: 1 });
      check('D5 defensive and tactical moves (including a retreat) request doorPolicy "close" — no bot movement policy leaves a base door open',
        defRes === true && tacRes === true && seen.length === 2 && seen.every((p) => p === 'close'),
        { defRes, tacRes, seen });
    }

    // =====================================================================
    // ITEM 2 — both furnace ore slots physically used and smelted together
    // =====================================================================
    // F1: pure dual-slot load planner against the real furnace state shape.
    {
      const empty = furnace.normalizeFurnaceState(null);
      const p100 = furnace.planFurnaceOreLoads(empty, 'metal_ore', 100);
      const p200 = furnace.planFurnaceOreLoads(empty, 'metal_ore', 200);
      const p1 = furnace.planFurnaceOreLoads(empty, 'metal_ore', 1);
      const p201 = furnace.planFurnaceOreLoads(empty, 'metal_ore', 201);
      const sulfurInSlot1 = furnace.normalizeFurnaceState({ ore: [null, { id: 'sulfur_ore', count: 40 }] });
      const mixed = furnace.planFurnaceOreLoads(sulfurInSlot1, 'metal_ore', 100);
      const mixedOver = furnace.planFurnaceOreLoads(sulfurInSlot1, 'metal_ore', 1001);
      const partial = furnace.normalizeFurnaceState({ ore: [{ id: 'metal_ore', count: 30 }, null] });
      const p150 = furnace.planFurnaceOreLoads(partial, 'metal_ore', 150);
      const pOver = furnace.planFurnaceOreLoads(empty, 'metal_ore', 2001);
      const model = (p) => p.ok ? p.loads.map((l) => l.slot + ':' + l.count).join(',') : 'ERR:' + p.reason;
      check('F1 dual-slot load planner: 100 ore -> 50+50 in real slots 0/1, 200 -> 100+100, 201 -> 101+100, 1 -> slot 0 only, > 2 stacks (2001) -> no_space; a slot holding a different ore is never mixed (only slot 0 usable, capacity 1000), and a partially filled same-ore slot is topped up using both slots',
        model(p100) === '0:50,1:50' && model(p200) === '0:100,1:100' && model(p201) === '0:101,1:100' && model(p1) === '0:1' && pOver.ok === false && pOver.reason === 'no_space' &&
        model(mixed) === '0:100' && mixedOver.ok === false && mixedOver.reason === 'no_space' && model(p150) === '0:75,1:75' &&
        furnace.furnaceOreLoadCapacity(empty, 'metal_ore') === 2000 && furnace.furnaceOreLoadCapacity(sulfurInSlot1, 'metal_ore') === 1000,
        { p100, p200, p201, p1, pOver, mixed, mixedOver, p150, cap0: furnace.furnaceOreLoadCapacity(empty, 'metal_ore') });
    }
    // F2: a 200-ore smelt bill fills BOTH slots with 100 metal_ore each and
    // smelts the whole batch in one real burn.
    {
      const r = new Room('of_furnace_200'); clearInterval(r.timer); r.broadcast = () => {};
      r.enableNavigation({ bounds: { minX: -15, maxX: 15, minZ: -12, maxZ: 12 }, cell: 1, heightAt: zero, agentRadius: 0.36, obstacles: [] });
      r.enableWorldView({ heightAt: zero });
      const items = new Array(SLOTS).fill(null);
      items[0] = { id: 'metal_ore', count: 200 }; items[1] = { id: 'wood', count: 600 };
      const box = { uid: 'yard', owner: 'fixture', nid: 1, type: 'chest', data: { x: 6, z: 0, base: 0, yaw: 0 }, state: { items }, updatedAt: fake };
      r.world.deployables.set('yard', box);
      const kiln = { uid: 'kiln', owner: 'fixture', nid: 2, type: 'furnace', data: { x: 3, z: 0, base: 0, yaw: 0 }, state: furnace.normalizeFurnaceState(null), lastTick: fake };
      r.world.deployables.set('kiln', kiln);
      r.spawnBot({ id: 'smelter', name: 'smelter', teamId: 'blue', position: [-8, 0, 0], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      const m = r.createBaseManager({ id: 'm200', name: 'Dual-slot 200', priority: 20, speed: 4, workers: ['smelter'], furnaceUid: 'kiln', bills: [{ id: 'make-metal', itemId: 'metal', count: 200, containerUid: 'yard' }] });
      let n = 0, maxOreSlots = 0, bothSlotsMetal = false;
      r.lastTick = fake;
      while (n++ < 12000 && !m.complete) {
        fake += 100; r.lastTick = fake - 100; r.tick(); kiln.lastTick = fake;
        const ore = kiln.state.ore;
        if (ore.filter(Boolean).length > maxOreSlots) maxOreSlots = ore.filter(Boolean).length;
        if (ore[0] && ore[1] && ore[0].id === 'metal_ore' && ore[1].id === 'metal_ore' && ore[0].count > 0 && ore[1].count > 0) bothSlotsMetal = true;
      }
      const snap = m.snapshot(), task = r.botTask('smelter');
      const oreLoads = task ? task.steps.filter((s) => s.type === 'loadFurnace' && s.itemId === 'metal_ore').map((s) => s.slot + ':' + s.count).join(',') : '';
      check('F2 a 200 metal_ore bill is one dual-slot burn: the worker explicitly loads slot 0 with 100 and slot 1 with 100 (both slots physically hold ore at the same time), the real furnace produces metal 200 + charcoal 267 and the chest ends metal:200/charcoal:267/wood:266',
        m.complete && n < 12000 && task && task.status === 'done' && oreLoads === '0:100,1:100' && maxOreSlots === 2 && bothSlotsMetal &&
        stored(box) === 'charcoal:267,metal:200,wood:266' && kiln.state.on === false && kiln.state.fuel.count === 0 && kiln.state.ore.filter(Boolean).length === 0 &&
        kiln.state.produced.metal === 200 && kiln.state.produced.charcoal === 267 && snap.bills[0].status === 'complete' && snap.stats.jobsFailed === 0,
        { ticks: n, complete: m.complete, oreLoads, maxOreSlots, bothSlotsMetal, stored: stored(box), produced: kiln.state.produced, furnaceOre: kiln.state.ore, bill: snap.bills[0], task: task && task.steps.map((s) => s.type + (s.slot !== undefined ? '@' + s.slot + ':' + s.count : '')) });
    }
    // F3: construction smelt dispatch (_trySmeltOp) loads the code-lock metal
    // batch across both real ore slots explicitly (50 in slot 0 + 50 in slot 1).
    {
      const r = new Room('of_furnace_build'); clearInterval(r.timer); r.broadcast = () => {};
      r.enableNavigation({ bounds: { minX: -15, maxX: 15, minZ: -12, maxZ: 12 }, cell: 1, heightAt: zero, agentRadius: 0.36, obstacles: [] });
      r.enableWorldView({ heightAt: zero });
      const items = new Array(SLOTS).fill(null);
      items[0] = { id: 'metal_ore', count: 100 }; items[1] = { id: 'wood', count: 300 };
      const box = { uid: 'yard', owner: 'smelter', nid: 1, type: 'chest', data: { x: 6, z: 0, base: 0, yaw: 0 }, state: { items }, updatedAt: fake };
      r.world.deployables.set('yard', box);
      const kiln = { uid: 'kiln', owner: 'smelter', nid: 2, type: 'furnace', data: { x: 3, z: 0, base: 0, yaw: 0 }, state: furnace.normalizeFurnaceState(null), lastTick: fake };
      r.world.deployables.set('kiln', kiln);
      r.spawnBot({ id: 'smelter', name: 'smelter', teamId: 'blue', position: [-8, 0, 0], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      const rec = r.agents.get('smelter');
      const site = { id: 'of-site', name: 'Owner feedback site', speed: 4, owner: 'smelter', crew: ['smelter'],
        blueprint: { slots: [{ id: 'furnace-slot', required: true, accepts: ['furnace'] }] },
        ledger: { slots: { 'furnace-slot': { state: 'installed', uid: 'kiln' } }, claims: {}, events: [] }, stats: { ordersStarted: 0 } };
      // The real plan for one code lock: 100 metal from 100 metal_ore, burn 300 s.
      const op = { kind: 'smelt', input: 'metal_ore', output: 'metal', batches: 100, outputCount: 100, burnSeconds: 300, fuelWood: 300 * config.FURNACE_WOOD_PER_SECOND, charcoalProduced: Math.floor(300 * config.FURNACE_WOOD_PER_SECOND * config.FURNACE_CHARCOAL_PER_WOOD + 1e-9) };
      const res = r.agents.constructions._trySmeltOp(site, rec, op, 'yard', [{ uid: 'yard', counts: { metal_ore: 100, wood: 300 } }]);
      let n = 0, maxOreSlots = 0, bothSlotsMetal = false;
      if (res && res.ok) {
        r.lastTick = fake;
        while (n++ < 5000) {
          fake += 100; r.lastTick = fake - 100; r.tick(); kiln.lastTick = fake;
          const ore = kiln.state.ore;
          if (ore.filter(Boolean).length > maxOreSlots) maxOreSlots = ore.filter(Boolean).length;
          if (ore[0] && ore[1] && ore[0].id === 'metal_ore' && ore[1].id === 'metal_ore' && ore[0].count > 0 && ore[1].count > 0) bothSlotsMetal = true;
          if (!r.agents.worker.isActive('smelter') && n > 3) break;
        }
      }
      const task = r.botTask('smelter');
      const oreLoads = task ? task.steps.filter((s) => s.type === 'loadFurnace' && s.itemId === 'metal_ore').map((s) => s.slot + ':' + s.count).join(',') : '';
      check('F3 the construction site smelt order (_trySmeltOp, code-lock metal 100) emits explicit dual-slot loads (slot 0: 50, slot 1: 50), both furnace ore slots hold ore together during the real burn, and the site chest ends with metal:100 + charcoal:133 deposited',
        res && res.ok && task && task.status === 'done' && oreLoads === '0:50,1:50' && maxOreSlots === 2 && bothSlotsMetal &&
        stored(box) === 'charcoal:133,metal:100,wood:133' && kiln.state.produced.metal === 100 && kiln.state.produced.charcoal === 133 && kiln.state.on === false,
        { res, task: task && [task.status, task.reason, task.steps.map((s) => s.type + (s.slot !== undefined ? '@' + s.slot + ':' + s.count : ''))], oreLoads, maxOreSlots, bothSlotsMetal, stored: stored(box), produced: kiln.state.produced, ticks: n });
    }

    // =====================================================================
    // ITEMS 4 + 10 — strategy auto idle: food first, then wood/stone/cloth
    // =====================================================================
    // A real compact base, two pre-armed bots (so team armament is genuinely
    // complete and strategy auto has no close hostile contact), a berry bush and
    // tree/stone/hemp scenery around it. blue-1 is nearest home -> auto scout;
    // blue-2 is the idle team member that must take real self-directed work.
    const auto = (() => {
      const resources = [{ id: 'stone-1', type: 'stone', x: 8, y: FLAT, z: -5, radius: 0.66, scale: 1 }];
      const trees = [{ index: 201, x: -8, y: FLAT, z: 5, radius: 0.8, species: 1 }, { index: 202, x: -9, y: FLAT, z: -4, radius: 0.8, species: 1 }];
      const hemp = [{ id: 'hemp-1', x: -6, y: FLAT, z: 1, radius: 0.5, scale: 1, yaw: 0 }];
      // Berry bush ids must be ones that really bear fruit (index multiple of 10).
      const berries = [{ id: 'berry-10', x: 7, y: FLAT, z: 5, radius: 0.6, scale: 1, yaw: 0 }, { id: 'berry-20', x: -6, y: FLAT, z: 7, radius: 0.6, scale: 1, yaw: 0 }];
      const r = mkRoom('of_auto_idle', { resources, trees, hemp, berries });
      const base = placeBase(r, 'blue-1', 0, 0, 'of-auto-a');
      base.door.data.lock = { locked: true, code: '2468', authorized: ['blue-1', 'blue-2'], side: 1 };
      const kit = (x, z, hunger) => {
        r.spawnBot({ id: x, name: x, teamId: 'blue', position: [x === 'blue-1' ? 2 : 9, FLAT, x === 'blue-1' ? 2 : 6], yaw: 0,
          loadout: { tool: 'uzi', items: [{ id: 'rock', count: 1 }, { id: 'torch', count: 1 }, { id: 'axe', count: 1 }, { id: 'uzi', count: 1 }, { id: '9mm_bullets', count: 4 }] } });
        const rec = r.agents.get(x); rec.player.hunger = hunger; rec.player.water = hunger;
        return rec;
      };
      const blue1 = kit('blue-1', 0, 100), blue2 = kit('blue-2', 0, 40);
      const s = r.agents.strategy;
      s.ensureGroup('blue');
      s.registerBase('blue', { x: base.chest.data.x, y: base.chest.data.base, z: base.chest.data.z, chestUid: base.chest.uid, furnaceUid: base.furnace.uid });
      s.enableGroup('blue', true);
      return { r, base, s, blue1, blue2 };
    })();
    {
      const { r, base, s, blue2 } = auto;
      const d = r.agents.discovery;
      const seen = [];
      let sawArmed = false, scoutBot = null, autoRunLowPriority = false, preempted = false, preemptReal = null;
      let evIdx = 0;
      // Phase A: armament completes (pre-armed loadout), grace passes, the idle
      // team member starts a real low-priority Discovery job with FOOD first.
      let n = 0, foodJob = null, foodTask = null;
      for (; n < 500; n++) {
        step(r, 100);
        const ev = r.agents.events;
        for (; evIdx < ev.length; evIdx++) {
          const e = ev[evIdx];
          if (e.type === 'strategy:armament_complete') sawArmed = true;
          if (e.type === 'strategy:scout_started') scoutBot = e.botId;
          if (e.type === 'discovery:job_started' && e.auto) seen.push({ kind: 'job', item: e.item, botId: e.botId });
          if (e.type === 'idle:auto_work') seen.push({ kind: 'idle', what: e.kind, item: e.item || null, botId: e.botId });
        }
        if (!foodJob && d.jobs.has('blue-2')) {
          const j = d.jobs.get('blue-2');
          if (j && j.item === 'berries' && j.auto) {
            const t = r.botTask('blue-2');
            const active = r.agents.worker.active.get('blue-2');
            if (t && t.id === j.runId && t.status === 'running' && active && active.run.lowPriority === true) {
              foodJob = { item: j.item, runId: j.runId }; foodTask = t; autoRunLowPriority = true;
            }
          }
        }
        if (foodJob && n > 5) break;
      }
      const tw = r.botTask('blue-2');
      check('A1 with strategy auto ON, team armament genuinely complete and no close hostile contact, blue-1 takes the auto scout trip while the idle blue-2 waits out an idle grace and then starts a real self-directed Discovery job — choosing berries FIRST (hunger 40, carried berries 0) as a low-priority WorkerRunner run that really approaches and picks real berries',
        sawArmed && scoutBot === 'blue-1' && !!foodJob && autoRunLowPriority && tw && tw.name === 'discover berries' &&
        tw.steps.some((q) => q.type === 'pickBerry' && q.berryId === 'berry-10' && q.count === 6) &&
        seen.some((x) => x.kind === 'idle' && x.what === 'food' && x.item === 'berries' && x.botId === 'blue-2') &&
        seen.some((x) => x.kind === 'job' && x.item === 'berries' && x.botId === 'blue-2') &&
        r.agents.idle.describe('blue-2') && r.agents.idle.describe('blue-2').status === 'auto_work',
        { sawArmed, scoutBot, foodJob, autoRunLowPriority, tw: tw && { name: tw.name, status: tw.status, steps: tw.steps.map((q) => [q.type, q.berryId, q.count, q.status]) }, seen, idle: r.agents.idle.describe('blue-2'), arm: s.groups.get('blue').armament && { complete: s.groups.get('blue').armament.complete, armed: s.groups.get('blue').armament.armed, total: s.groups.get('blue').armament.total } });
      // Phase B: the picked berries are really eaten through the authoritative
      // action (hunger rises back to the lowNeedExit hysteresis), then the bot
      // tops the carried reserve back up from the second bush.
      let ate = false, hungerAfterEat = 0, berriesAfterEat = 0;
      for (let k = 0; k < 700; k++) {
        step(r, 100);
        if (r.agents.events.some((e) => e.type === 'discovery:auto_eat_started' && e.botId === 'blue-2')) ate = true;
        if (ate && d.stats.berriesEaten > 0 && !d.survival.has('blue-2') && count(blue2, 'berries') >= 2) {
          hungerAfterEat = blue2.player.hunger; berriesAfterEat = count(blue2, 'berries');
          if (hungerAfterEat >= 60 && berriesAfterEat >= 2) break;
        }
      }
      const b1 = r.world.berries.get('berry-10') || { picked: {} }, b2 = r.world.berries.get('berry-20') || { picked: {} };
      const pickedSlices = Object.keys(b1.picked || {}).length + Object.keys(b2.picked || {}).length;
      check('A2 the auto worker eats its real harvested berries through the authoritative eat action and hysteresis: hunger rises from 40 back to >= 60, 5 real berries are consumed (berriesEaten=5, autoMeals>=1, bush slices really picked), and the carried reserve is topped back up',
        ate && d.stats.autoMeals >= 1 && d.stats.berriesEaten >= 5 && hungerAfterEat >= 60 && berriesAfterEat >= 2 && pickedSlices >= 7 &&
        count(blue2, 'berries') === berriesAfterEat && Math.abs((blue2.player.hunger) - 40 - d.stats.berriesEaten * rules.BERRY_HUNGER_RESTORE) < 2.5,
        { ate, hungerAfterEat, berriesAfterEat, pickedSlices, stats: { autoMeals: d.stats.autoMeals, berriesEaten: d.stats.berriesEaten }, inv: blue2.inventory.filter(Boolean), h: blue2.player.hunger, picked1: b1.picked, picked2: b2.picked });
      // Phase C: with food secured the same idle member gathers WOOD/STONE/CLOTH
      // from a known real target, hauls the surplus into the team's real base
      // chest (depleting an authoritative tree/node and crediting the chest).
      let gatherItem = null, gatherTask = null, haulSeen = false, haulEvents = [];
      for (let k = 0; k < 1400; k++) {
        step(r, 100);
        for (const e of r.agents.events) if (e.type === 'discovery:haul_started' && e.auto && e.botId === 'blue-2' && !haulEvents.includes(e)) haulEvents.push(e);
        if (!gatherItem && d.jobs.has('blue-2')) {
          const j = d.jobs.get('blue-2');
          if (j && j.auto && ['wood', 'stone', 'cloth'].includes(j.item)) {
            const t = r.botTask('blue-2');
            if (t && t.id === j.runId && t.status === 'running') { gatherItem = j.item; gatherTask = t; }
          }
        }
        if (haulEvents.length) haulSeen = true;
        if (gatherItem && haulSeen && ['wood', 'stone', 'cloth'].some((it) => itemCount(base.chest, it) > 0)) break;
      }
      const chestGains = ['wood', 'stone', 'cloth'].filter((it) => itemCount(base.chest, it) > 0).map((it) => it + ':' + itemCount(base.chest, it));
      const gatherSteps = gatherTask ? gatherTask.steps.map((q) => q.type + (q.tool ? ':' + q.tool : '')) : [];
      check('A3 after food, the idle team member takes real wood/stone/cloth gathering from a known target (discover wood/stone/cloth) and hauls the surplus to the team\'s real base chest — the chest really gains the gathered item and a real tree/node/hemp was worked',
        !!gatherItem && ['wood', 'stone', 'cloth'].includes(gatherItem) && gatherSteps.some((s) => /^(chopTree|gather|pickHemp)/.test(s)) && haulSeen &&
        haulEvents.some((e) => e.chestUid === base.chest.uid) && chestGains.length >= 1 && chestGains.some((c) => c.startsWith(gatherItem + ':')) &&
        (gatherItem !== 'wood' || (r.world.trees.get(201).health < 20 || r.world.trees.get(202).health < 20)) &&
        (gatherItem !== 'stone' || r.world.resources.get('stone-1').hitsTaken > 0) && (gatherItem !== 'cloth' || r.world.hemp.get('hemp-1').alive === false),
        { gatherItem, gatherSteps, haulSeen, haulEvents: haulEvents.map((e) => ({ chestUid: e.chestUid, items: e.items })), chestGains, chest: stored(base.chest), trees: { t201: r.world.trees.get(201).health, t202: r.world.trees.get(202).health }, stoneHits: r.world.resources.get('stone-1').hitsTaken, hempAlive: r.world.hemp.get('hemp-1').alive, stats: d.stats });
    }
    // D: pre-emption by a real controller job, on its own team so the scout's
    // long trip (blue-1) does not end and draft blue-2 mid-test.
    {
      const r = mkRoom('of_auto_preempt', {
        resources: [{ id: 'stone-1', type: 'stone', x: 8, y: FLAT, z: -5, radius: 0.66, scale: 1 }],
        trees: [{ index: 201, x: -8, y: FLAT, z: 5, radius: 0.8, species: 1 }],
        berries: [{ id: 'berry-10', x: 7, y: FLAT, z: 5, radius: 0.6, scale: 1, yaw: 0 }, { id: 'berry-20', x: -6, y: FLAT, z: 7, radius: 0.6, scale: 1, yaw: 0 }],
      });
      const base = placeBase(r, 'blue-1', 0, 0, 'of-auto-d');
      base.door.data.lock = { locked: true, code: '1357', authorized: ['blue-1', 'blue-2'], side: 1 };
      r.spawnBot({ id: 'blue-1', name: 'blue-1', teamId: 'blue', position: [2, FLAT, 2], yaw: 0, loadout: { tool: 'uzi', items: [{ id: 'rock', count: 1 }, { id: 'torch', count: 1 }, { id: 'axe', count: 1 }, { id: 'uzi', count: 1 }, { id: '9mm_bullets', count: 4 }] } });
      r.spawnBot({ id: 'blue-2', name: 'blue-2', teamId: 'blue', position: [9, FLAT, 6], yaw: 0, loadout: { tool: 'uzi', items: [{ id: 'rock', count: 1 }, { id: 'torch', count: 1 }, { id: 'axe', count: 1 }, { id: 'uzi', count: 1 }, { id: '9mm_bullets', count: 4 }] } });
      const blue2 = r.agents.get('blue-2'); blue2.player.hunger = 40; blue2.player.water = 40;
      const s = r.agents.strategy, d = r.agents.discovery;
      s.ensureGroup('blue');
      s.registerBase('blue', { x: base.chest.data.x, y: base.chest.data.base, z: base.chest.data.z, chestUid: base.chest.uid, furnaceUid: base.furnace.uid });
      s.enableGroup('blue', true);
      let autoBefore = null, startedReal = null, preemptEv = null;
      for (let k = 0; k < 400 && !autoBefore; k++) {
        step(r, 100);
        const active = r.agents.worker.active.get('blue-2');
        if (active && active.run.lowPriority === true && active.run.status === 'running' && /^(discover |explore |haul to chest)/.test(active.run.name)) {
          autoBefore = { id: active.run.id, name: active.run.name };
          startedReal = r.botRunScript('blue-2', { name: 'real controller job', speed: 2.4, steps: [{ type: 'goto', x: base.chest.data.x, z: base.chest.data.z }] });
          preemptEv = r.agents.events.find((e) => e.type === 'worker:cancelled' && e.runId === autoBefore.id) || null;
        }
      }
      const realTaskNow = r.botTask('blue-2');
      check('A4 real work always wins over the strategy-auto fallback: a normal job started while the bot is on a low-priority auto run is accepted, cancels the auto run with preempted_by_work, and the real job owns the worker',
        !!autoBefore && startedReal && startedReal.ok && preemptEv && preemptEv.reason === 'preempted_by_work' &&
        realTaskNow && realTaskNow.id === startedReal.runId && realTaskNow.name === 'real controller job' && realTaskNow.status === 'running' &&
        r.agents.worker.active.get('blue-2').run.lowPriority === false,
        { autoBefore, startedReal, preemptEv, realTaskNow: realTaskNow && [realTaskNow.id, realTaskNow.name, realTaskNow.status], active: r.agents.worker.active.get('blue-2') && r.agents.worker.active.get('blue-2').run });
      // Let the real job finish, then verify no pre-empted target was recorded
      // as gone and the bot resumes strategy-auto self-directed work.
      let resumedAuto = null, failuresAfter = [], sawRealDone = false;
      for (let k = 0; k < 240; k++) {
        step(r, 100);
        const t2 = r.botTask('blue-2');
        if (startedReal && t2 && t2.id === startedReal.runId && ['done', 'failed'].includes(t2.status)) sawRealDone = true;
        if (sawRealDone && d.jobs.size === 0 && d.searches.size === 0 && failuresAfter.length === 0) failuresAfter = r.agents.knowledge.failuresOf('blue-2').map((f) => f.key + ':' + f.reason);
        const active = r.agents.worker.active.get('blue-2');
        if (sawRealDone && active && active.run.lowPriority === true && /^(discover |explore |haul to chest)/.test(active.run.name)) { resumedAuto = { name: active.run.name, low: active.run.lowPriority, id: active.run.id }; break; }
      }
      check('A5 pre-emption is not a failure: after the real job ends the bot resumes strategy-auto self-directed work (a fresh low-priority Discovery run), and no pre-empted target is marked gone/depleted (no berry/tree/node failure recorded, jobsPreempted counted)',
        !!resumedAuto && resumedAuto.low === true && !failuresAfter.some((f) => /preempted_by_work|berry-10|tree:201|stone-1/.test(f)) &&
        (d.stats.jobsPreempted + d.stats.explorePreempted) >= 1 && r.agents.knowledge.recall('blue-2', { item: 'berries', maxAgeMs: 180000 }).length + r.agents.knowledge.recall('blue-2', { item: 'wood', maxAgeMs: 180000 }).length > 0,
        { autoBefore, resumedAuto, failuresAfter, jobsPreempted: d.stats.jobsPreempted, explorePreempted: d.stats.explorePreempted, stats: d.stats, tasks: ['blue-1', 'blue-2'].map((id) => r.botTask(id) && [r.botTask(id).name, r.botTask(id).status]) });
    }
    // T-auto-off: a team without auto (or before armament completes) keeps the
    // original idle_home behaviour: no self-directed work, it walks home.
    {
      const r = mkRoom('of_auto_off', { resources: [{ id: 'stone-1', type: 'stone', x: 8, y: FLAT, z: -5, radius: 0.66, scale: 1 }], trees: [{ index: 201, x: -8, y: FLAT, z: 5, radius: 0.8, species: 1 }], berries: [{ id: 'berry-10', x: 7, y: FLAT, z: 5, radius: 0.6, scale: 1, yaw: 0 }] });
      const base = placeBase(r, 'blue-1', 0, 0, 'of-auto-off');
      base.door.data.lock = null;
      r.spawnBot({ id: 'blue-1', name: 'blue-1', teamId: 'blue', position: [9, FLAT, 6], loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }, { id: 'torch', count: 1 }] } });
      const s = r.agents.strategy; s.ensureGroup('blue'); s.registerBase('blue', { x: base.chest.data.x, y: base.chest.data.base, z: base.chest.data.z, chestUid: base.chest.uid });
      // group.enabled/auto stay OFF
      r.agents.get('blue-1').player.hunger = 40;
      for (let i = 0; i < 160; i++) step(r, 100);
      const ev = r.agents.events.filter((e) => e.botId === 'blue-1').map((e) => e.type);
      const st = r.agents.idle.describe('blue-1');
      check('A6 non-auto behaviour is intact: with strategy auto off the hungry idle bot starts no self-directed Discovery job, gathers/eats nothing and instead walks home through the real door (idle:return_home -> at_home)',
        !ev.includes('idle:auto_work') && !r.agents.discovery.jobs.has('blue-1') && !r.agents.discovery.searches.has('blue-1') && ev.includes('idle:return_home') &&
        st && st.status === 'at_home' && count(r.agents.get('blue-1'), 'berries') === 0 && r.agents.get('blue-1').player.hunger < 40 && base.door.data.open === false,
        { ev, st, hunger: r.agents.get('blue-1').player.hunger, doorOpen: base.door.data.open, jobs: [...r.agents.discovery.jobs.keys()], searches: [...r.agents.discovery.searches.keys()] });
    }

    // =====================================================================
    // SURVIVAL FORAGING FOR WORKING BOTS (owner items 4 + 8)
    // With the zero-need health drain live, a bot on a long worker run must
    // feed itself: pre-empt at a safe point, eat carried berries, otherwise go
    // to a known ripe bush or walk a real search for one, pick real berries,
    // eat to the lowNeedExit hysteresis and resume the SAME interrupted run.
    // =====================================================================
    // S1: known bushes, no carried food, low hunger AND water on a worker run.
    {
      const r = mkRoom('of_survival_builder', {
        trees: [{ index: 5, x: 4, y: FLAT, z: 0, radius: 0.8, species: 1 }],
        berries: [{ id: 'berry-10', x: 2, y: FLAT, z: 1, radius: 0.6, scale: 1, yaw: 0 }, { id: 'berry-20', x: -2, y: FLAT, z: 1, radius: 0.6, scale: 1, yaw: 0 }],
      });
      r.spawnBot({ id: 'builder-1', name: 'builder-1', teamId: 'blue', position: [0, FLAT, 0], yaw: 0, loadout: { tool: 'stone_axe', items: [{ id: 'stone_axe', count: 1 }] } });
      const rec = r.agents.get('builder-1'), d = r.agents.discovery;
      rec.player.hunger = 20; rec.player.water = 20;
      const run = r.botRunScript('builder-1', [{ type: 'chopTree', treeIndex: 5, hits: 10 }]);
      // Both bushes are inside the bot's real perception range (LOS on flat
      // ground) so this is a KNOWN-bush forage, not a blind search.
      r.agents.knowledge.observe('builder-1');
      const knownBefore = r.agents.knowledge.recall('builder-1', { item: 'berries', maxAgeMs: 180000 }).length;
      let interrupted = false, resumed = false, minHealth = 100, minNeed = 20, needAfter = 0, picked = 0;
      const kinds = [];
      let evIdx = 0;
      for (let i = 0; i < 1400; i++) {
        step(r, 100);
        const t = r.botTask('builder-1'), ev = r.agents.events;
        for (; evIdx < ev.length; evIdx++) {
          const e = ev[evIdx];
          if (e.botId !== 'builder-1') continue;
          if (e.type === 'discovery:survival_forage_started') kinds.push('forage:' + e.kind + ':' + (e.berryId || ''));
          if (e.type === 'discovery:survival_search_started') kinds.push('search');
          if (e.type === 'worker:interrupted' && e.reason === 'low_need') kinds.push('interrupt');
          if (e.type === 'worker:resumed') kinds.push('resume');
        }
        minHealth = Math.min(minHealth, rec.player.health);
        minNeed = Math.min(minNeed, Math.min(rec.player.hunger, rec.player.water));
        picked = Math.max(picked, d.stats.survivalBerriesPicked || 0);
        if (t && t.id === run.runId && t.status === 'interrupted') interrupted = true;
        if (interrupted && t && t.id === run.runId && (t.status === 'running' || t.status === 'done')) resumed = true;
        if (resumed && !d.survival.has('builder-1')) needAfter = Math.max(needAfter, Math.min(rec.player.hunger, rec.player.water));
        if (resumed && t && t.status === 'done') break;
      }
      const task = r.botTask('builder-1'), tree = r.world.trees.get(5);
      const slices = ['berry-10', 'berry-20'].reduce((n, id) => { const b = r.world.berries.get(id); return n + (b && b.picked ? Object.keys(b.picked).length : 0); }, 0);
      const pickIdx = kinds.findIndex((k) => k.startsWith('forage:pick:'));
      const orderOk = kinds.includes('interrupt') && pickIdx >= 0 && kinds.includes('resume') && kinds.indexOf('interrupt') < pickIdx && pickIdx < kinds.indexOf('resume');
      check('S1 a builder on a long worker run at low hunger/water (20/20) with NO carried food pre-empts at a safe point (worker:interrupted low_need), goes to a KNOWN real bush, picks real berries via pick_berry, eats them via the authoritative eat action back to >= 60 hysteresis, then resumes and completes the SAME interrupted run — alive, health 100, needs never hit zero',
        run.ok && knownBefore >= 1 && interrupted && resumed && task && task.id === run.runId && task.status === 'done' && task.reason == null &&
        d.stats.preempts === 1 && d.stats.survivalForages >= 1 && picked >= 6 && slices === picked && d.stats.berriesEaten >= 6 && d.stats.resumed === 1 &&
        needAfter >= 60 && minNeed > 0 && minHealth === 100 && rec.player.alive !== false && rec.player.health === 100 && tree && tree.health < 20 &&
        orderOk && rec.player.hunger >= 60 && rec.player.water >= 60,
        { run, task: task && [task.id, task.status, task.reason], knownBefore, interrupted, resumed, picked, slices, minHealth, minNeed, needAfter, kinds, stats: d.stats, hunger: rec.player.hunger, water: rec.player.water, berries: count(rec, 'berries'), treeHealth: tree && tree.health, survival: d.survival.get('builder-1') || null });
    }
    // S2: no bush is known at the moment needs go low — the bot must walk a
    // REAL search, perceive a bush, then pick/eat/resume. Bushes sit on a ring
    // outside the initial 32 m perception range, 8 of them 45 degrees apart, so
    // any reachable search destination (14..40 m from where the bot stands) is
    // within 32 m of at least one real bush.
    {
      const berries = [];
      for (let k = 0; k < 8; k++) {
        const a = k * Math.PI / 4 + 0.15;
        berries.push({ id: 'berry-' + (10 + k * 10), x: Math.round(Math.cos(a) * 38 * 100) / 100, y: FLAT, z: Math.round(Math.sin(a) * 38 * 100) / 100, radius: 0.6, scale: 1, yaw: 0 });
      }
      const r = mkRoom('of_survival_search', { trees: [{ index: 5, x: 44, y: FLAT, z: 0, radius: 0.8, species: 1 }], berries });
      r.spawnBot({ id: 'searcher-1', name: 'searcher-1', teamId: 'blue', position: [0, FLAT, 0], yaw: 0, loadout: { tool: 'stone_axe', items: [{ id: 'stone_axe', count: 1 }] } });
      const rec = r.agents.get('searcher-1'), d = r.agents.discovery;
      rec.player.hunger = 25; rec.player.water = 25;
      const run = r.botRunScript('searcher-1', [{ type: 'chopTree', treeIndex: 5, hits: 6 }]);
      r.agents.knowledge.observe('searcher-1');
      const knownBefore = r.agents.knowledge.recall('searcher-1', { item: 'berries', maxAgeMs: 180000 }).length;
      let interrupted = false, resumed = false, minHealth = 100, minNeed = 25, needAfter = 0, picked = 0, searched = 0, forages = 0;
      let evIdx = 0;
      for (let i = 0; i < 2600; i++) {
        step(r, 100);
        const t = r.botTask('searcher-1'), ev = r.agents.events;
        for (; evIdx < ev.length; evIdx++) {
          const e = ev[evIdx];
          if (e.botId !== 'searcher-1') continue;
          if (e.type === 'discovery:survival_search_started') searched++;
          if (e.type === 'discovery:survival_forage_started' && e.kind === 'pick') forages++;
        }
        minHealth = Math.min(minHealth, rec.player.health);
        minNeed = Math.min(minNeed, Math.min(rec.player.hunger, rec.player.water));
        picked = Math.max(picked, d.stats.survivalBerriesPicked || 0);
        if (t && t.id === run.runId && t.status === 'interrupted') interrupted = true;
        if (interrupted && t && t.id === run.runId && (t.status === 'running' || t.status === 'done')) resumed = true;
        if (resumed && !d.survival.has('searcher-1')) needAfter = Math.max(needAfter, Math.min(rec.player.hunger, rec.player.water));
        if (resumed && t && t.status === 'done') break;
      }
      const task = r.botTask('searcher-1'), tree = r.world.trees.get(5);
      const slices = berries.reduce((n, b) => { const w = r.world.berries.get(b.id); return n + (w && w.picked ? Object.keys(w.picked).length : 0); }, 0);
      check('S2 with NO berries known when needs go low (all bushes are outside the initial 32 m perception range) the working bot pre-empts, walks a REAL search around its current position, perceives a real bush, picks berries, eats to >= 60 hysteresis, then resumes and completes the SAME interrupted run — alive, health 100, nothing invented',
        run.ok && knownBefore === 0 && searched >= 1 && forages >= 1 && interrupted && resumed && task && task.id === run.runId && task.status === 'done' &&
        picked >= 6 && slices === picked && d.stats.survivalSearches >= 1 && d.stats.berriesEaten >= 6 && d.stats.resumed === 1 &&
        needAfter >= 60 && minNeed > 0 && minHealth === 100 && rec.player.alive !== false && rec.player.health === 100 && tree && tree.health < 20,
        { run, knownBefore, searched, forages, interrupted, resumed, picked, slices, minHealth, minNeed, needAfter, task: task && [task.id, task.status, task.reason], stats: d.stats, hunger: rec.player.hunger, water: rec.player.water, berries: count(rec, 'berries'), treeHealth: tree && tree.health, survival: d.survival.get('searcher-1') || null });
    }
    // S3: the REAL active-construction case. A one-builder crew site with an
    // in-flight construction order; the builder starts at hunger/water 20 with
    // no carried food. Survival pre-empts the construction order, feeds the
    // builder with real foraged berries and resumes; the construction claim is
    // never reported worker_task_lost and the order really completes.
    {
      const r = mkRoom('of_survival_construction', {
        trees: [{ index: 5, x: 8, y: FLAT, z: 0, radius: 0.8, species: 1 }],
        berries: [{ id: 'berry-10', x: 3, y: FLAT, z: 2, radius: 0.6, scale: 1, yaw: 0 }, { id: 'berry-20', x: -3, y: FLAT, z: 2, radius: 0.6, scale: 1, yaw: 0 }],
      });
      // eslint-disable-next-line global-require
      const { fitBlueprintToSite } = require('../server/agents/construction');
      r.spawnBot({ id: 'builder-1', name: 'builder-1', teamId: 'blue', position: [-6, FLAT, 6], yaw: 0, loadout: { tool: 'rock', items: rules.starterInventory() } });
      const bp = baseBlueprints.generateCompactBlueprint('of-s3');
      const fit = fitBlueprintToSite(bp, { x: 0, z: 0 }, { sampler: flat });
      const made = r.createConstructionSite({ owner: 'builder-1', crew: ['builder-1'], blueprint: bp, placement: fit.placement, sources: {}, speed: 2.8 });
      const site = made.ok ? r.agents.constructions.get(made.siteId) : null;
      const rec = r.agents.get('builder-1'), d = r.agents.discovery;
      rec.player.hunger = 20; rec.player.water = 20;
      let preempted = false, resumed = false, claimsSeen = 0, minHealth = 100, minNeed = 20, needAfter = 0;
      for (let i = 0; i < 3000 && site; i++) {
        step(r, 100);
        const st = r.agents.constructions.get(made.siteId); if (!st) break;
        claimsSeen = Math.max(claimsSeen, Object.keys(st.ledger.claims).length);
        const t = r.botTask('builder-1');
        if (t && t.status === 'interrupted' && t.reason === 'low_need') preempted = true;
        if (preempted && t && t.status === 'running' && !d.survival.has('builder-1')) { resumed = true; needAfter = Math.max(needAfter, Math.min(rec.player.hunger, rec.player.water)); }
        minHealth = Math.min(minHealth, rec.player.health); minNeed = Math.min(minNeed, Math.min(rec.player.hunger, rec.player.water));
        if (resumed && (st.stats.ordersDone || 0) >= 1 && i > 0) break;
      }
      const st = site ? r.agents.constructions.get(made.siteId) : null;
      const ev = r.agents.events.map((e) => e.type + ':' + (e.kind || '') + ':' + (e.reason || ''));
      check('S3 an ordinary crew builder on a REAL active construction site at low hunger/water (20/20) with no carried food pre-empts its in-flight construction order (worker:interrupted low_need), forages/eats real berries back to >= 60, resumes the SAME order and completes it — the construction claim is never lost (no worker_task_lost), the builder stays alive at health 100 and the site records a completed order',
        made.ok && !!site && preempted && resumed && claimsSeen >= 1 && (st.stats.ordersDone || 0) >= 1 &&
        !ev.some((e) => /worker_task_lost/.test(e)) && d.stats.preempts === 1 && d.stats.berriesEaten >= 5 && (d.stats.survivalBerriesPicked || 0) >= 5 &&
        needAfter >= 60 && minNeed > 0 && minHealth === 100 && rec.player.alive !== false && rec.player.health === 100 && d.stats.resumed === 1,
        { made: made.ok, reason: made.reason, preempted, resumed, claimsSeen, ordersDone: st && st.stats.ordersDone, ordersFailed: st && st.stats.ordersFailed, needAfter, minNeed, minHealth, health: rec.player.health, alive: rec.player.alive, hunger: rec.player.hunger, water: rec.player.water, stats: d.stats, bad: ev.filter((e) => /worker_task_lost|order_failed/.test(e)).slice(0, 6) });
    }
  } catch (e) {
    console.error(e && e.stack || e);
    check('probe completed without unexpected exception', false, String(e && e.stack || e));
  }
  Date.now = realNow;
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
