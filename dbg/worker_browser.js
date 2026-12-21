'use strict';
// Phase 4 real-browser proof. Self-hosts an isolated persistence-free server,
// opens one real Edge observer at the actual nearest sulfur node, registers the
// page's real deterministic resource/tree locations in WorldView, bakes the
// actual terrain into the small Phase 3 arena, and lets a server-owned Miner
// complete equip -> four pickaxe hits -> return -> real chest deposit.
// Run: node dbg/worker_browser.js
// Optional evidence: $env:SHOT='1'; node dbg/worker_browser.js
const fs = require('fs');
const path = require('path');
const { createDustServer } = require('../server.js');
const terrain = require('../shared/terrain-height.js');
const rules = require('../shared/game-rules.js');
const config = require('../server/config.js');
const { foundationPoly } = require('../server/agents/actions.js');
const puppeteer = require('./virtual_input.js');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(detail); } })()));
}
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const sum = (items, id) => items.filter(Boolean).filter((s) => s.id === id).reduce((n, s) => n + s.count, 0);

(async () => {
  let server = null, browser = null;
  try {
    server = createDustServer({ persistence: false });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    const errs = []; page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    const roomName = 'workbr_' + Date.now();
    await page.goto('http://127.0.0.1:' + server.address().port + '/index.html?room=' + roomName + '&name=Observer', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && __island.multiplayer && __island.multiplayer.online === true && __island.vitals && __island.deploy && __island.resourceNodes && __island.trees', { timeout: 75000 });
    await sleep(350);
    const ev = (fn, arg) => page.evaluate(fn, arg);
    const room = server.dustRooms.get(roomName);
    const bounds = { minX: 138, maxX: 164, minZ: 24, maxZ: 46 };
    const worldInfo = await ev((bounds) => {
      const I = __island;
      return { observerId: I.multiplayer.id, terrainImpl: !!globalThis.DustTerrain && globalThis.DustTerrain.SEGMENTS === 320,
        terrainSamples: [[150.88, 34.31], [147, 38], [156, 38.5], [149.5, 41.5], [210.62, 115.06]].map(([x, z]) => ({ x, z, y: I.sampleTerrain(x, z) })),
        resources: I.resourceNodes.filter((n) => n.alive).map((n) => ({ id: n.id, type: n.type, x: n.x, y: n.y, z: n.z, radius: n.radius, scale: n.scale, health: n.health, hitsTaken: n.hitsTaken })),
        trees: I.trees.filter((t) => t.state === 'alive' && t.base.x >= bounds.minX - 4 && t.base.x <= bounds.maxX + 4 && t.base.z >= bounds.minZ - 4 && t.base.z <= bounds.maxZ + 4)
          .map((t) => ({ index: t.netIndex, x: t.base.x, y: t.base.y, z: t.base.z, radius: t.col.r, species: t.sp })),
        totalNodes: I.resourceNodes.length, totalTrees: I.trees.length };
    }, bounds);
    let maxTerrainDiff = 0; for (const s of worldInfo.terrainSamples) maxTerrainDiff = Math.max(maxTerrainDiff, Math.abs(s.y - terrain.sampleTerrain(s.x, s.z)));
    const node = worldInfo.resources.find((n) => n.id === 'sulfur-50');
    check('real browser world supplies the deterministic catalog and exact shared terrain heights; sulfur-50 is an actual alive sulfur ore node near the surface',
      worldInfo.terrainImpl && maxTerrainDiff === 0 && worldInfo.resources.length > 100 && worldInfo.totalTrees > 1000 && node && node.type === 'sulfur' && node.alive !== false && node.health === rules.RESOURCE_NODE_HITS && node.hitsTaken === 0 &&
      near(node.x, 150.88, 0.01) && near(node.z, 34.31, 0.01) && near(node.y, terrain.sampleTerrain(node.x, node.z), 0.01) && node.radius > 0.5,
      { maxTerrainDiff, node, totalNodes: worldInfo.totalNodes, trees: worldInfo.trees });
    check('the arena contains two real deterministic tree collider circles plus the real ore node; all are browser-derived, not invented for the worker',
      worldInfo.trees.length === 2 && worldInfo.trees.some((t) => t.index === 16035 && t.radius > 1.7) && worldInfo.trees.some((t) => t.index === 16242) && worldInfo.totalNodes > 100,
      worldInfo.trees);

    // Register actual deterministic entities on the authoritative view.
    const view = room.enableWorldView({ heightAt: terrain.sampleTerrain, perceptionRange: 25, resources: worldInfo.resources.map((n) => ({ id: n.id, type: n.type, x: n.x, y: n.y, z: n.z, radius: n.radius, scale: n.scale })), trees: worldInfo.trees });
    const worldNodesInBounds = worldInfo.resources.filter((n) => n.x > bounds.minX && n.x < bounds.maxX && n.z > bounds.minZ && n.z < bounds.maxZ);
    const obstacles = [...worldNodesInBounds.map((n) => ({ id: n.id, x: n.x, z: n.z, radius: n.radius })), ...worldInfo.trees.map((t) => ({ id: 'tree-' + t.index, x: t.x, z: t.z, radius: t.radius }))];
    const nav = room.enableNavigation({ bounds, cell: 1, heightAt: terrain.sampleTerrain, obstacles, agentRadius: 0.36, maxSlope: 1, maxSlideSlope: 1.8 });
    const mesh = nav.mesh, slopes = mesh.polygons.map((p) => p.slope);
    check('pasting real browser catalogs into WorldView and the small Phase 3 arena produces one walkable terrain mesh with real node/tree collider triangles carved out',
      view.resourceCatalog.size === worldInfo.resources.length && view.treeCatalog.size === 2 && worldNodesInBounds.length === 1 && mesh.polygons.length > 800 && mesh.polygons.every((p) => p.grade === 'walk') &&
      Math.min(...slopes) > 0.15 && Math.max(...slopes) < 0.35 && mesh.obstacles.length === obstacles.length &&
      obstacles.every((o) => mesh.polygons.every((p) => p.vertices.every((v) => Math.hypot(v.x - o.x, v.z - o.z) >= o.radius + mesh.agentRadius * 0.85 - 1e-9))),
      { polygons: mesh.polygons.length, slopes: [Math.min(...slopes), Math.max(...slopes)], obstacles, catalog: [view.resourceCatalog.size, view.treeCatalog.size] });

    // Move the real browser observer uphill to a static inspection vantage.
    const observer = { x: 149.5, z: 41.5 };
    await ev(({ x, z }) => { const I = __island; I.warp(x, z); I.tick(0.001); I.multiplayer.syncNow(); }, observer);
    for (let i = 0; i < 80 && !(Math.abs(room.world.players.get(worldInfo.observerId).x - observer.x) < 0.01); i++) await sleep(20);
    await ev(() => { const o = document.getElementById('overlay'); if (o) o.style.display = 'none'; });

    // Real structural fixture rendered through ordinary build:add/deploy:add:
    // foundation + chest live in authoritative world maps and in the browser.
    const chestPos = { x: 156, z: 38.5 }, start = { x: 147, z: 38 }, returnGoal = { x: 155, z: 37.5 };
    const ground = terrain.sampleTerrain(chestPos.x, chestPos.z), top = ground + 0.3, bottom = ground - 0.6;
    const owner = 'fixture-builder';
    const build = { uid: owner + ':b1', owner, nid: 1, type: 'foundation_sq', d: { type: 'foundation_sq', x: chestPos.x, z: chestPos.z, cx: chestPos.x, cz: chestPos.z, yaw: 0, poly: foundationPoly('foundation_sq', chestPos.x, chestPos.z, 0), top, bottom, minY: bottom, maxY: top } };
    room.world.builds.set(build.uid, build);
    room.broadcast({ t: 'build:add', ...build });
    const chestUid = 'yard-chest-phase4';
    const slots = new Array(config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows).fill(null);
    const chest = { uid: chestUid, owner, nid: 1, type: 'chest', data: { hostNid: 1, x: chestPos.x, z: chestPos.z, base: top, yaw: 0, supportType: 'foundation_sq' }, state: { items: slots }, updatedAt: Date.now() };
    room.world.deployables.set(chestUid, chest);
    room.broadcast({ t: 'deploy:add', uid: chestUid, owner, nid: chest.nid, type: 'chest', data: chest.data, state: { items: slots.map((s) => s && { ...s }) } });
    for (let i = 0; i < 120; i++) { if (await ev((uid) => __island.deploy.placed.some((q) => q.netUid === uid), chestUid)) break; await sleep(25); }
    const fixtureClient = await ev((uid) => { const I = __island, d = I.deploy.placed.find((q) => q.netUid === uid), b = I.build.pieces.find((q) => q.netUid === 'fixture-builder:b1'); return { chest: !!d && d.type === 'chest' && d.netOwner === 'fixture-builder' && d.items.filter(Boolean).length === 0 && d.slots === 48, foundation: !!b && b.type === 'foundation_sq' && b.netOwner === 'fixture-builder' }; }, chestUid);
    check('the physical chest fixture is rendered by the real browser through normal build:add and deploy:add on a sampled foundation; authoritative storage is the 48-slot server chest record',
      fixtureClient.chest && fixtureClient.foundation && chest.state.items.length === config.CHEST_GRIDS.chest.cols * config.CHEST_GRIDS.chest.rows && chest.state.items.every((s) => s === null), { fixtureClient, slots: chest.state.items.length, top });

    const startY = terrain.sampleTerrain(start.x, start.z);
    const bot = room.spawnBot({ id: 'bot-miner', name: 'Miner', teamId: 'blue', position: [start.x, startY, start.z], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] } });
    const rec = room.agents.get('bot-miner'), p = rec.player;
    await page.waitForFunction(() => { const r = __island.multiplayer.remotePlayers.find((q) => q.id === 'bot-miner'); return !!(r && r.ready && r.isBot && r.avatarVisible); }, { timeout: 6000 });
    const initialView = view.snapshot('bot-miner', { radius: 25 });
    const seenNode = initialView && initialView.resources.find((r) => r.id === 'sulfur-50'), seenTree = initialView && initialView.trees.find((r) => r.index === 16035), seenChest = initialView && initialView.containers.find((r) => r.uid === chestUid);
    check('WorldView reads the real live Room: after Miner spawns, its own observation sees the actual nearby sulfur node (full health/yield), real tree and empty authored chest at correct distances/timestamps',
      !!bot && !!initialView && seenNode && seenNode.type === 'sulfur' && near(seenNode.x, node.x, 1e-9) && near(seenNode.z, node.z, 1e-9) && seenNode.health === 14 && seenNode.hitsTaken === 0 && seenNode.alive && seenNode.remainingRewards.sulfur_ore === 300 && seenNode.visible && seenNode.observedAt === initialView.at &&
      seenTree && seenTree.index === 16035 && seenTree.health === 20 && seenTree.visible && seenChest && seenChest.type === 'chest' && seenChest.contents.length === 0 && seenChest.capacity === 48 && seenChest.visible,
      { view: initialView && { at: initialView.at, timestamp: initialView.timestamp, radius: initialView.radius, counts: initialView.counts }, seenNode, seenTree, seenChest });

    const look = async (id) => ev((id) => {
      const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.id === id); if (!r) return;
      I.camera.updateMatrixWorld(true); const c = I.camera.position, target = [r.x, r.y + 1.05, r.z];
      const dx = target[0] - c.x, dy = target[1] - c.y, dz = target[2] - c.z;
      I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); I.tick(0.001); I.multiplayer.syncNow();
    }, id);
    const plan = { name: 'Sulfur field loop', speed: 2.4, steps: [
      { type: 'equip', tool: 'pickaxe', label: 'Take pickaxe' },
      { type: 'gather', resourceId: 'sulfur-50', hits: 4, label: 'Mine four sulfur hits' },
      { type: 'goto', point: [returnGoal.x, 0, returnGoal.z], label: 'Return to yard' },
      { type: 'deposit', containerUid: chestUid, itemId: 'sulfur_ore', label: 'Store sulfur ore' },
    ] };
    const started = room.botRunScript('bot-miner', plan);
    check('Room.botRunScript starts the real replicated Miner on a four-step script; no bot AI test hook moves it or adds items',
      started.ok && started.runId === 'worker-1' && started.status === 'running' && started.name === 'Sulfur field loop' && started.steps === 4 && p.tool === 'axe' && sum(rec.inventory, 'sulfur_ore') === 0 && node.health === 14,
      { started, task: room.botTask('bot-miner') });
    const samples = [];
    let gatherShot = false, depositShot = false;
    const runStart = Date.now();
    while (Date.now() - runStart < 22000) {
      const task = room.botTask('bot-miner');
      if (task.status !== 'running') break;
      const remote = await ev((id) => { const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.id === id); return r ? { x: r.x, y: r.y, z: r.z, ready: r.ready, visible: r.avatarVisible, name: r.name, isBot: r.isBot, tool: r.target && r.target.tool, moving: !!(r.target && r.target.moving), swinging: !!(r.target && r.target.swing), animationMoving: !!(r.animation && r.animation.moving) } : null; }, 'bot-miner');
      const active = room.agents.actions.activeAction('bot-miner');
      samples.push({ t: Date.now() - runStart, stepIndex: task.stepIndex, stepType: task.steps[task.stepIndex] && task.steps[task.stepIndex].type, stepStatus: task.steps[task.stepIndex] && task.steps[task.stepIndex].status,
        sx: p.x, sy: p.y, sz: p.z, tool: p.tool, moving: p.moving, swing: p.swing && p.swing.tool === 'pickaxe' ? +p.swing.t.toFixed(2) : null,
        ore: sum(rec.inventory, 'sulfur_ore'), nodeHealth: room.world.resources.get('sulfur-50') ? room.world.resources.get('sulfur-50').health : 14, nodeHits: room.world.resources.get('sulfur-50') ? room.world.resources.get('sulfur-50').hitsTaken : 0,
        chestOre: sum(chest.state.items, 'sulfur_ore'), actionType: active && active.type, remote });
      if (process.env.SHOT && !gatherShot && active && active.type === 'gather' && p.swing && p.swing.t > 0.32) {
        gatherShot = true; await look('bot-miner'); await sleep(55); await page.screenshot({ path: path.join(__dirname, 'agents_phase4_worker_gather.png') });
      }
      await sleep(70);
    }
    const finalTask = room.botTask('bot-miner');
    await sleep(420); await look('bot-miner'); await sleep(110);
    if (process.env.SHOT) { await page.screenshot({ path: path.join(__dirname, 'agents_phase4_worker_deposit.png') }); depositShot = true; }
    const finalRemote = await ev((id) => { const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.id === id); return r ? { x: r.x, y: r.y, z: r.z, ready: r.ready, visible: r.avatarVisible, name: r.name, isBot: r.isBot, tool: r.target && r.target.tool, moving: !!(r.target && r.target.moving), speed: r.target && r.target.speed, ndc: (() => { const V = r.model.position.clone(); V.y += 1; V.project(I.camera); return [V.x, V.y, V.z]; })() } : null; }, 'bot-miner');
    const liveNode = room.world.resources.get('sulfur-50'), finalChest = chest.state.items.filter(Boolean);
    let maxStep = 0, totalMoved = 0, maxYerr = 0, movingSamples = 0, toolSamples = 0, swingSamples = 0, remoteMoving = 0, sawAllNodeHits = new Set(), sawIntermediateOre = new Set(), chestBeforeFinal = true, prev = null;
    let prevStopAt = null;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      maxYerr = Math.max(maxYerr, Math.abs(s.sy - terrain.sampleTerrain(s.sx, s.sz)));
      if (s.moving) movingSamples++; if (s.tool === 'pickaxe') toolSamples++; if (s.swing !== null) swingSamples++; if (s.remote && s.remote.moving) remoteMoving++;
      if (s.stepType === 'gather' && s.stepStatus === 'in_progress') { if ([13, 12, 11, 10].includes(s.nodeHealth)) sawAllNodeHits.add(s.nodeHealth); if ([21, 42, 64, 85].includes(s.ore)) sawIntermediateOre.add(s.ore); }
      if (s.stepIndex < 3 && s.chestOre !== 0) chestBeforeFinal = false;
      if (s.remote) { if (s.remote.name !== 'Miner' || !s.remote.isBot || !s.remote.ready || !s.remote.visible) maxYerr = Infinity; }
      if (prev && s.stepIndex === prev.stepIndex && s.stepIndex < 3) { const stepDist = Math.hypot(s.sx - prev.sx, s.sz - prev.sz); maxStep = Math.max(maxStep, stepDist); totalMoved += stepDist; }
      prev = s;
    }
    check('the live 20 Hz server clock ran the whole loop: samples show equip -> pickaxe held -> four real swings with ore rising 21/42/64/85 and node health 14→10 -> return route -> deposit; no chest ore before the deposit step',
      finalTask.status === 'done' && finalTask.reason === null && finalTask.stepIndex === 4 && stepTypes(finalTask).join(',') === 'equip:done,gather:done,goto:done,deposit:done' && samples.length > 50 && movingSamples > 20 && toolSamples > 30 && swingSamples > 0 &&
      sawAllNodeHits.size === 4 && sawIntermediateOre.size === 4 && chestBeforeFinal && samples.some((s) => s.stepIndex === 2 && s.moving) && samples.some((s) => s.stepIndex === 0 && s.actionType === 'equip'),
      { finalTask, samples: samples.length, movingSamples, toolSamples, swingSamples, hits: [...sawAllNodeHits], ore: [...sawIntermediateOre], chestBeforeFinal });
    check('the browser consequence is real and conserved: server node is at 10/14 hitsTaken4; Miner ends with only tools and zero ore at the yard goto point; the actual chest holds exactly 85 sulfur ore gathered by four physical hits',
      finalTask.steps[1].result.gained.sulfur_ore === 85 && finalTask.steps[1].result.hits === 4 && finalTask.steps[1].result.depleted === false && finalTask.steps[3].result.count === 85 && liveNode.health === 10 && liveNode.hitsTaken === 4 && liveNode.alive &&
      sum(rec.inventory, 'sulfur_ore') === 0 && sum(rec.inventory, 'axe') === 1 && sum(rec.inventory, 'pickaxe') === 1 && p.tool === 'pickaxe' && finalChest.length === 1 && finalChest[0].id === 'sulfur_ore' && finalChest[0].count === 85 &&
      near(p.x, returnGoal.x, 0.03) && near(p.z, returnGoal.z, 0.03) && Math.abs(p.y - terrain.sampleTerrain(p.x, p.z)) < 1e-9 && !p.moving && p.speed === 0,
      { resultGather: finalTask.steps[1].result, resultDeposit: finalTask.steps[3].result, liveNode, inventory: rec.inventory.filter(Boolean), chest: finalChest, pos: [p.x, p.y, p.z] });
    check('the observed server motion follows the real terrain height at every sample, is bounded by walking speed (no teleport), reports moving/tool/swing through the normal player pose, and stops idle',
      maxYerr < 1e-9 && maxStep > 0.08 && maxStep < 0.75 && totalMoved > 7.5 && samples.some((s) => s.moving && s.tool === 'pickaxe') && samples.some((s) => s.swing !== null) && finalTask.endedAt >= samples[samples.length - 1].t - 150,
      { maxYerr, maxStep, totalMoved, finalEndedAt: finalTask.endedAt, previous: samples[samples.length - 1] });
    const clientFinal = await ev(({ id, uid }) => {
      const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.id === id), c = I.deploy.placed.find((q) => q.netUid === uid), n = I.resourceNodes.find((q) => q.id === 'sulfur-50');
      return { remote: r ? { tool: r.target && r.target.tool, moving: !!(r.target && r.target.moving), speed: r.target && r.target.speed } : null,
        chest: c ? { occupied: c.items.filter(Boolean).map((s) => ({ id: s.id, count: s.count })), slots: c.slots } : null,
        node: n ? { health: n.health, hitsTaken: n.hitsTaken, alive: n.alive } : null,
        roster: [...document.querySelectorAll('#mp-players .mp-player')].map((e) => ({ text: e.textContent.replace(/\s+/g, ' ').trim(), entity: e.dataset.entity || 'human', team: e.dataset.team || null })) };
    }, { id: 'bot-miner', uid: chestUid });
    check('the real browser replicated every consequence through ordinary gameplay messages: Miner has pickaxe held, resource node dropped to health10/hitsTaken4, chest model shows 85 sulfur ore, roster shows Miner BOT · BLUE and observer stayed healthy',
      finalRemote && finalRemote.visible && finalRemote.ready && finalRemote.name === 'Miner' && finalRemote.isBot && !finalRemote.moving && finalRemote.speed === 0 && finalRemote.tool === 'pickaxe' && finalRemote.ndc.every((v) => Math.abs(v) <= 1) &&
      clientFinal.remote && clientFinal.remote.tool === 'pickaxe' && !clientFinal.remote.moving && clientFinal.node && clientFinal.node.health === 10 && clientFinal.node.hitsTaken === 4 && clientFinal.node.alive === true &&
      clientFinal.chest && clientFinal.chest.slots === 48 && clientFinal.chest.occupied.length === 1 && clientFinal.chest.occupied[0].id === 'sulfur_ore' && clientFinal.chest.occupied[0].count === 85 &&
      clientFinal.roster.some((r) => r.entity === 'bot' && r.team === 'blue' && r.text.includes('Miner') && /BOT · BLUE/i.test(r.text)) && clientFinal.roster.length === 2 && errs.length === 0 && (await ev(() => __island.vitals.health)) === 100,
      { finalRemote, clientFinal, errors: errs.slice(0, 5) });
    check('browser observation actually saw the remote walking body, swinging pickaxe and authoritative result (not only end-state server data); screenshots were captured for inspection when requested',
      remoteMoving > 10 && samples.some((s) => s.remote && s.remote.swinging) && samples.some((s) => s.remote && s.remote.tool === 'pickaxe') && samples.every((s) => s.remote && s.remote.visible && s.remote.ready) &&
      (!process.env.SHOT || (gatherShot && depositShot && fs.existsSync(path.join(__dirname, 'agents_phase4_worker_gather.png')) && fs.existsSync(path.join(__dirname, 'agents_phase4_worker_deposit.png')))),
      { remoteMoving, swingingSamples: samples.filter((s) => s.remote && s.remote.swinging).length, gatherShot, depositShot, errors: errs.slice(0, 5) });
    check('no persistence or test-only direct inventory/node writes occurred during the run: all item/world effects came through ActionRuntime messages/actions; memory and worker state are absent from exported durable agent data',
      !JSON.stringify(room.exportState().agents).includes('worker-1') && room.agents.worker.stats.completed === 1 && room.agents.worker.stats.actions === 6 && room.agents.worker.stats.navs === 2 && room.messages === undefined,
      { workerStats: room.agents.worker.stats, navStats: room.agents.navigation.stats });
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

function stepTypes(task) { return task.steps.map((s) => s.type + ':' + s.status); }
