'use strict';
// Two-client C4 replication regression: a left-click throw is a live charge on
// observers (flying -> armed -> explodes), while dragging the stack out of
// inventory is a remote inert stack (never armed, still pick-up-able).
// Run with a fresh project server on 8021: node dbg/task74_c4_throw_replication.js
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1500) : '')); };
  let browser; const errs = [];
  try {
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const room = 'c4repl_' + Date.now();
    async function mk(name) {
      const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
      page.on('pageerror', (e) => errs.push(name + ' PAGEERROR ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(name + ' ' + m.text()); });
      await page.goto(`${BASE}/index.html?room=${room}&name=${name}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
      await page.waitForFunction('window.__island && window.__island.c4 && __island.multiplayer.online === true', { timeout: 90000 });
      return page;
    }
    const A = await mk('Ann'); const B = await mk('Ben');
    await sleep(600);
    await A.bringToFront();
    await A.evaluate(async () => { const I = __island, sleep = (ms) => new Promise((r) => setTimeout(r, ms)); document.getElementById('overlay').style.display = 'none'; I.warp(105, 105); await sleep(300); I.tick(0.001); I.setYaw(0); I.setPitch(0.15); I.tick(0.001); I.inventory.setLocked(true); I.inventory.slots[24] = { id: 'c4', count: 3 }; I.inventory.selectHotbar(0); await sleep(320); });
    await B.evaluate(() => { document.getElementById('overlay').style.display = 'none'; });
    const thrown = await A.evaluate(() => { const I = __island; const rec = I.c4.throwHeld(); return { ok: !!rec, count: I.inventory.slots[24] ? I.inventory.slots[24].count : 0, net: rec && rec.netUid, live: rec && rec.c4Live, vm: I.vm, stats: I.c4.stats }; });
    check('owner left-click path throws one live charge from the selected stack (fixture: 3 -> 2)', thrown.ok && thrown.count === 2 && thrown.live === true && !!thrown.net && thrown.vm === 'c4' && thrown.stats.thrown === 1, thrown);
    await sleep(150);
    const bFlying = await B.evaluate(() => { const I = __island; return { drops: I.inventory.dropped.filter((d) => d.id === 'c4').map((d) => ({ count: d.count, remote: !!d.remote, live: d.c4Live === true, phase: d.c4Phase || null, stuck: !!d.stuck })), charges: I.c4.charges, inert: I.c4.inert, stats: I.c4.stats }; });
    check('observer receives the thrown C4 as a remote live charge (c4Live/phase flying), not as an inert stack', bFlying.drops.length === 1 && bFlying.drops[0].remote && bFlying.drops[0].live && (bFlying.drops[0].phase === 'flying' || bFlying.drops[0].phase === 'armed') && bFlying.charges.length === 1 && bFlying.inert.length === 0, bFlying);
    await sleep(800);
    const bArmed = await B.evaluate(() => { const I = __island; return { charges: I.c4.charges, stats: I.c4.stats }; });
    check('observer sees the live charge land, arm and run its own fuse (server c4:armed echo applied to the remote drop)', bArmed.charges.length === 1 && bArmed.charges[0].phase === 'armed' && bArmed.charges[0].targetKind === 'ground' && bArmed.charges[0].remainingMs > 5000 && bArmed.stats.armed === 1 && bArmed.stats.detonated === 0, bArmed);
    // Owner drags the remaining stack out of inventory: ordinary inert drop.
    const tDrop = Date.now();
    const dragged = await A.evaluate(() => { const I = __island; I.inventory.throwItem(24); return { hotbar: I.inventory.slots[24], vm: I.vm, visible: I.vmGroup.visible, drops: I.inventory.dropped.filter((d) => d.id === 'c4').map((d) => ({ count: d.count, live: d.c4Live === true, phase: d.c4Phase || null })), stats: I.c4.stats }; });
    check('owner dragging the remaining C4 stack out drops 2 inert charges (no live flag/phase), empties the hand and adds no live charge', dragged.hotbar === null && dragged.vm === null && !dragged.visible && dragged.drops.length === 2 && dragged.drops.some((d) => d.live && d.phase === 'armed') && dragged.drops.some((d) => !d.live && d.phase === null && d.count === 2) && dragged.stats.thrown === 1 && dragged.stats.dropped === 1 && dragged.stats.armed === 1, dragged);
    await A.waitForFunction(() => { const I = __island; const d = I.inventory.dropped.find((x) => x.id === 'c4' && !x.c4Live); return !!d && d.sleeping === true; }, { timeout: 6000 }).catch(() => {});
    await sleep(300);
    const bMixed = await B.evaluate(() => { const I = __island; return { drops: I.inventory.dropped.filter((d) => d.id === 'c4').map((d) => ({ count: d.count, remote: !!d.remote, live: d.c4Live === true, phase: d.c4Phase || null, stuck: !!d.stuck, parentIsScene: d.mesh.parent === I.scene })), charges: I.c4.charges, inert: I.c4.inert, stats: I.c4.stats }; });
    check('observer keeps the two kinds apart: the thrown charge is armed; the dragged-out stack is remote inert (no phase, not in charges, still in c4.inert)', bMixed.drops.length === 2 && bMixed.charges.length === 1 && bMixed.charges[0].phase === 'armed' && bMixed.inert.length === 1 && bMixed.inert[0].count === 2 && bMixed.inert[0].sleeping && bMixed.drops.some((d) => d.remote && !d.live && d.phase === null && d.count === 2 && !d.stuck && d.parentIsScene) && bMixed.stats.armed === 1 && bMixed.stats.detonated === 0, bMixed);
    await A.waitForFunction(() => __island.c4.stats.detonated >= 1, { timeout: 9000 });
    // Bring the observer forward so its own frame loop interpolates the remote
    // drops to the streamed resting transform before it is inspected.
    await B.bringToFront(); await sleep(800);
    await B.waitForFunction(() => __island.c4.stats.detonated >= 1, { timeout: 3000 }).catch(() => {});
    const bAfter = await B.evaluate(() => { const I = __island; return { drops: I.inventory.dropped.filter((d) => d.id === 'c4').map((d) => ({ count: d.count, live: d.c4Live === true, phase: d.c4Phase || null, sleeping: !!d.sleeping, pos: d.mesh.position.toArray(), netPos: d.netPos ? d.netPos.toArray() : null })), charges: I.c4.charges, inert: I.c4.inert, stats: I.c4.stats }; });
    const restErr = bAfter.drops[0] && bAfter.drops[0].netPos ? Math.hypot(...bAfter.drops[0].pos.map((v, i) => v - bAfter.drops[0].netPos[i])) : Infinity;
    check('the live charge explodes on the observer and is removed, while the inert stack survives the blast window as a resting ground drop at the owner-streamed transform', bAfter.drops.length === 1 && bAfter.drops[0].count === 2 && !bAfter.drops[0].live && bAfter.drops[0].phase === null && bAfter.drops[0].sleeping && restErr < 0.08 && bAfter.charges.length === 0 && bAfter.inert.length === 1 && bAfter.stats.detonated === 1 && bAfter.stats.armed === 1, { restErr, bAfter });
    const waitLeft = 7800 - (Date.now() - tDrop);
    if (waitLeft > 0) await sleep(waitLeft);
    const bLate = await B.evaluate(() => { const I = __island; return { inert: I.c4.inert, charges: I.c4.charges.length, stats: I.c4.stats }; });
    check('past a full fuse on the observer the inert remote stack still never armed or exploded (detonated stays 1)', bLate.inert.length === 1 && bLate.inert[0].count === 2 && bLate.inert[0].sleeping && bLate.charges === 0 && bLate.stats.detonated === 1 && bLate.stats.armed === 1, bLate);
    // Observer aims at the inert remote C4: it is a normal pickup target.
    const target = await B.evaluate(async () => { const I = __island, sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const d = I.inventory.dropped.find((x) => x.id === 'c4'); const p = d.mesh.position; I.warp(p.x, p.z + 1.6); await sleep(300); I.tick(0.001); const q = I.player.pos; const dx = d.mesh.position.x - q.x, dz = d.mesh.position.z - q.z, dy = d.mesh.position.y - (q.y + 1.7); I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); I.tick(0.001); I.inventory.setLocked(true); for (let w = 0; w < 1200 && !I.inventory.target; w += 50) await sleep(50); return { target: I.inventory.target ? I.inventory.target.id : null, text: document.getElementById('pickup').textContent, remote: I.inventory.target ? !!I.inventory.target.remote : null }; });
    check('the observer can target the remote inert C4 with the normal pickup prompt', target.target === 'c4' && target.remote === true && /C4/.test(target.text), target);
    check('no page or console errors in the two-client C4 replication run', errs.length === 0, errs.slice(0, 6));
  } catch (e) { console.error('FATAL', e); checks.push(false); }
  if (browser) await browser.close();
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length); process.exitCode = passed === checks.length ? 0 : 1;
})();
