'use strict';
// Work-crew bootstrap parallelism probe.
//
// Owner report: "the teams goal starts as getting stone tools, but once one of
// them has stone tools it doesnt do anything until everyone has them. thats
// stupid, they should continue doing other things while the others catch up".
//
// The old ConstructionRuntime._dispatch gated ALL shared work behind
// _allBootstrapped(site). These checks pin the fixed behaviour with real
// workers, real inventories and real site orders:
//
// BP0 A member carrying both stone tools but NOT their own build_plan is not
//     "ready": they first recover their own plan through a real craft order
//     (own wood), never get released to shared work without it, and only then
//     start real site work while the raw crew mate is still bootstrapping.
// BP1 MIXED CREW (one member pre-equipped with their OWN build_plan +
//     stone_axe + stone_pickaxe, one raw Rock+Torch starter):
//     - both start work immediately in parallel: the equipped member's first
//       order is real site gathering with its own Stone Axe, the raw member's
//       first order is ROCK-ONLY bootstrap wood gathering; their physical
//       targets are distinct and both orders are live at once;
//     - the equipped member really installs a site foundation before the raw
//       member finishes crafting their tools, while the raw member keeps
//       doing their own 17 rock tree hits + 6 rock stone-node hits and own
//       build_plan + Stone Axe + Stone Pickaxe crafts/equips;
//     - the mixed crew still completes the same compact bunk (10 pieces,
//       per-member sleeping bags, real code-locked door authorized by both).
// BP2 NO CROSS-MEMBER KIT HANDOUTS (checked around both runs): the ONLY
//     build_plan / stone_axe / stone_pickaxe crafts are each member's OWN
//     bootstrap_craft orders (one each, never for a crew mate), an equipped
//     member never crafts kit, no order ever deposits or withdraws kit items,
//     the site chest never holds kit, and each member's tools/plan first
//     appear only after their own craft order.
// BP3 ALL-BOOTSTRAPPING CREW (two raw Rock+Torch starters): every order each
//     member starts before they personally own plan + both tools is a
//     bootstrap_* order; both gather/craft their own kits; nothing is
//     installed before its owner already has their own kit; then the crew
//     proceeds to a complete base with per-member bags and a real crew lock.
//
// Run from repository root: node dbg/bootstrap_parallel_unit.js
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const construction = require('../server/agents/construction');
const { fitBlueprintToSite } = construction;
const blueprints = require('../server/base-blueprints');
const rules = require('../shared/game-rules');
const terrain = require('../shared/terrain-height');

const FLAT = 5, flat = () => FLAT;
const KIT = ['build_plan', 'stone_axe', 'stone_pickaxe'];
const KIT_SET = new Set(KIT);
const BOOTSTRAP_KINDS = new Set(['bootstrap_wood', 'bootstrap_stone', 'bootstrap_craft']);
const clone = (v) => JSON.parse(JSON.stringify(v));
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 6000); } catch (e) { return String(detail); } })()));
}
const count = (rec, id) => rec.inventory.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0);
const invStr = (rec) => rec.inventory.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');
const hasKit = (rec) => count(rec, 'build_plan') > 0 && count(rec, 'stone_axe') > 0 && count(rec, 'stone_pickaxe') > 0;
const kitCounts = (rec) => ({ build_plan: count(rec, 'build_plan'), stone_axe: count(rec, 'stone_axe'), stone_pickaxe: count(rec, 'stone_pickaxe') });

const realNow = Date.now;
let fake = realNow();
Date.now = () => fake;
const origSampleTerrain = terrain.sampleTerrain;
terrain.sampleTerrain = flat;

function makeWorld() {
  const trees = [], resources = [], hemp = [];
  for (let i = 0; i < 18; i++) {
    const a = i * Math.PI * 2 / 18 + 0.13, rad = 11 + (i % 5) * 2.6;
    trees.push({ index: 3000 + i, x: Math.cos(a) * rad, y: FLAT, z: Math.sin(a) * rad, radius: 0.8, species: i % 4 });
  }
  for (let i = 0; i < 15; i++) {
    const a = i * Math.PI * 2 / 15 + 0.37, rad = 12 + (i % 4) * 2.8;
    const type = i % 3 === 2 ? 'metal' : 'stone';
    resources.push({ id: type + '-' + (88000 + i), type, x: Math.cos(a) * rad, y: FLAT, z: Math.sin(a) * rad, radius: 0.66, scale: 1 });
  }
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI * 2 / 12 + 0.52, rad = 13 + (i % 3) * 2.8;
    hemp.push({ id: 'hemp-' + (97000 + i), x: Math.cos(a) * rad, y: FLAT, z: Math.sin(a) * rad, radius: 0.5, scale: 1, yaw: i, variant: i % 3 });
  }
  return { trees, resources, hemp, berries: [] };
}

