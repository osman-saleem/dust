'use strict';

// Dust multiplayer server. No npm packages are required: this file serves the
// game's static files and implements the small RFC 6455 WebSocket subset the
// browser client uses (text frames, ping/pong, close, fragmented messages).

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const DEFAULT_PORT = 8021;
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const DAY_LENGTH = 600;
const CHOP_HITS = 20;
const LOG_HITS = 10;
const RESOURCE_HITS = 14;
// Projectile collision is simulated here, never decided by a hit report from
// a client. These mirror the bow constants in main.js and the blocky avatar's
// standing head/torso envelope in player-models.js.
const ARROW_SPEED = 138;
const ARROW_GRAVITY = 9.8;
const ARROW_LEN = 1.1;
const ARROW_EMBED = 0.075;
const ARROW_MAX_AGE = 30;
const ARROW_STEP_METERS = 0.08;
const ARROW_EYE_HEIGHT = 1.7;
const ARROW_DAMAGE_BODY = 40;
const ARROW_DAMAGE_HEADSHOT = 80;
const BACKPACK_LIFETIME_MS = 60 * 60 * 1000;
const BACKPACK_SLOTS = 30;
const MAX_STACK = 1000;
const CHAT_MAX_LENGTH = 300;
const CHAT_HISTORY_LIMIT = 100;
const FURNACE_WOOD_CAPACITY = 1000;
const FURNACE_WOOD_PER_SECOND = FURNACE_WOOD_CAPACITY / (30 * 60);
const FURNACE_CHARCOAL_PER_WOOD = 0.8;
const FURNACE_SIM_STEP = 0.25;
const FURNACE_ORE_KINDS = ['metal_ore', 'sulfur_ore', 'high_quality_metal_ore'];
const FURNACE_OUTPUT_KINDS = ['metal', 'high_quality_metal', 'sulfur', 'charcoal'];
const FURNACE_RECIPES = {
  metal_ore: { input: 'metal_ore', output: 'metal', burnSecondsPerItem: 3 },
  sulfur_ore: { input: 'sulfur_ore', output: 'sulfur', burnSecondsPerItem: 1.5 },
  high_quality_metal_ore: { input: 'high_quality_metal_ore', output: 'high_quality_metal', burnSecondsPerItem: 9 },
};
const PLAYER_COLORS = [
  '#4f8fc0', '#d97745', '#6ca35a', '#b779b8', '#d1a542', '#4da9a0', '#c85f70', '#7a86cf',
];
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};
const rooms = new Map();
let guestNumber = 0;

function clampNum(v, lo, hi, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
}
function vec3(v, fallback = [0, 0, 0]) {
  return Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(Number(n)))
    ? v.map((n) => Number(n)) : fallback.slice();
}
function vec4(v, fallback = [0, 0, 0, 1]) {
  return Array.isArray(v) && v.length === 4 && v.every((n) => Number.isFinite(Number(n)))
    ? v.map((n) => Number(n)) : fallback.slice();
}
function cleanText(value, max, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const s = value.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, max);
  return s || fallback;
}
function sanitizeHit(hit) {
  if (!hit || typeof hit !== 'object') return null;
  return {
    point: vec3(hit.point), normal: vec3(hit.normal, [0, 1, 0]),
    ray: vec3(hit.ray, [0, 0, -1]),
  };
}
function sanitizeRoom(value) {
  const s = cleanText(value, 40, 'main').replace(/[^A-Za-z0-9_-]/g, '');
  return s || 'main';
}
function normalizeStack(s, allowed) {
  if (!s || typeof s !== 'object' || !allowed.includes(s.id)) return null;
  const count = clampNum(s.count, 0, MAX_STACK, 0);
  return count > 0 ? { id: s.id, count } : null;
}
function sanitizeInventory(input) {
  const out = new Array(BACKPACK_SLOTS).fill(null);
  if (!Array.isArray(input)) return out;
  for (let i = 0; i < Math.min(input.length, BACKPACK_SLOTS); i++) {
    const s = input[i];
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !/^[a-z_]{1,40}$/.test(s.id)) continue;
    const count = Math.floor(clampNum(s.count, 0, MAX_STACK, 0));
    if (count > 0) out[i] = { id: s.id, count };
  }
  return out;
}
function cloneStacks(items) { return items.map((s) => s ? { ...s } : null); }
function zeroMap(keys) { return Object.fromEntries(keys.map((k) => [k, 0])); }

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

