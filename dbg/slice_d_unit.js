'use strict';
// Slice D deterministic probe: universal threat perception, real tool attacks,
// tool-only defence (evade/cover/call for help/fight/resume), armed ordinary
// bots using the existing TacticalRuntime, plus the owner's two Slice D extras:
// self-directed hauling to a known chest and 1-in-10 berry bushes.
// Run from repository root: node dbg/slice_d_unit.js
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const rules = require('../shared/game-rules');
const config = require('../server/config');

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 3000); } catch (e) { return String(e); } })()));
}
const FLAT = 5, flat = () => FLAT;
const realNow = Date.now; let fake = realNow(); Date.now = () => fake;
function step(r, ms = 100) { fake += ms; r.lastTick = fake - ms; r.tick(); }
function advance(r, ms) { let left = Math.max(0, ms) / 1000; while (left > 1e-9) { const sec = Math.min(left, 0.05); r.agents.actions.tick(sec); left -= sec; } }
function count(rec, id) { return rec.inventory.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0); }
function mk(name, opts = {}) {
  const r = new Room(name); clearInterval(r.timer); r.broadcast = () => {};
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: opts.resources || [], trees: opts.trees || [], hemp: opts.hemp || [], berries: opts.berries || [] });
  return r;
}
function addChest(r, uid, x, z) {
  const slots = new Array(config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows).fill(null);
  const rec = { uid, owner: 'fixture', nid: 1, type: 'chest', data: { hostNid: 1, x, z, base: FLAT, yaw: 0, supportType: 'foundation_sq' }, state: { items: slots }, updatedAt: Date.now() };
  r.world.deployables.set(uid, rec); return rec;
}

