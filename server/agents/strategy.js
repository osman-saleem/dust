'use strict';
// Slice E: group beliefs, scouting, strategy choices, adaptive raids and home defence.
//
// The strategy layer sits above the existing single-bot stack. It never moves
// a body, deals damage or invents stock: scouts use the shared WorkerRunner /
// WorldView, armament uses BaseManager bills against real chest/furnace stock,
// and raids are driven by the existing MissionController phase machine. Every
// belief is built from a living group member's line of sight or team callout
// and carries its own timestamp and confidence. Group state is explicit and
// serializable; active paths, jobs and mission controllers stay derived.
const rules = require('../../shared/game-rules');
const pieces = require('../../shared/building-pieces');
const terrain = require('../../shared/terrain-height');

const POLICY = Object.freeze({
  observationMs: 750,
  decisionMs: 1500,
  scoutTimeoutMs: 100000,
  scoutTrips: 3,
  sightRange: 32,
  clusterRadius: 11,
  // Owner-authorized "general direction" cheat: bots get a coarse 45-degree
  // compass sector toward the nearest enemy base, never its coordinates. When
  // no belief exists, auto scouts sweep outward in that sector on five rays
  // per ring. The first ring reaches the common ~220 m base separation.
  hintSectorDeg: 45,
  hintRings: [200, 280, 380, 500, 660, 860],
  hintRayOffsets: [0, -11.25, 11.25, -22.5, 22.5],
  beliefTtlMs: 15 * 60 * 1000,
  staleMs: 90 * 1000,
  minConfidence: 0.5,
  defenderFreshMs: 45000,
  alertMs: 15000,
  maxHistory: 100,
  maxBeliefParts: 240,
  maxBeliefBases: 12,
  armoryRefreshMs: 1500,
  prepareTimeoutMs: 180000,
});

const TEAM_RE = /^[A-Za-z0-9_-]{1,24}$/;
const COMPASS8 = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const RANGED = ['rifle', 'uzi', 'bow'];
const AMMO_OF = { rifle: 'rifle_bullets', uzi: '9mm_bullets', bow: 'arrow' };
const RAIDER_AMMO = 4; // one produced magazine / quiver per raider
const C4_GUNPOWDER = 2000;
const GUNPOWDER_CHUNK = 50;

function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
function finite(n) { return Number.isFinite(Number(n)); }
function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
function round(n, places = 2) { const m = Math.pow(10, places); return Math.round(Number(n) * m) / m; }
function hashText(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}
function dist2(ax, az, bx, bz) { const dx = ax - bx, dz = az - bz; return dx * dx + dz * dz; }
function countInventory(rec, id) {
  if (!rec || !Array.isArray(rec.inventory)) return 0;
  let n = 0;
  for (const s of rec.inventory) if (s && s.id === id) n += Number(s.count) || 0;
  return n;
}
function cleanTeam(raw) { const s = typeof raw === 'string' ? raw.trim() : ''; return TEAM_RE.test(s) ? s : null; }
function cleanTarget(raw) { const s = typeof raw === 'string' ? raw.trim() : ''; return TEAM_RE.test(s) ? s : null; }

// Deterministic, inspectable group character. Values change decision weights
// (risk tolerance, required expected value, patience), never hard-coded actions.
function characterFor(teamId) {
  const h = hashText('dust-character|' + String(teamId || ''));
  const h2 = hashText('dust-character-2|' + String(teamId || ''));
  return {
    aggression: round(0.42 + h * 0.42, 3),
    caution: round(0.38 + h2 * 0.34, 3),
    patience: round(0.30 + hashText('patience|' + teamId) * 0.5, 3),
  };
}

function newGroup(teamId, now) {
  return {
    teamId, createdAt: now, updatedAt: now, enabled: false, auto: false,
    character: characterFor(teamId),
    base: null, home: null,
    armament: null,
    beliefs: {}, intents: [], history: [], alert: null, lastDecision: null,
    nextBaseSeq: 1, stats: { scouts: 0, scoutFails: 0, detections: 0, decisions: 0, raidsLaunched: 0, raidsWon: 0, raidsFailed: 0, alerts: 0, defenderArms: 0,
      armamentArms: 0, kills: 0, lootPickups: 0, lootItems: 0 },
    nextDecisionAt: 0, nextScoutAt: 0, lastDecisionAt: 0, hintTrips: 0,
    lastHitSeen: {}, lastOwnRemovals: null, lastRaid: null,
  };
}

class StrategyRuntime {
  constructor(runtime) {
    this.runtime = runtime;
    this.room = runtime.room;
    this.clock = () => Date.now();
    const { ArmamentRuntime } = require('./armament');
    const { LootRuntime } = require('./loot');
    this.armament = new ArmamentRuntime(this);
    this.loot = new LootRuntime(this);
    this.groups = new Map();
    this.trips = new Map();            // teamId -> active scouting trip (derived, not persisted)
    this.raids = new Map();            // missionId -> adaptive raid context (derived)
    this.pendingDefenders = new Map(); // botId -> arm-from-home-chest run (derived)
    // Owner id -> team id memory. Bases, walls and chests stay owned by the bot
    // that built them after that bot dies; without remembering the team, a
    // dead defender's remaining base would stop being attributed to its team
    // (so a raid that killed the owner could never find the loot chest).
    this.ownerTeams = new Map();
    this.nextIntentSeq = 1;
    this.nextScoutSeq = 1;
    this.nextRaidSeq = 1;
    this.nextAlertSeq = 1;
    this.lastObserveAt = 0;
    this.lastArmoryRefreshAt = 0;
    this.stats = { observations: 0, beliefsUpdated: 0, basesDiscovered: 0, scoutTrips: 0, scoutFailures: 0, detections: 0, decisions: 0, raidsLaunched: 0, raidsWon: 0, raidsFailed: 0, alerts: 0, replans: 0, aborts: 0 };
  }
  reset() {
    this.groups.clear(); this.trips.clear(); this.raids.clear(); this.pendingDefenders.clear();
    if (this.ownerTeams) this.ownerTeams.clear();
    if (this.armament) this.armament.reset();
    if (this.loot) this.loot.reset();
    this.nextIntentSeq = 1; this.nextScoutSeq = 1; this.nextRaidSeq = 1; this.nextAlertSeq = 1;
    this.lastObserveAt = 0; this.lastArmoryRefreshAt = 0;
    this.stats = { observations: 0, beliefsUpdated: 0, basesDiscovered: 0, scoutTrips: 0, scoutFailures: 0, detections: 0, decisions: 0, raidsLaunched: 0, raidsWon: 0, raidsFailed: 0, alerts: 0, replans: 0, aborts: 0 };
  }

  // ---- membership / group records -------------------------------------------
  members(teamId, living = true) {
    const out = [];
    for (const rec of this.runtime.bots.values()) {
      const p = rec.player;
      if (!p || String(p.teamId || 'neutral') !== String(teamId)) continue;
      if (living && (p.alive === false || !(p.health > 0))) continue;
      out.push(rec);
    }
    out.sort((a, b) => a.id.localeCompare(b.id));
    return out;
  }
  _teamOfOwner(ownerId) {
    const id = String(ownerId || '');
    const bot = this.runtime.get(id);
    if (bot && bot.player) return String(bot.player.teamId || 'neutral');
    const p = this.room.world.players.get(id);
    if (p && p.teamId) return String(p.teamId);
    if (this.ownerTeams && this.ownerTeams.has(id)) return this.ownerTeams.get(id);
    return null;
  }
  _rememberOwners() {
    if (!this.ownerTeams) this.ownerTeams = new Map();
    for (const rec of this.runtime.bots.values()) {
      const p = rec && rec.player; if (!p) continue;
      const t = p.teamId && p.teamId !== 'neutral' ? String(p.teamId) : null;
      if (t) this.ownerTeams.set(rec.id, t);
    }
    if (this.ownerTeams.size > 512) { let n = 0; for (const key of this.ownerTeams.keys()) { if (n++ < 256) continue; this.ownerTeams.delete(key); } }
  }
  // Owner-authorized coarse intel: every strategy group knows roughly which
  // way the nearest enemy base lies, but never its coordinates, distance or
  // contents. We cluster enemy-owned world structures by team, pick the
  // closest cluster to this group's home, and quantise the bearing to an
  // eight-point 45-degree compass sector. The result deliberately carries no
  // x/z/distance fields; scouting still has to walk there and see it with
  // real line of sight before any belief or raid can use it.
  _closestEnemyBaseHint(group, now = Number(this.clock())) {
    if (!group) return null;
    const w = this.room && this.room.world;
    if (!w || !w.builds) return null;
    const members = this.members(group.teamId);
    let ax, az;
    if (group.home && finite(group.home.x) && finite(group.home.z)) { ax = Number(group.home.x); az = Number(group.home.z); }
    else if (members.length) {
      ax = members.reduce((s, r) => s + Number(r.player.x), 0) / members.length;
      az = members.reduce((s, r) => s + Number(r.player.z), 0) / members.length;
    } else return null;
    const byTeam = new Map();
    const addPoint = (owner, x, z) => {
      const team = this._teamOfOwner(owner);
      if (!team || team === 'neutral' || team === String(group.teamId)) return;
      if (!finite(x) || !finite(z)) return;
      let arr = byTeam.get(team);
      if (!arr) { arr = []; byTeam.set(team, arr); }
      arr.push({ x: Number(x), z: Number(z) });
    };
    for (const b of w.builds.values()) {
      const d = b && b.d; if (!d) continue;
      const bx = finite(d.cx) ? Number(d.cx) : (finite(d.x) ? Number(d.x) : (Array.isArray(d.mid) && finite(d.mid[0]) ? Number(d.mid[0]) : NaN));
      const bz = finite(d.cz) ? Number(d.cz) : (finite(d.z) ? Number(d.z) : (Array.isArray(d.mid) && finite(d.mid[1]) ? Number(d.mid[1]) : NaN));
      addPoint(b.owner, bx, bz);
    }
    // A team whose base has deployables but no structural part yet is still a
    // valid direction target; only use deployables for teams with no builds.
    if (w.deployables) for (const dpl of w.deployables.values()) {
      const dd = dpl && dpl.data; if (!dd) continue;
      const team = this._teamOfOwner(dpl.owner);
      if (!team || team === 'neutral' || team === String(group.teamId) || byTeam.has(team)) continue;
      addPoint(dpl.owner, Number(dd.x), Number(dd.z));
    }
    if (!byTeam.size) return null;
    const r2 = POLICY.clusterRadius * POLICY.clusterRadius;
    let best = null;
    for (const [team, pts] of byTeam) {
      const n = pts.length, parent = pts.map((_, i) => i);
      const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
      const unite = (i, j) => { const ri = find(i), rj = find(j); if (ri !== rj) parent[rj] = ri; };
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (dist2(pts[i].x, pts[i].z, pts[j].x, pts[j].z) <= r2) unite(i, j);
      const clusters = new Map();
      for (let i = 0; i < n; i++) { const r = find(i); if (!clusters.has(r)) clusters.set(r, []); clusters.get(r).push(pts[i]); }
      for (const list of clusters.values()) {
        let sx = 0, sz = 0;
        for (const p of list) { sx += p.x; sz += p.z; }
        const cx = sx / list.length, cz = sz / list.length;
        const d = Math.hypot(cx - ax, cz - az);
        if (!best || d < best.distance - 1e-9 || (Math.abs(d - best.distance) <= 1e-9 && team < best.team)) best = { team, distance: d, x: cx, z: cz };
      }
    }
    if (!best || best.distance < 1) return null;
    const dx = best.x - ax, dz = best.z - az;
    // Map convention: north is -Z, east is +X. Bearings are clockwise degrees.
    const raw = (Math.atan2(dx, -dz) * 180 / Math.PI + 360) % 360;
    const sector = ((Math.round(raw / POLICY.hintSectorDeg) % COMPASS8.length) + COMPASS8.length) % COMPASS8.length;
    return { targetTeamId: best.team, compass: COMPASS8[sector], sector, bearing: sector * POLICY.hintSectorDeg,
      sectorDeg: POLICY.hintSectorDeg, approx: true, at: Number(now) };
  }
  ensureGroup(teamId, options = {}) {
    const id = cleanTeam(teamId);
    if (!id || id === 'neutral') return null;
    const now = Number(this.clock());
    let group = this.groups.get(id);
    if (!group) {
      group = newGroup(id, now);
      if (cleanTeam(options.teamId) === id) { /* already id */ }
      this.groups.set(id, group);
    }
    if (options.character && typeof options.character === 'object') {
      for (const k of ['aggression', 'caution', 'patience']) if (finite(options.character[k])) group.character[k] = clamp(Number(options.character[k]), 0, 1);
    }
    return group;
  }
  _activeIntent(group) {
    for (let i = group.intents.length - 1; i >= 0; i--) if (group.intents[i] && group.intents[i].status === 'active') return group.intents[i];
    return null;
  }
  _note(group, type, data = {}) {
    const now = Number(this.clock());
    const entry = { at: now, type, ...clone(data) };
    group.history.push(entry);
    if (group.history.length > POLICY.maxHistory) group.history.splice(0, group.history.length - POLICY.maxHistory);
    group.updatedAt = now;
    this.runtime.record('strategy:' + type, { teamId: group.teamId, ...data });
    return entry;
  }
  _setIntent(group, intent) {
    const now = Number(this.clock());
    for (const old of group.intents) if (old && old.status === 'active') { old.status = 'superseded'; old.endedAt = now; }
    const full = { id: 'intent-' + this.nextIntentSeq++, createdAt: now, status: 'active', ...intent };
    group.intents.push(full);
    if (group.intents.length > 24) group.intents.splice(0, group.intents.length - 24);
    group.updatedAt = now;
    this._note(group, 'intent_set', { intentId: full.id, kind: full.kind, targetTeamId: full.targetTeamId || null, reason: full.reason || null });
    return full;
  }
  _endIntent(group, intent, status = 'done', detail = null) {
    if (!intent || intent.status !== 'active') return;
    intent.status = status; intent.endedAt = Number(this.clock());
    if (detail !== null && detail !== undefined) intent.detail = clone(detail);
    group.updatedAt = Number(this.clock());
    this._note(group, 'intent_' + status, { intentId: intent.id, kind: intent.kind, targetTeamId: intent.targetTeamId || null, detail: detail === undefined ? null : detail });
  }

  enableGroup(teamId, on, options = {}) {
    const group = this.ensureGroup(teamId, options);
    if (!group) return { ok: false, reason: 'bad_team', message: 'Usage: /strategy auto <teamId> on|off. Team ids are 1-24 letters, digits, _ or -.' };
    const members = this.members(group.teamId, false);
    if (!members.length) return { ok: false, reason: 'no_members', message: 'No bot belongs to team "' + group.teamId + '" yet. Spawn bots and assign them with /team <botId> <teamId>.' };
    const enable = on !== false;
    group.enabled = enable; group.auto = enable;
    if (enable) {
      if (this.runtime.activities && !this.runtime.activities.enabled && !this.room.agents.navigation && typeof this.room.enableActivities === 'function') this.room.enableActivities();
      const ids = members.filter((r) => r.player.alive !== false && r.player.health > 0).map((r) => r.id);
      if (this.runtime.discovery && typeof this.runtime.discovery.yieldToCrew === 'function') this.runtime.discovery.yieldToCrew(ids, 'strategy_enabled');
      group.nextDecisionAt = 0;
      this._note(group, 'auto_enabled', { members: ids });
    } else {
      this._cancelTrip(group, 'strategy_disabled');
      for (const intent of group.intents) if (intent.status === 'active' && intent.kind !== 'raid') this._endIntent(group, intent, 'cancelled', { reason: 'strategy_disabled' });
      this._note(group, 'auto_disabled', {});
    }
    return { ok: true, teamId: group.teamId, enabled: group.enabled, message: 'Strategy auto ' + (enable ? 'ON' : 'OFF') + ' for team ' + group.teamId + ' (' + members.length + ' member' + (members.length === 1 ? '' : 's') + ').' };
  }

