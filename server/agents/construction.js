'use strict';
// Slice B — blueprint to physical construction.
//
// A ConstructionSite is an intention: a validated generated blueprint plus a
// world placement, owner and known resource sources. It never stamps a build
// or deployable into the world. Everything physical happens through the normal
// WorkerRunner steps -> ActionRuntime build/place/craft/gather/furnace actions
// (which consume real inventory and enforce range, support, ownership, cost
// and overlap rules).
//
// The ledger is a projection of world truth. On every tick target parts are
// matched to actual owned world.builds records by geometry, required slots to
// actual deployables by world pose, and delivered stock is read from the real
// installed chest(s). Blueprint labels are never trusted as progress. Claims
// are short-lived JobBoard/WorkerRunner orders; derived paths are never saved.
//
// Scope: one builder/owner per site and known/provisioned raw sources. This is
// not organic resource discovery, multi-builder ownership or a general planner.
const rules = require('../../shared/game-rules');
const pieces = require('../../shared/building-pieces');
const config = require('../config');
const terrain = require('../../shared/terrain-height');
const blueprints = require('../base-blueprints');
const { ProductionPlanner } = require('./production');
const { countInventory, BUILD_REACH, DOOR_REACH, FURNACE_REACH, polygonDistance } = require('./actions');
const { buildLayout } = require('./worker');

const WALLS = new Set(['wall', 'wall_window', 'wall_doorway']);
const STAIRS = new Set(['stairs', 'l_stairs', 'u_stairs']);
const CHESTS = new Set(['chest', 'small_chest']);
const KEEP_CARRIED = new Set(['axe', 'pickaxe', 'build_plan']);
const TREE_WOOD = rules.TREE_WOOD_PER_HIT;
const NODE_HITS = rules.RESOURCE_NODE_HITS;
const APPROACH_REASONS = new Set(['no_approach', 'navigation_failed', 'navigation_lost', 'navigation_replaced', 'goal_blocked', 'goal_not_walkable', 'goal_level_missing', 'out_of_range', 'not_facing', 'blocked']);

const clone = (v) => JSON.parse(JSON.stringify(v));
const near = (a, b, eps = 0.03) => Number.isFinite(Number(a)) && Number.isFinite(Number(b)) && Math.abs(Number(a) - Number(b)) <= eps;
const angleDiff = (a, b) => { let d = (Number(a) || 0) - (Number(b) || 0); while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return Math.abs(d); };
const addCounts = (dst, src, sign = 1) => { for (const [id, n] of Object.entries(src || {})) { if (!(n > 0)) continue; const v = (dst[id] || 0) + sign * n; if (v > 1e-9) dst[id] = Math.round(v * 1e6) / 1e6; else delete dst[id]; } return dst; };
const inventoryCounts = (rec) => { const out = {}; if (!rec || !Array.isArray(rec.inventory)) return out; for (const s of rec.inventory) if (s && rules.ITEMS[s.id] && s.count > 0) out[s.id] = (out[s.id] || 0) + s.count; return out; };
const storageCounts = (rec) => { const out = {}; const items = rec && rec.state && Array.isArray(rec.state.items) ? rec.state.items : []; for (const s of items) if (s && s.id && s.count > 0) out[s.id] = (out[s.id] || 0) + s.count; return out; };
const validTargetType = (slot) => Array.isArray(slot.accepts) && rules.ITEMS[slot.accepts[0]] ? slot.accepts[0] : null;

function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1], xj = poly[j][0], zj = poly[j][1];
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) inside = !inside;
  }
  return inside;
}
function pointSegDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  let t = l2 > 1e-12 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}
function pointPolyDist(x, z, poly) {
  if (pointInPoly(x, z, poly)) return 0;
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; best = Math.min(best, pointSegDist(x, z, a[0], a[1], b[0], b[1])); }
  return best;
}

// Pure terrain fit for any generated single- or multi-storey target. This is
// the SAME rule /basegen uses (planBlueprintSiteAtYaw / planBlueprintSite in
// commands.js, which /builddemo calls with live room obstacles):
//  - one shared finished floor level, baseY = highest sampled ground + 0.3;
//  - global sampled relief up to rules.FOUNDATION_MAX_RELIEF (4.5 m);
//  - each foundation gets its own deep skirt down to localLow - 0.6 m;
//  - every foundation footprint and every entrance approach is dry/in bounds,
//    and every entrance's first two 3-sample rows are checked for the 0.55 m
//    step-over (rise <= 0.54) and not being buried (rise >= -0.12).
// options.blockers (optional circles) additionally reject foundations or
// approach samples they overlap, mirroring /basegen's obstacle preflight.
function fitBlueprintToSite(blueprint, target, options = {}) {
  const sampler = typeof options.sampler === 'function' ? options.sampler : terrain.sampleTerrain;
  const limit = terrain.WORLD_SIZE / 2 - 4;
  const preferred = Number.isFinite(Number(options.preferYaw)) ? Number(options.preferYaw) : 0;
  const blockers = Array.isArray(options.blockers) ? options.blockers.filter((b) => b && Number.isFinite(Number(b.x)) && Number.isFinite(Number(b.z))) : [];
  const tx = Number(target && target.x), tz = Number(target && target.z);
  if (!Number.isFinite(tx) || !Number.isFinite(tz)) return { ok: false, reason: 'bad target position' };
  const rise = blueprints._internals.foundRise, maxRelief = rules.FOUNDATION_MAX_RELIEF;
  function tryYaw(yaw) {
    const placement = { x: tx, z: tz, yaw };
    const geo = blueprints.worldGeometry(blueprint, placement);
    let peak = -Infinity, low = Infinity;
    const foundationBottoms = {};
    for (const f of geo.foundations) {
      const xs = f.poly.map((p) => p[0]), zs = f.poly.map((p) => p[1]);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
      if (minX < -limit || maxX > limit || minZ < -limit || maxZ > limit) return { ok: false, reason: 'The base would extend outside the island.' };
      const samples = f.poly.slice();
      for (let x = minX; x <= maxX + 1e-6; x += 0.4) for (let z = minZ; z <= maxZ + 1e-6; z += 0.4) {
        if (pointInPoly(x, z, f.poly) || pointPolyDist(x, z, f.poly) < 0.03) samples.push([x, z]);
      }
      let localLow = Infinity;
      for (const [x, z] of samples) {
        const h = Number(sampler(x, z));
        if (!Number.isFinite(h) || h <= 0.2) return { ok: false, reason: 'The foundations would be underwater or on the shoreline.' };
        if (h > peak) peak = h; if (h < low) low = h; if (h < localLow) localLow = h;
      }
      foundationBottoms[f.partId] = localLow - 0.6;
      for (const b of blockers) {
        const radius = Number.isFinite(Number(b.radius)) ? Number(b.radius) : 0.6;
        if (pointPolyDist(Number(b.x), Number(b.z), f.poly) < radius + 0.08) return { ok: false, reason: 'a tree or resource node is in the way of the foundations.' };
      }
    }
    if (!Number.isFinite(peak) || peak - low > maxRelief + 1e-9) return { ok: false, reason: 'The ground is too steep for one shared floor level here (height range ' + (Number.isFinite(peak) ? (peak - low).toFixed(2) : '?') + ' m).' };
    const baseY = peak + rise;
    let maxRise = -Infinity;
    const seen = new Map();
    for (const p of geo.approach) {
      if (Math.abs(p.x) > limit || Math.abs(p.z) > limit) return { ok: false, reason: 'An entrance path would extend outside the island.' };
      const h = Number(sampler(p.x, p.z));
      if (!Number.isFinite(h) || h <= 0.2) return { ok: false, reason: 'An entrance would open onto water or shore.' };
      const idx = seen.get(p.entranceId) || 0; seen.set(p.entranceId, idx + 1);
      if (idx < 6) {
        const head = baseY - h;
        if (head > maxRise) maxRise = head;
        if (head > 0.54 + 1e-9) return { ok: false, reason: 'A doorway opens onto ground too far below its threshold for the 0.55 m step-over.' };
        if (head < -0.12) return { ok: false, reason: 'A doorway is buried below higher ground.' };
      }
      for (const b of blockers) {
        const radius = Number.isFinite(Number(b.radius)) ? Number(b.radius) : 0.6;
        if (Math.hypot(p.x - Number(b.x), p.z - Number(b.z)) < radius + 0.32) return { ok: false, reason: 'a tree or resource node is blocking an entrance approach.' };
      }
    }
    placement.baseY = baseY; placement.foundationBottoms = foundationBottoms;
    return { ok: true, yaw, baseY, peak, low, maxRise, placement, geometry: geo };
  }
  let lastReason = 'no valid foundation site for this blueprint at that spot';
  const first = tryYaw(preferred); if (first.ok) return first; lastReason = first.reason;
  const candidates = [];
  for (let i = 1; i <= 8; i++) for (const yaw of [preferred + i * Math.PI / 8, preferred - i * Math.PI / 8]) {
    const c = tryYaw(yaw);
    if (c.ok) candidates.push(c); else lastReason = c.reason;
  }
  if (!candidates.length) return { ok: false, reason: lastReason };
  candidates.sort((a, b) => a.maxRise - b.maxRise || Math.abs(a.yaw - preferred) - Math.abs(b.yaw - preferred));
  return candidates[0];
}

