'use strict';
// Interruptible worker action runner (AI roadmap Phase 4).
//
// This is deliberately a script runner, not a job board or planner. A caller
// gives one bot ordered steps such as equip -> gather -> return -> deposit.
// The runner reads WorldView/room.world, asks the active activity/movement
// service to move the bot (shared layered navigator or an explicit legacy
// arena test backend), and asks Phase 2 ActionRuntime to perform each physical action.
// It never moves a bot or an item itself. All progress is derived/transient;
// the durable facts remain the bot, its inventory and real world containers.
const rules = require('../../shared/game-rules');
const pieces = require('../../shared/building-pieces');
const { cleanText, clampNum } = require('../util');
const { countInventory, deployRadius, placeSelfClearance, placeStandoff, CHOP_REACH, CONTAINER_REACH, DOOR_REACH, FURNACE_REACH, BUILD_REACH, polyEdges, edgeRect, foundationPoly, polygonDistance } = require('./actions');
const blueprints = require('../base-blueprints');
const interior = require('./interior');

const { ITEMS, toolCanHarvest } = rules;
const isDoorType = pieces.isDoorType;
const isWallType = pieces.isWallType;
const pieceHeight = pieces.pieceHeight;
const MAX_STEPS = 64;
const MAX_REPEATS = 1000;
const DEFAULT_SPEED = 2.4;
// The builder's own body must stay clear of the piece it is about to build:
// client PLAYER_RADIUS is 0.6 m, plus a small planning buffer.
const BUILD_STANCE_MARGIN = 0.65;
const ACTION_STEP_TYPES = new Set(['equip', 'gather', 'craft', 'deposit', 'withdraw', 'pickup', 'build', 'place', 'load_furnace', 'operate_furnace', 'unload_furnace', 'lock_door', 'authorize_door', 'unlock_door', 'open_door']);
const STEP_TYPES = new Set(['goto', 'equip', 'gather', 'chopTree', 'pickHemp', 'pickBerry', 'eat', 'authorizeCupboard', 'withdraw', 'deposit', 'pickup', 'openDoor', 'plantC4', 'loadFurnace', 'operateFurnace', 'unloadFurnace', 'waitFurnace', 'build', 'place', 'action']);
const xzOf = (raw) => {
  if (Array.isArray(raw) && raw.length >= 3 && Number.isFinite(Number(raw[0])) && Number.isFinite(Number(raw[2]))) return { x: Number(raw[0]), z: Number(raw[2]) };
  if (raw && typeof raw === 'object' && Number.isFinite(Number(raw.x)) && Number.isFinite(Number(raw.z))) return { x: Number(raw.x), z: Number(raw.z) };
  return null;
};
const pointOf = (raw) => {
  if (Array.isArray(raw) && raw.length >= 3 && [0, 1, 2].every((i) => Number.isFinite(Number(raw[i])))) return raw.slice(0, 3).map(Number);
  if (raw && typeof raw === 'object' && [raw.x, raw.y, raw.z].every((v) => Number.isFinite(Number(v)))) return [Number(raw.x), Number(raw.y), Number(raw.z)];
  return null;
};

function normalizeSteps(raw) {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_STEPS) return { ok: false, reason: 'bad_steps' };
  const steps = [];
  for (let i = 0; i < raw.length; i++) {
    const src = raw[i];
    if (!src || typeof src !== 'object' || Array.isArray(src) || !STEP_TYPES.has(src.type)) return { ok: false, reason: 'bad_step', index: i };
    let step;
    if (src.type === 'goto') {
      const goal = xzOf(src.point || src);
      if (!goal) return { ok: false, reason: 'bad_goto', index: i };
      step = { type: 'goto', x: goal.x, z: goal.z };
      // Optional surface height/storey goal (used when returning to a base
      // interior so the navigator chooses the real foundation/floor surface).
      if (src.y !== undefined && Number.isFinite(Number(src.y))) step.y = Number(src.y);
    } else if (src.type === 'equip') {
      const tool = src.tool || src.item;
      if (typeof tool !== 'string' || !ITEMS[tool]) return { ok: false, reason: 'bad_equip', index: i };
      step = { type: 'equip', tool };
    } else if (src.type === 'gather') {
      const resourceId = src.resourceId || src.id;
      const hits = src.hits === undefined ? 1 : Math.floor(Number(src.hits));
      if (typeof resourceId !== 'string' || !resourceId || !Number.isSafeInteger(hits) || hits <= 0 || hits > 100000) return { ok: false, reason: 'bad_gather', index: i };
      step = { type: 'gather', resourceId, hits };
    } else if (src.type === 'chopTree') {
      const treeIndex = Number(src.treeIndex !== undefined ? src.treeIndex : src.index);
      const hits = src.hits === undefined ? 1 : Math.floor(Number(src.hits));
      if (!Number.isSafeInteger(treeIndex) || treeIndex < 0 || treeIndex > 200000) return { ok: false, reason: 'bad_chop_tree', index: i };
      if (!Number.isSafeInteger(hits) || hits <= 0 || hits > 100000) return { ok: false, reason: 'bad_chop_hits', index: i };
      step = { type: 'chopTree', treeIndex, hits };
    } else if (src.type === 'pickHemp') {
      const hempId = src.hempId || src.id;
      if (typeof hempId !== 'string' || !/^hemp-\d+$/.test(hempId)) return { ok: false, reason: 'bad_hemp_step', index: i };
      step = { type: 'pickHemp', hempId };
    } else if (src.type === 'pickBerry') {
      const berryId = src.berryId || src.id;
      const count = src.count === undefined ? 1 : Math.floor(Number(src.count));
      if (typeof berryId !== 'string' || !/^berry-\d+$/.test(berryId) || !Number.isSafeInteger(count) || count <= 0 || count > 64) return { ok: false, reason: 'bad_berry_step', index: i };
      step = { type: 'pickBerry', berryId, count };
    } else if (src.type === 'eat') {
      const itemId = src.itemId || src.item || 'berries';
      const count = src.count === undefined ? 1 : Math.floor(Number(src.count));
      if (itemId !== 'berries' || !Number.isSafeInteger(count) || count <= 0 || count > 100) return { ok: false, reason: 'bad_eat_step', index: i };
      step = { type: 'eat', itemId, count };
    } else if (src.type === 'authorizeCupboard') {
      const cupboardUid = src.cupboardUid || src.uid;
      if (typeof cupboardUid !== 'string' || !cupboardUid) return { ok: false, reason: 'bad_cupboard_step', index: i };
      step = { type: 'authorizeCupboard', cupboardUid };
    } else if (src.type === 'withdraw') {
      const containerUid = src.containerUid || src.uid;
      const count = Math.floor(Number(src.count));
      if (typeof containerUid !== 'string' || !containerUid || typeof src.itemId !== 'string' || !ITEMS[src.itemId] || !Number.isSafeInteger(count) || count <= 0) return { ok: false, reason: 'bad_withdraw', index: i };
      step = { type: 'withdraw', containerUid, itemId: src.itemId, count };
    } else if (src.type === 'deposit') {
      const containerUid = src.containerUid || src.uid;
      if (typeof containerUid !== 'string' || !containerUid || typeof src.itemId !== 'string' || !ITEMS[src.itemId]) return { ok: false, reason: 'bad_deposit', index: i };
      step = { type: 'deposit', containerUid, itemId: src.itemId };
      if (src.count !== undefined) {
        const count = Math.floor(Number(src.count));
        if (!Number.isSafeInteger(count) || count <= 0) return { ok: false, reason: 'bad_deposit_count', index: i };
        step.count = count;
      }
    } else if (src.type === 'pickup') {
      // Pick up one real world drop. The runner walks to the drop and aims at
      // it before asking the ordinary authoritative pickup action; this is
      // used by autonomous haulers and post-combat looting.
      const uid = src.uid || src.dropUid || src.dropId;
      if (typeof uid !== 'string' || !uid) return { ok: false, reason: 'bad_pickup', index: i };
      step = { type: 'pickup', uid };
    } else if (src.type === 'openDoor') {
      const doorUid = src.doorUid || src.uid;
      if (typeof doorUid !== 'string' || !doorUid) return { ok: false, reason: 'bad_open_door', index: i };
      step = { type: 'openDoor', doorUid };
    } else if (src.type === 'loadFurnace') {
      const furnaceUid = src.furnaceUid || src.uid, count = Math.floor(Number(src.count));
      if (typeof furnaceUid !== 'string' || !furnaceUid || typeof src.itemId !== 'string' || !ITEMS[src.itemId] || !Number.isSafeInteger(count) || count <= 0) return { ok: false, reason: 'bad_load_furnace', index: i };
      step = { type: 'loadFurnace', furnaceUid, itemId: src.itemId, count };
      if (src.slot !== undefined) { const slot = Number(src.slot); if (!Number.isInteger(slot) || slot < 0 || slot > 1) return { ok: false, reason: 'bad_furnace_slot', index: i }; step.slot = slot; }
    } else if (src.type === 'plantC4') {
      const targetUid = src.targetUid || src.uid, targetKind = src.targetKind;
      if ((targetKind !== 'build' && targetKind !== 'door') || typeof targetUid !== 'string' || !targetUid) return { ok: false, reason: 'bad_c4_target', index: i };
      step = { type: 'plantC4', targetKind, targetUid };
    } else if (src.type === 'operateFurnace') {
      const furnaceUid = src.furnaceUid || src.uid;
      if (typeof furnaceUid !== 'string' || !furnaceUid) return { ok: false, reason: 'bad_operate_furnace', index: i };
      step = { type: 'operateFurnace', furnaceUid, on: src.on !== false };
    } else if (src.type === 'unloadFurnace') {
      const furnaceUid = src.furnaceUid || src.uid;
      if (typeof furnaceUid !== 'string' || !furnaceUid) return { ok: false, reason: 'bad_unload_furnace', index: i };
      step = { type: 'unloadFurnace', furnaceUid };
      if (src.itemId !== undefined) { if (typeof src.itemId !== 'string' || !ITEMS[src.itemId]) return { ok: false, reason: 'bad_furnace_item', index: i }; step.itemId = src.itemId; }
      if (src.count !== undefined) { const count = Math.floor(Number(src.count)); if (!Number.isSafeInteger(count) || count <= 0) return { ok: false, reason: 'bad_furnace_count', index: i }; step.count = count; }
    } else if (src.type === 'waitFurnace') {
      const furnaceUid = src.furnaceUid || src.uid;
      if (typeof furnaceUid !== 'string' || !furnaceUid) return { ok: false, reason: 'bad_wait_furnace', index: i };
      step = { type: 'waitFurnace', furnaceUid };
      if (src.itemId !== undefined) { if (typeof src.itemId !== 'string' || !ITEMS[src.itemId]) return { ok: false, reason: 'bad_furnace_item', index: i }; step.itemId = src.itemId; }
      if (src.count !== undefined) { const count = Math.floor(Number(src.count)); if (!Number.isSafeInteger(count) || count <= 0) return { ok: false, reason: 'bad_furnace_count', index: i }; step.count = count; }
      if (src.timeoutMs !== undefined) { const timeout = Math.floor(Number(src.timeoutMs)); if (!Number.isSafeInteger(timeout) || timeout < 1000 || timeout > 3600000) return { ok: false, reason: 'bad_wait_timeout', index: i }; step.timeoutMs = timeout; }
    } else if (src.type === 'build') {
      const piece = src.piece;
      if (!pieces.isStructuralPiece(piece)) return { ok: false, reason: 'bad_build_piece', index: i };
      step = { type: 'build', piece };
      if (piece === 'foundation_sq' || piece === 'foundation_tri') {
        if (!Number.isFinite(Number(src.x)) || !Number.isFinite(Number(src.z))) return { ok: false, reason: 'bad_build_position', index: i };
        step.x = Number(src.x); step.z = Number(src.z); step.yaw = Number.isFinite(Number(src.yaw)) ? Number(src.yaw) : 0;
        if (src.top !== undefined) { const top = Number(src.top); if (!Number.isFinite(top)) return { ok: false, reason: 'bad_build_position', index: i }; step.top = top; }
      } else {
        if (src.hostStep !== undefined) { const hs = Math.floor(Number(src.hostStep)); if (!Number.isInteger(hs) || hs < 0 || hs >= i) return { ok: false, reason: 'bad_host_step', index: i }; step.hostStep = hs; }
        else if (typeof src.hostUid === 'string' && src.hostUid) step.hostUid = src.hostUid;
        else return { ok: false, reason: 'bad_host_step', index: i };
        if (isWallType(piece)) {
          // Edge-hosted walls carry an edge socket. A wall-family piece stacked
          // straight on an existing wall/half-wall top omits edge (hostUid or
          // hostStep names that wall); buildLayout resolves the stack.
          if (src.edge !== undefined && src.edge !== null) {
            const edge = Math.floor(Number(src.edge));
            if (!Number.isInteger(edge) || edge < 0 || edge > 16) return { ok: false, reason: 'bad_build_edge', index: i };
            step.edge = edge;
          }
          // Wall-family parapet hosted on a roof slab: the builder stands on
          // the walking storey BELOW the roof (the roof top itself is not an
          // approach surface); buildLayout lowers standY by one wall storey.
          if (src.roof === true) step.roof = true;
        } else if (piece === 'floor_sq' || piece === 'floor_tri') {
          if (!Number.isFinite(Number(src.x)) || !Number.isFinite(Number(src.z))) return { ok: false, reason: 'bad_build_position', index: i };
          step.x = Number(src.x); step.z = Number(src.z); step.yaw = Number.isFinite(Number(src.yaw)) ? Number(src.yaw) : 0;
        } else {
          step.yaw = Number.isFinite(Number(src.yaw)) ? Number(src.yaw) : 0;
        }
      }
    } else if (src.type === 'place') {
      const kind = src.kind || src.item || src.deployable;
      if (!['furnace', 'chest', 'small_chest', 'sleeping_bag', 'tool_cupboard'].includes(kind) && !isDoorType(kind)) return { ok: false, reason: 'bad_place_kind', index: i };
      if (!Number.isFinite(Number(src.x)) || !Number.isFinite(Number(src.z))) return { ok: false, reason: 'bad_place_position', index: i };
      step = { type: 'place', kind, x: Number(src.x), z: Number(src.z), yaw: Number.isFinite(Number(src.yaw)) ? Number(src.yaw) : 0 };
      if (src.hostStep !== undefined) { const hs = Math.floor(Number(src.hostStep)); if (!Number.isInteger(hs) || hs < 0 || hs >= i) return { ok: false, reason: 'bad_host_step', index: i }; step.hostStep = hs; }
      else if (typeof src.hostUid === 'string' && src.hostUid) step.hostUid = src.hostUid;
      else if (kind !== 'sleeping_bag') return { ok: false, reason: 'bad_host_step', index: i };
      if (src.base !== undefined) { const b = Number(src.base); if (!Number.isFinite(b)) return { ok: false, reason: 'bad_place_position', index: i }; step.base = b; }
      // Roof-placed furniture (extra crew sleeping bags on a single-storey
      // roof): the worker walks to a ground-level stance within the shared 8 m
      // placement reach instead of trying to stand on the roof.
      if (src.roof === true) step.roof = true;
    } else {
      const action = src.action || src.name;
      if (typeof action !== 'string' || !ACTION_STEP_TYPES.has(action)) return { ok: false, reason: 'bad_action_step', index: i };
      if (src.params !== undefined && (!src.params || typeof src.params !== 'object' || Array.isArray(src.params))) return { ok: false, reason: 'bad_action_params', index: i };
      step = { type: 'action', action, params: JSON.parse(JSON.stringify(src.params || {})) };
    }
    if (src.label !== undefined) step.label = cleanText(String(src.label), 48, '');
    steps.push(step);
  }
  return { ok: true, steps };
}

