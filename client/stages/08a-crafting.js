'use strict';
// Dust client stage: Q crafting menu, category catalog, inventory-cost
// consumption and a timed cancelable crafting queue. Loaded after the
// inventory/options stage (08) and before held-item input (09).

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

// timeMs is deliberately stored on every recipe so a single line can tune its
// craft duration later (CRAFT_DEFAULT_TIME_MS is only the 5 s starting value).
const CRAFT_RECIPES = [
  { id: 'furnace', category: 'items', label: 'Furnace', outId: 'furnace', outCount: 1, cost: { stone: 200, wood: 100 }, timeMs: CRAFT_DEFAULT_TIME_MS },
  { id: 'axe', category: 'tools', label: 'Axe', outId: 'axe', outCount: 1, cost: { wood: 100, metal: 75 }, timeMs: CRAFT_DEFAULT_TIME_MS },
  { id: 'pickaxe', category: 'tools', label: 'Pickaxe', outId: 'pickaxe', outCount: 1, cost: { wood: 100, metal: 125 }, timeMs: CRAFT_DEFAULT_TIME_MS },
  { id: 'build_plan', category: 'construction', label: 'Building Plan', outId: 'build_plan', outCount: 1, cost: { wood: 20 }, timeMs: CRAFT_DEFAULT_TIME_MS },
  { id: 'ladder', category: 'construction', label: 'Ladder', outId: 'ladder', outCount: 1, cost: { wood: 300 }, timeMs: CRAFT_DEFAULT_TIME_MS },
  { id: 'code_lock', category: 'construction', label: 'Code Lock', outId: 'code_lock', outCount: 1, cost: { metal: 100 }, timeMs: CRAFT_DEFAULT_TIME_MS },
  { id: 'gunpowder', category: 'ammo', label: 'Gunpowder', outId: 'gunpowder', outCount: 1, cost: { sulfur: 20, charcoal: 30 }, timeMs: CRAFT_DEFAULT_TIME_MS },
  { id: '9mm', category: 'ammo', label: '9mm', outId: '9mm_bullets', outCount: 4, cost: { gunpowder: 5, metal: 10 }, timeMs: CRAFT_DEFAULT_TIME_MS },
  { id: 'rifle_ammo', category: 'ammo', label: 'Rifle Ammo', outId: 'rifle_bullets', outCount: 3, cost: { gunpowder: 5, metal: 10 }, timeMs: CRAFT_DEFAULT_TIME_MS },
  { id: 'rifle', category: 'weapons', label: 'Rifle', outId: 'rifle', outCount: 1, cost: { metal: 475, high_quality_metal: 5 }, timeMs: CRAFT_DEFAULT_TIME_MS },
  { id: 'uzi', category: 'weapons', label: 'Uzi', outId: 'uzi', outCount: 1, cost: { metal: 200, high_quality_metal: 10 }, timeMs: CRAFT_DEFAULT_TIME_MS },
];

const craftQueue = [];
let craftActiveCategory = 'items';
let craftNextUid = 1;
const CRAFT_STATS = { enqueued: 0, completed: 0, cancelled: 0, itemsCompleted: 0, lastCompleted: null, lastCancelled: null, lastDenied: null, totalConsumed: 0 };

const craftEl = document.getElementById('crafting-ui');
const craftNavEl = document.getElementById('craft-nav');
const craftTitleEl = document.getElementById('craft-category-title');
const craftRecipesEl = document.getElementById('craft-recipes');
const craftQueueItemsEl = document.getElementById('craft-queue-items');

