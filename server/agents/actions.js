'use strict';
// Authoritative bot action primitives (AI roadmap Phase 2).
//
// A scripted controller calls ActionRuntime.start(botId, type, params). Each
// action validates preconditions against the real room, then runs a small
// wind-up -> impact -> recovery state machine on the Room clock. Only this
// layer moves a bot's physical inventory or changes the world on its behalf;
// clients receive the same tree:*/resource:*/build:*/deploy:*/chest:set/
// furnace:set/door:set/lock:set/player:state messages as for human gameplay.
//
// Phase 2 deliberately has no planner or navigation. The harness positions and
// aims the bot (room.botAimAt), then asks for one concrete action at a time.
const rules = require('../../shared/game-rules');
const pieces = require('../../shared/building-pieces');
const config = require('../config');
const { clampNum, cleanText, cloneStacks } = require('../util');
const furnace = require('../furnace');
const blueprints = require('../base-blueprints');

const { ITEMS, SWING_CFG, RESOURCE_TYPES, RESOURCE_NODE_HITS, TREE_WOOD_TOTAL, TREE_HITS, LOG_HITS, LOG_WOOD_TOTAL,
  HEMP_REWARD, DEPLOYABLE_DIMS, SLEEPING_BAG_DEFAULT_NAME,
  BERRY_EAT_MS, BERRY_HUNGER_RESTORE, BERRY_WATER_RESTORE, BERRY_REGROW_MS, BERRY_SLICES_PER_BUSH,
  TOOL_ATTACKS, TOOL_ATTACK_REACH, TOOL_ATTACK_INTERVAL_MS,
  toolCanHarvest, toolSwingInterval, toolYieldForHit } = rules;
const isDoorType = pieces.isDoorType;
const { ARROW_EYE_HEIGHT, BACKPACK_SLOTS, MAX_STACK, FURNACE_WOOD_CAPACITY,
  FURNACE_ORE_KINDS, CHEST_GRIDS, GUN_SPECS } = config;

const CHOP_REACH = 4.0;
const CONTAINER_REACH = 4.6;
const FURNACE_REACH = 8.0;
const BUILD_REACH = 8.0;
const DOOR_REACH = 4.0;
const BUILD_CELL = 3;
const WALL_H = 3;
const WALL_T = 0.25;
const FOUND_RISE = 0.3;
const FOUND_SINK = 0.6;
const FLOOR_T = 0.2;
const ACTION_ID_RE = /^[A-Za-z0-9_:.-]{1,96}$/;

const round3 = (n) => Math.round(Number(n) * 1000) / 1000;
const finite = (n) => Number.isFinite(Number(n));
const pointOf = (raw) => {
  if (Array.isArray(raw) && raw.length >= 3 && [0, 1, 2].every((i) => finite(raw[i]))) return raw.slice(0, 3).map(Number);
  if (raw && typeof raw === 'object' && [raw.x, raw.y, raw.z].every(finite)) return [Number(raw.x), Number(raw.y), Number(raw.z)];
  return null;
};
const normalize3 = (v, fallback = [0, 0, 1]) => {
  const len = Math.hypot(v[0], v[1], v[2]);
  return Number.isFinite(len) && len > 1e-9 ? v.map((n) => n / len) : fallback.slice();
};
const horizontalUnit = (dx, dz, fallback = [1, 0]) => {
  const len = Math.hypot(dx, dz);
  return len > 1e-9 ? [dx / len, dz / len] : fallback.slice();
};

function countInventory(rec, id) {
  let n = 0;
  for (const s of rec.inventory) if (s && s.id === id) n += s.count;
  return n;
}

function removeInventory(rec, id, count) {
  if (!(count > 0) || countInventory(rec, id) + 1e-9 < count) return false;
  let left = count;
  for (let i = 0; i < rec.inventory.length && left > 0; i++) {
    const s = rec.inventory[i];
    if (!s || s.id !== id) continue;
    const take = Math.min(s.count, left);
    s.count -= take; left -= take;
    if (s.count <= 1e-9) rec.inventory[i] = null;
  }
  return left <= 1e-9;
}

// Same physical destination rule as the client inventory: top up matching
// stacks first, then use empty hotbar slots, then upper empty slots.
function addInventory(rec, id, count) {
  const def = ITEMS[id];
  if (!def || !(count > 0)) return count > 0 ? count : 0;
  const max = def.stack || 1;
  let left = count;
  for (const s of rec.inventory) {
    if (left <= 0) break;
    if (s && s.id === id && s.count < max) {
      const put = Math.min(left, max - s.count);
      s.count += put; left -= put;
    }
  }
  const order = [];
  for (let i = BACKPACK_SLOTS - 6; i < BACKPACK_SLOTS; i++) order.push(i);
  for (let i = 0; i < BACKPACK_SLOTS - 6; i++) order.push(i);
  for (const i of order) {
    if (left <= 0) break;
    if (rec.inventory[i]) continue;
    const put = Math.min(left, max);
    rec.inventory[i] = { id, count: put }; left -= put;
  }
  return left;
}

function inventoryCapacity(rec, id) {
  const max = (ITEMS[id] && ITEMS[id].stack) || 1;
  let room = 0;
  for (const s of rec.inventory) {
    if (!s) room += max;
    else if (s.id === id) room += Math.max(0, max - s.count);
  }
  return room;
}

// Storage operations are planned on a shallow-cloned physical slot array; an
// action only commits when the whole requested transfer fits (no item vanish).
function storageClone(items) { return cloneStacks(items); }
function storageCount(items, id) {
  let n = 0;
  for (const s of items) if (s && s.id === id) n += s.count;
  return n;
}
function storageCapacity(items, id) {
  const max = (ITEMS[id] && ITEMS[id].stack) || 1;
  let room = 0;
  for (const s of items) {
    if (!s) room += max;
    else if (s.id === id) room += Math.max(0, max - s.count);
  }
  return room;
}
function storageAdd(items, id, count, onlySlot = null) {
  const max = (ITEMS[id] && ITEMS[id].stack) || 1;
  let left = count;
  if (onlySlot !== null) {
    const s = items[onlySlot];
    if (onlySlot < 0 || onlySlot >= items.length) return count;
    if (s && s.id !== id) return count;
    const have = s ? s.count : 0;
    const put = Math.min(left, max - have, Math.max(0, max - have));
    if (put > 0) { if (s) s.count += put; else items[onlySlot] = { id, count: put }; left -= put; }
    return left;
  }
  for (let i = 0; i < items.length && left > 0; i++) {
    const s = items[i];
    if (s && s.id === id && s.count < max) {
      const put = Math.min(left, max - s.count); s.count += put; left -= put;
    }
  }
  for (let i = 0; i < items.length && left > 0; i++) {
    if (items[i]) continue;
    const put = Math.min(left, max); items[i] = { id, count: put }; left -= put;
  }
  return left;
}
function storageRemove(items, id, count) {
  if (!(count > 0) || storageCount(items, id) + 1e-9 < count) return false;
  let left = count;
  for (let i = 0; i < items.length && left > 0; i++) {
    const s = items[i];
    if (!s || s.id !== id) continue;
    const take = Math.min(s.count, left); s.count -= take; left -= take;
    if (s.count <= 1e-9) items[i] = null;
  }
  return left <= 1e-9;
}

function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1], xj = poly[j][0], zj = poly[j][1];
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) inside = !inside;
  }
  return inside;
}

function foundationPoly(type, x, z, yaw) {
  if (type === 'foundation_sq') {
    const h = BUILD_CELL / 2, cs = Math.cos(yaw), sn = Math.sin(yaw);
    return [[-h, -h], [h, -h], [h, h], [-h, h]].map(([lx, lz]) => [x + lx * cs + lz * sn, z - lx * sn + lz * cs]);
  }
  const R = BUILD_CELL / Math.sqrt(3), pts = [];
  for (let k = 0; k < 3; k++) {
    const a = Math.PI / 2 + k * (Math.PI * 2 / 3) + yaw;
    pts.push([x + R * Math.cos(a), z + R * Math.sin(a)]);
  }
  return pts;
}
function polyEdges(poly) {
  const out = [];
  for (let k = 0; k < poly.length; k++) {
    const a = poly[k], b = poly[(k + 1) % poly.length];
    const ex = b[0] - a[0], ez = b[1] - a[1], len = Math.hypot(ex, ez) || 1;
    out.push({ mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], wallYaw: Math.atan2(-ez, ex), n: [ez / len, -ex / len] });
  }
  return out;
}
function polygonDistance(x, z, poly) {
  if (pointInPoly(x, z, poly)) return 0;
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
    let t = l2 > 1e-12 ? ((x - a[0]) * dx + (z - a[1]) * dz) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t));
    if (d < best) best = d;
  }
  return best;
}
function edgeRect(mid, yaw) {
  const cs = Math.cos(yaw), sn = Math.sin(yaw), hl = BUILD_CELL / 2, ht = WALL_T / 2;
  return [[-hl, -ht], [hl, -ht], [hl, ht], [-hl, ht]].map(([lx, lz]) =>
    [mid[0] + lx * cs + lz * sn, mid[1] - lx * sn + lz * cs]);
}
function polysOverlap(A, B) {
  for (const poly of [A, B]) {
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k], b = poly[(k + 1) % poly.length], ex = b[0] - a[0], ez = b[1] - a[1];
      const nl = Math.hypot(ex, ez) || 1, nx = ez / nl, nz = -ex / nl;
      let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
      for (const p of A) { const d = p[0] * nx + p[1] * nz; minA = Math.min(minA, d); maxA = Math.max(maxA, d); }
      for (const p of B) { const d = p[0] * nx + p[1] * nz; minB = Math.min(minB, d); maxB = Math.max(maxB, d); }
      if (maxA < minB + 1e-3 || maxB < minA + 1e-3) return false;
    }
  }
  return true;
}
function centerOf(rec) {
  if (rec && rec.data) return [Number(rec.data.x) || 0, Number(rec.data.base) || 0, Number(rec.data.z) || 0];
  if (rec && rec.d) {
    if (Array.isArray(rec.d.mid)) return [rec.d.mid[0], rec.d.base || rec.d.top || 0, rec.d.mid[1]];
    return [Number(rec.d.x) || 0, rec.d.top || rec.d.base || 0, Number(rec.d.z) || 0];
  }
  return [0, 0, 0];
}
function deployRadius(type) {
  if (type === 'chest') return 0.75;
  if (type === 'small_chest') return 0.50;
  if (type === 'furnace') return 0.50;
  if (isDoorType(type)) return 0.30;
  if (type === 'ladder') return 0.20;
  if (type === 'sleeping_bag') return Math.max(DEPLOYABLE_DIMS.sleeping_bag.width, DEPLOYABLE_DIMS.sleeping_bag.depth) / 2;
  if (type === 'tool_cupboard') return Math.hypot(DEPLOYABLE_DIMS.tool_cupboard.width, DEPLOYABLE_DIMS.tool_cupboard.depth) / 2;
  return 0.25;
}

// ---- player-parity body + foundation rules ---------------------------------
// Client constants (client/stages/01-foundation.js PLAYER_RADIUS/HEIGHT,
// 10-building-placement.js MAX_SLOPE/MAX_ABOVE_GROUND, 13-deployables.js
// furniturePlayerClipReason). One shared set of constants for build, place and
// the construction ledger/worker; no separate bot-only rule table.
const BODY_RADIUS = 0.6;           // structural conflict circle (client PLAYER_RADIUS)
const BODY_HEIGHT = 1.8;           // client PLAYER_HEIGHT
const FURNITURE_BODY_RADIUS = 0.59; // client furniturePlayerClipReason (PLAYER_RADIUS - 0.01)
const MAX_ABOVE_GROUND = 1.5;      // client MAX_ABOVE_GROUND (snapped/shared foundations)
const MAX_FOUNDATION_SLOPE = 0.9;  // client MAX_SLOPE (shared level only)
const NEAR_FOUNDATION_RANGE = 1.5 * BUILD_CELL; // client nearFoundation radius (4.5 m)
const FOUNDATION_LEVEL_EPS = 0.005;

// The client's terrainUnder(): footprint vertices + centroid + edge midpoints,
// with slope from 0.5 m central differences. This is the exact sample set the
// player's computePlacement() uses to decide a foundation's top, NOT a dense
// internal grid.
function foundationTerrainFit(poly, heightAt) {
  if (typeof heightAt !== 'function' || !Array.isArray(poly) || poly.length < 3) return { ok: false };
  const sample = (x, z) => Number(heightAt(x, z));
  let high = -Infinity, low = Infinity, slope = 0, cx = 0, cz = 0;
  for (const p of poly) { cx += p[0]; cz += p[1]; }
  cx /= poly.length; cz /= poly.length;
  const pts = poly.map((p) => [p[0], p[1]]); pts.push([cx, cz]);
  for (let k = 0; k < poly.length; k++) { const a = poly[k], b = poly[(k + 1) % poly.length]; pts.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]); }
  const e = 0.5;
  for (const [x, z] of pts) {
    const h = sample(x, z);
    if (!Number.isFinite(h)) return { ok: false };
    if (h > high) high = h; if (h < low) low = h;
    const gx = (sample(x + e, z) - sample(x - e, z)) / (2 * e);
    const gz = (sample(x, z + e) - sample(x, z - e)) / (2 * e);
    const s = Math.hypot(gx, gz);
    if (Number.isFinite(s) && s > slope) slope = s;
  }
  if (!Number.isFinite(high) || !Number.isFinite(low)) return { ok: false };
  return { ok: true, high, low, slope, nominal: high + FOUND_RISE };
}