function publicStep(step) { return JSON.parse(JSON.stringify(step)); }

// Shared approach geometry for one build step: target x/z for stance search,
// the world-space action point (also what the bot aims at), the surface height
// the builder stands on, and the authoritative action params. Used by both the
// worker runner and the construction dispatcher's reachability preflight.
function buildLayout(step, host, p) {
  if (step.piece === 'foundation_sq' || step.piece === 'foundation_tri') {
    const fitted = step.top !== undefined;
    const top = fitted ? Number(step.top) : p.y;
    const params = { piece: step.piece, x: step.x, z: step.z, yaw: step.yaw };
    if (fitted) params.top = top;
    return { tx: step.x, tz: step.z, point: [step.x, fitted ? top : top + 0.3, step.z], standY: top, params,
      avoidPoly: foundationPoly(step.piece, step.x, step.z, step.yaw), avoidMargin: BUILD_STANCE_MARGIN };
  }
  if (!host || !host.d || !Array.isArray(host.d.poly)) return null;
  const wall = isWallType(step.piece);
  const slab = step.piece === 'floor_sq' || step.piece === 'floor_tri';
    if (wall) {
      const H = pieceHeight(step.piece); // 3 m wall family; 1.5 m Half Wall
      // Wall-top stack (wall or Half Wall on a wall/half-wall top): same line
      // as the host, base at its top, no edge socket. Matches
      // ActionRuntime._buildGeometry and client computePlacement.
      if (isWallType(host.type)) {
        const hd = host.d;
        const mid = Array.isArray(hd.mid) && hd.mid.length >= 2 ? [Number(hd.mid[0]), Number(hd.mid[1])]
          : [Number(hd.cx != null ? hd.cx : hd.x), Number(hd.cz != null ? hd.cz : hd.z)];
        if (!mid.every(Number.isFinite)) return null;
        const yaw = Number.isFinite(Number(hd.yaw)) ? Number(hd.yaw) : 0;
        const base = Number(hd.top), top = base + H;
        if (!Number.isFinite(base) || !(top > base)) return null;
        const descriptor = { type: step.piece, sup: host.nid, mid: mid.slice(), cx: mid[0], cz: mid[1], yaw, base, top, poly: edgeRect(mid, yaw), minY: base, maxY: top };
        return { tx: mid[0], tz: mid[1], point: [mid[0], base - 1, mid[1]], standY: base,
          params: { piece: step.piece, hostUid: host.uid }, avoidPoly: descriptor.poly, avoidMargin: BUILD_STANCE_MARGIN };
      }
      const E = polyEdges(host.d.poly)[step.edge]; if (!E) return null;
      const descriptor = { type: step.piece, e: step.edge, mid: E.mid.slice(), cx: E.mid[0], cz: E.mid[1], yaw: E.wallYaw, base: host.d.top, top: host.d.top + H, poly: edgeRect(E.mid, E.wallYaw), minY: host.d.top, maxY: host.d.top + H };
      // Roof-hosted wall-family (e.g. a Half Wall parapet around the top roof
      // slab): the roof top itself is not a walkable approach surface for the
      // builder. Stand on the storey below it (ground floor for a single-storey
      // hull, top floor for a multi-storey one); the action point stays at the
      // real wall position, which is within reach from that stance.
      const roofHost = step.roof === true || host.slabRole === 'roof' || (host.d && host.d.slabRole === 'roof');
      const standY = roofHost ? Number(host.d.top) - pieceHeight('wall') : Number(host.d.top);
      return { tx: E.mid[0], tz: E.mid[1], point: [E.mid[0], host.d.top - 1, E.mid[1]], standY,
        params: { piece: step.piece, hostUid: host.uid, edge: step.edge },
        // A builder already standing on this future wall line must step to a
        // clear stance first; otherwise the wall would be built through it.
        avoidPoly: descriptor.poly, avoidMargin: BUILD_STANCE_MARGIN };
  }
  if (slab) {
    const anchorWall = isWallType(host.type);
    const top = anchorWall ? Number(host.d.top) : Number(host.d.top) + pieceHeight(host.type);
    // A wall-top anchored slab (upper storeys) is built from the floor below
    // the anchor wall; a ground slab is built from its support top.
    return { tx: step.x, tz: step.z, point: [step.x, top - 0.2, step.z], standY: anchorWall ? Number(host.d.base) : Number(host.d.top),
      params: { piece: step.piece, hostUid: host.uid, x: step.x, z: step.z, yaw: step.yaw } };
  }
  if (step.piece === 'stairs' || step.piece === 'l_stairs' || step.piece === 'u_stairs') {
    const descriptor = blueprints.stairDescriptor(step.piece, { ...host.d, maxY: host.d.top }, step.yaw, host.nid);
    // L/U stairs cover several rectangles (two flights + landing); the stance
    // must stay clear of the whole real footprint, so avoid its convex hull.
    const pts = [];
    for (const poly of Array.isArray(descriptor.polys) && descriptor.polys.length ? descriptor.polys : [descriptor.poly]) for (const q of poly || []) pts.push(q);
    const hull = blueprints.convexHull(pts);
    return { tx: descriptor.cx, tz: descriptor.cz, point: [descriptor.cx, Number(host.d.top) + 1, descriptor.cz], standY: Number(host.d.top),
      params: { piece: step.piece, hostUid: host.uid, yaw: step.yaw },
      avoidPoly: hull.length >= 3 ? hull : (Array.isArray(descriptor.polys) && descriptor.polys[0] ? descriptor.polys[0] : null), avoidMargin: BUILD_STANCE_MARGIN };
  }
  return null;
}

// Keeps Phase 3 doorway links in step with real Phase 2 door leaves. Only gates
// explicitly linked with `doorUid` participate; ordinary synthetic arena gates
// remain fully independent. Runs on the Room clock before bots think, so a
// human opening/closing/locking a linked door also revises the bot's mesh.
function syncDoorGates(room) {
  const nav = room && room.agents && room.agents.navigation;
  if (!nav || !nav.mesh || !nav.mesh.gates) return 0;
  let synced = 0;
  for (const gate of nav.mesh.gates.values()) {
    if (!gate.doorUid) continue;
    const rec = room.world.deployables.get(gate.doorUid);
    if (!rec || !isDoorType(rec.type)) { nav.mesh.setDoor(gate.id, { open: false, locked: true, authorized: [] }); synced++; continue; }
    const lock = rec.data.lock;
    nav.mesh.setDoor(gate.id, { open: !!rec.data.open, locked: !!(lock && lock.locked), authorized: lock && Array.isArray(lock.authorized) ? lock.authorized : [] });
    synced++;
  }
  return synced;
}

