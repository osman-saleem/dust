'use strict';
// Slice E deterministic probe: group beliefs, real scouting trips, strategy
// decisions, real armory readiness, adaptive raids, home defence and durable
// group state. Run from the repository root: node dbg/slice_e_unit.js
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const baseBlueprints = require('../server/base-blueprints');
const commands = require('../server/commands');
const rules = require('../shared/game-rules');
const terrain = require('../shared/terrain-height');
const config = require('../server/config');

const FLAT = 5, flat = () => FLAT;
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 7000); } catch (e) { return String(detail); } })()));
}
const realNow = Date.now; let fake = realNow(); Date.now = () => fake;
let clientSeq = 0;
function step(r, ms = 100) { fake += ms; r.lastTick = fake - ms; r.tick(); }
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function mk(name) {
  const r = new Room(name); clearInterval(r.timer); r.broadcast = () => {};
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: [], trees: [], hemp: [], berries: [] });
  r.enableActivities();
  return r;
}
function spawn(r, id, teamId, x, z, y = FLAT, extra = {}) {
  r.spawnBot({ id, name: id, teamId, position: [x, y, z], loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }, { id: 'torch', count: 1 }] }, ...extra });
  return r.agents.get(id);
}
function placeBase(r, owner, x, z, seed, options = {}) {
  const blueprint = baseBlueprints.generateCompactBlueprint(seed);
  const made = baseBlueprints.materializeBlueprint(blueprint, { x, z, yaw: 0, baseY: 5.3, owner, installId: owner });
  for (const rec of made.builds) r.world.builds.set(rec.uid, rec);
  for (const d of made.deployables) r.world.deployables.set(d.uid, d);
  if (options.lockDoors) {
    for (const d of made.deployables) if (['door', 'metal_door', 'armored_door'].includes(d.type)) {
      d.data.lock = { locked: true, code: '4321', authorized: [owner], side: 1 };
    }
  }
  return {
    blueprint, made,
    chest: made.deployables.find((d) => d.type === 'chest' || d.type === 'small_chest'),
    furnace: made.deployables.find((d) => d.type === 'furnace'),
    door: made.deployables.find((d) => ['door', 'metal_door', 'armored_door'].includes(d.type)),
  };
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
  return chest.state.items;
}
function count(rec, id) { return rec.inventory.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0); }

