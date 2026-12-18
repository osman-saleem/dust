// Task 2 probe: stackable inventory items hold up to 1000 per slot.
// Run: SHOT=1 node dbg/task2_stack_limit.js   (expects http://localhost:8021 serving)
const path = require('path');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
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

  const r = {};
  r.defs = await page.evaluate(() => {
    const isl = window.__island;
    return { items: Object.fromEntries(Object.entries(isl.items).map(([id, d]) => [id, d.stack])), initial: isl.inventory.slots.map((s) => s ? { ...s } : null) };
  });

  // Exercise the same addItem path used by every reward and pickup.
  r.flow = await page.evaluate(() => {
    const isl = window.__island, inv = isl.inventory.slots;
    const saved = inv.map((s) => s ? { ...s } : null);
    const stacks = (id) => inv.filter((s) => s && s.id === id).map((s) => s.count);
    const out = {};
    for (const id of ['wood', 'stone', 'metal_ore', 'high_quality_metal_ore', 'sulfur_ore', 'arrow']) {
      inv.fill(null);
      const slotFull = isl.addItem(id, 1000);
      const one = inv.filter(Boolean).map((s) => ({ ...s }));
      const overflowSlot = isl.addItem(id, 1);
      const plusOne = stacks(id);
      inv.fill(null);
      const slotBig = isl.addItem(id, 2501);
      out[id] = { slotFull, one, overflowSlot, plusOne, slotBig, big: stacks(id), bigTotal: stacks(id).reduce((a, b) => a + b, 0), max: Math.max(...stacks(id)) };
    }
    inv.fill(null);
    isl.addItem('axe', 2);
    out.axe = stacks('axe');
    for (let i = 0; i < inv.length; i++) inv[i] = saved[i];
    isl.inventory.selectHotbar(0);
    return out;
  });

  // Later tasks fill upper slot0 with ladders and hotbar slot6 with doors. Free
  // that hotbar slot (move the door to an unused upper slot) so this stack-limit
  // check can still observe x1000 on both the hotbar and the upper inventory.
  r.freedHotbar = await page.evaluate(() => {
    const isl = window.__island, inv = isl.inventory.slots;
    inv[23] = inv[29]; inv[29] = null;
    isl.inventory.selectHotbar(5);
    return { hotbar29: inv[29], upper23: inv[23] && { ...inv[23] } };
  });

  // End-to-end: two real stone nodes now fit 1000 each in one stack per node.
  r.nodes = await page.evaluate(async () => {
    const isl = window.__island, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const out = [];
    for (const id of ['stone-0', 'stone-1']) {
      const n = isl.resourceNodes.find((q) => q.id === id);
      isl.warp(n.x + 2.2, n.z); await sleep(240);
      const e = isl.camera.position;
      const dx = n.x - e.x, dy = n.mesh.position.y - e.y, dz = n.z - e.z;
      isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
      await sleep(320);
      let guard = 0;
      while (n.alive && guard++ < 30) isl.pickaxeHit();
      await sleep(100);
      const stacks = isl.inventory.slots.map((s, i) => s && s.id === 'stone' ? { i, count: s.count } : null).filter(Boolean);
      out.push({ id, alive: n.alive, health: n.health, guard, stacks, total: stacks.reduce((a, s) => a + s.count, 0) });
    }
    return out;
  });

  // Visual proof: x1000 fits and renders on both hotbar and upper inventory slots.
  await page.mouse.click(640, 360);
  await sleep(350);
  await page.keyboard.press('Tab');
  await sleep(350);
  r.ui = await page.evaluate(() => {
    const isl = window.__island;
    const rows = [...document.querySelectorAll('#hotbar .slot, #inv-upper .slot')].map((el) => {
      const c = el.querySelector('.count');
      if (!c) return null;
      const b = c.getBoundingClientRect(), sb = el.getBoundingClientRect();
      return { parent: el.closest('#hotbar') ? 'hotbar' : 'upper', slot: el.getAttribute('data-slot'), text: c.textContent, right: +b.right.toFixed(1), left: +b.left.toFixed(1), top: +b.top.toFixed(1), bottom: +b.bottom.toFixed(1), slotLeft: +sb.left.toFixed(1), slotRight: +sb.right.toFixed(1), slotTop: +sb.top.toFixed(1), slotBottom: +sb.bottom.toFixed(1), fontSize: getComputedStyle(c).fontSize };
    }).filter((q) => q && q.text);
    return { open: isl.inventory.open, counts: rows };
  });
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task2_stack_1000.png') });

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  const D = r.defs.items;
  const stackables = ['wood', 'stone', 'metal_ore', 'high_quality_metal_ore', 'sulfur_ore', 'arrow'];
  const tools = ['axe', 'build_plan', 'bow', 'pickaxe'];
  const F = r.flow;
  const flowsOK = stackables.every((id) => {
    const f = F[id];
    return f.slotFull >= 0 && f.one.length === 1 && f.one[0].id === id && f.one[0].count === 1000 && f.plusOne.length === 2 && f.plusOne.every((c) => c <= 1000) && f.plusOne.reduce((a, b) => a + b, 0) === 1001 && f.slotBig >= 0 && f.big.length === 3 && f.big[0] === 1000 && f.big[1] === 1000 && f.big[2] === 501 && f.bigTotal === 2501 && f.max === 1000;
  });
  const counts = r.ui.counts;
  const thousand = counts.filter((c) => c.text === 'x1000');
  const checks = [
    ['all stackable item definitions use maximum stack 1000 (wood, stone, ores, arrows)', stackables.every((id) => D[id] === 1000)],
    ['tools and the building plan remain non-stackable at 1', tools.every((id) => D[id] === 1)],
    ['addItem fills an empty slot to exactly 1000 and spills the next unit into a second slot', stackables.every((id) => { const f = F[id]; return f.one.length === 1 && f.one[0].count === 1000 && f.plusOne.length === 2 && Math.min(...f.plusOne) === 1 && Math.max(...f.plusOne) === 1000; })],
    ['addItem(2501) produces stacks [1000, 1000, 501], never exceeding 1000', flowsOK],
    ['non-stackable tools still occupy one unit per slot when adding two', F.axe.length === 2 && F.axe.every((c) => c === 1)],
    ['real pickaxe breaking stone-0 yields one stone stack of exactly 1000', r.nodes[0].alive === false && r.nodes[0].health === 0 && r.nodes[0].stacks.length === 1 && r.nodes[0].stacks[0].count === 1000 && r.nodes[0].total === 1000],
    ['real pickaxe breaking stone-1 overflows into a second stack: two stacks of 1000, total 2000', r.nodes[1].alive === false && r.nodes[1].health === 0 && r.nodes[1].stacks.length === 2 && r.nodes[1].stacks.every((s) => s.count === 1000) && r.nodes[1].total === 2000],
    ['hotbar and inventory x1000 labels are rendered inside their slots', thousand.length === 2 && counts.every((c) => c.left >= c.slotLeft && c.right <= c.slotRight && c.top >= c.slotTop && c.bottom <= c.slotBottom) && thousand.some((c) => c.parent === 'hotbar') && thousand.some((c) => c.parent === 'upper')],
    ['no page errors', errs.length === 0],
  ];
  let failures = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failures++; }
  console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + ' (' + (checks.length - failures) + '/' + checks.length + ')');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
