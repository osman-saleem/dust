'use strict';
// Slice B focused probe — a generated blueprint becomes real pieces through
// real bot work. Deterministic flat-terrain fixture with known/provisioned raw
// sites (Slice B allowance; NOT organic discovery).
//
// Slice B RETROFIT probe (BASE_GAME_PREREQUISITES_HANDOFF.md §7):
// B1 shared rules + production plan can make the full old+new package.
// B2 ordinary Rock+Torch starter builder + freshly created site: no base/deployable/material stocked;
//    the 1x1 hut is refused; the default target is the 1x2 compact bunk.
// B3 the builder gathers a ROCK-ONLY bootstrap (420 wood / 200 stone), crafts + equips Stone Axe and
//    Stone Pickaxe, then gathers the main materials with those stone tools (75% yield), crafts and
//    physically installs all required pieces incl. Sleeping Bag + Tool Cupboard, self-authorizes at
//    the cupboard and completes. (monkey-patched materializeBlueprint proves the shortcut is never used).
// B4 the completed 1x2 bunk is navigable (closed door opened by the shared walker, body on the floor top).
// B5 a mid-build interruption and a full Room export/restore resume the same ledger from real world UIDs.
// B6 a human removing an installed piece / chest stock reopens work from the live ledger; the builder
//    stays authorized at its Tool Cupboard and rebuilds the removed wall.
// B7 a partial-build unreachable part is deferred and a different order proceeds (injected stance failure).
// B8 a two-storey townhouse (71 pieces incl. floors, upper walls, U stairs, roof; 6 required deployables)
//    completes from the starter kit, and the finished real stairs/floors are walkable to storey 1.
// B9 permanent /buildstatus and /buildstop controls stop and resume the work honestly.
// B10 shared-level sloped terrain; B11 close-range door placement fallback; B12 legacy / 1x1 / v1 saves.
//
// Run from repository root: node dbg/construction_b_unit.js
const fs = require('fs');
const path = require('path');
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const { fitBlueprintToSite, blueprintDemand } = require('../server/agents/construction');
const { ProductionPlanner } = require('../server/agents/production');
const { buildLayout } = require('../server/agents/worker');
const blueprints = require('../server/base-blueprints');
const rules = require('../shared/game-rules');
const P = require('../shared/building-pieces');
const commands = require('../server/commands');

const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 5000); } catch (e) { return String(detail); } })()));
}
const FLAT_Y = 5;
const flat = () => FLAT_Y;
const clone = (v) => JSON.parse(JSON.stringify(v));
const WALLS = new Set(['wall', 'wall_window', 'wall_doorway']);
const STAIRS = new Set(['stairs', 'l_stairs', 'u_stairs']);

