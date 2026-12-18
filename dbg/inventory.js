// Verifies the inventory system: hotbar/grid layout, Tab toggle, drag-to-drop,
// ground pickup with E, and captures a screenshot of the open inventory.
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const OUT = 'C:\\Users\\Osman\\Documents\\deepseek-harness\\default-workspace\\qwen4-local\\test_qwen_proj\\dbg';

let failures = 0;
function check(name, cond) {
  console.log((cond ? 'PASS' : 'FAIL') + '  ' + name);
  if (!cond) failures++;
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__island && window.__island.inventory', { timeout: 30000 });
  await new Promise((r) => setTimeout(r, 300)); // let a few frames run

  // ---- Initial state ----
  let s = await page.evaluate(async () => {
    const isl = window.__island;
    const slots = document.querySelectorAll('.slot');
    // Decode the axe slot's background image and count visible pixels: catches
    // both a malformed url() value and a canvas drawn blank.
    const bg = getComputedStyle(document.querySelector('.slot[data-slot="24"]')).backgroundImage;
    const m = /^url\("?(data:image\/png[^"]*)"?\)$/.exec(bg);
    let iconPixels = -1;
    if (m) {
      const img = new Image();
      img.src = m[1];
      await img.decode();
      const cv = document.createElement('canvas');
      cv.width = img.naturalWidth; cv.height = img.naturalHeight;
      const ctx = cv.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
      iconPixels = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 0) iconPixels++;
    }
    return {
      slotCount: slots.length,
      upperDisplay: getComputedStyle(document.getElementById('inv-upper')).display,
      hotbarDisplay: getComputedStyle(document.getElementById('hotbar')).display,
      inv: isl.inventory.slots.map((x) => (x ? x.id : null)),
      selected: isl.inventory.selected,
      camChildren: isl.camera.children.length,
      vmVisible: isl.camera.children.length ? isl.camera.children[0].visible : false,
      bgValid: !!m,
      iconPixels,
    };
  });
  check('30 slots in DOM', s.slotCount === 30);
  check('inventory rows hidden at start', s.upperDisplay === 'none');
  check('hotbar visible at start', s.hotbarDisplay !== 'none');
  check('axe slot background is a valid data-url image', s.bgValid);
  check('axe icon has drawn pixels', s.iconPixels > 200);
  check('axe starts in hotbar slot 1 (index 24)', s.inv[24] === 'axe');
  check('all other slots empty (plan excepted)',
    s.inv.every((x, i) => i === 24 || i === 25 || x === null) && s.inv[25] === 'build_plan');
  check('selected hotbar is slot 1', s.selected === 0);
  check('viewmodel attached to camera and visible', s.camChildren === 1 && s.vmVisible);

  // Headless has no pointer lock; pretend we are locked so Tab/E work.
  await page.evaluate(() => window.__island.inventory.setLocked(true));

  // ---- Tab opens inventory ----
  await page.keyboard.press('Tab');
  s = await page.evaluate(() => ({
    open: window.__island.inventory.open,
    upperDisplay: getComputedStyle(document.getElementById('inv-upper')).display,
  }));
  check('Tab opens inventory', s.open === true);
  check('inventory rows appear above hotbar', s.upperDisplay === 'grid');
  await page.screenshot({ path: OUT + '\\inv_open.png' });

  // ---- Drag the axe out of the hotbar into the world ----
  const box = await page.evaluate(() => {
    const el = document.querySelector('.slot[data-slot="24"]');
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: window.innerWidth, h: window.innerHeight };
  });
  await page.mouse.move(box.x, box.y);
  await page.mouse.down();
  await page.mouse.move(box.w / 2, box.h / 2, { steps: 5 });
  await page.mouse.up();
  s = await page.evaluate(() => {
    const isl = window.__island;
    return {
      slot24: isl.inventory.slots[24],
      dropped: isl.inventory.dropped.length,
      droppedPos: isl.inventory.dropped.length ? [
        isl.inventory.dropped[0].mesh.position.x,
        isl.inventory.dropped[0].mesh.position.y,
        isl.inventory.dropped[0].mesh.position.z,
      ] : null,
    };
  });
  check('dragging out empties the slot', s.slot24 === null);
  check('dropped item exists in world', s.dropped === 1);
  check('dropped item sits on the ground', s.droppedPos !== null);

  // Close the inventory before attempting pickup (E and the pickup target
  // are ignored while the inventory panel is open).
  await page.keyboard.press('Tab');

  // The dropped item can still slide down the slope right after the drop;
  // wait for it to rest so the aim and the E press hit a stationary target.
  await page.waitForFunction(
    'window.__island.inventory.dropped[0] && window.__island.inventory.dropped[0].sleeping',
    { timeout: 10000 }
  );

  // ---- Walk up to it, look at it, press E ----
  s = await page.evaluate(() => {
    const isl = window.__island;
    const p = isl.inventory.dropped[0].mesh.position;
    isl.warp(p.x, p.z + 1.5); // stand 1.5 m south of the item
    return { x: p.x, z: p.z };
  });
  await new Promise((r) => setTimeout(r, 200)); // let collisions settle pos
  // Aim the view exactly at the item centre, as a player looking at it would.
  await page.evaluate(() => {
    const isl = window.__island;
    const it = isl.inventory.dropped[0];
    const pos = isl.player.pos;
    const dx = it.mesh.position.x - pos.x;
    const dz = it.mesh.position.z - pos.z;
    const dy = it.mesh.position.y - (pos.y + 1.7);
    isl.setYaw(Math.atan2(-dx, -dz));
    isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
  });
  await new Promise((r) => setTimeout(r, 200)); // let updatePickupUI run
  s = await page.evaluate(() => {
    const isl = window.__island;
    return {
      target: !!isl.inventory.target,
      targetId: isl.inventory.target ? isl.inventory.target.id : null,
      promptVisible: getComputedStyle(document.getElementById('pickup')).display !== 'none',
    };
  });
  check('dropped item is the pickup target when looked at', s.target && s.targetId === 'axe');
  check('pickup prompt is shown', s.promptVisible);

  await page.keyboard.press('KeyE');
  s = await page.evaluate(() => {
    const isl = window.__island;
    return {
      dropped: isl.inventory.dropped.length,
      hasAxe: isl.inventory.slots.some((x) => x && x.id === 'axe'),
      axeSlot: isl.inventory.slots.findIndex((x) => x && x.id === 'axe'),
    };
  });
  check('E picks the item up', s.dropped === 0);
  check('axe is back in the inventory', s.hasAxe);
  console.log('picked up into slot index ' + s.axeSlot);

  // ---- Inventory was closed before pickup; Tab toggles it back ----
  s = await page.evaluate(() => window.__island.inventory.open);
  check('inventory closed after pickup', s === false);
  await page.keyboard.press('Tab');
  s = await page.evaluate(() => ({
    open: window.__island.inventory.open,
    upperDisplay: getComputedStyle(document.getElementById('inv-upper')).display,
  }));
  check('Tab re-opens inventory', s.open === true && s.upperDisplay === 'grid');
  await page.keyboard.press('Tab');
  s = await page.evaluate(() => ({
    open: window.__island.inventory.open,
    upperDisplay: getComputedStyle(document.getElementById('inv-upper')).display,
  }));
  check('Tab closes inventory again', s.open === false && s.upperDisplay === 'none');

  check('no page errors', errors.length === 0);
  if (errors.length) console.log(errors.join('\n'));

  await browser.close();
  console.log(failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED');
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });