'use strict';
// Phase 7 first slice: campaign readiness + the /mission in-game raid.
//   R1  BaseManager.readiness() reads real chest slots only
//   V1  /mission target/mode guards have no side effects
//   G1  missing strike-package stock keeps the campaign in preparing; restoring
//       the real stock lets it advance
//   S1  /mission provisions two real yards (blue chest/red wall/red loot chest)
//       and four real bots; blue starts empty-handed, red is a registered squad
//   S2  normal Room.tick drives every phase: preparing -> equipping -> staging
//       -> travel -> breach -> assault -> loot -> returning -> depositing ->
//       complete, with real withdrawals, navigation, C4, gunfire and deposits
//   F1  losing the breacher before the wall is down fails the campaign cleanly
// Run: node dbg/mission_unit.js
const fs = require('fs');
const path = require('path');
const { Room } = require('../server/room');
const terrain = require('../shared/terrain-height');
const config = require('../server/config');
const commands = require('../server/commands');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 5000); } catch (e) { return String(e); } })())); }
const TX = 160, TZ = -160, TY = terrain.sampleTerrain(TX, TZ);
const target = [TX, TY, TZ];
const rooms = [];
let pn = 0;
function mk(name) { const r = new Room(name); clearInterval(r.timer); rooms.push(r); return r; }
function human(room, name) {
  const id = 'pmisn' + String(++pn).padStart(4, '0');
  const c = { id, name, color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: name, guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  room.join(c); c.sent.length = 0;
  const x = TX, z = TZ + 6.5, eyeY = terrain.sampleTerrain(x, z) + config.ARROW_EYE_HEIGHT;
  const dx = TX - x, dy = TY - eyeY, dz = TZ - z;
  Object.assign(c.player, { x, y: terrain.sampleTerrain(x, z), z, yaw: Math.atan2(-dx, -dz), headYaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)), ready: true, alive: true, health: 100 });
  return c;
}
const payload = (extra = {}) => ({ target: target.slice(), ...extra });
const chatTexts = (c) => c.sent.filter((m) => m.t === 'chat' && m.system).map((m) => m.text);
const sum = (box, id) => box.state.items.filter((s) => s && s.id === id).reduce((a, s) => a + s.count, 0);
const stored = (box) => box.state.items.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');
const invLine = (rec) => rec.inventory.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');
const PACKAGE = { rifle: 2, rifle_bullets: 24, c4: 2 };
const LOOT = { high_quality_metal: 5, metal: 20 };