// Player foundation top rule for a requested shared blueprint top:
//  1. free placement: top = local terrain max + 0.3 (0.3 m rise);
//  2. snapped/shared level beside an existing same-level foundation within
//     1.5*BUILD_CELL (4.5 m) when the ground is no higher than level-0.02,
//     the local slope is <= 0.9, top - localMax <= MAX_ABOVE_GROUND (1.5) and
//     the top is not below the footprint's lowest ground.
// Anything else is the old looser bot-only "shared top up to relief 4.5" rule.
function foundationTopRule(poly, x, z, requested, heightAt, builds) {
  const request = Number(requested);
  const fit = foundationTerrainFit(poly, heightAt);
  if (!fit.ok) return { ok: false, reason: 'no_terrain_support', fit };
  if (!Number.isFinite(request)) return { ok: false, reason: 'bad_position', fit };
  const localNominal = fit.nominal;
  if (Math.abs(request - localNominal) <= FOUNDATION_LEVEL_EPS) return { ok: true, mode: 'local', top: request, localNominal, fit, nearSame: null };
  let nearSame = null;
  for (const b of builds || []) {
    if (!b || !b.d || (b.type !== 'foundation_sq' && b.type !== 'foundation_tri')) continue;
    if (![b.d.x, b.d.z, b.d.top].every((v) => Number.isFinite(Number(v)))) continue;
    if (Math.hypot(Number(b.d.x) - x, Number(b.d.z) - z) > NEAR_FOUNDATION_RANGE + 1e-9) continue;
    if (Math.abs(Number(b.d.top) - request) > FOUNDATION_LEVEL_EPS) continue;
    nearSame = b; break;
  }
  const checks = {
    nearSame: !!nearSame,
    sharedLevel: !!nearSame && fit.high <= request - 0.02 + 1e-9,
    slope: fit.slope <= MAX_FOUNDATION_SLOPE + 1e-9,
    maxAboveGround: request - fit.high <= MAX_ABOVE_GROUND + 1e-9,
    aboveLowest: request >= fit.low - 1e-6,
  };
  if (Object.values(checks).every(Boolean)) return { ok: true, mode: 'shared', top: request, localNominal, fit, nearSame: nearSame.uid || null, checks };
  return { ok: false, reason: 'bad_ground_fit', fit, detail: {
    expected: localNominal, got: request, localHigh: fit.high, localLow: fit.low, localSlope: fit.slope,
    reliefAboveLocalMax: request - fit.high, maxAboveGround: MAX_ABOVE_GROUND, maxSlope: MAX_FOUNDATION_SLOPE,
    nearSame: nearSame ? (nearSame.uid || true) : null, checks,
  } };
}

// A living body's vertical band against a piece [minY, maxY]. Feet up to 10 cm
// above the top still count as "on" the piece (standing on its footprint);
// floors overhead do not conflict with a body standing below them.
function bodyVerticalOverlap(feetY, minY, maxY) {
  const y = Number(feetY) || 0;
  return y < maxY + 0.1 && y + BODY_HEIGHT > minY + 0.02;
}
function bodyHitsPolys(x, z, polys, r) {
  for (const poly of polys || []) { if (!Array.isArray(poly) || poly.length < 3) continue; if (polygonDistance(x, z, poly) < r - 1e-6) return true; }
  return false;
}
// Minimum centre distance from a placement target at which the placer's own
// body is guaranteed clear of the real footprint (box half-diagonal or circle
// radius + client body radius + a small planning buffer). Ring stances start
// at or beyond this value; deeper placement uses the exact footprint test.
function placeSelfClearance(type) {
  const spec = blueprints.deploySpec(type);
  if (!spec) return 1.0;
  const body = FURNITURE_BODY_RADIUS + 0.04;
  return spec.shape === 'circle' ? spec.radius + body : Math.hypot(spec.width / 2, spec.depth / 2) + body;
}
// Ring standoff for a placement approach: clearance plus the navigator's
// 0.28 m inward goal-snap tolerance, so a snapped stance is still clear.
function placeStandoff(type) { return placeSelfClearance(type) + 0.33; }

class ActionRuntime {
  constructor(room, runtime) {
    this.room = room;
    this.runtime = runtime;
    this.active = new Map();
    this.lastByBot = new Map();
    this.cooldowns = new Map();
    this.nextId = 1;
    this.nowMs = 0;
    this.stats = { started: 0, completed: 0, failed: 0, cancelled: 0 };
  }

  reset() {
    this.active.clear();
    this.lastByBot.clear();
    this.cooldowns.clear();
    this.nowMs = 0;
  }

  isBusy(botId) { return this.active.has(botId); }

  publicAction(act) {
    if (!act) return null;
    const { internal, ...pub } = act;
    return JSON.parse(JSON.stringify(pub));
  }

  get(botId) { return this.publicAction(this.lastByBot.get(String(botId)) || null); }
  activeAction(botId) { return this.publicAction(this.active.get(String(botId)) || null); }

  _broadcastState(rec) { this.runtime._broadcastState(rec.player); }

  _bot(rec) {
    const p = rec && rec.player;
    if (!rec || !p) return 'unknown_bot';
    if (p.alive === false || !(p.health > 0)) return 'dead';
    return null;
  }

  _range(rec, point, reach) {
    const p = rec.player;
    const eye = [p.x, p.y + ARROW_EYE_HEIGHT, p.z];
    return Math.hypot(point[0] - eye[0], point[1] - eye[1], point[2] - eye[2]) <= reach + 1e-6;
  }

  _facing(rec, point, minDot = 0.5) {
    const p = rec.player;
    const dx = point[0] - p.x, dz = point[2] - p.z, len = Math.hypot(dx, dz);
    if (len < 0.2) return true;
    const fx = -Math.sin(p.headYaw), fz = -Math.cos(p.headYaw);
    return (fx * dx + fz * dz) / len >= minDot;
  }

  _nearTarget(rec, point, reach, minDot = 0.5) {
    if (!this._range(rec, point, reach)) return 'out_of_range';
    if (!this._facing(rec, point, minDot)) return 'not_facing';
    return null;
  }

  _deployable(uid, types) {
    const rec = this.room.world.deployables.get(String(uid || ''));
    if (!rec) return { error: 'unknown_container' };
    if (types && !types.includes(rec.type)) return { error: 'wrong_container_type' };
    return { rec };
  }

  // Slice D.5 work crews: crew mates may build onto each other's pieces.
  // Ownership still belongs to the bot that performed the action, so this is
  // only true when both ids are on the same construction crew.
  _sameBuildCrew(a, b) {
    const idA = String(a), idB = String(b);
    if (idA === idB) return true;
    const constructions = this.runtime && this.runtime.constructions;
    return !!(constructions && typeof constructions.sameCrew === 'function' && constructions.sameCrew(idA, idB));
  }
  _ownedBuild(rec, raw) {
    const w = this.room.world;
    if (raw && typeof raw === 'object') return this._ownedBuild(rec, raw.uid || raw.nid);
    if (typeof raw === 'string' && w.builds.has(raw)) {
      const b = w.builds.get(raw);
      return b && this._sameBuildCrew(rec.id, b.owner) ? b : null;
    }
    const nid = Number(raw);
    if (Number.isSafeInteger(nid) && nid > 0) {
      const b = w.builds.get(`${rec.id}:b${nid}`);
      if (b && b.owner === rec.id) return b;
      // Each bot has its own nid sequence; a numeric host reference may name a
      // crew mate's build. Accept it only when one crew-owned build matches.
      let found = null;
      for (const q of w.builds.values()) {
        if (!q || q.nid !== nid || !this._sameBuildCrew(rec.id, q.owner)) continue;
        if (found) return null;
        found = q;
      }
      return found;
    }
    return null;
  }
  // A wall edge is identified by its actual world geometry, not only by the
  // per-owner nid namespace: two crew mates' foundations both start at nid 1,
  // so comparing raw fid/sup across owners would falsely mark unrelated walls
  // as occupying the same edge. The edge midpoint + base level is unique.
  _edgeOccupied(rec, host, geo) {
    if (!geo || !geo.E) return false;
    for (const b of this.room.world.builds.values()) {
      if (!b || !b.d || !this._sameBuildCrew(rec.id, b.owner) || b.d.e !== geo.edge) continue;
      if (Math.abs(Number(b.d.cx) - geo.E.mid[0]) <= 0.05 && Math.abs(Number(b.d.cz) - geo.E.mid[1]) <= 0.05 &&
          Math.abs(Number(b.d.base) - Number(host.d.top)) <= 0.05) return true;
    }
    return false;
  }

  start(botId, type, params = {}) {
    const rec = this.runtime.get(botId);
    const badBot = this._bot(rec);
    if (badBot) return { ok: false, reason: badBot };
    if (this.active.has(rec.id)) return { ok: false, reason: 'busy', activeId: this.active.get(rec.id).id };
    if (typeof type !== 'string' || !params || typeof params !== 'object' || Array.isArray(params)) return { ok: false, reason: 'bad_action' };
    const p = rec.player;
    const act = {
      id: 'act-' + (++this.nextId), botId: rec.id, type, params: JSON.parse(JSON.stringify(params)),
      status: 'in_progress', elapsedMs: 0, windupMs: 0, durationMs: 0, startedAtMs: this.nowMs,
      impactDone: false, result: null, reason: null, data: {},
    };
    let prepared;
    try { prepared = this._prepare(rec, act); }
    catch (e) { prepared = { ok: false, reason: 'action_error' }; }
    if (!prepared || !prepared.ok) return { ok: false, reason: (prepared && prepared.reason) || 'invalid_action', ...(prepared && prepared.detail ? { detail: prepared.detail } : {}) };
    act.windupMs = prepared.windupMs;
    act.durationMs = prepared.durationMs;
    // Beginning a deliberate action stops scripted walking but keeps the route;
    // the walker resumes afterward unless the action failed or the bot died.
    p.moving = false; p.speed = 0; p.sprinting = false; p.bow = null;
    this.active.set(rec.id, act);
    this.lastByBot.set(rec.id, act);
    this.stats.started++;
    this.runtime.record('action:start', { botId: rec.id, actionId: act.id, action: type });
    this._broadcastState(rec);
    return { ok: true, id: act.id, botId: rec.id, type, status: act.status };
  }

  _prepare(rec, act) {
    switch (act.type) {
      case 'equip': return this._prepareEquip(rec, act);
      case 'gather': return this._prepareGather(rec, act);
      case 'pick_hemp': return this._prepareHemp(rec, act);
      case 'pick_berry': return this._prepareBerryPick(rec, act);
      case 'eat': return this._prepareEat(rec, act);
      case 'tool_attack': return this._prepareToolAttack(rec, act);
      case 'craft': return this._prepareCraft(rec, act);
      case 'deposit':
      case 'withdraw': return this._prepareTransfer(rec, act);
      case 'pickup': return this._preparePickup(rec, act);
      case 'build': return this._prepareBuild(rec, act);
      case 'place': return this._preparePlace(rec, act);
      case 'cupboard_authorize': return this._prepareCupboardAuthorize(rec, act);
      case 'load_furnace':
      case 'operate_furnace':
      case 'unload_furnace': return this._prepareFurnace(rec, act);
      case 'lock_door':
      case 'authorize_door':
      case 'unlock_door':
      case 'open_door': return this._prepareDoor(rec, act);
      case 'plant_c4': return this._preparePlantC4(rec, act);
      default: return { ok: false, reason: 'unknown_action' };
    }
  }

  _prepareEquip(rec, act) {
    const item = typeof act.params.tool === 'string' ? act.params.tool : act.params.item;
    if (typeof item !== 'string' || !ITEMS[item] || /[^a-z0-9_]/.test(item)) return { ok: false, reason: 'unknown_item' };
    if (countInventory(rec, item) < 1) return { ok: false, reason: 'item_not_in_inventory' };
    act.data.item = item;
    return { ok: true, windupMs: 200, durationMs: 200 };
  }
  _impactEquip(rec, act) {
    const item = act.data.item;
    if (countInventory(rec, item) < 1) return { ok: false, reason: 'item_gone' };
    rec.player.tool = item; rec.player.swing = null;
    rec.loadout.tool = item;
    return { ok: true, result: { tool: item } };
  }

  // The ONLY point a harvest action may aim at is derived from the live
  // authoritative world record's CURRENT position. A caller-supplied point is
  // merely a request: it can be stale after a client-respawn relocated the
  // same slot, and it can never create or stand in for a world entity.
  _harvestAnchor(entry) {
    if (!entry) return null;
    const x = Number(entry.x), y = Number(entry.y), z = Number(entry.z);
    if (![x, y, z].every(Number.isFinite)) return null;
    return [x, y + 0.5, z];
  }

