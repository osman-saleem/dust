'use strict';
// Approach-planning CPU probe (owner-feedback revamp, perf task-9).
//
// The owner reported 6-bot construction crews are far too slow. Profiling
// showed nav-world.findPath dominating, driven by activities.chooseApproach:
// every approach decision ran up to 12 stance bearings x 3 standoff rings = 36
// A* queries and still compared all 12 bearings of a ring even after one good
// stance was found. The pathological case is a roof half_wall stance at
// y = roof-top - 3: several bearings snap to an unreachable upper-storey graph
// component, each of which used to exhaust the local A* before falling back.
//
// This probe is deterministic and needs no server/browser:
//   1. materialises a real 6-bot generated "tower" base (115 pieces, 3 required
//      furnaces, 12 roof half-wall parapets, doors, chest, bag, cupboard) and
//      builds the exact construction/worker approach calls (buildLayout params
//      for every part type + placement/container/door reach/standoff/standY +
//      interior acceptGoal predicates);
//   2. runs a cold chooseApproach battery from two crew positions and checks
//      every returned stance against the contract (acceptGoal, body fit,
//      standY surface, ring tolerance, avoidPoly, reach);
//   3. repeats the battery: identical picks must come from the short-lived
//      path memo with zero extra nav-world.findPath queries;
//   4. advances the fake clock past the memo TTL and proves it recomputes the
//      same picks;
//   5. opens a real door (new NavWorld revision) and proves the memo is reset
//      and the new picks stay valid;
//   6. checks the all-rejected failure path (acceptGoal always false): every
//      ring is still searched, the call fails honestly and a repeat is cached.
//
// `--reference` additionally runs the pre-optimization exhaustive 12-angle x
// 3-ring algorithm on the same fixture and asserts exact parity of which
// (bot, target) pairs have a stance and which ring wins, and prints both
// path-query totals and wall times.
// `--baseline-report` only skips the optimization assertions so the same probe
// can be pointed at the old code (or a pristine git-archive copy) to record
// baseline numbers.
// `--verbose` prints per-kind metrics.
//
// Usage (from repository root):
//   node dbg/owner_feedback_perf_unit.js
//   node dbg/owner_feedback_perf_unit.js --reference
//   node dbg/owner_feedback_perf_unit.js --verbose
//   node dbg/owner_feedback_perf_unit.js --baseline-report
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const { buildLayout } = require('../server/agents/worker');
const blueprints = require('../server/base-blueprints');
const construction = require('../server/agents/construction');
const actions = require('../server/agents/actions');
const interior = require('../server/agents/interior');

const FLAT = 5, flat = () => FLAT;
const TICK_MS = 100;
const BOT_INDEXES = [0, 2];
const args = process.argv.slice(2);
const flag = (name) => args.includes('--' + name);
const arg = (name, fallback) => { const p = '--' + name + '='; const hit = args.find((a) => a.startsWith(p)); return hit === undefined ? fallback : hit.slice(p.length); };
const REFERENCE = flag('reference');
const BASELINE_REPORT = flag('baseline-report');
const VERBOSE = flag('verbose');

const realNow = Date.now;
let fakeNow = 1900000000000;
Date.now = () => fakeNow;
function advance(ms) { fakeNow += ms; }

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok });
  let text = '';
  if (!ok) { try { text = ' | ' + JSON.stringify(detail).slice(0, 4000); } catch (e) { text = ' | ' + String(detail); } }
  console.log((ok ? 'PASS ' : 'FAIL ') + name + text);
}
const round = (n, d = 2) => { const p = Math.pow(10, d); return Math.round(n * p) / p; };
const near = (a, b, eps) => Math.abs(a - b) <= eps;

