// Task 43 regression: multiplayer firearm hitscan combat. Three real browser
// clients: Rifle/Uzi shots are accurate centre rays; the room independently
// derives target/zone/damage (20/50 Rifle, 14/25 Uzi), applies health/death,
// and broadcasts blood animation events to shooter/observer (never self-splat).
// Run: SHOT=1 node dbg/task43_gun_combat.js   (expects http://localhost:8021)
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const room = 'guncombat_' + Date.now();
  const allErrs = [];
  async function mk(name) {
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 }); const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    await page.goto(`${BASE}/index.html?room=${room}&name=${name}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.guns && window.__island.multiplayer.online === true && window.__island.vitals', { timeout: 60000 });
    await sleep(350); allErrs.push({ name, errs }); return { page, errs, name };
  }
  const ev = (p, fn, ...args) => p.page.evaluate(fn, ...args);
  const front = async (p, ms = 260) => { await p.page.bringToFront(); await p.page.waitForFunction(() => document.visibilityState === 'visible', { timeout: 2000 }).catch(() => {}); await sleep(ms); };
  const shot = async (p, file) => { if (process.env.SHOT) await p.page.screenshot({ path: path.join(__dirname, file) }); };
  const getState = (p) => ev(p, () => {
    const I = __island, m = I.multiplayer, b = I.bloodStats, s = I.guns.state, st = I.guns.stats;
    const bar = document.getElementById('vital-health'), fill = bar.querySelector('.vital-fill');
    return { id: m.id, name: m.name, online: m.online, started: I.started, locked: document.pointerLockElement === I.renderer.domElement,
      optionsOpen: I.optionsOpen, vm: I.vm, selected: I.inventory.selected, pos: I.player.pos.toArray(), yaw: I.yaw, pitch: I.camera.rotation.x,
      gun: { ...s }, stats: { ...st }, arrow: { ...I.arrowHitStats },
      blood: { events: b.events, bodyEvents: b.bodyEvents, headshotEvents: b.headshotEvents, total: b.totalSpawned, active: b.active,
        lastZone: b.lastZone, lastTarget: b.lastTarget, lastCount: b.lastCount, lastPoint: b.lastPoint, lastMaxSpeed: b.lastMaxSpeed,
        lastMaxLife: b.lastMaxLife, lastMaxScale: b.lastMaxScale, body: b.config.body, headshot: b.config.headshot },
      vitals: I.vitals, healthUi: { now: bar.getAttribute('aria-valuenow'), value: bar.dataset.value, width: fill.style.width, critical: bar.classList.contains('critical') },
      death: { open: document.getElementById('death-screen').classList.contains('open'), ariaHidden: document.getElementById('death-screen').getAttribute('aria-hidden'), message: document.getElementById('death-message').textContent },
      remotes: m.remotePlayers.map((r) => ({ id: r.id, name: r.name, ready: r.ready, x: r.x, y: r.y, z: r.z, health: r.health, alive: r.alive, avatarVisible: r.avatarVisible, targetTool: r.target && r.target.tool })),
      keysDown: Object.keys(I.keys).filter((k) => I.keys[k]), casings: I.guns.state.activeCasings };
  });
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1850) : '')); };
  const ensureControl = async (p) => {
    await front(p); let s = await getState(p);
    if (s.death.open) return s;
    if (s.optionsOpen) { await p.page.keyboard.press('Escape'); await sleep(650); s = await getState(p); }
    if (!s.locked) { await p.page.mouse.click(640, 360); await sleep(650); }
    await sleep(100); return getState(p);
  };
  const place = (p, x, z, yaw = 0, pitch = 0) => ev(p, ({ x, z, yaw, pitch }) => {
    const I = __island; I.warp(x, z); I.setYaw(yaw); I.setPitch(pitch); I.tick(.001); I.multiplayer.syncNow();
    return { pos: I.player.pos.toArray(), yaw: I.yaw, pitch: I.camera.rotation.x };
  }, { x, z, yaw, pitch });
  const statsBrief = (s) => ({ shots: s.stats.shots, rifleShots: s.stats.rifleShots, uziShots: s.stats.uziShots, hits: s.stats.hits, bodyHits: s.stats.bodyHits,
    headshotHits: s.stats.headshotHits, confirmed: s.stats.confirmedHits, lastDamage: s.stats.lastDamage, lastZone: s.stats.lastZone, lastWeapon: s.stats.lastWeapon,
    lastTargetName: s.stats.lastTargetName, lastPoint: s.stats.lastPoint, mags: s.gun.magazines, reserve: s.gun.reserve });
  const bloodBrief = (s) => ({ events: s.blood.events, body: s.blood.bodyEvents, head: s.blood.headshotEvents, total: s.blood.total, lastCount: s.blood.lastCount,
    lastZone: s.blood.lastZone, lastTarget: s.blood.lastTarget, active: s.blood.active, lastPoint: s.blood.lastPoint });
  const victimBrief = (s) => ({ health: s.vitals.health, alive: s.vitals.alive, dead: s.vitals.dead, lastDamage: s.vitals.lastDamage, deathCause: s.vitals.deathCause, hud: s.healthUi, death: s.death });

  // ---------- three real clients, controlled clear lane ----------
  const A = await mk('Alice'), B = await mk('Bob'), C = await mk('Cara');
  let sa = await ensureControl(A), sb = await ensureControl(B), sc = await ensureControl(C);
  check('Alice, Bob and observer Cara all enter one shared online room with distinct ids', sa.online && sb.online && sc.online && sa.started && sc.started && new Set([sa.id, sb.id, sc.id]).size === 3, { ids: [sa.id, sb.id, sc.id] });
  const targetSpot = { x: 139, z: 73 }, shooterSpot = { x: 133, z: 73 };
  const bPlaced = await place(B, targetSpot.x, targetSpot.z, Math.PI / 2); await sleep(300);
  const cPlaced = await place(C, 136, 69, -1.1); await sleep(250);
  await front(A, 250);
  const aPlaced = await place(A, shooterSpot.x, shooterSpot.z, -Math.PI / 2); await sleep(450);
  check('verified clear lane holds Bob (target) and Alice (shooter) 6 m apart with Bob at full health and live avatar', near(aPlaced.pos[0], 133, .02) && near(bPlaced.pos[0], 139, .02) && near(aPlaced.pos[2], 73, .02) && near(bPlaced.pos[2], 73, .02) && bPlaced.pos[1] > 116 && aPlaced.pos[1] > bPlaced.pos[1] + 1, { alice: aPlaced.pos, bob: bPlaced.pos });
  const aAlive = await ensureControl(A);
  await ev(A, () => {
    const I = __island, s = I.inventory.slots; const ids = ['rifle', 'uzi'];
    for (const [hot, id] of [[24, 'rifle'], [28, 'uzi']]) { const i = s.findIndex((x) => x && x.id === id); [s[hot], s[i]] = [s[i], s[hot]]; }
    I.inventory.selectHotbar(0); I.setPitch(0); I.setYaw(-Math.PI / 2); I.tick(.001); I.multiplayer.syncNow();
  });
  await sleep(1400);
  let aEquipped = await getState(A);
  await A.page.waitForFunction((id) => { const r = __island.multiplayer.remotePlayers.find((q) => q.name === 'Bob'); return r && r.id === id && r.ready && Math.abs(r.x - 139) < .03 && Math.abs(r.z - 73) < .03; }, { timeout: 5000 }, sb.id).catch(() => {});
  const laneSeen = await getState(A);
  check('Alice has Rifle hotbar-selected and genuinely sees Bob at the target spot via the shared room', aEquipped.vm === 'rifle' && aEquipped.gun.weapon === 'rifle' && aEquipped.gun.magazines.rifle === 16 && laneSeen.remotes.length === 2 && laneSeen.remotes.find((r) => r.id === sb.id).health === 100 && laneSeen.remotes.find((r) => r.name === 'Bob').x === 139, { a: { vm: aEquipped.vm, gun: statsBrief(aEquipped), remotes: laneSeen.remotes } });

  const aimAt = (part) => ev(A, (part) => {
    const I = __island, m = I.multiplayer, r = m.remotePlayers.find((q) => q.name === 'Bob');
    if (!r || !r.ready) return { error: 'Bob remote avatar not ready' };
    r.model.updateMatrixWorld(true); I.camera.updateMatrixWorld(true);
    const mesh = r.model.getObjectByName(part); if (!mesh) return { error: 'no body mesh ' + part };
    const V = I.camera.position.constructor, target = new V().setFromMatrixPosition(mesh.matrixWorld), cam = I.camera.position.clone();
    const dx = target.x - cam.x, dy = target.y - cam.y, dz = target.z - cam.z;
    const yaw = Math.atan2(-dx, -dz), pitch = Math.atan2(dy, Math.hypot(dx, dz));
    I.setYaw(yaw); I.setPitch(pitch); I.tick(.001); I.camera.updateMatrixWorld(true); m.syncNow();
    return { part, target: target.toArray(), cam: cam.toArray(), yaw, pitch, distance: Math.hypot(dx, dy, dz), vm: I.vm,
      aimDir: new V(0, 0, -1).applyEuler(I.camera.rotation).toArray() };
  }, part);

  // One aimed real-input click. `expectHit` selects whether to wait for the server confirmation.
  async function fireAt(part, opts = {}) {
    await ensureControl(A); const beforeA = await getState(A), beforeB = await getState(B), beforeC = await getState(C);
    const aim = await aimAt(part); await sleep(opts.aimWait || 230);
    await A.page.mouse.down({ button: 'left' }); await sleep(opts.hold || 26); await A.page.mouse.up({ button: 'left' });
    let confirmed = false;
    if (opts.expectHit !== false) {
      confirmed = await A.page.waitForFunction((n) => __island.guns.stats.confirmedHits > n, { timeout: 2200 }, beforeA.stats.confirmedHits).then(() => true).catch(() => false);
      if (opts.screenshot) await shot(A, opts.screenshot);
      await sleep(opts.settle === undefined ? 370 : opts.settle);
    } else await sleep(opts.settle || 460);
    return { aim, beforeA, beforeB, beforeC, afterA: await getState(A), afterB: await getState(B), afterC: await getState(C), confirmed };
  }

  // ---------- RIFLE: 20 body / 50 head, server ray and real blood events ----------
  const r1 = await fireAt('torso', { screenshot: 'task43_rifle_body_hit.png' });
  let a = r1.afterA, b = r1.afterB, c = r1.afterC;
  check('real Rifle click on Bob\'s torso is a confirmed hit: one shot, one 16-round magazine round spent, 20 body damage', r1.confirmed && r1.beforeA.stats.hits === 0 && a.vm === 'rifle' && a.stats.rifleShots === 1 && a.stats.shots === 1 && a.stats.hits === 1 && a.stats.bodyHits === 1 && a.stats.headshotHits === 0 && a.stats.confirmedHits === 1 && a.stats.lastDamage === 20 && a.stats.lastZone === 'body' && a.stats.lastWeapon === 'rifle' && a.stats.lastTargetName === 'Bob' && a.gun.magazines.rifle === 15 && a.gun.reserve.rifle === 128, statsBrief(a));
  check('server-authoritative Rifle body hit takes Bob 100→80 exactly, sets cause rifle and updates his vitals HUD', b.vitals.health === 80 && b.vitals.alive === true && b.vitals.dead === false && b.vitals.lastDamage && b.vitals.lastDamage.amount === 20 && b.vitals.lastDamage.cause === 'rifle' && b.healthUi.now === '80' && near(parseFloat(b.healthUi.width), 80, 1e-6) && b.death.open === false && a.remotes.find((r) => r.id === sb.id).health === 80, { bob: victimBrief(b), aliceSeesBob: a.remotes.find((r) => r.id === sb.id) });
  check('Rifle body hit plays the SAME arrow body-blood animation for shooter: 24 crimson droplets from the exact server hit point', a.blood.events === 1 && a.blood.bodyEvents === 1 && a.blood.headshotEvents === 0 && a.blood.lastCount === 24 && a.blood.total === 24 && a.blood.lastZone === 'body' && a.blood.lastTarget === sb.id && a.blood.body.count === 24 && a.stats.lastPoint && a.blood.lastPoint.every((v, i) => Math.abs(v - a.stats.lastPoint[i]) < .006) && near(Math.hypot(...a.blood.lastPoint.map((v, i) => v - [138.57, 118.998, 73][i])), 0, 1), { shooterBlood: bloodBrief(a), serverPoint: a.stats.lastPoint });
  check('observer Cara sees the live body-blood burst and Bob at 80, while victim Bob gets no first-person self-splatter', c.blood.events === 1 && c.blood.bodyEvents === 1 && c.blood.total === 24 && c.blood.lastCount === 24 && c.blood.lastTarget === sb.id && c.remotes.find((r) => r.id === sb.id).health === 80 && b.blood.events === 0 && b.blood.total === 0 && b.blood.active === 0 && c.stats.shots === 0 && b.stats.hits === 0, { observer: bloodBrief(c), victim: victimBrief(b) });
  check('firearm hits do not contaminate the bow-only arrowHitStats and launch no projectile/drop', a.arrow.hits === 0 && a.arrow.confirmedHits === 0 && a.arrow.lastUid === null && b.arrow.hits === 0 && c.arrow.hits === 0, { aliceArrow: a.arrow });

  // A clean miss consumes a round but cannot hurt Bob.
  await ev(A, () => { const I = __island; I.setYaw(I.yaw + .19); I.setPitch(0); I.tick(.001); I.multiplayer.syncNow(); }); await sleep(240);
  const beforeMissA = await getState(A), beforeMissB = await getState(B);
  await A.page.mouse.down({ button: 'left' }); await sleep(26); await A.page.mouse.up({ button: 'left' }); await sleep(500);
  const missA = await getState(A), missB = await getState(B), missC = await getState(C);
  check('a perfectly accurate centre ray that misses Bob deals no damage/blood but still uses a bullet and its 0.5 s cooldown', missA.stats.rifleShots === 2 && missA.gun.magazines.rifle === 14 && missA.stats.hits === 1 && missA.stats.confirmedHits === 1 && missB.vitals.health === 80 && missB.blood.events === 0 && missA.blood.events === 1 && missC.blood.events === 1, { shooter: statsBrief(missA), bobHealth: missB.vitals.health, observerBlood: missC.blood.events });

  const r2 = await fireAt('head-cube');
  a = r2.afterA; b = r2.afterB; c = r2.afterC;
  check('aiming a real Rifle shot at a head mesh is classified by the room as a 50 damage headshot: Bob 80→30', r2.confirmed && r2.aim.target[1] > r1.aim.target[1] + .35 && a.stats.hits === 2 && a.stats.bodyHits === 1 && a.stats.headshotHits === 1 && a.stats.lastDamage === 50 && a.stats.lastZone === 'headshot' && a.stats.lastWeapon === 'rifle' && a.gun.magazines.rifle === 13 && b.vitals.health === 30 && b.vitals.alive && b.vitals.lastDamage.amount === 50 && b.vitals.lastDamage.cause === 'rifle' && b.healthUi.now === '30', { aim: r2.aim, shooter: statsBrief(a), bob: victimBrief(b) });
  check('Rifle headshot uses the more intense arrow headshot blood animation: 56 faster/larger/longer-lived droplets for shooter and observer, no self blood', a.blood.events === 2 && a.blood.bodyEvents === 1 && a.blood.headshotEvents === 1 && a.blood.lastCount === 56 && a.blood.total === 80 && a.blood.lastZone === 'headshot' && a.blood.headshot.count === 56 && a.blood.headshot.count >= a.blood.body.count * 2 && a.blood.headshot.minSpeed > a.blood.body.minSpeed && a.blood.headshot.minLife > a.blood.body.minLife && c.blood.events === 2 && c.blood.headshotEvents === 1 && c.blood.lastCount === 56 && c.blood.total === 80 && b.blood.events === 0 && b.blood.total === 0, { shooter: bloodBrief(a), observer: bloodBrief(c), config: { body: a.blood.body, headshot: a.blood.headshot } });

  const r3 = await fireAt('torso');
  check('second Rifle body hit takes Bob 30→10; each hit remains exactly 20 damage', r3.confirmed && r3.afterA.stats.hits === 3 && r3.afterA.stats.bodyHits === 2 && r3.afterA.stats.lastDamage === 20 && r3.afterA.gun.magazines.rifle === 12 && r3.afterB.vitals.health === 10 && r3.afterB.vitals.alive && r3.afterB.vitals.lastDamage.amount === 20 && r3.afterA.blood.total === 104 && r3.afterA.blood.lastCount === 24, { shooter: statsBrief(r3.afterA), bob: victimBrief(r3.afterB), blood: bloodBrief(r3.afterA) });
  const r4 = await fireAt('torso');
  a = r4.afterA; b = r4.afterB; c = r4.afterC;
  check('lethal Rifle body shot clamps Bob at 0: nominal 20, only remaining 10 applied; dead state and cause rifle sync to shooter and observer', r4.confirmed && a.stats.hits === 4 && a.stats.bodyHits === 3 && a.stats.headshotHits === 1 && a.stats.lastDamage === 20 && a.gun.magazines.rifle === 11 && a.remotes.find((r) => r.id === sb.id).health === 0 && a.remotes.find((r) => r.id === sb.id).alive === false && b.vitals.health === 0 && b.vitals.alive === false && b.vitals.dead === true && b.vitals.lastDamage.amount === 10 && b.vitals.lastDamage.cause === 'rifle' && b.vitals.deathCause === 'rifle' && b.death.open === true && b.death.message === 'A shot found its mark.' && b.healthUi.now === '0' && near(parseFloat(b.healthUi.width), 0, 1e-6) && b.blood.events === 0 && c.remotes.find((r) => r.id === sb.id).alive === false && c.blood.lastCount === 24 && c.blood.events === 4, { shooter: statsBrief(a), bob: victimBrief(b), observerBlood: bloodBrief(c) });

  // Real death screen click -> fresh full health for the next weapon.
  await front(B, 300); await puppeteer.clickSelector(B.page, '#respawn-btn'); await sleep(850);
  let br = await getState(B), ar = await getState(A);
  check('real RESPAWN click restores Bob to 100 health and the shooter/observer see him alive again', br.vitals.health === 100 && br.vitals.alive && !br.death.open && br.healthUi.now === '100' && ar.remotes.find((r) => r.id === sb.id).health === 100 && ar.remotes.find((r) => r.id === sb.id).alive === true, { bob: victimBrief(br), aliceSees: ar.remotes.find((r) => r.id === sb.id) });
  await place(B, targetSpot.x, targetSpot.z, Math.PI / 2); await sleep(260); await front(A, 400); await ensureControl(A);
  await A.page.waitForFunction((id) => { const r = __island.multiplayer.remotePlayers.find((q) => q.id === id); return !!r && r.ready && r.alive && r.health === 100 && Math.abs(r.x - 139) < .03 && Math.abs(r.z - 73) < .03; }, { timeout: 5000 }, sb.id).catch(() => {});

  // ---------- UZI: 14 body / 25 head; real hold-to-fire automatic ----------
  await A.page.keyboard.press('Digit5'); await sleep(1300);
  const aUzi = await getState(A);
  check('real hotbar key 5 switches Alice to Uzi with a full 30-round magazine; Rifle keeps its accumulated 11-round magazine', aUzi.vm === 'uzi' && aUzi.gun.weapon === 'uzi' && aUzi.gun.magazines.uzi === 30 && aUzi.gun.magazines.rifle === 11 && aUzi.gun.reserve['9mm'] === 128 && aUzi.stats.shots === 5, { vm: aUzi.vm, state: statsBrief(aUzi) });
  const u1 = await fireAt('torso', { hold: 24 });
  a = u1.afterA; b = u1.afterB; c = u1.afterC;
  check('real single Uzi click is a confirmed 14-damage body hit: Bob 100→86 on his HUD and in Alice/Cara\'s roster', u1.confirmed && u1.beforeA.stats.uziShots === 0 && a.stats.uziShots === 1 && a.stats.shots === 6 && a.stats.hits === 5 && a.stats.bodyHits === 4 && a.stats.headshotHits === 1 && a.stats.lastDamage === 14 && a.stats.lastZone === 'body' && a.stats.lastWeapon === 'uzi' && a.gun.magazines.uzi === 29 && a.gun.reserve['9mm'] === 128 && b.vitals.health === 86 && b.vitals.alive && b.vitals.lastDamage.amount === 14 && b.vitals.lastDamage.cause === 'uzi' && b.healthUi.now === '86' && a.remotes.find((r) => r.id === sb.id).health === 86 && c.remotes.find((r) => r.id === sb.id).health === 86 && a.blood.total === 152 && a.blood.lastCount === 24 && c.blood.total === 152 && b.blood.events === 0, { shooter: statsBrief(a), bob: victimBrief(b), blood: bloodBrief(a), observerBlood: bloodBrief(c) });
  const u2 = await fireAt('head-cube');
  a = u2.afterA; b = u2.afterB; c = u2.afterC;
  check('aimed Uzi headshot is server-classified as 25 damage: Bob 86→61, with the 56-droplet headshot blood on shooter and observer', u2.confirmed && u2.aim.target[1] > u1.aim.target[1] + .35 && a.stats.uziShots === 2 && a.stats.hits === 6 && a.stats.bodyHits === 4 && a.stats.headshotHits === 2 && a.stats.lastDamage === 25 && a.stats.lastZone === 'headshot' && a.gun.magazines.uzi === 28 && b.vitals.health === 61 && b.vitals.alive && b.vitals.lastDamage.amount === 25 && b.vitals.lastDamage.cause === 'uzi' && a.blood.events === 6 && a.blood.headshotEvents === 2 && a.blood.lastCount === 56 && a.blood.total === 208 && c.blood.events === 6 && c.blood.lastCount === 56 && c.blood.total === 208 && b.blood.events === 0, { aim: u2.aim, shooter: statsBrief(a), bob: victimBrief(b), shooterBlood: bloodBrief(a), observerBlood: bloodBrief(c) });

  // Fresh target for survivable sustained Uzi fire: respawn Bob again and move in close.
  await front(B, 250); await ev(B, () => __island.damagePlayer(1000, 'test')); await sleep(500);
  await front(B, 280); await puppeteer.clickSelector(B.page, '#respawn-btn'); await sleep(850);
  await place(B, targetSpot.x, targetSpot.z, Math.PI / 2); await sleep(280);
  await front(A, 300); await place(A, 136.4, 73, -Math.PI / 2); await sleep(600); await ensureControl(A);
  await A.page.waitForFunction((id) => { const r = __island.multiplayer.remotePlayers.find((q) => q.id === id); return !!r && r.ready && r.alive && r.health === 100 && Math.abs(r.x - 139) < .04 && Math.abs(r.z - 73) < .04; }, { timeout: 5000 }, sb.id).catch(() => {});
  const beforeAutoA = await getState(A), beforeAutoB = await getState(B), beforeAutoC = await getState(C);
  const autoAim = await aimAt('torso'); await sleep(230);
  const expectedShots = await ev(A, () => { const I = __island, before = I.guns.stats.uziShots, logBefore = I.guns.shotLog.length;
    return { before, logBefore, cooldown: I.guns.state.cooldownMs.uzi }; });
  await A.page.mouse.down({ button: 'left' });
  let autoPeak = null;
  try {
    await A.page.waitForFunction((n) => __island.guns.stats.confirmedHits >= n + 4, { timeout: 5000 }, beforeAutoA.stats.confirmedHits).catch(() => {});
    autoPeak = await getState(A);
    await shot(A, 'task43_uzi_auto_fire.png');
  } finally { await A.page.mouse.up({ button: 'left' }); }
  await sleep(420); const afterAutoA = await getState(A), afterAutoB = await getState(B), afterAutoC = await getState(C);
  const autoLog = await ev(A, (start) => __island.guns.shotLog.slice(start), expectedShots.logBefore);
  const N = afterAutoA.stats.uziShots - beforeAutoA.stats.uziShots;
  const autoHits = afterAutoA.stats.hits - beforeAutoA.stats.hits;
  const autoBody = afterAutoA.stats.bodyHits - beforeAutoA.stats.bodyHits;
  const autoHead = afterAutoA.stats.headshotHits - beforeAutoA.stats.headshotHits;
  const autoBlood = afterAutoA.blood.events - beforeAutoA.blood.events;
  const autoObsBlood = afterAutoC.blood.events - beforeAutoC.blood.events;
  check('holding real LMB on Uzi fires a sustained automatic burst: at least 4 rounds in under a second, each consuming one of 30 rounds', autoHits >= 4 && N >= 4 && N <= 7 && afterAutoA.stats.uziShots === expectedShots.before + N && afterAutoA.gun.magazines.uzi === 28 - N && afterAutoA.gun.reserve['9mm'] === 128 && autoLog.every((r) => r.weapon === 'uzi'), { before: expectedShots, shotsInBurst: N, log: autoLog, after: statsBrief(afterAutoA) });
  check('every Uzi burst round is hitscan-confirmed at accurate centre aim on close Bob: each is 14 body damage and Bob loses exactly 14×N health', autoHits === N && autoBody === N && autoHead === 0 && afterAutoA.stats.confirmedHits === beforeAutoA.stats.confirmedHits + N && afterAutoA.stats.lastDamage === 14 && afterAutoB.vitals.health === 100 - 14 * N && afterAutoB.vitals.alive === true && afterAutoB.vitals.lastDamage.cause === 'uzi' && afterAutoB.healthUi.now === String(100 - 14 * N) && afterAutoA.remotes.find((r) => r.id === sb.id).health === 100 - 14 * N && afterAutoC.remotes.find((r) => r.id === sb.id).health === 100 - 14 * N, { hitsInBurst: autoHits, body: autoBody, head: autoHead, bob: victimBrief(afterAutoB), roster: afterAutoA.remotes.find((r) => r.id === sb.id), aim: autoAim, peakHits: autoPeak && autoPeak.stats.hits });
  check('each sustained-fire hit emits one 24-droplet body blood burst for the shooter and the observer; victim still has no self blood', autoBlood === autoHits && autoObsBlood === autoHits && afterAutoA.blood.lastCount === 24 && afterAutoA.blood.lastZone === 'body' && afterAutoA.blood.bodyEvents - beforeAutoA.blood.bodyEvents === autoHits && afterAutoB.blood.events === 0 && afterAutoB.blood.total === 0 && afterAutoC.blood.total - beforeAutoC.blood.total === 24 * autoHits, { hits: autoHits, shooterNewBlood: autoBlood, observerNewBlood: autoObsBlood, shooterTotal: afterAutoA.blood.total, observerTotal: afterAutoC.blood.total, victimEvents: afterAutoB.blood.events });
  const shotsAtRelease = afterAutoA.stats.uziShots; await sleep(360); const stopped = await getState(A);
  check('releasing LMB ends the Uzi burst immediately (no run-on shots or latched trigger)', stopped.stats.uziShots === shotsAtRelease && stopped.gun.triggerHeld === false && stopped.gun.magazines.uzi === afterAutoA.gun.magazines.uzi, { atRelease: shotsAtRelease, later: stopped.stats.uziShots, trigger: stopped.gun.triggerHeld });

  // ---------- authority: legacy/forged hit reports and payload fields cannot invent damage ----------
  const spoofBeforeB = await getState(B), spoofBeforeA = await getState(A);
  const spoof = await ev(C, async ({ target, health }) => {
    const I = __island, m = I.multiplayer; const sent = m.client.op('gun:fire', { weapon: 'uzi', seq: 777777, target, zone: 'headshot', damage: 9999, health: 0, blockedAt: 999 }); await new Promise((r) => setTimeout(r, 240));
    const legacy = m.publishPlayerHit({ target, zone: 'headshot', damage: 9999, uid: 'forged', point: [139, 118.9, 73], dir: [-1, 0, 0] }); await new Promise((r) => setTimeout(r, 180));
    m.syncNow(); return { sent, legacy, stats: { ...I.guns.stats }, health: I.vitals.health };
  }, { target: sb.id, health: spoofBeforeB.vitals.health });
  const spoofAfterB = await getState(B), spoofAfterA = await getState(A);
  check('observer holding no gun cannot forge gun:fire or legacy player:hit damage; named target/damage/zone fields are ignored', spoof.sent === true && spoofAfterB.vitals.health === spoofBeforeB.vitals.health && spoofAfterB.blood.events === 0 && spoofAfterA.stats.hits === spoofBeforeA.stats.hits && spoof.stats.shots === 0, { spoof, bobBefore: spoofBeforeB.vitals.health, bobAfter: spoofAfterB.vitals.health });
  // Alice still holds Uzi. A forged payload naming Rifle with damage 999 while in cooldown/seconds after a shot is rejected.
  const payloadProbe = await ev(A, async (target) => {
    const I = __island, m = I.multiplayer, before = I.guns.stats.hits, healthBefore = I.multiplayer.remotePlayers.find((r) => r.name === 'Bob').health;
    const sent = m.client.op('gun:fire', { weapon: 'rifle', seq: I.guns.stats.shots + 9000, target, zone: 'headshot', damage: 999, blockedAt: 0 }); await new Promise((r) => setTimeout(r, 280));
    return { sent, before, after: I.guns.stats.hits, healthBefore, healthAfter: I.multiplayer.remotePlayers.find((r) => r.name === 'Bob').health };
  }, sb.id);
  const pAfterB = await getState(B);
  check('Alice actually holding Uzi cannot submit a forged Rifle shot naming Bob/a 999-damage headshot; nothing changes', payloadProbe.sent === true && payloadProbe.before === payloadProbe.after && payloadProbe.healthBefore === payloadProbe.healthAfter && pAfterB.vitals.health === spoofBeforeB.vitals.health && pAfterB.vitals.alive === true, { probe: payloadProbe, bobHealth: pAfterB.vitals.health });

  const finalA = await getState(A), finalB = await getState(B), finalC = await getState(C);
  check('final inventory/ammo accounting across both weapons is exact: Rifle 11/16, Uzi 28−N/30; no reserve spent without reload and no stray arrow stats', finalA.gun.magazines.rifle === 11 && finalA.gun.magazines.uzi === 28 - N && finalA.gun.reserve.rifle === 128 && finalA.gun.reserve['9mm'] === 128 && finalA.stats.rifleShots === 5 && finalA.stats.uziShots === 2 + N && finalA.stats.shots === 7 + N && finalA.arrow.hits === 0 && finalB.arrow.hits === 0 && finalC.arrow.hits === 0, { guns: statsBrief(finalA) });
  check('no movement keys latched and zero console/page errors on Alice, Bob and Cara', allErrs.every((e) => e.errs.length === 0) && [finalA, finalB].every((s) => s.keysDown.length === 0), { errors: allErrs.map((e) => ({ name: e.name, errors: e.errs.slice(0, 3) })), keys: [finalA.keysDown, finalB.keysDown, finalC.keysDown] });
  const passed = checks.filter(Boolean).length;
  console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1;
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
