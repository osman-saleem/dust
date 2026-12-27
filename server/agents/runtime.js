'use strict';
// Server-owned AI actors (Phase 1). Bots are real entries in room.world.players
// that happen to have no transport Client. They are replicated through the same
// welcome / player:join / player:state / player:leave messages as people, and
// their health is changed only by the room's existing authoritative combat code.
//
// The Phase 1 controller is deliberately tiny: stand at a spawn point or walk
// between authored fixed points. Phase 2 actions, Phase 3 polygon navigation,
// and Phase 4's read-only WorldView + scripted WorkerRunner attach here. The
// runner executes an explicit step list; there is still no autonomous planner
// or job board, and fixed routes remain the default for demo/launch bots.
const config = require('../config');
const { clampNum, cleanText, cloneStacks, sanitizeStorageItems } = require('../util');
const { ActionRuntime } = require('./actions');
const { WorldView } = require('./world-view');
const { WorkerRunner, syncDoorGates } = require('./worker');
const { JobBoard } = require('./jobs');
const { BaseManager } = require('./base-manager');
const { TerrainWalker } = require('./terrain-navigation');
const { AgentActivityRuntime } = require('./activities');
const { ConstructionRuntime } = require('./construction');
const { KnowledgeRuntime } = require('./knowledge');
const { DiscoveryRuntime } = require('./discovery');
const { DefenseRuntime } = require('./defense');
const { StrategyRuntime } = require('./strategy');
const { TeamStewardRuntime } = require('./steward');
const { IdleRecoveryRuntime } = require('./idle');
const { moveSpeed } = require('../hunger');
const rules = require('../../shared/game-rules');
const { PLAYER_COLORS, BACKPACK_SLOTS, ARROW_SPEED, ARROW_GRAVITY, ARROW_EYE_HEIGHT } = config;

const MAX_BOTS = 64;
const MAX_ROUTE_POINTS = 64;
const MAX_EVENTS = 200;
const DEFAULT_SPEED = 2.4;
// Bots auto-respawn at their own available sleeping bag; if they have none (or
// every owned bag is on its 5-minute cooldown) they respawn at a random beach
// and walk back to their team base. Death drops stay on the corpse; respawn is
// a fresh crew field kit (weapons/ammo/resources are not duplicated).
const BOT_RESPAWN_DELAY_MS = 5000;
const BOT_RESPAWN_KIT = Object.freeze([{ id: 'rock', count: 1 }, { id: 'torch', count: 1 }, { id: 'stone_axe', count: 1 }, { id: 'stone_pickaxe', count: 1 }, { id: 'build_plan', count: 1 }]);
const BOT_ID_RE = /^[A-Za-z0-9_-]{3,40}$/;
// Held-item vocabulary for bots. Tools (rock/stone/metal tiers, hammer) and the
// torch are ordinary held items; weapons stay for the tactical runtimes.
const BOT_TOOLS = new Set(['', 'axe', 'pickaxe', 'rock', 'stone_axe', 'stone_pickaxe', 'torch', 'hammer', 'bow', 'rifle', 'uzi']);
// The same downward acceleration as the browser player (shared/game-rules.js).
// BOT_GROUND_SNAP mirrors the client's SNAP_DIST: a floor within one step is
// followed, a floor that disappears from under the feet by more means a fall.
const BOT_GRAVITY = rules.GRAVITY;
const BOT_GROUND_SNAP = 0.6;
const BOT_BODY_RADIUS = 0.25; // same circular footprint the walker collides with

function teamIdOf(value) {
  const s = typeof value === 'string' ? value : (typeof value === 'number' && Number.isFinite(value) ? String(value) : '');
  const clean = cleanText(s, 32, '').replace(/[^A-Za-z0-9_-]/g, '');
  return clean || 'neutral';
}

function colorForTeam(teamId) {
  let h = 2166136261;
  for (let i = 0; i < teamId.length; i++) { h ^= teamId.charCodeAt(i); h = Math.imul(h, 16777619); }
  return PLAYER_COLORS[(h >>> 0) % PLAYER_COLORS.length];
}

function normalizePosition(raw, fallback = [0, 0, 0]) {
  const v = Array.isArray(raw) && raw.length === 3 ? raw
    : (raw && typeof raw === 'object' && !Array.isArray(raw) ? [raw.x, raw.y, raw.z] : null);
  if (!v) return fallback.slice();
  return [
    clampNum(v[0], -10000, 10000, fallback[0]),
    clampNum(v[1], -1000, 5000, fallback[1]),
    clampNum(v[2], -10000, 10000, fallback[2]),
  ];
}

// loadout is either an inventory-slot array or { tool, items }. It is stored on
// the runtime record for later action phases; only tool is also on the public
// player pose because the existing avatar renderer already understands it.
function normalizeLoadout(raw) {
  let source = raw;
  let tool = '';
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    source = Array.isArray(raw.items) ? raw.items : (Array.isArray(raw.inventory) ? raw.inventory : []);
    tool = typeof raw.tool === 'string' ? raw.tool : '';
  }
  if (Array.isArray(source)) {
    source = source.map((s) => (typeof s === 'string' ? { id: s, count: 1 } : s));
  }
  const items = sanitizeStorageItems(Array.isArray(source) ? source : [], BACKPACK_SLOTS);
  if (!BOT_TOOLS.has(tool)) tool = '';
  if (!tool) {
    for (const weapon of ['rifle', 'uzi', 'bow']) {
      if (items.some((s) => s && s.id === weapon)) { tool = weapon; break; }
    }
  }
  return { tool, items };
}