  // Explicit base registration is for tests/tools; ordinary play discovers the
  // group's own base from its ConstructionRuntime site or perceived structures.
  registerBase(teamId, base) {
    const group = this.ensureGroup(teamId);
    if (!group || !base || !finite(base.x) || !finite(base.z)) return null;
    group.base = { x: Number(base.x), y: Number(base.y) || 0, z: Number(base.z), chestUid: typeof base.chestUid === 'string' ? base.chestUid : null,
      furnaceUid: typeof base.furnaceUid === 'string' ? base.furnaceUid : null, siteId: typeof base.siteId === 'string' ? base.siteId : null, source: 'registered' };
    group.home = { x: group.base.x, y: group.base.y, z: group.base.z };
    group.updatedAt = Number(this.clock());
    return clone(group.base);
  }

  // ---- durable state ---------------------------------------------------------
  exportState() {
    const groups = [...this.groups.values()].map((g) => clone(g));
    return { version: 1, nextIntentSeq: this.nextIntentSeq, nextScoutSeq: this.nextScoutSeq, nextRaidSeq: this.nextRaidSeq, nextAlertSeq: this.nextAlertSeq, stats: { ...this.stats }, groups,
      ownerTeams: this.ownerTeams ? Object.fromEntries(this.ownerTeams) : {} };
  }
  restoreState(raw) {
    this.reset();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
    if (raw.ownerTeams && typeof raw.ownerTeams === 'object' && !Array.isArray(raw.ownerTeams)) {
      for (const [id, team] of Object.entries(raw.ownerTeams)) if (typeof id === 'string' && typeof team === 'string' && team !== 'neutral') this.ownerTeams.set(id, team);
    }
    this.nextIntentSeq = Math.max(1, Math.floor(Number(raw.nextIntentSeq) || 1));
    this.nextScoutSeq = Math.max(1, Math.floor(Number(raw.nextScoutSeq) || 1));
    this.nextRaidSeq = Math.max(1, Math.floor(Number(raw.nextRaidSeq) || 1));
    this.nextAlertSeq = Math.max(1, Math.floor(Number(raw.nextAlertSeq) || 1));
    this.stats = { ...this.stats, ...(raw.stats && typeof raw.stats === 'object' ? raw.stats : {}) };
    const now = Number(this.clock());
    for (const src of Array.isArray(raw.groups) ? raw.groups : []) {
      if (!src || typeof src !== 'object') continue;
      const teamId = cleanTeam(src.teamId); if (!teamId || teamId === 'neutral' || this.groups.has(teamId)) continue;
      let g;
      try { g = { ...newGroup(teamId, Number(src.createdAt) || now), ...clone(src) }; } catch (e) { continue; }
      g.teamId = teamId;
      g.beliefs = g.beliefs && typeof g.beliefs === 'object' && !Array.isArray(g.beliefs) ? g.beliefs : {};
      g.intents = Array.isArray(g.intents) ? g.intents.slice(-24) : [];
      g.history = Array.isArray(g.history) ? g.history.slice(-POLICY.maxHistory) : [];
      g.lastHitSeen = g.lastHitSeen && typeof g.lastHitSeen === 'object' ? g.lastHitSeen : {};
      g.lastOwnRemovals = g.lastOwnRemovals && typeof g.lastOwnRemovals === 'object' ? g.lastOwnRemovals : null;
      g.character = { ...characterFor(teamId), ...(g.character && typeof g.character === 'object' ? g.character : {}) };
      // Mission controllers and scouting trips are derived runtime state. A
      // restored 'raid' intent has no real mission behind it, so it becomes a
      // recorded failure instead of a stale plan that can never finish.
      for (const intent of g.intents) {
        if (intent && intent.status === 'active' && intent.kind === 'raid') {
          intent.status = 'failed'; intent.endedAt = now; intent.detail = { reason: 'restored_without_mission' };
        }
      }
      if (g.alert && (!finite(g.alert.until) || g.alert.until <= now)) g.alert = null;
      this.groups.set(teamId, g);
    }
  }

  // ---- perception -> group beliefs ------------------------------------------
  tick() {
    const now = Number(this.clock());
    this._rememberOwners();
    if (now - this.lastObserveAt >= POLICY.observationMs) {
      this.lastObserveAt = now;
      this._observeAll(now);
    }
    for (const group of this.groups.values()) {
      if (!group.enabled && !group.auto && !this._activeIntent(group) && !group.alert) continue;
      if (!group.lastBaseSyncAt || now - group.lastBaseSyncAt >= 1000) { group.lastBaseSyncAt = now; this._syncOwnBase(group, now); }
      this._checkAttacks(group, now);
      this._checkOwnStructures(group, now);
      this._tickAlert(group, now);
    }
    this._processPendingDefenders(now);
    // Team armament (post-base goals) and post-combat looting run on every
    // tick the strategy runtime exists: armament re-evaluates real stock and
    // keeps armed members registered as fighters; looting tails authoritative
    // kill events even when no group currently has an active intent.
    this.armament.tick(now);
    this.loot.tick(now);
    this._tickRaids(now);
    for (const group of this.groups.values()) {
      if (!group.enabled && !group.auto && !this._activeIntent(group) && !group.alert) continue;
      if (group.enabled || group.auto || this._activeIntent(group) || group.alert) this._tickIntent(group, now);
    }
    for (const group of this.groups.values()) {
      if (!group.enabled || !group.auto) continue;
      this._maybeDecide(group, now);
    }
    if (now - this.lastArmoryRefreshAt >= POLICY.armoryRefreshMs) {
      this.lastArmoryRefreshAt = now;
      this._refreshArmories(now);
    }
  }

  _observeAll(now) {
    for (const group of this.groups.values()) {
      if (!group.enabled && !group.auto && !this._activeIntent(group) && !group.alert) continue;
      this._observeGroup(group, now);
    }
  }

  _observeGroup(group, now) {
    const allMembers = this.members(group.teamId);
    if (!allMembers.length) return;
    // Group beliefs are shared evidence: a rotating handful of real observers
    // per interval is enough to keep beliefs fresh. This bounds expensive LOS
    // checks when many bots are enabled in one group.
    const maxObservers = 3;
    let members;
    if (allMembers.length <= maxObservers) members = allMembers;
    else {
      const start = (this._observeTurn = ((this._observeTurn || 0) + maxObservers) % allMembers.length);
      members = [];
      for (let i = 0; i < maxObservers; i++) members.push(allMembers[(start + i) % allMembers.length]);
      const trip = this.trips.get(group.teamId);
      if (trip && !members.some((r) => r.id === trip.botId)) {
        const scout = allMembers.find((r) => r.id === trip.botId);
        if (scout) members[members.length - 1] = scout;
      }
    }
    const view = this.runtime.worldView;
    const w = this.room.world;
    const sight = POLICY.sightRange, r2 = sight * sight, r3 = sight * sight;
    const acc = new Map(); // target team -> {parts,doors,containers,players}
    const get = (team) => { let a = acc.get(team); if (!a) { a = { parts: new Map(), doors: new Map(), containers: new Map(), players: new Map() }; acc.set(team, a); } return a; };
    for (const rec of members) {
      const p = rec.player, pTeam = String(p.teamId || 'neutral');
      // Structures: only parts this member can actually see from its own eye.
      for (const b of w.builds.values()) {
        const d = b && b.d; if (!d) continue;
        const bx = finite(d.cx) ? Number(d.cx) : (finite(d.x) ? Number(d.x) : (Array.isArray(d.mid) && finite(d.mid[0]) ? Number(d.mid[0]) : NaN));
        const bz = finite(d.cz) ? Number(d.cz) : (finite(d.z) ? Number(d.z) : (Array.isArray(d.mid) && finite(d.mid[1]) ? Number(d.mid[1]) : NaN));
        if (!finite(bx) || !finite(bz)) continue;
        const dx = bx - p.x, dz = bz - p.z; if (dx * dx + dz * dz > r2) continue;
        const ownerTeam = this._teamOfOwner(b.owner); if (!ownerTeam || ownerTeam === 'neutral' || ownerTeam === pTeam) continue;
        let tx = bx, ty = finite(d.base) ? Number(d.base) + 1.5 : (finite(d.top) ? Number(d.top) : Number(p.y) + 1.1), tz = bz;
        const wall = b.type === 'wall' || b.type === 'wall_window' || b.type === 'wall_doorway';
        if (wall) {
          // A wall would occlude a ray aimed at its own centre. Target the
          // wall face on the observer's side using its real normal instead.
          const yaw = Number(d.yaw) || 0;
          const nx = Math.sin(yaw), nz = Math.cos(yaw);
          const side = ((p.x - bx) * nx + (p.z - bz) * nz) >= 0 ? 1 : -1;
          tx = bx + nx * side * 0.42; tz = bz + nz * side * 0.42;
          ty = finite(d.base) ? Number(d.base) + 1.5 : ty;
          if (finite(d.top) && ty > Number(d.top)) ty = Math.max(Number(d.base) || 0, Number(d.top) - 0.1);
        }
        if (!view.canSee(rec.id, { x: tx, y: ty, z: tz }, sight)) continue;
        const a = get(ownerTeam);
        a.parts.set(b.uid, { uid: b.uid, type: b.type, tier: b.tier || pieces.DEFAULT_TIER || 'wood', x: bx, y: ty, z: bz, observedAt: now, observedBy: rec.id });
      }
      // Deployables: doors give lock/access evidence; containers give real loot evidence.
      for (const dpl of w.deployables.values()) {
        if (!dpl || !dpl.data) continue;
        const dd = dpl.data, dx = Number(dd.x) - p.x, dz = Number(dd.z) - p.z; if (dx * dx + dz * dz > r2) continue;
        const isDoor = pieces.isDoorType(dpl.type);
        const isChest = dpl.type === 'chest' || dpl.type === 'small_chest' || dpl.type === 'furnace' || dpl.type === 'tool_cupboard' || dpl.type === 'sleeping_bag';
        if (!isDoor && !isChest) continue;
        const ownerTeam = this._teamOfOwner(dpl.owner); if (!ownerTeam || ownerTeam === 'neutral' || ownerTeam === pTeam) continue;
        const pt = { x: Number(dd.x), y: Number(dd.base) + (isDoor ? 1.1 : 0.6), z: Number(dd.z) };
        const seen = isDoor
          ? view.observe(rec.id, pt, sight, { ignoreOccluder: 'door:' + dpl.uid }).visible
          : view.canSee(rec.id, pt, sight);
        if (!seen) continue;
        const a = get(ownerTeam);
        if (isDoor) {
          const lock = dd.lock && typeof dd.lock === 'object' ? dd.lock : null;
          a.doors.set(dpl.uid, { uid: dpl.uid, type: dpl.type, x: Number(dd.x), y: Number(dd.base), z: Number(dd.z), locked: !!(lock && lock.locked), open: !!dd.open, observedAt: now, observedBy: rec.id });
        } else if (dpl.type === 'chest' || dpl.type === 'small_chest') {
          const items = Array.isArray(dpl.state && dpl.state.items) ? dpl.state.items.filter(Boolean).map((s) => ({ itemId: s.id, count: s.count })) : [];
          a.containers.set(dpl.uid, { uid: dpl.uid, type: dpl.type, x: Number(dd.x), y: Number(dd.base), z: Number(dd.z), items, observedAt: now, observedBy: rec.id });
        } else {
          a.containers.set(dpl.uid, { uid: dpl.uid, type: dpl.type, x: Number(dd.x), y: Number(dd.base), z: Number(dd.z), items: [], observedAt: now, observedBy: rec.id });
        }
      }
      // Other living players: defenders/patrols/evidence of occupation.
      for (const q of w.players.values()) {
        if (!q || q.id === rec.id || q.alive === false || !(Number(q.health) > 0) || q.noclip === true) continue;
        const qTeam = String(q.teamId || 'neutral'); if (qTeam === 'neutral' || qTeam === pTeam) continue;
        const dx = Number(q.x) - p.x, dz = Number(q.z) - p.z; if (dx * dx + dz * dz > r2) continue;
        if (!view.canSee(rec.id, { x: Number(q.x), y: Number(q.y) + 1.1, z: Number(q.z) }, sight)) continue;
        const a = get(qTeam);
        a.players.set(q.id, { id: q.id, x: Number(q.x), y: Number(q.y), z: Number(q.z), health: Number(q.health), tool: q.tool || '', isBot: !!q.isBot, observedAt: now, observedBy: rec.id });
      }
    }
    this.stats.observations++;

    // Scouting detection: a hostile that can see our scout has noticed the trip.
    const trip = this.trips.get(group.teamId);
    if (trip) {
      const scout = this.runtime.get(trip.botId);
      if (scout && scout.player.alive !== false && scout.player.health > 0) {
        const sp = scout.player;
        for (const a of acc.values()) for (const q of a.players.values()) {
          if (Math.hypot(q.x - sp.x, q.z - sp.z) > sight) continue;
          if (view.canSee(q.id, { x: sp.x, y: sp.y + 1.1, z: sp.z }, sight)) { trip.detected = true; trip.detectedBy = q.id; break; }
        }
      }
    }
    for (const [targetTeam, a] of acc) this._applyObservations(group, targetTeam, a, now);
  }

  _applyObservations(group, targetTeam, a, now) {
    if (!targetTeam || targetTeam === group.teamId || targetTeam === 'neutral') return;
    if (!a.parts.size && !a.doors.size && !a.containers.size && !a.players.size) return;
    let belief = group.beliefs[targetTeam];
    if (!belief) belief = group.beliefs[targetTeam] = { teamId: targetTeam, bases: [], defenders: {}, relation: 'unknown', firstSeenAt: now, lastSeenAt: 0, lastEncounterAt: 0, attackedUs: 0, attackedByUs: 0, raidCooldownUntil: 0, nextBaseSeq: 1, updatedAt: now };
    if (!Array.isArray(belief.bases)) belief.bases = [];
    if (!belief.defenders || typeof belief.defenders !== 'object') belief.defenders = {};

    // Cluster visible structures by single-link distance (same base parts are
    // normally <= 12 m apart). Doors/containers/players attach to the nearest
    // cluster; a door/container without visible structure still forms a clue.
    const parts = [...a.parts.values()];
    const parent = parts.map((_, i) => i);
    const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const unite = (i, j) => { const ri = find(i), rj = find(j); if (ri !== rj) parent[rj] = ri; };
    const cr2 = POLICY.clusterRadius * POLICY.clusterRadius;
    for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) if (dist2(parts[i].x, parts[i].z, parts[j].x, parts[j].z) <= cr2) unite(i, j);
    const clusters = new Map();
    for (let i = 0; i < parts.length; i++) { const r = find(i); if (!clusters.has(r)) clusters.set(r, []); clusters.get(r).push(parts[i]); }
    for (const d of a.doors.values()) {
      let best = null, bd = Infinity;
      for (const [r, list] of clusters) { for (const p of list) { const d2 = dist2(p.x, p.z, d.x, d.z); if (d2 < bd) { bd = d2; best = r; } } }
      if (best !== null && bd <= 120) clusters.get(best).push({ __door: d });
    }
    if (!clusters.size && a.doors.size) clusters.set('doors', [...a.doors.values()].map((d) => ({ __doorOnly: d })));
    const containerList = [...a.containers.values()];
    const playerList = [...a.players.values()];

