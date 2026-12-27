'use strict';
// Player chat commands. Commands are parsed only on the server from ordinary
// `chat:send` text; a slash command is never echoed as public chat. Only
// /spawnbot consumes a client-supplied ground target, and the room validates
// direction, reach, surface and final elevation before using its normal
// spawnBot path (real replicated actor, no transport Client).
const terrain = require('../shared/terrain-height');
const rules = require('../shared/game-rules');
const dayCycle = require('../shared/day-cycle');
const { ARROW_EYE_HEIGHT, CHAT_HISTORY_LIMIT, CHEST_GRIDS, BACKPACK_SLOTS, GIVE_MAX_STACK } = require('./config');
const { cleanText } = require('./util');
const { foundationPoly, polyEdges, edgeRect, addInventory, countInventory } = require('./agents/actions');
const { normalizeFurnaceState, cloneFurnaceState } = require('./furnace');
const baseBlueprints = require('./base-blueprints');
const construction = require('./agents/construction');

const DEFAULT_SPAWN_NAME = 'Scout';
const SPAWN_REACH = 120;
// /walkto may aim at far destinations (e.g. a base built across the island):
// the 120 m /spawnbot creation reach does not apply to walking a bot there.
const WALKTO_REACH = terrain.WORLD_SIZE;
const GROUND_TOLERANCE = 0.22;
const SYSTEM_NAME = 'Dust';
const SYSTEM_COLOR = '#8fd5ff';
// `/team_create` shares /spawnbot's ordinary starter kit, ground rules and
// 64-bot room ceiling. The line runs along the horizontal right vector
// (perpendicular to the aim direction), one bot every 1.4 m.
const MAX_BOTS = 64;
const DEFAULT_TEAM_SIZE = 4;
const DEFAULT_TEAM_NAME = 'Squad';
const TEAM_NAME_RE = /^[A-Za-z0-9_-]{1,24}$/;
const TEAM_LINE_SPACING = 1.4;
const TEAM_BOT_NAME_MAX = 18; // same display-name cap the agent runtime applies
// `/stopserver` sends its private reply first, then lets the real graceful
// shutdown start after this short delay so the chat frame is delivered.
const STOP_SERVER_REPLY_DELAY_MS = 250;
// Chat clock commands jump the shared day/night cycle to true noon/midnight.
// The cycle is 60 min: 45 min of light (timeOfDay 0..0.5, noon at 0.25) and
// 15 min of dark (0.5..1, midnight at 0.75), so /day and /night land in the
// middle of their half (see shared/day-cycle.js).
const DAY_COMMAND_TIME = dayCycle.NOON;
const NIGHT_COMMAND_TIME = dayCycle.MIDNIGHT;
const WORK_ORE_RADIUS = 18;
const WORK_HITS = 5;
const WORK_SPEED = 2.5;
const MAX_SCENE_ITEMS = 64;
// Build requests carry a wide provisioned world-truth window (the client sends
// the same radius). Bases can sit far from stone/metal/hemp; knowing the real
// nearby source rows up front lets crews plan short batched trips instead of
// spending their first quarter-hour wandering in search of materials.
const BUILD_SCENE_RADIUS = 180;
const BASEGEN_MAX_RELIEF = rules.FOUNDATION_MAX_RELIEF; // shared with authoritative foundation build checks
const BASEGEN_MAX_ENTRY_RISE = 0.54;  // one-step threshold (game step-over is 0.55)

function pointInPoly(x, z, poly) {
  if (!Array.isArray(poly) || poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (!Array.isArray(a) || !Array.isArray(b) || a.length < 2 || b.length < 2) continue;
    const xi = Number(a[0]), zi = Number(a[1]), xj = Number(b[0]), zj = Number(b[1]);
    if (![xi, zi, xj, zj].every(Number.isFinite)) continue;
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) inside = !inside;
  }
  return inside;
}

// Highest standing surface the server knows at x,z: exact shared terrain plus
// the top of any live structural piece whose footprint contains the point.
// Furniture/deployables are not walkable support surfaces.
function groundHeightAt(room, x, z) {
  let y = terrain.sampleTerrain(x, z);
  if (!room || !room.world || !room.world.builds) return y;
  for (const rec of room.world.builds.values()) {
    const d = rec && rec.d;
    if (!d || !Array.isArray(d.poly)) continue;
    const top = Number.isFinite(Number(d.top)) ? Number(d.top) : Number(d.maxY);
    if (Number.isFinite(top) && pointInPoly(x, z, d.poly)) y = Math.max(y, top);
  }
  return y;
}

function readTarget(raw) {
  let v = null;
  if (Array.isArray(raw) && raw.length >= 3) v = raw.slice(0, 3).map(Number);
  else if (raw && typeof raw === 'object' && !Array.isArray(raw)) v = [raw.x, raw.y, raw.z].map(Number);
  return v && v.every(Number.isFinite) ? { x: v[0], y: v[1], z: v[2] } : null;
}

function systemMessage(room, targetClient, text, log = false) {
  const rec = { id: ++room.chatSeq, from: 'server', name: SYSTEM_NAME, color: SYSTEM_COLOR, text, at: Date.now(), system: true };
  if (log) {
    room.chatLog.push(rec);
    if (room.chatLog.length > CHAT_HISTORY_LIMIT) room.chatLog.splice(0, room.chatLog.length - CHAT_HISTORY_LIMIT);
  }
  const msg = { t: 'chat', ...rec };
  if (targetClient) targetClient.send(msg);
  else room.broadcast(msg);
}

function validateGroundTarget(room, client, payload, usage) {
  const p = client.player;
  if (!p || p.alive === false || !(p.health > 0)) return { ok: false, message: 'You must be alive to use ' + usage + '.' };
  const target = readTarget(payload.target);
  if (!target) return { ok: false, message: 'Aim at the ground, then use ' + usage + '.' };
  const eye = [p.x, p.y + ARROW_EYE_HEIGHT, p.z];
  const dx = target.x - eye[0], dy = target.y - eye[1], dz = target.z - eye[2];
  const distance = Math.hypot(dx, dy, dz);
  if (!(distance > 1e-4)) return { ok: false, message: 'Aim at the ground in front of you.' };
  const reach = usage === '/walkto' ? WALKTO_REACH : SPAWN_REACH;
  if (distance > reach) return { ok: false, message: 'That spot is too far away (maximum ' + reach + ' m).' };
  // The camera ray is rebuilt from the room's authoritative owner pose. A
  // stale/spoofed target outside the current view cone is refused.
  const cp = Math.cos(p.pitch), sp = Math.sin(p.pitch), sy = Math.sin(p.headYaw), cy = Math.cos(p.headYaw);
  const look = [-sy * cp, sp, -cy * cp];
  const alignment = (dx * look[0] + dy * look[1] + dz * look[2]) / distance;
  if (alignment < 0.97) return { ok: false, message: 'Aim at the ground in front of you.' };
  const limit = terrain.WORLD_SIZE / 2 - 2;
  if (Math.abs(target.x) > limit || Math.abs(target.z) > limit) return { ok: false, message: 'Aim at the ground inside the island.' };
  const groundY = groundHeightAt(room, target.x, target.z);
  if (groundY <= 0) return { ok: false, message: usage === '/basegen' ? 'Cannot place a base underwater or on the shoreline.' : 'Cannot spawn a bot underwater.' };
  const onSurface = Math.abs(target.y - groundY) <= GROUND_TOLERANCE || (usage === '/walkto' && structuralSurfaceAt(room, target.x, target.z, target.y));
  if (!onSurface) return { ok: false, message: 'Aim at solid ground.' };
  return { ok: true, target, groundY };
}

// Any real walkable structure top at (x,z) within GROUND_TOLERANCE of y:
// foundation/floor tops (their descriptor polygons), stair treads and landing.
// Used only by /walkto's aimed target: the crosshair can be on a lower floor
// even though groundHeightAt reports the topmost slab at that column.
function structuralSurfaceAt(room, x, z, y) {
  if (!room || !room.world || !room.world.builds) return false;
  for (const rec of room.world.builds.values()) {
    const d = rec && rec.d; if (!d) continue;
    const t = rec.type || d.type;
    if (Array.isArray(d.poly) && Number.isFinite(Number(d.top)) && Math.abs(Number(d.top) - y) <= GROUND_TOLERANCE && pointInPoly(x, z, d.poly)) return true;
    if (t === 'stairs' || t === 'l_stairs' || t === 'u_stairs') {
      for (const tr of Array.isArray(d.treads) ? d.treads : []) {
        if (!tr || Math.abs(Number(tr.top) - y) > GROUND_TOLERANCE) continue;
        const cs = Math.cos(tr.yaw), sn = Math.sin(tr.yaw), dx = x - tr.x, dz = z - tr.z;
        const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
        if (Math.abs(lx) <= 0.6 + 1e-6 && Math.abs(lz) <= (Number(d.tread) || 1 / 6) / 2 + 0.02) return true;
      }
      const L = d.land;
      if (L && Math.abs(Number(L.top) - y) <= GROUND_TOLERANCE) {
        const cs = Math.cos(L.yaw), sn = Math.sin(L.yaw), dx = x - L.x, dz = z - L.z;
        const lx = dx * cs - dz * sn - (L.ox || 0), lz = dx * sn + dz * cs - (L.oz || 0);
        if (Math.abs(lx) <= L.hx + 1e-6 && Math.abs(lz) <= L.hz + 1e-6) return true;
      }
    }
  }
  return false;
}

function spawnBotCommand(room, client, args, payload) {
  const fail = (text) => { systemMessage(room, client, text); return { handled: true, command: 'spawnbot', ok: false, reason: text }; };
  const checked = validateGroundTarget(room, client, payload, '/spawnbot');
  if (!checked.ok) return fail(checked.message);
  if (room.agents.bots.size >= 64) return fail('Bot limit reached (64).');
  const { target, groundY } = checked;
  const p = client.player;
  const name = cleanText(typeof args === 'string' ? args.trim() : '', 18, DEFAULT_SPAWN_NAME);
  // Face the spawner: the model's forward axis is (-sin yaw, -cos yaw).
  const yaw = Math.atan2(-(p.x - target.x), -(p.z - target.z));
  const bot = room.spawnBot({
    name, teamId: 'blue', position: [target.x, groundY, target.z], yaw,
    // Ordinary bots get exactly the shared starter kit: one Rock and one Torch
    // (no free axe/pickaxe). /buildrequest builders bootstrap their own stone
    // tools from here.
    loadout: { tool: 'rock', items: rules.starterInventory() },
  });
  if (!bot) return fail('Bot limit reached (64).');
  { const spawned = room.agents.get(bot.id); if (spawned) spawned._extra.spawnedBy = client.id; }
  const text = 'Spawned ' + bot.name + ' (' + bot.id + ') on the ground at ' +
    target.x.toFixed(1) + ', ' + groundY.toFixed(1) + ', ' + target.z.toFixed(1) + ' with the ordinary starter kit: Rock + Torch (no free axe/pickaxe).';
  systemMessage(room, null, text, true);
  room.agents.record('command:spawnbot', { by: client.id, botId: bot.id, target: [target.x, groundY, target.z] });
  return { handled: true, command: 'spawnbot', ok: true, bot, message: text };
}

// Parses `/team_create [size] [name]`. A numeric-leading first token is the
// size (whole number only); otherwise the whole rest-of-line is the team name
// and the default size is used. The resulting team id follows /team's exact
// 1-24 character [A-Za-z0-9_-] rule, so `/team <botId> <teamId>` accepts it.
function parseTeamCreateArgs(rawArgs) {
  const tokens = String(rawArgs || '').trim().split(/\s+/).filter(Boolean);
  let size = DEFAULT_TEAM_SIZE, name = DEFAULT_TEAM_NAME;
  if (tokens.length) {
    if (/^[+-]?\d/.test(tokens[0])) {
      if (!/^\d+$/.test(tokens[0])) return { ok: false, reason: 'bad_size', token: tokens[0] };
      size = Number(tokens[0]);
      if (tokens.length > 1) name = tokens.slice(1).join(' ');
    } else {
      name = tokens.join(' ');
    }
  }
  if (!Number.isInteger(size) || size < 1 || size > MAX_BOTS) {
    return { ok: false, reason: 'bad_size', token: String(tokens[0] || '') };
  }
  if (!TEAM_NAME_RE.test(name)) return { ok: false, reason: 'bad_name', name };
  return { ok: true, size, teamId: name, defaultName: name === DEFAULT_TEAM_NAME };
}

// `<name> 1..N` bot display names. The runtime caps display names at 18 chars,
// so a long (17-24 char) team id keeps its full id as the replicated team and
// only the visible prefix is shortened; the unique numeric suffix always stays.
function teamBotName(teamId, index) {
  const suffix = ' ' + index;
  const base = String(teamId).slice(0, Math.max(1, TEAM_BOT_NAME_MAX - suffix.length));
  return (base + suffix).slice(0, TEAM_BOT_NAME_MAX);
}

// `/team_create [size] [name]` - spawn a whole team in one line on the ground
// where the player looks. The aimed point is validated exactly like /spawnbot
// (alive, look-ray alignment, 120 m reach, island bounds, dry ground, surface
// tolerance); the line is then laid out perpendicular to the view around that
// aimed centre. Every slot must be dry, valid ground inside the island and the
// room must have enough free bot slots BEFORE anything is spawned; any
// unexpected spawn failure rolls the already-created bots back, so a failed
// command never leaves a partial team behind.
function teamCreateCommand(room, client, args, payload = {}) {
  const fail = (text) => { systemMessage(room, client, text); return { handled: true, command: 'team_create', ok: false, reason: text }; };
  const usage = 'Usage: /team_create [size] [name] - spawn [size] bots (default ' + DEFAULT_TEAM_SIZE + ') in a line on the ground where you look, all on team [name] (default ' + DEFAULT_TEAM_NAME + '; 1-24 letters, digits, _ or -).';
  const parsed = parseTeamCreateArgs(args);
  if (!parsed.ok) {
    if (parsed.reason === 'bad_size') return fail('Bad team size "' + cleanText(parsed.token, 24, '') + '". Use a whole number from 1 to ' + MAX_BOTS + '. ' + usage);
    return fail('Bad team name "' + cleanText(parsed.name, 32, '') + '". Team names are 1-24 letters, digits, _ or - (no spaces). ' + usage);
  }
  const { size, teamId } = parsed;
  const free = MAX_BOTS - room.agents.bots.size;
  if (size > free) return fail('Not enough bot slots for a team of ' + size + ': only ' + free + ' of ' + MAX_BOTS + ' free. No bots were spawned.');
  const checked = validateGroundTarget(room, client, payload, '/team_create');
  if (!checked.ok) return fail(checked.message);
  const { target } = checked;
  const p = client.player;
  // Horizontal right vector for the authoritative head yaw (the same right
  // vector the client uses for aim offsets): a line along it is perpendicular
  // to the view direction, so the bots form a rank facing the player.
  const rightX = Math.cos(p.headYaw), rightZ = -Math.sin(p.headYaw);
  const limit = terrain.WORLD_SIZE / 2 - 2;
  const slots = [];
  for (let i = 0; i < size; i++) {
    const offset = (i - (size - 1) / 2) * TEAM_LINE_SPACING;
    const x = target.x + rightX * offset, z = target.z + rightZ * offset;
    if (!Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > limit || Math.abs(z) > limit) {
      return fail('Team slot ' + (i + 1) + ' of ' + size + ' falls outside the island. Aim at open ground with room for the whole line; no bots were spawned.');
    }
    const groundY = groundHeightAt(room, x, z);
    if (!(groundY > 0)) {
      return fail('Team slot ' + (i + 1) + ' of ' + size + ' is underwater or on the shoreline. Aim at dry open ground with room for the whole line; no bots were spawned.');
    }
    slots.push({ x, y: groundY, z });
  }
  const spawned = [], placed = [];
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    const name = teamBotName(teamId, i + 1);
    // Face the spawner, exactly like /spawnbot (model forward is (-sin yaw, -cos yaw)).
    const yaw = Math.atan2(-(p.x - slot.x), -(p.z - slot.z));
    let bot = null;
    try {
      bot = room.spawnBot({
        name, teamId, position: [slot.x, slot.y, slot.z], yaw,
        loadout: { tool: 'rock', items: rules.starterInventory() },
      });
    } catch (e) { bot = null; }
    if (!bot) {
      // No partial team on any unexpected spawn refusal: remove what this
      // command created (ordinary admin removal path, never drops/loot).
      for (const made of spawned) { try { room.removeBot(made.id, { cause: 'team_create_rollback' }); } catch (e) { /* best effort */ } }
      return fail('Could not spawn the whole team (bot limit reached or spawner refused a bot); no bots were added.');
    }
    const rec = room.agents.get(bot.id);
    if (rec) rec._extra.spawnedBy = client.id;
    spawned.push(bot);
    placed.push({ id: bot.id, name: bot.name, x: slot.x, y: slot.y, z: slot.z });
  }
  const listing = spawned.map((b) => b.name + ' (' + b.id + ')');
  const shown = listing.length > 8 ? listing.slice(0, 8).join(', ') + ', + ' + (listing.length - 8) + ' more' : listing.join(', ');
  const text = 'Created team "' + teamId + '" with ' + spawned.length + ' bot' + (spawned.length === 1 ? '' : 's') + ': ' + shown +
    '. They stand in a line through the ground at ' + target.x.toFixed(1) + ', ' + target.y.toFixed(1) + ', ' + target.z.toFixed(1) +
    ' (' + TEAM_LINE_SPACING + ' m apart, perpendicular to your view) with the ordinary starter kit: Rock + Torch.';
  systemMessage(room, null, text, true);
  room.agents.record('command:team_create', { by: client.id, teamId, size, bots: placed.map((s) => s.id), slots: placed.map((s) => [s.x, s.y, s.z]) });
  return { handled: true, command: 'team_create', ok: true, teamId, size, bots: spawned, botIds: placed.map((s) => s.id), slots: placed, message: text };
}

// `/work` is an explicit sandbox work-camp demo: the client supplies the
// already-rendered nearby deterministic ore/tree locations with its look-ray
// ground hit (there is no automatic server-wide procedural catalog yet). The
// room validates the target/look direction, registers bounded catalog rows,
// creates real authored foundation+chest fixture records (broadcast through
// the ordinary messages), then runs the same physical Phase 4 loop as a
// scripted caller. This provision is deliberately only for this chat command.
function workerCommand(room, client, args, payload) {
  const fail = (text) => { systemMessage(room, client, text); return { handled: true, command: 'work', ok: false, reason: text }; };
  const checked = validateGroundTarget(room, client, payload, '/work');
  if (!checked.ok) return fail(checked.message);
  if (room.agents.bots.size >= 64) return fail('Bot limit reached (64).');
  const { target, groundY } = checked;
  const view = room.worldView;
  if (!view) return fail('World view is unavailable.');
  const supplied = payload.scene && typeof payload.scene === 'object' ? payload.scene : {};
  const rawResources = Array.isArray(supplied.resources) ? supplied.resources.slice(0, MAX_SCENE_ITEMS) : [];
  const validResources = [];
  for (const raw of rawResources) {
    if (!raw || typeof raw !== 'object' || !rules.RESOURCE_TYPES[raw.type]) continue;
    const x = Number(raw.x), z = Number(raw.z);
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    const distance = Math.hypot(x - target.x, z - target.z);
    if (distance > WORK_ORE_RADIUS) continue;
    const info = view.addResource({ id: raw.id, type: raw.type, x, y: raw.y, z, radius: raw.radius, scale: raw.scale });
    if (info) validResources.push(info);
  }
  if (!validResources.length) return fail('No ore boulder within ' + WORK_ORE_RADIUS + ' m of that spot. Stand beside an ore node, aim at open ground next to it, then use /work.');
  // Trees are real rendered collider circles supplied by the same observing
  // client; only rows close to the prospective local arena are retained.
  const rawTrees = Array.isArray(supplied.trees) ? supplied.trees.slice(0, MAX_SCENE_ITEMS * 2) : [];
  const validTrees = [];
  for (const raw of rawTrees) {
    if (!raw || typeof raw !== 'object') continue;
    const x = Number(raw.x), z = Number(raw.z);
    if (!Number.isFinite(x) || !Number.isFinite(z) || Math.hypot(x - target.x, z - target.z) > 40) continue;
    const info = view.addTree(raw);
    if (info) validTrees.push(info);
  }
  let camp = room._workerCamp || null;
  if (room.agents.navigation) return fail('This room uses a legacy test arena. /work needs a fresh room for the shared work camp.');
  room.enableActivities();
  if (!camp) {
    const node = validResources.slice().sort((a, b) => Math.hypot(a.x - target.x, a.z - target.z) - Math.hypot(b.x - target.x, b.z - target.z))[0];
    if (Math.hypot(node.x - target.x, node.z - target.z) < node.radius + 0.8) return fail('Aim at open ground beside the ore boulder, not on top of it.');
    const pad = 10;
    const bounds = { minX: Math.floor(Math.min(target.x, node.x) - pad), maxX: Math.ceil(Math.max(target.x, node.x) + pad), minZ: Math.floor(Math.min(target.z, node.z) - pad), maxZ: Math.ceil(Math.max(target.z, node.z) + pad) };
    const obstacles = validResources.filter((r) => Math.hypot(r.x - target.x, r.z - target.z) <= WORK_ORE_RADIUS)
      .map((r) => ({ id: r.id, x: r.x, z: r.z, radius: r.radius }))
      .concat(validTrees.filter((t) => t.x >= bounds.minX - 2 && t.x <= bounds.maxX + 2 && t.z >= bounds.minZ - 2 && t.z <= bounds.maxZ + 2).map((t) => ({ id: 'tree-' + t.index, x: t.x, z: t.z, radius: t.radius })));
    // A paved yard is placed behind the spawn point, opposite the ore, with a
    // real chest on a sampled structural top. Ordinary build/deploy messages
    // let every connected real client render it.
    let yard = null;
    const ux = (target.x - node.x) / Math.hypot(target.x - node.x, target.z - node.z), uz = (target.z - node.z) / Math.hypot(target.x - node.x, target.z - node.z);
    for (const deg of [0, 60, -60, 120, -120, 180]) {
      const a = deg * Math.PI / 180, rx = ux * Math.cos(a) - uz * Math.sin(a), rz = ux * Math.sin(a) + uz * Math.cos(a);
      const x = target.x + rx * 2.15, z = target.z + rz * 2.15;
      const blocked = obstacles.some((o) => Math.hypot(x - o.x, z - o.z) < o.radius + 1.72);
      if (!blocked && x > bounds.minX + 2 && x < bounds.maxX - 2 && z > bounds.minZ + 2 && z < bounds.maxZ - 2) { yard = { x, z, ground: terrain.sampleTerrain(x, z) }; break; }
    }
    if (!yard) return fail('No clear ground for a work yard beside that ore. Try another side of the boulder.');
    const seq = room._workerCampSeq = (room._workerCampSeq || 0) + 1;
    const owner = 'worker-camp-' + seq, top = yard.ground + 0.3, bottom = yard.ground - 0.6, poly = foundationPoly('foundation_sq', yard.x, yard.z, 0);
    const build = { uid: owner + ':b1', owner, nid: 1, type: 'foundation_sq', d: { type: 'foundation_sq', x: yard.x, z: yard.z, cx: yard.x, cz: yard.z, yaw: 0, poly, top, bottom, minY: bottom, maxY: top } };
    room.world.builds.set(build.uid, build); room.broadcast({ t: 'build:add', ...build });
    const slots = new Array(CHEST_GRIDS.chest.cols * CHEST_GRIDS.chest.rows).fill(null);
    const chest = { uid: owner + ':e1', owner, nid: 1, type: 'chest', data: { hostNid: 1, x: yard.x, z: yard.z, base: top, yaw: 0, supportType: 'foundation_sq' }, state: { items: slots }, updatedAt: Date.now() };
    room.world.deployables.set(chest.uid, chest); room.broadcast({ t: 'deploy:add', uid: chest.uid, owner, nid: 1, type: 'chest', data: chest.data, state: { items: slots.map((s) => s && { ...s }) } });
    camp = room._workerCamp = { bounds, owner, buildUid: build.uid, chestUid: chest.uid, yard: { x: yard.x, z: yard.z, top }, resourceIds: new Set(validResources.map((r) => r.id)) };
    room.agents.record('command:workcamp', { by: client.id, owner, bounds, chestUid: chest.uid, yard: camp.yard });
  } else {
    if (!room.agents.activities.enabled) return fail('Shared activities are not active for this work camp. Use a fresh room for /work.');
    const b = camp.bounds;
    if (target.x < b.minX + 1 || target.x > b.maxX - 1 || target.z < b.minZ + 1 || target.z > b.maxZ - 1) return fail('A work camp already exists elsewhere in this room. Restart into a fresh room to test another location.');
  }
  const inUse = new Set();
  for (const id of room.agents.worker.lastByBot.keys()) {
    const t = room.botTask(id);
    if (!t || (t.status !== 'running' && t.status !== 'interrupted')) continue;
    for (const s of t.steps) if (s.type === 'gather' && s.resourceId) inUse.add(s.resourceId);
  }
  const candidates = validResources.filter((r) => camp.resourceIds.has(r.id) && (r.x >= camp.bounds.minX && r.x <= camp.bounds.maxX && r.z >= camp.bounds.minZ && r.z <= camp.bounds.maxZ)).map((r) => ({ ...view.resourceState(r.id), info: r }));
  const available = candidates.filter((r) => r && r.alive && !inUse.has(r.id)).sort((a, b) => Math.hypot(a.x - target.x, a.z - target.z) - Math.hypot(b.x - target.x, b.z - target.z));
  if (!available.length) return fail(inUse.size ? 'Every nearby ore node is already assigned to a working bot. Wait for one to finish.' : 'No live ore node remains in this work camp. Pick a fresh ore field/room.');
  const node = available[0];
  if (Math.hypot(node.x - target.x, node.z - target.z) < node.radius + 0.8) return fail('Aim at open ground beside the ore boulder, not on top of it.');
  if ([...room.world.players.values()].some((q) => q.alive !== false && Math.abs(Number(q.y) - groundY) < 2 && Math.hypot(Number(q.x) - target.x, Number(q.z) - target.z) < 0.8)) {
    return fail('Someone is already standing on that spot. Aim at another open patch beside the ore.');
  }
  const primary = Object.keys(rules.RESOURCE_TYPES[node.type].rewards)[0];
  const name = cleanText(typeof args === 'string' ? args.trim() : '', 18, 'Miner');
  const yaw = Math.atan2(-(node.x - target.x), -(node.z - target.z));
  // Ordinary starter bot (Rock + Torch): /work uses the rock it already has
  // (50% yield, slower ore swings) instead of a free pickaxe.
  const bot = room.spawnBot({ name, teamId: 'blue', position: [target.x, groundY, target.z], yaw, loadout: { tool: 'rock', items: rules.starterInventory() } });
  if (!bot) return fail('Bot limit reached (64).');
  const steps = [
    { type: 'equip', tool: 'rock', label: 'Take rock' },
    { type: 'gather', resourceId: node.id, hits: WORK_HITS, label: 'Mine ' + node.id },
    { type: 'goto', point: [target.x, 0, target.z], label: 'Return to yard' },
    { type: 'deposit', containerUid: camp.chestUid, itemId: primary, label: 'Store ' + primary },
  ];
  const started = room.botRunScript(bot.id, { name: node.type + ' work loop', speed: WORK_SPEED, steps });
  if (!started.ok) { room.removeBot(bot.id); return fail('Could not start the worker: ' + (started.reason || 'unknown_error') + '.'); }
  const message = 'Started ' + bot.name + ' (' + bot.id + '): ' + WORK_HITS + ' rock hits on ' + node.type + ' node ' + node.id + ' (ordinary starter kit Rock + Torch; rock yields 50%). Built a yard chest for the deposit at ' + camp.yard.x.toFixed(1) + ', ' + camp.yard.top.toFixed(1) + ', ' + camp.yard.z.toFixed(1) + '.';
  systemMessage(room, null, message, true);
  room.agents.record('command:work', { by: client.id, botId: bot.id, nodeId: node.id, chestUid: camp.chestUid, itemId: primary });
  return { handled: true, command: 'work', ok: true, bot, run: started, nodeId: node.id, itemId: primary, chestUid: camp.chestUid, message };
}