  _prepareGather(rec, act) {
    const params = act.params, p = rec.player;
    const kind = params.kind;
    const targetKind = kind === 'tree' || kind === 'log' ? kind : kind === 'resource' ? 'node' : '';
    if (!targetKind) return { ok: false, reason: 'unknown_gather_target' };
    // Shared tool table: axe/stone_axe/rock chop trees+logs, pickaxe/
    // stone_pickaxe/rock mine nodes. The held tool decides the yield and swing
    // interval for this hit (no per-tool branches below).
    const tool = p.tool;
    if (!toolCanHarvest(tool, targetKind)) {
      return { ok: false, reason: 'wrong_tool', detail: {
        expected: targetKind === 'node' ? 'pickaxe' : 'axe',
        eligible: targetKind === 'node' ? ['pickaxe', 'stone_pickaxe', 'rock'] : ['axe', 'stone_axe', 'rock'],
        held: tool || null,
      } };
    }
    if (countInventory(rec, tool) < 1) return { ok: false, reason: 'missing_tool', detail: { tool } };
    // The requested aim point still has to be a plausible in-reach facing
    // point (keeps the ordinary protocol validation), but it is not the
    // target: the anchor below is what actually gets hit and paid out.
    const requested = pointOf(params.point || params.hit);
    if (!requested) return { ok: false, reason: 'missing_hit_point' };
    const nearRequested = this._nearTarget(rec, requested, CHOP_REACH);
    if (nearRequested) return { ok: false, reason: nearRequested };
    const cfg = SWING_CFG[tool];
    const interval = toolSwingInterval(tool, targetKind);
    const cd = this.cooldowns.get(rec.id) || 0;
    if (this.nowMs + 1e-9 < cd) return { ok: false, reason: 'cooldown', detail: { remainingMs: Math.ceil(cd - this.nowMs) } };
    const data = { kind, tool };
    let anchor;
    if (kind === 'tree' || kind === 'log') {
      const index = Number(params.index !== undefined ? params.index : params.i);
      if (!Number.isSafeInteger(index) || index < 0 || index > 200000) return { ok: false, reason: 'bad_target_index' };
      const map = kind === 'tree' ? this.room.world.trees : this.room.world.logs;
      const entry = map.get(index);
      // A missing world record is NOT a fresh full-health target. Existence is
      // a fact owned by room.world, never invented by an action.
      if (!entry) return { ok: false, reason: 'target_gone' };
      if (kind === 'tree' && (entry.state !== 'alive' || !(entry.health > 0))) return { ok: false, reason: 'target_gone' };
      if (kind === 'log' && (!entry.alive || entry.gone || !(entry.health > 0))) return { ok: false, reason: 'target_gone' };
      anchor = this._harvestAnchor(entry);
      if (!anchor) return { ok: false, reason: 'target_unpositioned' };
      // Exact next-hit share from the shared cumulative integer schedule.
      const hits = kind === 'tree' ? TREE_HITS : LOG_HITS;
      const base = kind === 'tree' ? TREE_WOOD_TOTAL : LOG_WOOD_TOTAL;
      const remaining = Math.max(0, Number(entry.health));
      const hitNo = Math.max(1, Math.min(hits, hits - remaining + 1));
      const gain = toolYieldForHit(tool, base, hits, hitNo);
      if (gain > 0 && inventoryCapacity(rec, 'wood') < gain) return { ok: false, reason: 'no_space' };
      data.index = index;
    } else {
      const id = cleanText(params.id, 64, '');
      const paramType = params.nodeType || params.resourceType;
      if (!Object.prototype.hasOwnProperty.call(RESOURCE_TYPES, paramType || '')) return { ok: false, reason: 'unknown_resource_type' };
      if (!/^[a-z_]+-\d+$/.test(id) || !id.startsWith(paramType + '-')) return { ok: false, reason: 'bad_resource_id' };
      const entry = this.room.world.resources.get(id);
      if (!entry) return { ok: false, reason: 'target_gone' };
      const type = RESOURCE_TYPES[entry.type] ? entry.type : paramType;
      if (!RESOURCE_TYPES[type] || !id.startsWith(type + '-')) return { ok: false, reason: 'bad_resource_id' };
      if (entry.alive === false || !(entry.health > 0)) return { ok: false, reason: 'target_gone' };
      anchor = this._harvestAnchor(entry);
      if (!anchor) return { ok: false, reason: 'target_unpositioned' };
      const hitNo = Math.max(1, (Number(entry.hitsTaken) || 0) + 1);
      for (const [item, total] of Object.entries(RESOURCE_TYPES[type].rewards)) {
        const amount = toolYieldForHit(tool, total, RESOURCE_NODE_HITS, hitNo);
        if (amount > 0 && inventoryCapacity(rec, item) < amount) return { ok: false, reason: 'no_space' };
      }
      data.id = id; data.nodeType = type;
    }
    // The actor must really be at the live entity's current position. A stale
    // requested point near an emptied spot cannot satisfy this.
    const nearAnchor = this._nearTarget(rec, anchor, CHOP_REACH);
    if (nearAnchor) return { ok: false, reason: nearAnchor };
    data.point = anchor;
    act.data = data;
    p.swing = { tool, t: 0 };
    this.cooldowns.set(rec.id, this.nowMs + interval * 1000);
    return { ok: true, windupMs: cfg.duration * 1000 * cfg.impact, durationMs: cfg.duration * 1000 };
  }

  _prepareHemp(rec, act) {
    const id = cleanText(act.params.id || act.params.hempId, 64, '');
    if (!/^hemp-\d+$/.test(id)) return { ok: false, reason: 'bad_hemp_id' };
    const entry = this.room.world.hemp.get(id);
    if (!entry || entry.alive === false) return { ok: false, reason: 'target_gone' };
    const requested = pointOf(act.params.point);
    if (!requested) return { ok: false, reason: 'missing_hit_point' };
    const nearRequested = this._nearTarget(rec, requested, CHOP_REACH);
    if (nearRequested) return { ok: false, reason: nearRequested };
    const anchor = this._harvestAnchor(entry);
    if (!anchor) return { ok: false, reason: 'target_unpositioned' };
    const near = this._nearTarget(rec, anchor, CHOP_REACH);
    if (near) return { ok: false, reason: near };
    if (inventoryCapacity(rec, HEMP_REWARD.item) < HEMP_REWARD.count) return { ok: false, reason: 'no_space' };
    act.data = { id, point: anchor };
    return { ok: true, windupMs: 220, durationMs: 450 };
  }

  _impactHemp(rec, act) {
    const d = act.data, entry = this.room.world.hemp.get(d.id);
    if (!entry || entry.alive === false) return { ok: false, reason: 'target_gone' };
    const anchor = this._harvestAnchor(entry);
    if (!anchor || this._nearTarget(rec, anchor, CHOP_REACH)) return { ok: false, reason: 'target_gone' };
    if (inventoryCapacity(rec, HEMP_REWARD.item) < HEMP_REWARD.count) return { ok: false, reason: 'no_space' };
    addInventory(rec, HEMP_REWARD.item, HEMP_REWARD.count);
    // Keep the physical plant's location/scale fields so snapshot/restore and
    // a later /buildstatus scene refresh still know where this bush was.
    this.room.world.hemp.set(d.id, { ...entry, alive: false, pickedBy: rec.id, pickedAt: Date.now() });
    const gained = { [HEMP_REWARD.item]: HEMP_REWARD.count };
    this.room.broadcast({ t: 'hemp:pick', id: d.id, alive: false, by: rec.id, gained });
    return { ok: true, result: { kind: 'hemp', id: d.id, gained } };
  }

  // ---- Slice C: real food from real bushes + shared consumption ------------
  _berryRipeIndex(rec, id, now, preferred) {
    const picked = rec && rec.picked && typeof rec.picked === 'object' ? rec.picked : {};
    const ripe = (i) => { const at = Number(picked[String(i)]); return !(Number.isFinite(at) && now - at < BERRY_REGROW_MS); };
    if (preferred !== undefined && preferred !== null) {
      const i = Number(preferred);
      return Number.isSafeInteger(i) && i >= 0 && i < BERRY_SLICES_PER_BUSH && ripe(i) ? i : -1;
    }
    for (let i = 0; i < BERRY_SLICES_PER_BUSH; i++) if (ripe(i)) return i;
    return -1;
  }
  _prepareBerryPick(rec, act) {
    const id = cleanText(act.params.id || act.params.berryId, 64, '');
    if (!/^berry-\d+$/.test(id)) return { ok: false, reason: 'bad_berry_id' };
    const entry = this.room.world.berries.get(id);
    if (!entry) return { ok: false, reason: 'target_gone' };
    const anchor = this._harvestAnchor(entry);
    if (!anchor) return { ok: false, reason: 'target_unpositioned' };
    const requested = pointOf(act.params.point);
    if (requested) { const nearReq = this._nearTarget(rec, requested, CHOP_REACH); if (nearReq) return { ok: false, reason: nearReq }; }
    const near = this._nearTarget(rec, anchor, CHOP_REACH);
    if (near) return { ok: false, reason: near };
    const index = this._berryRipeIndex(entry, id, Date.now(), act.params.index);
    if (index < 0) return { ok: false, reason: 'no_ripe_berries' };
    if (inventoryCapacity(rec, 'berries') < 1) return { ok: false, reason: 'no_space' };
    act.data = { id, index, point: anchor };
    return { ok: true, windupMs: 240, durationMs: 480 };
  }
  _impactBerryPick(rec, act) {
    const d = act.data, entry = this.room.world.berries.get(d.id);
    if (!entry) return { ok: false, reason: 'target_gone' };
    const anchor = this._harvestAnchor(entry);
    if (!anchor || this._nearTarget(rec, anchor, CHOP_REACH)) return { ok: false, reason: 'target_gone' };
    const now = Date.now();
    if (this._berryRipeIndex(entry, d.id, now, d.index) < 0) return { ok: false, reason: 'no_ripe_berries' };
    if (inventoryCapacity(rec, 'berries') < 1) return { ok: false, reason: 'no_space' };
    if (!entry.picked || typeof entry.picked !== 'object') entry.picked = {};
    entry.picked[String(d.index)] = now;
    this.room.world.berries.set(d.id, entry);
    addInventory(rec, 'berries', 1);
    const gained = { berries: 1 };
    this.room.broadcast({ t: 'berry:pick', id: d.id, index: d.index, by: rec.id, at: now, gained });
    return { ok: true, result: { kind: 'berry', id: d.id, index: d.index, gained } };
  }
  _prepareEat(rec, act) {
    const itemId = typeof act.params.itemId === 'string' ? act.params.itemId : (act.params.food || 'berries');
    if (itemId !== 'berries') return { ok: false, reason: 'unknown_food' };
    if (countInventory(rec, itemId) < 1) return { ok: false, reason: 'item_not_in_inventory' };
    act.data = { itemId };
    return { ok: true, windupMs: BERRY_EAT_MS, durationMs: BERRY_EAT_MS };
  }
  _impactEat(rec, act) {
    const itemId = act.data.itemId, p = rec.player;
    if (countInventory(rec, itemId) < 1) return { ok: false, reason: 'item_not_in_inventory' };
    removeInventory(rec, itemId, 1);
    const applied = Math.min(BERRY_HUNGER_RESTORE, 100 - p.hunger);
    const appliedWater = Math.min(BERRY_WATER_RESTORE, 100 - p.water);
    p.hunger = Math.min(100, p.hunger + BERRY_HUNGER_RESTORE);
    p.water = Math.min(100, p.water + BERRY_WATER_RESTORE);
    this._broadcastState(rec);
    this.room.broadcast({ t: 'player:fed', target: rec.id, food: itemId, amount: applied, appliedWater, hunger: p.hunger, water: p.water, by: rec.id });
    return { ok: true, result: { kind: 'eat', itemId, consumed: 1, hunger: p.hunger, water: p.water, applied, appliedWater } };
  }

  // ---- Slice D: real tool melee (authoritative timed action) ----------------
  _targetBodyPoint(target) { return [Number(target.x), Number(target.y) + 1.1, Number(target.z)]; }
  _prepareToolAttack(rec, act) {
    const params = act.params || {}, p = rec.player, tool = p.tool;
    const spec = TOOL_ATTACKS && Object.prototype.hasOwnProperty.call(TOOL_ATTACKS, tool) ? TOOL_ATTACKS[tool] : null;
    if (!spec) return { ok: false, reason: 'not_a_tool_weapon', detail: { held: tool || null } };
    if (countInventory(rec, tool) < 1) return { ok: false, reason: 'missing_tool', detail: { tool } };
    const targetId = cleanText(params.targetId !== undefined ? params.targetId : params.target, 48, '');
    const target = this.room.world.players.get(targetId);
    if (!target || target.id === rec.id || target.alive === false || !(target.health > 0)) return { ok: false, reason: 'invalid_target' };
    const point = this._targetBodyPoint(target);
    const near = this._nearTarget(rec, point, TOOL_ATTACK_REACH, 0.25);
    if (near) return { ok: false, reason: near };
    const cd = this.cooldowns.get(rec.id) || 0;
    if (this.nowMs + 1e-9 < cd) return { ok: false, reason: 'cooldown', detail: { remainingMs: Math.ceil(cd - this.nowMs) } };
    const cfg = SWING_CFG[tool] || SWING_CFG.rock || { duration: 0.5, impact: 0.5 };
    act.data = { targetId: target.id, point, tool, damage: spec.damage };
    p.swing = { tool, t: 0 };
    this.cooldowns.set(rec.id, this.nowMs + TOOL_ATTACK_INTERVAL_MS);
    return { ok: true, windupMs: cfg.duration * 1000 * cfg.impact, durationMs: cfg.duration * 1000 };
  }
  _impactToolAttack(rec, act) {
    const d = act.data, p = rec.player;
    if (p.tool !== d.tool || countInventory(rec, d.tool) < 1) return { ok: false, reason: 'missing_tool', detail: { tool: d.tool } };
    const target = this.room.world.players.get(d.targetId);
    if (!target || target.alive === false || !(target.health > 0)) return { ok: false, reason: 'target_gone' };
    const point = this._targetBodyPoint(target);
    const near = this._nearTarget(rec, point, TOOL_ATTACK_REACH, 0.25);
    if (near) return { ok: false, reason: near };
    const out = this.room.applyToolHit(rec, target.id, d.tool);
    if (!out || out.ok !== true) return { ok: false, reason: (out && out.reason) || 'tool_hit_failed' };
    return { ok: true, result: { kind: 'tool_attack', ...out } };
  }

