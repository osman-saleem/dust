'use strict';
// Phase 4 WorldView: authoritative read-only facts, cloned contents, LOS,
// last-seen timestamps and stale-memory privacy, deterministic no browser.
// Run from repository root: node dbg/world_view_unit.js
const { Room } = require('../server/room');
const furnace = require('../server/furnace');
const rules = require('../shared/game-rules');
const config = require('../server/config');
const terrain = require('../shared/terrain-height');
const { WorldView } = require('../server/agents/world-view');

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2400); } catch (e) { return String(detail); } })()));
}
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const rooms = [];
function room(name) { const r = new Room(name); clearInterval(r.timer); rooms.push(r); return r; }
const first = (a, key, id) => a.find((e) => e[key] === id);
const keys = (a) => a.map((e) => e.key);
function chest(uid, owner, x, z, slots = 24) {
  const items = new Array(slots).fill(null);
  return { uid, owner, nid: 1, type: 'chest', data: { hostNid: 1, x, z, base: 0, yaw: 0, supportType: 'foundation_sq' }, state: { items }, updatedAt: 777 };
}
let wallOn = true;
function wall(r, on) {
  if (wallOn === on) return;
  wallOn = on;
  if (on) r.world.builds.set('fixture:wall1', { uid: 'fixture:wall1', owner: 'fixture', nid: 1, type: 'wall', d: { type: 'wall', mid: [2.5, 0], yaw: Math.PI / 2, base: 0, top: 3, minY: 0, maxY: 3 } });
  else r.world.builds.delete('fixture:wall1');
}