function spawnNodeCommand(room, client, args, payload) {
  const fail = (text) => { systemMessage(room, client, text); return { handled: true, command: 'spawnnode', ok: false, reason: text }; };
  const checked = validateGroundTarget(room, client, payload, '/spawnnode');
  if (!checked.ok) return fail(checked.message);
  const aliases = { stone: 'stone', metal: 'metal', sulfur: 'sulfur', hq: 'high_quality_metal', high_quality: 'high_quality_metal', high_quality_metal: 'high_quality_metal' };
  const type = aliases[String(args || 'stone').toLowerCase().trim()];
  if (!type) return fail('Unknown node type "' + cleanText(args, 32, '') + '". Use stone, metal, sulfur or high_quality_metal.');
  const { target, groundY } = checked, w = room.world;
  let seq = room._spawnResourceSeq || 50000, id;
  do { id = type + '-' + (++seq); } while (w.resources.has(id));
  room._spawnResourceSeq = seq;
  const rec = { health: rules.RESOURCE_NODE_HITS, hitsTaken: 0, alive: true, type, spawned: true, x: target.x, y: groundY, z: target.z, scale: 1, by: client.id };
  w.resources.set(id, rec);
  room.broadcast({ t: 'resource:spawn', id, type, x: rec.x, y: rec.y, z: rec.z, scale: rec.scale, by: client.id });
  const text = 'Spawned ' + type + ' node ' + id + ' on the ground at ' + target.x.toFixed(1) + ', ' + groundY.toFixed(1) + ', ' + target.z.toFixed(1) + '.';
  systemMessage(room, client, text); room.changed(true);
  room.agents.record('command:spawnnode', { by: client.id, id, type, target: [rec.x, rec.y, rec.z] });
  return { handled: true, command: 'spawnnode', ok: true, id, type, record: rec, message: text };
}

function spawnTreeCommand(room, client, args, payload) {
  const fail = (text) => { systemMessage(room, client, text); return { handled: true, command: 'spawntree', ok: false, reason: text }; };
  const checked = validateGroundTarget(room, client, payload, '/spawntree');
  if (!checked.ok) return fail(checked.message);
  const species = { pine: 0, birch: 1, maple: 2, spruce: 3 };
  const type = String(args || 'pine').toLowerCase().trim(), sp = species[type];
  if (sp === undefined) return fail('Unknown tree type "' + cleanText(args, 32, '') + '". Use pine, birch, maple or spruce.');
  const { target, groundY } = checked, w = room.world;
  let i = Math.max(30000, room._spawnTreeSeq || 30000);
  do { i++; } while (w.trees.has(i));
  room._spawnTreeSeq = i;
  const scale = [5.0, 4.25, 4.75, 5.25][sp]; // species design span × world TREE_SCALE
  const rec = { health: 20, state: 'alive', spawned: true, sp, x: target.x, y: groundY - 1.0, z: target.z, scale, yaw: Math.random() * Math.PI * 2, by: client.id };
  w.trees.set(i, rec);
  room.broadcast({ t: 'tree:spawn', i, sp, type, x: rec.x, y: rec.y, z: rec.z, scale, yaw: rec.yaw, by: client.id });
  const text = 'Spawned ' + type + ' tree #' + i + ' on the ground at ' + target.x.toFixed(1) + ', ' + groundY.toFixed(1) + ', ' + target.z.toFixed(1) + '.';
  systemMessage(room, client, text); room.changed(true);
  room.agents.record('command:spawntree', { by: client.id, i, sp, target: [rec.x, rec.y, rec.z] });
  return { handled: true, command: 'spawntree', ok: true, i, sp, type, record: rec, message: text };
}

function spawnHempCommand(room, client, args, payload) {
  const fail = (text) => { systemMessage(room, client, text); return { handled: true, command: 'spawnhemp', ok: false, reason: text }; };
  const checked = validateGroundTarget(room, client, payload, '/spawnhemp');
  if (!checked.ok) return fail(checked.message);
  const { target, groundY } = checked, w = room.world;
  let n = Math.max(100000, room._nextHempSpawnId || 100000), id;
  do { n++; id = 'hemp-' + n; } while (w.hemp.has(id));
  room._nextHempSpawnId = n;
  const rec = { alive: true, spawned: true, x: target.x, y: groundY - 0.025, z: target.z, scale: 1, yaw: Math.random() * Math.PI * 2, variant: Math.floor(Math.random() * 3), by: client.id };
  w.hemp.set(id, rec);
  room.broadcast({ t: 'hemp:spawn', id, x: rec.x, y: rec.y, z: rec.z, scale: rec.scale, yaw: rec.yaw, variant: rec.variant, by: client.id });
  const text = 'Spawned hemp ' + id + ' on the ground at ' + target.x.toFixed(1) + ', ' + groundY.toFixed(1) + ', ' + target.z.toFixed(1) + '.';
  systemMessage(room, client, text); room.changed(true);
  room.agents.record('command:spawnhemp', { by: client.id, id, target: [rec.x, rec.y, rec.z] });
  return { handled: true, command: 'spawnhemp', ok: true, id, record: rec, message: text };
}

function kickBotsCommand(room, client) {
  const ids = [...room.agents.bots.keys()];
  for (const id of ids) room.removeBot(id);
  const text = ids.length ? 'Kicked ' + ids.length + ' bot' + (ids.length === 1 ? '' : 's') + ' from the server.' : 'There are no bots on the server.';
  systemMessage(room, client, text);
  room.agents.record('command:kickbots', { by: client.id, count: ids.length, ids });
  return { handled: true, command: 'kickbots', ok: true, count: ids.length, ids, message: text };
}

// `/day` and `/night` set the room's authoritative shared clock. `/day` lands
// on true noon (0.25, the middle of the 45-minute light half) and `/night` on
// true midnight (0.75, the middle of the 15-minute dark half). The normal clock
// tick resumes from the new time, every client receives the immediate `clock`
// update (sun/moon, sky, lights and viewmodel darkness follow it), and the
// chosen time is included in persistence like any other clock change.
function timeCommand(room, client, command) {
  const daytime = command === 'day';
  const timeOfDay = daytime ? DAY_COMMAND_TIME : NIGHT_COMMAND_TIME;
  room.world.timeOfDay = timeOfDay;
  room.broadcast({ t: 'clock', timeOfDay });
  const message = daytime
    ? 'Time set to day (noon). Daytime lasts 45 minutes.'
    : 'Time set to night (midnight). Nighttime lasts 15 minutes.';
  systemMessage(room, client, message);
  room.agents.record('command:' + command, { by: client.id, timeOfDay });
  room.changed(true);
  return { handled: true, command, ok: true, timeOfDay, message };
}

// `/give [item] [amount]`: case-insensitive item ids and display names resolve
// through one compact key (`high_quality_metal`, `High Quality Metal`,
// `high quality metal` all mean the same item). Amount defaults to one and is
// an exact positive safe integer; there is deliberately no MAX_STACK cap.
function compactGiveItemName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}
const GIVE_ITEM_QUERIES = (() => {
  const map = new Map();
  for (const [id, def] of Object.entries(rules.ITEMS)) {
    const idKey = compactGiveItemName(id);
    const nameKey = compactGiveItemName(def.name);
    if (idKey && !map.has(idKey)) map.set(idKey, id);
    if (nameKey && !map.has(nameKey)) map.set(nameKey, id);
  }
  return map;
})();
function resolveGiveItem(query) { return GIVE_ITEM_QUERIES.get(compactGiveItemName(query)) || null; }
function parseGiveArgs(args) {
  const tokens = String(args || '').trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return { ok: false, reason: 'Usage: /give [item] [amount] (amount defaults to 1).' };
  // A display name can contain spaces. Prefer the longest leading word
  // sequence that resolves to a real item, leaving the amount token(s) over.
  let itemId = null, used = 0;
  for (let k = tokens.length; k >= 1; k--) {
    const id = resolveGiveItem(tokens.slice(0, k).join(' '));
    if (id) { itemId = id; used = k; break; }
  }
  if (!itemId) return { ok: false, reason: 'Unknown item "' + cleanText(tokens.join(' '), 48, '') + '". Try an item id such as cloth, wood, rifle or high_quality_metal.' };
  const rest = tokens.slice(used);
  if (rest.length > 1) return { ok: false, reason: 'Usage: /give ' + itemId + ' [amount]. Amount must be one whole number.' };
  if (!rest.length) return { ok: true, id: itemId, amount: 1 };
  if (!/^\+?\d+$/.test(rest[0])) return { ok: false, reason: 'Invalid amount "' + cleanText(rest[0], 32, '') + '". Use a whole number from 1 to ' + GIVE_MAX_STACK + '.' };
  const amount = Number(rest[0]);
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > GIVE_MAX_STACK) return { ok: false, reason: 'Invalid amount. Use a whole number from 1 to ' + GIVE_MAX_STACK + '.' };
  return { ok: true, id: itemId, amount };
}
function giveCommand(room, client, args) {
  const fail = (reason) => { systemMessage(room, client, reason); return { handled: true, command: 'give', ok: false, reason }; };
  const parsed = parseGiveArgs(args);
  if (!parsed.ok) return fail(parsed.reason);
  const p = client.player, pr = client.profile;
  if (!p || p.alive === false || !(p.health > 0)) return fail('You must be alive to use /give.');
  if (!pr || !Array.isArray(pr.inventory) || pr.inventory.length < BACKPACK_SLOTS) return fail('Your inventory is still loading. Try /give again in a moment.');
  const { id, amount } = parsed, slots = pr.inventory;
  // Add to an existing stack of the same item wherever it lives. Otherwise
  // prefer an empty hotbar slot, then the first empty upper inventory slot.
  let slot = -1;
  for (let i = 0; i < BACKPACK_SLOTS; i++) if (slots[i] && slots[i].id === id && slots[i].count > 0) { slot = i; break; }
  if (slot < 0) {
    const order = [];
    for (let i = 24; i < BACKPACK_SLOTS; i++) order.push(i);
    for (let i = 0; i < 24; i++) order.push(i);
    slot = order.find((i) => !slots[i]) ?? -1;
  }
  if (slot < 0) return fail('Your inventory is full. No empty slot is available for ' + rules.ITEMS[id].name + '.');
  const previous = slots[slot] && slots[slot].id === id ? slots[slot].count : 0;
  const total = previous + amount;
  if (!Number.isSafeInteger(total)) return fail('That stack is already too large to add ' + amount + '. Maximum stack size is ' + GIVE_MAX_STACK + '.');
  slots[slot] = { id, count: total };
  const name = rules.ITEMS[id].name;
  client.send({ t: 'inventory:grant', item: id, amount, slot, count: total, name });
  const message = 'Gave ' + amount + ' × ' + name + ' (' + id + '). Inventory slot ' + (slot + 1) + ' now holds ' + total + '.';
  systemMessage(room, client, message);
  room.agents.record('command:give', { by: client.id, item: id, amount, slot, count: total });
  room.changed(true);
  return { handled: true, command: 'give', ok: true, item: id, amount, slot, count: total, message };
}

// `/squad [squadId] <attack|hold|retreat>` applies real authoritative tactical
// orders through room.setSquadOrder to every registered fighter in that squad
// (all registered fighters when squadId is omitted).
function squadOrderCommand(room, client, args) {
  const fail = (text) => { systemMessage(room, client, text); return { handled: true, command: 'squad', ok: false, reason: text }; };
  const tactics = room.tactics;
  if (!tactics) return fail('Tactics are not enabled in this room.');
  const tokens = String(args || '').trim().split(/\s+/).filter(Boolean);
  let order = tokens.pop();
  if (!order || !['attack', 'hold', 'retreat'].includes(order.toLowerCase())) return fail('Usage: /squad [squadId] <attack|hold|retreat>');
  order = order.toLowerCase();
  const squadId = tokens.length ? tokens.shift() : null;
  if (tokens.length) return fail('Usage: /squad [squadId] <attack|hold|retreat>');
  const members = [...tactics.fighters.values()].filter((st) => !squadId || st.squadId === squadId);
  if (!members.length) return fail('No registered fighters' + (squadId ? ' in squad "' + squadId + '"' : '') + '.');
  let count = 0; for (const st of members) if (room.setSquadOrder(st.botId, order)) count++;
  const text = 'Squad order "' + order + '": ' + count + ' fighter(s)' + (squadId ? ' in squad ' + squadId : '') + '.';
  systemMessage(room, client, text);
  room.agents.record('command:squad', { by: client.id, order, squadId, count });
  return { handled: true, command: 'squad', ok: count > 0, order, squadId, count, message: text };
}

// `/formation <squadId> <line|column|wedge> [spacing]` sets the opt-in squad
// formation used by idle followers (TacticalRuntime.setFormation).
function squadFormationCommand(room, client, args) {
  const fail = (text) => { systemMessage(room, client, text); return { handled: true, command: 'formation', ok: false, reason: text }; };
  const tactics = room.tactics;
  if (!tactics) return fail('Tactics are not enabled in this room.');
  const tokens = String(args || '').trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2 || tokens.length > 3) return fail('Usage: /formation <squadId> <line|column|wedge> [spacing]');
  const squadId = tokens[0], type = tokens[1].toLowerCase();
  const spacing = tokens[2] !== undefined ? Number(tokens[2]) : undefined;
  if (spacing !== undefined && !Number.isFinite(spacing)) return fail('Usage: /formation <squadId> <line|column|wedge> [spacing]');
  if (!tactics.setFormation(squadId, { type, spacing })) return fail('Unknown formation "' + type + '". Use line, column or wedge.');
  const text = 'Squad ' + squadId + ' formation: ' + type + (spacing !== undefined ? ' (spacing ' + spacing + ')' : '') + '.';
  systemMessage(room, client, text);
  room.agents.record('command:formation', { by: client.id, squadId, type, spacing: spacing === undefined ? null : spacing });
  return { handled: true, command: 'formation', ok: true, squadId, type, spacing: spacing === undefined ? null : spacing, message: text };
}

// `/role <botId> <leader|follower|flanker>` assigns a fighter role through
// TacticalRuntime.assignRole (new leader demotes the previous leader).
function squadRoleCommand(room, client, args) {
  const fail = (text) => { systemMessage(room, client, text); return { handled: true, command: 'role', ok: false, reason: text }; };
  const tactics = room.tactics;
  if (!tactics) return fail('Tactics are not enabled in this room.');
  const tokens = String(args || '').trim().split(/\s+/).filter(Boolean);
  if (tokens.length !== 2) return fail('Usage: /role <botId> <leader|follower|flanker>');
  const botId = tokens[0], role = tokens[1].toLowerCase();
  if (!tactics.assignRole(botId, role)) return fail('Unknown fighter or role. Use /role <botId> <leader|follower|flanker>.');
  const text = botId + ' is now ' + role + '.';
  systemMessage(room, client, text);
  room.agents.record('command:role', { by: client.id, botId, role });
  return { handled: true, command: 'role', ok: true, botId, role, message: text };
}

// ---- In-game showcase commands for the Phase 5/6 bot systems --------------
// `/tactics [rifle|bow|patrol]` and `/base [quick|raid]` are the playable
// entry points for the systems that probes normally exercise: they turn on
// the real TacticalRuntime / BaseManager in this room and spawn real bots,
// yard fixtures and bills where the player is looking. Both take the same
// validated look-ray ground target as /spawnbot and /work (the client adds
// payload.target for them in sendChat()).
const SHOWCASE_RANGE = 44;

function showcaseGround(x, z) { const y = terrain.sampleTerrain(x, z); return y > 0.2 ? y : null; }

// `/tactics [rifle|bow|patrol]` starts the Phase 6 tactical runtime in this
// room: a blue squad versus a red squad (rifle mode: leader + flanker vs
// leader + wing), a bow archer versus a red rifleman (bow), or a blue squad
// walking a looping 4-point patrol route (patrol). Fighters get real weapons
// and reserve ammo in their inventory so reload/out_of_ammo/flank/suppression
// behave exactly as in the tactical probes.
function tacticsDemoCommand(room, client, args, payload) {
  const fail = (text) => { systemMessage(room, client, text); return { handled: true, command: 'tactics', ok: false, reason: text }; };
  const checked = validateGroundTarget(room, client, payload, '/tactics');
  if (!checked.ok) return fail(checked.message);
  const mode = (String(args || '').trim().toLowerCase() || 'rifle');
  if (!['rifle', 'bow', 'patrol'].includes(mode)) return fail('Usage: /tactics [rifle|bow|patrol]');
  const target = checked.target, p = client.player;
  const dx = target.x - p.x, dz = target.z - p.z, dh = Math.hypot(dx, dz) || 1;
  if (dh > SHOWCASE_RANGE) return fail('Aim at the ground closer to you (within ' + SHOWCASE_RANGE + ' m) for the tactical demo.');
  const dirX = dx / dh, dirZ = dz / dh, perpX = -dirZ, perpZ = dirX;
  const at = (a, b) => ({ x: target.x + perpX * a + dirX * b, z: target.z + perpZ * a + dirZ * b });
  const RIFLE_ITEMS = [{ id: 'rifle', count: 1 }, { id: 'rifle_bullets', count: 64 }];
  const specs = [];
  const add = (pt, teamId, squadId, name, weapon, role, items, tuning = {}) => specs.push({ ...pt, teamId, squadId, name, weapon, role, items, ...tuning });
  // Showcase tuning: at point-blank range default-accuracy rifle bots hit
  // almost every shot and the fight is over in ~1 s. The demo teams stand
  // 12 m apart with demo HP 200 and a 10 degree aim error, which gives a
  // watchable ~30-40 s skirmish with suppressions, flinches, reloads and
  // retreats; bow stands 10 m apart with 6 degree error (~16 s) so the archer
  // gets several real arrows into the air before the fight resolves.
  if (mode === 'rifle') {
    add(at(2.6, -6), 'blue', 'blue', 'Rifle Leader', 'rifle', 'leader', RIFLE_ITEMS, { aimErrorDeg: 10, health: 200 });
    add(at(-2.6, -6), 'blue', 'blue', 'Flanker', 'rifle', 'flanker', RIFLE_ITEMS, { aimErrorDeg: 10, health: 200 });
    add(at(0, 6), 'red', 'red', 'Red Leader', 'rifle', 'leader', RIFLE_ITEMS, { aimErrorDeg: 10, health: 200 });
    add(at(2.2, 7), 'red', 'red', 'Red Wing', 'rifle', 'follower', RIFLE_ITEMS, { aimErrorDeg: 10, health: 200 });
  } else if (mode === 'bow') {
    add(at(-1.8, -5), 'blue', 'blue', 'Archer', 'bow', 'leader', [{ id: 'bow', count: 1 }, { id: 'arrow', count: 24 }], { aimErrorDeg: 6 });
    add(at(2.4, -5), 'blue', 'blue', 'Guard', 'rifle', 'follower', RIFLE_ITEMS, { aimErrorDeg: 6 });
    add(at(0, 5), 'red', 'red', 'Red Scout', 'rifle', 'leader', RIFLE_ITEMS, { aimErrorDeg: 6 });
  } else {
    add(at(2.4, 0), 'blue', 'blue', 'Patrol Leader', 'rifle', 'leader', RIFLE_ITEMS);
    add(at(-2.4, 0), 'blue', 'blue', 'Patrol Wing', 'rifle', 'follower', RIFLE_ITEMS);
  }
  if (room.agents.bots.size + specs.length > 64) return fail('Bot limit reached (64).');
  for (const s of specs) { const gy = showcaseGround(s.x, s.z); if (gy === null) return fail('Aim at open solid ground: the tactical demo needs dry land around that spot.'); s.y = gy; }
  if (room.agents.navigation) return fail('This room has a legacy test arena. Use a fresh room for the shared-navigation tactical demo.');
  room.enableActivities();
  const tactics = room.enableTactics({});
  const spawned = [];
  const faceDist = mode === 'bow' ? 5 : 6;
  for (const s of specs) {
    const fp = s.teamId === 'blue' ? { x: target.x + dirX * faceDist, z: target.z + dirZ * faceDist } : { x: target.x, z: target.z };
    const yaw = Math.atan2(-(fp.x - s.x), -(fp.z - s.z));
    const bot = room.spawnBot({ name: s.name, teamId: s.teamId, position: [s.x, s.y, s.z], yaw, loadout: { tool: s.weapon, items: s.items.map((it) => ({ ...it })) } });
    if (!bot) { for (const b of spawned) { room.tactics.fighters.delete(b.id); room.removeBot(b.id); } return fail('Could not spawn the tactical bots.'); }
    if (s.health) { const rec = room.agents.get(bot.id); if (rec && rec.player) rec.player.health = s.health; }
    const opts = { weapon: s.weapon, squadId: s.squadId, role: s.role };
    if (s.aimErrorDeg !== undefined) opts.aimErrorDeg = s.aimErrorDeg;
    const reg = room.registerFighter(bot.id, opts);
    if (!reg || !reg.ok) { room.tactics.fighters.delete(bot.id); room.removeBot(bot.id); for (const b of spawned) { room.tactics.fighters.delete(b.id); room.removeBot(b.id); } return fail('Could not register the ' + s.weapon + ' fighter.'); }
    spawned.push({ ...bot, weapon: s.weapon, role: s.role });
  }
  if (mode === 'patrol') tactics.setPatrol('blue', [at(-4, -4), at(4, -4), at(4, 4), at(-4, 4)], { loop: true });
  const labels = spawned.map((b) => b.name + ' (' + b.id + ', ' + b.weapon + (b.role === 'flanker' ? ', flanker' : '') + ')').join(', ');
  let message;
  if (mode === 'rifle') message = 'Tactical skirmish demo started: ' + labels + '. Teams are 12 m apart with demo HP 200 and 10 deg aim error, so the skirmish runs about 30-40 s instead of ending instantly; they still react, aim/fire, reload, flinch/suppress and retreat on their own. Follow up while it runs: /squad blue hold, /formation blue wedge 2 or /role <botId> flanker.';
  else if (mode === 'bow') message = 'Tactical archery demo started: ' + labels + ' (Blue Archer + Guard vs Red Scout), 10 m apart with 6 deg aim error (~16 s fight). The archer draws, looses real arrows from its 24-arrow quiver and nocks again; at 0 arrows it ends out_of_ammo.';
  else message = 'Tactical patrol demo started: ' + labels + ' walk a 4-point loop around this spot with real navigation. Add opponents with /tactics rifle; /squad blue hold stops the patrol.';
  systemMessage(room, null, message, true);
  room.agents.record('command:tactics', { by: client.id, mode, bots: spawned.map((b) => b.id) });
  return { handled: true, command: 'tactics', ok: true, mode, bots: spawned.map((b) => b.id), message };
}

