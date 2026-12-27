'use strict';
// Bot auto-respawn contract:
//   lethal combat removal drops loot, schedules a short respawn, and keeps the
//   bot's identity/team; an available owned sleeping bag is used and put on its
//   normal 5-minute cooldown; with no owned bag available (none or cooling
//   down) the bot respawns at a server-authoritative random beach point and
//   starts a real WorkerRunner "walk home" goto toward the team base/bag.
// Also covers persistence of pending respawns across export/restore and that
// ordinary administrative removal never respawns.
const { Room } = require('../server/room');
const KIT = ['rock', 'torch', 'stone_axe', 'stone_pickaxe', 'build_plan'];
let failures = 0;
function check(name, ok, detail) {
  if (!ok) failures++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || detail === undefined ? '' : ' | ' + (() => { try { return typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 1400); } catch (e) { return String(detail); } })()));
}
function makeRoom() { const r = new Room('respawn-test'); clearInterval(r.timer); r.enableActivities(); return r; }
let nextBagNid = 1;
function addBag(r, owner, uid, x, z, base) {
  const rec = { uid, type: 'sleeping_bag', owner, nid: nextBagNid++, state: {}, data: { name: 'Sleeping Bag', x, z, base, yaw: 0, cooldownUntil: 0 } };
  r.world.deployables.set(uid, rec); return rec;
}
function spawn(r, id, name, teamId, x, z, items) {
  const p = r.agents.spawn({ id, name, teamId, position: [x, 5, z], loadout: { tool: 'rock', items: items || [{ id: 'rock', count: 1 }, { id: 'torch', count: 1 }] } });
  if (!p) throw new Error('spawn failed ' + id);
  return r.agents.get(id);
}
function inv(rec) { return (rec.inventory || []).filter(Boolean).map((s) => s.id + ':' + s.count).join(','); }
function lastEvent(r, type) { return r.agents.events.filter((e) => e.type === type).slice(-1)[0] || null; }

// ---- 1. Own sleeping bag: respawn at it, consume cooldown, fresh field kit --
{
  const r = makeRoom(); r.agents.respawnDelayMs = 0;
  spawn(r, 'bot-1', 'alpha 1', 'alpha', 40, 40, [{ id: 'uzi', count: 1 }, { id: '9mm_bullets', count: 4 }, { id: 'metal_ore', count: 22 }, { id: 'rock', count: 1 }]);
  const bag = addBag(r, 'bot-1', 'bot-1:e1', 12, 8, 6);
  r.removeBot('bot-1', { dropItems: true, cause: 'combat', respawn: true });
  const dropIds = [...r.world.drops.values()].filter((d) => d.owner === 'bot-1').map((d) => d.id).sort();
  check('killed bot leaves combat loot on the ground and a pending respawn entry with its identity',
    !r.agents.get('bot-1') && r.agents.pendingRespawns.size === 1 && r.agents.pendingRespawns.get('bot-1').name === 'alpha 1' && r.agents.pendingRespawns.get('bot-1').teamId === 'alpha' && dropIds.includes('uzi') && dropIds.includes('metal_ore'),
    { pending: [...r.agents.pendingRespawns.keys()], dropIds });
  const before = Date.now();
  r.tick();
  const rec = r.agents.get('bot-1');
  const ev = lastEvent(r, 'bot:respawned');
  const p = rec && rec.player;
  const bagDist = p ? Math.hypot(p.x - bag.data.x, p.z - bag.data.z) : 999;
  check('available owned sleeping bag respawns the SAME bot/team at the bag with full vitals and a fresh crew kit (no duplicated uzi/ammo/ore)',
    !!rec && rec.id === 'bot-1' && rec.player.name === 'alpha 1' && rec.player.teamId === 'alpha' && rec.player.alive === true && rec.player.health === 100 && rec.player.hunger >= 99.5 && rec.player.water >= 99.5
    && bagDist <= 1.5 && ev && ev.kind === 'bag' && ev.bagUid === 'bot-1:e1'
    && KIT.every((id) => inv(rec).split(',').some((s) => s.startsWith(id + ':'))) && !inv(rec).includes('uzi:') && !inv(rec).includes('metal_ore:'),
    { inv: rec && inv(rec), pos: p && [p.x, p.y, p.z], bag: [bag.data.x, bag.data.z], bagDist, ev });
  check('bag respawn starts the normal server-owned 5-minute cooldown on that bag and clears pending respawn',
    Number(bag.data.cooldownUntil) >= before + 299000 && Number(bag.data.cooldownUntil) <= Date.now() + 300500 && r.agents.pendingRespawns.size === 0 && r.agents.respawnStats.bag === 1,
    { cooldownUntil: bag.data.cooldownUntil, now: Date.now(), stats: r.agents.respawnStats });
}