class WorkerRunner {
  constructor(room, runtime) {
    this.room = room;
    this.runtime = runtime;
    this.active = new Map();
    // Original interrupted runs parked while a higher-priority run (combat
    // looting) temporarily owns the bot. Restored into active when that run
    // finishes, still interrupted, so resume() continues the original task.
    this.parked = new Map();
    this.lastByBot = new Map();
    this.nextRunId = 1;
    this.stats = { started: 0, completed: 0, failed: 0, cancelled: 0, interrupted: 0, resumed: 0, stepsDone: 0, actions: 0, navs: 0 };
  }
  _shared() { return !!(this.runtime.activities && this.runtime.activities.enabled); }
  _stopOwnedNav(botId, reason) {
    if (this._shared()) return this.runtime.activities.cancelMove(botId, reason);
    const nav = this.runtime.navigation;
    return !!(nav && nav.isNavigating(botId) && nav.cancel(botId, reason));
  }

  reset() {
    this.active.clear();
    this.parked.clear();
    this.lastByBot.clear();
    this.stats = { started: 0, completed: 0, failed: 0, cancelled: 0, interrupted: 0, resumed: 0, stepsDone: 0, actions: 0, navs: 0 };
  }

  isRunning(botId) { const ctx = this.active.get(String(botId)); return !!(ctx && ctx.run.status === 'running'); }
  // A running low-priority fallback (idle return-home) does not count as
  // "busy" for controllers: they may claim the bot and start real work, which
  // atomically pre-empts the home walk in start(). An interrupted low-priority
  // run (e.g. paused for combat) still counts as active so nobody races it.
  isActive(botId) {
    const ctx = this.active.get(String(botId));
    if (!ctx) return false;
    return !(ctx.run.lowPriority && ctx.run.status === 'running');
  }
  get(botId) { const r = this.lastByBot.get(String(botId)); return r ? JSON.parse(JSON.stringify(r)) : null; }
  list() { return [...this.lastByBot.values()].map((r) => ({ id: r.id, botId: r.botId, name: r.name, status: r.status, stepIndex: r.stepIndex, reason: r.reason })); }

  // Small public progress projection for the in-game HUD. The detailed task
  // snapshot stays available through botTask()/get(); this is intentionally
  // bounded and contains no internal state or credentials.
  _summary(run, ctx) {
    const done = run.status === 'done';
    const active = run.status === 'running' || run.status === 'interrupted';
    const step = active ? run.steps[run.stepIndex] || null : null;
    let current = null, total = null, unit = null, remainingDistance = null, stepDistance = null, gained = null;
    if (ctx && step) {
      if (step.type === 'gather') {
        total = step.hits; current = ctx.gatherDone; unit = 'hits'; gained = { ...ctx.gatherGained };
      } else if (step.type === 'deposit') {
        total = ctx.depositCount === undefined ? (step.count === undefined ? null : step.count) : ctx.depositCount; current = 0; unit = 'items';
      }
      if (ctx.navGoal && !ctx.atTarget && this.runtime.get(run.botId)) {
        const p = this.runtime.get(run.botId).player;
        remainingDistance = Math.round(Math.hypot(ctx.navGoal.x - p.x, ctx.navGoal.z - p.z) * 100) / 100;
        stepDistance = ctx.navStartDistance === undefined ? null : Math.round(ctx.navStartDistance * 100) / 100;
      }
    }
    const completed = done ? (run.result && run.result.lastResult) || null : null;
    const rec = this.runtime.get(run.botId);
    const destUid = completed && completed.uid || step && step.containerUid || null;
    const destination = destUid ? this.room.world.deployables.get(destUid) : null;
    return {
      botId: run.botId, runId: run.id, name: run.name, status: run.status, reason: run.reason || null,
      stepIndex: run.stepIndex, stepCount: run.steps.length, completedSteps: run.steps.filter((s) => s.status === 'done').length,
      stepType: step ? step.type : null, stepStatus: step ? step.status : null, stepLabel: step && step.label ? step.label : null,
      resourceId: step && step.resourceId || null, tool: step && step.type === 'equip' && step.tool ? step.tool : (rec ? rec.player.tool || null : null), itemId: step && step.itemId || null, actionName: step && step.action || null,
      containerUid: step && step.containerUid || null, doorUid: step && step.doorUid || null, furnaceUid: step && step.furnaceUid || null,
      destinationUid: destUid || null, destinationX: destination && Number.isFinite(Number(destination.data.x)) ? Number(destination.data.x) : null,
      destinationY: destination && Number.isFinite(Number(destination.data.base)) ? Number(destination.data.base) : null,
      destinationZ: destination && Number.isFinite(Number(destination.data.z)) ? Number(destination.data.z) : null,
      current, total, unit, gained, remainingDistance, stepDistance,
      cycle: run.cycle, repeats: run.repeats, cyclesCompleted: run.cyclesCompleted, interruptions: run.interruptions,
      startedAt: run.startedAt, endedAt: run.endedAt, updatedAt: Date.now(), result: completed,
      ...(run.reasonDetail ? { reasonDetail: run.reasonDetail } : {}),
    };
  }

  listTasks() { return [...this.lastByBot.values()].filter((run) => !!this.runtime.get(run.botId)).map((run) => this._summary(run, this.active.get(run.botId) || null)); }

  _publish(ctx, force = false) {
    // Throttle on the same authoritative Room/action clock that moves bots;
    // fast deterministic ticks still emit intermediate progress.
    const now = this.runtime.actions.nowMs;
    if (!force && ctx.lastPublishAt && now - ctx.lastPublishAt < 180) return;
    ctx.lastPublishAt = now;
    this.room.broadcast({ t: 'worker:task', task: this._summary(ctx.run, ctx) });
  }

  start(botId, stepsOrPlan, options = {}) {
    const id = String(botId), rec = this.runtime.get(id);
    if (!rec) return { ok: false, reason: 'unknown_bot' };
    if (rec.player.alive === false || !(rec.player.health > 0)) return { ok: false, reason: 'dead' };
    let existing = this.active.get(id);
    // Real work always wins over the idle return-home fallback. Cancel only a
    // low-priority home walk that is running; all other active runs are busy.
    if (existing && existing.run.lowPriority && existing.run.status === 'running' && !(options && options.priority)) {
      this.cancel(id, 'preempted_by_work');
      existing = this.active.get(id);
    }
    // A higher-priority run is allowed to start while the original run is
    // parked (startPriority moved it there before calling start).
    const blockedByParked = this.parked.has(id) && !(options && options.priority);
    if (existing || blockedByParked) {
      const held = existing || this.parked.get(id);
      return { ok: false, reason: 'busy', activeId: held.run.id, status: held.run.status };
    }
    let stepsRaw = stepsOrPlan, cfg = options && typeof options === 'object' ? options : {};
    if (stepsOrPlan && !Array.isArray(stepsOrPlan) && typeof stepsOrPlan === 'object') {
      stepsRaw = stepsOrPlan.steps;
      cfg = { ...stepsOrPlan, ...options };
    }
    const normalized = normalizeSteps(stepsRaw);
    if (!normalized.ok) return normalized;
    const repeats = cfg.repeats === undefined ? 1 : Math.floor(Number(cfg.repeats));
    if (!Number.isSafeInteger(repeats) || repeats < 1 || repeats > MAX_REPEATS) return { ok: false, reason: 'bad_repeats' };
    const run = {
      id: 'worker-' + this.nextRunId++, botId: id, name: cleanText(typeof cfg.name === 'string' ? cfg.name : '', 48, 'workloop'),
      status: 'running', reason: null, stepIndex: 0, cycle: 1, repeats, cyclesCompleted: 0, speed: clampNum(cfg.speed, 0.1, 12, this.runtime.defaultNavSpeed || DEFAULT_SPEED),
      startedAt: Date.now(), endedAt: null, interruptedAt: null, interruptions: 0, result: null, reasonDetail: null,
      priority: !!cfg.priority, lowPriority: !!cfg.lowPriority,
      steps: normalized.steps.map((s) => ({ ...s, status: 'pending', startedAt: null, endedAt: null, attempts: 0, reason: null, result: null })),
    };
    const ctx = { run, actionId: null, navStarted: false, navGoal: null, navStartDistance: undefined, atTarget: false, aimed: false, approachGoal: null,
      gatherDone: 0, gatherGained: {}, gatherDepleted: false, committed: null };
    this.active.set(id, ctx); this.lastByBot.set(id, run);
    this.stats.started++;
    this.runtime.record('worker:started', { botId: id, runId: run.id, name: run.name, steps: run.steps.length, repeats });
    this._publish(ctx, true);
    return { ok: true, runId: run.id, botId: id, status: run.status, name: run.name, steps: run.steps.length, repeats };
  }

  // Start a temporary higher-priority run (post-combat looting) on a bot whose
  // normal run was interrupted. The interrupted original is parked, not
  // discarded; when this run finishes (done/failed/cancelled) the original is
  // restored to `active` still interrupted so resume() continues it exactly
  // where it stopped. A bot with a running non-priority task or another
  // priority run is busy and is never pre-empted here.
  startPriority(botId, stepsOrPlan, options = {}) {
    const id = String(botId), rec = this.runtime.get(id);
    if (!rec) return { ok: false, reason: 'unknown_bot' };
    if (rec.player.alive === false || !(rec.player.health > 0)) return { ok: false, reason: 'dead' };
    const existing = this.active.get(id);
    if (this.parked.has(id)) return { ok: false, reason: 'priority_active' };
    if (existing) {
      if (existing.run.priority) return { ok: false, reason: 'priority_active' };
      if (existing.run.status !== 'interrupted') return { ok: false, reason: 'busy', activeId: existing.run.id, status: existing.run.status };
      this.active.delete(id);
      this.parked.set(id, existing);
    }
    const res = this.start(id, stepsOrPlan, { ...(options || {}), priority: true });
    if (!res.ok) {
      const parked = this.parked.get(id);
      if (parked) { this.parked.delete(id); this.active.set(id, parked); this.lastByBot.set(id, parked.run); }
      return res;
    }
    const ctx = this.active.get(id);
    if (ctx && ctx.run) ctx.run.priority = true;
    return res;
  }

  _startStep(ctx, rec, step) {
    step.status = 'in_progress'; step.startedAt = Date.now(); step.attempts++;
    this.runtime.record('worker:step_started', { botId: rec.id, runId: ctx.run.id, step: ctx.run.stepIndex, stepType: step.type });
    this._publish(ctx, true);
  }

