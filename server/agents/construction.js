'use strict';
// Slice B — blueprint to physical construction.
//
// A ConstructionSite is an intention: a validated generated blueprint plus a
// world placement, owner and known resource sources. It never stamps a build
// or deployable into the world. Everything physical happens through the normal
// WorkerRunner steps -> ActionRuntime build/place/craft/gather/furnace actions
// (which consume real inventory and enforce range, support, ownership, cost
// and overlap rules).
//
// The ledger is a projection of world truth. On every tick target parts are
// matched to actual owned world.builds records by geometry, required slots to
// actual deployables by world pose, and delivered stock is read from the real
// installed chest(s). Blueprint labels are never trusted as progress. Claims
// are short-lived JobBoard/WorkerRunner orders; derived paths are never saved.
//
// Scope: one owner/lead per site; Slice D.5 lets a site carry a crew of ordinary
// builders. Every crew member bootstraps their own stone tools + build plan,
// then any of them may gather, craft, deliver, install or repair through the
// same ledger. Owned pieces stay attributed to the bot that performed the
// action; the crew is the shared build authorization.
const rules = require('../../shared/game-rules');
const pieces = require('../../shared/building-pieces');
const config = require('../config');
const furnace = require('../furnace');
const terrain = require('../../shared/terrain-height');
const blueprints = require('../base-blueprints');
const { ProductionPlanner, hitsToYield } = require('./production');
const { countInventory, deployRadius, placeSelfClearance, placeStandoff, BUILD_REACH, DOOR_REACH, FURNACE_REACH, polygonDistance, foundationTopRule, foundationTerrainFit } = require('./actions');
const { buildLayout } = require('./worker');

// Full walls + the 1.5 m Half Wall railing family: both are wall-like build
// pieces whose ledger match uses cx/cz/base/top/yaw. (Only full walls carry
// doorways, windows or stair anchors; those checks use FULL_WALLS.)
const WALLS = new Set(pieces.WALL_TYPES || ['wall', 'wall_window', 'wall_doorway', 'half_wall']);
const FULL_WALLS = new Set(['wall', 'wall_window', 'wall_doorway']);
const STAIRS = new Set(['stairs', 'l_stairs', 'u_stairs']);
const CHESTS = new Set(['chest', 'small_chest']);
// Tools, the starter torch and the reusable build plan never get deposited:
// the builder keeps them across the whole site (stone tools are crafted in
// the bootstrap phase and stay in the builder's inventory, never in the chest).
const KEEP_CARRIED = new Set(['axe', 'pickaxe', 'rock', 'torch', 'stone_axe', 'stone_pickaxe', 'hammer', 'build_plan']);
const BOOTSTRAP_TOOLS = ['stone_axe', 'stone_pickaxe'];
const MAX_CREW = 16;
const BOOTSTRAP_WOOD_TARGET = 420; // 200 + 200 tool heads + 20 build_plan
const BOOTSTRAP_STONE_TARGET = 200; // 100 + 100 tool heads
const BOOTSTRAP_ROCK_NODE_BASE = 1000; // stone node metal-tool total; rock yields 50%
const TOOL_TIER = { bootstrap: 'rock', wood: 'stone_axe', node: 'stone_pickaxe' };
const TREE_WOOD = rules.TREE_WOOD_PER_HIT;
const NODE_HITS = rules.RESOURCE_NODE_HITS;
const APPROACH_REASONS = new Set(['no_approach', 'navigation_failed', 'navigation_lost', 'navigation_replaced', 'goal_blocked', 'goal_not_walkable', 'goal_level_missing', 'out_of_range', 'not_facing', 'blocked']);
const LOCK_CODE_RE = /^\d{4}$/;
// Extra bags that do not fit inside the blueprint (nor on a single-storey
// roof) are bedrolls on dry ground around the base. This only happens for
// very large crews (compact interior+roof holds 9 bags).
const GROUND_BAG_RING = [1.15, 2.35, 3.55];

const clone = (v) => JSON.parse(JSON.stringify(v));
const near = (a, b, eps = 0.03) => Number.isFinite(Number(a)) && Number.isFinite(Number(b)) && Math.abs(Number(a) - Number(b)) <= eps;
const angleDiff = (a, b) => { let d = (Number(a) || 0) - (Number(b) || 0); while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return Math.abs(d); };
const addCounts = (dst, src, sign = 1) => { for (const [id, n] of Object.entries(src || {})) { if (!(n > 0)) continue; const v = (dst[id] || 0) + sign * n; if (v > 1e-9) dst[id] = Math.round(v * 1e6) / 1e6; else delete dst[id]; } return dst; };
const inventoryCounts = (rec) => { const out = {}; if (!rec || !Array.isArray(rec.inventory)) return out; for (const s of rec.inventory) if (s && rules.ITEMS[s.id] && s.count > 0) out[s.id] = (out[s.id] || 0) + s.count; return out; };
const storageCounts = (rec) => { const out = {}; const items = rec && rec.state && Array.isArray(rec.state.items) ? rec.state.items : []; for (const s of items) if (s && s.id && s.count > 0) out[s.id] = (out[s.id] || 0) + s.count; return out; };
const validTargetType = (slot) => Array.isArray(slot.accepts) && rules.ITEMS[slot.accepts[0]] ? slot.accepts[0] : null;

// Stable 4-digit crew code for a site's door locks. Derived from the immutable
// site id + blueprint seed so it survives export/restore without a secret
// side-channel; every site gets its own code and every bot uses the real
// lock_door / authorize_door actions with it.
function crewLockCode(site) {
  const text = 'dust-crew-lock|' + String(site && site.id || '') + '|' + String(site && site.blueprint && site.blueprint.seed || '');
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return String(1000 + ((h >>> 0) % 9000));
}

// Player-legal foundation levels for a blueprint placement.
// FLAT blueprints (no blueprint.levels): original shared-level rule, unchanged:
//  - every foundation is sampled with the client's terrainUnder();
//  - baseY = max(local terrain max) + 0.3 (free placement of the highest tile);
//  - every other foundation must then be placeable at that EXACT shared top
//    under the player shared/snapped rule, expanding adjacency outward.
// If the flat shared level is not placeable and the layout is a single-storey
// one, a STEPPED plan is tried (base-blueprints.planSteppedBlueprint): per-
// foundation half-wall (1.5 m) tops following the terrain, adjacent steps of
// at most one level, step walls + a door per level-region. The stepped
// blueprint is returned as `blueprint` (it carries blueprint.levels); the
// caller must stamp THAT blueprint. `baseY` stays the level-0 benchmark.
// STEPPED blueprints (already carrying levels) validate their own levels via
// base-blueprints.resolveSteppedLevel (recovering the same baseY).
// Returns { ok, baseY, peak, low, order, unplaceable?, stepped, levels?, tops?,
//           blueprint?, geometry }. Commands' planner, fitBlueprintToSite and
// ConstructionRuntime all call this so the blueprint level is achievable with
// ordinary player foundation rules (never the old 4.5 m bot-only relief).
function resolveBlueprintLevel(blueprint, placement, heightAt, existingBuilds = []) {
  if (typeof heightAt !== 'function') return { ok: false, reason: 'no_terrain_sampler' };
  const p = { x: Number(placement && placement.x), z: Number(placement && placement.z), yaw: Number.isFinite(Number(placement && placement.yaw)) ? Number(placement.yaw) : 0 };
  if (![p.x, p.z, p.yaw].every(Number.isFinite)) return { ok: false, reason: 'bad_placement' };
  // Already-stepped blueprint: verify its assigned levels at this site.
  if (typeof blueprints.foundationLevelsOf === 'function' && blueprints.foundationLevelsOf(blueprint)) {
    const r = blueprints.resolveSteppedLevel(blueprint, p, heightAt, existingBuilds);
    if (!r.ok) return r;
    return { ...r, mode: 'stepped', blueprint, geometry: blueprints.worldGeometry(blueprint, p) };
  }
  const geo = blueprints.worldGeometry(blueprint, p);
  const fits = [];
  for (const f of geo.foundations) {
    const fit = foundationTerrainFit(f.poly, heightAt);
    if (!fit.ok) return { ok: false, reason: 'no_terrain_support', foundation: f.partId };
    let cx = 0, cz = 0; for (const q of f.poly) { cx += q[0]; cz += q[1]; }
    cx /= f.poly.length; cz /= f.poly.length;
    const part = blueprint.parts.find((x) => x.id === f.partId);
    fits.push({ partId: f.partId, type: part ? part.type : 'foundation_sq', poly: f.poly, fit, cx, cz });
  }
  if (!fits.length) return { ok: false, reason: 'no_foundations' };
  const peak = Math.max(...fits.map((f) => f.fit.high));
  const low = Math.min(...fits.map((f) => f.fit.low));
  const baseY = peak + 0.3;
  const installed = [];
  for (const b of existingBuilds || []) if (b && b.d && (b.type === 'foundation_sq' || b.type === 'foundation_tri')) installed.push(b);
  const pending = fits.slice();
  const order = [];
  let flatOk = true;
  while (pending.length) {
    let pick = -1, pickRule = null;
    for (let k = 0; k < pending.length; k++) {
      const f = pending[k];
      const rule = foundationTopRule(f.poly, f.cx, f.cz, baseY, heightAt, installed);
      if (!rule.ok) continue;
      if (pick < 0) { pick = k; pickRule = rule; continue; }
      const cur = pending[pick];
      const cf = pickRule.mode === 'local' ? 0 : 1, ff = rule.mode === 'local' ? 0 : 1;
      if (ff < cf || (ff === cf && f.fit.high > cur.fit.high + 1e-9)) { pick = k; pickRule = rule; }
    }
    if (pick < 0) {
      flatOk = false;
      const unplaceable = pending.map((f) => {
        const rule = foundationTopRule(f.poly, f.cx, f.cz, baseY, heightAt, installed);
        return { partId: f.partId, localHigh: +f.fit.high.toFixed(3), localLow: +f.fit.low.toFixed(3), slope: +f.fit.slope.toFixed(3), checks: rule.detail && rule.detail.checks || null, nearSame: rule.detail && rule.detail.nearSame || null };
      });
      // Fallback: stepped half-wall levels for single-storey layouts. Flat
      // sites never reach this branch, so their results stay byte-identical.
      if (typeof blueprints.planSteppedBlueprint === 'function') {
        const plan = blueprints.planSteppedBlueprint(blueprint, p, heightAt);
        if (plan.ok) {
          const steppedLevel = blueprints.resolveSteppedLevel(plan.blueprint, p, heightAt, existingBuilds);
          if (steppedLevel.ok) {
            return { ...steppedLevel, mode: 'stepped', blueprint: plan.blueprint, geometry: blueprints.worldGeometry(plan.blueprint, p) };
          }
        }
      }
      return { ok: false, reason: 'foundations_not_shared_level_placeable', baseY, peak, low, order, unplaceable };
    }
    const f = pending.splice(pick, 1)[0];
    order.push(f.partId);
    installed.push({ uid: 'plan:' + f.partId, type: f.type, d: { x: f.cx, z: f.cz, top: baseY } });
  }
  return { ok: true, mode: 'flat', stepped: false, baseY, peak, low, order, geometry: geo };
}

// Which carried tool does the main gathering phase use for a target class?
// Stone tools (the crafted bootstrap tier) are preferred; metal tools are
// 100% baselines for other/sandbox paths; the starter rock is the last resort.
function pickWoodTool(rec) {
  for (const t of ['stone_axe', 'axe', 'rock']) if (countInventory(rec, t) > 0) return t;
  return 'axe';
}
function pickNodeTool(rec) {
  for (const t of ['stone_pickaxe', 'pickaxe', 'rock']) if (countInventory(rec, t) > 0) return t;
  return 'pickaxe';
}

function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1], xj = poly[j][0], zj = poly[j][1];
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) inside = !inside;
  }
  return inside;
}
function pointSegDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  let t = l2 > 1e-12 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}
function pointPolyDist(x, z, poly) {
  if (pointInPoly(x, z, poly)) return 0;
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; best = Math.min(best, pointSegDist(x, z, a[0], a[1], b[0], b[1])); }
  return best;
}

// Pure terrain fit for any generated single- or multi-storey target.
//  - the shared floor level is the PLAYER-LEGAL one (resolveBlueprintLevel):
//    baseY = highest client-sampled local terrain max + 0.3, and every other
//    foundation must be placeable at that top by the player shared/snapped
//    rule (adjacent same-level foundation within 4.5 m, level - tr.max <= 1.5,
//    tr.max <= level - 0.02, slope <= 0.9, level >= tr.min);
//  - the dense sample grid still gates the site: global relief <=
//    FOUNDATION_MAX_RELIEF and every sample dry/in bounds;
//  - each foundation gets its own deep skirt down to localLow - 0.6 m;
//  - every entrance approach is dry/in bounds, and every entrance's first two
//    3-sample rows are checked for the 0.55 m step-over (rise <= 0.54) and not
//    being buried (rise >= -0.12).
// options.blockers (optional circles) additionally reject foundations or
// approach samples they overlap, mirroring /basegen's obstacle preflight.
function fitBlueprintToSite(blueprint, target, options = {}) {
  const sampler = typeof options.sampler === 'function' ? options.sampler : terrain.sampleTerrain;
  const limit = terrain.WORLD_SIZE / 2 - 4;
  const preferred = Number.isFinite(Number(options.preferYaw)) ? Number(options.preferYaw) : 0;
  const blockers = Array.isArray(options.blockers) ? options.blockers.filter((b) => b && Number.isFinite(Number(b.x)) && Number.isFinite(Number(b.z))) : [];
  const tx = Number(target && target.x), tz = Number(target && target.z);
  if (!Number.isFinite(tx) || !Number.isFinite(tz)) return { ok: false, reason: 'bad target position' };
  const rise = blueprints._internals.foundRise, maxRelief = rules.FOUNDATION_MAX_RELIEF;
  function tryYaw(yaw) {
    const placement = { x: tx, z: tz, yaw };
    let geo = blueprints.worldGeometry(blueprint, placement);
    let peak = -Infinity, low = Infinity;
    const foundationBottoms = {};
    for (const f of geo.foundations) {
      const xs = f.poly.map((p) => p[0]), zs = f.poly.map((p) => p[1]);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
      if (minX < -limit || maxX > limit || minZ < -limit || maxZ > limit) return { ok: false, reason: 'The base would extend outside the island.' };
      const samples = f.poly.slice();
      for (let x = minX; x <= maxX + 1e-6; x += 0.4) for (let z = minZ; z <= maxZ + 1e-6; z += 0.4) {
        if (pointInPoly(x, z, f.poly) || pointPolyDist(x, z, f.poly) < 0.03) samples.push([x, z]);
      }
      let localLow = Infinity;
      for (const [x, z] of samples) {
        const h = Number(sampler(x, z));
        if (!Number.isFinite(h) || h <= 0.2) return { ok: false, reason: 'The foundations would be underwater or on the shoreline.' };
        if (h > peak) peak = h; if (h < low) low = h; if (h < localLow) localLow = h;
      }
      foundationBottoms[f.partId] = localLow - 0.6;
      for (const b of blockers) {
        const radius = Number.isFinite(Number(b.radius)) ? Number(b.radius) : 0.6;
        if (pointPolyDist(Number(b.x), Number(b.z), f.poly) < radius + 0.08) return { ok: false, reason: 'a tree or resource node is in the way of the foundations.' };
      }
    }
    if (!Number.isFinite(peak)) return { ok: false, reason: 'The ground is too steep for one shared floor level here (height range ? m).' };
    // Player parity: the shared top — or, for a single-storey layout whose
    // shared level is not placeable, a stepped half-wall plan — must be
    // achievable with the client's foundation height rule.
    const densePeak = peak;
    const flatLevel = resolveBlueprintLevel(blueprint, placement, sampler);
    let level = flatLevel;
    let bp = blueprint;
    // Flat shared-level rule: keep the original global relief gate. A stepped
    // plan deliberately spans more relief, so the gate does not apply to it.
    if (level.ok && !level.stepped && peak - low > maxRelief + 1e-9) {
      level = { ok: false, reason: 'foundations_not_shared_level_placeable', baseY: peak + 0.3, peak, low };
    }
    if (!level.ok) {
      // resolveBlueprintLevel already tried the stepped plan for single-storey layouts.
      const firstStuck = level.unplaceable && level.unplaceable[0];
      return { ok: false, reason: level.reason === 'foundations_not_shared_level_placeable'
        ? 'The shared floor level at ' + level.baseY.toFixed(2) + ' m is not placeable by the player foundation rule' + (firstStuck ? ' (foundation ' + firstStuck.partId + ': ground ' + firstStuck.localHigh + '..' + firstStuck.localLow + ' m, slope ' + firstStuck.slope + ')' : '') + '.'
        : 'The terrain cannot support the player-legal foundation level (' + level.reason + ').' };
    }
    if (level.blueprint && level.blueprint !== blueprint) {
      // Stepped plan: stamp the stepped blueprint; its extra doors add approach
      // samples, so rebuild the world geometry and its foundation bottoms.
      bp = level.blueprint;
      geo = blueprints.worldGeometry(bp, placement);
    }
    const baseY = level.baseY;
    peak = level.peak != null ? level.peak : peak;
    let maxRise = -Infinity;
    const seen = new Map();
    for (const p of geo.approach) {
      if (Math.abs(p.x) > limit || Math.abs(p.z) > limit) return { ok: false, reason: 'An entrance path would extend outside the island.' };
      const h = Number(sampler(p.x, p.z));
      if (!Number.isFinite(h) || h <= 0.2) return { ok: false, reason: 'An entrance would open onto water or shore.' };
      const idx = seen.get(p.entranceId) || 0; seen.set(p.entranceId, idx + 1);
      if (idx < 6) {
        const head = baseY + (Number(p.top) || 0) - h;
        if (head > maxRise) maxRise = head;
        if (head > 0.54 + 1e-9) return { ok: false, reason: 'A doorway opens onto ground too far below its threshold for the 0.55 m step-over.' };
        if (head < -0.12) return { ok: false, reason: 'A doorway is buried below higher ground.' };
      }
      for (const b of blockers) {
        const radius = Number.isFinite(Number(b.radius)) ? Number(b.radius) : 0.6;
        if (Math.hypot(p.x - Number(b.x), p.z - Number(b.z)) < radius + 0.32) return { ok: false, reason: 'a tree or resource node is blocking an entrance approach.' };
      }
    }
    placement.baseY = baseY; placement.foundationBottoms = foundationBottoms;
    return { ok: true, yaw, baseY, peak, low, densePeak, maxRise, order: level.order, placement, geometry: geo,
      blueprint: bp, stepped: !!level.stepped, levels: level.levels || null, tops: level.tops || null };
  }
  let lastReason = 'no valid foundation site for this blueprint at that spot';
  const first = tryYaw(preferred); if (first.ok) return first; lastReason = first.reason;
  const candidates = [];
  for (let i = 1; i <= 8; i++) for (const yaw of [preferred + i * Math.PI / 8, preferred - i * Math.PI / 8]) {
    const c = tryYaw(yaw);
    if (c.ok) candidates.push(c); else lastReason = c.reason;
  }
  if (!candidates.length) return { ok: false, reason: lastReason };
  candidates.sort((a, b) => a.maxRise - b.maxRise || Math.abs(a.yaw - preferred) - Math.abs(b.yaw - preferred));
  return candidates[0];
}

