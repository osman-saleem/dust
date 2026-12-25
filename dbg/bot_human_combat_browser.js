'use strict';
// Real-Edge check: an armed bot really shoots a real human player.
//
// One real browser client joins an ephemeral, persistence-free server room.
// The server enables TacticalRuntime, spawns one blue Uzi fighter 7 m from the
// human on the known clear lane, and registers it. The human is neutral (the
// ordinary join has no team id); no enemy-team bot exists. The bot must acquire
// the human through WorldView.hostiles(), fire its real Uzi through
// room.botFireGun, replicate gun:fire, and drive the human client's vitals to
// death via serverHit player:hit — with zero page errors.
//
// Run: node dbg/bot_human_combat_browser.js  (self-hosts an ephemeral server)
const fs = require('fs');
const { createDustServer } = require('../server.js');
const puppeteer = require('./virtual_input.js');
const terrain = require('../shared/terrain-height');
const rules = require('../shared/game-rules');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  let server = null, browser = null;
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push(!!ok);
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 7000); } catch (e) { return String(detail); } })()));
  };
  try {
    server = createDustServer({ persistence: false });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 600000,
      args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const port = server.address().port;
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    const errs = [];
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    const roomName = 'bot_human_' + Date.now();
    await page.goto('http://127.0.0.1:' + port + '/index.html?room=' + roomName + '&name=OwnerTarget', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && __island.multiplayer && __island.multiplayer.online === true && __island.vitals && __island.player', { timeout: 90000 });
    const room = server.dustRooms.get(roomName);
    if (!room) throw new Error('room missing after join');
    const humanId = await page.evaluate(() => __island.multiplayer.id);
    // Known clear 7 m lane used by the existing real-browser gun probes.
    await page.evaluate(() => {
      const o = document.getElementById('overlay'); if (o) o.style.display = 'none';
      const I = __island; I.warp(133, 73); I.setYaw(-Math.PI / 2); I.setPitch(0); I.tick(0.001); I.multiplayer.syncNow();
    });
    let human = null;
    for (let i = 0; i < 100; i++) {
      human = room.world.players.get(humanId);
      if (human && human.ready === true && Math.abs(human.x - 133) < 0.5 && Math.abs(human.z - 73) < 0.5) break;
      await sleep(50);
    }
    if (!human || !human.ready) throw new Error('human player never became ready at the clear lane');

    room.enableTactics({ aimErrorDeg: 0, reactionMs: 0, sightRange: 12, forgetMs: 800, retreatHealth: 0 });
    const spawnX = 140, spawnZ = 73, spawnY = terrain.sampleTerrain(spawnX, spawnZ);
    const bot = room.spawnBot({ id: 'bot-blue-gunner', name: 'Blue Gunner', teamId: 'blue', position: { x: spawnX, y: spawnY, z: spawnZ },
      loadout: { tool: 'uzi', items: [{ id: 'uzi', count: 1 }, { id: '9mm_bullets', count: 12 }] } });
    if (!bot) throw new Error('bot fixture spawn failed');
    const reg = room.registerFighter(bot.id, { weapon: 'uzi', squadId: 'blue', reactionMs: 0, aimErrorDeg: 0, sightRange: 12, retreatHealth: 0 });
    room.setSquadOrder(bot.id, 'attack');
    human = room.world.players.get(humanId);
    const view = room.worldView;
    const before = {
      human: { id: humanId, isBot: !!human.isBot, teamId: human.teamId || null, ready: human.ready, health: human.health, alive: human.alive },
      enemyTeamScan: view.enemies(bot.id, { radius: 12 }).map((e) => e.id),
      hostiles: view.hostiles(bot.id, { radius: 12 }).map((e) => e.id),
      canSeeHuman: view.canSee(bot.id, { x: human.x, y: human.y + 1.1, z: human.z }, 12),
      fighter: room.agents.tactics.get(bot.id) && { order: room.agents.tactics.get(bot.id).order, weapon: room.agents.tactics.get(bot.id).weapon, shots: room.agents.tactics.get(bot.id).shots },
      reg,
    };
    // Wait for the authoritative kill and for the real page to show it.
    let serverDeadAt = -1;
    const t0 = Date.now();
    while (Date.now() - t0 < 6000) {
      human = room.world.players.get(humanId);
      if (human && human.alive === false && !(human.health > 0)) { serverDeadAt = Date.now() - t0; break; }
      await sleep(40);
    }
    await page.waitForFunction(() => __island.vitals.dead === true, { timeout: 3000 }).catch(() => {});
    const pageState = await page.evaluate((botId) => {
      const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.id === botId);
      return {
        vitals: { ...I.vitals }, online: I.multiplayer.online,
        remote: r ? { id: r.id, isBot: r.isBot, teamId: r.teamId, ready: r.ready, visible: r.avatarVisible, health: r.health, alive: r.alive,
          animation: r.animation ? { gunInHand: r.animation.gunInHand, gunShots: r.animation.gunShots } : null } : null,
      };
    }, bot.id).catch((e) => ({ error: e && e.message || String(e) }));
    const hitEv = room.agents.events.filter((e) => e.type === 'combat:hit' && e.attacker === bot.id && e.target === humanId);
    const gunEv = room.agents.events.filter((e) => e.type === 'gun:fire' && e.botId === bot.id);
    const f = room.agents.tactics.get(bot.id);
    const bodyDmg = rules.GUN_SPECS.uzi.damage.body;
    check('A real browser human joins neutral at the clear lane; with no enemy-team bot in the room the old team scan is empty, while hostiles() selects the real human and the bot can see them',
      before.human.isBot === false && !before.human.teamId && before.human.ready && before.human.health === 100 && before.human.alive &&
      before.enemyTeamScan.length === 0 && before.hostiles.includes(humanId) && before.canSeeHuman === true && reg.ok && before.fighter && before.fighter.order === 'attack' && before.fighter.weapon === 'uzi',
      before);
    check('the registered real Uzi fighter acquires and kills the unprovoked human on its own: 8 authoritative combat hits (seven 14-damage body hits + lethal 2), real 9mm rounds spent, attacker blue/target neutral, human at 0 HP with lastHitBy the bot',
      serverDeadAt >= 0 && human.alive === false && human.health === 0 && human.lastHitBy === bot.id &&
      hitEv.length === 8 && gunEv.length === 8 && hitEv.slice(0, -1).every((e) => e.damage === bodyDmg && e.killed === false) && hitEv[7].killed === true &&
      hitEv.every((e) => e.attackerTeam === 'blue' && e.targetTeam === null && e.weapon === 'uzi') && !!f && f.shots === 8 && f.hits === 8 && f.targetId === humanId,
      { serverDeadAt, health: human.health, alive: human.alive, lastHitBy: human.lastHitBy, hits: hitEv.map((e) => [e.damage, e.health, e.killed]), gunShots: gunEv.length, f: f && { shots: f.shots, hits: f.hits, targetId: f.targetId, status: f.status } });
    check('the real browser client receives the replicated bot gunfire and serverHit damage: its own vitals go 100 -> 0 and dead, death cause Uzi, and the bot is rendered as a live gun-firing Uzi actor in the page',
      !pageState.error && pageState.vitals.health === 0 && pageState.vitals.alive === false && pageState.vitals.dead === true && pageState.vitals.deathCause === 'uzi' &&
      pageState.vitals.lastDamage && pageState.vitals.lastDamage.cause === 'uzi' &&
      !!pageState.remote && pageState.remote.isBot === true && pageState.remote.teamId === 'blue' && pageState.remote.visible === true && pageState.remote.animation && pageState.remote.animation.gunInHand === 'uzi' && pageState.remote.animation.gunShots >= 1,
      pageState);
    check('the real page stayed connected with zero console/page errors throughout the shooting',
      errs.length === 0 && pageState.online === true, { errs: errs.slice(0, 8), online: pageState.online });
    try { fs.mkdirSync('.qwen', { recursive: true }); await page.screenshot({ path: '.qwen/bot_human_combat_browser.png' }); } catch (e) { /* screenshot is optional evidence */ }
    await page.close();
  } catch (e) {
    check('browser probe completed without unexpected exception', false, e && e.stack || String(e));
  } finally {
    try { if (browser) await browser.close(); } catch (e) { /* ignore */ }
    try { if (server) await new Promise((r) => server.close(r)); } catch (e) { /* ignore */ }
  }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
