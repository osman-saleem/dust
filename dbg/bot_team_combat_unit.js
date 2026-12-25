'use strict';
// Item 9 deterministic server-side probe: post-base team armament, organic
// armed encounters, authoritative world obstruction for bot gunfire, post-kill
// looting of real drops and resumption of the interrupted task.
//
// Run from the repository root: node dbg/bot_team_combat_unit.js
// Pure Room/AgentRuntime simulation on a deterministic fake clock; no server
// process, no socket and no owner state are touched.
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const combat = require('../server/combat');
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
function mk(name, opts = {}) {
  const r = new Room(name); clearInterval(r.timer); r.broadcast = () => {};
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: opts.resources || [], trees: [], hemp: [], berries: [] });
  r.enableActivities();
  return r;
}
function addDeployable(r, uid, owner, type, x, z) {
  const slots = type === 'furnace' ? null : new Array(config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows).fill(null);
  const rec = { uid, owner, nid: 1, type, data: { hostNid: 1, x, z, base: FLAT, yaw: 0 }, state: type === 'furnace' ? normalizeFurnaceState() : { items: slots }, updatedAt: Date.now() };
  r.world.deployables.set(uid, rec);
  return rec;
}
function addWall(r, uid, owner, x, z, yaw, base, top) {
  const rec = { uid, owner, nid: 9, type: 'wall', tier: 'wood', d: { type: 'wall', mid: [x, z], cx: x, cz: z, yaw, base, top, minY: base, maxY: top } };
  r.world.builds.set(uid, rec);
  return rec;
}
function addDoor(r, uid, owner, x, z, base, open = false) {
  const rec = { uid, owner, nid: 8, type: 'door', data: { type: 'door', x, z, base, yaw: Math.PI / 2, open, lock: null }, state: {}, updatedAt: Date.now() };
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
function spawnBot(r, id, teamId, x, z, tool, items, y = FLAT) {
  const res = r.spawnBot({ id, name: id, teamId, position: [x, y, z], loadout: { tool, items } });
  if (!res) throw new Error('fixture spawn failed for ' + id);
  return r.agents.get(id);
}
function count(rec, id) { return rec && rec.inventory ? rec.inventory.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0) : 0; }
function chestCounts(chest) { const out = {}; for (const s of (chest.state && chest.state.items) || []) if (s) out[s.id] = (out[s.id] || 0) + s.count; return out; }
function addClient(r) {
  const c = { id: 'btcview' + String(r.world.players.size + 1).padStart(4, '0'), name: 'BTC Tester', color: '#4f8fc0', guestId: 'btc', remoteAddress: '127.0.0.1', guestName: 'BTC Tester', guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  r.join(c); c.sent.length = 0;
  return c;
}
function collect(store, r) {
  const seen = store.__seen || (store.__seen = new WeakSet());
  for (const e of r.agents.events) {
    if (!e || seen.has(e)) continue;
    seen.add(e);
    const key = e.type; if (!key) continue;
    if (!store[key]) store[key] = [];
    if (store[key].length < 64) store[key].push(e);
  }
}

(async () => {
  try {
    // =====================================================================
    // A. Base gating + team armament physically withdrawing real chest stock.
    // =====================================================================
    {
      const r = mk('btc_arm_withdraw'); r.enableTactics({ aimErrorDeg: 0, reactionMs: 0 });
      const chest = addDeployable(r, 'chest-blue-home', 'blue-1', 'chest', 1.8, 0);
      const b1 = spawnBot(r, 'blue-1', 'blue', 0.9, 0.4, 'rock', [{ id: 'rock', count: 1 }, { id: 'pickaxe', count: 1 }]);
      const b2 = spawnBot(r, 'blue-2', 'blue', 2.2, 0.4, 'rock', [{ id: 'rock', count: 1 }]);
      fillChest(chest, [['uzi', 2], ['9mm_bullets', 8]]);
      const s = r.agents.strategy;
      // A1: base with a chest but no furnace is NOT complete: the armament goal must wait.
      s.registerBase('blue', { x: 0, y: FLAT, z: 0, chestUid: chest.uid, furnaceUid: null });
      s.enableGroup('blue', true);
      for (let i = 0; i < 30; i++) step(r);
      const g = s.groups.get('blue');
      let snap = s.snapshotTeam(g);
      const armTasks = () => [...r.agents.worker.active.values()].filter((c) => /Arm /.test(c.run.name)).length;
      check('A1 a team with only a chest (no furnace) stays in growth: no armament scripts, no fighters, chest stock untouched, /strategy status explains the missing base piece',
        snap.armament.tracked === false && snap.armament.complete === false && snap.armament.baseComplete === false && snap.armament.baseReason === 'need_furnace' &&
        armTasks() === 0 && r.agents.tactics.fighters.size === 0 && count(b1, 'uzi') === 0 && count(b2, 'uzi') === 0 && chestCounts(chest).uzi === 2 && chestCounts(chest)['9mm_bullets'] === 8 &&
        g.lastDecision && g.lastDecision.kind === 'growth' && g.lastDecision.reason === 'need_furnace' && /Armament: 0\/2 armed \(base not complete: need_furnace\)/.test(s.describe('blue').text),
        { snap: snap.armament, decision: g.lastDecision, desc: s.describe('blue').text.slice(0, 400) });
      // A2: a construction-site base is only complete when that site is complete.
      const furnace = addDeployable(r, 'furnace-blue-home', 'blue-1', 'furnace', -1.8, 0);
      const c = r.agents.constructions;
      c.sites.set('site-fixture', { id: 'site-fixture', status: 'active', owner: 'blue-1', crew: ['blue-1'], ledger: { slots: { chest: { state: 'installed', uid: chest.uid }, furnace: { state: 'installed', uid: furnace.uid } } } });
      s.registerBase('blue', { x: 0, y: FLAT, z: 0, chestUid: chest.uid, furnaceUid: furnace.uid, siteId: 'site-fixture' });
      const siteActive = s.armament.baseStatus(g);
      c.sites.get('site-fixture').status = 'complete';
      const siteDone = s.armament.baseStatus(g);
      c.sites.delete('site-fixture');
      check('A2 a construction-site base requires the real site to be complete (in-progress site blocks armament; completed site passes); sandbox bases without a site are accepted',
        siteActive.ok === false && siteActive.reason === 'site_in_progress' && siteDone.ok === true,
        { siteActive, siteDone });
      // A3: sandbox/registered base (no site): armament runs before any scouting.
      s.registerBase('blue', { x: 0, y: FLAT, z: 0, chestUid: chest.uid, furnaceUid: furnace.uid });
      let armComplete = false, armSteps = 0;
      for (let i = 0; i < 500 && !armComplete; i++) { step(r); armSteps = i + 1; armComplete = s.snapshotTeam(g).armament.complete; }
      const tactics = r.agents.tactics;
      snap = s.snapshotTeam(g);
      const desc = s.describe('blue').text;
      const invOk = (rec) => count(rec, 'uzi') === 1 && count(rec, '9mm_bullets') === 4 && rec.player.tool === 'uzi';
      check('A3 once the base is complete the team arms everyone first: both members physically withdraw the real uzi + 4x9mm from the home chest, equip the uzi, and the chest is emptied (no minted items)',
        armComplete && armSteps < 500 && invOk(b1) && invOk(b2) && count(b1, 'rock') === 1 && count(b1, 'pickaxe') === 1 && countsAreEmpty(chest) &&
        s.groups.get('blue').history.some((h) => h.type === 'armament_created') && s.groups.get('blue').history.some((h) => h.type === 'armament_complete') &&
        s.groups.get('blue').history.some((h) => h.type === 'intent_set' && h.kind === 'armament'),
        { armSteps, b1: b1.inventory.filter(Boolean), b2: b2.inventory.filter(Boolean), chest: chestCounts(chest), history: s.groups.get('blue').history.map((h) => h.type).slice(0, 20) });
      const f1 = tactics.fighters.get('blue-1'), f2 = tactics.fighters.get('blue-2');
      check('A4 every armed member is registered with the ordinary TacticalRuntime as a team-squad fighter on attack order; /strategy status and events expose armament state',
        !!f1 && !!f2 && f1.weapon === 'uzi' && f2.weapon === 'uzi' && f1.squadId === 'blue' && f2.squadId === 'blue' && f1.order === 'attack' && f2.order === 'attack' &&
        r.agents.events.some((e) => e.type === 'armament:armed' && e.botId === 'blue-1' && e.weapon === 'uzi') &&
        r.agents.events.some((e) => e.type === 'armament:armed' && e.botId === 'blue-2') &&
        r.agents.events.some((e) => e.type === 'armament:fighter_registered' && e.botId === 'blue-1' && e.teamId === 'blue') &&
        snap.armament.complete === true && snap.armament.armed === 2 && snap.armament.total === 2 && snap.combat.fighters.length === 2 &&
        s.groups.get('blue').stats.armamentArms === 2 &&
        /Armament: 2\/2 armed \(complete\)/.test(desc) && /Combat: 2 registered fighter\(s\)/.test(desc),
        { f1, f2, arm: snap.armament, combat: snap.combat, desc: desc.slice(0, 600) });
      // A5: the armed state is durable and the team stays armed while idle.
      for (let i = 0; i < 40; i++) step(r);
      snap = s.snapshotTeam(g);
      const f1b = tactics.fighters.get('blue-1'), f2b = tactics.fighters.get('blue-2');
      check('A5 the team stays armed and registered after idle ticks (no drift, no duplicate gear): inventory, chest and fighter orders are unchanged',
        snap.armament.complete === true && snap.armament.armed === 2 && invOk(b1) && invOk(b2) && countsAreEmpty(chest) && !!f1b && !!f2b && f1b.order === 'attack' && f2b.order === 'attack' &&
        c2u(chest) === 0,
        { arm: snap.armament, b1: b1.inventory.filter(Boolean), f1: f1b && { order: f1b.order, status: f1b.status } });
    }

    // =====================================================================
    // B. Real production path: missing guns are crafted by the armament
    //    BaseManager ledger from real chest ingredients, then withdrawn.
    // =====================================================================
    {
      const r = mk('btc_arm_produce'); r.enableTactics({ aimErrorDeg: 0, reactionMs: 0 });
      const chest = addDeployable(r, 'chest-blue-home', 'blue-1', 'chest', 1.8, 0);
      const furnace = addDeployable(r, 'furnace-blue-home', 'blue-1', 'furnace', -1.8, 0);
      const b1 = spawnBot(r, 'blue-1', 'blue', 0.9, 0.4, 'rock', [{ id: 'rock', count: 1 }]);
      const b2 = spawnBot(r, 'blue-2', 'blue', 2.2, 0.4, 'rock', [{ id: 'rock', count: 1 }]);
      // 2 uzi = 400 metal + 20 HQM; 8 x 9mm = 2 batches = 10 gunpowder + 20 metal.
      fillChest(chest, [['metal', 440], ['high_quality_metal', 20], ['gunpowder', 10]]);
      const s = r.agents.strategy;
      s.registerBase('blue', { x: 0, y: FLAT, z: 0, chestUid: chest.uid, furnaceUid: furnace.uid });
      s.enableGroup('blue', true);
      const billKinds = new Set();
      let sawQueued = false, sawCraftJob = false, done = false, steps = 0;
      let firstUziTick = -1, armedAtFirstUzi = -1, sawOneUzi = false, sawFourAmmo = false, sawUziBillFirst = null;
      for (let i = 0; i < 1600 && !done; i++) {
        step(r); steps = i + 1;
        const m = r.agents.baseManagers.get('strategy-armament-blue');
        if (m) {
          for (const b of m.bills.values()) billKinds.add(b.itemId);
          if ([...m.bills.values()].some((b) => b.status === 'queued')) sawQueued = true;
          if (sawUziBillFirst === null) {
            const added = [...m.bills.values()].map((b) => b.itemId);
            if (added.length) sawUziBillFirst = added[0] === 'uzi';
          }
        }
        if (r.agents.jobs.list().some((j) => j.planId === 'strategy-armament-blue' && j.type === 'craft_bill' && ['running', 'done'].includes(j.status))) sawCraftJob = true;
        const cc = chestCounts(chest);
        const snapNow = s.snapshotTeam(s.groups.get('blue'));
        if (firstUziTick < 0 && (cc.uzi || 0) >= 1) { firstUziTick = i; armedAtFirstUzi = snapNow.armament.armed; }
        if (!snapNow.armament.complete) {
          if ((cc.uzi || 0) === 1) sawOneUzi = true;
          if ((cc['9mm_bullets'] || 0) === 4) sawFourAmmo = true;
        }
        done = snapNow.armament.complete;
      }
      const chestLeft = chestCounts(chest);
      const g = s.groups.get('blue');
      check('B1 with no guns in stock but real ingredients in the chest, the dedicated strategy-armament BaseManager queues and runs real incremental craft bills for only uzi + 9mm_bullets (no C4/gunpowder chunks, no raid armory): uzi bills are queued before ammo and one uzi / one 4-round batch is produced per bill',
        billKinds.has('uzi') && billKinds.has('9mm_bullets') && billKinds.size === 2 && sawUziBillFirst === true && sawQueued && sawCraftJob && r.agents.events.some((e) => e.type === 'manager:bill_added' && e.manager === 'strategy-armament-blue') &&
        !r.agents.baseManagers.get('strategy-armory-blue') && g.history.some((h) => h.type === 'armament_created' && h.managerId === 'strategy-armament-blue'),
        { billKinds: [...billKinds], sawUziBillFirst, sawQueued, sawCraftJob, steps, managers: [...r.agents.baseManagers.keys()] });
      check('B2 the first crafted uzi is deposited and available while teammates are still unarmed: stock is produced incrementally (chest passes through 1 uzi and a 4-round ammo chunk before armament completes), not held until all four pieces exist',
        firstUziTick >= 0 && armedAtFirstUzi < 2 && sawOneUzi && sawFourAmmo,
        { firstUziTick, armedAtFirstUzi, sawOneUzi, sawFourAmmo });
      check('B3 the crafted real items are deposited in the chest, then physically withdrawn and equipped: both members hold uzi + 4x9mm; the ingredients were consumed (metal 420, HQM 20, gunpowder 10) and no uzi/ammo remains in the chest',
        done && steps < 1600 && count(b1, 'uzi') === 1 && count(b2, 'uzi') === 1 && count(b1, '9mm_bullets') === 4 && count(b2, '9mm_bullets') === 4 &&
        b1.player.tool === 'uzi' && b2.player.tool === 'uzi' && chestLeft.metal === 20 && !chestLeft.high_quality_metal && !chestLeft.gunpowder && !chestLeft.uzi && !chestLeft['9mm_bullets'] &&
        r.agents.events.some((e) => e.type === 'armament:armed' && e.botId === 'blue-1' && e.weapon === 'uzi'),
        { done, steps, chestLeft, b1: b1.inventory.filter(Boolean), b2: b2.inventory.filter(Boolean),
          arm: { stalled: g.armament && g.armament.stalled, reason: g.armament && g.armament.stallReason, ready: g.armament && g.armament.ready, gap: g.armament && g.armament.lastGap },
          bills: (() => { const m = r.agents.baseManagers.get('strategy-armament-blue'); return m ? [...m.bills.values()].map((b) => b.id + ':' + b.itemId + 'x' + b.count + ':' + b.status + ':' + (b.gap || '')) : null; })(),
          jobs: r.agents.jobs.list().filter((j) => j.planId === 'strategy-armament-blue').map((j) => j.type + ':' + j.status + ':' + (j.reason || '') + '@' + (j.assignee || '')),
          workers: [...r.agents.worker.parked.keys()].map((k) => 'parked:' + k) });
    }

    // =====================================================================
    // C1. Authoritative world obstruction for bot gunfire: walls, closed
    //     doors, terrain block bot shots; open doors / clear ground do not;
    //     human fire keeps its original client-reported behaviour.
    // =====================================================================
    {
      const r = mk('btc_gun_obstruction'); r.messages = []; r.broadcast = (m) => { if (m && m.t === 'gun:fire') r.messages.push(m); };
      const shooter = spawnBot(r, 'blue-1', 'blue', 0, 0, 'uzi', [{ id: 'uzi', count: 1 }, { id: '9mm_bullets', count: 8 }]);
      const enemy = spawnBot(r, 'red-1', 'red', 10, 0, 'rock', [{ id: 'rock', count: 1 }]);
      const eye = [shooter.player.x, shooter.player.y + config.ARROW_EYE_HEIGHT, shooter.player.z];
      const wall = addWall(r, 'wall-test', 'blue-1', 5, 0, Math.PI / 2, FLAT, FLAT + 3);
      const obsWall = combat.gunWorldObstruction(r, eye, [1, 0, 0], 180);
      const shot1 = r.botFireGun('blue-1', { weapon: 'uzi', targetId: 'red-1' });
      const msg1 = r.messages[r.messages.length - 1];
      check('C1 a real wall piece between two bots blocks the authoritative bot shot: the round stops at the wall (blockedAt/maxRange at the wall face, worldHit true, tracer end on the wall), the enemy behind it takes no damage and no combat:hit is recorded',
        Math.abs(obsWall - 4.875) < 0.02 && shot1.accepted === true && shot1.hit === false && enemy.player.health === 100 &&
        msg1 && msg1.worldHit === true && Number.isFinite(msg1.blockedAt) && Math.abs(msg1.blockedAt - obsWall) < 0.02 && Math.abs(msg1.maxRange - obsWall) < 0.02 && msg1.hit === false &&
        msg1.end[0] > 4.7 && msg1.end[0] < 5.0 && !r.agents.events.some((e) => e.type === 'combat:hit'),
        { obsWall, shot1, msg1, health: enemy.player.health, events: r.agents.events.filter((e) => e.type === 'combat:hit') });
      // Remove the wall: the same shot now hits for real uzi body damage.
      r.world.builds.delete('wall-test'); fake += 250;
      const shot2 = r.botFireGun('blue-1', { weapon: 'uzi', targetId: 'red-1' });
      const hit2 = r.agents.events.find((e) => e.type === 'combat:hit' && e.target === 'red-1');
      check('C1b removing the wall lets the same bot shot hit the enemy through the ordinary authoritative gun path (uzi body damage 14, combat:hit attributed to attacker/teams)',
        shot2.accepted === true && shot2.hit === true && shot2.target === 'red-1' && enemy.player.health === 86 && enemy.player.lastHitBy === 'blue-1' &&
        hit2 && hit2.attacker === 'blue-1' && hit2.attackerTeam === 'blue' && hit2.targetTeam === 'red' && hit2.killed === false && hit2.damage === 14,
        { shot2, health: enemy.player.health, hit2 });
      // Closed door blocks; opening the real leaf lets the round through.
      const door = addDoor(r, 'door-test', 'red-1', 5, 0, FLAT, false);
      fake += 250;
      const obsDoor = combat.gunWorldObstruction(r, eye, [1, 0, 0], 180);
      const shot3 = r.botFireGun('blue-1', { weapon: 'uzi', targetId: 'red-1' });
      const healthAfterClosedDoor = enemy.player.health;
      door.data.open = true; fake += 250;
      const shot4 = r.botFireGun('blue-1', { weapon: 'uzi', targetId: 'red-1' });
      check('C1c a closed real door leaf blocks bot gunfire (no damage), and opening that same door lets the next round hit: obstruction follows the live open state, not a static wall list',
        Number.isFinite(obsDoor) && Math.abs(obsDoor - 4.88) < 0.08 && shot3.accepted === true && shot3.hit === false && healthAfterClosedDoor === 86 && shot4.accepted === true && shot4.hit === true && enemy.player.health === 72,
        { obsDoor, shot3, shot4, health: enemy.player.health });
      // Humans keep the original client-reported obstruction rule: a human shot
      // without blockedAt still travels the line and hits, exactly as before.
      addWall(r, 'wall-test', 'blue-1', 5, 0, Math.PI / 2, FLAT, FLAT + 3);
      shooter.player.x = 0; shooter.player.z = 3;
      const human = addClient(r);
      human.player.x = 0; human.player.y = FLAT; human.player.z = 0; human.player.ready = true; human.player.alive = true; human.player.health = 100; human.player.teamId = 'blue'; human.player.tool = 'uzi';
      r.agents.aimGunAt(human.player, enemy.player, 'body');
      const humanShot = r.fireGunFor(human, { weapon: 'uzi', seq: 1 });
      // ...while a bot at the same spot is blocked by the same wall.
      shooter.player.x = 0; shooter.player.z = 0; fake += 250;
      const shot5 = r.botFireGun('blue-1', { weapon: 'uzi', targetId: 'red-1' });
      check('C1d human gunfire keeps its original semantics: a human shot with no client blockedAt still passes the line and hits the enemy behind the wall (health 72->58), while the bot firing from the same spot is stopped by that wall',
        humanShot.accepted === true && humanShot.hit === true && humanShot.target === 'red-1' && enemy.player.health === 58 && shot5.accepted === true && shot5.hit === false && enemy.player.health === 58,
        { humanShot, shot5, health: enemy.player.health });
      // Terrain height also stops bot rounds.
      r.world.builds.delete('wall-test');
      const origHeight = r.worldView.heightAt;
      r.worldView.heightAt = (x, z) => (x > 4 && x < 6 ? FLAT + 3 : FLAT);
      fake += 250;
      const obsTerrain = combat.gunWorldObstruction(r, eye, [1, 0, 0], 180);
      const shot6 = r.botFireGun('blue-1', { weapon: 'uzi', targetId: 'red-1' });
      const msg6 = r.messages[r.messages.length - 1];
      r.worldView.heightAt = origHeight;
      check('C1e a real terrain rise between shooter and target stops the bot round at the slope (blockedAt between 3.5 and 5 m, worldHit true, no damage)',
        Number.isFinite(obsTerrain) && obsTerrain > 3.5 && obsTerrain < 5.05 && shot6.accepted === true && shot6.hit === false && enemy.player.health === 58 &&
        msg6 && msg6.worldHit === true && Math.abs(msg6.blockedAt - obsTerrain) < 0.05,
        { obsTerrain, shot6, msg6, health: enemy.player.health });
      // Clear line: no obstruction, real hit.
      fake += 250;
      const obsClear = combat.gunWorldObstruction(r, eye, [1, 0, 0], 180);
      const shot7 = r.botFireGun('blue-1', { weapon: 'uzi', targetId: 'red-1' });
      check('C1f with the wall gone, terrain flat and the door open the obstruction trace reports a clear shot (Infinity) and the next real bot shot hits for 14',
        obsClear === Infinity && shot7.accepted === true && shot7.hit === true && enemy.player.health === 44,
        { obsClear, shot7, health: enemy.player.health });
    }

    // =====================================================================
    // C2. Whole loop: post-base armament -> ordinary gather task -> armed
    //     non-raider spots a hostile team bot, interrupts its task, shoots
    //     with real ammo/gunfire, is shot in return, kills the enemy, loots
    //     the real death drops, then resumes and finishes the SAME task.
    // =====================================================================
    {
      const r = mk('btc_fight_loot_resume', { resources: [{ id: 'stone-901', type: 'stone', x: -6, y: FLAT, z: 2, radius: 0.66, scale: 1 }] });
      r.messages = []; const bcast = r.broadcast; r.broadcast = (m) => { if (m && m.t === 'player:hit') r.messages.push(m); };
      r.enableTactics({ aimErrorDeg: 0, reactionMs: 0, sightRange: 12, forgetMs: 900 });
      const tactics = r.agents.tactics;
      const chest = addDeployable(r, 'chest-home', 'blue-1', 'chest', 1.6, 0);
      const furnace = addDeployable(r, 'furnace-home', 'blue-1', 'furnace', -1.6, 0);
      fillChest(chest, [['uzi', 2], ['9mm_bullets', 8]]);
      const b1 = spawnBot(r, 'blue-1', 'blue', 0.9, 0.4, 'rock', [{ id: 'rock', count: 1 }, { id: 'pickaxe', count: 1 }]);
      const b2 = spawnBot(r, 'blue-2', 'blue', 2.1, 0.4, 'rock', [{ id: 'rock', count: 1 }]);
      const s = r.agents.strategy;
      s.registerBase('blue', { x: 0, y: FLAT, z: 0, chestUid: chest.uid, furnaceUid: furnace.uid });
      s.enableGroup('blue', true);
      const g = s.groups.get('blue');
      let armed = false, armSteps = 0;
      for (let i = 0; i < 600 && !armed; i++) { step(r); armSteps = i + 1; armed = s.snapshotTeam(g).armament.complete; }
      check('C2a the blue team arms both members from its real chest and registers both as team fighters before any fight happens',
        armed && count(b1, 'uzi') === 1 && count(b2, 'uzi') === 1 && count(b1, '9mm_bullets') === 4 && count(b2, '9mm_bullets') === 4 && tactics.fighters.has('blue-1') && tactics.fighters.has('blue-2') && tactics.get('blue-1').order === 'attack',
        { armed, armSteps, b1: b1.inventory.filter(Boolean), b2: b2.inventory.filter(Boolean) });
      // Ordinary work: a real WorkerRunner gather run on a real stone node.
      const work = r.botRunScript('blue-1', { name: 'Quarry stone run', speed: 2.8, steps: [{ type: 'equip', tool: 'pickaxe' }, { type: 'gather', resourceId: 'stone-901', hits: 30 }] });
      let gathering = false, gatherSteps = 0;
      for (let i = 0; i < 300 && !gathering; i++) {
        step(r); gatherSteps = i + 1;
        const node = r.world.resources.get('stone-901');
        gathering = !!(node && (node.hitsTaken || 0) >= 1 && b1.player.tool === 'pickaxe' && r.botTask('blue-1') && r.botTask('blue-1').stepIndex === 1);
      }
      const workBefore = r.botTask('blue-1');
      const hitsBefore = r.world.resources.get('stone-901').hitsTaken;
      check('C2b the armed non-raider really starts an ordinary gather task: pickaxe equipped, stone node hit, the same WorkerRunner run is on its gather step (not a raid or tactical order)',
        work.ok && gathering && workBefore && workBefore.id === work.runId && workBefore.status === 'running' && workBefore.stepIndex === 1 && workBefore.steps[1].type === 'gather' && count(b1, 'stone') > 0,
        { work, gathering, gatherSteps, task: workBefore && { id: workBefore.id, stepIndex: workBefore.stepIndex, status: workBefore.status }, stone: count(b1, 'stone') });
      // A hostile bot comes into view; it carries a real rifle + loot in its pack.
      const red = spawnBot(r, 'red-1', 'red', -6, 11, 'rock', [{ id: 'rock', count: 1 }, { id: 'rifle', count: 1 }, { id: 'rifle_bullets', count: 12 }, { id: 'metal', count: 5 }, { id: 'berries', count: 3 }]);
      // 50 hp: the first uzi hit leaves 36 (> retreatHealth 35), so the enemy
      // really returns fire before it gets hurt enough to retreat (22 hp).
      red.player.health = 50;
      const fEv = {};
      let killedAt = -1, b1HealthAfterKill = null;
      for (let i = 0; i < 180 && killedAt < 0; i++) {
        step(r);
        collect(fEv, r);
        if (!r.world.players.has('red-1')) { killedAt = i; b1HealthAfterKill = b1.player.health; }
      }
      const killEvt = (fEv['combat:bot_killed'] || []).find((e) => e.victim === 'red-1');
      const dropsAfterKill = [...r.world.drops.values()].filter((d) => d.owner === 'red-1').map((d) => d.id + ':' + d.count).sort();
      const f1Kill = tactics.get('blue-1');
      const defOrder = (fEv['tactic:defense_order'] || []).find((e) => e.botId === 'blue-1' && e.threatId === 'red-1');
      const workerInt = (fEv['tactic:worker_interrupted'] || []).find((e) => e.botId === 'blue-1' && e.threatId === 'red-1');
      const swap = (fEv['tactic:combat_equip'] || []).find((e) => e.botId === 'blue-1');
      const redHitByBlue = (fEv['combat:hit'] || []).filter((e) => e.attacker === 'blue-1' && e.target === 'red-1');
      check('C2c the armed gatherer auto-engages the visible hostile-team bot without any raid order: its running WorkerRunner task is interrupted, it swaps the pickaxe for its carried uzi and fires real authoritative rounds (4 hits, 14 dmg body) that kill the 50-hp enemy',
        killedAt >= 0 && !!killEvt && killEvt.attacker === 'blue-1' && killEvt.victimTeam === 'red' && killEvt.attackerTeam === 'blue' && Array.isArray(killEvt.dropUids) && killEvt.dropUids.length === 5 &&
        !!defOrder && !!workerInt && !!swap && swap.weapon === 'uzi' && swap.replaced === 'pickaxe' && redHitByBlue.length === 4 && redHitByBlue[0].damage === 14 && redHitByBlue[1].damage === 14 && redHitByBlue[3].killed === true &&
        !!f1Kill && f1Kill.shots === 4 && f1Kill.hits === 4 && !r.agents.get('red-1') && dropsAfterKill.join(',') === 'berries:3,metal:5,rifle:1,rifle_bullets:12,rock:1',
        { killedAt, killEvt, defOrder, workerInt, swap, hits: redHitByBlue, f1Kill: f1Kill && { shots: f1Kill.shots, hits: f1Kill.hits, magazine: f1Kill.magazine }, dropsAfterKill });
      const damagedEvt = (fEv['tactic:damaged'] || []).find((e) => e.botId === 'blue-1' && e.attacker === 'red-1');
      const autoArmEvt = (fEv['defense:auto_armed'] || []).find((e) => e.botId === 'red-1');
      check('C2d the enemy is a real shootable actor in return: the hit makes it auto-arm with its carried rifle and fire back, really damaging the gatherer (blue-1 health < 100) through the same gun path',
        !!damagedEvt && !!autoArmEvt && autoArmEvt.weapon === 'rifle' && b1HealthAfterKill !== null && b1HealthAfterKill < 100 && b1HealthAfterKill === 80 && r.messages.some((m) => m.t === 'player:hit' && m.attacker === 'red-1' && m.target === 'blue-1' && m.health === 80),
        { damagedEvt, autoArmEvt, b1HealthAfterKill, hits: r.messages.filter((m) => m.t === 'player:hit').map((m) => m.attacker + '>' + m.target + ':' + m.health) });
      // Let the post-kill looting and the resumed task play out.
      const lEv = {};
      let sawWorkRunning = false, sawWorkDone = false, workTaskAfter = null, lootSteps = 0;
      for (let i = 0; i < 900; i++) {
        step(r); lootSteps = i + 1;
        collect(lEv, r);
        const t = r.botTask('blue-1');
        if (t && t.id === work.runId && t.status === 'running' && b1.player.tool === 'pickaxe') sawWorkRunning = true;
        if (t && t.id === work.runId && t.status === 'done') { sawWorkDone = true; workTaskAfter = t; break; }
      }
      const assigned = (lEv['loot:assigned'] || []).find((e) => e.victimId === 'red-1');
      const picked = (lEv['loot:picked'] || []).find((e) => e.victimId === 'red-1');
      const partial = (lEv['loot:partial'] || []).find((e) => e.victimId === 'red-1');
      const complete = (lEv['loot:complete'] || []).find((e) => e.victimId === 'red-1' && e.picked && e.picked.length === 5);
      const lootResume = (lEv['loot:resume'] || []).find((e) => e.killId && assigned && e.killId === assigned.killId);
      const toolRestored = (lEv['tactic:tool_restored'] || []).find((e) => e.botId === 'blue-1');
      const workerResumed = (lEv['tactic:worker_resumed'] || []).find((e) => e.botId === 'blue-1');
      const dropsLeft = [...r.world.drops.keys()];
      const inv1 = b1.inventory.filter(Boolean);
      check('C2e after the kill the killer is sent back to the REAL death drops: a priority loot run is started on the interrupted task (priorRunId = the gather run) and physically picks up all 5 dropped stacks (rifle 1, rifle_bullets 12, metal 5, berries 3, rock 1); no drop is teleported or left behind',
        !!assigned && assigned.botId === 'blue-1' && assigned.teamId === 'blue' && assigned.mode === 'priority' && assigned.priorRunId === work.runId && assigned.planned.length === 5 &&
        !!picked && picked.botId === 'blue-1' && picked.items.length === 5 && picked.count === 22 && !!complete && complete.runStatus === 'done' && !partial &&
        dropsLeft.length === 0 && count(b1, 'rifle') === 1 && count(b1, 'rifle_bullets') === 12 && count(b1, 'metal') === 5 && count(b1, 'berries') === 3 && count(b1, 'rock') === 2 &&
        lEv['worker:priority_finished'] && lEv['worker:priority_finished'].some((e) => e.botId === 'blue-1' && e.status === 'done' && e.restoredRunId === work.runId),
        { assigned, picked, complete, partial, dropsLeft, inv1, priority: (lEv['worker:priority_finished'] || []).slice(-2) });
      check('C2f the real tool is restored BEFORE the parked original run resumes: loot:resume records the restored interrupted task, TacticalRuntime resumes the SAME WorkerRunner run at its paused gather step, and the bot really finishes that gather task (more stone hits, real stone gained)',
        !!toolRestored && toolRestored.tool === 'pickaxe' && !!lootResume && lootResume.restored === true && lootResume.resumedBy === 'tactics' && lootResume.resumed === true && !!workerResumed &&
        sawWorkRunning && sawWorkDone && !!workTaskAfter && workTaskAfter.id === work.runId && workTaskAfter.steps[1].type === 'gather' && workTaskAfter.steps[1].status === 'done' &&
        b1.player.tool === 'pickaxe' && r.world.resources.get('stone-901').hitsTaken > hitsBefore && count(b1, 'stone') > 0 && workTaskAfter.steps[1].result && workTaskAfter.steps[1].result.gained && workTaskAfter.steps[1].result.gained.stone > 0,
        { toolRestored, lootResume, workerResumed, sawWorkRunning, sawWorkDone, task: workTaskAfter && { id: workTaskAfter.id, status: workTaskAfter.status, steps: workTaskAfter.steps.map((s) => s.type + ':' + s.status) }, hits: [hitsBefore, r.world.resources.get('stone-901').hitsTaken], stone: count(b1, 'stone'), tool: b1.player.tool, lootSteps });
      const snap = s.snapshotTeam(g), f1After = tactics.get('blue-1'), f2After = tactics.get('blue-2');
      check('C2g the team stays armed after the fight and loot: armament remains complete 2/2, both members still carry their uzi + matching ammo, both remain registered attack-order team fighters, and kills/loot are counted in status',
        snap.armament.complete === true && snap.armament.armed === 2 && snap.armament.total === 2 && count(b1, 'uzi') === 1 && count(b1, '9mm_bullets') === 4 && count(b2, 'uzi') === 1 && count(b2, '9mm_bullets') === 4 &&
        !!f1After && !!f2After && f1After.order === 'attack' && f2After.order === 'attack' && f1After.pausedWorker === false && f2After.pausedWorker === false &&
        snap.combat.kills === 1 && g.stats.kills === 1 && snap.combat.lootPickups === 5 && snap.combat.lootItems === 22 && snap.combat.loot.stats.kills === 1 && snap.combat.fighters.length === 2 &&
        /Armament: 2\/2 armed \(complete\)/.test(s.describe('blue').text) && /Combat: 2 registered fighter\(s\), 1 kill\(s\), 5 loot stack\(s\) \/ 22 item\(s\) looted/.test(s.describe('blue').text),
        { arm: snap.armament, combat: { kills: snap.combat.kills, pickups: snap.combat.lootPickups, items: snap.combat.lootItems, loot: snap.combat.loot.stats }, f1: f1After && { order: f1After.order, status: f1After.status, pausedWorker: f1After.pausedWorker }, desc: s.describe('blue').text.slice(0, 800) });
    }

    // =====================================================================
    // C3. Inventory full / partial looting: only the stacks that physically
    //     fit are picked up; the rest stay on the ground and are reported.
    // =====================================================================
    {
      const r = mk('btc_loot_partial'); r.enableTactics({ aimErrorDeg: 0, reactionMs: 0, sightRange: 12, forgetMs: 900 });
      const chest = addDeployable(r, 'chest-home', 'blue-1', 'chest', 1.6, 0);
      const furnace = addDeployable(r, 'furnace-home', 'blue-1', 'furnace', -1.6, 0);
      fillChest(chest, [['uzi', 2], ['9mm_bullets', 8]]);
      const b1 = spawnBot(r, 'blue-1', 'blue', 0.9, 0.4, 'rock', [{ id: 'rock', count: 1 }]);
      const b2 = spawnBot(r, 'blue-2', 'blue', 12, 12, 'rock', [{ id: 'rock', count: 1 }]);
      const s = r.agents.strategy;
      s.registerBase('blue', { x: 0, y: FLAT, z: 0, chestUid: chest.uid, furnaceUid: furnace.uid });
      s.enableGroup('blue', true);
      const g = s.groups.get('blue');
      let armed = false;
      for (let i = 0; i < 800 && !armed; i++) { step(r); armed = s.snapshotTeam(g).armament.complete; }
      // Fill every free backpack slot with a non-stackable item: only the
      // partial 9mm stack (128 stack cap) can absorb more rounds now.
      let filled = 0;
      for (let i = 0; i < b1.inventory.length; i++) if (!b1.inventory[i]) { b1.inventory[i] = { id: 'uzi', count: 1 }; filled++; }
      const invFullBefore = b1.inventory.filter(Boolean).length;
      const red = spawnBot(r, 'red-1', 'red', -6, 4, 'rock', [{ id: 'rock', count: 1 }, { id: 'berries', count: 3 }, { id: 'metal', count: 5 }, { id: '9mm_bullets', count: 4 }]);
      red.player.health = 12;
      const ev = {};
      let killed = false, lootDone = false;
      for (let i = 0; i < 400; i++) {
        step(r); collect(ev, r);
        if (!r.world.players.has('red-1')) killed = true;
        if ((ev['loot:complete'] || []).some((e) => e.victimId === 'red-1')) { lootDone = true; break; }
      }
      for (let i = 0; i < 10; i++) { step(r); collect(ev, r); }
      const assigned = (ev['loot:assigned'] || []).find((e) => e.victimId === 'red-1');
      const skipped = (ev['loot:skipped'] || []).filter((e) => e.victimId !== undefined || true).filter((e) => e.killId && assigned && e.killId === assigned.killId).sort((a, b) => a.itemId.localeCompare(b.itemId));
      const partial = (ev['loot:partial'] || []).find((e) => e.victimId === 'red-1');
      const complete = (ev['loot:complete'] || []).find((e) => e.victimId === 'red-1');
      const killEvt = (ev['combat:bot_killed'] || []).find((e) => e.victim === 'red-1');
      const leftDrops = [...r.world.drops.values()].map((d) => d.id + ':' + d.count).sort();
      const killRec = s.snapshotTeam(g).combat.loot.kills.find((k) => k.victimId === 'red-1');
      check('C3a with a full backpack the killer still loots what physically fits: only the 4 dropped 9mm rounds (merged into the existing 9mm stack) are picked up; the rock, metal and berries stacks stay on the ground as real drops',
        armed && killed && !!killEvt && lootDone && !!assigned && assigned.botId === 'blue-1' && assigned.planned.length === 1 && assigned.planned[0].itemId === '9mm_bullets' && assigned.planned[0].count === 4 &&
        skipped.length === 3 && skipped.every((x) => x.reason === 'inventory_full') && skipped.map((x) => x.itemId).sort().join(',') === 'berries,metal,rock' &&
        count(b1, '9mm_bullets') === 8 && count(b1, 'metal') === 0 && count(b1, 'berries') === 0 && leftDrops.join(',') === 'berries:3,metal:5,rock:1' &&
        !!partial && partial.leftover && partial.leftover.length === 3 && !!complete && complete.picked.length === 1 && complete.runStatus === 'done',
        { armed, killed, assigned, skipped, partial, complete, leftDrops, inv: b1.inventory.filter(Boolean).slice(0, 8), invFullBefore, filled });
      check('C3b the partial loot is reported in status/events without pretending the kill was fully stripped: kill record is partial with 1 picked, loot:partial lists the 3 leftover drops, and the looter has no phantom items',
        !!killRec && killRec.status === 'partial' && killRec.picked === 1 && s.snapshotTeam(g).combat.loot.stats.partial >= 1 && s.snapshotTeam(g).combat.loot.stats.pickups === 1 && s.snapshotTeam(g).combat.loot.stats.items === 4 &&
        r.world.drops.size === 3 && s.snapshotTeam(g).combat.loot.stats.failed === 0,
        { killRec, loot: s.snapshotTeam(g).combat.loot.stats, drops: leftDrops });
    }

    // =====================================================================
    // D. Unavailable ingredients: the armament goal stalls visibly instead
    //    of deadlocking the group; later stock revives it, pre-empts the
    //    automatic scout trip and arms the team first.
    // =====================================================================
    {
      const r = mk('btc_arm_stall'); r.enableTactics({ aimErrorDeg: 0, reactionMs: 0 });
      const chest = addDeployable(r, 'chest-home', 'blue-1', 'chest', 1.6, 0);
      const furnace = addDeployable(r, 'furnace-home', 'blue-1', 'furnace', -1.6, 0);
      fillChest(chest, []);
      const b1 = spawnBot(r, 'blue-1', 'blue', 0.9, 0.4, 'rock', [{ id: 'rock', count: 1 }]);
      const b2 = spawnBot(r, 'blue-2', 'blue', 2.1, 0.4, 'rock', [{ id: 'rock', count: 1 }]);
      const s = r.agents.strategy;
      s.registerBase('blue', { x: 0, y: FLAT, z: 0, chestUid: chest.uid, furnaceUid: furnace.uid });
      s.enableGroup('blue', true);
      const g = s.groups.get('blue');
      let stalledSeen = null, stalledAt = -1;
      for (let i = 0; i < 50; i++) { step(r); if (!stalledSeen && g.armament && g.armament.stalled) { stalledSeen = i; stalledAt = s.snapshotTeam(g); } }
      const ev = {}; collect(ev, r);
      const descStalled = s.describe('blue').text;
      check('D1 an empty chest with no sources and no ingredients does not deadlock the group: armament stalls visibly after the no-progress grace (0/2 armed, bills blocked raw_materials_needed, no arm scripts), the intent ends as stalled and the group may decide to scout',
        stalledSeen !== null && stalledAt.armament.tracked === true && stalledAt.armament.complete === false && stalledAt.armament.stalled === true && stalledAt.armament.armed === 0 && stalledAt.armament.total === 2 &&
        stalledAt.armament.stallReason === 'raw_materials_needed' && stalledAt.armament.baseComplete === true && stalledAt.armament.bills.length === 2 && stalledAt.armament.bills.every((b) => b.status === 'blocked' && b.gap === 'raw_materials_needed') &&
        g.history.some((h) => h.type === 'armament_stalled' && h.reason === 'raw_materials_needed') && g.history.some((h) => h.type === 'intent_stalled' && h.kind === 'armament') &&
        count(b1, 'uzi') === 0 && count(b2, 'uzi') === 0 && r.agents.tactics.fighters.size === 0 &&
        /Armament: 0\/2 armed \(stalled: raw_materials_needed\)/.test(descStalled),
        { stalledSeen, arm: stalledAt && stalledAt.armament, desc: descStalled.slice(0, 500), history: g.history.map((h) => h.type + (h.reason ? ':' + h.reason : '')).slice(-10) });
      // Deliver the real stock later: the armament goal must revive, pre-empt
      // the automatic scouting/prepare intent and arm both members first.
      fillChest(chest, [['uzi', 2], ['9mm_bullets', 8]]);
      let revived = false, reviveSteps = 0;
      for (let i = 0; i < 600 && !revived; i++) { step(r); reviveSteps = i + 1; revived = s.snapshotTeam(g).armament.complete; }
      collect(ev, r);
      const revivedSnap = s.snapshotTeam(g);
      check('D2 when real stock finally arrives the stalled goal revives, pre-empts the automatic scouting intent/trip, and finishes arming both members from the chest before anything else; the fighters are registered',
        revived && reviveSteps < 600 && revivedSnap.armament.complete === true && revivedSnap.armament.stalled === false && revivedSnap.armament.armed === 2 &&
        count(b1, 'uzi') === 1 && count(b2, 'uzi') === 1 && count(b1, '9mm_bullets') === 4 && count(b2, '9mm_bullets') === 4 && countsAreEmpty(chest) &&
        g.history.some((h) => h.type === 'armament_resumed') && g.history.some((h) => h.type === 'intent_cancelled' && h.detail && h.detail.reason === 'team_armament_priority') &&
        g.history.findIndex((h) => h.type === 'intent_cancelled' && h.detail && h.detail.reason === 'team_armament_priority') < g.history.findIndex((h) => h.type === 'armament_complete') &&
        r.agents.tactics.fighters.has('blue-1') && r.agents.tactics.fighters.has('blue-2'),
        { revived, reviveSteps, arm: revivedSnap.armament, history: g.history.map((h) => h.type + (h.reason ? ':' + h.reason : '')).slice(-12), intent: s._activeIntent(g), b1: b1.inventory.filter(Boolean), b2: b2.inventory.filter(Boolean) });
    }

    // =====================================================================
    // D3. Restart survival: an incomplete armament (one member armed, the
    //     other still unarmed, ledger stalled on missing stock) survives a
    //     full Room export -> fresh Room restore; once stock is delivered the
    //     restored group finishes arming the remaining member and registers
    //     both fighters again. No derived manager/pending state is restored.
    // =====================================================================
    {
      const r = mk('btc_arm_restart'); r.enableTactics({ aimErrorDeg: 0, reactionMs: 0 });
      const chest = addDeployable(r, 'chest-home', 'blue-1', 'chest', 1.6, 0);
      addDeployable(r, 'furnace-home', 'blue-1', 'furnace', -1.6, 0);
      fillChest(chest, [['uzi', 1], ['9mm_bullets', 4]]);
      const b1 = spawnBot(r, 'blue-1', 'blue', 0.9, 0.4, 'rock', [{ id: 'rock', count: 1 }]);
      const b2 = spawnBot(r, 'blue-2', 'blue', 2.1, 0.4, 'rock', [{ id: 'rock', count: 1 }]);
      const s = r.agents.strategy;
      s.registerBase('blue', { x: 0, y: FLAT, z: 0, chestUid: chest.uid, furnaceUid: 'furnace-home' });
      s.enableGroup('blue', true);
      const g = s.groups.get('blue');
      let partial = false;
      for (let i = 0; i < 200 && !partial; i++) {
        step(r);
        const a = g.armament;
        partial = !!a && a.armed === 1 && a.armed < 2 && a.stalled === true;
      }
      const saved = r.exportState();
      const r2 = mk('btc_arm_restart_restored'); r2.enableTactics({ aimErrorDeg: 0, reactionMs: 0 });
      r2.restoreState(saved);
      r2.enableWorldView({ heightAt: flat, resources: [], trees: [], hemp: [], berries: [] });
      r2.enableActivities();
      const s2 = r2.agents.strategy, g2 = s2.groups.get('blue');
      const c2 = r2.world.deployables.get('chest-home');
      const armedBefore = s2.snapshotTeam(g2).armament;
      const restoredB1 = r2.agents.get('blue-1'), restoredB2 = r2.agents.get('blue-2');
      check('D3a an incomplete armament survives a restart: the exported/restored group keeps armament state (1/2 armed, incomplete, stalled on raw_materials_needed), both bots keep their real inventories/tools, the base chest is still attributed to the team, and no derived fighter/ledger state was persisted',
        partial && g2 && g2.armament && armedBefore.armed === 1 && armedBefore.complete === false && armedBefore.stalled === true && armedBefore.stallReason === 'raw_materials_needed' &&
        !!restoredB1 && !!restoredB2 && count(restoredB1, 'uzi') === 1 && count(restoredB1, '9mm_bullets') === 4 && count(restoredB2, 'uzi') === 0 && r2.agents.tactics.fighters.size === 0 &&
        !r2.agents.baseManagers.get('strategy-armament-blue') && !!c2 && g2.base && g2.base.chestUid === 'chest-home',
        { partial, arm: armedBefore, b1: restoredB1 && restoredB1.inventory.filter(Boolean), b2: restoredB2 && restoredB2.inventory.filter(Boolean), fighters: r2.agents.tactics.fighters.size, base: g2 && g2.base });
      // Deliver the remaining real stock: the restored group recreates the
      // ledger, revives, arms blue-2 and registers both fighters.
      fillChest(c2, [['uzi', 2], ['9mm_bullets', 8]]);
      let done = false, steps = 0;
      for (let i = 0; i < 300 && !done; i++) { step(r2); steps = i + 1; done = s2.snapshotTeam(g2).armament.complete; }
      const snap2 = s2.snapshotTeam(g2);
      check('D3b after the restart the restored armament goal recreates its own ledger from live stock, revives and finishes the job: blue-2 withdraws a real uzi + 4x9mm and equips it, the chest keeps only the surplus, armament is complete 2/2 and both members are registered team fighters again',
        done && steps < 300 && snap2.armament.complete === true && snap2.armament.armed === 2 && snap2.armament.armed === 2 && snap2.armament.stalled === false &&
        count(r2.agents.get('blue-1'), 'uzi') === 1 && count(r2.agents.get('blue-1'), '9mm_bullets') === 4 && count(r2.agents.get('blue-2'), 'uzi') === 1 && count(r2.agents.get('blue-2'), '9mm_bullets') === 4 &&
        r2.agents.get('blue-2').player.tool === 'uzi' && chestCounts(c2).uzi === 1 && chestCounts(c2)['9mm_bullets'] === 4 &&
        r2.agents.tactics.fighters.has('blue-1') && r2.agents.tactics.fighters.has('blue-2') &&
        g2.history.some((h) => h.type === 'armament_complete') && /Armament: 2\/2 armed \(complete\)/.test(s2.describe('blue').text),
        { done, steps, arm: snap2.armament, chest: chestCounts(c2), b1: r2.agents.get('blue-1').inventory.filter(Boolean), b2: r2.agents.get('blue-2').inventory.filter(Boolean), history: g2.history.map((h) => h.type).slice(-10) });
    }
  } catch (e) {
    console.error(e && e.stack || e);
    check('UNCAUGHT ' + (e && e.message || e), false);
  }
  Date.now = realNow;
  const failed = checks.filter((x) => !x).length;
  console.log('\n' + (failed ? 'FAILED ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);

  function countsAreEmpty(chest) { const c = chestCounts(chest); return !c.uzi && !c['9mm_bullets']; }
  function c2u(chest) { return chestCounts(chest).uzi || 0; }
})();
