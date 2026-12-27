'use strict';
// Persistent world state: versioned JSON document, forward-only migrations,
// tolerant room-level loading (see Room.restoreState) and atomic file writes.
//
// The state file is derived data owned by the server, never static map data:
// deleting it starts a fresh dynamic world. Missing files are a normal fresh
// start; a corrupt file is logged and treated as empty; a file written by a
// newer schema is never overwritten (the server runs in memory only).
const fs = require('fs');
const path = require('path');
const { ROOT } = require('./config');
const { starterInventory, STARTER_KIT_REVISION } = require('../shared/game-rules');

const STATE_FORMAT = 'dust-state';
const STATE_VERSION = 3;
const DEFAULT_STATE_FILE = path.join(ROOT, '.dust', 'state.json');
const DEFAULT_AUTOSAVE_MS = 15000;
// Bot work continuously marks the world dirty (deposits, crafts, moves). A
// 500 ms trailing save plus pretty-printed 1.5+ MB state serialization +
// fsync every ~0.5-1 s was a steady synchronous stall even with 8 bots.
// Debounce urgent saves to 2.5 s (still far below the 15 s autosave, and
// shutdown/Ctrl+C always flushes); callers/tests can override debounceMs.
const DEFAULT_DEBOUNCE_MS = 2500;

function isPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function clampInt(v, lo, hi, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.floor(n))) : fallback;
}

// DUST_STATE_FILE (or its alias DUST_STATE_PATH) selects the snapshot file.
// Relative paths are resolved from the process working directory. The default
// lives in an ignored local folder inside the project, never next to tracked
// game data and never reachable through the static file server (dot-folder).
function resolveStatePath(env = process.env) {
  const chosen = env.DUST_STATE_FILE || env.DUST_STATE_PATH;
  if (typeof chosen === 'string' && chosen.trim()) return path.resolve(chosen.trim());
  return DEFAULT_STATE_FILE;
}

function isStateDisabled(env = process.env) {
  return ['1', 'true', 'yes', 'on'].includes(String(env.DUST_STATE_DISABLED || '').trim().toLowerCase());
}

// Migration table: MIGRATIONS[n] upgrades a version-n document to n+1. Every
// step receives a deep clone and must return the new document (never mutate a
// caller's object). Unknown fields are carried through by spreading. When a
// future release adds a dynamic collection or changes a record shape, bump
// STATE_VERSION and add the next step here; older files then gain safe
// defaults through that step and Room.restoreState's field defaults.
const MIGRATIONS = {
  // Version 0 = a pre-versioning / bare document. It is normalised into the
  // first versioned envelope while keeping every unknown top-level field.
  0: (state) => ({
    ...state,
    format: STATE_FORMAT,
    version: 1,
    rooms: isPlainObject(state.rooms) ? state.rooms : {},
  }),
  // Version 1 -> 2 adds durable server-owned bots under each room's `agents`.
  // Old rooms simply have no bots; every existing record is carried through.
  1: (state) => {
    const rooms = {};
    for (const [name, room] of Object.entries(isPlainObject(state.rooms) ? state.rooms : {})) {
      if (isPlainObject(room) && room.agents === undefined) {
        rooms[name] = { ...room, agents: { nextBotSeq: 1, bots: [] } };
      } else rooms[name] = room;
    }
    return { ...state, version: 2, rooms };
  },
  // Version 2 -> 3: one-time legacy starter-kit reset for this release. Every
  // saved player profile (online and offline) is cleared to exactly one Rock +
  // one Torch with the Rock slot selected; guns/bow state is cleared too. The
  // per-room `starterKitRevision` marker records that the reset happened so
  // later restarts (already at version 3) never wipe inventories again.
  2: (state) => {
    const rooms = {};
    for (const [name, room] of Object.entries(isPlainObject(state.rooms) ? state.rooms : {})) {
      if (!isPlainObject(room)) { rooms[name] = room; continue; }
      const profiles = (Array.isArray(room.profiles) ? room.profiles : []).map((pr) => {
        if (!isPlainObject(pr)) return pr;
        return { ...pr, inventory: starterInventory(), selected: 0, guns: null, bow: null };
      });
      rooms[name] = { ...room, profiles, starterKitRevision: STARTER_KIT_REVISION };
    }
    return { ...state, version: 3, rooms };
  },
};

