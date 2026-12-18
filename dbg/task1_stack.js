// Task 1 probe: a thrown stack must come back with its full count.
// Run: node dbg/task1_stack.js   (expects http://localhost:8021 already serving)
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 900, height: 620 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.terrain', { timeout: 60000 });

  const r = await page.evaluate(async () => {
    const isl = window.__island;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const inv = isl.inventory;
    const res = {};

    const woodTotal = () =>
      inv.slots.reduce((s, it) => s + (it && it.id === 'wood' ? it.count : 0), 0);

    inv.setLocked(true);
    res.woodBefore = woodTotal();

    // Drop a full stack of wood on the ground.
    const s = inv.slots.findIndex((x) => x === null);
    if (s < 0) return { fatal: 'no free slot' };
    inv.slots[s] = { id: 'wood', count: 50 };
    inv.throwItem(s);
    await sleep(60);
    res.slotEmptied = inv.slots[s] === null;
    const it = inv.dropped[inv.dropped.length - 1];
    res.droppedCount = it ? it.count : null;

    // Wait for the throw to land and sleep.
    for (let i = 0; i < 60 && !it.sleeping; i++) await sleep(100);
    res.slept = !!(it && it.sleeping);

    // Stand ~1.4 m from the item on terrain of similar height, look straight
    // at it. (A blind warp can land the player on a slope whose height
    // difference pushes the item out of PICKUP_DIST.)
    const p = it.mesh.position;
    let spot = null;
    for (const tol of [0.5, 1.0]) {
      for (let k = 0; k < 32; k++) {
        const a = (k * Math.PI) / 16;
        const cx = p.x + Math.cos(a) * 1.4, cz = p.z + Math.sin(a) * 1.4;
        if (Math.abs(isl.groundAt(cx, cz) - p.y) < tol) { spot = { x: cx, z: cz }; break; }
      }
      if (spot) break;
    }
    if (!spot) spot = { x: p.x + 1.4, z: p.z };
    isl.warp(spot.x, spot.z);
    res.standDist = +Math.hypot(isl.player.pos.x - p.x, isl.player.pos.z - p.z,
      isl.player.pos.y - p.y).toFixed(2);
    // Aim at the item centre from the eye, as task 10's cone requires; a
    // level stare past the item's feet no longer targets it.
    const pos = isl.player.pos;
    const dx = p.x - pos.x;
    const dz = p.z - pos.z;
    const dy = p.y - (pos.y + 1.7);
    isl.setYaw(Math.atan2(-dx, -dz));
    isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
    for (let i = 0; i < 30 && isl.inventory.target === null; i++) await sleep(100);
    res.targetSet = isl.inventory.target === it;
    res.prompt = document.getElementById('pickup').innerHTML;

    // Pick the stack up and check the whole count came back.
    inv.tryPickup();
    await sleep(60);
    res.woodAfter = woodTotal();
    res.droppedEmpty = inv.dropped.length === 0;
    return res;
  });

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));

  const checks = [
    ['throw empties the source slot', r.slotEmptied === true],
    ['dropped record keeps the stack count (50)', r.droppedCount === 50],
    ['thrown stack lands and sleeps', r.slept === true],
    ['aiming at the item sets the pickup target', r.targetSet === true],
    ['pickup prompt shows the stack count', /×50|x50/.test(r.prompt || '')],
    ['picking up returns all 50 wood', r.woodAfter === 50 && r.droppedEmpty === true],
    ['no page errors', errs.length === 0],
  ];
  let pass = true;
  for (const [name, ok] of checks) {
    console.log((ok ? 'PASS' : 'FAIL') + '  ' + name);
    if (!ok) pass = false;
  }
  console.log(pass ? 'ALL PASS' : 'FAIL');
  await browser.close();
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });