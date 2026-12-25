'use strict';
// Phase 1 server-owned bot actors: unit/protocol checks without a browser.
// Run from the repository root: node dbg/agents_unit.js
const assert = require('assert');
const { Room } = require('../server/room');
const { GUN_SPECS, ARROW_DAMAGE_BODY, ARROW_EYE_HEIGHT } = require('../server/config');

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 1800); } catch (e) { return String(detail); } })()));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Math.abs(a - b) <= eps;
async function waitUntil(fn, ms = 1800, label = 'condition') {
  const started = Date.now();
  while (Date.now() - started < ms) { if (fn()) return true; await sleep(15); }
  throw new Error('timeout waiting for ' + label);
}
let fakeCounter = 0;
function human(room, name = 'Human', keepWelcome = false) {
  fakeCounter++;
  const id = 'ptest' + String(fakeCounter).padStart(4, '0');
  const c = { id, name, color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: name, guestColor: '#4f8fc0',
    tokenRequested: '', requestedName: '', sent: [], room: null,
    send(m) { this.sent.push(m); } };
  room.join(c);
  if (!keepWelcome) c.sent.length = 0;
  return c;
}
function place(c, x, y, z, tool = '') {
  Object.assign(c.player, { x, y, z, yaw: 0, headYaw: 0, pitch: 0, ready: true, alive: true, health: 100, tool });
  return c.player;
}
const rooms = [];
function makeRoom(name) {
  const r = new Room(name); rooms.push(r);
  // Bot gunfire now traces authoritative world obstruction (walls, closed
  // doors, terrain). This probe places its synthetic gunner/target actors on
  // a y=0 plane, so give the room that same flat ground truth instead of the
  // default island terrain (which is ~160 m high around the origin and would
  // correctly swallow every shot as a terrain hit).
  r.enableWorldView({ heightAt: () => 0, resources: [], trees: [], hemp: [], berries: [] });
  // Task-4 sprint baseline: bots sprint at hunger >20%. These cases assert the
  // original walking-speed bounds (fixed-route 0.1 m steps, speed 2, 80 state
  // broadcasts, 5.1 m restored step) so pin this probe's test bots to exactly
  // 20% hunger (at the threshold => walk at base pace). Sprint is covered by
  // dbg/bot_sprint_unit.js.
  const spawnBot = r.spawnBot.bind(r);
  r.spawnBot = (options = {}) => {
    const bot = spawnBot(options);
    if (bot) { const rec = r.agents.get(bot.id); if (rec) rec.player.hunger = 20; }
    return bot;
  };
  return r;
}
function stopClock(r) { clearInterval(r.timer); }
const messages = (c, type) => c.sent.filter((m) => m.t === type);

