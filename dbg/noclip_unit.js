'use strict';
// /noclip inspection protection: while a human is in noclip they are invisible
// to bot perception/combat targeting and invincible to every authoritative
// damage path (bullets pass through, melee is refused, state-sync can't lower
// vitals/kill). Toggling off restores visibility and normal damage; leaving /
// reconnecting never persists noclip.
const { Room } = require('../server/room');
const commands = require('../server/commands');
const FLAT = 5, flat = () => FLAT;
let failures = 0;
function check(name, ok, detail) {
  if (!ok) failures++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || detail === undefined ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 1600); } catch (e) { return String(detail); } })()));
}
function mk(name) {
  const r = new Room(name); clearInterval(r.timer); r.broadcast = () => {};
  r.enableWorldView({ heightAt: flat, resources: [], trees: [], hemp: [], berries: [] });
  return r;
}
let humanSeq = 0;
function addHuman(r, opts = {}) {
  const id = 'human' + String(++humanSeq).padStart(3, '0');
  const c = { id, name: 'Watcher', color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: 'Watcher', guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null,
    send(m) { this.sent.push(m); } };
  r.join(c); c.sent.length = 0;
  const x = opts.x === undefined ? 3 : opts.x, z = opts.z === undefined ? 0 : opts.z;
  r.playerState(c, { state: { x, y: FLAT, z, yaw: 0, headYaw: 0, pitch: 0, tool: 'rock', health: opts.health === undefined ? 100 : opts.health, hunger: 100, water: 100 } });
  return c;
}
function spawnGunner(r, id, x, z, tool, items) {
  const p = r.spawnBot({ id, name: id, teamId: 'red', position: [x, FLAT, z], loadout: { tool, items } });
  if (!p) throw new Error('spawn failed ' + id);
  return r.agents.get(id);
}
const r = mk('noclip_probe');
const bot = spawnGunner(r, 'red-1', 0, 0, 'uzi', [{ id: 'uzi', count: 1 }, { id: '9mm_bullets', count: 12 }, { id: 'rock', count: 1 }]);
const c = addHuman(r, { x: 3, z: 0 });
bot.player.ready = true;

// ---- visible before noclip: a real bot hostile scan sees the human ---------
r.playerState(c, { state: { x: 3, y: FLAT, z: 0, yaw: 0, headYaw: 0, pitch: 0, tool: 'rock', health: 80, hunger: 100, water: 100 } });
const hostBefore = r.worldView.hostiles('red-1', { radius: 20 }) || [];
const nearBefore = r.worldView.nearbyPlayers('red-1', { radius: 20 }) || [];
check('baseline: an armed bot sees the ready human through the ordinary hostile scan (and nearbyPlayers snapshot)',
  hostBefore.some((e) => e.id === c.id) && nearBefore.some((e) => e.id === c.id) && c.player.health === 80,
  { hostBefore: hostBefore.map((e) => e.id), nearBefore: nearBefore.map((e) => e.id), health: c.player.health });

// ---- toggle /noclip --------------------------------------------------------
const frames = []; r.broadcast = (m) => frames.push(m);
c.sent.length = 0;
const on = commands.handleChatCommand(r, c, '/noclip');
check('/noclip turns on server-owned noclip: player.noclip=true, full vitals, noclip packet + player:state broadcast, message says invisible & invincible',
  on.ok === true && on.enabled === true && c.noclip === true && c.player.noclip === true && c.player.alive === true && c.player.health === 100 && c.player.hunger === 100 && c.player.water === 100
  && c.sent.some((m) => m.t === 'noclip' && m.enabled === true) && frames.some((m) => m.t === 'player:state' && m.state && m.state.id === c.id && m.state.noclip === true && m.state.health === 100)
  && /invisible to bots and invincible/i.test(on.message), { on, noclip: c.player.noclip, frames: frames.length });

// ---- invisible to bots -----------------------------------------------------
const hostAfter = r.worldView.hostiles('red-1', { radius: 20 }) || [];
const nearAfter = r.worldView.nearbyPlayers('red-1', { radius: 20 }) || [];
check('while noclip: bot hostiles() and nearbyPlayers/snapshot no longer return the human at the same close visible spot',
  hostAfter.length === 0 && nearAfter.length === 0, { hostAfter: hostAfter.map((e) => e.id), nearAfter: nearAfter.map((e) => e.id) });