    const seenBases = [];
    for (const list of clusters.values()) {
      const clParts = list.filter((p) => !p.__door && !p.__doorOnly);
      const clDoors = list.filter((p) => p.__door).map((p) => p.__door).concat(list.filter((p) => p.__doorOnly).map((p) => p.__doorOnly));
      const allPts = clParts.length ? clParts : clDoors;
      if (!allPts.length) continue;
      let sx = 0, sz = 0, sy = 0;
      for (const p of allPts) { sx += p.x; sz += p.z; sy += p.y; }
      const cx = sx / allPts.length, cz = sz / allPts.length, cy = sy / allPts.length;
      let radius = 3;
      for (const p of clParts) radius = Math.max(radius, Math.hypot(p.x - cx, p.z - cz));
      let base = null, best = Infinity;
      for (const b of belief.bases) {
        const shares = clParts.some((p) => Array.isArray(b.parts) && b.parts.some((q) => q.uid === p.uid)) || clDoors.some((d) => Array.isArray(b.doors) && b.doors.some((q) => q.uid === d.uid));
        const d = Math.hypot(b.x - cx, b.z - cz);
        if (shares || d <= 14) { if (d < best) { best = d; base = b; } }
      }
      if (!base) {
        if (belief.bases.length >= POLICY.maxBeliefBases) continue;
        base = { id: 'base-' + (belief.nextBaseSeq++), x: round(cx), y: round(cy), z: round(cz), radius: round(radius), parts: [], doors: [], containers: [], defenders: {}, loot: [],
          firstSeenAt: now, observedAt: 0, confidence: 0, evidence: {}, strength: {} };
        belief.bases.push(base);
        this.stats.basesDiscovered++;
        this._note(group, 'base_discovered', { targetTeamId: targetTeam, baseId: base.id, x: base.x, z: base.z, confidence: 0 });
      }
      // Merge fresh part evidence. Parts are only removed when a close
      // observation (<= 16 m) freshly confirms absence; otherwise occlusion
      // and range would turn looking away into false intelligence.
      const byUid = new Map((base.parts || []).map((p) => [p.uid, p]));
      for (const p of clParts) byUid.set(p.uid, { uid: p.uid, type: p.type, tier: p.tier, x: round(p.x, 1), y: round(p.y, 1), z: round(p.z, 1), observedAt: now });
      base.parts = [...byUid.values()].slice(-POLICY.maxBeliefParts);
      const dUid = new Map((base.doors || []).map((d) => [d.uid, d]));
      for (const d of clDoors) dUid.set(d.uid, { uid: d.uid, type: d.type, x: round(d.x, 1), y: round(d.y, 1), z: round(d.z, 1), locked: !!d.locked, open: !!d.open, observedAt: now });
      base.doors = [...dUid.values()];
      const cUid = new Map((base.containers || []).map((c) => [c.uid, c]));
      for (const c of containerList) if (Math.hypot(c.x - cx, c.z - cz) <= Math.max(8, radius + 4)) cUid.set(c.uid, { uid: c.uid, type: c.type, x: round(c.x, 1), y: round(c.y, 1), z: round(c.z, 1), items: c.items.map((x) => ({ ...x })), observedAt: now });
      base.containers = [...cUid.values()];
      // Loot list = observed container contents (what a scout actually saw).
      const loot = new Map();
      for (const c of base.containers) {
        if (c.type !== 'chest' && c.type !== 'small_chest') continue;
        if (now - Number(c.observedAt || 0) > POLICY.beliefTtlMs) continue;
        for (const it of c.items || []) if (it && rules.ITEMS[it.itemId] && it.count > 0) loot.set(it.itemId, (loot.get(it.itemId) || 0) + it.count);
      }
      base.loot = [...loot.entries()].map(([itemId, count]) => ({ itemId, count }));
      // Visible defenders near this cluster (freshness tracked separately).
      for (const q of playerList) {
        if (Math.hypot(q.x - cx, q.z - cz) <= Math.max(12, radius + 10)) {
          base.defenders[q.id] = { id: q.id, x: round(q.x, 1), y: round(q.y, 1), z: round(q.z, 1), health: q.health, weapon: q.tool || null, observedAt: now };
          belief.defenders[q.id] = { ...base.defenders[q.id] };
        }
      }
      for (const [id, d] of Object.entries(base.defenders)) if (now - Number(d.observedAt || 0) > POLICY.beliefTtlMs) delete base.defenders[id];
      const freshDefenders = Object.values(base.defenders).filter((d) => now - d.observedAt <= POLICY.defenderFreshMs && d.health > 0);
      const armed = freshDefenders.filter((d) => RANGED.includes(d.weapon)).length;
      const lockedDoors = base.doors.filter((d) => d.locked).length;
      const walls = base.parts.filter((p) => p.type === 'wall' || p.type === 'wall_window' || p.type === 'wall_doorway').length;
      const freshDoors = base.doors.length;
      base.x = round(cx); base.y = round(cy); base.z = round(cz); base.radius = round(radius);
      base.observedAt = now; base.lastSeenAt = now;
      base.confidence = round(clamp(0.25 + base.parts.length * 0.045 + freshDoors * 0.04 + freshDefenders.length * 0.04, 0.25, 0.98), 3);
      base.strength = { defenders: freshDefenders.length, armed, walls, doors: freshDoors, lockedDoors,
        estimatedToughness: round(freshDefenders.length * 0.45 + armed * 0.4 + lockedDoors * 0.05 + walls * 0.012, 3) };
      base.evidence = { lastObservedBy: [...new Set([...clParts.map((p) => p.observedBy), ...clDoors.map((d) => d.observedBy)])].filter(Boolean).slice(0, 8), parts: base.parts.length, doors: freshDoors, containers: base.containers.length };
      seenBases.push(base);
    }
    belief.lastSeenAt = now; belief.updatedAt = now;
    this.stats.beliefsUpdated++;
    return seenBases;
  }

  // ---- own base + alerts -----------------------------------------------------
  _syncOwnBase(group, now) {
    const w = this.room.world, members = this.members(group.teamId);
    const validTeamOwner = (owner) => this._teamOfOwner(owner) === group.teamId;
    let base = group.base;
    if (base && base.chestUid) {
      const chest = w.deployables.get(base.chestUid);
      if (!chest || (chest.type !== 'chest' && chest.type !== 'small_chest')) base = null;
      else if (chest.owner && !validTeamOwner(chest.owner) && base.source !== 'registered') base = null;
      else {
        const furnace = base.furnaceUid ? w.deployables.get(base.furnaceUid) : null;
        if (!furnace || furnace.type !== 'furnace') {
          base.furnaceUid = null;
          for (const d of w.deployables.values()) if (d.type === 'furnace' && validTeamOwner(d.owner)) { base.furnaceUid = d.uid; break; }
        }
      }
    } else base = null;
    if (!base) {
      // 1. A real ConstructionRuntime site owned by a member of this team is
      //    the group's own construction ledger: its installed chest/furnace
      //    UIDs and placement are authoritative group property.
      for (const site of this.runtime.constructions.list()) {
        const ids = Array.isArray(site.crew) && site.crew.length ? site.crew : [site.owner];
        const teamMatch = ids.some((id) => { const r = this.runtime.get(id); return r && String(r.player.teamId || 'neutral') === group.teamId; });
        if (!teamMatch || !site.ledger || !site.ledger.slots) continue;
        let chestUid = null, furnaceUid = null;
        for (const [slotId, slot] of Object.entries(site.ledger.slots)) {
          if (!slot || slot.state !== 'installed' || !slot.uid) continue;
          const rec = w.deployables.get(slot.uid); if (!rec || !validTeamOwner(rec.owner)) continue;
          if ((rec.type === 'chest' || rec.type === 'small_chest') && !chestUid) chestUid = rec.uid;
          if (rec.type === 'furnace' && !furnaceUid) furnaceUid = rec.uid;
        }
        if (chestUid) {
          base = { x: Number(site.placement.x), y: Number(site.placement.baseY) || 0, z: Number(site.placement.z), chestUid, furnaceUid, siteId: site.id, source: 'construction_site' };
          break;
        }
      }
    }
    if (!base) {
      // 2. A chest/furnace the group has actually perceived (knowledge) and
      //    that belongs to one of its living members.
      for (const rec of members) {
        let list = [];
        try { list = this.runtime.knowledge.recall(rec.id, { kind: 'structure', maxAgeMs: POLICY.beliefTtlMs, includeGroup: true }); } catch (e) { list = []; }
        for (const r of list) {
          if (!r.uid) continue;
          const d = w.deployables.get(r.uid);
          if (!d || !validTeamOwner(d.owner)) continue;
          if (d.type !== 'chest' && d.type !== 'small_chest') continue;
          let furnaceUid = null;
          for (const o of w.deployables.values()) if (o.type === 'furnace' && validTeamOwner(o.owner)) { furnaceUid = o.uid; break; }
          base = { x: Number(d.data.x), y: Number(d.data.base) || 0, z: Number(d.data.z), chestUid: d.uid, furnaceUid, siteId: null, source: 'knowledge' };
          break;
        }
        if (base) break;
      }
    }
    if (!base) {
      // 3. Own team-built chest nearest the group's member centroid. This is
      //    the group's own property, never an enemy map read.
      let cx = 0, cz = 0, n = 0;
      for (const rec of members) { cx += rec.player.x; cz += rec.player.z; n++; }
      if (n) {
        cx /= n; cz /= n; let best = null, bd = Infinity;
        for (const d of w.deployables.values()) {
          if ((d.type !== 'chest' && d.type !== 'small_chest') || !validTeamOwner(d.owner)) continue;
          const dd = Math.hypot(d.data.x - cx, d.data.z - cz); if (dd < bd) { bd = dd; best = d; }
        }
        if (best) {
          let furnaceUid = null, fd = Infinity;
          for (const o of w.deployables.values()) {
            if (o.type !== 'furnace' || !validTeamOwner(o.owner)) continue;
            const dd = Math.hypot(o.data.x - best.data.x, o.data.z - best.data.z); if (dd < fd) { fd = dd; furnaceUid = o.uid; }
          }
          base = { x: Number(best.data.x), y: Number(best.data.base) || 0, z: Number(best.data.z), chestUid: best.uid, furnaceUid, siteId: null, source: 'own_deployable' };
        }
      }
    }
    if (base) {
      const prev = group.base;
      group.base = base;
      group.home = { x: base.x, y: base.y || 0, z: base.z };
      if (!prev || prev.chestUid !== base.chestUid) this._note(group, 'home_base', { chestUid: base.chestUid, furnaceUid: base.furnaceUid || null, siteId: base.siteId || null, source: base.source });
    } else if (members.length) {
      let cx = 0, cy = 0, cz = 0;
      for (const rec of members) { cx += rec.player.x; cy += rec.player.y; cz += rec.player.z; }
      group.home = { x: cx / members.length, y: cy / members.length, z: cz / members.length };
    }
  }

  _raiseAlert(group, info, now) {
    const cur = group.alert;
    if (cur && cur.threatId === (info.threatId || null) && cur.until > now) {
      cur.until = Math.max(cur.until, now + POLICY.alertMs);
      cur.at = Math.min(cur.at || now, now);
      return cur;
    }
    const alert = { id: 'alert-' + this.nextAlertSeq++, threatId: info.threatId || null, threatTeamId: info.threatTeamId || null, x: finite(info.x) ? Number(info.x) : null, z: finite(info.z) ? Number(info.z) : null,
      reason: info.reason || 'attack', at: now, until: now + POLICY.alertMs };
    group.alert = alert;
    group.stats.alerts++;
    this.stats.alerts++;
    this._note(group, 'alert', { alertId: alert.id, threatId: alert.threatId, threatTeamId: alert.threatTeamId, reason: alert.reason });
    const active = this._activeIntent(group);
    if (!active || active.kind !== 'raid') {
      // Home defence pre-empts scouting/preparation, but never abandons a raid
      // already in the field: available defenders respond with what they have.
      this._setIntent(group, { kind: 'security', threatId: alert.threatId, threatTeamId: alert.threatTeamId, reason: alert.reason });
    }
    return alert;
  }

  _checkAttacks(group, now) {
    for (const rec of this.members(group.teamId).slice(0, 2)) {
      const p = rec.player; if (!p) continue;
      const hitAt = Number(p.lastHitAt) || 0, hitBy = p.lastHitBy ? String(p.lastHitBy) : '';
      const seen = Number(group.lastHitSeen[rec.id] || 0);
      if (hitAt > seen && hitBy && hitBy !== rec.id) {
        group.lastHitSeen[rec.id] = hitAt;
        const attacker = this.room.world.players.get(hitBy);
        const attackerTeam = attacker && attacker.teamId && attacker.teamId !== 'neutral' ? String(attacker.teamId) : null;
        // A stray friendly round is not an enemy home invasion; never raise
        // an alert or mark our own team hostile against ourselves.
        if (attackerTeam && attackerTeam === group.teamId) continue;
        if (attackerTeam && attackerTeam !== group.teamId) {
          let belief = group.beliefs[attackerTeam];
          if (!belief) belief = group.beliefs[attackerTeam] = { teamId: attackerTeam, bases: [], defenders: {}, relation: 'unknown', firstSeenAt: now, lastSeenAt: 0, lastEncounterAt: 0, attackedUs: 0, attackedByUs: 0, raidCooldownUntil: 0, nextBaseSeq: 1, updatedAt: now };
          belief.relation = 'hostile'; belief.attackedUs = (belief.attackedUs || 0) + 1; belief.lastEncounterAt = now; belief.updatedAt = now;
        }
        this._raiseAlert(group, { threatId: hitBy, threatTeamId: attackerTeam, x: attacker ? attacker.x : rec.player.x, z: attacker ? attacker.z : rec.player.z, reason: 'member_attacked' }, now);
        this._note(group, 'attacked', { botId: rec.id, attackerId: hitBy, attackerTeamId: attackerTeam });
      }
    }
  }

  _checkOwnStructures(group, now) {
    let total = 0, siteId = null;
    for (const site of this.runtime.constructions.list()) {
      const ids = Array.isArray(site.crew) && site.crew.length ? site.crew : [site.owner];
      if (!ids.some((id) => { const r = this.runtime.get(id); return r && String(r.player.teamId || 'neutral') === group.teamId; })) continue;
      const n = (site.stats && Number(site.stats.removals)) || 0;
      total += n; if (n && !siteId) siteId = site.id;
    }
    if (group.lastOwnRemovals === null || group.lastOwnRemovals === undefined) { group.lastOwnRemovals = total; return; }
    if (total > group.lastOwnRemovals) {
      group.lastOwnRemovals = total;
      this._raiseAlert(group, { threatId: null, threatTeamId: null, x: group.home ? group.home.x : null, z: group.home ? group.home.z : null, reason: 'structure_removed' }, now);
      this._note(group, 'structure_lost', { siteId, removals: total });
    } else group.lastOwnRemovals = total;
  }

  _rangedLoadout(rec) {
    for (const w of RANGED) {
      const ammo = AMMO_OF[w];
      if (countInventory(rec, w) > 0 && countInventory(rec, ammo) > 0) return { weapon: w, ammoId: ammo, ammo: countInventory(rec, ammo) };
    }
    return null;
  }
  _chestCount(uid, itemId) {
    const c = this.room.world.deployables.get(uid); let n = 0;
    if (c && c.state && Array.isArray(c.state.items)) for (const s of c.state.items) if (s && s.id === itemId) n += s.count;
    return n;
  }
  _prepareHomeDefenders(group, now) {
    if (!group.alert || !group.alert.threatTeamId) return; // neutral human attackers use personal DefenceRuntime auto-arm
    const squad = this._raidSquadIds(group);
    // With a team armament goal in charge, every armed member is already a
    // registered fighter and unarmed members are being supplied through the
    // armament ledger; this path only keeps orders ready and records the
    // alert-time defender facts once per alert. Legacy groups without an
    // armament record keep the original withdraw-from-chest defender flow.
    const alertKey = group.alert.id || 'alert';
    if (group._defenderNotedAlert !== alertKey) { group._defenderNotedAlert = alertKey; group._defenderNoted = {}; }
    for (const rec of this.members(group.teamId)) {
      if (squad.has(rec.id)) continue;
      const load = this._rangedLoadout(rec);
      if (load) {
        if (!this.runtime.tactics) this.room.enableTactics({});
        if (!this.runtime.tactics || !this.runtime.tactics.fighters.has(rec.id)) {
          const reg = this.room.registerFighter(rec.id, { weapon: load.weapon, squadId: group.teamId, role: 'follower', aimErrorDeg: 8, reactionMs: 400, retreatHealth: 30 });
          if (reg && reg.ok) {
            this.room.setSquadOrder(rec.id, 'attack');
            group.stats.defenderArms++;
            this._note(group, 'defender_armed', { botId: rec.id, weapon: load.weapon, source: 'inventory' });
          }
        } else if (this.runtime.tactics.fighters.has(rec.id)) {
          const st = this.runtime.tactics.get(rec.id);
          if (st && st.order === 'hold') this.room.setSquadOrder(rec.id, 'attack');
          if (!group._defenderNoted[rec.id]) {
            group._defenderNoted[rec.id] = true;
            group.stats.defenderArms++;
            this._note(group, 'defender_armed', { botId: rec.id, weapon: load.weapon, source: group.armament ? 'armament' : 'inventory' });
          }
        }
        continue;
      }
      if (group.armament) continue; // the armament goal owns supplying the team
      if (this.pendingDefenders.has(rec.id)) continue;
      if (!group.base || !group.base.chestUid) continue;
      if (this.runtime.worker.isActive(rec.id) || this.runtime.actions.isBusy(rec.id)) continue;
      let weapon = null, ammoId = null, ammo = 0;
      for (const w of RANGED) {
        const a = AMMO_OF[w];
        if (this._chestCount(group.base.chestUid, w) > 0 && this._chestCount(group.base.chestUid, a) > 0) { weapon = w; ammoId = a; ammo = Math.min(RAIDER_AMMO * 2, this._chestCount(group.base.chestUid, a)); break; }
      }
      if (!weapon) continue;
      const steps = [
        { type: 'withdraw', containerUid: group.base.chestUid, itemId: weapon, count: 1, label: 'Take ' + weapon + ' for home defence' },
        { type: 'withdraw', containerUid: group.base.chestUid, itemId: ammoId, count: ammo, label: 'Take ' + ammo + ' ' + ammoId + ' for home defence' },
        { type: 'equip', tool: weapon, label: 'Equip ' + weapon + ' for home defence' },
      ];
      const res = this.room.botRunScript(rec.id, { name: 'home defence arm', speed: 3.2, steps });
      if (res && res.ok) this.pendingDefenders.set(rec.id, { teamId: group.teamId, runId: res.runId, weapon, ammoId, at: now });
    }
  }
  _processPendingDefenders(now) {
    for (const [botId, p] of this.pendingDefenders) {
      const group = this.groups.get(p.teamId), rec = this.runtime.get(botId);
      const task = this.room.botTask(botId);
      if (!group || !rec || rec.player.alive === false || !(rec.player.health > 0)) { this.pendingDefenders.delete(botId); continue; }
      if (!task || task.id !== p.runId) { this.pendingDefenders.delete(botId); continue; }
      if (task.status === 'running' || task.status === 'interrupted') continue;
      this.pendingDefenders.delete(botId);
      if (task.status === 'done' && countInventory(rec, p.weapon) > 0 && countInventory(rec, p.ammoId) > 0) {
        if (!this.runtime.tactics) this.room.enableTactics({});
        if (!this.runtime.tactics || !this.runtime.tactics.fighters.has(botId)) {
          const reg = this.room.registerFighter(botId, { weapon: p.weapon, squadId: group.teamId, role: 'follower', aimErrorDeg: 8, reactionMs: 400, retreatHealth: 30 });
          if (reg && reg.ok) { this.room.setSquadOrder(botId, 'attack'); group.stats.defenderArms++; this._note(group, 'defender_armed', { botId, weapon: p.weapon, source: 'chest' }); }
        }
      } else this._note(group, 'defender_arm_failed', { botId, reason: task.reason || task.status });
    }
  }
  _tickAlert(group, now) {
    const alert = group.alert; if (!alert) return;
    const members = this.members(group.teamId);
    let stillEngaged = false;
    for (const rec of members) {
      if (this.runtime.defense && this.runtime.defense.isEngaged(rec.id)) { stillEngaged = true; break; }
      const st = this.runtime.tactics && this.runtime.tactics.get(rec.id);
      if (st && st.targetId && now - (st.lastThreatAt || 0) < POLICY.alertMs) { stillEngaged = true; break; }
    }
    if (stillEngaged) alert.until = Math.max(alert.until, now + POLICY.alertMs);
    if (alert.until > now) { this._prepareHomeDefenders(group, now); return; }
    group.alert = null;
    this._note(group, 'alert_cleared', { alertId: alert.id });
    const active = this._activeIntent(group);
    if (active && active.kind === 'security') this._endIntent(group, active, 'done', { reason: 'threat_clear' });
    group.nextDecisionAt = now + 1500;
  }

  // ---- armory: existing BaseManager production ledger over perceived sources ---
  _knowledgeSources(group) {
    const out = [], seen = new Set(), perItem = {};
    for (const rec of this.members(group.teamId)) {
      let list = [];
      try { list = this.runtime.knowledge.recall(rec.id, { maxAgeMs: POLICY.beliefTtlMs, includeGroup: true }); } catch (e) { list = []; }
      for (const r of list) {
        if (!r || r.alive === false) continue;
        if (r.kind === 'tree') {
          if (!(Number(r.health) > 0)) continue;
          const index = Number(r.index !== undefined ? r.index : (r.id !== undefined ? String(r.id).replace(/^tree-/, '') : NaN));
          if (!Number.isSafeInteger(index) || index < 0) continue;
          const key = 'tree:' + index + '|wood'; if (seen.has(key)) continue;
          if ((perItem.wood = (perItem.wood || 0) + 1) > 60) continue;
          seen.add(key); out.push({ treeIndex: index, itemId: 'wood' });
        } else if (r.kind === 'resource' && r.id && r.type && rules.RESOURCE_TYPES[r.type]) {
          if (!(Number(r.health) > 0)) continue;
          for (const itemId of Object.keys(rules.RESOURCE_TYPES[r.type].rewards || {})) {
            const key = 'res:' + r.id + '|' + itemId; if (seen.has(key)) continue;
            if ((perItem[itemId] = (perItem[itemId] || 0) + 1) > 60) continue;
            seen.add(key); out.push({ resourceId: r.id, itemId });
          }
        }
      }
    }
    return out;
  }
  _mergeArmorySources(manager, group) {
    const have = new Set();
    for (const s of manager.plan.sources || []) have.add('res:' + s.resourceId + '|' + s.itemId);
    for (const s of manager.plan.treeSources || []) have.add('tree:' + s.treeIndex + '|' + s.itemId);
    for (const s of manager.plan.sources || []) if (s.treeIndex !== undefined) have.add('tree:' + s.treeIndex + '|' + s.itemId);
    const list = this._knowledgeSources(group);
    let added = 0;
    for (const s of list) {
      const key = s.treeIndex !== undefined ? 'tree:' + s.treeIndex + '|' + s.itemId : 'res:' + s.resourceId + '|' + s.itemId;
      if (have.has(key)) continue;
      have.add(key);
      if (s.treeIndex !== undefined) (manager.plan.treeSources || (manager.plan.treeSources = [])).push({ treeIndex: s.treeIndex, itemId: s.itemId });
      else manager.plan.sources.push({ resourceId: s.resourceId, itemId: s.itemId });
      added++;
    }
    manager.plan.workers = this.members(group.teamId).map((r) => r.id);
    return added;
  }
  _addArmoryBill(manager, recipeId, itemId, count, chestUid, furnaceUid, after) {
    if (!manager || count <= 0) return null;
    const existing = [...manager.bills.values()].find((b) => b.itemId === itemId && b.count >= count && b.status !== 'failed');
    if (existing) {
      if (existing.status === 'complete') {
        existing.status = 'open'; existing.jobId = null; existing.completedAt = null; existing.gap = null; existing.gapDetail = null; existing.attempts = 0;
        manager.complete = false;
      }
      return existing;
    }
    const ids = [...manager.bills.keys()];
    let idBase = 'armory-' + recipeId + '-' + count, id = idBase, n = 2;
    while (manager.bills.has(id)) id = idBase + '-' + (n++);
    const raw = { id, recipeId, count, containerUid: chestUid };
    if (furnaceUid) raw.furnaceUid = furnaceUid;
    if (Array.isArray(after) && after.length) raw.after = after;
    try { return manager.addBill(raw); } catch (e) { return null; }
  }
  _ensureC4Bills(manager, chestUid, furnaceUid, count) {
    if (!manager || count <= 0) return;
    const c4Existing = [...manager.bills.values()].find((b) => b.itemId === 'c4' && b.count >= count && b.status !== 'failed');
    if (c4Existing && c4Existing.status === 'complete') {
      for (const b of manager.bills.values()) if (b.id.startsWith('armory-gp-') && b.status === 'complete') {
        b.status = 'open'; b.jobId = null; b.completedAt = null; b.gap = null; b.gapDetail = null; b.attempts = 0;
      }
      manager.complete = false;
    }
    const gpBills = [...manager.bills.values()].filter((b) => b.id.startsWith('armory-gp-'));
    const haveGp = gpBills.reduce((n, b) => n + (Number(b.count) || 0), 0);
    const needGp = count * C4_GUNPOWDER;
    let next = gpBills.length, existing = haveGp;
    while (existing < needGp && next < 400) {
      const addId = 'armory-gp-' + next;
      const raw = { id: addId, recipeId: 'gunpowder', count: GUNPOWDER_CHUNK, containerUid: chestUid };
      if (furnaceUid) raw.furnaceUid = furnaceUid;
      const added = manager.addBill(raw);
      if (!added) break;
      existing += GUNPOWDER_CHUNK; next++;
    }
    const after = [...manager.bills.values()].filter((b) => b.id.startsWith('armory-gp-')).map((b) => b.id);
    this._addArmoryBill(manager, 'c4', 'c4', count, chestUid, furnaceUid, after);
  }
  _ensureArmory(group, base, packageSpec, now) {
    if (!base || !base.chestUid) return { ok: false, reason: 'no_base_chest' };
    const chest = this.room.world.deployables.get(base.chestUid);
    if (!chest || (chest.type !== 'chest' && chest.type !== 'small_chest')) return { ok: false, reason: 'base_chest_gone' };
    const id = 'strategy-armory-' + group.teamId;
    let manager = this.runtime.baseManagers.get(id);
    if (!manager) {
      const items = {}; for (const it of packageSpec.items) items[it.itemId] = it.count;
      const plan = { id, name: group.teamId + ' armory', priority: 30, workers: this.members(group.teamId).map((r) => r.id),
        targets: [{ containerUid: base.chestUid, items }], bills: [],
        sources: this._knowledgeSources(group), furnaceUid: base.furnaceUid || undefined, returnStand: group.home ? { x: group.home.x, z: group.home.z } : undefined,
        batchHits: 4, speed: 2.8, ttlMs: 60000, maxAttempts: 1 };
      try { manager = this.room.createBaseManager(plan); } catch (e) { return { ok: false, reason: 'armory_create_failed', message: String(e && e.message || e) }; }
      this._note(group, 'armory_created', { managerId: manager.id, chestUid: base.chestUid, furnaceUid: base.furnaceUid || null });
    }
    this._mergeArmorySources(manager, group);
    for (const it of packageSpec.items) {
      if (it.itemId === 'c4') this._ensureC4Bills(manager, base.chestUid, base.furnaceUid, it.count);
      else if (it.itemId === '9mm_bullets') this._addArmoryBill(manager, '9mm', '9mm_bullets', it.count, base.chestUid, base.furnaceUid);
      else if (it.itemId === 'rifle_bullets') this._addArmoryBill(manager, 'rifle_ammo', 'rifle_bullets', it.count, base.chestUid, base.furnaceUid);
      else if (it.itemId === 'uzi') this._addArmoryBill(manager, 'uzi', 'uzi', it.count, base.chestUid, base.furnaceUid);
      else if (it.itemId === 'rifle') this._addArmoryBill(manager, 'rifle', 'rifle', it.count, base.chestUid, base.furnaceUid);
    }
    let ready = null;
    try { ready = manager.readiness(packageSpec.items); } catch (e) { ready = { ready: false, missing: packageSpec.items, error: String(e && e.message || e) }; }
    return { ok: true, manager, ready: !!(ready && ready.ready), readiness: ready };
  }
  _refreshArmories(now) {
    for (const group of this.groups.values()) {
      const id = 'strategy-armory-' + group.teamId;
      const manager = this.runtime.baseManagers.get(id);
      if (!manager || !manager.running) continue;
      this._mergeArmorySources(manager, group);
      this._syncOwnBase(group, now);
      // If the group's own base chest was replaced, stop stale armory orders.
      if (group.base && group.base.chestUid && manager.plan.targets && manager.plan.targets[0] && manager.plan.targets[0].containerUid !== group.base.chestUid) {
        manager.cancel('base_changed'); this.runtime.baseManagers.delete(id);
        this._note(group, 'armory_reset', { reason: 'base_changed' });
      }
    }
  }

  // ---- beliefs -> decisions ---------------------------------------------------
  _baseFreshness(base, now) { return clamp(1 - (now - Number(base.observedAt || 0)) / (2 * POLICY.staleMs), 0, 1); }
  _entryOptions(base, now) {
    const out = [];
    const w = this.room.world;
    for (const d of base.doors || []) {
      if (!d || !w.deployables.has(d.uid) || !pieces.isDoorType(d.type)) continue;
      if (now - Number(d.observedAt || 0) > POLICY.beliefTtlMs) continue;
      if (!d.locked) out.push({ kind: 'door', uid: d.uid, type: d.type, x: d.x, y: d.y, z: d.z, c4: 0, open: true });
    }
    for (const p of base.parts || []) {
      if (!p || !w.builds.has(p.uid)) continue;
      if (now - Number(p.observedAt || 0) > POLICY.beliefTtlMs) continue;
      if (p.type !== 'wall' && p.type !== 'wall_window') continue;
      const c4 = pieces.buildC4Hits(Number(p.tier) || pieces.DEFAULT_TIER || 'wood');
      out.push({ kind: 'build', uid: p.uid, type: p.type, tier: p.tier, x: p.x, y: p.y, z: p.z, c4, open: false });
    }
    out.sort((a, b) => a.c4 - b.c4 || String(a.uid).localeCompare(String(b.uid)));
    if (!out.length) {
      const hasWalls = (base.parts || []).some((p) => p.type === 'wall' || p.type === 'wall_window' || p.type === 'wall_doorway');
      if (!hasWalls && (base.parts || []).some((p) => p.type === 'foundation_sq' || p.type === 'foundation_tri')) return [{ kind: 'open', uid: null, c4: 0, open: true }];
      return [];
    }
    return out;
  }
  _chooseEntry(base, now) { const opts = this._entryOptions(base, now); return opts.length ? opts[0] : null; }
  _lootContainer(base) {
    const list = (base.containers || []).filter((c) => (c.type === 'chest' || c.type === 'small_chest') && this.room.world.deployables.has(c.uid));
    if (!list.length) return null;
    list.sort((a, b) => (b.items || []).reduce((n, x) => n + (Number(x.count) || 0), 0) - (a.items || []).reduce((n, x) => n + (Number(x.count) || 0), 0));
    return list[0];
  }
  // After a breach the squad can look inside the base it just opened. Find a
  // real chest belonging to the target team inside the observed footprint;
  // this is only used during an already-launched raid, never for discovery.
  _findTargetChest(base, targetTeamId) {
    const out = [];
    for (const d of this.room.world.deployables.values()) {
      if (!d || (d.type !== 'chest' && d.type !== 'small_chest') || !d.data) continue;
      if (this._teamOfOwner(d.owner) !== targetTeamId) continue;
      if (Math.hypot(Number(d.data.x) - base.x, Number(d.data.z) - base.z) > Math.max(12, Number(base.radius || 3) + 6)) continue;
      let n = 0; if (d.state && Array.isArray(d.state.items)) for (const s of d.state.items) if (s) n += Number(s.count) || 0;
      out.push({ uid: d.uid, count: n });
    }
    out.sort((a, b) => b.count - a.count || String(a.uid).localeCompare(String(b.uid)));
    return out.length ? out[0].uid : null;
  }
  _raidSquadSize(group) { return Math.min(2, Math.max(1, this.members(group.teamId).length)); }
  _packageFor(group, base, entry, squadSize) {
    const n = Math.max(1, Math.min(2, squadSize || this._raidSquadSize(group)));
    const c4 = entry && entry.c4 > 0 ? entry.c4 : 0;
    const items = [{ itemId: 'uzi', count: n }, { itemId: '9mm_bullets', count: n * RAIDER_AMMO }];
    if (c4 > 0) items.push({ itemId: 'c4', count: c4 });
    return { raiders: n, c4, entry, items };
  }
  _evaluateRaid(group, belief, base, now, acceptedRiskOverride) {
    const members = this.members(group.teamId);
    if (!members.length) return { ok: false, reason: 'no_living_members' };
    const entry = this._chooseEntry(base, now);
    const loot = this._lootContainer(base);
    const fresh = this._baseFreshness(base, now);
    const age = now - Number(base.observedAt || 0);
    const effConfidence = clamp(Number(base.confidence || 0) * (0.55 + 0.45 * fresh), 0, 1);
    const strength = base.strength || { defenders: 0, armed: 0, walls: 0, lockedDoors: 0 };
    const armedMembers = members.filter((r) => this._rangedLoadout(r)).length;
    const ourStrength = members.length + armedMembers * 0.7;
    const threat = (Number(strength.defenders) || 0) * 0.5 + (Number(strength.armed) || 0) * 0.45 + (Number(strength.lockedDoors) || 0) * 0.05 + (Number(strength.walls) || 0) * 0.012;
    const risk = round(clamp((threat * group.character.caution + 0.15) / (ourStrength + 0.5), 0, 2), 3);
    const threshold = acceptedRiskOverride !== undefined && finite(acceptedRiskOverride) ? clamp(Number(acceptedRiskOverride), 0.05, 1.5) : round(clamp(0.34 + group.character.aggression * 0.46, 0.2, 0.9), 3);
    let lootValue = 0;
    for (const it of base.loot || []) lootValue += (Number(it.count) || 0) * ({ high_quality_metal: 4, metal: 1.2, rifle: 14, uzi: 14, c4: 12, gunpowder: 0.25, berries: 0.2, bandage: 1 }[it.itemId] || 0.6);
    const parts = (base.parts || []).length, containers = (base.containers || []).length;
    const fallbackValue = 0.4 + parts * 0.03 + containers * 0.4 + ((base.parts || []).some((p) => p.type === 'foundation_sq' || p.type === 'foundation_tri') ? 0.4 : 0) + ((base.doors || []).length ? 0.2 : 0);
    const value = round(lootValue > 0 ? lootValue : fallbackValue, 3);
    const expectedValue = round(value * effConfidence * (1 - Math.min(1, risk)), 3);
    const minValue = round(0.2 + group.character.caution * 0.22, 3);
    const reasons = [];
    if (!entry) reasons.push('no_known_entry');
    if (risk > threshold) reasons.push('risk_above_threshold');
    if (expectedValue < minValue) reasons.push('expected_value_too_low');
    if (age > POLICY.staleMs) reasons.push('belief_stale');
    if (effConfidence < POLICY.minConfidence) reasons.push('belief_confidence_low');
    const ok = reasons.length === 0;
    return { ok, reasons, targetTeamId: belief.teamId, baseId: base.id, risk, threshold, acceptedRisk: threshold, confidence: round(effConfidence, 3),
      effectiveConfidence: round(effConfidence, 3), value, expectedValue, minValue, entry, lootUid: loot ? loot.uid : null,
      loot: (base.loot || []).slice(0, 24), strength: { ...strength }, members: members.length, package: entry ? this._packageFor(group, base, entry, this._raidSquadSize(group)) : null };
  }
  _recordDecision(group, decision, now) {
    const sig = decision.kind + '|' + (decision.targetTeamId || '') + '|' + (decision.reason || '');
    const prev = group.lastDecision;
    decision.at = now;
    group.lastDecision = decision;
    if (!prev || prev.sig !== sig) {
      decision.sig = sig;
      group.stats.decisions++;
      this.stats.decisions++;
      this._note(group, 'decision', { decision: clone({ ...decision, sig: undefined }) });
    }
  }
  _maybeDecide(group, now) {
    if (!group.enabled || !group.auto) return;
    if (now < (group.nextDecisionAt || 0)) return;
    if (group.alert) {
      this._recordDecision(group, { kind: 'security', targetTeamId: group.alert.threatTeamId || null, reason: group.alert.reason || 'alert', threatId: group.alert.threatId || null }, now);
      group.nextDecisionAt = now + 500; return;
    }
    const active = this._activeIntent(group);
    if (active) {
      // Team armament is the higher-priority goal: once the ledger becomes
      // actionable again after a stall (stock delivered / production resumed),
      // an automatic scout trip or raid preparation steps aside so the team
      // arms first. Operator-ordered scouting and any live raid/security
      // intent keep their priority.
      const armState = group.armament;
      const canPreempt = (active.kind === 'prepare' || (active.kind === 'scout' && active.auto === true)) &&
        !!armState && !armState.complete && !armState.stalled && this.armament.baseStatus(group).ok;
      if (!canPreempt) { group.nextDecisionAt = now + 500; return; }
      if (active.kind === 'scout') this._cancelTrip(group, 'team_armament_priority');
      this._endIntent(group, active, 'cancelled', { reason: 'team_armament_priority' });
    }
    group.nextDecisionAt = now + POLICY.decisionMs;
    const members = this.members(group.teamId); if (!members.length) return;
    // Coarse, owner-authorized direction to the closest enemy base. It is
    // refreshed on every decision and only names a compass sector; exact
    // coordinates still have to come from a real member's LOS belief.
    const direction = this._closestEnemyBaseHint(group, now);
    // Growth comes before adventure: a newly formed group with no known own
    // base chest is not ready to spend its people on distant raiding. It
    // records this preference (security/growth/construction/raid are all
    // explicit decision kinds) and waits for its operator-assigned base.
    if (!group.base || !group.base.chestUid) {
      this._recordDecision(group, { kind: 'growth', targetTeamId: null, reason: 'need_home_base' }, now);
      group.nextDecisionAt = now + 5000;
      return;
    }
    // Armament is the group's next goal once its base is really down: own
    // chest + furnace, and a completed construction site when the base came
    // from one (sandbox/registered bases only need the real chest+furnace
    // pair). Until every living member carries a real gun and matching
    // ammunition, scouting/raiding waits. If the armament ledger has stalled
    // with no progress, the group may still scout or prepare while the ledger
    // keeps retrying in the background.
    const baseState = this.armament.baseStatus(group);
    if (!baseState.ok) {
      this._recordDecision(group, { kind: 'growth', targetTeamId: null, reason: baseState.reason || 'base_not_complete' }, now);
      group.nextDecisionAt = now + 1000;
      return;
    }
    const arm = this.armament.ensureGroup(group, now);
    if (!arm.complete && !arm.stalled) {
      this._recordDecision(group, { kind: 'armament', targetTeamId: null, reason: 'team_armament', armed: arm.armed || 0, total: arm.total || members.length }, now);
      this._setIntent(group, { kind: 'armament', reason: 'team_armament', armed: arm.armed || 0, total: arm.total || members.length });
      return;
    }
    const candidates = [];
    let staleTeam = null, staleBest = -Infinity;
    for (const belief of Object.values(group.beliefs)) {
      if (!belief || belief.teamId === group.teamId) continue;
      const fresh = (belief.bases || []).filter((b) => now - Number(b.observedAt || 0) <= POLICY.beliefTtlMs);
      if (!fresh.length) continue;
      const newest = fresh.reduce((m, b) => Math.max(m, Number(b.observedAt) || 0), 0);
      const age = now - newest;
      const conf = fresh.reduce((m, b) => Math.max(m, Number(b.confidence) || 0), 0);
      if (age > POLICY.staleMs || conf < POLICY.minConfidence) { const score = (age / 1000) + (1 - conf) * 100 + fresh.length; if (score > staleBest) { staleBest = score; staleTeam = belief.teamId; } continue; }
      candidates.push(belief);
    }
    if (!candidates.length) {
      if (staleTeam) {
        this._recordDecision(group, { kind: 'scout', targetTeamId: staleTeam, reason: 'refresh_stale_belief' }, now);
        this._setIntent(group, { kind: 'scout', targetTeamId: staleTeam, tripsRemaining: 2, auto: true, reason: 'refresh_stale_belief' });
      } else {
        this._recordDecision(group, { kind: 'scout', targetTeamId: null, reason: 'no_enemy_intelligence',
          ...(direction ? { directionTarget: direction.targetTeamId, direction: direction.compass, directionBearing: direction.bearing } : {}) }, now);
        this._setIntent(group, { kind: 'scout', targetTeamId: null, tripsRemaining: POLICY.scoutTrips, auto: true, reason: 'no_enemy_intelligence',
          ...(direction ? { hintTeamId: direction.targetTeamId, hintCompass: direction.compass } : {}) });
      }
      return;
    }
    let best = null;
    for (const belief of candidates) {
      for (const base of belief.bases) {
        if (now - Number(base.observedAt || 0) > POLICY.beliefTtlMs) continue;
        if (now < Number(belief.raidCooldownUntil || 0)) continue;
        const ev = this._evaluateRaid(group, belief, base, now);
        if (!best || ev.expectedValue > best.evaluation.expectedValue || (ev.expectedValue === best.evaluation.expectedValue && ev.risk < best.evaluation.risk)) best = { belief, base, evaluation: ev };
      }
    }
    if (best) {
      const ev = best.evaluation;
      if (!ev.ok) {
        const reason = ev.reasons[0];
        this._recordDecision(group, { kind: 'wait', targetTeamId: best.belief.teamId, baseId: best.base.id, reason, risk: ev.risk, threshold: ev.threshold, expectedValue: ev.expectedValue, confidence: ev.confidence }, now);
        return;
      }
      const activeNow = this._activeIntent(group);
      if (activeNow) return;
      const base = best.base;
      this._syncOwnBase(group, now);
      if (!group.base || !group.base.chestUid) this._recordDecision(group, { kind: 'wait', targetTeamId: best.belief.teamId, reason: 'no_own_base_chest' }, now);
      else if (!group.base.furnaceUid && ev.package && ev.package.c4 > 0) this._recordDecision(group, { kind: 'wait', targetTeamId: best.belief.teamId, reason: 'no_own_furnace_for_breach_package' }, now);
      else {
        const armory = this._ensureArmory(group, group.base, ev.package, now);
        if (!armory.ok) this._recordDecision(group, { kind: 'wait', targetTeamId: best.belief.teamId, reason: armory.reason || 'armory_unavailable' }, now);
        else if (!armory.ready) {
          this._recordDecision(group, { kind: 'prepare', targetTeamId: best.belief.teamId, baseId: base.id, reason: 'raid_package_not_ready', risk: ev.risk, acceptedRisk: ev.threshold, expectedValue: ev.expectedValue, missing: (armory.readiness && armory.readiness.missing) || ev.package.items }, now);
          this._setIntent(group, { kind: 'prepare', targetTeamId: best.belief.teamId, baseId: base.id, acceptedRisk: ev.threshold, reason: 'raid_package_not_ready', expiresAt: now + POLICY.prepareTimeoutMs });
          this._note(group, 'raid_postponed', { targetTeamId: best.belief.teamId, missing: armory.readiness && armory.readiness.missing, acceptedRisk: ev.threshold });
        } else {
          const launched = this._launchRaid(group, best.belief, base, ev, now);
          if (!launched.ok) this._recordDecision(group, { kind: 'wait', targetTeamId: best.belief.teamId, reason: launched.reason || 'launch_failed' }, now);
        }
      }
      return;
    }
    this._recordDecision(group, { kind: 'wait', targetTeamId: Object.keys(group.beliefs)[0] || null, reason: 'no_viable_target' }, now);
  }

  // ---- scouting --------------------------------------------------------------
  _cancelTrip(group, reason) {
    const trip = this.trips.get(group.teamId); if (!trip) return false;
    const task = this.room.botTask(trip.botId);
    if (task && task.id === trip.runId && (task.status === 'running' || task.status === 'interrupted')) this.room.botCancelTask(trip.botId, reason);
    this.trips.delete(group.teamId);
    return true;
  }
  // Turn the coarse direction hint into a real walking goal. We sweep rings
  // outward; within each 45-degree sector we try five rays (centre, +/-11.25,
  // +/-22.5 degrees), so any true bearing in the sector is covered exactly by
  // a ray. Ring 200 is first because it reaches a base ~220 m away, and the
  // sweep moves outward for bases farther than that. Only the sector and ring
  // schedule are used here; the enemy base coordinates never leave
  // _closestEnemyBaseHint.
  _hintScoutGoal(group, rec, intent, now) {
    const hint = this._closestEnemyBaseHint(group, now);
    if (!hint) return null;
    const home = group.home && finite(group.home.x) && finite(group.home.z) ? { x: Number(group.home.x), z: Number(group.home.z) } : { x: rec.player.x, z: rec.player.z };
    const rings = POLICY.hintRings, offsets = POLICY.hintRayOffsets;
    const total = rings.length * offsets.length;
    const start = Math.max(0, Math.floor(Number(group.hintTrips) || 0));
    let found = null;
    for (let step = 0; step < total; step++) {
      const idx = start + step;
      const ring = rings[Math.floor(idx / offsets.length) % rings.length];
      const offset = offsets[idx % offsets.length];
      const angle = (hint.bearing + offset) * Math.PI / 180;
      const gx = home.x + Math.sin(angle) * ring, gz = home.z - Math.cos(angle) * ring;
      if (Math.abs(gx) > 4150 || Math.abs(gz) > 4150) continue;
      let hgt = NaN; try { hgt = Number(terrain.sampleTerrain(gx, gz)); } catch (e) { hgt = NaN; }
      if (!finite(hgt) || hgt <= 0.25) continue;
      let pick = null;
      try { pick = this.runtime.activities.chooseApproach(rec, gx, gz, [gx, hgt, gz], 10, 0.6, undefined, {}); } catch (e) { pick = null; }
      if (!pick || !pick.ok) continue;
      group.hintTrips = idx + 1;
      found = { x: pick.goal.x, z: pick.goal.z, targetTeamId: hint.targetTeamId, kind: 'hint',
        hint: { targetTeamId: hint.targetTeamId, compass: hint.compass, bearing: hint.bearing, rayOffset: offset, ring },
        cell: 'hint:' + Math.round(gx) + ',' + Math.round(gz) };
      break;
    }
    if (!found) group.hintTrips = start + total;
    return found;
  }
  _scoutGoal(group, rec, intent, now) {
    const targetTeamId = intent && intent.targetTeamId;
    const seq = this.nextScoutSeq++;
    if (targetTeamId) {
      const belief = group.beliefs[targetTeamId];
      const bases = belief && Array.isArray(belief.bases) ? belief.bases.slice().sort((a, b) => Number(b.observedAt || 0) - Number(a.observedAt || 0)) : [];
      for (const base of bases.slice(0, 3)) {
        if (now - Number(base.observedAt || 0) > POLICY.beliefTtlMs) continue;
        // Walk to a reachable ground point on a different side of the base
        // each trip. One exterior wall does not reveal the doorway/other
        // walls; rotating the observation ring builds up real evidence from
        // multiple angles over several scouting trips.
        const ring = clamp(Number(base.radius) + 8, 10, 18);
        for (let attempt = 0; attempt < 8; attempt++) {
          const angle = ((seq + attempt) % 8) * (Math.PI / 4);
          const x = Number(base.x) + Math.cos(angle) * ring, z = Number(base.z) + Math.sin(angle) * ring;
          if (Math.abs(x) > 9000 || Math.abs(z) > 9000) continue;
          let hgt = NaN; try { hgt = Number(terrain.sampleTerrain(x, z)); } catch (e) { hgt = NaN; }
          if (!finite(hgt) || hgt <= 0.25) continue;
          const pick = this.runtime.activities.chooseApproach(rec, x, z, [x, hgt, z], 10, 0.6, undefined, {});
          if (pick && pick.ok) return { x: pick.goal.x, z: pick.goal.z, targetTeamId, baseId: base.id, kind: 'base' };
        }
      }
    }
    if (!targetTeamId) {
      const hinted = this._hintScoutGoal(group, rec, intent, now);
      if (hinted) return hinted;
    }
    const centre = group.home || { x: rec.player.x, z: rec.player.z };
    const radii = [55, 90, 140, 200];
    for (let attempt = 0; attempt < 24; attempt++) {
      const h = hashText(group.teamId + '|scout|' + seq + '|' + attempt);
      const a = h * Math.PI * 2, r = radii[(seq + attempt) % radii.length];
      const x = centre.x + Math.cos(a) * r, z = centre.z + Math.sin(a) * r;
      if (Math.abs(x) > 9000 || Math.abs(z) > 9000) continue;
      let hgt = NaN; try { hgt = Number(terrain.sampleTerrain(x, z)); } catch (e) { hgt = NaN; }
      if (!finite(hgt) || hgt <= 0.25) continue;
      const pick = this.runtime.activities.chooseApproach(rec, x, z, [x, hgt, z], 10, 0.6, undefined, {});
      if (pick && pick.ok) return { x: pick.goal.x, z: pick.goal.z, targetTeamId: targetTeamId || null, kind: 'explore', cell: 'scout-ring:' + Math.round(x) + ',' + Math.round(z) };
    }
    return null;
  }
  _startScoutTrip(group, intent, now) {
    if (this.trips.has(group.teamId)) return false;
    if (now < (group.nextScoutAt || 0)) return false;
    if (!this.runtime.activities || !this.runtime.activities.enabled) return false;
    const blockedSquad = this._raidSquadIds(group);
    // worker.isActive() deliberately ignores a running low-priority idle
    // "return home" run (it is pre-emptible); starting the scout run cancels
    // that fallback and real work wins. Only genuinely busy (non-priority or
    // interrupted) workers are excluded.
    const candidates = this.members(group.teamId).filter((rec) => !blockedSquad.has(rec.id) && rec.player.health > 0 && rec.player.alive !== false && !this.runtime.worker.isActive(rec.id) && !this.runtime.actions.isBusy(rec.id) && !this.runtime.defense.isEngaged(rec.id));
    if (!candidates.length) return false;
    candidates.sort((a, b) => Math.hypot(a.player.x - (group.home ? group.home.x : a.player.x), a.player.z - (group.home ? group.home.z : a.player.z)) - Math.hypot(b.player.x - (group.home ? group.home.x : b.player.x), b.player.z - (group.home ? group.home.z : b.player.z)));
    const rec = candidates[0];
    const goal = this._scoutGoal(group, rec, intent, now);
    if (!goal) { group.nextScoutAt = now + 2000; return false; }
    const auto = !!(intent && intent.auto);
    const goalLabel = goal.kind === 'base' ? goal.targetTeamId + ' base' : (goal.kind === 'hint' ? 'toward ' + goal.hint.compass + ' (enemy base direction)' : 'unknown ground');
    const res = this.room.botRunScript(rec.id, { name: 'scout ' + (intent.targetTeamId || (goal.hint ? 'toward ' + goal.hint.compass : 'area')), speed: 2.8, steps: [{ type: 'goto', x: goal.x, z: goal.z, label: 'Scout ' + goalLabel }] });
    if (!res || !res.ok) { group.nextScoutAt = now + 2000; this._note(group, 'scout_start_failed', { botId: rec.id, reason: res && res.reason || 'run_failed' }); return false; }
    // Automatic scouts press on when spotted: being seen does not cancel the
    // trip (detection is still recorded). Operator-ordered scouts keep the
    // older abort-on-detection behaviour.
    this.trips.set(group.teamId, { botId: rec.id, runId: res.runId, goal, hint: goal.hint || null, targetTeamId: intent.targetTeamId || goal.targetTeamId || null, startedAt: now, detected: false, detectedBy: null, detectedNoted: false, pressOn: auto });
    group.stats.scouts++; this.stats.scoutTrips++;
    this._note(group, 'scout_started', { botId: rec.id, targetTeamId: intent.targetTeamId || null, auto, pressOn: auto, goal: { x: round(goal.x), z: round(goal.z), kind: goal.kind, ...(goal.hint ? { hint: goal.hint } : {}) } });
    return true;
  }
  _tickTrip(group, intent, now) {
    const trip = this.trips.get(group.teamId); if (!trip) return false;
    const task = this.room.botTask(trip.botId);
    const active = task && task.id === trip.runId && (task.status === 'running' || task.status === 'interrupted');
    if (active && now - trip.startedAt <= POLICY.scoutTimeoutMs) {
      if (trip.detected && !trip.detectedNoted) {
        trip.detectedNoted = true;
        group.stats.detections++; this.stats.detections++;
        this._note(group, 'scout_detected', { botId: trip.botId, targetTeamId: trip.targetTeamId || null, detectedBy: trip.detectedBy || null, pressOn: !!trip.pressOn, hint: trip.hint || null });
        if (!trip.pressOn) {
          this.room.botCancelTask(trip.botId, 'scout_detected');
          this.trips.delete(group.teamId);
          if (intent && intent.status === 'active') this._endIntent(group, intent, 'failed', { reason: 'scout_detected', detectedBy: trip.detectedBy || null });
          group.nextScoutAt = now + 5000;
        }
      }
      return true;
    }
    this.trips.delete(group.teamId);
    const done = task && task.id === trip.runId && task.status === 'done';
    const reason = done ? null : ((task && task.reason) || (active ? 'scout_timeout' : 'scout_lost'));
    if (active) this.room.botCancelTask(trip.botId, 'scout_timeout');
    if (done) this._note(group, 'scout_done', { botId: trip.botId, targetTeamId: trip.targetTeamId || null, goalKind: trip.goal.kind });
    else {
      group.stats.scoutFails++;
      this.stats.scoutFailures++;
      this._note(group, 'scout_failed', { botId: trip.botId, targetTeamId: trip.targetTeamId || null, reason });
      group.nextScoutAt = now + 2000;
    }
    if (intent && intent.status === 'active') {
      intent.tripsRemaining = Math.max(0, (Number(intent.tripsRemaining) || 0) - 1);
      if (done && trip.targetTeamId) {
        const b = group.beliefs[trip.targetTeamId];
        const best = b && b.bases ? Math.max(0, ...b.bases.map((x) => Number(x.confidence) || 0)) : 0;
        if (best >= 0.72) intent.tripsRemaining = 0;
      }
      if (intent.tripsRemaining <= 0) this._endIntent(group, intent, done || (intent.tripsRemaining <= 0) ? 'done' : 'failed', { reason: done ? 'scout_complete' : 'scout_failed' });
    }
    return true;
  }
  _tickIntent(group, now) {
    const intent = this._activeIntent(group);
    if (!intent) return;
    if (intent.kind === 'armament') {
      const arm = group.armament;
      if (!arm || arm.complete) {
        this._endIntent(group, intent, 'done', { reason: 'team_armed', armed: arm ? arm.armed || 0 : 0, total: arm ? arm.total || 0 : 0 });
        group.nextDecisionAt = 0;
        return;
      }
      if (arm.stalled) {
        this._endIntent(group, intent, 'stalled', { reason: arm.stallReason || 'no_progress', armed: arm.armed || 0, total: arm.total || 0 });
        group.nextDecisionAt = 0;
        return;
      }
      return;
    }
    if (intent.kind === 'scout') {
      if (intent.auto) {
        const fresh = Object.values(group.beliefs).filter((b) => (b.bases || []).some((x) => now - Number(x.observedAt || 0) <= POLICY.staleMs));
        const known = fresh.filter((b) => (b.bases || []).some((x) => now - Number(x.observedAt || 0) <= POLICY.staleMs && Number(x.confidence) >= POLICY.minConfidence));
        if (known.length) {
          this._cancelTrip(group, 'intel_found');
          this._endIntent(group, intent, 'done', { reason: 'intel_found', teams: known.map((b) => b.teamId) });
          group.nextDecisionAt = 0;
          return;
        }
        if (!intent.targetTeamId) {
          if (fresh.length) {
            // Partial contact: the outbound sweep has seen a base but not
            // enough of it to plan with. Stop walking past/through it and let
            // the next decision queue a close observation orbit instead.
            this._cancelTrip(group, 'intel_partial');
            this._endIntent(group, intent, 'done', { reason: 'intel_partial', teams: fresh.map((b) => b.teamId) });
            group.nextDecisionAt = 0;
            return;
          }
        }
      }
      if (this._tickTrip(group, intent, now)) return;
      if (intent.status !== 'active') return;
      if (intent.tripsRemaining <= 0) { this._endIntent(group, intent, 'done', { reason: 'scout_complete' }); return; }
      this._startScoutTrip(group, intent, now);
      return;
    }
    if (intent.kind === 'security') {
      if (!group.alert) this._endIntent(group, intent, 'done', { reason: 'threat_clear' });
      return;
    }
    if (intent.kind === 'prepare') {
      if (now > (intent.expiresAt || 0)) { this._endIntent(group, intent, 'failed', { reason: 'prepare_timeout' }); group.nextDecisionAt = now + 3000; return; }
      if (intent.lastCheckAt && now - intent.lastCheckAt < 750) return;
      intent.lastCheckAt = now;
      const belief = group.beliefs[intent.targetTeamId]; const base = belief && belief.bases.find((b) => b.id === intent.baseId) || (belief && belief.bases.slice().sort((a, b) => Number(b.observedAt || 0) - Number(a.observedAt || 0))[0]);
      if (!base) { this._endIntent(group, intent, 'failed', { reason: 'target_belief_lost' }); return; }
      const ev = this._evaluateRaid(group, belief, base, now, intent.acceptedRisk);
      if (!ev.entry) { this._endIntent(group, intent, 'failed', { reason: 'no_known_entry' }); return; }
      this._syncOwnBase(group, now);
      if (!group.base || !group.base.chestUid) return;
      const pkg = this._packageFor(group, base, ev.entry, this._raidSquadSize(group));
      const armory = this._ensureArmory(group, group.base, pkg, now);
      if (!armory.ok) return;
      if (!armory.ready) return;
      if (!ev.ok) {
        // Readiness no longer justifies the raid (e.g. a new defender was seen).
        this._endIntent(group, intent, 'cancelled', { reason: ev.reasons[0] || 'risk_changed' });
        this._recordDecision(group, { kind: 'wait', targetTeamId: intent.targetTeamId, reason: ev.reasons[0] || 'risk_changed' }, now);
        return;
      }
      const launched = this._launchRaid(group, belief, base, ev, now);
      if (!launched.ok) this._note(group, 'raid_launch_postponed', { targetTeamId: intent.targetTeamId, reason: launched.reason || 'launch_failed' });
      return;
    }
    if (intent.kind === 'raid') {
      // A raid intent without a live mission (e.g. a restore race) is closed by
      // the supervisor; anything else waits for it.
    }
  }

  // ---- raids (existing MissionController under an adaptive supervisor) --------
  _raidSquadIds(group) {
    const set = new Set();
    if (!group) return set;
    for (const [id, ctx] of this.raids) { if (ctx.teamId !== group.teamId) continue; const m = this.runtime.missions && this.runtime.missions.get(id); if (m && m.status === 'active') for (const s of m.squad) set.add(s.botId); }
    return set;
  }
  _launchRaid(group, belief, base, ev, now) {
    if (!belief || !base || !ev || !ev.ok || !ev.entry) return { ok: false, reason: 'invalid_raid_plan' };
    const members = this.members(group.teamId);
    if (!members.length) return { ok: false, reason: 'no_living_members' };
    const squad = members.slice(0, Math.min(2, members.length));
    for (const rec of squad) {
      if (this.runtime.worker.isActive(rec.id) || this.runtime.actions.isBusy(rec.id)) return { ok: false, reason: 'squad_busy' };
      if (this.runtime.defense.isEngaged(rec.id)) return { ok: false, reason: 'squad_engaged' };
    }
    this._syncOwnBase(group, now);
    if (!group.base || !group.base.chestUid) return { ok: false, reason: 'no_own_base_chest' };
    const loot = this._lootContainer(base);
    const pkg = this._packageFor(group, base, ev.entry, squad.length);
    const armory = this._ensureArmory(group, group.base, pkg, now);
    if (!armory.ok) return { ok: false, reason: armory.reason || 'armory_unavailable' };
    if (!armory.ready) return { ok: false, reason: 'raid_package_not_ready', missing: armory.readiness && armory.readiness.missing };
    if (this.runtime.missions && this.runtime.missions.list().some((m) => m.status === 'active' && m.teamId === group.teamId)) return { ok: false, reason: 'raid_already_active' };
    const breacherId = (squad[1] || squad[0]).id;
    const home = group.home || { x: group.base.x, z: group.base.z };
    const stagingSlots = {}, returnSlots = {}, travelSlots = {};
    const toChest = Math.hypot(group.base.x - home.x, group.base.z - home.z) || 1;
    for (let i = 0; i < squad.length; i++) {
      const rec = squad[i], p = rec.player;
      let stx = p.x, stz = p.z;
      const stage = this.runtime.activities && this.runtime.activities.chooseApproach(rec, group.base.x, group.base.z, [group.base.x, group.base.y + 1, group.base.z], 10, 2.2, undefined, {});
      if (stage && stage.ok) { stx = stage.goal.x; stz = stage.goal.z; }
      stagingSlots[rec.id] = { x: stx, z: stz };
      returnSlots[rec.id] = { x: stx, z: stz };
      const ring = Math.max(5.5, Number(base.radius || 3) + 2.5 + i * 1.2);
      let tx = null, tz = null;
      const pick = this.runtime.activities && this.runtime.activities.chooseApproach(rec, base.x, base.z, [base.x, base.y + 1, base.z], 30, ring, undefined, {});
      if (pick && pick.ok) { tx = pick.goal.x; tz = pick.goal.z; }
      else { const dx = home.x - base.x, dz = home.z - base.z, len = Math.hypot(dx, dz) || 1; tx = base.x + dx / len * ring; tz = base.z + dz / len * ring; }
      travelSlots[rec.id] = { x: tx, z: tz };
    }
    const defenderIds = [...new Set(Object.values(base.defenders || {}).filter((d) => now - Number(d.observedAt || 0) <= POLICY.defenderFreshMs && d.health > 0).map((d) => d.id).filter((id) => { const q = this.room.world.players.get(id); return q && q.alive !== false && Number(q.health) > 0; }))];
    const lootItems = loot ? (loot.items || []).filter((it) => it && it.count > 0).map((it) => ({ itemId: it.itemId, count: it.count })) : [];
    const strikePackage = pkg.items.map((it) => ({ ...it }));
    const squadDefs = squad.map((rec) => {
      const isBreacher = rec.id === breacherId && pkg.c4 > 0;
      return { botId: rec.id, name: rec.player.name, role: rec.id === squad[0].id ? 'leader' : 'follower', weapon: 'uzi', ammo: RAIDER_AMMO, ammoId: '9mm_bullets', charges: isBreacher ? pkg.c4 : 0, aimErrorDeg: 7, reactionMs: 350, retreatHealth: 25 };
    });
    if (pkg.c4 > 0) { const b = squadDefs.find((s) => s.botId === breacherId); if (b) b.role = 'breacher'; }
    const raidId = 'strategy-raid-' + this.nextRaidSeq++;
    const def = {
      id: raidId, name: group.teamId + ' raid on ' + belief.teamId, campaign: 'Slice E adaptive raid', teamId: group.teamId, squadId: group.teamId,
      managerId: armory.manager.id, strikePackage, sourceChestUid: group.base.chestUid, squad: squadDefs, breacherId,
      stagingSlots, travelSlots, returnSlots, moveSpeed: 3.1,
      objective: { wallUid: ev.entry.c4 > 0 ? ev.entry.uid : null, chestUid: loot ? loot.uid : null, defenderIds, loot: lootItems },
      phaseTimeoutsMs: { equipping: 120000, staging: 120000, travel: 240000, breach: 180000, assault: 240000, loot: 120000, returning: 180000, depositing: 120000 },
    };
    let mission;
    try { mission = this.room.createMission(def); } catch (e) { return { ok: false, reason: 'mission_create_failed', message: String(e && e.message || e) }; }
    this.raids.set(mission.id, { teamId: group.teamId, targetTeamId: belief.teamId, baseId: base.id, acceptedRisk: ev.acceptedRisk, entry: ev.entry, startedAt: now, lastPhase: mission.phase, lastReplanAt: 0, riskCheckedAt: 0 });
    group.stats.raidsLaunched++; this.stats.raidsLaunched++;
    belief.relation = 'hostile'; belief.attackedByUs = (belief.attackedByUs || 0) + 1; belief.lastEncounterAt = now; belief.updatedAt = now;
    this._setIntent(group, { kind: 'raid', targetTeamId: belief.teamId, missionId: mission.id, baseId: base.id, acceptedRisk: ev.acceptedRisk, expectedValue: ev.expectedValue, risk: ev.risk, reason: 'strategy_accept' });
    this._recordDecision(group, { kind: 'raid', targetTeamId: belief.teamId, baseId: base.id, reason: 'accepted', risk: ev.risk, acceptedRisk: ev.acceptedRisk, expectedValue: ev.expectedValue, confidence: ev.confidence, entry: ev.entry.uid, task: 'raid_started' }, now);
    this._note(group, 'raid_launched', { raidId: mission.id, targetTeamId: belief.teamId, baseId: base.id, acceptedRisk: ev.acceptedRisk, expectedValue: ev.expectedValue, entry: ev.entry.uid || null, c4: ev.entry.c4, squad: squad.map((r) => r.id), package: strikePackage });
    return { ok: true, mission, raidId: mission.id, package: strikePackage, entry: ev.entry, acceptedRisk: ev.acceptedRisk, decision: ev };
  }
  _abortRaid(ctx, mission, group, reason, now, retreat = true) {
    if (!mission || mission.status !== 'active') return;
    ctx.lastAbortReason = reason;
    ctx.retreating = !!retreat;
    this.stats.aborts++;
    this._note(group, 'raid_replan', { raidId: mission.id, reason, action: 'abort' });
    mission._fail(reason, { by: 'strategy', at: now });
    if (retreat && this.room.tactics) for (const m of mission.squad) if (this.runtime.get(m.botId)) this.room.setSquadOrder(m.botId, 'retreat');
  }
  _tickRaids(now) {
    for (const [missionId, ctx] of [...this.raids]) {
      const mission = this.runtime.missions && this.runtime.missions.get(missionId);
      const group = this.groups.get(ctx.teamId);
      if (!mission || !group) { this.raids.delete(missionId); continue; }
      if (mission.status !== 'active') { this._finishRaid(mission, ctx, group, now); continue; }
      const belief = group.beliefs[ctx.targetTeamId];
      const base = belief && Array.isArray(belief.bases) ? belief.bases.find((b) => b.id === ctx.baseId) : null;
      if (!base) { this._abortRaid(ctx, mission, group, 'target_belief_lost', now); continue; }
      if (mission.phase !== ctx.lastPhase) {
        ctx.lastPhase = mission.phase;
        this._note(group, 'raid_phase', { raidId: missionId, phase: mission.phase, targetTeamId: ctx.targetTeamId });
        if (mission.phase === 'equipping' && mission.readiness && !mission.readiness.ready) { this._abortRaid(ctx, mission, group, 'package_missing', now, false); continue; }
      }
      // Refresh objective with current living defenders of the target team near
      // the observed base; this is supervisor bookkeeping, not bot targeting.
      if (['travel', 'breach', 'assault', 'loot'].includes(mission.phase)) {
        const near = [];
        for (const q of this.room.world.players.values()) {
          if (!q || q.alive === false || !(Number(q.health) > 0) || String(q.teamId || 'neutral') !== ctx.targetTeamId) continue;
          if (Math.hypot(Number(q.x) - base.x, Number(q.z) - base.z) > Math.max(14, Number(base.radius || 3) + 14)) continue;
          near.push(q.id);
        }
        mission.objective.defenderIds = near.sort();
        const curChest = mission.objective.chestUid ? this.room.world.deployables.get(mission.objective.chestUid) : null;
        if (!curChest || (curChest.type !== 'chest' && curChest.type !== 'small_chest')) {
          const uid = this._findTargetChest(base, ctx.targetTeamId);
          if (uid) { mission.objective.chestUid = uid; this._note(group, 'raid_target_found', { raidId: missionId, chestUid: uid }); }
        }
      }
      // Adaptive entry: re-evaluate from fresh perception at travel/breach.
      if (mission.phase === 'travel' || mission.phase === 'breach') {
        const entry = this._chooseEntry(base, now);
        if (mission.phase === 'travel') {
          if (!entry) { this._abortRaid(ctx, mission, group, 'no_available_entry', now); continue; }
          if (!ctx.entry || ctx.entry.uid !== entry.uid || ctx.entry.c4 !== entry.c4) {
            ctx.entry = entry; mission.objective.wallUid = entry.c4 > 0 ? entry.uid : null;
            this._note(group, 'raid_replan', { raidId: missionId, reason: 'entry_changed', action: entry.c4 > 0 ? 'breach_target' : 'open_entry', entry: entry.uid || null, c4: entry.c4 });
          }
        } else {
          const targetUid = mission.objective.wallUid;
          const targetStill = targetUid ? this.room.world.builds.has(targetUid) : false;
          if (targetUid && !targetStill) {
            // The breach target is gone: MissionController's own tick advances
            // breach -> assault. Do not abort merely because no other wall is visible.
            ctx.entry = null;
            continue;
          }
          if (!entry) { this._abortRaid(ctx, mission, group, 'no_available_entry', now); continue; }
          if (entry.c4 === 0) {
            const breacher = mission.squad.find((m) => m.botId === mission.breacherId);
            const task = breacher ? this.room.botTask(breacher.botId) : null;
            if (task && ['running', 'interrupted'].includes(task.status)) this.room.botCancelTask(breacher.botId, 'raid_replan_open_entry');
            ctx.entry = entry; mission.objective.wallUid = null;
            this._note(group, 'raid_replan', { raidId: missionId, reason: 'open_entry_available', action: 'assault', entry: entry.uid || null });
            try { mission._transition('assault', 'entry_open'); } catch (e) { /* supervisor will retry */ }
            continue;
          }
          if (!targetStill || entry.uid !== targetUid) {
            if (now - (ctx.lastReplanAt || 0) < 500) { /* avoid thrash within a beat */ }
            else {
              ctx.lastReplanAt = now; ctx.entry = entry; mission.objective.wallUid = entry.uid;
              const breacher = mission.squad.find((m) => m.botId === mission.breacherId);
              if (!breacher) { this._abortRaid(ctx, mission, group, 'no_breacher', now); continue; }
              const task = this.room.botTask(breacher.botId);
              if (task && ['running', 'interrupted'].includes(task.status)) this.room.botCancelTask(breacher.botId, 'raid_replan_breach');
              const ok = this.room.setSquadOrder(breacher.botId, 'breach', { targetKind: 'build', targetUid: entry.uid });
              if (!ok) { this._abortRaid(ctx, mission, group, 'replan_order_failed', now); continue; }
              mission._phaseInit = true; this.stats.replans++;
              this._note(group, 'raid_replan', { raidId: missionId, reason: targetStill ? 'cheaper_entry' : 'breach_target_gone', action: 'breach_target', entry: entry.uid, c4: entry.c4 });
            }
          }
        }
      }
      // Risk re-assessment: new defenders / changed strength may exceed the
      // accepted risk. Abort and pull survivors out instead of feeding them in.
      if (now - (ctx.riskCheckedAt || 0) >= 500) {
        ctx.riskCheckedAt = now;
        const ev = this._evaluateRaid(group, belief, base, now, ctx.acceptedRisk);
        ctx.lastRisk = ev.risk;
        if (ev.risk > ctx.acceptedRisk + 0.12 && mission.phase !== 'equipping' && now - ctx.startedAt > 1200) {
          this._abortRaid(ctx, mission, group, 'risk_exceeded', now, true);
          continue;
        }
      }
      // Assault movement: the existing mission only issues attack orders; it
      // does not walk the squad through the opening it just made. Reuse the
      // shared mover with a real goto stance inside the broken/open base so
      // defenders behind the front wall are actually encountered and loot is
      // reachable. Once fighting starts TacticalRuntime owns the bot and
      // pauses/resumes this worker run normally.
      if (mission.phase === 'assault' && !ctx.assaultMove) {
        const chest = mission.objective.chestUid ? this.room.world.deployables.get(mission.objective.chestUid) : null;
        const gx = chest ? Number(chest.data.x) : Number(base.x), gz = chest ? Number(chest.data.z) : Number(base.z);
        let started = 0;
        for (const m of mission.squad) {
          const rec = this.runtime.get(m.botId);
          if (!rec || rec.player.alive === false || !(rec.player.health > 0)) continue;
          if (this.runtime.worker.isActive(rec.id) || this.runtime.actions.isBusy(rec.id)) continue;
          const pick = this.runtime.activities.chooseApproach(rec, gx, gz, [gx, Number(base.y) + 1, gz], 7, 1.3, undefined, {});
          if (!pick || !pick.ok) continue;
          const res = this.room.botRunScript(rec.id, { name: 'Adaptive raid: enter base', speed: 3.1, steps: [{ type: 'goto', x: pick.goal.x, z: pick.goal.z, label: 'Enter opened base and clear defenders' }] });
          if (res && res.ok) started++;
        }
        ctx.assaultMove = true;
        if (started) this._note(group, 'raid_assault_entered', { raidId: missionId, started });
      }
      // Loot what is actually in the chest when the squad reaches it. The
      // believed list drives approach; the real container is authoritative.
      if (mission.phase === 'loot' && !mission._batch.started) {
        const chest = mission.objective.chestUid ? this.room.world.deployables.get(mission.objective.chestUid) : null;
        if (chest && (chest.type === 'chest' || chest.type === 'small_chest')) {
          const looter = mission.looterId ? this.runtime.get(mission.looterId) : this.runtime.get((mission._livingSquad()[0] || {}).botId);
          const near = looter && Math.hypot(looter.player.x - Number(chest.data.x), looter.player.z - Number(chest.data.z)) <= Math.max(16, Number(base.radius || 3) + 10);
          if (near && chest.state && Array.isArray(chest.state.items)) {
            const counts = new Map();
            for (const s of chest.state.items) if (s && s.id && s.count > 0) counts.set(s.id, (counts.get(s.id) || 0) + s.count);
            mission.objective.loot = [...counts.entries()].map(([itemId, count]) => ({ itemId, count })).slice(0, 24);
          }
        }
      }
    }
  }
  _finishRaid(mission, ctx, group, now) {
    this.raids.delete(mission.id);
    const ok = mission.status === 'complete';
    if (ok) { group.stats.raidsWon++; this.stats.raidsWon++; } else { group.stats.raidsFailed++; this.stats.raidsFailed++; }
    const belief = group.beliefs[ctx.targetTeamId];
    if (belief) {
      belief.relation = 'hostile'; belief.lastEncounterAt = now; belief.updatedAt = now;
      if (!ok) belief.raidCooldownUntil = Math.max(Number(belief.raidCooldownUntil) || 0, now + 30000);
    }
    const intent = this._activeIntent(group);
    if (intent && intent.kind === 'raid' && intent.missionId === mission.id) this._endIntent(group, intent, ok ? 'done' : 'failed', ok ? { reason: 'raid_complete' } : { reason: mission.failureReason || 'raid_failed' });
    if (this.room.tactics && !ctx.retreating) for (const m of mission.squad) if (this.runtime.get(m.botId)) this.room.setSquadOrder(m.botId, 'hold');
    group.lastRaid = { raidId: mission.id, targetTeamId: ctx.targetTeamId, ok, phase: mission.phase, failureReason: mission.failureReason || null, endedAt: now, stats: clone(mission.stats), history: clone(mission.history.slice(-8)) };
    this._note(group, ok ? 'raid_complete' : 'raid_failed', { raidId: mission.id, targetTeamId: ctx.targetTeamId, failureReason: mission.failureReason || null, loot: mission.objective && mission.objective.loot || null });
    group.nextDecisionAt = now + (ok ? 8000 : 12000);
  }

  // ---- explicit operator requests --------------------------------------------
  requestScout(teamId, targetTeamId, trips = POLICY.scoutTrips) {
    const group = this.ensureGroup(teamId); if (!group) return { ok: false, reason: 'bad_team', message: 'Usage: /strategy scout <teamId> [targetTeamId]. Team ids are 1-24 letters, digits, _ or -.' };
    if (!this.members(group.teamId, false).length) return { ok: false, reason: 'no_members', message: 'No bot belongs to team "' + group.teamId + '" yet. Use /team <botId> <teamId> first.' };
    const target = targetTeamId ? cleanTarget(targetTeamId) : null;
    if (targetTeamId && (!target || target === group.teamId)) return { ok: false, reason: 'bad_target', message: 'Target team must be a different 1-24 character team id.' };
    if (this.runtime.activities && !this.runtime.activities.enabled && !this.room.agents.navigation && typeof this.room.enableActivities === 'function') this.room.enableActivities();
    const active = this._activeIntent(group);
    const raidActive = active && active.kind === 'raid';
    if (raidActive) return { ok: false, reason: 'raid_active', message: 'Team ' + group.teamId + ' has an active raid; it cannot start scouting until the raid ends.' };
    this._cancelTrip(group, 'new_scout_order');
    const intent = this._setIntent(group, { kind: 'scout', targetTeamId: target, tripsRemaining: Math.max(1, Math.min(8, Math.floor(Number(trips) || POLICY.scoutTrips))), auto: false, reason: 'operator_order' });
    this._recordDecision(group, { kind: 'scout', targetTeamId: target, reason: 'operator_order' }, Number(this.clock()));
    return { ok: true, teamId: group.teamId, targetTeamId: target, intentId: intent.id, message: 'Scout order for team ' + group.teamId + (target ? ' (looking for team ' + target + ')' : ' (search the island)') + ': ' + intent.tripsRemaining + ' real trip(s) queued. Inspect with /strategy status ' + group.teamId + '.' };
  }
  requestRaid(teamId, targetTeamId, acceptedRisk) {
    const group = this.ensureGroup(teamId); if (!group) return { ok: false, reason: 'bad_team', message: 'Usage: /strategy raid <teamId> <targetTeamId> [acceptedRisk 0.05-1.5].' };
    const target = cleanTarget(targetTeamId);
    if (!target || target === group.teamId) return { ok: false, reason: 'bad_target', message: 'Usage: /strategy raid <teamId> <targetTeamId> [acceptedRisk 0.05-1.5].' };
    const belief = group.beliefs[target];
    const fresh = belief && Array.isArray(belief.bases) ? belief.bases.filter((b) => Number(this.clock()) - Number(b.observedAt || 0) <= POLICY.beliefTtlMs) : [];
    if (!fresh.length) return { ok: false, reason: 'no_belief', message: 'No fresh scouting belief about team "' + target + '" exists. Use /strategy scout ' + group.teamId + ' ' + target + ' first.' };
    const base = fresh.slice().sort((a, b) => Number(b.observedAt || 0) - Number(a.observedAt || 0))[0];
    const ev = this._evaluateRaid(group, belief, base, Number(this.clock()), acceptedRisk);
    if (!ev.ok) return { ok: false, reason: ev.reasons[0], message: 'Raid refused: ' + ev.reasons.join(', ') + ' (risk ' + ev.risk + ', threshold ' + ev.threshold + ', expected value ' + ev.expectedValue + ', value ' + ev.value + ', confidence ' + ev.confidence + ').', decision: ev };
    this._syncOwnBase(group, Number(this.clock()));
    if (!group.base || !group.base.chestUid) return { ok: false, reason: 'no_own_base_chest', message: 'Team ' + group.teamId + ' has no known base chest to equip from.', decision: ev };
    const armory = this._ensureArmory(group, group.base, ev.package, Number(this.clock()));
    if (!armory.ok) return { ok: false, reason: armory.reason || 'armory_unavailable', message: 'Raid postponed: ' + (armory.reason || 'armory unavailable') + '.', decision: ev };
    if (!armory.ready) {
      const active = this._activeIntent(group);
      if (!active || active.kind !== 'raid') this._setIntent(group, { kind: 'prepare', targetTeamId: target, baseId: base.id, acceptedRisk: ev.threshold, reason: 'operator_raid_order', expiresAt: Number(this.clock()) + POLICY.prepareTimeoutMs });
      this._recordDecision(group, { kind: 'prepare', targetTeamId: target, baseId: base.id, reason: 'raid_package_not_ready', acceptedRisk: ev.threshold, risk: ev.risk, expectedValue: ev.expectedValue, missing: armory.readiness && armory.readiness.missing }, Number(this.clock()));
      return { ok: true, queued: true, status: 'preparing', teamId: group.teamId, targetTeamId: target, armoryId: armory.manager.id, missing: armory.readiness && armory.readiness.missing, decision: ev,
        message: 'Raid requested for team ' + group.teamId + ' on ' + target + ': waiting for the real strike package in its base chest. Missing: ' + ((armory.readiness && armory.readiness.missing || []).map((m) => m.itemId + ' x' + m.missing).join(', ') || 'production').slice(0, 300) + '. Existing BaseManager bills will gather, smelt and craft it; inspect with /strategy status ' + group.teamId + '.' };
    }
    const launched = this._launchRaid(group, belief, base, ev, Number(this.clock()));
    if (!launched.ok) return { ok: false, reason: launched.reason, message: 'Raid could not start: ' + (launched.reason || 'unknown') + '.', decision: ev };
    return { ok: true, queued: false, status: 'launched', teamId: group.teamId, targetTeamId: target, missionId: launched.raidId, decision: ev,
      message: 'Raid launched for team ' + group.teamId + ' on ' + target + ' (mission ' + launched.raidId + '): risk ' + ev.risk + ' <= accepted ' + ev.acceptedRisk + ', expected value ' + ev.expectedValue + ', entry ' + (ev.entry.c4 > 0 ? ev.entry.uid + ' with ' + ev.entry.c4 + ' C4' : 'open door ' + (ev.entry.uid || 'opening')) + '. Existing mission phases will equip, travel, breach/assault, loot and return; /strategy status ' + group.teamId + ' follows it.' };
  }
  standDown(teamId) {
    const group = this.groups.get(String(teamId)); if (!group) return { ok: false, reason: 'unknown_group', message: 'No strategy group "' + teamId + '" exists.' };
    let cancelled = false;
    this._cancelTrip(group, 'standdown');
    for (const intent of group.intents) if (intent.status === 'active') {
      if (intent.kind === 'raid' && intent.missionId) {
        const m = this.runtime.missions && this.runtime.missions.get(intent.missionId);
        if (m && m.status === 'active') { const ctx = this.raids.get(m.id); if (ctx) this._abortRaid(ctx, m, group, 'operator_standdown', Number(this.clock()), true); else m._fail('operator_standdown'); }
      } else if (intent.kind !== 'raid') this._endIntent(group, intent, 'cancelled', { reason: 'operator_standdown' });
      cancelled = true;
    }
    group.alert = null;
    if (group.enabled || group.auto) this.enableGroup(group.teamId, false);
    this._note(group, 'standdown', {});
    return { ok: true, cancelled, teamId: group.teamId, message: 'Stood down team ' + group.teamId + ': trips/intents cancelled, alert cleared, strategy auto off.' };
  }
  forceDecision(teamId) {
    const group = this.groups.get(String(teamId)); if (!group) return { ok: false, reason: 'unknown_group', message: 'No strategy group "' + teamId + '" exists.' };
    group.nextDecisionAt = 0;
    this._maybeDecide(group, Number(this.clock()));
    return { ok: true, teamId: group.teamId, lastDecision: clone(group.lastDecision), message: 'Decision run for team ' + group.teamId + ': ' + (group.lastDecision ? group.lastDecision.kind + ' (' + (group.lastDecision.reason || '') + ')' : 'none') + '.' };
  }

  // ---- inspection ------------------------------------------------------------
  snapshotTeam(group, now = Number(this.clock())) {
    const active = this._activeIntent(group);
    const beliefs = Object.values(group.beliefs || {}).map((b) => ({
      teamId: b.teamId, relation: b.relation, attackedUs: b.attackedUs || 0, attackedByUs: b.attackedByUs || 0, lastEncounterAt: b.lastEncounterAt || 0,
      raidCooldownUntil: b.raidCooldownUntil || 0,
      bases: (b.bases || []).map((base) => ({
        id: base.id, x: base.x, z: base.z, confidence: base.confidence, ageMs: Math.max(0, now - Number(base.observedAt || 0)), observedAt: base.observedAt,
        parts: (base.parts || []).length, doors: (base.doors || []).length, lockedDoors: (base.doors || []).filter((d) => d.locked).length,
        containers: (base.containers || []).map((c) => ({ uid: c.uid, type: c.type, items: clone(c.items || []) })),
        defenders: Object.values(base.defenders || {}).filter((d) => now - Number(d.observedAt || 0) <= POLICY.defenderFreshMs).map((d) => ({ id: d.id, weapon: d.weapon || null, ageMs: Math.max(0, now - Number(d.observedAt || 0)) })),
        strength: clone(base.strength || {}), loot: clone(base.loot || []),
      })),
    }));
    const armory = this.runtime.baseManagers.get('strategy-armory-' + group.teamId);
    const raidCtx = active && active.kind === 'raid' ? this.raids.get(active.missionId) : null;
    const mission = active && active.kind === 'raid' && this.runtime.missions ? this.runtime.missions.get(active.missionId) : null;
    const trip = this.trips.get(group.teamId);
    const armament = this.armament.status(group, now);
    const tactics = this.runtime.tactics;
    const fighters = tactics ? [...tactics.fighters.values()].filter((f) => f.squadId === String(group.teamId)).map((f) => ({ botId: f.botId, weapon: f.weapon, order: f.order, status: f.status, pausedWorker: !!f.pausedWorker, shots: f.shots || 0, hits: f.hits || 0 })) : [];
    return clone({
      teamId: group.teamId, enabled: group.enabled, auto: group.auto, character: group.character, home: group.home, base: group.base,
      directionHint: this._closestEnemyBaseHint(group, now), hintTrips: Number(group.hintTrips) || 0,
      members: this.members(group.teamId).map((r) => ({ id: r.id, name: r.player.name, health: r.player.health, tool: r.player.tool, x: round(r.player.x), z: round(r.player.z) })),
      beliefs, activeIntent: active ? clone(active) : null, alert: clone(group.alert || null), lastDecision: clone(group.lastDecision || null),
      armory: armory ? { id: armory.id, ready: active && active.kind === 'raid' ? null : undefined, bills: [...armory.bills.values()].map((b) => ({ id: b.id, itemId: b.itemId, count: b.count, status: b.status, gap: b.gap || null })), sources: (armory.plan.sources || []).length + (armory.plan.treeSources || []).length, workers: armory.plan.workers.length } : null,
      army: null,
      armament,
      combat: { fighters, kills: group.stats.kills || 0, lootPickups: group.stats.lootPickups || 0, lootItems: group.stats.lootItems || 0, loot: this.loot.snapshotTeam(group.teamId, now) },
      raid: mission ? { missionId: mission.id, phase: mission.phase, status: mission.status, targetTeamId: active.targetTeamId, acceptedRisk: active.acceptedRisk, risk: raidCtx ? raidCtx.lastRisk : null, squad: mission.squad.map((s) => ({ botId: s.botId, alive: !!this.runtime.get(s.botId) && this.runtime.get(s.botId).player.alive !== false, weapon: s.weapon, charges: s.charges })) } : null,
      trip: trip ? { botId: trip.botId, targetTeamId: trip.targetTeamId || null, goal: trip.goal, hint: trip.hint || null, pressOn: !!trip.pressOn, detected: !!trip.detected } : null,
      lastRaid: group.lastRaid || null, stats: clone(group.stats), history: clone(group.history.slice(-12)),
    });
  }
  describe(teamId) {
    const id = String(teamId || '');
    const group = id ? this.groups.get(id) : null;
    if (!group) return null;
    const now = Number(this.clock());
    const s = this.snapshotTeam(group, now);
    const parts = [];
    parts.push('Strategy [' + s.teamId + ']: auto ' + (s.auto ? 'ON' : 'off') + ', ' + s.members.length + ' living member' + (s.members.length === 1 ? '' : 's') + ', character aggression ' + s.character.aggression + ' / caution ' + s.character.caution + ' / patience ' + s.character.patience + '.');
    parts.push('Home/base: ' + (s.base ? ('chest ' + (s.base.chestUid || 'none') + ', furnace ' + (s.base.furnaceUid || 'none') + ' at ' + round(s.base.x, 1) + ',' + round(s.base.z, 1) + ' (' + s.base.source + ')') : 'no known own chest yet') + '.');
    if (s.directionHint) parts.push('Enemy direction: closest base (team ' + s.directionHint.targetTeamId + ') is roughly ' + s.directionHint.compass + ' (coarse ' + s.directionHint.sectorDeg + ' degree sector; direction only, not coordinates).');
    if (s.activeIntent) parts.push('Intent: ' + s.activeIntent.kind + (s.activeIntent.targetTeamId ? ' -> ' + s.activeIntent.targetTeamId : '') + (s.activeIntent.tripsRemaining !== undefined ? ' (' + s.activeIntent.tripsRemaining + ' trip(s) left)' : '') + (s.activeIntent.reason ? ' [' + s.activeIntent.reason + ']' : '') + '.');
    else parts.push('Intent: none.');
    if (s.alert) parts.push('ALERT: ' + s.alert.reason + ' threat ' + (s.alert.threatId || 'unknown') + (s.alert.threatTeamId ? ' team ' + s.alert.threatTeamId : '') + ' for ' + Math.max(0, Math.round((s.alert.until - now) / 1000)) + 's more.');
    if (s.beliefs.length) {
      parts.push('Beliefs: ' + s.beliefs.map((b) => {
        const bases = b.bases.map((x) => '#' + x.id + ' at ' + round(x.x, 1) + ',' + round(x.z, 1) + ' conf ' + x.confidence + ' age ' + Math.round(x.ageMs / 1000) + 's parts ' + x.parts + ' doors ' + x.lockedDoors + '/' + x.doors + ' locked defenders ' + x.defenders.length + ' loot ' + (x.loot.map((l) => l.itemId + ' x' + l.count).join('+') || 'unknown')).join('; ');
        return b.teamId + ' [' + b.relation + ', attacked us ' + b.attackedUs + '] ' + (bases || 'no bases');
      }).join(' | ') + '.');
    } else parts.push('Beliefs: none — /strategy scout ' + s.teamId + ' starts real scouting.');
    if (s.lastDecision) parts.push('Last decision: ' + s.lastDecision.kind + (s.lastDecision.targetTeamId ? ' -> ' + s.lastDecision.targetTeamId : '') + ' [' + (s.lastDecision.reason || '') + ']' + (s.lastDecision.risk !== undefined ? ' risk ' + s.lastDecision.risk + '/' + s.lastDecision.acceptedRisk : '') + (s.lastDecision.expectedValue !== undefined ? ' expected ' + s.lastDecision.expectedValue : '') + '.');
    if (s.armory) parts.push('Armory: ' + s.armory.bills.filter((b) => b.status !== 'complete').length + ' open bill(s), ' + s.armory.sources + ' known source(s), ' + s.armory.bills.filter((b) => b.status === 'blocked').slice(0, 4).map((b) => b.itemId + ':' + (b.gap || 'blocked')).join(', ') + '.');
    if (s.raid) parts.push('Raid: ' + s.raid.missionId + ' phase ' + s.raid.phase + ' status ' + s.raid.status + (s.raid.risk !== null && s.raid.risk !== undefined ? ' risk ' + s.raid.risk + '/' + s.raid.acceptedRisk : '') + '.');
    if (s.trip) parts.push('Scouting: ' + s.trip.botId + ' to ' + round(s.trip.goal.x, 1) + ',' + round(s.trip.goal.z, 1) + (s.trip.targetTeamId ? ' for ' + s.trip.targetTeamId : '') + (s.trip.detected ? ' (DETECTED)' : '') + '.');
    if (s.armament) {
      const a = s.armament;
      let line = 'Armament: ' + a.armed + '/' + a.total + ' armed';
      if (a.complete) line += ' (complete)';
      else if (a.stalled) line += ' (stalled: ' + (a.stallReason || 'no_progress') + ')';
      else if (a.tracked) line += ' (in progress' + (a.ready ? ', stock ready' : ', producing') + ')';
      else line += ' (base not complete: ' + (a.baseReason || 'need_base_chest') + ')';
      if (a.members && a.members.length) line += ' [' + a.members.map((m) => m.botId + ':' + (m.armed ? m.weapon + '/' + m.ammo : (m.pending ? 'arming' : 'unarmed'))).join(', ') + ']';
      if (!a.complete && a.missing && a.missing.length) line += ' missing ' + a.missing.slice(0, 4).map((m) => m.itemId + ' x' + m.missing).join(', ');
      if (a.bills && a.bills.length) line += '; bills ' + a.bills.map((b) => b.itemId + 'x' + b.count + ':' + b.status + (b.gap ? '(' + b.gap + ')' : '')).join(', ');
      parts.push(line + '.');
    }
    if (s.combat && (s.combat.fighters.length || s.combat.kills || s.combat.lootPickups)) {
      parts.push('Combat: ' + s.combat.fighters.length + ' registered fighter(s), ' + s.combat.kills + ' kill(s), ' + s.combat.lootPickups + ' loot stack(s) / ' + s.combat.lootItems + ' item(s) looted' + (s.combat.fighters.length ? ' [' + s.combat.fighters.map((f) => f.botId + ':' + f.weapon + '/' + f.order + '/' + f.status).join(', ') + ']' : '') + '.');
    }
    return { text: parts.join(' '), snapshot: s };
  }
  status() {
    return [...this.groups.values()].map((g) => this.snapshotTeam(g));
  }
}

module.exports = { StrategyRuntime, STRATEGY_POLICY: POLICY, characterFor };
