'use strict';
// Idle recovery probe (item 4 + owner revamp): when a bot has finished its
// task and no controller has more work, it walks home through the real
// door/navigator and ends up inside its base near the team chest instead of
// standing where the task ended. Bots already at home stay there. These
// fixtures have NO harvestable scenery at all, so universal idle work finds
// truly nothing to do and the original home fallback still applies (a world
// with real resources gives idle bots food/gather work first, covered by
// owner_feedback_bots_unit). Bots with no home are never moved.
// Run: node dbg/idle_home_unit.js
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const baseBlueprints = require('../server/base-blueprints');
const interior = require('../server/agents/interior');

const FLAT = 5, flat = () => FLAT;
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 5000); } catch (e) { return String(e); } })()));
}
const realNow = Date.now; let fake = realNow(); Date.now = () => fake;
function step(r, ms = 100) { fake += ms; r.lastTick = fake - ms; r.tick(); }
function mk(name) {
  const r = new Room(name); clearInterval(r.timer); r.broadcast = () => {};
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: [], trees: [], hemp: [], berries: [] });
  r.enableActivities();
  return r;
}
function spawn(r, id, teamId, x, y, z, items) {
  r.spawnBot({ id, name: id, teamId, position: [x, y, z], loadout: { tool: 'axe', items: items || [{ id: 'axe', count: 1 }] } });
  return r.agents.get(id);
}
function placeBase(r, owner, x, z, seed, baseY = 5.3) {
  const blueprint = baseBlueprints.generateCompactBlueprint(seed);
  const made = baseBlueprints.materializeBlueprint(blueprint, { x, z, yaw: 0, baseY, owner, installId: owner });
  for (const rec of made.builds) r.world.builds.set(rec.uid, rec);
  for (const d of made.deployables) r.world.deployables.set(d.uid, d);
  return {
    made,
    chest: made.deployables.find((d) => d.type === 'chest' || d.type === 'small_chest'),
    furnace: made.deployables.find((d) => d.type === 'furnace'),
    door: made.deployables.find((d) => ['door', 'metal_door', 'armored_door'].includes(d.type)),
  };
}
function idleState(r, id) { return r.agents.idle.describe(id); }

