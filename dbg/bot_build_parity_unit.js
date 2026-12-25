'use strict';
// Slice E parity probe â€” bot construction follows the PLAYER's rules.
//
// P1  Foundation height parity (ActionRuntime.build):
//     - free foundation top = local terrain max + 0.3 using the CLIENT's
//       terrainUnder sample set (vertices + centroid + edge mids, 0.5 m slope);
//     - a shared top is refused without an existing same-level foundation
//       within 4.5 m, and below the local nominal; once a same-level neighbour
//       exists the snapped/shared top is accepted only when ground max <=
//       level - 0.02, slope <= 0.9, level - ground max <= MAX_ABOVE_GROUND 1.5
//       and level >= local min;
//     - the centroid counts (narrow hill peak) and the 1.5 m / slope limits
//       really refuse the old loose "shared top up to relief 4.5" placements.
// P2  resolveBlueprintLevel: player-legal shared level + adjacency order;
//     too-steep/too-high blueprints are refused, and a real compact bunk on a
//     slope starts from the highest/local-nominal foundation (adjacency then
//     unlocks the downhill storage-host tile) and completes with the player
//     height rule, one bag, real code lock etc.
// P3  All living bodies are solid: a foundation/wall/floor/stairs/deployable
//     overlapping ANY living bot or player (including the placer itself) is
//     refused with `overlaps_entity`; real footprints (oriented boxes / circle
//     / polygons + vertical bands) are used, not the old circle/|dy|<2
//     shortcut; a body occupying the spot during wind-up aborts the impact;
//     floors overhead do not block a body below; there is NO push-out and the
//     placer's body is never moved by a placement. Furniture uses real
//     footprints (a 0.95x1.9 bag fits 1.0 m beside another bag, clips a wall
//     within its real footprint).
// P4  Mandatory real code locks in the ConstructionRuntime ledger:
//     - an installed but lock-less door is 'unlocked' (site not complete), the
//       bot must consume a real code_lock item through the real lock_door
//       action; without the item the door stays unlocked and the planner asks
//       for the real code_lock recipe (100 metal from metal_ore + fuel wood);
//     - removing/unlocking/changing the code reopens the site (lockReopens),
//       a mounted-but-unlocked lock or a stale code is fixed without minting a
//       new item; locks complete, reopen and survive export/restore;
//     - a 2-bot crew: one bot locks the door (authorized=[locker]), the other
//       authorizes through the real authorize_door action with the site's crew
//       code (no free authorization); the site only completes once every living
//       crew member is really authorized; each member owns/places one bag.
//
// Run: node dbg/bot_build_parity_unit.js
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const construction = require('../server/agents/construction');
const actionsRt = require('../server/agents/actions');
const { fitBlueprintToSite, blueprintDemand, resolveBlueprintLevel } = construction;
const blueprints = require('../server/base-blueprints');
const rules = require('../shared/game-rules');

const FLAT = 5, flat = () => FLAT;
const clone = (v) => JSON.parse(JSON.stringify(v));
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 6000); } catch (e) { return String(detail); } })()));
}
const count = (rec, id) => rec.inventory.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0);
const invString = (rec) => rec.inventory.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');

function mkRoom(name, heightAt = flat, cats = null, opts = {}) {
  const r = new Room(name); clearInterval(r.timer);
  r._msgs = []; r.broadcast = (m) => { r._msgs.push(m); };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt });
  const c = cats || { resources: [], trees: [], hemp: [] };
  r.enableWorldView({ heightAt, resources: c.resources || [], trees: c.trees || [], hemp: c.hemp || [] });
  for (const h of c.hemp || []) r.world.hemp.set(h.id, { alive: true, x: h.x, y: h.y - 0.025, z: h.z, scale: 1, yaw: h.yaw || 0 });
  // Lock/occupancy fixtures isolate the construction ledger from discovery
  // wandering (no autonomous explore when a raw gap appears).
  if (opts.noExplore && r.agents.discovery) r.agents.discovery.tick = () => {};
  return r;
}
function spawn(r, id, x, z, items = [], tool = 'axe', heightAt = flat) {
  r.spawnBot({ id, name: id, teamId: 'blue', position: [x, heightAt(x, z), z], yaw: 0, loadout: { tool, items: items.map((q) => ({ ...q })) } });
  return r.agents.get(id);
}
function give(rec, id, n) { const i = rec.inventory.findIndex((s) => !s); if (i >= 0) rec.inventory[i] = { id, count: n }; }
function advance(r, ms) { let left = Math.max(0, ms) / 1000; while (left > 1e-9) { const s = Math.min(left, 0.25); r.agents.actions.tick(s); left -= s; } }
function clockBegin() { const real = Date.now; const env = { real, fake: real() }; env.restore = () => { Date.now = real; }; Date.now = () => env.fake; return env; }
function step(r, env, ms = 100) { env.fake += ms; r.lastTick = env.fake - ms; r.tick(); }
function aim(r, id, p) { r.botAimAt(id, p); }
function placeBot(rec, x, z, y) { const p = rec.player; p.x = x; p.y = y; p.z = z; p.onGround = true; p.moving = false; p.speed = 0; }
function start(r, id, type, params) { return r.botAct(id, type, params); }
function last(r, id) { return r.botAction(id); }
function fail(r, id) { return last(r, id) || {}; }