(async () => {
  try {
    // -------------------- actor lifecycle and replication --------------------
    {
      const r = makeRoom('agents_lifecycle'); stopClock(r);
      const a = human(r, 'Alice');
      const p = r.spawnBot({ id: 'bot-blue-1', name: 'Blue <Scout>', teamId: 'blue team!',
        position: { x: 10, y: 5, z: 20 }, loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }, { id: 'rifle_bullets', count: 24 }] } });
      check('spawnBot creates a real world.players actor with stable id/isBot/teamId and no transport client',
        !!p && p.id === 'bot-blue-1' && p.botId === 'bot-blue-1' && p.isBot === true && p.teamId === 'blueteam' && p.name === 'Blue Scout' &&
        r.world.players.get(p.id).isBot === true && r.clients.has(p.id) === false && r.clients.size === 1 && r.agents.get(p.id).player === r.world.players.get(p.id),
        { p, clients: [...r.clients.keys()] });
      check('spawn is ready at the exact requested position, alive, and holds the requested tool from its physical loadout',
        p.ready === true && p.alive === true && p.health === 100 && p.x === 10 && p.y === 5 && p.z === 20 && p.tool === 'rifle' &&
        p.moving === false && p.speed === 0 && r.agents.get(p.id).loadout.items[0].id === 'rifle' && r.agents.get(p.id).loadout.items[1].count === 24, p);
      const join = messages(a, 'player:join')[0];
      check('an online client receives player:join for the new bot with the same public fields as a human',
        !!join && join.player.id === p.id && join.player.isBot === true && join.player.teamId === 'blueteam' && join.player.ready === true && join.player.tool === 'rifle',
        messages(a, 'player:join'));
      const b = human(r, 'Late', true);
      const welcome = messages(b, 'welcome')[0];
      check('a late joiner gets the bot in welcome.players with its live position, health, tool and bot/team identity',
        welcome.players.some((q) => q.id === p.id && q.isBot === true && q.teamId === 'blueteam' && q.ready === true && q.x === 10 && q.z === 20 && q.tool === 'rifle'),
        welcome.players);
      check('duplicate or malformed explicit ids are rejected and automatic ids are stable and never collide with players',
        r.spawnBot({ id: 'bot-blue-1', name: 'Clone' }) === null && r.spawnBot({ id: 'bad id!', name: 'Bad' }) === null &&
        r.spawnBot({ name: 'Blue Two', teamId: 'blue', position: [1, 2, 3] }).id === 'bot-1' &&
        r.spawnBot({ name: 'Red One', teamId: 'red', position: [4, 5, 6], loadout: [{ id: 'bare_hands', count: 1 }, 'bow'] }).id === 'bot-2',
        r.agents.list().map((q) => q.id));
      const red = r.agents.get('bot-2');
      check('standing is the default controller; array loadouts are sanitized and a held weapon is inferred for the avatar',
        red.route === null && red.player.moving === false && red.loadout.tool === 'bow' &&
        red.loadout.items[0] === null && red.loadout.items[1] && red.loadout.items[1].id === 'bow' && red.loadout.items.length === 30, red.loadout);
      const removed = r.world.players.get('bot-1');
      check('removeBot unregisters only the bot and broadcasts player:leave with its id',
        r.removeBot('bot-1') === true && !r.world.players.has('bot-1') && r.world.players.has(removed.id) === false && r.world.players.has('bot-blue-1') === true &&
        r.removeBot('bot-1') === false && r.removeBot(a.id) === false && messages(b, 'player:leave').some((m) => m.id === 'bot-1') && r.world.players.has(a.id),
        messages(b, 'player:leave'));
    }

    // -------------------- scripted fixed-point patrol --------------------
    {
      const r = makeRoom('agents_walk'); stopClock(r);
      const a = human(r, 'Watcher');
      const b = r.spawnBot({ id: 'bot-walker', name: 'Walker', teamId: 'blue', position: [0, 2, 0],
        route: { points: [[0, 2, 4], { x: 4, y: 2, z: 4 }], loop: false, speed: 2 } });
      check('route config is normalized to plain [x,y,z] waypoints with speed/loop and starts at its spawn point',
        b.moving === false && b.x === 0 && r.agents.get(b.id).route.points.length === 2 && r.agents.get(b.id).route.speed === 2 && r.agents.get(b.id).route.loop === false,
        r.agents.get(b.id).route);
      let last = { x: b.x, y: b.y, z: b.z }, maxStep = 0, maxSpeedSeen = 0, smooth = true, corners = 0;
      a.sent.length = 0;
      for (let i = 0; i < 81; i++) {
        r.agents.tick(i * 50, 0.05);
        const p = r.world.players.get(b.id);
        const step = Math.hypot(p.x - last.x, p.y - last.y, p.z - last.z);
        maxStep = Math.max(maxStep, step); maxSpeedSeen = Math.max(maxSpeedSeen, p.speed);
        if (step > 0.1 + 1e-6 || p.speed > 2.0001) smooth = false;
        if (Math.abs(p.x - 0) < 1e-9 && Math.abs(p.z - 4) < 1e-9 && p.routeIndex !== undefined) corners++;
        last = { x: p.x, y: p.y, z: p.z };
      }
      const p = r.world.players.get(b.id);
      check('non-loop patrol walks smooth bounded steps along fixed points, turns at the corner and stops at the final point',
        smooth && maxStep > 0.099 && maxStep <= 0.1 + 1e-6 && maxSpeedSeen === 2 && near(p.x, 4) && near(p.y, 2) && near(p.z, 4) &&
        r.agents.get(b.id).routeIndex === 1 && p.moving === false && p.speed === 0 && near(p.yaw, -Math.PI / 2) && p.headYaw === p.yaw && p.onGround === true,
        { final: p, maxStep, maxSpeedSeen, smooth });
      const states = messages(a, 'player:state').filter((m) => m.state.id === b.id);
      check('every patrol step is replicated as ordinary player:state with walk animation fields, never as a fake client op',
        states.length === 80 && states.every((m) => m.state.id === b.id && m.state.isBot === true && m.state.teamId === 'blue' && m.state.onGround === true && m.state.swing === null && m.state.bow === null) &&
        states[0].state.moving === true && states[0].state.speed === 2 && states.every((m, i) => i === 0 || Math.hypot(m.state.x - states[i - 1].state.x, m.state.z - states[i - 1].state.z) <= 0.1 + 1e-6),
        { count: states.length, first: states[0], last: states[states.length - 1] });
      const beforeStop = messages(a, 'player:state').length;
      r.agents.tick(5000, 0.05);
      check('a stopped bot does not spam unchanged state', messages(a, 'player:state').length === beforeStop, messages(a, 'player:state').length - beforeStop);

      const loop = r.spawnBot({ id: 'bot-loop', name: 'Loop', teamId: 'red', position: [10, 0, 0],
        route: { points: [[12, 0, 0], [12, 0, 2]], loop: true, speed: 2 } });
      const visited = [];
      let sawReturn = false;
      for (let i = 0; i < 200; i++) {
        r.agents.tick(6000 + i * 50, 0.05);
        const q = r.world.players.get(loop.id);
        if (i === 40 || i === 80 || i === 100 || i === 140) visited.push({ i, x: +q.x.toFixed(3), y: +q.y.toFixed(3), z: +q.z.toFixed(3), moving: q.moving, idx: r.agents.get(loop.id).routeIndex });
        if (i > 60 && near(q.x, 12) && near(q.z, 0) && q.moving) sawReturn = true;
      }
      const lp = r.world.players.get(loop.id);
      const li = r.agents.get(loop.id).routeIndex;
      check('loop patrol cycles through its points and returns toward the first point without stopping',
        sawReturn && near(lp.x, 12) && lp.moving === true && lp.speed === 2 && ((li === 0 && near(lp.z, 0)) || (li === 1 && near(lp.z, 2))),
        { visited, final: { x: lp.x, y: lp.y, z: lp.z, idx: li }, sawReturn });
    }

    // -------------------- human arrows and guns hit bots --------------------
    {
      const r = makeRoom('agents_targets'); // keep its real room timer for projectile flight
      const a = human(r, 'Archer');
      const ap = place(a, 0, 10, 0, 'bow');
      const b = r.spawnBot({ id: 'bot-target', name: 'Target', teamId: 'red', position: [0, 10, -6], loadout: { tool: 'rifle' } });
      const bp = r.world.players.get(b.id);
      // Straight-ish low arc from eye 1.7 to the middle of the 0.86 m body cylinder.
      ap.pitch = Math.atan2(1.1 - ARROW_EYE_HEIGHT, 6);
      r.handleOp(a, { op: 'arrow:launch', uid: a.id + ':a1', dropUid: a.id + ':d1', tip: [999, 999, 999], vel: [0, 0, -999] });
      const launched = r.world.arrows.get(a.id + ':a1');
      await waitUntil(() => bp.health === 60, 1800, 'human arrow to hit bot');
      const ahit = a.sent.find((m) => m.t === 'player:hit' && m.target === b.id);
      const embedded = r.world.drops.get(a.id + ':d1');
      check('a real arrow launched through the human op is simulated by the room and deals its body damage to a bot target',
        !!launched && launched.owner === a.id && ahit && ahit.attacker === a.id && ahit.target === b.id && ahit.zone === 'body' && ahit.damage === ARROW_DAMAGE_BODY &&
        ahit.serverHit === true && bp.health === 60 && bp.alive === true && !r.world.arrows.has(a.id + ':a1'),
        { launched: !!launched, hit: ahit, bot: bp });
      check('a bot hit by an arrow gets the normal physical embedded-arrow drop and replicated hit event',
        !!embedded && embedded.stuckTo === b.id && embedded.arrow === true && embedded.owner === a.id && Array.isArray(embedded.embedPos) && a.sent.some((m) => m.t === 'player:hit' && m.rec && m.rec.uid === embedded.uid),
        embedded);

      ap.tool = 'rifle'; ap.ready = true; ap.alive = true;
      const shotResults = [];
      for (let i = 0; i < 3; i++) {
        r.agents.aimGunAt(ap, bp, 'body');
        if (i) await sleep(230);
        r.handleOp(a, { op: 'gun:fire', weapon: 'rifle', seq: i + 1, target: a.id, damage: 9999, health: 0 });
        shotResults.push({ health: bp.health, alive: bp.alive });
      }
      await sleep(40);
      const botHits = messages(a, 'player:hit').filter((m) => m.target === b.id && m.weapon === 'rifle');
      const botShots = messages(a, 'gun:fire').filter((m) => m.attacker === a.id);
      check('ordinary human rifle shots hit bots with the configured 20 body damage until zero, clamped on the lethal shot',
        botShots.length === 3 && botHits.length === 3 && botHits.every((m) => m.zone === 'body' && m.damage === GUN_SPECS.rifle.damage.body && m.serverHit === true) &&
        botHits[0].health === 40 && botHits[1].health === 20 && botHits[2].health === 0 && botHits[2].applied === 20 &&
        bp.health === 0 && bp.alive === false && Number.isFinite(bp.diedAt) && botHits[2].alive === false && Number.isFinite(botHits[2].diedAt),
        { shots: shotResults, hits: botHits.map((m) => ({ damage: m.damage, applied: m.applied, health: m.health, alive: m.alive })) });
      const deadShoot = r.botFireGun(b.id, { targetId: a.id, weapon: 'rifle' });
      const deadBow = r.botFireArrow(b.id, { targetId: a.id });
      check('a lethally hit bot is auto-removed and cannot attack through the gun or bow API', deadShoot.accepted === false && deadShoot.reason === 'unknown_bot' && deadBow === null && ap.health === 100 && !r.world.players.has(b.id), { deadShoot, deadBow });
    }

    // -------------------- bots attack under the same rules --------------------
    {
      const r = makeRoom('agents_gunner'); stopClock(r);
      const a = human(r, 'Human');
      const ap = place(a, 0, 0, 0);
      const b = r.spawnBot({ id: 'bot-gun', name: 'Gunner', teamId: 'red', position: [6, 0, 0], loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }] } });
      const first = r.botFireGun(b.id, { targetId: a.id });
      const cadence = r.botFireGun(b.id, { targetId: a.id });
      await sleep(230);
      const second = r.botFireGun(b.id, { targetId: a.id, zone: 'headshot' });
      const fireEvents = messages(a, 'gun:fire').filter((m) => m.attacker === b.id);
      const hitEvents = messages(a, 'player:hit').filter((m) => m.attacker === b.id);
      check('a server-owned armed bot fires through the room hitscan rules: 20 body then 50 headshot with no client socket or hit report',
        first.accepted && first.hit && first.target === a.id && first.zone === 'body' && first.damage === 20 && first.health === 80 &&
        second.accepted && second.hit && second.zone === 'headshot' && second.damage === 50 && second.applied === 50 && second.health === 30 && ap.alive === true &&
        fireEvents.length === 2 && hitEvents.length === 2 && fireEvents.every((m) => m.weapon === 'rifle' && m.origin[0] === 6 && m.origin[1] === ARROW_EYE_HEIGHT) &&
        hitEvents.every((m) => m.serverHit === true) && hitEvents[1].zone === 'headshot',
        { first, second, fireEvents, hits: hitEvents, health: ap.health });
      check('the bot gun respects its normal weapon cadence and does not deal damage on a rejected rapid repeat',
        cadence.accepted === false && cadence.reason === 'cadence' && fireEvents.length === 2 && hitEvents.length === 2 && r.agents.get(b.id).gunShots === 2, cadence);
      await sleep(230);
      r.botFireGun(b.id, { targetId: a.id });
      await sleep(230);
      const lethal = r.botFireGun(b.id, { targetId: a.id });
      check('a bot gunshot can kill a human through the same authoritative hit packet; only remaining health is applied',
        lethal.accepted && lethal.hit && lethal.damage === 20 && lethal.applied === 10 && lethal.health === 0 && lethal.alive === false &&
        ap.health === 0 && ap.alive === false && Number.isFinite(ap.diedAt), { lethal, health: ap.health });
      const axe = r.spawnBot({ id: 'bot-axe', name: 'Axe', teamId: 'red', position: [3, 0, 0], loadout: { tool: 'axe' } });
      const invalidTarget = r.botFireGun(b.id, { targetId: a.id });
      const gunner = r.agents.get(b.id).player; gunner.health = 0; gunner.alive = false;
      const deadGunner = r.botFireGun(b.id, { targetId: axe.id });
      check('bots cannot fire a gun they are not actually holding and cannot target a dead or absent opponent',
        r.botFireGun(axe.id, { weapon: 'rifle' }).reason === 'wrong_tool' && r.botFireGun('missing', { targetId: a.id }).reason === 'unknown_bot' &&
        invalidTarget.reason === 'invalid_target' && deadGunner.reason === 'dead' && r.botFireArrow(axe.id, { targetId: a.id }) === null,
        { axe: r.botFireGun(axe.id, { weapon: 'rifle' }), invalidTarget, deadGunner });
    }
    {
      const r = makeRoom('agents_archer');
      const a = human(r, 'Human');
      const ap = place(a, 6, 0, 0);
      const b = r.spawnBot({ id: 'bot-bow', name: 'Archer', teamId: 'red', position: [0, 0, 0], loadout: { tool: 'bow', items: [{ id: 'bow', count: 1 }, { id: 'arrow', count: 8 }] } });
      const arrow = r.botFireArrow(b.id, { targetId: a.id });
      await waitUntil(() => ap.health === 60, 1800, 'bot arrow to hit human');
      const hit = messages(a, 'player:hit').find((m) => m.attacker === b.id && m.target === a.id);
      const drop = r.world.drops.get(b.id + ':d1');
      check('a bot bow launch is a real server-simulated arrow that follows the normal body/headshot damage path against a human',
        !!arrow && arrow.owner === b.id && arrow.uid === b.id + ':a1' && hit && hit.weapon === undefined && hit.zone === 'body' && hit.damage === ARROW_DAMAGE_BODY && hit.applied === 40 &&
        hit.health === 60 && hit.serverHit === true && ap.health === 60 && ap.alive === true && !r.world.arrows.has(arrow.uid) &&
        !!drop && drop.arrow === true && drop.stuckTo === a.id && drop.owner === b.id && r.agents.get(b.id).arrowSeq === 1,
        { arrow: !!arrow, hit, drop: !!drop, health: ap.health });
      await sleep(120);
      const second = r.botFireArrow(b.id, { targetId: a.id });
      await waitUntil(() => ap.health === 20, 1800, 'second bot arrow to hit human');
      check('subsequent bot arrows get unique stable uids and continue to deal real damage',
        !!second && second.uid === b.id + ':a2' && second.dropUid === b.id + ':d2' && ap.health === 20 && ap.alive === true && r.world.drops.has(b.id + ':d2'), { second: second && second.uid, health: ap.health });
    }

    // -------------------- persistence of durable bot facts --------------------
    {
      const r = makeRoom('agents_persist'); stopClock(r);
      const made = r.spawnBot({ id: 'bot-alpha', name: 'Alpha', teamId: 'blue', position: [1, 2, 3],
        loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }, { id: 'rifle_bullets', count: 24 }] },
        route: { points: [[1, 2, 7], [5, 2, 7]], loop: true, speed: 2 } });
      assert(made);
      const rec = r.agents.get('bot-alpha');
      rec._extra.futureBotField = { keep: [1, 2, 3] };
      rec.arrowSeq = 4;
      rec.player.health = 63;
      for (let i = 0; i < 20; i++) r.agents.tick(i * 50, 0.05);
      const next = r.spawnBot({ name: 'Next', teamId: 'red', position: [9, 0, 9], loadout: { tool: 'bow' } });
      const saved = JSON.parse(JSON.stringify(r.exportState()));
      const sa = saved.agents.bots.find((q) => q.id === 'bot-alpha');
      check('exportState includes durable bot identity, loadout, route, waypoint progress, live pose/health and unknown future fields (not sockets)',
        saved.agents.nextBotSeq === 2 && saved.agents.bots.length === 2 && sa && sa.player.x === 1 && near(sa.player.z, 5) && sa.player.health === 63 &&
        sa.loadout.tool === 'rifle' && sa.loadout.items[1].count === 24 && sa.route.points.length === 2 && sa.routeIndex === 0 && sa.arrowSeq === 4 &&
        sa.futureBotField.keep[2] === 3 && !('client' in sa) && !('socket' in sa) && next.id === 'bot-1',
        sa);
      const r2 = makeRoom('agents_persist'); stopClock(r2);
      const ok = r2.restoreState(saved);
      const rr = r2.agents.get('bot-alpha'), rp = rr && rr.player;
      check('restoreState recreates durable bots in world.players and the runtime with the same stable ids, fields and route progress',
        ok && r2.world.players.has('bot-alpha') && r2.clients.size === 0 && rr && rp.isBot === true && rp.botId === 'bot-alpha' && rp.teamId === 'blue' &&
        rp.tool === 'rifle' && rp.health === 63 && rp.alive === true && rp.x === 1 && near(rp.z, 5) && rr.routeIndex === 0 && rr.arrowSeq === 4 &&
        rr.loadout.items[1].id === 'rifle_bullets' && rr.loadout.items[1].count === 24 && rr._extra.futureBotField.keep[2] === 3 && r2.agents.nextBotSeq === 2,
        rr && { player: rr.player, idx: rr.routeIndex, seq: rr.arrowSeq });
      const savedAgain = JSON.parse(JSON.stringify(r2.exportState()));
      let same = true;
      try { assert.deepStrictEqual(savedAgain.agents, saved.agents); } catch (e) { same = false; }
      check('bots survive export → restore → export without losing or duplicating any durable field', same, { before: saved.agents, after: savedAgain.agents });
      r2.agents.tick(1000, 0.05);
      check('a restored walker resumes the same controller and replicates state again', near(r2.world.players.get('bot-alpha').z, 5.1) && r2.agents.get('bot-alpha').player.moving === true, r2.world.players.get('bot-alpha'));
      const spawnedNext = r2.spawnBot({ name: 'After Restore', teamId: 'blue', position: [0, 0, 0] });
      check('the restored counter gives the next automatic bot a fresh stable id; removal still broadcasts and cleans up',
        spawnedNext.id === 'bot-2' && r2.removeBot('bot-alpha') === true && !r2.world.players.has('bot-alpha') && !r2.agents.get('bot-alpha') && r2.world.players.has('bot-2'),
        spawnedNext);
      const r3 = makeRoom('agents_tolerant'); stopClock(r3);
      r3.restoreState({ agents: { nextBotSeq: 7, bots: [null, { id: 'bad id!' }, { id: 'bot-ok', name: 'Okay', teamId: 'green', player: { x: 'nope', health: -20, alive: true }, route: { points: [[1, 'bad', 2], null], loop: true, speed: 99 } }] } });
      const tol = r3.world.players.get('bot-ok');
      check('tolerant restore skips malformed bot entries, fills safe defaults and keeps the next id above saved values',
        !!tol && tol.health === 0 && tol.alive === false && tol.x === 0 && r3.agents.get('bot-ok').route.points.length === 1 && r3.agents.get('bot-ok').route.loop === false && r3.agents.nextBotSeq === 7,
        { tol, next: r3.agents.nextBotSeq, route: r3.agents.get('bot-ok').route });
    }
  } catch (e) {
    check('probe completed without an unexpected exception', false, e && e.stack || String(e));
  } finally {
    for (const r of rooms) clearInterval(r.timer);
  }
  const failed = checks.filter((c) => !c.ok).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