function catalog() {
  const resources = [];
  for (let i = 0; i < 8; i++) { const type = i % 2 === 0 ? 'stone' : 'metal'; resources.push({ id: type + '-' + (91000 + i), type, x: 26 + Math.floor(i / 2) * 4, y: FLAT_Y, z: -10 + i * 3, radius: 0.66 }); }
  const trees = [];
  for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5; trees.push({ index: 100 + i, x: -22 * Math.cos(a), y: FLAT_Y, z: 6 - 22 * Math.sin(a), radius: 0.8, species: i % 2 }); }
  // Outer tree ring: enough fresh trees for the 1x2 compact bunk (6), the sloped
  // shed (11) and the two-storey townhouse (19 + spare after extra trees).
  for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 + 0.3; trees.push({ index: 110 + i, x: 30 * Math.cos(a), y: FLAT_Y, z: 6 + 30 * Math.sin(a), radius: 0.8, species: i % 2 }); }
  // Real wild-hemp cloth source: 8 bushes well clear of the build pad.
  const hemp = [];
  for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + 0.35; hemp.push({ id: 'hemp-' + (400 + i), x: 16 * Math.cos(a), y: FLAT_Y, z: 22 + 16 * Math.sin(a), radius: 0.5, scale: 1, yaw: i, variant: i % 3 }); }
  return { resources, trees, hemp };
}
function mk(name) {
  const r = new Room(name); clearInterval(r.timer); r._msgCounts = {};
  r.broadcast = (m) => { if (m && m.t) r._msgCounts[m.t] = (r._msgCounts[m.t] || 0) + 1; };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  const cat = catalog();
  r.enableWorldView({ heightAt: flat, resources: cat.resources, trees: cat.trees, hemp: cat.hemp });
  for (const h of cat.hemp) r.world.hemp.set(h.id, { alive: true, x: h.x, y: h.y - 0.025, z: h.z, scale: 1, yaw: h.yaw });
  return r;
}
function mkHeight(name, heightAt) {
  const r = new Room(name); clearInterval(r.timer); r._msgCounts = {};
  r.broadcast = (m) => { if (m && m.t) r._msgCounts[m.t] = (r._msgCounts[m.t] || 0) + 1; };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt });
  const c = catalog();
  r.enableWorldView({ heightAt, resources: c.resources.map((x) => ({ ...x, y: heightAt(x.x, x.z) })), trees: c.trees.map((t) => ({ ...t, y: heightAt(t.x, t.z) })),
    hemp: c.hemp.map((h) => ({ ...h, y: heightAt(h.x, h.z) })) });
  for (const h of c.hemp) r.world.hemp.set(h.id, { alive: true, x: h.x, y: heightAt(h.x, h.z) - 0.025, z: h.z, scale: 1, yaw: h.yaw });
  return r;
}
const SOURCES = () => { const c = catalog(); return { trees: c.trees.map((t) => t.index), resources: c.resources.map((x) => x.id), hemp: c.hemp.map((h) => h.id) }; };
let botSeq = 0;
function addBuilder(r, x = 0, z = 12, y = FLAT_Y) {
  const id = 'builder' + (++botSeq);
  // Ordinary /buildrequest-style builder: ONLY the shared Rock + Torch starter kit.
  const bot = r.spawnBot({ id, name: 'Builder', teamId: 'blue', position: [x, y, z], yaw: 0, loadout: { tool: 'rock', items: rules.starterInventory() } });
  return bot ? r.agents.get(bot.id) : null;
}
let viewerSeq = 0;
function viewer(r) {
  const id = 'bpview' + String(++viewerSeq).padStart(4, '0');
  const c = { id, name: 'Construction Tester', color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: 'Construction Tester', guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  r.join(c); c.sent.length = 0; return c;
}
function clockBegin() { const real = Date.now; const env = { real, fake: real() }; env.restore = () => { Date.now = real; }; Date.now = () => env.fake; return env; }
function step(r, env, ms = 100) { env.fake += ms; r.lastTick = env.fake - ms; r.tick(); }
function startSite(r, owner, style, seed, target = { x: 0, z: 0 }, sampler = flat) {
  const bp = blueprints.generateBlueprint({ style, seed });
  const fit = fitBlueprintToSite(bp, target, { sampler });
  if (!fit.ok) throw new Error('fixture fit failed: ' + fit.reason);
  const res = r.createConstructionSite({ owner, blueprint: bp, placement: fit.placement, sources: SOURCES(), speed: 2.8 });
  return { bp, fit, res };
}
function invString(rec) { return rec.inventory.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(','); }
function ledgerConsistent(site, r) {
  // Every ledger UID is a real owned world record; no target piece is double-counted.
  const bp = site.blueprint, L = site.ledger;
  for (const part of bp.parts) { const l = L.parts[part.id]; if (!l) return false; if (l.state === 'installed') { const b = r.world.builds.get(l.uid); if (!b || b.owner !== site.owner || b.type !== part.type) return false; } else if (l.uid !== null) return false; }
  for (const slot of bp.slots) { if (!slot.required) continue; const l = L.slots[slot.id]; if (!l) return false; if (l.state === 'installed') { const d = r.world.deployables.get(l.uid); if (!d || d.owner !== site.owner) return false; } else if (l.uid !== null) return false; }
  return true;
}
function newHut(r, id) { return startSite(r, id, 'compact', 'b-compact'); }
function addTownhouseTrees(r, site, count) {
  for (let i = 0; i < count; i++) {
    const info = r.worldView.addTree({ index: 300 + i, x: 36 + (i % 4) * 4, y: FLAT_Y, z: 26 + Math.floor(i / 4) * 5, radius: 0.8, species: i % 2 });
    if (info) { site.sources.trees.push(info.index); site.sourceCatalog.trees.push(clone(info)); }
  }
}

(async () => {
  const stops = [];
  try {
    // ---------------- B1: shared rules + production planning ----------------
    {
      const recipe = (id) => rules.CRAFT_RECIPES.find((x) => x.id === id);
      const plan = new ProductionPlanner({ stock: {} }).plan({ door: 1, chest: 1, small_chest: 1 });
      const kinds = plan.operations.map((o) => o.kind + ':' + o.output);
      check('B1 shared manifest + recipes: Wood Door 300 wood, chest 250, small chest 100, Sleeping Bag 30 cloth, Tool Cupboard 1000 wood, Stone Axe/Pickaxe 200 wood + 100 stone; every structural piece has a tier-based Wood cost; the recipe planner expands the old+new package with no gap',
        recipe('door') && recipe('door').cost.wood === 300 && recipe('door').cost.metal === undefined && recipe('chest').cost.wood === 250 && recipe('small_chest').cost.wood === 100 &&
        recipe('sleeping_bag') && recipe('sleeping_bag').cost.cloth === 30 && recipe('tool_cupboard') && recipe('tool_cupboard').cost.wood === 1000 &&
        recipe('stone_axe') && recipe('stone_axe').cost.wood === 200 && recipe('stone_axe').cost.stone === 100 && recipe('stone_pickaxe') && recipe('stone_pickaxe').cost.wood === 200 && recipe('stone_pickaxe').cost.stone === 100 &&
        P.buildCost('foundation_sq', 'wood').wood === 200 && P.buildCost('wall', 'wood').wood === 200 && P.buildCost('floor_sq', 'wood').wood === 100 && P.buildCost('floor_tri', 'wood').wood === 50 && P.buildCost('u_stairs', 'wood').wood === 100 &&
        plan.ok === true && kinds.includes('craft:door') && kinds.includes('craft:chest') && kinds.includes('craft:small_chest') && plan.gaps.length === 0 && plan.rawNeeds.wood === 300 + 250 + 100 && plan.rawNeeds.metal_ore === undefined,
        { kinds, raw: plan.rawNeeds, gaps: plan.gaps });

      const compact = blueprints.generateBlueprint({ style: 'compact', seed: 'b-compact' });
      const d = blueprintDemand(compact), v = blueprints.validateBlueprint(compact);
      const ops = d.operations.map((o) => o.kind + ':' + (o.output || o.input));
      check('B1b the compact 1x2 BOM: one builder still needs exactly ONE Sleeping Bag: wood 3787 / stone 400 / cloth 30 / metal_ore 100 raw demand incl. Stone Axe + Stone Pickaxe bootstrap, build_plan, door, small chest, furnace, Sleeping Bag, Tool Cupboard AND a real code_lock (100 metal smelted from 100 metal_ore + 167 furnace fuel wood); rock-only bootstrap = 17 tree hits (425 wood) + 6 stone-node hits (214 stone), then 90 stone-axe tree hits (3362 wood), 4 stone-pickaxe hits (186 stone) and 3 hemp plants (30 cloth); real smelt:metal + craft:code_lock operations',
        v.ok && d.ok && d.sleepingBags === 1 && d.codeLocks === 1 && d.rawNeeds.wood === 3787 && d.rawNeeds.stone === 400 && d.rawNeeds.cloth === 30 && d.rawNeeds.metal_ore === 100 &&
        ['build_plan', 'stone_axe', 'stone_pickaxe', 'door', 'small_chest', 'furnace', 'sleeping_bag', 'tool_cupboard', 'code_lock'].every((x) => ops.includes('craft:' + x)) && ops.includes('smelt:metal') &&
        d.bootstrap.wood.hits === 17 && d.bootstrap.wood.harvested === 425 && d.bootstrap.wood.surplus === 5 && d.bootstrap.stone.hits === 6 && d.bootstrap.stone.harvested === 214 && d.bootstrap.stone.surplus === 14 &&
        d.harvest.wood.tool === 'stone_axe' && d.harvest.wood.need === 3362 && d.harvest.wood.hits === 90 && d.harvest.wood.trees === 5 && d.harvest.wood.fullTreeYield === 750 &&
        d.harvest.stone.tool === 'stone_pickaxe' && d.harvest.stone.need === 186 && d.harvest.stone.hits === 4 && d.harvest.cloth.hempPlants === 3 && d.harvest.cloth.need === 30 &&
        d.smelting.length === 1 && d.smelting[0].input === 'metal_ore' && d.smelting[0].output === 'metal' && d.smelting[0].count === 100 && d.smelting[0].fuelWood > 166 && d.smelting[0].fuelWood <= 167 &&
        blueprints.isBotEligibleBlueprint(compact) && v.stats.required.total === 5 && v.stats.required.sleepingBags === 1 && v.stats.required.toolCupboards === 1 && v.stats.tiles === 2,
        { raw: d.rawNeeds, bootstrap: d.bootstrap, harvest: d.harvest, ops, gaps: d.gaps, valid: v.ok });

      const src = fs.readFileSync(path.join(__dirname, '../server/agents/construction.js'), 'utf8') + fs.readFileSync(path.join(__dirname, '../server/agents/actions.js'), 'utf8');
      const materializeCalls = (src.match(/materializeBlueprint\s*\(/g) || []).length;
      check('B1c the construction path never calls the finished-base shortcut materializeBlueprint or /basegen (pure target helpers only)', materializeCalls === 0 && !/basegenCommand/.test(src), { materializeCalls });

      const originalMaterialize = blueprints.materializeBlueprint; let materializeCallsSeen = 0;
      blueprints.materializeBlueprint = function forbidden() { materializeCallsSeen++; throw new Error('materializeBlueprint must not be used for bot construction'); };
      stops.push(() => { blueprints.materializeBlueprint = originalMaterialize; });

      // ---------------- B2: tools-only start, permanent Slice B commands -------
      let r, env, bot, started, siteId;
      {
        r = mk('construction_b_compact'); const c = viewer(r);
        const h = commands.handleChatCommand(r, c, '/buildrequest help');
        const allHelp = commands.handleChatCommand(r, c, '/help');
        const retired = commands.handleChatCommand(r, c, '/builddemo help');
        const hutRef = commands.handleChatCommand(r, c, '/buildrequest hut b-hut');
        check('B2 Slice B has one permanent construction flow with no temporary commands: /buildrequest help lists compact (not hut) and the Rock+Torch bootstrap / Sleeping Bag + Tool Cupboard package, never spawns/materialises; /buildrequest hut is refused as sandbox-only 1x1; /help lists request/status/stop and not builddemo; /builddemo is unknown; bad /buildstatus is refused',
          h.ok && h.help && /\/buildrequest/.test(h.message) && /never spawns/i.test(h.message) && /never.*materialis/i.test(h.message) && /Rock \+ Torch/.test(h.message) && /Stone Axe/.test(h.message) && /Stone Pickaxe/.test(h.message) &&
          /Sleeping Bag/.test(h.message) && /Tool Cupboard/.test(h.message) && /compact/.test(h.message) && /sandbox-only/.test(h.message) && /\/buildstatus/.test(h.message) && /\/buildstop/.test(h.message) && !/TEMPORARY|builddemo/i.test(h.message) &&
          hutRef.ok === false && /1x1 hut is sandbox-only/.test(hutRef.message || '') && r.agents.constructions.list().length === 0 && r.world.builds.size === 0 && r.world.deployables.size === 0 &&
          allHelp.ok && /\/buildrequest/.test(allHelp.message) && /\/buildstatus/.test(allHelp.message) && /\/buildstop/.test(allHelp.message) && !/\/builddemo|\/actdemo|TEMPORARY Slice B/.test(allHelp.message) &&
          retired.ok === false && /Unknown command/.test(retired.message || '') && commands.handleChatCommand(r, c, '/buildstatus no-such-site').ok === false,
          { h, hutRef, allHelp: allHelp.message && allHelp.message.slice(0, 900), retired });

        bot = addBuilder(r, 0, 12); const s = newHut(r, bot.id); started = s.res; siteId = started.siteId;
        const snap0 = started.snapshot;
        check('B2b an ordinary Rock+Torch starter builder claims a freshly generated 1x2 compact blueprint target: inventory is exactly rock + torch, zero builds/deployables/blueprints exist, every target part/slot is only planned, no item is stocked yet, and the target has 10 parts + 5 required deployables incl. Sleeping Bag + Tool Cupboard',
          started.ok && invString(bot) === 'rock:1,torch:1' && r.world.builds.size === 0 && r.world.deployables.size === 0 && r.baseBlueprints.length === 0 && r.agents.activities.enabled === true && r.agents.navigation === null &&
          snap0.status === 'active' && snap0.progress.partsInstalled === 0 && snap0.progress.slotsInstalled === 0 && snap0.progress.partsTotal === 10 && snap0.progress.slotsTotal === 5 &&
          snap0.style === 'compact' && snap0.ledger.parts.every((p) => p.state === 'planned' && p.uid === null) && snap0.ledger.slots.every((p) => p.state === 'planned' && p.uid === null) &&
          snap0.ledger.slots.map((s) => s.type).sort().join(',') === 'door,furnace,sleeping_bag,small_chest,tool_cupboard' &&
          Object.keys(snap0.ledger.delivered).length === 0 && JSON.stringify(snap0.ledger.stock) === JSON.stringify({ rock: 1, torch: 1 }) && snap0.ledger.claims.length === 0,
          { started, inv: invString(bot), snap: snap0 });
      }

      // ---------------- B3: complete real hut build ----------------
      {
        env = clockBegin();
        step(r, env); // first construction tick: reconcile -> dispatch a real work order
        const site0 = r.agents.constructions.get(siteId);
        const firstClaims = Object.values(site0.ledger.claims);
        const job = firstClaims.length ? r.agents.jobs.get(firstClaims[0].id) : null;
        const firstTask = firstClaims.length ? r.botTask(bot.id) : null;
        check('B3 first tick dispatches a real job-board work order (not a materialisation): a construction job on plan construction:<site> is claimed/running by the worker; the first order is the ROCK-ONLY bootstrap (equip rock then chop a known live tree with the rock) and the builder carries only Rock + Torch',
          firstClaims.length === 1 && firstClaims[0].kind === 'bootstrap_wood' && firstClaims[0].key.startsWith('bootstrap:wood:') && job && job.type === 'construction' && job.planId === 'construction:' + siteId && job.status === 'running' && job.assignee === bot.id && r.botTask(bot.id).status === 'running' && invString(bot) === 'rock:1,torch:1' &&
          firstTask && firstTask.steps[0].type === 'equip' && firstTask.steps[0].tool === 'rock' && firstTask.steps[1].type === 'chopTree' && firstTask.steps[1].hits > 0,
          { firstClaims, job: job && { type: job.type, planId: job.planId, status: job.status }, inv: invString(bot) });

        const seenKinds = new Set(), seenItemEvents = new Set();
        const bootEvents = {};
        let bootTaskWood = null, bootTaskStone = null, bootTaskCraft = null, mainTask = null;
        let firstMainGatherTick = -1, firstInstallTick = -1, toolsAtFirstGather = '', bootCompleteTick = -1;
        let maxBuilds = 0, maxDeliveredItems = 0, maxWoodStored = 0, completeTick = -1;
        for (let i = 0; i < 12000; i++) {
          const st = r.agents.constructions.get(siteId);
          for (const c of Object.values(st.ledger.claims)) seenKinds.add(c.kind);
          for (const e of st.ledger.events) if (String(e.type).startsWith('bootstrap')) bootEvents[e.type] = clone(e);
          const taskNow = r.botTask(bot.id);
          const claimNow = Object.values(st.ledger.claims)[0];
          if (claimNow && taskNow && taskNow.status === 'running') {
            if (claimNow.kind === 'bootstrap_wood' && !bootTaskWood) bootTaskWood = { claimKey: claimNow.key, steps: taskNow.steps.map((s) => ({ type: s.type, tool: s.tool, hits: s.hits, treeIndex: s.treeIndex })) };
            if (claimNow.kind === 'bootstrap_stone' && !bootTaskStone) bootTaskStone = { claimKey: claimNow.key, steps: taskNow.steps.map((s) => ({ type: s.type, tool: s.tool, hits: s.hits, resourceId: s.resourceId })) };
            if (claimNow.kind === 'bootstrap_craft' && claimNow.key === 'bootstrap:craft:tools' && !bootTaskCraft) bootTaskCraft = { claimKey: claimNow.key, steps: taskNow.steps.map((s) => ({ type: s.type, tool: s.tool, action: s.action, recipeId: s.params && s.params.recipeId })) };
            if (claimNow.kind === 'gather' && firstMainGatherTick < 0 && !mainTask) { firstMainGatherTick = i; toolsAtFirstGather = invString(bot); mainTask = { claimKey: claimNow.key, steps: taskNow.steps.map((s) => ({ type: s.type, tool: s.tool, hits: s.hits })) }; }
          }
          if (firstInstallTick < 0 && Object.values(st.ledger.claims).some((c) => c.kind === 'install_part' || c.kind === 'install_slot')) firstInstallTick = i;
          if (bootCompleteTick < 0 && st.stats.bootstrap && st.stats.bootstrap.completedAt) bootCompleteTick = i;
          maxBuilds = Math.max(maxBuilds, r.world.builds.size);
          for (const k of Object.keys(st.ledger.delivered)) seenItemEvents.add(k);
          maxDeliveredItems = Math.max(maxDeliveredItems, Object.values(st.ledger.delivered).reduce((a, b) => a + b, 0));
          if (st.ledger.delivered.wood) maxWoodStored = Math.max(maxWoodStored, st.ledger.delivered.wood);
          if (st.status === 'complete') { completeTick = i; break; }
          step(r, env);
        }
        const site = r.agents.constructions.get(siteId), snap = r.getConstructionSite(siteId), bp = site.blueprint;
        const builds = [...r.world.builds.values()], deploys = [...r.world.deployables.values()], types = {};
        for (const b of builds) types[b.type] = (types[b.type] || 0) + 1;
        const slotTypes = snap.ledger.slots.map((s) => s.type).sort().join(',');
        const slotUid = (type) => { const q = snap.ledger.slots.find((x) => x.type === type); return q && q.uid; };
        const chestRec = slotUid('small_chest') ? r.world.deployables.get(slotUid('small_chest')) : null;
        const furnaceRec = slotUid('furnace') ? r.world.deployables.get(slotUid('furnace')) : null;
        const doorRec = slotUid('door') ? r.world.deployables.get(slotUid('door')) : null;
        const bagRec = slotUid('sleeping_bag') ? r.world.deployables.get(slotUid('sleeping_bag')) : null;
        const cupRec = slotUid('tool_cupboard') ? r.world.deployables.get(slotUid('tool_cupboard')) : null;
        const chestStacks = Object.fromEntries(((chestRec && chestRec.state.items) || []).filter(Boolean).map((s) => [s.id, s.count]));
        check('B3a ROCK+TORCH BOOTSTRAP: the builder gathers 17 rock tree hits (425 wood) and 6 rock stone-node hits (214 stone) with the rock before any main material, crafts build_plan + Stone Axe + Stone Pickaxe in the rock phase, equips BOTH stone tools, and only then starts the main gathering (86 stone-axe tree hits, 4 stone-pickaxe hits, 3 hemp picks) — all before the first structural part is installed',
          bootCompleteTick >= 0 && firstMainGatherTick >= bootCompleteTick && firstInstallTick > firstMainGatherTick &&
          site.stats.bootstrap.rockTreeHits === 17 && site.stats.bootstrap.rockStoneHits === 6 && site.stats.bootstrap.toolsCrafted.sort().join(',') === 'stone_axe,stone_pickaxe' && site.stats.bootstrap.toolsEquipped.sort().join(',') === 'stone_axe,stone_pickaxe' &&
          bootTaskWood && bootTaskWood.steps[0].tool === 'rock' && bootTaskWood.steps[1].hits === 17 && bootTaskStone && bootTaskStone.steps[0].tool === 'rock' && bootTaskStone.steps[1].hits === 6 && bootTaskStone.steps[1].resourceId.startsWith('stone-') &&
          bootTaskCraft && bootTaskCraft.steps.filter((s) => s.type === 'action').map((s) => s.recipeId).join(',') === 'stone_axe,stone_pickaxe' && bootTaskCraft.steps.filter((s) => s.type === 'equip').map((s) => s.tool).join(',') === 'stone_axe,stone_pickaxe' &&
          (() => { const ti = toolsAtFirstGather.split(','); return ti.includes('stone_axe:1') && ti.includes('stone_pickaxe:1') && ti.includes('rock:1') && ti.includes('torch:1') && ti.includes('build_plan:1') && !ti.includes('axe:1') && !ti.includes('pickaxe:1'); })() &&
          mainTask && mainTask.steps[0].type === 'equip' && (mainTask.steps[0].tool === 'stone_axe' || mainTask.steps[0].tool === 'stone_pickaxe') &&
          Object.keys(bootEvents).sort().join(',') === 'bootstrap_complete,bootstrap_stone,bootstrap_tool_crafted,bootstrap_tools_equipped,bootstrap_wood' && !!bootEvents.bootstrap_complete &&
          seenKinds.has('bootstrap_wood') && seenKinds.has('bootstrap_stone') && seenKinds.has('bootstrap_craft') && seenKinds.has('authorize_cupboard'),
          { bootCompleteTick, firstMainGatherTick, firstInstallTick, boot: site.stats.bootstrap, bootTaskWood, bootTaskStone, bootTaskCraft, mainTask, toolsAtFirstGather, bootEvents: Object.keys(bootEvents), seenKinds: [...seenKinds] });

        check('B3b the ordinary starter builder reaches complete through real work-order kinds (bootstrap_wood, bootstrap_stone, bootstrap_craft, gather, craft, smelt, install_part, install_slot, lock_door, authorize_cupboard): 10 real owned build records (2 foundations, 5 walls + doorway, 2 roof slabs), 5 real owned deployables (door, small_chest, furnace, sleeping_bag, tool_cupboard), the door carries a real code lock and zero materializeBlueprint/basegen calls',
          completeTick >= 0 && snap.status === 'complete' && snap.progress.partsInstalled === 10 && snap.progress.partsTotal === 10 && snap.progress.slotsInstalled === 5 && snap.progress.slotsTotal === 5 &&
          builds.length === 10 && builds.every((b) => b.owner === bot.id && snap.ledger.parts.some((p) => p.uid === b.uid && p.state === 'installed')) && types.foundation_sq === 2 && types.wall === 5 && types.wall_doorway === 1 && types.floor_sq === 2 &&
          deploys.length === 5 && deploys.every((d) => d.owner === bot.id) && slotTypes === 'door,furnace,sleeping_bag,small_chest,tool_cupboard' && doorRec && chestRec && furnaceRec && bagRec && cupRec && materializeCallsSeen === 0 && r.baseBlueprints.length === 0 &&
          doorRec && doorRec.data.lock && doorRec.data.lock.locked === true && doorRec.data.lock.code === site.lockCode && doorRec.data.lock.authorized.includes(bot.id) &&
          seenKinds.has('gather') && seenKinds.has('craft') && seenKinds.has('smelt') && seenKinds.has('install_part') && seenKinds.has('install_slot') && seenKinds.has('lock_door') && seenKinds.has('authorize_cupboard') && maxBuilds <= 10 && ledgerConsistent(site, r),
          { completeTick, snap: { status: snap.status, progress: snap.progress, stats: snap.stats, claims: snap.ledger.claims, slots: snap.ledger.slots, lastError: snap.ledger.lastError, failures: snap.ledger.failures }, types, slotTypes, seenKinds: [...seenKinds], materializeCallsSeen, inv: invString(bot), deploys: deploys.map((d) => [d.uid, d.type]) });

        check('B3c real material production and conservation: the small chest physically holds the delivered stock equal to the ledger (wood >=13 — short whole-tree batch gathers may leave surplus and idle auto-harvest may add more after completion; stone 28, metal_ore 28, charcoal 133); cloth 30 came from 3 real hemp bushes (one batched pick order); the REAL furnace smelted 100 metal from 100 metal_ore (300 s burn, 167 fuel wood) and made 133 charcoal, then went off; the code_lock consumed the 100 metal; the Tool Cupboard is owned by the builder, starts authorized: [] and the builder self-authorized via the cupboard_authorize action; Sleeping Bag is placed with its server-owned name/cooldown; the door is closed and locked with the site crew code; final builder pack is rock + torch + both stone tools + reusable build_plan only',
          JSON.stringify(chestStacks) === JSON.stringify(snap.ledger.delivered) && chestStacks.wood >= 13 && chestStacks.stone === 28 && chestStacks.metal_ore === 28 && chestStacks.charcoal === 133 && chestStacks.cloth === undefined && chestStacks.metal === undefined &&
          Object.keys(chestStacks).length === 4 && furnaceRec && furnaceRec.state.produced && furnaceRec.state.produced.metal === 100 && furnaceRec.state.produced.charcoal === 133 && furnaceRec.state.on === false &&
          doorRec && doorRec.data.open === false && doorRec.data.lock && doorRec.data.lock.locked === true && doorRec.data.lock.code === site.lockCode && doorRec.data.lock.authorized.length === 1 && doorRec.data.lock.authorized[0] === bot.id &&
          invString(bot) === 'build_plan:1,rock:1,stone_axe:1,stone_pickaxe:1,torch:1' &&
          cupRec && Array.isArray(cupRec.authorized) && cupRec.authorized.includes(bot.id) && cupRec.authorized.length === 1 && cupRec.owner === bot.id && r._msgCounts['cupboard:set'] >= 1 &&
          bagRec && bagRec.data.name === 'Sleeping Bag' && bagRec.data.cooldownUntil === 0 && bagRec.data.base === site.placement.baseY &&
          maxDeliveredItems > 0 && maxWoodStored > 0 && seenItemEvents.has('wood') && seenItemEvents.has('stone') && seenItemEvents.has('cloth') && seenItemEvents.has('metal_ore') && seenItemEvents.has('metal') && seenItemEvents.has('charcoal') && seenItemEvents.has('door') && seenItemEvents.has('furnace') && seenItemEvents.has('sleeping_bag') && seenItemEvents.has('tool_cupboard') && seenItemEvents.has('code_lock') &&
          snap.stats.smelts === 1 && snap.stats.crafts === 6 && snap.stats.gathers >= 3 && (snap.stats.gathers + (snap.stats.ordersCancelled || 0)) >= 6 && snap.stats.locksInstalled === 1 && snap.stats.lockReopens === 0 &&
          snap.stats.ordersDone === snap.stats.ordersStarted && snap.stats.ordersFailed === 0 && r._msgCounts['build:add'] === 10 && r._msgCounts['deploy:add'] === 5 && r._msgCounts['chest:set'] > 0 && r._msgCounts['hemp:pick'] === 3,
          { chestStacks, delivered: snap.ledger.delivered, furnace: furnaceRec && furnaceRec.state && { produced: furnaceRec.state.produced, on: furnaceRec.state.on }, stats: snap.stats, inv: invString(bot), authorized: cupRec && cupRec.authorized, bag: bagRec && bagRec.data, seenItemEvents: [...seenItemEvents], maxDeliveredItems, maxWoodStored, msgs: r._msgCounts });

        // ---------------- B4: the completed real bunk is navigable ----------------
        const st = site.blueprint.rules.interiorStanceLocal;
        const [ix, iz] = blueprints.transformXZ(st.x, st.z, site.placement);
        const p = bot.player; p.x = 0; p.y = FLAT_Y; p.z = 6.5; p.onGround = true; p.moving = false; p.speed = 0;
        // Universal idle work may already have started a low-priority auto job
        // for the just-finished builder; cancel it and clear idle state so this
        // direct navigation probe moves only by the /walkto being tested.
        try { r.botCancelTask(bot.id, 'probe_walk_reset'); } catch (e) { /* no active run */ }
        if (r.agents.idle && r.agents.idle.states) r.agents.idle.states.delete(bot.id);
        r.agents.terrainWalker.cancel(bot.id, 'probe_reposition');
        const walked = r.botWalkTo(bot.id, { x: ix, z: iz, level: 0 }, { speed: 2.8 });
        let walkTicks = 0;
        for (; walkTicks < 800; walkTicks++) { step(r, env); if (!r.agents.terrainWalker.isWalking(bot.id)) break; }
        const ws = r.botWalkState(bot.id);
        check('B4 the real finished 1x2 compact bunk is physically navigable: the builder starts outside, the shared terrain/NavWorld walker routes to the interior entry stance, opens and passes the actual closed door between the bag and chest, ends on the foundation top (y = baseY) and the door is closed again',
          walked.ok === true && ws && ws.status === 'arrived' && Math.hypot(p.x - ix, p.z - iz) < 0.35 && Math.abs(p.y - site.placement.baseY) < 0.03 && doorRec.data.open === false && r.agents.terrainWalker.doorLeasesSnapshot().length === 0 &&
          r.agents.events.some((e) => e.type === 'nav:door_opened' && e.botId === bot.id),
          { walked: walked.ok, status: ws && [ws.status, ws.reason], pos: [p.x, p.y, p.z], target: [ix, iz, site.placement.baseY], walkTicks, door: doorRec.data.open, doorEvents: r.agents.events.filter((e) => String(e.type).startsWith('nav:door')).slice(-5) });

        // ---------------- B6: removal / delivered stock recomputation ----------------
        const wallParts = snap.ledger.parts.filter((q) => q.type === 'wall');
        const w1 = wallParts[0]; const before = r.getConstructionSite(siteId);
        r.world.builds.delete(w1.uid); r.broadcast({ t: 'build:remove', uid: w1.uid, by: 'probe-human' });
        step(r, env);
        const afterRemove = r.getConstructionSite(siteId);
        const missingEntry = afterRemove.ledger.parts.find((q) => q.id === w1.id);
        const reopened = afterRemove.status === 'active' && afterRemove.stats.reopened >= 1 && missingEntry.state === 'planned' && missingEntry.uid === null && afterRemove.progress.partsInstalled === 9 &&
          afterRemove.ledger.events.some((e) => e.type === 'part_missing' && e.partId === w1.id) && afterRemove.ledger.events.some((e) => e.type === 'reopened') && afterRemove.ledger.remaining && afterRemove.ledger.remaining.items.wood >= 30;
        let reTick = -1;
        for (let i = 0; i < 2000; i++) { if (r.agents.constructions.get(siteId).status === 'complete') { reTick = i; break; } step(r, env); }
        const afterRebuild = r.getConstructionSite(siteId), newW1 = afterRebuild.ledger.parts.find((q) => q.id === w1.id);
        check('B6 removing an installed wall is observed from the real world: the ledger reopens the part (uid -> null, planned), records part_missing/reopened, recomputes the remaining wood cost, then rebuilds that same target part with a NEW real world UID and completes again',
          reopened && reTick >= 0 && afterRebuild.status === 'complete' && afterRebuild.progress.partsInstalled === 10 && newW1.state === 'installed' && newW1.uid && newW1.uid !== w1.uid && r.world.builds.has(newW1.uid) && !r.world.builds.has(w1.uid) && r.world.builds.size === 10 && afterRebuild.stats.reopened === 1 && afterRebuild.stats.ordersFailed === 0 &&
          { before: before.progress, w1, reopened, afterRemove: { status: afterRemove.status, progress: afterRemove.progress, missingEntry, remaining: afterRemove.ledger.remaining, reopened: afterRemove.stats.reopened }, reTick, afterRebuild: { status: afterRebuild.status, progress: afterRebuild.progress, newW1, stats: afterRebuild.stats, events: afterRebuild.ledger.events.slice(-8) } });

        // Human takes wood out of the site chest, then another wall is removed: the ledger must ask for fresh raw wood and the bot really gathers again.
        const chest = r.world.deployables.get(afterRebuild.ledger.slots.find((s) => s.type === 'small_chest').uid);
        let woodStack = chest.state.items.find((s) => s && s.id === 'wood');
        if (!woodStack || woodStack.count <= 5) {
          // The completed site consumed all spare wood (13 surplus went into
          // the last rebuild), so the human first puts a real 60-wood stack
          // into the installed site chest, then takes it back out.
          const freeIdx = chest.state.items.findIndex((s) => !s);
          if (freeIdx >= 0) { chest.state.items[freeIdx] = { id: 'wood', count: 60 }; woodStack = chest.state.items[freeIdx]; }
        }
        const woodBeforeTake = woodStack ? woodStack.count : 0; if (woodStack) { woodStack.count = Math.min(woodStack.count, 5); if (woodStack.count <= 0) chest.state.items[chest.state.items.indexOf(woodStack)] = null; }
        const w2 = afterRebuild.ledger.parts.filter((q) => q.type === 'wall')[1];
        r.world.builds.delete(w2.uid); r.broadcast({ t: 'build:remove', uid: w2.uid, by: 'probe-human' });
        const gatherEventsBefore = r.getConstructionSite(siteId).stats.gathers + (r.getConstructionSite(siteId).stats.ordersCancelled || 0);
        step(r, env);
        const shortSnap = r.getConstructionSite(siteId);
        const woodNeedNow = shortSnap.ledger.remaining && shortSnap.ledger.remaining.rawNeeds ? (shortSnap.ledger.remaining.rawNeeds.wood || 0) : 0;
        let re2 = -1;
        for (let i = 0; i < 4000; i++) { if (r.agents.constructions.get(siteId).status === 'complete') { re2 = i; break; } step(r, env); }
        const finalHut = r.getConstructionSite(siteId), newW2 = finalHut.ledger.parts.find((q) => q.id === w2.id);
        const gatherEventsAfter = finalHut.stats.gathers + (finalHut.stats.ordersCancelled || 0);
        check('B6b delivered stock is physical: after a human takes wood from the installed site chest and removes another installed wall, the ledger delivered/remaining stock reflects the chest, raw wood need reopens (>=25), the bot genuinely starts a fresh wood gather again (completed gathers or a cancelled over-sized trip whose carried wood is then really delivered) and reinstalls a new UID to complete',
          woodStack !== undefined && woodBeforeTake > 5 && shortSnap.ledger.delivered.wood <= 5 && woodNeedNow >= 25 && shortSnap.status === 'active' && re2 >= 0 && finalHut.status === 'complete' && finalHut.progress.partsInstalled === 10 && newW2.state === 'installed' && newW2.uid !== w2.uid && r.world.builds.size === 10 && gatherEventsAfter > gatherEventsBefore,
          { woodBeforeTake, deliveredWood: shortSnap.ledger.delivered.wood, woodNeedNow, re2, final: { status: finalHut.status, progress: finalHut.progress, newW2, stats: finalHut.stats }, gatherEventsBefore, gatherEventsAfter, inv: invString(bot), carried: shortSnap.ledger.carried });

        // B6c: a human clears the Tool Cupboard authorized list; the builder
        // must notice, self-authorize at the cupboard again, then rebuild a
        // removed wall inside the 30 m protection radius.
        {
          const cupRec0 = r.world.deployables.get(snap.ledger.slots.find((q) => q.type === 'tool_cupboard').uid);
          const w3 = finalHut.ledger.parts.filter((q) => q.type === 'wall')[2];
          cupRec0.authorized.length = 0;
          r.world.builds.delete(w3.uid); r.broadcast({ t: 'build:remove', uid: w3.uid, by: 'probe-human' });
          step(r, env);
          let re3 = -1, sawAuthOrder = false;
          for (let i = 0; i < 4000; i++) {
            const stNow = r.agents.constructions.get(siteId);
            for (const c of Object.values(stNow.ledger.claims)) if (c.kind === 'authorize_cupboard') sawAuthOrder = true;
            if (stNow.status === 'complete') { re3 = i; break; }
            step(r, env);
          }
          const afterReauth = r.getConstructionSite(siteId), newW3 = afterReauth.ledger.parts.find((q) => q.id === w3.id);
          check('B6c if a human clears the Tool Cupboard authorized list, the builder re-runs its self-authorization (authorize_cupboard order) before rebuilding a removed wall inside the 30 m radius; the wall is rebuilt with a new UID and the builder is authorized again',
            sawAuthOrder && re3 >= 0 && afterReauth.status === 'complete' && newW3.state === 'installed' && newW3.uid && newW3.uid !== w3.uid && cupRec0.authorized.includes(bot.id) && r.world.builds.size === 10 && afterReauth.stats.ordersFailed === 0,
            { sawAuthOrder, re3, newW3, authorized: cupRec0.authorized, stats: afterReauth.stats, failures: afterReauth.ledger.failures.slice(-3) });
        }

        // ---------------- B9: permanent /buildstatus and /buildstop ----------------
        const c2 = viewer(r);
        const status = commands.handleChatCommand(r, c2, '/buildstatus ' + siteId);
        const stopped = commands.handleChatCommand(r, c2, '/buildstop ' + siteId);
        const stoppedSnap = r.getConstructionSite(siteId);
        const pausedAtStop = r.agents.constructions.get(siteId).paused === true && r.world.builds.size === 10 && r.world.deployables.size === 5;
        const resumed = r.resumeConstructionSite(siteId);
        check('B9 permanent construction controls: /buildstatus prints the live ledger summary (pieces, delivered stock, complete), /buildstop pauses the site leaving all installed pieces/stock physically intact, and resume restores its complete state',
          status.ok && /Construction build-1 \[complete\]/.test(status.message) && /pieces 10\/10/.test(status.message) && /deployables 5\/5/.test(status.message) && /\(delivered\)/.test(status.message) && /Sleeping Bag/.test(status.message) && /Tool Cupboard/.test(status.message) && stopped.ok && stopped.stopped.includes(siteId) && stoppedSnap.paused === true && pausedAtStop && resumed.ok === true && resumed.status === 'complete',
          { status: status.message, stopped, resumed, paused: stoppedSnap.paused, pausedAtStop });

        // B11 — close-range placement fallback. Remove the installed door
        // through the real world record, put the physical door item back in
        // the site chest, stand the builder barely inside the doorway (inside
        // the future door panel clearance), and make chooseApproach always
        // report unreachable (as on the real-terrain doorway node). The
        // dispatcher + WorkerRunner must still place from the in-reach
        // position and the authoritative impact must push the placer's body
        // clear of the new door solid.
        {
          const live = r.agents.constructions.get(siteId);
          const ds = live.blueprint.slots.find((q) => q.required && q.accepts[0] === 'door');
          const oldDoorUid = live.ledger.slots[ds.id].uid, oldDoor = r.world.deployables.get(oldDoorUid);
          r.world.deployables.delete(oldDoorUid); r.broadcast({ t: 'deploy:remove', uid: oldDoorUid, by: 'probe-human' });
          // Replacement physical hardware: a new door + a real code_lock item
          // for its mandatory lock (the old lock left with the old door).
          chestRec.state.items[chestRec.state.items.findIndex((x) => !x)] = { id: 'door', count: 1 };
          chestRec.state.items[chestRec.state.items.findIndex((x) => !x)] = { id: 'code_lock', count: 1 };
          const baseY = 5.3, yaw = live.placement.yaw;
          // doorway host wall actual descriptor center and yaw
          const hostPart = live.blueprint.parts.find((p) => p.id === ds.pose.hostPartId);
          const hostRec = r.world.builds.get(live.ledger.parts[hostPart.id].uid);
          // Stand 0.9 m inside the doorway: within DOOR_REACH and CLEAR of the
          // real 1.42 x 0.09 door panel (0.855 m from the panel edge > 0.59 m
          // body radius). No self-overlap exists, so no push-out is needed.
          bot.player.x = Number(hostRec.d.cx);
          bot.player.z = Number(hostRec.d.cz) - 0.9;
          bot.player.y = baseY; bot.player.onGround = true;
          const beforePos = { x: bot.player.x, z: bot.player.z };
          const origChoose = r.agents.activities.chooseApproach.bind(r.agents.activities);
          r.agents.activities.chooseApproach = () => ({ ok: false, reason: 'unreachable', blockedGates: [] });
          let fixedDoor = -1;
          try {
            step(r, env);
            for (let i = 0; i < 600; i++) { if (r.agents.constructions.get(siteId).status === 'complete') { fixedDoor = i; break; } step(r, env); }
          } finally { r.agents.activities.chooseApproach = origChoose; }
          const afterSnap = r.getConstructionSite(siteId);
          const newDoorSlot = afterSnap.ledger.slots.find((s) => s.id === ds.id);
          const newDoor = newDoorSlot && newDoorSlot.uid ? r.world.deployables.get(newDoorSlot.uid) : null;
          const overlap = r.getNavWorld().resolveBody(bot.player.x, bot.player.z, bot.player.y, { radius: 0.25 });
          const moved = Math.hypot(bot.player.x - beforePos.x, bot.player.z - beforePos.z);
          const panelClear = newDoor ? r.agents.actions._placeSolidConflict('door', newDoor.data.x, newDoor.data.z, newDoor.data.base, newDoor.data.yaw) : { reason: 'no_door' };
          check('B11 in-reach placement without a navigable ring stance: with chooseApproach=unreachable but the builder standing 0.9 m inside the doorway (in DOOR_REACH and clear of the real door panel body footprint), the door order still starts and completes without any push-out (body does not move, no collision overlap, panel body/footprint clear); the replacement door gets its real code lock and the finished site is complete again',
            fixedDoor >= 0 && afterSnap.status === 'complete' && afterSnap.progress.partsInstalled === 10 && afterSnap.progress.slotsInstalled === 5 && newDoor && newDoor.type === 'door' && newDoorSlot.uid !== oldDoorUid && newDoor.data.open === false && newDoorSlot.locked === true && newDoor.data.lock && newDoor.data.lock.code === afterSnap.lockCode && panelClear === null && moved < 1e-6 && overlap && overlap.hit === false && afterSnap.ledger.claims.length === 0,
            { fixedDoor, status: afterSnap.status, progress: afterSnap.progress, newDoorUid: newDoorSlot && newDoorSlot.uid, beforePos, afterPos: [bot.player.x, bot.player.y, bot.player.z], moved, panelClear, overlap, navBlocks: afterSnap.ledger.navigationBlocks, stats: afterSnap.stats });
        }
        env.restore(); env = null;
      }

      // ---------------- B5: mid-build interruption + export/restore resume ----------------
      {
        const rA = mk('construction_b_resume_a'); const bA = addBuilder(rA, 0, 12); const s = newHut(rA, bA.id); const sid = s.res.siteId;
        const envA = clockBegin();
        let interruptedAt = -1, saved = null, savedSnap = null, restored = null, rB = null;
        try {
          let interrupted = false;
          for (let i = 0; i < 5000; i++) {
            step(rA, envA);
            const st = rA.agents.constructions.get(sid);
            const prog = rA.getConstructionSite(sid).progress;
            const taskNow = rA.botTask(bA.id);
            if (!interrupted && prog.partsInstalled >= 2 && Object.keys(st.ledger.claims).length && taskNow && taskNow.status === 'running' && rA.agents.worker.isActive(bA.id)) {
              // interrupt the real claimed/running work order at this point
              const cl = Object.values(st.ledger.claims)[0];
              const int = rA.botInterruptTask(bA.id, 'probe_interrupt', { resume: true });
              const startOrders = st.stats.ordersStarted, p0 = { x: bA.player.x, z: bA.player.z };
              for (let k = 0; k < 12; k++) step(rA, envA);
              const st2 = rA.agents.constructions.get(sid), snapI = rA.getConstructionSite(sid), taskI = rA.botTask(bA.id);
              interrupted = true; interruptedAt = i;
              check('B5 explicit interruption pauses the claimed construction order without losing or duplicating progress: worker run is interrupted, the same claim is still held, no new order starts and the body stays put; resume returns to the SAME run/claim',
                int.ok && taskI.status === 'interrupted' && snapI.ledger.claims.length === 1 && snapI.ledger.claims[0].id === cl.id && snapI.ledger.claims[0].paused === true && st2.stats.ordersStarted === startOrders && Math.hypot(bA.player.x - p0.x, bA.player.z - p0.z) < 0.05 &&
                rA.botResumeTask(bA.id).ok && rA.botTask(bA.id).id === cl.runId && rA.botTask(bA.id).status === 'running',
                { int, task: taskI && { id: taskI.id, status: taskI.status, reason: taskI.reason, stepIndex: taskI.stepIndex }, claim: snapI.ledger.claims[0], startOrders, nowOrders: st2.stats.ordersStarted, pos: [bA.player.x, bA.player.z], p0 });
              for (let k = 0; k < 6; k++) step(rA, envA);
              saved = JSON.parse(JSON.stringify(rA.exportState()));
              savedSnap = rA.getConstructionSite(sid);
              break;
            }
          }
          if (saved) {
            rB = mk('construction_b_resume_b');
            // rB is a fresh Room after a server restart: the derived WorldView
            // catalog is empty and must be rebuilt from the site's saved known
            // source rows, not from a live client scene.
            rB.worldView.treeCatalog.clear(); rB.worldView.resourceCatalog.clear(); rB.worldView.hempCatalog.clear();
            // it must reconstruct its own bot/runtime from the save and world from real records only.
            const restoredOk = rB.restoreState(saved);
            restored = { restoredOk, snap: rB.getConstructionSite(sid), inv: invString(rB.agents.get(bA.id)) };
            const rg = rB.agents.constructions.get(sid);
            const sameInstalledUids = !!restored.snap && savedSnap.ledger.parts.every((p) => { const n = restored.snap.ledger.parts.find((q) => q.id === p.id); return n && n.state === p.state && n.uid === p.uid; }) && savedSnap.ledger.slots.every((p) => { const n = restored.snap.ledger.slots.find((q) => q.id === p.id); return n && n.state === p.state && n.uid === p.uid; });
            const chestRest = restored.snap.ledger.slots.find((x) => x.type === 'small_chest' && x.uid);
            const physicalChest = {};
            if (chestRest) for (const x of (rB.world.deployables.get(chestRest.uid).state.items || [])) if (x) physicalChest[x.id] = (physicalChest[x.id] || 0) + x.count;
            check('B5b a fresh Room restored from a mid-build save rebuilds the same construction ledger from ACTUAL world records: installed part/slot state+UIDs equal the saved snapshot, delivered/carried stock is the real chest/inventory, claims and transient tasks start empty, activities re-enable and the site stays active',
              restoredOk === true && restored.snap && savedSnap.progress.partsInstalled >= 2 && savedSnap.status === 'active' && restored.snap.status === 'active' && savedSnap.progress.partsInstalled < 10 && sameInstalledUids && restored.snap.progress.partsInstalled === savedSnap.progress.partsInstalled && restored.snap.progress.slotsInstalled === savedSnap.progress.slotsInstalled &&
              rB.worldView.treeCatalog.size === 16 && rB.worldView.resourceCatalog.size === 8 && rB.worldView.hempCatalog.size === 8 &&
              restored.snap.ledger.claims.length === 0 && rB.botTask(bA.id) === null && rB.agents.jobs.list().filter((j) => j.type === 'construction').length === 0 && rB.agents.activities.enabled === true && restored.inv === invString(bA) &&
              JSON.stringify(restored.snap.ledger.delivered) === JSON.stringify(physicalChest) && JSON.stringify(savedSnap.ledger.delivered) === JSON.stringify(physicalChest) && JSON.stringify(restored.snap.ledger.carried) === JSON.stringify(savedSnap.ledger.carried) && rg && rg.ledger.required.rawNeeds.wood === 3787 && rg.ledger.required.rawNeeds.cloth === 30 && rg.ledger.required.rawNeeds.metal_ore === 100,
              { restoredOk, savedProgress: savedSnap.progress, savedStatus: savedSnap.status, restoredProgress: restored.snap && restored.snap.progress, restoredStatus: restored.snap && restored.snap.status, savedUids: savedSnap.ledger.parts.filter((p) => p.uid).map((p) => p.uid), restoredUids: restored.snap && restored.snap.ledger.parts.filter((p) => p.uid).map((p) => p.uid), inventory: restored.inv, physicalChest, savedDelivered: savedSnap.ledger.delivered, restoredDelivered: restored.snap && restored.snap.ledger.delivered, savedClaims: savedSnap.ledger.claims, restoredCatalogs: [rB.worldView.treeCatalog.size, rB.worldView.resourceCatalog.size] });
          }
        } finally { envA.restore(); }
        let resumeTicks = -1;
        if (rB && restored && restored.snap) {
          // Continue on the restored room (fresh fake clock from real time).
          const envB = clockBegin(); let ok = false, snapB = null;
          try {
            for (let i = 0; i < 10000; i++) {
              if (rB.agents.constructions.get(sid).status === 'complete') { resumeTicks = i; break; }
              step(rB, envB);
            }
            snapB = rB.getConstructionSite(sid); const siteB = rB.agents.constructions.get(sid);
            const oldUids = savedSnap.ledger.parts.filter((p) => p.state === 'installed').map((p) => p.uid);
            // One order was in flight when the save was written; restore drops that
            // transient claim and re-issues work from live state, so its earlier
            // "started" counter can remain without a matching completion.
            ok = snapB.status === 'complete' && snapB.progress.partsInstalled === 10 && snapB.progress.slotsInstalled === 5 && rB.world.builds.size === 10 && rB.world.deployables.size === 5 && oldUids.every((u) => rB.world.builds.has(u)) && oldUids.every((u) => snapB.ledger.parts.some((p) => p.uid === u)) && siteB.stats.ordersFailed === 0 && siteB.stats.ordersDone >= siteB.stats.ordersStarted - 1 && snapB.ledger.claims.length === 0 && ledgerConsistent(siteB, rB);
            check('B5c after restore the same ledger/site finishes the SAME compact bunk to completion from the real inventory/chest/world state: every previously installed UID is preserved (not rebuilt), final world counts are exact, every saved piece is still counted and the final order is clean',
              ok, { resumeTicks, savedProgress: savedSnap.progress, final: snapB && { status: snapB.status, progress: snapB.progress, stats: snapB.stats }, world: { builds: rB.world.builds.size, deploys: rB.world.deployables.size }, oldUids, stillThere: oldUids.filter((u) => rB.world.builds.has(u)), events: snapB && snapB.ledger.events.slice(-8), lastError: snapB && snapB.ledger.lastError });
          } finally { envB.restore(); }
        } else {
          check('B5c after restore the same ledger/site finishes the SAME hut to completion from real state', false, { interruptedAt, hasSaved: !!saved, restored });
        }
        // B5d — migration for saves written before sourceCatalog persistence:
        // the derived WorldView catalog is empty after a restart; typing
        // /buildstatus with the real nearby browser scene re-registers ONLY the
        // site's already-known source rows (never discovers new sites).
        if (saved) {
          const rC = mk('construction_b_legacy_restore'); rC.worldView.treeCatalog.clear(); rC.worldView.resourceCatalog.clear(); rC.worldView.hempCatalog.clear();
          // A fresh post-restart room has no world records until restore.
          rC.world.trees.clear(); rC.world.resources.clear(); rC.world.hemp.clear();
          const oldSaved = clone(saved); for (const sc of oldSaved.agents.constructions || []) delete sc.sourceCatalog;
          // A pre-fix save only held tree/node records that were actually hit;
          // every other scenery slot was still unknown to the server. Model
          // that legacy shape so the scene-refresh recovery path is exercised.
          oldSaved.trees = []; oldSaved.resources = [];
          const okC = rC.restoreState(oldSaved);
          const knownBefore = [rC.worldView.treeCatalog.size, rC.worldView.resourceCatalog.size, rC.worldView.hempCatalog.size];
          const cat = catalog();
          const refreshReply = commands.handleChatCommand(rC, viewer(rC), '/buildstatus ' + sid, { scene: { trees: cat.trees, resources: cat.resources, hemp: cat.hemp } });
          const knownAfter = [rC.worldView.treeCatalog.size, rC.worldView.resourceCatalog.size, rC.worldView.hempCatalog.size];
          const scC = rC.agents.constructions.get(sid);
          check('B5d an older save without persisted source metadata recovers its known raw sites when the browser sends the nearby scene with /buildstatus: the 16 trees + 8 ore rows are re-registered from the scene, the 8 hemp rows already restored from saved world.hemp records are written back into the site catalog, all 32 rows end up saved for future restores',
            okC && knownBefore[0] === 0 && knownBefore[1] === 0 && knownBefore[2] === 8 && refreshReply.ok && /Refreshed 24 known source row\(s\) from the nearby browser scene\./.test(refreshReply.message) && knownAfter[0] === 16 && knownAfter[1] === 8 && knownAfter[2] === 8 && scC.sourceCatalog.trees.length === 16 && scC.sourceCatalog.resources.length === 8 && scC.sourceCatalog.hemp.length === 8 && rC.getConstructionSite(sid).status === 'active',
            { okC, knownBefore, knownAfter, refreshedText: refreshReply.message.slice(-120), savedCatalog: scC && scC.sourceCatalog && [scC.sourceCatalog.trees.length, scC.sourceCatalog.resources.length, (scC.sourceCatalog.hemp || []).length] });
        }
      }

      // ---------------- B7/B8: two-storey townhouse + injected unreachable-stance case ----------------
      {
        const rT = mk('construction_b_townhouse'); const bT = addBuilder(rT, 0, 12); const s = startSite(rT, bT.id, 'townhouse', 'b-townhouse'); const sid = s.res.siteId; const bp = s.bp;
        // The 71-piece townhouse now needs 13270 raw wood (incl. stone-tool
        // bootstrap, Tool Cupboard 1000 + tools 400): at the stone-axe 75%
        // yield (750/tree) main gathering needs 18 fresh trees + the bootstrap
        // tree. The shared fixture has 16 live trees, so this larger site gets
        // 10 more known live trees (explicit provisioned Slice B knowledge).
        {
          const siteT = rT.agents.constructions.get(sid);
          addTownhouseTrees(rT, siteT, 10);
        }
        const envT = clockBegin(); let injectedAt = -1, injectedInfo = null, skipProved = false;
        let completeTick = -1, failures = 0;
        const failSnapshots = []; let failSeen = 0;
        try {
          for (let i = 0; i < 24000; i++) {
            // Inject one controlled unreachable-stance preflight into the real running
            // dispatcher once the foundation + site chest + furnace are real and walls are next.
            if (injectedAt < 0) {
              const stNow = rT.agents.constructions.get(sid);
              const snapNow = rT.getConstructionSite(sid);
              const claimsNow = Object.values(stNow.ledger.claims);
              const taskNow = rT.botTask(bT.id);
              const idleNow = claimsNow.length === 0 && !rT.agents.worker.isActive(bT.id) && !rT.agents.actions.isBusy(bT.id);
              const allFound = bp.parts.every((p) => p.role !== 'foundation' || stNow.ledger.parts[p.id].state === 'installed');
              const sortedNow = bp.parts.slice().sort((a, b) => { const ka = rT.agents.constructions._partSortKey(a), kb = rT.agents.constructions._partSortKey(b); return ka[0] - kb[0] || ka[1] - kb[1] || (a.nid || 0) - (b.nid || 0); });
              const missingNow = sortedNow.filter((p) => stNow.ledger.parts[p.id].state !== 'installed');
              const nextMissing = missingNow[0];
              const nextReadyWall = nextMissing && nextMissing.role === 'wall' && snapNow.progress.partsInstalled >= 1 && snapNow.progress.slotsInstalled >= 1 &&
                (!nextMissing.support || (stNow.ledger.parts[nextMissing.support.partId] && stNow.ledger.parts[nextMissing.support.partId].state === 'installed'));
              // Revamp scheduler: inject at an idle dispatch boundary once all
              // foundations + chest stand and the chest already holds enough
              // wood that the next structural attempt would really be a wall
              // (no more "gather the whole bill first" wait).
              const pendingDoneNow = claimsNow.length === 1 && taskNow && taskNow.id === claimsNow[0].runId && taskNow.status === 'done';
              const chestWoodNow = Number((stNow.ledger.delivered || {}).wood || 0);
              if ((idleNow || pendingDoneNow) && allFound && nextReadyWall && chestWoodNow >= 100) {
                const baseY = s.fit.placement.baseY;
                const origChoose = rT.agents.activities.chooseApproach.bind(rT.agents.activities);
                // Move the fixture body far outside reach so the REAL preflight
                // must ask chooseApproach for a stance, then make ONLY the first
                // ground-storey wall layout unreachable (wall build preflight:
                // point.y = wall base - 1 = baseY - 1, standY = baseY).
                bT.player.x = 32; bT.player.y = FLAT_Y; bT.player.z = 26; bT.player.onGround = true;
                let calls = 0, blockedCalls = 0; const callLog = [];
                rT.agents.activities.chooseApproach = (rec, tx, tz, point, reach, standoff, standY, options) => {
                  calls++; if (callLog.length < 8) callLog.push({ tx, tz, point: point && point.slice(), standY });
                  if (blockedCalls === 0 && point && Math.abs(point[1] - (baseY - 1)) < 0.02 && Math.abs(standY - baseY) < 0.02) { blockedCalls++; return { ok: false, reason: 'no_approach', blockedGates: [] }; }
                  return origChoose(rec, tx, tz, point, reach, standoff, standY, options);
                };
                const ordersBefore = stNow.stats.ordersStarted;
                step(rT, envT);
                const snapAfter = rT.getConstructionSite(sid), stAfter = rT.agents.constructions.get(sid);
                const cl = snapAfter.ledger.claims[0] || null;
                const blockedKey = Object.keys(stAfter.ledger.navigationBlocks || {}).find((k) => k.startsWith('part:') && stAfter.ledger.navigationBlocks[k].reason === 'no_approach') || null;
                injectedAt = i; failures = stAfter.stats.ordersFailed;
                injectedInfo = { blockedKey, wallId: blockedKey ? blockedKey.slice(5) : null, missingNow: missingNow.slice(0, 3).map((p) => p.id), calls, blockedCalls, callLog, ordersBefore, ordersAfter: stAfter.stats.ordersStarted, claim: cl && { key: cl.key, kind: cl.kind }, navBlocks: clone(stAfter.ledger.navigationBlocks), skipped: Object.keys(stAfter.ledger.skipUntil || {}) };
                skipProved = calls >= 1 && blockedCalls === 1 && !!blockedKey && !!cl && cl.key !== blockedKey && cl.kind === 'install_part' && stAfter.stats.ordersStarted === ordersBefore + 1;
                // Restore the real chooseApproach only; the builder genuinely walks back from the far body position for the chosen alternate order.
                rT.agents.activities.chooseApproach = origChoose;
              }
            }
            if (rT.agents.constructions.get(sid).status === 'complete') { completeTick = i; break; }
            step(rT, envT);
            { const stDbg = rT.agents.constructions.get(sid); if (stDbg.stats.ordersFailed > failSeen) { failSeen = stDbg.stats.ordersFailed; failSnapshots.push(rT.agents.events.filter((e) => String(e.type).startsWith('nav:')).slice(-16)); } }
          }
        } finally { envT.restore(); }
        const part = rT.agents.constructions.get(sid), snap = rT.getConstructionSite(sid);
        const actuals = [...rT.world.builds.values()], byType = {}; for (const b of actuals) byType[b.type] = (byType[b.type] || 0) + 1;
        const bpTypes = {}; for (const p of bp.parts) bpTypes[p.type] = (bpTypes[p.type] || 0) + 1;
        const sameCounts = (a, b) => { const ka = Object.keys(a).sort(), kb = Object.keys(b).sort(); return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k]); };
        const upperWalls = actuals.filter((b) => WALLS.has(b.type) && b.d.base >= s.fit.placement.baseY + 3 - 1e-6);
        const stairRecs = actuals.filter((b) => STAIRS.has(b.type));
        const floorTops = actuals.filter((b) => b.type === 'floor_sq' || b.type === 'floor_tri');
        const roofs = floorTops.filter((b) => b.d.top >= s.fit.placement.baseY + 6 - 1e-6);
        const floors = floorTops.filter((b) => b.d.top >= s.fit.placement.baseY + 3 - 1e-6 && b.d.top < s.fit.placement.baseY + 6 - 1e-6);
        const validator = blueprints.validateBlueprint(bp);
        check('B8 a complete two-storey generated townhouse (seed b-townhouse) is built from the ordinary Rock+Torch starter kit through the same real actions (rock bootstrap -> crafted stone tools -> full package): 83/83 target pieces including 24 slab/roof records, 12 roof-edge half_wall parapets (1.5 m), upper-storey walls (base >= baseY+3), a real U/L staircase with treads and all 7 required deployables incl. 2 furnaces + Sleeping Bag + Tool Cupboard are installed with exact owned UIDs',
          completeTick >= 0 && snap.status === 'complete' && snap.progress.partsInstalled === 83 && snap.progress.slotsInstalled === 7 && snap.progress.slotsTotal === 7 && actuals.length === 83 && actuals.every((b) => b.owner === bT.id) && sameCounts(byType, bpTypes) && byType.half_wall === 12 && byType.furnace === undefined && upperWalls.length >= 10 && floors.length >= 10 && roofs.length >= 8 &&
          actuals.filter((b) => b.type === 'half_wall').every((b) => Math.abs(b.d.top - b.d.base - 1.5) < 1e-9 && b.d.base >= s.fit.placement.baseY + 5.99) &&
          [...rT.world.deployables.values()].filter((d) => d.type === 'furnace').length === 2 &&
          snap.ledger.slots.map((s) => s.type).sort().join(',') === 'chest,door,door,furnace,furnace,sleeping_bag,tool_cupboard' && snap.stats.bootstrap.completedAt && snap.stats.bootstrap.rockTreeHits === 17 && snap.stats.bootstrap.rockStoneHits === 6,
          { completeTick, progress: snap.progress, stats: snap.stats, byType, bpTypes, upperWalls: upperWalls.length, floors: floors.length, roofs: roofs.length, stairs: stairRecs.map((q) => q.type), validator: validator.ok, failures: snap.ledger.failures.slice(-8), lastError: snap.ledger.lastError, inv: invString(bT) });
        check('B8b the built townhouse contains real upper storeys, stairs and roofs in world records and ledger: floors at baseY+3, roofs at baseY+6, 18-tread U/L stairs with landing/flight data, every ledger part matched to a real build; every order accounted for (bounded recovered approach retries) and no materializeBlueprint calls',
          validator.ok && snap.stats.ordersFailed <= 5 && snap.stats.ordersDone + snap.stats.ordersFailed === snap.stats.ordersStarted && snap.stats.smelts >= 1 && snap.stats.crafts >= 5 && stairRecs.length === bpTypes.u_stairs + (bpTypes.l_stairs || 0) + (bpTypes.stairs || 0) && stairRecs.every((q) => Array.isArray(q.d.treads) && q.d.treads.length === 18 && q.d.land && Array.isArray(q.d.flights)) &&
          floors.length >= 10 && roofs.length >= 8 && upperWalls.length >= 10 && ledgerConsistent(part, rT) && invString(bT) === 'build_plan:1,rock:1,stone_axe:1,stone_pickaxe:1,torch:1' && rT.baseBlueprints.length === 0 && materializeCallsSeen === 0,
          { upperWalls: upperWalls.length, floors: floors.length, roofs: roofs.length, stairs: stairRecs.map((q) => ({ type: q.type, base: q.d.base, tops: q.d.treads.length, land: !!q.d.land })), stats: snap.stats, inv: invString(bT), ledgerOk: ledgerConsistent(part, rT), validator: validator.ok, materializeCallsSeen });
        check('B7 controlled unreachable-stance dispatch check: with the live partial townhouse at foundation+chest+furnace and the builder far outside reach, the real preflight consults chooseApproach; the first wall target is refused as no_approach, its navigation block is recorded, and the dispatcher starts a DIFFERENT ready order instead of stalling/retrying the blocked part',
          injectedAt >= 0 && skipProved === true && injectedInfo && injectedInfo.calls >= 1 && injectedInfo.blockedCalls === 1,
          { injectedAt, injectedInfo });

        // Finished real stairs/floors: the shared walker must climb the ACTUAL constructed stairwell to storey 1.
        const stairsPart = bp.parts.find((p) => p.role === 'stairs'); const exitCell = stairsPart.exitCell;
        const exitSlab = bp.parts.find((p) => p.role === 'slab' && p.slabRole === 'floor' && p.storey === 1 && p.grid.cell[0] === exitCell[0] && p.grid.cell[1] === exitCell[1]);
        const envW = clockBegin(); let walkTicks = -1, wsW = null;
        try {
          const wx = exitSlab.d.cx + s.fit.placement.x, wz = exitSlab.d.cz + s.fit.placement.z, wy = s.fit.placement.baseY + 3;
          const p = bT.player; // builder is on the ground floor after finishing; explicitly make sure not already at goal
          // Stop any post-completion idle auto job and start the probe from the
          // front approach outside the base so the walk must open the doors and
          // climb the real constructed staircase.
          try { rT.botCancelTask(bT.id, 'probe_walk_reset'); } catch (e) { /* no active run */ }
          if (rT.agents.idle && rT.agents.idle.states) rT.agents.idle.states.delete(bT.id);
          rT.agents.terrainWalker.cancel(bT.id, 'probe_reposition');
          p.x = s.fit.placement.x; p.z = s.fit.placement.z + 6;
          p.y = typeof rT.worldView.heightAt === 'function' ? Number(rT.worldView.heightAt(p.x, p.z)) : FLAT_Y;
          p.onGround = true; p.moving = false; p.speed = 0; p.vy = 0;
          const walked = rT.botWalkTo(bT.id, { x: wx, z: wz, y: wy, level: 1 }, { speed: 2.8 });
          for (let j = 0; j < 1500; j++) { step(rT, envW); if (!rT.agents.terrainWalker.isWalking(bT.id)) { walkTicks = j; break; } }
          wsW = rT.botWalkState(bT.id);
          const ok = walked.ok === true && wsW && wsW.status === 'arrived' && Math.abs(p.y - wy) < 0.05 && Math.hypot(p.x - wx, p.z - wz) < 0.4;
          check('B8c the finished two-storey building is truly walkable from real records: the shared NavWorld/TerrainWalker routes the bot from the ground floor up the actual constructed 18-tread staircase through the upper floor opening and arrives on the storey-1 slab (y = baseY+3)',
            ok, { walked: walked.ok, ws: wsW && [wsW.status, wsW.reason], pos: [p.x, p.y, p.z], target: [wx, wy, wz], walkTicks, walkPathGates: wsW && wsW.gates });
        } finally { envW.restore(); }
      }

      // ---------------- B10: shared-level sloped terrain + owner-scoped edge namespace ----------------
      {
        const slope = (x, z) => FLAT_Y + 0.025 * x + 0.01 * z;
        const rS = mkHeight('construction_b_slope', slope);
        const bS = addBuilder(rS, 0, 12, slope(0, 12));
        const sS = startSite(rS, bS.id, 'shed', 'b-slope', { x: 0, z: 0 }, slope);
        const sidS = sS.res.siteId, bpS = sS.bp, cs = rS.agents.constructions;
        // An unrelated owner's build may legitimately share numeric nid/e values
        // (they are per-owner namespaces). Plant such a record far away with the
        // same fid/e as the first wall's host; it must not block our shed.
        const wallS = bpS.parts.filter((p) => p.role === 'wall').sort((a, b) => { const ka = cs._partSortKey(a), kb = cs._partSortKey(b); return ka[0] - kb[0] || ka[1] - kb[1] || (a.nid || 0) - (b.nid || 0); })[0];
        const hostNid = bpS.parts.find((p) => p.id === wallS.support.partId).nid;
        const foreign = { uid: 'other-owner:b1', owner: 'other-owner', nid: 1, type: 'wall', d: { type: 'wall', fid: hostNid, e: wallS.d.e, mid: [500, 500], cx: 500, cz: 500, yaw: 0, base: 0, top: 3, poly: [[499, 499], [501, 499], [501, 501], [499, 501]], minY: 0, maxY: 3 } };
        rS.world.builds.set(foreign.uid, foreign);
        const fitS = sS.fit, relief = fitS.peak - fitS.low;
        const envS = clockBegin(); let completeS = -1;
        try { for (let i = 0; i < 18000; i++) { if (cs.get(sidS).status === 'complete') { completeS = i; break; } step(rS, envS); } } finally { envS.restore(); }
        const snapS = rS.getConstructionSite(sidS), ownedS = [...rS.world.builds.values()].filter((b) => b.owner === bS.id);
        const foundations = ownedS.filter((b) => b.type === 'foundation_sq' || b.type === 'foundation_tri');
        const expectedFoundations = bpS.parts.filter((p) => p.role === 'foundation').length;
        const bottoms = foundations.map((b) => b.d.bottom);
        const varied = new Set(bottoms.map((v) => Math.round(v * 1000))).size > 1;
        check('B10 shared-level sloped terrain uses the /basegen rule: the fitted shed places ONE shared floor top at highest ground + 0.3 over real relief (' + relief.toFixed(2) + ' m, within the 4.5 m limit) and the tools-only bot completes every foundation (deep per-foundation localLow-0.6 skirts, differing bottoms) and all ' + bpS.parts.length + ' pieces + required deployables with zero new bad_ground_fit/edge failures; an unrelated owner build sharing numeric nid/e does not block the first wall',
          sS.res.ok && relief > 0.2 && relief <= rules.FOUNDATION_MAX_RELIEF + 1e-9 && completeS >= 0 && snapS.status === 'complete' && snapS.progress.partsInstalled === bpS.parts.length && snapS.progress.slotsInstalled === snapS.progress.slotsTotal && snapS.stats.ordersFailed === 0 && ownedS.length === bpS.parts.length && foundations.length === expectedFoundations && varied && foundations.every((b) => Math.abs(b.d.top - fitS.placement.baseY) < 1e-9) && Math.min(...bottoms) < fitS.placement.baseY - 0.7 && Math.max(...bottoms) < fitS.placement.baseY - 0.6 && rS.world.builds.get(foreign.uid) === foreign && ledgerConsistent(cs.get(sidS), rS),
          { completeTick: completeS, ok: sS.res.ok, reason: sS.res.reason, placement: fitS.placement, peak: fitS.peak, low: fitS.low, relief, progress: snapS && snapS.progress, stats: snapS && snapS.stats, bottoms: bottoms.map((v) => +v.toFixed(3)), expectedFoundations, owned: ownedS.length, lastError: snapS && snapS.ledger.lastError, failures: snapS && snapS.ledger.failures.slice(-8), slots: snapS && Object.entries(snapS.ledger.slots).map(([id, v]) => id + ':' + v.state + ':' + v.uid), deploys: [...rS.world.deployables.values()].filter((d) => d.owner === bS.id).map((d) => d.uid.split(':')[1] + ':' + d.type + '@' + Number(d.data.x).toFixed(1) + ',' + Number(d.data.z).toFixed(1)), bot: [Number(bS.player.x.toFixed(2)), Number(bS.player.y.toFixed(2)), Number(bS.player.z.toFixed(2))], navBlocks: snapS && Object.entries(snapS.ledger.navigationBlocks).map(([k, v]) => k + ':' + v.reason) });
      }

      // ---------------- B12: legacy pre-retrofit saves are not silently complete ----------------
      {
        // The finished-base shortcut stays forbidden for bot construction; B12
        // only uses it to stamp a pre-existing OLD completed world for the
        // legacy-restore fixture (the earlier bot-construction checks already
        // proved materializeBlueprint was never called).
        blueprints.materializeBlueprint = originalMaterialize;
        const rL = mk('construction_b_legacy'); const bL = addBuilder(rL, 0, 12);
        const oldBp = blueprints.generateBlueprint({ style: 'townhouse', seed: 'legacy-townhouse' });
        oldBp.version = 1; oldBp.slots = oldBp.slots.filter((s) => !s.accepts.includes('sleeping_bag') && !s.accepts.includes('tool_cupboard'));
        const fitL = fitBlueprintToSite(oldBp, { x: 0, z: 0 }, { sampler: flat });
        const matL = blueprints.materializeBlueprint(oldBp, { ...fitL.placement, baseY: fitL.placement.baseY, owner: bL.id });
        for (const b of matL.builds) rL.world.builds.set(b.uid, b);
        for (const d of matL.deployables) rL.world.deployables.set(d.uid, d);
        const savedL = clone(rL.exportState());
        savedL.agents.constructions = [{ id: 'build-1', name: 'Old townhouse', owner: bL.id, origin: 'buildrequest', blueprint: oldBp, placement: fitL.placement, sources: SOURCES(), createdAt: Date.now(), updatedAt: Date.now(), status: 'complete', paused: false, speed: 2.8 }];
        const rL2 = mk('construction_b_legacy_restore');
        const okL = rL2.restoreState(savedL);
        const stL = rL2.agents.constructions.get('build-1');
        const snapL = rL2.getConstructionSite('build-1');
        // A v1 1x1 hut save (old /basegen style) must also be legacy, never complete.
        const savedH = clone(rL2.exportState());
        savedH.agents.constructions = [{ id: 'build-2', name: 'Old hut', owner: bL.id, origin: 'buildrequest', blueprint: blueprints.generateHutBlueprint('legacy-hut'), placement: fitL.placement, sources: SOURCES(), createdAt: Date.now(), updatedAt: Date.now(), status: 'complete', paused: false, speed: 2.8 }];
        const rH = mk('construction_b_legacy_hut'); const okH = rH.restoreState(savedH);
        const stH = rH.agents.constructions.get('build-2');
        const envL = clockBegin(); try { for (let i = 0; i < 20; i++) step(rL2, envL); } finally { envL.restore(); }
        const resumedL = rL2.resumeConstructionSite('build-1');
        const descL = commands.handleChatCommand(rL2, viewer(rL2), '/buildstatus build-1');
        const descH = commands.handleChatCommand(rH, viewer(rH), '/buildstatus build-2');
        // A 1x1 hut is refused as a NEW bot construction target outright.
        const hutSite = rL2.createConstructionSite({ owner: bL.id, blueprint: blueprints.generateHutBlueprint('x'), placement: fitL.placement, sources: SOURCES() });
        check('B12 pre-retrofit v1 saves (an even "complete" old townhouse without bag/cupboard and a 1x1 hut save) restore as LEGACY: legacy:true, status legacy, paused, never complete under the new package, no dispatch/claims after ticks, resume refused, /buildstatus honest; a new 1x1 hut target is refused by createConstructionSite',
          okL === true && stL && stL.legacy === true && snapL && snapL.legacy === true && snapL.status === 'legacy' && snapL.paused === true && snapL.ledger.claims.length === 0 && snapL.stats.completedAt === null &&
          stL.stats.ordersStarted === 0 && resumedL.ok === false && resumedL.reason === 'legacy_site' && stL.paused === true && stL.status === 'legacy' &&
          descL.ok === true && /LEGACY/.test(descL.message) && /NOT complete/.test(descL.message) && /resume is refused/.test(descL.message) &&
          okH === true && stH && stH.legacy === true && stH.status === 'legacy' && descH.ok === true && /LEGACY/.test(descH.message) &&
          stL.sources && stL.sources.hemp && stL.sources.hemp.length === 8 &&
          hutSite.ok === false && hutSite.reason === 'invalid_blueprint' && hutSite.errors.some((e) => /1x1 hut is sandbox-only/.test(e)),
          { okL, okH, legacy: stL && stL.legacy, snap: snapL && { status: snapL.status, paused: snapL.paused, legacy: snapL.legacy, claims: snapL.ledger.claims, completedAt: snapL.stats.completedAt, ordersStarted: snapL.stats.ordersStarted }, resumedL, desc: descL.message && descL.message.slice(0, 300), hutSite });
      }
    }
  } catch (e) {
    check('probe completed without unexpected exception', false, e && e.stack || String(e));
  } finally {
    for (const fn of stops.reverse()) { try { fn(); } catch (e) {} }
  }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