// `/base [quick|raid]` starts the Phase 5 production demo: a real foundation
// yard with a stocked chest and furnace (broadcast through ordinary
// build:add / deploy:add messages), real worker bots, and a BaseManager plan.
// quick = build_plan x1 from 20 wood (about 5 s craft); raid = the two-stage
// gunpowder x5 -> rifle_ammo x1 chain ending in rifle_bullets x3 on the real
// furnace (several minutes of real time).
function baseDemoCommand(room, client, args, payload) {
  const fail = (text) => { systemMessage(room, client, text); return { handled: true, command: 'base', ok: false, reason: text }; };
  const checked = validateGroundTarget(room, client, payload, '/base');
  if (!checked.ok) return fail(checked.message);
  const mode = (String(args || '').trim().toLowerCase() || 'quick');
  if (!['quick', 'raid'].includes(mode)) return fail('Usage: /base [quick|raid]');
  const target = checked.target, p = client.player;
  const dx = target.x - p.x, dz = target.z - p.z, dh = Math.hypot(dx, dz) || 1;
  if (dh > SHOWCASE_RANGE) return fail('Aim at the ground closer to you (within ' + SHOWCASE_RANGE + ' m) for the base demo.');
  const dirX = dx / dh, dirZ = dz / dh, perpX = -dirZ, perpZ = dirX;
  const workerCount = mode === 'raid' ? 2 : 1;
  if (room.agents.bots.size + workerCount > 64) return fail('Bot limit reached (64).');
  const yardGround = terrain.sampleTerrain(target.x, target.z);
  if (!(yardGround > 0.2)) return fail('Aim at open solid ground: the base demo needs dry land.');
  const spots = [];
  for (let i = 0; i < workerCount; i++) {
    const a = i === 0 ? -1 : 1;
    const x = target.x - dirX * 2.6 + perpX * a * 1.0, z = target.z - dirZ * 2.6 + perpZ * a * 1.0;
    const y = showcaseGround(x, z); if (y === null) return fail('Not enough dry ground around that spot for the worker line. Aim at open land.');
    spots.push({ x, y, z });
  }
  if (room.agents.navigation) return fail('This room has a legacy test arena. Use a fresh room for the shared-navigation base demo.');
  room.enableActivities();
  const top = yardGround + 0.3, bottom = yardGround - 0.6;
  const seq = room._baseDemoSeq = (room._baseDemoSeq || 0) + 1;
  const owner = 'base-demo-' + seq, buildUid = owner + ':b1', chestUid = owner + ':e1', furnaceUid = owner + ':e2';
  const poly = foundationPoly('foundation_sq', target.x, target.z, 0);
  const build = { uid: buildUid, owner, nid: 1, type: 'foundation_sq', d: { type: 'foundation_sq', x: target.x, z: target.z, cx: target.x, cz: target.z, yaw: 0, poly, top, bottom, minY: bottom, maxY: top } };
  room.world.builds.set(buildUid, build); room.broadcast({ t: 'build:add', ...build });
  const slots = new Array(CHEST_GRIDS.chest.cols * CHEST_GRIDS.chest.rows).fill(null);
  const stacks = mode === 'quick' ? [['wood', 20]] : [['sulfur_ore', 100], ['wood', 400], ['metal', 10]];
  stacks.forEach(([id, count], i) => { slots[i] = { id, count }; });
  const chestData = { hostNid: 1, x: target.x - perpX * 0.8, z: target.z - perpZ * 0.8, base: top, yaw: 0, supportType: 'foundation_sq' };
  const chest = { uid: chestUid, owner, nid: 1, type: 'chest', data: chestData, state: { items: slots }, updatedAt: Date.now() };
  room.world.deployables.set(chestUid, chest);
  room.broadcast({ t: 'deploy:add', uid: chestUid, owner, nid: 1, type: 'chest', data: chestData, state: { items: slots.map((s) => s && { ...s }) } });
  const furnaceData = { hostNid: 1, x: target.x + perpX * 1.0, z: target.z + perpZ * 1.0, base: top, yaw: 0, supportType: 'foundation_sq' };
  const fstate = normalizeFurnaceState(null);
  const furnaceRec = { uid: furnaceUid, owner, nid: 2, type: 'furnace', data: furnaceData, state: fstate, lastTick: Date.now() };
  room.world.deployables.set(furnaceUid, furnaceRec);
  room.broadcast({ t: 'deploy:add', uid: furnaceUid, owner, nid: 2, type: 'furnace', data: furnaceData, state: cloneFurnaceState(fstate) });
  const bots = [];
  for (let i = 0; i < spots.length; i++) {
    const spot = spots[i];
    // SANDBOX FIXTURE ONLY: /base is a production showcase, not the
    // construction economy path, so its workers are explicitly granted metal
    // tools. Ordinary /spawnbot, /work and /buildrequest bots get only Rock +
    // Torch and must bootstrap Stone Axe + Stone Pickaxe themselves.
    const bot = room.spawnBot({ name: workerCount > 1 ? 'Base Worker ' + (i + 1) : 'Base Worker', teamId: 'blue', position: [spot.x, spot.y, spot.z], yaw: Math.atan2(-dirX, -dirZ), loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] } });
    if (!bot) return fail('Could not spawn the base worker bot.');
    bots.push(bot);
  }
  const planId = 'chat-base-' + seq;
  const bills = mode === 'quick'
    ? [{ id: 'plan-bill', recipeId: 'build_plan', count: 1, containerUid: chestUid }]
    : [{ id: 'gunpowder-bill', recipeId: 'gunpowder', count: 5, containerUid: chestUid },
       { id: 'ammo-bill', recipeId: 'rifle_ammo', count: 1, containerUid: chestUid, after: ['gunpowder-bill'] }];
  const plan = { id: planId, name: 'Chat base demo', priority: 20, speed: 4, workers: bots.map((b) => b.id), ttlMs: 120000, furnaceUid: mode === 'raid' ? furnaceUid : null, bills };
  const manager = room.createBaseManager(plan);
  const message = mode === 'quick'
    ? 'Base demo started (SANDBOX FIXTURE: its worker is granted free metal axe + pickaxe for this showcase; not the construction economy path - ordinary bots start with Rock + Torch): ' + bots.map((b) => b.name + ' (' + b.id + ')').join(', ') + ' with a stocked chest (' + chestUid + ') and a build_plan bill: watch the worker walk over, withdraw 20 wood, craft for 5 s and deposit build_plan 1 into the chest.'
    : 'Base raid demo started (SANDBOX FIXTURE: workers are granted free metal axe + pickaxe for this showcase; not the construction economy path): two workers (' + bots.map((b) => b.id).join(', ') + '), chest ' + chestUid + ' (sulfur_ore 100, wood 400, metal 10) and furnace ' + furnaceUid + '. Bills: gunpowder x5 (real smelt + charcoal burn, then 5 crafts) feeds the dependent rifle_ammo x1 bill -> rifle_bullets x3. Watch the furnace light, the workers walk and the chest change (takes a few minutes).';
  systemMessage(room, null, message, true);
  room.agents.record('command:base', { by: client.id, mode, managerId: manager.id, bots: bots.map((b) => b.id), chestUid, furnaceUid });
  return { handled: true, command: 'base', ok: true, mode, bots: bots.map((b) => b.id), chestUid, furnaceUid, managerId: manager.id, message };
}

// `/mission` is the playable Phase 7 entry point: a complete two-base raid
// showcase around the aimed point. Blue starts with an empty-handed two-bot
// squad and a real chest holding exactly a strike package (2 rifles, 24 rifle
// bullets, 2 C4). Red owns a real walled yard with two registered defenders
// and a loot chest. The MissionController checks the package against actual
// chest slots, then the bots really withdraw/equip, stage, travel, plant the
// C4, assault, loot, return and deposit. `/mission status` prints the live
// phase. Nothing is granted to Blue outside the chest.
const MISSION_RAID_LOOT = Object.freeze([{ itemId: 'high_quality_metal', count: 5 }, { itemId: 'metal', count: 20 }]);
const MISSION_RAID_PACKAGE = Object.freeze([{ itemId: 'rifle', count: 2 }, { itemId: 'rifle_bullets', count: 24 }, { itemId: 'c4', count: 2 }]);
const MISSION_PHASE_LINES = {
  equipping: 'strike package verified in the real blue chest; squad withdrawing and equipping it',
  scouting: 'target location is unknown; the equipped squad is scouting authored waypoints with real navigation',
  staging: 'equipped from the chest; falling in at the blue yard',
  travel: 'staged; moving up to the red wall',
  breach: 'at the wall; the breacher is planting the real C4 charges',
  assault: 'the wall is down; the squad is assaulting the red defenders',
  loot: 'defenders are down; looting the red chest',
  returning: 'loot in hand; returning to the blue yard',
  depositing: 'back home; depositing the loot into the blue chest',
  complete: 'mission complete - the loot is physically in the blue chest',
  failed: 'mission failed',
};

function missionStatusText(m) {
  const blueAlive = m.squad.filter((s) => s.alive).length;
  const redAlive = m.objective.defenders.filter((d) => d.alive).length;
  const redDown = m.objective.defenders.filter((d) => d.eliminated).length;
  return 'Mission "' + m.name + '" [' + m.id + ']: ' + m.status + ', phase ' + m.phase +
    '. Blue squad ' + blueAlive + '/' + m.squad.length + ' alive; red defenders neutralized ' + redDown + '/' + m.objective.defenders.length +
    ' (' + redAlive + ' alive now, auto-respawn included); wall ' + (m.objective.wallAlive ? 'standing' : 'destroyed') +
    (m.failureReason ? '; failure ' + m.failureReason : '') + '.';
}

function missionDemoCommand(room, client, args, payload) {
  const fail = (text) => { systemMessage(room, client, text); return { handled: true, command: 'mission', ok: false, reason: text }; };
  const mode = String(args || '').trim().toLowerCase();
  if (mode === 'status') {
    const list = room.listMissions();
    if (!list.length) {
      const message = 'No mission has been started in this room. Aim at open ground and use /mission.';
      systemMessage(room, client, message);
      return { handled: true, command: 'mission', ok: true, status: 'none', message };
    }
    const m = list[list.length - 1], message = missionStatusText(m);
    systemMessage(room, client, message);
    return { handled: true, command: 'mission', ok: true, status: m.status, phase: m.phase, missionId: m.id, message };
  }
  if (mode) return fail('Usage: /mission [status]');
  if (room.agents.missions && room.agents.missions.missions.size > 0) return fail('This room already has a mission. Use a fresh room (?room=name) for /mission.');
  if (room.agents.tactics && room.agents.tactics.fighters.size > 0) return fail('This room already has a tactical demo. Use a fresh room (?room=name) for /mission.');
  const checked = validateGroundTarget(room, client, payload, '/mission');
  if (!checked.ok) return fail(checked.message);
  if (room.agents.bots.size + 4 > 64) return fail('Bot limit reached (64).');
  const target = checked.target, p = client.player;
  const dx = target.x - p.x, dz = target.z - p.z, dh = Math.hypot(dx, dz) || 1;
  if (dh > SHOWCASE_RANGE) return fail('Aim at the ground closer to you (within ' + SHOWCASE_RANGE + ' m) for the mission demo.');
  const dirX = dx / dh, dirZ = dz / dh;
  // U runs from the blue base to the red base (perpendicular to the look
  // direction, so the player and both bases do not overlap). V = look direction.
  const ux = -dirZ, uz = dirX;
  const at = (a, b) => ({ x: target.x + ux * a + dirX * b, z: target.z + uz * a + dirZ * b });
  const B = at(-7, 0), R = at(7, 0), Fw = at(1.5, 0);
  const blueLeader = at(-9.5, -0.8), blueBreacher = at(-9.5, 0.8);
  const redGuard = at(8.9, -0.8), redWatch = at(8.9, 0.8);
  const blueChestPt = at(-7.2, 0.8), redChestPt = at(7.2, 0.8);
  // Staging stays inside the red wall's 3 m shadow as seen from the red yard,
  // so the defenders do not get line of sight around its edge before breach.
  const stagingLeader = at(-8.0, -1.7), stagingBreacher = at(-8.0, 1.7);
  const travelLeader = at(-3.4, -0.75), travelBreacher = at(-3.4, 0.75);
  const yaw = Math.atan2(ux, uz);
  const foundationChecks = [B, R, Fw];
  for (const pt of [target, blueLeader, blueBreacher, redGuard, redWatch, blueChestPt, redChestPt, stagingLeader, stagingBreacher, travelLeader, travelBreacher]) foundationChecks.push(pt);
  for (const pt of foundationChecks) if (showcaseGround(pt.x, pt.z) === null) return fail('Aim at open dry ground: the mission needs dry land for two bases and the approach between them.');
  for (const pt of [B, R, Fw]) for (const c of foundationPoly('foundation_sq', pt.x, pt.z, yaw)) if (showcaseGround(c[0], c[1]) === null) return fail('Not enough dry ground around that spot for the two bases. Aim at open land.');
  if (room.agents.navigation) return fail('This room has a legacy test arena. Use a fresh room (?room=name) for the shared-navigation mission demo.');
  room.enableActivities();
  const seq = room._missionDemoSeq = (room._missionDemoSeq || 0) + 1;
  const ownerBlue = 'mission-' + seq + '-blue', ownerRed = 'mission-' + seq + '-red';
  const buildUid = (owner, nid) => owner + ':b' + nid;
  const addBuild = (build) => { room.world.builds.set(build.uid, build); room.broadcast({ t: 'build:add', ...build }); };
  const foundation = (owner, nid, pt) => {
    const gy = showcaseGround(pt.x, pt.z), top = gy + 0.3, bottom = gy - 0.6;
    const poly = foundationPoly('foundation_sq', pt.x, pt.z, yaw);
    return { uid: buildUid(owner, nid), owner, nid, type: 'foundation_sq', d: { type: 'foundation_sq', x: pt.x, z: pt.z, cx: pt.x, cz: pt.z, yaw, poly, top, bottom, minY: bottom, maxY: top } };
  };
  const blueFoundation = foundation(ownerBlue, 1, B);
  const redFoundation = foundation(ownerRed, 1, R);
  const wallFoundation = foundation(ownerRed, 2, Fw);
  const fwEdges = polyEdges(wallFoundation.d.poly);
  let wallEdge = -1, bestEdge = Infinity;
  for (let i = 0; i < fwEdges.length; i++) { const d = Math.hypot(fwEdges[i].mid[0] - target.x, fwEdges[i].mid[1] - target.z); if (d < bestEdge) { bestEdge = d; wallEdge = i; } }
  if (wallEdge < 0 || bestEdge > 0.05) return fail('Could not place the red wall at the aim point. Try a fresh room.');
  const E = fwEdges[wallEdge];
  const wallBase = wallFoundation.d.top, wallTop = wallBase + 3;
  const wall = { uid: buildUid(ownerRed, 3), owner: ownerRed, nid: 3, type: 'wall', d: { type: 'wall', fid: 2, e: wallEdge, mid: E.mid.slice(), cx: E.mid[0], cz: E.mid[1], yaw: E.wallYaw, base: wallBase, top: wallTop, poly: edgeRect(E.mid, E.wallYaw), minY: wallBase, maxY: wallTop } };
  const addChest = (uid, owner, pt, base, stacks) => {
    const slots = new Array(CHEST_GRIDS.chest.cols * CHEST_GRIDS.chest.rows).fill(null);
    let slot = 0;
    for (const [id, count] of stacks) {
      let left = count, stack = Math.max(1, (rules.ITEMS[id] && rules.ITEMS[id].stack) || 1);
      while (left > 0) { const take = Math.min(left, stack); slots[slot++] = { id, count: take }; left -= take; }
    }
    const data = { hostNid: 1, x: pt.x, z: pt.z, base, yaw: 0, supportType: 'foundation_sq' };
    const rec = { uid, owner, nid: 1, type: 'chest', data, state: { items: slots }, updatedAt: Date.now() };
    room.world.deployables.set(uid, rec);
    room.broadcast({ t: 'deploy:add', uid, owner, nid: 1, type: 'chest', data, state: { items: slots.map((s) => s && { ...s }) } });
    return rec;
  };
  const blueChestUid = ownerBlue + ':e1', redChestUid = ownerRed + ':e1';
  for (const b of [blueFoundation, redFoundation, wallFoundation, wall]) addBuild(b);
  const blueChest = addChest(blueChestUid, ownerBlue, blueChestPt, blueFoundation.d.top, MISSION_RAID_PACKAGE.map((x) => [x.itemId, x.count]));
  const redChest = addChest(redChestUid, ownerRed, redChestPt, redFoundation.d.top, MISSION_RAID_LOOT.map((x) => [x.itemId, x.count]));
  const tactics = room.enableTactics({});
  const blueYaw = Math.atan2(-ux, -uz), redYaw = Math.atan2(ux, uz);
  const spawned = [];
  const spawnOne = (name, teamId, pt, facing, loadout) => {
    const gy = showcaseGround(pt.x, pt.z);
    const bot = room.spawnBot({ name, teamId, position: [pt.x, gy, pt.z], yaw: facing, loadout });
    if (bot) spawned.push(bot);
    return bot;
  };
  const bLeader = spawnOne('Raid Leader', 'blue', blueLeader, blueYaw, { tool: '', items: [] });
  const bBreacher = spawnOne('Raid Breacher', 'blue', blueBreacher, blueYaw, { tool: '', items: [] });
  const rGuard = spawnOne('Red Guard', 'red', redGuard, redYaw, { tool: 'rifle', items: [{ id: 'rifle', count: 1 }, { id: 'rifle_bullets', count: 64 }] });
  const rWatch = spawnOne('Red Watch', 'red', redWatch, redYaw, { tool: 'rifle', items: [{ id: 'rifle', count: 1 }, { id: 'rifle_bullets', count: 64 }] });
  const rollback = () => {
    for (const b of spawned) room.removeBot(b.id);
    for (const uid of [blueFoundation.uid, redFoundation.uid, wallFoundation.uid, wall.uid]) room.world.builds.delete(uid);
    for (const uid of [blueChestUid, redChestUid]) room.world.deployables.delete(uid);
  };
  if (!bLeader || !bBreacher || !rGuard || !rWatch) { rollback(); return fail('Could not spawn the mission bots.'); }
  const redSpecs = [[rGuard, 'leader'], [rWatch, 'follower']];
  for (const [bot, role] of redSpecs) {
    // Red defenders are the authored opposing force: physically armed from
    // their own loadout, registered in the real TacticalRuntime on squad red.
    const rec = room.agents.get(bot.id);
    rec.player.health = 90;
    const reg = room.registerFighter(bot.id, { weapon: 'rifle', squadId: 'red', role, aimErrorDeg: 16, reactionMs: 650, retreatHealth: 0 });
    if (!reg || !reg.ok) { rollback(); return fail('Could not register the red defenders.'); }
    room.setSquadOrder(bot.id, 'attack');
  }
  const planId = 'mission-base-' + seq;
  const packageMap = Object.fromEntries(MISSION_RAID_PACKAGE.map((x) => [x.itemId, x.count]));
  let manager;
  try {
    manager = room.createBaseManager({ id: planId, name: 'Blue raid base', priority: 20, workers: [], targets: [{ containerUid: blueChestUid, items: packageMap }], bills: [] });
  } catch (e) { rollback(); return fail('Could not create the raid BaseManager: ' + (e && e.message || e)); }
  const missionId = 'mission-' + seq;
  let mission;
  try {
    mission = room.createMission({
      id: missionId, name: 'Raid Red base', campaign: 'Raid enemy base', teamId: 'blue', squadId: 'blue', managerId: manager.id,
      strikePackage: MISSION_RAID_PACKAGE.map((x) => ({ ...x })), sourceChestUid: blueChestUid,
      squad: [
        { botId: bLeader.id, name: 'Raid Leader', role: 'leader', weapon: 'rifle', ammo: 12, charges: 0, aimErrorDeg: 3, reactionMs: 300, retreatHealth: 0, health: 150 },
        { botId: bBreacher.id, name: 'Raid Breacher', role: 'breacher', weapon: 'rifle', ammo: 12, charges: 2, aimErrorDeg: 3, reactionMs: 300, retreatHealth: 0, health: 150 },
      ],
      breacherId: bBreacher.id,
      stagingSlots: { [bLeader.id]: stagingLeader, [bBreacher.id]: stagingBreacher },
      travelSlots: { [bLeader.id]: travelLeader, [bBreacher.id]: travelBreacher },
      returnSlots: { [bLeader.id]: stagingLeader, [bBreacher.id]: stagingBreacher },
      objective: { wallUid: wall.uid, chestUid: redChestUid, defenderIds: [rGuard.id, rWatch.id], loot: MISSION_RAID_LOOT.map((x) => ({ ...x })) },
      moveSpeed: 3.4,
      onPhase: (info) => {
        const line = info.to === 'failed' ? 'mission failed (' + (info.reason || 'failed') + ')' : (MISSION_PHASE_LINES[info.to] || info.to);
        systemMessage(room, null, 'Mission "' + info.name + '" [' + info.missionId + ']: ' + info.from + ' -> ' + info.to + ' - ' + line + '.', true);
      },
    });
  } catch (e) { rollback(); return fail('Could not create the mission: ' + (e && e.message || e)); }
  const message = 'Mission "Raid Red base" started [' + mission.id + ']: blue squad ' + bLeader.name + ' (' + bLeader.id + '), ' + bBreacher.name + ' (' + bBreacher.id + ') starts empty-handed beside the blue chest (' + blueChestUid + '). Strike package in that real chest: rifle x2, rifle_bullets x24, c4 x2. Red Guard + Red Watch defend the walled red yard and its loot chest (' + redChestUid + ', high_quality_metal x5 + metal x20). The campaign will verify readiness, then equip, stage, travel, breach the wall, assault, loot, return and deposit. Use /mission status to follow it.';
  systemMessage(room, null, message, true);
  room.agents.record('command:mission', { by: client.id, missionId: mission.id, bots: [bLeader.id, bBreacher.id, rGuard.id, rWatch.id], blueChestUid, redChestUid, wallUid: wall.uid, managerId: manager.id });
  return { handled: true, command: 'mission', ok: true, missionId: mission.id, bots: [bLeader.id, bBreacher.id, rGuard.id, rWatch.id], blueBots: [bLeader.id, bBreacher.id], redBots: [rGuard.id, rWatch.id], blueChestUid, redChestUid, wallUid: wall.uid, managerId: manager.id, message };
}

// `/campaign [status]` is the complete Phase 7 autonomous arms race. In a
// fresh room it provisions two real bases, each with a real chest/furnace and
// four authored raw resource nodes/trees. Every worker starts with only an
// axe + pickaxe and both chests are empty (except for Red's non-ingredient
// loot). Two real BaseManagers must gather raw ore/wood, smelt metal/HQM/
// sulfur and craft a complete uzi + 9mm_bullets x4 strike package for each
// side. No jobs are written after the command. When Blue's package exists,
// its MissionController withdraws/equips it and launches the raid; Red's
// DefenceController withdraws/equips its own produced package, then Red goes
// back to a real BaseManager job. TacticalRuntime interrupts that job when
// Blue arrives and resumes it if the defender survives.
const CAMPAIGN_PACKAGE = Object.freeze([{ itemId: 'uzi', count: 1 }, { itemId: '9mm_bullets', count: 4 }]);
const CAMPAIGN_LOOT = Object.freeze([{ itemId: 'bandage', count: 3 }, { itemId: 'berries', count: 12 }]);

