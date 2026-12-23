'use strict';
const { ProductionPlanner } = require('../server/agents/production');
const rules = require('../shared/game-rules');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + JSON.stringify(detail).slice(0, 1800))); }
try {
  let p = new ProductionPlanner({ stock: { bandage: 1, cloth: 5 } }).plan({ bandage: 1 });
  check('real hand-craft requirements use existing finished stock first; already-held bandage needs no operation and leaves stock alone', p.ok && p.operations.length === 0 && Object.keys(p.rawNeeds).length === 0 && p.stockRemaining.cloth === 5 && p.stockRemaining.bandage === 0, p);
  p = new ProductionPlanner({ stock: { cloth: 2 } }).plan({ bandage: 3 });
  check('missing ingredients expand through the live craft recipe with batch scaling and explicit shortfall when no route for cloth exists', !p.ok && p.rawNeeds.cloth === undefined && p.gaps.some((g) => g.item === 'cloth' && g.count === 13) && p.operations.length === 1 && p.operations[0].kind === 'craft' && p.operations[0].batches === 3 && p.operations[0].cost.cloth === 15, p);
  p = new ProductionPlanner({ stock: { stone: 500, cloth: 5 } }).plan({ bandage: 1, c4: 1 });
  check('multi-output desired stock expands every item independently; raw ore demands account for the real C4 2000-gunpowder recipe', p.ok && p.rawNeeds.sulfur_ore === 40000 && p.rawNeeds.wood > 0 && p.operations.some((o) => o.recipeId === 'c4' && o.batches === 1) && p.operations.filter((o) => o.recipeId === 'gunpowder').reduce((n, o) => n + o.batches, 0) === 2000, { raw: p.rawNeeds, ops: p.operations.length });
  p = new ProductionPlanner().plan({ uzi: 1, '9mm_bullets': 4 });
  const ids = p.operations.map((o) => o.id), topo = p.operations.every((o) => o.deps.every((d) => ids.indexOf(d) < ids.indexOf(o.id)));
  check('weapon+ammo package recursively expands smelt→craft dependencies in bottom-up topological order using real recipes', p.ok && topo && p.rawNeeds.metal_ore === 210 && p.rawNeeds.high_quality_metal_ore === 10 && p.rawNeeds.sulfur_ore === 100 && p.rawNeeds.wood > 0 && p.operations.some((o) => o.kind === 'smelt' && o.output === 'metal') && p.operations.some((o) => o.recipeId === 'gunpowder') && p.operations.some((o) => o.recipeId === '9mm'), p);
  const fuel = p.furnace.reduce((n, o) => n + o.fuelWood, 0), chars = p.furnace.reduce((n, o) => n + o.charcoalProduced, 0);
  check('furnace planning models real burn-seconds, fractional fuel wood and whole charcoal coproduct; charcoal deficit burns additional wood', fuel > 0 && Number.isFinite(fuel) && chars > 0 && p.rawNeeds.wood >= Math.ceil(fuel - 1e-6) && p.rawNeeds.wood <= Math.ceil(fuel) + 10 && p.furnace.every((o) => o.burnSeconds > 0 && o.count > 0), { fuel, chars, raw: p.rawNeeds, furnace: p.furnace });
  check('ore hit estimates choose the richest real resource type for each raw item and count axe hits for wood', p.estimatedNodeHits.metal === Math.ceil(p.rawNeeds.metal_ore * rules.RESOURCE_NODE_HITS / rules.RESOURCE_TYPES.metal.rewards.metal_ore) && p.estimatedNodeHits.high_quality_metal === Math.ceil(p.rawNeeds.high_quality_metal_ore * rules.RESOURCE_NODE_HITS / rules.RESOURCE_TYPES.high_quality_metal.rewards.high_quality_metal_ore) && p.estimatedNodeHits.sulfur === Math.ceil(p.rawNeeds.sulfur_ore * rules.RESOURCE_NODE_HITS / rules.RESOURCE_TYPES.sulfur.rewards.sulfur_ore) && p.estimatedNodeHits.tree === Math.ceil(p.rawNeeds.wood / rules.TREE_WOOD_PER_HIT), p.estimatedNodeHits);
  p = new ProductionPlanner().plan({ cloth: 5 });
  check('unrouteable raw inputs remain explicit gaps instead of producing a fake executable plan', !p.ok && p.gaps.length === 1 && p.gaps[0].item === 'cloth' && p.operations.length === 0, p);
  check('planning is pure and does not mutate shared rules or execute world changes', p.operations.length === 0 && rules.CRAFT_RECIPES.length === 19 && rules.ITEMS.c4.stack === 1000);
} catch (e) { check('probe completed without exception', false, e.stack || e); }
const failed = checks.filter((c) => !c).length; console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length); process.exit(failed ? 1 : 0);
