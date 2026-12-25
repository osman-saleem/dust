'use strict';
// Bots vs real players: deterministic server-side probe.
//
// Real human players join as neutral (they have no team id), so the original
// team-relation-only combat scan never selected them. This probe proves the
// WorldView target contract, an armed TacticalRuntime fighter opening fire on
// a real joined human client without being attacked, preservation of
// same-team / unready / occluded protections, and the real post-base armament
// path ending in an auto-armed team fighter shooting a real human.
//
// Run from the repository root: node dbg/bot_human_combat_unit.js
// Pure Room/AgentRuntime simulation on a deterministic fake clock; no server
// process, no socket and no owner state are touched.
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const config = require('../server/config');
const rules = require('../shared/game-rules');
const { normalizeFurnaceState } = require('../server/furnace');

const FLAT = 5, flat = () => FLAT;
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 5000); } catch (e) { return String(detail); } })()));
}
const realNow = Date.now;
let fake = realNow();
Date.now = () => fake;
function step(r, ms = 100) { fake += ms; r.lastTick = fake - ms; r.tick(); }
function mk(name) {
  const r = new Room(name); clearInterval(r.timer); r.broadcast = () => {};
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: [], trees: [], hemp: [], berries: [] });
  r.enableActivities();
  return r;
}
function addDeployable(r, uid, owner, type, x, z) {
  const slots = type === 'furnace' ? null : new Array(config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows).fill(null);
  const rec = { uid, owner, nid: 1, type, data: { hostNid: 1, x, z, base: FLAT, yaw: 0 }, state: type === 'furnace' ? normalizeFurnaceState() : { items: slots }, updatedAt: Date.now() };
  r.world.deployables.set(uid, rec);
  return rec;
}
function fillChest(chest, stacks) {
  const slots = chest.state && Array.isArray(chest.state.items) ? chest.state.items : [];
  for (let i = 0; i < slots.length; i++) slots[i] = null;
  let i = 0;
  for (const [id, count] of stacks) {
    let left = count, max = (rules.ITEMS[id] && rules.ITEMS[id].stack) || 1;
    while (left > 0 && i < slots.length) { const take = Math.min(left, max); slots[i++] = { id, count: take }; left -= take; }
  }
  chest.state = { items: slots };
}
function addWall(r, uid, owner, x, z, yaw, base, top) {
  const rec = { uid, owner, nid: 9, type: 'wall', tier: 'wood', d: { type: 'wall', mid: [x, z], cx: x, cz: z, yaw, base, top, minY: base, maxY: top } };
  r.world.builds.set(uid, rec);
  return rec;
}
function spawnBot(r, id, teamId, x, z, tool, items) {
  const res = r.spawnBot({ id, name: id, teamId, position: [x, FLAT, z], loadout: { tool, items } });
  if (!res) throw new Error('fixture spawn failed for ' + id);
  return r.agents.get(id);
}
function count(rec, id) { return rec && rec.inventory ? rec.inventory.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0) : 0; }
let humanSeq = 0;
// A genuine joined human client: Room.join -> attachProfile -> freshPlayer, then
// the ordinary player:state path marks them ready/alive at the chosen pose.
function addHuman(r, opts = {}) {
  const id = 'human' + String(++humanSeq).padStart(3, '0');
  const c = { id, name: opts.name || 'Real Player', color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: opts.name || 'Real Player', guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  r.join(c); c.sent.length = 0;
  const x = opts.x === undefined ? 0 : opts.x, z = opts.z === undefined ? 0 : opts.z, y = opts.y === undefined ? FLAT : opts.y;
  r.playerState(c, { state: { x, y, z, yaw: 0, headYaw: 0, pitch: 0, tool: opts.tool || 'rock', health: opts.health === undefined ? 100 : opts.health, hunger: 100, water: 100 } });
  if (opts.teamId) c.player.teamId = opts.teamId;
  if (opts.ready === false) c.player.ready = false;
  return c;
}

(async () => {
  try {
    // =====================================================================
    // A. WorldView: hostiles() adds real ready humans; enemies() is unchanged.
    // =====================================================================
    {
      const r = mk('bhc_perception');
      const view = r.worldView;
      spawnBot(r, 'blue-bot', 'blue', 0, 0, 'uzi', [{ id: 'uzi', count: 1 }, { id: '9mm_bullets', count: 8 }]);
      spawnBot(r, 'red-bot', 'red', 0, -6, 'uzi', [{ id: 'uzi', count: 1 }, { id: '9mm_bullets', count: 8 }]);
      spawnBot(r, 'neutral-bot', 'neutral', 0, 6, 'uzi', [{ id: 'uzi', count: 1 }, { id: '9mm_bullets', count: 8 }]);
      const ready = addHuman(r, { x: 4, z: 0, name: 'Ready Human' });
      const unready = addHuman(r, { x: 3, z: 1, ready: false, name: 'Loading Human' });
      const dead = addHuman(r, { x: 2, z: -1, health: 0, name: 'Dead Human' });
      const sameTeam = addHuman(r, { x: 3, z: -2, teamId: 'blue', name: 'Blue Human' });
      const far = addHuman(r, { x: 20, z: 0, name: 'Far Human' });
      const enemies = view.enemies('blue-bot', { radius: 12 });
      const hostiles = view.hostiles('blue-bot', { radius: 12 });
      const ids = (list) => list.map((p) => p.id).sort().join(',');
      check('A1 the original team-relation scan is unchanged: enemies() returns only the visible red-team bot; neutral, dead, unready and same-team humans are not team enemies',
        ids(enemies) === 'red-bot' && enemies[0].relation === 'enemy',
        { ids: ids(enemies), enemies: enemies.map((e) => ({ id: e.id, relation: e.relation })) });
      const readyRec = hostiles.find((h) => h.id === ready.player.id);
      check('A2 hostiles() adds the visible ready real human to the enemy-team bot (the human is still relation "neutral", isBot false, alive and within range) and keeps the red-team bot',
        ids(hostiles) === [ready.player.id, 'red-bot'].sort().join(',') && !!readyRec && readyRec.relation === 'neutral' && readyRec.isBot === false && readyRec.alive && readyRec.visible &&
        hostiles.some((h) => h.id === 'red-bot'),
        { ids: ids(hostiles), readyRec, players: r.world.players.size });
      check('A3 hostiles() excludes real humans who are not yet ready (still loading), dead (health 0), on the same non-neutral team, or outside the requested range; neutral-team bots are not added either',
        !hostiles.some((h) => h.id === unready.player.id) && !hostiles.some((h) => h.id === dead.player.id) && !hostiles.some((h) => h.id === sameTeam.player.id) &&
        !hostiles.some((h) => h.id === far.player.id) && !hostiles.some((h) => h.id === 'neutral-bot') && unready.player.ready === false && dead.player.alive === false,
        { ids: ids(hostiles), unready: { ready: unready.player.ready, alive: unready.player.alive }, dead: { ready: dead.player.ready, alive: dead.player.alive }, sameTeam: sameTeam.player.teamId, farX: far.player.x });
      // Real opaque wall blocks the human just like a team enemy; removing it restores the target.
      const wall = addWall(r, 'wall-los', 'blue-bot', 2, 0, Math.PI / 2, FLAT, FLAT + 3);
      const hidden = view.hostiles('blue-bot', { radius: 12 });
      const losHidden = view.canSee('blue-bot', { x: ready.player.x, y: ready.player.y + 1.1, z: ready.player.z }, 12);
      check('A4 an opaque built wall hides the real human from hostiles(): while the wall stands the human is not returned and canSee is false, and no shot can be aimed through it',
        !hidden.some((h) => h.id === ready.player.id) && losHidden === false && !view.enemies('blue-bot', { radius: 12 }).some((h) => h.id === ready.player.id),
        { hidden: ids(hidden), losHidden, wall: wall.uid });
      r.world.builds.delete('wall-los');
      const seenAgain = view.hostiles('blue-bot', { radius: 12 });
      check('A5 removing the wall restores the freshly perceived human target (visible, relation neutral) through the same belief-free LOS scan',
        seenAgain.some((h) => h.id === ready.player.id && h.visible && h.alive && h.relation === 'neutral') && view.canSee('blue-bot', { x: ready.player.x, y: ready.player.y + 1.1, z: ready.player.z }, 12) === true,
        { ids: ids(seenAgain) });
    }

    // =====================================================================
    // B. Armed team fighter shoots a real human on sight, unprovoked.
    // =====================================================================
    {
      const r = mk('bhc_duel');
      const hitMessages = [];
      r.broadcast = (m) => { if (m && m.t === 'player:hit') hitMessages.push(m); };
      r.enableTactics({ aimErrorDeg: 0, reactionMs: 0, sightRange: 12, forgetMs: 600, retreatHealth: 0 });
      const bot = spawnBot(r, 'blue-gunner', 'blue', 0, 0, 'uzi', [{ id: 'uzi', count: 1 }, { id: '9mm_bullets', count: 12 }, { id: 'rock', count: 1 }]);
      const reg = r.registerFighter('blue-gunner', { weapon: 'uzi', squadId: 'blue', reactionMs: 0, aimErrorDeg: 0, retreatHealth: 0 });
      const human = addHuman(r, { x: 6, z: 0, name: 'Owner' });
      const hp = human.player;
      const before = { health: hp.health, alive: hp.alive, botHealth: bot.player.health, ammo: count(bot, '9mm_bullets'), enemyScan: r.worldView.enemies('blue-gunner', { radius: 12 }).length, hostileScan: r.worldView.hostiles('blue-gunner', { radius: 12 }).map((h) => h.id) };
      let killedAt = -1;
      for (let i = 0; i < 80 && killedAt < 0; i++) { step(r); if (hp.alive === false || !(hp.health > 0)) killedAt = i; }
      const f = r.agents.tactics.get('blue-gunner');
      const hitEv = r.agents.events.filter((e) => e.type === 'combat:hit' && e.attacker === 'blue-gunner' && e.target === hp.id);
      const gunEv = r.agents.events.filter((e) => e.type === 'gun:fire' && e.botId === 'blue-gunner');
      const bodyDmg = rules.GUN_SPECS.uzi.damage.body;
      check('B1 a real joined human (neutral, ready, at 6 m, never attacked the bot, no enemy-team bot exists in the room) is now the armed fighter\'s target: the old team scan is empty while hostiles() selects the human',
        before.enemyScan === 0 && before.hostileScan.includes(hp.id) && before.health === 100 && hp.isBot !== true && !hp.teamId && reg.ok,
        { before, human: { id: hp.id, isBot: hp.isBot, teamId: hp.teamId, ready: hp.ready, alive: hp.alive } });
      check('B2 the bot opens fire on its own initiative with its real Uzi: real gun shots and combat hits are attributed to blue-gunner -> the human, seven 14-damage body hits take the human to 2 HP and the eighth lethal hit applies the remaining 2, killing the human from 100 HP in 8 hits',
        killedAt >= 0 && killedAt < 40 && hp.alive === false && hp.health === 0 && hp.lastHitBy === 'blue-gunner' && Number.isFinite(hp.lastHitAt) &&
        gunEv.length === 8 && hitEv.length === 8 && hitEv.every((e) => e.attackerTeam === 'blue' && e.targetTeam === null && e.weapon === 'uzi') &&
        hitEv.slice(0, -1).every((e) => e.damage === bodyDmg && e.killed === false) && hitEv[hitEv.length - 1].killed === true && hitEv[hitEv.length - 1].health === 0 && hitEv[hitEv.length - 1].damage === 2 &&
        gunEv.every((e) => e.hit === true) && !!f && f.shots === 8 && f.hits === 8 && f.status === 'engaged',
        { killedAt, health: hp.health, alive: hp.alive, lastHitBy: hp.lastHitBy, f: f && { shots: f.shots, hits: f.hits, status: f.status, targetId: f.targetId }, hits: hitEv.map((e) => [e.damage, e.health, e.killed]), gunShots: gunEv.length });
      check('B3 the kill is delivered through the ordinary authoritative gun path: a serverHit player:hit broadcast reports the bot as attacker and the human at 0 HP, real 9mm rounds were spent from the magazine, and the bot was never damaged or forced to react to a hit first',
        hitMessages.length === 8 && hitMessages[7].attacker === 'blue-gunner' && hitMessages[7].target === hp.id && hitMessages[7].health === 0 && hitMessages[7].alive === false && hitMessages[7].serverHit === true && hitMessages[7].weapon === 'uzi' &&
        f.magazine === rules.GUN_SPECS.uzi.magazine - 8 && count(bot, '9mm_bullets') === before.ammo && bot.player.health === before.botHealth && bot.player.health === 100 &&
        !r.agents.events.some((e) => e.type === 'tactic:damaged' && e.botId === 'blue-gunner') && !r.agents.events.some((e) => e.type === 'defense:auto_armed' && e.botId === 'blue-gunner'),
        { hits: hitMessages.map((m) => [m.attacker, m.target, m.health, m.alive]), magazine: f && f.magazine, ammo: count(bot, '9mm_bullets'), botHealth: bot.player.health, damaged: r.agents.events.filter((e) => e.type === 'tactic:damaged' && e.botId === 'blue-gunner') });
      // Human death keeps its existing form: the real player record stays in
      // the room (for respawn) and no bot-only death drop/loot job is invented.
      check('B4 human death stays on the existing human path: the dead human record remains in world.players for respawn, no bot death drops/combat:bot_killed/loot assignment are invented, and after the kill the fighter stops firing',
        r.world.players.has(hp.id) && hp.alive === false && hp.health === 0 && !r.world.drops.has(hp.id + ':death-1') &&
        !r.agents.events.some((e) => e.type === 'combat:bot_killed' && e.victim === hp.id) && !r.agents.events.some((e) => e.type === 'loot:assigned' && e.victimId === hp.id) &&
        (() => { const shotsAfter = f ? f.shots : 0; for (let i = 0; i < 10; i++) step(r); const ff = r.agents.tactics.get('blue-gunner'); return ff && ff.shots === shotsAfter && hitMessages.length === 8; })(),
        { players: [...r.world.players.keys()], drops: [...r.world.drops.keys()], kills: r.agents.events.filter((e) => e.type === 'combat:bot_killed').length, loot: r.agents.events.filter((e) => e.type === 'loot:assigned').length });
    }

    // =====================================================================
    // C. Protections: same-team humans are safe; loading humans wait.
    // =====================================================================
    {
      const r = mk('bhc_same_team_human'); r.broadcast = () => {};
      r.enableTactics({ aimErrorDeg: 0, reactionMs: 0, sightRange: 12, forgetMs: 600, retreatHealth: 0 });
      spawnBot(r, 'blue-gunner', 'blue', 0, 0, 'uzi', [{ id: 'uzi', count: 1 }, { id: '9mm_bullets', count: 12 }]);
      r.registerFighter('blue-gunner', { weapon: 'uzi', squadId: 'blue', reactionMs: 0, aimErrorDeg: 0, retreatHealth: 0 });
      const human = addHuman(r, { x: 6, z: 0, teamId: 'blue', name: 'Teammate' });
      for (let i = 0; i < 12; i++) step(r);
      const f = r.agents.tactics.get('blue-gunner');
      check('C1 a real human who shares the bot\'s non-neutral team is never a target: 12 ticks in clear view produce no shots, no damage, targetId null',
        human.player.health === 100 && human.player.alive === true && f && f.shots === 0 && f.targetId === null && !r.agents.events.some((e) => e.type === 'combat:hit' && e.target === human.player.id),
        { health: human.player.health, shots: f && f.shots, targetId: f && f.targetId, hostiles: r.worldView.hostiles('blue-gunner', { radius: 12 }).map((h) => h.id) });
    }
    {
      const r = mk('bhc_loading_human'); r.broadcast = () => {};
      r.enableTactics({ aimErrorDeg: 0, reactionMs: 0, sightRange: 12, forgetMs: 600, retreatHealth: 0 });
      spawnBot(r, 'blue-gunner', 'blue', 0, 0, 'uzi', [{ id: 'uzi', count: 1 }, { id: '9mm_bullets', count: 12 }]);
      r.registerFighter('blue-gunner', { weapon: 'uzi', squadId: 'blue', reactionMs: 0, aimErrorDeg: 0, retreatHealth: 0 });
      const human = addHuman(r, { x: 6, z: 0, ready: false, name: 'Joining Human' });
      for (let i = 0; i < 10; i++) step(r);
      const f0 = r.agents.tactics.get('blue-gunner');
      const held = { ready: human.player.ready, health: human.player.health, shots: f0 && f0.shots, targetId: f0 && f0.targetId };
      human.player.ready = true; // their first player:state has now arrived
      let killedAt = -1;
      for (let i = 0; i < 80 && killedAt < 0; i++) { step(r); if (human.player.alive === false || !(human.player.health > 0)) killedAt = i; }
      check('C2 an unready human (joined but not yet reporting player:state) is not shot; once they become ready, the next ticks target and kill them through the same real gun path',
        held.ready === false && held.health === 100 && held.shots === 0 && held.targetId === null && killedAt >= 0 && human.player.health === 0 && human.player.alive === false && human.player.lastHitBy === 'blue-gunner',
        { held, killedAt, health: human.player.health });
    }

    // =====================================================================
    // D. A real wall blocks targeting; removing it lets the bot fire.
    // =====================================================================
    {
      const r = mk('bhc_wall_human'); r.broadcast = () => {};
      r.enableTactics({ aimErrorDeg: 0, reactionMs: 0, sightRange: 12, forgetMs: 600, retreatHealth: 0 });
      spawnBot(r, 'blue-gunner', 'blue', 0, 0, 'uzi', [{ id: 'uzi', count: 1 }, { id: '9mm_bullets', count: 12 }]);
      r.registerFighter('blue-gunner', { weapon: 'uzi', squadId: 'blue', reactionMs: 0, aimErrorDeg: 0, retreatHealth: 0 });
      const human = addHuman(r, { x: 6, z: 0, name: 'Sheltered Human' });
      addWall(r, 'wall-cover', 'blue-gunner', 2.5, 0, Math.PI / 2, FLAT, FLAT + 3);
      for (let i = 0; i < 10; i++) step(r);
      const f0 = r.agents.tactics.get('blue-gunner');
      const blocked = { health: human.player.health, shots: f0 && f0.shots, targetId: f0 && f0.targetId, hits: r.agents.events.filter((e) => e.type === 'combat:hit' && e.target === human.player.id).length };
      r.world.builds.delete('wall-cover');
      let killedAt = -1;
      for (let i = 0; i < 80 && killedAt < 0; i++) { step(r); if (human.player.alive === false || !(human.player.health > 0)) killedAt = i; }
      check('D1 a real opaque wall protects a human exactly like an enemy-team bot: no target, no shots and no damage while it stands; removing the wall lets the armed bot see and kill the human',
        blocked.health === 100 && blocked.shots === 0 && blocked.targetId === null && blocked.hits === 0 && killedAt >= 0 && human.player.health === 0 && human.player.alive === false && human.player.lastHitBy === 'blue-gunner',
        { blocked, killedAt, health: human.player.health, f: r.agents.tactics.get('blue-gunner') && { shots: r.agents.tactics.get('blue-gunner').shots } });
    }

    // =====================================================================
    // E. Real post-base armament path: the auto team arms from its chest,
    //    becomes fighters, then shoots a joined real human on sight.
    // =====================================================================
    {
      const r = mk('bhc_auto_team_arms_then_shoots'); r.broadcast = () => {};
      r.enableTactics({ aimErrorDeg: 0, reactionMs: 0, sightRange: 12, forgetMs: 600, retreatHealth: 0 });
      const chest = addDeployable(r, 'chest-home', 'blue-1', 'chest', 1.6, 0);
      const furnace = addDeployable(r, 'furnace-home', 'blue-1', 'furnace', -1.6, 0);
      fillChest(chest, [['uzi', 1], ['9mm_bullets', 8]]);
      const bot = spawnBot(r, 'blue-1', 'blue', 0.9, 0.4, 'rock', [{ id: 'rock', count: 1 }, { id: 'pickaxe', count: 1 }]);
      const s = r.agents.strategy;
      s.registerBase('blue', { x: 0, y: FLAT, z: 0, chestUid: chest.uid, furnaceUid: furnace.uid });
      s.enableGroup('blue', true);
      const g = s.groups.get('blue');
      let armed = false, armSteps = 0;
      for (let i = 0; i < 900 && !armed; i++) { step(r); armSteps = i + 1; armed = s.snapshotTeam(g).armament.complete; }
      const fArmed = r.agents.tactics.get('blue-1');
      const human = addHuman(r, { x: 7, z: 0.4, name: 'Owner In The World' });
      let killedAt = -1;
      for (let i = 0; i < 100 && killedAt < 0; i++) { step(r); if (human.player.alive === false || !(human.player.health > 0)) killedAt = i; }
      const hp = human.player;
      const hitEv = r.agents.events.filter((e) => e.type === 'combat:hit' && e.attacker === 'blue-1' && e.target === hp.id);
      const armEv = r.agents.events.filter((e) => e.type === 'armament:armed' && e.botId === 'blue-1');
      const snap = s.snapshotTeam(g);
      check('E1 the real auto-team path arms its member first: the ordinary armament goal withdraws the uzi + 9mm from the real chest, equips the uzi and registers blue-1 as an attack-order fighter before any human is present',
        armed && armSteps < 900 && count(bot, 'uzi') === 1 && bot.player.tool === 'uzi' && !!fArmed && fArmed.order === 'attack' && fArmed.weapon === 'uzi' && armEv.length === 1 && snap.armament.complete === true && snap.combat.fighters.length === 1 && r.worldView.hostiles('blue-1', { radius: 12 }).length === 0,
        { armed, armSteps, inv: bot.inventory.filter(Boolean), f: fArmed && { order: fArmed.order, weapon: fArmed.weapon, status: fArmed.status }, arm: snap.armament });
      check('E2 after a real human joins in view, the auto-armed team fighter opens fire without any order or provocation: 8 real Uzi hits kill the 100 HP human, attributed to blue-1 as a neutral target',
        killedAt >= 0 && hp.alive === false && hp.health === 0 && hp.lastHitBy === 'blue-1' && hitEv.length === 8 && hitEv[0].damage === rules.GUN_SPECS.uzi.damage.body && hitEv[0].attackerTeam === 'blue' && hitEv[0].targetTeam === null && hitEv[7].killed === true && hp.name === 'Owner In The World',
        { killedAt, health: hp.health, lastHitBy: hp.lastHitBy, hits: hitEv.map((e) => [e.damage, e.health, e.killed]), f: r.agents.tactics.get('blue-1') && { shots: r.agents.tactics.get('blue-1').shots, hits: r.agents.tactics.get('blue-1').hits, targetId: r.agents.tactics.get('blue-1').targetId } });
    }

  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  Date.now = realNow;
  process.exit(failed ? 1 : 0);
})();