// route input: [{x,y,z}|[x,y,z], ...] or {points, loop=true, speed=2.4}.
// Points omit y to stay at the previous point's height (the terrain is flat at
// the authored test sites). No pathfinding or terrain sampling happens here.
function normalizeRoute(raw, baseY = 0) {
  if (!raw) return null;
  const list = Array.isArray(raw) ? raw : (Array.isArray(raw.points) ? raw.points : null);
  if (!list) return null;
  const points = [];
  let lastY = clampNum(baseY, -1000, 5000, 0);
  for (const entry of list) {
    if (points.length >= MAX_ROUTE_POINTS) break;
    const arr = Array.isArray(entry) ? entry : (entry && typeof entry === 'object' ? [entry.x, entry.y, entry.z] : null);
    if (!arr) continue;
    const x = Number(arr[0]), z = Number(arr[2]);
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    const y = Number.isFinite(Number(arr[1])) ? clampNum(arr[1], -1000, 5000, lastY) : lastY;
    lastY = y;
    points.push([clampNum(x, -10000, 10000, 0), y, clampNum(z, -10000, 10000, 0)]);
  }
  if (!points.length) return null;
  const cfg = Array.isArray(raw) ? {} : raw;
  return {
    points,
    // A single point is a stand-at-post route; cycling it would be pointless.
    loop: points.length > 1 && cfg.loop !== false,
    speed: clampNum(cfg.speed, 0, 12, DEFAULT_SPEED),
  };
}

class AgentRuntime {
  constructor(room) {
    this.room = room;
    this.bots = new Map();
    this.nextBotSeq = 1;
    this.events = [];
    this.actions = new ActionRuntime(room, this);
    this.navigation = null; // legacy arena/hut runtime attached only by explicit enableNavigation()
    this.terrainWalker = new TerrainWalker(this); // map-scale terrain-only walking for /walkto
    this.activities = new AgentActivityRuntime(this); // Slice A shared movement/activity owner
    this.legacyArena = false; // true only when an explicit legacy arena backend is installed
    this.worldView = new WorldView(room, {});
    this.worker = new WorkerRunner(room, this);
    this.jobs = new JobBoard();
    this.constructions = new ConstructionRuntime(this); // Slice B physical construction ledgers
    this.knowledge = new KnowledgeRuntime(this); // Slice C limited knowledge (per bot + per team)
    this.discovery = new DiscoveryRuntime(this); // Slice C exploration, utility work choice, survival pre-emption
    this.defense = new DefenseRuntime(this); // Slice D universal threat perception + tool-only early defence
    this.strategy = new StrategyRuntime(this); // Slice E group beliefs, scouting, strategy, adaptive raids
    this.steward = new TeamStewardRuntime(this); // post-build needs-driven team job board (food, furnaces, guns, gather)
    this.idle = new IdleRecoveryRuntime(this); // post-task fallback: walk home when no controller has work
    this.knowledgeSeed = 0;
    this.baseManagers = new Map();
    this.tactics = null; // opt-in Phase 6 tactical runtime
    this.missions = null; // opt-in Phase 7 campaign / mission runtime
    this.pendingRespawns = new Map(); // dead bot id -> scheduled auto-respawn entry
    this.lastBotDeaths = new Map(); // bot id -> last combat-death wall-clock ms (survives respawn; mission outcome evidence)
    this.nextRespawnSeq = 1;
    this.respawnDelayMs = BOT_RESPAWN_DELAY_MS;
    this.respawnStats = { scheduled: 0, materialized: 0, bag: 0, random: 0, failed: 0, walkHomeStarted: 0, walkHomeFailed: 0 };
  }

  record(type, data = {}) {
    this.events.push({ type, at: Date.now(), ...data });
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
  }

  _newId(requested) {
    const raw = typeof requested === 'string' ? requested.trim() : '';
    if (raw) return BOT_ID_RE.test(raw) ? raw : null;
    let id;
    do {
      id = 'bot-' + this.nextBotSeq++;
    } while (this.bots.has(id) || this.room.world.players.has(id));
    return id;
  }

  _create(options, restored = null) {
    const requestedId = restored ? restored.id : options.id;
    const id = this._newId(requestedId);
    if (!id) return null;
    const fallbackName = 'Bot';
    const name = cleanText(typeof (restored ? restored.name : options.name) === 'string' ? (restored ? restored.name : options.name) : '', 18, fallbackName);
    const teamId = teamIdOf(restored ? restored.teamId : options.teamId);
    const rawColor = restored ? restored.color : options.color;
    const color = typeof rawColor === 'string' && PLAYER_COLORS.includes(rawColor) ? rawColor : colorForTeam(teamId);
    const pos = normalizePosition(restored ? restored.player : options.position, [0, 0, 0]);
    const loadout = normalizeLoadout(restored ? restored.loadout : options.loadout);
    const route = normalizeRoute(restored ? restored.route : (options.route || (options.controller && options.controller.route)), pos[1]);
    const rawYaw = options.yaw;
    const yaw = Number.isFinite(Number(rawYaw)) ? Number(rawYaw) : 0;
    const pitch = clampNum(options.pitch, -1.6, 1.6, 0);
    const rp = restored && restored.player && typeof restored.player === 'object' ? restored.player : {};
    let health = restored ? clampNum(rp.health, 0, 100, 100) : 100;
    const alive = restored ? (rp.alive !== false && health > 0) : true;
    if (!alive) health = 0;
    const resumingWalk = restored ? (alive && !!route && route.speed > 0 && rp.moving === true) : false;
    const player = {
      id, botId: id, isBot: true, teamId, name, color,
      x: pos[0], y: pos[1], z: pos[2],
      yaw: restored ? clampNum(rp.yaw, -1e6, 1e6, yaw) : yaw,
      headYaw: restored ? clampNum(rp.headYaw, -1e6, 1e6, yaw) : yaw,
      pitch: restored ? clampNum(rp.pitch, -1.6, 1.6, pitch) : pitch,
      ready: true, health, hunger: restored ? clampNum(rp.hunger, 0, 100, 100) : 100, water: restored ? clampNum(rp.water, 0, 100, 100) : 100, alive, diedAt: null,
      moving: resumingWalk, sprinting: false, onGround: true, speed: resumingWalk ? route.speed : 0,
      tool: loadout.tool, swing: null, bow: null,
    };
    if (!alive) player.diedAt = Number.isFinite(Number(rp.diedAt)) ? Number(rp.diedAt) : null;
    const maxPoints = route ? route.points.length : 0;
    const rawIndex = restored ? Math.floor(clampNum(restored.routeIndex, 0, Math.max(0, maxPoints - 1), 0)) : 0;
    const rec = {
      id, player, loadout, inventory: loadout.items, route, routeIndex: rawIndex, _extra: {},
      lastGunSeq: 0, gunLastFireAt: 0, gunShots: 0,
      arrowSeq: restored ? Math.max(0, Math.floor(clampNum(restored.arrowSeq, 0, 1e9, 0))) : 0,
      nextBuildNid: restored ? Math.max(1, Math.floor(clampNum(restored.nextBuildNid, 1, 1e9, 1))) : 1,
      nextDeployNid: restored ? Math.max(1, Math.floor(clampNum(restored.nextDeployNid, 1, 1e9, 1))) : 1,
    };
    if (restored && restored._extra && typeof restored._extra === 'object') rec._extra = { ...restored._extra };
    this.bots.set(id, rec);
    this.room.world.players.set(id, player);
    return rec;
  }