// ---- deterministic real fixture: 6-bot generated tower ---------------------
function buildTowerFixture() {
  const room = new Room('perf_approach_tower');
  clearInterval(room.timer);
  room.broadcast = () => {};
  room.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  room.enableWorldView({ heightAt: flat, resources: [], trees: [], hemp: [], berries: [] });
  room.enableActivities();
  const blueprint = blueprints.generateBlueprint({ style: 'tower', seed: 'perf-tower', crewSize: 6 });
  const fit = construction.fitBlueprintToSite(blueprint, { x: 0, z: 0 }, { sampler: flat });
  if (!fit.ok) throw new Error('tower fixture did not fit: ' + fit.reason);
  const placement = fit.placement;
  const made = blueprints.materializeBlueprint(blueprint, { ...placement, baseY: placement.baseY, owner: 'fixture', now: 0 });
  for (const b of made.builds) room.world.builds.set(b.uid, b);
  for (const d of made.deployables) room.world.deployables.set(d.uid, d);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const b of made.builds) for (const pt of b.d.poly || []) { minX = Math.min(minX, pt[0]); maxX = Math.max(maxX, pt[0]); minZ = Math.min(minZ, pt[1]); maxZ = Math.max(maxZ, pt[1]); }
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  const radius = Math.hypot(maxX - minX, maxZ - minZ) / 2 + 4.5;
  const bots = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    const id = 'bot-' + (i + 1);
    const spawned = room.spawnBot({ id, name: id, teamId: 'blue', position: [cx + Math.cos(a) * radius, flat(), cz + Math.sin(a) * radius], yaw: 0, loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }] } });
    bots.push(spawned ? room.agents.get(spawned.id) : null);
  }
  // ---- targets built exactly like the real construction / worker callers --
  const uidByPart = new Map(made.builds.map((b) => [b.blueprintPartId, b.uid]));
  const targets = [];
  const botPlayer = bots[0].player;
  for (const part of blueprint.parts) {
    const exp = blueprints.worldDescriptor(part, placement, placement.baseY);
    let step;
    if (part.role === 'foundation') step = { type: 'build', piece: part.type, x: exp.x, z: exp.z, yaw: exp.yaw, top: exp.top };
    else if (part.role === 'wall') step = { type: 'build', piece: part.type, hostUid: uidByPart.get(part.support.partId), edge: part.d.e };
    else if (part.role === 'half_wall') {
      const hostPart = blueprint.parts.find((q) => q.id === part.support.partId);
      step = { type: 'build', piece: 'half_wall', hostUid: uidByPart.get(part.support.partId), edge: part.d.e };
      if (hostPart && hostPart.role === 'slab' && hostPart.slabRole === 'roof') step.roof = true;
    } else if (part.role === 'slab') step = { type: 'build', piece: part.type, hostUid: uidByPart.get(part.support.partId), x: exp.x, z: exp.z, yaw: exp.yaw };
    else if (part.role === 'stairs') step = { type: 'build', piece: part.type, hostUid: uidByPart.get(part.support.partId), yaw: exp.yaw };
    else continue;
    const host = step.hostUid ? room.world.builds.get(step.hostUid) : null;
    const layout = buildLayout(step, host, botPlayer);
    if (!layout) continue;
    targets.push({ key: 'part:' + part.id, kind: 'build:' + part.type + ':' + part.role, label: part.type + '/' + part.role + '#' + part.nid, tx: layout.tx, tz: layout.tz, point: layout.point,
      reach: 8.0, standoff: 2.2, standY: layout.standY, ...(Array.isArray(layout.avoidPoly) ? { avoidPoly: layout.avoidPoly, avoidMargin: layout.avoidMargin } : {}), autoDoors: true });
  }
  const recBySlot = new Map(made.deployables.map((d) => [d.blueprintSlotId, d]));
  for (const slot of blueprint.slots) {
    if (!slot.required) continue;
    const rec = recBySlot.get(slot.id); if (!rec) continue;
    const d = rec.data, x = Number(d.x), z = Number(d.z), base = Number(d.base);
    if (rec.type === 'door') {
      targets.push({ key: 'slot:' + slot.id, kind: 'place:door', label: 'door/' + slot.id, tx: x, tz: z, point: [x, base + 1, z], reach: 4.0, standoff: 1.7, standY: base, autoDoors: true });
      continue;
    }
    if (slot.ground) targets.push({ key: 'slot:' + slot.id, kind: 'place:' + rec.type, label: rec.type + '/place', tx: x, tz: z, point: [x, base + 0.5, z], reach: 8.0, standoff: actions.placeStandoff(rec.type), standY: base, autoDoors: true });
    if (rec.type === 'chest' || rec.type === 'small_chest') {
      targets.push({ key: 'workchest:' + slot.id, kind: 'work:chest', label: rec.type + '/withdraw', tx: x, tz: z, point: [x, base + 0.4, z], reach: 4.6, standoff: 1.4, standY: base, autoDoors: true,
        acceptGoal: (pt) => interior.isPointInside(room, rec, pt) });
    } else if (rec.type === 'furnace') {
      targets.push({ key: 'workfurnace:' + slot.id, kind: 'work:furnace', label: 'furnace/work', tx: x, tz: z, point: [x, base + 0.5, z], reach: 8.0, standoff: 1.8, standY: base, autoDoors: true,
        acceptGoal: (pt) => interior.isPointInside(room, rec, pt) });
    }
  }
  return { room, blueprint, placement, bots, targets };
}

