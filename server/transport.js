'use strict';
// Minimal RFC 6455 WebSocket framing/server transport and client connection lifecycle.
const crypto = require('crypto');
const { WS_GUID, PLAYER_COLORS } = require('./config');
const { cleanText, sanitizeRoom, sanitizePlayerToken } = require('./util');
const { Room } = require('./room');
let guestNumber = 0;

function sendFrame(socket, opcode, payload) {
  if (socket.destroyed || !socket.writable) return;
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload));
  let header;
  if (data.length < 126) {
    header = Buffer.allocUnsafe(2); header[1] = data.length;
  } else if (data.length < 65536) {
    header = Buffer.allocUnsafe(4); header[1] = 126; header.writeUInt16BE(data.length, 2);
  } else {
    header = Buffer.allocUnsafe(10); header[1] = 127; header.writeBigUInt64BE(BigInt(data.length), 2);
  }
  header[0] = 0x80 | opcode;
  try { socket.write(Buffer.concat([header, data])); } catch (e) { /* closed */ }
}

class Client {
  constructor(socket, id, name, color, identity = {}) {
    this.socket = socket; this.id = id; this.name = name; this.color = color;
    // Connection/guest identity before Room.attachProfile decides whether the
    // browser token resumes an existing persistent profile (and possibly a
    // different id/name/color) or starts a fresh character.
    this.guestId = id; this.guestName = name; this.guestColor = color;
    this.tokenRequested = sanitizePlayerToken(identity.token || '');
    this.requestedName = cleanText(identity.requestedName || '', 18, '');
    // Peer address captured from the real socket before any profile exists.
    // Room.attachProfile uses it for the host-local operator default; fake
    // clients in unit fixtures may set it directly ('' means "not host-local").
    this.remoteAddress = String(identity.remoteAddress || '');
    this.playerToken = ''; this.identityRestored = false; this.profile = null;
    this.room = null; this.closed = false; this.buffer = Buffer.alloc(0);
    this.fragments = []; this.fragmentOpcode = 0; this.fragmentBytes = 0;
    this.player = { id, name, color, x: 0, y: 0, z: 0, yaw: 0, headYaw: 0, pitch: 0, ready: false,
      health: 100, hunger: 100, water: 100, alive: true, diedAt: null };
    socket.on('data', (chunk) => this.onData(chunk));
    socket.on('close', () => this.onClose());
    socket.on('error', () => this.onClose());
  }
  send(obj) {
    if (this.closed) return;
    sendFrame(this.socket, 0x1, Buffer.from(JSON.stringify(obj)));
  }
  close(code = 1000, reason = '') {
    if (this.closed) return;
    const rb = Buffer.from(reason);
    const p = Buffer.allocUnsafe(2 + rb.length); p.writeUInt16BE(code, 0); rb.copy(p, 2);
    sendFrame(this.socket, 0x8, p);
    try { this.socket.end(); } catch (e) { /* ignore */ }
  }
  onClose() {
    if (this.closed) return;
    this.closed = true;
    if (this.room) this.room.leave(this);
  }
  onData(chunk) {
    if (this.closed) return;
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    if (this.buffer.length > 2 * 1024 * 1024) { this.close(1009, 'message too large'); return; }
    while (this.readFrame()) { /* keep parsing buffered frames */ }
  }
  readFrame() {
    const b = this.buffer;
    if (b.length < 2) return false;
    const b0 = b[0], b1 = b[1];
    const fin = (b0 & 0x80) !== 0, opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f, off = 2;
    if (len === 126) {
      if (b.length < 4) return false;
      len = b.readUInt16BE(2); off = 4;
    } else if (len === 127) {
      if (b.length < 10) return false;
      const big = b.readBigUInt64BE(2);
      if (big > BigInt(1024 * 1024)) { this.close(1009, 'message too large'); return false; }
      len = Number(big); off = 10;
    }
    if (!masked) { this.close(1002, 'client frames must be masked'); return false; }
    if (len > 1024 * 1024) { this.close(1009, 'message too large'); return false; }
    if (b.length < off + 4 + len) return false;
    const mask = b.subarray(off, off + 4); off += 4;
    const payload = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i++) payload[i] = b[off + i] ^ mask[i & 3];
    this.buffer = b.subarray(off + len);
    if (opcode === 0x8) {
      if (len >= 2) {
        const code = payload.readUInt16BE(0);
        const p = Buffer.allocUnsafe(2 + Math.min(len - 2, 64)); p.writeUInt16BE(code, 0);
        payload.copy(p, 2, 2, Math.min(len, 66)); sendFrame(this.socket, 0x8, p);
      } else sendFrame(this.socket, 0x8, Buffer.alloc(0));
      try { this.socket.end(); } catch (e) { /* ignore */ }
      this.onClose();
      return false;
    }
    if (opcode === 0x9) { sendFrame(this.socket, 0xA, payload); return true; }
    if (opcode === 0xA) return true;
    if (opcode === 0x1 || opcode === 0x2) {
      if (this.fragments.length) { this.close(1002, 'bad continuation'); return false; }
      if (fin) { this.deliver(opcode, payload); return true; }
      this.fragmentOpcode = opcode; this.fragments = [payload]; this.fragmentBytes = payload.length;
      return true;
    }
    if (opcode === 0x0) {
      if (!this.fragments.length) { this.close(1002, 'unexpected continuation'); return false; }
      this.fragmentBytes += payload.length;
      if (this.fragmentBytes > 1024 * 1024) { this.close(1009, 'message too large'); return false; }
      this.fragments.push(payload);
      if (fin) {
        const data = Buffer.concat(this.fragments), op = this.fragmentOpcode;
        this.fragments = []; this.fragmentBytes = 0; this.fragmentOpcode = 0;
        this.deliver(op, data);
      }
      return true;
    }
    this.close(1002, 'unsupported opcode');
    return false;
  }
  deliver(opcode, payload) {
    if (opcode !== 0x1) return;
    let msg;
    try { msg = JSON.parse(payload.toString('utf8')); } catch (e) { return; }
    if (!msg || typeof msg !== 'object') return;
    if (this.room) this.room.onClientMessage(this, msg);
  }
}

