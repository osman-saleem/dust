'use strict';
// Independent deterministic end-to-end benchmark for the owner's bot work revamp.
//
// What it does (no server, no browser, no shared state):
//   * fresh Room on flat terrain, empty catalogs;
//   * 6 bots spawned with the REAL operator command `/team_create 6 4` on team "4";
//   * a realistic far-ish deterministic island layout (base barren-ish):
//       64 trees   ~50-110 m,  4 stone nodes ~100-160 m,  3 metal nodes ~80-160 m,
//       20 hemp    ~60-130 m, 15 fruit-bearing berry bushes ~30-130 m;
//   * world truth arrives only the way the real browser client delivers it:
//       - the `/teambuild` chat payload's `scene` rows (radii/slices read from
//         client/stages/17-loop-multiplayer.js in THIS checkout, so the bench
//         tracks the shipped client: old 56/64 m window on baseline, wider
//         window after the revamp; override with --scene-radius N);
//       - the client's per-bot scenery:sync stream (72 m radius, 2 s timer,
//         re-sent after a 16 m move or 15 s refresh, same row caps);
//   * `/teambuild 4 tower <fixed-seed>` (exact owner command pair);
//   * fake clock: 100 ms ticks driven through Room.tick(); wall time from
//     process.hrtime.bigint(); Date.now is frozen/advanced deterministically.
//
// Measured / reported:
//   milestones (tick, sim seconds, wall ms): first foundation, first wall /
//   doorway, first doorway part, first door installed, first code lock, first
//   furnace, all bootstraps complete, site complete;
//   orders started/done/failed (totals + by kind + failure reasons);
//   idle fraction: bot-ticks with no worker task and no action while the site
//   is active (plus a stricter "truly idle, not walking" figure);
//   low-need interruptions (worker:interrupted low_need), survival/forage
//   episodes, forage/search/eat events, resumed runs;
//   bot deaths (cause, hunger/water at death) and per-bot hunger/water minima;
//   furnace placements: count, host foundation tiles used, support types and
//   required furnace slots; installed parts by role/type; remaining raw needs;
//   optional CPU profile counters for chooseApproach / NavPath planning.
//
// Run from the repository root:
//   node dbg/crew_revamp_bench.js
//   node dbg/crew_revamp_bench.js --max-ticks 6000 --max-wall-sec 120 --label baseline
//   node dbg/crew_revamp_bench.js --max-ticks 20000 --max-wall-sec 150 --label revamp
// Options: --max-ticks N --max-wall-sec S --progress-every N --seed STR
//          --label STR --json-out PATH --scene-radius auto|N|resources/trees
//          --stream-radius N
//          --note TEXT --no-profile
// Result JSON is written to .qwen/bench_runs/<label>.json (or --json-out).
// Only reads product code; never starts a server and never modifies tracked files.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const commands = require('../server/commands');
const rules = require('../shared/game-rules');
const config = require('../server/config');
const terrain = require('../shared/terrain-height');
const pieces = require('../shared/building-pieces');
const { AgentActivityRuntime } = require('../server/agents/activities');
const { NavWorld } = require('../server/agents/nav-world');

