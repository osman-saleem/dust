'use strict';
// Bot server performance benchmark + profiler probe (10-bot room, deterministic).
//
// Creates a representative 10-bot ordinary work crew on the real deterministic
// island terrain around one camp, with a populated resource/tree/hemp/berry
// catalog (the same shape/limits the browser streams around each living bot)
// plus a small built base (walls/door/chest/furnace). It then drives the real
// Room.tick() at the production 50 ms cadence on a fixed simulated clock and
// reports:
//   * Room.tick wall time (mean / p50 / p95 / p99 / max, ms/tick)
//   * total allocated heap (v8.GCProfiler), GC count/pause, peak heap
//   * instrumented inclusive per-subsystem ms/tick and calls/tick
//   * a deterministic state digest for the clean run vs. the profiled run
//
// Scenarios (--scenario=work|idle|combat|all):
//   work   (default) 10 same-team autonomous worker bots (gather/chop/haul/
//                    explore through the real Discovery/Knowledge/Worker/nav
//                    stack) around a populated camp.
//   idle   10 same-team bots standing at camp (plain /spawnbot behaviour);
//                    isolates per-tick perception overhead from work costs.
//   combat 10 blue bots (6 armed TacticalRuntime fighters + 4 tool-only
//                    workers) vs 4 red armed raiders; exercises tactics._sees.
//
// Usage:
//   node dbg/bot_perf_unit.js [--scenario=work|idle|combat|all]
//        [--ticks=240] [--warmup=60] [--profile-ticks=120] [--json]
//        [--no-profile] [--seed=...] [--catalog-scale=1]
// Run with --expose-gc for the cleanest allocation accounting (global.gc is
// used before the measured window when present; without it the probe still
// reports GCProfiler allocations/GC pauses).
//
// Nothing here is imported by production code. All timing/instrumentation is
// local monkey-patching on prototypes and is restored before the probe exits.
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const { WorldView } = require('../server/agents/world-view');
const { DefenseRuntime } = require('../server/agents/defense');
const { DiscoveryRuntime } = require('../server/agents/discovery');
const { KnowledgeRuntime } = require('../server/agents/knowledge');
const { TacticalRuntime } = require('../server/agents/tactics');
const { WorkerRunner } = require('../server/agents/worker');
const { AgentActivityRuntime } = require('../server/agents/activities');
const { ActionRuntime } = require('../server/agents/actions');
const { TerrainWalker } = require('../server/agents/terrain-navigation');
const { AgentRuntime } = require('../server/agents/runtime');
const { ConstructionRuntime } = require('../server/agents/construction');
const { NavWorld } = require('../server/agents/nav-world');
const terrain = require('../shared/terrain-height');
const furnace = require('../server/furnace');
const config = require('../server/config');
const v8 = require('v8');

const TICK_MS = 50;
const CAMP = { x: 160, z: -160 };
const CATALOG = { trees: 1000, resources: 300, hemp: 240, berries: 120, radius: 100 };
const BOT_COUNT = 10;
const MAX_TICKS = 4000;

function arg(name, fallback) {
  const pref = '--' + name + '=';
  const hit = process.argv.slice(2).find((a) => a.startsWith(pref));
  return hit === undefined ? fallback : hit.slice(pref.length);
}
function flag(name) { return process.argv.slice(2).includes('--' + name); }
const OPTIONS = {
  scenario: String(arg('scenario', 'work')),
  ticks: Math.max(1, Math.min(MAX_TICKS, Math.floor(Number(arg('ticks', 240)) || 240))),
  warmup: Math.max(0, Math.min(MAX_TICKS, Math.floor(Number(arg('warmup', 60)) || 0))),
  // By default the profiled window is exactly the clean measured window, so
  // per-subsystem attribution covers every measured tick and the final state
  // digests of both passes must match.
  profileTicks: null,
  seed: (Math.floor(Number(arg('seed', 0x5eed)) || 0x5eed) >>> 0),
  catalogScale: Math.max(0.25, Math.min(8, Number(arg('catalog-scale', 1)) || 1)),
  json: flag('json'),
  profile: !flag('no-profile'),
};
OPTIONS.profileTicks = arg('profile-ticks', null) === null
  ? Math.max(1, OPTIONS.ticks - OPTIONS.warmup)
  : Math.max(1, Math.min(OPTIONS.ticks, Math.floor(Number(arg('profile-ticks')) || 1)));
