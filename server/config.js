'use strict';
// Shared server configuration and static-file MIME types.
const path = require('path');
const sharedRules = require('../shared/game-rules');
const sharedDayCycle = require('../shared/day-cycle');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_PORT = 8021;
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
// Full day/night cycle in real seconds (60 min: 45 min light + 15 min dark).
// The shared day-cycle module owns the phase mapping and clock advance; config
// re-exports the length so existing server consumers keep one source of truth.
const DAY_LENGTH = sharedDayCycle.DAY_LENGTH;
const CHOP_HITS = 20;
const LOG_HITS = 10;
const RESOURCE_HITS = 14;
// Projectile collision is simulated here, never decided by a hit report from
// a client. These mirror the bow constants in main.js and the blocky avatar's
// standing head/torso envelope in player-models.js.
const ARROW_SPEED = 138;
const ARROW_GRAVITY = 9.8;
const ARROW_LEN = 1.1;
const ARROW_EMBED = 0.075;
const ARROW_MAX_AGE = 30;
const ARROW_STEP_METERS = 0.08;
const ARROW_EYE_HEIGHT = 1.7;
const ARROW_DAMAGE_BODY = 40;
const ARROW_DAMAGE_HEADSHOT = 80;
// Hitscan firearm rules come from shared/game-rules.js together with client
// display specs: rifle 16/300 ms semi-auto 20/50, uzi 30/100 ms 14/25.
const GUN_SPECS = sharedRules.GUN_SPECS;
const BANDAGE_APPLY_MS = sharedRules.BANDAGE_APPLY_MS;
const BANDAGE_HEAL = sharedRules.BANDAGE_HEAL;
const C4_FUSE_MS = sharedRules.C4_FUSE_MS;
const BERRY_REGROW_MS = sharedRules.BERRY_REGROW_MS;
const BERRY_HUNGER_RESTORE = sharedRules.BERRY_HUNGER_RESTORE;
const BERRY_WATER_RESTORE = sharedRules.BERRY_WATER_RESTORE;
const BACKPACK_LIFETIME_MS = 60 * 60 * 1000;
const BACKPACK_SLOTS = 30;
// Persisted offline player records kept per room; the oldest offline profiles
// are pruned first once the cap is exceeded.
const MAX_PLAYER_PROFILES = 500;
const MAX_STACK = sharedRules.MAX_STACK;
const GIVE_MAX_STACK = sharedRules.GIVE_MAX_STACK;
// Chest storage grids (columns x rows). Large chests hold 6x8 = 48 stacks and
// small chests 6x3 = 18. The fixed-size list is stored in the deployable's
// `state.items` alongside its `data` position, so snapshots, welcome and any
// persistence layer serialize it without special cases.
const CHEST_GRIDS = {
  chest: { cols: 6, rows: 8 },
  small_chest: { cols: 6, rows: 3 },
};
// Server-side copy of the client ITEMS catalog stack caps. Container contents
// arrive from clients, so normalizeChestState() drops unknown ids, floors
// counts, caps each stack to its real item limit and enforces the slot count.
// Keep in sync with ITEMS in client/stages/07-items-visuals-icons.js.
const ITEM_STACK_LIMITS = Object.fromEntries(Object.entries(sharedRules.ITEMS).map(([id, def]) => [id, def.stack]));
const CHAT_MAX_LENGTH = 300;
const CHAT_HISTORY_LIMIT = 100;
const FURNACE_WOOD_CAPACITY = 1000;
const FURNACE_WOOD_PER_SECOND = FURNACE_WOOD_CAPACITY / (30 * 60);
const FURNACE_CHARCOAL_PER_WOOD = 0.8;
const FURNACE_SIM_STEP = 0.25;
const FURNACE_ORE_KINDS = ['metal_ore', 'sulfur_ore', 'high_quality_metal_ore'];
const FURNACE_OUTPUT_KINDS = ['metal', 'high_quality_metal', 'sulfur', 'charcoal'];
const FURNACE_RECIPES = {
  metal_ore: { input: 'metal_ore', output: 'metal', burnSecondsPerItem: 3 },
  sulfur_ore: { input: 'sulfur_ore', output: 'sulfur', burnSecondsPerItem: 1.5 },
  high_quality_metal_ore: { input: 'high_quality_metal_ore', output: 'high_quality_metal', burnSecondsPerItem: 9 },
};
const PLAYER_COLORS = [
  '#4f8fc0', '#d97745', '#6ca35a', '#b779b8', '#d1a542', '#4da9a0', '#c85f70', '#7a86cf',
];
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.wav': 'audio/wav',
};

module.exports = { ROOT, DEFAULT_PORT, WS_GUID, DAY_LENGTH, CHOP_HITS, LOG_HITS, RESOURCE_HITS, ARROW_SPEED, ARROW_GRAVITY, ARROW_LEN, ARROW_EMBED, ARROW_MAX_AGE, ARROW_STEP_METERS, ARROW_EYE_HEIGHT, ARROW_DAMAGE_BODY, ARROW_DAMAGE_HEADSHOT, GUN_SPECS, BANDAGE_APPLY_MS, BANDAGE_HEAL, C4_FUSE_MS, BERRY_REGROW_MS, BERRY_HUNGER_RESTORE, BERRY_WATER_RESTORE, BACKPACK_LIFETIME_MS, BACKPACK_SLOTS, MAX_PLAYER_PROFILES, MAX_STACK, GIVE_MAX_STACK, CHEST_GRIDS, ITEM_STACK_LIMITS, CHAT_MAX_LENGTH, CHAT_HISTORY_LIMIT, FURNACE_WOOD_CAPACITY, FURNACE_WOOD_PER_SECOND, FURNACE_CHARCOAL_PER_WOOD, FURNACE_SIM_STEP, FURNACE_ORE_KINDS, FURNACE_OUTPUT_KINDS, FURNACE_RECIPES, PLAYER_COLORS, MIME };
