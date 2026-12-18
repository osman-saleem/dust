'use strict';
// Dust multiplayer entry point. The implementation is split into cohesive
// CommonJS modules under server/; see server/README.md for the map.
const { createDustServer } = require('./server/app');
const { simulateFurnace, normalizeFurnaceState } = require('./server/furnace');
const { Room } = require('./server/room');
const { DEFAULT_PORT } = require('./server/config');
const persistence = require('./server/persistence');

if (require.main === module) {
  const port = Number(process.argv[2] || process.env.PORT || DEFAULT_PORT);
  const server = createDustServer();
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') console.error(`Port ${port} is already in use. Dust may already be running at http://localhost:${port}/`);
    else console.error(err);
    process.exit(1);
  });
  server.listen(port, '0.0.0.0', () => {
    console.log(`Dust multiplayer server running at http://localhost:${port}/`);
    console.log(`Open the same URL on other devices on your network to play in the shared world.`);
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
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  if (process.platform === 'win32') process.on('SIGBREAK', () => shutdown('SIGBREAK'));
}

module.exports = {
  createDustServer, simulateFurnace, normalizeFurnaceState, Room,
  StatePersistence: persistence.StatePersistence, createStatePersistence: persistence.createStatePersistence,
  migrateState: persistence.migrateState, resolveStatePath: persistence.resolveStatePath,
  atomicWriteJson: persistence.atomicWriteJson, STATE_VERSION: persistence.STATE_VERSION,
};
