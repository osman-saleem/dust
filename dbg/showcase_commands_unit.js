'use strict';
// In-game showcase chat commands for the Phase 5/6 bot systems:
//   /tactics [rifle|bow|patrol]  -> real tactical runtime, squads and nav
//   /base [quick|raid]           -> real yard (foundation/chest/furnace),
//                                    worker bots and BaseManager bills
// Uses the real terrain and the same look-ray ground target payload as
// /spawnbot & /work. Run: node dbg/showcase_commands_unit.js
const { Room } = require('../server/room');
const terrain = require('../shared/terrain-height');
const config = require('../server/config');
const commands = require('../server/commands');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(e); } })())); }
const TX = 160, TZ = -160, TY = terrain.sampleTerrain(TX, TZ);
const target = [TX, TY, TZ];
const rooms = [];
let pn = 0;
function mk(name) { const r = new Room(name); clearInterval(r.timer); rooms.push(r); return r; }
function human(room, name) {
  const id = 'pshow' + String(++pn).padStart(4, '0');
  const c = { id, name, color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: name, guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  room.join(c); c.sent.length = 0;
  const x = TX, z = TZ + 6.5, eyeY = terrain.sampleTerrain(x, z) + config.ARROW_EYE_HEIGHT;
  const dx = TX - x, dy = TY - eyeY, dz = TZ - z;
  // Chat-only observer fixture: positioned so the look-ray aim payload works,
  // but not marked ready. Armed bots now engage real human players on sight;
  // these showcase probes cover bot-vs-bot behaviour, so the operator must not
  // also be a live combat target during the demos.
  Object.assign(c.player, { x, y: terrain.sampleTerrain(x, z), z, yaw: Math.atan2(-dx, -dz), headYaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)), ready: false, alive: true, health: 100 });
  return c;
}
function payload(extra = {}) { return { target: target.slice(), ...extra }; }
const chatTexts = (c) => c.sent.filter((m) => m.t === 'chat' && m.system).map((m) => m.text);
const sum = (box, id) => box.state.items.filter((s) => s && s.id === id).reduce((a, s) => a + s.count, 0);
const stored = (box) => box.state.items.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');