function attachWebSocket(req, socket, head, rooms, options = {}) {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname !== '/ws') { socket.destroy(); return; }
  const key = req.headers['sec-websocket-key'];
  const version = req.headers['sec-websocket-version'];
  if (!key || version !== '13' || String(req.headers.upgrade).toLowerCase() !== 'websocket') {
    socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); socket.destroy(); return;
  }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n'
  );
  socket.setNoDelay(true);
  guestNumber++;
  const id = 'p' + crypto.randomBytes(5).toString('hex');
  const rawName = url.searchParams.get('name');
  const requestedName = cleanText(rawName || '', 18, '');
  const name = requestedName || ('Wanderer ' + guestNumber);
  const colorIndex = (guestNumber - 1) % PLAYER_COLORS.length;
  const token = sanitizePlayerToken(url.searchParams.get('player') || '');
  const remoteAddress = String((socket && socket.remoteAddress) || (req.socket && req.socket.remoteAddress) || '');
  const client = new Client(socket, id, name, PLAYER_COLORS[colorIndex], { token, requestedName, remoteAddress });
  const roomName = sanitizeRoom(url.searchParams.get('room') || 'main');
  let room = rooms.get(roomName);
  if (!room) {
    // app.js supplies a factory that hydrates persisted rooms and stashes them
    // on empty. The fallback keeps the bare transport usable on its own.
    room = typeof options.getOrCreateRoom === 'function' ? options.getOrCreateRoom(roomName) : null;
    if (!room) {
      room = new Room(roomName);
      room.onEmpty = (emptyRoom) => { if (rooms.get(emptyRoom.name) === emptyRoom) rooms.delete(emptyRoom.name); };
      rooms.set(roomName, room);
    }
  }
  room.join(client);
  if (head && head.length) client.onData(head);
}

module.exports = { sendFrame, Client, attachWebSocket };
