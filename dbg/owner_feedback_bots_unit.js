'use strict';
// Owner-feedback round + revamp: bot runtime fixes (items 1, 2, 4, 10).
//  1) bots close doors behind them even when the door was already open, when a
//     walk is cancelled/failed/re-planned while holding an open door, when a
//     waiter takes over the open door, and defensive/tactical moves no longer
//     use a leave-open policy;
//  2) both real furnace ore slots are physically filled and smelted together
//     (explicit slot 0/1 loads from BaseManager bills and construction orders,
//     up to 2 stacks per burn). Revamp: construction smelting is asynchronous —
//     _trySmeltAll loads+lights and releases the bot (no waitFurnace), the
//     furnace burns unattended, _tryCollectFurnace unloads+deposits when off;
//  4) food is a normal task / idle-boundary action: an idle bot eats carried
//     berries through the authoritative eat action (quickEat / hysteresis), or
//     forages real berries as a low-priority job. Low needs NEVER pre-empt an
//     in-flight worker/task run, and server bots take NO zero-need health
//     damage or death (human client 1 hp/s zero-need rule unchanged);
// 10) UNIVERSAL idle work: any genuinely idle bot — strategy-auto or not,
//     armed or not, completed-site crew, ordinary bot, or an active-site crew
//     member with no claim/order (a dispatch gap) — takes real self-directed
//     Discovery work after a short ~700 ms grace: food first when low or short
//     of the berry reserve, then hauling surplus to its own/team/base chest,
//     then wood/stone/cloth gathering, then a local scenery search; targets and
//     searches stay local (site for active crew, home/base otherwise). Every
//     auto run is lowPriority and pre-empted by any real job; pre-empted targets
//     are never marked gone. Home fallback only runs when there is truly
//     nothing else to do (empty world, no base stock).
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
      // This probe is about the cancelled walk closing its adopted door; keep
      // universal idle recovery from starting a fresh return-home run 40 ticks
      // later so the cancelled task/walker state can be inspected cleanly.
      r.agents.idle.tickBot = () => false;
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
      // Anti-oscillation contract: a scenery-catalog bump while the bot is mid-
      // crossing an already-open gate no longer replans a still-valid route;
      // the close obligation is carried by the gate itself and still honoured.
      check('D4 a mid-crossing catalog revision with a still-valid open-door route no longer forces a replan: the gate keeps its close obligation, the door is closed behind the bot, the lease is released and the walk still arrives inside',
        bumped && task && task.status === 'done' && !ev.includes('nav:terrain_replanned') && base.door.data.open === false &&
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
    // F3: the async construction smelt flow (owner revamp: _trySmeltOp is gone).
    // _trySmeltAll starts one smelt order that withdraws fuel+ore, loads both
    // physical ore slots explicitly (slot 0: 50, slot 1: 50), lights the furnace
    // and releases the bot immediately (no waitFurnace). The real furnace burns
    // unattended with both ore slots filled; when it goes out,
    // _tryCollectFurnace creates the unload+deposit order and the site chest
    // ends with metal:100 + charcoal:133 + wood:133.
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
        blueprint: { slots: [{ id: 'furnace-slot', required: true, accepts: ['furnace'] }], parts: [] },
        ledger: { slots: { 'furnace-slot': { state: 'installed', uid: 'kiln' } }, claims: {}, events: [], gapsByBot: {}, skipUntil: {}, failures: [], smelting: {} },
        stats: { ordersStarted: 0 } };
      // The real plan for one code lock: 100 metal from 100 metal_ore, burn 300 s.
      const plan = { operations: [{ kind: 'smelt', input: 'metal_ore', output: 'metal', batches: 100, outputCount: 100, burnSeconds: 300 }] };
      const res = r.agents.constructions._trySmeltAll(site, rec, plan, 'yard', [{ uid: 'yard', counts: { metal_ore: 100, wood: 300 } }], fake);
      const startTask = res && res.ok ? r.botTask('smelter') : null;
      const startLoads = startTask ? startTask.steps.filter((s) => s.type === 'loadFurnace' && s.itemId === 'metal_ore').map((s) => s.slot + ':' + s.count).join(',') : '';
      const startFuel = startTask ? startTask.steps.filter((s) => s.type === 'loadFurnace' && s.itemId === 'wood').reduce((n, s) => n + s.count, 0) : 0;
      const hasWait = startTask ? startTask.steps.some((s) => s.type === 'waitFurnace') : true;
      let n = 0, maxOreSlots = 0, bothSlotsMetal = false, sawOn = false;
      r.lastTick = fake;
      if (res && res.ok && startTask) {
        // Let the start order run: withdraw fuel+ore, load both slots, light.
        while (n++ < 3000) {
          fake += 100; r.lastTick = fake - 100; r.tick(); kiln.lastTick = fake;
          const ore = kiln.state.ore;
          if (ore.filter(Boolean).length > maxOreSlots) maxOreSlots = ore.filter(Boolean).length;
          if (ore[0] && ore[1] && ore[0].id === 'metal_ore' && ore[1].id === 'metal_ore' && ore[0].count > 0 && ore[1].count > 0) bothSlotsMetal = true;
          if (kiln.state.on === true) sawOn = true;
          const t = r.botTask('smelter');
          if (t && t.id === startTask.id && t.status === 'done') break;
        }
      }
      const startDone = r.botTask('smelter');
      const afterStart = { chest: stored(box), on: kiln.state.on, ore: kiln.state.ore.map((s) => s && (s.id + ':' + s.count)), fuel: kiln.state.fuel && kiln.state.fuel.count, task: startDone && [startDone.id, startDone.status, startDone.reason] };
      // The runtime monitor would drop the finished start claim (and keep
      // ledger.smelting as the in-flight marker while the furnace burns).
      if (startTask) for (const [cid, c] of Object.entries(site.ledger.claims)) if (c && c.runId === startTask.id) delete site.ledger.claims[cid];
      let burnTicks = 0;
      while (kiln.state.on === true && burnTicks++ < 5000) { fake += 100; r.lastTick = fake - 100; r.tick(); kiln.lastTick = fake; }
      const burned = { on: kiln.state.on, produced: { ...kiln.state.produced }, ore: kiln.state.ore.map((s) => s && (s.id + ':' + s.count)), output: kiln.state.output.map((s) => s && (s.id + ':' + s.count)) };
      const collectRes = r.agents.constructions._tryCollectFurnace(site, rec, 'yard', fake);
      const collectTask = collectRes && collectRes.ok ? r.botTask('smelter') : null;
      const collectClaim = Object.values(site.ledger.claims).find((c) => c && c.botId === 'smelter' && c.kind === 'smelt_collect') || null;
      let m = 0;
      if (collectRes && collectRes.ok && collectTask) {
        while (m++ < 3000) {
          fake += 100; r.lastTick = fake - 100; r.tick(); kiln.lastTick = fake;
          const t = r.botTask('smelter');
          if (t && t.id === collectTask.id && ['done', 'failed', 'cancelled'].includes(t.status)) break;
        }
      }
      const collectDone = r.botTask('smelter');
      const collectSteps = collectTask ? collectTask.steps.map((s) => s.type + (s.itemId ? ':' + s.itemId : '')) : [];
      check('F3 async construction smelt: _trySmeltAll starts one smelt order with explicit dual-slot loads (slot 0:50, slot 1:50), top-up fuel wood 167 and NO waitFurnace; the bot is released after lighting and the real furnace burns unattended with both ore slots physically holding metal_ore; when it goes out _tryCollectFurnace starts the unload+deposit order and the site chest ends metal:100, charcoal:133, wood:133 (metal_ore withdrawn 0), furnace off and empty',
        !!res && res.ok && !!startTask && startLoads === '0:50,1:50' && startFuel === 167 && !hasWait && maxOreSlots === 2 && bothSlotsMetal && sawOn &&
        !!startDone && startDone.id === startTask.id && startDone.status === 'done' && afterStart.on === true && afterStart.chest === 'wood:133' && afterStart.fuel === 167 &&
        burned.on === false && burned.produced.metal === 100 && burned.produced.charcoal === 133 &&
        !!collectRes && collectRes.ok && !!collectTask && /Collect furnace/.test(collectTask.name || '') && !!collectClaim &&
        !!collectDone && collectDone.id === collectTask.id && collectDone.status === 'done' && collectSteps[0] === 'unloadFurnace' && collectSteps.includes('deposit:metal') && collectSteps.includes('deposit:charcoal') &&
        stored(box) === 'charcoal:133,metal:100,wood:133' && kiln.state.on === false && kiln.state.ore.filter(Boolean).length === 0 && kiln.state.output.filter((s) => s && s.count > 1e-9).length === 0,
        { res, startTask: startTask && [startTask.id, startTask.status, startTask.steps.map((s) => s.type + (s.slot !== undefined ? '@' + s.slot + ':' + s.count : (s.count !== undefined ? ':' + s.count : '')))], startLoads, startFuel, hasWait, maxOreSlots, bothSlotsMetal, sawOn, n, startDone: startDone && [startDone.id, startDone.status, startDone.reason], afterStart, burnTicks, burned, collectRes, collectTask: collectTask && [collectTask.id, collectTask.name, collectTask.steps.map((s) => s.type + (s.itemId ? ':' + s.itemId : ''))], collectClaim: collectClaim && [collectClaim.id, collectClaim.kind, collectClaim.botId], collectDone: collectDone && [collectDone.id, collectDone.status, collectDone.reason], collectSteps, stored: stored(box), furnace: { on: kiln.state.on, ore: kiln.state.ore, output: kiln.state.output, produced: kiln.state.produced } });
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
    // A6: UNIVERSAL idle work — neither strategy auto nor armament completion
    // is a gate. A non-strategy-auto team's hungry idle bot takes food-first
    // low-priority self-directed work, eats real berries, then gathers real
    // resources, exactly like a strategy-auto member.
    {
      const r = mkRoom('of_auto_off', {
        resources: [{ id: 'stone-1', type: 'stone', x: 8, y: FLAT, z: -5, radius: 0.66, scale: 1 }],
        trees: [{ index: 201, x: -8, y: FLAT, z: 5, radius: 0.8, species: 1 }],
        hemp: [{ id: 'hemp-1', x: -6, y: FLAT, z: 1, radius: 0.5, scale: 1, yaw: 0 }],
        berries: [{ id: 'berry-10', x: 7, y: FLAT, z: 5, radius: 0.6, scale: 1, yaw: 0 }],
      });
      const base = placeBase(r, 'blue-1', 0, 0, 'of-auto-off');
      base.door.data.lock = null;
      r.spawnBot({ id: 'blue-1', name: 'blue-1', teamId: 'blue', position: [9, FLAT, 6], yaw: 0, loadout: { tool: 'axe', items: [{ id: 'rock', count: 1 }, { id: 'torch', count: 1 }, { id: 'axe', count: 1 }] } });
      const rec = r.agents.get('blue-1'), d = r.agents.discovery, idle = r.agents.idle;
      const s = r.agents.strategy; s.ensureGroup('blue'); s.registerBase('blue', { x: base.chest.data.x, y: base.chest.data.base, z: base.chest.data.z, chestUid: base.chest.uid });
      // group.enabled / group.auto stay OFF; no armament run is ever started.
      rec.player.hunger = 40; rec.player.water = 40;
      r.agents.knowledge.observe('blue-1');
      const seen = []; let evIdx = 0, foodLow = false, ate = false, hungerAfterEat = 0, foodSteps = [], foodName = '';
      for (let i = 0; i < 1000; i++) {
        step(r, 100);
        const ev = r.agents.events;
        for (; evIdx < ev.length; evIdx++) {
          const e = ev[evIdx];
          if (e.botId !== 'blue-1') continue;
          if (e.type === 'discovery:job_started' && e.auto) seen.push('job:' + e.item);
          if (e.type === 'idle:auto_work') seen.push('idle:' + e.kind + ':' + (e.item || ''));
          if (e.type === 'discovery:auto_eat_started') { ate = true; seen.push('eat'); }
        }
        if (!foodLow && d.jobs.has('blue-1')) {
          const j = d.jobs.get('blue-1'), t = r.botTask('blue-1');
          if (j.auto && j.item === 'berries' && t && t.id === j.runId && t.status === 'running' && t.lowPriority === true) {
            foodLow = true; foodName = t.name; foodSteps = t.steps.map((q) => q.type + ':' + (q.berryId || '') + ':' + (q.count || ''));
          }
        }
        if (ate && !d.survival.has('blue-1') && d.stats.berriesEaten >= 5 && rec.player.hunger >= 60) { hungerAfterEat = rec.player.hunger; break; }
      }
      const group = s.groups.get('blue'), ev = r.agents.events.filter((e) => e.botId === 'blue-1').map((e) => e.type);
      check('A6 universal idle work needs neither strategy auto nor armament: with group enabled/auto OFF and armament incomplete, the hungry idle blue-1 still starts a low-priority self-directed FOOD job (discover berries) after the short ~700 ms idle grace, picks real berries from the real bush and eats them through the authoritative eat action back to >= 60 hunger',
        foodLow && !group.auto && !group.enabled && !(group.armament && group.armament.complete) && foodName === 'discover berries' && foodSteps.some((x) => /^pickBerry:berry-10:/.test(x)) &&
        ate && d.stats.autoMeals >= 1 && d.stats.berriesEaten >= 5 && rec.player.hunger >= 60 && rec.player.health === 100 &&
        seen.some((x) => x === 'idle:food:berries') && seen.some((x) => x === 'job:berries') && !ev.includes('strategy:armament_complete') && !r.agents.events.some((e) => e.type === 'strategy:scout_started'),
        { foodLow, foodName, foodSteps, auto: group.auto, enabled: group.enabled, arm: group.armament && { complete: group.armament.complete, armed: group.armament.armed }, ate, hungerAfterEat, hunger: rec.player.hunger, water: rec.player.water, stats: d.stats, seen, idle: idle.describe('blue-1'), ev: ev.filter((x) => /discovery:|idle:/.test(x)).slice(0, 24) });
      // After food, the same non-auto bot takes real RESOURCE work (gather
      // wood/stone/cloth) as a low-priority job and really works a target.
      let gatherItem = null, gatherSteps = [], gatherTask = null;
      for (let i = 0; i < 1800 && !gatherItem; i++) {
        step(r, 100);
        const j = d.jobs.get('blue-1');
        if (j && j.auto && ['wood', 'stone', 'cloth'].includes(j.item)) {
          const t = r.botTask('blue-1');
          if (t && t.id === j.runId && t.status === 'running') { gatherItem = j.item; gatherTask = t; gatherSteps = t.steps.map((q) => q.type + (q.tool ? ':' + q.tool : '')); }
        }
      }
      check('A6b after food is secured, the same non-strategy-auto idle bot takes real low-priority wood/stone/cloth gathering from a known target near its base and starts working it (discover wood/stone/cloth with a real chopTree/gather/pickHemp step, lowPriority run; the strategy group stays auto OFF)',
        !!gatherItem && ['wood', 'stone', 'cloth'].includes(gatherItem) && gatherSteps.some((s) => /^(chopTree|gather|pickHemp)/.test(s)) && gatherTask && gatherTask.lowPriority === true && !group.auto && !group.enabled,
        { gatherItem, gatherSteps, gatherTask: gatherTask && [gatherTask.name, gatherTask.status, gatherTask.lowPriority], auto: group.auto, enabled: group.enabled, trees: { t201: r.world.trees.get(201).health }, stoneHits: r.world.resources.get('stone-1').hitsTaken, hempAlive: r.world.hemp.get('hemp-1').alive, stats: d.stats, idle: idle.describe('blue-1') });
    }


    // =====================================================================
    // OWNER REVAMP — low needs never pre-empt work; food is a boundary task;
    // server bots take no zero-need damage; universal idle work.
    // =====================================================================
    // S0: reusable quickEat helper contract (carried real berries only, never
    // pre-empts a busy action or a real worker run, hysteresis at lowNeedExit).
    {
      const r = mkRoom('of_quick_eat', { berries: [{ id: 'berry-10', x: 2, y: FLAT, z: 1, radius: 0.6, scale: 1, yaw: 0 }] });
      r.spawnBot({ id: 'qe-1', name: 'qe-1', teamId: 'blue', position: [0, FLAT, 0], yaw: 0, loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }, { id: 'berries', count: 3 }] } });
      const rec = r.agents.get('qe-1'), d = r.agents.discovery;
      // Not low: nothing to eat.
      const noNeed = d.quickEat(rec);
      rec.player.hunger = 30; rec.player.water = 30;
      // Real worker run owns the bot: quickEat must refuse, never interrupt.
      const run = r.botRunScript('qe-1', { name: 'busy real job', speed: 2.4, steps: [{ type: 'goto', x: 10, z: 0 }] });
      const busy = d.quickEat(rec);
      const taskAfterBusy = r.botTask('qe-1');
      r.botCancelTask('qe-1', 'test_done');
      for (let i = 0; i < 3; i++) step(r, 100);
      // Idle at low need with 3 carried berries: starts one authoritative eat.
      const started = d.quickEat(rec);
      const again = d.quickEat(rec);
      let ate = 0;
      for (let i = 0; i < 120 && d.survival.has('qe-1'); i++) { step(r, 100); ate = Math.max(ate, d.stats.berriesEaten); }
      const noBerries = d.quickEat(rec);
      check('S0 quickEat(rec) is a reusable boundary helper that returns {ok, reason, eaten}: no_need at full hunger, busy (and the real run is untouched) while a real worker run owns the bot, then on an idle low-need bot it eats real carried berries through the authoritative eat action until the lowNeedExit hysteresis or the berries run out; a second call while eating reports the same meal and a bot with no carried berries gets no_berries',
        noNeed.ok === false && noNeed.reason === 'no_need' && noNeed.eaten === 0 && busy.ok === false && busy.reason === 'busy' && busy.eaten === 0 &&
        run.ok && taskAfterBusy && taskAfterBusy.id === run.runId && taskAfterBusy.status === 'running' &&
        started.ok === true && started.reason === 'eating' && started.eaten === 0 && again.ok === true && again.reason === 'eating' &&
        ate >= 3 && d.stats.autoMeals >= 1 && count(rec, 'berries') === 0 && rec.player.hunger > 40 && d.survival.has('qe-1') === false &&
        noBerries.ok === false && noBerries.reason === 'no_berries' && noBerries.eaten === 0,
        { noNeed, busy, started, again, ate, noBerries, hunger: rec.player.hunger, berries: count(rec, 'berries'), stats: d.stats, taskAfterBusy: taskAfterBusy && [taskAfterBusy.id, taskAfterBusy.status] });
    }
    // S1: a working builder at low hunger/water (20/20) with NO carried food and
    // known real bushes is NOT interrupted and eats nothing mid-order. Only
    // after the order is done does the idle bot forage the known bushes, pick
    // real berries (authoritative pick_berry), eat them through the
    // authoritative eat action back to >= 60 hysteresis, and top the reserve up.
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
      // ground) so this is a KNOWN-bush forage after the work ends.
      r.agents.knowledge.observe('builder-1');
      const knownBefore = r.agents.knowledge.recall('builder-1', { item: 'berries', maxAgeMs: 180000 }).length;
      const slices = () => ['berry-10', 'berry-20'].reduce((n, id) => { const b = r.world.berries.get(id); return n + (b && b.picked ? Object.keys(b.picked).length : 0); }, 0);
      let doneTask = null, doneAt = -1, doneSlices = 0, doneEaten = 0, interrupted = false, minHealth = 100, needAfter = 0, autoBeforeDone = 0;
      const autoEvents = []; let evIdx = 0;
      for (let i = 0; i < 2200; i++) {
        step(r, 100);
        const t = r.botTask('builder-1'), ev = r.agents.events;
        for (; evIdx < ev.length; evIdx++) {
          const e = ev[evIdx];
          if (e.botId !== 'builder-1') continue;
          if (e.type === 'discovery:job_started' && e.auto) { autoEvents.push('job:' + e.item); if (!doneTask) autoBeforeDone++; }
          if (e.type === 'discovery:auto_eat_started') { autoEvents.push('eat'); if (!doneTask) autoBeforeDone++; }
          if (e.type === 'discovery:explore_started' && e.auto) { autoEvents.push('search:' + (e.item || 'work')); if (!doneTask) autoBeforeDone++; }
          if (e.type === 'worker:interrupted') autoEvents.push('interrupt:' + (e.reason || ''));
        }
        minHealth = Math.min(minHealth, rec.player.health);
        if (t && t.status === 'interrupted') interrupted = true;
        if (!doneTask && t && t.id === run.runId && t.status === 'done') { doneTask = { id: t.id, status: t.status, reason: t.reason }; doneAt = i; doneSlices = slices(); doneEaten = d.stats.berriesEaten; }
        if (doneTask && !d.survival.has('builder-1') && d.stats.berriesEaten >= 8 && Math.min(rec.player.hunger, rec.player.water) >= 60) { needAfter = Math.max(needAfter, Math.min(rec.player.hunger, rec.player.water)); if (i > doneAt + 5) break; }
      }
      const task = r.botTask('builder-1'), tree = r.world.trees.get(5);
      check('S1 a working builder at low hunger/water (20/20) with NO carried food is NOT interrupted: the chick order completes untouched (same run id, done, zero worker:interrupted, health stays 100, zero berries eaten and zero slices picked while it worked); after the order ends the idle bot forages the KNOWN real bushes, picks real berries (pick_berry), eats them via the authoritative eat action back to >= 60 hysteresis, tops the reserve up, and the tree was really felled',
        run.ok && knownBefore >= 1 && !interrupted && doneTask && doneTask.id === run.runId && doneTask.status === 'done' && doneTask.reason == null && doneAt >= 0 &&
        doneSlices === 0 && doneEaten === 0 && autoBeforeDone === 0 && !autoEvents.some((x) => /^interrupt:/.test(x)) &&
        d.stats.autoMeals >= 1 && d.stats.berriesEaten >= 8 && slices() >= 8 && slices() === d.stats.berriesEaten + count(rec, 'berries') && count(rec, 'berries') >= 2 &&
        needAfter >= 60 && rec.player.hunger >= 60 && rec.player.water >= 60 && minHealth === 100 && rec.player.alive !== false && rec.player.health === 100 && tree && tree.health < 20 &&
        autoEvents.includes('eat') && autoEvents.some((x) => /^job:berries$/.test(x)),
        { run, knownBefore, doneTask, doneAt, doneSlices, doneEaten, autoBeforeDone, interrupted, autoEvents, picked: slices(), needAfter, minHealth, stats: d.stats, hunger: rec.player.hunger, water: rec.player.water, berries: count(rec, 'berries'), treeHealth: tree && tree.health, task: task && [task.id, task.name, task.status] });
    }
    // S2: no bush is known when needs are low and the bot is far from any: the
    // working bot is still not interrupted. After the order ends the idle bot
    // walks a REAL local search around its position, perceives a real bush, then
    // forages/eats it (a real low-priority job; nothing invented).
    {
      const berries = [];
      for (let k = 0; k < 8; k++) {
        const a = k * Math.PI / 4 + 0.15;
        berries.push({ id: 'berry-' + (10 + k * 10), x: Math.round(Math.cos(a) * 38 * 100) / 100, y: FLAT, z: Math.round(Math.sin(a) * 38 * 100) / 100, radius: 0.6, scale: 1, yaw: 0 });
      }
      const r = mkRoom('of_survival_search', { trees: [{ index: 5, x: 4, y: FLAT, z: 0, radius: 0.8, species: 1 }], berries });
      r.spawnBot({ id: 'searcher-1', name: 'searcher-1', teamId: 'blue', position: [0, FLAT, 0], yaw: 0, loadout: { tool: 'stone_axe', items: [{ id: 'stone_axe', count: 1 }] } });
      const rec = r.agents.get('searcher-1'), d = r.agents.discovery;
      rec.player.hunger = 25; rec.player.water = 25;
      const run = r.botRunScript('searcher-1', [{ type: 'chopTree', treeIndex: 5, hits: 10 }]);
      r.agents.knowledge.observe('searcher-1');
      const knownBefore = r.agents.knowledge.recall('searcher-1', { item: 'berries', maxAgeMs: 180000 }).length;
      const slices = () => berries.reduce((n, b) => { const w = r.world.berries.get(b.id); return n + (w && w.picked ? Object.keys(w.picked).length : 0); }, 0);
      let doneTask = null, doneAt = -1, doneSlices = 0, doneEaten = 0, interrupted = false, minHealth = 100, needAfter = 0, searched = 0, forages = 0, autoBeforeDone = 0, ate = false;
      let evIdx = 0;
      for (let i = 0; i < 3200; i++) {
        step(r, 100);
        const t = r.botTask('searcher-1'), ev = r.agents.events;
        for (; evIdx < ev.length; evIdx++) {
          const e = ev[evIdx];
          if (e.botId !== 'searcher-1') continue;
          if (e.type === 'discovery:explore_started' && e.auto && e.item === 'berries') { if (doneTask) searched++; else autoBeforeDone++; }
          if (e.type === 'discovery:job_started' && e.auto && e.item === 'berries') { if (doneTask) forages++; else autoBeforeDone++; }
          if (e.type === 'discovery:auto_eat_started') { if (doneTask) ate = true; else autoBeforeDone++; }
        }
        minHealth = Math.min(minHealth, rec.player.health);
        if (t && t.status === 'interrupted') interrupted = true;
        if (!doneTask && t && t.id === run.runId && t.status === 'done') { doneTask = { id: t.id, status: t.status, reason: t.reason }; doneAt = i; doneSlices = slices(); doneEaten = d.stats.berriesEaten; }
        if (doneTask && !d.survival.has('searcher-1') && d.stats.berriesEaten >= 8 && Math.min(rec.player.hunger, rec.player.water) >= 60) { needAfter = Math.max(needAfter, Math.min(rec.player.hunger, rec.player.water)); if (i > doneAt + 5) break; }
      }
      const task = r.botTask('searcher-1'), tree = r.world.trees.get(5);
      check('S2 with NO berries known when needs are low, the working bot is still NOT interrupted (order completes untouched, health 100, zero auto jobs/eats/slices before it ends); after the order ends the idle bot walks a REAL local search, perceives a real bush, forages it as a low-priority job, picks real berries and eats them through the authoritative eat action back to >= 60 hysteresis — nothing invented',
        run.ok && knownBefore === 0 && !interrupted && doneTask && doneTask.id === run.runId && doneTask.status === 'done' && doneTask.reason == null && doneAt >= 0 &&
        doneSlices === 0 && doneEaten === 0 && autoBeforeDone === 0 && searched >= 1 && forages >= 1 && ate &&
        d.stats.berriesEaten >= 8 && slices() === d.stats.berriesEaten + count(rec, 'berries') && needAfter >= 60 && rec.player.hunger >= 60 && rec.player.water >= 60 &&
        minHealth === 100 && rec.player.alive !== false && rec.player.health === 100 && tree && tree.health < 20,
        { run, knownBefore, doneTask, doneAt, doneSlices, doneEaten, autoBeforeDone, searched, forages, ate, interrupted, picked: slices(), needAfter, minHealth, stats: d.stats, hunger: rec.player.hunger, water: rec.player.water, berries: count(rec, 'berries'), treeHealth: tree && tree.health, task: task && [task.id, task.name, task.status], survival: d.survival.get('searcher-1') || null });
    }
    // S3: the REAL active-construction case. A one-builder crew site with an
    // in-flight construction order; the builder starts at hunger/water 0.4 with
    // no carried food. New policy: the in-flight order is NEVER interrupted for
    // low needs; the builder keeps working through zero needs without losing
    // health or dying (no zero-need damage), no construction claim is lost and
    // the site keeps completing real orders.
    {
      const r = mkRoom('of_survival_construction', {
        resources: [{ id: 'stone-1', type: 'stone', x: 7, y: FLAT, z: -4, radius: 0.66, scale: 1 }, { id: 'stone-2', type: 'stone', x: 8, y: FLAT, z: 4, radius: 0.66, scale: 1 }],
        trees: [{ index: 5, x: 8, y: FLAT, z: 0, radius: 0.8, species: 1 }, { index: 6, x: 9, y: FLAT, z: 3, radius: 0.8, species: 1 }, { index: 7, x: -9, y: FLAT, z: -2, radius: 0.8, species: 1 }],
        berries: [{ id: 'berry-10', x: 3, y: FLAT, z: 2, radius: 0.6, scale: 1, yaw: 0 }, { id: 'berry-20', x: -3, y: FLAT, z: 2, radius: 0.6, scale: 1, yaw: 0 }],
      });
      // eslint-disable-next-line global-require
      const { fitBlueprintToSite } = require('../server/agents/construction');
      r.spawnBot({ id: 'builder-1', name: 'builder-1', teamId: 'blue', position: [-6, FLAT, 6], yaw: 0, loadout: { tool: 'rock', items: rules.starterInventory() } });
      const bp = baseBlueprints.generateCompactBlueprint('of-s3');
      const fit = fitBlueprintToSite(bp, { x: 0, z: 0 }, { sampler: flat });
      const made = r.createConstructionSite({ owner: 'builder-1', crew: ['builder-1'], blueprint: bp, placement: fit.placement, sources: {}, speed: 2.8 });
      const site = made.ok ? r.agents.constructions.get(made.siteId) : null;
      const rec = r.agents.get('builder-1'), d = r.agents.discovery, idle = r.agents.idle;
      rec.player.hunger = 0.4; rec.player.water = 0.4;
      let lowNeedInterrupts = 0, anyInterrupt = 0, minHealth = 100, minNeed = 0.4, sawZeroNeed = false, claimsSeen = 0, autoJobsDuringSite = 0, ordersReached = 0;
      let evIdx = 0;
      for (let i = 0; i < 3200 && site; i++) {
        step(r, 100);
        const st = r.agents.constructions.get(made.siteId); if (!st) break;
        claimsSeen = Math.max(claimsSeen, Object.keys(st.ledger.claims).length);
        ordersReached = Math.max(ordersReached, st.stats.ordersDone || 0);
        minHealth = Math.min(minHealth, rec.player.health); minNeed = Math.min(minNeed, Math.min(rec.player.hunger, rec.player.water));
        if (minNeed === 0) sawZeroNeed = true;
        const t = r.botTask('builder-1');
        if (t && t.status === 'interrupted') { anyInterrupt++; if (t.reason === 'low_need') lowNeedInterrupts++; }
        const ev = r.agents.events;
        for (; evIdx < ev.length; evIdx++) {
          const e = ev[evIdx];
          if (e.botId !== 'builder-1') continue;
          if (e.type === 'worker:interrupted' && e.reason === 'low_need') lowNeedInterrupts++;
          if (e.type === 'discovery:job_started' && e.auto) autoJobsDuringSite++;
        }
        if (ordersReached >= 2 && i > 10) break;
      }
      const st = site ? r.agents.constructions.get(made.siteId) : null;
      const ev = r.agents.events.map((e) => e.type + ':' + (e.kind || '') + ':' + (e.reason || ''));
      check('S3 an ordinary crew builder on a REAL active construction site at hunger/water 0.4 with no carried food is NEVER interrupted for low needs: 0 worker:interrupted low_need (no survival pre-emption), it keeps working while both needs hit 0 without losing health (min health 100, alive, no survival:bot_died) and the site keeps dispatching and completing real orders (>=2 done, claims seen, no worker_task_lost)',
        made.ok && !!site && ordersReached >= 2 && claimsSeen >= 1 && lowNeedInterrupts === 0 && anyInterrupt === 0 &&
        !ev.some((e) => /worker_task_lost/.test(e)) && !ev.some((e) => /^survival:bot_died/.test(e)) && minHealth === 100 && rec.player.health === 100 && rec.player.alive !== false && sawZeroNeed && (st && (st.stats.ordersDone || 0) >= 2),
        { made: made.ok, reason: made.reason, ordersReached, claimsSeen, lowNeedInterrupts, anyInterrupt, minHealth, minNeed, sawZeroNeed, health: rec.player.health, alive: rec.player.alive, hunger: rec.player.hunger, water: rec.player.water, autoJobsDuringSite, stats: d.stats, idle: idle.describe('builder-1'), bad: ev.filter((e) => /worker_task_lost|order_failed|bot_died/.test(e)).slice(0, 8) });
    }

    // S4: active construction crew eligibility is claim/order based, not a
    // blanket block. With a real active site (construction controller frozen so
    // no order is dispatched this tick) an idle crew member with NO claim takes
    // low-priority auto work anchored at the SITE (near-site berry chosen over
    // the far base-side one). Its low-priority run is then pre-empted by a real
    // order (preempted_by_work, target not marked gone), and while the crew
    // member has a real in-flight claim it is never handed auto work; once the
    // order finishes and the claim clears, auto work resumes.
    {
      const r = mkRoom('of_auto_gap', {
        berries: [
          { id: 'berry-10', x: 21, y: FLAT, z: 1, radius: 0.6, scale: 1, yaw: 0 },   // near the site anchor (20, 0)
          { id: 'berry-20', x: 0, y: FLAT, z: 5, radius: 0.6, scale: 1, yaw: 0 },    // near the base (0, 0), far from the site
        ],
        trees: [{ index: 201, x: 22, y: FLAT, z: -3, radius: 0.8, species: 1 }],
      });
      const base = placeBase(r, 'blue-1', 0, 0, 'of-auto-gap');
      base.door.data.lock = null;
      r.spawnBot({ id: 'blue-1', name: 'blue-1', teamId: 'blue', position: [18, FLAT, 0], yaw: 0, loadout: { tool: 'axe', items: [{ id: 'stone_axe', count: 1 }, { id: 'rock', count: 1 }, { id: 'axe', count: 1 }] } });
      const rec = r.agents.get('blue-1'), d = r.agents.discovery, idle = r.agents.idle, k = r.agents.knowledge;
      rec.player.hunger = 40; rec.player.water = 40;
      const constructions = r.agents.constructions;
      const realConstructionsTick = constructions.tick;
      constructions.sites.set('gap-site', { id: 'gap-site', name: 'Gap site', owner: 'blue-1', crew: ['blue-1'], status: 'active', paused: false, legacy: false, placement: { x: 20, z: 0, baseY: FLAT }, blueprint: { slots: [], parts: [] }, ledger: { slots: {}, claims: {}, gapsByBot: {}, skipUntil: {}, failures: [], events: [] }, stats: { ordersStarted: 0, ordersDone: 0 } });
      // Freeze the construction controller so the only orders are the ones this
      // test injects explicitly; discovery/idle/worker/actions still run real.
      constructions.tick = () => {};
      try {
        // 1. Idle crew member with no claim: after the short idle grace it gets
        //    low-priority FOOD work anchored at the site (berry-10, not the
        //    base-side berry-20) and no home walk.
        let autoJob = null, autoTask = null, autoRun = null, homeWalk = false;
        for (let i = 0; i < 120 && !autoJob; i++) {
          step(r, 100);
          if (r.agents.events.some((e) => e.botId === 'blue-1' && e.type === 'idle:return_home')) homeWalk = true;
          const j = d.jobs.get('blue-1'), t = r.botTask('blue-1');
          if (j && j.auto && j.item === 'berries' && t && t.id === j.runId && t.status === 'running' && t.lowPriority === true) { autoJob = j; autoTask = { id: t.id, name: t.name, lowPriority: t.lowPriority, steps: t.steps.map((q) => q.type + ':' + (q.berryId || '')) }; autoRun = r.agents.worker.active.get('blue-1').run; }
        }
        check('S4a an ACTIVE-site crew member with no claim/order (a real dispatch gap) is not blanket-blocked: after the short idle grace it starts low-priority self-directed FOOD work anchored at the SITE — it picks the near-site real bush berry-10 (not the base-side berry-20), the run is lowPriority and no return-home walk is started',
          !!autoJob && autoTask && autoTask.lowPriority === true && /^discover /.test(autoTask.name) && autoJob.item === 'berries' && autoTask.steps.some((s) => /pickBerry:berry-10/.test(s)) && !autoTask.steps.some((s) => /pickBerry:berry-20/.test(s)) &&
          autoRun && autoRun.lowPriority === true && !homeWalk && idle.describe('blue-1') && idle.describe('blue-1').status === 'auto_work' && d.stats.autoMeals === 0,
          { autoJob: autoJob && { item: autoJob.item, auto: autoJob.auto, lowPriority: autoJob.lowPriority }, autoTask, autoRun: autoRun && { name: autoRun.name, lowPriority: autoRun.lowPriority, status: autoRun.status }, homeWalk, idle: idle.describe('blue-1'), stats: d.stats, events: r.agents.events.filter((e) => e.botId === 'blue-1').map((e) => e.type) });
        // 2. A real construction order arrives and takes the bot: the low-priority
        //    auto run is cancelled with preempted_by_work and the real run owns
        //    the worker (auto work never blocks a real order).
        const real = r.botRunScript('blue-1', { name: 'Gap site · real order', speed: 2.8, steps: [{ type: 'goto', x: 34, z: 0 }] });
        const preemptEv = r.agents.events.find((e) => e.type === 'worker:cancelled' && e.botId === 'blue-1' && autoJob && e.runId === autoJob.runId) || null;
        const realTaskNow = r.botTask('blue-1');
        constructions.sites.get('gap-site').ledger.claims['claim-real'] = { id: 'claim-real', kind: 'build', key: 'real:1', botId: 'blue-1', runId: real.runId, at: fake };
        // Reconcile next tick: the pre-empted auto job must not be a failure and
        // its target must not be marked gone/failed.
        step(r, 100);
        const failuresAfterPreempt = k.failuresOf('blue-1').map((f) => f.key + ':' + f.reason);
        const berryStillKnown = k.candidates('blue-1', 'berries', { cost: () => 1 }).some((c) => c.id === 'berry-10');
        check('S4b a real construction order pre-empts the gap auto work: the low-priority run is cancelled with preempted_by_work, the real order owns the worker (lowPriority false, same run id), the pre-empted auto job is reconciled as pre-emption (jobsPreempted counted) and its berry target is NOT marked gone/failed (no failure entry, still a candidate)',
          real.ok && !!preemptEv && preemptEv.reason === 'preempted_by_work' && realTaskNow && realTaskNow.id === real.runId && realTaskNow.name === 'Gap site · real order' && realTaskNow.status === 'running' &&
          r.agents.worker.active.get('blue-1').run.lowPriority === false && !d.jobs.has('blue-1') && (d.stats.jobsPreempted + d.stats.explorePreempted) >= 1 &&
          !failuresAfterPreempt.some((f) => /berry-10|preempted_by_work/.test(f)) && berryStillKnown,
          { real, preemptEv, realTaskNow: realTaskNow && [realTaskNow.id, realTaskNow.name, realTaskNow.status, realTaskNow.lowPriority], active: r.agents.worker.active.get('blue-1') && r.agents.worker.active.get('blue-1').run, jobs: [...d.jobs.keys()], failuresAfterPreempt, berryStillKnown, stats: d.stats });
        // 3. While the bot has a real in-flight claim it is owned by construction:
        //    even if the worker run ends (claim still pending between ticks), idle
        //    must not hand it auto work or a home walk.
        r.botCancelTask('blue-1', 'test_order_ended');
        for (let i = 0; i < 3; i++) step(r, 100);
        const claimBot = constructions.sites.get('gap-site');
        // Keep the claim: cancellation did not monitor/release it (controller frozen).
        const claimHeld = !!claimBot.ledger.claims['claim-real'];
        const jobsBefore = d.jobs.size;
        for (let i = 0; i < 20; i++) step(r, 100);
        const jobsWhileClaim = d.jobs.has('blue-1');
        const idleWhileClaim = idle.describe('blue-1');
        check('S4c while the crew member holds a real in-flight construction claim it is owned by construction: with the worker run ended but the claim still pending, 2 s of idle ticks never start auto work (no job/search), never walk it home and never steal it from the site',
          claimHeld && !jobsWhileClaim && d.searches.size === 0 && !r.agents.worker.isActive('blue-1') && !r.agents.events.some((e) => e.botId === 'blue-1' && e.type === 'idle:return_home') && idleWhileClaim === null,
          { claimHeld, jobsBefore, jobsWhileClaim, searches: d.searches.size, idleWhileClaim, task: r.botTask('blue-1') && [r.botTask('blue-1').name, r.botTask('blue-1').status] });
        // 4. Claim clears (order really finished): the idle crew member gets
        //    low-priority auto work again after the short grace.
        delete claimBot.ledger.claims['claim-real'];
        let resumed = null;
        for (let i = 0; i < 60 && !resumed; i++) {
          step(r, 100);
          const t = r.botTask('blue-1');
          if (t && t.lowPriority === true && t.status === 'running' && /^(discover |explore |haul to chest)/.test(t.name || '')) resumed = { id: t.id, name: t.name, lowPriority: true };
        }
        check('S4d once the real claim clears, the same active-site idle crew member starts fresh low-priority self-directed work again (discover/explore/haul, lowPriority run) — it is not stuck sitting after an order',
          !!resumed && r.agents.worker.active.get('blue-1') && r.agents.worker.active.get('blue-1').run.lowPriority === true && idle.describe('blue-1') && idle.describe('blue-1').status === 'auto_work',
          { resumed, task: r.botTask('blue-1') && [r.botTask('blue-1').id, r.botTask('blue-1').name, r.botTask('blue-1').status, r.botTask('blue-1').lowPriority], idle: idle.describe('blue-1') });
      } finally { constructions.tick = realConstructionsTick; constructions.sites.delete('gap-site'); }
    }
    // S5: a COMPLETED site's crew is no longer owned by construction and gets
    // universal idle work. The completed site is a real record in the
    // constructions registry (reconciled by constructions.tick every tick) with
    // its crew [blue-1], placement at (20, 0) and a rich local area around the
    // site. The idle crew member has no base chest: its home/anchor is the
    // completed site itself. It must start low-priority food work near the site
    // (near-site real bush), eat real berries through the authoritative action,
    // then take real resource work — not sit at "work complete".
    {
      const r = mkRoom('of_completed_site_crew', {
        resources: [{ id: 'stone-1', type: 'stone', x: 19, y: FLAT, z: 3, radius: 0.66, scale: 1 }],
        trees: [{ index: 201, x: 22, y: FLAT, z: -3, radius: 0.8, species: 1 }],
        hemp: [{ id: 'hemp-1', x: 18, y: FLAT, z: -2, radius: 0.5, scale: 1, yaw: 0 }],
        berries: [{ id: 'berry-10', x: 21, y: FLAT, z: 1, radius: 0.6, scale: 1, yaw: 0 }],
      });
      r.spawnBot({ id: 'blue-1', name: 'blue-1', teamId: 'blue', position: [18, FLAT, 0], yaw: 0, loadout: { tool: 'stone_axe', items: [{ id: 'stone_axe', count: 1 }, { id: 'rock', count: 1 }, { id: 'axe', count: 1 }] } });
      const rec = r.agents.get('blue-1'), d = r.agents.discovery, idle = r.agents.idle;
      rec.player.hunger = 40; rec.player.water = 40;
      const constructions = r.agents.constructions;
      constructions.sites.set('done-site', { id: 'done-site', name: 'Done site', owner: 'blue-1', crew: ['blue-1'], status: 'complete', paused: false, legacy: false, placement: { x: 20, z: 0, baseY: FLAT }, blueprint: { slots: [], parts: [] }, ledger: { slots: {}, claims: {}, gapsByBot: {}, skipUntil: {}, failures: [], events: [], parts: {}, delivered: {}, carried: {}, stock: {} }, stats: { completedAt: fake, ordersDone: 10, ordersStarted: 10 } });
      try {
        // Tick once: the real reconcile must keep the genuine completed record complete.
        step(r, 100);
        const stillComplete = constructions.get('done-site').status === 'complete';
        let foodJob = null, foodTask = null, ate = false, hungerAfterEat = 0, sawReturnHome = false, autoEvents = [];
        let evIdx = 0;
        for (let i = 0; i < 900; i++) {
          step(r, 100);
          const ev = r.agents.events;
          for (; evIdx < ev.length; evIdx++) {
            const e = ev[evIdx];
            if (e.botId !== 'blue-1') continue;
            if (e.type === 'idle:return_home') sawReturnHome = true;
            if (e.type === 'idle:auto_work') autoEvents.push(e.kind + ':' + (e.item || ''));
            if (e.type === 'discovery:auto_eat_started') ate = true;
          }
          if (!foodJob && d.jobs.has('blue-1')) {
            const j = d.jobs.get('blue-1'), t = r.botTask('blue-1');
            if (j.auto && j.item === 'berries' && t && t.id === j.runId && t.status === 'running' && t.lowPriority === true) {
              foodJob = { item: j.item, auto: j.auto, lowPriority: j.lowPriority }; foodTask = { name: t.name, steps: t.steps.map((q) => q.type + ':' + (q.berryId || '')) };
            }
          }
          if (ate && !d.survival.has('blue-1') && d.stats.berriesEaten >= 5 && rec.player.hunger >= 60) { hungerAfterEat = rec.player.hunger; break; }
        }
        // After food, continue until the same completed-site crew member takes
        // real resource work (gather) as a low-priority job and starts it.
        let gather = null;
        for (let i = 0; i < 1600 && !gather; i++) {
          step(r, 100);
          const j = d.jobs.get('blue-1');
          if (j && j.auto && ['wood', 'stone', 'cloth'].includes(j.item)) {
            const t = r.botTask('blue-1');
            if (t && t.id === j.runId && t.status === 'running') gather = { item: j.item, name: t.name, lowPriority: t.lowPriority, steps: t.steps.map((q) => q.type + (q.tool ? ':' + q.tool : '')) };
          }
        }
        check('S5 a completed-site crew member gets universal idle work instead of sitting at "work complete": the genuine completed site record stays complete, the idle crew bot starts low-priority FOOD work anchored at the completed site (real near-site bush), eats the real harvested berries through the authoritative eat action back to >= 60 hunger, and then takes real low-priority wood/stone/cloth resource work (gather/chop/pick) — no return-home walk first',
          stillComplete && constructions.get('done-site').status === 'complete' && !!foodJob && foodTask && foodTask.steps.some((s) => /pickBerry:berry-10/.test(s)) && ate && d.stats.autoMeals >= 1 && d.stats.berriesEaten >= 5 && hungerAfterEat >= 60 && rec.player.health === 100 &&
          autoEvents.some((x) => /^food:berries$/.test(x)) && !!gather && gather.lowPriority === true && gather.steps.some((s) => /^(chopTree|gather|pickHemp)/.test(s)) && !sawReturnHome && idle.describe('blue-1') && idle.describe('blue-1').status === 'auto_work',
          { stillComplete, status: constructions.get('done-site').status, foodJob, foodTask, ate, hungerAfterEat, autoEvents, gather, sawReturnHome, idle: idle.describe('blue-1'), stats: d.stats, hunger: rec.player.hunger, water: rec.player.water, berries: count(rec, 'berries'), trees: r.world.trees.get(201).health, stoneHits: r.world.resources.get('stone-1').hitsTaken, hempAlive: r.world.hemp.get('hemp-1').alive });
      } finally { constructions.sites.delete('done-site'); }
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
