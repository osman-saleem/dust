'use strict';
// Dust client stage: live hunger and water. Both bars drain continuously from
// 100 toward 0 on real game time: 1 point per minute while not sprinting and
// 10 per minute while genuinely sprinting. Values keep sub-tenth precision in
// state; the HUD display rounds to 0.1.
//
// Owner rule (formula/constants shared in shared/game-rules.js): once hunger OR
// water reaches 0 the player loses 1 health per second in total until death
// (both at zero is still 1 hp/s, never 2). The damage is applied through the
// normal damagePlayer(..., zeroNeedDeathCause(...)) path, so the HUD, death
// screen/message, corpse/backpack, respawn and multiplayer player:state sync
// are the ordinary ones. Health never drops below 0; a respawn restores
// 100/100/100 and clears the exposure state, so a fresh character is safe.
//
// Deterministic hooks: survivalAPI.advance(seconds, {sprinting}) integrates
// needs and exposure exactly (one coarse advance equals a trail of real
// frames); survivalAPI.setNeeds(hunger, water) sets the bars for a probe;
// survivalAPI.fall.dropFrom(height) runs the real client fall physics.
const SURVIVAL_RATES = globalThis.DustRules.SURVIVAL_RATES;
const ZERO_NEED_DRAIN_PER_SECOND = globalThis.DustRules.ZERO_NEED_DRAIN_PER_SECOND;
const zeroNeedActive = globalThis.DustRules.zeroNeedActive;
const zeroNeedDrain = globalThis.DustRules.zeroNeedDrain;
const zeroNeedExposureSeconds = globalThis.DustRules.zeroNeedExposureSeconds;
const zeroNeedDeathCause = globalThis.DustRules.zeroNeedDeathCause;
const ZERO_NEED_CONFIG = Object.freeze({
  drainPerSecond: ZERO_NEED_DRAIN_PER_SECOND,
  bothEmptyStillOnePerSecond: true,
  causes: Object.freeze(['starvation', 'dehydration', 'exposure']),
});
let survivalDisplayed = { hunger: NaN, water: NaN };
const SURVIVAL_STATS = {
  simulatedSeconds: 0, sprintingSeconds: 0, normalSeconds: 0, hungerLost: 0, waterLost: 0,
  zeroNeedSeconds: 0, zeroNeedHealthLost: 0, lastRatePerMinute: SURVIVAL_RATES.normalPerMinute, lastZeroNeedCause: null,
};
let lastZeroNeed = null; // most recent tick that applied zero-need damage

// dt is seconds of active game time; optional forcedSprint is for deterministic
// diagnostics only. The live animate loop passes real frame dt and null.
function updateSurvival(dt, forcedSprint = null) {
  if (forcedSprint === null && (!started || playerDead)) return false;
  if (playerDead) return false;
  // Invincible noclip inspection freezes hunger/water and skips exposure.
  if (typeof noclipEnabled !== 'undefined' && noclipEnabled) return false;
  const sec = Math.max(0, Number(dt) || 0);
  if (!(sec > 0)) return false;
  const sprinting = forcedSprint === null ? !!playerSprinting : !!forcedSprint;
  const rate = (sprinting ? SURVIVAL_RATES.sprintPerMinute : SURVIVAL_RATES.normalPerMinute) / 60;
  const hungerBefore = hunger, waterBefore = waterLevel;
  // Exposure begins the moment the first need reaches 0 during this span (or
  // immediately when one is already at 0). Computing it analytically keeps
  // advance(S) identical to S seconds of small frames.
  const exposure = zeroNeedExposureSeconds(hungerBefore, waterBefore, rate, sec);
  hunger = Math.max(0, hunger - rate * sec);
  waterLevel = Math.max(0, waterLevel - rate * sec);
  SURVIVAL_STATS.hungerLost += hungerBefore - hunger; SURVIVAL_STATS.waterLost += waterBefore - waterLevel;
  SURVIVAL_STATS.simulatedSeconds += sec;
  if (sprinting) SURVIVAL_STATS.sprintingSeconds += sec; else SURVIVAL_STATS.normalSeconds += sec;
  SURVIVAL_STATS.lastRatePerMinute = sprinting ? SURVIVAL_RATES.sprintPerMinute : SURVIVAL_RATES.normalPerMinute;
  const shownH = Math.round(hunger * 10) / 10, shownW = Math.round(waterLevel * 10) / 10;
  if (shownH !== survivalDisplayed.hunger || shownW !== survivalDisplayed.water) {
    survivalDisplayed.hunger = shownH; survivalDisplayed.water = shownW; renderVitals();
  }
  // Zero-need exposure: 1 hp/s total through the normal damage/death path. No
  // hit flash and no extra per-frame sync; the 20 Hz player:state stream and
  // the normal death publish (health 0) still replicate the damage.
  if (exposure > 0 && !playerDead) {
    const cause = zeroNeedDeathCause(hunger, waterLevel) || 'exposure';
    const damage = zeroNeedDrain(hunger, waterLevel, health, exposure);
    if (damage > 0) {
      const res = damagePlayer(damage, cause, { flash: false, sync: false });
      const applied = res && Number.isFinite(res.applied) ? res.applied : 0;
      if (applied > 0) {
        SURVIVAL_STATS.zeroNeedSeconds += exposure;
        SURVIVAL_STATS.zeroNeedHealthLost += applied;
        SURVIVAL_STATS.lastZeroNeedCause = cause;
        lastZeroNeed = { cause, perSecond: ZERO_NEED_DRAIN_PER_SECOND, exposureSeconds: exposure,
          healthLost: applied, health, at: Date.now() };
      }
    }
  }
  return true;
}

