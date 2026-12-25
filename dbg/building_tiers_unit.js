'use strict';
// Focused deterministic probe for the shared building-piece/tier manifest,
// authoritative costs/upgrades, hammer, door family, C4 thresholds and
// persistence of tiers. Run from the repository root:
//   node dbg/building_tiers_unit.js
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const { navWorldSignature } = require('../server/agents/nav-world');
const { fitBlueprintToSite, blueprintDemand } = require('../server/agents/construction');
const blueprints = require('../server/base-blueprints');
const rules = require('../shared/game-rules');
const P = require('../shared/building-pieces');
const config = require('../server/config');

let fails = 0, total = 0;
function check(name, ok, detail) {
  total++; if (!ok) fails++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 1400); } catch (e) { return String(detail); } })()));
}
const clone = (v) => JSON.parse(JSON.stringify(v));
const flat = () => 5;
const MULT = { foundation_sq: 1, foundation_tri: 0.5, wall: 1, wall_window: 0.5, wall_doorway: 0.5, floor_sq: 0.5, floor_tri: 0.25, stairs: 0.5, l_stairs: 0.5, u_stairs: 0.5, half_wall: 1 };
const BASE = { wood: { wood: 200 }, stone: { stone: 300 }, metal: { metal: 200 }, high_quality_metal: { high_quality_metal: 20 } };

function mk(name) {
  const r = new Room(name); clearInterval(r.timer);
  r.sent = []; r._msg = {};
  r.broadcast = (m) => { r.sent.push(m); if (m && m.t) r._msg[m.t] = (r._msg[m.t] || 0) + 1; };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: [], trees: [] });
  return r;
}
let seq = 0;
function addClient(r, inv) {
  const id = 'tester' + String(++seq).padStart(4, '0');
  const c = { id, name: 'Tier Tester', color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: 'Tier Tester', guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  r.join(c); c.sent.length = 0;
  c.profile.inventory = inv || new Array(30).fill(null);
  c.player.x = 0; c.player.y = 5; c.player.z = 4; c.player.alive = true; c.player.health = 100;
  return c;
}
const slot = (inv, id, count) => { const i = inv.findIndex((s) => !s); inv[i < 0 ? inv.length - 1 : i] = { id, count }; return inv; };
const invCount = (inv, id) => inv.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0);
function descriptor(type, nid, hostNid, extra = {}) {
  const poly = [[-1.5, -1.5], [1.5, -1.5], [1.5, 1.5], [-1.5, 1.5]].map(([x, z]) => [x, z + 2.5]);
  if (type === 'foundation_sq' || type === 'foundation_tri') return { type, x: 0, z: 2.5, cx: 0, cz: 2.5, yaw: 0, top: 5.3, bottom: 4.7, minY: 4.7, maxY: 5.3, poly, ...extra };
  const d = { type, x: 0, z: 2.5, cx: 0, cz: 2.5, yaw: 0, base: 5.3, top: 8.3, minY: 5.3, maxY: 8.3, ...extra };
  if (hostNid != null) { if (type === 'wall' || type === 'wall_window' || type === 'wall_doorway' || type === 'stairs') d.fid = hostNid; else if (type === 'l_stairs' || type === 'u_stairs') d.sup = hostNid; else d.fid = hostNid; }
  if (type === 'wall_window' || type === 'wall_doorway') d.mid = [0, 2.5];
  return d;
}
function addBuild(r, c, type, nid, hostNid, extra) {
  r.handleOp(c, { op: 'build:add', nid, d: descriptor(type, nid, hostNid, extra) });
  return r.world.builds.get(c.id + ':b' + nid);
}
const placeInv = () => { const inv = new Array(30).fill(null); slot(inv, 'build_plan', 1); slot(inv, 'wood', 9000); return inv; };

