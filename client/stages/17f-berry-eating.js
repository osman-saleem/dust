'use strict';
// Dust client stage: eating held Berries. Real LMB begins a one-second timer
// rendered with the same warm-gold reload pie on the hotbar inventory icon.
// Completion consumes one physical berry item and restores five hunger AND
// five water (equally, each clamped at 100).
const { BERRY_EAT_MS, BERRY_HUNGER_RESTORE, BERRY_WATER_RESTORE } = globalThis.DustRules;
const BERRY_EAT = { active: null, durationMs: BERRY_EAT_MS, restore: BERRY_HUNGER_RESTORE, waterRestore: BERRY_WATER_RESTORE, stats: { started: 0, completed: 0, cancelled: 0, restored: 0, waterRestored: 0, lastResult: null } };
const _berryEatSnapshot = () => { const r = BERRY_EAT.active; return r ? { active: true, slot: r.slot, weapon: 'berries', startedAt: r.startedAt, elapsedMs: r.elapsedMs, remainingMs: r.remainingMs, durationMs: r.durationMs, progress: r.progress } : null; };
function clearBerryEatPie(slotIndex) {
  const slot = slotEls[slotIndex]; if (!slot) return;
  const pie = slot.querySelector('.reload-pie'); if (!pie) return;
  slot.classList.remove('reloading'); pie.style.removeProperty('--reload-gone');
  delete pie.dataset.progress; delete pie.dataset.remainingMs; delete pie.dataset.weapon;
  if (slot.dataset.reloading === 'berries') { delete slot.dataset.reloading; if ((slot.getAttribute('aria-label') || '').startsWith('Eating berries: ')) slot.removeAttribute('aria-label'); }
}
function updateBerryEatUI() {
  const r = BERRY_EAT.active; if (!r) return;
  const slot = slotEls[r.slot], pie = slot && slot.querySelector('.reload-pie'); if (!pie) return;
  slot.classList.add('reloading'); slot.dataset.reloading = 'berries';
  pie.style.setProperty('--reload-gone', (r.progress * 360).toFixed(2) + 'deg');
  pie.dataset.progress = r.progress.toFixed(5); pie.dataset.remainingMs = r.remainingMs.toFixed(2); pie.dataset.weapon = 'berries';
  slot.setAttribute('aria-label', 'Eating berries: ' + Math.round(r.progress * 100) + '% complete');
}
function tryEatBerries(slotIndex = HOTBAR_START + selected) {
  const deny = (reason) => { BERRY_EAT.stats.lastResult = { ok: false, reason, at: performance.now() }; return false; };
  if (vmId !== 'berries' || playerDead || !(health > 0)) return deny('not-held-or-dead');
  const stack = inv[slotIndex]; if (!stack || stack.id !== 'berries' || !(stack.count > 0)) return deny('no-berries');
  if (BERRY_EAT.active) return deny('already-eating');
  const now = performance.now();
  BERRY_EAT.active = { slot: slotIndex, weapon: 'berries', startedAt: now, elapsedMs: 0, remainingMs: BERRY_EAT_MS, durationMs: BERRY_EAT_MS, progress: 0 };
  BERRY_EAT.stats.started++; updateBerryEatUI(); return true;
}
function cancelBerryEating(reason = 'cancelled') {
  const r = BERRY_EAT.active; if (!r) return false;
  BERRY_EAT.active = null; clearBerryEatPie(r.slot); BERRY_EAT.stats.cancelled++; BERRY_EAT.stats.lastResult = { ok: false, reason, at: performance.now() }; return true;
}
function finishBerryEating() {
  const r = BERRY_EAT.active; if (!r) return false;
  const stack = inv[r.slot];
  if (vmId !== 'berries' || playerDead || !stack || stack.id !== 'berries' || stack.count <= 0) return cancelBerryEating('berries-gone');
  BERRY_EAT.active = null; clearBerryEatPie(r.slot);
  stack.count--; if (stack.count <= 0) inv[r.slot] = null;
  const before = hunger, beforeWater = waterLevel;
  hunger = Math.min(MAX_HUNGER, hunger + BERRY_HUNGER_RESTORE); const restored = hunger - before;
  waterLevel = Math.min(MAX_WATER, waterLevel + BERRY_WATER_RESTORE); const waterRestored = waterLevel - beforeWater;
  BERRY_EAT.stats.completed++; BERRY_EAT.stats.restored += restored; BERRY_EAT.stats.waterRestored += waterRestored;
  BERRY_EAT.stats.lastResult = { ok: true, hunger, water: waterLevel, restored, waterRestored, at: performance.now() };
  renderSlots(); if (typeof renderVitals === 'function') renderVitals();
  if (MP && !applyingRemote && MP.online) { if (typeof MP.eatBerries === 'function') MP.eatBerries(); else if (typeof MP.syncNow === 'function') MP.syncNow(); }
  if (!inv[r.slot]) selectHotbar(selected);
  return true;
}
function updateBerryEating(dt) {
  const r = BERRY_EAT.active; if (!r) return;
  const stack = inv[r.slot];
  if (vmId !== 'berries' || playerDead || !stack || stack.id !== 'berries' || stack.count <= 0) { cancelBerryEating('holstered-or-dead'); return; }
  r.elapsedMs = Math.min(r.durationMs, r.elapsedMs + Math.max(0, Number(dt) || 0) * 1000); r.remainingMs = Math.max(0, r.durationMs - r.elapsedMs); r.progress = THREE.MathUtils.clamp(r.elapsedMs / r.durationMs, 0, 1);
  if (r.remainingMs <= 1e-7) finishBerryEating(); else updateBerryEatUI();
}
const berryFoodAPI = {
  get active() { return _berryEatSnapshot(); }, get stats() { return { ...BERRY_EAT.stats }; }, get durationMs() { return BERRY_EAT.durationMs; }, get restore() { return BERRY_EAT.restore; }, get waterRestore() { return BERRY_EAT.waterRestore; },
  config: { durationMs: BERRY_EAT_MS, hungerRestore: BERRY_HUNGER_RESTORE, waterRestore: BERRY_WATER_RESTORE, click: 'LMB', consumesOnCompletion: true }, start: tryEatBerries, cancel: cancelBerryEating, tick(seconds) { updateBerryEating(seconds); return _berryEatSnapshot(); },
};
