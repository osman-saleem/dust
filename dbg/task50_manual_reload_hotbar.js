// Task 50 regression: numeric magazine counts beside hotbar guns, no 1–6 key
// numbers, zero automatic reloads, manual R only, one-second reload per gun,
// firing blocked while loading, and a full-circle radial countdown pie.
// Run: SHOT=1 node dbg/task50_manual_reload_hotbar.js
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, t) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= t;
(async () => {
  const checks = []; const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1900) : '')); };
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 }); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  const ev = (fn, ...args) => page.evaluate(fn, ...args);
  const shot = async (file) => { if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, file) }); };
  await page.goto(`${BASE}/index.html?room=reloadui_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.guns && window.__island.multiplayer.online', { timeout: 60000 }); await sleep(700);
  await page.mouse.click(640, 360); await sleep(500);
  await ev(() => { const I = __island, s = I.inventory.slots; for (const [hot, id] of [[24, 'rifle'], [28, 'uzi']]) { const i = s.findIndex((x) => x && x.id === id); [s[hot], s[i]] = [s[i], s[hot]]; } renderSlots(); I.inventory.selectHotbar(4); });
  await sleep(950);
  const hud = () => ev(() => [...document.querySelectorAll('#hotbar .slot')].map((s) => { const c = s.querySelector('.count'), p = s.querySelector('.reload-pie'), cs = getComputedStyle(p); return { ammo: s.dataset.ammo || null, text: c.textContent, countClass: c.className, slotClass: s.className, pie: p ? { display: cs.display, borderRadius: cs.borderRadius, bg: cs.backgroundImage, varGone: p.style.getPropertyValue('--reload-gone'), progress: p.dataset.progress ?? null, remainingMs: p.dataset.remainingMs ?? null, z: cs.zIndex, w: cs.width, h: cs.height } : null, aria: s.getAttribute('aria-label') }; }));
  const state = () => ev(() => ({ st: __island.guns.state, stats: __island.guns.stats, vmx: __island.vm }));
  const initialHud = await hud();
  const initial = await state();
  check('hotbar key numbers 1–6 are gone: no .num node exists in any slot, all six hotbar slots have only their icon/count (and hidden reload pies)', await ev(() => document.querySelectorAll('.slot .num').length === 0 && document.querySelectorAll('#hotbar .slot > .num').length === 0) && initialHud.length === 6 && initialHud.every((s) => s.pie && s.pie.display === 'none'), initialHud.map((s) => ({ text: s.text, pie: s.pie.display })));
  check('both hotbar firearms show their loaded magazine as a plain number beside the gun icon: Rifle16 and Uzi30 (not stack count / not x-prefixed)', initialHud[0].ammo === '16' && initialHud[0].text === '16' && initialHud[4].ammo === '30' && initialHud[4].text === '30' && initialHud.filter((s) => s.ammo !== null).length === 2 && initialHud.every((s) => s.text === '' || /^\d+$/.test(s.text) || s.text.startsWith('x')), initialHud.map((s) => ({ slotText: s.text, ammo: s.ammo })));
  await shot('task50_ammo_badges.png');
  await ev(() => { const I = __island; I.guns.startTrigger(); I.guns.releaseTrigger(); });
  const afterUziOne = await hud(); const one = await state();
  check('firing an Uzi round decrements its hotbar number immediately30→29 while the Rifle badge remains16', afterUziOne[4].text === '29' && afterUziOne[4].ammo === '29' && afterUziOne[0].text === '16' && one.st.magazines.uzi === 29, { badges: afterUziOne.map((s) => s.text), mags: one.st.magazines });
  const uziBadgeColor = await ev(() => { const c = document.querySelectorAll('#hotbar .slot')[4].querySelector('.count'); return { font: getComputedStyle(c).fontSize, weight: getComputedStyle(c).fontWeight, right: getComputedStyle(c).right, bottom: getComputedStyle(c).bottom, color: getComputedStyle(c).color }; });
  check('loaded-round badges are larger bright numerals anchored bottom-right on the gun tile', uziBadgeColor.font === '27px' && Number(uziBadgeColor.weight) >= 700 && uziBadgeColor.right === '7px' && uziBadgeColor.bottom === '5px', uziBadgeColor);
  await ev(() => { const I = __island; I.guns.reset(); I.setPitch(0); I.setYaw(0); I.tick(.001); }); await sleep(250);
  const beforeHold = await state();
  await page.mouse.down({ button: 'left' });
  const emptyHeld = await page.waitForFunction((base) => __island.guns.state.magazines.uzi === 0 && __island.guns.stats.uziShots >= base + 30, { timeout: 12000 }, beforeHold.stats.uziShots).then(() => true).catch(() => false);
  await sleep(360); // continue physically holding LMB over the empty gun
  const stillEmpty = await state(); const emptyHud = await hud();
  await page.mouse.up({ button: 'left' }); await sleep(120);
  check('holding the real Uzi trigger fires its30-round magazine to0 and then stops: no auto-reload starts, no extra shot/reserve use, badge is a red0', emptyHeld && stillEmpty.st.magazines.uzi === 0 && stillEmpty.stats.uziShots === beforeHold.stats.uziShots + 30 && stillEmpty.stats.autoReloads === 0 && stillEmpty.stats.reloadsStarted === 0 && stillEmpty.st.reloading === false && stillEmpty.st.reserve['9mm'] === beforeHold.st.reserve['9mm'] && emptyHud[4].text === '0' && emptyHud[4].countClass.includes('empty') && emptyHud[4].pie.display === 'none', { held: emptyHeld, shotsDelta: stillEmpty.stats.uziShots - beforeHold.stats.uziShots, mag: stillEmpty.st.magazines, reserve: stillEmpty.st.reserve, autoReloads: stillEmpty.stats.autoReloads, badge: emptyHud[4] });

  // Deterministic real-game-time stepping for exact radial angles.
  await ev(() => { window.__rlyRAF = window.requestAnimationFrame.bind(window); window.__rlyDelta = clock.getDelta; window.requestAnimationFrame = () => 0; window.__rlyDt = .025; clock.getDelta = () => window.__rlyDt; }); await sleep(250);
  const reserveBeforeUziReload = (await state()).st.reserve['9mm'];
  await page.keyboard.press('KeyR'); await sleep(30);
  const start = await state(), hud0 = (await hud())[4];
  check('pressing R with an empty Uzi starts one manual reload: loading=true, remaining1000ms/progress0, ammo/reserve still0/128 until completion, the indicator is a76px full circular disc centered on top of its gun tile', start.st.reloading && start.st.reload.weapon === 'uzi' && start.st.reload.remainingMs === 1000 && start.st.reload.progress === 0 && start.st.reload.durationMs === 1000 && start.st.magazines.uzi === 0 && start.st.reserve['9mm'] === reserveBeforeUziReload && start.stats.reloadsStarted === 1 && hud0.slotClass.includes('reloading') && hud0.pie.display === 'block' && hud0.pie.borderRadius === '50%' && hud0.pie.w === '76px' && hud0.pie.h === '76px' && hud0.pie.varGone === '0.00deg' && hud0.pie.progress === '0.00000' && hud0.pie.z === '2' && Number(hud0.pie.bg.includes('conic-gradient')) && hud0.aria === 'Reloading Uzi: 0% complete', { state: start.st.reload, hud: hud0 });
  const center = await ev(() => { const s = document.querySelectorAll('#hotbar .slot')[4], p = s.querySelector('.reload-pie'), a = s.getBoundingClientRect(), b = p.getBoundingClientRect(), c = s.querySelector('.count'); return { slotC: [a.left + a.width / 2, a.top + a.height / 2], pieC: [b.left + b.width / 2, b.top + b.height / 2], countZ: getComputedStyle(c).zIndex, countColor: getComputedStyle(c).color, slotAmmo: s.dataset.ammo }; });
  check('the reload pie is centered over the gun icon (not the screen/viewmodel) and the vacated-round count0 stays visible above it in warm red', near(center.slotC[0], center.pieC[0], .01) && near(center.slotC[1], center.pieC[1], .01) && Number(center.countZ) > Number(hud0.pie.z) && center.slotAmmo === '0' && center.countColor === 'rgb(255, 143, 125)', center);
  await shot('task50_reload_start.png');
  await ev(() => animate());
  const afterOne = await state(), hOne = (await hud())[4];
  await ev(() => { for (let i = 0; i < 9; i++) animate(); });
  const quarter = await state(), hQuarter = (await hud())[4]; await shot('task50_reload_quarter.png');
  check('timer runs on capped game frames of25ms: .025 progress at frame1, .25 after10 frames, remaining975→750ms; angle9°→90° and badge still0 with no ammo moved yet', near(afterOne.st.reload.progress, .025, 1e-6) && near(afterOne.st.reload.remainingMs, 975, 1e-4) && near(Number(hOne.pie.progress), .025, 1e-5) && hOne.pie.varGone === '9.00deg' && hOne.pie.display === 'block' && near(quarter.st.reload.progress, .25, 1e-6) && near(quarter.st.reload.remainingMs, 750, 1e-4) && near(Number(hQuarter.pie.progress), .25, 1e-5) && hQuarter.pie.varGone === '90.00deg' && hQuarter.pie.display === 'block' && quarter.st.magazines.uzi === 0 && quarter.st.reserve['9mm'] === reserveBeforeUziReload, { frame1: afterOne.st.reload, hud1: hOne, quarter: quarter.st.reload, hudQuarter: hQuarter });
  const beforeBlocked = await state();
  const blockedShot = await ev(() => { const I = __island; const f = I.guns.startTrigger(); I.guns.releaseTrigger(); return f; });
  const blocked = await state();
  await page.keyboard.press('KeyR'); await sleep(25);
  const repeated = await state(), hRepeat = (await hud())[4];
  check('the reload cannot be bypassed or restarted: clicking/holding trigger while loading is inert (no bullet, mag/reserve unchanged) and another R leaves the same countdown/start timestamp in place', blockedShot === false && blocked.st.reload.remainingMs === 750 && blocked.st.magazines.uzi === 0 && blocked.st.reserve['9mm'] === reserveBeforeUziReload && blocked.stats.uziShots === beforeBlocked.stats.uziShots && repeated.st.reload.remainingMs === 750 && repeated.st.reload.startedAt === start.st.reload.startedAt && repeated.stats.reloadsStarted === 1 && hRepeat.pie.progress === '0.25000' && hRepeat.pie.varGone === '90.00deg', { blockedShot, before: beforeBlocked.st.reload, blocked: blocked.st.reload, repeated: repeated.st.reload, starts: repeated.stats.reloadsStarted });
  await ev(() => { for (let i = 0; i < 25; i++) animate(); });
  const nearDone = await state(), hNear = (await hud())[4]; await shot('task50_reload_almost.png');
  check('at875ms only45 degrees of gold remain; the transparent radial wedge spans315°, grew monotonically9→90→315 while progress rose', near(nearDone.st.reload.remainingMs, 125, .001) && near(nearDone.st.reload.progress, .875, 1e-6) && hNear.pie.varGone === '315.00deg' && hNear.pie.progress === '0.87500' && hNear.pie.display === 'block' && nearDone.st.magazines.uzi === 0, { state: nearDone.st.reload, hud: hNear });
  await ev(() => { for (let i = 0; i < 5; i++) animate(); });
  const done = await state(), hDone = (await hud())[4]; await shot('task50_reload_complete.png');
  check('after exactly1000ms of game-time countdown the pie disappears, the Uzi badge jumps0→30,30 real9mm rounds leave reserve128→98, and completion stats record a manual1000ms reload', done.st.reloading === false && done.st.reload === null && done.st.magazines.uzi === 30 && done.st.reserve['9mm'] === reserveBeforeUziReload - 30 && done.stats.reloadsCompleted === 1 && done.stats.roundsReloaded === 30 && done.stats.lastReload.weapon === 'uzi' && done.stats.lastReload.rounds === 30 && done.stats.lastReload.durationMs === 1000 && done.stats.lastReload.automatic === false && done.stats.lastReload.completedAt >= done.stats.lastReload.startedAt && hDone.text === '30' && hDone.ammo === '30' && !hDone.slotClass.includes('reloading') && hDone.pie.display === 'none' && hDone.pie.varGone === '' && hDone.pie.progress === null && hDone.aria === null, { state: done.st, hud: hDone, last: done.stats.lastReload });
  await ev(() => { window.requestAnimationFrame = window.__rlyRAF; clock.getDelta = window.__rlyDelta; animate(); }); await sleep(300);

  // Rifle uses the same manual one-second path, measured on real animation frames.
  await ev(() => { const I = __island; I.setPitch(0); I.setYaw(0); I.tick(.001); I.guns.reset(); I.inventory.selectHotbar(0); }); await sleep(650);
  const beforeRifleDrain = await state();
  const drained = await ev(async () => { const I = __island, wait = (ms) => new Promise((r) => setTimeout(r, ms)); let ok = 0; for (let i = 0; i < 16; i++) { const t0 = performance.now(); while (I.guns.state.cooldownMs.rifle > 0 && performance.now() - t0 < 1600) await wait(8); await wait(14); if (I.guns.startTrigger()) ok++; I.guns.releaseTrigger(); } return { ok, state: I.guns.state, stats: I.guns.stats }; });
  const drainedHud = await hud();
  check('Rifle can be emptied16→0 by trigger pulls only; no auto reload, reserve untouched, badge reads0 in red', drained.ok === 16 && drained.state.magazines.rifle === 0 && drained.state.reloading === false && drained.state.reserve.rifle === beforeRifleDrain.st.reserve.rifle && drained.stats.autoReloads === 0 && drained.stats.reloadsStarted === 1 && drained.stats.rifleShots === beforeRifleDrain.stats.rifleShots + 16 && drainedHud[0].text === '0' && drainedHud[0].countClass.includes('empty'), { accepted: drained.ok, guns: drained.state, starts: drained.stats.reloadsStarted, badge: drainedHud[0].text });
  const rifleReserveBefore = drained.state.reserve.rifle;
  await page.keyboard.press('KeyR'); await sleep(70);
  const rDuring = await state(), rHud = (await hud())[0], rWallStart = await ev(() => performance.now());
  const rCompleted = await page.waitForFunction(() => { const s = __island.guns.state; return s.magazines.rifle === 16 && !s.reloading && __island.guns.stats.lastReload.weapon === 'rifle'; }, { timeout: 3500 }).then(() => true).catch(() => false);
  const rDone = await state(), rDoneHud = (await hud())[0], rWall = await ev(() => performance.now());
  const rDuration = rDone.stats.lastReload.completedAt - rDone.stats.lastReload.startedAt;
  check('real R on empty Rifle starts its own visible countdown; it completes after about one real second (not instantly), fills16 by moving16 from reserve, and hides the pie', rCompleted && rDuring.st.reloading && rDuring.st.reload.weapon === 'rifle' && rDuring.st.reload.durationMs === 1000 && rDuring.st.magazines.rifle === 0 && rDuring.st.reserve.rifle === rifleReserveBefore && rHud.slotClass.includes('reloading') && rHud.pie.display === 'block' && rDone.st.reloading === false && rDone.st.magazines.rifle === 16 && rDone.st.reserve.rifle === rifleReserveBefore - 16 && rDone.stats.lastReload.rounds === 16 && rDone.stats.lastReload.durationMs === 1000 && rDone.stats.lastReload.automatic === false && rDuration > 930 && rDuration < 1250 && rWall - rWallStart > 850 && rWall - rWallStart < 1350 && rDoneHud.text === '16' && rDoneHud.pie.display === 'none', { during: rDuring.st.reload, last: rDone.stats.lastReload, realDuration: rDuration, wallAfterDuringProbe: rWall - rWallStart, reserve: [rifleReserveBefore, rDone.st.reserve.rifle], duringHud: rHud, doneHud: rDoneHud.text });
  const fullBefore = await state();
  await page.keyboard.press('KeyR'); await sleep(150);
  const fullAfter = await state(), fullHud = await hud();
  check('an R press on a full gun does nothing (no second timer, no reserve use, no icon); after completion all six hotbar slots remain free of1–6 numerals', fullAfter.st.reloading === false && fullAfter.st.magazines.rifle === 16 && fullAfter.st.reserve.rifle === fullBefore.st.reserve.rifle && fullAfter.stats.reloadsStarted === fullBefore.stats.reloadsStarted && fullHud[0].pie.display === 'none' && fullHud.every((s) => s.pie.display === 'none') && await ev(() => document.querySelectorAll('.slot .num').length === 0), { reloading: fullAfter.st.reloading, starts: fullAfter.stats.reloadsStarted, slots: fullHud.map((s) => s.text) });
  check('no console or page errors occurred during numeric badge updates, dry fire, manual reloads, progress animation or hotbar checks', errs.length === 0, errs.slice(0, 4));
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1; await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