function pickTargets(env) {
  const byKind = new Map();
  for (const t of env.targets) { if (!byKind.has(t.kind)) byKind.set(t.kind, []); byKind.get(t.kind).push(t); }
  const chosen = [], seenKeys = new Set();
  const add = (t, tag) => { if (!t || seenKeys.has(t.key)) return; seenKeys.add(t.key); chosen.push({ ...t, tag: tag || t.label }); };
  // one of every blueprint part family / interaction type
  for (const kind of ['build:foundation_sq:foundation', 'build:foundation_tri:foundation', 'build:floor_sq:slab', 'build:floor_tri:slab', 'build:u_stairs:stairs', 'build:l_stairs:stairs', 'build:stairs:stairs',
    'place:door', 'place:chest', 'place:small_chest', 'place:furnace', 'place:sleeping_bag', 'place:tool_cupboard', 'work:chest', 'work:furnace']) {
    const list = byKind.get(kind) || [];
    if (kind === 'place:furnace') { for (const t of list.slice(0, 2)) add(t); } else add(list[0]);
  }
  // walls spread around the hull; half-wall parapets at both ends of the roof run
  const walls = byKind.get('build:wall:wall') || [];
  for (const i of [0, Math.floor(walls.length / 3), Math.floor((2 * walls.length) / 3), walls.length - 1]) add(walls[i], 'wall#' + i + '@' + walls[i].tx.toFixed(0) + ',' + walls[i].tz.toFixed(0));
  const hws = byKind.get('build:half_wall:half_wall') || [];
  for (const i of [0, Math.floor(hws.length / 2), hws.length - 1]) add(hws[i], 'half_wall#' + i);
  // one guaranteed-unusable stance query: acceptGoal rejects every candidate,
  // so all 12 bearings x 3 rings must be exhausted and cached for the repeat.
  const rejectWall = walls[Math.max(0, walls.length - 2)];
  if (rejectWall) chosen.push({ ...rejectWall, key: 'reject-all', tag: 'reject-all', kind: 'reject-all', acceptGoal: () => false });
  return chosen;
}

function optionsFor(t) {
  const o = { autoDoors: t.autoDoors !== false };
  if (Array.isArray(t.avoidPoly)) { o.avoidPoly = t.avoidPoly; o.avoidMargin = t.avoidMargin; }
  if (typeof t.acceptGoal === 'function') o.acceptGoal = t.acceptGoal;
  return o;
}

// ---- optimized call through the public activities API ----------------------
function runBattery(env, botIndexes, targets) {
  const { room, bots } = env;
  const acts = room.agents.activities;
  const t0 = process.hrtime.bigint();
  const results = [];
  for (const bi of botIndexes) {
    const rec = bots[bi];
    for (const t of targets) {
      const world = room.getNavWorld();
      const q0 = world.stats.queries;
      const t0One = process.hrtime.bigint();
      const pick = acts.chooseApproach(rec, t.tx, t.tz, t.point, t.reach, t.standoff, t.standY, optionsFor(t));
      results.push({ bi, target: t, pick, pathCalls: world.stats.queries - q0, ms: Number(process.hrtime.bigint() - t0One) / 1e6 });
    }
  }
  return { ms: Number(process.hrtime.bigint() - t0) / 1e6, results };
}

