'use strict';
// Phase 1 real-browser probe: two humans watch a server-owned bot patrol, a
// late joiner gets the same live state, humans shoot and kill the bot, and a
// bot uses the room's gun rules against a human. Self-hosts an isolated
// persistence-free server on an ephemeral localhost port.
//
// Run from the project root: node dbg/agents_browser.js
// Optional visual evidence:  $env:SHOT='1'; node dbg/agents_browser.js
const path = require('path');
const { createDustServer } = require('../server.js');
const puppeteer = require('./virtual_input.js');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol;
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2300); } catch (e) { return String(detail); } })()));
}
async function waitUntil(fn, ms = 5000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < ms) { if (fn()) return true; await sleep(15); }
  throw new Error('timed out waiting for ' + label);
}

(async () => {
  let server = null, browser = null;
  const pages = [];
  try {
    server = createDustServer({ persistence: false });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const PORT = server.address().port;
    const BASE = `http://127.0.0.1:${PORT}`;
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell',
      args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const roomName = 'agentsui_' + Date.now();
    async function open(name) {
      const page = await browser.newPage();
      await page.setViewport({ width: 1280, height: 720 });
      const errs = [];
      page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
      page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
      const entry = { page, errs, name };
      pages.push(entry);
      await page.goto(`${BASE}/index.html?room=${roomName}&name=${name}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
      await page.waitForFunction('window.__island && window.__island.guns && window.__island.multiplayer && window.__island.multiplayer.online === true && window.__island.vitals', { timeout: 75000 });
      await sleep(300);
      await page.evaluate(() => { const o = document.getElementById('overlay'); if (o) o.style.display = 'none'; });
      return entry;
    }
    const ev = (entry, fn, arg) => entry.page.evaluate(fn, arg);
    const front = async (entry, ms = 260) => {
      await entry.page.bringToFront();
      await entry.page.waitForFunction(() => document.visibilityState === 'visible', { timeout: 2000 }).catch(() => {});
      await sleep(ms);
    };
    const getBot = (entry, id) => entry.page.evaluate(`(() => { const r = __island.multiplayer.remotePlayers.find((q) => q.id === ${JSON.stringify(id)}); return r ? { id:r.id, name:r.name, isBot:r.isBot, botId:r.botId, teamId:r.teamId, ready:r.ready, x:r.x, y:r.y, z:r.z, yaw:r.yaw,
      target:r.target ? { x:r.target.x, y:r.target.y, z:r.target.z, yaw:r.target.yaw, moving:r.target.moving, speed:r.target.speed, onGround:r.target.onGround, tool:r.target.tool } : null,
      health:r.health, alive:r.alive, visible:r.avatarVisible, corpseSpawned:r.corpseSpawned, animation:r.animation ? { moving:r.animation.moving, movingBlend:r.animation.movingBlend, gunInHand:r.animation.gunInHand, gunShots:r.animation.gunShots } : null } : null; })()`);

    const A = await open('Alice');
    const B = await open('Bob');
    const ids = { a: await ev(A, () => __island.multiplayer.id), b: await ev(B, () => __island.multiplayer.id) };
    check('two real browser humans enter the isolated room before any bot exists', ids.a && ids.b && ids.a !== ids.b && server.dustRooms.get(roomName).clients.size === 2, ids);
    const room = server.dustRooms.get(roomName);

    // Known clear 6 m lane from the existing gun-contact probe. Alice shoots +X;
    // Bob watches from the side. The walker uses terrain height at both ends.
    await ev(A, () => { const I = __island; I.warp(133, 73); I.setYaw(-Math.PI / 2); I.setPitch(0); I.tick(0.001); I.multiplayer.syncNow(); });
    await ev(B, () => { const I = __island; I.warp(136, 69); I.setYaw(-2.65); I.setPitch(-0.04); I.tick(0.001); I.multiplayer.syncNow(); });
    await sleep(350);
    const ground = await ev(A, () => ({ start: __island.sampleTerrain(140, 73), end: __island.sampleTerrain(136.4, 73) }));
    const botSpawn = { x: 140, y: ground.start, z: 73 };
    const botEnd = { x: 136.4, y: ground.end, z: 73 };
    const spawnedAt = Date.now();
    const bot = room.spawnBot({ id: 'bot-blue-scout', name: 'Blue Scout', teamId: 'blue', position: botSpawn,
      loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }] },
      route: { points: [[botEnd.x, botEnd.y, botEnd.z]], loop: false, speed: 1 } });
    // Task-4 sprint baseline: bots now sprint at hunger >20%. This patrol case
    // asserts the original walking-speed contract (speed===1, <=1 m/s server
    // steps, walk animation); pin this fixed-route bot to exactly 20% hunger
    // (at the threshold => walks at base 1 m/s, normal 1/min drain). Sprinting
    // is covered by dbg/bot_sprint_unit.js.
    const patrolRec = room.agents.get(bot.id);
    if (patrolRec) patrolRec.player.hunger = 20;
    check('room.spawnBot creates an armed blue walker without adding it to clients or sockets', !!bot && bot.isBot && bot.teamId === 'blue' && bot.tool === 'rifle' && room.clients.size === 2 && !room.clients.has(bot.id) && room.world.players.has(bot.id), { bot, clients: [...room.clients.keys()] });
    const firstSeen = await Promise.all([A, B].map((p) => p.page.waitForFunction((id) => { const r = __island.multiplayer.remotePlayers.find((q) => q.id === id); return !!(r && r.ready && r.isBot && r.avatarVisible); }, { timeout: 6000 }, bot.id).then(() => true).catch(() => false)));
    const firstA = await getBot(A, bot.id), firstB = await getBot(B, bot.id);
    const firstServer = { ...room.world.players.get(bot.id) };
    check('both existing humans immediately receive a visible isBot remote avatar at the right spawn position with its team and tool',
      firstSeen.every(Boolean) && firstA && firstB && firstA.isBot === true && firstA.botId === 'bot-blue-scout' && firstA.teamId === 'blue' &&
      firstA.ready && firstB.ready && firstA.visible && firstB.visible && firstA.target.tool === 'rifle' && firstB.target.tool === 'rifle' &&
      near(firstA.x, botSpawn.x, 0.35) && near(firstA.z, botSpawn.z, 0.05) && near(firstA.y, botSpawn.y, 0.05) &&
      near(firstB.x, firstA.x, 0.3) && near(firstB.z, firstA.z, 0.05),
      { firstSeen, firstA, firstB, botSpawn, firstServer: { x: firstServer.x, y: firstServer.y, z: firstServer.z } });

    const roster = await Promise.all([A, B].map((p) => ev(p, () => ({
      rows: [...document.querySelectorAll('#mp-players .mp-player')].map((e) => ({ text: e.textContent.replace(/\s+/g, ' ').trim(), entity: e.dataset.entity || 'human', team: e.dataset.team || null })),
      count: document.getElementById('mp-count').textContent,
    }))));
    const botRow = roster.map((r) => r.rows.find((q) => q.text.includes('Blue Scout')));
    check('the ordinary HUD roster lists the bot with a visible BOT/team tag and counts it alongside both humans',
      roster.every((r) => r.rows.length === 3 && /3 explorers/.test(r.count)) && botRow.every((r) => r && r.entity === 'bot' && r.team === 'blue' && /BOT · blue/i.test(r.text)),
      roster);

    // Sample the interpolated model positions on Alice while the server walks.
    // Headless background tabs pause rAF, so the observer must be foreground.
    await front(A, 180);
    const samples = [];
    const sampleStart = Date.now();
    while (Date.now() - sampleStart < 1350) {
      const [client, srv] = await Promise.all([getBot(A, bot.id), Promise.resolve(room.world.players.get(bot.id))]);
      samples.push({ t: Date.now() - sampleStart, x: client.x, y: client.y, z: client.z, tx: client.target.x, anim: client.animation, sx: srv.x, sy: srv.y, moving: srv.moving, speed: srv.speed });
      await sleep(70);
    }
    let maxServerStep = 0, maxDisplayStep = 0, maxOverBound = -Infinity, monotone = true;
    for (let i = 1; i < samples.length; i++) {
      maxServerStep = Math.max(maxServerStep, Math.abs(samples[i].sx - samples[i - 1].sx));
      maxOverBound = Math.max(maxOverBound, Math.abs(samples[i].sx - samples[i - 1].sx) - ((samples[i].t - samples[i - 1].t) / 1000));
      maxDisplayStep = Math.max(maxDisplayStep, Math.abs(samples[i].x - samples[i - 1].x));
      if (samples[i].sx > samples[i - 1].sx + 1e-9) monotone = false;
    }
    const travel = samples[0].sx - samples[samples.length - 1].sx;
    const displayTravel = samples[0].x - samples[samples.length - 1].x;
    check('the server walks the patrol in smooth bounded steps along the fixed lane while both humans stay live',
      samples.length >= 10 && monotone && travel > 0.75 && maxServerStep <= 0.25 && maxOverBound <= 0.075 && samples.every((s) => s.moving && s.speed === 1) && room.world.players.has(bot.id),
      { samples: samples.length, travel, maxServerStep, maxOverBound, first: samples[0], last: samples[samples.length - 1] });
    check('Alice renders the bot at interpolated positions that progress smoothly and use the existing walk/rifle avatar animation',
      displayTravel > 0.55 && maxDisplayStep < 0.75 && samples.some((s) => s.anim && s.anim.moving === true && s.anim.movingBlend > 0) && samples.every((s) => s.anim && s.anim.gunInHand === 'rifle'),
      { displayTravel, maxDisplayStep, moving: samples.map((s) => s.anim && +s.anim.movingBlend.toFixed(2)) });

    const arrived = await waitUntil(() => { const p = room.world.players.get(bot.id); return p && p.moving === false && p.speed === 0 && near(p.x, botEnd.x, 0.001); }, 5000, 'patrol arrival').then(() => true).catch(() => false);
    await sleep(450);
    const endA = await getBot(A, bot.id);
    // Bob's tab was backgrounded while Alice sampled; let its rAF ease to the
    // already-received final server pose before comparing displayed positions.
    await front(B, 320);
    const endB = await getBot(B, bot.id);
    check('the walker arrives at the authored endpoint, stops, and both humans converge on the same final pose',
      arrived && near(endA.x, botEnd.x, 0.06) && near(endA.z, botEnd.z, 0.06) && near(endA.y, botEnd.y, 0.06) && near(endA.target.x, endB.target.x, 1e-9) &&
      near(endA.target.z, endB.target.z, 1e-9) && near(endA.x, endB.x, 0.05) && endA.target.moving === false && Math.abs(endA.target.yaw - Math.PI / 2) < 0.05 && endA.visible && endB.visible,
      { arrived, botEnd, endA, endB, server: room.world.players.get(bot.id) });

    // Late joiner gets welcome.players (not a replayed join), including the bot.
    const C = await open('Cara');
    const cReady = await C.page.waitForFunction((id) => { const r = __island.multiplayer.remotePlayers.find((q) => q.id === id); return !!(r && r.ready && r.isBot && r.avatarVisible); }, { timeout: 6000 }, bot.id).then(() => true).catch(() => false);
    const late = await getBot(C, bot.id);
    const lateRoster = await ev(C, () => [...document.querySelectorAll('#mp-players .mp-player')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
    const serverNow = { ...room.world.players.get(bot.id) };
    check('a late joiner receives the same live bot from welcome.players, rendered at its current authoritative position and tagged in the roster',
      cReady && late && late.isBot === true && late.teamId === 'blue' && late.name === 'Blue Scout' && late.health === 100 && late.alive === true && late.visible &&
      near(late.x, serverNow.x, 0.08) && near(late.z, serverNow.z, 0.04) && near(late.target.x, endA.target.x, 1e-9) && near(late.target.z, endA.target.z, 1e-9) &&
      lateRoster.some((r) => r.includes('Blue Scout') && /BOT · blue/i.test(r)) && lateRoster.length === 4,
      { cReady, late, serverNow, endA: endA.target, lateRoster });
    check('late joiner Cara sees the same bot health/pose as Bob and Alice; all three share one server identity',
      near(late.health, endB.health, 0) && near(late.health, endA.health, 0) && near(late.target.yaw, endA.target.yaw, 1e-9) && new Set([ids.a, ids.b, await ev(C, () => __island.multiplayer.id)]).size === 3 && room.world.players.get(bot.id) === room.world.players.get(bot.id),
      { late: late.target, a: endA.target, b: endB.target });

    // Fixture repair (pre-existing, unrelated to sprint): fresh characters now
    // start with only Rock + Torch (STARTER_KIT), so Alice has no Rifle for the
    // gunplay checks below. Grant the real Rifle and reserve ammo through the
    // ordinary operator /give command (loopback host-local client) instead of
    // injecting slots directly.
    await ev(A, async () => {
      const I = __island;
      for (const cmd of ['/give rifle 1', '/give rifle_bullets 48']) { I.multiplayer.sendChat(cmd); await new Promise((r) => setTimeout(r, 160)); }
    });
    for (let i = 0; i < 40; i++) { if (await ev(A, () => __island.inventory.slots.some((s) => s && s.id === 'rifle' && s.count > 0))) break; await sleep(100); }

    // Real firearm input from Alice at the armed bot. Use the same synthetic
    // mouse wrapper as all probes, a real canvas click for control and real LMB.
    await front(A);
    const ensureControl = async () => {
      let s = await ev(A, () => ({ optionsOpen: __island.optionsOpen, locked: document.pointerLockElement === __island.renderer.domElement, started: __island.started }));
      if (s.optionsOpen) { await A.page.keyboard.press('Escape'); await sleep(600); }
      if (!s.locked) { await A.page.mouse.click(640, 360); await sleep(650); }
      return ev(A, () => ({ optionsOpen: __island.optionsOpen, locked: document.pointerLockElement === __island.renderer.domElement, started: __island.started }));
    };
    const control = await ensureControl();
    await ev(A, () => {
      const I = __island, s = I.inventory.slots, i = s.findIndex((x) => x && x.id === 'rifle');
      if (i !== 24) { [s[24], s[i]] = [s[i], s[24]]; }
      I.inventory.selectHotbar(0);
      I.setPitch(0); I.setYaw(-Math.PI / 2); I.tick(0.001); I.multiplayer.syncNow();
    });
    await sleep(600);
    // Let Bob frame the walker for the optional visual evidence.
    await ev(B, (id) => {
      const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.id === id);
      if (!r) return;
      const c = I.camera.position, dx = r.x - c.x, dy = r.y + 1.25 - c.y, dz = r.z - c.z;
      I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); I.tick(0.001); I.multiplayer.syncNow();
    }, bot.id);
    await sleep(250);
    if (process.env.SHOT) await B.page.screenshot({ path: path.join(__dirname, 'agents_patrol.png') });
    await front(A, 200);

    const aimAt = (id, part) => ev(A, ({ id, part }) => {
      const I = __island, m = I.multiplayer, r = m.remotePlayers.find((q) => q.id === id);
      if (!r || !r.ready) return { error: 'bot remote avatar not ready' };
      r.model.updateMatrixWorld(true); I.camera.updateMatrixWorld(true);
      const mesh = r.model.getObjectByName(part); if (!mesh) return { error: 'no body mesh ' + part };
      const V = I.camera.position.constructor, target = new V().setFromMatrixPosition(mesh.matrixWorld), cam = I.camera.position.clone();
      const dx = target.x - cam.x, dy = target.y - cam.y, dz = target.z - cam.z;
      I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); I.tick(0.001); I.camera.updateMatrixWorld(true); m.syncNow();
      return { target: target.toArray(), cam: cam.toArray(), distance: Math.hypot(dx, dy, dz), vm: I.vm };
    }, { id, part });
    const gunState = async (entry) => ev(entry, () => { const I = __island, s = I.guns.stats; return { confirmed: s.confirmedHits, hits: s.hits, shots: s.shots, bodyHits: s.bodyHits, lastTarget: s.lastTarget, lastTargetName: s.lastTargetName, lastZone: s.lastZone, lastDamage: s.lastDamage, lastWeapon: s.lastWeapon, vm: I.vm, mag: I.guns.state.magazines.rifle }; });
    async function aimedClick(part) {
      const aim = await aimAt(bot.id, part);
      await sleep(260);
      const before = await gunState(A);
      await A.page.mouse.down({ button: 'left' }); await sleep(28); await A.page.mouse.up({ button: 'left' });
      const confirmed = await A.page.waitForFunction((n) => __island.guns.stats.confirmedHits > n, { timeout: 2500 }, before.confirmed).then(() => true).catch(() => false);
      await sleep(170);
      return { aim, before, after: await gunState(A), confirmed };
    }
    const aimed = await aimAt(bot.id, 'torso');
    check('Alice holds the real Rifle with a full magazine and has the bot in the clear lane within reach', control.locked && control.started && aimed.vm === 'rifle' && !aimed.error && aimed.distance < 5, { control, aimed, gs: await gunState(A) });
    if (process.env.SHOT) await A.page.screenshot({ path: path.join(__dirname, 'agents_rifle_aim.png') });
    const hit1 = await aimedClick('torso');
    if (process.env.SHOT) await A.page.screenshot({ path: path.join(__dirname, 'agents_rifle_hit.png') });
    await sleep(160);
    const hitA = await getBot(A, bot.id), hitB = await getBot(B, bot.id), hitC = await getBot(C, bot.id);
    const srvHit = room.world.players.get(bot.id);
    check('a real Alice rifle click is confirmed by the room against the bot: one body hit deals 20 and ammunition is spent',
      hit1.confirmed && hit1.after.vm === 'rifle' && hit1.after.shots === hit1.before.shots + 1 && hit1.after.mag === 15 && hit1.after.hits === hit1.before.hits + 1 &&
      hit1.after.bodyHits === hit1.before.bodyHits + 1 && hit1.after.lastTarget === bot.id && hit1.after.lastTargetName === 'Blue Scout' && hit1.after.lastZone === 'body' && hit1.after.lastDamage === 20 && hit1.after.lastWeapon === 'rifle',
      hit1);
    check('the shot is visible as real damage to the bot on its shooter, the other existing client, the late joiner and the room',
      hitA.health === 80 && hitB.health === 80 && hitC.health === 80 && srvHit.health === 80 && srvHit.alive === true && hitA.alive && hitB.alive && hitC.alive && hitA.visible && hitB.visible && hitC.visible,
      { hitA: { health: hitA.health, alive: hitA.alive }, hitB: hitB.health, hitC: hitC.health, server: { health: srvHit.health, alive: srvHit.alive } });

    // Finish the kill through the same real input; every client should conceal
    // the standing avatar and spawn the normal corpse.
    const finishing = [];
    for (let i = 0; i < 4; i++) {
      await sleep(190);
      finishing.push(await aimedClick('torso'));
    }
    // Current lethal rule (README "/kickbots and lethal cleanup"): a bot hit
    // lethally by a human gunshot is auto-removed immediately after its hit
    // event and broadcasts player:leave instead of lingering as a dead actor,
    // so clients drop its avatar/roster row rather than showing a corpse.
    // (The old corpse assertions predate that rule; the kill itself, damage,
    // ammo and zero-health server state are still checked exactly.)
    let killedSynced = false;
    try {
      await Promise.all([A, B, C].map((p) => p.page.waitForFunction((id) => !__island.multiplayer.remotePlayers.some((q) => q.id === id), { timeout: 2500 }, bot.id)));
      killedSynced = true;
    } catch (e) { killedSynced = false; }
    await sleep(150);
    const goneA = await getBot(A, bot.id), goneB = await getBot(B, bot.id), goneC = await getBot(C, bot.id);
    const postKill = await Promise.all([A, B, C].map((p) => ev(p, () => ({ bots: __island.multiplayer.remotePlayers.filter((q) => q.isBot).length,
      rows: [...document.querySelectorAll('#mp-players .mp-player')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()), count: document.getElementById('mp-count').textContent }))));
    check('continued real rifle fire kills the bot at zero health; the room auto-removes the lethally hit bot and all three clients drop its avatar/roster row (current lethal-cleanup rule)',
      finishing.every((r) => r.confirmed) && finishing.map((r) => r.after.lastDamage).join(',') === '20,20,20,20' && finishing.map((r) => r.after.shots).join(',') === '2,3,4,5' &&
      killedSynced && goneA === null && goneB === null && goneC === null &&
      postKill.every((q) => q.bots === 0 && q.rows.length === 3 && q.rows.every((r) => !r.includes('Blue Scout')) && /3 explorers/.test(q.count)) &&
      srvHit.health === 0 && srvHit.alive === false && !room.world.players.has(bot.id) && room.agents.get(bot.id) === null,
      { finishing: finishing.map((r) => ({ confirmed: r.confirmed, lastDamage: r.after.lastDamage, shots: r.after.shots })), killedSynced, gone: [goneA, goneB, goneC], postKill, server: { health: srvHit.health, alive: srvHit.alive, present: room.world.players.has(bot.id) } });

    // Bot-as-attacker through its server API, observed in real clients.
    await front(A);
    await ev(A, () => { const I = __island; I.setYaw(-Math.PI / 2); I.setPitch(0); I.tick(0.001); I.multiplayer.syncNow(); });
    await sleep(180);
    // The blue scout's real death drop (item 9) is close enough for any newly
    // spawned armed bot to be assigned its pickup by the loot runtime. This
    // probe tests an immediate manual bot gunshot, not looting, so clear the
    // unclaimed drops before introducing the red gunner.
    for (const d of [...room.world.drops.values()]) if (d && d.owner === bot.id) room.world.drops.delete(d.uid);
    const red = room.spawnBot({ id: 'bot-red-gunner', name: 'Red Gunner', teamId: 'red', position: { x: 138, y: ground.start, z: 73 }, loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }] } });
    await Promise.all([A, B, C].map((p) => p.page.waitForFunction((id) => { const r = __island.multiplayer.remotePlayers.find((q) => q.id === id); return !!(r && r.ready && r.isBot && r.teamId === 'red'); }, { timeout: 6000 }, red.id)));
    check('Alice is alive at full health before the bot counter-attack and all clients see the red gunner', (await ev(A, () => __island.vitals.health)) === 100 && (await getBot(B, red.id)).target.tool === 'rifle' && (await getBot(C, red.id)).teamId === 'red', { human: await ev(A, () => __island.vitals), red: await getBot(B, red.id) });
    const shot = room.botFireGun(red.id, { targetId: ids.a });
    await A.page.waitForFunction(() => __island.vitals.health === 80, { timeout: 2500 }).catch(() => {});
    await sleep(180);
    const aliceAfter = await ev(A, () => ({ vitals: { ...__island.vitals }, selected: __island.inventory.selected }));
    await front(B, 320);
    const bobRed = await getBot(B, red.id);
    await front(C, 320);
    const caraRed = await getBot(C, red.id);
    check('a bot gunshot is a normal replicated gun:fire/player:hit: Alice\'s real HUD drops 100→80 with rifle damage and observers receive the gun kick',
      shot.accepted && shot.hit && shot.target === ids.a && shot.zone === 'body' && shot.damage === 20 && shot.health === 80 && aliceAfter.vitals.health === 80 && aliceAfter.vitals.alive === true &&
      aliceAfter.vitals.lastDamage && aliceAfter.vitals.lastDamage.amount === 20 && aliceAfter.vitals.lastDamage.cause === 'rifle' &&
      bobRed.animation.gunShots >= 1 && caraRed.animation.gunShots >= 1 && room.world.players.get(ids.a).health === 80,
      { shot, aliceAfter, bobRed: bobRed.animation, caraRed: caraRed.animation, serverHealth: room.world.players.get(ids.a).health });

    // Removal is a normal player:leave; models/rows vanish on every client.
    // The lethally hit blue bot was already auto-removed above, so its second
    // removeBot is an idempotent false; the live red gunner is removed now.
    const removed1 = room.removeBot(red.id), removed2 = room.removeBot(bot.id);
    await Promise.all([A, B, C].map((p) => p.page.waitForFunction(({ r, b }) => !__island.multiplayer.remotePlayers.some((q) => q.id === r || q.id === b), { timeout: 2500 }, { r: red.id, b: bot.id })));
    await sleep(150);
    const cleanup = await Promise.all([A, B, C].map((p) => ev(p, ({ r, b }) => ({ bots: __island.multiplayer.remotePlayers.filter((q) => q.isBot).length,
      rows: [...document.querySelectorAll('#mp-players .mp-player')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()), count: document.getElementById('mp-count').textContent }), { r: red.id, b: bot.id })));
    check('removeBot broadcasts player:leave and cleans both bot avatars/roster rows on every human, leaving only the three people (the auto-removed blue bot returns idempotent false)',
      removed1 === true && removed2 === false && cleanup.every((q) => q.bots === 0 && q.rows.length === 3 && q.rows.every((r) => !r.includes('Blue Scout') && !r.includes('Red Gunner')) && /3 explorers/.test(q.count)) &&
      !room.world.players.has(bot.id) && !room.world.players.has(red.id) && room.world.players.size === 3,
      { removed1, removed2, cleanup });
    check('all real pages stayed connected with zero console/page errors throughout the bot probe', pages.every((p) => p.errs.length === 0) && pages.every((p) => p.page.url().includes(roomName)), pages.map((p) => ({ name: p.name, errs: p.errs.slice(0, 5) })));
  } catch (e) {
    check('probe completed without an unexpected exception', false, e && e.stack || String(e));
  } finally {
    if (browser) { try { await browser.close(); } catch (e) { /* ignore */ } }
    if (server && server.listening) await new Promise((resolve) => server.close(resolve));
  }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
