'use strict';
// Regression probe: post-armament universal idle work.
//
// Live two-team Tower trial bug: after both bases completed, strategy-auto
// created its BaseManager `strategy-armament-<team>` (plan `<team> team
// armament`). IdleRecoveryRuntime._ownedByBatchController() treated ANY active
// BaseManager worker as owned, so every armament worker with no running task
// stood still at the chest (hunger dropping) instead of taking universal
// low-priority auto work (food first, then haul/gather/search/home).
//
// The ownership rule is still required for ordinary BaseManagers (campaign
// bases, armory plans): their workers must not wander off and chop the
// manager's trees / carry its ore away. Only the dedicated strategy armament
// manager (`plan.id` starts with `strategy-armament-` or `plan.name` ends with
// `team armament`) is exempt; a worker actually running a real armament job
// stays untouched through the existing worker.isActive gate, and a ready
// armament order pre-empts low-priority idle work through WorkerRunner.start.
//
// Checks:
//   U1/U2  ownership matrix over real BaseManagers created through
//          room.createBaseManager(): strategy-armament managers (id prefix,
//          name suffix, both) do NOT own their workers; ordinary campaign /
//          armory managers still own theirs.
//   R1..R4 a real Room driven only through r.tick(): strategy auto enabled on
//          a completed compact base with real chest+furnace, two unarmed,
//          hungry bots and real berry bushes. The real ArmamentRuntime creates
//          `strategy-armament-blue` and its BaseManager dispatches a real uzi
//          craft job to blue-1 while the 9mm bill stays blocked. blue-1 keeps
//          its real armament job untouched until it completes and deposits the
//          uzi; the idle armament worker blue-2 takes a low-priority
//          Discovery food job (discover berries), picks real berries and eats
//          them through the authoritative eat action; after its own real job
//          finishes blue-1 also falls through to low-priority auto work.
//   P1     pre-emption direction: a bot already on a low-priority Discovery
//          auto run is claimed by a ready strategy-armament bill on the next
//          manager tick; WorkerRunner.start cancels the auto run with
//          preempted_by_work and the real armament job owns the worker.
//   C1     control: the same room without strategy auto, with an ordinary
//          campaign-style BaseManager (`campaign-1-blue-base`, "Blue
//          autonomous base") owning both workers. Both stay owned, the hungry
//          idle blue-2 never leaves its spot or takes auto work, while blue-1
//          still runs the campaign bill and really produces the uzi.
//
// Run from the repository root: node dbg/armament_idle_unit.js
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const baseBlueprints = require('../server/base-blueprints');
const config = require('../server/config');
const rules = require('../shared/game-rules');

