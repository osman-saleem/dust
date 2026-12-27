'use strict';
// HTTP static file server plus WebSocket upgrade wiring; returns the Node http.Server.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { ROOT, MIME } = require('./config');
const { Room } = require('./room');
const { attachWebSocket } = require('./transport');
const { StatePersistence } = require('./persistence');
const { installDemoBots } = require('./agents/demo');

let lastRooms = new Map();

function handleHttp(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }); res.end('Method Not Allowed'); return;
  }
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch (e) { res.writeHead(400); res.end('Bad Request'); return; }
  if (pathname === '/') pathname = '/index.html';
  const file = path.resolve(ROOT, '.' + pathname);
  const rel = path.relative(ROOT, file);
  const parts = rel.split(path.sep);
  const blocked = !rel || rel.startsWith('..') || path.isAbsolute(rel) ||
    parts.some((p) => p.startsWith('.')) || ['dbg', 'node_modules', 'Microsoft'].includes(parts[0]);
  if (blocked) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not Found'); return; }
  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not Found'); return; }
    const ext = path.extname(file).toLowerCase();
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': (ext === '.html' || ext === '.js' || ext === '.css') ? 'no-store' : 'public, max-age=3600',
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
}

// Builds the HTTP server, its live rooms and the persistent-state store.
// Options (all optional):
//   persistence: false disables disk state; an existing StatePersistence to share
//   stateFile / statePath: snapshot file (else DUST_STATE_FILE / DUST_STATE_PATH)
//   autosaveMs, debounceMs: snapshot timing overrides (else env / defaults)
//   demoBots: true seeds two opt-in demo patrol bots near the first living
//             player in each room that has no bots yet (see agents/demo.js)
// Rooms are restored lazily on first WebSocket join and stashed again when the
// last player leaves, so an empty room keeps its saved world for next time.
function createDustServer(options = {}) {
  const rooms = new Map();
  let persistence = null;
  if (options.persistence === false) persistence = null;
  else if (options.persistence && typeof options.persistence.flush === 'function') persistence = options.persistence;
  else {
    persistence = new StatePersistence({
      file: options.stateFile || options.statePath,
      autosaveMs: options.autosaveMs, debounceMs: options.debounceMs, env: options.env || process.env,
    });
  }
  function getOrCreateRoom(roomName) {
    let room = rooms.get(roomName);
    if (room) return room;
    const saved = persistence ? persistence.getRoom(roomName) : null;
    room = new Room(roomName, { onChange: (urgent) => { if (persistence) persistence.markDirty(urgent); } });
    // Operator `/stopserver` callback chain: the room asks its owning server to
    // schedule the real graceful shutdown. The CLI in server.js installs
    // server.dustRequestShutdown; embeds/tests without one get a clear
    // "unavailable" result and nothing exits.
    room.requestServerShutdown = (info) => {
      if (typeof server.dustRequestShutdown !== 'function') return { ok: false, reason: 'shutdown_unavailable' };
      try {
        const res = server.dustRequestShutdown({ ...(info && typeof info === 'object' ? info : {}), room: roomName });
        return res && typeof res === 'object' ? res : { ok: true };
      } catch (e) { return { ok: false, reason: 'shutdown_failed', error: e && e.message }; }
    };
    // True only once the CLI/embedder installed a live graceful-shutdown
    // handler; `/stopserver` uses this to answer "unavailable" without a
    // misleading "shutting down" line or any process exit.
    room.hasServerShutdown = () => typeof server.dustRequestShutdown === 'function';
    if (saved) {
      try { room.restoreState(saved); }
      catch (e) { console.error('[persistence] could not restore room "' + roomName + '":', e && e.message); }
    }
    if (options.demoBots) {
      try { installDemoBots(room); } catch (e) { console.error('[agents] could not install demo bots:', e && e.message); }
    }
    // Warm the layered navigation contexts for restored bots once, before the
    // first gameplay tick, instead of stalling the first walker tick(s) while
    // A* lazily builds every cluster graph and door variant.
    if (room.agents && room.agents.bots && room.agents.bots.size && typeof room.warmNavigation === 'function') {
      try { room.warmNavigation(); } catch (e) { /* optional warmup */ }
    }
    room.onEmpty = (emptyRoom) => {
      if (rooms.get(emptyRoom.name) !== emptyRoom) return;
      if (persistence) {
        persistence.stashRoom(emptyRoom);
        if (!persistence.stopped) { try { persistence.flush(); } catch (e) { /* reported by store */ } }
      }
      rooms.delete(emptyRoom.name);
    };
    rooms.set(roomName, room);
    return room;
  }
  if (persistence) {
    persistence.getActiveRooms = () => [...rooms.values()];
    persistence.startAutosave();
  }

  const server = http.createServer(handleHttp);
  server.on('upgrade', (req, socket, head) => {
    try { attachWebSocket(req, socket, head, rooms, { getOrCreateRoom }); }
    catch (e) { try { socket.destroy(); } catch (_) { /* ignore */ } }
  });
  server.dustRooms = rooms;
  server.dustPersistence = persistence;
  server.dustStateFile = persistence ? persistence.file : null;
  server.dustSave = () => (persistence ? persistence.flush() : false);
  // Installed by the server.js CLI once its graceful shutdown() is ready. Null
  // here so `/stopserver` in an embed/test never terminates the process.
  server.dustRequestShutdown = null;

  const originalClose = server.close.bind(server);
  // Every existing close path (tests, embedders, wrappers) saves first. Active
  // game sockets are ended too so http.Server.close() can actually complete.
  server.close = function dustClose(cb) {
    if (persistence) {
      if (server.listening) { try { persistence.flush(); } catch (e) { console.error('[persistence] final save failed:', e && e.message); } }
      persistence.stop();
    }
    for (const room of rooms.values()) {
      for (const client of [...room.clients.values()]) {
        try { if (client.socket && !client.socket.destroyed) client.socket.destroy(); } catch (e) { /* ignore */ }
      }
    }
    try { if (typeof server.closeAllConnections === 'function') server.closeAllConnections(); } catch (e) { /* ignore */ }
    return originalClose(cb);
  };

  // Graceful CLI shutdown: save once up front, close clients/HTTP server, then
  // flush any room stashes produced by the leaving clients before resolving.
  let shutdownPromise = null;
  server.dustShutdown = function dustShutdown() {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = new Promise((resolve) => {
      let finished = false;
      let safety = null;
      let forceTimer = null;
      const finish = () => {
        if (forceTimer) clearTimeout(forceTimer);
        if (finished) return; finished = true;
        if (safety) clearTimeout(safety);
        if (persistence) {
          try { persistence.flush(); } catch (e) { console.error('[persistence] final save failed:', e && e.message); }
          persistence.stop();
        }
        resolve();
      };
      if (persistence) { try { persistence.flush(); } catch (e) { console.error('[persistence] final save failed:', e && e.message); } }
      const sockets = [];
      for (const room of rooms.values()) for (const client of [...room.clients.values()]) {
        sockets.push(client.socket);
        try { client.close(1001, 'Server shutting down'); } catch (e) { /* ignore */ }
      }
      const hardClose = () => { for (const s of sockets) { try { if (s && !s.destroyed) s.destroy(); } catch (e) { /* ignore */ } } };
      forceTimer = setTimeout(hardClose, 120);
      if (!server.listening) { hardClose(); finish(); return; }
      safety = setTimeout(() => { hardClose(); finish(); }, 900);
      try { originalClose(() => setTimeout(() => finish(), 30)); }
      catch (e) { clearTimeout(forceTimer); hardClose(); finish(); return; }
      try { if (typeof server.closeAllConnections === 'function') server.closeAllConnections(); } catch (e) { /* ignore */ }
    });
    return shutdownPromise;
  };

  lastRooms = rooms;
  return server;
}

module.exports = { createDustServer, get rooms() { return lastRooms; } };
