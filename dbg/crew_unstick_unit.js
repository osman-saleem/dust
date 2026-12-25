'use strict';
// Slice D.5 follow-up probe — a stale resource recall must not wedge a crew.
//
// Live deadlock (owner trial, 2026-12-24 ~17:30-17:40): a site waited for
// stone, all four bots remembered stone-416 from ~10 minutes earlier, and the
// recall explorer aimed a goto at the node's exact (x,z). That point is inside
// the node's own synced collider, so the obstacle-aware navigator answered
// goal_blocked. Each failed worker was restarted on the next tick: ~10,000
// attempts per bot, zero movement, and a worker:task broadcast storm until the
// 15-minute knowledge record expired.
//
// U1  The remembered node centre really is goal_blocked with the live overlay.
//     Fixed code chooses a reachable standing point near it, walks there,
//     refreshes the sighting through normal perception and trips no hot loop.
// U2  If the walk fails mid-way (a collider now covers the chosen goal), the
//     failure is recorded against the remembered resource (so recall skips
//     it) and the next exploration start waits out the 2 s retry backoff; the
//     retry falls back to a reachable ring goal instead of the blocked centre.
// U3  A stale sighting that cannot be approached at all is marked failed and
//     the bot immediately falls back to a reachable ring exploration.
//
// Run from repository root: node dbg/crew_unstick_unit.js
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const { TARGET_MAX_AGE_MS, RECORD_TTL_MS } = require('../server/agents/knowledge');
const terrain = require('../shared/terrain-height');

const FLAT = 5, flat = () => FLAT;
const STONE = 'stone-950';
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 5000); } catch (e) { return String(e); } })()));
}
const realNow = Date.now; let fake = realNow(); Date.now = () => fake;
const origSample = terrain.sampleTerrain; terrain.sampleTerrain = flat;
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

function mk(name) {
  const r = new Room(name); clearInterval(r.timer);
  r.agentMsgs = [];
  r.broadcast = (m) => { if (m && m.t === 'worker:task') r.agentMsgs.push(m.task); };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  return r;
}
function setOverlay(r, circles) {
  r.navObstacles.circles = circles.slice();
  r.navObstacles.rawCount = circles.length;
  r.navObstacles.revision++;
  r.navObstacles.receivedAt = fake;
  r._terrainObstacleOverlay = null; r._terrainObstacleOverlayRevision = -1;
}
function step(r, ms = 100) {
  r.agentMsgs.length = 0;
  fake += ms; r.lastTick = fake - ms; r.tick();
  return r.agentMsgs.slice();
}
// Fresh flat room with a stone node 70 m away. The bot once saw it (long-range
// initial look), then went back to the base and its normal 32 m perception can
// no longer refresh it; the sighting is aged past the 180 s target window but
// is still inspectable memory (TTL 15 min), exactly the stale recall in the bug.
function staleStoneRoom(name, stoneX = 70, circleR = 0.71) {
  const r = mk(name);
  r.enableWorldView({ heightAt: flat, resources: [{ id: STONE, type: 'stone', x: stoneX, y: FLAT, z: 0, radius: circleR, scale: 1 }] });
  const b = r.spawnBot({ id: 'bot-stuck', name: 'Stuck', teamId: 'blue', position: [0, FLAT, 0], yaw: 0,
    loadout: { tool: 'stone_pickaxe', items: [{ id: 'stone_pickaxe', count: 1 }, { id: 'stone_axe', count: 1 }, { id: 'rock', count: 1 }, { id: 'build_plan', count: 1 }] } });
  r.enableActivities();
  const rec = r.agents.get(b.id), k = r.agents.knowledge, d = r.agents.discovery;
  const oldRange = r.worldView.perceptionRange;
  r.worldView.perceptionRange = Math.max(90, stoneX + 15);
  k.observe(rec.id);
  r.worldView.perceptionRange = oldRange;
  const before = k.recall(rec.id, { item: 'stone', includeGroup: false }).find((x) => x.id === STONE);
  fake += TARGET_MAX_AGE_MS + 20000;
  setOverlay(r, [{ x: stoneX, z: 0, r: circleR }]);
  return { r, rec, k, d, stoneX, beforeObservedAt: before && before.observedAt };
}