  // Returns a detached public copy of the new player, or null for a bad or
  // duplicate id / full roster. No client connection is fabricated.
  spawn(options = {}) {
    if (!options || typeof options !== 'object') return null;
    if (this.bots.size >= MAX_BOTS) return null;
    const requested = typeof options.id === 'string' ? options.id.trim() : '';
    if (requested && (this.bots.has(requested) || this.room.world.players.has(requested))) return null;
    const rec = this._create(options);
    if (!rec) return null;
    this.record('spawn', { botId: rec.id, teamId: rec.player.teamId, position: [rec.player.x, rec.player.y, rec.player.z] });
    this.room.broadcast({ t: 'player:join', player: { ...rec.player } });
    return { ...rec.player };
  }

  remove(id, options = {}) {
    const rec = this.bots.get(id);
    if (!rec) return false;
    const dropped = options && options.dropItems && typeof this.room.dropBotLoot === 'function' ? this.room.dropBotLoot(rec) : [];
    if (this.tactics) this.tactics.fighters.delete(id);
    if (this.worker && this.worker.isActive(id)) this.worker.cancel(id, 'removed');
    if (this.worker) { this.worker.active.delete(id); if (this.worker.parked) this.worker.parked.delete(id); }
    if (this.idle) this.idle.states.delete(id);
    if (this.actions.isBusy(id)) this.actions.cancel(id, 'removed');
    if (this.navigation) this.navigation.cancel(id, 'removed');
    if (this.terrainWalker) this.terrainWalker.cancel(id, 'removed');
    this.actions.cooldowns.delete(id);
    this.bots.delete(id);
    if (this.room.world.players.get(id) === rec.player) this.room.world.players.delete(id);
    this.record('remove', { botId: id, cause: options && options.cause || 'removed', dropped: dropped.length });
    this.room.broadcast({ t: 'player:leave', id, reason: 'removed_bot' });
    if (options && options.respawn === true) this._scheduleBotRespawn(rec, options);
    return true;
  }

  // ---- Bot death -> automatic sleeping-bag / random-beach respawn ----------
  _scheduleBotRespawn(rec, options = {}) {
    const p = rec && rec.player; if (!p || this.pendingRespawns.has(rec.id)) return null;
    const now = Date.now();
    const delay = Number.isFinite(Number(options.respawnDelayMs)) ? Math.max(0, Number(options.respawnDelayMs)) : Math.max(0, Number(this.respawnDelayMs) || 0);
    const entry = {
      seq: this.nextRespawnSeq++, id: rec.id, name: p.name || rec.id, teamId: p.teamId || 'neutral', color: p.color || colorForTeam(p.teamId),
      diedAt: now, respawnAt: now + delay, cause: String(options.cause || 'combat').slice(0, 32),
      death: { x: Number(p.x) || 0, y: Number(p.y) || 0, z: Number(p.z) || 0 },
    };
    this.pendingRespawns.set(rec.id, entry);
    this.lastBotDeaths.set(rec.id, now);
    this.respawnStats.scheduled++;
    this.record('bot:respawn_scheduled', { botId: rec.id, teamId: entry.teamId, respawnAt: entry.respawnAt, delayMs: delay, cause: entry.cause });
    return entry;
  }

  // A sleeping bag belongs to the dead bot's team if its owner is the bot, a
  // current teammate, or another dead teammate whose respawn is pending.
  // Used only to choose the "walk home" destination for random respawns.
  _teamBagFor(entry) {
    for (const d of this.room.world.deployables.values()) {
      if (!d || d.type !== 'sleeping_bag') continue;
      if (d.owner === entry.id) return d;
      const owner = this.get(d.owner);
      if (owner && String(owner.player.teamId || 'neutral') === String(entry.teamId)) return d;
      const pending = this.pendingRespawns.get(d.owner);
      if (pending && String(pending.teamId) === String(entry.teamId)) return d;
    }
    return null;
  }

