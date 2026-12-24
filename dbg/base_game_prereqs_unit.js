'use strict';
// Focused deterministic probe for the base-game prerequisites handoff:
// identity/operators/rename/starter migration, shared tool-tier yields, Tool
// Cupboard placement/authorization/build gate, sleeping bag cooldowns/beach
// respawn/rename/give and Hammer pickup. No server/browser needed.
// Run from the repository root: node dbg/base_game_prereqs_unit.js
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const persistence = require('../server/persistence');
const operators = require('../server/operators');
const rules = require('../shared/game-rules');
const terrain = require('../shared/terrain-height');

let fails = 0, total = 0;
function check(name, ok, detail) {
  total++; if (!ok) fails++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 1600); } catch (e) { return String(detail); } })()));
}
const clone = (v) => JSON.parse(JSON.stringify(v));
const flat = () => 5;
function mk(name, opts = {}) {
  const r = new Room(name, opts); clearInterval(r.timer);
  r.sent = [];
  const origBroadcast = r.broadcast.bind(r);
  r.broadcast = (m, exceptId) => { r.sent.push(m); return origBroadcast(m, exceptId); };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: [], trees: [] });
  return r;
}
let seq = 0;
function addClient(r, { remoteAddress = '127.0.0.1', name = 'Tester', token = '' } = {}) {
  const id = 'tester' + String(++seq).padStart(4, '0');
  const c = { id, name, color: '#4f8fc0', guestId: id, guestName: name, guestColor: '#4f8fc0', tokenRequested: token,
    requestedName: '', remoteAddress, sent: [], room: null, send(m) { this.sent.push(m); } };
  r.join(c); c.sent.length = 0;
  c.player.x = 0; c.player.y = 5; c.player.z = 4; c.player.alive = true; c.player.health = 100;
  return c;
}
function last(c, t) { for (let i = c.sent.length - 1; i >= 0; i--) if (c.sent[i].t === t) return c.sent[i]; return null; }
function chat(c) { return c.sent.filter((m) => m.t === 'chat').map((m) => m.text); }
function invCount(inv, id) { return inv.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0); }
function fullInv(entries) {
  const inv = new Array(30).fill(null);
  for (const [id, count] of entries) { const i = inv.findIndex((s) => !s); if (i >= 0) inv[i] = { id, count }; }
  return inv;
}
const poly = (cx, cz) => [[cx - 1.5, cz - 1.5], [cx + 1.5, cz - 1.5], [cx + 1.5, cz + 1.5], [cx - 1.5, cz + 1.5]];
function foundation(nid, cx, cz, top = 5.3) {
  return { type: 'foundation_sq', x: cx, z: cz, cx, cz, yaw: 0, top, bottom: top - 0.6, minY: top - 0.6, maxY: top, poly: poly(cx, cz) };
}
function floorSq(nid, cx, cz, top, fid) {
  return { type: 'floor_sq', x: cx, z: cz, cx, cz, yaw: 0, top, minY: top - 0.2, maxY: top, fid, poly: poly(cx, cz) };
}

// ============================ 1. shared tool table ============================
{
  const sum = (tool, base, hits) => { let s = 0; for (let k = 1; k <= hits; k++) s += rules.toolYieldForHit(tool, base, hits, k); return s; };
  check('tool table: rock 50% / stone 75% / metal 100% totals on trees, logs and every node reward',
    sum('axe', rules.TREE_WOOD_TOTAL, rules.TREE_HITS) === 1000 &&
    sum('stone_axe', rules.TREE_WOOD_TOTAL, rules.TREE_HITS) === 750 &&
    sum('rock', rules.TREE_WOOD_TOTAL, rules.TREE_HITS) === 500 &&
    sum('axe', rules.LOG_WOOD_TOTAL, rules.LOG_HITS) === 10 &&
    sum('stone_axe', rules.LOG_WOOD_TOTAL, rules.LOG_HITS) === 7 &&
    sum('rock', rules.LOG_WOOD_TOTAL, rules.LOG_HITS) === 5 &&
    ['pickaxe', 'stone_pickaxe', 'rock'].map((t) => [sum(t, 1000, 14), sum(t, 600, 14), sum(t, 300, 14), sum(t, 20, 14)].join(',')).join('|') ===
      '1000,600,300,20|750,450,225,15|500,300,150,10',
    ['pickaxe', 'stone_pickaxe', 'rock'].map((t) => [sum(t, 1000, 14), sum(t, 600, 14), sum(t, 300, 14), sum(t, 20, 14)]));
  // Integer accounting: every per-hit award is a non-negative integer, the
  // cumulative schedule never over/under-shoots and no hit rounds half a log up.
  let intOk = true, logSeq = [], stoneLogSeq = [];
  for (const [tool, base, hits] of [['rock', 1000, 20], ['stone_axe', 1000, 20], ['rock', 10, 10], ['stone_axe', 10, 10], ['rock', 600, 14], ['stone_pickaxe', 20, 14]]) {
    let prev = 0;
    for (let k = 1; k <= hits; k++) {
      const a = rules.toolYieldForHit(tool, base, hits, k);
      if (!Number.isInteger(a) || a < 0) intOk = false;
      if (tool === 'rock' && base === 10) logSeq.push(a);
      if (tool === 'stone_axe' && base === 10) stoneLogSeq.push(a);
      prev += a;
    }
    if (prev !== rules.toolYieldTotal(tool, base)) intOk = false;
  }
  check('integer accounting: per-hit awards are integers, sums exact, half-log rock alternates 0/1 (total 5), stone log 7',
    intOk && logSeq.reduce((a, b) => a + b, 0) === 5 && logSeq.every((n) => n === 0 || n === 1) &&
    stoneLogSeq.reduce((a, b) => a + b, 0) === 7 && Math.max(...stoneLogSeq) <= 1, { logSeq, stoneLogSeq });
  check('timings: rock 1.4s tree/log and 2.1s node; stone axe 0.8s; stone pickaxe 1.2s; metal unchanged',
    rules.toolSwingInterval('rock', 'tree') === 1.4 && rules.toolSwingInterval('rock', 'log') === 1.4 &&
    rules.toolSwingInterval('rock', 'node') === 2.1 && rules.toolSwingInterval('stone_axe', 'tree') === 0.8 &&
    rules.toolSwingInterval('stone_pickaxe', 'node') === 1.2 && rules.toolSwingInterval('axe', 'tree') === 1.0 &&
    rules.toolSwingInterval('pickaxe', 'node') === 1.5);
  check('eligibility: rock hits trees/logs/nodes; stone axe only trees/logs; stone pickaxe only nodes; metal unchanged',
    rules.toolCanHarvest('rock', 'tree') && rules.toolCanHarvest('rock', 'log') && rules.toolCanHarvest('rock', 'node') &&
    rules.toolCanHarvest('stone_axe', 'tree') && rules.toolCanHarvest('stone_axe', 'log') && !rules.toolCanHarvest('stone_axe', 'node') &&
    rules.toolCanHarvest('stone_pickaxe', 'node') && !rules.toolCanHarvest('stone_pickaxe', 'tree') &&
    rules.toolCanHarvest('axe', 'log') && rules.toolCanHarvest('pickaxe', 'node') && !rules.toolCanHarvest('hammer', 'tree'));
  const recipe = (id) => rules.CRAFT_RECIPES.find((r) => r.id === id);
  check('recipes: rock 10 stone; torch 10 wood+5 cloth; stone tools 200 wood+100 stone; bag 30 cloth; cupboard 1000 wood',
    JSON.stringify(recipe('rock') && recipe('rock').cost) === '{"stone":10}' && recipe('rock').category === 'tools' &&
    JSON.stringify(recipe('torch') && recipe('torch').cost) === '{"wood":10,"cloth":5}' && recipe('torch').category === 'tools' &&
    JSON.stringify(recipe('stone_axe').cost) === '{"wood":200,"stone":100}' && JSON.stringify(recipe('stone_pickaxe').cost) === '{"wood":200,"stone":100}' &&
    JSON.stringify(recipe('sleeping_bag').cost) === '{"cloth":30}' && recipe('sleeping_bag').category === 'items' &&
    JSON.stringify(recipe('tool_cupboard').cost) === '{"wood":1000}' && recipe('tool_cupboard').category === 'construction');
  check('starter kit is exactly one Rock + one Torch in hotbar slots 0/1 and Metal baselines are unchanged',
    JSON.stringify(rules.starterInventory().map((s) => s ? s.id + ':' + s.count : null).filter(Boolean)) === '["rock:1","torch:1"]' &&
    rules.starterInventory()[24].id === 'rock' && rules.starterInventory()[25].id === 'torch' &&
    rules.SWING_CFG.axe.interval === 1.0 && rules.SWING_CFG.axe.duration === 0.40 && rules.SWING_CFG.axe.impact === 0.50 &&
    rules.SWING_CFG.pickaxe.interval === 1.5 && rules.SWING_CFG.pickaxe.impact === 0.46 && rules.TREE_WOOD_PER_HIT === 50);
}

