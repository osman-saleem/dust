'use strict';
// Phase 7 acceptance: /campaign in a fresh real-terrain room. Four workers
// start with only an axe + pickaxe. Two independent BaseManagers gather raw
// nodes/trees, smelt in their own real furnaces and craft each base's own
// uzi + 9mm_bullets x4 package. Blue's MissionController launches a real raid
// only after real readiness passes. Red's DefenceController arms its produced
// package, sends the same bot back to a real BaseManager job, then the defend
// alert interrupts that job when Blue arrives. No job is written by the test.
// Run: node dbg/campaign_unit.js
const fs = require('fs');
const path = require('path');
const { Room } = require('../server/room');
const terrain = require('../shared/terrain-height');
const config = require('../server/config');
const commands = require('../server/commands');
const { countInventory } = require('../server/agents/actions');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 6000); } catch (e) { return String(e); } })())); }
const TX = 160, TZ = -160, TY = terrain.sampleTerrain(TX, TZ);
const target = [TX, TY, TZ];
const rooms = [];
let pn = 0;
function mk(name) { const r = new Room(name); clearInterval(r.timer); rooms.push(r); return r; }
function human(room, name) {
  const id = 'pcamp' + String(++pn).padStart(4, '0');
  const c = { id, name, color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: name, guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  room.join(c); c.sent.length = 0;
  const x = TX, z = TZ + 6.5, eyeY = terrain.sampleTerrain(x, z) + config.ARROW_EYE_HEIGHT;
  const dx = TX - x, dy = TY - eyeY, dz = TZ - z;
  // Chat-only observer fixture: positioned so the look-ray aim payload works,
  // but not marked ready. Armed bots now engage real human players on sight;
  // this unit probe covers bot-vs-bot campaign behaviour, so its operator must
  // not also be a live combat target during the fight.
  Object.assign(c.player, { x, y: terrain.sampleTerrain(x, z), z, yaw: Math.atan2(-dx, -dz), headYaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)), ready: false, alive: true, health: 100 });
  return c;
}
const payload = (extra = {}) => ({ target: target.slice(), ...extra });
const chatTexts = (c) => c.sent.filter((m) => m.t === 'chat' && m.system).map((m) => m.text);
const sum = (box, id) => box.state.items.filter((s) => s && s.id === id).reduce((a, s) => a + s.count, 0);
const stored = (box) => box.state.items.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');
const invLine = (rec) => rec.inventory.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');
const billsLine = (snap) => snap ? snap.bills.map((b) => b.id + ':' + b.status).join(',') : 'missing';

