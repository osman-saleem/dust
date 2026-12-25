'use strict';
// Owner-feedback survival probe (items 5, 8, 9): deterministic, no server/browser.
//
//   C  shared Tool Cupboard radius 30 m / min separation 60 m, constant-driven
//      server gate + spacing (the old 50/100 values are explicitly rejected or
//      accepted differently at 40 m / 70 m), real Room deploy:add integration
//   F  shared fall-damage formula: <=3 m is safe, 6/9/12 m = 25/50/75, >=15 m
//      is lethal 100, linear in between, never above 100
//   Z  shared zero-need helpers: 1 hp/s total while hunger OR water is <=0,
//      both empty still 1/s, never below 0, exposure timing for coarse steps
//   K  the real client 17g-survival.js stage executed in a VM: zero-need
//      drain, starvation/dehydration/exposure causes, death at 100 s, coarse
//      advance == small ticks, respawn reset, and source wiring of 06/08
//   B  real AgentRuntime + Room bot ticks: 1 hp/s total, clamp at 0, death
//      cause, state broadcast, loot drop + roster removal, 100 s death boundary
//
// Run from the repository root: node dbg/owner_feedback_survival_unit.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const rules = require('../shared/game-rules');

const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 4000); } catch (e) { return String(detail); } })()));
}
const near = (a, b, eps = 1e-9) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const clone = (v) => JSON.parse(JSON.stringify(v));

const rooms = [];
const FLAT = 5;
const flat = () => FLAT;
let clock = 1_500_000;

// ---------------------------------------------------------------- C. Cupboard
{
  check('C1 shared rules set Tool Cupboard protection radius to 30 m and min separation to 60 m (= two touching 30 m circles)',
    rules.TOOL_CUPBOARD_RADIUS === 30 && rules.TOOL_CUPBOARD_MIN_SEPARATION === 60 &&
    rules.TOOL_CUPBOARD_MIN_SEPARATION === 2 * rules.TOOL_CUPBOARD_RADIUS, { radius: rules.TOOL_CUPBOARD_RADIUS, sep: rules.TOOL_CUPBOARD_MIN_SEPARATION });

  const rulesSrc = read('shared/game-rules.js');
  const deploySrc = read('client/stages/13-deployables.js');
  const roomSrc = read('server/room.js');
  const buildingSrc = read('client/stages/10-building-placement.js');
  check('C2 the client and server read the shared constants (no hard-coded 50/100 left): deployables/building comments and room comments all describe 30 m / 60 m',
    /const TOOL_CUPBOARD_RADIUS = 50;/.test(rulesSrc) === false && /const TOOL_CUPBOARD_RADIUS = 30;/.test(rulesSrc) &&
    /const TOOL_CUPBOARD_MIN_SEPARATION = 60;/.test(rulesSrc) &&
    /const TOOL_CUPBOARD_RADIUS = globalThis\.DustRules\.TOOL_CUPBOARD_RADIUS;/.test(deploySrc) &&
    /const TOOL_CUPBOARD_MIN_SEPARATION = globalThis\.DustRules\.TOOL_CUPBOARD_MIN_SEPARATION;/.test(deploySrc) &&
    !/50 m|100 m/.test(deploySrc.slice(deploySrc.indexOf('// ---- Tool Cupboard protection helpers'), deploySrc.indexOf('function sleepingBagOwnerId'))) &&
    !/50 m/.test(buildingSrc.slice(buildingSrc.indexOf('// Tool Cupboard protection'), buildingSrc.indexOf('// Tool Cupboard protection') + 420)) &&
    !/50 m protection|50 m circle|100 m;/.test(roomSrc) && /30 m protection circle/.test(roomSrc) && /closer than 60 m/.test(roomSrc),
    { radius: rules.TOOL_CUPBOARD_RADIUS, sep: rules.TOOL_CUPBOARD_MIN_SEPARATION });

  // Direct Room gate/spacing probes on one cupboard at the origin.
  const r = new Room('surv_cupboard_direct'); clearInterval(r.timer); rooms.push(r);
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: [], trees: [] });
  const cup = { uid: 'probe:c1', owner: 'probe', nid: 1, type: 'tool_cupboard', data: { x: 0, z: 0, base: 5.3, yaw: 0, supportType: 'foundation_sq' }, authorized: [] };
  r.world.deployables.set(cup.uid, cup);
  check('C3 covering circle is exactly 30 m: 29 m and the 30 m boundary are covered, 30.01 m / 40 m / 50 m are not; 40 m (inside the old 50 m circle) is now unprotected',
    r._coveringCupboards(29, 0).length === 1 && r._coveringCupboards(30, 0).length === 1 && r._coveringCupboards(30, 0)[0] === cup &&
    r._coveringCupboards(30.01, 0).length === 0 && r._coveringCupboards(40, 0).length === 0 && r._coveringCupboards(50, 0).length === 0 &&
    r._coveringCupboard(0, 29.99) === cup && r._coveringCupboard(21.22, 21.22) === null,
    { at29: r._coveringCupboards(29, 0).length, at30: r._coveringCupboards(30, 0).length, at3001: r._coveringCupboards(30.01, 0).length, at40: r._coveringCupboards(40, 0).length });
  check('C4 unauthorized build gate follows 30 m: refused at 10 m, 29 m and the 30 m boundary; allowed at 30.01 m, 40 m and 50 m (old radius no longer gates); an authorized id opens the 10 m point',
    r._cupboardGate('p1', 10, 0) === 'cupboard_unauthorized' && r._cupboardGate('p1', 29, 0) === 'cupboard_unauthorized' &&
    r._cupboardGate('p1', 30, 0) === 'cupboard_unauthorized' && r._cupboardGate('p1', 30.01, 0) === null &&
    r._cupboardGate('p1', 40, 0) === null && r._cupboardGate('p1', 50, 0) === null &&
    (() => { cup.authorized = ['p1']; const ok = r._cupboardGate('p1', 10, 0) === null && r._cupboardGate('p2', 10, 0) === 'cupboard_unauthorized'; cup.authorized = []; return ok; })(),
    { g10: r._cupboardGate('p1', 10, 0), g30: r._cupboardGate('p1', 30, 0), g3001: r._cupboardGate('p1', 30.01, 0), g40: r._cupboardGate('p1', 40, 0) });
  const at = (x, z) => !!r._cupboardSpacingConflict(x, z);
  check('C5 cupboard spacing follows 60 m: 59.99 m conflicts, exactly 60 m (also diagonal 36/48 and 0/60) is allowed, 70 m and 80 m (inside the old 100 m rule) are accepted, 40 m conflicts',
    at(59.99, 0) && !at(60, 0) && !at(36, 48) && !at(0, 60) && !at(70, 0) && !at(80, 0) && at(40, 0) && at(35.7, 47.6) && at(0, 59.5) &&
    r._cupboardSpacingConflict(40, 0) === cup,
    { at40: at(40, 0), at5999: at(59.99, 0), at60: at(60, 0), at70: at(70, 0), at80: at(80, 0) });
}