// ---- invincible: bullets pass through --------------------------------------
bot.player.tool = 'uzi'; bot.loadout.tool = 'uzi';
bot.player.ready = true;
bot.player.yaw = -Math.PI / 2; bot.player.headYaw = -Math.PI / 2; bot.player.pitch = Math.atan2((FLAT + 1.1) - (FLAT + 1.52), 3);
const shot = r.fireGunFor(bot, { weapon: 'uzi', seq: 1 });
check('while noclip: a real bot gun shot at the human\'s exact body is accepted but passes through (hit:false, no health change)',
  shot.accepted === true && shot.hit === false && c.player.health === 100 && c.player.alive === true, { shot, health: c.player.health });

// ---- invincible: melee refused --------------------------------------------
bot.player.tool = 'rock'; bot.loadout.tool = 'rock';
const melee = r.applyToolHit(bot, c.id, 'rock');
check('while noclip: authoritative melee hit is refused as invulnerable, health stays 100',
  melee.ok === false && melee.reason === 'invulnerable' && c.player.health === 100 && c.player.alive === true, melee);

// ---- invincible: owner state sync cannot lower vitals or kill --------------
r.playerState(c, { state: { x: 3, y: FLAT, z: 0, yaw: 0, headYaw: 0, pitch: 0, tool: 'rock', health: 3, hunger: 0, water: 0 } });
check('while noclip: hostile/debug owner player:state (health 3, hunger 0, water 0) is ignored — health/hunger/water stay 100, alive remains true, diedAt null',
  c.player.health === 100 && c.player.hunger === 100 && c.player.water === 100 && c.player.alive === true && c.player.diedAt === null, { health: c.player.health, hunger: c.player.hunger, water: c.player.water, alive: c.player.alive });

// ---- disable restores normal visibility + vulnerability --------------------
frames.length = 0; c.sent.length = 0;
const off = commands.handleChatCommand(r, c, '/noclip');
const hostRestored = r.worldView.hostiles('red-1', { radius: 20 }) || [];
check('/noclip again turns protection off: noclip=false, packet sent, message says bots can see/hurt again, hostiles sees the human again',
  off.ok === true && off.enabled === false && c.noclip === false && c.player.noclip === false && c.sent.some((m) => m.t === 'noclip' && m.enabled === false)
  && /bots can see and hurt you again/i.test(off.message) && hostRestored.some((e) => e.id === c.id), { off, hostRestored: hostRestored.map((e) => e.id) });

// After disabling, ordinary damage paths work again (state sync lowers health).
r.playerState(c, { state: { x: 3, y: FLAT, z: 0, yaw: 0, headYaw: 0, pitch: 0, tool: 'rock', health: 64, hunger: 90, water: 90 } });
const melee2 = r.applyToolHit(bot, c.id, 'rock');
check('after noclip off: normal vulnerability returns — state-sync health drop applies, melee hits again, alive unchanged',
  c.player.health === 64 - (melee2.ok ? (melee2.damage || 0) : 0) && c.player.health < 64 && melee2.ok === true && c.player.alive === true,
  { health: c.player.health, melee2 });

// ---- noclip does not persist across disconnect/reconnect -------------------
commands.handleChatCommand(r, c, '/noclip');
const had = c.player.noclip === true;
r.leave(c);
check('leaving while in noclip clears the flag on the profile/world player (a reconnect starts visible and vulnerable)',
  had && c.player.noclip === false && !r.world.players.has(c.id), { had, noclip: c.player.noclip, present: r.world.players.has(c.id) });

// ---- reconnect with same token also resets noclip -------------------------
{
  const r2 = mk('noclip_reconnect');
  const c1 = addHuman(r2, { x: 4, z: 0 });
  const token = c1.playerToken;
  commands.handleChatCommand(r2, c1, '/noclip');
  r2.leave(c1);
  const c2 = { id: 'human_re', name: 'Watcher', color: '#4f8fc0', guestId: 'human_re', remoteAddress: '127.0.0.1', guestName: 'Watcher', guestColor: '#4f8fc0', tokenRequested: token, requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  r2.join(c2);
  check('a new client restoring the same profile token gets player.noclip=false (never persisted in inspection mode)',
    c2.player.noclip === false && c2.noclip !== true, { noclip: c2.player.noclip, clientNoclip: c2.noclip });
}

console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
process.exit(failures ? 1 : 0);