function mk(name, cats) {
  const r = new Room(name); clearInterval(r.timer);
  r._msgs = []; r.broadcast = (m) => { if (m) r._msgs.push(m); };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: cats.resources || [], trees: cats.trees || [], hemp: cats.hemp || [], berries: cats.berries || [] });
  return r;
}
function spawnBot(r, id, x, z, items, tool) {
  r.spawnBot({ id, name: id, teamId: 'blue', position: [x, FLAT, z], yaw: 0, loadout: { tool: tool || 'rock', items: items.map((q) => ({ ...q })) } });
  return r.agents.get(id);
}
function starterKit() { return rules.starterInventory().map((q) => ({ ...q })); }
function equippedKit() { return [{ id: 'rock', count: 1 }, { id: 'torch', count: 1 }, { id: 'build_plan', count: 1 }, { id: 'stone_axe', count: 1 }, { id: 'stone_pickaxe', count: 1 }]; }

function makeSite(r, owner, crew, world) {
  const bp = blueprints.generateBlueprint({ style: 'compact', seed: 'bootstrap-parallel' });
  const fit = fitBlueprintToSite(bp, { x: 0, z: 0 }, { sampler: flat });
  if (!fit.ok) throw new Error('fixture blueprint fit failed: ' + JSON.stringify(fit));
  const res = r.createConstructionSite({ owner, crew, blueprint: bp, placement: fit.placement,
    sources: { trees: world.trees.map((t) => t.index), resources: world.resources.map((x) => x.id), hemp: world.hemp.map((h) => h.id) }, speed: 2.8 });
  if (!res.ok) throw new Error('fixture site failed: ' + JSON.stringify(res));
  return { bp, fit, site: r.agents.constructions.get(res.siteId), siteId: res.siteId };
}

// Record every orders actually started through the real construction runtime
// and watch physical state each tick. Read-only instrumentation: it never
// changes dispatch results, it only snapshots what real orders/workers did.
function instrument(r) {
  const C = r.agents.constructions;
  const log = { tick: 0, orders: [], maxClaims: 0, mixedConcurrent: 0, targetDoubleClaims: [], kitInChest: [], kitTransfers: [], targetClaims: [], firstTickClaims: [] };
  const orig = C._startOrder.bind(C);
  C._startOrder = function patchedStartOrder(site, rec, order) {
    const out = orig(site, rec, order);
    if (out && out.ok) {
      log.orders.push({ seq: log.orders.length, tick: log.tick, botId: rec.id, kind: order.kind, key: order.key, label: order.label || '', steps: clone(order.steps || []), meta: order.meta ? clone(order.meta) : null });
      for (const s of order.steps || []) {
        if ((s.type === 'deposit' || s.type === 'withdraw') && KIT_SET.has(s.itemId)) log.kitTransfers.push({ tick: log.tick, botId: rec.id, kind: order.kind, type: s.type, itemId: s.itemId, count: s.count, containerUid: s.containerUid });
      }
    }
    return out;
  };
  return log;
}