// ---- literal pre-optimization algorithm, for parity evidence --------------
// Same 12 bearings (east first) x 3 rings, same validations, same score, same
// "inner ring wins" break. Used only with --reference.
function legacyChooseApproach(env, rec, t) {
  const room = env.room, world = room.getNavWorld(), overlay = room.getTerrainObstacleOverlay();
  const reservedDoorUids = room.agents.activities.walker()._reservedDoorsFor(rec.id);
  const p = rec.player, start = { x: p.x, y: p.y, z: p.z };
  const options = optionsFor(t);
  const acceptGoal = typeof options.acceptGoal === 'function' ? options.acceptGoal : null;
  let best = null, diagnostic = null;
  for (const ring of [0, 0.65, 1.3]) {
    const beforeRing = best, r = t.standoff + ring;
    for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6, gx = t.tx + Math.cos(a) * r, gz = t.tz + Math.sin(a) * r;
      const spec = { x: gx, z: gz };
      if (Number.isFinite(Number(t.standY))) spec.y = Number(t.standY);
      const path = world.findPath(start, spec, { overlay, botId: rec.id, reservedDoorUids, ...(options.autoDoors === false ? { autoDoors: false } : {}) });
      if (!path.ok) { if (!diagnostic) diagnostic = path; continue; }
      const end = path.goal || spec;
      if (acceptGoal && !acceptGoal({ x: Number(end.x), y: Number(end.y), z: Number(end.z) })) { if (!diagnostic) diagnostic = { reason: 'stance_not_inside' }; continue; }
      if (world && typeof world.resolveBody === 'function' && Number.isFinite(Number(end.x)) && Number.isFinite(Number(end.z))) {
        const fit = world.resolveBody(Number(end.x), Number(end.z), Number(end.y !== undefined ? end.y : p.y), { radius: 0.25 });
        if (fit && fit.hit) { if (!diagnostic) diagnostic = { reason: 'goal_body_collision' }; continue; }
      }
      if (Number.isFinite(Number(t.standY)) && Number.isFinite(Number(end.y)) && Math.abs(Number(end.y) - Number(t.standY)) > 0.06) { if (!diagnostic) diagnostic = { reason: 'wrong_surface_height', wantedY: Number(t.standY), gotY: Number(end.y) }; continue; }
      const ringError = Math.abs(Math.hypot(end.x - t.tx, end.z - t.tz) - r);
      if (ringError > 0.28) { if (!diagnostic) diagnostic = { reason: 'stance_ring_snap', wantedRing: r, gotDistance: Math.hypot(end.x - t.tx, end.z - t.tz) }; continue; }
      if (Array.isArray(options.avoidPoly) && actions.polygonDistance(end.x, end.z, options.avoidPoly) < (Number.isFinite(Number(options.avoidMargin)) ? Number(options.avoidMargin) : 0.3)) { if (!diagnostic) diagnostic = { reason: 'stance_in_build_footprint' }; continue; }
      if (Math.hypot(end.x - t.tx, end.z - t.tz) > t.reach - 0.04) continue;
      let score = path.cost + ring * 0.5;
      for (const q of room.world.players.values()) {
        if (!q || q.id === rec.id || q.alive === false) continue;
        if (Math.abs((q.y || 0) - p.y) > 2.1) continue;
        const gap = Math.hypot(gx - q.x, gz - q.z) - (0.25 + 0.42 + 0.15);
        if (gap < 0) score += 50 + (-gap) * 20;
      }
      if (!best || score < best.score) best = { score, goal: { x: Number(end.x), z: Number(end.z), ...(Number.isFinite(Number(end.y)) ? { y: Number(end.y) } : {}), ...(end.level !== undefined ? { level: end.level } : {}) }, path, ring };
    }
    if (best && best !== beforeRing) break;
  }
  if (!best) return { ok: false, reason: diagnostic && diagnostic.reason || 'no_approach', blockedGates: diagnostic && diagnostic.blockedGates || [] };
  return { ok: true, goal: best.goal, pathCost: best.path.cost, ring: best.ring, snapped: Math.hypot(best.goal.x - t.tx, best.goal.z - t.tz) };
}

function runLegacyBattery(env, botIndexes, targets) {
  const { room, bots } = env;
  const t0 = process.hrtime.bigint();
  const results = [];
  for (const bi of botIndexes) {
    for (const t of targets) {
      const world = room.getNavWorld();
      const q0 = world.stats.queries;
      const pick = legacyChooseApproach(env, bots[bi], t);
      results.push({ bi, target: t, pick, pathCalls: world.stats.queries - q0 });
    }
  }
  return { ms: Number(process.hrtime.bigint() - t0) / 1e6, results };
}