(async () => {
  try {
    // ---------------- U1: reachable standoff -> walk -> perceive refresh ----------
    {
      const { r, rec, k, d, stoneX, beforeObservedAt } = staleStoneRoom('crew_unstick_reachable');
      const gap = () => {
        const own = k.recall(rec.id, { item: 'stone', maxAgeMs: RECORD_TTL_MS, includeGroup: false }).find((x) => x.id === STONE);
        return own && own.ageMs > TARGET_MAX_AGE_MS ? 'stone' : null;
      };
      d._siteSearchGap = gap; // construction's per-bot search_for_stone gap while idle
      const direct = r.getNavWorld().findPath({ x: rec.player.x, y: rec.player.y, z: rec.player.z }, { x: stoneX, z: 0 }, { overlay: r.getTerrainObstacleOverlay() });
      const directGoal = d._exploreGoal(rec, 'stone');
      const directDist = directGoal ? Math.hypot(directGoal.x - stoneX, directGoal.z) : NaN;

      step(r, 100);
      const s0 = d.searches.get(rec.id), g0 = s0 && s0.goal;
      const dist0 = g0 ? Math.hypot(g0.x - stoneX, g0.z) : NaN;
      let observedAt = beforeObservedAt, refreshTick = -1, arrivedTick = -1, taskMsgs = 0, failedMsgs = 0, maxPerTick = 0, arrivedTask = null;
      let minDist = Infinity;
      for (let i = 0; i < 450; i++) {
        const msgs = i === 0 ? r.agentMsgs.slice() : step(r, 100);
        taskMsgs += msgs.length; maxPerTick = Math.max(maxPerTick, msgs.length);
        failedMsgs += msgs.filter((t) => t.status === 'failed').length;
        minDist = Math.min(minDist, Math.hypot(rec.player.x - stoneX, rec.player.z));
        const own = k.recall(rec.id, { item: 'stone', includeGroup: false }).find((x) => x.id === STONE);
        // At 32 m out the bot's own perception refreshes the sighting while its
        // walk is still in progress; the already-planned approach finishes
        // (there is no new search because construction's gap has cleared).
        if (refreshTick < 0 && own && own.observedAt > beforeObservedAt) { observedAt = own.observedAt; refreshTick = i; }
        if (refreshTick >= 0 && d.searches.size === 0) { arrivedTick = i; arrivedTask = r.botTask(rec.id); break; }
      }
      const own = k.recall(rec.id, { item: 'stone', includeGroup: false }).find((x) => x.id === STONE);
      // Owner revamp: with the construction gap cleared and a fresh real stone
      // sighting, the now-idle bot takes universal low-priority self-directed
      // work (gather the known stone) instead of sitting idle — but it must not
      // start another explore retry while the sighting is fresh.
      let autoJob = null, autoTask = null;
      for (let i = 0; i < 30 && !autoJob; i++) {
        step(r, 100);
        const j = d.jobs.get(rec.id);
        if (j && j.auto && j.item === 'stone') {
          const t = r.botTask(rec.id);
          if (t && t.id === j.runId && t.status === 'running') { autoJob = j; autoTask = t; }
        }
      }
      check('U1a with the real overlay the remembered node centre is genuinely goal_blocked; the fixed explorer instead picks a free standoff outside the collider and starts one normal walk (no failed worker, no broadcast storm)',
        direct.ok === false && direct.reason === 'goal_blocked' &&
        Math.abs(directDist - 1.8) <= 0.3 && Math.abs(dist0 - 1.8) <= 0.3 &&
        g0 && g0.remembered === true && g0.failKey === 'resource:' + STONE && g0.cell === 'recall:resource:' + STONE &&
        d.stats.explores === 1 && d.stats.exploreFailures === 0 && failedMsgs === 0 && maxPerTick <= 3,
        { direct: direct.ok ? direct.goal : direct.reason, directGoal, s0: s0 && s0.goal, directDist, dist0, stats: d.stats, taskMsgs, failedMsgs, maxPerTick });
      check('U1b the bot walks the 70 m to that stand-off, its own 32 m perception refreshes the stale stone sighting, the explore run ends cleanly and construction\'s search gap clears with no retries or failed-trip entries',
        observedAt > beforeObservedAt && arrivedTick >= 0 && arrivedTick < 400 &&
        own && own.ageMs < 1000 && own.alive === true && Math.hypot(rec.player.x - stoneX, rec.player.z) <= 3.5 && minDist <= 3.5 &&
        d.searches.size === 0 && d.stats.explores === 1 && d.stats.exploreFailures === 0 && k.failuresOf(rec.id).length === 0,
        { observedAt, beforeObservedAt, refreshTick, arrivedTick, minDist, pos: [rec.player.x, rec.player.z], own, searches: d.searches.size, stats: d.stats, failures: k.failuresOf(rec.id), lastTask: r.botTask(rec.id) });
      check('U1c the arrival is a real completed worker run (explore stone / done, same run id), not a fresh retry: no new explore is started (explores stays 1, searches empty); with the gap cleared the idle bot then takes universal low-priority self-directed work on the freshly seen real stone (discover stone, lowPriority run, idle auto_work) instead of sitting idle',
        arrivedTask && arrivedTask.name === 'explore stone' && arrivedTask.status === 'done' && arrivedTask.id === s0.runId &&
        d.stats.explores === 1 && d.searches.size === 0 && k.failuresOf(rec.id).length === 0 &&
        !!autoJob && autoJob.lowPriority === true && autoJob.auto === true && autoTask && autoTask.name === 'discover stone' && autoTask.status === 'running' &&
        r.agents.idle.describe(rec.id) && r.agents.idle.describe(rec.id).status === 'auto_work',
        { arrivedTask, autoJob: autoJob && { item: autoJob.item, auto: autoJob.auto, lowPriority: autoJob.lowPriority }, autoTask: autoTask && [autoTask.name, autoTask.status], idle: r.agents.idle.describe(rec.id), search: d.searches.get(rec.id), exploreStats: d.stats, failures: k.failuresOf(rec.id) });
    }

    // ---------------- U2: mid-walk failure -> failed-trip key + 2 s backoff ----------
    {
      const { r, rec, k, d, stoneX } = staleStoneRoom('crew_unstick_backoff');
      d._siteSearchGap = () => 'stone'; // persistent raw gap: the bot wants to retry
      step(r, 100);
      const firstRun = r.botTask(rec.id) && r.botTask(rec.id).id;
      const s1 = d.searches.get(rec.id);
      // The world changes while the bot walks: a large live collider now covers
      // both the node and the chosen stand-off. The walker replans, the goal is
      // blocked and this explore run really fails.
      setOverlay(r, [{ x: stoneX, z: 0, r: 8 }]);
      let failAt = -1, failedReason = null, failKey = null, firstFailCount = 0;
      for (let i = 0; i < 8; i++) {
        step(r, 100);
        const fs = k.failuresOf(rec.id);
        if (fs.length) { failAt = i; failedReason = fs[0].reason; failKey = fs[0].key; firstFailCount = fs[0].count; break; }
      }
      const afterFail = { search: d.searches.get(rec.id), explores: d.stats.explores, moving: rec.player.moving, task: r.botTask(rec.id) };
      // Next 1.8 s: the gap remains, but no new explore may start (no per-tick loop).
      let startsDuringBackoff = 0, msgsDuringBackoff = 0;
      for (let i = 0; i < 18; i++) {
        const before = d.stats.explores;
        msgsDuringBackoff += step(r, 100).length;
        if (d.stats.explores > before) startsDuringBackoff++;
      }
      // After the 2 s backoff, one reachable ring explore starts; the failed
      // sighting is still suppressed so it is not a recall toward the centre.
      let retryAt = -1, retryGoal = null;
      for (let i = 0; i < 12; i++) {
        step(r, 100);
        if (d.stats.explores > afterFail.explores) { retryAt = i; retryGoal = d.searches.get(rec.id) && d.searches.get(rec.id).goal; break; }
      }
      const second = r.botTask(rec.id);
      check('U2a a real mid-walk blocked goal is recorded against the remembered resource (not a key recall ignores), the explore run ends failed, and no new explore starts during the 2 s retry backoff',
        failAt >= 0 && failKey === 'resource:' + STONE && /blocked|navigation|failed/.test(failedReason || '') && firstFailCount === 1 &&
        afterFail.search === undefined && afterFail.explores === 1 && startsDuringBackoff === 0 && msgsDuringBackoff <= 2,
        { failAt, failKey, failedReason, firstFailCount, afterFail, startsDuringBackoff, msgsDuringBackoff });
      check('U2b after the backoff exactly one retry starts, as a reachable ring goal (the failed stale sighting stays suppressed), with no goal_blocked restart loop',
        retryAt >= 0 && retryGoal && retryGoal.remembered !== true && /^ring:/.test(retryGoal.cell || '') &&
        d.stats.explores === 2 && d.stats.exploreFailures === 0 && second && second.name === 'explore stone' && second.id !== firstRun &&
        firstRun && s1 && firstRun === s1.runId,
        { retryAt, retryGoal, explores: d.stats.explores, exploreFailures: d.stats.exploreFailures, second, firstRun, s1: s1 && s1.runId, failures: k.failuresOf(rec.id) });
    }

    // ---------------- U3: unapproachable stale sighting -> mark failed, ring fallback ----------
    {
      const { r, rec, k, d, stoneX } = staleStoneRoom('crew_unstick_unapproachable', 80, 0.71);
      // A large obstacle (rock formation / other scenery) covers the node and
      // every ring candidate around it, so no stand-off exists within reach.
      setOverlay(r, [{ x: stoneX, z: 0, r: 10 }]);
      d._siteSearchGap = () => 'stone';
      step(r, 100);
      const s = d.searches.get(rec.id), g = s && s.goal;
      const fs = k.failuresOf(rec.id);
      const recallNow = k.recall(rec.id, { item: 'stone', maxAgeMs: 900000, includeGroup: false });
      let moved = 0;
      for (let i = 0; i < 12; i++) { step(r, 100); moved = Math.max(moved, Math.hypot(rec.player.x, rec.player.z)); }
      check('U3 when no stand-off around the stale sighting is reachable, the sighting is marked failed (so recall/candidates skip it) and the bot still starts one reachable ring explore instead of spinning on the blocked centre',
        fs.length === 1 && fs[0].key === 'resource:' + STONE && fs[0].count === 1 && recallNow.length === 0 &&
        g && g.remembered !== true && /^ring:/.test(g.cell || '') && d.stats.explores === 1 && d.stats.exploreFailures === 0 && moved > 0.5,
        { fs, recallNow, g, stats: d.stats, moved });
    }

    const passed = checks.filter(Boolean).length;
    console.log(passed === checks.length ? 'ALL PASS ' + passed + '/' + checks.length : 'FAILURES ' + (checks.length - passed) + '/' + checks.length);
    Date.now = realNow; terrain.sampleTerrain = origSample;
    await sleep(30);
    process.exit(passed === checks.length ? 0 : 1);
  } catch (e) {
    console.error('CRASH', e && e.stack || e);
    Date.now = realNow; terrain.sampleTerrain = origSample;
    await sleep(30);
    process.exit(1);
  }
})();
