'use strict';
// Slice C deterministic probe: limited knowledge, exploration, utility choice,
// survival pre-emption/eating, and a no-source ordinary builder.
// Run from repository root: node dbg/slice_c_unit.js
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const { fitBlueprintToSite } = require('../server/agents/construction');
const blueprints = require('../server/base-blueprints');
const rules = require('../shared/game-rules');
const commands = require('../server/commands');

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 3000); } catch (e) { return String(e); } })()));
}
const FLAT = 5, flat = () => FLAT;
const realNow = Date.now;
let fake = realNow();
Date.now = () => fake;
function clockBegin() { return { restore() { Date.now = realNow; } }; }
function step(r, ms = 100) { fake += ms; r.lastTick = fake - ms; r.tick(); }
function advance(r, ms) { let left = Math.max(0, ms) / 1000; while (left > 1e-9) { const sec = Math.min(left, 0.05); r.agents.actions.tick(sec); left -= sec; } }
function count(rec, id) { return rec.inventory.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0); }
function mk(name, opts = {}) {
  const r = new Room(name); clearInterval(r.timer); r.broadcast = () => {};
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: opts.resources || [], trees: opts.trees || [], hemp: opts.hemp || [], berries: opts.berries || [] });
  return r;
}
function addClient(r) {
  const id = 'slicecview' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
  const c = { id, name: 'Slice C Viewer', color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: 'Viewer', guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  r.join(c); c.sent.length = 0;
  c.player.x = 0; c.player.y = FLAT; c.player.z = 6; c.player.alive = true; c.player.health = 100;
  return c;
}

(async () => {
  try {
    // ---------------- 1. limited knowledge: perception, team callout, claims, failure, expiry ----
    {
      const r = mk('slicec_knowledge', {
        trees: [{ index: 1, x: 5, y: FLAT, z: 0, radius: 0.8, species: 1 }, { index: 2, x: 40, y: FLAT, z: 0, radius: 0.8, species: 1 }],
        resources: [{ id: 'stone-901', type: 'stone', x: 4, y: FLAT, z: 4, radius: 0.66, scale: 1 }],
        berries: [{ id: 'berry-910', x: 3, y: FLAT, z: -3, radius: 0.6, scale: 1, yaw: 0 }],
        hemp: [{ id: 'hemp-901', x: 4, y: FLAT, z: -4, radius: 0.5, scale: 1, yaw: 0 }],
      });
      r.spawnBot({ id: 'bot-a', name: 'Alice', teamId: 'blue', position: [0, FLAT, 0], yaw: 0, loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }] } });
      r.spawnBot({ id: 'bot-b', name: 'Bob', teamId: 'blue', position: [1, FLAT, 0], yaw: 0, loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }] } });
      r.spawnBot({ id: 'bot-c', name: 'Carol', teamId: 'red', position: [0, FLAT, 1], yaw: 0, loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }] } });
      const k = r.agents.knowledge;
      const res = k.observe('bot-a');
      const aSees = k.recall('bot-a', { maxAgeMs: 60000 }).map((x) => x.key).sort();
      check('perception -> knowledge records only what the bot actually saw within its LOS/range: near tree/node/hemp/berry, never the 40 m tree',
        res && res.counts.tree === 1 && aSees.includes('tree:1') && !aSees.includes('tree:2') && aSees.includes('resource:stone-901') && aSees.includes('hemp:hemp-901') && aSees.includes('berry:berry-910'),
        { aSees, counts: res && res.counts });
      check('a same-team bot recalls the shared sighting without seeing it itself; a different team gets nothing',
        k.recall('bot-b', { maxAgeMs: 60000 }).some((x) => x.key === 'tree:1') && !k.recall('bot-c', { maxAgeMs: 60000 }).some((x) => x.key === 'tree:1') && k.recall('bot-c', { maxAgeMs: 60000 }).length === 0,
        { blue: k.recall('bot-b', { maxAgeMs: 60000 }).map((x) => x.key), red: k.recall('bot-c', { maxAgeMs: 60000 }).map((x) => x.key) });
      const c1 = k.claim('bot-a', 'tree:1', 60000);
      const bList = k.candidates('bot-b', 'wood', { cost: () => 1 });
      const c2 = k.claim('bot-b', 'tree:1', 60000);
      check('a claim reserves the concrete target for its owner: the other bot neither sees it as a candidate nor can claim it; release restores availability',
        c1.ok && bList.length === 0 && c2.ok === false && c2.reason === 'claimed' && k.release('bot-a', 'tree:1') === true && k.candidates('bot-b', 'wood', { cost: () => 1 }).length === 1,
        { c1, c2, bList });
      k.fail('bot-b', 'tree:1', 'no_route', 10000);
      const suppressed = k.candidates('bot-b', 'wood', { cost: () => 1 }).length;
      fake += 10001;
      const retried = k.candidates('bot-b', 'wood', { cost: () => 1 }).length;
      check('a failed trip is remembered and suppresses that target during its backoff, then the candidate returns', suppressed === 0 && retried === 1, { suppressed, retried });
      k.observe('bot-a');
      k.markDepleted('bot-a', 'tree:1');
      check('an observed depletion invalidates the record for the whole team (no further tree candidate)', k.candidates('bot-b', 'wood', { cost: () => 1 }).length === 0 && k.recall('bot-b', { item: 'wood', maxAgeMs: 60000 }).length === 0, k.snapshot('bot-b').fresh);
      // Stale recall: keep the tree:2 out of LOS; age a memory out of the 180 s target window.
      const beforeExpire = k.recall('bot-a', { maxAgeMs: 60000 }).length;
      fake += 190000;
      const expiredDefault = k.recall('bot-a', { maxAgeMs: 180000 }).length;
      const stillLongMemory = k.recall('bot-a', { maxAgeMs: 900000 }).length;
      check('unseen sightings stop being targets once their target window expires but remain inspectable memory until the record TTL', beforeExpire > 0 && expiredDefault === 0 && stillLongMemory > 0, { beforeExpire, expiredDefault, stillLongMemory });
      // Persistence: knowledge + autonomy survive export/restore, live claims do not.
      fake += 1000;
      k.observe('bot-a'); k.claim('bot-a', 'tree:2', 60000);
      r.agents.discovery.setAutonomous('bot-a', true);
      const snap = JSON.parse(JSON.stringify(r.exportState()));
      const r2 = new Room('slicec_knowledge_restore'); clearInterval(r2.timer); r2.broadcast = () => {};
      const okRestore = r2.restoreState(snap);
      const k2 = r2.agents.knowledge;
      check('knowledge (own + group) and autonomy survive export/restore; live claims are re-derived (dropped) after restore',
        okRestore === true && r2.agents.discovery.isAutonomous('bot-a') === true && k2.recall('bot-a', { maxAgeMs: 60000 }).length > 0 &&
        k2.claims.size === 0 && k2.snapshot('bot-b').counts.group && Object.keys(k2.snapshot('bot-b').counts.group).length > 0,
        { okRestore, claims: k2.claims.size, auto: r2.agents.discovery.isAutonomous('bot-a') });
    }

    // ---------------- 2. authoritative pick_berry + eat actions --------------------------------
    {
      const r = mk('slicec_berries', { berries: [{ id: 'berry-10', x: 2, y: FLAT, z: 0, radius: 0.6, scale: 1, yaw: 0 }] });
      r.spawnBot({ id: 'bot-eat', name: 'Eater', teamId: 'blue', position: [0, FLAT, 0], yaw: 0, loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }] } });
      const rec = r.agents.get('bot-eat'), k = r.agents.knowledge;
      r.botAimAt('bot-eat', [2, FLAT + 0.5, 0]);
      const before = r.worldView.berryState('berry-10');
      const pick = r.botAct('bot-eat', 'pick_berry', { id: 'berry-10', point: [2, FLAT + 0.5, 0] });
      advance(r, 600);
      const after = r.worldView.berryState('berry-10');
      k.observe('bot-eat');
      const sawBerryKnown = k.recall('bot-eat', { maxAgeMs: 60000 }).some((x) => x.key === 'berry:berry-10');
      check('pick_berry is a real timed action: it consumes one ripe slice from the authoritative bush, adds one real berry, and the bush reports 5 of 6 ripe',
        before.ripe === 6 && pick.ok && count(rec, 'berries') === 1 && after.ripe === 5 && r.botAction('bot-eat').status === 'done' && Object.keys(r.world.berries.get('berry-10').picked).length === 1,
        { before, after, pick, inv: rec.inventory.filter(Boolean) });
      rec.player.hunger = 40; rec.player.water = 40;
      const eat = r.botAct('bot-eat', 'eat', { itemId: 'berries' });
      advance(r, 1100);
      check('eat is authoritative: one real carried berry is consumed for the shared +5 hunger / +5 water and the bot state is replicated',
        eat.ok && count(rec, 'berries') === 0 && rec.player.hunger === 45 && rec.player.water === 45 && r.botAction('bot-eat').result && r.botAction('bot-eat').result.kind === 'eat',
        { eat, hunger: rec.player.hunger, water: rec.player.water, act: r.botAction('bot-eat') });
      const noFood = r.botAct('bot-eat', 'eat', { itemId: 'berries' });
      check('eat with no carried food is refused with item_not_in_inventory and changes no need value', noFood.ok === false && noFood.reason === 'item_not_in_inventory' && rec.player.hunger === 45, noFood);
      // Empty the bush and verify there is no free berry from an empty bush.
      for (let i = 0; i < 5; i++) { advance(r, 600); r.botAct('bot-eat', 'pick_berry', { id: 'berry-10', point: [2, FLAT + 0.5, 0] }); advance(r, 600); }
      advance(r, 600);
      const emptyState = r.worldView.berryState('berry-10');
      const emptyPick = r.botAct('bot-eat', 'pick_berry', { id: 'berry-10', point: [2, FLAT + 0.5, 0] });
      check('after all six slices are picked berryState is empty and pick_berry is refused no_ripe_berries (no invented food)', emptyState.ripe === 0 && emptyPick.ok === false && emptyPick.reason === 'no_ripe_berries', { emptyState, emptyPick });
      check('knowledge records the bush only after the bot observed it while ripe (a real sighting, not a world-map read)', sawBerryKnown, k.recall('bot-eat', { maxAgeMs: 60000 }));
    }

    // ---------------- 3. exploration finds a target that was never in a manager source list --------
    {
      const terrain = require('../shared/terrain-height');
      const origSample = terrain.sampleTerrain; terrain.sampleTerrain = flat;
      const r = mk('slicec_explore');
      r.worldView.perceptionRange = 10;
      r.enableActivities();
      r.spawnBot({ id: 'bot-explore', name: 'Explorer', teamId: 'blue', position: [0, FLAT, 0], yaw: 0,
        loadout: { tool: 'stone_axe', items: [{ id: 'rock', count: 1 }, { id: 'stone_axe', count: 1 }] } });
      const rec = r.agents.get('bot-explore'), d = r.agents.discovery, k = r.agents.knowledge;
      d.setAutonomous('bot-explore', true);
      // The first deterministic exploration goal is ONE real tree in the world.
      const goal = d._exploreGoal(rec, null);
      r.worldView.addTree({ index: 77, x: goal.x, y: FLAT, z: goal.z, radius: 0.8, species: 1 });
      const beforeKnows = k.recall('bot-explore', { maxAgeMs: 180000 }).length;
      let sawExplore = false, ticks = 0;
      try {
        for (; ticks < 2500; ticks++) {
          step(r, 100);
          if (d.stats.explores > 0) sawExplore = true;
          if (count(rec, 'wood') > 0) break;
        }
      } finally { terrain.sampleTerrain = origSample; }
      check('with no manager source list and no initial sightings, the bot starts a real exploration run, perceives the tree at its destination, claims it and harvests real wood',
        beforeKnows === 0 && sawExplore && count(rec, 'wood') > 0 && r.world.trees.get(77).health < 20 && k.recall('bot-explore', { maxAgeMs: 180000 }).some((x) => x.key === 'tree:77'),
        { beforeKnows, sawExplore, ticks, wood: count(rec, 'wood'), health: r.world.trees.get(77) && r.world.trees.get(77).health, stats: d.stats });
    }

    // ---------------- 4. utility choice + claim blocks the other bot ----------------------------
    {
      const r = mk('slicec_utility', { trees: [
        { index: 31, x: 5, y: FLAT, z: 0, radius: 0.8, species: 1 }, { index: 32, x: 12, y: FLAT, z: 0, radius: 0.8, species: 1 },
      ] });
      r.spawnBot({ id: 'bot-u', name: 'Utility', teamId: 'blue', position: [0, FLAT, 0], yaw: 0, loadout: { tool: 'stone_axe', items: [{ id: 'stone_axe', count: 1 }] } });
      r.spawnBot({ id: 'bot-other', name: 'Other', teamId: 'blue', position: [0, FLAT, 1], yaw: 0, loadout: { tool: 'stone_axe', items: [{ id: 'stone_axe', count: 1 }] } });
      r.agents.knowledge.observe('bot-u');
      const rec = r.agents.get('bot-u'), d = r.agents.discovery, k = r.agents.knowledge;
      const list = d.candidates(rec, 'wood');
      const pick = d.pickAndClaim(rec, 'wood');
      check('utility ranks the nearer known tree first using the terrain navigator route cost, claims it, and the claimed target is now hidden from other utility picks',
        list.length === 2 && list[0].index === 31 && list[0].utility > list[1].utility && list[0].pathCost < list[1].pathCost && pick && pick.index === 31 &&
        k.candidates('bot-other', 'wood', { cost: () => 1 }).length === 1 && k.candidates('bot-u', 'wood', { cost: () => 1 }).length === 2,
        { list: list.map((x) => ({ index: x.index, utility: x.utility, cost: x.pathCost })), pick: pick && pick.index });
      r.agents.knowledge.release(rec.id, pick.key);
    }

    // ---------------- 5. low-need pre-emption + eat with hysteresis + resume same run -------------
    {
      const r = mk('slicec_survival', { trees: [{ index: 5, x: 4, y: FLAT, z: 0, radius: 0.8, species: 1 }] });
      r.enableActivities();
      r.spawnBot({ id: 'bot-surv', name: 'Survivor', teamId: 'blue', position: [0, FLAT, 0], yaw: 0,
        loadout: { tool: 'stone_axe', items: [{ id: 'stone_axe', count: 1 }, { id: 'berries', count: 6 }] } });
      const rec = r.agents.get('bot-surv'), d = r.agents.discovery;
      const started = r.botRunScript('bot-surv', [{ type: 'chopTree', treeIndex: 5, hits: 10 }]);
      rec.player.hunger = 30; rec.player.water = 50;
      let sawInterrupt = false, sawEat = false, sawResume = false, maxEaten = 0;
      for (let i = 0; i < 500; i++) {
        step(r, 100);
        const task = r.botTask('bot-surv'), snap = d.snapshot().bots.find((b) => b.botId === 'bot-surv');
        if (task && task.status === 'interrupted') sawInterrupt = true;
        if (snap && snap.survival) { sawEat = true; maxEaten = Math.max(maxEaten, snap.survival.eaten); }
        if (sawInterrupt && task && task.status === 'running' && task.id === started.runId) sawResume = true;
        if (sawResume && i > 100) break;
      }
      const task = r.botTask('bot-surv'), tree = r.world.trees.get(5);
      check('low needs pre-empt the active worker run before a critical level: the bot eats real carried berries through the authoritative action until hysteresis, then resumes the SAME interrupted run',
        started.ok && sawInterrupt && sawEat && sawResume && task && task.id === started.runId && task.status !== 'failed' && rec.player.hunger > 30 && rec.player.water > 50 &&
        count(rec, 'berries') === 0 && d.stats.preempts === 1 && d.stats.berriesEaten === 6 && d.stats.resumed === 1 && tree && tree.health < 20,
        { started, sawInterrupt, sawEat, sawResume, hunger: rec.player.hunger, water: rec.player.water, berries: count(rec, 'berries'), stats: d.stats, task: task && { id: task.id, status: task.status, reason: task.reason }, tree });
      // Low needs with NO carried food (owner items 4 + 8, supersedes the old
      // "never abandon work for an unknown meal" rule): the bot pre-empts its
      // worker run at a safe point, picks REAL berries from real bushes with
      // the authoritative pick_berry action, eats them through the
      // authoritative eat action until hysteresis (need >= lowNeedExit 60),
      // then resumes the SAME interrupted run and finishes the work. It never
      // reaches zero hunger/water, so the zero-need health drain never fires.
      const r2 = mk('slicec_no_carried_food', { trees: [{ index: 5, x: 4, y: FLAT, z: 0, radius: 0.8, species: 1 }],
        berries: [{ id: 'berry-10', x: 2, y: FLAT, z: 1, radius: 0.6, scale: 1, yaw: 0 }, { id: 'berry-20', x: -2, y: FLAT, z: 1, radius: 0.6, scale: 1, yaw: 0 }] });
      r2.enableActivities();
      r2.spawnBot({ id: 'bot-nf', name: 'NoFood', teamId: 'blue', position: [0, FLAT, 0], yaw: 0, loadout: { tool: 'stone_axe', items: [{ id: 'stone_axe', count: 1 }] } });
      const nf = r2.agents.get('bot-nf'), d2 = r2.agents.discovery;
      nf.player.hunger = 20; nf.player.water = 20;
      const nfRun = r2.botRunScript('bot-nf', [{ type: 'chopTree', treeIndex: 5, hits: 10 }]);
      let nfInterrupted = false, nfResumed = false, nfMinHealth = 100, nfMinNeed = 20, nfNeedAfter = 0, nfPicked = 0;
      for (let i = 0; i < 1200; i++) {
        step(r2, 100);
        const t = r2.botTask('bot-nf');
        nfMinHealth = Math.min(nfMinHealth, nf.player.health);
        nfMinNeed = Math.min(nfMinNeed, Math.min(nf.player.hunger, nf.player.water));
        nfPicked = Math.max(nfPicked, d2.stats.survivalBerriesPicked || 0);
        if (t && t.id === nfRun.runId && t.status === 'interrupted') nfInterrupted = true;
        if (nfInterrupted && t && t.id === nfRun.runId && (t.status === 'running' || t.status === 'done')) nfResumed = true;
        if (nfResumed && !d2.survival.has('bot-nf')) nfNeedAfter = Math.max(nfNeedAfter, Math.min(nf.player.hunger, nf.player.water));
        if (nfResumed && t && t.status === 'done') break;
      }
      const nfTask = r2.botTask('bot-nf'), nfTree = r2.world.trees.get(5);
      const nfSlices = (r2.world.berries.get('berry-10').picked ? Object.keys(r2.world.berries.get('berry-10').picked).length : 0) + (r2.world.berries.get('berry-20').picked ? Object.keys(r2.world.berries.get('berry-20').picked).length : 0);
      check('without carried food a low-need builder no longer ignores its needs: it pre-empts the worker run, picks real berries from real bushes (authoritative pick_berry), eats them via the authoritative eat action back to >= 60 hysteresis, then resumes and completes the SAME interrupted run; hunger/water never hit zero, health stays 100 and no food is invented',
        nfRun.ok && nfInterrupted && nfResumed && nfTask && nfTask.id === nfRun.runId && nfTask.status === 'done' && nfTask.reason == null &&
        d2.stats.preempts === 1 && d2.stats.survivalForages >= 2 && nfPicked >= 6 && nfSlices === nfPicked && d2.stats.berriesEaten >= 6 && d2.stats.resumed === 1 &&
        nfNeedAfter >= 60 && nfMinNeed > 0 && nfMinHealth === 100 && nf.player.alive !== false && nf.player.health === 100 &&
        nfTree && nfTree.health < 20 && nf.player.hunger >= 60 && nf.player.water >= 60,
        { run: nfRun, nfTask: nfTask && [nfTask.id, nfTask.status, nfTask.reason], nfInterrupted, nfResumed, nfPicked, nfSlices, nfMinHealth, nfMinNeed, nfNeedAfter, stats: d2.stats, hunger: nf.player.hunger, water: nf.player.water, berries: count(nf, 'berries'), tree: nfTree && nfTree.health, survival: d2.survival.get('bot-nf') || null });
    }

    // ---------------- 6. /explore and /knowledge: the ordinary in-game way to start/inspect ---------
    {
      const r = mk('slicec_commands', { trees: [{ index: 5, x: 8, y: FLAT, z: 0, radius: 0.8, species: 1 }], berries: [{ id: 'berry-10', x: 7, y: FLAT, z: 2, radius: 0.6, scale: 1, yaw: 0 }] });
      r.spawnBot({ id: 'bot-cmd', name: 'Command Bot', teamId: 'blue', position: [0, FLAT, 0], yaw: 0, loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }] } });
      const c = addClient(r);
      const ex = commands.handleChatCommand(r, c, '/explore bot-cmd', { target: [0, FLAT, 0], scene: { trees: [], resources: [], hemp: [], berries: [] } });
      const onState = r.agents.discovery.isAutonomous('bot-cmd');
      const kn = commands.handleChatCommand(r, c, '/knowledge bot-cmd', {});
      const off = commands.handleChatCommand(r, c, '/explore off bot-cmd', {});
      check('/explore starts self-directed discovery for an existing bot through the operator-gated command path; /knowledge reports its needs/beliefs; /explore off stops it',
        ex.ok === true && onState === true && /Self-directed discovery ON/.test(ex.message || '') &&
        kn.ok === true && /hunger/.test(kn.message || '') && /sightings/.test(kn.message || '') && off.ok === true && r.agents.discovery.isAutonomous('bot-cmd') === false,
        { ex: ex.message, kn: kn.message, off: off.message });
    }

    // ---------------- 7. no-source ordinary builder: bootstrap + full compact base by discovery -----
    {
      const resources = [];
      for (let i = 0; i < 8; i++) { const type = i % 2 === 0 ? 'stone' : 'metal'; resources.push({ id: type + '-' + (91000 + i), type, x: 26 + Math.floor(i / 2) * 4, y: FLAT, z: -10 + i * 3, radius: 0.66 }); }
      const trees = [];
      for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5; trees.push({ index: 100 + i, x: -22 * Math.cos(a), y: FLAT, z: 6 - 22 * Math.sin(a), radius: 0.8, species: i % 2 }); }
      for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 + 0.3; trees.push({ index: 110 + i, x: 30 * Math.cos(a), y: FLAT, z: 6 + 30 * Math.sin(a), radius: 0.8, species: i % 2 }); }
      const hemp = [];
      for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + 0.35; hemp.push({ id: 'hemp-' + (400 + i), x: 16 * Math.cos(a), y: FLAT, z: 22 + 16 * Math.sin(a), radius: 0.5, scale: 1, yaw: i }); }
      const berries = [];
      for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 + 0.9; berries.push({ id: 'berry-' + (500 + i * 10), x: 12 * Math.cos(a), y: FLAT, z: 12 + 12 * Math.sin(a), radius: 0.6, scale: 1, yaw: i }); }
      const r = mk('slicec_nosource_build', { resources, trees, hemp, berries });
      r.enableActivities();
      const b = r.spawnBot({ id: 'bot-builder', name: 'Builder', teamId: 'blue', position: [0, FLAT, 12], yaw: 0, loadout: { tool: 'rock', items: rules.starterInventory() } });
      const bp = blueprints.generateBlueprint({ style: 'compact', seed: 's-c-smoke' });
      const fit = fitBlueprintToSite(bp, { x: 0, z: 0 }, { sampler: flat });
      const site = r.createConstructionSite({ owner: b.id, blueprint: bp, placement: fit.placement, sources: {}, speed: 2.8 });
      let ticks = 0;
      const s = site.ok && r.agents.constructions.get(site.siteId);
      for (; s && ticks < 8000 && s.status !== 'complete'; ticks++) step(r, 100);
      const snap = site.ok ? r.getConstructionSite(site.siteId) : null;
      check('a fresh ordinary Rock+Torch builder with an EMPTY source list bootstraps both stone tools and physically completes the 1x2 compact bunk by perception, knowledge, claims and discovery (10 pieces + 5 deployables incl. Bag + Tool Cupboard)',
        site.ok && snap && snap.status === 'complete' && snap.progress.partsInstalled === 10 && snap.progress.slotsInstalled === 5 && r.world.builds.size === 10 && r.world.deployables.size === 5 &&
        snap.sources.trees.length === 0 && snap.sources.resources.length === 0 && snap.sources.hemp.length === 0 && r.agents.knowledge.snapshot(b.id).fresh.length > 0 && ticks < 8000,
        { ok: site.ok, reason: site.reason, ticks, progress: snap && snap.progress, gap: s && s.ledger.lastError, builds: r.world.builds.size, deploys: r.world.deployables.size, stats: r.agents.discovery.stats });
      // Same ledger still survives export/restore: complete site stays complete, knowledge still there.
      if (site.ok) {
        const saved = JSON.parse(JSON.stringify(r.exportState()));
        const r2 = new Room('slicec_nosource_restore'); clearInterval(r2.timer); r2.broadcast = () => {};
        const okR = r2.restoreState(saved);
        const k2 = r2.agents.knowledge.snapshot(b.id);
        check('after restore the no-source site is still complete from real world records and the bot still has its knowledge (no re-derive from a source list)',
          okR && r2.agents.constructions.get(site.siteId).status === 'complete' && k2.fresh.length > 0 && r2.world.builds.size === 10 && r2.world.deployables.size === 5,
          { okR, status: r2.agents.constructions.get(site.siteId).status, fresh: k2.fresh.length, builds: r2.world.builds.size, deploys: r2.world.deployables.size });
      }
    }

    const failed = checks.filter((c) => !c.ok);
    console.log('\n' + (failed.length ? 'FAILED ' + failed.length : 'ALL PASS') + ' ' + (checks.length - failed.length) + '/' + checks.length);
    clockBegin().restore();
    process.exit(failed.length ? 1 : 0);
  } catch (e) {
    console.error('UNEXPECTED EXCEPTION', e && e.stack || e);
    Date.now = realNow;
    process.exit(1);
  }
})();