const FLAT = 5;
const flat = () => FLAT;
const TICK_MS = 100;
const BASE_X = 0, BASE_Z = 0;
const SITE_TARGET = [0, FLAT, 3.0];
const FIXED_CLOCK_START = Date.UTC(2026, 0, 15, 12, 0, 0); // deterministic fake epoch
const DOOR_TYPES = pieces.DOOR_TYPES || ['door', 'metal_door', 'armored_door'];
const PROGRESS = rules.SURVIVAL_POLICY || { lowNeedEnter: 35, lowNeedExit: 60, foodSearchEnter: 55, berryReserve: 2 };
const SCENERY_SYNC = { radius: 72, intervalMs: 2000, moveM: 16, refreshMs: 15000, caps: { trees: 500, resources: 160, hemp: 160, berries: 120 } };

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const o = {
    maxTicks: 6000, maxWallSec: 120, progressEvery: 300, seed: 'revamp-bench-v1',
    label: 'run', jsonOut: null, sceneRadius: 'auto', streamRadius: 72,
    teamId: '4', style: 'tower', profile: true, note: '',
  };
  const num = (v, name) => { const n = Number(v); if (!Number.isFinite(n) || n < 0) throw new Error('bad --' + name + ': ' + v); return n; };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i], v = null;
    if (a.startsWith('--') && a.includes('=')) { const k = a.indexOf('='); v = a.slice(k + 1); a = a.slice(0, k); }
    const next = () => (v !== null ? v : (i + 1 < argv.length ? argv[++i] : undefined));
    switch (a) {
      case '--max-ticks': o.maxTicks = Math.floor(num(next(), 'max-ticks')); break;
      case '--max-wall-sec': o.maxWallSec = num(next(), 'max-wall-sec'); break;
      case '--progress-every': o.progressEvery = Math.floor(num(next(), 'progress-every')); break;
      case '--seed': o.seed = String(next() || 'revamp-bench-v1'); break;
      case '--label': o.label = String(next() || 'run').replace(/[^A-Za-z0-9_.-]/g, '_'); break;
      case '--json-out': o.jsonOut = String(next() || ''); break;
      case '--scene-radius': {
        const raw = String(next() || 'auto');
        if (raw === 'auto') { o.sceneRadius = 'auto'; break; }
        const m = /^(\d+)(?:\/(\d+))?$/.exec(raw);
        if (!m) throw new Error('bad --scene-radius (use auto, N or resources/trees): ' + raw);
        o.sceneRadius = m[2] !== undefined ? m[1] + '/' + m[2] : String(Math.floor(Number(m[1])));
        break;
      }
      case '--stream-radius': o.streamRadius = Math.floor(num(next(), 'stream-radius')); break;
      case '--team': o.teamId = String(next() || '4'); break;
      case '--style': o.style = String(next() || 'tower'); break;
      case '--note': o.note = String(next() || ''); break;
      case '--no-profile': o.profile = false; break;
      case '--help': case '-h':
        console.log('usage: node dbg/crew_revamp_bench.js [--max-ticks N] [--max-wall-sec S] [--progress-every N] [--seed STR] [--label STR] [--json-out PATH] [--scene-radius auto|N|resources/trees] [--stream-radius N] [--note TEXT] [--no-profile]');
        process.exit(0); break;
      default: throw new Error('unknown argument: ' + a);
    }
  }
  if (o.maxTicks < 1) throw new Error('--max-ticks must be >= 1');
  return o;
}

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------
const r2 = (v) => Math.round(Number(v) * 100) / 100;
const r1 = (v) => Math.round(Number(v) * 10) / 10;
const clone = (v) => JSON.parse(JSON.stringify(v));
const invCounts = (rec) => { const o = {}; for (const s of (rec && rec.inventory) || []) if (s && s.count > 0) o[s.id] = (o[s.id] || 0) + s.count; return o; };
const invStr = (rec) => Object.entries(invCounts(rec)).map(([k, v]) => k + ':' + v).join(' ');
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
function deterministicRng(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function hrtimeMs(t0) { return Number(process.hrtime.bigint() - t0) / 1e6; }

// ---------------------------------------------------------------------------
// Deterministic realistic resource layout (all distances from the base at 0,0)
// ---------------------------------------------------------------------------
function makeWorld() {
  const rand = deterministicRng(0x5EED1234);
  const trees = [], resources = [], hemp = [], berries = [];
  // 64 trees in 8 groves, every tree 50-110 m from base (the near edge of the
  // groves is ~50-66 m: base clearing is barren-ish, not empty).
  const groveR = [62, 88, 74, 98, 66, 90, 78, 102];
  for (let k = 0; k < 8; k++) {
    const ga = k * Math.PI / 4 + 0.21 + k * 0.071;
    for (let j = 0; j < 8; j++) {
      const a = ga + (j - 3.5) * 0.075 + (rand() - 0.5) * 0.06;
      let rad = groveR[k] + ((j * 5 + k * 3) % 9 - 4) * 2.4 + (rand() - 0.5) * 2.0;
      rad = Math.max(50, Math.min(110, rad));
      trees.push({ index: 2000 + k * 8 + j, x: Math.cos(a) * rad, y: FLAT, z: Math.sin(a) * rad, radius: 0.8, species: (k + j) % 4 });
    }
  }
  // 4 stone nodes 100-160 m out.
  const stoneAt = [[0.32, 112], [1.92, 148], [3.52, 134], [5.05, 158]];
  stoneAt.forEach(([a, rad], i) => resources.push({ id: 'stone-' + (78000 + i), type: 'stone', x: Math.cos(a) * rad, y: FLAT, z: Math.sin(a) * rad, radius: 0.66, scale: 1 }));
  // 3 metal nodes 80-160 m out.
  const metalAt = [[1.05, 86], [2.72, 124], [4.45, 154]];
  metalAt.forEach(([a, rad], i) => resources.push({ id: 'metal-' + (78100 + i), type: 'metal', x: Math.cos(a) * rad, y: FLAT, z: Math.sin(a) * rad, radius: 0.66, scale: 1 }));
  // 20 hemp plants in 4 patches 60-130 m out.
  const patch = [[0.9, 68], [2.1, 118], [3.6, 88], [5.2, 126]];
  for (let i = 0; i < 20; i++) {
    const p = patch[i % 4];
    const a = p[0] + ((i / 4 | 0) - 2) * 0.028 + (rand() - 0.5) * 0.03;
    const rad = Math.max(60, Math.min(130, p[1] + ((i * 7) % 5 - 2) * 2.2 + (rand() - 0.5) * 1.6));
    hemp.push({ id: 'hemp-' + (89000 + i), x: Math.cos(a) * rad, y: FLAT, z: Math.sin(a) * rad, radius: 0.5, scale: 1, yaw: (rand() - 0.5) * 1.2, variant: i % 3 });
  }
  // 15 real fruit-bearing berry bushes (ids must pass berryBushBearsFruit:
  // index % 10 === 0): 5 near-mid at 32-48 m, 10 further at 62-128 m.
  const berryRad = [34, 42, 38, 48, 32, 62, 74, 86, 96, 108, 118, 128, 68, 82, 102];
  for (let i = 0; i < 15; i++) {
    const a = i * Math.PI * 2 / 15 + 0.47 + (rand() - 0.5) * 0.16;
    const rad = berryRad[i] + (rand() - 0.5) * 2.4;
    berries.push({ id: 'berry-' + (200 + i * 10), x: Math.cos(a) * rad, y: FLAT, z: Math.sin(a) * rad, radius: 0.55, scale: 1, yaw: 0 });
  }
  return { trees, resources, hemp, berries };
}
function worldSummary(world) {
  const d = (o) => Math.hypot(o.x - BASE_X, o.z - BASE_Z);
  const range = (list) => { const ds = list.map(d); return { count: list.length, minM: r2(Math.min(...ds)), maxM: r2(Math.max(...ds)), meanM: r2(ds.reduce((a, b) => a + b, 0) / ds.length) }; };
  const stone = world.resources.filter((r) => r.type === 'stone'), metal = world.resources.filter((r) => r.type === 'metal');
  return { trees: range(world.trees), stone: { ...range(stone), radii: stone.map((r) => r2(d(r))) }, metal: { ...range(metal), radii: metal.map((r) => r2(d(r))) }, hemp: range(world.hemp), berries: range(world.berries) };
}

// ---------------------------------------------------------------------------
// Browser-client mimicry: scene payload rows + periodic scenery:sync stream
// ---------------------------------------------------------------------------
// Reads the /teambuild client payload radii and slice caps from the checkout's
// real client source so the bench follows the shipped client (old 56/64 m
// window on baseline; the revamped window once client edits land).
function clientSceneProfile() {
  const fallback = { resourceRadius: 56, treeRadius: 64, slices: { resources: 64, trees: 96, hemp: 48, berries: 48 }, source: 'fallback' };
  try {
    const src = fs.readFileSync(path.join(ROOT, 'client/stages/17-loop-multiplayer.js'), 'utf8');
    const rr = /const resourceRadius = buildRequestScene \? (\d+) : \d+, treeRadius = buildRequestScene \? (\d+) : \d+;/.exec(src);
    const sl = [...src.matchAll(/\.slice\(0, buildRequestScene \? (\d+) : \d+\)/g)].slice(0, 4).map((m) => Number(m[1]));
    if (!rr || sl.length < 4) return fallback;
    return { resourceRadius: Number(rr[1]), treeRadius: Number(rr[2]), slices: { resources: sl[0], trees: sl[1], hemp: sl[2], berries: sl[3] }, source: 'client/stages/17-loop-multiplayer.js' };
  } catch (e) { return fallback; }
}
function collectRows(world, x, z, radius, slices) {
  const r2d = radius * radius, near = (ox, oz) => { const dx = ox - x, dz = oz - z; return dx * dx + dz * dz <= r2d; };
  const byDist = (a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z);
  return {
    resources: world.resources.filter((n) => near(n.x, n.z)).sort(byDist).slice(0, slices.resources),
    trees: world.trees.filter((t) => near(t.x, t.z)).sort(byDist).slice(0, slices.trees),
    hemp: world.hemp.filter((h) => near(h.x, h.z)).sort(byDist).slice(0, slices.hemp),
    berries: world.berries.filter((b) => near(b.x, b.z)).sort(byDist).slice(0, slices.berries),
  };
}
// The /teambuild chat payload scene: the target-aimed rows the browser sends.
function buildPayloadScene(world, profile, target, override) {
  const resR = override ? override.resource : profile.resourceRadius;
  const treeR = override ? override.tree : profile.treeRadius;
  const near = (x, z, rad) => Math.hypot(x - target[0], z - target[2]) <= rad;
  const byDist = (a, b) => Math.hypot(a.x - target[0], a.z - target[2]) - Math.hypot(b.x - target[0], b.z - target[2]);
  return {
    resources: world.resources.filter((n) => near(n.x, n.z, resR)).sort(byDist).slice(0, profile.slices.resources),
    trees: world.trees.filter((t) => near(t.x, t.z, treeR)).sort(byDist).slice(0, profile.slices.trees),
    hemp: world.hemp.filter((h) => near(h.x, h.z, treeR)).sort(byDist).slice(0, profile.slices.hemp),
    berries: world.berries.filter((b) => near(b.x, b.z, treeR)).sort(byDist).slice(0, profile.slices.berries),
  };
}
// Mirrors client syncBotSceneryNow(): 72 m rows around every living bot, a 2 s
// timer, skipped until the bot moved >= 16 m or 15 s passed since its last send.
function makeStreamer(room, world, fakeMs, radius) {
  const last = new Map();
  let nextAt = -Infinity;
  if (!(radius > 0)) return { stream() { return 0; } };
  const caps = SCENERY_SYNC.caps;
  return {
    stream() {
      const now = fakeMs();
      if (now < nextAt) return 0;
      nextAt = now + SCENERY_SYNC.intervalMs;
      let sent = 0;
      for (const rec of room.agents.bots.values()) {
        if (!rec.player || rec.player.alive === false || !(rec.player.health > 0)) continue;
        const p = rec.player, prev = last.get(rec.id);
        if (prev && now - prev.at < SCENERY_SYNC.refreshMs && Math.hypot(p.x - prev.x, p.z - prev.z) < SCENERY_SYNC.moveM) continue;
        const rows = collectRows(world, p.x, p.z, radius, caps);
        room.receiveScenerySync(null, { botId: rec.id, radius, ...rows });
        last.set(rec.id, { x: p.x, z: p.z, at: now });
        sent++;
      }
      return sent;
    },
  };
}

// ---------------------------------------------------------------------------
// Room fixture (copied/adapted from work_crews_unit.js & owner_feedback_* fixtures)
// ---------------------------------------------------------------------------
let clientSeq = 0;
function mkRoom(name) {
  const r = new Room(name);
  clearInterval(r.timer); r.timer = null;
  r.sent = []; r._msg = {};
  r.broadcast = (m) => { r.sent.push(m); if (m && m.t) r._msg[m.t] = (r._msg[m.t] || 0) + 1; };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: [], trees: [], hemp: [], berries: [] });
  return r;
}
function addClient(r) {
  const id = 'revampbench' + String(++clientSeq).padStart(4, '0');
  const c = { id, name: 'Revamp Bench', color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: 'Revamp Bench', guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  r.join(c); c.sent.length = 0; c.profile.inventory = new Array(30).fill(null);
  return c;
}
function aim(c, tx, tz) {
  c.player.x = tx; c.player.y = FLAT; c.player.z = tz + 9; c.player.alive = true; c.player.health = 100;
  const eye = [c.player.x, c.player.y + config.ARROW_EYE_HEIGHT, c.player.z];
  const dx = tx - eye[0], dy = FLAT - eye[1], dz = tz - eye[2], dl = Math.hypot(dx, dy, dz);
  c.player.pitch = Math.asin(dy / dl); c.player.headYaw = Math.atan2(-dx, -dz); c.player.yaw = c.player.headYaw;
}

// ---------------------------------------------------------------------------
// Provenance + profiling hooks
// ---------------------------------------------------------------------------
const SOURCE_FILES = ['server/room.js', 'server/commands.js', 'server/agents/construction.js', 'server/agents/discovery.js', 'server/agents/activities.js', 'server/agents/nav-world.js', 'server/agents/worker.js', 'server/agents/runtime.js', 'server/agents/world-view.js', 'client/stages/17-loop-multiplayer.js', 'shared/game-rules.js', 'shared/terrain-height.js', 'server/base-blueprints.js'];
function provenance(note) {
  const out = { root: ROOT, head: null, branch: null, dirtyTracked: [], dirtyProduct: [], note: note || '', sourceHashes: {} };
  for (const rel of SOURCE_FILES) { try { out.sourceHashes[rel] = sha(fs.readFileSync(path.join(ROOT, rel))); } catch (e) { out.sourceHashes[rel] = 'missing'; } }
  if (fs.existsSync(path.join(ROOT, '.git'))) {
    try {
      out.head = execFileSync('git', ['-C', ROOT, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      out.branch = execFileSync('git', ['-C', ROOT, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      const st = execFileSync('git', ['-C', ROOT, 'status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      const lines = st.split(/\r?\n/).filter(Boolean);
      out.dirtyTracked = lines.map((l) => l.slice(3));
      out.dirtyProduct = out.dirtyTracked.filter((f) => f !== 'dbg/crew_revamp_bench.js');
    } catch (e) { out.gitError = String((e && e.message) || e).slice(0, 200); }
  }
  return out;
}
function installProfile() {
  const prof = { chooseApproach: { calls: 0, ms: 0, errors: 0 }, findPath: { calls: 0, ms: 0, errors: 0 } };
  const wrap = (proto, method, bucket) => {
    if (!proto || typeof proto[method] !== 'function') return false;
    const orig = proto[method];
    proto[method] = function wrapped(...args) {
      const t = process.hrtime.bigint();
      try { return orig.apply(this, args); }
      catch (e) { if (bucket) prof[bucket].errors++; throw e; }
      finally { if (bucket && prof[bucket]) { prof[bucket].calls++; prof[bucket].ms += Number(process.hrtime.bigint() - t) / 1e6; } }
    };
    return true;
  };
  const a = wrap(AgentActivityRuntime.prototype, 'chooseApproach', 'chooseApproach');
  const b = wrap(NavWorld.prototype, 'findPath', 'findPath');
  return { prof, wrapped: { chooseApproach: a, findPath: b } };
}

// ---------------------------------------------------------------------------
// Main benchmark
// ---------------------------------------------------------------------------
function main() {
  const opts = parseArgs(process.argv.slice(2));
  const world = makeWorld();
  const sceneProfile = clientSceneProfile();
  let overrideRadius = null;
  if (opts.sceneRadius !== 'auto') { const pr = String(opts.sceneRadius).split('/'); overrideRadius = { resource: Number(pr[0]), tree: Number(pr[1] !== undefined ? pr[1] : pr[0]) }; }
  const payloadScene = buildPayloadScene(world, sceneProfile, SITE_TARGET, overrideRadius);
  const provenanceInfo = provenance(opts.note);

  // Deterministic clock + flat terrain. Restored in finally.
  const realNow = Date.now;
  const origSampleTerrain = terrain.sampleTerrain;
  let fake = FIXED_CLOCK_START;
  Date.now = () => fake;
  terrain.sampleTerrain = flat;

  let profile = { prof: { chooseApproach: { calls: 0, ms: 0, errors: 0 }, findPath: { calls: 0, ms: 0, errors: 0 } }, wrapped: {} };
  if (opts.profile) profile = installProfile();

  const result = {
    bench: 'crew_revamp_bench', version: 1, label: opts.label, generatedAt: new Date(realNow()).toISOString(),
    provenance: provenanceInfo,
    config: { maxTicks: opts.maxTicks, maxWallSec: opts.maxWallSec, progressEvery: opts.progressEvery, tickMs: TICK_MS, seed: opts.seed, teamId: opts.teamId, style: opts.style, sceneRadius: overrideRadius === null ? 'client:' + sceneProfile.resourceRadius + '/' + sceneProfile.treeRadius : 'override:' + overrideRadius.resource + '/' + overrideRadius.tree, streamRadius: opts.streamRadius, base: [BASE_X, BASE_Z], siteTarget: SITE_TARGET },
    world: worldSummary(world),
    clientSceneProfile: sceneProfile,
    payload: { counts: { trees: payloadScene.trees.length, resources: payloadScene.resources.length, hemp: payloadScene.hemp.length, berries: payloadScene.berries.length }, note: overrideRadius === null ? 'radii/slices read from client source' : '--scene-radius override resources=' + overrideRadius.resource + ' trees=' + overrideRadius.tree },
    milestones: {}, orders: {}, idle: {}, needs: {}, deaths: [], furnaces: {}, partSummary: {}, bottlenecks: {}, progressSamples: [],
  };

  const loopState = { fake, r: null, events: [], ticksRun: 0, stopReason: null, loopStart: null, counts: { autoWork: 0, autoEat: 0, lowNeed: 0 } };
  try {
    // ---- setup: room, client, real operator commands ----
    const setupStart = process.hrtime.bigint();
    const r = loopState.r = mkRoom('crew_revamp_bench_' + opts.label);
    const events = loopState.events;
    const origRecord = r.agents.record.bind(r.agents);
    r.agents.record = (type, data = {}) => {
      const rec = { type, at: fake, tick: null, ...data };
      events.push(rec);
      if (type === 'idle:auto_work') loopState.counts.autoWork++;
      if (type === 'discovery:auto_eat_started') loopState.counts.autoEat++;
      if (type === 'worker:interrupted' && data && data.reason === 'low_need') loopState.counts.lowNeed++;
      return origRecord(type, data);
    };
    const c = addClient(r); aim(c, 0, 3.0);
    r.enableActivities();
    const payload = { target: SITE_TARGET.slice(), scene: payloadScene };
    const teamCreate = commands.handleChatCommand(r, c, '/team_create 6 4', payload);
    result.setup = { teamCreate: { ok: !!teamCreate.ok, count: teamCreate.bots ? teamCreate.bots.length : 0, teamId: teamCreate.teamId || null, botIds: teamCreate.botIds || [], slots: (teamCreate.slots || []).map((s) => ({ id: s.id, x: r2(s.x), z: r2(s.z) })), message: String(teamCreate.message || '').slice(0, 400) } };
    if (!teamCreate.ok) throw new Error('/team_create 6 4 refused: ' + (teamCreate.message || teamCreate.reason));
    const expectBots = [...r.agents.bots.values()].filter((b) => b.player.teamId === '4');
    if (expectBots.length !== 6) throw new Error('expected 6 team-4 bots, got ' + expectBots.length);
    const teamBuild = commands.handleChatCommand(r, c, '/teambuild ' + opts.teamId + ' ' + opts.style + ' ' + opts.seed, payload);
    result.setup.teamBuild = { ok: !!teamBuild.ok, command: teamBuild.command || null, style: teamBuild.style || null, requestedStyle: teamBuild.requestedStyle || null, seed: teamBuild.seed || null, crew: teamBuild.crew || [], skipped: teamBuild.skipped || [], message: String(teamBuild.message || teamBuild.reason || '').slice(0, 700) };
    if (!teamBuild.ok) throw new Error('/teambuild refused: ' + (teamBuild.message || teamBuild.reason));
    const siteId = teamBuild.siteId;
    result.setup.siteId = siteId;
    const site0 = r.agents.constructions.get(siteId);
    const bp = site0.blueprint;
    const crew = teamBuild.crew && teamBuild.crew.length ? teamBuild.crew.slice() : site0.crew.slice();
    result.setup.crew = crew;
    result.setup.site = {
      style: bp.style, title: bp.title, seed: bp.seed, layout: bp.layout,
      partsTotal: bp.parts.length, slotsTotal: (bp.slots || []).length,
      partsByRole: countBy(bp.parts, 'role'), partsByType: countBy(bp.parts, 'type'),
      rules: clone(bp.rules || {}),
      requiredRawNeeds: clone((site0.ledger.required && site0.ledger.required.rawNeeds) || {}),
      requiredItems: clone((site0.ledger.required && site0.ledger.required.items) || {}),
      requiredFurnaceSlots: (bp.slots || []).filter((s) => s.required && Array.isArray(s.accepts) && s.accepts.includes('furnace')).length,
      requiredFurnaceSlotIds: (bp.slots || []).filter((s) => s.required && Array.isArray(s.accepts) && s.accepts.includes('furnace')).map((s) => s.id),
      doorSlots: (bp.slots || []).filter((s) => s.required && Array.isArray(s.accepts) && s.accepts.includes('door')).map((s) => s.id),
      requiredSlots: (bp.slots || []).filter((s) => s.required).length,
      placement: { x: r2(site0.placement.x), z: r2(site0.placement.z), yaw: r2(site0.placement.yaw), baseY: r2(site0.placement.baseY) },
      lockCodeSet: !!site0.lockCode,
      origin: site0.origin, temporary: !!site0.temporary,
    };
    result.setup.teamCreateWallMs = r2(hrtimeMs(setupStart));
    result.setup.worldTruthBeforeTicks = worldTruth(r);
    result.setup.setupWallMs = r2(hrtimeMs(setupStart));

    // ---- loop state ----
    const crewSet = new Set(crew);
    const doorSlotIds = (bp.slots || []).filter((s) => s.required && Array.isArray(s.accepts) && s.accepts.includes('door')).map((s) => s.id);
    const allDoorIds = doorSlotIds.length ? doorSlotIds : Object.keys(site0.ledger.slots).filter((sid) => site0.ledger.slots[sid] && DOOR_TYPES.includes(site0.ledger.slots[sid].type));
    const partTotal = Object.keys(site0.ledger.parts).length;
    const bootLog = [];
    const installedSeen = new Set();
    const installLog = [];
    const seenDeploys = new Map(); // uid -> first-seen info
    const fuel = { firstFurnace: null };
    const botStats = {};
    const episodes = [];
    const episodesByBot = {};
    const taskTicksByLabel = {};
    const idle = { activeSiteTicks: 0, activeBotTicks: 0, noTaskActionBotTicks: 0, trulyIdleBotTicks: 0, walkingNoTaskBotTicks: 0, lowPriorityOnlyBotTicks: 0, noTaskActionAndNoClaimBotTicks: 0, perBot: {} };
    const needs = { lowNeedEnterTicks: 0, below20Ticks: 0, zeroNeedTicks: 0, feedingTicks: 0 };
    const milestoneOrder = ['firstFoundation', 'firstWallOrDoorway', 'firstDoorwayPart', 'firstDoorInstalled', 'firstDoorUnlocked', 'firstCodeLock', 'allCodeLocksInstalled', 'firstDoorAuthorized', 'allDoorsAuthorized', 'firstFurnace', 'allBootstrap', 'allSlotsInstalled', 'allPartsInstalled', 'siteComplete'];
    const milestones = result.milestones;
    const bootSeen = new Set();
    let survPrev = new Set();
    let activeTicks = 0;
    const tickMs = TICK_MS;
    const eventTick = (at) => Math.round((at - (site0.createdAt || FIXED_CLOCK_START)) / tickMs);
    const ms = (key, info, tick, wallMs) => {
      if (milestones[key]) return;
      milestones[key] = { tick, simSec: r2(tick * tickMs / 1000), wallMs: r2(wallMs), ...info };
      console.log('[milestone] ' + key + ' tick=' + tick + ' sim=' + (tick * tickMs / 1000).toFixed(1) + 's wall=' + (wallMs / 1000).toFixed(2) + 's ' + compact(info));
    };

    // ---- initial client scenery stream (first sync fires immediately) ----
    const streamer = makeStreamer(r, world, () => fake, opts.streamRadius);
    streamer.stream();

    // ---- helpers bound to loop state ----
    function liveTask(botId) { const w = r.agents.worker; return (w && w.lastByBot && w.lastByBot.get(String(botId))) || null; }
    function botStatsFor(rec, tick) {
      let s = botStats[rec.id];
      if (!s) s = botStats[rec.id] = { id: rec.id, name: rec.player.name, firstSeenTick: tick, lastSeenTick: tick, minHunger: 100, minWater: 100, minHealth: 100, minHungerAt: null, minWaterAt: null, lowNeedTicks: 0, below20Ticks: 0, zeroNeedTicks: 0, idleNoTaskActionTicks: 0, trulyIdleTicks: 0, walkingNoTaskTicks: 0, taskTicks: 0, last: null };
      s.lastSeenTick = tick;
      return s;
    }
    function sampleTick(tick, st, wallMs) {
      // 1) newly installed structural parts + milestone detection
      for (const pid of Object.keys(st.ledger.parts)) {
        const p = st.ledger.parts[pid];
        if (!p || p.state !== 'installed' || !p.uid || installedSeen.has(pid)) continue;
        installedSeen.add(pid);
        const b = r.world.builds.get(p.uid);
        const rec = { tick, simSec: r2(tick * tickMs / 1000), wallMs: r2(wallMs), partId: pid, uid: p.uid, role: p.role, type: p.type, storey: p.storey, owner: b ? b.owner : null };
        installLog.push(rec);
        if (!milestones.firstFoundation && p.role === 'foundation') ms('firstFoundation', { partId: pid, type: p.type, owner: rec.owner }, tick, wallMs);
        if (!milestones.firstWallOrDoorway && p.role === 'wall') ms('firstWallOrDoorway', { partId: pid, type: p.type, storey: p.storey, owner: rec.owner }, tick, wallMs);
        if (!milestones.firstDoorwayPart && p.type === 'wall_doorway') ms('firstDoorwayPart', { partId: pid, storey: p.storey, owner: rec.owner }, tick, wallMs);
      }
      if (!milestones.allPartsInstalled && installedSeen.size >= partTotal) ms('allPartsInstalled', { parts: installedSeen.size }, tick, wallMs);
      // 2) deployables (door placed, furnace placed, bags, chest, cupboard)
      let deployIndex = null;
      for (const d of r.world.deployables.values()) {
        if (seenDeploys.has(d.uid)) continue;
        if (!deployIndex) deployIndex = siteTileIndex(r, st, bp);
        const loc = locateDeployable(d, st, deployIndex);
        const rec = { tick, simSec: r2(tick * tickMs / 1000), wallMs: r2(wallMs), ...loc };
        seenDeploys.set(d.uid, rec);
        if (DOOR_TYPES.includes(d.type) && !milestones.firstDoorInstalled) ms('firstDoorInstalled', { uid: d.uid, doorType: d.type, owner: d.owner, x: rec.x, z: rec.z, hostPartId: loc.hostTile && loc.hostTile.partId, slotId: loc.slotId }, tick, wallMs);
        if (d.type === 'furnace' && !milestones.firstFurnace) ms('firstFurnace', { uid: d.uid, owner: d.owner, x: rec.x, z: rec.z, hostPartId: loc.hostTile && loc.hostTile.partId, hostRole: loc.hostTile && loc.hostTile.role, supportType: rec.supportType, slotId: loc.slotId }, tick, wallMs);
      }
      // 3) code locks: door slot state becomes 'installed' (locked + crew code + authorized)
      for (const sid of Object.keys(st.ledger.slots)) {
        const s = st.ledger.slots[sid];
        if (!s || s.locked !== true || milestones.firstCodeLock) continue;
        const d = s.uid ? r.world.deployables.get(s.uid) : null;
        ms('firstCodeLock', { slotId: sid, uid: s.uid || null, owner: d ? d.owner : null, crewAuthorized: s.crewAuthorized === true, missingCrew: Array.isArray(s.missingCrew) ? s.missingCrew.length : null, lockCodeMatches: !!(d && d.data && d.data.lock && d.data.lock.code === st.lockCode) }, tick, wallMs);
      }
      // Physical door placed but not yet locked: the ledger slot carries a uid
      // and is explicitly 'unlocked' (locked === false).
      if (!milestones.firstDoorUnlocked) {
        for (const sid of allDoorIds) {
          const s = st.ledger.slots[sid];
          if (s && s.uid && s.locked === false) { const d = r.world.deployables.get(s.uid); ms('firstDoorUnlocked', { slotId: sid, uid: s.uid, owner: d ? d.owner : null, state: s.state || null }, tick, wallMs); break; }
        }
      }
      // All required doors physically carry a real code lock; first/all doors
      // fully authorized for the living crew; all ledger slots installed.
      const doorSlotsNow = allDoorIds.map((sid) => st.ledger.slots[sid]).filter(Boolean);
      if (!milestones.allCodeLocksInstalled && doorSlotsNow.length && doorSlotsNow.every((s) => s.locked === true)) {
        const lockTicks = {};
        for (const sid of allDoorIds) { const s = st.ledger.slots[sid]; lockTicks[sid] = s && s.locked === true ? { uid: s.uid || null, state: s.state || null } : null; }
        ms('allCodeLocksInstalled', { doors: doorSlotsNow.length, locks: lockTicks }, tick, wallMs);
      }
      if (!milestones.firstDoorAuthorized) {
        for (const sid of allDoorIds) { const s = st.ledger.slots[sid]; if (s && s.locked === true && s.crewAuthorized === true) { ms('firstDoorAuthorized', { slotId: sid, uid: s.uid || null }, tick, wallMs); break; } }
      }
      if (!milestones.allDoorsAuthorized && doorSlotsNow.length && doorSlotsNow.every((s) => s.locked === true && s.crewAuthorized === true)) {
        ms('allDoorsAuthorized', { doors: doorSlotsNow.length, slotIds: allDoorIds.slice() }, tick, wallMs);
      }
      if (!milestones.allSlotsInstalled && Object.values(st.ledger.slots).length && Object.values(st.ledger.slots).every((s) => s && s.state === 'installed')) {
        ms('allSlotsInstalled', { slots: Object.keys(st.ledger.slots).length }, tick, wallMs);
      }
      // 4) bootstrap completion (per member)
      const bb = (st.stats.bootstrap && st.stats.bootstrap.byBot) || {};
      for (const id of crew) {
        if (bootSeen.has(id)) continue;
        const bi = bb[id];
        if (bi && bi.completedAt) {
          bootSeen.add(id);
          bootLog.push({ botId: id, tick, simSec: r2(tick * tickMs / 1000), wallMs: r2(wallMs), rockTreeHits: bi.rockTreeHits, rockStoneHits: bi.rockStoneHits, tools: (bi.toolsEquipped || bi.toolsCrafted || []).slice() });
        }
      }
      if (!milestones.allBootstrap && bootSeen.size === crew.length) ms('allBootstrap', { members: crew.length }, tick, wallMs);

      // 5) per-bot idle / needs / survival sampling while the site is active
      if (st.status === 'active') {
        idle.activeSiteTicks = ++activeTicks;
        const surv = r.agents.discovery && r.agents.discovery.survival ? r.agents.discovery.survival : new Map();
        const survNow = new Set(surv.keys());
        for (const id of survNow) if (!survPrev.has(id)) {
          const rec = r.agents.bots.get(id);
          episodesByBot[id] = (episodesByBot[id] || 0) + 1;
          episodes.push({ botId: id, startTick: tick, startSimSec: r2(tick * tickMs / 1000), startWallMs: r2(wallMs), startHunger: rec ? r1(rec.player.hunger) : null, startWater: rec ? r1(rec.player.water) : null, endTick: null, endSimSec: null });
        }
        for (const id of survPrev) if (!survNow.has(id)) {
          for (let k = episodes.length - 1; k >= 0; k--) { const e = episodes[k]; if (e.botId === id && e.endTick === null) { e.endTick = tick; e.endSimSec = r2(tick * tickMs / 1000); break; } }
        }
        survPrev = survNow;
        for (const rec of r.agents.bots.values()) {
          const p = rec.player; if (!p || p.alive === false || !(p.health > 0)) continue;
          const s = botStatsFor(rec, tick);
          s.minHunger = Math.min(s.minHunger, p.hunger); if (s.minHunger === p.hunger) { s.minHungerAt = tick; }
          s.minWater = Math.min(s.minWater, p.water); if (s.minWater === p.water) { s.minWaterAt = tick; }
          s.minHealth = Math.min(s.minHealth, p.health);
          s.hunger = r1(p.hunger); s.water = r1(p.water); s.health = r1(p.health);
          s.x = r2(p.x); s.z = r2(p.z);
          const live = liveTask(rec.id);
          const hasTask = !!(live && (live.status === 'running' || live.status === 'interrupted'));
          const hasAction = !!(r.agents.actions && r.agents.actions.isBusy(rec.id));
          const walking = !!(r.agents.terrainWalker && r.agents.terrainWalker.isWalking(rec.id));
          const moving = !!p.moving || walking;
          const noTaskAction = !hasTask && !hasAction;
          const trulyIdle = noTaskAction && !moving;
          const lowPriorityOnly = hasTask && live.lowPriority === true;
          idle.activeBotTicks++;
          if (s) { s.taskTicks++; }
          if (noTaskAction) { idle.noTaskActionBotTicks++; s.idleNoTaskActionTicks++; }
          if (trulyIdle) { idle.trulyIdleBotTicks++; s.trulyIdleTicks++; }
          if (noTaskAction && moving) { idle.walkingNoTaskBotTicks++; s.walkingNoTaskTicks++; }
          if (lowPriorityOnly) idle.lowPriorityOnlyBotTicks++;
          if (noTaskAction && !(st.ledger.claims && Object.values(st.ledger.claims).some((cl) => cl.botId === rec.id))) idle.noTaskActionAndNoClaimBotTicks++;
          const needVal = Math.min(p.hunger, p.water);
          if (needVal <= PROGRESS.lowNeedEnter) { needs.lowNeedEnterTicks++; s.lowNeedTicks++; }
          if (needVal < 20) { needs.below20Ticks++; s.below20Ticks++; }
          if (needVal <= 0) { needs.zeroNeedTicks++; s.zeroNeedTicks++; }
          const label = live ? normalizeTaskLabel(live.name) : '(none)';
          if (hasTask) taskTicksByLabel[label] = (taskTicksByLabel[label] || 0) + 1;
          s.last = { tick, task: hasTask ? label : '(none)', taskStatus: live ? live.status : null, lowPriority: lowPriorityOnly, walking, moving, actionBusy: hasAction, need: r1(needVal) };
        }
      } else {
        // keep final alive-bot snapshot even on the completion tick
        for (const rec of r.agents.bots.values()) {
          const p = rec.player; if (!p || p.alive === false) continue;
          const s = botStatsFor(rec, tick);
          s.minHunger = Math.min(s.minHunger, p.hunger); s.minWater = Math.min(s.minWater, p.water); s.minHealth = Math.min(s.minHealth, p.health);
          s.hunger = r1(p.hunger); s.water = r1(p.water); s.health = r1(p.health); s.x = r2(p.x); s.z = r2(p.z);
        }
      }
    }

    // ---- tick loop ----
    result.setup.worldTruthAfterInitialSync = worldTruth(r);
    const loopStart = loopState.loopStart = process.hrtime.bigint();
    const maxWallMs = opts.maxWallSec > 0 ? opts.maxWallSec * 1000 : Infinity;
    let st = site0;
    for (let tick = 1; tick <= opts.maxTicks; tick++) {
      if (opts.streamRadius > 0) streamer.stream();
      fake = FIXED_CLOCK_START + tick * tickMs;
      r.lastTick = fake - tickMs;
      r.tick();
      loopState.fake = fake;
      loopState.ticksRun = tick;
      st = r.agents.constructions.get(siteId);
      if (!st) { loopState.stopReason = 'site_missing'; break; }
      const wallMs = hrtimeMs(loopStart);
      sampleTick(tick, st, wallMs);
      if (st.status === 'complete') {
        const pNow = Object.values(st.ledger.parts), sNow = Object.values(st.ledger.slots);
        if (!milestones.siteComplete) ms('siteComplete', { partsInstalled: pNow.filter((p) => p.state === 'installed').length, partsTotal: pNow.length, slotsInstalled: sNow.filter((s) => s.state === 'installed').length, slotsTotal: sNow.length, ordersStarted: st.stats.ordersStarted, ordersDone: st.stats.ordersDone, ordersFailed: st.stats.ordersFailed }, tick, wallMs);
        loopState.stopReason = 'complete';
        break;
      }
      if (opts.progressEvery > 0 && tick % opts.progressEvery === 0) {
        const snap = progressSnapshot(tick, st, wallMs);
        result.progressSamples.push(snap);
        printProgress(r, st, tick, wallMs, idle, opts, loopState.counts);
      }
      if (wallMs > maxWallMs) { loopState.stopReason = 'wall_cap'; break; }
    }
    const finalSt = st;
    const ticksRun = loopState.ticksRun;
    const totalWallMs = hrtimeMs(loopStart);
    if (!loopState.stopReason) loopState.stopReason = 'max_ticks';
    // close still-open survival episodes
    for (const e of episodes) if (e.endTick === null) { e.endTick = ticksRun; e.endSimSec = r2(ticksRun * tickMs / 1000); }
    if (survPrev.size) for (const id of survPrev) { for (let k = episodes.length - 1; k >= 0; k--) { const e = episodes[k]; if (e.botId === id && e.endTick === null) { e.endTick = ticksRun; e.endSimSec = r2(ticksRun * tickMs / 1000); break; } } }
    if (finalSt && opts.progressEvery > 0 && ticksRun % opts.progressEvery !== 0) result.progressSamples.push(progressSnapshot(ticksRun, finalSt, totalWallMs));

    // ---- final aggregation ----
    result.outcome = {
      status: loopState.stopReason === 'complete' ? 'complete' : loopState.stopReason,
      completed: !!(finalSt && finalSt.status === 'complete'),
      ticksRun, simSeconds: r2(ticksRun * tickMs / 1000), simMinutes: r2(ticksRun * tickMs / 60000),
      wallMs: r2(totalWallMs), wallSeconds: r2(totalWallMs / 1000), msPerTick: ticksRun ? r2(totalWallMs / ticksRun * 1000) / 1000 : null, ticksPerSecond: totalWallMs > 0 ? r2(ticksRun / (totalWallMs / 1000)) : null,
      wallCapHit: loopState.stopReason === 'wall_cap', tickCapHit: loopState.stopReason === 'max_ticks',
      avgSimSecondsPerWallSecond: totalWallMs > 0 ? r2((ticksRun * tickMs / 1000) / (totalWallMs / 1000)) : null,
    };

    // events -> compact summary + key timelines
    const evCounts = {}; const interruptedByReason = {}; const failReasons = {}; const failKinds = {}; const startedByKind = {};
    const autoWorkByKind = {}, autoWorkByItem = {}, autoWorkByBot = {};
    const autoEatList = [];
    const lockInstalledEvents = [], doorAuthorizedEvents = [];
    const botDeaths = [];
    for (const ev of events) {
      evCounts[ev.type] = (evCounts[ev.type] || 0) + 1;
      if (ev.type === 'worker:interrupted') { const k = String(ev.reason || 'unknown'); interruptedByReason[k] = (interruptedByReason[k] || 0) + 1; }
      if (ev.type === 'construction:order_started') startedByKind[ev.kind] = (startedByKind[ev.kind] || 0) + 1;
      if (ev.type === 'construction:order_failed') { failReasons[ev.reason] = (failReasons[ev.reason] || 0) + 1; failKinds[ev.kind] = (failKinds[ev.kind] || 0) + 1; }
      if (ev.type === 'survival:bot_died') botDeaths.push({ botId: ev.botId, tick: eventTick(ev.at), cause: ev.cause || null, hunger: ev.hunger === undefined ? null : r1(ev.hunger), water: ev.water === undefined ? null : r1(ev.water), damage: ev.damage === undefined ? null : r2(ev.damage) });
      // Food/idle revamp event names: `idle:auto_work` = idle-recovery picked
      // self-directed work; `discovery:auto_eat_started` = boundary auto-eat.
      if (ev.type === 'idle:auto_work') {
        const k = String(ev.kind || 'unknown'); autoWorkByKind[k] = (autoWorkByKind[k] || 0) + 1;
        if (ev.item) autoWorkByItem[String(ev.item)] = (autoWorkByItem[String(ev.item)] || 0) + 1;
        autoWorkByBot[ev.botId || '?'] = (autoWorkByBot[ev.botId || '?'] || 0) + 1;
      }
      if (ev.type === 'discovery:auto_eat_started') autoEatList.push({ botId: ev.botId || null, tick: eventTick(ev.at), simSec: r2(eventTick(ev.at) * tickMs / 1000), hunger: ev.hunger === undefined ? null : r1(ev.hunger), water: ev.water === undefined ? null : r1(ev.water), berries: ev.berries === undefined ? null : ev.berries, source: ev.source || null });
      if (ev.type === 'construction:lock_installed') lockInstalledEvents.push({ tick: eventTick(ev.at), simSec: r2(eventTick(ev.at) * tickMs / 1000), slotId: ev.slotId || null, uid: ev.uid || null });
      if (ev.type === 'construction:door_authorized') doorAuthorizedEvents.push({ tick: eventTick(ev.at), simSec: r2(eventTick(ev.at) * tickMs / 1000), slotId: ev.slotId || null, uid: ev.uid || null, crewAuthorized: ev.crewAuthorized === true });
    }
    result.lockTimeline = { lockInstalled: lockInstalledEvents, doorAuthorized: doorAuthorizedEvents };
    // death minima: fold death-event hunger/water into per-bot minima and record
    for (const d of botDeaths) {
      let s = botStats[d.botId];
      if (!s) s = botStats[d.botId] = { id: d.botId, name: null, firstSeenTick: null, lastSeenTick: null, minHunger: 100, minWater: 100, minHealth: 100, lowNeedTicks: 0, zeroNeedTicks: 0, idleNoTaskActionTicks: 0, trulyIdleTicks: 0, walkingNoTaskTicks: 0, taskTicks: 0, last: null };
      if (d.hunger !== null && d.hunger < s.minHunger) { s.minHunger = d.hunger; s.minHungerAt = d.tick; }
      if (d.water !== null && d.water < s.minWater) { s.minWater = d.water; s.minWaterAt = d.tick; }
      s.minHealth = 0; s.diedAtTick = d.tick; s.deathCause = d.cause;
    }
    result.deaths = botDeaths;

    // parts summary (final ledger)
    const partsFinal = finalSt ? Object.values(finalSt.ledger.parts) : [];
    const slotsFinal = finalSt ? Object.values(finalSt.ledger.slots) : [];
    const installedParts = partsFinal.filter((p) => p.state === 'installed');
    result.partSummary = {
      partsInstalled: installedParts.length, partsTotal: partsFinal.length,
      installedByRole: countBy(installedParts, 'role'), installedByType: countBy(installedParts, 'type'),
      installedByStorey: countBy(installedParts, 'storey'),
      slotsInstalled: slotsFinal.filter((s) => s.state === 'installed').length, slotsTotal: slotsFinal.length,
      slotsByType: countBy(slotsFinal, 'type'), slotsByState: countBy(slotsFinal, 'state'),
      uninstalledParts: partsFinal.filter((p) => p.state !== 'installed').map((p) => ({ type: p.type, role: p.role, storey: p.storey, state: p.state })).slice(0, 30),
      uninstalledSlots: slotsFinal.filter((s) => s.state !== 'installed').map((s) => ({ id: s.id, type: s.type, state: s.state, locked: s.locked, missingCrew: Array.isArray(s.missingCrew) ? s.missingCrew.length : undefined })),
    };
    result.installLog = installLog;
    result.bootstrapLog = bootLog;

    // orders
    const openClaims = finalSt ? Object.values(finalSt.ledger.claims) : [];
    const openByKind = countBy(openClaims, 'kind');
    const doneByKind = {};
    for (const k of Object.keys(startedByKind)) { const v = startedByKind[k] - (failKinds[k] || 0) - (openByKind[k] || 0); if (v !== 0) doneByKind[k] = v; }
    result.orders = {
      ordersStarted: finalSt ? finalSt.stats.ordersStarted : null, ordersDone: finalSt ? finalSt.stats.ordersDone : null, ordersFailed: finalSt ? finalSt.stats.ordersFailed : null,
      startedByKind, failedByKind: failKinds, derivedDoneByKind: doneByKind, openClaimsByKind: openByKind,
      unaccounted: finalSt ? finalSt.stats.ordersStarted - finalSt.stats.ordersDone - finalSt.stats.ordersFailed - openClaims.length : null,
      failuresByReason: failReasons,
      siteStats: finalSt ? clone(finalSt.stats) : null,
      ledgerProgress: {
        partsInstalled: installedParts.length, partsTotal: partsFinal.length,
        slotsInstalled: slotsFinal.filter((s) => s.state === 'installed').length, slotsTotal: slotsFinal.length,
        note: 'computed from the live ledger; site.stats.partsInstalled/slotsInstalled raw counters can stay 0',
      },
      delivered: finalSt ? clone(finalSt.ledger.delivered || {}) : {},
      carried: finalSt ? clone(finalSt.ledger.carried || {}) : {},
      stock: finalSt ? clone(finalSt.ledger.stock || {}) : {},
      remainingRawNeeds: finalSt && finalSt.ledger.remaining ? clone(finalSt.ledger.remaining.rawNeeds || {}) : null,
      remainingOps: finalSt && finalSt.ledger.remaining && Array.isArray(finalSt.ledger.remaining.operations) ? finalSt.ledger.remaining.operations.map((o) => ({ kind: o.kind, output: o.output || null, input: o.input || null, outputCount: o.outputCount, batches: o.batches })).slice(0, 40) : [],
    };

    // idle
    const frac = (n, d) => (d > 0 ? r2(n / d * 100) / 100 : null);
    result.idle = {
      definitions: {
        activeBotTicks: 'sum over ticks where site.status === active of living bots in the roster',
        noTaskActionBotTicks: 'bot-ticks with no worker task (running/interrupted) and no active ActionRuntime action, while site active',
        trulyIdleBotTicks: 'noTaskAction AND body not moving/walking',
        walkingNoTaskBotTicks: 'no task/action but walking (e.g. survival search travel)',
        lowPriorityOnlyBotTicks: 'task present but it is a lowPriority fallback (e.g. return home)',
      },
      activeSiteTicks: idle.activeSiteTicks, activeBotTicks: idle.activeBotTicks,
      noTaskActionBotTicks: idle.noTaskActionBotTicks, noTaskActionFraction: frac(idle.noTaskActionBotTicks, idle.activeBotTicks),
      trulyIdleBotTicks: idle.trulyIdleBotTicks, trulyIdleFraction: frac(idle.trulyIdleBotTicks, idle.activeBotTicks),
      walkingNoTaskBotTicks: idle.walkingNoTaskBotTicks, walkingNoTaskFraction: frac(idle.walkingNoTaskBotTicks, idle.activeBotTicks),
      lowPriorityOnlyBotTicks: idle.lowPriorityOnlyBotTicks, lowPriorityOnlyFraction: frac(idle.lowPriorityOnlyBotTicks, idle.activeBotTicks),
      noTaskActionAndNoClaimBotTicks: idle.noTaskActionAndNoClaimBotTicks,
      autoWorkEvents: evCounts['idle:auto_work'] || 0,
      idleRecoveryStats: r.agents.idle && r.agents.idle.stats ? clone(r.agents.idle.stats) : null,
      perBot: Object.fromEntries(Object.entries(botStats).map(([id, s]) => [id, { idleNoTaskActionTicks: s.idleNoTaskActionTicks || 0, trulyIdleTicks: s.trulyIdleTicks || 0, walkingNoTaskTicks: s.walkingNoTaskTicks || 0, taskTicks: s.taskTicks || 0, activeTicks: idle.activeSiteTicks }])),
      taskTicksByLabel,
    };

    // needs / low-need / foraging
    const disc = r.agents.discovery || {};
    const ds = disc.stats || {};
    const workerStats = (r.agents.worker && r.agents.worker.stats) || {};
    const activityStats = (r.agents.activities && r.agents.activities.stats) || {};
    const episodeStats = { episodes: episodes.length, episodesByBot, forageStarted: evCounts['discovery:survival_forage_started'] || 0, searchStarted: evCounts['discovery:survival_search_started'] || 0, autoEatStarted: evCounts['discovery:auto_eat_started'] || 0, autoWorkStarted: evCounts['idle:auto_work'] || 0 };
    result.needs = {
      policy: { lowNeedEnter: PROGRESS.lowNeedEnter, lowNeedExit: PROGRESS.lowNeedExit, foodSearchEnter: PROGRESS.foodSearchEnter, berryReserve: PROGRESS.berryReserve },
      lowNeedPreempts: interruptedByReason.low_need || 0,
      workerInterruptedByReason: interruptedByReason,
      workerInterruptedTotal: evCounts['worker:interrupted'] || 0,
      workerResumed: evCounts['worker:resumed'] || 0,
      episodes: episodes,
      episodeStats,
      discoveryStats: clone(ds),
      lowNeedEnterBotTicks: needs.lowNeedEnterTicks,
      below20BotTicks: needs.below20Ticks,
      zeroNeedBotTicks: needs.zeroNeedTicks,
      workerStats: clone(workerStats),
      activityStats: clone(activityStats),
      autoWork: { events: evCounts['idle:auto_work'] || 0, byKind: autoWorkByKind, byItem: autoWorkByItem, byBot: autoWorkByBot },
      autoEat: { events: autoEatList.length, list: autoEatList },
      events: { autoEatStarted: evCounts['discovery:auto_eat_started'] || 0, forageStarted: evCounts['discovery:survival_forage_started'] || 0, searchStarted: evCounts['discovery:survival_search_started'] || 0 },
    };

    // hunger minima
    const hungerRows = Object.values(botStats).map((s) => ({ botId: s.id, name: s.name, minHunger: s.minHunger === undefined ? null : r1(s.minHunger), minHungerAtTick: s.minHungerAt === null || s.minHungerAt === undefined ? null : s.minHungerAt, minWater: s.minWater === undefined ? null : r1(s.minWater), minWaterAtTick: s.minWaterAt === null || s.minWaterAt === undefined ? null : s.minWaterAt, minHealth: s.minHealth === undefined ? null : r1(s.minHealth), lowNeedEnterBotTicks: s.lowNeedTicks || 0, below20BotTicks: s.below20Ticks || 0, zeroNeedBotTicks: s.zeroNeedTicks || 0, diedAtTick: s.diedAtTick || null, deathCause: s.deathCause || null, last: s.last || null, lastSeenTick: s.lastSeenTick }));
    const minOf = (key) => { let best = null; for (const row of hungerRows) if (row[key] !== null && (best === null || row[key] < best.value)) best = { botId: row.botId, value: row[key], atTick: row[key === 'minHunger' ? 'minHungerAtTick' : 'minWaterAtTick'] }; return best; };
    result.hunger = { globalMinHunger: minOf('minHunger'), globalMinWater: minOf('minWater'), globalMinHealth: (() => { let best = null; for (const row of hungerRows) if (row.minHealth !== null && (best === null || row.minHealth < best.value)) best = { botId: row.botId, value: row.minHealth }; return best; })(), perBot: hungerRows };

    // furnaces + deployables
    result.furnaces = furnaceReport(r, finalSt, bp, seenDeploys);
    result.deployables = deployableReport(r, finalSt, bp, seenDeploys);
    result.worldTruth = worldTruth(r);
    result.knowledge = knowledgeSummary(r);
    result.botsFinal = [...r.agents.bots.values()].map((rec) => ({ id: rec.id, name: rec.player.name, teamId: rec.player.teamId, alive: rec.player.alive !== false, health: r1(rec.player.health), hunger: r1(rec.player.hunger), water: r1(rec.player.water), x: r2(rec.player.x), z: r2(rec.player.z), task: liveTaskLabel(r, rec.id), inventory: invCounts(rec) }));
    result.bottlenecks = {
      lastError: finalSt && finalSt.ledger.lastError ? clone(finalSt.ledger.lastError) : null,
      gapsByBot: finalSt ? clone(finalSt.ledger.gapsByBot || {}) : {},
      openClaims: openClaims.map((cl) => ({ kind: cl.kind, key: cl.key, botId: cl.botId, label: cl.label, paused: !!cl.paused })),
      failures: finalSt ? clone(finalSt.ledger.failures || []) : [],
      navigationBlocks: finalSt ? clone(finalSt.ledger.navigationBlocks || {}) : {},
      approachBlocks: finalSt ? finalSt.stats.approachBlocks : null,
      claimsAtEnd: openClaims.length,
      skippedAtStart: teamBuild.skipped || [],
      eventsSummary: { countsByType: evCounts, interruptedByReason },
    };
    result.profile = { wrapped: profile.wrapped, ...profile.prof, note: 'chooseApproach/findPath counters wrap the in-tree prototypes; ms is inclusive wrapper time' };
    result.finalSiteStatus = finalSt ? finalSt.status : null;
    result.eventsForReview = events.filter((ev) => /^(worker:(?:interrupted|resumed)|survival:|discovery:(?:survival|auto_)|idle:|construction:(?:lock_installed|lock_missing|door_authorized|complete|bootstrap_complete|order_failed))/.test(ev.type)).map((ev) => ({ type: ev.type, tick: eventTick(ev.at), botId: ev.botId || null, reason: ev.reason || null, cause: ev.cause || null, kind: ev.kind || null, item: ev.item || null, source: ev.source || null, slotId: ev.slotId || null, uid: ev.uid || null, hunger: ev.hunger === undefined ? undefined : r1(ev.hunger), water: ev.water === undefined ? undefined : r1(ev.water), berries: ev.berries === undefined ? undefined : ev.berries }));

    // write JSON + print final summary
    const jsonPath = opts.jsonOut ? path.resolve(ROOT, opts.jsonOut) : path.resolve(ROOT, '.qwen', 'bench_runs', opts.label + '.json');
    result.jsonOut = jsonPath;
    fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
    fs.writeFileSync(jsonPath, JSON.stringify(result, null, 2));
    printFinal(result, opts);
    return result;
  } finally {
    Date.now = realNow;
    terrain.sampleTerrain = origSampleTerrain;
    if (loopState.r && loopState.r.timer) { try { clearInterval(loopState.r.timer); } catch (e) { /* ignore */ } }
  }
}

// ---------------------------------------------------------------------------
// Aggregation helpers
// ---------------------------------------------------------------------------
function countBy(list, key) { const o = {}; for (const it of list || []) { const k = it && it[key] !== undefined ? String(it[key]) : 'undefined'; o[k] = (o[k] || 0) + 1; } return o; }
function normalizeTaskLabel(name) {
  return String(name || '').replace(/^Crew build \w+ #\d+ · /, '').replace(/^Build request \w+ #\d+ · /, '').replace(/\s*\(.*$/, '').replace(/\b(?:stone|metal|hemp|wood|berry|tree|node)[-:]?\d+\b/gi, '…').slice(0, 60) || '(unnamed)';
}
function liveTaskLabel(r, id) {
  const l = r.agents.worker && r.agents.worker.lastByBot ? r.agents.worker.lastByBot.get(String(id)) : null;
  if (!l) return '(none)';
  return normalizeTaskLabel(l.name) + (l.status === 'interrupted' ? ' [interrupted]' : l.status === 'running' ? '' : ' [' + l.status + ']');
}
function worldTruth(r) {
  const w = r.world, v = r.worldView, s = r._scenerySync || { syncs: 0, added: 0, trees: 0, resources: 0, hemp: 0, berries: 0 };
  const res = [...w.resources.values()], aliveRes = res.filter((n) => n.alive !== false);
  const allTypes = { stone: 0, metal: 0, other: 0 };
  for (const n of res) { if (n.type === 'stone') allTypes.stone++; else if (n.type === 'metal') allTypes.metal++; else allTypes.other++; }
  return {
    catalogs: { trees: v.treeCatalog.size, resources: v.resourceCatalog.size, hemp: v.hempCatalog.size, berries: v.berryCatalog.size },
    admitted: { trees: w.trees.size, resources: w.resources.size, resourceTypes: { stone: aliveRes.filter((n) => n.type === 'stone').length, metal: aliveRes.filter((n) => n.type === 'metal').length, other: aliveRes.filter((n) => n.type !== 'stone' && n.type !== 'metal').length }, hemp: w.hemp.size, berries: w.berries.size },
    resourcesAllByType: allTypes, depletedResources: res.length - aliveRes.length,
    scenerySync: { syncs: s.syncs, added: s.added, trees: s.trees, resources: s.resources, hemp: s.hemp, berries: s.berries },
    builds: w.builds.size, deployables: w.deployables.size,
  };
}
function knowledgeSummary(r) {
  const k = r.agents.knowledge; if (!k) return null;
  const summarize = (store) => { const out = { trees: 0, stone: 0, metal: 0, otherResources: 0, hemp: 0, berries: 0, structures: 0, total: 0 }; if (!store) return out; for (const rec of store.values()) { out.total++; if (rec.kind === 'tree') out.trees++; else if (rec.kind === 'hemp') out.hemp++; else if (rec.kind === 'berry') out.berries++; else if (rec.kind === 'structure') out.structures++; else if (rec.kind === 'resource') { if (rec.type === 'stone') out.stone++; else if (rec.type === 'metal') out.metal++; else out.otherResources++; } } return out; };
  const perBot = {};
  for (const id of k.perBot.keys()) perBot[id] = summarize(k.perBot.get(id));
  const teams = {};
  for (const [tid, store] of k.perGroup.entries()) teams[tid] = summarize(store);
  return { perBot, teams, stats: clone(k.stats || {}) };
}
function polyContains(poly, x, z) {
  if (!Array.isArray(poly) || poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = Number(poly[i][0]), zi = Number(poly[i][1]), xj = Number(poly[j][0]), zj = Number(poly[j][1]);
    if (![xi, zi, xj, zj].every(Number.isFinite)) continue;
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) inside = !inside;
  }
  return inside;
}
// Index installed structural tiles in WORLD space from the authoritative
// world.builds descriptors (blueprint part.d is local; worldDescriptor adds
// placement yaw/offset/baseY). Also maps ledger slots -> blueprint slot defs.
// NOTE: data.hostNid on a deployable is a PER-BOT build sequence number
// (rec.nextBuildNid), so it is NOT globally unique across a crew; host tiles
// are resolved geometrically (world polygon + surface top) and cross-checked
// against the blueprint slot's declared pose.hostPartId. This keeps furnace /
// furniture tile accounting correct for dense multi-storey bases too.
function siteTileIndex(r, site, bp) {
  const parts = {}, slotDefs = {};
  for (const [pid, p] of Object.entries((site && site.ledger.parts) || {})) {
    if (!p || p.state !== 'installed' || !p.uid) continue;
    const b = r.world.builds.get(p.uid), d = b && b.d;
    parts[pid] = {
      partId: pid, uid: p.uid, role: p.role, type: p.type, storey: p.storey, owner: b ? b.owner : null,
      x: d && Number.isFinite(Number(d.x)) ? Number(d.x) : null, z: d && Number.isFinite(Number(d.z)) ? Number(d.z) : null,
      cx: d && Number.isFinite(Number(d.cx)) ? Number(d.cx) : (d && Number.isFinite(Number(d.x)) ? Number(d.x) : null),
      cz: d && Number.isFinite(Number(d.cz)) ? Number(d.cz) : (d && Number.isFinite(Number(d.z)) ? Number(d.z) : null),
      top: d && Number.isFinite(Number(d.top)) ? Number(d.top) : null,
      poly: d && Array.isArray(d.poly) ? d.poly : null,
    };
  }
  for (const def of (bp && bp.slots) || []) slotDefs[def.id] = def;
  return { parts, slotDefs };
}
function locateDeployable(d, site, index) {
  const data = d.data || {}, x = Number(data.x), z = Number(data.z), base = Number(data.base);
  const isDoor = DOOR_TYPES.includes(d.type);
  // Slot matched by the authoritative ledger uid (slot id -> deployable uid).
  let slotId = null, slotDef = null;
  for (const [sid, s] of Object.entries((site && site.ledger.slots) || {})) { if (s && s.uid === d.uid) { slotId = sid; slotDef = index.slotDefs[sid] || null; break; } }
  const expectedPartId = slotDef && slotDef.pose && slotDef.pose.hostPartId ? slotDef.pose.hostPartId : (slotDef && slotDef.hostPartId ? slotDef.hostPartId : null);
  const out = {
    uid: d.uid, type: d.type, owner: d.owner, x: r2(x), z: r2(z), base: Number.isFinite(base) ? r2(base) : null,
    supportType: data.supportType || null, slotId, slotRole: slotDef ? (slotDef.role || null) : null,
    expectedHostPartId: expectedPartId, expectedHostPartRole: expectedPartId && index.parts[expectedPartId] ? index.parts[expectedPartId].role : null,
  };
  if (isDoor) {
    // Doors live in a wall_doorway: blueprint pose.hostPartId is authoritative;
    // fall back to the nearest installed wall tile.
    let tile = expectedPartId && index.parts[expectedPartId] ? index.parts[expectedPartId] : null;
    if (!tile || tile.role !== 'wall') {
      let best = null;
      for (const t of Object.values(index.parts)) {
        if (t.role !== 'wall' || t.cx === null || t.cz === null) continue;
        const dist = Math.hypot(t.cx - x, t.cz - z);
        if (dist <= 1.8 && (!best || dist < best.dist)) best = { t, dist };
      }
      tile = best ? best.t : null;
    }
    out.hostTile = tile ? { partId: tile.partId, role: tile.role, type: tile.type, storey: tile.storey, center: [r2(tile.cx), r2(tile.cz)] } : null;
    out.hostResolvedBy = tile && expectedPartId === tile.partId ? 'blueprint_slot_pose' : (tile ? 'nearest_wall' : 'unresolved');
    out.expectedHostMatches = expectedPartId ? (tile ? expectedPartId === tile.partId : null) : null;
    return out;
  }
  // Furniture / floor deployables: the supporting tile is the installed
  // foundation/slab whose WORLD polygon contains the deployable centre and
  // whose surface top matches the deployable base height (storey-aware).
  let best = null;
  for (const t of Object.values(index.parts)) {
    if (t.role !== 'foundation' && t.role !== 'slab') continue;
    if (!t.poly || t.top === null || !Number.isFinite(x) || !Number.isFinite(z)) continue;
    if (!polyContains(t.poly, x, z)) continue;
    const delta = Number.isFinite(base) ? Math.abs(t.top - base) : 0;
    if (Number.isFinite(base) && delta > 0.75) continue;
    const preferSlab = t.role === 'slab' && best && best.t.role === 'foundation' && delta === best.delta;
    if (!best || delta < best.delta || preferSlab) best = { t, delta };
  }
  let tile = best ? best.t : (expectedPartId && index.parts[expectedPartId] ? index.parts[expectedPartId] : null);
  if (tile === null && expectedPartId && index.parts[expectedPartId]) tile = index.parts[expectedPartId];
  out.hostTile = tile ? { partId: tile.partId, role: tile.role, type: tile.type, storey: tile.storey, center: [r2(tile.cx), r2(tile.cz)] } : null;
  out.hostResolvedBy = best ? 'world_polygon+surface_top' : (tile ? 'blueprint_slot_pose' : 'unresolved');
  out.expectedHostMatches = expectedPartId ? (tile ? expectedPartId === tile.partId : null) : null;
  out.supportTypeMatchesTile = tile ? !!(out.supportType && tile.type === out.supportType) : null;
  return out;
}
function tileKeyOf(loc) { return loc.hostTile ? loc.hostTile.partId : 'unresolved:' + loc.uid; }
function furnaceReport(r, site, bp, seenDeploys) {
  const index = siteTileIndex(r, site, bp);
  const furnaces = [...r.world.deployables.values()].filter((d) => d.type === 'furnace');
  const placed = furnaces.map((d) => {
    const loc = locateDeployable(d, site, index);
    const first = seenDeploys.get(d.uid) || null;
    return {
      ...loc,
      lit: !!(d.state && d.state.on),
      onFoundationTile: !!(loc.hostTile && loc.hostTile.role === 'foundation'),
      onSlabTile: !!(loc.hostTile && loc.hostTile.role === 'slab'),
      firstSeenTick: first ? first.tick : null, firstSeenSimSec: first ? first.simSec : null, firstSeenWallMs: first ? first.wallMs : null,
    };
  });
  const tileMap = new Map(), tilesUsed = [];
  for (const f of placed) {
    const k = tileKeyOf(f);
    let t = tileMap.get(k);
    if (!t) { t = { key: k, partId: f.hostTile ? f.hostTile.partId : null, role: f.hostTile ? f.hostTile.role : null, type: f.hostTile ? f.hostTile.type : null, storey: f.hostTile ? f.hostTile.storey : null, center: f.hostTile ? f.hostTile.center : null, furnaceUids: [], count: 0, firstFurnaceTick: f.firstSeenTick }; tileMap.set(k, t); tilesUsed.push(t); }
    t.furnaceUids.push(f.uid); t.count++;
    if (f.firstSeenTick !== null && (t.firstFurnaceTick === null || f.firstSeenTick < t.firstFurnaceTick)) t.firstFurnaceTick = f.firstSeenTick;
  }
  const slotDefs = (bp.slots || []).filter((s) => s.type === 'furnace' || (Array.isArray(s.accepts) && s.accepts.includes('furnace')));
  const requiredSlotIds = slotDefs.filter((s) => s.required).map((s) => s.id);
  const slotStates = slotDefs.map((s) => ({ id: s.id, required: !!s.required, accepts: s.accepts ? s.accepts.slice() : [], hostPartId: s.pose && s.pose.hostPartId ? s.pose.hostPartId : null, state: site && site.ledger.slots[s.id] ? site.ledger.slots[s.id].state : null, uid: site && site.ledger.slots[s.id] ? site.ledger.slots[s.id].uid || null : null }));
  const installedParts = site ? Object.values(site.ledger.parts).filter((p) => p.state === 'installed') : [];
  const totalFoundations = (bp.parts || []).filter((p) => p.role === 'foundation').length;
  return {
    requiredByBlueprint: requiredSlotIds.length, requiredFurnaceSlotIds: requiredSlotIds,
    requiredFurnaceSlotsInstalled: slotStates.filter((s) => s.required && s.state === 'installed').length,
    placedCount: placed.length, placed,
    distinctTilesUsed: tilesUsed.length, tilesUsed,
    distinctFoundationTilesUsed: tilesUsed.filter((t) => t.role === 'foundation').length,
    distinctSlabTilesUsed: tilesUsed.filter((t) => t.role === 'slab').length,
    distinctHostPartsUsed: tilesUsed.map((t) => t.partId).filter(Boolean),
    hostPartRoles: countBy(tilesUsed.map((t) => ({ role: t.role || 'unresolved' })), 'role'),
    hostPartTypes: countBy(tilesUsed.map((t) => ({ type: t.type || 'unresolved' })), 'type'),
    allOnFoundationTiles: placed.length > 0 && placed.every((f) => f.onFoundationTile),
    allResolved: placed.every((f) => !!f.hostTile),
    unresolved: placed.filter((f) => !f.hostTile).map((f) => f.uid),
    expectedHostMismatches: placed.filter((f) => f.expectedHostMatches === false).map((f) => ({ uid: f.uid, expectedHostPartId: f.expectedHostPartId, actual: f.hostTile && f.hostTile.partId })),
    foundationTilesTotalInBlueprint: totalFoundations,
    foundationsInstalled: installedParts.filter((p) => p.role === 'foundation').length,
    floorSlabsInstalled: installedParts.filter((p) => p.role === 'slab').length,
    extraFurnaceDeployables: Math.max(0, furnaces.length - slotDefs.length),
    slotStates,
  };
}
function deployableReport(r, site, bp, seenDeploys) {
  const index = siteTileIndex(r, site, bp);
  const list = [...r.world.deployables.values()].map((d) => {
    const first = seenDeploys.get(d.uid) || null;
    const rec = { ...locateDeployable(d, site, index), firstSeenTick: first ? first.tick : null, firstSeenSimSec: first ? first.simSec : null, firstSeenWallMs: first ? first.wallMs : null };
    if (DOOR_TYPES.includes(d.type)) {
      const lock = d.data && d.data.lock;
      rec.door = { locked: !!(lock && lock.locked === true), codeSet: !!(lock && lock.code), codeMatchesSite: !!(lock && site && lock.code === site.lockCode), authorizedCount: lock && Array.isArray(lock.authorized) ? lock.authorized.length : 0, authorized: lock && Array.isArray(lock.authorized) ? lock.authorized.slice() : [] };
    }
    if (d.type === 'furnace') rec.lit = !!(d.state && d.state.on);
    if (d.type === 'tool_cupboard') rec.authorized = Array.isArray(d.authorized) ? d.authorized.slice() : [];
    return rec;
  });
  // Whole-furniture occupancy, storey-aware: which structural tiles hold how
  // many deployables (furnace/sleeping_bag/chest/cupboard/door...). Dense bases
  // can then be checked for per-tile furniture counts and unresolved slots.
  const tileMap = new Map(), tiles = [];
  for (const rec of list) {
    if (!rec.hostTile) continue;
    const k = rec.hostTile.partId;
    let t = tileMap.get(k);
    if (!t) { t = { partId: k, role: rec.hostTile.role, type: rec.hostTile.type, storey: rec.hostTile.storey, center: rec.hostTile.center, items: [], count: 0 }; tileMap.set(k, t); tiles.push(t); }
    t.items.push(rec.type + ':' + rec.uid); t.count++;
  }
  const unresolved = list.filter((rec) => !rec.hostTile).map((rec) => ({ uid: rec.uid, type: rec.type, x: rec.x, z: rec.z }));
  return {
    count: list.length, countsByType: countBy(list, 'type'), list,
    occupancy: {
      distinctTilesWithDeployables: tiles.length,
      byTileRole: countBy(tiles.map((t) => ({ role: t.role || 'unknown' })), 'role'),
      byTileType: countBy(tiles.map((t) => ({ type: t.type || 'unknown' })), 'type'),
      tilesWithFurnaces: tiles.filter((t) => t.items.some((s) => s.startsWith('furnace:'))).length,
      tilesWithSleepingBags: tiles.filter((t) => t.items.some((s) => s.startsWith('sleeping_bag:'))).length,
      tilesWithChests: tiles.filter((t) => t.items.some((s) => s.startsWith('chest:') || s.startsWith('small_chest:'))).length,
      maxDeployablesOnOneTile: tiles.reduce((m, t) => Math.max(m, t.count), 0),
      tiles: tiles.map((t) => ({ partId: t.partId, role: t.role, type: t.type, storey: t.storey, center: t.center, count: t.count, items: t.items })),
      unresolved,
    },
  };
}

// ---------------------------------------------------------------------------
// Progress + final human-readable output
// ---------------------------------------------------------------------------
function compact(o) {
  try { return Object.entries(o || {}).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => k + '=' + (typeof v === 'object' ? JSON.stringify(v) : v)).join(' '); } catch (e) { return ''; }
}
function shortTask(r, rec) {
  const l = r.agents.worker && r.agents.worker.lastByBot ? r.agents.worker.lastByBot.get(String(rec.id)) : null;
  if (!l) return 'idle';
  return (l.status === 'interrupted' ? 'int!' : '') + normalizeTaskLabel(l.name);
}
function progressSnapshot(tick, st, wallMs) {
  const parts = Object.values(st.ledger.parts), slots = Object.values(st.ledger.slots);
  return {
    tick, simSec: r2(tick * 0.1), wallMs: r2(wallMs),
    siteStatus: st.status,
    partsInstalled: parts.filter((p) => p.state === 'installed').length, partsTotal: parts.length,
    slotsInstalled: slots.filter((s) => s.state === 'installed').length, slotsTotal: slots.length,
    ordersStarted: st.stats.ordersStarted, ordersDone: st.stats.ordersDone, ordersFailed: st.stats.ordersFailed,
    remainingRawNeeds: st.ledger.remaining ? clone(st.ledger.remaining.rawNeeds || {}) : null,
    openClaims: Object.values(st.ledger.claims).map((c) => c.kind + ':' + (c.botId || '?')),
    lastError: st.ledger.lastError ? (st.ledger.lastError.gap || st.ledger.lastError.reason || 'error') : null,
  };
}
function printProgress(r, st, tick, wallMs, idle, opts, counts) {
  const snap = progressSnapshot(tick, st, wallMs);
  const disc = r.agents.discovery ? r.agents.discovery.stats : {};
  const raw = snap.remainingRawNeeds || {};
  const rawStr = ['wood', 'stone', 'metal_ore', 'cloth'].filter((k) => raw[k] !== undefined).map((k) => k + ' ' + raw[k]).join(' ') || '-';
  const claimStr = snap.openClaims.length ? snap.openClaims.join(',') : '-';
  const bots = [...r.agents.bots.values()].map((rec) => {
    const p = rec.player;
    const berries = invCounts(rec).berries || 0;
    return rec.id.replace(/^bot-/, 'b') + ':' + shortTask(r, rec).slice(0, 26) + '@' + Math.round(p.x) + ',' + Math.round(p.z) + ' h' + Math.round(p.hunger) + (berries ? ' b' + berries : '');
  });
  console.log('[progress ' + opts.label + '] tick=' + tick + ' sim=' + snap.simSec.toFixed(1) + 's wall=' + (wallMs / 1000).toFixed(2) + 's | ' + st.status + ' parts=' + snap.partsInstalled + '/' + snap.partsTotal + ' slots=' + snap.slotsInstalled + '/' + snap.slotsTotal + ' orders=' + snap.ordersStarted + '/' + snap.ordersDone + '/' + snap.ordersFailed + ' | idle(noTaskAction)=' + idle.noTaskActionBotTicks + '/' + idle.activeBotTicks + ' trulyIdle=' + idle.trulyIdleBotTicks + ' | lowNeedPreempts=' + ((counts && counts.lowNeed) || 0) + ' autoEat=' + ((counts && counts.autoEat) || 0) + ' autoWork=' + ((counts && counts.autoWork) || 0) + ' explores=' + (disc.explores || 0) + ' | raw ' + rawStr + ' | claims ' + claimStr + ' | err ' + (snap.lastError || '-'));
  console.log('           bots ' + bots.join(' | '));
}
function printFinal(res, opts) {
  const o = res.outcome, m = res.milestones, p = res.partSummary, id = res.idle, n = res.needs, f = res.furnaces, h = res.hunger, ord = res.orders;
  const L = [];
  L.push('');
  L.push('================ CREW REVAMP BENCH [' + res.label + '] ================');
  L.push('provenance: ' + (res.provenance.head ? 'HEAD ' + res.provenance.head + ' @ ' + (res.provenance.branch || '?') + (res.provenance.dirtyProduct.length ? ' DIRTY[' + res.provenance.dirtyProduct.join(',') + ']' : ' clean') : 'no git (archive copy)') + (res.provenance.note ? ' | ' + res.provenance.note : ''));
  L.push('config: ticks=' + opts.maxTicks + ' wallCap=' + opts.maxWallSec + 's seed=' + opts.seed + ' scene=' + res.config.sceneRadius + ' stream=' + opts.streamRadius + 'm');
  L.push('world: trees ' + res.world.trees.count + ' (' + res.world.trees.minM + '-' + res.world.trees.maxM + 'm), stone ' + res.world.stone.count + ' [' + res.world.stone.radii.join(',') + 'm], metal ' + res.world.metal.count + ' [' + res.world.metal.radii.join(',') + 'm], hemp ' + res.world.hemp.count + ' (' + res.world.hemp.minM + '-' + res.world.hemp.maxM + 'm), berries ' + res.world.berries.count + ' (' + res.world.berries.minM + '-' + res.world.berries.maxM + 'm)');
  L.push('payload: trees ' + res.payload.counts.trees + ' resources ' + res.payload.counts.resources + ' hemp ' + res.payload.counts.hemp + ' berries ' + res.payload.counts.berries + ' | after initial stream: ' + compact(res.setup.worldTruthAfterInitialSync && res.setup.worldTruthAfterInitialSync.catalogs) + ' | syncs ' + ((res.worldTruth.scenerySync || {}).syncs || 0));
  L.push('site: ' + (res.setup.site ? res.setup.site.style + ' "' + res.setup.site.title + '" ' + res.setup.site.partsTotal + ' parts / ' + res.setup.site.slotsTotal + ' slots, rules ' + JSON.stringify(res.setup.site.rules) + ', required raw ' + JSON.stringify(res.setup.site.requiredRawNeeds) : '-'));
  L.push('OUTCOME: ' + o.status + ' | ticks=' + o.ticksRun + ' sim=' + o.simSeconds + 's (' + o.simMinutes + ' min) wall=' + o.wallSeconds + 's (' + o.wallMs + 'ms) avg=' + o.msPerTick + 'ms/tick (' + o.ticksPerSecond + ' ticks/s)');
  L.push('MILESTONES (tick | simSec | wallMs):');
  for (const k of ['firstFoundation', 'firstWallOrDoorway', 'firstDoorwayPart', 'firstDoorInstalled', 'firstDoorUnlocked', 'firstCodeLock', 'allCodeLocksInstalled', 'firstDoorAuthorized', 'allDoorsAuthorized', 'firstFurnace', 'allBootstrap', 'allSlotsInstalled', 'allPartsInstalled', 'siteComplete']) {
    const v = m[k];
    L.push('  ' + k.padEnd(22) + ' ' + (v ? ('tick ' + v.tick + ' | ' + v.simSec.toFixed(1) + 's | ' + (v.wallMs !== null && v.wallMs !== undefined ? v.wallMs + 'ms' : '-') + ' | ' + compact(Object.fromEntries(Object.entries(v).filter(([kk]) => !['tick', 'simSec', 'wallMs'].includes(kk))))) : 'NOT REACHED'));
  }
  L.push('orders: started=' + ord.ordersStarted + ' done=' + ord.ordersDone + ' failed=' + ord.ordersFailed + ' open=' + (res.bottlenecks.openClaims || []).length + ' unaccounted=' + ord.unaccounted);
  L.push('  startedByKind ' + JSON.stringify(ord.startedByKind));
  L.push('  derivedDoneByKind ' + JSON.stringify(ord.derivedDoneByKind) + ' failedByKind ' + JSON.stringify(ord.failedByKind) + ' failuresByReason ' + JSON.stringify(ord.failuresByReason));
  L.push('  siteStats ' + JSON.stringify(ord.siteStats));
  L.push('  ledgerProgress ' + JSON.stringify(ord.ledgerProgress));
  L.push('progress: parts ' + p.partsInstalled + '/' + p.partsTotal + ' byRole ' + JSON.stringify(p.installedByRole) + ' byType ' + JSON.stringify(p.installedByType) + ' | slots ' + p.slotsInstalled + '/' + p.slotsTotal + ' ' + JSON.stringify(p.slotsByState));
  L.push('  remaining raw ' + JSON.stringify(ord.remainingRawNeeds) + ' remainingOps=' + ord.remainingOps.length);
  L.push('idle (site active): activeBotTicks=' + id.activeBotTicks + ' over ' + id.activeSiteTicks + ' ticks | noTaskAction=' + id.noTaskActionBotTicks + ' (' + (id.noTaskActionFraction === null ? '-' : (id.noTaskActionFraction * 100).toFixed(1) + '%') + ') | trulyIdle=' + id.trulyIdleBotTicks + ' (' + (id.trulyIdleFraction === null ? '-' : (id.trulyIdleFraction * 100).toFixed(1) + '%') + ') | walkingNoTask=' + id.walkingNoTaskBotTicks + ' | lowPriorityOnly=' + id.lowPriorityOnlyBotTicks + ' | noTaskActionNoClaim=' + id.noTaskActionAndNoClaimBotTicks + ' | autoWorkEvents=' + id.autoWorkEvents + ' idleRecoveryStats=' + JSON.stringify(id.idleRecoveryStats));
  L.push('needs/food-idle: preempts(low_need)=' + n.lowNeedPreempts + ' workerInterrupted=' + JSON.stringify(n.workerInterruptedByReason) + ' workerResumed=' + n.workerResumed + ' | survivalEpisodes(polled)=' + n.episodeStats.episodes + ' ' + JSON.stringify(n.episodeStats.episodesByBot) + ' | survival*Events: forage=' + n.episodeStats.forageStarted + ' search=' + n.episodeStats.searchStarted + ' | discStats ' + JSON.stringify({ observes: n.discoveryStats.observes, explores: n.discoveryStats.explores, explorePreempted: n.discoveryStats.explorePreempted, gatherJobs: n.discoveryStats.gatherJobs, gatherJobsDone: n.discoveryStats.gatherJobsDone, haulJobs: n.discoveryStats.haulJobs, berriesEaten: n.discoveryStats.berriesEaten, autoMeals: n.discoveryStats.autoMeals, decisions: n.discoveryStats.decisions }) + ' | lowNeedEnterBotTicks=' + n.lowNeedEnterBotTicks + ' below20BotTicks=' + n.below20BotTicks + ' zeroNeedBotTicks=' + n.zeroNeedBotTicks);
  L.push('auto/idle-recovery: autoEat(discovery:auto_eat_started)=' + n.autoEat.events + ' autoWork(idle:auto_work)=' + n.autoWork.events + ' byKind=' + JSON.stringify(n.autoWork.byKind) + ' byItem=' + JSON.stringify(n.autoWork.byItem) + ' byBot=' + JSON.stringify(n.autoWork.byBot) + (n.autoEat.list.length ? ' autoEatList=' + JSON.stringify(n.autoEat.list) : ''));
  L.push('deaths: ' + res.deaths.length + (res.deaths.length ? ' ' + JSON.stringify(res.deaths) : ''));
  L.push('hunger minima: ' + JSON.stringify(h.perBot.map((x) => ({ bot: x.botId, minHunger: x.minHunger, minWater: x.minWater, minHealth: x.minHealth, lowNeedTicks: x.lowNeedEnterBotTicks, below20Ticks: x.below20BotTicks, diedAt: x.diedAtTick }))));
  L.push('furnaces: placed=' + f.placedCount + ' required=' + f.requiredByBlueprint + ' reqInstalled=' + f.requiredFurnaceSlotsInstalled + ' | distinctTilesUsed=' + f.distinctTilesUsed + ' onFoundationTiles=' + f.distinctFoundationTilesUsed + ' onSlabTiles=' + f.distinctSlabTilesUsed + ' allResolved=' + f.allResolved + ' allOnFoundations=' + f.allOnFoundationTiles + ' seqMismatches=' + JSON.stringify(f.expectedHostMismatches) + ' | placedSimSecs=' + JSON.stringify(f.placed.map((x) => x.firstSeenSimSec)) + ' allPlacedSimSec=' + (f.placed.length ? Math.max(...f.placed.map((x) => x.firstSeenSimSec)) : null));
  L.push('  furnace tiles: ' + JSON.stringify(f.tilesUsed.map((t) => ({ tile: t.partId, role: t.role, type: t.type, storey: t.storey, center: t.center, furnaces: t.furnaceUids, firstTick: t.firstFurnaceTick }))) + ' | parts foundations=' + f.foundationsInstalled + '/' + f.foundationTilesTotalInBlueprint + ' slabs=' + f.floorSlabsInstalled + ' | slots ' + JSON.stringify(f.slotStates.map((s) => s.id + ':' + s.state)));
  L.push('doors: ' + JSON.stringify((res.deployables.list || []).filter((d) => DOOR_TYPES.includes(d.type)).map((d) => ({ uid: d.uid, type: d.type, slotId: d.slotId, slotRole: d.slotRole, firstTick: d.firstSeenTick, firstSimSec: d.firstSeenSimSec, hostTile: d.hostTile && d.hostTile.partId, locked: d.door && d.door.locked, lockCodeMatchesSite: d.door && d.door.codeMatchesSite, authorizedCount: d.door && d.door.authorizedCount, expectedHostMatches: d.expectedHostMatches }))));
  L.push('deployables: ' + JSON.stringify(res.deployables.countsByType) + ' | occupiedTiles=' + res.deployables.occupancy.distinctTilesWithDeployables + ' byRole=' + JSON.stringify(res.deployables.occupancy.byTileRole) + ' maxPerTile=' + res.deployables.occupancy.maxDeployablesOnOneTile + ' unresolved=' + JSON.stringify(res.deployables.occupancy.unresolved) + ' | world truth ' + JSON.stringify(res.worldTruth.admitted) + ' allByType=' + JSON.stringify(res.worldTruth.resourcesAllByType) + ' depleted=' + res.worldTruth.depletedResources + ' catalogs ' + JSON.stringify(res.worldTruth.catalogs));
  L.push('bottlenecks: lastError=' + JSON.stringify(res.bottlenecks.lastError) + ' gaps=' + JSON.stringify(res.bottlenecks.gapsByBot) + ' openClaims=' + JSON.stringify(res.bottlenecks.openClaims.map((c) => c.kind + ':' + c.botId)) + ' approachBlocks=' + res.bottlenecks.approachBlocks);
  L.push('profile: chooseApproach calls=' + res.profile.chooseApproach.calls + ' ms=' + r2(res.profile.chooseApproach.ms) + ' | findPath calls=' + res.profile.findPath.calls + ' ms=' + r2(res.profile.findPath.ms));
  L.push('botsFinal: ' + JSON.stringify((res.botsFinal || []).map((b) => ({ id: b.id, at: [b.x, b.z], h: b.hunger, w: b.water, task: b.task, inv: b.inventory }))));
  L.push('json: ' + res.jsonOut);
  console.log(L.join('\n'));
}

// ---------------------------------------------------------------------------
// Entry
// ---------------------------------------------------------------------------
try {
  main();
  process.exit(0);
} catch (e) {
  console.error('BENCH FAILED: ' + ((e && e.stack) || e));
  process.exit(1);
}
