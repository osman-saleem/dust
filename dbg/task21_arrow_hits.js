// Task 21 regression probe: arrows fired from a real bow must hit other
// players. Three real browser clients share a unique room. Alice aims the real
// mouse-driven bow at Bob's rendered avatar; body shots deal 40, headshots 80,
// the arrow stops and becomes a shared landed arrow, blood splashes on shooter,
// victim and witnesses (headshots much more intense), health/death stay in
// server sync, and death -> real RESPAWN click -> another headshot works.
// Run: SHOT=1 node dbg/task21_arrow_hits.js   (expects http://localhost:8021)
const path = require('path');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const room = 'arrowhit_' + Date.now();
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 1900); } catch (e) { return String(detail); } })() : ''));
  };
  const allErrs = [];
  async function mk(name) {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720 });
    const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    await page.goto(`${BASE}/index.html?room=${room}&name=${name}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.multiplayer && window.__island.vitals', { timeout: 60000 });
    await page.waitForFunction('window.__island.multiplayer.online === true', { timeout: 15000 });
    await sleep(300);
    const p = { page, errs, name };
    allErrs.push(errs);
    return p;
  }
  const ev = (p, fn, ...args) => p.page.evaluate(fn, ...args);
  const front = async (p, ms = 300) => {
    await p.page.bringToFront();
    await p.page.waitForFunction(() => document.visibilityState === 'visible', { timeout: 1800 }).catch(() => {});
    await sleep(ms);
  };
  const getState = (p) => ev(p, () => {
    const isl = window.__island, m = isl.multiplayer, b = isl.bloodStats;
    const bar = document.getElementById('vital-health'), fill = bar.querySelector('.vital-fill');
    return {
      id: m.id, name: m.name, online: m.online, vm: isl.vm, selected: isl.inventory.selected,
      bow: { shots: isl.bow.shots, ammo: isl.bow.ammo, chambered: isl.bow.chambered, drawing: isl.bow.drawing, ready: isl.bow.ready, rmbHeld: isl.bow.rmbHeld },
      vitals: isl.vitals, hitStats: isl.arrowHitStats,
      blood: { events: b.events, bodyEvents: b.bodyEvents, headshotEvents: b.headshotEvents, totalSpawned: b.totalSpawned,
        lastZone: b.lastZone, lastTarget: b.lastTarget, lastCount: b.lastCount, lastMinSpeed: b.lastMinSpeed, lastMaxSpeed: b.lastMaxSpeed,
        lastMinLife: b.lastMinLife, lastMaxLife: b.lastMaxLife, lastMaxScale: b.lastMaxScale, lastPoint: b.lastPoint,
        lastDirection: b.lastDirection, active: b.active, config: b.config },
      arrows: isl.arrowProjectiles.map((a) => ({ uid: a.netUid, tip: a.tip.toArray() })),
      droppedArrows: isl.inventory.dropped.filter((q) => q.arrow).map((q) => ({ netUid: q.netUid, remote: !!q.remote, stuck: !!q.stuck, playerHit: !!q.playerHit, sleeping: !!q.sleeping, pos: q.mesh.position.toArray() })),
      remoteArrows: m.remoteArrows.length, sparkEvents: isl.sparkStats.events,
      remotes: m.remotePlayers.map((r) => ({ id: r.id, name: r.name, ready: r.ready, health: r.health, hunger: r.hunger, water: r.water, alive: r.alive, x: +r.x.toFixed(3), y: +r.y.toFixed(3), z: +r.z.toFixed(3) })),
      healthUi: { now: bar.getAttribute('aria-valuenow'), value: bar.dataset.value, width: fill.style.width, critical: bar.classList.contains('critical') },
      death: { open: document.getElementById('death-screen').classList.contains('open'), ariaHidden: document.getElementById('death-screen').getAttribute('aria-hidden'), message: document.getElementById('death-message').textContent },
      locked: document.pointerLockElement === isl.renderer.domElement, started: isl.started, optionsOpen: isl.optionsOpen,
      pos: isl.player.pos.toArray(), onGround: isl.onGround, keysDown: Object.keys(isl.keys).filter((k) => isl.keys[k]),
    };
  });
  const ensureControl = async (p) => {
    await front(p);
    let s = await getState(p);
    if (s.death.open) return s;
    if (s.optionsOpen) { await p.page.keyboard.press('Escape'); await sleep(650); s = await getState(p); }
    if (!s.locked) { await p.page.mouse.click(640, 360); await sleep(750); }
    await sleep(120);
    return getState(p);
  };
  const place = (p, x, z, yaw = 0, pitch = 0) => ev(p, ({ x, z, yaw, pitch }) => {
    const isl = window.__island;
    isl.warp(x, z); isl.setYaw(yaw); isl.setPitch(pitch); isl.tick(0.001);
    if (isl.multiplayer.online) isl.multiplayer.syncNow();
    return { pos: isl.player.pos.toArray(), ground: isl.groundAt(x, z), yaw: isl.yaw, pitch: isl.camera.rotation.x };
  }, { x, z, yaw, pitch });
  const aimAt = (part) => ev(A, (part) => {
    const isl = window.__island, m = isl.multiplayer;
    const r = m.remotePlayers.find((q) => q.name === 'Bob');
    if (!r || !r.ready) return { error: 'Bob remote avatar not ready' };
    r.model.updateMatrixWorld(true); isl.camera.updateMatrixWorld(true);
    const mesh = r.model.getObjectByName(part);
    if (!mesh) return { error: 'no body mesh ' + part };
    const V = isl.camera.position.constructor;
    const target = new V().setFromMatrixPosition(mesh.matrixWorld);
    const cam = isl.camera.position.clone();
    const dx = target.x - cam.x, dy = target.y - cam.y, dz = target.z - cam.z;
    const yaw = Math.atan2(-dx, -dz), pitch = Math.atan2(dy, Math.hypot(dx, dz));
    isl.setYaw(yaw); isl.setPitch(pitch); isl.tick(0.001);
    isl.camera.updateMatrixWorld(true);
    return { part, target: target.toArray(), cam: cam.toArray(), yaw, pitch, vm: isl.vm, distance: Math.hypot(dx, dy, dz) };
  }, part);
  const shot = async (p, file) => { if (process.env.SHOT) await p.page.screenshot({ path: path.join(__dirname, file) }); };
  const hitBrief = (h) => ({ hits: h.hits, bodyHits: h.bodyHits, headshotHits: h.headshotHits, confirmed: h.confirmedHits, target: h.lastTargetName, zone: h.lastZone, damage: h.lastDamage, mesh: h.lastMesh, serverHealth: h.lastServerHealth, uid: h.lastUid, point: h.lastPoint });
  const bloodBrief = (b) => ({ events: b.events, bodyEvents: b.bodyEvents, headshotEvents: b.headshotEvents, total: b.totalSpawned, lastZone: b.lastZone, lastCount: b.lastCount, lastTarget: b.lastTarget, lastMaxSpeed: b.lastMaxSpeed, lastMaxLife: b.lastMaxLife, lastMaxScale: b.lastMaxScale, active: b.active });
  const victimBrief = (s) => ({ health: s.vitals.health, alive: s.vitals.alive, dead: s.vitals.dead, cause: s.vitals.lastDamage && s.vitals.lastDamage.cause, amount: s.vitals.lastDamage && s.vitals.lastDamage.amount, deathCause: s.vitals.deathCause, hud: s.healthUi, death: s.death });

  // ---------- room, start, and controlled clear lane ----------
  const A = await mk('Alice');
  const B = await mk('Bob');
  let sa = await ensureControl(A), sb = await ensureControl(B);
  check('shooter Alice and target Bob both start real gameplay in the same shared room', sa.online && sb.online && sa.started && sb.started && sa.locked && sb.locked && sa.id !== sb.id,
    { a: { id: sa.id, started: sa.started, locked: sa.locked }, b: { id: sb.id, started: sb.started, locked: sb.locked } });
  const targetSpot = { x: 139, z: 73 }, shooterSpot = { x: 133, z: 73 };
  const bPlaced = await place(B, targetSpot.x, targetSpot.z, Math.PI / 2, 0); // face west, toward Alice
  await sleep(250);
  await front(A, 250);
  const aPlaced = await place(A, shooterSpot.x, shooterSpot.z, -Math.PI / 2, 0);
  await A.page.waitForFunction((id) => { const r = window.__island.multiplayer.remotePlayers.find((q) => q.name === 'Bob'); return r && r.id === id && r.ready && Math.abs(r.x - 139) < 0.02 && Math.abs(r.z - 73) < 0.02; }, { timeout: 5000 }, sb.id).catch(() => {});
  await sleep(450);
  const initialA = await getState(A);
  check('both players stand on the verified clear lane and Alice sees Bob\'s live full-health avatar 6 m away',
    near(aPlaced.pos[0], 133, 0.01) && near(aPlaced.pos[2], 73, 0.01) && near(bPlaced.pos[0], 139, 0.01) && near(bPlaced.pos[2], 73, 0.01) &&
    aPlaced.pos[1] > bPlaced.pos[1] + 1.1 && initialA.remotes.length === 1 && initialA.remotes[0].name === 'Bob' && initialA.remotes[0].health === 100 && initialA.remotes[0].alive === true &&
    near(initialA.remotes[0].x, 139, 0.05) && near(initialA.remotes[0].z, 73, 0.05),
    { alice: aPlaced, bob: bPlaced, seen: initialA.remotes });
  await ensureControl(A);
  await A.page.keyboard.press('Digit3');
  await sleep(750);
  sa = await getState(A);
  check('real hotbar key 3 equips the bow with 40 arrows; hit/blood counters and spark events start at zero',
    sa.vm === 'bow' && sa.selected === 2 && sa.bow.ammo === 40 && sa.bow.shots === 0 && sa.hitStats.hits === 0 && sa.blood.events === 0 && sa.sparkEvents === 0,
    { vm: sa.vm, selected: sa.selected, bow: sa.bow, hits: hitBrief(sa.hitStats), blood: bloodBrief(sa.blood) });

  // ---------- reusable real-input archer ----------
  const shootAt = async (part, screenshotFile) => {
    await ensureControl(A);
    sa = await getState(A);
    const before = { hits: sa.hitStats.hits, confirmed: sa.hitStats.confirmedHits, shots: sa.bow.shots, ammo: sa.bow.ammo, sparks: sa.sparkEvents };
    const aim = await aimAt(part);
    await sleep(180);
    await A.page.mouse.down({ button: 'right' });
    const ready = await A.page.waitForFunction(() => { const b = window.__island.bow; return b.ready === true && b.rmbHeld && b.chambered === 1 && b.drawT >= b.drawTime; }, { timeout: 6000 }).then(() => true).catch(() => false);
    const drawn = await getState(A);
    await A.page.mouse.down({ button: 'left' });
    await sleep(18);
    await A.page.mouse.up({ button: 'left' });
    await A.page.waitForFunction(({ hits, shots }) => window.__island.arrowHitStats.hits > hits || (window.__island.bow.shots > shots && window.__island.arrowProjectiles.length === 0), { timeout: 5000 }, { hits: before.hits, shots: before.shots }).catch(() => {});
    const peak = await getState(A);
    if (screenshotFile) await shot(A, screenshotFile);
    await A.page.mouse.up({ button: 'right' });
    await A.page.waitForFunction((n) => window.__island.arrowHitStats.confirmedHits >= n, { timeout: 3000 }, before.confirmed + 1).catch(() => {});
    await sleep(260);
    const afterA = await getState(A), afterB = await getState(B);
    let afterC = null; if (C) afterC = await getState(C);
    return { aim, before, ready, drawn, peak, afterA, afterB, afterC };
  };
  let C = null;

  // ---------- SHOT 1: real body hit from full health -> 100 - 40 = 60 ----------
  const body1 = await shootAt('torso', 'task21_arrow_body_hit.png');
  const p1 = body1.peak, a1 = body1.afterA, b1 = body1.afterB;
  check('real RMB draw + LMB release fires exactly one arrow and consumes one of the 40 arrows',
    body1.ready && body1.aim.vm === 'bow' && body1.aim.distance > 5 && body1.aim.target[0] > 138 &&
    body1.before.ammo === 40 && body1.drawn.bow.ready === true && body1.drawn.bow.chambered === 1 &&
    p1.bow.shots === 1 && p1.bow.ammo === 39 && p1.hitStats.hits === 1,
    { aim: body1.aim, ready: body1.ready, shownReady: body1.drawn.bow, bowAfter: p1.bow, hits: hitBrief(p1.hitStats) });
  check('the server registers the first arrow against Bob\'s body (not his head) and reports 40 damage',
    p1.hitStats.hits === 1 && p1.hitStats.bodyHits === 1 && p1.hitStats.headshotHits === 0 && p1.hitStats.lastDamage === 40 &&
    p1.hitStats.lastZone === 'body' && p1.hitStats.lastTargetName === 'Bob' && p1.hitStats.lastTarget === sb.id && p1.hitStats.lastMesh && p1.hitStats.lastMesh !== 'neck' &&
    p1.hitStats.lastPoint && Math.abs(p1.hitStats.lastPoint[0] - 139) < 0.65 && Math.abs(p1.hitStats.lastPoint[2] - 73) < 0.5,
    { hit: hitBrief(p1.hitStats), bobId: sb.id });
  check('the arrow stops in Bob instead of flying through: no flying arrow remains and a stuck shared drop appears at the hit point',
    p1.arrows.length === 0 && p1.bow.shots === 1 && p1.droppedArrows.length === 1 && p1.droppedArrows[0].playerHit === true && p1.droppedArrows[0].stuck === true && p1.droppedArrows[0].sleeping === true &&
    Math.hypot(p1.droppedArrows[0].pos[0] - p1.hitStats.lastPoint[0], p1.droppedArrows[0].pos[1] - p1.hitStats.lastPoint[1], p1.droppedArrows[0].pos[2] - p1.hitStats.lastPoint[2]) < 0.7 &&
    b1.droppedArrows.some((d) => d.remote && d.stuck) && b1.remoteArrows === 0 && b1.arrows.length === 0,
    { shooterFlying: p1.arrows, shooterDrop: p1.droppedArrows, hitPoint: p1.hitStats.lastPoint, targetDrops: b1.droppedArrows, targetRemoteArrows: b1.remoteArrows });

  const cfg = p1.blood.config;
  check('the body hit is server-confirmed and lowers Bob from 100 to exactly 60 health with cause arrow',
    a1.hitStats.confirmedHits === 1 && a1.hitStats.lastServerHealth === 60 && a1.remotes[0].name === 'Bob' && a1.remotes[0].health === 60 && a1.remotes[0].alive === true &&
    b1.vitals.health === 60 && b1.vitals.alive === true && b1.vitals.dead === false && b1.vitals.lastDamage && b1.vitals.lastDamage.amount === 40 && b1.vitals.lastDamage.cause === 'arrow' &&
    b1.healthUi.now === '60' && b1.healthUi.value === '60' && near(parseFloat(b1.healthUi.width), 60, 1e-6) && b1.healthUi.critical === false && b1.death.open === false,
    { shooterConfirmed: hitBrief(a1.hitStats), shooterSees: a1.remotes[0], bob: victimBrief(b1) });

  check('body hit bursts 24 red droplets on the shooter (blood, not a spark landing) with the configured body intensity',
    p1.blood.events === 1 && p1.blood.bodyEvents === 1 && p1.blood.headshotEvents === 0 && p1.blood.lastZone === 'body' && p1.blood.lastCount === 24 && p1.blood.totalSpawned === 24 && p1.blood.active >= 12 &&
    p1.blood.lastTarget === sb.id && p1.blood.lastPoint && p1.hitStats.lastPoint && p1.blood.lastPoint.every((v, i) => Math.abs(v - p1.hitStats.lastPoint[i]) < 0.006) &&
    p1.blood.lastMaxSpeed > cfg.body.minSpeed && p1.blood.lastMaxSpeed <= cfg.body.minSpeed + cfg.body.speedRange + 0.001 &&
    p1.blood.lastMaxLife > cfg.body.minLife && p1.blood.lastMaxLife <= cfg.body.minLife + cfg.body.lifeRange + 0.001 &&
    p1.blood.lastMaxScale > cfg.body.minScale && p1.blood.lastMaxScale <= cfg.body.minScale + cfg.body.scaleRange + 0.001 &&
    a1.sparkEvents === body1.before.sparks,
    { shooterBlood: bloodBrief(p1.blood), lastPoint: p1.blood.lastPoint, hitPoint: p1.hitStats.lastPoint, bodyConfig: cfg.body, sparksBefore: body1.before.sparks, sparksAfter: a1.sparkEvents });

  check('victim Bob takes the damage without a first-person self-blood overlay obscuring the hit (shooter and observers paint the splatter)',
    b1.blood.events === 0 && b1.blood.totalSpawned === 0 && b1.blood.active === 0,
    { bobBlood: bloodBrief(b1.blood) });

  check('replaying the spent arrow id as a headshot cannot hurt Bob again',
    await ev(A, async (payload) => {
      const isl = window.__island;
      const sent = isl.multiplayer.publishPlayerHit(payload);
      await new Promise((r) => setTimeout(r, 180));
      isl.multiplayer.syncNow();
      return { sent, health: isl.multiplayer.remotePlayers.find((r) => r.name === 'Bob').health };
    }, { target: sb.id, zone: 'headshot', uid: p1.hitStats.lastUid, point: p1.hitStats.lastPoint, dir: [-1, 0, 0] }).then((r) => {
      return r.sent === true && r.health === 60;
    }) && (await getState(B)).vitals.health === 60,
    { reply: 'attempted spend uid ' + p1.hitStats.lastUid + ' as headshot', bobHealth: (await getState(B)).vitals.health, shooterHitCount: (await getState(A)).hitStats.hits });

  // ---------- late joiner receives Alice/Bob current health and witnesses later hits ----------
  C = await mk('Cara');
  let sc = await getState(C);
  check('late joiner Cara receives Alice at 100 and Bob at the wounded 60 health from the room snapshot',
    sc.remotes.length === 2 && sc.remotes.find((r) => r.name === 'Alice').health === 100 && sc.remotes.find((r) => r.name === 'Bob').health === 60 && sc.remotes.find((r) => r.name === 'Bob').alive === true && sc.remotes.every((r) => r.ready),
    { id: sc.id, remotes: sc.remotes, hitStats: hitBrief(sc.hitStats), blood: bloodBrief(sc.blood) });
  // A malicious third client cannot spend someone else's arrow id to hurt Bob.
  const spoof = await ev(C, async ({ target, uid, point }) => {
    const m = window.__island.multiplayer;
    const sent = m.client.op('player:hit', { target, zone: 'headshot', uid, point, dir: [-1, 0, 0] });
    await new Promise((r) => setTimeout(r, 180));
    return { sent, bloodEvents: window.__island.bloodStats.events };
  }, { target: sb.id, uid: p1.hitStats.lastUid, point: p1.hitStats.lastPoint });
  const afterSpoofB = await getState(B);
  check('a different client cannot replay Alice\'s arrow id and trigger blood or damage on Bob',
    spoof.sent === true && spoof.bloodEvents === 0 && afterSpoofB.vitals.health === 60 && afterSpoofB.blood.events === 0,
    { spoof, bob: victimBrief(afterSpoofB) });

  // ---------- SHOT 2: another real body hit -> 60 - 40 = 20 ----------
  await front(A, 150);
  const body2 = await shootAt('torso', null);
  const p2 = body2.peak, a2 = body2.afterA, b2 = body2.afterB, c2 = body2.afterC;
  check('second real body arrow takes Bob from 60 to exactly 20 health, still alive',
    body2.ready && p2.hitStats.hits === 2 && p2.hitStats.bodyHits === 2 && p2.hitStats.headshotHits === 0 && p2.bow.shots === 2 && p2.bow.ammo === 38 &&
    a2.hitStats.confirmedHits === 2 && a2.hitStats.lastServerHealth === 20 && a2.remotes.find((r) => r.name === 'Bob').health === 20 &&
    b2.vitals.health === 20 && b2.vitals.alive === true && b2.vitals.dead === false && b2.vitals.lastDamage.amount === 40 && b2.vitals.lastDamage.cause === 'arrow' &&
    b2.healthUi.now === '20' && near(parseFloat(b2.healthUi.width), 20, 1e-6) && b2.healthUi.critical === true && b2.death.open === false && b2.droppedArrows.length === 2,
    { hit: hitBrief(p2.hitStats), shooterConfirmed: hitBrief(a2.hitStats), bob: victimBrief(b2), bow: p2.bow });
  check('the observer sees the second body blood burst in real time: 24 more droplets, target Bob, no sparks',
    p2.blood.events === 2 && p2.blood.bodyEvents === 2 && p2.blood.totalSpawned === 48 && p2.blood.lastCount === 24 && p2.blood.lastZone === 'body' &&
    c2 && c2.blood.events === 1 && c2.blood.bodyEvents === 1 && c2.blood.headshotEvents === 0 && c2.blood.lastCount === 24 && c2.blood.totalSpawned === 24 && c2.blood.lastTarget === sb.id && c2.blood.lastZone === 'body' &&
    a2.sparkEvents === 0 && c2.sparkEvents === 0 && c2.remotes.find((r) => r.name === 'Bob').health === 20,
    { shooterBlood: bloodBrief(p2.blood), observerBlood: bloodBrief(c2.blood), observerSees: c2.remotes.find((r) => r.name === 'Bob') });

  // ---------- SHOT 3: third real body hit is lethal at 20 health ----------
  const body3 = await shootAt('torso', null);
  const p3 = body3.peak, a3 = body3.afterA, b3 = body3.afterB, c3 = body3.afterC;
  check('third real body arrow kills Bob: remaining 20 applied (nominal 40), health clamps to 0 and alive/death state sync',
    body3.ready && p3.hitStats.hits === 3 && p3.hitStats.bodyHits === 3 && p3.bow.shots === 3 && p3.bow.ammo === 37 && p3.hitStats.lastDamage === 40 &&
    a3.hitStats.confirmedHits === 3 && a3.hitStats.lastServerHealth === 0 && a3.remotes.find((r) => r.name === 'Bob').health === 0 && a3.remotes.find((r) => r.name === 'Bob').alive === false &&
    b3.vitals.health === 0 && b3.vitals.alive === false && b3.vitals.dead === true && b3.vitals.lastDamage.amount === 20 && b3.vitals.lastDamage.cause === 'arrow' && b3.vitals.deathCause === 'arrow' &&
    b3.healthUi.now === '0' && near(parseFloat(b3.healthUi.width), 0, 1e-6) && b3.healthUi.critical === false &&
    b3.death.open === true && b3.death.ariaHidden === 'false' && b3.death.message === 'An arrow found its mark.' && b3.vitals.hunger === 100 && b3.vitals.water === 100,
    { hit: hitBrief(p3.hitStats), shooterConfirmed: hitBrief(a3.hitStats), bob: victimBrief(b3) });
  check('the observer receives the lethal body splatter too and sees Bob dead',
    c3 && c3.blood.events === 2 && c3.blood.bodyEvents === 2 && c3.blood.totalSpawned === 48 && c3.blood.lastCount === 24 && c3.blood.lastZone === 'body' && c3.sparkEvents === 0 &&
    c3.remotes.find((r) => r.name === 'Bob').health === 0 && c3.remotes.find((r) => r.name === 'Bob').alive === false,
    { observerBlood: bloodBrief(c3.blood), observerSees: c3.remotes.find((r) => r.name === 'Bob') });

  // ---------- real death screen -> RESPAWN button -> server resets health to 100 ----------
  await front(B, 280);
  await puppeteer.clickSelector(B.page, '#respawn-btn');
  await sleep(900);
  let br = await getState(B);
  sc = await getState(C);
  check('real RESPAWN click restores Bob to 100 health and removes the death screen',
    br.vitals.health === 100 && br.vitals.alive === true && br.vitals.dead === false && br.vitals.lastDamage === null && br.death.open === false && br.healthUi.now === '100' && near(parseFloat(br.healthUi.width), 100, 1e-6),
    { bob: victimBrief(br) });
  check('the observer receives Bob\'s respawn reset at full health and alive',
    sc.remotes.find((r) => r.name === 'Bob').health === 100 && sc.remotes.find((r) => r.name === 'Bob').alive === true,
    { observerSees: sc.remotes.find((r) => r.name === 'Bob') });

  // Return Bob to the clear lane and refresh state for a full-health headshot.
  const bAgain = await place(B, targetSpot.x, targetSpot.z, Math.PI / 2, 0);
  await sleep(450);
  await front(A, 450);
  await ensureControl(A);
  sa = await getState(A);
  check('after respawn Bob is back in the lane at full health, and Alice\'s bow is still equipped with 37 arrows',
    near(bAgain.pos[0], 139, 0.01) && near(bAgain.pos[2], 73, 0.01) && sa.remotes.length === 2 &&
    await A.page.waitForFunction((id) => { const r = window.__island.multiplayer.remotePlayers.find((q) => q.id === id); return r && r.name === 'Bob' && r.ready && r.health === 100 && r.alive === true && Math.abs(r.x - 139) < 0.05 && Math.abs(r.z - 73) < 0.05; }, { timeout: 5000 }, sb.id).then(() => true).catch(() => false) === true &&
    sa.vm === 'bow' && sa.bow.ammo === 37 && sa.hitStats.hits === 3,
    { bobPlaced: bAgain, aliceVm: sa.vm, ammo: sa.bow.ammo, hits: sa.hitStats.hits });

  // ---------- SHOT 4: real full-health headshot -> 100 - 80 = 20 ----------
  const head = await shootAt('head-cube', 'task21_arrow_headshot.png');
  const ph = head.peak, ah = head.afterA, bh = head.afterB, ch = head.afterC;
  check('real aimed headshot hits a head mesh on Bob and deals 80 damage: full 100 health becomes exactly 20, alive',
    head.ready && head.aim.vm === 'bow' && head.aim.target[1] > body1.aim.target[1] + 0.4 &&
    ph.hitStats.hits === 4 && ph.hitStats.bodyHits === 3 && ph.hitStats.headshotHits === 1 && ph.hitStats.lastZone === 'headshot' && ph.hitStats.lastDamage === 80 && ph.hitStats.lastTargetName === 'Bob' &&
    ph.hitStats.lastMesh !== 'neck' && ph.bow.shots === 4 && ph.bow.ammo === 36 &&
    ah.hitStats.confirmedHits === 4 && ah.hitStats.lastServerHealth === 20 && ah.remotes.find((r) => r.name === 'Bob').health === 20 &&
    bh.vitals.health === 20 && bh.vitals.alive === true && bh.vitals.dead === false && bh.vitals.lastDamage && bh.vitals.lastDamage.amount === 80 && bh.vitals.lastDamage.cause === 'headshot' && bh.vitals.deathCause === null &&
    bh.healthUi.now === '20' && near(parseFloat(bh.healthUi.width), 20, 1e-6) && bh.healthUi.critical === true && bh.death.open === false,
    { aim: head.aim, bodyAimHeight: body1.aim.target[1], hit: hitBrief(ph.hitStats), shooterConfirmed: hitBrief(ah.hitStats), bob: victimBrief(bh), bow: ph.bow });
  check('headshot blood is clearly more intense than the body hit: 56 vs 24 droplets, faster, larger and longer-lived',
    ph.blood.events === 4 && ph.blood.headshotEvents === 1 && ph.blood.bodyEvents === 3 && ph.blood.lastZone === 'headshot' && ph.blood.lastCount === 56 && ph.blood.totalSpawned === 128 && ph.blood.active >= 30 &&
    cfg.headshot.count === 56 && cfg.headshot.count >= cfg.body.count * 2 && cfg.headshot.minSpeed > cfg.body.minSpeed && cfg.headshot.minLife > cfg.body.minLife && cfg.headshot.minScale > cfg.body.minScale &&
    cfg.headshot.minSpeed + cfg.headshot.speedRange >= 2 * (cfg.body.minSpeed + cfg.body.speedRange) &&
    cfg.headshot.minLife + cfg.headshot.lifeRange >= 1.8 * (cfg.body.minLife + cfg.body.lifeRange) &&
    cfg.headshot.minScale + cfg.headshot.scaleRange >= 1.7 * (cfg.body.minScale + cfg.body.scaleRange) &&
    ph.blood.lastMaxSpeed > p1.blood.lastMaxSpeed * 1.5 && ph.blood.lastMaxLife > p1.blood.lastMaxLife * 1.7 && ph.blood.lastMaxScale > p1.blood.lastMaxScale * 1.7 &&
    ph.blood.lastTarget === sb.id && ph.blood.lastPoint && ph.hitStats.lastPoint && ph.blood.lastPoint.every((v, i) => Math.abs(v - ph.hitStats.lastPoint[i]) < 0.006) &&
    ah.sparkEvents === 0 && head.drawn.bow.shots === 3,
    { headshot: bloodBrief(ph.blood), body: bloodBrief(p1.blood), config: cfg, sparks: ah.sparkEvents });
  check('the observer also sees the intense 56-droplet headshot splatter on the live event, while Bob\'s own first-person view gets no self-splatter',
    bh.blood.events === 0 && bh.blood.totalSpawned === 0 && bh.blood.active === 0 &&
    ch && ch.blood.events === 3 && ch.blood.bodyEvents === 2 && ch.blood.headshotEvents === 1 && ch.blood.totalSpawned === 104 && ch.blood.lastCount === 56 && ch.blood.lastZone === 'headshot' &&
    ch.remotes.find((r) => r.name === 'Bob').health === 20 && ch.remotes.find((r) => r.name === 'Bob').alive === true && ch.sparkEvents === 0,
    { victimBlood: bloodBrief(bh.blood), observerBlood: bloodBrief(ch.blood), observerSees: ch.remotes.find((r) => r.name === 'Bob') });

  // Victim-side HUD evidence: readable damaged health bar with no self-splatter.
  await front(B, 220);
  if (process.env.SHOT) await B.page.screenshot({ path: path.join(__dirname, 'task21_arrow_victim_health20.png') });
  const bVictimView = await getState(B);
  check('victim-side HUD shows a 20% health bar after the full-health headshot, with hunger and water still fixed at 100',
    bVictimView.vitals.health === 20 && bVictimView.healthUi.now === '20' && near(parseFloat(bVictimView.healthUi.width), 20, 1e-6) && bVictimView.vitals.hunger === 100 && bVictimView.vitals.water === 100 && bVictimView.death.open === false,
    { victim: victimBrief(bVictimView) });

  // ---------- SHOT 5: body arrow at 20 health is lethal ----------
  const body5 = await shootAt('torso', null);
  const p5 = body5.peak, a5 = body5.afterA, b5 = body5.afterB, c5 = body5.afterC;
  check('final real body arrow kills the 20-health Bob (requested 40, applied 20), death state and cause sync',
    body5.ready && p5.hitStats.hits === 5 && p5.hitStats.bodyHits === 4 && p5.hitStats.headshotHits === 1 && p5.hitStats.lastZone === 'body' && p5.hitStats.lastDamage === 40 && p5.bow.shots === 5 && p5.bow.ammo === 35 &&
    a5.hitStats.confirmedHits === 5 && a5.hitStats.lastServerHealth === 0 && a5.remotes.find((r) => r.name === 'Bob').alive === false &&
    b5.vitals.health === 0 && b5.vitals.dead === true && b5.vitals.alive === false && b5.vitals.lastDamage.amount === 20 && b5.vitals.lastDamage.cause === 'arrow' && b5.vitals.deathCause === 'arrow' &&
    b5.death.open === true && b5.healthUi.now === '0' && near(parseFloat(b5.healthUi.width), 0, 1e-6) && b5.blood.events === 0 &&
    p5.blood.events === 5 && p5.blood.bodyEvents === 4 && p5.blood.headshotEvents === 1 && p5.blood.lastCount === 24 && p5.blood.lastZone === 'body' && p5.blood.totalSpawned === 152 &&
    a5.sparkEvents === 0 && c5 && c5.blood.events === 4 && c5.blood.bodyEvents === 3 && c5.blood.headshotEvents === 1 && c5.blood.lastCount === 24 && c5.remotes.find((r) => r.name === 'Bob').alive === false,
    { hit: hitBrief(p5.hitStats), shooterConfirmed: hitBrief(a5.hitStats), bob: victimBrief(b5), shooterBlood: bloodBrief(p5.blood), observerBlood: bloodBrief(c5.blood), bow: p5.bow });

  // ---------- final invariants ----------
  const finalA = await getState(A), finalB = await getState(B), finalC = await getState(C);
  check('all five arrows stopped on player hits (none passed through); Alice fired 5 and has 35 arrows, every hit was server-confirmed',
    finalA.arrows.length === 0 && finalA.bow.shots === 5 && finalA.bow.ammo === 35 && finalA.hitStats.hits === 5 && finalA.hitStats.confirmedHits === 5 &&
    finalA.hitStats.bodyHits === 4 && finalA.hitStats.headshotHits === 1 && finalA.droppedArrows.filter((d) => d.playerHit).length === 5 &&
    finalB.droppedArrows.length >= 1 && finalB.remoteArrows === 0 && finalC.remoteArrows === 0 && finalA.sparkEvents === 0 && finalC.sparkEvents === 0,
    { shooter: { hits: hitBrief(finalA.hitStats), arrows: finalA.arrows.length, bow: finalA.bow, drops: finalA.droppedArrows.length, sparks: finalA.sparkEvents }, victimDrops: finalB.droppedArrows.length, witnessSparks: finalC.sparkEvents });
  check('no movement keys remain latched and no console or page errors occurred on Alice, Bob or Cara',
    allErrs.every((e) => e.length === 0) && [finalA, finalB, finalC].every((s) => !s.optionsOpen && s.keysDown.length === 0),
    { errors: allErrs.map((e) => e.slice(0, 4)), keys: [finalA.keysDown, finalB.keysDown, finalC.keysDown] });

  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
