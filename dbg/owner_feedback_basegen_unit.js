'use strict';
// Owner-feedback base generation policy probes (items 3 + 6):
//  - teams / crews of 3+ never select the compact 1x2 bunk: explicit compact
//    is refused, compact is dropped from auto/downgrade chains and a no-fit
//    request fails honestly; /basegen (sandbox) may still place compact;
//  - generated bases carry multiple required furnaces scaled to the team and
//    the command sizes the package for the crew (4-bot /groupbuild -> shed
//    with 3 required furnaces + 12 roof half-wall parapets, 42 pieces);
//  - dense furniture banks (owner revamp): the required furnaces sit 2-3 per
//    shared ground foundation tile and chest + Sleeping Bag + Tool Cupboard
//    share ONE storage tile (e.g. 6-bot tower: 3 furnaces on ONE tile);
//  - real bot build orders for generated half-wall parapets are roof-hosted
//    edge builds that run after their roof slab.
// Fast, deterministic, no server/browser. Run from repo root:
//   node dbg/owner_feedback_basegen_unit.js
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const construction = require('../server/agents/construction');
const commands = require('../server/commands');
const rules = require('../shared/game-rules');
const config = require('../server/config');
const terrain = require('../shared/terrain-height');
const bp = require('../server/base-blueprints');

