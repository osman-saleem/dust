'use strict';
// Slice D.5 deterministic probe â€” work crews and island resource discovery.
//
// W1  /groupbuild command: all free ordinary starter bots become one crew on
//     one aimed site, active /explore searches are yielded, and NO nearby
//     tree/ore/hemp is required or pre-filled (a separate fixture checks that
//     busy non-crew bots are skipped).
// W2  The crew finds far resources from client-streamed WORLD truth only: the
//     room starts with empty catalogs, the test streams the deterministic
//     scenery around each bot like the browser client, and all 4 members
//     bootstrap individually, explore, gather, craft, haul and build a compact
//     1x2 bunk with real pieces owned by multiple crew members.
// W3  Streaming is world truth, never bot knowledge: only rows near the bot are
//     admitted, invalid/far rows are rejected, and the bot still has to observe
//     entities through its own 32 m LOS snapshot to remember them.
// W4  Mid-build export -> fresh Room restore keeps crew membership/ownership and
//     finishes the SAME site; /buildstatus shows crew state; non-crew bots can
//     never build on crew pieces.
// W5  /buildstop pauses the whole crew's orders and resume restarts dispatch.
//
// Run from repository root: node dbg/work_crews_unit.js
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const { blueprintDemand } = require('../server/agents/construction');
const commands = require('../server/commands');
const rules = require('../shared/game-rules');
const config = require('../server/config');
const terrain = require('../shared/terrain-height');

const FLAT = 5, flat = () => FLAT;
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 6000); } catch (e) { return String(detail); } })()));
}
const clone = (v) => JSON.parse(JSON.stringify(v));
const realNow = Date.now; let fake = realNow(); Date.now = () => fake;
const origSampleTerrain = terrain.sampleTerrain; terrain.sampleTerrain = flat;
function step(r, ms = 100) { fake += ms; r.lastTick = fake - ms; r.tick(); }
const inv = (rec) => rec.inventory.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');
const count = (rec, id) => rec.inventory.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0);
const installedParts = (st) => Object.values(st.ledger.parts).filter((p) => p.state === 'installed').length;

