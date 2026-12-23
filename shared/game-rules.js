// Dust gameplay data shared by the browser stages and the authoritative Node
// action layer. Classic UMD script: in the browser it installs DustRules on
// globalThis before the stages run; on the server require() returns the same
// object. Keep presentation (Three materials, DOM, icons) in the client and
// gameplay quantities/costs/yields here.
(function installDustRules(root, factory) {
  'use strict';
  const rules = factory();
  if (typeof module === 'object' && module.exports) module.exports = rules;
  if (root) root.DustRules = rules;
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildDustRules() {
  'use strict';
  const MAX_STACK = 1000;
  // Downward acceleration shared by the browser player and the authoritative
  // server-side bot bodies (m/s^2). One value so a bot falls at the same rate
  // as a person standing on the same removed floor.
  const GRAVITY = 25;
  // `/give` is an explicit sandbox command: its requested stack may bypass the
  // normal gameplay stack cap, but still has to be an exactly representable
  // positive integer so inventory sync and persistence never round it down.
  const GIVE_MAX_STACK = Number.MAX_SAFE_INTEGER;
  const ITEMS = {
    axe: { name: 'Axe', stack: 1 },
    wood: { name: 'Wood', stack: MAX_STACK },
    build_plan: { name: 'Building Plan', stack: 1 },
    bow: { name: 'Bow', stack: 1 },
    arrow: { name: 'Arrow', stack: MAX_STACK },
    pickaxe: { name: 'Pickaxe', stack: 1 },
    // Reusable builder's mallet: no durability, never consumed by an upgrade.
    hammer: { name: 'Hammer', stack: 1 },
    // Non-tiered deployable door family. `door` keeps its historical id so
    // every saved door item/placeable becomes a Wood Door automatically.
    door: { name: 'Wood Door', stack: MAX_STACK, category: 'deployable' },
    metal_door: { name: 'Metal Door', stack: MAX_STACK, category: 'deployable' },
    armored_door: { name: 'Armored Door', stack: MAX_STACK, category: 'deployable' },
    ladder: { name: 'Ladder', stack: MAX_STACK, category: 'deployable' },
    furnace: { name: 'Furnace', stack: MAX_STACK, category: 'deployable' },
    chest: { name: 'Chest', stack: MAX_STACK, category: 'deployable' },
    small_chest: { name: 'Small Chest', stack: MAX_STACK, category: 'deployable' },
    code_lock: { name: 'Code Lock', stack: MAX_STACK, category: 'deployable' },
    stone: { name: 'Stone', stack: MAX_STACK },
    metal_ore: { name: 'Metal Ore', stack: MAX_STACK },
    high_quality_metal_ore: { name: 'High Quality Metal Ore', stack: MAX_STACK },
    sulfur_ore: { name: 'Sulfur Ore', stack: MAX_STACK },
    // Refined outputs produced only by the furnace.
    metal: { name: 'Metal', stack: MAX_STACK, refined: true },
    high_quality_metal: { name: 'High Quality Metal', stack: MAX_STACK, refined: true },
    sulfur: { name: 'Sulfur', stack: MAX_STACK, refined: true },
    charcoal: { name: 'Charcoal', stack: MAX_STACK, refined: true },
    gunpowder: { name: 'Gunpowder', stack: MAX_STACK },
    // Hemp fibre stripped from wild hemp bushes; crafting cloth goods uses it.
    cloth: { name: 'Cloth', stack: MAX_STACK },
    // Medical consumable: applied over three seconds while held, +5 health.
    bandage: { name: 'Bandage', stack: MAX_STACK, medical: true },
    // Throwable demolition explosive; a single physical charge per stack unit.
    c4: { name: 'C4', stack: MAX_STACK, explosive: true },
    // Foraged red bush berries; eaten by holding and left-clicking.
    berries: { name: 'Berries', stack: MAX_STACK, food: true },
    // Firearm items and their two dedicated reserve-ammunition stacks.
    rifle: { name: 'Rifle', stack: 1, gun: true },
    uzi: { name: 'Uzi', stack: 1, gun: true },
    rifle_bullets: { name: 'Rifle Bullets', stack: 128 },
    '9mm_bullets': { name: '9mm Bullets', stack: 128 },
  };

  const CRAFT_DEFAULT_TIME_MS = 5000;
  const CRAFT_CATEGORIES = [
    { id: 'items', label: 'Items' },
    { id: 'tools', label: 'Tools' },
    { id: 'construction', label: 'Construction' },
    { id: 'clothing', label: 'Clothing' },
    { id: 'ammo', label: 'Ammo' },
    { id: 'medical', label: 'Medical' },
    { id: 'weapons', label: 'Weapons' },
    { id: 'miscellaneous', label: 'Miscellaneous' },
  ];
  // timeMs lives on every recipe so a tune is one line. Server bot crafting and
  // the client queue both read these exact costs, yields and durations.
  const CRAFT_RECIPES = [
    { id: 'furnace', category: 'items', label: 'Furnace', outId: 'furnace', outCount: 1, cost: { stone: 200, wood: 100 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'axe', category: 'tools', label: 'Axe', outId: 'axe', outCount: 1, cost: { wood: 100, metal: 75 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'pickaxe', category: 'tools', label: 'Pickaxe', outId: 'pickaxe', outCount: 1, cost: { wood: 100, metal: 125 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'build_plan', category: 'construction', label: 'Building Plan', outId: 'build_plan', outCount: 1, cost: { wood: 20 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'hammer', category: 'construction', label: 'Hammer', outId: 'hammer', outCount: 1, cost: { wood: 100 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'ladder', category: 'construction', label: 'Ladder', outId: 'ladder', outCount: 1, cost: { wood: 300 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'code_lock', category: 'construction', label: 'Code Lock', outId: 'code_lock', outCount: 1, cost: { metal: 100 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    // Door family: three ordinary Construction recipes sharing one placement,
    // model and gameplay code path. Only the Wood Door (historical id `door`)
    // is crafted/used by blueprint bots; the other two are player-facing.
    { id: 'door', category: 'construction', label: 'Wood Door', outId: 'door', outCount: 1, cost: { wood: 300 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'metal_door', category: 'construction', label: 'Metal Door', outId: 'metal_door', outCount: 1, cost: { metal: 250 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'armored_door', category: 'construction', label: 'Armored Door', outId: 'armored_door', outCount: 1, cost: { high_quality_metal: 25 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'chest', category: 'construction', label: 'Chest', outId: 'chest', outCount: 1, cost: { wood: 250 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'small_chest', category: 'construction', label: 'Small Chest', outId: 'small_chest', outCount: 1, cost: { wood: 100 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'gunpowder', category: 'ammo', label: 'Gunpowder', outId: 'gunpowder', outCount: 1, cost: { sulfur: 20, charcoal: 30 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: '9mm', category: 'ammo', label: '9mm', outId: '9mm_bullets', outCount: 4, cost: { gunpowder: 5, metal: 10 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'rifle_ammo', category: 'ammo', label: 'Rifle Ammo', outId: 'rifle_bullets', outCount: 3, cost: { gunpowder: 5, metal: 10 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'rifle', category: 'weapons', label: 'Rifle', outId: 'rifle', outCount: 1, cost: { metal: 475, high_quality_metal: 5 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'uzi', category: 'weapons', label: 'Uzi', outId: 'uzi', outCount: 1, cost: { metal: 200, high_quality_metal: 10 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'bandage', category: 'medical', label: 'Bandage', outId: 'bandage', outCount: 1, cost: { cloth: 5 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'c4', category: 'weapons', label: 'C4', outId: 'c4', outCount: 1, cost: { gunpowder: 2000 }, timeMs: CRAFT_DEFAULT_TIME_MS },
  ];

  // Structural piece ids, cost multipliers, tier costs and C4 thresholds live
  // ONLY in shared/building-pieces.js (the shared building-piece manifest).
  // Slice B terrain rule shared by /basegen, /buildrequest and authoritative
  // foundation placement: one shared finished floor level may sit above a
  // whole base whose sampled ground range is at most this many metres; each
  // foundation gets its own deep skirt down to its local lowest ground - 0.6.
  const FOUNDATION_MAX_RELIEF = 4.5;

  // Harvestable-node total yields over the node's 14 pickaxe hits. The last
  // hit breaks the node; per-hit awards use cumulative floor shares.
  const RESOURCE_NODE_HITS = 14;
  const RESOURCE_TYPES = {
    stone: { label: 'Stone Node', color: '#8c9297', rewards: { stone: 1000 } },
    metal: { label: 'Metal Node', color: '#4b535c', rewards: { metal_ore: 600, high_quality_metal_ore: 2 } },
    sulfur: { label: 'Sulfur Node', color: '#858a8f', rewards: { sulfur_ore: 300 } },
    high_quality_metal: {
      label: 'High Quality Metal Node', color: '#aebdca',
      rewards: { metal_ore: 400, high_quality_metal_ore: 20 }, rare: true, highQuality: true,
    },
  };

  // Axe: 20 tree hits / 10 log hits; each tree hit grants 50 wood, each log hit
  // one. Swing timings are in seconds, matching the client's swing normalised
  // through duration and the server action state machine at impact.
  const TREE_WOOD_TOTAL = 1000;
  const TREE_WOOD_PER_HIT = 50;
  const LOG_WOOD_PER_HIT = 1;
  // Wild hemp is foraged with E (no tool): one bush yields this much cloth.
  const HEMP_REWARD = { item: 'cloth', count: 10 };
  const BANDAGE_APPLY_MS = 3000;
  const BANDAGE_HEAL = 5;
  const C4_FUSE_MS = 7000;
  const BERRY_REGROW_MS = 5 * 60 * 1000;
  const BERRY_EAT_MS = 1000;
  const BERRY_HUNGER_RESTORE = 5;
  const BERRY_WATER_RESTORE = 5;
  const SURVIVAL_RATES = Object.freeze({ normalPerMinute: 1, sprintPerMinute: 10 });
  const SWING_CFG = {
    axe: { interval: 1.0, duration: 0.40, impact: 0.50 },
    pickaxe: { interval: 1.5, duration: 0.56, impact: 0.46 },
    // Player-facing upgrade mallet: one simple swing on a successful upgrade.
    hammer: { interval: 0.6, duration: 0.34, impact: 0.45 },
  };

  // Core authoritative firearm values. The client adds camera/model/effect
  // fields in stage 17a; the server consumes these gameplay fields directly.
  const GUN_SPECS = {
    rifle: {
      id: 'rifle', name: 'Rifle', ammoId: 'rifle_bullets', ammoName: 'Rifle Bullets',
      magazine: 16, intervalMs: 300, automatic: false, automaticName: 'semi-automatic',
      damage: { body: 20, headshot: 50 }, range: 180,
    },
    uzi: {
      id: 'uzi', name: 'Uzi', ammoId: '9mm_bullets', ammoName: '9mm Bullets',
      magazine: 30, intervalMs: 100, automatic: true, automaticName: 'fully automatic',
      damage: { body: 14, headshot: 25 }, range: 180,
    },
  };

  return {
    MAX_STACK, GIVE_MAX_STACK, GRAVITY, ITEMS, CRAFT_DEFAULT_TIME_MS, CRAFT_CATEGORIES, CRAFT_RECIPES, FOUNDATION_MAX_RELIEF,
    RESOURCE_NODE_HITS, RESOURCE_TYPES, TREE_WOOD_TOTAL, TREE_WOOD_PER_HIT,
    LOG_WOOD_PER_HIT, HEMP_REWARD, BANDAGE_APPLY_MS, BANDAGE_HEAL, C4_FUSE_MS,
    BERRY_REGROW_MS, BERRY_EAT_MS, BERRY_HUNGER_RESTORE, BERRY_WATER_RESTORE, SURVIVAL_RATES, SWING_CFG, GUN_SPECS,
  };
});
