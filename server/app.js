'use strict';
// HTTP static file server plus WebSocket upgrade wiring; returns the Node http.Server.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { ROOT, MIME } = require('./config');
const { attachWebSocket } = require('./transport');
const rooms = new Map();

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

function createDustServer() {
  const server = http.createServer(handleHttp);
  server.on('upgrade', (req, socket, head) => {
    try { attachWebSocket(req, socket, head, rooms); }
    catch (e) { try { socket.destroy(); } catch (_) { /* ignore */ } }
  });
  server.dustRooms = rooms;
  return server;
}

module.exports = { createDustServer, rooms };