function campaignDemoCommand(room, client, args, payload) {
  const fail = (text) => { systemMessage(room, client, text); return { handled: true, command: 'campaign', ok: false, reason: text }; };
  const mode = String(args || '').trim().toLowerCase();
  const chestCount = (uid, id) => {
    const c = room.world.deployables.get(uid);
    return c && c.state && Array.isArray(c.state.items) ? c.state.items.reduce((n, s) => n + (s && s.id === id ? s.count : 0), 0) : 0;
  };
  if (mode === 'status') {
    const records = room._campaignDemoRecords || [];
    if (!records.length) { const message = 'No autonomous campaign has been started in this room. Use /campaign in a fresh room.'; systemMessage(room, client, message); return { handled: true, command: 'campaign', ok: true, status: 'none', message }; }
    const rec = records[records.length - 1];
    const m = room.getMission(rec.missionId), d = room.getDefense(rec.defenseId), bm = room.getBaseManager(rec.blueManagerId), rm = room.getBaseManager(rec.redManagerId);
    const bills = (snap) => snap && snap.bills ? snap.bills.map((b) => b.id + ' ' + b.status + (b.gap ? '(' + b.gap + ')' : '')).join(', ') : 'missing';
    const defender = d && d.defenders && d.defenders[0];
    const defense = d ? d.state + (defender ? '; defender ' + defender.name + ' tool ' + (defender.tool || 'none') + ', tactical ' + (defender.tacticalStatus || 'unregistered') + (defender.defending ? ' DEFENDING' : '') : '') : 'missing';
    const message = 'Campaign "' + rec.name + '" [' + rec.id + ']: Blue mission ' + (m ? m.status + '/' + m.phase : 'missing') +
      '; blue chest uzi ' + chestCount(rec.blueChestUid, 'uzi') + ', 9mm ' + chestCount(rec.blueChestUid, '9mm_bullets') +
      '; red chest uzi ' + chestCount(rec.redChestUid, 'uzi') + ', 9mm ' + chestCount(rec.redChestUid, '9mm_bullets') +
      '; Blue bills [' + bills(bm) + ']; Red bills [' + bills(rm) + ']; Red defense ' + defense +
      (m && m.failureReason ? '; mission failure ' + m.failureReason : '') + '.';
    systemMessage(room, client, message);
    return { handled: true, command: 'campaign', ok: true, status: m ? m.status : 'missing', phase: m ? m.phase : null, message };
  }
  if (mode) return fail('Usage: /campaign [status]');
  const occupied = room.agents.bots.size > 0 || room.agents.baseManagers.size > 0 || !!room.agents.navigation || room.world.builds.size > 0 || room.world.deployables.size > 0 ||
    (room.agents.tactics && room.agents.tactics.fighters.size > 0) || (room.agents.missions && (room.agents.missions.missions.size > 0 || room.agents.missions.defenses.size > 0));
  if (occupied) return fail('This room already has bots, buildings, production, a navigation arena or a campaign. Use a fresh room (?room=name) for /campaign.');
  if (room.agents.bots.size + 4 > 64) return fail('Bot limit reached (64).');
  const checked = validateGroundTarget(room, client, payload, '/campaign');
  if (!checked.ok) return fail(checked.message);
  const target = checked.target, p = client.player;
  const dx = target.x - p.x, dz = target.z - p.z, dh = Math.hypot(dx, dz) || 1;
  if (dh > SHOWCASE_RANGE) return fail('Aim at the ground closer to you (within ' + SHOWCASE_RANGE + ' m) for the campaign demo.');
  const dirX = dx / dh, dirZ = dz / dh, ux = -dirZ, uz = dirX;
  const at = (u, v) => ({ x: target.x + ux * u + dirX * v, z: target.z + uz * u + dirZ * v });
  const B = at(-10, 0), R = at(10, 0);
  // Red's chest/furnace are the exact point-reflection of Blue's around the
  // aim point (as are the four worker spawn spots), so the starting bases are
  // mirrored; only the later combat tuning differs for a watchable raid.
  const blueChestPt = at(-10, 0.8), blueFurnacePt = at(-10, -0.9), redChestPt = at(10, -0.8), redFurnacePt = at(10, 0.9);
  const spots = {
    blueRaider: at(-10.9, -2.4), blueHelper: at(-9.1, -2.4), redDefender: at(10.9, 2.4), redHelper: at(9.1, 2.4),
    staging: at(-8.0, -2.4), travel: at(7.4, -0.4), return: at(-8.0, -2.4),
  };
  const bases = [B, R, blueChestPt, blueFurnacePt, redChestPt, redFurnacePt], slotList = Object.values(spots);
  for (const pt of bases.concat(slotList)) if (showcaseGround(pt.x, pt.z) === null) return fail('Aim at open dry ground: /campaign needs dry land for two full bases, their workers and resource fields.');
  for (const base of [B, R]) for (const c of foundationPoly('foundation_sq', base.x, base.z, 0)) if (showcaseGround(c[0], c[1]) === null) return fail('Not enough dry ground around that spot for two campaign bases. Aim at open land.');
  const bounds = { minX: Math.floor(target.x - 22), maxX: Math.ceil(target.x + 22), minZ: Math.floor(target.z - 22), maxZ: Math.ceil(target.z + 22) };
  const used = [{ x: B.x, z: B.z, r: 2.3 }, { x: R.x, z: R.z, r: 2.3 }];
  for (const pt of slotList) used.push({ x: pt.x, z: pt.z, r: 0.7 });
  const placements = [];
  for (const side of [-1, 1]) {
    const team = side < 0 ? 'blue' : 'red', base = side < 0 ? B : R;
    const outward = Math.atan2(side * uz, side * ux);
    for (const [kind, pref] of [['metal', 0], ['sulfur', -0.8], ['high_quality_metal', 0.8], ['wood', 1.55]]) {
      let found = null;
      for (const spread of [0, 0.32, -0.32, 0.64, -0.64, 0.96, -0.96, 1.28, -1.28]) {
        for (const rad of [5.6, 6.6, 7.6, 8.6, 4.9]) {
          const ang = outward + pref + spread, x = base.x + Math.cos(ang) * rad, z = base.z + Math.sin(ang) * rad, r = kind === 'wood' ? 0.9 : 0.66;
          if (x <= bounds.minX + 1.5 || x >= bounds.maxX - 1.5 || z <= bounds.minZ + 1.5 || z >= bounds.maxZ - 1.5) continue;
          const ground = showcaseGround(x, z); if (ground === null) continue;
          if (used.some((u) => Math.hypot(x - u.x, z - u.z) < r + u.r + 0.95)) continue;
          found = { team, kind, type: kind === 'wood' ? 'tree' : kind, x, z, r, ground }; break;
        }
        if (found) break;
      }
      if (!found) return fail('Not enough dry open land around that spot for both campaign resource fields (three ore nodes and a tree per base). Try open ground in a fresh room.');
      used.push({ x: found.x, z: found.z, r: found.r });
      placements.push(found);
    }
  }
  if (room.agents.navigation) return fail('This room has a legacy test arena. Use a fresh room for the shared-navigation campaign demo.');
  room.enableActivities();
  const w = room.world, view = room.worldView, resourcesByTeam = { blue: {}, red: {} };
  for (const q of placements) {
    if (q.kind === 'wood') {
      let i = Math.max(30000, room._spawnTreeSeq || 30000);
      do { i++; } while (w.trees.has(i));
      room._spawnTreeSeq = i;
      const yaw = (i * 0.731) % (Math.PI * 2);
      const rec = { health: 20, state: 'alive', spawned: true, sp: 0, x: q.x, y: q.ground - 1.0, z: q.z, scale: 5.0, yaw, by: client.id };
      w.trees.set(i, rec);
      if (!view.addTree({ index: i, x: q.x, z: q.z, y: q.ground, radius: q.r, species: 0 })) return fail('Could not register a campaign tree.');
      room.broadcast({ t: 'tree:spawn', i, sp: 0, type: 'pine', x: rec.x, y: rec.y, z: rec.z, scale: rec.scale, yaw: rec.yaw, by: client.id });
      resourcesByTeam[q.team].wood = { treeIndex: i };
    } else {
      let seq = room._campaignResourceSeq || 50000, id;
      do { id = q.type + '-' + (++seq); } while (w.resources.has(id));
      room._campaignResourceSeq = seq;
      const rec = { health: rules.RESOURCE_NODE_HITS, hitsTaken: 0, alive: true, type: q.type, spawned: true, x: q.x, y: q.ground, z: q.z, scale: 1, by: client.id };
      w.resources.set(id, rec);
      if (!view.addResource({ id, type: q.type, x: q.x, y: q.ground, z: q.z, radius: q.r, scale: 1 })) return fail('Could not register a campaign resource node.');
      room.broadcast({ t: 'resource:spawn', id, type: q.type, x: q.x, y: q.ground, z: q.z, scale: 1, by: client.id });
      resourcesByTeam[q.team][q.type] = { resourceId: id };
    }
  }
  const seq = room._campaignSeq = (room._campaignSeq || 0) + 1;
  const ownerBlue = 'campaign-' + seq + '-blue', ownerRed = 'campaign-' + seq + '-red';
  const addFoundation = (owner, pt) => {
    const gy = showcaseGround(pt.x, pt.z), top = gy + 0.3, bottom = gy - 0.6, poly = foundationPoly('foundation_sq', pt.x, pt.z, 0);
    const build = { uid: owner + ':b1', owner, nid: 1, type: 'foundation_sq', d: { type: 'foundation_sq', x: pt.x, z: pt.z, cx: pt.x, cz: pt.z, yaw: 0, poly, top, bottom, minY: bottom, maxY: top } };
    w.builds.set(build.uid, build); room.broadcast({ t: 'build:add', ...build });
    return build;
  };
  const addChest = (uid, owner, pt, base, stacks = []) => {
    const slots = new Array(CHEST_GRIDS.chest.cols * CHEST_GRIDS.chest.rows).fill(null);
    let slot = 0;
    for (const [id, count] of stacks) {
      let left = count, stack = Math.max(1, (rules.ITEMS[id] && rules.ITEMS[id].stack) || 1);
      while (left > 0) { const take = Math.min(left, stack); slots[slot++] = { id, count: take }; left -= take; }
    }
    const data = { hostNid: 1, x: pt.x, z: pt.z, base, yaw: 0, supportType: 'foundation_sq' };
    const rec = { uid, owner, nid: 1, type: 'chest', data, state: { items: slots }, updatedAt: Date.now() };
    w.deployables.set(uid, rec); room.broadcast({ t: 'deploy:add', uid, owner, nid: 1, type: 'chest', data, state: { items: slots.map((s) => s && { ...s }) } });
    return rec;
  };
  const addFurnace = (uid, owner, pt, base) => {
    const data = { hostNid: 1, x: pt.x, z: pt.z, base, yaw: 0, supportType: 'foundation_sq' };
    const fstate = normalizeFurnaceState(null);
    const rec = { uid, owner, nid: 2, type: 'furnace', data, state: fstate, lastTick: Date.now() };
    w.deployables.set(uid, rec); room.broadcast({ t: 'deploy:add', uid, owner, nid: 2, type: 'furnace', data, state: cloneFurnaceState(fstate) });
    return rec;
  };
  const blueFoundation = addFoundation(ownerBlue, B), redFoundation = addFoundation(ownerRed, R);
  const blueChestUid = ownerBlue + ':e1', blueFurnaceUid = ownerBlue + ':e2', redChestUid = ownerRed + ':e1', redFurnaceUid = ownerRed + ':e2';
  addChest(blueChestUid, ownerBlue, blueChestPt, blueFoundation.d.top);
  addFurnace(blueFurnaceUid, ownerBlue, blueFurnacePt, blueFoundation.d.top);
  addChest(redChestUid, ownerRed, redChestPt, redFoundation.d.top, CAMPAIGN_LOOT.map((x) => [x.itemId, x.count]));
  addFurnace(redFurnaceUid, ownerRed, redFurnacePt, redFoundation.d.top);
  const blueYaw = Math.atan2(-ux, -uz), redYaw = Math.atan2(ux, uz);
  // SANDBOX FIXTURE ONLY: the arms-race campaign deliberately grants its four
  // showcase workers metal tools so its BaseManager economy stays unchanged; it
  // is not the construction economy path. Ordinary bots start with Rock + Torch.
  const kit = () => ({ tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] });
  const spawnWorker = (name, teamId, spot, facing) => room.spawnBot({ name, teamId, position: [spot.x, showcaseGround(spot.x, spot.z), spot.z], yaw: facing, loadout: kit() });
  const raider = spawnWorker('Blue Raider', 'blue', spots.blueRaider, blueYaw);
  // Helpers are neutral civilians so registered tactics only target the
  // armed opposing combatant; they still do all the same BaseManager work.
  const blueHelper = spawnWorker('Blue Quartermaster', 'neutral', spots.blueHelper, blueYaw);
  const redDefender = spawnWorker('Red Sentinel', 'red', spots.redDefender, redYaw);
  const redHelper = spawnWorker('Red Forgehand', 'neutral', spots.redHelper, redYaw);
  if (!raider || !blueHelper || !redDefender || !redHelper) return fail('Could not spawn the four campaign workers (bot limit or duplicate id).');
  const sourcesFor = (team) => {
    const r = resourcesByTeam[team];
    return [
      { resourceId: r.metal.resourceId, itemId: 'metal_ore' }, { resourceId: r.sulfur.resourceId, itemId: 'sulfur_ore' },
      { resourceId: r.high_quality_metal.resourceId, itemId: 'high_quality_metal_ore' }, { treeIndex: r.wood.treeIndex, itemId: 'wood' },
    ];
  };
  const packageStack = CAMPAIGN_PACKAGE.map((x) => ({ ...x }));
  let blueManager, redManager;
  try {
    blueManager = room.createBaseManager({ id: 'campaign-' + seq + '-blue-base', name: 'Blue autonomous base', priority: 20, speed: 4, workers: [raider.id, blueHelper.id], batchHits: 8, furnaceUid: blueFurnaceUid, ttlMs: 30000,
      sources: sourcesFor('blue'), bills: [{ id: 'blue-uzi-bill', recipeId: 'uzi', count: 1, containerUid: blueChestUid }, { id: 'blue-ammo-bill', recipeId: '9mm', count: 1, containerUid: blueChestUid }] });
    redManager = room.createBaseManager({ id: 'campaign-' + seq + '-red-base', name: 'Red autonomous base', priority: 20, speed: 4, workers: [redDefender.id, redHelper.id], batchHits: 8, furnaceUid: redFurnaceUid, ttlMs: 30000, maxAttempts: 1,
      sources: sourcesFor('red'), bills: [{ id: 'red-uzi-bill', recipeId: 'uzi', count: 1, containerUid: redChestUid }, { id: 'red-ammo-bill', recipeId: '9mm', count: 1, containerUid: redChestUid }] });
  } catch (e) { return fail('Could not create the campaign BaseManagers: ' + (e && e.message || e)); }
  const mission = room.createMission({
    id: 'campaign-' + seq + '-blue-raid', name: 'Raid Red base', campaign: 'Autonomous arms race', teamId: 'blue', squadId: 'blue', managerId: blueManager.id,
    strikePackage: packageStack, sourceChestUid: blueChestUid, moveSpeed: 5,
    squad: [{ botId: raider.id, name: 'Blue Raider', role: 'leader', weapon: 'uzi', ammo: 4, charges: 0, aimErrorDeg: 5, reactionMs: 300, retreatHealth: 0, health: 150 }],
    stagingSlots: { [raider.id]: spots.staging }, travelSlots: { [raider.id]: spots.travel }, returnSlots: { [raider.id]: spots.staging },
    objective: { chestUid: redChestUid, defenderIds: [redDefender.id], loot: CAMPAIGN_LOOT.map((x) => ({ ...x })) },
    onPhase: (info) => {
      const line = info.to === 'failed' ? 'raid failed (' + (info.reason || 'failed') + ')' : (info.to === 'travel' ? 'staged; the armed raider is moving into the red yard' : (MISSION_PHASE_LINES[info.to] || info.to));
      systemMessage(room, null, 'Campaign "Autonomous arms race" [' + info.missionId + ']: ' + info.from + ' -> ' + info.to + ' - ' + line + '.', true);
      // Defend order: the alert is issued only when the raid reaches the
      // assault phase. The armed worker is on hold while doing its job, then
      // switching to attack lets TacticalRuntime interrupt the job on sight.
      if (info.to === 'assault') defense.alert({ reason: 'raider_reached_yard' });
    },
  });
  const defense = room.createDefense({
    id: 'campaign-' + seq + '-red-defense', name: 'Red Sentinel defence', teamId: 'red', squadId: 'red', managerId: redManager.id,
    strikePackage: packageStack, sourceChestUid: redChestUid, order: 'hold', moveSpeed: 4,
    squad: [{ botId: redDefender.id, name: 'Red Sentinel', role: 'leader', weapon: 'uzi', ammo: 4, charges: 0, aimErrorDeg: 10, reactionMs: 400, retreatHealth: 0, health: 110 }],
    onArmed: () => {
      const added = redManager.addBill({ id: 'red-reserve-bill', recipeId: 'build_plan', count: 5, containerUid: redChestUid });
      systemMessage(room, null, 'Campaign "Autonomous arms race": Red Sentinel withdrew the Red-produced uzi + 4 9mm rounds from the real red chest, equipped it and is standing by on hold. ' + (added ? 'The Red BaseManager added a real build_plan x5 reserve bill and sent Red Sentinel back to work; a defend (attack) alert will interrupt that job when Blue reaches the yard.' : 'No reserve job could be added.'), true);
    },
  });
  const record = { id: 'campaign-' + seq, name: 'Autonomous arms race', blueManagerId: blueManager.id, redManagerId: redManager.id, missionId: mission.id, defenseId: defense.id,
    blueChestUid, redChestUid, blueFurnaceUid, redFurnaceUid, raiderId: raider.id, redDefenderId: redDefender.id, blueHelperId: blueHelper.id, redHelperId: redHelper.id, startedAt: Date.now() };
  (room._campaignDemoRecords = room._campaignDemoRecords || []).push(record);
  room.changed(true);
  const message = 'Autonomous arms race started [' + record.id + '] in a fresh-room SANDBOX FIXTURE: Blue Raider + Blue Quartermaster and Red Sentinel + Red Forgehand are each granted free metal axe + pickaxe for this showcase (not the construction economy path; ordinary bots start with Rock + Torch and must craft their own tools); both chests start empty of ingredients. Each base has a real furnace and its own metal/sulfur/high-quality ore nodes + tree. No jobs are written by hand: Blue and Red BaseManagers independently gather, smelt metal/HQM/sulfur and craft a full uzi + 9mm_bullets x4 package. Blue\'s MissionController launches the raid only when its real chest readiness passes; Red\'s DefenceController withdraws its own produced package, arms Red Sentinel on hold, then the Red BaseManager sends that same bot back to a real build_plan x5 job. When Blue reaches the yard a defend alert switches Red to attack: TacticalRuntime interrupts its worker job to fight and would resume it after the threat clears. Full normal-speed run takes roughly 16-17 minutes (~976 s simulated); watch the furnaces/bots or use /campaign status.';
  systemMessage(room, null, message, true);
  room.agents.record('command:campaign', { by: client.id, campaignId: record.id, missionId: mission.id, defenseId: defense.id, blueManagerId: blueManager.id, redManagerId: redManager.id,
    bots: [raider.id, blueHelper.id, redDefender.id, redHelper.id], blueChestUid, redChestUid, blueFurnaceUid, redFurnaceUid, resources: resourcesByTeam });
  return { handled: true, command: 'campaign', ok: true, campaignId: record.id, missionId: mission.id, defenseId: defense.id, blueManagerId: blueManager.id, redManagerId: redManager.id,
    bots: [raider.id, blueHelper.id, redDefender.id, redHelper.id], blueBots: [raider.id, blueHelper.id], redBots: [redDefender.id, redHelper.id], blueChestUid, redChestUid, blueFurnaceUid, redFurnaceUid, message };
}

// ---- /basegen: procedural base blueprints --------------------------------
function polygonDistance(x, z, poly) {
  let inside = pointInPoly(x, z, poly), best = inside ? 0 : Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], ex = b[0] - a[0], ez = b[1] - a[1], l2 = ex * ex + ez * ez || 1;
    let t = ((x - a[0]) * ex + (z - a[1]) * ez) / l2; t = Math.max(0, Math.min(1, t));
    best = Math.min(best, Math.hypot(x - a[0] - t * ex, z - a[1] - t * ez));
  }
  return best;
}
function convexPolygonsOverlap(A, B) {
  for (const poly of [A, B]) for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], nx = b[1] - a[1], nz = a[0] - b[0];
    let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
    for (const p of A) { const v = p[0] * nx + p[1] * nz; amin = Math.min(amin, v); amax = Math.max(amax, v); }
    for (const p of B) { const v = p[0] * nx + p[1] * nz; bmin = Math.min(bmin, v); bmax = Math.max(bmax, v); }
    if (amax <= bmin + 0.012 || bmax <= amin + 0.012) return false;
  }
  return true;
}
function siteObstacleCircles(room) {
  const out = [], w = room.world;
  const add = (label, rec, radius, pos) => {
    if (!rec || typeof rec !== 'object') return;
    const p = pos || [rec.x, rec.z];
    if (p && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1]))) out.push({ label, x: Number(p[0]), z: Number(p[1]), radius: Number(rec.radius) || radius });
  };
  for (const rec of w.trees.values()) if (rec.state !== 'gone' && rec.state !== 'dead' && !rec.gone) add('a tree', rec, 1.15);
  for (const rec of w.resources.values()) if (rec.alive !== false) add('an ore node', rec, 1.0);
  for (const rec of w.logs.values()) if (rec.alive !== false && !rec.gone) add('a log', rec, 0.65);
  for (const rec of w.hemp.values()) if (rec.alive !== false) add('a hemp plant', rec, 0.55);
  for (const rec of w.berries.values()) add('a berry bush', rec, 0.55);
  for (const rec of w.drops.values()) add('a dropped item', rec, 0.45, Array.isArray(rec.pos) ? rec.pos : null);
  for (const rec of w.deployables.values()) add('a deployable', rec.data || rec, baseBlueprints.FURNITURE_RADIUS[rec.type] || 0.5);
  for (const p of w.players.values()) if (p.alive !== false) add('a player or bot', { x: p.x, z: p.z }, 0.72);
  return out;
}

// Preflight the whole footprint against the real terrain and room before
// placing a single record. The target is the outside threshold of the main
// entrance; the base extends away from the player and faces its requester.
function planBlueprintSiteAtYaw(room, blueprint, target, yaw, sampler, extraObstacles = [], options = {}) {
  const placement = { x: target.x, z: target.z, yaw };
  let geo = baseBlueprints.worldGeometry(blueprint, placement);
  const limit = terrain.WORLD_SIZE / 2 - 4;
  let peak = -Infinity, low = Infinity;
  const foundationBottoms = {};
  for (const f of geo.foundations) {
    const xs = f.poly.map((p) => p[0]), zs = f.poly.map((p) => p[1]), minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
    if (minX < -limit || maxX > limit || minZ < -limit || maxZ > limit) return { ok: false, reason: 'The base would extend outside the island.' };
    const samples = f.poly.slice();
    for (let x = minX; x <= maxX + 1e-6; x += 0.4) for (let z = minZ; z <= maxZ + 1e-6; z += 0.4) {
      if (pointInPoly(x, z, f.poly) || polygonDistance(x, z, f.poly) < 0.03) samples.push([x, z]);
    }
    let localLow = Infinity;
    for (const [x, z] of samples) {
      const h = sampler(x, z);
      if (!Number.isFinite(h) || h <= 0.2) return { ok: false, reason: 'The foundations would be underwater or on the shoreline.' };
      if (h > peak) peak = h; if (h < low) low = h; if (h < localLow) localLow = h;
    }
    // Every foundation buries 0.6 m below the lowest ground under its OWN
    // footprint: a shared-level base on a hill gets a tall stone skirt on its
    // downhill cells, and a stepped base gets a separate skirt per level.
    foundationBottoms[f.partId] = localLow - 0.6;
  }
  if (!Number.isFinite(peak)) return { ok: false, reason: 'The terrain here could not be sampled.' };
  // Player-legal foundation levels: the flat shared level, or — for a
  // single-storey layout whose shared level is not placeable — a stepped
  // half-wall plan (per-foundation 1.5 m levels, step walls, a door per
  // level-region; see base-blueprints.planSteppedBlueprint). ConstructionRuntime
  // owns the same resolver and createSite re-checks it, so bot targets can
  // never accept a bot-only height.
  const playerLegal = options && options.playerLegal === true;
  let level = typeof construction.resolveBlueprintLevel === 'function'
    ? construction.resolveBlueprintLevel(blueprint, placement, sampler, [...room.world.builds.values()])
    : null;
  // A flat shared level over more than BASEGEN_MAX_RELIEF of relief is not a fit.
  if (level && level.ok && !level.stepped && peak - low > BASEGEN_MAX_RELIEF + 1e-9) level = { ok: false, reason: 'ground_relief_too_large', baseY: peak + 0.3, peak, low };
  if ((!level || !level.ok) && !playerLegal && options && options.legacyFallback === true) {
    // Sandbox /basegen legacy fallback (never used for bot construction sites):
    // when neither a player-legal shared level nor a walkable stepped plan
    // fits, a larger generated base may still be stamped on a steep picture-
    // esque slope on ONE shared finished floor level with deep per-foundation
    // retaining skirts, exactly as /basegen always did for relief <= 4.5 m.
    if (peak - low <= BASEGEN_MAX_RELIEF + 1e-9 && sampler(placement.x, placement.z) > 0.2) {
      level = { ok: true, baseY: peak + 0.3, peak, low, stepped: false, legacySharedLevel: true };
    }
  }
  if (!level || !level.ok) {
    if (level && level.reason === 'ground_relief_too_large') return { ok: false, reason: 'The ground is too steep for one shared floor level here (height range ' + (peak - low).toFixed(2) + ' m).' };
    return { ok: false, reason: 'The ground here cannot support this base under the player foundation rules' + (level && level.reason ? ' (' + level.reason + ')' : '') + '.' };
  }
  const bp = level.blueprint || blueprint;
  if (bp !== blueprint) geo = baseBlueprints.worldGeometry(bp, placement);
  const baseY = level.baseY;
  if (level.peak != null) peak = level.peak;
  if (level.low != null) low = level.low;
  let maxRise = -Infinity;
  const seenPerEntrance = new Map();
  for (const p of geo.approach) {
    if (Math.abs(p.x) > limit || Math.abs(p.z) > limit) return { ok: false, reason: 'An entrance path would extend outside the island.' };
    const h = sampler(p.x, p.z);
    // Doorway threshold = its host foundation's top (baseY + level*1.5 + 0 m).
    const rise = baseY + (Number(p.top) || 0) - h;
    if (!Number.isFinite(h) || h <= 0.2) return { ok: false, reason: 'An entrance would open onto water or shore.' };
    const sampleIndex = seenPerEntrance.get(p.entranceId) || 0; seenPerEntrance.set(p.entranceId, sampleIndex + 1);
    // Only the first two 3-sample rows (0.15 m and 0.40 m outside the
    // threshold) decide the step at this doorway. A hillside may rise above
    // the floor farther uphill; that is a retaining slope, not a blocked door.
    if (sampleIndex < 6) {
      if (rise > maxRise) maxRise = rise;
      if (rise > BASEGEN_MAX_ENTRY_RISE + 1e-9) return { ok: false, reason: 'A doorway opens onto ground too far below its threshold for the 0.55 m step-over.' };
      if (rise < -0.12) return { ok: false, reason: 'A doorway is buried below higher ground.' };
    }
  }
  const obstacle = blueprintObstacleReason(room, geo, extraObstacles);
  if (obstacle) return { ok: false, reason: obstacle };
  placement.foundationBottoms = foundationBottoms;
  placement.baseY = baseY;
  return { ok: true, yaw: placement.yaw, baseY, peak, low, maxRise, placement, geometry: geo,
    blueprint: bp, stepped: !!level.stepped, levels: level.levels || null, tops: level.tops || null, order: level.order || null };
}

// A joined multi-tile base can be rotated independently of the player. Try
// facing the player first; if its downhill doorway is not walkable, search the
// other orientations and prefer the one with the easiest uphill-side entry.
// Each foundation then follows its own local ground depth under the shared
// finished floor, so slopes become retaining plinths instead of refusals.
function planBlueprintSite(room, blueprint, target, player, sampler = terrain.sampleTerrain, extraObstacles = [], options = {}) {
  const dx = player.x - target.x, dz = player.z - target.z;
  if (Math.hypot(dx, dz) < 0.05) return { ok: false, reason: 'Aim a little further in front of you.' };
  const preferredYaw = Math.atan2(dx, dz), yaws = [preferredYaw];
  for (let i = 1; i <= 8; i++) { yaws.push(preferredYaw + i * Math.PI / 8); yaws.push(preferredYaw - i * Math.PI / 8); }
  // If the whole footprint would spawn through the requester (common on a
  // slope, where the door turns uphill and the building extends downhill),
  // slide the anchor farther along the aim direction, away from the player.
  // The nearest workable offset wins; zero offset is always tried first.
  const awayLen = Math.hypot(dx, dz), awayX = -dx / awayLen, awayZ = -dz / awayLen;
  let last = null;
  for (const distance of [0, 1.5, 3, 4.5, 6]) {
    const origin = { x: target.x + awayX * distance, z: target.z + awayZ * distance };
    const candidates = [];
    for (const yaw of yaws) {
      const fit = planBlueprintSiteAtYaw(room, blueprint, origin, yaw, sampler, extraObstacles, options);
      if (!fit.ok) { last = fit; continue; }
      fit.shift = distance;
      if (yaw === preferredYaw) return fit;
      candidates.push(fit);
    }
    if (candidates.length) {
      candidates.sort((a, b) => a.maxRise - b.maxRise || Math.abs(a.yaw - preferredYaw) - Math.abs(b.yaw - preferredYaw));
      return candidates[0];
    }
  }
  return last || { ok: false, reason: 'No orientation fits.' };
}
function blueprintObstacleReason(room, geo, extraObstacles = []) {
  for (const o of [...siteObstacleCircles(room), ...extraObstacles]) {
    for (const f of geo.foundations) if (polygonDistance(o.x, o.z, f.poly) < o.radius + 0.08) return 'There is ' + o.label + ' in the way of the foundations.';
    for (const p of geo.approach) if (Math.hypot(o.x - p.x, o.z - p.z) < o.radius + 0.32) return 'There is ' + o.label + ' blocking an entrance approach.';
  }
  for (const rec of room.world.builds.values()) {
    const d = rec && rec.d; if (!d) continue;
    const polys = Array.isArray(d.polys) && d.polys.length ? d.polys : (Array.isArray(d.poly) ? [d.poly] : []);
    for (const poly of polys) {
      if (!Array.isArray(poly) || poly.length < 3) continue;
      for (const f of geo.foundations) if (convexPolygonsOverlap(poly, f.poly)) return 'An existing building is in the way at the aimed location.';
      for (const p of geo.approach) if (polygonDistance(p.x, p.z, poly) < 0.38) return 'An existing building blocks an entrance approach.';
    }
  }
  return null;
}

function basegenHelpMessage() {
  return 'Usage: /basegen [style] [seed]. Looks at the ground you are aiming at, chooses a foundation layout that terrain supports, generates the rest of the base from it, and places every piece. Styles: ' + baseBlueprints.STYLES.join(', ') + '. compact is the 1x2 (6 m x 3 m) bunk with a Sleeping Bag + Tool Cupboard and is also the last-resort /buildrequest fallback; hut is the old sandbox-only 1x1 single-foundation template: /basegen may still place it, but it is never accepted as a bot target (/buildrequest refuses it). auto (default) tries varied normal bases first: on slopes they can rotate uphill, give each foundation a deep terrain-following stone skirt, or slide the anchor along your aim away from you (the reply reports the move). If no larger layout fits, it falls back to a compact 1x2 bunk and only then to the sandbox 1x1 hut. A requested normal style is a preference. A seed is any short text or number; the same style, seed and site make the same base.';
}

// Terrain-first selection. Normal bases need one shared floor level, so try a
// few generated layouts at the aimed site (and, for an explicit style, simpler
// fallbacks). If the slope supports no such footprint, fit a real single-
// foundation hut: it follows the local terrain and turns its door toward a
// side that is actually reachable. Only dry land / bounds / doorway step-up /
// live obstacles can refuse that last option.
function selectTerrainBlueprint(room, target, player, style, seed, options = {}) {
  const botOnly = options && options.botOnly === true;
  const actualSeed = seed !== undefined ? String(seed) : Date.now().toString(36) + '-' + Math.floor(Math.random() * 0xffffffff).toString(36);
  const preferYaw = Math.atan2(player.x - target.x, player.z - target.z);
  let lastReason = '';
  // `legacy` only ever applies to sandbox /basegen: when no player-legal fit
  // (flat shared level or stepped half-wall plan) exists on a steep slope, the
  // historical shared-floor-with-deep-skirts placement is still offered.
  const attemptStyle = (tryStyle, count, legacy = false) => {
    for (let i = 0; i < count; i++) {
      const variantSeed = i === 0 ? actualSeed : actualSeed.slice(0, 72) + '#' + i;
      let candidate;
      try { candidate = baseBlueprints.generateBlueprint({ style: tryStyle, seed: variantSeed }); } catch (e) { continue; }
      const fit = planBlueprintSite(room, candidate, target, player, undefined, [], { playerLegal: botOnly, legacyFallback: legacy === true });
      if (fit.ok) {
        // A single-storey layout whose shared level is not player-legal comes
        // back as a stepped blueprint (+ its baseY/tops): stamp that one.
        return { ok: true, blueprint: fit.blueprint || candidate, site: { ...fit, compact: candidate.style === 'compact' }, requestedStyle: style,
          terrainFit: fit.stepped ? 'stepped-levels' : (candidate.style === 'compact' ? 'compact-1x2' : 'shared-level') };
      }
      lastReason = fit.reason;
    }
    return null;
  };
  if (botOnly) {
    // Bot targets: >= 1x2 ground tiles always (generated bases or the explicit
    // compact 1x2 bunk). Never the sandbox 1x1 hut; terrain retries never fall
    // below the compact 1x2 template.
    if (style === 'hut') return { ok: false, reason: 'The 1x1 hut is sandbox-only (/basegen hut) and is not a bot target: bot bases must be at least 1x2 (6 m x 3 m) with a Sleeping Bag and Tool Cupboard.' };
    const chains = { compact: ['compact'], shed: ['shed', 'compact'], lodge: ['lodge', 'compact'], townhouse: ['townhouse', 'lodge', 'compact'], tower: ['tower', 'townhouse', 'lodge', 'compact'] };
    if (style === 'auto') {
      const chosen = attemptStyle('auto', 24);
      if (chosen) return chosen;
      const compact = attemptStyle('compact', 8);
      if (compact) return { ...compact, terrainFit: compact.terrainFit === 'stepped-levels' ? 'stepped-levels-fallback' : 'compact-1x2-fallback' };
      return { ok: false, reason: 'No >=1x2 bot base fits at that spot' + (lastReason ? ': ' + lastReason : '') + '. Aim at a larger open dry patch near trees, ore and hemp.' };
    }
    const chain = chains[style] || ['compact'];
    for (let i = 0; i < chain.length; i++) {
      const chosen = attemptStyle(chain[i], i === 0 ? 14 : 8);
      if (chosen) {
        const terrainFit = chosen.terrainFit === 'stepped-levels' ? (i === 0 ? 'stepped-levels' : 'stepped-levels-downgraded')
          : (i === 0 ? (chain[i] === 'compact' ? 'compact-1x2' : 'shared-level') : (chain[i] === 'compact' ? 'compact-1x2-downgraded' : 'shared-level-downgraded'));
        return { ...chosen, requestedStyle: style, terrainFit };
      }
    }
    return { ok: false, reason: 'No valid build site for a ' + style + ' bot base there' + (lastReason ? ': ' + lastReason : '') + '. Aim at a larger open dry patch near trees, ore and hemp.' };
  }
  // /basegen (sandbox allowed), in preference order:
  //   1. PLAYER-LEGAL fits: a flat shared level, or a stepped half-wall plan
  //      (per-foundation 1.5 m levels, step walls, a door per level-region);
  //   2. the historical shared-floor-with-deep-skirts placement for steep
  //      slopes (relief <= 4.5 m) when no player-legal fit exists — this keeps
  //      the old /basegen behaviour for large multi-storey styles that cannot
  //      step (townhouse/tower) and for very steep hillsides;
  //   3. the sandbox-only 1x1 hut.
  if (style !== 'hut') {
    const chains = { compact: ['compact'], shed: ['shed', 'compact'], lodge: ['lodge', 'compact'], townhouse: ['townhouse', 'lodge', 'compact'], tower: ['tower', 'townhouse', 'lodge', 'compact'] };
    if (style === 'auto') {
      // Phase 1 (player-legal): larger stepped/flat layouts first, never compact.
      const chosen = attemptStyle('auto', 24, false);
      if (chosen) return chosen;
      const shed = attemptStyle('shed', 8, false);
      if (shed) return shed;
      // Phase 2 (legacy shared level on steep slopes; old /basegen selection).
      const legacyAuto = attemptStyle('auto', 24, true);
      if (legacyAuto) return legacyAuto;
      const legacyShed = attemptStyle('shed', 8, true);
      if (legacyShed) return legacyShed;
      // Phase 3: sandbox compact 1x2 fallback (player-legal first, then legacy).
      const compact = attemptStyle('compact', 8, false) || attemptStyle('compact', 8, true);
      if (compact) return { ...compact, terrainFit: compact.terrainFit === 'stepped-levels' ? 'stepped-levels-fallback' : 'compact-1x2-fallback' };
    } else {
      const chain = chains[style] || ['compact'];
      const requested = chain[0];
      const fitOf = (chosen, downgraded) => ({ ...chosen, requestedStyle: style,
        terrainFit: chosen.terrainFit === 'stepped-levels' ? (downgraded ? 'stepped-levels-downgraded' : 'stepped-levels')
          : (downgraded ? 'shared-level-downgraded' : 'shared-level') });
      if (requested !== 'compact') {
        // An explicit style is honoured first: player-legal flat/stepped fit,
        // then the historical shared-floor-with-skirts fit for that SAME style
        // (e.g. a requested townhouse/tower on a slope stays multi-storey with
        // real stairs). Only when neither fits do we downgrade to other styles.
        // This also stops denser furniture packing from turning an explicit
        // /basegen townhouse into a single-storey stepped lodge just because a
        // stepped lodge now fits the slope.
        let chosen = attemptStyle(requested, 14, false);
        if (chosen) return fitOf(chosen, false);
        chosen = attemptStyle(requested, 14, true);
        if (chosen) return fitOf(chosen, false);
      }
      // Downgraded non-compact styles: player-legal, then legacy shared level.
      for (let i = 1; i < chain.length; i++) {
        if (chain[i] === 'compact') continue;
        const chosen = attemptStyle(chain[i], 8, false) || attemptStyle(chain[i], 8, true);
        if (chosen) return fitOf(chosen, true);
      }
      // Compact is the last regular fallback before the sandbox 1x1 hut.
      const compactFallback = attemptStyle('compact', 8, false) || attemptStyle('compact', 8, true);
      if (compactFallback) return { ...compactFallback, requestedStyle: style, terrainFit: compactFallback.terrainFit === 'stepped-levels' ? 'stepped-levels-fallback' : 'compact-1x2-fallback' };
    }
  }
  const fitted = baseBlueprints.fitSingleRoomHutToTerrain(target, { preferYaw, seed: actualSeed });
  if (!fitted.ok) return { ok: false, reason: fitted.reason, requestedStyle: style, lastRegularReason: lastReason };
  const geometry = baseBlueprints.worldGeometry(fitted.blueprint, fitted.placement);
  const obstacle = blueprintObstacleReason(room, geometry);
  if (obstacle) return { ok: false, reason: obstacle, requestedStyle: style };
  return { ok: true, blueprint: fitted.blueprint, requestedStyle: style, terrainFit: 'single-foundation-hut-sandbox',
    site: { ok: true, yaw: fitted.yaw, baseY: fitted.baseY, peak: fitted.peak, low: fitted.low, maxRise: fitted.maxRise, geometry, compact: true, placement: fitted.placement } };
}

function basegenCommand(room, client, args, payload) {
  const fail = (text) => { systemMessage(room, client, text); return { handled: true, command: 'basegen', ok: false, reason: text }; };
  const rawArgs = String(args || '').trim();
  if (/^(help|\?)$/i.test(rawArgs) || rawArgs.toLowerCase() === 'styles') {
    const message = basegenHelpMessage(); systemMessage(room, client, message); return { handled: true, command: 'basegen', ok: true, help: true, message };
  }
  let style = 'auto', seed;
  if (rawArgs) {
    const tokens = rawArgs.split(/\s+/);
    const first = tokens[0].toLowerCase();
    if (baseBlueprints.STYLES.includes(first)) { style = first; if (tokens.length > 1) seed = tokens.slice(1).join(' '); }
    else if (tokens.length > 1) return fail('Unknown base style "' + tokens[0] + '". ' + basegenHelpMessage());
    else seed = tokens[0];
  }
  const checked = validateGroundTarget(room, client, payload, '/basegen');
  if (!checked.ok) return fail(checked.message);
  const target = checked.target, p = client.player;
  let selected;
  try { selected = selectTerrainBlueprint(room, target, p, style, seed); }
  catch (e) { return fail('Could not generate a base for that ground: ' + (e && e.message || e)); }
  if (!selected.ok) return fail('Could not place a base here: ' + selected.reason + '.');
  const blueprint = selected.blueprint, site = selected.site;
  const w = room.world;
  if (w.builds.size + blueprint.parts.length > 1000) return fail('Not enough room for more building pieces in this world (1000-piece limit).');
  const requiredDeployables = blueprint.slots.filter((s) => s.required).length;
  if (w.deployables.size + requiredDeployables > 2000) return fail('Not enough room for more deployables in this world (2000-item limit).');
  let seq = room._baseBlueprintSeq || 0, owner;
  do { seq++; owner = 'blueprint-' + seq; } while ([...w.builds.keys()].some((uid) => uid.startsWith(owner + ':')) || [...w.deployables.keys()].some((uid) => uid.startsWith(owner + ':')));
  room._baseBlueprintSeq = seq;
  let materialized;
  try { materialized = baseBlueprints.materializeBlueprint(blueprint, { owner, installId: owner, ...site.placement, baseY: site.baseY, now: Date.now() }); }
  catch (e) { return fail('Could not materialize that base: ' + (e && e.message || e)); }
  // Preflight is complete; these are the only world writes.
  for (const b of materialized.builds) { w.builds.set(b.uid, b); room.broadcast({ t: 'build:add', ...b }); }
  for (const d of materialized.deployables) {
    w.deployables.set(d.uid, d);
    const msg = { t: 'deploy:add', uid: d.uid, owner: d.owner, nid: d.nid, type: d.type, data: d.data };
    if (d.type === 'furnace') msg.state = cloneFurnaceState(d.state);
    else if (d.type === 'chest' || d.type === 'small_chest') msg.state = { items: d.state.items.map((s) => s && { ...s }) };
    else if (d.type === 'tool_cupboard') msg.authorized = [];
    room.broadcast(msg);
  }
  room.baseBlueprints.push(materialized.install);
  if (typeof room.changed === 'function') room.changed(true);
  const summary = baseBlueprints.installedSummary(blueprint), opt = blueprint.slots.filter((s) => !s.required);
  const origin = materialized.install.origin, where = origin.x.toFixed(1) + ', ' + site.baseY.toFixed(1) + ', ' + origin.z.toFixed(1);
  const shifted = Math.hypot(origin.x - target.x, origin.z - target.z);
  // Stepped bases report their per-foundation half-wall levels so the reply is
  // honest about what was stamped (one 1.5 m step per level, doors per region).
  const stepLevels = blueprint.levels && blueprint.levels.foundation ? [...new Set(Object.values(blueprint.levels.foundation))].sort((a, b) => a - b) : null;
  const steppedText = stepLevels && stepLevels.length > 1
    ? ' Foundations are stepped across ' + stepLevels.length + ' half-wall levels (' + stepLevels.map((k) => '+' + k + '×1.5 m').join(', ') + ' from ' + site.baseY.toFixed(1) + ' m); step walls and an exterior door into every level-region keep each room reachable.'
    : '';
  const text = 'Generated ' + blueprint.title + ' [' + blueprint.style + ', seed "' + blueprint.seed + '"]: ' + summary + '. Placed at ' + where + (shifted > 0.05 ? ' (anchor moved ' + shifted.toFixed(1) + ' m along your aim to keep the base off you)' : '') + ' (id ' + owner + ').' + steppedText + (opt.length ? ' Open deployable spots: ' + opt.map((s) => s.id).join(', ') + '.' : '');
  systemMessage(room, null, text, true);
  if (room.agents && typeof room.agents.record === 'function') room.agents.record('command:basegen', { by: client.id, owner, style: blueprint.style, requestedStyle: selected.requestedStyle, terrainFit: selected.terrainFit, seed: blueprint.seed, shapes: blueprint.shape, storeys: blueprint.storeys, target: [target.x, site.baseY, target.z], origin: [origin.x, site.baseY, origin.z], parts: materialized.builds.length, deployables: materialized.deployables.length, stepped: !!(stepLevels && stepLevels.length > 1), stepLevels: stepLevels || null });
  return { handled: true, command: 'basegen', ok: true, blueprint, install: materialized.install, builds: materialized.builds, deployables: materialized.deployables,
    owner, requestedStyle: selected.requestedStyle, terrainFit: selected.terrainFit, position: { x: origin.x, y: site.baseY, z: origin.z, yaw: site.yaw, shift: shifted }, stats: baseBlueprints.validateBlueprint(blueprint).stats, message: text };
}

// ---- Map-scale terrain navigation slice 1 --------------------------------
// `/walkto [botId] [x z | stop]` gives an ordinary /spawnbot bot a destination.
// With no explicit coordinates the strict look-ray ground target is used.
// `/navstatus [botId]` reports the planner/walker state. These commands use the
// global terrain navigator in server/agents/terrain-navigation.js and, when
// room.getNavWorld() finds real structures, the layered NavWorld local graph
// (server/agents/nav-world.js) with real floor heights, stairs and door gates.
const WALKTO_USAGE = 'Usage: /walkto [botId] - aim at the destination ground (a building floor works; the aimed surface picks its storey); /walkto [botId] <x> <z> [storey] - explicit world X Z, optional 0-based storey (0 = ground); /walkto [botId] stop.';
const latestOwnedBot = (room, client) => {
  const bots = [...room.agents.bots.values()];
  for (let i = bots.length - 1; i >= 0; i--) {
    const rec = bots[i];
    if (rec && rec.player && rec.player.alive !== false && rec._extra && rec._extra.spawnedBy === client.id) return rec;
  }
  return null;
};
function walkStatusText(room, rec, st) {
  const p = rec.player, id = rec.id, name = p.name || id;
  const needs = ' Needs: hunger ' + Number(p.hunger).toFixed(2) + '/100, water ' + Number(p.water).toFixed(2) + '/100 (same 1/min walking-or-idle, 10/min sprinting while hunger >20%, as players; zero hunger or water now drains 1 health/s until death).';
  if (!st) return name + ' (' + id + ') has no terrain walk recorded.' + needs;
  const goalExtra = st.goal && st.goal.y !== undefined
    ? ' (storey ' + (st.goal.level | 0) + ', surface ' + Number(st.goal.y).toFixed(2) + (st.goal.snapped ? ', snapped ' + Number(st.goal.snapped).toFixed(2) + ' m' : '') + (st.goal.adjusted ? ', adjusted from unreachable aimed surface' : '') + ')'
    : '';
  const structureNote = st.structureAware
    ? ' Layered building nav: structure revision ' + st.structureRevision + ', ' + (st.localWaypoints || 0) + ' local floor/stair waypoints of ' + st.nodes + ' total; ' + (st.gateCount || 0) + ' closed-door gate(s)' + (st.doorsOpened ? ', opened ' + st.doorsOpened : '') + (st.doorsClosed ? ', closed ' + st.doorsClosed : '') + '.' + (st.phase === 'await_door' && st.doorWait ? ' Door ' + st.doorWait.kind + ' action running (' + st.doorWait.uid + ').' : '')
    : '';
  const collisionNote = st.obstacleAware
    ? (st.structureAware
      ? 'static collision avoidance ON: ' + st.obstacleCircles + ' circle footprints rev ' + st.obstacleRevision + '; layered building nav ON (structure rev ' + st.structureRevision + ')'
      : 'static collision avoidance ON: ' + st.obstacleCircles + ' circle footprints rev ' + st.obstacleRevision + '; constructed walls/doors/floors not modeled yet')
    : (st.structureAware ? 'layered building nav ON (structure rev ' + st.structureRevision + '); scenery collision catalog not synced' : 'terrain-only: walls/doors/trees not modeled yet');
  if (st.status === 'following') {
    const remain = Math.hypot(st.goal.x - p.x, st.goal.z - p.z);
    return name + ' (' + id + ') is ' + (p.sprinting ? 'sprinting' : 'walking') + ': goal ' + st.goal.x.toFixed(1) + ', ' + st.goal.z.toFixed(1) + goalExtra + '; ' + remain.toFixed(1) + ' m to go, waypoint ' + Math.min(st.index + 1, st.waypoints.length) + '/' + st.waypoints.length + '; planned cost ' + st.cost.toFixed(1) + ' m, ' + st.nodes + ' smoothed nodes from ' + st.rawNodes + ' grid nodes, A* expanded ' + st.expanded + ' in ' + st.planMs + ' ms (' + collisionNote + ').' + (st.replans ? ' Live replans: ' + st.replans + (st.escapes ? ', depenetration escapes: ' + st.escapes : '') + '.' : '') + structureNote + needs;
  }
  if (st.status === 'arrived') return name + ' (' + id + ') arrived at ' + st.goal.x.toFixed(1) + ', ' + st.goal.z.toFixed(1) + goalExtra + ' (last ' + (st.structureAware ? 'building-aware' : 'terrain') + ' path: ' + st.cost.toFixed(1) + ' m, ' + st.nodes + ' smoothed nodes, expanded ' + st.expanded + (st.replans ? ', live replans ' + st.replans : '') + ').' + structureNote + needs;
  if (st.status === 'cancelled') return name + ' (' + id + ') terrain walk cancelled (' + (st.reason || 'cancelled') + ').' + needs;
  return name + ' (' + id + ') terrain walk failed: ' + (st.reason || 'failed') + '.' + needs;
}
function walkToCommand(room, client, args, payload) {
  const fail = (text) => { systemMessage(room, client, text); return { handled: true, command: 'walkto', ok: false, reason: text }; };
  const tokens = String(args || '').trim().split(/\s+/).filter(Boolean);
  let rec = null, goal = null, stop = false;
  const requestedId = tokens.length && !/^-?\d+(?:\.\d+)?$/.test(tokens[0]) && tokens[0] !== 'stop' ? tokens.shift() : null;
  if (requestedId) {
    rec = room.agents.get(requestedId);
    if (!rec) return fail('Unknown bot "' + requestedId + '". ' + WALKTO_USAGE);
  }
  if (tokens.length && tokens[0].toLowerCase() === 'stop') {
    stop = true; tokens.shift();
    if (tokens.length) return fail(WALKTO_USAGE);
  }
  if (!rec) {
    rec = latestOwnedBot(room, client);
    if (!rec) return fail('No bot you spawned is available. Use /spawnbot first, or /walkto <botId>.');
  }
  const id = rec.id, p = rec.player;
  if (stop) {
    const cancelled = room.botStopWalk(id, 'command');
    const text = cancelled ? 'Stopped ' + p.name + ' (' + id + ').' : p.name + ' (' + id + ') was not walking.';
    systemMessage(room, client, text);
    room.agents.record('command:walkto', { by: client.id, botId: id, action: 'stop', cancelled });
    return { handled: true, command: 'walkto', ok: true, botId: id, action: 'stop', cancelled, message: text };
  }
  if (p.alive === false || !(p.health > 0)) return fail(p.name + ' (' + id + ') is dead.');
  if (tokens.length === 2 || tokens.length === 3) {
    const x = Number(tokens[0]), z = Number(tokens[1]);
    if (!Number.isFinite(x) || !Number.isFinite(z)) return fail(WALKTO_USAGE);
    goal = { x, z };
    if (tokens.length === 3) {
      const level = Number(tokens[2]);
      if (!Number.isInteger(level) || level < 0 || level > 32) return fail(WALKTO_USAGE + ' The optional storey is a whole number (0 = ground storey).');
      goal.level = level;
    }
  } else if (tokens.length === 0) {
    const checked = validateGroundTarget(room, client, payload || {}, '/walkto');
    if (!checked.ok) return fail(checked.message);
    // Aimed targets carry the client's look-ray ground height: it selects the
    // surface storey (ground floor vs upper floor at the same x,z).
    goal = { x: checked.target.x, z: checked.target.z, y: checked.target.y };
  } else return fail(WALKTO_USAGE);
  const rt = room.agents;
  if (rt.worker.isActive(id) || rt.actions.isBusy(id)) return fail(p.name + ' (' + id + ') is busy with a timed action or WorkerRunner job. Only a free /spawnbot bot can be walked in this slice.');
  if (rt.tactics && rt.tactics.fighters.has(id)) return fail(p.name + ' (' + id + ') is controlled by the tactical runtime. Use a plain /spawnbot bot for /walkto in this slice.');
  if (rt.navigation && rt.navigation.isNavigating(id)) return fail(p.name + ' (' + id + ') is already following an arena-navigation path.');
  const result = room.botWalkTo(id, goal, { speed: 3.2 });
  if (!result.ok) {
    const reasonText = { start_not_walkable: p.name + ' (' + id + ') is standing on steep or non-dry terrain the terrain navigator cannot start from.', goal_not_walkable: 'That destination is not walkable dry land (water or too steep).', start_blocked: p.name + ' (' + id + ') is standing inside a solid obstacle footprint (tree/rock/log, building wall/furniture/closed door); move or respawn it clear before walking.', goal_blocked: 'That destination is inside a solid obstacle footprint (tree/rock/log, or a building wall/furniture/closed door) with no walkable surface of that storey within reach.', out_of_bounds: 'That destination is outside the island world.', unreachable: 'No walkable route reaches that destination from ' + p.name + ' (' + id + ') while avoiding obstacles and structures.', goal_level_missing: 'There is no walkable surface on that storey at that point.', door_locked: 'A locked door blocks the route and ' + p.name + ' (' + id + ') is not authorized to use it.', door_needs_code: 'A door with an unlocked code lock blocks the route; the bot cannot set or enter a code.', structure_too_large: 'That building cluster is too large for the local layered navigator (not supported yet).', unknown_bot: 'Unknown bot.', dead_bot: p.name + ' (' + id + ') is dead.' }[result.reason] || ('Walk failed: ' + result.reason + '.');
    return fail(reasonText);
  }
  const firstGoal = result.cost === 0;
  const goalBits = [];
  if (result.goal && result.goal.y !== undefined) {
    goalBits.push('storey ' + (result.goal.level | 0), 'surface height ' + Number(result.goal.y).toFixed(2));
    if (result.goal.snapped) goalBits.push('snapped ' + Number(result.goal.snapped).toFixed(2) + ' m to the nearest walkable point of that storey');
    if (result.goal.adjusted) goalBits.push('the aimed surface was unreachable, so the nearest reachable surface at that point was chosen');
  }
  const goalText = result.goal.x.toFixed(1) + ', ' + result.goal.z.toFixed(1) + (goalBits.length ? ' (' + goalBits.join(', ') + ')' : '');
  const routeText = result.structureAware
    ? 'building-aware route ' + result.cost.toFixed(1) + ' m, ' + result.waypoints.length + ' waypoints (' + (result.localWaypoints || 0) + ' on layered floors/stairs, ' + result.nodes + ' compressed from ' + result.rawNodes + ' raw, A* expanded ' + result.expanded + ' states in ' + result.planMs + ' ms)'
    : 'terrain route ' + result.cost.toFixed(1) + ' m, ' + result.waypoints.length + ' waypoints (' + result.nodes + ' smoothed nodes from ' + result.rawNodes + ' raw, A* expanded ' + result.expanded + ' grid nodes in ' + result.planMs + ' ms)';
  let note;
  if (result.structureAware) {
    const building = 'Layered building navigation ON: structure revision ' + result.structureRevision + ', ' + result.localNodes + ' local grid nodes, ' + (result.localWaypoints || 0) + ' floor/stair waypoints on this route' +
      (result.gates && result.gates.length ? '; ' + result.gates.length + ' closed door' + (result.gates.length === 1 ? '' : 's') + ' on the route will be opened on approach and closed behind the bot' : '') + '.';
    const scenery = result.obstacleAware
      ? ' Static collision avoidance ON: ' + result.obstacleCircles + ' synced collision footprints avoided as conservative circles (trees, ore/resource rocks, logs, boulders, cabin; revision ' + result.obstacleRevision + ', overlay ' + result.overlayBuildMs + ' ms).'
      : ' No client scenery collision catalog was synced for this command.';
    note = building + scenery;
  } else {
    note = result.obstacleAware
      ? 'Static collision avoidance ON: ' + result.obstacleCircles + ' synced collision footprints avoided as conservative circles (trees, ore/resource rocks, logs, boulders, cabin; revision ' + result.obstacleRevision + ', overlay ' + result.overlayBuildMs + ' ms). Constructed walls/doors/floors and other dynamic structures are not modelled yet.'
      : 'Terrain-only slice: walls, doors and trees are not modelled yet (no client collision catalog was synced for this command).';
  }
  const text = (firstGoal ? p.name + ' (' + id + ') is already at ' : 'Walking ' + p.name + ' (' + id + ') to ') + goalText + ': ' + routeText + '. ' + note + ' Follow with /navstatus ' + id + '.';
  systemMessage(room, client, text);
  room.agents.record('command:walkto', { by: client.id, botId: id, goal: result.goal, waypoints: result.nodes, cost: Math.round(result.cost * 100) / 100, expanded: result.expanded, obstacleAware: result.obstacleAware, obstacleCircles: result.obstacleCircles, obstacleRevision: result.obstacleRevision, structureAware: result.structureAware, structureRevision: result.structureRevision, localNodes: result.localNodes, gates: (result.gates || []).length });
  return { handled: true, command: 'walkto', ok: true, botId: id, goal: result.goal, waypoints: result.waypoints, nodes: result.nodes, rawNodes: result.rawNodes, cost: result.cost, expanded: result.expanded, planMs: result.planMs, obstacleAware: result.obstacleAware, obstacleCircles: result.obstacleCircles, obstacleRevision: result.obstacleRevision, overlayBuildMs: result.overlayBuildMs, structureAware: result.structureAware, structureRevision: result.structureRevision, localNodes: result.localNodes, localWaypoints: result.localWaypoints, gates: result.gates, message: text };
}
function navStatusCommand(room, client, args) {
  const token = String(args || '').trim();
  const rec = token ? room.agents.get(token) : latestOwnedBot(room, client);
  if (!rec) { const message = token ? 'Unknown bot "' + token + '".' : 'No bot you spawned is available. Use /spawnbot first, or /navstatus <botId>.'; systemMessage(room, client, message); return { handled: true, command: 'navstatus', ok: false, reason: message }; }
  const st = room.botWalkState(rec.id), message = walkStatusText(room, rec, st);
  systemMessage(room, client, message);
  return { handled: true, command: 'navstatus', ok: true, botId: rec.id, status: st ? st.status : 'none', state: st, message };
}

