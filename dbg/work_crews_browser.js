'use strict';
// Real-Edge Slice D.5 check: the observing browser streams deterministic
// scenery around living bots, then typed `/groupbuild compact crew-browser`
// assigns four ordinary starter bots as ONE crew on a real-terrain pad. The
// crew must find resources, bootstraps themselves, explore, gather, craft,
// haul and build a 1x2 compact bunk together; pieces belong to multiple crew
// members; the browser renders them and shows the crew in /buildstatus.
// Server ticks are real time; expect roughly 3-10 minutes.
// Run: node dbg/work_crews_browser.js
const fs = require('fs');
const { createDustServer } = require('../server.js');
const puppeteer = require('../dbg/virtual_input.js');
const rules = require('../shared/game-rules');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
    const roomName = 'workcrew_' + Date.now();
    await page.goto('http://127.0.0.1:' + port + '/index.html?room=' + roomName + '&name=CrewTester', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && __island.multiplayer && __island.multiplayer.online === true && __island.chat && __island.build && __island.deploy && __island.trees && __island.resourceNodes && __island.multiplayer.scenerySync', { timeout: 90000 });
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

    // Pick a real-terrain compact pad with enough nearby sources for a 4-bot
    // crew: >=14 live trees, >=4 wild hemp bushes, >=3 stone nodes within 64 m,
    // clear footprint/entrance and four clear spawn spots for the crew.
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
      for (const n of rs) add({ k: 'r', x: n.x, z: n.z, type: n.type }, n.x, n.z);
      const pdist = (px, pz, x0, x1, z0, z1) => Math.hypot(Math.max(0, x0 - px, px - x1), Math.max(0, z0 - pz, pz - z1));
      const out = [];
      outer: for (const s of stones) for (const d of [8, 10, 12, 15, 18, 22, 26, 30]) for (let k = 0; k < 12; k++) {
        const a = k * Math.PI / 6; const x = s.x + Math.cos(a) * d, z = s.z + Math.sin(a) * d;
        if (Math.abs(x) > 4100 || Math.abs(z) > 4100) continue;
        const fx0 = x - 1.5, fx1 = x + 4.5, fz0 = z - 3, fz1 = z; const ar = [x - 0.85, x + 0.85, z + 0.15, z + 2.4];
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
        const clearSpot = (sx, sz) => {
          if (!(I.sampleTerrain(sx, sz) > 0.45)) return false;
          const i = Math.floor(sx / CELL), j = Math.floor(sz / CELL);
          for (let ii = i - 1; ii <= i + 1; ii++) for (let jj = j - 1; jj <= j + 1; jj++) {
            const arr = hash.get(pk(ii, jj)); if (!arr) continue;
            for (const o of arr) { const rr = o.k === 't' ? 1.6 : o.k === 'r' ? 1.55 : 0.9; if (Math.hypot(o.x - sx, o.z - sz) < rr) return false; }
          }
          return true;
        };
        if (!clearSpot(x, z + 6.5) || !clearSpot(x, z + 5)) continue;
        if (!(I.sampleTerrain(x, z) > 0.45) || !(I.sampleTerrain(x - 1.5, z - 3) > 0.45) || !(I.sampleTerrain(x + 4.5, z - 3) > 0.45) || !(I.sampleTerrain(x - 1.5, z) > 0.45) || !(I.sampleTerrain(x + 4.5, z) > 0.45) || !(I.sampleTerrain(x, z + 2.4) > 0.45)) continue;
        let high = -Infinity, low = Infinity, dry = true;
        for (let gx = -1.75; gx <= 4.75 + 1e-6; gx += 0.45) for (let gz = -3.25; gz <= 0.25 + 1e-6; gz += 0.45) {
          const h = I.sampleTerrain(x + gx, z + gz); if (!(h > 0.45)) { dry = false; break; } if (h > high) high = h; if (h < low) low = h;
        }
        if (!dry || high - low > 3.8) continue;
        const baseY = high + 0.3;
        let stepOk = true;
        for (const ax of [-0.85, 0, 0.85]) for (const az of [0.15, 0.4, 0.65, 0.9, 1.15, 1.4, 1.65, 1.9, 2.15, 2.4]) {
          const h = I.sampleTerrain(x + ax, z + az); if (!(h > 0.45)) { stepOk = false; break; }
          if (az <= 0.45 && (baseY - h > 0.5 || baseY - h < -0.1)) { stepOk = false; break; }
        }
        if (!stepOk) continue;
        let treeCnt = 0, hempCnt = 0, stoneCnt = 0, metalCnt = 0;
        for (let i = Math.floor((x - 64) / CELL); i <= Math.floor((x + 64) / CELL); i++) for (let j = Math.floor((z - 64) / CELL); j <= Math.floor((z + 64) / CELL); j++) {
          const arr = hash.get(pk(i, j)); if (!arr) continue;
          for (const o of arr) { const dd = Math.hypot(o.x - x, o.z - z); if (dd > 64) continue; if (o.k === 't') treeCnt++; else if (o.k === 'h') hempCnt++; else if (o.k === 'r' && o.type === 'stone') stoneCnt++; else if (o.k === 'r' && o.type === 'metal') metalCnt++; }
        }
        // The pad only needs a seed set of nearby sources (the crew discovers
        // the rest by exploring): enough trees/stone, at least one real metal
        // node for the mandatory code lock (100 metal ore -> 100 metal), and
        // hemp to start the 120 cloth (4 bags) foraging.
        if (treeCnt < 14 || hempCnt < 4 || stoneCnt < 3 || metalCnt < 1) continue;
        // Four clear crew spawn spots close to the usual +Z spawn side.
        const spots = [];
        for (const [dx, dz] of [[-1.35, 4.6], [1.35, 4.6], [-0.45, 5.4], [0.45, 5.4], [-1.0, 5.8], [1.0, 5.8], [0, 4.3]]) {
          const sx = x + dx, sz = z + dz;
          if (!clearSpot(sx, sz) || spots.some((q) => Math.hypot(q[0] - sx, q[1] - sz) < 1.0)) continue;
          spots.push([sx, +I.sampleTerrain(sx, sz), sz]);
          if (spots.length === 4) break;
        }
        if (spots.length < 4) continue;
        out.push({ x, y: baseY, z, range: high - low, trees: treeCnt, hemp: hempCnt, stones: stoneCnt, metals: metalCnt, spots, score: d + treeCnt * 0.15 - hempCnt * 0.35 + (high - low) * 10 });
        if (out.length >= 500) break outer;
      }
      out.sort((a, b) => a.score - b.score);
      const picked = [];
      for (const c of out) { if (picked.every((q) => Math.hypot(q.x - c.x, q.z - c.z) > 9)) picked.push(c); if (picked.length >= 20) break; }
      return picked;
    });
    check('real browser scene offers candidate open dry 1x2 compact pads with >=14 trees, >=4 wild hemp bushes and >=3 stone nodes in real-terrain range plus four clear crew spawn spots',
      candidates.length > 0 && candidates[0].spots.length === 4, { count: candidates.length, first: candidates[0] && { x: candidates[0].x, z: candidates[0].z, trees: candidates[0].trees, hemp: candidates[0].hemp, stones: candidates[0].stones, metals: candidates[0].metals, spots: candidates[0].spots } });
    if (!candidates.length) throw new Error('no real-terrain crew candidate pad');
    const cand = candidates[0];

    await page.evaluate(async ({ x, z }) => { const I = __island; I.warp(x, z + 6.5); I.tick(0.01); I.multiplayer.syncNow(); await new Promise((r) => setTimeout(r, 340)); }, cand);
    await aimAt(cand.x, cand.z);
    // Spawn the four ordinary Rock+Torch starter bots as fixtures in front of
    // the future doorway (same loadout/identity /spawnbot makes; the UI command
    // under test is /groupbuild). The browser client sees them via player:join.
    const spawned = cand.spots.map(([x, y, z], i) => room.spawnBot({ id: 'crew-' + (i + 1), name: 'Crew' + (i + 1), teamId: 'blue', position: [x, y, z], yaw: 0, loadout: { tool: 'rock', items: rules.starterInventory() } }));
    const crewWanted = spawned.map((b) => b.id);
    await sleep(400);
    const beforeChat = (room.chatLog || []).length;
    await say('/groupbuild compact crew-browser');
    const created = await waitFor(() => room.agents.constructions.list().length > 0, 7000, 150);
    const site = created ? room.agents.constructions.list().slice(-1)[0] : null;
    const siteId = site ? site.id : null;
    const initSnap = site ? room.getConstructionSite(siteId) : null;
    check('typed `/groupbuild compact crew-browser` on real terrain creates ONE crew site for ALL four ordinary starter bots (owner+crew all four, no pre-filled sources, no pieces/deployables/materialisation yet)',
      created && site && site.origin === 'groupbuild' && site.temporary === false && site.crew.length === 4 && crewWanted.every((id) => site.crew.includes(id)) && site.owner === site.crew[0] && crewWanted.includes(site.owner) &&
      initSnap && initSnap.progress.partsInstalled === 0 && initSnap.progress.slotsInstalled === 0 && initSnap.progress.partsTotal === 10 && initSnap.progress.slotsTotal === 8 &&
      site.sources.trees.length === 0 && site.sources.resources.length === 0 && site.sources.hemp.length === 0 && room.world.builds.size === 0 && room.world.deployables.size === 0 && room.baseBlueprints.length === 0 && room.agents.bots.size === 4 &&
      room.agents.constructions.get(siteId).ledger.required.crewSize === 4 && room.agents.constructions.get(siteId).ledger.required.rawNeeds.wood === 5047 && room.agents.constructions.get(siteId).ledger.required.rawNeeds.cloth === 120 && room.agents.constructions.get(siteId).ledger.required.rawNeeds.metal_ore === 100 && room.agents.constructions.get(siteId).ledger.required.sleepingBags === 4 && room.agents.constructions.get(siteId).ledger.required.codeLocks === 1 &&
      (room.chatLog || []).length > beforeChat, { created, site: site && { id: site.id, crew: site.crew, owner: site.owner, origin: site.origin, sources: site.sources }, initSnap: initSnap && { progress: initSnap.progress, required: initSnap.ledger.required && initSnap.ledger.required.rawNeeds }, reply: lastChat().slice(0, 500) });
    if (!siteId) throw new Error('groupbuild command did not create a site: ' + lastChat());

    const saw = {}; const botsWithOrders = new Set(); let maxClaims = 0, maxBuilds = 0, maxDeploys = 0;
    const t0 = Date.now(); let snap = null;
    // A 4-bot compact crew now also mines + smelts 100 metal for the real code
    // lock (300 s furnace burn) and places 4 bags; real-time completion is
    // ~15-16 min on normal hardware, so allow 25 min rather than the old 15.
    while (Date.now() - t0 < 1500000) {
      snap = room.getConstructionSite(siteId); if (!snap) break;
      if (snap.ledger.claims.length > maxClaims) maxClaims = snap.ledger.claims.length;
      for (const c of snap.ledger.claims) { saw[c.kind] = true; botsWithOrders.add(c.botId); }
      maxBuilds = Math.max(maxBuilds, room.world.builds.size); maxDeploys = Math.max(maxDeploys, room.world.deployables.size);
      if (snap.status === 'complete') break;
      await sleep(200);
    }
    const elapsedMs = Date.now() - t0;
    await sleep(1400);
    const snapF = room.getConstructionSite(siteId);
    const siteObj = room.agents.constructions.get(siteId);
    const builds = [...room.world.builds.values()], deploys = [...room.world.deployables.values()];
    const buildOwners = [...new Set(builds.map((b) => b.owner))], deployOwners = [...new Set(deploys.map((d) => d.owner))];
    const allOwners = [...new Set([...buildOwners, ...deployOwners])];
    const bm = (snapF.stats.bootstrap && snapF.stats.bootstrap.byBot) || {};
    const invs = crewWanted.map((id) => (room.agents.get(id) || { inventory: [] }).inventory.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(','));
    const cup = deploys.find((d) => d.type === 'tool_cupboard');
    check('the real-time 4-bot crew completes the compact bunk (10/10 pieces, 8/8 deployables: 4 real sleeping bags + door/small_chest/furnace/tool_cupboard, zero claims): every member bootstrapped own stone tools+plan (68 rock tree hits, 24 rock stone-node hits), all four claimed orders concurrently, multiple crew members own final pieces/deployables, each member owns exactly one bag, and the door has a real code lock authorized by all four crew members',
      snapF && snapF.status === 'complete' && snapF.progress.partsInstalled === 10 && snapF.progress.slotsInstalled === 8 && snapF.ledger.claims.length === 0 && room.world.builds.size === 10 && room.world.deployables.size === 8 &&
      buildOwners.length >= 2 && allOwners.length >= 2 && allOwners.every((id) => site.crew.includes(id)) && maxClaims >= 2 && botsWithOrders.size === 4 &&
      snapF.stats.bootstrap && snapF.stats.bootstrap.rockTreeHits === 68 && snapF.stats.bootstrap.rockStoneHits === 24 && site.crew.every((id) => bm[id] && bm[id].rockTreeHits === 17 && bm[id].rockStoneHits === 6 && bm[id].completedAt) &&
      invs.every((s) => /build_plan:1/.test(s) && /stone_axe:1/.test(s) && /stone_pickaxe:1/.test(s) && /rock:1/.test(s) && /torch:1/.test(s) && !/wood:|stone:\d|cloth:/.test(s)) &&
      saw.bootstrap_wood && saw.bootstrap_stone && saw.bootstrap_craft && saw.gather && saw.craft && saw.smelt && saw.deliver && saw.install_part && saw.install_slot && saw.authorize_cupboard &&
      cup && Array.isArray(cup.authorized) && cup.authorized.length >= 1 && cup.authorized.every((id) => site.crew.includes(id)) &&
      (() => {
        const bags = deploys.filter((d) => d.type === 'sleeping_bag'), door = deploys.find((d) => d.type === 'door'), lock = door && door.data && door.data.lock;
        return bags.length === 4 && site.crew.every((id) => bags.filter((b) => b.owner === id).length === 1) && bags.every((b) => b.data && b.data.name === 'Sleeping Bag' && ['foundation_sq', 'floor_sq'].includes(b.data.supportType)) &&
          door && lock && lock.locked === true && lock.code === site.lockCode && site.crew.every((id) => lock.authorized.includes(id)) && snapF.stats.locksInstalled === 1 && snapF.stats.lockReopens === 0;
      })(),
      { elapsedMs, status: snapF && snapF.status, progress: snapF && snapF.progress, maxClaims, botsWithOrders: [...botsWithOrders], buildOwners, deployOwners, allOwners, saw, bootstrap: snapF && snapF.stats.bootstrap, invs, authorized: cup && cup.authorized, lock: (() => { const d = deploys.find((x) => x.type === 'door'); return d && d.data && d.data.lock; })(), lockCode: site.lockCode, bags: deploys.filter((d) => d.type === 'sleeping_bag').map((b) => ({ uid: b.uid, owner: b.owner, x: b.data.x, z: b.data.z, base: b.data.base, support: b.data.supportType })), lastError: snapF && snapF.ledger.lastError, failures: snapF && snapF.ledger.failures.slice(-4), elapsed: snapF && snapF.stats });

    const streamSrv = room._scenerySync || null;
    const streamView = { trees: room.worldView.treeCatalog.size, resources: room.worldView.resourceCatalog.size, hemp: room.worldView.hempCatalog.size, berries: room.worldView.berryCatalog.size };
    // Typed /buildstatus, read from the real browser DOM (the private system
    // reply is rendered there, not in room.chatLog).
    await sleep(300);
    await say('/buildstatus ' + siteId);
    let statusText = '';
    for (let k = 0; k < 16 && !statusText; k++) {
      await sleep(250);
      const domText = await page.evaluate(() => { const el = document.getElementById('chat-log'); return el ? el.textContent || '' : ''; });
      const at = domText.lastIndexOf('Construction ' + siteId);
      if (at >= 0 && /Crew \(4\)/.test(domText.slice(at))) statusText = domText.slice(at).trim().slice(0, 1600);
    }
    let finalPage = null;
    try {
      finalPage = await page.evaluate(() => {
        const I = __island;
        const ms = I.multiplayer.scenerySync || null;
        const pieces = I.build.pieces || [];
        const floor = ['foundation_sq', 'foundation_tri', 'floor_sq', 'floor_tri'];
        const badRefs = [], unstable = [];
        for (const p of pieces) {
          const d = p.d || {};
          for (const f of ['fid', 'sup', 'snapFloor']) {
            if (d[f] == null) continue;
            const q = pieces.find((x) => x.id === d[f]);
            let ok = !!q;
            if (ok) {
              if (f === 'snapFloor') ok = /^wall/.test(q.type);
              else if (/^wall/.test(p.type) || /stairs$/.test(p.type) || p.type === 'floor_sq' || p.type === 'floor_tri') ok = floor.includes(q.type);
            }
            if (!ok) badRefs.push({ piece: p.type, id: p.id, ref: f, value: d[f] });
          }
          if (!(Number(p.stability) > 0)) unstable.push({ type: p.type, id: p.id, stability: p.stability, percent: p.stabilityPercent });
        }
        return { pieces: pieces.length, pieceTypes: pieces.map((p) => p.type), placed: I.deploy.placed.map((d) => ({ type: d.type })), badRefs, unstable,
          bots: (I.multiplayer.remotePlayers || []).filter((r) => r.isBot).map((r) => ({ id: r.botId || r.id, alive: r.alive, x: r.x, z: r.z, tool: r.tool })),
          scenery: ms ? { syncs: ms.syncs, rows: ms.rows, bots: (ms.bots || []).map((b) => b.id), radius: ms.radius } : null,
          playerPos: { x: I.player.pos.x, z: I.player.pos.z } };
      });
    } catch (e) { errs.push('final evaluate: ' + e.message); }
    const statusOk = /Construction build-1 \[complete\]/.test(statusText) && /pieces 10\/10/.test(statusText) && /deployables 8\/8/.test(statusText) && /Crew \(4\):/.test(statusText) && /\[lead\]/.test(statusText) && /Bootstrap: all 4 crew members/.test(statusText);
    check('the browser client is streaming real scenery around the bots to the server as world truth (scenerySync messages + rows; server admitted trees/nodes/hemp); the real page renders all 10 pieces + 8 deployables (4 sleeping bags, locked door, chest, furnace, cupboard) + all 4 crew as remote bots with zero page errors; typed /buildstatus shows the complete 4-member crew',
      !!streamSrv && streamSrv.syncs > 0 && streamSrv.added > 0 && streamView.trees > 0 && streamView.resources > 0 && streamView.hemp > 0 &&
      finalPage && finalPage.scenery && finalPage.scenery.syncs > 0 && finalPage.scenery.rows > 0 && finalPage.scenery.bots.length >= 3 &&
      finalPage.pieces === 10 && finalPage.placed.length === 8 && finalPage.placed.filter((d) => d.type === 'sleeping_bag').length === 4 && ['door', 'small_chest', 'furnace', 'sleeping_bag', 'tool_cupboard'].every((t) => finalPage.placed.some((d) => d.type === t)) &&
      finalPage.badRefs.length === 0 && finalPage.unstable.length === 0 &&
      finalPage.bots.length === 4 && finalPage.bots.every((b) => b.alive !== false) && errs.length === 0 && statusOk,
      { streamSrv, streamView, finalPage, errs: errs.slice(0, 8), statusText, statusOk, deploysOnServer: deploys.map((d) => ({ type: d.type, owner: d.owner, uid: d.uid })), buildsOnServer: builds.map((b) => ({ type: b.type, owner: b.owner, uid: b.uid })) });
    try { fs.mkdirSync('.qwen', { recursive: true }); await page.screenshot({ path: '.qwen/work_crews_browser.png' }); } catch (e) {}
    await page.close();
  } catch (e) { check('browser probe completed without unexpected exception', false, e && e.stack || String(e)); }
  finally { try { if (browser) await browser.close(); } catch (e) {} try { if (server) await new Promise((r) => server.close(r)); } catch (e) {} }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