function normalizeFurnaceState(input) {
  const s = input && typeof input === 'object' ? input : {};
  const oreIn = Array.isArray(s.ore) ? s.ore : [];
  const outIn = Array.isArray(s.output) ? s.output : [];
  const prog = s.smeltProgress && typeof s.smeltProgress === 'object' ? s.smeltProgress : {};
  const prod = s.produced && typeof s.produced === 'object' ? s.produced : {};
  const out = {
    on: !!s.on,
    fuel: { id: 'wood', count: clampNum(s.fuel && s.fuel.count, 0, FURNACE_WOOD_CAPACITY, 0) },
    ore: [normalizeStack(oreIn[0], FURNACE_ORE_KINDS), normalizeStack(oreIn[1], FURNACE_ORE_KINDS)],
    output: [
      normalizeStack(outIn[0], FURNACE_OUTPUT_KINDS), normalizeStack(outIn[1], FURNACE_OUTPUT_KINDS),
      normalizeStack(outIn[2], FURNACE_OUTPUT_KINDS),
    ],
    burnedWood: clampNum(s.burnedWood, 0, 1e9, 0), burnTime: clampNum(s.burnTime, 0, 1e9, 0),
    charcoalProgress: clampNum(s.charcoalProgress, 0, 10, 0),
    smeltProgress: Object.fromEntries(FURNACE_ORE_KINDS.map((k) => [k, clampNum(prog[k], 0, 100, 0)])),
    produced: Object.fromEntries(FURNACE_OUTPUT_KINDS.map((k) => [k, Math.floor(clampNum(prod[k], 0, 1e9, 0))])),
    blocked: !!s.blocked, stopReason: typeof s.stopReason === 'string' ? s.stopReason.slice(0, 32) : null,
  };
  if (out.fuel.count <= 0) out.on = false;
  return out;
}
function cloneFurnaceState(s) {
  return {
    on: s.on, fuel: { ...s.fuel }, ore: s.ore.map((v) => v ? { ...v } : null),
    output: s.output.map((v) => v ? { ...v } : null),
    burnedWood: s.burnedWood, burnTime: s.burnTime, charcoalProgress: s.charcoalProgress,
    smeltProgress: { ...s.smeltProgress }, produced: { ...s.produced },
    blocked: s.blocked, stopReason: s.stopReason,
  };
}

function furnaceOreCount(f, id) {
  let n = 0;
  for (const s of f.ore) if (s && s.id === id) n += s.count;
  return n;
}
function furnaceOutputFree(f, id) {
  let n = 0;
  for (const s of f.output) {
    if (!s) n += MAX_STACK;
    else if (s.id === id) n += Math.max(0, MAX_STACK - s.count);
  }
  return n;
}
function furnaceOutputCanAccept(f, id, amount = 1) { return furnaceOutputFree(f, id) >= amount; }
function addFurnaceOutput(f, id, amount) {
  let left = amount;
  for (const s of f.output) {
    if (left <= 0) break;
    if (s && s.id === id && s.count < MAX_STACK) {
      const a = Math.min(left, MAX_STACK - s.count); s.count += a; left -= a;
    }
  }
  for (let i = 0; i < f.output.length && left > 0; i++) {
    if (f.output[i]) continue;
    const a = Math.min(left, MAX_STACK); f.output[i] = { id, count: a }; left -= a;
  }
  return left;
}
function takeFurnaceOre(f, id) {
  for (let i = 0; i < f.ore.length; i++) {
    const s = f.ore[i];
    if (s && s.id === id && s.count > 0) { s.count--; if (s.count <= 0) f.ore[i] = null; return true; }
  }
  return false;
}
function furnaceSecondsOfFuel(f) { return Math.max(0, f.fuel.count) / FURNACE_WOOD_PER_SECOND; }