// Total raw/material demand of a whole blueprint from the one shared recipe and
// build-cost tables. Pure computation; no world mutation and no item minting.
function blueprintDemand(blueprint) {
  const wanted = { build_plan: 1 };
  for (const part of blueprint.parts) for (const [item, n] of Object.entries(pieces.buildCost(part.type, 'wood') || {})) wanted[item] = (wanted[item] || 0) + n;
  for (const slot of blueprint.slots) if (slot.required) { const t = validTargetType(slot); if (t) wanted[t] = (wanted[t] || 0) + 1; }
  const plan = new ProductionPlanner({ stock: {} }).plan(wanted);
  return { items: wanted, rawNeeds: plan.rawNeeds, operations: plan.operations, gaps: plan.gaps, ok: plan.ok };
}

class ConstructionRuntime {
  constructor(runtime) {
    this.runtime = runtime;
    this.room = runtime.room;
    this.sites = new Map();
    this.nextSiteSeq = 1;
    this.stats = { sitesCreated: 0, sitesCompleted: 0, ordersStarted: 0, ordersDone: 0, ordersFailed: 0 };
  }
  reset() { this.sites.clear(); this.nextSiteSeq = 1; this.stats = { sitesCreated: 0, sitesCompleted: 0, ordersStarted: 0, ordersDone: 0, ordersFailed: 0 }; }
  get(id) { return this.sites.get(String(id)) || null; }
  list() { return [...this.sites.values()]; }

  _event(site, type, data = {}) {
    site.ledger.events.push({ type, at: Date.now(), ...data });
    if (site.ledger.events.length > 60) site.ledger.events.shift();
  }

  _initLedger(site) {
    site.ledger = { parts: {}, slots: {}, delivered: {}, carried: {}, stock: {}, claims: {}, navigationBlocks: {}, skipUntil: {},
      failures: [], events: [], required: null, remaining: null, lastError: null, reconciledAt: 0, removals: [], deliveredUid: null };
    for (const part of site.blueprint.parts) site.ledger.parts[part.id] = { state: 'planned', uid: null, type: part.type, role: part.role, storey: part.storey, everInstalled: false };
    for (const slot of site.blueprint.slots) if (slot.required) { const t = validTargetType(slot); site.ledger.slots[slot.id] = { state: 'planned', uid: null, type: t, role: slot.role || slot.category || 'slot', everInstalled: false }; }
  }