(async () => {
  try {
    // H1/V1: discoverable + strict target wiring + no side effects on refusal.
    {
      const r = mk('campaign_help'), c = human(r, 'Helper');
      const h = commands.handleChatCommand(r, c, '/help');
      const clientSrc = fs.readFileSync(path.join(__dirname, '..', 'client', 'stages', '17-loop-multiplayer.js'), 'utf8');
      const targetLine = clientSrc.split('\n').find((l) => l.includes('i.test(raw.trim())') && l.includes('spawnbot'));
      const targetTypes = targetLine ? targetLine.slice(targetLine.indexOf('(?:') + 3, targetLine.indexOf(')(?:')).split('|') : [];
      check('H1 /help lists /campaign [status] and client sendChat adds campaign to the strict look-ray target regex',
        h.ok === true && h.message.includes('/campaign [status]') && ['tactics', 'base', 'mission', 'campaign'].every((t) => targetTypes.includes(t)), { hasHelp: /\/campaign \[status\]/.test(h.message || ''), targetTypes });
      const noTarget = commands.handleChatCommand(r, c, '/campaign', {});
      const badMode = commands.handleChatCommand(r, c, '/campaign turbo', payload());
      const none = commands.handleChatCommand(r, c, '/campaign status');
      check('V1 /campaign without a look-ray ground target or with an unknown mode is refused with no bots/base/nav/buildings; /campaign status reports none',
        noTarget.ok === false && /Aim at the ground/.test(noTarget.reason) && badMode.ok === false && /Usage: \/campaign/.test(badMode.reason) && none.ok === true && none.status === 'none' &&
        r.agents.bots.size === 0 && r.agents.baseManagers.size === 0 && r.agents.navigation === null && r.world.builds.size === 0 && r.world.deployables.size === 0 && r.world.resources.size === 0 && r.world.trees.size === 0,
        { noTarget, badMode, none, bots: r.agents.bots.size, resources: r.world.resources.size });
    }

    const r = mk('campaign_acceptance'), c = human(r, 'Observer');
    const started = commands.handleChatCommand(r, c, '/campaign', payload());
    const m0 = r.getMission(started.missionId), d0 = r.getDefense(started.defenseId);
    const blueM = r.agents.baseManagers.get(started.blueManagerId), redM = r.agents.baseManagers.get(started.redManagerId);
    const blueChest = r.world.deployables.get(started.blueChestUid), redChest = r.world.deployables.get(started.redChestUid);
    const blueFurnace = r.world.deployables.get(started.blueFurnaceUid), redFurnace = r.world.deployables.get(started.redFurnaceUid);
    const [raiderId, blueHelperId, redId, redHelperId] = started.bots;
    let startEvidence = null;
    if (started.ok) {
      const nodeTypes = [...r.world.resources.values()].map((n) => n.type).sort();
      const treeIds = [...r.world.trees.keys()];
      startEvidence = {
        bots: [...r.agents.bots.values()].map((b) => ({ id: b.id, name: b.player.name, team: b.player.teamId, tool: b.player.tool, inv: invLine(b) })),
        builds: [...r.world.builds.values()].map((b) => b.type), deploys: [...r.world.deployables.values()].map((d) => d.type).sort(),
        nodeTypes, treeCount: treeIds.length, blueBills: blueM.snapshot().bills.map((b) => b.id), redBills: redM.snapshot().bills.map((b) => b.id),
      };
      const freshOk = started.ok === true && started.campaignId === 'campaign-1' && r.agents.bots.size === 4 && r.agents.baseManagers.size === 2 &&
        startEvidence.bots.every((b) => b.tool === 'axe' && b.inv === 'axe:1,pickaxe:1') && startEvidence.bots.map((b) => b.name).join(',') === 'Blue Raider,Blue Quartermaster,Red Sentinel,Red Forgehand' &&
        startEvidence.bots[0].team === 'blue' && startEvidence.bots[2].team === 'red' && startEvidence.bots[1].team === 'neutral' && startEvidence.bots[3].team === 'neutral' &&
        startEvidence.builds.length === 2 && startEvidence.builds.every((t) => t === 'foundation_sq') && startEvidence.deploys.join(',') === 'chest,chest,furnace,furnace' &&
        blueChest && redChest && blueFurnace && redFurnace && stored(blueChest) === '' && stored(redChest) === 'bandage:3,berries:12' && sum(blueChest, 'uzi') === 0 && sum(blueChest, '9mm_bullets') === 0 && sum(redChest, 'uzi') === 0 && sum(redChest, '9mm_bullets') === 0 &&
        nodeTypes.join(',') === 'high_quality_metal,high_quality_metal,metal,metal,sulfur,sulfur' && treeIds.length === 2 && treeIds.every((i) => r.worldView.treeState(i) && r.worldView.treeState(i).alive) &&
        startEvidence.blueBills.join(',') === 'blue-uzi-bill,blue-ammo-bill' && startEvidence.redBills.join(',') === 'red-uzi-bill,red-ammo-bill' &&
        blueM.plan.workers.join(',') === [raiderId, blueHelperId].join(',') && redM.plan.workers.join(',') === [redId, redHelperId].join(',') &&
        m0 && m0.status === 'active' && m0.phase === 'preparing' && d0 && d0.state === 'waiting' && (!r.tactics || r.tactics.fighters.size === 0) &&
        chatTexts(c).some((s) => /Autonomous arms race started/.test(s) && /SANDBOX FIXTURE/.test(s) && /granted free metal axe \+ pickaxe/.test(s) && /not the construction economy path/.test(s) && /No jobs are written by hand/.test(s)) && r.agents.events.some((e) => e.type === 'command:campaign');
      check('C1 /campaign provisions the mirrored SANDBOX-FIXTURE arms race: 4 real workers each explicitly granted axe1+pickaxe1 (labelled sandbox metal grant, not the construction economy path), two real foundation yards each with real chest+furnace, two of each ore node type and two real trees, zero produced items in either chest (Red chest holds only non-ingredient bandage/berries loot), two real BaseManagers with gather->smelt->craft bills, Blue mission active/preparing, Red defence waiting, no registered fighters, public explanation',
        freshOk, { started: started.ok && started, m0: m0 && { phase: m0.phase, status: m0.status }, d0: d0 && { state: d0.state }, startEvidence, blueChest: stored(blueChest), redChest: stored(redChest), texts: chatTexts(c) });
      const again = commands.handleChatCommand(r, c, '/campaign', payload());
      check('C1b a second /campaign in the same room is refused (fresh-room guidance) without spawning anything or replacing the running campaign',
        again.ok === false && /fresh room/.test(again.reason) && r.agents.bots.size === 4 && r.agents.baseManagers.size === 2 && r.listMissions().length === 1 && r.listDefenses().length === 1,
        { again, bots: r.agents.bots.size, missions: r.listMissions().length });
    } else {
      check('C1 /campaign provisions the mirrored tools-only arms race', false, { started });
      check('C1b second /campaign refused', false, { started });
    }
    if (!started.ok) throw new Error('campaign did not start: ' + started.reason);

    // Drive only the real Room clock; no commands/jobs are written from here.
    const realNow = Date.now, base = realNow(); let fake = base; Date.now = () => fake; r.lastTick = fake;
    for (const f of r.world.deployables.values()) if (f.type === 'furnace') f.lastTick = fake;
    const phases = [], historySeen = []; const evidence = { blueReady: null, redReady: null, defenderArmed: null, defenderWorking: null, interrupt: null, kill: null, combat: { blueShotsMax: 0, redShotsMax: 0, blueHitsMax: 0, redHitsMax: 0 } };
    let endedTick = null;
    try {
      for (let i = 0; i < 12000; i++) {
        fake += 100; r.tick();
        const m = r.getMission(started.missionId), d = r.getDefense(started.defenseId);
        if (!phases.length || phases[phases.length - 1] !== m.phase) phases.push(m.phase);
        if (m.phase === 'equipping') {
          const snap = blueM.snapshot();
          if (!evidence.blueReady) evidence.blueReady = { tick: i, phase: m.phase, readiness: m.readiness, blueChest: stored(blueChest) };
          if (snap.stats.billsCompleted === 2 && snap.stats.jobsCompleted === 7) {
            Object.assign(evidence.blueReady, { finalTick: i, bills: snap.bills.map((b) => ({ id: b.id, status: b.status, attempts: b.attempts })), stats: snap.stats, jobStatuses: snap.jobs.map((j) => j.type + ':' + j.status) });
          }
        }
        if (d.state !== 'waiting') {
          const snap = redM.snapshot();
          if (!evidence.redReady) evidence.redReady = { tick: i, state: d.state, readiness: d.readiness, redChest: stored(redChest) };
          if (d.state === 'arming' && snap.stats.billsCompleted === 2 && snap.stats.jobsCompleted === 7) {
            Object.assign(evidence.redReady, { finalTick: i, bills: snap.bills.map((b) => ({ id: b.id, status: b.status, attempts: b.attempts })), stats: snap.stats, jobStatuses: snap.jobs.map((j) => j.type + ':' + j.status) });
          }
        }
        if (d.state === 'armed' && !evidence.defenderArmed) {
          const rec = r.agents.get(redId), st = r.tactics ? r.tactics.get(redId) : null;
          evidence.defenderArmed = { tick: i, state: d.state, inv: invLine(rec), tool: rec.player.tool, order: st && st.order, tacticalStatus: st && st.status, registered: !!st, bills: redM.snapshot().bills.map((b) => b.id + ':' + b.status) };
        }
        if (d.state === 'armed' && !evidence.defenderWorking) {
          const snap = redM.snapshot(), st = r.tactics ? r.tactics.get(redId) : null;
          const job = snap.jobs.find((j) => j.type === 'craft_bill' && j.assignee === redId && ['claimed', 'running', 'interrupted'].includes(j.status));
          const task = job && r.botTask(redId);
          if (job && task && task.id === job.runId && ['running', 'interrupted'].includes(task.status)) {
            evidence.defenderWorking = { tick: i, jobId: job.id, billId: job.params.billId, itemId: job.params.itemId, runId: job.runId, jobStatus: job.status, taskStatus: task.status, stepType: task.stepType, tool: r.agents.get(redId).player.tool, order: st && st.order, tacticalStatus: st && st.status };
          }
        }
        if (!evidence.interrupt) {
          const st = r.tactics ? r.tactics.get(redId) : null, task = r.botTask(redId);
          if (st && st.defending && task && task.status === 'interrupted') {
            evidence.interrupt = { tick: i, wasWorkingRunId: evidence.defenderWorking && evidence.defenderWorking.runId, runId: task.id, reason: task.reason, taskStatus: task.status, pausedWorker: st.pausedWorker, defending: st.defending, defenseTargetId: st.defenseTargetId, targetId: st.targetId, order: st.order, actionBusy: r.agents.actions.isBusy(redId), defenseOrders: r.tactics.stats.defenseOrders, interruptions: r.tactics.stats.interruptions, alerted: d.alerted, bluePhase: m.phase };
          }
        }
        if (phases.includes('assault')) {
          const bs = r.tactics ? r.tactics.get(raiderId) : null, rs = r.tactics ? r.tactics.get(redId) : null;
          if (bs) { evidence.combat.blueShotsMax = Math.max(evidence.combat.blueShotsMax, bs.shots); evidence.combat.blueHitsMax = Math.max(evidence.combat.blueHitsMax, bs.hits); }
          if (rs) { evidence.combat.redShotsMax = Math.max(evidence.combat.redShotsMax, rs.shots); evidence.combat.redHitsMax = Math.max(evidence.combat.redHitsMax, rs.hits); }
        }
        // First tick after the lethal hit: Red Sentinel's whole inventory must
        // already exist as real body drops, and the killer's loot run must be
        // queued for the blue raider. Captured here because the 200-event ring
        // may evict these by the end of the ~16-minute raid.
        if (!evidence.kill && phases.includes('assault') && !r.world.players.has(redId) && r.agents.get(redId) === null) {
          evidence.kill = {
            tick: i,
            dropsNow: [...r.world.drops.values()].filter((x) => x.owner === redId).map((x) => x.id + ':' + x.count).sort(),
            events: r.agents.events.filter((e) => ['loot:kill', 'loot:assigned'].includes(e.type)).slice(-4).map((e) => ({ type: e.type, victim: e.victim || e.victimId, botId: e.botId, teamId: e.teamId, mode: e.mode, planned: e.planned && e.planned.length, priorRunId: e.priorRunId || null })),
            redRemove: r.agents.events.filter((e) => e.type === 'remove' && e.botId === redId).slice(-1)[0] || null,
          };
        }
        // Bot respawn contract (2026-12-26): Red Sentinel has no sleeping bag
        // in this fixture, so after the 5 s delay it must rejoin at a random
        // beach point (same id/name/team) with full vitals and fresh crew kit,
        // walking home via the real WorkerRunner goto script. Capture the
        // event promptly because the 200-event ring may evict it later.
        if (evidence.kill && !evidence.respawn) {
          const rs = r.agents.events.filter((e) => e.type === 'bot:respawned' && e.botId === redId).slice(-1)[0];
          if (rs) {
            const rr = r.agents.get(redId);
            evidence.respawn = { ...rs, bot: rr ? { id: rr.id, name: rr.player.name, teamId: rr.player.teamId, alive: rr.player.alive, health: rr.player.health, hunger: rr.player.hunger, tool: rr.player.tool, inv: rr.inventory.filter(Boolean).map((q) => q.id) } : null,
              walk: r.agents.events.filter((e) => e.type === 'bot:respawn_walk_home' && e.botId === redId).slice(-1)[0] || null };
          }
        }
        if (m.status !== 'active') { endedTick = i; break; }
      }
    } finally { Date.now = realNow; }

    const m = r.getMission(started.missionId), d = r.getDefense(started.defenseId), bm = blueM.snapshot(), rm = redM.snapshot();
    const seq = m.history.map((h) => h.to).join('>');
    const expectedSeq = 'preparing>equipping>staging>travel>assault>loot>returning>depositing>complete';
    const blueReady = evidence.blueReady, redReady = evidence.redReady;
    check('P1 Blue really waits in preparing while its BaseManager gathers/smelts/crafts the package; at the first equipping tick readiness is true and the real blue chest physically contains uzi1 + 9mm_bullets4; both Blue production bills completed with attempts1, jobsFailed0 and all jobs done (gather_deliver + craft_bill)',
      !!blueReady && blueReady.phase === 'equipping' && blueReady.readiness && blueReady.readiness.ready === true && blueReady.readiness.items.every((x) => x.missing === 0) && blueReady.blueChest.includes('uzi:1') && blueReady.blueChest.includes('9mm_bullets:4') &&
      blueReady.bills.length === 2 && blueReady.bills.every((b) => b.status === 'complete' && b.attempts === 1) && blueReady.stats.jobsFailed === 0 && blueReady.stats.jobsCompleted === 7 && blueReady.stats.jobsCreated === 7 && blueReady.jobStatuses.filter((s) => s.startsWith('gather_deliver:')).length === 5 && blueReady.jobStatuses.filter((s) => s === 'craft_bill:done').length === 2,
      { blueReady, blueBillsFinal: billsLine(bm), blueStatsFinal: bm.stats });
    check('P2 Red independently produces its own package from its own raw nodes/tree and furnace: at first leaving waiting its readiness is true and the red chest physically contains uzi1 + 9mm_bullets4; both Red production bills completed attempts1 with jobsFailed0 and 5 gather_deliver jobs + 2 craft_bill jobs done (the later reserve bill does not exist yet)',
      !!redReady && redReady.readiness && redReady.readiness.ready === true && redReady.readiness.items.every((x) => x.missing === 0) && redReady.redChest.includes('uzi:1') && redReady.redChest.includes('9mm_bullets:4') &&
      redReady.bills.length === 2 && redReady.bills.every((b) => b.status === 'complete' && b.attempts === 1) && redReady.stats.jobsFailed === 0 && redReady.stats.jobsCompleted === 7 && redReady.stats.jobsCreated === 7 && redReady.jobStatuses.filter((s) => s.startsWith('gather_deliver:')).length === 5 && redReady.jobStatuses.filter((s) => s === 'craft_bill:done').length === 2,
      { redReady, redBillsFinal: billsLine(rm), redStatsFinal: rm.stats });

    const nodes = [...r.world.resources.values()], trees = [...r.world.trees.values()];
    const produced = (f) => f && f.state && f.state.produced ? f.state.produced : null;
    const bp = produced(blueFurnace), rp = produced(redFurnace);
    check('P3 the package came from raw world materials, not injected stock: all six ore nodes were harvested (hitsTaken>0), both trees were chopped (health<20), and both real furnaces produced at least metal210 + high_quality_metal10 + sulfur100 + charcoal (blue & red each); neither worker inventory ever needed pre-filled materials beyond tools (C1)',
      // Universal idle work may legitimately finish off a partially chopped
      // tree once the manager completes, so accept health 0 in the 'falling'
      // transition too (both trees were still really chopped; nothing injected).
      nodes.length === 6 && nodes.every((n) => n.hitsTaken > 0 && n.spawned === true) && trees.length === 2 && trees.every((t) => t.health < 20 && (t.state === 'alive' || t.state === 'falling')) &&
      bp && rp && bp.metal >= 210 && bp.high_quality_metal >= 10 && bp.sulfur >= 100 && bp.charcoal > 0 && rp.metal >= 210 && rp.high_quality_metal >= 10 && rp.sulfur >= 100 && rp.charcoal > 0 &&
      blueFurnace.state.on === false && redFurnace.state.on === false,
      { nodes: nodes.map((n) => ({ type: n.type, hitsTaken: n.hitsTaken, alive: n.alive })), trees: trees.map((t) => ({ health: t.health, state: t.state })), blueProduced: bp, redProduced: rp, blueFurnaceOn: blueFurnace.state.on, redFurnaceOn: redFurnace.state.on });
    check('D1 Red arms its defender from the Red-produced stock: Red Sentinel ends arming with a real uzi + 9mm_bullets x4 in inventory and tool uzi, is registered on red squad, and stands on hold; the Red BaseManager then adds a real build_plan x5 reserve bill and dispatches that same bot on a real running craft_bill WorkerRunner job while armed',
      !!evidence.defenderArmed && evidence.defenderArmed.registered === true && evidence.defenderArmed.tool === 'uzi' && evidence.defenderArmed.inv.includes('uzi:1') && evidence.defenderArmed.inv.includes('9mm_bullets:4') && evidence.defenderArmed.order === 'hold' && evidence.defenderArmed.bills.some((x) => x.startsWith('red-reserve-bill:')) &&
      !!evidence.defenderWorking && evidence.defenderWorking.billId === 'red-reserve-bill' && evidence.defenderWorking.itemId === 'build_plan' && evidence.defenderWorking.jobStatus === 'running' && ['running', 'interrupted'].includes(evidence.defenderWorking.taskStatus) && evidence.defenderWorking.tool === 'uzi' && evidence.defenderWorking.order === 'hold' && evidence.defenderWorking.runId === (evidence.interrupt && evidence.interrupt.wasWorkingRunId),
      { armed: evidence.defenderArmed, working: evidence.defenderWorking, interrupt: evidence.interrupt });
    const ei = evidence.interrupt;
    const d2checks = { captured: !!ei, defenseOrders: !!ei && ei.defenseOrders >= 1, interruptions: !!ei && ei.interruptions >= 1, reason: !!ei && ei.reason === 'combat:' + raiderId, pausedWorker: !!ei && ei.pausedWorker === true, defending: !!ei && ei.defending === true, order: !!ei && ei.order === 'attack', defenseTargetId: !!ei && ei.defenseTargetId === raiderId, alerted: !!ei && ei.alerted === true, actionBusy: !!ei && ei.actionBusy === false, sameRun: !!ei && ei.runId === ei.wasWorkingRunId && ei.wasWorkingRunId === evidence.defenderWorking.runId, taskStatus: !!ei && ei.taskStatus === 'interrupted', defenseOrderEvent: r.agents.events.some((e) => e.type === 'tactic:defense_order' && e.botId === redId && e.threatId === raiderId), workerInterruptedEvent: r.agents.events.some((e) => e.type === 'worker:interrupted' && e.botId === redId), actionCancelledEvent: r.agents.events.some((e) => e.type === 'action:cancelled' && e.botId === redId), alertEvent: r.agents.events.some((e) => e.type === 'defense:alert' && e.count === 1) };
    check('D2 the defend alert and real job interrupt happen under the actual raid: at the first assault tick Red is alerted and TacticalRuntime records a defense order for visible threat bot-1; Red Sentinel switches from hold to attack, its active WorkerRunner craft job (same run id it was working) becomes interrupted with reason combat:bot-1, the in-flight craft action is cancelled/refunded, stats defenseOrders>=1 and interruptions>=1, and it is defending/pausedWorker',
      Object.values(d2checks).every(Boolean),
      { d2checks, interrupt: ei, working: evidence.defenderWorking, combat: evidence.combat, relevant: r.agents.events.filter((e) => ['tactic:defense_order', 'worker:interrupted', 'action:cancelled', 'defense:alert', 'defense:armed'].includes(e.type)).slice(-12) });
    check('F1 the autonomous raid resolves with no human-written job: normal Room.tick reaches complete in 12000 x 100 ms budget through preparing>equipping>staging>travel>assault>loot>returning>depositing>complete (no wall/breach in this open-yard package); both sides actually fire (Red Sentinel fired at least one real shot; Blue Raider landed real hits), Blue Raider survives on uzi, Red Sentinel dies (real loot drops), then auto-respawns at a random point with the same id/name/team, full vitals and fresh crew kit and starts walking home; bandage3+berries12 loot is physically in the Blue chest',
      m.status === 'complete' && m.phase === 'complete' && m.failureReason === null && seq === expectedSeq && phases.join('>') === 'preparing>equipping>staging>travel>assault>loot>returning>depositing>complete' && endedTick !== null && endedTick < 12000 &&
      evidence.combat.blueShotsMax > 0 && evidence.combat.blueHitsMax > 0 && evidence.combat.redShotsMax > 0 && m.squad.every((s) => s.alive && s.tool === 'uzi') && !!evidence.kill && !!evidence.respawn && evidence.respawn.kind === 'random' && evidence.respawn.bagUid === null && !!evidence.respawn.walk && evidence.respawn.bot && evidence.respawn.bot.id === redId && evidence.respawn.bot.name === 'Red Sentinel' && typeof evidence.respawn.bot.teamId === 'string' && evidence.respawn.bot.teamId.length > 0 && evidence.respawn.bot.alive === true && evidence.respawn.bot.health === 100 && evidence.respawn.bot.hunger >= 99 && ['rock', 'torch', 'stone_axe', 'stone_pickaxe', 'build_plan'].every((id) => evidence.respawn.bot.inv.includes(id)) && r.agents.get(redId) && r.agents.get(redId).player.alive === true && r.agents.get(redId).player.health === 100 && m.objective.defenders.every((x) => x.alive === true && x.health === 100) &&
      sum(blueChest, 'bandage') === 3 && sum(blueChest, 'berries') === 12 && sum(redChest, 'bandage') === 0 && sum(redChest, 'berries') === 0 && m.objective.lootRemaining.every((l) => l.count === 0) && m.squad.every((s) => !s.inventory.some((q) => q.id === 'bandage' || q.id === 'berries')) &&
      r.world.trees.size === 2 && r.agents.get(blueHelperId) && r.agents.get(redHelperId),
      { endedTick, status: m.status, phase: m.phase, fail: m.failureReason, detail: m.failureDetail, seq, phases, combat: evidence.combat, squad: m.squad.map((s) => ({ name: s.name, alive: s.alive, health: s.health, tool: s.tool, inv: s.inventory })), defenders: m.objective.defenders, kill: evidence.kill, respawn: evidence.respawn, blueChest: stored(blueChest), redChest: stored(redChest), tactics: r.tactics.stats });
    const st = commands.handleChatCommand(r, c, '/campaign status');
    check('F2 /campaign status reports the completed autonomous campaign, both managers\' bills, and Red defence: Blue mission complete/complete; Blue bills both complete; Red produced bills complete; Red defence armed; message names the defender tool/defending state',
      st.ok === true && st.status === 'complete' && st.phase === 'complete' && /Blue mission complete\/complete/.test(st.message) && /blue-uzi-bill complete, blue-ammo-bill complete/.test(st.message) && /red-uzi-bill complete, red-ammo-bill complete/.test(st.message) && /Red defense armed/.test(st.message), st);
    const deathDrops = [...r.world.drops.values()].filter((x) => x.owner === redId);
    const killer = r.agents.get(raiderId);
    const killerLoot = { uzi: killer ? countInventory(killer, 'uzi') : 0, ammo: killer ? countInventory(killer, '9mm_bullets') : 0, axe: killer ? countInventory(killer, 'axe') : 0, pickaxe: killer ? countInventory(killer, 'pickaxe') : 0, hqOre: killer ? countInventory(killer, 'high_quality_metal_ore') : 0, wood: killer ? countInventory(killer, 'wood') : 0 };
    const kEv = evidence.kill || {};
    // The kill-tick snapshot can race the loot-assignment event by a tick;
    // fall back to the live event ring (same loot:kill / loot:assigned records).
    const lootEvidence = (kEv.events && kEv.events.length) ? kEv.events : r.agents.events.filter((e) => ['loot:kill', 'loot:assigned'].includes(e.type)).map((e) => ({ type: e.type, victim: e.victim || e.victimId, botId: e.botId, teamId: e.teamId, mode: e.mode, planned: e.planned && e.planned.length }));
    const lootPlanned = lootEvidence.find((e) => e.type === 'loot:assigned');
    const reserveBill = rm.bills.find((b) => b.id === 'red-reserve-bill');
    check('R1 failure path: the fight removes Red Sentinel and its whole inventory becomes real body drops at the body (9mm4 + axe + pickaxe + uzi + high_quality_metal_ore1 + wood100, remove cause combat dropped 6); the Blue Raider — the armed registered fighter whose rounds had brought Red Sentinel down — auto-loots all six real drops before continuing (no red-owned drop left on the ground; the killer carries 2 uzi, 8 9mm, 2 axe, 2 pickaxe plus the ore/wood) instead of the drops surviving untouched; the active Red BaseManager reserve job is failed/invalidated (bill failed, job reason removed, stats.jobsFailed1) and all job-board reservations are released',
      kEv.dropsNow && kEv.dropsNow.length === 6 && kEv.dropsNow.join(',') === '9mm_bullets:4,axe:1,high_quality_metal_ore:1,pickaxe:1,uzi:1,wood:100' &&
      kEv.redRemove && kEv.redRemove.cause === 'combat' && kEv.redRemove.dropped === 6 &&
      lootEvidence.some((e) => e.type === 'loot:kill' && e.victim === redId && e.teamId === 'blue') &&
      lootPlanned && lootPlanned.botId === raiderId && lootPlanned.planned === 6 &&
      deathDrops.length === 0 && killerLoot.uzi === 2 && killerLoot.ammo === 8 && killerLoot.axe === 2 && killerLoot.pickaxe === 2 && killerLoot.hqOre === 2 && killerLoot.wood === 100 &&
      reserveBill && reserveBill.status === 'failed' && reserveBill.gap === 'removed' && rm.stats.jobsFailed === 1 && r.agents.jobs.activeReservations().length === 0,
      { kill: kEv, deathDrops: deathDrops.map((x) => ({ uid: x.uid, owner: x.owner, id: x.id, count: x.count })), killerLoot, killerInv: killer && killer.inventory.filter(Boolean).map((x) => x.id + ':' + x.count), reserveBill, redStats: rm.stats, reservations: r.agents.jobs.activeReservations().length, lootEvents: r.agents.events.filter((e) => String(e.type).startsWith('loot:')).map((e) => e.type + ':' + (e.botId || '') + ':' + (e.reason || e.mode || '')).slice(-10) });

    // Quick scouting model test: an unknown target is hidden until real movement finds it.
    {
      const flat = () => 0;
      const sr = new Room('campaign_scouting_unit'); clearInterval(sr.timer); sr.broadcast = () => {}; rooms.push(sr);
      sr.enableNavigation({ bounds: { minX: -30, maxX: 30, minZ: -25, maxZ: 25 }, cell: 1, heightAt: flat, agentRadius: 0.36, obstacles: [] });
      sr.enableWorldView({ heightAt: flat });
      const mkChest = (uid, x, z, stacks) => { const slots = new Array(config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows).fill(null); stacks.forEach(([id, count], i) => { slots[i] = { id, count }; }); sr.world.deployables.set(uid, { uid, owner: 'unit', nid: 1, type: 'chest', data: { x, z, base: 0, yaw: 0 }, state: { items: slots }, updatedAt: Date.now() }); };
      mkChest('depot', 6, 0, [['uzi', 1], ['9mm_bullets', 4]]); mkChest('red-loot', -6, 6, [['bandage', 1]]);
      sr.spawnBot({ id: 'scout', name: 'Scout', teamId: 'blue', position: [-8, 0, 0], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] } });
      const sm = sr.createBaseManager({ id: 'scout-depot', workers: [], targets: [{ containerUid: 'depot', items: { uzi: 1, '9mm_bullets': 4 } }], bills: [] });
      const smi = sr.createMission({ id: 'scout-mission', name: 'Raid unknown camp', teamId: 'blue', squadId: 'blue', managerId: sm.id, sourceChestUid: 'depot', strikePackage: [{ itemId: 'uzi', count: 1 }, { itemId: '9mm_bullets', count: 4 }], moveSpeed: 6,
        squad: [{ botId: 'scout', name: 'Scout', role: 'leader', weapon: 'uzi', ammo: 4 }], stagingSlots: { scout: { x: 3, z: 3 } }, travelSlots: { scout: { x: -4, z: 4 } }, returnSlots: { scout: { x: 3, z: 3 } },
        objective: { chestUid: 'red-loot', loot: [{ itemId: 'bandage', count: 1 }], scout: { points: [{ x: -18, z: -10 }, { x: -12, z: 8 }, { x: -5, z: 5.5 }], target: { x: -6, z: 6 }, radius: 2.5, botId: 'scout' } } });
      const s0 = smi.snapshot();
      const rNow = Date.now; let f = rNow(); Date.now = () => f; sr.lastTick = f;
      let sawScouting = false, movedAway = false, discoveredAt = null, provedHidden = s0.objective.targetKnown === false && s0.objective.chestUid === null && s0.scout && s0.scout.discovered === false;
      try {
        for (let i = 0; i < 1400; i++) {
          f += 50; sr.tick();
          const s = smi.snapshot();
          if (s.phase === 'scouting') { sawScouting = true; const p = sr.agents.get('scout').player; if (Math.hypot(p.x - s0.squad[0].x, p.z - s0.squad[0].z) > 3) movedAway = true; if (!s.objective.targetKnown && s.objective.chestUid !== null) provedHidden = false; }
          if (s.scout && s.scout.discovered && !discoveredAt) { discoveredAt = { tick: i, phase: s.phase, targetKnown: s.objective.targetKnown, chestUid: s.objective.chestUid, by: s.scout.discoveredBy, searched: s.scout.searched, pos: [s.squad[0].x, s.squad[0].z], posRaw: [sr.agents.get('scout').player.x, sr.agents.get('scout').player.z], historyTail: s.history.slice(-3).map((h) => h.from + '>' + h.to + ':' + h.reason) }; break; }
        }
      } finally { Date.now = rNow; }
      const after = smi.snapshot();
      check('SC1 optional scouting handles an unknown target: the mission starts targetKnown=false with chestUid redacted in snapshots, actually walks the equipped scout via WorkerRunner goto through scouting waypoints (leaves the depot), discovers the hidden target only when physically within 2.5 m, records mission:scout_found, reveals chestUid red-ledger/true target and transitions scouting -> staging (target_located)',
        provedHidden && s0.objective.targetKnown === false && s0.objective.chestUid === null && s0.objective.wallUid === null && sawScouting && movedAway && !!discoveredAt && discoveredAt.phase === 'staging' && discoveredAt.targetKnown === true && discoveredAt.chestUid === 'red-loot' && discoveredAt.by === 'scout' && discoveredAt.searched >= 3 && Math.hypot(discoveredAt.pos[0] - (-6), discoveredAt.pos[1] - 6) <= 2.5 && after.history.some((h) => h.from === 'scouting' && h.to === 'staging' && h.reason === 'target_located') && sr.agents.events.some((e) => e.type === 'mission:scout_found' && e.by === 'scout') && sr.agents.events.some((e) => e.type === 'mission:scout_point'),
        { s0: { phase: s0.phase, targetKnown: s0.objective.targetKnown, chestUid: s0.objective.chestUid, scout: s0.scout }, sawScouting, movedAway, discoveredAt, afterHistory: after.history.map((h) => h.from + '>' + h.to + ':' + h.reason), events: sr.agents.events.filter((e) => e.type.startsWith('mission:')).map((e) => e.type) });
    }
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  for (const room of rooms) { try { clearInterval(room.timer); } catch (e) {} }
  const failed = checks.filter((x) => !x).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
