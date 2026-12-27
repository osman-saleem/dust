'use strict';
// Hunger-gated sprinting for server-owned bot bodies, in one place.
//
// Owner rule: "let the bots sprint. make them sprint when above 20% hunger".
// Player semantics this reuses (shared/game-rules.js):
//   - sprint speed is the walking pace times SPRINT_SPEED_MULTIPLIER (1.6x,
//     the client's RUN_SPEED = WALK_SPEED * 1.6; 3.64 -> 5.824 m/s for a human);
//   - there is no stamina pool and no extra sprint cost: the only cost is the
//     existing SURVIVAL_RATES sprint drain of hunger and water (10/min instead
//     of 1/min) while the replicated `sprinting` flag is on;
//   - sprinting itself never deals damage. Owner revamp 2026-12-25: bots no
//     longer take zero-need health damage at all (they keep hunger/water drain
//     and eat/forage behaviour; low needs never pause a work order). The
//     shared zeroNeedDrain rule still applies to human player bodies via the
//     client; it is no longer applied to NPC bots.
// Bots apply this at the moment a movement controller advances the body: the
// controller's configured `speed` stays its base walking pace, and each tick
// the effective pace and `player.sprinting` flag are derived from real hunger.
// That makes the rule authoritative (server tick owns position) and live: a
// trip that drains hunger down to 20 slows to a walk on the spot.
const rules = require('../shared/game-rules');

// A living bot may sprint only while its hunger is strictly above 20%.
function canSprint(player) {
  return !!player && player.alive !== false && Number(player.health) > 0 && rules.canSprint(player.hunger);
}

// Effective per-tick speed for a controller's base pace and this bot's real
// hunger. Returns 0 for a stopped/invalid pace so hunger alone never moves a
// stationary controller.
function moveSpeed(baseSpeed, player) {
  const base = Number(baseSpeed);
  if (!Number.isFinite(base) || base <= 0) return { speed: 0, sprinting: false };
  if (!canSprint(player)) return { speed: base, sprinting: false };
  // rules.sprintSpeed owns the 1.6x multiplier (one source of truth).
  return { speed: rules.sprintSpeed(base, player.hunger), sprinting: true };
}

module.exports = { canSprint, moveSpeed };