// Total raw/material demand of a whole blueprint from the one shared recipe and
// build-cost tables. Pure computation; no world mutation and no item minting.
// The bot economy is: rock + torch starter kit -> rock-only bootstrap
// (420 wood + 200 stone) -> craft & equip Stone Axe + Stone Pickaxe -> main
// gathering at the stone 75% yield -> craft/install the full package:
//  - every required blueprint part and deployable;
//  - ONE REAL SLEEPING BAG PER LIVING CREW MEMBER (max(crew, reserved rest
//    slots), 30 cloth each; a single builder still needs one);
//  - one real code_lock per required door (100 metal -> 100 metal_ore mined and
//    smelted in the real furnace, plus the furnace fuel wood).
function blueprintDemand(blueprint, crewSize = 1, options = {}) {
  const crew = Math.max(1, Math.min(MAX_CREW, Math.floor(Number(crewSize) || 1)));
  const kit = options.crewKit === true;
  const wanted = kit ? {} : { build_plan: crew, stone_axe: crew, stone_pickaxe: crew };
  for (const part of blueprint.parts) for (const [item, n] of Object.entries(pieces.buildCost(part.type, 'wood') || {})) wanted[item] = (wanted[item] || 0) + n;
  let reservedBags = 0, doorCount = 0;
  for (const slot of blueprint.slots) {
    if (!slot.required) continue;
    const t = validTargetType(slot); if (!t) continue;
    if (t === 'sleeping_bag') { reservedBags++; continue; }
    if (t === 'door') doorCount++;
    wanted[t] = (wanted[t] || 0) + 1;
  }
  if (reservedBags > 0) wanted.sleeping_bag = (wanted.sleeping_bag || 0) + Math.max(crew, reservedBags);
  if (doorCount > 0) wanted.code_lock = (wanted.code_lock || 0) + doorCount;
  const plan = new ProductionPlanner({ stock: {} }).plan(wanted);
  const rawNeeds = { ...plan.rawNeeds };
  // Bootstrap stage (rock, 50% yield): enough wood for both stone tools plus
  // the build plan, and enough stone for both tool heads. Cumulative integer
  // schedules mean 17 rock tree hits pay 425 wood and 6 rock stone-node hits
  // pay 214 stone; the small surpluses carry into the main phase.
  const bootWoodHits = kit ? 0 : hitsToYield(TOOL_TIER.bootstrap, rules.TREE_WOOD_TOTAL, rules.TREE_HITS, BOOTSTRAP_WOOD_TARGET);
  const bootWoodHarvested = kit ? 0 : Math.floor(rules.toolYieldTotal(TOOL_TIER.bootstrap, rules.TREE_WOOD_TOTAL) * bootWoodHits / rules.TREE_HITS + 1e-9);
  const bootStoneHits = kit ? 0 : hitsToYield(TOOL_TIER.bootstrap, BOOTSTRAP_ROCK_NODE_BASE, rules.RESOURCE_NODE_HITS, BOOTSTRAP_STONE_TARGET);
  const bootStoneHarvested = kit ? 0 : Math.floor(rules.toolYieldTotal(TOOL_TIER.bootstrap, BOOTSTRAP_ROCK_NODE_BASE) * bootStoneHits / rules.RESOURCE_NODE_HITS + 1e-9);
  // Main gathering at the crafted stone tier (75% yield), using the bootstrap
  // surpluses first. `need` is what still has to be harvested after bootstrap.
  const mainWoodNeed = Math.max(0, (rawNeeds.wood || 0) - bootWoodHarvested);
  const mainStoneNeed = Math.max(0, (rawNeeds.stone || 0) - bootStoneHarvested);
  const mainWoodHits = hitsToYield(TOOL_TIER.wood, rules.TREE_WOOD_TOTAL, rules.TREE_HITS, mainWoodNeed);
  const mainStoneHits = hitsToYield(TOOL_TIER.node, BOOTSTRAP_ROCK_NODE_BASE, rules.RESOURCE_NODE_HITS, mainStoneNeed);
  const fullTreeYield = rules.toolYieldTotal(TOOL_TIER.wood, rules.TREE_WOOD_TOTAL);
  const clothNeed = rawNeeds.cloth || 0;
  const bootstrap = kit ? { issued: true, tools: [], plan: null, wood: { hits: 0, harvested: 0, surplus: 0 }, stone: { hits: 0, harvested: 0, surplus: 0 } } : {
    tools: BOOTSTRAP_TOOLS.slice(), plan: { item: 'build_plan', wood: BOOTSTRAP_WOOD_TARGET - 400 },
    wood: { target: BOOTSTRAP_WOOD_TARGET, tool: TOOL_TIER.bootstrap, hits: bootWoodHits, harvested: bootWoodHarvested, surplus: bootWoodHarvested - BOOTSTRAP_WOOD_TARGET },
    stone: { target: BOOTSTRAP_STONE_TARGET, tool: TOOL_TIER.bootstrap, hits: bootStoneHits, harvested: bootStoneHarvested, surplus: bootStoneHarvested - BOOTSTRAP_STONE_TARGET },
  };
  const harvest = {
    wood: { tool: TOOL_TIER.wood, need: mainWoodNeed, hits: mainWoodHits, fullTreeYield, trees: Math.ceil(mainWoodNeed / fullTreeYield) },
    stone: { tool: TOOL_TIER.node, need: mainStoneNeed, hits: mainStoneHits, fullNodeYield: rules.toolYieldTotal(TOOL_TIER.node, BOOTSTRAP_ROCK_NODE_BASE) },
    cloth: { tool: null, need: clothNeed, hempPlants: Math.ceil(clothNeed / rules.HEMP_REWARD.count - 1e-9), perPlant: rules.HEMP_REWARD.count },
  };
  return { crewSize: crew, items: wanted, rawNeeds, operations: plan.operations, gaps: plan.gaps, ok: plan.ok,
    sleepingBags: reservedBags > 0 ? Math.max(crew, reservedBags) : 0, codeLocks: doorCount, smelting: plan.furnace.slice(),
    tools: { ...TOOL_TIER }, bootstrap, harvest,
    estimatedNodeHits: { bootstrap: { tree: bootWoodHits, stone: bootStoneHits }, main: plan.estimatedNodeHits } };
}

class ConstructionRuntime {
  constructor(runtime) {
    this.runtime = runtime;
    this.room = runtime.room;
    this.sites = new Map();
    this.nextSiteSeq = 1;
    this._tickSeq = 0;
    this.stats = { sitesCreated: 0, sitesCompleted: 0, ordersStarted: 0, ordersDone: 0, ordersFailed: 0 };
  }
  reset() { this.sites.clear(); this.nextSiteSeq = 1; this._tickSeq = 0; this.stats = { sitesCreated: 0, sitesCompleted: 0, ordersStarted: 0, ordersDone: 0, ordersFailed: 0 }; }
  get(id) { return this.sites.get(String(id)) || null; }
  list() { return [...this.sites.values()]; }
  _crewIds(site) { return Array.isArray(site && site.crew) && site.crew.length ? site.crew : [site.owner]; }
  _crewSet(site) { return new Set(this._crewIds(site)); }
  _crewRecs(site) {
    const out = [];
    for (const id of this._crewIds(site)) {
      const rec = this.runtime.get(id);
      if (rec && rec.player && rec.player.alive !== false && rec.player.health > 0) out.push(rec);
    }
    return out;
  }
  // ActionRuntime uses this to authorize building onto / placing on pieces
  // owned by another member of the same crew. It is deliberately symmetric
  // and site-scoped: bots in unrelated sites never share ownership.
  sameCrew(a, b) {
    const idA = String(a), idB = String(b);
    if (idA === idB) return true;
    for (const site of this.sites.values()) {
      const ids = this._crewIds(site);
      if (ids.includes(idA) && ids.includes(idB)) return true;
    }
    return false;
  }
  _hasClaimKey(site, key) {
    for (const c of Object.values(site.ledger.claims || {})) if (c && c.key === key) return true;
    return false;
  }
  // A physical gather target is exclusive regardless of which phase's order
  // key names it: an equipped member's main gather and a bootstrapping
  // member's rock-only gather must never chop the same tree or mine the same
  // node concurrently (their keys differ, the world target does not).
  _targetClaimed(site, target) {
    if (!target) return false;
    for (const c of Object.values(site.ledger.claims || {})) {
      const meta = c && c.meta;
      if (!meta) continue;
      if (meta.target === target) return true;
      if (Array.isArray(meta.targets) && meta.targets.includes(target)) return true;
    }
    return false;
  }
  _targetAlive(key) {
    const view = this.runtime.worldView; if (!view) return true;
    const s = String(key || '');
    if (s.startsWith('tree:')) { const i = view.treeState(Number(s.slice(5))); return !!(i && i.alive !== false && i.health > 0); }
    if (s.startsWith('resource:')) { const i = view.resourceState(s.slice(9)); return !!(i && i.alive !== false && !(Number.isFinite(Number(i.health)) && !(i.health > 0))); }
    if (s.startsWith('hemp:')) { const i = typeof view.hempState === 'function' ? view.hempState(s.slice(5)) : null; return !!(i && i.alive !== false); }
    return true;
  }

  _event(site, type, data = {}) {
    site.ledger.events.push({ type, at: Date.now(), ...data });
    if (site.ledger.events.length > 60) site.ledger.events.shift();
  }

  _initLedger(site) {
    site.ledger = { parts: {}, slots: {}, delivered: {}, carried: {}, stock: {}, claims: {}, gapsByBot: {}, navigationBlocks: {}, skipUntil: {}, targetCooldown: {},
      failures: [], events: [], required: null, remaining: null, lastError: null, reconciledAt: 0, removals: [], deliveredUid: null,
      smelting: {}, reserved: {} };
    for (const part of site.blueprint.parts) site.ledger.parts[part.id] = { state: 'planned', uid: null, type: part.type, role: part.role, storey: part.storey, everInstalled: false };
    for (const def of this._slotDefs(site)) {
      site.ledger.slots[def.id] = { state: 'planned', uid: null, type: def.type, role: def.role, everInstalled: false,
        ...(def.bag ? { bagIndex: def.bagIndex, assignedBot: def.assignedBot } : {}),
        ...(def.door ? { locked: false, crewAuthorized: false, missingCrew: [] } : {}) };
    }
  }

  // Which living crew member owns the bag slot: its assigned bot while alive,
  // otherwise the lead/first living member (a dead member must not deadlock the
  // base). Already-installed bags stay counted under their crew owner.
  _bagAssignee(site, def) {
    const live = this._crewRecs(site);
    if (!live.length) return def.assignedBot || site.owner;
    if (live.some((r) => r.id === def.assignedBot)) return def.assignedBot;
    return live[0].id;
  }

  // Required slot instances. The blueprint reserves its own rest slot(s); a
  // crew of N living bots gets N bag instances (max(crew, reserved rest slots)),
  // each assigned to one member in crew order. The first reserved bag keeps
  // its exact blueprint pose; extra bags use deterministic free poses from
  // base-blueprints.planCrewBagPoses (ground-floor foundations/floors first,
  // then single-storey roofs), with a dry-ground ring as the last resort.
  _slotDefs(site) {
    const bp = site.blueprint, crew = this._crewIds(site);
    const restSlots = bp.slots.filter((s) => s.required && validTargetType(s) === 'sleeping_bag');
    const totalBags = restSlots.length ? Math.max(crew.length, restSlots.length) : 0;
    const extras = totalBags > restSlots.length ? this._extraBagPoses(site, totalBags - restSlots.length) : [];
    const bagDefs = [];
    for (let i = 0; i < totalBags; i++) {
      const assignedBot = crew[i % crew.length];
      if (i < restSlots.length) {
        const s = restSlots[i];
        bagDefs.push({ id: s.id, type: 'sleeping_bag', role: s.role || 'rest', pose: { ...s.pose }, hostPartId: s.pose.hostPartId, bag: true, bagIndex: i, assignedBot, roof: false, ground: false, blueprintSlot: s });
      } else {
        const ex = extras[i - restSlots.length];
        if (!ex) continue;
        bagDefs.push({ id: restSlots[0].id + ':' + (i + 1), type: 'sleeping_bag', role: 'rest', pose: ex.world ? { x: 0, z: 0, base: 0, yaw: 0 } : ex.pose, world: ex.world || null,
          hostPartId: ex.hostPartId || null, bag: true, bagIndex: i, assignedBot, roof: ex.roof === true, ground: ex.ground === true, blueprintSlot: null });
      }
    }
    const defs = []; let bagsAdded = false;
    for (const slot of bp.slots) {
      if (!slot.required) continue;
      const type = validTargetType(slot);
      if (type === 'sleeping_bag') { if (!bagsAdded) { defs.push(...bagDefs); bagsAdded = true; } continue; }
      defs.push({ id: slot.id, type, role: slot.role || slot.category || 'slot', pose: { ...slot.pose }, hostPartId: slot.pose.hostPartId, bag: false, door: type === 'door', blueprintSlot: slot });
    }
    if (!bagsAdded) defs.push(...bagDefs);
    return defs;
  }

  _extraBagPoses(site, count) {
    if (site._extraBags && site._extraBags.count === count) return site._extraBags.list;
    let list = [];
    try {
      const planned = blueprints.planCrewBagPoses(site.blueprint, count);
      list = planned.map((q) => ({ pose: q.pose, hostPartId: q.hostPartId, roof: q.roof === true, ground: false }));
    } catch (e) { list = []; }
    if (list.length < count) {
      // Ground overflow around the footprint (only for very large crews: the
      // compact interior + single-storey roofs hold nine bags).
      const heightAt = this.runtime.worldView && this.runtime.worldView.heightAt;
      if (typeof heightAt === 'function') {
        const polys = site.blueprint.parts.filter((p) => p.role === 'foundation').map((p) => p.d.poly.map(([x, z]) => blueprints.transformXZ(x, z, site.placement)));
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (const poly of polys) for (const [x, z] of poly) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
        if (Number.isFinite(minX)) {
          const candidates = [];
          for (let x = minX - 0.2; x <= maxX + 0.2 + 1e-6; x += 1.3) candidates.push([Math.round(x * 1000) / 1000, Math.round((maxZ + 1.25) * 1000) / 1000], [Math.round(x * 1000) / 1000, Math.round((minZ - 1.25) * 1000) / 1000]);
          for (const ring of GROUND_BAG_RING) {
            for (let x = minX - ring; x <= maxX + ring + 1e-6; x += 1.3) candidates.push([Math.round(x * 1000) / 1000, Math.round((maxZ + ring + 0.35) * 1000) / 1000], [Math.round(x * 1000) / 1000, Math.round((minZ - ring - 0.35) * 1000) / 1000]);
            for (let z = minZ + 0.4; z <= maxZ - 0.4 + 1e-6; z += 1.3) candidates.push([Math.round((minX - ring - 0.35) * 1000) / 1000, Math.round(z * 1000) / 1000], [Math.round((maxX + ring + 0.35) * 1000) / 1000, Math.round(z * 1000) / 1000]);
          }
          const lim = terrain.WORLD_SIZE / 2 - 2;
          for (const [x, z] of candidates) {
            if (list.length >= count) break;
            if (Math.abs(x) > lim || Math.abs(z) > lim) continue;
            if (polys.some((poly) => pointPolyDist(x, z, poly) < 0.45)) continue;
            if (list.some((q) => q.world && Math.hypot(q.world.x - x, q.world.z - z) < 1.15)) continue;
            const g = Number(heightAt(x, z));
            if (!Number.isFinite(g) || g <= 0.2) continue;
            list.push({ pose: { x: 0, z: 0, base: 0, yaw: 0 }, world: { x, z, base: g, yaw: 0 }, hostPartId: null, ground: true, roof: false });
          }
        }
      }
    }
    site._extraBags = { count, list };
    return list;
  }