// ---- independent contract validation of a chosen stance --------------------
function validatePick(env, rec, t, pick) {
  const bad = [];
  if (!pick || pick.ok !== true) return bad;
  const p = rec.player, world = env.room.getNavWorld(), g = pick.goal;
  if (!g || !Number.isFinite(Number(g.x)) || !Number.isFinite(Number(g.z))) return ['goal_not_finite'];
  const gx = Number(g.x), gz = Number(g.z), gy = Number(g.y);
  const standY = Number(t.standY);
  if (![0, 0.65, 1.3].some((x) => near(pick.ring, x, 1e-9))) bad.push('ring_not_in_set');
  const wantR = t.standoff + pick.ring;
  const dist = Math.hypot(gx - t.tx, gz - t.tz);
  if (Math.abs(dist - wantR) > 0.28 + 1e-6) bad.push('ring_error ' + round(Math.abs(dist - wantR), 3));
  if (dist > t.reach - 0.04 + 1e-6) bad.push('out_of_reach ' + round(dist, 3));
  if (Number.isFinite(standY) && Number.isFinite(gy) && Math.abs(gy - standY) > 0.06 + 1e-9) bad.push('wrong_surface ' + round(gy - standY, 3));
  if (Number.isFinite(standY) && !Number.isFinite(gy)) bad.push('missing_surface_y');
  if (!Number.isFinite(gy)) bad.push('goal_missing_y');
  const fit = world.resolveBody(gx, gz, Number.isFinite(gy) ? gy : p.y, { radius: 0.25 });
  if (fit && fit.hit) bad.push('body_collision');
  if (typeof t.acceptGoal === 'function' && !t.acceptGoal({ x: gx, y: gy, z: gz })) bad.push('accept_goal_false');
  if (Array.isArray(t.avoidPoly) && actions.polygonDistance(gx, gz, t.avoidPoly) < (Number.isFinite(Number(t.avoidMargin)) ? Number(t.avoidMargin) : 0.3) - 1e-9) bad.push('inside_build_footprint');
  if (!near(pick.snapped, dist, 1e-6)) bad.push('snapped_mismatch');
  if (!(pick.pathCost >= 0) || !Number.isFinite(pick.pathCost)) bad.push('bad_path_cost');
  return bad;
}

function summarize(battery, label) {
  const out = { label, ms: round(battery.ms, 1), calls: battery.results.length, ok: 0, paths: 0, byKind: {} };
  for (const r of battery.results) {
    if (r.pick.ok) out.ok++;
    out.paths += r.pathCalls;
    const k = r.target.kind;
    if (!out.byKind[k]) out.byKind[k] = { n: 0, ok: 0, paths: 0, ms: 0 };
    out.byKind[k].n++; if (r.pick.ok) out.byKind[k].ok++; out.byKind[k].paths += r.pathCalls; out.byKind[k].ms += r.ms;
  }
  return out;
}
function printSummary(s) {
  console.log('  ' + s.label.padEnd(26) + ' ms=' + String(s.ms).padStart(7) + '  calls=' + String(s.calls).padStart(3) + '  ok=' + String(s.ok).padStart(3) + '  findPath=' + String(s.paths).padStart(4) + '  paths/ok=' + (s.ok ? round(s.paths / s.ok, 2) : '-'));
  if (VERBOSE) for (const k of Object.keys(s.byKind).sort()) { const v = s.byKind[k]; console.log('      ' + k.padEnd(34) + ' n=' + String(v.n).padStart(2) + ' ok=' + v.ok + ' findPath=' + String(v.paths).padStart(3) + ' ms=' + round(v.ms, 1)); }
}