// ---- /navmesh: nearby navmesh-point overlay in the client -------------------
// Sends only a local window (default 28 m around the player): the whole
// island / all cluster nodes would be far too many points to draw.
const NAVMESH_CAT_LABEL = { 0: 'terrain green', 1: 'storey 0 cyan', 2: 'storey 1 orange', 3: 'storey 2 magenta', 4: 'storey 3 yellow', 5: 'storey 4 violet', 6: 'storey 5+ teal', 9: 'scenery-blocked red' };
function buildNavMeshMessage(room, client, opts = {}) {
  const world = room.getNavWorld();
  const overlay = room.getTerrainObstacleOverlay();
  const rec = latestOwnedBot(room, client);
  const p = client && client.player;
  const radius = opts.radius != null ? opts.radius : (client._navMeshRadius || 12);
  const focus = p && Number.isFinite(p.x) && Number.isFinite(p.z) ? { x: p.x, z: p.z }
    : (rec && rec.player ? { x: rec.player.x, z: rec.player.z } : null);
  const snap = world.debugSnapshot({ botId: rec ? rec.id : null, overlay, focus, radius });
  const ovRev = overlay ? overlay.revision : 0;
  client._navMeshSig = world.revision + ':' + ovRev + ':' + radius;
  client._navMeshFocusX = focus ? focus.x : NaN; client._navMeshFocusZ = focus ? focus.z : NaN; client._navMeshAt = Date.now();
  return { t: 'navmesh', on: true, revision: world.revision, overlayRevision: ovRev, radius, botId: rec ? rec.id : null, nodes: snap.nodes, counts: snap.counts, pointSize: 0.16 };
}
function navMeshCommand(room, client, args) {
  const tokens = String(args || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  let want = null, radius = client._navMeshRadius || 12;
  for (const t of tokens) {
    if (t === 'on' || t === 'show') want = true;
    else if (t === 'off' || t === 'hide') want = false;
    else if (t === 'toggle') want = !client._navMeshOn;
    else if (/^\d+(?:\.\d+)?$/.test(t)) {
      const v = Number(t);
      if (!(v >= 4 && v <= 80)) { const message = 'Navmesh radius must be between 4 and 80 m.'; systemMessage(room, client, message); return { handled: true, command: 'navmesh', ok: false, reason: 'bad_radius', message }; }
      radius = v;
    } else {
      const message = 'Usage: /navmesh [on|off|toggle] [radiusMeters]. Shows nearby navmesh nodes around you only (default 12 m, max 80 m): green terrain, cyan storey 0, orange storey 1, magenta storey 2, yellow storey 3, violet storey 4, teal storey 5+; red = blocked by live scenery (trees/nodes/rocks).';
      systemMessage(room, client, message); return { handled: true, command: 'navmesh', ok: false, reason: 'usage', message };
    }
  }
  // `/navmesh 12` (radius only) keeps showing / starts the overlay; a bare
  // `/navmesh` toggles; explicit on/off/toggle wins.
  if (want === null) want = tokens.some((t) => /^\d+(?:\.\d+)?$/.test(t)) ? true : !client._navMeshOn;
  client._navMeshRadius = radius;
  if (!want) {
    client._navMeshOn = false; client._navMeshSig = null;
    client.send({ t: 'navmesh', on: false });
    const message = 'Navmesh points hidden.';
    systemMessage(room, client, message);
    room.agents.record('command:navmesh', { by: client.id, on: false });
    return { handled: true, command: 'navmesh', ok: true, on: false, message };
  }
  client._navMeshOn = true;
  const msg = buildNavMeshMessage(room, client, { radius });
  client.send(msg);
  const total = msg.nodes.length / 4, labels = [];
  for (const k of Object.keys(msg.counts).sort((a, b) => Number(a) - Number(b))) labels.push((NAVMESH_CAT_LABEL[k] || ('category ' + k)) + ' ×' + msg.counts[k]);
  const message = 'Navmesh points ON nearby only: ' + total + ' points within ' + radius + ' m of you (structure rev ' + msg.revision + ', scenery rev ' + msg.overlayRevision + '): ' + (labels.join('; ') || 'none') + '. Points draw through walls; red = blocked by live scenery (trees/nodes/rocks). /navmesh off hides, /navmesh ' + radius + ' changes the radius (4-80 m).';
  systemMessage(room, client, message);
  room.agents.record('command:navmesh', { by: client.id, on: true, radius, total, revision: msg.revision, counts: msg.counts });
  return { handled: true, command: 'navmesh', ok: true, on: true, radius, total, revision: msg.revision, message };
}

// ---- Slice B construction request and controls ---------------------------
// The request never installs a base or stocks materials. The selected existing
// bot gathers, crafts, hauls and installs everything through real actions.
// /buildstatus and /buildstop are normal inspection/control commands.
const BUILD_USAGE = 'Slice B construction: /buildrequest [compact|shed|lodge|townhouse|tower|auto] [seed] - aim at open ground near trees, ore and wild hemp; assigns an existing ordinary bot (spawn one with /spawnbot first; ordinary builders start with only Rock + Torch, no free axe/pickaxe) to a seeded, terrain-fitted >=1x2 blueprint through real work orders. The builder first gathers a rock-only bootstrap, then crafts and equips Stone Axe + Stone Pickaxe (200 wood + 100 stone each) and uses them for the main gathering. Every bot target requires the old package plus one Sleeping Bag per living crew member (30 cloth from hemp each), a Tool Cupboard (1000 wood, foundation/floor only), and a real Code Lock on every door (one code_lock item each: 100 metal smelted from metal ore). It never spawns a builder or materialises/stocks anything; the 1x1 hut is sandbox-only (/basegen hut) and /buildrequest hut is refused. /buildstatus [siteId] - inspect target parts/installed UIDs, delivered chest stock, carried stock, bootstrap state, current work order, raw/production needs and last error. /buildstop [siteId|all] - pause the site work orders; installed pieces and stock stay in the world.';

// ---- bot base size policy (owner feedback item 3) --------------------------
// Generated multi-tile bases require >= 2 furnaces scaled to the crew; the
// compact 1x2 bunk stays the explicit 1-furnace, 1x2 template for solo/duo
// teams only. A team of 3+ never makes a 2x1 base through bot selection:
//  - /buildrequest: team size = living bots on the team of the free starter
//    builder it would assign (a teamless bot counts as 1);
//  - /groupbuild: the crew count of free ordinary starter bots it will assign;
//  - /teambuild or /groupbuild team:<id>: the larger of that crew count and
//    the living bots on the team, so a 3+ bot team cannot dodge the rule just
//    because one member is busy.
// Explicit compact is refused for such a team and compact is dropped from the
// auto/downgrade chains; if no larger footprint fits, the command fails
// honestly. /basegen (sandbox) may still place the compact template.
const COMPACT_MIN_TEAM_REFUSAL = 3;
function livingTeamSize(room, teamId) {
  const tid = String(teamId || 'neutral');
  if (!tid || tid === 'neutral') return 1;
  let n = 0;
  for (const rec of (room.agents && room.agents.bots ? room.agents.bots.values() : [])) {
    const p = rec && rec.player;
    if (p && p.alive !== false && p.health > 0 && String(p.teamId || 'neutral') === tid) n++;
  }
  return Math.max(1, n);
}
function buildRequestTeamSize(room, rec) {
  return rec && rec.player ? livingTeamSize(room, rec.player.teamId) : 1;
}
// The free ordinary starter builder /buildrequest would assign, using the
// same ordering as buildRequestCommand. Read-only: used to size the base for
// that builder's team before any scene is registered.
function pickFreeBuildRequestBuilder(room, target) {
  const holdsStarterTools = (rec) => Array.isArray(rec && rec.inventory) && ['rock', 'torch'].every((id) => rec.inventory.some((s) => s && s.id === id && s.count > 0));
  const allBots = [...room.agents.bots.values()];
  const living = allBots.filter((rec) => rec.player && rec.player.alive !== false && rec.player.health > 0);
  const ordinary = living.filter(holdsStarterTools);
  const activeOwners = new Set(room.agents.constructions.list().filter((s) => s.status !== 'complete').flatMap((s) => (Array.isArray(s.crew) && s.crew.length ? s.crew : [s.owner])));
  const free = ordinary.filter((rec) => !activeOwners.has(rec.id));
  const busyScore = (rec) => (((room.agents.actions && room.agents.actions.isBusy(rec.id)) || (room.agents.worker && room.agents.worker.isActive(rec.id)) || (room.agents.tactics && room.agents.tactics.fighters && room.agents.tactics.fighters.has(rec.id))) ? 1 : 0);
  free.sort((a, b) => busyScore(a) - busyScore(b) || Math.hypot(a.player.x - target.x, a.player.z - target.z) - Math.hypot(b.player.x - target.x, b.player.z - target.z) || a.id.localeCompare(b.id));
  return free[0] || null;
}

// Shared parsing / target / scene-provision / terrain-preflight work for the
// /buildrequest path. The caller materialises nothing; every piece is later
// installed by real bot work orders through ConstructionRuntime.
function prepareBlueprintCommand(room, client, args, payload, options = {}) {
  const tag = options.tag || '/buildrequest';
  // Discovery mode (/groupbuild): the site may be anywhere dry/open. Nearby
  // scenery is still registered as world truth for blockers, but no resource
  // has to be nearby; the crew finds raw materials through real exploration.
  const discovery = options.discovery === true;
  const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
  const style = (parts[0] || 'auto').toLowerCase();
  if (style === 'help' || style === '?') return { ok: true, help: true, message: BUILD_USAGE };
  if (style === 'hut') return { ok: false, reason: 'The 1x1 hut is sandbox-only (/basegen hut) and is not a bot target: bot bases must be at least 1x2 (6 m x 3 m) and include a required Sleeping Bag and Tool Cupboard. Use /buildrequest compact or /buildrequest auto.' };
  if (!baseBlueprints.BOT_STYLES.includes(style)) {
    const usage = 'Usage: ' + tag + ' [compact|shed|lodge|townhouse|tower|auto] [seed].';
    return { ok: false, reason: usage + ' ' + BUILD_USAGE };
  }
  const seed = parts[1] || ('buildrequest-' + Date.now());
  const checked = validateGroundTarget(room, client, payload, tag);
  if (!checked.ok) return { ok: false, reason: checked.message };
  const target = checked.target;
  // Effective team size for this bot base: crew commands pass it explicitly
  // (crew count / team size); /buildrequest sizes for the team of the free
  // starter builder it would assign. Drives both the compact refusal and the
  // required furnace count the generated blueprint asks for.
  let teamSize;
  if (Number.isFinite(Number(options.teamSize)) && Number(options.teamSize) > 0) teamSize = Math.max(1, Math.floor(Number(options.teamSize)));
  else if (Number.isFinite(Number(options.crewSize)) && Number(options.crewSize) > 0) teamSize = Math.max(1, Math.floor(Number(options.crewSize)));
  else { const prospective = pickFreeBuildRequestBuilder(room, target); teamSize = prospective ? buildRequestTeamSize(room, prospective) : 1; }
  const compactTooSmall = teamSize >= COMPACT_MIN_TEAM_REFUSAL;
  if (style === 'compact' && compactTooSmall) {
    return { ok: false, teamSize, compactRefused: true, reason: 'The compact 1x2 bunk is too small for a team of ' + teamSize + ': teams of 3 or more must build a larger base. Use ' + tag + ' shed, ' + tag + ' auto or another generated style (generated bases carry at least ' + baseBlueprints.MIN_REQUIRED_FURNACES + ' furnaces, scaled to the crew).' };
  }
  if (room.agents.navigation) return { ok: false, reason: 'This room uses the old test arena. Use a fresh room for construction.' };
  const view = room.worldView;
  if (!view) return { ok: false, reason: 'World view is unavailable.' };
  // Known/provisioned raw sites for Slice B: the observing client supplies the
  // nearby rendered deterministic resources/trees (same allowance as /work).
  // This is not organic discovery (Slice C).
  const supplied = payload.scene && typeof payload.scene === 'object' ? payload.scene : {};
  const regRes = [];
  for (const raw of Array.isArray(supplied.resources) ? supplied.resources.slice(0, MAX_SCENE_ITEMS * 2) : []) {
    if (!raw || typeof raw !== 'object' || !rules.RESOURCE_TYPES[raw.type]) continue;
    const x = Number(raw.x), z = Number(raw.z);
    if (!Number.isFinite(x) || !Number.isFinite(z) || Math.hypot(x - target.x, z - target.z) > BUILD_SCENE_RADIUS) continue;
    const info = view.addResource({ id: raw.id, type: raw.type, x, y: raw.y, z, radius: raw.radius, scale: raw.scale });
    if (info) regRes.push(info);
  }
  const regTrees = [];
  for (const raw of Array.isArray(supplied.trees) ? supplied.trees.slice(0, MAX_SCENE_ITEMS * 3) : []) {
    if (!raw || typeof raw !== 'object') continue;
    const x = Number(raw.x), z = Number(raw.z);
    if (!Number.isFinite(x) || !Number.isFinite(z) || Math.hypot(x - target.x, z - target.z) > BUILD_SCENE_RADIUS) continue;
    const info = view.addTree(raw);
    if (info) regTrees.push(info);
  }
  // Wild hemp: the real cloth source for the required Sleeping Bag (30 cloth
  // = 3 plants x 10). The client reports its rendered nearby bushes with the
  // request (same provisioned-scene allowance as trees/ore, not Slice C).
  const regHemp = [];
  for (const raw of Array.isArray(supplied.hemp) ? supplied.hemp.slice(0, MAX_SCENE_ITEMS) : []) {
    if (!raw || typeof raw !== 'object' || !/^hemp-\d+$/.test(String(raw.id || ''))) continue;
    const hx = Number(raw.x), hz = Number(raw.z);
    if (!Number.isFinite(hx) || !Number.isFinite(hz) || Math.hypot(hx - target.x, hz - target.z) > BUILD_SCENE_RADIUS) continue;
    const info = view.addHemp(raw);
    if (!info) continue;
    regHemp.push(info);
  }
  // Berry bushes are part of the same nearby rendered deterministic scenery
  // (Slice C): register their world records as WORLD scenery, not as a bot
  // source list. Bots still have to perceive and remember them.
  for (const raw of Array.isArray(supplied.berries) ? supplied.berries.slice(0, MAX_SCENE_ITEMS) : []) {
    if (!raw || typeof raw !== 'object') continue;
    const bx = Number(raw.x), bz = Number(raw.z);
    if (!Number.isFinite(bx) || !Number.isFinite(bz) || Math.hypot(bx - target.x, bz - target.z) > BUILD_SCENE_RADIUS) continue;
    view.addBerry(raw);
  }
  // Same radii /basegen uses for live obstacles; these are the nearby rendered
  // resource/tree rows the client reported (world maps may not hold them yet).
  const blockers = regRes.map((r) => ({ x: r.x, z: r.z, radius: 1.0 })).concat(regTrees.map((t) => ({ x: t.x, z: t.z, radius: 1.15 })), regHemp.map((h) => ({ x: h.x, z: h.z, radius: 0.55 })));
  // Same terrain/orientation/obstacle preflight as /basegen: shared finished
  // floor level over up to BASEGEN_MAX_RELIEF of sampled ground relief, deep
  // per-foundation skirts, every entrance's first two rows checked for the
  // 0.55 m step-over, live obstacle checks and anchor slides along the aim.
  // Bot-only fallback chains: a requested normal style is a preference; seed
  // variants are tried, then the chain downgrades toward the compact 1x2
  // (6 m x 3 m) bunk. It never falls back below 1x2 and never considers the
  // sandbox-only 1x1 hut: `auto` ends at compact. For a team of 3+ the compact
  // bunk is excluded from every chain (explicit compact was refused above):
  // only larger generated footprints are tried, else the command fails
  // honestly instead of placing a too-small 2x1 base.
  const botChains = compactTooSmall ? {
    shed: ['shed'],
    lodge: ['lodge'],
    townhouse: ['townhouse', 'lodge'],
    tower: ['tower', 'townhouse', 'lodge'],
    auto: ['auto', 'auto', 'auto', 'shed'],
  } : {
    compact: ['compact'],
    shed: ['shed', 'compact'],
    lodge: ['lodge', 'compact'],
    townhouse: ['townhouse', 'lodge', 'compact'],
    tower: ['tower', 'townhouse', 'lodge', 'compact'],
    auto: ['auto', 'auto', 'auto', 'shed', 'compact'],
  };
  const attemptsByStyle = { auto: 6, shed: 3, lodge: 3, townhouse: 3, tower: 3, compact: 1 };
  let chosen = null, lastFitReason = '';
  const tryFit = (tryStyle, variant) => {
    const variantSeed = variant === 0 ? seed : (seed.slice(0, 72) + '#' + variant);
    let candidate;
    try { candidate = baseBlueprints.generateBlueprint({ style: tryStyle, seed: variantSeed, crewSize: teamSize }); } catch (e) { lastFitReason = (e && e.message) || 'generation failed'; return null; }
    const fitTry = planBlueprintSite(room, candidate, target, client.player, undefined, blockers, { playerLegal: true });
    if (!fitTry.ok) { lastFitReason = fitTry.reason; return null; }
    // A single-storey layout that only fits as a stepped base comes back with
    // its stepped blueprint (blueprint.levels + step walls + region doors).
    return { blueprint: fitTry.blueprint || candidate, fit: fitTry, requestedStyle: style,
      terrainFit: fitTry.stepped ? 'stepped-levels' : (tryStyle === 'compact' ? 'compact-1x2' : 'shared-level') };
  };
  for (const tryStyle of (botChains[style] || (compactTooSmall ? ['shed'] : ['compact']))) {
    const tries = attemptsByStyle[tryStyle] || 1;
    for (let v = 0; v < tries && !chosen; v++) chosen = tryFit(tryStyle, v);
    if (chosen) break;
  }
  if (!chosen) {
    const policy = compactTooSmall
      ? ' A team of ' + teamSize + ' cannot use the compact 1x2 bunk, so only larger generated footprints (with multiple furnaces) were tried; none fits here.'
      : ' (bot bases are >=1x2; the compact 1x2 bunk is the smallest).';
    return { ok: false, teamSize, compactRefused: compactTooSmall, reason: 'No valid bot build site for a ' + style + ' base there: ' + (lastFitReason || 'the terrain does not fit') + '. Aim at a larger open dry patch' + (discovery ? '' : ' near trees, ore and wild hemp') + '.' + policy };
  }
  const blueprint = chosen.blueprint, fit = chosen.fit;
  const actualStyle = blueprint.style;
  const actualSeed = blueprint.seed;
  const demand = construction.blueprintDemand(blueprint);
  if (!demand.ok) return { ok: false, reason: 'This blueprint needs items with no production route: ' + demand.gaps.map((g) => g.item + ' (' + g.reason + ')').join(', ') };
  fit.placement.baseY = fit.baseY;
  const dist = (q) => Math.hypot(q.x - target.x, q.z - target.z);
  const rawItems = Object.keys(demand.rawNeeds || {});
  const sources = { trees: [], resources: [], hemp: [] };
  // Provisioned world truth: the client now sends a wide (180 m) window around
  // the aimed site, so crews can immediately route to the nearest real trees,
  // ore and hemp instead of spending their first quarter-hour searching. If a
  // discovery-mode request genuinely has no registered row for an item, its
  // source list simply omits it and the existing perceived-knowledge search
  // still fills the gap; stricter /buildrequest keeps its honest refusals.
  for (const item of rawItems) {
    if (!(demand.rawNeeds[item] > 0)) continue;
    if (item === 'wood') {
      const live = regTrees.filter((t) => { const s = view.treeState(t.index); return s && s.alive && s.health > 0; }).sort((a, b) => dist(a) - dist(b));
      if (!live.length) { if (discovery) continue; return { ok: false, reason: 'No known live tree within 180 m of that spot. The request only knows the trees the client reported nearby; aim beside trees (this is provisioned knowledge, not Slice C discovery).' }; }
      sources.trees = live.map((t) => t.index);
    } else if (item === 'cloth') {
      const liveHemp = regHemp.filter((h) => { const s = typeof view.hempState === 'function' ? view.hempState(h.id) : null; return s && s.alive; }).sort((a, b) => dist(a) - dist(b));
      if (!liveHemp.length) { if (discovery) continue; return { ok: false, reason: 'No known live hemp within 180 m of that spot. A ' + actualStyle + ' needs raw cloth for the required Sleeping Bag (30 cloth = 3 wild hemp plants x 10). Aim beside hemp bushes; the client reports its nearby hemp scene (provisioned knowledge, not Slice C discovery).' }; }
      sources.hemp = liveHemp.map((h) => h.id);
    } else {
      const matches = regRes.filter((r) => { const def = rules.RESOURCE_TYPES[r.type]; const s = view.resourceState(r.id); return def && def.rewards[item] > 0 && s && s.alive && s.health > 0; }).sort((a, b) => dist(a) - dist(b));
      if (!matches.length) { if (discovery) continue; return { ok: false, reason: 'No known live resource node yielding ' + item + ' within 180 m. A ' + actualStyle + ' needs raw: ' + rawItems.join(', ') + '. Stand near the matching ore boulders and retry.' }; }
      for (const m of matches) if (!sources.resources.includes(m.id)) sources.resources.push(m.id);
    }
  }
  return { ok: true, style: actualStyle, requestedStyle: style, seed: actualSeed, target, blueprint, demand, fit, sources, blockers, regRes, regTrees, regHemp, teamSize, compactAllowed: !compactTooSmall };
}

// Generate a blueprint project with aim/scene provision and terrain preflight,
// and assign it to an EXISTING ordinary bot through the normal ConstructionRuntime
// ledger / JobBoard / WorkerRunner route. Never spawns a bot, never materialises
// a piece, never stocks materials.
function buildRequestCommand(room, client, args, payload) {
  const fail = (text) => { systemMessage(room, client, text); return { handled: true, command: 'buildrequest', ok: false, reason: text, message: text }; };
  // Ordinary /buildrequest builders start with ONLY the shared rock + torch
  // starter kit; stone tools are crafted by the builder itself in bootstrap.
  const holdsStarterTools = (rec) => Array.isArray(rec && rec.inventory) && ['rock', 'torch'].every((id) => rec.inventory.some((s) => s && s.id === id && s.count > 0));
  // Honest early bot-availability check: a request must never depend on
  // spawning (or on a supplied scene) just to discover there is nobody to do
  // the work. Help and invalid-style parsing still go through the shared path.
  const preParts = String(args || '').trim().split(/\s+/).filter(Boolean);
  const preStyle = (preParts[0] || 'auto').toLowerCase();
  if (preStyle !== 'help' && preStyle !== '?' && baseBlueprints.BOT_STYLES.includes(preStyle)) {
    const preBots = [...room.agents.bots.values()];
    const preLiving = preBots.filter((rec) => rec.player && rec.player.alive !== false && rec.player.health > 0);
    const preReady = preLiving.filter(holdsStarterTools);
    const siteBusyIds = (s) => (Array.isArray(s.crew) && s.crew.length ? s.crew : [s.owner]);
    const preBusy = new Set(room.agents.constructions.list().filter((s) => s.status !== 'complete').flatMap(siteBusyIds));
    if (!preBots.length) return fail('No existing bot is available for /buildrequest. Spawn a bot first (for example /spawnbot or /work), then aim at open ground and retry. /buildrequest never spawns a builder.');
    if (!preReady.length) return fail('No existing living bot carries the ordinary Rock + Torch starter kit. Spawn one with /spawnbot first; /buildrequest will not spawn or equip a builder for you (ordinary builders must bootstrap Stone Axe + Stone Pickaxe themselves).');
    if (!preReady.some((rec) => !preBusy.has(rec.id))) return fail('Every existing bot with starter tools already owns an active or paused construction site. Stop or finish a site first (/buildstatus, /buildstop), or spawn another ordinary bot.');
  }
  const plan = prepareBlueprintCommand(room, client, args, payload);
  if (!plan.ok) return fail(plan.reason);
  if (plan.help) { systemMessage(room, client, plan.message); return { handled: true, command: 'buildrequest', ok: true, help: true, message: plan.message }; }
  const { style, seed, target, blueprint, demand, fit, sources } = plan;
  const allBots = [...room.agents.bots.values()];
  const living = allBots.filter((rec) => rec.player && rec.player.alive !== false && rec.player.health > 0);
  const ordinary = living.filter(holdsStarterTools);
  const activeOwners = new Set(room.agents.constructions.list().filter((s) => s.status !== 'complete').flatMap((s) => (Array.isArray(s.crew) && s.crew.length ? s.crew : [s.owner])));
  const free = ordinary.filter((rec) => !activeOwners.has(rec.id));
  if (!allBots.length) return fail('No existing bot is available for /buildrequest. Spawn a bot first (for example /spawnbot or /work), then aim at open ground and retry. /buildrequest never spawns a builder.');
  if (!ordinary.length) return fail('No existing living bot carries the ordinary Rock + Torch starter kit. Spawn one with /spawnbot first; /buildrequest will not spawn or equip a builder for you (ordinary builders must bootstrap Stone Axe + Stone Pickaxe themselves).');
  if (!free.length) return fail('Every existing bot with starter tools already owns an active or paused construction site. Stop or finish a site first (/buildstatus, /buildstop), or spawn another ordinary bot.');
  const busyScore = (rec) => ((room.agents.actions.isBusy(rec.id) || room.agents.worker.isActive(rec.id) || (room.agents.tactics && room.agents.tactics.fighters.has(rec.id))) ? 1 : 0);
  free.sort((a, b) => busyScore(a) - busyScore(b) || Math.hypot(a.player.x - target.x, a.player.z - target.z) - Math.hypot(b.player.x - target.x, b.player.z - target.z) || a.id.localeCompare(b.id));
  const builder = free[0];
  const seq = room._buildRequestSeq = (room._buildRequestSeq || 0) + 1;
  // Slice C: the nearby scene is registered as WORLD scenery only (above).
  // The site gets no preconfigured source list; the builder must perceive,
  // remember, claim and reacquire its own raw targets.
  const started = room.createConstructionSite({ name: 'Build request ' + style + ' #' + seq, owner: builder.id, blueprint, placement: fit.placement, sources: {}, speed: 2.8, origin: 'buildrequest', temporary: false, requestedBy: client.id });
  if (!started.ok) return fail('Could not create the construction request: ' + started.reason);
  room._lastConstructionSiteId = started.siteId;
  const snap = started.snapshot;
  const message = 'Build request [' + seq + '] started: ' + snap.title + ' (' + snap.style + ', seed ' + seed + ', ' + snap.progress.partsTotal + ' pieces + ' + snap.progress.slotsTotal + ' required deployables including a Sleeping Bag + Tool Cupboard + a real Code Lock on every door; >=1x2 footprint). Assigned existing ordinary bot ' + builder.player.name + ' (' + builder.id + ') through the normal work-order ledger; no bot was spawned and nothing is built or stocked yet. It starts with only the Rock + Torch starter kit: first a rock-only bootstrap (17 tree hits -> 425 wood, 6 stone-node hits -> 214 stone), then it crafts and equips Stone Axe + Stone Pickaxe and gathers the rest with those stone tools. It knows ' + sources.trees.length + ' tree(s), ' + sources.resources.length + ' resource node(s) and ' + sources.hemp.length + ' hemp plant(s). Raw demand: ' + Object.entries(demand.rawNeeds).map(([k, v]) => k + ' ' + v).join(', ') + ' (total harvest incl. bootstrap: wood ' + demand.bootstrap.wood.hits + ' rock tree hits + ' + demand.harvest.wood.hits + ' stone-axe tree hits, stone ' + demand.bootstrap.stone.hits + ' rock node hits + ' + demand.harvest.stone.hits + ' stone-pickaxe hits, cloth ' + demand.harvest.cloth.hempPlants + ' hemp plants). Watch it choose work: /buildstatus ' + started.siteId + '. /buildstop ' + started.siteId + ' pauses the site.';
  systemMessage(room, null, message, true);
  room.agents.record('command:buildrequest', { by: client.id, siteId: started.siteId, botId: builder.id, style, seed, rawNeeds: demand.rawNeeds, sources: {}, bootstrap: demand.bootstrap, harvest: demand.harvest });
  return { handled: true, command: 'buildrequest', ok: true, seq, siteId: started.siteId, botId: builder.id, style, requestedStyle: plan.requestedStyle || style, seed, blueprint, placement: fit.placement, snapshot: snap, message };
}

// Slice D.5 work crews: ONE aimed site, ALL available ordinary starter bots as
// a crew. Unlike /buildrequest, the site does not need trees/ore/hemp nearby;
// every member is issued the crew field kit (stone axe + stone pickaxe +
// reusable build plan) so building starts immediately; the aimed site's wide
// 180 m world-truth window seeds nearest-first batch gathering, with real
// perception/search as fallback. All crew members gather, haul, craft
// and install through the ordinary ConstructionRuntime ledger.
const GROUP_BUILD_USAGE = 'Slice D.5 work crews: /groupbuild [compact|shed|lodge|townhouse|tower|auto] [seed] - aim at open dry ground. Assigns ALL available ordinary starter bots (Rock + Torch, not already in another active crew, not tactical fighters or busy with another job) as one crew on a seeded, terrain-fitted >=1x2 blueprint. No trees, ore or hemp are required near the site: each member is issued the crew field kit (Stone Axe + Stone Pickaxe + reusable build plan) from the crew locker, and the crew uses the aimed site\'s provisioned 180 m world-truth window (with real perception/search fallback) to gather in nearest-first batches and build incrementally: foundations/chest/furnace first, entrance doorway + door as soon as that wall stands, then the rest as materials arrive; every installed furnace smelts its share in parallel. /buildstatus [siteId] shows crew roles/state; /buildstop [siteId|all] pauses every member\'s orders. Every crew member gets their own Sleeping Bag and every built door gets a real code lock (one code_lock item each). The 1x1 hut stays sandbox-only.';

function groupBuildCommand(room, client, args, payload, options = {}) {
  const fail = (text) => { systemMessage(room, client, text); return { handled: true, command: 'groupbuild', ok: false, reason: text, message: text }; };
  // `/groupbuild ... team:<id>` and `/teambuild <teamId> ...` reuse this whole
  // crew flow with one team filter; the token is stripped before blueprint
  // argument parsing so style/seed keep their normal positions.
  let rawArgs = String(args || '');
  let teamFilter = options.teamId ? String(options.teamId) : null;
  const rawTokens = rawArgs.trim().split(/\s+/).filter(Boolean);
  if (!teamFilter) {
    const teamToken = rawTokens.find((t) => /^team:/i.test(t));
    if (teamToken) {
      teamFilter = teamToken.slice(5);
      if (!/^[A-Za-z0-9_-]{1,24}$/.test(teamFilter)) return fail('Bad team filter "' + teamFilter + '". Use team:<1-24 letters, digits, _ or ->.');
      rawArgs = rawTokens.filter((t) => t !== teamToken).join(' ');
    }
  }
  const preParts = rawArgs.trim().split(/\s+/).filter(Boolean);
  const preStyle = (preParts[0] || 'auto').toLowerCase();
  if (preStyle === 'help' || preStyle === '?') { systemMessage(room, client, GROUP_BUILD_USAGE); return { handled: true, command: 'groupbuild', ok: true, help: true, message: GROUP_BUILD_USAGE }; }
  const holdsStarterTools = (rec) => Array.isArray(rec && rec.inventory) && ['rock', 'torch'].every((id) => rec.inventory.some((s) => s && s.id === id && s.count > 0));
  const allBots = [...room.agents.bots.values()];
  const living = allBots.filter((rec) => rec.player && rec.player.alive !== false && rec.player.health > 0);
  const ordinaryAll = living.filter(holdsStarterTools);
  const ordinary = teamFilter ? ordinaryAll.filter((rec) => String(rec.player.teamId || 'neutral') === teamFilter) : ordinaryAll;
  if (!allBots.length) return fail('No existing bot is available for /groupbuild. Spawn ordinary bots with /spawnbot first (Rock + Torch starter kit), then aim at open ground and retry.');
  if (!ordinary.length) return fail(teamFilter ? 'No existing living ordinary Rock + Torch starter bot belongs to team "' + teamFilter + '". Assign bots with /team <botId> ' + teamFilter + ' or spawn fresh bots with /spawnbot.' : 'No existing living bot carries the ordinary Rock + Torch starter kit. Spawn bots with /spawnbot first; /groupbuild never spawns or equips a crew.');
  const crewBusy = new Set();
  for (const s of room.agents.constructions.list()) {
    if (s.status === 'complete') continue;
    for (const id of (Array.isArray(s.crew) && s.crew.length ? s.crew : [s.owner])) crewBusy.add(id);
  }
  const tactics = room.agents.tactics, discovery = room.agents.discovery;
  const skipped = [];
  const eligible = [];
  for (const rec of ordinary) {
    if (crewBusy.has(rec.id)) { skipped.push({ botId: rec.id, reason: 'already_in_crew' }); continue; }
    if (tactics && tactics.fighters && tactics.fighters.has(rec.id)) { skipped.push({ botId: rec.id, reason: 'tactical_fighter' }); continue; }
    const selfWork = discovery && typeof discovery.hasSelfDirectedWork === 'function' && discovery.hasSelfDirectedWork(rec.id);
    if (!selfWork) {
      const task = room.botTask(rec.id);
      if (task && (task.status === 'running' || task.status === 'interrupted')) { skipped.push({ botId: rec.id, reason: 'busy_job' }); continue; }
      if (room.agents.actions.isBusy(rec.id)) { skipped.push({ botId: rec.id, reason: 'busy_action' }); continue; }
    }
    eligible.push(rec);
  }
  if (!eligible.length) return fail('No free ordinary starter bot is available for /groupbuild: all are already in an active crew/site, are tactical fighters, or are busy with another job. Finish or stop that work, or spawn fresh bots with /spawnbot.');
  // Base-size policy: the crew count is this command's team size; a team-
  // filtered build (/teambuild, /groupbuild team:<id>) also counts every living
  // bot on that team, so a 3+ bot team never gets the compact 2x1 bunk even
  // when one member is busy. The same team size scales the furnace count.
  const crewCount = Math.min(eligible.length, construction.MAX_CREW || 16);
  const teamSize = Math.max(crewCount, teamFilter ? livingTeamSize(room, teamFilter) : 1);
  const plan = prepareBlueprintCommand(room, client, rawArgs, payload, { tag: options.tag || '/groupbuild', discovery: true, teamSize, crewSize: teamSize });
  if (!plan.ok) return fail(plan.reason);
  if (plan.help) { systemMessage(room, client, plan.message); return { handled: true, command: 'groupbuild', ok: true, help: true, message: plan.message }; }
  const { style, seed, target, blueprint, fit, sources } = plan;
  const dist = (rec) => Math.hypot(rec.player.x - target.x, rec.player.z - target.z);
  eligible.sort((a, b) => dist(a) - dist(b) || a.id.localeCompare(b.id));
  const crew = eligible.slice(0, construction.MAX_CREW || 16);
  const leader = crew[0];
  // Crew field kit: a work crew clocks in equipped like a prepared builder,
  // not six players separately punching trees for a quarter of an hour. Each
  // member who lacks them is issued the reusable build plan + stone axe +
  // stone pickaxe from the crew locker before the first order; solo
  // /buildrequest builders and combat bots still start from Rock + Torch and
  // bootstrap with the real recipes. The tools remain ordinary inventory items
  // that are equipped/used through the normal WorkerRunner/ActionRuntime path.
  const crewKit = [];
  if (!options.noCrewKit) {
    for (const r of crew) {
      const issued = [];
      for (const item of ['stone_axe', 'stone_pickaxe', 'build_plan']) {
        if (countInventory(r, item) < 1) { addInventory(r, item, 1); issued.push(item); }
      }
      if (issued.length) crewKit.push({ botId: r.id, items: issued });
    }
  }
  const seq = room._groupBuildSeq = (room._groupBuildSeq || 0) + 1;
  const started = room.createConstructionSite({ name: 'Crew build ' + style + ' #' + seq, owner: leader.id, crew: crew.map((r) => r.id), blueprint, placement: fit.placement, sources, speed: 2.8, origin: 'groupbuild', temporary: false, requestedBy: client.id });
  if (!started.ok) return fail('Could not create the crew construction request: ' + started.reason);
  room._lastConstructionSiteId = started.siteId;
  const yielded = discovery && typeof discovery.yieldToCrew === 'function' ? discovery.yieldToCrew(crew.map((r) => r.id), 'groupbuild') : [];
  // Let every member immediately perceive the world truth registered by this
  // command (32 m LOS): if trees/nodes are genuinely visible from where they
  // stand they can start bootstrapping at once instead of first taking a
  // search hop; if there is nothing visible they will search as usual.
  if (room.agents.knowledge) for (const r of crew) { try { room.agents.knowledge.observe(r.id); } catch (e) { /* perception must never break a command */ } }
  const crewDemand = construction.blueprintDemand(blueprint, crew.length, { crewKit: !options.noCrewKit });
  const rawText = Object.entries(crewDemand.rawNeeds || {}).map(([k, v]) => k + ' ' + v).join(', ');
  const crewList = crew.map((r, i) => r.player.name + ' (' + r.id + (i === 0 ? ' lead' : '') + ')').join(', ');
  const skippedText = skipped.length ? ' Skipped ' + skipped.length + ' non-free bot(s): ' + skipped.map((s) => s.botId + ' (' + s.reason + ')').join(', ') + '.' : '';
  const message = 'Group build [' + seq + '] started: ' + started.snapshot.title + ' (' + started.snapshot.style + ', seed ' + seed + ', ' + started.snapshot.progress.partsTotal + ' pieces + ' + started.snapshot.progress.slotsTotal + ' required deployables, including one Sleeping Bag per crew member and a real code lock on every door). Crew of ' + crew.length + ': ' + crewList + '.' + (teamFilter ? ' Team filter: ' + teamFilter + '.' : '') + (crewKit.length ? ' Crew field kit issued: ' + crewKit.length + ' member(s) received the reusable build plan + stone axe + stone pickaxe from the crew locker.' : ' Crew already carries its field kit.') + ' The crew builds incrementally from the aimed site\'s provisioned world-truth window (up to 180 m): foundations/chest/furnace first, entrance doorway + door as soon as that wall stands, then the rest as materials arrive; metal is smelted in parallel across every installed furnace. Raw demand for this crew (after issued kits): ' + rawText + '. Watch them choose work: /buildstatus ' + started.siteId + '. /buildstop ' + started.siteId + ' pauses the site. ' + yielded.filter((y) => y.cancelled).length + ' self-directed explore job(s) were yielded to the crew.' + skippedText;
  systemMessage(room, null, message, true);
  room.agents.record('command:groupbuild', { by: client.id, siteId: started.siteId, leaderId: leader.id, crew: crew.map((r) => r.id), teamFilter, style, seed, rawNeeds: crewDemand.rawNeeds, sources, crewKit, skipped });
  return { handled: true, command: 'groupbuild', ok: true, seq, siteId: started.siteId, leaderId: leader.id, crew: crew.map((r) => r.id), teamFilter, botId: leader.id, style, requestedStyle: plan.requestedStyle || style, seed, blueprint, placement: fit.placement, snapshot: started.snapshot, skipped, crewKit, message };
}

function teamBuildCommand(room, client, args, payload) {
  const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
  const teamId = parts.shift() || '';
  if (!/^[A-Za-z0-9_-]{1,24}$/.test(teamId) || teamId === 'neutral') {
    const message = 'Usage: /teambuild <teamId> [compact|shed|lodge|townhouse|tower|auto] [seed] - aim at open dry ground. Same as /groupbuild, but only for ordinary starter bots on that team.';
    systemMessage(room, client, message);
    return { handled: true, command: 'teambuild', ok: false, reason: 'usage', message };
  }
  const res = groupBuildCommand(room, client, parts.join(' '), payload, { teamId, tag: '/teambuild' });
  return { ...res, command: 'teambuild' };
}

function buildStatusCommand(room, client, args, payload = {}) {
  let id = String(args || '').trim();
  if (!id) id = room._lastConstructionSiteId || (room.agents.constructions.list().slice(-1)[0] || {}).id || '';
  // After a server restart the derived WorldView catalog is empty. The real
  // browser scene sent with this command can re-register metadata ONLY for
  // this site's already-known source IDs/indices (same provisioned-scene
  // allowance as /buildrequest; no new site is discovered or added).
  const site = id ? room.agents.constructions.get(id) : null;
  const scene = payload && payload.scene && typeof payload.scene === 'object' ? payload.scene : null;
  let refreshed = 0;
  if (site && scene) {
    const view = room.worldView, cat = site.sourceCatalog || (site.sourceCatalog = { trees: [], resources: [], hemp: [] });
    if (!Array.isArray(cat.hemp)) cat.hemp = [];
    const knownTree = new Set(site.sources.trees.map(Number)), knownRes = new Set(site.sources.resources.map(String)), knownHemp = new Set((site.sources.hemp || []).map(String));
    for (const raw of Array.isArray(scene.trees) ? scene.trees.slice(0, MAX_SCENE_ITEMS * 2) : []) {
      if (!raw || !knownTree.has(Number(raw.index)) || view.treeCatalog.has(Number(raw.index))) continue;
      const info = view.addTree(raw);
      if (info) { cat.trees = (cat.trees || []).filter((t) => Number(t.index) !== info.index).concat([info]); refreshed++; }
    }
    for (const raw of Array.isArray(scene.resources) ? scene.resources.slice(0, MAX_SCENE_ITEMS * 2) : []) {
      if (!raw || !knownRes.has(String(raw.id)) || view.resourceCatalog.has(String(raw.id))) continue;
      const info = view.addResource(raw);
      if (info) { cat.resources = (cat.resources || []).filter((t) => t.id !== info.id).concat([info]); refreshed++; }
    }
    for (const raw of Array.isArray(scene.hemp) ? scene.hemp.slice(0, MAX_SCENE_ITEMS) : []) {
      if (!raw || !knownHemp.has(String(raw.id))) continue;
      const already = view.hempCatalog.get(String(raw.id));
      if (already) {
        // Hemp identity can already be restored from the saved world.hemp
        // records (older saves without a sourceCatalog): make sure the row is
        // saved back into the site catalog even though nothing new was added.
        if (!cat.hemp.some((h) => h && h.id === already.id)) cat.hemp.push({ ...already });
        continue;
      }
      const info = view.addHemp(raw);
      if (info) {
        cat.hemp = (cat.hemp || []).filter((h) => h.id !== info.id).concat([info]); refreshed++;
      }
    }
  }
  const d = id ? room.describeConstructionSite(id) : null;
  const message = d ? d.text + (refreshed ? ' Refreshed ' + refreshed + ' known source row(s) from the nearby browser scene.' : '') : 'No construction site "' + (id || '') + '". Aim at open ground and try /buildrequest compact after spawning an ordinary bot with /spawnbot.';
  systemMessage(room, client, message);
  return { handled: true, command: 'buildstatus', ok: !!d, siteId: id || null, message, snapshot: d ? d.snapshot : null };
}

function buildStopCommand(room, client, args) {
  const token = String(args || '').trim();
  const ids = token && token !== 'all' ? [token] : room.agents.constructions.list().map((s) => s.id);
  const stopped = [];
  for (const id of ids) { const res = room.stopConstructionSite(id, 'buildstop'); if (res.ok) stopped.push(id); }
  const message = stopped.length ? 'Stopped construction work for site(s): ' + stopped.join(', ') + '. Installed pieces and delivered stock stay physically where they are.' : 'No matching construction site to stop.';
  systemMessage(room, client, message);
  return { handled: true, command: 'buildstop', ok: stopped.length > 0, stopped, message };
}

// Operator management. The caller has already passed the operator-only gate in
// handleChatCommand (any operator can grant/revoke any player by stable id).
function operatorCommand(room, client, args) {
  const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
  const sub = (parts[0] || 'list').toLowerCase();
  if (sub === 'list') {
    const rows = typeof room.operatorList === 'function' ? room.operatorList() : [];
    const text = rows.length
      ? 'Players (' + rows.length + '): ' + rows.map((r) => r.name + ' [' + r.id + '] ' + (r.operator ? 'OPERATOR' : 'regular')
        + (r.online ? ' · online' : ' · offline') + (r.explicit ? ' · explicit' : ' · local default')).join('; ')
      : 'No player profiles in this room yet.';
    systemMessage(room, client, text);
    return { handled: true, command: 'operator', ok: true, action: 'list', players: rows, message: text };
  }
  if (sub === 'grant' || sub === 'revoke') {
    const target = parts[1] || '';
    if (!target) {
      const message = 'Usage: /operator ' + sub + ' <playerId>. Use /operator list to see stable player IDs.';
      systemMessage(room, client, message);
      return { handled: true, command: 'operator', ok: false, reason: 'usage', message };
    }
    const on = sub === 'grant';
    const res = room.setOperator(target, on, { explicit: true });
    if (!res.ok) {
      const message = 'No player with ID "' + cleanText(target, 40, '') + '". Use /operator list to see stable player IDs.';
      systemMessage(room, client, message);
      return { handled: true, command: 'operator', ok: false, reason: 'unknown_player', message };
    }
    const message = (on ? 'Granted operator to ' : 'Revoked operator from ') + res.name + ' (' + res.id + ')'
      + (res.online ? '.' : ' (offline; applies when they reconnect).');
    systemMessage(room, client, message);
    room.agents.record('command:operator', { by: client.id, action: sub, targetId: res.id, operator: res.operator });
    return { handled: true, command: 'operator', ok: true, action: sub, targetId: res.id, operator: res.operator, message };
  }
  const message = 'Usage: /operator list | grant <playerId> | revoke <playerId>. IDs are stable; names are display-only.';
  systemMessage(room, client, message);
  return { handled: true, command: 'operator', ok: false, reason: 'usage', message };
}

// `/stopserver` - operator-only (the shared slash-command gate already ran).
// Replies privately first, then asks the owning app server to schedule its
// real graceful shutdown (server.js CLI -> server.dustShutdown()), which
// flushes the complete world synchronously, closes WS/HTTP and exits 0. Rooms
// without that callback (plain `new Room()` unit tests, embeds that never
// installed one) NEVER exit the process: they get a clear "unavailable"
// result and an honest private reply.
function stopServerCommand(room, client, args) {
  const request = typeof room.requestServerShutdown === 'function' ? room.requestServerShutdown : null;
  // Some embeds expose the room hook but have no live shutdown handler installed
  // yet (app.js exposes `hasServerShutdown` to report that without scheduling).
  const available = !!request && (typeof room.hasServerShutdown !== 'function' || room.hasServerShutdown());
  if (!available) {
    const message = 'Server shutdown is not available in this room: no shutdown handler is attached, so nothing was stopped.';
    systemMessage(room, client, message);
    return { handled: true, command: 'stopserver', ok: false, reason: 'shutdown_unavailable', message };
  }
  const text = 'Server shutting down: world state is being saved and the server will stop now.';
  systemMessage(room, client, text);
  let res = null;
  try { res = request({ by: client.id, name: (client.player && client.player.name) || client.name || '', delayMs: STOP_SERVER_REPLY_DELAY_MS }); }
  catch (e) { res = { ok: false, reason: 'shutdown_failed', error: e && e.message }; }
  if (!res || res.ok === false) {
    const reason = (res && res.reason) || 'shutdown_failed';
    const message = 'Server shutdown could not be scheduled (' + reason + '); the server is still running.';
    systemMessage(room, client, message);
    return { handled: true, command: 'stopserver', ok: false, reason, message };
  }
  if (room.agents && typeof room.agents.record === 'function') room.agents.record('command:stopserver', { by: client.id, delayMs: STOP_SERVER_REPLY_DELAY_MS });
  return { handled: true, command: 'stopserver', ok: true, scheduled: true, delayMs: STOP_SERVER_REPLY_DELAY_MS, message: text };
}

// Slice C: register the client's nearby rendered deterministic scenery as WORLD
// truth only. No source list is handed to any bot; the bot must perceive it.
function registerExploreScene(room, scene, target) {
  const view = room.worldView;
  if (!view || !scene || typeof scene !== 'object' || !target) return { resources: 0, trees: 0, hemp: 0, berries: 0 };
  const out = { resources: 0, trees: 0, hemp: 0, berries: 0 };
  const near = (x, z, r) => Number.isFinite(x) && Number.isFinite(z) && Math.hypot(x - target.x, z - target.z) <= r;
  for (const raw of Array.isArray(scene.resources) ? scene.resources.slice(0, MAX_SCENE_ITEMS * 2) : []) {
    if (!raw || typeof raw !== 'object' || !rules.RESOURCE_TYPES[raw.type]) continue;
    const x = Number(raw.x), z = Number(raw.z);
    if (!near(x, z, 64)) continue;
    if (view.addResource(raw)) out.resources++;
  }
  for (const raw of Array.isArray(scene.trees) ? scene.trees.slice(0, MAX_SCENE_ITEMS * 2) : []) {
    if (!raw || typeof raw !== 'object') continue;
    if (!near(Number(raw.x), Number(raw.z), 72)) continue;
    if (view.addTree(raw)) out.trees++;
  }
  for (const raw of Array.isArray(scene.hemp) ? scene.hemp.slice(0, MAX_SCENE_ITEMS) : []) {
    if (!raw || typeof raw !== 'object') continue;
    if (!near(Number(raw.x), Number(raw.z), 64)) continue;
    if (view.addHemp(raw)) out.hemp++;
  }
  for (const raw of Array.isArray(scene.berries) ? scene.berries.slice(0, MAX_SCENE_ITEMS) : []) {
    if (!raw || typeof raw !== 'object') continue;
    if (!near(Number(raw.x), Number(raw.z), 72)) continue;
    if (typeof view.addBerry === 'function' && view.addBerry(raw)) out.berries++;
  }
  return out;
}

// `/explore [on|off] [botId|all]` starts or stops Slice C self-directed work for
// ordinary bots. The nearby scene is registered as world truth first so a bot
// at the command target has real scenery to perceive (never a source list).
function exploreCommand(room, client, args, payload = {}) {
  const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
  let on = true, selector = 'all';
  if (parts[0] === 'off' || parts[0] === 'on') { on = parts[0] === 'on'; selector = parts[1] || 'all'; }
  else if (parts[0]) selector = parts[0];
  const all = [...room.agents.bots.values()].filter((rec) => rec.player && rec.player.alive !== false && rec.player.health > 0);
  let targets = selector === 'all' ? all : all.filter((rec) => rec.id === selector);
  if (!targets.length) {
    const message = 'Usage: /explore [on|off] [botId|all]. No living ordinary bot matched "' + cleanText(selector, 40, '') + '".';
    systemMessage(room, client, message);
    return { handled: true, command: 'explore', ok: false, reason: 'no_bot', message };
  }
  let scene = null;
  if (payload && payload.scene && payload.target) scene = registerExploreScene(room, payload.scene, { x: Number(payload.target[0]), z: Number(payload.target[2]) });
  // Self-directed movement uses the same shared mover as every other ordinary
  // bot activity; a freshly spawned ordinary room may not have opted in yet.
  if (on && room.agents && room.agents.activities && !room.agents.activities.enabled && typeof room.enableActivities === 'function') room.enableActivities();
  for (const rec of targets) room.agents.discovery.setAutonomous(rec.id, on);
  const ids = targets.map((rec) => rec.id).join(', ');
  const message = (on ? 'Self-directed discovery ON for ' : 'Self-directed discovery OFF for ') + ids + '. '
    + (scene ? 'Registered nearby world scenery: ' + scene.trees + ' trees, ' + scene.resources + ' resource nodes, ' + scene.hemp + ' hemp, ' + scene.berries + ' berry bushes. ' : '')
    + (on ? 'The bot perceives, remembers, claims a utility-chosen target, forages/eats real berries and pre-empts work at low needs; inspect with /knowledge ' + targets[0].id + '.' : 'Workers already running are not cancelled.');
  systemMessage(room, client, message);
  room.agents.record('command:explore', { by: client.id, on, bots: targets.map((rec) => rec.id) });
  return { handled: true, command: 'explore', ok: true, on, botIds: targets.map((rec) => rec.id), scene, message };
}

// `/knowledge [botId]` shows the bot's own + team beliefs and current
// discovery/survival state so an observer can compare belief to world truth.
function knowledgeCommand(room, client, args) {
  const id = String(args || '').trim();
  const bots = [...room.agents.bots.values()].filter((rec) => rec.player && rec.player.alive !== false && rec.player.health > 0);
  let rec = id ? bots.find((b) => b.id === id) : null;
  if (!rec && !id && bots.length) rec = bots.slice().sort((a, b) => Math.hypot(a.player.x - client.player.x, a.player.z - client.player.z) - Math.hypot(b.player.x - client.player.x, b.player.z - client.player.z))[0];
  if (!rec) {
    const message = 'Knowledge: no matching living bot' + (id ? ' "' + cleanText(id, 40, '') + '"' : '') + '. Usage: /knowledge [botId].';
    systemMessage(room, client, message);
    return { handled: true, command: 'knowledge', ok: false, reason: 'no_bot', message };
  }
  const k = room.agents.knowledge.snapshot(rec.id), d = room.agents.discovery.snapshot();
  const db = d.bots.find((b) => b.botId === rec.id) || null;
  const defenseSnap = room.agents.defense ? room.agents.defense.snapshot() : null;
  const ds = defenseSnap ? defenseSnap.states.find((s) => s.botId === rec.id) || null : null;
  const tactical = room.agents.tactics ? room.agents.tactics.get(rec.id) : null;
  const c = k.counts.self || {};
  const countsText = ['resource', 'tree', 'hemp', 'berry', 'structure'].map((kind) => kind + ' ' + (c[kind] || 0)).join(', ');
  const fresh = k.fresh.slice(0, 5).map((r) => r.key + '@' + Math.round(r.ageMs / 1000) + 's').join('; ') || 'none';
  const text = 'Knowledge [' + rec.id + '] ' + rec.player.name + ': hunger ' + k.hunger + ', water ' + k.water + ', carried berries ' + k.berries
    + '; autonomy ' + (db && db.autonomous ? 'ON' : 'off') + '; sightings ' + countsText
    + (db && db.search ? '; searching (' + db.search.reason + (db.search.item ? ':' + db.search.item : '') + ') toward ' + Math.round(db.search.goal.x) + ',' + Math.round(db.search.goal.z) : '')
    + (db && db.job ? '; utility job ' + db.job.item + ' (' + db.job.key + ', utility ' + db.job.utility + ')' : '')
    + (db && db.survival ? '; eating (' + db.survival.eaten + ' berries)' : '')
    + (ds ? '; defending (' + ds.mode + ', threat ' + ds.threatId + (ds.pausedWorker ? ', work paused' : '') + ')' : '')
    + (tactical && tactical.autoDefense ? '; auto-armed defender (' + tactical.weapon + ', ' + tactical.status + ')' : '')
    + '; active claims ' + k.claims.length + '; failed trips ' + k.failures.length + '; freshest beliefs: ' + fresh + '.';
  systemMessage(room, client, text);
  return { handled: true, command: 'knowledge', ok: true, message: text, snapshot: k, discovery: db, defense: ds };
}

// `/team <botId> <teamId>` reassigns an existing bot's replicated team so two
// ordinary groups can live in one room. `/strategy` is the Slice E observer and
// operator surface: group beliefs, scouting orders, strategy decisions and
// adaptive raid status all come from the real StrategyRuntime state.
const STRATEGY_USAGE = 'Usage: /strategy [status [teamId]] | /strategy auto <teamId> on|off | /strategy scout <teamId> [targetTeamId] [trips] | /strategy raid <teamId> <targetTeamId> [acceptedRisk] | /strategy decide <teamId> | /strategy standdown <teamId>.';
// `/jobs [teamId]` - inspected live post-build TeamSteward job board: active
// short jobs (food, furnace running/collect, gather ore/wood, deliver, craft
// gunpowder/ammo/uzi) and the live stock/needs that generated them.
function jobsCommand(room, client, args) {
  const steward = room.agents && room.agents.steward;
  if (!steward) { const message = 'Team steward runtime is unavailable in this room.'; systemMessage(room, client, message); return { handled: true, command: 'jobs', ok: false, reason: 'unavailable', message }; }
  const team = String(args || '').trim().split(/\s+/).filter(Boolean)[0];
  const text = steward.format(team ? team.toLowerCase() : null);
  systemMessage(room, client, text);
  return { handled: true, command: 'jobs', ok: true, team: team || null, message: text, snapshot: steward.snapshot() };
}

function teamCommand(room, client, args) {
  const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length !== 2) {
    const message = 'Usage: /team <botId> <teamId> - reassign an existing bot to a 1-24 character team id (letters, digits, _ or -).';
    systemMessage(room, client, message);
    return { handled: true, command: 'team', ok: false, reason: 'usage', message };
  }
  const res = room.setBotTeam(parts[0], parts[1]);
  if (!res.ok) {
    const message = res.reason === 'unknown_bot' ? 'Unknown bot "' + parts[0] + '". Use /buildstatus or /knowledge to find a bot id.' : 'Bad team id "' + parts[1] + '". Use 1-24 letters, digits, _ or -.';
    systemMessage(room, client, message);
    return { handled: true, command: 'team', ok: false, reason: res.reason, message };
  }
  const message = 'Reassigned ' + res.name + ' (' + res.botId + ') to team "' + res.teamId + '".';
  systemMessage(room, client, message);
  return { handled: true, command: 'team', ok: true, botId: res.botId, teamId: res.teamId, message };
}

