'use strict';
// Deterministic probe for item 2: containers (chest / furnace) cannot be used
// through solid walls, closed doors, window glass or floor slabs, from the
// client crosshair policy and from the authoritative room.
//
// Run from the repository root:  node dbg/container_access_unit.js
//
// Part A exercises the shared policy (shared/container-access.js) directly on
// real structural descriptors: a 3x3 walled room (walls base 1 / top 4) with a
// chest and a furnace inside; solid walls, an open doorway, a closed/open door
// leaf, a window wall, a floor slab, a raised foundation and open-platform
// reach boundaries.
// Part B drives a real Room through its op entry point: chest:set / furnace:set
// from outside a closed door or solid wall, through an open doorway, from far
// away on an open platform, from a dead player, and from a legitimate in-room
// stance. Rejected writes never mutate state or broadcast; the author gets a
// container:rejected rollback payload.
const CA = require('../shared/container-access');
const { Room } = require('../server/room');
const config = require('../server/config');

const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 1600); } catch (e) { return String(detail); } })() : ''));
}
const near = (a, b, eps) => Number.isFinite(a) && Math.abs(a - b) <= eps;
const EYE = 1.7;

// ---- shared world fixture builders ----------------------------------------
function wallRec(type, mid, yaw, base = 1, top = 4) {
  return { type, d: { type, mid: mid.slice(), yaw, base, top, minY: base, maxY: top } };
}
function slabRec(type, x, z, top, bottom, yaw = 0) {
  const poly = [[x - 1.5, z - 1.5], [x + 1.5, z - 1.5], [x + 1.5, z + 1.5], [x - 1.5, z + 1.5]];
  return { type, d: { type, x, z, cx: x, cz: z, yaw, top, bottom, minY: bottom, maxY: top, poly } };
}
function floorRec(x, z, top, yaw = 0) { return slabRec('floor_sq', x, z, top, top - 0.2, yaw); }
function triFoundationRec(x, z, top, bottom, yaw = 0) {
  const poly = [[x - 1.5, z - 1.5], [x + 1.5, z - 1.5], [x, z + 1.5]];
  return { type: 'foundation_tri', d: { type: 'foundation_tri', x, z, cx: x, cz: z, yaw, top, bottom, minY: bottom, maxY: top, poly } };
}
// Client-shaped container record ({type,x,z,base,yaw}); the shared helper also
// accepts server records with the same fields under `.data`.
function chest(x, z, base, type = 'chest', yaw = 0) { return { type, x, z, base, yaw }; }
function furnace(x, z, base, yaw = 0) { return { type: 'furnace', x, z, base, yaw }; }
function door(x, z, base, yaw = 0, open = false) { return { type: 'door', x, z, base, yaw, open }; }
// 3x3 room around the origin: floor top at y=1; north wall z=-1.5, east x=1.5,
// west x=-1.5; the south wall z=+1.5 is a doorway wall (1.5 x 2.1 opening).
const CHEST = chest(0, -0.9, 1);
const FURNACE = furnace(0.75, -0.75, 1);
function roomBuilds(south = 'wall_doorway') {
  return [
    slabRec('foundation_sq', 0, 0, 1, 0.3, 0),
    wallRec('wall', [0, -1.5], 0),
    wallRec('wall', [1.5, 0], Math.PI / 2),
    wallRec('wall', [-1.5, 0], Math.PI / 2),
    wallRec(south, [0, 1.5], 0),
  ];
}
const eyeAt = (x, z, feet = 1) => ({ x, y: feet + EYE, z });
function evalShared(eye, container, builds, deployables) {
  return CA.evaluateContainerAccess({ eye, container, builds, deployables });
}

