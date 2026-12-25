'use strict';
// Task-4 deterministic probe: "let the bots sprint. make them sprint when
// above 20% hunger".
//
// Owner rule: a living bot sprints exactly while hunger is strictly above 20%
// (20.000... itself walks). Bots reuse the player's real sprint rules:
//   - speed is the controller's base walking pace * SPRINT_SPEED_MULTIPLIER
//     (1.6x, the client's RUN_SPEED = WALK_SPEED * 1.6 = 5.824 m/s);
//   - the only cost is the existing player survival rate: hunger AND water
//     drain at SURVIVAL_RATES.sprintPerMinute (10/min) while the authoritative
//     `sprinting` flag is on instead of 1/min; there is no stamina pool, no
//     extra hunger cost. Owner revamp: server bots take NO zero-need health
//     damage (the human client's 1 hp/s rule in shared zeroNeedDrain is
//     unchanged), so a bot already at 0 hunger/water keeps its health and stays
//     alive; it just walks (never sprints) and eats at its next idle boundary.
// All server-owned locomotion goes through three movers: the shared
// TerrainWalker (workers/scouts/raiders/tactics/defence/walkto/construction),
// the legacy arena NavigationRuntime, and AgentRuntime fixed routes. This probe
// exercises each mover plus the worker and tactics controllers on top of them,
// and checks the broadcast `sprinting`/`speed` state remote avatars consume.
//
// Run from the repository root: node dbg/bot_sprint_unit.js
const fs = require('fs');
const path = require('path');
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const rules = require('../shared/game-rules');
const { canSprint, moveSpeed } = require('../server/hunger');

const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 6000); } catch (e) { return String(detail); } })()));
}
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const FLAT = 5;
const flat = () => FLAT;
const DT = 0.1;
const rooms = [];
let clock = 1_500_000;
function boot(name, opts = {}) {
  const r = new Room(name);
  clearInterval(r.timer);
  rooms.push(r);
  r.messages = [];
  r.broadcast = (m) => { r.messages.push(m); };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: [], trees: [], hemp: [], berries: [] });
  if (opts.activities !== false) r.enableActivities();
  return r;
}
function tick(r, dt = DT) { clock += dt * 1000; r.agents.tick(clock, dt); }
function spawn(r, id, x, z, extra = {}) {
  const bot = r.spawnBot({
    id, name: id, teamId: 'blue', position: [x, FLAT, z],
    loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }, { id: 'torch', count: 1 }] },
    ...extra,
  });
  return bot ? r.agents.get(id) : null;
}
const statesOf = (r, id) => r.messages.filter((m) => m.t === 'player:state' && m.state && m.state.id === id);

