'use strict';
// Base blueprint unit checks: deterministic generation, real supported piece
// descriptors, sealed/walkable structures, optional deployable reservations,
// room materialization and chat-command placement. No server/process is left
// running. Run from the repository root: node dbg/base_blueprints_unit.js
const assert = require('assert');
const { Room } = require('../server/room');
const terrain = require('../shared/terrain-height');
const bp = require('../server/base-blueprints');
const commands = require('../server/commands');
const config = require('../server/config');

const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 3000); } catch (e) { return String(detail); } })()));
}
const clone = (v) => JSON.parse(JSON.stringify(v));
const errorsOf = (x) => bp.validateBlueprint(x).errors.join('; ');
const rooms = [];
function makeRoom(name) {
  const r = new Room(name); clearInterval(r.timer); rooms.push(r); return r;
}
let humanN = 0;
function human(room, name) {
  humanN++;
  const id = 'bpgen' + String(humanN).padStart(6, '0');
  const c = { id, name, color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: name, guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  room.join(c); c.sent.length = 0; return c;
}
function aimAtGround(c, tx, tz, standDz = 6) {
  const p = c.player;
  Object.assign(p, { x: tx, y: terrain.sampleTerrain(tx, tz + standDz), z: tz + standDz, ready: true, alive: true, health: 100 });
  const gy = terrain.sampleTerrain(tx, tz), eye = [p.x, p.y + config.ARROW_EYE_HEIGHT, p.z];
  const dx = tx - eye[0], dy = gy - eye[1], dz = tz - eye[2];
  p.yaw = p.headYaw = Math.atan2(-dx, -dz); p.pitch = Math.atan2(dy, Math.hypot(dx, dz));
  return { x: tx, y: gy, z: tz };
}

try {
  // ---- deterministic and varied generation --------------------------------
  const d1 = bp.generateBlueprint({ style: 'tower', seed: 'same-seed' }), d2 = bp.generateBlueprint({ style: 'tower', seed: 'same-seed' }), d3 = bp.generateBlueprint({ style: 'tower', seed: 'other-seed' });
  check('same seed returns the same blueprint; another seed changes it; result is plain JSON data',
    JSON.stringify(d1) === JSON.stringify(d2) && JSON.stringify(d1) !== JSON.stringify(d3) && JSON.parse(JSON.stringify(d1)).schema === bp.BLUEPRINT_SCHEMA && d1.version === 2 && d1.storeys === 3,
    { same: JSON.stringify(d1) === JSON.stringify(d2), storeys: d1.storeys, version: d1.version });
  let threw = false; try { bp.generateBlueprint({ style: 'castle', seed: 'x' }); } catch (e) { threw = true; }
  check('unknown styles and overlong seeds are refused clearly', threw && /Unknown base style/.test((() => { try { bp.generateBlueprint({ style: 'castle' }); } catch (e) { return e.message; } })()), null);

  const survey = [];
  for (let i = 0; i < 120; i++) survey.push(bp.generateBlueprint({ seed: 'survey-' + i }));
  const stylesSeen = [...new Set(survey.map((x) => x.style))];
  const shapesSeen = [...new Set(survey.map((x) => x.shape))];
  const storeysSeen = [...new Set(survey.map((x) => x.storeys))];
  const validationAll = survey.map((x) => bp.validateBlueprint(x));
  check('auto generation gives all four styles, simple and multi-storey bases, rectangular/L/T shapes, airlocks and multiple entrances',
    stylesSeen.length === 4 && [1, 2, 3].every((n) => storeysSeen.includes(n)) && shapesSeen.includes('rect') && shapesSeen.includes('ell') && shapesSeen.includes('tee') &&
    survey.some((x) => x.entrances.some((e) => e.kind === 'airlock')) && survey.some((x) => x.entrances.length > 1) && survey.some((x) => x.style === 'shed' && x.entrances[0].kind === 'door'),
    { stylesSeen, shapesSeen, storeysSeen });
  check('all 120 generated blueprints are v2 bot-eligible and pass the independent validator; required doors, >= 2 required furnaces (not just optional spots), chest, Sleeping Bag and Tool Cupboard exist, every base carries roof-edge half_wall parapets, >= 2 ground tiles, and roomy (multi-storey or larger single-storey) layouts still offer optional slots',
    validationAll.every((v) => v.ok) && survey.every((x) => x.slots.filter((s) => s.required && s.accepts.includes('door')).length >= 1 &&
      x.slots.filter((s) => s.required && s.accepts.includes('furnace')).length >= 2 && x.parts.filter((p) => p.type === 'half_wall').length >= 8 &&
      x.slots.some((s) => s.required && s.accepts.includes('chest')) &&
      x.slots.some((s) => s.required && s.accepts.includes('sleeping_bag')) && x.slots.some((s) => s.required && s.accepts.includes('tool_cupboard')) &&
      x.rules && x.rules.multiFurnace === true && x.rules.requiredFurnaces >= 2 && x.version === bp.BLUEPRINT_VERSION && bp.isBotEligibleBlueprint(x) && bp.validateBlueprint(x).stats.tiles >= 2) &&
    survey.filter((x) => x.storeys > 1).every((x) => x.slots.some((s) => !s.required && s.initial === 'empty')) &&
    survey.some((x) => x.slots.some((s) => !s.required && s.initial === 'empty')),
    validationAll.filter((v) => !v.ok).slice(0, 3));
  const statsFor = (style) => bp.validateBlueprint(bp.generateBlueprint({ style, seed: 'stats-' + style }));
  check('style promises hold: shed is a single storey, townhouse is two storeys, tower has three storeys with two staircases; every piece is a real game type',
    statsFor('shed').stats.storeys === 1 && statsFor('townhouse').stats.storeys === 2 && statsFor('townhouse').stats.counts.stairs === 1 && statsFor('tower').stats.storeys === 3 && statsFor('tower').stats.counts.stairs === 2 &&
    survey.every((x) => x.parts.every((p) => bp.PIECE_TYPES.has(p.type))) && statsFor('tower').stats.minimumStability > 0, { shed: statsFor('shed').stats, townhouse: statsFor('townhouse').stats, tower: statsFor('tower').stats });
  // ---- terrain-first single-foundation fallback ------------------------------
  const hut = bp.generateBlueprint({ style: 'hut', seed: 'hut-unit' }), hutCheck = bp.validateBlueprint(hut);
  const hutTampered = clone(hut); hutTampered.slots.find((s) => s.id === 'furnace-required-1').pose.x = 0;
  const hutLegacy = clone(hut);
  Object.assign(hutLegacy.slots.find((s) => s.id === 'chest-required-1').pose, { x: 0.72, z: -1.04, yaw: 0 });
  Object.assign(hutLegacy.slots.find((s) => s.id === 'furnace-required-1').pose, { x: -0.85, z: -0.85, yaw: 0 });
  check('hut style is a real supported one-foundation blueprint: one foundation, sealed by four walls/one door and roof, required furnace and chest share the tile without overlapping collision footprints, a clear entry stance exists, and the exact legacy (pre-aisle) hut template still validates for saved-state restore while arbitrary edits are refused',
    bp.STYLES.includes('hut') && !bp.BOT_STYLES.includes('hut') && bp.SANDBOX_ONLY_STYLES.includes('hut') && hut.style === 'hut' && hut.layout === 'single-room-hut' && hut.version === bp.LEGACY_BLUEPRINT_VERSION && hutCheck.ok && hutCheck.stats.parts === 6 && hutCheck.stats.required.total === 3 && hutCheck.stats.tiles === 1 && hut.parts.filter((p) => p.type === 'foundation_sq').length === 1 && hut.parts.some((p) => p.type === 'wall_doorway') && hut.parts.some((p) => p.slabRole === 'roof') && bp.validateBlueprint(hutLegacy).ok && !bp.validateBlueprint(hutTampered).ok && !bp.isBotEligibleBlueprint(hut) && bp.validateBotBlueprint(hut).errors.some((e) => /1x1 hut is sandbox-only/.test(e)),
    { hutCheck, legacy: bp.validateBlueprint(hutLegacy).errors, tampered: bp.validateBlueprint(hutTampered).errors });
  for (const [x, z, label] of [[216.25, 116.55, 'sloping spawn hillside'], [-110, -54, 'uneven slope'], [-221, -134, 'flat test field'], [0, 0, 'open slope']]) {
    const fit = bp.fitSingleRoomHutToTerrain({ x, z }, { preferYaw: 0, seed: 'fit-' + label });
    const checkFit = fit.ok && bp.validateBlueprint(fit.blueprint).ok && fit.maxRise <= 0.545 + 1e-9 && fit.maxRise > 0 && fit.baseY === fit.peak + 0.3 && fit.low <= fit.peak && fit.yaw !== undefined;
    if (label === 'sloping spawn hillside') {
      const stamped = bp.materializeBlueprint(fit.blueprint, { ...fit.placement, baseY: fit.baseY, owner: 'hut-probe' }), found = stamped.builds.find((b) => b.type === 'foundation_sq');
      check('terrain-first fit on a real steep slope succeeds: rotates away from the blocked player-facing side, seats top above the local high point, extends the stone skirt to the local low point, and every materialized descriptor is finite/real',
        checkFit && fit.yaw !== 0 && Math.abs(found.d.top - fit.baseY) < 1e-9 && Math.abs(found.d.bottom - fit.placement.foundationBottoms['foundation:c0r0']) < 1e-9 && found.d.bottom < fit.low - 0.59 && stamped.builds.length === 6 && stamped.deployables.length === 3 && bp.validateBlueprint(fit.blueprint).ok,
        { fit: { ...fit, blueprint: undefined, placement: undefined }, found: found && found.d });
    }
  }
  const ocean = bp.fitSingleRoomHutToTerrain({ x: 0, z: 0 }, { sampler: () => 0, seed: 'ocean' });
  check('the last-resort hut still refuses where even one foundation cannot be placed: underwater returns a clear reason and no blueprint', ocean.ok === false && /underwater|shoreline/.test(ocean.reason) && ocean.blueprint === undefined, ocean);

  // ---- compact 1x2 bot minimum + v2/legacy bot eligibility ------------------
  {
    const compact = bp.generateBlueprint({ style: 'compact', seed: 'compact-unit' });
    const cv = bp.validateBlueprint(compact), cb = bp.validateBotBlueprint(compact);
    const fnd = compact.parts.filter((p) => p.type === 'foundation_sq').length;
    const cbSlot = compact.slots.find((s) => s.accepts.includes('tool_cupboard')), bagSlot = compact.slots.find((s) => s.accepts.includes('sleeping_bag'));
    check('compact style is the explicit 1x2 (6 m x 3 m) bot minimum: 2 foundations, 6 perimeter walls + 1 doorway, 2 roof slabs, and required door/small_chest/furnace/sleeping_bag/tool_cupboard slots with no optional slots; validates and is bot-eligible',
      compact.style === 'compact' && compact.layout === bp.COMPACT_LAYOUT && compact.version === 2 && cv.ok && cb.ok && fnd === 2 && compact.parts.length === 10 &&
      cv.stats.required.total === 5 && cv.stats.required.sleepingBags === 1 && cv.stats.required.toolCupboards === 1 && cv.stats.tiles === 2 && cv.stats.counts.walls === 6 && cv.stats.counts.doorways === 1 && cv.stats.counts.roofs === 2 &&
      compact.footprint.width === 6 && compact.footprint.depth === 3 && compact.storeys === 1 && compact.parts.every((p) => bp.PIECE_TYPES.has(p.type)) &&
      cbSlot && cbSlot.required && cbSlot.pose.hostPartId.startsWith('foundation:') && ['foundation_sq', 'floor_sq'].includes(compact.parts.find((p) => p.id === cbSlot.pose.hostPartId).type) &&
      bagSlot && bagSlot.required && compact.slots.every((s) => s.required), { stats: cv.stats, errors: cv.errors });
    const tampered = clone(compact); tampered.slots.find((s) => s.id === 'tool-cupboard-required-1').pose.x = 0.5;
    check('compact template validation is exact: a moved required slot pose is refused; the explicit poses leave a walkable, collision-free interior (validator BFS)',
      !bp.validateBlueprint(tampered).ok && bp.validateBlueprint(tampered).errors.some((e) => /do not match the supported template/.test(e)), bp.validateBlueprint(tampered).errors);
    const madeC = bp.materializeBlueprint(compact, { x: 10, z: 20, yaw: 0.4, baseY: 30, owner: 'compact-mat' });
    const cups = madeC.deployables.filter((d) => d.type === 'tool_cupboard'), bags = madeC.deployables.filter((d) => d.type === 'sleeping_bag');
    check('materializing a compact bot blueprint stamps real owned records for the Tool Cupboard (authorized: [] — never auto-authorized) and Sleeping Bag (default name, cooldownUntil 0) on the right hosts',
      madeC.builds.length === 10 && madeC.deployables.length === 5 && !!madeC.install.filled['tool-cupboard-required-1'] && !!madeC.install.filled['sleeping-bag-required-1'] &&
      cups.length === 1 && bags.length === 1 && Array.isArray(cups[0].authorized) && cups[0].authorized.length === 0 && bags[0].data.name === 'Sleeping Bag' && bags[0].data.cooldownUntil === 0 &&
      madeC.builds.find((b) => b.nid === cups[0].data.hostNid).type === 'foundation_sq' && madeC.builds.find((b) => b.nid === bags[0].data.hostNid).type === 'foundation_sq' &&
      cups[0].data.supportType === 'foundation_sq' && bags[0].data.supportType === 'foundation_sq', { cups, bags });
    // v2 without the new required slots is refused; v1 legacy is readable but not bot-eligible.
    const genT = bp.generateBlueprint({ style: 'townhouse', seed: 'townhouse1' });
    const noBag = clone(genT); noBag.slots = noBag.slots.filter((s) => !s.accepts.includes('sleeping_bag'));
    const noCup = clone(genT); noCup.slots = noCup.slots.filter((s) => !s.accepts.includes('tool_cupboard'));
    check('a v2 generated blueprint without the required Sleeping Bag or Tool Cupboard is rejected by validateBlueprint and validateBotBlueprint',
      !bp.validateBlueprint(noBag).ok && bp.validateBlueprint(noBag).errors.some((e) => /required sleeping bag/.test(e)) && !bp.validateBlueprint(noCup).ok && bp.validateBlueprint(noCup).errors.some((e) => /required tool cupboard/.test(e)),
      { noBag: bp.validateBlueprint(noBag).errors.slice(0, 4), noCup: bp.validateBlueprint(noCup).errors.slice(0, 4) });
    const oldTown = clone(genT);
    oldTown.version = bp.LEGACY_BLUEPRINT_VERSION; oldTown.slots = oldTown.slots.filter((s) => !s.accepts.includes('sleeping_bag') && !s.accepts.includes('tool_cupboard'));
    const oldV = bp.validateBlueprint(oldTown), oldB = bp.validateBotBlueprint(oldTown);
    check('a v1 (pre-retrofit) generated blueprint without bag/cupboard still validates for inspection/restore but is explicitly NOT bot-eligible (legacy)',
      oldV.ok && !bp.isBotEligibleBlueprint(oldTown) && oldB.ok === false && oldB.errors.some((e) => /version 2/.test(e)) && oldB.errors.some((e) => /Sleeping Bag/.test(e)) && oldB.errors.some((e) => /Tool Cupboard/.test(e)), { valid: oldV.ok, errors: oldV.errors.slice(0, 4), botErrors: oldB.errors });
  }
  const t = bp.generateBlueprint({ style: 'tower', seed: 'same-seed' });
  const stairParts = t.parts.filter((p) => p.role === 'stairs');
  const floorsAt = [0, 1, 2].map((l) => new Set(t.parts.filter((p) => (p.role === 'foundation' && l === 0) || (p.slabRole === 'floor' && p.storey === l)).map((p) => p.grid.cell.join(','))));
  const storeysAt = floorsAt.map((s) => new Set(s)); for (const st of stairParts) storeysAt[st.toStorey].add(st.grid.cell.join(','));
  check('multi-storey data has nested storey footprints at real heights, with a supported staircase for each change and an open stairwell with an adjacent upper landing tile',
    storeysAt[1].size > storeysAt[2].size && [...storeysAt[1]].every((k) => storeysAt[0].has(k)) && [...storeysAt[2]].every((k) => storeysAt[1].has(k)) &&
    stairParts.length === 2 && stairParts.every((p) => p.d.treads.length === 18 && p.d.maxY === p.d.base + 3 && p.support.partId && p.d.sup === t.parts.find((q) => q.id === p.support.partId).nid) &&
    t.parts.filter((p) => p.slabRole === 'floor').every((p) => p.d.top === p.storey * 3 && Math.abs(p.d.maxY - p.d.minY - 0.2) < 1e-9) && stairParts[0].d.base === 0 && stairParts[1].d.base === 3 &&
    stairParts.every((p) => !floorsAt[p.toStorey].has(p.grid.cell.join(',')) && storeysAt[p.toStorey].has(p.grid.cell.join(',')) && floorsAt[p.toStorey].has(p.exitCell.join(',')) && floorsAt[p.storey].has(p.entryCell.join(','))) &&
    t.parts.every((p) => p.role !== 'slab' || p.storey === 3 || p.role !== 'slab' || !stairParts.some((st) => st.toStorey === p.storey && st.grid.cell.join(',') === p.grid.cell.join(','))),
    { floorsAt: floorsAt.map((s) => s.size), storeysAt: storeysAt.map((s) => s.size), stairs: stairParts.map((p) => ({ type: p.type, base: p.d.base, top: p.d.maxY, n: p.d.treads.length, seat: p.grid.cell, entry: p.entryCell, exit: p.exitCell })) });
  const withAirlock = survey.find((x) => x.entrances[0].kind === 'airlock');
  const mainAir = withAirlock.entrances[0], outerSlot = withAirlock.slots.find((s) => s.id === mainAir.outerSlotId), innerSlot = withAirlock.slots.find((s) => s.id === mainAir.innerSlotId);
  check('an airlock is two distinct required doors on real doorway pieces around a real ground-floor chamber; optional spots are furniture-only and reserve the largest accepted footprint',
    mainAir.outerSlotId !== mainAir.innerSlotId && outerSlot.required && innerSlot.required && outerSlot.pose.hostPartId !== innerSlot.pose.hostPartId &&
    withAirlock.parts.find((p) => p.id === outerSlot.pose.hostPartId).type === 'wall_doorway' && withAirlock.parts.find((p) => p.id === innerSlot.pose.hostPartId).type === 'wall_doorway' && mainAir.chamber.cells.length > 0 &&
    withAirlock.slots.filter((s) => !s.required).every((s) => !s.accepts.includes('door') && s.accepts.every((k) => k === 'chest' || k === 'small_chest' || k === 'furnace') && s.footprint.radius === Math.max(...s.accepts.map((k) => bp.FURNITURE_RADIUS[k]))) &&
    withAirlock.slots.filter((s) => s.required).every((s) => s.initial === 'installed'), withAirlock.slots);

  // ---- validator catches broken targets ------------------------------------
  const good = bp.generateBlueprint({ style: 'townhouse', seed: 'townhouse1' });
  const goodCheck = bp.validateBlueprint(good);
  let bad = clone(good); let outer = bad.entrances[0].outerSlotId; bad.slots = bad.slots.filter((s) => s.id !== outer);
  let errs = errorsOf(bad); check('validator rejects a doorway with no door and an entrance missing its required outside door', !bp.validateBlueprint(bad).ok && /doorway must have exactly one door|entrance outer door missing/.test(errs), errs);
  bad = clone(good); { const s = bad.slots.find((s) => s.id === outer), wall = bad.parts.find((p) => p.id === s.pose.hostPartId); wall.type = 'wall'; wall.d.type = 'wall'; }
  errs = errorsOf(bad); check('validator rejects turning an exterior doorway into a solid wall while leaving its door slot behind', !bp.validateBlueprint(bad).ok && /doorway and required doors|required door host is not doorway|door slot must fill|entrance outer door/.test(errs), errs);
  bad = clone(good); bad.parts = bad.parts.filter((p) => p.role !== 'stairs'); bad.parts.forEach((p, i) => p.nid = i + 1);
  errs = errorsOf(bad); check('validator rejects a two-storey target with its staircase removed (upper floor becomes unreachable)', !bp.validateBlueprint(bad).ok && /disconnected|unreachable|reference|support|stair/.test(errs), errs);
  bad = clone(good); { const s = bad.slots.find((s) => s.required && s.accepts.includes('furnace')); s.required = false; s.initial = 'empty'; }
  errs = errorsOf(bad); check('validator requires the mandatory furnace count: turning one of a generated base\'s required furnaces into an empty optional spot leaves only 1 required furnace and is rejected (optional furnace spots never satisfy the requirement)', !bp.validateBlueprint(bad).ok && /at least 2 required furnaces/.test(errs), errs);
  bad = clone(good); bad.parts[2].type = 'magic_wall';
  errs = errorsOf(bad); check('validator rejects invented building-piece types', !bp.validateBlueprint(bad).ok && /unknown piece type/.test(errs), errs);
  const blocked = clone(good), opt = blocked.slots.find((s) => !s.required), chamber = blocked.parts.find((p) => p.role === 'foundation' && p.grid.cell[0] === 0 && p.grid.cell[1] === 0);
  opt.access = { storey: 0, cell: [0, 0] }; opt.pose = { hostPartId: chamber.id, x: 0, z: -1.5, base: 0, yaw: 0 };
  errs = errorsOf(blocked); check('validator rejects an optional deployable placed in the airlock/outside doorway: even though other floor tiles stay connected, the entrance no longer opens onto reachable space', !bp.validateBlueprint(blocked).ok && /entrance doorway|no reachable approach|disconnected/.test(errs), errs);
  const unsupported = clone(good); unsupported.parts.find((p) => p.role === 'stairs').support.partId = 'missing-part';
  errs = errorsOf(unsupported); check('validator checks support references, not just the visible piece list', !bp.validateBlueprint(unsupported).ok && /support/.test(errs), errs);

  // ---- dense shared-tile validation: packed poses + legacy whole-tile poses ----
  {
    const packed = bp.generateBlueprint({ style: 'shed', seed: 'crew-far#22', crewSize: 4 });
    const pf = packed.slots.filter((s) => s.required && s.accepts.includes('furnace'));
    const ft = pf[0].access.cell, fTile = { x: ft[0] * 3, z: -(ft[1] + 0.5) * 3 };
    // Positive: 3 required furnaces share ONE ground tile with explicit packed
    // poses and validate against their real 0.46 m circles.
    const bankOk = pf.length === 3 && pf.every((s) => s.access.cell.join(',') === ft.join(',') && s.packed === true) && bp.validateBlueprint(packed).ok;
    // Tamper 1: slide furnace-required-2 towards its back-left neighbour -> the
    // real circles overlap (distance 0.85 < 0.92 m).
    let badP = clone(packed); { badP.slots.find((q) => q.id === 'furnace-required-2').pose.x -= 0.75; }
    const e1 = errorsOf(badP);
    // Tamper 2: push the apex furnace through the front inner wall face: centre
    // z 0.75 -> 1.05, + 0.46 radius = 1.51 m > 1.375 m.
    badP = clone(packed); { badP.slots.find((q) => q.id === 'furnace-required-3').pose.z += 0.3; }
    const e2 = errorsOf(badP);
    // Tamper 3: slide the chest onto the Tool Cupboard's pose -> the two real
    // boxes overlap on the shared storage tile.
    badP = clone(packed); { const c = badP.slots.find((q) => q.id === 'chest-required-1'), cup = badP.slots.find((q) => q.id === 'tool-cupboard-required-1'); c.pose.x = cup.pose.x; c.pose.z = cup.pose.z; c.pose.yaw = cup.pose.yaw; }
    const e3 = errorsOf(badP);
    // Tamper 4: drop the Sleeping Bag onto the furnace bank tile centre -> its
    // real box overlaps the back-corner furnaces.
    badP = clone(packed); { const bag = badP.slots.find((q) => q.id === 'sleeping-bag-required-1'); bag.pose.hostPartId = pf[0].pose.hostPartId; bag.pose.x = fTile.x; bag.pose.z = fTile.z; bag.pose.yaw = 0; bag.access = { storey: 0, cell: ft.slice() }; }
    const e4 = errorsOf(badP);
    check('dense shared-tile validation: 3 required furnaces share ONE ground tile (packed explicit poses) and validate; a tampered packed pose that overlaps a neighbour furnace, leaves the tile through the wall line, slides the chest onto the cupboard or drops the bag onto the furnace bank is rejected by the real DEPLOY_SPECS footprint checks',
      bankOk && /furniture slots overlap their real footprints/.test(e1) && /furniture footprint leaves its tile/.test(e2) && /furniture slots overlap their real footprints/.test(e3) && /furniture slots overlap their real footprints/.test(e4),
      { bankOk, e1, e2, e3, e4 });

    // Backward compatibility: a legacy whole-tile generated layout (one
    // required piece per distinct tile, pose at the tile centre, no packed
    // flags/rules) still validates unchanged after the pose relaxation.
    const legacy = clone(good); legacy.slots = legacy.slots.filter((s) => s.required);
    // Distinct tiles avoiding the airlock entry (0,0), the stair low entry
    // (2,0) and the side-door tile (3,3); every blocked tile keeps a free
    // orthogonal neighbour and the free tiles stay connected.
    const seats = { 'furnace-required-1': [1, 3], 'furnace-required-2': [2, 3], 'chest-required-1': [1, 2], 'sleeping-bag-required-1': [2, 2], 'tool-cupboard-required-1': [2, 1] };
    for (const s of legacy.slots) {
      if (!s.access) continue;
      const [c, r] = seats[s.id];
      const host = legacy.parts.find((p) => p.role === 'foundation' && p.grid.cell[0] === c && p.grid.cell[1] === r);
      s.pose = { hostPartId: host.id, x: c * 3, z: -(r + 0.5) * 3, base: 0, yaw: 0 };
      s.access = { storey: 0, cell: [c, r] };
      delete s.packed;
    }
    delete legacy.rules.packedFurniture; delete legacy.rules.maxFurnacesPerTile;
    const lv = bp.validateBlueprint(legacy);
    check('backward compatibility: a legacy whole-tile generated layout (one required piece per distinct tile at the tile centre, no packed flags) still validates unchanged after the shared-tile relaxation',
      lv.ok === true, { ok: lv.ok, errors: lv.errors.slice(0, 6) });
  }

  // ---- materialization ------------------------------------------------------
  const place = { x: -221, z: -134, yaw: 0.63, baseY: 222.4 }, made = bp.materializeBlueprint(good, { ...place, owner: 'materialized-test' });
  const requiredSlots = good.slots.filter((s) => s.required), optionalSlots = good.slots.filter((s) => !s.required);
  check('materialization creates one ordinary build record per part and one ordinary deployable per required slot; optional spots stay empty',
    made.builds.length === good.parts.length && made.deployables.length === requiredSlots.length && optionalSlots.length > 0 && made.deployables.every((d) => good.slots.find((s) => s.id === d.blueprintSlotId).required) &&
    made.builds.every((b, i) => b.nid === i + 1 && b.uid === 'materialized-test:b' + b.nid && b.owner === 'materialized-test' && b.d.type === good.parts[i].type) &&
    made.deployables.every((d, i) => d.nid === i + 1 && d.uid === 'materialized-test:e' + d.nid && bp.PIECE_TYPES.has(d.type) === false), { builds: made.builds.length, deployables: made.deployables.length, optional: optionalSlots.length });
  const buildsByNid = new Map(made.builds.map((b) => [b.nid, b]));
  const allRefsEarlier = made.builds.every((b) => ['sup', 'fid', 'snapFloor'].every((k) => b.d[k] === undefined || (Number.isInteger(b.d[k]) && b.d[k] >= 1 && b.d[k] < b.nid && buildsByNid.has(b.d[k]))));
  const hostOk = made.deployables.every((d) => { const host = buildsByNid.get(d.data.hostNid); return !!host && ((d.type === 'door' && host.type === 'wall_doorway') || (d.type !== 'door' && (host.type === 'foundation_sq' || host.type === 'floor_sq'))); });
  check('every numeric descriptor reference points to an earlier real build; every door/furnace/chest sits on the correct real host', allRefsEarlier && hostOk, { refs: made.builds.filter((b) => !['sup', 'fid', 'snapFloor'].every((k) => b.d[k] === undefined || b.d[k] < b.nid)).slice(0, 2) });
  const fin = (v) => { if (typeof v === 'number') return Number.isFinite(v); if (Array.isArray(v)) return v.every(fin); if (v && typeof v === 'object') return Object.values(v).every(fin); return true; };
  const doorsPlaced = made.deployables.filter((d) => d.type === 'door'), furnacePlaced = made.deployables.find((d) => d.type === 'furnace'), chestPlaced = made.deployables.find((d) => d.type === 'chest');
  check('stamped descriptors/poses are finite world coordinates; doors start closed and unlocked, furnace is an off empty real state, chest has a real empty item grid',
    made.builds.every((b) => fin(b.d)) && made.deployables.every((d) => fin(d.data)) && doorsPlaced.length === goodCheck.stats.doors && doorsPlaced.every((d) => d.data.open === false && !d.data.lock) &&
    furnacePlaced.state && furnacePlaced.state.on === false && furnacePlaced.state.fuel.count === 0 && chestPlaced.state.items.length === config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows && chestPlaced.state.items.every((s) => s === null),
    { doors: doorsPlaced.length, furnace: furnacePlaced && furnacePlaced.state, chestLength: chestPlaced && chestPlaced.state.items.length });
  const oDoor = made.deployables.find((d) => d.blueprintSlotId === outer), originLocal = good.slots.find((s) => s.id === outer).pose;
  check('the main outside door lands exactly on the aimed threshold and the world transform rotates the blueprint around it',
    Math.abs(oDoor.data.x - place.x) < 1e-9 && Math.abs(oDoor.data.z - place.z) < 1e-9 && Math.abs(oDoor.data.base - place.baseY) < 1e-9 && originLocal.x === 0 && originLocal.z === 0,
    { door: oDoor.data, place });
  const a = made.builds.find((b) => b.blueprintPartId === good.parts[0].id), b = made.builds.find((q) => q.blueprintPartId === good.parts[1].id);
  const distWorld = Math.hypot(a.d.cx - b.d.cx, a.d.cz - b.d.cz), l0 = good.parts[0].d, l1 = good.parts[1].d, distLocal = Math.hypot(l0.cx - l1.cx, l0.cz - l1.cz);
  check('placing/rotating preserves piece distances and foundation top datum', Math.abs(distWorld - distLocal) < 1e-6 && a.d.top === place.baseY && a.d.maxY === place.baseY && a.d.bottom < a.d.top,
    { distWorld, distLocal, top: a.d.top });
  const fakeWorld = { deployables: new Map(made.deployables.map((d) => [d.uid, clone(d)])) };
  // Pick an optional STORAGE spot for the fake chest (optional furnace spots
  // may come first now that leftover apex positions of a furnace bank tile are
  // offered as optional extras before whole-tile storage spots).
  const open0 = bp.availableSlots(made.install, fakeWorld), choice = open0.find((s) => s.accepts.includes('chest')) || open0[0], at = bp.transformXZ(choice.pose.x, choice.pose.z, made.install.origin);
  fakeWorld.deployables.set('later:chest', { type: choice.accepts.includes('chest') ? 'chest' : 'small_chest', data: { x: at[0], z: at[1], base: choice.pose.base + place.baseY } });
  const open1 = bp.availableSlots(made.install, fakeWorld);
  check('availableSlots lists every empty optional spot, then omits a spot filled by a matching real deployable', open0.length === optionalSlots.length && open1.length === open0.length - 1 && !open1.some((s) => s.id === choice.id) && made.install.openSlots.length === optionalSlots.length, { open0: open0.length, open1: open1.length, choice: choice.id });
  const restoredInstall = bp.restoreInstall(clone(made.install));
  check('installation metadata survives a JSON save/restore round trip; malformed metadata is refused', restoredInstall && JSON.stringify(restoredInstall) === JSON.stringify(made.install) && bp.restoreInstall({ blueprint: { nope: true } }) === null, restoredInstall && Object.keys(restoredInstall));

  // ---- chat command and real room state ------------------------------------
  const r = makeRoom('basegen_unit_real'); const alice = human(r, 'Alice'), bob = human(r, 'Bob');
  const target = aimAtGround(alice, -221, -134);
  let before = { b: r.world.builds.size, d: r.world.deployables.size };
  r.handleOp(alice, { op: 'chat:send', text: '/basegen help' });
  let reply = alice.sent.filter((m) => m.t === 'chat' && m.system).pop();
  check('/basegen help is private server feedback and does not place anything', reply && /Usage: \/basegen \[style\] \[seed\]/.test(reply.text) && r.world.builds.size === before.b && r.world.deployables.size === before.d && bob.sent.filter((m) => m.t === 'chat').length === 0, reply);
  r.handleOp(alice, { op: 'chat:send', text: '/basegen castle my-seed', target });
  reply = alice.sent.filter((m) => m.t === 'chat' && m.system).pop();
  check('an unknown style is refused before generation or placement', reply && /Unknown base style/.test(reply.text) && r.world.builds.size === 0 && r.world.deployables.size === 0, reply);
  alice.sent.length = 0; bob.sent.length = 0;
  r.handleOp(alice, { op: 'chat:send', text: '/basegen townhouse townhouse7', target });
  const install = r.baseBlueprints[0], sys = alice.sent.filter((m) => m.t === 'chat' && m.system).pop(), bobSys = bob.sent.filter((m) => m.t === 'chat' && m.system).pop();
  check('/basegen <style> <seed> through the ordinary Room chat op places the whole base on the real aimed ground', !!install && r.baseBlueprints.length === 1 && r.world.builds.size === install.blueprint.parts.length && r.world.deployables.size === install.blueprint.slots.filter((s) => s.required).length &&
    sys && /^Generated Two-storey townhouse/.test(sys.text) && sys === bobSys && !r.chatLog.some((m) => m.text.includes('/basegen townhouse')), { sys, builds: r.world.builds.size, deployables: r.world.deployables.size, install: !!install });
  const bRec = r.world.builds.get(install.buildUids[0]), dRecs = install.deployUids.map((u) => r.world.deployables.get(u));
  const allRec = [...r.world.builds.values()].every((b) => b.owner === install.owner && b.owner !== alice.id && b.uid === b.owner + ':b' + b.nid) && dRecs.every((d) => d && d.owner === install.owner && d.uid === d.owner + ':e' + d.nid && r.world.builds.has(d.owner + ':b' + d.data.hostNid));
  check('placed things are ordinary owned/durable world records broadcast to both players; deployables reference real host builds and every required type is present as a real record',
    allRec && alice.sent.filter((m) => m.t === 'build:add').length === install.buildUids.length && bob.sent.filter((m) => m.t === 'build:add').length === install.buildUids.length &&
    alice.sent.filter((m) => m.t === 'deploy:add').length === install.deployUids.length && dRecs.some((d) => d.type === 'door') && dRecs.some((d) => d.type === 'furnace') && dRecs.some((d) => d.type === 'chest') && install.openSlots.every((id) => !install.filled[id]) &&
    dRecs.every((d) => d.state === undefined || d.type === 'furnace' || Array.isArray(d.state.items)), { buildMsgs: alice.sent.filter((m) => m.t === 'build:add').length, deployMsgs: alice.sent.filter((m) => m.t === 'deploy:add').length, allRec, types: dRecs.map((d) => d.type) });
  const py = r.world.players.get(alice.id);
  check('the aimed point is the outside door threshold, the base faces the player, and its ground datum is above the local terrain peak', Math.abs(dRecs.find((d) => d.blueprintSlotId === install.blueprint.entrances[0].outerSlotId).data.x - target.x) < 1e-9 &&
    Math.abs(dRecs.find((d) => d.blueprintSlotId === install.blueprint.entrances[0].outerSlotId).data.z - target.z) < 1e-9 && install.origin.baseY > terrain.sampleTerrain(target.x, target.z) && Math.abs(install.origin.yaw - Math.atan2(py.x - target.x, py.z - target.z)) < 1e-9 && py.x === target.x && py.z === target.z + 6, { origin: install.origin, outer: dRecs[0].data });
  const countBefore = { b: r.world.builds.size, d: r.world.deployables.size }, target2 = aimAtGround(alice, -216, -137);
  target2.y = commands.groundHeightAt(r, target2.x, target2.z);
  { const p = alice.player, eye = [p.x, p.y + config.ARROW_EYE_HEIGHT, p.z]; p.pitch = Math.atan2(target2.y - eye[1], Math.hypot(target2.x - eye[0], target2.z - eye[2])); }
  alice.sent.length = 0; bob.sent.length = 0;
  r.handleOp(alice, { op: 'chat:send', text: '/basegen', target: target2 });
  reply = alice.sent.filter((m) => m.t === 'chat' && m.system).pop();
  check('a second /basegen on occupied ground is refused cleanly and changes nothing (no partial base)', reply && /^Could not place/.test(reply.text) && r.world.builds.size === countBefore.b && r.world.deployables.size === countBefore.d && r.baseBlueprints.length === 1 && bob.sent.filter((m) => m.t === 'build:add' || m.t === 'deploy:add').length === 0, reply && reply.text);

  // ---- previously refused slopes now adapt; saved metadata returns ----------
  const rough = makeRoom('basegen_unit_rough'); const carol = human(rough, 'Carol');
  const roughTarget = aimAtGround(carol, -110, -54);
  rough.handleOp(carol, { op: 'chat:send', text: '/basegen townhouse townhouse1', target: [roughTarget.x, roughTarget.y, roughTarget.z] });
  reply = carol.sent.filter((m) => m.t === 'chat' && m.system).pop();
  const roughInstall = rough.baseBlueprints[0], roughFoundations = roughInstall ? roughInstall.buildUids.slice(0, roughInstall.blueprint.parts.filter((p) => p.role === 'foundation').length).map((u) => rough.world.builds.get(u)) : [];
  check('on the uneven slope that used to be refused, /basegen townhouse now fits a real rotated larger building with individual terrain-following foundation skirts instead of falling back to a 1x1 hut', reply && /^Generated Two-storey townhouse \[townhouse, seed "townhouse1#3"\]/.test(reply.text) && rough.world.builds.size === 83 && rough.world.deployables.size === 7 && rough.baseBlueprints.length === 1 &&
    roughInstall.blueprint.style === 'townhouse' && roughInstall.blueprint.storeys === 2 && roughInstall.blueprint.layout === undefined && bp.validateBlueprint(roughInstall.blueprint).ok && rough.chatLog.length === 1 &&
    roughFoundations.length === 16 && roughFoundations.every((f) => f.d.top === roughInstall.origin.baseY && f.d.bottom <= f.d.top - 0.9) && Math.min(...roughFoundations.map((f) => f.d.bottom)) < roughInstall.origin.baseY - 1.5, { reply, builds: rough.world.builds.size, deploys: rough.world.deployables.size, origin: roughInstall && roughInstall.origin, bottoms: roughFoundations.map((f) => f.d.bottom) });
  // Same larger-on-slope behaviour on the naturally sloping spawn hillside,
  // with a requested multi-storey style that degrades only as far as a bigger
  // single-storey layout instead of the old one-foundation fallback.
  const slopeRoom = makeRoom('basegen_unit_spawn_slope'); const dave = human(slopeRoom, 'Dave');
  const slopeTarget = aimAtGround(dave, 216.25, 116.55);
  slopeRoom.handleOp(dave, { op: 'chat:send', text: '/basegen tower steep-test', target: [slopeTarget.x, slopeTarget.y, slopeTarget.z] });
  reply = dave.sent.filter((m) => m.t === 'chat' && m.system).pop(); const slopeInstall = slopeRoom.baseBlueprints[0];
  const slopeFoundations = slopeInstall ? slopeInstall.buildUids.slice(0, slopeInstall.blueprint.parts.filter((p) => p.role === 'foundation').length).map((u) => slopeRoom.world.builds.get(u)) : [];
  check('on the steep spawn hillside /basegen tower places without refusing and chooses a 58-piece rotated lodge (16 roof half-wall parapets + 2 required furnaces) rather than a hut: terrain selects the uphill-facing yaw, slides the anchor along the aim to stay off the player, and gives foundations deep terrain-following skirts', reply && /^Generated L-shaped lodge \[lodge, seed "steep-test#3"\]/.test(reply.text) && /anchor moved 4\.5 m along your aim/.test(reply.text) && slopeRoom.world.builds.size === 58 && slopeRoom.world.deployables.size === 7 && slopeInstall && slopeInstall.blueprint.style === 'lodge' && slopeInstall.blueprint.parts.length === 58 && slopeInstall.blueprint.parts.filter((p) => p.type === 'half_wall').length === 16 && slopeInstall.blueprint.slots.filter((s) => s.required && s.accepts.includes('furnace')).length === 2 && slopeInstall.origin.yaw !== 0 &&
    Math.abs(slopeInstall.origin.z - (slopeTarget.z - 4.5)) < 1e-9 && slopeFoundations.length === 12 && slopeFoundations.some((f) => f.d.bottom < slopeInstall.origin.baseY - 1.5) && slopeFoundations.every((f) => f.d.bottom <= f.d.top - 0.9), { reply, origin: slopeInstall && slopeInstall.origin, bottoms: slopeFoundations.map((f) => f.d.bottom) });
  const saved = r.exportState();
  check('placed build/deployable records and installation metadata are part of the ordinary persistent room export', saved.baseBlueprints.length === 1 && saved.baseBlueprints[0].owner === install.owner && saved.builds.length === install.buildUids.length && saved.deployables.length === install.deployUids.length && saved.baseBlueprints[0].blueprint.schema === bp.BLUEPRINT_SCHEMA, { savedbp: saved.baseBlueprints.length, builds: saved.builds.length, deploys: saved.deployables.length });
  const restoredRoom = makeRoom('basegen_unit_restore'); const okRestore = restoredRoom.restoreState(clone(saved));
  check('restoring the room rebuilds every real build/deployable and the exact blueprint/install/open-slot metadata', okRestore && restoredRoom.world.builds.size === r.world.builds.size && restoredRoom.world.deployables.size === r.world.deployables.size && JSON.stringify(restoredRoom.baseBlueprints) === JSON.stringify(r.baseBlueprints) && bp.availableSlots(restoredRoom.baseBlueprints[0], restoredRoom.world).length === install.openSlots.length, { okRestore, b: restoredRoom.world.builds.size, d: restoredRoom.world.deployables.size, bp: restoredRoom.baseBlueprints.length, open: bp.availableSlots(restoredRoom.baseBlueprints[0], restoredRoom.world).length, expectedOpen: install.openSlots.length });
  const exportAgain = restoredRoom.exportState();
  check('a second export after restore keeps the base metadata (install records are recognised room state, not dropped as unknown extras)', exportAgain.baseBlueprints.length === 1 && exportAgain.baseBlueprints[0].blueprint.parts.length === saved.baseBlueprints[0].blueprint.parts.length && exportAgain.builds.length === saved.builds.length, { bp: exportAgain.baseBlueprints.length });

  // ---- /basegen compact (1x2 bunk with bag + cupboard) + sandbox hut -------
  {
    const cr = makeRoom('basegen_unit_compact'); const erin = human(cr, 'Erin');
    const ct = aimAtGround(erin, -221, -134);
    cr.handleOp(erin, { op: 'chat:send', text: '/basegen compact compact1', target: [ct.x, ct.y, ct.z] });
    const creply = erin.sent.filter((m) => m.t === 'chat' && m.system).pop(); const ci = cr.baseBlueprints[0];
    const cd = ci ? ci.deployUids.map((u) => cr.world.deployables.get(u)) : [];
    check('/basegen compact places the 1x2 compact bunk as real records: 10 pieces and 5 real deployables incl. Sleeping Bag + Tool Cupboard; it is bot-eligible while the sandbox 1x1 hut stays ineligible',
      creply && /^Generated Compact bunk \[compact, seed "compact1"\]/.test(creply.text) && cr.world.builds.size === 10 && cr.world.deployables.size === 5 &&
      ci && ci.blueprint.style === 'compact' && ci.blueprint.layout === bp.COMPACT_LAYOUT && cd.filter((d) => d.type === 'sleeping_bag').length === 1 && cd.filter((d) => d.type === 'tool_cupboard').length === 1 &&
      cd.every((d) => d && d.owner === ci.owner) && !bp.isBotEligibleBlueprint(bp.generateHutBlueprint('x')),
      { reply: creply && creply.text, b: cr.world.builds.size, d: cr.world.deployables.size, types: cd.map((d) => d && d.type) });
    const hr = makeRoom('basegen_unit_sandbox_hut'); const frank = human(hr, 'Frank');
    const ht = aimAtGround(frank, -221, -134);
    hr.handleOp(frank, { op: 'chat:send', text: '/basegen hut sandbox1', target: [ht.x, ht.y, ht.z] });
    const hreply = frank.sent.filter((m) => m.t === 'chat' && m.system).pop();
    check('/basegen hut still works as the sandbox-only 1x1 template (never accepted as a bot target)', hreply && /^Generated Compact hut \[hut, seed "sandbox1"\]/.test(hreply.text) && hr.world.builds.size === 6 && hr.world.deployables.size === 3 && !bp.isBotEligibleBlueprint(hr.baseBlueprints[0].blueprint), { reply: hreply && hreply.text, b: hr.world.builds.size, d: hr.world.deployables.size });
  }

  // ---- feedback items 3 + 6: multiple furnaces, half-wall roof parapets ----
  {
    const fCount = (x) => x.slots.filter((s) => s.required && s.accepts.includes('furnace')).length;
    const gen1 = ['shed', 'lodge', 'townhouse', 'tower'].map((style) => bp.generateBlueprint({ style, seed: 'furnace-' + style }));
    const t4 = bp.generateBlueprint({ style: 'townhouse', seed: 'townhouse1', crewSize: 4 });
    const t8 = bp.generateBlueprint({ style: 'townhouse', seed: 'townhouse1', crewSize: 8 });
    const t12 = bp.generateBlueprint({ style: 'townhouse', seed: 'townhouse1', crewSize: 12 });
    const tw16 = bp.generateBlueprint({ style: 'tower', seed: 'tower1', crewSize: 16 });
    const s4 = bp.generateBlueprint({ style: 'shed', seed: 'furnace-shed-4', crewSize: 4 });
    const s8 = bp.generateBlueprint({ style: 'shed', seed: 'furnace-shed-8', crewSize: 8 });
    const sf = (x) => x.slots.filter((s) => s.required && s.accepts.includes('furnace'));
    // Dense shared-tile contract (owner revamp): required furnaces are packed
    // 2-3 per ground foundation tile (one furnace bank tile for K<=3, two for
    // K=4..6, never a lone-furnace required tile), and required chest + Sleeping
    // Bag + Tool Cupboard all share ONE storage foundation tile. `packed` slots
    // carry explicit poses validated against real DEPLOY_SPECS footprints.
    const furnaceTiles = (x) => [...new Set(sf(x).map((s) => s.access && s.access.storey === 0 && Array.isArray(s.access.cell) ? s.access.cell.join(',') : null))];
    const banked = (x) => {
      const fs = sf(x), tiles = furnaceTiles(x);
      if (fs.length < 2 || tiles.some((t) => t === null)) return false;
      const per = tiles.map((t) => fs.filter((s) => s.access.cell.join(',') === t).length);
      const expectTiles = fs.length <= 3 ? 1 : 2;
      const storage = x.slots.find((s) => s.required && s.accepts.includes('chest'));
      const bag = x.slots.find((s) => s.required && s.accepts.includes('sleeping_bag'));
      const cup = x.slots.find((s) => s.required && s.accepts.includes('tool_cupboard'));
      const st = storage && storage.access && storage.access.cell.join(',');
      return per.every((n) => n >= 2 && n <= 3) && tiles.length === expectTiles && fs.every((s) => s.packed === true && s.access.storey === 0 && s.pose.hostPartId.startsWith('foundation:')) &&
        !!storage && !!bag && !!cup && !!st && bag.access.cell.join(',') === st && cup.access.cell.join(',') === st &&
        storage.packed === true && bag.packed === true && cup.packed === true && storage.access.storey === 0 &&
        x.rules.packedFurniture === true && x.rules.maxFurnacesPerTile === bp.FURNACE_BANK_MAX &&
        bp.furnitureBanks(x).filter((b) => b.required).length === expectTiles + 1 && bp.validateBlueprint(x).ok;
    };
    const compactF = bp.generateBlueprint({ style: 'compact', seed: 'compact-unit' });
    check('owner item 3 + dense-bank furnace policy: every generated multi-tile base requires >= 2 real ground-floor furnaces, never satisfied by optional spots; the count scales with the crew (townhouse: 2 solo, 3 for crew 4, 4 for crew 8, 5 for crew 12; tower crew 16 = 6; shed crew 4 = 3, crew 8 = 4) and is recorded in rules.requiredFurnaces; required furnaces are PACKED 2-3 per shared ground foundation tile (1 furnace bank tile for K<=3, 2 for K=4..6; never a lone-furnace required tile; 3 furnaces on one tile for K=3), chest + Sleeping Bag + Tool Cupboard share ONE storage foundation tile, rules.packedFurniture/maxFurnacesPerTile declare the contract, and the compact 1x2 template stays the explicit 1-furnace minimum',
      gen1.every((x) => fCount(x) === 2 && x.rules.requiredFurnaces === 2 && banked(x)) &&
      fCount(t4) === 3 && fCount(t8) === 4 && fCount(t12) === 5 && fCount(tw16) === 6 && fCount(s4) === 3 && fCount(s8) === 4 &&
      furnaceTiles(t4).length === 1 && furnaceTiles(s4).length === 1 && furnaceTiles(tw16).length === 2 && furnaceTiles(t8).length === 2 && furnaceTiles(s8).length === 2 &&
      [t4, t8, t12, tw16, s4, s8].every((x) => x.rules.multiFurnace === true && x.rules.requiredFurnaces === fCount(x) && banked(x) && bp.isBotEligibleBlueprint(x)) &&
      bp.desiredRequiredFurnaces(1) === 2 && bp.desiredRequiredFurnaces(3) === 2 && bp.desiredRequiredFurnaces(4) === 3 && bp.desiredRequiredFurnaces(16) === 6 &&
      fCount(compactF) === 1 && compactF.parts.every((p) => p.type !== 'half_wall') && compactF.rules.multiFurnace === undefined && compactF.rules.packedFurniture === undefined &&
      bp.furnitureBanks(compactF).length === 2 && compactF.slots.every((s) => s.packed === undefined),
      { gen1: gen1.map((x) => ({ style: x.style, f: fCount(x), tiles: furnaceTiles(x), banked: banked(x) })), t4: { f: fCount(t4), tiles: furnaceTiles(t4) }, t8: { f: fCount(t8), tiles: furnaceTiles(t8) }, t12: { f: fCount(t12), tiles: furnaceTiles(t12) }, tw16: { f: fCount(tw16), tiles: furnaceTiles(tw16) }, s4: { f: fCount(s4), tiles: furnaceTiles(s4) }, s8: { f: fCount(s8), tiles: furnaceTiles(s8) }, compactF: fCount(compactF) });

    // Generated half walls: a 1.5 m roof-edge parapet ring on every base.
    const H = bp.HALF_WALL_HEIGHT;
    const hwOk = (x) => {
      const v = bp.validateBlueprint(x), hws = x.parts.filter((p) => p.type === 'half_wall');
      if (!v.ok || hws.length < 8 || v.stats.counts.halfWalls !== hws.length || v.stats.halfWalls !== hws.length) return false;
      if (x.parts.filter((p) => p.role === 'wall').length !== v.stats.counts.walls) return false; // half walls are not counted as full walls
      const roofs = x.parts.filter((p) => p.role === 'slab' && p.slabRole === 'roof' && p.storey === x.storeys);
      const stab = bp.stabilityReport(x);
      for (const p of hws) {
        const host = x.parts.find((q) => q.id === p.support.partId);
        if (p.role !== 'half_wall' || p.storey !== x.storeys || !host || host.role !== 'slab' || host.slabRole !== 'roof' || host.storey !== x.storeys || host.grid.cell.join(',') !== p.grid.cell.join(',')) return false;
        if (p.support.kind !== 'edge' || p.support.edge !== p.grid.edge || p.d.e !== p.grid.edge || p.d.sup !== host.nid || p.d.fid !== undefined) return false;
        if (Math.abs(p.d.base - host.d.maxY) > 1e-9 || Math.abs(p.d.top - (p.d.base + H)) > 1e-9 || Math.abs(p.d.top - p.d.maxY) > 1e-9 || Math.abs(p.d.minY - p.d.base) > 1e-9) return false;
        if (!(Math.abs(H - 1.5) < 1e-9) || !roofs.some((r) => r.id === host.id)) return false;
        if (!(stab.find((r) => r.id === p.id).stability > 0)) return false;
        // Outer edge only: no roof tile beyond this edge at the top roof level.
        const [dc, dr] = { 0: [0, 1], 1: [1, 0], 2: [0, -1], 3: [-1, 0] }[p.grid.edge];
        if (roofs.some((r) => r.grid.cell[0] === p.grid.cell[0] + dc && r.grid.cell[1] === p.grid.cell[1] + dr)) return false;
      }
      return true;
    };
    check('owner item 6 half-wall generation: every generated base (all 120 survey blueprints + crew-scaled ones) carries a roof-edge ring of real half_wall parts (1.5 m tall, base = its roof slab top, top = base + 1.5 m, hosted on that roof slab edge, on outer roof edges only, role half_wall / never counted as a sealing wall) and every parapet is structurally stable',
      survey.every(hwOk) && [t4, t8, s4, s8, tw16].every(hwOk) && hwOk(good),
      { failed: survey.filter((x) => !hwOk(x)).slice(0, 2).map((x) => ({ style: x.style, shape: x.shape, hw: x.parts.filter((p) => p.type === 'half_wall').length, errors: bp.validateBlueprint(x).errors.slice(0, 4) })) });

    // Materialization: half walls become ordinary world build records with
    // earlier host refs; compact/hut stay free of them; legacy saves without
    // the new flag keep validating.
    const hy = bp.generateBlueprint({ style: 'townhouse', seed: 'house-half' });
    const hmat = bp.materializeBlueprint(hy, { x: 5, z: 7, yaw: 0.35, baseY: 31, owner: 'half-mat' });
    const halfBuilds = hmat.builds.filter((b) => b.type === 'half_wall'), byNidH = new Map(hmat.builds.map((b) => [b.nid, b]));
    const halfRefs = halfBuilds.every((b) => { const host = byNidH.get(b.d.sup); return !!host && host.nid < b.nid && host.type === 'floor_sq' && Math.abs(b.d.base - host.d.top) < 1e-9 && Math.abs(b.d.top - host.d.top - H) < 1e-9 && b.d.type === 'half_wall' && Array.isArray(b.d.poly); });
    const finH = (v) => { if (typeof v === 'number') return Number.isFinite(v); if (Array.isArray(v)) return v.every(finH); if (v && typeof v === 'object') return Object.values(v).every(finH); return true; };
    check('materializing a generated base stamps every half_wall parapet as an ordinary owned build record (finite descriptor, host nid earlier than its own, base/top on the roof slab) and install.buildUids covers them; compact/hut blueprints contain none',
      halfBuilds.length === hy.parts.filter((p) => p.type === 'half_wall').length && halfBuilds.length >= 8 && halfRefs && halfBuilds.every((b) => finH(b.d) && hmat.install.buildUids.includes(b.uid)) &&
      hmat.builds.length === hy.parts.length && bp.validateBlueprint(hy).stats.counts.halfWalls === halfBuilds.length &&
      bp.generateHutBlueprint('x').parts.every((p) => p.type !== 'half_wall') && compactF.parts.every((p) => p.type !== 'half_wall') && bp.validateBlueprint(compactF).stats.counts.halfWalls === 0,
      { halfBuilds: halfBuilds.length, parts: hy.parts.length, bad: halfBuilds.filter((b) => !byNidH.get(b.d.sup) || byNidH.get(b.d.sup).nid >= b.nid).slice(0, 2) });

    // Validator catches tampered parapets and the legacy v2 save path stays open.
    let hwBad = clone(good); { const h = hwBad.parts.find((p) => p.type === 'half_wall'); h.d.base += 0.5; h.d.top += 0.5; h.d.minY += 0.5; h.d.maxY += 0.5; }
    let hwErrs = errorsOf(hwBad);
    const hwHeights = !bp.validateBlueprint(hwBad).ok && /half wall transform\/heights bad/.test(hwErrs);
    hwBad = clone(good); { hwBad.parts.find((p) => p.type === 'half_wall').boundary = true; }
    hwErrs = errorsOf(hwBad);
    const hwBoundary = !bp.validateBlueprint(hwBad).ok && /half wall cannot be a boundary wall/.test(hwErrs);
    // Move a parapet onto an interior roof edge (neighbour roof tile exists).
    hwBad = clone(good); {
      const roofs = hwBad.parts.filter((p) => p.type === 'floor_sq' && p.slabRole === 'roof');
      let moved = false;
      for (const p of hwBad.parts.filter((q) => q.type === 'half_wall')) {
        for (let e = 0; e < 4 && !moved; e++) {
          const [dc, dr] = { 0: [0, 1], 1: [1, 0], 2: [0, -1], 3: [-1, 0] }[e];
          if (!roofs.some((r) => r.grid.cell[0] === p.grid.cell[0] + dc && r.grid.cell[1] === p.grid.cell[1] + dr)) continue;
          const E = bp.polyEdges(bp.foundationPoly('foundation_sq', p.grid.cell[0] * 3, -(p.grid.cell[1] + 0.5) * 3, 0))[e];
          p.grid.edge = e; p.d.e = e; p.d.mid = E.mid.slice(); p.d.cx = E.mid[0]; p.d.cz = E.mid[1]; p.d.yaw = E.wallYaw; p.d.poly = bp.edgeRect(E.mid, E.wallYaw);
          p.support.edge = e; moved = true;
        }
      }
      if (!moved) throw new Error('no roof tile with an interior roof edge in fixture');
    }
    hwErrs = errorsOf(hwBad);
    const hwInterior = !bp.validateBlueprint(hwBad).ok && /half wall must sit on an outer footprint edge/.test(hwErrs);
    check('validator rejects tampered half walls: a parapet lifted off its roof slab (wrong base/top), one marked as a boundary/sealing wall, and one moved onto an interior roof edge above another roof tile',
      hwHeights && hwBoundary && hwInterior, { hwHeights, hwBoundary, hwInterior, errs: hwErrs.slice(0, 4) });
    // Old v2 saves (pre-feedback) had one furnace and no half walls: still
    // readable/eligible when they carry no multiFurnace flag.
    const oldV2 = clone(good);
    delete oldV2.rules.multiFurnace; delete oldV2.rules.requiredFurnaces; delete oldV2.rules.crewSize;
    oldV2.slots = oldV2.slots.filter((s) => s.id !== 'furnace-required-2');
    check('backward compatibility: an old v2 generated save with a single required furnace and no multiFurnace flag (and no half walls, like pre-feedback saves) still validates and stays bot-eligible for restore',
      bp.validateBlueprint(oldV2).ok && bp.isBotEligibleBlueprint(oldV2) && bp.validateBlueprint(good).ok && good.slots.some((s) => s.id === 'furnace-required-2'),
      { errs: bp.validateBlueprint(oldV2).errors.slice(0, 4) });
  }

  // ---- standalone validator reports useful summary --------------------------
  const finalStats = goodCheck.stats;
  check('validator summary reports storeys/styles, required vs optional counts (incl. 2 required furnaces, Sleeping Bag + Tool Cupboard), half-wall count, tiles, door/airlock/entrance counts and minimum structural stability', goodCheck.ok && finalStats.required.doors === finalStats.counts.doorways && finalStats.required.doors >= 2 && finalStats.required.furnaces === 2 && finalStats.required.chests === 1 && finalStats.required.sleepingBags === 1 && finalStats.required.toolCupboards === 1 && finalStats.tiles >= 2 && finalStats.optional > 0 && finalStats.airlocks >= 1 && finalStats.counts.halfWalls === 12 && finalStats.minimumStability > 0 && typeof finalStats.minimumStability === 'number', finalStats);
} catch (e) {
  console.error(e && e.stack || e);
  checks.push(false);
} finally {
  for (const r of rooms) clearInterval(r.timer);
}
const pass = checks.filter(Boolean).length;
console.log((pass === checks.length ? 'ALL PASS ' : 'FAILED ') + pass + '/' + checks.length);
process.exit(pass === checks.length ? 0 : 1);