  _hitPayload(rec, act) {
    const p = rec.player, point = act.data.point;
    const eye = [p.x, p.y + ARROW_EYE_HEIGHT, p.z];
    const dir = normalize3([point[0] - eye[0], point[1] - eye[1], point[2] - eye[2]], [0, 0, -1]);
    const normal = normalize3(Array.isArray(act.params.normal) ? act.params.normal.map(Number) : [-dir[0], -dir[1], -dir[2]], [0, 0, 1]);
    return { point: point.slice(), normal, ray: dir };
  }

  _impactGather(rec, act) {
    const p = rec.player, d = act.data, w = this.room.world;
    const targetKind = d.kind === 'resource' ? 'node' : d.kind;
    if (p.tool !== d.tool || !toolCanHarvest(d.tool, targetKind) || countInventory(rec, d.tool) < 1) return { ok: false, reason: 'missing_tool' };
    const hit = this._hitPayload(rec, act);
    if (d.kind === 'tree' || d.kind === 'log') {
      if (d.kind === 'tree') {
        const t = w.trees.get(d.index);
        if (!t || t.state !== 'alive' || !(t.health > 0)) return { ok: false, reason: 'target_gone' };
        const anchor = this._harvestAnchor(t);
        if (!anchor || this._nearTarget(rec, anchor, CHOP_REACH)) return { ok: false, reason: 'target_gone' };
        const hitNo = Math.max(1, Math.min(TREE_HITS, TREE_HITS - Math.max(0, Number(t.health)) + 1));
        const wood = toolYieldForHit(d.tool, TREE_WOOD_TOTAL, TREE_HITS, hitNo);
        if (wood > 0 && inventoryCapacity(rec, 'wood') < wood) return { ok: false, reason: 'no_space' };
        t.health = Math.max(0, t.health - 1);
        const fell = t.health === 0;
        if (fell) {
          t.state = 'falling';
          const [fx, fz] = horizontalUnit(hit.point[0] - p.x, hit.point[2] - p.z, [1, 0]);
          t.fallDir = [fx, fz];
        }
        w.trees.set(d.index, t);
        if (wood > 0) addInventory(rec, 'wood', wood);
        this.room.broadcast({ t: 'tree:hit', i: d.index, health: t.health, state: t.state, by: rec.id, fell, hit, fallDir: t.fallDir || [1, 0], tool: d.tool, gained: { wood } });
        return { ok: true, result: { kind: 'tree', index: d.index, tool: d.tool, health: t.health, state: t.state, fell, gained: { wood } } };
      }
      const log = w.logs.get(d.index);
      if (!log || !log.alive || log.gone || !(log.health > 0)) return { ok: false, reason: 'target_gone' };
      const anchor = this._harvestAnchor(log);
      if (!anchor || this._nearTarget(rec, anchor, CHOP_REACH)) return { ok: false, reason: 'target_gone' };
      const hitNo = Math.max(1, Math.min(LOG_HITS, LOG_HITS - Math.max(0, Number(log.health)) + 1));
      const wood = toolYieldForHit(d.tool, LOG_WOOD_TOTAL, LOG_HITS, hitNo);
      if (wood > 0 && inventoryCapacity(rec, 'wood') < wood) return { ok: false, reason: 'no_space' };
      log.health = Math.max(0, log.health - 1);
      if (log.health === 0) log.alive = false;
      w.logs.set(d.index, log);
      if (wood > 0) addInventory(rec, 'wood', wood);
      this.room.broadcast({ t: 'log:hit', i: d.index, health: log.health, alive: log.alive, by: rec.id, hit, tool: d.tool, gained: { wood } });
      return { ok: true, result: { kind: 'log', index: d.index, tool: d.tool, health: log.health, alive: log.alive, gained: { wood } } };
    }
    const node = w.resources.get(d.id);
    if (!node || node.alive === false || !(node.health > 0)) return { ok: false, reason: 'target_gone' };
    const anchor = this._harvestAnchor(node);
    if (!anchor || this._nearTarget(rec, anchor, CHOP_REACH)) return { ok: false, reason: 'target_gone' };
    const hitNo = Math.max(0, Number(node.hitsTaken) || 0) + 1;
    const rewards = RESOURCE_TYPES[d.nodeType].rewards, gained = {};
    for (const [item, total] of Object.entries(rewards)) {
      const amount = toolYieldForHit(d.tool, total, RESOURCE_NODE_HITS, hitNo);
      if (amount > 0) {
        if (inventoryCapacity(rec, item) < amount) return { ok: false, reason: 'no_space' };
        gained[item] = amount;
      }
    }
    node.health = Math.max(0, Number(node.health) - 1);
    node.hitsTaken = hitNo;
    node.alive = node.health > 0;
    node.type = d.nodeType;
    w.resources.set(d.id, node);
    for (const [item, amount] of Object.entries(gained)) addInventory(rec, item, amount);
    this.room.broadcast({ t: 'resource:hit', id: d.id, health: node.health, hitsTaken: node.hitsTaken, alive: node.alive, by: rec.id, hit });
    return { ok: true, result: { kind: 'resource', id: d.id, nodeType: d.nodeType, tool: d.tool, health: node.health, hitsTaken: node.hitsTaken, alive: node.alive, gained } };
  }

  _prepareCraft(rec, act) {
    const recipe = rules.CRAFT_RECIPES.find((r) => r.id === act.params.recipe || r.id === act.params.recipeId);
    if (!recipe) return { ok: false, reason: 'unknown_recipe' };
    const duration = Number.isFinite(Number(recipe.timeMs)) && Number(recipe.timeMs) >= 0 ? Number(recipe.timeMs) : rules.CRAFT_DEFAULT_TIME_MS;
    // Plan on a temporary physical inventory: after consuming the exact costs,
    // the output must have real stack/slot room where the client would place it.
    const tmp = rec.inventory.map((s) => s ? { ...s } : null);
    for (const [id, n] of Object.entries(recipe.cost)) {
      if (storageCount(tmp, id) + 1e-9 < n) return { ok: false, reason: 'missing_ingredients', detail: { missing: id } };
      storageRemove(tmp, id, n);
    }
    const outCap = storageCapacity(tmp, recipe.outId);
    if (outCap < recipe.outCount) return { ok: false, reason: 'no_space' };
    for (const [id, n] of Object.entries(recipe.cost)) removeInventory(rec, id, n);
    act.data = { recipeId: recipe.id, outId: recipe.outId, outCount: recipe.outCount, consumed: true };
    return { ok: true, windupMs: duration, durationMs: duration };
  }
  _refundCraft(rec, act) {
    if (!act.data || !act.data.consumed || act.impactDone) return;
    const recipe = rules.CRAFT_RECIPES.find((r) => r.id === act.data.recipeId);
    if (recipe) for (const [id, n] of Object.entries(recipe.cost)) addInventory(rec, id, n);
    act.data.consumed = false;
  }
  _impactCraft(rec, act) {
    const d = act.data, recipe = rules.CRAFT_RECIPES.find((r) => r.id === d.recipeId);
    if (!recipe) return { ok: false, reason: 'recipe_gone' };
    if (inventoryCapacity(rec, d.outId) < d.outCount) return { ok: false, reason: 'no_space' };
    addInventory(rec, d.outId, d.outCount);
    d.consumed = false;
    return { ok: true, result: { recipeId: d.recipeId, outId: d.outId, outCount: d.outCount, durationMs: act.durationMs } };
  }

  _prepareTransfer(rec, act) {
    const target = this._deployable(act.params.uid || act.params.containerUid, ['chest', 'small_chest']);
    if (target.error) return { ok: false, reason: target.error };
    const c = target.rec, point = [c.data.x, c.data.base + 0.4, c.data.z];
    const near = this._nearTarget(rec, point, CONTAINER_REACH);
    if (near) return { ok: false, reason: near };
    const id = act.params.itemId;
    if (typeof id !== 'string' || !ITEMS[id]) return { ok: false, reason: 'unknown_item' };
    const deposit = act.type === 'deposit';
    const have = deposit ? countInventory(rec, id) : storageCount(c.state.items, id);
    const count = act.params.count === undefined ? have : Math.floor(Number(act.params.count));
    if (!Number.isSafeInteger(count) || count <= 0) return { ok: false, reason: 'bad_count' };
    if (count > have) return { ok: false, reason: 'insufficient_items', detail: { have } };
    let slot = null;
    if (act.params.slot !== undefined && act.params.slot !== null) {
      slot = Number(act.params.slot);
      if (!Number.isSafeInteger(slot) || slot < 0 || slot >= c.state.items.length) return { ok: false, reason: 'bad_slot' };
    }
    const room = deposit ? storageCapacity(c.state.items, id) : inventoryCapacity(rec, id);
    if (slot !== null) {
      if (deposit) {
        const s = c.state.items[slot];
        if (s && s.id !== id) return { ok: false, reason: 'slot_occupied' };
        const can = s ? Math.max(0, (ITEMS[id].stack || 1) - s.count) : (ITEMS[id].stack || 1);
        if (can < count) return { ok: false, reason: 'no_space' };
      } else if (room < count) return { ok: false, reason: 'no_space' };
    } else if (room < count) return { ok: false, reason: 'no_space' };
    act.data = { uid: c.uid, itemId: id, count, slot };
    return { ok: true, windupMs: 300, durationMs: 300 };
  }
  _impactTransfer(rec, act) {
    const d = act.data, c = this.room.world.deployables.get(d.uid);
    if (!c || (c.type !== 'chest' && c.type !== 'small_chest')) return { ok: false, reason: 'unknown_container' };
    if (act.type === 'deposit') {
      if (countInventory(rec, d.itemId) < d.count) return { ok: false, reason: 'insufficient_items' };
      if (storageCapacity(c.state.items, d.itemId) < d.count) return { ok: false, reason: 'no_space' };
      const planned = storageClone(c.state.items);
      if (storageAdd(planned, d.itemId, d.count, d.slot) !== 0) return { ok: false, reason: 'no_space' };
      removeInventory(rec, d.itemId, d.count);
      c.state.items = planned;
      this.room.broadcast({ t: 'chest:set', uid: c.uid, items: cloneStacks(c.state.items), by: rec.id });
      return { ok: true, result: { direction: 'deposit', uid: c.uid, itemId: d.itemId, count: d.count, slot: d.slot } };
    }
    if (storageCount(c.state.items, d.itemId) < d.count) return { ok: false, reason: 'insufficient_items' };
    if (inventoryCapacity(rec, d.itemId) < d.count) return { ok: false, reason: 'no_space' };
    storageRemove(c.state.items, d.itemId, d.count);
    addInventory(rec, d.itemId, d.count);
    this.room.broadcast({ t: 'chest:set', uid: c.uid, items: cloneStacks(c.state.items), by: rec.id });
    return { ok: true, result: { direction: 'withdraw', uid: c.uid, itemId: d.itemId, count: d.count } };
  }

  _preparePickup(rec, act) {
    const target = this.room.world.drops.get(String(act.params.uid || ''));
    if (!target) return { ok: false, reason: 'unknown_drop' };
    if (!ITEMS[target.id]) return { ok: false, reason: 'unknown_item' };
    const point = Array.isArray(target.pos) ? target.pos : null;
    if (!point) return { ok: false, reason: 'bad_drop_position' };
    const near = this._nearTarget(rec, point, CONTAINER_REACH, 0.3);
    if (near) return { ok: false, reason: near };
    if (inventoryCapacity(rec, target.id) < target.count) return { ok: false, reason: 'no_space' };
    act.data = { uid: target.uid, itemId: target.id, count: target.count };
    return { ok: true, windupMs: 220, durationMs: 220 };
  }
  _impactPickup(rec, act) {
    const d = act.data, drop = this.room.world.drops.get(d.uid);
    if (!drop) return { ok: false, reason: 'unknown_drop' };
    if (drop.count !== d.count || drop.id !== d.itemId) return { ok: false, reason: 'drop_changed' };
    if (inventoryCapacity(rec, d.itemId) < d.count) return { ok: false, reason: 'no_space' };
    this.room.world.drops.delete(d.uid);
    addInventory(rec, d.itemId, d.count);
    this.room.broadcast({ t: 'drop:remove', uid: d.uid, by: rec.id });
    return { ok: true, result: { uid: d.uid, itemId: d.itemId, count: d.count } };
  }

  // Slice B authoritative structural build. All piece kinds a generated
  // blueprint can contain are built here through the same real action clock,
  // reach/facing, ownership, support, overlap and shared material-cost rules.
  // piece-specific params:
  //   foundation_sq/tri            x, z, yaw
  //   wall / wall_window / doorway hostUid (foundation or floor slab), edge
  //   floor_sq / floor_tri         hostUid (foundation/floor below, or a wall
  //                                top anchor), x, z, yaw
  //   stairs / l_stairs / u_stairs hostUid (foundation or floor slab), yaw
  _buildMissing(rec, piece) {
    const cost = pieces.buildCost(piece, 'wood');
    const missing = {};
    for (const [id, n] of Object.entries(cost || {})) {
      const have = countInventory(rec, id);
      if (have + 1e-9 < n) missing[id] = Math.round((n - have) * 1e6) / 1e6;
    }
    return missing;
  }

