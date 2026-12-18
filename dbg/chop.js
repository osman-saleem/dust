// Verifies the tree-chopping system: 20 axe swings fell a tree, every hit
// leaves a cut-mark decal on the trunk and deposits one wood into the
// inventory, the tree tips away from the chopper and vanishes, and its
// collider + billboard sprite are removed.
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
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__island && window.__island.trees', { timeout: 30000 });
  await sleep(300);

  // Headless has no pointer lock; pretend we are locked so swings register.
  await page.evaluate(() => window.__island.inventory.setLocked(true));

  // ---- Pick the target: an isolated alive tree, stand 3 m east of it ----
  const target = await page.evaluate(() => {
    const isl = window.__island;
    const t = isl.trees.find((x) =>
      x.state === 'alive' &&
      !isl.trees.some((y) => y !== x && Math.hypot(y.base.x - x.base.x, y.base.z - x.base.z) < 10)
    );
    if (!t) return null;
    isl.warp(t.base.x + 3, t.base.z);
    isl.setYaw(Math.PI / 2); // face -X, toward the tree
    isl.setPitch(-0.1);
    return { index: t.index, health: t.health, scale: t.scale, CHOP_HITS: isl.CHOP_HITS };
  });
  check('found an isolated alive tree', !!target);
  check('tree starts at full health', target && target.health === target.CHOP_HITS);
  if (!target) { await browser.close(); process.exit(1); }

  // Let the camera settle, then re-aim precisely at the visible trunk.
  await sleep(250);
  await page.evaluate((idx) => {
    const isl = window.__island;
    const t = isl.trees[idx];
    const eye = isl.camera.position;
    const aim = { x: t.base.x, y: t.base.y + 1.0 + 0.3 * t.scale, z: t.base.z };
    const dx = aim.x - eye.x, dy = aim.y - eye.y, dz = aim.z - eye.z;
    isl.setYaw(Math.atan2(-dx, -dz));
    isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
  }, target.index);
  await sleep(150);

  const vm = await page.evaluate(() => window.__island.vm);
  check('axe viewmodel is equipped', vm === 'axe');

  // A swing that lands while another is still active is ignored by the game,
  // so always wait for the previous swing to finish before starting the next.
  async function doSwing(expectHealth) {
    await page.waitForFunction(() => !window.__island.swinging, { timeout: 6000, polling: 50 });
    await page.evaluate(() => window.__island.swing());
    await page.waitForFunction(
      ([idx, h]) => window.__island.trees[idx].health <= h,
      { timeout: 8000, polling: 50 }, [target.index, expectHealth]
    ).catch(() => {});
  }

  // ---- One swing: chip health, place a decal, gain one wood ----
  await doSwing(target.CHOP_HITS - 1);
  let s = await page.evaluate((idx) => {
    const isl = window.__island;
    const t = isl.trees[idx];
    const wood = isl.inventory.slots.filter((x) => x && x.id === 'wood');
    return {
      health: t.health,
      decals: t.decals.length,
      decalInScene: t.decals.every((d) => d.mesh.parent === isl.scene),
      woodSlots: wood.length,
      woodCount: wood.length ? wood[0].count : 0,
      woodSlot: wood.length ? isl.inventory.slots.indexOf(wood[0]) : -1,
    };
  }, target.index);
  check('first swing chips 1 health', s.health === target.CHOP_HITS - 1);
  check('a cut-mark decal was placed on the trunk', s.decals === 1);
  check('decal mesh is in the scene', s.decalInScene);
  check('one wood entered the inventory', s.woodSlots === 1 && s.woodCount === 1);
  check('wood lands in a hotbar slot', s.woodSlot >= 24);
  await page.screenshot({ path: OUT + '\\chop_hit.png' });

  // ---- The remaining 19 swings ----
  for (let i = 1; i < target.CHOP_HITS; i++) {
    await doSwing(target.CHOP_HITS - 1 - i);
  }

  // ---- Tree is felled ----
  s = await page.evaluate((idx) => {
    const isl = window.__island;
    const t = isl.trees[idx];
    const wood = isl.inventory.slots.filter((x) => x && x.id === 'wood');
    const bb = isl.treeBillboards.instanceMatrix.array;
    return {
      state: t.state,
      health: t.health,
      colR: t.col.r,
      decals: t.decals.length,
      woodCount: wood.length ? wood[0].count : 0,
      bbScaledZero: Math.abs(bb[idx * 16]) < 1e-9 && Math.abs(bb[idx * 16 + 14]) < 1e-9,
    };
  }, target.index);
  check('20 swings felled the tree', s.state === 'falling' && s.health === 0);
  check('tree collider removed (walk-through)', s.colR === 0);
  check('billboard sprite hidden', s.bbScaledZero);
  check('wood stack totals 20', s.woodCount === 20);

  // ---- Mid-fall screenshot ----
  await sleep(1300);
  await page.screenshot({ path: OUT + '\\chop_falling.png' });

  // ---- Tree tips over, lies, then disappears ----
  await page.waitForFunction(
    (idx) => window.__island.trees[idx].state === 'gone',
    { timeout: 12000, polling: 150 }, target.index
  ).catch(() => {});
  s = await page.evaluate((idx) => {
    const isl = window.__island;
    const t = isl.trees[idx];
    const ims = [];
    isl.scene.traverse((o) => { if (o.isInstancedMesh) ims.push(o); });
    const treeMats = ims.filter((m) => m.count === isl.treeCount);
    // A collapsed instance scales to zero on all three axes (the matrix's
    // fourth column stays [0,0,0,1], which is legitimate).
    const allZeroed = treeMats.every((m) => {
      const el = m.instanceMatrix.array;
      const o = idx * 16;
      return Math.abs(el[o]) < 1e-9 && Math.abs(el[o + 5]) < 1e-9 && Math.abs(el[o + 10]) < 1e-9;
    });
    return { state: t.state, decals: t.decals.length, treeMats: treeMats.length, allZeroed };
  }, target.index);
  check('tree eventually disappears', s.state === 'gone');
  check('cut-mark decal meshes cleaned up', s.decals === 0);
  check('trunk/canopy/billboard instances zeroed', s.allZeroed && s.treeMats >= 2);
  await page.screenshot({ path: OUT + '\\chop_gone.png' });

  // ---- A second tree is still fully functional ----
  s = await page.evaluate(() => {
    const isl = window.__island;
    const t = isl.trees.find((x) => x.state === 'alive');
    return t ? { health: t.health, decals: t.decals.length } : null;
  });
  check('other trees untouched', !!s && s.health === target.CHOP_HITS && s.decals === 0);

  check('no page errors', errors.length === 0);
  if (errors.length) console.log(errors.join('\n'));

  await browser.close();
  console.log(failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED');
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });