'use strict';
// Player chat commands. Commands are parsed only on the server from ordinary
// `chat:send` text; a slash command is never echoed as public chat. Only
// /spawnbot consumes a client-supplied ground target, and the room validates
// direction, reach, surface and final elevation before using its normal
// spawnBot path (real replicated actor, no transport Client).
const terrain = require('../shared/terrain-height');
const rules = require('../shared/game-rules');
const { ARROW_EYE_HEIGHT, CHAT_HISTORY_LIMIT, CHEST_GRIDS, BACKPACK_SLOTS, GIVE_MAX_STACK } = require('./config');
const { cleanText } = require('./util');
const { foundationPoly } = require('./agents/actions');

const DEFAULT_SPAWN_NAME = 'Scout';
const SPAWN_REACH = 120;
const GROUND_TOLERANCE = 0.22;
const SYSTEM_NAME = 'Dust';
const SYSTEM_COLOR = '#8fd5ff';
// Chat clock commands jump the shared day/night cycle to true noon/midnight.
const DAY_COMMAND_TIME = 0.25;
const NIGHT_COMMAND_TIME = 0.75;
const WORK_ORE_RADIUS = 18;
const WORK_HITS = 5;
const WORK_SPEED = 2.5;
const MAX_SCENE_ITEMS = 64;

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
  if (distance > SPAWN_REACH) return { ok: false, message: 'That spot is too far away (maximum ' + SPAWN_REACH + ' m).' };
  // The camera ray is rebuilt from the room's authoritative owner pose. A
  // stale/spoofed target outside the current view cone is refused.
  const cp = Math.cos(p.pitch), sp = Math.sin(p.pitch), sy = Math.sin(p.headYaw), cy = Math.cos(p.headYaw);
  const look = [-sy * cp, sp, -cy * cp];
  const alignment = (dx * look[0] + dy * look[1] + dz * look[2]) / distance;
  if (alignment < 0.97) return { ok: false, message: 'Aim at the ground in front of you.' };
  const limit = terrain.WORLD_SIZE / 2 - 2;
  if (Math.abs(target.x) > limit || Math.abs(target.z) > limit) return { ok: false, message: 'Aim at the ground inside the island.' };
  const groundY = groundHeightAt(room, target.x, target.z);
  if (groundY <= 0) return { ok: false, message: 'Cannot spawn a bot underwater.' };
  if (Math.abs(target.y - groundY) > GROUND_TOLERANCE) return { ok: false, message: 'Aim at solid ground.' };
  return { ok: true, target, groundY };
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
    loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] },
  });
  if (!bot) return fail('Bot limit reached (64).');
  const text = 'Spawned ' + bot.name + ' (' + bot.id + ') on the ground at ' +
    target.x.toFixed(1) + ', ' + groundY.toFixed(1) + ', ' + target.z.toFixed(1) + '.';
  systemMessage(room, null, text, true);
  room.agents.record('command:spawnbot', { by: client.id, botId: bot.id, target: [target.x, groundY, target.z] });
  return { handled: true, command: 'spawnbot', ok: true, bot, message: text };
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
  const nav = room.agents.navigation;
  if (!camp) {
    if (nav) return fail('This room already uses a custom navigation arena. /work needs a fresh room so it can build its local work camp.');
    const node = validResources.slice().sort((a, b) => Math.hypot(a.x - target.x, a.z - target.z) - Math.hypot(b.x - target.x, b.z - target.z))[0];
    if (Math.hypot(node.x - target.x, node.z - target.z) < node.radius + 0.8) return fail('Aim at open ground beside the ore boulder, not on top of it.');
    const pad = 10;
    const bounds = { minX: Math.floor(Math.min(target.x, node.x) - pad), maxX: Math.ceil(Math.max(target.x, node.x) + pad), minZ: Math.floor(Math.min(target.z, node.z) - pad), maxZ: Math.ceil(Math.max(target.z, node.z) + pad) };
    const obstacles = validResources.filter((r) => Math.hypot(r.x - target.x, r.z - target.z) <= WORK_ORE_RADIUS)
      .map((r) => ({ id: r.id, x: r.x, z: r.z, radius: r.radius }))
      .concat(validTrees.filter((t) => t.x >= bounds.minX - 2 && t.x <= bounds.maxX + 2 && t.z >= bounds.minZ - 2 && t.z <= bounds.maxZ + 2).map((t) => ({ id: 'tree-' + t.index, x: t.x, z: t.z, radius: t.radius })));
    const createdNav = room.enableNavigation({ bounds, cell: 1, heightAt: terrain.sampleTerrain, obstacles, agentRadius: 0.36, maxSlope: 1, maxSlideSlope: 1.8 });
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
    camp = room._workerCamp = { bounds, owner, buildUid: build.uid, chestUid: chest.uid, yard: { x: yard.x, z: yard.z, top }, resourceIds: new Set(validResources.map((r) => r.id)), navigation: createdNav };
    room.agents.record('command:workcamp', { by: client.id, owner, bounds, chestUid: chest.uid, yard: camp.yard });
  } else {
    if (room.agents.navigation !== camp.navigation) return fail('The work camp navigation is no longer active. Use a fresh room for /work.');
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
  const bot = room.spawnBot({ name, teamId: 'blue', position: [target.x, groundY, target.z], yaw, loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] } });
  if (!bot) return fail('Bot limit reached (64).');
  const steps = [
    { type: 'equip', tool: 'pickaxe', label: 'Take pickaxe' },
    { type: 'gather', resourceId: node.id, hits: WORK_HITS, label: 'Mine ' + node.id },
    { type: 'goto', point: [target.x, 0, target.z], label: 'Return to yard' },
    { type: 'deposit', containerUid: camp.chestUid, itemId: primary, label: 'Store ' + primary },
  ];
  const started = room.botRunScript(bot.id, { name: node.type + ' work loop', speed: WORK_SPEED, steps });
  if (!started.ok) { room.removeBot(bot.id); return fail('Could not start the worker: ' + (started.reason || 'unknown_error') + '.'); }
  const message = 'Started ' + bot.name + ' (' + bot.id + '): ' + WORK_HITS + ' pickaxe hits on ' + node.type + ' node ' + node.id + '. Built a yard chest for the deposit at ' + camp.yard.x.toFixed(1) + ', ' + camp.yard.top.toFixed(1) + ', ' + camp.yard.z.toFixed(1) + '.';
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

// `/day` and `/night` set the room's authoritative shared clock. The normal
// clock tick resumes from the new time, every client receives the immediate
// `clock` update (sun/moon, sky, lights and viewmodel darkness follow it), and
// the chosen time is included in persistence like any other clock change.
function timeCommand(room, client, command) {
  const daytime = command === 'day';
  const timeOfDay = daytime ? DAY_COMMAND_TIME : NIGHT_COMMAND_TIME;
  room.world.timeOfDay = timeOfDay;
  room.broadcast({ t: 'clock', timeOfDay });
  const message = daytime ? 'Time set to day (noon).' : 'Time set to night (midnight).';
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

// Returns {handled:true, command, ok, ...}; non-slash text is not handled here.
function handleChatCommand(room, client, text, payload = {}) {
  const raw = typeof text === 'string' ? text.trim() : '';
  if (!raw.startsWith('/')) return { handled: false };
  const match = /^\/([A-Za-z][A-Za-z0-9_-]*)(?:\s+([\s\S]*))?$/.exec(raw);
  if (!match) {
    systemMessage(room, client, 'Unknown command. Try /help.');
    return { handled: true, command: null, ok: false, reason: 'unknown_command' };
  }
  const command = match[1].toLowerCase(), args = (match[2] || '').trim();
  if (command === 'spawnbot') return spawnBotCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'work') return workerCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'spawnnode') return spawnNodeCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'spawntree') return spawnTreeCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'spawnhemp') return spawnHempCommand(room, client, args, payload && typeof payload === 'object' ? payload : {});
  if (command === 'kickbots') return kickBotsCommand(room, client);
  if (command === 'give') return giveCommand(room, client, args);
  if (command === 'day' || command === 'night') return timeCommand(room, client, command);
  if (command === 'squad') return squadOrderCommand(room, client, args);
  if (command === 'formation') return squadFormationCommand(room, client, args);
  if (command === 'role') return squadRoleCommand(room, client, args);
  if (command === 'noclip') {
    client.noclip = !client.noclip;
    const message = 'Noclip ' + (client.noclip ? 'enabled - WASD fly horizontally, Space/Ctrl up/down, Shift faster.' : 'disabled.');
    client.send({ t: 'noclip', enabled: !!client.noclip });
    systemMessage(room, client, message);
    room.agents.record('command:noclip', { by: client.id, enabled: !!client.noclip });
    return { handled: true, command: 'noclip', ok: true, enabled: !!client.noclip, message };
  }
  if (command === 'help') {
    const message = 'Commands: /spawnbot [name] - standing bot where you look. /work [name] - Miner job beside ore. /spawnnode [stone|metal|sulfur|high_quality_metal] - ore where you look. /spawntree [pine|birch|maple|spruce] - tree where you look. /spawnhemp - hemp where you look. /noclip - toggle collision-free flying (WASD, Space/Ctrl, Shift faster). /kickbots - remove every bot. /give [item] [amount] - give yourself any item at any stack size (amount defaults to 1). /day - make it daytime. /night - make it nighttime. /squad [squadId] <attack|hold|retreat> - set tactical squad orders. /formation <squadId> <line|column|wedge> [spacing] - set opt-in squad formation. /role <botId> <leader|follower|flanker> - assign a fighter role. /help - show this.';
    systemMessage(room, client, message);
    return { handled: true, command: 'help', ok: true, message };
  }
  const message = 'Unknown command "/' + command + '". Try /help.';
  systemMessage(room, client, message);
  return { handled: true, command, ok: false, reason: 'unknown_command', message };
}

module.exports = { handleChatCommand, groundHeightAt, pointInPoly, readTarget, validateGroundTarget, parseGiveArgs, resolveGiveItem, giveCommand, timeCommand, DAY_COMMAND_TIME, NIGHT_COMMAND_TIME, DEFAULT_SPAWN_NAME, SPAWN_REACH, GROUND_TOLERANCE, WORK_ORE_RADIUS, WORK_HITS };
