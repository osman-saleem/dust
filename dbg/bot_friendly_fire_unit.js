'use strict';
// Deterministic probe: bot shots never friendly-fire their own team, while
// player shots keep the original every-body hit rule. Run from the repo root:
// node dbg/bot_friendly_fire_unit.js
const { Room } = require('../server/room');
const combat = require('../server/combat');
const config = require('../server/config');

const FLAT = 5;
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 3000); } catch (e) { return String(detail); } })()));
}
function mk(name) {
  const r = new Room(name); clearInterval(r.timer); r.broadcast = () => {};
  // Bots now trace authoritative world obstruction for their gunfire. This
  // fixture parks synthetic bots on a FLAT=5 plane, so give the room that same
  // flat ground truth instead of the default island terrain (which is ~160 m
  // high at the origin and would correctly swallow every bot shot as terrain).
  r.enableWorldView({ heightAt: () => FLAT, resources: [], trees: [], hemp: [], berries: [] });
  r.enableActivities();
  return r;
}
function spawn(r, id, teamId, x, z, tool = 'rock', items = [{ id: 'rock', count: 1 }]) {
  r.spawnBot({ id, name: id, teamId, position: [x, FLAT, z], loadout: { tool, items } });
  const rec = r.agents.get(id);
  if (rec) { rec.player.ready = true; rec.player.alive = true; rec.player.health = 100; rec.player.y = FLAT; }
  return rec;
}
function addClient(r) {
  const id = 'ffview' + String(r.world.players.size + 1).padStart(4, '0');
  const c = { id, name: 'FF Tester', color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: 'FF Tester', guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  r.join(c); c.sent.length = 0;
  c.player.x = 0.5; c.player.y = FLAT; c.player.z = 0; c.player.ready = true; c.player.alive = true; c.player.health = 100; c.player.teamId = 'blue'; c.player.tool = 'uzi';
  return c;
}
function rayOf(p) {
  const cp = Math.cos(p.pitch), sp = Math.sin(p.pitch), sy = Math.sin(p.headYaw), cy = Math.cos(p.headYaw);
  return { origin: [p.x, p.y + config.ARROW_EYE_HEIGHT, p.z], dir: combat.unitVec3([-sy * cp, sp, -cy * cp]) };
}

try {
  const r = mk('bot_friendly_fire_gun');
  // Shooter blue-2, teammate blue-1 directly in front, enemy red-1 behind the
  // teammate. A real bot uzi shot aimed at red-1 must pass through blue-1.
  const shooter = spawn(r, 'blue-2', 'blue', 0, 0, 'uzi', [{ id: 'uzi', count: 1 }, { id: '9mm_bullets', count: 8 }]);
  const mate = spawn(r, 'blue-1', 'blue', 1.5, 0);
  const enemy = spawn(r, 'red-1', 'red', 3.0, 0);
  const shot = r.botFireGun('blue-2', { weapon: 'uzi', targetId: 'red-1' });
  check('a real bot gunshot aimed at an enemy behind a same-team bot hits the enemy: teammate health/attribution untouched, enemy damaged by the normal uzi body damage',
    shot.accepted === true && shot.hit === true && shot.target === 'red-1' && mate.player.health === 100 && !mate.player.lastHitBy &&
    enemy.player.health === 100 - 14 && enemy.player.lastHitBy === 'blue-2' && enemy.player.alive === true,
    { shot, mate: mate.player, enemy: { health: enemy.player.health, lastHitBy: enemy.player.lastHitBy } });

  // The underlying sweep still reports the teammate when called without the
  // bot's same-team predicate; the room passes that predicate only for bots.
  const ray = rayOf(shooter.player);
  const raw = combat.sweepGunRayAgainstPlayers(r.world, 'blue-2', ray.origin, ray.dir, 180);
  const skipped = combat.sweepGunRayAgainstPlayers(r.world, 'blue-2', ray.origin, ray.dir, 180, (t) => t.teamId && String(t.teamId) === 'blue');
  check('sweepGunRayAgainstPlayers keeps its original behavior without a filter (nearest body = teammate) and the bot-team filter skips the teammate to hit red-1',
    raw && raw.target.id === 'blue-1' && skipped && skipped.target.id === 'red-1',
    { raw: raw && { target: raw.target.id, zone: raw.zone, t: raw.t }, skipped: skipped && { target: skipped.target.id, zone: skipped.zone, t: skipped.t } });

  // Humans are not affected: a blue human firing along the same line still
  // hits the blue teammate first, exactly as before this change.
  const human = addClient(r);
  r.agents.aimGunAt(human.player, enemy.player, 'body');
  const humanRay = rayOf(human.player);
  const humanRaw = combat.sweepGunRayAgainstPlayers(r.world, human.id, humanRay.origin, humanRay.dir, 180);
  const humanShot = r.fireGunFor(human, { weapon: 'uzi', seq: 1 });
  check('human friendly fire is unchanged: the same line of fire still hits the same-team teammate first (sweep and actual fireGunFor), not the enemy behind',
    humanRaw && humanRaw.target.id === 'blue-1' && humanShot.accepted === true && humanShot.hit === true && humanShot.target === 'blue-1' &&
    mate.player.health === 100 - 14 && mate.player.lastHitBy === human.id && enemy.player.health === 100 - 14,
    { humanRaw: humanRaw && humanRaw.target.id, humanShot, mateHealth: mate.player.health, mateLastHitBy: mate.player.lastHitBy, enemyHealth: enemy.player.health });

  // Bot arrows follow the same no-friendly-fire rule; human arrows do not.
  const r2 = mk('bot_friendly_fire_arrow');
  spawn(r2, 'blue-2', 'blue', 0, 0);
  const arrowMate = spawn(r2, 'blue-1', 'blue', 1.5, 0);
  const arrowEnemy = spawn(r2, 'red-1', 'red', 1.5, 0); // same point: only the owner rule separates who is hit
  const botArrow = { owner: 'blue-2', dir: [1, 0, 0] };
  const humanArrow = { owner: 'human-arrow-owner', dir: [1, 0, 0] };
  const botArrowHit = combat.sweepArrowAgainstPlayers(r2.world, botArrow, 1.5, FLAT + 1.1, 0);
  const humanArrowHit = combat.sweepArrowAgainstPlayers(r2.world, humanArrow, 1.5, FLAT + 1.1, 0);
  check('a bot-owned arrow passes through a same-team body standing at the hit point and can hit the enemy there; a non-bot arrow still selects the same-team body (original rule)',
    botArrowHit && botArrowHit.target.id === 'red-1' && humanArrowHit && humanArrowHit.target.id === 'blue-1' &&
    arrowMate.player.health === 100 && arrowEnemy.player.health === 100,
    { botArrowHit: botArrowHit && botArrowHit.target.id, humanArrowHit: humanArrowHit && humanArrowHit.target.id });
} catch (e) {
  console.error(e && e.stack || e);
  check('UNCAUGHT ' + (e && e.message || e), false);
}
const failed = checks.filter((x) => !x).length;
console.log('\n' + (failed ? 'FAILED ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
process.exit(failed ? 1 : 0);