// ---------------- 1. Manifest completeness / costs / thresholds ----------------
{
  check('manifest: 11 structural ids x 4 tiers in fixed order (half_wall appended as the 11th, wall-like at half height), every tier descriptor complete',
    P.PIECES.length === 11 && P.PIECES[10].id === 'half_wall' && P.TIERS.map((t) => t.id).join(',') === 'wood,stone,metal,high_quality_metal' &&
    P.TIERS.every((t) => t.name && t.baseCost > 0 && t.resource && t.palette && Number.isInteger(t.c4Hits)) &&
    P.PIECES.every((p) => p.id && p.name && p.desc && p.shape && p.builder && p.lod) &&
    P.pieceDef('wall').shape === 'wall' && P.pieceDef('wall_window').shape === 'wall' && P.pieceDef('wall_doorway').shape === 'wall' &&
    P.pieceDef('half_wall').shape === 'wall' && P.pieceDef('half_wall').name === 'Half Wall' && P.pieceDef('half_wall').height === 1.5);
  const detail = new Set(), lod = new Set();
  let allKeys = true;
  for (const p of P.PIECES) for (const t of P.TIERS) {
    if (!P.detailBuilderKey(p.id, t.id) || !P.lodBuilderKey(p.id)) allKeys = false;
    detail.add(P.detailBuilderKey(p.id, t.id)); lod.add(P.lodBuilderKey(p.id));
  }
  check('distinct high-detail builder key for all 44 piece/tier combos; one shared LOD key per piece', allKeys && detail.size === 44 && lod.size === 11, { detail: detail.size, lod: lod.size });
  let costsOk = true; const costRows = {};
  for (const p of P.PIECES) {
    if (P.pieceMultiplier(p.id) !== MULT[p.id]) costsOk = false;
    costRows[p.id] = {};
    for (const t of P.TIERS) {
      const base = BASE[t.id][t.resource];
      const want = base * MULT[p.id];
      const got = P.buildCost(p.id, t.id);
      costRows[p.id][t.id] = got;
      if (!got || got[t.resource] !== want || Object.keys(got).length !== 1 || !Number.isInteger(got[t.resource])) costsOk = false;
      if (P.buildCostAmount(p.id, t.id) !== want) costsOk = false;
      if (JSON.stringify(P.upgradeCost(p.id, t.id)) !== JSON.stringify(got)) costsOk = false;
    }
  }
  check('all 44 costs are integer-correct: Wood 200/100/50, Stone 300/150/75, Metal 200/100/50, HQM 20/10/5; Half Wall costs exactly the Wall cost at every tier (1x multiplier)', costsOk &&
    P.buildCost('foundation_sq', 'wood').wood === 200 && P.buildCost('wall', 'wood').wood === 200 && P.buildCost('foundation_tri', 'wood').wood === 100 &&
    P.buildCost('floor_tri', 'wood').wood === 50 && P.buildCost('floor_tri', 'stone').stone === 75 && P.buildCost('floor_tri', 'metal').metal === 50 &&
    P.buildCost('floor_tri', 'high_quality_metal').high_quality_metal === 5 && P.buildCost('u_stairs', 'stone').stone === 150 &&
    P.buildCost('wall', 'metal').metal === 200 && P.buildCost('wall', 'high_quality_metal').high_quality_metal === 20 &&
    ['wood', 'stone', 'metal', 'high_quality_metal'].every((t) => JSON.stringify(P.buildCost('half_wall', t)) === JSON.stringify(P.buildCost('wall', t))) &&
    P.buildCost('half_wall', 'wood').wood === 200 && P.buildCost('half_wall', 'stone').stone === 300 && P.buildCost('half_wall', 'metal').metal === 200 && P.buildCost('half_wall', 'high_quality_metal').high_quality_metal === 20, costRows);
  check('unspecified/future piece defaults to 0.5x multiplier and integer cost (base*0.5)', P.pieceMultiplier('future_piece') === 0.5 && P.pieceMultiplier('unknown') === 0.5 &&
    P.buildCost('future_piece', 'wood').wood === 100 && P.buildCost('future_piece', 'stone').stone === 150 && P.buildCost('future_piece', 'high_quality_metal').high_quality_metal === 10 &&
    P.buildCost('wall', 'not_a_tier') === null && P.validateManifest().length === 0);
  check('exactly one shared C4 threshold table: structural 1/2/4/8, deployable doors 1/1/2',
    P.TIERS.map((t) => P.buildC4Hits(t.id)).join(',') === '1,2,4,8' && P.buildC4Hits(undefined) === 1 &&
    P.isDoorType('door') && P.isDoorType('metal_door') && P.isDoorType('armored_door') && !P.isDoorType('wall') &&
    P.doorC4Hits('door') === 1 && P.doorC4Hits('metal_door') === 1 && P.doorC4Hits('armored_door') === 2);
  check('old BUILD_COSTS / global C4 constants retired; all piece metadata lives in the manifest',
    rules.BUILD_COSTS === undefined && rules.C4_BUILD_DAMAGE === undefined && rules.C4_DOOR_DAMAGE === undefined && P.PIECES.length === 11 && P.DEFAULT_PIECE_MULTIPLIER === 0.5);
  check('manifest validator catches a malformed future row (missing LOD, non-integer derived cost)',
    P.validateManifest([{ id: 'bad_row', multiplier: 0.33, shape: 'bad_row' }]).length >= 2 && P.validateManifest([{ id: 'new_row', multiplier: 0.5, shape: 'new_row', lod: 'new_row' }]).length === 0);
}

// ---------------- 2. Hammer + door recipes / labels / tab ---------------------
{
  const rec = (id) => rules.CRAFT_RECIPES.find((r) => r.id === id);
  const hammer = rec('hammer');
  check('hammer: reusable stack-1 tool item, 100-wood Construction recipe, default 5 s, no durability field, never consumed by upgrade',
    rules.ITEMS.hammer && rules.ITEMS.hammer.name === 'Hammer' && rules.ITEMS.hammer.stack === 1 && rules.ITEMS.hammer.durability === undefined &&
    hammer && hammer.category === 'construction' && hammer.outId === 'hammer' && hammer.outCount === 1 && hammer.cost.wood === 100 && Object.keys(hammer.cost).length === 1 && hammer.timeMs === 5000 &&
    rules.CRAFT_RECIPES.length === 27 && rules.CRAFT_RECIPES.filter((r) => r.outId === 'hammer').length === 1);
  const d = rec('door'), md = rec('metal_door'), ad = rec('armored_door');
  check('door family: Wood Door door=300 wood, Metal Door=250 metal, Armored Door=25 HQM; Construction tab, outCount 1, default time',
    rules.ITEMS.door.name === 'Wood Door' && rules.ITEMS.metal_door.name === 'Metal Door' && rules.ITEMS.armored_door.name === 'Armored Door' &&
    [rules.ITEMS.door, rules.ITEMS.metal_door, rules.ITEMS.armored_door].every((i) => i.category === 'deployable') &&
    d.label === 'Wood Door' && JSON.stringify(d.cost) === '{"wood":300}' && d.category === 'construction' && d.outCount === 1 && d.timeMs === 5000 &&
    md.label === 'Metal Door' && JSON.stringify(md.cost) === '{"metal":250}' && md.category === 'construction' && md.outCount === 1 &&
    ad.label === 'Armored Door' && JSON.stringify(ad.cost) === '{"high_quality_metal":25}' && ad.category === 'construction' && ad.outCount === 1 &&
    [d, md, ad].every((r) => r.outId === r.id), { d, md, ad });
}