(async () => {
  try {
    wallOn = false; // no fixture wall exists in the fresh room yet
    const r = room('world_view_unit');
    const flat = () => 0;
    const bot = r.spawnBot({ id: 'bot-observer', name: 'Observer', teamId: 'blue', position: [0, 0, 0], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
    r.spawnBot({ id: 'bot-ally', name: 'Ally', teamId: 'blue', position: [4, 0, 1], loadout: { tool: 'axe' } });
    r.spawnBot({ id: 'bot-enemy', name: 'Enemy', teamId: 'red', position: [6, 0, 1], loadout: { tool: 'axe' } });
    r.spawnBot({ id: 'bot-neutral', name: 'Neutral', teamId: 'neutral', position: [-3, 0, 1], loadout: { tool: 'axe' } });
    r.world.resources.set('stone-101', { health: 10, hitsTaken: 4, alive: true, type: 'stone' });
    r.world.resources.set('metal-7', { health: 5, hitsTaken: 9, alive: true, type: 'metal' });
    r.world.trees.set(42, { health: 18, state: 'alive' });
    r.world.trees.set(43, { health: 0, state: 'falling' });
    const c = chest('chest-visible', 'fixture', 4.6, 0.2); c.updatedAt = 12345; c.state.items[2] = { id: 'wood', count: 123 }; c.state.items[7] = { id: 'stone', count: 45 }; r.world.deployables.set(c.uid, c);
    const hiddenChest = chest('chest-far', 'fixture', 20, 0); hiddenChest.state.items[0] = { id: 'wood', count: 9 }; r.world.deployables.set(hiddenChest.uid, hiddenChest);
    const f = { uid: 'furnace-1', owner: 'fixture', nid: 2, type: 'furnace', data: { hostNid: 1, x: 5.2, z: -1.7, base: 0, yaw: 0 }, state: furnace.normalizeFurnaceState(null) };
    f.state.fuel = { id: 'wood', count: 12 }; f.state.ore[0] = { id: 'metal_ore', count: 34 }; f.state.output[0] = { id: 'metal', count: 8 }; f.state.on = true; r.world.deployables.set(f.uid, f);
    const door = { uid: 'door-1', owner: 'fixture', nid: 3, type: 'door', data: { hostNid: 1, x: 5.7, z: 1.8, base: 0, yaw: 0, open: false, lock: { locked: true, code: '2468', authorized: ['bot-observer'], side: 1 } } };
    r.world.deployables.set(door.uid, door);
    let clock = 1000;
    const view = r.enableWorldView({ heightAt: flat, perceptionRange: 12, memoryMs: 1000, now: () => clock,
      resources: [{ id: 'stone-101', type: 'stone', x: 3, z: 1, radius: 0.66 }, { id: 'metal-7', type: 'metal', x: -5, z: 2, radius: 0.7 }],
      trees: [{ index: 42, x: 4, z: 1.2, radius: 1.2, species: 2 }, { index: 43, x: -4, z: -3, radius: 1.1, species: 1 }] });
    const beforeWorld = JSON.stringify(r.exportState());

    check('enableWorldView attaches one read-only view with validated static resource/tree catalogs; invalid catalog rows are ignored',
      view === r.worldView && view === r.agents.worldView && view.resourceCatalog.size === 2 && view.treeCatalog.size === 2 &&
      view.addResource({ id: 'bogus', type: 'stone', x: 1, z: 1 }) === null && view.addResource({ id: 'stone-2', type: 'lava', x: 1, z: 1 }) === null &&
      view.addResource({ id: 'stone-3', type: 'stone', x: Infinity, z: 1 }) === null && view.addTree({ index: 1, x: 'no', z: 2 }) === null && view.resourceCatalog.size === 2,
      { resources: [...view.resourceCatalog.keys()], trees: [...view.treeCatalog.keys()] });

    const s1 = view.snapshot('bot-observer');
    const stone = first(s1.resources, 'id', 'stone-101'), metal = first(s1.resources, 'id', 'metal-7');
    const tree = first(s1.trees, 'index', 42), ally = first(s1.players, 'id', 'bot-ally'), neutral = first(s1.players, 'id', 'bot-neutral');
    let enemy = first(s1.players, 'id', 'bot-enemy');
    check('snapshot returns detached nearby ore nodes sorted by distance with live consumed health/hits and estimated remaining rewards',
      s1.ok && s1.actorId === 'bot-observer' && s1.at === 1000 && s1.timestamp === new Date(1000).toISOString() && s1.revision === 1 && s1.radius === 12 &&
      s1.resources.length === 2 && s1.resources[0].id === 'stone-101' && near(stone.distance, Math.hypot(3, 0.45, 1), 0.001) && stone.health === 10 && stone.maxHealth === 14 && stone.hitsTaken === 4 && stone.alive && !stone.depleted && stone.remainingRewards.stone === 714 &&
      metal.health === 5 && metal.hitsTaken === 9 && metal.remainingRewards.metal_ore === 214 && metal.remainingRewards.high_quality_metal_ore === 0 && stone.observedAt === 1000 && stone.ageMs === 0 && stone.visible && !stone.stale && stone.freshness === 'live',
      { stone, metal });
    check('tree catalog projects live health/state (including fallen nodes only when requested) and does not invent trees from the map',
      tree.health === 18 && tree.maxHealth === config.CHOP_HITS && tree.hitsTaken === 2 && tree.alive && tree.state === 'alive' && tree.species === 2 && s1.trees.length === 1 &&
      view.nearbyTrees('bot-observer', { includeFelled: true }).some((t) => t.index === 43 && !t.alive && t.state === 'falling' && t.health === 0) &&
      view.nearbyTrees('bot-observer').every((t) => t.index === 42), { tree, all: view.nearbyTrees('bot-observer', { includeFelled: true }) });
    check('nearby players carry only current visible info and team relationship; self is excluded by default and can be included explicitly',
      s1.players.length === 3 && ally.relation === 'ally' && enemy.relation === 'enemy' && neutral.relation === 'neutral' && enemy.health === 100 && enemy.alive && enemy.x === 6 && enemy.distance > 0 &&
      !s1.players.some((p) => p.id === 'bot-observer') && view.nearbyPlayers('bot-observer', { includeSelf: true }).some((p) => p.id === 'bot-observer' && p.relation === 'self'), s1.players);
    const chestSnap = first(s1.containers, 'uid', 'chest-visible');
    check('actual chest slots are returned as cloned contents with capacity/revision; out-of-range chests are absent',
      s1.containers.length === 1 && chestSnap.capacity === 24 && chestSnap.usedSlots === 2 && chestSnap.revision === 12345 && chestSnap.contents.length === 2 &&
      chestSnap.contents[0].slot === 2 && chestSnap.contents[0].id === 'wood' && chestSnap.contents[0].count === 123 && chestSnap.contents[1].count === 45 && chestSnap.items.length === 2 &&
      !s1.containers.some((x) => x.uid === 'chest-far'), chestSnap);
    const station = s1.stations[0];
    check('furnace station exposes a cloned actual fuel/ore/output/on state, not a normalized empty placeholder or live reference',
      s1.stations.length === 1 && station.uid === 'furnace-1' && station.type === 'furnace' && station.state.fuel.count === 12 && station.state.ore[0].id === 'metal_ore' && station.state.ore[0].count === 34 && station.state.output[0].count === 8 && station.state.on === true, station);
    const doorSnap = s1.doors[0];
    check('door view exposes real open/locked state and requester-specific authorization/access without leaking the code to the observer or other actors',
      s1.doors.length === 1 && doorSnap.uid === 'door-1' && doorSnap.open === false && doorSnap.locked === true && doorSnap.authorized === true && doorSnap.access === 'authorized' && !JSON.stringify(s1).includes('2468') &&
      view.doors('bot-enemy')[0].authorized === false && view.doors('bot-enemy')[0].access === 'unauthorized' && !JSON.stringify(view.snapshot('bot-enemy')).includes('2468'), { doorSnap, enemy: view.doors('bot-enemy') });
    check('returned facts are clones: mutating snapshot contents/state/resources cannot change live room records',
      (() => {
        stone.x = 999; stone.health = 0; stone.remainingRewards.stone = 1; chestSnap.contents[0].count = 99999; chestSnap.items.push({ slot: 9, id: 'axe', count: 1 }); station.state.fuel.count = 99999; station.state.ore[0].count = 111111;
        return stone.x === 999 && r.world.resources.get('stone-101').health === 10 && c.state.items[2].count === 123 && c.state.items[7].id === 'stone' && c.state.items.length === 24 && f.state.fuel.count === 12 && f.state.ore[0].count === 34 && f.state.output[0].count === 8;
      })(), { resource: r.world.resources.get('stone-101'), chest: c.state.items, furnace: f.state });

    // Stale knowledge: the observer saw fresh enemy health=73 at t=1100 before opaque cover appears.
    r.world.deployables.delete('door-1'); // keep all actors east visible for this observation
    clock = 1100; enemy = first(view.snapshot('bot-observer').players, 'id', 'bot-enemy');
    r.world.players.get('bot-enemy').health = 73;
    clock = 1150; enemy = first(view.snapshot('bot-observer').players, 'id', 'bot-enemy');
    check('a second refresh updates observedAt and reports changed actual health while the player is visible',
      enemy.visible && enemy.health === 73 && enemy.observedAt === 1150 && enemy.ageMs === 0, enemy);
    r.world.deployables.set('door-1', door);
    clock = 1200; wall(r, true);
    const hidden = view.snapshot('bot-observer');
    check('opaque real built wall blocks fresh perception of players, chest, furnace, door and resources behind it; west-side neutral remains fresh',
      hidden.players.length === 1 && hidden.players[0].id === 'bot-neutral' && hidden.players[0].visible && hidden.containers.length === 0 && hidden.stations.length === 0 && hidden.doors.length === 0 &&
      hidden.resources.length === 1 && hidden.resources[0].id === 'metal-7' && hidden.trees.length === 0 && hidden.staleCount === 0 && hidden.enemies.length === 0,
      { players: hidden.players, resources: hidden.resources, counts: hidden.counts });
    // While hidden, true state changes substantially. Last-seen must not follow it.
    const ep = r.world.players.get('bot-enemy'); ep.health = 21; ep.x = 8.25; c.state.items[2].count = 999; door.data.lock.authorized.push('bot-enemy'); door.data.open = true; door.data.lock.code = '1357';
    r.world.resources.get('stone-101').health = 2;
    clock = 1250; const staleSnap = view.snapshot('bot-observer', { includeStale: true });
    const oldEnemy = first(staleSnap.players, 'id', 'bot-enemy'), oldChest = first(staleSnap.containers, 'uid', 'chest-visible'), oldDoor = first(staleSnap.doors, 'uid', 'door-1'), oldStone = first(staleSnap.resources, 'id', 'stone-101');
    check('includeStale returns remembered entities marked stale with their ORIGINAL observedAt/age and last-seen values, not hidden current health/position/contents/permissions',
      oldEnemy && !oldEnemy.visible && oldEnemy.stale && oldEnemy.freshness === 'stale' && oldEnemy.health === 73 && oldEnemy.x === 6 && oldEnemy.observedAt === 1150 && oldEnemy.ageMs === 100 && !JSON.stringify(staleSnap).includes('1357') &&
      oldChest && oldChest.stale && oldChest.contents[0].count === 123 && oldChest.observedAt === 1150 && oldChest.ageMs === 100 && oldDoor && oldDoor.stale && oldDoor.authorized === true && oldDoor.open === false && oldStone && oldStone.stale && oldStone.health === 10 && oldStone.observedAt === 1150,
      { oldEnemy, oldChest, oldDoor, oldStone, counts: staleSnap.counts, stale: staleSnap.staleCount });
    const recalled = view.recall('bot-observer', { includeStale: true }), recalledEnemy = first(recalled, 'id', 'bot-enemy');
    check('recall() reads last-seen memory without refreshing it: stale timestamp/health stay unchanged, and fresh category helpers never return stale ghosts',
      recalledEnemy && recalledEnemy.stale && recalledEnemy.health === 73 && recalledEnemy.observedAt === 1150 && recalledEnemy.ageMs === 100 && view.nearbyPlayers('bot-observer').every((p) => p.visible && p.id === 'bot-neutral') && view.containers('bot-observer').length === 0 && view.enemies('bot-observer').length === 0,
      { recalledEnemy, fresh: view.nearbyPlayers('bot-observer') });
    // Observing from the other side is a different actor memory: Bob's stale enemy knowledge is not Alice's.
    view.forget('bot-enemy'); // discard the earlier east-side query at t=1000 so this isolates the new memory
    const fromEnemy = view.snapshot('bot-enemy');
    check('memory/perception is per actor: the east-side enemy refreshes its own timestamp and sees its nearby blue ally as an enemy, but the built wall still hides the west observer from it',
      fromEnemy.actorId === 'bot-enemy' && fromEnemy.at === 1250 && fromEnemy.players.some((p) => p.id === 'bot-ally' && p.visible && p.relation === 'enemy') && !fromEnemy.players.some((p) => p.id === 'bot-observer') &&
      !fromEnemy.players.some((p) => p.id === 'bot-enemy') && view.recall('bot-enemy', { includeStale: true }).every((e) => e.observedAt === 1250),
      { fromEnemy: fromEnemy.players });
    // Expire memory after the configured window.
    clock = 2251; const expired = view.snapshot('bot-observer', { includeStale: true });
    check('stale last-seen records expire after memoryMs instead of lingering forever as current info', expired.staleCount === 0 && expired.players.length === 1 && view.recall('bot-observer', { includeStale: true }).length > 0 && view.recall('bot-observer', { includeStale: true }).every((e) => e.observedAt === 2251) && !view.recall('bot-observer', { includeStale: true }).some((e) => e.id === 'bot-enemy'), { expired: expired.staleCount, recalled: view.recall('bot-observer', { includeStale: true }).map((e) => [e.key, e.observedAt]) });
    // Uncover: wall removed; genuinely fresh observation restores updated current facts with new timestamp.
    clock = 2300; wall(r, false);
    const reopened = view.snapshot('bot-observer'), newEnemy = first(reopened.players, 'id', 'bot-enemy'), newChest = first(reopened.containers, 'uid', 'chest-visible');
    check('removing the wall and refreshing restores live perception: new timestamp, current health/position/contents/permissions replace old memory',
      newEnemy.visible && !newEnemy.stale && newEnemy.health === 21 && newEnemy.x === 8.25 && newEnemy.observedAt === 2300 && newChest.contents[0].count === 999 &&
      reopened.doors[0].open === true && reopened.doors[0].authorized === true && reopened.resources.some((e) => e.id === 'stone-101' && e.health === 2), { newEnemy, newChest, doors: reopened.doors });

    // Real closed/open door occluder, independent of walls.
    r.world.builds.clear(); wallOn = false;
    const blocker = { uid: 'door-screen', owner: 'fixture', nid: 9, type: 'door', data: { hostNid: 1, x: 2.2, z: 0, base: 0, yaw: Math.PI / 2, open: false, lock: null } };
    r.world.deployables.set(blocker.uid, blocker);
    clock = 2400; const closedDoor = view.snapshot('bot-observer');
    check('a closed real door leaf occludes actors behind it while the door itself remains a visible nearby door fact',
      closedDoor.players.some((p) => p.id === 'bot-neutral') && !closedDoor.players.some((p) => p.id === 'bot-enemy') && closedDoor.doors.some((d) => d.uid === 'door-screen' && d.visible && d.open === false) && closedDoor.enemies.length === 0,
      { players: closedDoor.players, doors: closedDoor.doors });
    blocker.data.open = true; clock = 2450; const openDoor = view.snapshot('bot-observer');
    check('opening the door leaf restores visibility without changing range or rebuilding any nav geometry', openDoor.players.some((p) => p.id === 'bot-enemy' && p.visible && p.health === 21) && openDoor.enemies.some((p) => p.id === 'bot-enemy'), openDoor.players);
    r.world.deployables.delete('door-screen');

    // Explicit server-owned occluder geometry and range controls.
    clock = 2500; view.configure({ occluders: [{ id: 'test-screen', a: [1.5, -3], b: [1.5, 3], minY: 0, maxY: 2 }] });
    const screened = view.snapshot('bot-observer');
    check('explicit server occluder segments block only rays crossing their XZ span and height band; the west neutral actor is unaffected',
      screened.players.length === 1 && screened.players[0].id === 'bot-neutral' && view.lineOfSight('bot-observer', [6, 1.1, 1]).occludedBy === 'occluder:test-screen' && view.lineOfSight('bot-observer', [-3, 1.1, 1]).visible === true,
      { players: screened.players, los: view.lineOfSight('bot-observer', [6, 1.1, 1]) });
    view.occluders.length = 0;
    const small = view.snapshot('bot-observer', { radius: 3.8 });
    check('per-query radius restricts fresh facts (ally at 4.2 m and east objects excluded, west neutral/ore within 3.8 m visible) without changing the persistent default range',
      small.radius === 3.8 && small.players.length === 1 && small.players[0].id === 'bot-neutral' && small.resources.length === 1 && small.resources[0].id === 'stone-101' && small.resources.every((e) => e.distance <= 3.8) && small.containers.length === 0 && view.perceptionRange === 12, { counts: small.counts, players: small.players });

    // Terrain occlusion with an injected height field (production defaults to shared DustTerrain).
    const tr = room('world_view_terrain'); tr.spawnBot({ id: 'bot-low', name: 'Low', teamId: 'blue', position: [0, 0, 0], loadout: { tool: 'axe' } }); tr.spawnBot({ id: 'bot-high', name: 'High', teamId: 'red', position: [4, 0, 0], loadout: { tool: 'axe' } });
    const ridge = (x, z) => (x >= 1 && x <= 2.2 ? 5 : 0);
    const tv = new WorldView(tr, { heightAt: ridge, perceptionRange: 12, resources: [{ id: 'stone-500', type: 'stone', x: 3, z: 0 }] });
    const terrainBlocked = tv.snapshot('bot-low');
    check('the deterministic height field occludes low-to-low sight when a real ridge lies between eye and target, including ore nodes and enemy players',
      terrainBlocked.players.length === 0 && terrainBlocked.resources.length === 0 && terrainBlocked.enemies.length === 0 && tv.observe('bot-low', { x: 4, y: 0, z: 0 }, 12).occludedBy === 'terrain', terrainBlocked);
    tv.configure({ heightAt: flat });
    const flatVisible = tv.snapshot('bot-low');
    check('changing the supplied terrain function to flat reveals the same actors/resources; production WorldView defaults to shared DustTerrain with no injected terrain',
      flatVisible.players.length === 1 && flatVisible.players[0].id === 'bot-high' && flatVisible.resources.length === 1 && tr.worldView.heightAt === terrain.sampleTerrain && view.heightAt === flat, flatVisible.players);

    check('unknown actors return null; category helpers return fresh cloned arrays; snapshots never mutate/write authoritative room state', (() => {
      // savedAt is a wall-clock export stamp, not room state; ignore it so this
      // pure read check cannot flake when the millisecond crosses a second.
      const jsonBefore = JSON.stringify(r.exportState(), (k, v) => k === 'savedAt' ? undefined : v);
      const result = view.snapshot('nobody') === null && view.nearbyResources('nobody') === null && view.recall('nobody').length === 0 && Array.isArray(view.doors('bot-observer'));
      const jsonAfter = JSON.stringify(r.exportState(), (k, v) => k === 'savedAt' ? undefined : v);
      return result && jsonBefore === jsonAfter &&
        r.worldView === view && r.worldView !== new WorldView(r, { heightAt: flat });
    })(), { before: beforeWorld.length });
  } catch (e) {
    check('probe completed without an unexpected exception', false, e && e.stack || String(e));
  } finally {
    for (const rr of rooms) clearInterval(rr.timer);
  }
  const failed = checks.filter((c) => !c.ok).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