  _botHomeTarget(entry) {
    const room = this.room;
    const bag = this._teamBagFor(entry);
    if (bag && typeof room._bagRespawnPoint === 'function') {
      const pt = room._bagRespawnPoint(bag);
      if (pt && Number.isFinite(Number(pt.x)) && Number.isFinite(Number(pt.z))) return { x: Number(pt.x), y: Number.isFinite(Number(pt.y)) ? Number(pt.y) : undefined, z: Number(pt.z) };
    }
    const st = this.strategy;
    const groups = st && st.groups;
    const g = groups ? (typeof groups.get === 'function' ? groups.get(entry.teamId) : groups[entry.teamId]) : null;
    if (g && g.base && Number.isFinite(Number(g.base.x)) && Number.isFinite(Number(g.base.z))) return { x: Number(g.base.x), y: Number.isFinite(Number(g.base.y)) ? Number(g.base.y) : undefined, z: Number(g.base.z) };
    if (g && g.home && Number.isFinite(Number(g.home.x)) && Number.isFinite(Number(g.home.z))) return { x: Number(g.home.x), y: Number.isFinite(Number(g.home.y)) ? Number(g.home.y) : undefined, z: Number(g.home.z) };
    // No sleeping bag / strategy base (e.g. mission/yard bots): any real
    // deployable owned by a teammate is still a home anchor (chest, furnace,
    // cupboard, ...).
    for (const d of this.room.world.deployables.values()) {
      if (!d || !d.data) continue;
      const owner = this.get(d.owner);
      const pending = this.pendingRespawns.get(d.owner);
      const sameTeam = (owner && String(owner.player.teamId || 'neutral') === String(entry.teamId)) || (pending && String(pending.teamId) === String(entry.teamId));
      if (!sameTeam) continue;
      const x = Number(d.data.x), z = Number(d.data.z);
      if (Number.isFinite(x) && Number.isFinite(z)) return { x, y: Number.isFinite(Number(d.data.base)) ? Number(d.data.base) : undefined, z };
    }
    const list = this.constructions && typeof this.constructions.list === 'function' ? this.constructions.list() : [];
    for (const s of list) {
      if (!s || !s.placement || !Number.isFinite(Number(s.placement.x)) || !Number.isFinite(Number(s.placement.z))) continue;
      const crew = Array.isArray(s.crew) ? s.crew : [];
      if (!crew.includes(entry.id)) continue;
      return { x: Number(s.placement.x), y: Number.isFinite(Number(s.placement.baseY)) ? Number(s.placement.baseY) : undefined, z: Number(s.placement.z) };
    }
    // Last resort: walk back toward where the bot fell (its last known home
    // ground) so "random spawn -> walk home" is always a real route.
    if (entry.death && Number.isFinite(Number(entry.death.x)) && Number.isFinite(Number(entry.death.z))) return { x: Number(entry.death.x), y: Number.isFinite(Number(entry.death.y)) ? Number(entry.death.y) : undefined, z: Number(entry.death.z) };
    return null;
  }

  _botRespawnLocation(entry, now) {
    const room = this.room;
    const bags = typeof room._ownedBags === 'function' ? room._ownedBags(entry.id) : [];
    let bag = null;
    for (const b of bags) {
      const until = typeof room._bagCooldownUntil === 'function' ? room._bagCooldownUntil(b) : 0;
      if (!(until > now)) { bag = b; break; }
    }
    if (bag) {
      const pt = room._bagRespawnPoint(bag);
      if (pt && Number.isFinite(Number(pt.x)) && Number.isFinite(Number(pt.z))) {
        try { room._startBagCooldown(bag, now); } catch (e) { /* cooldown is best-effort here */ }
        return { kind: 'bag', bagUid: bag.uid, x: Number(pt.x), y: Number.isFinite(Number(pt.y)) ? Number(pt.y) : 0, z: Number(pt.z), yaw: Number(pt.yaw) || 0, home: null };
      }
    }
    // No owned available bag (none placed, destroyed, or all still on the
    // 5-minute respawn cooldown): random beach spawn + walk home.
    const pt = typeof room._pickBeachSpawn === 'function' ? room._pickBeachSpawn() : null;
    const pos = pt && Number.isFinite(Number(pt.x)) ? pt : { x: 0, y: 0, z: 0 };
    return { kind: 'random', bagUid: null, x: Number(pos.x) || 0, y: Number(pos.y) || 0, z: Number(pos.z) || 0, yaw: 0, home: this._botHomeTarget(entry) };
  }

  _processBotRespawns(now) {
    if (!this.pendingRespawns.size) return;
    for (const entry of [...this.pendingRespawns.values()]) {
      if (now < entry.respawnAt) continue;
      if (this.bots.has(entry.id) || this.room.world.players.has(entry.id)) { this.pendingRespawns.delete(entry.id); continue; }
      let loc = null;
      try { loc = this._botRespawnLocation(entry, now); } catch (e) { loc = null; }
      if (!loc) { this.respawnStats.failed++; entry.respawnAt = now + 1000; continue; }
      const kit = BOT_RESPAWN_KIT.map((s) => ({ ...s }));
      const spawned = this.spawn({ id: entry.id, name: entry.name, teamId: entry.teamId, color: entry.color,
        position: [loc.x, loc.y, loc.z], yaw: Number(loc.yaw) || 0, loadout: { tool: 'rock', items: kit } });
      if (!spawned) { this.respawnStats.failed++; entry.respawnAt = now + 1000; continue; }
      this.pendingRespawns.delete(entry.id);
      this.respawnStats.materialized++;
      this.respawnStats[loc.kind] = (this.respawnStats[loc.kind] || 0) + 1;
      this.record('bot:respawned', { botId: entry.id, teamId: entry.teamId, kind: loc.kind, bagUid: loc.bagUid || null, position: [loc.x, loc.y, loc.z],
        freshKit: kit.map((s) => s.id), round: this.respawnStats.materialized });
      this.room.broadcast({ t: 'bot:respawn', id: entry.id, name: entry.name, teamId: entry.teamId, kind: loc.kind, bagUid: loc.bagUid || null, x: loc.x, y: loc.y, z: loc.z, at: now });
      if (loc.kind === 'random') {
        const home = loc.home;
        const res = home ? this.room.botRunScript(entry.id, { name: 'Respawn · walk home', speed: 2.9,
          steps: [{ type: 'goto', point: [Number(home.x) || 0, Number.isFinite(Number(home.y)) ? Number(home.y) : 0, Number(home.z) || 0], label: 'Walk home after random respawn' }] }) : null;
        if (res && res.ok) { this.respawnStats.walkHomeStarted++; this.record('bot:respawn_walk_home', { botId: entry.id, runId: res.runId, home: home || null, round: this.respawnStats.materialized }); }
        else { this.respawnStats.walkHomeFailed++; this.record('bot:respawn_walk_home_failed', { botId: entry.id, reason: res && res.reason || (home ? 'run_failed' : 'no_home_target'), round: this.respawnStats.materialized }); }
      }
    }
  }

  get(id) { return this.bots.get(String(id)) || null; }

