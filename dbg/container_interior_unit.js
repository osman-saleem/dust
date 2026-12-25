'use strict';
// Regression probe for item 5: bots must enter a walled base before using a
// near-door chest/furnace. Run from the repository root:
//   node dbg/container_interior_unit.js
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const baseBlueprints = require('../server/base-blueprints');
const interior = require('../server/agents/interior');
const config = require('../server/config');

const FLAT = 5, flat = () => FLAT;
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 5000); } catch (e) { return String(e); } })()));
}
const realNow = Date.now; let fake = realNow(); Date.now = () => fake;
function step(r, ms = 100) { fake += ms; r.lastTick = fake - ms; r.tick(); }
function mk(name) {
  const r = new Room(name); clearInterval(r.timer); r.broadcast = () => {};
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: [], trees: [], hemp: [], berries: [] });
  r.enableActivities();
  return r;
}
function spawn(r, id, x, y, z, items) {
  r.spawnBot({ id, name: id, teamId: 'blue', position: [x, y, z], loadout: { tool: 'axe', items: items || [{ id: 'axe', count: 1 }] } });
  return r.agents.get(id);
}
function placeBase(r, owner, x, z, seed, baseY = 5.3) {
  const blueprint = baseBlueprints.generateCompactBlueprint(seed);
  const made = baseBlueprints.materializeBlueprint(blueprint, { x, z, yaw: 0, baseY, owner, installId: owner });
  for (const rec of made.builds) r.world.builds.set(rec.uid, rec);
  for (const d of made.deployables) r.world.deployables.set(d.uid, d);
  return {
    blueprint, made,
    chest: made.deployables.find((d) => d.type === 'chest' || d.type === 'small_chest'),
    furnace: made.deployables.find((d) => d.type === 'furnace'),
    door: made.deployables.find((d) => ['door', 'metal_door', 'armored_door'].includes(d.type)),
  };
}
function chestItems(chest) { return (chest.state && chest.state.items || []).filter(Boolean); }
function countInChest(chest, id) { return chestItems(chest).filter((s) => s.id === id).reduce((n, s) => n + s.count, 0); }
function count(rec, id) { return rec.inventory.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0); }
function openChest(r, uid, x, z, stacks) {
  const slots = new Array(config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows).fill(null);
  (stacks || []).forEach(([id, count], i) => { slots[i] = { id, count }; });
  const rec = { uid, owner: 'fixture', nid: 99, type: 'chest', data: { x, z, base: FLAT, yaw: 0 }, state: { items: slots }, updatedAt: Date.now() };
  r.world.deployables.set(uid, rec); return rec;
}