function strategyCommand(room, client, args) {
  const strategy = room.agents && room.agents.strategy;
  if (!strategy) { const message = 'Strategy runtime is unavailable in this room.'; systemMessage(room, client, message); return { handled: true, command: 'strategy', ok: false, reason: 'unavailable', message }; }
  const tokens = String(args || '').trim().split(/\s+/).filter(Boolean);
  const sub = (tokens[0] || 'status').toLowerCase();
  const send = (res) => {
    const message = res && res.message ? res.message : (res && res.text) || 'No strategy state.';
    systemMessage(room, client, message);
    return { handled: true, command: 'strategy', ...res, message };
  };
  if (sub === 'status' || sub === 'beliefs') {
    const teamId = tokens[1] ? tokens[1].toLowerCase() : '';
    if (teamId) {
      const res = strategy.describe(teamId);
      if (!res) return send({ ok: false, reason: 'unknown_group', message: 'No strategy group "' + teamId + '". ' + STRATEGY_USAGE });
      return send({ ok: true, teamId, text: res.text, snapshot: res.snapshot });
    }
    const list = strategy.status();
    const text = list.length ? list.map((s) => strategy.describe(s.teamId).text).join(' ') : 'No strategy groups exist yet. Spawn/team bots, then use /strategy auto <teamId> on. ' + STRATEGY_USAGE;
    return send({ ok: true, status: list, text });
  }
  if (sub === 'auto') {
    const teamId = tokens[1] || '', state = (tokens[2] || '').toLowerCase();
    if (!teamId || !['on', 'off', 'true', 'false', '1', '0'].includes(state)) return send({ ok: false, reason: 'usage', message: 'Usage: /strategy auto <teamId> on|off. ' + STRATEGY_USAGE });
    const res = strategy.enableGroup(teamId, state === 'on' || state === 'true' || state === '1');
    return send(res);
  }
  if (sub === 'scout') {
    const teamId = tokens[1] || '', target = tokens[2] || '', trips = tokens[3];
    const res = strategy.requestScout(teamId, target || undefined, trips === undefined ? undefined : Number(trips));
    return send(res);
  }
  if (sub === 'raid') {
    const teamId = tokens[1] || '', target = tokens[2] || '', riskTok = tokens[3];
    const risk = riskTok === undefined ? undefined : Number(riskTok);
    if (riskTok !== undefined && (!Number.isFinite(risk) || risk < 0.05 || risk > 1.5)) return send({ ok: false, reason: 'usage', message: 'acceptedRisk must be a number from 0.05 to 1.5. ' + STRATEGY_USAGE });
    const res = strategy.requestRaid(teamId, target, risk);
    return send(res);
  }
  if (sub === 'decide') { const res = strategy.forceDecision(tokens[1] || ''); return send(res); }
  if (sub === 'standdown') { const res = strategy.standDown(tokens[1] || ''); return send(res); }
  return send({ ok: false, reason: 'usage', message: STRATEGY_USAGE });
}