  list() { return [...this.bots.values()].map((rec) => ({ ...rec.player, tool: rec.player.tool, route: rec.route ? { ...rec.route, points: rec.route.points.map((p) => p.slice()) } : null })); }

  _broadcastState(player) {
    this.room.broadcast({ t: 'player:state', state: { ...player } });
  }

  // Vertical body simulation for every living bot, independent of which
  // controller currently owns it. The terrain walker already drives planned
  // heights while walking; this pass is the physical floor underneath that:
  // if the slab/floor/foundation stops existing, the bot loses support, falls
  // under the player's gravity and lands on the next real surface (or the
  // terrain). It runs before controllers, and while airborne controllers are
  // paused in tick(), so no route can keep the body hanging at the old height.
  _applyBotGravity(rec, elapsed) {
    const p = rec.player;
    if (!p.alive || !(p.health > 0) || !(elapsed > 0)) return false;
    if (![p.x, p.y, p.z].every(Number.isFinite)) return false;
    const nav = this.terrainWalker.navigatorFor();
    const terrainY = nav.heightAt(p.x, p.z);
    if (!Number.isFinite(terrainY)) return false;
    // Arena probes and old test fixtures can place a bot below the terrain
    // height field. That is not a reachable in-game position (real terrain is
    // solid), so never drag such a fixture further down.
    if (terrainY > p.y + BOT_GROUND_SNAP) { rec._vy = 0; return false; }
    const world = this.room.getNavWorld();
    let vy = Number.isFinite(rec._vy) ? rec._vy : 0;
    let changed = false;
    const now = Date.now();
    if (p.onGround !== false) {
      const support = world.supportUnderBody(p.x, p.z, p.y + BOT_GROUND_SNAP, BOT_BODY_RADIUS);
      // Grounded: a surface within one step below holds the body and is
      // followed down (terrain dips, stair ramps). A surface up to one step
      // ABOVE also counts as ground — the bot is standing at the foot of a
      // stair/step — but do not snap the body up to it here: an active walker
      // owns that climb and interpolates y along its real stair/tread route.
      // Yanking y up to the next slab would fight that interpolation at the
      // top of a U-stair and make the following tick look unsupported.
      if (support !== null && support >= p.y - BOT_GROUND_SNAP - 1e-9) {
        if (support < p.y - 1e-9) { p.y = support; changed = true; }
        if (p.onGround !== true) { p.onGround = true; changed = true; }
        rec._vy = 0;
        if (changed) this._broadcastState(p);
        return changed;
      }
      // The highest surface below the feet is now more than one step down:
      // there is nothing to stand on. Start the fall from rest.
      p.onGround = false;
      p.moving = false; p.speed = 0; p.sprinting = false;
      rec._vy = 0; vy = 0;
      rec._fall = { fromY: p.y, startedAt: now, peakSpeed: 0, ticks: 0 };
      changed = true;
      this.record('nav:gravity_fall_started', { botId: rec.id, fromY: p.y, x: p.x, z: p.z });
    }
    // Airborne, same semi-implicit step the player uses:
    //   v -= GRAVITY * dt;  y += v * dt
    vy -= BOT_GRAVITY * elapsed;
    const oldY = p.y, nextY = oldY + vy * elapsed;
    if (rec._fall) rec._fall.peakSpeed = Math.max(rec._fall.peakSpeed || 0, -vy);
    // Sweep for the highest support at or below the old feet. Any surface the
    // body crossed this tick stops it; it cannot tunnel through a lower floor.
    const support = world.supportUnderBody(p.x, p.z, oldY + 1e-4, BOT_BODY_RADIUS);
    let landed = false;
    if (support !== null && nextY <= support + 1e-9) {
      p.y = support; vy = 0; landed = true; p.onGround = true; changed = true;
    } else {
      if (p.y !== nextY) changed = true; // replicate every airborne step, not only start/land
      p.y = nextY;
      if (p.onGround !== false) { p.onGround = false; changed = true; }
      if (rec._fall) rec._fall.ticks = (rec._fall.ticks || 0) + 1;
    }
    rec._vy = vy;
    if (landed) {
      const fall = rec._fall;
      p.moving = false; p.speed = 0; p.sprinting = false;
      this.record('nav:gravity_landed', { botId: rec.id, fromY: fall ? fall.fromY : oldY, y: p.y, fallMs: fall ? now - fall.startedAt : 0,
        peakSpeed: fall ? fall.peakSpeed || 0 : 0, ticks: fall ? fall.ticks || 0 : 0 });
      rec._fall = null; rec._vy = 0;
    } else {
      p.moving = false; p.speed = 0; p.sprinting = false;
    }
    if (changed) this._broadcastState(p);
    return changed;
  }