function main() {
  const env = buildTowerFixture();
  const targets = pickTargets(env);
  const bots = env.bots;
  const world0 = env.room.getNavWorld();
  console.log('owner_feedback_perf_unit: real 6-bot tower fixture');
  console.log('  blueprint parts=' + env.blueprint.parts.length + ' slots=' + env.blueprint.slots.length + ' builds=' + env.room.world.builds.size + ' deployables=' + env.room.world.deployables.size +
    ' localNodes=' + world0._getContext(null, true).total + ' targets=' + targets.length + ' bots=' + BOT_INDEXES.length + ' (' + BOT_INDEXES.map((i) => bots[i].id).join(',') + ')');
  const acts = env.room.agents.activities;
  const stats0 = { ...acts.stats };

  // ---- 1. reference exhaustive baseline (optional) ------------------------
  let ref = null;
  if (REFERENCE) {
    const before = env.room.getNavWorld().stats.queries;
    ref = runLegacyBattery(env, BOT_INDEXES, targets);
    ref.findPath = env.room.getNavWorld().stats.queries - before;
    printSummary(summarize(ref, 'legacy 12x3 exhaustive'));
  }

  // ---- 2. cold optimized battery ------------------------------------------
  const cold = runBattery(env, BOT_INDEXES, targets);
  const coldS = summarize(cold, 'cold (memo empty)');
  printSummary(coldS);

  // ---- 3. warm repeat: same picks from the memo ----------------------------
  advance(TICK_MS);
  const beforeWarm = env.room.getNavWorld().stats.queries;
  const warm = runBattery(env, BOT_INDEXES, targets);
  const warmQueries = env.room.getNavWorld().stats.queries - beforeWarm;
  const warmS = { ...summarize(warm, 'warm repeat (+100ms)'), paths: warmQueries };
  printSummary(warmS);

  // ---- 4. TTL expiry: recompute the same picks -----------------------------
  advance(7000); // > APPROACH_PATH_TTL_MS (6000)
  const beforeExpired = env.room.getNavWorld().stats.queries;
  const expired = runBattery(env, BOT_INDEXES, targets);
  const expiredQueries = env.room.getNavWorld().stats.queries - beforeExpired;
  const expS = { ...summarize(expired, 'after TTL (+7s)'), paths: expiredQueries };
  printSummary(expS);

  // ---- 5. door state change: in-place NavWorld sync -> doorSig memo reset --
  advance(TICK_MS);
  const door = [...env.room.world.deployables.values()].find((d) => d.type === 'door');
  const doorRevBefore = world0.doorRevision || 0, worldRevBefore = world0.revision;
  if (door) door.data.open = true;
  const world1 = env.room.getNavWorld();
  const beforeChanged = world1.stats.queries;
  const changed = runBattery(env, BOT_INDEXES, targets);
  const changedQueries = world1.stats.queries - beforeChanged;
  const chS = { ...summarize(changed, 'after door open (in-place door sync)'), paths: changedQueries };
  printSummary(chS);

  // ---- 6. validate every pick from every pass ------------------------------
  const passes = [['cold', cold], ['warm', warm], ['ttl', expired], ['door-open', changed]];
  const violations = [];
  for (const [name, b] of passes) {
    for (const r of b.results) {
      const bad = validatePick(env, bots[r.bi], r.target, r.pick);
      if (bad.length) violations.push({ pass: name, bot: r.bi, target: r.target.tag, kind: r.target.kind, pick: r.pick, bad });
    }
  }
  check('every stance returned by every pass satisfies the chooseApproach contract (finite goal, ring in {0,0.65,1.3}, ring error <= 0.28, reach, standY surface, body fit, avoidPoly, acceptGoal)', violations.length === 0, violations.slice(0, 6));

  const rejectIndex = cold.results.findIndex((r) => r.target.kind === 'reject-all');
  const rejectTargets = cold.results.filter((r) => r.target.kind === 'reject-all');
  check('the acceptGoal-always-false target fails honestly with stance_not_inside after searching all rings and is never reported ok', rejectTargets.length > 0 && rejectTargets.every((r) => r.pick.ok === false && r.pick.reason === 'stance_not_inside'), rejectTargets.map((r) => r.pick));

  // ---- 7. warm/expired/world-change behaviour ------------------------------
  const pickSig = (r) => (r.pick.ok ? 'ok|' + r.pick.ring + '|' + r.pick.goal.x + '|' + r.pick.goal.y + '|' + r.pick.goal.z : 'fail|' + r.pick.reason);
  function samePicks(a, b) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (pickSig(a[i]) !== pickSig(b[i])) return false; return true; }
  const warmSame = samePicks(cold.results, warm.results);
  const expSame = samePicks(cold.results, expired.results);
  const warmHits = acts.stats.approachPathHits - stats0.approachPathHits;
  const changedNewWorld = world1 !== world0;
  const doorSyncedInPlace = world1 === world0 && world1.revision === worldRevBefore && world1.doorRevision === doorRevBefore + 1;
  if (!BASELINE_REPORT) {
    check('warm repeat returns identical stances for every (bot,target) with zero nav-world.findPath queries (path memo hit)', warmSame && warmQueries === 0, { warmSame, warmQueries, warmHits });
    check('after the memo TTL expires the same stances are recomputed (real findPath queries > 0) and are still identical', expSame && expiredQueries > 0, { expSame, expiredQueries });
    check('opening a real door syncs door state in place (same NavWorld/revision, doorRevision+1): the door-signature memo changes so the next battery really queries findPath again and all picks stay valid', doorSyncedInPlace && changedQueries > 0, { changedNewWorld, doorSyncedInPlace, changedQueries, doorRevision: world1.doorRevision, worldRevision: world1.revision });
    const coldPaths = coldS.paths;
    const okResults = cold.results.filter((r) => r.pick.ok);
    const okPaths = okResults.reduce((n, r) => n + r.pathCalls, 0);
    const okAvg = okPaths / Math.max(1, okResults.length);
    const allAvg = coldPaths / cold.results.length;
    check('cold successful approaches are bounded: <= 5 findPath queries per successful approach on average (the exhaustive 12-bearing loop always spent 12; worst case here still searches every ring)', okAvg <= 5.0, { okPaths, okCalls: okResults.length, okAvg: round(okAvg, 2), allAvg: round(allAvg, 2) });
    check('cold approach battery including the all-rejected failure probe averages <= 7 findPath queries per attempted approach (legacy exhaustive was 12-36 per call)', allAvg <= 7.0, { coldPaths, calls: cold.results.length, allAvg: round(allAvg, 2) });
    if (ref) {
      const refPaths = ref.findPath;
      const reduction = refPaths / Math.max(1, coldPaths);
      check('cold optimized battery uses fewer nav-world.findPath queries than the literal legacy 12-angle x 3-ring loop on the same fixture and requests (wall-time speedup includes the nav-world static reachability skip)', coldPaths < refPaths, { legacyPaths: refPaths, optimizedPaths: coldPaths, reduction: round(reduction, 2) });
    }
  }

  // ---- 8. reference parity: same reachable targets and same winning ring ---
  if (ref) {
    const parity = [];
    for (let i = 0; i < cold.results.length; i++) {
      const a = ref.results[i], b = cold.results[i];
      if (a.bi !== b.bi || a.target.key !== b.target.key) { parity.push({ i, mismatch: 'order' }); continue; }
      if (!!a.pick.ok !== !!b.pick.ok) { parity.push({ i, target: a.target.tag, legacyOk: a.pick.ok, newOk: b.pick.ok, legacyReason: a.pick.reason, newReason: b.pick.reason }); continue; }
      if (a.pick.ok && a.pick.ring !== b.pick.ring) parity.push({ i, target: a.target.tag, legacyRing: a.pick.ring, newRing: b.pick.ring });
    }
    const refS = summarize(ref, 'legacy'); refS.paths = ref.findPath;
    const rounds = round((ref.ms) / Math.max(0.01, cold.ms), 2);
    const qRounds = round(ref.findPath / Math.max(1, coldS.paths), 2);
    check('reference parity: for every one of the ' + cold.results.length + ' (bot,target) requests the optimized approach has the same reachability (ok/fail) and the same winning standoff ring as the exhaustive legacy loop', parity.length === 0, parity.slice(0, 8));
    console.log('  speedup vs legacy: wall ' + rounds + 'x (' + round(ref.ms, 1) + ' ms -> ' + round(cold.ms, 1) + ' ms), findPath queries ' + qRounds + 'x (' + ref.findPath + ' -> ' + coldS.paths + ')');
  }

  const failed = checks.filter((c) => !c.ok);
  console.log('');
  console.log('checks: ' + (failed.length ? 'FAIL' : 'PASS') + ' (' + (checks.length - failed.length) + '/' + checks.length + ')');
  console.log('PROBE ' + (failed.length ? 'FAILED' : 'COMPLETE'));
  if (failed.length) process.exitCode = 1;
}

if (require.main === module) {
  try { main(); } catch (e) { console.error('PROBE ERROR: ' + (e && e.stack || e)); process.exitCode = 1; } finally { Date.now = realNow; }
} else {
  module.exports = { buildTowerFixture, pickTargets, runBattery, legacyChooseApproach, runLegacyBattery, validatePick, optionsFor, advance, flat, BOT_INDEXES };
}