(async () => {
  try {
    // H1 - discoverable in /help and the client sends the look-ray target.
    {
      const r = mk('mission_help'), c = human(r, 'Helper');
      const h = commands.handleChatCommand(r, c, '/help');
      const clientSrc = fs.readFileSync(path.join(__dirname, '..', 'client', 'stages', '17-loop-multiplayer.js'), 'utf8');
      const targetLine = clientSrc.split('\n').find((l) => l.includes('i.test(raw.trim())') && l.includes('spawnbot'));
      const targetTypes = targetLine ? targetLine.slice(targetLine.indexOf('(?:') + 3, targetLine.indexOf(')(?:')).split('|') : [];
      check('H1 /help lists /mission [status] and client sendChat includes mission in the strict look-ray target regex',
        h.ok === true && h.message.includes('/mission [status]') && ['tactics', 'base', 'mission'].every((t) => targetTypes.includes(t)), { help: h.message, targetTypes });
    }
    // V1 - invalid starts create nothing.
    {
      const r = mk('mission_invalid'), c = human(r, 'Aimless');
      const noTarget = commands.handleChatCommand(r, c, '/mission', {});
      const badMode = commands.handleChatCommand(r, c, '/mission tanks', payload());
      const statusNone = commands.handleChatCommand(r, c, '/mission status');
      check('V1 /mission without a look-ray ground target and unknown modes are refused with no side effects; /mission status reports none without creating anything',
        noTarget.ok === false && /Aim at the ground/.test(noTarget.reason) && badMode.ok === false && /Usage: \/mission/.test(badMode.reason) && statusNone.ok === true && statusNone.status === 'none' && r.agents.bots.size === 0 && r.agents.baseManagers.size === 0 && r.world.builds.size === 0 && r.world.deployables.size === 0 && (!r.agents.missions || r.agents.missions.missions.size === 0) && r.agents.navigation === null,
        { noTarget, badMode, statusNone, bots: r.agents.bots.size, builds: r.world.builds.size });
    }
    // R1 - BaseManager.readiness() is a live report over actual chest slots.
    {
      const r = mk('mission_readiness'), c = human(r, 'Quartermaster');
      const res = commands.handleChatCommand(r, c, '/base', payload());
      const manager = r.agents.baseManagers.get(res.managerId), chest = r.world.deployables.get(res.chestUid);
      const before = stored(chest);
      const a = manager.readiness([{ itemId: 'wood', count: 20 }, { itemId: 'metal', count: 1 }]);
      const idx = chest.state.items.findIndex((s) => !s);
      chest.state.items[idx] = { id: 'metal', count: 1 };
      const b = manager.readiness({ wood: 20, metal: 1 });
      chest.state.items[0] = null;
      const d = manager.readiness([{ itemId: 'wood', count: 20 }]);
      const aWood = a.items.find((x) => x.itemId === 'wood'), aMetal = a.items.find((x) => x.itemId === 'metal');
      check('R1 BaseManager.readiness(requirements) checks live physical chest stock: wood20 is present while metal is missing -> ready false/missing metal; adding a real metal stack -> ready true; removing the wood stack -> ready false/missing wood; containers=[chestUid]',
        before === 'wood:20' && a.ready === false && a.containers.length === 1 && a.containers[0] === res.chestUid && aWood && aWood.want === 20 && aWood.have === 20 && aWood.missing === 0 && aMetal && aMetal.want === 1 && aMetal.have === 0 && aMetal.missing === 1 && a.missing.length === 1 && a.missing[0].itemId === 'metal' &&
        b.ready === true && b.missing.length === 0 && b.items.every((x) => x.missing === 0) && b.items.find((x) => x.itemId === 'metal').have === 1 &&
        d.ready === false && d.missing.length === 1 && d.missing[0].itemId === 'wood' && d.missing[0].have === 0 && d.missing[0].missing === 20,
        { before, a, b, d });
    }

    // S1 - /mission provisions the showcase and starts in the preparing phase.
    const r1 = mk('mission_run'), c1 = human(r1, 'Commander');
    const res1 = commands.handleChatCommand(r1, c1, '/mission', payload());
    const m1 = r1.getMission(res1.missionId);
    const bc1 = r1.world.deployables.get(res1.blueChestUid), rc1 = r1.world.deployables.get(res1.redChestUid);
    const wall1 = r1.world.builds.get(res1.wallUid);
    // New per-tier C4: the showcase breach wall is Stone (2 hits), preserving
    // the two-charge assault scenario; Wood walls now break on the first hit.
    if (wall1) wall1.tier = 'stone';
    const manager1 = r1.agents.baseManagers.get(res1.managerId);
    const blueLeaderId = res1.blueBots && res1.blueBots[0], blueBreacherId = res1.blueBots && res1.blueBots[1];
    const blueStart = res1.blueBots ? res1.blueBots.map((id) => { const p = r1.agents.get(id).player; return { x: p.x, z: p.z, inv: invLine(r1.agents.get(id)), tool: p.tool }; }) : [];
    {
      const foundationTypes = [...r1.world.builds.values()].map((b) => b.type).sort().join(',');
      const redF = [...r1.world.builds.values()].filter((b) => b.owner === 'mission-1-red' && b.type === 'foundation_sq');
      const wallMid = wall1 && wall1.d && wall1.d.mid;
      check('S1 /mission starts a real two-base showcase around the aim point: 4 real bots, 4 real builds (3 foundation_sq + 1 wall whose mid is the aim point), 2 real chests; blue chest holds exactly rifle2/rifle_bullets24/c4 2 in legal stacks, red chest high_quality_metal5/metal20; blue bots start empty-handed, red bots hold rifle+64 bullets and are the only registered fighters; mission starts active/preparing; public confirmation lists the squad',
        res1.ok === true && res1.command === 'mission' && m1 && m1.status === 'active' && m1.phase === 'preparing' && m1.history[0].to === 'preparing' && m1.strikePackage.length === 3 &&
        res1.bots.length === 4 && r1.agents.bots.size === 4 && r1.tactics && r1.tactics.fighters.size === 2 && res1.redBots.every((id) => r1.tactics.get(id)) && blueLeaderId && blueBreacherId &&
        r1.world.builds.size === 4 && foundationTypes === 'foundation_sq,foundation_sq,foundation_sq,wall' && redF.length === 2 && wall1 && wallMid && Math.abs(wallMid[0] - TX) < 0.02 && Math.abs(wallMid[1] - TZ) < 0.02 && wall1.d.top - wall1.d.base === 3 &&
        r1.world.deployables.size === 2 && bc1 && rc1 && bc1.type === 'chest' && rc1.type === 'chest' &&
        Object.keys(PACKAGE).every((id) => sum(bc1, id) === PACKAGE[id]) && bc1.state.items.filter((s) => s && s.id === 'rifle').every((s) => s.count === 1) && stored(bc1) === 'c4:2,rifle:1,rifle:1,rifle_bullets:24' &&
        Object.keys(LOOT).every((id) => sum(rc1, id) === LOOT[id]) && stored(rc1) === 'high_quality_metal:5,metal:20' &&
        blueStart.every((b) => b.inv === '' && b.tool === '') && res1.redBots.every((id) => { const rec = r1.agents.get(id); return rec.player.tool === 'rifle' && rec.inventory.some((s) => s && s.id === 'rifle') && rec.inventory.some((s) => s && s.id === 'rifle_bullets' && s.count === 64); }) &&
        manager1 && manager1.readiness(m1.strikePackage).ready === true && r1.listMissions().length === 1 &&
        chatTexts(c1).some((s) => /Mission "Raid Red base" started/.test(s) && s.includes(blueLeaderId) && s.includes(blueBreacherId) && /rifle x2/.test(s)) && r1.agents.events.some((e) => e.type === 'command:mission' && e.missionId === res1.missionId),
        { res: res1.ok && { missionId: res1.missionId, bots: res1.bots }, phase: m1 && m1.phase, builds: [...(r1.world.builds.values())].map((b) => ({ uid: b.uid, type: b.type, owner: b.owner, d: b.d })), blueChest: stored(bc1), redChest: stored(rc1), blueStart, fighters: r1.tactics && r1.tactics.fighters.size, texts: chatTexts(c1) });
      const again = commands.handleChatCommand(r1, c1, '/mission', payload());
      check('S1b a second /mission in the same room is refused without spawning extra bots or builds (fresh room guidance)',
        again.ok === false && /already has a mission/.test(again.reason) && r1.agents.bots.size === 4 && r1.world.builds.size === 4 && r1.world.deployables.size === 2 && r1.listMissions().length === 1,
        { again, bots: r1.agents.bots.size, builds: r1.world.builds.size });
    }

    // G1 - the preparing gate reads actual chest stock and recovers when stock returns.
    {
      const r = mk('mission_gate'), c = human(r, 'Gatekeeper');
      const gres = commands.handleChatCommand(r, c, '/mission', payload());
      const gm = r.getMission(gres.missionId), chest = r.world.deployables.get(gres.blueChestUid);
      const saved = chest.state.items.map((s) => (s && { ...s }));
      for (let i = 0; i < chest.state.items.length; i++) if (chest.state.items[i] && chest.state.items[i].id === 'rifle') chest.state.items[i] = null;
      const realNow = Date.now, base = realNow(); let fake = base; Date.now = () => fake; r.lastTick = fake;
      try { for (let i = 0; i < 20; i++) { fake += 50; r.tick(); } } finally { Date.now = realNow; }
      const g1 = r.getMission(gres.missionId);
      const rifleMissing = g1.readiness && g1.readiness.missing.find((x) => x.itemId === 'rifle');
      const gateOk = gres.ok && g1.status === 'active' && g1.phase === 'preparing' && g1.readiness && g1.readiness.ready === false && rifleMissing && rifleMissing.want === 2 && rifleMissing.have === 0 && rifleMissing.missing === 2 && g1.squad.every((s) => s.inventory.length === 0 && s.tool === '') && sum(chest, 'rifle') === 0 && sum(chest, 'rifle_bullets') === 24 && sum(chest, 'c4') === 2 && r.agents.worker.listTasks().length === 0 && g1.history.length === 1;
      chest.state.items = saved.map((s) => (s && { ...s }));
      Date.now = () => fake; r.lastTick = fake;
      try { for (let i = 0; i < 3; i++) { fake += 50; r.tick(); } } finally { Date.now = realNow; }
      const g2 = r.getMission(gres.missionId);
      check('G1 the real-stock gate blocks a short strike package: after stealing both rifles the campaign stays active/preparing for 20 ticks with readiness rifle missing2, blue bots still empty-handed and no worker tasks; restoring the real rifles lets the next ticks enter equipping',
        gateOk && g2.phase === 'equipping' && g2.readiness && g2.readiness.ready === true && g2.history.some((h) => h.from === 'preparing' && h.to === 'equipping' && h.reason === 'strike_package_ready'),
        { gateOk, g1: { phase: g1.phase, status: g1.status, readiness: g1.readiness, inv: g1.squad.map((s) => s.inventory), history: g1.history }, g2: { phase: g2.phase, readiness: g2.readiness && g2.readiness.ready, history: g2.history.map((h) => h.from + '>' + h.to) } });
    }

    // S2-S5 - drive the actual room tick until the raid resolves.
    const realNow = Date.now, base = realNow(); let fake = base; Date.now = () => fake; r1.lastTick = fake;
    const observed = []; const ev = { armedC4: false, c4Damage1: false, bothChargesSpentUnderFire: false, blueShot: false, redShot: false, returnLootInHand: null, staging: null, travelStart: null, completeTick: null };
    try {
      for (let i = 0; i < 5000; i++) {
        fake += 50; r1.tick();
        const s = r1.getMission(res1.missionId);
        if (!observed.length || observed[observed.length - 1] !== s.phase) observed.push(s.phase);
        if (s.phase === 'staging' && !ev.staging) ev.staging = { blueChest: stored(bc1), leader: invLine(r1.agents.get(blueLeaderId)), breacher: invLine(r1.agents.get(blueBreacherId)) };
        if (s.phase === 'travel' && !ev.travelStart) ev.travelStart = s.squad.map((q) => ({ x: q.x, z: q.z }));
        if (s.phase === 'breach') {
          const wallNow = r1.world.builds.get(res1.wallUid);
          if ([...r1.world.drops.values()].some((d) => d && d.c4Armed && d.c4TargetUid === res1.wallUid)) ev.armedC4 = true;
          if (wallNow && wallNow.c4Damage === 1) ev.c4Damage1 = true;
          if (ev.armedC4 && r1.agents.get(blueBreacherId).inventory.every((q) => !q || q.id !== 'c4')) ev.bothChargesSpentUnderFire = true;
        }
        if (s.phase === 'assault' && r1.tactics) {
          if (r1.tactics.get(blueLeaderId).shots > 0 || r1.tactics.get(blueBreacherId).shots > 0) ev.blueShot = true;
          if (s.objective.defenderIds.some((id) => r1.tactics.get(id) && r1.tactics.get(id).shots > 0)) ev.redShot = true;
        }
        if (s.phase === 'returning' && !ev.returnLootInHand) {
          const looter = r1.agents.get(s.looterId);
          ev.returnLootInHand = { looterId: s.looterId, inv: invLine(looter), redChest: stored(rc1) };
        }
        if (s.phase === 'complete') { ev.completeTick = i; break; }
        if (s.status === 'failed') break;
      }
    } finally { Date.now = realNow; }
    const final = r1.getMission(res1.missionId);
    const finalWallGone = !r1.world.builds.has(res1.wallUid);
    const explosions = c1.sent.filter((m) => m.t === 'c4:explode');
    const seq = final.history.map((h) => h.to).join('>');
    const expectedSeq = 'preparing>equipping>staging>travel>breach>assault>loot>returning>depositing>complete';
    check('S2 normal Room.tick drives the campaign through every phase in order and completes: preparing -> equipping -> staging -> travel -> breach -> assault -> loot -> returning -> depositing -> complete (under 5000 x 50 ms ticks), with no failure',
      final.status === 'complete' && final.phase === 'complete' && final.failureReason === null && seq === expectedSeq && observed.join('>') === 'equipping>staging>travel>breach>assault>loot>returning>depositing>complete' && ev.completeTick !== null && ev.completeTick < 5000 && final.completedAt !== null && r1.agents.jobs.activeReservations().length === 0,
      { status: final.status, phase: final.phase, failure: final.failureReason, detail: final.failureDetail, seq, observed, tick: ev.completeTick, history: final.history });
    const stagingOk = ev.staging && ev.staging.blueChest === '' && ev.staging.leader === 'rifle:1,rifle_bullets:12' && ev.staging.breacher === 'c4:2,rifle:1,rifle_bullets:12';
    const travelMoved = ev.travelStart && ev.travelStart.every((q, i) => Math.hypot(q.x - blueStart[i].x, q.z - blueStart[i].z) > 0.5);
    check('S3 equipping and staging are physical: at the first staging tick the blue chest is empty, leader holds rifle1+rifle_bullets12, breacher holds rifle1+rifle_bullets12+c4 2; both bots moved off their spawn points to stage before travel starts',
      !!stagingOk && !!travelMoved, { staging: ev.staging, travelStart: ev.travelStart, blueStart, travelMoved });
    check('S4 breach uses two real C4 charges: armed drops appear on the wall, the first explosion leaves it standing with c4Damage 1, the second destroys it; breacher spends both charges; 2 c4:explode broadcasts are for the wall (destroyed false then true); wall is gone',
      ev.armedC4 && ev.c4Damage1 && ev.bothChargesSpentUnderFire && explosions.length === 2 && explosions[0].targetUid === res1.wallUid && explosions[0].destroyed === false && explosions[1].targetUid === res1.wallUid && explosions[1].destroyed === true && finalWallGone && final.objective.wallAlive === false && [...r1.world.drops.values()].every((d) => !d.c4Armed),
      { armed: ev.armedC4, dmg1: ev.c4Damage1, spent: ev.bothChargesSpentUnderFire, explosions, wallGone: finalWallGone, drops: [...r1.world.drops.values()].length });
    const blueAlive = final.squad.filter((s) => s.alive).length, redAlive = final.objective.defenders.filter((d) => d.alive).length, redDown = final.objective.defenders.filter((d) => d.eliminated).length, redRespawned = final.objective.defenders.filter((d) => d.respawned).length;
    check('S5 the assault is a real firefight: registered blue and red fighters both fire, real hits occur, both red defenders are eliminated during the assault (real deaths/drops) and have auto-respawned with full health by mission end while the mission still has living blue raiders; tactics stats record shots/hits',
      ev.blueShot && ev.redShot && redDown === 2 && redRespawned === 2 && final.objective.defenders.every((d) => d.eliminated === true && d.alive === true && d.health === 100 && d.respawned === true) && redAlive === 2 && blueAlive >= 1 && r1.tactics.stats.shots > 0 && r1.tactics.stats.hits > 0 && r1.agents.respawnStats.materialized >= 2,
      { blueShot: ev.blueShot, redShot: ev.redShot, defenders: final.objective.defenders, redDown, redRespawned, blueAlive, respawnStats: r1.agents.respawnStats, shots: r1.tactics.stats.shots, hits: r1.tactics.stats.hits });
    check('S6 loot is carried home and deposited: the looter held high_quality_metal5+metal20 at the first returning tick with the red chest already empty; final blue chest is exactly high_quality_metal5+metal20, red chest is empty, and the loot is no longer in any raider inventory',
      ev.returnLootInHand && ev.returnLootInHand.looterId === blueLeaderId && /high_quality_metal:5/.test(ev.returnLootInHand.inv) && /metal:20/.test(ev.returnLootInHand.inv) && ev.returnLootInHand.redChest === '' &&
      stored(bc1) === 'high_quality_metal:5,metal:20' && stored(rc1) === '' && Object.keys(PACKAGE).every((id) => sum(bc1, id) === 0) && final.squad.every((s) => s.inventory.every((q) => q.id !== 'high_quality_metal' && q.id !== 'metal')) && final.objective.lootRemaining.every((l) => l.count === 0),
      { returning: ev.returnLootInHand, blueChest: stored(bc1), redChest: stored(rc1), finalInv: final.squad.map((s) => ({ name: s.name, inv: s.inventory })) });
    const st = commands.handleChatCommand(r1, c1, '/mission status');
    check('S7 /mission status reports the completed campaign (status complete, phase complete, both defenders neutralized with auto-respawn noted, wall destroyed)',
      st.ok === true && st.status === 'complete' && st.phase === 'complete' && /complete/.test(st.message) && /red defenders neutralized 2\/2/.test(st.message) && /2 alive now, auto-respawn included/.test(st.message) && /wall destroyed/.test(st.message), st);

    // F1 - failure path: losing the breacher fails cleanly and stays terminal.
    {
      const r = mk('mission_failure'), c = human(r, 'Unlucky');
      const fres = commands.handleChatCommand(r, c, '/mission', payload());
      const nowReal = Date.now, t0 = nowReal(); let f = t0; Date.now = () => f; r.lastTick = f;
      try { for (let i = 0; i < 1000 && r.getMission(fres.missionId).phase !== 'breach'; i++) { f += 50; r.tick(); } } finally { Date.now = nowReal; }
      const atBreach = r.getMission(fres.missionId).phase === 'breach';
      r.removeBot(fres.blueBots[1]);
      Date.now = () => f; r.lastTick = f;
      try { f += 50; r.tick(); } finally { Date.now = nowReal; }
      const failed = r.getMission(fres.missionId), leaderState = r.tactics.get(fres.blueBots[0]);
      Date.now = () => f; r.lastTick = f;
      try { for (let i = 0; i < 5; i++) { f += 50; r.tick(); } } finally { Date.now = nowReal; }
      const still = r.getMission(fres.missionId);
      check('F1 losing the breacher while the wall is still standing fails the campaign cleanly: active -> failed with reason breacher_lost, the wall remains, the surviving blue fighter receives hold, and later ticks stay terminal/failed',
        atBreach && failed.status === 'failed' && failed.phase === 'failed' && failed.failureReason === 'breacher_lost' && failed.failedAt !== null && failed.objective.wallAlive === true && r.world.builds.has(fres.wallUid) && leaderState && leaderState.order === 'hold' && still.status === 'failed' && still.phase === 'failed' && still.failedAt === failed.failedAt && r.agents.bots.size === 3,
        { atBreach, failed: failed && { status: failed.status, phase: failed.phase, failureReason: failed.failureReason, failureDetail: failed.failureDetail, wallAlive: failed.objective.wallAlive }, leader: leaderState, still: still && { status: still.status, phase: still.phase, failedAt: still.failedAt } });
    }
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  for (const r of rooms) { try { clearInterval(r.timer); } catch (e) {} }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
