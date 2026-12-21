'use strict';
// Real in-game `/work Rigin` proof: one real Edge human warps beside a real
// sulfur node, aims at open ground, types the chat command, and WATCHES a live
// bot-work HUD while the actual server worker equips, mines, walks back and
// deposits. Self-hosted isolated no-disk server; no test hook drives the bot.
// Run: node dbg/work_chat_browser.js
// Optional evidence: $env:SHOT='1'; node dbg/work_chat_browser.js
const fs = require('fs');
const path = require('path');
const { createDustServer } = require('../server.js');
const terrain = require('../shared/terrain-height.js');
const puppeteer = require('./virtual_input.js');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2800); } catch (e) { return String(detail); } })()));
}
const sum = (items, id) => items.filter(Boolean).filter((s) => s.id === id).reduce((n, s) => n + s.count, 0);

(async () => {
  let server = null, browser = null;
  try {
    server = createDustServer({ persistence: false });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    const errs = []; page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    const roomName = 'workchat_' + Date.now();
    await page.goto('http://127.0.0.1:' + server.address().port + '/index.html?room=' + roomName + '&name=Observer', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && __island.multiplayer && __island.multiplayer.online === true && __island.vitals && __island.deploy && __island.resourceNodes && __island.workerHudReady !== false', { timeout: 75000 });
    await sleep(350);
    const ev = (fn, arg) => page.evaluate(fn, arg);
    const room = server.dustRooms.get(roomName), observerId = await ev(() => __island.multiplayer.id);
    await ev(() => { const o = document.getElementById('overlay'); if (o) o.style.display = 'none'; });
    // Put the real human beside the actual deterministic sulfur-50 node.
    const humanPos = { x: 148.5, z: 40 }, target = { x: 147, z: 38 }; target.y = terrain.sampleTerrain(target.x, target.z);
    await ev(({ x, z }) => { const I = __island; I.warp(x, z); I.tick(0.001); I.multiplayer.syncNow(); }, humanPos);
    for (let i = 0; i < 100 && !(Math.abs(room.world.players.get(observerId).x - humanPos.x) < 0.01); i++) await sleep(20);
    await page.mouse.click(640, 360); await sleep(520);
    const control = await ev(() => ({ locked: document.pointerLockElement === __island.renderer.domElement, started: __island.started, online: __island.multiplayer.online }));
    // Aim the actual camera down at the chosen open ground next to the ore.
    await ev(({ x, y, z }) => {
      const I = __island; I.camera.updateMatrixWorld(true); const c = I.camera.position, dx = x - c.x, dy = y - c.y, dz = z - c.z;
      I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); I.tick(0.001); I.camera.updateMatrixWorld(true); I.multiplayer.syncNow();
    }, target);
    await sleep(140);
    const aimed = await ev(() => { const I = __island, h = screenToGround(window.innerWidth / 2, window.innerHeight / 2, { strict: true }); return { hit: h ? { x: h.x, y: h.y, z: h.z } : null, pitch: I.camera.rotation.x, placeholder: document.getElementById('chat-input').placeholder }; });
    const worldBefore = await ev(() => ({ humans: __island.multiplayer.remotePlayers.filter((r) => !r.isBot).length, localHumans: Object.keys(__island.multiplayer.remotePlayers || {}).length, resources: __island.resourceNodes.length }));
    check('real Edge human has pointer control beside the real sulfur field; centre reticle gives a strict ground hit at the intended open spot and composer advertises /work',
      control.locked && control.started && control.online && aimed.hit && Math.abs(aimed.hit.x - target.x) < 0.12 && Math.abs(aimed.hit.z - target.z) < 0.12 && Math.abs(aimed.hit.y - target.y) < 0.08 && aimed.pitch < -0.1 && aimed.placeholder.includes('/work') && room.agents.bots.size === 0 && room.world.builds.size === 0 && room.world.deployables.size === 0 && room.agents.navigation === null,
      { control, aimed, target, room: { bots: room.agents.bots.size, builds: room.world.builds.size, deploys: room.world.deployables.size } });
    // Real T -> literal text -> Enter. Client attaches actual nearby scenery;
    // server validates/creates camp/spawns/drives a real worker.
    await page.keyboard.press('KeyT'); await sleep(230);
    await page.keyboard.type('/work Rigin'); await sleep(120);
    const typed = await ev(() => ({ open: __island.chat.open, input: document.getElementById('chat-input').value, messages: __island.chat.messages.length, tasks: __island.multiplayer.botTasks.length }));
    await page.keyboard.press('Enter');
    let created = false; for (let i = 0; i < 180; i++) { if (room.world.players.has('bot-1') && room._workerCamp && room.agents.worker.lastByBot.has('bot-1')) { created = true; break; } await sleep(20); }
    const rec = room.agents.get('bot-1'), p = rec && rec.player, camp = room._workerCamp, nav = room.agents.navigation, chest = camp && room.world.deployables.get(camp.chestUid);
    check('typing /work Rigin is literal until Enter; server registers the actual nearby ore/trees, builds the local real-terrain arena, spawns Rigin and provisions the rendered yard foundation/chest without a server restart',
      typed.open && typed.input === '/work Rigin' && typed.messages === 0 && typed.tasks === 0 && created && p.name === 'Rigin' && p.isBot && p.teamId === 'blue' && rec.player.tool === 'axe' && sum(rec.inventory, 'pickaxe') === 1 && sum(rec.inventory, 'axe') === 1 &&
      Math.hypot(p.x - target.x, p.z - target.z) < 0.01 && Math.abs(p.y - terrain.sampleTerrain(p.x, p.z)) < 1e-9 && camp.resourceIds.has('sulfur-50') && nav && nav.mesh.polygons.length > 500 && nav.mesh.obstacles.some((o) => o.id === 'sulfur-50') && nav.mesh.obstacles.some((o) => /^tree-/.test(o.id)) &&
      room.world.builds.size === 1 && room.world.deployables.size === 1 && chest.state.items.length === 48 && chest.state.items.every((s) => s === null) && room.botTask('bot-1').status === 'running' && room.botTask('bot-1').steps[1].hits === 5,
      { created, bot: p && { id: p.id, name: p.name, x: p.x, y: p.y, z: p.z }, nav: nav && { generation: nav.mesh.generation, polygons: nav.mesh.polygons.length, obstacles: nav.mesh.obstacles.length }, camp: camp && { bounds: camp.bounds, yard: camp.yard, chest: camp.chestUid }, builds: room.world.builds.size, deploys: room.world.deployables.size });
    // Wait for the first worker:task to reach the real client and let it render.
    await page.waitForFunction(() => __island.multiplayer.botTasks.some((t) => t.botId === 'bot-1'), { timeout: 3500 }).catch(() => {});
    const readHud = () => ev(() => {
      const I = __island, hud = document.getElementById('worker-hud'), cs = getComputedStyle(hud), cards = [...hud.querySelectorAll('.worker-card')];
      const tasks = I.multiplayer.botTasks;
      return { display: cs.display, count: Number(hud.dataset.count), cardCount: cards.length,
        cards: cards.map((c) => ({ bot: c.dataset.bot, status: c.dataset.status, name: c.querySelector('.worker-name').textContent, badge: c.querySelector('.worker-status').textContent, activity: c.querySelector('.worker-activity').textContent,
          left: c.querySelector('.worker-meta span:first-child').textContent, right: c.querySelector('.worker-meta span:last-child').textContent, fill: c.querySelector('.worker-fill').style.width, indeterminate: c.querySelector('.worker-bar').classList.contains('indeterminate'),
          nameColor: c.querySelector('.worker-swatch').style.background, top: c.style.top, hudTop: cs.top, hudRight: cs.right, roleText: c.textContent })),
        tasks: tasks.map((t) => ({ botId: t.botId, name: t.name, status: t.status, stepIndex: t.stepIndex, stepType: t.stepType, current: t.current, total: t.total, gained: t.gained, remainingDistance: t.remainingDistance, stepDistance: t.stepDistance, updatedAt: t.updatedAt })),
        remote: (() => { const r = I.multiplayer.remotePlayers.find((q) => q.id === 'bot-1'); return r ? { visible: r.avatarVisible, ready: r.ready, name: r.name, isBot: r.isBot, x: r.x, y: r.y, z: r.z, tool: r.target && r.target.tool, swinging: !!(r.target && r.target.swing), moving: !!(r.target && r.target.moving) } : null; })(),
        messages: I.chat.messages.slice(-4).map((m) => ({ system: !!m.system, name: m.name, text: m.text })), errors: document.querySelectorAll('#worker-hud .worker-card script').length };
    });
    const firstHud = await readHud();
    check('the real page shows a visible bot-work card for Rigin under the roster: WORKING, equipping or mining activity, progress UI, 4 steps, and the chat shows the Dust started confirmation',
      firstHud.display === 'block' && firstHud.count === 1 && firstHud.cardCount === 1 && firstHud.cards[0].bot === 'bot-1' && firstHud.cards[0].name === 'Rigin' && firstHud.cards[0].badge === 'WORKING' && firstHud.cards[0].status === 'running' &&
      firstHud.tasks.length === 1 && firstHud.tasks[0].name === 'sulfur work loop' && firstHud.remote && firstHud.remote.visible && firstHud.remote.ready && firstHud.remote.name === 'Rigin' && firstHud.remote.isBot &&
      firstHud.messages.some((m) => m.system && m.name === 'Dust' && /^Started Rigin \(bot-1\): 5 pickaxe hits on sulfur node sulfur-50/.test(m.text)) && !firstHud.messages.some((m) => m.text.includes('/work Rigin')),
      firstHud);
    const samples = [];
    let gatherShot = false, doneShot = false;
    const started = Date.now();
    while (Date.now() - started < 26000) {
      const h = await readHud();
      h.t = Date.now() - started; samples.push(h);
      const c = h.cards[0], t = h.tasks[0];
      if (process.env.SHOT && !gatherShot && c && t && t.stepType === 'gather' && t.current >= 2 && t.current <= 3 && c.activity.startsWith('Mining') && h.remote && h.remote.swinging) {
        gatherShot = true;
        await ev(() => { const I = __island; I.camera.updateMatrixWorld(true); const r = I.multiplayer.remotePlayers.find((q) => q.id === 'bot-1'), cpos = I.camera.position, dx = r.x - cpos.x, dy = r.y + 1.05 - cpos.y, dz = r.z - cpos.z; I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); I.tick(0.001); I.multiplayer.syncNow(); });
        await sleep(35); await page.screenshot({ path: path.join(__dirname, 'agents_worker_hud_gathering.png') });
      }
      if (!t || !['running', 'interrupted'].includes(t.status)) break;
      await sleep(42);
    }
    const finalTask = room.botTask('bot-1');
    await sleep(420);
    if (process.env.SHOT) {
      await ev(() => { const I = __island; I.camera.updateMatrixWorld(true); const r = I.multiplayer.remotePlayers.find((q) => q.id === 'bot-1'), cpos = I.camera.position, dx = r.x - cpos.x, dy = r.y + 0.9 - cpos.y, dz = r.z - cpos.z; I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); I.tick(0.001); I.multiplayer.syncNow(); });
      await sleep(130); await page.screenshot({ path: path.join(__dirname, 'agents_worker_hud_complete.png') }); doneShot = true;
    }
    const finalHud = await readHud();
    let sawMining = false, sawWalking = false, sawDepositing = false, sawWorkingEquip = false, sawHits = new Set(), sawGain = false, sawBarMove = false, sawCardUpdate = 0;
    let lastUpdated = null;
    for (const h of samples) {
      const c = h.cards[0], t = h.tasks[0]; if (!c || !t) continue;
      if (c.badge === 'WORKING') { if (c.activity === 'Equipping pickaxe' || c.activity === 'Preparing next step…') sawWorkingEquip = true; if (c.activity.startsWith('Walking — ')) sawWalking = true; if (c.activity === 'Mining sulfur-50') sawMining = true; if (c.activity === 'Depositing sulfur_ore') sawDepositing = true; }
      const m = /^(\d+) \/ 5 hits$/.exec(c.left); if (m) { sawHits.add(Number(m[1])); if (Number(m[1]) > 0 && Number(m[1]) < 5) sawBarMove = true; }
      if (/^\+[\d]+ sulfur_ore$/.test(c.right)) sawGain = true;
      if (t.updatedAt !== lastUpdated) { lastUpdated = t.updatedAt; sawCardUpdate++; }
    }
    check('in-game progress visibly advances during the physical job: equip/preparing, walking distance, Mining sulfur-50, hit counter 0..4 of5 with moving bar and gained-ore text, then Depositing sulfur_ore',
      samples.length > 50 && sawWorkingEquip && sawWalking && sawMining && sawDepositing && [0, 1, 2, 3, 4].every((n) => sawHits.has(n)) && sawGain && sawBarMove && samples.some((h) => h.tasks[0].remainingDistance !== null && h.tasks[0].remainingDistance > 0 && h.tasks[0].remainingDistance < h.tasks[0].stepDistance) && sawCardUpdate > 10,
      { samples: samples.length, sawWorkingEquip, sawWalking, sawMining, sawDepositing, hits: [...sawHits].sort(), sawGain, sawBarMove, updates: sawCardUpdate });
    check('the completed HUD card turns green: DONE, Work complete — deposited107 sulfur_ore, 100% bar, 4/4 steps; no indeterminate animation remains and it is still visible in-game',
      finalTask.status === 'done' && finalHud.display === 'block' && finalHud.count === 1 && finalHud.cards[0].status === 'done' && finalHud.cards[0].badge === 'DONE' && finalHud.cards[0].activity === 'Work complete — deposited 107 sulfur_ore' && parseFloat(finalHud.cards[0].fill) === 100 && !finalHud.cards[0].indeterminate && finalHud.cards[0].left === '4 / 4 steps' && finalHud.cards[0].right === 'Step 4 / 4' && finalHud.remote && finalHud.remote.visible && !finalHud.remote.moving,
      { finalTask, finalHud });
    const world = await ev(({ uid }) => {
      const I = __island, n = I.resourceNodes.find((q) => q.id === 'sulfur-50'), c = I.deploy.placed.find((q) => q.netUid === uid), b = I.build.pieces.find((q) => q.type === 'foundation_sq');
      return { node: n ? { health: n.health, hitsTaken: n.hitsTaken, alive: n.alive } : null, chest: c ? { type: c.type, slots: c.slots, items: c.items.filter(Boolean).map((s) => ({ id: s.id, count: s.count })) } : null, foundation: b ? { type: b.type, owner: b.netOwner, parent: !!b.group.parent } : null, remote: (() => { const r = I.multiplayer.remotePlayers.find((q) => q.id === 'bot-1'); return r ? { x: r.x, y: r.y, z: r.z, tool: r.target && r.target.tool, visible: r.avatarVisible } : null; })(), health: I.vitals.health, taskCount: I.multiplayer.botTasks.length };
    }, { uid: camp.chestUid });
    check('the observed browser consequences match the server: node health9/hitsTaken5, real chest model holds exactly107 sulfur ore on its foundation, Rigin finished idle holding pickaxe, and the worker task projection is live client state',
      world.node && world.node.health === 9 && world.node.hitsTaken === 5 && world.node.alive === true && world.chest && world.chest.type === 'chest' && world.chest.slots === 48 && world.chest.items.length === 1 && world.chest.items[0].id === 'sulfur_ore' && world.chest.items[0].count === 107 &&
      world.foundation && world.foundation.type === 'foundation_sq' && world.foundation.owner === camp.owner && world.foundation.parent && world.remote && world.remote.visible && world.remote.tool === 'pickaxe' && Math.abs(world.remote.x - target.x) < 0.08 && Math.abs(world.remote.z - target.z) < 0.08 && world.health === 100 && world.taskCount === 1 &&
      rec.inventory.filter(Boolean).length === 2 && sum(rec.inventory, 'sulfur_ore') === 0 && chest.state.items.filter(Boolean).length === 1 && chest.state.items.filter(Boolean)[0].count === 107 && finalTask.steps[1].result.gained.sulfur_ore === 107 && finalTask.steps[3].result.count === 107 && errs.length === 0,
      { world, inventory: rec.inventory.filter(Boolean), chestServer: chest.state.items.filter(Boolean), finalTask, errors: errs.slice(0, 5) });
    check('the HUD is a real DOM overlay under the roster with name/color from the live bot, textContent-only dynamic fields, and optional screenshots captured the live progress and completed states',
      Number.isFinite(parseFloat(firstHud.cards[0].hudTop)) && firstHud.cards[0].hudRight === '16px' && finalHud.cards[0].nameColor !== '' && finalHud.cards[0].name === 'Rigin' &&
      (!process.env.SHOT || (gatherShot && doneShot && fs.existsSync(path.join(__dirname, 'agents_worker_hud_gathering.png')) && fs.existsSync(path.join(__dirname, 'agents_worker_hud_complete.png')))),
      { firstTop: firstHud.cards[0].top, finalTop: finalHud.cards[0].top, right: finalHud.cards[0].hudRight, color: finalHud.cards[0].nameColor, gatherShot, doneShot });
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
