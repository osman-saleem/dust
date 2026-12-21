'use strict';
// Dust client stage: held medical supplies. A Bandage is applied with LMB for
// three seconds of game time; only completion consumes one real inventory item
// and restores five health. The hotbar icon shows the same radial reload pie
// used for firearms, driven by the bandage's own timer and independent state.
const { BANDAGE_APPLY_MS, BANDAGE_HEAL } = globalThis.DustRules;
const BANDAGE = {
  durationMs: BANDAGE_APPLY_MS, heal: BANDAGE_HEAL, active: null,
  stats: { started: 0, completed: 0, cancelled: 0, denied: 0, restored: 0, lastApplication: null, lastResult: null },
};

function bandageSnapshot() {
  const r = BANDAGE.active;
  return r ? { active: true, slot: r.slot, weapon: 'bandage', startedAt: r.startedAt,
    elapsedMs: r.elapsedMs, remainingMs: r.remainingMs, durationMs: r.durationMs, progress: r.progress } : null;
}

function clearBandagePie(slotIndex) {
  const slot = slotEls[slotIndex]; if (!slot) return;
  const pie = slot.querySelector('.reload-pie'); if (!pie) return;
  slot.classList.remove('reloading');
  pie.style.removeProperty('--reload-gone');
  delete pie.dataset.progress; delete pie.dataset.remainingMs; delete pie.dataset.weapon;
  if (slot.dataset.reloading === 'bandage') {
    delete slot.dataset.reloading;
    if ((slot.getAttribute('aria-label') || '').startsWith('Applying bandage: ')) slot.removeAttribute('aria-label');
  }
}

function updateBandageUI() {
  const r = BANDAGE.active;
  if (!r) return;
  const slot = slotEls[r.slot]; if (!slot) return;
  const pie = slot.querySelector('.reload-pie'); if (!pie) return;
  // Reuse the reload pie's warm gold ring/transparent clockwise sweep and live
  // dataset. Only the slot of the currently held bandage receives the overlay.
  slot.classList.add('reloading');
  slot.dataset.reloading = 'bandage';
  pie.style.setProperty('--reload-gone', (r.progress * 360).toFixed(2) + 'deg');
  pie.dataset.progress = r.progress.toFixed(5);
  pie.dataset.remainingMs = r.remainingMs.toFixed(2);
  pie.dataset.weapon = 'bandage';
  slot.setAttribute('aria-label', 'Applying bandage: ' + Math.round(r.progress * 100) + '% complete');
}

// LMB while holding a Bandage. A second click cannot restart or stack it.
function tryApplyBandage(slotIndex = HOTBAR_START + selected) {
  const deny = (reason) => { BANDAGE.stats.denied++; BANDAGE.stats.lastResult = { ok: false, reason, at: performance.now() }; return false; };
  if (vmId !== 'bandage' || playerDead || !(health > 0)) return deny('not-held-or-dead');
  const stack = inv[slotIndex];
  if (!stack || stack.id !== 'bandage' || !(stack.count > 0)) return deny('no-bandage');
  if (health >= MAX_HEALTH) return deny('full-health');
  if (BANDAGE.active) return deny('already-applying');
  const now = performance.now();
  BANDAGE.active = { slot: slotIndex, weapon: 'bandage', startedAt: now,
    elapsedMs: 0, remainingMs: BANDAGE_APPLY_MS, durationMs: BANDAGE_APPLY_MS, progress: 0 };
  BANDAGE.stats.started++;
  if (MP && !applyingRemote) MP.startBandage(BANDAGE_APPLY_MS);
  updateBandageUI();
  return true;
}

function cancelBandage(reason = 'cancelled') {
  const r = BANDAGE.active; if (!r) return false;
  BANDAGE.active = null;
  clearBandagePie(r.slot);
  BANDAGE.stats.cancelled++;
  BANDAGE.stats.lastResult = { ok: false, reason, at: performance.now() };
  if (MP && !applyingRemote && MP.online) MP.cancelBandage();
  return true;
}

function finishBandage() {
  const r = BANDAGE.active; if (!r) return false;
  // Re-check the physical stack at completion. If it was thrown, moved, or
  // replaced, the application is cancelled with no heal and no consumption.
  const stack = inv[r.slot];
  if (vmId !== 'bandage' || playerDead || !stack || stack.id !== 'bandage' || stack.count <= 0) {
    return cancelBandage('bandage-gone');
  }
  BANDAGE.active = null;
  clearBandagePie(r.slot);
  stack.count--;
  if (stack.count <= 0) inv[r.slot] = null;
  const before = health;
  health = Math.min(MAX_HEALTH, health + BANDAGE_HEAL);
  const restored = health - before;
  BANDAGE.stats.completed++; BANDAGE.stats.restored += restored;
  BANDAGE.stats.lastApplication = { startedAt: r.startedAt, completedAt: performance.now(), durationMs: r.durationMs, restored, health };
  BANDAGE.stats.lastResult = { ok: true, health, restored };
  renderSlots(); renderVitals();
  // Server-authoritative multiplayer completion consumes the matching profile
  // bandage and broadcasts the new health. Offline already applied it above.
  if (MP && !applyingRemote && MP.online) MP.finishBandage();
  // Emptying the selected hotbar stack holsters it; a remaining stack stays in
  // hand and can be used deliberately again (when not already at full health).
  if (!inv[r.slot]) selectHotbar(selected);
  return true;
}

function updateBandage(dt) {
  const r = BANDAGE.active; if (!r) return;
  const stack = inv[r.slot];
  if (vmId !== 'bandage' || playerDead || !stack || stack.id !== 'bandage' || stack.count <= 0) {
    cancelBandage('holstered-or-dead'); return;
  }
  const step = Math.max(0, Number(dt) || 0) * 1000;
  r.elapsedMs = Math.min(r.durationMs, r.elapsedMs + step);
  r.remainingMs = Math.max(0, r.durationMs - r.elapsedMs);
  r.progress = THREE.MathUtils.clamp(r.elapsedMs / r.durationMs, 0, 1);
  if (r.remainingMs <= 1e-7) finishBandage(); else updateBandageUI();
}

const bandageAPI = {
  get active() { return bandageSnapshot(); },
  get stats() { return { ...BANDAGE.stats }; },
  get durationMs() { return BANDAGE.durationMs; },
  get heal() { return BANDAGE.heal; },
  config: { durationMs: BANDAGE_APPLY_MS, heal: BANDAGE_HEAL, click: 'LMB', consumesOnCompletion: true },
  start: tryApplyBandage, cancel: cancelBandage, tick(seconds) { updateBandage(seconds); return bandageSnapshot(); },
};