// Mirrors main.js simulateFurnace exactly so smelting continues while every
// player is away and every client receives the same fractional progress.
function simulateFurnace(f, seconds) {
  if (!(seconds > 0) || !f.on || f.fuel.count <= 0) return f;
  let remaining = Math.min(seconds, furnaceSecondsOfFuel(f));
  f.blocked = false;
  while (remaining > 1e-10 && f.on && f.fuel.count > 1e-9) {
    const h = Math.min(remaining, FURNACE_SIM_STEP);
    if (!furnaceOutputCanAccept(f, 'charcoal', 1)) { f.blocked = true; f.stopReason = 'output full'; break; }
    const active = FURNACE_ORE_KINDS.filter((id) =>
      furnaceOreCount(f, id) > 0 && furnaceOutputCanAccept(f, FURNACE_RECIPES[id].output, 1));
    const burn = Math.min(f.fuel.count, FURNACE_WOOD_PER_SECOND * h);
    const t = burn / FURNACE_WOOD_PER_SECOND;
    f.fuel.count -= burn;
    if (f.fuel.count < 1e-8) f.fuel.count = 0;
    f.burnedWood += burn; f.burnTime += t;
    f.charcoalProgress += burn * FURNACE_CHARCOAL_PER_WOOD;
    const wholeChar = Math.floor(f.charcoalProgress + 1e-7);
    if (wholeChar > 0) {
      if (!furnaceOutputCanAccept(f, 'charcoal', wholeChar)) {
        f.fuel.count += burn; f.burnedWood -= burn; f.burnTime -= t;
        f.charcoalProgress -= burn * FURNACE_CHARCOAL_PER_WOOD;
        f.blocked = true; f.stopReason = 'output full'; break;
      }
      f.charcoalProgress -= wholeChar; addFurnaceOutput(f, 'charcoal', wholeChar); f.produced.charcoal += wholeChar;
    }
    if (active.length) {
      const share = t / active.length;
      for (const id of active) {
        const recipe = FURNACE_RECIPES[id];
        f.smeltProgress[id] += share;
        while (f.smeltProgress[id] >= recipe.burnSecondsPerItem - 1e-7 && furnaceOreCount(f, id) > 0) {
          if (!furnaceOutputCanAccept(f, recipe.output, 1)) break;
          f.smeltProgress[id] -= recipe.burnSecondsPerItem;
          takeFurnaceOre(f, id); addFurnaceOutput(f, recipe.output, 1); f.produced[recipe.output]++;
        }
      }
    }
    remaining -= t;
    if (f.fuel.count <= 0) { f.fuel.count = 0; f.on = false; f.stopReason = 'out of wood'; break; }
  }
  if (Math.abs(f.fuel.count) < 1e-7) f.fuel.count = 0;
  if (Math.abs(f.charcoalProgress) < 1e-7) f.charcoalProgress = 0;
  for (const id of FURNACE_ORE_KINDS) if (Math.abs(f.smeltProgress[id]) < 1e-9) f.smeltProgress[id] = 0;
  return f;
}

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
  constructor(socket, id, name, color) {
    this.socket = socket; this.id = id; this.name = name; this.color = color;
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

class Room {
  constructor(name) {
    this.name = name;
    this.clients = new Map();
    this.nextSpawn = 0;
    this.chatLog = [];
    this.chatSeq = 0;
    this.backpackSeq = 0;
    this.world = {
      timeOfDay: 0.30, trees: new Map(), logs: new Map(), resources: new Map(),
      builds: new Map(), deployables: new Map(), drops: new Map(), arrows: new Map(),
      players: new Map(), backpacks: new Map(),
    };
    this.lastTick = Date.now();
    this.lastClockSent = 0;
    // 20 Hz keeps smelting responsive for short on/off toggles and makes the
    // fractional fuel/ore clocks feel continuous on every client.
    this.timer = setInterval(() => this.tick(), 50);
    if (this.timer.unref) this.timer.unref();
  }

  snapshot() {
    const w = this.world;
    return {
      trees: [...w.trees.entries()].map(([i, t]) => ({ i, ...t })),
      logs: [...w.logs.entries()].map(([i, t]) => ({ i, ...t })),
      resources: [...w.resources.entries()].map(([id, t]) => ({ id, ...t })),
      builds: [...w.builds.values()],
      deployables: [...w.deployables.values()].map((rec) => ({
        uid: rec.uid, owner: rec.owner, nid: rec.nid, type: rec.type, data: rec.data,
        ...(rec.type === 'furnace' ? { state: cloneFurnaceState(rec.state) } : {}),
      })),
      drops: [...w.drops.values()],
      arrows: [...w.arrows.values()].map((a) => {
        const { _worldStick, ...publicArrow } = a;
        return { ...publicArrow };
      }),
      backpacks: [...w.backpacks.values()].map((b) => ({ ...b, items: cloneStacks(b.items) })),
    };
  }

  join(client) {
    client.room = this;
    this.clients.set(client.id, client);
    this.world.players.set(client.id, client.player);
    client.send({
      t: 'welcome', id: client.id, name: client.name, color: client.color, room: this.name,
      clock: { timeOfDay: this.world.timeOfDay },
      chat: this.chatLog.map((m) => ({ ...m })),
      players: [...this.world.players.values()].map((p) => ({ ...p })),
      snapshot: this.snapshot(),
    });
    this.broadcast({ t: 'player:join', player: { ...client.player } }, client.id);
  }

  leave(client) {
    if (!this.clients.has(client.id)) return;
    this.clients.delete(client.id);
    this.world.players.delete(client.id);
    this.broadcast({ t: 'player:leave', id: client.id });
    if (this.clients.size === 0) {
      clearInterval(this.timer);
      if (rooms.get(this.name) === this) rooms.delete(this.name);
    }
  }

  broadcast(obj, exceptId = null) {
    for (const c of this.clients.values()) if (c.id !== exceptId) c.send(obj);
  }

  playerState(client, msg) {
    const s = msg.state;
    if (!s || typeof s !== 'object') return;
    const p = client.player;
    p.x = clampNum(s.x, -10000, 10000, p.x); p.y = clampNum(s.y, -1000, 5000, p.y);
    p.z = clampNum(s.z, -10000, 10000, p.z);
    p.yaw = clampNum(s.yaw, -1e6, 1e6, p.yaw); p.headYaw = clampNum(s.headYaw, -1e6, 1e6, p.headYaw);
    p.pitch = clampNum(s.pitch, -1.6, 1.6, p.pitch);
    p.moving = !!s.moving; p.sprinting = !!s.sprinting; p.onGround = !!s.onGround;
    p.speed = clampNum(s.speed, 0, 100, 0);
    p.tool = cleanText(s.tool, 24, '');
    p.swing = s.swing && typeof s.swing === 'object'
      ? { tool: cleanText(s.swing.tool, 24, ''), t: clampNum(s.swing.t, 0, 1, 0) } : null;
    p.bow = s.bow && typeof s.bow === 'object'
      ? { drawing: !!s.bow.drawing, ready: !!s.bow.ready, drawT: clampNum(s.bow.drawT, 0, 2, 0) } : null;
    // Vitals are per-player and travel with the existing 20 Hz owner state.
    // Health is clamped to the real 0..100 range. Owner state may LOWER it
    // (normal local damage / legacy debug hooks) but never heal it here:
    // server-confirmed arrow hits are authoritative, and a stale packet sent
    // before the hit must not roll the wound back. Only player:respawn heals.
    // Hunger and water have no mechanics yet and stay fixed at 100.
    const wasAlive = p.health > 0;
    p.health = Math.min(p.health, clampNum(s.health, 0, 100, p.health));
    p.hunger = 100;
    p.water = 100;
    p.alive = p.health > 0;
    if (!p.alive && wasAlive) p.diedAt = Date.now();
    else if (p.alive) p.diedAt = null;
    p.ready = true;
    this.broadcast({ t: 'player:state', state: { ...p } }, client.id);
  }

  onClientMessage(client, msg) {
    if (msg.t === 'op' && typeof msg.op === 'string') {
      try { this.handleOp(client, msg); } catch (e) { console.error('[room] bad op', msg.op, e.message); }
    }
  }

  handleOp(c, msg) {
    const w = this.world;
    switch (msg.op) {
      case 'player:state': this.playerState(c, msg); return;
      case 'player:respawn': {
        // Explicit death-screen respawn resets the server-owned health. The
        // resulting full state goes to everyone (including the target's other
        // views/observers); the local target already reset its own HUD.
        const p = c.player;
        p.health = 100; p.hunger = 100; p.water = 100; p.alive = true;
        p.diedAt = null; c.deathBackpackId = null;
        this.broadcast({ t: 'player:state', state: { ...p } });
        return;
      }
      case 'player:death': {
        // The dying client supplies its inventory contents exactly once per
        // death. Only a server-dead player may leave a backpack; the room owns
        // the container record, its expiry (one hour), and empty-removal.
        const p = c.player;
        if (p.alive || p.health > 0) return;
        if (c.deathBackpackId && w.backpacks.has(c.deathBackpackId)) return;
        const items = sanitizeInventory(msg.items);
        if (!items.some(Boolean)) { c.deathBackpackId = null; return; }
        const now = Date.now();
        const uid = `${c.id}:bp${++this.backpackSeq}`;
        const rec = {
          uid, owner: c.id, ownerName: c.name, x: p.x, y: p.y, z: p.z, yaw: p.yaw,
          items, createdAt: now, expiresAt: now + BACKPACK_LIFETIME_MS,
        };
        c.deathBackpackId = uid;
        w.backpacks.set(uid, rec);
        this.broadcast({ t: 'backpack:add', rec: { ...rec, items: cloneStacks(rec.items) } });
        return;
      }
      case 'backpack:set': {
        const uid = cleanText(msg.uid, 96, ''), rec = w.backpacks.get(uid);
        if (!rec) return;
        const items = sanitizeInventory(msg.items);
        if (!items.some(Boolean)) {
          w.backpacks.delete(uid);
          this.broadcast({ t: 'backpack:remove', uid, reason: 'empty', by: c.id });
          return;
        }
        rec.items = items; rec.updatedAt = Date.now();
        this.broadcast({ t: 'backpack:set', uid, items: cloneStacks(items), by: c.id });
        return;
      }
      case 'player:hit': {
        // Legacy client hit reports are deliberately not trusted. Whether an
        // arrow hit, which player it hit and whether that was a headshot are
        // all decided by simulateArrowOnServer()/tick() from server-owned
        // arrow and player state. Keep the op silent so old clients neither
        // crash nor gain any authority.
        return;
      }
      case 'clock:set': {
        const t = Number(msg.timeOfDay);
        if (!Number.isFinite(t)) return;
        w.timeOfDay = ((t % 1) + 1) % 1;
        this.broadcast({ t: 'clock', timeOfDay: w.timeOfDay });
        return;
      }
      case 'chat:send': {
        // Room-wide plain text. cleanText removes control/HTML angle brackets
        // and trims to the length limit; clients render it with textContent.
        const text = cleanText(msg.text, CHAT_MAX_LENGTH, '');
        if (!text) return;
        const rec = { id: ++this.chatSeq, from: c.id, name: c.name, color: c.color, text, at: Date.now() };
        this.chatLog.push(rec);
        if (this.chatLog.length > CHAT_HISTORY_LIMIT) this.chatLog.splice(0, this.chatLog.length - CHAT_HISTORY_LIMIT);
        this.broadcast({ t: 'chat', ...rec });
        return;
      }
      case 'tree:hit': {
        const i = Number(msg.i);
        if (!Number.isSafeInteger(i) || i < 0 || i > 200000) return;
        const t = w.trees.get(i) || { health: CHOP_HITS, state: 'alive' };
        if (t.state !== 'alive' || t.health <= 0) return;
        t.health = Math.max(0, t.health - 1);
        const fell = t.health === 0;
        if (fell) {
          t.state = 'falling';
          const fd = Array.isArray(msg.fallDir) && msg.fallDir.length === 2 && msg.fallDir.every(Number.isFinite)
            ? msg.fallDir.map(Number) : [1, 0];
          t.fallDir = fd;
        }
        w.trees.set(i, t);
        this.broadcast({ t: 'tree:hit', i, health: t.health, state: t.state, by: c.id, fell,
          hit: sanitizeHit(msg.hit), fallDir: t.fallDir || [1, 0] });
        return;
      }
      case 'tree:gone': {
        const i = Number(msg.i), t = w.trees.get(i);
        if (!t) return;
        t.state = 'gone'; t.health = 0; w.trees.set(i, t);
        this.broadcast({ t: 'tree:gone', i, by: c.id });
        return;
      }
      case 'log:hit': {
        const i = Number(msg.i);
        if (!Number.isSafeInteger(i) || i < 0 || i > 200000) return;
        const t = w.logs.get(i) || { health: LOG_HITS, alive: true, gone: false };
        if (!t.alive || t.gone || t.health <= 0) return;
        t.health = Math.max(0, t.health - 1);
        if (t.health === 0) t.alive = false;
        w.logs.set(i, t);
        this.broadcast({ t: 'log:hit', i, health: t.health, alive: t.alive, by: c.id, hit: sanitizeHit(msg.hit) });
        return;
      }
      case 'log:gone': {
        const i = Number(msg.i), t = w.logs.get(i);
        if (!t || t.alive) return;
        t.gone = true; w.logs.set(i, t);
        this.broadcast({ t: 'log:gone', i, by: c.id });
        return;
      }
      case 'resource:hit': {
        const id = cleanText(msg.id, 64, '');
        if (!/^[a-z_]+-\d+$/.test(id)) return;
        const t = w.resources.get(id) || { health: RESOURCE_HITS, hitsTaken: 0, alive: true };
        if (!t.alive || t.health <= 0) return;
        t.health = Math.max(0, t.health - 1); t.hitsTaken++;
        if (t.health === 0) t.alive = false;
        w.resources.set(id, t);
        this.broadcast({ t: 'resource:hit', id, health: t.health, hitsTaken: t.hitsTaken, alive: t.alive,
          by: c.id, hit: sanitizeHit(msg.hit) });
        return;
      }
      case 'build:add': {
        const nid = Number(msg.nid), d = msg.d;
        if (!Number.isSafeInteger(nid) || nid < 1 || !d || typeof d !== 'object' || typeof d.type !== 'string') return;
        if (w.builds.size >= 1000) return;
        const uid = `${c.id}:b${nid}`;
        if (w.builds.has(uid)) return;
        const rec = { uid, owner: c.id, nid, type: d.type.slice(0, 32), d };
        w.builds.set(uid, rec);
        this.broadcast({ t: 'build:add', ...rec });
        return;
      }
      case 'build:remove': {
        const uid = cleanText(msg.uid, 96, '');
        const rec = w.builds.get(uid);
        if (!rec) return;
        w.builds.delete(uid);
        this.broadcast({ t: 'build:remove', uid });
        return;
      }
      case 'deploy:add': {
        const nid = Number(msg.nid), type = cleanText(msg.type, 16, '');
        if (!Number.isSafeInteger(nid) || nid < 1 || !['door', 'ladder', 'furnace'].includes(type)) return;
        const uid = `${c.id}:e${nid}`;
        if (w.deployables.has(uid) || w.deployables.size >= 2000) return;
        const data = msg.data && typeof msg.data === 'object' ? msg.data : {};
        if (type === 'door') data.open = !!data.open;
        const rec = { uid, owner: c.id, nid, type, data };
        if (type === 'furnace') {
          rec.state = normalizeFurnaceState(msg.state); rec.lastTick = Date.now();
          rec.lastSetBy = null; rec.lastSetSeq = 0;
        }
        w.deployables.set(uid, rec);
        this.broadcast({ t: 'deploy:add', uid, owner: rec.owner, nid, type, data,
          ...(type === 'furnace' ? { state: cloneFurnaceState(rec.state) } : {}) });
        return;
      }
      case 'deploy:remove': {
        const uid = cleanText(msg.uid, 96, ''), rec = w.deployables.get(uid);
        if (!rec) return;
        w.deployables.delete(uid);
        this.broadcast({ t: 'deploy:remove', uid });
        return;
      }
      case 'door:set': {
        const rec = w.deployables.get(cleanText(msg.uid, 96, ''));
        if (!rec || rec.type !== 'door') return;
        rec.data.open = !!msg.open;
        this.broadcast({ t: 'door:set', uid: rec.uid, open: rec.data.open, by: c.id });
        return;
      }
      case 'furnace:set': {
        const rec = w.deployables.get(cleanText(msg.uid, 96, ''));
        if (!rec || rec.type !== 'furnace') return;
        rec.state = normalizeFurnaceState(msg.state); rec.lastTick = Date.now();
        rec.lastSetBy = c.id; rec.lastSetSeq = Math.max(0, Math.floor(clampNum(msg.seq, 0, 1e12, 0)));
        this.broadcast({ t: 'furnace:set', uid: rec.uid, state: cloneFurnaceState(rec.state), by: c.id,
          seq: rec.lastSetSeq, appliedBy: rec.lastSetBy, appliedSeq: rec.lastSetSeq });
        return;
      }
      case 'drop:add': {
        const uid = cleanText(msg.uid, 96, '');
        if (!uid.startsWith(c.id + ':') || w.drops.has(uid) || w.drops.size >= 5000) return;
        const rec = this.cleanDrop(msg, c.id, uid);
        if (!rec) return;
        w.drops.set(uid, rec);
        this.broadcast({ t: 'drop:add', rec });
        return;
      }
      case 'drop:update': {
        const uid = cleanText(msg.uid, 96, ''), rec = w.drops.get(uid);
        if (!rec || rec.owner !== c.id) return;
        rec.pos = vec3(msg.pos, rec.pos); rec.quat = vec4(msg.quat, rec.quat);
        rec.sleeping = !!msg.sleeping;
        // The owner reports when an arrow loses its host. It is now an
        // ordinary projectile/drop, so snapshots must no longer restore the
        // old embedded/stuck state after it lands.
        if (msg.detached && rec.arrow) {
          rec.stuck = false; rec.sleeping = !!msg.sleeping; rec.detached = true;
          delete rec.stuckTo; delete rec.embedPos; delete rec.embedQuat; delete rec.playerHit;
        }
        this.broadcast({ t: 'drop:update', uid, pos: rec.pos, quat: rec.quat, sleeping: rec.sleeping,
          ...(rec.detached ? { detached: true } : {}), by: c.id });
        return;
      }
      case 'drop:remove': {
        const uid = cleanText(msg.uid, 96, '');
        if (!w.drops.delete(uid)) return;
        this.broadcast({ t: 'drop:remove', uid, by: c.id });
        return;
      }
      case 'arrow:launch': {
        const uid = cleanText(msg.uid, 96, ''), dropUid = cleanText(msg.dropUid, 96, '');
        if (!uid.startsWith(c.id + ':') || !dropUid.startsWith(c.id + ':') || w.arrows.has(uid)) return;
        if (w.arrows.size >= 1000) return;
        // Derive origin, direction and speed from the owner's authoritative
        // room state rather than accepting a client-supplied ray or velocity.
        const p = c.player;
        if (!p.ready || !p.alive || !(p.health > 0)) return;
        const cp = Math.cos(p.pitch), sp = Math.sin(p.pitch);
        const sy = Math.sin(p.headYaw), cy = Math.cos(p.headYaw);
        const dir = unitVec3([-sy * cp, sp, -cy * cp]);
        const now = Date.now();
        const eye = [p.x, p.y + ARROW_EYE_HEIGHT, p.z];
        const tip = eye.map((v, i) => v + dir[i] * 0.62);
        const a = { uid, dropUid, owner: c.id, tip, vel: dir.map((n) => n * ARROW_SPEED),
          dir, age: 0, updatedAt: now, launchedAt: now, lastSim: now };
        w.arrows.set(uid, a);
        this.broadcast({ t: 'arrow:launch', arrow: { ...a } });
        return;
      }
      case 'arrow:update': {
        // Flight is server-simulated and broadcast from tick(); never let an
        // owner rewrite an in-flight arrow's position or velocity.
        return;
      }
      case 'arrow:stick': {
        const uid = cleanText(msg.uid, 96, ''), a = w.arrows.get(uid);
        if (!a || a.owner !== c.id) return;
        const rec = this.cleanDrop(msg.rec, c.id, a.dropUid);
        if (!rec) return;
        rec.id = 'arrow'; rec.count = 1; rec.sleeping = true; rec.stuck = true; rec.arrow = true;
        // A client can only report a non-player world contact. Hold it until
        // the next tick has run the server's own player sweep; that prevents
        // a wall report from racing ahead and cancelling a legitimate hit.
        a._worldStick = { rec, by: c.id };
        return;
      }
      case 'arrow:cancel': {
        const uid = cleanText(msg.uid, 96, ''), a = w.arrows.get(uid);
        if (!a || a.owner !== c.id) return;
        w.arrows.delete(uid);
        this.broadcast({ t: 'arrow:cancel', uid, by: c.id });
        return;
      }
      default: return;
    }
  }

  cleanDrop(msg, owner, uid) {
    const id = cleanText(msg.id, 40, '');
    if (!id || !/^[a-z_]+$/.test(id)) return null;
    const count = Math.floor(clampNum(msg.count, 1, 1e6, 1));
    const rec = {
      uid, owner, id, count, pos: vec3(msg.pos), quat: vec4(msg.quat),
      sleeping: !!msg.sleeping, stuck: !!msg.stuck, arrow: !!msg.arrow,
    };
    // An arrow records where it bit into world geometry and what kind of host
    // that was, so every client can notice when the host disappears and drop
    // the arrow under gravity. These are inert metadata, never authority.
    if (rec.arrow) {
      if (Array.isArray(msg.supportPoint) && msg.supportPoint.length === 3 && msg.supportPoint.every((n) => Number.isFinite(Number(n)))) {
        rec.supportPoint = vec3(msg.supportPoint);
      }
      if (msg.supportKind === 'collider' || msg.supportKind === 'floor' || msg.supportKind === 'terrain') {
        rec.supportKind = msg.supportKind;
      }
    }
    return rec;
  }

  // Turn a server-detected arrow/player contact into the one authoritative
  // damage event and the shared embedded-arrow record. Called only from tick()
  // after simulateArrowOnServer() has found the target body volume itself.
  resolveServerArrowHit(a, contact, now) {
    const w = this.world;
    const target = contact.target;
    if (!w.arrows.has(a.uid) || !target || !target.alive || target.health <= 0) return;
    const zone = contact.zone === 'headshot' ? 'headshot' : 'body';
    const requested = zone === 'headshot' ? ARROW_DAMAGE_HEADSHOT : ARROW_DAMAGE_BODY;
    const applied = Math.min(target.health, requested);
    target.health = Math.max(0, target.health - requested);
        target.alive = target.health > 0;
        if (!target.alive) target.diedAt = Date.now();
    const d = unitVec3(contact.dir);
    const point = contact.point.slice();
    // The authoritative arrow record is already embedded in the victim's
    // feet/body-yaw frame, so it follows movement and survives late joins.
    const center = point.map((v, i) => v + d[i] * (ARROW_EMBED - ARROW_LEN * 0.5));
    const worldQuat = quatFromZTo(d);
    const yawHalf = target.yaw * 0.5;
    const yawInv = [0, -Math.sin(yawHalf), 0, Math.cos(yawHalf)];
    const localPos = rotateY([center[0] - target.x, center[1] - target.y, center[2] - target.z], -target.yaw);
    const localQuat = quatMul(yawInv, worldQuat).map((n) => +n.toFixed(9));
    const rec = {
      uid: a.dropUid, owner: a.owner, id: 'arrow', count: 1, pos: center, quat: worldQuat,
      sleeping: true, stuck: true, arrow: true, playerHit: true,
      stuckTo: target.id, embedPos: localPos, embedQuat: localQuat,
    };
    a.hit = true; a.hitAt = now; a.hitTarget = target.id; a.hitZone = zone;
    w.arrows.delete(a.uid); w.drops.set(rec.uid, rec);
    this.broadcast({
      t: 'player:hit', attacker: a.owner, target: target.id, zone, damage: requested, applied,
      health: target.health, alive: target.alive, point, dir: d, uid: a.uid,
      dropUid: rec.uid, rec, serverHit: true, diedAt: target.diedAt || null,
    });
  }

  commitArrowWorldStick(a, pending) {
    const w = this.world;
    if (!w.arrows.has(a.uid) || !pending || !pending.rec) return;
    const rec = pending.rec;
    w.arrows.delete(a.uid);
    w.drops.set(rec.uid, rec);
    this.broadcast({ t: 'arrow:stick', uid: a.uid, dropUid: rec.uid, rec, by: pending.by });
  }

  tick() {
    const now = Date.now();
    const dt = clampNum((now - this.lastTick) / 1000, 0, 1, 0);
    this.lastTick = now;
    this.world.timeOfDay = (this.world.timeOfDay + dt / DAY_LENGTH) % 1;
    for (const rec of this.world.deployables.values()) {
      if (rec.type !== 'furnace') continue;
      const elapsed = clampNum((now - rec.lastTick) / 1000, 0, 1, 0);
      rec.lastTick = now;
      const state = rec.state;
      if (!state.on || state.fuel.count <= 0) continue;
      const before = JSON.stringify(state);
      simulateFurnace(state, elapsed);
      if (JSON.stringify(state) !== before) {
        this.broadcast({ t: 'furnace:update', uid: rec.uid, state: cloneFurnaceState(state), by: 'server',
          appliedBy: rec.lastSetBy || null, appliedSeq: rec.lastSetSeq || 0 });
      }
    }
    // Server-authoritative projectile flight. Each arrow advances for the time
    // since its previous server step, sweeps through living players itself,
    // and only then may a pending client world-contact report be committed.
    for (const [uid, a] of [...this.world.arrows.entries()]) {
      const elapsed = clampNum((now - (a.lastSim || a.launchedAt || now)) / 1000, 0, 0.25, 0);
      a.lastSim = now;
      const contact = simulateArrowOnServer(this.world, a, elapsed);
      if (contact) {
        this.resolveServerArrowHit(a, contact, now);
        continue;
      }
      a.updatedAt = now;
      if (a.age > ARROW_MAX_AGE || a.tip[1] < -200) {
        this.world.arrows.delete(uid);
        this.broadcast({ t: 'arrow:cancel', uid, by: 'server' });
        continue;
      }
      if (a._worldStick) {
        this.commitArrowWorldStick(a, a._worldStick);
        continue;
      }
      this.broadcast({ t: 'arrow:update', uid, tip: a.tip, vel: a.vel, dir: a.dir, age: a.age });
    }
    // Dead players' bags remain lootable for one hour, then disappear.
    for (const [uid, rec] of [...this.world.backpacks.entries()]) {
      if (now >= rec.expiresAt) {
        this.world.backpacks.delete(uid);
        this.broadcast({ t: 'backpack:remove', uid, reason: 'expired', by: 'server' });
      }
    }
    if (now - this.lastClockSent >= 1000) {
      this.lastClockSent = now;
      this.broadcast({ t: 'clock', timeOfDay: this.world.timeOfDay });
    }
  }
}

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

function attachWebSocket(req, socket, head) {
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
  const requestedName = url.searchParams.get('name');
  const name = cleanText(requestedName || '', 18, 'Wanderer ' + guestNumber);
  const colorIndex = (guestNumber - 1) % PLAYER_COLORS.length;
  const client = new Client(socket, id, name, PLAYER_COLORS[colorIndex]);
  const roomName = sanitizeRoom(url.searchParams.get('room') || 'main');
  let room = rooms.get(roomName);
  if (!room) { room = new Room(roomName); rooms.set(roomName, room); }
  room.join(client);
  if (head && head.length) client.onData(head);
}

function createDustServer() {
  const server = http.createServer(handleHttp);
  server.on('upgrade', (req, socket, head) => {
    try { attachWebSocket(req, socket, head); }
    catch (e) { try { socket.destroy(); } catch (_) { /* ignore */ } }
  });
  server.dustRooms = rooms;
  return server;
}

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
