'use strict';
// Pure validation/sanitization helpers shared by rooms and transport.
const { BACKPACK_SLOTS, MAX_STACK, GIVE_MAX_STACK, CHEST_GRIDS, ITEM_STACK_LIMITS } = require('./config');

function clampNum(v, lo, hi, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
}
function vec3(v, fallback = [0, 0, 0]) {
  return Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(Number(n)))
    ? v.map((n) => Number(n)) : fallback.slice();
}
function vec4(v, fallback = [0, 0, 0, 1]) {
  return Array.isArray(v) && v.length === 4 && v.every((n) => Number.isFinite(Number(n)))
    ? v.map((n) => Number(n)) : fallback.slice();
}
function cleanText(value, max, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const s = value.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, max);
  return s || fallback;
}
function sanitizeHit(hit) {
  if (!hit || typeof hit !== 'object') return null;
  return {
    point: vec3(hit.point), normal: vec3(hit.normal, [0, 1, 0]),
    ray: vec3(hit.ray, [0, 0, -1]),
  };
}
function sanitizeRoom(value) {
  const s = cleanText(value, 40, 'main').replace(/[^A-Za-z0-9_-]/g, '');
  return s || 'main';
}
// A persistent player token is an opaque bearer id chosen by the server
// (base64url) and echoed back by the browser. Caller-supplied values only need
// to be well-formed; unknown-but-valid tokens simply create a fresh profile.
function sanitizePlayerToken(value) {
  if (typeof value !== 'string') return '';
  return /^[A-Za-z0-9_-]{8,64}$/.test(value) ? value : '';
}
function normalizeStack(s, allowed) {
  if (!s || typeof s !== 'object' || !allowed.includes(s.id)) return null;
  const count = clampNum(s.count, 0, MAX_STACK, 0);
  return count > 0 ? { id: s.id, count } : null;
}
// Normal gameplay inventories are capped at MAX_STACK. Player loadouts and
// persisted profiles may pass GIVE_MAX_STACK because the owner's explicit
// `/give` sandbox command can create a larger stack; containers and death
// bags keep the ordinary per-item caps they already enforce.
function sanitizeInventory(input, maxCount = MAX_STACK) {
  const out = new Array(BACKPACK_SLOTS).fill(null);
  if (!Array.isArray(input)) return out;
  const limit = maxCount === GIVE_MAX_STACK ? GIVE_MAX_STACK : MAX_STACK;
  for (let i = 0; i < Math.min(input.length, BACKPACK_SLOTS); i++) {
    const s = input[i];
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !/^[a-z0-9_]{1,40}$/.test(s.id)) continue;
    const count = Math.floor(clampNum(s.count, 0, limit, 0));
    if (count > 0) out[i] = { id: s.id, count };
  }
  return out;
}
function cloneStacks(items) { return items.map((s) => s ? { ...s } : null); }
function zeroMap(keys) { return Object.fromEntries(keys.map((k) => [k, 0])); }

// ---- Deployable chest storage ------------------------------------------------
// A chest's items are a fixed-length slot list (grid columns * rows). The
// incoming list is client-authored, so every slot is rebuilt from scratch:
// unknown ids are dropped, the count is floored and capped to the item's own
// stack limit, fractional/non-numeric counts are clamped, and nothing beyond
// the grid's slot count is ever stored. A null slot means "empty".
function chestSlotCount(type) {
  const grid = Object.prototype.hasOwnProperty.call(CHEST_GRIDS, type) ? CHEST_GRIDS[type] : null;
  return grid ? grid.cols * grid.rows : 0;
}
function sanitizeStorageItems(input, slots) {
  const out = new Array(slots).fill(null);
  if (!Array.isArray(input)) return out;
  for (let i = 0; i < Math.min(input.length, slots); i++) {
    const s = input[i];
    if (!s || typeof s !== 'object' || typeof s.id !== 'string') continue;
    if (!Object.prototype.hasOwnProperty.call(ITEM_STACK_LIMITS, s.id)) continue;
    const limit = ITEM_STACK_LIMITS[s.id];
    const count = Math.floor(clampNum(s.count, 0, limit, 0));
    if (count > 0) out[i] = { id: s.id, count };
  }
  return out;
}
function normalizeChestState(type, raw) {
  const slots = chestSlotCount(type);
  if (!slots) return null;
  // Accept either { items: [...] } (the canonical record) or a bare list so a
  // persisted/older shape with `state: [...]` still restores safely.
  const source = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? raw.items : null);
  return { items: sanitizeStorageItems(source, slots) };
}
function cloneChestState(state) {
  return state ? { items: cloneStacks(state.items) } : null;
}

module.exports = { clampNum, vec3, vec4, cleanText, sanitizeHit, sanitizeRoom, sanitizePlayerToken, normalizeStack, sanitizeInventory, cloneStacks, zeroMap,
  chestSlotCount, sanitizeStorageItems, normalizeChestState, cloneChestState };