// ---------------- 3. Human placement authority + cost parity ----------------
{
  const r = mk('tiers_place');
  const c = addClient(r, placeInv());
  const types = P.PIECES.map((p) => p.id);
  const nidOf = { foundation_sq: 1, foundation_tri: 2, wall: 3, wall_window: 4, wall_doorway: 5, floor_sq: 6, floor_tri: 7, stairs: 8, l_stairs: 9, u_stairs: 10, half_wall: 11 };
  let allOk = true; const before = invCount(c.profile.inventory, 'wood'); let spent = 0;
  for (const type of types) {
    const host = (type === 'foundation_sq' || type === 'foundation_tri') ? null : (type === 'floor_tri' ? 2 : 1);
    const got = addBuild(r, c, type, nidOf[type], host);
    const cost = P.buildCost(type, 'wood').wood;
    if (!got || got.tier !== 'wood' || invCount(c.profile.inventory, 'wood') !== before - spent - cost) { allOk = false; break; }
    spent += cost; 
  }
  check('human build:add accepts every manifest piece, charges the shared Wood cost atomically, tags tier=wood, keeps the reusable plan',
    allOk && r.world.builds.size === 11 && spent === 1350 && invCount(c.profile.inventory, 'build_plan') === 1 && invCount(c.profile.inventory, 'wood') === before - 1350 &&
    r._msg['build:add'] === 11 && c.sent.filter((m) => m.t === 'inventory:set' && m.reason === 'build:add').length === 11 &&
    [...r.world.builds.values()].every((b) => b.tier === 'wood'), { spent, inv: c.profile.inventory.filter(Boolean), msg: r._msg });
  check('bot build cost uses the same shared table for every piece (_buildMissing parity) and the compact bot blueprint demand includes the mandatory items, stone-tool bootstrap, real cloth and the mandatory code_lock (100 metal from 100 metal_ore + 167 fuel wood, real smelt)',
    P.PIECES.every((p) => {
      const rec = { inventory: new Array(30).fill(null) };
      const miss = r.agents.actions._buildMissing(rec, p.id);
      return Object.keys(miss).length === 1 && miss.wood === P.buildCost(p.id, 'wood').wood;
    }) && (() => {
      const bp = blueprints.generateBlueprint({ style: 'compact', seed: 'b-hut' });
      const d = blueprintDemand(bp);
      const outs = d.operations.filter((o) => o.kind === 'craft').map((o) => o.output);
      return d.ok && d.rawNeeds.wood === 3787 && d.rawNeeds.stone === 400 && d.rawNeeds.cloth === 30 && d.rawNeeds.metal_ore === 100 && d.sleepingBags === 1 && d.codeLocks === 1 && d.operations.some((o) => o.kind === 'smelt' && o.output === 'metal') &&
        ['build_plan', 'stone_axe', 'stone_pickaxe', 'door', 'small_chest', 'furnace', 'sleeping_bag', 'tool_cupboard', 'code_lock'].every((x) => outs.includes(x)) &&
        d.bootstrap.wood.hits === 17 && d.bootstrap.wood.harvested === 425 && d.bootstrap.stone.hits === 6 && d.bootstrap.stone.harvested === 214 &&
        d.harvest.wood.tool === 'stone_axe' && d.harvest.wood.need === 3362 && d.harvest.wood.hits === 90 && d.harvest.stone.tool === 'stone_pickaxe' && d.harvest.stone.hits === 4 &&
        d.harvest.cloth.hempPlants === 3 && d.harvest.cloth.need === 30;
    })(), c.profile.inventory.filter(Boolean));
  // Insufficient resources: no world change and no charge.
  const r2 = mk('tiers_place_insuff'); const c2 = addClient(r2, placeInv());
  c2.profile.inventory = new Array(30).fill(null); slot(c2.profile.inventory, 'build_plan', 1); slot(c2.profile.inventory, 'wood', 199);
  const invBefore = clone(c2.profile.inventory);
  r2.handleOp(c2, { op: 'build:add', nid: 1, d: descriptor('foundation_sq', 1) });
  const rej = c2.sent.find((m) => m.t === 'build:rejected');
  check('insufficient resources: build:add rejects with missing_materials, world unchanged, inventory untouched, no plan consumed',
    r2.world.builds.size === 0 && JSON.stringify(c2.profile.inventory) === JSON.stringify(invBefore) && invCount(c2.profile.inventory, 'wood') === 199 &&
    invCount(c2.profile.inventory, 'build_plan') === 1 && rej && rej.reason === 'missing_materials' && !r2.sent.some((m) => m.t === 'build:add' && !r2._override), { rej });
  // Missing plan.
  const r3 = mk('tiers_place_noplan'); const c3 = addClient(r3, placeInv()); c3.profile.inventory = new Array(30).fill(null); slot(c3.profile.inventory, 'wood', 900);
  r3.handleOp(c3, { op: 'build:add', nid: 1, d: descriptor('foundation_sq', 1) });
  check('missing reusable build_plan rejects (no free placement, no charge)',
    r3.world.builds.size === 0 && invCount(c3.profile.inventory, 'wood') === 900 && c3.sent.some((m) => m.t === 'build:rejected' && m.reason === 'missing_build_plan'));
  // Invalid support and unknown piece.
  const r4 = mk('tiers_place_bad'); const c4 = addClient(r4, placeInv());
  r4.handleOp(c4, { op: 'build:add', nid: 1, d: { type: 'wall', fid: 99, cx: 0, cz: 0, yaw: 0, base: 5, top: 8, poly: [[0, 0], [1, 0], [1, 1]] } });
  r4.handleOp(c4, { op: 'build:add', nid: 2, d: { type: 'throne', cx: 0, cz: 0, yaw: 0 } });
  check('server validates placement shape/support and piece id against the manifest (invalid/unknown rejected, nothing charged)',
    r4.world.builds.size === 0 && invCount(c4.profile.inventory, 'wood') === 9000 &&
    c4.sent.some((m) => m.t === 'build:rejected' && m.reason === 'invalid_support') && c4.sent.some((m) => m.t === 'build:rejected' && m.reason === 'unsupported_piece'));
}

