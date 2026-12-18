// Verifies Task 10: a thrown item can be picked up by looking directly at it.
// The pickup cone now measures the item offset from the eye (same origin as
// the view direction), so aiming the crosshair at the item always targets it,
// while a flat stare past the item's feet still misses.
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const OUT = 'C:\\Users\\Osman\\Documents\\deepseek-harness\\default-workspace\\qwen4-local\\test_qwen_proj\\dbg';

let failures = 0;
function check(name, cond) {
  console.log((cond ? 'PASS' : 'FAIL') + '  ' + name);
  if (!cond) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__island && window.__island.inventory', { timeout: 30000 });
  await sleep(300);
  await page.evaluate(() => window.__island.inventory.setLocked(true));

  // ---- A. throw a stack and let it settle -------------------------------
  let s = await page.evaluate(async () => {
    const isl = window.__island;
    isl.inventory.slots[2] = { id: 'wood', count: 3 };
    isl.setYaw(0);
    isl.setPitch(0);
    isl.inventory.throwItem(2);
    return isl.inventory.slots[2];
  });
  check('throw empties the source slot', s === null);
  await sleep(1600); // arc + bounce + settle
  s = await page.evaluate(() => {
    const isl = window.__island;
    return { dropped: isl.inventory.dropped.length, sleeping: isl.inventory.dropped[0] ? isl.inventory.dropped[0].sleeping : false };
  });
  check('item lands and rests on the ground', s.dropped === 1 && s.sleeping);

  // ---- B. stand close and look straight at it ----------------------------
  await page.evaluate(() => {
    const isl = window.__island;
    const p = isl.inventory.dropped[0].mesh.position;
    isl.warp(p.x, p.z + 1.6);
  });
  await sleep(250); // collisions settle pos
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
  await sleep(200);
  s = await page.evaluate(() => ({
    target: window.__island.inventory.target ? window.__island.inventory.target.id : null,
    prompt: getComputedStyle(document.getElementById('pickup')).display,
    text: document.getElementById('pickup').textContent,
  }));
  check('looking directly at the item targets it', s.target === 'wood');
  check('pickup prompt shows the item name', s.prompt !== 'none' && /Wood/.test(s.text));
  await sleep(300);
  await page.screenshot({ path: OUT + '\\task10_pickup.png' });

  await page.keyboard.press('KeyE');
  s = await page.evaluate(() => {
    const isl = window.__island;
    const wood = isl.inventory.slots.filter((x) => x && x.id === 'wood');
    return { dropped: isl.inventory.dropped.length, count: wood.length ? wood[0].count : 0 };
  });
  check('E picks the stack up intact', s.dropped === 0 && s.count === 3);

  // ---- C. a flat stare past the item's feet must not grab it -------------
  // The island slopes, so the item can sit above the player's feet: the close
  // stance (1.2 m) keeps the horizon stare well outside the 0.85 dot cone on
  // any slope, while still inside pickup range so only the aim excludes it.
  await page.evaluate(() => {
    const isl = window.__island;
    isl.inventory.slots[3] = { id: 'wood', count: 2 };
    isl.setYaw(0);
    isl.setPitch(0);
    isl.inventory.throwItem(3);
  });
  await sleep(1600);
  await page.evaluate(() => {
    const isl = window.__island;
    const p = isl.inventory.dropped[0].mesh.position;
    isl.warp(p.x, p.z + 1.2);
    isl.setYaw(0);
    isl.setPitch(0); // stare at the horizon, not at the item
  });
  await sleep(250);
  s = await page.evaluate(() => ({
    target: window.__island.inventory.target ? window.__island.inventory.target.id : null,
    prompt: getComputedStyle(document.getElementById('pickup')).display,
  }));
  check('flat stare at a nearby item does not target it', s.target === null && s.prompt === 'none');

  // D. from a diagonal stance, aiming at the item still targets it
  await page.evaluate(() => {
    const isl = window.__island;
    const it = isl.inventory.dropped[0];
    const p = it.mesh.position;
    isl.warp(p.x + 1.4, p.z + 1.4);
  });
  await sleep(250);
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
  await sleep(200);
  s = await page.evaluate(() => ({
    target: window.__island.inventory.target ? window.__island.inventory.target.id : null,
  }));
  check('aiming from a diagonal stance still targets', s.target === 'wood');

  check('no page errors', errors.length === 0);
  if (errors.length) console.log(errors.join('\n'));
  console.log(failures === 0 ? '\nALL PASS' : '\nFAILURES: ' + failures);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})();