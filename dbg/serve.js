// Local probe server. Delegates to the real game server so the browser test
// harness exercises the same static files, HTTP routes and WebSocket endpoint
// as players do.
const path = require('path');
const { createDustServer } = require(path.resolve(__dirname, '..', 'server.js'));

createDustServer().listen(8021, '0.0.0.0', () => {
  console.log('serving ' + path.resolve(__dirname, '..') + ' on http://localhost:8021');
});
