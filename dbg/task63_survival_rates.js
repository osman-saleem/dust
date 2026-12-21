// Live hunger/water: normal1/min, sprint10/min, both bars; multi-client sync,
// monotonic owner reports, persistent vitals and authoritative berry feeding.
// Run with fresh project server: node dbg/task63_survival_rates.js
'use strict';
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
    check('shared rules expose survival rates of exactly 1 per minute normally and 10 per minute while sprinting', rules.SURVIVAL_RATES.normalPerMinute === 1 && rules.SURVIVAL_RATES.sprintPerMinute === 10 && Object.isFrozen(rules.SURVIVAL_RATES), rules.SURVIVAL_RATES);
    const room = new Room('survival_unit_' + Date.now()); clearInterval(room.timer);
    const c = { id: 'psurvival001', name: 'Survivor', color: '#9dd8ff', guestId: 'psurvival001', guestName: 'Survivor', guestColor: '#9dd8ff', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
    room.join(c); c.sent.length = 0;
    const watcher = { id: 'psurvivalwatch', name: 'Watcher', color: '#ffffff', guestId: 'psurvivalwatch', guestName: 'Watcher', guestColor: '#ffffff', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
    room.join(watcher); watcher.sent.length = 0;
    room.handleOp(c, { op: 'player:state', state: { x: 0, y: 10, z: 0, yaw: 0, pitch: 0, health: 100, hunger: 100, water: 100, alive: true } });
    room.handleOp(c, { op: 'player:state', state: { x: 0, y: 10, z: 0, yaw: 0, pitch: 0, health: 100, hunger: 87.6, water: 91.4, alive: true } });
    const low = { hunger: c.player.hunger, water: c.player.water };
    room.handleOp(c, { op: 'player:state', state: { x: 0, y: 10, z: 0, yaw: 0, pitch: 0, health: 100, hunger: 100, water: 100, alive: true } });
    check('the room accepts owner-reported hunger/water decreases and broadcasts them; stale owner packets claiming full values cannot roll them back upward', low.hunger === 87.6 && low.water === 91.4 && c.player.hunger === 87.6 && c.player.water === 91.4 && watcher.sent.some((m) => m.t === 'player:state' && m.state.hunger === 87.6 && m.state.water === 91.4), { low, after: { hunger: c.player.hunger, water: c.player.water } });
    const inv = Array.from({ length: 30 }, (_, i) => i === 0 ? { id: 'berries', count: 1 } : null);
    room.handleOp(c, { op: 'player:loadout', inventory: inv, selected: 0 });
    room.handleOp(c, { op: 'player:eat', food: 'berries' });
    const fed = c.sent.find((m) => m.t === 'player:fed');
    check('authoritative berry eating consumes one physical stored berry and raises BOTH hunger and water by exactly +5 (hunger 87.6→92.6, water 91.4→96.4)', fed && fed.target === c.id && fed.amount === 5 && fed.appliedWater === 5 && fed.hunger === 92.6 && fed.water === 96.4 && c.player.hunger === 92.6 && c.player.water === 96.4 && c.profile.inventory[0] === null, { fed, p: { hunger: c.player.hunger, water: c.player.water }, inv: c.profile.inventory[0] });
    const before = c.sent.length; room.handleOp(c, { op: 'player:eat', food: 'berries' });
    check('eating again with no physical berry is ignored (no heal, no fed event, neither bar changes)', c.sent.length === before && c.player.hunger === 92.6 && c.player.water === 96.4, { new: c.sent.length - before, hunger: c.player.hunger, water: c.player.water });
    const ex = room.exportState(), restored = new Room('survival_restore'); clearInterval(restored.timer); restored.restoreState(JSON.parse(JSON.stringify(ex)));
    const pr = [...restored.profiles.values()].find((p) => p.player.id === c.id);
    check('both vitals persist in the saved player profile and restore without snapping to100 (including the +5 water restored by the berry)', pr && Math.abs(pr.player.hunger - 92.6) < 1e-9 && Math.abs(pr.player.water - 96.4) < 1e-9, pr && pr.player);
    room.leave(c); room.leave(watcher); clearInterval(room.timer); clearInterval(restored.timer);

    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    const ev = (fn, ...args) => page.evaluate(fn, ...args);
    const roomName = 'survival_browser_' + Date.now();
    await page.goto(`${BASE}/index.html?room=${roomName}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.survival && window.__island.multiplayer.online === true', { timeout: 120000 }); await sleep(700);
    const beforeStart = await ev(() => ({ started: __island.started, s: __island.survival.snapshot(), inv: __island.survival.snapshot().stats.simulatedSeconds }));
    await page.mouse.click(640, 360); await sleep(450);
    const observer = await browser.newPage(); await observer.setViewport({ width: 1280, height: 720 }); observer.on('pageerror', (e) => errs.push('OBSERVER PAGEERROR ' + e.message));
    await observer.goto(`${BASE}/index.html?room=${roomName}&name=Observer`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await observer.waitForFunction('window.__island && window.__island.multiplayer.online === true', { timeout: 120000 }); await observer.bringToFront(); await sleep(300); await page.bringToFront(); await sleep(350);
    const init = await ev(() => ({ cfg: __island.survival.config, snap: __island.survival.snapshot(), hudH: document.getElementById('vital-hunger').getAttribute('aria-valuenow'), hudW: document.getElementById('vital-water').getAttribute('aria-valuenow'), started: __island.started, alive: !__island.vitals.dead, health: __island.vitals.health }));

    // Real stationary time: just over two seconds, then convert to /min.
    const normal0 = await ev(() => ({ t: performance.now(), h: __island.vitals.hunger, w: __island.vitals.water, sprint: __island.survival.snapshot().sprinting }));
    await sleep(2200);
    const normal1 = await ev(() => ({ t: performance.now(), h: __island.vitals.hunger, w: __island.vitals.water, sprint: __island.survival.snapshot().sprinting }));
    const normalDt=(normal1.t-normal0.t)/1000, normalH=(normal0.h-normal1.h)/normalDt*60, normalW=(normal0.w-normal1.w)/normalDt*60;
    check('from the first real click both hunger and water continuously drain; ordinary standing/walking uses 1 point per minute on game time (measured real 2.2s)', beforeStart.started === false && init.started && init.cfg.normalPerMinute === 1 && init.cfg.sprintPerMinute === 10 && init.health === 100 && init.alive && normal0.sprint === false && normal1.sprint === false && normalH > .82 && normalH < 1.18 && normalW > .82 && normalW < 1.18 && Math.abs((normal0.h-normal1.h)-(normal0.w-normal1.w)) < .006, { init: { cfg: init.cfg, snap: init.snap }, normal0, normal1, normalH:+normalH.toFixed(4), normalW:+normalW.toFixed(4) });

    // Real held Shift+W: must actually sprint, and both bars drain ten times faster.
    await ev(() => { __island.warp(20, 20); __island.setYaw(0); __island.setPitch(0); __island.player.vel.set(0, 0, 0); __island.tick(.001); }); await sleep(300);
    const sprint0 = await ev(() => ({ t: performance.now(), h: __island.vitals.hunger, w: __island.vitals.water, x: __island.player.pos.x, z: __island.player.pos.z }));
    await page.keyboard.down('ShiftLeft'); await page.keyboard.down('KeyW'); await sleep(400);
    const duringSprint = await ev(() => ({ sprint: __island.survival.snapshot().sprinting, moving: __island.vel, s: __island.survival.snapshot() }));
    await sleep(1600); await page.keyboard.up('KeyW'); await page.keyboard.up('ShiftLeft');
    // keyup dispatch resumes the next animation frame asynchronously; sample
    // after the released-sprint state has actually been observed, not in the
    // same task that sent keyup (where the prior frame's sprint flag may remain).
    await page.waitForFunction(() => { const I = __island; return I.survival.snapshot().sprinting === false && !I.keys.KeyW && !I.keys.ShiftLeft; }, { timeout: 1500, polling: 'raf' }).catch(() => {});
    const sprint1 = await ev(() => ({ t: performance.now(), h: __island.vitals.hunger, w: __island.vitals.water, x: __island.player.pos.x, z: __island.player.pos.z, sprint: __island.survival.snapshot().sprinting, keys: Object.keys(__island.keys).filter((k)=>__island.keys[k]) }));
    const sprintDt=(sprint1.t-sprint0.t)/1000, sprintH=(sprint0.h-sprint1.h)/sprintDt*60, sprintW=(sprint0.w-sprint1.w)/sprintDt*60, moved=Math.hypot(sprint1.x-sprint0.x,sprint1.z-sprint0.z);
    check('real held Shift+W actually sprints and drains BOTH hunger and water at 10 points per minute (~10× normal), then releases cleanly', duringSprint.sprint && moved > 3.5 && !sprint1.sprint && sprint1.keys.length === 0 && sprintH > 8.4 && sprintH < 11.6 && sprintW > 8.4 && sprintW < 11.6 && Math.abs(sprintH - sprintW) < .3 && sprintH / normalH > 7.5 && sprintH / normalH < 13, { moved:+moved.toFixed(3), sprintDt:+sprintDt.toFixed(3), sprintH:+sprintH.toFixed(4), sprintW:+sprintW.toFixed(4), ratio:+(sprintH/normalH).toFixed(2), during:{sprint:duringSprint.sprint,s:duringSprint.s}, end:sprint1 });

    // Another real player gets live synced hunger/water values.
    await observer.bringToFront(); await sleep(400);
    const remote = await observer.evaluate((id) => { const r=__island.multiplayer.remotePlayers.find((p)=>p.id===id); return r ? {hunger:r.hunger,water:r.water,alive:r.alive} : null; }, await ev(() => __island.multiplayer.id));
    const localAt = await ev(() => ({h:__island.vitals.hunger,w:__island.vitals.water}));
    check('another real browser receives the same player draining hunger and water live (observer roster values match owner within network rounding)', remote && Math.abs(remote.hunger-localAt.h)<.2 && Math.abs(remote.water-localAt.w)<.2 && remote.hunger<99.95 && remote.water<99.95 && remote.alive, {remote,localAt});
    await page.bringToFront(); await sleep(350);

    // Hold berries food: local +5 and server-authoritative fed event to observer.
    const feedBefore = await ev(() => { const I=__island; I.survival.advance(300, { sprinting: false }); const s=I.survival.snapshot(); I.addItem('berries',1); renderSlots(); return { h:s.hunger, w:s.water }; });
    await sleep(350);
    await ev(() => { const I=__island,inv=I.inventory.slots,slot=inv.findIndex((s)=>s&&s.id==='berries'),tmp=inv[24]; inv[24]=inv[slot]; inv[slot]=tmp; renderSlots(); I.inventory.selectHotbar(0); }); await sleep(650);
    const clickT=Date.now(); await page.mouse.click(640,360);
    const ate=await page.waitForFunction(()=>__island.berriesFood.stats.completed===1,{timeout:3500}).then(()=>true).catch(()=>false); const ateMs=Date.now()-clickT; await sleep(180);
    const feedAfter=await ev(() => ({h:__island.vitals.hunger,w:__island.vitals.water,stats:__island.berriesFood.stats,inv:__island.inventory.slots[24]}));
    check('with functional hunger and water, eating one real held berry over the one-second LMB timer restores an equal +5 to BOTH hunger and water at completion, consumes the physical item and updates the HUD', ate && feedBefore.h < 100 && feedBefore.h > 90 && feedBefore.w < 100 && feedBefore.w > 80 && feedAfter.h > feedBefore.h + 4.7 && feedAfter.h < feedBefore.h + 5.02 && Math.abs(feedAfter.h-feedBefore.h-5)<.2 && feedAfter.w > feedBefore.w + 4.7 && feedAfter.w < feedBefore.w + 5.02 && Math.abs(feedAfter.w-feedBefore.w-5)<.2 && Math.abs((feedAfter.h-feedBefore.h)-(feedAfter.w-feedBefore.w))<.08 && feedAfter.stats.completed===1 && feedAfter.stats.restored>4.8 && feedAfter.stats.waterRestored>4.8 && feedAfter.inv===null, {ateMs,feedBefore,feedAfter});
    await observer.bringToFront(); await sleep(500);
    const fedRemote=await observer.evaluate((id)=>{const r=__island.multiplayer.remotePlayers.find(p=>p.id===id);return r?{hunger:r.hunger,water:r.water}:null;},await ev(()=>__island.multiplayer.id));
    check('observer receives BOTH raised hunger and raised water after berry eating (authoritative player:fed/player state), not just the local HUD', fedRemote && Math.abs(fedRemote.hunger-feedAfter.h)<.2 && fedRemote.hunger>feedBefore.h+4.7 && Math.abs(fedRemote.water-feedAfter.w)<.2 && fedRemote.water>feedBefore.w+4.7, { fedRemote, local: { hunger:feedAfter.h, water:feedAfter.w }, feedBefore });
    await page.bringToFront(); await sleep(250);

    // Deterministic integrated game-time check while rAF is paused.
    await ev(() => { window.__t63raf=window.requestAnimationFrame; window.requestAnimationFrame=()=>0; }); await sleep(180);
    const det=await ev(() => { const S=__island.survival; const snap=()=>({h:S.hunger,w:S.water}); const a=snap(); S.advance(60); const b=snap(); S.advance(60); const c=snap(); S.advance(60,{sprinting:true}); const d=snap(); const beforeBig=S.snapshot(); S.advance(10000); const zero=S.snapshot(); return {a,b,c,d,zero,beforeBig,deltas:{aHb:a.h-b.h,aWb:a.w-b.w,bHc:b.h-c.h,bWc:b.w-c.w,cHd:c.h-d.h,cWd:c.w-d.w},hud:[document.getElementById('vital-hunger').getAttribute('aria-valuenow'),document.getElementById('vital-water').getAttribute('aria-valuenow')],stats:S.stats}; });
    const okD=Math.abs(det.a.h-det.b.h-1)<1e-6 && Math.abs(det.a.w-det.b.w-1)<1e-6 && Math.abs(det.b.h-det.c.h-1)<1e-6 && Math.abs(det.b.w-det.c.w-1)<1e-6 && Math.abs(det.c.h-det.d.h-10)<1e-6 && Math.abs(det.c.w-det.d.w-10)<1e-6 && det.zero.hunger===0 && det.zero.water===0 && det.hud[0]==='0' && det.hud[1]==='0' && det.beforeBig.stats.lastRatePerMinute===10;
    check('integrated 60 s normal drains exactly 1.00 from each bar; a second normal minute drains another 1.00; one 60 s sprint drains exactly 10.00; values clamp at 0', okD, { okD, deltas:det.deltas, zero:{h:det.zero.hunger,w:det.zero.water}, hud:det.hud, lastRate:det.beforeBig.stats.lastRatePerMinute });
    await ev(() => { window.requestAnimationFrame=window.__t63raf; }); await sleep(150);
    check('no page or console errors during real-time draining, sprint, replication, feeding or deterministic rate checks', errs.length === 0, errs.slice(0,6));
  } catch (e) { console.error('FATAL', e); checks.push(false); }
  if (browser) await browser.close();
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length); process.exitCode = passed === checks.length ? 0 : 1;
})();
