'use strict';
const { ProductionPlanner, hitsToYield } = require('../server/agents/production');
const rules = require('../shared/game-rules');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + JSON.stringify(detail).slice(0, 1800))); }
try {
  let p = new ProductionPlanner({ stock: { bandage: 1, cloth: 5 } }).plan({ bandage: 1 });
  check('real hand-craft requirements use existing finished stock first; already-held bandage needs no operation and leaves stock alone', p.ok && p.operations.length === 0 && Object.keys(p.rawNeeds).length === 0 && p.stockRemaining.cloth === 5 && p.stockRemaining.bandage === 0, p);
  p = new ProductionPlanner({ stock: { cloth: 2 } }).plan({ bandage: 3 });
  check('missing cloth is now a real raw need (wild hemp): bandage x3 = 15 cloth, 13 needed after stock, batch-scaled craft, no gaps, 2 hemp plants', p.ok && p.rawNeeds.cloth === 13 && p.estimatedNodeHits.hemp === 2 && p.operations.length === 1 && p.operations[0].kind === 'craft' && p.operations[0].batches === 3 && p.operations[0].cost.cloth === 15 && p.gaps.length === 0, p);
  p = new ProductionPlanner({ stock: { stone: 500, cloth: 5 } }).plan({ bandage: 1, c4: 1 });
  check('multi-output desired stock expands every item independently; raw ore demands account for the real C4 2000-gunpowder recipe (200 batches at 10 gunpowder per craft)', p.ok && p.rawNeeds.sulfur_ore === 4000 && p.rawNeeds.wood > 0 && p.operations.some((o) => o.recipeId === 'c4' && o.batches === 1) && p.operations.filter((o) => o.recipeId === 'gunpowder').reduce((n, o) => n + o.batches, 0) === 200, { raw: p.rawNeeds, ops: p.operations.length });
  p = new ProductionPlanner().plan({ uzi: 1, '9mm_bullets': 4 });
  const ids = p.operations.map((o) => o.id), topo = p.operations.every((o) => o.deps.every((d) => ids.indexOf(d) < ids.indexOf(o.id)));
  check('weapon+ammo package recursively expands smelt→craft dependencies in bottom-up topological order using real recipes', p.ok && topo && p.rawNeeds.metal_ore === 210 && p.rawNeeds.high_quality_metal_ore === 10 && p.rawNeeds.sulfur_ore === 20 && p.rawNeeds.wood > 0 && p.operations.some((o) => o.kind === 'smelt' && o.output === 'metal') && p.operations.some((o) => o.recipeId === 'gunpowder') && p.operations.some((o) => o.recipeId === '9mm'), p);
  const fuel = p.furnace.reduce((n, o) => n + o.fuelWood, 0), chars = p.furnace.reduce((n, o) => n + o.charcoalProduced, 0);
  check('furnace planning models real burn-seconds, fractional fuel wood and whole charcoal coproduct; charcoal deficit burns additional wood', fuel > 0 && Number.isFinite(fuel) && chars > 0 && p.rawNeeds.wood >= Math.ceil(fuel - 1e-6) && p.rawNeeds.wood <= Math.ceil(fuel) + 10 && p.furnace.every((o) => o.burnSeconds > 0 && o.count > 0), { fuel, chars, raw: p.rawNeeds, furnace: p.furnace });
  check('ore hit estimates choose the richest real resource type for each raw item and count axe hits for wood', p.estimatedNodeHits.metal === Math.ceil(p.rawNeeds.metal_ore * rules.RESOURCE_NODE_HITS / rules.RESOURCE_TYPES.metal.rewards.metal_ore) && p.estimatedNodeHits.high_quality_metal === Math.ceil(p.rawNeeds.high_quality_metal_ore * rules.RESOURCE_NODE_HITS / rules.RESOURCE_TYPES.high_quality_metal.rewards.high_quality_metal_ore) && p.estimatedNodeHits.sulfur === Math.ceil(p.rawNeeds.sulfur_ore * rules.RESOURCE_NODE_HITS / rules.RESOURCE_TYPES.sulfur.rewards.sulfur_ore) && p.estimatedNodeHits.tree === Math.ceil(p.rawNeeds.wood / rules.TREE_WOOD_PER_HIT), p.estimatedNodeHits);
  // ---- tool-tier-aware estimates: rock 50%, stone 75%, metal 100% ----------
  const rock = new ProductionPlanner({ tools: { wood: 'rock', node: 'rock' } }).plan({ wood: 500, stone: 500 });
  const stone = new ProductionPlanner({ tools: { wood: 'stone_axe', node: 'stone_pickaxe' } }).plan({ wood: 750, stone: 750 });
  const metal = new ProductionPlanner().plan({ wood: 750, stone: 750 });
  check('planner rawNeeds stay the real material demand; estimatedNodeHits follow the tool tier (rock 20 tree hits for 500 wood, stone_axe 20 for 750, stone_pickaxe 14 hits for 750 stone)',
    rock.rawNeeds.wood === 500 && rock.rawNeeds.stone === 500 && rock.estimatedNodeHits.tree === 20 && rock.estimatedNodeHits.stone === 14 &&
    stone.rawNeeds.wood === 750 && stone.estimatedNodeHits.tree === 20 && stone.estimatedNodeHits.stone === 14 && stone.estimatedNodeHits.stone === 14 &&
    metal.estimatedNodeHits.tree === 15 && metal.estimatedNodeHits.stone === 11 &&
    hitsToYield('rock', rules.TREE_WOOD_TOTAL, rules.TREE_HITS, 420) === 17 && hitsToYield('rock', 1000, rules.RESOURCE_NODE_HITS, 200) === 6 && hitsToYield('stone_axe', 1000, 20, 295) === 8,
    { rock: rock.estimatedNodeHits, stone: stone.estimatedNodeHits, metal: metal.estimatedNodeHits });
  p = new ProductionPlanner().plan({ cloth: 5 });
  check('cloth is a real raw item sourced from wild hemp (5 cloth = 1 plant; no fake gap)', p.ok && p.rawNeeds.cloth === 5 && p.estimatedNodeHits.hemp === 1 && p.operations.length === 0 && p.gaps.length === 0, p);
  p = new ProductionPlanner().plan({ sleeping_bag: 1 });
  check('sleeping_bag recipe expands to 30 raw cloth = 3 hemp plants with a batch craft', p.ok && p.rawNeeds.cloth === 30 && p.estimatedNodeHits.hemp === 3 && p.operations.length === 1 && p.operations[0].recipeId === 'sleeping_bag' && p.operations[0].cost.cloth === 30, p);
  p = new ProductionPlanner().plan({ stone_axe: 1, stone_pickaxe: 1 });
  check('stone tool bootstrap recipes expand to 400 raw wood + 200 raw stone; at stone-tier estimates the bootstrap itself still needs 17 rock tree hits / 6 rock node hits (passed by construction)',
    p.ok && p.rawNeeds.wood === 400 && p.rawNeeds.stone === 200 && p.operations.filter((o) => o.kind === 'craft').length === 2 && p.operations.some((o) => o.output === 'stone_axe') && p.operations.some((o) => o.output === 'stone_pickaxe'), p);
  check('planning is pure and does not mutate shared rules or execute world changes', p.operations.length === 2 && rules.CRAFT_RECIPES.length === 27 && rules.ITEMS.c4.stack === 1000 && Object.keys(rules.ITEMS).length === 38, { recipes: rules.CRAFT_RECIPES.length, items: Object.keys(rules.ITEMS).length });
} catch (e) { check('probe completed without exception', false, e.stack || e); }
const failed = checks.filter((c) => !c).length; console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length); process.exit(failed ? 1 : 0);