// ============================ 2. operators / host-local address ==============
{
  const localSet = new Set(['127.0.0.1', '::1', '192.168.1.50', '10.0.0.7']);
  check('operator address normalisation: IPv4-mapped IPv6, zone ids, loopback and local interfaces',
    operators.normalizeAddress('::ffff:127.0.0.1') === '127.0.0.1' &&
    operators.normalizeAddress('::FFFF:192.168.1.50') === '192.168.1.50' &&
    operators.normalizeAddress('fe80::1%eth0') === 'fe80::1' &&
    operators.isHostLocalAddress('127.0.0.1', localSet) && operators.isHostLocalAddress('::1', localSet) &&
    operators.isHostLocalAddress('::ffff:127.0.0.1', localSet) && operators.isHostLocalAddress('192.168.1.50', localSet) &&
    operators.isHostLocalAddress('::ffff:10.0.0.7', localSet) &&
    !operators.isHostLocalAddress('203.0.113.9', localSet) && !operators.isHostLocalAddress('', localSet) &&
    !operators.isHostLocalAddress(undefined, localSet) && !operators.isHostLocalAddress('192.168.1.51', localSet));
}

// ============================ 3. identity / gate / rename / starter ==========
{
  const r = mk('identity');
  const host = addClient(r, { remoteAddress: '127.0.0.1', name: 'Host' });
  const mapped = addClient(r, { remoteAddress: '::ffff:127.0.0.1', name: 'Mapped' });
  const remote = addClient(r, { remoteAddress: '203.0.113.7', name: 'Remote' });
  const missing = addClient(r, { remoteAddress: '', name: 'NoAddr' });
  check('host-local loopback/mapped connections are operators; remote/missing addresses are regular players',
    host.profile.operator === true && mapped.profile.operator === true && remote.profile.operator === false && missing.profile.operator === false);
  check('fresh profile starts with exactly Rock+Torch (selection 0) and nothing else',
    host.profile.inventory.filter(Boolean).length === 2 && host.profile.inventory[24].id === 'rock' && host.profile.inventory[25].id === 'torch' && host.profile.selected === 0);

  // Regular players: EVERY slash command rejected before side effects, /help included.
  const beforeBots = r.agents.bots.size, beforeChat = r.chatLog.length, beforeInv = JSON.stringify(remote.profile.inventory);
  let allRejected = true, allQuiet = true;
  for (const text of ['/help', '/give rock 99', '/spawnbot', '/day', '/operator list', '/operator grant ' + remote.id, '/nope', '/', ' /help']) {
    remote.sent.length = 0;
    r.handleOp(remote, { t: 'op', op: 'chat:send', text });
    const c = chat(remote);
    if (!(c.length === 1 && /Operators only/.test(c[0]))) allRejected = false;
    if (r.agents.bots.size !== beforeBots || r.chatLog.length !== beforeChat || JSON.stringify(remote.profile.inventory) !== beforeInv) allQuiet = false;
  }
  check('regular player: every slash command (incl. /help, /operator) refused privately with no side effects', allRejected && allQuiet);
  remote.sent.length = 0; r.handleOp(remote, { t: 'op', op: 'chat:send', text: 'hello there' });
  check('regular player: normal chat still broadcasts', r.chatLog.length === beforeChat + 1 && r.chatLog[r.chatLog.length - 1].text === 'hello there');

  // /operator list / grant / revoke by any operator.
  host.sent.length = 0; r.handleOp(host, { t: 'op', op: 'chat:send', text: '/operator list' });
  const listMsg = chat(host).join('\n');
  check('/operator list shows names with stable IDs and operator/regular flags',
    listMsg.includes('Host') && listMsg.includes(host.id) && listMsg.includes('Remote') && listMsg.includes(remote.id) && listMsg.includes('OPERATOR') && listMsg.includes('regular'), listMsg);
  host.sent.length = 0; r.handleOp(host, { t: 'op', op: 'chat:send', text: '/operator grant ' + remote.id });
  check('/operator grant gives a remote player operator status (explicit)', r.isOperator(remote) === true && remote.profile.operatorExplicit === true && /Granted operator/.test(chat(host).join('\n')));
  remote.sent.length = 0; r.handleOp(remote, { t: 'op', op: 'chat:send', text: '/help' });
  check('granted operator can run /help and sees /operator + /spawnbot entries', chat(remote).some((t) => t.includes('/operator') && t.includes('/spawnbot')), chat(remote));
  remote.sent.length = 0; r.handleOp(remote, { t: 'op', op: 'chat:send', text: '/operator revoke ' + host.id + '' });
  // Any operator can revoke any player, including a host-local one.
  check('any operator can revoke any player; explicit revoke wins over loopback default', r.isOperator(host) === false && host.profile.operatorExplicit === true);
  host.sent.length = 0; r.handleOp(host, { t: 'op', op: 'chat:send', text: '/operator grant ' + host.id });
  // host is no longer operator -> its own grant must be refused.
  check('revoked operator can no longer run commands or re-grant itself', chat(host).some((t) => /Operators only/.test(t)) && r.isOperator(host) === false);
  // Another still-operator (remote) can re-grant host.
  remote.sent.length = 0; r.handleOp(remote, { t: 'op', op: 'chat:send', text: '/operator grant ' + host.id });
  check('another operator can grant the host-local player back', r.isOperator(host) === true && host.profile.operatorExplicit === true, chat(remote));
  host.sent.length = 0; r.handleOp(host, { t: 'op', op: 'chat:send', text: '/operator grant p_does_not_exist' });
  check('/operator grant unknown id refused honestly', last(host, 'chat') && /No player with ID/.test(last(host, 'chat').text));
  // Explicit revoke persists across reconnect from loopback; explicit grant persists for remote.
  const revokeTarget = addClient(r, { remoteAddress: '127.0.0.1', name: 'Revoked' });
  r.setOperator(revokeTarget.id, false);
  revokeTarget.room = null; r.leave(revokeTarget);
  const rejoinRevoked = { id: 'rejoinRev', name: 'Revoked', color: '#4f8fc0', guestId: 'rejoinRev', guestName: 'Revoked', guestColor: '#4f8fc0',
    tokenRequested: revokeTarget.playerToken, requestedName: '', remoteAddress: '127.0.0.1', sent: [], room: null, send(m) { this.sent.push(m); } };
  r.join(rejoinRevoked);
  check('explicit revoke is authoritative across reconnect from loopback', r.isOperator(rejoinRevoked) === false && rejoinRevoked.player.id === revokeTarget.id);
  remote.room = null; r.leave(remote);
  const rejoinGranted = { id: 'rejoinG', name: 'Remote', color: '#4f8fc0', guestId: 'rejoinG', guestName: 'Remote', guestColor: '#4f8fc0',
    tokenRequested: remote.playerToken, requestedName: '', remoteAddress: '203.0.113.9', sent: [], room: null, send(m) { this.sent.push(m); } };
  r.join(rejoinGranted);
  check('explicit grant persists across reconnect from a different remote address', r.isOperator(rejoinGranted) === true);
  // Host-local default applies to any new host profile (not tab order): a second host tab is an operator.
  const host2 = addClient(r, { remoteAddress: '127.0.0.1', name: 'Host2' });
  check('extra host connection gets its own player id and host-local operator default', host2.id !== host.id && host2.profile.operator === true);

  // Rename: display name only.
  const opBefore = host.profile.operator, explicitBefore = host.profile.operatorExplicit, tokenBefore = host.playerToken, idBefore = host.id;
  host.sent.length = 0; rejoinGranted.sent.length = 0;
  r.handleOp(host, { t: 'op', op: 'player:rename', name: '  Sir   Dust  ' });
  check('rename trims display name, updates own + everyone else, broadcasts player:renamed',
    host.player.name === 'Sir   Dust' && host.name === 'Sir   Dust' && last(rejoinGranted, 'player:renamed') && last(rejoinGranted, 'player:renamed').name === 'Sir   Dust');
  check('rename keeps id, token, operator flag and explicit flag unchanged',
    host.id === idBefore && host.player.id === idBefore && host.playerToken === tokenBefore && host.profile.operator === opBefore && host.profile.operatorExplicit === explicitBefore);
  host.sent.length = 0; r.handleOp(host, { t: 'op', op: 'player:rename', name: '   ' });
  check('rename rejects empty names', host.player.name === 'Sir   Dust' && last(host, 'player:rename:rejected') && last(host, 'player:rename:rejected').reason === 'empty');
  host.sent.length = 0; r.handleOp(host, { t: 'op', op: 'player:rename', name: 'This display name is too long' });
  check('rename rejects over-18-character names', host.player.name === 'Sir   Dust' && last(host, 'player:rename:rejected').reason === 'too_long');
  const dup = addClient(r, { remoteAddress: '203.0.113.30', name: 'Duplicate' });
  r.handleOp(dup, { t: 'op', op: 'player:rename', name: 'Sir   Dust' });
  check('duplicate display names are allowed; ids stay distinct', dup.player.name === 'Sir   Dust' && dup.id !== host.id);

  // Ownership stays keyed by the stable player id across rename.
  host.profile.inventory = fullInv([['build_plan', 1], ['wood', 5000], ['hammer', 1], ['stone', 500]]);
  r.handleOp(host, { t: 'op', op: 'build:add', nid: 1, d: foundation(1, 0, 2.5) });
  const ownedBuild = r.world.builds.get(host.id + ':b1');
  r.handleOp(host, { t: 'op', op: 'player:rename', name: 'Renamed Again' });
  check('ownership keys (builds) stay on the stable id after rename', !!ownedBuild && ownedBuild.owner === host.id && r.profileById(host.id).player.name === 'Renamed Again');
  host.sent.length = 0; r.handleOp(host, { t: 'op', op: 'chat:send', text: '/operator list' });
  check('/operator list reflects the new display name with the same stable id', chat(host).join('').includes('Renamed Again') && chat(host).join('').includes(host.id));

  // Export/restore keeps operator, explicit flag, rename, ownership and starter.
  const snap = clone(r.exportState());
  const r2 = mk('identity'); r2.restoreState(snap);
  const prHost = r2.profileById(host.id), prRemote = r2.profileById(remote.id);
  check('export/restore keeps operator flags, explicit flags, renamed name and owned build owner id',
    prHost && prHost.operator === true && prHost.operatorExplicit === true && prHost.player.name === 'Renamed Again' &&
    prRemote && prRemote.operator === true && prRemote.operatorExplicit === true && r2.world.builds.get(host.id + ':b1').owner === host.id);

  // One-time legacy starter reset (per-room revision marker).
  const legacy = clone(r.exportState());
  delete legacy.starterKitRevision;
  for (const p of legacy.profiles) {
    p.inventory = new Array(30).fill(null);
    p.inventory[24] = { id: 'axe', count: 1 }; p.inventory[25] = { id: 'build_plan', count: 1 };
    p.inventory[9] = { id: 'field_shirt', count: 1 }; p.selected = 3;
  }
  legacy.profiles[0].equipment = { shirt: 'field_shirt' };
  const r3 = mk('identity'); r3.restoreState(legacy);
  const allReset = [...r3.profiles.values()].every((p) => p.inventory[24].id === 'rock' && p.inventory[25].id === 'torch' &&
    p.selected === 0 && p.inventory.filter(Boolean).length === 2);
  check('legacy save (no starterKitRevision): EVERY profile incl. offline reset to Rock+Torch, rock slot selected; equipment kept',
    allReset && r3.starterKitRevision === rules.STARTER_KIT_REVISION && r3.profiles.get(host.playerToken).equipment.shirt === 'field_shirt');
  // Custom inventory after the revision persists across restore (no re-wipe).
  const c3 = { id: 'rejoin3', name: 'Rejoin3', color: '#4f8fc0', guestId: 'rejoin3', guestName: 'Rejoin3', guestColor: '#4f8fc0',
    tokenRequested: host.playerToken, requestedName: '', remoteAddress: '127.0.0.1', sent: [], room: null, send(m) { this.sent.push(m); } };
  r3.join(c3); c3.sent.length = 0;
  r3.handleOp(c3, { t: 'op', op: 'player:loadout', inventory: [{ id: 'wood', count: 77 }], selected: 1 });
  const legacy2 = clone(r3.exportState());
  const r4 = mk('identity'); r4.restoreState(legacy2);
  const p4 = r4.profileById(host.id);
  check('later restarts with the current revision do NOT wipe inventories again', p4.inventory[0] && p4.inventory[0].id === 'wood' && p4.inventory[0].count === 77 && p4.selected === 1);
  // Fresh profiles on a room that was restored with the current revision still get starter.
  const freshAfter = addClient(r4, { remoteAddress: '203.0.113.40', name: 'Newcomer' });
  check('a fresh profile in a restored room still gets the starter kit', freshAfter.profile.inventory[24].id === 'rock' && freshAfter.profile.inventory[25].id === 'torch');

  // Document-level persistence migration v2 -> v3 (offline + online profiles reset once).
  const v2 = { format: 'dust-state', version: 2, rooms: { r: { profiles: [
    { token: 'UNIT_TOK_OFFLINE_00001', player: { id: 'p_offline01', name: 'Offline' }, inventory: [{ id: 'axe', count: 1 }], selected: 4, guns: { magazines: { rifle: 3 } }, equipment: { boots: 'field_boots' }, lastSeenAt: 5 },
    { token: 'UNIT_TOK_ONLINE_000002', player: { id: 'p_online0002', name: 'Online' }, inventory: null, selected: 2 },
  ], builds: [{ uid: 'keep:b1' }], agents: { nextBotSeq: 3, bots: [] } } } };
  const mig = persistence.migrateState(v2);
  const mr = mig.state && mig.state.rooms && mig.state.rooms.r;
  check('migration v2→v3 resets every saved profile to starter (offline/online), clears guns, marks starterKitRevision, keeps equipment/builds/agents',
    mig.ok && mig.state.version === persistence.STATE_VERSION && persistence.STATE_VERSION === 3 &&
    mr.profiles[0].inventory[24].id === 'rock' && mr.profiles[0].inventory[25].id === 'torch' && mr.profiles[0].inventory.filter(Boolean).length === 2 &&
    mr.profiles[0].selected === 0 && mr.profiles[0].guns === null && mr.profiles[0].equipment.boots === 'field_boots' &&
    mr.profiles[1].inventory[24].id === 'rock' && mr.profiles[1].inventory[25].id === 'torch' && mr.profiles[1].selected === 0 &&
    mr.starterKitRevision === rules.STARTER_KIT_REVISION && mr.builds.length === 1 && mr.agents.nextBotSeq === 3);
  const r5 = mk('mig'); r5.restoreState(clone(mr));
  check('Room.restoreState of the migrated v3 room keeps starter and revision (no second wipe)', r5.profileById('p_offline01').inventory[24].id === 'rock' && r5.starterKitRevision === rules.STARTER_KIT_REVISION);
}

