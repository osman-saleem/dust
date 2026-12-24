'use strict';
// Real-Edge Slice B RETROFIT check (BASE_GAME_PREREQUISITES_HANDOFF.md §7):
// typed `/spawnbot` (ordinary Rock + Torch starter kit only) followed by typed
// `/buildrequest compact` at an ordinary room's real terrain. The one existing
// builder must: gather a ROCK-ONLY bootstrap (17 rock tree hits -> 425 wood,
// 6 rock stone-node hits -> 214 stone), craft + equip Stone Axe and Stone
// Pickaxe, gather the main materials with those stone tools (75% yield, incl.
// 3 real wild-hemp bushes for 30 cloth), craft/haul and physically install ALL
// required items of the 1x2 compact bunk: 2 foundations, 5 walls + doorway,
// 2 roof slabs, door, small chest, furnace, Sleeping Bag and Tool Cupboard; it
// self-authorizes at its own Tool Cupboard before later placements.
// `/buildstatus` is typed mid-build for live detail. After completion the
// builder must be able to walk out through the closed door. No base is
// materialised or stocked and the request never spawns a builder.
// Server ticks are real time; expect roughly 8-12 minutes.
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

    // Ask the browser's own deterministic rendered scene for a real-terrain
    // 1x2 compact-bunk pad: dry, low-relief, clear of scenery, within reach of
    // a live stone node (<=48 m), >= 8 live trees (<=58 m) and >= 4 live wild
    // hemp bushes (<=48 m). The compact template's door sits at the target
    // (yaw 0, player approaches from +Z) and its 6 m x 3 m footprint occupies
    // local x -1.5..4.5, z -3..0; the approach is local x +-0.85, z 0.15..2.4.
    const candidates = await page.evaluate(() => {
      const I = window.__island;
      const rs = (I.resourceNodes || []).filter((n) => n && n.alive !== false);
      const ts = (I.trees || []).filter((t) => t && t.state === 'alive');
      const hs = (I.hemp && I.hemp.bushes ? I.hemp.bushes : []).filter((b) => b && b.alive !== false);
      const stones = rs.filter((n) => n.type === 'stone');
      const CELL = 12, hash = new Map();
      const pk = (i, j) => i + ',' + j;
      const add = (o, x, z) => { const i = Math.floor(x / CELL), j = Math.floor(z / CELL), k = pk(i, j); let a = hash.get(k); if (!a) hash.set(k, a = []); a.push(o); };
      for (const t of ts) add({ k: 't', x: t.base.x, z: t.base.z }, t.base.x, t.base.z);
      for (const h of hs) add({ k: 'h', x: h.x, z: h.z }, h.x, h.z);
      for (const n of rs) add({ k: 'r', x: n.x, z: n.z }, n.x, n.z);
      const pdist = (px, pz, x0, x1, z0, z1) => Math.hypot(Math.max(0, x0 - px, px - x1), Math.max(0, z0 - pz, pz - z1));
      const out = [];
      outer: for (const s of stones) for (const d of [8, 10, 12, 15, 18, 22, 26, 30]) for (let k = 0; k < 12; k++) {
        const a = k * Math.PI / 6; const x = s.x + Math.cos(a) * d, z = s.z + Math.sin(a) * d;
        if (Math.abs(x) > 4100 || Math.abs(z) > 4100) continue;
        const fx0 = x - 1.5, fx1 = x + 4.5, fz0 = z - 3, fz1 = z; const ar = [x - 0.85, x + 0.85, z + 0.15, z + 2.4];
        // Scenery obstacles via a 12 m spatial hash (server: resources r=1.0,
        // trees r=1.15, hemp r=0.55; footprint pad 0.15, approach pad 0.34).
        let blocked = false;
        bx: for (let i = Math.floor((x - 4) / CELL); i <= Math.floor((x + 8) / CELL); i++) for (let j = Math.floor((z - 6) / CELL); j <= Math.floor((z + 5) / CELL); j++) {
          const arr = hash.get(pk(i, j)); if (!arr) continue;
          for (const o of arr) {
            if (o.k === 'r') { if (pdist(o.x, o.z, fx0, fx1, fz0, fz1) < 1.15 || pdist(o.x, o.z, ar[0], ar[1], ar[2], ar[3]) < 1.34) { blocked = true; break bx; } }
            else if (o.k === 't') { if (pdist(o.x, o.z, fx0, fx1, fz0, fz1) < 1.3 || pdist(o.x, o.z, ar[0], ar[1], ar[2], ar[3]) < 1.49) { blocked = true; break bx; } }
            else { if (pdist(o.x, o.z, fx0, fx1, fz0, fz1) < 0.7 || pdist(o.x, o.z, ar[0], ar[1], ar[2], ar[3]) < 0.89) { blocked = true; break bx; } }
          }
        }
        if (blocked) continue;
        // Player warp point (x, z+6.5) and the nearby /spawnbot aim (x, z+5)
        // must be dry and clear of scenery.
        let spawnOk = true;
        for (const [sx, sz] of [[x, z + 6.5], [x, z + 5]]) {
          if (!(I.sampleTerrain(sx, sz) > 0.45)) { spawnOk = false; break; }
          const i = Math.floor(sx / CELL), j = Math.floor(sz / CELL);
          for (let ii = i - 1; ii <= i + 1 && spawnOk; ii++) for (let jj = j - 1; jj <= j + 1 && spawnOk; jj++) {
            const arr = hash.get(pk(ii, jj)); if (!arr) continue;
            for (const o of arr) { const rr = o.k === 't' ? 1.3 : o.k === 'r' ? 1.2 : 0.8; if (Math.hypot(o.x - sx, o.z - sz) < rr) { spawnOk = false; break; } }
          }
          if (!spawnOk) break;
        }
        if (!spawnOk) continue;
        // Coarse dry pass (center + corners + approach) before dense terrain.
        if (!(I.sampleTerrain(x, z) > 0.45) || !(I.sampleTerrain(x - 1.5, z - 3) > 0.45) || !(I.sampleTerrain(x + 4.5, z - 3) > 0.45) || !(I.sampleTerrain(x - 1.5, z) > 0.45) || !(I.sampleTerrain(x + 4.5, z) > 0.45) || !(I.sampleTerrain(x, z + 2.4) > 0.45)) continue;
        // Dense terrain: dry footprint samples, shared-level relief <= 3.8 m,
        // doorway approach whose first two rows fit the 0.55 m step-over.
        let high = -Infinity, low = Infinity, dry = true;
        for (let gx = -1.75; gx <= 4.75 + 1e-6; gx += 0.45) for (let gz = -3.25; gz <= 0.25 + 1e-6; gz += 0.45) {
          const h = I.sampleTerrain(x + gx, z + gz);
          if (!(h > 0.45)) { dry = false; break; }
          if (h > high) high = h; if (h < low) low = h;
        }
        if (!dry) continue;
        if (high - low > 3.8) continue;
        const baseY = high + 0.3;
        let stepOk = true;
        for (const ax of [-0.85, 0, 0.85]) for (const az of [0.15, 0.4, 0.65, 0.9, 1.15, 1.4, 1.65, 1.9, 2.15, 2.4]) {
          const h = I.sampleTerrain(x + ax, z + az);
          if (!(h > 0.45)) { stepOk = false; break; }
          if (az <= 0.45 && (baseY - h > 0.5 || baseY - h < -0.1)) { stepOk = false; break; }
        }
        if (!stepOk) continue;
        // Counts within the server's reporting radii: trees <=64 (here 60),
        // hemp <=64 (here 48), and the source stone node is already <=30 m.
        let treeCnt = 0, hempCnt = 0;
        for (let i = Math.floor((x - 60) / CELL); i <= Math.floor((x + 60) / CELL); i++) for (let j = Math.floor((z - 60) / CELL); j <= Math.floor((z + 60) / CELL); j++) {
          const arr = hash.get(pk(i, j)); if (!arr) continue;
          for (const o of arr) { const dd = Math.hypot(o.x - x, o.z - z); if (o.k === 't' && dd <= 60) treeCnt++; else if (o.k === 'h' && dd <= 48) hempCnt++; }
        }
        if (treeCnt < 8 || hempCnt < 4) continue;
        out.push({ x, y: baseY, z, range: high - low, trees: treeCnt, hemp: hempCnt, score: d + treeCnt * 0.15 - hempCnt * 0.35 + (high - low) * 10 });
        if (out.length >= 500) break outer;
      }
      out.sort((a, b) => a.score - b.score);
      const picked = [];
      for (const c of out) { if (picked.every((q) => Math.hypot(q.x - c.x, q.z - c.z) > 9)) picked.push(c); if (picked.length >= 28) break; }
      return picked;
    });
    check('real browser scene offers candidate open dry 1x2 compact pads with a live stone node, >=8 live trees and >=4 live wild-hemp bushes in range (the client reports its own rendered deterministic scenery; Slice B provisioned knowledge, not discovery)', candidates.length > 0, { count: candidates.length, first: candidates[0] });

    let spawnedBot = null, startedSite = null, cand = null, attempts = [];
    for (const c of candidates) {
      await page.evaluate(async ({ x, z }) => { const I = __island; I.warp(x, z + 6.5); I.tick(0.01); I.multiplayer.syncNow(); await new Promise((r) => setTimeout(r, 320)); }, c);
      // Spawn the ordinary starter bot 5 m in front of the future doorway (not
      // ON the threshold): /buildrequest refuses a pad with a player/bot in the
      // foundation footprint.
      await aimAt(c.x, c.z + 5);
      if (!spawnedBot) {
        await say('/spawnbot Slice Builder');
        const spawned = await waitFor(() => room.agents.bots.size === 1 && (room.agents.get('bot-1') || {}).player && room.agents.get('bot-1').player.ready, 3500, 120);
        if (!spawned) { attempts.push({ stage: 'spawnbot', c, reply: lastChat() }); continue; }
        spawnedBot = room.agents.get('bot-1');
      }
      await aimAt(c.x, c.z);
      const before = (room.chatLog || []).length;
      const botsBeforeRequest = room.agents.bots.size;
      await say('/buildrequest compact b-browser');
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
    check('B1 typed `/spawnbot Slice Builder` creates exactly one ordinary starter bot carrying only Rock + Torch, then typed `/buildrequest compact b-browser` assigns that SAME bot a generated 1x2 compact-bunk target on real terrain: request spawns no second bot and materialises/stocks nothing; zero builds/deployables/baseBlueprints, ledger fully planned, browser has rendered no target pieces',
      spawnedBot && spawnedBot.id === botId && room.agents.bots.size === 1 && initSnap && initSnap.origin === 'buildrequest' && initSnap.temporary === false && initSnap.status === 'active' && initSnap.progress.partsInstalled === 0 && initSnap.progress.slotsInstalled === 0 && initSnap.progress.partsTotal === 10 && initSnap.progress.slotsTotal === 5 && initInv === 'rock:1,torch:1' && room.world.builds.size === 0 && room.world.deployables.size === 0 && room.baseBlueprints.length === 0 && initPage.pieces === 0 && initPage.placed === 0 && initSnap.style === 'compact' &&
      // Slice C: the site carries NO source list; the nearby scene was registered as world truth only.
      initSnap.sources.trees.length === 0 && initSnap.sources.resources.length === 0 && initSnap.sources.hemp.length === 0 && room.worldView.treeCatalog.size >= 8 && room.worldView.hempCatalog.size >= 4 && room.worldView.resourceCatalog.size >= 1 && room.worldView.berryCatalog.size >= 1,
      { started, botId, botCount: room.agents.bots.size, initSnap: initSnap && { status: initSnap.status, origin: initSnap.origin, temporary: initSnap.temporary, progress: initSnap.progress, placement: initSnap.placement, required: initSnap.ledger.required.rawNeeds, sources: initSnap.sources }, initInv, initPage, attempts: attempts.length });

    const saw = { bootstrap_wood: false, bootstrap_stone: false, bootstrap_craft: false, gather: false, craft: false, smelt: false, deliver: false, install_part: false, install_slot: false, authorize_cupboard: false };
    let firstMainGather = null;
    let maxBuilds = 0, maxDeploys = 0, maxDelivered = 0, maxParts = 0, statusText = '', statusSaid = false, lastFailCount = 0, polled = 0, renderedMid = 0, idlePolls = 0;
    const t0 = Date.now(); let snap = room.getConstructionSite(siteId);
    while (Date.now() - t0 < 900000) {
      snap = room.getConstructionSite(siteId); if (!snap) break;
      for (const c of snap.ledger.claims) {
        saw[c.kind] = true;
        if (c.kind === 'gather' && !firstMainGather) {
          const invNow = room.agents.get(botId).inventory.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');
          firstMainGather = { at: Date.now(), inv: invNow, bootDone: !!(snap.stats.bootstrap && snap.stats.bootstrap.completedAt) };
        }
      }
      maxBuilds = Math.max(maxBuilds, room.world.builds.size); maxDeploys = Math.max(maxDeploys, room.world.deployables.size);
      maxDelivered = Math.max(maxDelivered, Object.values(snap.ledger.delivered || {}).reduce((a, b) => a + b, 0));
      maxParts = Math.max(maxParts, snap.progress.partsInstalled);
      if (snap.status === 'active' && snap.ledger.claims.length === 0) idlePolls++; else idlePolls = 0;
      if (idlePolls > 80) break; // ~12 s with an active site and no claimed order => stalled dispatcher
      // Do browser-evaluated checks only while the worker is stationary in a
      // long timed action (craft, 5 s) when the server tick is light. During
      // live walking every scenery-catalog sync can trigger an expensive
      // terrain+overlay replan on the same Node event loop as CDP; polling the
      // page then can time out even though the build is progressing.
      if (!statusSaid) {
        const actNow = room.botAction(botId);
        if (snap.progress.partsInstalled >= 2 && actNow && actNow.type === 'craft' && actNow.status === 'in_progress') {
          try {
            renderedMid = Math.max(renderedMid, await page.evaluate(() => __island.build.pieces.length));
            await say('/buildstatus ' + siteId);
            // systemMessage(room, client, ...) is a private reply (not room.chatLog);
            // the real browser renders it into #chat-log, so read what the player sees.
            for (let k = 0; k < 10 && !statusSaid; k++) {
              await sleep(250);
              const domText = await page.evaluate(() => { const el = document.getElementById('chat-log'); return el ? el.textContent || '' : ''; });
              const at = domText.lastIndexOf('Construction build-');
              if (at >= 0 && /pieces \d+\/10/.test(domText.slice(at))) { statusText = domText.slice(at).trim().slice(0, 480); statusSaid = true; }
            }
          } catch (e) { /* renderer busy; try again on the next craft action */ }
        }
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
    const cupF = [...room.world.deployables.values()].find((d) => d.type === 'tool_cupboard');
    const bagF = [...room.world.deployables.values()].find((d) => d.type === 'sleeping_bag');
    check('B2 the real-time ordinary room drives the Rock+Torch starter builder through the full retrofit: real work-order kinds bootstrap_wood/bootstrap_stone/bootstrap_craft/gather/craft/install_part/install_slot/authorize_cupboard; 10/10 pieces and 5/5 required deployables (door, small_chest, furnace, sleeping_bag, tool_cupboard), all real world records owned by the builder, zero materialisation, zero failed orders',
      snapF && snapF.status === 'complete' && snapF.progress.partsInstalled === 10 && snapF.progress.slotsInstalled === 5 && snapF.ledger.claims.length === 0 && saw.bootstrap_wood && saw.bootstrap_stone && saw.bootstrap_craft && saw.gather && saw.craft && !saw.smelt && saw.install_part && saw.install_slot && saw.authorize_cupboard && maxDelivered > 0 && maxParts >= 10 && maxBuilds <= 10 && maxDeploys <= 5 &&
      room.world.builds.size === 10 && room.world.deployables.size === 5 && [...room.world.builds.values()].every((b) => b.owner === botId) && [...room.world.deployables.values()].every((d) => d.owner === botId) && room.baseBlueprints.length === 0 && snapF.stats.ordersFailed === 0 && snapF.stats.ordersDone === snapF.stats.ordersStarted &&
      cupF && Array.isArray(cupF.authorized) && cupF.authorized.includes(botId) && bagF && bagF.data && bagF.data.name === 'Sleeping Bag',
      { elapsedMs: Date.now() - t0, polled, snap: snapF && { status: snapF.status, progress: snapF.progress, stats: snapF.stats, delivered: snapF.ledger.delivered, failures: snapF.ledger.failures, lastError: snapF.ledger.lastError }, saw, maxBuilds, maxDeploys, maxDelivered, maxParts, worldBuilds: room.world.builds.size, worldDeploys: room.world.deployables.size, baseBlueprints: room.baseBlueprints.length, authorized: cupF && cupF.authorized, bag: bagF && bagF.data });
    check('B2a ROCK+TORCH BOOTSTRAP in the real-time room: the builder gathered 17 rock tree hits (425 wood) and 6 rock stone-node hits (214 stone) with the rock, crafted build_plan + Stone Axe + Stone Pickaxe, equipped BOTH stone tools, and only then started the main gathering with the stone tools (inventory at first main gather has stone_axe + stone_pickaxe and no axe/pickaxe)',
      firstMainGather && firstMainGather.bootDone && firstMainGather.inv.includes('stone_axe:1') && firstMainGather.inv.includes('stone_pickaxe:1') && firstMainGather.inv.includes('rock:1') && firstMainGather.inv.includes('torch:1') && !firstMainGather.inv.split(',').includes('axe:1') && !firstMainGather.inv.split(',').includes('pickaxe:1') &&
      snapF && snapF.stats.bootstrap && snapF.stats.bootstrap.rockTreeHits === 17 && snapF.stats.bootstrap.rockStoneHits === 6 && snapF.stats.bootstrap.toolsCrafted.slice().sort().join(',') === 'stone_axe,stone_pickaxe' && snapF.stats.bootstrap.toolsEquipped.slice().sort().join(',') === 'stone_axe,stone_pickaxe' && !!snapF.stats.bootstrap.completedAt,
      { firstMainGather, bootstrap: snapF && snapF.stats && snapF.stats.bootstrap, saw });
    check('B3 typed `/buildstatus` during the build returns the live ledger text: site/style, pieces count, carried stock and current work order or wait reason; the browser has received live replicated pieces before completion',
      statusSaid && /Construction /.test(statusText) && /pieces \d+\/10/.test(statusText) && /carries:/.test(statusText) && (/Current work order:/.test(statusText) || /Waiting:/.test(statusText)) && renderedMid > 0,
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
    check('B4 replication/rendering agree with authoritative world truth: the browser renders all 10 built pieces and 5 real deployables (closed door, small chest, furnace, Sleeping Bag, Tool Cupboard), the builder appears as an ordinary remote player, the furnace stays idle, the site chest holds the physical delivered stock, the Tool Cupboard lists the builder as authorized, and there are zero page errors',
      finalPage.pieces === 10 && finalPage.placed.length === 5 && finalPage.placed.filter((d) => d.type === 'door').length === 1 && finalPage.placed.filter((d) => d.type === 'door')[0].open === false && finalPage.placed.filter((d) => d.type === 'small_chest').length === 1 && finalPage.placed.filter((d) => d.type === 'furnace').length === 1 && finalPage.placed.filter((d) => d.type === 'sleeping_bag').length === 1 && finalPage.placed.filter((d) => d.type === 'tool_cupboard').length === 1 &&
      finalPage.remote && finalPage.remote.alive !== false && Math.hypot(finalPage.remote.x - owner.player.x, finalPage.remote.z - owner.player.z) < 0.25 && Math.abs(finalPage.remote.y - owner.player.y) < 0.25 &&
      finalInv === 'build_plan:1,rock:1,stone_axe:1,stone_pickaxe:1,torch:1' && furnace && furnace.state.produced.metal === 0 && furnace.state.produced.charcoal === 0 && furnace.state.on === false && door.data.open === false && chest && Object.keys(snapF.ledger.delivered).length >= 1 && JSON.stringify(Object.fromEntries(chest.state.items.filter(Boolean).map((s) => [s.id, s.count]))) === JSON.stringify(snapF.ledger.delivered) &&
      cupF && cupF.authorized.includes(botId) && bagF && bagF.data.name === 'Sleeping Bag' && errs.length === 0,
      { finalPage, finalInv, furnaceProduced: furnace && furnace.state.produced, doorOpen: door && door.data.open, delivered: snapF.ledger.delivered, chest: chest && chest.state.items.filter(Boolean), errs: errs.slice(0, 6), ownerPos: [owner.player.x, owner.player.y, owner.player.z], authorized: cupF && cupF.authorized, bag: bagF && bagF.data });
    // A completed hut must not trap its builder inside by the chest/furnace it
    // placed. Route out through the real closed door and check the body really
    // moves outside (same bot, real-time tick, no teleport).
    const siteObj = room.agents.constructions.get(siteId);
    const est = siteObj && siteObj.blueprint && siteObj.blueprint.rules && siteObj.blueprint.rules.entryStanceLocal;
    const insidePos = [owner.player.x, owner.player.y, owner.player.z];
    const placement = siteObj.placement, pcs = Math.cos(placement.yaw), psn = Math.sin(placement.yaw);
    const localAt = (x, z) => { const dx = x - placement.x, dz = z - placement.z; return [dx * pcs - dz * psn, dx * psn + dz * pcs]; };
    const inLocal = localAt(insidePos[0], insidePos[2]);
    const startedInside = inLocal[0] > -0.9 && inLocal[0] < 3.8 && inLocal[1] < -0.35 && inLocal[1] > -2.4;
    if (!startedInside) {
      // Some seeds finish on the doorstep; put the same bot on a known clear
      // interior floor cell so the escape contract is exercised regardless.
      // (compact interior: (0.4, -1.5) is clear between the bag and the chest)
      const [ix, iz] = blueprints.transformXZ(0.4, -1.5, placement);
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
    check('B5 the completed 1x2 compact-bunk builder is not stuck in its furniture/door: from inside the finished room (its real final pose when inside, otherwise the clear interior point between the bag and chest) it walks out through the closed door, ends at the outside entry approach, and leaves the door closed',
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