  _finishRun(ctx, status, reason, rec, result) {
    const run = ctx.run;
    this._cancelOwned(ctx, rec, 'worker_' + status);
    run.status = status; run.reason = reason || null; run.endedAt = status === 'interrupted' ? null : Date.now();
    if (result !== undefined) run.result = JSON.parse(JSON.stringify(result));
    this.active.delete(rec.id);
    // A finished higher-priority run hands the bot back to its parked original
    // task, still in the interrupted state so the caller's normal resume()
    // continues exactly the step it paused on.
    const parked = this.parked.get(rec.id);
    if (parked && parked !== ctx) {
      this.parked.delete(rec.id);
      this.active.set(rec.id, parked);
      this.lastByBot.set(rec.id, parked.run);
      this.runtime.record('worker:priority_finished', { botId: rec.id, runId: run.id, status, reason: run.reason || null,
        restoredRunId: parked.run.id, restoredStep: parked.run.stepIndex });
    }
    if (rec) {
      const p = rec.player;
      if (p.moving || p.speed || p.sprinting) { p.moving = false; p.speed = 0; p.sprinting = false; this.runtime._broadcastState(p); }
    }
    if (status === 'done') this.stats.completed++; else if (status === 'failed') this.stats.failed++; else if (status === 'cancelled') this.stats.cancelled++;
    const event = status === 'done' ? 'worker:completed' : (status === 'failed' ? 'worker:failed' : 'worker:cancelled');
    this.runtime.record(event, { botId: rec.id, runId: run.id, name: run.name, reason: run.reason, step: run.stepIndex });
    this._publish(ctx, true);
  }

  _cancelOwned(ctx, rec, reason) {
    if (!rec) { ctx.actionId = null; ctx.navStarted = false; return; }
    if (ctx.actionId && this.runtime.actions.isBusy(rec.id)) this.runtime.actions.cancel(rec.id, reason || 'worker_stop');
    if (ctx.navStarted) this._stopOwnedNav(rec.id, reason || 'worker_stop');
    ctx.actionId = null; ctx.navStarted = false; ctx.navGoal = null; ctx.navStartDistance = undefined; ctx.atTarget = false; ctx.aimed = false; ctx.approachGoal = null;
  }

  _failStep(ctx, rec, step, reason, detail) {
    step.status = 'failed'; step.reason = reason; step.endedAt = Date.now();
    if (detail !== undefined) step.result = JSON.parse(JSON.stringify(detail === undefined ? null : detail));
    ctx.run.reasonDetail = detail === undefined ? null : JSON.parse(JSON.stringify(detail));
    this.runtime.record('worker:step_failed', { botId: rec.id, runId: ctx.run.id, step: ctx.run.stepIndex, stepType: step.type, reason });
    this._finishRun(ctx, 'failed', reason, rec, { failedStep: ctx.run.stepIndex, type: step.type, reason, detail: detail === undefined ? null : detail });
    return true;
  }

  _afterAction(ctx, rec, step, actionType, result) {
    const run = ctx.run;
    if (step.type === 'gather') {
      if (!result || result.kind !== 'resource') return this._failStep(ctx, rec, step, 'gather_no_result');
      ctx.gatherDone++;
      for (const [item, n] of Object.entries(result.gained || {})) ctx.gatherGained[item] = (ctx.gatherGained[item] || 0) + n;
      if (result.alive === false) ctx.gatherDepleted = true;
      if (ctx.gatherDepleted || ctx.gatherDone >= step.hits) {
        return this._completeStep(ctx, rec, step, { resourceId: step.resourceId, hits: ctx.gatherDone, gained: { ...ctx.gatherGained }, depleted: !!ctx.gatherDepleted, nodeType: result.nodeType || null });
      }
      ctx.actionId = null; ctx.aimed = true;
      this._publish(ctx, true);
      return true;
    }
    if (step.type === 'chopTree') {
      if (!result || result.kind !== 'tree') return this._failStep(ctx, rec, step, 'chop_no_result');
      ctx.gatherDone++;
      for (const [item, n] of Object.entries(result.gained || {})) ctx.gatherGained[item] = (ctx.gatherGained[item] || 0) + n;
      if (result.fell) ctx.treeFelled = true;
      if (result.fell || ctx.gatherDone >= step.hits) {
        return this._completeStep(ctx, rec, step, { kind: 'tree', index: step.treeIndex, hits: ctx.gatherDone, gained: { ...ctx.gatherGained }, fell: !!ctx.treeFelled });
      }
      ctx.actionId = null; ctx.aimed = true;
      this._publish(ctx, true);
      return true;
    }
    if (step.type === 'pickBerry') {
      if (!result || result.kind !== 'berry') return this._failStep(ctx, rec, step, 'pick_no_result');
      ctx.berryDone = (ctx.berryDone || 0) + 1;
      if (ctx.berryDone >= step.count) {
        return this._completeStep(ctx, rec, step, { kind: 'berry', id: step.berryId, picked: ctx.berryDone, gained: { berries: ctx.berryDone } });
      }
      ctx.actionId = null; ctx.aimed = true;
      this._publish(ctx, true);
      return true;
    }
    if (step.type === 'eat') {
      if (!result || result.kind !== 'eat') return this._failStep(ctx, rec, step, 'eat_no_result');
      ctx.eatDone = (ctx.eatDone || 0) + 1;
      if (ctx.eatDone >= step.count) {
        return this._completeStep(ctx, rec, step, { kind: 'eat', itemId: step.itemId, eaten: ctx.eatDone, hunger: result.hunger, water: result.water });
      }
      ctx.actionId = null;
      this._publish(ctx, true);
      return true;
    }
    if (step.type === 'openDoor') syncDoorGates(this.room);
    return this._completeStep(ctx, rec, step, result === undefined ? null : result);
  }

  _completeStep(ctx, rec, step, result) {
    const run = ctx.run;
    step.status = 'done'; step.reason = null; step.endedAt = Date.now();
    step.result = result === undefined ? null : JSON.parse(JSON.stringify(result));
    this.stats.stepsDone++;
    this.runtime.record('worker:step_done', { botId: rec.id, runId: run.id, step: run.stepIndex, stepType: step.type });
    ctx.actionId = null; ctx.navStarted = false; ctx.navGoal = null; ctx.navStartDistance = undefined; ctx.atTarget = false; ctx.aimed = false; ctx.approachGoal = null; ctx.committed = null; ctx.depositCount = undefined;
    ctx.gatherDone = 0; ctx.gatherGained = {}; ctx.gatherDepleted = false; ctx.treeFelled = false; ctx.berryDone = 0; ctx.eatDone = 0;
    run.stepIndex++;
    this._publish(ctx, true);
    if (run.stepIndex >= run.steps.length) {
      if (run.cycle < run.repeats) {
        run.cyclesCompleted = run.cycle; run.cycle++;
        for (const s of run.steps) { s.status = 'pending'; s.startedAt = null; s.endedAt = null; s.attempts = 0; s.reason = null; s.result = null; }
        run.stepIndex = 0;
        this.runtime.record('worker:cycle_done', { botId: rec.id, runId: run.id, cycle: run.cyclesCompleted });
        this._publish(ctx, true);
        return true;
      }
      run.cyclesCompleted = run.cycle;
      this._finishRun(ctx, 'done', null, rec, { cycles: run.cyclesCompleted, steps: run.steps.length, lastResult: step.result });
    }
    return true;
  }

  _inReach(rec, point, reach) {
    const p = rec.player;
    return Math.hypot(point[0] - p.x, point[1] - (p.y + 1.7), point[2] - p.z) <= reach - 0.04;
  }