function runCrew(r, site, log, maxTicks, onTick) {
  const histories = {};
  for (const id of site.crew) histories[id] = { kit: {}, firstGain: {}, firstKitTick: null, rawToolFirst: null };
  const seen = {};
  const firstInstall = { tick: -1, owner: null, ownerHadKit: false, ownerKitTick: null };
  const firstFoundationBy = {};
  const origObserve = () => {
    for (const id of site.crew) {
      const rec = r.agents.get(id);
      if (!rec) continue;
      const h = histories[id], now = kitCounts(rec);
      for (const item of KIT) {
        if ((now[item] || 0) > 0 && h.firstGain[item] === undefined) h.firstGain[item] = log.tick;
      }
      if (h.firstKitTick === null && hasKit(rec)) h.firstKitTick = log.tick;
      if (h.rawToolFirst === null && count(rec, 'stone_axe') > 0 && count(rec, 'stone_pickaxe') > 0) h.rawToolFirst = log.tick;
    }
    const claims = Object.values(site.ledger.claims || {});
    log.maxClaims = Math.max(log.maxClaims, claims.length);
    let hasBootstrapClaim = false, hasRealClaim = false;
    for (const c of claims) {
      if (BOOTSTRAP_KINDS.has(c.kind)) hasBootstrapClaim = true; else hasRealClaim = true;
      if (c.meta && c.meta.target) log.targetClaims.push({ tick: log.tick, target: c.meta.target, botId: c.botId, kind: c.kind });
    }
    if (hasBootstrapClaim && hasRealClaim) log.mixedConcurrent++;
    for (const d of r.world.deployables.values()) {
      if (!d || (d.type !== 'chest' && d.type !== 'small_chest') || !d.state || !Array.isArray(d.state.items)) continue;
      for (const s of d.state.items) if (s && KIT_SET.has(s.id) && s.count > 0) log.kitInChest.push({ tick: log.tick, uid: d.uid, itemId: s.id, count: s.count });
    }
    if (firstInstall.tick < 0) {
      for (const p of Object.values(site.ledger.parts || {})) {
        if (p.state !== 'installed' || !p.uid) continue;
        const b = r.world.builds.get(p.uid);
        if (!b) continue;
        const oh = histories[b.owner];
        firstInstall.tick = log.tick; firstInstall.owner = b.owner;
        firstInstall.ownerHadKit = !!(oh && oh.firstKitTick !== null && oh.firstKitTick <= log.tick);
        firstInstall.ownerKitTick = oh ? oh.firstKitTick : null;
        firstInstall.partId = p.id; firstInstall.partType = p.type;
        break;
      }
    }
    for (const b of r.world.builds.values()) {
      if (b.type === 'foundation_sq' || b.type === 'foundation_tri') {
        if (firstFoundationBy[b.owner] === undefined) {
          const oh = histories[b.owner];
          firstFoundationBy[b.owner] = { tick: log.tick, botHadKit: !!(oh && oh.firstKitTick !== null && oh.firstKitTick <= log.tick) };
        }
      }
    }
  };
  // Compute deduped target double-claims from the per-tick claim snapshots.
  let ticks = 0;
  for (; ticks < maxTicks; ticks++) {
    if (site.status === 'complete') break;
    log.tick = ticks;
    fake += 100; r.lastTick = fake - 100; r.tick();
    origObserve();
    if (ticks === 0) log.firstTickClaims = Object.values(site.ledger.claims || {}).map((c) => ({ botId: c.botId, kind: c.kind, key: c.key, target: c.meta && c.meta.target || null }));
    if (typeof onTick === 'function') onTick(ticks, r, site, log, histories);
  }
  // Two different live orders in the same tick must never carry the same
  // physical gather target.
  const byTick = new Map();
  for (const tc of log.targetClaims) { const k = tc.tick + '|' + tc.target; byTick.set(k, (byTick.get(k) || 0) + 1); }
  for (const [k, n] of byTick) if (n > 1) { const [tick, target] = k.split('|'); log.targetDoubleClaims.push({ tick: Number(tick), target, count: n }); }
  return { histories, firstInstall, firstFoundationBy, ticks };
}

function kitCraftAudit(log) {
  const out = [];
  for (const o of log.orders) {
    for (const s of o.steps || []) {
      if (s.type === 'action' && s.action === 'craft' && s.params && KIT_SET.has(s.params.recipeId)) out.push({ tick: o.tick, botId: o.botId, kind: o.kind, key: o.key, item: s.params.recipeId });
    }
  }
  return out;
}
function byBot(list, id) { return list.filter((x) => x.botId === id); }
function summarize(log, histories, res) {
  return {
    ticks: res.ticks, status: log.status, orders: log.orders.length,
    firstOrders: log.orders.slice(0, 4).map((o) => ({ tick: o.tick, bot: o.botId, kind: o.kind, key: o.key })),
    firstGain: Object.fromEntries(Object.entries(histories).map(([id, h]) => [id, { firstGain: h.firstGain, firstKitTick: h.firstKitTick }])),
    firstInstall: res.firstInstall, firstFoundationBy: res.firstFoundationBy,
    maxClaims: log.maxClaims, mixedConcurrent: log.mixedConcurrent, doubleClaims: log.targetDoubleClaims,
    kitInChest: log.kitInChest.length, kitTransfers: log.kitTransfers.length,
    kitCrafts: kitCraftAudit(log).map((x) => x.botId + ':' + x.kind + ':' + x.item),
  };
}