(async () => {
  try {
    // A — geometry: a compact base is a closed wall ring around its chest and
    // furnace; the doorway wall stays part of that ring even while its leaf is
    // open. A chest on an open platform is not enclosed.
    {
      const r = mk('interior_geometry');
      spawn(r, 'owner', 0, 5.3, -1.5);
      const base = placeBase(r, 'owner', 0, 0, 'interior-geom');
      const encChest = interior.enclosureFor(r, base.chest);
      const encFurnace = interior.enclosureFor(r, base.furnace);
      const outsideChest = openChest(r, 'open-chest', 12, 0, [['wood', 3]]);
      check('A1 real compact-base chest and furnace are detected as inside a closed wall ring (doors closed)',
        encChest.enclosed === true && encChest.walls.length >= 6 && encFurnace.enclosed === true,
        { chest: { enclosed: encChest.enclosed, walls: encChest.walls.length }, furnace: encFurnace.enclosed });
      check('A2 an open-platform chest has no interior rule (not enclosed)',
        interior.enclosureFor(r, outsideChest).enclosed === false && interior.botContainerBlock(r, r.agents.get('owner'), outsideChest) === null);
      const door = base.door; door.data.open = true;
      const nowOpen = interior.enclosureFor(r, base.chest);
      check('A3 opening the door leaf does not dissolve the room ring: doorway wall stays a barrier, so outside is still outside',
        nowOpen.enclosed === true &&
        interior.isPointInside(r, base.chest, { x: 0.82, y: 5.3, z: 0.3 }) === false &&
        interior.isPointInside(r, base.chest, { x: 0.5, y: 5.3, z: -1.2 }) === true,
        { enclosed: nowOpen.enclosed });
      check('A4 doorway threshold and a body outside the wall are not inside; a body on the room floor is inside; a body at another height is not',
        interior.isPointInside(r, base.chest, { x: 0, y: 5.3, z: 0 }) === false &&
        interior.isPointInside(r, base.chest, { x: 0.82, y: 5.0, z: 0.3 }) === false &&
        interior.isPointInside(r, base.chest, { x: 0.5, y: 5.3, z: -1.2 }) === true &&
        interior.isPointInside(r, base.chest, { x: 0.5, y: FLAT, z: -1.2 }) === false);
    }

    // B — authoritative action validation: a bot outside the wall, in reach of
    // the chest/furnace, cannot deposit, withdraw, load or operate through it.
    {
      const r = mk('interior_authority');
      spawn(r, 'owner', 0, 5.3, -1.5);
      const base = placeBase(r, 'owner', 0, 0, 'interior-auth');
      // Chest close enough to the door that an outside bot is in reach.
      const chest = base.chest, furnace = base.furnace;
      for (let i = 0; i < chest.state.items.length; i++) chest.state.items[i] = null;
      chest.state.items[0] = { id: 'stone', count: 12 };
      furnace.state.fuel = { id: 'wood', count: 10 };
      const outside = spawn(r, 'outside-bot', 0, FLAT, 1.2, [{ id: 'axe', count: 1 }, { id: 'wood', count: 5 }]);
      const dist = Math.hypot(chest.data.x - outside.player.x, chest.data.z - outside.player.z);
      const d3 = Math.hypot(chest.data.x - outside.player.x, (chest.data.base + 0.4) - (outside.player.y + 1.7), chest.data.z - outside.player.z);
      check('B0 setup: the outside bot is within the chest reach radius (the old shortcut condition) but is not inside the room',
        dist < 4.6 && d3 < 4.6 && interior.botContainerBlock(r, outside, chest) === 'must_enter_base',
        { dist, d3, block: interior.botContainerBlock(r, outside, chest) });
      r.botAimAt('outside-bot', [chest.data.x, chest.data.base + 0.4, chest.data.z]);
      const dep = r.botAct('outside-bot', 'deposit', { uid: chest.uid, itemId: 'wood', count: 5 });
      check('B1 outside deposit is refused with must_enter_base; chest unchanged and wood still carried',
        dep.ok === false && dep.reason === 'must_enter_base' && countInChest(chest, 'wood') === 0 && count(outside, 'wood') === 5,
        { dep, chest: chestItems(chest), inv: outside.inventory.filter(Boolean) });
      const wd = r.botAct('outside-bot', 'withdraw', { uid: chest.uid, itemId: 'stone', count: 4 });
      check('B2 outside withdraw is refused with must_enter_base; chest unchanged',
        wd.ok === false && wd.reason === 'must_enter_base' && countInChest(chest, 'stone') === 12,
        { wd, chest: chestItems(chest) });

      // Move the same bot to the furnace's exterior side, still in reach (FURNACE_REACH 8).
      const fp = furnace.data;
      outside.player.x = 5.3; outside.player.y = FLAT; outside.player.z = fp.z; outside.loadout.tool = 'axe';
      r.botAimAt('outside-bot', [fp.x, fp.base + 0.6, fp.z]);
      const load = r.botAct('outside-bot', 'load_furnace', { uid: furnace.uid, itemId: 'wood', count: 3 });
      const op = r.botAct('outside-bot', 'operate_furnace', { uid: furnace.uid, on: true });
      check('B3 outside load_furnace and operate_furnace on an indoor furnace are refused with must_enter_base; fuel/state unchanged',
        load.ok === false && load.reason === 'must_enter_base' && op.ok === false && op.reason === 'must_enter_base' &&
        furnace.state.fuel.count === 10 && furnace.state.on !== true && count(outside, 'wood') === 5,
        { load, op, fuel: furnace.state.fuel, on: furnace.state.on });

      // The same deposit from a genuine interior stance succeeds through the
      // authoritative action and real timed action clock.
      const inside = spawn(r, 'inside-bot', 0.35, 5.3, -1.15, [{ id: 'axe', count: 1 }, { id: 'wood', count: 5 }]);
      r.botAimAt('inside-bot', [chest.data.x, chest.data.base + 0.4, chest.data.z]);
      const ok = r.botAct('inside-bot', 'deposit', { uid: chest.uid, itemId: 'wood', count: 5 });
      for (let i = 0; i < 60 && r.agents.actions.isBusy('inside-bot'); i++) step(r, 50);
      check('B4 the same deposit from inside the room is accepted and physically transfers wood to the chest',
        ok.ok === true && countInChest(chest, 'wood') === 5 && count(inside, 'wood') === 0,
        { ok, chest: chestItems(chest), inv: inside.inventory.filter(Boolean) });
    }

    // C — the real worker path: from outside but within reach, the bot must
    // walk through the doorway, reach an interior stance, and only then does
    // the chest change. This is the exact old shortcut bug.
    {
      const r = mk('interior_worker_walk_in');
      spawn(r, 'owner', 0, 5.3, -1.5);
      const base = placeBase(r, 'owner', 0, 0, 'interior-worker');
      const chest = base.chest;
      for (let i = 0; i < chest.state.items.length; i++) chest.state.items[i] = null;
      // unlocked door: the bot opens it via the ordinary nav gate and closes it behind.
      base.door.data.open = false; base.door.data.lock = null;
      const bot = spawn(r, 'hauler', 0, FLAT, 1.25, [{ id: 'axe', count: 1 }, { id: 'wood', count: 5 }]);
      const startBlock = interior.botContainerBlock(r, bot, chest);
      const started = r.botRunScript('hauler', { name: 'deposit inside', speed: 2.4, steps: [{ type: 'deposit', containerUid: chest.uid, itemId: 'wood', count: 5 }] });
      let insideAtDeposit = false, depositSeen = false, ticks = 0, outsideStanceAtStart = !interior.isPointInside(r, chest, { x: bot.player.x, y: bot.player.y, z: bot.player.z });
      for (let i = 0; i < 1800 && r.agents.worker.isActive('hauler'); i++) {
        step(r, 100); ticks++;
        if (!depositSeen && countInChest(chest, 'wood') > 0) {
          depositSeen = true;
          insideAtDeposit = interior.isPointInside(r, chest, { x: bot.player.x, y: bot.player.y, z: bot.player.z });
        }
      }
      const task = r.botTask('hauler');
      check('C1 setup: hauler starts outside within chest reach (old code would deposit immediately); worker routes through the doorway and is on the room floor at the moment wood appears in the chest',
        started.ok && startBlock === 'must_enter_base' && outsideStanceAtStart && depositSeen && insideAtDeposit,
        { started, startBlock, outsideStanceAtStart, depositSeen, insideAtDeposit, pos: [bot.player.x, bot.player.y, bot.player.z], chest: chestItems(chest) });
      check('C2 the real worker run finishes done: wood 5 physically moved from hauler to chest, hauler now inside the room, navigation actually happened',
        task && task.status === 'done' && countInChest(chest, 'wood') === 5 && count(bot, 'wood') === 0 &&
        interior.isPointInside(r, chest, { x: bot.player.x, y: bot.player.y, z: bot.player.z }) && ticks > 4 &&
        r.agents.events.some((e) => e.type === 'worker:step_done' && e.botId === 'hauler'),
        { ticks, taskStatus: task && task.status, reason: task && task.reason, pos: [bot.player.x, bot.player.y, bot.player.z], chest: chestItems(chest), inv: bot.inventory.filter(Boolean) });
    }

    // D — open platform chests still work from outside; the fix only changes
    // containers that are actually inside a walled room.
    {
      const r = mk('interior_open_platform');
      const chest = openChest(r, 'open-chest', 12, 0, []);
      const bot = spawn(r, 'yard-bot', 13.4, FLAT, 0, [{ id: 'axe', count: 1 }, { id: 'wood', count: 4 }]);
      const started = r.botRunScript('yard-bot', { name: 'yard deposit', speed: 2.4, steps: [{ type: 'deposit', containerUid: chest.uid, itemId: 'wood', count: 4 }] });
      for (let i = 0; i < 300 && r.agents.worker.isActive('yard-bot'); i++) step(r, 100);
      const task = r.botTask('yard-bot');
      check('D1 an open-yard chest without a wall ring is still usable from a nearby outside stance (no regression for sandbox/base fixtures)',
        started.ok && task && task.status === 'done' && countInChest(chest, 'wood') === 4 && count(bot, 'wood') === 0,
        { taskStatus: task && task.status, reason: task && task.reason, chest: chestItems(chest), pos: [bot.player.x, bot.player.y, bot.player.z] });
    }
  } catch (e) { console.error(e.stack || e); check('probe completed without unexpected exception', false, e.stack || e); }
  Date.now = realNow;
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
