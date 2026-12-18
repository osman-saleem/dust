// Task 24 regression probe: an arrow hit must be registered by the Dust server,
// not by a shooter's collision ray or a trusted `player:hit` report.
// Alice fires one real arrow away from Bob, then deliberately sends the legacy
// `player:hit` op with that live arrow's uid, claiming an 80-damage headshot on
// Bob. Before server authority that report wounded Bob; now the room ignores the
// report and only its own swept player-volume test can produce damage.
// Run: node dbg/task24_server_arrow_authority.js  (expects http://localhost:8021)
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const room = 'arrowauthority_' + Date.now();
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1800) : ''));
  };
  const errors = [];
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
    errors.push(errs);
    return { page, errs, name };
  }
  const ev = (p, fn, ...args) => p.page.evaluate(fn, ...args);
  const front = async (p, ms = 300) => {
    await p.page.bringToFront();
    await p.page.waitForFunction(() => document.visibilityState === 'visible', { timeout: 1800 }).catch(() => {});
    await sleep(ms);
  };
  const state = (p) => ev(p, () => {
    const isl = window.__island, m = isl.multiplayer, b = isl.bloodStats;
    return {
      id: m.id, online: m.online, started: isl.started, locked: document.pointerLockElement === isl.renderer.domElement,
      health: isl.vitals.health, alive: isl.vitals.alive, vitals: isl.vitals,
      remotes: m.remotePlayers.map((r) => ({ id: r.id, name: r.name, health: r.health, alive: r.alive })),
      stats: { ...isl.arrowHitStats }, blood: { events: b.events, total: b.totalSpawned },
      bow: { ...isl.bow }, flying: isl.arrowProjectiles.map((a) => ({ uid: a.netUid, tip: a.tip.toArray() })),
      drops: isl.inventory.dropped.filter((d) => d.arrow).map((d) => ({ uid: d.netUid, stuckTo: d.stuckTo || null, playerHit: !!d.playerHit })),
      clientHitTester: typeof m.hitTestArrow, keys: Object.keys(isl.keys).filter((k) => isl.keys[k]),
    };
  });
  const ensureControl = async (p) => {
    await front(p);
    let s = await state(p);
    if (!s.locked) { await p.page.mouse.click(640, 360); await sleep(750); }
    return state(p);
  };
  const place = (p, x, z, yaw, pitch) => ev(p, ({ x, z, yaw, pitch }) => {
    const isl = window.__island;
    isl.warp(x, z); isl.setYaw(yaw); isl.setPitch(pitch); isl.tick(0.001); isl.multiplayer.syncNow();
    return isl.player.pos.toArray();
  }, { x, z, yaw, pitch });

  const A = await mk('Alice'), B = await mk('Bob');
  const a0 = await ensureControl(A), b0 = await ensureControl(B);
  check('Alice and Bob start real gameplay in the same shared room with the client hit tester removed from the runtime',
    a0.online && b0.online && a0.started && b0.started && a0.locked && b0.locked && a0.id !== b0.id && a0.clientHitTester === 'undefined',
    { a: { id: a0.id, started: a0.started, locked: a0.locked, hitTester: a0.clientHitTester }, b: { id: b0.id, started: b0.started, locked: b0.locked } });

  // Bob is six metres east of Alice. Alice deliberately faces west and upward,
  // away from Bob, so the only way Bob could be wounded is the forged report.
  await place(B, 139, 73, Math.PI / 2, 0);
  await front(A, 300);
  await place(A, 133, 73, Math.PI / 2, 0.35);
  await sleep(500);
  await ensureControl(A);
  await A.page.keyboard.press('Digit3');
  await sleep(700);
  await A.page.mouse.down({ button: 'right' });
  const drawn = await A.page.waitForFunction(() => {
    const b = window.__island.bow; return b.ready && b.rmbHeld && b.chambered === 1;
  }, { timeout: 6000 }).then(() => true).catch(() => false);
  await A.page.mouse.down({ button: 'left' });
  await sleep(18);
  await A.page.mouse.up({ button: 'left' });
  const live = await A.page.waitForFunction(() => {
    const a = window.__island.arrowProjectiles[0];
    return a && a.netUid ? { uid: a.netUid, tip: a.tip.toArray(), vel: a.vel.toArray() } : false;
  }, { timeout: 2500 }).then((h) => h.jsonValue()).catch(() => null);
  await A.page.mouse.up({ button: 'right' });
  check('Alice really fires one arrow away from Bob and it has a live server uid to attempt to forge with',
    drawn && !!live && live.tip[0] < 133 && live.vel[0] < -100,
    { drawn, live, bobStationary: (await state(B)).remotes.find((r) => r.name === 'Bob') });

  // A live arrow owned by Alice, an alive target, a valid zone and plausible
  // point/direction: exactly what the pre-fix server trusted from a shooter.
  const forged = await ev(A, ({ uid, target }) => {
    const isl = window.__island, m = isl.multiplayer;
    const bob = m.remotePlayers.find((r) => r.id === target);
    const point = [bob.x - 0.3, bob.y + 1.72, bob.z];
    return {
      sent: m.client.op('player:hit', { target, zone: 'headshot', uid, point, dir: [1, 0, 0] }),
      point,
    };
  }, { uid: live && live.uid, target: b0.id });
  await sleep(850);
  const a1 = await state(A), b1 = await state(B);
  check('forged player:hit claiming a live arrow headshot is ignored: Bob stays at 100 health and alive on both clients',
    forged.sent === true && b1.health === 100 && b1.alive === true && a1.remotes.find((r) => r.name === 'Bob').health === 100 && b1.remotes.find((r) => r.name === 'Alice').health === 100,
    { forged, aliceSees: a1.remotes, bob: { health: b1.health, alive: b1.alive, lastDamage: b1.vitals.lastDamage } });
  check('the rejected report invents no hit statistics, no blood, no embedded arrow and no health damage',
    a1.stats.hits === 0 && a1.stats.confirmedHits === 0 && a1.stats.lastTarget === null && b1.blood.events === 0 && a1.blood.events === 0 &&
    a1.drops.every((d) => !d.stuckTo && !d.playerHit) && b1.drops.every((d) => !d.stuckTo && !d.playerHit) && b1.vitals.lastDamage === null,
    { stats: a1.stats, aliceBlood: a1.blood, bobBlood: b1.blood, aliceDrops: a1.drops, bobDrops: b1.drops, bobLastDamage: b1.vitals.lastDamage });

  // A second, non-owner client cannot drive the live arrow into Bob either.
  const other = await mk('Cara');
  const c0 = await state(other);
  const spoof = await ev(other, ({ uid, target }) => window.__island.multiplayer.client.op('player:hit', {
    target, zone: 'headshot', uid, point: [138.7, 119.4, 73], dir: [1, 0, 0],
  }), { uid: live && live.uid, target: b0.id });
  await sleep(350);
  const a2 = await state(A), b2 = await state(B);
  check('a third client also cannot spend Alice\'s live arrow against Bob; nobody takes damage or records a hit',
    c0.online && spoof === true && a2.health === 100 && b2.health === 100 && b2.blood.events === 0 && a2.stats.hits === 0 && a2.stats.confirmedHits === 0,
    { spoof, bob: { health: b2.health, blood: b2.blood }, aliceStats: a2.stats });
  check('no console or page errors and no movement keys remain latched',
    errors.every((e) => e.length === 0) && [a2, b2, await state(other)].every((s) => s.keys.length === 0),
    { errors });

  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