(async () => {
  try {
    // =====================================================================
    // P1 foundation height parity (player placement rule)
    // =====================================================================
    {
      const slope = (x, z) => 5 + 0.08 * x;
      const r = mkRoom('parity_foundation_slope', slope);
      const bot = spawn(r, 'fbot', 12, 6, [{ id: 'build_plan', count: 1 }, { id: 'wood', count: 4000 }], 'axe', slope);
      const top = 6.14; // world x=9..12 slope terrain: 5 + 0.08*10.5 = 5.84 -> nominal 6.14
      const woodNow = () => count(bot, 'wood');
      // (a) shared top above local nominal at (12,0) with NO same-level neighbour
      placeBot(bot, 12, 6, slope(12, 6)); aim(r, 'fbot', [12, top, 0]);
      const w0 = woodNow();
      const early = start(r, 'fbot', 'build', { piece: 'foundation_sq', x: 12, z: 0, yaw: 0, top });
      check('P1a foundation parity: at tile (12,0) the free local nominal is 6.38; a different (shared-style) top 6.14 is refused bad_ground_fit while no adjacent same-level foundation exists (nearSame false, expected 6.38, got 6.14, local high 6.08), with a concrete player-rule detail; nothing is built or charged',
        early.ok === false && early.reason === 'bad_ground_fit' && early.detail && early.detail.checks && early.detail.checks.nearSame === false && early.detail.nearSame === null && Math.abs(early.detail.localHigh - 6.08) < 1e-6 && Math.abs(early.detail.expected - 6.38) < 1e-6 && r.world.builds.size === 0 && woodNow() === w0 && !r.agents.actions.isBusy('fbot'),
        { early, localHigh: early.detail && early.detail.localHigh, builds: r.world.builds.size });
      // (b) too low without a same-level neighbour
      const earlyLow = start(r, 'fbot', 'build', { piece: 'foundation_sq', x: 12, z: 0, yaw: 0, top: 5.5 });
      check('P1b foundation parity: a top below the local nominal and without a same-level neighbour is refused too (no bot-only lower level)',
        earlyLow.ok === false && earlyLow.reason === 'bad_ground_fit' && r.world.builds.size === 0 && woodNow() === w0, { earlyLow });
      // (c) the highest/local-nominal tile (9,0) is free-legal at 6.14
      placeBot(bot, 9, 6, slope(9, 6)); aim(r, 'fbot', [9, top, 0]);
      const first = start(r, 'fbot', 'build', { piece: 'foundation_sq', x: 9, z: 0, yaw: 0, top });
      advance(r, 700);
      const f1 = [...r.world.builds.values()][0];
      check('P1c foundation parity: the highest/local-nominal tile is free-placed at local terrain max + 0.3 (6.14), with a real build record and the shared material cost consumed',
        first.ok && fail(r, 'fbot').status === 'done' && f1 && f1.d.x === 9 && f1.d.z === 0 && Math.abs(f1.d.top - top) < 1e-9 && Math.abs(f1.d.bottom - (5.6 - 0.6)) < 1e-6 && r.world.builds.size === 1 && woodNow() === w0 - 200,
        { first, action: fail(r, 'fbot'), f1, wood: woodNow() });
      // (d) the snapped/shared top is accepted beside that same-level foundation
      const ruleBefore = actionsRt.foundationTopRule(blueprints.foundationPoly('foundation_sq', 12, 0, 0), 12, 0, top, slope, [f1]);
      const ruleNoNear = actionsRt.foundationTopRule(blueprints.foundationPoly('foundation_sq', 12, 0, 0), 12, 0, top, slope, []);
      placeBot(bot, 12, 6, slope(12, 6)); aim(r, 'fbot', [12, top, 0]);
      const second = start(r, 'fbot', 'build', { piece: 'foundation_sq', x: 12, z: 0, yaw: 0, top });
      advance(r, 700);
      const f2 = [...r.world.builds.values()].find((q) => q.d.x === 12 && q.d.z === 0);
      check('P1d foundation parity: the same shared top is accepted at the adjacent tile (3 m from the same-level foundation) even though it is below that tile\'s free local nominal (6.38): player shared/snapped rule (ground max 6.08 <= 6.14-0.02, slope 0.08, relief 0.06 <= 1.5, level >= local min 5.84); foundationTopRule reports mode=shared only with the neighbour',
        ruleNoNear.ok === false && ruleBefore.ok === true && ruleBefore.mode === 'shared' && second.ok && fail(r, 'fbot').status === 'done' && f2 && Math.abs(f2.d.top - top) < 1e-9 && Math.abs(f2.d.bottom - (5.84 - 0.6)) < 1e-6 && r.world.builds.size === 2,
        { ruleBefore, ruleNoNear, second, action: fail(r, 'fbot'), f2 });
      // (e) the shared top cannot rise above higher ground at the next tile
      placeBot(bot, 15, 6, slope(15, 6)); aim(r, 'fbot', [15, top, 0]);
      const hiGround = start(r, 'fbot', 'build', { piece: 'foundation_sq', x: 15, z: 0, yaw: 0, top });
      check('P1e foundation parity: a shared top is refused where the ground under the tile is higher than level-0.02 (tr.max 6.32 > 6.12), even beside a same-level foundation within 4.5 m',
        hiGround.ok === false && hiGround.reason === 'bad_ground_fit' && hiGround.detail.checks.nearSame === true && hiGround.detail.checks.sharedLevel === false && Math.abs(hiGround.detail.localHigh - 6.32) < 1e-6 && r.world.builds.size === 2,
        { hiGround });
    }
    {
      // Narrow hill: the centroid is the local high, so the CLIENT sample set
      // (which includes the centroid) gives nominal = 7.0 + 0.3 = 7.3.
      const hill = (x, z) => 5 + 2 * Math.exp(-((x - 9) * (x - 9) + z * z) / 0.8);
      const r = mkRoom('parity_foundation_hill', hill);
      const bot = spawn(r, 'hbot', 9, 6, [{ id: 'build_plan', count: 1 }, { id: 'wood', count: 2000 }], 'axe', hill);
      placeBot(bot, 9, 6, hill(9, 6)); aim(r, 'hbot', [9, 7.3, 0]);
      const fit = actionsRt.foundationTerrainFit(blueprints.foundationPoly('foundation_sq', 9, 0, 0), hill);
      const first = start(r, 'hbot', 'build', { piece: 'foundation_sq', x: 9, z: 0, yaw: 0, top: 7.3 });
      advance(r, 700);
      const f1 = [...r.world.builds.values()][0];
      check('P1f foundation parity uses the client terrainUnder sample set: a narrow peak under the tile CENTROID (h=7.0) makes the local max 7.0 and the player top 7.3; the free foundation is accepted and built at 7.3 (a dense-grid-only bot rule would disagree)',
        fit.ok && Math.abs(fit.high - 7.0) < 1e-9 && fit.low > 5.0 && fit.low < 5.02 && Math.abs(fit.nominal - 7.3) < 1e-9 && first.ok && fail(r, 'hbot').status === 'done' && f1 && Math.abs(f1.d.top - 7.3) < 1e-9,
        { fit, first, action: fail(r, 'hbot'), f1 });
      placeBot(bot, 12, 6, hill(12, 6)); aim(r, 'hbot', [12, 7.3, 0]);
      const adj = start(r, 'hbot', 'build', { piece: 'foundation_sq', x: 12, z: 0, yaw: 0, top: 7.3 });
      check('P1g foundation parity: MAX_ABOVE_GROUND 1.5 is enforced on the shared top â€” the adjacent tile whose local terrain max is 5.12 would sit 2.18 m below the shared 7.3 top, so it is refused (nearSame true, sharedLevel true, maxAboveGround false) instead of the old 4.5 m bot-only relief',
        adj.ok === false && adj.reason === 'bad_ground_fit' && adj.detail.checks.nearSame === true && adj.detail.checks.sharedLevel === true && adj.detail.checks.maxAboveGround === false && Math.abs(adj.detail.reliefAboveLocalMax - 2.18) < 0.01 && r.world.builds.size === 1,
        { adj });
    }
    {
      // Steep hill centred under tile (0,0): its centroid sample is the local
      // high (6.3 -> nominal 6.6) while the adjacent tile's ground max is only
      // 5.4975; both tiles' local slope is 0.919 > 0.9. Free placement ignores
      // slope; shared level must refuse slope > 0.9.
      const wave = (x, z) => 5 + 1.3 * Math.cos(Math.PI * x / 4);
      const r = mkRoom('parity_foundation_wave', wave);
      const bot = spawn(r, 'wbot', 0, 4, [{ id: 'build_plan', count: 1 }, { id: 'wood', count: 2000 }], 'axe', wave);
      placeBot(bot, 0, 4, wave(0, 4)); aim(r, 'wbot', [0, 6.6, 0]);
      const first = start(r, 'wbot', 'build', { piece: 'foundation_sq', x: 0, z: 0, yaw: 0, top: 6.6 });
      advance(r, 700);
      const f1 = [...r.world.builds.values()][0];
      const fit = actionsRt.foundationTerrainFit(blueprints.foundationPoly('foundation_sq', 0, 0, 0), wave);
      check('P1h foundation parity: a free foundation at its local nominal (6.6, centroid high 6.3) on a steep hill (local slope 0.919) is accepted - the player free placement rule does not use slope - with a real local terrain slope > 0.9',
        fit.ok && fit.slope > 0.9 && Math.abs(fit.nominal - 6.6) < 1e-9 && first.ok && fail(r, 'wbot').status === 'done' && f1 && Math.abs(f1.d.top - 6.6) < 1e-9,
        { fit, first, f1 });
      placeBot(bot, 3, 4, wave(3, 4)); aim(r, 'wbot', [3, 6.6, 0]);
      const adj = start(r, 'wbot', 'build', { piece: 'foundation_sq', x: 3, z: 0, yaw: 0, top: 6.6 });
      check('P1i foundation parity: the shared level beside that foundation is REFUSED because the local slope is 0.919 > MAX_SLOPE 0.9 even though nearSame, sharedLevel (5.4975 <= 6.58), maxAboveGround (1.1025 <= 1.5) and aboveLowest are all true',
        adj.ok === false && adj.reason === 'bad_ground_fit' && adj.detail.checks.nearSame === true && adj.detail.checks.sharedLevel === true && adj.detail.checks.maxAboveGround === true && adj.detail.checks.slope === false && adj.detail.localSlope > 0.9 && r.world.builds.size === 1,
        { adj });
    }    {
      // Blueprint level resolver.
      const bp = blueprints.generateBlueprint({ style: 'compact', seed: 'parity-level' });
      const flatL = resolveBlueprintLevel(bp, { x: 0, z: 0, yaw: 0 }, flat);
      const slope = (x, z) => 5 + 0.04 * x;
      const slopeL = resolveBlueprintLevel(bp, { x: 0, z: 0, yaw: 0 }, slope);
      // A compact bunk on a hill where the uphill tile is much higher: the
      // downhill tile is not player-legal at the shared top (relief > 1.5).
      const steepL = resolveBlueprintLevel(bp, { x: 0, z: 0, yaw: 0 }, (x, z) => 5 + 1.0 * x);
      check('P2a resolveBlueprintLevel: flat compact -> baseY 5.3 with both foundations in a legal order; on a 0.04 slope the shared level is the highest tile\'s local nominal (5.48) and the HIGHER (non-storage-host) tile foundation:c1r0 is placed first, unlocking the lower storage-host tile; a 1.0 slope makes the downhill foundation unplaceable at the shared top and is refused with the failing player-rule checks',
        flatL.ok && Math.abs(flatL.baseY - 5.3) < 1e-9 && flatL.order.length === 2 &&
        slopeL.ok && Math.abs(slopeL.baseY - 5.48) < 1e-9 && Math.abs(slopeL.peak - 5.18) < 1e-9 && slopeL.order[0] === 'foundation:c1r0' && slopeL.order[1] === 'foundation:c0r0' &&
        steepL.ok === false && steepL.reason === 'foundations_not_shared_level_placeable' && steepL.unplaceable.length >= 1 && steepL.unplaceable.some((u) => u.checks && (u.checks.maxAboveGround === false || u.checks.nearSame === false)),
        { flatL: flatL.ok && { baseY: flatL.baseY, order: flatL.order }, slopeL: slopeL.ok && { baseY: slopeL.baseY, order: slopeL.order }, steepL: { ok: steepL.ok, reason: steepL.reason, unplaceable: steepL.unplaceable } });
    }
    {
      // P2b: blueprint demand + per-bot bag assignment, without running a build.
      const bp = blueprints.generateBlueprint({ style: 'compact', seed: 'parity-crew' });
      const d1 = blueprintDemand(bp, 1), d4 = blueprintDemand(bp, 4);
      const r = mkRoom('parity_crew_slots', flat);
      for (const id of ['crewa', 'crewb', 'crewc', 'crewd']) spawn(r, id, 0, 10 + ['crewa', 'crewb', 'crewc', 'crewd'].indexOf(id), [{ id: 'build_plan', count: 1 }, { id: 'stone_axe', count: 1 }, { id: 'stone_pickaxe', count: 1 }]);
      r.enableActivities();
      const fit = fitBlueprintToSite(bp, { x: 0, z: 0 }, { sampler: flat });
      const res = r.createConstructionSite({ owner: 'crewa', crew: ['crewa', 'crewb', 'crewc', 'crewd'], blueprint: bp, placement: fit.placement, sources: { trees: [], resources: [], hemp: [] }, speed: 4 });
      const site = r.agents.constructions.get(res.siteId);
      const defs = r.agents.constructions._slotDefs(site);
      const bags = defs.filter((x) => x.bag);
      const bagSlots = res.snapshot.ledger.slots.filter((s) => s.type === 'sleeping_bag');
      check('P2b per-crew bags + real lock demand: a 4-bot compact crew still uses the UNCHANGED blueprint (1 required rest slot in the template/validation) but the ledger has 4 bag slots assigned to the 4 crew members in order (blueprint pose + 2 free ground-floor poses + 1 single-storey roof pose, all on the base) and 5 existing slot types + 3 extra bags = 8 slots; blueprintDemand(4) asks for 4 bags (120 cloth), 1 code_lock (100 metal -> metal_ore 100 + 167 fuel wood, real smelt), wood 5047, stone 1000; single builder still needs exactly 1 bag (cloth 30, wood 3787)',
        d1.sleepingBags === 1 && d1.items.sleeping_bag === 1 && d1.codeLocks === 1 && d1.rawNeeds.cloth === 30 && d1.rawNeeds.wood === 3787 && d1.rawNeeds.metal_ore === 100 && d1.items.code_lock === 1 &&
        d4.sleepingBags === 4 && d4.items.sleeping_bag === 4 && d4.items.code_lock === 1 && d4.rawNeeds.cloth === 120 && d4.rawNeeds.wood === 5047 && d4.rawNeeds.stone === 1000 && d4.rawNeeds.metal_ore === 100 &&
        blueprints.validateBlueprint(bp).ok && bp.slots.filter((s) => s.required && s.accepts.includes('sleeping_bag')).length === 1 &&
        res.ok && defs.length === 8 && bags.length === 4 && bags.map((b) => b.assignedBot).join(',') === 'crewa,crewb,crewc,crewd' && bags.map((b) => b.id).join(',') === 'sleeping-bag-required-1,sleeping-bag-required-1:2,sleeping-bag-required-1:3,sleeping-bag-required-1:4' &&
        bags.every((b) => b.hostPartId && ['foundation:c0r0', 'foundation:c1r0', 'roof:1:c0r0'].includes(b.hostPartId)) && bags.filter((b) => b.roof === true).length === 1 && bags.filter((b) => b.ground !== true && b.roof !== true).length === 3 &&
        bagSlots.length === 4 && bagSlots.every((s) => s.state === 'planned' && s.assignedBot === ['crewa', 'crewb', 'crewc', 'crewd'][s.bagIndex]) &&
        site.ledger.slots['door-main'].state === 'planned' && site.ledger.slots['door-main'].locked === false && site.ledger.required.sleepingBags === 4 && site.ledger.required.codeLocks === 1,
        { d1: { bags: d1.sleepingBags, raw: d1.rawNeeds, bagsItem: d1.items.sleeping_bag }, d4: { bags: d4.sleepingBags, raw: d4.rawNeeds }, defs: defs.map((x) => ({ id: x.id, type: x.type, bag: x.bag, assigned: x.assignedBot, host: x.hostPartId, roof: x.roof, pose: x.pose })), bagSlots, valid: blueprints.validateBlueprint(bp).ok, res: res.ok });
    }

    // =====================================================================
    // P2c real compact build on a slope: highest foundation first, then
    // adjacency; full player-rule completion.
    // =====================================================================
    {
      const slope = (x, z) => 5 + 0.04 * x;
      const resources = [];
      for (let i = 0; i < 8; i++) { const type = i % 2 === 0 ? 'stone' : 'metal'; const x = 26 + Math.floor(i / 2) * 4, z = -10 + i * 3; resources.push({ id: type + '-' + (92000 + i), type, x, y: slope(x, z), z, radius: 0.66 }); }
      const trees = [];
      for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5, x = -22 * Math.cos(a), z = 6 - 22 * Math.sin(a); trees.push({ index: 200 + i, x, y: slope(x, z), z, radius: 0.8, species: i % 2 }); }
      for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 + 0.3, x = 30 * Math.cos(a), z = 6 + 30 * Math.sin(a); trees.push({ index: 210 + i, x, y: slope(x, z), z, radius: 0.8, species: i % 2 }); }
      const hemp = [];
      for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + 0.35, x = 16 * Math.cos(a), z = 22 + 16 * Math.sin(a); hemp.push({ id: 'hemp-' + (450 + i), x, y: slope(x, z), z, radius: 0.5, scale: 1, yaw: i }); }
      const r = mkRoom('parity_slope_build', slope, { resources, trees, hemp });
      const bot = spawn(r, 'slope-builder', 0, 12, rules.starterInventory(), 'rock', slope);
      r.enableActivities();
      const bp = blueprints.generateBlueprint({ style: 'compact', seed: 'parity-slope-build' });
      const fit = fitBlueprintToSite(bp, { x: 0, z: 0 }, { sampler: slope });
      check('P2c fitBlueprintToSite on a 0.04 slope: the fitted compact bunk uses the PLAYER-LEGAL shared level (baseY 5.48 = highest client-sampled local terrain max 5.18 + 0.3, NOT a dense/relief level), and its placement order expands adjacency from the higher tile foundation:c1r0',
        fit.ok && Math.abs(fit.baseY - 5.48) < 1e-9 && Math.abs(fit.peak - 5.18) < 1e-9 && fit.order && fit.order[0] === 'foundation:c1r0' && fit.order.includes('foundation:c0r0'),
        { ok: fit.ok, reason: fit.reason, baseY: fit.baseY, peak: fit.peak, order: fit.order });
      const res = r.createConstructionSite({ owner: bot.id, blueprint: bp, placement: fit.placement, sources: { trees: trees.map((t) => t.index), resources: resources.map((x) => x.id), hemp: hemp.map((h) => h.id) }, speed: 2.8 });
      const site = r.agents.constructions.get(res.siteId);
      const env = clockBegin();
      let tick = -1, firstFoundation = null, firstOrder = null, badGround = 0, aBeforeB = false, buildsSeen = 0;
      try {
        for (let i = 0; i < 16000; i++) {
          if (site.status === 'complete') { tick = i; break; }
          step(r, env);
          if (!firstOrder) { const ev = site.ledger.events.find((e) => e.type === 'order_started' && e.kind === 'install_part'); if (ev) firstOrder = ev.label; }
          const owned = [...r.world.builds.values()].filter((b) => b.owner === bot.id);
          if (owned.length > buildsSeen) {
            buildsSeen = owned.length;
            for (const b of owned) {
              if (b.type === 'foundation_sq') {
                const isB = Math.abs(b.d.x - 3) < 1e-6 && Math.abs(b.d.z + 1.5) < 1e-6;
                if (!firstFoundation) firstFoundation = { isB, x: b.d.x, z: b.d.z, top: b.d.top };
                if (isB === false && !owned.some((q) => q.type === 'foundation_sq' && Math.abs(q.d.x - 3) < 1e-6 && Math.abs(q.d.z + 1.5) < 1e-6)) aBeforeB = true;
              }
            }
          }
          if (site.ledger.failures.some((f) => f.kind === 'install_part' && f.reason === 'bad_ground_fit')) badGround++;
        }
      } finally { env.restore(); }
      const snap = r.getConstructionSite(res.siteId);
      const owned = [...r.world.builds.values()].filter((b) => b.owner === bot.id);
      const fnds = owned.filter((b) => b.type === 'foundation_sq');
      const door = [...r.world.deployables.values()].find((d) => d.type === 'door');
      const bags = [...r.world.deployables.values()].filter((d) => d.type === 'sleeping_bag');
      check('P2d the slope compact bunk is built by the ordinary starter bot following the player foundation rule: the FIRST foundation order/record is the higher tile foundation:c1r0 (world centre 3,-1.5) at 5.48, even though the required storage chest\'s host is the lower tile foundation:c0r0; the lower tile is only built once its same-level neighbour exists; no foundation order fails with bad_ground_fit; both foundations end at the shared top 5.48; all 10 pieces + 5 deployables complete with the real code lock and one owned bag',
        res.ok && tick >= 0 && snap.status === 'complete' && snap.progress.partsInstalled === 10 && snap.progress.slotsInstalled === 5 && owned.length === 10 && fnds.length === 2 && fnds.every((f) => Math.abs(f.d.top - 5.48) < 1e-9) &&
        firstFoundation && firstFoundation.isB === true && Math.abs(firstFoundation.top - 5.48) < 1e-9 && aBeforeB === false && badGround === 0 && firstOrder && /foundation:c1r0/.test(firstOrder) &&
        door && door.data.lock && door.data.lock.locked === true && door.data.lock.code === site.lockCode && door.data.lock.authorized.includes(bot.id) &&
        bags.length === 1 && bags[0].owner === bot.id && snap.ledger.slots.find((s) => s.type === 'door').locked === true && snap.stats.ordersFailed === 0,
        { tick, status: snap.status, progress: snap.progress, stats: snap.stats && { o: snap.stats.ordersStarted, d: snap.stats.ordersDone, f: snap.stats.ordersFailed, smelts: snap.stats.smelts, crafts: snap.stats.crafts, locks: snap.stats.locksInstalled }, firstFoundation, firstOrder, aBeforeB, badGround, fnds: fnds.map((f) => ({ x: f.d.x, z: f.d.z, top: f.d.top, bottom: f.d.bottom })), failures: snap.ledger.failures.slice(-5), lastError: snap.ledger.lastError, gate: site.placement && { x: site.placement.x, z: site.placement.z, baseY: site.placement.baseY }, door: door && door.data, bags: bags.map((b) => ({ owner: b.owner, x: b.data.x, z: b.data.z, base: b.data.base })) });
    }

    // =====================================================================
    // P3 all living bodies are solid (real footprints, all bodies, no push-out)
    // =====================================================================
    {
      const r = mkRoom('parity_build_bodies', flat);
      const A = spawn(r, 'fba', 0, 6, [{ id: 'build_plan', count: 1 }, { id: 'wood', count: 3000 }]);
      const B = spawn(r, 'fbot', 30, 30, []);
      placeBot(A, 0, 6, 5); aim(r, 'fba', [0, 5.3, 0]);
      const w0 = count(A, 'wood');
      // another living bot inside the foundation footprint
      placeBot(B, 0, 0, 5);
      const other = start(r, 'fba', 'build', { piece: 'foundation_sq', x: 0, z: 0, yaw: 0, top: 5.3 });
      check('P3a a foundation may not rise through another living bot: with bot fb standing at the target centre the build is refused overlaps_entity (real footprint + vertical band), nothing is built or charged',
        other.ok === false && other.reason === 'overlaps_entity' && other.detail && other.detail.by === 'fbot' && r.world.builds.size === 0 && count(A, 'wood') === w0, { other });
      // a living human player body counts exactly the same
      placeBot(B, 30, 30, 5);
      r.world.players.set('human1', { id: 'human1', x: 0.8, y: 5, z: -0.5, alive: true, health: 100 });
      const human = start(r, 'fba', 'build', { piece: 'foundation_sq', x: 0, z: 0, yaw: 0, top: 5.3 });
      r.world.players.delete('human1');
      check('P3b the same foundation footprint occupied by a living human PLAYER is refused overlaps_entity too (all bodies, not just bots)',
        human.ok === false && human.reason === 'overlaps_entity' && human.detail && human.detail.by === 'human1' && r.world.builds.size === 0, { human });
      // the placer's own body is solid as well
      placeBot(A, 0, 0, 5); aim(r, 'fba', [0, 5.3, 0]);
      const self = start(r, 'fba', 'build', { piece: 'foundation_sq', x: 0, z: 0, yaw: 0, top: 5.3 });
      check('P3c the placer\'s OWN body is solid: standing on the foundation footprint refuses the build overlaps_entity (no self-exemption)',
        self.ok === false && self.reason === 'overlaps_entity' && self.detail && self.detail.by === 'fba' && r.world.builds.size === 0, { self });
      placeBot(A, 0, 6, 5); aim(r, 'fba', [0, 5.3, 0]);
      const okBuild = start(r, 'fba', 'build', { piece: 'foundation_sq', x: 0, z: 0, yaw: 0, top: 5.3 });
      advance(r, 700);
      const f1 = [...r.world.builds.values()][0];
      check('P3d with every body clear the same foundation builds normally at 5.3 with the real Wood cost',
        okBuild.ok && fail(r, 'fba').status === 'done' && f1 && f1.type === 'foundation_sq' && Math.abs(f1.d.top - 5.3) < 1e-9 && count(A, 'wood') === w0 - 200, { okBuild, f1, action: fail(r, 'fba') });

      // wall: another bot standing on the foundation 0.5 m from the wall edge
      placeBot(B, 0, -1.0, 5.3);
      placeBot(A, 0, 1.0, 5.3); aim(r, 'fba', [0, 4.3, -1.5]);
      const wallHit = start(r, 'fba', 'build', { piece: 'wall', hostUid: f1.uid, edge: 0 });
      check('P3e a wall may not spawn through another living bot: fb standing on the floor 0.5 m inside the wall line makes the wall build refused overlaps_entity by fb (old bot code had no body check for walls)',
        wallHit.ok === false && wallHit.reason === 'overlaps_entity' && wallHit.detail && wallHit.detail.by === 'fbot' && ![...r.world.builds.values()].some((b) => b.type === 'wall'), { wallHit });
      placeBot(B, 30, 30, 5);
      const wallOk = start(r, 'fba', 'build', { piece: 'wall', hostUid: f1.uid, edge: 0 });
      advance(r, 700);
      const wallRec = [...r.world.builds.values()].find((b) => b.type === 'wall');
      check('P3f with fb moved away the wall builds cleanly at the doorway/foundation edge', wallOk.ok && fail(r, 'fba').status === 'done' && wallRec && Math.abs(wallRec.d.cx) < 1e-6 && Math.abs(wallRec.d.cz + 1.5) < 1e-6, { wallOk, wallRec, action: fail(r, 'fba') });

      // floor: a body overlapping the slab band is refused; a body standing
      // underneath it on the ground floor is allowed (ceilings overhead).
      placeBot(A, 0, 1.0, 5.3); aim(r, 'fba', [0, 8.1, 0]);
      placeBot(B, 0, 0, 6.8); // feet base+1.5: body [6.8, 8.6] overlaps slab [8.1, 8.3]
      const floorHit = start(r, 'fba', 'build', { piece: 'floor_sq', hostUid: f1.uid, x: 0, z: 0, yaw: 0 });
      check('P3g a floor slab may not spawn through a body in its vertical band: fb\'s body [6.8, 8.6] overlaps the future slab [8.1, 8.3] on the same footprint -> overlaps_entity',
        floorHit.ok === false && floorHit.reason === 'overlaps_entity' && floorHit.detail && floorHit.detail.by === 'fbot', { floorHit });
      placeBot(B, 0, 0.5, 5.3); // standing under the future floor on the ground floor
      const floorOk = start(r, 'fba', 'build', { piece: 'floor_sq', hostUid: f1.uid, x: 0, z: 0, yaw: 0 });
      advance(r, 700);
      const floorRec = [...r.world.builds.values()].find((b) => b.type === 'floor_sq');
      check('P3h a body standing UNDER a future floor slab is not a conflict (player builds floors overhead): the floor builds at base+3 with fb and fa both below it, and neither body is moved',
        floorOk.ok && fail(r, 'fba').status === 'done' && floorRec && Math.abs(floorRec.d.top - 8.3) < 1e-9 && B.player.y === 5.3 && Math.abs(B.player.x) < 1e-9 && Math.abs(B.player.z - 0.5) < 1e-9,
        { floorOk, floorRec, action: fail(r, 'fba'), B: [B.player.x, B.player.y, B.player.z] });

      // stairs: a body standing in the L/U stair footprint blocks it.
      placeBot(B, 30, 30, 5);
      placeBot(A, 9, 6, 5); aim(r, 'fba', [9, 5.3, 0]);
      const f2start = start(r, 'fba', 'build', { piece: 'foundation_sq', x: 9, z: 0, yaw: 0, top: 5.3 });
      advance(r, 700);
      const f2 = [...r.world.builds.values()].find((b) => b.type === 'foundation_sq' && Math.abs(b.d.x - 9) < 1e-6);
      const sd = blueprints.stairDescriptor('u_stairs', { ...f2.d, maxY: f2.d.top }, 0, f2.nid);
      const p0 = sd.polys[0], sx = p0.reduce((s, q) => s + q[0], 0) / p0.length, sz = p0.reduce((s, q) => s + q[1], 0) / p0.length;
      placeBot(B, sx, sz, 5.3);
      placeBot(A, 14.5, 0, 5); aim(r, 'fba', [sd.cx, 6.3, sd.cz]);
      const stairHit = start(r, 'fba', 'build', { piece: 'u_stairs', hostUid: f2.uid, yaw: 0 });
      check('P3i L/U stairs may not spawn through a body inside their real multi-rectangle footprint: fb standing on the first flight makes the stair build refused overlaps_entity',
        f2start.ok && f2 && stairHit.ok === false && stairHit.reason === 'overlaps_entity' && stairHit.detail && stairHit.detail.by === 'fbot', { f2start, f2: !!f2, stairHit, sd: { cx: sd.cx, cz: sd.cz } });
      placeBot(B, 30, 30, 5);
      const stairOk = start(r, 'fba', 'build', { piece: 'u_stairs', hostUid: f2.uid, yaw: 0 });
      advance(r, 700);
      const stairRec = [...r.world.builds.values()].find((b) => b.type === 'u_stairs');
      check('P3j with the stair footprint clear the U stairs build cleanly with 18 real treads/landing', stairOk.ok && fail(r, 'fba').status === 'done' && stairRec && stairRec.d.treads.length === 18 && !!stairRec.d.land, { stairOk, stairRec: stairRec && { treads: stairRec.d.treads.length, land: !!stairRec.d.land }, action: fail(r, 'fba') });

      // impact revalidation: a body walking onto the spot during wind-up aborts it.
      const wBefore = count(A, 'wood');
      const buildsBeforeAbort = r.world.builds.size;
      placeBot(B, 30, 30, 5);
      placeBot(A, -9, 6, 5); aim(r, 'fba', [-9, 5.3, 0]);
      const pending = start(r, 'fba', 'build', { piece: 'foundation_sq', x: -9, z: 0, yaw: 0, top: 5.3 });
      advance(r, 300);
      placeBot(B, -9, 0, 5); // walks into the footprint during the 650 ms wind-up
      advance(r, 500);
      const aborted = fail(r, 'fba');
      check('P3k the impact revalidates live bodies: a bot that steps onto the foundation footprint during the 650 ms wind-up aborts the build with overlaps_entity, nothing is built or charged, and the other body is not pushed out',
        pending.ok && aborted.status === 'failed' && aborted.reason === 'overlaps_entity' && aborted.result && aborted.result.detail && aborted.result.detail.by === 'fbot' && r.world.builds.size === buildsBeforeAbort && count(A, 'wood') === wBefore && B.player.x === -9 && B.player.z === 0 && B.player.y === 5,
        { pending, aborted, builds: r.world.builds.size, wood: count(A, 'wood'), wBefore, B: [B.player.x, B.player.y, B.player.z] });
      placeBot(B, 30, 30, 5);
      const retry = start(r, 'fba', 'build', { piece: 'foundation_sq', x: -9, z: 0, yaw: 0, top: 5.3 });
      advance(r, 700);
      check('P3l once the spot is clear again the same foundation builds on retry', retry.ok && fail(r, 'fba').status === 'done' && r.world.builds.size === buildsBeforeAbort + 1 && [...r.world.builds.values()].some((b) => b.type === 'foundation_sq' && Math.abs(b.d.x + 9) < 1e-6 && Math.abs(b.d.top - 5.3) < 1e-9), { retry, action: fail(r, 'fba') });
    }
    {
      // Deployable placement: self/other bodies, real footprints, no push-out,
      // collider clipping; doors vs a body in the doorway.
      const r = mkRoom('parity_place_bodies', flat);
      const A = spawn(r, 'pba', 0, 6, [{ id: 'build_plan', count: 1 }, { id: 'wood', count: 500 }, { id: 'sleeping_bag', count: 3 }, { id: 'door', count: 1 }]);
      const B = spawn(r, 'pbb', 30, 30, []);
      placeBot(A, 0, 6, 5); aim(r, 'pba', [0, 5.3, 0]);
      start(r, 'pba', 'build', { piece: 'foundation_sq', x: 0, z: 0, yaw: 0, top: 5.3 }); advance(r, 700);
      const fnd = [...r.world.builds.values()][0];
      // self on the bag spot
      placeBot(A, 0, 0, 5.3); aim(r, 'pba', [0, 5.8, 0]);
      const selfBag = start(r, 'pba', 'place', { type: 'sleeping_bag', hostUid: fnd.uid, x: 0, z: 0, yaw: 0 });
      check('P3m a deployable may not be conjured inside the placer\'s own body: placing a sleeping bag while standing on it is refused overlaps_entity by the placer itself (no self-exemption, no push-out)',
        selfBag.ok === false && selfBag.reason === 'overlaps_entity' && selfBag.detail && selfBag.detail.by === 'pba' && count(A, 'sleeping_bag') === 3 && [...r.world.deployables.values()].filter((d) => d.type === 'sleeping_bag').length === 0, { selfBag });
      // another bot on the bag spot
      placeBot(A, 0.2, 1.2, 5.3); aim(r, 'pba', [-0.8, 5.8, -0.5]);
      placeBot(B, -0.8, -0.5, 5.3);
      const otherBag = start(r, 'pba', 'place', { type: 'sleeping_bag', hostUid: fnd.uid, x: -0.8, z: -0.5, yaw: 0 });
      check('P3n another living bot standing on the furniture footprint refuses the placement overlaps_entity by that bot (real box + vertical band)',
        otherBag.ok === false && otherBag.reason === 'overlaps_entity' && otherBag.detail && otherBag.detail.by === 'pbb' && count(A, 'sleeping_bag') === 3, { otherBag });
      placeBot(B, 30, 30, 5);
      const bag1 = start(r, 'pba', 'place', { type: 'sleeping_bag', hostUid: fnd.uid, x: -0.8, z: -0.5, yaw: 0 });
      advance(r, 500);
      const bagRec1 = [...r.world.deployables.values()].find((d) => d.type === 'sleeping_bag');
      check('P3o with every body clear the sleeping bag places successfully, consumes one real item, and the placer is NOT moved (no after-the-fact push-out): position stays exactly (0.2, 5.3, 1.2)',
        bag1.ok && fail(r, 'pba').status === 'done' && bagRec1 && count(A, 'sleeping_bag') === 2 && A.player.x === 0.2 && A.player.y === 5.3 && A.player.z === 1.2,
        { bag1, action: fail(r, 'pba'), bagRec1: bagRec1 && bagRec1.data, A: [A.player.x, A.player.y, A.player.z] });
      // real footprints: a second 0.95 x 1.9 bag 1.0 m away is allowed.
      placeBot(A, 0.2, 1.6, 5.3); aim(r, 'pba', [0.2, 5.8, -0.5]);
      const bag2 = start(r, 'pba', 'place', { type: 'sleeping_bag', hostUid: fnd.uid, x: 0.2, z: -0.5, yaw: 0 });
      advance(r, 500);
      const bags = [...r.world.deployables.values()].filter((d) => d.type === 'sleeping_bag');
      check('P3p furniture uses the real oriented footprint, not the old circle: two 0.95x1.9 sleeping bags with centres 1.0 m apart (0.05 m gap) are both accepted (the old r=0.95 + 0.28 circle would have rejected), each charged one item',
        bag2.ok && fail(r, 'pba').status === 'done' && bags.length === 2 && count(A, 'sleeping_bag') === 1 && Math.abs(bags[1].data.x - bags[0].data.x - 1.0) < 1e-9, { bag2, bags: bags.map((d) => ({ x: d.data.x, z: d.data.z, owner: d.owner })), inventory: invString(A) });
      // same spot overlap refused by the real boxes
      const bagOverlap = start(r, 'pba', 'place', { type: 'sleeping_bag', hostUid: fnd.uid, x: 0.2, z: -0.5, yaw: 0 });
      check('P3q a bag overlapping an existing bag by its real 0.95x1.9 footprint is refused overlaps_deployable without consuming the item',
        bagOverlap.ok === false && bagOverlap.reason === 'overlaps_deployable' && count(A, 'sleeping_bag') === 1, { bagOverlap });
    }
    {
      // Door placement vs a body standing in the doorway; no push-out.
      const r = mkRoom('parity_place_door', flat);
      const A = spawn(r, 'doa', 0, 6, [{ id: 'build_plan', count: 1 }, { id: 'wood', count: 1000 }, { id: 'door', count: 1 }, { id: 'code_lock', count: 1 }]);
      const B = spawn(r, 'dob', 30, 30, []);
      placeBot(A, 0, 6, 5); aim(r, 'doa', [0, 5.3, 0]);
      start(r, 'doa', 'build', { piece: 'foundation_sq', x: 0, z: 0, yaw: 0, top: 5.3 }); advance(r, 700);
      const fnd = [...r.world.builds.values()][0];
      placeBot(A, 0, 6, 5); aim(r, 'doa', [0, 4.3, 1.5]);
      start(r, 'doa', 'build', { piece: 'wall_doorway', hostUid: fnd.uid, edge: 2 }); advance(r, 700);
      const wall = [...r.world.builds.values()].find((b) => b.type === 'wall_doorway');
      placeBot(A, 0, 4.2, 5); aim(r, 'doa', [0, 6.3, 1.5]);
      placeBot(B, 0, 1.5, 5.3); // standing in the doorway
      const doorHit = start(r, 'doa', 'place', { type: 'door', hostUid: wall.uid });
      check('P3r a closed door panel may not be placed through a living bot standing in the doorway: the real 1.42x0.09x2.04 panel body check refuses overlaps_entity by that bot, no door item consumed',
        doorHit.ok === false && doorHit.reason === 'overlaps_entity' && doorHit.detail && doorHit.detail.by === 'dob' && count(A, 'door') === 1 && ![...r.world.deployables.values()].some((d) => d.type === 'door'), { doorHit });
      placeBot(B, 0, 0.6, 5.3); // 0.9 m inside: 0.855 m from the panel edge > 0.59 body radius
      const doorOk = start(r, 'doa', 'place', { type: 'door', hostUid: wall.uid });
      advance(r, 500);
      const doorRec = [...r.world.deployables.values()].find((d) => d.type === 'door');
      const panelClear = doorRec ? r.agents.actions._placeSolidConflict('door', doorRec.data.x, doorRec.data.z, doorRec.data.base, doorRec.data.yaw) : { reason: 'no_door' };
      check('P3s with the bot 0.9 m inside the doorway (in DOOR_REACH, clear of the real door panel footprint) the door places successfully; the nearby bot is NOT pushed out (stays at 0, 5.3, 0.6) and the real panel-vs-body test is clear',
        doorOk.ok && fail(r, 'doa').status === 'done' && doorRec && count(A, 'door') === 0 && B.player.x === 0 && B.player.y === 5.3 && B.player.z === 0.6 && panelClear === null,
        { doorOk, action: fail(r, 'doa'), doorRec: doorRec && doorRec.data, panelClear, B: [B.player.x, B.player.y, B.player.z] });
    }
    {
      // Furniture collider clip: a bag whose real (12 mm inset) footprint clips
      // a wall is refused; removing the wall allows the same pose.
      const r = mkRoom('parity_place_clip', flat);
      const A = spawn(r, 'crewa', 0, 6, [{ id: 'build_plan', count: 1 }, { id: 'wood', count: 1000 }, { id: 'sleeping_bag', count: 1 }]);
      placeBot(A, 0, 6, 5); aim(r, 'crewa', [0, 5.3, 0]);
      start(r, 'crewa', 'build', { piece: 'foundation_sq', x: 0, z: 0, yaw: 0, top: 5.3 }); advance(r, 700);
      const fnd = [...r.world.builds.values()][0];
      placeBot(A, 0, 0.5, 5.3); aim(r, 'crewa', [1.5, 4.3, 0]);
      start(r, 'crewa', 'build', { piece: 'wall', hostUid: fnd.uid, edge: 1 }); advance(r, 700);
      const wall = [...r.world.builds.values()].find((b) => b.type === 'wall');
      placeBot(A, -0.5, 1.0, 5.3); aim(r, 'crewa', [1.0, 5.8, 0]);
      const clip = start(r, 'crewa', 'place', { type: 'sleeping_bag', hostUid: fnd.uid, x: 1.0, z: 0, yaw: 0 });
      check('P3t furniture collider clip: bag at (1.0, 0) is fully supported by the foundation (all four corners inside) but its real 12 mm-inset footprint clips the real wall band on edge +X -> refused overlaps_build, item kept',
        clip.ok === false && clip.reason === 'overlaps_build' && clip.detail && clip.detail.by === wall.uid && count(A, 'sleeping_bag') === 1, { clip });
      r.world.builds.delete(wall.uid);
      const clear = start(r, 'crewa', 'place', { type: 'sleeping_bag', hostUid: fnd.uid, x: 1.0, z: 0, yaw: 0 });
      advance(r, 500);
      check('P3u with the wall gone the same supported pose places cleanly (one item consumed)', clear.ok && fail(r, 'crewa').status === 'done' && count(A, 'sleeping_bag') === 0, { clear, action: fail(r, 'crewa') });
    }

    // =====================================================================
    // P4 mandatory real code locks: cost, ledger completion, reopen/restore,
    // crew authorization through the real authorize_door action.
    // =====================================================================
    function lockFixture(name, withItem) {
      const r = mkRoom(name, flat, null, { noExplore: true });
      const bp = blueprints.generateBlueprint({ style: 'compact', seed: 'parity-lock' });
      const fit = fitBlueprintToSite(bp, { x: 0, z: 0 }, { sampler: flat });
      const bot = spawn(r, 'lockbot', 8, 10, [{ id: 'rock', count: 1 }, { id: 'torch', count: 1 }, { id: 'build_plan', count: 1 }, { id: 'stone_axe', count: 1 }, { id: 'stone_pickaxe', count: 1 }], 'axe');
      r.enableActivities();
      const res = r.createConstructionSite({ owner: bot.id, blueprint: bp, placement: fit.placement, sources: { trees: [], resources: [], hemp: [] }, speed: 4 });
      const site = r.agents.constructions.get(res.siteId);
      const mat = blueprints.materializeBlueprint(bp, { x: fit.placement.x, z: fit.placement.z, yaw: fit.placement.yaw, baseY: fit.placement.baseY, owner: bot.id });
      for (const b of mat.builds) r.world.builds.set(b.uid, b);
      for (const d of mat.deployables) r.world.deployables.set(d.uid, d);
      const chest = mat.deployables.find((d) => d.type === 'small_chest');
      if (withItem) chest.state.items[0] = { id: 'code_lock', count: 1 };
      r.agents.constructions.reconcile(site);
      r.agents.constructions.reconcile(site);
      const door = mat.deployables.find((d) => d.type === 'door');
      const env = clockBegin();
      return { r, bp, fit, bot, res, site, mat, chest, door, env };
    }
    function runTicks(fx, max, until) {
      let n = 0;
      for (; n < max; n++) { if (until && until()) break; step(fx.r, fx.env); }
      return n;
    }
    {
      // (a) no code_lock item: door stays unlocked, ledger NOT complete, the
      // planner demands the real code_lock item; adding the physical item lets
      // the bot consume it through lock_door and finish.
      const fx = lockFixture('parity_lock_cost', false);
      fx.r.agents.constructions.reconcile(fx.site);
      const started = fx.r.getConstructionSite(fx.res.siteId);
      const doorSlot0 = started.ledger.slots.find((s) => s.type === 'door');
      const needed0 = fx.site.ledger.remaining && fx.site.ledger.remaining.items;
      runTicks(fx, 220, null);
      const snapA = fx.r.getConstructionSite(fx.res.siteId);
      const doorA = fx.r.world.deployables.get(fx.door.uid);
      const doorSlotA = snapA.ledger.slots.find((s) => s.type === 'door');
      const remA = fx.site.ledger.remaining && fx.site.ledger.remaining.items;
      const planA = fx.site.ledger.remaining && fx.site.ledger.remaining.operations || [];
      check('P4a mandatory real code lock: a materialized base whose door has no lock is NOT complete â€” the door is physically installed yet its ledger slot is state "unlocked" (locked false, crewAuthorized false), no lock exists on the door, the real code_lock item was not invented or consumed, and the planner demands code_lock (and the real smelt:metal/metal_ore route) while no code_lock is available',
        started.status === 'active' && doorSlot0.state === 'unlocked' && doorSlot0.locked === false && doorSlot0.uid === fx.door.uid && started.progress.partsInstalled === 10 && started.progress.slotsInstalled === 4 &&
        doorA && !doorA.data.lock && snapA.status === 'active' && doorSlotA.state === 'unlocked' && doorSlotA.locked === false && remA && remA.code_lock === 1 && !remA.door &&
        planA.some((o) => o.kind === 'craft' && o.output === 'code_lock') && fx.r.world.deployables.get(fx.chest.uid).state.items.filter((s) => s && s.id === 'code_lock').length === 0,
        { started: { status: started.status, progress: started.progress, doorSlot0, rem: needed0 }, after: { status: snapA.status, doorSlotA, remA, planA: planA.map((o) => o.kind + ':' + (o.output || o.input)), doorLock: doorA && doorA.data.lock }, chest: fx.r.world.deployables.get(fx.chest.uid).state.items.filter(Boolean) });
      // Human supplies the real item: now the bot must walk over, consume it
      // through the real lock_door action and finish.
      fx.r.world.deployables.get(fx.chest.uid).state.items[0] = { id: 'code_lock', count: 1 };
      const ticksAfter = runTicks(fx, 1500, () => fx.r.agents.constructions.get(fx.res.siteId).status === 'complete');
      const snapB = fx.r.getConstructionSite(fx.res.siteId);
      const doorB = fx.r.world.deployables.get(fx.door.uid);
      const doorSlotB = snapB.ledger.slots.find((s) => s.type === 'door');
      const lockEvents = fx.r.agents.events.filter((e) => e.type === 'action:start' && e.action === 'lock_door');
      const chestItems = fx.r.world.deployables.get(fx.chest.uid).state.items.filter(Boolean);
      check('P4b the bot then performs the real lock_door action: it withdraws and CONSUMES the one physical code_lock item (chest no longer holds it), the door gets a real lock {locked:true, code: site.lockCode, authorized:[bot]}, the ledger slot becomes installed/locked/crewAuthorized and the site completes; the action cost is real (no item would have meant no lock)',
        ticksAfter < 1500 && snapB.status === 'complete' && doorB.data.lock && doorB.data.lock.locked === true && doorB.data.lock.code === snapB.lockCode && doorB.data.lock.authorized.length === 1 && doorB.data.lock.authorized[0] === fx.bot.id &&
        doorSlotB.state === 'installed' && doorSlotB.locked === true && doorSlotB.crewAuthorized === true && doorSlotB.uid === fx.door.uid &&
        chestItems.filter((s) => s.id === 'code_lock').length === 0 && lockEvents.length === 1 && lockEvents[0].botId === fx.bot.id && snapB.stats.locksInstalled === 1 && snapB.stats.lockReopens === 0 && snapB.stats.ordersFailed === 0 &&
        fx.r._msgs.some((m) => m.t === 'lock:set' && m.uid === fx.door.uid && m.by === fx.bot.id && m.lock && m.lock.locked === true && m.lock.code === snapB.lockCode),
        { ticksAfter, status: snapB.status, progress: snapB.progress, stats: { o: snapB.stats.ordersStarted, d: snapB.stats.ordersDone, f: snapB.stats.ordersFailed, l: snapB.stats.locksInstalled, r: snapB.stats.lockReopens }, doorLock: doorB.data.lock, doorSlotB, lockEvents: lockEvents.map((e) => e.botId), chestItems });
      const lockCode = snapB.lockCode;

      // (b) Reopen: a human removes the lock hardware -> slot unlocked, site
      // reopens, real code_lock required again; a new item is consumed.
      doorB.data.lock = null;
      step(fx.r, fx.env);
      const snapC = fx.r.getConstructionSite(fx.res.siteId);
      const doorSlotC = snapC.ledger.slots.find((s) => s.type === 'door');
      const remC = fx.site.ledger.remaining && fx.site.ledger.remaining.items;
      check('P4c reopening: removing the door lock hardware makes the next reconcile mark the slot "unlocked" again, reopen the complete site (status active, stats.reopened 1, stats.lockReopens 1, lock_missing event), keep the same physical door UID, and demand a fresh real code_lock item',
        snapC.status === 'active' && snapC.stats.reopened === 1 && snapC.stats.lockReopens === 1 && doorSlotC.state === 'unlocked' && doorSlotC.locked === false && doorSlotC.uid === fx.door.uid && !doorB.data.lock &&
        remC && remC.code_lock === 1 && fx.r.agents.constructions.get(fx.res.siteId).ledger.events.some((e) => e.type === 'lock_missing' && e.slotId === 'door-main' && e.uid === fx.door.uid),
        { status: snapC.status, stats: { reopened: snapC.stats.reopened, lockReopens: snapC.stats.lockReopens, locksInstalled: snapC.stats.locksInstalled }, doorSlotC, remC, events: fx.r.agents.constructions.get(fx.res.siteId).ledger.events.slice(-6) });
      fx.r.world.deployables.get(fx.chest.uid).state.items[0] = { id: 'code_lock', count: 1 };
      runTicks(fx, 1500, () => fx.r.agents.constructions.get(fx.res.siteId).status === 'complete');
      const snapD = fx.r.getConstructionSite(fx.res.siteId);
      check('P4d the reopened door is re-locked through the real lock_door action with a fresh consumed code_lock item; the SAME door UID is kept (not rebuilt), locksInstalled 2 and the site completes again',
        snapD.status === 'complete' && snapD.stats.locksInstalled === 2 && doorB.uid === fx.door.uid && doorB.data.lock && doorB.data.lock.locked === true && doorB.data.lock.code === lockCode && fx.r.world.deployables.get(fx.chest.uid).state.items.filter((s) => s && s.id === 'code_lock').length === 0,
        { status: snapD.status, stats: snapD.stats, lock: doorB.data.lock, chest: fx.r.world.deployables.get(fx.chest.uid).state.items.filter(Boolean) });

      // (c) mounted-but-unlocked hardware: only the code is set, NO new item.
      doorB.data.lock = { locked: false, code: null, authorized: [], side: 1 };
      step(fx.r, fx.env);
      const snapE = fx.r.getConstructionSite(fx.res.siteId);
      const remE = fx.site.ledger.remaining && fx.site.ledger.remaining.items;
      runTicks(fx, 1500, () => fx.r.agents.constructions.get(fx.res.siteId).status === 'complete');
      const snapF = fx.r.getConstructionSite(fx.res.siteId);
      check('P4e a mounted-but-unlocked lock (human cleared the code) reopens the site too, but no new code_lock item is demanded/crafted/consumed: the bot only re-sets the site code through lock_door; locksInstalled 3, same UID, complete',
        snapE.status === 'active' && snapE.stats.lockReopens === 2 && remE && remE.code_lock === undefined && snapF.status === 'complete' && snapF.stats.locksInstalled === 3 && doorB.data.lock && doorB.data.lock.locked === true && doorB.data.lock.code === lockCode && fx.r.world.deployables.get(fx.chest.uid).state.items.filter((s) => s && s.id === 'code_lock').length === 0,
        { snapE: { status: snapE.status, stats: snapE.stats, remE }, snapF: { status: snapF.status, stats: snapF.stats }, lock: doorB.data.lock, chest: fx.r.world.deployables.get(fx.chest.uid).state.items.filter(Boolean) });

      // (d) locked with a stale/wrong code: real unlock_door + lock_door, no item.
      const unlockPrior = fx.r.agents.events.filter((e) => e.type === 'action:start' && e.action === 'unlock_door').length;
      doorB.data.lock = { locked: true, code: '0000', authorized: ['intruder'], side: 1 };
      step(fx.r, fx.env);
      const snapG = fx.r.getConstructionSite(fx.res.siteId);
      const doorSlotG = snapG.ledger.slots.find((s) => s.type === 'door');
      const remG = fx.site.ledger.remaining && fx.site.ledger.remaining.items;
      runTicks(fx, 1800, () => fx.r.agents.constructions.get(fx.res.siteId).status === 'complete');
      const snapH = fx.r.getConstructionSite(fx.res.siteId);
      const unlockAfter = fx.r.agents.events.filter((e) => e.type === 'action:start' && e.action === 'unlock_door').length;
      check('P4f a door locked with a STALE code is not accepted as complete: slot unlocked (wrong_code), site reopens (lockReopens 3), no new item is needed; the bot clears the old hardware code with the real unlock_door action, re-locks with the site crew code (locksInstalled 4) and replaces the authorized list, keeping the same door UID',
        snapG.status === 'active' && snapG.stats.lockReopens === 3 && doorSlotG.state === 'unlocked' && doorSlotG.locked === false && remG && remG.code_lock === undefined && snapH.status === 'complete' && snapH.stats.locksInstalled === 4 && unlockAfter === unlockPrior + 1 &&
        doorB.data.lock && doorB.data.lock.locked === true && doorB.data.lock.code === lockCode && doorB.data.lock.authorized.length === 1 && doorB.data.lock.authorized[0] === fx.bot.id && fx.r.world.deployables.get(fx.chest.uid).state.items.filter((s) => s && s.id === 'code_lock').length === 0,
        { snapG: { status: snapG.status, stats: snapG.stats, remG, doorSlotG }, snapH: { status: snapH.status, stats: snapH.stats }, unlockPrior, unlockAfter, lock: doorB.data.lock });
      const savedAt = fx.r.agents.events.length;
      check('P4g all lock transitions are recorded on the site ledger (lock_installed x4, lock_missing x2, lockReopens 3) and none failed into an order error',
        snapH.stats.locksInstalled === 4 && snapH.stats.lockReopens === 3 && snapH.stats.ordersFailed === 0 && fx.r.agents.constructions.get(fx.res.siteId).ledger.events.filter((e) => e.type === 'lock_installed').length >= 1,
        { stats: snapH.stats, events: fx.r.agents.constructions.get(fx.res.siteId).ledger.events.filter((e) => /lock|reopen|complete/.test(e.type)) });

      // (e) export/restore: a completed locked site stays complete with the
      // same code and real lock; an unlocked/reopened site restores unlocked.
      const saved = clone(fx.r.exportState());
      const r2 = mkRoom('parity_lock_restore', flat, null, { noExplore: true });
      const okR = r2.restoreState(saved);
      const st2 = r2.agents.constructions.get(fx.res.siteId), snapR = r2.getConstructionSite(fx.res.siteId);
      const doorR = r2.world.deployables.get(fx.door.uid);
      const rEnv = clockBegin(); try { for (let i = 0; i < 6; i++) step(r2, rEnv); } finally { rEnv.restore(); }
      check('P4h export/restore keeps the lock part of completion: the restored site is complete with the same lockCode, the real door lock {locked, code, authorized} and ledger slot installed/locked/crewAuthorized; further ticks leave it complete and do not re-issue lock work',
        okR && st2 && snapR.status === 'complete' && snapR.lockCode === lockCode && doorR && doorR.data.lock && doorR.data.lock.locked === true && doorR.data.lock.code === lockCode && doorR.data.lock.authorized.includes(fx.bot.id) && snapR.ledger.slots.find((s) => s.type === 'door').state === 'installed' && snapR.ledger.slots.find((s) => s.type === 'door').locked === true && snapR.stats.locksInstalled === 4 && snapR.stats.lockReopens === 3 && r2.agents.events.filter((e) => e.type === 'action:start' && /lock_door|unlock_door/.test(e.action)).length === 0,
        { okR, status: snapR && snapR.status, lockCode: snapR && snapR.lockCode, doorLock: doorR && doorR.data.lock, slot: snapR && snapR.ledger.slots.find((s) => s.type === 'door'), stats: snapR && snapR.stats });
      // unlocked mid-work save -> restore stays not complete, then relocks.
      doorB.data.lock = null;
      step(fx.r, fx.env);
      const savedOpen = clone(fx.r.exportState());
      const r3 = mkRoom('parity_lock_restore_open', flat, null, { noExplore: true });
      const okO = r3.restoreState(savedOpen);
      const st3 = r3.agents.constructions.get(fx.res.siteId), snapO = r3.getConstructionSite(fx.res.siteId);
      const doorO = r3.world.deployables.get(fx.door.uid);
      const doorLock0Before = doorO && doorO.data.lock ? clone(doorO.data.lock) : null;
      const envO = clockBegin(); let doneO = false;
      try {
        for (let i = 0; i < 8 && !doneO; i++) { step(r3, envO); doneO = r3.agents.constructions.get(fx.res.siteId).status === 'complete'; }
      } finally { envO.restore(); }
      const snapO1 = r3.getConstructionSite(fx.res.siteId);
      // give the restored room the physical item and finish
      let ticksO = 0;
      if (!doneO) {
        r3.world.deployables.get(fx.chest.uid).state.items[0] = { id: 'code_lock', count: 1 };
        const envO2 = clockBegin();
        try { for (; ticksO < 1500; ticksO++) { if (r3.agents.constructions.get(fx.res.siteId).status === 'complete') break; step(r3, envO2); } } finally { envO2.restore(); }
      }
      const snapO2 = r3.getConstructionSite(fx.res.siteId);
      const doorO2 = r3.world.deployables.get(fx.door.uid);
      check('P4i an UNLOCKED mid-work save restores as active with the same physical door UID in state "unlocked" (not complete, no lock invented); after a fresh physical code_lock is supplied the restored site re-locks the SAME door through lock_door and completes with the saved crew code',
        okO && st3 && snapO.status === 'active' && snapO.lockCode === lockCode && snapO.ledger.slots.find((s) => s.type === 'door').state === 'unlocked' && snapO.ledger.slots.find((s) => s.type === 'door').uid === fx.door.uid && doorO && doorLock0Before === null && doneO === false && snapO2.status === 'complete' && doorO2.data.lock && doorO2.data.lock.locked === true && doorO2.data.lock.code === lockCode && doorO2.uid === fx.door.uid,
        { okO, snapO: snapO && { status: snapO.status, lockCode: snapO.lockCode, slot: snapO.ledger.slots.find((s) => s.type === 'door') }, doorLock0: doorLock0Before, doneO, ticksO, snapO2: snapO2 && { status: snapO2.status, stats: snapO2.stats }, lock2: doorO2 && doorO2.data.lock });
    }
    {
      // Crew authorization + per-member bag in a real 2-bot crew: one bot locks
      // the door with the item, the OTHER must authorize with the real
      // authorize_door action using the site's crew code.
      const r = mkRoom('parity_crew_auth', flat, null, { noExplore: true });
      const bp = blueprints.generateBlueprint({ style: 'compact', seed: 'parity-crew-auth' });
      const fit = fitBlueprintToSite(bp, { x: 0, z: 0 }, { sampler: flat });
      const crew = ['crewA', 'crewB'];
      spawn(r, 'crewA', 4, 8, [{ id: 'rock', count: 1 }, { id: 'torch', count: 1 }, { id: 'build_plan', count: 1 }, { id: 'stone_axe', count: 1 }, { id: 'stone_pickaxe', count: 1 }], 'axe');
      spawn(r, 'crewB', 1, 8, [{ id: 'rock', count: 1 }, { id: 'torch', count: 1 }, { id: 'build_plan', count: 1 }, { id: 'stone_axe', count: 1 }, { id: 'stone_pickaxe', count: 1 }], 'axe');
      r.enableActivities();
      const res = r.createConstructionSite({ owner: 'crewA', crew, blueprint: bp, placement: fit.placement, sources: { trees: [], resources: [], hemp: [] }, speed: 4 });
      const site = r.agents.constructions.get(res.siteId);
      // Materialize the structural shell + the blue-print bag owned by the lead
      // (crewA's own bag). crewB's bag is the extra slot and must be placed by
      // crewB itself; the chest holds the real sleeping bag + code_lock items.
      const mat = blueprints.materializeBlueprint(bp, { x: fit.placement.x, z: fit.placement.z, yaw: fit.placement.yaw, baseY: fit.placement.baseY, owner: 'crewA' });
      for (const b of mat.builds) r.world.builds.set(b.uid, b);
      for (const d of mat.deployables) r.world.deployables.set(d.uid, d);
      const chest = mat.deployables.find((d) => d.type === 'small_chest');
      chest.state.items[0] = { id: 'code_lock', count: 1 };
      chest.state.items[1] = { id: 'sleeping_bag', count: 1 };
      r.agents.constructions.reconcile(site); r.agents.constructions.reconcile(site);
      const door = mat.deployables.find((d) => d.type === 'door');
      const env = clockBegin();
      let completeAt = -1;
      try {
        for (let i = 0; i < 3000; i++) {
          step(r, env);
          if (r.agents.constructions.get(res.siteId).status === 'complete') { completeAt = i; break; }
        }
      } finally { env.restore(); }
      const snap = r.getConstructionSite(res.siteId);
      const lockSets = r._msgs.filter((m) => m.t === 'lock:set' && m.uid === door.uid);
      const lockAct = lockSets.find((m) => m.by && m.authorizedBy === undefined && m.lock && m.lock.locked === true);
      const locker = lockAct && lockAct.by;
      const other = crew.find((id) => id !== locker);
      const authAct = lockSets.find((m) => m.authorizedBy && m.authorizedBy === other);
      const actionStarts = r.agents.events.filter((e) => e.type === 'action:start');
      const lockStart = actionStarts.find((e) => e.action === 'lock_door' && e.botId === locker);
      const authStart = actionStarts.find((e) => e.action === 'authorize_door' && e.botId === other);
      const doorRec = r.world.deployables.get(door.uid);
      const lock = doorRec.data.lock;
      const bags = [...r.world.deployables.values()].filter((d) => d.type === 'sleeping_bag');
      const bagSlots = snap.ledger.slots.filter((s) => s.type === 'sleeping_bag');
      const doorSlot = snap.ledger.slots.find((s) => s.type === 'door');
      const chestItems = r.world.deployables.get(chest.uid).state.items.filter(Boolean);
      check('P4j real crew authorization: in a 2-bot crew the lock order is performed by ONE bot with the real lock_door action + the one physical code_lock item (its initial lock broadcast authorizes only itself); the OTHER crew member then walks to the locked door and is added to the real lock via the authorize_door action with the site crew code â€” the lock broadcast shows authorizedBy=other and both ids; no free authorization and no second item',
        completeAt >= 0 && snap.status === 'complete' && lockAct && locker && other && authAct && lockStart && authStart && lock && lock.locked === true && lock.code === snap.lockCode && lock.authorized.length === 2 && crew.every((id) => lock.authorized.includes(id)) &&
        authAct.lock.authorized.includes(other) && authAct.lock.authorized.includes(locker) && lockAct.lock.authorized.length === 1 && lockAct.lock.authorized[0] === locker && authAct.authorizedBy === other && lockStart.botId === locker && authStart.botId === other &&
        !actionStarts.some((e) => e.action === 'authorize_door' && e.botId === locker) && chestItems.filter((s) => s.id === 'code_lock').length === 0 && chestItems.filter((s) => s.id === 'sleeping_bag').length === 0 &&
        doorSlot.state === 'installed' && doorSlot.locked === true && doorSlot.crewAuthorized === true && doorSlot.missingCrew.length === 0 && crew.every((id) => doorSlot.lockAuthorized.includes(id)) && snap.stats.ordersFailed === 0,
        { completeAt, status: snap && snap.status, stats: snap && snap.stats, lockSets: lockSets.map((m) => ({ by: m.by, authorizedBy: m.authorizedBy, authorized: m.lock && m.lock.authorized })), lock, doorSlot, chestItems, actionStarts: actionStarts.filter((e) => /lock_door|authorize_door/.test(e.action)).map((e) => ({ action: e.action, botId: e.botId })) });
      check('P4k per-member bags in the 2-bot crew: the final base has TWO real sleeping bags â€” crewA\'s blueprint bag and crewB\'s extra ground-floor bag which crewB physically placed and owns; each ledger bag slot is assigned to its member and owned by that member',
        bags.length === 2 && bagSlots.length === 2 && bagSlots.every((s) => s.state === 'installed' && s.owner === s.assignedBot && s.assignedBot === crew[s.bagIndex]) && bags.some((b) => b.owner === 'crewA') && bags.some((b) => b.owner === 'crewB') && bags.every((b) => b.data && b.data.name === 'Sleeping Bag' && b.data.supportType === 'foundation_sq'),
        { bags: bags.map((b) => ({ uid: b.uid, owner: b.owner, x: b.data.x, z: b.data.z, base: b.data.base, host: b.data.supportType })), bagSlots });
      // A human clears one crew member's authorization: the site reopens and
      // that member re-authorizes through the real action again.
      const clearTarget = other;
      const savedCount = r.agents.events.filter((e) => e.type === 'action:start' && e.action === 'authorize_door' && e.botId === clearTarget).length;
      lock.authorized = lock.authorized.filter((id) => id !== clearTarget);
      const env3 = clockBegin();
      let reauthed = -1;
      try {
        step(r, env3);
        for (let i = 0; i < 2000; i++) {
          step(r, env3);
          const sl = r.agents.constructions.get(res.siteId).ledger.slots['door-main'];
          const lk = r.world.deployables.get(door.uid).data.lock;
          if (sl && sl.state === 'installed' && sl.crewAuthorized === true && lk && lk.authorized.includes(clearTarget) && r.agents.constructions.get(res.siteId).status === 'complete') { reauthed = i; break; }
        }
      } finally { env3.restore(); }
      const newAuths = r.agents.events.filter((e) => e.type === 'action:start' && e.action === 'authorize_door' && e.botId === clearTarget).length;
      const snapRe = r.getConstructionSite(res.siteId);
      check('P4l if a human clears one crew member from the door lock, the site reopens (crewAuthorized false) and that member re-runs the REAL authorize_door action with the site crew code; the lock is restored for both and the site completes again',
        reauthed >= 0 && newAuths === savedCount + 1 && snapRe.status === 'complete' && r.world.deployables.get(door.uid).data.lock.authorized.length === 2 && snapRe.stats.ordersFailed === 0,
        { reauthed, savedCount, newAuths, status: snapRe.status, authorized: r.world.deployables.get(door.uid).data.lock.authorized, stats: snapRe.stats });
    }
  } catch (e) {
    check('probe completed without unexpected exception', false, e && e.stack || String(e));
  }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