(async () => {
  try {
    // H1 — /help lists the new showcase commands
    {
      const r = mk('showcase_help'), c = human(r, 'Helper');
      const h = commands.handleChatCommand(r, c, '/help');
      check('H1 /help lists both new showcase commands with their modes: /tactics [rifle|bow|patrol] and /base [quick|raid]',
        h.ok === true && h.message.includes('/tactics [rifle|bow|patrol]') && h.message.includes('/base [quick|raid]') && h.message.includes('/squad'), { help: h.message });
    }
    // T1/T2 — validation before any side effect
    {
      const r = mk('showcase_tactics_invalid'), c = human(r, 'Aimless');
      const noTarget = commands.handleChatCommand(r, c, '/tactics', {});
      const noTargetBase = commands.handleChatCommand(r, c, '/base', {});
      const badMode = commands.handleChatCommand(r, c, '/tactics tanks', payload());
      const badBase = commands.handleChatCommand(r, c, '/base orb', payload());
      check('T1 /tactics and /base without a look-ray ground target give private guidance and create nothing (no tactics runtime, no bots, no nav, no buildings); unknown modes are rejected with usage',
        noTarget.ok === false && /Aim at the ground/.test(noTarget.reason) && noTargetBase.ok === false && /Aim at the ground/.test(noTargetBase.reason) && badMode.ok === false && /Usage: \/tactics/.test(badMode.reason) && badBase.ok === false && /Usage: \/base/.test(badBase.reason) && r.tactics === undefined && r.agents.bots.size === 0 && r.agents.navigation === null && r.world.builds.size === 0 && r.world.deployables.size === 0,
        { noTarget, noTargetBase, badMode, badBase, bots: r.agents.bots.size });
    }
    // T3/T4/T5 — /tactics rifle
    const r2 = mk('showcase_tactics_rifle'), a2 = human(r2, 'Fighter');
    let rifleBots = [];
    {
      const res = commands.handleChatCommand(r2, a2, '/tactics', payload());
      const t = r2.tactics; rifleBots = res.bots || [];
      const states = rifleBots.map((id, i) => t && t.get(id));
      const blue = states.filter((s) => s && s.squadId === 'blue'), red = states.filter((s) => s && s.squadId === 'red');
      const recs = rifleBots.map((id) => r2.agents.get(id));
      const allNear = recs.every((rec) => rec && Math.hypot(rec.player.x - TX, rec.player.z - TZ) < 8 && Math.abs(rec.player.y - terrain.sampleTerrain(rec.player.x, rec.player.z)) < 0.01);
      check('T2 /tactics (default rifle) enables the real tactical runtime in a normal room, turns ON the shared map/layered activities with no old arena runtime, and spawns/registers 4 real bots around the aimed point: Blue leader (rifle) + Blue flanker (rifle, role flanker), Red leader + Red follower; each carries the physical rifle + 64 rifle_bullets reserve; demo teams 12 m apart with demo HP 200 and 10 degree aim error (watchable ~30-40 s skirmish); all on terrain ground; public confirmation message',
        res.ok === true && res.command === 'tactics' && res.mode === 'rifle' && rifleBots.length === 4 && t && t.fighters.size === 4 && blue.length === 2 && red.length === 2 && blue[0].role === 'leader' && blue[0].weapon === 'rifle' && blue[1].role === 'flanker' && blue[1].weapon === 'rifle' && red[0].role === 'leader' && red[1].role === 'follower' && states.every((s) => s.aimErrorDeg === 10) && recs.every((rec) => rec && rec.player.tool === 'rifle' && rec.player.health === 200 && rec.inventory.some((s) => s && s.id === 'rifle') && rec.inventory.some((s) => s && s.id === 'rifle_bullets' && s.count === 64)) && allNear && r2.agents.activities.enabled === true && r2.agents.navigation === null && chatTexts(a2).some((s) => /Tactical skirmish demo started/.test(s) && s.includes(rifleBots[0]) && s.includes(rifleBots[1]) && /12 m apart/.test(s) && /HP 200/.test(s)),
        { res, states, shared: r2.agents.activities.enabled, legacyNavigation: r2.agents.navigation, texts: chatTexts(a2) });
      // real combat ticks (fake clock for gun cadence)
      const realNow = Date.now, base = realNow(); let fake = base; Date.now = () => fake;
      try { for (let i = 0; i < 120 && t.stats.shots === 0; i++) { fake += 50; r2.agents.tick(fake, 0.05); } } finally { Date.now = realNow; }
      const statesAfter = [...t.fighters.values()];
      check('T3 the spawned fighters really fight on their own: within 6 s of simulated room ticks the tactical runtime records contacts and real rifle shots (stats.shots > 0, stats.contacts > 0) from the registered bot states',
        t.stats.shots > 0 && t.stats.contacts > 0 && statesAfter.some((s) => s.shots > 0),
        { shots: t.stats.shots, contacts: t.stats.contacts, states: t ? [...t.fighters.values()].map((s) => ({ id: s.botId, shots: s.shots, status: s.status, order: s.order })) : [] });
      const hold = commands.handleChatCommand(r2, a2, '/squad blue hold');
      const form = commands.handleChatCommand(r2, a2, '/formation blue wedge 2');
      const role = commands.handleChatCommand(r2, a2, '/role ' + rifleBots[1] + ' follower');
      check('T4 the existing tactical chat commands control the spawned bots: /squad blue hold gives the 2 blue fighters order hold, /formation blue wedge 2 sets the wedge formation, /role <flanker> follower reassigns the flanker — all ok in this normally-started room (no "not enabled" refusal)',
        hold.ok === true && hold.count === 2 && t.get(rifleBots[0]).order === 'hold' && t.get(rifleBots[1]).order === 'hold' && t.get(rifleBots[2]).order === 'attack' && form.ok === true && t.formations.get('blue') && t.formations.get('blue').type === 'wedge' && t.formations.get('blue').spacing === 2 && role.ok === true && t.get(rifleBots[1]).role === 'follower',
        { hold, form, role, blueOrders: rifleBots.slice(0, 2).map((id) => t.get(id).order) });
    }
    // T6 — /tactics bow
    {
      const r = mk('showcase_tactics_bow'), c = human(r, 'Archer');
      const res = commands.handleChatCommand(r, c, '/tactics bow', payload());
      const t = r.tactics, archerId = res.bots && res.bots[0], ar = t && t.get(archerId), rec = r.agents.get(archerId);
      const realNow = Date.now, base = realNow(); let fake = base; Date.now = () => fake;
      let sawArrow = false, arrowOwned = false, archerShots = 0;
      const guard = t.get(res.bots[1]), scout = t.get(res.bots[2]);
      try {
        for (let i = 0; i < 200; i++) {
          fake += 50; r.agents.tick(fake, 0.05);
          if (r.world.arrows.size > 0) { sawArrow = true; for (const a of r.world.arrows.values()) if (a.owner === archerId) arrowOwned = true; }
          const stNow = t.get(archerId); if (stNow && stNow.shots > archerShots) archerShots = stNow.shots;
          if (sawArrow && arrowOwned && archerShots >= 1) break;
        }
      } finally { Date.now = realNow; }
      const arrowsLeft = rec.inventory.filter((s) => s && s.id === 'arrow').reduce((a, s) => a + s.count, 0);
      check('T5 /tactics bow spawns a blue Archer with a real bow + 24 arrows (plus Blue rifle Guard vs Red Scout): after enabling tactics the archer shoots real arrows through the normal simulated world (world.arrows contains an arrow owned by the archer; archer.shots >= 1); guard is a registered blue rifle follower, scout red rifle leader',
        res.ok === true && res.mode === 'bow' && res.bots.length === 3 && t.fighters.size === 3 && ar && ar.weapon === 'bow' && ar.role === 'leader' && ar.squadId === 'blue' && guard && guard.weapon === 'rifle' && guard.role === 'follower' && guard.squadId === 'blue' && scout && scout.weapon === 'rifle' && scout.squadId === 'red' && rec && rec.player.tool === 'bow' && rec.inventory.some((s) => s && s.id === 'arrow' && s.count > 0) && sawArrow && arrowOwned && archerShots >= 1,
        { res, archer: ar, archerShots, arrowsLeft, sawArrow, arrowOwned, arrows: r.world.arrows.size, texts: chatTexts(c) });
    }
    // T7 — /tactics patrol
    {
      const r = mk('showcase_tactics_patrol'), c = human(r, 'Watcher');
      const res = commands.handleChatCommand(r, c, '/tactics patrol', payload());
      const t = r.tactics, ids = res.bots || [];
      const start = ids.map((id) => { const p = r.agents.get(id).player; return { x: p.x, z: p.z }; });
      const patrol = t && t.patrols.get('blue');
      let moved = 0;
      const realNow = Date.now, base = realNow(); let fake = base; Date.now = () => fake;
      try { for (let i = 0; i < 140; i++) { fake += 50; r.agents.tick(fake, 0.05); } } finally { Date.now = realNow; }
      moved = Math.max(...ids.map((id, i) => Math.hypot(r.agents.get(id).player.x - start[i].x, r.agents.get(id).player.z - start[i].z)));
      check('T6 /tactics patrol spawns only a 2-bot blue squad (leader + follower) and sets a looping 4-point patrol: within 7 s of simulated ticks the bots really walk (moved > 0.3 m, stats.searchMoves > 0) and no shots are fired',
        res.ok === true && res.mode === 'patrol' && ids.length === 2 && t.fighters.size === 2 && ids.every((id) => t.get(id).squadId === 'blue') && t.get(ids[1]).role === 'follower' && patrol && patrol.points.length === 4 && patrol.loop === true && moved > 0.3 && t.stats.searchMoves > 0 && t.stats.shots === 0,
        { res, patrol: patrol && { points: patrol.points, loop: patrol.loop }, moved, stats: t && { searchMoves: t.stats.searchMoves, shots: t.stats.shots }, ids });
    }
    // Q1/Q2 — /base quick
    {
      const r = mk('showcase_base_quick'), c = human(r, 'Builder');
      const res = commands.handleChatCommand(r, c, '/base', payload());
      const m = res.managerId && r.agents.baseManagers.get(res.managerId);
      const chest = res.chestUid && r.world.deployables.get(res.chestUid), furnace = res.furnaceUid && r.world.deployables.get(res.furnaceUid);
      const build = [...r.world.builds.values()][0], bot = res.bots && r.agents.get(res.bots[0]);
      check('Q1 /base (default quick) provisions a real rendered yard in a normal room: one foundation_sq, a 48-slot chest stocked with wood20, a furnace fixture, one worker bot with axe + pickaxe, one BaseManager whose build_plan x1 bill targets this chest, and broadcasts build:add/deploy:add + a Dust chat message',
        res.ok === true && res.command === 'base' && res.mode === 'quick' && res.bots.length === 1 && r.world.builds.size === 1 && build && build.type === 'foundation_sq' && r.world.deployables.size === 2 && chest && chest.type === 'chest' && chest.state.items.length === config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows && sum(chest, 'wood') === 20 && furnace && furnace.type === 'furnace' && bot && bot.player.tool === 'axe' && bot.inventory.some((s) => s && s.id === 'pickaxe') && bot.inventory.some((s) => s && s.id === 'axe') && m && r.getBaseManager(res.managerId).bills.length === 1 && r.getBaseManager(res.managerId).bills[0].recipeId === 'build_plan' && m.snapshot().plan.workers.join(',') === res.bots[0] && c.sent.some((x) => x.t === 'build:add' && x.uid === build.uid && x.type === 'foundation_sq') && c.sent.some((x) => x.t === 'deploy:add' && x.uid === chest.uid && x.type === 'chest' && x.state.items.length === 48) && c.sent.some((x) => x.t === 'deploy:add' && x.uid === res.furnaceUid && x.type === 'furnace') && chatTexts(c).some((s) => /Base demo started/.test(s)),
        { res, builds: r.world.builds.size, deployables: [...r.world.deployables.values()].map((d) => d.type), chest: chest && stored(chest), bots: res.bots && res.bots.length, texts: chatTexts(c) });
      const realNow = Date.now, base = realNow(); let fake = base; Date.now = () => fake; r.lastTick = fake;
      let n = 0; try { while (n++ < 2000 && m && !m.complete) { fake += 100; r.tick(); } } finally { Date.now = realNow; }
      const snap = m ? m.snapshot() : null;
      check('Q2 the quick demo really runs through the normal room tick: the worker walks to the chest, withdraws the 20 wood, performs the 5 s craft action and deposits the output; chest ends build_plan1 (wood0), the worker is tools-only, jobsCompleted1/jobsFailed0/billsCompleted1, reservations released',
        m && m.complete === true && n < 2000 && sum(chest, 'build_plan') === 1 && sum(chest, 'wood') === 0 && bot.inventory.filter(Boolean).length === 2 && snap.stats.jobsCompleted === 1 && snap.stats.jobsFailed === 0 && snap.stats.billsCompleted === 1 && snap.bills[0].status === 'complete' && r.agents.jobs.activeReservations().length === 0,
        { n, complete: m && m.complete, chest: stored(chest), inv: bot.inventory.filter(Boolean), stats: snap && snap.stats, bills: snap && snap.bills });
    }
    // Q3 — /base raid
    {
      const r = mk('showcase_base_raid'), c = human(r, 'Raider');
      const res = commands.handleChatCommand(r, c, '/base raid', payload());
      const m = res.managerId && r.agents.baseManagers.get(res.managerId);
      const chest = res.chestUid && r.world.deployables.get(res.chestUid);
      const snap0 = m ? m.snapshot() : null;
      check('Q3 /base raid spawns two worker bots, the stocked chest (sulfur_ore100, wood400, metal10) + furnace, and one BaseManager with the two-stage bills [gunpowder x5] -> [rifle_ammo x1 after gunpowder-bill]; both bills and the after list are visible in the snapshot, workers axe+pickaxe',
        res.ok === true && res.mode === 'raid' && res.bots.length === 2 && snap0 && snap0.plan.workers.length === 2 && snap0.bills.length === 2 && snap0.bills[0].id === 'gunpowder-bill' && snap0.bills[0].recipeId === 'gunpowder' && snap0.bills[0].count === 5 && snap0.bills[1].id === 'ammo-bill' && snap0.bills[1].recipeId === 'rifle_ammo' && snap0.bills[1].after && snap0.bills[1].after.join(',') === 'gunpowder-bill' && sum(chest, 'sulfur_ore') === 100 && sum(chest, 'wood') === 400 && sum(chest, 'metal') === 10 && res.bots.every((id) => { const rec = r.agents.get(id); return rec && rec.inventory.some((s) => s && s.id === 'pickaxe'); }) && chatTexts(c).some((s) => /Base raid demo started/.test(s)),
        { res, snap: snap0 && { bills: snap0.bills, workers: snap0.plan.workers }, chest: chest && stored(chest) });
      const realNow = Date.now, base = realNow(); let fake = base; Date.now = () => fake; r.lastTick = fake;
      let n = 0; try { while (n++ < 8000 && m && !m.complete) { fake += 100; r.tick(); } } finally { Date.now = realNow; }
      const snap = m ? m.snapshot() : null, furnace = r.world.deployables.get(res.furnaceUid);
      const inv = res.bots.map((id) => r.agents.get(id).inventory.filter(Boolean).length);
      check('Q4 the raid chain really completes through the normal room tick: real furnace smelts + burns, workers withdraw/craft/deposit, the dependent ammo bill runs after the gunpowder bill; final chest = rifle_bullets3 + gunpowder5 + sulfur_ore80 + wood361 + charcoal1 (one 10-yield gunpowder batch), furnace produced sulfur20 + charcoal31 and is off/empty, jobsCompleted2/jobsFailed0/billsCompleted2, reservations released, workers tools-only',
        m && m.complete === true && n < 8000 && sum(chest, 'rifle_bullets') === 3 && sum(chest, 'wood') === 361 && sum(chest, 'charcoal') === 1 && sum(chest, 'sulfur_ore') === 80 && sum(chest, 'gunpowder') === 5 && sum(chest, 'metal') === 0 && furnace.state.produced.sulfur === 20 && furnace.state.produced.charcoal === 31 && furnace.state.on === false && furnace.state.fuel.count === 0 && snap.stats.jobsCompleted === 2 && snap.stats.jobsFailed === 0 && snap.stats.billsCompleted === 2 && snap.bills.every((b) => b.status === 'complete' && b.attempts === 1) && r.agents.jobs.activeReservations().length === 0 && inv.every((k) => k === 2),
        { n, complete: m && m.complete, chest: stored(chest), produced: furnace && furnace.state.produced, stats: snap && snap.stats, bills: snap && snap.bills, inv });
    }
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  for (const r of rooms) { try { clearInterval(r.timer); } catch (e) {} }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