function kitHandoutCheck(tag, r, log, res, ownerIds) {
  // BP2: no cross-member kit handouts. Every kit craft must belong to the
  // owner who receives it, exactly one of each, via their own bootstrap order.
  const kitCrafts = kitCraftAudit(log);
  const ownersOk = ownerIds.every((id) => {
    const own = kitCrafts.filter((c) => c.botId === id);
    return KIT.every((item) => own.filter((c) => c.item === item).length === 1 && own.filter((c) => c.item === item).every((c) => c.kind === 'bootstrap_craft')) && own.length === 3;
  });
  const noStrangerCrafts = kitCrafts.every((c) => ownerIds.includes(c.botId));
  const gainAfterOwnCraft = ownerIds.every((id) => KIT.every((item) => {
    const c = kitCrafts.find((q) => q.botId === id && q.item === item);
    const gain = res.histories[id].firstGain[item];
    return !!c && gain !== undefined && gain >= c.tick + 1;
  }));
  const ownerRecs = ownerIds.map((id) => r.agents.get(id));
  const ownerKits = ownerRecs.map(kitCounts);
  const ownerInventoryOk = ownerRecs.every((rec) => KIT.every((item) => count(rec, item) === 1) && rec.inventory.filter((s) => s && KIT_SET.has(s.id)).length === 3);
  const chestKit = [...r.world.deployables.values()].filter((d) => (d.type === 'chest' || d.type === 'small_chest') && d.state && Array.isArray(d.state.items))
    .flatMap((d) => d.state.items.filter((s) => s && KIT_SET.has(s.id) && s.count > 0));
  const expectedCrafts = ownerIds.length * 3;
  check(tag + ' no cross-member tool/plan handouts: every build_plan + Stone Axe + Stone Pickaxe crafted is the OWNER\'s own bootstrap_craft order (exactly one of each per bootstrapping owner; a pre-equipped member crafts ZERO kit); no order deposits or withdraws kit items, the site chest never holds kit at any tick, and each owner\'s kit first appears only AFTER their own craft order; each ends with exactly one of each in their own inventory',
    kitCrafts.length === expectedCrafts && ownersOk && noStrangerCrafts && gainAfterOwnCraft &&
    log.kitTransfers.length === 0 && log.kitInChest.length === 0 && chestKit.length === 0 &&
    ownerInventoryOk,
    { tag, kitCrafts: kitCrafts.map((c) => c.botId + ':' + c.kind + ':' + c.item), ownersOk, noStrangerCrafts, gainAfterOwnCraft, kitTransfers: log.kitTransfers, kitInChest: log.kitInChest.length, chestKit, ownerKits, ownerInvs: ownerRecs.map(invStr), histories: res.histories });
}