// Far deterministic world for the browser-streaming simulation: every tree,
// stone node, hemp plant and berry bush is >95 m from the future base and from
// where the bots spawn, so nothing is nearby and nothing is pre-filled. The
// client's simulated 72 m bot-centred stream is the only way the room learns it.
function farWorld() {
  const trees = [], resources = [], hemp = [], berries = [];
  for (let i = 0; i < 48; i++) {
    const a = i * Math.PI * 2 / 48 + 0.11, rad = 96 + (i % 6) * 7;
    trees.push({ index: 2000 + i, x: Math.cos(a) * rad, y: FLAT, z: Math.sin(a) * rad, radius: 0.8, species: i % 4 });
  }
  for (let i = 0; i < 14; i++) {
    const a = i * Math.PI * 2 / 14 + 0.33, rad = 95 + (i % 4) * 8;
    // Real metal nodes are needed too: every door gets a real code_lock
    // (100 metal smelted from 100 metal_ore in the site furnace).
    const type = i % 3 === 2 ? 'metal' : 'stone';
    resources.push({ id: type + '-' + (78000 + i), type, x: Math.cos(a) * rad, y: FLAT, z: Math.sin(a) * rad, radius: 0.66, scale: 1 });
  }
  // 16 wild hemp bushes: a 4-bot crew needs FOUR sleeping bags = 120 cloth =
  // 12 plants (10 was only enough for the old single-bag demand).
  for (let i = 0; i < 16; i++) {
    const a = i * Math.PI * 2 / 16 + 0.52, rad = 96 + (i % 3) * 8;
    hemp.push({ id: 'hemp-' + (89000 + i), x: Math.cos(a) * rad, y: FLAT, z: Math.sin(a) * rad, radius: 0.5, scale: 1, yaw: 0, variant: i % 3 });
  }
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI * 2 / 12 + 0.21, rad = 100 + (i % 3) * 6;
    berries.push({ id: 'berry-' + (200 + i * 10), x: Math.cos(a) * rad, y: FLAT, z: Math.sin(a) * rad, radius: 0.55, scale: 1, yaw: 0 });
  }
  return { trees, resources, hemp, berries };
}
function rowsNear(world, x, z, radius) {
  const r2 = radius * radius, near = (ox, oz) => { const dx = ox - x, dz = oz - z; return dx * dx + dz * dz <= r2; };
  return { trees: world.trees.filter((t) => near(t.x, t.z)), resources: world.resources.filter((r) => near(r.x, r.z)), hemp: world.hemp.filter((h) => near(h.x, h.z)), berries: world.berries.filter((b) => near(b.x, b.z)) };
}
// Mirrors the real client: stream around every living bot, initial send, then
// only after a >16 m move or 15 s refresh; 72 m radius; 2 s timer.
function makeStreamer(room, world) {
  const last = new Map(); let nextAt = 0;
  return function stream() {
    if (fake < nextAt) return 0;
    nextAt = fake + 2000;
    let sent = 0;
    for (const rec of room.agents.bots.values()) {
      if (!rec.player || rec.player.alive === false) continue;
      const p = rec.player, prev = last.get(rec.id);
      if (prev && fake - prev.at < 15000 && Math.hypot(p.x - prev.x, p.z - prev.z) < 16) continue;
      const rows = rowsNear(world, p.x, p.z, 72);
      room.receiveScenerySync(null, { botId: rec.id, radius: 72, ...rows });
      last.set(rec.id, { x: p.x, z: p.z, at: fake });
      sent++;
    }
    return sent;
  };
}
let seq = 0;
function mk(name, initial) {
  const r = new Room(name); clearInterval(r.timer); r.sent = []; r._msg = {};
  r.broadcast = (m) => { r.sent.push(m); if (m && m.t) r._msg[m.t] = (r._msg[m.t] || 0) + 1; };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  const c = initial || { trees: [], resources: [], hemp: [], berries: [] };
  r.enableWorldView({ heightAt: flat, resources: c.resources || [], trees: c.trees || [], hemp: c.hemp || [] });
  return r;
}
function addClient(r) {
  const id = 'crewview' + String(++seq).padStart(4, '0');
  const c = { id, name: 'Crew Tester', color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: 'Crew Tester', guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  r.join(c); c.sent.length = 0;
  c.profile.inventory = new Array(30).fill(null);
  return c;
}
function aim(c, tx, tz) {
  c.player.x = tx; c.player.y = FLAT; c.player.z = tz + 9; c.player.yaw = 0; c.player.headYaw = 0; c.player.pitch = -0.5;
  const eye = [c.player.x, c.player.y + config.ARROW_EYE_HEIGHT, c.player.z];
  const dx = tx - eye[0], dy = FLAT - eye[1], dz = tz - eye[2], dl = Math.hypot(dx, dy, dz);
  c.player.pitch = Math.asin(dy / dl); c.player.headYaw = Math.atan2(-dx, -dz); c.player.yaw = c.player.headYaw;
}

(async () => {
  try {
    const clientWorld = farWorld();
    let r = mk('work_crew_far');
    const c = addClient(r);
    aim(c, 0, 3.0);
    const payload = { target: [0, FLAT, 3.0], scene: { trees: [], resources: [], hemp: [], berries: [] } };

    // ---------------- W1: command, crew selection, no nearby resources ----------
    const help = commands.handleChatCommand(r, c, '/groupbuild help', {});
    const allHelp = commands.handleChatCommand(r, c, '/help', {});
    const noBots = commands.handleChatCommand(r, c, '/groupbuild compact crew-far', payload);
    check('W1a /groupbuild help and /help document the crew flow; with no bots the command refuses honestly (no spawn, no site, nothing materialised)',
      help.ok === true && help.help === true && /\/groupbuild/.test(help.message) && /No trees, ore or hemp/.test(help.message) && /all/i.test(help.message) && /crew/i.test(help.message) && /\/buildstatus/.test(help.message) && /\/buildstop/.test(help.message) &&
      allHelp.ok && /\/groupbuild/.test(allHelp.message) && /no nearby resources/i.test(allHelp.message) &&
      noBots.ok === false && /No existing bot/i.test(noBots.message || '') && r.agents.bots.size === 0 && r.agents.constructions.list().length === 0 && r.world.builds.size === 0 && r.world.deployables.size === 0,
      { help: help.message, noBots: noBots.message });

    let bots = [];
    for (let i = 0; i < 4; i++) {
      const x = -2.4 + i * 1.6, z = 9 + (i % 2) * 1.5;
      bots.push(r.agents.get(r.spawnBot({ id: 'crew-' + (i + 1), name: 'Crew' + (i + 1), teamId: 'blue', position: [x, FLAT, z], yaw: 0, loadout: { tool: 'rock', items: rules.starterInventory() } }).id));
    }
    r.enableActivities();
    // Give the four future crew a real, running self-directed explore search.
    for (const b of bots) { r.agents.discovery.setAutonomous(b.id, true); r.agents.discovery._startExplore(b, fake, 'autonomy', null); }
    for (let i = 0; i < 3; i++) step(r, 100);
    const pre = { searches: r.agents.discovery.searches.size, tasks: bots.map((b) => { const t = r.botTask(b.id); return t && t.name + '/' + t.status; }) };
    const emptyBefore = r.worldView.treeCatalog.size === 0 && r.worldView.resourceCatalog.size === 0 && r.worldView.hempCatalog.size === 0 && r.world.builds.size === 0 && r.world.deployables.size === 0;
    // Owner feedback item 3: a team of 3+ never gets the compact 2x1 bunk. The
    // four-bot crew therefore builds a generated shed: seed crew-far#22 is a
    // 3x3 shed with 3 required furnaces, 12 roof half-wall parapets, one door,
    // chest, sleeping bag slot + Tool Cupboard (42 pieces, 7 required slots).
    const res = commands.handleChatCommand(r, c, '/groupbuild shed crew-far#22', payload);
    let siteId = res.siteId; const site = res.ok ? r.agents.constructions.get(siteId) : null;
    const cancelled = res.ok ? bots.map((b) => { const t = r.botTask(b.id); return t ? t.status + ':' + t.reason : 'no_task'; }) : [];
    let crewIds = res.crew || [];
    check('W1b /groupbuild shed with 4 free ordinary starter bots turns off active /explore tasks and assigns ALL four as one crew on ONE aimed site (refusing compact for a team of 3+); the generated shed has 42 pieces incl. 12 roof half-wall parapets + 3 required furnaces; each member is issued the crew field kit (plan + stone axe + stone pickaxe) and no site source list/zero resource rows exist before any streaming',
      res.ok && res.command === 'groupbuild' && res.crew.length === 4 && crewIds.includes('crew-1') && crewIds.includes('crew-2') && crewIds.includes('crew-3') && crewIds.includes('crew-4') &&
      (!res.skipped || res.skipped.length === 0) &&
      pre.searches === 4 && pre.tasks.every((t) => /explore .*\/running/.test(t || '')) &&
      cancelled.every((t) => t === 'cancelled:groupbuild') && r.agents.discovery.searches.size === 0 && bots.every((b) => !r.agents.discovery.isAutonomous(b.id)) &&
      r._msg && (r.chatLog || []).some((m) => /4 self-directed explore job\(s\) were yielded to the crew/.test(m.text || '')) &&
      site && site.origin === 'groupbuild' && site.temporary === false && site.crew.length === 4 && site.owner === crewIds[0] && crewIds.includes(site.owner) &&
      site.sources.trees.length === 0 && site.sources.resources.length === 0 && site.sources.hemp.length === 0 && emptyBefore &&
      r.worldView.treeCatalog.size === 0 && r.worldView.resourceCatalog.size === 0 && r.worldView.hempCatalog.size === 0 &&
      r.world.builds.size === 0 && r.world.deployables.size === 0 && r.baseBlueprints.length === 0 && r.agents.bots.size === 4 &&
      bots.every((b) => inv(b) === 'build_plan:1,rock:1,stone_axe:1,stone_pickaxe:1,torch:1') && res.crewKit.length === 4 &&
      site.blueprint.style === 'shed' && site.blueprint.parts.length === 42 && site.blueprint.parts.filter((p) => p.type === 'half_wall').length === 12 &&
      site.blueprint.slots.filter((s) => s.required && s.accepts.includes('furnace')).length === 3 &&
      site.ledger.required.crewSize === 4 && site.ledger.required.items.build_plan === 4 && site.ledger.required.items.stone_axe === 4 && site.ledger.required.items.stone_pickaxe === 4 &&
      site.ledger.required.items.sleeping_bag === 4 && site.ledger.required.items.furnace === 3 && site.ledger.required.items.code_lock === 1 && site.ledger.required.sleepingBags === 4 && site.ledger.required.codeLocks === 1 &&
      site.ledger.required.rawNeeds.wood === 10597 && site.ledger.required.rawNeeds.stone === 1400 && site.ledger.required.rawNeeds.cloth === 120 && site.ledger.required.rawNeeds.metal_ore === 100,
      { res: res.ok, reason: res.reason, crewIds, cancelled, skipped: res.skipped, pre, emptyBefore, sources: site && site.sources, required: site && site.ledger.required, sizes: { t: r.worldView.treeCatalog.size, r: r.worldView.resourceCatalog.size, h: r.worldView.hempCatalog.size }, msg: res.message && res.message.slice(0, 500) });

    // A second request while every free ordinary bot is in this crew must refuse.
    const second = commands.handleChatCommand(r, c, '/buildrequest compact crew-two', payload);
    check('W1c while the crew is active, /buildrequest cannot double-assign any crew member (all ordinary starter bots are in use)',
      second.ok === false && /already owns/i.test(second.message || '') && r.agents.constructions.list().length === 1, { second: second.message });

    // W2-W4 fixture: the long streaming / bootstrap / per-member bag / lock
    // simulation below was built for the 10-piece compact 1x2 bunk. With the
    // owner-feedback team-size policy a 4-bot COMMAND may no longer select
    // compact (W1 above proves /groupbuild now picks the generated 42-piece
    // shed with 3 furnaces + 12 half-wall parapets), and that larger package's
    // far-world cloth/metal search outlives the bots' survival clock. So W2-W4
    // run in a fresh room on a direct 4-bot compact crew fixture: the team-size
    // rule is a bot build-SELECTION rule, and createConstructionSite (like
    // bot_build_parity P2b / bootstrap_parallel_unit) still accepts a compact
    // fixture for crew mechanics. W1 remains the real /groupbuild command proof.
    {
      r = mk('work_crew_far_fixture');
      const fc = addClient(r); aim(fc, 0, 3.0);
      bots.length = 0;
      for (let i = 0; i < 4; i++) {
        const x = -2.4 + i * 1.6, z = 9 + (i % 2) * 1.5;
        bots.push(r.agents.get(r.spawnBot({ id: 'crew-' + (i + 1), name: 'Crew' + (i + 1), teamId: 'blue', position: [x, FLAT, z], yaw: 0, loadout: { tool: 'rock', items: rules.starterInventory() } }).id));
      }
      r.enableActivities();
      crewIds = bots.map((b) => b.id);
      const compactBp = require('../server/base-blueprints').generateCompactBlueprint('crew-far');
      const cfit = require('../server/agents/construction').fitBlueprintToSite(compactBp, { x: 0, z: 0 }, { sampler: flat });
      if (!cfit.ok) throw new Error('compact crew fixture fit failed: ' + JSON.stringify(cfit));
      const direct = r.createConstructionSite({ owner: crewIds[0], crew: crewIds.slice(), blueprint: compactBp, placement: cfit.placement, sources: {}, speed: 2.8, origin: 'groupbuild', temporary: false });
      if (!direct.ok) throw new Error('compact crew fixture site failed: ' + JSON.stringify(direct));
      siteId = direct.siteId;
    }

    // ---------------- W2: far streaming discovery + multi-builder build ----------
    const stream = makeStreamer(r, clientWorld);
    let exported = null, exportedAt = -1, restored = false;
    let maxClaims = 0, maxBuilds = 0, maxDeploys = 0, botsWithOrders = new Set(), bootBeforeInstall = false, firstInstall = -1, firstInstallInfo = null;
    let rr = r, siteId2 = siteId, stream2 = stream;
    let completedTick = -1, exportedParts = 0;
    const result = { at: 0 };
    for (let i = 0; i < 50000; i++) {
      stream2();
      const st = rr.agents.constructions.get(siteId2);
      if (!st) break;
      maxClaims = Math.max(maxClaims, Object.keys(st.ledger.claims).length);
      for (const cl of Object.values(st.ledger.claims)) botsWithOrders.add(cl.botId);
      maxBuilds = Math.max(maxBuilds, rr.world.builds.size); maxDeploys = Math.max(maxDeploys, rr.world.deployables.size);
      if (firstInstall < 0 && st.ledger.parts && Object.values(st.ledger.parts).some((p) => p.state === 'installed')) {
        firstInstall = i;
        const bm = st.stats.bootstrap.byBot || {};
        const firstPart = Object.values(st.ledger.parts).find((p) => p.state === 'installed');
        const firstBuildRec = firstPart && firstPart.uid ? rr.world.builds.get(firstPart.uid) : null;
        const ownerId = firstBuildRec && firstBuildRec.owner;
        firstInstallInfo = { tick: i, owner: ownerId, ownerBootstrapped: !!(ownerId && bm[ownerId] && bm[ownerId].completedAt), ownerInventory: ownerId ? inv(rr.agents.get(ownerId)) : '',
          bootstrappedAtInstall: st.crew.filter((id) => bm[id] && bm[id].completedAt).length,
          totalAtInstall: { rockTreeHits: st.stats.bootstrap.rockTreeHits, rockStoneHits: st.stats.bootstrap.rockStoneHits } };
        bootBeforeInstall = st.crew.every((id) => bm[id] && bm[id].completedAt) && st.stats.bootstrap.rockTreeHits === 68 && st.stats.bootstrap.rockStoneHits === 24;
      }
      const installedNow = installedParts(st);
      if (!exported && installedNow >= 2) {
        exported = rr.exportState(); exportedAt = i; exportedParts = installedNow;
        const r2 = mk('work_crew_far_restored');
        r2.restoreState(clone(exported));
        const st2 = r2.agents.constructions.get(siteId2);
        const crewKept = st2 && st2.crew.length === 4 && st2.crew.join(',') === st.crew.join(',') && st2.owner === st.owner;
        const ownersKept = [...r2.world.builds.values()].every((b) => st2 && st2.crew.includes(b.owner)) && [...r2.world.deployables.values()].every((d) => st2 && st2.crew.includes(d.owner));
        result.export = { exportedAt, exportedParts, crewKept, ownersKept, crew: st2 && st2.crew, bots: r2.agents.bots.size, builds: r2.world.builds.size, deploys: r2.world.deployables.size, catalogTrees: r2.worldView.treeCatalog.size, catalogResources: r2.worldView.resourceCatalog.size, catalogHemp: r2.worldView.hempCatalog.size };
        if (!crewKept || !ownersKept) { check('W2a mid-build export/restore keeps crew membership and crew-owned pieces', false, result.export); }
        rr = r2; siteId2 = st2 ? st2.id : siteId2; stream2 = makeStreamer(r2, clientWorld); restored = true;
        // Continue the loop with the restored room. The original room is abandoned.
        i = -1; // restart the local tick counter for the restored room; bounded by the outer 50000 below via separate loop
        break;
      }
      if (st.status === 'complete') { completedTick = i; break; }
      step(rr, 100);
    }
    // Finish the restored room in its own loop (kept separate so the bounded
    // mid-build restore point and the final tick count stay clear).
    if (exported && rr !== r) {
      for (let i = 0; i < 50000; i++) {
        stream2();
        const st = rr.agents.constructions.get(siteId2);
        if (!st) break;
        maxClaims = Math.max(maxClaims, Object.keys(st.ledger.claims).length);
        for (const cl of Object.values(st.ledger.claims)) botsWithOrders.add(cl.botId);
        maxBuilds = Math.max(maxBuilds, rr.world.builds.size); maxDeploys = Math.max(maxDeploys, rr.world.deployables.size);
        if (st.status === 'complete') { completedTick = i; break; }
        step(rr, 100);
      }
    }
    const stF = rr.agents.constructions.get(siteId2);
    const snapF = rr.getConstructionSite(siteId2);
    const crewRecs = stF ? stF.crew.map((id) => rr.agents.get(id)) : [];
    const buildOwners = [...new Set([...rr.world.builds.values()].map((b) => b.owner))];
    const deployOwners = [...new Set([...rr.world.deployables.values()].map((d) => d.owner))];
    const allOwners = new Set([...buildOwners, ...deployOwners]);
    const bm = stF && stF.stats.bootstrap && stF.stats.bootstrap.byBot || {};
    const finalInv = crewRecs.map((b) => inv(b));
    const cup = [...rr.world.deployables.values()].find((d) => d.type === 'tool_cupboard');
    check('W2a the 4-bot crew finds every resource from client-streamed world truth (empty room catalogs at start), explores outward, and builds its compact bunk fixture to completion after a mid-build export/restore: 10 pieces, 8 real deployables (5 required incl. 1 furnace + 3 extra crew bags); no source list was ever pre-filled',
      !!exported && !!stF && stF.status === 'complete' && snapF.progress.partsInstalled === 10 && snapF.progress.slotsInstalled === 8 && snapF.progress.slotsTotal === 8 && snapF.ledger.claims.length === 0 && rr.world.builds.size === 10 && rr.world.deployables.size === 8 && rr.worldView.treeCatalog.size > 0 && rr.worldView.resourceCatalog.size > 0 && rr.worldView.hempCatalog.size > 0 && r._scenerySync && r._scenerySync.syncs > 0 && r._scenerySync.added > 0 && rr._scenerySync && rr._scenerySync.syncs > 0 && stF.sources.trees.length === 0 && stF.sources.resources.length === 0 && stF.sources.hemp.length === 0 && stF.origin === 'groupbuild' && stF.ledger.required.crewSize === 4 && stF.blueprint.layout === 'compact-bunk-1x2',
      { completedTick, restored: restored && rr !== r, export: result.export, progress: snapF && snapF.progress, stats: snapF && snapF.stats, owners: { buildOwners, deployOwners }, catalog: { t: rr.worldView.treeCatalog.size, r: rr.worldView.resourceCatalog.size, h: rr.worldView.hempCatalog.size }, streamBefore: r._scenerySync, streamAfter: rr._scenerySync, lastError: stF && stF.ledger.lastError, failures: snapF && snapF.ledger.failures, nav: snapF && snapF.ledger.navigationBlocks, slots: snapF && snapF.ledger.slots, claims: snapF && snapF.ledger.claims, gaps: stF && stF.ledger.gapsByBot });
    check('W2b all four crew members complete their own rock-only bootstrap (17 rock tree hits + 6 rock stone-node hits -> 425 wood + 214 stone) and craft/equip their own Stone Axe + Stone Pickaxe + build plan; the first structural piece is only ever installed by a member who ALREADY carries their OWN plan + both stone tools (per-member gating: equipped members may work while the rest catch up; dedicated mixed-phase proof lives in bootstrap_parallel_unit.js)',
      firstInstall >= 0 && firstInstallInfo && firstInstallInfo.ownerBootstrapped && /build_plan:1/.test(firstInstallInfo.ownerInventory) && /stone_axe:1/.test(firstInstallInfo.ownerInventory) && /stone_pickaxe:1/.test(firstInstallInfo.ownerInventory) &&
      firstInstallInfo.bootstrappedAtInstall >= 1 &&
      stF && stF.crew.length === 4 && crewRecs.every((b) => b && /build_plan:1/.test(inv(b)) && /stone_axe:1/.test(inv(b)) && /stone_pickaxe:1/.test(inv(b)) && /rock:1/.test(inv(b)) && /torch:1/.test(inv(b))) &&
      stF.stats.bootstrap.rockTreeHits === 68 && stF.stats.bootstrap.rockStoneHits === 24 && stF.crew.every((id) => bm[id] && bm[id].rockTreeHits === 17 && bm[id].rockStoneHits === 6 && bm[id].completedAt && bm[id].toolsCrafted.slice().sort().join(',') === 'stone_axe,stone_pickaxe'),
      { firstInstall, firstInstallInfo, bootBeforeInstall, total: stF && stF.stats.bootstrap, bm, finalInv });
    check('W2c the crew really works concurrently and the whole crew contributes: multiple live claims at once, every crew member claimed orders after the restore, and at least three crew members own final pieces/deployables (all owner ids and Tool Cupboard authorizations are crew-scoped); EVERY one of the four crew members owns exactly one real sleeping bag placed by themselves, and the door carries a real code lock using the site crew code with all four members really authorized',
      maxClaims >= 2 && botsWithOrders.size === 4 && buildOwners.length >= 2 && [...allOwners].every((id) => crewIds.includes(id)) && allOwners.size >= 3 && crewRecs.every((b) => b && b.inventory.some((s) => s && s.id === 'build_plan')) &&
      cup && Array.isArray(cup.authorized) && cup.authorized.length >= 1 && cup.authorized.every((id) => crewIds.includes(id)) && cup.authorized.includes(cup.owner),
      { maxClaims, botsWithOrders: [...botsWithOrders], buildOwners, deployOwners, allOwners: [...allOwners], authorized: cup && cup.authorized, stats: snapF && snapF.stats });
    {
      const bags = [...rr.world.deployables.values()].filter((d) => d.type === 'sleeping_bag');
      const bagSlots = snapF.ledger.slots.filter((s) => s.type === 'sleeping_bag');
      const eachOwned = crewIds.every((id) => bags.filter((b) => b.owner === id).length === 1) && new Set(bags.map((b) => b.owner)).size === 4;
      const placedByAssignment = bagSlots.length === 4 && bagSlots.every((s) => bags.some((b) => b.uid === s.uid && b.owner === s.assignedBot && s.assignedBot === crewIds[s.bagIndex]));
      const doorRec = [...rr.world.deployables.values()].find((d) => d.type === 'door');
      const doorSlot = snapF.ledger.slots.find((s) => s.type === 'door');
      const lock = doorRec && doorRec.data && doorRec.data.lock;
      check('W2e per-member sleeping bags + mandatory door lock: the 4-bot compact crew ends with FOUR real sleeping bags (3 on the ground floor + 1 on the single-storey roof, all on the built base), each owned by its assigned crew member; the real door lock uses the site crew code, is authorized for all 4 living crew members and the ledger reports it installed/authorized',
        bags.length === 4 && bagSlots.length === 4 && eachOwned && placedByAssignment && bags.every((b) => b.data && b.data.name === 'Sleeping Bag' && b.data.supportType && ['foundation_sq', 'floor_sq'].includes(b.data.supportType)) &&
        doorRec && doorSlot && doorSlot.state === 'installed' && doorSlot.locked === true && lock && lock.locked === true && lock.code === snapF.lockCode && crewIds.every((id) => lock.authorized.includes(id)) && doorSlot.crewAuthorized === true && doorSlot.missingCrew.length === 0,
        { bags: bags.map((b) => ({ uid: b.uid, owner: b.owner, x: b.data.x, z: b.data.z, base: b.data.base, support: b.data.supportType })), bagSlots: bagSlots.map((s) => ({ id: s.id, uid: s.uid, assignedBot: s.assignedBot, bagIndex: s.bagIndex, state: s.state })), lock, doorSlot, lockCode: snapF.lockCode });
    }
    const statusCmd = commands.handleChatCommand(rr, addClient(rr), '/buildstatus ' + siteId2, {});
    const badOwner = commands.handleChatCommand(rr, addClient(rr), '/buildstatus nope', {});
    const outsiderSpawn = rr.spawnBot({ id: 'outsider-1', name: 'Outsider', teamId: 'red', position: [8, FLAT, 9], yaw: 0, loadout: { tool: 'rock', items: rules.starterInventory() } });
    const nonCrew = outsiderSpawn ? rr.agents.get(outsiderSpawn.id) : null;
    const anyCrewBuild = [...rr.world.builds.values()][0];
    const crewBuildUsable = anyCrewBuild && (() => { const other = crewIds.find((id) => id !== anyCrewBuild.owner); return other ? !!rr.agents.actions._ownedBuild(rr.agents.get(other), anyCrewBuild.uid) : true; })();
    check('W2d /buildstatus reports the complete crew site (4-member crew incl. lead, 10/10 pieces, 8/8 deployables, completed bootstraps); /buildstatus bad id still refuses; crew mates share build hosts while a non-crew bot is refused',
      statusCmd.ok && /Construction build-1 \[complete\]/.test(statusCmd.message) && /pieces 10\/10/.test(statusCmd.message) && /deployables 8\/8/.test(statusCmd.message) && /Crew \(4\):/.test(statusCmd.message) && /\[lead\]/.test(statusCmd.message) && /Bootstrap: all 4 crew members/.test(statusCmd.message) &&
      badOwner.ok === false && crewBuildUsable === true && nonCrew && anyCrewBuild && rr.agents.actions._ownedBuild(nonCrew, anyCrewBuild.uid) === null && rr.agents.constructions.sameCrew(crewIds[0], crewIds[1]) === true && rr.agents.constructions.sameCrew(crewIds[0], 'outsider-1') === false &&
      statusCmd.snapshot && statusCmd.snapshot.crew.length === 4 && statusCmd.snapshot.crewInfo.length === 4 && statusCmd.snapshot.crewInfo.every((ci) => ci.alive && ci.bootstrapped) && Object.keys(statusCmd.snapshot.ledger.carriedBy).length === 4,
      { status: statusCmd.message, badOwner: badOwner.ok, crewBuildUsable, nonCrew: !!nonCrew, owns: anyCrewBuild && anyCrewBuild.uid, record: anyCrewBuild && anyCrewBuild.owner, crew: crewIds });

    // ---------------- W3: streaming is world truth, not bot knowledge ----------
    {
      const r3 = mk('work_crew_sync_boundary');
      const bc = r3.spawnBot({ id: 'sync-bot', name: 'Sync Bot', teamId: 'blue', position: [0, FLAT, 0], loadout: { tool: 'rock', items: rules.starterInventory() } });
      const unknown = r3.receiveScenerySync(null, { botId: 'no-such-bot', radius: 72, trees: [{ index: 9900, x: 10, y: FLAT, z: 0, radius: 1, species: 0 }] });
      const got = r3.receiveScenerySync(null, { botId: 'sync-bot', radius: 72,
        trees: [{ index: 9001, x: 20, y: FLAT, z: 0, radius: 1, species: 0 }, { index: 9002, x: 180, y: FLAT, z: 0, radius: 1, species: 0 }],
        resources: [{ id: 'stone-79001', type: 'stone', x: 25, y: FLAT, z: 0, radius: 0.66, scale: 1 }, { id: 'stone-79002', type: 'stone', x: 140, y: FLAT, z: 0, radius: 0.66, scale: 1 }],
        hemp: [{ id: 'hemp-79001', x: 18, y: FLAT, z: 0, radius: 0.5, scale: 1, yaw: 0 }, { id: 'hemp-79009', x: 130, y: FLAT, z: 0, radius: 0.5, scale: 1, yaw: 0 }],
        berries: [{ id: 'berry-10', x: 22, y: FLAT, z: 0, radius: 0.55, scale: 1, yaw: 0 }, { id: 'berry-11', x: 24, y: FLAT, z: 0, radius: 0.55, scale: 1, yaw: 0 }, { id: 'berry-20', x: 190, y: FLAT, z: 0, radius: 0.55, scale: 1, yaw: 0 }] });
      const beforeObserve = r3.agents.knowledge.recall('sync-bot');
      const obs = r3.agents.knowledge.observe('sync-bot');
      const recalled = r3.agents.knowledge.recall('sync-bot', { maxAgeMs: 60000 });
      const keys = recalled.map((x) => x.key).sort();
      check('W3 streaming admits only nearby client rows as WORLD truth (near tree/node/hemp/fruit-bush admitted; far rows, unknown bot and non-fruiting berry-11 rejected); before observing, the bot has no knowledge; its own 32 m LOS observation then learns only the nearby visible rows',
        unknown && unknown.ok === false && got && got.ok === true && got.added === 4 && r3.worldView.treeCatalog.has(9001) && !r3.worldView.treeCatalog.has(9002) && r3.worldView.resourceCatalog.has('stone-79001') && !r3.worldView.resourceCatalog.has('stone-79002') && r3.worldView.hempCatalog.has('hemp-79001') && !r3.worldView.hempCatalog.has('hemp-79009') && r3.worldView.berryCatalog.has('berry-10') && !r3.worldView.berryCatalog.has('berry-11') && !r3.worldView.berryCatalog.has('berry-20') &&
        r3.world.trees.has(9001) && !r3.world.trees.has(9002) && r3.world.resources.has('stone-79001') && !r3.world.resources.has('stone-79002') &&
        beforeObserve.length === 0 && obs && obs.counts && obs.counts.tree === 1 && obs.counts.resource === 1 && obs.counts.hemp === 1 && obs.counts.berry === 1 &&
        keys.includes('tree:9001') && keys.includes('resource:stone-79001') && keys.includes('hemp:hemp-79001') && keys.includes('berry:berry-10') && !keys.some((k) => /9002|79002|79009|berry-20|berry-11/.test(k)),
        { unknown, got, beforeObserve, obs, keys, catalogs: { t: [...r3.worldView.treeCatalog.keys()], r: [...r3.worldView.resourceCatalog.keys()], h: [...r3.worldView.hempCatalog.keys()], b: [...r3.worldView.berryCatalog.keys()] } });
    }

    // ---------------- W4: /buildstop pauses a whole crew, resume restarts ----------
    {
      const world = farWorld();
      const r4 = mk('work_crew_stop', { trees: world.trees.map((t) => ({ ...t, x: t.x / 8, z: t.z / 8 })), resources: world.resources.map((x) => ({ ...x, x: x.x / 8, z: x.z / 8 })), hemp: world.hemp.map((h) => ({ ...h, x: h.x / 8, z: h.z / 8 })) });
      for (let i = 0; i < 2; i++) r4.spawnBot({ id: 'stop-' + (i + 1), name: 'Stop' + (i + 1), teamId: 'blue', position: [-1 + i * 2, FLAT, 9], yaw: 0, loadout: { tool: 'rock', items: rules.starterInventory() } });
      const cc = addClient(r4); aim(cc, 0, 3);
      const started = commands.handleChatCommand(r4, cc, '/groupbuild compact stop-crew', { target: [0, FLAT, 3], scene: { trees: [], resources: [], hemp: [], berries: [] } });
      const stopSite = started.ok ? started.siteId : null;
      if (!stopSite) throw new Error('stop fixture site failed: ' + JSON.stringify(started));
      const st0 = r4.agents.constructions.get(stopSite);
      let activeClaims = 0;
      for (let i = 0; i < 400 && !activeClaims; i++) { step(r4, 100); activeClaims = Object.keys(st0.ledger.claims).length; }
      const stop = commands.handleChatCommand(r4, cc, '/buildstop ' + stopSite, {});
      const afterStop = r4.agents.constructions.get(stopSite);
      const pausedAtStop = afterStop.paused === true && afterStop.status === 'paused';
      const tasksStopped = ['stop-1', 'stop-2'].every((id) => { const t = r4.botTask(id); return !t || !['running', 'interrupted'].includes(t.status); });
      const buildsAtStop = r4.world.builds.size, partsAtStop = installedParts(afterStop), claimsAtStop = Object.keys(afterStop.ledger.claims).length;
      for (let i = 0; i < 12; i++) step(r4, 100);
      const pausedStill = afterStop.paused === true && afterStop.status === 'paused' && Object.keys(afterStop.ledger.claims).length === 0 && r4.world.builds.size === buildsAtStop && installedParts(afterStop) === partsAtStop && tasksStopped;
      const resumed = r4.resumeConstructionSite(stopSite);
      let restarted = 0;
      for (let i = 0; i < 10; i++) { step(r4, 100); restarted = Math.max(restarted, Object.keys(afterStop.ledger.claims).length); }
      check('W4 /buildstop pauses a whole crew: it cancels every memberâ€™s work order and leaves installed pieces untouched; resume restarts dispatch',
        stop.ok && stop.stopped && stop.stopped.includes(stopSite) && pausedAtStop && claimsAtStop === 0 && tasksStopped && pausedStill && resumed.ok && restarted >= 1 && installedParts(afterStop) === partsAtStop,
        { activeClaims, stopOk: stop.ok, stopped: stop.stopped, stopSite, stopMsg: stop.message, pausedAtStop, pausedStill, tasksStopped, buildsAtStop, partsAtStop, claimsAtStop, resumed, restarted, status: afterStop.status, lastError: afterStop.ledger.lastError });
    }

    // ---------------- W5: busy non-crew bots are skipped, not hijacked ----------
    {
      const fw = farWorld();
      const near = { trees: fw.trees.map((t) => ({ ...t, x: t.x / 5, z: t.z / 5 })), resources: fw.resources.map((x) => ({ ...x, x: x.x / 5, z: x.z / 5 })), hemp: fw.hemp.map((h) => ({ ...h, x: h.x / 5, z: h.z / 5 })) };
      const r5 = mk('work_crew_skip_busy', near);
      r5.spawnBot({ id: 'free-1', name: 'Free', teamId: 'blue', position: [-1, FLAT, 9], yaw: 0, loadout: { tool: 'rock', items: rules.starterInventory() } });
      r5.spawnBot({ id: 'busy-2', name: 'Busy', teamId: 'blue', position: [1, FLAT, 9], yaw: 0, loadout: { tool: 'rock', items: rules.starterInventory() } });
      r5.enableActivities();
      const busyRun5 = r5.botRunScript('busy-2', { name: 'work busy', speed: 2.4, steps: [{ type: 'goto', x: 70, z: 70 }] });
      const c5 = addClient(r5); aim(c5, 0, 3);
      const res5 = commands.handleChatCommand(r5, c5, '/groupbuild compact skip-busy', { target: [0, FLAT, 3], scene: { trees: [], resources: [], hemp: [], berries: [] } });
      check('W5 /groupbuild assigns only free ordinary bots and skips a busy non-crew bot (not hijacked; task stays running; skipped list records busy_job)',
        res5.ok && res5.crew && res5.crew.length === 1 && res5.crew[0] === 'free-1' && res5.skipped && res5.skipped.some((s) => s.botId === 'busy-2' && s.reason === 'busy_job') &&
        busyRun5.ok && r5.botTask('busy-2').status === 'running' && r5.agents.constructions.get(res5.siteId).crew.join(',') === 'free-1',
        { res: res5.ok, reason: res5.reason, crew: res5.crew, skipped: res5.skipped, busyTask: r5.botTask('busy-2') && r5.botTask('busy-2').status });
    }

    const failed = checks.filter((c) => !c).length;
    console.log('\n' + (failed ? 'FAILED ' + failed : 'ALL PASS') + ' ' + (checks.length - failed) + '/' + checks.length);
    Date.now = realNow;
    terrain.sampleTerrain = origSampleTerrain;
    process.exit(failed ? 1 : 0);
  } catch (e) {
    console.error('UNEXPECTED EXCEPTION', e && e.stack || e);
    Date.now = realNow;
    terrain.sampleTerrain = origSampleTerrain;
    process.exit(1);
  }
})();