  // Pick a reachable standing point around a target. Polygon statistics alone
  // choose among real findPath results; no coordinates are sent to the bot.
  _approach(ctx, rec, step, targetX, targetZ, actionPoint, reach, standoff, speed, dt, standY, options = null) {
    const p = rec.player, shared = this._shared(), nav = this.runtime.navigation;
    // Placements must not happen from on top of the footprint (the action
    // rejects overlapping bodies); a too-close builder first walks to a clear ring.
    const selfOk = !options || !(options.minSelfDist > 0) || Math.hypot(p.x - targetX, p.z - targetZ) >= options.minSelfDist;
    const avoidOk = !options || !Array.isArray(options.avoidPoly) || polygonDistance(p.x, p.z, options.avoidPoly) >= (Number.isFinite(Number(options.avoidMargin)) ? options.avoidMargin : 0.3);
    // Container interactions may require standing inside the room that owns
    // the chest/furnace. That applies to the current position too: being in
    // reach from outside the wall/doorway is not a valid working stance.
    const stanceOk = !options || typeof options.acceptStance !== 'function' || options.acceptStance({ x: p.x, y: p.y, z: p.z });
    if (!ctx.navStarted && selfOk && avoidOk && stanceOk && this._inReach(rec, actionPoint, reach)) { ctx.navStarted = true; ctx.atTarget = true; return { ready: true }; }
    if (!ctx.navStarted) {
      if (shared) {
        const autoDoors = step.type !== 'openDoor' && !(step.type === 'plantC4' && step.targetKind === 'door') ? true : false;
        const pickOpts = { autoDoors };
        if (options && Array.isArray(options.avoidPoly)) { pickOpts.avoidPoly = options.avoidPoly; pickOpts.avoidMargin = options.avoidMargin; }
        if (options && typeof options.acceptGoal === 'function') pickOpts.acceptGoal = options.acceptGoal;
        const pick = this.runtime.activities.chooseApproach(rec, targetX, targetZ, actionPoint, reach, standoff, standY, pickOpts);
        if (!pick.ok) {
          // Close-range placement fallback: if a clear ring stance cannot be
          // planned (e.g. the local layered graph has no floor-height goal
          // reachable from the doorway node), the action may still run from
          // the current in-reach position; the authoritative placement then
          // pushes this body out of the new solid (see ActionRuntime impact).
          if (options && options.fallbackInReach && this._inReach(rec, actionPoint, reach)) {
            ctx.navStarted = true; ctx.atTarget = true;
            return { ready: true, fallback: true };
          }
          return { failed: this._failStep(ctx, rec, step, pick.reason || 'no_approach', { blockedGates: pick.blockedGates || [], phase: 'approach' }) };
        }
        const requested = this.runtime.activities.requestMove(rec, pick.goal, { speed, doorPolicy: 'close' });
        this.stats.navs++;
        if (!requested.ok) return { failed: this._failStep(ctx, rec, step, requested.reason || 'navigation_failed', { blockedGates: requested.blockedGates || [], phase: 'approach' }) };
        ctx.navStarted = true; ctx.atTarget = false; ctx.navGoal = { x: requested.goal ? requested.goal.x : pick.goal.x, z: requested.goal ? requested.goal.z : pick.goal.z };
        ctx.approachGoal = pick.goal;
        this._publish(ctx, true);
        return { wait: true };
      }
      if (!nav) return { failed: this._failStep(ctx, rec, step, 'no_navigation') };
      const mesh = nav.mesh;
      let best = null, diagnostic = null;
      for (const ring of [0, 0.65, 1.3]) {
        const r = standoff + ring;
        for (let i = 0; i < 12; i++) {
          const a = i * Math.PI / 6, gx = targetX + Math.cos(a) * r, gz = targetZ + Math.sin(a) * r;
          if (options && typeof options.acceptGoal === 'function' && !options.acceptGoal({ x: gx, y: Number.isFinite(Number(standY)) ? Number(standY) : p.y, z: gz })) continue;
          const path = mesh.findPath(p, { x: gx, z: gz }, { actorId: rec.id });
          if (path.ok) {
            let score = path.cost + ring * 0.5;
            // Occupancy-aware: another standing bot excludes its footprint
            // from steering, so a candidate goal inside that circle can never
            // be reached. Penalise occupied candidates to pick a free side.
            for (const q of this.room.world.players.values()) {
              if (!q || q.id === rec.id || q.alive === false) continue;
              if (Math.abs((q.y || 0) - p.y) > 2.1) continue;
              const gap = Math.hypot(gx - q.x, gz - q.z) - ((mesh.agentRadius || 0.36) + 0.42 + 0.15);
              if (gap < 0) score += 50 + (-gap) * 20;
            }
            if (!best || score < best.score) best = { score, goal: { x: gx, z: gz }, path };
          } else if (!diagnostic || (path.reason === 'door_blocked' && diagnostic.reason !== 'door_blocked')) diagnostic = path;
        }
      }
      if (!best) {
        const reason = diagnostic ? diagnostic.reason : 'no_approach';
        return { failed: this._failStep(ctx, rec, step, reason, { blockedGates: diagnostic && diagnostic.blockedGates || [], phase: 'approach' }) };
      }
      const requested = this.room.botNavigateTo(rec.id, best.goal, { speed });
      this.stats.navs++;
      if (!requested.ok) return { failed: this._failStep(ctx, rec, step, requested.reason || 'navigation_failed', { blockedGates: requested.blockedGates || [], phase: 'approach' }) };
      ctx.navStarted = true; ctx.atTarget = false; ctx.navGoal = best.goal; ctx.approachGoal = best.goal;
      ctx.navLastX = undefined; ctx.navLastZ = undefined; ctx.navStuck = 0;
      this._publish(ctx, true);
      return { wait: true };
    }
    if (ctx.atTarget) {
      if (stanceOk) return { ready: true };
      // Arrived but no longer inside the required room (e.g. a replan placed
      // the body outside a wall): clear the approach so the next tick chooses
      // an interior stance again instead of interacting through the wall.
      ctx.navStarted = false; ctx.atTarget = false; ctx.navGoal = null; ctx.aimed = false; ctx.approachGoal = null;
      return { wait: true };
    }
    if (shared) {
      if (this.runtime.terrainWalker.isWalking(rec.id)) return { wait: true };
      const state = this.runtime.terrainWalker.get(rec.id);
      if (!state) return { failed: this._failStep(ctx, rec, step, 'navigation_lost', { phase: 'approach' }) };
      if (state.status === 'arrived' && ctx.navGoal && Math.hypot(state.goal.x - ctx.navGoal.x, state.goal.z - ctx.navGoal.z) > 0.1) {
        return { failed: this._failStep(ctx, rec, step, 'navigation_replaced', { phase: 'approach' }) };
      }
      if (state.status === 'arrived') { ctx.atTarget = true; return { ready: true }; }
      return { failed: this._failStep(ctx, rec, step, state.reason || 'navigation_failed', { blockedGates: state.blockedGates || [], phase: 'approach' }) };
    }
    if (!nav) return { failed: this._failStep(ctx, rec, step, 'no_navigation') };
    nav.tickBot(rec, dt);
    if (nav.isNavigating(rec.id)) {
      // If steering makes no actual progress for a long stretch (e.g. another
      // body parks on the goal), re-plan the approach against current occupancy.
      if (ctx.navLastX === undefined || Math.hypot(p.x - ctx.navLastX, p.z - ctx.navLastZ) > 0.02) { ctx.navLastX = p.x; ctx.navLastZ = p.z; ctx.navStuck = 0; }
      else if (++ctx.navStuck > 40) {
        nav.cancel(rec.id, 'approach_stuck');
        ctx.navStarted = false; ctx.atTarget = false; ctx.navGoal = null; ctx.navStuck = 0; ctx.navLastX = undefined; ctx.navLastZ = undefined;
        return { wait: true };
      }
      return { wait: true };
    }
    const state = nav.get(rec.id);
    if (!state) return { failed: this._failStep(ctx, rec, step, 'navigation_lost', { phase: 'approach' }) };
    if (state.status === 'arrived' && ctx.navGoal && Math.hypot(state.goal.x - ctx.navGoal.x, state.goal.z - ctx.navGoal.z) < 0.05) {
      ctx.atTarget = true; return { ready: true };
    }
    if (state.status === 'arrived') return { failed: this._failStep(ctx, rec, step, 'navigation_replaced', { phase: 'approach' }) };
    return { failed: this._failStep(ctx, rec, step, state.reason || 'navigation_failed', { blockedGates: state.blockedGates || [], phase: 'approach' }) };
  }

  _startAction(ctx, rec, type, params) {
    const res = this.runtime.actions.start(rec.id, type, params);
    if (res.ok) { ctx.actionId = res.id; this.stats.actions++; }
    return res;
  }

  _tickGoto(ctx, rec, step, dt) {
    const shared = this._shared(), nav = this.runtime.navigation, p = rec.player;
    if (!ctx.navStarted) {
      if (shared) {
        const goal = { x: step.x, z: step.z, ...(Number.isFinite(Number(step.y)) ? { y: Number(step.y) } : {}) };
        const res = this.runtime.activities.requestMove(rec, goal, { speed: ctx.run.speed, doorPolicy: 'close' });
        this.stats.navs++;
        if (!res.ok) return this._failStep(ctx, rec, step, res.reason || 'navigation_failed', { blockedGates: res.blockedGates || [] });
        ctx.navStarted = true; ctx.navGoal = res.goal ? { x: res.goal.x, z: res.goal.z } : { x: step.x, z: step.z };
        ctx.navStartDistance = Math.hypot(step.x - p.x, step.z - p.z);
        this._publish(ctx, true);
        return true;
      }
      if (!nav) return this._failStep(ctx, rec, step, 'no_navigation');
      const res = this.room.botNavigateTo(rec.id, { x: step.x, z: step.z }, { speed: ctx.run.speed });
      this.stats.navs++;
      if (!res.ok) return this._failStep(ctx, rec, step, res.reason || 'navigation_failed', { blockedGates: res.blockedGates || [] });
      ctx.navStarted = true; ctx.navGoal = { x: step.x, z: step.z };
      ctx.navStartDistance = Math.hypot(step.x - p.x, step.z - p.z);
      this._publish(ctx, true);
      return true;
    }
    if (shared) {
      if (this.runtime.terrainWalker.isWalking(rec.id)) return true;
      const state = this.runtime.terrainWalker.get(rec.id);
      if (!state) return this._failStep(ctx, rec, step, 'navigation_lost');
      if (state.status === 'arrived' && ctx.navGoal && Math.hypot(state.goal.x - ctx.navGoal.x, state.goal.z - ctx.navGoal.z) > 0.1) {
        return this._failStep(ctx, rec, step, 'navigation_replaced');
      }
      if (state.status === 'arrived') return this._completeStep(ctx, rec, step, { x: p.x, y: p.y, z: p.z });
      return this._failStep(ctx, rec, step, state.reason || 'navigation_failed', { blockedGates: state.blockedGates || [] });
    }
    if (!nav) return this._failStep(ctx, rec, step, 'no_navigation');
    nav.tickBot(rec, dt);
    if (nav.isNavigating(rec.id)) return true;
    const state = nav.get(rec.id);
    if (!state) return this._failStep(ctx, rec, step, 'navigation_lost');
    if (state.status === 'arrived') {
      if (ctx.navGoal && Math.hypot(state.goal.x - ctx.navGoal.x, state.goal.z - ctx.navGoal.z) < 0.05) {
        return this._completeStep(ctx, rec, step, { x: p.x, y: p.y, z: p.z });
      }
      return this._failStep(ctx, rec, step, 'navigation_replaced');
    }
    return this._failStep(ctx, rec, step, state.reason || 'navigation_failed', { blockedGates: state.blockedGates || [] });
  }

  _tickEquip(ctx, rec, step) {
    const res = this._startAction(ctx, rec, 'equip', { tool: step.tool });
    if (!res.ok) return this._failStep(ctx, rec, step, res.reason || 'equip_failed', res.detail);
    return true;
  }

  _tickGather(ctx, rec, step, dt) {
    const view = this.runtime.worldView;
    if (ctx.gatherDepleted || ctx.gatherDone >= step.hits) {
      return this._completeStep(ctx, rec, step, { resourceId: step.resourceId, hits: ctx.gatherDone, gained: { ...ctx.gatherGained }, depleted: !!ctx.gatherDepleted });
    }
    if (!view) return this._failStep(ctx, rec, step, 'no_world_view');
    const info = view.resourceState(step.resourceId);
    if (!info) return this._failStep(ctx, rec, step, 'unknown_resource');
    if (!info.alive) return this._failStep(ctx, rec, step, 'target_gone');
    // Shared tool table: pickaxe (100%), stone_pickaxe (75%) or the starter
    // rock (50%) can all mine nodes; the held tool decides yield and interval.
    const held = rec.player.tool;
    if (!toolCanHarvest(held, 'node')) return this._failStep(ctx, rec, step, 'wrong_tool', { expected: 'pickaxe', eligible: ['pickaxe', 'stone_pickaxe', 'rock'], held: held || null });
    if (countInventory(rec, held) < 1) return this._failStep(ctx, rec, step, 'missing_tool', { tool: held });
    const point = [info.x, info.y + 0.5, info.z];
    const ap = this._approach(ctx, rec, step, info.x, info.z, point, CHOP_REACH, info.radius + 1.2, ctx.run.speed, dt, info.y);
    if (ap.failed || ap.wait) return true;
    if (!ctx.aimed) { this.room.botAimAt(rec.id, point); ctx.aimed = true; }
    const res = this._startAction(ctx, rec, 'gather', { kind: 'resource', id: info.id, nodeType: info.type, point });
    if (res.ok) return true;
    if (res.reason === 'cooldown') return true;
    return this._failStep(ctx, rec, step, res.reason || 'gather_failed', res.detail);
  }

  // Real tree chopping: axe equip → walk/aim at a real tree → authoritative
  // gather action kind 'tree' per swing until the requested hits are done or
  // the tree falls. Gained wood stays in the worker inventory for deposit.
  _tickChopTree(ctx, rec, step, dt) {
    const view = this.runtime.worldView;
    if (!view) return this._failStep(ctx, rec, step, 'no_world_view');
    const info = view.treeState(step.treeIndex);
    if (!info) return this._failStep(ctx, rec, step, 'unknown_tree');
    if (ctx.gatherDone >= step.hits || (ctx.gatherDone > 0 && !info.alive)) {
      return this._completeStep(ctx, rec, step, { kind: 'tree', index: step.treeIndex, hits: ctx.gatherDone, gained: { ...ctx.gatherGained }, fell: !!ctx.treeFelled });
    }
    if (!info.alive) return this._failStep(ctx, rec, step, 'target_gone');
    const held = rec.player.tool;
    if (!toolCanHarvest(held, 'tree')) return this._failStep(ctx, rec, step, 'wrong_tool', { expected: 'axe', eligible: ['axe', 'stone_axe', 'rock'], held: held || null });
    if (countInventory(rec, held) < 1) return this._failStep(ctx, rec, step, 'missing_tool', { tool: held });
    const point = [info.x, info.y + 0.5, info.z];
    const ap = this._approach(ctx, rec, step, info.x, info.z, point, CHOP_REACH, info.radius + 1.2, ctx.run.speed, dt, info.y);
    if (ap.failed || ap.wait) return true;
    if (!ctx.aimed) { this.room.botAimAt(rec.id, point); ctx.aimed = true; }
    const res = this._startAction(ctx, rec, 'gather', { kind: 'tree', index: step.treeIndex, point });
    if (res.ok) return true;
    if (res.reason === 'cooldown') return true;
    return this._failStep(ctx, rec, step, res.reason || 'chop_failed', res.detail);
  }