// ---------------- 4. Authoritative hammer upgrade semantics ------------------
{
  const r = mk('tiers_upgrade'); const c = addClient(r, placeInv()); const c2 = addClient(r, new Array(30).fill(null));
  const f = addBuild(r, c, 'foundation_sq', 1, null);
  r.world.builds.get(c.id + ':b1').c4Damage = 3; // accumulated damage must reset on upgrade
  const inv = c.profile.inventory; slot(inv, 'hammer', 1); slot(inv, 'metal', 500); slot(inv, 'stone', 500); slot(inv, 'high_quality_metal', 25); slot(inv, 'wood', 1000);
  const c2inv = c2.profile.inventory; slot(c2inv, 'hammer', 1); slot(c2inv, 'metal', 200);
  // Position the upgrader's eyes close to the foundation (top 5.3 bottom 4.7, center y 5.0).
  c.player.x = 0; c.player.y = 5.0; c.player.z = 5.2; c.player.alive = true; c.player.health = 100;
  // NavWorld must not be rebuilt by a tier change.
  const navBefore = r.getNavWorld(), navRev = navBefore.revision, navSig = navWorldSignature(r);
  r.sent.length = 0; r._msg = {};
  const uid = c.id + ':b1';
  r.handleOp(c, { op: 'build:upgrade', uid, tier: 'metal' });
  const b = r.world.builds.get(uid);
  check('upgrade wood->metal: full destination cost (200 metal), no wood refund, same UID/owner/links, c4Damage reset, tier=metal, plan+hammer kept',
    b && b.tier === 'metal' && b.c4Damage === 0 && b.uid === uid && b.owner === c.id && b.d === f.d && b.nid === 1 &&
    invCount(inv, 'metal') === 300 && invCount(inv, 'wood') === 9800 && invCount(inv, 'hammer') === 1 && invCount(inv, 'stone') === 500 && invCount(inv, 'build_plan') === 1,
    { b, inv: inv.filter(Boolean) });
  check('upgrade broadcasts only build:tier and an inventory:set charge (no build:remove/build:add pair, no gibs/removal events)',
    r._msg['build:tier'] === 1 && r._msg['build:remove'] === undefined && r._msg['build:add'] === undefined &&
    r.sent.some((m) => m.t === 'build:tier' && m.uid === uid && m.tier === 'metal' && m.by === c.id) &&
    c.sent.some((m) => m.t === 'inventory:set' && m.reason === 'build:upgrade' && m.cost && m.cost.metal === 200), r._msg);
  check('tier change leaves NavWorld instance/revision/signature untouched (no nav rebuild/invalidation)',
    r.getNavWorld() === navBefore && r.getNavWorld().revision === navRev && navWorldSignature(r) === navSig && r.agents.terrains === undefined, { rev: navBefore.revision, now: r.getNavWorld().revision });
  const revAfter = r.getNavWorld().revision;
  // Lower/equal rejected and atomic.
  const invBefore = JSON.stringify(inv);
  r.handleOp(c, { op: 'build:upgrade', uid, tier: 'metal' });
  r.handleOp(c, { op: 'build:upgrade', uid, tier: 'wood' });
  r.handleOp(c, { op: 'build:upgrade', uid, tier: 'not_a_tier' });
  const rejects = c.sent.filter((m) => m.t === 'build:upgrade:rejected').map((m) => m.reason);
  check('lower/equal/invalid tiers are rejected atomically (tier_not_higher / invalid_tier), no cost and no extra broadcast',
    rejects.includes('tier_not_higher') && rejects.filter((x) => x === 'tier_not_higher').length === 2 && rejects.includes('invalid_tier') &&
    b.tier === 'metal' && invCount(inv, 'metal') === 300 && r._msg['build:tier'] === 1 && r.getNavWorld().revision === revAfter, { rejects });
  // Missing hammer.
  const noHam = c2.profile.inventory; noHam.forEach((s, i) => { if (s && s.id === 'hammer') noHam[i] = null; });
  r.handleOp(c2, { op: 'build:upgrade', uid, tier: 'high_quality_metal' });
  check('wrong tool: no hammer in inventory rejects missing_hammer with no cost/change',
    c2.sent.some((m) => m.t === 'build:upgrade:rejected' && m.reason === 'missing_hammer') && b.tier === 'metal' && invCount(noHam, 'metal') === 200);
  // Out of reach.
  slot(c2.profile.inventory, 'hammer', 1); c2.player.x = 0; c2.player.y = 5; c2.player.z = 60;
  r.handleOp(c2, { op: 'build:upgrade', uid, tier: 'high_quality_metal' });
  check('out-of-reach upgrade rejects too_far with no cost/change', c2.sent.some((m) => m.t === 'build:upgrade:rejected' && m.reason === 'too_far') && b.tier === 'metal' && invCount(c2.profile.inventory, 'metal') === 200);
  // Unaffordable skip tier: c2 (another player, in reach) only has 200 metal, no HQM.
  c2.player.x = 0; c2.player.y = 5; c2.player.z = 5.2;
  r.handleOp(c2, { op: 'build:upgrade', uid, tier: 'high_quality_metal' });
  check('unaffordable destination rejects missing_materials atomically (no partial charge, tier unchanged)',
    c2.sent.some((m) => m.t === 'build:upgrade:rejected' && m.reason === 'missing_materials') && b.tier === 'metal' && invCount(c2.profile.inventory, 'metal') === 200);
  // Anyone in reach with a hammer may upgrade someone else's piece; owner stays original; skip tiers allowed.
  slot(c2.profile.inventory, 'high_quality_metal', 25);
  r._msg = {};
  r.handleOp(c2, { op: 'build:upgrade', uid, tier: 'high_quality_metal' });
  check('anyone in reach with a hammer can upgrade another player\'s piece: skip metal->HQM, owner preserved, full 20 HQM charged, by=2nd player',
    b.tier === 'high_quality_metal' && b.owner === c.id && invCount(c2.profile.inventory, 'high_quality_metal') === 5 && invCount(c2.profile.inventory, 'metal') === 200 &&
    r._msg['build:tier'] === 1 && r.sent.filter((m) => m.t === 'build:tier').pop().by === c2.id, { tier: b.tier, inv: c2.profile.inventory.filter(Boolean), msg: r._msg });
  // Line of sight blocked by another placed piece.
  const r5 = mk('tiers_los'); const cl = addClient(r5, placeInv());
  const tf = addBuild(r5, cl, 'foundation_sq', 1, null);
  r5.world.builds.set('blocker', { uid: 'blocker', owner: 'someone', nid: 9, type: 'wall', tier: 'wood', d: { type: 'wall', cx: 0, cz: 3.8, mid: [0, 3.8], base: 4.7, top: 8, yaw: 0, minY: 4.7, maxY: 8.0, poly: [[-1.5, 3.67], [1.5, 3.67], [1.5, 3.93], [-1.5, 3.93]] } });
  const linv = cl.profile.inventory; slot(linv, 'hammer', 1); slot(linv, 'metal', 300);
  cl.player.x = 0; cl.player.y = 5; cl.player.z = 5.2;
  r5.handleOp(cl, { op: 'build:upgrade', uid: tf.uid, tier: 'metal' });
  check('line of sight is server-validated: an intervening structural piece rejects no_line_of_sight without charging',
    cl.sent.some((m) => m.t === 'build:upgrade:rejected' && m.reason === 'no_line_of_sight') && tf.tier === 'wood' && invCount(linv, 'metal') === 300);

  // ---------------- 5. Persistence + old saves --------------------------------
  slot(inv, 'high_quality_metal', 20);
  c.player.z = 5.2; c.player.x = 0; c.player.y = 5;
  r.world.builds.get(uid).c4Damage = 2; // surviving hits persist
  const exported = r.exportState();
  const recSaved = exported.builds.find((x) => x.uid === uid);
  const r6 = mk('tiers_restore'); r6.restoreState(clone(exported));
  const b6 = r6.world.builds.get(uid);
  check('export/restore preserves record tier and accumulated c4Damage with the same uid',
    recSaved.tier === 'high_quality_metal' && b6 && b6.tier === 'high_quality_metal' && b6.c4Damage === 2 && b6.uid === uid && b6.owner === c.id);
  const oldSave = clone(exported); delete oldSave.builds.find((x) => x.uid === uid).tier; delete oldSave.builds.find((x) => x.uid === uid).c4Damage;
  const r7 = mk('tiers_old_save'); r7.restoreState(oldSave);
  check('old saves without a tier field default to Wood with full new Wood durability (c4Damage undefined=0 hits)',
    r7.world.builds.get(uid).tier === 'wood' && r7.world.builds.get(uid).c4Damage === undefined && r7.world.builds.size === exported.builds.length);
}

