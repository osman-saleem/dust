'use strict';
// Opt-in development launcher for seeing Phase 1 bots in the normal game.
// `node server.js --demo-bots` installs this hook on each fresh room. The first
// living human to send authoritative player state seeds two scripted bots in
// front of that player. They use only the ordinary AgentRuntime/spawn API and
// are real persistent bots from then on. Demo controllers walk/stand only;
// they do not decide to shoot.

// The client's deterministic island spawn and the ground heights along the
// gentle slope directly ahead of it. These are sampleTerrain() values at the
// fixed line z=115.06 (x decreasing toward the player at x=210.62).
const SPAWN = Object.freeze({ x: 210.61981485368946, y: 96.45082128691251, z: 115.06212926500872 });

const SPAWN_DEMO = Object.freeze([
  {
    id: 'demo-blue-scout', name: 'Blue Scout', teamId: 'blue',
    // Walk back and forth on the slope, 3 m to 6 m ahead of a fresh player.
    position: [216.62, 95.55, 115.06],
    loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }, { id: 'rifle_bullets', count: 24 }] },
    route: { points: [[216.62, 95.55, 115.06], [213.62, 96.0, 115.06]], loop: true, speed: 1.15 },
  },
  {
    id: 'demo-red-runner', name: 'Red Runner', teamId: 'red',
    // A slower second patrol off to the right shows another team and held tool.
    position: [219.5, 94.5, 118.0],
    loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] },
    route: { points: [[219.5, 94.5, 118.0], [216.5, 94.95, 118.0]], loop: true, speed: 0.9 },
  },
]);

function nearDefaultSpawn(player) {
  return Math.hypot(player.x - SPAWN.x, player.z - SPAWN.z) < 2.5 && Math.abs(player.y - SPAWN.y) < 1.2;
}

// Fallback for a first player somewhere other than the default spawn. There
// is no server terrain sampler in Phase 1, so this places both routes at the
// player's foot elevation along their facing direction; it is intended for
// relatively level ground. Returns detached public bot records.
function fallbackDemoDefinitions(player) {
  const yaw = Number.isFinite(Number(player.yaw)) ? Number(player.yaw) : 0;
  const y = Number(player.y) || 0;
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);
  const at = (forward, right) => [
    Math.round((player.x + fx * forward + rx * right) * 1000) / 1000,
    y,
    Math.round((player.z + fz * forward + rz * right) * 1000) / 1000,
  ];
  const blueStart = at(6, -0.9), blueEnd = at(3, -0.9);
  const redStart = at(7.5, 1.5), redEnd = at(4.5, 1.5);
  return [
    { id: 'demo-blue-scout', name: 'Blue Scout', teamId: 'blue', position: blueStart,
      loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }, { id: 'rifle_bullets', count: 24 }] },
      route: { points: [blueStart, blueEnd], loop: true, speed: 1.15 } },
    { id: 'demo-red-runner', name: 'Red Runner', teamId: 'red', position: redStart,
      loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] },
      route: { points: [redStart, redEnd], loop: true, speed: 0.9 } },
  ];
}

// Direct helper (also useful to probes): seed only when the room has no bots.
// Returns the newly spawned public players, or [] when nothing was spawned.
function spawnDemoBots(room, player) {
  if (!room || !room.agents || room.agents.bots.size > 0) return [];
  if (!player || player.isBot || player.alive === false || !(player.health > 0)) return [];
  const defs = nearDefaultSpawn(player) ? SPAWN_DEMO : fallbackDemoDefinitions(player);
  const spawned = [];
  for (const def of defs) {
    const bot = room.spawnBot(def);
    if (bot) spawned.push(bot);
  }
  if (spawned.length) room.agents.record('demo:seed', { nearDefaultSpawn: nearDefaultSpawn(player), botIds: spawned.map((b) => b.id) });
  return spawned;
}

// Called by app.js after a room is created/restored when --demo-bots is active.
// Rooms that already contain bots (including restored demo bots) are untouched.
function installDemoBots(room) {
  if (!room || !room.agents || room.agents.bots.size > 0) return false;
  let seeded = false;
  room.onPlayerReady = (player) => {
    if (seeded) return;
    if (!player || player.isBot || player.alive === false || !(player.health > 0)) return;
    // Mark first so the spawn broadcasts cannot re-enter this hook.
    seeded = true;
    spawnDemoBots(room, player);
  };
  return true;
}

module.exports = { SPAWN, SPAWN_DEMO, spawnDemoBots, installDemoBots, nearDefaultSpawn, fallbackDemoDefinitions };
