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
    // Starter gathering tool: half the metal-tool yield, slower swings, usable
    // on trees, logs and every resource node. No durability/fuel.
    rock: { name: 'Rock', stack: 1 },
    // Starter light: starts off on every equip, RMB toggles with no fuel.
    torch: { name: 'Torch', stack: 1 },
    // Stone tier tools: same silhouettes/animations as the metal originals
    // with stone heads and wooden handles; 75% yield at 0.8x the interval.
    stone_axe: { name: 'Stone Axe', stack: 1 },
    stone_pickaxe: { name: 'Stone Pickaxe', stack: 1 },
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
    // Deployable respawn bed: owned by its placer, 5 min cooldown, pickable.
    sleeping_bag: { name: 'Sleeping Bag', stack: MAX_STACK, category: 'deployable' },
    // Foundation/floor-only protection structure: 30 m build-authorization
    // radius, never pickable with the Hammer.
    tool_cupboard: { name: 'Tool Cupboard', stack: MAX_STACK, category: 'deployable' },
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
  // Canonical list of hand-holdable items, derived live from ITEMS so every
  // existing item and any future addition is included automatically. Clothing
  // entries (if they ever live in ITEMS) are worn, not held. Both pose-tuner
  // lists (first-person and world avatar), the BlockyPlayer held props and the
  // pose override export use this instead of a hard-coded id list.
  function holdableItemIds(items = ITEMS) {
    const table = items && typeof items === 'object' ? items : ITEMS;
    return Object.keys(table).filter((id) => table[id] && !table[id].wearSlot);
  }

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
    { id: 'sleeping_bag', category: 'items', label: 'Sleeping Bag', outId: 'sleeping_bag', outCount: 1, cost: { cloth: 30 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    // Chests are ordinary items in the Items tab (the grid is the same); kept
    // next to the other placeable storage/craftables rather than Construction.
    { id: 'chest', category: 'items', label: 'Chest', outId: 'chest', outCount: 1, cost: { wood: 250 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'small_chest', category: 'items', label: 'Small Chest', outId: 'small_chest', outCount: 1, cost: { wood: 100 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'axe', category: 'tools', label: 'Axe', outId: 'axe', outCount: 1, cost: { wood: 100, metal: 75 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'pickaxe', category: 'tools', label: 'Pickaxe', outId: 'pickaxe', outCount: 1, cost: { wood: 100, metal: 125 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'rock', category: 'tools', label: 'Rock', outId: 'rock', outCount: 1, cost: { stone: 10 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'torch', category: 'tools', label: 'Torch', outId: 'torch', outCount: 1, cost: { wood: 10, cloth: 5 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'stone_axe', category: 'tools', label: 'Stone Axe', outId: 'stone_axe', outCount: 1, cost: { wood: 200, stone: 100 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'stone_pickaxe', category: 'tools', label: 'Stone Pickaxe', outId: 'stone_pickaxe', outCount: 1, cost: { wood: 200, stone: 100 }, timeMs: CRAFT_DEFAULT_TIME_MS },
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
    { id: 'tool_cupboard', category: 'construction', label: 'Tool Cupboard', outId: 'tool_cupboard', outCount: 1, cost: { wood: 1000 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'gunpowder', category: 'ammo', label: 'Gunpowder', outId: 'gunpowder', outCount: 10, cost: { sulfur: 20, charcoal: 30 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: '9mm', category: 'ammo', label: '9mm', outId: '9mm_bullets', outCount: 4, cost: { gunpowder: 5, metal: 10 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'rifle_ammo', category: 'ammo', label: 'Rifle Ammo', outId: 'rifle_bullets', outCount: 3, cost: { gunpowder: 5, metal: 10 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    // Arrows come in pairs: one craft yields 2 physical arrows for 25 wood + 10 stone.
    { id: 'arrow', category: 'ammo', label: 'Arrow', outId: 'arrow', outCount: 2, cost: { wood: 25, stone: 10 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'rifle', category: 'weapons', label: 'Rifle', outId: 'rifle', outCount: 1, cost: { metal: 475, high_quality_metal: 5 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'uzi', category: 'weapons', label: 'Uzi', outId: 'uzi', outCount: 1, cost: { metal: 200, high_quality_metal: 10 }, timeMs: CRAFT_DEFAULT_TIME_MS },
    { id: 'bow', category: 'weapons', label: 'Bow', outId: 'bow', outCount: 1, cost: { wood: 200, cloth: 50 }, timeMs: CRAFT_DEFAULT_TIME_MS },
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
  // Hit counts per fully depleted target (shared by client swing accounting and
  // server bot actions; the metal baseline totals are TREE_WOOD_TOTAL and
  // LOG_HITS * LOG_WOOD_PER_HIT).
  const TREE_HITS = TREE_WOOD_TOTAL / TREE_WOOD_PER_HIT; // 20
  const LOG_HITS = 10;
  const LOG_WOOD_TOTAL = LOG_HITS * LOG_WOOD_PER_HIT; // 10
  // Wild hemp is foraged with E (no tool): one bush yields this much cloth.
  const HEMP_REWARD = { item: 'cloth', count: 10 };
  const BANDAGE_APPLY_MS = 3000;
  const BANDAGE_HEAL = 5;
  const C4_FUSE_MS = 7000;
  const BERRY_REGROW_MS = 5 * 60 * 1000;
  const BERRY_EAT_MS = 1000;
  const BERRY_HUNGER_RESTORE = 5;
  const BERRY_WATER_RESTORE = 5;
  // Slice C shared need thresholds (hunger/water 0..100). These are decision
  // thresholds for bots and the inspectable survival policy, not a second
  // economy: eating still consumes one real Berry for the same +5/+5 above.
  // Zero-need health drain is the shared owner rule below, not a private
  // starvation/dehydration economy.
  const SURVIVAL_POLICY = Object.freeze({ lowNeedEnter: 35, lowNeedExit: 60, foodSearchEnter: 55, berryReserve: 2 });
  const BERRY_SLICES_PER_BUSH = 6;
  // Slice D owner decision: only 1 in 10 wild bushes bear berries; the rest
  // remain ordinary foliage bushes. Index is the stable bush index on the
  // deterministic island; the client filters its berry bushes with this same
  // function so server and renderer agree on which bushes exist.
  function berryBushBearsFruit(index) {
    const i = Math.floor(Number(index));
    return Number.isFinite(i) && i >= 0 && i % 10 === 0;
  }
  const SURVIVAL_RATES = Object.freeze({ normalPerMinute: 1, sprintPerMinute: 10 });
  // ---- Zero-need exposure (owner rule) --------------------------------------
  // Once hunger OR water is exhausted (<= 0) the player loses exactly 1 health
  // per second in total until death. Having both at zero still costs 1 hp/s,
  // never 2. Damage goes through the normal health/death path; it is capped at
  // the remaining health so health never drops below zero. The client survival
  // stage and the authoritative bot tick both call these helpers so the rate,
  // the exposure timing and the death cause stay one shared rule.
  const ZERO_NEED_DRAIN_PER_SECOND = 1;
  // Accumulating 1 hp/s across many small frames can leave float dust like
  // 1e-12 health instead of exactly 0 after the lethal second. Any damage that
  // would leave at most this much health is applied in full, so death lands on
  // the deterministic 100 s boundary instead of one frame later.
  const ZERO_NEED_DRAIN_EPSILON = 1e-6;
  function zeroNeedOut(hunger, water) {
    const h = Number(hunger), w = Number(water);
    return { hunger: Number.isFinite(h) && h <= 0, water: Number.isFinite(w) && w <= 0 };
  }
  function zeroNeedActive(hunger, water) {
    const o = zeroNeedOut(hunger, water);
    return o.hunger || o.water;
  }
  // Clean death cause: one empty need names itself; both empty is 'exposure'.
  function zeroNeedDeathCause(hunger, water) {
    const o = zeroNeedOut(hunger, water);
    if (o.hunger && o.water) return 'exposure';
    if (o.hunger) return 'starvation';
    if (o.water) return 'dehydration';
    return null;
  }
  // Health damage for `seconds` of exposure at the current needs: 0 while both
  // needs are positive, otherwise min(remaining health, 1 hp/s total * seconds).
  function zeroNeedDrain(hunger, water, health, seconds) {
    const hp = Number(health), sec = Number(seconds);
    if (!Number.isFinite(hp) || hp <= 0 || !Number.isFinite(sec) || sec <= 0) return 0;
    if (!zeroNeedActive(hunger, water)) return 0;
    const raw = ZERO_NEED_DRAIN_PER_SECOND * sec;
    return raw >= hp - ZERO_NEED_DRAIN_EPSILON ? hp : raw;
  }
  // Seconds of a step during which a need is already at zero, given the
  // pre-step values and the need depletion rate in points/second. When both
  // needs start positive, exposure starts the moment the first one reaches 0,
  // so one coarse deterministic advance(S) equals a trail of tiny ticks.
  function zeroNeedExposureSeconds(hungerBefore, waterBefore, needDrainPerSecond, seconds) {
    const sec = Math.max(0, Number(seconds) || 0);
    if (!(sec > 0)) return 0;
    const h = Number(hungerBefore), w = Number(waterBefore), rate = Number(needDrainPerSecond);
    if ((Number.isFinite(h) && h <= 0) || (Number.isFinite(w) && w <= 0)) return sec;
    if (!Number.isFinite(rate) || rate <= 0) return 0;
    const positive = [];
    if (Number.isFinite(h) && h > 0) positive.push(h);
    if (Number.isFinite(w) && w > 0) positive.push(w);
    if (!positive.length) return sec;
    const hitAt = Math.min(...positive) / rate;
    return hitAt >= sec ? 0 : sec - hitAt;
  }
  // ---- Locomotion: the owner client's Shift+forward sprint ---------------
  // client/stages/01-foundation.js: WALK_SPEED = 3.64, RUN_SPEED = WALK_SPEED
  // * 1.6 = 5.824 m/s; client/stages/06-player-input-physics.js switches to it
  // only while sprinting. Bot controllers keep their own base walking pace and
  // use this same +60% multiplier while sprinting. The player has no stamina
  // pool and no extra sprint cost beyond the existing SURVIVAL_RATES: hunger
  // and water drain at sprintPerMinute while the sprint flag is on.
  // The owner rule for bots is "sprint when hunger is above 20%": strictly
  // greater than SPRINT_HUNGER_PERCENT, so at or below 20 they walk.
  const SPRINT_SPEED_MULTIPLIER = 1.6;
  const SPRINT_HUNGER_PERCENT = 20;
  function canSprint(hunger) {
    const h = Number(hunger);
    return Number.isFinite(h) && h > SPRINT_HUNGER_PERCENT;
  }
  // Effective walking/sprinting speed for a base pace and current hunger.
  // Non-positive or non-finite base paces stay 0 (a stopped controller never
  // starts moving just because the bot is well fed).
  function sprintSpeed(baseSpeed, hunger) {
    const b = Number(baseSpeed);
    if (!Number.isFinite(b) || b <= 0) return 0;
    return canSprint(hunger) ? b * SPRINT_SPEED_MULTIPLIER : b;
  }
  // ---- One shared tool table (tiers, targets, yield and timing in one place) ----
  // yield: fraction of the matching metal-tool baseline total (axe/pickaxe =
  // 100%, stone tier = 75%, rock = 50%). interval: seconds between swing
  // starts; `intervals` overrides by target kind (the rock is slower on ore
  // nodes than on trees/logs). duration/impact are the normalized swing
  // envelope shared by the client animation and the server action timing.
  // `anim` names the existing swing pose silhouette each tool reuses.
  const TOOL_TABLE = {
    axe: { kind: 'axe', tier: 'metal', targets: ['tree', 'log'], yield: 1.0, interval: 1.0, duration: 0.40, impact: 0.50, anim: 'axe' },
    pickaxe: { kind: 'pickaxe', tier: 'metal', targets: ['node'], yield: 1.0, interval: 1.5, duration: 0.56, impact: 0.46, anim: 'pickaxe' },
    stone_axe: { kind: 'axe', tier: 'stone', targets: ['tree', 'log'], yield: 0.75, interval: 0.8, duration: 0.34, impact: 0.50, anim: 'axe' },
    stone_pickaxe: { kind: 'pickaxe', tier: 'stone', targets: ['node'], yield: 0.75, interval: 1.2, duration: 0.46, impact: 0.46, anim: 'pickaxe' },
    rock: { kind: 'rock', tier: 'primitive', targets: ['tree', 'log', 'node'], yield: 0.5, interval: 1.4,
      intervals: { tree: 1.4, log: 1.4, node: 2.1 }, duration: 0.46, impact: 0.48, anim: 'axe' },
    // Player-facing upgrade mallet: one simple swing on a successful upgrade.
    hammer: { kind: 'hammer', tier: 'tool', targets: [], yield: 0, interval: 0.6, duration: 0.34, impact: 0.45, anim: 'hammer' },
  };
  const SWING_CFG = Object.fromEntries(Object.entries(TOOL_TABLE).map(([id, t]) => [id, {
    interval: t.interval, duration: t.duration, impact: t.impact, anim: t.anim,
  }]));
  // Slice D: real melee tool attacks use the same held tools/poses. Damage is
  // deliberately modest: a stone/metal tool needs ~5-6 clean hits to kill an
  // unarmoured 100 hp target, the rock about 13, the torch ~25. All real damage
  // goes through ActionRuntime.tool_attack -> Room.applyToolHit, never an AI
  // guess.
  const TOOL_ATTACKS = Object.freeze({
    rock: { damage: 8 }, torch: { damage: 4 }, hammer: { damage: 15 },
    axe: { damage: 22 }, stone_axe: { damage: 18 }, pickaxe: { damage: 22 }, stone_pickaxe: { damage: 18 },
  });
  const TOOL_ATTACK_REACH = 3.0;
  const TOOL_ATTACK_INTERVAL_MS = 900;
  function toolDef(tool) { return Object.prototype.hasOwnProperty.call(TOOL_TABLE, tool) ? TOOL_TABLE[tool] : null; }
  function toolCanHarvest(tool, targetKind) {
    const t = toolDef(tool);
    return !!(t && Array.isArray(t.targets) && t.targets.includes(targetKind));
  }
  function toolSwingInterval(tool, targetKind) {
    const t = toolDef(tool);
    if (!t) return 0;
    if (t.intervals && targetKind && Number.isFinite(t.intervals[targetKind])) return t.intervals[targetKind];
    return t.interval;
  }
  // Deterministic integer yield accounting: a tool's total for one fully
  // depleted target is floor(baseTotal * yield); the k-th hit (1-based) awards
  // the difference of cumulative floor shares, so every unit is paid out
  // exactly, with no rounding up and no lost remainder.
  function toolYieldTotal(tool, baseTotal) {
    const t = toolDef(tool);
    if (!t || !(baseTotal > 0)) return 0;
    return Math.floor(baseTotal * t.yield + 1e-9);
  }
  function toolYieldForHit(tool, baseTotal, hits, hitNo) {
    if (!(hits > 0) || !(hitNo >= 1)) return 0;
    const k = Math.min(hits, Math.floor(hitNo));
    const total = toolYieldTotal(tool, baseTotal);
    return Math.floor(total * k / hits) - Math.floor(total * (k - 1) / hits);
  }

  // ---- Starter kit: exactly one Rock and one Torch, nothing else ------------
  // The single source of truth for the client default inventory, server
  // fresh-join profile, death respawn, the one-time legacy reset and tests.
  // Row 5 of the 6x5 inventory is the hotbar; selection 0 is the Rock slot.
  const STARTER_KIT_REVISION = 1;
  const STARTER_KIT = Object.freeze([Object.freeze({ id: 'rock', count: 1 }), Object.freeze({ id: 'torch', count: 1 })]);
  const STARTER_HOTBAR_START = 24;
  function starterInventory(slots = 30, hotbarStart = STARTER_HOTBAR_START) {
    const out = new Array(slots).fill(null);
    for (let i = 0; i < STARTER_KIT.length; i++) {
      const at = hotbarStart + i;
      if (at >= 0 && at < slots) out[at] = { id: STARTER_KIT[i].id, count: STARTER_KIT[i].count };
    }
    return out;
  }

  // ---- Torch / sleeping bag / Tool Cupboard tuning --------------------------
  // Torch: warm dynamic light radius in metres; no fuel and no burnout.
  const TORCH_LIGHT_RADIUS = 12;
  // Sleeping bags: 5 minute respawn cooldown, propagated to the same owner's
  // other bags within 100 m of the bag that was used.
  const SLEEPING_BAG_COOLDOWN_MS = 5 * 60 * 1000;
  const SLEEPING_BAG_RADIUS = 100;
  const SLEEPING_BAG_NAME_MAX = 24;
  const SLEEPING_BAG_DEFAULT_NAME = 'Sleeping Bag';
  // Tool Cupboard: 30 m protection radius; placements must stay at least
  // 60 m apart centre-to-centre (equal to two 30 m circles touching).
  const TOOL_CUPBOARD_RADIUS = 30;
  const TOOL_CUPBOARD_MIN_SEPARATION = 60;
  // ---- Fall damage (owner rule) ---------------------------------------------
  // One wall height is 3 m. A fall of up to 3 m (1 wall) is safe; 15 m (5 wall
  // heights) or more deals the lethal 100 damage; between them damage is a
  // straight line: 6 m = 25, 9 m = 50, 12 m = 75. Never more than 100.
  const FALL_DAMAGE_SAFE_HEIGHT = 3;
  const FALL_DAMAGE_LETHAL_HEIGHT = 15;
  const FALL_DAMAGE_MAX = 100;
  // Float-dust tolerance at the two exact boundaries: a real 3 m drop must deal
  // exactly 0 and a real 15 m drop must be exactly lethal even when the
  // measured drop differs by a few ULPs.
  const FALL_DAMAGE_EPSILON = 1e-9;
  const FALL_DAMAGE = Object.freeze({ safeHeight: FALL_DAMAGE_SAFE_HEIGHT, lethalHeight: FALL_DAMAGE_LETHAL_HEIGHT, maxDamage: FALL_DAMAGE_MAX });
  function fallDamageForDrop(dropHeight) {
    const drop = Number(dropHeight);
    if (Number.isNaN(drop) || drop <= FALL_DAMAGE_SAFE_HEIGHT + FALL_DAMAGE_EPSILON) return 0;
    if (drop >= FALL_DAMAGE_LETHAL_HEIGHT - FALL_DAMAGE_EPSILON) return FALL_DAMAGE_MAX;
    return FALL_DAMAGE_MAX * (drop - FALL_DAMAGE_SAFE_HEIGHT) / (FALL_DAMAGE_LETHAL_HEIGHT - FALL_DAMAGE_SAFE_HEIGHT);
  }
  // Shared deployable dimensions (metres): client collision/model and server
  // placement checks read the same footprint/height values.
  const DEPLOYABLE_DIMS = Object.freeze({
    sleeping_bag: Object.freeze({ width: 0.95, depth: 1.9, height: 0.26 }),
    tool_cupboard: Object.freeze({ width: 1.15, depth: 0.70, height: 1.68 }),
  });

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
    MAX_STACK, GIVE_MAX_STACK, GRAVITY, ITEMS, holdableItemIds, CRAFT_DEFAULT_TIME_MS, CRAFT_CATEGORIES, CRAFT_RECIPES, FOUNDATION_MAX_RELIEF,
    RESOURCE_NODE_HITS, RESOURCE_TYPES, TREE_WOOD_TOTAL, TREE_WOOD_PER_HIT,
    LOG_WOOD_PER_HIT, TREE_HITS, LOG_HITS, LOG_WOOD_TOTAL, HEMP_REWARD, BANDAGE_APPLY_MS, BANDAGE_HEAL, C4_FUSE_MS,
    BERRY_REGROW_MS, BERRY_EAT_MS, BERRY_HUNGER_RESTORE, BERRY_WATER_RESTORE, BERRY_SLICES_PER_BUSH, berryBushBearsFruit, SURVIVAL_POLICY, SURVIVAL_RATES,
    ZERO_NEED_DRAIN_PER_SECOND, zeroNeedActive, zeroNeedDeathCause, zeroNeedDrain, zeroNeedExposureSeconds,
    FALL_DAMAGE, FALL_DAMAGE_SAFE_HEIGHT, FALL_DAMAGE_LETHAL_HEIGHT, FALL_DAMAGE_MAX, fallDamageForDrop,
    SPRINT_SPEED_MULTIPLIER, SPRINT_HUNGER_PERCENT, canSprint, sprintSpeed, SWING_CFG, TOOL_ATTACKS, TOOL_ATTACK_REACH, TOOL_ATTACK_INTERVAL_MS, GUN_SPECS,
    TOOL_TABLE, toolDef, toolCanHarvest, toolSwingInterval, toolYieldTotal, toolYieldForHit,
    STARTER_KIT, STARTER_KIT_REVISION, STARTER_HOTBAR_START, starterInventory,
    TORCH_LIGHT_RADIUS, SLEEPING_BAG_COOLDOWN_MS, SLEEPING_BAG_RADIUS, SLEEPING_BAG_NAME_MAX,
    SLEEPING_BAG_DEFAULT_NAME, TOOL_CUPBOARD_RADIUS, TOOL_CUPBOARD_MIN_SEPARATION, DEPLOYABLE_DIMS,
  };
});