// ---------------- 6. C4 per-tier structural and door thresholds -------------
{
  const r = mk('tiers_c4');
  const destroyHits = {};
  for (const t of P.TIERS) {
    const uid = 'c4build-' + t.id;
    r.world.builds.set(uid, { uid, owner: 'o', nid: 1, type: 'wall', tier: t.id, d: { type: 'wall', cx: 0, cz: 0, base: 0, top: 3, yaw: 0, poly: [[-1.5, -0.125], [1.5, -0.125], [1.5, 0.125], [-1.5, 0.125]] } });
    let hits = 0, destroyed = false;
    while (!destroyed && hits < 20) {
      hits++;
      const drop = { uid: 'c4-' + t.id + '-' + hits, owner: 'o', id: 'c4', count: 1, pos: [0, 1, 1], quat: [0, 0, 0, 1], sleeping: true, stuck: true,
        c4Armed: true, c4TargetKind: 'build', c4TargetUid: uid, c4EndsAt: 0 };
      r.world.drops.set(drop.uid, drop); r.detonateC4(drop); destroyed = !r.world.builds.has(uid);
      if (!destroyed && r.world.builds.get(uid).c4Damage !== hits) hits = 99;
    }
    destroyHits[t.id] = { hits, destroyed };
  }
  check('structural C4 thresholds: Wood 1, Stone 2, Metal 4, High Quality Metal 8 hits; surviving hits persist as c4Damage',
    destroyHits.wood.hits === 1 && destroyHits.stone.hits === 2 && destroyHits.metal.hits === 4 && destroyHits.high_quality_metal.hits === 8 &&
    Object.values(destroyHits).every((x) => x.destroyed), destroyHits);
  r.world.builds.set('survivor', { uid: 'survivor', owner: 'o', nid: 2, type: 'wall', tier: 'metal', d: { type: 'wall', cx: 0, cz: 0, base: 0, top: 3, yaw: 0 } });
  const hit = { uid: 'c4-one', owner: 'o', id: 'c4', count: 1, pos: [0, 1, 1], quat: [0, 0, 0, 1], sleeping: true, stuck: true, c4Armed: true, c4TargetKind: 'build', c4TargetUid: 'survivor', c4EndsAt: 0 };
  r.world.drops.set(hit.uid, hit); r.detonateC4(hit);
  const survivorAfter1 = clone(r.world.builds.get('survivor'));
  const exp = r.exportState(); const r2 = mk('tiers_c4_restore'); r2.restoreState(clone(exp));
  const restoredSurvivor = r2.world.builds.get('survivor');
  check('non-destroyed structural hit persists in save/restore (Metal wall c4Damage 1 after one hit)',
    r.world.builds.has('survivor') && survivorAfter1.c4Damage === 1 && restoredSurvivor && restoredSurvivor.tier === 'metal' && restoredSurvivor.c4Damage === 1);
  // Door thresholds, including the armored 2-hit case; doors remain non-tiered.
  const doorHits = {};
  for (const type of P.DOOR_TYPES) {
    const uid = 'c4door-' + type;
    r.world.deployables.set(uid, { uid, owner: 'o', nid: 1, type, data: { hostNid: 1, x: 0, z: 0, base: 0, yaw: 0, open: false } });
    let hits = 0, destroyed = false;
    while (!destroyed && hits < 10) {
      hits++;
      const drop = { uid: 'c4d-' + type + '-' + hits, owner: 'o', id: 'c4', count: 1, pos: [0, 0.8, 0.4], quat: [0, 0, 0, 1], sleeping: true, stuck: true, c4Armed: true, c4TargetKind: 'door', c4TargetUid: uid, c4EndsAt: 0 };
      r.world.drops.set(drop.uid, drop); r.detonateC4(drop); destroyed = !r.world.deployables.has(uid);
    }
    doorHits[type] = { hits, destroyed };
  }
  check('deployable door C4 thresholds are per type: Wood Door 1, Metal Door 1, Armored Door 2; doors stay non-tiered',
    doorHits.door.hits === 1 && doorHits.metal_door.hits === 1 && doorHits.armored_door.hits === 2 && Object.values(doorHits).every((x) => x.destroyed) &&
    [...r.world.deployables.values()].every((d) => d.tier === undefined), doorHits);
  // c4:arm must accept every door family id.
  const co = addClient(r, new Array(30).fill(null));
  let armAccepted = 0;
  for (const type of P.DOOR_TYPES) {
    const uid = 'armdoor-' + type;
    r.world.deployables.set(uid, { uid, owner: co.id, nid: 1, type, data: { hostNid: 1, x: 0, z: 0, base: 0, yaw: 0, open: false } });
    const du = 'armc4-' + type;
    r.world.drops.set(du, { uid: du, owner: co.id, id: 'c4', count: 1, pos: [0, 1, 0.4], quat: [0, 0, 0, 1], c4Live: true, sleeping: false, stuck: false });
    r.handleOp(co, { op: 'c4:arm', uid: du, targetKind: 'door', targetUid: uid });
    if (r.world.drops.get(du).c4Armed) armAccepted++;
  }
  check('c4:arm target logic recognises metal_door and armored_door as doors (all three accepted)', armAccepted === 3, { armAccepted });
}

