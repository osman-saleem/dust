'use strict';
// Server-authoritative projectile collision: standing player volumes, swept segments, quaternion helpers.
const { ARROW_SPEED, ARROW_GRAVITY, ARROW_LEN, ARROW_EMBED, ARROW_MAX_AGE, ARROW_STEP_METERS, ARROW_EYE_HEIGHT, ARROW_DAMAGE_BODY, ARROW_DAMAGE_HEADSHOT } = require('./config');

function unitVec3(v, fallback = [0, 0, -1]) {
  const len = Math.hypot(v[0], v[1], v[2]);
  return Number.isFinite(len) && len > 1e-9 ? v.map((n) => n / len) : fallback.slice();
}

// Quaternion for rotating the arrow's local +Z axis onto its flight vector.
function quatFromZTo(d) {
  const dot = d[2];
  if (dot < -0.999999) return [0, 1, 0, 0];
  const q = [-d[1], d[0], 0, 1 + dot];
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  return q.map((n) => n / len);
}

// Rotate v by the inverse of a rotation about +Y, then multiply quaternions
// (a*b) for converting a world arrow into the victim's feet/body-yaw frame.
function rotateY(v, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}
function quatMul(a, b) {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

// The server's own standing player volume: legs/hips/torso/arms form a broad
// lower cylinder, the exposed neck is narrow, and the blocky head is a
// separate narrower cylinder above it. A hit in the upper cylinder only is a
// headshot; there is no client-supplied zone or target in this calculation.
function arrowPlayerZone(player, x, y, z) {
  if (!player) return null;
  const rel = y - player.y;
  if (rel < -0.04 || rel > 2.06) return null;
  const rho = Math.hypot(x - player.x, z - player.z);
  if (rel >= 1.60) return rho <= 0.315 ? 'headshot' : null;
  if (rel >= 1.46) return rho <= 0.215 ? 'body' : null;
  return rho <= 0.43 ? 'body' : null;
}

function sweepArrowAgainstPlayers(world, arrow, x, y, z) {
  let best = null;
  for (const p of world.players.values()) {
    if (!p || p.id === arrow.owner || !p.ready || !p.alive || !(p.health > 0)) continue;
    const zone = arrowPlayerZone(p, x, y, z);
    if (!zone) continue;
    const d2 = (x - p.x) ** 2 + (y - p.y) ** 2 + (z - p.z) ** 2;
    if (!best || d2 < best.d2) best = { target: p, zone, d2 };
  }
  return best;
}

// Advance one server-owned arrow ballistically for `seconds`, sweeping in
// short segments so a 138 m/s shot cannot tunnel through a head or torso.
// Returns the first player contact (nearest endpoint) or null. Terrain/world
// contacts are reported later by the owning client as `arrow:stick`; those
// are deferred until after this authoritative player sweep on the same tick.
function simulateArrowOnServer(world, a, seconds) {
  if (!(seconds > 0)) return null;
  const speed = Math.hypot(a.vel[0], a.vel[1], a.vel[2]);
  const steps = Math.max(1, Math.ceil((speed * seconds) / ARROW_STEP_METERS));
  const h = seconds / steps;
  for (let i = 0; i < steps; i++) {
    a.vel[1] -= ARROW_GRAVITY * h;
    const nx = a.tip[0] + a.vel[0] * h;
    const ny = a.tip[1] + a.vel[1] * h;
    const nz = a.tip[2] + a.vel[2] * h;
    const contact = sweepArrowAgainstPlayers(world, a, nx, ny, nz);
    a.dir = unitVec3(a.vel, a.dir);
    if (contact) return { ...contact, point: [nx, ny, nz], dir: a.dir.slice() };
    a.tip = [nx, ny, nz];
    a.age += h;
    if (a.tip[1] < -200) break;
  }
  return null;
}

module.exports = { unitVec3, quatFromZTo, rotateY, quatMul, arrowPlayerZone, sweepArrowAgainstPlayers, simulateArrowOnServer };
