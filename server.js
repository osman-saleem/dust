'use strict';
// Dust multiplayer entry point. The implementation is split into cohesive
// CommonJS modules under server/; see server/README.md for the map.
const { createDustServer } = require('./server/app');
const { simulateFurnace, normalizeFurnaceState } = require('./server/furnace');
const { Room } = require('./server/room');
const { DEFAULT_PORT } = require('./server/config');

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
  });
}

module.exports = { createDustServer, simulateFurnace, normalizeFurnaceState, Room };