// ---------------- 7. Blueprint ledger keeps the same UID after upgrade ------
{
  const r = mk('tiers_ledger');
  const bp = blueprints.generateBlueprint({ style: 'compact', seed: 'tiers-ledger' });
  const fit = fitBlueprintToSite(bp, { x: 0, z: 2.5 }, { sampler: flat });
  const bot = r.spawnBot({ id: 'ledgerbot', name: 'Ledger Bot', position: [0, 5, 12], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] } });
  const res = r.createConstructionSite({ owner: bot.id, blueprint: bp, placement: fit.placement, sources: { trees: [], resources: [], hemp: [] }, speed: 2.8 });
  const site = r.agents.constructions.get(res.siteId);
  // Install the real generated records directly (fixture) then reconcile: the
  // ledger must recognise them from real world UIDs, never from saved labels.
  const mat = blueprints.materializeBlueprint(bp, { x: fit.placement.x, z: fit.placement.z, yaw: fit.placement.yaw, baseY: fit.placement.baseY, owner: bot.id });
  for (const b of mat.builds) r.world.builds.set(b.uid, b);
  for (const d of mat.deployables) r.world.deployables.set(d.uid, d);
  r.agents.constructions.reconcile(site);
  const part = Object.entries(site.ledger.parts).find(([id, p]) => p.type === 'wall' && p.state === 'installed');
  const partId = part && part[0], installedUid = part && part[1].uid, targetBuild = installedUid && r.world.builds.get(installedUid);
  let upgraded = false;
  if (targetBuild) {
    const up = addClient(r, new Array(30).fill(null));
    slot(up.profile.inventory, 'hammer', 1); slot(up.profile.inventory, 'metal', 500);
    // The installed required Tool Cupboard covers the site: the human upgrader
    // must be authorized to it (owner never auto-authorizes anyone).
    const cup = [...r.world.deployables.values()].find((d) => d.type === 'tool_cupboard');
    if (cup) cup.authorized = [up.id];
    const d = targetBuild.d || {};
    const cx = d.cx != null ? d.cx : (d.mid ? d.mid[0] : 0), cz = d.cz != null ? d.cz : (d.mid ? d.mid[1] : 0);
    // Stand on the open side of the target wall, away from its surface, on the foundation top.
    up.player.x = cx; up.player.y = Number(d.base || fit.placement.baseY) + 0.05; up.player.z = cz + 2.2;
    // Remove other builds from LOS consideration only if needed: pick the wall facing +Z by trying all until accepted.
    r.handleOp(up, { op: 'build:upgrade', uid: installedUid, tier: 'metal' });
    if (targetBuild.tier !== 'metal') {
      // Try the opposite side too (some hut walls face the other way).
      up.player.z = cz - 2.2; r.handleOp(up, { op: 'build:upgrade', uid: installedUid, tier: 'metal' });
    }
    upgraded = targetBuild.tier === 'metal';
  }
  r.agents.constructions.reconcile(site);
  const p2 = site.ledger.parts[partId];
  check('blueprint construction ledger still recognises the SAME installed part/UID after a human upgrades its tier',
    res.ok && partId && upgraded && p2 && p2.state === 'installed' && p2.uid === installedUid && targetBuild.tier === 'metal' && targetBuild.uid === installedUid,
    { res: res.ok, partId, installedUid, tier: targetBuild && targetBuild.tier, p2 });
}