  // Forage a known hemp bush with the shared pick_hemp action (E-forage rules:
  // no tool, +HEMP_REWARD.count cloth). The bush's real world record is flipped
  // to alive:false and replicated, exactly like a human pick.
  _tickPickHemp(ctx, rec, step, dt) {
    const view = this.runtime.worldView;
    if (!view) return this._failStep(ctx, rec, step, 'no_world_view');
    const info = typeof view.hempState === 'function' ? view.hempState(step.hempId) : null;
    const live = this.room.world.hemp.get(step.hempId);
    if (!info && !live) return this._failStep(ctx, rec, step, 'unknown_hemp');
    if ((info && !info.alive) || (live && live.alive === false)) return this._failStep(ctx, rec, step, 'target_gone');
    const hx = info ? info.x : Number(live.x), hy = info ? info.y : Number(live.y), hz = info ? info.z : Number(live.z);
    const point = [hx, hy + 0.6, hz];
    const radius = (info && info.radius) || (live && live.radius) || 0.5;
    const ap = this._approach(ctx, rec, step, hx, hz, point, CHOP_REACH, radius + 1.0, ctx.run.speed, dt, hy);
    if (ap.failed || ap.wait) return true;
    if (!ctx.aimed) { this.room.botAimAt(rec.id, point); ctx.aimed = true; }
    const res = this._startAction(ctx, rec, 'pick_hemp', { id: step.hempId, point });
    if (res.ok) return true;
    return this._failStep(ctx, rec, step, res.reason || 'pick_hemp_failed', res.detail);
  }

  // Slice C: pick real berries through the authoritative action (the bush's
  // regrow state lives in room.world.berries; no client-side "alive" flag).
  _tickPickBerry(ctx, rec, step, dt) {
    const view = this.runtime.worldView;
    if (!view) return this._failStep(ctx, rec, step, 'no_world_view');
    const info = typeof view.berryState === 'function' ? view.berryState(step.berryId) : null;
    if (!info || !(info.ripe > 0)) {
      if ((ctx.berryDone || 0) > 0) return this._completeStep(ctx, rec, step, { kind: 'berry', id: step.berryId, picked: ctx.berryDone, gained: { berries: ctx.berryDone } });
      return this._failStep(ctx, rec, step, 'target_gone');
    }
    const point = [info.x, info.y + 0.5, info.z];
    const ap = this._approach(ctx, rec, step, info.x, info.z, point, CHOP_REACH, info.radius + 1.0, ctx.run.speed, dt, info.y);
    if (ap.failed || ap.wait) return true;
    if (!ctx.aimed) { this.room.botAimAt(rec.id, point); ctx.aimed = true; }
    const res = this._startAction(ctx, rec, 'pick_berry', { id: step.berryId, point });
    if (res.ok) return true;
    if (res.reason === 'cooldown') return true;
    if ((ctx.berryDone || 0) > 0) return this._completeStep(ctx, rec, step, { kind: 'berry', id: step.berryId, picked: ctx.berryDone, gained: { berries: ctx.berryDone } });
    return this._failStep(ctx, rec, step, res.reason || 'pick_berry_failed', res.detail);
  }

  _tickEat(ctx, rec, step) {
    if (countInventory(rec, step.itemId) < 1) return this._failStep(ctx, rec, step, 'item_not_in_inventory');
    const res = this._startAction(ctx, rec, 'eat', { itemId: step.itemId });
    if (res.ok) return true;
    if (res.reason === 'cooldown') return true;
    return this._failStep(ctx, rec, step, res.reason || 'eat_failed', res.detail);
  }

  _tickDeposit(ctx, rec, step, dt) {
    const chest = this.room.world.deployables.get(step.containerUid);
    if (!chest || (chest.type !== 'chest' && chest.type !== 'small_chest')) return this._failStep(ctx, rec, step, chest ? 'wrong_container_type' : 'unknown_container');
    const have = countInventory(rec, step.itemId);
    const count = step.count === undefined ? have : step.count;
    ctx.depositCount = count;
    if (!(count > 0) || have < count) return this._failStep(ctx, rec, step, 'insufficient_items', { have, requested: count });
    // Fine-grained chest slot reservations: a bill job reserves free slots in
    // its primary chest for the final output. Deposits from any OTHER job must
    // leave those reserved slots free (the owning job may fill them).
    const board = this.room.agents && this.room.agents.jobs;
    if (board && typeof board.activeReservations === 'function') {
      const slotRes = board.activeReservations().filter((r) => r.kind === 'chest_slots' && r.key === chest.uid);
      if (slotRes.length) {
        const ownJob = (board.list ? board.list() : []).find((j) => j.runId === ctx.run.id);
        const reservedOther = slotRes.reduce((n, r) => n + ((!ownJob || r.jobId !== ownJob.id) ? (r.quantity || 0) : 0), 0);
        if (reservedOther > 0) {
          const items = chest.state && Array.isArray(chest.state.items) ? chest.state.items : [];
          const stack = Math.max(1, (rules.ITEMS[step.itemId] && rules.ITEMS[step.itemId].stack) || 1);
          let mergeRoom = 0; for (const s of items) if (s && s.id === step.itemId && s.count < stack) mergeRoom += stack - s.count;
          const newSlots = Math.max(0, Math.ceil((count - mergeRoom) / stack));
          const free = items.filter((s) => !s).length;
          if (free - newSlots < reservedOther) return this._failStep(ctx, rec, step, 'reserved_slots', { free, needed: newSlots, reserved: reservedOther });
        }
      }
    }
    const d = chest.data, point = [Number(d.x), Number(d.base) + 0.4, Number(d.z)];
    // A chest inside a walled room must be used from inside it: never deposit
    // through a wall/doorway from a stance outside the room.
    const accept = (pt) => interior.isPointInside(this.room, chest, pt);
    const ap = this._approach(ctx, rec, step, Number(d.x), Number(d.z), point, CONTAINER_REACH, 1.4, ctx.run.speed, dt, Number(d.base), { acceptGoal: accept, acceptStance: accept });
    if (ap.failed || ap.wait) return true;
    if (!ctx.aimed) { this.room.botAimAt(rec.id, point); ctx.aimed = true; }
    const res = this._startAction(ctx, rec, 'deposit', { uid: chest.uid, itemId: step.itemId, count });
    if (res.ok) return true;
    return this._failStep(ctx, rec, step, res.reason === 'no_space' ? 'container_full' : (res.reason || 'deposit_failed'), res.detail);
  }

  _tickWithdraw(ctx, rec, step, dt) {
    const chest = this.room.world.deployables.get(step.containerUid);
    if (!chest || (chest.type !== 'chest' && chest.type !== 'small_chest')) return this._failStep(ctx, rec, step, chest ? 'wrong_container_type' : 'unknown_container');
    const items = chest.state && Array.isArray(chest.state.items) ? chest.state.items : [];
    let stored = 0; for (const s of items) if (s && s.id === step.itemId) stored += s.count;
    if (stored < step.count) return this._failStep(ctx, rec, step, 'insufficient_items', { stored, requested: step.count });
    const d = chest.data, point = [Number(d.x), Number(d.base) + 0.4, Number(d.z)];
    // Withdrawing from an indoor chest also requires an interior stance.
    const accept = (pt) => interior.isPointInside(this.room, chest, pt);
    const ap = this._approach(ctx, rec, step, Number(d.x), Number(d.z), point, CONTAINER_REACH, 1.4, ctx.run.speed, dt, Number(d.base), { acceptGoal: accept, acceptStance: accept });
    if (ap.failed || ap.wait) return true;
    if (!ctx.aimed) { this.room.botAimAt(rec.id, point); ctx.aimed = true; }
    const res = this._startAction(ctx, rec, 'withdraw', { uid: chest.uid, itemId: step.itemId, count: step.count });
    if (res.ok) return true;
    return this._failStep(ctx, rec, step, res.reason === 'no_space' ? 'inventory_full' : (res.reason || 'withdraw_failed'), res.detail);
  }

  // Walk to one real world drop and pick it up through the ordinary
  // authoritative pickup action. A drop that disappeared (another bot took
  // it, it was picked up, or it expired) is a harmless skipped step so a
  // post-combat looting script can move on to the next drop.
  _tickPickup(ctx, rec, step, dt) {
    const drop = this.room.world.drops.get(step.uid);
    if (!drop) return this._completeStep(ctx, rec, step, { uid: step.uid, skipped: true, reason: 'drop_gone' });
    const pos = Array.isArray(drop.pos) && drop.pos.length >= 3 ? drop.pos.map(Number) : null;
    if (!pos || !pos.every(Number.isFinite)) return this._failStep(ctx, rec, step, 'bad_drop_position', { uid: drop.uid });
    const ap = this._approach(ctx, rec, step, pos[0], pos[2], pos, CONTAINER_REACH, 1.0, ctx.run.speed, dt, pos[1] - 0.25);
    if (ap.failed || ap.wait) return true;
    if (!ctx.aimed) { this.room.botAimAt(rec.id, pos); ctx.aimed = true; }
    const res = this._startAction(ctx, rec, 'pickup', { uid: drop.uid });
    if (res.ok) return true;
    if (res.reason === 'unknown_drop') return this._completeStep(ctx, rec, step, { uid: drop.uid, skipped: true, reason: 'drop_gone' });
    return this._failStep(ctx, rec, step, res.reason === 'no_space' ? 'inventory_full' : (res.reason || 'pickup_failed'), res.detail);
  }

  _tickOpenDoor(ctx, rec, step, dt) {
    const door = this.room.world.deployables.get(step.doorUid);
    if (!door || !isDoorType(door.type)) return this._failStep(ctx, rec, step, 'unknown_door');
    if (door.data.open) { syncDoorGates(this.room); return this._completeStep(ctx, rec, step, { uid: door.uid, open: true, alreadyOpen: true }); }
    const d = door.data, point = [Number(d.x), Number(d.base) + 1, Number(d.z)];
    // A doorway stance may be on the foundation/floor inside OR on the lower
    // terrain just outside; requiring the plinth height rejects every outside
    // approach on real (non-flat) ground and strands locked doors forever.
    const ap = this._approach(ctx, rec, step, Number(d.x), Number(d.z), point, DOOR_REACH, 1.7, ctx.run.speed, dt, undefined);
    if (ap.failed || ap.wait) return true;
    if (!ctx.aimed) { this.room.botAimAt(rec.id, point); ctx.aimed = true; }
    const res = this._startAction(ctx, rec, 'open_door', { uid: door.uid, open: true });
    if (res.ok) return true;
    const reason = res.reason === 'locked' ? 'door_locked' : (res.reason || 'open_door_failed');
    return this._failStep(ctx, rec, step, reason, { stage: 'prepare_action', action: 'open_door', actionReason: res.reason });
  }