(async () => {
  // ======================================================================
  // Part A: shared geometry / reach / line-of-sight policy
  // ======================================================================
  check('shared policy exposes the same client crosshair reaches (chest 4.6 m, furnace 5.5 m), 3 m wall module, 1.5x2.1 doorway and 1.2x1.2 window with a glass pane',
    CA.CHEST_REACH === 4.6 && CA.FURNACE_REACH === 5.5 && CA.CONTAINER_SPECS.chest.reach === 4.6 && CA.CONTAINER_SPECS.small_chest.reach === 4.6 && CA.CONTAINER_SPECS.furnace.reach === 5.5 &&
    CA.WALL_SPAN === 3 && CA.WALL_HEIGHT === 3 && CA.WALL_THICKNESS === 0.25 && CA.DOOR_OPENING_WIDTH === 1.5 && CA.DOOR_OPENING_HEIGHT === 2.1 &&
    CA.WINDOW_WIDTH === 1.2 && CA.WINDOW_HEIGHT === 1.2 && CA.WINDOW_SILL === 1.0 && CA.WINDOW_GLASS_THICKNESS === 0.06,
    { chest: CA.CHEST_REACH, furnace: CA.FURNACE_REACH });
  check('wall fragments match the builders: solid wall 1 box, doorway 2 jambs + lintel (3), window 4 solid parts + glass pane (5)',
    CA.wallFragments('wall', 1, 4).length === 1 && CA.wallFragments('wall_doorway', 1, 4).length === 3 && CA.wallFragments('wall_window', 1, 4).length === 5 &&
    CA.wallFragments('wall_doorway', 1, 4).some((b) => b.y0 === 3.1 && b.x0 === -0.75 && b.x1 === 0.75) &&
    CA.wallFragments('wall_window', 1, 4).some((b) => Math.abs(b.z1 - b.z0 - 0.06) < 1e-9 && b.y0 === 2 && b.y1 === 3.2),
    { doorway: CA.wallFragments('wall_doorway', 1, 4), window: CA.wallFragments('wall_window', 1, 4) });

  const room = roomBuilds();
  const inRoom = eyeAt(0, 0.4);
  check('in the same walled room both the chest and the furnace are accessible (no blocker on eye->centre)',
    evalShared(inRoom, CHEST, room, []).ok && evalShared(inRoom, FURNACE, room, []).ok,
    { chest: evalShared(inRoom, CHEST, room, []), furnace: evalShared(inRoom, FURNACE, room, []) });

  // Solid walls: outside on the north / east / west faces, within arm's reach.
  for (const [label, eye] of [['north', eyeAt(0, -2.6)], ['east', eyeAt(2.6, 0)], ['west', eyeAt(-2.6, 0)]]) {
    const r = evalShared(eye, CHEST, room, []);
    check('solid ' + label + ' wall: chest is within reach but occluded by the wall (blocker "wall")', !r.ok && r.reason === 'occluded' && r.blocker === 'wall' && r.distance < CA.CHEST_REACH,
      { reason: r.reason, blocker: r.blocker, distance: +r.distance.toFixed(3) });
  }
  {
    const r = evalShared(eyeAt(2.6, 0), FURNACE, room, []);
    check('solid east wall: furnace is within reach but occluded by the wall', !r.ok && r.reason === 'occluded' && r.blocker === 'wall' && r.distance < CA.FURNACE_REACH,
      { reason: r.reason, blocker: r.blocker, distance: +r.distance.toFixed(3) });
  }

  // Doorway: open/no leaf passes; a closed leaf blocks; an open leaf passes;
  // an angled ray that hits a jamb is blocked even with the door open.
  {
    const eye = eyeAt(0, 2.4);
    const noLeaf = evalShared(eye, CHEST, room, []);
    const closed = evalShared(eye, CHEST, room, [door(0, 1.5, 1, 0, false)]);
    const open = evalShared(eye, CHEST, room, [door(0, 1.5, 1, 0, true)]);
    check('open doorway: an unfilled doorway is passable (eye->chest through the 1.5x2.1 opening is allowed)',
      noLeaf.ok, { noLeaf });
    check('closed door leaf fills the doorway and blocks the chest (blocker "closed_door")',
      !closed.ok && closed.reason === 'occluded' && closed.blocker === 'closed_door', { closed });
    check('the same door swung open lets the chest through (open leaf is not a blocker)',
      open.ok, { open });
    const angled = evalShared(eyeAt(1.2, 2.4), CHEST, room, [door(0, 1.5, 1, 0, true)]);
    check('open doorway behaves sensibly: a ray aimed through the solid jamb beside the opening is blocked (blocker "wall_doorway")',
      !angled.ok && angled.reason === 'occluded' && angled.blocker === 'wall_doorway', { angled: { reason: angled.reason, blocker: angled.blocker } });
    // Door blocker list only includes closed leaves.
    const bOpen = CA.collectBlockers(room, [door(0, 1.5, 1, 0, true)]);
    const bClosed = CA.collectBlockers(room, [door(0, 1.5, 1, 0, false)]);
    check('blocker collection adds a closed door leaf only (open doors contribute no blocker)',
      bClosed.filter((b) => b.label === 'closed_door').length === 1 && bOpen.filter((b) => b.label === 'closed_door').length === 0 &&
      bOpen.length === bClosed.length - 1, { open: bOpen.length, closed: bClosed.length });
  }

  // Window wall: glass blocks reaching even though it is see-through.
  {
    const winRoom = roomBuilds('wall_window');
    const high = evalShared(eyeAt(0, 2.4), CHEST, winRoom, []);
    const low = evalShared(eyeAt(0, 2.4, 0.1), CHEST, winRoom, []);
    check('window wall: a chest behind the glazed 1.2x1.2 window opening is occluded (glass pane blocks reach; blocker "wall_window")',
      !high.ok && high.reason === 'occluded' && high.blocker === 'wall_window', { high: { reason: high.reason, blocker: high.blocker } });
    check('window wall: below the 1.0 m sill / beside the opening the solid window wall also blocks',
      !low.ok && low.reason === 'occluded' && low.blocker === 'wall_window', { low: { reason: low.reason, blocker: low.blocker } });
    check('the window wall does not block the same chest from inside the room',
      evalShared(inRoom, CHEST, winRoom, []).ok);
  }

  // Floor slab blocks across storeys in both directions.
  {
    const upperChest = chest(0, 0, 4, 'chest');
    const builds = [floorRec(0, 0, 4)];
    const below = evalShared(eyeAt(0, 1.5, 1), upperChest, builds, []);
    const above = evalShared(eyeAt(0, 1.2, 4), upperChest, builds, []);
    check('floor slab: a player on the lower storey cannot reach a chest sitting on the floor above (blocker "floor_sq"), while a player standing on that floor can',
      !below.ok && below.reason === 'occluded' && below.blocker === 'floor_sq' && above.ok,
      { below: { reason: below.reason, blocker: below.blocker }, above: { ok: above.ok, reason: above.reason } });
  }
  // Raised foundation slab: ground-level player below cannot reach a chest on top.
  {
    const topChest = chest(0, 0, 3, 'chest');
    const builds = [slabRec('foundation_sq', 0, 0, 3, 0.3, 0)];
    const below = evalShared(eyeAt(0, 2.4, 0), topChest, builds, []);
    const onTop = evalShared(eyeAt(0, 1.5, 3), topChest, builds, []);
    check('raised foundation: a player standing on lower ground is blocked by the foundation slab from a chest on top; standing on the slab is fine',
      !below.ok && below.reason === 'occluded' && below.blocker === 'foundation_sq' && onTop.ok,
      { below: { reason: below.reason, blocker: below.blocker }, onTop: { ok: onTop.ok } });
    const tri = [triFoundationRec(0, 0, 3, 0.3)];
    const triBelow = evalShared(eyeAt(0, 2.4, 0), topChest, tri, []);
    check('triangular foundation slabs also block across storeys', !triBelow.ok && triBelow.reason === 'occluded' && triBelow.blocker === 'foundation_tri', { triBelow: { reason: triBelow.reason, blocker: triBelow.blocker } });
  }

  // Reach from the nearest point of the container's volume, independent of walls.
  {
    const openChest = chest(0, 0, 1, 'chest', 0);
    // yaw 0: depth 0.84 along z, so the near face is at z=+0.42.
    const okEye = { x: 0, y: 1 + 1.4, z: 4.9 };      // nearest = hypot(4.9-0.42, 0.4) = 4.50 <= 4.75
    const farEye = { x: 0, y: 1 + 1.4, z: 5.6 };     // nearest = hypot(5.18, 0.4) = 5.20 > 4.75
    const okR = evalShared(okEye, openChest, [], []);
    const farR = evalShared(farEye, openChest, [], []);
    check('chest reach is measured from the nearest point of its volume (4.6 m + 0.15 m tolerance): 4.50 m accepted, 5.20 m refused as too_far',
      okR.ok && !farR.ok && farR.reason === 'too_far' && farR.blocker === null,
      { ok: { ok: okR.ok, distance: +okR.distance.toFixed(3) }, far: { reason: farR.reason, distance: +farR.distance.toFixed(3) } });
    const rotOk = evalShared(okEye, chest(0, 0, 1, 'chest', Math.PI / 2), [], []);   // rotated: depth 0.84 along x, width 1.5 along z -> near face z=+0.75
    const rotFar = evalShared(farEye, chest(0, 0, 1, 'chest', Math.PI / 2), [], []);
    check('reach respects the container yaw (rotated chest near face at 0.75 m: 4.55 m accepted, 5.30 m refused)', rotOk.ok && !rotFar.ok && rotFar.reason === 'too_far',
      { ok: { ok: rotOk.ok, distance: +rotOk.distance.toFixed(3) }, far: { reason: rotFar.reason, distance: +rotFar.distance.toFixed(3) } });
    const small = chest(0, 0, 1, 'small_chest');
    check('small chest uses the same 4.6 m reach from its smaller volume',
      evalShared({ x: 0, y: 2.4, z: 4.9 }, small, [], []).ok && !evalShared({ x: 0, y: 2.4, z: 5.6 }, small, [], []).ok);
    // Furnace: 1.0 m radius footprint (0.5 m) and 5.5 m reach.
    const f = furnace(0, 0, 1);
    const fOk = evalShared({ x: 0, y: 2.7, z: 6.7 }, f, [], []);    // horizontal 6.2 - 0.5 = 5.7? -> compute below
    const nearOk = evalShared({ x: 0, y: 2.7, z: 5.9 }, f, [], []); // 5.4 - 0.5 = 4.9, dy .295 => 4.91 <= 5.65
    const nearFar = evalShared({ x: 0, y: 2.7, z: 6.9 }, f, [], []); // 6.4, dy .295 => 6.41 > 5.65
    check('furnace reach is 5.5 m (+0.15) from the nearest point of its cylinder: 4.91 m accepted, 6.41 m refused as too_far',
      nearOk.ok && !nearFar.ok && nearFar.reason === 'too_far' && fOk.reason === 'too_far',
      { nearOk: { ok: nearOk.ok, distance: +nearOk.distance.toFixed(3) }, nearFar: { reason: nearFar.reason, distance: +nearFar.distance.toFixed(3) }, at67: { reason: fOk.reason, distance: +fOk.distance.toFixed(3) } });
  }

  // Client records ({x,z,base}) and server records ({data:{x,z,base}}) agree.
  check('client-shaped and server-shaped container records resolve to the same centre/target and the same decision',
    JSON.stringify(CA.containerTargetPoint(CHEST)) === JSON.stringify(CA.containerTargetPoint(chest(0, -0.9, 1, 'chest'))) &&
    JSON.stringify(CA.containerTargetPoint({ type: 'chest', data: { x: 0, z: -0.9, base: 1, yaw: 0 } })) === JSON.stringify(CA.containerTargetPoint(CHEST)) &&
    evalShared(eyeAt(0, 0.4), { type: 'chest', data: { x: 0, z: -0.9, base: 1, yaw: 0 } }, room, []).ok &&
    !evalShared(eyeAt(0, -2.6), { type: 'chest', data: { x: 0, z: -0.9, base: 1, yaw: 0 } }, room, []).ok,
    { target: CA.containerTargetPoint(CHEST) });
  // Unknown / malformed inputs never throw and never silently allow.
  check('unknown container types and missing/invalid eye positions are refused with explicit reasons',
    evalShared(eyeAt(0, 0.4), { type: 'backpack', x: 0, z: 0, base: 1 }, room, []).reason === 'unknown_container' &&
    evalShared({ x: NaN, y: 2, z: 0 }, CHEST, room, []).reason === 'invalid_position' &&
    evalShared(eyeAt(0, 0.4), null, room, []).reason === 'unknown_container');

  // ======================================================================
  // Part B: authoritative Room validation of chest:set / furnace:set
  // ======================================================================
  const SERVER = new Room('container_access_unit_' + Date.now()); clearInterval(SERVER.timer);
  let seq = 0;
  function addClient(name) {
    const id = 'tester' + String(++seq).padStart(4, '0');
    const c = { id, name, color: '#4f8fc0', guestId: id, guestName: name, guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', remoteAddress: '127.0.0.1', sent: [], room: null, send(m) { this.sent.push(m); } };
    SERVER.join(c); c.sent.length = 0;
    c.player.x = 0; c.player.y = 1; c.player.z = 0.4; c.player.alive = true; c.player.health = 100;
    return c;
  }
  const c = addClient('Alice'), obs = addClient('Observer');
  function place(u) { SERVER.world.builds.set('fixture:b' + u.nid, { uid: 'fixture:b' + u.nid, owner: 'fixture', nid: u.nid, type: u.type, tier: 'wood', d: u.d }); return 'fixture:b' + u.nid; }
  // The same 3x3 room: foundation, three solid walls and the south doorway wall.
  let nid = 0;
  for (const rec of roomBuilds()) place({ nid: ++nid, type: rec.type, d: rec.d });
  const chestUid = c.id + ':e1', furnaceUid = c.id + ':e2', doorUid = c.id + ':e3';
  SERVER.handleOp(c, { op: 'deploy:add', nid: 1, type: 'chest', data: { hostNid: 1, x: CHEST.x, z: CHEST.z, base: CHEST.base, yaw: 0, supportType: 'foundation_sq' }, state: { items: [] } });
  SERVER.handleOp(c, { op: 'deploy:add', nid: 2, type: 'furnace', data: { hostNid: 1, x: FURNACE.x, z: FURNACE.z, base: FURNACE.base, yaw: 0, supportType: 'foundation_sq' }, state: { on: false, fuel: { id: 'wood', count: 0 }, ore: [null, null], output: [null, null, null] } });
  SERVER.handleOp(c, { op: 'deploy:add', nid: 3, type: 'door', data: { hostNid: 5, x: 0, z: 1.5, base: 1, yaw: 0, open: false } });
  const chestRec = SERVER.world.deployables.get(chestUid), furnaceRec = SERVER.world.deployables.get(furnaceUid), doorRec = SERVER.world.deployables.get(doorUid);
  const itemsOf = (rec) => rec.state.items.map((s) => s ? { id: s.id, count: s.count } : null);
  const nonNullItems = (rec) => rec.state.items.filter(Boolean);
  function moveTo(x, z, feet = 1, health = 100) {
    SERVER.onClientMessage(c, { t: 'op', op: 'player:state', state: { x, y: feet, z, yaw: 0, headYaw: 0, pitch: 0, health, alive: health > 0 } });
  }
  function furnaceState(fuel, on) {
    return { on: !!on, fuel: { id: 'wood', count: fuel }, ore: [null, null], output: [null, null, null], burnedWood: 0, burnTime: 0, charcoalProgress: 0, smeltProgress: {}, produced: {}, blocked: false, stopReason: null };
  }
  function clearSent() { c.sent.length = 0; obs.sent.length = 0; }
  function lastOf(list, t) { for (let i = list.length - 1; i >= 0; i--) if (list[i].t === t) return list[i]; return null; }
  let pass = 0; const t = (name, ok, detail) => { pass++; check(name, ok, detail); };

  check('fixture: the room, chest, furnace (6x8 / 1.0 m clay pot) and closed door are real server records; observer receives the deploy adds',
    !!chestRec && !!furnaceRec && !!doorRec && chestRec.state.items.length === 48 && chestRec.data.lock === undefined &&
    SERVER.world.builds.size === 5 && obs.sent.some((m) => m.t === 'deploy:add') && c.player.alive === true && c.player.health === 100,
    { builds: SERVER.world.builds.size, chest: !!chestRec, furnace: !!furnaceRec, doorOpen: doorRec && doorRec.data.open });

  // --- Outside the closed south door, within arm's reach ---------------
  moveTo(0, 2.6); clearSent();
  const accOutside = SERVER.containerAccess(c.player, chestRec);
  t('room.containerAccess(playerLike, rec) is the reusable helper: outside the closed door the chest/ furnace are occluded (blocker "closed_door"), inside they are accessible',
    accOutside.ok === false && accOutside.reason === 'occluded' && accOutside.blocker === 'closed_door' &&
    SERVER.containerAccess(c.player, furnaceRec).blocker === 'closed_door' &&
    SERVER.containerAccess({ x: 0, y: 1, z: 0.4 }, chestRec).ok === true && SERVER.containerAccessFor({ x: 0, y: 1, z: 0.4 }, furnaceRec).ok === true,
    { outside: accOutside });

  SERVER.handleOp(c, { op: 'chest:set', uid: chestUid, items: [{ id: 'wood', count: 5 }] });
  const rejChest = lastOf(c.sent, 'container:rejected');
  t('chest:set through the closed door is refused: container:rejected (occluded/closed_door) to the author with the unchanged authoritative items; nothing broadcast to the observer',
    !!rejChest && rejChest.op === 'chest:set' && rejChest.uid === chestUid && rejChest.reason === 'occluded' && rejChest.blocker === 'closed_door' &&
    Array.isArray(rejChest.items) && rejChest.items.length === 48 && rejChest.items.every((s) => s === null) &&
    nonNullItems(chestRec).length === 0 && chestRec.lastSetBy === undefined && !c.sent.some((m) => m.t === 'chest:set') && !obs.sent.some((m) => m.t === 'chest:set'),
    { rejected: rejChest && { op: rejChest.op, reason: rejChest.reason, blocker: rejChest.blocker, items0: rejChest.items && rejChest.items[0] }, recItems: nonNullItems(chestRec), obs: obs.sent.map((m) => m.t) });

  clearSent();
  SERVER.handleOp(c, { op: 'furnace:set', uid: furnaceUid, state: furnaceState(25, true), seq: 1 });
  const rejFurn = lastOf(c.sent, 'container:rejected');
  t('furnace:set through the closed door is refused: container:rejected (occluded/closed_door) with the unchanged authoritative furnace state; nothing broadcast and lastSetBy/lastSetSeq untouched',
    !!rejFurn && rejFurn.op === 'furnace:set' && rejFurn.uid === furnaceUid && rejFurn.reason === 'occluded' && rejFurn.blocker === 'closed_door' &&
    rejFurn.state && rejFurn.state.fuel.count === 0 && rejFurn.state.on === false &&
    furnaceRec.state.fuel.count === 0 && furnaceRec.state.on === false && furnaceRec.lastSetBy === null && furnaceRec.lastSetSeq === 0 &&
    !c.sent.some((m) => m.t === 'furnace:set') && !obs.sent.some((m) => m.t === 'furnace:set'),
    { rejected: rejFurn && { op: rejFurn.op, reason: rejFurn.reason, blocker: rejFurn.blocker, fuel: rejFurn.state && rejFurn.state.fuel }, recFuel: furnaceRec.state.fuel.count, obs: obs.sent.map((m) => m.t) });

  // --- Open the door: the open doorway is a real opening for a player -----
  clearSent();
  SERVER.handleOp(c, { op: 'door:set', uid: doorUid, open: true });
  SERVER.handleOp(c, { op: 'chest:set', uid: chestUid, items: [{ id: 'wood', count: 5 }] });
  const accOpenDoor = lastOf(c.sent, 'chest:set'), obsOpenDoor = lastOf(obs.sent, 'chest:set');
  t('with the door open, chest:set from the doorway (outside, same reach) is accepted for a player: broadcast to everyone, sanitized items stored, lastSetBy recorded',
    doorRec.data.open === true && !!accOpenDoor && accOpenDoor.uid === chestUid && accOpenDoor.by === c.id && accOpenDoor.items[0] && accOpenDoor.items[0].id === 'wood' && accOpenDoor.items[0].count === 5 &&
    !!obsOpenDoor && nonNullItems(chestRec).length === 1 && nonNullItems(chestRec)[0].count === 5 && chestRec.lastSetBy === c.id,
    { doorOpen: doorRec.data.open, items: nonNullItems(chestRec), by: accOpenDoor && accOpenDoor.by });

  clearSent();
  SERVER.handleOp(c, { op: 'furnace:set', uid: furnaceUid, state: furnaceState(25, true), seq: 2 });
  const acceptedFurn = lastOf(c.sent, 'furnace:set'), obsFurn = lastOf(obs.sent, 'furnace:set');
  t('through the same open doorway furnace:set is accepted: broadcast, fuel 25 recorded, authoritative lastSetBy/lastSetSeq set',
    !!acceptedFurn && acceptedFurn.by === c.id && acceptedFurn.state.fuel.count === 25 && !!obsFurn && furnaceRec.state.fuel.count === 25 && furnaceRec.lastSetBy === c.id && furnaceRec.lastSetSeq === 2,
    { fuel: furnaceRec.state.fuel.count, lastSetBy: furnaceRec.lastSetBy, lastSetSeq: furnaceRec.lastSetSeq, obs: !!obsFurn });

  // --- Close the door again: blocked again; east wall blocks both --------
  clearSent();
  SERVER.handleOp(c, { op: 'door:set', uid: doorUid, open: false });
  SERVER.handleOp(c, { op: 'chest:set', uid: chestUid, items: [{ id: 'stone', count: 99 }] });
  const rejClosed2 = lastOf(c.sent, 'container:rejected');
  t('closing the door seals the doorway again: the next chest:set is refused and the previously accepted wood 5 stock is preserved untouched',
    !!rejClosed2 && rejClosed2.reason === 'occluded' && rejClosed2.blocker === 'closed_door' && nonNullItems(chestRec).length === 1 && nonNullItems(chestRec)[0].id === 'wood' && nonNullItems(chestRec)[0].count === 5 && !obs.sent.some((m) => m.t === 'chest:set'),
    { rejected: rejClosed2 && { reason: rejClosed2.reason, blocker: rejClosed2.blocker }, items: nonNullItems(chestRec) });

  moveTo(2.6, 0); clearSent();
  SERVER.handleOp(c, { op: 'chest:set', uid: chestUid, items: [{ id: 'stone', count: 99 }] });
  SERVER.handleOp(c, { op: 'furnace:set', uid: furnaceUid, state: furnaceState(999, true), seq: 3 });
  const rejEastChest = lastOf(c.sent, 'container:rejected');
  const eastFurn = c.sent.filter((m) => m.t === 'container:rejected' && m.op === 'furnace:set').pop();
  t('standing outside the solid east wall: both chest:set and furnace:set are refused as occluded by "wall"; stored chest wood 5 and furnace fuel 25 are unchanged',
    !!rejEastChest && rejEastChest.reason === 'occluded' && rejEastChest.blocker === 'wall' &&
    !!eastFurn && eastFurn.reason === 'occluded' && eastFurn.blocker === 'wall' &&
    nonNullItems(chestRec)[0].id === 'wood' && nonNullItems(chestRec)[0].count === 5 && furnaceRec.state.fuel.count === 25 &&
    !obs.sent.some((m) => m.t === 'chest:set' || m.t === 'furnace:set'),
    { chest: rejEastChest && { reason: rejEastChest.reason, blocker: rejEastChest.blocker }, furnace: eastFurn && { reason: eastFurn.reason, blocker: eastFurn.blocker } });

  // --- Legitimate in-room flow: open items and edits still work ----------
  moveTo(0.2, 0.35); clearSent();
  SERVER.handleOp(c, { op: 'chest:set', uid: chestUid, items: [{ id: 'wood', count: 7 }, { id: 'stone', count: 3 }, null, { id: '9mm_bullets', count: 500 }] });
  const inRoomChest = lastOf(c.sent, 'chest:set'), inRoomObs = lastOf(obs.sent, 'chest:set');
  t('legitimate in-room chest edit: chest:set accepted, sanitized (wood 7, stone 3, bullets capped 128) and broadcast to both clients',
    !!inRoomChest && !!inRoomObs && nonNullItems(chestRec).length === 3 && nonNullItems(chestRec)[0].id === 'wood' && nonNullItems(chestRec)[0].count === 7 &&
    nonNullItems(chestRec)[1].id === 'stone' && nonNullItems(chestRec)[1].count === 3 && nonNullItems(chestRec)[2].id === '9mm_bullets' && nonNullItems(chestRec)[2].count === 128 &&
    !c.sent.some((m) => m.t === 'container:rejected'),
    { items: nonNullItems(chestRec), obs: !!inRoomObs });
  clearSent();
  SERVER.handleOp(c, { op: 'chest:set', uid: chestUid, items: [{ id: 'wood', count: 2 }] });
  t('legitimate in-room withdraw-style edit (clearing chest slots) is accepted too', nonNullItems(chestRec).length === 1 && nonNullItems(chestRec)[0].count === 2 && !!lastOf(obs.sent, 'chest:set'), { items: nonNullItems(chestRec) });
  clearSent();
  SERVER.handleOp(c, { op: 'furnace:set', uid: furnaceUid, state: furnaceState(10, true), seq: 4 });
  t('legitimate in-room furnace edit: fuel 10 / on accepted and broadcast; lastSetBy=c.id, lastSetSeq=4', furnaceRec.state.fuel.count === 10 && furnaceRec.state.on === true && furnaceRec.lastSetBy === c.id && furnaceRec.lastSetSeq === 4 && !!lastOf(obs.sent, 'furnace:set'), { fuel: furnaceRec.state.fuel.count, on: furnaceRec.state.on, seq: furnaceRec.lastSetSeq });
  clearSent();
  SERVER.handleOp(c, { op: 'furnace:set', uid: furnaceUid, state: furnaceState(10, false), seq: 5 });
  t('legitimate in-room furnace power toggle is accepted and replicated', furnaceRec.state.on === false && furnaceRec.state.fuel.count === 10 && !!lastOf(obs.sent, 'furnace:set'), { on: furnaceRec.state.on, fuel: furnaceRec.state.fuel.count });

  // --- Dead player is refused even while standing in the room ------------
  clearSent();
  moveTo(0.2, 0.35, 1, 0);
  const aliveAfterHit = c.player.alive;
  SERVER.handleOp(c, { op: 'chest:set', uid: chestUid, items: [{ id: 'stone', count: 42 }] });
  SERVER.handleOp(c, { op: 'furnace:set', uid: furnaceUid, state: furnaceState(500, true), seq: 6 });
  const deadChest = c.sent.filter((m) => m.t === 'container:rejected' && m.op === 'chest:set').pop();
  const deadFurn = c.sent.filter((m) => m.t === 'container:rejected' && m.op === 'furnace:set').pop();
  t('a dead player standing in the room is refused both chest:set and furnace:set with reason "dead"; state and observer view are unchanged',
    aliveAfterHit === false && !!deadChest && deadChest.reason === 'dead' && !!deadFurn && deadFurn.reason === 'dead' &&
    nonNullItems(chestRec).length === 1 && nonNullItems(chestRec)[0].count === 2 && furnaceRec.state.fuel.count === 10 && furnaceRec.state.on === false &&
    !obs.sent.some((m) => m.t === 'chest:set' || m.t === 'furnace:set'),
    { alive: c.player.alive, deadChest: deadChest && deadChest.reason, deadFurn: deadFurn && deadFurn.reason, items: nonNullItems(chestRec) });
  // Revive directly for the remaining checks (respawn route is covered elsewhere).
  c.player.health = 100; c.player.alive = true; clearSent();
  moveTo(0.2, 0.35);
  SERVER.handleOp(c, { op: 'chest:set', uid: chestUid, items: [{ id: 'stone', count: 42 }] });
  t('once alive again in the room, chest:set is accepted normally', nonNullItems(chestRec).length === 1 && nonNullItems(chestRec)[0].id === 'stone' && nonNullItems(chestRec)[0].count === 42 && !!lastOf(obs.sent, 'chest:set'), { items: nonNullItems(chestRec) });

  // --- Open platform: far writes refused, even when they preserve stock --
  SERVER.handleOp(c, { op: 'deploy:add', nid: 4, type: 'chest', data: { hostNid: null, x: 20, z: 20, base: 1, yaw: 0 }, state: { items: [] } });
  SERVER.handleOp(c, { op: 'deploy:add', nid: 5, type: 'furnace', data: { hostNid: null, x: 30, z: 30, base: 1, yaw: 0 }, state: furnaceState(0, false) });
  const farChest = SERVER.world.deployables.get(c.id + ':e4'), farFurn = SERVER.world.deployables.get(c.id + ':e5');
  moveTo(20, 27.0); clearSent();
  SERVER.handleOp(c, { op: 'chest:set', uid: farChest.uid, items: [{ id: 'wood', count: 9 }] });
  const rejFarEmpty = lastOf(c.sent, 'container:rejected');
  t('open platform: chest:set from 6.6 m away is refused as too_far (no blocker); the empty far chest stays empty and nothing is broadcast',
    !!rejFarEmpty && rejFarEmpty.reason === 'too_far' && rejFarEmpty.blocker === null && nonNullItems(farChest).length === 0 && !obs.sent.some((m) => m.t === 'chest:set'),
    { rejected: rejFarEmpty && { reason: rejFarEmpty.reason, blocker: rejFarEmpty.blocker }, items: nonNullItems(farChest) });
  clearSent();
  moveTo(20, 24.0);
  SERVER.handleOp(c, { op: 'chest:set', uid: farChest.uid, items: [{ id: 'wood', count: 9 }] });
  t('walking within reach (3.7 m) on the open platform lets the same chest:set succeed and replicate', nonNullItems(farChest).length === 1 && nonNullItems(farChest)[0].id === 'wood' && nonNullItems(farChest)[0].count === 9 && !!lastOf(obs.sent, 'chest:set'), { items: nonNullItems(farChest) });
  moveTo(20, 27.0); clearSent();
  SERVER.handleOp(c, { op: 'chest:set', uid: farChest.uid, items: [{ id: 'stone', count: 1 }] });
  const rejFarStock = lastOf(c.sent, 'container:rejected');
  t('a far-away write that would replace existing outside stock is still refused as too_far; the stored wood 9 is preserved and not broadcast',
    !!rejFarStock && rejFarStock.reason === 'too_far' && nonNullItems(farChest).length === 1 && nonNullItems(farChest)[0].id === 'wood' && nonNullItems(farChest)[0].count === 9 && !obs.sent.some((m) => m.t === 'chest:set'),
    { rejected: rejFarStock && rejFarStock.reason, items: nonNullItems(farChest) });

  moveTo(30, 36.9); clearSent();
  SERVER.handleOp(c, { op: 'furnace:set', uid: farFurn.uid, state: furnaceState(5, true), seq: 7 });
  const rejFarFurn = lastOf(c.sent, 'container:rejected');
  t('open platform: furnace:set from 6.4 m away is refused as too_far; the far furnace stays off/empty and nothing is broadcast',
    !!rejFarFurn && rejFarFurn.reason === 'too_far' && farFurn.state.fuel.count === 0 && farFurn.state.on === false && farFurn.lastSetBy === null && !obs.sent.some((m) => m.t === 'furnace:set'),
    { rejected: rejFarFurn && { reason: rejFarFurn.reason, blocker: rejFarFurn.blocker }, fuel: farFurn.state.fuel.count });
  clearSent();
  moveTo(30, 35.2);
  SERVER.handleOp(c, { op: 'furnace:set', uid: farFurn.uid, state: furnaceState(5, true), seq: 8 });
  t('walking within furnace reach (4.9 m) on the open platform lets furnace:set succeed', farFurn.state.fuel.count === 5 && farFurn.state.on === true && farFurn.lastSetBy === c.id && farFurn.lastSetSeq === 8 && !!lastOf(obs.sent, 'furnace:set'), { fuel: farFurn.state.fuel.count, on: farFurn.state.on });
  moveTo(30, 36.9); clearSent();
  SERVER.handleOp(c, { op: 'furnace:set', uid: farFurn.uid, state: furnaceState(1, false), seq: 9 });
  const rejFarFurn2 = lastOf(c.sent, 'container:rejected');
  t('a far-away furnace write that would overwrite existing fuel is still refused as too_far; fuel 5 / on stays intact and is not broadcast',
    !!rejFarFurn2 && rejFarFurn2.reason === 'too_far' && farFurn.state.fuel.count === 5 && farFurn.state.on === true && farFurn.lastSetSeq === 8 && !obs.sent.some((m) => m.t === 'furnace:set'),
    { rejected: rejFarFurn2 && rejFarFurn2.reason, fuel: farFurn.state.fuel.count, on: farFurn.state.on });

  // --- Missing/invalid player position cannot bypass the gate ------------
  clearSent();
  const savedX = c.player.x; c.player.x = undefined;
  SERVER.handleOp(c, { op: 'chest:set', uid: chestUid, items: [{ id: 'wood', count: 1000 }] });
  const rejInvalid = lastOf(c.sent, 'container:rejected');
  c.player.x = savedX;
  t('a player record without a finite position is refused as invalid_player (no silent bypass when position is unknown)',
    !!rejInvalid && rejInvalid.reason === 'invalid_player' && nonNullItems(chestRec)[0].id === 'stone' && nonNullItems(chestRec)[0].count === 42,
    { rejected: rejInvalid && invReason(rejInvalid), items: nonNullItems(chestRec) });
  function invReason(r) { return r.reason; }

  // --- Server-side wall types: window glass and a floor slab ---------------
  {
    const room2 = new Room('container_access_win_' + Date.now()); clearInterval(room2.timer);
    const w = addClientFor(room2, 'Window');
    room2.world.builds.set('win:b1', { uid: 'win:b1', owner: 'fix', nid: 1, type: 'wall_window', tier: 'wood', d: wallRec('wall_window', [10, 1.5], 0, 1, 4).d });
    room2.world.deployables.set(w.id + ':e1', { uid: w.id + ':e1', owner: w.id, nid: 1, type: 'chest', data: { x: 10, z: 0, base: 1, yaw: 0 }, state: { items: new Array(48).fill(null) }, updatedAt: Date.now() });
    const winChest = room2.world.deployables.get(w.id + ':e1');
    w.player.x = 10; w.player.y = 1; w.player.z = 2.4; w.player.alive = true; w.player.health = 100;
    const aWin = room2.containerAccess(w.player, winChest);
    room2.handleOp(w, { op: 'chest:set', uid: winChest.uid, items: [{ id: 'wood', count: 3 }] });
    const rejWin = lastOf(w.sent, 'container:rejected');
    check('server: a chest behind a glazed window wall is refused with blocker "wall_window" and its state stays empty',
      aWin.ok === false && aWin.reason === 'occluded' && aWin.blocker === 'wall_window' && !!rejWin && rejWin.reason === 'occluded' && rejWin.blocker === 'wall_window' && !winChest.state.items.some(Boolean),
      { access: aWin && { reason: aWin.reason, blocker: aWin.blocker }, rejected: rejWin && { reason: rejWin.reason, blocker: rejWin.blocker } });
    clearInterval(room2.timer);
  }
  {
    const room3 = new Room('container_access_floor_' + Date.now()); clearInterval(room3.timer);
    const w = addClientFor(room3, 'Upstairs');
    room3.world.builds.set('flr:b1', { uid: 'flr:b1', owner: 'fix', nid: 1, type: 'floor_sq', tier: 'wood', d: floorRec(40, 40, 4, 0).d });
    room3.world.deployables.set(w.id + ':e1', { uid: w.id + ':e1', owner: w.id, nid: 1, type: 'chest', data: { x: 40, z: 40, base: 4, yaw: 0 }, state: { items: new Array(48).fill(null) }, updatedAt: Date.now() });
    const topChest = room3.world.deployables.get(w.id + ':e1');
    const setPos = (x, y, z) => { room3.onClientMessage(w, { t: 'op', op: 'player:state', state: { x, y, z, health: 100 } }); };
    setPos(40, 1, 41.4);
    const aBelow = room3.containerAccess(w.player, topChest);
    room3.handleOp(w, { op: 'chest:set', uid: topChest.uid, items: [{ id: 'stone', count: 4 }] });
    const rejBelow = lastOf(w.sent, 'container:rejected');
    w.sent.length = 0;
    setPos(40, 4, 41.2);
    const aAbove = room3.containerAccess(w.player, topChest);
    room3.handleOp(w, { op: 'chest:set', uid: topChest.uid, items: [{ id: 'stone', count: 4 }] });
    const okAbove = lastOf(w.sent, 'chest:set');
    check('server: a chest on a floor slab is unreachable from the ground below (blocker "floor_sq", refused) but editable when standing on that floor',
      aBelow.ok === false && aBelow.reason === 'occluded' && aBelow.blocker === 'floor_sq' && !!rejBelow && rejBelow.blocker === 'floor_sq' &&
      aAbove.ok === true && !!okAbove && topChest.state.items[0] && topChest.state.items[0].id === 'stone' && topChest.state.items[0].count === 4,
      { below: aBelow && { reason: aBelow.reason, blocker: aBelow.blocker }, above: aAbove && { reason: aAbove.reason } });
    clearInterval(room3.timer);
  }

  clearInterval(SERVER.timer);
  const passed = checks.filter(Boolean).length;
  console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1;
})().catch((e) => { console.error('FATAL', e); process.exit(1); });

// Small helper for the isolated window/floor rooms above.
function addClientFor(room, name) {
  const id = 'probe' + name.toLowerCase();
  const c = { id, name, color: '#4f8fc0', guestId: id, guestName: name, guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', remoteAddress: '127.0.0.1', sent: [], room: null, send(m) { this.sent.push(m); } };
  room.join(c); c.sent.length = 0;
  c.player.x = 0; c.player.y = 1; c.player.z = 0; c.player.alive = true; c.player.health = 100;
  return c;
}