function survivalSnapshot() {
  return { hunger, water: waterLevel, health, maxHunger: MAX_HUNGER, maxWater: MAX_WATER,
    hungerPerMinute: SURVIVAL_RATES.normalPerMinute, sprintPerMinute: SURVIVAL_RATES.sprintPerMinute,
    sprinting: !!playerSprinting, alive: !playerDead, dead: playerDead, deathCause: deathCause || null,
    zeroNeed: { active: zeroNeedActive(hunger, waterLevel), perSecond: ZERO_NEED_DRAIN_PER_SECOND,
      bothEmptyStillOnePerSecond: true, cause: zeroNeedDeathCause(hunger, waterLevel),
      last: lastZeroNeed ? { ...lastZeroNeed } : null },
    stats: { ...SURVIVAL_STATS }, config: { ...SURVIVAL_RATES, zeroNeedDrainPerSecond: ZERO_NEED_DRAIN_PER_SECOND } };
}

// Respawn reset (called from applyRespawnLocal after vitals are restored to
// 100/100/100): clears the transient exposure diagnostics so a fresh character
// carries no zero-need state. Cumulative SURVIVAL_STATS totals stay for probes.
function resetSurvivalTransient() {
  lastZeroNeed = null;
  survivalDisplayed = { hunger: NaN, water: NaN };
}

// Fall-damage debug facade. The real state and physics live in stage 06; the
// shared formula/constants live in game-rules.js. dropFrom(height) lifts the
// live player and ticks the ordinary updatePlayer() until landing, so it tests
// the exact walk-off/jump tracking and damagePlayer('fall') path.
const fallAPI = {
  get config() { return { ...globalThis.DustRules.FALL_DAMAGE, maxDropHeightsWall: 5, wallHeight: 3 }; },
  get snapshot() { return fallSnapshot(); },
  get last() { return lastFall ? { ...lastFall } : null; },
  damageForDrop(drop) { return globalThis.DustRules.fallDamageForDrop(drop); },
  dropFrom(height, options = {}) { return simulateFallDrop(height, options); },
  reset() { resetFallTracking(); return fallSnapshot(); },
};

const survivalAPI = {
  config: { ...SURVIVAL_RATES, zeroNeedDrainPerSecond: ZERO_NEED_DRAIN_PER_SECOND },
  zeroNeedConfig: ZERO_NEED_CONFIG,
  get hunger() { return hunger; }, get water() { return waterLevel; }, get health() { return health; },
  get stats() { return { ...SURVIVAL_STATS }; }, snapshot: survivalSnapshot,
  get zeroNeed() { return survivalSnapshot().zeroNeed; },
  get lastZeroNeed() { return lastZeroNeed ? { ...lastZeroNeed } : null; },
  fall: fallAPI,
  // Debug/probe hook: set both needs (0..100) without touching health/death.
  // Real gameplay only changes them through drain and berry eating.
  setNeeds(hungerValue, waterValue) {
    const h = Number(hungerValue), w = Number(waterValue);
    if (Number.isFinite(h)) hunger = Math.max(0, Math.min(MAX_HUNGER, h));
    if (Number.isFinite(w)) waterLevel = Math.max(0, Math.min(MAX_WATER, w));
    survivalDisplayed = { hunger: NaN, water: NaN };
    renderVitals();
    return survivalSnapshot();
  },
  // Accelerate game-time depletion for deterministic checks. The real animate
  // loop calls updateSurvival(dt, null) with real frame dt every frame.
  advance(seconds, options = {}) {
    const s = Math.max(0, Number(seconds) || 0);
    if (options.sprinting) updateSurvival(s, true); else updateSurvival(s, false);
    return survivalSnapshot();
  },
  resetDisplayCache() { survivalDisplayed = { hunger: NaN, water: NaN }; },
};