// ============================ 4. Tool Cupboard ================================
{
  const r = mk('cupboard');
  const a = addClient(r, { remoteAddress: '127.0.0.1', name: 'Owner' });
  const b = addClient(r, { remoteAddress: '198.51.100.4', name: 'Raider' });
  const fresh = () => fullInv([['build_plan', 1], ['wood', 9000], ['hammer', 1], ['stone', 500]]);
  a.profile.inventory = fresh(); b.profile.inventory = fresh();
  for (const c of [a, b]) { c.player.x = 0; c.player.z = 3; c.player.y = 4.7; c.player.yaw = 0; c.player.headYaw = 0; c.player.pitch = -0.4; }
  r.handleOp(a, { t: 'op', op: 'build:add', nid: 1, d: foundation(1, 0, 2.5) });
  r.handleOp(a, { t: 'op', op: 'build:add', nid: 2, d: foundation(2, 0, 2.5, 8.3) }); // not valid: same pos stacked foundation is fine server-side
  // Fresh foundation at a distant spot for floor test.
  r.handleOp(a, { t: 'op', op: 'build:add', nid: 3, d: foundation(3, 120, 0) });
  check('test foundations built (owned by a)', r.world.builds.has(a.id + ':b1') && r.world.builds.has(a.id + ':b3'));
  // Bare ground rejected.
  a.sent.length = 0;
  r.handleOp(a, { t: 'op', op: 'deploy:add', nid: 1, type: 'tool_cupboard', data: { hostNid: 1, x: 20, z: 20, base: 5.0, yaw: 0, supportType: 'ground' } });
  check('Tool Cupboard rejected on bare ground (not_on_foundation), no record', last(a, 'deploy:rejected') && last(a, 'deploy:rejected').reason === 'not_on_foundation' && r.world.deployables.size === 0, a.sent.slice(-2));
  // Partially-off footprint rejected (corner outside slab).
  a.sent.length = 0;
  r.handleOp(a, { t: 'op', op: 'deploy:add', nid: 2, type: 'tool_cupboard', data: { hostNid: 1, x: 1.4, z: 2.5, base: 5.3, yaw: 0, supportType: 'foundation_sq' } });
  check('Tool Cupboard footprint must be fully inside the foundation/floor', last(a, 'deploy:rejected') && last(a, 'deploy:rejected').reason === 'not_on_foundation', a.sent.slice(-2));
  // Wrong base height rejected.
  a.sent.length = 0;
  r.handleOp(a, { t: 'op', op: 'deploy:add', nid: 3, type: 'tool_cupboard', data: { hostNid: 1, x: 0, z: 2.5, base: 6.8, yaw: 0, supportType: 'foundation_sq' } });
  check('Tool Cupboard on a foundation at a mismatched base height rejected', last(a, 'deploy:rejected') && last(a, 'deploy:rejected').reason === 'not_on_foundation');
  // Valid placement on foundation.
  a.sent.length = 0;
  r.handleOp(a, { t: 'op', op: 'deploy:add', nid: 1, type: 'tool_cupboard', data: { hostNid: 1, x: 0, z: 2.5, base: 5.3, yaw: 0, supportType: 'foundation_sq', authorized: [a.id, b.id] } });
  const cup = r.world.deployables.get(a.id + ':e1');
  check('cupboard placed on foundation: owned by placer, authorized starts EMPTY (client authorized list ignored)',
    !!cup && cup.type === 'tool_cupboard' && cup.owner === a.id && Array.isArray(cup.authorized) && cup.authorized.length === 0 && cup.data.base === 5.3, a.sent.slice(-2));
  check('deploy:add broadcast carries authorized: [] for the new cupboard', r.sent.some((m) => m.t === 'deploy:add' && m.uid === cup.uid && Array.isArray(m.authorized) && m.authorized.length === 0));
  const cupUid = cup.uid;
  // Floor placement accepted too (floor_sq needs fid owner; top 8.3).
  r.handleOp(a, { t: 'op', op: 'deploy:add', nid: 2, type: 'tool_cupboard', data: { hostNid: 1, x: 120, z: 0, base: 5.3, yaw: 0, supportType: 'foundation_sq' } });
  const cup2 = r.world.deployables.get(a.id + ':e2');
  check('first cupboard at x=120 is >= 100 m away so accepted', !!cup2 && cup2.type === 'tool_cupboard', a.sent.slice(-2));
  // Overlap: second cupboard within 100 m rejected.
  a.sent.length = 0;
  r.handleOp(a, { t: 'op', op: 'deploy:add', nid: 3, type: 'tool_cupboard', data: { hostNid: 1, x: 0.2, z: 2.4, base: 5.3, yaw: 0, supportType: 'foundation_sq' } });
  check('second cupboard within 100 m rejected (cupboard_too_close) with no record', last(a, 'deploy:rejected') && last(a, 'deploy:rejected').reason === 'cupboard_too_close' && !r.world.deployables.has(a.id + ':e3'), a.sent.slice(-2));

  // --- Build gate ---
  const bWoodBefore = invCount(b.profile.inventory, 'wood');
  b.sent.length = 0;
  r.handleOp(b, { t: 'op', op: 'build:add', nid: 10, d: foundation(10, 10, 10) });
  check('unauthorized build:add inside 50 m rejected with NO charge and NO build', last(b, 'build:rejected') && last(b, 'build:rejected').reason === 'cupboard_unauthorized' &&
    !r.world.builds.has(b.id + ':b10') && invCount(b.profile.inventory, 'wood') === bWoodBefore, b.sent.slice(-2));
  b.sent.length = 0;
  r.handleOp(b, { t: 'op', op: 'build:add', nid: 11, d: foundation(11, 80, 80) });
  check('build outside every 50 m radius allowed for an unauthorized player', r.world.builds.has(b.id + ':b11'), b.sent.slice(-2));
  // Build:upgrade gated (unauthorized player hammer-upgrades the owner's wall inside the radius).
  r.handleOp(a, { t: 'op', op: 'build:add', nid: 4, d: { type: 'wall', x: 0, z: 0.5, cx: 0, cz: 0.5, yaw: 0, base: 5.3, top: 8.3, minY: 5.3, maxY: 8.3, fid: 1 } });
  const wall = r.world.builds.get(a.id + ':b4');
  check('test wall inside radius built by the (still unauthorized) owner is rejected until authorized', !wall && last(a, 'build:rejected') && last(a, 'build:rejected').reason === 'cupboard_unauthorized');
  // Owner is NOT auto-authorized: authorize self then wall builds.
  a.sent.length = 0; r.handleOp(a, { t: 'op', op: 'cupboard:set-self', uid: cupUid, authorized: true });
  check('self-authorization adds the stable id and broadcasts cupboard:set', cup.authorized.includes(a.id) && last(b, 'cupboard:set') && last(b, 'cupboard:set').authorized.includes(a.id));
  r.handleOp(a, { t: 'op', op: 'cupboard:set-self', uid: cupUid, authorized: true });
  check('repeated Authorize is idempotent (explicit desired state, no duplicate)', cup.authorized.filter((id) => id === a.id).length === 1);
  a.sent.length = 0;
  r.handleOp(a, { t: 'op', op: 'build:add', nid: 4, d: { type: 'wall', x: 0, z: 0.5, cx: 0, cz: 0.5, yaw: 0, base: 5.3, top: 8.3, minY: 5.3, maxY: 8.3, fid: 1 } });
  const wall2 = r.world.builds.get(a.id + ':b4');
  check('authorized player can build inside the radius', !!wall2, a.sent.slice(-2));
  // Unauthorized upgrade blocked, authorized upgrade allowed.
  b.player.x = 0; b.player.z = 3; b.player.y = 5.3; b.player.headYaw = Math.PI; b.player.pitch = 0;
  b.sent.length = 0;
  r.handleOp(b, { t: 'op', op: 'build:upgrade', uid: wall2.uid, tier: 'stone' });
  check('unauthorized build:upgrade inside radius rejected, tier unchanged, no material charge', last(b, 'build:upgrade:rejected') && last(b, 'build:upgrade:rejected').reason === 'cupboard_unauthorized' && wall2.tier === 'wood' && invCount(b.profile.inventory, 'stone') === 500, b.sent.slice(-2));

  // Unauthorized deploy:add gated for every kind (door, chest, ladder, bag, furnace, cupboard).
  b.sent.length = 0;
  for (const [type, data] of [['chest', { hostNid: 1, x: 1, z: 2, base: 5.3, yaw: 0 }], ['small_chest', { hostNid: 1, x: -1, z: 2, base: 5.3, yaw: 0 }],
    ['furnace', { hostNid: 1, x: 0.8, z: 2.8, base: 5.3, yaw: 0 }], ['ladder', { hostNid: 1, x: 0, z: 1.2, base: 5.3, yaw: 0, nx: 0, nz: 1, tx: 1, tz: 0 }],
    ['sleeping_bag', { hostNid: null, x: 0, z: 3, base: 5, yaw: 0, supportType: 'ground' }], ['door', { hostNid: 4, x: 0, z: 0.5, base: 5.3, yaw: 0 }]]) {
    r.handleOp(b, { t: 'op', op: 'deploy:add', nid: 20, type, data });
  }
  const gatedTypes = b.sent.filter((m) => m.t === 'deploy:rejected' && m.reason === 'cupboard_unauthorized').length;
  check('unauthorized deploy:add gated for all kinds (chest/small_chest/furnace/ladder/bag/door) with no records',
    gatedTypes === 6 && ![...r.world.deployables.values()].some((d) => d.uid.startsWith(b.id + ':')), { gatedTypes, rejects: b.sent.filter((m) => m.t === 'deploy:rejected').map((m) => m.reason) });
  // Unauthorized hammer pickup gated inside radius: a's chest near its own cupboard, b tries pickup.
  a.sent.length = 0;
  r.handleOp(a, { t: 'op', op: 'deploy:add', nid: 10, type: 'chest', data: { hostNid: 1, x: 0.5, z: 2.2, base: 5.3, yaw: 0, supportType: 'foundation_sq' } });
  const aChest = r.world.deployables.get(a.id + ':e10');
  check('authorized owner can place a chest inside its cupboard radius', !!aChest, a.sent.slice(-2));
  // Now revoke a's authorization; a cannot pick up its own chest until authorized again.
  r.handleOp(a, { t: 'op', op: 'cupboard:set-self', uid: cupUid, authorized: false });
  a.sent.length = 0;
  r.handleOp(a, { t: 'op', op: 'deploy:pickup', uid: aChest.uid });
  check('Hammer pickup inside an unauthorized radius is rejected (no removal, no item)', last(a, 'deploy:pickup:rejected') && last(a, 'deploy:pickup:rejected').reason === 'cupboard_unauthorized' && r.world.deployables.has(aChest.uid), a.sent.slice(-2));
  r.handleOp(a, { t: 'op', op: 'cupboard:set-self', uid: cupUid, authorized: true });

  // Allowed inside an unauthorized radius: removal/destruction, harvesting, container use, C4 arm.
  b.sent.length = 0;
  r.handleOp(b, { t: 'op', op: 'deploy:remove', uid: aChest.uid });
  check('ALLOWED: deploy:remove (breaking) stays ungated inside an unauthorized radius', !r.world.deployables.has(aChest.uid), b.sent.slice(-2));
  r.handleOp(b, { t: 'op', op: 'build:remove', uid: wall2.uid });
  check('ALLOWED: build:remove (breaking a structure) stays ungated inside an unauthorized radius', !r.world.builds.has(wall2.uid));
  b.sent.length = 0;
  r.handleOp(b, { t: 'op', op: 'tree:hit', i: 77 });
  r.handleOp(b, { t: 'op', op: 'resource:hit', id: 'stone-77' });
  check('ALLOWED: harvesting/damaging trees + resource nodes stays ungated', r.world.trees.get(77).health === 19 && r.world.resources.get('stone-77').health === 13, b.sent.slice(-2));
  // C4 arming inside the radius still accepted (destruction is allowed).
  r.handleOp(a, { t: 'op', op: 'build:add', nid: 5, d: { type: 'wall', x: 0, z: 4.5, cx: 0, cz: 4.5, yaw: 0, base: 5.3, top: 8.3, minY: 5.3, maxY: 8.3, fid: 1 } });
  const wall3 = r.world.builds.get(a.id + ':b5');
  b.sent.length = 0;
  r.handleOp(b, { t: 'op', op: 'drop:add', uid: b.id + ':d1', id: 'c4', count: 1, c4Live: true, pos: [1, 6, 2], quat: [0, 0, 0, 1] });
  r.handleOp(b, { t: 'op', op: 'c4:arm', uid: b.id + ':d1', targetKind: 'build', targetUid: wall3.uid });
  check('ALLOWED: C4 throw/arm inside an unauthorized radius stays ungated', r.world.drops.get(b.id + ':d1').c4Armed === true && r.world.drops.get(b.id + ':d1').c4TargetUid === wall3.uid, b.sent.slice(-2));

  // Authorization management: deauthorize, unauthorized clear refusal, authorized clear.
  b.sent.length = 0; r.handleOp(b, { t: 'op', op: 'cupboard:clear', uid: cupUid });
  check('unauthorized Clear is refused privately and leaves the list unchanged', last(b, 'cupboard:rejected') && last(b, 'cupboard:rejected').reason === 'not_authorized' &&
    cup.authorized.includes(a.id) && chat(b).some((t) => /authorized player/.test(t)), { reject: last(b, 'cupboard:rejected'), chat: chat(b) });
  a.sent.length = 0; r.handleOp(a, { t: 'op', op: 'cupboard:clear', uid: cupUid });
  check('authorized Clear empties the list and broadcasts', cup.authorized.length === 0 && last(b, 'cupboard:set') && last(b, 'cupboard:set').authorized.length === 0);
  // After clear, a is no longer authorized -> building blocked again.
  a.sent.length = 0; r.handleOp(a, { t: 'op', op: 'build:add', nid: 6, d: { type: 'wall', x: 1.5, z: 2.5, cx: 1.5, cz: 2.5, yaw: 0, base: 5.3, top: 8.3, minY: 5.3, maxY: 8.3, fid: 1 } });
  check('after Clear, the former authorized player is blocked again', last(a, 'build:rejected') && last(a, 'build:rejected').reason === 'cupboard_unauthorized');
  // Persist auth list + data + owner.
  r.handleOp(a, { t: 'op', op: 'cupboard:set-self', uid: cupUid, authorized: true });
  const snap = clone(r.exportState());
  const r2 = mk('cupboard'); r2.restoreState(snap);
  const cupR = r2.world.deployables.get(cupUid);
  check('cupboard owner/data/authorization persist through export→restore', cupR && cupR.type === 'tool_cupboard' && cupR.owner === a.id && cupR.authorized.includes(a.id) && cupR.data.x === 0 && cupR.data.z === 2.5);
  check('snapshot includes cupboard authorized list; old saves without it restore to []',
    clone(r2.snapshot()).deployables.some((d) => d.uid === cupUid && d.authorized.includes(a.id)) &&
    (() => { const old = clone(snap); for (const d of old.deployables) delete d.authorized; const r3 = mk('old'); r3.restoreState(old); const c = r3.world.deployables.get(cupUid); return !!c && Array.isArray(c.authorized) && c.authorized.length === 0; })());

  // --- Hammer pickup: ordinary deployables, refusals, contents/lock, return path ---
  const c = addClient(r, { remoteAddress: '203.0.113.55', name: 'Picker' });
  c.profile.inventory = fullInv([['hammer', 1], ['wood', 3000]]);
  c.player.x = 0; c.player.y = 5; c.player.z = 4; c.player.yaw = 0; c.player.headYaw = 0; c.player.pitch = -0.4;
  // Give c ownership of a fresh chest by placing it outside the cupboard radius with c.
  const cInv = c.profile.inventory;
  r.handleOp(c, { t: 'op', op: 'deploy:add', nid: 1, type: 'chest', data: { hostNid: null, x: 200, z: 200, base: 5.3, yaw: 0 } });
  // Server accepts legacy deploy:add (only cupboard has support strictness) -> c owns it, outside 50 m.
  const cChest = r.world.deployables.get(c.id + ':e1');
  check('ordinary chest placed outside cupboard radius via legacy deploy:add is owned by placer', !!cChest && cChest.owner === c.id);
  // Too far.
  c.sent.length = 0; r.handleOp(c, { t: 'op', op: 'deploy:pickup', uid: cChest.uid });
  check('pickup refused when too far', last(c, 'deploy:pickup:rejected') && last(c, 'deploy:pickup:rejected').reason === 'too_far' && r.world.deployables.has(cChest.uid), c.sent.slice(-2));
  // Move near but look away -> not_facing.
  c.player.x = 200; c.player.z = 202; c.player.y = 5.3; c.player.yaw = Math.PI; c.player.headYaw = Math.PI; c.player.pitch = -0.4; // looking +z, away from the chest at z=200
  c.sent.length = 0; r.handleOp(c, { t: 'op', op: 'deploy:pickup', uid: cChest.uid });
  check('pickup refused when not facing the deployable', last(c, 'deploy:pickup:rejected') && last(c, 'deploy:pickup:rejected').reason === 'not_facing', c.sent.slice(-2));
  // Turn around to face it (-z from player at 202 toward 200).
  c.player.yaw = 0; c.player.headYaw = 0;
  // Missing hammer.
  const hammerStash = c.profile.inventory.find((s) => s && s.id === 'hammer');
  c.profile.inventory = c.profile.inventory.map((s) => s && s.id === 'hammer' ? null : s);
  c.sent.length = 0; r.handleOp(c, { t: 'op', op: 'deploy:pickup', uid: cChest.uid });
  check('pickup refused without a Hammer in the authoritative inventory', last(c, 'deploy:pickup:rejected') && last(c, 'deploy:pickup:rejected').reason === 'missing_hammer', c.sent.slice(-2));
  c.profile.inventory[29] = hammerStash || { id: 'hammer', count: 1 };
  // Owner only: another player with a hammer cannot pick c's chest.
  b.player.x = 200; b.player.z = 202; b.player.yaw = 0; b.player.headYaw = 0; b.player.y = 5.3;
  b.sent.length = 0; r.handleOp(b, { t: 'op', op: 'deploy:pickup', uid: cChest.uid });
  check('pickup refused for a non-owner', last(b, 'deploy:pickup:rejected') && last(b, 'deploy:pickup:rejected').reason === 'not_owner' && r.world.deployables.has(cChest.uid));
  // Contents refusal.
  r.handleOp(c, { t: 'op', op: 'chest:set', uid: cChest.uid, items: [{ id: 'wood', count: 3 }] });
  c.sent.length = 0; r.handleOp(c, { t: 'op', op: 'deploy:pickup', uid: cChest.uid });
  check('pickup refused while a chest has items (nothing dropped/lost)', last(c, 'deploy:pickup:rejected') && last(c, 'deploy:pickup:rejected').reason === 'container_has_contents' && r.world.deployables.get(cChest.uid).state.items[0].count === 3);
  r.handleOp(c, { t: 'op', op: 'chest:set', uid: cChest.uid, items: [] });
  // Inventory full refusal.
  const savedInv = clone(c.profile.inventory);
  c.profile.inventory = new Array(30).fill(null).map(() => ({ id: 'wood', count: 1000 }));
  c.profile.inventory[0] = { id: 'hammer', count: 1 }; // full inventory but still holding the Hammer
  c.sent.length = 0; r.handleOp(c, { t: 'op', op: 'deploy:pickup', uid: cChest.uid });
  check('pickup refused with a full inventory (no item lost)', last(c, 'deploy:pickup:rejected') && last(c, 'deploy:pickup:rejected').reason === 'inventory_full' && r.world.deployables.has(cChest.uid));
  c.profile.inventory = savedInv;
  // Success: removes record, returns item through inventory:set, inventory count grows by 1.
  const chestCountBefore = invCount(c.profile.inventory, 'chest');
  c.sent.length = 0; r.handleOp(c, { t: 'op', op: 'deploy:pickup', uid: cChest.uid });
  check('owned empty chest picked up: record removed, item returned once via inventory:set, deploy:remove reason pickup',
    !r.world.deployables.has(cChest.uid) && invCount(c.profile.inventory, 'chest') === chestCountBefore + 1 &&
    last(c, 'inventory:set') && last(c, 'inventory:set').reason === 'deploy:pickup' && last(c, 'inventory:set').item === 'chest' &&
    r.sent.some((m) => m.t === 'deploy:remove' && m.uid === cChest.uid && m.reason === 'pickup'));
  // Redeploy consumes that item again and is owned by the same id; no duplicate.
  c.player.x = 200; c.player.z = 202; c.player.y = 5.3;
  r.handleOp(c, { t: 'op', op: 'deploy:add', nid: 2, type: 'chest', data: { hostNid: null, x: 200, z: 200, base: 5.3, yaw: 0 } });
  const cChest2 = r.world.deployables.get(c.id + ':e2');
  // Redeploying consumes the returned item through the ordinary client
  // loadout sync (the client decrements its stack; the profile adopts it).
  r.handleOp(c, { t: 'op', op: 'player:loadout', inventory: c.profile.inventory.map((s) => s && s.id === 'chest' ? null : s), selected: 0 });
  check('redeployed chest exists once and the returned item was consumed by the redeploy (no duplication)', !!cChest2 && invCount(c.profile.inventory, 'chest') === chestCountBefore, { inv: invCount(c.profile.inventory, 'chest'), before: chestCountBefore });
  // Door with a code lock: pickup refused until lock removed; lock returned to owner via normal lock flow; then door pickup returns door item.
  c.profile.inventory = fullInv([['hammer', 1], ['wood', 3000], ['build_plan', 1]]);
  r.handleOp(c, { t: 'op', op: 'build:add', nid: 1, d: foundation(1, 300, 300) });
  r.handleOp(c, { t: 'op', op: 'build:add', nid: 2, d: { type: 'wall_doorway', x: 300, z: 298.5, cx: 300, cz: 298.5, mid: [300, 298.5], yaw: 0, base: 5.3, top: 8.3, minY: 5.3, maxY: 8.3, fid: 1 } });
  r.handleOp(c, { t: 'op', op: 'deploy:add', nid: 3, type: 'door', data: { hostNid: 2, x: 300, z: 298.5, base: 5.3, yaw: 0, open: false } });
  const cDoor = r.world.deployables.get(c.id + ':e3');
  r.handleOp(c, { t: 'op', op: 'lock:place', uid: cDoor.uid, side: 1 });
  r.handleOp(c, { t: 'op', op: 'lock:code', uid: cDoor.uid, code: '1234' });
  c.player.x = 300; c.player.z = 300.5; c.player.y = 5.3; c.player.yaw = 0; c.player.headYaw = 0; c.player.pitch = -0.4;
  c.sent.length = 0; r.handleOp(c, { t: 'op', op: 'deploy:pickup', uid: cDoor.uid });
  check('door with a code lock refuses pickup (remove_code_lock_first), lock stays attached', last(c, 'deploy:pickup:rejected') && last(c, 'deploy:pickup:rejected').reason === 'remove_code_lock_first' && !!cDoor.data.lock);
  r.handleOp(c, { t: 'op', op: 'lock:remove', uid: cDoor.uid });
  c.sent.length = 0; r.handleOp(c, { t: 'op', op: 'deploy:pickup', uid: cDoor.uid });
  check('door without a lock is picked up and returns a door item', !r.world.deployables.has(cDoor.uid) && invCount(c.profile.inventory, 'door') === 1, c.sent.slice(-2));

  // Furnace: fuel/ore/output refusal then successful pickup.
  c.profile.inventory = fullInv([['hammer', 1], ['wood', 3000]]);
  r.handleOp(c, { t: 'op', op: 'deploy:add', nid: 4, type: 'furnace', data: { hostNid: null, x: 400, z: 400, base: 5.3, yaw: 0 } });
  const cFurn = r.world.deployables.get(c.id + ':e4');
  c.player.x = 400; c.player.z = 402; c.player.y = 5.3; c.player.yaw = 0; c.player.headYaw = 0; c.player.pitch = -0.4;
  const furnState = (fuel) => ({ on: fuel > 0, fuel: { id: 'wood', count: fuel }, ore: [null, null], output: [null, null, null], burnedWood: 0, burnTime: 0, charcoalProgress: 0, smeltProgress: {}, produced: {}, blocked: false, stopReason: null });
  r.handleOp(c, { t: 'op', op: 'furnace:set', uid: cFurn.uid, state: furnState(5) });
  c.sent.length = 0; r.handleOp(c, { t: 'op', op: 'deploy:pickup', uid: cFurn.uid });
  check('furnace with fuel refuses pickup', last(c, 'deploy:pickup:rejected') && last(c, 'deploy:pickup:rejected').reason === 'container_has_contents' && r.world.deployables.has(cFurn.uid), c.sent.slice(-2));
  r.handleOp(c, { t: 'op', op: 'furnace:set', uid: cFurn.uid, state: furnState(0) });
  c.sent.length = 0; r.handleOp(c, { t: 'op', op: 'deploy:pickup', uid: cFurn.uid });
  check('empty furnace is picked up and returns a furnace item', !r.world.deployables.has(cFurn.uid) && invCount(c.profile.inventory, 'furnace') === 1, c.sent.slice(-2));

  // Sleeping bag pickup + Tool Cupboard never pickable.
  c.profile.inventory = fullInv([['hammer', 1], ['wood', 3000]]);
  r.handleOp(c, { t: 'op', op: 'deploy:add', nid: 5, type: 'sleeping_bag', data: { hostNid: null, x: 500, z: 500, base: 5, yaw: 0, supportType: 'ground' } });
  const cBag = r.world.deployables.get(c.id + ':e5');
  c.player.x = 500; c.player.z = 502; c.player.y = 5; c.player.yaw = 0; c.player.headYaw = 0; c.player.pitch = -0.4;
  c.sent.length = 0; r.handleOp(c, { t: 'op', op: 'deploy:pickup', uid: cBag.uid });
  check('owned sleeping bag is pickable with the Hammer and returns a sleeping_bag item', !r.world.deployables.has(cBag.uid) && invCount(c.profile.inventory, 'sleeping_bag') === 1, c.sent.slice(-2));
  a.sent.length = 0; r.handleOp(a, { t: 'op', op: 'deploy:pickup', uid: cupUid });
  check('Tool Cupboard is the ONLY deployable that can never be picked up', last(a, 'deploy:pickup:rejected') && last(a, 'deploy:pickup:rejected').reason === 'not_pickable' && r.world.deployables.has(cupUid));
  // Save/restore after pickup: no duplicate record, no stranded item.
  const snap2 = clone(r.exportState());
  const r6 = mk('pickle'); r6.restoreState(snap2);
  check('pickup + redeploy survive export→restore with no duplicate/stranded records',
    !r6.world.deployables.has(cBag.uid) && !r6.world.deployables.has(cFurn.uid) && r6.profileById(c.id).inventory.some((s) => s && s.id === 'sleeping_bag'));
}

