'use strict';
// One shared-world room: authoritative player vitals, world mutations, projectiles, furnaces, backpacks and tick timers.
const crypto = require('crypto');
const config = require('./config');
const util = require('./util');
const furnace = require('./furnace');
const combat = require('./combat');
const { AgentRuntime } = require('./agents/runtime');
const { NavWorld, navWorldSignature, navWorldGeometrySignature, navWorldDoorSignature } = require('./agents/nav-world');
const { handleChatCommand, buildNavMeshMessage } = require('./commands');
const baseBlueprints = require('./base-blueprints');
const terrain = require('../shared/terrain-height');
const building = require('../shared/building-pieces');
const gameRules = require('../shared/game-rules');
// Shared day/night clock (60 min cycle: 45 min light, 15 min dark) and the
// shared player->container reach + line-of-sight policy.
const dayCycle = require('../shared/day-cycle');
const containerAccess = require('../shared/container-access');
const { isHostLocalAddress, localHostAddresses } = require('./operators');
const { ROOT, DEFAULT_PORT, WS_GUID, DAY_LENGTH, CHOP_HITS, LOG_HITS, RESOURCE_HITS, ARROW_SPEED, ARROW_GRAVITY, ARROW_LEN, ARROW_EMBED, ARROW_MAX_AGE, ARROW_STEP_METERS, ARROW_EYE_HEIGHT, ARROW_DAMAGE_BODY, ARROW_DAMAGE_HEADSHOT, GUN_SPECS, BANDAGE_APPLY_MS, BANDAGE_HEAL, C4_FUSE_MS, BERRY_REGROW_MS, BERRY_HUNGER_RESTORE, BERRY_WATER_RESTORE, BACKPACK_LIFETIME_MS, BACKPACK_SLOTS, MAX_PLAYER_PROFILES, MAX_STACK, GIVE_MAX_STACK, CHEST_GRIDS, CHAT_MAX_LENGTH, CHAT_HISTORY_LIMIT, FURNACE_WOOD_CAPACITY, FURNACE_WOOD_PER_SECOND, FURNACE_CHARCOAL_PER_WOOD, FURNACE_SIM_STEP, FURNACE_ORE_KINDS, FURNACE_OUTPUT_KINDS, FURNACE_RECIPES, PLAYER_COLORS, MIME } = config;
const { clampNum, vec3, vec4, cleanText, sanitizeHit, sanitizeRoom, sanitizePlayerToken, normalizeStack, sanitizeInventory, cloneStacks, zeroMap, normalizeChestState, cloneChestState } = util;
const DEPLOY_TYPES = [...building.DOOR_TYPES, 'ladder', 'furnace', 'chest', 'small_chest', 'sleeping_bag', 'tool_cupboard'];
const BUILD_UPGRADE_REACH = 8;
const PLAYER_NAME_MAX = 18;
// Deployable types that exist as physical world records but can never be
// picked up with the Hammer (the only exclusion: Tool Cupboard).
const UNPICKABLE_DEPLOY_TYPES = new Set(['tool_cupboard']);
const CUPBOARD_TYPE = 'tool_cupboard';
const SLEEPING_BAG_TYPE = 'sleeping_bag';
const {
  STARTER_KIT_REVISION, starterInventory, SLEEPING_BAG_COOLDOWN_MS, SLEEPING_BAG_RADIUS,
  SLEEPING_BAG_NAME_MAX, SLEEPING_BAG_DEFAULT_NAME, TOOL_CUPBOARD_RADIUS, TOOL_CUPBOARD_MIN_SEPARATION,
} = gameRules;
const TERRAIN_WATER_LEVEL = 0.2;
const BEACH_SPAWN_MIN_HEIGHT = 0.45;
const BEACH_SPAWN_MAX_HEIGHT = 6.0;
const BEACH_SPAWN_MAX_SLOPE = 0.45;
const BEACH_SPAWN_SEA_RANGE = 160;
const BEACH_SPAWN_CANDIDATES = 48;
function isChestType(type) { return Object.prototype.hasOwnProperty.call(CHEST_GRIDS, type); }
const isDoorType = building.isDoorType;
const { normalizeFurnaceState, cloneFurnaceState, furnaceOreCount, furnaceOutputFree, furnaceOutputCanAccept, addFurnaceOutput, takeFurnaceOre, furnaceSecondsOfFuel, simulateFurnace } = furnace;
const { unitVec3, quatFromZTo, rotateY, quatMul, arrowPlayerZone, sweepArrowAgainstPlayers, simulateArrowOnServer, sweepGunRayAgainstPlayers, gunWorldObstruction } = combat;

function cloneLock(lock) {
  if (!lock) return null;
  return { locked: !!lock.locked, code: lock.locked ? String(lock.code) : null, authorized: Array.isArray(lock.authorized) ? lock.authorized.slice() : [], side: lock.side === -1 ? -1 : 1 };
}

// Lock data embedded in a restored door: same shape the live lock operations
// maintain, with unknown future fields kept by spreading the raw record.
function restoreLock(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const code = typeof raw.code === 'string' || typeof raw.code === 'number' ? String(raw.code) : '';
  const locked = !!raw.locked && /^\d{4}$/.test(code);
  const authorized = [];
  if (Array.isArray(raw.authorized)) for (const id of raw.authorized) {
    if (typeof id === 'string' && id && id.length <= 64 && !authorized.includes(id)) authorized.push(id);
  }
  return { ...raw, locked, code: locked ? code : null, authorized: locked ? authorized : [], side: raw.side === -1 ? -1 : 1 };
}

const ROOM_STATE_KEYS = new Set(['name', 'savedAt', 'clock', 'timeOfDay', 'trees', 'logs', 'resources', 'hemp', 'berries', 'builds', 'deployables', 'drops', 'arrows', 'backpacks', 'chat', 'chatSeq', 'chatLog', 'backpackSeq', 'profiles', 'agents', 'baseBlueprints', 'starterKitRevision']);
// Ops that do not change persistent room state on their own. Everything else
// goes through handleOp as a durable mutation and schedules a quick save.
const QUIET_OPS = new Set(['player:state', 'player:hit', 'arrow:update', 'lock:knock', 'scenery:sync']);
const PROFILE_STATE_KEYS = new Set(['token', 'player', 'inventory', 'selected', 'guns', 'bow', 'equipment', 'lastSeenAt', 'operator', 'operatorExplicit']);
const PLAYER_COLORS_SET = new Set(PLAYER_COLORS);
const EQUIPMENT_IDS = Object.freeze({ shirt: 'field_shirt', jacket: 'field_jacket', trousers: 'cargo_trousers', boots: 'field_boots', rig: 'chest_rig' });

function sanitizeEquipment(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [slot, id] of Object.entries(EQUIPMENT_IDS)) if (raw[slot] === id) out[slot] = id;
  return out;
}

function freshPlayer(id, name, color) {
  return { id, name, color, x: 0, y: 0, z: 0, yaw: 0, headYaw: 0, pitch: 0, ready: false,
    health: 100, hunger: 100, water: 100, alive: true, diedAt: null,
    vx: 0, vz: 0, crouching: false, crouchBlend: 0, anim: null, equipment: {}, torchLit: false };
}

function privateSystemMessage(c, text) {
  if (!c || typeof c.send !== 'function') return;
  try { c.send({ t: 'chat', from: 'server', name: 'Dust', color: '#8fd5ff', text, at: Date.now(), system: true }); }
  catch (e) { /* client may be closing */ }
}

class Room {
  constructor(name, options = {}) {
    this.name = name;
    this.onChange = typeof options.onChange === 'function' ? options.onChange : null;
    // Optional integration hook (for example the opt-in demo bot seeder). It
    // runs after an owner's authoritative state is accepted and ready.
    this.onPlayerReady = null;
    this.clients = new Map();
    this.nextSpawn = 0;
    this.chatLog = [];
    this.chatSeq = 0;
    this.backpackSeq = 0;
    // Host-local operator default: cached interface addresses (tests may pass
    // their own set) and an injectable RNG for server-authoritative beach
    // respawn selection (probes seed it for repeatable picks).
    this.hostAddresses = options.hostAddresses || null;
    this.respawnRandom = typeof options.respawnRandom === 'function' ? options.respawnRandom : Math.random;
    // Room-level marker for the one-time starter-kit reset (legacy save
    // migration). Restored saves below this revision are reset exactly once.
    this.starterKitRevision = STARTER_KIT_REVISION;
    // token -> persistent player profile. Profiles outlive connections: one is
    // created on first join, updated live while its player is online, and kept
    // (offline) so the same browser token resumes the character after restart.
    this.profiles = new Map();
    // Placed generated bases: blueprint + placement + which required slot owns
    // each real deployable uid. Optional spots stay listed as open.
    this.baseBlueprints = [];
    // Client-synced static collision footprints for map-scale terrain walking.
    // Derived navigation data: never persisted or serialized with the room.
    this.navObstacles = { revision: 0, circles: [], rawCount: 0, receivedAt: 0, source: null };
    this._navObstacleBuffer = null;
    this._terrainObstacleOverlay = null; this._terrainObstacleOverlayRevision = -1;
    // Authoritative layered building navigation derived from world.builds /
    // world.deployables. Never persisted: rebuilt lazily when its signature
    // (build/deployable ids/types + door open/lock state) changes.
    this._navWorld = null; this._navWorldSig = null; this._navWorldRevision = 0;
    this._extra = {}; // unknown saved room-level fields, kept across saves
    this.agents = new AgentRuntime(this);
    this.worldView = this.agents.worldView;
    this.world = {
      timeOfDay: 0.30, trees: new Map(), logs: new Map(), resources: new Map(), hemp: new Map(), berries: new Map(),
      builds: new Map(), deployables: new Map(), drops: new Map(), arrows: new Map(),
      players: new Map(), backpacks: new Map(),
    };
    this.lastTick = Date.now();
    this.lastClockSent = 0;
    // 20 Hz keeps smelting responsive for short on/off toggles and makes the
    // fractional fuel/ore clocks feel continuous on every client.
    this.timer = setInterval(() => this.tick(), 50);
    if (this.timer.unref) this.timer.unref();
  }

  // Tell the owning app/persistence layer that something changed. `urgent`
  // mutations (builds, items, inventories, leaves, chat…) trigger a debounced
  // save quickly; movement/furnace ticks only need the periodic snapshot.
  changed(urgent = false) {
    if (!this.onChange) return;
    try { this.onChange(!!urgent); } catch (e) { /* persistence must never break gameplay */ }
  }

  snapshot() {
    const w = this.world;
    return {
      trees: [...w.trees.entries()].map(([i, t]) => ({ i, ...t })),
      logs: [...w.logs.entries()].map(([i, t]) => ({ i, ...t })),
      resources: [...w.resources.entries()].map(([id, t]) => ({ id, ...t })),
      hemp: [...w.hemp.entries()].map(([id, t]) => ({ id, ...t })),
      berries: [...w.berries.entries()].map(([id, t]) => ({ ...t, id, picked: { ...t.picked } })),
      builds: [...w.builds.values()],
      deployables: [...w.deployables.values()].map((rec) => ({
        uid: rec.uid, owner: rec.owner, nid: rec.nid, type: rec.type, data: rec.data,
        ...(rec.type === 'furnace' ? { state: cloneFurnaceState(rec.state) } : {}),
        ...(isChestType(rec.type) ? { state: cloneChestState(rec.state) } : {}),
        ...(rec.type === CUPBOARD_TYPE ? { authorized: Array.isArray(rec.authorized) ? rec.authorized.slice() : [] } : {}),
      })),
      drops: [...w.drops.values()],
      arrows: [...w.arrows.values()].map((a) => {
        const { _worldStick, ...publicArrow } = a;
        return { ...publicArrow };
      }),
      backpacks: [...w.backpacks.values()].map((b) => ({ ...b, items: cloneStacks(b.items) })),
    };
  }

  newToken() { return 'pt_' + crypto.randomBytes(18).toString('base64url'); }

  // Token-bearing browser connections resume their saved character profile.
  // A token that is currently online in this room (second tab) or that points
  // at an already-online player id gets a fresh identity instead, so two live
  // sessions can never fight over one player record.
  attachProfile(client) {
    const now = Date.now();
    const requested = sanitizePlayerToken(client.tokenRequested || '');
    const hostLocal = isHostLocalAddress(client.remoteAddress, this.hostAddresses || undefined);
    let token = '';
    let profile = null;
    let restored = false;
    if (requested) {
      let inUse = false;
      for (const other of this.clients.values()) if (other.playerToken === requested) { inUse = true; break; }
      if (!inUse) {
        const existing = this.profiles.get(requested);
        if (existing) {
          if (!this.clients.has(existing.player.id) && !this.world.players.has(existing.player.id)) {
            token = requested; profile = existing; restored = true;
          }
        } else token = requested;
      }
    }
    if (!profile) {
      if (!token) {
        let attempts = 0;
        do { token = this.newToken(); } while (this.profiles.has(token) && ++attempts < 20);
      }
      let id = client.guestId || client.id;
      if (!id || this.clients.has(id) || this.world.players.has(id) || this.profileById(id)) id = 'p' + crypto.randomBytes(5).toString('hex');
      let name = cleanText(client.requestedName || client.name || '', 18, 'Wanderer');
      const color = PLAYER_COLORS_SET.has(client.guestColor) ? client.guestColor : PLAYER_COLORS[0];
      profile = { token, player: freshPlayer(id, name, color), inventory: starterInventory(), selected: 0, guns: null, bow: null, equipment: {},
        // Operator default is derived from the connection address for every
        // new profile (first tab, extra host tabs, remote players alike).
        // An explicit grant/revoke sets operatorExplicit and wins forever.
        operator: hostLocal, operatorExplicit: false, lastSeenAt: now, _extra: {} };
      this.profiles.set(token, profile);
    } else if (profile.operatorExplicit !== true) {
      // No explicit operator decision was ever made for this character: the
      // current connection address decides (a host-local profile is an
      // operator, a remote one is a regular player). Display names never
      // participate: a returning profile keeps the name set by the last
      // rename instead of having a stale ?name= URL value overwrite it.
      profile.operator = hostLocal;
    }
    const p = profile.player;
    // Noclip is a live inspection mode, never a persisted property of a
    // reconnecting human: a fresh connection starts visible and vulnerable.
    p.noclip = false;
    profile.equipment = sanitizeEquipment(profile.equipment);
    client.profile = profile;
    client.player = p;
    p.equipment = { ...(profile.equipment || {}) };
    client.id = p.id; client.name = p.name; client.color = p.color;
    client.playerToken = token;
    client.identityRestored = restored;
    profile.lastSeenAt = now;
    this.pruneProfiles();
    return profile;
  }

  profileById(id) {
    for (const pr of this.profiles.values()) if (pr.player.id === id) return pr;
    return null;
  }

  pruneProfiles() {
    if (this.profiles.size <= MAX_PLAYER_PROFILES) return;
    const active = new Set();
    for (const c of this.clients.values()) if (c.playerToken) active.add(c.playerToken);
    const offline = [...this.profiles.values()].filter((pr) => !active.has(pr.token))
      .sort((a, b) => (a.lastSeenAt || 0) - (b.lastSeenAt || 0));
    while (this.profiles.size > MAX_PLAYER_PROFILES && offline.length) this.profiles.delete(offline.shift().token);
  }

  youPayload(client) {
    const pr = client.profile;
    const restored = !!client.identityRestored;
    if (!pr) return null;
    return {
      token: client.playerToken, restored,
      operator: pr.operator === true, operatorExplicit: pr.operatorExplicit === true,
      player: restored ? { ...pr.player } : null,
      inventory: restored && Array.isArray(pr.inventory) ? cloneStacks(pr.inventory) : null,
      selected: restored ? pr.selected : 0,
      guns: restored && pr.guns ? { ...pr.guns, magazines: { ...pr.guns.magazines } } : null,
      bow: restored && pr.bow ? { ...pr.bow, chambered: pr.bow.chambered ? 1 : 0 } : null,
      equipment: restored ? sanitizeEquipment(pr.equipment) : {},
    };
  }

  // ---- Operators ----------------------------------------------------------
  // Operator status is keyed by stable player id (profile.player.id), never by
  // display name. `profile.operator` is the effective flag shown in the list;
  // `profile.operatorExplicit` records whether an operator grant/revoke set it
  // (authoritative across reconnects) or it is still the host-local default.
  _profileForOperatorRef(ref) {
    if (!ref) return null;
    if (typeof ref === 'object') {
      if (ref.profile) return ref.profile;
      if (ref.id) return this.profileById(String(ref.id));
      return null;
    }
    return this.profileById(String(ref));
  }

  isOperator(ref) {
    const pr = this._profileForOperatorRef(ref);
    return !!(pr && pr.operator === true);
  }

  // Grant/revoke for any player by stable id. Explicit by default so reconnect
  // and host-local default logic never undo the decision. Returns a structured
  // result for commands/tests; callers enforce the operator-only command gate.
  setOperator(playerId, on, opts = {}) {
    const pr = this.profileById(String(playerId || ''));
    if (!pr) return { ok: false, reason: 'unknown_player' };
    pr.operator = !!on;
    pr.operatorExplicit = opts.explicit !== false;
    const online = this.clients.get(pr.player.id);
    if (online) {
      try { online.send({ t: 'operator:changed', id: pr.player.id, operator: pr.operator, name: pr.player.name }); }
      catch (e) { /* client may be closing */ }
    }
    this.changed(true);
    return { ok: true, id: pr.player.id, name: pr.player.name, operator: pr.operator, explicit: pr.operatorExplicit, online: !!online };
  }