  _heightAt() { return this.runtime.worldView && this.runtime.worldView.heightAt; }
  // Player-rule terrain truth under a foundation footprint (client terrainUnder).
  _terrainFit(poly) { return foundationTerrainFit(poly, this._heightAt()); }
  // First living body whose real footprint/vertical band overlaps the piece.
  _bodyConflict(polys, minY, maxY) {
    const list = Array.isArray(polys) && polys.length && Array.isArray(polys[0]) && typeof polys[0][0] === 'number' ? [polys] : (polys || []);
    for (const q of this.room.world.players.values()) {
      if (!q || q.alive === false) continue;
      const qx = Number(q.x), qz = Number(q.z);
      if (!Number.isFinite(qx) || !Number.isFinite(qz)) continue;
      if (!bodyVerticalOverlap(q.y, minY, maxY)) continue;
      if (bodyHitsPolys(qx, qz, list, BODY_RADIUS)) return q;
    }
    return null;
  }
  _buildBodyConflict(piece, geo) {
    if (piece === 'wall' || piece === 'wall_window' || piece === 'wall_doorway') return this._bodyConflict([geo.descriptor.poly], geo.base, geo.top);
    if (piece === 'floor_sq' || piece === 'floor_tri') return this._bodyConflict([geo.poly], geo.top - FLOOR_T, geo.top);
    return this._bodyConflict(geo.descriptor.polys || [geo.descriptor.poly], geo.descriptor.base, geo.descriptor.maxY);
  }

  // Geometry the client/navigator already understands, mirrored exactly from
  // the blueprint generator's world descriptor rules (not blueprint labels).
  _buildGeometry(piece, host, params, p) {
    const yaw = finite(params.yaw) ? Number(params.yaw) : 0;
    if (piece === 'foundation_sq' || piece === 'foundation_tri') {
      return { yaw, poly: foundationPoly(piece, Number(params.x), Number(params.z), yaw) };
    }
    if (piece === 'wall' || piece === 'wall_window' || piece === 'wall_doorway') {
      const edge = Number(params.edge), E = polyEdges(host.d.poly)[edge];
      if (!Number.isInteger(edge) || !E) return { error: 'bad_edge' };
      const base = host.d.top, top = base + WALL_H;
      const descriptor = { type: piece, e: edge, mid: E.mid.slice(), cx: E.mid[0], cz: E.mid[1], yaw: E.wallYaw,
        base, top, poly: edgeRect(E.mid, E.wallYaw), minY: base, maxY: top };
      if (host.type === 'foundation_sq' || host.type === 'foundation_tri') descriptor.fid = host.nid; else descriptor.sup = host.nid;
      return { edge, E, base, top, descriptor };
    }
    if (piece === 'floor_sq' || piece === 'floor_tri') {
      const x = Number(params.x), z = Number(params.z);
      if (!finite(x) || !finite(z)) return { error: 'bad_position' };
      const anchorWall = host.type === 'wall' || host.type === 'wall_window' || host.type === 'wall_doorway';
      const lower = host.type === 'foundation_sq' || host.type === 'foundation_tri' || host.type === 'floor_sq' || host.type === 'floor_tri';
      if (!anchorWall && !lower) return { error: 'invalid_support' };
      const top = anchorWall ? host.d.top : host.d.top + WALL_H;
      const poly = foundationPoly(piece === 'floor_sq' ? 'foundation_sq' : 'foundation_tri', x, z, yaw);
      const descriptor = { type: piece, x, z, cx: x, cz: z, yaw, top, minY: top - FLOOR_T, maxY: top, poly };
      if (anchorWall) descriptor.snapFloor = host.nid; else descriptor.fid = host.nid;
      return { anchorWall, x, z, top, poly, descriptor };
    }
    if (piece === 'stairs' || piece === 'l_stairs' || piece === 'u_stairs') {
      if (!['foundation_sq', 'foundation_tri', 'floor_sq', 'floor_tri'].includes(host.type)) return { error: 'invalid_support' };
      // stairDescriptor is the exact layout used by the client/nav mesh. The
      // authoritative world host already carries world-space cx/cz/top.
      const descriptor = blueprints.stairDescriptor(piece, { ...host.d, maxY: host.d.top }, yaw, host.nid);
      return { yaw, descriptor };
    }
    return { error: 'unsupported_piece' };
  }

  _prepareBuild(rec, act) {
    const piece = act.params.piece;
    const p = rec.player, w = this.room.world;
    if (countInventory(rec, 'build_plan') < 1) return { ok: false, reason: 'missing_build_plan' };
    if (!pieces.isStructuralPiece(piece)) return { ok: false, reason: 'unsupported_piece' };
    const missing = this._buildMissing(rec, piece);
    if (Object.keys(missing).length) return { ok: false, reason: 'missing_materials', detail: { piece, missing } };
    const foundation = piece === 'foundation_sq' || piece === 'foundation_tri';
    if (foundation) {
      const x = Number(act.params.x), z = Number(act.params.z), yaw = finite(act.params.yaw) ? Number(act.params.yaw) : 0;
      if (!finite(x) || !finite(z)) return { ok: false, reason: 'bad_position' };
      const poly = foundationPoly(piece, x, z, yaw);
      const heightAt = this._heightAt();
      let top, bottom;
      let topRule = 'player';
      // Blueprint construction passes the shared finished-floor top. It must
      // satisfy the PLAYER rule (client computePlacement):
      //  - free placement: local terrain max + 0.3;
      //  - shared/snapped top: only beside an existing same-level foundation
      //    within 4.5 m, ground max <= level-0.02, slope <= 0.9,
      //    level - terrain max <= 1.5 (MAX_ABOVE_GROUND) and level >= local min.
      // The foundation keeps its own deep terrain-following skirt down to
      // local lowest ground - 0.6 m.
      if (act.params.top !== undefined) {
        const requested = Number(act.params.top);
        if (!finite(requested)) return { ok: false, reason: 'bad_position' };
        const rule = foundationTopRule(poly, x, z, requested, heightAt, w.builds.values());
        if (!rule.ok) {
          if (rule.reason === 'no_terrain_support') return { ok: false, reason: 'no_terrain_support' };
          return { ok: false, reason: 'bad_ground_fit', detail: rule.detail || { fit: rule.fit } };
        }
        top = rule.top; bottom = rule.fit.low - FOUND_SINK;
      } else {
        // Free-aimed foundation (BaseManager build orders / direct action): a
        // grounded bot follows the same player local-terrain rule. Synthetic
        // fixtures that place a bot at a non-terrain height (unit probes) keep
        // the aim-height fallback used by build orders with a supplied aim.
        const fit = foundationTerrainFit(poly, heightAt);
        if (fit.ok && Math.abs((Number(p.y) || 0) - fit.high) <= 1.2) { top = fit.nominal; bottom = fit.low - FOUND_SINK; }
        else { top = p.y + FOUND_RISE; bottom = p.y - FOUND_SINK; topRule = 'synthetic'; }
      }
      const point = [x, top, z];
      const near = this._nearTarget(rec, point, BUILD_REACH);
      if (near) return { ok: false, reason: near };
      for (const b of w.builds.values()) {
        const bp = b.d && b.d.poly;
        if (bp && polysOverlap(poly, bp)) return { ok: false, reason: 'overlaps_build' };
      }
      // A foundation may not rise through or under ANY living body (including
      // the builder's own feet / a bot standing at the same level): real
      // footprint polygon vs the player body circle, all bodies, no |dy|<2
      // shortcut. The worker runner walks to a clear stance before building.
      { const bh = this._bodyConflict([poly], bottom, top); if (bh) return { ok: false, reason: 'overlaps_entity', detail: { by: bh.id || null } }; }
      // Tool Cupboard protection: a covering cupboard requires this bot's
      // stable id in its authorized list (same check as human build:add).
      const fgate = typeof this.room._cupboardGate === 'function' ? this.room._cupboardGate(rec.id, x, z) : null;
      if (fgate) return { ok: false, reason: fgate };
      act.data = { piece, x, z, yaw, poly, foundation: true, top, bottom, topRule };
      return { ok: true, windupMs: 650, durationMs: 650 };
    }
    const host = this._ownedBuild(rec, act.params.hostUid !== undefined ? act.params.hostUid : act.params.hostNid);
    if (!host) return { ok: false, reason: 'unknown_host' };
    const geo = this._buildGeometry(piece, host, act.params, p);
    if (geo.error) return { ok: false, reason: geo.error };
    let point;
    if (piece === 'wall' || piece === 'wall_window' || piece === 'wall_doorway') {
      point = [geo.E.mid[0], host.d.top - 1, geo.E.mid[1]];
      if (this._edgeOccupied(rec, host, geo)) return { ok: false, reason: 'edge_occupied' };
    } else if (piece === 'floor_sq' || piece === 'floor_tri') {
      point = [geo.x, geo.top - 0.2, geo.z];
      for (const b of w.builds.values()) {
        if ((b.type === 'floor_sq' || b.type === 'floor_tri') && b.d && Math.abs(Number(b.d.top) - geo.top) < 0.01 && Array.isArray(b.d.poly) && polysOverlap(geo.poly, b.d.poly)) return { ok: false, reason: 'overlaps_build' };
      }
    } else {
      point = [geo.descriptor.cx, host.d.top + 1, geo.descriptor.cz];
      for (const b of w.builds.values()) {
        if ((b.type === 'stairs' || b.type === 'l_stairs' || b.type === 'u_stairs') && b.d && Math.abs(Number(b.d.base) - Number(host.d.top)) < 0.01 && Array.isArray(b.d.polys) && Array.isArray(b.d.polys[0]) && Array.isArray(geo.descriptor.polys[0]) && polysOverlap(geo.descriptor.polys[0], b.d.polys[0])) return { ok: false, reason: 'overlaps_build' };
      }
    }
    // No wall/floor/stairs may spawn through ANY living bot/player (including
    // the builder): real footprint polygons/boxes + real body vertical bands.
    { const bh = this._buildBodyConflict(piece, geo); if (bh) return { ok: false, reason: 'overlaps_entity', detail: { by: bh.id || null } }; }
    const near = this._nearTarget(rec, point, BUILD_REACH);
    if (near) return { ok: false, reason: near };
    const bgate = typeof this.room._cupboardGate === 'function' ? this.room._cupboardGate(rec.id, point[0], point[2]) : null;
    if (bgate) return { ok: false, reason: bgate };
    act.data = { piece, foundation: false, hostUid: host.uid, hostNid: host.nid, hostType: host.type, ...geo, point };
    return { ok: true, windupMs: piece === 'wall' || piece === 'wall_window' || piece === 'wall_doorway' ? 600 : 600, durationMs: 600 };
  }

