// Task 8 probe: default bow (hotbar/inventory slot 3) + 40 arrows, RMB draw
// with size-one chamber consumption, fire only on LMB after full draw,
// centered nocked arrow tip, ballistic arrows that stick to what they hit,
// pickup back into inventory, and drag-out dropping like any other item.
// Run: SHOT=1 node dbg/task8_bow_arrows.js   (expects http://localhost:8021 serving)
const path = require('path');
const puppeteer = require('./virtual_input');
const { grantLegacyKit } = require('./probe_kit');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = (process.env.BASE_URL || 'http://localhost:8021') + '/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 60000 });
  await sleep(300);
  // Base-game handoff: restore the historical 20-stack starter kit (bow on
  // hotbar 3 + arrow x40 on hotbar 4) as an explicit fixture.
  await grantLegacyKit(page);
  const r = {};

  // ---- A. Default inventory and bow item ----------------------------------
  r.defaults = await page.evaluate(() => {
    const isl = window.__island, slots = isl.inventory.slots;
    const hot = slots.slice(24).map((s) => s && { id: s.id, count: s.count });
    const slotsDom = [...document.querySelectorAll('#hotbar .slot')].map((el) => ({ bg: !!el.style.backgroundImage, count: el.querySelector('.count').textContent }));
    return { bow: isl.bow, vm: isl.vm, selected: isl.inventory.selected, hot, hotbar: slotsDom, arrowTotal: isl.bow.ammo, slot26: slots[26], slot27: slots[27] };
  });

  // Real game start click -> actual pointer lock, then real key 3 selects slot 3.
  await page.mouse.click(640, 360);
  await sleep(380);
  await page.keyboard.press('Digit3');
  await sleep(850);
  r.rest = await page.evaluate(() => {
    const isl = window.__island, g = isl.vmGroup, a = isl.bowArrowView;
    return {
      locked: !!document.pointerLockElement, vm: isl.vm, bow: isl.bow,
      pos: g.position.toArray(), rot: g.rotation.toArray().slice(0, 3), visible: g.visible,
      rigChildren: g.children[0] ? g.children[0].children.length : 0,
      arrowObj: !!a, arrowVisible: !!(a && a.visible), tip: isl.bowTipNdc,
      arrowCountText: document.querySelector('#hotbar .slot[data-slot="27"] .count').textContent,
    };
  });
  // Look steeply down at clean terrain near the origin, so the first shot is a
  // guaranteed, easily reachable ground stick.
  await page.evaluate(() => {
    const isl = window.__island;
    isl.build.clearAll(); isl.build.exitBuild(); isl.warp(0, 0);
    isl.setYaw(0); isl.setPitch(-1.25);
  });
  await sleep(380);

  // ---- B. RMB loads/draws; early clicks and early release do nothing ------
  await page.mouse.down({ button: 'right' });
  await sleep(135);
  r.early = await page.evaluate(() => {
    const isl = window.__island;
    return { bow: isl.bow, arrowCountText: document.querySelector('#hotbar .slot[data-slot="27"] .count').textContent, arrowVisible: !!(isl.bowArrowView && isl.bowArrowView.visible), tip: isl.bowTipNdc, projectileCount: isl.arrowProjectiles.length };
  });
  await page.mouse.down({ button: 'left' });
  await sleep(55);
  await page.mouse.up({ button: 'left' });
  await sleep(35);
  r.earlyClick = await page.evaluate(() => ({ bow: window.__island.bow, projectiles: window.__island.arrowProjectiles.length }));
  await page.mouse.up({ button: 'right' });
  await sleep(110);
  r.earlyRelease = await page.evaluate(() => ({ bow: window.__island.bow, arrowVisible: !!(window.__island.bowArrowView && window.__island.bowArrowView.visible), projectiles: window.__island.arrowProjectiles.length }));

  // ---- C. Re-hold reuses chambered arrow (no second consumption); full draw --
  await page.mouse.down({ button: 'right' });
  await sleep(110);
  r.rehold = await page.evaluate(() => ({ bow: window.__island.bow, arrowVisible: !!(window.__island.bowArrowView && window.__island.bowArrowView.visible) }));
  await sleep(340);
  r.midDraw = await page.evaluate(() => {
    const isl = window.__island;
    return { bow: isl.bow, tip: isl.bowTipNdc, arrowVisible: !!(isl.bowArrowView && isl.bowArrowView.visible), pos: isl.vmGroup.position.toArray(), rot: isl.vmGroup.rotation.toArray().slice(0, 3), stringNockZ: isl.vmGroup.children[0].userData.bow.nockLocal.z };
  });
  await page.waitForFunction('window.__island.bow.ready === true', { timeout: 4000 });
  await sleep(90);
  r.fullDraw = await page.evaluate(() => {
    const isl = window.__island, a = isl.bowArrowView, tip = a.getObjectByName('arrowTip');
    const wp = tip.getWorldPosition(isl.camera.position.clone());
    isl.camera.updateMatrixWorld(true);
    const local = isl.camera.worldToLocal(wp.clone());
    const ndc = wp.clone().project(isl.camera);
    return {
      bow: isl.bow, tipNdc: isl.bowTipNdc, localTip: local.toArray(), projectedTip: ndc.toArray(),
      arrowVisible: a.visible, arrowScale: a.scale.x, arrowChildren: a.children.filter((c) => c.isMesh).length,
      pos: isl.vmGroup.position.toArray(), rot: isl.vmGroup.rotation.toArray().slice(0, 3),
      stringNockZ: isl.vmGroup.children[0].userData.bow.nockLocal.z,
      nockRestZ: isl.vmGroup.children[0].userData.bow.nockRest.z, nockDrawnZ: isl.vmGroup.children[0].userData.bow.nockDrawn.z,
      projectiles: isl.arrowProjectiles.length,
    };
  });

  // ---- D. LMB while RMB is held and fully drawn fires a real projectile ----
  await page.mouse.down({ button: 'left' });
  r.fired = await page.evaluate(() => {
    const isl = window.__island, fly = isl.arrowProjectiles;
    const a = fly[0];
    const last = isl.inventory.dropped[isl.inventory.dropped.length - 1];
    return {
      bow: isl.bow, flying: fly.length, shots: isl.bow.shots,
      arrowVisible: !!(isl.bowArrowView && isl.bowArrowView.visible),
      meshIsGroup: !!(a && a.mesh && a.mesh.isGroup), meshInScene: !!(a && a.mesh && isl.scene.children.includes(a.mesh)),
      meshChildren: a && a.mesh ? a.mesh.children.filter((c) => c.isMesh).length : (last && last.mesh ? last.mesh.children.filter((c) => c.isMesh).length : 0),
      tip: a && a.tip ? a.tip.toArray() : null, speed: a && a.vel ? a.vel.length() : null,
      landedAlready: isl.inventory.dropped.length > 0 && last && last.stuck ? { isGroup: last.mesh.isGroup, inScene: isl.scene.children.includes(last.mesh), count: last.mesh.children.filter((c) => c.isMesh).length } : null,
      vmPos: isl.vmGroup.position.toArray(), ammoCountText: document.querySelector('#hotbar .slot[data-slot="27"] .count').textContent,
    };
  });
  await sleep(40);
  await page.mouse.up({ button: 'left' });
  // RMB remains physically held. It must not auto-consume/fire another arrow.
  await sleep(260);
  r.afterShotHeldRmb = await page.evaluate(() => ({ bow: window.__island.bow, projectileCount: window.__island.arrowProjectiles.length }));
  await page.waitForFunction('window.__island.arrowProjectiles.length === 0', { timeout: 6000 });
  await sleep(140);
  r.groundStuck = await page.evaluate(() => {
    const isl = window.__island, d = isl.inventory.dropped;
    return {
      bow: isl.bow, droppedCount: d.length,
      drops: d.map((it) => ({ id: it.id, count: it.count, sleeping: it.sleeping, stuck: !!it.stuck, inScene: isl.scene.children.includes(it.mesh), meshIsGroup: it.mesh.isGroup, meshChildren: it.mesh.children.filter((c) => c.isMesh).length, pos: it.mesh.position.toArray(), quat: it.mesh.quaternion.toArray() })),
    };
  });
  await sleep(320);
  r.groundStable = await page.evaluate(() => {
    const d = window.__island.inventory.dropped[0];
    return { sleeping: d && d.sleeping, pos: d && d.mesh.position.toArray(), flying: window.__island.arrowProjectiles.length };
  });
  await page.mouse.up({ button: 'right' });
  await sleep(140);
  r.afterRelease = await page.evaluate(() => window.__island.bow);

  // ---- E. Walk up + E picks the landed arrow back into the inventory ------
  r.pickup = await page.evaluate(async () => {
    const isl = window.__island, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const a = isl.inventory.dropped.find((d) => d.arrow);
    const p = a.mesh.position;
    isl.warp(p.x, p.z + 1.15);
    isl.setYaw(0); isl.setPitch(0);
    await sleep(120);
    const eye = isl.camera.position.clone();
    const dx = p.x - eye.x, dy = p.y - eye.y, dz = p.z - eye.z;
    isl.setYaw(Math.atan2(-dx, -dz));
    isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
    await sleep(260);
    const before = { targetIsLanded: isl.inventory.target === a, prompt: document.getElementById('pickup').textContent, display: document.getElementById('pickup').style.display, selected: isl.inventory.selected, ammo: isl.bow.ammo, dropped: isl.inventory.dropped.length, locked: !!document.pointerLockElement };
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' }));
    await sleep(160);
    return {
      before, after: { ammo: isl.bow.ammo, arrowSlot: isl.inventory.slots[27], dropped: isl.inventory.dropped.length, selected: isl.inventory.selected, target: isl.inventory.target, arrowCountText: document.querySelector('#hotbar .slot[data-slot="27"] .count').textContent },
    };
  });

  // ---- F. Second shot with real (not downward) aim sticks in a built wall --
  r.wallSetup = await page.evaluate(async () => {
    const isl = window.__island, B = isl.build, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    B.clearAll(); isl.warp(0, 3.5); isl.setYaw(0); isl.setPitch(0); await sleep(180);
    const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const w = B.placeAt('wall', { type: 'wall', fid: f.piece.id, e: 2 }); // +Z edge facing the shooter
    await sleep(120);
    const eye = isl.camera.position;
    const tx = w.piece.d.mid[0], ty = w.piece.d.base + 1.45, tz = w.piece.d.mid[1];
    const dx = tx - eye.x, dy = ty - eye.y, dz = tz - eye.z;
    isl.setYaw(Math.atan2(-dx, -dz));
    isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
    await sleep(360);
    return { foundationOk: f.ok, wallOk: w.ok, count: B.count(), foundationTop: +f.piece.maxY.toFixed(3), wallBase: +w.piece.d.base.toFixed(3), wallMid: w.piece.d.mid.map((v) => +v.toFixed(3)), eye: eye.toArray().map((v) => +v.toFixed(3)), target: [tx, ty, tz].map((v) => +v.toFixed(3)) };
  });
  await page.mouse.down({ button: 'right' });
  await page.waitForFunction('window.__island.bow.ready === true', { timeout: 4000 });
  await sleep(70);
  r.wallFull = await page.evaluate(() => ({ bow: window.__island.bow, tip: window.__island.bowTipNdc }));
  await page.mouse.down({ button: 'left' });
  await sleep(65);
  await page.mouse.up({ button: 'left' });
  await page.waitForFunction('window.__island.arrowProjectiles.length === 0', { timeout: 6000 });
  await sleep(160);
  r.wallStuck = await page.evaluate(() => {
    const isl = window.__island;
    return {
      bow: isl.bow, dropped: isl.inventory.dropped.map((it) => ({ id: it.id, count: it.count, sleeping: it.sleeping, stuck: !!it.stuck, pos: it.mesh.position.toArray() })),
      shotRecord: (() => { const a = isl.arrowProjectiles[0]; return null; })(),
    };
  });
  await page.mouse.up({ button: 'right' });
  await sleep(150);

  // ---- G. Open inventory and drag the arrow stack out -> it throws/falls ---
  await page.keyboard.press('Tab');
  await sleep(320);
  r.invBeforeDrag = await page.evaluate(() => {
    const isl = window.__island, el = document.querySelector('#hotbar .slot[data-slot="27"]'), b = el.getBoundingClientRect();
    return { open: isl.inventory.open, locked: !!document.pointerLockElement, arrowBefore: isl.bow.ammo, slot: { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height }, countText: el.querySelector('.count').textContent, selected: isl.inventory.selected };
  });
  const sc = r.invBeforeDrag.slot;
  await page.mouse.move(sc.x, sc.y);
  await sleep(70);
  await page.mouse.down({ button: 'left' });
  await sleep(90);
  await page.mouse.move(250, 230, { steps: 10 });
  await sleep(120);
  await page.mouse.up({ button: 'left' });
  await sleep(120);
  r.droppedStack = await page.evaluate(() => {
    const isl = window.__island, d = isl.inventory.dropped;
    const it = d.find((x) => x.id === 'arrow' && !x.stuck);
    window.__fallRec = it;
    return {
      invOpen: isl.inventory.open, arrowsInInventory: isl.bow.ammo, arrowSlot: isl.inventory.slots[27], selected: isl.inventory.selected, vm: isl.vm,
      dropped: d.map((x) => ({ id: x.id, count: x.count, sleeping: x.sleeping, stuck: !!x.stuck, isGroup: x.mesh.isGroup, inScene: isl.scene.children.includes(x.mesh), pos: x.mesh.position.toArray() })),
      fallingRecordFound: !!it,
    };
  });
  r.dropFall = await page.evaluate(async () => {
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const it = window.__fallRec;
    if (!it) return null;
    const ys = [], pos = [];
    for (let i = 0; i < 32; i++) { await sleep(55); ys.push(+it.mesh.position.y.toFixed(4)); pos.push(it.mesh.position.toArray().map((v) => +v.toFixed(3))); }
    return { sleeping: it.sleeping, count: it.count, ys: ys.filter((_, i) => i % 3 === 0 || i === ys.length - 1), start: ys[0], min: Math.min(...ys), max: Math.max(...ys), end: ys[ys.length - 1], finalPos: pos[pos.length - 1], inScene: window.__island.scene.children.includes(it.mesh) };
  });

  if (process.env.SHOT) {
    // Fresh page for clean visual references: resting carry pose and full draw.
    const sp = await browser.newPage();
    await sp.setViewport({ width: 1280, height: 720 });
    await sp.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await sp.waitForFunction('window.__island && window.__island.build', { timeout: 60000 });
    await grantLegacyKit(sp);
    await sleep(300);
    await sp.mouse.click(640, 360);
    await sleep(350);
    await sp.keyboard.press('Digit3');
    await sleep(1750); // let raise + toast fade
    await sp.evaluate(() => { window.__island.setYaw(0); window.__island.setPitch(-0.08); });
    await sleep(700);
    await sp.screenshot({ path: path.join(__dirname, 'task8_bow_rest.png') });
    await sp.mouse.down({ button: 'right' });
    await sp.waitForFunction('window.__island.bow.ready === true', { timeout: 4000 });
    await sleep(1750); // let the 'Bow drawn' toast fade for a clean aiming shot
    await sp.screenshot({ path: path.join(__dirname, 'task8_bow_aim.png') });
    await sp.mouse.up({ button: 'right' });
    await sp.close();
  }

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  const D = r.defaults, Rst = r.rest, E = r.early, EC = r.earlyClick, ER = r.earlyRelease, RH = r.rehold, M = r.midDraw, F = r.fullDraw, Fi = r.fired, A = r.afterShotHeldRmb, G = r.groundStuck, GS = r.groundStable, Ar = r.afterRelease, P = r.pickup, WS = r.wallStuck, DS = r.droppedStack, DF = r.dropFall;
  const near = (v, t, tol) => v !== undefined && v !== null && Math.abs(v - t) <= tol;
  const g0 = G.drops && G.drops[0], wDrop = WS.dropped && WS.dropped.find((x) => x.stuck);
  const checks = [
    ['default inventory: axe, building plan, bow in the 3rd slot, arrows x40 in the 4th', D.hot[0].id === 'axe' && D.hot[1].id === 'build_plan' && D.hot[2].id === 'bow' && D.hot[2].count === 1 && D.hot[3].id === 'arrow' && D.hot[3].count === 40 && D.hotbar[2].bg && D.hotbar[3].bg && D.hotbar[3].count === 'x40'],
    ['bow starts idle with an empty size-one magazine, 40 arrows, no shots', D.bow.magazineSize === 1 && D.bow.chambered === 0 && D.bow.ammo === 40 && D.bow.drawing === false && D.bow.ready === false && D.bow.shots === 0 && D.bow.drawTime === 1],
    ['key 3 equips the bow viewmodel at its rolled, lowered resting carry pose, arrow overlay hidden', Rst.vm === 'bow' && Rst.visible && near(Rst.pos[0], 0.25, 1e-4) && near(Rst.pos[1], -0.34, 1e-4) && near(Rst.pos[2], -0.56, 1e-4) && near(Rst.rot[0], -0.1871, 1e-4) && near(Rst.rot[1], -0.4338, 1e-4) && near(Rst.rot[2], -1.2459, 1e-4) && Rst.arrowObj && !Rst.arrowVisible && Rst.tip === null && Rst.rigChildren >= 12],
    ['holding RMB starts the draw and consumes exactly one arrow into the chamber', E.bow.drawing === true && E.bow.chambered === 1 && E.bow.ammo === 39 && E.arrowCountText === 'x39' && E.bow.drawT > 0.04 && E.bow.drawT < 0.5 && E.bow.ready === false && E.bow.rmbHeld === true],
    ['the loaded arrow becomes visible in the bow during the pull, tip not yet centred', E.arrowVisible === true && E.tip && Math.hypot(E.tip.x, E.tip.y) > 0.005 && E.projectileCount === 0],
    ['clicking LMB before full draw does not fire, consume a second arrow, or cancel the pull', EC.bow.shots === 0 && EC.bow.chambered === 1 && EC.bow.ammo === 39 && EC.bow.drawing === true && EC.projectiles === 0],
    ['releasing RMB early cancels the draw but keeps the chambered arrow; no projectile/extra consumption', ER.bow.drawing === false && ER.bow.ready === false && ER.bow.chambered === 1 && ER.bow.ammo === 39 && ER.bow.shots === 0 && ER.projectiles === 0 && ER.arrowVisible === false],
    ['holding RMB again resumes from zero using the already-chambered arrow (still 39 in bag)', RH.bow.drawing === true && RH.bow.drawT < 0.2 && RH.bow.chambered === 1 && RH.bow.ammo === 39 && RH.arrowVisible === true],
    ['mid-draw: bow raises toward aim and pulls the string back, arrow visible not yet at centre', M.bow.drawing && M.bow.ready === false && M.bow.drawT > 0.3 && M.bow.drawT < 0.95 && M.arrowVisible && M.tip && Math.hypot(M.tip.x, M.tip.y) > 0.005 && (Math.abs(M.pos[0] - 0.25) > 0.01 || Math.abs(M.rot[2] + 1.2459) > 0.05) && M.stringNockZ > 0.04],
    ['holding RMB to the full draw marks ready at 1.0 s without firing or consuming again', F.bow.ready === true && F.bow.drawing === true && F.bow.drawT === 1 && F.bow.chambered === 1 && F.bow.ammo === 39 && F.bow.shots === 0 && F.projectiles === 0],
    ['full draw uses the compact broadside aim pose, centered handle nock and visibly stretched green string', near(F.pos[0], 0.16722, 1e-4) && near(F.pos[1], -0.14418, 1e-4) && near(F.pos[2], -0.36737, 1e-4) && near(F.rot[0], 0.2228, 1e-4) && near(F.rot[1], 0.19557, 1e-4) && near(F.rot[2], -0.02195, 1e-4) && near(F.stringNockZ, F.nockDrawnZ, 1e-4) && F.nockDrawnZ > F.nockRestZ + 0.25],
    ['the visible nocked arrow is a multi-part arrow model at full draw', F.arrowVisible === true && F.arrowChildren >= 8 && F.arrowScale > 0.5],
    ['the nocked arrow tip is exactly at the centre of the screen (zero NDC x/y)', F.tipNdc && Math.abs(F.tipNdc.x) < 1e-7 && Math.abs(F.tipNdc.y) < 1e-7 && Math.abs(F.projectedTip[0]) < 1e-7 && Math.abs(F.projectedTip[1]) < 1e-7 && near(F.localTip[0], 0, 1e-6) && near(F.localTip[1], 0, 1e-6) && F.tipNdc.z > 0 && F.tipNdc.z < 1],
    ['LMB while RMB is held at full draw fires exactly the chambered arrow', Fi.bow.shots === 1 && Fi.bow.chambered === 0 && Fi.bow.drawing === false && Fi.bow.ready === false && Fi.bow.ammo === 39 && (Fi.flying === 1 || (Fi.landedAlready && Fi.landedAlready.inScene)) && Fi.arrowVisible === false && Fi.ammoCountText === 'x39'],
    ['the fired arrow is a real world projectile mesh launched at speed, not a hitscan effect', (Fi.flying === 1 ? (Fi.meshIsGroup && Fi.meshInScene && Fi.meshChildren >= 8 && Fi.speed > 30 && Array.isArray(Fi.tip) && Fi.tip.length === 3) : (Fi.landedAlready && Fi.landedAlready.isGroup && Fi.landedAlready.inScene && Fi.landedAlready.count >= 8))],
    ['after firing the chamber stays empty while RMB is still held: no automatic reload or repeated shot', A.bow.chambered === 0 && A.bow.drawing === false && A.bow.shots === 1 && A.bow.ammo === 39 && A.projectileCount <= 1],
    ['the ground-shot arrow lands, sticks, sleeps in the dropped list and stays put in the scene', G.droppedCount === 1 && g0 && g0.id === 'arrow' && g0.count === 1 && g0.sleeping && g0.stuck && g0.inScene && g0.meshIsGroup && g0.meshChildren >= 8 && GS.sleeping && GS.flying === 0 && GS.pos.every((v, i) => near(v, g0.pos[i], 1e-6))],
    ['after releasing RMB the bow returns to its resting carry pose without firing', Ar.shots === 1 && Ar.chambered === 0 && Ar.drawing === false && Ar.ready === false && Ar.rmbHeld === false && Ar.ammo === 39 && Ar.drawT === 0],
    ['walking up and pressing E adds the stuck arrow back to the existing stack (39→40) and keeps bow in hand', P.before.targetIsLanded && P.before.prompt.includes('Arrow') && P.before.display === 'block' && P.before.selected === 2 && P.after.ammo === 40 && P.after.arrowSlot && P.after.arrowSlot.id === 'arrow' && P.after.arrowSlot.count === 40 && P.after.arrowCountText === 'x40' && P.after.dropped === 0 && P.after.selected === 2 && P.after.target === null],
    ['second fully-drawn shot is aimed toward a built wall and reaches firing state', r.wallSetup.foundationOk && r.wallSetup.wallOk && r.wallSetup.count === 2 && r.wallFull.bow.ready && r.wallFull.tip && Math.abs(r.wallFull.tip.x) < 1e-7 && Math.abs(r.wallFull.tip.y) < 1e-7],
    ['the wall shot sticks into the wall (not the ground in front): final shaft spans a real surface point near the wall, sleeps, shot count2, bag39', WS.bow.shots === 2 && WS.bow.ammo === 39 && WS.bow.chambered === 0 && WS.dropped.length === 1 && wDrop && wDrop.id === 'arrow' && wDrop.count === 1 && wDrop.sleeping && wDrop.stuck && wDrop.pos[2] > r.wallSetup.wallMid[1] + 0.10 && wDrop.pos[2] < r.wallSetup.wallMid[1] + 0.80 && Math.abs(wDrop.pos[0]) < 1.2 && wDrop.pos[1] > r.wallSetup.wallBase + 0.5 && wDrop.pos[1] < r.wallSetup.wallBase + 2.9],
    ['real inventory Tab opens over the doubled UI with arrows stack x39 in slot 4', r.invBeforeDrag.open && !r.invBeforeDrag.locked && r.invBeforeDrag.arrowBefore === 39 && r.invBeforeDrag.countText === 'x39' && r.invBeforeDrag.slot.w >= 100],
    ['dragging the arrow stack out of its slot throws a real arrow item and removes the stack from inventory', DS.invOpen && DS.arrowsInInventory === 0 && DS.arrowSlot === null && DS.selected === 3 && DS.fallingRecordFound && DS.dropped.some((x) => x.id === 'arrow' && x.count === 39 && !x.stuck && x.isGroup && x.inScene && !x.sleeping)],
    ['the dropped arrow stack behaves like every other thrown item: it arcs through the world under the shared throw physics and comes to rest on terrain/objects', DF && DF.count === 39 && DF.inScene && Number.isFinite(DF.start) && (DF.max - DF.min > 0.08 || Math.abs(DF.end - DF.start) > 0.08) && DF.sleeping === true && DF.finalPos],
    ['no page errors', errs.length === 0],
  ];
  let failures = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failures++; }
  console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + ' (' + (checks.length - failures) + '/' + checks.length + ')');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