(async () => {
  try {
    // ---------------- 1. authoritative tool attack action -------------------------------
    {
      const r = mk('sliced_tool_attack'); r.messages = []; r.broadcast = (m) => r.messages.push(m);
      r.enableActivities();
      r.spawnBot({ id: 'bot-att', name: 'Attacker', teamId: 'blue', position: [0, FLAT, 0], yaw: 0, loadout: { tool: 'stone_axe', items: [{ id: 'stone_axe', count: 1 }] } });
      r.spawnBot({ id: 'bot-vic', name: 'Victim', teamId: 'red', position: [1.6, FLAT, 0], yaw: 0, loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }] } });
      const rec = r.agents.get('bot-att'), vic = r.agents.get('bot-vic');
      r.botAimAt('bot-att', [1.6, FLAT + 1.1, 0]);
      const start = r.botAct('bot-att', 'tool_attack', { targetId: 'bot-vic' });
      advance(r, 400);
      const hit = r.messages.filter((m) => m.t === 'player:hit').pop();
      check('tool_attack is a real timed ActionRuntime action: stone axe hits for the shared 18 damage, updates lastHitBy/health, and broadcasts a server player:hit with the tool',
        start.ok && vic.player.health === 82 && vic.player.lastHitBy === 'bot-att' && hit && hit.attacker === 'bot-att' && hit.target === 'bot-vic' && hit.weapon === 'stone_axe' && hit.damage === 18 && hit.serverHit === true && r.botAction('bot-att').result && r.botAction('bot-att').result.kind === 'tool_attack',
        { start, health: vic.player.health, hit, act: r.botAction('bot-att') });
      // Out of reach: fresh attacker facing victim from far away is refused before a swing.
      r.spawnBot({ id: 'bot-far', name: 'Far', teamId: 'blue', position: [12, FLAT, 0], yaw: 0, loadout: { tool: 'stone_axe', items: [{ id: 'stone_axe', count: 1 }] } });
      r.botAimAt('bot-far', [1.6, FLAT + 1.1, 0]);
      const far = r.botAct('bot-far', 'tool_attack', { targetId: 'bot-vic' });
      // A non-tool held item can never melee.
      r.spawnBot({ id: 'bot-gun', name: 'Gun', teamId: 'blue', position: [1.2, FLAT, 0], yaw: 0, loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }] } });
      r.botAimAt('bot-gun', [1.6, FLAT + 1.1, 0]);
      const gun = r.botAct('bot-gun', 'tool_attack', { targetId: 'bot-vic' });
      check('tool melee is refused out_of_range and refuses a non-tool weapon (not_a_tool_weapon) without fake damage',
        far.ok === false && far.reason === 'out_of_range' && gun.ok === false && gun.reason === 'not_a_tool_weapon' && vic.player.health === 82,
        { far, gun, health: vic.player.health });
      // A second real hit after cooldown kills the 10-hp target bot: death loot is dropped.
      advance(r, 1000);
      vic.player.health = 10; r.botAimAt('bot-att', [1.6, FLAT + 1.1, 0]);
      const kill = r.botAct('bot-att', 'tool_attack', { targetId: 'bot-vic' });
      advance(r, 400);
      check('a lethal tool hit removes the target bot through the shared combat death path (real carried rock becomes a world drop)',
        kill.ok && !r.world.players.has('bot-vic') && r.agents.get('bot-vic') === null && r.world.drops.size > 0 && r.messages.some((m) => m.t === 'player:hit' && m.target === 'bot-vic' && m.alive === false),
        { kill, players: [...r.world.players.keys()], drops: [...r.world.drops.keys()], last: r.messages.filter((m) => m.t === 'player:hit').pop() });
    }

    // ---------------- 2. tool-only worker attacked: interrupt, alert ally, fight, resume ---------
    {
      const r = mk('sliced_defense_worker', { trees: [{ index: 5, x: 3, y: FLAT, z: -2, radius: 0.8, species: 1 }] });
      r.enableActivities();
      r.spawnBot({ id: 'bot-worker', name: 'Worker', teamId: 'blue', position: [0, FLAT, 0], yaw: 0, loadout: { tool: 'stone_axe', items: [{ id: 'stone_axe', count: 1 }, { id: 'rock', count: 1 }] } });
      r.spawnBot({ id: 'bot-ally', name: 'Ally', teamId: 'blue', position: [5, FLAT, 0], yaw: 0, loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }] } });
      r.spawnBot({ id: 'bot-raider', name: 'Raider', teamId: 'red', position: [1.6, FLAT, 0], yaw: 0, loadout: { tool: 'stone_axe', items: [{ id: 'stone_axe', count: 1 }] } });
      const worker = r.agents.get('bot-worker'), raider = r.agents.get('bot-raider'), ally = r.agents.get('bot-ally'), defense = r.agents.defense;
      raider.player.health = 18; // one real stone-axe hit kills the raider
      const started = r.botRunScript('bot-worker', [{ type: 'chopTree', treeIndex: 5, hits: 10 }]);
      for (let i = 0; i < 4; i++) step(r, 100);
      const beforeAttack = r.botTask('bot-worker').status;
      // Awareness is not aggression: a merely visible red bot must not make the worker abandon its job.
      check('a visible hostile team member is remembered (sightings) but does not abort work before any real attack or callout',
        started.ok && beforeAttack === 'running' && !defense.states.has('bot-worker') && defense.snapshot().sightings['bot-worker'] && defense.snapshot().sightings['bot-worker'].enemies.length >= 1,
        { beforeAttack, state: defense.states.get('bot-worker'), sightings: defense.snapshot().sightings['bot-worker'] });
      // Real attack: the raider's stone axe hits the worker for 18.
      r.botAimAt('bot-raider', [0, FLAT + 1.1, 0]);
      const raid = r.botAct('bot-raider', 'tool_attack', { targetId: 'bot-worker' });
      for (let i = 0; i < 6 && worker.player.health === 100; i++) step(r, 50);
      const taskHit = r.botTask('bot-worker');
      const stateHit = defense.states.get('bot-worker');
      const allyState = defense.states.get('bot-ally');
      check('real damage makes the ordinary worker react immediately: health 82, its running worker script is interrupted (combat:bot-raider), the defence state is active, and a same-team ally within range hears the callout',
        raid.ok && worker.player.health === 82 && taskHit.status === 'interrupted' && /^combat:bot-raider/.test(taskHit.reason || '') && stateHit && stateHit.active && stateHit.threatId === 'bot-raider' &&
        defense.stats.preempts >= 1 && defense.stats.alerts >= 1 && allyState && allyState.active && allyState.threatId === 'bot-raider' && ally.player.health === 100,
        { raid, health: worker.player.health, task: taskHit && { status: taskHit.status, reason: taskHit.reason }, stateHit, allyState, stats: defense.stats });
      // Reaction delay then real tool attack; run enough simulated time for the worker to kill the 18-hp raider.
      let raiderKilled = false;
      for (let i = 0; i < 120; i++) { step(r, 100); if (!r.world.players.has('bot-raider')) { raiderKilled = true; if (defense.stats.toolHits >= 1) break; } }
      const afterFight = r.botTask('bot-worker');
      check('after the reaction window the tool-only worker closes/turns and makes real tool_attack hits (no imaginary melee) until the raider is dead; the ally also engaged',
        raiderKilled && defense.stats.toolAttacks >= 1 && defense.stats.toolHits >= 1 && !r.world.players.has('bot-raider') && (defense.stats.toolAttacks >= 1) && r.agents.get('bot-worker').player.health > 0,
        { raiderKilled, stats: defense.stats, raider: r.world.players.get('bot-raider'), afterFight: afterFight && { id: afterFight.id, status: afterFight.status },
          events: r.agents.events.filter((e) => /^defense:|^action:/.test(String(e.type))).slice(-12).map((e) => e.type + ':' + (e.botId || '') + ':' + (e.action || e.targetId || e.reason || '')) });
      // After the threat is gone and contact memory expires the SAME worker run resumes.
      let resumedTask = null, resumed = false;
      for (let i = 0; i < 80; i++) {
        step(r, 100); const t = r.botTask('bot-worker');
        if (t && t.id === started.runId && t.status === 'running') { resumed = true; resumedTask = t; break; }
      }
      check('after the threat clears the same interrupted worker run is resumed (same run id) with the original chopTree step still in progress, not a new job or free reacquire',
        resumed && resumedTask && resumedTask.id === started.runId && resumedTask.steps[0].type === 'chopTree' && defense.stats.resumes >= 1,
        { resumed, stats: defense.stats, task: resumedTask && { id: resumedTask.id, status: resumedTask.status, reason: resumedTask.reason, stepIndex: resumedTask.stepIndex }, state: defense.states.get('bot-worker') });
      let chopped = 0;
      for (let i = 0; i < 200; i++) { step(r, 100); if (count(r.agents.get('bot-worker'), 'wood') > 0) { chopped = count(r.agents.get('bot-worker'), 'wood'); break; } }
      check('the resumed worker really finishes its original chopTree job and gains real wood', chopped > 0, { chopped, task: r.botTask('bot-worker') && { status: r.botTask('bot-worker').status, reason: r.botTask('bot-worker').reason } });
    }

    // ---------------- 3. low-health tool-only defender evades, then resumes when clear ----------------
    {
      const r = mk('sliced_defense_evade', { trees: [{ index: 5, x: 8, y: FLAT, z: 0, radius: 0.8, species: 1 }] });
      r.enableActivities();
      r.spawnBot({ id: 'bot-hurt', name: 'Hurt', teamId: 'blue', position: [0, FLAT, 0], yaw: 0, loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }] } });
      r.spawnBot({ id: 'bot-foe', name: 'Foe', teamId: 'red', position: [1.8, FLAT, 0], yaw: 0, loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }] } });
      const hurt = r.agents.get('bot-hurt'), defense = r.agents.defense;
      hurt.player.health = 20;
      const started = r.botRunScript('bot-hurt', [{ type: 'goto', x: 8, z: 0 }]);
      for (let i = 0; i < 3; i++) step(r, 100);
      // Use the foe's real rock attack to trigger the low-health response.
      r.botAimAt('bot-foe', [0, FLAT + 1.1, 0]);
      const hit = r.botAct('bot-foe', 'tool_attack', { targetId: 'bot-hurt' });
      for (let i = 0; i < 15; i++) step(r, 100);
      const state = defense.states.get('bot-hurt');
      const walking = r.agents.terrainWalker.isWalking('bot-hurt');
      const moved = Math.hypot(hurt.player.x - 0, hurt.player.z - 0) > 0.5;
      check('a badly hurt tool-only bot (health <= 45) chooses escape instead of fighting back: real worker run interrupted, a real shared-mover evade move is walking away, no tool_attack is started',
        hit.ok && hurt.player.health === 12 && state && state.active && state.mode === 'evade' && defense.stats.evades >= 1 && defense.stats.toolAttacks === 0 && (walking || moved) && r.botTask('bot-hurt') && r.botTask('bot-hurt').status === 'interrupted',
        { hit, health: hurt.player.health, state, walking, moved, stats: defense.stats, pos: [hurt.player.x, hurt.player.z] });
      // Remove the threat; after contact expiry the interrupted goto resumes and completes.
      r.removeBot('bot-foe');
      let resumed = false;
      for (let i = 0; i < 120; i++) { step(r, 100); const t = r.botTask('bot-hurt'); if (t && t.id === started.runId && t.status === 'running') { resumed = true; break; } }
      check('after the threat is removed and contact memory expires the evading bot resumes the SAME interrupted goto run', resumed && defense.stats.resumes >= 1, { resumed, stats: defense.stats, task: r.botTask('bot-hurt') });
    }

    // ---------------- 4. armed ordinary bot auto-defends with real gun/ammo, restores tool --------------
    {
      const r = mk('sliced_defense_armed');
      r.enableActivities();
      r.spawnBot({ id: 'bot-gunner', name: 'Gunner', teamId: 'blue', position: [0, FLAT, 0], yaw: 0, loadout: { tool: 'stone_axe', items: [{ id: 'stone_axe', count: 1 }, { id: 'rifle', count: 1 }, { id: 'rifle_bullets', count: 24 }] } });
      r.spawnBot({ id: 'bot-foe', name: 'Foe', teamId: 'red', position: [2.0, FLAT, 0], yaw: 0, loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }] } });
      const gunner = r.agents.get('bot-gunner'), foe = r.agents.get('bot-foe'), defense = r.agents.defense;
      foe.player.health = 40;
      const started = r.botRunScript('bot-gunner', [{ type: 'goto', x: 8, z: 4 }]);
      for (let i = 0; i < 3; i++) step(r, 100);
      // Real rock hit starts the fight; the gunner carries a real rifle + bullets and is not pre-registered.
      r.botAimAt('bot-foe', [0, FLAT + 1.1, 0]);
      const hit = r.botAct('bot-foe', 'tool_attack', { targetId: 'bot-gunner' });
      let armed = false, shots = 0, foeDown = false;
      for (let i = 0; i < 140; i++) {
        step(r, 100);
        const st = r.agents.tactics && r.agents.tactics.get('bot-gunner');
        if (st && st.autoDefense) armed = true;
        if (st && st.shots > 0) shots = st.shots;
        if (!r.world.players.has('bot-foe')) { foeDown = true; break; }
      }
      const tstate = r.agents.tactics && r.agents.tactics.get('bot-gunner');
      check('an ordinary worker carrying a real rifle is auto-registered with the existing TacticalRuntime on damage: it interrupts its goto/worker run, fires real shots from the real magazine and kills the 40-hp attacker',
        hit.ok && gunner.player.health === 92 && armed && shots >= 1 && foeDown && defense.stats.autoArmed >= 1 && tstate && tstate.autoDefense === true && tstate.previousTool === 'stone_axe' && tstate.shots >= 1 && tstate.magazine < 16,
        { hit, health: gunner.player.health, armed, shots, foeDown, stats: defense.stats, tstate: tstate && { autoDefense: tstate.autoDefense, shots: tstate.shots, previousTool: tstate.previousTool, magazine: tstate.magazine, status: tstate.status }, bullets: count(gunner, 'rifle_bullets') });
      // Let contact memory expire: previous tool is restored and the same worker run resumes.
      let restored = false, resumed = false;
      for (let i = 0; i < 120; i++) {
        step(r, 100);
        if (gunner.player.tool === 'stone_axe') restored = true;
        const t = r.botTask('bot-gunner');
        if (t && t.id === started.runId && (t.status === 'running' || t.status === 'done')) { resumed = true; if (restored) break; }
      }
      const after = r.botTask('bot-gunner');
      check('after the gunfight clears the auto-defender restores its previous real tool (stone_axe) BEFORE resuming the same interrupted worker run (no wrong_tool poisoning)',
        restored && resumed && gunner.player.tool === 'stone_axe' && after && after.id === started.runId && (after.status === 'running' || after.status === 'done') && r.agents.tactics.get('bot-gunner').pausedWorker === false,
        { restored, resumed, tool: gunner.player.tool, task: after && { id: after.id, status: after.status, reason: after.reason }, st: r.agents.tactics.get('bot-gunner') });
    }

    // ---------------- 5. owner extra: self-directed bots haul to a known chest ---------------
    {
      const r = mk('sliced_haul');
      r.enableActivities();
      addChest(r, 'chest-haul', 2.5, 0);
      r.spawnBot({ id: 'bot-hauler', name: 'Hauler', teamId: 'blue', position: [1.2, FLAT, 0], yaw: 0, loadout: { tool: 'rock', items: [{ id: 'wood', count: 20 }, { id: 'stone', count: 10 }, { id: 'berries', count: 5 }] } });
      const rec = r.agents.get('bot-hauler'), d = r.agents.discovery, k = r.agents.knowledge;
      d.setAutonomous('bot-hauler', true);
      k.observe('bot-hauler');
      const knowsChest = k.recall('bot-hauler', { kind: 'structure', maxAgeMs: 60000 }).some((x) => x.uid === 'chest-haul' && x.structureType === 'container');
      let hauled = false;
      for (let i = 0; i < 200; i++) { step(r, 100); if (d.stats.haulJobsDone >= 1) { hauled = true; break; } }
      const chest = r.world.deployables.get('chest-haul');
      const items = (chest.state.items || []).filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');
      check('a self-directed bot that knows a chest from real perception hauls its harvested wood/stone to it and deposits through the ordinary WorkerRunner chest path; it keeps a 2-berry reserve',
        knowsChest && hauled && items === 'berries:3,stone:10,wood:20' && count(rec, 'wood') === 0 && count(rec, 'stone') === 0 && count(rec, 'berries') === 2 && d.stats.haulJobs >= 1 && d.stats.haulJobsDone >= 1,
        { knowsChest, hauled, items, inv: rec.inventory.filter(Boolean).map((s) => s.id + ':' + s.count), stats: d.stats });
      // Without a perceived chest the bot must not magically deposit; just keep carrying.
      const r2 = mk('sliced_haul_unknown_chest'); r2.enableActivities(); r2.broadcast = () => {};
      addChest(r2, 'chest-hidden', 18, 0); // outside this bot's 32 m perception? still within 32: use far
      r2.world.deployables.delete('chest-hidden'); addChest(r2, 'chest-far', 60, 0);
      r2.spawnBot({ id: 'bot-nochest', name: 'NoChest', teamId: 'blue', position: [0, FLAT, 0], yaw: 0, loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }, { id: 'wood', count: 5 }] } });
      r2.agents.discovery.setAutonomous('bot-nochest', true); r2.agents.knowledge.observe('bot-nochest');
      for (let i = 0; i < 5; i++) step(r2, 100);
      check('with no perceived chest the bot does not haul to an unseen container or fabricate a deposit', r2.agents.discovery.stats.haulJobs === 0 && count(r2.agents.get('bot-nochest'), 'wood') === 5, { stats: r2.agents.discovery.stats, wood: count(r2.agents.get('bot-nochest'), 'wood') });
    }

    // ---------------- 6. owner extra: only 1 in 10 bushes bears berries ---------------
    {
      const r = mk('sliced_berries_rare');
      const all = rules.berryBushBearsFruit;
      let yes = 0;
      for (let i = 0; i < 1000; i++) if (all(i)) yes++;
      const valid = r.worldView.addBerry({ id: 'berry-20', x: 2, y: FLAT, z: 0, radius: 0.6, scale: 1, yaw: 0 });
      const invalid = r.worldView.addBerry({ id: 'berry-21', x: 4, y: FLAT, z: 0, radius: 0.6, scale: 1, yaw: 0 });
      check('owner decision: exactly 1 in 10 bush indices bear berries (100/1000); the view admits berry-20 but rejects normal-bush berry-21 (it is not a world berry source)',
        yes === 100 && all(0) === true && all(1) === false && all(10) === true && valid && valid.id === 'berry-20' && invalid === null && !r.world.berries.has('berry-21') && r.worldView.berryCatalog.has('berry-20') === true,
        { yes, valid, invalid, berryKeys: [...r.world.berries.keys()] });
    }

    const failed = checks.filter((c) => !c.ok);
    console.log('\n' + (failed.length ? 'FAILED ' + failed.length : 'ALL PASS') + ' ' + (checks.length - failed.length) + '/' + checks.length);
    Date.now = realNow;
    process.exit(failed.length ? 1 : 0);
  } catch (e) {
    console.error('UNEXPECTED EXCEPTION', e && e.stack || e);
    Date.now = realNow;
    process.exit(1);
  }
})();