  _impactBuild(rec, act) {
    const d = act.data, p = rec.player, w = this.room.world;
    const piece = act.params.piece;
    if (countInventory(rec, 'build_plan') < 1) return { ok: false, reason: 'missing_build_plan' };
    // Re-check Tool Cupboard authorization at impact (the wind-up is real time).
    const gateX = d.foundation ? d.x : d.point[0], gateZ = d.foundation ? d.z : d.point[2];
    const gate = typeof this.room._cupboardGate === 'function' ? this.room._cupboardGate(rec.id, gateX, gateZ) : null;
    if (gate) return { ok: false, reason: gate };
    const cost = pieces.buildCost(piece, 'wood');
    if (!cost) return { ok: false, reason: 'unsupported_piece' };
    const missing = this._buildMissing(rec, piece);
    if (Object.keys(missing).length) return { ok: false, reason: 'missing_materials', detail: { piece, missing } };
    // Revalidate the live support and occupancy at impact; the wind-up is real
    // time in which a host can be destroyed or another builder can take the spot.
    if (d.foundation) {
      for (const b of w.builds.values()) if (b.d && Array.isArray(b.d.poly) && polysOverlap(d.poly, b.d.poly)) return { ok: false, reason: 'overlaps_build' };
      // A shared/snapped top is only legal while its same-level neighbour is
      // still there (the wind-up is real time): re-run the player rule.
      if (d.topRule !== 'synthetic') {
        const rule = foundationTopRule(d.poly, d.x, d.z, d.top, this._heightAt(), w.builds.values());
        if (!rule.ok) return { ok: false, reason: rule.reason === 'no_terrain_support' ? 'no_terrain_support' : 'bad_ground_fit', detail: rule.detail || { fit: rule.fit } };
      }
      { const bh = this._bodyConflict([d.poly], d.bottom, d.top); if (bh) return { ok: false, reason: 'overlaps_entity', detail: { by: bh.id || null } }; }
      for (const [id, n] of Object.entries(cost)) if (!removeInventory(rec, id, n)) return { ok: false, reason: 'missing_materials' };
      const top = d.top, bottom = d.bottom;
      const nid = rec.nextBuildNid++;
      const descriptor = { type: d.piece, x: d.x, z: d.z, cx: d.x, cz: d.z, yaw: d.yaw, poly: d.poly, top, bottom, minY: bottom, maxY: top };
      const uid = `${rec.id}:b${nid}`;
      const buildRec = { uid, owner: rec.id, nid, type: d.piece, tier: pieces.DEFAULT_TIER, d: descriptor };
      w.builds.set(uid, buildRec);
      this.room.broadcast({ t: 'build:add', ...buildRec });
      return { ok: true, result: { uid, nid, type: d.piece, top, bottom, consumed: { ...cost } } };
    }
    const host = w.builds.get(d.hostUid);
    if (!host || host.nid !== d.hostNid || !this._sameBuildCrew(rec.id, host.owner)) return { ok: false, reason: 'unknown_host' };
    let geoNow = null;
    if (piece === 'wall' || piece === 'wall_window' || piece === 'wall_doorway') {
      const geo = this._buildGeometry(piece, host, act.params, p);
      if (geo.error) return { ok: false, reason: geo.error };
      if (this._edgeOccupied(rec, host, geo)) return { ok: false, reason: 'edge_occupied' };
      d.descriptor = geo.descriptor;
      geoNow = geo;
    } else if (piece === 'floor_sq' || piece === 'floor_tri') {
      const geo = this._buildGeometry(piece, host, act.params, p);
      if (geo.error) return { ok: false, reason: geo.error };
      for (const b of w.builds.values()) if ((b.type === 'floor_sq' || b.type === 'floor_tri') && b.d && Math.abs(Number(b.d.top) - geo.top) < 0.01 && Array.isArray(b.d.poly) && polysOverlap(geo.poly, b.d.poly)) return { ok: false, reason: 'overlaps_build' };
      d.descriptor = geo.descriptor;
      geoNow = geo;
    } else if (piece === 'stairs' || piece === 'l_stairs' || piece === 'u_stairs') {
      const geo = this._buildGeometry(piece, host, act.params, p);
      if (geo.error) return { ok: false, reason: geo.error };
      for (const b of w.builds.values()) if ((b.type === 'stairs' || b.type === 'l_stairs' || b.type === 'u_stairs') && b.d && Math.abs(Number(b.d.base) - Number(host.d.top)) < 0.01 && Array.isArray(b.d.polys) && Array.isArray(geo.descriptor.polys) && polysOverlap(geo.descriptor.polys[0], b.d.polys[0])) return { ok: false, reason: 'overlaps_build' };
      d.descriptor = geo.descriptor;
      geoNow = geo;
    }
    if (geoNow) { const bh = this._buildBodyConflict(piece, geoNow); if (bh) return { ok: false, reason: 'overlaps_entity', detail: { by: bh.id || null } }; }
    for (const [id, n] of Object.entries(cost)) if (!removeInventory(rec, id, n)) return { ok: false, reason: 'missing_materials' };
    const nid = rec.nextBuildNid++;
    const descriptor = JSON.parse(JSON.stringify(d.descriptor));
    descriptor.type = piece;
    const uid = `${rec.id}:b${nid}`;
    const buildRec = { uid, owner: rec.id, nid, type: piece, tier: pieces.DEFAULT_TIER, d: descriptor };
    w.builds.set(uid, buildRec);
    this.room.broadcast({ t: 'build:add', ...buildRec });
    const result = { uid, nid, type: piece, hostUid: d.hostUid, base: descriptor.base !== undefined ? descriptor.base : descriptor.minY, top: descriptor.maxY !== undefined ? descriptor.maxY : descriptor.top, consumed: { ...cost } };
    if (d.edge !== undefined) result.edge = d.edge;
    return { ok: true, result };
  }

  _placeSpec(type) { return blueprints.deploySpec(type) || { shape: 'box', width: 1, depth: 1, height: 1 }; }

  // First living body (other than ignoreId) whose real footprint/vertical band
  // overlaps a placement candidate. Used by construction to ask a crew member
  // who is standing on a pending placement spot to step aside first.
  placeBodyBlocker(type, x, z, base, yaw, ignoreId = null) {
    const spec = this._placeSpec(type);
    const y0 = base + (Number(spec.baseOffset) || 0), top = y0 + spec.height;
    const box = spec.shape === 'box' ? { x, z, yaw, hx: spec.width / 2, hz: spec.depth / 2 } : null;
    const rBody = FURNITURE_BODY_RADIUS;
    for (const q of this.room.world.players.values()) {
      if (!q || q.alive === false || q.id === ignoreId) continue;
      const qx = Number(q.x), qz = Number(q.z); if (!Number.isFinite(qx) || !Number.isFinite(qz)) continue;
      const py = Number(q.y) || 0;
      if (py >= top - 0.01 || py + BODY_HEIGHT <= y0 + 0.01) continue;
      if (spec.shape === 'circle') { if (Math.hypot(qx - x, qz - z) < spec.radius + rBody - 0.002) return { id: q.id || null }; }
      else if (blueprints.circleHitsOrientedBox(qx, qz, rBody, box)) return { id: q.id || null };
    }
    return null;
  }

  // Real-footprint solid conflict for a deployable placement. Mirrors the
  // client's furniturePlayerClipReason / furnitureColliderClipReason plus the
  // oriented deployable-vs-deployable rules:
  //  - ALL living bodies (including the placer itself) vs the furniture volume;
  //  - existing deployables by their real footprints/vertical bands;
  //  - walls/stairs/foundations/other furniture colliders by the 12 mm-inset
  //    real footprint and vertical band (a slab under the piece only touches).
  // Doors live inside their doorway wall, so their structure clip is skipped;
  // their real 1.42 x 0.09 x 2.04 panel still blocks living bodies.
  _placeSolidConflict(type, x, z, base, yaw, ignoreDeployUid = null) {
    const spec = this._placeSpec(type), w = this.room.world;
    const doorLike = isDoorType(type);
    const y0 = base + (Number(spec.baseOffset) || 0), top = y0 + spec.height;
    const box = spec.shape === 'box' ? { x, z, yaw, hx: spec.width / 2, hz: spec.depth / 2 } : null;
    const rBody = FURNITURE_BODY_RADIUS;
    for (const q of w.players.values()) {
      if (!q || q.alive === false) continue;
      const qx = Number(q.x), qz = Number(q.z); if (!Number.isFinite(qx) || !Number.isFinite(qz)) continue;
      const py = Number(q.y) || 0;
      if (py >= top - 0.01 || py + BODY_HEIGHT <= y0 + 0.01) continue;
      if (spec.shape === 'circle') { if (Math.hypot(qx - x, qz - z) < spec.radius + rBody - 0.002) return { reason: 'overlaps_entity', by: q.id || null }; }
      else if (blueprints.circleHitsOrientedBox(qx, qz, rBody, box)) return { reason: 'overlaps_entity', by: q.id || null };
    }
    if (doorLike) return null;
    for (const other of w.deployables.values()) {
      if (!other || other.uid === ignoreDeployUid || other.type === 'ladder') continue;
      const osp = this._placeSpec(other.type), od = other.data || {};
      const ob = Number(od.base) || 0, oy0 = ob + (Number(osp.baseOffset) || 0), otop = oy0 + osp.height;
      if (oy0 >= top - 0.002 || otop <= y0 + 0.002) continue;
      const ox = Number(od.x) || 0, oz = Number(od.z) || 0, oyaw = Number(od.yaw) || 0;
      if (spec.shape === 'circle' && osp.shape === 'circle') {
        if (Math.hypot(ox - x, oz - z) < spec.radius + osp.radius - 0.002) return { reason: 'overlaps_deployable', by: other.uid };
      } else if (spec.shape === 'circle') {
        if (blueprints.circleHitsOrientedBox(x, z, spec.radius, { x: ox, z: oz, yaw: oyaw, hx: osp.width / 2, hz: osp.depth / 2 })) return { reason: 'overlaps_deployable', by: other.uid };
      } else if (osp.shape === 'circle') {
        if (blueprints.circleHitsOrientedBox(ox, oz, osp.radius, box)) return { reason: 'overlaps_deployable', by: other.uid };
      } else if (blueprints.boxesOverlap(box, { x: ox, z: oz, yaw: oyaw, hx: osp.width / 2, hz: osp.depth / 2 }, 0.03)) return { reason: 'overlaps_deployable', by: other.uid };
    }
    const INSET = 0.012;
    const innerFp = box ? blueprints.orientedFootprint(x, z, yaw, Math.max(0.05, spec.width - 2 * INSET), Math.max(0.05, spec.depth - 2 * INSET)) : null;
    const cr = spec.shape === 'circle' ? Math.max(0.05, spec.radius - INSET) : 0;
    for (const b of w.builds.values()) {
      if (!b || !b.d) continue;
      const bd = b.d, polys = Array.isArray(bd.polys) && bd.polys.length ? bd.polys : (Array.isArray(bd.poly) ? [bd.poly] : []);
      if (!polys.length) continue;
      let bmin, bmax;
      if (b.type === 'foundation_sq' || b.type === 'foundation_tri') { bmin = Number(bd.bottom) || Number(bd.minY); bmax = Number(bd.top); }
      else if (b.type === 'wall' || b.type === 'wall_window' || b.type === 'wall_doorway') { bmin = Number(bd.base); bmax = Number(bd.top); }
      else if (b.type === 'floor_sq' || b.type === 'floor_tri') { bmax = Number(bd.top) !== undefined && Number.isFinite(Number(bd.top)) ? Number(bd.top) : Number(bd.maxY); bmin = Number.isFinite(Number(bd.minY)) ? Number(bd.minY) : bmax - 0.2; }
      else { bmin = Number(bd.base); bmax = Number.isFinite(Number(bd.maxY)) ? Number(bd.maxY) : bmin + 3; }
      if (!Number.isFinite(bmin) || !Number.isFinite(bmax)) continue;
      if (bmax <= y0 + 0.002 || bmin >= top - 0.002) continue;
      for (const poly of polys) {
        if (!Array.isArray(poly) || poly.length < 3) continue;
        if (spec.shape === 'circle') { if (blueprints.circleOverlapsPoly(x, z, cr, poly)) return { reason: 'overlaps_build', by: b.uid }; }
        else if (blueprints.convexPolysOverlap(innerFp, poly)) return { reason: 'overlaps_build', by: b.uid };
      }
    }
    return null;
  }

