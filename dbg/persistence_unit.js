'use strict';
// Task 4 persistent-world-state unit/integration probe (no browser needed).
//
// Run from the project root:   node dbg/persistence_unit.js
//
// Covers: state-path/env config, schema migrations and unknown-field
// preservation, corrupt/newer/missing files, atomic writes, complete Room
// export/restore round trips (buildings, deployables, furnace, door lock,
// trees/logs/resources, drops, arrows, backpacks, chat, clock, profiles with
// inventory/hotbar/guns/bow), WebSocket persistence across autosave and
// graceful restart, leaving rooms without wiping them, close() saving, state
// file deletion resetting the world, CLI signal shutdown and crash durability
// after an automatic/debounced save. Temporary files live under os.tmpdir().
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const ROOT = path.resolve(__dirname, '..');
const dust = require('../server.js');
const persistence = require('../server/persistence');
const { Room } = require('../server/room');
const { CHOP_HITS, LOG_HITS, RESOURCE_HITS } = require('../server/config');
const sharedBp = require('../shared/building-pieces');
const terrainLib = require('../shared/terrain-height');

// Authoritative build:add validates every foundation top against the real
// terrain under its footprint (client terrainUnder sample set): free placement
// top = local high + 0.3, skirt = local low - 0.6. These fixtures build on the
// real island, so derive the player-legal descriptor instead of a forged top.
function legalFoundation(x, z, yaw, extra = {}) {
  const cs = Math.cos(yaw || 0), sn = Math.sin(yaw || 0), h = 1.5;
  const poly = [[-h, -h], [h, -h], [h, h], [-h, h]].map(([lx, lz]) => [x + lx * cs + lz * sn, z - lx * sn + lz * cs]);
  const fit = sharedBp.foundationTerrainFit(poly, terrainLib.sampleTerrain);
  const top = fit.high + sharedBp.FOUNDATION_RISE, bottom = fit.low - sharedBp.FOUNDATION_SINK;
  return { type: 'foundation_sq', x, z, cx: x, cz: z, yaw: yaw || 0, top, bottom, minY: bottom, maxY: top, poly, ...extra };
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dust-persistence-unit-'));
const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 1800); } catch (e) { return String(detail); } })()));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitUntil(fn, ms = 4000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { const v = fn(); if (v) return v; } catch (e) { /* retry */ }
    await sleep(20);
  }
  throw new Error('timed out waiting for ' + label);
}