// ---------------- 8. Normal /buildrequest command path ---------------------
{
  const terrain = require('../shared/terrain-height');
  const origSampleTerrain = terrain.sampleTerrain; terrain.sampleTerrain = flat;
  try {
  const r = mk('tiers_request'); const c = addClient(r, placeInv());
  const commands = require('../server/commands');
  // No bots -> honest refusal, no spawn, no site.
  const bare = commands.handleChatCommand(r, c, '/buildrequest compact req-bare', {});
  check('/buildrequest with no existing bot refuses honestly: no bot spawned, no site created, nothing materialised',
    bare.ok === false && /No existing bot/i.test(bare.message || '') && r.agents.bots.size === 0 && r.agents.constructions.list().length === 0 && r.world.builds.size === 0 && r.world.deployables.size === 0);
  // Add an ordinary existing bot + known scene rows around the flat target, then request.
  const bot = r.spawnBot({ id: 'ordinarybot', name: 'Ordinary Bot', position: [6, 5, 8], loadout: { tool: 'rock', items: rules.starterInventory() } });
  const scene = { trees: Array.from({ length: 12 }, (_, i) => ({ index: 500 + i, x: -14 - i, y: 5, z: 5 + i * 2, radius: 0.8, species: 0 })),
    resources: Array.from({ length: 8 }, (_, i) => ({ id: (i % 2 ? 'stone-' : 'metal-') + (77000 + i), type: i % 2 ? 'stone' : 'metal', x: 14 + i, y: 5, z: 4 + i, radius: 0.6, scale: 1 })),
    hemp: Array.from({ length: 6 }, (_, i) => ({ id: 'hemp-' + (88000 + i), x: 10 + i, y: 5, z: 8 + i * 0.5, radius: 0.5, scale: 1, yaw: 0 })) };
  const cc = addClient(r, placeInv());
  cc.player.x = 0; cc.player.y = 5; cc.player.z = 11; cc.player.yaw = 0; cc.player.headYaw = 0; cc.player.pitch = -0.5;
  // Build a real look-ray payload toward open ground at target (0, 5, 2.5) — validateGroundTarget requires alignment >= .97.
  const eye = [cc.player.x, cc.player.y + config.ARROW_EYE_HEIGHT, cc.player.z];
  const tx = 0, tz = 2.5, ty = 5;
  const ddx = tx - eye[0], ddy = ty - eye[1], ddz = tz - eye[2], dl = Math.hypot(ddx, ddy, ddz);
  cc.player.pitch = Math.asin(ddy / dl); cc.player.headYaw = Math.atan2(-ddx, -ddz); cc.player.yaw = cc.player.headYaw;
  const payload = { target: [tx, ty, tz], scene };
  const before = { bots: r.agents.bots.size, builds: r.world.builds.size, deploys: r.world.deployables.size, bases: r.baseBlueprints.length };
  const hutReq = commands.handleChatCommand(r, cc, '/buildrequest hut req-hut', payload);
  const sitesAfterHut = r.agents.constructions.list().length;
  const req = commands.handleChatCommand(r, cc, '/buildrequest compact req-seed', payload);
  const site = req.ok && r.agents.constructions.get(req.siteId);
  check('/buildrequest hut is refused (1x1 sandbox-only, not a bot target) with no side effects; /buildrequest compact [seed] uses the existing ordinary Rock+Torch bot via the normal ConstructionRuntime ledger; does NOT spawn or materialise',
    hutReq.ok === false && /1x1 hut is sandbox-only/.test(hutReq.message || '') && /compact/.test(hutReq.message || '') && sitesAfterHut === 0 &&
    req.ok && req.command === 'buildrequest' && req.botId === bot.id && site && site.owner === bot.id && site.temporary === false && site.origin === 'buildrequest' &&
    r.agents.bots.size === before.bots && r.world.builds.size === before.builds && r.world.deployables.size === before.deploys && r.baseBlueprints.length === before.bases &&
    site.ledger && Object.values(site.ledger.parts).every((p) => p.state === 'planned' && p.uid === null) && Object.keys(site.ledger.delivered).length === 0 &&
    site.sources.trees.length === 0 && site.sources.resources.length === 0 && site.sources.hemp.length === 0 &&
    r.worldView.treeCatalog.size >= 12 && r.worldView.resourceCatalog.size >= 8 && r.worldView.hempCatalog.size >= 6 &&
    site.ledger.required.rawNeeds.cloth === 30 &&
    site.ledger.required.bootstrap.wood.hits === 17 && site.ledger.required.bootstrap.stone.hits === 6 && site.ledger.required.harvest.wood.tool === 'stone_axe' && site.blueprint.version === 2 && site.blueprint.style === 'compact',
    { hutReq: hutReq.message, site: site && { id: site.id, owner: site.owner, temporary: site.temporary, origin: site.origin, hemp: site.sources.hemp, src: site.sources, req: site.ledger.required && { raw: site.ledger.required.rawNeeds, boot: site.ledger.required.bootstrap, harv: site.ledger.required.harvest }, ver: site.blueprint.version, style: site.blueprint.style, bots: [before.bots, r.agents.bots.size], world: [before.builds, r.world.builds.size, before.deploys, r.world.deployables.size, before.bases, r.baseBlueprints.length], planned: Object.values(site.ledger.parts).every((p) => p.state === 'planned' && p.uid === null), deliv: Object.keys(site.ledger.delivered).length } });
  // A second request while the only bot already owns the active site is refused cleanly.
  const second = commands.handleChatCommand(r, cc, '/buildrequest compact req-two', payload);
  check('/buildrequest refuses when every existing ordinary bot already owns an active/paused site (no multi-builder crew, no spawn, one site)',
    second.ok === false && /already owns/i.test(second.message || '') && r.agents.constructions.list().length === 1 && r.agents.bots.size === 1);
  // The site is a normal room fact: it survives export/restore and is inspectable by /buildstatus.
  const snap = r.exportState(); const r2 = mk('tiers_request_restore');
  // Restore bots/profiles directly from exported state; constructions restore from real world records.
  r2.restoreState(clone(snap));
  const site2 = r2.agents.constructions.get(req.siteId);
  const status = commands.handleChatCommand(r2, addClient(r2, placeInv()), '/buildstatus ' + req.siteId, {});
  check('/buildrequest site is an ordinary room fact: exported/restored with its owner, origin, sources and ledger; /buildstatus inspects it',
    site2 && site2.owner === bot.id && site2.origin === 'buildrequest' && site2.temporary === false && site2.sources.trees.length === site.sources.trees.length &&
    status.ok && status.command === 'buildstatus' && new RegExp(req.siteId).test(status.message || '') && r2.agents.constructions.list().length === 1, { restored: !!site2, status: status.message });
  // /builddemo was only the temporary auto-spawn sandbox. Slice B now has one
  // permanent request path; the retired command must not create a bot or site.
  const r3 = mk('tiers_request_retired'); const c3 = addClient(r3, placeInv());
  const retired = commands.handleChatCommand(r3, c3, '/builddemo hut x', {});
  const requestHelp = commands.handleChatCommand(r3, c3, '/buildrequest help', {});
  check('/builddemo is retired with no spawn/site side effects; /buildrequest help describes the one permanent request/status/stop flow without TEMPORARY labels',
    retired.ok === false && /Unknown command/.test(retired.message || '') && r3.agents.constructions.list().length === 0 && r3.agents.bots.size === 0 &&
    requestHelp.ok === true && requestHelp.help === true && /\/buildrequest/.test(requestHelp.message || '') && /compact/.test(requestHelp.message || '') && /Rock \+ Torch/.test(requestHelp.message || '') &&
    /Sleeping Bag/.test(requestHelp.message || '') && /Tool Cupboard/.test(requestHelp.message || '') && /sandbox-only/.test(requestHelp.message || '') &&
    /\/buildstatus/.test(requestHelp.message || '') && /\/buildstop/.test(requestHelp.message || '') && !/TEMPORARY|builddemo/i.test(requestHelp.message || ''),
    { retired, requestHelp });
  // Terrain/family retries never fall below 1x2: when every generated family
  // cannot fit, /buildrequest auto and explicit generated styles fall back to
  // the compact 1x2 bunk (never the 1x1 hut).
  const r4 = mk('tiers_request_fallback'); const c4 = addClient(r4, placeInv());
  Object.assign(c4.player, { x: cc.player.x, y: cc.player.y, z: cc.player.z, yaw: cc.player.yaw, headYaw: cc.player.headYaw, pitch: cc.player.pitch });
  r4.spawnBot({ id: 'fallbackbot', name: 'Fallback Bot', position: [6, 5, 8], loadout: { tool: 'rock', items: rules.starterInventory() } });
  r4.spawnBot({ id: 'fallbackbot2', name: 'Fallback Bot 2', position: [7, 5, 8], loadout: { tool: 'rock', items: rules.starterInventory() } });
  const origGen = blueprints.generateBlueprint;
  blueprints.generateBlueprint = (opts) => { if (opts && opts.style !== 'compact') throw new Error('simulated terrain refusal for ' + opts.style); return origGen(opts); };
  let autoReq, explicitReq;
  try {
    autoReq = commands.handleChatCommand(r4, c4, '/buildrequest auto fb-auto', payload);
    explicitReq = commands.handleChatCommand(r4, c4, '/buildrequest tower fb-tower', payload);
  } finally { blueprints.generateBlueprint = origGen; }
  const autoSite = autoReq.ok && r4.agents.constructions.get(autoReq.siteId);
  const explicitSite = explicitReq.ok && r4.agents.constructions.get(explicitReq.siteId);
  check('/buildrequest auto and explicit generated styles retry other families and fall back to the compact 1x2 bunk (never the 1x1 hut) when generated bases cannot fit; fallback sites are valid v2 bot blueprints with the full required package',
    autoReq.ok && autoReq.style === 'compact' && autoReq.requestedStyle === 'auto' && autoSite && autoSite.blueprint.style === 'compact' && autoSite.blueprint.layout === blueprints.COMPACT_LAYOUT &&
    blueprints.isBotEligibleBlueprint(autoSite.blueprint) && autoSite.blueprint.slots.filter((s) => s.required).length === 5 && autoSite.sources.trees.length === 0 && autoSite.sources.hemp.length === 0 &&
    explicitReq.ok && explicitReq.style === 'compact' && explicitReq.requestedStyle === 'tower' && explicitSite && explicitSite.blueprint.style === 'compact' && r4.agents.constructions.list().length === 2 && r4.agents.bots.size === 2,
    { auto: { ok: autoReq.ok, style: autoReq.style, requested: autoReq.requestedStyle, msg: autoReq.message && autoReq.message.slice(0, 240) }, explicit: { ok: explicitReq.ok, style: explicitReq.style, requested: explicitReq.requestedStyle, msg: explicitReq.message && explicitReq.message.slice(0, 240) }, sites: r4.agents.constructions.list().length });
  } finally { terrain.sampleTerrain = origSampleTerrain; }
}