function completionCheck(tag, r, site, crew, res) {
  const snap = r.getConstructionSite(site.id);
  const crewRecs = crew.map((id) => r.agents.get(id));
  const bags = [...r.world.deployables.values()].filter((d) => d.type === 'sleeping_bag');
  const door = [...r.world.deployables.values()].find((d) => d.type === 'door');
  const lock = door && door.data && door.data.lock;
  const parts = Object.values(site.ledger.parts);
  const slots = Object.values(site.ledger.slots);
  const owners = new Set([...r.world.builds.values()].map((b) => b.owner));
  const sharedWorkOwners = crew.filter((id) => logOwnsAny(r, id));
  const readyInv = kitCounts(crewRecs[0]), rawInv = kitCounts(crewRecs[1]);
  check(tag + ' the crew still reaches the SAME complete compact bunk through real orders: 10/10 pieces and 6/6 slots installed (2 crew bags + door/chest/furnace/cupboard), each member owns a real piece of shared work, the door carries the real crew-code lock authorized for BOTH living members, both members keep exactly their own kit and no claims remain',
    site.status === 'complete' && snap && snap.status === 'complete' && snap.progress.partsInstalled === 10 && snap.progress.partsTotal === 10 && snap.progress.slotsInstalled === 6 && snap.progress.slotsTotal === 6 &&
    r.world.builds.size === 10 && r.world.deployables.size === 6 && parts.every((p) => p.state === 'installed') && slots.every((s) => s.state === 'installed') &&
    owners.size >= 1 && [...owners].every((id) => crew.includes(id)) && sharedWorkOwners.length === 2 &&
    bags.length === 2 && bags.every((b) => crew.includes(b.owner)) && new Set(bags.map((b) => b.owner)).size === 2 && bags.filter((b) => b.owner === crew[0]).length === 1 && bags.filter((b) => b.owner === crew[1]).length === 1 &&
    door && lock && lock.locked === true && lock.code === snap.lockCode && crew.every((id) => lock.authorized.includes(id)) &&
    // Incremental door/route transitions can bounce one or two far-gather
    // approaches transiently (wrong_surface_height / door_out_of_range); the
    // retries must converge to the complete site with no claims left. Do not
    // demand literally zero transient retries, but fail on any real stuck work.
    KIT.every((item) => readyInv[item] === 1 && rawInv[item] === 1) && Object.keys(site.ledger.claims).length === 0 && site.stats.ordersFailed <= 2,
    { tag, status: site.status, progress: snap && snap.progress, stats: snap && snap.stats, owners: [...owners], sharedWorkOwners, bags: bags.map((b) => b.owner), lock, lockCode: snap && snap.lockCode, readyInv, rawInv, failures: snap && snap.ledger.failures.slice(-5), lastError: site.ledger.lastError, gaps: site.ledger.gapsByBot, claims: Object.values(site.ledger.claims) });
}
function logOwnsAny(r, id) { return [...r.world.builds.values()].some((b) => b.owner === id) || [...r.world.deployables.values()].some((d) => d.owner === id); }

