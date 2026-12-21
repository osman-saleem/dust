'use strict';
// Dust client stage: live hunger and water. Both bars drain continuously from
// 100 toward 0 on real game time: 1 point per minute while not sprinting and
// 10 per minute while genuinely sprinting. Values keep sub-tenth precision in
// state; the HUD display rounds to 0.1. No starvation damage is invented here.
const SURVIVAL_RATES = globalThis.DustRules.SURVIVAL_RATES;
let survivalDisplayed = { hunger: NaN, water: NaN };
const SURVIVAL_STATS = { simulatedSeconds: 0, sprintingSeconds: 0, normalSeconds: 0, hungerLost: 0, waterLost: 0, lastRatePerMinute: SURVIVAL_RATES.normalPerMinute };

// dt is seconds of active game time; optional forcedSprint is for deterministic
// diagnostics only. The live animate loop passes real frame dt and null.
function updateSurvival(dt, forcedSprint = null) {
  if (forcedSprint === null && (!started || playerDead)) return false;
  if (playerDead) return false;
  const sec = Math.max(0, Number(dt) || 0);
  if (!(sec > 0)) return false;
  const sprinting = forcedSprint === null ? !!playerSprinting : !!forcedSprint;
  const rate = (sprinting ? SURVIVAL_RATES.sprintPerMinute : SURVIVAL_RATES.normalPerMinute) / 60;
  const hungerBefore = hunger, waterBefore = waterLevel;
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
  return true;
}

function survivalSnapshot() {
  return { hunger, water: waterLevel, maxHunger: MAX_HUNGER, maxWater: MAX_WATER,
    hungerPerMinute: SURVIVAL_RATES.normalPerMinute, sprintPerMinute: SURVIVAL_RATES.sprintPerMinute,
    sprinting: !!playerSprinting, alive: !playerDead, stats: { ...SURVIVAL_STATS }, config: { ...SURVIVAL_RATES } };
}
const survivalAPI = {
  config: SURVIVAL_RATES,
  get hunger() { return hunger; }, get water() { return waterLevel; },
  get stats() { return { ...SURVIVAL_STATS }; }, snapshot: survivalSnapshot,
  // Accelerate game-time depletion for deterministic checks. The real animate
  // loop calls updateSurvival(dt, null) with real frame dt every frame.
  advance(seconds, options = {}) {
    const s = Math.max(0, Number(seconds) || 0);
    if (options.sprinting) updateSurvival(s, true); else updateSurvival(s, false);
    return survivalSnapshot();
  },
  resetDisplayCache() { survivalDisplayed = { hunger: NaN, water: NaN }; },
};