(async () => {
  try {
    // E1: opt-in groups, LOS-only beliefs, real scouting trip, decision reason.
    {
      const r = mk('slice_e_beliefs');
      spawn(r, 'blue-1', 'blue', -6, -1.5, FLAT); spawn(r, 'blue-2', 'blue', 4, 4, FLAT);
      spawn(r, 'red-1', 'red', 11.5, -1.5, 5.3);
      const home = placeBase(r, 'blue-1', -20, 0, 'se-e1-blue');
      const target = placeBase(r, 'red-1', 10, 0, 'se-e1-red');
      fillChest(home.chest, []);
      fillChest(target.chest, [['metal', 20], ['high_quality_metal', 5]]);
      const s = r.agents.strategy;
      check('E1a strategy is opt-in: a room with bots has no strategy groups/actions until an operator enables a team',
        s.groups.size === 0 && r.agents.events.filter((e) => e.type === 'strategy:scout_started').length === 0);
      check('E1b /team reassigns a bot team through the operator command path and /strategy auto enables only that team',
        (() => {
          const c = addClient(r); c.operator = true; r.operators = new Set([c.id]);
          const t = commands.handleChatCommand(r, c, '/team blue-2 red', {});
          const a = commands.handleChatCommand(r, c, '/strategy auto blue on', {});
          return t.ok && r.agents.get('blue-2').player.teamId === 'red' && a.ok && s.groups.get('blue').enabled && !s.groups.get('red');
        })());
      // Put blue-2 back for the rest of this scenario.
      r.setBotTeam('blue-2', 'blue');
      s.enableGroup('blue', true);
      s.registerBase('blue', { x: -20, y: 5.3, z: 0, chestUid: home.chest.uid, furnaceUid: home.furnace && home.furnace.uid });
      spawn(r, 'red-watch', 'red', -3, -1.5, FLAT);
      for (let i = 0; i < 10; i++) step(r);
      const belief = s.groups.get('blue').beliefs.red;
      const base = belief && belief.bases[0];
      check('E1c group belief is built only from a member\'s real LOS: red base position, parts, door lock state and zero stale out-of-sight teams',
        !!base && Math.hypot(base.x - 10, base.z + 1.5) < 4 && base.parts.length >= 3 && base.doors.length === 1 && base.doors[0].locked === false && base.confidence > 0 && !s.groups.get('blue').beliefs.green,
        { base });
      const trip = s.requestScout('blue', 'red', 1);
      step(r);
      const st = s.trips.get('blue');
      const task = st ? r.botTask(st.botId) : null;
      check('E1d /strategy scout queues a real WorkerRunner goto trip through the shared mover (no teleport/fake sighting)',
        trip.ok && st && task && task.id === st.runId && task.status === 'running' && st.goal.x !== undefined && st.goal.z !== undefined,
        { trip, st, task });
      // The red defender sees the scout at close range: detection ends the trip
      // but the partial facts and timestamps survive.
      let detected = false;
      for (let i = 0; i < 400 && !detected; i++) { step(r); detected = s.groups.get('blue').stats.detections > 0; }
      check('E1e a real enemy LOS on the scout can detect the trip, records it, and partial beliefs remain consistent',
        detected && s.groups.get('blue').beliefs.red && s.groups.get('blue').beliefs.red.bases.length >= 1 && s.groups.get('blue').history.some((h) => h.type === 'scout_detected'),
        { detected, stats: s.groups.get('blue').stats, hist: s.groups.get('blue').history.slice(-5) });
    }

    // E2: automatic strategy + real armory readiness + open-door adaptive raid + physical loot.
    {
      const r = mk('slice_e_raid');
      spawn(r, 'blue-1', 'blue', -18.4, -1.5, 5.3); spawn(r, 'blue-2', 'blue', -17.6, -1.1, 5.3);
      spawn(r, 'red-1', 'red', 11.5, -1.5, 5.3);
      const home = placeBase(r, 'blue-1', -20, 0, 'se-e2-blue');
      const target = placeBase(r, 'red-1', 10, 0, 'se-e2-red');
      // Post-base team armament comes first: both blue members arm themselves
      // from this chest (2 uzi + 2x4 9mm) before the raid package is checked;
      // the remaining 2 uzi + 8 9mm are the real strike package they withdraw.
      fillChest(home.chest, [['uzi', 4], ['9mm_bullets', 16]]);
      fillChest(target.chest, [['metal', 20], ['high_quality_metal', 5]]);
      const s = r.agents.strategy;
      s.registerBase('blue', { x: -20, y: 5.3, z: 0, chestUid: home.chest.uid, furnaceUid: home.furnace.uid });
      s.enableGroup('blue', true);
      let launched = false, completed = false, decision = null;
      for (let i = 0; i < 1400 && !completed; i++) {
        step(r);
        decision = s.groups.get('blue').lastDecision;
        if (!launched && r.listMissions().some((m) => m.id.startsWith('strategy-raid-') && m.status === 'active')) launched = true;
        completed = r.listMissions().some((m) => m.id.startsWith('strategy-raid-') && m.status === 'complete');
      }
      for (let i = 0; i < 4; i++) step(r);
      const mission = r.listMissions().find((m) => m.id.startsWith('strategy-raid-'));
      const homeItems = home.chest.state.items.filter(Boolean).map((s) => s.id + ':' + s.count).sort();
      const targetItems = target.chest.state.items.filter(Boolean);
      check('E2a automatic strategy moves from no intel -> real scouting -> readiness -> raid only once the real raid package exists in the home chest',
        launched && decision && decision.kind === 'raid' && decision.acceptedRisk >= decision.risk && mission && mission.strikePackage.some((p) => p.itemId === 'uzi') && mission.strikePackage.some((p) => p.itemId === '9mm_bullets'),
        { launched, decision, mission: mission && { phase: mission.phase, status: mission.status, failure: mission.failureReason, pkg: mission.strikePackage } });
      check('E2b the adaptive raid finishes the real mission phases and physically moves the observed container loot into the home chest',
        completed && mission.phase === 'complete' && targetItems.length === 0 && homeItems.includes('metal:20') && homeItems.includes('high_quality_metal:5'),
        { completed, phase: mission && mission.phase, failure: mission && mission.failureReason, homeItems, targetItems, history: mission && mission.history.slice(-8) });
      check('E2c attackers withdrew and equipped real uzi/9mm from the chest; the target defender was killed through the real combat path and auto-respawned at a fresh body with the crew field kit',
        // Each attacker now keeps the uzi + 4 rounds from team armament and
        // withdraws a second uzi + 4 rounds as the raid strike package.
        (function(){ const redNow = r.agents.get('red-1'); const diedAt = Number(r.agents.lastBotDeaths && r.agents.lastBotDeaths.get('red-1')); const redInv = redNow ? redNow.inventory.filter(Boolean).map((q) => q.id + ':' + q.count) : []; return Number.isFinite(diedAt) && diedAt >= Number(mission.startedAt) - 60000 && !!redNow && redNow.player.alive === true && redNow.player.health === 100 && redInv.join(',').includes('rock:1') && redInv.join(',').includes('stone_pickaxe:1') && !redInv.some((s) => s.startsWith('uzi:')); })() && count(r.agents.get('blue-1'), 'uzi') === 2 && count(r.agents.get('blue-1'), '9mm_bullets') === 8 && count(r.agents.get('blue-2'), 'uzi') === 2 && count(r.agents.get('blue-2'), '9mm_bullets') === 8,
        { bots: [...r.agents.bots.values()].map((b) => ({ id: b.id, inv: b.inventory.filter(Boolean) })), redDiedAt: r.agents.lastBotDeaths && r.agents.lastBotDeaths.get('red-1'), missionStartedAt: mission.startedAt, assaultAt: mission.assaultAt, respawnStats: r.agents.respawnStats });
      check('E2d raid history is inspectable with launch reason, phase changes and completion facts',
        s.groups.get('blue').history.some((h) => h.type === 'raid_launched') && s.groups.get('blue').history.some((h) => h.type === 'raid_phase' && h.phase === 'loot') && s.groups.get('blue').history.some((h) => h.type === 'raid_complete'),
        { history: s.groups.get('blue').history.slice(-12) });
    }

    // E3: a locked base needs a real breach package — no raid without it; real stock makes readiness pass; missing wall replans.
    {
      const r = mk('slice_e_locked');
      spawn(r, 'blue-1', 'blue', -18.4, -1.5, 5.3); spawn(r, 'blue-2', 'blue', -17.6, -1.1, 5.3);
      spawn(r, 'red-1', 'red', 11.5, -1.5, 5.3);
      const home = placeBase(r, 'blue-1', -20, 0, 'se-e3-blue');
      const target = placeBase(r, 'red-1', 10, 0, 'se-e3-red', { lockDoors: true });
      fillChest(home.chest, []);
      fillChest(target.chest, [['metal', 20], ['high_quality_metal', 5]]);
      const s = r.agents.strategy;
      s.registerBase('blue', { x: -20, y: 5.3, z: 0, chestUid: home.chest.uid, furnaceUid: home.furnace.uid });
      s.enableGroup('blue', true);
      let prepared = false;
      for (let i = 0; i < 120 && !prepared; i++) { step(r); prepared = s.groups.get('blue').lastDecision && s.groups.get('blue').lastDecision.kind === 'prepare'; }
      const armory = r.agents.baseManagers.get('strategy-armory-blue');
      const c4bill = armory && [...armory.bills.values()].find((b) => b.itemId === 'c4');
      const gpbills = armory ? [...armory.bills.values()].filter((b) => b.id.startsWith('armory-gp-')) : [];
      check('E3a locked base refuses an immediate raid without a breach package and records a prepare decision (no mission created)',
        prepared && r.listMissions().filter((m) => m.status === 'active').length === 0 && s.groups.get('blue').lastDecision.risk <= s.groups.get('blue').lastDecision.acceptedRisk &&
        s._activeIntent(s.groups.get('blue')) && s._activeIntent(s.groups.get('blue')).kind === 'prepare',
        { decision: s.groups.get('blue').lastDecision, intent: s._activeIntent(s.groups.get('blue')), missions: r.listMissions() });
      check('E3b the real armory ledger demands a code-lawful breach package: 1 C4 and 2000 gunpowder queued as chunked BaseManager bills (plus uzi/ammo)',
        !!armory && !!c4bill && gpbills.reduce((n, b) => n + b.count, 0) === 2000 && [...armory.bills.values()].some((b) => b.itemId === 'uzi') && [...armory.bills.values()].some((b) => b.itemId === '9mm_bullets'),
        { bills: armory && [...armory.bills.values()].map((b) => b.id + ':' + b.itemId + 'x' + b.count + ':' + b.status) });
      // Deliver the real package (still real chest slots): the existing armory
      // readiness gate must now pass and the prepare intent become a raid.
      // Armament takes 2 uzi + 8 9mm first; the delivered stock still leaves
      // the full raid package (2 uzi + 8 9mm + 1 C4) behind it.
      fillChest(home.chest, [['uzi', 4], ['9mm_bullets', 16], ['c4', 1]]);
      let launched = false;
      // The scout may be away from home when the stock arrives: it has to walk
      // back, withdraw its armament and equip before the raid package is
      // checked and the mission can launch (real travel time, no teleport).
      for (let i = 0; i < 260 && !launched; i++) { step(r); launched = r.listMissions().some((m) => m.id.startsWith('strategy-raid-') && m.status === 'active'); }
      const mission = r.listMissions().find((m) => m.id.startsWith('strategy-raid-'));
      check('E3c once the real chest holds the required uzi/ammo/C4, readiness passes and the prepared raid launches against a locked base (breach target chosen from observed walls)',
        launched && mission && mission.objective.wallUid && r.world.builds.has(mission.objective.wallUid) && mission.squad.some((q) => q.charges === 1),
        { launched, mission: mission && { phase: mission.phase, status: mission.status, wall: mission.objective.wallUid, squad: mission.squad, failure: mission.failureReason } });
      // Remove the planned breach wall before the breach: supervisor must pick another observed wall.
      const oldWall = mission && mission.objective.wallUid;
      if (oldWall) r.world.builds.delete(oldWall);
      let replanned = false;
      for (let i = 0; i < 120 && !replanned; i++) { step(r); replanned = s.groups.get('blue').history.some((h) => h.type === 'raid_replan' && h.reason === 'entry_changed'); }
      const m2 = r.agents.missions.get(mission.id);
      check('E3d destroying the planned breach wall before breach triggers a supervisor replan to a different observed wall (no reset, no teleport, real mission continues)',
        replanned && m2 && m2.objective.wallUid && m2.objective.wallUid !== oldWall && r.world.builds.has(m2.objective.wallUid),
        { replanned, oldWall, newWall: m2 && m2.objective.wallUid, history: s.groups.get('blue').history.filter((h) => h.type === 'raid_replan').slice(-3) });
      let breachedDone = false;
      for (let i = 0; i < 900 && !breachedDone; i++) { step(r); const mm = r.agents.missions.get(mission.id); breachedDone = !!mm && mm.status === 'complete'; }
      const m3 = r.agents.missions.get(mission.id);
      const home3 = home.chest.state.items.filter(Boolean).map((it) => it.id + ':' + it.count);
      check('E3e the replanned C4 breach really destroys the second observed wall, the squad enters and loots only the actual target container, and all loot is deposited at home',
        breachedDone && m3 && m3.phase === 'complete' && m3.objective.loot.some((l) => l.itemId === 'metal') && home3.includes('metal:20') && home3.includes('high_quality_metal:5') && target.chest.state.items.filter(Boolean).length === 0,
        { breachedDone, mission: m3 && { phase: m3.phase, status: m3.status, failure: m3.failureReason, hist: m3.history.slice(-10) }, home3, target: target.chest.state.items.filter(Boolean) });
    }

    // E4: risk-based abort/retreat.
    {
      const r = mk('slice_e_abort');
      spawn(r, 'blue-1', 'blue', -18.4, -1.5, 5.3); spawn(r, 'blue-2', 'blue', -17.6, -1.1, 5.3);
      spawn(r, 'red-1', 'red', 11.5, -1.5, 5.3);
      const home = placeBase(r, 'blue-1', -20, 0, 'se-e4-blue');
      const target = placeBase(r, 'red-1', 10, 0, 'se-e4-red');
      fillChest(home.chest, [['uzi', 4], ['9mm_bullets', 16]]);
      fillChest(target.chest, [['metal', 20]]);
      const s = r.agents.strategy;
      s.registerBase('blue', { x: -20, y: 5.3, z: 0, chestUid: home.chest.uid, furnaceUid: home.furnace.uid });
      s.enableGroup('blue', true);
      let mission = null;
      for (let i = 0; i < 250 && !mission; i++) { step(r); mission = r.listMissions().find((m) => m.id.startsWith('strategy-raid-') && m.status === 'active'); }
      const liveMission = () => r.agents.missions && r.agents.missions.get(mission.id);
      for (let i = 0; i < 80 && liveMission() && ['preparing', 'equipping', 'staging'].includes(liveMission().phase); i++) step(r);
      // New armed defenders are perceived after launch: mutate the group's own
      // belief from a fresh observation-like shape and let the supervisor re-assess.
      const belief = s.groups.get('blue').beliefs.red; const base = belief && belief.bases[0];
      if (base) { base.strength = { defenders: 8, armed: 8, walls: 5, lockedDoors: 0, estimatedToughness: 9 }; base.observedAt = fake; }
      s.lastObserveAt = fake;
      let aborted = false;
      for (let i = 0; i < 80 && !aborted; i++) { step(r); aborted = s.groups.get('blue').lastRaid && !s.groups.get('blue').lastRaid.ok && s.groups.get('blue').lastRaid.failureReason === 'risk_exceeded'; }
      const st = r.agents.tactics && r.agents.tactics.get('blue-1');
      check('E4 risk re-assessment aborts an active raid when newly perceived strength exceeds accepted risk and orders the survivors to retreat (not a silent wipe)',
        aborted && s.groups.get('blue').history.some((h) => h.type === 'raid_replan' && h.reason === 'risk_exceeded') && s.groups.get('blue').history.some((h) => h.type === 'raid_failed'),
        { aborted, lastRaid: s.groups.get('blue').lastRaid, st, history: s.groups.get('blue').history.slice(-10) });
    }

    // E5: home defence alert + real arm-from-own-chest defender + clear.
    {
      const r = mk('slice_e_defend');
      spawn(r, 'blue-1', 'blue', -18.4, -1.5, 5.3); spawn(r, 'blue-2', 'blue', -17.6, -1.1, 5.3);
      spawn(r, 'red-1', 'red', 60, -1.5, FLAT);
      const home = placeBase(r, 'blue-1', -20, 0, 'se-e5-blue');
      fillChest(home.chest, [['uzi', 2], ['9mm_bullets', 8]]);
      const s = r.agents.strategy;
      s.registerBase('blue', { x: -20, y: 5.3, z: 0, chestUid: home.chest.uid, furnaceUid: home.furnace.uid });
      s.enableGroup('blue', true);
      for (let i = 0; i < 3; i++) step(r);
      const victim = r.agents.get('blue-2');
      victim.player.health = 70; victim.player.lastHitBy = 'red-1'; victim.player.lastHitAt = fake;
      for (let i = 0; i < 6; i++) step(r);
      const g = s.groups.get('blue'), alert = g.alert, intent = s._activeIntent(g);
      check('E5a real damage evidence raises a group home-defence alert and security intent with attacker/team attribution',
        !!alert && alert.threatId === 'red-1' && alert.threatTeamId === 'red' && intent && intent.kind === 'security' && g.beliefs.red.attackedUs >= 1 && g.beliefs.red.relation === 'hostile',
        { alert, intent, belief: g.beliefs.red && { relation: g.beliefs.red.relation, attackedUs: g.beliefs.red.attackedUs } });
      let armed = false;
      for (let i = 0; i < 200 && !armed; i++) {
        step(r);
        if (g.history.some((h) => h.type === 'defender_armed')) armed = true;
        // stop the fight going to a kill while we inspect arming: keep the
        // victim alive through this check only (the real damage evidence stays).
        if (!r.agents.get('blue-2')) break;
      }
      const fighter = r.agents.tactics && r.agents.tactics.get('blue-2') || r.agents.tactics && r.agents.tactics.get('blue-1');
      const armedEvent = g.history.find((h) => h.type === 'defender_armed');
      check('E5b an idle team member withdraws a real weapon/ammo from the group\'s own chest and registers with TacticalRuntime as a home defender (not free gear)',
        armed && armedEvent && fighter && (count(r.agents.get(armedEvent.botId) || { inventory: [] }, 'uzi') >= 1) && home.chest.state.items.filter(Boolean).every((it) => it.id !== 'uzi'),
        { armed, armedEvent, fighter, chest: home.chest.state.items.filter(Boolean) });
      // Remove the threat and let the alert expire through the real TTL.
      if (r.agents.get('red-1')) r.removeBot('red-1', {});
      let cleared = false;
      for (let i = 0; i < 400 && !cleared; i++) { step(r); cleared = g.alert === null && g.history.some((h) => h.type === 'alert_cleared'); }
      check('E5c the security alert stands down after the threat is gone and records the clear', cleared, { alert: g.alert, history: g.history.slice(-6) });
    }

    // E6: durability of beliefs/intents and reset of derived raid/trip state.
    {
      const r = mk('slice_e_persist');
      spawn(r, 'blue-1', 'blue', -18.4, -1.5, 5.3); spawn(r, 'blue-2', 'blue', -17.6, -1.1, 5.3);
      spawn(r, 'red-1', 'red', 11.5, -1.5, 5.3);
      const home = placeBase(r, 'blue-1', -20, 0, 'se-e6-blue');
      const target = placeBase(r, 'red-1', 10, 0, 'se-e6-red');
      fillChest(home.chest, [['uzi', 4], ['9mm_bullets', 16]]);
      const s = r.agents.strategy;
      s.registerBase('blue', { x: -20, y: 5.3, z: 0, chestUid: home.chest.uid, furnaceUid: home.furnace.uid });
      s.enableGroup('blue', true);
      // Team armament now runs before the first auto-scouting trip, so wait
      // until the real belief about red exists before snapshotting the state.
      for (let i = 0; i < 400 && !(s.groups.get('blue').beliefs.red && s.groups.get('blue').beliefs.red.bases.length); i++) step(r);
      const before = { character: clone(s.groups.get('blue').character), base: s.groups.get('blue').beliefs.red && s.groups.get('blue').beliefs.red.bases.length, conf: s.groups.get('blue').beliefs.red && s.groups.get('blue').beliefs.red.bases[0].confidence, enabled: s.groups.get('blue').enabled };
      const saved = r.exportState();
      const r2 = mk('slice_e_persist_restored');
      r2.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
      r2.restoreState(saved);
      r2.enableWorldView({ heightAt: flat, resources: [], trees: [], hemp: [], berries: [] });
      r2.enableActivities();
      const s2 = r2.agents.strategy;
      const g2 = s2.groups.get('blue');
      check('E6 export -> fresh Room restore preserves group auto flag, character, own base, beliefs/confidence and timestamps, while transient trips/raids/claims are not restored',
        !!g2 && g2.enabled === before.enabled && JSON.stringify(g2.character) === JSON.stringify(before.character) && g2.beliefs.red && g2.beliefs.red.bases.length === before.base && g2.beliefs.red.bases[0].confidence === before.conf && s2.trips.size === 0 && s2.raids.size === 0,
        { group: g2 && { enabled: g2.enabled, char: g2.character, belief: g2.beliefs.red && g2.beliefs.red.bases.length, conf: g2.beliefs.red && g2.beliefs.red.bases[0].confidence }, size: s2.trips.size });
    }

    // E7: operator surface text and help.
    {
      const r = mk('slice_e_commands');
      spawn(r, 'blue-1', 'blue', 0, 0);
      const c = addClient(r); c.operator = true; r.operators = new Set([c.id]);
      const a = commands.handleChatCommand(r, c, '/strategy auto blue on', {});
      for (let i = 0; i < 4; i++) step(r);
      const b = commands.handleChatCommand(r, c, '/strategy status blue', {});
      const ref = commands.handleChatCommand(r, c, '/strategy raid blue red', {});
      const h = commands.handleChatCommand(r, c, '/help', {});
      check('E7 /strategy auto + status are operator-gated playable inspection commands (beliefs, intent, risk and decision reasons in the reply)',
        a.ok && b.ok && ref.ok === false && ref.reason === 'no_belief' && /Strategy \[blue\]: auto ON/.test(b.message) && /Last decision:/.test(b.message) && h.ok && /\/strategy auto <teamId>/.test(h.message) && /\/teambuild <teamId>/.test(h.message) && /\/team <botId>/.test(h.message),
        { a: a.message, b: b.message.slice(0, 500), ref, h: /\/strategy auto <teamId>/.test(h.message) });
    }

    // E8: /teambuild and /groupbuild team:<id> reuse the crew flow but take
    // only the requested team's ordinary starter bots.
    {
      const savedSample = terrain.sampleTerrain;
      terrain.sampleTerrain = flat;
      try {
        const r = mk('slice_e_teambuild');
        spawn(r, 'blue-1', 'blue', -6, 4, FLAT); spawn(r, 'red-1', 'red', -6, 6, FLAT);
        const c = addClient(r); c.operator = true; r.operators = new Set([c.id]);
        aim(c, 0, 3);
        const payload = { target: [0, FLAT, 3], scene: { trees: [], resources: [], hemp: [], berries: [] } };
        const red = commands.handleChatCommand(r, c, '/teambuild red compact teamb-red', payload);
        await Promise.resolve();
        const redSite = r.agents.constructions.list()[0];
        const blue = commands.handleChatCommand(r, c, '/groupbuild compact teamb-blue team:blue', payload);
        const blueSite = r.agents.constructions.list().find((s) => s.id !== redSite.id);
        check('E8 /teambuild <teamId> and /groupbuild ... team:<id> assign only that team\'s free ordinary bots, creating one crew site per team',
          red.ok && blue.ok && redSite && blueSite && redSite.crew.length === 1 && redSite.crew[0] === 'red-1' && blueSite.crew.length === 1 && blueSite.crew[0] === 'blue-1',
          { red: red && { ok: red.ok, message: red.message && red.message.slice(0, 300), crew: red.crew }, blue: blue && { ok: blue.ok, message: blue.message && blue.message.slice(0, 300), crew: blue.crew } });
      } finally { terrain.sampleTerrain = savedSample; }
    }

    // E9: owner-authorized coarse direction to the closest enemy base, and a
    // live-like 220 m two-team deadlock regression. Both teams start with four
    // scattered bots and no beliefs; the two nearest bots are parked inside
    // each other's LOS exactly like the owner's 2026-12-24 live state. Scouts
    // must keep walking after detection, reach the other base, turn partial
    // contact into a close observation orbit, and both reach prepare.
    {
      const savedSample = terrain.sampleTerrain;
      terrain.sampleTerrain = flat;
      try {
        const r = mk('slice_e_direction_closest');
        spawn(r, 'blue-1', 'blue', 0, 3, FLAT);
        spawn(r, 'red-1', 'red', 100, 3, FLAT);
        spawn(r, 'green-1', 'green', 0, -47, FLAT);
        const home = placeBase(r, 'blue-1', 0, 0, 'se-e9-blue');
        placeBase(r, 'red-1', 100, 0, 'se-e9-red');
        placeBase(r, 'green-1', 0, -50, 'se-e9-green');
        fillChest(home.chest, []);
        const s = r.agents.strategy;
        s.registerBase('blue', { x: 0, y: 5.3, z: 0, chestUid: home.chest.uid, furnaceUid: home.furnace.uid });
        s.ensureGroup('blue');
        const g = s.groups.get('blue');
        const hint = s.snapshotTeam(g, fake).directionHint;
        const desc = s.describe('blue').text;
        const noExact = ['x', 'y', 'z', 'distance', 'targetX', 'targetZ', 'baseX', 'baseZ'].every((k) => !(k in hint));
        check('E9a strategy knows only a coarse 45-degree compass direction to the CLOSEST enemy base: green is north at 50 m while red is east at 100 m, so hint is green/N with no coordinates, distance or contents; status explains it',
          !!hint && hint.targetTeamId === 'green' && hint.compass === 'N' && hint.bearing === 0 && hint.sector === 0 && hint.sectorDeg === 45 && hint.approx === true && noExact &&
          /Enemy direction: closest base \(team green\) is roughly N \(coarse 45 degree sector; direction only, not coordinates\)\./.test(desc),
          { hint, desc, keys: hint && Object.keys(hint) });

        const r2 = mk('slice_e_direction_live_like');
        const T1 = { x: 58.322, z: 278.0645 }, T2 = { x: -109.8492, z: 134.462 };
        const h1 = placeBase(r2, 'bot-1', T1.x, T1.z, 'se-e9-t1');
        const h2 = placeBase(r2, 'bot-5', T2.x, T2.z, 'se-e9-t2');
        const livePositions = { 'bot-1': [87, 476], 'bot-2': [164, 186], 'bot-3': [141, 165], 'bot-4': [16, 192], 'bot-5': [-166, 327], 'bot-6': [-210, -39], 'bot-7': [-8, 176], 'bot-8': [79, 69] };
        for (const [id, [x, z]] of Object.entries(livePositions)) spawn(r2, id, id >= 'bot-5' ? '2' : '1', x, z, FLAT);
        const s2 = r2.agents.strategy;
        s2.registerBase('1', { x: T1.x, y: 5.3, z: T1.z, chestUid: h1.chest.uid, furnaceUid: h1.furnace.uid });
        s2.registerBase('2', { x: T2.x, y: 5.3, z: T2.z, chestUid: h2.chest.uid, furnaceUid: h2.furnace.uid });
        s2.enableGroup('1', true); s2.enableGroup('2', true);
        const g1 = s2.groups.get('1'), g2 = s2.groups.get('2');
        const initialBeliefs = Object.values(g1.beliefs).reduce((n, b) => n + (b.bases || []).length, 0) + Object.values(g2.beliefs).reduce((n, b) => n + (b.bases || []).length, 0);
        const h1Before = s2.snapshotTeam(g1, fake).directionHint, h2Before = s2.snapshotTeam(g2, fake).directionHint;
        let prepared1 = false, prepared2 = false, steps = 0;
        for (let i = 1; i <= 1400; i++) {
          step(r2); steps = i;
          prepared1 = prepared1 || !!(g1.lastDecision && ['prepare', 'raid'].includes(g1.lastDecision.kind));
          prepared2 = prepared2 || !!(g2.lastDecision && ['prepare', 'raid'].includes(g2.lastDecision.kind));
          if (prepared1 && prepared2) break;
        }
        const hist1 = g1.history || [], hist2 = g2.history || [];
        const hintTrips = (hist) => hist.filter((h) => h.type === 'scout_started' && h.goal && h.goal.kind === 'hint');
        const detected = (hist) => hist.filter((h) => h.type === 'scout_detected');
        const autoAborted = (hist) => hist.some((h) => h.type === 'intent_failed' && h.detail && h.detail.reason === 'scout_detected');
        const beliefsOk = (g) => Object.values(g.beliefs).some((b) => (b.bases || []).some((x) => x.confidence >= 0.5 && x.parts.length >= 3));
        const moved = (id, start) => { const rec = r2.agents.get(id); return rec ? Math.hypot(rec.player.x - start[0], rec.player.z - start[1]) : 0; };
        const moved4 = moved('bot-4', livePositions['bot-4']), moved7 = moved('bot-7', livePositions['bot-7']);
        check('E9b live-like deadlock regression: two 4-bot teams 221 m apart with the nearest scouts (bot-4 / bot-7) parked 29 m apart no longer loop on detection — auto scouts get NW/SE hints, press on when spotted, walk 60+ m, observe real bases, orbit to adequate confidence and both reach prepare',
          initialBeliefs === 0 && h1Before && h1Before.targetTeamId === '2' && h1Before.compass === 'NW' && h2Before && h2Before.targetTeamId === '1' && h2Before.compass === 'SE' &&
          prepared1 && prepared2 && steps <= 1400 && beliefsOk(g1) && beliefsOk(g2) &&
          hintTrips(hist1).length >= 1 && hintTrips(hist2).length >= 1 &&
          hintTrips(hist1).some((h) => h.goal.hint && h.goal.hint.compass === 'NW') && hintTrips(hist2).some((h) => h.goal.hint && h.goal.hint.compass === 'SE') &&
          detected(hist1).length >= 1 && detected(hist2).length >= 1 && detected(hist1).every((h) => h.pressOn === true) && detected(hist2).every((h) => h.pressOn === true) &&
          !autoAborted(hist1) && !autoAborted(hist2) && moved4 > 60 && moved7 > 60,
          { steps, prepared1, prepared2, initialBeliefs, h1Before, h2Before, moved4, moved7, stats1: g1.stats, stats2: g2.stats,
            detections1: detected(hist1).slice(-4), detections2: detected(hist2).slice(-4), hintTrips1: hintTrips(hist1).slice(0, 3), hintTrips2: hintTrips(hist2).slice(0, 3),
            last1: g1.lastDecision, last2: g2.lastDecision, b1: g1.beliefs['2'] && g1.beliefs['2'].bases.map((b) => ({ c: b.confidence, p: b.parts.length })), b2: g2.beliefs['1'] && g2.beliefs['1'].bases.map((b) => ({ c: b.confidence, p: b.parts.length })) });

        const r3 = mk('slice_e_friendly_fire');
        spawn(r3, 'blue-1', 'blue', -18.4, -1.5, FLAT); spawn(r3, 'blue-2', 'blue', -17.6, -1.1, FLAT);
        const h3 = placeBase(r3, 'blue-1', -20, 0, 'se-e9-friendly');
        fillChest(h3.chest, [['uzi', 1], ['9mm_bullets', 8]]);
        const s3 = r3.agents.strategy;
        s3.registerBase('blue', { x: -20, y: 5.3, z: 0, chestUid: h3.chest.uid, furnaceUid: h3.furnace.uid });
        s3.enableGroup('blue', true);
        for (let i = 0; i < 3; i++) step(r3);
        const victim = r3.agents.get('blue-2');
        victim.player.health = 70; victim.player.lastHitBy = 'blue-1'; victim.player.lastHitAt = fake;
        for (let i = 0; i < 8; i++) step(r3);
        const g3 = s3.groups.get('blue');
        check('E9c a stray friendly round from a teammate never raises a home-defence alert, never marks the team hostile against itself, and never replaces the strategy decision with a bogus security alert',
          !g3.alert && !(g3.history || []).some((h) => h.type === 'attacked') && !(g3.lastDecision && g3.lastDecision.kind === 'security'),
          { alert: g3.alert, lastDecision: g3.lastDecision, history: (g3.history || []).slice(-6) });
      } finally { terrain.sampleTerrain = savedSample; }
    }
  } catch (e) {
    console.error(e && e.stack || e);
    check('UNCAUGHT ' + (e && e.message || e), false);
  }
  const failed = checks.filter((x) => !x).length;
  console.log('\n' + (failed ? 'FAILED ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();

function addClient(r) {
  const id = 'seview' + String(++clientSeq).padStart(4, '0');
  const c = { id, name: 'SE Tester', color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: 'SE Tester', guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  r.join(c); c.sent.length = 0;
  return c;
}
function aim(c, tx, tz) {
  c.player.x = tx; c.player.y = FLAT; c.player.z = tz + 9; c.player.yaw = 0; c.player.headYaw = 0; c.player.pitch = -0.5;
  const eye = [c.player.x, c.player.y + config.ARROW_EYE_HEIGHT, c.player.z];
  const dx = tx - eye[0], dy = FLAT - eye[1], dz = tz - eye[2], dl = Math.hypot(dx, dy, dz);
  c.player.pitch = Math.asin(dy / dl); c.player.headYaw = Math.atan2(-dx, -dz); c.player.yaw = c.player.headYaw;
}