  normalizeSources(raw, storedCatalog = null) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const trees = Array.isArray(src.trees) ? [...new Set(src.trees.map(Number).filter((n) => Number.isSafeInteger(n) && n >= 0))].slice(0, 200) : [];
    const resources = Array.isArray(src.resources) ? [...new Set(src.resources.map((s) => String(s)))].slice(0, 200) : [];
    const hemp = Array.isArray(src.hemp) ? [...new Set(src.hemp.map((s) => String(s)).filter((s) => /^hemp-\d+$/.test(s)))].slice(0, 128) : [];
    // "Known sites" are backed by the shared WorldView catalog. Registering a
    // known physical site is the Slice B allowance; it is not discovery and
    // never creates an item or world record.
    const view = this.runtime.worldView;
    const catTrees = storedCatalog && Array.isArray(storedCatalog.trees) ? storedCatalog.trees : [];
    const catRes = storedCatalog && Array.isArray(storedCatalog.resources) ? storedCatalog.resources : [];
    const catHemp = storedCatalog && Array.isArray(storedCatalog.hemp) ? storedCatalog.hemp : [];
    for (const index of trees) {
      if (view.treeCatalog.has(index)) continue;
      // On restore the WorldView catalog is empty: re-register only the known
      // physical source rows saved with the site (same identities/positions
      // the client reported when the site was created; not new discovery).
      const known = catTrees.find((t) => t && Number(t.index) === index);
      if (known && view.addTree(known)) continue;
      const rec = this.room.world.trees.get(index);
      if (rec) view.addTree({ index, x: rec.x !== undefined ? rec.x : rec.base && rec.base.x, y: rec.y !== undefined ? rec.y : rec.base && rec.base.y, z: rec.z !== undefined ? rec.z : rec.base && rec.base.z, radius: rec.radius || rec.col && rec.col.r || 1, species: rec.species || 0 });
    }
    for (const id of resources) {
      if (view.resourceCatalog.has(id)) continue;
      const known = catRes.find((t) => t && t.id === id);
      if (known && view.addResource(known)) continue;
      const rec = this.room.world.resources.get(id);
      if (rec) view.addResource({ id, type: rec.type, x: rec.x, y: rec.y, z: rec.z, radius: rec.radius });
    }
    for (const id of hemp) {
      if (view.hempCatalog.has(id)) continue;
      const known = catHemp.find((t) => t && t.id === id);
      if (known && view.addHemp(known)) continue;
      const rec = this.room.world.hemp.get(id);
      if (rec) view.addHemp({ id, x: rec.x, y: rec.y, z: rec.z, radius: rec.radius, scale: rec.scale, yaw: rec.yaw });
    }
    return { trees, resources, hemp };
  }

  createSite(options = {}) {
    const r = this.runtime, room = this.room;
    if (!options || typeof options !== 'object') return { ok: false, reason: 'bad_options' };
    if (r.navigation) return { ok: false, reason: 'legacy_arena' };
    let blueprint;
    try {
      blueprint = options.blueprint ? clone(options.blueprint) : blueprints.generateBlueprint({ style: options.style || 'auto', seed: options.seed });
    } catch (e) { return { ok: false, reason: 'generation_failed', detail: String(e && e.message || e) }; }
    // A bot construction target must be a current (v2) eligible blueprint:
    // >= 1x2 ground tiles and the required Sleeping Bag + Tool Cupboard slots.
    // The sandbox 1x1 hut and legacy v1 blueprints are refused here.
    const v = blueprints.validateBotBlueprint(blueprint);
    if (!v.ok) return { ok: false, reason: 'invalid_blueprint', errors: v.errors };
    const p = options.placement || {};
    const placement = { x: Number(p.x), z: Number(p.z), yaw: Number.isFinite(Number(p.yaw)) ? Number(p.yaw) : 0, baseY: Number(p.baseY) };
    if (![placement.x, placement.z, placement.yaw, placement.baseY].every(Number.isFinite)) return { ok: false, reason: 'bad_placement' };
    // Per-foundation terrain skirts from the fit are part of the site plan
    // (absolute bottoms; a stepped base has a different skirt under each level).
    if (p.foundationBottoms && typeof p.foundationBottoms === 'object') placement.foundationBottoms = clone(p.foundationBottoms);
    const owner = String(options.owner || '');
    const rec = r.get(owner);
    if (!rec) return { ok: false, reason: 'unknown_owner' };
    if (rec.player.alive === false || !(rec.player.health > 0)) return { ok: false, reason: 'dead_owner' };
    // Slice D.5 work crews. Every listed member must be a living bot; the
    // owner is always included and leads the crew. The crew is fixed at
    // creation (no late join), so every persisted claim/ownership answer is
    // deterministic across restore.
    let crew = Array.isArray(options.crew) ? [...new Set(options.crew.map((id) => String(id)).filter(Boolean))] : [];
    if (!crew.length) crew = [owner];
    if (!crew.includes(owner)) crew.unshift(owner);
    if (crew.length > MAX_CREW) crew = [owner].concat(crew.filter((id) => id !== owner).slice(0, MAX_CREW - 1));
    for (const id of crew) {
      const c = r.get(id);
      if (!c) return { ok: false, reason: 'unknown_crew_member', botId: id };
      if (c.player.alive === false || !(c.player.health > 0)) return { ok: false, reason: 'dead_crew_member', botId: id };
    }
    const origin = typeof options.origin === 'string' && options.origin ? options.origin.slice(0, 32) : 'direct';
    // Command-started sites (/buildrequest, /groupbuild) come from the older
    // dense-grid planner in commands.js, whose baseY can sit a few decimetres
    // above the client-sampled local terrain max. Re-resolve the PLAYER-LEGAL
    // shared level here (same helper commands.js can call) so the first
    // foundation is actually placeable under the player rules. Direct/probe
    // sites keep the caller's explicit placement (so a deliberately illegal
    // top is refused by the build action itself, never silently rewritten).
    if (origin === 'buildrequest' || origin === 'groupbuild') {
      const heightAt = this.runtime.worldView && this.runtime.worldView.heightAt;
      const level = resolveBlueprintLevel(blueprint, placement, heightAt, [...room.world.builds.values()]);
      if (!level.ok) return { ok: false, reason: level.reason || 'terrain_not_player_legal', detail: { placement, baseY: level.baseY, unplaceable: level.unplaceable || null } };
      placement.baseY = level.baseY;
      // A flat request that only fits as a stepped base is upgraded here: the
      // site then builds the returned stepped blueprint (levels + step walls +
      // one entrance per level-region) through the same real build actions.
      if (level.blueprint && level.blueprint !== blueprint) blueprint = level.blueprint;
    }
    // A target may not be dropped on top of existing structures. Check only
    // footprint overlap with real builds; nothing is modified here.
    for (const part of blueprint.parts) {
      if (part.role !== 'foundation') continue;
      const d = blueprints.worldDescriptor(part, placement, placement.baseY);
      for (const b of room.world.builds.values()) {
        if (!b.d || !Array.isArray(b.d.poly)) continue;
        // Separating-axis test is in actions.js; a simple vertex/edge distance
        // test is enough to refuse an obviously occupied pad.
        const gap = Math.max(...d.poly.map(([x, z]) => -pointPolyDist(x, z, b.d.poly)));
        let overlaps = d.poly.some(([x, z]) => pointInPoly(x, z, b.d.poly)) || b.d.poly.some(([x, z]) => pointInPoly(x, z, d.poly));
        if (overlaps) return { ok: false, reason: 'site_obstructed', by: b.uid };
      }
    }
    let id = typeof options.id === 'string' && /^[A-Za-z0-9_.-]{1,48}$/.test(options.id) ? options.id : null;
    if (!id) { do { id = 'build-' + this.nextSiteSeq++; } while (this.sites.has(id)); }
    if (this.sites.has(id)) return { ok: false, reason: 'site_id_exists' };
    const name = String(options.name || (blueprint.title || 'Generated base') + ' ' + id).slice(0, 80);
    const normalizedSources = this.normalizeSources(options.sources);
    const sourceCatalog = { trees: [], resources: [], hemp: [] };
    for (const index of normalizedSources.trees) { const info = this.runtime.worldView.treeCatalog.get(index); if (info) sourceCatalog.trees.push(clone(info)); }
    for (const rid of normalizedSources.resources) { const info = this.runtime.worldView.resourceCatalog.get(rid); if (info) sourceCatalog.resources.push(clone(info)); }
    for (const hid of normalizedSources.hemp) { const info = this.runtime.worldView.hempCatalog.get(hid); if (info) sourceCatalog.hemp.push(clone(info)); }
    const site = {
      id, name, owner, crew, blueprint, placement,
      sources: normalizedSources, sourceCatalog, createdAt: Date.now(), updatedAt: Date.now(),
      legacy: false,
      status: 'active', paused: false, speed: Math.max(0.5, Math.min(8, Number(options.speed) || 2.8)),
      // Provenance for inspection. Older saves may still say 'builddemo';
      // new sites are always 'buildrequest' (or direct/probe fixtures).
      origin,
      lockCode: crewLockCode({ id, blueprint }),
      temporary: options.temporary === true,
      requestedBy: typeof options.requestedBy === 'string' && options.requestedBy ? options.requestedBy.slice(0, 64) : null,
      stats: { ordersStarted: 0, ordersDone: 0, ordersFailed: 0, gathers: 0, crafts: 0, smelts: 0, deliveries: 0, partsInstalled: 0, slotsInstalled: 0, removals: 0, reopened: 0, approachBlocks: 0, locksInstalled: 0, lockReopens: 0, completedAt: null,
        bootstrap: { rockTreeHits: 0, rockStoneHits: 0, toolsCrafted: [], toolsEquipped: [], completedAt: null } },
    };
    this._initLedger(site);
    this.sites.set(id, site);
    site.ledger.required = blueprintDemand(blueprint, crew.length);
    if (!room.agents.activities.enabled) room.enableActivities();
    room.agents.record('construction:site_created', { siteId: id, owner, crew, style: blueprint.style, seed: blueprint.seed, parts: blueprint.parts.length, requiredSlots: Object.keys(site.ledger.slots).length });
    this.reconcile(site);
    this.reconcile(site);
    this.stats.sitesCreated++;
    if (typeof room.changed === 'function') room.changed(true);
    return { ok: true, siteId: id, snapshot: this.snapshot(id) };
  }

  // ---- ledger projection ---------------------------------------------------
  _matchPart(part, exp, actualD) {
    const a = actualD || {}, t = part.type;
    if (t === 'foundation_sq' || t === 'foundation_tri') return near(a.x, exp.x) && near(a.z, exp.z) && near(a.top, exp.top, 0.015) && angleDiff(a.yaw, exp.yaw) < 0.02 && Array.isArray(a.poly);
    if (WALLS.has(t)) return near(a.cx, exp.cx) && near(a.cz, exp.cz) && near(a.base, exp.base, 0.015) && near(a.top, exp.top, 0.015) && angleDiff(a.yaw, exp.yaw) < 0.03;
    if (t === 'floor_sq' || t === 'floor_tri') return near(a.cx, exp.cx) && near(a.cz, exp.cz) && near(a.top, exp.top, 0.015) && angleDiff(a.yaw, exp.yaw) < 0.03;
    if (STAIRS.has(t)) return near(a.cx, exp.cx) && near(a.cz, exp.cz) && near(a.base, exp.base, 0.015) && near(a.maxY, exp.maxY, 0.02) && angleDiff(a.yaw, exp.yaw) < 0.03;
    return false;
  }
  _expectedSlot(site, def) {
    if (def.world) return { type: def.type, x: def.world.x, z: def.world.z, base: def.world.base, yaw: def.world.yaw };
    const pose = def.pose || { x: 0, z: 0, base: 0, yaw: 0 };
    const [x, z] = blueprints.transformXZ(pose.x, pose.z, site.placement);
    return { type: def.type, x, z, base: (Number(pose.base) || 0) + site.placement.baseY, yaw: (Number(pose.yaw) || 0) + site.placement.yaw };
  }
  _matchSlot(def, exp, rec) {
    if (!rec) return false;
    // Blueprint door slots accept the whole non-tiered door family; bots still
    // craft/install the historical Wood Door id `door` as the default.
    if (exp.type === 'door') { if (!pieces.isDoorType(rec.type)) return false; }
    else if (rec.type !== exp.type) return false;
    const d = rec.data || {};
    if (!near(d.x, exp.x, 0.03) || !near(d.z, exp.z, 0.03) || !near(d.base, exp.base, 0.02)) return false;
    if (exp.type === 'door') return angleDiff(d.yaw, exp.yaw) < 0.03;
    return true;
  }
  _siteChests(site) {
    const out = [];
    const crewSet = this._crewSet(site);
    for (const slot of site.blueprint.slots) {
      if (!slot.required) continue;
      const type = validTargetType(slot); if (!CHESTS.has(type)) continue;
      const l = site.ledger.slots[slot.id]; if (!l || l.state !== 'installed' || !l.uid) continue;
      const rec = this.room.world.deployables.get(l.uid);
      if (rec && crewSet.has(rec.owner) && CHESTS.has(rec.type)) out.push({ uid: rec.uid, counts: storageCounts(rec) });
    }
    return out;
  }
  reconcile(site) {
    const world = this.room.world, L = site.ledger, bp = site.blueprint, placement = site.placement;
    const crewSet = this._crewSet(site);
    const crewRecs = this._crewRecs(site);
    const builds = [...world.builds.values()].filter((b) => crewSet.has(b.owner));
    const usedB = new Set(), parts = {};
    for (const part of bp.parts) {
      const exp = blueprints.worldDescriptor(part, placement, placement.baseY);
      const old = L.parts[part.id] || { everInstalled: false };
      let uid = null;
      if (old.uid) { const b = world.builds.get(old.uid); if (b && !usedB.has(b.uid) && crewSet.has(b.owner) && b.type === part.type && this._matchPart(part, exp, b.d)) uid = b.uid; }
      if (!uid) for (const b of builds) { if (usedB.has(b.uid) || b.type !== part.type) continue; if (this._matchPart(part, exp, b.d)) { uid = b.uid; break; } }
      if (uid) usedB.add(uid);
      parts[part.id] = { state: uid ? 'installed' : 'planned', uid, type: part.type, role: part.role, storey: part.storey, everInstalled: !!(uid || old.everInstalled), supported: true };
      if (old.uid && !uid) {
        L.removals.push({ partId: part.id, uid: old.uid, at: Date.now() }); if (L.removals.length > 20) L.removals.shift();
        site.stats.removals++; this._event(site, 'part_missing', { partId: part.id, uid: old.uid });
        this.runtime.record('construction:part_missing', { siteId: site.id, partId: part.id, uid: old.uid });
      }
      if (uid && !old.uid && old.everInstalled) this._event(site, 'part_reinstalled', { partId: part.id, uid });
    }
    for (const part of bp.parts) { if (part.support && parts[part.id].state === 'installed' && parts[part.support.partId] && parts[part.support.partId].state !== 'installed') parts[part.id].supported = false; }
    L.parts = parts;

    const deploys = [...world.deployables.values()].filter((d) => crewSet.has(d.owner));
    const usedD = new Set(), slots = {};
    const livingIds = crewRecs.map((r) => r.id);
    for (const def of this._slotDefs(site)) {
      const exp = this._expectedSlot(site, def), old = L.slots[def.id] || { everInstalled: false };
      let uid = null;
      if (old.uid) { const d = world.deployables.get(old.uid); if (d && !usedD.has(d.uid) && crewSet.has(d.owner) && this._matchSlot(def, exp, d)) uid = d.uid; }
      if (!uid) for (const d of deploys) { if (usedD.has(d.uid)) continue; if (this._matchSlot(def, exp, d)) { uid = d.uid; break; } }
      if (uid) usedD.add(uid);
      const rec = uid ? world.deployables.get(uid) : null;
      let state = uid ? 'installed' : 'planned';
      const entry = { state, uid, type: exp.type, role: def.role, everInstalled: !!(uid || old.everInstalled) };
      if (def.bag) { entry.bagIndex = def.bagIndex; entry.assignedBot = this._bagAssignee(site, def); entry.owner = rec ? rec.owner : null; }
      if (def.door) {
        // A door is complete only when it carries a real code lock set to the
        // site's crew code. A door without one stays physically installed but
        // the slot is 'unlocked', so the site is NOT complete and the lock
        // order (real lock_door action + code_lock cost) reopens the work.
        const lock = rec && rec.data && rec.data.lock;
        const locked = !!(uid && lock && lock.locked === true && String(lock.code) === site.lockCode);
        if (uid && !locked) state = 'unlocked';
        entry.state = state;
        entry.locked = locked;
        if (locked) {
          const auth = Array.isArray(lock.authorized) ? lock.authorized.slice() : [];
          entry.lockAuthorized = auth;
          entry.missingCrew = livingIds.filter((id) => !auth.includes(id));
          entry.crewAuthorized = entry.missingCrew.length === 0;
        } else { entry.lockAuthorized = []; entry.missingCrew = livingIds.slice(); entry.crewAuthorized = false; }
        if (old.uid && uid) {
          if (old.state === 'installed' && state === 'unlocked') {
            site.stats.lockReopens = (site.stats.lockReopens || 0) + 1;
            this._event(site, 'lock_missing', { slotId: def.id, uid, reason: !lock ? 'no_lock' : (!lock.locked ? 'unlocked' : 'wrong_code') });
            this.runtime.record('construction:lock_missing', { siteId: site.id, slotId: def.id, uid });
          } else if (old.state !== 'installed' && state === 'installed') {
            site.stats.locksInstalled = (site.stats.locksInstalled || 0) + 1;
            this._event(site, 'lock_installed', { slotId: def.id, uid });
            this.runtime.record('construction:lock_installed', { siteId: site.id, slotId: def.id, uid, code: site.lockCode });
          }
          if (state === 'installed' && old.crewAuthorized === false && entry.crewAuthorized) {
            const crewAuthorized = entry.lockAuthorized.filter((id) => livingIds.includes(id));
            this._event(site, 'door_authorized', { slotId: def.id, uid, crewAuthorized });
            this.runtime.record('construction:door_authorized', { siteId: site.id, slotId: def.id, uid, crewAuthorized });
          }
        }
      }
      slots[def.id] = entry;
      if (old.uid && !uid) {
        site.stats.removals++; this._event(site, 'slot_missing', { slotId: def.id, uid: old.uid });
        this.runtime.record('construction:slot_missing', { siteId: site.id, slotId: def.id, uid: old.uid });
      }
      if (uid && !old.uid && old.everInstalled) this._event(site, 'slot_reinstalled', { slotId: def.id, uid });
    }
    L.slots = slots;

    // Delivered = physical stock in installed target chests. Carried = the
    // living crew's real inventories. Stock is their sum; nothing is virtual.
    const delivered = {};
    for (const slot of bp.slots) {
      if (!slot.required || !CHESTS.has(validTargetType(slot))) continue;
      const l = L.slots[slot.id]; if (!l || l.state !== 'installed') continue;
      const rec = world.deployables.get(l.uid); if (rec && crewSet.has(rec.owner)) addCounts(delivered, storageCounts(rec));
    }
    L.delivered = delivered;
    L.carriedBy = {};
    L.carried = {};
    for (const r of crewRecs) {
      const counts = inventoryCounts(r);
      L.carriedBy[r.id] = counts;
      addCounts(L.carried, counts);
    }
    L.stock = { ...L.delivered }; addCounts(L.stock, L.carried);
    const chests = this._siteChests(site);
    L.deliveredUid = chests.length ? chests[0].uid : null;
    L.deliveredSlots = chests.length;
    L.reconciledAt = Date.now();
  }
  _allInstalled(site) {
    const L = site.ledger;
    for (const id of Object.keys(L.parts)) { const p = L.parts[id]; if (p.state !== 'installed' || !p.supported) return false; }
    for (const id of Object.keys(L.slots)) {
      const s = L.slots[id];
      if (s.state !== 'installed') return false;
      // Locked doors are only complete once every living crew member is on the
      // real lock authorization list (through the real authorize_door action).
      if (s.crewAuthorized === false) return false;
    }
    return true;
  }

  // ---- demand + planning ---------------------------------------------------
  _wanted(site, options = {}) {
    const L = site.ledger, bp = site.blueprint, wanted = {};
    // Each living crew member keeps their own reusable build plan and crafted
    // stone tools (bootstrap equipment, never deposited). Count the missing
    // kits per member; build_plan first so its craft operation is the first
    // dependency-free op for a fresh single-builder site.
    // In a MIXED crew (some members already equipped, others still in their
    // own rock -> stone bootstrap) the main-phase plan covers only the ready
    // members: a bootstrapping member's carried wood/stone is earmarked for
    // their own plan + tools, and their kit is produced by their own
    // bootstrap orders, never demanded or crafted on their behalf.
    const split = options.empty ? null : this._bootstrapSplit(site);
    const mixed = !!(split && split.ready.length && split.booting.length);
    const crew = options.empty ? [] : (mixed ? split.ready : split.crew);
    const lanes = options.empty ? 1 : Math.max(1, crew.length);
    const stock = options.empty ? null : this._mainStock(site, split);
    const planStock = options.empty ? 0 : ((stock && stock.build_plan) || 0);
    const wantPlans = Math.max(options.forcePlan ? 1 : 0, lanes - planStock);
    if (wantPlans > 0) wanted.build_plan = wantPlans;
    for (const tool of BOOTSTRAP_TOOLS) {
      const missing = options.empty ? 1 : crew.filter((r) => countInventory(r, tool) < 1).length;
      if (missing > 0) wanted[tool] = (wanted[tool] || 0) + missing;
    }
    for (const part of bp.parts) {
      if (!options.empty && L.parts[part.id] && L.parts[part.id].state === 'installed') continue;
      for (const [item, n] of Object.entries(pieces.buildCost(part.type, 'wood') || {})) wanted[item] = (wanted[item] || 0) + n;
    }
    for (const def of this._slotDefs(site)) {
      const l = L.slots[def.id];
      if (def.door) {
        if (!options.empty && l && l.state === 'installed') continue;
        const rec = !options.empty && l && l.uid ? this.room.world.deployables.get(l.uid) : null;
        const physicalDoor = !!(rec && pieces.isDoorType(rec.type));
        if (options.empty || !physicalDoor) wanted[def.type] = (wanted[def.type] || 0) + 1;
        // Real code_lock cost: needed whenever there is no lock hardware yet
        // (a mounted-but-unlocked lock only needs its code set by lock_door).
        // A door whose real lock_door order is ALREADY in flight has reserved
        // its code_lock in that claim's withdraws; `_mainStock` subtracts that
        // reservation, so counting the same code_lock as still wanted made the
        // planner think the site was short and start a pointless extra
        // smelt/gather-metal expedition while the three locks were being
        // installed (live trial 2: alpha gathered 129 metal_ore + wood during
        // the lock sweep). Skip the demand while the lock claim owns it; if the
        // claim fails the demand immediately returns and the reserved item is
        // released.
        if ((options.empty || !(rec && rec.data && rec.data.lock)) && !(!options.empty && this._hasClaimKey(site, 'lock:' + def.id))) {
          wanted.code_lock = (wanted.code_lock || 0) + 1;
        }
        continue;
      }
      if (!options.empty && l && l.state === 'installed') continue;
      wanted[def.type] = (wanted[def.type] || 0) + 1;
    }
    return wanted;
  }
  _plan(site, rec = null) {
    if (site._planCache && site._planCache.seq === this._tickSeq) return site._planCache.plan;
    const wanted = this._wanted(site, {});
    const actor = rec || this.runtime.get(site.owner) || this._crewRecs(site)[0] || null;
    const tools = { wood: pickWoodTool(actor), node: pickNodeTool(actor) };
    const planner = new ProductionPlanner({ stock: this._mainStock(site), tools });
    const plan = planner.plan(wanted);
    // The planner returns fresh plain objects every call and nothing mutates
    // them afterwards; keep references instead of re-serialising the whole
    // operation list through JSON on every dispatch.
    site.ledger.remaining = { items: wanted, rawNeeds: { ...plan.rawNeeds }, operations: plan.operations, gaps: plan.gaps, ok: plan.ok,
      tools, estimatedNodeHits: plan.estimatedNodeHits };
    site._planCache = { seq: this._tickSeq, plan };
    return plan;
  }

  // ---- work order helpers --------------------------------------------------
  _withdrawPlan(rec, need, chests) {
    const live = chests.map((c) => ({ uid: c.uid, counts: { ...c.counts } }));
    const steps = [];
    for (const [id, nRaw] of Object.entries(need || {})) {
      const n = Math.ceil(Number(nRaw) - 1e-9); if (!(n > 0)) continue;
      let left = Math.max(0, n - countInventory(rec, id));
      for (const chest of live) {
        if (left <= 0) break;
        const have = chest.counts[id] || 0; if (have <= 0) continue;
        const take = Math.min(Math.ceil(have - 1e-9), left);
        if (take <= 0) continue;
        steps.push({ type: 'withdraw', containerUid: chest.uid, itemId: id, count: take, label: 'Withdraw ' + take + ' ' + id });
        chest.counts[id] = have - take; left -= take;
      }
      if (left > 0) return null;
    }
    return { steps };
  }
  _inReach(rec, point, reach) { const p = rec.player; return Math.hypot(point[0] - p.x, point[1] - (p.y + 1.7), point[2] - p.z) <= reach - 0.04; }
  _preflight(rec, targetX, targetZ, point, reach, standoff, standY, options = {}) {
    const p = rec.player;
    const selfOk = !options.minSelfDist || Math.hypot(p.x - targetX, p.z - targetZ) >= options.minSelfDist;
    const avoidOk = !Array.isArray(options.avoidPoly) || polygonDistance(p.x, p.z, options.avoidPoly) >= (Number.isFinite(Number(options.avoidMargin)) ? Number(options.avoidMargin) : 0.3);
    if (selfOk && avoidOk && this._inReach(rec, point, reach)) return { ok: true, inReach: true };
    const activities = this.runtime.activities;
    if (!activities || !activities.enabled) return { ok: false, reason: 'shared_activities_off' };
    const pick = activities.chooseApproach(rec, targetX, targetZ, point, reach, standoff, standY, { autoDoors: true, ...(Array.isArray(options.avoidPoly) ? { avoidPoly: options.avoidPoly, avoidMargin: options.avoidMargin } : {}) });
    if (pick && pick.ok) return { ok: true, goal: pick.goal };
    // Close-range deployable placement fallback (see WorkerRunner._tickPlace
    // and ActionRuntime._impactPlace self-push-out). Structural building never
    // takes this path: its avoidPoly stance requirement stays strict.
    if (options.allowCloseFallback && this._inReach(rec, point, reach)) return { ok: true, inReach: true, fallback: true };
    return { ok: false, reason: pick && pick.reason || 'no_approach', blockedGates: pick && pick.blockedGates || [] };
  }
  _startOrder(site, rec, order) {
    if (this._hasClaimKey(site, order.key)) return { ok: false, gap: 'claimed' };
    // Every concrete order can reserve materials from the chest. Track the
    // exact withdrawal plan on the claim so other members never promise the
    // same wood/stone/metal twice while the first worker is still walking to
    // the chest (the old race surfaced as deliver/withdraw insufficient_items).
    const withdraws = {};
    for (const st of order.steps || []) {
      if (st && st.type === 'withdraw' && st.itemId) withdraws[st.itemId] = (withdraws[st.itemId] || 0) + (Number(st.count) || 0);
    }
    const board = this.runtime.jobs;
    const params = { siteId: site.id, kind: order.kind, key: order.key };
    const job = board.addJob({ type: 'construction', label: (site.name + ': ' + (order.label || order.kind)).slice(0, 100), priority: 30, plan: 'construction:' + site.id, params });
    if (!job) return { ok: false, gap: 'job_create_failed' };
    const claimed = board.claimNext(rec.id, { types: ['construction'], plan: 'construction:' + site.id, ttlMs: 120000 });
    if (!claimed) { board.cancel(job.id, 'claim_failed'); return { ok: false, gap: 'job_claim_failed' }; }
    const started = this.room.botRunScript(rec.id, { name: site.name + ' · ' + order.label, speed: site.speed, steps: order.steps });
    if (!started.ok) { board.fail(claimed.id, started.reason || 'worker_start_failed'); return { ok: false, gap: started.reason || 'worker_start_failed' }; }
    board.start(claimed.id, rec.id, started.runId);
    site.ledger.claims[claimed.id] = { id: claimed.id, kind: order.kind, key: order.key, label: order.label || order.kind, botId: rec.id, runId: started.runId, at: Date.now(),
      withdraws,
      ...(order.meta ? { meta: clone(order.meta) } : {}) };
    site._planCache = null;
    site.stats.ordersStarted++; this.stats.ordersStarted++;
    this._event(site, 'order_started', { claimId: claimed.id, kind: order.kind, key: order.key, label: order.label || order.kind });
    this.runtime.record('construction:order_started', { siteId: site.id, jobId: claimed.id, kind: order.kind, key: order.key, steps: order.steps.length });
    if (typeof this.room.changed === 'function') this.room.changed(false);
    return { ok: true, claimId: claimed.id };
  }

  _monitor(site) {
    const board = this.runtime.jobs;
    for (const [id, claim] of Object.entries(site.ledger.claims)) {
      const job = board.get(id);
      if (!job) { delete site.ledger.claims[id]; this._event(site, 'claim_dropped', { claimId: id, key: claim.key }); continue; }
      if (job.status === 'done') { this._claimDone(site, claim, job); continue; }
      if (job.status === 'failed' || job.status === 'cancelled' || job.status === 'blocked') { this._claimFailed(site, claim, job, job.reason || job.status, null); continue; }
      const task = this.room.botTask(job.assignee || claim.botId || site.owner);
      if (!task || task.id !== job.runId) { board.fail(id, 'worker_task_lost'); this._claimFailed(site, claim, job, 'worker_task_lost', null); continue; }
      if (task.status === 'done') { board.complete(id, { runId: task.id, kind: claim.kind }); this._claimDone(site, claim, job); continue; }
      if (task.status === 'failed' || task.status === 'cancelled') { const reason = task.reason || task.status; board.fail(id, reason, { runId: task.id, detail: task.reasonDetail || null }); this._claimFailed(site, claim, job, reason, task); continue; }
      board.renew(id, 120000);
      if (task.status === 'interrupted') claim.paused = true; else delete claim.paused;
    }
  }
  _claimDone(site, claim, job) {
    delete site.ledger.claims[claim.id];
    site._planCache = null;
    if (claim.kind === 'smelt_collect' && claim.meta && claim.meta.furnaceUid) delete site.ledger.smelting[claim.meta.furnaceUid];
    if (this.runtime.knowledge && claim.meta && Array.isArray(claim.meta.targets)) {
      const k = this.runtime.knowledge, owner = claim.botId || site.owner;
      for (const key of claim.meta.targets) {
        if (!this._targetAlive(key)) k.markDepleted(owner, key);
        else { k.release(owner, key); k.observe(owner); }
      }
    } else if (this.runtime.knowledge && claim.meta && claim.meta.targetKey) {
      const k = this.runtime.knowledge, owner = claim.botId || site.owner, targetKey = claim.meta.targetKey;
      const task = this.room.botTask(owner), last = task && task.result && task.result.lastResult || null;
      if (last && (last.fell || last.depleted || last.kind === 'hemp')) k.markDepleted(owner, targetKey);
      else { k.release(owner, targetKey); k.observe(owner); }
    }
    site.stats.ordersDone++; this.stats.ordersDone++;
    if (claim.kind === 'gather') site.stats.gathers++;
    else if (claim.kind === 'craft') site.stats.crafts++;
    else if (claim.kind === 'smelt') site.stats.smelts++;
    else if (claim.kind === 'deliver') site.stats.deliveries++;
    else if (claim.kind === 'bootstrap_wood' || claim.kind === 'bootstrap_stone') {
      const { B, b } = this._bootStats(site, claim.botId || site.owner);
      const hits = (claim.meta && claim.meta.hits) || 0;
      if (claim.kind === 'bootstrap_wood') { B.rockTreeHits += hits; b.rockTreeHits += hits; } else { B.rockStoneHits += hits; b.rockStoneHits += hits; }
      this._event(site, claim.kind, { hits });
    } else if (claim.kind === 'bootstrap_craft') {
      const { B, b } = this._bootStats(site, claim.botId || site.owner);
      if (claim.meta && Array.isArray(claim.meta.tools)) {
        for (const t of claim.meta.tools) {
          if (!B.toolsCrafted.includes(t)) B.toolsCrafted.push(t);
          if (!B.toolsEquipped.includes(t)) B.toolsEquipped.push(t);
          if (!b.toolsCrafted.includes(t)) b.toolsCrafted.push(t);
          if (!b.toolsEquipped.includes(t)) b.toolsEquipped.push(t);
          this._event(site, 'bootstrap_tool_crafted', { tool: t });
        }
        this._event(site, 'bootstrap_tools_equipped', { tools: B.toolsEquipped.slice() });
      }
    }
    site.updatedAt = Date.now();
    this._event(site, 'order_done', { claimId: claim.id, kind: claim.kind, key: claim.key });
  }
  _claimFailed(site, claim, job, reason, task) {
    delete site.ledger.claims[claim.id];
    site._planCache = null;
    if (claim.kind === 'smelt' && claim.meta && claim.meta.smel && claim.meta.furnaceUid) delete site.ledger.smelting[claim.meta.furnaceUid];
    if (this.runtime.knowledge && claim.meta && Array.isArray(claim.meta.targets)) {
      const k = this.runtime.knowledge, owner = claim.botId || site.owner;
      const atCd = Date.now();
      const failDetail = task && task.reasonDetail ? task.reasonDetail : null;
      const approachFail = APPROACH_REASONS.has(reason) || !!(failDetail && failDetail.phase === 'approach');
      const cd = site.ledger.targetCooldown || (site.ledger.targetCooldown = {});
      for (const key of claim.meta.targets) {
        // Remember the failed target at site level too: _gatherCandidates adds
        // provisioned site.sources rows directly from the world view, so the
        // per-bot knowledge cooldown alone was bypassed and a nearest tree
        // that could not be reached/felled was retried by every bot in a tight
        // loop (live trial 2: 56 retries in 22 s while the last wood was
        // needed). Skip it for a while; other targets can be chosen.
        cd[key] = Math.max(cd[key] || 0, atCd + (approachFail ? 20000 : 8000));
        if (!this._targetAlive(key)) k.markGone(owner, key, reason);
        else { k.fail(owner, key, reason, 15000); k.release(owner, key); }
      }
    } else if (this.runtime.knowledge && claim.meta && claim.meta.targetKey) {
      const k = this.runtime.knowledge, owner = claim.botId || site.owner, targetKey = claim.meta.targetKey;
      const goneReasons = new Set(['target_gone', 'unknown_tree', 'unknown_resource', 'unknown_hemp', 'target_unpositioned', 'out_of_range', 'not_facing', 'no_ripe_berries']);
      if (goneReasons.has(reason)) k.markGone(owner, targetKey, reason);
      else { k.fail(owner, targetKey, reason, 15000); k.release(owner, targetKey); }
    }
    site.stats.ordersFailed++; this.stats.ordersFailed++;
    const detail = task && task.reasonDetail ? task.reasonDetail : null;
    const at = Date.now();
    site.ledger.failures.push({ kind: claim.kind, key: claim.key, reason, detail, at });
    if (site.ledger.failures.length > 30) site.ledger.failures.shift();
    site.ledger.lastError = { kind: claim.kind, key: claim.key, reason, detail, at };
    if (APPROACH_REASONS.has(reason) || (detail && detail.phase === 'approach')) {
      site.ledger.skipUntil[claim.key] = at + 3000;
      if (claim.kind === 'install_part' || claim.kind === 'install_slot') { site.ledger.navigationBlocks[claim.key] = { reason, blockedGates: detail && detail.blockedGates || [], at }; site.stats.approachBlocks++; }
    } else site.ledger.skipUntil[claim.key] = at + 1500; // never tight-loop the same rejected order; let the dispatcher try another ready candidate
    site.updatedAt = at;
    this._event(site, 'order_failed', { claimId: claim.id, kind: claim.kind, key: claim.key, reason });
    this.runtime.record('construction:order_failed', { siteId: site.id, jobId: claim.id, kind: claim.kind, key: claim.key, reason });
  }

  // A gather claim is only useful while its raw material is still missing.
  // Stock, deliveries and crafts change every tick; a claim that started as
  // "gather 80 cloth" can become pointless while the bot is still walking to
  // the first bush (the remaining raw need dropped to 20, then 0, as bags were
  // crafted/delivered). Previously such claims ran to the last target, and the
  // last sleeping bag stayed in the chest because its assigned placer was off
  // foraging eight hemp sites. Re-check every in-flight gather against the
  // CURRENT plan and cancel over-sized or no-longer-needed claims; the freed
  // bot returns to Priority 2 (deliver carried stock), then dispatches again
  // with a correctly sized batch. Partly harvested targets stay alive with
  // their real health so the next batch can reuse them immediately.
  _cancelGatherClaim(site, claim, reason = 'gather_need_covered') {
    const L = site.ledger;
    if (!L || !L.claims || !L.claims[claim.id]) return false;
    const board = this.runtime.jobs;
    const botId = claim.botId;
    if (botId && this.runtime.worker && typeof this.runtime.worker.cancel === 'function' && this.runtime.worker.isActive(botId)) {
      try { this.runtime.worker.cancel(botId, reason); } catch (e) { /* worker may already be finishing */ }
    }
    const job = board && typeof board.get === 'function' ? board.get(claim.id) : null;
    if (job && ['pending', 'ready', 'claimed', 'running'].includes(job.status) && typeof board.cancel === 'function') {
      try { board.cancel(claim.id, reason); } catch (e) { /* job already settled */ }
    }
    delete L.claims[claim.id];
    if (this.runtime.knowledge && claim.meta && Array.isArray(claim.meta.targets)) {
      const k = this.runtime.knowledge, owner = claim.botId || site.owner;
      for (const key of claim.meta.targets) {
        if (!this._targetAlive(key)) k.markGone(owner, key, reason);
        else k.release(owner, key);
      }
    }
    site._planCache = null;
    // A cancelled over-sized/obsolete trip is neither a completed gather nor a
    // failed order. Keep the historical started total consistent with the
    // done+failed invariant tests rely on, and expose the cancellation count.
    site.stats.ordersStarted = Math.max(0, (site.stats.ordersStarted || 0) - 1);
    this.stats.ordersStarted = Math.max(0, (this.stats.ordersStarted || 0) - 1);
    site.stats.ordersCancelled = (site.stats.ordersCancelled || 0) + 1;
    this.stats.ordersCancelled = (this.stats.ordersCancelled || 0) + 1;
    site.updatedAt = Date.now();
    this._event(site, 'order_cancelled', { claimId: claim.id, kind: claim.kind, key: claim.key, reason });
    this.runtime.record('construction:order_cancelled', { siteId: site.id, jobId: claim.id, kind: claim.kind, key: claim.key, reason });
    return true;
  }
  _reconcileGatherClaims(site) {
    const L = site.ledger;
    const claims = Object.values(L.claims || {}).filter((c) => c && c.kind === 'gather' && c.meta && c.meta.rawItem && Array.isArray(c.meta.targets) && c.meta.targets.length);
    if (!claims.length) return;
    const raw = this._plan(site).rawNeeds || {};
    const items = new Set(claims.map((c) => c.meta.rawItem));
    for (const item of items) {
      let remain = Number(raw[item] || 0);
      const list = claims.filter((c) => c.meta.rawItem === item).sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0) || String(a.id).localeCompare(String(b.id)));
      for (const claim of list) {
        const exp = Number(claim.meta.expectedYield) || 0;
        const task = this.room.botTask(claim.botId);
        // Leave paused/interrupted claims to the interruption flow, and let a
        // bot that is already on the final deposit step finish delivering what
        // it really carries (the inventory is then in the chest/stock).
        if (claim.paused || (task && task.status === 'interrupted')) { remain = Math.max(0, remain - exp); continue; }
        if (!task || ['done', 'failed', 'cancelled'].includes(task.status)) continue;
        const delivering = task.status === 'running' && (task.stepType === 'deposit' || /^Deliver gathered/i.test(String(task.stepLabel || '')));
        if (delivering) { remain = Math.max(0, remain - exp); continue; }
        if (!(exp > 0)) continue;
        if (remain <= 1e-6) { this._cancelGatherClaim(site, claim, 'gather_need_covered'); continue; }
        // Over-sized trip: right-size it ONLY while the bot is still at its
        // start (the tool-equip step, before it has walked toward a target).
        // Once it is actually walking/chopping/picking, never yank the order
        // just because other crew deposits shrank the remaining need: that
        // made the bot reverse mid-stride toward base for a new order, then
        // reverse again on the next deposit ("walks toward a tree then
        // switches toward base every half second"). Committed trips finish
        // and deposit real raw stock; any surplus stays in the site chest.
        // Cloth/no-tool orders (no equip step) are never over-size-cancelled
        // mid-walk — only a fully covered need (remain 0) cancels those.
        const avgTarget = exp / Math.max(1, claim.meta.targets.length);
        const atStartEquip = task.status === 'running' && task.stepType === 'equip';
        if (exp > remain + avgTarget + 1e-6 && atStartEquip) { this._cancelGatherClaim(site, claim, 'gather_need_covered'); continue; }
        remain = Math.max(0, remain - exp);
      }
    }
  }

  // ---- dispatch: one concrete order from live state ------------------------
  _partSortKey(part) {
    // 0 foundations, 1 full walls, 2 slabs/roofs, 3 stairs, 4 half-wall roof
    // parapets (after their roof-slab host), so a storey's parapets are the
    // last pieces raised on it.
    const kind = part.role === 'foundation' ? 0 : (part.role === 'wall' ? 1 : (part.role === 'slab' ? 2 : (part.role === 'half_wall' ? 4 : 3)));
    return [part.storey || 0, kind];
  }
  _tryInstallSlot(site, rec, def, chests, now) {
    const L = site.ledger, l = L.slots[def.id];
    if (!l || l.state === 'installed') return null;
    // Every sleeping bag is placed by its assigned crew member; the blueprint's
    // own rest slot is crew[0]'s bag, extras follow crew order.
    if (def.bag && this._bagAssignee(site, def) !== rec.id) return null;
    // A physically installed door with a missing/invalid lock is handled by the
    // lock order, never by placing a second door.
    if (def.door && l.uid) return null;
    const key = 'slot:' + def.id;
    if ((L.skipUntil[key] || 0) > now) return null;
    { const nb = L.navigationBlocks[key]; if (nb && nb.at && now - nb.at < 5000) return null; }
    if (this._hasClaimKey(site, key)) return null;
    let hostRec = null;
    if (!def.ground) {
      const host = L.parts[def.hostPartId];
      if (!host || host.state !== 'installed' || !host.uid) return null;
      hostRec = this.room.world.builds.get(host.uid); if (!hostRec || !this._crewSet(site).has(hostRec.owner)) return null;
    }
    const type = def.type;
    const wp = this._expectedSlot(site, def);
    // Another living body standing on the real placement footprint: first ask
    // that crew member to walk aside (ordinary body clearance, real goto).
    const blocker = this.runtime.actions && typeof this.runtime.actions.placeBodyBlocker === 'function' ? this.runtime.actions.placeBodyBlocker(type, wp.x, wp.z, wp.base, wp.yaw, rec.id) : null;
    if (blocker) return this._stepAsideDispatch(site, blocker.id, rec, def.id, now) || null;
    const withdraw = this._withdrawPlan(rec, { [type]: 1 }, chests);
    if (!withdraw) return null;
    const door = pieces.isDoorType(type);
    const radius = deployRadius(type);
    let tx, tz, point, reach, standoff, standY;
    if (door) {
      if (!hostRec || hostRec.type !== 'wall_doorway') return null;
      tx = Number(hostRec.d.cx); tz = Number(hostRec.d.cz);
      // Doors are hung from whichever side is reachable: foundation/floor inside
      // or the (possibly 0.3 m lower) terrain just outside the doorway.
      point = [tx, Number(hostRec.d.base) + 1, tz]; reach = DOOR_REACH; standoff = 1.7; standY = undefined;
    } else if (def.ground) {
      tx = wp.x; tz = wp.z; point = [tx, wp.base + 0.5, tz]; reach = FURNACE_REACH; standoff = placeStandoff(type); standY = wp.base;
    } else {
      if (!['foundation_sq', 'foundation_tri', 'floor_sq', 'floor_tri'].includes(hostRec.type)) return null;
      if (!near(hostRec.d.top, wp.base, 0.03)) return null;
      // Ring standoff = exact body clearance for the real footprint plus the
      // navigator's inward snap tolerance (sleeping bags need ~2.02 m; a 1.6 m
      // ring clips their long-axis corners with a 0.59 m body).
      tx = wp.x; tz = wp.z; point = [tx, Number(hostRec.d.top) + 0.5, tz]; reach = FURNACE_REACH; standoff = placeStandoff(type);
      // Extra crew bags may sit on a single-storey roof: the bot places them
      // from a ground stance within the shared 8 m reach (no stair route).
      standY = def.roof ? undefined : Number(hostRec.d.top);
    }
    // minSelfDist matches the real placement body rule: the placer's centre
    // must clear the piece's half-diagonal/circle + client body radius; the
    // ring stance starts at 1.6 m (1.8 m for sleeping bags), clear of it.
    const pf = this._preflight(rec, tx, tz, point, reach, standoff, standY, { minSelfDist: placeSelfClearance(type), allowCloseFallback: true });
    if (!pf.ok) {
      L.navigationBlocks[key] = { reason: pf.reason, blockedGates: pf.blockedGates || [], at: now };
      return null;
    }
    delete L.navigationBlocks[key];
    const place = { type: 'place', kind: type, x: wp.x, z: wp.z, yaw: wp.yaw, label: 'Install ' + type + ' (' + def.id + ')' };
    if (hostRec) place.hostUid = hostRec.uid;
    if (def.ground) place.base = wp.base;
    if (def.roof) place.roof = true;
    const steps = [...withdraw.steps, place];
    return this._startOrder(site, rec, { kind: 'install_slot', key, label: 'Install ' + type + ' ' + def.id, steps });
  }

  // Real code-lock step for a physically installed but unlocked/lock-less door:
  // the existing lock_door action consumes a real code_lock item when the door
  // has no hardware; mounted hardware only needs its code set. A stale locked
  // code is cleared with the existing unlock_door action first.
  _tryLockSlot(site, rec, def, chests, now) {
    const L = site.ledger, l = L.slots[def.id];
    if (!def.door || !l || l.state !== 'unlocked' || !l.uid) return null;
    // Doors are hung unlocked as soon as their doorway stands (early visible/
    // usable entrance), but the real code-lock hardware goes on once the rest
    // of the build is in place. Locking mid-build strands outside crew and
    // turns ordinary deliveries into door_locked/door_out_of_range retry loops;
    // doing the lock sweep near the end keeps the entrance usable throughout
    // and completes the secure door as the final step (smelting still runs
    // from minute ~2).
    const allBuilt = site.blueprint.parts.every((p) => L.parts[p.id] && L.parts[p.id].state === 'installed')
      && this._slotDefs(site).every((d) => d.door || (L.slots[d.id] && L.slots[d.id].state === 'installed'));
    if (!allBuilt) return null;
    const key = 'lock:' + def.id;
    if ((L.skipUntil[key] || 0) > now) return null;
    { const nb = L.navigationBlocks[key]; if (nb && nb.at && now - nb.at < 5000) return null; }
    if (this._hasClaimKey(site, key)) return null;
    const door = this.room.world.deployables.get(l.uid);
    if (!door || !pieces.isDoorType(door.type) || !this._crewSet(site).has(door.owner)) return null;
    const d = door.data || {};
    const tx = Number(d.x), tz = Number(d.z), base = Number(d.base) || 0;
    if (![tx, tz, base].every(Number.isFinite)) return null;
    // Check material availability BEFORE any approach plan: most unlocked
    // doors wait minutes for their code_lock metal. Preflighting every door for
    // every idle bot each tick was the single largest construction CPU sink.
    let withdraw = null;
    if (!d.lock) {
      withdraw = this._withdrawPlan(rec, { code_lock: 1 }, chests);
      if (!withdraw) return null;
    }
    const pf = this._preflight(rec, tx, tz, [tx, base + 1, tz], DOOR_REACH, 1.7, undefined);
    if (!pf.ok) { L.navigationBlocks[key] = { reason: pf.reason, blockedGates: pf.blockedGates || [], at: now }; return null; }
    delete L.navigationBlocks[key];
    const lock = d.lock, steps = [];
    if (!lock) {
      // A lock-less door needs one REAL code_lock item. Crafting it is real
      // work: 100 metal smelted from real metal ore in the site furnace.
      steps.push(...withdraw.steps);
      steps.push({ type: 'action', action: 'lock_door', params: { uid: door.uid, code: site.lockCode }, label: 'Install code lock on ' + def.id });
    } else if (!lock.locked) {
      // Mounted hardware whose code was cleared: lock_door re-sets the crew code.
      steps.push({ type: 'action', action: 'lock_door', params: { uid: door.uid, code: site.lockCode }, label: 'Set crew code on ' + def.id });
    } else if (String(lock.code) !== site.lockCode) {
      // Locked with a stale code: clear the old hardware code with the real
      // unlock_door action, then set the crew code (no new item is minted).
      steps.push({ type: 'action', action: 'unlock_door', params: { uid: door.uid }, label: 'Clear old code on ' + def.id });
      steps.push({ type: 'action', action: 'lock_door', params: { uid: door.uid, code: site.lockCode }, label: 'Set crew code on ' + def.id });
    } else return null;
    return this._startOrder(site, rec, { kind: 'lock_door', key, label: 'Lock door ' + def.id, steps });
  }

  // Crew authorization at locked site doors: any living member not on a lock's
  // authorized list walks to the door and enters the site's crew code through
  // the real authorize_door action (ordinary player-equivalent rule; wrong
  // code would still zap, ownership grants nothing for free).
  _doorAuthDispatch(site, rec, now) {
    const L = site.ledger;
    for (const def of this._slotDefs(site)) {
      if (!def.door) continue;
      const l = L.slots[def.id];
      if (!l || l.state !== 'installed' || !l.uid || l.crewAuthorized === true) continue;
      const door = this.room.world.deployables.get(l.uid);
      const lock = door && door.data && door.data.lock;
      if (!lock || !lock.locked || String(lock.code) !== site.lockCode) continue;
      if (Array.isArray(lock.authorized) && lock.authorized.includes(rec.id)) continue;
      const key = 'doorauth:' + def.id + ':' + rec.id;
      if ((L.skipUntil[key] || 0) > now) continue;
      { const nb = L.navigationBlocks[key]; if (nb && nb.at && now - nb.at < 5000) continue; }
      if (this._hasClaimKey(site, key)) continue;
      const d = door.data || {};
      const tx = Number(d.x), tz = Number(d.z), base = Number(d.base) || 0;
      if (![tx, tz, base].every(Number.isFinite)) continue;
      const pf = this._preflight(rec, tx, tz, [tx, base + 1, tz], DOOR_REACH, 1.7, undefined);
      if (!pf.ok) { L.navigationBlocks[key] = { reason: pf.reason, blockedGates: pf.blockedGates || [], at: now }; continue; }
      delete L.navigationBlocks[key];
      const steps = [{ type: 'action', action: 'authorize_door', params: { uid: door.uid, code: site.lockCode }, label: 'Authorize at locked door ' + def.id }];
      return this._startOrder(site, rec, { kind: 'authorize_door', key, label: 'Authorize at door ' + def.id, steps });
    }
    return null;
  }

  // Where a crew member steps aside to: on the dry doorway approach just
  // outside the main entrance (the blueprint's entrance approach is already
  // validated walkable).
  _stepAsidePoint(site) {
    const bp = site.blueprint, pl = site.placement;
    const en = Array.isArray(bp.entrances) && bp.entrances.length ? bp.entrances[0] : null;
    const slot = en && bp.slots.find((s) => s.id === en.outerSlotId);
    const part = slot && bp.parts.find((p) => p.id === slot.pose.hostPartId);
    const c = part ? blueprints.transformXZ(part.d.cx, part.d.cz, pl) : [pl.x, pl.z];
    const n = en && Array.isArray(en.outsideNormal) ? en.outsideNormal : [0, 1];
    const cs = Math.cos(pl.yaw), sn = Math.sin(pl.yaw);
    const nx = n[0] * cs + n[1] * sn, nz = -n[0] * sn + n[1] * cs;
    return { x: c[0] + nx * 2.25, z: c[1] + nz * 2.25 };
  }

  // A living crew member standing on a pending placement footprint is asked to
  // walk out to the doorway approach first (real goto order; no teleport, no
  // push-out). Non-crew players are never moved by a bot: the placement waits.
  _stepAsideDispatch(site, blockerId, rec, slotId, now) {
    if (!blockerId || blockerId === rec.id) return null;
    if (!this._crewSet(site).has(blockerId)) return null;
    const b = this.runtime.get(blockerId);
    if (!b || b.player.alive === false || !(b.player.health > 0)) return null;
    if (this.runtime.actions.isBusy(blockerId) || this.runtime.worker.isActive(blockerId)) return null;
    if (this.runtime.defense && typeof this.runtime.defense.isEngaged === 'function' && this.runtime.defense.isEngaged(blockerId)) return null;
    const key = 'aside:' + slotId + ':' + blockerId;
    if ((site.ledger.skipUntil[key] || 0) > now) return null;
    if (this._hasClaimKey(site, key)) return null;
    const p = this._stepAsidePoint(site);
    delete site.ledger.navigationBlocks[key];
    return this._startOrder(site, b, { kind: 'step_aside', key, label: 'Step clear of a build spot', steps: [{ type: 'goto', x: p.x, z: p.z, label: 'Step clear of the build spot' }] });
  }
  _partBuildStep(site, part) {
    const L = site.ledger, exp = blueprints.worldDescriptor(part, site.placement, site.placement.baseY);
    if (part.role === 'foundation') return { type: 'build', piece: part.type, x: exp.x, z: exp.z, yaw: exp.yaw, top: exp.top, label: 'Build foundation ' + part.id };
    const hs = part.support && L.parts[part.support.partId];
    if (!hs || hs.state !== 'installed' || !hs.uid) return null;
    if (part.role === 'wall') return { type: 'build', piece: part.type, hostUid: hs.uid, edge: part.d.e, label: 'Build ' + part.type + ' ' + part.id };
    if (part.role === 'half_wall') {
      // Half Wall parapets are edge-hosted on a roof slab. The world build
      // record drops blueprint-only fields, so pass `roof: true` explicitly:
      // the worker then stands on the walking storey below the roof and
      // reaches the 1.5 m railing from there (ActionRuntime geometry is the
      // same edge-hosted wall family: base = slab top, top = base + 1.5 m).
      const hostPart = site.blueprint.parts.find((p) => p.id === part.support.partId);
      const step = { type: 'build', piece: part.type, hostUid: hs.uid, edge: part.d.e, label: 'Build ' + part.type + ' ' + part.id };
      if (hostPart && hostPart.role === 'slab' && hostPart.slabRole === 'roof') step.roof = true;
      return step;
    }
    if (part.role === 'slab') return { type: 'build', piece: part.type, hostUid: hs.uid, x: exp.x, z: exp.z, yaw: exp.yaw, label: 'Build ' + (part.slabRole || 'slab') + ' ' + part.id };
    if (part.role === 'stairs') return { type: 'build', piece: part.type, hostUid: hs.uid, yaw: exp.yaw, label: 'Build ' + part.type + ' ' + part.id };
    return null;
  }
  _tryInstallPart(site, rec, part, chests, now) {
    const L = site.ledger, l = L.parts[part.id];
    if (!l || l.state === 'installed') return null;
    const key = 'part:' + part.id;
    if ((L.skipUntil[key] || 0) > now) return null;
    // A preflight that found no usable stance is retried after a short cooldown,
    // not on every tick for every idle crew member: the old retry storm issued
    // hundreds of expensive approach plans per second once walls existed.
    { const nb = L.navigationBlocks[key]; if (nb && nb.at && now - nb.at < 5000) return null; }
    if (this._hasClaimKey(site, key)) return null;
    // Foundation height parity: only attempt a foundation the PLAYER rule
    // allows at its own blueprint top right now (`exp.top` = baseY +
    // level*1.5 for a stepped base). Free local-nominal anchors go first;
    // same-level / one-step neighbours unlock as their installed neighbour
    // appears, so a not-yet-placeable tile is skipped (not failed) until a
    // player-legal adjacent foundation exists.
    if (part.role === 'foundation') {
      const heightAt = this.runtime.worldView && this.runtime.worldView.heightAt;
      if (typeof heightAt === 'function') {
        const exp = blueprints.worldDescriptor(part, site.placement, site.placement.baseY);
        const rule = foundationTopRule(exp.poly, exp.x, exp.z, exp.top, heightAt, [...this.room.world.builds.values()]);
        if (!rule.ok) return null;
      }
    }
    if (part.support) { const hs = L.parts[part.support.partId]; if (!hs || hs.state !== 'installed' || !hs.uid) return null; }
    if (countInventory(rec, 'build_plan') < 1 && ((L.stock && L.stock.build_plan) || 0) < 1) return null;
    const step = this._partBuildStep(site, part); if (!step) return null;
    const need = { ...(pieces.buildCost(part.type, 'wood') || {}) };
    // The reusable plan is needed in the builder's inventory for the action.
    if (countInventory(rec, 'build_plan') < 1) need.build_plan = 1;
    const withdraw = this._withdrawPlan(rec, need, chests);
    if (!withdraw) return null;
    let host = null;
    if (step.hostUid) { host = this.room.world.builds.get(step.hostUid); if (!host || !this._crewSet(site).has(host.owner)) return null; }
    const layout = buildLayout(step, host, rec.player); if (!layout) return null;
    const pf = this._preflight(rec, layout.tx, layout.tz, layout.point, BUILD_REACH, 2.2, layout.standY, layout.avoidPoly ? { avoidPoly: layout.avoidPoly, avoidMargin: layout.avoidMargin } : {});
    if (!pf.ok) {
      L.navigationBlocks[key] = { reason: pf.reason, blockedGates: pf.blockedGates || [], at: now };
      return null;
    }
    delete L.navigationBlocks[key];
    const steps = [...withdraw.steps, { ...step, label: step.label }];
    return this._startOrder(site, rec, { kind: 'install_part', key, label: step.label, steps });
  }
  _tryCraftOp(site, rec, op, chestUid, chests) {
    const recipe = rules.CRAFT_RECIPES.find((r) => r.id === op.recipeId);
    if (!recipe) return { ok: false, gap: 'unknown_recipe_' + op.recipeId };
    const key = 'craft:' + op.recipeId;
    if (this._hasClaimKey(site, key)) return null;
    const withdraw = this._withdrawPlan(rec, op.cost, chests);
    if (!withdraw) return null;
    const steps = [...withdraw.steps];
    for (let b = 0; b < op.batches; b++) steps.push({ type: 'action', action: 'craft', params: { recipeId: op.recipeId }, label: 'Craft ' + op.output + (op.batches > 1 ? ' ' + (b + 1) + '/' + op.batches : '') });
    if (chestUid) steps.push({ type: 'deposit', containerUid: chestUid, itemId: op.output, count: op.outputCount, label: 'Deliver ' + op.outputCount + ' ' + op.output });
    return this._startOrder(site, rec, { kind: 'craft', key, label: 'Craft ' + op.outputCount + ' ' + op.output, steps });
  }
  _installedFurnaces(site) {
    const crewSet = this._crewSet(site), out = [];
    for (const slot of site.blueprint.slots) {
      if (!slot.required || validTargetType(slot) !== 'furnace') continue;
      const l = site.ledger.slots[slot.id]; if (!l || l.state !== 'installed' || !l.uid) continue;
      const rec = this.room.world.deployables.get(l.uid);
      if (rec && rec.type === 'furnace' && crewSet.has(rec.owner)) out.push({ uid: l.uid, rec, slotId: slot.id, index: out.length + 1 });
    }
    return out;
  }
  _furnaceUid(site) { const f = this._installedFurnaces(site)[0]; return f ? f.uid : null; }
  _furnaceHasClaimOrPending(site, uid) {
    if (site.ledger.smelting && site.ledger.smelting[uid]) return true;
    for (const c of Object.values(site.ledger.claims || {})) if (c && c.meta && c.meta.furnaceUid === uid) return true;
    return false;
  }
  // Keep the planner's pipeline view honest across save/restore: a furnace
  // that is still burning or holding output/ore is an in-flight smelt even
  // though the in-memory claim table is not persisted.
  _syncSmelting(site) {
    if (!site.ledger.smelting) site.ledger.smelting = {};
    for (const f of this._installedFurnaces(site)) {
      if (site.ledger.smelting[f.uid]) continue;
      const st = f.rec.state || {};
      const ore = Array.isArray(st.ore) ? st.ore.filter((s) => s && s.id && s.count > 0) : [];
      const out = Array.isArray(st.output) ? st.output.filter((s) => s && s.id && s.count > 1e-9) : [];
      const hasOre = ore.length > 0, hasOut = out.length > 0;
      if (!hasOre && !hasOut) continue;
      // A just-started load/operate order owns the furnace already; don't
      // double-count it.
      let claimed = false;
      for (const c of Object.values(site.ledger.claims || {})) if (c && c.meta && c.meta.furnaceUid === f.uid) { claimed = true; break; }
      if (claimed) continue;
      const input = ore.length ? ore[0].id : null;
      const recipe = input ? config.FURNACE_RECIPES[input] : null;
      const output = recipe ? recipe.output : (out.find((s) => s.id !== 'charcoal') || out[0] || {}).id || null;
      const outCount = out.filter((s) => s.id === output).reduce((n, s) => n + Math.floor(s.count + 1e-9), 0);
      const oreCount = ore.reduce((n, s) => n + Math.floor(s.count + 1e-9), 0);
      const charExisting = out.filter((s) => s.id === 'charcoal').reduce((n, s) => n + Math.floor(s.count + 1e-9), 0);
      const fuelLeft = Number(st.fuel && st.fuel.count) || 0;
      site.ledger.smelting[f.uid] = { furnaceUid: f.uid, input, output, count: oreCount,
        outputCount: outCount + (input ? oreCount : 0), charcoalExpected: charExisting + Math.floor(fuelLeft * config.FURNACE_CHARCOAL_PER_WOOD + 1e-9),
        startedAt: Number(f.rec.lastTick) || Date.now(), restored: true };
    }
    // Drop stale pending entries for furnaces that were removed.
    const live = new Set(this._installedFurnaces(site).map((f) => f.uid));
    for (const uid of Object.keys(site.ledger.smelting)) if (!live.has(uid)) delete site.ledger.smelting[uid];
  }
  // Asynchronous, parallel smelting: one order only walks to a clean furnace,
  // loads fuel + ore into both physical slots and lights it, then releases the
  // bot immediately. The furnace burns unattended (the Room simulates it), so
  // three furnaces can run three chunks at once and no bot ever stands around
  // "waiting for metal" for five minutes. A separate collect order unloads
  // and delivers the finished output once the furnace goes out.
  _tryCollectFurnace(site, rec, chestUid, now) {
    if (!chestUid) return null;
    for (const f of this._installedFurnaces(site)) {
      const st = f.rec.state || {};
      const outputs = (Array.isArray(st.output) ? st.output : []).filter((s) => s && s.id && s.count > 1e-9);
      if (st.on === true || !outputs.length) continue;
      const key = 'collect:' + f.uid;
      if ((site.ledger.skipUntil[key] || 0) > now || this._hasClaimKey(site, key)) continue;
      if (this._furnaceHasClaimOrPending(site, f.uid) && !site.ledger.smelting[f.uid]) continue;
      // A start claim still walking to this furnace owns it.
      let startClaim = false;
      for (const c of Object.values(site.ledger.claims || {})) if (c && c.meta && c.meta.furnaceUid === f.uid) { startClaim = true; break; }
      if (startClaim) continue;
      const steps = [{ type: 'unloadFurnace', furnaceUid: f.uid, label: 'Take furnace ' + f.index + ' outputs' }];
      for (const s of outputs) steps.push({ type: 'deposit', containerUid: chestUid, itemId: s.id, label: 'Deliver furnace ' + f.index + ' ' + s.id });
      const out = this._startOrder(site, rec, { kind: 'smelt_collect', key, label: 'Collect furnace ' + f.index + ' output', steps, meta: { furnaceUid: f.uid } });
      if (out && out.ok) return out;
    }
    return null;
  }
  _cleanFurnaces(site) {
    return this._installedFurnaces(site).filter((f) => {
      const st = f.rec.state || {};
      if (st.on === true) return false;
      if ((st.ore || []).some((s) => s && s.count > 1e-9)) return false;
      if ((st.output || []).some((s) => s && s.count > 1e-9)) return false;
      return !this._furnaceHasClaimOrPending(site, f.uid);
    });
  }
  _trySmeltAll(site, rec, plan, chestUid, chests, now) {
    if (!chestUid) return null;
    const smeltOps = (plan.operations || []).filter((o) => o.kind === 'smelt');
    if (!smeltOps.length) return null;
    const pending = Object.values(site.ledger.smelting || {});
    for (const op of smeltOps) {
      const clean = this._cleanFurnaces(site);
      if (!clean.length) return null;
      const pendingForOp = pending.filter((p) => p && p.input === op.input && p.output === op.output);
      const opCount = Math.floor(Number(op.batches) || 0);
      if (!(opCount > 0)) continue;
      const totalNeed = opCount + pendingForOp.reduce((n, p) => n + (Number(p.outputCount) || 0), 0);
      // Divide the WHOLE remaining demand evenly across every furnace that is
      // either clean or already burning this recipe, so three furnaces split
      // 300 ore as 100/100/100 and 100 ore as 34/34/32 (~100 s instead of 5 min).
      const lanes = Math.max(clean.length + pendingForOp.length, this._installedFurnaces(site).length);
      let runCount = Math.min(opCount, Math.max(1, Math.ceil(totalNeed / Math.max(1, lanes))));
      let loadsPlan = furnace.planFurnaceOreLoads(clean[0].rec.state, op.input, runCount);
      if (!loadsPlan.ok) {
        const cap = furnace.furnaceOreLoadCapacity(clean[0].rec.state, op.input);
        if (!(cap > 0)) continue;
        runCount = Math.min(runCount, cap);
        loadsPlan = furnace.planFurnaceOreLoads(clean[0].rec.state, op.input, runCount);
        if (!loadsPlan.ok) continue;
      }
      const perItemBurn = Number(op.burnSeconds) / Math.max(1, opCount);
      const runWood = perItemBurn * runCount * config.FURNACE_WOOD_PER_SECOND;
      const fuel = Math.ceil(runWood - 1e-9);
      const charcoalExpected = Math.floor(runWood * config.FURNACE_CHARCOAL_PER_WOOD + 1e-9);
      if (fuel > config.FURNACE_WOOD_CAPACITY) continue;
      // Pick the first clean furnace that does not already have a key claim.
      const f = clean.find((x) => !this._hasClaimKey(site, 'smelt:' + x.uid + ':' + op.input));
      if (!f) continue;
      loadsPlan = furnace.planFurnaceOreLoads(f.rec.state, op.input, runCount);
      if (!loadsPlan.ok) continue;
      const withdraw = this._withdrawPlan(rec, { [op.input]: runCount, wood: fuel }, chests);
      if (!withdraw) continue;
      const key = 'smelt:' + f.uid + ':' + op.input;
      const steps = [...withdraw.steps,
        { type: 'loadFurnace', furnaceUid: f.uid, itemId: 'wood', count: fuel, label: 'Fuel furnace ' + f.index + ' (' + fuel + ' wood)' }];
      for (const load of loadsPlan.loads) steps.push({ type: 'loadFurnace', furnaceUid: f.uid, itemId: op.input, count: load.count, slot: load.slot, label: 'Load furnace ' + f.index + ' ' + load.count + ' ' + op.input + ' (slot ' + (load.slot + 1) + ')' });
      steps.push({ type: 'operateFurnace', furnaceUid: f.uid, on: true, label: 'Light furnace ' + f.index });
      const res = this._startOrder(site, rec, { kind: 'smelt', key, label: 'Start smelt ' + op.output + ' (' + runCount + ' ore, furnace ' + f.index + ')', steps,
        meta: { furnaceUid: f.uid, smelt: true, input: op.input, output: op.output, runCount, fuel, charcoalExpected } });
      if (res && res.ok) {
        site.ledger.smelting[f.uid] = { furnaceUid: f.uid, input: op.input, output: op.output, count: runCount, outputCount: runCount, charcoalExpected, startedAt: Date.now() };
        site._planCache = null;
        return res;
      }
    }
    return null;
  }
  // ---- Slice B retrofit: rock-only bootstrap then stone-tool main gathering -
  // Every ordinary builder starts with only Rock + Torch. Before any base
  // material is accumulated it must: gather 420 wood with the rock (17 tree
  // hits -> 425, 50% yield), gather 200 stone with the rock (6 node hits ->
  // 214), craft build_plan, then craft and equip BOTH Stone Axe and Stone
  // Pickaxe. Only after both tools are carried does the normal construction
  // planner run (main gathering with those stone tools at 75% yield).
  _bootstrapInfo(rec) {
    const inv = inventoryCounts(rec);
    const missingTools = BOOTSTRAP_TOOLS.filter((t) => !(inv[t] > 0));
    const hasPlan = (inv.build_plan || 0) > 0;
    const woodNeed = missingTools.length * 200 + (hasPlan ? 0 : 20);
    const stoneNeed = missingTools.length * 100;
    return { missingTools, hasPlan, woodNeed, stoneNeed,
      woodShort: Math.max(0, woodNeed - (inv.wood || 0)), stoneShort: Math.max(0, stoneNeed - (inv.stone || 0)),
      done: missingTools.length === 0 && hasPlan };
  }
  _bootStats(site, botId) {
    const B = site.stats.bootstrap || (site.stats.bootstrap = { rockTreeHits: 0, rockStoneHits: 0, toolsCrafted: [], toolsEquipped: [], completedAt: null, byBot: {} });
    if (!B.byBot || typeof B.byBot !== 'object') B.byBot = {};
    const key = String(botId || site.owner);
    let b = B.byBot[key];
    if (!b) b = B.byBot[key] = { rockTreeHits: 0, rockStoneHits: 0, toolsCrafted: [], toolsEquipped: [], completedAt: null };
    return { B, b, key };
  }
  _allBootstrapped(site) {
    const crew = this._crewRecs(site);
    return crew.length > 0 && crew.every((r) => this._bootstrapInfo(r).done);
  }
  // Living crew split by their OWN bootstrap state. "Ready" means the member
  // personally carries both stone tools and their build plan; no shared stock
  // or another member's kit counts toward it.
  _bootstrapSplit(site) {
    const crew = this._crewRecs(site);
    const ready = [], booting = [];
    for (const r of crew) (this._bootstrapInfo(r).done ? ready : booting).push(r);
    return { crew, ready, booting };
  }
  // Main-phase stock for the planner. A mixed crew only counts what is truly
  // available to shared base work: physical site chest stock plus the carried
  // inventories of ready members. A bootstrapping member's carried wood/stone
  // is reserved for their own kit and must not mask a raw shortage (once they
  // finish, their surplus joins this projection on the next tick).
  _claimReservations(site) {
    const reserved = {};
    for (const c of Object.values(site.ledger.claims || {})) {
      for (const [id, n] of Object.entries((c && c.withdraws) || {})) reserved[id] = (reserved[id] || 0) + (Number(n) || 0);
    }
    return reserved;
  }
  _availableChests(site) {
    const reserved = this._claimReservations(site);
    return this._siteChests(site).map((c) => {
      const counts = { ...c.counts };
      for (const id of Object.keys(counts)) {
        if (reserved[id] > 0) { const use = Math.min(counts[id], reserved[id]); counts[id] -= use; reserved[id] -= use; }
      }
      return { uid: c.uid, counts };
    });
  }
  _mainStock(site, split = null) {
    const s = split || this._bootstrapSplit(site);
    let stock;
    if (!(s.ready.length && s.booting.length)) stock = { ...site.ledger.stock };
    else {
      stock = { ...(site.ledger.delivered || {}) };
      for (const r of s.ready) addCounts(stock, inventoryCounts(r));
    }
    // Chest withdrawals already promised to in-flight orders are unavailable
    // to the planner until those orders finish/fail.
    const reserved = this._claimReservations(site);
    for (const [id, n] of Object.entries(reserved)) if (stock[id] !== undefined) stock[id] = Math.max(0, Number(stock[id]) - n);
    // Outputs that a furnace is already producing are real pipeline stock:
    // count them so the planner does not queue another 5-minute burn or a
    // second gather trip for metal that is already on its way.
    for (const p of Object.values(site.ledger.smelting || {})) {
      if (!p) continue;
      if (p.output && p.outputCount > 0) stock[p.output] = (stock[p.output] || 0) + Number(p.outputCount);
      if (p.charcoalExpected > 0) stock.charcoal = (stock.charcoal || 0) + Number(p.charcoalExpected);
    }
    return stock;
  }
  _noteBootstrapComplete(site, rec) {
    if (!this._bootstrapInfo(rec).done) return false;
    const now = Date.now(), { B, b } = this._bootStats(site, rec.id);
    for (const t of BOOTSTRAP_TOOLS) {
      if (!B.toolsCrafted.includes(t)) B.toolsCrafted.push(t);
      if (!B.toolsEquipped.includes(t)) B.toolsEquipped.push(t);
    }
    if (!b.completedAt) {
      b.completedAt = now;
      site.updatedAt = now;
      this._event(site, 'bootstrap_complete', { botId: rec.id, tools: BOOTSTRAP_TOOLS.slice(), rockTreeHits: b.rockTreeHits, rockStoneHits: b.rockStoneHits });
      this.runtime.record('construction:bootstrap_complete', { siteId: site.id, owner: site.owner, botId: rec.id, rockTreeHits: b.rockTreeHits, rockStoneHits: b.rockStoneHits });
    }
    if (this._allBootstrapped(site) && !B.completedAt) B.completedAt = now;
    return true;
  }
  // Slice C: when no provisioned source is left, the builder may only use a
  // target it has actually perceived (knowledge) and must claim it before
  // walking over. The live world record is still re-checked here; a remembered
  // sighting never overrides current world truth.
  _knowledgeGatherCandidate(site, rec, item) {
    const k = this.runtime.knowledge, d = this.runtime.discovery, view = this.runtime.worldView;
    if (!k || !d || !view) return null;
    for (let tries = 0; tries < 8; tries++) {
      // A memory candidate another crew order already owns (e.g. an equipped
      // member's main gather vs a bootstrapper's rock gather) is skipped BEFORE
      // claiming so the next-best candidate can be chosen.
      const cand = d.pickAndClaim(rec, item, { skip: (c) => this._targetClaimed(site, c.key) });
      if (!cand) return null;
      let info = null;
      if (cand.kind === 'tree') info = view.treeState(Number(cand.index));
      else if (cand.kind === 'resource') info = view.resourceState(cand.id);
      else if (cand.kind === 'hemp') info = view.hempState(cand.id);
      const live = info && info.alive !== false && !(Number.isFinite(Number(info.health)) && !(info.health > 0));
      if (!live) { k.markGone(rec.id, cand.key, 'target_gone'); continue; }
      return { cand, info };
    }
    return null;
  }

  // A bootstrapping member gathers ONLY the wood/stone their own build plan +
  // stone tools need and keeps it in their own inventory (never deposited into
  // the site chest while still bootstrapping: that would drain the materials
  // they must craft with, and a locked base must not block their own kit).
  _tryBootstrapGather(site, rec, kind, need) {
    const view = this.runtime.worldView, tool = TOOL_TIER.bootstrap;
    if (kind === 'wood') {
      for (const idx of site.sources.trees) {
        const info = view.treeState(idx);
        if (!info || !info.alive || !(info.health > 0)) continue;
        if (this._targetClaimed(site, 'tree:' + idx)) continue;
        const total = rules.toolYieldTotal(tool, rules.TREE_WOOD_TOTAL);
        const done = rules.TREE_HITS - info.health, base = Math.floor(total * done / rules.TREE_HITS + 1e-9);
        let hits = 0, got = 0;
        for (let k = 1; k <= info.health && got < need; k++) { hits = k; got = Math.floor(total * (done + k) / rules.TREE_HITS + 1e-9) - base; }
        if (!(hits > 0)) continue;
        const steps = [{ type: 'equip', tool, label: 'Take rock' },
          { type: 'chopTree', treeIndex: idx, hits, label: 'Chop tree ' + idx + ' ×' + hits + ' with rock (bootstrap wood)' }];
        const out = this._startOrder(site, rec, { kind: 'bootstrap_wood', key: 'bootstrap:wood:' + idx, label: 'Bootstrap wood (' + need + ' needed, rock)', steps, meta: { hits, target: 'tree:' + idx } });
        if (out && out.ok) return out;
      }
      const kc = this._knowledgeGatherCandidate(site, rec, 'wood');
      if (kc) {
        const info = kc.info, idx = Number(info.index), total = rules.toolYieldTotal(tool, rules.TREE_WOOD_TOTAL);
        const done = rules.TREE_HITS - info.health, base = Math.floor(total * done / rules.TREE_HITS + 1e-9);
        let hits = 0, got = 0;
        for (let k = 1; k <= info.health && got < need; k++) { hits = k; got = Math.floor(total * (done + k) / rules.TREE_HITS + 1e-9) - base; }
        if (hits > 0) {
          const steps = [{ type: 'equip', tool, label: 'Take rock' },
            { type: 'chopTree', treeIndex: idx, hits, label: 'Chop discovered tree ' + idx + ' ×' + hits + ' with rock (bootstrap wood)' }];
          const out = this._startOrder(site, rec, { kind: 'bootstrap_wood', key: 'bootstrap:wood:' + idx, label: 'Bootstrap wood (' + need + ' needed, rock)', steps, meta: { hits, target: kc.cand.key, targetKey: kc.cand.key, discovered: true } });
          if (out && out.ok) return out;
        }
        this.runtime.knowledge.release(rec.id, kc.cand.key);
      }
      return { ok: false, gap: this._gatherCandidates(site, rec, 'wood', true).length ? 'waiting_for_wood' : 'search_for_wood' };
    }
    for (const id of site.sources.resources) {
      const info = view.resourceState(id);
      if (!info || !info.alive || !(info.health > 0)) continue;
      if (this._targetClaimed(site, 'resource:' + id)) continue;
      const def = rules.RESOURCE_TYPES[info.type]; const rawTotal = def && def.rewards && def.rewards.stone; if (!(rawTotal > 0)) continue;
      const total = rules.toolYieldTotal(tool, rawTotal);
      const done = info.hitsTaken || 0, base = Math.floor(total * done / NODE_HITS + 1e-9);
      let hits = 0, got = 0;
      for (let k = 1; k <= info.health && got < need; k++) { hits = k; got = Math.floor(total * (done + k) / NODE_HITS + 1e-9) - base; }
      if (!(hits > 0)) continue;
      const steps = [{ type: 'equip', tool, label: 'Take rock' },
        { type: 'gather', resourceId: id, hits, label: 'Mine ' + id + ' ×' + hits + ' with rock (bootstrap stone)' }];
      const out = this._startOrder(site, rec, { kind: 'bootstrap_stone', key: 'bootstrap:stone:' + id, label: 'Bootstrap stone (' + need + ' needed, rock)', steps, meta: { hits, target: 'resource:' + id } });
      if (out && out.ok) return out;
    }
    const kc = this._knowledgeGatherCandidate(site, rec, 'stone');
    if (kc) {
      const info = kc.info, id = info.id, def = rules.RESOURCE_TYPES[info.type];
      const rawTotal = def && def.rewards && def.rewards.stone;
      if (rawTotal > 0) {
        const total = rules.toolYieldTotal(tool, rawTotal), done = info.hitsTaken || 0, base = Math.floor(total * done / NODE_HITS + 1e-9);
        let hits = 0, got = 0;
        for (let k = 1; k <= info.health && got < need; k++) { hits = k; got = Math.floor(total * (done + k) / NODE_HITS + 1e-9) - base; }
        if (hits > 0) {
          const steps = [{ type: 'equip', tool, label: 'Take rock' },
            { type: 'gather', resourceId: id, hits, label: 'Mine discovered ' + id + ' ×' + hits + ' with rock (bootstrap stone)' }];
          const out = this._startOrder(site, rec, { kind: 'bootstrap_stone', key: 'bootstrap:stone:' + id, label: 'Bootstrap stone (' + need + ' needed, rock)', steps, meta: { hits, target: kc.cand.key, targetKey: kc.cand.key, discovered: true } });
          if (out && out.ok) return out;
        }
      }
      this.runtime.knowledge.release(rec.id, kc.cand.key);
    }
    return { ok: false, gap: this._gatherCandidates(site, rec, 'stone', true).length ? 'waiting_for_stone' : 'search_for_stone' };
  }
  _bootstrapDispatch(site, rec, now) {
    const boot = this._bootstrapInfo(rec);
    if (boot.done) { this._noteBootstrapComplete(site, rec); return null; }
    if (boot.woodShort > 0) return this._tryBootstrapGather(site, rec, 'wood', boot.woodShort);
    if (boot.stoneShort > 0) return this._tryBootstrapGather(site, rec, 'stone', boot.stoneShort);
    if (!boot.hasPlan) {
      return this._startOrder(site, rec, { kind: 'bootstrap_craft', key: 'bootstrap:craft:build_plan', label: 'Craft build_plan (bootstrap)',
        steps: [{ type: 'action', action: 'craft', params: { recipeId: 'build_plan' }, label: 'Craft build_plan (bootstrap)' }], meta: { plan: true } });
    }
    // Materials are in the builder's inventory: craft the missing stone tools,
    // then equip BOTH stone tools before any main-phase gathering order.
    const steps = [];
    for (const t of BOOTSTRAP_TOOLS) if (boot.missingTools.includes(t)) steps.push({ type: 'action', action: 'craft', params: { recipeId: t }, label: 'Craft ' + t });
    for (const t of BOOTSTRAP_TOOLS) steps.push({ type: 'equip', tool: t, label: 'Equip ' + t });
    return this._startOrder(site, rec, { kind: 'bootstrap_craft', key: 'bootstrap:craft:tools', label: 'Craft + equip stone tools', steps, meta: { tools: BOOTSTRAP_TOOLS.slice(), crafted: boot.missingTools.slice() } });
  }

  // Tool Cupboard authorization: whenever a covering cupboard exists at the
  // site and the owner is not on its authorized list, stop and self-authorize
  // first (same E-interaction rule a human uses; ownership never bypasses).
  _authDispatch(site, rec) {
    if (typeof this.room._coveringCupboards !== 'function' || typeof this.room._cupboardAuthorized !== 'function') return null;
    const cover = this.room._coveringCupboards(site.placement.x, site.placement.z);
    if (!cover.length) return null;
    const missing = cover.find((c) => !this.room._cupboardAuthorized(c, rec.id));
    if (!missing) return null;
    const steps = [{ type: 'authorizeCupboard', cupboardUid: missing.uid, label: 'Authorize at Tool Cupboard' }];
    return this._startOrder(site, rec, { kind: 'authorize_cupboard', key: 'authorize:' + missing.uid + ':' + rec.id, label: 'Authorize at Tool Cupboard', steps });
  }

  // Every live, unclaimed source for one raw item, nearest first. Provisioned
  // site rows (wide scene window around the base) come first; perceived/
  // streamed knowledge fills in anything discovered later.
  _gatherCandidates(site, rec, item, ignoreClaims = false) {
    const view = this.runtime.worldView, k = this.runtime.knowledge;
    if (!view) return [];
    const out = [], seen = new Set();
    const p = rec.player;
    const dist = (x, z) => Math.hypot(Number(x) - p.x, Number(z) - p.z);
    const add = (kind, key, info, knowledgeKey, x, y, z) => {
      if (!info || seen.has(key) || (!ignoreClaims && this._targetClaimed(site, key))) return;
      const cooldown = site.ledger.targetCooldown;
      if (cooldown && (cooldown[key] || 0) > Date.now()) return;
      if (info.alive === false) return;
      if (Number.isFinite(Number(info.health)) && !(Number(info.health) > 0)) return;
      seen.add(key);
      out.push({ kind, key, knowledgeKey, info, x: Number(x), y: Number(y), z: Number(z), dist: dist(x, z) });
    };
    if (item === 'wood') {
      for (const idx of site.sources.trees || []) {
        const info = view.treeState(idx); if (!info) continue;
        add('tree', 'tree:' + idx, info, 'tree:' + idx, info.x, info.y, info.z);
      }
    } else if (item === 'cloth') {
      for (const hid of site.sources.hemp || []) {
        const info = typeof view.hempState === 'function' ? view.hempState(hid) : null;
        if (!info) continue;
        add('hemp', 'hemp:' + hid, info, 'hemp:' + hid, info.x, info.y, info.z);
      }
    } else {
      for (const id of site.sources.resources || []) {
        const info = view.resourceState(id); if (!info) continue;
        const def = rules.RESOURCE_TYPES[info.type];
        if (!(def && def.rewards && def.rewards[item] > 0)) continue;
        add('resource', 'resource:' + id, info, 'resource:' + id, info.x, info.y, info.z);
      }
    }
    if (k && typeof k.candidates === 'function') {
      const wantKind = item === 'wood' ? 'tree' : item === 'cloth' ? 'hemp' : 'resource';
      let list = [];
      try { list = k.candidates(rec.id, item, { includeGroup: true, maxAgeMs: 300000, limit: 32 }); } catch (e) { list = []; }
      for (const c of list) {
        if (!c || c.kind !== wantKind) continue;
        if (c.kind === 'tree') {
          const idx = Number(c.index), key = c.key || ('tree:' + idx);
          const info = view.treeState(idx); if (!info) continue;
          add('tree', 'tree:' + idx, info, key, info.x, info.y, info.z);
        } else if (c.kind === 'hemp') {
          const id = String(c.id), key = c.key || ('hemp:' + id);
          const info = typeof view.hempState === 'function' ? view.hempState(id) : null; if (!info) continue;
          add('hemp', 'hemp:' + id, info, key, info.x, info.y, info.z);
        } else if (c.kind === 'resource') {
          const id = String(c.id), key = c.key || ('resource:' + id);
          const info = view.resourceState(id); if (!info) continue;
          const def = rules.RESOURCE_TYPES[info.type];
          if (!(def && def.rewards && def.rewards[item] > 0)) continue;
          add('resource', 'resource:' + id, info, key, info.x, info.y, info.z);
        }
      }
    }
    out.sort((a, b) => a.dist - b.dist || String(a.key).localeCompare(String(b.key)));
    return out;
  }
  // Plan one batched trip for an item: chain up to 6 trees / 8 hemp plants /
  // 3 ore nodes from nearest-first live targets and deposit once on the way
  // back. This removes the old one-tree-per-round-trip pattern that made a
  // 30-tree tower a 30-trip marathon.
  _pickGatherBatch(site, rec, item, need) {
    const view = this.runtime.worldView, k = this.runtime.knowledge;
    if (!view) return null;
    const tool = item === 'wood' ? pickWoodTool(rec) : (item === 'cloth' ? null : pickNodeTool(rec));
    // Keep wood trips short throughout a live build. One tree before the first
    // foundation, then at most two trees (1,500 wood) per trip. Six-tree
    // batches let one member disappear for ~100 s, and when the first free
    // member claimed all remaining trees the rest of the crew fell into
    // low-priority explore/forage while the site stood still for over two
    // minutes. Two-tree trips deliver frequently enough that the crew keeps
    // raising walls between deliveries, and leave a sliver of need for the
    // next free member to claim instead of one bot taking everything.
    // Cloth is capped at three hemp plants (one sleeping bag worth): an
    // eight-plant trip took a single member over five minutes in the live
    // two-tower trial while the final bag sat crafted in the chest.
    const pivots = Object.values(site.ledger.parts || {});
    const anyFoundation = pivots.some((p) => p.role === 'foundation' && p.state === 'installed');
    const anyWall = pivots.some((p) => p.role === 'wall' && p.state === 'installed');
    const anyDoor = Object.values(site.ledger.slots || {}).some((s) => s.type === 'door' && (s.uid || s.state === 'unlocked' || s.state === 'installed'));
    const perTargetCap = item === 'wood' ? rules.toolYieldTotal(tool, rules.TREE_WOOD_TOTAL)
      : item === 'cloth' ? rules.HEMP_REWARD.count : 900;
    const earlyWood = item === 'wood' && (!anyFoundation || !anyWall || !anyDoor);
    const earlyCap = !anyFoundation ? 1 : 2;
    const baseMax = item === 'wood' ? (earlyWood ? earlyCap : 2) : (item === 'cloth' ? 3 : 3);
    // Split a batch across the crew members who are currently free of any
    // construction claim. A single 6-tree trip when only 2,850 wood is missing
    // leaves five teammates idling for ~100 s; four one-tree trips finish it
    // in ~25 s. When the whole bill is still open each free wood gatherer
    // naturally takes the full 6-tree batch.
    const claimedBots = new Set(Object.values(site.ledger.claims || {}).map((c) => c && c.botId).filter(Boolean));
    const freeNow = Math.max(1, this._crewRecs(site).filter((r) => !claimedBots.has(r.id)).length);
    const sitesNeeded = Math.ceil(Math.max(0, Number(need) || 0) / Math.max(1, perTargetCap) - 1e-9);
    const fairShare = Math.max(1, Math.min(baseMax, Math.ceil(sitesNeeded / freeNow)));
    const maxTargets = Math.max(1, Math.min(baseMax, fairShare));
    const cap = Math.min(Math.max(1, Number(need) || 1), maxTargets * perTargetCap);
    const cands = this._gatherCandidates(site, rec, item);
    const steps = [], targetKeys = [], knowledgeKeys = [];
    let expected = 0, used = 0;
    const claimKnowledge = (cand) => {
      if (!k || !cand.knowledgeKey) return true;
      const res = k.claim(rec.id, cand.knowledgeKey, 180000);
      if (res && res.ok === false) return false;
      knowledgeKeys.push(cand.knowledgeKey);
      return true;
    };
    for (const cand of cands) {
      if (used >= maxTargets || expected >= cap - 1e-9) break;
      const want = Math.min(need, cap) - expected;
      if (!(want > 1e-9)) break;
      if (cand.kind === 'tree') {
        const info = cand.info, done = rules.TREE_HITS - info.health, total = rules.toolYieldTotal(tool, rules.TREE_WOOD_TOTAL);
        const base = Math.floor(total * done / rules.TREE_HITS + 1e-9);
        let hits = 0, got = 0;
        for (let h = 1; h <= info.health && got < want; h++) { hits = h; got = Math.floor(total * (done + h) / rules.TREE_HITS + 1e-9) - base; }
        if (!(hits > 0) || got <= 0) continue;
        if (!claimKnowledge(cand)) continue;
        expected += got; used++; targetKeys.push(cand.key);
        steps.push({ type: 'chopTree', treeIndex: Number(info.index), hits, label: 'Chop tree ' + info.index + ' ×' + hits + ' for wood (' + tool + ')' });
      } else if (cand.kind === 'hemp') {
        if (!claimKnowledge(cand)) continue;
        const got = rules.HEMP_REWARD.count;
        expected += got; used++; targetKeys.push(cand.key);
        steps.push({ type: 'pickHemp', hempId: String(cand.info.id), label: 'Forage hemp ' + cand.info.id + ' (+' + got + ' cloth)' });
      } else {
        const info = cand.info, def = rules.RESOURCE_TYPES[info.type], rawTotal = def && def.rewards && def.rewards[item];
        if (!(rawTotal > 0)) continue;
        const total = rules.toolYieldTotal(tool, rawTotal), done = info.hitsTaken || 0;
        const base = Math.floor(total * done / NODE_HITS + 1e-9);
        let hits = 0, got = 0;
        for (let h = 1; h <= info.health && got < want; h++) { hits = h; got = Math.floor(total * (done + h) / NODE_HITS + 1e-9) - base; }
        if (!(hits > 0) || got <= 0) continue;
        if (!claimKnowledge(cand)) continue;
        expected += got; used++; targetKeys.push(cand.key);
        steps.push({ type: 'gather', resourceId: String(info.id), hits, label: 'Mine ' + info.id + ' ×' + hits + ' for ' + item + ' (' + tool + ')' });
      }
    }
    if (!targetKeys.length) return null;
    return { tool, steps, targetKeys, knowledgeKeys, expected };
  }
  // JIT batch gathering: build/craft/smelt that the chest can already afford
  // runs first (see _dispatch), so this only runs when no order is ready. It
  // spreads idle crew across the needed raw materials (metal/stone/cloth lanes
  // first, the rest on wood) and gathers in batches instead of one target at a
  // time. Full raw demand is never hoarded before the first wall any more.
  _tryGather(site, rec, plan, chestUid) {
    const uncovered = {};
    for (const [item, need] of Object.entries(plan.rawNeeds || {})) if (Number(need) > 1e-9) uncovered[item] = Number(need);
    const active = {};
    for (const c of Object.values(site.ledger.claims || {})) {
      const m = c && c.meta;
      if (m && m.rawItem && m.expectedYield) {
        uncovered[m.rawItem] = Math.max(0, (uncovered[m.rawItem] || 0) - (Number(m.expectedYield) || 0));
        active[m.rawItem] = (active[m.rawItem] || 0) + 1;
      }
    }
    const pref = ['metal_ore', 'high_quality_metal_ore', 'stone', 'cloth', 'wood'];
    const items = Object.keys(uncovered).filter((i) => uncovered[i] > 1e-6);
    let order = pref.filter((i) => items.includes(i)).concat(items.filter((i) => !pref.includes(i)));
    // With only one member actually free to work (solo builder, or a mixed
    // crew whose teammates are still bootstrapping), wood comes first so the
    // first foundation/chest can go up immediately instead of after a long
    // metal/stone/cloth expedition. Bigger ready crews spread across lanes.
    let readyCount = 0;
    try { readyCount = this._bootstrapSplit(site).ready.length; } catch (e) { readyCount = 0; }
    if (readyCount <= 1 && items.includes('wood')) order = ['wood', ...order.filter((i) => i !== 'wood')];
    // Prefer an untouched material lane; once every lane has a claim in
    // flight, put extra idle gatherers on the LARGEST uncovered need (almost
    // always wood), not on the first leftover sliver of cloth.
    const chosen = order.find((i) => (active[i] || 0) === 0)
      || order.slice().sort((a, b) => uncovered[b] - uncovered[a] || pref.indexOf(a) - pref.indexOf(b))[0];
    if (!chosen) return { ok: false, gap: 'no_raw_need' };
    const batch = this._pickGatherBatch(site, rec, chosen, uncovered[chosen]);
    if (!batch || !batch.targetKeys.length) {
      // Teammates already hold every known target for this item: wait for one
      // of them to finish instead of sending this bot on a pointless explore
      // run across the island.
      const known = this._gatherCandidates(site, rec, chosen, true);
      return { ok: false, gap: known.length ? 'waiting_for_' + chosen : 'search_for_' + chosen };
    }
    const steps = [];
    if (batch.tool) steps.push({ type: 'equip', tool: batch.tool, label: 'Take ' + batch.tool });
    steps.push(...batch.steps);
    if (chestUid) steps.push({ type: 'deposit', containerUid: chestUid, itemId: chosen, label: 'Deliver gathered ' + chosen });
    const key = 'gather:' + chosen + ':batch:' + batch.targetKeys.join('|');
    const out = this._startOrder(site, rec, { kind: 'gather', key, label: 'Gather ' + Math.round(batch.expected) + ' ' + chosen + ' (' + batch.targetKeys.length + ' site' + (batch.targetKeys.length === 1 ? '' : 's') + ')', steps,
      meta: { rawItem: chosen, expectedYield: batch.expected, targets: batch.targetKeys, target: batch.targetKeys[0] } });
    if (out && out.ok) return out;
    if (this.runtime.knowledge) for (const kk of batch.knowledgeKeys) this.runtime.knowledge.release(rec.id, kk);
    return { ok: false, gap: out && out.gap || 'gather_start_failed' };
  }
  _tryGatherSingleLegacy(site, rec, plan, chestUid) {
    for (const [item, needRaw] of Object.entries(plan.rawNeeds || {})) {
      const need = Number(needRaw); if (!(need > 0)) continue;
      if (item === 'wood') {
        const tool = pickWoodTool(rec);
        // Prefer untouched trees for main gathering: the bootstrap tree was
        // partly chopped with the rock, and a tree depleted purely with one
        // tool pays exactly that tool's share (stone_axe = 75% of 1000 = 750;
        // rock-only = 50% = 500). Partly-chopped trees are only a fallback.
        const liveTrees = [];
        for (const idx of site.sources.trees) {
          const info = this.runtime.worldView.treeState(idx);
          if (!info || !info.alive || !(info.health > 0)) continue;
          if (this._targetClaimed(site, 'tree:' + idx)) continue;
          liveTrees.push(info);
        }
        liveTrees.sort((a, b) => (b.health >= rules.TREE_HITS ? 1 : 0) - (a.health >= rules.TREE_HITS ? 1 : 0));
        for (const info of liveTrees) {
          const idx = info.index;
          // Exact hits at the held tool's yield schedule (stone_axe 75% after
          // bootstrap), accounting for a tree already partly chopped.
          const total = rules.toolYieldTotal(tool, rules.TREE_WOOD_TOTAL);
          const done = rules.TREE_HITS - info.health, base = Math.floor(total * done / rules.TREE_HITS + 1e-9);
          let hits = 0, got = 0;
          for (let k = 1; k <= info.health && got < need; k++) { hits = k; got = Math.floor(total * (done + k) / rules.TREE_HITS + 1e-9) - base; }
          if (!(hits > 0)) continue;
          const steps = [{ type: 'equip', tool, label: 'Take ' + tool },
            { type: 'chopTree', treeIndex: idx, hits, label: 'Chop tree ' + idx + ' ×' + hits + ' for wood (' + tool + ')' }];
          if (chestUid) steps.push({ type: 'deposit', containerUid: chestUid, itemId: 'wood', label: 'Deliver gathered wood' });
          const out = this._startOrder(site, rec, { kind: 'gather', key: 'wood:tree:' + idx, label: 'Gather ' + need + ' wood', steps, meta: { target: 'tree:' + idx } });
          if (out && out.ok) return out;
        }
        // No supplied live tree: the target must come from what this bot (or
        // its team) actually perceived and claimed - never a world-map index.
        const kc = this._knowledgeGatherCandidate(site, rec, 'wood');
        if (kc) {
          const info = kc.info, idx = Number(info.index), total = rules.toolYieldTotal(tool, rules.TREE_WOOD_TOTAL);
          const done = rules.TREE_HITS - info.health, base = Math.floor(total * done / rules.TREE_HITS + 1e-9);
          let hits = 0, got = 0;
          for (let k = 1; k <= info.health && got < need; k++) { hits = k; got = Math.floor(total * (done + k) / rules.TREE_HITS + 1e-9) - base; }
          if (hits > 0) {
            const steps = [{ type: 'equip', tool, label: 'Take ' + tool },
              { type: 'chopTree', treeIndex: idx, hits, label: 'Chop discovered tree ' + idx + ' ×' + hits + ' for wood (' + tool + ')' }];
            if (chestUid) steps.push({ type: 'deposit', containerUid: chestUid, itemId: 'wood', label: 'Deliver gathered wood' });
            const out = this._startOrder(site, rec, { kind: 'gather', key: 'wood:tree:' + idx, label: 'Gather ' + need + ' wood', steps, meta: { target: kc.cand.key, targetKey: kc.cand.key, discovered: true } });
            if (out && out.ok) return out;
          }
          this.runtime.knowledge.release(rec.id, kc.cand.key);
        }
        return { ok: false, gap: 'search_for_wood' };
      }
      if (item === 'cloth') {
        // Real cloth supply: forage wild hemp bushes (E-forage, no tool) for
        // HEMP_REWARD.count cloth each; 30 cloth for the Sleeping Bag = 3 plants.
        for (const hid of site.sources.hemp || []) {
          const info = typeof this.runtime.worldView.hempState === 'function' ? this.runtime.worldView.hempState(hid) : null;
          if (!info || !info.alive) continue;
          if (this._targetClaimed(site, 'hemp:' + hid)) continue;
          const steps = [{ type: 'pickHemp', hempId: hid, label: 'Forage hemp ' + hid + ' (+' + rules.HEMP_REWARD.count + ' cloth)' }];
          if (chestUid) steps.push({ type: 'deposit', containerUid: chestUid, itemId: 'cloth', label: 'Deliver gathered cloth' });
          const out = this._startOrder(site, rec, { kind: 'gather', key: 'cloth:hemp:' + hid, label: 'Gather ' + need + ' cloth', steps, meta: { target: 'hemp:' + hid } });
          if (out && out.ok) return out;
        }
        const kc = this._knowledgeGatherCandidate(site, rec, 'cloth');
        if (kc) {
          const hid = kc.info.id;
          const steps = [{ type: 'pickHemp', hempId: hid, label: 'Forage discovered hemp ' + hid + ' (+' + rules.HEMP_REWARD.count + ' cloth)' }];
          if (chestUid) steps.push({ type: 'deposit', containerUid: chestUid, itemId: 'cloth', label: 'Deliver gathered cloth' });
          const out = this._startOrder(site, rec, { kind: 'gather', key: 'cloth:hemp:' + hid, label: 'Gather ' + need + ' cloth', steps, meta: { target: kc.cand.key, targetKey: kc.cand.key, discovered: true } });
          if (out && out.ok) return out;
          this.runtime.knowledge.release(rec.id, kc.cand.key);
        }
        return { ok: false, gap: 'search_for_cloth' };
      }
      const tool = pickNodeTool(rec);
      for (const id of site.sources.resources) {
        const info = this.runtime.worldView.resourceState(id);
        if (!info || !info.alive || !(info.health > 0)) continue;
        if (this._targetClaimed(site, 'resource:' + id)) continue;
        const def = rules.RESOURCE_TYPES[info.type]; const rawTotal = def && def.rewards && def.rewards[item]; if (!(rawTotal > 0)) continue;
        const total = rules.toolYieldTotal(tool, rawTotal);
        const done = info.hitsTaken || 0, base = Math.floor(total * done / NODE_HITS + 1e-9);
        let hits = 0, got = 0;
        for (let k = 1; k <= info.health && got < need; k++) { hits = k; got = Math.floor(total * (done + k) / NODE_HITS + 1e-9) - base; }
        if (!(hits > 0) || got < Math.min(need, 1)) continue;
        const steps = [{ type: 'equip', tool, label: 'Take ' + tool },
          { type: 'gather', resourceId: id, hits, label: 'Mine ' + id + ' ×' + hits + ' for ' + item + ' (' + tool + ')' }];
        if (chestUid) steps.push({ type: 'deposit', containerUid: chestUid, itemId: item, label: 'Deliver gathered ' + item });
        const out = this._startOrder(site, rec, { kind: 'gather', key: item + ':' + id, label: 'Gather ' + need + ' ' + item, steps, meta: { target: 'resource:' + id } });
        if (out && out.ok) return out;
      }
      const kc = this._knowledgeGatherCandidate(site, rec, item);
      if (kc) {
        const info = kc.info, id = info.id, def = rules.RESOURCE_TYPES[info.type];
        const rawTotal = def && def.rewards && def.rewards[item];
        if (rawTotal > 0) {
          const total = rules.toolYieldTotal(tool, rawTotal), done = info.hitsTaken || 0, base = Math.floor(total * done / NODE_HITS + 1e-9);
          let hits = 0, got = 0;
          for (let k = 1; k <= info.health && got < need; k++) { hits = k; got = Math.floor(total * (done + k) / NODE_HITS + 1e-9) - base; }
          if (hits > 0 && got >= Math.min(need, 1)) {
            const steps = [{ type: 'equip', tool, label: 'Take ' + tool },
              { type: 'gather', resourceId: id, hits, label: 'Mine discovered ' + id + ' ×' + hits + ' for ' + item + ' (' + tool + ')' }];
            if (chestUid) steps.push({ type: 'deposit', containerUid: chestUid, itemId: item, label: 'Deliver gathered ' + item });
            const out = this._startOrder(site, rec, { kind: 'gather', key: item + ':' + id, label: 'Gather ' + need + ' ' + item, steps, meta: { target: kc.cand.key, targetKey: kc.cand.key, discovered: true } });
            if (out && out.ok) return out;
          }
        }
        this.runtime.knowledge.release(rec.id, kc.cand.key);
      }
      return { ok: false, gap: 'search_for_' + item };
    }
    return { ok: false, gap: 'no_raw_need' };
  }
  _deliverSteps(site, rec, chestUid) {
    // Survival-foraged food is the bot's own reserve, not construction stock:
    // depositing berries made a low-need meal race the deposit step and fail
    // with insufficient_items, idling a whole crew member during a build.
    const ids = Object.keys(inventoryCounts(rec)).filter((id) => !KEEP_CARRIED.has(id) && !(rules.ITEMS[id] && rules.ITEMS[id].food) && countInventory(rec, id) > 0);
    if (!ids.length) return null;
    const steps = ids.map((id) => ({ type: 'deposit', containerUid: chestUid, itemId: id, label: 'Deliver carried ' + id + ' to the site chest' }));
    return steps;
  }

  // Revamped dispatcher: crew-first, incremental, no hoarding. Foundations and
  // an early chest/furnace come first, then main-entrance doorway walls and
  // doors, then the rest of the structure as materials arrive. Smithing is
  // asynchronous and parallel across every installed furnace; materials are
  // only gathered when nothing can be built/crafted/smelted from the stock
  // already in the chest. Raw gathering runs in nearest-first batches.
  _dispatch(site, rec) {
    const L = site.ledger, bp = site.blueprint, now = Date.now();
    const plan = this._plan(site, rec);
    const chests = this._availableChests(site), chestUid = chests.length ? chests[0].uid : null;
    const slotDefs = this._slotDefs(site);
    const storageSlots = slotDefs.filter((d) => CHESTS.has(d.type));
    const furnaceSlots = slotDefs.filter((d) => d.type === 'furnace');
    const isMainDoor = (d) => d.role === 'airlock_outer' || d.role === 'main_door';
    const doorSlots = slotDefs.filter((d) => d.door).sort((a, b) => (isMainDoor(a) ? 0 : 1) - (isMainDoor(b) ? 0 : 1) || (a.bagIndex || 0) - (b.bagIndex || 0));
    const restRank = (def) => { const t = def.type; return t === 'tool_cupboard' ? 0 : t === 'sleeping_bag' ? 1 : 2; };
    const restSlots = slotDefs.filter((d) => !CHESTS.has(d.type) && d.type !== 'furnace' && !d.door).sort((a, b) => restRank(a) - restRank(b) || (a.bag ? a.bagIndex : 0) - (b.bag ? b.bagIndex : 0));
    // Installation order: foundations -> ground-storey doorway walls -> other
    // ground walls -> ground stairs -> upper storeys (ground-up) -> roof
    // parapets last. Upper slabs before upper walls at the same level would
    // require a finer dependency sort; support checks already skip any part
    // whose host is not installed yet.
    const installRank = (p) => {
      if (p.role === 'foundation') return 0;
      if (p.role === 'wall' && p.storey === 0) return p.type === 'wall_doorway' ? 10 : 11;
      if (p.role === 'stairs' && p.storey === 0) return 20;
      if (p.role === 'wall') return 30 + p.storey * 10 + (p.type === 'wall_doorway' ? 0 : 1);
      if (p.role === 'slab') return 30 + p.storey * 10 + 5;
      if (p.role === 'half_wall') return 100 + p.storey;
      const k = this._partSortKey(p); return 40 + k[0] * 10 + k[1];
    };
    const partsSorted = bp.parts.slice().sort((a, b) => installRank(a) - installRank(b) || (a.nid || 0) - (b.nid || 0));

    // Priority 0: rock-only bootstrap, cupboard self-authorization and crew
    // door authorization all precede build/place orders.
    const bootOrder = this._bootstrapDispatch(site, rec, now);
    if (bootOrder) return bootOrder;
    const authOrder = this._authDispatch(site, rec);
    if (authOrder) return authOrder;
    const doorAuthOrder = this._doorAuthDispatch(site, rec, now);
    if (doorAuthOrder) return doorAuthOrder;

    // Priority 1: until a real site chest exists, bootstrap foundations + the
    // storage item (the existing guarded path, unchanged).
    if (!chestUid) {
      const storageHostId = storageSlots.length ? storageSlots[0].hostPartId : null;
      const hAt = this.runtime.worldView && this.runtime.worldView.heightAt;
      const fInfo = (p) => {
        if (typeof hAt !== 'function') return { ok: true, free: true, high: 0 };
        const ex = blueprints.worldDescriptor(p, site.placement, site.placement.baseY);
        const rule = foundationTopRule(ex.poly, ex.x, ex.z, ex.top, hAt, [...this.room.world.builds.values()]);
        return { ok: rule.ok, free: rule.mode === 'local', high: rule.fit && rule.fit.high || 0 };
      };
      const foundationFirst = bp.parts.filter((p) => p.role === 'foundation' && L.parts[p.id].state !== 'installed').sort((a, b) => {
        const ia = fInfo(a), ib = fInfo(b);
        if (ia.ok !== ib.ok) return ia.ok ? -1 : 1;
        if (ia.free !== ib.free) return ia.free ? -1 : 1;
        const hi = (ia.high - ib.high) || 0; if (Math.abs(hi) > 1e-9) return hi;
        if (a.id === storageHostId && b.id !== storageHostId) return -1;
        if (b.id === storageHostId && a.id !== storageHostId) return 1;
        return (a.nid || 0) - (b.nid || 0);
      });
      if (!bp.parts.some((p) => p.role === 'foundation' && L.parts[p.id].state === 'installed')) {
        // Get exactly ONE foundation standing first. Raising several before
        // storage can drain a starter load below the chest recipe and deadlock
        // the whole crew behind "no chest yet".
        for (const part of foundationFirst) { const r = this._tryInstallPart(site, rec, part, chests, now); if (r) return r; }
      } else {
        // A foundation exists: the storage item and its install come ahead of
        // any further foundations so carried wood can actually be banked.
        for (const op of plan.operations || []) {
          if (op.kind !== 'craft') continue;
          const out = rules.CRAFT_RECIPES.find((r) => r.id === op.recipeId);
          if (!out || !CHESTS.has(out.outId)) continue;
          const r = this._tryCraftOp(site, rec, op, chestUid, chests); if (r) return r;
        }
        for (const slot of storageSlots) { const r = this._tryInstallSlot(site, rec, slot, chests, now); if (r) return r; }
        // Stepped/sloped sites may need another foundation raised before the
        // storage host becomes legal. Keep building foundations toward it.
        const storageHost = storageSlots.length ? L.parts[storageSlots[0].hostPartId] : null;
        if (!storageHost || storageHost.state !== 'installed') {
          for (const part of foundationFirst) { const r = this._tryInstallPart(site, rec, part, chests, now); if (r) return r; }
        }
        // Another member holds the storage craft/install claim (or this member
        // has no usable wood): use the time gathering instead of spending the
        // last starter wood on extra foundations.
        return this._tryGather(site, rec, plan, chestUid);
      }
    }

    // Priority 2: deposit anything useful the bot is already carrying.
    if (chestUid) {
      const dkey = 'deliver:stock:' + rec.id;
      // A locked outer door can refuse a delivery run from outside. Respect the
      // worker's failed-order cooldown so the bot does not retry every tick;
      // door authorization / unlocking (higher priority) gets a chance first.
      if (!((L.skipUntil[dkey] || 0) > now)) {
        const steps = this._deliverSteps(site, rec, chestUid);
        if (steps && steps.length) return this._startOrder(site, rec, { kind: 'deliver', key: dkey, label: 'Deliver carried materials', steps });
      }
    }

    // Priority 3: get every required furnace crafted and installed as early as
    // stone/wood allow. Furnaces are the production bottleneck (metal locks).
    for (const slot of furnaceSlots) {
      if (L.slots[slot.id].state === 'installed') continue;
      for (const op of plan.operations || []) {
        if (op.kind !== 'craft' || op.output !== 'furnace') continue;
        const c = this._tryCraftOp(site, rec, op, chestUid, chests); if (c) return c;
      }
      const r = this._tryInstallSlot(site, rec, slot, chests, now); if (r) return r;
    }

    // Priority 4: furnace pipeline. Collect finished output, then start every
    // possible parallel smelt (one clean furnace per new burn). No bot waits
    // at a furnace; the Room simulates the burn while the crew builds.
    if (chestUid && furnaceSlots.some((s) => L.slots[s.id] && L.slots[s.id].state === 'installed')) {
      const collected = this._tryCollectFurnace(site, rec, chestUid, now); if (collected) return collected;
      // Wait until every required furnace is installed before starting a burn:
      // otherwise the first furnace gobbles all 300 ore in one 8-minute solo
      // burn while the other two are installed seconds later and sit idle.
      // Collection above still runs as soon as any furnace finishes.
      if (furnaceSlots.every((s) => L.slots[s.id] && L.slots[s.id].state === 'installed')) {
        const smelted = this._trySmeltAll(site, rec, plan, chestUid, chests, now); if (smelted) return smelted;
      }
    }

    // Priority 5: critical crafts (door + real code lock) ahead of general
    // structure so the entrance can be hung as soon as its doorway wall exists.
    if (chestUid) {
      for (const op of plan.operations || []) {
        if (op.kind !== 'craft') continue;
        if (!['door', 'code_lock', 'metal_door', 'armored_door'].includes(op.output)) continue;
        const c = this._tryCraftOp(site, rec, op, chestUid, chests); if (c) return c;
      }
    }

    // Priority 6: hang the main entrance door (then the inner airlock door) as
    // soon as its doorway wall is installed — never after all roofs/parapets.
    for (const def of doorSlots) {
      const l = L.slots[def.id]; if (!l || l.state === 'installed' || l.uid) continue;
      const host = L.parts[def.hostPartId]; if (!host || host.state !== 'installed' || !host.uid) continue;
      const r = this._tryInstallSlot(site, rec, def, chests, now); if (r) return r;
    }
    // Lock every installed unlocked door as soon as a real code_lock is in stock.
    for (const def of doorSlots) { const r = this._tryLockSlot(site, rec, def, chests, now); if (r) return r; }

    // Once the ground-storey walls stand, get the required Tool Cupboard
    // crafted and installed BEFORE the upper storeys/roofs. Leaving it to the
    // very end made a nearly-finished 114/115 tower wait on one last 1,000-wood
    // item after every other part was already done.
    const groundWallsDone = bp.parts.every((p) => p.role !== 'wall' || p.storey !== 0 || L.parts[p.id].state === 'installed');
    if (chestUid && groundWallsDone) {
      for (const op of plan.operations || []) {
        if (op.kind !== 'craft' || op.output !== 'tool_cupboard') continue;
        const c = this._tryCraftOp(site, rec, op, chestUid, chests); if (c) return c;
      }
      for (const def of restSlots) {
        if (def.type !== 'tool_cupboard') continue;
        const r = this._tryInstallSlot(site, rec, def, chests, now); if (r) return r;
      }
    }

    // Priority 7: structural pieces, using whatever raw stock is already in the
    // chest. Bots only fall through to gathering when no ready part is affordable.
    // Hard foundation gate: never raise a wall while ANY foundation tile is
    // missing. A wall on the shared edge of an unbuilt neighbour permanently
    // overlaps that neighbour's eventual placement (the old failure mode left
    // an interior tower tile unbuildable and the site stuck at 114/115).
    const allFoundations = bp.parts.every((p) => p.role !== 'foundation' || L.parts[p.id].state === 'installed');
    for (const part of partsSorted) {
      if (!allFoundations && part.role !== 'foundation') continue;
      const r = this._tryInstallPart(site, rec, part, chests, now); if (r) return r;
    }

    // Priority 8: remaining crafts (sleeping bags, cupboard, etc.) then their
    // deployable installs. Door slots were already handled above.
    if (chestUid) {
      for (const op of plan.operations || []) {
        if (op.kind !== 'craft') continue;
        const c = this._tryCraftOp(site, rec, op, chestUid, chests); if (c) return c;
      }
    }
    for (const def of restSlots) { const r = this._tryInstallSlot(site, rec, def, chests, now); if (r) return r; }

    // Priority 9: gather only now, in nearest-first batches and spread across
    // needed materials; JIT stock is consumed by the build priorities above.
    const gathered = this._tryGather(site, rec, plan, chestUid);
    if (gathered && (gathered.ok || gathered.gap !== 'no_raw_need')) return gathered;

    // Nothing dispatchable: report the most concrete missing prerequisite.
    const missingOps = (plan.operations || []).map((op) => op.kind + ':' + (op.output || op.input));
    const blocked = Object.keys(L.navigationBlocks).length;
    const gaps = plan.gaps && plan.gaps.length ? plan.gaps.map((g) => g.item + ':' + g.reason).join(',') : null;
    const gap = gaps ? 'production_gap:' + gaps
      : (plan.rawNeeds && Object.keys(plan.rawNeeds).length ? 'waiting_for_raw_stock' : (missingOps.length ? 'waiting_for_ingredients:' + missingOps.join('+') : (blocked ? 'waiting_for_reachable_work_position' : 'no_ready_work')));
    return { ok: false, gap };
  }

  tick() {
    this._tickSeq++;
    if (!this.sites.size) return;
    const world = this.room.world;
    for (const site of this.sites.values()) {
      // ---- cheap complete-site verification --------------------------------
      // A finished site still owns its physical parts and crew-locked doors.
      // Full reconcile() matches every blueprint part against every owned
      // build (O(parts*builds)) and rebuilds ledger/stock objects, which made
      // completed bases the hottest per-tick work even though nothing changed.
      // Verify the installed uids in O(parts) with Map lookups instead; fall
      // through to the full reconcile only when something really disappeared,
      // a door lock lost its code/crew authorization, or a crew member died.
      if (site.status === 'complete' && !site.legacy && !site.paused) {
        const L = site.ledger;
        let intact = true;
        for (const id of Object.keys(L.parts)) {
          const part = L.parts[id];
          if (!part || part.state !== 'installed' || !part.uid || !part.supported) { intact = false; break; }
          const b = world.builds.get(part.uid);
          if (!b || b.type !== part.type) { intact = false; break; }
        }
        if (intact) {
          let livingIds = null;
          for (const id of Object.keys(L.slots)) {
            const slot = L.slots[id];
            if (!slot || slot.state !== 'installed' || !slot.uid || slot.crewAuthorized === false) { intact = false; break; }
            const d = world.deployables.get(slot.uid);
            if (!d) { intact = false; break; }
            const lock = d.data && d.data.lock;
            if (slot.locked === true || slot.type === 'door') {
              // Crew-locked door: code, lock and full living-crew authorization
              // are part of completeness. Any drift goes through reconcile.
              if (!(lock && lock.locked === true && String(lock.code) === site.lockCode)) { intact = false; break; }
              if (!livingIds) livingIds = this._crewRecs(site).map((r) => r.id);
              const auth = Array.isArray(lock.authorized) ? lock.authorized : [];
              if (livingIds.some((cid) => !auth.includes(cid))) { intact = false; break; }
              if (Array.isArray(slot.lockAuthorized) && slot.lockAuthorized.slice().sort().join(',') !== auth.slice().sort().join(',')) { intact = false; break; }
            }
          }
        }
        if (intact) { L.lastError = null; continue; }
      }
      site._planCache = null;
      this.reconcile(site);
      // Pre-retrofit (v1 / 1x1 hut / missing bag+cupboard) saved sites are
      // legacy records: kept for honest inspection only, paused, never
      // declared complete under the new package and never dispatched.
      if (site.legacy) { site.status = 'legacy'; site.paused = true; continue; }
      const crewRecs = this._crewRecs(site);
      if (!crewRecs.length) { site.ledger.lastError = { reason: 'crew_missing', at: Date.now() }; continue; }
      this._monitor(site);
      if (site.status === 'active' && !site.paused) this._reconcileGatherClaims(site);
      this._syncSmelting(site);
      const complete = this._allInstalled(site);
      // A site is only declared complete once every physical piece is
      // installed AND the final order's WorkerRunner run has really ended.
      if (complete && Object.keys(site.ledger.claims).length === 0) {
        if (site.status !== 'complete') {
          site.status = 'complete'; site.stats.completedAt = Date.now(); site.updatedAt = Date.now();
          this.stats.sitesCompleted++;
          this._event(site, 'complete', { parts: Object.keys(site.ledger.parts).length, slots: Object.keys(site.ledger.slots).length });
          this.runtime.record('construction:complete', { siteId: site.id, owner: site.owner, style: site.blueprint.style, seed: site.blueprint.seed });
          if (typeof this.room.changed === 'function') this.room.changed(true);
        }
        site.ledger.lastError = null;
        site.ledger.gapsByBot = {};
        continue;
      }
      if (complete) continue; // final order finishing its recovery
      if (site.status === 'complete') {
        site.status = site.paused ? 'paused' : 'active'; site.stats.reopened++; site.updatedAt = Date.now();
        const missingSlotsNow = Object.values(site.ledger.slots).filter((s) => s.state !== 'installed' || s.crewAuthorized === false).length;
        this._event(site, 'reopened', { missingParts: Object.values(site.ledger.parts).filter((p) => p.state !== 'installed').length, missingSlots: missingSlotsNow });
        this.runtime.record('construction:reopened', { siteId: site.id, missingParts: Object.values(site.ledger.parts).filter((p) => p.state !== 'installed').map((p) => p.uid || p.type) });
      }
      if (site.status !== 'active' || site.paused) continue;
      // Every idle living crew member may claim one concrete order this tick.
      // Keys already in claims make concurrent dispatch mutually exclusive for
      // a part, slot, recipe or known resource target.
      for (const rec of crewRecs) {
        if (rec.player.alive === false || !(rec.player.health > 0) || rec.player.onGround === false) continue;
        if (this.runtime.actions.isBusy(rec.id) || this.runtime.worker.isActive(rec.id)) continue;
        if (this.runtime.defense && typeof this.runtime.defense.isEngaged === 'function' && this.runtime.defense.isEngaged(rec.id)) continue;
        const res = this._dispatch(site, rec);
        if (res.ok) {
          delete site.ledger.gapsByBot[rec.id];
          site.ledger.lastError = null;
        } else {
          site.ledger.gapsByBot[rec.id] = { gap: res.gap, at: Date.now() };
          site.ledger.lastError = { gap: res.gap, at: Date.now() };
        }
      }
    }
  }

  cancel(siteId, reason = 'construction_stopped') {
    const site = this.get(siteId); if (!site) return { ok: false, reason: 'unknown_site' };
    const board = this.runtime.jobs;
    for (const [id, claim] of Object.entries(site.ledger.claims)) {
      const job = board.get(id);
      if (job && ['pending', 'ready', 'claimed', 'running'].includes(job.status)) board.cancel(id, reason);
      if (claim.botId && this.runtime.worker.isActive(claim.botId) && this.runtime.worker.isRunning(claim.botId)) this.room.botCancelTask(claim.botId, reason);
      delete site.ledger.claims[id];
    }
    // A crew member may be out on a discovery search triggered by a
    // construction "search_for_<item>" gap. Pausing the site must stop that
    // wandering too; yieldToCrew only cancels discovery-owned runs and never
    // touches installed pieces, stock or unrelated worker jobs.
    if (this.runtime.discovery && typeof this.runtime.discovery.yieldToCrew === 'function') {
      try { this.runtime.discovery.yieldToCrew(this._crewIds(site), reason); } catch (e) { /* best-effort */ }
    }
    site.paused = true; site.status = site.legacy ? 'legacy' : 'paused'; site.updatedAt = Date.now();
    this._event(site, 'stopped', { reason });
    return { ok: true, siteId: site.id };
  }
  resume(siteId) {
    const site = this.get(siteId); if (!site) return { ok: false, reason: 'unknown_site' };
    if (site.legacy) return { ok: false, reason: 'legacy_site', message: 'Legacy pre-retrofit sites cannot be resumed: the current bot package requires the Sleeping Bag + Tool Cupboard and a >=1x2 blueprint. Start a new /buildrequest site with an ordinary bot.' };
    site.paused = false; site.status = this._allInstalled(site) ? 'complete' : 'active';
    this._event(site, 'resumed', {});
    return { ok: true, siteId: site.id, status: site.status };
  }

  // ---- inspection / persistence -------------------------------------------
  snapshot(siteId) {
    const site = this.get(siteId); if (!site) return null;
    const L = site.ledger, board = this.runtime.jobs;
    const parts = Object.entries(L.parts).map(([id, p]) => ({ id, type: p.type, role: p.role, storey: p.storey, state: p.state, uid: p.uid, supported: p.supported !== false }));
    const slots = Object.entries(L.slots).map(([id, s]) => ({ id, type: s.type, role: s.role, state: s.state, uid: s.uid,
      ...(s.bagIndex !== undefined ? { bagIndex: s.bagIndex, assignedBot: s.assignedBot, owner: s.owner === undefined ? null : s.owner } : {}),
      ...(s.locked !== undefined ? { locked: s.locked, crewAuthorized: s.crewAuthorized, lockAuthorized: s.lockAuthorized, missingCrew: s.missingCrew } : {}) }));
    const claims = Object.values(L.claims).map((c) => ({ ...c, jobStatus: (() => { const j = board.get(c.id); return j ? j.status : 'missing'; })() }));
    const crewIds = this._crewIds(site);
    const crewInfo = crewIds.map((id) => {
      const r = this.runtime.get(id), boot = r ? this._bootstrapInfo(r) : null;
      const carried = r ? inventoryCounts(r) : {};
      return { id, name: r ? r.player.name : null, lead: id === site.owner, present: !!r,
        alive: !!(r && r.player.alive !== false && r.player.health > 0),
        bootstrapped: !!(boot && boot.done), missingTools: boot ? boot.missingTools : BOOTSTRAP_TOOLS.slice(),
        carried, claims: claims.filter((c) => c.botId === id).map((c) => ({ id: c.id, kind: c.kind, key: c.key, label: c.label })) };
    });
    return clone({ id: site.id, name: site.name, status: site.status, paused: site.paused, legacy: !!site.legacy, blueprintVersion: site.blueprint.version, lockCode: site.lockCode,
      bootstrap: site.stats.bootstrap || null,
      owner: site.owner, crew: crewIds, crewInfo, origin: site.origin || 'direct', temporary: !!site.temporary, requestedBy: site.requestedBy || null, style: site.blueprint.style, seed: site.blueprint.seed, title: site.blueprint.title,
      placement: site.placement, sources: site.sources, createdAt: site.createdAt, updatedAt: site.updatedAt, stats: site.stats,
      progress: { partsInstalled: parts.filter((p) => p.state === 'installed').length, partsTotal: parts.length, slotsInstalled: slots.filter((s) => s.state === 'installed').length, slotsTotal: slots.length },
      ledger: { parts, slots, delivered: L.delivered, carried: L.carried, carriedBy: L.carriedBy || {}, stock: L.stock, required: L.required, remaining: L.remaining, claims,
        gapsByBot: L.gapsByBot || {}, navigationBlocks: L.navigationBlocks, failures: L.failures.slice(-8), removals: L.removals, events: L.events.slice(-20), lastError: L.lastError, reconciledAt: L.reconciledAt } });
  }
  describe(siteId) {
    const s = this.snapshot(siteId); if (!s) return null;
    const parts = s.progress.partsInstalled + '/' + s.progress.partsTotal, slotsN = s.progress.slotsInstalled + '/' + s.progress.slotsTotal;
    if (s.legacy) {
      return { text: 'Construction ' + s.id + ' [LEGACY] ' + s.style + ' "' + s.title + '" seed=' + s.seed + ' (blueprint v' + s.blueprintVersion + '): a pre-retrofit saved site, paused with no dispatch. It is NOT complete under the current required package (required Sleeping Bag + Tool Cupboard, >=1x2 footprint; blueprint v' + blueprints.BLUEPRINT_VERSION + ') and resume is refused. Its installed pieces/deployables stay physically in the world (' + parts + ' target pieces, ' + slotsN + ' target deployables recorded). Start a new /buildrequest with an ordinary bot.', snapshot: s };
    }
    const carried = Object.entries(s.ledger.carried).map(([k, v]) => k + ' ' + v).join(', ') || 'none';
    const delivered = Object.entries(s.ledger.delivered).map(([k, v]) => k + ' ' + v).join(', ') || 'none';
    const claim = s.ledger.claims.map((c) => c.label + ' [' + c.kind + ', ' + c.jobStatus + ']').join('; ');
    const raw = s.ledger.remaining && s.ledger.remaining.rawNeeds ? Object.entries(s.ledger.remaining.rawNeeds).map(([k, v]) => k + ' ' + v).join(', ') : '';
    const ops = s.ledger.remaining && s.ledger.remaining.operations ? s.ledger.remaining.operations.map((o) => o.kind + ':' + (o.output || o.input)).slice(0, 6).join(' → ') : '';
    let text = 'Construction ' + s.id + ' [' + s.status + '] ' + s.style + ' "' + s.title + '" seed=' + s.seed + ': pieces ' + parts + ', deployables ' + slotsN + '. ';
    if (s.crew && s.crew.length > 1) {
      text += 'Crew (' + s.crew.length + '): ' + s.crewInfo.map((c) => c.id + (c.lead ? ' [lead]' : '') + (c.alive ? '' : ' [down]') + (c.bootstrapped ? '' : ' [bootstrapping]')).join(', ') + '. ';
      text += 'Crew carries: ' + carried + '. Site chest stock (delivered): ' + delivered + '. ';
    } else {
      text += 'Builder ' + s.owner + ' carries: ' + carried + '. Site chest stock (delivered): ' + delivered + '. ';
    }
    if (claim) text += 'Current work order: ' + claim + '. ';
    else if (s.ledger.lastError) text += 'Waiting: ' + (s.ledger.lastError.gap || s.ledger.lastError.reason || '') + '. ';
    const boot = s.bootstrap;
    const bootWaiting = (s.crewInfo || []).filter((c) => c.alive && !c.bootstrapped).map((c) => c.id);
    const bootWorking = (s.crewInfo || []).filter((c) => c.alive && c.bootstrapped).map((c) => c.id);
    if (boot && !boot.completedAt && s.crew && s.crew.length > 1 && bootWaiting.length && bootWorking.length) {
      text += ' Bootstrap: ' + bootWorking.join(', ') + ' already equipped and working; ' + bootWaiting.join(', ') + ' still rock-only gathering for their own Stone Axe + Stone Pickaxe + build plan (rock tree hits ' + boot.rockTreeHits + ', rock stone hits ' + boot.rockStoneHits + '). ';
    } else if (boot && !boot.completedAt) text += ' Bootstrap: rock-only gathering until Stone Axe + Stone Pickaxe are crafted and equipped (rock tree hits ' + boot.rockTreeHits + ', rock stone hits ' + boot.rockStoneHits + '). ';
    else if (boot && s.crew && s.crew.length > 1) text += ' Bootstrap: all ' + s.crew.length + ' crew members crafted + equipped Stone Axe + Stone Pickaxe (total rock tree hits ' + boot.rockTreeHits + ', rock stone hits ' + boot.rockStoneHits + '). ';
    if (raw && s.status !== 'complete') text += 'Raw still to gather: ' + raw + '. ';
    if (ops && s.status !== 'complete') text += 'Production: ' + ops + '. ';
    const missing = s.ledger.parts.filter((p) => p.state !== 'installed').length;
    if (s.status === 'complete') text += 'All target pieces and required deployables (including one Sleeping Bag per crew member, the Tool Cupboard and a real code-locked door authorized by the whole living crew) are installed.';
    else if (!claim && missing) text += 'Remaining parts: ' + missing + '.';
    else if (!claim && s.ledger.slots.some((q) => q.state === 'unlocked')) text += 'A door is still waiting for its real code lock.';
    else if (!claim && s.ledger.slots.some((q) => q.locked && q.missingCrew && q.missingCrew.length)) text += 'Waiting for crew door authorization.';
    if (s.stats.reopened) text += ' Reopened after removal ' + s.stats.reopened + ' time(s).';
    return { text, snapshot: s };
  }

  exportState() {
    return [...this.sites.values()].map((s) => ({ id: s.id, name: s.name, owner: s.owner, crew: this._crewIds(s).slice(), origin: s.origin || 'direct', temporary: !!s.temporary, requestedBy: s.requestedBy || null, legacy: !!s.legacy, blueprint: clone(s.blueprint), placement: { ...s.placement }, sources: clone(s.sources),
      sourceCatalog: clone({ trees: (s.sourceCatalog && s.sourceCatalog.trees) || [], resources: (s.sourceCatalog && s.sourceCatalog.resources) || [], hemp: (s.sourceCatalog && s.sourceCatalog.hemp) || [] }),
      lockCode: s.lockCode, createdAt: s.createdAt, updatedAt: s.updatedAt, status: s.status, paused: s.paused, speed: s.speed, stats: clone(s.stats) }));
  }
  restoreState(raw) {
    this.reset();
    for (const r of Array.isArray(raw) ? raw : []) {
      if (!r || typeof r !== 'object') continue;
      const id = typeof r.id === 'string' && /^[A-Za-z0-9_.-]{1,48}$/.test(r.id) ? r.id : null; if (!id || this.sites.has(id)) continue;
      let bp; try { bp = clone(r.blueprint); } catch (e) { continue; }
      if (!bp || !blueprints.validateBlueprint(bp).ok) continue;
      const p = r.placement || {}; const placement = { x: Number(p.x), z: Number(p.z), yaw: Number(p.yaw) || 0, baseY: Number(p.baseY) };
      if (![placement.x, placement.z, placement.yaw, placement.baseY].every(Number.isFinite)) continue;
      if (p.foundationBottoms && typeof p.foundationBottoms === 'object') placement.foundationBottoms = clone(p.foundationBottoms);
      // A dead bot with a pending auto-respawn is still a crew member: its
      // builds/deployables remain owned by its stable id and must not be
      // dropped from the ledger on restore (Room restores agents before
      // constructions, before pending respawns are materialized on tick).
      const knownCrew = (id) => !!this.runtime.get(id) || !!(this.runtime.pendingRespawns && this.runtime.pendingRespawns.has(id));
      const owner = typeof r.owner === 'string' && knownCrew(r.owner) ? r.owner : null;
      let crew = Array.isArray(r.crew) ? [...new Set(r.crew.map((id) => String(id)).filter(knownCrew))] : [];
      if (owner && !crew.includes(owner)) crew.unshift(owner);
      if (!crew.length && owner) crew = [owner];
      if (crew.length > MAX_CREW) crew = crew.slice(0, MAX_CREW);
      const sourceCatalog = r.sourceCatalog && typeof r.sourceCatalog === 'object' ? clone(r.sourceCatalog) : { trees: [], resources: [], hemp: [] };
      if (!Array.isArray(sourceCatalog.trees)) sourceCatalog.trees = [];
      if (!Array.isArray(sourceCatalog.resources)) sourceCatalog.resources = [];
      if (!Array.isArray(sourceCatalog.hemp)) sourceCatalog.hemp = [];
      // Pre-retrofit saves (v1 blueprints, the 1x1 hut, or anything without the
      // >=1x2 + Sleeping Bag + Tool Cupboard package) are restored as clearly
      // legacy sites: not complete, paused, no dispatch, resume refused.
      const eligible = blueprints.isBotEligibleBlueprint(bp);
      const legacy = !eligible;
      const savedStats = r.stats && typeof r.stats === 'object' ? r.stats : {};
      const stats = { ordersStarted: 0, ordersDone: 0, ordersFailed: 0, gathers: 0, crafts: 0, smelts: 0, deliveries: 0, partsInstalled: 0, slotsInstalled: 0, removals: 0, reopened: 0, approachBlocks: 0, locksInstalled: 0, lockReopens: 0, completedAt: null,
        ...savedStats, bootstrap: { rockTreeHits: 0, rockStoneHits: 0, toolsCrafted: [], toolsEquipped: [], completedAt: null, ...(savedStats.bootstrap && typeof savedStats.bootstrap === 'object' ? savedStats.bootstrap : {}) } };
      const site = { id, name: String(r.name || id).slice(0, 80), owner: owner || crew[0] || String(r.owner || ''), crew, blueprint: bp, placement,
        lockCode: LOCK_CODE_RE.test(String(r.lockCode || '')) ? String(r.lockCode) : crewLockCode({ id, blueprint: bp }),
        sources: this.normalizeSources(r.sources, sourceCatalog), sourceCatalog, createdAt: Number(r.createdAt) || Date.now(), updatedAt: Number(r.updatedAt) || Date.now(),
        legacy,
        status: legacy ? 'legacy' : (r.status === 'complete' ? 'complete' : (r.paused ? 'paused' : 'active')),
        paused: legacy ? true : !!r.paused, speed: Math.max(0.5, Math.min(8, Number(r.speed) || 2.8)),
        origin: typeof r.origin === 'string' && r.origin ? r.origin.slice(0, 32) : 'direct', temporary: r.temporary === true,
        requestedBy: typeof r.requestedBy === 'string' && r.requestedBy ? r.requestedBy.slice(0, 64) : null,
        stats };
      this._initLedger(site);
      site.ledger.required = blueprintDemand(bp, Math.max(1, crew.length));
      this.sites.set(id, site);
      const m = /^build-(\d+)$/.exec(id); if (m) this.nextSiteSeq = Math.max(this.nextSiteSeq, Number(m[1]) + 1);
      // Rebuild progress ONLY from real world records; saved ledger labels and
      // claims are deliberately discarded. Paths/plans/claims are re-derived.
      this.reconcile(site);
      this.reconcile(site);
    }
    if (this.sites.size && !this.room.agents.activities.enabled && !this.room.agents.navigation) this.room.enableActivities();
    return this.sites.size;
  }
}

module.exports = { ConstructionRuntime, fitBlueprintToSite, resolveBlueprintLevel, crewLockCode, blueprintDemand, pointInPoly, MAX_CREW };