const FLAT = 5, flat = () => FLAT;
const SLOTS = config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows;
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  let text = '';
  if (!ok) { try { text = ' | ' + JSON.stringify(detail).slice(0, 5000); } catch (e) { text = ' | ' + String(detail); } }
  console.log((ok ? 'PASS ' : 'FAIL ') + name + text);
}
const realNow = Date.now; let fake = realNow();
Date.now = () => fake;
function step(r, ms = 100) { fake += ms; r.lastTick = fake - ms; r.tick(); }
function count(rec, id) { return rec.inventory.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0); }
function stored(box) { return box.state.items.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(','); }
function itemCount(box, id) { return box.state.items.reduce((n, s) => n + (s && s.id === id ? s.count : 0), 0); }
function pickedSlices(bush) { return Object.keys((bush && bush.picked) || {}).length; }
function mkRoom(name, opts = {}) {
  const r = new Room(name); clearInterval(r.timer); r.broadcast = () => {};
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: opts.resources || [], trees: opts.trees || [], hemp: opts.hemp || [], berries: opts.berries || [] });
  r.enableActivities();
  return r;
}
function placeBase(r, owner, x, z, seed, baseY = 5.3) {
  const blueprint = baseBlueprints.generateCompactBlueprint(seed);
  const made = baseBlueprints.materializeBlueprint(blueprint, { x, z, yaw: 0, baseY, owner, installId: owner });
  for (const rec of made.builds) r.world.builds.set(rec.uid, rec);
  for (const d of made.deployables) r.world.deployables.set(d.uid, d);
  return { made, chest: made.deployables.find((d) => d.type === 'chest' || d.type === 'small_chest'),
    furnace: made.deployables.find((d) => d.type === 'furnace'),
    door: made.deployables.find((d) => ['door', 'metal_door', 'armored_door'].includes(d.type)) };
}
function fillChest(chest, stacks) {
  const slots = chest.state && Array.isArray(chest.state.items) ? chest.state.items : [];
  for (let i = 0; i < SLOTS; i++) slots[i] = null;
  let i = 0;
  for (const [id, count] of stacks) {
    let left = count, max = (rules.ITEMS[id] && rules.ITEMS[id].stack) || 1;
    while (left > 0 && i < SLOTS) { const take = Math.min(left, max); slots[i++] = { id, count: take }; left -= take; }
  }
  chest.state = { items: slots };
  return chest.state.items;
}
// Shared room fixture: a real compact base (chest + furnace) with real
// ingredients for exactly ONE uzi craft, two unarmed bots, two berry bushes.
// blue-2 is hungry (hunger 40) and standing near berry-10: the live-trial
// "idle at the chest" bot that should have started universal food work.
const BERRIES = [{ id: 'berry-10', x: 7, y: FLAT, z: 5, radius: 0.6, scale: 1, yaw: 0 }, { id: 'berry-20', x: -6, y: FLAT, z: 7, radius: 0.6, scale: 1, yaw: 0 }];
function armamentFixture(name, seed) {
  const r = mkRoom(name, { berries: BERRIES });
  const base = placeBase(r, 'blue-1', 0, 0, seed);
  base.door.data.lock = null;
  fillChest(base.chest, [['metal', 200], ['high_quality_metal', 10]]);
  const kit = { tool: 'axe', items: [{ id: 'rock', count: 1 }, { id: 'torch', count: 1 }, { id: 'axe', count: 1 }] };
  r.spawnBot({ id: 'blue-1', name: 'blue-1', teamId: 'blue', position: [2, FLAT, 2], yaw: 0, loadout: { tool: kit.tool, items: kit.items.map((s) => ({ ...s })) } });
  r.spawnBot({ id: 'blue-2', name: 'blue-2', teamId: 'blue', position: [9, FLAT, 6], yaw: 0, loadout: { tool: kit.tool, items: kit.items.map((s) => ({ ...s })) } });
  const blue1 = r.agents.get('blue-1'), blue2 = r.agents.get('blue-2');
  blue1.player.hunger = 100; blue1.player.water = 100;
  blue2.player.hunger = 40; blue2.player.water = 40;
  return { r, base, blue1, blue2 };
}