  // Every human profile (online + offline) with stable id, display name and
  // effective operator flag, for `/operator list`.
  operatorList() {
    const rows = [];
    for (const pr of this.profiles.values()) {
      const p = pr.player;
      rows.push({ id: p.id, name: p.name, operator: pr.operator === true, explicit: pr.operatorExplicit === true, online: this.clients.has(p.id) });
    }
    rows.sort((a, b) => (b.online - a.online) || (b.operator - a.operator) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return rows;
  }

  join(client) {
    this.attachProfile(client);
    client.room = this;
    this.clients.set(client.id, client);
    this.world.players.set(client.id, client.player);
    client.send({
      t: 'welcome', id: client.id, name: client.name, color: client.color, room: this.name,
      clock: { timeOfDay: this.world.timeOfDay },
      chat: this.chatLog.map((m) => ({ ...m })),
      tasks: this.agents.worker.listTasks(),
      players: [...this.world.players.values()].map((p) => ({ ...p })),
      snapshot: this.snapshot(),
      you: this.youPayload(client),
    });
    this.broadcast({ t: 'player:join', player: { ...client.player } }, client.id);
    if (client.player.alive === false) this._sendBagsState(client);
    this.changed(true);
  }

  leave(client) {
    if (!this.clients.has(client.id)) return;
    if (client.player) client.player.noclip = false;
    client.noclip = false;
    this.clients.delete(client.id);
    this.world.players.delete(client.id);
    if (client.profile) client.profile.lastSeenAt = Date.now();
    this.broadcast({ t: 'player:leave', id: client.id });
    // Persist the final player state promptly even when other players remain.
    this.changed(true);
    if (this.clients.size === 0) {
      clearInterval(this.timer);
      // The owning transport/app layer removes this room from its room Map and
      // stashes its snapshot: leaving must never wipe the saved world.
      if (this.onEmpty) this.onEmpty(this);
    }
  }

  broadcast(obj, exceptId = null) {
    for (const c of this.clients.values()) if (c.id !== exceptId) c.send(obj);
  }

  // ---- Authoritative player inventory helpers (build costs, upgrades) ----
  _inventoryCount(pr, item) {
    if (!pr || !Array.isArray(pr.inventory)) return 0;
    let n = 0;
    for (const s of pr.inventory) if (s && s.id === item && s.count > 0) n += s.count;
    return n;
  }
  _canAfford(pr, cost) {
    for (const [item, n] of Object.entries(cost || {})) if (this._inventoryCount(pr, item) + 1e-9 < n) return false;
    return true;
  }
  _consumeInventory(pr, cost) {
    if (!this._canAfford(pr, cost)) return false;
    for (const [item, n] of Object.entries(cost || {})) {
      let left = n;
      for (let i = 0; i < pr.inventory.length && left > 1e-9; i++) {
        const s = pr.inventory[i];
        if (!s || s.id !== item || !(s.count > 0)) continue;
        const take = Math.min(s.count, left);
        s.count -= take; left -= take;
        if (s.count <= 1e-9) pr.inventory[i] = null;
      }
      if (left > 1e-9) return false;
    }
    return true;
  }
  // The profile inventory is authoritative for charges the room performs.
  // Push the resulting exact stacks back to the owning client so its local
  // copy (and the next loadout stream) matches without a dupe window.
  _sendInventory(c, reason, extra = {}) {
    if (!c || !c.profile || !Array.isArray(c.profile.inventory)) return;
    c.send({ t: 'inventory:set', inventory: cloneStacks(c.profile.inventory), reason: reason || 'sync', ...extra });
  }

  // ---- Inventory grants / capacity (server-authoritative pickup returns) ----
  _inventoryLimit(id) {
    return Object.prototype.hasOwnProperty.call(config.ITEM_STACK_LIMITS, id) ? config.ITEM_STACK_LIMITS[id] : MAX_STACK;
  }
  _inventoryRoomFor(pr, id, count = 1) {
    if (!pr || !Array.isArray(pr.inventory)) return false;
    const limit = this._inventoryLimit(id);
    let room = 0;
    for (const s of pr.inventory) {
      if (!s) room += limit;
      else if (s.id === id && s.count < limit) room += limit - s.count;
      if (room >= count) return true;
    }
    return room >= count;
  }
  // Add `count` of an item through the ordinary stack/slot inventory rules
  // (top up matching stacks first, then empty slots). All-or-nothing: the
  // caller checks _inventoryRoomFor first, so a short grant is never partial.
  _grantInventory(pr, id, count = 1) {
    if (!pr || !Array.isArray(pr.inventory)) return false;
    if (!this._inventoryRoomFor(pr, id, count)) return false;
    const limit = this._inventoryLimit(id);
    let left = count;
    for (let i = 0; i < pr.inventory.length && left > 0; i++) {
      const s = pr.inventory[i];
      if (s && s.id === id && s.count < limit) { const add = Math.min(limit - s.count, left); s.count += add; left -= add; }
    }
    for (let i = 0; i < pr.inventory.length && left > 0; i++) {
      if (!pr.inventory[i]) { const add = Math.min(limit, left); pr.inventory[i] = { id, count: add }; left -= add; }
    }
    return left === 0;
  }

  // ---- Tool Cupboard protection + build authorization -----------------------
  // Each Tool Cupboard is a 30 m protection circle. A placement/pickup target
  // inside a covering cupboard requires the acting player's stable id in that
  // cupboard's `authorized` list (ownership never implies authorization).
  _pointInPoly(x, z, poly) {
    if (!Array.isArray(poly) || poly.length < 3) return false;
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = Number(poly[i][0]), zi = Number(poly[i][1]);
      const xj = Number(poly[j][0]), zj = Number(poly[j][1]);
      if (![xi, zi, xj, zj].every(Number.isFinite)) continue;
      if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) inside = !inside;
    }
    return inside;
  }
  _cupboardAuthorized(rec, playerId) {
    return !!(rec && Array.isArray(rec.authorized) && rec.authorized.includes(playerId));
  }
  // Every Tool Cupboard whose 30 m circle covers (x,z), nearest first.
  _coveringCupboards(x, z) {
    const out = [];
    for (const rec of this.world.deployables.values()) {
      if (rec.type !== CUPBOARD_TYPE) continue;
      const cx = Number(rec.data && rec.data.x), cz = Number(rec.data && rec.data.z);
      if (!Number.isFinite(cx) || !Number.isFinite(cz)) continue;
      const d = Math.hypot(cx - x, cz - z);
      if (d <= TOOL_CUPBOARD_RADIUS + 1e-9) out.push({ rec, d });
    }
    out.sort((a, b) => a.d - b.d);
    return out.map((o) => o.rec);
  }
  _coveringCupboard(x, z) { return this._coveringCupboards(x, z)[0] || null; }
  // Null when the target is unprotected or the player is authorized to a
  // covering cupboard; otherwise the rejection reason.
  _cupboardGate(playerId, x, z) {
    const covering = this._coveringCupboards(Number(x), Number(z));
    if (!covering.length) return null;
    for (const rec of covering) if (this._cupboardAuthorized(rec, playerId)) return null;
    return 'cupboard_unauthorized';
  }
  // Two 30 m protection circles intersect when centres are closer than 60 m;
  // footprint overlap is strictly implied by that distance.
  _cupboardSpacingConflict(x, z) {
    for (const rec of this.world.deployables.values()) {
      if (rec.type !== CUPBOARD_TYPE) continue;
      const cx = Number(rec.data && rec.data.x), cz = Number(rec.data && rec.data.z);
      if (!Number.isFinite(cx) || !Number.isFinite(cz)) continue;
      if (Math.hypot(cx - x, cz - z) < TOOL_CUPBOARD_MIN_SEPARATION) return rec;
    }
    return null;
  }
  _orientedFootprint(x, z, yaw, width, depth) {
    const cs = Math.cos(yaw), sn = Math.sin(yaw), hx = width / 2, hz = depth / 2;
    return [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]].map(([lx, lz]) =>
      [x + lx * cs + lz * sn, z - lx * sn + lz * cs]);
  }
  // Tool Cupboard placement is valid only when its whole 1.15 x 0.70 footprint
  // sits on a foundation or floor slab at the reported base height. Bare
  // ground (no slab record) is rejected here. Returns {ok, base} or {reason}.
  _validCupboardPlacement(data) {
    const dims = gameRules.DEPLOYABLE_DIMS.tool_cupboard;
    const x = Number(data.x), z = Number(data.z), yaw = Number(data.yaw) || 0;
    const base = Number(data.base);
    if (![x, z, base].every(Number.isFinite)) return { ok: false, reason: 'invalid_placement' };
    if (Math.abs(x) > 10000 || Math.abs(z) > 10000 || base < -1000 || base > 5000) return { ok: false, reason: 'invalid_placement' };
    const footprint = this._orientedFootprint(x, z, yaw, dims.width, dims.depth);
    let best = null;
    for (const rec of this.world.builds.values()) {
      if (!rec || !rec.d) continue;
      const t = rec.type;
      if (t !== 'foundation_sq' && t !== 'foundation_tri' && t !== 'floor_sq' && t !== 'floor_tri') continue;
      const d = rec.d;
      const top = Number(d.top != null ? d.top : d.maxY);
      if (!Number.isFinite(top)) continue;
      if (Math.abs(top - base) > 0.12) continue;
      if (!Array.isArray(d.poly) || d.poly.length < 3) continue;
      if (!footprint.every(([px, pz]) => this._pointInPoly(px, pz, d.poly))) continue;
      if (!best || Math.abs(top - base) < Math.abs(best.top - base)) best = { top, uid: rec.uid, type: t };
    }
    if (!best) return { ok: false, reason: 'not_on_foundation' };
    return { ok: true, base: best.top, host: best };
  }

  // ---- Sleeping bags: ownership, cooldowns, respawn projections -------------
  // Noclip inspection protection applies only to real human players, never to
  // bots. It gates every authoritative damage path and bot perception filters.
  _isNoclipProtected(target) { return !!(target && target.isBot !== true && target.noclip === true); }
  _bagName(rec) {
    const raw = rec && rec.data && typeof rec.data.name === 'string' ? rec.data.name : '';
    return cleanText(raw, SLEEPING_BAG_NAME_MAX, SLEEPING_BAG_DEFAULT_NAME) || SLEEPING_BAG_DEFAULT_NAME;
  }
  _bagCooldownUntil(rec) {
    const n = Number(rec && rec.data && rec.data.cooldownUntil);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  // All sleeping bags owned by one stable player id, ordered by creation (uid).
  _ownedBags(playerId) {
    const out = [];
    for (const rec of this.world.deployables.values()) {
      if (rec.type === SLEEPING_BAG_TYPE && rec.owner === playerId) out.push(rec);
    }
    out.sort((a, b) => String(a.uid).localeCompare(String(b.uid)));
    return out;
  }
  // Death-list projection: server-owned cooldown timestamps projected against
  // the room clock; expired bags are immediately available again.
  bagListFor(playerId, now = Date.now()) {
    const bags = [];
    for (const rec of this._ownedBags(playerId)) {
      const until = this._bagCooldownUntil(rec);
      const remainingMs = Math.max(0, until - now);
      bags.push({
        uid: rec.uid, name: this._bagName(rec), cooldownUntil: until,
        remainingMs, available: remainingMs <= 0,
        x: Number(rec.data && rec.data.x) || 0, z: Number(rec.data && rec.data.z) || 0,
        base: Number(rec.data && rec.data.base) || 0,
      });
    }
    return bags;
  }
  bagsStatePayload(playerId, now = Date.now()) {
    return { t: 'bags:state', bags: this.bagListFor(playerId, now), now };
  }
  _sendBagsState(c) {
    if (!c || !c.profile) return;
    try { c.send(this.bagsStatePayload(c.id)); } catch (e) { /* client may be closing */ }
  }
  _broadcastBagUpdate(rec, now = Date.now()) {
    try {
      this.broadcast({ t: 'bag:update', uid: rec.uid, owner: rec.owner, name: this._bagName(rec),
        cooldownUntil: this._bagCooldownUntil(rec), remainingMs: Math.max(0, this._bagCooldownUntil(rec) - now), now });
    } catch (e) { /* ignore */ }
  }
  // Starting a bag's cooldown also puts every OTHER bag owned by the same
  // player within 100 m of the used bag on the same cooldown. Returns changed.
  _startBagCooldown(usedRec, now = Date.now()) {
    const until = now + SLEEPING_BAG_COOLDOWN_MS;
    const ux = Number(usedRec.data && usedRec.data.x) || 0;
    const uz = Number(usedRec.data && usedRec.data.z) || 0;
    const changed = [];
    for (const rec of this._ownedBags(usedRec.owner)) {
      const rx = Number(rec.data && rec.data.x) || 0;
      const rz = Number(rec.data && rec.data.z) || 0;
      if (rec === usedRec || Math.hypot(rx - ux, rz - uz) <= SLEEPING_BAG_RADIUS + 1e-9) {
        const prev = this._bagCooldownUntil(rec);
        rec.data.cooldownUntil = until;
        changed.push(rec);
        if (prev !== until) this._broadcastBagUpdate(rec, now);
      }
    }
    return changed;
  }

  // ---- Structural placement validation (server-side, uses the manifest) ---
  _buildBounds(rec) {
    const d = rec && rec.d ? rec.d : {};
    const pts = [];
    const addPoly = (poly) => { if (Array.isArray(poly)) for (const q of poly) if (Array.isArray(q) && Number.isFinite(Number(q[0])) && Number.isFinite(Number(q[1]))) pts.push([Number(q[0]), Number(q[1])]); };
    addPoly(d.poly);
    if (Array.isArray(d.polys)) for (const q of d.polys) addPoly(q);
    if (!pts.length) {
      const x = Number(d.cx != null ? d.cx : (Array.isArray(d.mid) ? d.mid[0] : d.x));
      const z = Number(d.cz != null ? d.cz : (Array.isArray(d.mid) ? d.mid[1] : d.z));
      if (Number.isFinite(x) && Number.isFinite(z)) { pts.push([x - 1.6, z - 1.6], [x + 1.6, z + 1.6]); }
    }
    if (!pts.length) return null;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of pts) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z; }
    let y0 = Number.isFinite(Number(d.minY)) ? Number(d.minY) : Number(d.bottom);
    let y1 = Number.isFinite(Number(d.maxY)) ? Number(d.maxY) : Number(d.top);
    if (!Number.isFinite(y0)) y0 = Number.isFinite(Number(d.base)) ? Number(d.base) : 0;
    if (!Number.isFinite(y1)) y1 = Number.isFinite(Number(d.base)) ? Number(d.base) + building.pieceHeight(rec.type) : y0 + 3;
    if (y1 < y0) { const t = y0; y0 = y1; y1 = t; }
    return { minX, maxX, minZ, maxZ, minY: y0 - 0.05, maxY: y1 + 0.05 };
  }
  // Entry distance of a segment into an axis-aligned box, or null when clear.
  _segmentHitsBox(a, b, box) {
    let t0 = 0, t1 = 1;
    for (const [o, e, lo, hi] of [[a[0], b[0], box.minX, box.maxX], [a[1], b[1], box.minY, box.maxY], [a[2], b[2], box.minZ, box.maxZ]]) {
      const d = e - o;
      if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) return null; continue; }
      let u = (lo - o) / d, v = (hi - o) / d;
      if (u > v) { const t = u; u = v; v = t; }
      if (u > t0) t0 = u;
      if (v < t1) t1 = v;
      if (t0 > t1) return null;
    }
    return t0;
  }
  _lineOfSightToBuild(p, targetUid, targetPoint) {
    const from = [p.x, p.y + ARROW_EYE_HEIGHT, p.z];
    for (const rec of this.world.builds.values()) {
      if (rec.uid === targetUid) continue;
      const box = this._buildBounds(rec);
      if (!box) continue;
      const t = this._segmentHitsBox(from, targetPoint, box);
      if (t !== null && t > 0.02 && t < 0.98) return false;
    }
    return true;
  }

  // ---- Reusable player -> container (chest / furnace) access policy --------
  // Authoritative reach + line-of-sight check shared with the browser
  // crosshair guard (shared/container-access.js). `playerLike` is any body
  // position at the feet: a human `c.player` or a bot's player record
  // { x, y, z, alive?, health? }. Eyes sit ARROW_EYE_HEIGHT above the feet.
  // The line from the eye to the container's centre must not cross a solid
  // wall, a window's glass, a closed door leaf or a floor/foundation slab; an
  // open doorway is a real opening and a window is not reachable through.
  // Reach is measured from the eye to the nearest point of the container's
  // volume (chest 4.6 m, furnace 5.5 m - the client crosshair reaches).
  // Returns { ok, reason: null|'unknown_container'|'invalid_player'|'dead'|'invalid_position'|'too_far'|'occluded',
  //           distance, reach, blocker, target, eye }.
  // Bots additionally have a stricter "must be inside the walled room" rule in
  // server/agents/interior.js; this helper is the common reach/LOS half.
  containerAccess(playerLike, rec) {
    if (!rec) return { ok: false, reason: 'unknown_container', distance: Infinity, reach: 0, blocker: null, target: null, eye: null };
    if (!playerLike || playerLike.alive === false || (Number.isFinite(playerLike.health) && !(playerLike.health > 0))) {
      return { ok: false, reason: 'dead', distance: Infinity, reach: 0, blocker: null, target: null, eye: null };
    }
    const px = Number(playerLike.x), py = Number(playerLike.y), pz = Number(playerLike.z);
    if (![px, py, pz].every(Number.isFinite)) {
      return { ok: false, reason: 'invalid_player', distance: Infinity, reach: 0, blocker: null, target: null, eye: null };
    }
    const eye = { x: px, y: py + ARROW_EYE_HEIGHT, z: pz };
    return containerAccess.evaluateContainerAccess({
      eye, container: rec,
      builds: this.world.builds.values(), deployables: this.world.deployables.values(),
    });
  }
  // Alias kept for callers that prefer the explicit name.
  containerAccessFor(playerLike, rec) { return this.containerAccess(playerLike, rec); }
  _buildUpgradePoint(rec) {
    const d = rec.d || {};
    if (rec.type === 'foundation_sq' || rec.type === 'foundation_tri') {
      return [Number(d.cx != null ? d.cx : d.x) || 0, (Number(d.top) + Number(d.bottom)) / 2, Number(d.cz != null ? d.cz : d.z) || 0];
    }
    // Wall family (including the half-height Half Wall) uses the midpoint and
    // real base..top band for the hammer upgrade reach point.
    if (building.isWallType(rec.type)) {
      return [Number(d.cx != null ? d.cx : (Array.isArray(d.mid) ? d.mid[0] : 0)) || 0, (Number(d.base) + Number(d.top)) / 2, Number(d.cz != null ? d.cz : (Array.isArray(d.mid) ? d.mid[1] : 0)) || 0];
    }
    if (rec.type === 'floor_sq' || rec.type === 'floor_tri') {
      return [Number(d.cx != null ? d.cx : d.x) || 0, Number(d.top) - 0.15, Number(d.cz != null ? d.cz : d.z) || 0];
    }
    return [Number(d.cx != null ? d.cx : d.x) || 0, (Number(d.base) || 0) + 1.2, Number(d.cz != null ? d.cz : d.z) || 0];
  }

  // World XZ target of a structural placement descriptor (the same centre
  // fallbacks _validBuildPlacement accepts). Used by the Tool Cupboard gate.
  _buildPlacementPoint(d) {
    if (!d || typeof d !== 'object') return null;
    const x = Number(d.cx != null ? d.cx : (Number.isFinite(Number(d.x)) ? d.x : (Array.isArray(d.mid) ? d.mid[0] : NaN)));
    const z = Number(d.cz != null ? d.cz : (Number.isFinite(Number(d.z)) ? d.z : (Array.isArray(d.mid) ? d.mid[1] : NaN)));
    return Number.isFinite(x) && Number.isFinite(z) ? [x, z] : null;
  }

  // ---- Server-authoritative random beach respawn -----------------------------
  // Dry, low, gently sloped shoreline ground, clear of structures, deployables,
  // trees, resource nodes, static nav obstacles and other players. Randomness
  // comes from room.respawnRandom (injectable) with a deterministic fallback
  // sweep so a respawn always lands on valid dry walkable shoreline.
  _beachSpawnBlocked(x, z, y) {
    for (const rec of this.world.builds.values()) {
      const box = this._buildBounds(rec);
      if (box && x > box.minX - 1.0 && x < box.maxX + 1.0 && z > box.minZ - 1.0 && z < box.maxZ + 1.0 && y < box.maxY + 1.5) return true;
      if (rec && rec.d && Array.isArray(rec.d.poly) && this._pointInPoly(x, z, rec.d.poly)) return true;
    }
    for (const rec of this.world.deployables.values()) {
      const px = Number(rec.data && rec.data.x), pz = Number(rec.data && rec.data.z);
      if (Number.isFinite(px) && Number.isFinite(pz) && Math.hypot(px - x, pz - z) < 1.6) return true;
    }
    for (const t of this.world.trees.values()) {
      if (t && t.state === 'alive' && Number.isFinite(Number(t.x)) && Math.hypot(Number(t.x) - x, Number(t.z) - z) < 1.4) return true;
    }
    for (const r of this.world.resources.values()) {
      if (r && r.alive !== false && Number.isFinite(Number(r.x)) && Math.hypot(Number(r.x) - x, Number(r.z) - z) < 1.6) return true;
    }
    const circles = this.navObstacles && Array.isArray(this.navObstacles.circles) ? this.navObstacles.circles : [];
    for (const c of circles) {
      if (!c || !Number.isFinite(Number(c.x)) || !Number.isFinite(Number(c.z))) continue;
      const r = Math.max(0, Number(c.r != null ? c.r : c.radius) || 0);
      if (Math.hypot(Number(c.x) - x, Number(c.z) - z) < r + 0.9) return true;
    }
    for (const p of this.world.players.values()) {
      if (p && Number.isFinite(Number(p.x)) && Math.hypot(Number(p.x) - x, Number(p.z) - z) < 1.0) return true;
    }
    return false;
  }
  _beachCandidateAt(x, z) {
    const limit = terrain.WORLD_SIZE / 2 - 4;
    if (Math.abs(x) > limit || Math.abs(z) > limit) return null;
    const h = terrain.sampleTerrain(x, z);
    if (!(h >= BEACH_SPAWN_MIN_HEIGHT) || h > BEACH_SPAWN_MAX_HEIGHT) return null;
    const step = 1.2;
    for (const [dx, dz] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
      const dh = Math.abs(terrain.sampleTerrain(x + dx, z + dz) - h) / step;
      if (dh > BEACH_SPAWN_MAX_SLOPE) return null;
    }
    // Near the shoreline: walking seaward reaches open water within 44 m.
    const len = Math.hypot(x, z) || 1;
    const ox = x / len, oz = z / len;
    let seaDist = -1;
    for (let d = 4; d <= BEACH_SPAWN_SEA_RANGE; d += 4) {
      if (terrain.sampleTerrain(x + ox * d, z + oz * d) < TERRAIN_WATER_LEVEL) { seaDist = d; break; }
    }
    if (seaDist < 0) return null;
    if (this._beachSpawnBlocked(x, z, h)) return null;
    return { x, y: h, z, seaDistance: seaDist };
  }
  _shoreCandidate(angle, inland) {
    const ox = Math.cos(angle), oz = Math.sin(angle);
    // Walk inward from open water until the first dry-enough shoreline sample.
    let shoreR = null;
    for (let r = 4300; r >= 800; r -= 5) {
      if (terrain.sampleTerrain(ox * r, oz * r) >= BEACH_SPAWN_MIN_HEIGHT) { shoreR = r; break; }
    }
    if (shoreR === null) return null;
    for (const off of [inland, inland + 10, inland + 20, inland + 30]) {
      const r = shoreR - off;
      if (r < 500) continue;
      const c = this._beachCandidateAt(ox * r, oz * r);
      if (c) return c;
    }
    return null;
  }
  _pickBeachSpawn() {
    const rng = typeof this.respawnRandom === 'function' ? this.respawnRandom : Math.random;
    for (let i = 0; i < BEACH_SPAWN_CANDIDATES; i++) {
      const a = (Number(rng()) || 0) * Math.PI * 2;
      const inland = (Number(rng()) || 0) * 120;
      const c = this._shoreCandidate(a, inland);
      if (c) return c;
    }
    // Deterministic sweep fallback: same shoreline rule, fixed angles.
    for (let ai = 0; ai < 120; ai++) {
      const a = (ai / 120) * Math.PI * 2 + 0.013;
      for (const inland of [20, 50, 80, 0, 100, 120, 140]) {
        const c = this._shoreCandidate(a, inland);
        if (c) return c;
      }
    }
    // Last resort inside the island (still dry land, never open water).
    for (let r = 3000; r >= 1200; r -= 20) {
      for (let ai = 0; ai < 72; ai++) {
        const a = ai * (Math.PI * 2 / 72);
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        const h = terrain.sampleTerrain(x, z);
        if (h >= BEACH_SPAWN_MIN_HEIGHT && h <= 10) return { x, y: h, z, seaDistance: 0 };
      }
    }
    return { x: 0, y: terrain.sampleTerrain(0, 0), z: 0, seaDistance: 0 };
  }

  // A safe standing point on/adjacent to a sleeping bag's host surface.
  _bagSpawnBlocked(rec, x, z, y) {
    for (const b of this.world.builds.values()) {
      if (!b || !b.d) continue;
      const box = this._buildBounds(b);
      if (box && x > box.minX + 0.22 && x < box.maxX - 0.22 && z > box.minZ + 0.22 && z < box.maxZ - 0.22 && y < box.maxY - 0.3) return true;
    }
    for (const r of this.world.deployables.values()) {
      // Sleeping bags are low walk-over bedrolls: another bag does not make a
      // respawn spot unsafe (a second bag can sit right beside the first).
      if (r === rec || r.type === SLEEPING_BAG_TYPE) continue;
      const px = Number(r.data && r.data.x), pz = Number(r.data && r.data.z);
      if (Number.isFinite(px) && Math.hypot(px - x, pz - z) < 0.7) return true;
    }
    for (const t of this.world.trees.values()) {
      if (t && t.state === 'alive' && Number.isFinite(Number(t.x)) && Math.hypot(Number(t.x) - x, Number(t.z) - z) < 0.7) return true;
    }
    for (const r of this.world.resources.values()) {
      if (r && r.alive !== false && Number.isFinite(Number(r.x)) && Math.hypot(Number(r.x) - x, Number(r.z) - z) < 0.9) return true;
    }
    return false;
  }
  _bagRespawnPoint(rec) {
    const d = rec.data || {};
    const bx = Number(d.x) || 0, bz = Number(d.z) || 0;
    let baseY = Number(d.base);
    // Prefer the real host slab top when the bag sits on a structure.
    let hostTop = null;
    for (const b of this.world.builds.values()) {
      if (!b || !b.d || !Array.isArray(b.d.poly)) continue;
      const t = b.type;
      if (t !== 'foundation_sq' && t !== 'foundation_tri' && t !== 'floor_sq' && t !== 'floor_tri') continue;
      const top = Number(b.d.top != null ? b.d.top : b.d.maxY);
      if (Number.isFinite(top) && Math.abs(top - baseY) <= 0.15 && this._pointInPoly(bx, bz, b.d.poly)) { hostTop = top; break; }
    }
    if (hostTop != null) baseY = hostTop;
    if (!Number.isFinite(baseY)) baseY = terrain.sampleTerrain(bx, bz);
    const offsets = [[0, 0], [0, 0.9], [0, -0.9], [0.9, 0], [-0.9, 0], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]];
    for (const [dx, dz] of offsets) {
      const x = bx + dx, z = bz + dz;
      let h = baseY;
      if (dx !== 0 || dz !== 0) {
        let slabTop = null;
        for (const b of this.world.builds.values()) {
          if (!b || !b.d || !Array.isArray(b.d.poly)) continue;
          const t = b.type;
          if (t !== 'foundation_sq' && t !== 'foundation_tri' && t !== 'floor_sq' && t !== 'floor_tri') continue;
          const top = Number(b.d.top != null ? b.d.top : b.d.maxY);
          if (Number.isFinite(top) && Math.abs(top - baseY) < 0.4 && this._pointInPoly(x, z, b.d.poly)) { slabTop = top; break; }
        }
        h = slabTop != null ? slabTop : terrain.sampleTerrain(x, z);
        // A ground bag's adjacent standing spot must be on the same ground
        // level; never teleport the respawn onto an arbitrary cliff slope.
        if (slabTop == null && Math.abs(h - baseY) > 0.4) continue;
      }
      if (!this._bagSpawnBlocked(rec, x, z, h)) return { x, y: h, z, yaw: Number(d.yaw) || 0 };
    }
    return { x: bx, y: baseY, z: bz, yaw: Number(d.yaw) || 0 };
  }
  // Terrain truth for authoritative foundation placement: the same world
  // height function the bots' world view uses (the deterministic island
  // sampler in production; tests inject their own through enableWorldView).
  _buildHeightAt() {
    const wv = this.worldView;
    return wv && typeof wv.heightAt === 'function' ? (x, z) => wv.heightAt(x, z) : (x, z) => terrain.sampleTerrain(x, z);
  }
  // Server-authoritative foundation placement for a human build:add request.
  // The client descriptor is only a request. The room rebuilds the footprint
  // from type/x/z/yaw, re-runs the SHARED player foundation rule
  // (shared/building-pieces.js foundationTopRule: free local nominal, or a
  // snapped same-level / +-1.5 m stepped join to an existing foundation under
  // the slope / max-above-ground / not-buried terrain checks) and derives the
  // stored record itself: server-built polygon, validated top and its own
  // terrain-following skirt (lowest local ground - 0.6 m). Client geometry is
  // never trusted or stored. Returns null for non-foundation pieces.
  _foundationBuildDescriptor(d) {
    const type = d && d.type;
    if (type !== 'foundation_sq' && type !== 'foundation_tri') return null;
    const { foundationPoly } = require('./agents/actions');
    const finite = (v) => Number.isFinite(Number(v));
    const x = Number(d.x != null ? d.x : d.cx), z = Number(d.z != null ? d.z : d.cz);
    const yaw = finite(d.yaw) ? Number(d.yaw) : 0;
    const top = Number(d.top != null ? d.top : d.maxY);
    if (![x, z, yaw, top].every(Number.isFinite) || Math.abs(x) > 10000 || Math.abs(z) > 10000 || Math.abs(top) > 5000) return { ok: false, reason: 'invalid_placement' };
    const poly = foundationPoly(type, x, z, yaw);
    const rule = building.foundationTopRule(poly, x, z, top, this._buildHeightAt(), this.world.builds.values());
    if (!rule.ok) {
      return { ok: false, reason: rule.reason === 'no_terrain_support' ? 'no_terrain_support' : 'bad_ground_fit',
        detail: rule.detail ? { ...rule.detail, mode: rule.mode || null } : { fit: rule.fit || null } };
    }
    const bottom = rule.fit.low - building.FOUNDATION_SINK;
    // Authoritative geometry wins over every client field, while harmless
    // extra/unknown descriptor fields are still kept for forward-compatible
    // persistence (export -> restore -> export round trips).
    return { ok: true, d: { ...d, type, x, z, cx: x, cz: z, yaw, poly, top: rule.top, bottom, minY: bottom, maxY: rule.top,
      step: rule.step || 0, mode: rule.mode } };
  }
  _validBuildPlacement(c, d) {
    const type = d.type;
    if (!building.isStructuralPiece(type)) return 'unsupported_piece';
    const finite = (v) => Number.isFinite(Number(v));
    const hasCenter = (finite(d.cx) && finite(d.cz)) || (finite(d.x) && finite(d.z)) || (Array.isArray(d.mid) && finite(d.mid[0]) && finite(d.mid[1]));
    if (!hasCenter) return 'invalid_placement';
    // Foundation footprints are rebuilt server-side by _foundationBuildDescriptor.
    if (d.poly !== undefined && (!Array.isArray(d.poly) || d.poly.length < 3 || !d.poly.every((q) => Array.isArray(q) && finite(q[0]) && finite(q[1])))) return 'invalid_placement';
    for (const k of ['x', 'z', 'cx', 'cz', 'top', 'bottom', 'base', 'minY', 'maxY', 'yaw']) {
      if (d[k] !== undefined && !finite(d[k])) return 'invalid_placement';
    }
    const cx = Number(d.cx != null ? d.cx : (finite(d.x) ? d.x : (Array.isArray(d.mid) ? d.mid[0] : 0)));
    const cz = Number(d.cz != null ? d.cz : (finite(d.z) ? d.z : (Array.isArray(d.mid) ? d.mid[1] : 0)));
    if (Math.abs(cx) > 10000 || Math.abs(cz) > 10000) return 'invalid_placement';
    const ownerNids = new Set();
    for (const b of this.world.builds.values()) if (b.owner === c.id) ownerNids.add(b.nid);
    for (const key of ['fid', 'sup', 'snapFloor']) {
      if (d[key] != null && !ownerNids.has(Number(d[key]))) return 'invalid_support';
    }
    if (!(type === 'foundation_sq' || type === 'foundation_tri') && d.fid == null && d.sup == null && d.snapFloor == null) return 'invalid_support';
    return null;
  }

  // ---- Server-owned AI actors ---------------------------------------------
  // These are direct Room APIs for the server/runtime and test harnesses, not
  // client ops. A bot is an ordinary world.players entry with no Client/socket;
  // spawning one never goes through WebSocket/op parsing. See agents/runtime.js.
  spawnBot(options = {}) {
    const bot = this.agents.spawn(options);
    if (bot) this.changed(true);
    return bot;
  }

  removeBot(id, options = {}) {
    if (!this.agents.remove(id, options)) return false;
    this.changed(true);
    return true;
  }

  // Operator-only team reassignment used to form a second ordinary bot group
  // in the same room. It changes the bot's replicated team relation; all
  // beliefs/intents are group state keyed by that team id.
  setBotTeam(id, teamId) {
    const rec = this.agents.get(String(id));
    const team = typeof teamId === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(teamId) ? teamId : '';
    if (!rec) return { ok: false, reason: 'unknown_bot' };
    if (!team) return { ok: false, reason: 'bad_team' };
    rec.player.teamId = team;
    this.agents._broadcastState(rec.player);
    this.agents.record('command:team', { botId: rec.id, teamId: team });
    this.changed(true);
    return { ok: true, botId: rec.id, name: rec.player.name, teamId: team };
  }

  // Death loot: every real inventory stack a bot carries becomes an ordinary
  // physical world drop at its body position. Called only for lethal combat
  // removal (not /kickbots or other administrative removal).
  dropBotLoot(rec) {
    if (!rec || !rec.inventory || !rec.player) return [];
    const w = this.world, p = rec.player, dropped = [];
    let i = 0;
    for (const stack of rec.inventory) {
      if (!stack || !stack.id || !(stack.count > 0) || w.drops.size >= 5000) continue;
      let uid;
      do { uid = rec.id + ':death-' + (++this._botDropSeq || (this._botDropSeq = 1)); } while (w.drops.has(uid));
      const a = i * 0.7, r = i === 0 ? 0 : 0.18;
      const drop = { uid, owner: rec.id, id: stack.id, count: stack.count,
        pos: [p.x + Math.cos(a) * r, p.y + 0.25, p.z + Math.sin(a) * r], quat: [0, 0, 0, 1], sleeping: false, stuck: false, arrow: false };
      w.drops.set(uid, drop);
      this.broadcast({ t: 'drop:add', rec: { ...drop, pos: drop.pos.slice(), quat: drop.quat.slice() } });
      dropped.push(uid); i++;
    }
    if (dropped.length) this.changed(true);
    return dropped;
  }

  // ---- Phase 2 semantic bot actions ----------------------------------------
  // One concrete primitive at a time. Validation, wind-up/impact timing, real
  // inventory/container moves and replicated world effects live in
  // agents/actions.js; no input/mouse events or direct state setters are used.
  botAimAt(id, point) { return this.agents.aimBotAtPoint(id, point); }
  botAct(id, type, params = {}) {
    const result = this.agents.actions.start(id, type, params);
    if (result.ok) this.changed(true);
    return result;
  }
  botAction(id) { return this.agents.actions.get(id); }
  botCancelAction(id, reason = 'cancelled') {
    const result = this.agents.actions.cancel(id, reason);
    if (result.ok) this.changed(true);
    return result;
  }

  // ---- Phase 4: world view + scripted worker action runner ----------------
  // The view is read-only towards the world. Catalog registration is for
  // deterministic static scenery locations that server adapters own; health,
  // contents, stations, doors and players are always read from room.world.
  enableWorldView(options = {}) {
    this.worldView.configure(options);
    return this.worldView;
  }
  // Start an explicit ordered worker script. Progress is derived/transient;
  // only ordinary physical bot/world mutations made by Phase 2 persist.
  botRunScript(id, stepsOrPlan, options = {}) {
    const result = this.agents.worker.start(id, stepsOrPlan, options);
    if (result.ok) this.changed(false);
    return result;
  }
  botTask(id) { return this.agents.worker.get(id); }
  botInterruptTask(id, reason = 'interrupted', options = {}) {
    const result = this.agents.worker.interrupt(id, reason, options);
    if (result.ok) this.changed(false);
    return result;
  }
  botResumeTask(id) {
    const result = this.agents.worker.resume(id);
    if (result.ok) this.changed(false);
    return result;
  }
  botCancelTask(id, reason = 'cancelled') {
    const result = this.agents.worker.cancel(id, reason);
    if (result.ok) this.changed(true);
    return result;
  }

  // ---- Phase 5: job ledger + BaseManager physical supply contracts ---------
  createBaseManager(plan, options = {}) {
    const { BaseManager } = require('./agents/base-manager');
    const manager = new BaseManager(this, this.agents, plan, { ...options, board: this.agents.jobs });
    this.agents.record('manager:created', { manager: manager.id, workers: manager.plan.workers.slice(), targets: manager.plan.targets });
    return manager;
  }
  getBaseManager(id) { const m = this.agents.baseManagers.get(String(id)); return m ? m.snapshot() : null; }
  stopBaseManager(id, reason = 'stopped') {
    const m = this.agents.baseManagers.get(String(id)); if (!m) return false;
    m.cancel(reason); return true;
  }

  // ---- Phase 6: opt-in tactical combat slice --------------------------------
  enableTactics(options = {}) {
    if (!this.agents.tactics) { const { TacticalRuntime } = require('./agents/tactics'); this.tactics = this.agents.tactics = new TacticalRuntime(this, this.agents, options); }
    return this.tactics;
  }
  registerFighter(id, options = {}) { return this.tactics ? this.tactics.register(id, options) : null; }
  fighterState(id) { return this.tactics ? this.tactics.get(id) : null; }
  setSquadOrder(id, order, options = {}) { return this.tactics ? this.tactics.setOrder(id, order, options) : false; }
  squadSnapshot(id) { return this.tactics ? this.tactics.squad(id).snapshot(this.tactics.nowValue || Date.now()) : null; }

  // ---- Phase 7: campaign / mission controller -------------------------------
  enableMissions() {
    if (!this.agents.missions) { const { MissionRuntime } = require('./agents/missions'); this.missions = this.agents.missions = new MissionRuntime(this, this.agents); }
    return this.missions;
  }
  createMission(def) { return this.enableMissions().create(def); }
  getMission(id) { return this.agents.missions ? this.agents.missions.snapshot(id) : null; }
  listMissions() { return this.agents.missions ? this.agents.missions.list() : []; }
  createDefense(def) { return this.enableMissions().createDefense(def); }
  getDefense(id) { return this.agents.missions ? this.agents.missions.defenseSnapshot(id) : null; }
  listDefenses() { return this.agents.missions ? this.agents.missions.listDefenses() : []; }

  // ---- Phase 3 server-side navigation --------------------------------------
  // Navigation is opt-in per room (small arena/prefab slice). installNavigation
  // returns the runtime; navigateBot returns a path or a concrete failure.
  enableNavigation(options = {}) {
    if (this.navigation && this.agents.navigation === this.navigation) return this.navigation;
    const { NavigationRuntime } = require('./agents/navigation');
    this.navigation = new NavigationRuntime(this, options);
    this.agents.navigation = this.navigation;
    // Explicit old NavigationRuntime users are the legacy arena/test backend.
    // New gameplay commands enable the shared activities/map navigator instead.
    this.agents.activities.disableForLegacyArena();
    return this.navigation;
  }
  // Slice A: opt a room into the shared map/layered movement service used by
  // WorkerRunner, tactical movement and missions. Safe to call repeatedly.
  enableActivities() {
    return this.agents.activities.enable();
  }
  // Slice B: a construction site is an intention + live ledger; it only makes
  // real pieces through bot work orders. No finished-base materialisation here.
  createConstructionSite(options) { const res = this.agents.constructions.createSite(options); if (res.ok) this.changed(true); return res; }
  getConstructionSite(id) { return this.agents.constructions.snapshot(id); }
  describeConstructionSite(id) { return this.agents.constructions.describe(id); }
  stopConstructionSite(id, reason = 'stopped') { const res = this.agents.constructions.cancel(id, reason); if (res.ok) this.changed(true); return res; }
  resumeConstructionSite(id) { const res = this.agents.constructions.resume(id); if (res.ok) this.changed(true); return res; }
  botActivity(id) {
    return this.agents.activities ? this.agents.activities.describe(id) : null;
  }
  botNavigateTo(id, goal, options = {}) {
    if (!this.agents.navigation) return { ok: false, reason: 'no_navigation' };
    const result = this.agents.navigation.navigate(id, goal, options);
    if (result.ok) this.changed(false);
    return result;
  }
  botNavigation(id) { return this.agents.navigation ? this.agents.navigation.get(id) : null; }
  botStopNavigation(id, reason = 'stopped') {
    if (!this.agents.navigation) return false;
    const ok = this.agents.navigation.cancel(id, reason);
    if (ok) this.changed(false);
    return ok;
  }
  botWalkTo(id, goal, options = {}) {
    const result = this.agents.terrainWalker.walk(id, goal, options);
    if (result.ok) this.changed(false);
    return result;
  }
  botStopWalk(id, reason = 'stopped') {
    const ok = this.agents.terrainWalker.cancel(id, reason);
    if (ok) this.changed(false);
    return ok;
  }
  botWalkState(id) { return this.agents.terrainWalker ? this.agents.terrainWalker.get(id) : null; }
  // Receive one chunk of a client's compact static-collision catalog. Each
  // circle is [quantizedX*10, quantizedZ*10, ceil(radiusMetres*100)]. The
  // catalog is advisory server-side navigation data derived from the same
  // deterministic world the client renders; it is bounded, validated, and
  // never persisted. A complete snapshot atomically replaces the previous one.
  receiveNavObstaclePart(c, msg) {
    if (!c || !msg || msg.v !== 1) return false;
    const seq = Number(msg.seq), parts = Number(msg.parts), part = Number(msg.part), total = Number(msg.total);
    if (!Number.isSafeInteger(seq) || seq <= 0 || !Number.isSafeInteger(parts) || parts < 1 || parts > 16 || !Number.isSafeInteger(part) || part < 0 || part >= parts || !Number.isSafeInteger(total) || total < 0 || total > 48000) return false;
    if (!Array.isArray(msg.circles) || msg.circles.length % 3 !== 0 || msg.circles.length / 3 > 3000) return false;
    let buf = this._navObstacleBuffer;
    if (!buf || buf.from !== c.id || buf.seq !== seq || buf.parts !== parts || buf.total !== total) {
      if (part !== 0) return false;
      buf = this._navObstacleBuffer = { from: c.id, seq, parts, total, chunks: new Array(parts).fill(null), received: 0, bytes: 0 };
    }
    if (buf.chunks[part]) return false;
    buf.chunks[part] = msg.circles.slice(); buf.received++; buf.bytes += msg.circles.length;
    if (buf.received < parts) return true;
    this._navObstacleBuffer = null;
    if (buf.bytes !== total * 3) return false;
    const circles = [];
    const half = terrain.WORLD_SIZE / 2 + 64;
    for (let i = 0; i < parts; i++) {
      const chunk = buf.chunks[i];
      for (let k = 0; k < chunk.length; k += 3) {
        const xq = chunk[k], zq = chunk[k + 1], rq = chunk[k + 2];
        if (!Number.isFinite(xq) || !Number.isFinite(zq) || !Number.isFinite(rq) || rq <= 0 || rq > 6000) return false;
        const x = xq / 10, z = zq / 10; if (!Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > half || Math.abs(z) > half) return false;
        circles.push({ x, z, r: rq / 100 });
      }
    }
    if (circles.length !== total) return false;
    // Clients periodically re-send the same static-collision catalog. Treat an
    // identical ordered circle set as a no-op: do not bump the revision, do
    // not throw away/rebuild the 30k-circle overlay (~100-160 ms synchronous),
    // and do not make every walking bot replan for a world that did not change.
    const prevCat = this.navObstacles;
    if (prevCat && Array.isArray(prevCat.circles) && prevCat.circles.length === circles.length) {
      let same = true;
      for (let i = 0; i < circles.length; i++) {
        const a = prevCat.circles[i], b = circles[i];
        if (!a || a.x !== b.x || a.z !== b.z || a.r !== b.r) { same = false; break; }
      }
      if (same) {
        prevCat.receivedAt = Date.now(); prevCat.source = c.id;
        this.agents.record('nav:obstacles_unchanged', { from: c.id, count: circles.length, revision: prevCat.revision });
        return true;
      }
    }
    this.navObstacles = { revision: this.navObstacles.revision + 1, circles, rawCount: total, receivedAt: Date.now(), source: c.id };
    this._terrainObstacleOverlay = null; this._terrainObstacleOverlayRevision = -1;
    this.agents.record('nav:obstacles_synced', { from: c.id, count: circles.length, revision: this.navObstacles.revision });
    return true;
  }
  // Slice D.5: the observing client streams deterministic scenery around each
  // living bot as WORLD truth (never as bot knowledge). Bots still only learn
  // via their own WorldView.snapshot perception or trusted same-team callouts;
  // this simply gives the server the nearby physical entities that the client
  // already renders, so a bot that walks away from the aimed scene can find
  // real trees/nodes/hemp/berries beyond it. Rows are bounded and must be near
  // the named living bot; add* validates/identity-normalises every row and
  // admits it to world truth exactly once.
  receiveScenerySync(c, msg) {
    const view = this.worldView;
    const bot = msg && typeof msg.botId === 'string' ? this.agents.get(msg.botId) : null;
    if (!view || !bot || !bot.player || bot.player.alive === false || !(bot.player.health > 0)) return { ok: false, reason: 'unknown_bot' };
    const bx = Number(bot.player.x), bz = Number(bot.player.z);
    if (!Number.isFinite(bx) || !Number.isFinite(bz)) return { ok: false, reason: 'bad_bot_position' };
    const radius = Math.max(1, Math.min(96, Number(msg.radius) || 72));
    const maxDist = radius + 24;
    const near = (x, z) => Number.isFinite(x) && Number.isFinite(z) && Math.hypot(x - bx, z - bz) <= maxDist;
    const added = { trees: 0, resources: 0, hemp: 0, berries: 0 };
    for (const raw of Array.isArray(msg.trees) ? msg.trees.slice(0, 600) : []) {
      if (!raw || typeof raw !== 'object') continue;
      if (!near(Number(raw.x), Number(raw.z))) continue;
      if (view.addTree(raw)) added.trees++;
    }
    for (const raw of Array.isArray(msg.resources) ? msg.resources.slice(0, 180) : []) {
      if (!raw || typeof raw !== 'object') continue;
      if (!near(Number(raw.x), Number(raw.z))) continue;
      if (view.addResource(raw)) added.resources++;
    }
    for (const raw of Array.isArray(msg.hemp) ? msg.hemp.slice(0, 180) : []) {
      if (!raw || typeof raw !== 'object') continue;
      if (!near(Number(raw.x), Number(raw.z))) continue;
      if (view.addHemp(raw)) added.hemp++;
    }
    for (const raw of Array.isArray(msg.berries) ? msg.berries.slice(0, 120) : []) {
      if (!raw || typeof raw !== 'object') continue;
      if (!near(Number(raw.x), Number(raw.z))) continue;
      if (typeof view.addBerry === 'function' && view.addBerry(raw)) added.berries++;
    }
    const addedTotal = added.trees + added.resources + added.hemp + added.berries;
    const stats = this._scenerySync || (this._scenerySync = { syncs: 0, added: 0, trees: 0, resources: 0, hemp: 0, berries: 0, lastAt: 0, lastBot: null });
    stats.syncs++; stats.added += addedTotal; stats.trees += added.trees; stats.resources += added.resources; stats.hemp += added.hemp; stats.berries += added.berries;
    stats.lastAt = Date.now(); stats.lastBot = bot.id;
    return { ok: true, added: addedTotal, counts: added };
  }
  getTerrainObstacleOverlay() {
    const cat = this.navObstacles;
    if (!cat || !cat.circles.length) return null;
    if (this._terrainObstacleOverlay && this._terrainObstacleOverlayRevision === cat.revision) return this._terrainObstacleOverlay;
    const nav = this.agents.terrainWalker.navigatorFor();
    this._terrainObstacleOverlay = nav.buildObstacleOverlay(cat.circles, { revision: cat.revision, agentRadius: 0.36, padding: 0.04 });
    this._terrainObstacleOverlayRevision = cat.revision;
    this.agents.record('nav:obstacle_overlay_built', { revision: cat.revision, circles: cat.circles.length, ms: this._terrainObstacleOverlay.buildMs });
    return this._terrainObstacleOverlay;
  }

  // Layered local navigation derived from the live authoritative structure
  // records. Only build/deployable membership rebuilds the NavWorld (geometry
  // is immutable once placed). Door open/lock state is applied in place via
  // NavWorld.syncDoors(): it bumps the cheap doorRevision and invalidates
  // state-dependent indexes/graph variants, but keeps the world, clusters and
  // terrain/obstacle data. This avoids rebuilding the whole layered world and
  // replanning every walker every time a bot opens or closes a door.
  getNavWorld() {
    if (this._inTick && this._tickNavWorld) return this._tickNavWorld;
    const geo = navWorldGeometrySignature(this);
    const doorSig = navWorldDoorSignature(this);
    if (!this._navWorld || this._navWorldGeo !== geo) {
      this._navWorldRevision++;
      const nav = this.agents.terrainWalker.navigatorFor();
      const t0 = Date.now();
      const world = new NavWorld(this, { navigator: nav, revision: this._navWorldRevision });
      this._navWorld = world;
      this._navWorldGeo = geo;
      this._navWorldDoorSig = doorSig;
      this._navWorldSig = navWorldSignature(this);
      this.agents.record('nav:world_built', { revision: this._navWorldRevision, ms: Date.now() - t0, ...world.stats });
      if (this._inTick) this._tickNavWorld = world;
      return world;
    }
    const world = this._navWorld;
    if (this._navWorldDoorSig !== doorSig) {
      world.syncDoors(this);
      this._navWorldDoorSig = doorSig;
      this._navWorldSig = navWorldSignature(this);
    }
    if (this._inTick) this._tickNavWorld = world;
    return world;
  }

  // One-time cold-cache warmup after a room is restored (first client join).
  // The layered context for each living bot's door signature is expensive to
  // build on first use (~0.2-0.3 s per cluster); doing it lazily inside the
  // first walker tick froze the page for seconds. Build them during room
  // creation instead: gameplay ticks then start warm and smooth.
  warmNavigation() {
    try {
      const walker = this.agents.terrainWalker, world = this.getNavWorld();
      if (!world || typeof world._getContext !== 'function') return;
      const seen = new Set();
      for (const bot of this.agents.bots.values()) {
        if (!bot || !bot.player || bot.player.alive === false || !(bot.player.health > 0)) continue;
        const reserved = typeof walker._reservedDoorsFor === 'function' ? walker._reservedDoorsFor(bot.id) : null;
        try { world._getContext(bot.id, true, reserved); } catch (e) { /* optional warmup */ }
        seen.add(bot.id);
      }
      if (!seen.size) return;
      // Non-auto-door variant (used by explicit openDoor/plantC4 actions) is
      // shared across operability classes; build it once for an empty queue.
      try { world._getContext(null, false, null); } catch (e) { /* optional warmup */ }
    } catch (e) { /* optional warmup */ }
  }

  // A scripted controller asks the same room-owned gun action a human's
  // `gun:fire` op uses. `options` may be {weapon, targetId, zone}; targetId is
  // optional and only aims the bot's authoritative facing before it fires.
  botFireGun(id, options = {}) {
    const rec = this.agents.get(id);
    if (!rec) return { accepted: false, reason: 'unknown_bot' };
    if (this.agents.actions.isBusy(id)) return { accepted: false, reason: 'busy' };
    const opts = typeof options === 'string' ? { targetId: options } : (options && typeof options === 'object' ? options : {});
    const p = rec.player;
    const weapon = typeof opts.weapon === 'string' ? opts.weapon : p.tool;
    if (!p.ready || !p.alive || !(p.health > 0)) return { accepted: false, reason: 'dead' };
    if (p.tool !== weapon) return { accepted: false, reason: 'wrong_tool' };
    if (opts.targetId != null) {
      const target = this.world.players.get(String(opts.targetId));
      if (!target || target.id === p.id || !target.ready || !target.alive || !(target.health > 0)) return { accepted: false, reason: 'invalid_target' };
      this.agents.aimGunAt(p, target, opts.zone === 'headshot' ? 'headshot' : 'body');
      p.bow = null; p.swing = null;
      this.broadcast({ t: 'player:state', state: { ...p } });
    }
    const result = this.fireGunFor(rec, { weapon, seq: (rec.lastGunSeq || 0) + 1 });
    if (result.accepted) this.agents.record('gun:fire', { botId: id, weapon, shotId: result.shotId, hit: !!result.hit, target: result.target || null, zone: result.zone || null });
    return result;
  }

  // Bots fire the bow through the same server-owned arrow simulation as a
  // player. The returned arrow is the authoritative in-flight record (or null
  // when dead, not holding a bow, or the arrow table is full).
  botFireArrow(id, options = {}) {
    const rec = this.agents.get(id);
    if (!rec) return null;
    if (this.agents.actions.isBusy(id)) return null;
    const opts = typeof options === 'string' ? { targetId: options } : (options && typeof options === 'object' ? options : {});
    const p = rec.player;
    if (!p.ready || !p.alive || !(p.health > 0) || p.tool !== 'bow') return null;
    if (opts.targetId != null) {
      const target = this.world.players.get(String(opts.targetId));
      if (!target || target.id === p.id || !target.ready || !target.alive || !(target.health > 0)) return null;
      this.agents.aimBowAt(p, target);
      this.broadcast({ t: 'player:state', state: { ...p } });
    }
    let seq = (rec.arrowSeq || 0) + 1;
    let uid = `${rec.id}:a${seq}`, dropUid = `${rec.id}:d${seq}`;
    while (this.world.arrows.has(uid)) { seq++; uid = `${rec.id}:a${seq}`; dropUid = `${rec.id}:d${seq}`; }
    rec.arrowSeq = seq;
    const arrow = this.launchArrow(rec, { uid, dropUid });
    if (arrow) this.agents.record('arrow:launch', { botId: id, uid, dropUid });
    return arrow;
  }

  playerState(client, msg) {
    const s = msg.state;
    if (!s || typeof s !== 'object') return;
    const p = client.player;
    p.x = clampNum(s.x, -10000, 10000, p.x); p.y = clampNum(s.y, -1000, 5000, p.y);
    p.z = clampNum(s.z, -10000, 10000, p.z);
    p.yaw = clampNum(s.yaw, -1e6, 1e6, p.yaw); p.headYaw = clampNum(s.headYaw, -1e6, 1e6, p.headYaw);
    p.pitch = clampNum(s.pitch, -1.6, 1.6, p.pitch);
    p.moving = !!s.moving; p.sprinting = !!s.sprinting; p.onGround = !!s.onGround;
    p.speed = clampNum(s.speed, 0, 100, 0);
    p.tool = cleanText(s.tool, 24, '');
    // The torch only lights while it is the actively held item; equipping or
    // switching to another item always reports/forces the lit state off.
    p.torchLit = p.tool === 'torch' && s.torchLit === true && p.alive !== false;
    p.swing = s.swing && typeof s.swing === 'object'
      ? { tool: cleanText(s.swing.tool, 24, ''), t: clampNum(s.swing.t, 0, 1, 0) } : null;
    p.bow = s.bow && typeof s.bow === 'object'
      ? { drawing: !!s.bow.drawing, ready: !!s.bow.ready, drawT: clampNum(s.bow.drawT, 0, 2, 0) } : null;
    p.vx = clampNum(s.vx, -100, 100, 0); p.vz = clampNum(s.vz, -100, 100, 0);
    p.crouching = !!s.crouching; p.crouchBlend = clampNum(s.crouchBlend, 0, 1, 0);
    p.anim = s.anim && typeof s.anim === 'object' && typeof s.anim.action === 'string'
      ? { action: cleanText(s.anim.action, 40, ''), t: clampNum(s.anim.t, 0, 1, 0), weight: clampNum(s.anim.weight, 0, 1, 1) }
      : null;
    if (client.profile) p.equipment = sanitizeEquipment(client.profile.equipment);
    // Vitals are per-player and travel with the existing 20 Hz owner state.
    // Health is clamped to the real 0..100 range. Owner state may LOWER it
    // (normal local damage / legacy debug hooks) but never heal it here:
    // server-confirmed arrow hits are authoritative, and a stale packet sent
    // before the hit must not roll the wound back. Only player:respawn heals.
    // The owner client drains hunger/water on game time and reports the
    // rounded values. Like health, stale state can only LOWER these values;
    // healing/feeding raises them solely through explicit room APIs below.
    // Right after an authoritative respawn the room briefly ignores owner-
    // reported vitals: the client is still showing the death screen until it
    // receives player:respawned, so a health-0 player:state that was already
    // in flight would otherwise re-kill the fresh character on the server.
    const respawnGuard = !!(client.respawnGuardUntil && Date.now() < client.respawnGuardUntil);
    if (this._isNoclipProtected(p)) {
      // Noclip = invisibility + invincibility: ignore owner-reported damage,
      // death and starvation/dehydration while flying. Vitals stay full and
      // the room never enters the death state from a stale/damaging packet.
      p.health = 100; p.hunger = 100; p.water = 100; p.alive = true; p.diedAt = null;
      delete client.bandageUse;
    } else if (!respawnGuard) {
      const wasAlive = p.health > 0;
      p.health = Math.min(p.health, clampNum(s.health, 0, 100, p.health));
      p.hunger = Math.min(p.hunger, clampNum(s.hunger, 0, 100, p.hunger));
      p.water = Math.min(p.water, clampNum(s.water, 0, 100, p.water));
      p.alive = p.health > 0;
      if (!p.alive) delete client.bandageUse;
      if (!p.alive && wasAlive) {
        p.diedAt = Date.now();
        p.torchLit = false;
        // Project the dying player's owned sleeping bags (with server-owned
        // cooldown timestamps) so the death screen can list them immediately.
        this._sendBagsState(client);
      } else if (p.alive) p.diedAt = null;
    } else if (Number(s.health) > 0) {
      client.respawnGuardUntil = 0; // fresh alive state arrived: guard no longer needed
    }
    p.ready = true;
    this.broadcast({ t: 'player:state', state: { ...p } }, client.id);
    if (typeof this.onPlayerReady === 'function') {
      try { this.onPlayerReady(p); } catch (e) { console.error('[room] onPlayerReady failed:', e && e.message); }
    }
  }

  // One authoritative hitscan implementation shared by human `gun:fire` ops
  // and the scripted bot API. The actor is either a transport Client or an
  // AgentRuntime record; both expose {id, player} and own their own cadence
  // counters. Nothing about the target, damage or zone is accepted from input.
  fireGunFor(actor, msg) {
    const p = actor.player, weapon = typeof msg.weapon === 'string' ? msg.weapon : '';
    const spec = Object.prototype.hasOwnProperty.call(GUN_SPECS, weapon) ? GUN_SPECS[weapon] : null;
    if (!spec) return { accepted: false, reason: 'unknown_weapon' };
    if (!p.ready || !p.alive || !(p.health > 0) || p.tool !== weapon) return { accepted: false, reason: 'not_armed' };
    const seq = Number(msg.seq);
    if (!Number.isSafeInteger(seq) || seq < 1 || (actor.lastGunSeq && seq <= actor.lastGunSeq)) return { accepted: false, reason: 'bad_sequence' };
    const now = Date.now();
    if (actor.gunLastFireAt && now - actor.gunLastFireAt < spec.intervalMs * 0.72) return { accepted: false, reason: 'cadence' };
    actor.gunLastFireAt = now; actor.lastGunSeq = seq; actor.gunShots = (actor.gunShots || 0) + 1;
    const cp = Math.cos(p.pitch), sp = Math.sin(p.pitch);
    const sy = Math.sin(p.headYaw), cy = Math.cos(p.headYaw);
    const dir = unitVec3([-sy * cp, sp, -cy * cp]);
    const origin = [p.x, p.y + ARROW_EYE_HEIGHT, p.z];
    // The shooter may report where its ray met a wall/ground; it can only
    // shorten this shot's range, never name a player or add damage.
    const obstruction = Number(msg.blockedAt);
    let maxRange = Number.isFinite(obstruction) ? Math.min(spec.range, Math.max(0, obstruction)) : spec.range;
    // Bots have no client to measure world geometry, so the room traces the
    // authoritative obstruction itself (walls, closed doors, registered
    // occluders, terrain). A bot round can never travel through a real wall,
    // and any client-style report is only an additional cap. Human shots keep
    // their original client-reported obstruction behaviour.
    let serverBlockedAt = null;
    if (p.isBot) {
      const serverObstruction = gunWorldObstruction(this, origin, dir, spec.range);
      if (Number.isFinite(serverObstruction)) {
        serverBlockedAt = Math.max(0, Math.min(spec.range, serverObstruction));
        if (serverBlockedAt < maxRange) maxRange = serverBlockedAt;
      }
    }
    const worldBlockedAt = serverBlockedAt !== null ? serverBlockedAt : (Number.isFinite(obstruction) ? maxRange : null);
    // Bots do not friendly-fire their own team. Human shots keep the original
    // every-body collision rule; a bot's round passes through same-team bodies
    // so a squadmate crossing the line during a raid cannot be killed by a
    // teammate. This is a hit-resolution exclusion only — aim, spread, ammo,
    // cadence and enemy damage are unchanged.
    const botTeam = p.isBot && p.teamId && p.teamId !== 'neutral' ? String(p.teamId) : null;
    // Noclip humans are invisible/invincible: bullets pass straight through
    // them (no hit, no damage, no hit event). Same-team exclusion is unchanged.
    const ignoreFriendly = (target) => this._isNoclipProtected(target) || !!(botTeam && target.teamId && String(target.teamId) === botTeam);
    const hit = sweepGunRayAgainstPlayers(this.world, actor.id, origin, dir, maxRange, ignoreFriendly);
    // Every accepted shot is replicated, including clean misses: observers
    // need the live shooter, muzzle flash, sound and white tracer. The end is
    // the authoritative player contact or the obstruction/range point.
    const end = hit ? hit.point : [origin[0] + dir[0] * maxRange, origin[1] + dir[1] * maxRange, origin[2] + dir[2] * maxRange];
    this.broadcast({ t: 'gun:fire', attacker: actor.id, weapon, shotId: seq, origin, dir, maxRange, end,
      hit: !!hit, hitPoint: hit ? hit.point : null,
      // A miss with a finite client-measured obstruction landed on world
      // geometry; a sky/range miss must not emit impact sparks mid-air.
      worldHit: !hit && worldBlockedAt !== null, blockedAt: worldBlockedAt, at: now });
    if (!hit) return { accepted: true, shotId: seq, hit: false };
    const target = hit.target, zone = hit.zone === 'headshot' ? 'headshot' : 'body';
    const targetTeam = target.teamId && target.teamId !== 'neutral' ? String(target.teamId) : null;
    const requested = spec.damage[zone];
    const applied = Math.min(target.health, requested);
    target.health = Math.max(0, target.health - requested);
    target.alive = target.health > 0;
    target.lastHitBy = actor.id; target.lastHitAt = now;
    if (!target.alive) target.diedAt = now;
    this.broadcast({
      t: 'player:hit', attacker: actor.id, target: target.id, zone, damage: requested, applied,
      health: target.health, alive: target.alive, point: hit.point, dir, weapon, shotId: seq,
      serverHit: true, diedAt: target.diedAt || null,
    });
    // Combat telemetry + post-combat looting: the authoritative hit carries
    // the real attacker/target/team ids and the lethal-bot event names the
    // death drops that Room.dropBotLoot just created.
    const killed = !target.alive;
    this.agents.record('combat:hit', { attacker: actor.id, attackerTeam: botTeam, target: target.id, targetTeam, weapon, zone, damage: applied, health: target.health, alive: target.alive, killed });
    if (killed && target.isBot) {
      this.removeBot(target.id, { dropItems: true, cause: 'combat', respawn: true });
      const dropUids = [];
      for (const d of this.world.drops.values()) if (d && d.owner === target.id && String(d.uid).startsWith(target.id + ':death-')) dropUids.push(d.uid);
      this.agents.record('combat:bot_killed', { attacker: actor.id, attackerTeam: botTeam, victim: target.id, victimTeam: targetTeam, weapon, zone, dropUids });
    }
    return { accepted: true, shotId: seq, hit: true, target: target.id, zone, damage: requested, applied, health: target.health, alive: target.alive };
  }

  // Slice D: authoritative melee damage for a real held tool. ActionRuntime's
  // tool_attack validates wind-up/range/facing; this shared room method owns
  // the HP change, lastHitBy/lastHitAt metadata, broadcast, and bot death loot.
  applyToolHit(actor, targetId, weaponId) {
    const weapon = typeof weaponId === 'string' ? weaponId : (actor.player && actor.player.tool);
    const spec = gameRules.TOOL_ATTACKS && Object.prototype.hasOwnProperty.call(gameRules.TOOL_ATTACKS, weapon) ? gameRules.TOOL_ATTACKS[weapon] : null;
    if (!spec) return { ok: false, reason: 'not_a_tool_weapon' };
    const p = actor.player; if (!p || !p.alive || !(p.health > 0)) return { ok: false, reason: 'dead' };
    if (p.tool !== weapon) return { ok: false, reason: 'wrong_tool' };
    const target = this.world.players.get(String(targetId));
    if (!target || target.id === actor.id || target.alive === false || !(target.health > 0)) return { ok: false, reason: 'invalid_target' };
    if (this._isNoclipProtected(target)) return { ok: false, reason: 'invulnerable' };
    const now = Date.now(), requested = spec.damage, applied = Math.min(target.health, requested);
    target.health = Math.max(0, target.health - requested);
    target.alive = target.health > 0;
    target.lastHitBy = actor.id; target.lastHitAt = now;
    if (!target.alive) target.diedAt = now;
    const eye = [p.x, p.y + ARROW_EYE_HEIGHT, p.z], dx = target.x - eye[0], dy = target.y + 1.1 - eye[1], dz = target.z - eye[2], len = Math.hypot(dx, dy, dz) || 1;
    this.broadcast({ t: 'player:hit', attacker: actor.id, target: target.id, zone: 'body', damage: requested, applied, health: target.health, alive: target.alive,
      point: [target.x, target.y + 1.1, target.z], dir: [dx / len, dy / len, dz / len], weapon, serverHit: true, diedAt: target.diedAt || null });
    if (!target.alive && target.isBot) this.removeBot(target.id, { dropItems: true, cause: 'combat', respawn: true });
    return { ok: true, target: target.id, weapon, damage: requested, applied, health: target.health, alive: target.alive };
  }

  // Shared launch path for a human's `arrow:launch` op and the bot bow API.
  // The flight is simulated only by tick(); its owner merely asks to start it.
  launchArrow(actor, msg) {
    const w = this.world;
    const uid = cleanText(msg.uid, 96, ''), dropUid = cleanText(msg.dropUid, 96, '');
    if (!uid.startsWith(actor.id + ':') || !dropUid.startsWith(actor.id + ':') || w.arrows.has(uid)) return null;
    if (w.arrows.size >= 1000) return null;
    // Derive origin, direction and speed from the owner's authoritative room
    // state rather than accepting a client-supplied ray or velocity.
    const p = actor.player;
    if (!p.ready || !p.alive || !(p.health > 0)) return null;
    const cp = Math.cos(p.pitch), sp = Math.sin(p.pitch);
    const sy = Math.sin(p.headYaw), cy = Math.cos(p.headYaw);
    const dir = unitVec3([-sy * cp, sp, -cy * cp]);
    const now = Date.now();
    const eye = [p.x, p.y + ARROW_EYE_HEIGHT, p.z];
    const tip = eye.map((v, i) => v + dir[i] * 0.62);
    const a = { uid, dropUid, owner: actor.id, tip, vel: dir.map((n) => n * ARROW_SPEED),
      dir, age: 0, updatedAt: now, launchedAt: now, lastSim: now };
    w.arrows.set(uid, a);
    this.broadcast({ t: 'arrow:launch', arrow: { ...a } });
    return { ...a };
  }

  onClientMessage(client, msg) {
    if (msg.t === 'op' && typeof msg.op === 'string') {
      try { this.handleOp(client, msg); } catch (e) { console.error('[room] bad op', msg.op, e.message); }
      // Persistence only observes successfully delivered ops. Movement/pose
      // packets just mark the periodic snapshot dirty; authored mutations
      // schedule the quick debounced save.
      this.changed(!QUIET_OPS.has(msg.op));
    }
  }

  handleOp(c, msg) {
    const w = this.world;
    switch (msg.op) {
      case 'player:state': this.playerState(c, msg); return;
      case 'nav:obstacles': return this.receiveNavObstaclePart(c, msg);
      case 'scenery:sync': return this.receiveScenerySync(c, msg);
      case 'player:loadout': {
        // The owner is authoritative for its carried inventory, selected
        // hotbar slot and tiny weapon magazines (client stage 17 snapshots
        // these whenever they change). The room validates and stores the
        // loadout in the persistent profile; every field is optional so older
        // or partial clients keep their previous/default values.
        const pr = c.profile;
        if (!pr) return;
        if (Array.isArray(msg.inventory)) pr.inventory = sanitizeInventory(msg.inventory, GIVE_MAX_STACK);
        if (Number.isFinite(Number(msg.selected))) pr.selected = Math.max(0, Math.min(5, Math.floor(Number(msg.selected))));
        if (msg.guns && typeof msg.guns === 'object' && msg.guns.magazines && typeof msg.guns.magazines === 'object') {
          const prev = pr.guns && pr.guns.magazines ? pr.guns.magazines : {};
          const m = msg.guns.magazines;
          pr.guns = { ...(pr.guns && typeof pr.guns === 'object' ? pr.guns : {}), magazines: {
            rifle: Math.floor(clampNum(m.rifle, 0, GUN_SPECS.rifle.magazine, clampNum(prev.rifle, 0, GUN_SPECS.rifle.magazine, GUN_SPECS.rifle.magazine))),
            uzi: Math.floor(clampNum(m.uzi, 0, GUN_SPECS.uzi.magazine, clampNum(prev.uzi, 0, GUN_SPECS.uzi.magazine, GUN_SPECS.uzi.magazine))),
          } };
        }
        if (msg.bow && typeof msg.bow === 'object') pr.bow = { ...(pr.bow && typeof pr.bow === 'object' ? pr.bow : {}), chambered: msg.bow.chambered ? 1 : 0 };
        if (msg.equipment && typeof msg.equipment === 'object') {
          pr.equipment = sanitizeEquipment(msg.equipment);
          c.player.equipment = { ...pr.equipment };
        }
        pr.lastSeenAt = Date.now();
        return;
      }
      case 'player:rename': {
        // Display-name change only: keyed state (player id, token, operator
        // flag, ownership, authorizations, bags, builds, locks) never moves.
        const pr = c.profile, p = c.player;
        if (!pr || !p) return;
        const reject = (reason, message) => c.send({ t: 'player:rename:rejected', reason, message });
        const raw = typeof msg.name === 'string' ? msg.name : '';
        const cleaned = raw.replace(/[\u0000-\u001f\u007f<>]/g, '').trim();
        if (!cleaned) return reject('empty', 'Name cannot be empty.');
        if (cleaned.length > PLAYER_NAME_MAX) return reject('too_long', 'Name must be ' + PLAYER_NAME_MAX + ' characters or fewer.');
        p.name = cleaned; c.name = cleaned; pr.player.name = cleaned;
        // Everyone (including the renaming client) gets the authoritative new
        // display name; the client updates its own roster row and the remote
        // avatars/roster names from this single broadcast.
        this.broadcast({ t: 'player:renamed', id: c.id, name: cleaned });
        return;
      }
      case 'player:torch': {
        // Right-click torch toggle, validated against the authoritative held
        // tool + real inventory. The torch has no fuel and can toggle freely;
        // switching away (p.tool !== 'torch') always forces the lit state off.
        const p = c.player, pr = c.profile;
        if (!p || p.alive === false || !(p.health > 0)) return;
        const want = msg.lit === true;
        if (want) {
          if (p.tool !== 'torch') return c.send({ t: 'player:torch', id: c.id, lit: false, reason: 'not_equipped' });
          if (!pr || !Array.isArray(pr.inventory) || !pr.inventory.some((s) => s && s.id === 'torch' && s.count > 0)) {
            return c.send({ t: 'player:torch', id: c.id, lit: false, reason: 'missing_torch' });
          }
        }
        p.torchLit = want;
        this.broadcast({ t: 'player:torch', id: c.id, lit: want });
        return;
      }
      case 'player:respawn': {
        // Explicit death-screen respawn. Three kinds share the same reset:
        //   legacy (no kind; older clients/direct API): reset vitals + starter
        //     kit at the client's own spawn position;
        //   random: server-authoritative dry shoreline beach point, never
        //     touching any sleeping-bag cooldown;
        //   bag: respawn on/adjacent to an available owned sleeping bag and
        //     start its 5-minute cooldown + same-owner 100 m propagation.
        const p = c.player;
        if (!p) return;
        const kind = msg.kind === 'bag' ? 'bag' : msg.kind === 'random' ? 'random' : 'legacy';
        const now = Date.now();
        const rejectSpawn = (reason, message) => {
          c.send({ t: 'player:respawn:rejected', kind, bagUid: kind === 'bag' ? cleanText(msg.bagUid, 96, '') : null, reason, message });
          try { c.send(this.bagsStatePayload(c.id, now)); } catch (e) { /* ignore */ }
        };
        let bagRec = null;
        let spawn = null;
        if (kind === 'bag') {
          const uid = cleanText(msg.bagUid, 96, '');
          bagRec = w.deployables.get(uid) || null;
          if (!bagRec || bagRec.type !== SLEEPING_BAG_TYPE) return rejectSpawn('unknown_bag', 'That sleeping bag no longer exists.');
          if (bagRec.owner !== c.id) return rejectSpawn('not_owner', 'That sleeping bag belongs to another player.');
          if (this._bagCooldownUntil(bagRec) > now) return rejectSpawn('cooldown', 'That sleeping bag is still on cooldown.');
          spawn = this._bagRespawnPoint(bagRec);
        } else if (kind === 'random') {
          spawn = this._pickBeachSpawn();
        }
        p.health = 100; p.hunger = 100; p.water = 100; p.alive = true;
        p.diedAt = null; c.deathBackpackId = null; delete c.bandageUse;
        p.vx = 0; p.vz = 0; p.crouching = false; p.crouchBlend = 0; p.anim = null;
        // A respawn is a fresh character: exactly the shared starter kit (one
        // Rock + one Torch) and the Rock slot selected.
        if (c.profile) {
          c.profile.inventory = starterInventory(); c.profile.selected = 0;
          c.profile.guns = null; c.profile.bow = null; c.profile.equipment = {};
        }
        p.equipment = {};
        p.torchLit = false;
        c.respawnGuardUntil = now + 1500;
        if (spawn) {
          p.x = clampNum(spawn.x, -10000, 10000, p.x);
          p.y = clampNum(spawn.y, -1000, 5000, p.y);
          p.z = clampNum(spawn.z, -10000, 10000, p.z);
          p.yaw = clampNum(spawn.yaw != null ? spawn.yaw : p.yaw, -1e6, 1e6, p.yaw);
          p.headYaw = p.yaw;
          p.pitch = 0;
          p.onGround = true;
        }
        if (bagRec) this._startBagCooldown(bagRec, now);
        this.broadcast({ t: 'player:state', state: { ...p } });
        c.send({ t: 'player:respawned', id: c.id, kind, bagUid: bagRec ? bagRec.uid : null,
          x: p.x, y: p.y, z: p.z, yaw: p.yaw });
        try { c.send(this.bagsStatePayload(c.id, now)); } catch (e) { /* ignore */ }
        return;
      }
      case 'player:bandage:start': {
        // A deliberate three-second bandage application. The room records
        // when it began; the persistent profile must hold a real bandage.
        const p = c.player, pr = c.profile;
        if (!p.ready || !p.alive || !(p.health > 0) || p.health >= 100 || c.bandageUse) return;
        if (!pr || !Array.isArray(pr.inventory)) return;
        if (!pr.inventory.some((s) => s && s.id === 'bandage' && s.count > 0)) return;
        const now = Date.now();
        c.bandageUse = { startedAt: now, endsAt: now + BANDAGE_APPLY_MS };
        return;
      }
      case 'player:eat': {
        // Eaten food is validated and consumed against the stored physical
        // profile inventory. Berries restore the shared fixed +5 to BOTH
        // hunger and water (each capped at 100) even though the client already
        // showed its one-second local result.
        const p = c.player, pr = c.profile;
        if (!p.alive || !(p.health > 0) || !pr || !Array.isArray(pr.inventory)) return;
        if (msg.food !== 'berries') return;
        const stack = pr.inventory.find((s) => s && s.id === 'berries' && s.count > 0);
        if (!stack) return;
        stack.count--; if (stack.count <= 0) { const i = pr.inventory.indexOf(stack); if (i >= 0) pr.inventory[i] = null; }
        const applied = Math.min(BERRY_HUNGER_RESTORE, 100 - p.hunger);
        const appliedWater = Math.min(BERRY_WATER_RESTORE, 100 - p.water);
        p.hunger = Math.min(100, p.hunger + BERRY_HUNGER_RESTORE);
        p.water = Math.min(100, p.water + BERRY_WATER_RESTORE);
        this.broadcast({ t: 'player:fed', target: c.id, food: 'berries', amount: applied, appliedWater, hunger: p.hunger, water: p.water, by: c.id });
        this.broadcast({ t: 'player:state', state: { ...p } });
        return;
      }
      case 'player:bandage:cancel': {
        delete c.bandageUse;
        return;
      }
      case 'player:bandage:finish': {
        // Heal only after the server-measured full three seconds and consume
        // one real bandage from the profile. Amount is fixed at +5, capped at 100.
        const use = c.bandageUse, pr = c.profile, p = c.player;
        if (!use || Date.now() + 25 < use.endsAt) return;
        if (!p.alive || !(p.health > 0)) { delete c.bandageUse; return; }
        const stack = pr && Array.isArray(pr.inventory) ? pr.inventory.find((s) => s && s.id === 'bandage' && s.count > 0) : null;
        if (!stack) { delete c.bandageUse; return; }
        delete c.bandageUse;
        stack.count--; if (stack.count <= 0) { const i = pr.inventory.indexOf(stack); if (i >= 0) pr.inventory[i] = null; }
        const applied = Math.min(BANDAGE_HEAL, 100 - p.health);
        if (applied <= 0) return;
        p.health += applied; p.alive = true; p.diedAt = null;
        this.broadcast({ t: 'player:heal', target: c.id, amount: applied, health: p.health, alive: p.alive, by: c.id });
        this.broadcast({ t: 'player:state', state: { ...p } });
        return;
      }
      case 'player:death': {
        // The dying client supplies its inventory contents exactly once per
        // death. Only a server-dead player may leave a backpack; the room owns
        // the container record, its expiry (one hour), and empty-removal.
        const p = c.player;
        if (this._isNoclipProtected(p)) return;
        if (p.alive || p.health > 0) return;
        if (c.deathBackpackId && w.backpacks.has(c.deathBackpackId)) return;
        const items = sanitizeInventory(msg.items);
        // A dead character carries nothing: everything is in the backpack (if
        // any). Saving the old inventory here would duplicate it on reload.
        if (c.profile) c.profile.inventory = new Array(BACKPACK_SLOTS).fill(null);
        if (!items.some(Boolean)) { c.deathBackpackId = null; return; }
        const now = Date.now();
        const uid = `${c.id}:bp${++this.backpackSeq}`;
        const rec = {
          uid, owner: c.id, ownerName: c.name, x: p.x, y: p.y, z: p.z, yaw: p.yaw,
          items, createdAt: now, expiresAt: now + BACKPACK_LIFETIME_MS,
        };
        c.deathBackpackId = uid;
        w.backpacks.set(uid, rec);
        this.broadcast({ t: 'backpack:add', rec: { ...rec, items: cloneStacks(rec.items) } });
        return;
      }
      case 'backpack:set': {
        const uid = cleanText(msg.uid, 96, ''), rec = w.backpacks.get(uid);
        if (!rec) return;
        const items = sanitizeInventory(msg.items);
        if (!items.some(Boolean)) {
          w.backpacks.delete(uid);
          this.broadcast({ t: 'backpack:remove', uid, reason: 'empty', by: c.id });
          return;
        }
        rec.items = items; rec.updatedAt = Date.now();
        this.broadcast({ t: 'backpack:set', uid, items: cloneStacks(items), by: c.id });
        return;
      }
      case 'player:hit': {
        // Legacy client hit reports are deliberately not trusted. Whether an
        // arrow hit, which player it hit and whether that was a headshot are
        // all decided by simulateArrowOnServer()/tick() from server-owned
        // arrow and player state. Keep the op silent so old clients neither
        // crash nor gain any authority.
        return;
      }
      case 'gun:fire': {
        // Hitscan request: the client only asks its held, alive player to fire.
        // Origin and ray are derived from the authoritative state packet that
        // was just sent, damage/zone/target come from the room's own ray test.
        this.fireGunFor(c, msg);
        return;
      }
      case 'clock:set': {
        const t = Number(msg.timeOfDay);
        if (!Number.isFinite(t)) return;
        w.timeOfDay = ((t % 1) + 1) % 1;
        this.broadcast({ t: 'clock', timeOfDay: w.timeOfDay });
        return;
      }
      case 'chat:send': {
        // Room-wide plain text, except slash commands which are parsed on the
        // server and never echoed as ordinary chat. cleanText removes
        // control/HTML angle brackets and trims to the length limit; clients
        // render all chat/system text with textContent.
        const text = cleanText(msg.text, CHAT_MAX_LENGTH, '');
        if (!text) return;
        if (text.startsWith('/')) { handleChatCommand(this, c, text, msg); return; }
        const rec = { id: ++this.chatSeq, from: c.id, name: c.name, color: c.color, text, at: Date.now() };
        this.chatLog.push(rec);
        if (this.chatLog.length > CHAT_HISTORY_LIMIT) this.chatLog.splice(0, this.chatLog.length - CHAT_HISTORY_LIMIT);
        this.broadcast({ t: 'chat', ...rec });
        return;
      }
      case 'tree:hit': {
        const i = Number(msg.i);
        if (!Number.isSafeInteger(i) || i < 0 || i > 200000) return;
        const t = w.trees.get(i) || { health: CHOP_HITS, state: 'alive' };
        if (t.state !== 'alive' || t.health <= 0) return;
        t.health = Math.max(0, t.health - 1);
        const fell = t.health === 0;
        if (fell) {
          t.state = 'falling';
          t.diedAt = Date.now();
          const fd = Array.isArray(msg.fallDir) && msg.fallDir.length === 2 && msg.fallDir.every(Number.isFinite)
            ? msg.fallDir.map(Number) : [1, 0];
          t.fallDir = fd;
        }
        w.trees.set(i, t);
        this.broadcast({ t: 'tree:hit', i, health: t.health, state: t.state, by: c.id, fell,
          hit: sanitizeHit(msg.hit), fallDir: t.fallDir || [1, 0] });
        return;
      }
      case 'tree:gone': {
        const i = Number(msg.i), t = w.trees.get(i);
        if (!t) return;
        t.state = 'gone'; t.health = 0; t.goneAt = Date.now(); w.trees.set(i, t);
        this.broadcast({ t: 'tree:gone', i, by: c.id });
        return;
      }
      case 'log:hit': {
        const i = Number(msg.i);
        if (!Number.isSafeInteger(i) || i < 0 || i > 200000) return;
        const t = w.logs.get(i) || { health: LOG_HITS, alive: true, gone: false };
        if (!t.alive || t.gone || t.health <= 0) return;
        t.health = Math.max(0, t.health - 1);
        if (t.health === 0) t.alive = false;
        w.logs.set(i, t);
        this.broadcast({ t: 'log:hit', i, health: t.health, alive: t.alive, by: c.id, hit: sanitizeHit(msg.hit) });
        return;
      }
      case 'log:gone': {
        const i = Number(msg.i), t = w.logs.get(i);
        if (!t || t.alive) return;
        t.gone = true; w.logs.set(i, t);
        this.broadcast({ t: 'log:gone', i, by: c.id });
        return;
      }
      case 'resource:hit': {
        const id = cleanText(msg.id, 64, '');
        if (!/^[a-z_]+-\d+$/.test(id)) return;
        const t = w.resources.get(id) || { health: RESOURCE_HITS, hitsTaken: 0, alive: true };
        if (!t.alive || t.health <= 0) return;
        t.health = Math.max(0, t.health - 1); t.hitsTaken++;
        if (t.health === 0) { t.alive = false; t.diedAt = Date.now(); }
        w.resources.set(id, t);
        this.broadcast({ t: 'resource:hit', id, health: t.health, hitsTaken: t.hitsTaken, alive: t.alive,
          by: c.id, hit: sanitizeHit(msg.hit) });
        return;
      }
      case 'tree:respawn': {
        // Client-rescued deterministic slot: only a genuinely felled/gone
        // tree may be re-grown, at the supplied clear position. The room owns
        // the authoritative alive state and broadcasts it for late joiners.
        const i = Number(msg.i), t = w.trees.get(i);
        if (!t || t.state === 'alive' || t.health > 0) return;
        if (![msg.x, msg.y, msg.z, msg.scale].every((n) => Number.isFinite(Number(n)))) return;
        const rec = { ...t, health: CHOP_HITS, state: 'alive', respawned: true,
          x: clampNum(msg.x, -10000, 10000, 0), y: clampNum(msg.y, -1000, 5000, 0), z: clampNum(msg.z, -10000, 10000, 0),
          scale: clampNum(msg.scale, 0.1, 1000, 1), yaw: clampNum(msg.yaw, -1e6, 1e6, 0), fallDir: [1, 0], diedAt: null, goneAt: null };
        w.trees.set(i, rec);
        this.broadcast({ t: 'tree:respawn', i, x: rec.x, y: rec.y, z: rec.z, scale: rec.scale, yaw: rec.yaw, by: c.id });
        return;
      }
      case 'resource:respawn': {
        const id = cleanText(msg.id, 64, ''), type = cleanText(msg.type, 32, ''), t = w.resources.get(id);
        if (!t || t.alive || !['stone', 'metal', 'sulfur', 'high_quality_metal'].includes(type) || !id.startsWith(type + '-')) return;
        if (![msg.x, msg.y, msg.z, msg.scale].every((n) => Number.isFinite(Number(n)))) return;
        const rec = { ...t, type, alive: true, health: RESOURCE_HITS, hitsTaken: 0, respawned: true, diedAt: null,
          x: clampNum(msg.x, -10000, 10000, 0), y: clampNum(msg.y, -1000, 5000, 0), z: clampNum(msg.z, -10000, 10000, 0),
          scale: clampNum(msg.scale, 0.1, 8, 1) };
        w.resources.set(id, rec);
        this.broadcast({ t: 'resource:respawn', id, type, x: rec.x, y: rec.y, z: rec.z, scale: rec.scale, by: c.id });
        return;
      }
      case 'hemp:respawn': {
        const id = cleanText(msg.id, 64, ''), t = w.hemp.get(id);
        if (!t || t.alive || !/^hemp-\d+$/.test(id)) return;
        if (![msg.x, msg.y, msg.z, msg.scale].every((n) => Number.isFinite(Number(n)))) return;
        const rec = { ...t, alive: true, respawned: true, pickedAt: null,
          x: clampNum(msg.x, -10000, 10000, 0), y: clampNum(msg.y, -1000, 5000, 0), z: clampNum(msg.z, -10000, 10000, 0),
          scale: clampNum(msg.scale, 0.2, 4, 1), yaw: clampNum(msg.yaw, -1e6, 1e6, 0) };
        w.hemp.set(id, rec);
        this.broadcast({ t: 'hemp:respawn', id, x: rec.x, y: rec.y, z: rec.z, scale: rec.scale, yaw: rec.yaw, by: c.id });
        return;
      }
      case 'hemp:pick': {
        // Foraging the world's deterministic hemp plants. The first report
        // harvests it for everyone; later reports (including the owner's echo)
        // are harmless no-ops so one plant can never be duplicated.
        const id = cleanText(msg.id, 64, '');
        if (!/^hemp-\d+$/.test(id)) return;
        const t = w.hemp.get(id) || { alive: true };
        if (!t.alive) return;
        t.alive = false; t.pickedBy = c.id; t.pickedAt = Date.now();
        w.hemp.set(id, t);
        this.broadcast({ t: 'hemp:pick', id, alive: false, by: c.id });
        return;
      }
      case 'berry:pick': {
        // One red berry per pickup; each berry index regrows independently
        // after five minutes on the room clock.
        const id = cleanText(msg.id, 64, ''), index = Number(msg.index);
        if (!/^berry-\d+$/.test(id) || !Number.isSafeInteger(index) || index < 0 || index > 63) return;
        const rec = w.berries.get(id) || { picked: {} };
        if (Object.prototype.hasOwnProperty.call(rec.picked, String(index))) return;
        rec.picked[String(index)] = Date.now(); w.berries.set(id, rec);
        this.broadcast({ t: 'berry:pick', id, index, by: c.id, at: rec.picked[String(index)] });
        return;
      }
      case 'build:add': {
        // Authoritative human structural placement. The client descriptor is
        // only a request: the room re-checks the manifest piece id, placement
        // shape/support, the reusable build plan and the Wood-tier cost, then
        // consumes those real resources atomically in the profile inventory.
        const nid = Number(msg.nid), d = msg.d, p = c.player, pr = c.profile;
        const uid = `${c.id}:b${Number.isFinite(nid) ? nid : 0}`;
        const reject = (reason) => c.send({ t: 'build:rejected', op: 'build:add', uid, nid, reason });
        if (!p || p.alive === false || !(p.health > 0)) return reject('dead');
        if (!pr || !Array.isArray(pr.inventory)) return reject('inventory_unavailable');
        if (!Number.isSafeInteger(nid) || nid < 1 || !d || typeof d !== 'object' || typeof d.type !== 'string') return reject('invalid_placement');
        if (w.builds.size >= 1000) return reject('limit');
        if (w.builds.has(uid)) return reject('duplicate');
        const why = this._validBuildPlacement(c, d);
        if (why) return reject(why);
        // Authoritative foundation height/terrain legality (shared player rule):
        // free local nominal, snapped same-level, or the +-1.5 m half-wall step
        // at an existing foundation edge. A forged top/step/poly is refused with
        // bad_ground_fit and nothing is charged or built; accepted foundations
        // store the server-derived polygon, top and terrain skirt.
        let storedD = d;
        const foundationCheck = this._foundationBuildDescriptor(d);
        if (foundationCheck) {
          if (!foundationCheck.ok) return reject(foundationCheck.reason);
          storedD = foundationCheck.d;
        }
        // Tool Cupboard protection: new structural placements inside a 30 m
        // cupboard circle require authorization (no charge, no build on refusal).
        const placePoint = this._buildPlacementPoint(d);
        const placeGate = placePoint ? this._cupboardGate(c.id, placePoint[0], placePoint[1]) : null;
        if (placeGate) return reject(placeGate);
        if (this._inventoryCount(pr, 'build_plan') < 1) return reject('missing_build_plan');
        const cost = building.buildCost(d.type, building.DEFAULT_TIER);
        if (!cost) return reject('unsupported_piece');
        if (!this._canAfford(pr, cost)) return reject('missing_materials');
        if (!this._consumeInventory(pr, cost)) return reject('missing_materials');
        const rec = { uid, owner: c.id, nid, type: d.type, tier: building.DEFAULT_TIER, d: storedD };
        w.builds.set(uid, rec);
        this.broadcast({ t: 'build:add', ...rec });
        this._sendInventory(c, 'build:add', { uid, cost });
        return;
      }
      case 'build:remove': {
        const uid = cleanText(msg.uid, 96, '');
        const rec = w.builds.get(uid);
        if (!rec) return;
        w.builds.delete(uid);
        this.broadcast({ t: 'build:remove', uid });
        return;
      }
      case 'build:upgrade': {
        // Hammer upgrade: in-place tier mutation on the SAME record/uid. No
        // build:remove/build:add, no shards/gibs, no nav/geometry change.
        const p = c.player, pr = c.profile;
        const uid = cleanText(msg.uid, 96, '');
        const tier = cleanText(msg.tier, 32, '');
        const reject = (reason) => c.send({ t: 'build:upgrade:rejected', uid, tier, reason });
        if (!p || p.alive === false || !(p.health > 0)) return reject('dead');
        if (!pr || !Array.isArray(pr.inventory)) return reject('inventory_unavailable');
        const rec = w.builds.get(uid);
        if (!rec) return reject('unknown_build');
        if (!building.isStructuralPiece(rec.type)) return reject('not_structural');
        if (!building.isStructuralTier(tier)) return reject('invalid_tier');
        const fromTier = building.normalizeTier(rec.tier);
        if (building.tierIndex(tier) <= building.tierIndex(fromTier)) return reject('tier_not_higher');
        // Anyone in reach may upgrade anyone's piece, but the actor must
        // really hold a hammer in their authoritative inventory.
        if (this._inventoryCount(pr, 'hammer') < 1) return reject('missing_hammer');
        const point = this._buildUpgradePoint(rec);
        const eye = [p.x, p.y + ARROW_EYE_HEIGHT, p.z];
        if (Math.hypot(point[0] - eye[0], point[1] - eye[1], point[2] - eye[2]) > BUILD_UPGRADE_REACH + 0.5) return reject('too_far');
        if (!this._lineOfSightToBuild(p, uid, point)) return reject('no_line_of_sight');
        // Same 30 m protection for hammer upgrades inside a covering cupboard.
        const upgradeGate = this._cupboardGate(c.id, point[0], point[2]);
        if (upgradeGate) return reject(upgradeGate);
        const cost = building.upgradeCost(rec.type, tier);
        if (!cost) return reject('invalid_tier');
        if (!this._canAfford(pr, cost)) return reject('missing_materials');
        if (!this._consumeInventory(pr, cost)) return reject('missing_materials');
        rec.tier = tier; rec.c4Damage = 0;
        this.broadcast({ t: 'build:tier', uid, tier, by: c.id });
        this._sendInventory(c, 'build:upgrade', { uid, cost });
        return;
      }
      case 'deploy:add': {
        const nid = Number(msg.nid), type = cleanText(msg.type, 16, '');
        if (!Number.isSafeInteger(nid) || nid < 1 || !DEPLOY_TYPES.includes(type)) return;
        const uid = `${c.id}:e${nid}`;
        const reject = (reason) => { try { c.send({ t: 'deploy:rejected', op: 'deploy:add', uid, nid, type, reason }); } catch (e) { /* ignore */ } };
        if (w.deployables.has(uid) || w.deployables.size >= 2000) return;
        const p = c.player;
        if (!p || p.alive === false || !(p.health > 0)) return reject('dead');
        const raw = msg.data && typeof msg.data === 'object' ? msg.data : {};
        const px = Number(raw.x), pz = Number(raw.z);
        if (!Number.isFinite(px) || !Number.isFinite(pz) || Math.abs(px) > 10000 || Math.abs(pz) > 10000) return reject('invalid_placement');
        let data;
        if (isChestType(type)) {
          // Free-placed furniture only needs its placement transform and host
          // build reference; rebuild the record instead of trusting raw fields.
          data = {
            hostNid: Number.isSafeInteger(Number(raw.hostNid)) ? Number(raw.hostNid) : null,
            x: px, z: pz,
            base: clampNum(raw.base, -1000, 5000, 0), yaw: clampNum(raw.yaw, -1e6, 1e6, 0),
          };
          if (typeof raw.supportType === 'string') data.supportType = cleanText(raw.supportType, 32, '');
        } else if (type === CUPBOARD_TYPE) {
          // Server-owned placement shape: only the transform/host are accepted
          // from the client; `authorized` starts empty and is never trusted.
          data = {
            hostNid: Number.isSafeInteger(Number(raw.hostNid)) ? Number(raw.hostNid) : null,
            x: px, z: pz, base: clampNum(raw.base, -1000, 5000, 0), yaw: clampNum(raw.yaw, -1e6, 1e6, 0),
            supportType: typeof raw.supportType === 'string' ? cleanText(raw.supportType, 32, '') : '',
          };
          const valid = this._validCupboardPlacement(data);
          if (!valid.ok) return reject(valid.reason);
          data.base = valid.base;
          if (this._cupboardSpacingConflict(data.x, data.z)) return reject('cupboard_too_close');
        } else if (type === SLEEPING_BAG_TYPE) {
          // Physical bag placement: ground or platform. The name and cooldown
          // are server-owned; the client only supplies its transform/host.
          data = {
            hostNid: Number.isSafeInteger(Number(raw.hostNid)) ? Number(raw.hostNid) : null,
            x: px, z: pz, base: clampNum(raw.base, -1000, 5000, 0), yaw: clampNum(raw.yaw, -1e6, 1e6, 0),
            supportType: typeof raw.supportType === 'string' ? cleanText(raw.supportType, 32, '') : '',
            name: SLEEPING_BAG_DEFAULT_NAME, cooldownUntil: 0,
          };
        } else {
          data = raw;
          if (isDoorType(type)) { data.open = !!data.open; delete data.lock; }
        }
        // Tool Cupboard protection applies to EVERY deployable placement from
        // an unauthorized player (doors, furniture, bags, ladders, cupboards).
        const gate = this._cupboardGate(c.id, px, pz);
        if (gate) return reject(gate);
        const rec = { uid, owner: c.id, nid, type, data };
        if (type === 'furnace') {
          rec.state = normalizeFurnaceState(msg.state); rec.lastTick = Date.now();
          rec.lastSetBy = null; rec.lastSetSeq = 0;
        } else if (isChestType(type)) {
          rec.state = normalizeChestState(type, msg.state);
        } else if (type === CUPBOARD_TYPE) {
          rec.authorized = [];
        }
        w.deployables.set(uid, rec);
        this.broadcast({ t: 'deploy:add', uid, owner: rec.owner, nid, type, data: rec.data,
          ...(type === 'furnace' ? { state: cloneFurnaceState(rec.state) } : {}),
          ...(isChestType(type) ? { state: cloneChestState(rec.state) } : {}),
          ...(type === CUPBOARD_TYPE ? { authorized: [] } : {}) });
        return;
      }
      case 'chest:set': {
        // Whole-chest item list, sanitized by the room. Latest accepted write
        // wins and is echoed to every client (including its author, so all
        // views converge on the room's copy and ordering).
        const rec = w.deployables.get(cleanText(msg.uid, 96, ''));
        if (!rec || !isChestType(rec.type)) return;
        // Authoritative access gate: a live player must be within reach of
        // the chest and have an unobstructed line from their eye to it (no
        // wall, closed door leaf, window glass or floor slab in between). A
        // whole-container write from a client that is far away, dead or behind
        // a wall is refused without touching rec.state or broadcasting; the
        // author alone gets the unchanged authoritative contents back so an
        // optimistic client UI rolls its local edit back.
        const access = this.containerAccess(c.player, rec);
        if (!access.ok) {
          try {
            c.send({ t: 'container:rejected', op: 'chest:set', uid: rec.uid, reason: access.reason,
              blocker: access.blocker || null, items: cloneStacks(rec.state.items) });
          } catch (e) { /* client may be closing */ }
          return;
        }
        rec.state = normalizeChestState(rec.type, { items: msg.items });
        rec.updatedAt = Date.now(); rec.lastSetBy = c.id;
        this.broadcast({ t: 'chest:set', uid: rec.uid, items: cloneStacks(rec.state.items), by: c.id });
        return;
      }
      case 'deploy:remove': {
        const uid = cleanText(msg.uid, 96, ''), rec = w.deployables.get(uid);
        if (!rec) return;
        w.deployables.delete(uid);
        this.broadcast({ t: 'deploy:remove', uid });
        return;
      }
      case 'deploy:pickup': {
        // Hammer pickup: owned ordinary deployable only (Tool Cupboard is the
        // single exclusion), server-validated for hammer, reach/facing, a
        // covering Tool Cupboard's authorization, empty contents/lock, and
        // inventory room. On success the real record disappears and the item
        // is returned through the ordinary authoritative inventory path.
        const p = c.player, pr = c.profile;
        const uid = cleanText(msg.uid, 96, '');
        const reject = (reason, message) => {
          try { c.send({ t: 'deploy:pickup:rejected', op: 'deploy:pickup', uid, reason }); } catch (e) { /* ignore */ }
          if (message) privateSystemMessage(c, message);
        };
        if (!p || p.alive === false || !(p.health > 0)) return reject('dead', 'You must be alive to pick up a deployable.');
        if (!pr || !Array.isArray(pr.inventory)) return reject('inventory_unavailable');
        const rec = w.deployables.get(uid);
        if (!rec) return reject('unknown_deployable', 'That deployable no longer exists.');
        if (UNPICKABLE_DEPLOY_TYPES.has(rec.type)) return reject('not_pickable', 'The Tool Cupboard cannot be picked up.');
        if (rec.owner !== c.id) return reject('not_owner', 'You can only pick up your own deployables.');
        if (this._inventoryCount(pr, 'hammer') < 1) return reject('missing_hammer', 'You need a Hammer to pick up deployables.');
        const dx = Number(rec.data && rec.data.x), dz = Number(rec.data && rec.data.z);
        const db = Number(rec.data && rec.data.base) || 0;
        if (!Number.isFinite(dx) || !Number.isFinite(dz)) return reject('unknown_deployable');
        const eye = [p.x, p.y + ARROW_EYE_HEIGHT, p.z];
        const dist = Math.hypot(dx - eye[0], (db + 0.5) - eye[1], dz - eye[2]);
        if (dist > BUILD_UPGRADE_REACH + 0.5) return reject('too_far', 'That deployable is too far away to pick up.');
        const hx = dx - p.x, hz = dz - p.z, hlen = Math.hypot(hx, hz);
        if (hlen > 0.6) {
          const lookX = -Math.sin(p.headYaw != null ? p.headYaw : p.yaw), lookZ = -Math.cos(p.headYaw != null ? p.headYaw : p.yaw);
          if ((hx * lookX + hz * lookZ) / hlen < 0.3) return reject('not_facing', 'Look at the deployable you want to pick up.');
        }
        const gate = this._cupboardGate(c.id, dx, dz);
        if (gate) return reject(gate, 'You are not authorized to build in this Tool Cupboard area.');
        if (isChestType(rec.type) && rec.state && Array.isArray(rec.state.items) && rec.state.items.some(Boolean)) {
          return reject('container_has_contents', 'Empty the container before picking it up.');
        }
        if (rec.type === 'furnace') {
          const st = rec.state || {};
          const fuel = Number(st.fuel && st.fuel.count) || 0;
          const hasOre = Array.isArray(st.ore) && st.ore.some(Boolean);
          const hasOut = Array.isArray(st.output) && st.output.some(Boolean);
          if (st.on || fuel > 0 || hasOre || hasOut) return reject('container_has_contents', 'Empty the furnace fuel, ore and output before picking it up.');
        }
        if (isDoorType(rec.type) && rec.data && rec.data.lock) {
          return reject('remove_code_lock_first', 'Remove the Code Lock before picking up this door.');
        }
        if (!this._inventoryRoomFor(pr, rec.type, 1)) return reject('inventory_full', 'Your inventory is full.');
        w.deployables.delete(uid);
        this._grantInventory(pr, rec.type, 1);
        this.broadcast({ t: 'deploy:remove', uid, by: c.id, reason: 'pickup' });
        this._sendInventory(c, 'deploy:pickup', { uid, item: rec.type });
        return;
      }
      case 'cupboard:set-self': {
        // Dynamic Authorize/Deauthorize wedge: idempotent explicit desired
        // state for the acting player's own stable id (never a blind toggle).
        const uid = cleanText(msg.uid, 96, '');
        const rec = w.deployables.get(uid);
        const reject = (reason, message) => {
          try { c.send({ t: 'cupboard:rejected', op: 'cupboard:set-self', uid, reason }); } catch (e) { /* ignore */ }
          if (message) privateSystemMessage(c, message);
        };
        if (!rec || rec.type !== CUPBOARD_TYPE) return reject('unknown_cupboard');
        if (!c.player || c.player.alive === false || !(c.player.health > 0)) return reject('dead');
        const want = msg.authorized === true;
        const list = Array.isArray(rec.authorized) ? rec.authorized.slice() : [];
        const has = list.includes(c.id);
        if (want && !has) list.push(c.id);
        if (!want && has) list.splice(list.indexOf(c.id), 1);
        rec.authorized = list;
        this.broadcast({ t: 'cupboard:set', uid, authorized: rec.authorized.slice(), by: c.id });
        return;
      }
      case 'cupboard:clear': {
        // Only a currently authorized player may clear the authorization list.
        const uid = cleanText(msg.uid, 96, '');
        const rec = w.deployables.get(uid);
        const reject = (reason, message) => {
          try { c.send({ t: 'cupboard:rejected', op: 'cupboard:clear', uid, reason }); } catch (e) { /* ignore */ }
          if (message) privateSystemMessage(c, message);
        };
        if (!rec || rec.type !== CUPBOARD_TYPE) return reject('unknown_cupboard');
        if (!c.player || c.player.alive === false || !(c.player.health > 0)) return reject('dead');
        if (!this._cupboardAuthorized(rec, c.id)) return reject('not_authorized', 'Only an authorized player can clear this Tool Cupboard list.');
        rec.authorized = [];
        this.broadcast({ t: 'cupboard:set', uid, authorized: [], by: c.id });
        return;
      }
      case 'bag:rename': {
        const uid = cleanText(msg.uid, 96, '');
        const rec = w.deployables.get(uid);
        const reject = (reason, message) => {
          try { c.send({ t: 'bag:rejected', op: 'bag:rename', uid, reason, message }); } catch (e) { /* ignore */ }
          if (message) privateSystemMessage(c, message);
        };
        if (!rec || rec.type !== SLEEPING_BAG_TYPE) return reject('unknown_bag', 'That sleeping bag no longer exists.');
        if (rec.owner !== c.id) return reject('not_owner', 'You can only rename your own sleeping bag.');
        const raw = typeof msg.name === 'string' ? msg.name : '';
        const cleaned = raw.replace(/[\u0000-\u001f\u007f<>]/g, '').trim();
        if (!cleaned) return reject('empty', 'Sleeping bag name cannot be empty.');
        if (cleaned.length > SLEEPING_BAG_NAME_MAX) return reject('too_long', 'Sleeping bag name must be ' + SLEEPING_BAG_NAME_MAX + ' characters or fewer.');
        rec.data.name = cleaned;
        const now = Date.now();
        this.broadcast({ t: 'bag:update', uid, owner: rec.owner, name: cleaned,
          cooldownUntil: this._bagCooldownUntil(rec), remainingMs: Math.max(0, this._bagCooldownUntil(rec) - now), now, by: c.id });
        return;
      }
      case 'bag:give': {
        // Ownership transfer by stable player id. The giver must still own the
        // physical bag at confirmation; the recipient must be online right now.
        const uid = cleanText(msg.uid, 96, '');
        const rec = w.deployables.get(uid);
        const reject = (reason, message) => {
          try { c.send({ t: 'bag:rejected', op: 'bag:give', uid, reason, message }); } catch (e) { /* ignore */ }
          if (message) privateSystemMessage(c, message);
        };
        if (!rec || rec.type !== SLEEPING_BAG_TYPE) return reject('unknown_bag', 'That sleeping bag no longer exists.');
        if (rec.owner !== c.id) return reject('not_owner', 'You no longer own that sleeping bag.');
        const to = cleanText(msg.to, 64, '');
        if (!to) return reject('unknown_player', 'Choose a player on the server.');
        if (to === c.id) return reject('same_player', 'Choose another player to give the sleeping bag to.');
        const target = this.profileById(to);
        if (!target || !this.clients.has(to)) return reject('player_gone', 'That player has left the server.');
        const prev = rec.owner;
        rec.owner = to;
        const now = Date.now();
        this.broadcast({ t: 'bag:update', uid, owner: to, previousOwner: prev, name: this._bagName(rec),
          cooldownUntil: this._bagCooldownUntil(rec), remainingMs: Math.max(0, this._bagCooldownUntil(rec) - now), now, by: c.id, givenTo: to });
        const msgLine = 'Gave "' + this._bagName(rec) + '" to ' + target.player.name + ' (' + to + ').';
        privateSystemMessage(c, msgLine);
        const tc = this.clients.get(to);
        if (tc) privateSystemMessage(tc, c.name + ' gave you the sleeping bag "' + this._bagName(rec) + '".');
        return;
      }
      case 'door:set': {
        const rec = w.deployables.get(cleanText(msg.uid, 96, ''));
        if (!rec || !isDoorType(rec.type)) return;
        rec.data.open = !!msg.open;
        this.broadcast({ t: 'door:set', uid: rec.uid, open: rec.data.open, by: c.id });
        return;
      }
      case 'lock:place': {
        const rec = w.deployables.get(cleanText(msg.uid, 96, ''));
        if (!rec || !isDoorType(rec.type) || rec.data.lock) return;
        rec.data.lock = { locked: false, code: null, authorized: [], side: msg.side === -1 ? -1 : 1 };
        this.broadcast({ t: 'lock:set', uid: rec.uid, lock: cloneLock(rec.data.lock), by: c.id });
        return;
      }
      case 'lock:code': {
        const rec = w.deployables.get(cleanText(msg.uid, 96, ''));
        const lock = rec && isDoorType(rec.type) ? rec.data.lock : null;
        if (!lock || lock.locked) return;
        const code = typeof msg.code === 'string' ? msg.code : String(msg.code == null ? '' : msg.code);
        if (!/^\d{4}$/.test(code)) return;
        lock.locked = true; lock.code = code; lock.authorized = [c.id];
        this.broadcast({ t: 'lock:set', uid: rec.uid, lock: cloneLock(lock), by: c.id });
        return;
      }
      case 'lock:authorize': {
        const rec = w.deployables.get(cleanText(msg.uid, 96, ''));
        const lock = rec && isDoorType(rec.type) ? rec.data.lock : null;
        if (!lock || !lock.locked) return;
        const code = typeof msg.code === 'string' ? msg.code : String(msg.code == null ? '' : msg.code);
        if (code === lock.code) {
          if (!lock.authorized.includes(c.id)) lock.authorized.push(c.id);
          this.broadcast({ t: 'lock:set', uid: rec.uid, lock: cloneLock(lock), by: c.id, authorizedBy: c.id });
          return;
        }
        // Wrong code: the room applies the 10 damage once; the client updates
        // its HUD/death state from this authoritative event and everyone sees
        // the lock's brief electrical zap animation.
        const p = c.player;
        if (this._isNoclipProtected(p)) return;
        if (!(p.health > 0)) return;
        const applied = Math.min(p.health, 10);
        p.health = Math.max(0, p.health - 10);
        if (p.health <= 0) { p.health = 0; p.alive = false; p.diedAt = Date.now(); }
        this.broadcast({ t: 'lock:zap', uid: rec.uid, by: c.id, target: c.id, damage: applied,
          health: p.health, alive: p.alive, diedAt: p.diedAt || null });
        this.broadcast({ t: 'player:state', state: { ...p } });
        return;
      }
      case 'lock:unlock': {
        const rec = w.deployables.get(cleanText(msg.uid, 96, ''));
        const lock = rec && isDoorType(rec.type) ? rec.data.lock : null;
        if (!lock) return;
        lock.locked = false; lock.code = null; lock.authorized = [];
        this.broadcast({ t: 'lock:set', uid: rec.uid, lock: cloneLock(lock), by: c.id });
        return;
      }
      case 'lock:remove': {
        const rec = w.deployables.get(cleanText(msg.uid, 96, ''));
        if (!rec || !isDoorType(rec.type) || !rec.data.lock) return;
        delete rec.data.lock;
        this.broadcast({ t: 'lock:set', uid: rec.uid, lock: null, by: c.id });
        return;
      }
      case 'lock:knock': {
        const rec = w.deployables.get(cleanText(msg.uid, 96, ''));
        if (!rec || !isDoorType(rec.type) || !rec.data.lock) return;
        this.broadcast({ t: 'lock:knock', uid: rec.uid, by: c.id }, c.id);
        return;
      }
      case 'furnace:set': {
        const rec = w.deployables.get(cleanText(msg.uid, 96, ''));
        if (!rec || rec.type !== 'furnace') return;
        // Same authoritative access gate as chest:set: the writer must be a
        // live player in reach with line of sight to the furnace. A refused
        // write leaves the authoritative state and lastSetBy/lastSetSeq
        // untouched, broadcasts nothing to other clients, and sends the
        // unchanged state back only to its author for rollback.
        const access = this.containerAccess(c.player, rec);
        if (!access.ok) {
          try {
            c.send({ t: 'container:rejected', op: 'furnace:set', uid: rec.uid, reason: access.reason,
              blocker: access.blocker || null, state: cloneFurnaceState(rec.state) });
          } catch (e) { /* client may be closing */ }
          return;
        }
        rec.state = normalizeFurnaceState(msg.state); rec.lastTick = Date.now();
        rec.lastSetBy = c.id; rec.lastSetSeq = Math.max(0, Math.floor(clampNum(msg.seq, 0, 1e12, 0)));
        this.broadcast({ t: 'furnace:set', uid: rec.uid, state: cloneFurnaceState(rec.state), by: c.id,
          seq: rec.lastSetSeq, appliedBy: rec.lastSetBy, appliedSeq: rec.lastSetSeq });
        return;
      }
      case 'drop:add': {
        const uid = cleanText(msg.uid, 96, '');
        if (!uid.startsWith(c.id + ':') || w.drops.has(uid) || w.drops.size >= 5000) return;
        const rec = this.cleanDrop(msg, c.id, uid);
        if (!rec) return;
        w.drops.set(uid, rec);
        this.broadcast({ t: 'drop:add', rec });
        return;
      }
      case 'drop:update': {
        const uid = cleanText(msg.uid, 96, ''), rec = w.drops.get(uid);
        if (!rec || rec.owner !== c.id) return;
        rec.pos = vec3(msg.pos, rec.pos); rec.quat = vec4(msg.quat, rec.quat);
        rec.sleeping = !!msg.sleeping;
        // The owner reports when an arrow loses its host. It is now an
        // ordinary projectile/drop, so snapshots must no longer restore the
        // old embedded/stuck state after it lands.
        if (msg.detached && rec.arrow) {
          rec.stuck = false; rec.sleeping = !!msg.sleeping; rec.detached = true;
          delete rec.stuckTo; delete rec.embedPos; delete rec.embedQuat; delete rec.playerHit;
        }
        this.broadcast({ t: 'drop:update', uid, pos: rec.pos, quat: rec.quat, sleeping: rec.sleeping,
          ...(rec.detached ? { detached: true } : {}), by: c.id });
        return;
      }
      case 'drop:remove': {
        const uid = cleanText(msg.uid, 96, '');
        if (!w.drops.delete(uid)) return;
        this.broadcast({ t: 'drop:remove', uid, by: c.id });
        return;
      }
      case 'c4:arm': {
        // Only a live C4 thrown from the hand (drop:add c4Live:true) can be
        // armed. A stack dragged out of inventory is an inert ordinary drop,
        // so a forged/accidental arm request for it is ignored.
        const rec = w.drops.get(cleanText(msg.uid, 96, ''));
        if (!rec || rec.owner !== c.id || rec.id !== 'c4' || rec.c4Armed || rec.c4Live !== true) return;
        const kind = msg.targetKind === 'build' || msg.targetKind === 'door' ? msg.targetKind : 'ground';
        const uid = cleanText(msg.targetUid, 96, '');
        if (kind === 'build' && !w.builds.has(uid)) return;
        if (kind === 'door') { const d = w.deployables.get(uid); if (!d || !isDoorType(d.type)) return; }
        const now = Date.now();
        rec.c4Armed = true; rec.c4TargetKind = kind; rec.c4TargetUid = uid || null;
        rec.c4EndsAt = now + C4_FUSE_MS; rec.sleeping = true; rec.stuck = kind !== 'ground';
        if (rec.sleeping) { delete rec._c4Prev; }
        w.drops.set(rec.uid, rec);
        this.broadcast({ t: 'c4:armed', uid: rec.uid, targetKind: kind, targetUid: rec.c4TargetUid, endsAt: rec.c4EndsAt, by: c.id });
        return;
      }
      case 'arrow:launch': {
        this.launchArrow(c, msg);
        return;
      }
      case 'arrow:update': {
        // Flight is server-simulated and broadcast from tick(); never let an
        // owner rewrite an in-flight arrow's position or velocity.
        return;
      }
      case 'arrow:stick': {
        const uid = cleanText(msg.uid, 96, ''), a = w.arrows.get(uid);
        if (!a || a.owner !== c.id) return;
        const rec = this.cleanDrop(msg.rec, c.id, a.dropUid);
        if (!rec) return;
        rec.id = 'arrow'; rec.count = 1; rec.sleeping = true; rec.stuck = true; rec.arrow = true;
        // A client can only report a non-player world contact. Hold it until
        // the next tick has run the server's own player sweep; that prevents
        // a wall report from racing ahead and cancelling a legitimate hit.
        a._worldStick = { rec, by: c.id };
        return;
      }
      case 'arrow:cancel': {
        const uid = cleanText(msg.uid, 96, ''), a = w.arrows.get(uid);
        if (!a || a.owner !== c.id) return;
        w.arrows.delete(uid);
        this.broadcast({ t: 'arrow:cancel', uid, by: c.id });
        return;
      }
      default: return;
    }
  }

  cleanDrop(msg, owner, uid) {
    const id = cleanText(msg.id, 40, '');
    if (!id || !/^[a-z0-9_]+$/.test(id)) return null;
    const count = Math.floor(clampNum(msg.count, 1, 1e6, 1));
    const rec = {
      uid, owner, id, count, pos: vec3(msg.pos), quat: vec4(msg.quat),
      sleeping: !!msg.sleeping, stuck: !!msg.stuck, arrow: !!msg.arrow,
    };
    // Client-reported liveness marker for a charge thrown from the hand. It is
    // the only drop-side gate for c4:arm; absent/false means inert inventory
    // drag-out which can be picked up again and never starts a fuse.
    if (id === 'c4' && msg.c4Live === true) rec.c4Live = true;
    // An arrow records where it bit into world geometry and what kind of host
    // that was, so every client can notice when the host disappears and drop
    // the arrow under gravity. These are inert metadata, never authority.
    if (rec.arrow) {
      if (Array.isArray(msg.supportPoint) && msg.supportPoint.length === 3 && msg.supportPoint.every((n) => Number.isFinite(Number(n)))) {
        rec.supportPoint = vec3(msg.supportPoint);
      }
      if (msg.supportKind === 'collider' || msg.supportKind === 'floor' || msg.supportKind === 'terrain') {
        rec.supportKind = msg.supportKind;
      }
    }
    return rec;
  }

  // Turn a server-detected arrow/player contact into the one authoritative
  // damage event and the shared embedded-arrow record. Called only from tick()
  // after simulateArrowOnServer() has found the target body volume itself.
  resolveServerArrowHit(a, contact, now) {
    const w = this.world;
    const target = contact.target;
    if (!w.arrows.has(a.uid) || !target || !target.alive || target.health <= 0) return;
    // A noclip human cannot be hit by arrows (invisible + invincible).
    if (this._isNoclipProtected(target)) return;
    const zone = contact.zone === 'headshot' ? 'headshot' : 'body';
    const requested = zone === 'headshot' ? ARROW_DAMAGE_HEADSHOT : ARROW_DAMAGE_BODY;
    const applied = Math.min(target.health, requested);
    target.health = Math.max(0, target.health - requested);
        target.alive = target.health > 0;
    target.lastHitBy = a.owner; target.lastHitAt = now;
        if (!target.alive) target.diedAt = Date.now();
    const d = unitVec3(contact.dir);
    const point = contact.point.slice();
    // The authoritative arrow record is already embedded in the victim's
    // feet/body-yaw frame, so it follows movement and survives late joins.
    const center = point.map((v, i) => v + d[i] * (ARROW_EMBED - ARROW_LEN * 0.5));
    const worldQuat = quatFromZTo(d);
    const yawHalf = target.yaw * 0.5;
    const yawInv = [0, -Math.sin(yawHalf), 0, Math.cos(yawHalf)];
    const localPos = rotateY([center[0] - target.x, center[1] - target.y, center[2] - target.z], -target.yaw);
    const localQuat = quatMul(yawInv, worldQuat).map((n) => +n.toFixed(9));
    const rec = {
      uid: a.dropUid, owner: a.owner, id: 'arrow', count: 1, pos: center, quat: worldQuat,
      sleeping: true, stuck: true, arrow: true, playerHit: true,
      stuckTo: target.id, embedPos: localPos, embedQuat: localQuat,
    };
    a.hit = true; a.hitAt = now; a.hitTarget = target.id; a.hitZone = zone;
    w.arrows.delete(a.uid); w.drops.set(rec.uid, rec);
    this.broadcast({
      t: 'player:hit', attacker: a.owner, target: target.id, zone, damage: requested, applied,
      health: target.health, alive: target.alive, point, dir: d, uid: a.uid,
      dropUid: rec.uid, rec, serverHit: true, diedAt: target.diedAt || null,
    });
    // Bots are disposable server actors: a lethal human arrow/gun hit removes
    // their actor, inventory/actions and roster entry instead of leaving a
    // dead bot occupying a player slot forever. Human corpses/backpacks stay.
    if (!target.alive && target.isBot) this.removeBot(target.id, { dropItems: true, cause: 'combat', respawn: true });
  }

  commitArrowWorldStick(a, pending) {
    const w = this.world;
    if (!w.arrows.has(a.uid) || !pending || !pending.rec) return;
    const rec = pending.rec;
    w.arrows.delete(a.uid);
    w.drops.set(rec.uid, rec);
    this.broadcast({ t: 'arrow:stick', uid: a.uid, dropUid: rec.uid, rec, by: pending.by });
  }

  // Resolve one expired armed charge. Only the room decides structural damage:
  // structural pieces use the per-record tier threshold from the shared
  // manifest (Wood 1, Stone 2, Metal 4, High Quality Metal 8) and accumulate
  // hits in c4Damage. Deployable doors stay non-tiered and use their family
  // table instead (Wood 1, Metal 1, Armored 2). A ground/no-target charge has
  // a real explosion but cannot damage structures.
  detonateC4(rec) {
    const w = this.world, uid = rec && rec.uid;
    if (!rec || !rec.c4Armed || !w.drops.has(uid)) return false;
    w.drops.delete(uid);
    const kind = rec.c4TargetKind || 'ground';
    let destroyed = false, damage = 0, targetUid = rec.c4TargetUid || null, removed = null;
    if (kind === 'door') {
      const d = w.deployables.get(targetUid);
      if (d && isDoorType(d.type)) {
        d.c4Damage = Math.max(0, Math.floor(Number(d.c4Damage) || 0)) + 1;
        damage = d.c4Damage; destroyed = damage >= building.doorC4Hits(d.type);
        if (destroyed) { w.deployables.delete(targetUid); removed = { t: 'deploy:remove', uid: targetUid, by: 'c4' }; }
      }
    } else if (kind === 'build') {
      const b = w.builds.get(targetUid);
      if (b) {
        b.c4Damage = Math.max(0, Math.floor(Number(b.c4Damage) || 0)) + 1;
        damage = b.c4Damage; destroyed = damage >= building.buildC4Hits(b.tier);
        if (destroyed) { w.builds.delete(targetUid); removed = { t: 'build:remove', uid: targetUid, by: 'c4' }; }
      }
    }
    this.broadcast({ t: 'c4:explode', uid, owner: rec.owner, targetKind: kind, targetUid,
      destroyed, damage, fuseMs: C4_FUSE_MS, pos: rec.pos, by: 'server' });
    if (removed) this.broadcast(removed);
    this.broadcast({ t: 'drop:remove', uid, reason: 'exploded', by: 'server' });
    this.changed(true);
    return true;
  }

  tick() {
    // Nav lookups are made many times per tick (every walker/activity/strategy
    // query). Resolve the layered world once per tick; direct calls outside a
    // tick (commands/tests/probe callbacks between ticks) always re-check both
    // geometry and door signatures.
    this._inTick = true; this._tickNavWorld = null;
    try {
    const now = Date.now();
    const dt = clampNum((now - this.lastTick) / 1000, 0, 1, 0);
    this.lastTick = now;
    // Shared 60-minute cycle: the clock advances at 1/5400 per second through the
    // 45-minute light half [0, 0.5) and 1/1800 per second through the 15-minute
    // dark half [0.5, 1), so sunrise/noon/sunset/midnight stay at 0/0.25/0.5/0.75.
    this.world.timeOfDay = dayCycle.advanceTimeOfDay(this.world.timeOfDay, dt);
    // Armed C4 fuses advance on the authoritative wall clock and fire even if
    // the thrower leaves. detonateC4 broadcasts its own explosion/removal.
    for (const rec of [...this.world.drops.values()]) {
      if (rec.c4Armed && now >= rec.c4EndsAt) this.detonateC4(rec);
    }
    // Berries ripen independently five minutes after their individual pickup.
    for (const [id, rec] of [...this.world.berries.entries()]) {
      const ripe = [];
      for (const [index, at] of Object.entries(rec.picked)) if (now - Number(at) >= BERRY_REGROW_MS) { delete rec.picked[index]; ripe.push(Number(index)); }
      if (ripe.length) this.broadcast({ t: 'berry:ripe', id, berries: ripe, by: 'server' });
      // A registered bush (with a real position) stays in the world as an
      // empty, regrowing bush; only a legacy picked-only stub is dropped.
      if (!Object.keys(rec.picked).length && !Number.isFinite(Number(rec.x))) this.world.berries.delete(id);
    }
    // Scripted bot controllers share the room clock but replicate through the
    // normal player:state message; they never run their own timers or sockets.
    this.agents.tick(now, dt);
    for (const rec of this.world.deployables.values()) {
      if (rec.type !== 'furnace') continue;
      const elapsed = clampNum((now - rec.lastTick) / 1000, 0, 1, 0);
      rec.lastTick = now;
      const state = rec.state;
      if (!state.on || state.fuel.count <= 0) continue;
      const before = JSON.stringify(state);
      simulateFurnace(state, elapsed);
      if (JSON.stringify(state) !== before) {
        this.broadcast({ t: 'furnace:update', uid: rec.uid, state: cloneFurnaceState(state), by: 'server',
          appliedBy: rec.lastSetBy || null, appliedSeq: rec.lastSetSeq || 0 });
      }
    }
    // Server-authoritative projectile flight. Each arrow advances for the time
    // since its previous server step, sweeps through living players itself,
    // and only then may a pending client world-contact report be committed.
    for (const [uid, a] of [...this.world.arrows.entries()]) {
      const elapsed = clampNum((now - (a.lastSim || a.launchedAt || now)) / 1000, 0, 0.25, 0);
      a.lastSim = now;
      const contact = simulateArrowOnServer(this.world, a, elapsed);
      if (contact) {
        this.resolveServerArrowHit(a, contact, now);
        continue;
      }
      a.updatedAt = now;
      if (a.age > ARROW_MAX_AGE || a.tip[1] < -200) {
        this.world.arrows.delete(uid);
        this.broadcast({ t: 'arrow:cancel', uid, by: 'server' });
        continue;
      }
      if (a._worldStick) {
        this.commitArrowWorldStick(a, a._worldStick);
        continue;
      }
      this.broadcast({ t: 'arrow:update', uid, tip: a.tip, vel: a.vel, dir: a.dir, age: a.age });
    }
    // Dead players' bags remain lootable for one hour, then disappear.
    for (const [uid, rec] of [...this.world.backpacks.entries()]) {
      if (now >= rec.expiresAt) {
        this.world.backpacks.delete(uid);
        this.broadcast({ t: 'backpack:remove', uid, reason: 'expired', by: 'server' });
      }
    }
    if (now - this.lastClockSent >= 1000) {
      this.lastClockSent = now;
      this.broadcast({ t: 'clock', timeOfDay: this.world.timeOfDay });
    }
    // Optional /navmesh overlay: re-send the nearby-window snapshot when the
    // structure/scenery revision changes, or when the player has walked a few
    // metres away from the last focus (throttled so a running player cannot
    // spam snapshots).
    if (this.clients.size) for (const c of this.clients.values()) {
      if (!c._navMeshOn) continue;
      const w = this.getNavWorld(), ov = this.getTerrainObstacleOverlay();
      const sig = w.revision + ':' + (ov ? ov.revision : 0) + ':' + (c._navMeshRadius || 12);
      const p = c.player, fx = c._navMeshFocusX, fz = c._navMeshFocusZ;
      const moved = !Number.isFinite(fx) || !Number.isFinite(fz) || !!(p && Number.isFinite(p.x) && Number.isFinite(p.z) && Math.hypot(p.x - fx, p.z - fz) > 3.5);
      if (c._navMeshSig !== sig || (moved && now - (c._navMeshAt || 0) > 400)) c.send(buildNavMeshMessage(this, c));
    }
    // Clock, furnace progress, arrows and backpack expiry all change on ticks.
    // With anyone online this marks the periodic snapshot dirty (not urgent).
    if (this.clients.size) this.changed(false);
    } finally { this._inTick = false; this._tickNavWorld = null; }
  }

  // ---- Persistent state ---------------------------------------------------
  // The snapshot below is the complete dynamic world for this room. It is
  // versioned at the document level by server/persistence.js; record-level
  // loading in restoreState is deliberately tolerant (field defaults for
  // missing/new fields, unknown fields kept) so adding a feature does not
  // discard the rest of the saved world.
  exportState() {
    const w = this.world;
    const drops = [...w.drops.values()];
    const arrows = [];
    for (const a of w.arrows.values()) {
      if (a._worldStick && a._worldStick.rec) {
        // A client already reported a world contact that the next tick would
        // commit; save the resulting stuck drop rather than dropping both.
        drops.push(a._worldStick.rec);
        continue;
      }
      const { _worldStick, ...pub } = a;
      arrows.push(pub);
    }
    const profiles = [];
    for (const pr of this.profiles.values()) {
      profiles.push({
        ...(pr._extra || {}), token: pr.token, player: { ...pr.player },
        inventory: Array.isArray(pr.inventory) ? cloneStacks(pr.inventory) : null,
        selected: pr.selected, guns: pr.guns ? { ...pr.guns, magazines: { ...pr.guns.magazines } } : null,
        bow: pr.bow ? { ...pr.bow, chambered: pr.bow.chambered ? 1 : 0 } : null,
        equipment: sanitizeEquipment(pr.equipment),
        operator: pr.operator === true, operatorExplicit: pr.operatorExplicit === true,
        lastSeenAt: pr.lastSeenAt || 0,
      });
    }
    const deployables = [];
    for (const rec of w.deployables.values()) {
      const out = { ...rec };
      delete out.lastTick; delete out.lastSetBy; delete out.lastSetSeq;
      if (rec.type === 'furnace') out.state = cloneFurnaceState(rec.state);
      else if (isChestType(rec.type)) out.state = cloneChestState(rec.state);
      else delete out.state;
      deployables.push(out);
    }
    const data = {
      ...this._extra,
      name: this.name,
      savedAt: new Date().toISOString(),
      clock: { timeOfDay: w.timeOfDay },
      trees: [...w.trees.entries()].map(([i, t]) => ({ ...t, i })),
      logs: [...w.logs.entries()].map(([i, t]) => ({ ...t, i })),
      resources: [...w.resources.entries()].map(([id, t]) => ({ ...t, id })),
      hemp: [...w.hemp.entries()].map(([id, t]) => ({ ...t, id })),
    berries: [...w.berries.entries()].map(([id, t]) => ({ ...t, id, picked: { ...t.picked } })),
      builds: [...w.builds.values()].map((b) => ({ ...b, tier: building.normalizeTier(b.tier) })),
      deployables,
      drops,
      arrows,
      backpacks: [...w.backpacks.values()].map((b) => ({ ...b, items: cloneStacks(b.items) })),
      chat: { seq: this.chatSeq, log: this.chatLog.map((m) => ({ ...m })) },
      backpackSeq: this.backpackSeq,
      profiles,
      agents: this.agents.exportState(),
      baseBlueprints: this.baseBlueprints.map((rec) => ({ ...rec })),
      starterKitRevision: this.starterKitRevision,
    };
    // JSON round-trip gives a detached snapshot safe to keep in the store and
    // strips anything non-serialisable (all live values should already be JSON).
    return JSON.parse(JSON.stringify(data));
  }

  // Rebuild this (freshly constructed) room from a stored record. Every
  // collection is validated field by field; invalid entries are skipped and
  // missing fields receive the same defaults a new game would use. Existing
  // online players are never present when a room is hydrated (app creates a
  // fresh Room, restores it, then lets the first client join).
  restoreState(saved) {
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return false;
    const w = this.world;
    const now = Date.now();
    this._extra = {};
    for (const [key, value] of Object.entries(saved)) if (!ROOM_STATE_KEYS.has(key)) this._extra[key] = value;
    this.baseBlueprints = [];
    for (const raw of Array.isArray(saved.baseBlueprints) ? saved.baseBlueprints : []) {
      const rec = baseBlueprints.restoreInstall(raw);
      if (rec) this.baseBlueprints.push(rec);
    }
    // Static collision catalogs are client-scene-derived navigation data, not
    // durable room facts. A restored world starts without them until a client
    // re-syncs the (deterministic) current scene.
    this._navObstacleBuffer = null;
    this.navObstacles = { revision: this.navObstacles.revision + 1, circles: [], rawCount: 0, receivedAt: 0, source: null };
    this._terrainObstacleOverlay = null; this._terrainObstacleOverlayRevision = -1;
    this._navWorld = null; this._navWorldSig = null;

    let tod = saved.clock && saved.clock.timeOfDay;
    if (!Number.isFinite(Number(tod)) && Number.isFinite(Number(saved.timeOfDay))) tod = saved.timeOfDay;
    w.timeOfDay = Number.isFinite(Number(tod)) ? ((Number(tod) % 1) + 1) % 1 : 0.30;

    for (const raw of Array.isArray(saved.trees) ? saved.trees : []) {
      if (!raw || typeof raw !== 'object') continue;
      const i = Number(raw.i);
      if (!Number.isSafeInteger(i) || i < 0 || i > 200000) continue;
      let health = Math.floor(clampNum(raw.health, 0, CHOP_HITS, CHOP_HITS));
      let state = raw.state === 'alive' || raw.state === 'falling' || raw.state === 'gone' ? raw.state : (health <= 0 ? 'falling' : 'alive');
      if (state === 'alive' && health <= 0) state = 'falling';
      if (state === 'gone') health = 0;
      const t = { ...raw, health, state };
      if (state !== 'alive' && Array.isArray(raw.fallDir) && raw.fallDir.length === 2 && raw.fallDir.every((n) => Number.isFinite(Number(n)))) {
        t.fallDir = raw.fallDir.map(Number);
      } else delete t.fallDir;
      w.trees.set(i, t);
    }

    for (const raw of Array.isArray(saved.logs) ? saved.logs : []) {
      if (!raw || typeof raw !== 'object') continue;
      const i = Number(raw.i);
      if (!Number.isSafeInteger(i) || i < 0 || i > 200000) continue;
      const gone = !!raw.gone;
      let health = gone ? 0 : Math.floor(clampNum(raw.health, 0, LOG_HITS, LOG_HITS));
      const alive = !gone && raw.alive !== false && health > 0;
      if (!alive) health = 0;
      w.logs.set(i, { ...raw, health, alive, gone });
    }

    for (const raw of Array.isArray(saved.resources) ? saved.resources : []) {
      if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !/^[a-z_]+-\d+$/.test(raw.id)) continue;
      let health = Math.floor(clampNum(raw.health, 0, RESOURCE_HITS, RESOURCE_HITS));
      const alive = raw.alive !== false && health > 0;
      if (!alive) health = 0;
      const hitsTaken = Math.max(alive ? 0 : 1, Math.floor(clampNum(raw.hitsTaken, 0, 1e9, RESOURCE_HITS - health)));
      w.resources.set(raw.id, { ...raw, health, hitsTaken, alive });
    }

    for (const raw of Array.isArray(saved.hemp) ? saved.hemp : []) {
      if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !/^hemp-\d+$/.test(raw.id)) continue;
      const t = { ...raw, id: raw.id, alive: raw.alive !== false };
      if (typeof raw.pickedBy === 'string') t.pickedBy = raw.pickedBy.slice(0, 64);
      if (Number.isFinite(Number(raw.pickedAt))) t.pickedAt = Number(raw.pickedAt);
      w.hemp.set(raw.id, t);
    }

    for (const raw of Array.isArray(saved.berries) ? saved.berries : []) {
      if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !/^berry-\d+$/.test(raw.id) || !raw.picked || typeof raw.picked !== 'object') continue;
      const picked = {};
      for (const [index, at] of Object.entries(raw.picked)) {
        const i = Number(index), stamp = Number(at);
        if (Number.isInteger(i) && i >= 0 && i < 64 && Number.isFinite(stamp)) picked[String(i)] = stamp;
      }
      const kept = { picked };
      if (Number.isFinite(Number(raw.x)) && Number.isFinite(Number(raw.z))) {
        kept.x = Number(raw.x); kept.y = Number.isFinite(Number(raw.y)) ? Number(raw.y) : 0; kept.z = Number(raw.z);
        if (Number.isFinite(Number(raw.radius))) kept.radius = Number(raw.radius);
        if (Number.isFinite(Number(raw.scale))) kept.scale = Number(raw.scale);
        if (Number.isFinite(Number(raw.yaw))) kept.yaw = Number(raw.yaw);
      }
      if (Object.keys(picked).length || Number.isFinite(Number(raw.x))) w.berries.set(raw.id, kept);
    }

    for (const raw of Array.isArray(saved.builds) ? saved.builds : []) {
      if (!raw || typeof raw !== 'object') continue;
      const uid = typeof raw.uid === 'string' ? raw.uid.slice(0, 96) : '';
      const nid = Number(raw.nid);
      const type = typeof raw.type === 'string' ? raw.type.slice(0, 32) : '';
      if (!uid || !Number.isSafeInteger(nid) || nid < 1 || !type || !raw.d || typeof raw.d !== 'object' || Array.isArray(raw.d)) continue;
      w.builds.set(uid, { ...raw, uid, owner: typeof raw.owner === 'string' ? raw.owner.slice(0, 64) : '', nid, type, d: raw.d,
        tier: building.normalizeTier(raw.tier) });
    }

    for (const raw of Array.isArray(saved.deployables) ? saved.deployables : []) {
      if (!raw || typeof raw !== 'object') continue;
      const uid = typeof raw.uid === 'string' ? raw.uid.slice(0, 96) : '';
      const nid = Number(raw.nid);
      const type = typeof raw.type === 'string' && DEPLOY_TYPES.includes(raw.type) ? raw.type : '';
      if (!uid || !Number.isSafeInteger(nid) || nid < 1 || !type) continue;
      let data = {};
      if (raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)) data = JSON.parse(JSON.stringify(raw.data));
      const rec = { ...raw, uid, owner: typeof raw.owner === 'string' ? raw.owner.slice(0, 64) : '', nid, type, data };
      delete rec.lastSetBy; delete rec.lastSetSeq;
      if (isDoorType(type)) {
        data.open = !!data.open;
        const lock = restoreLock(data.lock);
        if (lock) data.lock = lock; else delete data.lock;
        delete rec.state; rec.lastTick = now;
      } else if (type === 'ladder') {
        delete rec.state; rec.lastTick = now;
      } else if (type === 'furnace') {
        rec.state = normalizeFurnaceState(raw.state);
        rec.lastTick = now; rec.lastSetBy = null; rec.lastSetSeq = 0;
      } else if (isChestType(type)) {
        // Chests store their fixed-size item grid in state.items. The same
        // normalizer the live room uses validates a restored grid.
        rec.state = normalizeChestState(type, raw.state);
        delete rec.lastTick; delete rec.lastSetBy; delete rec.lastSetSeq;
      } else if (type === CUPBOARD_TYPE) {
        // Authorization is a separate server-owned list of stable player ids.
        const authorized = [];
        if (Array.isArray(raw.authorized)) for (const id of raw.authorized) {
          if (typeof id === 'string' && id && id.length <= 64 && !authorized.includes(id)) authorized.push(id);
        }
        rec.authorized = authorized;
        rec.data = {
          hostNid: Number.isSafeInteger(Number(data.hostNid)) ? Number(data.hostNid) : null,
          x: clampNum(data.x, -10000, 10000, 0), z: clampNum(data.z, -10000, 10000, 0),
          base: clampNum(data.base, -1000, 5000, 0), yaw: clampNum(data.yaw, -1e6, 1e6, 0),
          supportType: typeof data.supportType === 'string' ? cleanText(data.supportType, 32, '') : '',
        };
        delete rec.state; delete rec.lastTick;
      } else if (type === SLEEPING_BAG_TYPE) {
        const name = cleanText(typeof data.name === 'string' ? data.name : '', SLEEPING_BAG_NAME_MAX, SLEEPING_BAG_DEFAULT_NAME);
        const cooldownUntil = Number.isFinite(Number(data.cooldownUntil)) && Number(data.cooldownUntil) > 0 ? Number(data.cooldownUntil) : 0;
        rec.data = {
          hostNid: Number.isSafeInteger(Number(data.hostNid)) ? Number(data.hostNid) : null,
          x: clampNum(data.x, -10000, 10000, 0), z: clampNum(data.z, -10000, 10000, 0),
          base: clampNum(data.base, -1000, 5000, 0), yaw: clampNum(data.yaw, -1e6, 1e6, 0),
          supportType: typeof data.supportType === 'string' ? cleanText(data.supportType, 32, '') : '',
          name: name || SLEEPING_BAG_DEFAULT_NAME, cooldownUntil,
        };
        delete rec.state; delete rec.lastTick;
      } else {
        delete rec.state; delete rec.lastTick;
      }
      w.deployables.set(uid, rec);
    }

    for (const raw of Array.isArray(saved.drops) ? saved.drops : []) {
      const rec = this.restoreDrop(raw);
      if (rec) w.drops.set(rec.uid, rec);
    }

    for (const raw of Array.isArray(saved.arrows) ? saved.arrows : []) {
      if (!raw || typeof raw !== 'object') continue;
      const uid = typeof raw.uid === 'string' ? raw.uid.slice(0, 96) : '';
      const dropUid = typeof raw.dropUid === 'string' ? raw.dropUid.slice(0, 96) : '';
      const owner = typeof raw.owner === 'string' ? raw.owner.slice(0, 64) : '';
      if (!uid || !dropUid || !owner) continue;
      const dir = unitVec3(vec3(raw.dir, [0, 0, -1]), [0, 0, -1]);
      const a = {
        ...raw, uid, dropUid, owner, tip: vec3(raw.tip), vel: vec3(raw.vel), dir,
        age: clampNum(raw.age, 0, ARROW_MAX_AGE, 0),
        updatedAt: now, launchedAt: Number.isFinite(Number(raw.launchedAt)) ? Number(raw.launchedAt) : now, lastSim: now,
      };
      delete a._worldStick;
      w.arrows.set(uid, a);
    }

    for (const raw of Array.isArray(saved.backpacks) ? saved.backpacks : []) {
      if (!raw || typeof raw !== 'object') continue;
      const uid = typeof raw.uid === 'string' ? raw.uid.slice(0, 96) : '';
      if (!uid) continue;
      const createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : now;
      const expiresAt = Number.isFinite(Number(raw.expiresAt)) ? Number(raw.expiresAt) : createdAt + BACKPACK_LIFETIME_MS;
      w.backpacks.set(uid, {
        ...raw, uid, owner: typeof raw.owner === 'string' ? raw.owner.slice(0, 64) : '',
        ownerName: cleanText(raw.ownerName, 18, 'Wanderer'),
        x: clampNum(raw.x, -10000, 10000, 0), y: clampNum(raw.y, -1000, 5000, 0), z: clampNum(raw.z, -10000, 10000, 0),
        yaw: clampNum(raw.yaw, -1e6, 1e6, 0), items: sanitizeInventory(raw.items), createdAt, expiresAt,
      });
    }

    const chatRaw = saved.chat && typeof saved.chat === 'object' ? saved.chat : {};
    const rawLog = Array.isArray(chatRaw.log) ? chatRaw.log : (Array.isArray(saved.chatLog) ? saved.chatLog : []);
    this.chatLog = [];
    let maxId = 0;
    for (const raw of rawLog) {
      if (!raw || typeof raw !== 'object') continue;
      const text = cleanText(raw.text, CHAT_MAX_LENGTH, '');
      if (!text) continue;
      const id = Math.max(0, Math.floor(clampNum(raw.id, 0, 1e12, 0)));
      maxId = Math.max(maxId, id);
      this.chatLog.push({ ...raw, id, from: typeof raw.from === 'string' ? raw.from.slice(0, 64) : '', name: cleanText(raw.name, 18, 'Player'),
        color: typeof raw.color === 'string' ? raw.color.slice(0, 32) : '#aaa', text, at: Number.isFinite(Number(raw.at)) ? Number(raw.at) : now });
    }
    if (this.chatLog.length > CHAT_HISTORY_LIMIT) this.chatLog.splice(0, this.chatLog.length - CHAT_HISTORY_LIMIT);
    this.chatSeq = Math.max(maxId, Math.floor(clampNum(chatRaw.seq, 0, 1e12, 0)), Math.floor(clampNum(saved.chatSeq, 0, 1e12, 0)));
    this.backpackSeq = Math.max(0, Math.floor(clampNum(saved.backpackSeq, 0, 1e12, 0)));

    // Durable bot facts only (identity, loadout, authored route, waypoint and
    // public pose/health). Recreate them before profiles so profile ids cannot
    // collide with a restored bot's stable id.
    this.agents.restoreState(saved.agents);
    // Slice B ledgers rebuild their live projection from the real builds,
    // deployables and bot inventories restored above; saved claims are dead.
    this.agents.constructions.restoreState(saved.agents && saved.agents.constructions);

    const seenIds = new Set();
    for (const raw of Array.isArray(saved.profiles) ? saved.profiles : []) {
      if (!raw || typeof raw !== 'object') continue;
      const token = sanitizePlayerToken(raw.token);
      if (!token || this.profiles.has(token)) continue;
      const rp = raw.player && typeof raw.player === 'object' && !Array.isArray(raw.player) ? raw.player : {};
      const id = typeof rp.id === 'string' && /^[A-Za-z0-9_-]{4,40}$/.test(rp.id) ? rp.id : '';
      if (!id || seenIds.has(id) || this.world.players.has(id)) continue;
      let health = Math.round(clampNum(rp.health, 0, 100, 100) * 10) / 10;
      const alive = rp.alive !== false && health > 0;
      if (!alive) health = 0;
      const rawName = typeof rp.name === 'string' ? rp.name : '';
      const name = cleanText(rawName, 18, 'Wanderer');
      const color = PLAYER_COLORS_SET.has(rp.color) ? rp.color : PLAYER_COLORS[0];
      const player = {
        ...rp, id, name, color,
        x: clampNum(rp.x, -10000, 10000, 0), y: clampNum(rp.y, -1000, 5000, 0), z: clampNum(rp.z, -10000, 10000, 0),
        yaw: clampNum(rp.yaw, -1e6, 1e6, 0), headYaw: clampNum(rp.headYaw, -1e6, 1e6, 0), pitch: clampNum(rp.pitch, -1.6, 1.6, 0),
        ready: rp.ready === true, health, hunger: clampNum(rp.hunger, 0, 100, 100), water: clampNum(rp.water, 0, 100, 100), alive,
        diedAt: alive ? null : (Number.isFinite(Number(rp.diedAt)) ? Number(rp.diedAt) : null),
        tool: typeof rp.tool === 'string' ? rp.tool.slice(0, 24) : '',
        torchLit: false,
      };
      const extra = {};
      for (const [key, value] of Object.entries(raw)) if (!PROFILE_STATE_KEYS.has(key)) extra[key] = value;
      let inventory = null;
      if (Array.isArray(raw.inventory)) inventory = sanitizeInventory(raw.inventory, GIVE_MAX_STACK);
      const rawGuns = raw.guns && typeof raw.guns === 'object' && !Array.isArray(raw.guns) ? raw.guns : null;
      const gm = rawGuns && rawGuns.magazines && typeof rawGuns.magazines === 'object' ? rawGuns.magazines : {};
      const guns = rawGuns ? { ...rawGuns, magazines: {
        rifle: Math.floor(clampNum(gm.rifle, 0, GUN_SPECS.rifle.magazine, GUN_SPECS.rifle.magazine)),
        uzi: Math.floor(clampNum(gm.uzi, 0, GUN_SPECS.uzi.magazine, GUN_SPECS.uzi.magazine)),
      } } : null;
      const bow = raw.bow && typeof raw.bow === 'object' && !Array.isArray(raw.bow) ? { ...raw.bow, chambered: raw.bow.chambered ? 1 : 0 } : null;
      const equipment = sanitizeEquipment(raw.equipment);
      player.equipment = { ...equipment };
      this.profiles.set(token, { _extra: extra, token, player, inventory, selected: Math.max(0, Math.min(5, Math.floor(clampNum(raw.selected, 0, 5, 0)))),
        guns, bow, equipment, operator: raw.operator === true, operatorExplicit: raw.operatorExplicit === true,
        lastSeenAt: Number.isFinite(Number(raw.lastSeenAt)) ? Number(raw.lastSeenAt) : 0 });
      seenIds.add(id);
    }
    // One-time legacy starter reset. Saves from before this release lack the
    // current starter-kit revision: every saved profile (online and offline) is
    // reset to the shared starter inventory with Rock selected. The revision
    // marker is persisted so later restarts never wipe inventories again.
    const savedRevision = Number.isFinite(Number(saved.starterKitRevision)) ? Math.floor(Number(saved.starterKitRevision)) : 0;
    if (savedRevision < STARTER_KIT_REVISION) {
      for (const pr of this.profiles.values()) {
        pr.inventory = starterInventory();
        pr.selected = 0;
        pr.guns = null; pr.bow = null;
      }
      this.starterKitRevision = STARTER_KIT_REVISION;
    } else {
      this.starterKitRevision = savedRevision;
    }
    return true;
  }

  restoreDrop(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const uid = typeof raw.uid === 'string' ? raw.uid.slice(0, 96) : '';
    const id = typeof raw.id === 'string' && /^[a-z0-9_]+$/.test(raw.id) ? raw.id : '';
    if (!uid || !id) return null;
    const rec = {
      ...raw, uid, owner: typeof raw.owner === 'string' ? raw.owner.slice(0, 64) : '', id,
      count: Math.floor(clampNum(raw.count, 1, 1e6, 1)), pos: vec3(raw.pos), quat: vec4(raw.quat),
      sleeping: !!raw.sleeping, stuck: !!raw.stuck, arrow: !!raw.arrow,
    };
    if (rec.arrow) {
      if (Array.isArray(raw.supportPoint)) rec.supportPoint = vec3(raw.supportPoint); else delete rec.supportPoint;
      if (['collider', 'floor', 'terrain'].includes(raw.supportKind)) rec.supportKind = raw.supportKind; else delete rec.supportKind;
    } else { delete rec.supportPoint; delete rec.supportKind; }
    if (typeof raw.stuckTo === 'string' && raw.stuckTo) rec.stuckTo = raw.stuckTo.slice(0, 64); else delete rec.stuckTo;
    if (Array.isArray(raw.embedPos)) rec.embedPos = vec3(raw.embedPos); else delete rec.embedPos;
    if (Array.isArray(raw.embedQuat)) rec.embedQuat = vec4(raw.embedQuat); else delete rec.embedQuat;
    if (raw.detached) rec.detached = true; else delete rec.detached;
    if (raw.playerHit) rec.playerHit = true; else delete rec.playerHit;
    if (rec.id === 'c4' && raw.c4Live === true) rec.c4Live = true; else delete rec.c4Live;
    return rec;
  }
}

module.exports = { Room };