// ---- Minimal dependency-free raw WebSocket client (works on Node 18+) ----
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
      waitFor(pred, label = 'message', ms = 5000) {
        const existing = client.msgs.find(pred);
        if (existing) return Promise.resolve(existing);
        return new Promise((res, rej) => {
          const w = { pred, label, res, rej, done: false };
          w.timer = setTimeout(() => { w.done = true; rejectWait(w, new Error('timeout waiting for ' + label + '; recent types=' + client.msgs.slice(-6).map((m) => m.t).join(','))); }, ms);
          client.waiters.push(w);
        });
      },
      waitType(t, ms = 5000) { return this.waitFor((m) => m && m.t === t, t, ms); },
    };
    function rejectWait(w, err) { const i = client.waiters.indexOf(w); if (i >= 0) client.waiters.splice(i, 1); w.rej(err); }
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
function listen(server) { return new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => resolve(server.address().port)); }); }
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
function readState(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

// ---------------------------- room test helpers ---------------------------
let fakeCounter = 0;
function fakeClient(room, opts = {}) {
  fakeCounter++;
  const id = opts.id || ('p' + crypto.createHash('sha1').update('fake' + fakeCounter + Date.now()).digest('hex').slice(0, 10));
  const name = opts.name || ('Tester' + fakeCounter);
  const c = { id, name, color: opts.color || '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: name, guestColor: opts.color || '#4f8fc0',
    tokenRequested: opts.token || '', requestedName: opts.requestedName || '', sent: [], room: null,
    send(m) { this.sent.push(m); } };
  room.join(c);
  return c;
}

(async () => {
  const servers = [];
  const children = [];
  try {
    // ======================= A. pure helpers / config =====================
    const defaultPath = persistence.resolveStatePath({});
    const customPath = persistence.resolveStatePath({ DUST_STATE_FILE: path.join(TMP, 'chosen.json') });
    const aliasPath = persistence.resolveStatePath({ DUST_STATE_PATH: path.join(TMP, 'alias.json') });
    check('A1 default state path is the ignored project-local .dust/state.json and DUST_STATE_FILE / DUST_STATE_PATH override it',
      defaultPath === path.join(ROOT, '.dust', 'state.json') && defaultPath.startsWith(ROOT + path.sep) &&
      customPath === path.join(TMP, 'chosen.json') && aliasPath === path.join(TMP, 'alias.json'),
      { defaultPath, customPath, aliasPath });

    const v0 = { version: 0, rooms: { legacy: { clock: { timeOfDay: 0.4 }, builds: [], futureTop: { keep: true } }, bad: 7 }, futureDocumentField: ['x'] };
    const migrated0 = persistence.migrateState(v0);
    const v1 = migrated0.state || {};
    check('A2 migrations v0→v1→v2→v3 normalise the envelope, add empty agent rosters, mark the one-time starter reset, keep rooms and preserve unknown top-level/room fields',
      migrated0.ok && v1.format === 'dust-state' && v1.version === persistence.STATE_VERSION && v1.version === 3 && v1.rooms.legacy.clock.timeOfDay === 0.4 &&
      v1.rooms.legacy.futureTop.keep === true && Array.isArray(v1.futureDocumentField) && v1.rooms.bad === 7 &&
      v1.rooms.legacy.agents.nextBotSeq === 1 && Array.isArray(v1.rooms.legacy.agents.bots) && v1.rooms.legacy.agents.bots.length === 0 &&
      v1.rooms.legacy.starterKitRevision === 1 && Array.isArray(v1.rooms.legacy.profiles) && v1.rooms.legacy.profiles.length === 0,
      migrated0);
    const newer = persistence.migrateState({ format: 'dust-state', version: persistence.STATE_VERSION + 5, rooms: { r: { keep: 1 } } });
    const badFormat = persistence.migrateState({ format: 'some-other-app', version: 1 });
    const nonObject = persistence.migrateState(42);
    check('A3 migrations reject a future schema (newer flag) and foreign/non-object documents without inventing state',
      newer.ok === false && newer.newer === true && newer.version === persistence.STATE_VERSION + 5 &&
      badFormat.ok === false && badFormat.newer === false && nonObject.ok === false, { newer, badFormat, nonObject });

    const atomicFile = path.join(TMP, 'nested', 'dir', 'atomic.json');
    persistence.atomicWriteJson(atomicFile, { hello: 1 });
    persistence.atomicWriteJson(atomicFile, { hello: 2 });
    const atomicDir = fs.readdirSync(path.dirname(atomicFile));
    check('A4 atomicWriteJson creates missing folders, replaces the document and leaves no temp files behind',
      JSON.parse(fs.readFileSync(atomicFile, 'utf8')).hello === 2 && atomicDir.length === 1 && atomicDir[0] === 'atomic.json', atomicDir);

    const corruptFile = path.join(TMP, 'corrupt.json');
    fs.writeFileSync(corruptFile, '{ this is not valid json');
    const corruptStore = new persistence.StatePersistence({ file: corruptFile, log: { warn() {}, error() {} } });
    const futureFile = path.join(TMP, 'future.json');
    const futureDoc = { format: 'dust-state', version: persistence.STATE_VERSION + 9, rooms: {}, sentinel: 'never overwrite me' };
    fs.writeFileSync(futureFile, JSON.stringify(futureDoc, null, 2));
    const futureStore = new persistence.StatePersistence({ file: futureFile, log: { warn() {}, error() {} } });
    const futureFlush = futureStore.flush();
    const missingStore = new persistence.StatePersistence({ file: path.join(TMP, 'does-not-exist.json'), log: { warn() {}, error() {} } });
    check('A5 missing/corrupt files start empty without throwing; a future-version file is left byte-identical and read-only',
      corruptStore.rooms.size === 0 && corruptStore.loadedFromDisk === false && !!corruptStore.loadError &&
      missingStore.rooms.size === 0 && missingStore.loadError === null &&
      futureStore.readOnly === true && futureFlush === false &&
      JSON.stringify(JSON.parse(fs.readFileSync(futureFile, 'utf8'))) === JSON.stringify(futureDoc), { corrupt: corruptStore.loadError, readOnly: futureStore.readOnly });

    const disabledFile = path.join(TMP, 'disabled.json');
    const disabledStore = new persistence.StatePersistence({ file: disabledFile, env: { DUST_STATE_DISABLED: '1' }, log: { warn() {}, error() {} } });
    const disabledFlush = disabledStore.flush();
    check('A6 DUST_STATE_DISABLED disables reads and writes (in-memory only) and creates no state file',
      disabledStore.enabled === false && disabledFlush === false && !fs.existsSync(disabledFile), { enabled: disabledStore.enabled });

    // ======================= B. complete Room round trip ==================
    const changes = [];
    const room = new Room('unit-room', { onChange: (urgent) => changes.push(urgent) });
    clearInterval(room.timer); // deterministic: no background tick during comparisons
    const c1 = fakeClient(room, { name: 'Alice', token: 'UNIT_TOKEN_ALICE_00001', requestedName: 'Alice' });
    const c2 = fakeClient(room, { name: 'Bob', token: 'UNIT_TOKEN_BOB_000002', requestedName: 'Bob' });
    const w1 = c1.sent.find((m) => m.t === 'welcome'), w2 = c2.sent.find((m) => m.t === 'welcome');
    const firstIds = { id: c1.id, id2: c2.id, token: w1.you.token, restored: w1.you.restored, you2: w2.you.restored };
    // Before any loadout op: every fresh profile is seeded with EXACTLY the
    // shared starter kit (one Rock + one Torch, Rock slot selected) even though
    // the welcome still carries `you.inventory === null` for the client default.
    const rookies = ['UNIT_TOKEN_ALICE_00001', 'UNIT_TOKEN_BOB_000002'].map((t) => {
      const pr = room.profiles.get(t);
      return { inv: pr.inventory.map((s) => s ? s.id + 'x' + s.count : null).filter(Boolean), selected: pr.selected };
    });
    room.onClientMessage(c1, { t: 'op', op: 'player:state', state: { x: 1.25, y: 2.5, z: -3.75, yaw: 0.5, headYaw: 0.6, pitch: -0.25, health: 72, alive: true, tool: 'bow', onGround: true, moving: false, sprinting: false, speed: 0 } });
    room.onClientMessage(c1, { t: 'op', op: 'player:loadout', inventory: [{ id: 'stone', count: 7 }, null, { id: 'axe', count: 1 }, { id: 'build_plan', count: 1 }, { id: 'wood', count: 423 }], selected: 2,
      guns: { magazines: { rifle: 9, uzi: 12 }, futureGunField: 'keep' }, bow: { chambered: 1, futureBowField: 3 } });
    room.onClientMessage(c1, { t: 'op', op: 'chat:send', text: 'hello persisted room' });
    room.onClientMessage(c1, { t: 'op', op: 'clock:set', timeOfDay: 0.125 });
    room.onClientMessage(c1, { t: 'op', op: 'tree:hit', i: 42 });
    for (let i = 0; i < CHOP_HITS; i++) room.onClientMessage(c1, { t: 'op', op: 'tree:hit', i: 43, fallDir: [0.6, 0.8] });
    room.onClientMessage(c1, { t: 'op', op: 'tree:gone', i: 43 });
    for (let i = 0; i < LOG_HITS; i++) room.onClientMessage(c1, { t: 'op', op: 'log:hit', i: 9 });
    for (let i = 0; i < LOG_HITS; i++) room.onClientMessage(c1, { t: 'op', op: 'log:hit', i: 10 });
    room.onClientMessage(c1, { t: 'op', op: 'log:gone', i: 10 });
    for (let i = 0; i < 2; i++) room.onClientMessage(c1, { t: 'op', op: 'resource:hit', id: 'stone-1' });
    for (let i = 0; i < RESOURCE_HITS; i++) room.onClientMessage(c1, { t: 'op', op: 'resource:hit', id: 'metal-2' });
    // Player-legal foundation (real terrain nominal top): the room rebuilds the
    // footprint/top authoritatively while preserving injected unknown fields.
    const fAlice = legalFoundation(5, 6, 0.25, { e: 0, futureBuildField: { nested: ['keep', 1] } });
    room.onClientMessage(c1, { t: 'op', op: 'build:add', nid: 1, d: fAlice });
    room.onClientMessage(c1, { t: 'op', op: 'build:add', nid: 2, d: { type: 'wall', fid: 1, sup: 1, e: 1, extra: 'wall-extra', mid: [5, 6], cx: 5, cz: 6, yaw: 0.25, base: fAlice.top, top: fAlice.top + 3, minY: fAlice.top, maxY: fAlice.top + 3, poly: [[3.5, 5.0], [6.5, 5.0], [6.5, 5.25], [3.5, 5.25]] } });
    // Bob is a fresh null-inventory profile: give him the real plan+Wood cost
    // for this authoritative placement, then restore his profile to null.
    const bobProfile = room.profiles.get('UNIT_TOKEN_BOB_000002'); bobProfile.inventory = new Array(30).fill(null);
    bobProfile.inventory[0] = { id: 'build_plan', count: 1 }; bobProfile.inventory[1] = { id: 'wood', count: 400 };
    room.onClientMessage(c2, { t: 'op', op: 'build:add', nid: 1, d: legalFoundation(11, 6, 0) });
    room.onClientMessage(c2, { t: 'op', op: 'player:loadout', inventory: [], selected: 0 });
    room.onClientMessage(c1, { t: 'op', op: 'deploy:add', nid: 1, type: 'door', data: { hostNid: 1, x: 5, z: 6, base: 0.5, yaw: 0, open: true, futureDoorField: { a: 1 } } });
    const doorUid = c1.id + ':e1', furnaceUid = c1.id + ':e2';
    room.onClientMessage(c1, { t: 'op', op: 'lock:place', uid: doorUid, side: -1 });
    room.onClientMessage(c1, { t: 'op', op: 'lock:code', uid: doorUid, code: '9876' });
    room.onClientMessage(c2, { t: 'op', op: 'lock:authorize', uid: doorUid, code: '9876' });
    room.onClientMessage(c1, { t: 'op', op: 'deploy:add', nid: 2, type: 'furnace', data: { hostNid: 1, x: 5, z: 6, base: 0.5, top: 2, yaw: 0, supportType: 'floor' },
      state: { on: true, fuel: { id: 'wood', count: 30 }, ore: [{ id: 'metal_ore', count: 3 }, null], output: [{ id: 'metal', count: 2 }, null, null],
        burnedWood: 1.5, burnTime: 2.25, charcoalProgress: 0.4, smeltProgress: { metal_ore: 0.75, sulfur_ore: 0, high_quality_metal_ore: 0 },
        produced: { metal: 2, high_quality_metal: 0, sulfur: 0, charcoal: 0 }, blocked: false, stopReason: null } });
    // Chest storage (state.items) is dynamic deployable state and must round trip too.
    const chestUid = c1.id + ':e3';
    room.onClientMessage(c1, { t: 'op', op: 'deploy:add', nid: 3, type: 'chest', data: { hostNid: 1, x: 5.5, z: 6.5, base: 0.5, yaw: 0.3, supportType: 'floor' },
      state: { items: [{ id: 'wood', count: 777.7 }, { id: 'nope', count: 9 }, null, { id: '9mm_bullets', count: 500 }] } });
    // The chest write is authorised by real reach + line of sight (no bypass):
    // stand in front of the open-ground chest near (5.5, 6.5) for this edit,
    // then return Alice to her own saved spot (1.25, 2.5, -3.75) afterwards so
    // the persisted position assertions below stay unchanged.
    room.onClientMessage(c1, { t: 'op', op: 'player:state', state: { x: 5.5, y: 1.0, z: 8.6, yaw: 0, headYaw: 0, pitch: -0.4, health: 72, alive: true } });
    room.onClientMessage(c1, { t: 'op', op: 'chest:set', uid: chestUid, items: [{ id: 'stone', count: 12 }, { id: 'wood', count: 77 }, null, { id: '9mm_bullets', count: 500 }] });
    room.onClientMessage(c1, { t: 'op', op: 'player:state', state: { x: 1.25, y: 2.5, z: -3.75, yaw: 0.5, headYaw: 0.6, pitch: -0.25, health: 72, alive: true, tool: 'bow', onGround: true, moving: false, sprinting: false, speed: 0 } });
    room.onClientMessage(c1, { t: 'op', op: 'drop:add', uid: c1.id + ':d1', id: 'stone', count: 3, pos: [2, 3, 4], quat: [0, 0, 0, 1], sleeping: true });
    room.onClientMessage(c1, { t: 'op', op: 'drop:add', uid: c1.id + ':d2', id: 'wood', count: 5, pos: [1, 2, 3], quat: [0, 0, 0, 1], sleeping: false, futureDropField: 'keep' });
    room.onClientMessage(c1, { t: 'op', op: 'arrow:launch', uid: c1.id + ':a1', dropUid: c1.id + ':d3' });
    room.onClientMessage(c2, { t: 'op', op: 'player:state', state: { x: 8, y: 1, z: 8, health: 0, alive: false } });
    room.onClientMessage(c2, { t: 'op', op: 'player:death', items: [{ id: 'stone', count: 4 }, null, { id: 'bow', count: 1 }] });
    const backpackRec = [...room.world.backpacks.values()][0];
    const leaveBob = () => room.leave(c2);
    leaveBob();
    const afterOps = { profiles: room.profiles.size, builds: room.world.builds.size, deploys: room.world.deployables.size, drops: room.world.drops.size, arrows: room.world.arrows.size, backpacks: room.world.backpacks.size, online: room.world.players.size, chat: room.chatLog.length, trees: room.world.trees.size, logs: room.world.logs.size, resources: room.world.resources.size };
    check('B1 fresh join assigns a persistent token/profile and records every dynamic world collection plus online/offline players',
      w1.you.token === 'UNIT_TOKEN_ALICE_00001' && w1.you.restored === false && w2.you.restored === false && w1.you.inventory === null &&
      rookies.every((r) => r.inv.join(',') === 'rockx1,torchx1' && r.selected === 0) &&
      room.profiles.size === 2 && afterOps.builds === 3 && afterOps.deploys === 3 && afterOps.drops === 2 && afterOps.arrows === 1 && afterOps.backpacks === 1 &&
      afterOps.online === 1 && afterOps.chat === 1 && afterOps.trees === 2 && afterOps.logs === 2 && afterOps.resources === 2 &&
      Array.isArray(room.profiles.get('UNIT_TOKEN_BOB_000002').inventory) && room.profiles.get('UNIT_TOKEN_BOB_000002').inventory.length === 30 && room.profiles.get('UNIT_TOKEN_BOB_000002').inventory.every((s) => s === null) &&
      room.profiles.get('UNIT_TOKEN_ALICE_00001').inventory[0].count === 7 &&
      room.profiles.get('UNIT_TOKEN_ALICE_00001').guns.magazines.rifle === 9 && room.profiles.get('UNIT_TOKEN_ALICE_00001').bow.chambered === 1 &&
      room.profiles.get('UNIT_TOKEN_ALICE_00001').selected === 2 && !!backpackRec && room.world.players.has(c1.id) && !room.world.players.has(c2.id) &&
      changes.includes(false) && changes.includes(true), { firstIds, rookies, afterOps, changes: changes.slice(-6) });

    const savedRoom = room.exportState();
    const savedJSON = JSON.stringify(savedRoom);
    const room2 = new Room('unit-room');
    clearInterval(room2.timer);
    // add future fields that an older/newer code path might not know about
    savedRoom.futureRoomTop = { keep: [1, 2, 3] };
    savedRoom.profiles.find((p) => p.token === 'UNIT_TOKEN_BOB_000002').futureProfileField = 'profile-extra';
    savedRoom.profiles.find((p) => p.token === 'UNIT_TOKEN_ALICE_00001').guns.futureGunField = 'keep';
    savedRoom.profiles.find((p) => p.token === 'UNIT_TOKEN_ALICE_00001').bow.futureBowField = 3;
    savedRoom.drops.find((d) => d.uid === c1.id + ':d2').futureDropField = 'keep';
    const restoredOk = room2.restoreState(savedRoom);
    const normSnap = (s) => {
      const c = JSON.parse(JSON.stringify(s));
      for (const a of c.arrows) { delete a.updatedAt; delete a.lastSim; delete a.launchedAt; }
      return c;
    };
    let snapEqual = false, snapDiff = '';
    try {
      // The injected unknown fields (B4) are extra by design; strip only those
      // from the restored copy before comparing the known snapshot contents.
      const restoredSnap = normSnap(room2.snapshot());
      for (const d of restoredSnap.drops) delete d.futureDropField;
      const origSnap = normSnap(room.snapshot());
      assert.deepStrictEqual(restoredSnap, origSnap); snapEqual = true;
    } catch (e) { snapDiff = e.message.slice(0, 1200); }
    check('B2 restoreState reproduces the complete snapshot: trees/logs/resources damage, builds, door+lock, furnace state, drops, arrows, backpacks',
      restoredOk === true && snapEqual && room2.world.timeOfDay === room.world.timeOfDay && room2.chatLog.length === 1 && room2.chatLog[0].text === 'hello persisted room' &&
      room2.chatLog[0].name === 'Alice' && room2.chatSeq === 1 && room2.profiles.size === 2 && room2.world.players.size === 0,
      { snapEqual, snapDiff, t1: room2.world.timeOfDay, t0: room.world.timeOfDay });

    const restoredDoor = room2.world.deployables.get(doorUid), restoredFurnace = room2.world.deployables.get(furnaceUid);
    const restoredChest = room2.world.deployables.get(chestUid);
    const restoredBob = room2.profiles.get('UNIT_TOKEN_BOB_000002'), restoredAlice = room2.profiles.get('UNIT_TOKEN_ALICE_00001');
    const restoredTree43 = room2.world.trees.get(43), restoredLog10 = room2.world.logs.get(10), restoredRes = room2.world.resources.get('metal-2');
    check('B3 restored records keep their detail: door open + 4-digit lock/authorized ids, furnace on/ore/output/progress, tree gone/fallDir, dead offline profile, backpack items',
      restoredDoor.data.open === true && restoredDoor.data.lock.locked === true && restoredDoor.data.lock.code === '9876' && restoredDoor.data.lock.side === -1 &&
      restoredDoor.data.lock.authorized.includes(c2.id) && restoredDoor.data.futureDoorField.a === 1 &&
      restoredFurnace.state.on === true && restoredFurnace.state.fuel.count === 30 && restoredFurnace.state.ore[0].count === 3 && restoredFurnace.state.output[0].id === 'metal' &&
      restoredFurnace.state.smeltProgress.metal_ore === 0.75 && restoredFurnace.lastSetBy === null && restoredFurnace.lastSetSeq === 0 &&
      restoredChest && restoredChest.type === 'chest' && restoredChest.data.x === 5.5 && restoredChest.data.z === 6.5 && restoredChest.data.yaw === 0.3 &&
      Array.isArray(restoredChest.state.items) && restoredChest.state.items.length === 48 && restoredChest.state.items[0].id === 'stone' && restoredChest.state.items[0].count === 12 &&
      restoredChest.state.items[1].id === 'wood' && restoredChest.state.items[1].count === 77 && restoredChest.state.items[2] === null &&
      restoredChest.state.items[3].id === '9mm_bullets' && restoredChest.state.items[3].count === 128 && restoredChest.state.items[4] === null &&
      restoredTree43.state === 'gone' && restoredTree43.health === 0 && Array.isArray(restoredTree43.fallDir) &&
      restoredLog10.gone === true && restoredLog10.alive === false && restoredRes.alive === false && restoredRes.hitsTaken === RESOURCE_HITS &&
      restoredBob.player.health === 0 && restoredBob.player.alive === false && Array.isArray(restoredBob.inventory) && restoredBob.inventory.every((s) => s === null) && restoredBob.player.name === 'Bob' &&
      room2.world.backpacks.get(backpackRec.uid).items[0].count === 4, { restoredDoor: restoredDoor && restoredDoor.data, restoredFurnace: restoredFurnace && restoredFurnace.state, restoredBob });
    check('B4 unknown room-level, record-level, nested descriptor, profile, gun and bow fields survive export→restore→export',
      restoredAlice.guns.futureGunField === 'keep' && restoredAlice.bow.futureBowField === 3 && restoredAlice.inventory[0].count === 7 && restoredAlice.selected === 2 &&
      restoredBob._extra.futureProfileField === 'profile-extra' && room2.world.builds.get(c1.id + ':b1').d.futureBuildField.nested[0] === 'keep' &&
      room2.world.drops.get(c1.id + ':d2').futureDropField === 'keep' &&
      (() => { const out = room2.exportState(); return out.futureRoomTop && out.futureRoomTop.keep[2] === 3 && out.profiles.find((p) => p.token === 'UNIT_TOKEN_BOB_000002').futureProfileField === 'profile-extra' &&
        out.profiles.find((p) => p.token === 'UNIT_TOKEN_ALICE_00001').guns.futureGunField === 'keep' &&
        out.profiles.find((p) => p.token === 'UNIT_TOKEN_ALICE_00001').bow.futureBowField === 3 &&
        out.guns === undefined && out.builds[0].d.futureBuildField.nested[0] === 'keep'; })(),
      (() => { const out = room2.exportState(), pa = out.profiles.find((p) => p.token === 'UNIT_TOKEN_ALICE_00001'), pb = out.profiles.find((p) => p.token === 'UNIT_TOKEN_BOB_000002');
        return { gun: restoredAlice.guns.futureGunField, bow: restoredAlice.bow.futureBowField, inv: restoredAlice.inventory[0] && restoredAlice.inventory[0].count, sel: restoredAlice.selected,
          bobExtra: restoredBob._extra.futureProfileField, build: room2.world.builds.get(c1.id + ':b1').d.futureBuildField.nested[0], drop: room2.world.drops.get(c1.id + ':d2').futureDropField,
          outTop: out.futureRoomTop && out.futureRoomTop.keep[2], outGun: pa.guns.futureGunField, outBow: pa.bow.futureBowField, outBob2: pb.futureProfileField,
          outGunsProp: out.guns, outBuild2: out.builds[0].d.futureBuildField.nested[0] }; })());
    // A late returning player resumes the same character; the fresh id is not treated as a new guest.
    const c1b = fakeClient(room2, { name: 'DifferentNameIgnoredWhenNoURLName', token: 'UNIT_TOKEN_ALICE_00001' });
    const w1b = c1b.sent.find((m) => m.t === 'welcome');
    check('B5 token-bearing rejoin restores the same id/name/position/vitals/inventory/hotbar/guns/bow; without ?name the saved name wins',
      c1b.id === c1.id && w1b.you.restored === true && w1b.you.token === 'UNIT_TOKEN_ALICE_00001' && w1b.id === c1.id && w1b.name === 'Alice' &&
      w1b.you.player.x === 1.25 && w1b.you.player.y === 2.5 && w1b.you.player.z === -3.75 && w1b.you.player.health === 72 && w1b.you.player.tool === 'bow' &&
      w1b.you.inventory[0].id === 'stone' && w1b.you.inventory[0].count === 7 && w1b.you.selected === 2 && w1b.you.guns.magazines.rifle === 9 &&
      w1b.you.guns.magazines.uzi === 12 && w1b.you.bow.chambered === 1 && w1b.clock.timeOfDay === room2.world.timeOfDay &&
      w1b.snapshot.builds.length === 3 && w1b.snapshot.backpacks.length === 1 && w1b.snapshot.arrows.length === 1 && w1b.players.some((p) => p.id === c1.id), { w1b: { id: w1b.id, you: w1b.you, name: w1b.name } });
    // Duplicate live token must not hijack the online character.
    const c1dup = fakeClient(room2, { name: 'SecondTab', token: 'UNIT_TOKEN_ALICE_00001' });
    const wDup = c1dup.sent.find((m) => m.t === 'welcome');
    check('B6 a token already online in this room gets a fresh token/id instead of hijacking or colliding with the live character',
      wDup.you.restored === false && wDup.you.token !== 'UNIT_TOKEN_ALICE_00001' && c1dup.id !== c1.id && wDup.you.inventory === null &&
      room2.profiles.has(wDup.you.token) && room2.world.players.has(c1.id) && room2.world.players.has(c1dup.id), { original: c1.id, dup: c1dup.id, dupToken: wDup.you.token });

    // Defaults for old/partial records and refusal of junk.
    const legacy = new Room('legacy-room');
    clearInterval(legacy.timer);
    const legacyOK = legacy.restoreState({
      trees: [{ i: 1, health: 5 }, { i: -4 }, 'junk'],
      logs: [{ i: 2, health: 0, alive: false, gone: false }],
      resources: [{ id: 'stone-1' }],
      builds: [{ uid: 'old:1', owner: 'old', nid: 1, type: 'wall', d: { type: 'wall' }, oldBuildField: 1 }],
      deployables: [{ uid: 'old:2', owner: 'old', nid: 2, type: 'furnace' }, { uid: 'bad', nid: 1, type: 'spaceship' }],
      drops: [{ uid: 'old:3', id: 'stone' }, { uid: 'old:4', id: 'bogus<>' }],
      arrows: [{ uid: 'old:5', dropUid: 'old:6', owner: 'old', dir: [0, 0, -1] }],
      backpacks: [{ uid: 'old:7', items: [{ id: 'stone', count: 2 }] }],
      profiles: [{ token: 'LEGACY_TOKEN_0001', player: { id: 'p0000000001', name: 'OldTimer' }, inventory: [{ id: 'wood', count: 3 }] }, { token: 'x' }, { token: 'LEGACY_TOKEN_0002' }],
    });
    check('B7 tolerant restore fills defaults for missing fields, normalises inconsistent states, skips invalid entries without throwing, and resets a legacy profile inventory to the starter kit (no starterKitRevision marker)',
      legacyOK === true && legacy.world.timeOfDay === 0.30 && legacy.world.trees.get(1).state === 'alive' && legacy.world.trees.get(1).health === 5 &&
      legacy.world.trees.size === 1 && legacy.world.logs.get(2).alive === false && legacy.world.logs.get(2).gone === false && legacy.world.logs.get(2).health === 0 &&
      legacy.world.resources.get('stone-1').health === RESOURCE_HITS && legacy.world.resources.get('stone-1').alive === true &&
      legacy.world.builds.get('old:1').oldBuildField === 1 && legacy.world.deployables.size === 1 &&
      legacy.world.deployables.get('old:2').state.on === false && legacy.world.deployables.get('old:2').state.fuel.count === 0 &&
      legacy.world.drops.size === 1 && legacy.world.arrows.size === 1 && legacy.world.arrows.get('old:5').age === 0 &&
      legacy.world.backpacks.get('old:7').expiresAt > Date.now() && legacy.profiles.size === 1 &&
      legacy.profiles.get('LEGACY_TOKEN_0001').player.name === 'OldTimer' &&
      (() => { const pr = legacy.profiles.get('LEGACY_TOKEN_0001'); return pr.inventory[24] && pr.inventory[24].id === 'rock' && pr.inventory[24].count === 1 && pr.inventory[25] && pr.inventory[25].id === 'torch' && pr.inventory[25].count === 1 && pr.inventory.filter(Boolean).length === 2; })() &&
      legacy.profiles.get('LEGACY_TOKEN_0001').selected === 0 && legacy.profiles.get('LEGACY_TOKEN_0001').guns === null && legacy.profiles.get('LEGACY_TOKEN_0001').bow === null &&
      legacy.starterKitRevision === 1,
      { trees: [...legacy.world.trees.keys()], deploys: [...legacy.world.deployables.keys()], drops: [...legacy.world.drops.keys()], profiles: [...legacy.profiles.keys()] });

    // One-time v2→v3 starter reset: every saved profile (online/offline) is
    // reset to exactly Rock+Torch on the first migration only; the room-level
    // revision marker keeps later restores from wiping new progress again.
    const v2doc = { format: 'dust-state', version: 2, rooms: { legacy: {
      clock: { timeOfDay: 0.4 }, builds: [],
      profiles: [
        { token: 'OLD_TOKEN_A', player: { id: 'polda', name: 'OldA', health: 80, alive: true }, inventory: [{ id: 'stone', count: 7 }], selected: 4, guns: { magazines: { rifle: 7, uzi: 9 } }, bow: { chambered: 1 }, equipment: { shirt: 'field_shirt' } },
        { token: 'OLD_TOKEN_B', player: { id: 'poldb', name: 'OldB', health: 0, alive: false }, inventory: [{ id: 'metal_ore', count: 50 }], selected: 2, guns: null, bow: null },
      ],
    } } };
    const m23 = persistence.migrateState(v2doc);
    const mr = m23.ok ? m23.state.rooms.legacy : null;
    check('A7 v2→v3 migration resets every saved profile (online and offline) to EXACTLY Rock+Torch with Rock selected, clears guns/bow, keeps player/equipment fields and marks starterKitRevision',
      m23.ok === true && m23.version === 3 && mr && mr.starterKitRevision === 1 && mr.profiles.length === 2 &&
      mr.profiles.every((pr) => pr.inventory.length === 30 && pr.inventory[24] && pr.inventory[24].id === 'rock' && pr.inventory[24].count === 1 && pr.inventory[25] && pr.inventory[25].id === 'torch' && pr.inventory[25].count === 1 && pr.inventory.filter(Boolean).length === 2 && pr.selected === 0 && pr.guns === null && pr.bow === null) &&
      mr.profiles[0].player.name === 'OldA' && mr.profiles[0].player.health === 80 && mr.profiles[0].equipment.shirt === 'field_shirt' && mr.profiles[1].player.alive === false,
      mr);
    const legacyRoom = new Room('starter-once-room'); clearInterval(legacyRoom.timer);
    legacyRoom.restoreState({ profiles: [
      { token: 'TOKEN_ONCE', player: { id: 'ponce', name: 'Once' }, inventory: [{ id: 'wood', count: 9 }], selected: 3, guns: { magazines: { rifle: 5, uzi: 6 } }, bow: { chambered: 1 } },
    ], builds: [] });
    const once = legacyRoom.profiles.get('TOKEN_ONCE');
    const firstReset = once ? { inv: once.inventory.map((s) => s ? s.id + 'x' + s.count : null).filter(Boolean), selected: once.selected, guns: once.guns, bow: once.bow } : null;
    // The player earns new progress after the reset; a later save/restore at the
    // current revision must NOT wipe it again.
    once.inventory = new Array(30).fill(null); once.inventory[0] = { id: 'wood', count: 55 }; once.inventory[24] = { id: 'stone_axe', count: 1 }; once.selected = 2;
    const onceSaved = legacyRoom.exportState();
    const legacyRoom2 = new Room('starter-once-room'); clearInterval(legacyRoom2.timer);
    legacyRoom2.restoreState(onceSaved);
    const onceAgain = legacyRoom2.profiles.get('TOKEN_ONCE');
    check('A8 a legacy room without the marker is reset exactly once; the exported revision marker makes a later restore keep the new custom inventory (no second wipe)',
      firstReset && firstReset.inv.join(',') === 'rockx1,torchx1' && firstReset.selected === 0 && firstReset.guns === null && firstReset.bow === null && legacyRoom.starterKitRevision === 1 &&
      onceAgain && onceAgain.inventory[0] && onceAgain.inventory[0].id === 'wood' && onceAgain.inventory[0].count === 55 && onceAgain.inventory[24] && onceAgain.inventory[24].id === 'stone_axe' && onceAgain.selected === 2 && legacyRoom2.starterKitRevision === 1,
      { firstReset, again: onceAgain && { inv: onceAgain.inventory.map((s) => s ? s.id + 'x' + s.count : null).filter(Boolean), selected: onceAgain.selected, revision: legacyRoom2.starterKitRevision } });
    clearInterval(legacyRoom.timer); clearInterval(legacyRoom2.timer);

    // ================= C. StatePersistence + real server/WS flow ============
    const wsFile = path.join(TMP, 'ws-state.json');
    const s1 = dust.createDustServer({ stateFile: wsFile, autosaveMs: 80, debounceMs: 40 });
    servers.push(s1);
    const p1 = await listen(s1);
    const roomName = 'persist-ws-room';
    const conn = await wsConnect(p1, `room=${roomName}&name=Alice&player=UNIT_WS_TOKEN_ALICE_01`);
    const w = await conn.waitType('welcome');
    // A real loopback WS connection is auto-promoted to operator; the flag is
    // persisted on the profile and must survive restart and restore.
    const joinOperator = w.you.operator === true;
    conn.op('player:state', { state: { x: 22.5, y: 7.5, z: -14.25, yaw: 2.2, headYaw: 2.3, pitch: 0.15, health: 55, alive: true, tool: 'rifle', onGround: true } });
    conn.op('player:loadout', { inventory: [{ id: 'wood', count: 223 }, null, { id: 'rifle', count: 1 }, { id: 'build_plan', count: 1 }], selected: 1, guns: { magazines: { rifle: 3, uzi: 17 } }, bow: { chambered: 0 } });
    conn.op('build:add', { nid: 1, d: legalFoundation(3, 4, 0, { e: 0, wsExtra: true }) });
    conn.op('deploy:add', { nid: 1, type: 'furnace', data: { hostNid: 1, x: 3, z: 4, base: 0, top: 1, yaw: 0 },
      state: { on: true, fuel: { id: 'wood', count: 20 }, ore: [{ id: 'metal_ore', count: 2 }, null], output: [null, null, null], burnedWood: 0, burnTime: 0, charcoalProgress: 0, smeltProgress: { metal_ore: 0, sulfur_ore: 0, high_quality_metal_ore: 0 }, produced: { metal: 0, high_quality_metal: 0, sulfur: 0, charcoal: 0 }, blocked: false, stopReason: null } });
    conn.op('tree:hit', { i: 77 });
    conn.op('resource:hit', { id: 'stone-5' });
    conn.op('chat:send', { text: 'autosaved chat' });
    conn.op('clock:set', { timeOfDay: 0.33 });
    await waitUntil(() => fs.existsSync(wsFile) && (() => { try { const doc = readState(wsFile); const r = doc.rooms[roomName]; return r && r.builds && r.builds.length === 1 && r.chat && r.chat.log.length === 1 && r.profiles && r.profiles[0] && r.profiles[0].inventory && r.profiles[0].inventory[0] && r.profiles[0].inventory[0].count === 23; } catch (e) { return false; } })(), 4000, 'debounced autosave of mutations/profile');
    const autoDoc = readState(wsFile);
    check('C1 authored changes are written automatically (debounced) while the server is still running: build, deployable, tree, resource, loadout, chat, clock, profile',
      autoDoc.format === 'dust-state' && autoDoc.version === dust.STATE_VERSION && autoDoc.version === 3 && !!autoDoc.savedAt && joinOperator === true &&
      autoDoc.rooms[roomName].starterKitRevision === 1 && autoDoc.rooms[roomName].profiles[0].operator === true &&
      autoDoc.rooms[roomName].builds.length === 1 && autoDoc.rooms[roomName].builds[0].d.wsExtra === true &&
      autoDoc.rooms[roomName].deployables.length === 1 && autoDoc.rooms[roomName].trees[0].i === 77 && autoDoc.rooms[roomName].trees[0].health === CHOP_HITS - 1 &&
      autoDoc.rooms[roomName].resources[0].id === 'stone-5' && autoDoc.rooms[roomName].profiles.length === 1 &&
      autoDoc.rooms[roomName].profiles[0].inventory[0].count === 23 && autoDoc.rooms[roomName].profiles[0].selected === 1 &&
      autoDoc.rooms[roomName].profiles[0].guns.magazines.rifle === 3 && autoDoc.rooms[roomName].profiles[0].guns.magazines.uzi === 17 &&
      autoDoc.rooms[roomName].profiles[0].player.x === 22.5 && autoDoc.rooms[roomName].profiles[0].player.health === 55,
      { doc: autoDoc.rooms[roomName] && Object.keys(autoDoc.rooms[roomName]), profiles: autoDoc.rooms[roomName] && autoDoc.rooms[roomName].profiles });
    // Let the server tick a little, then graceful shutdown saves the very latest state.
    await sleep(260);
    await s1.dustShutdown();
    const docAfterShutdown = readState(wsFile);
    check('C2 dustShutdown() resolves after a final save; the state file holds the freshest clock/furnace values from the live tick',
      docAfterShutdown.rooms[roomName].clock.timeOfDay >= 0.33 && docAfterShutdown.rooms[roomName].profiles[0].player.ready === true, { clock: docAfterShutdown.rooms[roomName].clock });

    const s2 = dust.createDustServer({ stateFile: wsFile, autosaveMs: 60000, debounceMs: 5000 });
    servers.push(s2);
    const p2 = await listen(s2);
    const conn2 = await wsConnect(p2, `room=${roomName}&player=UNIT_WS_TOKEN_ALICE_01`);
    const w2r = await conn2.waitType('welcome');
    check('C3 after a full server restart the same browser token resumes the saved player id/name/position/vitals/tool/loadout and sees the saved world snapshot',
      w2r.you.restored === true && w2r.id === w.id && w2r.name === 'Alice' && w2r.you.token === 'UNIT_WS_TOKEN_ALICE_01' &&
      w2r.you.operator === true &&
      w2r.you.player.x === 22.5 && w2r.you.player.z === -14.25 && w2r.you.player.health === 55 && w2r.you.player.tool === 'rifle' &&
      w2r.you.inventory[0].id === 'wood' && w2r.you.inventory[0].count === 23 && w2r.you.selected === 1 &&
      w2r.you.guns.magazines.rifle === 3 && w2r.you.guns.magazines.uzi === 17 && w2r.you.bow.chambered === 0 &&
      w2r.snapshot.builds.length === 1 && w2r.snapshot.deployables.length === 1 && w2r.snapshot.deployables[0].state.on === true &&
      w2r.snapshot.trees[0].health === CHOP_HITS - 1 && w2r.snapshot.resources[0].health === RESOURCE_HITS - 1 &&
      w2r.chat.some((m) => m.text === 'autosaved chat') && Math.abs(w2r.clock.timeOfDay - docAfterShutdown.rooms[roomName].clock.timeOfDay) < 0.02,
      { restored: w2r.you, clock: w2r.clock, snapshotSizes: { builds: w2r.snapshot.builds.length, deploys: w2r.snapshot.deployables.length } });

    // A different fresh browser sees the persisted world as remote records.
    const connFresh = await wsConnect(p2, `room=${roomName}&name=Visitor`);
    const wFresh = await connFresh.waitType('welcome');
    const freshProfile = s2.dustRooms.get(roomName) && s2.dustRooms.get(roomName).profiles.get(wFresh.you.token);
    const freshStarter = freshProfile ? { inv: freshProfile.inventory.map((s) => s ? s.id + 'x' + s.count : null).filter(Boolean), selected: freshProfile.selected, operator: freshProfile.operator } : null;
    check('C4 a fresh visitor gets a new token/profile (restored=false) but the shared world snapshot still contains all saved records and the owner mapping is unchanged',
      wFresh.you.restored === false && wFresh.you.token !== 'UNIT_WS_TOKEN_ALICE_01' && wFresh.you.inventory === null &&
      freshStarter && freshStarter.inv.join(',') === 'rockx1,torchx1' && freshStarter.selected === 0 && freshStarter.operator === true &&
      wFresh.snapshot.builds.length === 1 && wFresh.snapshot.builds[0].owner === w.id && wFresh.snapshot.deployables.length === 1 &&
      wFresh.players.some((p) => p.id === w.id) && wFresh.id !== w.id, { fresh: wFresh.you, freshStarter, builds: wFresh.snapshot.builds.length });

    // Empty-room policy: last player leaving must stash, not wipe; rejoin on the same server restores the room in-process.
    connFresh.destroy(); conn2.destroy();
    const rLive = s2.dustRooms.get(roomName);
    await waitUntil(() => rLive && rLive.clients.size === 0, 4000, 'room to become empty');
    check('C5 when the last player leaves, the live room is evicted but its snapshot is kept in the persistence store (no reset-on-empty wipe)',
      s2.dustRooms.get(roomName) === undefined && !!s2.dustPersistence.getRoom(roomName) &&
      readState(wsFile).rooms[roomName].profiles.length === 2, { rooms: [...s2.dustRooms.keys()], stored: !!s2.dustPersistence.getRoom(roomName) });
    const conn3 = await wsConnect(p2, `room=${roomName}&player=UNIT_WS_TOKEN_ALICE_01`);
    const w3 = await conn3.waitType('welcome');
    check('C6 re-entering an emptied room on the same server hydrates it from the stashed state: same player, builds, furnace, tree damage and chat still there',
      w3.you.restored === true && w3.id === w.id && w3.you.inventory[0].count === 23 && w3.snapshot.builds.length === 1 &&
      w3.snapshot.trees[0].health === CHOP_HITS - 1 && w3.chat.some((m) => m.text === 'autosaved chat') &&
      w3.players.length === 1, { sizes: { builds: w3.snapshot.builds.length, players: w3.players && w3.players.length } });

    // Existing close() path: save, stop persistence, close WS clients so the callback fires.
    conn3.op('player:loadout', { inventory: [{ id: 'wood', count: 423 }, { id: 'build_plan', count: 1 }], selected: 0 });
    conn3.op('build:add', { nid: 2, d: { type: 'wall', fid: 1, sup: 1, e: 0, mid: [3, 4], cx: 3, cz: 4, yaw: 0, base: 0, top: 3, minY: 0, maxY: 3, poly: [[1.5, 3.875], [4.5, 3.875], [4.5, 4.125], [1.5, 4.125]] } });
    await sleep(80);
    const closeStart = Date.now();
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('server.close callback timed out')), 5000);
      s2.close((err) => { clearTimeout(timer); if (err) reject(err); else resolve(); });
    });
    const docClosed = readState(wsFile);
    check('C7 the existing http server.close(cb) path flushes state synchronously, stops persistence and still completes its callback with live WS clients',
      docClosed.rooms[roomName].builds.length === 2 && s2.dustPersistence.stopped === true && Date.now() - closeStart < 4000,
      { builds: docClosed.rooms[roomName].builds.length, stopped: s2.dustPersistence.stopped, ms: Date.now() - closeStart });

    // State file deletion is a real reset: no backups, no resurrection.
    fs.unlinkSync(wsFile);
    const s3 = dust.createDustServer({ stateFile: wsFile, autosaveMs: 60000 });
    servers.push(s3);
    const p3 = await listen(s3);
    const conn4 = await wsConnect(p3, `room=${roomName}&player=UNIT_WS_TOKEN_ALICE_01`);
    const w4 = await conn4.waitType('welcome');
    check('C8 deleting the state file resets all tracked dynamic state on next boot (new identity, no builds/deployables/tree damage/chat) even with the old browser token',
      w4.you.restored === false && w4.id !== w.id && w4.you.inventory === null && w4.you.player === null &&
      w4.snapshot.builds.length === 0 && w4.snapshot.deployables.length === 0 && w4.snapshot.trees.length === 0 &&
      w4.snapshot.resources.length === 0 && w4.chat.length === 0 && w4.clock.timeOfDay < 0.5, { restored: w4.you, snap: { builds: w4.snapshot.builds.length, trees: w4.snapshot.trees.length }, clock: w4.clock });
    conn4.destroy();
    await s3.dustShutdown();
    // Corrupt state file must not crash a boot.
    fs.writeFileSync(wsFile, '{not valid json at all');
    const s4 = dust.createDustServer({ stateFile: wsFile, autosaveMs: 60000 });
    servers.push(s4);
    const p4 = await listen(s4);
    const conn5 = await wsConnect(p4, `room=${roomName}&name=Survivor`);
    const w5 = await conn5.waitType('welcome');
    conn5.op('player:loadout', { inventory: [{ id: 'wood', count: 400 }, { id: 'build_plan', count: 1 }], selected: 0 });
    conn5.op('build:add', { nid: 1, d: legalFoundation(1, 1, 0) });
    await sleep(100);
    await s4.dustShutdown();
    check('C9 a corrupt state file is ignored (fresh world, no crash) and replaced by a valid atomic snapshot on the next save',
      w5.you.restored === false && w5.snapshot.builds.length === 0 && (() => { try { const d = readState(wsFile); return d.format === 'dust-state' && d.rooms[roomName].builds.length === 1; } catch (e) { return false; } })(), {});

    // =============== D. CLI signal shutdown + crash durability ==============
    // Spawn the real server.js entry (via Module.runMain with argv[1]=server.js
    // so require.main === module inside it) on a free port. On Windows a child
    // cannot receive POSIX signals from child.kill, so the wrapper turns an
    // IPC message into process.emit('SIGINT') — the exact listener server.js
    // installs. On POSIX the same path is exercised (the handler is identical).
    const wrapperPath = path.join(TMP, 'cli-server-wrapper.js');
    fs.writeFileSync(wrapperPath, [
      "'use strict';",
      "const path = require('path');",
      "const Module = require('module');",
      "process.argv = [process.execPath, path.join(process.env.DUST_ROOT, 'server.js'), String(process.env.PORT)];",
      "Module.runMain();",
      "process.on('message', (msg) => { if (msg === 'SIGINT' || msg === 'SIGTERM' || msg === 'SIGBREAK') process.emit(msg); });",
      "process.on('uncaughtException', (e) => { console.error(e && e.stack || e); process.exit(3); });",
    ].join('\n'));
    function spawnCli(port, stateFile, envExtra) {
      return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [wrapperPath], {
          cwd: ROOT, env: { ...process.env, DUST_ROOT: ROOT, PORT: String(port), DUST_STATE_FILE: stateFile, ...(envExtra || {}) },
          stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        });
        children.push(child);
        let out = '', err = '', ready = false;
        const timer = setTimeout(() => { if (!ready) reject(new Error('CLI server start timeout: ' + out + err)); }, 8000);
        child.stdout.on('data', (d) => { out += d; if (!ready && out.includes('running at')) { ready = true; clearTimeout(timer); resolve(child); } });
        child.stderr.on('data', (d) => { err += d; });
        child.on('exit', (code, signal) => { if (!ready) { clearTimeout(timer); reject(new Error('CLI server exited early ' + code + ' ' + signal + ': ' + out + err)); } });
        child.result = { out: () => out, err: () => err };
      });
    }
    function waitExit(child, ms = 6000) {
      return new Promise((resolve, reject) => {
        if (child.exitCode !== null) { resolve({ code: child.exitCode, signal: child.signalCode }); return; }
        const timer = setTimeout(() => reject(new Error('timeout waiting for child exit; out=' + child.result.out() + ' err=' + child.result.err())), ms);
        child.once('exit', (code, signal) => { clearTimeout(timer); resolve({ code, signal }); });
      });
    }
    const cliFile = path.join(TMP, 'cli-state.json');
    const cliPort = await freePort();
    const cli = await spawnCli(cliPort, cliFile, { DUST_SAVE_INTERVAL_MS: '60000', DUST_SAVE_DEBOUNCE_MS: '60000' });
    const cliRoom = 'cli-signal-room';
    const cliConn = await wsConnect(cliPort, `room=${cliRoom}&name=Grace&player=UNIT_CLI_TOKEN_GRACE_1`);
    const wCli = await cliConn.waitType('welcome');
    cliConn.op('player:loadout', { inventory: [{ id: 'build_plan', count: 1 }, { id: 'wood', count: 500 }], selected: 0 });
    cliConn.op('build:add', { nid: 3, d: legalFoundation(9, 9, 0) });
    cliConn.op('clock:set', { timeOfDay: 0.77 });
    cliConn.op('chat:send', { text: 'said before SIGINT' });
    await sleep(120);
    const signalFileExistedBefore = fs.existsSync(cliFile); // debounce is 60s, so this must be false before shutdown
    cli.send('SIGINT');
    const cliExit = await waitExit(cli);
    let cliDoc = null; try { cliDoc = readState(cliFile); } catch (e) { /* missing */ }
    check('D1 CLI entry installs SIGINT handling: emitting SIGINT saves all state synchronously (no prior autosave) and exits cleanly with code 0',
      signalFileExistedBefore === false && cliExit.code === 0 && !!cliDoc && cliDoc.rooms[cliRoom].builds.length === 1 &&
      cliDoc.rooms[cliRoom].builds[0].d.x === 9 && Math.abs(cliDoc.rooms[cliRoom].clock.timeOfDay - 0.77) < 0.02 &&
      cliDoc.rooms[cliRoom].profiles[0].player.id === wCli.id && cliDoc.rooms[cliRoom].chat.log[0].text === 'said before SIGINT' &&
      cli.result.out().includes('SIGINT received'), { exit: cliExit, existedBefore: signalFileExistedBefore, out: cli.result.out().slice(-200), err: cli.result.err().slice(-300) });

    // Crash durability: graceful APIs are not involved; the debounced save
    // must already have put authored changes on disk before a hard kill.
    const crashFile = path.join(TMP, 'crash-state.json');
    const crashPort = await freePort();
    const crash = await spawnCli(crashPort, crashFile, { DUST_SAVE_INTERVAL_MS: '120', DUST_SAVE_DEBOUNCE_MS: '40' });
    const crashRoom = 'cli-crash-room';
    const crashConn = await wsConnect(crashPort, `room=${crashRoom}&name=Crasher&player=UNIT_CLI_TOKEN_CRASH_1`);
    const wCrash = await crashConn.waitType('welcome');
    crashConn.op('player:state', { state: { x: 4.5, y: 6.5, z: 7.5, yaw: 0.1, headYaw: 0.1, pitch: 0, health: 80, alive: true, tool: 'axe' } });
    crashConn.op('player:loadout', { inventory: [{ id: 'wood', count: 241 }, { id: 'build_plan', count: 1 }], selected: 0, guns: { magazines: { rifle: 16, uzi: 30 } }, bow: { chambered: 1 } });
    crashConn.op('build:add', { nid: 1, d: legalFoundation(-4, 2, 0) });
    crashConn.op('deploy:add', { nid: 1, type: 'door', data: { hostNid: 1, x: -4, z: 2, base: 0, yaw: 0, open: false } });
    crashConn.op('lock:place', { uid: wCrash.id + ':e1', side: 1 });
    crashConn.op('lock:code', { uid: wCrash.id + ':e1', code: '1357' });
    for (let i = 0; i < CHOP_HITS; i++) crashConn.op('tree:hit', { i: 5, fallDir: [1, 0] });
    crashConn.op('tree:gone', { i: 5 });
    crashConn.op('clock:set', { timeOfDay: 0.44 });
    await waitUntil(() => { try { const d = readState(crashFile); const r = d.rooms[crashRoom]; return r && r.builds && r.builds.length === 1 && r.profiles[0].inventory[0].count === 41 && r.deployables[0].data.lock.code === '1357' && r.trees[0].state === 'gone'; } catch (e) { return false; } }, 5000, 'debounced/periodic save before hard kill');
    crash.kill('SIGKILL');
    const crashExit = await waitExit(crash);
    crashConn.destroy();
    const crashRestartPort = await freePort();
    const crash2 = await spawnCli(crashRestartPort, crashFile, { DUST_SAVE_INTERVAL_MS: '60000' });
    const crashConn2 = await wsConnect(crashRestartPort, `room=${crashRoom}&player=UNIT_CLI_TOKEN_CRASH_1`);
    const wCrash2 = await crashConn2.waitType('welcome');
    check('D2 a hard kill (SIGKILL) after an automatic save still restores the player/inventory/position, build, locked door and tree state on next boot',
      wCrash2.you.restored === true && wCrash2.id === wCrash.id && wCrash2.name === 'Crasher' && wCrash2.you.inventory[0].count === 41 &&
      wCrash2.you.player.x === 4.5 && wCrash2.you.player.health === 80 && wCrash2.you.bow.chambered === 1 &&
      wCrash2.snapshot.builds.length === 1 && wCrash2.snapshot.deployables[0].data.lock.code === '1357' &&
      wCrash2.snapshot.deployables[0].data.lock.locked === true && wCrash2.snapshot.trees[0].state === 'gone' &&
      Math.abs(wCrash2.clock.timeOfDay - 0.44) < 0.05, { exitBeforeRestart: crashExit, restored: wCrash2.you, snap: { builds: wCrash2.snapshot.builds.length, deploys: wCrash2.snapshot.deployables.length } });
    crashConn2.destroy();
    crash2.send('SIGINT');
    await waitExit(crash2);

    // Future-version file through the full server path: never overwritten.
    const futureServerFile = path.join(TMP, 'future-server.json');
    fs.writeFileSync(futureServerFile, JSON.stringify(futureDoc, null, 2));
    const sFuture = dust.createDustServer({ stateFile: futureServerFile, autosaveMs: 80 });
    servers.push(sFuture);
    const pFuture = await listen(sFuture);
    const connFuture = await wsConnect(pFuture, 'room=main');
    await connFuture.waitType('welcome');
    connFuture.op('build:add', { nid: 1, d: { type: 'foundation_sq', x: 0, z: 0, yaw: 0 } });
    await sleep(150);
    await sFuture.dustShutdown();
    check('C10 full server boot against a newer-version state file runs in memory only and leaves the future document untouched',
      JSON.stringify(JSON.parse(fs.readFileSync(futureServerFile, 'utf8'))) === JSON.stringify(futureDoc), JSON.parse(fs.readFileSync(futureServerFile, 'utf8')));
  } finally {
    for (const child of children) { if (child.exitCode === null) { try { child.kill('SIGKILL'); } catch (e) { /* ignore */ } } }
    for (const srv of servers) { try { if (srv.listening) srv.close(); } catch (e) { /* ignore */ } }
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
  const failed = checks.filter((c) => !c.ok).length;
  console.log((failed === 0 ? 'ALL PASS ' : failed + ' FAILURES ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