function craftFindRecipe(id) { return CRAFT_RECIPES.find((r) => r.id === id) || null; }
function craftCategory(id) { return CRAFT_CATEGORIES.find((c) => c.id === id) || CRAFT_CATEGORIES[0]; }
function craftRecipeDuration(recipe) {
  const n = Number(recipe && recipe.timeMs);
  return Number.isFinite(n) && n >= 0 ? n : CRAFT_DEFAULT_TIME_MS;
}
function craftCount(id) {
  let n = 0;
  for (const s of inv) if (s && s.id === id && s.count > 0) n += s.count;
  return n;
}
function craftCanAfford(recipe) {
  return !!recipe && Object.entries(recipe.cost).every(([id, n]) => craftCount(id) + 1e-9 >= n);
}
// Capacity of matching stacks + empty slots, in units of one item id.
function craftCapacityFor(id) {
  const max = ITEMS[id].stack || 1;
  let room = 0;
  for (const s of inv) {
    if (!s) room += max;
    else if (s.id === id) room += Math.max(0, max - s.count);
  }
  return room;
}
function craftConsume(id, count) {
  if (craftCount(id) + 1e-9 < count) return false;
  let left = count;
  for (let i = 0; i < inv.length && left > 0; i++) {
    const s = inv[i];
    if (!s || s.id !== id) continue;
    const take = Math.min(s.count, left);
    s.count -= take; left -= take;
    if (s.count <= 1e-9) inv[i] = null;
  }
  CRAFT_STATS.totalConsumed += count;
  return left <= 1e-9;
}
// Deliver crafted/cancelled items to the inventory. If there is no room, the
// genuinely excess amount drops at the player's feet through the ordinary
// shared dropped-stack path (never silently disappears).
function craftGrant(id, count) {
  if (!ITEMS[id] || !(count > 0)) return { given: 0, dropped: 0 };
  const max = ITEMS[id].stack || 1;
  let left = count;
  for (const s of inv) {
    if (left <= 0) break;
    if (s && s.id === id && s.count < max) { const put = Math.min(left, max - s.count); s.count += put; left -= put; }
  }
  while (left > 0) {
    let slot = -1;
    for (let i = HOTBAR_START; i < inv.length; i++) if (!inv[i]) { slot = i; break; }
    if (slot < 0) slot = inv.indexOf(null);
    if (slot < 0) break;
    const put = Math.min(left, max); inv[slot] = { id, count: put }; left -= put;
  }
  let dropped = 0;
  if (left > 0 && typeof spawnDroppedStack === 'function') {
    spawnDroppedStack(id, left, pos.x, pos.z, groundAt(pos.x, pos.z), 0);
    dropped = left; left = 0;
  }
  renderSlots();
  return { given: count - left - dropped, dropped };
}

function craftFormatTime(ms) {
  const s = Math.max(0, ms) / 1000;
  return (Number.isInteger(s) ? String(s) : String(+s.toFixed(3))) + 's';
}
function craftRecipeMarkup(recipe, index) {
  const out = ITEMS[recipe.outId];
  const time = craftRecipeDuration(recipe);
  const affordable = craftCanAfford(recipe);
  const costs = Object.entries(recipe.cost).map(([id, n]) => {
    const have = craftCount(id);
    return '<span class="craft-cost' + (have + 1e-9 < n ? ' missing' : '') + '" data-ingredient="' + id + '" data-need="' + n + '">' + n + ' ' + ITEMS[id].name + '</span>';
  }).join('');
  const yieldText = recipe.outCount > 1 ? '<span class="craft-yield">makes ' + recipe.outCount + '</span>' : '';
  // aria-disabled still stays clickable so a missing-material click is a
  // harmless denial (and diagnostics can observe it) rather than dead HTML.
  return '<button type="button" class="craft-recipe ' + (affordable ? 'craftable' : 'lacking') + '" data-recipe="' + recipe.id + '" data-index="' + index + '" aria-disabled="' + (affordable ? 'false' : 'true') + '" title="' + (affordable ? 'Craft ' + recipe.label : 'Missing materials for ' + recipe.label) + '">' +
    '<span class="craft-recipe-icon" style="background-image:url(\'' + out.iconUrl + '\')"></span>' +
    '<span class="craft-recipe-info"><span class="craft-recipe-name">' + recipe.label + '</span>' + yieldText +
    '<span class="craft-costs">' + costs + '</span></span>' +
    '<span class="craft-recipe-time">' + craftFormatTime(time) + '</span></button>';
}