if (OPTIONS.warmup >= OPTIONS.ticks) OPTIONS.warmup = Math.max(0, OPTIONS.ticks - 1);

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function count(rec, id) { return rec.inventory.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0); }
function round(n, d = 3) { const p = Math.pow(10, d); return Math.round(n * p) / p; }
function pct(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

// ---- deterministic populated world ----------------------------------------
function makeCatalog(seed, scale = 1) {
  const rnd = mulberry32(seed);
  const trees = [], resources = [], hemp = [], berries = [];
  const R = CATALOG.radius;
  const at = () => { const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * R; return [CAMP.x + Math.cos(a) * r, CAMP.z + Math.sin(a) * r]; };
  const nTrees = Math.round(CATALOG.trees * scale), nRes = Math.round(CATALOG.resources * scale), nHemp = Math.round(CATALOG.hemp * scale), nBerries = Math.round(CATALOG.berries * scale);
  for (let i = 0; i < nTrees; i++) {
    const [x, z] = at();
    trees.push({ index: 30000 + i, x, y: terrain.sampleTerrain(x, z), z, radius: 0.7 + rnd() * 0.6, species: i % 4 });
  }
  const TYPES = ['stone', 'stone', 'stone', 'metal', 'stone', 'sulfur', 'stone', 'metal', 'stone', 'high_quality_metal'];
  for (let i = 0; i < nRes; i++) {
    const [x, z] = at(); const type = TYPES[i % TYPES.length];
    resources.push({ id: type + '-' + (70000 + i), type, x, y: terrain.sampleTerrain(x, z), z, radius: 0.66, scale: 1 });
  }
  for (let i = 0; i < nHemp; i++) {
    const [x, z] = at();
    hemp.push({ id: 'hemp-' + (80000 + i), x, y: terrain.sampleTerrain(x, z), z, radius: 0.5, scale: 1, yaw: 0 });
  }
  // Only 1 in 10 wild bushes bear fruit: ids berry-0, berry-10, ... are real sources.
  for (let i = 0; i < nBerries; i++) {
    const [x, z] = at();
    berries.push({ id: 'berry-' + (i * 10), x, y: terrain.sampleTerrain(x, z), z, radius: 0.55, scale: 1, yaw: 0 });
  }
  return { trees, resources, hemp, berries };
}

function addWall(room, tag, n, hx, hz, base, mx, mz, yaw) {
  const uid = tag + ':w' + n;
  room.world.builds.set(uid, { uid, owner: 'fixture', nid: n, type: 'wall',
    d: { type: 'wall', mid: [mx, mz], yaw, base, top: base + 3, minY: base, maxY: base + 3 } });
}
function addHut(room, hx, hz, tag, withChest, withFurnace, withDoor) {
  const base = terrain.sampleTerrain(hx, hz);
  let n = 0;
  // 6 m x 6 m closed hut: 8 x 3 m wall cells around the perimeter.
  addWall(room, tag, ++n, hx, hz, base, hx - 1.5, hz - 3, 0);
  addWall(room, tag, ++n, hx, hz, base, hx + 1.5, hz - 3, 0);
  addWall(room, tag, ++n, hx, hz, base, hx - 1.5, hz + 3, 0);
  addWall(room, tag, ++n, hx, hz, base, hx + 1.5, hz + 3, 0);
  addWall(room, tag, ++n, hx, hz, base, hx - 3, hz - 1.5, Math.PI / 2);
  addWall(room, tag, ++n, hx, hz, base, hx - 3, hz + 1.5, Math.PI / 2);
  addWall(room, tag, ++n, hx, hz, base, hx + 3, hz - 1.5, Math.PI / 2);
  addWall(room, tag, ++n, hx, hz, base, hx + 3, hz + 1.5, Math.PI / 2);
  if (withDoor) {
    room.world.deployables.set(tag + ':door', { uid: tag + ':door', owner: 'fixture', nid: 50, type: 'door',
      data: { hostNid: 1, x: hx, z: hz + 3, base, yaw: 0, open: false, lock: { locked: false, authorized: [], side: 1 } } });
  }
  if (withChest) {
    const slots = new Array(config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows).fill(null);
    slots[0] = { id: 'wood', count: 40 }; slots[1] = { id: 'stone', count: 25 }; slots[2] = { id: 'berries', count: 6 };
    room.world.deployables.set(tag + ':chest', { uid: tag + ':chest', owner: 'fixture', nid: 51, type: 'chest',
      data: { hostNid: 1, x: hx, z: hz, base, yaw: 0, supportType: 'foundation_sq' }, state: { items: slots }, updatedAt: base });
  }
  if (withFurnace) {
    room.world.deployables.set(tag + ':furnace', { uid: tag + ':furnace', owner: 'fixture', nid: 52, type: 'furnace',
      data: { hostNid: 1, x: hx + 1.2, z: hz - 1, base, yaw: 0 }, state: furnace.normalizeFurnaceState(null) });
  }
}

function addCampFixtures(room) {
  addHut(room, CAMP.x + 26, CAMP.z + 8, 'fixture-hut-a', true, true, true);
  addHut(room, CAMP.x + 27, CAMP.z - 12, 'fixture-hut-b', true, false, false);
}

function addHuman(room) {
  const x = CAMP.x + 1.5, z = CAMP.z + 2.5;
  room.world.players.set('owner', { id: 'owner', botId: null, isBot: false, teamId: 'neutral', name: 'Owner', color: '#4f8fc0',
    x, y: terrain.sampleTerrain(x, z), z, yaw: 0, headYaw: 0, pitch: 0, ready: true, health: 100, hunger: 100, water: 100, alive: true,
    moving: false, sprinting: false, onGround: true, speed: 0, tool: '', swing: null, bow: null });
}

function botLoadout() {
  return { tool: 'stone_axe', items: [
    { id: 'stone_axe', count: 1 }, { id: 'stone_pickaxe', count: 1 }, { id: 'rock', count: 1 },
    { id: 'torch', count: 1 }, { id: 'berries', count: 2 },
  ] };
}
function spawnCrew(room, countBots = BOT_COUNT) {
  const ids = [];
  for (let i = 0; i < countBots; i++) {
    const a = (i / countBots) * Math.PI * 2 + 0.35;
    const r = 6 + (i % 3) * 2.4;
    const x = CAMP.x + Math.cos(a) * r, z = CAMP.z + Math.sin(a) * r;
    const id = 'bot-' + String(i + 1).padStart(2, '0');
    const bot = room.spawnBot({ id, name: 'Worker ' + (i + 1), teamId: 'blue', position: [x, terrain.sampleTerrain(x, z), z], yaw: 0, loadout: botLoadout() });
    if (bot) ids.push(id);
  }
  return ids;
}

// ---- scenario construction -------------------------------------------------
function buildRoom(scenario, sharedNav, seed, catalogScale = 1) {
  const room = new Room('perf_' + scenario + '_' + seed);
  clearInterval(room.timer);
  room.broadcast = () => {};
  room.agents.terrainWalker.navigator = sharedNav;
  const catalog = makeCatalog(seed, catalogScale);
  room.enableWorldView({ heightAt: terrain.sampleTerrain, resources: catalog.resources, trees: catalog.trees, hemp: catalog.hemp, berries: catalog.berries });
  addCampFixtures(room);
  addHuman(room);
  room.enableActivities();
  const ids = spawnCrew(room);
  const info = { scenario, bots: ids.length, catalog: { trees: catalog.trees.length, resources: catalog.resources.length, hemp: catalog.hemp.length, berries: catalog.berries.length },
    builds: room.world.builds.size, deployables: room.world.deployables.size, players: room.world.players.size };
  if (scenario === 'work') {
    for (const id of ids) room.agents.discovery.setAutonomous(id, true);
  } else if (scenario === 'combat') {
    const tactics = room.enableTactics({ reactionMs: 250, aimErrorDeg: 2, forgetMs: 1500, retreatHealth: 0 });
    // 6 armed blue fighters in two squads holding the camp; 4 tool-only blue workers stay on the ground.
    const fighterLoadout = { tool: 'rifle', items: [{ id: 'rifle', count: 1 }, { id: 'rifle_bullets', count: 90 }, { id: 'stone_axe', count: 1 }, { id: 'rock', count: 1 }] };
    let armed = 0;
    for (let i = 0; i < 6; i++) {
      const id = ids[i];
      const rec = room.agents.get(id);
      rec.inventory = fighterLoadout.items.map((s) => ({ ...s })); rec.player.tool = 'rifle'; rec.loadout.tool = 'rifle';
      const reg = tactics.register(id, { weapon: 'rifle', squadId: i < 3 ? 'blue-a' : 'blue-b', reactionMs: 250, aimErrorDeg: 2, retreatHealth: 0 });
      if (reg && reg.ok) { tactics.setOrder(id, 'attack', {}); armed++; }
    }
    info.fighters = armed;
    // 4 red raiders (2 armed fighters, 2 tool-only attackers) spawned 14-18 m east of camp.
    for (let i = 0; i < 4; i++) {
      const a = -0.5 + i * 0.32, r = 15 + (i % 2) * 3;
      const x = CAMP.x + Math.cos(a) * r, z = CAMP.z + Math.sin(a) * r;
      const id = 'raider-' + (i + 1);
      const raider = room.spawnBot({ id, name: 'Raider ' + (i + 1), teamId: 'red', position: [x, terrain.sampleTerrain(x, z), z], yaw: 0,
        loadout: i < 2 ? { tool: 'rifle', items: [{ id: 'rifle', count: 1 }, { id: 'rifle_bullets', count: 90 }, { id: 'stone_axe', count: 1 }] } : { tool: 'stone_axe', items: [{ id: 'stone_axe', count: 1 }, { id: 'rock', count: 1 }] } });
      if (raider && i < 2) {
        const reg = tactics.register(id, { weapon: 'rifle', squadId: 'red', reactionMs: 250, aimErrorDeg: 2, retreatHealth: 0, health: 220 });
        if (reg && reg.ok) { tactics.setOrder(id, 'attack', {}); if (tactics.fighters.get(id)) tactics.fighters.get(id).forcedThreatId = 'bot-01'; }
      }
    }
    info.raiders = 4;
  }
  return { room, info };
}

// ---- deterministic state digest (clean vs profiled run must match) ---------
function stateDigest(room) {
  const parts = [];
  for (const rec of room.agents.bots.values()) {
    const p = rec.player;
    parts.push([rec.id, round(p.x, 2), round(p.y, 2), round(p.z, 2), round(p.health, 1), round(p.hunger, 1),
      rec.inventory.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(','),
      (room.botTask(rec.id) || {}).status || '-'].join('|'));
  }
  const s = JSON.stringify({ bots: parts,
    defense: [room.agents.defense.stats.observed, room.agents.defense.stats.threats, room.agents.defense.stats.toolAttacks, room.agents.defense.stats.autoArmed],
    discovery: room.agents.discovery.stats,
    knowledge: [room.agents.knowledge.stats.observations, room.agents.knowledge.stats.claims, room.agents.knowledge.stats.gatherJobs],
    nav: [room.agents.terrainWalker.stats.started, room.agents.terrainWalker.stats.arrived, room.agents.terrainWalker.stats.failed],
    world: [room.world.deployables.size, room.world.builds.size, room.world.drops.size],
  });
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return { hash: (h >>> 0).toString(16), length: s.length };
}

// ---- one pass: clean timing or instrumented profile ------------------------
const LABELS = [
  ['agents.tick', AgentRuntime.prototype, 'tick'],
  ['actions.tick', ActionRuntime.prototype, 'tick'],
  ['constructions.tick', ConstructionRuntime.prototype, 'tick'],
  ['discovery.tick', DiscoveryRuntime.prototype, 'tick'],
  ['discovery.navCost', DiscoveryRuntime.prototype, 'navCost'],
  ['defense.observe', DefenseRuntime.prototype, 'observe'],
  ['defense.tickBot', DefenseRuntime.prototype, 'tickBot'],
  ['defense._evade', DefenseRuntime.prototype, '_evade'],
  ['defense._move', DefenseRuntime.prototype, '_move'],
  ['defense._attack', DefenseRuntime.prototype, '_attack'],
  ['defense.isEngaged', DefenseRuntime.prototype, 'isEngaged'],
  ['tactics.observe', TacticalRuntime.prototype, 'observe'],
  ['tactics.tickBot', TacticalRuntime.prototype, 'tickBot'],
  ['tactics._sees', TacticalRuntime.prototype, '_sees'],
  ['tactics.get', TacticalRuntime.prototype, 'get'],
  ['tactics.findCover', TacticalRuntime.prototype, 'findCover'],
  ['tactics._startMove', TacticalRuntime.prototype, '_startMove'],
  ['worker.tickBot', WorkerRunner.prototype, 'tickBot'],
  ['activities.tickBot', AgentActivityRuntime.prototype, 'tickBot'],
  ['terrainWalker.tickBot', TerrainWalker.prototype, 'tickBot'],
  ['worldView.snapshot', WorldView.prototype, 'snapshot'],
  ['worldView.enemies', WorldView.prototype, 'enemies'],
  ['worldView.observe', WorldView.prototype, 'observe'],
  ['worldView.canSee', WorldView.prototype, 'canSee'],
  ['worldView._lineBlock', WorldView.prototype, '_lineBlock'],
  ['knowledge.observe', KnowledgeRuntime.prototype, 'observe'],
  ['knowledge.candidates', KnowledgeRuntime.prototype, 'candidates'],
  ['knowledge.recall', KnowledgeRuntime.prototype, 'recall'],
  ['terrainNav.findPath', TerrainNavigator.prototype, 'findPath'],
  ['navWorld.findPath', NavWorld.prototype, 'findPath'],
  ['room.getNavWorld', Room.prototype, 'getNavWorld'],
];

function makeInstrumentation() {
  const table = new Map();
  const restores = [];
  for (const [label, proto, name] of LABELS) {
    const orig = proto[name];
    if (typeof orig !== 'function') throw new Error('instrument target missing: ' + label);
    const st = { label, calls: 0, ns: 0 };
    table.set(label, st);
    proto[name] = function perfWrapped(...args) {
      const t0 = process.hrtime.bigint();
      try { return orig.apply(this, args); } finally { st.calls++; st.ns += Number(process.hrtime.bigint() - t0); }
    };
    restores.push(() => { proto[name] = orig; });
  }
  return { table, restore() { for (const fn of restores) fn(); } };
}

function runPass(scenario, opts, mode) {
  const sharedNav = opts.sharedNav;
  const { room, info } = buildRoom(scenario, sharedNav, opts.seed, opts.catalogScale);
  const fakeStart = 1800000000000;
  let fake = fakeStart;
  // The caller owns the fake Date.now; we only move it forward per tick.
  opts.setClock(fake);
  const inst = mode === 'profile' ? makeInstrumentation() : null;
  // The combat skirmish resolves in a couple of simulated seconds, so keep its
  // warmup short: the measured window then covers the live firefight as well
  // as the post-fight steady state instead of only the aftermath.
  const warmup = scenario === 'combat' ? Math.min(opts.warmup, 10) : opts.warmup;
  const ticks = mode === 'profile' ? opts.profileTicks : opts.ticks;
  const counters = () => ({
    gatherJobs: room.agents.discovery.stats.gatherJobs, gatherJobsDone: room.agents.discovery.stats.gatherJobsDone,
    explores: room.agents.discovery.stats.explores, observes: room.agents.discovery.stats.observes,
    knowledgeObservations: room.agents.knowledge.stats.observations,
    defenseObserved: room.agents.defense.stats.observed, defenseThreats: room.agents.defense.stats.threats,
    defenseAutoArmed: room.agents.defense.stats.autoArmed,
    workerStarted: room.agents.terrainWalker.stats.started, workerArrived: room.agents.terrainWalker.stats.arrived,
    navQueries: sharedNav.stats.queries, navTotalPlanMs: sharedNav.stats.totalPlanMs,
  });
  let simStart = null, simEnd = null;
  const tickRoom = () => {
    fake += TICK_MS;
    opts.setClock(fake);
    room.lastTick = fake - TICK_MS;
    const t0 = process.hrtime.bigint();
    room.tick();
    return Number(process.hrtime.bigint() - t0) / 1e6;
  };
  try {
    for (let i = 0; i < warmup; i++) tickRoom();
    if (inst) for (const st of inst.table.values()) { st.calls = 0; st.ns = 0; }
    simStart = counters();
    const times = new Array(ticks);
    let gcStats = null;
    let profiler = null;
    let allocated = 0, peakHeap = 0;
    let checkpointDigest = null;
    if (mode === 'clean') {
      if (typeof global.gc === 'function') { try { global.gc(); } catch (e) { /* ignore */ } }
      const startHeap = v8.getHeapStatistics().used_heap_size;
      profiler = new v8.GCProfiler();
      profiler.start();
      for (let i = 0; i < ticks; i++) {
        times[i] = tickRoom();
        if (opts.profile && i === opts.profileTicks - 1) checkpointDigest = stateDigest(room);
      }
      const report = profiler.stop();
      profiler = null;
      const events = report.statistics || [];
      let prev = startHeap;
      for (const ev of events) {
        const before = ev.beforeGC.heapStatistics.usedHeapSize, after = ev.afterGC.heapStatistics.usedHeapSize;
        if (before - prev > 0) allocated += before - prev;
        if (before > peakHeap) peakHeap = before;
        prev = after;
      }
      const endHeap = v8.getHeapStatistics().used_heap_size;
      if (endHeap - prev > 0) allocated += endHeap - prev;
      if (endHeap > peakHeap) peakHeap = endHeap;
      let gcMs = 0, gcCount = 0;
      for (const ev of events) {
        gcCount++;
        const cost = Number(ev.cost);
        if (Number.isFinite(cost)) gcMs += Math.max(0, cost) / 1000; // GCProfiler cost is microseconds
      }
      gcStats = { allocations: allocated, perTickBytes: allocated / ticks, gcCount, gcMs, peakHeap,
        startHeap, endHeap, forcedGc: typeof global.gc === 'function' };
    } else {
      for (let i = 0; i < ticks; i++) times[i] = tickRoom();
    }
    const sorted = times.slice().sort((a, b) => a - b);
    const sum = times.reduce((a, b) => a + b, 0);
    simEnd = counters();
    const initialBots = info.bots + (info.raiders || 0);
    const sim = { initialBots, survivingBots: room.agents.bots.size, deaths: initialBots - room.agents.bots.size,
      threatsTotal: room.agents.defense.stats.threats, autoArmedTotal: room.agents.defense.stats.autoArmed, toolAttacksTotal: room.agents.defense.stats.toolAttacks,
      worldViewRevision: room.worldView.revision };
    for (const k of Object.keys(simStart)) sim[k] = Math.round((simEnd[k] - simStart[k]) * 1000) / 1000;
    const out = {
      scenario, mode, info, ticks, warmup, tickMs: TICK_MS, simulatedSeconds: round(ticks * TICK_MS / 1000, 1),
      wall: { mean: sum / ticks, p50: pct(sorted, 50), p90: pct(sorted, 90), p95: pct(sorted, 95), p99: pct(sorted, 99), max: sorted[sorted.length - 1] || 0, totalMs: sum },
      digest: stateDigest(room),
      checkpointDigest,
      sim,
    };
    if (gcStats) out.gc = gcStats;
    if (inst) {
      const perTick = (st) => ({ calls: st.calls / ticks, ms: st.ns / ticks / 1e6, totalMs: st.ns / 1e6, totalCalls: st.calls });
      out.subsystems = {};
      for (const [label] of LABELS) { const st = inst.table.get(label); if (st.calls) out.subsystems[label] = perTick(st); }
    }
    return out;
  } finally {
    if (inst) inst.restore();
    try { clearInterval(room.timer); } catch (e) { /* ignore */ }
  }
}

function runScenario(scenario, opts) {
  const clean = runPass(scenario, opts, 'clean');
  let profile = null;
  if (opts.profile) profile = runPass(scenario, opts, 'profile');
  return { clean, profile };
}

function fmtMs(v) { return String(round(v, 3)).padStart(8); }
// Structural sanity checks: the benchmark must really run the requested
// 10-bot scenario (work happened, perception refreshed, clean vs profiled
// state identical), not silently degenerate into a no-op.
function validate(res, scenario) {
  const c = res.clean, errors = [], checks = [];
  const ok = (name, pass, detail) => { checks.push({ name, ok: !!pass }); if (!pass) errors.push(name + (detail ? ': ' + detail : '')); };
  ok('10 bots spawned', c.info.bots === BOT_COUNT, c.info.bots);
  ok('finite wall statistics with ordered percentiles', Number.isFinite(c.wall.mean) && c.wall.mean > 0 && c.wall.p50 <= c.wall.p95 && c.wall.p95 <= c.wall.max, JSON.stringify(c.wall));
  ok('allocation accounting recorded', !!c.gc && c.gc.allocations > 0, c.gc && c.gc.allocations);
  if (res.profile) {
    const ref = c.checkpointDigest || c.digest;
    ok('clean and profiled runs reach the same state', res.profile.digest.hash === ref.hash, ref.hash + ' vs ' + res.profile.digest.hash);
  }
  const sim = c.sim;
  if (scenario === 'idle') {
    ok('every idle bot observed by defence every tick', sim.defenseObserved === BOT_COUNT * c.ticks, sim.defenseObserved);
    ok('1 Hz knowledge perception refreshed', sim.knowledgeObservations >= BOT_COUNT, sim.knowledgeObservations);
    ok('idle bots did no work and none died', sim.workerStarted === 0 && sim.gatherJobs === 0 && sim.survivingBots === BOT_COUNT, JSON.stringify({ w: sim.workerStarted, j: sim.gatherJobs, alive: sim.survivingBots }));
  } else if (scenario === 'work') {
    ok('work crew started and completed real gather jobs', sim.gatherJobs > 0 && sim.gatherJobsDone > 0, JSON.stringify({ started: sim.gatherJobs, done: sim.gatherJobsDone }));
    ok('work crew used the real terrain navigator', sim.navQueries > 0, sim.navQueries);
    ok('work crew stayed alive', sim.survivingBots === BOT_COUNT, sim.survivingBots);
  } else if (scenario === 'combat') {
    ok('combat produced real threats or auto-armed defenders', sim.threatsTotal > 0 || sim.autoArmedTotal > 0, JSON.stringify({ threatsTotal: sim.threatsTotal, autoArmedTotal: sim.autoArmedTotal }));
    ok('combat produced casualties', sim.deaths > 0, JSON.stringify({ deaths: sim.deaths, alive: sim.survivingBots }));
  }
  return { ok: !errors.length, checks, errors };
}
function printScenario(res, opts) {
  const c = res.clean, p = res.profile;
  console.log('');
  console.log('== scenario: ' + c.scenario + ' ==');
  console.log('bots=' + c.info.bots + ' catalog=' + JSON.stringify(c.info.catalog) + ' builds=' + c.info.builds + ' deployables=' + c.info.deployables + ' players=' + c.info.players + (c.info.raiders ? ' raiders=' + c.info.raiders : ''));
  console.log('sim (measured window): warmup=' + c.warmup + ' ticks=' + c.ticks + ' (' + c.simulatedSeconds + ' s @ ' + c.tickMs + ' ms) ' + JSON.stringify({ jobs: c.sim.gatherJobs, done: c.sim.gatherJobsDone, explores: c.sim.explores, observes: c.sim.observes, defended: c.sim.defenseObserved, threats: c.sim.defenseThreats, navQueries: c.sim.navQueries, alive: c.sim.survivingBots }));
  console.log('Room.tick ms: mean=' + fmtMs(c.wall.mean).trim() + ' p50=' + fmtMs(c.wall.p50).trim() + ' p90=' + fmtMs(c.wall.p90).trim() + ' p95=' + fmtMs(c.wall.p95).trim() + ' p99=' + fmtMs(c.wall.p99).trim() + ' max=' + fmtMs(c.wall.max).trim() + ' total=' + round(c.wall.totalMs, 1) + 'ms');
  if (c.gc) {
    console.log('heap/alloc: allocated=' + round(c.gc.allocations / 1048576, 2) + ' MB (' + round(c.gc.perTickBytes / 1024, 1) + ' KB/tick), GC=' + c.gc.gcCount + ' events ' + round(c.gc.gcMs, 1) + ' ms, peak=' + round(c.gc.peakHeap / 1048576, 2) + ' MB');
  }
  if (p) {
    const ref = c.checkpointDigest || c.digest;
    console.log('profile pass: mean=' + round(p.wall.mean, 3) + ' ms/tick (instrumented, ' + p.ticks + ' ticks); end state at tick ' + (c.warmup + p.ticks) + ' clean=' + ref.hash + ' profiled=' + p.digest.hash + ' ' + (ref.hash === p.digest.hash ? 'MATCH' : 'MISMATCH'));
    const rows = Object.entries(p.subsystems).sort((a, b) => b[1].ms - a[1].ms);
    console.log('subsystem (inclusive):  ms/tick   calls/tick   totalCalls');
    for (const [label, s] of rows) console.log('  ' + label.padEnd(24) + fmtMs(s.ms) + '   ' + String(round(s.calls, 2)).padStart(10) + '   ' + String(s.totalCalls).padStart(10));
  } else {
    console.log('state digest=' + c.digest.hash);
  }
}

(async () => {
  const realNow = Date.now;
  const opts = { ...OPTIONS, sharedNav: null, setClock: (t) => { fakeClock = t; } };
  let fakeClock = 0;
  Date.now = () => fakeClock;
  try {
    const scenarios = OPTIONS.scenario === 'all' ? ['work', 'idle', 'combat'] : [OPTIONS.scenario];
    for (const s of scenarios) if (!['work', 'idle', 'combat'].includes(s)) throw new Error('unknown scenario ' + s);
    opts.sharedNav = new TerrainNavigator({ heightAt: terrain.sampleTerrain });
    const results = {};
    for (const s of scenarios) results[s] = runScenario(s, opts);
    const checks = {};
    for (const s of scenarios) {
      checks[s] = validate(results[s], s);
      if (!checks[s].ok) process.exitCode = 1;
    }
    if (!opts.json) {
      console.log('bot_perf_unit: ' + BOT_COUNT + '-bot deterministic benchmark (seed=' + opts.seed + ', node ' + process.version + ', gc=' + (typeof global.gc === 'function') + ')');
      for (const s of scenarios) printScenario(results[s], opts);
      console.log('');
      for (const s of scenarios) {
        console.log('checks[' + s + ']: ' + (checks[s].ok ? 'PASS' : 'FAIL') + ' (' + checks[s].checks.length + ')');
        if (!checks[s].ok) for (const err of checks[s].errors) console.log('  FAILED: ' + err);
      }
      console.log('BENCH COMPLETE');
    } else {
      console.log(JSON.stringify({ options: { scenario: opts.scenario, ticks: opts.ticks, warmup: opts.warmup, profileTicks: opts.profileTicks, seed: opts.seed, catalogScale: opts.catalogScale }, results, checks }, null, 2));
    }
  } catch (e) {
    console.error('BENCH ERROR: ' + (e && e.stack || e));
    process.exitCode = 1;
  } finally {
    Date.now = realNow;
  }
})();
