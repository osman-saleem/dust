'use strict';
// Dust multiplayer entry point. The implementation is split into cohesive
// CommonJS modules under server/; see server/README.md for the map.
const { createDustServer } = require('./server/app');
const { simulateFurnace, normalizeFurnaceState } = require('./server/furnace');
const { Room } = require('./server/room');
const { DEFAULT_PORT } = require('./server/config');
const persistence = require('./server/persistence');

// CLI: node server.js [port] [--demo-bots]
// Also accepts --bots / DUST_DEMO_BOTS=1 for the opt-in development seeder.
function parseCliArgs(argv = process.argv.slice(2), env = process.env) {
  let port = null;
  let demoBots = /^(1|true|yes|on)$/i.test(String(env.DUST_DEMO_BOTS || '').trim());
  for (const arg of argv) {
    if (arg === '--demo-bots' || arg === '--bots') demoBots = true;
    else if (/^\d+$/.test(arg) && port === null) port = Number(arg);
  }
  if (port === null) {
    const envPort = Number(env.PORT);
    port = Number.isFinite(envPort) && envPort > 0 ? envPort : DEFAULT_PORT;
  }
  return { port, demoBots };
}

if (require.main === module) {
  const { port, demoBots } = parseCliArgs();
  const server = createDustServer({ demoBots });
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') console.error(`Port ${port} is already in use. Dust may already be running at http://localhost:${port}/`);
    else console.error(err);
    process.exit(1);
  });
  server.listen(port, '0.0.0.0', () => {
    console.log(`Dust multiplayer server running at http://localhost:${port}/`);
    console.log(`Open the same URL on other devices on your network to play in the shared world.`);
    // Build the immutable terrain navigation grid (~0.7-0.9 s, one-time) while
    // the server is idle instead of on the first bot tick after the owner
    // opens the page. Best-effort: failures here never affect startup.
    setTimeout(() => { try { require('./server/agents/terrain-navigation').getTerrainNavigator(); } catch (e) { /* optional warmup */ } }, 0);
    if (demoBots) console.log('Demo bots enabled: Blue Scout and Red Runner will appear in front of the first player in each room.');
    const store = server.dustPersistence;
    if (store && store.enabled) {
      console.log(store.readOnly
        ? `World state file uses a newer schema and is left untouched: ${store.file}`
        : `World state: ${store.file} (autosave every ${Math.round(store.autosaveMs / 1000)}s; saved on Ctrl+C/SIGTERM)`);
    } else if (store && !store.enabled) console.log('World state persistence is disabled (in-memory world only).');
  });
  // SIGINT (Ctrl+C, Windows and POSIX) and SIGTERM (process managers, tests)
  // both save the complete world synchronously before shutting HTTP/WS down.
  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n${signal} received — saving world state and shutting down…`);
    const force = setTimeout(() => process.exit(0), 3000);
    force.unref();
    server.dustShutdown().then(() => process.exit(0)).catch((err) => {
      console.error('Shutdown failed:', err); process.exit(1);
    });
  };
  // Operator `/stopserver` reaches this CLI handler through the room callback
  // installed by server/app.js. It waits a short, bounded moment so the private
  // system reply is delivered first, then takes the exact same graceful
  // shutdown path as SIGINT/SIGTERM (synchronous final flush, WS/HTTP close,
  // exit 0). Without this installation rooms answer "shutdown unavailable".
  server.dustRequestShutdown = (info = {}) => {
    if (shuttingDown) return { ok: true, scheduled: true, alreadyShuttingDown: true };
    const raw = Number(info && info.delayMs);
    const delayMs = Number.isFinite(raw) ? Math.max(0, Math.min(2000, raw)) : 250;
    setTimeout(() => shutdown('STOP_SERVER'), delayMs);
    return { ok: true, scheduled: true, delayMs };
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  if (process.platform === 'win32') process.on('SIGBREAK', () => shutdown('SIGBREAK'));
}

module.exports = {
  createDustServer, parseCliArgs, simulateFurnace, normalizeFurnaceState, Room,
  StatePersistence: persistence.StatePersistence, createStatePersistence: persistence.createStatePersistence,
  migrateState: persistence.migrateState, resolveStatePath: persistence.resolveStatePath,
  atomicWriteJson: persistence.atomicWriteJson, STATE_VERSION: persistence.STATE_VERSION,
};
