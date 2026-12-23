'use strict';
// Phase 5 production expansion. Pure/deterministic planning over the live
// shared recipe tables. It produces a dependency-ordered plan; it never moves
// physical items. Execution remains JobBoard/BaseManager/WorkerRunner work.
const rules = require('../../shared/game-rules');
const config = require('../config');

const RAW_ITEMS = new Set();
for (const node of Object.values(rules.RESOURCE_TYPES)) for (const item of Object.keys(node.rewards)) RAW_ITEMS.add(item);
RAW_ITEMS.add('wood'); // harvested from trees/logs, measured in axe hits below
RAW_ITEMS.add('cloth'); // foraged from wild hemp bushes (HEMP_REWARD per plant)

// Exact number of swings needed to gain at least `need` units from a target
// with `hits` total hit points, using the shared tool yield schedule
// (toolYieldTotal / toolYieldForHit). For the metal baseline this is identical
// to the old ceil(need / per-hit) estimate; for rock (50%) and stone (75%) it
// accounts for the reduced yield (and integer rounding) exactly.
function hitsToYield(tool, baseTotal, hits, need) {
  need = Math.max(0, Math.floor(Number(need) || 0));
  if (!(need > 0) || !(hits > 0)) return 0;
  const total = rules.toolYieldTotal(tool, baseTotal);
  if (!(total > 0)) return 0;
  const full = Math.floor(need / total), rem = need - full * total;
  let k = 0;
  if (rem > 0) {
    for (k = 1; k <= hits; k++) if (Math.floor(total * k / hits + 1e-9) >= rem) break;
    if (k > hits) k = hits;
  }
  return full * hits + k;
}