// Returns {handled:true, command, ok, ...}; non-slash text is not handled here.
function handleChatCommand(room, client, text, payload = {}) {
  const raw = typeof text === 'string' ? text.trim() : '';
  if (!raw.startsWith('/')) return { handled: false };
  // Every slash command (including /help and /operator) is operator-only. The
  // gate runs before parsing or any side effect; regular players still have
  // ordinary room chat. The reply is a private system message, not chatLog.
  if (typeof room.isOperator !== 'function' || !room.isOperator(client)) {
    const message = 'Operators only: slash commands are restricted to room operators.';
    systemMessage(room, client, message);
    return { handled: true, command: null, ok: false, reason: 'operator_only', message };
  }
  const match = /^\/([A-Za-z][A-Za-z0-9_-]*)(?:\s+([\s\S]*))?$/.exec(raw);
  if (!match) {
    systemMessage(room, client, 'Unknown command. Try /help.');
    return { handled: true, command: null, ok: false, reason: 'unknown_command' };
  }
  const command = match[1].toLowerCase(), args = (match[2] || '').trim();
  if (command === 'spawnbot') return spawnBotCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'team_create') return teamCreateCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'work') return workerCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'spawnnode') return spawnNodeCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'spawntree') return spawnTreeCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'spawnhemp') return spawnHempCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'kickbots') return kickBotsCommand(room, client);
  if (command === 'give') return giveCommand(room, client, args);
  if (command === 'day' || command === 'night') return timeCommand(room, client, command);
  if (command === 'tactics') return tacticsDemoCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'base') return baseDemoCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'mission') return missionDemoCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'campaign') return campaignDemoCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'basegen') return basegenCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'walkto') return walkToCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'navstatus') return navStatusCommand(room, client, args);
  if (command === 'navmesh') return navMeshCommand(room, client, args);
  if (command === 'buildrequest') return buildRequestCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'buildstatus') return buildStatusCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'buildstop') return buildStopCommand(room, client, args);
  if (command === 'groupbuild') return groupBuildCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'teambuild') return teamBuildCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'team') return teamCommand(room, client, args);
  if (command === 'strategy') return strategyCommand(room, client, args);
  if (command === 'jobs') return jobsCommand(room, client, args);
  if (command === 'explore') return exploreCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'knowledge') return knowledgeCommand(room, client, args);
  if (command === 'operator') return operatorCommand(room, client, args);
  if (command === 'stopserver') return stopServerCommand(room, client, args);
  if (command === 'squad') return squadOrderCommand(room, client, args);
  if (command === 'formation') return squadFormationCommand(room, client, args);
  if (command === 'role') return squadRoleCommand(room, client, args);
  if (command === 'noclip') {
    client.noclip = !client.noclip;
    // Server-owned inspection protection: while noclip is ON the human is
    // hidden from every bot perception/combat scan and takes no damage. Full
    // vitals stop zero-need/death while flying; turning it off restores normal
    // visibility/vulnerability (not retroactive damage).
    const p = client.player;
    if (p) {
      p.noclip = !!client.noclip;
      if (p.noclip && p.alive !== false && p.health > 0) {
        p.health = 100; p.hunger = 100; p.water = 100; p.diedAt = null; p.lastHitBy = null; p.lastHitAt = 0;
      }
      room.broadcast({ t: 'player:state', state: { ...p } });
    }
    const message = 'Noclip ' + (client.noclip ? 'enabled - WASD fly horizontally, Space/Ctrl up/down, Shift faster. You are invisible to bots and invincible.' : 'disabled - bots can see and hurt you again.');
    client.send({ t: 'noclip', enabled: !!client.noclip });
    systemMessage(room, client, message);
    room.agents.record('command:noclip', { by: client.id, enabled: !!client.noclip });
    return { handled: true, command: 'noclip', ok: true, enabled: !!client.noclip, message };
  }
  if (command === 'help') {
    const message = 'Commands (operators only): /jobs [teamId] - live TeamSteward post-build job board (food, furnace running/collect, gather ore/wood, bring home, craft gunpowder/ammo/uzi) with stock and needs. /spawnbot [name] - standing bot with the rock+torch starter kit where you look. /team_create [size] [name] - spawn a whole team of [size] bots (default 4, names "<name> 1..N") in a line on dry ground where you look, all assigned to team [name] (default Squad; 1-24 letters, digits, _ or -) with the ordinary Rock + Torch starter kit; every slot, the island bounds and the 64-bot ceiling are validated before any bot spawns. /buildrequest [compact|shed|lodge|townhouse|tower|auto] [seed] - assign a seeded >=1x2 blueprint (required Sleeping Bag + Tool Cupboard per bot plus a real Code Lock on every door; builder starts with Rock + Torch and bootstraps Stone Axe + Stone Pickaxe) to an existing ordinary bot through normal work orders (never spawns or materialises; use /spawnbot first; the 1x1 hut is sandbox-only and refused). /groupbuild [compact|shed|lodge|townhouse|tower|auto] [seed] - assign ALL available ordinary starter bots as one crew to a base where you look; no nearby resources are required (the aimed 180 m window is provisioned, with perception/search fallback), every member is issued the crew field kit (stone axe + stone pickaxe + reusable build plan) and the crew batch-gathers, builds incrementally with an early entrance door, and smelts in parallel across its furnaces. /buildstatus [siteId] - inspect a construction site. /buildstop [siteId|all] - pause its work. /basegen [style] [seed] - generate a walkable base blueprint and place it on the ground where you look (styles: ' + baseBlueprints.STYLES.join(', ') + '; compact = 1x2 bunk, hut = sandbox-only 1x1 never accepted as a bot target; /basegen help for details). /work [name] - ordinary Rock + Torch Miner job beside ore (rock mining, 50% yield). /spawnnode [stone|metal|sulfur|high_quality_metal] - ore where you look. /spawntree [pine|birch|maple|spruce] - tree where you look. /spawnhemp - hemp where you look. /noclip - toggle collision-free flying (WASD, Space/Ctrl, Shift faster). /kickbots - remove every bot. /give [item] [amount] - give yourself any item at any stack size (amount defaults to 1). /day - make it daytime (noon; the 45-minute light half). /night - make it nighttime (midnight; the 15-minute dark half). /squad [squadId] <attack|hold|retreat> - set tactical squad orders. /formation <squadId> <line|column|wedge> [spacing] - set opt-in squad formation. /role <botId> <leader|follower|flanker> - assign a fighter role. /tactics [rifle|bow|patrol] - start a tactical bot demo where you look (default rifle skirmish; bow = archer vs rifleman; patrol = blue squad walking a loop). /base [quick|raid] - SANDBOX FIXTURE production demo yard where you look (quick = build_plan craft; raid = gunpowder x5 -> rifle_ammo x1 chain on a real furnace); it grants its workers free metal axe + pickaxe and is not the construction economy path. /mission [status] - start a full two-base raid demo where you look (ready chest -> equip -> stage -> travel -> C4 breach -> assault -> loot -> return -> deposit); status prints its live phase. /campaign [status] - SANDBOX FIXTURE: start the full autonomous two-base arms race in a fresh room (grants its four workers free metal axe + pickaxe; not the construction economy path): both bots-only bases really gather raw nodes/trees, smelt and craft their own uzi+ammo package; Blue launches the raid when readiness passes and Red defends with its produced package; status reports both bases, production and defense. /walkto [botId] [x z [storey]|stop] - walk a free /spawnbot bot to the ground you are aiming at or to explicit world X Z; optional 0-based storey picks a building floor (0=ground); with no botId uses the latest bot you spawned; stop cancels. It enters /basegen bases through their real doors (auto open/cross/close), follows real floor heights and stairs. /navstatus [botId] - show the walk status of that bot including storey/surface, door state, remaining waypoints/distance and last path stats. /navmesh [on|off|toggle] [radiusMeters] - toggle a nearby-only overlay of the navmesh points bots see (default 12 m, max 80 m): green terrain, cyan storey 0, orange storey 1, magenta storey 2, yellow storey 3, violet storey 4, teal storey 5+, red = blocked by live scenery. /operator list | grant <playerId> | revoke <playerId> - list players with stable IDs; grant or revoke operator status. /explore [on|off] [botId|all] - Slice C self-directed bots: register the nearby scene as world truth, then let the bot perceive, remember, claim and forage/eat real food. /knowledge [botId] - inspect that bot and its limited knowledge, claims, failures, needs and current exploration job. /team <botId> <teamId> - move an existing bot to a team id (for two ordinary groups in one room). /teambuild <teamId> [compact|shed|lodge|townhouse|tower|auto] [seed] - /groupbuild limited to one team. /strategy [status [teamId]] - Slice E group beliefs, scouting trips, decisions, armory bills and adaptive raid phase. /strategy auto <teamId> on|off - enable automatic scouting/strategy/raids for that bot team. /strategy scout <teamId> [targetTeamId] [trips] - order real LOS scouting trips. /strategy raid <teamId> <targetTeamId> [acceptedRisk] - request a raid; refuses or prepares a real raid package first if unready. /strategy decide <teamId> | standdown <teamId> - force a decision or cancel trips/intents/raid. /stopserver - save the complete world state and shut down the server gracefully. /help - show this.';
    systemMessage(room, client, message);
    return { handled: true, command: 'help', ok: true, message };
  }
  const message = 'Unknown command "/' + command + '". Try /help.';
  systemMessage(room, client, message);
  return { handled: true, command, ok: false, reason: 'unknown_command', message };
}

module.exports = { handleChatCommand, operatorCommand, basegenCommand, selectTerrainBlueprint, planBlueprintSite, missionDemoCommand, campaignDemoCommand, walkToCommand, navStatusCommand, navMeshCommand, buildNavMeshMessage, buildRequestCommand, groupBuildCommand, teamBuildCommand, teamCommand, strategyCommand, jobsCommand, prepareBlueprintCommand, teamCreateCommand, stopServerCommand, parseTeamCreateArgs, teamBotName, groundHeightAt, pointInPoly, readTarget, validateGroundTarget, parseGiveArgs, resolveGiveItem, giveCommand, timeCommand, DAY_COMMAND_TIME, NIGHT_COMMAND_TIME, DEFAULT_SPAWN_NAME, DEFAULT_TEAM_SIZE, DEFAULT_TEAM_NAME, TEAM_LINE_SPACING, SPAWN_REACH, GROUND_TOLERANCE, WORK_ORE_RADIUS, WORK_HITS, BASEGEN_MAX_RELIEF, BASEGEN_MAX_ENTRY_RISE };