(async () => {
  try {
    // A — a strategy team member with a registered home base finishes a task
    // far away; after the grace period it walks through the real (authorized,
    // locked) door and ends inside near the chest. No controller gives it work.
    {
      const r = mk('idle_home_auto_group');
      const base = placeBase(r, 'blue-1', 0, 0, 'idle-home-a');
      base.door.data.lock = { locked: true, code: '2468', authorized: ['blue-1'], side: 1 };
      base.door.data.open = false;
      const bot = spawn(r, 'blue-1', 'blue', 7, FLAT, 4);
      r.agents.strategy.ensureGroup('blue');
      r.agents.strategy.registerBase('blue', { x: base.chest.data.x, y: base.chest.data.base, z: base.chest.data.z, chestUid: base.chest.uid, furnaceUid: base.furnace.uid });
      // The bot's actual last task: walk to a work point far from home. It
      // finishes there and, with nothing else queued, would previously stand.
      const res = r.botRunScript('blue-1', { name: 'gather trip', speed: 2.4, steps: [{ type: 'goto', x: 8, z: 4 }] });
      let n = 0;
      while (n++ < 1000 && r.agents.worker.isActive('blue-1')) step(r, 100);
      const doneTask = r.botTask('blue-1');
      const farPos = [bot.player.x, bot.player.y, bot.player.z];
      // Keep ticking: no manager/construction/strategy job exists for this bot.
      let sawReturn = false, sawArrive = false, returns = 0, runIds = new Set();
      for (let i = 0; i < 500; i++) {
        step(r, 100);
        const ev = r.agents.events.filter((e) => e.botId === 'blue-1');
        if (ev.some((e) => e.type === 'idle:return_home')) sawReturn = true;
        if (ev.some((e) => e.type === 'idle:home_arrived')) sawArrive = true;
        const st = idleState(r, 'blue-1');
        if (st && st.runId) runIds.add(st.runId);
        if (st && st.status === 'at_home' && r.agents.worker.isActive('blue-1') === false) break;
      }
      const st = idleState(r, 'blue-1');
      const c = base.chest;
      const inside = interior.isPointInside(r, c, { x: bot.player.x, y: bot.player.y, z: bot.player.z });
      const dist = Math.hypot(bot.player.x - c.data.x, bot.player.z - c.data.z);
      const ev = r.agents.events.filter((e) => e.botId === 'blue-1');
      check('A1 a bot with no queued work after its finished task starts an ordinary return-home run (idle:return_home) instead of standing at the far work point',
        res.ok && doneTask && doneTask.status === 'done' && Math.hypot(farPos[0] - c.data.x, farPos[2] - c.data.z) > 6 && sawReturn &&
        ev.some((e) => e.type === 'idle:return_home' && e.homeKind === 'base'),
        { res, doneTask: doneTask && doneTask.status, farPos, events: ev.filter((e) => e.type.startsWith('idle:')).map((e) => e.type) });
      check('A2 the home run goes through the real locked/authorized door and ends inside the base near the chest; idle:home_arrived recorded and state is at_home with no repeated walk loop',
        sawArrive && st && st.status === 'at_home' && inside && dist <= 3.6 && runIds.size === 1 && !r.agents.worker.isActive('blue-1'),
        { sawArrive, inside, dist, state: st, runIds: [...runIds], pos: [bot.player.x, bot.player.y, bot.player.z], active: r.agents.worker.isActive('blue-1') });
      const ret = ev.filter((e) => e.type === 'idle:return_home');
      check('A3 the return-home run is a real worker goto with navigation (not a teleport): bot started outside/far and its position changed across ticks; door state is back closed after entry',
        ret.length === 1 && Math.hypot(bot.player.x - farPos[0], bot.player.z - farPos[2]) > 3 && Math.hypot(-0 + c.data.x, c.data.z) < 10 &&
        (base.door.data.open === false || base.door.data.open === undefined) && ev.some((e) => e.type === 'worker:step_done' && e.botId === 'blue-1'),
        { ret: ret.length, farPos, pos: [bot.player.x, bot.player.y, bot.player.z], doorOpen: base.door.data.open });
    }

    // B — no strategy group: a bot whose team owns a base chest (completed
    // construction or manually built) still has a home. It uses the same idle
    // recovery. This is the owner's team-3-style case.
    {
      const r = mk('idle_home_team_chest');
      spawn(r, 'red-owner', 'red', 0.5, 5.3, -1.2);
      const base = placeBase(r, 'red-owner', 0, 0, 'idle-home-b');
      base.door.data.lock = { locked: true, code: '1357', authorized: ['red-2'], side: 1 };
      const bot = spawn(r, 'red-2', 'red', 7, FLAT, 4);
      let n = 0;
      for (let i = 0; i < 500; i++) { step(r, 100); if (idleState(r, 'red-2') && idleState(r, 'red-2').status === 'at_home') break; }
      const st = idleState(r, 'red-2');
      check('B1 without any strategy group, a bot whose team owns a base chest walks to it and ends inside near the chest (homeKind team-chest)',
        st && st.status === 'at_home' && st.homeKind === 'team-chest' && interior.isPointInside(r, base.chest, { x: bot.player.x, y: bot.player.y, z: bot.player.z }) &&
        Math.hypot(bot.player.x - base.chest.data.x, bot.player.z - base.chest.data.z) <= 3.6,
        { st, pos: [bot.player.x, bot.player.y, bot.player.z], chest: [base.chest.data.x, base.chest.data.base, base.chest.data.z] });
    }

    // C — a bot already at home (inside near the chest) is simply at home: it
    // does not start another run, and repeated ticks do not loop.
    {
      const r = mk('idle_home_already');
      const base = placeBase(r, 'blue-1', 0, 0, 'idle-home-c');
      base.door.data.lock = { locked: true, code: '1111', authorized: ['blue-1'], side: 1 };
      const bot = spawn(r, 'blue-1', 'blue', 0.5, 5.3, -1.2);
      r.agents.strategy.ensureGroup('blue');
      r.agents.strategy.registerBase('blue', { x: base.chest.data.x, y: base.chest.data.base, z: base.chest.data.z, chestUid: base.chest.uid });
      for (let i = 0; i < 40; i++) step(r, 100);
      const st = idleState(r, 'blue-1');
      const ev = r.agents.events.filter((e) => e.botId === 'blue-1');
      check('C1 a bot already at home is marked at_home immediately, with no return-home worker run and no movement',
        st && st.status === 'at_home' && st.runId === null && !r.agents.worker.isActive('blue-1') && !ev.some((e) => e.type === 'idle:return_home') &&
        Math.hypot(bot.player.x - 0.5, bot.player.z + 1.2) < 0.15,
        { st, pos: [bot.player.x, bot.player.y, bot.player.z], events: ev.filter((e) => e.type.startsWith('idle:')).map((e) => e.type) });
    }

    // D — a bot with no home (no own-team chest/base) and an empty world is
    // never moved by idle recovery; ordinary arena/route/test bots keep their
    // existing behavior. Its state may be the short auto_idle probe grace (no
    // self-directed work exists to start), never a home walk or a worker run.
    {
      const r = mk('idle_home_none');
      const bot = spawn(r, 'nomad', 'green', 7, FLAT, 4);
      const before = [bot.player.x, bot.player.z];
      for (let i = 0; i < 30; i++) step(r, 100);
      const dState = idleState(r, 'nomad');
      check('D1 a bot with no home and an empty world is left exactly where it is: no invented home, no movement, no worker run, no home walk and no self-directed job/search (only the transient auto_idle probe grace may be recorded)',
        (dState === null || dState.status === 'auto_idle' || dState.status === 'auto_wait') && Math.hypot(bot.player.x - before[0], bot.player.z - before[1]) < 1e-9 &&
        !r.agents.worker.isActive('nomad') && r.agents.discovery.jobs.size === 0 && r.agents.discovery.searches.size === 0 &&
        !r.agents.events.some((e) => e.botId === 'nomad' && /^idle:(return_home|auto_work)/.test(e.type)),
        { state: dState, pos: [bot.player.x, bot.player.z], before, jobs: [...r.agents.discovery.jobs.keys()], searches: [...r.agents.discovery.searches.keys()] });
    }

    // E — real work always wins over the fallback: a normal worker script
    // started while the bot is walking home cancels the low-priority home run
    // automatically; once that real job finishes, the bot returns home again.
    {
      const r = mk('idle_home_preempted');
      const base = placeBase(r, 'blue-1', 0, 0, 'idle-home-e');
      base.door.data.lock = { locked: true, code: '2222', authorized: ['blue-1'], side: 1 };
      const bot = spawn(r, 'blue-1', 'blue', 7, FLAT, 4);
      r.agents.strategy.ensureGroup('blue');
      r.agents.strategy.registerBase('blue', { x: base.chest.data.x, y: base.chest.data.base, z: base.chest.data.z, chestUid: base.chest.uid });
      let st = null;
      for (let i = 0; i < 80 && !(st && st.status === 'going_home'); i++) { step(r, 100); st = idleState(r, 'blue-1'); }
      const homeRunId = st && st.runId;
      const homeTaskEarly = homeRunId ? r.botTask('blue-1') : null;
      // A controller claims the bot for real work without knowing about idle.
      const job = r.botRunScript('blue-1', { name: 'real haul job', speed: 2.4, steps: [{ type: 'goto', x: 13, z: 9 }] });
      const cancelledHome = r.agents.events.find((e) => e.type === 'worker:cancelled' && e.botId === 'blue-1' && e.runId === homeRunId);
      const activeTask = r.botTask('blue-1');
      check('E1 a normal worker job started while the bot is walking home is accepted (home walk is not busy), the low-priority home run is cancelled with preempted_by_work, and the real job owns the worker',
        !!homeRunId && homeTaskEarly && homeTaskEarly.name === 'return home' && homeTaskEarly.status === 'running' && job.ok &&
        activeTask && activeTask.id === job.runId && activeTask.name === 'real haul job' && activeTask.status === 'running' &&
        cancelledHome && cancelledHome.reason === 'preempted_by_work',
        { homeRunId, job, activeTask: activeTask && { id: activeTask.id, name: activeTask.name, status: activeTask.status }, cancelledHome });
      let n = 0;
      while (n++ < 1200 && r.agents.worker.isActive('blue-1')) step(r, 100);
      const jobTask = r.botTask('blue-1');
      check('E2 the real job runs to done at its own destination; only after it finishes does idle recovery start a fresh return-home walk that reaches the base interior',
        jobTask && jobTask.id === job.runId && jobTask.status === 'done' && Math.hypot(bot.player.x - 13, bot.player.z - 9) < 0.4,
        { jobTask: jobTask && { id: jobTask.id, status: jobTask.status, reason: jobTask.reason }, pos: [bot.player.x, bot.player.y, bot.player.z], idle: idleState(r, 'blue-1') });
      // At this instant the bot has just finished the real job; let idle run.
      let reached = false;
      for (let i = 0; i < 600 && !reached; i++) {
        step(r, 100);
        st = idleState(r, 'blue-1');
        if (st && st.status === 'at_home') reached = true;
      }
      check('E3 after the real job completed, the bot walks home again through the locked door and ends at_home inside the base',
        reached && st && st.status === 'at_home' && st.runId === null && interior.isPointInside(r, base.chest, { x: bot.player.x, y: bot.player.y, z: bot.player.z }) &&
        Math.hypot(bot.player.x - base.chest.data.x, bot.player.z - base.chest.data.z) <= 3.6,
        { reached, state: st, pos: [bot.player.x, bot.player.y, bot.player.z] });
    }
  } catch (e) { console.error(e.stack || e); check('probe completed without unexpected exception', false, e.stack || e); }
  Date.now = realNow;
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
