'use strict';
// Real-Edge Slice E check: a real browser client sees two ordinary bot teams,
// its operator types `/strategy auto blue on`, the group builds beliefs from
// real LOS, equips from its own real chest, raids the red base, kills the
// defender and carries the actual container loot home. The browser DOM shows
// the typed `/strategy status blue` report; zero page errors.
// Run: node dbg/slice_e_browser.js (uses an in-process ephemeral server)
const fs = require('fs');
const { createDustServer } = require('../server.js');
const puppeteer = require('../dbg/virtual_input.js');
const baseBlueprints = require('../server/base-blueprints');
const construction = require('../server/agents/construction');
const terrain = require('../shared/terrain-height');
const rules = require('../shared/game-rules');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fillChest(chest, stacks) {
  const slots = chest.state && Array.isArray(chest.state.items) ? chest.state.items : [];
  for (let i = 0; i < slots.length; i++) slots[i] = null;
  let i = 0;
  for (const [id, count] of stacks) {
    let left = count, max = (rules.ITEMS[id] && rules.ITEMS[id].stack) || 1;
    while (left > 0 && i < slots.length) { const take = Math.min(left, max); slots[i++] = { id, count: take }; left -= take; }
  }
  chest.state = { items: slots };
}
function placeBase(room, owner, x, z, seed, baseY) {
  const blueprint = baseBlueprints.generateCompactBlueprint(seed);
  if (baseY === undefined) {
    const level = construction.resolveBlueprintLevel(blueprint, { x, z, yaw: 0 }, terrain.sampleTerrain);
    if (!level.ok) throw new Error('fixture base level not player-legal: ' + level.reason);
    baseY = level.baseY;
  }
  const made = baseBlueprints.materializeBlueprint(blueprint, { x, z, yaw: 0, baseY, owner, installId: owner });
  for (const rec of made.builds) room.world.builds.set(rec.uid, rec);
  for (const d of made.deployables) room.world.deployables.set(d.uid, d);
  return {
    chest: made.deployables.find((d) => d.type === 'chest' || d.type === 'small_chest'),
    furnace: made.deployables.find((d) => d.type === 'furnace'),
  };
}