  _tickFurnace(ctx, rec, step, dt) {
    const f = this.room.world.deployables.get(step.furnaceUid);
    if (!f || f.type !== 'furnace') return this._failStep(ctx, rec, step, 'unknown_furnace');
    const d = f.data, point = [Number(d.x), Number(d.base) + 0.6, Number(d.z)];
    // An indoor furnace is loaded/operated/unloaded from inside its room.
    const accept = (pt) => interior.isPointInside(this.room, f, pt);
    const ap = this._approach(ctx, rec, step, Number(d.x), Number(d.z), point, FURNACE_REACH, 1.8, ctx.run.speed, dt, Number(d.base), { acceptGoal: accept, acceptStance: accept });
    if (ap.failed || ap.wait) return true;
    if (!ctx.aimed) { this.room.botAimAt(rec.id, point); ctx.aimed = true; }
    let action, params;
    if (step.type === 'loadFurnace') {
      action = 'load_furnace'; params = { uid: f.uid, itemId: step.itemId, count: step.count };
      if (step.slot !== undefined) params.slot = step.slot;
    } else if (step.type === 'operateFurnace') {
      action = 'operate_furnace'; params = { uid: f.uid, on: step.on };
    } else {
      action = 'unload_furnace'; params = { uid: f.uid };
      if (step.itemId !== undefined) params.itemId = step.itemId;
      if (step.count !== undefined) params.count = step.count;
    }
    const res = this._startAction(ctx, rec, action, params);
    if (res.ok) return true;
    return this._failStep(ctx, rec, step, res.reason || 'furnace_action_failed', res.detail);
  }

  // Watch a real furnace until its burn finishes (on=false) and the wanted
  // output count is physically present in the output slots. The worker only
  // stands at the furnace and reads its state; the Room's own simulation does
  // the smelting. A bounded timeout prevents an indefinitely cold furnace.
  _tickWaitFurnace(ctx, rec, step, dt) {
    const f = this.room.world.deployables.get(step.furnaceUid);
    if (!f || f.type !== 'furnace') return this._failStep(ctx, rec, step, 'unknown_furnace');
    const d = f.data, point = [Number(d.x), Number(d.base) + 0.6, Number(d.z)];
    const accept = (pt) => interior.isPointInside(this.room, f, pt);
    const ap = this._approach(ctx, rec, step, Number(d.x), Number(d.z), point, FURNACE_REACH, 1.8, ctx.run.speed, dt, Number(d.base), { acceptGoal: accept, acceptStance: accept });
    if (ap.failed || ap.wait) return true;
    if (!ctx.aimed) { this.room.botAimAt(rec.id, point); ctx.aimed = true; }
    const state = f.state || {};
    let have = 0;
    if (step.itemId) for (const s of Array.isArray(state.output) ? state.output : []) if (s && s.id === step.itemId) have += s.count;
    if (state.on !== true && (!step.itemId || have >= (step.count || 1))) {
      return this._completeStep(ctx, rec, step, { uid: f.uid, on: false, waitedMs: Math.max(0, Date.now() - (step.startedAt || Date.now())),
        output: (Array.isArray(state.output) ? state.output : []).filter(Boolean).map((s) => ({ id: s.id, count: s.count })) });
    }
    const timeoutMs = step.timeoutMs || 120000;
    if (step.startedAt && Date.now() - step.startedAt > timeoutMs) {
      return this._failStep(ctx, rec, step, 'furnace_timeout', { uid: f.uid, on: !!state.on, fuel: state.fuel ? state.fuel.count : null, have, want: step.count || 1, itemId: step.itemId || null });
    }
    return true;
  }

  _hostUidFromStep(ctx, step) {
    if (typeof step.hostUid === 'string' && step.hostUid) return step.hostUid;
    if (step.hostStep !== undefined) { const hs = ctx.run.steps[step.hostStep]; if (hs && hs.result && hs.result.uid) return hs.result.uid; }
    return null;
  }

  // Scripted construction through the real authoritative build action: walk
  // near, face the target, and let ActionRuntime validate build_plan, material
  // cost, reach, support, overlap and ownership. Foundation/wall/slab/stairs
  // results carry the uid that a following step references through hostStep.
  _tickBuild(ctx, rec, step, dt) {
    if (countInventory(rec, 'build_plan') < 1) return this._failStep(ctx, rec, step, 'missing_build_plan');
    const p = rec.player;
    let host = null;
    if (step.piece !== 'foundation_sq' && step.piece !== 'foundation_tri') {
      const hostUid = this._hostUidFromStep(ctx, step);
      host = hostUid ? this.room.world.builds.get(hostUid) : null;
      if (!host || !host.d || !host.d.poly) return this._failStep(ctx, rec, step, 'unknown_host');
    }
    const layout = buildLayout(step, host, p);
    if (!layout) return this._failStep(ctx, rec, step, 'bad_edge');
    const { tx, tz, point, standY, params } = layout;
    const buildOpts = layout.avoidPoly ? { avoidPoly: layout.avoidPoly, avoidMargin: layout.avoidMargin } : null;
    const ap = this._approach(ctx, rec, step, tx, tz, point, BUILD_REACH, 2.2, ctx.run.speed, dt, standY, buildOpts);
    if (ap.failed || ap.wait) return true;
    if (!ctx.aimed) { this.room.botAimAt(rec.id, point); ctx.aimed = true; }
    const res = this._startAction(ctx, rec, 'build', params);
    if (res.ok) return true;
    return this._failStep(ctx, rec, step, res.reason || 'build_failed', res.detail);
  }

  // Scripted furniture placement through the real authoritative place action.
  // The host build comes either from an explicit hostUid or the result uid of
  // an earlier build step (hostStep); the deployable item must be in inventory.
  _tickPlace(ctx, rec, step, dt) {
    const hostUid = this._hostUidFromStep(ctx, step), host = hostUid ? this.room.world.builds.get(hostUid) : null;
    const groundBag = step.kind === 'sleeping_bag' && !hostUid;
    let groundY = null;
    if (groundBag) {
      const heightAt = this.runtime.worldView && this.runtime.worldView.heightAt;
      const gy = typeof heightAt === 'function' ? Number(heightAt(step.x, step.z)) : NaN;
      if (!Number.isFinite(gy) || gy <= 0.2) return this._failStep(ctx, rec, step, 'invalid_ground');
      groundY = gy;
    } else if (!host || !host.d) return this._failStep(ctx, rec, step, 'unknown_host');
    if (countInventory(rec, step.kind) < 1) return this._failStep(ctx, rec, step, 'item_not_in_inventory', { item: step.kind });
    // Doors hang in a doorway wall at the floor beneath its base; furniture
    // sits on the top surface of its foundation/floor host.
    const door = isDoorType(step.kind);
    let point, standY;
    if (door) { point = [Number(host.d.cx), Number(host.d.base) + 1, Number(host.d.cz)]; standY = undefined; }
    else if (groundBag) { standY = groundY; point = [step.x, standY + 0.5, step.z]; }
    else { point = [step.x, Number(host.d.top) + 0.5, step.z]; standY = step.roof === true ? undefined : Number(host.d.top); }
    // The worker's own body is solid for placement too (client body radius
    // 0.59-0.6 m). A clear ring stance starts at 1.6 m; anything closer than
    // this must walk out first instead of relying on a push-out afterwards.
    const minSelfDist = placeSelfClearance(step.kind);
    // Ring standoff = exact body clearance for the real footprint (a 1.6 m
    // ring clips a sleeping bag's long-axis corners with a 0.59 m body) plus
    // the navigator's 0.28 m inward snap tolerance.
    const standoff = placeStandoff(step.kind);
    const ap = this._approach(ctx, rec, step, step.x, step.z, point, door ? DOOR_REACH : FURNACE_REACH, standoff, ctx.run.speed, dt, standY, { minSelfDist, fallbackInReach: true });
    if (ap.failed || ap.wait) return true;
    // Close-range fallback: if no clear ring stance is navigable but the bot
    // is already in action reach and its body is clear of the footprint, the
    // real place action may run from here. It is never pushed out afterwards:
    // an overlapping body makes ActionRuntime refuse the placement.
    if (!ctx.aimed) { this.room.botAimAt(rec.id, point); ctx.aimed = true; }
    const params = { type: step.kind, x: step.x, z: step.z, yaw: step.yaw };
    if (host) params.hostUid = host.uid;
    if (groundBag && step.base !== undefined) params.base = step.base;
    const res = this._startAction(ctx, rec, 'place', params);
    if (res.ok) return true;
    return this._failStep(ctx, rec, step, res.reason || 'place_failed', res.detail);
  }

  // Walk/aim at a Tool Cupboard and run the authoritative self-authorization
  // action (idempotent: an already-authorized bot completes without an action).
  _tickAuthorizeCupboard(ctx, rec, step, dt) {
    const c = this.room.world.deployables.get(step.cupboardUid);
    if (!c || c.type !== 'tool_cupboard') return this._failStep(ctx, rec, step, 'unknown_cupboard');
    const d = c.data, point = [Number(d.x), Number(d.base) + 1, Number(d.z)];
    const ap = this._approach(ctx, rec, step, Number(d.x), Number(d.z), point, CONTAINER_REACH, 1.6, ctx.run.speed, dt, Number(d.base));
    if (ap.failed || ap.wait) return true;
    if (!ctx.aimed) { this.room.botAimAt(rec.id, point); ctx.aimed = true; }
    if (Array.isArray(c.authorized) && c.authorized.includes(rec.id)) return this._completeStep(ctx, rec, step, { uid: c.uid, authorized: true, already: true });
    const res = this._startAction(ctx, rec, 'cupboard_authorize', { uid: c.uid });
    if (res.ok) return true;
    return this._failStep(ctx, rec, step, res.reason || 'cupboard_authorize_failed', res.detail);
  }

