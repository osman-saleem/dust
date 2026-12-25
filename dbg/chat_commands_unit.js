'use strict';
// /spawnbot + /help chat-command checks without a browser.
// Run from the repository root: node dbg/chat_commands_unit.js
const { Room } = require('../server/room');
const { ARROW_EYE_HEIGHT, BACKPACK_SLOTS, CHAT_HISTORY_LIMIT } = require('../server/config');
const terrain = require('../shared/terrain-height');
const commands = require('../server/commands');

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2200); } catch (e) { return String(detail); } })()));
}
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const rooms = [];
let n = 0;
function makeRoom(name) {
  const r = new Room(name); clearInterval(r.timer); rooms.push(r);
  return r;
}
function human(room, name) {
  n++;
  const id = 'pcmd' + String(n).padStart(5, '0');
  const c = { id, name, color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: name, guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null,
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
function groundTarget(c, ahead = 6, right = 1.5) {
  const p = c.player, fx = -Math.sin(p.headYaw), fz = -Math.cos(p.headYaw), rx = Math.cos(p.headYaw), rz = -Math.sin(p.headYaw);
  const x = p.x + fx * ahead + rx * right, z = p.z + fz * ahead + rz * right;
  return [x, commands.groundHeightAt(null, x, z), z];
}
const chats = (c) => c.sent.filter((m) => m.t === 'chat');
const systems = (c) => chats(c).filter((m) => m.system === true);

(async () => {
  try {
    const r = makeRoom('chat_commands_unit');
    const alice = human(r, 'Alice'), bob = human(r, 'Bob');
    const target = groundTarget(alice, 6, 1.5);
    const aim = aimAt(alice, target);
    const initialNext = r.agents.nextBotSeq;

    // /help is private system feedback and not a public chat line.
    r.handleOp(alice, { op: 'chat:send', text: '/help' });
    const help = systems(alice)[0];
    check('/help returns a private server-authored help line naming /spawnbot, /team_create, /stopserver and /help, without spamming other players or chat history',
      !!help && help.name === 'Dust' && help.from === 'server' && help.color === '#8fd5ff' && help.text.includes('/spawnbot [name]') && help.text.includes('/help') &&
      help.text.includes('/team_create [size] [name]') && help.text.includes('/stopserver') &&
      r.agents.bots.size === 0 && r.chatLog.length === 0 && chats(bob).length === 0, { help, bob: bob.sent, log: r.chatLog });
    alice.sent.length = 0;
    r.handleOp(alice, { op: 'chat:send', text: 'hello everyone' });
    check('ordinary chat remains public plain text and still enters the bounded history; commands are not normal chat',
      chats(alice).length === 1 && chats(bob).length === 1 && chats(alice)[0].text === 'hello everyone' && chats(alice)[0].from === alice.id && !chats(alice)[0].system &&
      r.chatLog.length === 1 && r.chatLog[0].text === 'hello everyone' && r.agents.bots.size === 0, { alice: chats(alice), bob: chats(bob), log: r.chatLog });
    alice.sent.length = 0; bob.sent.length = 0;

    // Invalid /spawnbot requests: no actor is created and failures are targeted.
    r.handleOp(alice, { op: 'chat:send', text: '/spawnbot' });
    const noTarget = systems(alice).pop();
    r.handleOp(alice, { op: 'chat:send', text: '/spawnbot', target: ['nope', 1, 2] });
    const badTarget = systems(alice).pop();
    r.handleOp(alice, { op: 'chat:send', text: '/spawnbot', target: null });
    const nullTarget = systems(alice).pop();
    check('/spawnbot without a valid look-ray ground target replies privately with an aiming hint and spawns nothing',
      noTarget && /Aim at the ground/.test(noTarget.text) && badTarget && /Aim at the ground/.test(badTarget.text) && nullTarget && /Aim at the ground/.test(nullTarget.text) &&
      r.agents.bots.size === 0 && r.agents.nextBotSeq === initialNext && chats(bob).length === 0 && r.chatLog.length === 1, { noTarget, badTarget, bob: bob.sent });
    alice.sent.length = 0;
    // Stale/misaligned target: current authoritative pose faces elsewhere.
    alice.player.headYaw = alice.player.yaw = Math.atan2(-(-1), -0); alice.player.pitch = 0; // face west / away from +x target
    r.handleOp(alice, { op: 'chat:send', text: '/spawnbot', target });
    const notFacing = systems(alice).pop();
    check('a target outside the requester current authoritative look direction is rejected as not aiming at it',
      notFacing && /Aim at the ground in front of you/.test(notFacing.text) && r.agents.bots.size === 0 && r.agents.nextBotSeq === initialNext, { notFacing, player: { yaw: alice.player.yaw, pitch: alice.player.pitch }, target });
    alice.sent.length = 0;
    // Too far along the real look ray.
    const far = groundTarget(alice, 130, 0);
    const farAim = aimAt(alice, far);
    r.handleOp(alice, { op: 'chat:send', text: '/spawnbot', target: far });
    const tooFar = systems(alice).pop();
    check('/spawnbot enforces a 120 m reach along the validated view direction', farAim.distance > commands.SPAWN_REACH && tooFar && /too far away/.test(tooFar.text) && /120/.test(tooFar.text) && r.agents.bots.size === 0, { tooFar, distance: farAim.distance });
    alice.sent.length = 0;
    // On-ray but floating above the real ground surface.
    const bogusY = [target[0], target[1] + 1.2, target[2]];
    const bogusAim = aimAt(alice, bogusY);
    r.handleOp(alice, { op: 'chat:send', text: '/spawnbot', target: bogusY });
    const notGround = systems(alice).pop();
    check('a point aligned with the view but not on the actual ground surface is rejected; the server does not spawn floating bots',
      bogusAim.distance < commands.SPAWN_REACH && notGround && /Aim at solid ground/.test(notGround.text) && r.agents.bots.size === 0 && r.chatLog.length === 1, { notGround, bogusY });
    alice.sent.length = 0;
    // Dead players cannot use the command.
    aimAt(alice, target); alice.player.alive = false; alice.player.health = 0;
    r.handleOp(alice, { op: 'chat:send', text: '/spawnbot', target });
    const deadFail = systems(alice).pop();
    Object.assign(alice.player, { alive: true, health: 100 }); aimAt(alice, target);
    check('a dead player cannot /spawnbot; restore the living player for the valid cases', deadFail && /must be alive/.test(deadFail.text) && r.agents.bots.size === 0, deadFail);
    alice.sent.length = 0; bob.sent.length = 0;

    // Successful named command through the ordinary chat op.
    const result = commands.handleChatCommand(r, alice, '/spawnbot Scout', { target });
    const bot = result.bot;
    const live = r.world.players.get(bot.id), rec = r.agents.get(bot.id);
    const fx = -Math.sin(live.yaw), fz = -Math.cos(live.yaw);
    const toAliceX = alice.player.x - live.x, toAliceZ = alice.player.z - live.z, toAliceLen = Math.hypot(toAliceX, toAliceZ);
    check('/spawnbot Scout uses the normal server-owned spawnBot actor at the exact looked-at ground x/z and authoritative sampled y, alive/ready with the ordinary Rock + Torch starter kit only (no free axe/pickaxe; normal /buildrequest bootstraps stone tools from here)',
      result.handled && result.ok && bot.id === 'bot-1' && bot.name === 'Scout' && bot.teamId === 'blue' && bot.isBot === true && bot.tool === 'rock' && live === rec.player &&
      near(live.x, target[0], 1e-9) && near(live.z, target[2], 1e-9) && near(live.y, terrain.sampleTerrain(target[0], target[2]), 1e-12) && live.ready && live.alive && live.health === 100 &&
      rec.inventory.length === BACKPACK_SLOTS && rec.inventory[24].id === 'rock' && rec.inventory[24].count === 1 && rec.inventory[25].id === 'torch' && rec.inventory[25].count === 1 &&
      rec.inventory.filter(Boolean).length === 2 && rec.inventory.filter(Boolean).every((s) => s.id === 'rock' || s.id === 'torch') && !r.clients.has(bot.id) && r.clients.size === 2 && r.agents.bots.size === 1,
      { result, live: { x: live.x, y: live.y, z: live.z, yaw: live.yaw }, target, inventory: rec.inventory.filter(Boolean) });
    check('the spawned bot faces its spawner and both humans receive the ordinary replicated player:join for it',
      (fx * toAliceX + fz * toAliceZ) / toAliceLen > 0.9999 && bob.sent.some((m) => m.t === 'player:join' && m.player.id === bot.id) && alice.sent.some((m) => m.t === 'player:join' && m.player.id === bot.id),
      { fx, fz, toAliceX, toAliceZ });
    const success = systems(alice)[0], bobSuccess = systems(bob)[0];
    check('success is broadcast once as a marked Dust system line with the bot name/id/rounded location; the typed slash command itself is never broadcast or stored as player chat',
      !!success && success === bobSuccess && success.system && success.name === 'Dust' && success.from === 'server' && success.text === result.message &&
      success.text.includes('Scout') && success.text.includes('bot-1') && success.text.includes(target[0].toFixed(1)) && success.text.includes(live.y.toFixed(1)) &&
      r.chatLog[r.chatLog.length - 1].system === true && r.chatLog[r.chatLog.length - 1].text === success.text && !r.chatLog.some((m) => m.text.includes('/spawnbot Scout')) &&
      !chats(alice).some((m) => m.text === '/spawnbot Scout') && !chats(bob).some((m) => m.text.includes('/spawnbot')),
      { success, bobSuccess, log: r.chatLog });
    alice.sent.length = 0; bob.sent.length = 0;
    // Default name and mixed-case command through the actual Room op dispatch.
    r.handleOp(alice, { op: 'chat:send', text: '/SPAWNBOT', target });
    const second = r.agents.get('bot-2');
    check('the chat op is case-insensitive, optional name defaults to Scout, and each successful command gets a fresh stable bot id using the ordinary spawner',
      !!second && second.player.name === 'Scout' && second.player.id === 'bot-2' && systems(bob).length === 1 && systems(bob)[0].text.includes('(bot-2)') && r.agents.bots.size === 2 && r.agents.nextBotSeq === 3 &&
      systems(alice)[0] === systems(bob)[0], { second: second && second.player, bob: systems(bob) });
    alice.sent.length = 0; bob.sent.length = 0;
    r.handleOp(alice, { op: 'chat:send', text: '/spawnbot   Nova Prime   ', target });
    const third = r.agents.get('bot-3');
    check('an optional rest-of-line name is trimmed/sanitized (spaces allowed) and remains a real bot player identity',
      third && third.player.name === 'Nova Prime' && third.player.isBot && r.agents.bots.size === 3 && systems(alice)[0].text.includes('Nova Prime'), { third: third && third.player });
    alice.sent.length = 0; bob.sent.length = 0;

    // Unknown/malformed slash commands never become public chat and do not spawn.
    r.handleOp(alice, { op: 'chat:send', text: '/dance now' });
    r.handleOp(alice, { op: 'chat:send', text: '/' });
    r.handleOp(alice, { op: 'chat:send', text: '/spawnbot2 hmm', target });
    const unknown = systems(alice);
    check('unknown or malformed slash commands get target-only error feedback, are not logged as chat, and leave bots unchanged',
      unknown.length === 3 && /Unknown command "\/dance"/.test(unknown[0].text) && /Unknown command/.test(unknown[1].text) && /Unknown command "\/spawnbot2"/.test(unknown[2].text) &&
      chats(bob).length === 0 && r.agents.bots.size === 3 && r.chatLog.filter((m) => m.system).length === 3, { unknown, bob: chats(bob), logLength: r.chatLog.length });
    alice.sent.length = 0;

    // Built floor overlay: spawn stands on the structure top, not buried at terrain height.
    const fx0 = 216.4, fz0 = 113.4, terrainY = terrain.sampleTerrain(fx0, fz0), top = terrainY + 0.3;
    const foundation = { uid: alice.id + ':b1', owner: alice.id, nid: 1, type: 'foundation_sq',
      d: { type: 'foundation_sq', x: fx0, z: fz0, yaw: 0, top, maxY: top, bottom: terrainY - 0.3, poly: [[fx0 - 1.5, fz0 - 1.5], [fx0 + 1.5, fz0 - 1.5], [fx0 + 1.5, fz0 + 1.5], [fx0 - 1.5, fz0 + 1.5]] } };
    r.world.builds.set(foundation.uid, foundation);
    const deckTarget = [fx0 + 0.4, top, fz0 - 0.2];
    aimAt(alice, deckTarget); alice.sent.length = 0;
    const deckResult = commands.handleChatCommand(r, alice, '/spawnbot Deckhand', { target: deckTarget });
    check('the ground lookup includes real structural tops: /spawnbot on a foundation spawns standing at its deck height rather than inside it',
      deckResult.ok && deckResult.bot && near(deckResult.bot.y, top, 1e-9) && near(commands.groundHeightAt(r, deckTarget[0], deckTarget[2]), top, 1e-9) && deckResult.bot.name === 'Deckhand', { deckResult, top, terrainY });
    alice.sent.length = 0;
    const buried = [fx0 + 0.4, terrainY + 0.02, fz0 - 0.2];
    aimAt(alice, buried);
    const buriedResult = commands.handleChatCommand(r, alice, '/spawnbot Buried', { target: buried });
    check('the reported click must match the structural standing surface; aiming underneath it is refused', buriedResult.ok === false && /Aim at solid ground/.test(buriedResult.reason) && r.agents.bots.size === 4, buriedResult);

    // /team_create through the real chat op: perpendicular line, requested
    // team, starter kit, one broadcast system line, no slash echo.
    aimAt(alice, target); alice.sent.length = 0; bob.sent.length = 0;
    r.handleOp(alice, { op: 'chat:send', text: '/team_create 2 Red', target });
    const teamRecs = ['bot-5', 'bot-6'].map((id) => r.agents.get(id));
    const headYaw = alice.player.headYaw, rvx = Math.cos(headYaw), rvz = -Math.sin(headYaw), halfGap = commands.TEAM_LINE_SPACING / 2;
    const teamSys = systems(alice)[0], teamSysBob = systems(bob)[0];
    check('/team_create 2 Red through the real chat op spawns two ordinary starter bots in a line perpendicular to the view, both on team Red, and broadcasts one Dust system line',
      r.agents.bots.size === 6 && teamRecs.every((rec) => rec && rec.player.teamId === 'Red' && rec.player.tool === 'rock' && rec.player.alive === true && rec._extra.spawnedBy === alice.id &&
        rec.player.name.startsWith('Red ') && rec.inventory.filter(Boolean).map((s) => s.id).sort().join(',') === 'rock,torch') &&
      teamRecs[0].player.name === 'Red 1' && teamRecs[1].player.name === 'Red 2' &&
      near(teamRecs[0].player.x, target[0] - rvx * halfGap, 1e-9) && near(teamRecs[0].player.z, target[2] - rvz * halfGap, 1e-9) &&
      near(teamRecs[1].player.x, target[0] + rvx * halfGap, 1e-9) && near(teamRecs[1].player.z, target[2] + rvz * halfGap, 1e-9) &&
      !!teamSys && teamSys === teamSysBob && teamSys.system && teamSys.text.includes('Created team "Red" with 2 bots') &&
      teamSys.text.includes('Red 1 (bot-5)') && teamSys.text.includes('Red 2 (bot-6)') &&
      r.chatLog[r.chatLog.length - 1].text === teamSys.text && !r.chatLog.some((m) => m.text.includes('/team_create 2 Red')),
      { teamRecs: teamRecs.map((x) => x && { id: x.id, name: x.player.name, teamId: x.player.teamId, x: x.player.x, z: x.player.z }), target, teamSys, teamSysBob });
    alice.sent.length = 0; bob.sent.length = 0;

    // Cap and persistence facts.
    const capRoom = makeRoom('chat_commands_cap');
    const carol = human(capRoom, 'Carol');
    for (let i = 0; i < 64; i++) capRoom.spawnBot({ name: 'Filler' + i, teamId: 'red', position: [210 + i * 0.01, 96, 115] });
    aimAt(carol, target); carol.sent.length = 0;
    capRoom.handleOp(carol, { op: 'chat:send', text: '/spawnbot Overflow', target });
    check('the existing 64-bot room limit is enforced; the 65th command is refused with targeted feedback', capRoom.agents.bots.size === 64 && systems(carol).length === 1 && /Bot limit reached/.test(systems(carol)[0].text), { count: capRoom.agents.bots.size, msgs: systems(carol) });
    const exported = r.exportState();
    const saved = exported.agents.bots.find((b) => b.id === 'bot-1');
    check('command-spawned bots and the system confirmation are ordinary durable room facts (restored by existing agents/chat persistence code paths)',
      !!saved && saved.name === 'Scout' && saved.teamId === 'blue' && near(saved.player.x, target[0], 1e-9) && near(saved.player.y, live.y, 1e-9) &&
      saved.loadout.tool === 'rock' && saved.loadout.items.filter(Boolean).map((s) => s.id).sort().join(',') === 'rock,torch' &&
      r.chatLog.some((m) => m.system && m.text.includes('Scout')) && r.chatLog.length <= CHAT_HISTORY_LIMIT, { saved: saved && { id: saved.id, name: saved.name, player: saved.player }, log: r.chatLog.length });
  } catch (e) {
    check('probe completed without an unexpected exception', false, e && e.stack || String(e));
  } finally {
    for (const rr of rooms) clearInterval(rr.timer);
  }
  const failed = checks.filter((c) => !c.ok).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