// ---------------- 9. Focused static/robustness checks ------------------------
{
  const fs = require('fs'), path = require('path');
  const src = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const rulesSrc = src('shared/game-rules.js');
  const client11 = src('client/stages/11-building-visuals-commit.js');
  const client12 = src('client/stages/12-building-aim-ui.js');
  const serverDirs = ['server/room.js', 'server/commands.js', 'server/agents/actions.js', 'server/agents/construction.js', 'server/agents/worker.js', 'server/agents/base-manager.js', 'server/base-blueprints.js'].map(src).join('\n');
  check('shared manifest is the only cost/C4 table: no BUILD_COSTS/C4_BUILD_DAMAGE/C4_DOOR_DAMAGE references remain in server code',
    !/BUILD_COSTS|C4_BUILD_DAMAGE|C4_DOOR_DAMAGE/.test(rulesSrc + serverDirs) && /require\(['"][^'"]*shared\/building-pieces['"]\)/.test(serverDirs));
  check('client has 4 distinct high-detail tier builders + LOD builder + upgrade radial using the shared wheel helpers/DOM',
    /function buildStoneHighVisual/.test(client11) && /function buildMetalHighVisual/.test(client11) && /function buildHqHighVisual/.test(client11) &&
    /function buildLodPrimitive/.test(client11) && /function rebuildPieceTierVisual/.test(client11) && /function openUpgradeRadial/.test(client12) &&
    /radialWedge\(TIERS\.length\)/.test(client12) && /radialEl\.innerHTML/.test(client12) && /buildRadial\(\)/.test(client12));
}

console.log('\n' + (fails ? fails + ' FAILURES ' : 'ALL PASS ') + (total - fails) + '/' + total);
process.exit(fails ? 1 : 0);