// Real Room deploy:add path: a second cupboard 70 m away is now accepted (old
// 100 m rule rejected it), while 59.5 m is rejected as cupboard_too_close.
{
  const r = new Room('surv_cupboard_ops'); clearInterval(r.timer); rooms.push(r);
  r.sent = []; const origBroadcast = r.broadcast.bind(r); r.broadcast = (m, ex) => { r.sent.push(m); return origBroadcast(m, ex); };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: [], trees: [] });
  const a = { id: 'surv0001', name: 'Owner', color: '#4f8fc0', guestId: 'surv0001', guestName: 'Owner', guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', remoteAddress: '127.0.0.1', sent: [], room: null, send(m) { this.sent.push(m); } };
  r.join(a); a.sent.length = 0;
  const inv = new Array(30).fill(null); for (let i = 0; i < 30; i++) inv[i] = null;
  inv[0] = { id: 'build_plan', count: 1 }; inv[1] = { id: 'wood', count: 9000 };
  a.profile.inventory = inv; a.player.x = 0; a.player.y = 5; a.player.z = 3; a.player.alive = true; a.player.health = 100; a.player.ready = true;
  const poly = (cx, cz) => [[cx - 1.5, cz - 1.5], [cx + 1.5, cz - 1.5], [cx + 1.5, cz + 1.5], [cx - 1.5, cz + 1.5]];
  const foundation = (nid, cx, cz, top = 5.3) => ({ type: 'foundation_sq', x: cx, z: cz, cx, cz, yaw: 0, top, bottom: top - 0.6, minY: top - 0.6, maxY: top, poly: poly(cx, cz) });
  for (const [nid, x] of [[1, 0], [2, 70], [3, 59.5]]) r.handleOp(a, { t: 'op', op: 'build:add', nid, d: foundation(nid, x, 2.5) });
  const last = (t) => { for (let i = a.sent.length - 1; i >= 0; i--) if (a.sent[i].t === t) return a.sent[i]; return null; };
  const cupOp = (nid, x) => r.handleOp(a, { t: 'op', op: 'deploy:add', nid, type: 'tool_cupboard', data: { hostNid: nid, x, z: 2.5, base: 5.3, yaw: 0, supportType: 'foundation_sq' } });
  cupOp(1, 0);
  const c1 = r.world.deployables.get(a.id + ':e1');
  cupOp(2, 70);
  const c2 = r.world.deployables.get(a.id + ':e2');
  const rejAfter2 = last('deploy:rejected');
  cupOp(3, 59.5);
  const rej3 = last('deploy:rejected');
  const cups = [...r.world.deployables.values()].filter((d) => d.type === 'tool_cupboard');
  check('C6 real room ops: foundation cupboard accepted; a SECOND cupboard 70 m away is accepted (allowed under 60 m, rejected under the old 100 m rule); one 59.5 m away is rejected cupboard_too_close with no record; authorized list starts empty',
    !!c1 && !!c2 && c1.authorized.length === 0 && c2.authorized.length === 0 && c1.data.x === 0 && c2.data.x === 70 &&
    r.world.builds.size === 3 && r.world.builds.has(a.id + ':b2') && r.world.builds.has(a.id + ':b3') &&
    rejAfter2 === null && last('deploy:add') && last('deploy:add').type === 'tool_cupboard',
    { c1: !!c1, c2: !!c2, builds: r.world.builds.size, rejAfter2 });
  check('C7 real room ops: the 59.5 m third cupboard is rejected by the server as cupboard_too_close (no record/e3, no item consumed), leaving exactly two cupboards at 0 m and 70 m',
    !!c1 && !!c2 && cups.length === 2 && !r.world.deployables.has(a.id + ':e3') && rej3 && rej3.reason === 'cupboard_too_close' && rej3.type === 'tool_cupboard' && rej3.nid === 3,
    { cups: cups.map((d) => d.data.x), rej3 });
}