  _tickPlantC4(ctx, rec, step, dt) {
    if (countInventory(rec, 'c4') < 1) return this._failStep(ctx, rec, step, 'item_not_in_inventory', { item: 'c4' });
    const w = this.room.world; let point, reach, stand;
    if (step.targetKind === 'build') {
      const b = w.builds.get(step.targetUid); if (!b || !b.d) return this._failStep(ctx, rec, step, 'unknown_breach_target');
      const d = b.d, mid = Array.isArray(d.mid) ? d.mid : [Number(d.x) || Number(d.cx) || 0, Number(d.z) || Number(d.cz) || 0];
      point = [mid[0], Number.isFinite(Number(d.base)) ? Number(d.base) + 1.2 : (Number(d.top) + Number(d.bottom)) / 2, mid[1]]; reach = BUILD_REACH; stand = 2.3;
    } else {
      const d = w.deployables.get(step.targetUid); if (!d || !isDoorType(d.type)) return this._failStep(ctx, rec, step, 'unknown_breach_target');
      point = [Number(d.data.x), Number(d.data.base) + 0.8, Number(d.data.z)]; reach = DOOR_REACH; stand = 1.7;
    }
    const targetY = step.targetKind === 'build' ? (Number.isFinite(Number(w.builds.get(step.targetUid).d.base)) ? Number(w.builds.get(step.targetUid).d.base) : p.y) : Number(w.deployables.get(step.targetUid).data.base);
    const ap = this._approach(ctx, rec, step, point[0], point[2], point, reach, stand, ctx.run.speed, dt, targetY);
    if (ap.failed || ap.wait) return true;
    if (!ctx.aimed) { this.room.botAimAt(rec.id, point); ctx.aimed = true; }
    const res = this._startAction(ctx, rec, 'plant_c4', { targetKind: step.targetKind, targetUid: step.targetUid });
    if (res.ok) return true;
    return this._failStep(ctx, rec, step, res.reason || 'plant_c4_failed', res.detail);
  }

  _tickActionStep(ctx, rec, step) {
    const res = this._startAction(ctx, rec, step.action, step.params);
    if (!res.ok) return this._failStep(ctx, rec, step, res.reason || 'action_failed', res.detail);
    return true;
  }

  // Walk/aim at a real door leaf and run a door action step (lock_door,
  // authorize_door, unlock_door, open_door). ActionRuntime still enforces
  // reach, facing, the real code/code_lock item cost and the ordinary
  // authorization rules; the worker only positions and aims the bot.
  _tickDoorAction(ctx, rec, step, dt) {
    const params = step.params || {};
    const uid = params.uid || params.doorUid || params.containerUid;
    const door = this.room.world.deployables.get(String(uid || ''));
    if (!door || !isDoorType(door.type)) return this._failStep(ctx, rec, step, 'unknown_door');
    const d = door.data || {}, point = [Number(d.x), Number(d.base) + 1, Number(d.z)];
    const ap = this._approach(ctx, rec, step, Number(d.x), Number(d.z), point, DOOR_REACH, 1.7, ctx.run.speed, dt, undefined);
    if (ap.failed || ap.wait) return true;
    if (!ctx.aimed) { this.room.botAimAt(rec.id, point); ctx.aimed = true; }
    const res = this._startAction(ctx, rec, step.action, params);
    if (res.ok) return true;
    const reason = res.reason === 'locked' && step.action === 'open_door' ? 'door_locked' : (res.reason || 'action_failed');
    return this._failStep(ctx, rec, step, reason, res.detail);
  }

  _reconcileCanceled(ctx, step, act) {
    if (!act || !act.impactDone || act.result === null || act.result === undefined) return;
    if (step.type === 'gather' && act.result.kind === 'resource') {
      ctx.gatherDone++;
      for (const [item, n] of Object.entries(act.result.gained || {})) ctx.gatherGained[item] = (ctx.gatherGained[item] || 0) + n;
      if (act.result.alive === false) ctx.gatherDepleted = true;
    } else if (step.type === 'chopTree' && act.result.kind === 'tree') {
      ctx.gatherDone++;
      for (const [item, n] of Object.entries(act.result.gained || {})) ctx.gatherGained[item] = (ctx.gatherGained[item] || 0) + n;
      if (act.result.fell) ctx.treeFelled = true;
    } else if (step.type === 'deposit' && act.result.direction === 'deposit') {
      ctx.committed = { actionType: 'deposit', result: act.result, stepIndex: ctx.run.stepIndex };
    } else if (step.type === 'openDoor' && act.result.open === true) {
      ctx.committed = { actionType: 'open_door', result: act.result, stepIndex: ctx.run.stepIndex };
    } else if (step.type === 'action') {
      ctx.committed = { actionType: step.action, result: act.result, stepIndex: ctx.run.stepIndex };
    } else if (step.type === 'pickHemp' && act.result) {
      ctx.committed = { actionType: 'pick_hemp', result: act.result, stepIndex: ctx.run.stepIndex };
    } else if (step.type === 'authorizeCupboard' && act.result) {
      ctx.committed = { actionType: 'cupboard_authorize', result: act.result, stepIndex: ctx.run.stepIndex };
    } else if ((step.type === 'build' || step.type === 'place') && act.result) {
      ctx.committed = { actionType: step.type, result: act.result, stepIndex: ctx.run.stepIndex };
    } else if (step.type === 'equip' && act.result.tool) {
      ctx.committed = { actionType: 'equip', result: act.result, stepIndex: ctx.run.stepIndex };
    }
  }

  tickBot(rec, dt) {
    const ctx = this.active.get(rec.id);
    if (!ctx) return false;
    const run = ctx.run, p = rec.player;
    if (run.status === 'interrupted') return true;
    if (p.alive === false || !(p.health > 0)) { this._failStep(ctx, rec, run.steps[run.stepIndex], 'dead'); return true; }
    if (run.status !== 'running') return false;
    this._publish(ctx);
    const step = run.steps[run.stepIndex];
    if (!step) { this._failStep(ctx, rec, { type:'internal',status:'failed' }, 'bad_step_index'); return true; }
    if (step.status === 'pending') this._startStep(ctx, rec, step);
    if (ctx.committed && ctx.committed.stepIndex === run.stepIndex) {
      const c = ctx.committed; ctx.committed = null;
      return this._afterAction(ctx, rec, step, c.actionType, c.result);
    }
    if (ctx.actionId) {
      const aid = ctx.actionId, act = this.runtime.actions.get(rec.id);
      if (!act || act.id !== aid) return this._failStep(ctx, rec, step, 'action_result_missing', { actionId: aid });
      if (act.status === 'done') { ctx.actionId = null; return this._afterAction(ctx, rec, step, act.type, act.result); }
      if (act.status === 'failed' || act.status === 'cancelled') {
        ctx.actionId = null;
        let reason = act.reason || (act.status === 'cancelled' ? 'action_cancelled' : 'action_failed');
        if (step.type === 'openDoor' && reason === 'locked') reason = 'door_locked';
        return this._failStep(ctx, rec, step, reason, { actionId: aid, actionStatus: act.status, detail: act.detail || null });
      }
      return true;
    }
    if (step.type === 'goto') return this._tickGoto(ctx, rec, step, dt);
    if (step.type === 'equip') return this._tickEquip(ctx, rec, step);
    if (step.type === 'gather') return this._tickGather(ctx, rec, step, dt);
    if (step.type === 'chopTree') return this._tickChopTree(ctx, rec, step, dt);
    if (step.type === 'pickHemp') return this._tickPickHemp(ctx, rec, step, dt);
    if (step.type === 'pickBerry') return this._tickPickBerry(ctx, rec, step, dt);
    if (step.type === 'eat') return this._tickEat(ctx, rec, step);
    if (step.type === 'authorizeCupboard') return this._tickAuthorizeCupboard(ctx, rec, step, dt);
    if (step.type === 'withdraw') return this._tickWithdraw(ctx, rec, step, dt);
    if (step.type === 'deposit') return this._tickDeposit(ctx, rec, step, dt);
    if (step.type === 'pickup') return this._tickPickup(ctx, rec, step, dt);
    if (step.type === 'openDoor') return this._tickOpenDoor(ctx, rec, step, dt);
    if (step.type === 'plantC4') return this._tickPlantC4(ctx, rec, step, dt);
    if (step.type === 'loadFurnace' || step.type === 'operateFurnace' || step.type === 'unloadFurnace') return this._tickFurnace(ctx, rec, step, dt);
    if (step.type === 'waitFurnace') return this._tickWaitFurnace(ctx, rec, step, dt);
    if (step.type === 'build') return this._tickBuild(ctx, rec, step, dt);
    if (step.type === 'place') return this._tickPlace(ctx, rec, step, dt);
    if (step.type === 'action') {
      if (['lock_door', 'authorize_door', 'unlock_door', 'open_door'].includes(step.action)) return this._tickDoorAction(ctx, rec, step, dt);
      return this._tickActionStep(ctx, rec, step);
    }
    return this._failStep(ctx, rec, step, 'bad_step');
  }

  interrupt(botId, reason = 'interrupted', options = {}) {
    const id = String(botId), ctx = this.active.get(id);
    if (!ctx) return { ok: false, reason: 'not_running' };
    const run = ctx.run;
    if (run.status === 'interrupted') return { ok: true, already: true, status: 'interrupted', reason: run.reason };
    if (run.status !== 'running') return { ok: false, reason: 'not_running' };
    const rec = this.runtime.get(id), step = run.steps[run.stepIndex];
    const why = cleanText(String(reason || 'interrupted'), 48, 'interrupted') || 'interrupted';
    if (ctx.actionId) {
      const aid = ctx.actionId;
      if (this.runtime.actions.isBusy(id)) this.runtime.actions.cancel(id, 'worker_interrupted:' + why);
      const act = this.runtime.actions.get(id);
      if (act && act.id === aid) this._reconcileCanceled(ctx, step, act);
    }
    if (ctx.navStarted) this._stopOwnedNav(id, 'worker_interrupted:' + why);
    else if (this._shared()) this.runtime.activities.cancelMove(id, 'worker_interrupted:' + why);
    ctx.actionId = null; ctx.navStarted = false; ctx.navGoal = null; ctx.atTarget = false; ctx.aimed = false; ctx.approachGoal = null;
    run.status = 'interrupted'; run.reason = why; run.interruptions++; run.interruptedAt = Date.now(); run.endedAt = null;
    run.canResume = options.resume !== false;
    this.stats.interrupted++;
    this.runtime.record('worker:interrupted', { botId: id, runId: run.id, step: run.stepIndex, reason: why });
    this._publish(ctx, true);
    return { ok: true, runId: run.id, botId: id, status: 'interrupted', reason: why, stepIndex: run.stepIndex, canResume: run.canResume };
  }

  resume(botId) {
    const id = String(botId), ctx = this.active.get(id);
    if (!ctx) return { ok: false, reason: 'not_running' };
    const run = ctx.run;
    if (run.status !== 'interrupted') return { ok: false, reason: 'not_interrupted' };
    run.status = 'running'; run.lastInterruptReason = run.reason; run.reason = null; run.resumedAt = Date.now(); run.canResume = false;
    this.stats.resumed++;
    this.runtime.record('worker:resumed', { botId: id, runId: run.id, step: run.stepIndex });
    this._publish(ctx, true);
    return { ok: true, runId: run.id, botId: id, status: 'running', stepIndex: run.stepIndex };
  }

  cancel(botId, reason = 'cancelled') {
    const id = String(botId), ctx = this.active.get(id);
    if (!ctx) return { ok: false, reason: 'not_running' };
    const why = cleanText(String(reason || 'cancelled'), 48, 'cancelled') || 'cancelled';
    this._finishRun(ctx, 'cancelled', why, this.runtime.get(id), { stepIndex: ctx.run.stepIndex });
    return { ok: true, runId: ctx.run.id, botId: id, status: 'cancelled', reason: why };
  }
}

module.exports = { WorkerRunner, normalizeSteps, syncDoorGates, buildLayout, STEP_TYPES, MAX_STEPS, MAX_REPEATS };
