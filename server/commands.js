'use strict';
// Player chat commands. Commands are parsed only on the server from ordinary
// `chat:send` text; a slash command is never echoed as public chat. Only
// /spawnbot consumes a client-supplied ground target, and the room validates
// direction, reach, surface and final elevation before using its normal
// spawnBot path (real replicated actor, no transport Client).
const terrain = require('../shared/terrain-height');
const { ARROW_EYE_HEIGHT, CHAT_HISTORY_LIMIT } = require('./config');
const { cleanText } = require('./util');

const DEFAULT_SPAWN_NAME = 'Scout';
const SPAWN_REACH = 120;
const GROUND_TOLERANCE = 0.22;
const SYSTEM_NAME = 'Dust';
const SYSTEM_COLOR = '#8fd5ff';

function pointInPoly(x, z, poly) {
  if (!Array.isArray(poly) || poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (!Array.isArray(a) || !Array.isArray(b) || a.length < 2 || b.length < 2) continue;
    const xi = Number(a[0]), zi = Number(a[1]), xj = Number(b[0]), zj = Number(b[1]);
    if (![xi, zi, xj, zj].every(Number.isFinite)) continue;
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) inside = !inside;
  }
  return inside;
}

// Highest standing surface the server knows at x,z: exact shared terrain plus
// the top of any live structural piece whose footprint contains the point.
// Furniture/deployables are not walkable support surfaces.
function groundHeightAt(room, x, z) {
  let y = terrain.sampleTerrain(x, z);
  if (!room || !room.world || !room.world.builds) return y;
  for (const rec of room.world.builds.values()) {
    const d = rec && rec.d;
    if (!d || !Array.isArray(d.poly)) continue;
    const top = Number.isFinite(Number(d.top)) ? Number(d.top) : Number(d.maxY);
    if (Number.isFinite(top) && pointInPoly(x, z, d.poly)) y = Math.max(y, top);
  }
  return y;
}

function readTarget(raw) {
  let v = null;
  if (Array.isArray(raw) && raw.length >= 3) v = raw.slice(0, 3).map(Number);
  else if (raw && typeof raw === 'object' && !Array.isArray(raw)) v = [raw.x, raw.y, raw.z].map(Number);
  return v && v.every(Number.isFinite) ? { x: v[0], y: v[1], z: v[2] } : null;
}

function systemMessage(room, targetClient, text, log = false) {
  const rec = { id: ++room.chatSeq, from: 'server', name: SYSTEM_NAME, color: SYSTEM_COLOR, text, at: Date.now(), system: true };
  if (log) {
    room.chatLog.push(rec);
    if (room.chatLog.length > CHAT_HISTORY_LIMIT) room.chatLog.splice(0, room.chatLog.length - CHAT_HISTORY_LIMIT);
  }
  const msg = { t: 'chat', ...rec };
  if (targetClient) targetClient.send(msg);
  else room.broadcast(msg);
}

function spawnBotCommand(room, client, args, payload) {
  const fail = (text) => { systemMessage(room, client, text); return { handled: true, command: 'spawnbot', ok: false, reason: text }; };
  const p = client.player;
  if (!p || p.alive === false || !(p.health > 0)) return fail('You must be alive to use /spawnbot.');
  if (room.agents.bots.size >= 64) return fail('Bot limit reached (64).');
  const target = readTarget(payload.target);
  if (!target) return fail('Aim at the ground, then use /spawnbot.');
  const eye = [p.x, p.y + ARROW_EYE_HEIGHT, p.z];
  const dx = target.x - eye[0], dy = target.y - eye[1], dz = target.z - eye[2];
  const distance = Math.hypot(dx, dy, dz);
  if (!(distance > 1e-4)) return fail('Aim at the ground in front of you.');
  if (distance > SPAWN_REACH) return fail('That spot is too far away (maximum ' + SPAWN_REACH + ' m).');
  // The camera ray is rebuilt from the room's authoritative owner pose. A
  // stale/spoofed target outside the current view cone is refused.
  const cp = Math.cos(p.pitch), sp = Math.sin(p.pitch), sy = Math.sin(p.headYaw), cy = Math.cos(p.headYaw);
  const look = [-sy * cp, sp, -cy * cp];
  const alignment = (dx * look[0] + dy * look[1] + dz * look[2]) / distance;
  if (alignment < 0.97) return fail('Aim at the ground in front of you.');
  const limit = terrain.WORLD_SIZE / 2 - 2;
  if (Math.abs(target.x) > limit || Math.abs(target.z) > limit) return fail('Aim at the ground inside the island.');
  const groundY = groundHeightAt(room, target.x, target.z);
  if (groundY <= 0) return fail('Cannot spawn a bot underwater.');
  if (Math.abs(target.y - groundY) > GROUND_TOLERANCE) return fail('Aim at solid ground.');
  const name = cleanText(typeof args === 'string' ? args.trim() : '', 18, DEFAULT_SPAWN_NAME);
  // Face the spawner: the model's forward axis is (-sin yaw, -cos yaw).
  const yaw = Math.atan2(-(p.x - target.x), -(p.z - target.z));
  const bot = room.spawnBot({
    name, teamId: 'blue', position: [target.x, groundY, target.z], yaw,
    loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] },
  });
  if (!bot) return fail('Bot limit reached (64).');
  const text = 'Spawned ' + bot.name + ' (' + bot.id + ') on the ground at ' +
    target.x.toFixed(1) + ', ' + groundY.toFixed(1) + ', ' + target.z.toFixed(1) + '.';
  systemMessage(room, null, text, true);
  room.agents.record('command:spawnbot', { by: client.id, botId: bot.id, target: [target.x, groundY, target.z] });
  return { handled: true, command: 'spawnbot', ok: true, bot, message: text };
}

// Returns {handled:true, command, ok, ...}; non-slash text is not handled here.
function handleChatCommand(room, client, text, payload = {}) {
  const raw = typeof text === 'string' ? text.trim() : '';
  if (!raw.startsWith('/')) return { handled: false };
  const match = /^\/([A-Za-z][A-Za-z0-9_-]*)(?:\s+([\s\S]*))?$/.exec(raw);
  if (!match) {
    systemMessage(room, client, 'Unknown command. Try /help.');
    return { handled: true, command: null, ok: false, reason: 'unknown_command' };
  }
  const command = match[1].toLowerCase(), args = (match[2] || '').trim();
  if (command === 'spawnbot') return spawnBotCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'help') {
    const message = 'Commands: /spawnbot [name] - spawn a bot on the ground you are looking at. /help - show this.';
    systemMessage(room, client, message);
    return { handled: true, command: 'help', ok: true, message };
  }
  const message = 'Unknown command "/' + command + '". Try /help.';
  systemMessage(room, client, message);
  return { handled: true, command, ok: false, reason: 'unknown_command', message };
}

module.exports = { handleChatCommand, groundHeightAt, pointInPoly, readTarget, DEFAULT_SPAWN_NAME, SPAWN_REACH, GROUND_TOLERANCE };