// ---------------------------------------------------------------- F. Fall damage
{
  const dmg = rules.fallDamageForDrop;
  const pts = [[-20, 0], [0, 0], [1, 0], [2.5, 0], [2.999, 0], [3, 0], [6, 25], [9, 50], [12, 75], [15, 100], [15.0001, 100], [30, 100], [1000, 100], [1e9, 100]];
  check('F1 fall damage thresholds: <=3 m (one 3 m wall height) is 0; 6 m = 25, 9 m = 50, 12 m = 75; 15 m (five wall heights) and anything higher = lethal 100; never above 100',
    pts.every(([d, want]) => dmg(d) === want) && dmg(3.0001) > 0 && dmg(3.0001) < 0.001 && dmg(14.9999) > 99.999 && dmg(14.9999) < 100 &&
    dmg(Infinity) === 100 && dmg(NaN) === 0 && dmg(undefined) === 0 && dmg(-Infinity) === 0,
    pts.map(([d]) => [d, dmg(d)]).concat([[Infinity, dmg(Infinity)], [NaN, dmg(NaN)]]));
  let linOk = true, monoOk = true, capOk = true, prev = 0, bad = null;
  for (let i = 0; i <= 200; i++) {
    const drop = 3 + i * (15 - 3) / 200;
    const got = dmg(drop), want = 100 * (drop - 3) / (15 - 3);
    if (!near(got, want, 1e-9)) { linOk = false; bad = { drop, got, want }; break; }
    if (got < prev - 1e-12) monoOk = false;
    if (got > 100) capOk = false;
    prev = got;
  }
  const mid = [4.5, 7.5, 10.5, 13.5].map((d) => dmg(d));
  check('F2 fall damage is linear between 3 m and 15 m: 4.5/7.5/10.5/13.5 m = 12.5/37.5/62.5/87.5, 201 sampled drops match 100*(d-3)/12, the curve is monotonic and capped at 100',
    linOk && monoOk && capOk && mid.join(',') === '12.5,37.5,62.5,87.5' && near(dmg(3.5), 100 / 24, 1e-12) &&
    rules.FALL_DAMAGE.safeHeight === 3 && rules.FALL_DAMAGE.lethalHeight === 15 && rules.FALL_DAMAGE.maxDamage === 100 && Object.isFrozen(rules.FALL_DAMAGE),
    { linOk, monoOk, capOk, mid, bad });
  check('F3 shared fall constants: 3 m safe, 15 m lethal, 100 max; the 1.5 m half wall and the ~2.51 m normal player jump are well inside the safe zone, 5 wall heights is exactly lethal',
    rules.FALL_DAMAGE_SAFE_HEIGHT === 3 && rules.FALL_DAMAGE_LETHAL_HEIGHT === 15 && rules.FALL_DAMAGE_MAX === 100 &&
    dmg(rules.FALL_DAMAGE_SAFE_HEIGHT) === 0 && dmg(1.5) === 0 && dmg(2.5088) === 0 && dmg(5 * 3) === 100,
    { safe: dmg(3), jump: dmg(2.5088), lethal: dmg(15) });
}

// ---------------------------------------------------------------- Z. Zero-need helpers
{
  const active = (h, w) => rules.zeroNeedActive(h, w);
  check('Z1 zero-need trigger is hunger<=0 OR water<=0: 0 hunger only, 0 water only and both 0 are active; positive needs, 0.0001 and non-finite values are not',
    active(0, 100) && active(100, 0) && active(0, 0) && active(-5, 50) && active(50, -0.1) &&
    !active(0.0001, 100) && !active(100, 0.0001) && !active(100, 100) && !active(NaN, 100) && !active(100, NaN) && !active(undefined, undefined),
    { cases: [[0, 100], [100, 0], [0, 0], [0.0001, 100], [100, 100]].map(([h, w]) => [h, w, active(h, w)]) });
  check('Z2 drain is 1 hp/s TOTAL: hunger-only 1/s, water-only 1/s, both-zero still 1/s (never 2/s); no drain above zero; never more than remaining health',
    rules.ZERO_NEED_DRAIN_PER_SECOND === 1 &&
    rules.zeroNeedDrain(0, 100, 100, 1) === 1 && rules.zeroNeedDrain(100, 0, 100, 1) === 1 && rules.zeroNeedDrain(0, 0, 100, 1) === 1 &&
    rules.zeroNeedDrain(0, 0, 100, 10) === 10 && rules.zeroNeedDrain(0, 100, 100, 0.5) === 0.5 && rules.zeroNeedDrain(100, 100, 100, 60) === 0 &&
    rules.zeroNeedDrain(0.0001, 100, 100, 60) === 0 && rules.zeroNeedDrain(0, 0, 0.3, 1) === 0.3 && rules.zeroNeedDrain(0, 0, 0, 1) === 0 &&
    rules.zeroNeedDrain(0, 0, 100, 0) === 0 && rules.zeroNeedDrain(0, 0, 100, -1) === 0 && rules.zeroNeedDrain(0, 0, 100, 1e9) === 100 &&
    rules.zeroNeedDrain(0, 0, 0.1000000000001, 0.1) === 0.1000000000001,
    { one: rules.zeroNeedDrain(0, 100, 100, 1), both: rules.zeroNeedDrain(0, 0, 100, 1), capped: rules.zeroNeedDrain(0, 0, 0.3, 1), huge: rules.zeroNeedDrain(0, 0, 100, 1e9) });
  check('Z3 clean death causes: hunger-only -> starvation, water-only -> dehydration, both empty -> exposure, neither -> null',
    rules.zeroNeedDeathCause(0, 100) === 'starvation' && rules.zeroNeedDeathCause(100, 0) === 'dehydration' &&
    rules.zeroNeedDeathCause(0, 0) === 'exposure' && rules.zeroNeedDeathCause(0.01, 0.01) === null && rules.zeroNeedDeathCause(NaN, 100) === null,
    { h: rules.zeroNeedDeathCause(0, 100), w: rules.zeroNeedDeathCause(100, 0), both: rules.zeroNeedDeathCause(0, 0) });
  const exp = rules.zeroNeedExposureSeconds;
  check('Z4 exposure timing is exact for coarse deterministic steps: already-zero needs expose the whole span; from 0.5 hunger at 1/min exposure starts after 30 s, so advance(60) costs 30 hp; survival at 100/100 never exposes',
    exp(0, 0, 1 / 60, 60) === 60 && exp(0, 100, 1 / 60, 0.5) === 0.5 && exp(100, 0, 1 / 60, 10) === 10 &&
    exp(0.5, 100, 1 / 60, 60) === 30 && near(exp(0.5, 100, 1 / 60, 30), 0, 1e-12) && exp(0.5, 100, 1 / 60, 29.9) === 0 &&
    exp(0.05, 100, 1 / 60, 10) === 7 && exp(0.05, 0.02, 1 / 60, 10) === 8.8 && exp(100, 100, 1 / 60, 60) === 0 &&
    exp(0, 0, 1 / 60, 0) === 0 && exp(0, 0, 1 / 60, -5) === 0 && exp(0.01, 0.01, 1 / 60, 1) === 0.4,
    { a: exp(0, 0, 1 / 60, 60), b: exp(0.5, 100, 1 / 60, 60), c: exp(0.05, 100, 1 / 60, 10), d: exp(0.01, 0.01, 1 / 60, 1) });
}

