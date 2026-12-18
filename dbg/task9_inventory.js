// Verifies Task 9: inventory + hotbar match the reference screenshot's design
// language — bare warm-grey slots floating on the scene (no container panel),
// white "xN" stack counts bottom-right, key numbers top-left, blue fill on the
// selected slot, and a bold white INVENTORY header over the opened grid.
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

  // Seed stacks so counts render, then repaint through a real selection.
  await page.evaluate(() => {
    const isl = window.__island;
    isl.inventory.slots[0] = { id: 'wood', count: 12 };
    isl.inventory.slots[26] = { id: 'wood', count: 9 };
    isl.inventory.selectHotbar(0);
    isl.inventory.setLocked(true);
  });
  await sleep(120);

  // ---- A. no container panel behind the rows ---------------------------
  let s = await page.evaluate(() => {
    const hb = getComputedStyle(document.getElementById('hotbar'));
    return {
      hotbarBg: hb.backgroundColor,
      hotbarBorder: hb.borderTopWidth,
      hotbarShadow: hb.boxShadow,
      slotBg: getComputedStyle(document.querySelector('.slot')).backgroundColor,
      slotRadius: getComputedStyle(document.querySelector('.slot')).borderRadius,
      selBg: getComputedStyle(document.querySelector('.slot.sel')).backgroundColor,
      selBorder: getComputedStyle(document.querySelector('.slot.sel')).borderTopColor,
      numText: document.querySelector('.slot[data-slot="24"] .num').textContent,
      numOfFirstSlot: document.querySelector('.slot[data-slot="24"] .num').getBoundingClientRect().left,
      slot24Rect: document.querySelector('.slot[data-slot="24"]').getBoundingClientRect().toJSON(),
    };
  });
  check('hotbar has no container panel', s.hotbarBg === 'rgba(0, 0, 0, 0)' && s.hotbarBorder === '0px' && s.hotbarShadow === 'none');
  check('slots are warm-grey squares', /rgba\(62, 58, 52/.test(s.slotBg) && s.slotRadius === '3px');
  check('selected slot is the reference blue', /rgba\(39, 100, 146/.test(s.selBg) && /rgb\(91, 147, 189\)/.test(s.selBorder));
  check('hotbar key number shows on slot 1', s.numText === '1');

  // ---- B. counts: white, bold, bottom-right -----------------------------
  s = await page.evaluate(() => {
    const el = document.querySelector('.slot[data-slot="26"] .count');
    const cs = getComputedStyle(el);
    const cr = el.getBoundingClientRect();
    const sr = el.parentElement.getBoundingClientRect();
    const axeCount = document.querySelector('.slot[data-slot="24"] .count').textContent;
    return {
      text: el.textContent,
      color: cs.color,
      weight: cs.fontWeight,
      pos: cs.position,
      bottomRight: cr.left > sr.left + sr.width / 2 && cr.top > sr.top + sr.height / 2,
      axeCount,
    };
  });
  check('stack count renders as xN', s.text === 'x9');
  check('count is white and bold', s.color === 'rgb(255, 255, 255)' && s.weight === '700');
  check('count sits bottom-right of the slot', s.pos === 'absolute' && s.bottomRight);
  check('single-count slots show no count', s.axeCount === '');

  // ---- C. key numbers live top-left, clear of counts --------------------
  s = await page.evaluate(() => {
    const n = document.querySelector('.slot[data-slot="24"] .num').getBoundingClientRect();
    const sr = document.querySelector('.slot[data-slot="24"]').getBoundingClientRect();
    return n.left - sr.left < sr.width / 2 && n.top - sr.top < sr.height / 2;
  });
  check('key number sits top-left of the slot', s);

  // ---- D. inventory open: header + grid, styled like the reference ------
  await page.keyboard.press('Tab');
  await sleep(150);
  s = await page.evaluate(() => {
    const t = document.getElementById('inv-title');
    const ts = getComputedStyle(t);
    const upper = getComputedStyle(document.getElementById('inv-upper'));
    return {
      open: window.__island.inventory.open,
      title: t.textContent,
      titleDisplay: ts.display,
      titleWeight: ts.fontWeight,
      upperDisplay: upper.display,
      upperBg: upper.backgroundColor,
    };
  });
  check('Tab opens inventory with header shown', s.open && s.title === 'INVENTORY' && s.titleDisplay === 'block' && s.titleWeight === '700');
  check('inventory grid opens above the hotbar, panel-free', s.upperDisplay === 'grid' && s.upperBg === 'rgba(0, 0, 0, 0)');
  await sleep(1200);
  await page.screenshot({ path: OUT + '\\task9_inventory.png' });

  // ---- E. close hides header again --------------------------------------
  await page.keyboard.press('Tab');
  await sleep(120);
  s = await page.evaluate(() => ({
    titleDisplay: getComputedStyle(document.getElementById('inv-title')).display,
    upperDisplay: getComputedStyle(document.getElementById('inv-upper')).display,
  }));
  check('closing hides header and grid', s.titleDisplay === 'none' && s.upperDisplay === 'none');

  check('no page errors', errors.length === 0);
  if (errors.length) console.log(errors.join('\n'));
  console.log(failures === 0 ? '\nALL PASS' : '\nFAILURES: ' + failures);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})();