// ---- 2. Bag still cooling down: random beach respawn + real walk-home goto --
{
  const r = makeRoom(); r.agents.respawnDelayMs = 0; r.respawnRandom = () => 0.37;
  spawn(r, 'bot-1', 'alpha 1', 'alpha', 40, 40, [{ id: 'rock', count: 1 }]);
  const bag = addBag(r, 'bot-1', 'bot-1:e1', 12, 8, 6);
  bag.data.cooldownUntil = Date.now() + 240000;
  r.removeBot('bot-1', { dropItems: true, cause: 'combat', respawn: true });
  r.tick();
  const rec = r.agents.get('bot-1');
  const ev = lastEvent(r, 'bot:respawned');
  const walkEv = lastEvent(r, 'bot:respawn_walk_home');
  const ctx = r.agents.worker.active.get('bot-1');
  const step = ctx && ctx.run.steps[0];
  const distBag = rec ? Math.hypot(rec.player.x - 12, rec.player.z - 8) : 0;
  check('all owned bags on cooldown -> random beach respawn (not the bag), same identity, alive/full vitals, bag cooldown untouched',
    !!rec && ev && ev.kind === 'random' && ev.bagUid === null && distBag > 100 && rec.player.alive === true && rec.player.health === 100 && rec.player.hunger >= 99.5 && Number(bag.data.cooldownUntil) > Date.now() + 200000,
    { ev, pos: rec && [rec.player.x, rec.player.y, rec.player.z], distBag, bagCooldown: bag.data.cooldownUntil });
  check('random respawn starts a real, non-low-priority "Respawn · walk home" WorkerRunner goto toward the team home (own bag standing point)',
    !!walkEv && !!ctx && ctx.run.name === 'Respawn · walk home' && ctx.run.speed === 2.9 && step && step.type === 'goto' && Math.hypot(step.x - 12, step.z - 8) <= 1.5 && ctx.run.lowPriority === false && r.agents.respawnStats.walkHomeStarted === 1,
    { walkEv, run: ctx && ctx.run.name, step, stats: r.agents.respawnStats });
  check('random respawn is on dry land inside the island, not water', !!rec && Number.isFinite(rec.player.x) && Number.isFinite(rec.player.z) && Math.hypot(rec.player.x, rec.player.z) < 4300 && rec.player.y > 0.2, rec && [rec.player.x, rec.player.y, rec.player.z]);
}

// ---- 3. No own bag: random beach + walk toward a teammate's bag (base) ------
{
  const r = makeRoom(); r.agents.respawnDelayMs = 0; r.respawnRandom = () => 0.61;
  spawn(r, 'bot-1', 'alpha 1', 'alpha', 40, 40, [{ id: 'rock', count: 1 }]);
  spawn(r, 'bot-2', 'alpha 2', 'alpha', 30, 22, [{ id: 'rock', count: 1 }]);
  addBag(r, 'bot-2', 'bot-2:e1', 30, 20, 8);
  r.removeBot('bot-1', { dropItems: true, cause: 'combat', respawn: true });
  r.tick();
  const rec = r.agents.get('bot-1'), ev = lastEvent(r, 'bot:respawned'), ctx = r.agents.worker.active.get('bot-1'), step = ctx && ctx.run.steps[0];
  check('bot with no sleeping bag of its own spawns random and walks toward the team base bag (teammate owned)',
    !!rec && ev && ev.kind === 'random' && !!ctx && ctx.run.name === 'Respawn · walk home' && step && step.type === 'goto' && Math.hypot(step.x - 30, step.z - 20) <= 1.5,
    { ev, step, run: ctx && ctx.run.name });
}

// ---- 4. Pending respawn persists in exportState and materializes after restore
{
  const r = makeRoom(); r.agents.respawnDelayMs = 60000;
  spawn(r, 'bot-3', 'alpha 3', 'alpha', 50, 50, [{ id: 'rock', count: 1 }, { id: 'torch', count: 1 }]);
  addBag(r, 'bot-3', 'bot-3:e1', 14, 6, 5);
  r.removeBot('bot-3', { dropItems: true, cause: 'combat', respawn: true });
  const exported = r.exportState();
  const savedRespawns = exported.agents && exported.agents.respawns;
  check('exportState persists the dead bot pending respawn (id/name/team/color/respawnAt)', Array.isArray(savedRespawns) && savedRespawns.length === 1 && savedRespawns[0].id === 'bot-3' && savedRespawns[0].teamId === 'alpha' && Number.isFinite(Number(savedRespawns[0].respawnAt)), savedRespawns);
  // Force the saved due time into the past, restore into a fresh room, tick.
  exported.agents.respawns[0].respawnAt = Date.now() - 10;
  const r2 = makeRoom(); r2.restoreState(exported);
  const queuedBeforeTick = r2.agents.pendingRespawns.has('bot-3') && !r2.agents.get('bot-3');
  r2.tick();
  const rec = r2.agents.get('bot-3'), ev = lastEvent(r2, 'bot:respawned');
  check('restored pending respawn materializes the same bot at its sleeping bag on the next tick', queuedBeforeTick && !!rec && rec.player.name === 'alpha 3' && rec.player.teamId === 'alpha' && ev && ev.kind === 'bag', { queuedBeforeTick, rec: rec && { id: rec.id, name: rec.player.name, team: rec.player.teamId }, ev });
}

// ---- 5. Plain administrative removal never respawns -------------------------
{
  const r = makeRoom(); r.agents.respawnDelayMs = 0;
  spawn(r, 'bot-4', 'alpha 4', 'alpha', 10, 10);
  addBag(r, 'bot-4', 'bot-4:e1', 10, 12, 5);
  r.removeBot('bot-4');
  r.tick();
  check('plain removal (/kickbots etc., no combat respawn option) does not queue or spawn a replacement', !r.agents.get('bot-4') && r.agents.pendingRespawns.size === 0 && r.agents.respawnStats.scheduled === 0, r.agents.respawnStats);
}

console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
process.exit(failures ? 1 : 0);
