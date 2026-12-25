'use strict';
// Owner-feedback commands/crafting unit + CLI probe (no browser needed).
// Covers:
//   /team_create [size] [name]  - operator gate, defaults, line geometry,
//                                 team assignment, starter kit, validation,
//                                 bot-slot limit and no-partial-spawn rollback
//   /stopserver                 - plain Room never exits; app.js room callback
//                                 chain; real CLI child process saves+exits via
//                                 the existing graceful dustShutdown() path
//   recipes/categories          - bow 200 wood + 50 cloth; arrow 25 wood +
//                                 10 stone for 2; furnace/chest/small_chest in
//                                 Items; dynamic crafting UI table check
// Run from the repository root: node dbg/owner_feedback_commands_unit.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Room } = require('../server/room');
const { createDustServer } = require('../server/app');
const rules = require('../shared/game-rules');
const terrain = require('../shared/terrain-height');
const commands = require('../server/commands');
const { ARROW_EYE_HEIGHT, BACKPACK_SLOTS } = require('../server/config');

const ROOT = path.join(__dirname, '..');
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(detail); } })()));
}
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chats = (c) => c.sent.filter((m) => m.t === 'chat');
const systems = (c) => chats(c).filter((m) => m.system === true);

let humanSeq = 0;
const rooms = [];
function makeRoom(name) {
  const r = new Room(name); clearInterval(r.timer); rooms.push(r);
  return r;
}
function human(room, name, opts = {}) {
  humanSeq++;
  const id = 'puc' + String(humanSeq).padStart(5, '0');
  const c = { id, name, color: '#4f8fc0', guestId: id, remoteAddress: opts.remoteAddress || '127.0.0.1', guestName: name, guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null,
    send(m) { this.sent.push(m); } };
  room.join(c); c.sent.length = 0;
  Object.assign(c.player, { x: 210.62, y: 96.45, z: 115.06, yaw: -Math.PI / 2, headYaw: -Math.PI / 2, pitch: 0, ready: true, alive: true, health: 100 });
  return c;
}
function aimAt(c, target) {
  const p = c.player, eye = [p.x, p.y + ARROW_EYE_HEIGHT, p.z];
  const dx = target[0] - eye[0], dy = target[1] - eye[1], dz = target[2] - eye[2];
  p.yaw = p.headYaw = Math.atan2(-dx, -dz);
  p.pitch = Math.max(-1.6, Math.min(1.6, Math.atan2(dy, Math.hypot(dx, dz))));
  return { dx, dz, horizontal: Math.hypot(dx, dz), distance: Math.hypot(dx, dy, dz) };
}
function groundTarget(c, ahead = 6, right = 0) {
  const p = c.player, fx = -Math.sin(p.headYaw), fz = -Math.cos(p.headYaw), rx = Math.cos(p.headYaw), rz = -Math.sin(p.headYaw);
  const x = p.x + fx * ahead + rx * right, z = p.z + fz * ahead + rz * right;
  return [x, commands.groundHeightAt(null, x, z), z];
}
function placeAt(c, x, z) {
  c.player.x = x; c.player.z = z; c.player.y = terrain.sampleTerrain(x, z);
  return [x, c.player.y, z];
}

// ---- Minimal dependency-free raw WebSocket client (same pattern as persistence_unit) ----
function encodeClientFrame(text) {
  const payload = Buffer.from(text);
  const mask = crypto.randomBytes(4);
  let header;
  if (payload.length < 126) { header = Buffer.allocUnsafe(2); header[1] = 0x80 | payload.length; }
  else if (payload.length < 65536) { header = Buffer.allocUnsafe(4); header[1] = 0x80 | 126; header.writeUInt16BE(payload.length, 2); }
  else { header = Buffer.allocUnsafe(10); header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(payload.length), 2); }
  header[0] = 0x80 | 0x1;
  const masked = Buffer.allocUnsafe(payload.length);
  for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i & 3];
  return Buffer.concat([header, mask, masked]);
}
function wsConnect(port, query) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    let buffer = Buffer.alloc(0), upgraded = false, settled = false;
    const client = {
      socket, msgs: [], waiters: [], closed: false,
      send(obj) { if (!socket.destroyed) socket.write(encodeClientFrame(JSON.stringify(obj))); },
      op(op, payload) { this.send({ t: 'op', op, ...(payload || {}) }); },
      destroy() { try { socket.destroy(); } catch (e) { /* ignore */ } },
      waitFor(pred, label = 'message', ms = 6000) {
        const existing = client.msgs.find(pred);
        if (existing) return Promise.resolve(existing);
        return new Promise((res, rej) => {
          const w = { pred, label, res, rej, done: false };
          w.timer = setTimeout(() => { w.done = true; const i = client.waiters.indexOf(w); if (i >= 0) client.waiters.splice(i, 1); rej(new Error('timeout waiting for ' + label + '; recent types=' + client.msgs.slice(-6).map((m) => m.t).join(','))); }, ms);
          client.waiters.push(w);
        });
      },
      waitType(t, ms = 6000) { return this.waitFor((m) => m && m.t === t, t, ms); },
    };
    function deliver(msg) {
      client.msgs.push(msg);
      for (const w of [...client.waiters]) if (!w.done && w.pred(msg)) {
        w.done = true; clearTimeout(w.timer);
        const i = client.waiters.indexOf(w); if (i >= 0) client.waiters.splice(i, 1);
        w.res(msg);
      }
    }
    socket.on('connect', () => {
      const key = crypto.randomBytes(16).toString('base64');
      socket.write('GET /ws?' + query + ' HTTP/1.1\r\nHost: 127.0.0.1:' + port + '\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ' + key + '\r\nSec-WebSocket-Version: 13\r\n\r\n');
    });
    socket.on('error', (e) => { if (!settled) { settled = true; reject(e); } });
    socket.on('close', () => {
      client.closed = true;
      for (const w of [...client.waiters]) if (!w.done) { w.done = true; clearTimeout(w.timer); w.rej(new Error('socket closed while waiting for ' + w.label)); }
    });
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!upgraded) {
        const idx = buffer.indexOf('\r\n\r\n'); if (idx < 0) return;
        const head = buffer.subarray(0, idx).toString('latin1');
        if (!/^HTTP\/1\.1 101/.test(head)) { settled = true; reject(new Error('upgrade failed: ' + head)); return; }
        upgraded = true; settled = true; buffer = buffer.subarray(idx + 4); resolve(client);
      }
      while (true) {
        if (buffer.length < 2) return;
        const b0 = buffer[0], b1 = buffer[1]; let len = b1 & 0x7f, off = 2;
        if (len === 126) { if (buffer.length < 4) return; len = buffer.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buffer.length < 10) return; len = Number(buffer.readBigUInt64BE(2)); off = 10; }
        if (buffer.length < off + len) return;
        const opcode = b0 & 0x0f, payload = buffer.subarray(off, off + len);
        buffer = buffer.subarray(off + len);
        if (opcode === 0x1) { let msg; try { msg = JSON.parse(payload.toString('utf8')); } catch (e) { continue; } deliver(msg); }
        else if (opcode === 0x8) { try { socket.end(); } catch (e) { /* ignore */ } return; }
      }
    });
  });
}
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