(async () => {
  try {
    // ---------------------------------------------------------------------
    // S1. Shared constants and player-rule parity (the multiplier/cost are
    // the owner client's real values, not a bot-only invention).
    // ---------------------------------------------------------------------
    const stageDir = path.join(__dirname, '..', 'client', 'stages');
    const foundSrc = fs.readFileSync(path.join(stageDir, '01-foundation.js'), 'utf8');
    const inputSrc = fs.readFileSync(path.join(stageDir, '06-player-input-physics.js'), 'utf8');
    const survivalSrc = fs.readFileSync(path.join(stageDir, '17g-survival.js'), 'utf8');
    const walkM = /const WALK_SPEED = 4\.55 \* 0\.8;/.exec(foundSrc);
    // The client currently spells the multiplier as the literal 1.6; accept a
    // future refactor that reads the shared constant too, without weakening the
    // equality check against the shared rules.
    const runM = /const RUN_SPEED = WALK_SPEED \* (?:([0-9.]+)|globalThis\.DustRules\.SPRINT_SPEED_MULTIPLIER);/.exec(foundSrc);
    const playerMult = runM ? (runM[1] !== undefined ? Number(runM[1]) : rules.SPRINT_SPEED_MULTIPLIER) : NaN;
    const playerWalk = 4.55 * 0.8, playerRun = playerWalk * playerMult;
    check('S1a shared sprint constants mirror the owner client: RUN_SPEED = WALK_SPEED * 1.6 (3.64 -> 5.824 m/s), bots reuse the exact 1.6x multiplier and the 20% boundary',
      !!walkM && !!runM && playerMult === rules.SPRINT_SPEED_MULTIPLIER && near(playerWalk, 3.64, 1e-12) && near(playerRun, 5.824, 1e-12) &&
      rules.SPRINT_SPEED_MULTIPLIER === 1.6 && rules.SPRINT_HUNGER_PERCENT === 20,
      { walkM: !!walkM, runM: runM && (runM[1] !== undefined ? runM[1] : 'shared'), walk: playerWalk, run: playerRun, shared: [rules.SPRINT_SPEED_MULTIPLIER, rules.SPRINT_HUNGER_PERCENT] });
    check('S1b client sprint/cost semantics used as the template: Shift+straight-forward swaps the move target to RUN_SPEED; survival drains both hunger and water at 10/min while genuinely sprinting vs 1/min otherwise; no stamina pool exists',
      /const sprinting = \(keys\['ShiftLeft'\] \|\| keys\['ShiftRight'\]\) && fwd === 1 && strafe === 0 && !wantCrouch;/.test(inputSrc) &&
      /const speed = wantCrouch \? CROUCH_SPEED : \(sprinting \? RUN_SPEED : WALK_SPEED\);/.test(inputSrc) &&
      /SURVIVAL_RATES\.sprintPerMinute/.test(survivalSrc) && /SURVIVAL_RATES\.normalPerMinute/.test(survivalSrc) &&
      !/stamina/i.test(inputSrc) && !/stamina/i.test(survivalSrc) &&
      rules.SURVIVAL_RATES.normalPerMinute === 1 && rules.SURVIVAL_RATES.sprintPerMinute === 10,
      { normal: rules.SURVIVAL_RATES.normalPerMinute, sprint: rules.SURVIVAL_RATES.sprintPerMinute });

    const crisp = [[20, false], [19.999999, false], [19.5, false], [10, false], [0, false], [-5, false], [20.000001, true], [20.01, true], [20.5, true], [50, true], [100, true]];
    check('S1c rules.canSprint is STRICTLY hunger > 20%: exactly 20, below 20 and non-finite values do not sprint; 20+epsilon and above do',
      crisp.every(([h, want]) => rules.canSprint(h) === want) && rules.canSprint(NaN) === false && rules.canSprint(Infinity) === false && rules.canSprint(undefined) === false && rules.canSprint(null) === false,
      crisp.map(([h]) => [h, rules.canSprint(h)]));
    check('S1d rules.sprintSpeed applies the 1.6x player multiplier only above 20 and never turns a stopped/invalid base pace into motion',
      near(rules.sprintSpeed(2.8, 20.000001), 4.48, 1e-12) && near(rules.sprintSpeed(2.8, 100), 4.48, 1e-12) && rules.sprintSpeed(2.8, 20) === 2.8 &&
      near(rules.sprintSpeed(2.8, 100) / rules.sprintSpeed(2.8, 20), 1.6, 1e-12) && rules.sprintSpeed(0, 100) === 0 && rules.sprintSpeed(-2, 100) === 0 && rules.sprintSpeed(NaN, 100) === 0,
      { hi: rules.sprintSpeed(2.8, 100), at20: rules.sprintSpeed(2.8, 20), zero: rules.sprintSpeed(0, 100) });

    const alive = { alive: true, health: 100, hunger: 20.0001 };
    const dead0 = { alive: false, health: 0, hunger: 100 };
    const deadHungry = { alive: true, health: 0, hunger: 100 };
    const at20 = { alive: true, health: 100, hunger: 20 };
    check('S1e server/hunger moveSpeed gates on a living bot + strictly >20% hunger: high hunger -> base*1.6 & sprinting; exactly 20 / dead / zero-health bots walk their base pace and never flag sprinting',
      canSprint(alive) === true && near(moveSpeed(2.8, alive).speed, 4.48, 1e-12) && moveSpeed(2.8, alive).sprinting === true &&
      canSprint(at20) === false && moveSpeed(2.8, at20).speed === 2.8 && moveSpeed(2.8, at20).sprinting === false &&
      canSprint(dead0) === false && moveSpeed(2.8, dead0).speed === 2.8 && moveSpeed(2.8, dead0).sprinting === false &&
      canSprint(deadHungry) === false && moveSpeed(2.8, deadHungry).sprinting === false &&
      moveSpeed(0, alive).speed === 0 && moveSpeed(0, alive).sprinting === false,
      { alive: moveSpeed(2.8, alive), at20: moveSpeed(2.8, at20), dead: moveSpeed(2.8, dead0), zero: moveSpeed(0, alive) });

    // ---------------------------------------------------------------------
    // S2. Shared TerrainWalker (room.botWalkTo / activities.requestMove):
    // >20 sprints at 1.6x, exactly 20 and below walk; broadcasts agree.
    // ---------------------------------------------------------------------
    const BASE = 2.8;
    function walkRun(name, hunger, ticks = 12) {
      const r = boot(name);
      const rec = spawn(r, 'bot-walk', -30, 0);
      rec.player.hunger = hunger;
      const res = r.botWalkTo('bot-walk', { x: 30, z: 0 }, { speed: BASE });
      const samples = [];
      let x = rec.player.x;
      for (let i = 0; i < ticks; i++) {
        tick(r);
        samples.push({ dx: rec.player.x - x, x: rec.player.x, y: rec.player.y, z: rec.player.z, speed: rec.player.speed, sprinting: rec.player.sprinting, moving: rec.player.moving, hunger: rec.player.hunger });
        x = rec.player.x;
      }
      return { r, rec, res, samples };
    }
    const hiWalk = walkRun('sprint_terrain_hi', 100);
    const at20Walk = walkRun('sprint_terrain_at20', 20);
    const lowWalk = walkRun('sprint_terrain_low', 19.5);
    const hiD = hiWalk.samples.reduce((n, s) => n + s.dx, 0), atD = at20Walk.samples.reduce((n, s) => n + s.dx, 0), lowD = lowWalk.samples.reduce((n, s) => n + s.dx, 0);
    const allHi = hiWalk.samples.every((s) => s.moving === true && s.sprinting === true && near(s.speed, BASE * 1.6, 1e-9) && near(s.dx, BASE * 1.6 * DT, 1e-9) && near(s.y, FLAT, 1e-9));
    const allAt = at20Walk.samples.every((s) => s.moving === true && s.sprinting === false && near(s.speed, BASE, 1e-9) && near(s.dx, BASE * DT, 1e-9));
    const allLow = lowWalk.samples.every((s) => s.moving === true && s.sprinting === false && near(s.speed, BASE, 1e-9) && near(s.dx, BASE * DT, 1e-9));
    check('S2a shared TerrainWalker / walkto with hunger 100% sprints every tick: 2.8 m base pace becomes the player-equivalent 4.48 m/s (0.448 m per 100 ms tick) and replicates moving=true, sprinting=true',
      hiWalk.res.ok && hiWalk.res.status === 'following' && hiWalk.res.speed === BASE && allHi && near(hiD, 12 * BASE * 1.6 * DT, 1e-9) && near(hiWalk.rec.player.x, -30 + hiD, 1e-9),
      { res: { ok: hiWalk.res.ok, status: hiWalk.res.status, speed: hiWalk.res.speed }, allHi, hiD, first: hiWalk.samples[0], last: hiWalk.samples[hiWalk.samples.length - 1] });
    check('S2b shared TerrainWalker at exactly 20% hunger walks: no sprint flag, 2.8 m/s target (0.28 m per tick), zero speed boost; 19.5% behaves identically',
      at20Walk.res.ok && at20Walk.res.speed === BASE && allAt && near(atD, 12 * BASE * DT, 1e-9) && allLow && near(lowD, 12 * BASE * DT, 1e-9),
      { at20: { first: at20Walk.samples[0], last: at20Walk.samples.at(-1) }, low: { first: lowWalk.samples[0], last: lowWalk.samples.at(-1) } });
    check('S2c the sprint multiplier on live locomotion is the player 1.6x ratio, not a flat invented speed: measured 100%-hunger distance / exactly-20% distance = 1.6 exactly, and the walk API still reports the controller base pace (2.8)',
      near(hiD / atD, 1.6, 1e-9) && near(lowD, atD, 1e-9) && hiWalk.res.speed === BASE && hiWalk.r.botWalkState('bot-walk').speed === BASE &&
      near(hiWalk.rec.player.speed / at20Walk.rec.player.speed, 1.6, 1e-9),
      { hiD, atD, lowD, ratio: hiD / atD, stateSpeed: hiWalk.r.botWalkState('bot-walk').speed });
    const hiStates = statesOf(hiWalk.r, 'bot-walk');
    const atStates = statesOf(at20Walk.r, 'bot-walk');
    const hiMoving = hiStates.filter((m) => m.state.moving === true), atMoving = atStates.filter((m) => m.state.moving === true);
    check('S2d replicated player:state contract for remote avatars: every moving 100%-hunger state carries sprinting=true and speed=4.48 (>=12 broadcasts), while every 20%-hunger moving state carries sprinting=false and speed=2.8',
      hiMoving.length >= 12 && hiMoving.every((m) => m.state.sprinting === true && near(m.state.speed, BASE * 1.6, 1e-9)) &&
      atMoving.length >= 12 && atMoving.every((m) => m.state.sprinting === false && near(m.state.speed, BASE, 1e-9)),
      { hi: hiMoving.length, at: atMoving.length, hiLast: hiMoving.at(-1) && hiMoving.at(-1).state, atLast: atMoving.at(-1) && atMoving.at(-1).state });

    // ---------------------------------------------------------------------
    // S3. Threshold crossing during a long trip: sprint -> walk at 20 and the
    // player survival cost (10/min vs 1/min hunger+water); needs stay > 0 here.
    // ---------------------------------------------------------------------
    {
      const r = boot('sprint_crossing');
      const rec = spawn(r, 'bot-cross', -40, 0);
      const startHunger = 20.5, startWater = 100;
      rec.player.hunger = startHunger; rec.player.water = startWater;
      const res = r.botWalkTo('bot-cross', { x: 100, z: 0 }, { speed: BASE });
      let x = rec.player.x, sprintTicks = 0, walkTicks = 0, firstWalk = null, lastSprint = null, minHunger = Infinity;
      const bad = [];
      for (let i = 0; i < 600; i++) {
        const hBefore = rec.player.hunger;
        tick(r);
        const s = rec.player, dx = s.x - x; x = s.x;
        minHunger = Math.min(minHunger, s.hunger);
        if (!s.moving) continue;
        if (s.sprinting) {
          sprintTicks++;
          lastSprint = { tick: i + 1, hungerBefore: hBefore, hungerAfterDrain: s.hunger };
          if (!(near(dx, BASE * 1.6 * DT, 1e-9) && s.hunger > 20 && near(s.speed, BASE * 1.6, 1e-9))) bad.push({ i, dx, hunger: s.hunger, speed: s.speed });
        } else {
          walkTicks++;
          if (!firstWalk) firstWalk = { tick: i + 1, hungerBefore: hBefore, hungerAfterDrain: s.hunger, dx };
          if (!(near(dx, BASE * DT, 1e-9) && s.hunger <= 20 && near(s.speed, BASE, 1e-9))) bad.push({ i, dx, hunger: s.hunger, speed: s.speed });
        }
      }
      const p = rec.player;
      const hungerDelta = startHunger - p.hunger, waterDelta = startWater - p.water;
      check('S3a hunger 20.5%: the bot sprints at 4.48 m/s while its real hunger stays above 20, then the tick hunger reaches <=20 (from 20.015 -> 19.998 after 30 sprint ticks) it slows to the 2.8 m/s walk for the rest of the trip; no tick ever sprints at/below 20',
        res.ok && sprintTicks === 30 && walkTicks > 400 && firstWalk && near(firstWalk.hungerBefore, 20.015, 1e-6) && near(firstWalk.hungerAfterDrain, 19.9983333333, 1e-6) &&
        firstWalk.hungerAfterDrain <= 20 && lastSprint && lastSprint.hungerAfterDrain > 20 && near(lastSprint.hungerAfterDrain, 20.015, 1e-6) && bad.length === 0,
        { sprintTicks, walkTicks, firstWalk, lastSprint, bad: bad.slice(0, 5), res: res.ok });
      check('S3b trip ends exactly on the goal with moving=false, speed=0, sprinting=false and the final player:state broadcast agrees (no stale sprint flag at rest)',
        !r.agents.terrainWalker.isWalking('bot-cross') && near(p.x, 100, 1e-9) && near(p.z, 0, 1e-9) && near(p.y, FLAT, 1e-9) && p.moving === false && p.speed === 0 && p.sprinting === false &&
        (() => { const last = statesOf(r, 'bot-cross').at(-1); return !!last && last.state.moving === false && last.state.speed === 0 && last.state.sprinting === false; })(),
        { pos: [p.x, p.y, p.z], moving: p.moving, speed: p.speed, sprinting: p.sprinting, last: statesOf(r, 'bot-cross').at(-1) });
      check('S3c sprinting uses the real player hunger/water cost and nothing extra: over 60 s (600 ticks) both hunger and water lost exactly 30 sprint-rate ticks (10/min = 0.5) + 570 normal ticks (1/min = 0.95) = 1.45, the same amount for each; no 60/min invented cost and no stamina field exists',
        near(hungerDelta, waterDelta, 1e-9) && near(hungerDelta, 30 * (rules.SURVIVAL_RATES.sprintPerMinute / 60) * DT + 570 * (rules.SURVIVAL_RATES.normalPerMinute / 60) * DT, 1e-6) &&
        near(hungerDelta, 1.45, 1e-6) && near(p.water, startWater - hungerDelta, 1e-9) &&
        !Object.prototype.hasOwnProperty.call(p, 'stamina'),
        { hunger: p.hunger, water: p.water, hungerDelta, waterDelta, expected: '0.5 sprint + 0.95 normal = ~1.45' });
      check('S3d sprinting itself does not hurt the bot: both needs stay above zero (hunger ends at exactly 19.05), so zero-need exposure never triggers; health stayed 100 and alive stayed true',
        p.health === 100 && p.alive === true && minHunger > 19.0 && near(p.hunger, 19.05, 1e-6),
        { health: p.health, alive: p.alive, minHunger, hunger: p.hunger });
    }

    // ---------------------------------------------------------------------
    // S4. Arrival / idle: sprint flag is cleared on arrival, and idle drain
    // returns to the normal 1/min rate; sprint trip is 1.6x faster end-to-end.
    // ---------------------------------------------------------------------
    function arriveRun(name, hunger) {
      const r = boot(name);
      const rec = spawn(r, 'bot-arrive', -10, 0);
      rec.player.hunger = hunger;
      r.botWalkTo('bot-arrive', { x: 10, z: 0 }, { speed: BASE });
      let ticks = 0, maxDx = 0, lastX = rec.player.x, sprintMoves = 0, walkMoves = 0;
      while (r.agents.terrainWalker.isWalking('bot-arrive') && ticks < 200) {
        tick(r); ticks++;
        const dx = rec.player.x - lastX; lastX = rec.player.x;
        maxDx = Math.max(maxDx, dx);
        if (rec.player.moving) { if (rec.player.sprinting) sprintMoves++; else walkMoves++; }
      }
      return { r, rec, ticks, maxDx, sprintMoves, walkMoves };
    }
    const arrHi = arriveRun('sprint_arrive_hi', 100);
    const arrAt = arriveRun('sprint_arrive_at20', 20);
    const pArr = arrHi.rec.player;
    check('S4a a 20 m trip at hunger 100% completes in 45 ticks (44 moving+sprinting ticks, 1 arrival tick) vs 72 ticks at exactly 20% (71 moving+walking, 1 arrival) — end-to-end ratio 1.6, sprint 4.48 m/s / walk 2.8 m/s',
      arrHi.sprintMoves === 44 && arrHi.walkMoves === 0 && arrAt.walkMoves === 71 && arrAt.sprintMoves === 0 && arrHi.ticks === 45 && arrAt.ticks === 72 && near(arrAt.ticks / arrHi.ticks, 1.6, 1e-9) &&
      near(arrHi.maxDx, BASE * 1.6 * DT, 1e-9) && near(arrAt.maxDx, BASE * DT, 1e-9),
      { hi: { ticks: arrHi.ticks, sprintMoves: arrHi.sprintMoves, maxDx: arrHi.maxDx }, at20: { ticks: arrAt.ticks, walkMoves: arrAt.walkMoves, maxDx: arrAt.maxDx } });
    check('S4b on arrival the bot stands exactly on the goal with moving=false, speed=0, sprinting=false; the final broadcast agrees, and all moving broadcasts of the fed trip were sprinting=true/4.48',
      near(pArr.x, 10, 1e-9) && near(pArr.z, 0, 1e-9) && near(pArr.y, FLAT, 1e-9) && pArr.moving === false && pArr.speed === 0 && pArr.sprinting === false &&
      (() => {
        const st = statesOf(arrHi.r, 'bot-arrive'), last = st.at(-1), moving = st.filter((m) => m.state.moving === true);
        return moving.length >= 44 && moving.every((m) => m.state.sprinting === true && near(m.state.speed, BASE * 1.6, 1e-9)) && last && last.state.moving === false && last.state.speed === 0 && last.state.sprinting === false;
      })(),
      { pos: [pArr.x, pArr.y, pArr.z], moving: pArr.moving, speed: pArr.speed, sprinting: pArr.sprinting, last: statesOf(arrHi.r, 'bot-arrive').at(-1) });
    {
      const r = arrHi.r, rec = arrHi.rec, h0 = rec.player.hunger;
      let idleSprint = false, movedIdle = false;
      for (let i = 0; i < 10; i++) { tick(r); if (rec.player.sprinting) idleSprint = true; if (rec.player.moving || rec.player.speed) movedIdle = true; }
      const delta = h0 - rec.player.hunger;
      check('S4c after arrival 1.0 s of idle drains hunger at the normal 1/min rate (0.016667), not the sprint 10/min rate (0.16667): no stale sprint flag keeps charging sprint cost while standing',
        !idleSprint && !movedIdle && near(delta, 10 * DT / 60, 1e-9), { delta, expected: 10 * DT / 60, idleSprint, movedIdle });
    }

    // ---------------------------------------------------------------------
    // S5. WorkerRunner (workers, scouts, raiders, construction, discovery all
    // move through botRunScript -> WorkerRunner -> shared walker).
    // ---------------------------------------------------------------------
    function workerGoto(name, hunger) {
      const r = boot(name);
      const rec = spawn(r, 'bot-worker', -15, 0, { loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] } });
      rec.player.hunger = hunger;
      const started = r.botRunScript('bot-worker', { name: 'sprint goto', speed: BASE, steps: [{ type: 'goto', x: 15, z: 0, label: 'Go' }] });
      let ticks = 0, maxDx = 0, lastX = rec.player.x, sprintMoves = 0, walkMoves = 0, idleSprint = 0, overshoot = 0;
      while (ticks < 400) {
        const task = r.botTask('bot-worker');
        if (!task || task.status !== 'running') break;
        tick(r); ticks++;
        const dx = rec.player.x - lastX; lastX = rec.player.x;
        if (rec.player.moving) { maxDx = Math.max(maxDx, Math.abs(dx)); if (rec.player.sprinting) sprintMoves++; else walkMoves++; }
        if (rec.player.sprinting && !rec.player.moving) idleSprint++;
        if (rec.player.x > 15 + 1e-9) overshoot++;
      }
      return { r, rec, started, ticks, maxDx, sprintMoves, walkMoves, idleSprint, overshoot, task: r.botTask('bot-worker') };
    }
    const wHi = workerGoto('sprint_worker_hi', 100);
    const wAt = workerGoto('sprint_worker_at20', 20);
    check('S5a WorkerRunner goto (the path used by workers, scouts, raiders, construction and discovery) sprints at hunger>20: 30 m in 68 ticks (1 start tick + 67 movement ticks) at 0.448 m/tick vs 109 ticks (1 + 108) at 0.28 m/tick for exactly 20%; measured step ratio is 1.6, max step never exceeds sprintSpeed*dt and never overshoots the goal',
      wHi.started.ok && wHi.task.status === 'done' && wAt.task.status === 'done' &&
      wHi.sprintMoves === 66 && wHi.walkMoves === 0 && wAt.walkMoves === 107 && wAt.sprintMoves === 0 && wHi.ticks === 68 && wAt.ticks === 109 &&
      near(wHi.maxDx / wAt.maxDx, 1.6, 1e-9) && (wAt.ticks - wHi.ticks) === 41 &&
      near(wHi.maxDx, 0.448, 1e-9) && near(wAt.maxDx, 0.28, 1e-9) && wHi.overshoot === 0 && wHi.idleSprint === 0 && wAt.idleSprint === 0,
      { hi: { ticks: wHi.ticks, sprintMoves: wHi.sprintMoves, walkMoves: wHi.walkMoves, maxDx: wHi.maxDx, task: wHi.task && wHi.task.status }, at20: { ticks: wAt.ticks, sprintMoves: wAt.sprintMoves, walkMoves: wAt.walkMoves, maxDx: wAt.maxDx, task: wAt.task && wAt.task.status } });
    check('S5b worker run completes cleanly on the exact goal with sprint cleared and the real step result: goto done at x=15,z=0, player at (15,5,0), moving=false, speed=0, sprinting=false; fed run moving broadcasts all sprinting=true/4.48, 20% run all sprinting=false/2.8',
      (() => {
        const step = wHi.task.steps[0], stHi = statesOf(wHi.r, 'bot-worker'), stAt = statesOf(wAt.r, 'bot-worker');
        const hiM = stHi.filter((m) => m.state.moving === true), atM = stAt.filter((m) => m.state.moving === true), last = stHi.at(-1);
        return step.status === 'done' && step.result && near(step.result.x, 15, 1e-9) && near(step.result.y, FLAT, 1e-9) && near(step.result.z, 0, 1e-9) &&
          near(wHi.rec.player.x, 15, 1e-9) && near(wHi.rec.player.z, 0, 1e-9) && wHi.rec.player.moving === false && wHi.rec.player.speed === 0 && wHi.rec.player.sprinting === false &&
          hiM.length >= 66 && hiM.every((m) => m.state.sprinting === true && near(m.state.speed, 4.48, 1e-9)) &&
          atM.length >= 107 && atM.every((m) => m.state.sprinting === false && near(m.state.speed, BASE, 1e-9)) &&
          last && last.state.moving === false && last.state.speed === 0 && last.state.sprinting === false;
      })(),
      { result: wHi.task.steps[0].result, pos: [wHi.rec.player.x, wHi.rec.player.y, wHi.rec.player.z], flags: { moving: wHi.rec.player.moving, speed: wHi.rec.player.speed, sprinting: wHi.rec.player.sprinting }, hiStates: statesOf(wHi.r, 'bot-worker').filter((m) => m.state.moving).length, atStates: statesOf(wAt.r, 'bot-worker').filter((m) => m.state.moving).length });

    // Real timed action after a sprint arrival: the action bus stops the body
    // and clears `sprinting`; no sprint cost/flag leaks into the action.
    {
      const r = boot('sprint_worker_action');
      const rec = spawn(r, 'bot-act', -6, 0, { loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] } });
      rec.player.hunger = 100;
      const started = r.botRunScript('bot-act', { name: 'goto then equip', speed: BASE, steps: [{ type: 'goto', x: 4, z: 0 }, { type: 'equip', tool: 'pickaxe' }] });
      let ticks = 0, moveTicks = 0, sprintTicks = 0, busyTicks = 0, badBusy = 0, idleSprint = 0, sawArrival = false;
      while (ticks < 300) {
        const t = r.botTask('bot-act');
        if (!t || t.status !== 'running') break;
        tick(r); ticks++;
        if (r.agents.actions.isBusy('bot-act')) { busyTicks++; if (rec.player.sprinting || rec.player.moving || rec.player.speed) badBusy++; }
        if (rec.player.moving) { moveTicks++; if (rec.player.sprinting) sprintTicks++; }
        if (rec.player.sprinting && !rec.player.moving) idleSprint++;
        if (!r.agents.terrainWalker.isWalking('bot-act') && near(rec.player.x, 4, 1e-9)) sawArrival = true;
      }
      const task = r.botTask('bot-act');
      check('S5c chained work after sprint movement: the bot sprints the goto, arrives exactly at x=4, then the equip action stops the body (moving/speed/sprinting all false while actions.isBusy) and equips the real pickaxe; no idle tick keeps sprinting',
        started.ok && task.status === 'done' && task.steps.map((s) => s.status).join(',') === 'done,done' && rec.player.tool === 'pickaxe' &&
        sprintTicks === 22 && moveTicks === 22 && busyTicks >= 1 && badBusy === 0 && idleSprint === 0 && sawArrival && near(rec.player.x, 4, 1e-9) && rec.player.sprinting === false,
        { ticks, sprintTicks, moveTicks, busyTicks, badBusy, idleSprint, task: task && { status: task.status, steps: task.steps.map((s) => s.status) }, tool: rec.player.tool, pos: [rec.player.x, rec.player.z] });
    }

    // ---------------------------------------------------------------------
    // S6. Tactics controller: patrol/search/formation moves go through
    // TacticalRuntime._startMove -> activities.requestMove -> TerrainWalker,
    // so they inherit the same hunger-gated sprint with base speed 3.2.
    // ---------------------------------------------------------------------
    {
      const r = boot('sprint_tactics');
      const rec = spawn(r, 'bot-tac', -15, 0, { loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }, { id: 'rifle_bullets', count: 16 }] } });
      rec.player.hunger = 100;
      r.enableTactics({});
      const reg = r.registerFighter('bot-tac', { weapon: 'rifle', squadId: 'blue' });
      r.setSquadOrder('bot-tac', 'attack', {});
      r.agents.tactics.setPatrol('blue', [{ x: 15, z: 0 }], { loop: false });
      let ticks = 0, lastX = rec.player.x, sprintMoves = 0, walkMoves = 0, maxDx = 0, sawWalking = false;
      while (ticks < 200) {
        const st = r.agents.tactics.get('bot-tac');
        if (ticks > 0 && st && st.status === 'idle' && !r.agents.terrainWalker.isWalking('bot-tac')) break;
        tick(r); ticks++;
        const dx = rec.player.x - lastX; lastX = rec.player.x;
        if (r.agents.terrainWalker.isWalking('bot-tac')) sawWalking = true;
        if (rec.player.moving) { maxDx = Math.max(maxDx, Math.abs(dx)); if (rec.player.sprinting) sprintMoves++; else walkMoves++; }
      }
      const st = r.agents.tactics.get('bot-tac');
      check('S6 tactics patrol movement inherits sprint: the registered fighter walks its patrol point at base 3.2 -> 5.12 m/s (0.512 m/tick, every 30 m move tick sprinting=true) and stops at the goal with moving/speed/sprinting cleared and status back to idle',
        reg && reg.ok && sawWalking && sprintMoves === 58 && walkMoves === 0 && near(maxDx, 0.512, 1e-9) && near(rec.player.x, 15, 1e-9) && near(rec.player.z, 0, 1e-9) &&
        rec.player.moving === false && rec.player.speed === 0 && rec.player.sprinting === false && st && st.status === 'idle' && !r.agents.terrainWalker.isWalking('bot-tac'),
        { reg: reg && reg.ok, ticks, sprintMoves, walkMoves, maxDx, pos: [rec.player.x, rec.player.z], flags: { moving: rec.player.moving, speed: rec.player.speed, sprinting: rec.player.sprinting }, status: st && st.status });
    }

    // ---------------------------------------------------------------------
    // S7. Authored fixed routes (/spawnbot route, demo patrols) in
    // AgentRuntime.tick: hunger-gated sprint, arrival clear, and persistence.
    // ---------------------------------------------------------------------
    function routeRun(name, hunger, ticks = 8) {
      const r = boot(name);
      const rec = spawn(r, 'bot-route', -10, 0, { route: { points: [[-10, FLAT, 0], [10, FLAT, 0]], loop: false, speed: 2.4 } });
      rec.player.hunger = hunger;
      const samples = [];
      let x = rec.player.x;
      for (let i = 0; i < ticks; i++) {
        tick(r);
        samples.push({ dx: rec.player.x - x, speed: rec.player.speed, sprinting: rec.player.sprinting, moving: rec.player.moving, hunger: rec.player.hunger });
        x = rec.player.x;
      }
      return { r, rec, samples };
    }
    const rHi = routeRun('sprint_route_hi', 100);
    const rAt = routeRun('sprint_route_at20', 20);
    const rLow = routeRun('sprint_route_low', 19.5);
    const routeHiOk = rHi.samples.every((s) => s.moving === true && s.sprinting === true && near(s.speed, 2.4 * 1.6, 1e-9) && near(s.dx, 2.4 * 1.6 * DT, 1e-9));
    const routeAtOk = rAt.samples.every((s) => s.moving === true && s.sprinting === false && near(s.speed, 2.4, 1e-9) && near(s.dx, 2.4 * DT, 1e-9));
    const routeLowOk = rLow.samples.every((s) => s.moving === true && s.sprinting === false && near(s.speed, 2.4, 1e-9) && near(s.dx, 2.4 * DT, 1e-9));
    check('S7a authored fixed route (AgentRuntime.tick): hunger 100% moves at 2.4*1.6=3.84 m/s (0.384 m/tick, sprinting=true); exactly 20% and 19.5% walk at 2.4 m/s (0.24 m/tick, sprinting=false)',
      routeHiOk && routeAtOk && routeLowOk && near(rHi.rec.player.x, -10 + 8 * 0.384, 1e-9) && near(rAt.rec.player.x, -10 + 8 * 0.24, 1e-9),
      { hi: rHi.samples[0], at20: rAt.samples[0], low: rLow.samples[0] });
    // Finish both fed and 20% routes; check exact stop and broadcast flags.
    let rHiTicks = 8, rAtTicks = 8;
    while (rHi.rec.player.moving && rHiTicks < 200) { tick(rHi.r); rHiTicks++; }
    while (rAt.rec.player.moving && rAtTicks < 200) { tick(rAt.r); rAtTicks++; }
    const rHiStates = statesOf(rHi.r, 'bot-route'), rAtStates = statesOf(rAt.r, 'bot-route');
    check('S7b fixed route arrives exactly at (10,5,0), stops with moving=false/speed=0/sprinting=false, final broadcast agrees, 100% run finishes in 53 ticks vs 84 at 20% (1.58x end-to-end from 1.6x speed), and moving states replicate sprinting/speed per regime',
      near(rHi.rec.player.x, 10, 1e-9) && near(rHi.rec.player.y, FLAT, 1e-9) && near(rHi.rec.player.z, 0, 1e-9) && rHi.rec.player.moving === false && rHi.rec.player.speed === 0 && rHi.rec.player.sprinting === false &&
      near(rAt.rec.player.x, 10, 1e-9) && rAt.rec.player.moving === false && rAt.rec.player.speed === 0 && rAt.rec.player.sprinting === false &&
      rHiTicks === 53 && rAtTicks === 84 && rHiTicks < rAtTicks &&
      rHiStates.filter((m) => m.state.moving === true).every((m) => m.state.sprinting === true && near(m.state.speed, 3.84, 1e-9)) &&
      rAtStates.filter((m) => m.state.moving === true).every((m) => m.state.sprinting === false && near(m.state.speed, 2.4, 1e-9)) &&
      (() => { const a = rHiStates.at(-1), b = rAtStates.at(-1); return a && a.state.moving === false && a.state.sprinting === false && a.state.speed === 0 && b && b.state.moving === false && b.state.sprinting === false && b.state.speed === 0; })(),
      { hiTicks: rHiTicks, atTicks: rAtTicks, hiPos: [rHi.rec.player.x, rHi.rec.player.y, rHi.rec.player.z], atPos: [rAt.rec.player.x, rAt.rec.player.y, rAt.rec.player.z], hiLast: rHiStates.at(-1), atLast: rAtStates.at(-1) });

    // Persistence: export mid-sprint, restore into a fresh room; hunger is
    // kept (not reset to 100), the restored body does not claim sprinting
    // before moving, then resumes sprinting/walking from real hunger.
    {
      const src = boot('sprint_restore_src');
      const hi = spawn(src, 'bot-rhi', -10, 0, { route: { points: [[-10, FLAT, 0], [10, FLAT, 0]], loop: false, speed: 2.4 } });
      const lo = spawn(src, 'bot-rlo', -10, 4, { route: { points: [[-10, FLAT, 4], [10, FLAT, 4]], loop: false, speed: 2.4 } });
      hi.player.hunger = 100; lo.player.hunger = 20;
      for (let i = 0; i < 8; i++) tick(src);
      const savedHungerHi = hi.player.hunger, savedHungerLo = lo.player.hunger, savedXHi = hi.player.x, savedXLo = lo.player.x;
      const saved = src.exportState();
      const dst = boot('sprint_restore_dst', { activities: false });
      dst.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
      dst.restoreState(saved);
      dst.enableWorldView({ heightAt: flat, resources: [], trees: [], hemp: [], berries: [] });
      dst.enableActivities();
      const hi2 = dst.agents.get('bot-rhi'), lo2 = dst.agents.get('bot-rlo');
      const restoredHi = { hunger: hi2.player.hunger, moving: hi2.player.moving, speed: hi2.player.speed, sprinting: hi2.player.sprinting, x: hi2.player.x };
      const restoredLo = { hunger: lo2.player.hunger, moving: lo2.player.moving, speed: lo2.player.speed, sprinting: lo2.player.sprinting, x: lo2.player.x };
      tick(dst);
      const tick1 = { hiDx: hi2.player.x - savedXHi, hiSpeed: hi2.player.speed, hiSprint: hi2.player.sprinting, hiHunger: hi2.player.hunger,
        loDx: lo2.player.x - savedXLo, loSpeed: lo2.player.speed, loSprint: lo2.player.sprinting, loHunger: lo2.player.hunger };
      const hHi1 = hi2.player.hunger;
      tick(dst);
      const hiDrain2 = hHi1 - hi2.player.hunger;
      check('S7c export -> restore keeps real hunger (99.88 and 19.99, not reset to 100), starts the resumed body non-sprinting at its base pace, then sprinting resumes only for hunger>20 (0.384/tick, 3.84 m/s) while 20% walks 0.24/tick; the first resumed tick drains at normal rate, the next sprint tick at 10/min',
        near(restoredHi.hunger, savedHungerHi, 1e-12) && near(restoredHi.hunger, 99.8816666667, 1e-6) && near(restoredLo.hunger, savedHungerLo, 1e-12) && near(restoredLo.hunger, 19.9866666667, 1e-6) &&
        restoredLo.moving === true && restoredLo.sprinting === false && restoredLo.speed === 2.4 && near(restoredLo.x, savedXLo, 1e-12) &&
        restoredHi.moving === true && restoredHi.sprinting === false && restoredHi.speed === 2.4 && near(restoredHi.x, savedXHi, 1e-12) &&
        near(tick1.hiDx, 0.384, 1e-9) && tick1.hiSprint === true && near(tick1.hiSpeed, 3.84, 1e-9) &&
        near(tick1.loDx, 0.24, 1e-9) && tick1.loSprint === false && near(tick1.loSpeed, 2.4, 1e-9) &&
        near(savedHungerHi - tick1.hiHunger, 0.0016666667, 1e-9) && near(hiDrain2, 0.0166666667, 1e-9),
        { restoredHi, savedHungerHi, savedHungerLo, tick1, hiDrain2 });
    }

    // ---------------------------------------------------------------------
    // S8. Legacy arena NavigationRuntime (explicit enableNavigation rooms).
    // ---------------------------------------------------------------------
    {
      const r = boot('sprint_legacy', { activities: false });
      r.enableNavigation({ bounds: { minX: -15, maxX: 15, minZ: -12, maxZ: 12 }, cell: 1, heightAt: flat, agentRadius: 0.36, maxSlope: 1, obstacles: [] });
      const hi = spawn(r, 'bot-arena-hi', -8, -4);
      const lo = spawn(r, 'bot-arena-lo', -8, 4);
      hi.player.hunger = 100; lo.player.hunger = 20;
      const navHi = r.botNavigateTo('bot-arena-hi', { x: 8, z: -4 }, { speed: 2.4 });
      const navLo = r.botNavigateTo('bot-arena-lo', { x: 8, z: 4 }, { speed: 2.4 });
      let lastHi = hi.player.x, lastLo = lo.player.x, hiSprint = 0, loSprint = 0, hiWalk = 0, loWalk = 0, hiDxOk = true, loDxOk = true;
      for (let i = 0; i < 10; i++) {
        tick(r, 0.05);
        const dh = hi.player.x - lastHi, dl = lo.player.x - lastLo; lastHi = hi.player.x; lastLo = lo.player.x;
        if (hi.player.moving) { if (hi.player.sprinting) hiSprint++; else hiWalk++; if (!(near(dh, 2.4 * 1.6 * 0.05, 1e-9) && near(hi.player.speed, 3.84, 1e-9))) hiDxOk = false; }
        if (lo.player.moving) { if (lo.player.sprinting) loSprint++; else loWalk++; if (!(near(dl, 2.4 * 0.05, 1e-9) && near(lo.player.speed, 2.4, 1e-9))) loDxOk = false; }
      }
      let guard = 0;
      while ((r.agents.navigation.isNavigating('bot-arena-hi') || r.agents.navigation.isNavigating('bot-arena-lo')) && guard++ < 300) tick(r, 0.05);
      check('S8 legacy arena NavigationRuntime (enableNavigation rooms) also uses the shared hunger gate: fed bot moves at 2.4*1.6=3.84 m/s (0.192 m per 50 ms tick, sprinting=true) while exactly-20% bot walks 2.4 m/s (0.12 m/tick, sprinting=false), both arrive at (8,5,±4) with flags cleared',
        navHi.ok && navLo.ok && hiSprint === 10 && hiWalk === 0 && loWalk === 10 && loSprint === 0 && hiDxOk && loDxOk &&
        near(hi.player.x, 8, 1e-9) && near(hi.player.z, -4, 1e-9) && near(lo.player.x, 8, 1e-9) && near(lo.player.z, 4, 1e-9) &&
        hi.player.moving === false && hi.player.speed === 0 && hi.player.sprinting === false && lo.player.moving === false && lo.player.speed === 0 && lo.player.sprinting === false,
        { navHi: navHi.ok, navLo: navLo.ok, hiSprint, hiWalk, loSprint, loWalk, hiDxOk, loDxOk, hi: [hi.player.x, hi.player.y, hi.player.z, hi.player.moving, hi.player.speed, hi.player.sprinting], lo: [lo.player.x, lo.player.y, lo.player.z, lo.player.moving, lo.player.speed, lo.player.sprinting], guard });
    }

    // ---------------------------------------------------------------------
    // S10. Cancelling mid-sprint clears the replicated sprint flag (no stale
    // 10/min drain while standing) for the shared walker, a WorkerRunner run
    // and the legacy navigation mover.
    // ---------------------------------------------------------------------
    {
      const r = boot('sprint_cancel');
      const rec = spawn(r, 'bot-cancel', -30, 0);
      rec.player.hunger = 100;
      r.botWalkTo('bot-cancel', { x: 30, z: 0 }, { speed: BASE });
      for (let i = 0; i < 5; i++) tick(r);
      const moving = { x: rec.player.x, moving: rec.player.moving, sprinting: rec.player.sprinting, speed: rec.player.speed };
      const stop = r.botStopWalk('bot-cancel', 'probe_cancel');
      const stopped = { x: rec.player.x, moving: rec.player.moving, speed: rec.player.speed, sprinting: rec.player.sprinting, state: r.botWalkState('bot-cancel').status, reason: r.botWalkState('bot-cancel').reason };
      const h0 = rec.player.hunger;
      let idleMove = false, idleSprint = false;
      for (let i = 0; i < 10; i++) { tick(r); if (rec.player.moving || rec.player.speed) idleMove = true; if (rec.player.sprinting) idleSprint = true; }
      const idleDelta = h0 - rec.player.hunger;
      const last = statesOf(r, 'bot-cancel').at(-1);
      check('S10a cancelling the shared walker mid-sprint (5 ticks at 4.48 m/s) clears moving/speed/sprinting immediately, records cancelled, and the next 1.0 s stands still draining at the normal 1/min rate (0.016667), not sprint 10/min; the stop broadcast is non-sprinting',
        moving.moving === true && moving.sprinting === true && near(moving.speed, 4.48, 1e-9) && Math.abs(moving.x + 30) > 1 &&
        stop === true && stopped.state === 'cancelled' && stopped.reason === 'probe_cancel' && stopped.moving === false && stopped.speed === 0 && stopped.sprinting === false &&
        !idleMove && !idleSprint && near(idleDelta, 10 * DT / 60, 1e-9) && near(rec.player.x, stopped.x, 1e-12) &&
        last && last.state.moving === false && last.state.speed === 0 && last.state.sprinting === false,
        { moving, stopped, idleMove, idleSprint, idleDelta, last: last && last.state });
    }
    {
      const r = boot('sprint_worker_cancel');
      const rec = spawn(r, 'bot-wcancel', -15, 0, { loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
      rec.player.hunger = 100;
      r.botRunScript('bot-wcancel', { name: 'cancel mid sprint', speed: BASE, steps: [{ type: 'goto', x: 15, z: 0 }] });
      for (let i = 0; i < 6; i++) tick(r);
      const moving = { x: rec.player.x, moving: rec.player.moving, sprinting: rec.player.sprinting, speed: rec.player.speed };
      const c = r.botCancelTask('bot-wcancel', 'probe_cancel');
      const stopped = { moving: rec.player.moving, speed: rec.player.speed, sprinting: rec.player.sprinting, task: r.botTask('bot-wcancel').status, reason: r.botTask('bot-wcancel').reason };
      const h0 = rec.player.hunger;
      let idleMove = false, idleSprint = false;
      for (let i = 0; i < 10; i++) { tick(r); if (rec.player.moving || rec.player.speed) idleMove = true; if (rec.player.sprinting) idleSprint = true; }
      const idleDelta = h0 - rec.player.hunger;
      check('S10b cancelling a WorkerRunner goto mid-sprint clears the walk and flags (worker _finishRun/_cancelOwned): task cancelled, bot stands still draining at normal 1/min, never sprinting while idle',
        moving.moving === true && moving.sprinting === true && near(moving.speed, 4.48, 1e-9) &&
        c.ok === true && stopped.task === 'cancelled' && stopped.reason === 'probe_cancel' && stopped.moving === false && stopped.speed === 0 && stopped.sprinting === false &&
        !idleMove && !idleSprint && near(idleDelta, 10 * DT / 60, 1e-9) && near(rec.player.x, moving.x, 1e-12),
        { moving, c, stopped, idleMove, idleSprint, idleDelta });
    }
    {
      const r = boot('sprint_legacy_cancel', { activities: false });
      r.enableNavigation({ bounds: { minX: -15, maxX: 15, minZ: -12, maxZ: 12 }, cell: 1, heightAt: flat, agentRadius: 0.36, maxSlope: 1, obstacles: [] });
      const rec = spawn(r, 'bot-lcancel', -8, 0);
      rec.player.hunger = 100;
      r.botNavigateTo('bot-lcancel', { x: 8, z: 0 }, { speed: 2.4 });
      for (let i = 0; i < 6; i++) tick(r, 0.05);
      const moving = { x: rec.player.x, moving: rec.player.moving, sprinting: rec.player.sprinting, speed: rec.player.speed };
      const c = r.botStopNavigation('bot-lcancel', 'probe_cancel');
      const stopped = { moving: rec.player.moving, speed: rec.player.speed, sprinting: rec.player.sprinting, state: r.botNavigation('bot-lcancel').status };
      const h0 = rec.player.hunger;
      let idleSprint = false, idleMove = false;
      for (let i = 0; i < 10; i++) { tick(r, 0.05); if (rec.player.sprinting) idleSprint = true; if (rec.player.moving || rec.player.speed) idleMove = true; }
      const idleDelta = h0 - rec.player.hunger;
      check('S10c legacy NavigationRuntime.cancel mid-sprint clears the sprint flag too: bot stays put and drains at normal 1/min (10 ticks of 50 ms = 0.008333) instead of the sprint rate',
        moving.moving === true && moving.sprinting === true && near(moving.speed, 3.84, 1e-9) && c === true && stopped.state === 'cancelled' &&
        stopped.moving === false && stopped.speed === 0 && stopped.sprinting === false && !idleMove && !idleSprint && near(idleDelta, 10 * 0.05 / 60, 1e-9) && near(rec.player.x, moving.x, 1e-12),
        { moving, c, stopped, idleMove, idleSprint, idleDelta });
    }

    // ---------------------------------------------------------------------
    // S9. Death, low hunger clamping and the new bot zero-need policy:
    // server bots clamp needs at 0 but take no zero-need health damage.
    // ---------------------------------------------------------------------
    {
      const r = boot('sprint_death');
      const rec = spawn(r, 'bot-die', -15, 0);
      rec.player.hunger = 100;
      r.botRunScript('bot-die', { name: 'die run', speed: BASE, steps: [{ type: 'goto', x: 15, z: 0 }] });
      for (let i = 0; i < 5; i++) tick(r);
      const beforeDeath = { moving: rec.player.moving, sprinting: rec.player.sprinting, speed: rec.player.speed, health: rec.player.health, alive: rec.player.alive, hunger: rec.player.hunger, water: rec.player.water };
      // Lethal damage exactly the way Room combat records it on the player.
      rec.player.health = 0; rec.player.alive = false; rec.player.diedAt = Date.now();
      tick(r);
      const after1 = { moving: rec.player.moving, sprinting: rec.player.sprinting, speed: rec.player.speed, hunger: rec.player.hunger, health: rec.player.health, alive: rec.player.alive };
      for (let i = 0; i < 15; i++) tick(r);
      const after = { moving: rec.player.moving, sprinting: rec.player.sprinting, speed: rec.player.speed, hunger: rec.player.hunger, water: rec.player.water, health: rec.player.health, alive: rec.player.alive };
      const last = statesOf(r, 'bot-die').at(-1);
      const task = r.botTask('bot-die');
      check('S9a a bot killed mid-sprint (5 ticks at 4.48 m/s) stops: the dead branch clears moving/speed/sprinting, the worker run fails with reason dead, no further hunger/water drains while dead, and the last broadcast shows sprinting=false/alive=false',
        beforeDeath.moving === true && beforeDeath.sprinting === true && near(beforeDeath.speed, 4.48, 1e-9) && beforeDeath.alive === true && beforeDeath.health === 100 &&
        after1.moving === false && after1.sprinting === false && after1.speed === 0 && after1.alive === false && after1.health === 0 &&
        near(after1.hunger, beforeDeath.hunger, 1e-12) && near(after.hunger, beforeDeath.hunger, 1e-12) && near(after.water, beforeDeath.water, 1e-12) &&
        after.moving === false && after.sprinting === false && after.speed === 0 && after.health === 0 && after.alive === false &&
        task && task.status === 'failed' && task.reason === 'dead' && last && last.state.sprinting === false && last.state.moving === false && last.state.alive === false,
        { beforeDeath, after1, after, task: task && { status: task.status, reason: task.reason }, last: last && last.state });
    }
    {
      const r = boot('sprint_low');
      const rec = spawn(r, 'bot-low', -40, 0);
      rec.player.hunger = 0.4; rec.player.water = 100;
      const res = r.botWalkTo('bot-low', { x: 100, z: 0 }, { speed: BASE });
      let ticks = 0, anySprint = false, minHunger = Infinity, movedTicks = 0, badSpeed = 0;
      while (r.agents.terrainWalker.isWalking('bot-low') && ticks < 700) {
        tick(r); ticks++;
        if (rec.player.sprinting) anySprint = true;
        minHunger = Math.min(minHunger, rec.player.hunger);
        if (rec.player.moving) { movedTicks++; if (!near(rec.player.speed, BASE, 1e-9)) badSpeed++; }
      }
      const p = rec.player;
      check('S9b a starving-hungry bot (0.4% hunger) never sprints and takes NO zero-need health damage: walks the full 140 m at 2.8 m/s, hunger clamps to exactly 0 (never negative) at the end of tick 240, water keeps draining at the normal 1/min rate for the whole 50 s trip (~99.167), the remaining 260 ticks at zero hunger leave health at exactly 100 (previously 74 under the removed bot 1 hp/s drain), and the bot is still alive at the goal',
        res.ok && !anySprint && minHunger === 0 && p.hunger === 0 && near(p.water, 100 - ticks * DT / 60, 1e-9) && p.health === 100 && p.alive === true && badSpeed === 0 && movedTicks >= 495 &&
        !r.agents.terrainWalker.isWalking('bot-low') && near(p.x, 100, 1e-9) && p.moving === false && p.sprinting === false && p.speed === 0,
        { ticks, anySprint, minHunger, hunger: p.hunger, water: p.water, health: p.health, alive: p.alive, movedTicks, badSpeed, pos: [p.x, p.y, p.z] });
    }
  } catch (e) {
    check('probe completed without an unexpected exception', false, e && e.stack || String(e));
  } finally {
    for (const r of rooms) { try { clearInterval(r.timer); } catch (e) { /* ignore */ } }
  }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