(async () => {
  let server = null, browser = null;
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 7000); } catch (e) { return String(detail); } })())); };
  try {
    server = createDustServer({ persistence: false });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 600000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const port = server.address().port;
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    const roomName = 'slice_e_' + Date.now();
    await page.goto('http://127.0.0.1:' + port + '/index.html?room=' + roomName + '&name=SETester', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && __island.multiplayer && __island.multiplayer.online === true', { timeout: 90000 });
    const room = server.dustRooms.get(roomName);
    if (!room) throw new Error('room missing after join');
    // Fixture: two real, materialized compact bases on gentle real terrain pads
    // plus real bot actors. The strategy still has to perceive, equip from the
    // physical chest, raid and loot through its ordinary runtime paths.
    const B = { x: 1416, z: 552 }, R = { x: 1416, z: 528 };
    const by = construction.resolveBlueprintLevel(baseBlueprints.generateCompactBlueprint('slice-e-browser-blue'), { x: B.x, z: B.z, yaw: 0 }, terrain.sampleTerrain);
    const rl = construction.resolveBlueprintLevel(baseBlueprints.generateCompactBlueprint('slice-e-browser-red'), { x: R.x, z: R.z, yaw: 0 }, terrain.sampleTerrain);
    if (!by.ok || !rl.ok) throw new Error('fixture pads are not player-legal');
    const blueY = by.baseY, redY = rl.baseY;
    const home = placeBase(room, 'blue-1', B.x, B.z, 'slice-e-browser-blue', blueY);
    const target = placeBase(room, 'red-1', R.x, R.z, 'slice-e-browser-red', redY);
    fillChest(home.chest, [['uzi', 2], ['9mm_bullets', 8]]);
    fillChest(target.chest, [['metal', 20], ['high_quality_metal', 5]]);
    room.spawnBot({ id: 'blue-1', name: 'Blue One', teamId: 'blue', position: [B.x + 1.6, blueY, B.z - 1.5], loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }, { id: 'torch', count: 1 }] } });
    room.spawnBot({ id: 'blue-2', name: 'Blue Two', teamId: 'blue', position: [B.x + 2.4, blueY, B.z - 1.1], loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }, { id: 'torch', count: 1 }] } });
    room.spawnBot({ id: 'red-1', name: 'Red One', teamId: 'red', position: [R.x + 1.5, redY, R.z - 1.5], loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }] } });
    room.agents.strategy.registerBase('blue', { x: B.x, y: blueY, z: B.z, chestUid: home.chest.uid, furnaceUid: home.furnace && home.furnace.uid });
    // Replicate the fixture through the ordinary live messages so the real
    // client renders the two bases and all bot actors without a reload (a
    // reload would evict the room when its last client reconnects).
    for (const rec of room.world.builds.values()) room.broadcast({ t: 'build:add', ...rec });
    for (const rec of room.world.deployables.values()) {
      room.broadcast({ t: 'deploy:add', uid: rec.uid, owner: rec.owner, nid: rec.nid, type: rec.type, data: rec.data,
        ...(rec.type === 'furnace' ? { state: rec.state } : {}),
        ...(rec.type === 'chest' || rec.type === 'small_chest' ? { state: { items: rec.state && rec.state.items ? rec.state.items.map((s) => s && { ...s }) : [] } } : {}),
        ...(rec.type === 'tool_cupboard' ? { authorized: rec.authorized || [] } : {}) });
    }
    await sleep(900);
    await page.evaluate(() => { const o = document.getElementById('overlay'); if (o) o.style.display = 'none'; });
    await page.bringToFront(); await page.mouse.click(640, 360); await sleep(300);
    async function say(text) { await page.keyboard.press('KeyT'); await sleep(180); await page.keyboard.type(text); await sleep(120); await page.keyboard.press('Enter'); }
    await say('/strategy auto blue on');
    await sleep(900);
    const g = room.agents.strategy.groups.get('blue');
    const chat1 = await page.evaluate(() => { const el = document.getElementById('chat-log'); return el ? el.textContent || '' : ''; });
    check('typed `/strategy auto blue on` reaches the real server from the browser and enables the blue group (auto flag + no page errors)',
      !!g && g.enabled === true && g.auto === true && /Strategy auto ON for team blue/.test(chat1), { group: g && { enabled: g.enabled, auto: g.auto, members: room.agents.strategy.members('blue').length }, chat: chat1.slice(-500), errs: errs.slice(0, 4) });
    // Wait for the real-time raid to finish.
    let completed = false;
    for (let waited = 0; waited < 180000; waited += 500) {
      if (g.history.some((h) => h.type === 'raid_complete')) { completed = true; break; }
      await sleep(500);
    }
    const m = room.agents.missions && room.agents.missions.list().find((x) => x.id.startsWith('strategy-raid-'));
    const homeItems = home.chest.state.items.filter(Boolean).map((s) => s.id + ':' + s.count).sort();
    const targetLeft = target.chest.state.items.filter(Boolean);
    check('the real browser session lets the adaptive raid run in real time to a real mission complete: defender dead, target chest emptied and metal/HQM physically in the blue chest',
      completed && m && m.status === 'complete' && !room.agents.get('red-1') && targetLeft.length === 0 && homeItems.includes('metal:20') && homeItems.includes('high_quality_metal:5'),
      { completed, mission: m && { id: m.id, status: m.status, phase: m.phase, failure: m.failureReason, history: m.history.slice(-8) }, homeItems, targetLeft, hist: g.history.slice(-10) });
    await say('/strategy status blue');
    await sleep(450);
    const domText = await page.evaluate(() => { const el = document.getElementById('chat-log'); return el ? el.textContent || '' : ''; });
    const at = domText.lastIndexOf('Strategy [blue]:');
    const statusText = at >= 0 ? domText.slice(at).trim().slice(0, 1600) : '';
    const pageInfo = await page.evaluate(() => {
      const I = __island;
      return { pieces: (I.build.pieces || []).length, placed: (I.deploy.placed || []).length,
        bots: (I.multiplayer.remotePlayers || []).filter((r) => r.isBot).map((r) => ({ id: r.botId || r.id, alive: r.alive })),
        online: I.multiplayer.online, chat: !!document.getElementById('chat-log') };
    });
    check('typed `/strategy status blue` renders the live Slice E report in the real chat DOM (strategy/group, beliefs, last decision) and the client still renders the bot bases/actors with zero page errors',
      at >= 0 && /Strategy \[blue\]: auto ON/.test(statusText) && /Beliefs:/.test(statusText) && /Last decision:/.test(statusText) && pageInfo.pieces >= 20 && pageInfo.placed >= 10 && pageInfo.bots.length >= 2 && pageInfo.online && errs.length === 0,
      { statusText, pageInfo, errs: errs.slice(0, 8), domTail: domText.slice(-2600) });
    try { fs.mkdirSync('.qwen', { recursive: true }); await page.screenshot({ path: '.qwen/slice_e_browser.png' }); } catch (e) {}
    await page.close();
  } catch (e) {
    check('browser probe completed without unexpected exception', false, e && e.stack || String(e));
  } finally {
    try { if (browser) await browser.close(); } catch (e) {}
    try { if (server) await new Promise((r) => server.close(r)); } catch (e) {}
  }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