(async () => {
  try {
    // =====================================================================
    // U — ownership matrix over real BaseManagers (identification + control)
    // =====================================================================
    {
      const r = mkRoom('arm_idle_matrix');
      for (const id of ['arm-u1', 'arm-u2', 'arm-u3', 'arm-c1', 'arm-b1', 'arm-s1']) {
        const res = r.spawnBot({ id, name: id, teamId: 'blue', position: [0, FLAT, 0], loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }] } });
        if (!res) throw new Error('fixture spawn failed for ' + id);
      }
      const idle = r.agents.idle;
      const mkMgr = (plan) => r.createBaseManager(plan);
      const mBoth = mkMgr({ id: 'strategy-armament-blue', name: 'blue team armament', priority: 35, workers: ['arm-u1'] });
      const mIdOnly = mkMgr({ id: 'strategy-armament-legacy', name: 'blue production', priority: 35, workers: ['arm-u2'] });
      const mNameOnly = mkMgr({ id: 'legacy-arm-1', name: 'Blue team armament', priority: 35, workers: ['arm-u3'] });
      const mArmory = mkMgr({ id: 'strategy-armory-blue', name: 'blue team armory', priority: 30, workers: ['arm-c1'] });
      const mCampaign = mkMgr({ id: 'campaign-1-blue-base', name: 'Blue autonomous base', priority: 20, workers: ['arm-b1'] });
      const mStopped = mkMgr({ id: 'strategy-armament-stopped', name: 'red team armament', priority: 35, workers: ['arm-s1'] });
      mStopped.cancel('test_stopped');
      const rec = (id) => r.agents.get(id);
      const isArm = (m) => idle._isStrategyArmamentManager(m);
      check('U1 real BaseManagers created for strategy armament are identified by plan id prefix (`strategy-armament-*`), by plan name suffix (`... team armament`, case-insensitive) or both, are running/active, and do NOT own their workers in _ownedByBatchController (a stopped armament manager does not own them either): the idle workers are free to take universal auto work',
        mBoth.running === true && !mBoth.complete && mIdOnly.running === true && mNameOnly.running === true &&
        mBoth.plan.id === 'strategy-armament-blue' && mBoth.plan.name === 'blue team armament' && mIdOnly.plan.name === 'blue production' && mNameOnly.plan.name === 'Blue team armament' &&
        isArm(mBoth) === true && isArm(mIdOnly) === true && isArm(mNameOnly) === true &&
        idle._ownedByBatchController(rec('arm-u1')) === false && idle._ownedByBatchController(rec('arm-u2')) === false && idle._ownedByBatchController(rec('arm-u3')) === false &&
        idle._ownedByBatchController(rec('arm-s1')) === false,
        { mBoth: [mBoth.id, mBoth.plan.name, mBoth.running, mBoth.complete], mIdOnly: [mIdOnly.plan.name, isArm(mIdOnly)], mNameOnly: [mNameOnly.plan.name, isArm(mNameOnly)], owned: { u1: idle._ownedByBatchController(rec('arm-u1')), u2: idle._ownedByBatchController(rec('arm-u2')), u3: idle._ownedByBatchController(rec('arm-u3')), s1: idle._ownedByBatchController(rec('arm-s1')) } });
      check('U2 ordinary BaseManagers keep the general ownership rule: a campaign base (`campaign-1-blue-base` / "Blue autonomous base") and the older strategy armory ledger (`strategy-armory-blue` / "blue team armory") are NOT armament managers and still return true from _ownedByBatchController for their workers, so campaigns keep their resources protected from universal idle work',
        mArmory.running === true && mCampaign.running === true && isArm(mArmory) === false && isArm(mCampaign) === false &&
        idle._ownedByBatchController(rec('arm-c1')) === true && idle._ownedByBatchController(rec('arm-b1')) === true,
        { armory: [mArmory.plan.id, mArmory.plan.name, isArm(mArmory), idle._ownedByBatchController(rec('arm-c1'))], campaign: [mCampaign.plan.id, mCampaign.plan.name, isArm(mCampaign), idle._ownedByBatchController(rec('arm-b1'))] });
    }

    // =====================================================================
    // R — real post-base strategy armament + real idle recovery in a Room
    // =====================================================================
    {
      const { r, base, blue1, blue2 } = armamentFixture('arm_idle_real', 'arm-idle-real-a');
      const s = r.agents.strategy, d = r.agents.discovery, idle = r.agents.idle;
      s.ensureGroup('blue');
      s.registerBase('blue', { x: base.chest.data.x, y: base.chest.data.base, z: base.chest.data.z, chestUid: base.chest.uid, furnaceUid: base.furnace.uid });
      s.enableGroup('blue', true);

      // First two real ticks: ArmamentRuntime derives the unarmed team's needs
      // and creates the real strategy-armament BaseManager on tick 1, then its
      // manager tick queues the uzi bill (ingredients present), blocks the 9mm
      // bill (no raw materials) and dispatches the uzi craft job to blue-1.
      step(r, 100); step(r, 100);
      const manager = r.agents.baseManagers.get('strategy-armament-blue');
      const billLine = (m) => m ? [...m.bills.values()].map((b) => b.id + ':' + b.itemId + 'x' + b.count + ':' + b.status + (b.gap ? '(' + b.gap + ')' : '')).join(',') : 'missing';
      const firstBills = billLine(manager);
      const firstTask1 = r.botTask('blue-1');
      const firstOwned = [idle._ownedByBatchController(blue1), idle._ownedByBatchController(blue2)];
      const firstPlan = manager ? { id: manager.plan.id, name: manager.plan.name, workers: manager.plan.workers.slice(), running: manager.running, complete: manager.complete } : null;
      check('R1 the real strategy/armament runtime creates the active `strategy-armament-blue` BaseManager ("blue team armament") for both unarmed team members once the real base is complete; it has a real queued uzi bill and a blocked 9mm bill, and _ownedByBatchController is false for both armament workers immediately (neither idle worker is treated as owned)',
        !!manager && firstPlan.id === 'strategy-armament-blue' && firstPlan.name === 'blue team armament' && firstPlan.workers.join(',') === 'blue-1,blue-2' && firstPlan.running === true && firstPlan.complete === false &&
        idle._isStrategyArmamentManager(manager) === true && firstOwned[0] === false && firstOwned[1] === false &&
        /arm-uzi-1:uzix1:queued/.test(firstBills) && /arm-9mm-1:9mm_bulletsx4:blocked/.test(firstBills) &&
        firstTask1 && /^blue team armament · job-/.test(firstTask1.name) && firstTask1.status === 'running' && firstTask1.lowPriority !== true &&
        r.agents.events.some((e) => e.type === 'manager:created' && e.manager === 'strategy-armament-blue') &&
        s.groups.get('blue').history.some((h) => h.type === 'armament_created' && h.managerId === 'strategy-armament-blue'),
        { firstPlan, firstBills, firstOwned, firstTask1: firstTask1 && { name: firstTask1.name, status: firstTask1.status, lowPriority: firstTask1.lowPriority }, managers: [...r.agents.baseManagers.keys()] });

      // Drive the real Room clock. Track: blue-1's real armament job, blue-2's
      // food auto work, and the post-job fall-through of blue-1.
      let blue1JobRunId = null, blue1JobStartTick = -1, blue1JobDoneTick = -1, blue1JobDoneAt = 0, blue1AutoBeforeJobDone = false, blue1JobStayedReal = false;
      let blue2AutoStartTick = -1, blue2AutoManagerActive = false, blue2AutoBillsAtStart = '', blue2FoodSteps = [], blue2FoodName = '';
      let blue2SeenAutoWorkState = null, blue1AutoAfterJobTick = -1, blue1AutoAfterJob = null;
      let firstJobDoneTask = null, blue2TaskSeen = null;
      // r.agents.events is a bounded ring (MAX_EVENTS=200): collect new events
      // with a WeakSet each tick so assertions never depend on trimming.
      const seenEv = new WeakSet(), events = [];
      const drainEvents = () => { for (const e of r.agents.events) if (!seenEv.has(e)) { seenEv.add(e); events.push(e); } };
      drainEvents();
      for (let i = 2; i <= 420; i++) {
        step(r, 100); drainEvents();
        const t1 = r.botTask('blue-1'), t2 = r.botTask('blue-2');
        if (blue1JobRunId === null && t1 && /^blue team armament · job-/.test(t1.name)) {
          blue1JobRunId = t1.id; blue1JobStartTick = i;
        }
        if (blue1JobRunId && t1 && t1.id === blue1JobRunId && t1.status === 'running' && t1.lowPriority !== true) blue1JobStayedReal = true;
        if (blue1JobRunId && blue1JobDoneTick < 0 && t1 && t1.id === blue1JobRunId && t1.status === 'done') { blue1JobDoneTick = i; blue1JobDoneAt = t1.endedAt; firstJobDoneTask = { id: t1.id, name: t1.name, status: t1.status, lowPriority: t1.lowPriority, endedAt: t1.endedAt }; }
        if (blue1JobDoneTick < 0 && events.some((e) => e.type === 'idle:auto_work' && e.botId === 'blue-1')) blue1AutoBeforeJobDone = true;
        if (blue2AutoStartTick < 0 && d.jobs.has('blue-2')) {
          const j = d.jobs.get('blue-2'), t = r.botTask('blue-2'), active = r.agents.worker.active.get('blue-2');
          if (j && j.auto && j.item === 'berries' && t && t.id === j.runId && t.status === 'running' && active && active.run.lowPriority === true) {
            blue2AutoStartTick = i; blue2FoodName = t.name;
            blue2FoodSteps = t.steps.map((q) => q.type + ':' + (q.berryId || '') + ':' + (q.count || ''));
            const mNow = r.agents.baseManagers.get('strategy-armament-blue');
            blue2AutoManagerActive = !!(mNow && mNow.running !== false && !mNow.complete && r.agents.worker.active.get('blue-1') && r.agents.worker.active.get('blue-1').run.id === blue1JobRunId && r.agents.worker.active.get('blue-1').run.status === 'running');
            blue2AutoBillsAtStart = billLine(mNow);
          }
        }
        if (blue2AutoStartTick >= 0 && !blue2TaskSeen) blue2TaskSeen = t2 && { id: t2.id, name: t2.name, status: t2.status, lowPriority: t2.lowPriority };
        const st2 = idle.describe('blue-2');
        if (st2 && st2.status === 'auto_work' && st2.autoKind === 'food' && st2.autoItem === 'berries' && !blue2SeenAutoWorkState) blue2SeenAutoWorkState = { status: st2.status, kind: st2.autoKind, item: st2.autoItem, runId: st2.runId };
        if (blue1JobDoneTick >= 0 && blue1AutoAfterJobTick < 0 && t1 && t1.lowPriority === true && /^(discover |explore |haul to chest)/.test(t1.name) && t1.status === 'running') {
          blue1AutoAfterJobTick = i; blue1AutoAfterJob = { name: t1.name, lowPriority: t1.lowPriority, status: t1.status, id: t1.id };
        }
        const foodDone = !d.survival.has('blue-2') && d.stats.berriesEaten >= 5 && blue2.player.hunger >= 60;
        if (blue1JobDoneTick >= 0 && blue2AutoStartTick >= 0 && blue1AutoAfterJobTick >= 0 && foodDone) break;
      }

      const mEnd = r.agents.baseManagers.get('strategy-armament-blue');
      const endChest = stored(base.chest);
      const endOwned = [idle._ownedByBatchController(blue1), idle._ownedByBatchController(blue2)];
      drainEvents();
      const blue2AutoWorkEvents = events.filter((e) => e.type === 'idle:auto_work' && e.botId === 'blue-2');
      const blue2JobEvents = events.filter((e) => e.type === 'discovery:job_started' && e.botId === 'blue-2' && e.auto);
      const blue1AutoWorkEvents = events.filter((e) => e.type === 'idle:auto_work' && e.botId === 'blue-1');
      const b10 = r.world.berries.get('berry-10') || { picked: {} }, b20 = r.world.berries.get('berry-20') || { picked: {} };
      const slices = pickedSlices(b10) + pickedSlices(b20);
      check('R2 an armament worker that IS actively running a real job stays untouched: blue-1 runs the manager\'s real `blue team armament · job-*` craft bill (non-low-priority) to completion — no auto work is started or recorded for blue-1 while that job runs (every blue-1 auto-work event is after the job ended) — the uzi bill completes and the real craft deposits uzi:1 into the team chest (metal 200 + high_quality_metal 10 consumed)',
        !!blue1JobRunId && blue1JobStartTick === 2 && blue1JobStayedReal && blue1JobDoneTick > blue1JobStartTick && !blue1AutoBeforeJobDone &&
        !!firstJobDoneTask && firstJobDoneTask.lowPriority !== true && /^blue team armament · job-/.test(firstJobDoneTask.name) && blue1JobDoneAt > 0 &&
        blue1AutoWorkEvents.every((e) => e.at > blue1JobDoneAt) &&
        /arm-uzi-1:uzix1:complete/.test(billLine(mEnd)) && endChest === 'uzi:1' && blue2AutoStartTick > blue1JobStartTick && blue2AutoStartTick < blue1JobDoneTick,
        { blue1JobRunId, blue1JobStartTick, blue1JobDoneTick, blue1JobDoneAt, blue1JobStayedReal, blue1AutoBeforeJobDone, firstJobDoneTask, endChest, bills: billLine(mEnd), blue1AutoWorkEvents: blue1AutoWorkEvents.map((e) => [e.kind, e.item, e.at]), blue2AutoStartTick });

      check('R3 the idle armament worker proceeds to universal low-priority auto work instead of standing: blue-2 (hunger 40, no carried berries) starts a real low-priority Discovery FOOD job (`discover berries`, pickBerry berry-10 x6) while the strategy-armament manager is active and blue-1\'s armament job is still running (uzi queued, 9mm blocked), picks real berries from the real bush, and eats them through the authoritative eat action up to the lowNeedExit hysteresis: hunger >= 60, 5 real berries consumed (berriesEaten>=5, autoMeals>=1), idle state auto_work/food/berries, idle:auto_work + discovery:job_started recorded for blue-2',
        blue2AutoStartTick > 0 && blue2AutoManagerActive && blue2FoodName === 'discover berries' && blue2FoodSteps.includes('pickBerry:berry-10:6') &&
        /arm-uzi-1:uzix1:queued/.test(blue2AutoBillsAtStart) && /arm-9mm-1:9mm_bulletsx4:blocked/.test(blue2AutoBillsAtStart) &&
        !!blue2TaskSeen && blue2TaskSeen.lowPriority === true && blue2TaskSeen.status === 'running' &&
        !!blue2SeenAutoWorkState && blue2SeenAutoWorkState.kind === 'food' && blue2SeenAutoWorkState.item === 'berries' &&
        blue2AutoWorkEvents.some((e) => e.kind === 'food' && e.item === 'berries') && blue2JobEvents.some((e) => e.item === 'berries') &&
        blue2.player.hunger >= 60 && d.stats.berriesEaten >= 5 && d.stats.autoMeals >= 1 && count(blue2, 'berries') >= 1 && slices >= 6 &&
        blue2.player.health === 100,
        { blue2AutoStartTick, blue1JobDoneTick, blue2AutoManagerActive, blue2AutoBillsAtStart, blue2FoodName, blue2FoodSteps, blue2TaskSeen, blue2SeenAutoWorkState, blue2AutoWorkEvents: blue2AutoWorkEvents.map((e) => [e.kind, e.item, e.runId]), blue2JobEvents: blue2JobEvents.map((e) => [e.item, e.botId]), hunger: blue2.player.hunger, stats: { berriesEaten: d.stats.berriesEaten, autoMeals: d.stats.autoMeals }, carried: count(blue2, 'berries'), slices, b10: b10.picked, b20: b20.picked });

      check('R4 after blue-1\'s real armament job has finished and deposited the uzi, the same armament worker is no longer parked either: it falls through to ordinary universal idle work (fresh low-priority Discovery run, idle:auto_work recorded for blue-1 after the job completed) even though the armament manager is still active with the 9mm bill blocked — so every armament worker with no running task gets auto work, not just the one that never had a job',
        blue1AutoAfterJobTick > blue1JobDoneTick && !!blue1AutoAfterJob && blue1AutoAfterJob.lowPriority === true &&
        blue1AutoWorkEvents.length >= 1 &&
        !!mEnd && mEnd.running === true && mEnd.complete === false && endOwned[0] === false && endOwned[1] === false &&
        /9mm_bulletsx4:blocked/.test(billLine(mEnd)) &&
        s.groups.get('blue').armament && s.groups.get('blue').armament.armed === 0,
        { blue1JobDoneTick, blue1AutoAfterJobTick, blue1AutoAfterJob, blue1AutoWorkEvents: blue1AutoWorkEvents.map((e) => [e.kind, e.item, e.runId]), manager: mEnd && [mEnd.running, mEnd.complete], bills: billLine(mEnd), endOwned, armed: s.groups.get('blue').armament && s.groups.get('blue').armament.armed });
    }

    // =====================================================================
    // P — a ready armament job pre-empts a running low-priority auto run
    // =====================================================================
    {
      const { r, base, blue2 } = armamentFixture('arm_idle_preempt', 'arm-idle-preempt-a');
      const idle = r.agents.idle;
      let autoBefore = null;
      for (let i = 0; i < 120 && !autoBefore; i++) {
        step(r, 100);
        const active = r.agents.worker.active.get('blue-2');
        if (active && active.run.lowPriority === true && active.run.status === 'running' && /^(discover |explore |haul to chest)/.test(active.run.name)) {
          autoBefore = { id: active.run.id, name: active.run.name, status: active.run.status, tick: i };
        }
      }
      // Same real BaseManager plan shape as the strategy armament ledger, but
      // created directly with a runnable uzi bill (the chest already holds the
      // ingredients) and blue-2 as its only worker. The next manager tick must
      // claim that bill and start the real job through WorkerRunner.start,
      // which cancels the running low-priority auto run with preempted_by_work.
      const mgr = r.createBaseManager({ id: 'strategy-armament-blue', name: 'blue team armament', priority: 35, workers: ['blue-2'],
        targets: [{ containerUid: base.chest.uid, items: { uzi: 1 } }], bills: [{ id: 'arm-uzi-1', recipeId: 'uzi', count: 1, containerUid: base.chest.uid }],
        furnaceUid: base.furnace.uid, batchHits: 4, speed: 2.8, ttlMs: 60000, maxAttempts: 3 });
      const ownedWhileAuto = idle._ownedByBatchController(blue2);
      const evBefore = new Set(r.agents.events);
      step(r, 100);
      const newEv = r.agents.events.filter((e) => !evBefore.has(e));
      const preemptEv = newEv.find((e) => e.type === 'worker:cancelled' && autoBefore && e.runId === autoBefore.id) || null;
      const taskAfter = r.botTask('blue-2');
      const activeAfter = r.agents.worker.active.get('blue-2');
      const jobNow = mgr.snapshot().jobs.find((j) => j.type === 'craft_bill') || null;
      check('P1 a ready armament order pre-empts low-priority idle work, never the other way round: blue-2 is already running a real low-priority Discovery auto run (discover berries); an active strategy-armament manager with a runnable uzi bill claims it on its next tick and starts the real `blue team armament · job-*` job through WorkerRunner.start — the auto run is cancelled with preempted_by_work, the job is running on blue-2 (non-low-priority) and owns the worker',
        !!autoBefore && ownedWhileAuto === false && !!preemptEv && preemptEv.reason === 'preempted_by_work' &&
        !!taskAfter && /^blue team armament · job-/.test(taskAfter.name) && taskAfter.status === 'running' && taskAfter.lowPriority !== true && taskAfter.id !== autoBefore.id &&
        !!activeAfter && activeAfter.run.id === taskAfter.id && activeAfter.run.lowPriority !== true &&
        !!jobNow && jobNow.status === 'running' && jobNow.assignee === 'blue-2' && /arm-uzi-1:uzix1:queued|arm-uzi-1:uzix1:complete/.test([...mgr.bills.values()].map((b) => b.id + ':' + b.itemId + 'x' + b.count + ':' + b.status).join(',')),
        { autoBefore, ownedWhileAuto, preemptEv, taskAfter: taskAfter && { id: taskAfter.id, name: taskAfter.name, status: taskAfter.status, lowPriority: taskAfter.lowPriority }, activeAfter: activeAfter && { id: activeAfter.run.id, name: activeAfter.run.name, lowPriority: activeAfter.run.lowPriority }, jobNow: jobNow && { id: jobNow.id, status: jobNow.status, assignee: jobNow.assignee }, bills: [...mgr.bills.values()].map((b) => b.id + ':' + b.status), newEv: newEv.filter((e) => /^worker:/.test(e.type)).map((e) => e.type + ':' + (e.runId || '') + ':' + (e.reason || '')) });
    }

    // =====================================================================
    // C — control: an ordinary campaign BaseManager still protects its workers
    // =====================================================================
    {
      const { r, base, blue1, blue2 } = armamentFixture('arm_idle_control', 'arm-idle-ctrl-a');
      const d = r.agents.discovery, idle = r.agents.idle;
      // The real campaign plan shape (server/commands.js): ordinary BaseManager
      // id/name, same workers, a uzi bill (ingredients present) + ammo bill
      // (blocked, no raw material sources in this probe room). No strategy
      // auto/group is enabled here; ownership is the only thing keeping the
      // hungry idle blue-2 at its spot.
      const campaign = r.createBaseManager({
        id: 'campaign-1-blue-base', name: 'Blue autonomous base', priority: 20, speed: 4, workers: ['blue-1', 'blue-2'], batchHits: 8, furnaceUid: base.furnace.uid, ttlMs: 30000,
        bills: [{ id: 'blue-uzi-bill', recipeId: 'uzi', count: 1, containerUid: base.chest.uid }, { id: 'blue-ammo-bill', recipeId: '9mm', count: 1, containerUid: base.chest.uid }],
      });
      const billLine = (m) => [...m.bills.values()].map((b) => b.id + ':' + b.status + (b.gap ? '(' + b.gap + ')' : '')).join(',');
      const ownedStart = [idle._ownedByBatchController(blue1), idle._ownedByBatchController(blue2)];
      const startPos = [blue2.player.x, blue2.player.z];
      const seenEv = new WeakSet(), events = [];
      const drainEvents = () => { for (const e of r.agents.events) if (!seenEv.has(e)) { seenEv.add(e); events.push(e); } };
      drainEvents();
      let blue1CampaignJob = null, blue1CampaignDone = false, blue2EverHadTask = false, blue2AutoOrLowRun = false, blue1LowRun = false;
      for (let i = 1; i <= 160; i++) {
        step(r, 100); drainEvents();
        const t1 = r.botTask('blue-1'), t2 = r.botTask('blue-2');
        if (!blue1CampaignJob && t1 && /^Blue autonomous base · job-/.test(t1.name)) blue1CampaignJob = { id: t1.id, name: t1.name, lowPriority: t1.lowPriority, status: t1.status };
        if (blue1CampaignJob && t1 && t1.id === blue1CampaignJob.id && t1.status === 'done') blue1CampaignDone = true;
        if (t2) blue2EverHadTask = true;
        const a1 = r.agents.worker.active.get('blue-1'), a2 = r.agents.worker.active.get('blue-2');
        if (a1 && a1.run.lowPriority === true) blue1LowRun = true;
        if (a2 && a2.run.lowPriority === true) blue2AutoOrLowRun = true;
      }
      drainEvents();
      const autoEvents = events.filter((e) => e.type === 'idle:auto_work');
      const lowStarts = events.filter((e) => e.type === 'worker:started' && e.lowPriority === true);
      const endOwned = [idle._ownedByBatchController(blue1), idle._ownedByBatchController(blue2)];
      const endChest = stored(base.chest);
      check('C1 campaign protection preserved: with an ordinary active BaseManager (`campaign-1-blue-base` / "Blue autonomous base") owning the same two workers in the same hungry-idle + berry-bush + runnable-uzi-bill room, _ownedByBatchController stays true for both workers; the hungry idle blue-2 never starts auto work (no task, no idle state, no low-priority run, no discovery job, no idle:auto_work; stays at its spot, eats nothing, still carries 0 berries) while blue-1 runs the real campaign bill to completion and deposits uzi:1; the manager stays active with its ammo bill blocked',
        ownedStart[0] === true && ownedStart[1] === true && endOwned[0] === true && endOwned[1] === true &&
        idle._isStrategyArmamentManager(campaign) === false && campaign.running === true && campaign.complete === false &&
        !!blue1CampaignJob && blue1CampaignJob.lowPriority !== true && blue1CampaignDone && !blue1LowRun &&
        !blue2EverHadTask && !blue2AutoOrLowRun && idle.describe('blue-1') === null && idle.describe('blue-2') === null &&
        autoEvents.length === 0 && lowStarts.length === 0 && d.jobs.size === 0 && d.searches.size === 0 && d.stats.autoMeals === 0 && d.stats.berriesEaten === 0 &&
        count(blue2, 'berries') === 0 && blue2.player.hunger < 40.5 && blue2.player.hunger > 39 && Math.hypot(blue2.player.x - startPos[0], blue2.player.z - startPos[1]) < 1e-9 &&
        endChest === 'uzi:1' && itemCount(base.chest, 'uzi') === 1 && /blue-uzi-bill:complete/.test(billLine(campaign)) && /blue-ammo-bill:blocked/.test(billLine(campaign)),
        { ownedStart, endOwned, campaign: [campaign.running, campaign.complete, campaign.plan.id, campaign.plan.name], blue1CampaignJob, blue1CampaignDone, blue2EverHadTask, blue2AutoOrLowRun, blue1LowRun, autoEvents, lowStarts, jobs: [...d.jobs.keys()], searches: [...d.searches.keys()], stats: d.stats, hunger: blue2.player.hunger, carried: count(blue2, 'berries'), pos: [blue2.player.x, blue2.player.z], startPos, endChest, bills: billLine(campaign) });
    }
  } catch (e) { console.error(e.stack || e); check('probe completed without unexpected exception', false, e.stack || e); }
  Date.now = realNow;
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