const FLAT = 5, flat = () => FLAT;
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 4000); } catch (e) { return String(detail); } })()));
}
const origSample = terrain.sampleTerrain;
terrain.sampleTerrain = flat;
let seq = 0;
function mk(name) {
  const r = new Room(name); clearInterval(r.timer); r.sent = []; r._msg = {};
  r.broadcast = (m) => { r.sent.push(m); if (m && m.t) r._msg[m.t] = (r._msg[m.t] || 0) + 1; };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: [], trees: [], hemp: [], berries: [] });
  return r;
}
function addClient(r) {
  const id = 'bpfeedback' + String(++seq).padStart(4, '0');
  const c = { id, name: 'Base Policy Tester', color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: 'Base Policy Tester', guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  r.join(c); c.sent.length = 0; c.profile.inventory = new Array(30).fill(null);
  return c;
}
function aim(c, tx, tz) {
  c.player.x = tx; c.player.y = FLAT; c.player.z = tz + 9; c.player.alive = true; c.player.health = 100;
  const eye = [c.player.x, c.player.y + config.ARROW_EYE_HEIGHT, c.player.z];
  const dx = tx - eye[0], dy = FLAT - eye[1], dz = tz - eye[2], dl = Math.hypot(dx, dy, dz);
  c.player.pitch = Math.asin(dy / dl); c.player.headYaw = Math.atan2(-dx, -dz); c.player.yaw = c.player.headYaw;
}
const SCENE = {
  trees: Array.from({ length: 12 }, (_, i) => ({ index: 500 + i, x: -14 - i, y: FLAT, z: 5 + i * 2, radius: 0.8, species: 0 })),
  resources: Array.from({ length: 8 }, (_, i) => ({ id: (i % 2 ? 'stone-' : 'metal-') + (77000 + i), type: i % 2 ? 'stone' : 'metal', x: 14 + i, y: FLAT, z: 4 + i, radius: 0.6, scale: 1 })),
  hemp: Array.from({ length: 6 }, (_, i) => ({ id: 'hemp-' + (88000 + i), x: 10 + i, y: FLAT, z: 8 + i * 0.5, radius: 0.5, scale: 1, yaw: 0 })),
};
const CREW_PAYLOAD = { target: [0, FLAT, 3.0], scene: { trees: [], resources: [], hemp: [], berries: [] } };
const REQ_PAYLOAD = { target: [0, FLAT, 2.5], scene: SCENE };
function roomBots(name, ids, teamId) {
  const r = mk(name); const c = addClient(r);
  aim(c, 0, teamId === 'team' ? 2.5 : 3.0);
  for (const id of ids) r.spawnBot({ id, name: id, teamId, position: [2 + ids.indexOf(id) * 1.4, FLAT, 9], yaw: 0, loadout: { tool: 'rock', items: rules.starterInventory() } });
  r.enableActivities();
  return { r, c };
}
const fCount = (b) => b.slots.filter((s) => s.required && s.accepts.includes('furnace')).length;
const hwCount = (b) => b.parts.filter((p) => p.type === 'half_wall').length;

try {
  // ---- 1. explicit compact refused for a 4-bot /groupbuild crew ------------
  {
    const { r, c } = roomBots('ofbg_gb_refuse', ['gb-1', 'gb-2', 'gb-3', 'gb-4'], 'blue');
    const res = commands.handleChatCommand(r, c, '/groupbuild compact too-small', CREW_PAYLOAD);
    check('explicit /groupbuild compact is refused for a 4-bot crew (team of 3+): honest team-size reason, no site/build/deployable/basegen side effects, no blueprint generated',
      res.ok === false && /too small for a team of 4/.test(res.message || '') && /teams of 3 or more/.test(res.message || '') &&
      r.agents.constructions.list().length === 0 && r.world.builds.size === 0 && r.world.deployables.size === 0 && r.baseBlueprints.length === 0 && r.agents.bots.size === 4,
      { ok: res.ok, teamSize: res.teamSize, msg: res.message && res.message.slice(0, 320), sites: r.agents.constructions.list().length });
  }

  // ---- 2. 4-bot /groupbuild picks the generated multi-furnace shed ----------
  let shedBp = null;
  {
    const { r, c } = roomBots('ofbg_gb_shed', ['gb-1', 'gb-2', 'gb-3', 'gb-4'], 'blue');
    const res = commands.handleChatCommand(r, c, '/groupbuild shed crew-far#22', CREW_PAYLOAD);
    const site = res.ok ? r.agents.constructions.get(res.siteId) : null;
    shedBp = site && site.blueprint;
    const v = shedBp && bp.validateBlueprint(shedBp);
    check('4-bot /groupbuild selects a generated base (never compact): 42-piece 3x3 shed with 12 roof half-wall parapets and 3 required ground-floor furnaces sized for the crew; compact templates stay 1-furnace and half-wall-free',
      res.ok && res.command === 'groupbuild' && res.crew.length === 4 && site && site.blueprint.style === 'shed' && site.blueprint.layout === undefined && shedBp.parts.length === 42 &&
      hwCount(shedBp) === 12 && fCount(shedBp) === 3 && shedBp.rules.crewSize === 4 && shedBp.rules.multiFurnace === true && v.ok && v.stats.required.furnaces === 3 && v.stats.counts.halfWalls === 12 &&
      shedBp.slots.filter((s) => s.required && s.accepts.includes('furnace')).every((s) => s.access.storey === 0) &&
      r.baseBlueprints.length === 0 && r.world.builds.size === 0 && r.world.deployables.size === 0 &&
      fCount(bp.generateCompactBlueprint('x')) === 1 && hwCount(bp.generateCompactBlueprint('x')) === 0,
      { ok: res.ok, reason: res.reason, msg: res.message && res.message.slice(0, 260), parts: shedBp && shedBp.parts.length, hw: shedBp && hwCount(shedBp), f: shedBp && fCount(shedBp), rules: shedBp && shedBp.rules, valid: v && v.ok });
  }

  // ---- 3. compact stays available for a duo crew -----------------------------
  {
    const { r, c } = roomBots('ofbg_gb_duo', ['duo-1', 'duo-2'], 'blue');
    const res = commands.handleChatCommand(r, c, '/groupbuild compact duo-bunk', CREW_PAYLOAD);
    const site = res.ok ? r.agents.constructions.get(res.siteId) : null;
    check('a 2-bot crew may still build the compact 1x2 bunk: /groupbuild compact succeeds with the 10-piece / 1-furnace / 5-required-slot template and no half walls',
      res.ok && res.crew.length === 2 && site && site.blueprint.style === 'compact' && site.blueprint.parts.length === 10 && fCount(site.blueprint) === 1 && hwCount(site.blueprint) === 0 &&
      site.blueprint.slots.filter((s) => s.required).length === 5 && bp.validateBotBlueprint(site.blueprint).ok,
      { ok: res.ok, reason: res.reason, msg: res.message && res.message.slice(0, 260), style: site && site.blueprint.style });
  }

  // ---- 4. team-filtered builds: living team size counts, not only free bots ----
  {
    const { r, c } = roomBots('ofbg_teambuild', ['red-1', 'red-2', 'red-3', 'blue-1'], 'red');
    r.agents.get('blue-1').player.teamId = 'blue';
    // Make one red bot busy: only 2 free red bots remain, but the red team has 3 living bots.
    r.botRunScript('red-3', { name: 'work busy', speed: 2.4, steps: [{ type: 'goto', x: 70, z: 70 }] });
    const refused = commands.handleChatCommand(r, c, '/teambuild red compact red-small', CREW_PAYLOAD);
    const sitesAfterRefusal = r.agents.constructions.list().length;
    const auto = commands.handleChatCommand(r, c, '/teambuild red auto red-auto', CREW_PAYLOAD);
    const site = auto.ok ? r.agents.constructions.get(auto.siteId) : null;
    check('/teambuild red compact is refused for a 3-bot red team even though only 2 red bots are free (team size = max(crew, living team)=3); /teambuild red auto then selects a generated non-compact base with multiple furnaces and half walls for that team only',
      refused.ok === false && /too small for a team of 3/.test(refused.message || '') && sitesAfterRefusal === 0 &&
      auto.ok && auto.command === 'teambuild' && auto.crew.length === 2 && auto.crew.every((id) => id.startsWith('r')) && site && site.blueprint.style !== 'compact' && hwCount(site.blueprint) > 0 && fCount(site.blueprint) >= 2 &&
      site.blueprint.rules.crewSize === 3 && bp.validateBotBlueprint(site.blueprint).ok,
      { refused: { ok: refused.ok, teamSize: refused.teamSize, msg: refused.message && refused.message.slice(0, 240) }, auto: { ok: auto.ok, reason: auto.reason, crew: auto.crew, msg: auto.message && auto.message.slice(0, 220) }, style: site && site.blueprint.style, f: site && fCount(site.blueprint), hw: site && hwCount(site.blueprint) });
  }

  // ---- 5. /buildrequest: compact refused for a builder in a 3+ team -----------
  {
    const a = roomBots('ofbg_req_team', ['team-1', 'team-2', 'team-3'], 'team');
    const refused = commands.handleChatCommand(a.r, a.c, '/buildrequest compact team-small', REQ_PAYLOAD);
    const sitesAfterRefusal = a.r.agents.constructions.list().length;
    const auto = commands.handleChatCommand(a.r, a.c, '/buildrequest auto team-auto', REQ_PAYLOAD);
    const site = auto.ok ? a.r.agents.constructions.get(auto.siteId) : null;
    check('/buildrequest sizes the base for the assigned builder\'s team: a builder in a 3-bot team is refused compact and /buildrequest auto gets a generated non-compact base with >=2 required furnaces and half-wall parapets; a teamless/solo builder can still request compact',
      refused.ok === false && /too small for a team of 3/.test(refused.message || '') && sitesAfterRefusal === 0 &&
      auto.ok && auto.command === 'buildrequest' && site && site.blueprint.style !== 'compact' && fCount(site.blueprint) >= 2 && hwCount(site.blueprint) > 0 && site.blueprint.rules.crewSize === 3 && bp.validateBotBlueprint(site.blueprint).ok,
      { refused: { ok: refused.ok, teamSize: refused.teamSize, msg: refused.message && refused.message.slice(0, 260) }, auto: { ok: auto.ok, reason: auto.reason, msg: auto.message && auto.message.slice(0, 220) }, style: site && site.blueprint.style, f: site && fCount(site.blueprint) });
    const b = roomBots('ofbg_req_solo', ['solo-1'], 'solo');
    const solo = commands.handleChatCommand(b.r, b.c, '/buildrequest compact solo-bunk', REQ_PAYLOAD);
    const soloSite = solo.ok ? b.r.agents.constructions.get(solo.siteId) : null;
    check('/buildrequest compact by a solo builder (team size 1) still works: compact 1x2, 1 required furnace, 5 required slots, no half walls',
      solo.ok && solo.command === 'buildrequest' && soloSite && soloSite.blueprint.style === 'compact' && fCount(soloSite.blueprint) === 1 && hwCount(soloSite.blueprint) === 0 && soloSite.blueprint.slots.filter((s) => s.required).length === 5,
      { ok: solo.ok, reason: solo.reason, msg: solo.message && solo.message.slice(0, 260), style: soloSite && soloSite.blueprint.style });
  }

  // ---- 6. compact is excluded from auto/downgrade chains for teams 3+ ---------
  // ---- 5b. exact owner report: /team_create 6 4 then /teambuild 4 tower ------
  // Before this round /teambuild had no team-size check and its tower chain
  // downgraded tower -> townhouse -> lodge -> compact, so a 6-bot team named
  // "4" could silently end up with a 2x1 bunk when a larger tower failed to
  // fit. The exact command pair must now select a real non-compact tower for
  // the six-bot team.
  {
    const r = mk('ofbg_team_create_tower'); const c = addClient(r);
    aim(c, 0, 3.0);
    const payload = { target: [0, FLAT, 3.0], scene: { trees: [], resources: [], hemp: [], berries: [] } };
    r.enableActivities();
    const made = commands.handleChatCommand(r, c, '/team_create 6 4', payload);
    const teamBots = made.ok ? [...r.agents.bots.values()].filter((b) => b.player && b.player.teamId === '4') : [];
    const built = commands.handleChatCommand(r, c, '/teambuild 4 tower', payload);
    const site = built.ok ? r.agents.constructions.get(built.siteId) : null;
    check('exact owner case: /team_create 6 4 makes 6 bots on team "4"; /teambuild 4 tower then selects a real generated tower (not the old compact 2x1 downgrade), sized for all 6 bots: 115 pieces, 3 required furnaces, 12 half-wall parapets; no compact template can be selected for a team of 3+',
      made.ok && teamBots.length === 6 && built.ok && built.command === 'teambuild' && site &&
      site.blueprint.style === 'tower' && site.blueprint.layout !== bp.COMPACT_LAYOUT && site.blueprint.parts.length === 115 &&
      site.crew.length === 6 && site.blueprint.rules.crewSize === 6 && site.blueprint.rules.requiredFurnaces === 3 &&
      fCount(site.blueprint) === 3 && hwCount(site.blueprint) === 12 && bp.validateBotBlueprint(site.blueprint).ok &&
      site.blueprint.parts.filter((p) => p.role === 'foundation').length > 2,
      { made: { ok: made.ok, count: teamBots.length, msg: made.message && made.message.slice(0, 220) }, built: { ok: built.ok, reason: built.reason, msg: built.message && built.message.slice(0, 360) }, style: site && site.blueprint.style, parts: site && site.blueprint.parts.length, crew: site && site.crew.length, furnaces: site && fCount(site.blueprint), hw: site && hwCount(site.blueprint), rules: site && site.blueprint.rules });
    // Dense shared-tile packing (owner revamp: "a single furnace per foundation
    // so goofy and so much wasted space"): the exact owner case must put all 3
    // required furnaces on ONE ground foundation tile (not 3) at explicit real
    // footprints, and pack chest + Sleeping Bag + Tool Cupboard on ONE storage
    // tile. Same contract on the 4-bot 3x3 shed.
    const bankInfo = (b) => {
      if (!b) return null;
      const fs = b.slots.filter((s) => s.required && s.accepts.includes('furnace'));
      const cells = [...new Set(fs.map((s) => s.access && s.access.storey === 0 && Array.isArray(s.access.cell) ? s.access.cell.join(',') : null))];
      const st = b.slots.find((s) => s.required && s.accepts.includes('chest'));
      const bag = b.slots.find((s) => s.required && s.accepts.includes('sleeping_bag'));
      const cup = b.slots.find((s) => s.required && s.accepts.includes('tool_cupboard'));
      const sc = st && st.access && st.access.cell.join(',');
      const hostCell = (s) => { const h = b.parts.find((p) => p.id === s.pose.hostPartId); return h && h.grid && h.grid.cell ? h.grid.cell.join(',') : null; };
      const posesOk = fs.every((s) => s.packed === true && hostCell(s) === s.access.cell.join(',') && s.pose.hostPartId.startsWith('foundation:')) && new Set(fs.map((s) => s.pose.x.toFixed(3) + ',' + s.pose.z.toFixed(3))).size === fs.length;
      const storageOk = !!st && !!bag && !!cup && st.packed === true && bag.packed === true && cup.packed === true &&
        sc && sc !== cells[0] && [st, bag, cup].every((s) => s.access.storey === 0 && s.access.cell.join(',') === sc && hostCell(s) === sc);
      return { fs: fs.length, cells, posesOk, storageOk, sc, packedRules: b.rules.packedFurniture === true && b.rules.maxFurnacesPerTile === 3 };
    };
    const towerBank = bankInfo(site && site.blueprint), shedBank = bankInfo(shedBp);
    check('dense packing on the exact owner case (6-bot /teambuild 4 tower) and the 4-bot 3x3 shed: ALL 3 required furnaces share ONE ground foundation tile (not 3 separate furnace foundations) at distinct packed poses; chest + Sleeping Bag + Tool Cupboard share ONE storage tile; rules.packedFurniture / maxFurnacesPerTile declare the shared-tile contract and validateBlueprint accepts the real DEPLOY_SPECS footprints',
      towerBank && towerBank.fs === 3 && towerBank.cells.length === 1 && towerBank.cells[0] !== null && towerBank.posesOk && towerBank.storageOk && towerBank.packedRules &&
      shedBank && shedBank.fs === 3 && shedBank.cells.length === 1 && shedBank.cells[0] !== null && shedBank.posesOk && shedBank.storageOk && shedBank.packedRules &&
      bp.validateBotBlueprint(site.blueprint).ok && bp.validateBotBlueprint(shedBp).ok,
      { tower: towerBank, shed: shedBank });
  }

  // ---- 6. compact is excluded from auto/downgrade chains for teams 3+ ---------
  {
    const a = roomBots('ofbg_chain_team', ['ch-1', 'ch-2', 'ch-3', 'ch-4'], 'blue');
    const orig = bp.generateBlueprint; const calls = [];
    bp.generateBlueprint = (opts) => { calls.push(opts && opts.style); if (opts && opts.style !== 'compact') throw new Error('simulated terrain refusal for ' + opts.style); return orig(opts); };
    let res;
    try { res = commands.handleChatCommand(a.r, a.c, '/groupbuild auto chain-small', CREW_PAYLOAD); } finally { bp.generateBlueprint = orig; }
    const b = roomBots('ofbg_chain_duo', ['duo-1', 'duo-2'], 'blue');
    const calls2 = [];
    bp.generateBlueprint = (opts) => { calls2.push(opts && opts.style); if (opts && opts.style !== 'compact') throw new Error('simulated terrain refusal for ' + opts.style); return orig(opts); };
    let res2;
    try { res2 = commands.handleChatCommand(b.r, b.c, '/groupbuild auto chain-duo', CREW_PAYLOAD); } finally { bp.generateBlueprint = orig; }
    const site2 = res2.ok ? b.r.agents.constructions.get(res2.siteId) : null;
    check('when generated footprints do not fit, a 4-bot team fails honestly without ever generating/selecting compact (auto chain = auto,auto,auto,shed only; message explains the compact 1x2 bunk is not allowed for team 3+); the same refusal monkeypatch falls back to compact for a 2-bot crew',
      res.ok === false && calls.length > 0 && calls.every((s) => s !== 'compact') && calls.includes('auto') && calls.includes('shed') && /cannot use the compact 1x2 bunk/.test(res.message || '') && /No valid bot build site/.test(res.message || '') &&
      a.r.agents.constructions.list().length === 0 && a.r.world.builds.size === 0 &&
      res2.ok && calls2.includes('compact') && site2 && site2.blueprint.style === 'compact' && site2.blueprint.layout === bp.COMPACT_LAYOUT,
      { calls, team: { ok: res.ok, msg: res.message && res.message.slice(0, 380) }, calls2, duo: { ok: res2.ok, style: site2 && site2.blueprint.style, msg: res2.message && res2.message.slice(0, 200) } });
  }

  // ---- 7. /basegen sandbox still allows compact for a room full of 4-bots -----
  {
    const { r, c } = roomBots('ofbg_basegen_sandbox', ['sb-1', 'sb-2', 'sb-3', 'sb-4'], 'blue');
    aim(c, 0, 3.0);
    const res = commands.handleChatCommand(r, c, '/basegen compact sandbox4', { target: [0, FLAT, 3.0] });
    const inst = r.baseBlueprints[0];
    check('/basegen (sandbox) still places the compact 1x2 bunk even with a 4-bot team standing in the room: 10 pieces, 5 deployables incl. exactly 1 furnace, no half walls; team-size policy is bot-selection only',
      res.ok === true && res.command === 'basegen' && inst && inst.blueprint.style === 'compact' && r.world.builds.size === 10 && r.world.deployables.size === 5 &&
      [...r.world.deployables.values()].filter((d) => d.type === 'furnace').length === 1 && [...r.world.builds.values()].every((b) => b.type !== 'half_wall'),
      { ok: res.ok, reason: res.reason, msg: res.message && res.message.slice(0, 240), builds: r.world.builds.size, deploys: r.world.deployables.size });
  }

  // ---- 8. real bot orders + ordering for generated half-wall parapets ---------
  {
    const { r } = roomBots('ofbg_halfwall_orders', ['hb-1'], 'solo');
    const b = r.agents.get('hb-1');
    const gb = bp.generateBlueprint({ style: 'townhouse', seed: 'house-half' });
    const fit = construction.fitBlueprintToSite(gb, { x: 0, z: 0 }, { sampler: flat });
    const created = r.createConstructionSite({ owner: b.id, blueprint: gb, placement: fit.placement, sources: {}, origin: 'direct' });
    const site = created.ok ? r.agents.constructions.get(created.siteId) : null;
    let stepOk = false, orderOk = false, wallStepOk = false, detail = null;
    if (site) {
      const C = r.agents.constructions;
      const hws = gb.parts.filter((p) => p.type === 'half_wall');
      for (const p of gb.parts) site.ledger.parts[p.id] = { state: 'installed', uid: 'probe:' + p.id, type: p.type, role: p.role, storey: p.storey, everInstalled: true };
      const steps = hws.map((p) => ({ part: p, step: C._partBuildStep(site, p) }));
      stepOk = steps.length === 12 && steps.every(({ part, step }) => step && step.type === 'build' && step.piece === 'half_wall' && step.edge === part.grid.edge && step.roof === true && step.hostUid === 'probe:' + part.support.partId);
      const hw = hws[0], host = gb.parts.find((p) => p.id === hw.support.partId);
      const wallPart = gb.parts.find((p) => p.role === 'wall');
      const wallStep = C._partBuildStep(site, wallPart);
      wallStepOk = wallStep && wallStep.piece === wallPart.type && wallStep.roof === undefined;
      const k = (p) => C._partSortKey(p);
      orderOk = hws.every((p) => { const a = k(p), h = k(host); return a[0] > h[0] || (a[0] === h[0] && a[1] > h[1]); }) && hw.d.e === hw.grid.edge && host.slabRole === 'roof';
      detail = { steps: steps.slice(0, 2).map(({ step }) => step), hwKey: k(hw), hostKey: k(host), hostRole: host.slabRole };
    }
    check('generated half-wall parapets become real build orders: each half_wall part emits {type:"build", piece:"half_wall", hostUid:<roof slab>, edge, roof:true} (so the worker stands on the walkable storey below the roof), while full walls keep their normal edge order; half-wall parts sort AFTER their roof-slab host',
      created.ok && site && stepOk && wallStepOk && orderOk, { created: created.ok, reason: created.reason, stepOk, wallStepOk, orderOk, detail });
  }
} catch (e) {
  console.error(e && e.stack || e);
  checks.push(false);
} finally {
  terrain.sampleTerrain = origSample;
}
const pass = checks.filter(Boolean).length;
console.log((pass === checks.length ? 'ALL PASS ' : 'FAILED ') + pass + '/' + checks.length);
process.exit(pass === checks.length ? 0 : 1);