class ProductionPlanner {
  constructor(options = {}) {
    this.recipes = options.recipes || rules.CRAFT_RECIPES;
    this.stock = { ...(options.stock || {}) };
    // Which gathering tool tier supplies each raw class. Defaults are the
    // metal baseline (full yield); construction passes stone tools for the
    // main post-bootstrap gathering phase.
    const t = options.tools && typeof options.tools === 'object' ? options.tools : {};
    this.tools = { wood: typeof t.wood === 'string' && rules.toolDef(t.wood) ? t.wood : 'axe', node: typeof t.node === 'string' && rules.toolDef(t.node) ? t.node : 'pickaxe' };
    this.ops = []; this.rawNeeds = {}; this.byproducts = {}; this.gaps = []; this.next = 1;
  }
  _takeStock(item, count) { const have = Math.max(0, Number(this.stock[item]) || 0), use = Math.min(have, count); this.stock[item] = have - use; return count - use; }
  _recipeFor(item, kind) {
    if (kind === 'craft') return this.recipes.find((r) => r.outId === item && r.outCount > 0) || null;
    if (kind === 'smelt') {
      const input = Object.keys(config.FURNACE_RECIPES).find((ore) => config.FURNACE_RECIPES[ore].output === item);
      return input ? { input, ...config.FURNACE_RECIPES[input] } : null;
    }
    return this._recipeFor(item, 'craft') || this._recipeFor(item, 'smelt');
  }
  _need(item, count, parentId = null, depth = 0) {
    count = Math.floor(Number(count) || 0); if (count <= 0) return [];
    const left = this._takeStock(item, count); if (left <= 0) return [];
    if (depth > 24) { this.gaps.push({ item, count: left, reason: 'recipe_depth_limit' }); return []; }
    const recipe = this._recipeFor(item, 'craft');
    if (recipe) {
      const batches = Math.ceil(left / recipe.outCount), produced = batches * recipe.outCount, extra = produced - left;
      if (extra > 0) this.stock[item] = (this.stock[item] || 0) + extra;
      const id = 'op-' + this.next++, op = { id, kind: 'craft', recipeId: recipe.id, output: item, batches, outputCount: produced, consumedExtra: extra, cost: {}, deps: [], parentId, depth };
      this.ops.push(op);
      for (const [ingredient, n] of Object.entries(recipe.cost)) { op.cost[ingredient] = n * batches; op.deps.push(...this._need(ingredient, n * batches, id, depth + 1)); }
      return [id];
    }
    const smelt = this._recipeFor(item, 'smelt');
    if (smelt) {
      const id = 'op-' + this.next++, burnSeconds = left * smelt.burnSecondsPerItem;
      const fuelWood = burnSeconds * config.FURNACE_WOOD_PER_SECOND, charcoal = Math.floor(fuelWood * config.FURNACE_CHARCOAL_PER_WOOD + 1e-9);
      // Continuous fuel is consumed physically; whole charcoal is coproduct.
      this.stock.wood = (this.stock.wood || 0) + charcoal * 0; // keep explicit below
      const op = { id, kind: 'smelt', input: smelt.input, output: item, batches: left, outputCount: left, burnSeconds, fuelWood, charcoalProduced: charcoal, deps: [], parentId, depth };
      this.ops.push(op);
      // Use coproduct charcoal to offset other requirements without pretending
      // fractional fuel is free. It is credited only for whole output units.
      this.stock.charcoal = (Number(this.stock.charcoal) || 0) + charcoal;
      op.deps.push(...this._need(smelt.input, left, id, depth + 1));
      op.deps.push(...this._need('wood', Math.ceil(fuelWood - 1e-9), id, depth + 1));
      return [id];
    }
    if (item === 'charcoal') {
      // Extra furnace wood burn beyond smelt coproduct credits produces whole
      // charcoal at the authoritative per-wood ratio.
      return this._need('wood', Math.ceil(left / config.FURNACE_CHARCOAL_PER_WOOD - 1e-9), parentId, depth + 1);
    }
    if (RAW_ITEMS.has(item)) { this.rawNeeds[item] = (this.rawNeeds[item] || 0) + left; return []; }
    this.gaps.push({ item, count: left, reason: 'no_production_route', parentId });
    return [];
  }
  plan(wanted) {
    for (const [item, count] of Object.entries(wanted || {})) this._need(item, count);
    // Ops were appended parent-before-dependencies by recursive traversal.
    // Reverse traversal produces a bottom-up executable topological order.
    const seen = new Set(), ordered = [];
    const visit = (id) => { if (seen.has(id)) return; seen.add(id); const op = this.ops.find((o) => o.id === id); if (!op) return; for (const d of op.deps) visit(d); ordered.push(op); };
    for (const op of this.ops) visit(op.id);
    const rawNodes = this._estimatedNodeHits(this.rawNeeds);
    return { ok: this.gaps.length === 0, wanted: { ...(wanted || {}) }, stockRemaining: { ...this.stock }, rawNeeds: { ...this.rawNeeds }, estimatedNodeHits: rawNodes, operations: ordered,
      furnace: ordered.filter((o) => o.kind === 'smelt').map((o) => ({ id: o.id, input: o.input, output: o.output, count: o.batches, burnSeconds: o.burnSeconds, fuelWood: o.fuelWood, charcoalProduced: o.charcoalProduced })),
      gaps: this.gaps.slice() };
  }
  _estimatedNodeHits(rawNeeds) {
    const rawNodes = {};
    for (const [item, count] of Object.entries(rawNeeds)) {
      if (item === 'wood') { rawNodes.tree = Math.max(rawNodes.tree || 0, hitsToYield(this.tools.wood, rules.TREE_WOOD_TOTAL, rules.TREE_HITS, count)); continue; }
      if (item === 'cloth') { rawNodes.hemp = Math.max(rawNodes.hemp || 0, Math.ceil(count / rules.HEMP_REWARD.count - 1e-9)); continue; }
      let best = null;
      for (const [type, def] of Object.entries(rules.RESOURCE_TYPES)) if (def.rewards[item] && (!best || def.rewards[item] > best.total)) best = { type, total: def.rewards[item] };
      if (best) rawNodes[best.type] = Math.max(rawNodes[best.type] || 0, hitsToYield(this.tools.node, best.total, rules.RESOURCE_NODE_HITS, count));
    }
    return rawNodes;
  }
}
module.exports = { ProductionPlanner, RAW_ITEMS, hitsToYield };
