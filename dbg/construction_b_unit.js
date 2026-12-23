'use strict';
// Slice B focused probe — a generated blueprint becomes real pieces through
// real bot work. Deterministic flat-terrain fixture with known/provisioned raw
// sites (Slice B allowance; NOT organic discovery).
//
// B1 shared rules + production plan can actually make doors/chests.
// B2 tools-only builder + freshly created site: no base/deployable/material is stocked.
// B3 a generated hut is gathered/crafted/smelted/hauled/built to completion by one bot
//    holding only an axe and pickaxe (monkey-patched materializeBlueprint proves the shortcut is never used).
// B4 the completed real hut is navigable (closed door opened by the shared walker, body on the foundation top).
// B5 a mid-build interruption and a full Room export/restore resume the same ledger from real world UIDs.
// B6 a human removing an installed piece / chest stock reopens work from the live ledger.
// B7 a partial-build unreachable part is deferred and a different order proceeds (injected stance failure);
//    real chooseApproach/stances are used for the two-storey townhouse.
// B8 a two-storey townhouse (71 pieces incl. floors, upper walls, U stairs, roof; 5 required deployables)
//    completes from tools only, and the finished real stairs/floors are walkable to storey 1.
// B9 permanent /buildstatus and /buildstop controls stop and resume the work honestly.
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
  return { resources, trees };
}
function mk(name) {
  const r = new Room(name); clearInterval(r.timer); r._msgCounts = {};
  r.broadcast = (m) => { if (m && m.t) r._msgCounts[m.t] = (r._msgCounts[m.t] || 0) + 1; };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  const cat = catalog();
  r.enableWorldView({ heightAt: flat, resources: cat.resources, trees: cat.trees });
  return r;
}
function mkHeight(name, heightAt) {
  const r = new Room(name); clearInterval(r.timer); r._msgCounts = {};
  r.broadcast = (m) => { if (m && m.t) r._msgCounts[m.t] = (r._msgCounts[m.t] || 0) + 1; };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt });
  const c = catalog();
  r.enableWorldView({ heightAt, resources: c.resources.map((x) => ({ ...x, y: heightAt(x.x, x.z) })), trees: c.trees.map((t) => ({ ...t, y: heightAt(t.x, t.z) })) });
  return r;
}
const SOURCES = () => { const c = catalog(); return { trees: c.trees.map((t) => t.index), resources: c.resources.map((x) => x.id) }; };
let botSeq = 0;
function addBuilder(r, x = 0, z = 12, y = FLAT_Y) {
  const id = 'builder' + (++botSeq);
  const bot = r.spawnBot({ id, name: 'Builder', teamId: 'blue', position: [x, y, z], yaw: 0, loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] } });
  return bot ? r.agents.get(bot.id) : null;
}
let viewerSeq = 0;
function viewer(r) {
  const id = 'bpview' + String(++viewerSeq).padStart(4, '0');
  const c = { id, name: 'Construction Tester', color: '#4f8fc0', guestId: id, guestName: 'Construction Tester', guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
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
function newHut(r, id) { return startSite(r, id, 'hut', 'b-hut'); }

(async () => {
  const stops = [];
  try {
    // ---------------- B1: shared rules + production planning ----------------
    {
      const recipe = (id) => rules.CRAFT_RECIPES.find((x) => x.id === id);
      const plan = new ProductionPlanner({ stock: {} }).plan({ door: 1, chest: 1, small_chest: 1 });
      const kinds = plan.operations.map((o) => o.kind + ':' + o.output);
      check('B1 shared manifest + recipes: Wood Door 300 wood, chest 250, small chest 100; every structural piece has a tier-based Wood cost; the existing recipe planner expands those deployables with no production gap',
        recipe('door') && recipe('door').cost.wood === 300 && recipe('door').cost.metal === undefined && recipe('chest').cost.wood === 250 && recipe('small_chest').cost.wood === 100 &&
        P.buildCost('foundation_sq', 'wood').wood === 200 && P.buildCost('wall', 'wood').wood === 200 && P.buildCost('floor_sq', 'wood').wood === 100 && P.buildCost('floor_tri', 'wood').wood === 50 && P.buildCost('u_stairs', 'wood').wood === 100 &&
        plan.ok === true && kinds.includes('craft:door') && kinds.includes('craft:chest') && kinds.includes('craft:small_chest') && plan.gaps.length === 0 && plan.rawNeeds.wood === 300 + 250 + 100 && plan.rawNeeds.metal_ore === undefined,
        { kinds, raw: plan.rawNeeds, gaps: plan.gaps });

      const hut = blueprints.generateBlueprint({ style: 'hut', seed: 'b-hut' });
      const d = blueprintDemand(hut), v = blueprints.validateBlueprint(hut);
      const ops = d.operations.map((o) => o.kind + ':' + (o.output || o.input));
      check('B1b the hut BOM is compiled through ProductionPlanner from the shared tier table: wood 1520 / stone 200 raw demand (no smelt); plan includes crafted plan, door, small chest and furnace (valid target first)',
        v.ok && d.ok && d.rawNeeds.wood === 1520 && d.rawNeeds.stone === 200 && d.rawNeeds.metal_ore === undefined && ops.includes('craft:build_plan') && !ops.includes('smelt:metal') && ops.includes('craft:door') && ops.includes('craft:small_chest') && ops.includes('craft:furnace'),
        { raw: d.rawNeeds, ops, gaps: d.gaps, valid: v.ok });

      const src = fs.readFileSync(path.join(__dirname, '../server/agents/construction.js'), 'utf8') + fs.readFileSync(path.join(__dirname, '../server/agents/actions.js'), 'utf8');
      const materializeCalls = (src.match(/materializeBlueprint\s*\(/g) || []).length;
      check('B1c the construction path never calls the finished-base shortcut materializeBlueprint or /basegen (pure target helpers only)', materializeCalls === 0 && !/basegenCommand/.test(src), { materializeCalls });

      const originalMaterialize = blueprints.materializeBlueprint; let materializeCallsSeen = 0;
      blueprints.materializeBlueprint = function forbidden() { materializeCallsSeen++; throw new Error('materializeBlueprint must not be used for bot construction'); };
      stops.push(() => { blueprints.materializeBlueprint = originalMaterialize; });

      // ---------------- B2: tools-only start, permanent Slice B commands -------
      let r, env, bot, started, siteId;
      {
        r = mk('construction_b_hut'); const c = viewer(r);
        const h = commands.handleChatCommand(r, c, '/buildrequest help');
        const allHelp = commands.handleChatCommand(r, c, '/help');
        const retired = commands.handleChatCommand(r, c, '/builddemo help');
        check('B2 Slice B has one permanent construction flow with no temporary commands: /buildrequest help describes existing-bot assignment and never spawning/materialising; /help lists request/status/stop and not builddemo; /builddemo is unknown; bad /buildstatus is refused',
          h.ok && h.help && /\/buildrequest/.test(h.message) && /never spawns/i.test(h.message) && /never.*materialis/i.test(h.message) && /axe and pickaxe/.test(h.message) && /\/buildstatus/.test(h.message) && /\/buildstop/.test(h.message) && !/TEMPORARY|builddemo/i.test(h.message) &&
          allHelp.ok && /\/buildrequest/.test(allHelp.message) && /\/buildstatus/.test(allHelp.message) && /\/buildstop/.test(allHelp.message) && !/\/builddemo|\/actdemo|TEMPORARY Slice B/.test(allHelp.message) &&
          retired.ok === false && /Unknown command/.test(retired.message || '') && commands.handleChatCommand(r, c, '/buildstatus no-such-site').ok === false,
          { h, allHelp: allHelp.message && allHelp.message.slice(0, 800), retired });

        bot = addBuilder(r, 0, 12); const s = newHut(r, bot.id); started = s.res; siteId = started.siteId;
        const snap0 = started.snapshot;
        check('B2b a tools-only builder claims a freshly generated valid blueprint target: inventory is exactly axe + pickaxe, zero builds/deployables/blueprints exist, every target part/slot is only planned, no item is stocked and no materials are in the ledger',
          started.ok && invString(bot) === 'axe:1,pickaxe:1' && r.world.builds.size === 0 && r.world.deployables.size === 0 && r.baseBlueprints.length === 0 && r.agents.activities.enabled === true && r.agents.navigation === null &&
          snap0.status === 'active' && snap0.progress.partsInstalled === 0 && snap0.progress.slotsInstalled === 0 && snap0.ledger.parts.every((p) => p.state === 'planned' && p.uid === null) && snap0.ledger.slots.every((p) => p.state === 'planned' && p.uid === null) &&
          Object.keys(snap0.ledger.delivered).length === 0 && JSON.stringify(snap0.ledger.stock) === JSON.stringify({ axe: 1, pickaxe: 1 }) && snap0.ledger.claims.length === 0,
          { started, inv: invString(bot), snap: snap0 });
      }

      // ---------------- B3: complete real hut build ----------------
      {
        env = clockBegin();
        step(r, env); // first construction tick: reconcile -> dispatch a real work order
        const site0 = r.agents.constructions.get(siteId);
        const firstClaims = Object.values(site0.ledger.claims);
        const job = firstClaims.length ? r.agents.jobs.get(firstClaims[0].id) : null;
        check('B3 first tick dispatches a real job-board work order (not a materialisation): a construction job on plan construction:<site> is claimed/running by the worker, the first order gathers wood from a known live tree and the builder still carries only tools at the start of the walk',
          firstClaims.length === 1 && firstClaims[0].kind === 'gather' && firstClaims[0].key.startsWith('wood:tree:') && job && job.type === 'construction' && job.planId === 'construction:' + siteId && job.status === 'running' && job.assignee === bot.id && r.botTask(bot.id).status === 'running' && invString(bot) === 'axe:1,pickaxe:1',
          { firstClaims, job: job && { type: job.type, planId: job.planId, status: job.status }, inv: invString(bot) });

        const seenKinds = new Set(), seenItemEvents = new Set();
        let maxBuilds = 0, maxDeliveredItems = 0, maxWoodStored = 0, completeTick = -1;
        for (let i = 0; i < 6000; i++) {
          const st = r.agents.constructions.get(siteId);
          for (const c of Object.values(st.ledger.claims)) seenKinds.add(c.kind);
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
        const chestStacks = Object.fromEntries(((chestRec && chestRec.state.items) || []).filter(Boolean).map((s) => [s.id, s.count]));
        check('B3b the fresh tools-only hut reaches complete through real work-order kinds (gather, craft, deliver, install_part, install_slot): 6 real owned build records, 3 real owned deployables (door/small_chest/furnace) and zero materializeBlueprint/basegen calls',
          completeTick >= 0 && snap.status === 'complete' && snap.progress.partsInstalled === 6 && snap.progress.partsTotal === 6 && snap.progress.slotsInstalled === 3 && snap.progress.slotsTotal === 3 &&
          builds.length === 6 && builds.every((b) => b.owner === bot.id && snap.ledger.parts.some((p) => p.uid === b.uid && p.state === 'installed')) && types.foundation_sq === 1 && types.wall === 3 && types.wall_doorway === 1 && types.floor_sq === 1 &&
          deploys.length === 3 && deploys.every((d) => d.owner === bot.id) && slotTypes === 'door,furnace,small_chest' && doorRec && chestRec && furnaceRec && materializeCallsSeen === 0 && r.baseBlueprints.length === 0 &&
          seenKinds.has('gather') && seenKinds.has('craft') && !seenKinds.has('smelt') && seenKinds.has('deliver') && seenKinds.has('install_part') && seenKinds.has('install_slot') && maxBuilds <= 6 && ledgerConsistent(site, r),
          { completeTick, snap: { status: snap.status, progress: snap.progress, stats: snap.stats, claims: snap.ledger.claims, slots: snap.ledger.slots, lastError: snap.ledger.lastError, failures: snap.ledger.failures }, types, slotTypes, seenKinds: [...seenKinds], materializeCallsSeen, inv: invString(bot), deploys: deploys.map((d) => [d.uid, d.type]) });

        check('B3c real material production and conservation with the all-Wood economy: the small chest physically holds the delivered stock equal to the ledger; the furnace is installed but never fired (no smelt needed); the Wood Door item was crafted then consumed by the real placement; final builder pack is axe + pickaxe + reusable build_plan only',
          JSON.stringify(chestStacks) === JSON.stringify(snap.ledger.delivered) && Object.keys(chestStacks).length >= 2 && chestStacks.wood > 0 && chestStacks.metal_ore === undefined && chestStacks.charcoal === undefined && chestStacks.metal === undefined &&
          furnaceRec && furnaceRec.state.produced && furnaceRec.state.produced.metal === 0 && furnaceRec.state.produced.charcoal === 0 && furnaceRec.state.on === false && doorRec && doorRec.data.open === false && invString(bot) === 'axe:1,build_plan:1,pickaxe:1' &&
          maxDeliveredItems > 0 && maxWoodStored > 0 && seenItemEvents.has('wood') && seenItemEvents.has('stone') && seenItemEvents.has('door') && seenItemEvents.has('furnace') && snap.stats.smelts === 0 && snap.stats.crafts >= 4 && snap.stats.gathers >= 3 &&
          snap.stats.ordersDone === snap.stats.ordersStarted && snap.stats.ordersFailed === 0 && r._msgCounts['build:add'] === 6 && r._msgCounts['deploy:add'] === 3 && r._msgCounts['chest:set'] > 0,
          { chestStacks, delivered: snap.ledger.delivered, furnace: furnaceRec && furnaceRec.state && { produced: furnaceRec.state.produced, on: furnaceRec.state.on }, stats: snap.stats, inv: invString(bot), seenItemEvents: [...seenItemEvents], maxDeliveredItems, maxWoodStored, msgs: r._msgCounts });

        // ---------------- B4: the completed real hut is navigable ----------------
        const st = site.blueprint.rules.entryStanceLocal;
        const [ix, iz] = blueprints.transformXZ(st.x, st.z - 0.8, site.placement);
        const p = bot.player; p.x = 0; p.y = FLAT_Y; p.z = 6.5; p.onGround = true; p.moving = false; p.speed = 0;
        r.agents.terrainWalker.cancel(bot.id, 'probe_reposition');
        const walked = r.botWalkTo(bot.id, { x: ix, z: iz, level: 0 }, { speed: 2.8 });
        let walkTicks = 0;
        for (; walkTicks < 800; walkTicks++) { step(r, env); if (!r.agents.terrainWalker.isWalking(bot.id)) break; }
        const ws = r.botWalkState(bot.id);
        check('B4 the real finished hut is physically navigable: the builder starts outside, the shared terrain/NavWorld walker routes to the interior entry stance, opens and passes the actual closed door, ends on the foundation top (y = baseY) and the door is closed again',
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
        const reopened = afterRemove.status === 'active' && afterRemove.stats.reopened >= 1 && missingEntry.state === 'planned' && missingEntry.uid === null && afterRemove.progress.partsInstalled === 5 &&
          afterRemove.ledger.events.some((e) => e.type === 'part_missing' && e.partId === w1.id) && afterRemove.ledger.events.some((e) => e.type === 'reopened') && afterRemove.ledger.remaining && afterRemove.ledger.remaining.items.wood >= 30;
        let reTick = -1;
        for (let i = 0; i < 2000; i++) { if (r.agents.constructions.get(siteId).status === 'complete') { reTick = i; break; } step(r, env); }
        const afterRebuild = r.getConstructionSite(siteId), newW1 = afterRebuild.ledger.parts.find((q) => q.id === w1.id);
        check('B6 removing an installed wall is observed from the real world: the ledger reopens the part (uid -> null, planned), records part_missing/reopened, recomputes the remaining wood cost, then rebuilds that same target part with a NEW real world UID and completes again',
          reopened && reTick >= 0 && afterRebuild.status === 'complete' && afterRebuild.progress.partsInstalled === 6 && newW1.state === 'installed' && newW1.uid && newW1.uid !== w1.uid && r.world.builds.has(newW1.uid) && !r.world.builds.has(w1.uid) && r.world.builds.size === 6 && afterRebuild.stats.reopened === 1,
          { before: before.progress, w1, reopened, afterRemove: { status: afterRemove.status, progress: afterRemove.progress, missingEntry, remaining: afterRemove.ledger.remaining, reopened: afterRemove.stats.reopened }, reTick, afterRebuild: { status: afterRebuild.status, progress: afterRebuild.progress, newW1, stats: afterRebuild.stats, events: afterRebuild.ledger.events.slice(-8) } });

        // Human takes wood out of the site chest, then another wall is removed: the ledger must ask for fresh raw wood and the bot really gathers again.
        const chest = r.world.deployables.get(afterRebuild.ledger.slots.find((s) => s.type === 'small_chest').uid);
        const woodStack = chest.state.items.find((s) => s && s.id === 'wood');
        const woodBeforeTake = woodStack ? woodStack.count : 0; if (woodStack) { woodStack.count = Math.min(woodStack.count, 5); if (woodStack.count <= 0) chest.state.items[chest.state.items.indexOf(woodStack)] = null; }
        const w2 = afterRebuild.ledger.parts.filter((q) => q.type === 'wall')[1];
        r.world.builds.delete(w2.uid); r.broadcast({ t: 'build:remove', uid: w2.uid, by: 'probe-human' });
        const gatherEventsBefore = r.getConstructionSite(siteId).stats.gathers;
        step(r, env);
        const shortSnap = r.getConstructionSite(siteId);
        const woodNeedNow = shortSnap.ledger.remaining && shortSnap.ledger.remaining.rawNeeds ? (shortSnap.ledger.remaining.rawNeeds.wood || 0) : 0;
        let re2 = -1;
        for (let i = 0; i < 4000; i++) { if (r.agents.constructions.get(siteId).status === 'complete') { re2 = i; break; } step(r, env); }
        const finalHut = r.getConstructionSite(siteId), newW2 = finalHut.ledger.parts.find((q) => q.id === w2.id);
        const gatherEventsAfter = finalHut.stats.gathers;
        check('B6b delivered stock is physical: after a human takes wood from the installed site chest and removes another installed wall, the ledger delivered/remaining stock reflects the chest, raw wood need reopens (>=25), the bot genuinely gathers fresh wood again and reinstalls a new UID to complete',
          woodStack !== undefined && woodBeforeTake > 5 && shortSnap.ledger.delivered.wood <= 5 && woodNeedNow >= 25 && shortSnap.status === 'active' && re2 >= 0 && finalHut.status === 'complete' && finalHut.progress.partsInstalled === 6 && newW2.state === 'installed' && newW2.uid !== w2.uid && r.world.builds.size === 6 && gatherEventsAfter > gatherEventsBefore,
          { woodBeforeTake, deliveredWood: shortSnap.ledger.delivered.wood, woodNeedNow, re2, final: { status: finalHut.status, progress: finalHut.progress, newW2, stats: finalHut.stats }, gatherEventsBefore, gatherEventsAfter, inv: invString(bot), carried: shortSnap.ledger.carried });

        // ---------------- B9: permanent /buildstatus and /buildstop ----------------
        const c2 = viewer(r);
        const status = commands.handleChatCommand(r, c2, '/buildstatus ' + siteId);
        const stopped = commands.handleChatCommand(r, c2, '/buildstop ' + siteId);
        const stoppedSnap = r.getConstructionSite(siteId);
        const pausedAtStop = r.agents.constructions.get(siteId).paused === true && r.world.builds.size === 6 && r.world.deployables.size === 3;
        const resumed = r.resumeConstructionSite(siteId);
        check('B9 permanent construction controls: /buildstatus prints the live ledger summary (pieces, delivered stock, complete), /buildstop pauses the site leaving all installed pieces/stock physically intact, and resume restores its complete state',
          status.ok && /Construction build-1 \[complete\]/.test(status.message) && /pieces 6\/6/.test(status.message) && /\(delivered\)/.test(status.message) && stopped.ok && stopped.stopped.includes(siteId) && stoppedSnap.paused === true && pausedAtStop && resumed.ok === true && resumed.status === 'complete',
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
          const freeSlot = chestRec.state.items.findIndex((x) => !x); chestRec.state.items[freeSlot] = { id: 'door', count: 1 };
          const baseY = 5.3, yaw = live.placement.yaw;
          // doorway host wall actual descriptor center and yaw
          const hostPart = live.blueprint.parts.find((p) => p.id === ds.pose.hostPartId);
          const hostRec = r.world.builds.get(live.ledger.parts[hostPart.id].uid);
          bot.player.x = Number(hostRec.d.cx) - Math.sin(yaw) * 0.2;
          bot.player.z = Number(hostRec.d.cz) - Math.cos(yaw) * 0.2;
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
          check('B11 close-range placement fallback: when no clear ring stance is navigable (chooseApproach=unreachable) but the builder is already in action reach, the door order still starts and completes; the authoritative impact pushes the placer out of the new door solid (final body has no collision overlap) and the finished site is complete again',
            fixedDoor >= 0 && afterSnap.status === 'complete' && afterSnap.progress.partsInstalled === 6 && afterSnap.progress.slotsInstalled === 3 && newDoor && newDoor.type === 'door' && newDoorSlot.uid !== oldDoorUid && newDoor.data.open === false && moved > 0.02 && overlap && overlap.hit === false && afterSnap.ledger.claims.length === 0,
            { fixedDoor, status: afterSnap.status, progress: afterSnap.progress, newDoorUid: newDoorSlot && newDoorSlot.uid, beforePos, afterPos: [bot.player.x, bot.player.y, bot.player.z], moved, overlap, navBlocks: afterSnap.ledger.navigationBlocks, stats: afterSnap.stats });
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
          for (let i = 0; i < 1400; i++) {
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
            rB.worldView.treeCatalog.clear(); rB.worldView.resourceCatalog.clear();
            // it must reconstruct its own bot/runtime from the save and world from real records only.
            const restoredOk = rB.restoreState(saved);
            restored = { restoredOk, snap: rB.getConstructionSite(sid), inv: invString(rB.agents.get(bA.id)) };
            const rg = rB.agents.constructions.get(sid);
            const sameInstalledUids = !!restored.snap && savedSnap.ledger.parts.every((p) => { const n = restored.snap.ledger.parts.find((q) => q.id === p.id); return n && n.state === p.state && n.uid === p.uid; }) && savedSnap.ledger.slots.every((p) => { const n = restored.snap.ledger.slots.find((q) => q.id === p.id); return n && n.state === p.state && n.uid === p.uid; });
            const chestRest = restored.snap.ledger.slots.find((x) => x.type === 'small_chest' && x.uid);
            const physicalChest = chestRest ? Object.fromEntries((rB.world.deployables.get(chestRest.uid).state.items || []).filter(Boolean).map((x) => [x.id, x.count])) : {};
            check('B5b a fresh Room restored from a mid-build save rebuilds the same construction ledger from ACTUAL world records: installed part/slot state+UIDs equal the saved snapshot, delivered/carried stock is the real chest/inventory, claims and transient tasks start empty, activities re-enable and the site stays active',
              restoredOk === true && restored.snap && savedSnap.progress.partsInstalled >= 2 && savedSnap.status === 'active' && restored.snap.status === 'active' && savedSnap.progress.partsInstalled < 6 && sameInstalledUids && restored.snap.progress.partsInstalled === savedSnap.progress.partsInstalled && restored.snap.progress.slotsInstalled === savedSnap.progress.slotsInstalled &&
              rB.worldView.treeCatalog.size === 10 && rB.worldView.resourceCatalog.size === 8 &&
              restored.snap.ledger.claims.length === 0 && rB.botTask(bA.id) === null && rB.agents.jobs.list().filter((j) => j.type === 'construction').length === 0 && rB.agents.activities.enabled === true && restored.inv === invString(bA) &&
              JSON.stringify(restored.snap.ledger.delivered) === JSON.stringify(physicalChest) && JSON.stringify(savedSnap.ledger.delivered) === JSON.stringify(physicalChest) && JSON.stringify(restored.snap.ledger.carried) === JSON.stringify(savedSnap.ledger.carried) && rg && rg.ledger.required.rawNeeds.wood === 1520,
              { restoredOk, savedProgress: savedSnap.progress, savedStatus: savedSnap.status, restoredProgress: restored.snap && restored.snap.progress, restoredStatus: restored.snap && restored.snap.status, savedUids: savedSnap.ledger.parts.filter((p) => p.uid).map((p) => p.uid), restoredUids: restored.snap && restored.snap.ledger.parts.filter((p) => p.uid).map((p) => p.uid), inventory: restored.inv, physicalChest, savedDelivered: savedSnap.ledger.delivered, restoredDelivered: restored.snap && restored.snap.ledger.delivered, savedClaims: savedSnap.ledger.claims, restoredCatalogs: [rB.worldView.treeCatalog.size, rB.worldView.resourceCatalog.size] });
          }
        } finally { envA.restore(); }
        let resumeTicks = -1;
        if (rB && restored && restored.snap) {
          // Continue on the restored room (fresh fake clock from real time).
          const envB = clockBegin(); let ok = false, snapB = null;
          try {
            for (let i = 0; i < 6000; i++) {
              if (rB.agents.constructions.get(sid).status === 'complete') { resumeTicks = i; break; }
              step(rB, envB);
            }
            snapB = rB.getConstructionSite(sid); const siteB = rB.agents.constructions.get(sid);
            const oldUids = savedSnap.ledger.parts.filter((p) => p.state === 'installed').map((p) => p.uid);
            // One order was in flight when the save was written; restore drops that
            // transient claim and re-issues work from live state, so its earlier
            // "started" counter can remain without a matching completion.
            ok = snapB.status === 'complete' && snapB.progress.partsInstalled === 6 && snapB.progress.slotsInstalled === 3 && rB.world.builds.size === 6 && rB.world.deployables.size === 3 && oldUids.every((u) => rB.world.builds.has(u)) && oldUids.every((u) => snapB.ledger.parts.some((p) => p.uid === u)) && siteB.stats.ordersFailed === 0 && siteB.stats.ordersDone >= siteB.stats.ordersStarted - 1 && snapB.ledger.claims.length === 0 && ledgerConsistent(siteB, rB);
            check('B5c after restore the same ledger/site finishes the SAME hut to completion from the real inventory/chest/world state: every previously installed UID is preserved (not rebuilt), final world counts are exact, every saved piece is still counted and the final order is clean',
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
          const rC = mk('construction_b_legacy_restore'); rC.worldView.treeCatalog.clear(); rC.worldView.resourceCatalog.clear();
          const oldSaved = clone(saved); for (const sc of oldSaved.agents.constructions || []) delete sc.sourceCatalog;
          const okC = rC.restoreState(oldSaved);
          const knownBefore = [rC.worldView.treeCatalog.size, rC.worldView.resourceCatalog.size];
          const cat = catalog();
          const refreshReply = commands.handleChatCommand(rC, viewer(rC), '/buildstatus ' + sid, { scene: { trees: cat.trees, resources: cat.resources } });
          const knownAfter = [rC.worldView.treeCatalog.size, rC.worldView.resourceCatalog.size];
          const scC = rC.agents.constructions.get(sid);
          check('B5d an older save without persisted source metadata recovers its known raw sites when the browser sends the nearby scene with /buildstatus: only the site\'s 18 known rows are re-registered in WorldView and saved back into the site catalog for future restores',
            okC && knownBefore[0] === 0 && knownBefore[1] === 0 && refreshReply.ok && /Refreshed 18 known source row\(s\) from the nearby browser scene\./.test(refreshReply.message) && knownAfter[0] === 10 && knownAfter[1] === 8 && scC.sourceCatalog.trees.length === 10 && scC.sourceCatalog.resources.length === 8 && rC.getConstructionSite(sid).status === 'active',
            { okC, knownBefore, knownAfter, refreshedText: refreshReply.message.slice(-120), savedCatalog: scC && scC.sourceCatalog && [scC.sourceCatalog.trees.length, scC.sourceCatalog.resources.length] });
        }
      }

      // ---------------- B7/B8: two-storey townhouse + injected unreachable-stance case ----------------
      {
        const rT = mk('construction_b_townhouse'); const bT = addBuilder(rT, 0, 12); const s = startSite(rT, bT.id, 'townhouse', 'b-townhouse'); const sid = s.res.siteId; const bp = s.bp;
        // The tier-based all-Wood townhouse needs 11870 wood: the shared 10-tree
        // fixture only yields 10000, so this larger site gets three more known
        // live trees (still explicit provisioned Slice B knowledge, no discovery).
        {
          const siteT = rT.agents.constructions.get(sid);
          for (let i = 0; i < 3; i++) {
            const info = rT.worldView.addTree({ index: 300 + i, x: 30 + i * 5, y: FLAT_Y, z: 34, radius: 0.8, species: i % 2 });
            if (info) { siteT.sources.trees.push(info.index); siteT.sourceCatalog.trees.push(clone(info)); }
          }
        }
        const envT = clockBegin(); let injectedAt = -1, injectedInfo = null, skipProved = false;
        let completeTick = -1, failures = 0;
        const failSnapshots = []; let failSeen = 0;
        try {
          for (let i = 0; i < 12000; i++) {
            // Inject one controlled unreachable-stance preflight into the real running
            // dispatcher once the foundation + site chest + furnace are real and walls are next.
            if (injectedAt < 0) {
              const stNow = rT.agents.constructions.get(sid);
              const snapNow = rT.getConstructionSite(sid);
              const claimsNow = Object.values(stNow.ledger.claims);
              const taskNow = rT.botTask(bT.id);
              const pendingDone = claimsNow.length === 1 && taskNow && taskNow.id === claimsNow[0].runId && taskNow.status === 'done';
              const sortedNow = bp.parts.slice().sort((a, b) => { const ka = rT.agents.constructions._partSortKey(a), kb = rT.agents.constructions._partSortKey(b); return ka[0] - kb[0] || ka[1] - kb[1] || (a.nid || 0) - (b.nid || 0); });
              const nextMissing = sortedNow.find((p) => stNow.ledger.parts[p.id].state !== 'installed');
              const nextReadyWall = nextMissing && nextMissing.role === 'wall' && snapNow.progress.partsInstalled >= 1 && snapNow.progress.slotsInstalled >= 1 && (!nextMissing.support || (stNow.ledger.parts[nextMissing.support.partId] && stNow.ledger.parts[nextMissing.support.partId].state === 'installed'));
              const carryNow = Object.keys(stNow.ledger.carried || {}).filter((id) => !['axe', 'pickaxe', 'build_plan'].includes(id));
              if (pendingDone && nextReadyWall && carryNow.length === 0) {
                const L = stNow.ledger;
                const sorted = bp.parts.slice().sort((a, b) => { const ka = rT.agents.constructions._partSortKey(a), kb = rT.agents.constructions._partSortKey(b); return ka[0] - kb[0] || ka[1] - kb[1] || (a.nid || 0) - (b.nid || 0); });
                const firstWall = sorted.find((p) => p.id === nextMissing.id);
                if (firstWall) {
                  const stepObj = rT.agents.constructions._partBuildStep(stNow, firstWall);
                  const host = stepObj.hostUid ? rT.world.builds.get(stepObj.hostUid) : null;
                  const layout = buildLayout(stepObj, host, bT.player);
                  const origChoose = rT.agents.activities.chooseApproach.bind(rT.agents.activities);
                  const origInReach = rT.agents.constructions._inReach.bind(rT.agents.constructions);
                  // Move the fixture body far outside reach so the REAL preflight must ask chooseApproach for a stance, then make only that one target unreachable.
                  bT.player.x = 32; bT.player.y = FLAT_Y; bT.player.z = 26; bT.player.onGround = true;
                  let calls = 0, blockedCalls = 0;
                  rT.agents.activities.chooseApproach = (rec, tx, tz, point, reach, standoff, standY, options) => {
                    calls++;
                    if (Math.hypot(tx - layout.tx, tz - layout.tz) < 0.05 && Math.hypot(point[0] - layout.point[0], point[1] - layout.point[1], point[2] - layout.point[2]) < 0.05) { blockedCalls++; return { ok: false, reason: 'no_approach', blockedGates: [] }; }
                    return origChoose(rec, tx, tz, point, reach, standoff, standY, options);
                  };
                  const ordersBefore = stNow.stats.ordersStarted;
                  step(rT, envT);
                  const snapAfter = rT.getConstructionSite(sid), stAfter = rT.agents.constructions.get(sid);
                  const cl = snapAfter.ledger.claims[0] || null;
                  injectedAt = i; failures = stAfter.stats.ordersFailed;
                  injectedInfo = { blockedKey: 'part:' + firstWall.id, wallId: firstWall.id, layout, calls, blockedCalls, ordersBefore, ordersAfter: stAfter.stats.ordersStarted, claim: cl, navBlocks: clone(stAfter.ledger.navigationBlocks) };
                  skipProved = calls >= 1 && blockedCalls === 1 && !!stAfter.ledger.navigationBlocks['part:' + firstWall.id] && stAfter.ledger.navigationBlocks['part:' + firstWall.id].reason === 'no_approach' && !!cl && cl.key !== 'part:' + firstWall.id && stAfter.stats.ordersStarted === ordersBefore + 1;
                  // Restore the real chooseApproach only; the builder genuinely walks back from the far body position for the chosen alternate order.
                  rT.agents.activities.chooseApproach = origChoose;
                  origInReach; // (kept referenced; the real _inReach was used for every preflight)
                }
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
        check('B8 a complete two-storey generated townhouse (seed b-townhouse) is built from tools only through the same real actions: 71/71 target pieces including 24 slab/roof records, upper-storey walls (base >= baseY+3), a real U/L staircase with treads and all required deployables are installed with exact owned UIDs',
          completeTick >= 0 && snap.status === 'complete' && snap.progress.partsInstalled === 71 && snap.progress.slotsInstalled === snap.progress.slotsTotal && snap.progress.slotsTotal >= 4 && actuals.length === 71 && actuals.every((b) => b.owner === bT.id) && sameCounts(byType, bpTypes) && upperWalls.length >= 10 && floors.length >= 10 && roofs.length >= 8,
          { completeTick, progress: snap.progress, stats: snap.stats, byType, bpTypes, upperWalls: upperWalls.length, floors: floors.length, roofs: roofs.length, stairs: stairRecs.map((q) => q.type), validator: validator.ok, failures: snap.ledger.failures.slice(-8), lastError: snap.ledger.lastError, inv: invString(bT) });
        check('B8b the built townhouse contains real upper storeys, stairs and roofs in world records and ledger: floors at baseY+3, roofs at baseY+6, 18-tread U/L stairs with landing/flight data, every ledger part matched to a real build; every order accounted for (bounded recovered approach retries) and no materializeBlueprint calls',
          validator.ok && snap.stats.ordersFailed <= 5 && snap.stats.ordersDone + snap.stats.ordersFailed === snap.stats.ordersStarted && snap.stats.smelts === 0 && snap.stats.crafts >= 4 && stairRecs.length === bpTypes.u_stairs + (bpTypes.l_stairs || 0) + (bpTypes.stairs || 0) && stairRecs.every((q) => Array.isArray(q.d.treads) && q.d.treads.length === 18 && q.d.land && Array.isArray(q.d.flights)) &&
          floors.length >= 10 && roofs.length >= 8 && upperWalls.length >= 10 && ledgerConsistent(part, rT) && invString(bT) === 'axe:1,build_plan:1,pickaxe:1' && rT.baseBlueprints.length === 0 && materializeCallsSeen === 0,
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
          if (Math.hypot(p.x - wx, p.z - wz) < 1) { p.x = 0; p.z = 0; }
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
        try { for (let i = 0; i < 10000; i++) { if (cs.get(sidS).status === 'complete') { completeS = i; break; } step(rS, envS); } } finally { envS.restore(); }
        const snapS = rS.getConstructionSite(sidS), ownedS = [...rS.world.builds.values()].filter((b) => b.owner === bS.id);
        const foundations = ownedS.filter((b) => b.type === 'foundation_sq' || b.type === 'foundation_tri');
        const expectedFoundations = bpS.parts.filter((p) => p.role === 'foundation').length;
        const bottoms = foundations.map((b) => b.d.bottom);
        const varied = new Set(bottoms.map((v) => Math.round(v * 1000))).size > 1;
        check('B10 shared-level sloped terrain uses the /basegen rule: the fitted shed places ONE shared floor top at highest ground + 0.3 over real relief (' + relief.toFixed(2) + ' m, within the 4.5 m limit) and the tools-only bot completes every foundation (deep per-foundation localLow-0.6 skirts, differing bottoms) and all ' + bpS.parts.length + ' pieces + required deployables with zero new bad_ground_fit/edge failures; an unrelated owner build sharing numeric nid/e does not block the first wall',
          sS.res.ok && relief > 0.2 && relief <= rules.FOUNDATION_MAX_RELIEF + 1e-9 && completeS >= 0 && snapS.status === 'complete' && snapS.progress.partsInstalled === bpS.parts.length && snapS.progress.slotsInstalled === snapS.progress.slotsTotal && snapS.stats.ordersFailed === 0 && ownedS.length === bpS.parts.length && foundations.length === expectedFoundations && varied && foundations.every((b) => Math.abs(b.d.top - fitS.placement.baseY) < 1e-9) && Math.min(...bottoms) < fitS.placement.baseY - 0.7 && Math.max(...bottoms) < fitS.placement.baseY - 0.6 && rS.world.builds.get(foreign.uid) === foreign && ledgerConsistent(cs.get(sidS), rS),
          { completeTick: completeS, ok: sS.res.ok, reason: sS.res.reason, placement: fitS.placement, peak: fitS.peak, low: fitS.low, relief, progress: snapS && snapS.progress, stats: snapS && snapS.stats, bottoms: bottoms.map((v) => +v.toFixed(3)), expectedFoundations, owned: ownedS.length, lastError: snapS && snapS.ledger.lastError, failures: snapS && snapS.ledger.failures.slice(-4) });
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