// ------------------------------------------------- K. Real client 17g in a VM
// Executes the actual client stage against a minimal host whose damagePlayer
// mirrors 08's contract (clamp at 0, enter death at 0). The real browser path
// (HUD/death screen/sync/fall physics) is covered separately on the alt port.
const survivalSrc = read('client/stages/17g-survival.js');
const inputSrc = read('client/stages/06-player-input-physics.js');
const vitalsSrc = read('client/stages/08-inventory-vitals-ui.js');
const loopSrc = read('client/stages/17-loop-multiplayer.js');
function loadSurvivalStage() {
  const state = { hunger: 100, water: 100, health: 100, dead: false, deathCause: null, started: true, sprinting: false, dmg: [], renders: 0 };
  const sandbox = {
    DustRules: rules, Math, Date, JSON, Number, Object, Array, String, Boolean, Infinity, NaN, isFinite, console,
    get started() { return state.started; },
    get playerDead() { return state.dead; },
    get playerSprinting() { return state.sprinting; },
    get hunger() { return state.hunger; }, set hunger(v) { state.hunger = v; },
    get waterLevel() { return state.water; }, set waterLevel(v) { state.water = v; },
    get health() { return state.health; }, set health(v) { state.health = v; },
    get deathCause() { return state.deathCause; },
    get lastFall() { return null; },
    MAX_HUNGER: 100, MAX_WATER: 100,
    renderVitals() { state.renders++; },
    fallSnapshot() { return { active: false, last: null, stats: {} }; },
    resetFallTracking() {},
    simulateFallDrop() { return { ok: false, reason: 'stub' }; },
    damagePlayer(amount, cause = 'damage', options = null) {
      const n = Number(amount);
      if (state.dead) return { ok: false, applied: 0, health: state.health, dead: true, reason: 'dead' };
      if (!Number.isFinite(n) || n <= 0) return { ok: false, applied: 0, health: state.health, dead: false, reason: 'invalid' };
      const applied = Math.min(state.health, n);
      state.health = Math.max(0, state.health - applied);
      state.dmg.push({ amount: applied, cause, options: options || null });
      if (state.health <= 0) { state.health = 0; state.dead = true; state.deathCause = cause; }
      return { ok: true, applied, health: state.health, dead: state.dead };
    },
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(survivalSrc + '\n;globalThis.__api = survivalAPI; globalThis.__resetTransient = resetSurvivalTransient;', ctx, { filename: '17g-survival.js' });
  return { api: sandbox.__api, state };
}
{
  // Hunger only, water only, both: 10 s at zero costs exactly 10 hp, never 20.
  const h1 = loadSurvivalStage(); h1.api.setNeeds(0, 100); const s1 = h1.api.advance(10);
  check('K1 client 17g starvation: hunger 0 / water 100 for 10 s -> health 100->90, hunger 0, water 100-10/60, cause starvation, ONE damagePlayer call with {flash:false,sync:false}; still alive',
    s1.health === 90 && s1.hunger === 0 && near(s1.water, 100 - 10 / 60, 1e-9) && s1.alive === true && s1.dead === false &&
    s1.zeroNeed.active === true && s1.zeroNeed.cause === 'starvation' && s1.zeroNeed.last.exposureSeconds === 10 && s1.zeroNeed.last.healthLost === 10 &&
    h1.state.dmg.length === 1 && h1.state.dmg[0].amount === 10 && h1.state.dmg[0].cause === 'starvation' &&
    h1.state.dmg[0].options && h1.state.dmg[0].options.flash === false && h1.state.dmg[0].options.sync === false &&
    h1.api.lastZeroNeed && h1.api.lastZeroNeed.cause === 'starvation' && h1.api.stats.zeroNeedHealthLost === 10 && h1.api.stats.zeroNeedSeconds === 10,
    { s1: { health: s1.health, hunger: s1.hunger, water: s1.water, zero: s1.zeroNeed }, dmg: h1.state.dmg });
  const h2 = loadSurvivalStage(); h2.api.setNeeds(100, 0); const s2 = h2.api.advance(10);
  check('K2 client 17g dehydration: water 0 / hunger 100 for 10 s -> health 100->90, cause dehydration, hunger still 100-10/60',
    s2.health === 90 && near(s2.hunger, 100 - 10 / 60, 1e-9) && s2.water === 0 && s2.alive === true && s2.zeroNeed.cause === 'dehydration' &&
    h2.state.dmg.length === 1 && h2.state.dmg[0].cause === 'dehydration' && h2.state.dmg[0].amount === 10, { s2: { health: s2.health, hunger: s2.hunger, water: s2.water, zero: s2.zeroNeed }, dmg: h2.state.dmg });
  const h3 = loadSurvivalStage(); h3.api.setNeeds(0, 0); const s3 = h3.api.advance(10);
  check('K3 client 17g both needs zero: 10 s costs 10 hp (1 hp/s TOTAL, not 2/s), cause exposure, health 90 not 80',
    s3.health === 90 && s3.hunger === 0 && s3.water === 0 && s3.zeroNeed.cause === 'exposure' && h3.state.dmg.length === 1 && h3.state.dmg[0].amount === 10 && h3.state.dmg[0].cause === 'exposure',
    { health: s3.health, zero: s3.zeroNeed, dmg: h3.state.dmg });
  const h4 = loadSurvivalStage(); h4.api.setNeeds(0.5, 100); const a4 = h4.api.advance(10); const b4 = h4.api.advance(30);
  check('K4 client 17g exposure starts only when a need reaches 0: 0.5 hunger at normal 1/min; after 10 s health still 100 (hunger 0.333), after 30 more s (zero at 20 s, exposed 10 s) health is 90 with cause starvation',
    a4.health === 100 && near(a4.hunger, 0.5 - 10 / 60, 1e-9) && a4.zeroNeed.active === false && a4.zeroNeed.last === null &&
    near(b4.health, 90, 1e-9) && b4.hunger === 0 && b4.alive === true && b4.zeroNeed.cause === 'starvation' && near(b4.zeroNeed.last.exposureSeconds, 10, 1e-9) &&
    h4.state.dmg.length === 1 && near(h4.state.dmg[0].amount, 10, 1e-9),
    { a4: { health: a4.health, hunger: a4.hunger, zero: a4.zeroNeed }, b4: { health: b4.health, hunger: b4.hunger, zero: b4.zeroNeed }, dmg: h4.state.dmg });
  // Determinism: one coarse advance equals 600 real-sized 0.1 s ticks.
  const c = loadSurvivalStage(); c.api.setNeeds(0.5, 100); const coarse = c.api.advance(60);
  const f = loadSurvivalStage(); f.api.setNeeds(0.5, 100); for (let i = 0; i < 600; i++) f.api.advance(0.1);
  const fine = f.api.snapshot();
  check('K5 determinism: advance(60) from hunger 0.5 equals 600 x advance(0.1) (health 70 exactly, 30 s exposure = 30 hp, cause starvation); only ticks with real exposure call damagePlayer and totals match',
    coarse.health === 70 && near(fine.health, 70, 1e-6) && near(fine.health, coarse.health, 1e-6) &&
    near(coarse.zeroNeed.last.exposureSeconds, 30, 1e-9) && near(fine.stats.zeroNeedSeconds, 30, 1e-6) &&
    near(fine.stats.zeroNeedHealthLost, 30, 1e-6) && coarse.zeroNeed.last.healthLost === 30 && coarse.zeroNeed.cause === 'starvation' && fine.zeroNeed.cause === 'starvation' &&
    near(c.state.dmg.reduce((n, d) => n + d.amount, 0), 30, 1e-9) && near(f.state.dmg.reduce((n, d) => n + d.amount, 0), 30, 1e-6) &&
    f.state.dmg.length > 1 && f.state.dmg.length < 600 && c.state.dmg.length === 1 &&
    f.state.dmg.every((d) => d.cause === 'starvation' && d.options.flash === false && d.options.sync === false),
    { coarse: { health: coarse.health, zero: coarse.zeroNeed, stats: c.api.stats }, fine: { health: fine.health, zero: fine.zeroNeed, stats: fine.stats }, fineCalls: f.state.dmg.length });
  // 100 s death boundary; health never below 0, no damage after death, clean cause.
  const d = loadSurvivalStage(); d.api.setNeeds(0, 0); const d99 = d.api.advance(99); const d1 = d.api.advance(1); const callsAtDeath = d.state.dmg.length; const dAfter = d.api.advance(30);
  check('K6 death at exactly 100 s when both needs are 0 from full health: 99 s -> health 1, alive; +1 s -> health 0, dead, cause exposure; snapshots/vitals show dead and no damage is applied after death',
    d99.health === 1 && d99.alive === true && d99.dead === false && d99.zeroNeed.cause === 'exposure' &&
    d1.health === 0 && d1.alive === false && d1.dead === true && d1.deathCause === 'exposure' && d1.zeroNeed.cause === 'exposure' &&
    d.api.snapshot().alive === false && d.api.health === 0 && d.state.deathCause === 'exposure' &&
    d.state.dmg.every((x) => x.amount > 0) && near(d.state.dmg.reduce((n, x) => n + x.amount, 0), 100, 1e-9) &&
    dAfter.health === 0 && dAfter.alive === false && d.state.dmg.length === callsAtDeath && d.api.lastZeroNeed.cause === 'exposure' && d.api.lastZeroNeed.healthLost === 1,
    { d99: { health: d99.health, alive: d99.alive, zero: d99.zeroNeed }, d1: { health: d1.health, alive: d1.alive, cause: d1.deathCause, zero: d1.zeroNeed }, calls: d.state.dmg.length, totalApplied: d.state.dmg.reduce((n, x) => n + x.amount, 0) });
  const st = loadSurvivalStage(); st.api.setNeeds(0, 100); const stDead = st.api.advance(100);
  check('K7 starvation-only death from full health lands at 100 s with cause starvation and health 0 (water still positive); HUD values never negative',
    stDead.health === 0 && stDead.alive === false && stDead.dead === true && stDead.deathCause === 'starvation' && stDead.zeroNeed.cause === 'starvation' &&
    stDead.hunger === 0 && stDead.water > 0 && near(st.state.dmg.reduce((n, x) => n + x.amount, 0), 100, 1e-9) && st.api.health === 0,
    { health: stDead.health, cause: stDead.deathCause, hunger: stDead.hunger, water: stDead.water, total: st.state.dmg.reduce((n, x) => n + x.amount, 0) });
  // Respawn reset: fresh vitals + transient reset (as applyRespawnLocal does) stops exposure; next ticks stay safe.
  d.state.health = 100; d.state.hunger = 100; d.state.water = 100; d.state.dead = false; d.state.deathCause = null; d.state.dmg.length = 0;
  // Call the stage's own transient reset via a fresh VM context (exposed as __resetTransient).
  const dCtx = vm.createContext({
    DustRules: rules, Math, Date, JSON, Number, Object, Array, String, Boolean, Infinity, NaN, isFinite, console,
    get started() { return d.state.started; }, get playerDead() { return d.state.dead; }, get playerSprinting() { return d.state.sprinting; },
    get hunger() { return d.state.hunger; }, set hunger(v) { d.state.hunger = v; }, get waterLevel() { return d.state.water; }, set waterLevel(v) { d.state.water = v; },
    get health() { return d.state.health; }, set health(v) { d.state.health = v; }, get deathCause() { return d.state.deathCause; }, get lastFall() { return null; },
    MAX_HUNGER: 100, MAX_WATER: 100, renderVitals() {}, fallSnapshot() { return { active: false, last: null }; }, resetFallTracking() {}, simulateFallDrop() { return { ok: false }; },
    damagePlayer(amount, cause = 'damage', options = null) {
      const n = Number(amount); if (d.state.dead) return { ok: false, applied: 0, health: d.state.health, dead: true };
      if (!Number.isFinite(n) || n <= 0) return { ok: false, applied: 0, health: d.state.health, dead: false };
      const applied = Math.min(d.state.health, n); d.state.health = Math.max(0, d.state.health - applied); d.state.dmg.push({ amount: applied, cause, options: options || null });
      if (d.state.health <= 0) { d.state.health = 0; d.state.dead = true; d.state.deathCause = cause; } return { ok: true, applied, health: d.state.health, dead: d.state.dead };
    },
  });
  vm.runInContext(survivalSrc + '\n;globalThis.__api = survivalAPI; globalThis.__resetTransient = resetSurvivalTransient;', dCtx, { filename: '17g-survival.js' });
  dCtx.__resetTransient();
  const r0 = dCtx.__api.lastZeroNeed; const r1 = dCtx.__api.advance(10); const r2 = dCtx.__api.advance(600);
  check('K8 respawn reset: after a death, restoring 100/100/100 and calling the stage reset (as applyRespawnLocal does) clears the last exposure, and later ticks stay at full health with both needs drained above zero (10 s safe, 10 min still alive at 100 hp)',
    r0 === null && r1.health === 100 && r1.alive === true && r1.zeroNeed.active === false && r1.zeroNeed.last === null &&
    near(r1.hunger, 100 - 10 / 60, 1e-9) && near(r1.water, 100 - 10 / 60, 1e-9) &&
    r2.health === 100 && r2.alive === true && r2.hunger > 0 && r2.water > 0 && d.state.dmg.length === 0,
    { r0, r1: { health: r1.health, hunger: r1.hunger, water: r1.water, zero: r1.zeroNeed }, r2: { health: r2.health, hunger: r2.hunger, water: r2.water, alive: r2.alive }, dmg: d.state.dmg.length });

  // Death messages and client wiring (06 physics, 08 damage/death/respawn, 17g, 17-loop facade).
  check('K9 client death messages: starvation/dehydration/exposure/fall each have clean text; damagePlayer supports flash/sync suppression and respawn clears fall + survival transient state',
    /case 'starvation': return 'You starved\.';/.test(vitalsSrc) && /case 'dehydration': return 'You died of thirst\.';/.test(vitalsSrc) &&
    /case 'exposure': return 'Hunger and thirst claimed you\.';/.test(vitalsSrc) && /case 'fall': case 'fall_damage': return 'The fall was too much\.';/.test(vitalsSrc) &&
    /function damagePlayer\(amount, cause = 'damage', options = null\)/.test(vitalsSrc) && /const flash = !\(options && options\.flash === false\);/.test(vitalsSrc) &&
    /const sync = !\(options && options\.sync === false\);/.test(vitalsSrc) && /renderVitals\(flash\);/.test(vitalsSrc) && /else if \(sync && MP && !applyingRemote\) MP\.syncNow\(\);/.test(vitalsSrc) &&
    /if \(typeof resetFallTracking === 'function'\) resetFallTracking\(\);/.test(vitalsSrc) && /if \(typeof resetSurvivalTransient === 'function'\) resetSurvivalTransient\(\);/.test(vitalsSrc),
    { messages: ['starvation', 'dehydration', 'exposure', 'fall'].map((k) => new RegExp("case '" + k + "'").test(vitalsSrc)) });
  const jumpBlock = inputSrc.slice(inputSrc.indexOf("if (keys['Space'] && onGround && landPause <= 0)"), inputSrc.indexOf("if (keys['Space'] && onGround && landPause <= 0)") + 180);
  const ledgeBlock = inputSrc.slice(inputSrc.indexOf('} else if (pos.y - ground > SNAP_DIST) {'), inputSrc.indexOf('} else if (pos.y - ground > SNAP_DIST) {') + 200);
  const landBlock = inputSrc.slice(inputSrc.indexOf('} else if (pos.y <= ground) {'), inputSrc.indexOf('} else if (pos.y <= ground) {') + 320);
  const resolveBlock = inputSrc.slice(inputSrc.indexOf('function resolveFall(landingY)'), inputSrc.indexOf('// Deterministic diagnostics hook: lift the live player'));
  check('K10 client fall physics wiring (06): shared fallDamageForDrop; takeoff tracking on jump and walked-off ledge; generic airborne start; peak tracked; landing resolves the real drop through damagePlayer(damage, \'fall\'); dead/noclip/ladder clear tracking; deterministic simulateFallDrop hook',
    /const FALL_DAMAGE = globalThis\.DustRules\.FALL_DAMAGE;/.test(inputSrc) && /const fallDamageForDrop = globalThis\.DustRules\.fallDamageForDrop;/.test(inputSrc) &&
    /beginFallTracking\(pos\.y\)/.test(jumpBlock) && /beginFallTracking\(pos\.y\)/.test(ledgeBlock) && /resolveFall\(pos\.y\)/.test(landBlock) &&
    /if \(onGround\) resetFallTracking\(\);/.test(inputSrc) && /else if \(!fallTracking\) beginFallTracking\(pos\.y\);/.test(inputSrc) &&
    /if \(fallTracking && pos\.y > fallTracking\.peakY\) fallTracking\.peakY = pos\.y;/.test(inputSrc) &&
    /const damage = fallDamageForDrop\(drop\);/.test(resolveBlock) && /const drop = Math\.max\(0, t\.fromY - landingY\);/.test(resolveBlock) &&
    /damagePlayer\(damage, 'fall'\)/.test(resolveBlock) && /resetFallTracking\(\); \/\/ a corpse never/.test(inputSrc) &&
    /if \(noclipEnabled\) \{ resetFallTracking\(\)/.test(inputSrc) && /resetFallTracking\(\); \/\/ ladder climbing/.test(inputSrc) &&
    /function simulateFallDrop\(height, options = \{\}\)/.test(inputSrc) && /while \(!onGround && !playerDead && steps < maxSteps\) \{ updatePlayer\(step\); steps\+\+; \}/.test(inputSrc),
    { jump: /beginFallTracking/.test(jumpBlock), ledge: /beginFallTracking/.test(ledgeBlock), land: /resolveFall/.test(landBlock), fallDmg: /damagePlayer\(damage, 'fall'\)/.test(resolveBlock) });
  check('K11 client survival wiring (17g/17-loop): shared zero-need helpers drive updateSurvival, 17-loop exposes survivalAPI and vitals on __island, and the fall debug facade (dropFrom/last/config) is reachable via survival.fall',
    /const ZERO_NEED_DRAIN_PER_SECOND = globalThis\.DustRules\.ZERO_NEED_DRAIN_PER_SECOND;/.test(survivalSrc) &&
    /const exposure = zeroNeedExposureSeconds\(hungerBefore, waterBefore, rate, sec\);/.test(survivalSrc) &&
    /const damage = zeroNeedDrain\(hunger, waterLevel, health, exposure\);/.test(survivalSrc) &&
    /damagePlayer\(damage, cause, \{ flash: false, sync: false \}\)/.test(survivalSrc) &&
    /fall: fallAPI/.test(survivalSrc) && /dropFrom\(height, options = \{\}\) \{ return simulateFallDrop\(height, options\); \}/.test(survivalSrc) &&
    /window\.__island\.survival = survivalAPI;/.test(loopSrc) && /get vitals\(\) \{ return vitalsSnapshot\(\); \}/.test(loopSrc) &&
    /damagePlayer, respawnPlayer/.test(loopSrc),
    { api: /window\.__island\.survival = survivalAPI;/.test(loopSrc), fall: /fall: fallAPI/.test(survivalSrc) });
}

// ------------------------------------------------- B. Server bots (real runtime)
// Owner revamp: server bots drain hunger/water exactly like a human and clamp
// at zero, but they take NO zero-need health damage: an empty stomach/thirst
// never kills a bot, never drops its loot and never removes it from the
// roster. Food is handled at idle boundaries (real carried/foraged berries,
// see owner_feedback_bots_unit) and the human client's 1 hp/s zero-need rule is
// untouched (Z/K above + B7 below).
function bootBotRoom(name) {
  const r = new Room(name); clearInterval(r.timer); rooms.push(r);
  r.messages = []; r.broadcast = (m) => { r.messages.push(m); };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: [], trees: [], hemp: [], berries: [] });
  return r;
}
function tickBot(r, dt = 0.1) { clock += dt * 1000; r.agents.tick(clock, dt); }
function spawnBot(r, id, x, z, items) {
  const bot = r.spawnBot({ id, name: id, teamId: 'blue', position: [x, FLAT, z], loadout: { tool: 'rock', items: items || [{ id: 'rock', count: 1 }, { id: 'wood', count: 7 }] } });
  return bot ? r.agents.get(id) : null;
}
{
  // Hunger only: needs drain, no health damage.
  const r = bootBotRoom('surv_bot_hunger');
  const rec = spawnBot(r, 'bot-h', 0, 0); rec.player.hunger = 0; rec.player.water = 100;
  for (let i = 0; i < 10; i++) tickBot(r);
  check('B1 bot with hunger 0 / water 100: 10 x 0.1 s ticks drain water at the normal 1/min rate to ~99.983 and clamp hunger at 0, but health stays exactly 100 (no zero-need damage) and the bot stays alive',
    rec.player.health === 100 && rec.player.hunger === 0 && near(rec.player.water, 100 - 10 * 0.1 / 60, 1e-9) && rec.player.alive === true && r.agents.bots.has('bot-h') &&
    r.agents.events.filter((e) => e.type === 'survival:bot_died').length === 0,
    { health: rec.player.health, hunger: rec.player.hunger, water: rec.player.water, alive: rec.player.alive });
  // Both zero: still no health damage.
  const r2 = bootBotRoom('surv_bot_both');
  const rec2 = spawnBot(r2, 'bot-b', 0, 0); rec2.player.hunger = 0; rec2.player.water = 0;
  for (let i = 0; i < 50; i++) tickBot(r2);
  check('B2 bot with BOTH hunger and water at 0: 5 s keeps health exactly 100 (previously 95 under the 1 hp/s drain), both needs stay clamped at 0 and the bot is still alive',
    rec2.player.health === 100 && rec2.player.alive === true && rec2.player.hunger === 0 && rec2.player.water === 0 && r2.agents.bots.has('bot-b'),
    { health: rec2.player.health, alive: rec2.player.alive });
  // Zero needs with a tiny health pool: no death, no loot drop, no removal.
  const r3 = bootBotRoom('surv_bot_nodeath');
  const rec3 = spawnBot(r3, 'bot-d', 3, 4, [{ id: 'rock', count: 1 }, { id: 'wood', count: 7 }]);
  rec3.player.hunger = 0; rec3.player.water = 0; rec3.player.health = 0.25;
  const msg0 = r3.messages.length;
  const hp = []; for (let i = 0; i < 3; i++) { tickBot(r3); hp.push(rec3.player.health); }
  for (let i = 0; i < 600; i++) tickBot(r3);
  const diedEv = r3.agents.events.filter((e) => e.type === 'survival:bot_died');
  const diedMsgs = r3.messages.slice(msg0).filter((m) => m.t === 'player:state' && m.state && m.state.id === 'bot-d' && m.state.alive === false);
  const leave = r3.messages.slice(msg0).find((m) => m.t === 'player:leave' && m.id === 'bot-d');
  const drops = [...r3.world.drops.values()].filter((d) => d.owner === 'bot-d');
  check('B3 bot at hunger/water 0 with only 0.25 health: 60 s later health is still exactly 0.25 (never drained), alive stays true, it stays in the agents roster and world players, carries its rock+wood, no survival:bot_died event, no dead player:state broadcast, no player:leave and no loot drop',
    hp.length === 3 && hp.every((h) => h === 0.25) && rec3.player.health === 0.25 && rec3.player.alive === true &&
    diedEv.length === 0 && diedMsgs.length === 0 && !leave && drops.length === 0 &&
    r3.agents.bots.has('bot-d') && r3.world.players.has('bot-d') && rec3.inventory.filter(Boolean).some((s) => s.id === 'wood' && s.count === 7) && rec3.inventory.filter(Boolean).some((s) => s.id === 'rock'),
    { hp, survivedHealth: rec3.player.health, alive: rec3.player.alive, diedEv, diedMsgs: diedMsgs.length, leave: leave || null, drops: drops.map((d) => ({ id: d.id, count: d.count })), has: r3.agents.bots.has('bot-d') });
  // Water-only zero: no dehydration death either.
  const r4 = bootBotRoom('surv_bot_water');
  const rec4 = spawnBot(r4, 'bot-w', 3, 4, [{ id: 'rock', count: 1 }, { id: 'wood', count: 7 }]);
  rec4.player.hunger = 100; rec4.player.water = 0; rec4.player.health = 0.05;
  const msg4 = r4.messages.length;
  for (let i = 0; i < 200; i++) tickBot(r4);
  const ev4 = r4.agents.events.filter((e) => e.type === 'survival:bot_died');
  const dead4 = r4.messages.slice(msg4).find((m) => m.t === 'player:state' && m.state && m.state.id === 'bot-w' && m.state.alive === false);
  check('B4 bot with water 0 / hunger 100 and 0.05 health: 20 s later health is still 0.05 and the bot is alive in the roster; no dehydration death, no dead-state broadcast, no dropped wood and no removal',
    ev4.length === 0 && !dead4 && rec4.player.health === 0.05 && rec4.player.alive === true && r4.agents.bots.has('bot-w') && r4.world.players.has('bot-w') &&
    [...r4.world.drops.values()].every((d) => d.owner !== 'bot-w') && rec4.inventory.filter(Boolean).some((s) => s.id === 'wood' && s.count === 7),
    { ev4, dead4: dead4 || null, health: rec4.player.health, alive: rec4.player.alive, drops: [...r4.world.drops.values()].map((d) => ({ id: d.id, count: d.count })) });
  // Full 100 s at zero: old rule died on this boundary; new rule is untouched.
  const r5 = bootBotRoom('surv_bot_100');
  const rec5 = spawnBot(r5, 'bot-100', 0, 0, [{ id: 'rock', count: 1 }]); rec5.player.hunger = 0; rec5.player.water = 0;
  for (let i = 0; i < 1000; i++) tickBot(r5);
  const ev5 = r5.agents.events.filter((e) => e.type === 'survival:bot_died');
  check('B5 a bot at zero needs from full health survives 100 s with health exactly 100 and alive true (the old 100 s exposure death boundary is gone for bots); both needs remain 0, it stays in the roster and no survival:bot_died event exists',
    rec5.player.health === 100 && rec5.player.alive === true && rec5.player.hunger === 0 && rec5.player.water === 0 &&
    r5.agents.bots.has('bot-100') && r5.world.players.has('bot-100') && ev5.length === 0,
    { health: rec5.player.health, alive: rec5.player.alive, has: r5.agents.bots.has('bot-100'), ev5 });
  // Hunger-only zero at low health: still no starvation death.
  const r6 = bootBotRoom('surv_bot_starve');
  const rec6 = spawnBot(r6, 'bot-s', 0, 0, [{ id: 'rock', count: 1 }]); rec6.player.hunger = 0; rec6.player.water = 100; rec6.player.health = 0.05;
  for (let i = 0; i < 100; i++) tickBot(r6);
  const ev6 = r6.agents.events.filter((e) => e.type === 'survival:bot_died');
  check('B6 bot out of hunger only (water still positive) at 0.05 health stays alive at 0.05 health for 10 s: no starvation death, no removal, no survival:bot_died event; a bot with positive needs never enters any zero-need death path either',
    ev6.length === 0 && rec6.player.health === 0.05 && rec6.player.alive === true && r6.agents.bots.has('bot-s') && rec6.player.hunger === 0,
    { ev6, health: rec6.player.health, alive: rec6.player.alive, has: r6.agents.bots.has('bot-s') });
  // Policy boundary: bots take no zero-need damage, humans still do (1 hp/s total).
  const runtimeSrc = read('server/agents/runtime.js');
  const botHungerBlock = runtimeSrc.slice(runtimeSrc.indexOf('Bots are alive game actors too'), runtimeSrc.indexOf('if (!p.alive || !(p.health > 0)) {'));
  check('B7 policy split: the shared human zero-need rule is unchanged (hunger 0 or water 0 or both -> 1 hp/s total: 10 s from full = 10 hp; helpers still exported and used by client 17g), while the server bot hunger block only drains/clamps needs and contains no zero-need damage, death, loot-drop or bot-removal path',
    rules.zeroNeedDrain(0, 100, 100, 10) === 10 && rules.zeroNeedDrain(100, 0, 100, 10) === 10 && rules.zeroNeedDrain(0, 0, 100, 10) === 10 &&
    rules.zeroNeedDrain(0, 0, 100, 1) === 1 && rules.ZERO_NEED_DRAIN_PER_SECOND === 1 &&
    /zeroNeedExposureSeconds\(hungerBefore, waterBefore, rate, sec\)/.test(read('client/stages/17g-survival.js')) &&
    /zeroNeedDrain\(hunger, waterLevel, health, exposure\)/.test(read('client/stages/17g-survival.js')) &&
    botHungerBlock.length > 80 && !/rules\\.zeroNeed/.test(botHungerBlock) && !/bot_died/.test(botHungerBlock) && !/removeBot/.test(botHungerBlock) && !/dropItems/.test(botHungerBlock) && !/p\.health\s*-=/.test(botHungerBlock),
    { humanDrain: [rules.zeroNeedDrain(0, 100, 100, 10), rules.zeroNeedDrain(100, 0, 100, 10), rules.zeroNeedDrain(0, 0, 100, 10)], botBlock: botHungerBlock.slice(0, 500) });
}

// ---------------------------------------------------------------- summary
const failed = checks.filter((c) => !c).length;
console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
for (const r of rooms) { try { clearInterval(r.timer); } catch (e) { /* ignore */ } }
process.exit(failed ? 1 : 0);
