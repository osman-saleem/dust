'use strict';
// Deterministic probe for the 45-minute day / 15-minute night cycle (item 3).
// Run from the repository root:  node dbg/day_cycle_unit.js
//
// Checks the ONE shared clock source (shared/day-cycle.js) used by the browser
// sky update and the authoritative Room tick: 60-minute full cycle, 45 min
// light + 15 min dark, unchanged 0/0.25/0.5/0.75 landmarks, piecewise rates,
// exact boundary integration, /day + /night semantics, persistence and the
// client/server wiring.
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const dayCycle = require('../shared/day-cycle');
const config = require('../server/config');
const { Room } = require('../server/room');
const { handleChatCommand, DAY_COMMAND_TIME, NIGHT_COMMAND_TIME } = require('../server/commands');

const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 1200); } catch (e) { return String(detail); } })() : ''));
}
const near = (a, b, eps) => typeof a === 'number' && Number.isFinite(a) && Math.abs(a - b) <= eps;

(async () => {
  // ---- constants / one source of truth ----
  check('shared clock is a 60-minute cycle: 3600 s, 45 min light (0.75) + 15 min dark (0.25)',
    dayCycle.DAY_LENGTH === 3600 && config.DAY_LENGTH === 3600 && dayCycle.DAY_FRACTION === 0.75 && dayCycle.NIGHT_FRACTION === 0.25 &&
    dayCycle.DAYTIME_SECONDS === 2700 && dayCycle.NIGHTTIME_SECONDS === 900 &&
    dayCycle.DAYTIME_SECONDS + dayCycle.NIGHTTIME_SECONDS === 3600 &&
    near(dayCycle.DAY_RATE, 1 / 5400, 1e-15) && near(dayCycle.NIGHT_RATE, 1 / 1800, 1e-15),
    { DAY_LENGTH: dayCycle.DAY_LENGTH, configDAY_LENGTH: config.DAY_LENGTH, day: dayCycle.DAYTIME_SECONDS, night: dayCycle.NIGHTTIME_SECONDS, dayRate: dayCycle.DAY_RATE, nightRate: dayCycle.NIGHT_RATE });

  check('landmarks are unchanged: sunrise 0, noon 0.25, sunset 0.5, midnight 0.75 with sun elevation +1 at noon and -1 at midnight',
    dayCycle.SUNRISE === 0 && dayCycle.NOON === 0.25 && dayCycle.SUNSET === 0.5 && dayCycle.MIDNIGHT === 0.75 &&
    near(dayCycle.sunElevation(0), 0, 1e-12) && near(dayCycle.sunElevation(0.25), 1, 1e-12) &&
    near(dayCycle.sunElevation(0.5), 0, 1e-12) && near(dayCycle.sunElevation(0.75), -1, 1e-12),
    { sunrise: dayCycle.sunElevation(0), noon: dayCycle.sunElevation(0.25), sunset: dayCycle.sunElevation(0.5), midnight: dayCycle.sunElevation(0.75) });

  // ---- day boundary: light = [0, 0.5), dark = [0.5, 1) ----
  const boundary = [0, 0.0001, 0.2499, 0.25, 0.4999, 0.5, 0.5001, 0.75, 0.9999, 1, 0.5 + 1, 1.25, -0.25, -0.5];
  const dayFlags = boundary.map((t) => dayCycle.isDaytime(t));
  check('isDaytime is true exactly for timeOfDay in [0, 0.5) and false for [0.5, 1) (wrap-around and midnight included)',
    JSON.stringify(dayFlags) === JSON.stringify([true, true, true, true, true, false, false, false, false, true, false, true, false, false]),
    { boundary, dayFlags });

  // ---- rates ----
  check('clock advances at 1/5400 per second during the day (0.5 phase in 2700 s) and 1/1800 per second at night (0.5 phase in 900 s)',
    near(dayCycle.clockRate(0.25), 1 / 5400, 1e-15) && near(dayCycle.clockRate(0.0), 1 / 5400, 1e-15) && near(dayCycle.clockRate(0.4999), 1 / 5400, 1e-15) &&
    near(dayCycle.clockRate(0.5), 1 / 1800, 1e-15) && near(dayCycle.clockRate(0.75), 1 / 1800, 1e-15) && near(dayCycle.clockRate(0.9999), 1 / 1800, 1e-15) &&
    near(0.5 / 2700, 1 / 5400, 1e-15) && near(0.5 / 900, 1 / 1800, 1e-15),
    { day: dayCycle.clockRate(0.25), night: dayCycle.clockRate(0.75) });

  // ---- exact integration of the full cycle & both halves ----
  const noon = dayCycle.advanceTimeOfDay(0, 2700);
  const afterSunset = dayCycle.advanceTimeOfDay(0.5, 900);
  const midnight = dayCycle.advanceTimeOfDay(0.5, 450);
  const full = dayCycle.advanceTimeOfDay(0.25, 3600);
  check('advancing 2700 s from sunrise lands on sunset (0.5), 900 s more wraps to sunrise; midnight is 450 s after sunset; 3600 s from noon returns to noon',
    near(noon, 0.5, 1e-9) && (afterSunset === 0 || near(afterSunset, 1, 1e-9)) && near(midnight, 0.75, 1e-9) && near(full, 0.25, 1e-9),
    { noon, afterSunset, midnight, full });

  // Continuity across sunset: 100 s starting at 0.49 spends 54 s in daylight
  // (0.01 phase) and 46 s in the dark (46/1800 phase).
  const acrossSunset = dayCycle.advanceTimeOfDay(0.49, 100);
  const expectedAcrossSunset = 0.5 + 46 / 1800;
  // Across sunrise: 40 s starting at 0.99 spends 18 s in the night (0.01
  // phase) and 22 s in the light (22/5400 phase).
  const acrossSunrise = dayCycle.advanceTimeOfDay(0.99, 40);
  const expectedAcrossSunrise = 22 / 5400;
  // Mid-night from midnight: 120 s at the night rate.
  const fromMidnight = dayCycle.advanceTimeOfDay(0.75, 120);
  check('piecewise advance integrates exactly across sunset and sunrise (sunset: 54 s light + 46 s dark; sunrise: 18 s dark + 22 s light) and through midnight',
    near(acrossSunset, expectedAcrossSunset, 1e-9) && near(acrossSunrise, expectedAcrossSunrise, 1e-9) && near(fromMidnight, 0.75 + 120 / 1800, 1e-9),
    { acrossSunset, expectedAcrossSunset, acrossSunrise, expectedAcrossSunrise, fromMidnight });

  // Simulate a full wall-clock cycle at 0.1 s steps from sunrise: count light
  // vs dark seconds. 2700 s light + 900 s dark, full phase returns to 0.
  let t = 0, lightSec = 0, darkSec = 0;
  const STEP = 0.1, steps = Math.round(3600 / STEP);
  for (let i = 0; i < steps; i++) { if (dayCycle.isDaytime(t)) lightSec += STEP; else darkSec += STEP; t = dayCycle.advanceTimeOfDay(t, STEP); }
  check('a full simulated 3600 s cycle spends 45 min (2700 s) in daylight and 15 min (900 s) in the dark and wraps back to sunrise',
    near(lightSec, 2700, 0.25) && near(darkSec, 900, 0.25) && (near(t, 0, 1e-6) || near(t, 1, 1e-6)),
    { lightSec: +lightSec.toFixed(2), darkSec: +darkSec.toFixed(2), end: t });

  // Multiple consecutive full cycles with irregular dt (frame-like jitter)
  // remain exactly 3600 s per cycle on average and never drift.
  let u = 0.30, elapsed = 0;
  const pattern = [0.016, 0.05, 0.033, 0.1, 0.0, 0.25];
  let k = 0;
  while (elapsed < 3600 * 3 - 1e-9) {
    const dt = Math.min(pattern[k++ % pattern.length], 3600 * 3 - elapsed);
    u = dayCycle.advanceTimeOfDay(u, dt); elapsed += dt;
  }
  check('three full cycles of irregular frame-like dt return to the same phase with no drift (60-minute cycle)',
    near(u, 0.30, 1e-6), { u, elapsed });
  check('advanceTimeOfDay is total for zero/negative/NaN dt and wraps out-of-range phases',
    near(dayCycle.advanceTimeOfDay(0.4, 0), 0.4, 1e-12) && near(dayCycle.advanceTimeOfDay(0.4, -5), 0.4, 1e-12) &&
    near(dayCycle.advanceTimeOfDay(0.4, NaN), 0.4, 1e-12) && near(dayCycle.advanceTimeOfDay(1.25, 0), 0.25, 1e-12) &&
    near(dayCycle.advanceTimeOfDay(-0.75, 0), 0.25, 1e-12) && near(dayCycle.advanceTimeOfDay(0.25, 3600 * 2 + 2700), 1 / 12, 1e-9) &&
    near(dayCycle.advanceTimeOfDay(0.25, 3600 * 2 + 1350), 0.5, 1e-9),
    { twoCyclesPlus2700FromNoon: dayCycle.advanceTimeOfDay(0.25, 3600 * 2 + 2700), twoCyclesPlus1350FromNoon: dayCycle.advanceTimeOfDay(0.25, 3600 * 2 + 1350) });

  // ---- server: /day, /night, Room tick, persistence ----
  const room = new Room('daycycle_unit_' + Date.now()); clearInterval(room.timer);
  const c = { id: 'pdaycycle0001', name: 'Clock Admin', color: '#9dd8ff', remoteAddress: '127.0.0.1', guestId: 'pdaycycle0001', guestName: 'Clock Admin', guestColor: '#9dd8ff', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  room.join(c); c.sent.length = 0;
  const night = handleChatCommand(room, c, '/night', {});
  const nightMsg = c.sent.find((m) => m.t === 'chat');
  c.sent.length = 0;
  const day = handleChatCommand(room, c, '/day', {});
  const dayMsg = c.sent.find((m) => m.t === 'chat');
  check('/day sets noon 0.25 and /night sets midnight 0.75 (the midpoints of the 45-min day and 15-min night), broadcast and message state the 45/15 minute halves',
    DAY_COMMAND_TIME === 0.25 && NIGHT_COMMAND_TIME === 0.75 && night.ok && night.timeOfDay === 0.75 && day.ok && day.timeOfDay === 0.25 &&
    /45 minutes/.test(dayMsg && dayMsg.text || '') && /15 minutes/.test(nightMsg && nightMsg.text || '') && /day/i.test(dayMsg.text) && /night/i.test(nightMsg.text),
    { night: nightMsg && nightMsg.text, day: dayMsg && dayMsg.text });
  const help = handleChatCommand(room, c, '/help', {});
  check('/help documents the 45-minute light half and 15-minute dark half for /day and /night',
    help.ok && /45-minute light half/.test(help.message) && /15-minute dark half/.test(help.message) && /\/day\b/.test(help.message) && /\/night\b/.test(help.message));

  // Room.tick(): one real second from noon advances 1/5400; one second from
  // midnight advances 1/1800 (authoritative Room clock uses the shared advance).
  const nowReal = Date.now();
  room.world.timeOfDay = 0.25; room.lastTick = nowReal - 1000; room.lastClockSent = nowReal + 1e9;
  const origNow = Date.now; Date.now = () => nowReal;
  room.tick();
  const dayDelta = room.world.timeOfDay - 0.25;
  room.world.timeOfDay = 0.75; room.lastTick = nowReal - 1000;
  room.tick();
  const nightDelta = room.world.timeOfDay - 0.75;
  Date.now = origNow;
  check('Room.tick advances the authoritative clock at the shared rates: ~1/5400 per second from noon, ~1/1800 per second from midnight',
    near(dayDelta, 1 / 5400, 1e-6) && near(nightDelta, 1 / 1800, 1e-6),
    { dayDelta: +dayDelta.toFixed(8), expectedDay: +(1 / 5400).toFixed(8), nightDelta: +nightDelta.toFixed(8), expectedNight: +(1 / 1800).toFixed(8) });

  // Persistence: export/restore keeps the phase and resumes at the same rate.
  room.world.timeOfDay = 0.6; room.changed = () => {};
  const saved = JSON.parse(JSON.stringify(room.exportState()));
  const restored = new Room('daycycle_restore_' + Date.now()); clearInterval(restored.timer);
  restored.restoreState(saved);
  restored.lastTick = nowReal - 1000; Date.now = () => nowReal; restored.tick(); Date.now = origNow;
  check('clock phase persists through export/restore and the restored room resumes the dark-half rate (1/1800 per second)',
    saved.clock && saved.clock.timeOfDay === 0.6 && near(restored.world.timeOfDay, 0.6 + 1 / 1800, 1e-6),
    { saved: saved.clock, restored: restored.world.timeOfDay });
  clearInterval(restored.timer);

  // ---- client/server wiring (static, deterministic) ----
  const boot = fs.readFileSync(path.join(ROOT, 'client/boot.js'), 'utf8');
  const sky = fs.readFileSync(path.join(ROOT, 'client/stages/02-world-scene.js'), 'utf8');
  const roomSrc = fs.readFileSync(path.join(ROOT, 'server/room.js'), 'utf8');
  const cfgSrc = fs.readFileSync(path.join(ROOT, 'server/config.js'), 'utf8');
  const bootIdxDay = boot.indexOf("'../shared/day-cycle.js'");
  check('client boot manifest loads shared/day-cycle.js before the sky stage; the client sky advance and the server Room tick both call the shared advanceTimeOfDay; config reads DAY_LENGTH from the shared module',
    bootIdxDay > 0 && bootIdxDay < boot.indexOf("./stages/02-world-scene.js") &&
    /DAY_CYCLE\.advanceTimeOfDay\(timeOfDay, dt\)/.test(sky) && /advanceTimeOfDay\(this\.world\.timeOfDay, dt\)/.test(roomSrc) &&
    /const DAY_LENGTH = sharedDayCycle\.DAY_LENGTH/.test(cfgSrc) && !/const DAY_LENGTH = 600/.test(sky) && !/const DAY_LENGTH = 600/.test(cfgSrc) &&
    /const DAY_LENGTH = DAY_CYCLE \? DAY_CYCLE\.DAY_LENGTH : 3600/.test(sky),
    { bootIdxDay, skyDayLengthLine: (sky.match(/const DAY_LENGTH = [^\n]+/) || [''])[0] });
  // The old uniform 600 s cycle is gone from both clock sites.
  check('no clock site still uses the old 600 s cycle constants',
    !/DAY_LENGTH\s*=\s*600\b/.test(cfgSrc) && !/DAY_LENGTH\s*=\s*600\b/.test(sky) && !/dt\s*\/\s*600\b/.test(roomSrc) && !/dt\s*\/\s*600\b/.test(sky) &&
    !/5 min day \+ 5 min night/.test(sky));

  clearInterval(room.timer);
  const passed = checks.filter(Boolean).length;
  console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1;
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
