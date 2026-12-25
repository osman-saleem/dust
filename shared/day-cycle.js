// Dust shared day/night cycle clock. Classic UMD script like shared/game-rules.js:
// in the browser it installs DustDayCycle on globalThis before the stages run;
// on the server require() returns the same object. ONE source of truth for the
// cycle length, the day/night fractions and the clock advance used by both the
// authoritative Room tick and the client sky update.
//
// Mapping (unchanged from the original sky model):
//   timeOfDay 0     = sunrise   (sun on the horizon)
//   timeOfDay 0.25  = noon      (sun at zenith)
//   timeOfDay 0.5   = sunset    (sun on the horizon)
//   timeOfDay 0.75  = midnight  (sun at nadir)
// The sun height is sin(2 * PI * timeOfDay), so LIGHT is the first half of the
// cycle (t in [0, 0.5)) and DARK is the second half (t in [0.5, 1)).
//
// Wall-clock durations: daytime is 45 minutes and nighttime is 15 minutes in a
// 60-minute (3600 s) full cycle. Because the landmarks above stay fixed, the
// clock advances at two rates instead of one uniform rate:
//   * light half  [0, 0.5):  0.5 phase / 2700 s = 1/5400 per second
//   * dark half   [0.5, 1):  0.5 phase /  900 s = 1/1800 per second
// So a full 0 -> 1 loop takes 2700 + 900 = 3600 s, of which 2700 s (75%) the
// sun is above the horizon and 900 s (25%) it is below. Noon is the middle of
// the 45-minute day and midnight the middle of the 15-minute night, so `/day`
// (timeOfDay 0.25) and `/night` (timeOfDay 0.75) keep their exact meaning.
(function installDustDayCycle(root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.DustDayCycle = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildDustDayCycle() {
  'use strict';
  const DAY_LENGTH = 3600;           // seconds per full cycle (60 min)
  const DAY_FRACTION = 0.75;         // 45 min of light
  const NIGHT_FRACTION = 0.25;       // 15 min of dark
  const DAYTIME_SECONDS = DAY_LENGTH * DAY_FRACTION;   // 2700 s
  const NIGHTTIME_SECONDS = DAY_LENGTH * NIGHT_FRACTION; // 900 s
  // Landmarks in timeOfDay phase units.
  const SUNRISE = 0;
  const NOON = 0.25;
  const SUNSET = 0.5;
  const MIDNIGHT = 0.75;
  // Light is t in [0, 0.5): sunrise inclusive, sunset exclusive (at sunset the
  // sun is exactly on the horizon and the dark half begins).
  const LIGHT_START = 0;
  const LIGHT_END = 0.5;
  const DAY_RATE = (LIGHT_END - LIGHT_START) / DAYTIME_SECONDS;       // 1/5400 per s
  const NIGHT_RATE = (1 - LIGHT_END) / NIGHTTIME_SECONDS;             // 1/1800 per s
  const DAY_PHASE = LIGHT_END - LIGHT_START;                          // 0.5
  const NIGHT_PHASE = 1 - LIGHT_END;                                  // 0.5

  function wrapTime(t) {
    const n = Number(t);
    return Number.isFinite(n) ? ((n % 1) + 1) % 1 : 0;
  }
  // Sun elevation for a phase value: +1 zenith (noon), -1 nadir (midnight).
  function sunElevation(timeOfDay) {
    return Math.sin(wrapTime(timeOfDay) * Math.PI * 2);
  }
  // True while the sun is above the horizon: timeOfDay in [0, 0.5).
  function isDaytime(timeOfDay) {
    const t = wrapTime(timeOfDay);
    return t >= LIGHT_START && t < LIGHT_END;
  }
  // Phase units advanced per real second at this time of day.
  function clockRate(timeOfDay) {
    return isDaytime(timeOfDay) ? DAY_RATE : NIGHT_RATE;
  }
  // Advance the phase by dt real seconds, integrating the two rates exactly so
  // the crossing of sunrise/sunset is continuous and large dt values (tests,
  // throttled tabs) land on the mathematically correct phase. Returns [0, 1).
  function advanceTimeOfDay(timeOfDay, dtSeconds) {
    let t = wrapTime(timeOfDay);
    let dt = Number(dtSeconds);
    if (!Number.isFinite(dt) || dt <= 0) return t;
    // Bound the loop: 3600 s is a full cycle, so this is only exercised by huge
    // inputs and keeps the function total for any finite dt.
    if (dt > DAY_LENGTH * 2) dt %= DAY_LENGTH;
    while (dt > 1e-12) {
      if (t < LIGHT_END) {
        const remaining = (LIGHT_END - t) / DAY_RATE;
        if (dt < remaining) { t += dt * DAY_RATE; dt = 0; }
        else { t = LIGHT_END; dt -= remaining; }
      } else {
        const remaining = (1 - t) / NIGHT_RATE;
        if (dt < remaining) { t += dt * NIGHT_RATE; dt = 0; }
        else { t = 0; dt -= remaining; }
      }
    }
    return wrapTime(t);
  }
  // Real seconds the current half lasts in total and how much is left from t.
  function phaseRemainingSeconds(timeOfDay) {
    const t = wrapTime(timeOfDay);
    if (t < LIGHT_END) return { light: true, remaining: (LIGHT_END - t) / DAY_RATE, total: DAYTIME_SECONDS };
    return { light: false, remaining: (1 - t) / NIGHT_RATE, total: NIGHTTIME_SECONDS };
  }

  return Object.freeze({
    DAY_LENGTH, DAY_FRACTION, NIGHT_FRACTION, DAYTIME_SECONDS, NIGHTTIME_SECONDS,
    SUNRISE, NOON, SUNSET, MIDNIGHT, LIGHT_START, LIGHT_END, DAY_RATE, NIGHT_RATE,
    DAY_PHASE, NIGHT_PHASE,
    wrapTime, sunElevation, isDaytime, clockRate, advanceTimeOfDay, phaseRemainingSeconds,
  });
});