// ============================ 5. Sleeping bags ================================
{
  const r = mk('bags');
  const a = addClient(r, { remoteAddress: '127.0.0.1', name: 'Sleeper' });
  const b = addClient(r, { remoteAddress: '198.51.100.9', name: 'Friend' });
  b.profile.inventory = new Array(30).fill(null);
  const bagData = (x, z, base = 5) => ({ x, z, base, yaw: 0, supportType: 'ground' });
  r.handleOp(a, { t: 'op', op: 'deploy:add', nid: 1, type: 'sleeping_bag', data: bagData(0, 2.5) });
  r.handleOp(a, { t: 'op', op: 'deploy:add', nid: 2, type: 'sleeping_bag', data: bagData(60, 2.5) });
  r.handleOp(a, { t: 'op', op: 'deploy:add', nid: 3, type: 'sleeping_bag', data: bagData(300, 300) });
  const near = r.world.deployables.get(a.id + ':e1'), near2 = r.world.deployables.get(a.id + ':e2'), far = r.world.deployables.get(a.id + ':e3');
  check('three sleeping bags placed on bare ground, owned, default name/cooldown, server ignores client name/cooldown',
    !!near && !!near2 && !!far && [near, near2, far].every((x) => x.type === 'sleeping_bag' && x.owner === a.id && x.data.name === 'Sleeping Bag' && x.data.cooldownUntil === 0));
  // Client-supplied name/cooldown/owner are ignored.
  a.sent.length = 0;
  r.handleOp(a, { t: 'op', op: 'deploy:add', nid: 4, type: 'sleeping_bag', data: { x: 700, z: 700, base: 5, yaw: 0, name: 'Hacked', cooldownUntil: 1, owner: b.id } });
  const fourth = r.world.deployables.get(a.id + ':e4');
  check('client-supplied bag name/cooldown/owner are overridden by server defaults', fourth && fourth.owner === a.id && fourth.data.name === 'Sleeping Bag' && fourth.data.cooldownUntil === 0);
  // A sleeping bag can also sit on a foundation.
  r.handleOp(a, { t: 'op', op: 'build:add', nid: 1, d: foundation(1, 0, 2.5) });
  a.sent.length = 0;
  r.handleOp(a, { t: 'op', op: 'deploy:add', nid: 5, type: 'sleeping_bag', data: { hostNid: 1, x: 0.4, z: 2.4, base: 5.3, yaw: 0, supportType: 'foundation_sq' } });
  const slabBag = r.world.deployables.get(a.id + ':e5');
  check('sleeping bag can be placed on a foundation slab', !!slabBag && slabBag.data.base === 5.3, a.sent.slice(-2));

  // Death transition sends bags:state (owned only).
  a.player.health = 100; a.player.alive = true;
  r.handleOp(a, { t: 'op', op: 'player:state', state: { x: 0, y: 5, z: 4, yaw: 0, headYaw: 0, pitch: 0, health: 0 } });
  const bs = last(a, 'bags:state');
  check('death transition sends bags:state listing exactly the owned bags with availability + server now', !!bs && bs.bags.length === 5 && bs.bags.every((x) => x.available === true && x.name === 'Sleeping Bag') && Number.isFinite(bs.now));
  check('bags:state never lists another player\'s bags', !bs.bags.some((x) => x.uid === b.id + ':e1'));
  // Bag respawn: accepted; 5-min cooldown on used bag + 100 m propagation; far bag untouched; position safe; starter kit restored.
  a.sent.length = 0;
  r.handleOp(a, { t: 'op', op: 'player:respawn', kind: 'bag', bagUid: near.uid });
  const pr = last(a, 'player:respawned');
  const now = Date.now();
  check('bag respawn accepted: player alive at the bag, player:respawned with kind bag + position', !!pr && pr.kind === 'bag' && pr.bagUid === near.uid && a.player.alive === true && a.player.health === 100 &&
    Math.abs(pr.y - 5) <= 0.05 && Math.hypot(pr.x - 0, pr.z - 2.5) < 2.2, pr);
  check('bag respawn starts a 5-minute cooldown at respawn time', near.data.cooldownUntil >= now + 299000 && near.data.cooldownUntil <= now + 301500, near.data.cooldownUntil - now);
  check('100 m propagation: same-owner bag at 60 m shares the cooldown; bag at 300 m and the slab bag at ~1 m? (slab bag within 100m too)',
    near2.data.cooldownUntil === near.data.cooldownUntil && far.data.cooldownUntil === 0 && slabBag.data.cooldownUntil === near.data.cooldownUntil,
    { near2: near2.data.cooldownUntil, far: far.data.cooldownUntil, slabBag: slabBag.data.cooldownUntil });
  check('bag respawn resets vitals + exact starter kit, Rock slot selected; profile/stuff intact',
    a.profile.inventory.filter(Boolean).length === 2 && a.profile.inventory[24].id === 'rock' && a.profile.inventory[25].id === 'torch' && a.profile.selected === 0 && a.profile.operator === true);
  check('respawn broadcast player:state carries the new safe position', r.sent.some((m) => m.t === 'player:state' && m.state && m.state.id === a.id && Math.abs(m.state.y - pr.y) < 1e-6));
  // A health-0 player:state that was already in flight while the death screen
  // was up must not re-kill the freshly respawned character on the server.
  r.handleOp(a, { t: 'op', op: 'player:state', state: { x: 0, y: 5, z: 4, yaw: 0, headYaw: 0, pitch: 0, health: 0, alive: false } });
  check('stale health-0 player:state right after an authoritative respawn is ignored (respawn guard)', a.player.alive === true && a.player.health === 100);

  // Cooldown bag rejected (still dead), then random still works and leaves cooldowns untouched.
  a.player.health = 100; a.player.alive = true;
  a.respawnGuardUntil = 0; // probe simulates an immediate second death (bypass the 1.5 s post-respawn guard)
  r.handleOp(a, { t: 'op', op: 'player:state', state: { x: 0, y: 5, z: 4, yaw: 0, headYaw: 0, pitch: 0, health: 0 } });
  a.sent.length = 0;
  r.handleOp(a, { t: 'op', op: 'player:respawn', kind: 'bag', bagUid: near.uid });
  check('bag on cooldown rejected; player stays dead', last(a, 'player:respawn:rejected') && last(a, 'player:respawn:rejected').reason === 'cooldown' && a.player.alive === false, a.sent.slice(-3));
  const cdBefore = { near: near.data.cooldownUntil, near2: near2.data.cooldownUntil, far: far.data.cooldownUntil };
  a.sent.length = 0;
  r.handleOp(a, { t: 'op', op: 'player:respawn', kind: 'random' });
  const prr = last(a, 'player:respawned');
  check('random beach respawn is always available (even with owned bags on cooldown) and leaves every cooldown untouched',
    !!prr && prr.kind === 'random' && near.data.cooldownUntil === cdBefore.near && near2.data.cooldownUntil === cdBefore.near2 && far.data.cooldownUntil === cdBefore.far && a.player.alive === true);
  const randomPointOk = (() => {
    const h = terrain.sampleTerrain(prr.x, prr.z);
    if (!(h > 0.2 && Math.abs(prr.y - h) < 1e-6 && h <= 6.0)) return { ok: false, why: 'not dry/gradient', h, prr };
    for (const [dx, dz] of [[1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2]]) if (Math.abs(terrain.sampleTerrain(prr.x + dx, prr.z + dz) - h) / 1.2 > 0.450001) return { ok: false, why: 'slope', h };
    const len = Math.hypot(prr.x, prr.z) || 1;
    let sea = false;
    for (let d = 4; d <= 160; d += 4) if (terrain.sampleTerrain(prr.x + prr.x / len * d, prr.z + prr.z / len * d) < 0.2) { sea = true; break; }
    if (!sea) return { ok: false, why: 'not near shoreline' };
    for (const rec of r.world.builds.values()) { const box = r._buildBounds(rec); if (box && prr.x > box.minX - 1 && prr.x < box.maxX + 1 && prr.z > box.minZ - 1 && prr.z < box.maxZ + 1) return { ok: false, why: 'near build' }; }
    for (const rec of r.world.deployables.values()) if (Math.hypot(rec.data.x - prr.x, rec.data.z - prr.z) < 1.6) return { ok: false, why: 'near deployable' };
    return { ok: true };
  })();
  check('random beach respawn is dry, gently sloped, near the shoreline, clear of structures/deployables', randomPointOk.ok, randomPointOk);

  // Seeded/injectable randomness: same seed => same point; RNG is consumed from room.respawnRandom.
  const seedRoom = (seed) => { const rr = mk('beachseed'); let n = 0; rr.respawnRandom = () => { n++; return terrain.mulberry32(seed)(); }; return rr; };
  // (Use a real seeded generator function with closure.)
  const seeded = (seed) => { const rr = mk('beachseed'); rr.respawnRandom = terrain.mulberry32(seed); return rr; };
  const s1 = seeded(4242)._pickBeachSpawn(), s2 = seeded(4242)._pickBeachSpawn(), s3 = seeded(9999)._pickBeachSpawn();
  check('beach respawn RNG is injectable/seeded: same seed repeats exactly, another seed differs', s1.x === s2.x && s1.z === s2.z && s1.y === s2.y && (s1.x !== s3.x || s1.z !== s3.z), { s1, s2, s3 });
  // Obstacles are avoided: seed a candidate area with nav circles covering nearby spots -> picked point stays clear of them.
  const obsRoom = seeded(4242);
  const first = obsRoom._pickBeachSpawn();
  obsRoom.navObstacles.circles = [{ x: first.x, z: first.z, r: 6 }];
  const second = obsRoom._pickBeachSpawn();
  check('beach selection avoids existing solid obstacles (nav obstacle circles)', Math.hypot(second.x - first.x, second.z - first.z) >= 6.9, { first, second });
  // Expired timestamps are immediately available (projection, no timer/reconnect).
  near.data.cooldownUntil = Date.now() - 1000; near2.data.cooldownUntil = Date.now() - 500; slabBag.data.cooldownUntil = 0;
  const listNow = r.bagListFor(a.id);
  check('expired bags become available immediately from the authoritative timestamps', listNow.filter((x) => x.uid !== far.uid).every((x) => x.available === true) && listNow.length === 5);

  // Rename: owner only, trimmed validation, broadcast + persistence.
  a.sent.length = 0; b.sent.length = 0;
  r.handleOp(a, { t: 'op', op: 'bag:rename', uid: far.uid, name: '  Cozy  Spot  ' });
  check('owner rename trims + broadcasts bag:update with name', far.data.name === 'Cozy  Spot' && last(b, 'bag:update') && last(b, 'bag:update').name === 'Cozy  Spot' && last(b, 'bag:update').uid === far.uid, far.data);
  b.sent.length = 0; r.handleOp(b, { t: 'op', op: 'bag:rename', uid: far.uid, name: 'Hijack' });
  check('non-owner rename refused; name unchanged; private system message', far.data.name === 'Cozy  Spot' && last(b, 'bag:rejected') && last(b, 'bag:rejected').reason === 'not_owner' && chat(b).some((t) => /only rename your own/.test(t)), b.sent.slice(-3));
  a.sent.length = 0; r.handleOp(a, { t: 'op', op: 'bag:rename', uid: far.uid, name: '   ' });
  check('empty bag name rejected', far.data.name === 'Cozy  Spot' && last(a, 'bag:rejected').reason === 'empty');
  a.sent.length = 0; r.handleOp(a, { t: 'op', op: 'bag:rename', uid: far.uid, name: 'x'.repeat(rules.SLEEPING_BAG_NAME_MAX + 1) });
  check('overlong bag name rejected', far.data.name === 'Cozy  Spot' && last(a, 'bag:rejected').reason === 'too_long');

  // Give to another online player: ownership transfer by stable id; cooldown/name stay with the bag.
  const giveCooldownUntil = Date.now() + 120000;
  far.data.cooldownUntil = giveCooldownUntil;
  a.sent.length = 0; b.sent.length = 0;
  r.handleOp(a, { t: 'op', op: 'bag:give', uid: far.uid, to: b.id });
  check('give transfers owner by stable id to the recipient; name + cooldown stay with the physical bag; both notified',
    far.owner === b.id && last(b, 'bag:update') && last(b, 'bag:update').owner === b.id && last(b, 'bag:update').name === 'Cozy  Spot' &&
    far.data.cooldownUntil === giveCooldownUntil && last(b, 'bag:update').cooldownUntil === giveCooldownUntil &&
    far.data.cooldownUntil > Date.now() + 100000, { owner: far.owner, update: last(b, 'bag:update'), giveCooldownUntil });
  check('after give: giver list excludes it, recipient list includes it', r.bagListFor(a.id).every((x) => x.uid !== far.uid) && r.bagListFor(b.id).some((x) => x.uid === far.uid && x.name === 'Cozy  Spot'));
  a.sent.length = 0; r.handleOp(a, { t: 'op', op: 'bag:give', uid: far.uid, to: b.id });
  check('giver no longer owns the bag at confirmation -> refused', last(a, 'bag:rejected') && last(a, 'bag:rejected').reason === 'not_owner');
  b.sent.length = 0; r.handleOp(b, { t: 'op', op: 'bag:give', uid: far.uid, to: 'p_gone_1234' });
  check('give to a player who left/does not exist refused honestly (player_gone), owner unchanged', last(b, 'bag:rejected') && last(b, 'bag:rejected').reason === 'player_gone' && far.owner === b.id);
  b.sent.length = 0; r.handleOp(b, { t: 'op', op: 'bag:give', uid: far.uid, to: b.id });
  check('give to self refused', last(b, 'bag:rejected') && last(b, 'bag:rejected').reason === 'same_player');
  // a leaving does not change ownership; b can retire at the given bag once cooldown expires.
  a.room = null; r.leave(a);
  far.data.cooldownUntil = 0;
  b.player.health = 100; b.player.alive = true;
  r.handleOp(b, { t: 'op', op: 'player:state', state: { x: 0, y: 5, z: 4, yaw: 0, headYaw: 0, pitch: 0, health: 0 } });
  b.sent.length = 0; r.handleOp(b, { t: 'op', op: 'player:respawn', kind: 'bag', bagUid: far.uid });
  check('recipient can respawn at a given bag; original giver can no longer use it', last(b, 'player:respawned') && last(b, 'player:respawned').bagUid === far.uid && last(b, 'player:respawned').kind === 'bag');
  // Persistence roundtrip: name/owner/cooldown survive; recipient can still use after restore.
  const snap = clone(r.exportState());
  const r2 = mk('bags2'); r2.restoreState(snap);
  const far2 = r2.world.deployables.get(far.uid);
  check('bag name/owner/cooldown survive export→restore (cooldowns still enforceable after restart)',
    far2 && far2.owner === b.id && far2.data.name === 'Cozy  Spot' && far2.data.cooldownUntil > Date.now() + 200000 && r2.bagListFor(b.id).some((x) => x.uid === far.uid && x.available === false));
  // Re-joining bag owner after restore: new client with b's token resumes same id and sees the bag.
  const bRe = { id: 'brejoin', name: 'Friend', color: '#4f8fc0', guestId: 'brejoin', guestName: 'Friend', guestColor: '#4f8fc0',
    tokenRequested: b.playerToken, requestedName: '', remoteAddress: '198.51.100.9', sent: [], room: null, send(m) { this.sent.push(m); } };
  r2.join(bRe);
  check('bag ownership resolves by stable player id after reconnect/restore (not display name)', bRe.id === b.id && r2.bagListFor(bRe.id).some((x) => x.uid === far.uid));
}

console.log((fails ? 'FAILURES ' : 'ALL PASS ') + (total - fails) + '/' + total);
process.exit(fails ? 1 : 0);
