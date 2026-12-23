'use strict';
// Real-Edge Slice B check: use a normal `/spawnbot` starter bot followed by
// `/buildrequest hut` at an ordinary room's real terrain, then watch that one
// tools-only bot (actually rendered and replicated to the browser) choose work
// orders, gather real scene trees/ore, craft, haul and build the generated hut.
// No base is materialised or stocked, and the request never spawns a builder.
// `/buildstatus` is typed mid-build for live detail.
// The all-Wood economy needs no smelt; after completion the builder must be
// able to walk out of its 1x1 hut (the closed-door clearance regression).
// The server ticks happen in real time, so this probe takes ~3 minutes.
// Run: node dbg/construction_b_browser.js
const fs = require('fs');
const { createDustServer } = require('../server.js');
const puppeteer = require('../dbg/virtual_input.js');
const blueprints = require('../server/base-blueprints');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const storageCounts = (rec) => { const out = {}; const items = rec && rec.state && Array.isArray(rec.state.items) ? rec.state.items : []; for (const s of items) if (s && s.id && s.count > 0) out[s.id] = (out[s.id] || 0) + s.count; return out; };

(async () => {
  let server = null, browser = null;
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + JSON.stringify(detail).slice(0, 6000))); };
  try {
    server = createDustServer({ persistence: false });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const port = server.address().port;
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    const roomName = 'buildrequest_' + Date.now();
    await page.goto('http://127.0.0.1:' + port + '/index.html?room=' + roomName + '&name=BuildTester', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && __island.multiplayer && __island.multiplayer.online === true && __island.chat && __island.build && __island.deploy && __island.trees && __island.resourceNodes', { timeout: 90000 });
    await page.evaluate(() => { const o = document.getElementById('overlay'); if (o) o.style.display = 'none'; });
    await page.bringToFront(); await page.mouse.click(640, 360); await sleep(400);
    const room = server.dustRooms.get(roomName);
    if (!room) throw new Error('room missing after join');
    async function aimAt(tx, tz) {
      await page.evaluate(async ({ tx, tz }) => {
        const I = __island, gy = I.groundAt(tx, tz), c = I.camera.position, dx = tx - c.x, dy = gy - c.y, dz = tz - c.z;
        I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); I.tick(0.01); I.camera.updateMatrixWorld(true); I.multiplayer.syncNow();
        await new Promise((r) => setTimeout(r, 260));
      }, { tx, tz });
    }
    async function say(text) { await page.keyboard.press('KeyT'); await sleep(180); await page.keyboard.type(text); await sleep(120); await page.keyboard.press('Enter'); }
    async function waitFor(fn, ms, step = 100) { for (let waited = 0; waited < ms; waited += step) { if (await fn()) return true; await sleep(step); } return false; }
    const lastChat = () => { const lg = room.chatLog || []; return lg.length ? lg[lg.length - 1].text || '' : ''; };

    // Ask the browser's own deterministic rendered scene where trees + stone + metal are knowable.
    const candidates = await page.evaluate(() => {
      const I = window.__island; const rs = (I.resourceNodes || []).filter((n) => n && n.alive !== false), ts = (I.trees || []).filter((t) => t && t.state === 'alive');
      const out = [];
      const angles = [0, Math.PI / 2, Math.PI, -Math.PI / 2, Math.PI / 4, -Math.PI / 4, 3 * Math.PI / 4, -3 * Math.PI / 4];
      for (const s of rs.filter((n) => n.type === 'stone')) for (const a of angles) for (const d of [4.4, 5.8]) {
        const x = s.x + Math.cos(a) * d, z = s.z + Math.sin(a) * d, y = I.sampleTerrain(x, z);
        if (!(y > 0.4)) continue;
        if (rs.some((n) => n !== s && Math.hypot(n.x - x, n.z - z) < 3.2)) continue;
        if (ts.some((t) => Math.hypot(t.base.x - x, t.base.z - z) < 3.2)) continue;
        const metal = rs.filter((n) => n.type === 'metal' && Math.hypot(n.x - x, n.z - z) <= 52).sort((p, q) => Math.hypot(p.x - x, p.z - z) - Math.hypot(q.x - x, q.z - z))[0];
        const tree = ts.filter((t) => Math.hypot(t.base.x - x, t.base.z - z) <= 60).sort((p, q) => Math.hypot(p.base.x - x, p.base.z - z) - Math.hypot(q.base.x - x, q.base.z - z))[0];
        if (!metal || !tree) continue;
        const pts = [[1.6, 1.6], [-1.6, 1.6], [1.6, -1.6], [-1.6, -1.6], [2.2, 0], [-2.2, 0], [0, 2.2], [0, -2.2], [0, 6.5], [-3, 6.5], [3, 6.5]];
        const hs = pts.map(([dx, dz]) => I.sampleTerrain(x + dx, z + dz));
        if (hs.some((h) => !(h > 0.4))) continue;
        const range = Math.max(...hs.slice(0, 8)) - Math.min(...hs.slice(0, 8));
        if (range > 0.55) continue;
        out.push({ x, y, z, range, metal: metal.id, tree: tree.netIndex, score: Math.hypot(metal.x - x, metal.z - z) + Math.hypot(tree.base.x - x, tree.base.z - z) + range * 8 });
      }
      out.sort((a, b) => a.score - b.score);
      return out.slice(0, 18);
    });
    check('real browser scene offers candidate open dry spots within reach of a known live tree, stone node and metal node (the client reports its own rendered deterministic scenery; Slice B provisioned knowledge, not discovery)', candidates.length > 0, { count: candidates.length, first: candidates[0] });

    let spawnedBot = null, startedSite = null, cand = null, attempts = [];
    for (const c of candidates) {
      await page.evaluate(async ({ x, z }) => { const I = __island; I.warp(x, z + 6.5); I.tick(0.01); I.multiplayer.syncNow(); await new Promise((r) => setTimeout(r, 320)); }, c);
      await aimAt(c.x, c.z);
      if (!spawnedBot) {
        await say('/spawnbot Slice Builder');
        const spawned = await waitFor(() => room.agents.bots.size === 1 && (room.agents.get('bot-1') || {}).player && room.agents.get('bot-1').player.ready, 3500, 120);
        if (!spawned) { attempts.push({ stage: 'spawnbot', c, reply: lastChat() }); continue; }
        spawnedBot = room.agents.get('bot-1');
      }
      const before = (room.chatLog || []).length;
      const botsBeforeRequest = room.agents.bots.size;
      await say('/buildrequest hut b-browser');
      const ok = await waitFor(() => room.agents.constructions.list().length > 0, 3600, 120);
      if (ok) { startedSite = room.agents.constructions.list().slice(-1)[0]; cand = { ...c, spawnTarget: [spawnedBot.player.x, spawnedBot.player.y, spawnedBot.player.z] }; break; }
      attempts.push({ c, reply: lastChat(), before, botsBeforeRequest });
    }
    if (!spawnedBot || !startedSite) throw new Error('no /spawnbot + /buildrequest candidate accepted: ' + JSON.stringify(attempts.slice(-3)));
    const started = { siteId: startedSite.id, botId: startedSite.owner, style: startedSite.blueprint.style, seed: startedSite.blueprint.seed };
    const siteId = started.siteId, botId = started.botId;
    const initSnap = room.getConstructionSite(siteId), initBot = room.agents.get(botId);
    const initInv = initBot.inventory.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');
    const initPage = await page.evaluate(() => ({ pieces: __island.build.pieces.length, placed: __island.deploy.placed.length }));
    check('B1 typed `/spawnbot Slice Builder` creates exactly one ordinary starter bot carrying axe + pickaxe, then typed `/buildrequest hut b-browser` assigns that SAME bot a generated hut target on real terrain: request spawns no second bot and materialises/stocks nothing; zero builds/deployables/baseBlueprints, ledger fully planned, browser has rendered no target pieces',
      spawnedBot && spawnedBot.id === botId && room.agents.bots.size === 1 && initSnap && initSnap.origin === 'buildrequest' && initSnap.temporary === false && initSnap.status === 'active' && initSnap.progress.partsInstalled === 0 && initSnap.progress.slotsInstalled === 0 && initSnap.progress.partsTotal === 6 && initSnap.progress.slotsTotal === 3 && initInv === 'axe:1,pickaxe:1' && room.world.builds.size === 0 && room.world.deployables.size === 0 && room.baseBlueprints.length === 0 && initPage.pieces === 0 && initPage.placed === 0 && initSnap.style === 'hut',
      { started, botId, botCount: room.agents.bots.size, initSnap: initSnap && { status: initSnap.status, origin: initSnap.origin, temporary: initSnap.temporary, progress: initSnap.progress, placement: initSnap.placement, required: initSnap.ledger.required.rawNeeds, sources: initSnap.sources }, initInv, initPage, attempts: attempts.length });

    const saw = { gather: false, craft: false, smelt: false, deliver: false, install_part: false, install_slot: false };
    let maxBuilds = 0, maxDeploys = 0, maxDelivered = 0, maxParts = 0, statusText = '', statusSaid = false, lastFailCount = 0, polled = 0, renderedMid = 0, idlePolls = 0;
    const t0 = Date.now(); let snap = room.getConstructionSite(siteId);
    while (Date.now() - t0 < 420000) {
      snap = room.getConstructionSite(siteId); if (!snap) break;
      for (const c of snap.ledger.claims) saw[c.kind] = true;
      maxBuilds = Math.max(maxBuilds, room.world.builds.size); maxDeploys = Math.max(maxDeploys, room.world.deployables.size);
      maxDelivered = Math.max(maxDelivered, Object.values(snap.ledger.delivered || {}).reduce((a, b) => a + b, 0));
      maxParts = Math.max(maxParts, snap.progress.partsInstalled);
      if (snap.status === 'active' && snap.ledger.claims.length === 0) idlePolls++; else idlePolls = 0;
      if (idlePolls > 80) break; // ~12 s with an active site and no claimed order => stalled dispatcher
      // Do browser-evaluated checks only while the worker is stationary in a
      // long timed action (smelt/craft) when the server tick is light. During
      // live walking every scenery-catalog sync can trigger an expensive
      // terrain+overlay replan on the same Node event loop as CDP; polling the
      // page then can time out even though the build is progressing.
      if (!statusSaid && snap.progress.partsInstalled >= 3 && snap.ledger.claims.some((c) => c.kind === 'smelt' || c.kind === 'craft')) {
        renderedMid = Math.max(renderedMid, await page.evaluate(() => __island.build.pieces.length));
        await say('/buildstatus ' + siteId); await sleep(360);
        // systemMessage(room, client, ...) is a private reply (not room.chatLog);
        // the real browser renders it into #chat-log, so read what the player sees.
        const domText = await page.evaluate(() => { const el = document.getElementById('chat-log'); return el ? el.textContent || '' : ''; });
        const at = domText.lastIndexOf('Construction build-');
        if (at >= 0 && /pieces \d+\/6/.test(domText.slice(at))) { statusText = domText.slice(at).trim(); statusSaid = true; }
      }
      polled++;
      if (snap.status === 'complete') break;
      await sleep(140);
    }
    if (snap.status !== 'complete') {
      // Node-side diagnostic only (no browser evaluate, so it works even if
      // the renderer is busy). Captures the exact dispatch/preflight state.
      try {
        const rt = room.agents.constructions, st = rt.get(siteId), ownerD = room.agents.get(botId), p = ownerD.player;
        const missingSlots = st.blueprint.slots.filter((sl) => sl.required && st.ledger.slots[sl.id] && st.ledger.slots[sl.id].state !== 'installed');
        const diag = { status: snap.status, progress: snap.progress, stats: snap.stats, delivered: snap.ledger.delivered, carried: snap.ledger.carried, navBlocks: snap.ledger.navigationBlocks, lastError: snap.ledger.lastError, skipUntil: st.ledger.skipUntil, failures: snap.ledger.failures.slice(-3), owner: { x: p.x, y: p.y, z: p.z, onGround: p.onGround, tool: p.tool, health: p.health }, missingSlots: missingSlots.map((sl) => sl.id), slots: snap.ledger.slots, parts: snap.ledger.parts, checks: [] };
        const overlay = room.getTerrainObstacleOverlay(), world = room.getNavWorld();
        const from = { x: p.x, y: p.y, z: p.z };
        const probeGoal = { x: st.placement.x, z: st.placement.z, y: st.placement.baseY };
        const path = world.findPath(from, probeGoal, { overlay, botId, autoDoors: true });
        diag.pathToEntrance = path.ok ? { ok: true, goal: path.goal } : { ok: false, reason: path.reason };
        for (const sl of missingSlots) {
          const wp = rt._expectedSlot(st, sl), type = sl.accepts[0];
          const chestRec = st.ledger.deliveredUid ? room.world.deployables.get(st.ledger.deliveredUid) : null;
          const withdraw = rt._withdrawPlan(ownerD, { [type]: 1 }, rt._siteChests(st));
          let pick = null;
          try {
            const door = type === 'door', point = door ? [wp.x, wp.base + 1, wp.z] : [wp.x, wp.base + 0.5, wp.z];
            const reach = door ? 4.0 : 8.0, standoff = door ? 1.7 : 1.6, radius = type === 'chest' ? 0.75 : (type === 'small_chest' || type === 'furnace' ? 0.5 : 0.3);
            pick = rt._preflight(ownerD, wp.x, wp.z, point, reach, standoff, wp.base, { minSelfDist: (door ? 0.3 : radius) + 0.35 });
          } catch (e) { pick = { error: e.message }; }
          diag.checks.push({ slot: sl.id, type, wp, chestUid: st.ledger.deliveredUid, chestExists: !!chestRec, chestCountType: chestRec ? (storageCounts(chestRec)[type] || 0) : 0, withdrawOK: !!withdraw, preflight: pick });
        }
        diag.skip = st.ledger.skipUntil;
        fs.writeFileSync('.qwen/tmp/browser_fail_diag.json', JSON.stringify(diag, null, 2));
        console.log('NODE_DIAG', JSON.stringify(diag).slice(0, 2200));
      } catch (e) { console.log('NODE_DIAG_ERR', e.stack); }
    }
    const snapF = room.getConstructionSite(siteId);
    check('B2 the real-time ordinary room drives the same tools-only hut to complete through real work orders (gather/craft/deliver/install_part/install_slot; all-Wood = no smelt): ledger 6/6 pieces and 3/3 required deployables, all real world records owned by the builder, zero materialisation',
      snapF && snapF.status === 'complete' && snapF.progress.partsInstalled === 6 && snapF.progress.slotsInstalled === 3 && snapF.ledger.claims.length === 0 && saw.gather && saw.craft && !saw.smelt && saw.deliver && saw.install_part && saw.install_slot && maxDelivered > 0 && maxParts >= 6 && maxBuilds <= 6 && maxDeploys <= 3 &&
      room.world.builds.size === 6 && room.world.deployables.size === 3 && [...room.world.builds.values()].every((b) => b.owner === botId) && [...room.world.deployables.values()].every((d) => d.owner === botId) && room.baseBlueprints.length === 0 && snapF.stats.ordersFailed === 0 && snapF.stats.ordersDone === snapF.stats.ordersStarted,
      { elapsedMs: Date.now() - t0, polled, snap: snapF && { status: snapF.status, progress: snapF.progress, stats: snapF.stats, delivered: snapF.ledger.delivered, failures: snapF.ledger.failures, lastError: snapF.ledger.lastError }, saw, maxBuilds, maxDeploys, maxDelivered, maxParts, worldBuilds: room.world.builds.size, worldDeploys: room.world.deployables.size, baseBlueprints: room.baseBlueprints.length });
    check('B3 typed `/buildstatus` during the build returns the live ledger text: site/style, pieces count, carried stock and current work order or wait reason; the browser has received live replicated pieces before completion',
      statusSaid && /Construction /.test(statusText) && /pieces \d+\/6/.test(statusText) && /carries:/.test(statusText) && (/Current work order:/.test(statusText) || /Waiting:/.test(statusText)) && renderedMid > 0,
      { statusSaid, statusText, renderedMid });

    await sleep(900);
    const finalPage = await page.evaluate((botId) => {
      const I = __island; const rem = (I.multiplayer.remotePlayers || []).find((r) => r.botId === botId || r.id === botId);
      return { pieces: I.build.pieces.length, pieceTypes: I.build.pieces.map((p) => p.type), placed: I.deploy.placed.map((d) => ({ type: d.type, open: d.open })), remote: rem ? { x: rem.x, y: rem.y, z: rem.z, alive: rem.alive } : null };
    }, botId);
    const owner = room.agents.get(botId);
    const finalInv = owner.inventory.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');
    const furnace = [...room.world.deployables.values()].find((d) => d.type === 'furnace');
    const door = [...room.world.deployables.values()].find((d) => d.type === 'door');
    const chest = [...room.world.deployables.values()].find((d) => d.type === 'small_chest');
    check('B4 replication/rendering agree with authoritative world truth: the browser renders all 6 built pieces and 3 real deployables (closed door, small chest, furnace), the builder appears as an ordinary remote player, the furnace stays idle because the all-Wood hut needs no smelt, the site chest holds the physical delivered stock, and there are zero page errors',
      finalPage.pieces === 6 && finalPage.placed.length === 3 && finalPage.placed.filter((d) => d.type === 'door').length === 1 && finalPage.placed.filter((d) => d.type === 'door')[0].open === false && finalPage.placed.filter((d) => d.type === 'small_chest').length === 1 && finalPage.placed.filter((d) => d.type === 'furnace').length === 1 &&
      finalPage.remote && finalPage.remote.alive !== false && Math.hypot(finalPage.remote.x - owner.player.x, finalPage.remote.z - owner.player.z) < 0.25 && Math.abs(finalPage.remote.y - owner.player.y) < 0.25 &&
      finalInv === 'axe:1,build_plan:1,pickaxe:1' && furnace && furnace.state.produced.metal === 0 && furnace.state.produced.charcoal === 0 && furnace.state.on === false && door.data.open === false && chest && Object.keys(snapF.ledger.delivered).length >= 2 && JSON.stringify(Object.fromEntries(chest.state.items.filter(Boolean).map((s) => [s.id, s.count]))) === JSON.stringify(snapF.ledger.delivered) && errs.length === 0,
      { finalPage, finalInv, furnaceProduced: furnace && furnace.state.produced, doorOpen: door && door.data.open, delivered: snapF.ledger.delivered, chest: chest && chest.state.items.filter(Boolean), errs: errs.slice(0, 6), ownerPos: [owner.player.x, owner.player.y, owner.player.z] });
    // A completed hut must not trap its builder inside by the chest/furnace it
    // placed. Route out through the real closed door and check the body really
    // moves outside (same bot, real-time tick, no teleport).
    const siteObj = room.agents.constructions.get(siteId);
    const est = siteObj && siteObj.blueprint && siteObj.blueprint.rules && siteObj.blueprint.rules.entryStanceLocal;
    const insidePos = [owner.player.x, owner.player.y, owner.player.z];
    const placement = siteObj.placement, pcs = Math.cos(placement.yaw), psn = Math.sin(placement.yaw);
    const localAt = (x, z) => { const dx = x - placement.x, dz = z - placement.z; return [dx * pcs - dz * psn, dx * psn + dz * pcs]; };
    const inLocal = localAt(insidePos[0], insidePos[2]);
    const startedInside = Math.abs(inLocal[0]) < 1.35 && inLocal[1] < -0.25 && inLocal[1] > -3.0;
    if (!startedInside) {
      // Some seeds finish on the doorstep; put the same bot on a known clear
      // interior floor cell so the escape contract is exercised regardless.
      const [ix, iz] = blueprints.transformXZ(-0.45, -1.75, placement);
      Object.assign(owner.player, { x: ix, y: placement.baseY, z: iz, onGround: true, moving: false, speed: 0 });
    }
    const exitStart = [owner.player.x, owner.player.y, owner.player.z];
    // The first metre outside the threshold can be a tree/slope on the seed's
    // real terrain. Pick any reachable exterior approach near this doorway.
    const outsideCandidates = [];
    let outside = [0, 0];
    {
      const w = room.getNavWorld(), overlay = room.getTerrainObstacleOverlay ? room.getTerrainObstacleOverlay() : null;
      searchOutside: for (let d = 0.8; d <= 4.4; d += 0.6) for (const lat of [0, 0.5, -0.5, 1.0, -1.0]) {
        if (!est) break;
        const [ox, oz] = blueprints.transformXZ(est.x + lat, est.z + d, siteObj.placement);
        outsideCandidates.push([ox, oz]);
        const pth = w.findPath({ x: exitStart[0], y: exitStart[1], z: exitStart[2] }, { x: ox, z: oz, level: 0 }, { botId, overlay, autoDoors: true });
        if (pth.ok && pth.goal && pth.goal.terrain) { outside = [ox, oz]; break searchOutside; }
      }
    }
    const wasInside = insidePos[0] !== outside[0] || insidePos[2] !== outside[1];
    const walkOut = wasInside ? room.botWalkTo(botId, { x: outside[0], z: outside[1], level: 0 }, { speed: 2.8 }) : { ok: false, reason: 'fixture_not_inside' };
    let walkOutState = null;
    for (let waited = 0; waited < 25000; waited += 200) {
      walkOutState = room.botWalkState(botId);
      if (walkOutState && walkOutState.status === 'arrived') break;
      if (!room.agents.terrainWalker.isWalking(botId)) break;
      await sleep(200);
    }
    const walkOutDist = Math.hypot(owner.player.x - outside[0], owner.player.z - outside[1]);
    const exitGates = walkOut && Array.isArray(walkOut.gates) ? walkOut.gates.length : 0;
    check('B5 the completed 1x1 hut builder is not stuck in its furniture/door: from inside the finished room (its real final pose when inside, otherwise the former back-wall pocket) it walks out through the closed door, ends at the outside entry approach, and leaves the door closed',
      walkOut.ok === true && walkOutState && walkOutState.status === 'arrived' && walkOutDist < 0.35 && door.data.open === false && exitGates >= 1 && walkOutState.doorsOpened >= 1,
      { walkOut: walkOut.ok, reason: walkOut.reason, startedInside, inLocal, insidePos, outside, dist: walkOutDist, exitGates, state: walkOutState && { status: walkOutState.status, reason: walkOutState.reason, gates: walkOutState.gates, doorsOpened: walkOutState.doorsOpened, doorsClosed: walkOutState.doorsClosed, collisionHits: walkOutState.collisionHits }, doorOpen: door.data.open, errs: errs.slice(0, 3) });
    try { await page.screenshot({ path: '.qwen/construction_b_browser.png' }); } catch (e) {}
    await page.close();
  } catch (e) { check('browser probe completed without unexpected exception', false, e && e.stack || String(e)); }
  finally { try { if (browser) await browser.close(); } catch (e) {} try { if (server) await new Promise((r) => server.close(r)); } catch (e) {} }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
