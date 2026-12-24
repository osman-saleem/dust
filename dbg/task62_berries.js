// Red berries on existing double-size bushes: per-berry E pickup, shared
// five-minute regrowth clock, held Berries, real LMB one-second eating timer
// using the hotbar reload pie and +5 hunger AND +5 water on completion.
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
  let browser; const errs = [];
  try {
    check('shared catalog adds stackable food Berries and exact 300000 ms regrowth / 1000 ms eating / +5 hunger AND +5 water tuning', rules.ITEMS.berries && rules.ITEMS.berries.name === 'Berries' && rules.ITEMS.berries.stack === 1000 && rules.ITEMS.berries.food === true && rules.BERRY_REGROW_MS === 300000 && rules.BERRY_EAT_MS === 1000 && rules.BERRY_HUNGER_RESTORE === 5 && rules.BERRY_WATER_RESTORE === 5 && !rules.CRAFT_RECIPES.some((r) => r.id === 'berries'), { item: rules.ITEMS.berries, regrow: rules.BERRY_REGROW_MS, eat: rules.BERRY_EAT_MS, restore: [rules.BERRY_HUNGER_RESTORE, rules.BERRY_WATER_RESTORE] });

    const room = new Room('berries_unit_' + Date.now()); clearInterval(room.timer);
    const c = { id: 'pberryunit01', name: 'Picker', color: '#9dd8ff', guestId: 'pberryunit01', guestName: 'Picker', guestColor: '#9dd8ff', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
    room.join(c); c.sent.length = 0;
    room.handleOp(c, { op: 'berry:pick', id: 'berry-42', index: 2 });
    const firstPick = c.sent.find((m) => m.t === 'berry:pick');
    check('room accepts a real berry slice pickup and broadcasts berry-42 index2 to everyone', firstPick && firstPick.id === 'berry-42' && firstPick.index === 2 && firstPick.by === c.id && typeof firstPick.at === 'number' && room.world.berries.get('berry-42').picked['2'] === firstPick.at, firstPick);
    const n = c.sent.length; room.handleOp(c, { op: 'berry:pick', id: 'berry-42', index: 2 }); room.handleOp(c, { op: 'berry:pick', id: 'berry-42', index: 99 }); room.handleOp(c, { op: 'berry:pick', id: 'bad', index: 0 });
    check('duplicate, out-of-range and forged berry picks are ignored (no extra berries or broadcasts)', c.sent.length === n && Object.keys(room.world.berries.get('berry-42').picked).join() === '2', { newMessages: c.sent.length - n, state: room.world.berries.get('berry-42') });
    const restored = new Room('berries_restore'); clearInterval(restored.timer); restored.restoreState(JSON.parse(JSON.stringify(room.exportState())));
    check('picked berry slice and its timestamp survive persistence export/restore and late-join snapshot', restored.world.berries.get('berry-42').picked['2'] === firstPick.at && restored.snapshot().berries.some((b) => b.id === 'berry-42' && b.picked['2'] === firstPick.at), restored.snapshot().berries);
    room.tick();
    check('before five minutes the slice is still picked (tick emits no ripe event)', !room.world.berries.get('berry-42').picked['2'] ? false : !c.sent.some((m) => m.t === 'berry:ripe'), room.world.berries.get('berry-42'));
    room.world.berries.get('berry-42').picked['2'] = Date.now() - rules.BERRY_REGROW_MS - 5; room.tick();
    const ripe = c.sent.find((m) => m.t === 'berry:ripe');
    check('after exactly five minutes the authoritative tick emits berry:ripe for only that slice and clears its picked record', ripe && ripe.id === 'berry-42' && ripe.berries.length === 1 && ripe.berries[0] === 2 && !room.world.berries.has('berry-42'), ripe);
    room.leave(c); clearInterval(room.timer); clearInterval(restored.timer);

    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    const ev = (fn, ...args) => page.evaluate(fn, ...args);
    const roomName = 'berries_browser_' + Date.now();
    await page.goto(`${BASE}/index.html?room=${roomName}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.berries && window.__island.multiplayer.online === true', { timeout: 120000 }); await sleep(700);
    await page.mouse.click(640, 360); await sleep(300);
    const world = await ev(() => { const I=__island, B=I.berries, bushEntries=I.foliage.instances.filter((e)=>e.type==='bush'); return { stats:B.stats, mesh:B.slices[0].bush.berries[0] && B.stats.meshInstances, bushes:bushEntries.length, berryBushes:B.bushes.length, bushMin:Math.min(...bushEntries.map((e)=>e.scale)),bushMax:Math.max(...bushEntries.map((e)=>e.scale)),bushAvg:bushEntries.reduce((a,e)=>a+e.scale,0)/bushEntries.length, fernMax:Math.max(...I.foliage.instances.filter((e)=>e.type==='fern').map((e)=>e.scale)), red:B.slices.every((s)=>s.radius>0.08), icon:I.items.berries.iconUrl.slice(0,30), near:B.bushes.filter((b)=>Math.hypot(b.entry.x-I.player.pos.x,b.entry.z-I.player.pos.z)<120).slice(0,18).map((b)=>({id:b.id,x:b.entry.x,z:b.entry.z,scale:b.entry.scale,berries:b.berries.map((q)=>({index:q.index,x:q.x,y:q.y,z:q.z}))})) }; });
    check('existing wild bushes are twice their former size (world scales ~1.64–2.54; ferns unchanged); Slice D owner decision: only every 10th bush bears berries (ceil(bushes/10) berry bushes), with six individually placed red fruit spheres per berry bush rendered by one instanced mesh', world.bushes > 1000 && world.bushMin >= 1.63 && world.bushMax <= 2.56 && world.bushAvg > 1.7 && world.fernMax < 1.3 && world.berryBushes === Math.ceil(world.bushes / 10) && world.stats.total === world.berryBushes * 6 && world.stats.ripe === world.stats.total && world.stats.meshInstances === world.stats.total && world.stats.drawCalls === 1 && world.red && world.icon.startsWith('data:image/png') && world.stats.slicesPerBush === 6, { ...world, near: undefined, stats: world.stats });

    // Approach a real berry on a nearby bush and aim the real camera at it.
    let aimed = null;
    for (const b of world.near) {
      for (const berry of b.berries) {
        const dx = berry.x - b.x, dz = berry.z - b.z, len = Math.hypot(dx, dz) || 1, dist = 1.18 * b.scale + 0.35;
        const sx = b.x + dx / len * dist, sz = b.z + dz / len * dist;
        const state = await ev(({sx,sz,berry}) => { const I=__island; I.warp(sx,sz); const p=I.player.pos; p.y=I.groundAt(sx,sz); I.player.vel.set(0,0,0); I.tick(.001); const eye=I.camera.position; const dx=berry.x-eye.x,dy=berry.y-eye.y,dz=berry.z-eye.z; I.setYaw(Math.atan2(-dx,-dz)); I.setPitch(Math.atan2(dy,Math.hypot(dx,dz))); return { by:I.berries.target, prompt:document.getElementById('pickup').textContent, shown:document.getElementById('pickup').style.display, pos:p.toArray(), eye:eye.toArray() }; }, {sx,sz,berry});
        await sleep(140);
        state.by = await ev(() => __island.berries.target); state.prompt = await ev(() => document.getElementById('pickup').textContent); state.shown = await ev(() => document.getElementById('pickup').style.display);
        if (state.by === b.id + ':' + berry.index && /Berries/.test(state.prompt) && state.shown === 'block') { aimed = { berry, bush: b, state }; break; }
      }
      if (aimed) break;
    }
    check('walking up to the enlarged bush and aiming at one red fruit shows the real E Berries prompt and targets that exact slice', !!aimed, aimed && { berry: aimed.berry, state: aimed.state });
    if (!aimed) throw new Error('no berry view target found');
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task62_berry_bush.png') });
    await page.keyboard.press('e'); await sleep(380);
    const picked = await ev(({id,index}) => { const I=__island, B=I.berries, berry=B.slices.find((q)=>q.id===id&&q.index===index), bush=berry.bush; return { id,index,count:I.inventory.slots.filter((s)=>s&&s.id==='berries').reduce((n,s)=>n+s.count,0), slot:I.inventory.slots.findIndex(s=>s&&s.id==='berries'), ripe:berry.ripe, pickedAt:berry.pickedAt, growIn:berry.growAt-performance.now(), pickedStat:B.stats.picked, requests:B.stats.requests, siblings:bush.berries.filter(q=>q.ripe).length, target:B.target, prompt:document.getElementById('pickup').style.display, storage:I.berries.slices.filter(q=>!q.ripe).length }; }, {id:aimed.bush.id,index:aimed.berry.index});
    check('real keyboard E picks exactly one berry: +1 physical Berries item in inventory, only that slice hidden/picked and five sibling berries on the same bush remain ripe for another pickup', picked.count === 1 && picked.slot >= 0 && picked.ripe === false && picked.pickedAt > 0 && picked.growIn > 299000 && picked.pickedStat === 1 && picked.requests === 1 && picked.siblings === 5 && picked.storage === 1 && picked.target !== picked.id + ':' + picked.index, picked);
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task62_berries_picked.png') });

    // Late real browser gets authoritative picked snapshot; it does not re-show the red sphere.
    const late = await browser.newPage(); await late.setViewport({ width: 1280, height: 720 }); late.on('pageerror', (e) => errs.push('LATE PAGEERROR ' + e.message));
    await late.goto(`${BASE}/index.html?room=${roomName}&name=Late`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await late.waitForFunction('window.__island && window.__island.berries && __island.multiplayer.online === true', { timeout: 120000 }); await late.bringToFront(); await sleep(350);
    const lateView = await late.evaluate(({id,index}) => { const I=__island,b=I.berries.slices.find(q=>q.id===id&&q.index===index); return { ripe:b.ripe, picked:b.bush.berries.filter(q=>!q.ripe).length, stats:I.berries.stats }; }, {id:aimed.bush.id,index:aimed.berry.index});
    // Expose the instance matrix through the Mesh's own matrix at index.
    const lateMatrix = await late.evaluate(({id,index}) => { const I=__island,b=I.berries.slices.find(q=>q.id===id&&q.index===index),mesh=I.scene.getObjectByName('bush_berries_instanced'),m=new THREE.Matrix4(); mesh.getMatrixAt(b.instance,m); return new THREE.Vector3().setFromMatrixScale(m).toArray(); }, {id:aimed.bush.id,index:aimed.berry.index});
    check('a late real browser receives the shared picked slice as hidden in its instanced berry mesh while the rest remain ripe', lateView.ripe === false && lateView.picked === 1 && lateView.stats.ripe === world.stats.total - 1 && lateMatrix.every((v)=>v===0), { lateView, lateMatrix });
    await page.bringToFront(); await sleep(450);

    // Put the physical stack on hotbar select0, hold the red cluster in hand.
    const held = await ev(() => { const I=__island,inv=I.inventory.slots; const slot=inv.findIndex((s)=>s&&s.id==='berries'); const tmp=inv[24]; inv[24]=inv[slot]; inv[slot]=tmp; renderSlots(); I.inventory.selectHotbar(0); return { vm:I.vm, name:I.vmGroup.children[0]?.name, children:I.vmGroup.children[0]?.children.length, redMeshes:I.vmGroup.children[0]?.children.filter((m)=>m.material&&m.material.color&&m.material.color.r>.45&&m.material.color.g<.35).length, hotbar:inv[24], hunger:I.vitals.hunger, cfg:{duration:I.berriesFood.durationMs,restore:I.berriesFood.restore,waterRestore:I.berriesFood.waterRestore,config:I.berriesFood.config} }; });
    await sleep(700);
    check('crafted-free foraged Berries stack equips as a visible procedural cluster of red fruit with leaf/stem, and exposes 1000 ms / +5 hunger AND +5 water config', held.vm === 'berries' && held.name === 'berries-held-model' && held.children >= 9 && held.redMeshes >= 5 && held.hotbar.id === 'berries' && held.cfg.duration === 1000 && held.cfg.restore === 5 && held.cfg.waterRestore === 5 && held.cfg.config.hungerRestore === 5 && held.cfg.config.waterRestore === 5, held);
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task62_berries_holding.png') });

    // Create equal, non-full values for the restoration check (the ongoing
    // hunger/water backlog item makes both live during normal play).
    await ev(() => { hunger = 94; waterLevel = 94; renderVitals(); });
    const clickAt = Date.now(); await page.mouse.click(640, 360); await sleep(260);
    const eating = await ev(() => { const I=__island,B=I.berriesFood,r=B.active,slot=document.querySelectorAll('#hotbar .slot')[0],pie=slot.querySelector('.reload-pie'); return { active:r, hunger:I.vitals.hunger, water:I.vitals.water, count:I.inventory.slots[24]?.count, cls:slot.classList.contains('reloading'), display:getComputedStyle(pie).display, gone:pie.style.getPropertyValue('--reload-gone'), weapon:slot.dataset.reloading, prog:pie.dataset.progress, bg:getComputedStyle(pie).backgroundImage.slice(0,80), stats:B.stats, icon:getComputedStyle(slot).backgroundImage.slice(0,28), aria:slot.getAttribute('aria-label') }; });
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task62_berries_eating.png') });
    check('real LMB holding Berries starts one plain 1000 ms eat timer, showing the same gold reload-sector pie over the hotbar inventory icon while both hunger and water (natural tiny drain only) and the stack remain unchanged early', eating.active && eating.active.durationMs === 1000 && eating.active.remainingMs > 550 && eating.active.remainingMs < 1000 && eating.hunger < 94 && eating.hunger > 93.8 && eating.water < 94 && eating.water > 93.8 && eating.count === 1 && eating.cls && eating.display === 'block' && eating.weapon === 'berries' && eating.gone.endsWith('deg') && parseFloat(eating.gone) > 0 && eating.prog && eating.bg.includes('conic-gradient') && eating.stats.started === 1 && eating.stats.completed === 0 && eating.icon.includes('url('), { ...eating, icon: undefined, bg: eating.bg });
    const ate = await page.waitForFunction(() => __island.berriesFood.stats.completed === 1, { timeout: 3500 }).then(() => true).catch(() => false); const ateAt = Date.now(); await sleep(180);
    const done = await ev(() => { const I=__island,slot=document.querySelectorAll('#hotbar .slot')[0],pie=slot.querySelector('.reload-pie'); return { hunger:I.vitals.hunger, water:I.vitals.water, aria:document.getElementById('vital-hunger').getAttribute('aria-valuenow'), ariaWater:document.getElementById('vital-water').getAttribute('aria-valuenow'), count:I.inventory.slots[24], active:I.berriesFood.active, cls:slot.classList.contains('reloading'), gone:pie.style.getPropertyValue('--reload-gone'), stats:I.berriesFood.stats, vm:I.vm }; });
    check('after the real one-second timer completes, exactly one Berries item is consumed, BOTH hunger and water rise equally by about +5 from their live pre-eat values to ~99 (capped at100), HUD bars update, pie disappears and no early consumption occurred', ate && ateAt - clickAt >= 900 && eating.count === 1 && eating.hunger < 94 && eating.hunger > 93.8 && done.hunger > 98.8 && done.hunger <= 99.05 && done.water > 98.8 && done.water <= 99.05 && Math.abs((done.hunger - 94) - (done.water - 94)) < .05 && done.aria === '99' && done.ariaWater === '99' && done.count === null && done.active === null && !done.cls && done.gone === '' && done.vm !== 'berries' && done.stats.started === 1 && done.stats.completed === 1 && done.stats.restored > 4.95 && done.stats.waterRestored > 4.95 && Math.abs(done.stats.restored - done.stats.waterRestored) < .05, { wallMs: ateAt - clickAt, done });
    check('no page or console errors during berry picking, late-join visibility, holding or eating', errs.length === 0, errs.slice(0, 6));
  } catch (e) { console.error('FATAL', e); checks.push(false); }
  if (browser) await browser.close();
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length); process.exitCode = passed === checks.length ? 0 : 1;
})();
