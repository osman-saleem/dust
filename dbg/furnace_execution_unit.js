'use strict';
const { Room } = require('../server/room'); const furnace = require('../server/furnace'); const { countInventory } = require('../server/agents/actions'); const rules = require('../shared/game-rules');
const flat = () => 0, r = new Room('furnace_execution'); clearInterval(r.timer); r.broadcast = () => {};
r.enableWorldView({ heightAt: flat });
r.world.deployables.set('kiln', { uid: 'kiln', owner: 'fixture', nid: 1, type: 'furnace', data: { x: 4, z: 0, base: 0, yaw: 0 }, state: furnace.normalizeFurnaceState(null), lastTick: Date.now() });
r.spawnBot({ id: 'smelter', name: 'Smelter', teamId: 'blue', position: [0, 0, 0], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'wood', count: 50 }, { id: 'metal_ore', count: 10 }] } });
const rec = r.agents.get('smelter'); const st = () => r.world.deployables.get('kiln').state;
const drive = (max = 1000) => { let n = 0; while (n++ < max && r.botTask('smelter').status === 'running') r.agents.tick(0, .05); return n; };
const a = r.botRunScript('smelter', [{ type: 'loadFurnace', furnaceUid: 'kiln', itemId: 'wood', count: 50 }, { type: 'loadFurnace', furnaceUid: 'kiln', itemId: 'metal_ore', count: 10 }, { type: 'operateFurnace', furnaceUid: 'kiln', on: true }]); drive(); const loaded = r.botTask('smelter'), afterLoad = { fuel: st().fuel.count, ore: st().ore[0] && st().ore[0].count, on: st().on, wood: countInventory(rec, 'wood'), oreInv: countInventory(rec, 'metal_ore') };
const realNow = Date.now; let fake = realNow(); Date.now = () => fake;
try { for (let i = 0; i < 250; i++) { fake += 200; r.lastTick = fake - 200; r.tick(); } } finally { Date.now = realNow; }
const produced = { metal: countInventory(rec, 'metal'), output: st().output.filter(Boolean).map((s) => ({ id: s.id, count: s.count })), on: st().on, fuel: st().fuel.count };
const b = r.botRunScript('smelter', [{ type: 'unloadFurnace', furnaceUid: 'kiln', itemId: 'metal', count: 10 }]); drive(); const unloaded = r.botTask('smelter'); const after = { metal: countInventory(rec, 'metal'), output: st().output.filter(Boolean).map((s) => ({ id: s.id, count: s.count })) };
const ok = a.ok && loaded.status === 'done' && afterLoad.fuel === 50 && afterLoad.ore === 10 && afterLoad.on === true && afterLoad.wood === 0 && afterLoad.oreInv === 0 && produced.metal === 0 && produced.on === true && produced.fuel > 0 && produced.fuel < 50 && produced.output.some((s) => s.id === 'charcoal' && s.count > 0) && produced.output.some((s) => s.id === 'metal' && s.count === 10) && b.ok && unloaded.status === 'done' && unloaded.steps[0].result.unloaded.metal === 10 && after.metal === 10 && !after.output.some((s) => s.id === 'metal') && after.output.some((s) => s.id === 'charcoal');
console.log(ok ? 'ALL PASS 1/1' : 'FAIL ' + JSON.stringify({ a, loaded, afterLoad, produced, b, unloaded, after })); process.exit(ok ? 0 : 1);