  _preparePlace(rec, act) {
    const type = act.params.type || act.params.item;
    if (!['chest', 'small_chest', 'furnace', 'sleeping_bag', 'tool_cupboard'].includes(type) && !isDoorType(type)) return { ok: false, reason: 'unsupported_deployable' };
    if (countInventory(rec, type) < 1) return { ok: false, reason: 'item_not_in_inventory' };
    const w = this.room.world;
    const door = isDoorType(type);
    const rawHost = act.params.hostUid !== undefined ? act.params.hostUid : act.params.hostNid;
    const host = rawHost !== undefined && rawHost !== null && rawHost !== '' ? this._ownedBuild(rec, rawHost) : null;
    let x, z, yaw, base, hostNid = null, hostType = 'ground';
    const spec = this._placeSpec(type);
    if (door) {
      if (!host) return { ok: false, reason: 'unknown_host' };
      if (host.type !== 'wall_doorway') return { ok: false, reason: 'invalid_support' };
      x = host.d.mid[0]; z = host.d.mid[1]; yaw = host.d.yaw; base = host.d.base;
      hostNid = host.nid; hostType = host.type;
    } else if (type === 'sleeping_bag' && !host) {
      // Sleeping bag accepts bare ground as well as foundations/floors. The
      // authoritative ground height comes from the shared terrain sampler.
      x = Number(act.params.x); z = Number(act.params.z); yaw = finite(act.params.yaw) ? Number(act.params.yaw) : 0;
      if (!finite(x) || !finite(z)) return { ok: false, reason: 'bad_position' };
      const heightAt = this.runtime.worldView && this.runtime.worldView.heightAt;
      const ground = typeof heightAt === 'function' ? Number(heightAt(x, z)) : NaN;
      if (!Number.isFinite(ground) || ground <= 0.2) return { ok: false, reason: 'invalid_ground' };
      base = finite(act.params.base) ? Number(act.params.base) : ground;
      if (Math.abs(base - ground) > 0.25) return { ok: false, reason: 'invalid_ground' };
    } else {
      if (!host) return { ok: false, reason: 'unknown_host' };
      if (!['foundation_sq', 'foundation_tri', 'floor_sq', 'floor_tri'].includes(host.type)) return { ok: false, reason: 'invalid_support' };
      x = Number(act.params.x); z = Number(act.params.z); yaw = finite(act.params.yaw) ? Number(act.params.yaw) : 0; base = host.d.top;
      if (!finite(x) || !finite(z) || !Array.isArray(host.d.poly) || !pointInPoly(x, z, host.d.poly)) return { ok: false, reason: 'outside_support' };
      // Player furnitureSupportReason: every real footprint corner must sit on
      // the supporting slab (circle colliders wholly inside it).
      if (spec.shape === 'circle') {
        for (let k = 0; k < host.d.poly.length; k++) {
          const a = host.d.poly[k], b = host.d.poly[(k + 1) % host.d.poly.length];
          const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
          let t = l2 > 1e-12 ? ((x - a[0]) * dx + (z - a[1]) * dz) / l2 : 0; t = Math.max(0, Math.min(1, t));
          if (Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t)) < spec.radius - 0.002) return { ok: false, reason: 'overhangs_support' };
        }
      } else {
        for (const [vx, vz] of blueprints.orientedFootprint(x, z, yaw, spec.width, spec.depth)) if (!pointInPoly(vx, vz, host.d.poly)) return { ok: false, reason: 'overhangs_support' };
      }
      hostNid = host.nid; hostType = host.type;
    }
    if (type === 'tool_cupboard') {
      // Same foundation/floor-only + 100 m spacing rules as the human op.
      if (!host || !['foundation_sq', 'foundation_tri', 'floor_sq', 'floor_tri'].includes(host.type)) return { ok: false, reason: 'not_on_foundation' };
      if (typeof this.room._validCupboardPlacement === 'function') {
        const valid = this.room._validCupboardPlacement({ x, z, yaw, base });
        if (!valid.ok) return { ok: false, reason: valid.reason || 'not_on_foundation' };
      }
      if (typeof this.room._cupboardSpacingConflict === 'function' && this.room._cupboardSpacingConflict(x, z)) return { ok: false, reason: 'cupboard_too_close' };
    }
    // Real footprints and vertical bands: living bodies (the placer included),
    // other deployables and structural colliders. No self-exemption, no
    // |dy|<2 shortcut, no after-the-fact push-out.
    const solid = this._placeSolidConflict(type, x, z, base, yaw);
    if (solid) return { ok: false, reason: solid.reason, detail: { by: solid.by || null } };
    // Tool Cupboard protection: exactly the same covering-cupboard check as the
    // human deploy:add/build:add ops (no owner bypass for bots).
    const gate = typeof this.room._cupboardGate === 'function' ? this.room._cupboardGate(rec.id, x, z) : null;
    if (gate) return { ok: false, reason: gate };
    const point = [x, base + 0.5, z];
    const near = this._nearTarget(rec, point, FURNACE_REACH);
    if (near) return { ok: false, reason: near };
    act.data = { type, hostUid: host ? host.uid : null, hostNid, hostType, x, z, yaw, base };
    return { ok: true, windupMs: 450, durationMs: 450 };
  }
  _impactPlace(rec, act) {
    const d = act.data, w = this.room.world;
    if (countInventory(rec, d.type) < 1) return { ok: false, reason: 'item_not_in_inventory' };
    // Re-check the live Tool Cupboard gate at impact; the wind-up is real time.
    const gate = typeof this.room._cupboardGate === 'function' ? this.room._cupboardGate(rec.id, d.x, d.z) : null;
    if (gate) return { ok: false, reason: gate };
    const host = d.hostUid ? w.builds.get(d.hostUid) : null;
    if (d.hostUid && (!host || host.nid !== d.hostNid || !this._sameBuildCrew(rec.id, host.owner))) return { ok: false, reason: 'unknown_host' };
    if (isDoorType(d.type) && (!host || host.type !== 'wall_doorway')) return { ok: false, reason: 'invalid_support' };
    if (!isDoorType(d.type) && d.type !== 'sleeping_bag' && !host) return { ok: false, reason: 'invalid_support' };
    if (d.type === 'tool_cupboard') {
      if (!host || !['foundation_sq', 'foundation_tri', 'floor_sq', 'floor_tri'].includes(host.type)) return { ok: false, reason: 'not_on_foundation' };
      if (typeof this.room._validCupboardPlacement === 'function') {
        const valid = this.room._validCupboardPlacement({ x: d.x, z: d.z, yaw: d.yaw, base: d.base });
        if (!valid.ok) return { ok: false, reason: valid.reason || 'not_on_foundation' };
      }
      if (typeof this.room._cupboardSpacingConflict === 'function' && this.room._cupboardSpacingConflict(d.x, d.z)) return { ok: false, reason: 'cupboard_too_close' };
    }
    // Revalidate live bodies + colliders at impact; the wind-up is real time in
    // which a bot can walk into the footprint. The placement is refused, never
    // resolved by pushing the placer out afterwards.
    const solid = this._placeSolidConflict(d.type, d.x, d.z, d.base, d.yaw);
    if (solid) return { ok: false, reason: solid.reason, detail: { by: solid.by || null } };
    const nid = rec.nextDeployNid++;
    const uid = `${rec.id}:e${nid}`;
    let data, state;
    if (isDoorType(d.type)) {
      data = { hostNid: host.nid, x: d.x, z: d.z, base: d.base, yaw: d.yaw, open: false };
    } else {
      data = { hostNid: d.hostNid !== null && d.hostNid !== undefined ? d.hostNid : (host ? host.nid : null), x: d.x, z: d.z, base: d.base, yaw: d.yaw, supportType: d.hostType || (host ? host.type : 'ground') };
      if (d.type === 'furnace') state = furnace.normalizeFurnaceState(null);
      else if (d.type === 'sleeping_bag') { data.name = SLEEPING_BAG_DEFAULT_NAME; data.cooldownUntil = 0; }
    }
    const deployRec = { uid, owner: rec.id, nid, type: d.type, data };
    if (d.type === 'furnace') { deployRec.state = state; deployRec.lastTick = Date.now(); deployRec.lastSetBy = null; deployRec.lastSetSeq = 0; }
    else if (d.type === 'chest' || d.type === 'small_chest') deployRec.state = { items: new Array(CHEST_GRIDS[d.type].cols * CHEST_GRIDS[d.type].rows).fill(null) };
    else if (d.type === 'tool_cupboard') deployRec.authorized = [];
    removeInventory(rec, d.type, 1);
    w.deployables.set(uid, deployRec);
    this.room.broadcast({ t: 'deploy:add', uid, owner: rec.id, nid, type: d.type, data: deployRec.data,
      ...(d.type === 'furnace' ? { state: furnace.cloneFurnaceState(deployRec.state) } : {}),
      ...(deployRec.state && (d.type === 'chest' || d.type === 'small_chest') ? { state: { items: cloneStacks(deployRec.state.items) } } : {}),
      ...(d.type === 'tool_cupboard' ? { authorized: [] } : {}) });
    return { ok: true, result: { uid, nid, type: d.type, hostUid: d.hostUid, data: { ...deployRec.data }, base: d.base } };
  }

  // Authoritative bot self-authorization at a Tool Cupboard. This is the bot
  // equivalent of a human pressing E on the cupboard: any player/bot may add
  // their own stable id; ownership never auto-authorizes. Idempotent.
  _prepareCupboardAuthorize(rec, act) {
    const uid = cleanText(act.params.uid || act.params.cupboardUid, 96, '');
    const target = this.room.world.deployables.get(uid);
    if (!target || target.type !== 'tool_cupboard') return { ok: false, reason: 'unknown_cupboard' };
    const d = target.data || {};
    const point = [Number(d.x) || 0, (Number(d.base) || 0) + 1, Number(d.z) || 0];
    const near = this._nearTarget(rec, point, CONTAINER_REACH);
    if (near) return { ok: false, reason: near };
    act.data = { uid };
    return { ok: true, windupMs: 250, durationMs: 250 };
  }
  _impactCupboardAuthorize(rec, act) {
    const d = act.data, target = this.room.world.deployables.get(d.uid);
    if (!target || target.type !== 'tool_cupboard') return { ok: false, reason: 'unknown_cupboard' };
    const list = Array.isArray(target.authorized) ? target.authorized.slice() : [];
    const already = list.includes(rec.id);
    if (!already) list.push(rec.id);
    target.authorized = list;
    this.room.broadcast({ t: 'cupboard:set', uid: target.uid, authorized: target.authorized.slice(), by: rec.id });
    return { ok: true, result: { uid: target.uid, authorized: true, already, authorizedIds: target.authorized.slice() } };
  }

  _prepareFurnace(rec, act) {
    const target = this._deployable(act.params.uid || act.params.containerUid, ['furnace']);
    if (target.error) return { ok: false, reason: target.error === 'unknown_container' ? 'unknown_furnace' : target.error };
    const f = target.rec, point = [f.data.x, f.data.base + 0.6, f.data.z];
    const near = this._nearTarget(rec, point, FURNACE_REACH);
    if (near) return { ok: false, reason: near };
    const state = f.state;
    if (act.type === 'operate_furnace') {
      const on = act.params.on === undefined ? true : !!act.params.on;
      if (on && state.fuel.count <= 0) return { ok: false, reason: 'no_fuel' };
      act.data = { uid: f.uid, on };
      return { ok: true, windupMs: 250, durationMs: 250 };
    }
    if (act.type === 'load_furnace') {
      const id = act.params.itemId;
      if (!ITEMS[id]) return { ok: false, reason: 'unknown_item' };
      const have = countInventory(rec, id);
      let cap, targetSlot = null, targetKind;
      if (id === 'wood') {
        cap = Math.max(0, FURNACE_WOOD_CAPACITY - state.fuel.count); targetKind = 'fuel';
      } else if (FURNACE_ORE_KINDS.includes(id)) {
        targetKind = 'ore';
        let slot = act.params.slot;
        if (slot === undefined || slot === null) {
          const same = state.ore.findIndex((s) => s && s.id === id && s.count < MAX_STACK);
          const empty = state.ore.findIndex((s) => !s);
          slot = same >= 0 ? same : empty;
        }
        if (!Number.isInteger(slot) || slot < 0 || slot > 1) return { ok: false, reason: 'no_ore_slot' };
        const cur = state.ore[slot];
        if (cur && cur.id !== id) return { ok: false, reason: 'slot_occupied' };
        cap = Math.max(0, MAX_STACK - (cur ? cur.count : 0)); targetSlot = slot;
      } else return { ok: false, reason: 'not_furnace_fuel_or_ore' };
      const count = act.params.count === undefined ? Math.min(have, cap) : Math.floor(Number(act.params.count));
      if (!Number.isSafeInteger(count) || count <= 0) return { ok: false, reason: have <= 0 ? 'insufficient_items' : 'bad_count' };
      if (count > have) return { ok: false, reason: 'insufficient_items' };
      if (count > cap) return { ok: false, reason: 'no_space' };
      act.data = { uid: f.uid, itemId: id, count, targetKind, slot: targetSlot };
      return { ok: true, windupMs: 300, durationMs: 300 };
    }
    // unload_furnace: only take-only output slots can leave into bot inventory.
    const wanted = act.params.itemId || null;
    if (wanted && !ITEMS[wanted]) return { ok: false, reason: 'unknown_item' };
    const plan = [];
    let remaining = act.params.count === undefined ? Infinity : Math.floor(Number(act.params.count));
    if (remaining !== Infinity && (!Number.isSafeInteger(remaining) || remaining <= 0)) return { ok: false, reason: 'bad_count' };
    let total = 0;
    for (let i = 0; i < state.output.length && remaining > 0; i++) {
      const s = state.output[i];
      if (!s || (wanted && s.id !== wanted)) continue;
      const take = Math.min(s.count, remaining);
      plan.push({ slot: i, id: s.id, count: take }); total += take; remaining -= take;
    }
    if (!(total > 0)) return { ok: false, reason: 'insufficient_items' };
    if (act.params.count !== undefined && finite(act.params.count) && total < Math.floor(Number(act.params.count))) return { ok: false, reason: 'insufficient_items' };
    const tmp = { inventory: rec.inventory.map((s) => s ? { ...s } : null) };
    for (const row of plan) {
      if (addInventory(tmp, row.id, row.count) > 0) return { ok: false, reason: 'no_space' };
    }
    act.data = { uid: f.uid, plan };
    return { ok: true, windupMs: 300, durationMs: 300 };
  }
  _broadcastFurnace(f) {
    f.state = furnace.normalizeFurnaceState(f.state);
    f.lastTick = Date.now(); f.lastSetBy = f.owner; f.lastSetSeq = (f.lastSetSeq || 0) + 1;
    this.room.broadcast({ t: 'furnace:set', uid: f.uid, state: furnace.cloneFurnaceState(f.state), by: f.lastSetBy,
      seq: f.lastSetSeq, appliedBy: f.lastSetBy, appliedSeq: f.lastSetSeq });
  }
  _impactFurnace(rec, act) {
    const d = act.data, f = this.room.world.deployables.get(d.uid);
    if (!f || f.type !== 'furnace') return { ok: false, reason: 'unknown_furnace' };
    const state = furnace.normalizeFurnaceState(f.state);
    if (act.type === 'operate_furnace') {
      if (d.on && state.fuel.count <= 0) return { ok: false, reason: 'no_fuel' };
      state.on = d.on; if (d.on) { state.blocked = false; state.stopReason = null; }
      f.state = state; this._broadcastFurnace(f);
      return { ok: true, result: { uid: f.uid, on: f.state.on } };
    }
    if (act.type === 'load_furnace') {
      if (countInventory(rec, d.itemId) < d.count) return { ok: false, reason: 'insufficient_items' };
      if (d.targetKind === 'fuel') {
        const room = Math.max(0, FURNACE_WOOD_CAPACITY - state.fuel.count);
        if (d.count > room) return { ok: false, reason: 'no_space' };
        removeInventory(rec, 'wood', d.count); state.fuel = { id: 'wood', count: state.fuel.count + d.count };
      } else {
        const cur = state.ore[d.slot];
        if (cur && cur.id !== d.itemId) return { ok: false, reason: 'slot_occupied' };
        const room = Math.max(0, MAX_STACK - (cur ? cur.count : 0));
        if (d.count > room) return { ok: false, reason: 'no_space' };
        removeInventory(rec, d.itemId, d.count);
        if (cur) cur.count += d.count; else state.ore[d.slot] = { id: d.itemId, count: d.count };
      }
      f.state = state; this._broadcastFurnace(f);
      return { ok: true, result: { uid: f.uid, loaded: d.itemId, count: d.count, target: d.targetKind, slot: d.slot } };
    }
    // unload_furnace
    for (const row of d.plan) {
      const s = state.output[row.slot];
      if (!s || s.id !== row.id || s.count < row.count) return { ok: false, reason: 'output_changed' };
    }
    const tmp = { inventory: rec.inventory.map((s) => s ? { ...s } : null) };
    for (const row of d.plan) if (addInventory(tmp, row.id, row.count) > 0) return { ok: false, reason: 'no_space' };
    const unloaded = {};
    for (const row of d.plan) {
      const s = state.output[row.slot]; s.count -= row.count;
      if (s.count <= 1e-9) state.output[row.slot] = null;
      addInventory(rec, row.id, row.count);
      unloaded[row.id] = (unloaded[row.id] || 0) + row.count;
    }
    f.state = state; this._broadcastFurnace(f);
    return { ok: true, result: { uid: f.uid, unloaded } };
  }

  _door(rec, act) {
    const d = this._deployable(act.params.uid || act.params.doorUid, pieces.DOOR_TYPES);
    if (d.error) return d;
    const near = this._nearTarget(rec, [d.rec.data.x, d.rec.data.base + 1, d.rec.data.z], DOOR_REACH);
    return near ? { error: near } : d;
  }
  _prepareDoor(rec, act) {
    const target = this._door(rec, act);
    if (target.error) return { ok: false, reason: target.error };
    const door = target.rec;
    if (act.type === 'lock_door') {
      const code = String(act.params.code === undefined ? '' : act.params.code);
      const lock = door.data.lock;
      if (lock && lock.locked) return { ok: false, reason: 'already_locked' };
      if (!/^\d{4}$/.test(code)) return { ok: false, reason: 'bad_code' };
      // An already mounted but unlocked hardware unit only needs its code set;
      // a lock-less door needs one real code_lock item from the bot pack.
      const consume = !lock;
      if (consume && countInventory(rec, 'code_lock') < 1) return { ok: false, reason: 'item_not_in_inventory' };
      const side = finite(act.params.side) ? (Number(act.params.side) < 0 ? -1 : 1) : (lock && lock.side === -1 ? -1 : 1);
      act.data = { uid: door.uid, code, side, consume };
      return { ok: true, windupMs: 400, durationMs: 400 };
    }
    const lock = door.data.lock;
    if (act.type === 'authorize_door') {
      if (!lock || !lock.locked) return { ok: false, reason: 'not_locked' };
      act.data = { uid: door.uid, code: String(act.params.code === undefined ? '' : act.params.code) };
      return { ok: true, windupMs: 300, durationMs: 300 };
    }
    if (act.type === 'unlock_door') {
      if (!lock) return { ok: false, reason: 'no_lock' };
      act.data = { uid: door.uid };
      return { ok: true, windupMs: 350, durationMs: 350 };
    }
    const open = act.params.open === undefined ? true : !!act.params.open;
    if (lock && lock.locked && !(Array.isArray(lock.authorized) && lock.authorized.includes(rec.id))) return { ok: false, reason: 'locked' };
    if (lock && !lock.locked) return { ok: false, reason: 'needs_code' };
    act.data = { uid: door.uid, open };
    return { ok: true, windupMs: 280, durationMs: 280 };
  }
  _impactDoor(rec, act) {
    const d = act.data, door = this.room.world.deployables.get(d.uid);
    if (!door || !isDoorType(door.type)) return { ok: false, reason: 'unknown_door' };
    if (act.type === 'lock_door') {
      if (door.data.lock && door.data.lock.locked) return { ok: false, reason: 'already_locked' };
      if (d.consume && countInventory(rec, 'code_lock') < 1) return { ok: false, reason: 'item_not_in_inventory' };
      if (d.consume) removeInventory(rec, 'code_lock', 1);
      door.data.lock = { locked: true, code: d.code, authorized: [rec.id], side: d.side };
      this.room.broadcast({ t: 'lock:set', uid: door.uid, lock: { ...door.data.lock, authorized: door.data.lock.authorized.slice() }, by: rec.id });
      door.data.open = false;
      return { ok: true, result: { uid: door.uid, locked: true, side: d.side, authorized: [rec.id] } };
    }
    const lock = door.data.lock;
    if (act.type === 'authorize_door') {
      if (!lock || !lock.locked) return { ok: false, reason: 'not_locked' };
      if (d.code !== lock.code) {
        // Same wrong-code damage as the human op: 10 authoritative damage once.
        const p = rec.player;
        if (p.health > 0) {
          const applied = Math.min(p.health, 10);
          p.health = Math.max(0, p.health - 10);
          if (p.health <= 0) { p.health = 0; p.alive = false; p.diedAt = Date.now(); }
          this.room.broadcast({ t: 'lock:zap', uid: door.uid, by: rec.id, target: rec.id, damage: applied, health: p.health, alive: p.alive, diedAt: p.diedAt || null });
          this.room.broadcast({ t: 'player:state', state: { ...p } });
        }
        return { ok: false, reason: 'wrong_code' };
      }
      if (!lock.authorized.includes(rec.id)) lock.authorized.push(rec.id);
      this.room.broadcast({ t: 'lock:set', uid: door.uid, lock: { ...lock, authorized: lock.authorized.slice() }, by: rec.id, authorizedBy: rec.id });
      return { ok: true, result: { uid: door.uid, authorized: lock.authorized.slice() } };
    }
    if (act.type === 'unlock_door') {
      if (!lock) return { ok: false, reason: 'no_lock' };
      lock.locked = false; lock.code = null; lock.authorized = [];
      this.room.broadcast({ t: 'lock:set', uid: door.uid, lock: { ...lock, authorized: [] }, by: rec.id });
      return { ok: true, result: { uid: door.uid, locked: false } };
    }
    if (lock && lock.locked && !lock.authorized.includes(rec.id)) return { ok: false, reason: 'locked' };
    if (lock && !lock.locked) return { ok: false, reason: 'needs_code' };
    door.data.open = d.open;
    this.room.broadcast({ t: 'door:set', uid: door.uid, open: door.data.open, by: rec.id });
    return { ok: true, result: { uid: door.uid, open: door.data.open } };
  }

  _preparePlantC4(rec, act) {
    if (countInventory(rec, 'c4') < 1) return { ok: false, reason: 'item_not_in_inventory', detail: { item: 'c4' } };
    const kind = act.params.targetKind, uid = String(act.params.targetUid || '');
    if (kind !== 'build' && kind !== 'door') return { ok: false, reason: 'bad_c4_target_kind' };
    const w = this.room.world;
    if (kind === 'build') {
      const b = w.builds.get(uid); if (!b || !b.d) return { ok: false, reason: 'unknown_breach_target' };
      const d = b.d, mid = Array.isArray(d.mid) ? d.mid : [Number(d.x) || Number(d.cx) || 0, Number(d.z) || Number(d.cz) || 0];
      const point = [mid[0], finite(d.base) ? Number(d.base) + 1.2 : (Number(d.top) + Number(d.bottom)) / 2, mid[1]];
      const near = this._nearTarget(rec, point, BUILD_REACH, 0.2); if (near) return { ok: false, reason: near };
      act.data = { kind, uid, point, index: w.builds.size };
    } else {
      const d = w.deployables.get(uid); if (!d || !isDoorType(d.type)) return { ok: false, reason: 'unknown_breach_target' };
      const point = [Number(d.data.x), Number(d.data.base) + 0.8, Number(d.data.z)];
      const near = this._nearTarget(rec, point, DOOR_REACH, 0.2); if (near) return { ok: false, reason: near };
      act.data = { kind, uid, point };
    }
    return { ok: true, windupMs: 650, durationMs: 650 };
  }

  _impactPlantC4(rec, act) {
    const d = act.data, w = this.room.world;
    if (countInventory(rec, 'c4') < 1) return { ok: false, reason: 'item_not_in_inventory' };
    if (d.kind === 'build' ? !w.builds.has(d.uid) : (!w.deployables.get(d.uid) || !isDoorType(w.deployables.get(d.uid).type))) return { ok: false, reason: 'breach_target_gone' };
    removeInventory(rec, 'c4', 1);
    rec.c4Seq = (rec.c4Seq || 0) + 1;
    const uid = `${rec.id}:c4-${rec.c4Seq}`, now = Date.now();
    const recDrop = { uid, owner: rec.id, id: 'c4', count: 1, pos: d.point.slice(), quat: [0, 0, 0, 1], sleeping: true, stuck: true,
      c4Armed: true, c4TargetKind: d.kind, c4TargetUid: d.uid, c4EndsAt: now + rules.C4_FUSE_MS };
    w.drops.set(uid, recDrop);
    this.room.broadcast({ t: 'drop:add', rec: { ...recDrop, pos: recDrop.pos.slice(), quat: recDrop.quat.slice() } });
    this.room.broadcast({ t: 'c4:armed', uid, targetKind: d.kind, targetUid: d.uid, endsAt: recDrop.c4EndsAt, by: rec.id });
    this.room.changed(true);
    return { ok: true, result: { uid, targetKind: d.kind, targetUid: d.uid, endsAt: recDrop.c4EndsAt } };
  }

  _impact(rec, act) {
    switch (act.type) {
      case 'equip': return this._impactEquip(rec, act);
      case 'gather': return this._impactGather(rec, act);
      case 'pick_hemp': return this._impactHemp(rec, act);
      case 'pick_berry': return this._impactBerryPick(rec, act);
      case 'eat': return this._impactEat(rec, act);
      case 'tool_attack': return this._impactToolAttack(rec, act);
      case 'craft': return this._impactCraft(rec, act);
      case 'deposit':
      case 'withdraw': return this._impactTransfer(rec, act);
      case 'pickup': return this._impactPickup(rec, act);
      case 'build': return this._impactBuild(rec, act);
      case 'place': return this._impactPlace(rec, act);
      case 'cupboard_authorize': return this._impactCupboardAuthorize(rec, act);
      case 'load_furnace':
      case 'operate_furnace':
      case 'unload_furnace': return this._impactFurnace(rec, act);
      case 'lock_door':
      case 'authorize_door':
      case 'unlock_door':
      case 'open_door': return this._impactDoor(rec, act);
      case 'plant_c4': return this._impactPlantC4(rec, act);
      default: return { ok: false, reason: 'unknown_action' };
    }
  }

  tick(dt) {
    const sec = clampNum(dt, 0, 1, 0);
    if (!(sec > 0)) return;
    this.nowMs += sec * 1000;
    for (const act of [...this.active.values()]) {
      const rec = this.runtime.get(act.botId);
      if (!rec || rec.player.alive === false || !(rec.player.health > 0)) {
        if (rec) this._refundCraft(rec, act);
        this._finish(rec, act, 'cancelled', rec ? 'dead' : 'removed');
        continue;
      }
      const p = rec.player;
      act.elapsedMs = Math.min(act.durationMs, act.elapsedMs + sec * 1000);
      if ((act.type === 'gather' || act.type === 'tool_attack') && p.swing) {
        p.swing = { tool: act.data.tool, t: clampNum(act.elapsedMs / act.durationMs, 0, 1, 0) };
        this._broadcastState(rec);
      }
      if (!act.impactDone && act.elapsedMs + 1e-7 >= act.windupMs) {
        act.impactDone = true;
        let outcome;
        try { outcome = this._impact(rec, act); }
        catch (e) { outcome = { ok: false, reason: 'action_error' }; }
        if (!outcome || !outcome.ok) {
          if (act.type === 'craft') this._refundCraft(rec, act);
          this.room.changed(true);
          this._finish(rec, act, 'failed', (outcome && outcome.reason) || 'failed', outcome);
          continue;
        }
        act.result = outcome.result !== undefined ? outcome.result : null;
        this.room.changed(true);
      }
      if (act.elapsedMs + 1e-7 >= act.durationMs) this._finish(rec, act, 'done', null, act.result);
    }
  }

  _finish(rec, act, status, reason, result) {
    if (this.active.get(act.botId) === act) this.active.delete(act.botId);
    act.status = status; act.reason = reason || null;
    if (result !== undefined) act.result = result;
    if (status === 'done') this.stats.completed++; else if (status === 'failed') this.stats.failed++; else this.stats.cancelled++;
    if (rec) {
      if (rec.player.swing) rec.player.swing = null;
      rec.player.moving = false; rec.player.speed = 0;
      this._broadcastState(rec);
    }
    this.runtime.record('action:' + status, { botId: act.botId, actionId: act.id, action: act.type, reason: act.reason || null });
  }

  cancel(botId, reason = 'cancelled') {
    const rec = this.runtime.get(botId);
    const act = this.active.get(String(botId));
    if (!act) return { ok: false, reason: 'not_busy' };
    if (rec) this._refundCraft(rec, act);
    this._finish(rec, act, 'cancelled', reason);
    return { ok: true, id: act.id, status: 'cancelled', reason };
  }
}

module.exports = {
  ActionRuntime, countInventory, removeInventory, addInventory, inventoryCapacity,
  storageCount, storageCapacity, storageAdd, storageRemove, storageClone,
  foundationPoly, polyEdges, edgeRect, pointInPoly, polysOverlap, polygonDistance,
  deployRadius, CHOP_REACH, CONTAINER_REACH, FURNACE_REACH, BUILD_REACH, DOOR_REACH,
  foundationTerrainFit, foundationTopRule, bodyVerticalOverlap, bodyHitsPolys,
  placeSelfClearance, placeStandoff,
  BODY_RADIUS, BODY_HEIGHT, FURNITURE_BODY_RADIUS, MAX_ABOVE_GROUND, MAX_FOUNDATION_SLOPE, NEAR_FOUNDATION_RANGE,
};