(async () => {
  try {
    const world = makeWorld();

    // =====================================================================
    // BP0: readiness needs BOTH own stone tools AND own build plan.
    // =====================================================================
    {
      const r = mk('bootstrap_tools_without_plan', world);
      const crew = ['ready-no-plan', 'fresh-c'];
      spawnBot(r, 'ready-no-plan', -1.6, 9, [{ id: 'rock', count: 1 }, { id: 'torch', count: 1 }, { id: 'stone_axe', count: 1 }, { id: 'stone_pickaxe', count: 1 }, { id: 'wood', count: 20 }], 'stone_axe');
      spawnBot(r, 'fresh-c', 1.6, 9, starterKit(), 'rock');
      r.enableActivities();
      const boot0 = r.agents.constructions._bootstrapInfo(r.agents.get('ready-no-plan'));
      const fx = makeSite(r, 'ready-no-plan', crew, world);
      const site = fx.site;
      const log = instrument(r);
      const res = runCrew(r, site, log, 400);
      log.status = site.status;
      const aOrders = log.orders.filter((o) => o.botId === 'ready-no-plan');
      const firstA = aOrders[0], firstAReal = aOrders.find((o) => !BOOTSTRAP_KINDS.has(o.kind));
      const hA = res.histories['ready-no-plan'], hC = res.histories['fresh-c'];
      const kitCrafts = kitCraftAudit(log);
      const aCrafts = kitCrafts.filter((c) => c.botId === 'ready-no-plan');
      const cCrafts = kitCrafts.filter((c) => c.botId === 'fresh-c');
      const firstARealTick = firstAReal ? firstAReal.tick : -1;
      check('BP0 own kit = BOTH stone tools AND build plan: a member with Stone Axe + Stone Pickaxe but no build_plan is NOT ready; they first craft their OWN plan (one real bootstrap_craft build_plan order using their own 20 wood), never get shared work before it, and only then start real site work while the raw crew mate is still bootstrapping (raw mate keeps its own rock-only bootstrap)',
        boot0.done === false && boot0.hasPlan === false && boot0.missingTools.length === 0 &&
        firstA && firstA.kind === 'bootstrap_craft' && firstA.key === 'bootstrap:craft:build_plan' && firstA.steps.some((s) => s.type === 'action' && s.action === 'craft' && s.params && s.params.recipeId === 'build_plan') &&
        aOrders.every((o) => o.tick >= hA.firstKitTick || BOOTSTRAP_KINDS.has(o.kind)) &&
        hA.firstGain.build_plan !== undefined && hA.firstKitTick !== null && firstAReal && !BOOTSTRAP_KINDS.has(firstAReal.kind) && firstAReal.tick >= hA.firstKitTick &&
        firstARealTick < (hC.firstKitTick === null ? Infinity : hC.firstKitTick) &&
        kitCrafts.length >= 1 && aCrafts.length === 1 && aCrafts[0].item === 'build_plan' && aCrafts[0].kind === 'bootstrap_craft' &&
        cCrafts.every((c) => c.botId === 'fresh-c' && c.kind === 'bootstrap_craft') &&
        log.kitTransfers.length === 0 && log.kitInChest.length === 0 &&
        log.orders.some((o) => o.botId === 'fresh-c' && o.kind === 'bootstrap_wood' && o.steps.some((s) => s.type === 'equip' && s.tool === 'rock')),
        { boot0, firstA: firstA && { tick: firstA.tick, kind: firstA.kind, key: firstA.key, steps: firstA.steps }, firstAReal: firstAReal && { tick: firstAReal.tick, kind: firstAReal.kind }, hA, hC, kitCrafts, kitTransfers: log.kitTransfers, kitInChest: log.kitInChest.length, aOrders: aOrders.slice(0, 6).map((o) => o.tick + ':' + o.kind + ':' + o.key) });
    }

    // =====================================================================
    // BP1/BP2: mixed crew — ready member works while the raw member bootstraps.
    // =====================================================================
    {
      const r = mk('bootstrap_mixed_crew', world);
      const crew = ['ready-a', 'fresh-b'];
      spawnBot(r, 'ready-a', -1.6, 9, equippedKit(), 'stone_axe');
      spawnBot(r, 'fresh-b', 1.6, 9, starterKit(), 'rock');
      r.enableActivities();
      const initial = { builds: r.world.builds.size, deploys: r.world.deployables.size, invA: invStr(r.agents.get('ready-a')), invB: invStr(r.agents.get('fresh-b')) };
      const fx = makeSite(r, 'ready-a', crew, world);
      const site = fx.site;
      const log = instrument(r);
      let mid = null;
      const res = runCrew(r, site, log, 60000, (tick, room, st) => {
        if (tick !== 0) return;
        const snap = room.getConstructionSite(st.id);
        const desc = room.agents.constructions.describe(st.id);
        mid = { text: desc && desc.text, crewInfo: snap && snap.crewInfo.map((c) => ({ id: c.id, bootstrapped: c.bootstrapped, missingTools: c.missingTools })), claims: Object.values(st.ledger.claims || {}).map((c) => c.botId + ':' + c.kind) };
      });
      log.status = site.status;
      const fresh = r.agents.get('fresh-b'), ready = r.agents.get('ready-a');
      const firstA = log.orders.find((o) => o.botId === 'ready-a');
      const firstB = log.orders.find((o) => o.botId === 'fresh-b');
      const hA = res.histories['ready-a'], hB = res.histories['fresh-b'];
      const firstBFoundation = res.firstFoundationBy['ready-a'];
      const rawOrders = log.orders.filter((o) => o.botId === 'fresh-b');
      const bm = site.stats.bootstrap.byBot || {};
      check('BP1a mixed crew starts REAL parallel work on tick 0: the pre-equipped member\'s first order is a non-bootstrap site GATHER with its OWN Stone Axe (own kit/rock/torch untouched), the raw starter\'s first order is ROCK-ONLY bootstrap wood gathering on a DIFFERENT physical tree, and both claims are live at the same time in the very first tick',
        firstA && firstA.kind === 'gather' && firstA.tick === 0 && firstA.steps.some((s) => s.type === 'equip' && s.tool === 'stone_axe') && firstA.steps.some((s) => s.type === 'chopTree') && firstA.meta && firstA.meta.target && firstA.meta.target.startsWith('tree:') &&
        firstB && firstB.kind === 'bootstrap_wood' && firstB.tick === 0 && firstB.steps.some((s) => s.type === 'equip' && s.tool === 'rock') && firstB.steps.some((s) => s.type === 'chopTree') && firstB.meta && firstB.meta.target && firstB.meta.target.startsWith('tree:') &&
        firstA.meta.target !== firstB.meta.target && log.mixedConcurrent > 0 && log.maxClaims >= 2 && log.targetDoubleClaims.length === 0 &&
        log.firstTickClaims.length === 2 && log.firstTickClaims.some((c) => c.botId === 'ready-a' && c.kind === 'gather') && log.firstTickClaims.some((c) => c.botId === 'fresh-b' && c.kind === 'bootstrap_wood') &&
        hA.firstKitTick === 0 && hB.firstKitTick !== null && hB.firstKitTick > firstA.tick &&
        initial.builds === 0 && initial.deploys === 0 && initial.invB === 'rock:1,torch:1' && /build_plan:1/.test(initial.invA) && /stone_axe:1/.test(initial.invA) && /stone_pickaxe:1/.test(initial.invA),
        { firstA, firstB, mixedConcurrent: log.mixedConcurrent, maxClaims: log.maxClaims, firstTickClaims: log.firstTickClaims, targetDoubleClaims: log.targetDoubleClaims, hA, hB, initial, freshInv: invStr(fresh) });
      check('BP1b the equipped member really INSTALLS a site foundation before the raw member finishes their own bootstrap, while the raw member\'s every pre-kit order stays a bootstrap order: 17 rock tree hits + 6 rock stone-node hits, then own build_plan + Stone Axe + Stone Pickaxe crafts/equips; the raw member never runs shared work before owning plan + both tools',
        !!firstBFoundation && firstBFoundation.botHadKit === true && firstBFoundation.tick < hB.firstKitTick && firstBFoundation.tick > 0 &&
        rawOrders.every((o) => o.tick >= hB.firstKitTick || BOOTSTRAP_KINDS.has(o.kind)) &&
        rawOrders.some((o) => o.kind === 'bootstrap_wood') && rawOrders.some((o) => o.kind === 'bootstrap_stone') && rawOrders.some((o) => o.kind === 'bootstrap_craft' && o.key === 'bootstrap:craft:build_plan') && rawOrders.some((o) => o.kind === 'bootstrap_craft' && o.key === 'bootstrap:craft:tools') &&
        bm['fresh-b'] && bm['fresh-b'].rockTreeHits === 17 && bm['fresh-b'].rockStoneHits === 6 && bm['fresh-b'].completedAt && bm['fresh-b'].toolsCrafted.slice().sort().join(',') === 'stone_axe,stone_pickaxe' &&
        bm['ready-a'] && bm['ready-a'].completedAt && hB.firstKitTick !== null && hasKit(fresh) && hasKit(ready) &&
        firstA.kind === 'gather' && !BOOTSTRAP_KINDS.has(firstA.kind),
        { firstBFoundation, hB, hA, rawOrderKinds: rawOrders.map((o) => o.tick + ':' + o.kind), bm, readyInv: invStr(ready), freshInv: invStr(fresh), firstA: firstA && { tick: firstA.tick, kind: firstA.kind, steps: firstA.steps } });
      check('BP1d /buildstatus reports the mixed state honestly while it is happening: snapshot crewInfo marks ready-a bootstrapped (missingTools []) and fresh-b still bootstrapping (both tools missing), and the text names ready-a as already equipped and working while fresh-b is still rock-only gathering for its own kit',
        !!mid && mid.crewInfo.length === 2 &&
        mid.crewInfo.some((c) => c.id === 'ready-a' && c.bootstrapped === true && c.missingTools.length === 0) &&
        mid.crewInfo.some((c) => c.id === 'fresh-b' && c.bootstrapped === false && c.missingTools.slice().sort().join(',') === 'stone_axe,stone_pickaxe') &&
        /Crew \(2\):/.test(mid.text) && /ready-a already equipped and working/.test(mid.text) && /fresh-b still rock-only gathering/.test(mid.text) &&
        mid.claims.some((c) => /^ready-a:gather$/.test(c)) && mid.claims.some((c) => /^fresh-b:bootstrap_wood$/.test(c)),
        { mid });
      kitHandoutCheck('BP2a', r, log, res, ['fresh-b']);
      completionCheck('BP1c', r, site, crew, res);
    }

    // =====================================================================
    // BP3: all-bootstrapping crew — both raw starters bootstrap themselves.
    // =====================================================================
    {
      const r = mk('bootstrap_all_raw_crew', world);
      const crew = ['raw-a', 'raw-b'];
      spawnBot(r, 'raw-a', -1.6, 9, starterKit(), 'rock');
      spawnBot(r, 'raw-b', 1.6, 9, starterKit(), 'rock');
      r.enableActivities();
      const fx = makeSite(r, 'raw-a', crew, world);
      const site = fx.site;
      const log = instrument(r);
      const res = runCrew(r, site, log, 60000);
      log.status = site.status;
      const hA = res.histories['raw-a'], hB = res.histories['raw-b'];
      const firstA = log.orders.find((o) => o.botId === 'raw-a');
      const firstB = log.orders.find((o) => o.botId === 'raw-b');
      const preKit = log.orders.filter((o) => { const h = res.histories[o.botId]; return h && (h.firstKitTick === null || o.tick < h.firstKitTick); });
      const bm = site.stats.bootstrap.byBot || {};
      check('BP3a an ALL-bootstrapping crew still bootstraps first: both members\' first orders are ROCK-ONLY bootstrap_wood gathering with the starter Rock; every order either member starts before they personally own build_plan + both stone tools is a bootstrap_* order (no shared gather/install/craft/place starts for a raw member), and the first structural piece is installed only by an owner who already has their own kit',
        firstA && firstA.kind === 'bootstrap_wood' && firstA.steps.some((s) => s.type === 'equip' && s.tool === 'rock') && firstA.meta && firstA.meta.target &&
        firstB && firstB.kind === 'bootstrap_wood' && firstB.steps.some((s) => s.type === 'equip' && s.tool === 'rock') && firstB.meta && firstB.meta.target &&
        firstA.meta.target !== firstB.meta.target && preKit.length > 0 && preKit.every((o) => BOOTSTRAP_KINDS.has(o.kind)) &&
        preKit.some((o) => o.botId === 'raw-a') && preKit.some((o) => o.botId === 'raw-b') &&
        log.mixedConcurrent > 0 && log.targetDoubleClaims.length === 0 &&
        hA.firstKitTick !== null && hB.firstKitTick !== null &&
        res.firstInstall.tick >= 0 && res.firstInstall.ownerHadKit === true && res.firstInstall.ownerKitTick !== null && res.firstInstall.ownerKitTick < res.firstInstall.tick,
        { firstA: firstA && { tick: firstA.tick, kind: firstA.kind, key: firstA.key, target: firstA.meta && firstA.meta.target }, firstB: firstB && { tick: firstB.tick, kind: firstB.kind, key: firstB.key, target: firstB.meta && firstB.meta.target }, preKit: preKit.map((o) => o.tick + ':' + o.botId + ':' + o.kind), hA, hB, firstInstall: res.firstInstall, mixedConcurrent: log.mixedConcurrent, doubleClaims: log.targetDoubleClaims });
      check('BP3b both raw members complete their OWN rock-only bootstrap (each 17 rock tree hits + 6 rock stone-node hits -> 425 wood + 214 stone, then build_plan + both stone tools crafted/equipped personally) and then the crew completes the compact bunk with per-member bags and the real crew-code lock',
        bm['raw-a'] && bm['raw-a'].rockTreeHits === 17 && bm['raw-a'].rockStoneHits === 6 && bm['raw-a'].completedAt && bm['raw-a'].toolsCrafted.slice().sort().join(',') === 'stone_axe,stone_pickaxe' &&
        bm['raw-b'] && bm['raw-b'].rockTreeHits === 17 && bm['raw-b'].rockStoneHits === 6 && bm['raw-b'].completedAt && bm['raw-b'].toolsCrafted.slice().sort().join(',') === 'stone_axe,stone_pickaxe' &&
        site.stats.bootstrap.rockTreeHits === 34 && site.stats.bootstrap.rockStoneHits === 12 &&
        hA.firstKitTick !== null && hB.firstKitTick !== null && hasKit(r.agents.get('raw-a')) && hasKit(r.agents.get('raw-b')),
        { bm, total: site.stats.bootstrap, hA, hB, invA: invStr(r.agents.get('raw-a')), invB: invStr(r.agents.get('raw-b')) });
      kitHandoutCheck('BP2b', r, log, res, ['raw-a', 'raw-b']);
      completionCheck('BP3c', r, site, crew, res);
    }

    const failed = checks.filter((c) => !c).length;
    console.log('\n' + (failed ? 'FAILED ' + failed : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
    Date.now = realNow;
    terrain.sampleTerrain = origSampleTerrain;
    process.exit(failed ? 1 : 0);
  } catch (e) {
    console.error('UNEXPECTED EXCEPTION', e && e.stack || e);
    Date.now = realNow;
    terrain.sampleTerrain = origSampleTerrain;
    process.exit(1);
  }
})();
