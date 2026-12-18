// Task 1 probe: event/reward announcements are gone from the live game.
// Run: SHOT=1 node dbg/task1_remove_toasts.js   (expects http://localhost:8021 serving)
const path = require('path');
const fs = require('fs');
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
  const snap = () => page.evaluate(() => {
    const visible = (el) => {
      if (!el) return false;
      const cs = getComputedStyle(el), b = el.getBoundingClientRect();
      return cs.display !== 'none' && cs.visibility !== 'hidden' && +cs.opacity !== 0 && b.width > 0 && b.height > 0;
    };
    const candidates = [...document.querySelectorAll('body *')].filter((el) => !['SCRIPT', 'STYLE'].includes(el.tagName) && visible(el) && el.children.length === 0 && el.textContent.trim());
    return {
      toastEl: !!document.getElementById('toast'),
      toastRule: [...document.styleSheets].some((s) => { try { return [...s.cssRules].some((x) => /#toast\b/.test(x.cssText)); } catch (e) { return false; } }),
      text: document.body.innerText,
      toastLike: candidates.filter((el) => /Tree felled|broken!|Wood \+|Log destroyed|Arrow fired|Arrow stuck|Bow drawn|Placed |Removed |Cannot place|No arrows|Inventory full|Building limit/.test(el.textContent)).map((el) => el.id + ':' + el.textContent.trim()),
      visibleIds: candidates.map((el) => el.id || el.className || el.tagName).slice(0, 40),
    };
  });
  r.initial = await snap();
  await page.mouse.click(640, 360); // real click: lock pointer and dismiss the start overlay
  await sleep(400);

  // Real axe contact with a nearby trunk: wood is credited, no "Wood +" text.
  r.tree = await page.evaluate(async () => {
    const isl = window.__island, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const t = isl.trees.find((q) => q.state === 'alive' && q.health > 0);
    window.__tree = t;
    let dx = isl.cabin.x - 24 - t.base.x, dz = isl.cabin.z - 24 - t.base.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const D = 0.3 * t.scale + 1.2;
    isl.warp(t.base.x + dx * D, t.base.z + dz * D); await sleep(240);
    const e = isl.camera.position;
    isl.setYaw(Math.atan2(-(t.base.x - e.x), -(t.base.z - e.z))); isl.setPitch(0);
    await sleep(320);
    const sumWood = () => isl.inventory.slots.reduce((a, s) => a + (s && s.id === 'wood' ? s.count : 0), 0);
    const wood0 = sumWood(), hp0 = t.health;
    isl.chopHit();
    await sleep(60);
    return { index: isl.trees.indexOf(t), wood0, wood1: sumWood(), hp0, hp1: t.health, state: t.state };
  });
  r.afterWoodHit = await snap();
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task1_no_event_text.png') });

  // Fell that tree with real axe contacts; "Tree felled!" must not appear.
  r.fell = await page.evaluate(async () => {
    const isl = window.__island, t = window.__tree, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    let guard = 0;
    while (t.health > 0 && guard++ < 40) isl.chopHit();
    await sleep(140);
    return { hp: t.health, state: t.state, guard, wood: isl.inventory.slots.reduce((a, s) => a + (s && s.id === 'wood' ? s.count : 0), 0) };
  });
  r.afterFell = await snap();

  // Break a resource node with real pickaxe contacts; no reward or "broken!" text.
  r.node = await page.evaluate(async () => {
    const isl = window.__island, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const n = isl.resourceNodes.find((q) => q.id === 'stone-0');
    window.__node = n;
    isl.warp(n.x + 2.2, n.z); await sleep(240);
    const e = isl.camera.position;
    const dx = n.x - e.x, dy = n.mesh.position.y - e.y, dz = n.z - e.z;
    isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
    await sleep(320);
    const sumStone = () => isl.inventory.slots.reduce((a, s) => a + (s && s.id === 'stone' ? s.count : 0), 0);
    const stone0 = sumStone(), hp0 = n.health;
    isl.pickaxeHit();
    const oneHitStone = sumStone(), oneHitHp = n.health;
    let guard = 0;
    while (n.alive && guard++ < 30) isl.pickaxeHit();
    await sleep(140);
    return { hp0, oneHitHp, oneHitStone, hp: n.health, alive: n.alive, stone: sumStone(), guard, inScene: isl.scene.children.includes(n.mesh) };
  });
  r.afterNodeBreak = await snap();
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task1_node_broken_no_text.png') });

  // Source-level guarantee: the announcement plumbing no longer exists.
  r.source = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  r.html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const sourceHits = r.source.match(/\b(showToast|toastEl|toastTimer)\b/g) || [];
  console.log(JSON.stringify({ initial: r.initial, tree: r.tree, afterWoodHit: r.afterWoodHit, fell: r.fell, afterFell: r.afterFell, node: r.node, afterNodeBreak: r.afterNodeBreak, sourceHits: sourceHits.length, htmlToast: /id=["']toast["']|#toast\b/.test(r.html) }, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  const noAnnounce = (s) => s.toastLike.length === 0 && !/Tree felled|broken!|Wood \+|Log destroyed|Arrow fired|Arrow stuck|Bow drawn|Placed |Removed |Cannot place|No arrows|Inventory full|Building limit/.test(s.text);
  const checks = [
    ['DOM has no toast/announcement element and no #toast style rule at boot', !r.initial.toastEl && !r.initial.toastRule],
    ['source has no showToast/toastEl/toastTimer plumbing left', sourceHits.length === 0 && !/id=["']toast["']|#toast\b/.test(r.html)],
    ['real axe contact credits wood and damages the trunk', r.tree.hp1 === r.tree.hp0 - 1 && r.tree.wood1 === r.tree.wood0 + 50],
    ['no "Wood +" or other reward text appears after the axe hit', noAnnounce(r.afterWoodHit) && !/Wood \+/.test(r.afterWoodHit.text)],
    ['real axe contacts finish felling the tree', r.fell.hp === 0 && r.fell.state === 'falling' && r.fell.wood === 1000],
    ['no "Tree felled" or other announcement appears when the tree falls', noAnnounce(r.afterFell) && !/felled/i.test(r.afterFell.text)],
    ['real pickaxe contacts credit stone immediately and break the node', r.node.hp0 === 14 && r.node.oneHitHp === 13 && r.node.oneHitStone === 71 && r.node.hp === 0 && r.node.alive === false && r.node.stone === 1000 && r.node.inScene === false],
    ['no reward or "broken!" announcement appears when the node breaks', noAnnounce(r.afterNodeBreak) && !/broken|Stone \+/i.test(r.afterNodeBreak.text)],
    ['no page errors', errs.length === 0],
  ];
  let failures = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failures++; }
  console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + ' (' + (checks.length - failures) + '/' + checks.length + ')');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