(async () => {
  let cliChild = null;
  let cliTmp = null;
  const inProcServers = [];
  try {
    // ================= 1. Recipes / categories =============================
    const recipe = (id) => rules.CRAFT_RECIPES.find((r) => r.id === id);
    const bow = recipe('bow'), arrow = recipe('arrow');
    check('bow recipe: 200 Wood + 50 Cloth -> 1 Bow, Weapons category, ordinary 5 s craft time',
      !!bow && bow.id === 'bow' && bow.label === 'Bow' && bow.outId === 'bow' && bow.outCount === 1 && bow.category === 'weapons' &&
      JSON.stringify(bow.cost) === '{"wood":200,"cloth":50}' && bow.timeMs === rules.CRAFT_DEFAULT_TIME_MS &&
      !!rules.ITEMS.bow && rules.ITEMS.bow.name === 'Bow', bow);
    check('arrow recipe: 25 Wood + 10 Stone -> 2 Arrows, Ammo category, ordinary 5 s craft time',
      !!arrow && arrow.id === 'arrow' && arrow.label === 'Arrow' && arrow.outId === 'arrow' && arrow.outCount === 2 && arrow.category === 'ammo' &&
      JSON.stringify(arrow.cost) === '{"wood":25,"stone":10}' && arrow.timeMs === rules.CRAFT_DEFAULT_TIME_MS &&
      !!rules.ITEMS.arrow && rules.ITEMS.arrow.name === 'Arrow', arrow);
    const inCat = (id) => rules.CRAFT_RECIPES.filter((r) => r.category === id).map((r) => r.id);
    const catIds = rules.CRAFT_CATEGORIES.map((c) => c.id);
    const itemsCat = inCat('items'), constructionCat = inCat('construction'), weaponsCat = inCat('weapons'), ammoCat = inCat('ammo');
    check('Furnace, Chest and Small Chest are Items-tab recipes; Construction keeps only real building pieces (plan/hammer/ladder/lock/doors/cupboard)',
      ['furnace', 'chest', 'small_chest'].every((id) => itemsCat.includes(id)) &&
      ['chest', 'small_chest', 'furnace'].every((id) => !constructionCat.includes(id)) &&
      ['build_plan', 'hammer', 'ladder', 'code_lock', 'door', 'metal_door', 'armored_door', 'tool_cupboard'].every((id) => constructionCat.includes(id)) &&
      JSON.stringify(itemsCat) === '["furnace","sleeping_bag","chest","small_chest"]' &&
      JSON.stringify(constructionCat) === '["build_plan","hammer","ladder","code_lock","door","metal_door","armored_door","tool_cupboard"]',
      { itemsCat, constructionCat });
    check('bow is in Weapons and arrow is in Ammo alongside the existing firearms/ammunition; every recipe has a known category and real output item, with unique ids',
      weaponsCat.includes('bow') && ['rifle', 'uzi', 'c4'].every((id) => weaponsCat.includes(id)) &&
      ammoCat.includes('arrow') && ['gunpowder', '9mm', 'rifle_ammo'].every((id) => ammoCat.includes(id)) &&
      rules.CRAFT_RECIPES.length === 27 && new Set(rules.CRAFT_RECIPES.map((r) => r.id)).size === 27 &&
      rules.CRAFT_RECIPES.every((r) => catIds.includes(r.category) && !!rules.ITEMS[r.outId] && r.outCount >= 1 && r.timeMs === rules.CRAFT_DEFAULT_TIME_MS) &&
      catIds.join(',') === 'items,tools,construction,clothing,ammo,medical,weapons,miscellaneous',
      { weaponsCat, ammoCat, count: rules.CRAFT_RECIPES.length, cats: catIds });
    // The crafting UI renders the shared table dynamically (no parallel list):
    // nav from CRAFT_CATEGORIES and cards filtered by recipe.category.
    const craftSrc = fs.readFileSync(path.join(ROOT, 'client', 'stages', '08a-crafting.js'), 'utf8');
    check('crafting UI renders categories and recipes dynamically from the shared CRAFT_CATEGORIES/CRAFT_RECIPES tables (no hardcoded recipe or category list)',
      craftSrc.includes('CRAFT_CATEGORIES.map(') && craftSrc.includes("filter((x) => x.r.category === active.id)") &&
      craftSrc.includes('data-recipe="') && craftSrc.includes('recipe.outCount') && !/id:\s*'bow'/.test(craftSrc) && !/id:\s*'furnace'/.test(craftSrc),
      { hasMap: craftSrc.includes('CRAFT_CATEGORIES.map(') });
    // Bots keep resolving recipes by id (not by category), so moving items and
    // adding bow/arrow needs no bot change: static sanity on the lookups.
    const actionsSrc = fs.readFileSync(path.join(ROOT, 'server', 'agents', 'actions.js'), 'utf8');
    check('bot/server crafting resolves recipes by id from the same shared table (bow/arrow craftable without category coupling)',
      actionsSrc.includes('rules.CRAFT_RECIPES.find((r) => r.id ===') &&
      ['bow', 'arrow'].every((id) => { const r = recipe(id); return !!r && r.outId === id && !!rules.ITEMS[r.outId]; }),
      { bow: bow && bow.id, arrow: arrow && arrow.id });

    // ================= 2. /team_create =====================================
    // 2a. Help advertises both new operator commands.
    {
      const rHelp = makeRoom('uc_help');
      const alice = human(rHelp, 'Alice');
      rHelp.handleOp(alice, { op: 'chat:send', text: '/help' });
      const help = systems(alice)[0];
      check('/help advertises /team_create [size] [name] and /stopserver alongside /spawnbot',
        !!help && help.text.includes('/team_create [size] [name]') && help.text.includes('/stopserver') && help.text.includes('/spawnbot [name]') &&
        /team \[name\]/.test(help.text) && help.text.includes('64-bot') && rHelp.chatLog.length === 0 && rHelp.agents.bots.size === 0, help);
    }

    // 2b. Operator gate: remote regular players get the private refusal before
    // any parsing/spawn/shutdown callback (existing slash-command gate).
    {
      const rGate = makeRoom('uc_team_gate');
      const alice = human(rGate, 'Alice'), remote = human(rGate, 'Remote', { remoteAddress: '203.0.113.7' });
      const target = groundTarget(remote, 8, 0); aimAt(remote, target);
      let shutdownCalls = 0;
      rGate.requestServerShutdown = () => { shutdownCalls++; return { ok: true, scheduled: true }; };
      remote.sent.length = 0;
      rGate.handleOp(remote, { op: 'chat:send', text: '/team_create 2 Sneaky', target });
      const gateTeam = systems(remote);
      remote.sent.length = 0;
      rGate.handleOp(remote, { op: 'chat:send', text: '/stopserver' });
      const gateStop = systems(remote);
      check('/team_create and /stopserver are operator-only: a regular player is refused privately before any bot spawn or shutdown callback',
        gateTeam.length === 1 && /Operators only/.test(gateTeam[0].text) && gateStop.length === 1 && /Operators only/.test(gateStop[0].text) &&
        rGate.agents.bots.size === 0 && rGate.agents.nextBotSeq === 1 && shutdownCalls === 0 && chats(alice).length === 0 && rGate.chatLog.length === 0,
        { gateTeam, gateStop, bots: rGate.agents.bots.size, shutdownCalls });
    }

    // 2c. Successful team: line perpendicular to the view, centred on the
    // aimed ground point, all real spawnBot actors on the requested team with
    // the ordinary Rock + Torch starter kit.
    {
      const r = makeRoom('uc_team_success');
      const alice = human(r, 'Alice'), bob = human(r, 'Bob');
      const target = groundTarget(alice, 12, 0); const aim = aimAt(alice, target);
      alice.sent.length = 0; bob.sent.length = 0;
      const res = commands.handleChatCommand(r, alice, '/team_create 3 Red', { target });
      const recs = ['bot-1', 'bot-2', 'bot-3'].map((id) => r.agents.get(id));
      const teamId = 'Red';
      const fx = -Math.sin(alice.player.headYaw), fz = -Math.cos(alice.player.headYaw);
      const rx = Math.cos(alice.player.headYaw), rz = -Math.sin(alice.player.headYaw);
      const spacing = commands.TEAM_LINE_SPACING;
      let geometryOk = true, kitOk = true, faceOk = true;
      const positions = [];
      for (let i = 0; i < 3; i++) {
        const rec = recs[i]; if (!rec) { geometryOk = false; kitOk = false; continue; }
        const live = rec.player;
        const offset = (i - 1) * spacing;
        const ex = target[0] + rx * offset, ez = target[2] + rz * offset, ey = terrain.sampleTerrain(ex, ez);
        positions.push({ x: live.x, y: live.y, z: live.z, ex, ey, ez });
        if (!near(live.x, ex, 1e-9) || !near(live.z, ez, 1e-9) || !near(live.y, ey, 1e-9) || !near(live.y, commands.groundHeightAt(r, ex, ez), 1e-9) || Math.abs(live.y - ey) > 0.05) geometryOk = false;
        const stocked = rec.inventory.filter(Boolean);
        if (!(rec.inventory.length === BACKPACK_SLOTS && rec.inventory[24] && rec.inventory[24].id === 'rock' && rec.inventory[24].count === 1 &&
          rec.inventory[25] && rec.inventory[25].id === 'torch' && rec.inventory[25].count === 1 &&
          stocked.length === 2 && stocked.every((s) => s.id === 'rock' || s.id === 'torch') &&
          live.tool === 'rock' && live.isBot === true && live.alive === true && live.health === 100 && live.ready === true &&
          !r.clients.has(rec.id) && rec._extra.spawnedBy === alice.id)) kitOk = false;
        const bfx = -Math.sin(live.yaw), bfz = -Math.cos(live.yaw);
        const tdx = alice.player.x - live.x, tdz = alice.player.z - live.z, tlen = Math.hypot(tdx, tdz);
        if (!((bfx * tdx + bfz * tdz) / tlen > 0.9999)) faceOk = false;
      }
      // Line runs along the right vector (perpendicular to the view) and is
      // centred on the aimed target: endpoints span (n-1)*spacing around it.
      const p0 = recs[0] && recs[0].player, p2 = recs[2] && recs[2].player;
      const line = p0 && p2 ? { dx: p2.x - p0.x, dz: p2.z - p0.z } : null;
      const lineLen = line ? Math.hypot(line.dx, line.dz) : 0;
      const alongView = line ? (line.dx * fx + line.dz * fz) / (lineLen || 1) : 1;
      const alongRight = line ? (line.dx * rx + line.dz * rz) / (lineLen || 1) : 0;
      const midX = p0 && p2 ? (p0.x + p2.x) / 2 : NaN, midZ = p0 && p2 ? (p0.z + p2.z) / 2 : NaN;
      check('/team_create 3 Red spawns three ordinary spawnBot actors at the exact perpendicular line slots centred on the aimed ground point (1.4 m spacing, 2.8 m end to end)',
        res.handled === true && res.ok === true && res.teamId === 'Red' && res.size === 3 && res.botIds.join(',') === 'bot-1,bot-2,bot-3' &&
        r.agents.bots.size === 3 && recs.every(Boolean) && recs.map((x) => x.player.name).join('|') === 'Red 1|Red 2|Red 3' &&
        geometryOk && Math.abs(alongView) < 1e-9 && Math.abs(alongRight) > 0.999999 && near(lineLen, 2 * spacing, 1e-9) &&
        near(midX, target[0], 1e-9) && near(midZ, target[2], 1e-9) &&
        aim.distance < commands.SPAWN_REACH,
        { res: { ok: res.ok, teamId: res.teamId, botIds: res.botIds, reason: res.reason }, positions, target, line, alongView, alongRight });
      check('each /team_create bot is assigned exactly to team "Red", is a live Rock + Torch starter bot, faces its spawner and records the operator as spawner',
        recs.every((rec) => rec && rec.player.teamId === teamId && rec.player.tool === 'rock') && kitOk && faceOk &&
        new Set(recs.map((rec) => rec.player.teamId)).size === 1, { teamIds: recs.map((x) => x && x.player.teamId), kitOk, faceOk });
      const success = systems(alice)[0], bobSuccess = systems(bob)[0];
      check('team creation broadcasts one marked Dust system line (also in the bounded chat log) naming the team, size and every bot; the typed slash command is never echoed as chat',
        !!success && success === bobSuccess && success.system === true && success.from === 'server' && success.name === 'Dust' && success.text === res.message &&
        success.text.includes('Created team "Red" with 3 bots') && success.text.includes('Red 1 (bot-1)') && success.text.includes('Red 2 (bot-2)') && success.text.includes('Red 3 (bot-3)') &&
        success.text.includes(target[0].toFixed(1)) && success.text.includes(target[2].toFixed(1)) && success.text.includes('Rock + Torch') &&
        r.chatLog.length === 1 && r.chatLog[0].system === true && r.chatLog[0].text === success.text &&
        !chats(alice).some((m) => m.text === '/team_create 3 Red') && !chats(bob).some((m) => m.text.includes('/team_create')),
        { success, bobSuccess, log: r.chatLog });
      // Team id is consistent with /team's own validation: reassigning via /team
      // to the same 1-24 [A-Za-z0-9_-] id is accepted.
      alice.sent.length = 0;
      const reassign = commands.handleChatCommand(r, alice, '/team bot-2 Red', {});
      check('the created team id is accepted by the existing /team command (same 1-24 [A-Za-z0-9_-] rule) and team membership is replicated on the bot',
        reassign.ok === true && reassign.teamId === 'Red' && r.agents.get('bot-2').player.teamId === 'Red' &&
        commands.parseTeamCreateArgs('2 Red').ok === true && commands.parseTeamCreateArgs('2 Red!').reason === 'bad_name' &&
        commands.parseTeamCreateArgs('2 ' + 'A'.repeat(24)).ok === true && commands.parseTeamCreateArgs('2 ' + 'A'.repeat(25)).reason === 'bad_name',
        { reassign, parsed: commands.parseTeamCreateArgs('2 Red') });
      // Spawn geometry/validation is the same shared /spawnbot path: the new
      // bots are ordinary durable bot records (export/restore facts).
      const exported = r.exportState();
      const saved = exported.agents.bots.filter((b) => ['bot-1', 'bot-2', 'bot-3'].includes(b.id));
      check('team bots persist through the ordinary agents export as team "Red" with Rock + Torch loadouts (no parallel spawn path)',
        saved.length === 3 && saved.every((b) => b.teamId === 'Red' && b.loadout.tool === 'rock' && b.loadout.items.filter(Boolean).map((s) => s.id).sort().join(',') === 'rock,torch') &&
        saved.map((b) => b.name).sort().join('|') === 'Red 1|Red 2|Red 3', saved.map((b) => ({ id: b.id, name: b.name, teamId: b.teamId })));
    }

    // 2d. Defaults and optional name: /team_create (4 Squad), /team_create Blue
    // (4 Blue), size-only /team_create 2 (2 Squad), long 24-char team id.
    {
      const r = makeRoom('uc_team_defaults');
      const alice = human(r, 'Alice');
      const target = groundTarget(alice, 14, 0); aimAt(alice, target);
      const r1 = commands.handleChatCommand(r, alice, '/team_create', { target });
      const r2 = commands.handleChatCommand(r, alice, '/team_create Blue', { target });
      const r3 = commands.handleChatCommand(r, alice, '/team_create 2', { target });
      const names = [...r.agents.bots.values()].map((b) => b.player.name);
      check('/team_create defaults: no args = 4 bots on team "Squad" named Squad 1..4; a name only = default size; a size only = default "Squad" name',
        r1.ok === true && r1.teamId === 'Squad' && r1.size === 4 && r2.ok === true && r2.teamId === 'Blue' && r2.size === 4 && r3.ok === true && r3.teamId === 'Squad' && r3.size === 2 &&
        names.join('|') === 'Squad 1|Squad 2|Squad 3|Squad 4|Blue 1|Blue 2|Blue 3|Blue 4|Squad 1|Squad 2' &&
        r.agents.bots.size === 10 && [...r.agents.bots.values()].every((b) => b.player.teamId === b.player.name.split(' ')[0]),
        { r1: { ok: r1.ok, teamId: r1.teamId, size: r1.size, reason: r1.reason }, r2: { ok: r2.ok, teamId: r2.teamId, size: r2.size }, r3: { ok: r3.ok, teamId: r3.teamId, size: r3.size }, names });
    }
    {
      const r = makeRoom('uc_team_long_name');
      const alice = human(r, 'Alice');
      const target = groundTarget(alice, 12, 0); aimAt(alice, target);
      const longName = 'Team_' + 'A'.repeat(19); // 24 chars: /team's maximum
      const res = commands.handleChatCommand(r, alice, '/team_create 2 ' + longName, { target });
      const recs = [...r.agents.bots.values()];
      const names = recs.map((b) => b.player.name);
      check('a maximum-length 24-char team id is kept in full on the replicated team; the 18-char bot display names keep unique " 1"/" 2" suffixes',
        longName.length === 24 && res.ok === true && res.teamId === longName && recs.length === 2 && recs.every((b) => b.player.teamId === longName) &&
        names.every((nm) => nm.length <= 18 && (nm.endsWith(' 1') || nm.endsWith(' 2'))) &&
        names[0] !== names[1] && names[0].endsWith(' 1') && names[1].endsWith(' 2') &&
        commands.handleChatCommand(r, alice, '/team bot-1 ' + longName, {}).ok === true,
        { longName, res: { ok: res.ok, reason: res.reason, teamId: res.teamId && res.teamId.length }, names });
    }

    // 2e. Invalid size / invalid name: targeted private refusal, zero side effects.
    {
      const r = makeRoom('uc_team_invalid_args');
      const alice = human(r, 'Alice'), bob = human(r, 'Bob');
      const target = groundTarget(alice, 12, 0); aimAt(alice, target);
      const badSizes = ['0', '-2', '1.5', '65', '4x', '+3'];
      let sizeOk = true; const sizeRows = [];
      for (const tok of badSizes) {
        alice.sent.length = 0;
        const res = commands.handleChatCommand(r, alice, '/team_create ' + tok + ' Red', { target });
        const msg = systems(alice);
        sizeRows.push({ tok, ok: res.ok, reason: res.reason, msgs: msg.map((m) => m.text) });
        if (!(res.handled === true && res.ok === false && /Bad team size/.test(res.reason || '') && msg.length === 1 && /Bad team size/.test(msg[0].text) && /whole number from 1 to 64/.test(msg[0].text))) sizeOk = false;
      }
      const badNames = ['Bad name', 'bad!name', 'bad.name', 'x'.repeat(25), '<b>x</b>', 'two  spaces'];
      let nameOk = true; const nameRows = [];
      for (const nm of badNames) {
        alice.sent.length = 0;
        const res = commands.handleChatCommand(r, alice, '/team_create 2 ' + nm, { target });
        const msg = systems(alice);
        nameRows.push({ nm, ok: res.ok, reason: res.reason });
        if (!(res.handled === true && res.ok === false && /Bad team name/.test(res.reason || '') && msg.length === 1 && /Bad team name/.test(msg[0].text) && /1-24 letters, digits, _ or -/.test(msg[0].text))) nameOk = false;
      }
      check('/team_create rejects invalid sizes (0, negative, fractional, >64, junk, signed) and invalid team names (spaces, punctuation, >24, markup) privately with zero bots spawned',
        sizeOk && nameOk && r.agents.bots.size === 0 && r.agents.nextBotSeq === 1 && r.chatLog.length === 0 && chats(bob).length === 0,
        { sizeRows, nameRows, bots: r.agents.bots.size, nextSeq: r.agents.nextBotSeq });
      check('pure parseTeamCreateArgs: first numeric-leading token is the size, remaining tokens are the name; defaults are 4 / Squad',
        JSON.stringify(commands.parseTeamCreateArgs('')) === JSON.stringify({ ok: true, size: 4, teamId: 'Squad', defaultName: true }) &&
        JSON.stringify(commands.parseTeamCreateArgs('6')) === JSON.stringify({ ok: true, size: 6, teamId: 'Squad', defaultName: true }) &&
        JSON.stringify(commands.parseTeamCreateArgs('Alpha')) === JSON.stringify({ ok: true, size: 4, teamId: 'Alpha', defaultName: false }) &&
        JSON.stringify(commands.parseTeamCreateArgs('6 Alpha_2')) === JSON.stringify({ ok: true, size: 6, teamId: 'Alpha_2', defaultName: false }) &&
        commands.parseTeamCreateArgs('0 Alpha').reason === 'bad_size' && commands.parseTeamCreateArgs('2 Bad name').reason === 'bad_name',
        { a: commands.parseTeamCreateArgs(''), b: commands.parseTeamCreateArgs('Alpha'), c: commands.parseTeamCreateArgs('6 Alpha_2') });
    }

    // 2f. Same reach/alignment/ground/alive validation as /spawnbot.
    {
      const r = makeRoom('uc_team_validation');
      const alice = human(r, 'Alice'), bob = human(r, 'Bob');
      const target = groundTarget(alice, 8, 0);
      const rows = {};
      const run = (key, text, payload) => { alice.sent.length = 0; const res = commands.handleChatCommand(r, alice, text, payload || {}); rows[key] = { ok: res.ok, reason: res.reason, msgs: systems(alice).map((m) => m.text) }; return res; };
      run('noTarget', '/team_create 2 Blue', {});
      alice.player.headYaw = alice.player.yaw = Math.atan2(-(-1), -0); alice.player.pitch = 0; // face away from the +x target
      run('notAiming', '/team_create 2 Blue', { target });
      const far = groundTarget(alice, 130, 0); const farAim = aimAt(alice, far);
      run('tooFar', '/team_create 2 Blue', { target: far });
      const bogus = [target[0], target[1] + 1.2, target[2]]; aimAt(alice, bogus);
      run('notGround', '/team_create 2 Blue', { target: bogus });
      aimAt(alice, target); alice.player.alive = false; alice.player.health = 0;
      run('dead', '/team_create 2 Blue', { target });
      Object.assign(alice.player, { alive: true, health: 100 }); aimAt(alice, target);
      check('/team_create reuses the /spawnbot target validation: aim hint, view alignment, 120 m reach, solid-ground tolerance and alive check all refuse privately with no bots spawned',
        /Aim at the ground, then use \/team_create/.test(rows.noTarget.reason || '') &&
        /Aim at the ground in front of you/.test(rows.notAiming.reason || '') &&
        farAim.distance > commands.SPAWN_REACH && /too far away/.test(rows.tooFar.reason || '') && /120/.test(rows.tooFar.reason || '') &&
        /Aim at solid ground/.test(rows.notGround.reason || '') &&
        /must be alive/.test(rows.dead.reason || '') &&
        Object.values(rows).every((x) => x.ok === false && x.msgs.length === 1) &&
        r.agents.bots.size === 0 && r.agents.nextBotSeq === 1 && r.chatLog.length === 0 && chats(bob).length === 0,
        { rows, farDistance: farAim.distance, bots: r.agents.bots.size });
    }

    // 2g. Bot-slot ceiling: remaining slots are checked before spawning; no
    // partial team on overflow and the exact remaining capacity still works.
    {
      const r = makeRoom('uc_team_cap');
      const alice = human(r, 'Alice');
      for (let i = 0; i < 62; i++) r.spawnBot({ name: 'Filler' + i, teamId: 'red', position: [210 + i * 0.01, 96, 115] });
      const target = groundTarget(alice, 10, 0); aimAt(alice, target);
      const seqBefore = r.agents.nextBotSeq;
      alice.sent.length = 0;
      const over = commands.handleChatCommand(r, alice, '/team_create 3 Blue', { target });
      const overMsgs = systems(alice);
      const afterOver = { bots: r.agents.bots.size, nextSeq: r.agents.nextBotSeq };
      alice.sent.length = 0;
      const fits = commands.handleChatCommand(r, alice, '/team_create 2 Blue', { target });
      const fitted = ['bot-63', 'bot-64'].map((id) => r.agents.get(id));
      alice.sent.length = 0;
      const full = commands.handleChatCommand(r, alice, '/team_create 1 Red', { target });
      check('/team_create validates remaining bot slots before any spawn: 3 requested with 2 free is refused with zero new bots/ids; then 2 fills exactly to the 64-bot ceiling and the 65th request is refused',
        over.ok === false && /Not enough bot slots for a team of 3: only 2 of 64 free/.test(over.reason || '') && overMsgs.length === 1 && afterOver.bots === 62 && afterOver.nextSeq === seqBefore &&
        fits.ok === true && fits.botIds.length === 2 && fitted.every((b) => b && b.player.teamId === 'Blue') && r.agents.bots.size === 64 &&
        full.ok === false && /Not enough bot slots/.test(full.reason || '') && r.agents.bots.size === 64,
        { over: over.reason, overMsgs, afterOver, seqBefore, fits: { ok: fits.ok, ids: fits.botIds, reason: fits.reason }, fitted: fitted.map((b) => b && { id: b.player.id, name: b.player.name, teamId: b.player.teamId }), full: full.reason });
    }

    // 2h. Unexpected spawn refusal mid-loop rolls back already-created bots:
    // no partial team, no lingering world players or system success line.
    {
      const r = makeRoom('uc_team_rollback');
      const alice = human(r, 'Alice');
      const target = groundTarget(alice, 12, 0); aimAt(alice, target);
      const origSpawn = r.spawnBot.bind(r);
      let calls = 0;
      r.spawnBot = (options) => { calls++; if (calls === 3) return null; return origSpawn(options); };
      alice.sent.length = 0;
      let res;
      try { res = commands.handleChatCommand(r, alice, '/team_create 4 Blue', { target }); }
      finally { r.spawnBot = origSpawn; }
      const botIds = ['bot-1', 'bot-2', 'bot-3', 'bot-4'];
      const leftovers = botIds.filter((id) => r.agents.bots.has(id) || r.world.players.has(id));
      const msgs = systems(alice);
      check('/team_create has no partial spawn: if spawnBot unexpectedly refuses the third bot, the first two are rolled back (0 bots/players left), failure is private and no success line is logged',
        res && res.handled === true && res.ok === false && /Could not spawn the whole team/.test(res.reason || '') && /no bots were added/.test(res.reason || '') &&
        calls === 3 && r.agents.bots.size === 0 && leftovers.length === 0 && r.world.players.size === 1 && r.world.players.has(alice.id) &&
        msgs.length === 1 && msgs[0].system === true && /no bots were added/.test(msgs[0].text) &&
        r.chatLog.length === 0 && !alice.sent.some((m) => m.t === 'chat' && /Created team/.test(m.text || '')),
        { res: res && { ok: res.ok, reason: res.reason }, calls, bots: r.agents.bots.size, leftovers, worldPlayers: [...r.world.players.keys()], msgs, log: r.chatLog });
    }

    // 2i. Every slot must be dry ground inside the island: aim at a valid dry
    // centre point near the eastern shoreline where a perpendicular slot falls
    // in the water; nothing spawns. A 1-bot team on the same dry point works.
    {
      const r = makeRoom('uc_team_shore');
      const alice = human(r, 'Alice');
      const cx = 2578.8, cz = 6;
      placeAt(alice, cx, 0);
      const target = [cx, terrain.sampleTerrain(cx, cz), cz];
      aimAt(alice, target);
      const centreOk = commands.validateGroundTarget(r, alice, { target }, '/team_create');
      alice.sent.length = 0;
      const bad = commands.handleChatCommand(r, alice, '/team_create 4 Coast', { target });
      const badMsgs = systems(alice);
      const dryBot = commands.handleChatCommand(r, alice, '/team_create 1 Coast', { target });
      // Slot order along the right vector: for yaw facing +z the right vector is
      // (-1, 0), so the outermost slot is at cx + 2.1 = 2580.9, z = 6 (water).
      const wetX = cx + (4 - 1) / 2 * commands.TEAM_LINE_SPACING;
      check('/team_create validates EVERY slot as dry ground inside the island: a valid dry centre whose outer perpendicular slot is underwater is refused before any spawn (no partial team)',
        centreOk.ok === true && near(target[1], terrain.sampleTerrain(cx, cz), 1e-9) &&
        bad.handled === true && bad.ok === false && /Team slot 1 of 4 is underwater or on the shoreline/.test(bad.reason || '') &&
        /no bots were spawned/.test(bad.reason || '') && !(terrain.sampleTerrain(wetX, cz) > 0) && r.agents.bots.size === 1 &&
        badMsgs.length === 1 && /dry open ground/.test(badMsgs[0].text) && r.chatLog.length === 1 && dryBot.ok === true &&
        r.agents.get('bot-1') && near(r.agents.get('bot-1').player.x, cx, 1e-9) && near(r.agents.get('bot-1').player.z, cz, 1e-9) &&
        r.agents.get('bot-1').player.teamId === 'Coast',
        { centreOk, target, wetX, wetY: terrain.sampleTerrain(wetX, cz), bad: bad.reason, badMsgs, bots: r.agents.bots.size, dry: { ok: dryBot.ok, reason: dryBot.reason, bot: dryBot.bots && dryBot.bots[0] } });
    }

    // Client sendChat: /team_create must send the strict look-ray ground target
    // exactly like /spawnbot so the server can run the same aim validation.
    {
      const mpSrc = fs.readFileSync(path.join(ROOT, 'client', 'stages', '17-loop-multiplayer.js'), 'utf8');
      const teamIdx = mpSrc.indexOf('spawnbot|team_create|spawnnode');
      const strictScreenIdx = mpSrc.indexOf('screenToGround(window.innerWidth / 2, window.innerHeight / 2, { strict: true })');
      const strictListIdx = mpSrc.indexOf('if (/^\\/(?:spawnbot|team_create|spawnnode');
      check('client sendChat attaches the strict look-ray ground target for /team_create (target regex list includes team_create before screenToGround)',
        teamIdx > 0 && strictListIdx > 0 && strictListIdx < strictScreenIdx &&
        mpSrc.includes('walkto|buildrequest|groupbuild|teambuild|buildstatus|explore') &&
        teamIdx < strictScreenIdx,
        { teamIdx, strictListIdx, strictScreenIdx });
    }

    // ================= 3. /stopserver ======================================
    // 3a. Plain Room (unit tests / embeds with no handler): never exits the
    // process; clear private reply + structured result.
    {
      const r = makeRoom('uc_stop_plain');
      const alice = human(r, 'Alice');
      let after = false;
      alice.sent.length = 0;
      r.handleOp(alice, { op: 'chat:send', text: '/stopserver' });
      after = true;
      const msgs = systems(alice);
      const direct = commands.handleChatCommand(r, alice, '/stopserver', {});
      check('/stopserver in a plain Room with no shutdown callback does NOT exit: returns {ok:false, reason:"shutdown_unavailable"} and a clear private system reply, leaving process and room untouched',
        typeof r.requestServerShutdown === 'undefined' && after === true && process.exitCode !== 1 && msgs.length === 1 &&
        msgs[0].system === true && msgs[0].name === 'Dust' && msgs[0].from === 'server' &&
        /Server shutdown is not available in this room/.test(msgs[0].text) && /no shutdown handler is attached/.test(msgs[0].text) && /nothing was stopped/.test(msgs[0].text) &&
        direct.handled === true && direct.command === 'stopserver' && direct.ok === false && direct.reason === 'shutdown_unavailable' &&
        r.chatLog.length === 0 && r.agents.bots.size === 0,
        { msgs, direct, hasHook: typeof r.requestServerShutdown });
    }

    // 3b. app.js callback chain in-process: a lazily-created room gets
    // room.requestServerShutdown -> server.dustRequestShutdown; without a CLI
    // handler installed the reply is "unavailable" and nothing exits. With a
    // spy handler installed, the reply is sent BEFORE the callback runs and the
    // callback receives the operator identity/delay/room.
    {
      const srv = createDustServer({ persistence: false });
      inProcServers.push(srv);
      await new Promise((resolve, reject) => { srv.once('error', reject); srv.listen(0, '127.0.0.1', resolve); });
      const port = srv.address().port;
      const conn = await wsConnect(port, 'room=uc_stop_chain&name=Operator');
      const welcome = await conn.waitType('welcome');
      const room = srv.dustRooms.get('uc_stop_chain');
      const hookWired = !!room && typeof room.requestServerShutdown === 'function' && srv.dustRequestShutdown === null;
      // No CLI handler yet: unavailable, no exit, clear reply.
      conn.op('chat:send', { text: '/stopserver' });
      const reply1 = await conn.waitFor((m) => m.t === 'chat' && m.system === true && /Server shutdown is not available/.test(m.text || ''), 'unavailable stopserver reply');
      // Install a spy handler through the same server property server.js sets.
      const order = []; let gotInfo = null;
      const roomClient = [...room.clients.values()][0];
      const origSend = roomClient.send.bind(roomClient);
      roomClient.send = (m) => { if (m && m.t === 'chat' && /Server shutting down/.test(m.text || '')) order.push('reply'); return origSend(m); };
      srv.dustRequestShutdown = (info) => { order.push('request'); gotInfo = info; return { ok: true, scheduled: true, delayMs: info.delayMs }; };
      conn.op('chat:send', { text: '/stopserver' });
      const reply2 = await conn.waitFor((m) => m.t === 'chat' && m.system === true && /Server shutting down/.test(m.text || ''), 'scheduled stopserver reply');
      await sleep(40);
      check('app.js wires every lazily-created room to server.dustRequestShutdown: with no handler /stopserver replies unavailable and nothing exits; with a handler, the private reply is sent BEFORE the callback (operator id, name, room, delayMs=250)',
        welcome.you && welcome.you.operator === true && hookWired &&
        reply1.text && /no shutdown handler is attached/.test(reply1.text) &&
        order.join(',') === 'reply,request' && reply2.text === 'Server shutting down: world state is being saved and the server will stop now.' &&
        gotInfo && gotInfo.by === welcome.id && gotInfo.name === 'Operator' && gotInfo.room === 'uc_stop_chain' && gotInfo.delayMs === 250 &&
        !conn.closed && srv.dustRequestShutdown !== null,
        { hookWired, order, gotInfo, reply1: reply1 && reply1.text, reply2: reply2 && reply2.text, closed: conn.closed, welcomeOperator: welcome.you && welcome.you.operator });
      conn.destroy();
      await srv.dustShutdown();
    }

    // 3c. Real CLI end-to-end: spawn `node server.js <ephemeral port>` with an
    // isolated state file and long autosave/debounce, join over a real
    // WebSocket, /day then /stopserver immediately. The reply is delivered, the
    // process exits 0 via the existing graceful dustShutdown() path, and the
    // state file (not yet autosaved: 600s interval / 60s debounce) contains the
    // fresh clock value -> proves the final flush, not a debounce race.
    {
      cliTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dust-owner-feedback-stop-'));
      const stateFile = path.join(cliTmp, 'state.json');
      const port = await freePort();
      const child = spawn(process.execPath, ['server.js', String(port)], {
        cwd: ROOT,
        env: { ...process.env, DUST_STATE_FILE: stateFile, DUST_SAVE_INTERVAL_MS: '600000', DUST_SAVE_DEBOUNCE_MS: '60000' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      cliChild = child;
      let out = '', err = ''; let exited = null;
      child.stdout.on('data', (d) => { out += d.toString(); });
      child.stderr.on('data', (d) => { err += d.toString(); });
      const exitPromise = new Promise((resolve) => { child.on('exit', (code, signal) => { exited = { code, signal }; resolve(exited); }); });
      let conn = null;
      const deadline = Date.now() + 9000;
      while (Date.now() < deadline && !conn) {
        try { conn = await wsConnect(port, 'room=uc_stop_cli&name=Operator'); }
        catch (e) { conn = null; await sleep(100); }
      }
      if (!conn) throw new Error('CLI server did not start listening on ephemeral port ' + port + '; stdout=' + out.slice(-800) + ' stderr=' + err.slice(-800));
      const welcome = await conn.waitType('welcome');
      conn.op('chat:send', { text: '/day' });
      const dayReply = await conn.waitFor((m) => m.t === 'chat' && m.system === true && /Time set to day/.test(m.text || ''), 'day reply');
      const stateBeforeStop = fs.existsSync(stateFile);
      conn.op('chat:send', { text: '/stopserver' });
      const stopReply = await conn.waitFor((m) => m.t === 'chat' && m.system === true && /Server shutting down/.test(m.text || ''), 'CLI stopserver reply', 4000);
      const exitedAtReply = exited !== null;
      const exit = await Promise.race([exitPromise, sleep(9000).then(() => ({ timeout: true }))]);
      let doc = null;
      try { doc = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch (e) { doc = null; }
      const roomDoc = doc && doc.rooms && doc.rooms.uc_stop_cli;
      const clock = roomDoc && roomDoc.clock && roomDoc.clock.timeOfDay;
      const clockOk = typeof clock === 'number' && Math.abs(clock - commands.DAY_COMMAND_TIME) < 0.01 && clock < 0.30;
      check('CLI `/stopserver` end-to-end on an ephemeral port: operator receives the reply, the child exits with code 0 through dustShutdown(), and the isolated state file written by the final flush holds the fresh /day clock (no autosave had run: 600 s interval / 60 s debounce)',
        welcome.you && welcome.you.operator === true && dayReply.text && /Time set to day/.test(dayReply.text) &&
        stopReply.text === 'Server shutting down: world state is being saved and the server will stop now.' &&
        exit && exit.code === 0 && !exit.timeout && clockOk && !!doc && doc.format === 'dust-state' && stateBeforeStop === false &&
        roomDoc && Array.isArray(roomDoc.profiles) && roomDoc.profiles.length === 1 && roomDoc.profiles[0].operator === true &&
        typeof roomDoc.savedAt === 'string' && /STOP_SERVER received/.test(out) && err.trim() === '',
        { exit, exitStdout: out.slice(-500), exitStderr: err.slice(-500), stateBeforeStop, exitedAtReply, docFormat: doc && doc.format, clock, dayReply: dayReply && dayReply.text, stopReply: stopReply && stopReply.text, operator: welcome.you && welcome.you.operator, clockOk });
      if (conn) conn.destroy();
      cliChild = null;
      try { fs.rmSync(cliTmp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
      cliTmp = null;
    }
  } catch (e) {
    check('probe completed without an unexpected exception', false, e && e.stack || String(e));
  } finally {
    if (cliChild && cliChild.exitCode === null) { try { cliChild.kill(); } catch (e) { /* ignore */ } }
    if (cliTmp) { try { fs.rmSync(cliTmp, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
    for (const srv of inProcServers) { try { await srv.dustShutdown(); } catch (e) { /* ignore */ } }
    for (const r of rooms) clearInterval(r.timer);
  }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