  normalizeSources(raw, storedCatalog = null) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const trees = Array.isArray(src.trees) ? [...new Set(src.trees.map(Number).filter((n) => Number.isSafeInteger(n) && n >= 0))].slice(0, 200) : [];
    const resources = Array.isArray(src.resources) ? [...new Set(src.resources.map((s) => String(s)))].slice(0, 200) : [];
    // "Known sites" are backed by the shared WorldView catalog. Registering a
    // known physical site is the Slice B allowance; it is not discovery and
    // never creates an item or world record.
    const view = this.runtime.worldView;
    const catTrees = storedCatalog && Array.isArray(storedCatalog.trees) ? storedCatalog.trees : [];
    const catRes = storedCatalog && Array.isArray(storedCatalog.resources) ? storedCatalog.resources : [];
    for (const index of trees) {
      if (view.treeCatalog.has(index)) continue;
      // On restore the WorldView catalog is empty: re-register only the known
      // physical source rows saved with the site (same identities/positions
      // the client reported when the site was created; not new discovery).
      const known = catTrees.find((t) => t && Number(t.index) === index);
      if (known && view.addTree(known)) continue;
      const rec = this.room.world.trees.get(index);
      if (rec) view.addTree({ index, x: rec.x !== undefined ? rec.x : rec.base && rec.base.x, y: rec.y !== undefined ? rec.y : rec.base && rec.base.y, z: rec.z !== undefined ? rec.z : rec.base && rec.base.z, radius: rec.radius || rec.col && rec.col.r || 1, species: rec.species || 0 });
    }
    for (const id of resources) {
      if (view.resourceCatalog.has(id)) continue;
      const known = catRes.find((t) => t && t.id === id);
      if (known && view.addResource(known)) continue;
      const rec = this.room.world.resources.get(id);
      if (rec) view.addResource({ id, type: rec.type, x: rec.x, y: rec.y, z: rec.z, radius: rec.radius });
    }
    return { trees, resources };
  }

  createSite(options = {}) {
    const r = this.runtime, room = this.room;
    if (!options || typeof options !== 'object') return { ok: false, reason: 'bad_options' };
    if (r.navigation) return { ok: false, reason: 'legacy_arena' };
    let blueprint;
    try {
      blueprint = options.blueprint ? clone(options.blueprint) : blueprints.generateBlueprint({ style: options.style || 'auto', seed: options.seed });
    } catch (e) { return { ok: false, reason: 'generation_failed', detail: String(e && e.message || e) }; }
    const v = blueprints.validateBlueprint(blueprint);
    if (!v.ok) return { ok: false, reason: 'invalid_blueprint', errors: v.errors };
    const p = options.placement || {};
    const placement = { x: Number(p.x), z: Number(p.z), yaw: Number.isFinite(Number(p.yaw)) ? Number(p.yaw) : 0, baseY: Number(p.baseY) };
    if (![placement.x, placement.z, placement.yaw, placement.baseY].every(Number.isFinite)) return { ok: false, reason: 'bad_placement' };
    const owner = String(options.owner || '');
    const rec = r.get(owner);
    if (!rec) return { ok: false, reason: 'unknown_owner' };
    if (rec.player.alive === false || !(rec.player.health > 0)) return { ok: false, reason: 'dead_owner' };
    // A target may not be dropped on top of existing structures. Check only
    // footprint overlap with real builds; nothing is modified here.
    for (const part of blueprint.parts) {
      if (part.role !== 'foundation') continue;
      const d = blueprints.worldDescriptor(part, placement, placement.baseY);
      for (const b of room.world.builds.values()) {
        if (!b.d || !Array.isArray(b.d.poly)) continue;
        // Separating-axis test is in actions.js; a simple vertex/edge distance
        // test is enough to refuse an obviously occupied pad.
        const gap = Math.max(...d.poly.map(([x, z]) => -pointPolyDist(x, z, b.d.poly)));
        let overlaps = d.poly.some(([x, z]) => pointInPoly(x, z, b.d.poly)) || b.d.poly.some(([x, z]) => pointInPoly(x, z, d.poly));
        if (overlaps) return { ok: false, reason: 'site_obstructed', by: b.uid };
      }
    }
    let id = typeof options.id === 'string' && /^[A-Za-z0-9_.-]{1,48}$/.test(options.id) ? options.id : null;
    if (!id) { do { id = 'build-' + this.nextSiteSeq++; } while (this.sites.has(id)); }
    if (this.sites.has(id)) return { ok: false, reason: 'site_id_exists' };
    const name = String(options.name || (blueprint.title || 'Generated base') + ' ' + id).slice(0, 80);
    const normalizedSources = this.normalizeSources(options.sources);
    const sourceCatalog = { trees: [], resources: [] };
    for (const index of normalizedSources.trees) { const info = this.runtime.worldView.treeCatalog.get(index); if (info) sourceCatalog.trees.push(clone(info)); }
    for (const rid of normalizedSources.resources) { const info = this.runtime.worldView.resourceCatalog.get(rid); if (info) sourceCatalog.resources.push(clone(info)); }
    const site = {
      id, name, owner, blueprint, placement,
      sources: normalizedSources, sourceCatalog, createdAt: Date.now(), updatedAt: Date.now(),
      status: 'active', paused: false, speed: Math.max(0.5, Math.min(8, Number(options.speed) || 2.8)),
      // Provenance for inspection: the permanent /buildrequest path and the
      // temporary /builddemo sandbox both live in this same runtime/ledger.
      origin: typeof options.origin === 'string' && options.origin ? options.origin.slice(0, 32) : 'direct',
      temporary: options.temporary === true,
      requestedBy: typeof options.requestedBy === 'string' && options.requestedBy ? options.requestedBy.slice(0, 64) : null,
      stats: { ordersStarted: 0, ordersDone: 0, ordersFailed: 0, gathers: 0, crafts: 0, smelts: 0, deliveries: 0, partsInstalled: 0, slotsInstalled: 0, removals: 0, reopened: 0, approachBlocks: 0, completedAt: null },
    };
    this._initLedger(site);
    this.sites.set(id, site);
    site.ledger.required = blueprintDemand(blueprint);
    if (!room.agents.activities.enabled) room.enableActivities();
    room.agents.record('construction:site_created', { siteId: id, owner, style: blueprint.style, seed: blueprint.seed, parts: blueprint.parts.length, requiredSlots: Object.keys(site.ledger.slots).length });
    this.reconcile(site);
    this.reconcile(site);
    this.stats.sitesCreated++;
    if (typeof room.changed === 'function') room.changed(true);
    return { ok: true, siteId: id, snapshot: this.snapshot(id) };
  }

  // ---- ledger projection ---------------------------------------------------
  _matchPart(part, exp, actualD) {
    const a = actualD || {}, t = part.type;
    if (t === 'foundation_sq' || t === 'foundation_tri') return near(a.x, exp.x) && near(a.z, exp.z) && near(a.top, exp.top, 0.015) && angleDiff(a.yaw, exp.yaw) < 0.02 && Array.isArray(a.poly);
    if (WALLS.has(t)) return near(a.cx, exp.cx) && near(a.cz, exp.cz) && near(a.base, exp.base, 0.015) && near(a.top, exp.top, 0.015) && angleDiff(a.yaw, exp.yaw) < 0.03;
    if (t === 'floor_sq' || t === 'floor_tri') return near(a.cx, exp.cx) && near(a.cz, exp.cz) && near(a.top, exp.top, 0.015) && angleDiff(a.yaw, exp.yaw) < 0.03;
    if (STAIRS.has(t)) return near(a.cx, exp.cx) && near(a.cz, exp.cz) && near(a.base, exp.base, 0.015) && near(a.maxY, exp.maxY, 0.02) && angleDiff(a.yaw, exp.yaw) < 0.03;
    return false;
  }
  _expectedSlot(site, slot) {
    const [x, z] = blueprints.transformXZ(slot.pose.x, slot.pose.z, site.placement);
    return { type: validTargetType(slot), x, z, base: slot.pose.base + site.placement.baseY, yaw: slot.pose.yaw + site.placement.yaw };
  }
  _matchSlot(slot, exp, rec) {
    if (!rec) return false;
    // Blueprint door slots accept the whole non-tiered door family; bots still
    // craft/install the historical Wood Door id `door` as the default.
    if (exp.type === 'door') { if (!pieces.isDoorType(rec.type)) return false; }
    else if (rec.type !== exp.type) return false;
    const d = rec.data || {};
    if (!near(d.x, exp.x, 0.03) || !near(d.z, exp.z, 0.03) || !near(d.base, exp.base, 0.02)) return false;
    if (exp.type === 'door') return angleDiff(d.yaw, exp.yaw) < 0.03;
    return true;
  }
  _siteChests(site) {
    const out = [];
    for (const slot of site.blueprint.slots) {
      if (!slot.required) continue;
      const type = validTargetType(slot); if (!CHESTS.has(type)) continue;
      const l = site.ledger.slots[slot.id]; if (!l || l.state !== 'installed' || !l.uid) continue;
      const rec = this.room.world.deployables.get(l.uid);
      if (rec && rec.owner === site.owner && CHESTS.has(rec.type)) out.push({ uid: rec.uid, counts: storageCounts(rec) });
    }
    return out;
  }
  reconcile(site) {
    const world = this.room.world, L = site.ledger, bp = site.blueprint, placement = site.placement;
    const builds = [...world.builds.values()].filter((b) => b.owner === site.owner);
    const usedB = new Set(), parts = {};
    for (const part of bp.parts) {
      const exp = blueprints.worldDescriptor(part, placement, placement.baseY);
      const old = L.parts[part.id] || { everInstalled: false };
      let uid = null;
      if (old.uid) { const b = world.builds.get(old.uid); if (b && !usedB.has(b.uid) && b.owner === site.owner && b.type === part.type && this._matchPart(part, exp, b.d)) uid = b.uid; }
      if (!uid) for (const b of builds) { if (usedB.has(b.uid) || b.type !== part.type) continue; if (this._matchPart(part, exp, b.d)) { uid = b.uid; break; } }
      if (uid) usedB.add(uid);
      parts[part.id] = { state: uid ? 'installed' : 'planned', uid, type: part.type, role: part.role, storey: part.storey, everInstalled: !!(uid || old.everInstalled), supported: true };
      if (old.uid && !uid) {
        L.removals.push({ partId: part.id, uid: old.uid, at: Date.now() }); if (L.removals.length > 20) L.removals.shift();
        site.stats.removals++; this._event(site, 'part_missing', { partId: part.id, uid: old.uid });
        this.runtime.record('construction:part_missing', { siteId: site.id, partId: part.id, uid: old.uid });
      }
      if (uid && !old.uid && old.everInstalled) this._event(site, 'part_reinstalled', { partId: part.id, uid });
    }
    for (const part of bp.parts) { if (part.support && parts[part.id].state === 'installed' && parts[part.support.partId] && parts[part.support.partId].state !== 'installed') parts[part.id].supported = false; }
    L.parts = parts;

    const deploys = [...world.deployables.values()].filter((d) => d.owner === site.owner);
    const usedD = new Set(), slots = {};
    for (const slot of bp.slots) {
      if (!slot.required) continue;
      const exp = this._expectedSlot(site, slot), old = L.slots[slot.id] || { everInstalled: false };
      let uid = null;
      if (old.uid) { const d = world.deployables.get(old.uid); if (d && !usedD.has(d.uid) && d.owner === site.owner && this._matchSlot(slot, exp, d)) uid = d.uid; }
      if (!uid) for (const d of deploys) { if (usedD.has(d.uid)) continue; if (this._matchSlot(slot, exp, d)) { uid = d.uid; break; } }
      if (uid) usedD.add(uid);
      slots[slot.id] = { state: uid ? 'installed' : 'planned', uid, type: exp.type, role: slot.role || slot.category || 'slot', everInstalled: !!(uid || old.everInstalled) };
      if (old.uid && !uid) {
        site.stats.removals++; this._event(site, 'slot_missing', { slotId: slot.id, uid: old.uid });
        this.runtime.record('construction:slot_missing', { siteId: site.id, slotId: slot.id, uid: old.uid });
      }
      if (uid && !old.uid && old.everInstalled) this._event(site, 'slot_reinstalled', { slotId: slot.id, uid });
    }
    L.slots = slots;

    // Delivered = physical stock in installed target chests. Carried = the
    // builder's real inventory. Stock is their sum; nothing is virtual.
    const delivered = {};
    for (const slot of bp.slots) {
      if (!slot.required || !CHESTS.has(validTargetType(slot))) continue;
      const l = L.slots[slot.id]; if (!l || l.state !== 'installed') continue;
      const rec = world.deployables.get(l.uid); if (rec && rec.owner === site.owner) addCounts(delivered, storageCounts(rec));
    }
    L.delivered = delivered;
    L.carried = inventoryCounts(this.runtime.get(site.owner));
    L.stock = { ...L.delivered }; addCounts(L.stock, L.carried);
    const chests = this._siteChests(site);
    L.deliveredUid = chests.length ? chests[0].uid : null;
    L.deliveredSlots = chests.length;
    L.reconciledAt = Date.now();
  }
  _allInstalled(site) {
    const L = site.ledger;
    for (const id of Object.keys(L.parts)) { const p = L.parts[id]; if (p.state !== 'installed' || !p.supported) return false; }
    for (const id of Object.keys(L.slots)) if (L.slots[id].state !== 'installed') return false;
    return true;
  }

  // ---- demand + planning ---------------------------------------------------
  _wanted(site, options = {}) {
    const L = site.ledger, bp = site.blueprint, wanted = {};
    // build_plan first so its craft operation is the first dependency-free op.
    const planStock = options.empty ? 0 : ((L.stock && L.stock.build_plan) || 0);
    if (options.forcePlan || planStock < 1) wanted.build_plan = 1;
    for (const part of bp.parts) {
      if (!options.empty && L.parts[part.id] && L.parts[part.id].state === 'installed') continue;
      for (const [item, n] of Object.entries(pieces.buildCost(part.type, 'wood') || {})) wanted[item] = (wanted[item] || 0) + n;
    }
    for (const slot of bp.slots) {
      if (!slot.required) continue;
      if (!options.empty && L.slots[slot.id] && L.slots[slot.id].state === 'installed') continue;
      const t = validTargetType(slot); if (t) wanted[t] = (wanted[t] || 0) + 1;
    }
    return wanted;
  }
  _plan(site) {
    const wanted = this._wanted(site, {});
    const planner = new ProductionPlanner({ stock: { ...site.ledger.stock } });
    const plan = planner.plan(wanted);
    site.ledger.remaining = { items: wanted, rawNeeds: { ...plan.rawNeeds }, operations: clone(plan.operations), gaps: clone(plan.gaps), ok: plan.ok };
    return plan;
  }

  // ---- work order helpers --------------------------------------------------
  _withdrawPlan(rec, need, chests) {
    const live = chests.map((c) => ({ uid: c.uid, counts: { ...c.counts } }));
    const steps = [];
    for (const [id, nRaw] of Object.entries(need || {})) {
      const n = Math.ceil(Number(nRaw) - 1e-9); if (!(n > 0)) continue;
      let left = Math.max(0, n - countInventory(rec, id));
      for (const chest of live) {
        if (left <= 0) break;
        const have = chest.counts[id] || 0; if (have <= 0) continue;
        const take = Math.min(Math.ceil(have - 1e-9), left);
        if (take <= 0) continue;
        steps.push({ type: 'withdraw', containerUid: chest.uid, itemId: id, count: take, label: 'Withdraw ' + take + ' ' + id });
        chest.counts[id] = have - take; left -= take;
      }
      if (left > 0) return null;
    }
    return { steps };
  }
  _inReach(rec, point, reach) { const p = rec.player; return Math.hypot(point[0] - p.x, point[1] - (p.y + 1.7), point[2] - p.z) <= reach - 0.04; }
  _preflight(rec, targetX, targetZ, point, reach, standoff, standY, options = {}) {
    const p = rec.player;
    const selfOk = !options.minSelfDist || Math.hypot(p.x - targetX, p.z - targetZ) >= options.minSelfDist;
    const avoidOk = !Array.isArray(options.avoidPoly) || polygonDistance(p.x, p.z, options.avoidPoly) >= (Number.isFinite(Number(options.avoidMargin)) ? Number(options.avoidMargin) : 0.3);
    if (selfOk && avoidOk && this._inReach(rec, point, reach)) return { ok: true, inReach: true };
    const activities = this.runtime.activities;
    if (!activities || !activities.enabled) return { ok: false, reason: 'shared_activities_off' };
    const pick = activities.chooseApproach(rec, targetX, targetZ, point, reach, standoff, standY, { autoDoors: true, ...(Array.isArray(options.avoidPoly) ? { avoidPoly: options.avoidPoly, avoidMargin: options.avoidMargin } : {}) });
    if (pick && pick.ok) return { ok: true, goal: pick.goal };
    // Close-range deployable placement fallback (see WorkerRunner._tickPlace
    // and ActionRuntime._impactPlace self-push-out). Structural building never
    // takes this path: its avoidPoly stance requirement stays strict.
    if (options.allowCloseFallback && this._inReach(rec, point, reach)) return { ok: true, inReach: true, fallback: true };
    return { ok: false, reason: pick && pick.reason || 'no_approach', blockedGates: pick && pick.blockedGates || [] };
  }
  _startOrder(site, rec, order) {
    const board = this.runtime.jobs;
    const params = { siteId: site.id, kind: order.kind, key: order.key };
    const job = board.addJob({ type: 'construction', label: (site.name + ': ' + (order.label || order.kind)).slice(0, 100), priority: 30, plan: 'construction:' + site.id, params });
    if (!job) return { ok: false, gap: 'job_create_failed' };
    const claimed = board.claimNext(rec.id, { types: ['construction'], plan: 'construction:' + site.id, ttlMs: 120000 });
    if (!claimed) { board.cancel(job.id, 'claim_failed'); return { ok: false, gap: 'job_claim_failed' }; }
    const started = this.room.botRunScript(rec.id, { name: site.name + ' · ' + order.label, speed: site.speed, steps: order.steps });
    if (!started.ok) { board.fail(claimed.id, started.reason || 'worker_start_failed'); return { ok: false, gap: started.reason || 'worker_start_failed' }; }
    board.start(claimed.id, rec.id, started.runId);
    site.ledger.claims[claimed.id] = { id: claimed.id, kind: order.kind, key: order.key, label: order.label || order.kind, botId: rec.id, runId: started.runId, at: Date.now() };
    site.stats.ordersStarted++; this.stats.ordersStarted++;
    this._event(site, 'order_started', { claimId: claimed.id, kind: order.kind, key: order.key, label: order.label || order.kind });
    this.runtime.record('construction:order_started', { siteId: site.id, jobId: claimed.id, kind: order.kind, key: order.key, steps: order.steps.length });
    if (typeof this.room.changed === 'function') this.room.changed(false);
    return { ok: true, claimId: claimed.id };
  }

  _monitor(site, rec) {
    const board = this.runtime.jobs;
    for (const [id, claim] of Object.entries(site.ledger.claims)) {
      const job = board.get(id);
      if (!job) { delete site.ledger.claims[id]; this._event(site, 'claim_dropped', { claimId: id, key: claim.key }); continue; }
      if (job.status === 'done') { this._claimDone(site, claim, job); continue; }
      if (job.status === 'failed' || job.status === 'cancelled' || job.status === 'blocked') { this._claimFailed(site, claim, job, job.reason || job.status, null); continue; }
      const task = this.room.botTask(job.assignee || site.owner);
      if (!task || task.id !== job.runId) { board.fail(id, 'worker_task_lost'); this._claimFailed(site, claim, job, 'worker_task_lost', null); continue; }
      if (task.status === 'done') { board.complete(id, { runId: task.id, kind: claim.kind }); this._claimDone(site, claim, job); continue; }
      if (task.status === 'failed' || task.status === 'cancelled') { const reason = task.reason || task.status; board.fail(id, reason, { runId: task.id, detail: task.reasonDetail || null }); this._claimFailed(site, claim, job, reason, task); continue; }
      board.renew(id, 120000);
      if (task.status === 'interrupted') claim.paused = true; else delete claim.paused;
    }
  }
  _claimDone(site, claim, job) {
    delete site.ledger.claims[claim.id];
    site.stats.ordersDone++; this.stats.ordersDone++;
    if (claim.kind === 'gather') site.stats.gathers++;
    else if (claim.kind === 'craft') site.stats.crafts++;
    else if (claim.kind === 'smelt') site.stats.smelts++;
    else if (claim.kind === 'deliver') site.stats.deliveries++;
    site.updatedAt = Date.now();
    this._event(site, 'order_done', { claimId: claim.id, kind: claim.kind, key: claim.key });
  }
  _claimFailed(site, claim, job, reason, task) {
    delete site.ledger.claims[claim.id];
    site.stats.ordersFailed++; this.stats.ordersFailed++;
    const detail = task && task.reasonDetail ? task.reasonDetail : null;
    const at = Date.now();
    site.ledger.failures.push({ kind: claim.kind, key: claim.key, reason, detail, at });
    if (site.ledger.failures.length > 30) site.ledger.failures.shift();
    site.ledger.lastError = { kind: claim.kind, key: claim.key, reason, detail, at };
    if (APPROACH_REASONS.has(reason) || (detail && detail.phase === 'approach')) {
      site.ledger.skipUntil[claim.key] = at + 3000;
      if (claim.kind === 'install_part' || claim.kind === 'install_slot') { site.ledger.navigationBlocks[claim.key] = { reason, blockedGates: detail && detail.blockedGates || [], at }; site.stats.approachBlocks++; }
    } else site.ledger.skipUntil[claim.key] = at + 1500; // never tight-loop the same rejected order; let the dispatcher try another ready candidate
    site.updatedAt = at;
    this._event(site, 'order_failed', { claimId: claim.id, kind: claim.kind, key: claim.key, reason });
    this.runtime.record('construction:order_failed', { siteId: site.id, jobId: claim.id, kind: claim.kind, key: claim.key, reason });
  }

  // ---- dispatch: one concrete order from live state ------------------------
  _partSortKey(part) {
    const kind = part.role === 'foundation' ? 0 : (part.role === 'wall' ? 1 : (part.role === 'slab' ? 2 : 3));
    return [part.storey || 0, kind];
  }
  _tryInstallSlot(site, rec, slot, chests, now) {
    const L = site.ledger, l = L.slots[slot.id];
    if (!l || l.state === 'installed') return null;
    const key = 'slot:' + slot.id;
    if ((L.skipUntil[key] || 0) > now) return null;
    const host = L.parts[slot.pose.hostPartId];
    if (!host || host.state !== 'installed' || !host.uid) return null;
    const hostRec = this.room.world.builds.get(host.uid); if (!hostRec || hostRec.owner !== site.owner) return null;
    const type = validTargetType(slot);
    const wp = this._expectedSlot(site, slot);
    const withdraw = this._withdrawPlan(rec, { [type]: 1 }, chests);
    if (!withdraw) return null;
    const door = pieces.isDoorType(type);
    const radius = type === 'chest' ? 0.75 : (type === 'small_chest' || type === 'furnace' ? 0.5 : 0.3);
    let tx, tz, point, reach, standoff, standY;
    if (door) {
      if (hostRec.type !== 'wall_doorway') return null;
      tx = Number(hostRec.d.cx); tz = Number(hostRec.d.cz);
      point = [tx, Number(hostRec.d.base) + 1, tz]; reach = DOOR_REACH; standoff = 1.7; standY = Number(hostRec.d.base);
    } else {
      if (!['foundation_sq', 'foundation_tri', 'floor_sq', 'floor_tri'].includes(hostRec.type)) return null;
      if (!near(hostRec.d.top, wp.base, 0.03)) return null;
      tx = wp.x; tz = wp.z; point = [tx, Number(hostRec.d.top) + 0.5, tz]; reach = FURNACE_REACH; standoff = 1.6; standY = Number(hostRec.d.top);
    }
    const pf = this._preflight(rec, tx, tz, point, reach, standoff, standY, { minSelfDist: radius + 0.35, allowCloseFallback: true });
    if (!pf.ok) {
      L.navigationBlocks[key] = { reason: pf.reason, blockedGates: pf.blockedGates || [], at: now };
      return null;
    }
    delete L.navigationBlocks[key];
    const steps = [...withdraw.steps, { type: 'place', kind: type, hostUid: host.uid, x: wp.x, z: wp.z, yaw: wp.yaw, label: 'Install ' + type + ' (' + slot.id + ')' }];
    return this._startOrder(site, rec, { kind: 'install_slot', key, label: 'Install ' + type + ' ' + slot.id, steps });
  }
  _partBuildStep(site, part) {
    const L = site.ledger, exp = blueprints.worldDescriptor(part, site.placement, site.placement.baseY);
    if (part.role === 'foundation') return { type: 'build', piece: part.type, x: exp.x, z: exp.z, yaw: exp.yaw, top: site.placement.baseY, label: 'Build foundation ' + part.id };
    const hs = part.support && L.parts[part.support.partId];
    if (!hs || hs.state !== 'installed' || !hs.uid) return null;
    if (part.role === 'wall') return { type: 'build', piece: part.type, hostUid: hs.uid, edge: part.d.e, label: 'Build ' + part.type + ' ' + part.id };
    if (part.role === 'slab') return { type: 'build', piece: part.type, hostUid: hs.uid, x: exp.x, z: exp.z, yaw: exp.yaw, label: 'Build ' + (part.slabRole || 'slab') + ' ' + part.id };
    if (part.role === 'stairs') return { type: 'build', piece: part.type, hostUid: hs.uid, yaw: exp.yaw, label: 'Build ' + part.type + ' ' + part.id };
    return null;
  }
  _tryInstallPart(site, rec, part, chests, now) {
    const L = site.ledger, l = L.parts[part.id];
    if (!l || l.state === 'installed') return null;
    const key = 'part:' + part.id;
    if ((L.skipUntil[key] || 0) > now) return null;
    if (part.support) { const hs = L.parts[part.support.partId]; if (!hs || hs.state !== 'installed' || !hs.uid) return null; }
    if (countInventory(rec, 'build_plan') < 1 && ((L.stock && L.stock.build_plan) || 0) < 1) return null;
    const step = this._partBuildStep(site, part); if (!step) return null;
    const need = { ...(pieces.buildCost(part.type, 'wood') || {}) };
    // The reusable plan is needed in the builder's inventory for the action.
    if (countInventory(rec, 'build_plan') < 1) need.build_plan = 1;
    const withdraw = this._withdrawPlan(rec, need, chests);
    if (!withdraw) return null;
    let host = null;
    if (step.hostUid) { host = this.room.world.builds.get(step.hostUid); if (!host || host.owner !== site.owner) return null; }
    const layout = buildLayout(step, host, rec.player); if (!layout) return null;
    const pf = this._preflight(rec, layout.tx, layout.tz, layout.point, BUILD_REACH, 2.2, layout.standY, layout.avoidPoly ? { avoidPoly: layout.avoidPoly, avoidMargin: layout.avoidMargin } : {});
    if (!pf.ok) {
      L.navigationBlocks[key] = { reason: pf.reason, blockedGates: pf.blockedGates || [], at: now };
      return null;
    }
    delete L.navigationBlocks[key];
    const steps = [...withdraw.steps, { ...step, label: step.label }];
    return this._startOrder(site, rec, { kind: 'install_part', key, label: step.label, steps });
  }
  _tryCraftOp(site, rec, op, chestUid, chests) {
    const recipe = rules.CRAFT_RECIPES.find((r) => r.id === op.recipeId);
    if (!recipe) return { ok: false, gap: 'unknown_recipe_' + op.recipeId };
    const withdraw = this._withdrawPlan(rec, op.cost, chests);
    if (!withdraw) return null;
    const steps = [...withdraw.steps];
    for (let b = 0; b < op.batches; b++) steps.push({ type: 'action', action: 'craft', params: { recipeId: op.recipeId }, label: 'Craft ' + op.output + (op.batches > 1 ? ' ' + (b + 1) + '/' + op.batches : '') });
    if (chestUid) steps.push({ type: 'deposit', containerUid: chestUid, itemId: op.output, count: op.outputCount, label: 'Deliver ' + op.outputCount + ' ' + op.output });
    return this._startOrder(site, rec, { kind: 'craft', key: 'craft:' + op.recipeId, label: 'Craft ' + op.outputCount + ' ' + op.output, steps });
  }
  _furnaceUid(site) {
    for (const slot of site.blueprint.slots) {
      if (!slot.required || validTargetType(slot) !== 'furnace') continue;
      const l = site.ledger.slots[slot.id]; if (!l || l.state !== 'installed' || !l.uid) continue;
      const rec = this.room.world.deployables.get(l.uid);
      if (rec && rec.type === 'furnace' && rec.owner === site.owner) return l.uid;
    }
    return null;
  }
  _trySmeltOp(site, rec, op, chestUid, chests) {
    const furnaceUid = this._furnaceUid(site); if (!furnaceUid || !chestUid) return null;
    const fuel = Math.ceil(Number(op.fuelWood) - 1e-9);
    const withdraw = this._withdrawPlan(rec, { [op.input]: op.batches, wood: fuel }, chests);
    if (!withdraw) return null;
    const timeout = Math.max(30000, Math.ceil(Number(op.burnSeconds) * 1000) + 30000);
    const steps = [...withdraw.steps,
      { type: 'loadFurnace', furnaceUid, itemId: 'wood', count: fuel, label: 'Fuel furnace (' + fuel + ' wood)' },
      { type: 'loadFurnace', furnaceUid, itemId: op.input, count: op.batches, label: 'Load ' + op.batches + ' ' + op.input },
      { type: 'operateFurnace', furnaceUid, on: true, label: 'Light furnace' },
      { type: 'waitFurnace', furnaceUid, itemId: op.output, count: op.outputCount, timeoutMs: timeout, label: 'Wait for ' + op.outputCount + ' ' + op.output },
      { type: 'unloadFurnace', furnaceUid, label: 'Unload furnace' },
      { type: 'deposit', containerUid: chestUid, itemId: op.output, count: op.outputCount, label: 'Deliver ' + op.outputCount + ' ' + op.output }];
    if (op.charcoalProduced > 0) steps.push({ type: 'deposit', containerUid: chestUid, itemId: 'charcoal', count: op.charcoalProduced, label: 'Deliver charcoal ' + op.charcoalProduced });
    return this._startOrder(site, rec, { kind: 'smelt', key: 'smelt:' + op.input + ':' + op.output, label: 'Smelt ' + op.output, steps });
  }
  _tryGather(site, rec, plan, chestUid) {
    for (const [item, needRaw] of Object.entries(plan.rawNeeds || {})) {
      const need = Number(needRaw); if (!(need > 0)) continue;
      if (item === 'wood') {
        for (const idx of site.sources.trees) {
          const info = this.runtime.worldView.treeState(idx);
          if (!info || !info.alive || !(info.health > 0)) continue;
          const wanted = Math.ceil(need / TREE_WOOD - 1e-9), hits = Math.min(wanted, info.health); if (!(hits > 0)) continue;
          const steps = [{ type: 'equip', tool: 'axe', label: 'Take axe' }, { type: 'chopTree', treeIndex: idx, hits, label: 'Chop tree ' + idx + ' ×' + hits + ' for wood' }];
          if (chestUid) steps.push({ type: 'deposit', containerUid: chestUid, itemId: 'wood', label: 'Deliver gathered wood' });
          return this._startOrder(site, rec, { kind: 'gather', key: 'wood:tree:' + idx, label: 'Gather ' + need + ' wood', steps });
        }
        return { ok: false, gap: 'no_known_live_tree_source_for_wood' };
      }
      for (const id of site.sources.resources) {
        const info = this.runtime.worldView.resourceState(id);
        if (!info || !info.alive || !(info.health > 0)) continue;
        const def = rules.RESOURCE_TYPES[info.type]; const total = def && def.rewards && def.rewards[item]; if (!(total > 0)) continue;
        const t0 = info.hitsTaken || 0; let hits = 0, got = 0;
        while (hits < info.health && got < need) { hits++; got = Math.floor(total * (t0 + hits) / NODE_HITS) - Math.floor(total * t0 / NODE_HITS); }
        if (!(hits > 0) || got < Math.min(need, 1)) continue;
        const steps = [{ type: 'equip', tool: 'pickaxe', label: 'Take pickaxe' }, { type: 'gather', resourceId: id, hits, label: 'Mine ' + id + ' ×' + hits + ' for ' + item }];
        if (chestUid) steps.push({ type: 'deposit', containerUid: chestUid, itemId: item, label: 'Deliver gathered ' + item });
        return this._startOrder(site, rec, { kind: 'gather', key: item + ':' + id, label: 'Gather ' + need + ' ' + item, steps });
      }
      return { ok: false, gap: 'no_known_live_source_for_' + item };
    }
    return { ok: false, gap: 'no_raw_need' };
  }
  _deliverSteps(site, rec, chestUid) {
    const ids = Object.keys(inventoryCounts(rec)).filter((id) => !KEEP_CARRIED.has(id) && countInventory(rec, id) > 0);
    if (!ids.length) return null;
    const steps = ids.map((id) => ({ type: 'deposit', containerUid: chestUid, itemId: id, label: 'Deliver carried ' + id + ' to the site chest' }));
    return steps;
  }

  _dispatch(site, rec) {
    const L = site.ledger, bp = site.blueprint, now = Date.now();
    const plan = this._plan(site);
    const chests = this._siteChests(site), chestUid = chests.length ? chests[0].uid : null;
    const requiredSlots = bp.slots.filter((s) => s.required);
    const storageSlots = requiredSlots.filter((s) => CHESTS.has(validTargetType(s)));
    const furnaceSlots = requiredSlots.filter((s) => validTargetType(s) === 'furnace');
    const restSlots = requiredSlots.filter((s) => !CHESTS.has(validTargetType(s)) && validTargetType(s) !== 'furnace');
    const partsSorted = bp.parts.slice().sort((a, b) => { const ka = this._partSortKey(a), kb = this._partSortKey(b); return ka[0] - kb[0] || ka[1] - kb[1] || (a.nid || 0) - (b.nid || 0); });
    const partIndex = new Map(bp.parts.map((p, i) => [p.id, i]));
    const partRank = (p) => { const k = this._partSortKey(p); return k[0] * 10 + k[1]; };

    // Priority 1: bootstrap the site when no target chest is installed yet.
    // foundation host of the storage slot first, then any foundation, then the
    // reusable build plan, then the storage chest item and its install.
    if (!chestUid) {
      const storageHostId = storageSlots.length ? storageSlots[0].pose.hostPartId : null;
      const foundationFirst = bp.parts.filter((p) => p.role === 'foundation' && L.parts[p.id].state !== 'installed').sort((a, b) => (a.id === storageHostId ? -1 : 0) - (b.id === storageHostId ? -1 : 0) || partRank(a) - partRank(b));
      for (const part of foundationFirst) { const r = this._tryInstallPart(site, rec, part, chests, now); if (r) return r; }
      // If a foundation exists, finish crafting the storage item as soon as its recipe is ready.
      if (bp.parts.some((p) => p.role === 'foundation' && L.parts[p.id].state === 'installed')) {
        for (const op of plan.operations) {
          if (op.kind !== 'craft') continue;
          const out = rules.CRAFT_RECIPES.find((r) => r.id === op.recipeId);
          if (!out || !CHESTS.has(out.outId)) continue;
          const r = this._tryCraftOp(site, rec, op, chestUid, chests); if (r) return r;
        }
        for (const slot of storageSlots) { const r = this._tryInstallSlot(site, rec, slot, chests, now); if (r) return r; }
      }
      // build_plan is the first operation the planner emits when missing and wood is available.
      for (const op of plan.operations) {
        if (op.kind !== 'craft' || op.output !== 'build_plan') continue;
        const r = this._tryCraftOp(site, rec, op, chestUid, chests); if (r) return r;
      }
    }

    // Priority 2: with a real site chest, deliver what the builder is carrying.
    if (chestUid) {
      const steps = this._deliverSteps(site, rec, chestUid);
      if (steps && steps.length) return this._startOrder(site, rec, { kind: 'deliver', key: 'deliver:stock', label: 'Deliver carried materials', steps });
    }

    // Priority 3: bootstrap the required furnace (production station).
    for (const slot of furnaceSlots) {
      if (L.slots[slot.id].state === 'installed') continue;
      const r = this._tryInstallSlot(site, rec, slot, chests, now); if (r) return r;
      for (const op of plan.operations) {
        if (op.kind !== 'craft') continue;
        const out = rules.CRAFT_RECIPES.find((x) => x.id === op.recipeId);
        if (!out || out.outId !== 'furnace') continue;
        const c = this._tryCraftOp(site, rec, op, chestUid, chests); if (c) return c;
      }
    }

    // Priority 4: real structural pieces in a support- and access-aware order.
    // If the next piece has no reachable working position the preflight leaves
    // a navigation block and this loop simply tries the following piece.
    for (const part of partsSorted) { const r = this._tryInstallPart(site, rec, part, chests, now); if (r) return r; }

    // Priority 5: remaining required deployables (doors last: no need to shut
    // the doorway while supplies are still being carried inside).
    for (const slot of restSlots) { const r = this._tryInstallSlot(site, rec, slot, chests, now); if (r) return r; }

    // Priority 6: run the next ready recipe/smelt operation from the planner.
    for (const op of plan.operations) {
      if (op.kind === 'craft') {
        const r = this._tryCraftOp(site, rec, op, chestUid, chests); if (r) return r;
      } else if (op.kind === 'smelt') {
        const r = this._trySmeltOp(site, rec, op, chestUid, chests); if (r) return r;
      }
    }

    // Priority 7: gather raw material from a known live source, deliver to chest.
    const gathered = this._tryGather(site, rec, plan, chestUid);
    if (gathered) return gathered;

    // Nothing dispatchable: report the most concrete missing prerequisite.
    const missingOps = plan.operations.map((op) => op.kind + ':' + (op.output || op.input));
    const blocked = Object.keys(L.navigationBlocks).length;
    const gaps = plan.gaps && plan.gaps.length ? plan.gaps.map((g) => g.item + ':' + g.reason).join(',') : null;
    const gap = gaps ? 'production_gap:' + gaps
      : (plan.rawNeeds && Object.keys(plan.rawNeeds).length ? 'waiting_for_raw_stock' : (missingOps.length ? 'waiting_for_ingredients:' + missingOps.join('+') : (blocked ? 'waiting_for_reachable_work_position' : 'no_ready_work')));
    return { ok: false, gap };
  }

  tick() {
    if (!this.sites.size) return;
    for (const site of this.sites.values()) {
      const rec = this.runtime.get(site.owner);
      this.reconcile(site);
      if (!rec) { site.ledger.lastError = { reason: 'owner_missing', at: Date.now() }; continue; }
      this._monitor(site, rec);
      const complete = this._allInstalled(site);
      // A site is only declared complete once every physical piece is
      // installed AND the final order's WorkerRunner run has really ended.
      if (complete && Object.keys(site.ledger.claims).length === 0) {
        if (site.status !== 'complete') {
          site.status = 'complete'; site.stats.completedAt = Date.now(); site.updatedAt = Date.now();
          this.stats.sitesCompleted++;
          this._event(site, 'complete', { parts: Object.keys(site.ledger.parts).length, slots: Object.keys(site.ledger.slots).length });
          this.runtime.record('construction:complete', { siteId: site.id, owner: site.owner, style: site.blueprint.style, seed: site.blueprint.seed });
          if (typeof this.room.changed === 'function') this.room.changed(true);
        }
        site.ledger.lastError = null;
        continue;
      }
      if (complete) continue; // final order finishing its recovery
      if (site.status === 'complete') {
        site.status = site.paused ? 'paused' : 'active'; site.stats.reopened++; site.updatedAt = Date.now();
        this._event(site, 'reopened', { missingParts: Object.values(site.ledger.parts).filter((p) => p.state !== 'installed').length, missingSlots: Object.values(site.ledger.slots).filter((s) => s.state !== 'installed').length });
        this.runtime.record('construction:reopened', { siteId: site.id, missingParts: Object.values(site.ledger.parts).filter((p) => p.state !== 'installed').map((p) => p.uid || p.type) });
      }
      if (site.status !== 'active' || site.paused) continue;
      if (Object.keys(site.ledger.claims).length) continue;
      if (rec.player.alive === false || !(rec.player.health > 0) || rec.player.onGround === false) continue;
      if (this.runtime.actions.isBusy(rec.id) || this.runtime.worker.isActive(rec.id)) continue;
      const res = this._dispatch(site, rec);
      if (!res.ok) site.ledger.lastError = { gap: res.gap, at: Date.now() }; else site.ledger.lastError = null;
    }
  }

  cancel(siteId, reason = 'construction_stopped') {
    const site = this.get(siteId); if (!site) return { ok: false, reason: 'unknown_site' };
    const board = this.runtime.jobs;
    for (const [id, claim] of Object.entries(site.ledger.claims)) {
      const job = board.get(id);
      if (job && ['pending', 'ready', 'claimed', 'running'].includes(job.status)) board.cancel(id, reason);
      if (claim.botId && this.runtime.worker.isActive(claim.botId) && this.runtime.worker.isRunning(claim.botId)) this.room.botCancelTask(claim.botId, reason);
      delete site.ledger.claims[id];
    }
    site.paused = true; site.status = 'paused'; site.updatedAt = Date.now();
    this._event(site, 'stopped', { reason });
    return { ok: true, siteId: site.id };
  }
  resume(siteId) {
    const site = this.get(siteId); if (!site) return { ok: false, reason: 'unknown_site' };
    site.paused = false; site.status = this._allInstalled(site) ? 'complete' : 'active';
    this._event(site, 'resumed', {});
    return { ok: true, siteId: site.id, status: site.status };
  }

  // ---- inspection / persistence -------------------------------------------
  snapshot(siteId) {
    const site = this.get(siteId); if (!site) return null;
    const L = site.ledger, board = this.runtime.jobs;
    const parts = Object.entries(L.parts).map(([id, p]) => ({ id, type: p.type, role: p.role, storey: p.storey, state: p.state, uid: p.uid, supported: p.supported !== false }));
    const slots = Object.entries(L.slots).map(([id, s]) => ({ id, type: s.type, role: s.role, state: s.state, uid: s.uid }));
    const claims = Object.values(L.claims).map((c) => ({ ...c, jobStatus: (() => { const j = board.get(c.id); return j ? j.status : 'missing'; })() }));
    return clone({ id: site.id, name: site.name, status: site.status, paused: site.paused, owner: site.owner, origin: site.origin || 'direct', temporary: !!site.temporary, requestedBy: site.requestedBy || null, style: site.blueprint.style, seed: site.blueprint.seed, title: site.blueprint.title,
      placement: site.placement, sources: site.sources, createdAt: site.createdAt, updatedAt: site.updatedAt, stats: site.stats,
      progress: { partsInstalled: parts.filter((p) => p.state === 'installed').length, partsTotal: parts.length, slotsInstalled: slots.filter((s) => s.state === 'installed').length, slotsTotal: slots.length },
      ledger: { parts, slots, delivered: L.delivered, carried: L.carried, stock: L.stock, required: L.required, remaining: L.remaining, claims,
        navigationBlocks: L.navigationBlocks, failures: L.failures.slice(-8), removals: L.removals, events: L.events.slice(-20), lastError: L.lastError, reconciledAt: L.reconciledAt } });
  }
  describe(siteId) {
    const s = this.snapshot(siteId); if (!s) return null;
    const parts = s.progress.partsInstalled + '/' + s.progress.partsTotal, slotsN = s.progress.slotsInstalled + '/' + s.progress.slotsTotal;
    const carried = Object.entries(s.ledger.carried).map(([k, v]) => k + ' ' + v).join(', ') || 'none';
    const delivered = Object.entries(s.ledger.delivered).map(([k, v]) => k + ' ' + v).join(', ') || 'none';
    const claim = s.ledger.claims.map((c) => c.label + ' [' + c.kind + ', ' + c.jobStatus + ']').join('; ');
    const raw = s.ledger.remaining && s.ledger.remaining.rawNeeds ? Object.entries(s.ledger.remaining.rawNeeds).map(([k, v]) => k + ' ' + v).join(', ') : '';
    const ops = s.ledger.remaining && s.ledger.remaining.operations ? s.ledger.remaining.operations.map((o) => o.kind + ':' + (o.output || o.input)).slice(0, 6).join(' → ') : '';
    let text = 'Construction ' + s.id + ' [' + s.status + '] ' + s.style + ' "' + s.title + '" seed=' + s.seed + ': pieces ' + parts + ', deployables ' + slotsN + '. ';
    text += 'Builder ' + s.owner + ' carries: ' + carried + '. Site chest stock (delivered): ' + delivered + '. ';
    if (claim) text += 'Current work order: ' + claim + '. ';
    else if (s.ledger.lastError) text += 'Waiting: ' + (s.ledger.lastError.gap || s.ledger.lastError.reason || '') + '. ';
    if (raw && s.status !== 'complete') text += 'Raw still to gather: ' + raw + '. ';
    if (ops && s.status !== 'complete') text += 'Production: ' + ops + '. ';
    const missing = s.ledger.parts.filter((p) => p.state !== 'installed').length;
    if (s.status === 'complete') text += 'All target pieces and required deployables are installed.';
    else if (!claim && missing) text += 'Remaining parts: ' + missing + '.';
    if (s.stats.reopened) text += ' Reopened after removal ' + s.stats.reopened + ' time(s).';
    return { text, snapshot: s };
  }

  exportState() {
    return [...this.sites.values()].map((s) => ({ id: s.id, name: s.name, owner: s.owner, origin: s.origin || 'direct', temporary: !!s.temporary, requestedBy: s.requestedBy || null, blueprint: clone(s.blueprint), placement: { ...s.placement }, sources: clone(s.sources), sourceCatalog: clone(s.sourceCatalog || { trees: [], resources: [] }),
      createdAt: s.createdAt, updatedAt: s.updatedAt, status: s.status, paused: s.paused, speed: s.speed, stats: clone(s.stats) }));
  }
  restoreState(raw) {
    this.reset();
    for (const r of Array.isArray(raw) ? raw : []) {
      if (!r || typeof r !== 'object') continue;
      const id = typeof r.id === 'string' && /^[A-Za-z0-9_.-]{1,48}$/.test(r.id) ? r.id : null; if (!id || this.sites.has(id)) continue;
      let bp; try { bp = clone(r.blueprint); } catch (e) { continue; }
      if (!bp || !blueprints.validateBlueprint(bp).ok) continue;
      const p = r.placement || {}; const placement = { x: Number(p.x), z: Number(p.z), yaw: Number(p.yaw) || 0, baseY: Number(p.baseY) };
      if (![placement.x, placement.z, placement.yaw, placement.baseY].every(Number.isFinite)) continue;
      const owner = typeof r.owner === 'string' && this.runtime.get(r.owner) ? r.owner : null;
      const sourceCatalog = r.sourceCatalog && typeof r.sourceCatalog === 'object' ? clone(r.sourceCatalog) : { trees: [], resources: [] };
      const site = { id, name: String(r.name || id).slice(0, 80), owner: owner || String(r.owner || ''), blueprint: bp, placement,
        sources: this.normalizeSources(r.sources, sourceCatalog), sourceCatalog, createdAt: Number(r.createdAt) || Date.now(), updatedAt: Number(r.updatedAt) || Date.now(),
        status: r.status === 'complete' ? 'complete' : (r.paused ? 'paused' : 'active'), paused: !!r.paused, speed: Math.max(0.5, Math.min(8, Number(r.speed) || 2.8)),
        origin: typeof r.origin === 'string' && r.origin ? r.origin.slice(0, 32) : 'direct', temporary: r.temporary === true,
        requestedBy: typeof r.requestedBy === 'string' && r.requestedBy ? r.requestedBy.slice(0, 64) : null,
        stats: { ordersStarted: 0, ordersDone: 0, ordersFailed: 0, gathers: 0, crafts: 0, smelts: 0, deliveries: 0, partsInstalled: 0, slotsInstalled: 0, removals: 0, reopened: 0, approachBlocks: 0, completedAt: null, ...(r.stats && typeof r.stats === 'object' ? r.stats : {}) } };
      this._initLedger(site);
      site.ledger.required = blueprintDemand(bp);
      this.sites.set(id, site);
      const m = /^build-(\d+)$/.exec(id); if (m) this.nextSiteSeq = Math.max(this.nextSiteSeq, Number(m[1]) + 1);
      // Rebuild progress ONLY from real world records; saved ledger labels and
      // claims are deliberately discarded. Paths/plans/claims are re-derived.
      this.reconcile(site);
      this.reconcile(site);
    }
    if (this.sites.size && !this.room.agents.activities.enabled && !this.room.agents.navigation) this.room.enableActivities();
    return this.sites.size;
  }
}

module.exports = { ConstructionRuntime, fitBlueprintToSite, blueprintDemand, pointInPoly };