// Returns { ok, state, version, newer, reason }. `newer` means the file came
// from a future Dust version: the caller must not overwrite it.
function migrateState(raw) {
  if (!isPlainObject(raw)) return { ok: false, newer: false, state: null, reason: 'state is not an object' };
  if (raw.format !== undefined && raw.format !== STATE_FORMAT) {
    return { ok: false, newer: false, state: null, reason: 'unknown state format ' + String(raw.format).slice(0, 40) };
  }
  let state = clone(raw);
  let version = Number.isInteger(state.version) ? state.version : 0;
  if (version > STATE_VERSION) return { ok: false, newer: true, state: null, version, reason: 'newer state version' };
  if (version < 0) return { ok: false, newer: false, state: null, reason: 'invalid state version' };
  while (version < STATE_VERSION) {
    const step = MIGRATIONS[version];
    if (typeof step !== 'function') return { ok: false, newer: false, state: null, reason: 'no migration from version ' + version };
    const next = step(state);
    if (!isPlainObject(next)) return { ok: false, newer: false, state: null, reason: 'migration ' + version + ' returned no state' };
    const nextVersion = Number.isInteger(next.version) ? next.version : version + 1;
    if (nextVersion <= version) return { ok: false, newer: false, state: null, reason: 'migration ' + version + ' did not advance version' };
    state = next; version = nextVersion;
  }
  state.format = STATE_FORMAT;
  if (!isPlainObject(state.rooms)) state.rooms = {};
  return { ok: true, newer: false, state, version };
}

let tmpSeq = 0;

// Write JSON through a same-directory temporary file, fsync it, then rename it
// over the destination. A crash can leave an unused *.tmp file but never a
// half-written state.json; there is deliberately no backup fallback, so
// deleting the state file really deletes the dynamic world.
function atomicWriteJson(file, value) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, '.' + path.basename(file) + '.' + process.pid + '.' + (++tmpSeq) + '.tmp');
  // Compact JSON: parsed by every reader (old and new); pretty-printing the
  // large world state cost significant main-thread time and disk bytes on
  // every save without changing data.
  const text = JSON.stringify(value) + '\n';
  let fd = null;
  try {
    fd = fs.openSync(tmp, 'w');
    fs.writeFileSync(fd, text, 'utf8');
    try { fs.fsyncSync(fd); } catch (e) { /* best effort on filesystems without fsync */ }
    fs.closeSync(fd); fd = null;
    fs.renameSync(tmp, file);
  } catch (err) {
    if (fd !== null) { try { fs.closeSync(fd); } catch (e) { /* ignore */ } }
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch (e) { /* ignore */ }
    throw err;
  }
}

class StatePersistence {
  constructor(options = {}) {
    const env = options.env || process.env;
    this.env = env;
    this.file = options.file ? path.resolve(options.file) : resolveStatePath(env);
    this.enabled = options.enabled !== undefined ? !!options.enabled : !isStateDisabled(env);
    const intervalRaw = options.autosaveMs !== undefined ? options.autosaveMs : env.DUST_SAVE_INTERVAL_MS;
    const debounceRaw = options.debounceMs !== undefined ? options.debounceMs : env.DUST_SAVE_DEBOUNCE_MS;
    this.autosaveMs = clampInt(intervalRaw, 50, 86400000, DEFAULT_AUTOSAVE_MS);
    this.debounceMs = clampInt(debounceRaw, 0, 60000, DEFAULT_DEBOUNCE_MS);
    this.log = options.log || console;
    this.now = typeof options.now === 'function' ? options.now : (() => Date.now());
    this.rooms = new Map(); // last known serialized room record per room name
    this.extra = {};        // unknown top-level fields, preserved verbatim
    this.dirty = false;
    this.readOnly = false;  // set for a state file written by a newer schema
    this.stopped = false;
    this.loadedFromDisk = false;
    this.loadError = null;
    this.lastSavedAt = null;
    this.lastError = null;
    this.timer = null;
    this.soonTimer = null;
    this.getActiveRooms = () => [];
    this._lastErrorLogAt = 0;
    this.load();
  }

  warn(msg) { try { this.log.warn(msg); } catch (e) { /* ignore */ } }

  reportError(what, err, throttled) {
    this.lastError = what + ': ' + (err && err.message ? err.message : String(err));
    const now = Date.now();
    if (throttled && now - this._lastErrorLogAt < 10000) return;
    this._lastErrorLogAt = now;
    try { this.log.error('[persistence] ' + this.lastError); } catch (e) { /* ignore */ }
  }

  // Read and migrate the state document. Never throws: a missing, unreadable
  // or malformed file simply leaves an empty store ready for fresh state.
  load() {
    this.rooms = new Map();
    this.extra = {};
    this.readOnly = false;
    this.dirty = false;
    this.loadError = null;
    this.loadedFromDisk = false;
    if (!this.enabled) return;
    let text;
    try { text = fs.readFileSync(this.file, 'utf8'); }
    catch (err) {
      if (!err || err.code !== 'ENOENT') { this.loadError = err && err.message ? err.message : String(err); this.warn('[persistence] cannot read ' + this.file + ': ' + this.loadError + ' — starting with fresh world state.'); }
      return;
    }
    let raw;
    try { raw = JSON.parse(text); }
    catch (err) {
      this.loadError = 'invalid JSON: ' + err.message;
      this.warn('[persistence] ' + this.file + ' is not valid JSON (' + err.message + ') — starting with fresh world state.');
      return;
    }
    const result = migrateState(raw);
    if (!result.ok) {
      this.loadError = result.reason || 'invalid state';
      if (result.newer) {
        // Refuse to downgrade/destroy a newer document: run from scratch in
        // memory only, without ever writing over the future state file.
        this.readOnly = true;
        try { this.log.error('[persistence] ' + this.file + ' uses state version ' + result.version + ' but this server supports version ' + STATE_VERSION + '. The file will not be overwritten.'); } catch (e) { /* ignore */ }
      } else this.warn('[persistence] ignoring ' + this.file + ' (' + this.loadError + ') — starting with fresh world state.');
      return;
    }
    const state = result.state;
    for (const [name, rec] of Object.entries(state.rooms)) {
      if (/^[A-Za-z0-9_-]{1,40}$/.test(name) && isPlainObject(rec)) this.rooms.set(name, rec);
    }
    const { format, version, rooms, savedAt, ...extra } = state;
    this.extra = extra;
    this.loadedFromDisk = true;
  }

  // Raw stored record for a room, used to hydrate a new Room on first join.
  getRoom(roomName) {
    const rec = this.rooms.get(roomName);
    return rec || null;
  }

  stashRoom(room) {
    if (!this.enabled || this.readOnly) return null;
    let data;
    try { data = room.exportState(); }
    catch (err) { this.reportError('serialize room ' + room.name, err, true); return null; }
    this.rooms.set(room.name, data);
    this.dirty = true;
    return data;
  }

  markDirty(urgent = false) {
    if (!this.enabled || this.readOnly || this.stopped) return;
    this.dirty = true;
    if (urgent) this.scheduleSoon();
  }

  scheduleSoon() {
    if (this.soonTimer || this.debounceMs == null) return;
    this.soonTimer = setTimeout(() => {
      this.soonTimer = null;
      if (this.dirty && !this.stopped) this.flush();
    }, this.debounceMs);
    if (this.soonTimer.unref) this.soonTimer.unref();
  }

  startAutosave() {
    if (!this.enabled || this.readOnly || this.timer || !(this.autosaveMs > 0)) return;
    this.timer = setInterval(() => { if (this.dirty && !this.stopped) this.flush(); }, this.autosaveMs);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    this.stopped = true;
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (this.soonTimer) { clearTimeout(this.soonTimer); this.soonTimer = null; }
  }

  // Synchronously snapshot every active room plus all stashed empty rooms and
  // atomically replace the state file. Returns true on success. Errors are
  // reported but never thrown into gameplay or shutdown paths.
  flush() {
    if (!this.enabled || this.readOnly || this.stopped) return false;
    const all = new Map(this.rooms);
    for (const room of this.getActiveRooms()) {
      if (!room || typeof room.exportState !== 'function') continue;
      try { all.set(room.name, room.exportState()); }
      catch (err) { this.reportError('serialize room ' + room.name, err, true); /* keep last stored copy */ }
    }
    const document = {
      ...this.extra,
      format: STATE_FORMAT,
      version: STATE_VERSION,
      savedAt: new Date(this.now()).toISOString(),
      rooms: Object.fromEntries(all),
    };
    try { atomicWriteJson(this.file, document); }
    catch (err) { this.reportError('write ' + this.file, err, true); return false; }
    this.rooms = all;
    this.dirty = false;
    this.lastSavedAt = new Date(this.now()).toISOString();
    this.lastError = null;
    return true;
  }
}

function createStatePersistence(options = {}) { return new StatePersistence(options); }

module.exports = {
  STATE_FORMAT, STATE_VERSION, DEFAULT_STATE_FILE, DEFAULT_AUTOSAVE_MS, DEFAULT_DEBOUNCE_MS,
  MIGRATIONS, resolveStatePath, isStateDisabled, migrateState, atomicWriteJson,
  StatePersistence, createStatePersistence,
};