  tick(now, dt) {
    // Bound one server step so an event-loop stall cannot teleport a walker.
    const elapsed = clampNum(dt, 0, 0.1, 0);
    // Auto-respawn runs even when every bot is currently dead (empty runtime).
    this._processBotRespawns(now);
    if (!this.bots.size) { if (this.missions) this.missions.tick(now, elapsed); if (this.constructions) this.constructions.tick(); return; }
    const world = this.room.world;
    // Action wind-ups/impacts/recovery share the authoritative Room clock.
    this.actions.tick(elapsed);
    // Phase 4: optional real-door linkage for Phase 3 gate permissions. This
    // changes only edge state/revision, never polygon geometry.
    syncDoorGates(this.room);
    // Phase 5 managers observe live stock, lease jobs/reservations and start
    // real worker scripts before this tick advances those workers. They get
    // the first chance to observe a finished job (marking its bill complete)
    // before a Phase 7 controller may start the next script on that worker.
    for (const manager of this.baseManagers.values()) manager.tick();
    // Slice E: group perception/beliefs and the strategy layer run after the
    // managers and before mission phase machines, so an adaptive raid can
    // replan into the same tick and a mission can still advance afterwards.
    if (this.strategy) this.strategy.tick();
    // Post-build team steward: turns live deficits into short claimable jobs
    // (feed hungry members, keep every furnace loaded/lit and collected,
    // gather ore/wood, craft gunpowder/ammo/uzi). It runs after strategy so
    // armament's arming scripts get first claim on a free bot, and before the
    // idle/discovery layers so real jobs always beat wandering.
    if (this.steward) this.steward.tick();
    // Phase 7 campaigns evaluate real stock and advance their current phase
    // before the bots below run the scripts/orders they just started.
    if (this.missions) this.missions.tick(now, elapsed);
    // Slice B: construction ledgers reconcile from real world records, then
    // dispatch at most one concrete physical work order to an idle builder.
    if (this.constructions) this.constructions.tick();
    // Slice C: perception -> knowledge; idle bots eat carried food at a
    // boundary, search or take a utility-chosen low-priority job. It never
    // pre-empts an in-flight worker/task run and hands work to the same worker
    // / action / mover path below; it never mutates the world itself.
    if (this.discovery) this.discovery.tick();
    for (const rec of this.bots.values()) {
      const p = rec.player;
      if (world.players.get(rec.id) !== p) continue;
      // Bots are alive game actors too: hunger and water drain on the same
      // real game-time rates the owner client uses for a human (1 point/min
      // walking/idle, 10/min sprinting), clamped at zero. Server bots never
      // take zero-need health damage: an empty stomach/thirst only makes them
      // eat real carried/foraged berries at an idle boundary and never kills
      // them or drops their loot. The human client's zero-need exposure rule
      // (1 hp/s while hunger or water is 0, shared/game-rules zeroNeed* helpers
      // and the client survival stage) is intentionally unchanged. Values are
      // carried on player:state and persisted with the bot's player record.
      if (p.alive && p.health > 0 && elapsed > 0) {
        const perSec = (p.sprinting ? rules.SURVIVAL_RATES.sprintPerMinute : rules.SURVIVAL_RATES.normalPerMinute) / 60;
        p.hunger = Math.max(0, p.hunger - perSec * elapsed);
        p.water = Math.max(0, p.water - perSec * elapsed);
      }
      if (!p.alive || !(p.health > 0)) {
        if (this.worker) this.worker.tickBot(rec, elapsed);
        if (p.moving || p.speed || p.sprinting) { p.moving = false; p.speed = 0; p.sprinting = false; this._broadcastState(p); }
        continue;
      }
      // Physical gravity owns the vertical body for every controller. While
      // the bot is falling, pause its controller and the fixed route; it lands
      // first, then the active controller resumes/replans from the new floor.
      if (elapsed > 0) this._applyBotGravity(rec, elapsed);
      // Slice D: every living bot notices damage/visible hostiles/team calls
      // before the action-busy gate; armed bots hand off to TacticalRuntime.
      if (this.defense) this.defense.observe(rec, now);
      if (this.tactics) this.tactics.observe(rec, now);
      if (!p.onGround) {
        if (p.moving || p.speed || p.sprinting) { p.moving = false; p.speed = 0; p.sprinting = false; this._broadcastState(p); }
        continue;
      }
      if (this.actions.isBusy(rec.id)) continue;
      if (this.activities && this.activities.enabled) {
        // Slice A: the shared layered walker advances once, then the activity
        // controllers observe that result or submit the next action/move.
        // Legacy arena probes stay on the original priority chain below.
        if (this.activities.tickBot(rec, now, elapsed)) continue;
        // No controller owns this bot right now (task complete / no next
        // order): walk it home using the ordinary worker + navigator instead
        // of leaving it standing wherever the last task ended.
        if (this.idle && this.idle.tickBot(rec, now)) continue;
      } else {
        if (this.defense && this.defense.tickBot(rec, now, elapsed)) continue;
        if (this.tactics && this.tactics.tickBot(rec, now, elapsed)) continue;
        // Phase 4: an explicit worker step list owns this bot while running or
        // interrupted. It advances Phase 3 navigation itself when it is moving.
        if (this.worker && this.worker.tickBot(rec, elapsed)) continue;
        // Phase 3: an active navigation path supersedes the Phase 1 fixed route.
        if (this.navigation && this.navigation.tickBot(rec, elapsed)) continue;
        // Map-scale terrain walking for explicitly commanded free bots (slice 1).
        // Arena/worker/tactical controllers above keep priority while active.
        if (this.terrainWalker && this.terrainWalker.tickBot(rec, elapsed)) continue;
      }
      const route = rec.route;
      if (!route || !route.points.length || !(route.speed > 0)) continue;
      // Hunger-gated sprinting on authored fixed routes too: route.speed is the
      // base walking pace, multiplied by the player's 1.6x sprint factor while
      // a living bot's hunger is strictly above 20%. The replicated flag drives
      // the same sprint survival drain and avatar sprint pose as other movers.
      const move = moveSpeed(route.speed, p);
      let remaining = Math.max(0, elapsed) * move.speed;
      if (!(remaining > 0)) continue;
      const wasMoving = !!p.moving;
      let moved = false;
      let heading = null;
      let guard = 0;
      while (remaining > 0 && guard++ < MAX_ROUTE_POINTS * 2) {
        const target = route.points[rec.routeIndex];
        const dx = target[0] - p.x, dz = target[2] - p.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= remaining) {
          if (dist > 1e-9) { heading = Math.atan2(-dx, -dz); moved = true; }
          p.x = target[0]; p.y = target[1]; p.z = target[2];
          remaining = Math.max(0, remaining - dist);
          if (rec.routeIndex < route.points.length - 1) rec.routeIndex++;
          else if (route.loop) rec.routeIndex = 0;
          else { rec.routeIndex = route.points.length - 1; remaining = 0; }
        } else {
          const f = remaining / dist;
          p.x += dx * f; p.y += (target[1] - p.y) * f; p.z += dz * f;
          heading = Math.atan2(-dx, -dz);
          moved = true;
          remaining = 0;
        }
      }
      // A non-loop route that arrives at its last point stops there; a looping
      // route is still walking toward its next point on the following tick.
      const last = rec.routeIndex === route.points.length - 1;
      const atEnd = Math.hypot(route.points[rec.routeIndex][0] - p.x, route.points[rec.routeIndex][2] - p.z) <= 1e-7;
      const stillWalking = route.loop ? moved : !(last && atEnd);
      if (heading !== null) { p.yaw = heading; p.headYaw = heading; p.pitch = 0; }
      p.moving = !!stillWalking && moved;
      p.speed = p.moving ? move.speed : 0;
      p.sprinting = !!p.moving && move.sprinting; p.onGround = true;
      if (moved || wasMoving !== p.moving) this._broadcastState(p);
    }
  }

  // Authored facts only: identity, loadout, route and the controller's current
  // waypoint. No sockets, derived paths or cached world-view state are stored.
  exportState() {
    const bots = [];
    for (const rec of this.bots.values()) {
      bots.push({
        ...rec._extra,
        id: rec.id, name: rec.player.name, teamId: rec.player.teamId, color: rec.player.color,
        loadout: { tool: rec.player.tool, items: cloneStacks(rec.inventory) },
        route: rec.route ? { points: rec.route.points.map((q) => q.slice()), loop: rec.route.loop, speed: rec.route.speed } : null,
        routeIndex: rec.routeIndex, arrowSeq: rec.arrowSeq, nextBuildNid: rec.nextBuildNid, nextDeployNid: rec.nextDeployNid,
        player: { ...rec.player },
      });
    }
    return { nextBotSeq: this.nextBotSeq, bots, constructions: this.constructions ? this.constructions.exportState() : [],
      respawns: [...this.pendingRespawns.values()], nextRespawnSeq: this.nextRespawnSeq,
      lastBotDeaths: [...this.lastBotDeaths.entries()],
      knowledge: this.knowledge ? this.knowledge.exportState() : null, discovery: this.discovery ? this.discovery.exportState() : null,
      strategy: this.strategy ? this.strategy.exportState() : null };
  }

  restoreState(raw) {
    const w = this.room.world;
    for (const rec of this.bots.values()) if (w.players.get(rec.id) === rec.player) w.players.delete(rec.id);
    this.bots.clear();
    const saved = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    this.events = [];
    this.actions.reset();
    if (this.worker) this.worker.reset();
    if (this.activities) this.activities.reset();
    if (this.worldView) this.worldView.resetMemory();
    this.jobs = new this.jobs.constructor();
    if (this.constructions) this.constructions.reset();
    if (this.knowledge) this.knowledge.reset();
    if (this.discovery) this.discovery.reset();
    if (this.defense) this.defense.reset();
    if (this.strategy) this.strategy.reset();
    if (this.steward) this.steward.reset();
    if (this.idle) this.idle.reset();
    this.baseManagers.clear();
    if (this.missions) this.missions.reset();
    if (this.terrainWalker) this.terrainWalker.reset();
    if (this.tactics) { this.tactics.fighters.clear(); this.tactics.squads.clear(); }
    this.nextBotSeq = Math.max(1, Math.floor(clampNum(saved.nextBotSeq, 1, 1e9, 1)));
    this.pendingRespawns.clear();
    this.lastBotDeaths.clear();
    this.nextRespawnSeq = Math.max(1, Math.floor(clampNum(saved.nextRespawnSeq, 1, 1e9, 1)));
    const list = Array.isArray(saved.bots) ? saved.bots.slice(0, MAX_BOTS) : [];
    for (const entry of list) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const id = typeof entry.id === 'string' ? entry.id : '';
      if (!BOT_ID_RE.test(id) || this.bots.has(id) || w.players.has(id)) continue;
      const known = new Set(['id', 'name', 'teamId', 'color', 'loadout', 'route', 'routeIndex', 'arrowSeq', 'nextBuildNid', 'nextDeployNid', 'player']);
      const extra = {};
      for (const [key, value] of Object.entries(entry)) if (!known.has(key)) extra[key] = value;
      const before = this.nextBotSeq;
      const rec = this._create({}, { ...entry, id, _extra: extra });
      if (!rec) { this.nextBotSeq = before; continue; }
      // Older saves predate these counters: never reuse a numeric id that is
      // already present in restored physical builds/deployables for this bot.
      for (const uid of w.builds.keys()) {
        if (!uid.startsWith(id + ':b')) continue;
        const n = Number(uid.slice(id.length + 2));
        if (Number.isSafeInteger(n) && n >= rec.nextBuildNid) rec.nextBuildNid = n + 1;
      }
      for (const uid of w.deployables.keys()) {
        if (!uid.startsWith(id + ':e')) continue;
        const n = Number(uid.slice(id.length + 2));
        if (Number.isSafeInteger(n) && n >= rec.nextDeployNid) rec.nextDeployNid = n + 1;
      }
      const suffix = /^bot-(\d+)$/.exec(id);
      if (suffix) this.nextBotSeq = Math.max(this.nextBotSeq, Number(suffix[1]) + 1);
    }
    // The derived WorldView catalog always follows authoritative world
    // records, so a restart never depends on a client list to target known
    // physical scenery (and an unserialized catalog row is not knowledge).
    this._restoreWorldViewCatalogs();
    // Pending auto-respawns survive a server restart. A dead bot is not in
    // `bots`; its entry carries the identity needed to re-materialize it. An
    // entry whose bot is already alive is ignored; a due timestamp in the past
    // respawns on the first tick (bag availability/cooldown is decided then).
    if (Array.isArray(saved.respawns)) {
      for (const raw of saved.respawns.slice(0, MAX_BOTS)) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const id = typeof raw.id === 'string' ? raw.id : '';
        if (!BOT_ID_RE.test(id) || this.bots.has(id) || this.pendingRespawns.has(id)) continue;
        const teamId = teamIdOf(raw.teamId);
        const name = cleanText(typeof raw.name === 'string' ? raw.name : '', 18, 'Bot');
        const respawnAt = Number(raw.respawnAt);
        const seq = Number.isSafeInteger(Number(raw.seq)) ? Number(raw.seq) : this.nextRespawnSeq++;
        this.nextRespawnSeq = Math.max(this.nextRespawnSeq, seq + 1);
        const diedAt = Number.isFinite(Number(raw.diedAt)) ? Number(raw.diedAt) : Date.now();
        this.pendingRespawns.set(id, {
          seq, id, name, teamId, color: typeof raw.color === 'string' ? raw.color : colorForTeam(teamId),
          diedAt,
          respawnAt: Number.isFinite(respawnAt) ? respawnAt : Date.now() + this.respawnDelayMs,
          cause: typeof raw.cause === 'string' ? raw.cause.slice(0, 32) : 'combat',
          death: raw.death && [raw.death.x, raw.death.y, raw.death.z].every((v) => Number.isFinite(Number(v))) ? { x: Number(raw.death.x), y: Number(raw.death.y), z: Number(raw.death.z) } : null,
        });
        this.lastBotDeaths.set(id, diedAt);
      }
    }
    if (Array.isArray(saved.lastBotDeaths)) {
      for (const row of saved.lastBotDeaths.slice(-MAX_BOTS)) {
        if (!Array.isArray(row) || typeof row[0] !== 'string' || !Number.isFinite(Number(row[1]))) continue;
        if (!this.lastBotDeaths.has(row[0])) this.lastBotDeaths.set(row[0], Number(row[1]));
      }
    }
    if (this.knowledge) this.knowledge.restoreState(saved.knowledge);
    if (this.discovery) this.discovery.restoreState(saved.discovery);
    if (this.strategy) this.strategy.restoreState(saved.strategy);
    return true;
  }

  _restoreWorldViewCatalogs() {
    const v = this.worldView, w = this.room.world;
    if (!v || !w) return;
    const fin = (n) => Number.isFinite(Number(n));
    for (const [id, r] of w.resources) {
      if (!r || v.resourceCatalog.has(id) || !fin(r.x) || !fin(r.z) || !r.type) continue;
      v.addResource({ id, type: r.type, x: Number(r.x), y: Number(r.y) || 0, z: Number(r.z), radius: r.radius, scale: r.scale });
    }
    for (const [index, r] of w.trees) {
      if (!r || v.treeCatalog.has(Number(index)) || !fin(r.x) || !fin(r.z)) continue;
      v.addTree({ index: Number(index), x: Number(r.x), y: Number(r.y) || 0, z: Number(r.z), radius: r.radius, species: r.species });
    }
    for (const [id, r] of w.hemp) {
      if (!r || v.hempCatalog.has(id) || !fin(r.x) || !fin(r.z)) continue;
      v.addHemp({ id, x: Number(r.x), y: Number(r.y) || 0, z: Number(r.z), radius: r.radius, scale: r.scale, yaw: r.yaw });
    }
    for (const [id, r] of w.berries) {
      if (!r || v.berryCatalog.has(id) || !fin(r.x) || !fin(r.z)) continue;
      v.addBerry({ id, x: Number(r.x), y: Number(r.y) || 0, z: Number(r.z), radius: r.radius, scale: r.scale, yaw: r.yaw });
    }
  }

  // The room uses these two small aim helpers before calling its ordinary
  // authoritative fire / launch paths. Targets are supplied by the script, not
  // by clients; the room still computes hit zones, damage and every miss.
  aimGunAt(player, target, area = 'body') {
    const origin = [player.x, player.y + ARROW_EYE_HEIGHT, player.z];
    const ty = target.y + (area === 'headshot' ? 1.83 : 1.1);
    const dx = target.x - origin[0], dy = ty - origin[1], dz = target.z - origin[2];
    player.yaw = Math.atan2(-dx, -dz);
    player.headYaw = player.yaw;
    player.pitch = clampNum(Math.atan2(dy, Math.hypot(dx, dz)), -1.6, 1.6, 0);
    return [dx, dy, dz];
  }

  // Scripted aiming for semantic range/facing actions. It changes only the
  // bot's authoritative look direction and returns the resulting pose values.
  aimBotAtPoint(id, point) {
    const rec = this.bots.get(String(id));
    if (!rec || !point || this.actions.isBusy(rec.id)) return null;
    const p = rec.player;
    if (p.alive === false || !(p.health > 0)) return null;
    const v = Array.isArray(point) ? point : (point && typeof point === 'object' ? [point.x, point.y, point.z] : null);
    if (!v || v.length < 3 || ![0, 1, 2].every((i) => Number.isFinite(Number(v[i])))) return null;
    const eye = [p.x, p.y + ARROW_EYE_HEIGHT, p.z];
    const dx = Number(v[0]) - eye[0], dy = Number(v[1]) - eye[1], dz = Number(v[2]) - eye[2];
    p.yaw = Math.atan2(-dx, -dz); p.headYaw = p.yaw;
    p.pitch = clampNum(Math.atan2(dy, Math.hypot(dx, dz)), -1.6, 1.6, 0);
    this._broadcastState(p);
    return { yaw: p.yaw, pitch: p.pitch };
  }

  aimBowAt(player, target) {
    const origin = [player.x, player.y + ARROW_EYE_HEIGHT, player.z];
    const dx = target.x - origin[0], dz = target.z - origin[2];
    const horizontal = Math.hypot(dx, dz);
    const dy = target.y + 1.1 - origin[1];
    const v2 = ARROW_SPEED * ARROW_SPEED;
    const disc = v2 * v2 - ARROW_GRAVITY * (ARROW_GRAVITY * horizontal * horizontal + 2 * dy * v2);
    player.yaw = Math.atan2(-dx, -dz);
    player.headYaw = player.yaw;
    // Low ballistic arc that reaches the target; straight aim if out of range.
    player.pitch = horizontal > 1e-6 && disc >= 0
      ? Math.atan((v2 - Math.sqrt(disc)) / (ARROW_GRAVITY * horizontal))
      : Math.atan2(dy, horizontal);
    player.pitch = clampNum(player.pitch, -1.6, 1.6, 0);
  }
}

module.exports = { AgentRuntime, WorldView, WorkerRunner, normalizeLoadout, normalizeRoute, normalizePosition, teamIdOf, MAX_BOTS, MAX_ROUTE_POINTS, DEFAULT_SPEED };