function renderCraftingUI() {
  if (!craftEl) return;
  const active = craftCategory(craftActiveCategory);
  craftNavEl.innerHTML = CRAFT_CATEGORIES.map((c) => '<button type="button" class="craft-nav-btn' + (c.id === active.id ? ' active' : '') + '" data-craft-category="' + c.id + '" aria-pressed="' + (c.id === active.id) + '">' + c.label + '</button>').join('');
  craftTitleEl.textContent = active.label;
  const list = CRAFT_RECIPES.map((r, i) => ({ r, i })).filter((x) => x.r.category === active.id);
  craftRecipesEl.innerHTML = list.length ? list.map((x) => craftRecipeMarkup(x.r, x.i)).join('') : '<div class="craft-empty">Nothing to craft here yet.</div>';
  if (!craftQueue.length) {
    craftQueueItemsEl.innerHTML = '<span class="craft-queue-empty">Queue is empty</span>';
  } else {
    craftQueueItemsEl.innerHTML = craftQueue.map((job, index) => {
      const recipe = craftFindRecipe(job.recipeId), def = ITEMS[job.outId];
      const remain = Math.max(0, job.durationMs - job.elapsedMs);
      const progress = job.durationMs > 0 ? Math.max(0, Math.min(1, job.elapsedMs / job.durationMs)) : 1;
      const label = recipe ? recipe.label : def.name;
      return '<button type="button" class="craft-queue-item' + (index === 0 ? ' active' : '') + '" data-craft-queue-index="' + index + '" data-recipe="' + job.recipeId + '" aria-label="Cancel ' + label + ', ' + (remain / 1000).toFixed(1) + 's remaining" title="Click to cancel ' + label + '" style="background-image:url(\'' + def.iconUrl + '\')">' +
        '<span class="craft-queue-progress" style="height:' + (progress * 100).toFixed(2) + '%"></span>' +
        (job.outCount > 1 ? '<span class="craft-queue-yield">\u00d7' + job.outCount + '</span>' : '') +
        '<span class="craft-queue-time">' + (remain / 1000).toFixed(1) + 's</span></button>';
    }).join('');
  }
}

// Cheap per-frame update: only style/text of existing queue tiles; full DOM
// rebuilds happen only on open/category/cost/enqueue/cancel/completion.
function updateCraftingProgressUI() {
  if (!craftOpen || !craftQueueItemsEl) return;
  const tiles = craftQueueItemsEl.querySelectorAll('.craft-queue-item');
  for (let i = 0; i < tiles.length && i < craftQueue.length; i++) {
    const job = craftQueue[i], recipe = craftFindRecipe(job.recipeId), tile = tiles[i];
    const remain = Math.max(0, job.durationMs - job.elapsedMs);
    const progress = job.durationMs > 0 ? Math.max(0, Math.min(1, job.elapsedMs / job.durationMs)) : 1;
    const bar = tile.querySelector('.craft-queue-progress'); if (bar) bar.style.height = (progress * 100).toFixed(2) + '%';
    const time = tile.querySelector('.craft-queue-time'); if (time) time.textContent = (remain / 1000).toFixed(1) + 's';
    tile.setAttribute('aria-label', 'Cancel ' + (recipe ? recipe.label : job.outId) + ', ' + (remain / 1000).toFixed(1) + 's remaining');
  }
}

function craftEnqueue(id) {
  const recipe = craftFindRecipe(id);
  if (!recipe) return null;
  if (!craftCanAfford(recipe)) { CRAFT_STATS.lastDenied = { recipeId: id, at: performance.now() }; return null; }
  for (const [ing, n] of Object.entries(recipe.cost)) if (!craftConsume(ing, n)) return null;
  const job = { uid: craftNextUid++, recipeId: recipe.id, outId: recipe.outId, outCount: recipe.outCount,
    elapsedMs: 0, durationMs: craftRecipeDuration(recipe), enqueuedAt: performance.now() };
  craftQueue.push(job); CRAFT_STATS.enqueued++;
  renderSlots(); renderCraftingUI();
  return job;
}

function craftCancel(index) {
  if (!Number.isInteger(index) || index < 0 || index >= craftQueue.length) return false;
  const job = craftQueue[index], recipe = craftFindRecipe(job.recipeId);
  craftQueue.splice(index, 1);
  if (recipe) for (const [ing, n] of Object.entries(recipe.cost)) craftGrant(ing, n);
  CRAFT_STATS.cancelled++;
  CRAFT_STATS.lastCancelled = { uid: job.uid, recipeId: job.recipeId, at: performance.now() };
  renderSlots(); renderCraftingUI(); updateCraftingProgressUI();
  return true;
}

function updateCrafting(dt) {
  if (!craftQueue.length) return;
  let remainingMs = Math.max(0, Number(dt) || 0) * 1000;
  let changed = false;
  if (remainingMs <= 0) return;
  while (remainingMs > 1e-9 && craftQueue.length) {
    const job = craftQueue[0];
    const left = Math.max(0, job.durationMs - job.elapsedMs);
    const step = Math.min(remainingMs, left);
    job.elapsedMs += step; remainingMs -= step;
    if (job.elapsedMs >= job.durationMs - 1e-7) {
      craftQueue.shift();
      const grant = craftGrant(job.outId, job.outCount);
      CRAFT_STATS.completed++; CRAFT_STATS.itemsCompleted += job.outCount;
      CRAFT_STATS.lastCompleted = { uid: job.uid, recipeId: job.recipeId, outId: job.outId, outCount: job.outCount,
        durationMs: job.durationMs, grant, completedAt: performance.now() };
      changed = true;
    } else break;
  }
  if (changed) { renderSlots(); if (craftOpen) renderCraftingUI(); }
  else if (craftOpen) updateCraftingProgressUI();
}

