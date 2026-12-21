// Hemp bush + cloth regression. Run with a fresh project server on 8021:
//   SHOT=1 node dbg/task58_hemp_cloth.js
// Optional SHOT also saves a first-person capture of a real bush.
'use strict';
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { Room } = require('../server/room');
const rules = require('../shared/game-rules');
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1700) : '')); };
  let browser;
  try {
    // Deterministic authoritative bot path and durable removal.
    check('shared rules add Cloth and define the ten-cloth hemp reward', rules.ITEMS.cloth && rules.ITEMS.cloth.name === 'Cloth' && rules.ITEMS.cloth.stack === 1000 && rules.HEMP_REWARD.item === 'cloth' && rules.HEMP_REWARD.count === 10, rules.HEMP_REWARD);
    const room = new Room('hemp_unit_' + Date.now()); clearInterval(room.timer);
    const client = { id: 'phempwatcher', name: 'Watcher', color: '#9dd8ff', guestId: 'phempwatcher', guestName: 'Watcher', guestColor: '#9dd8ff', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
    room.join(client); client.sent.length = 0;
    const bot = room.spawnBot({ id: 'bot-hemp', name: 'Forager', teamId: 'blue', position: [0, 10, 0], yaw: 0, loadout: { tool: '', items: [] } });
    const rec = room.agents.get(bot.id), actions = room.agents.actions;
    const count = (id) => rec.inventory.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0);
    const act = room.botAct(bot.id, 'pick_hemp', { id: 'hemp-58', point: [0, 10, -1.5] });
    actions.tick(0.23); actions.tick(0.3);
    const firstAction = room.botAction(bot.id);
    check('a real server-owned bot forages hemp with no tool: pick_hemp completes and grants exactly 10 physical Cloth items', act.ok && firstAction.status === 'done' && count('cloth') === 10 && count('axe') === 0, firstAction);
    const broadcast = client.sent.find((m) => m.t === 'hemp:pick' && m.id === 'hemp-58');
    check('the room broadcasts one shared hemp:pick removal with the foraging bot as actor', !!broadcast && broadcast.by === bot.id && broadcast.alive === false, broadcast);
    const again = room.botAct(bot.id, 'pick_hemp', { id: 'hemp-58', point: [0, 10, -1.5] });
    check('a harvested hemp id cannot be foraged a second time (no duplicate cloth)', !again.ok && again.reason === 'target_gone' && count('cloth') === 10, again);
    const restored = new Room('hemp_restore'); clearInterval(restored.timer); restored.restoreState(JSON.parse(JSON.stringify(room.exportState())));
    check('harvested hemp state persists in export/restore and a late snapshot reports it removed', restored.world.hemp.get('hemp-58')?.alive === false && restored.snapshot().hemp.some((h) => h.id === 'hemp-58' && h.alive === false), { saved: restored.world.hemp.get('hemp-58'), snap: restored.snapshot().hemp });
    room.leave(client); clearInterval(room.timer);

    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const roomName = 'hemp_browser_' + Date.now();
    const open = async (query = '') => {
      const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
      page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
      page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
      await page.goto(`${BASE}/index.html?room=${roomName}${query}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
      await page.waitForFunction('window.__island && window.__island.multiplayer.online === true', { timeout: 90000 });
      await sleep(700); return page;
    };
    const errs = [];
    const page = await open();
    await page.mouse.click(640, 360); await sleep(400);
    const world = await page.evaluate(() => {
      const h = __island.hemp; const bs = h.bushes;
      let minX=1e9,maxX=-1e9,minZ=1e9,maxZ=-1e9; for (const b of bs) { minX=Math.min(minX,b.x); maxX=Math.max(maxX,b.x); minZ=Math.min(minZ,b.z); maxZ=Math.max(maxZ,b.z); }
      const near = bs.slice().sort((a,b) => Math.hypot(a.x-__island.player.pos.x,a.z-__island.player.pos.z)-Math.hypot(b.x-__island.player.pos.x,b.z-__island.player.pos.z))[0];
      const mesh = near.mesh, geo = mesh.geometry, bb = geo.boundingBox;
      return { count: bs.length, alive: bs.filter((b) => b.alive).length, quadrants: [bs.filter((b)=>b.x<0&&b.z<0).length,bs.filter((b)=>b.x>=0&&b.z<0).length,bs.filter((b)=>b.x<0&&b.z>=0).length,bs.filter((b)=>b.x>=0&&b.z>=0).length], bounds:[minX,maxX,minZ,maxZ], variants:[0,1,2].map((v)=>bs.filter((b)=>b.variant===v).length), meshType: mesh.type, instanced: !!mesh.isInstancedMesh, drawCalls: new Set(bs.map((b)=>b.mesh.uuid)).size, material: mesh.material.type, vertexColors: mesh.material.vertexColors, colorAttr: !!geo.attributes.color, positions: geo.attributes.position.count, triangles: geomTriangles(geo), heightRange: [bb.min.y,bb.max.y], width: Math.max(bb.max.x,bb.max.z)-Math.min(bb.min.x,bb.min.z), spacing: __island.hemp.reward, clothIcon: __island.items.cloth.iconUrl.slice(0, 30), spawnDist: Math.hypot(near.x-__island.player.pos.x,near.z-__island.player.pos.z), nearId: near.id };
      function geomTriangles(g) { return (g.index ? g.index.count : g.attributes.position.count) / 3; }
    });
    check('the live island contains a dense, island-wide hemp scatter (many hundreds of live bushes across every quadrant, all three procedural variants)', world.count >= 500 && world.alive === world.count && world.quadrants.every((n) => n > 50) && world.variants.every((n) => n > 20) && world.bounds[1]-world.bounds[0] > 2500 && world.bounds[3]-world.bounds[2] > 2500, world);
    check('hemp is modeled in code as one vertex-coloured instanced draw per variant, with stems/leaves/buds in a roughly 1.8 m bush silhouette', world.instanced && world.drawCalls === 3 && world.vertexColors && world.colorAttr && world.positions > 600 && world.triangles > 200 && world.heightRange[1] > 1.4 && world.heightRange[1] < 2.4 && world.width > 0.7 && world.triangles < 8000, world);
    check('Cloth is a real inventory item with a generated icon and a bush sits within walking distance of spawn', world.clothIcon.startsWith('data:image/png') && world.spawnDist < 80, world);

    // Teleport beside a real bush, aim at its centre with the actual camera and
    // let the regular E interaction path harvest it.
    const aimed = await page.evaluate((id) => {
      const b = __island.hemp.bushes.find((n) => n.id === id);
      __island.warp(b.x + 1.15, b.z);
      const p = __island.player.pos; p.y = __island.groundAt(p.x,p.z);
      const dx = b.x-p.x, dy = b.y+0.82*b.scale-(p.y+1.7), dz = b.z-p.z;
      __island.setYaw(Math.atan2(-dx,-dz)); __island.setPitch(Math.atan2(dy,Math.hypot(dx,dz)));
      return { id:b.id,y:p.y,ground:__island.groundAt(p.x,p.z) };
    }, world.nearId);
    await sleep(250);
    const before = await page.evaluate(() => ({ prompt: document.getElementById('pickup').textContent, shown: getComputedStyle(document.getElementById('pickup')).display, target: __island.hemp.target, cloth: __island.inventory.slots.filter((s)=>s&&s.id==='cloth').reduce((n,s)=>n+s.count,0), locked: !!document.pointerLockElement }));
    check('walking up and aiming at the hemp shows the E pickup prompt and targets that actual bush', before.target === aimed.id && /Hemp/.test(before.prompt) && before.shown !== 'none' && before.cloth === 0, before);
    if (process.env.SHOT) {
      // Hide only transient HUD debug overlays? Capture the actual game view.
      await page.screenshot({ path: path.join(__dirname, 'task58_hemp_bush.png') });
    }
    await page.keyboard.press('e'); await sleep(350);
    const after = await page.evaluate((id) => { const b=__island.hemp.bushes.find(n=>n.id===id); const m=b.mesh; const arr=new THREE.Matrix4(); m.getMatrixAt(b.inst,arr); return { alive:b.alive, matrixScale: new THREE.Vector3().setFromMatrixScale(arr).toArray(), cloth: __island.inventory.slots.filter((s)=>s&&s.id==='cloth').reduce((n,s)=>n+s.count,0), prompt: document.getElementById('pickup').style.display, countText:[...document.querySelectorAll('.slot .count')].filter(e=>e.textContent==='x10').length, clothSlot:__island.inventory.slots.findIndex(s=>s&&s.id==='cloth') }; }, aimed.id);
    check('real keyboard E harvests the bush once: its rendered instance disappears, inventory gains exactly 10 Cloth and the new stack displays a x10 slot count', after.alive === false && after.matrixScale.every((n)=>n===0) && after.cloth === 10 && after.clothSlot >= 0 && after.countText >= 1 && after.prompt === 'none', after);

    // A second already-connected player receives the live shared removal.
    const page2 = await open('&name=Observer'); await page2.mouse.click(640, 360); await sleep(250);
    const obs = await page2.evaluate((id) => { const b=__island.hemp.bushes.find(n=>n.id===id); const m=new THREE.Matrix4(); b.mesh.getMatrixAt(b.inst,m); return { alive:b.alive, scale:new THREE.Vector3().setFromMatrixScale(m).toArray(), countTotal:__island.hemp.bushes.reduce((n,x)=>n+(x.alive?1:0),0) }; }, aimed.id);
    check('another real browser client sees the same harvested bush removed from the shared world', obs.alive === false && obs.scale.every((n)=>n===0) && obs.countTotal === world.count-1, obs);
    // Late join snapshots carry that removal too.
    const page3 = await open('&name=Late'); await sleep(150);
    const late = await page3.evaluate((id) => { const b=__island.hemp.bushes.find(n=>n.id===id); return { alive:b.alive, total:__island.hemp.bushes.filter(x=>x.alive).length }; }, aimed.id);
    check('a late joiner receives the authoritative hemp removal in its welcome snapshot', late.alive === false && late.total === world.count-1, late);
    check('no page or console errors on any real browser client', errs.length === 0, errs.slice(0,5));
  } catch (e) { console.error('FATAL', e); checks.push(false); }
  if (browser) await browser.close();
  const passed = checks.filter(Boolean).length;
  console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1;
})();