function openCrafting() {
  if (playerDead || optionsOpen || furnaceOpen || furnaceRadialOpen || backpackOpen || chestOpen || BUILD.radialOpen || chatOpen || codePadOpen || codeLockRadialOpen) return false;
  if (BUILD.mode === 'build') return false;
  if (invOpen) toggleInventory(false, false);
  if (craftOpen) return true;
  craftOpen = true;
  document.body.classList.add('crafting-open');
  craftEl.classList.add('open'); craftEl.setAttribute('aria-hidden', 'false');
  setSoftLock(false);
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  target = null; if (pickupEl) pickupEl.style.display = 'none';
  renderCraftingUI(); syncOverlay();
  return true;
}
function closeCrafting(relock = true) {
  if (!craftOpen) return;
  craftOpen = false;
  document.body.classList.remove('crafting-open');
  craftEl.classList.remove('open'); craftEl.setAttribute('aria-hidden', 'true');
  if (relock) requestLock();
  syncOverlay();
}
function swapCraftingToInventory() {
  if (!craftOpen) return false;
  closeCrafting(false);
  toggleInventory(true, false);
  syncOverlay();
  return true;
}
function swapInventoryToCrafting() {
  if (!invOpen) return openCrafting();
  toggleInventory(false, false);
  return openCrafting();
}

if (craftEl) {
  craftEl.addEventListener('click', (e) => {
    const t = e.target && e.target.closest ? e.target : null;
    if (!t) return;
    const nav = t.closest('[data-craft-category]');
    if (nav && craftEl.contains(nav)) { craftActiveCategory = nav.dataset.craftCategory; renderCraftingUI(); return; }
    const qi = t.closest('[data-craft-queue-index]');
    if (qi && craftEl.contains(qi)) { craftCancel(Number(qi.dataset.craftQueueIndex)); return; }
    const rec = t.closest('[data-recipe]');
    if (rec && craftEl.contains(rec)) craftEnqueue(rec.dataset.recipe);
  });
  craftEl.addEventListener('contextmenu', (e) => e.preventDefault());
}

// Q/Esc/Tab routing lives in stage08's document keydown. This API is exposed
// under window.__island.crafting and `tick` accepts seconds (same game-dt units
// as every browser frame); animate() calls updateCrafting(dt) each frame.
const craftAPI = {
  get open() { return craftOpen; },
  get activeCategory() { return craftActiveCategory; },
  categories: CRAFT_CATEGORIES,
  recipes: CRAFT_RECIPES,
  get queue() { return craftQueue.map((j, index) => ({ ...j, index, remainingMs: Math.max(0, j.durationMs - j.elapsedMs), progress: j.durationMs > 0 ? Math.min(1, j.elapsedMs / j.durationMs) : 1, active: index === 0 })); },
  get stats() { return { ...CRAFT_STATS, lastCompleted: CRAFT_STATS.lastCompleted ? { ...CRAFT_STATS.lastCompleted, grant: { ...CRAFT_STATS.lastCompleted.grant } } : null, lastCancelled: CRAFT_STATS.lastCancelled ? { ...CRAFT_STATS.lastCancelled } : null, lastDenied: CRAFT_STATS.lastDenied ? { ...CRAFT_STATS.lastDenied } : null }; },
  get config() { return { defaultTimeMs: CRAFT_DEFAULT_TIME_MS, slotsPerYield: Object.fromEntries(CRAFT_RECIPES.map((r) => [r.id, { outId: r.outId, outCount: r.outCount, timeMs: r.timeMs }])) }; },
  openMenu: openCrafting, close: closeCrafting, toggle: () => craftOpen ? swapCraftingToInventory() : openCrafting(),
  swapToInventory: swapCraftingToInventory, swapToCrafting: swapInventoryToCrafting,
  setCategory: (id) => { if (craftCategory(id).id !== id) return false; craftActiveCategory = id; renderCraftingUI(); return true; },
  enqueue: craftEnqueue, craft: craftEnqueue, cancel: craftCancel, tick: updateCrafting,
  canAfford: (id) => craftCanAfford(craftFindRecipe(id)), count: craftCount, recipe: craftFindRecipe,
  render: renderCraftingUI,
};
