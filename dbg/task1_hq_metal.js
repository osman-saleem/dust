// Task 1 probe: rare high-quality metal node (same geometry, shiny metal,
// 14 hits, 400 metal ore + 20 high-quality metal ore).
// Run: SHOT=1 node dbg/task1_hq_metal.js   (expects http://localhost:8021)
const path = require('path');
const puppeteer = require('./virtual_input');
const { grantLegacyKit } = require('./probe_kit');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = (process.env.BASE_URL || 'http://localhost:8021') + '/index.html?room=task1hq_' + Date.now();
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.resourceNodes', { timeout: 60000 });
  await new Promise((r) => setTimeout(r, 300));
  // Base-game handoff: a fresh join is Rock+Torch only. Restore the historical
  // 20-stack starter kit as an explicit probe fixture (pickaxe on hotbar 4).
  await grantLegacyKit(page);
  const d = await page.evaluate(() => {
    const isl = window.__island;
    const hq = isl.resourceNodes.filter((n) => n.rewards.high_quality_metal_ore === 20 && n.rewards.metal_ore === 400);
    const types = {};
    for (const n of isl.resourceNodes) types[n.type] = (types[n.type] || 0) + 1;
    return {
      total: isl.resourceNodes.length, types, hq: hq.map((n) => ({ id: n.id, type: n.type, x: n.x, z: n.z, health: n.health, maxHealth: n.maxHealth, hits: n.hitsTaken, alive: n.alive })),
      typeInfo: Object.fromEntries(Object.entries(isl.resourceTypes).map(([k, v]) => [k, { label: v.label, rewards: v.rewards, rare: !!v.rare, mat: nmat(kscene(k)) }])),
    };
    function kscene(k) { return isl.scene.children.find((o) => o.name && o.name.startsWith('resource_' + k + '_')); }
    function nmat(m) { return m ? { type: m.material.type, metalness: m.material.metalness, roughness: m.material.roughness, clearcoat: m.material.clearcoat, map: !!m.material.map } : null; }
  });
  console.log(JSON.stringify(d, null, 1));
  const checks = [];
  const check = (name, ok, detail) => { checks.push({ name, ok: !!ok, detail }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail) : '')); };
  check('island-wide ore field has hundreds of nodes', d.total >= 200, d.total);
  check('three common kinds are balanced and plentiful', d.types.stone >= 60 && d.types.metal >= 60 && d.types.sulfur >= 60 && Math.max(d.types.stone, d.types.metal, d.types.sulfur) - Math.min(d.types.stone, d.types.metal, d.types.sulfur) <= 8, d.types);
  check('high-quality nodes are live, present across the island and rare', d.hq.length >= 8 && d.hq.length <= Math.ceil(d.total / 10) && d.hq.every((n) => n.alive && n.type.toLowerCase().includes('high')) && new Set(d.hq.map((n) => (n.x >= 0 ? '+' : '-') + (n.z >= 0 ? '+' : '-'))).size === 4, d.hq);
  check('rarity roughly one in 20 (5%)', Math.abs(d.hq.length / d.total - 0.05) < 0.01, +(d.hq.length / d.total * 100).toFixed(3) + '%');
  check('high-quality takes 14 hits', d.hq.every((n) => n.health === 14 && n.maxHealth === 14));
  const h = d.typeInfo.high_quality_metal;
  check('shiny metallic material', h && h.mat && h.mat.metalness >= 0.8 && h.mat.roughness <= 0.25 && h.mat.clearcoat > 0, h && h.mat);
  check('all kinds use a textured material', Object.values(d.typeInfo).every((t) => t.mat && t.mat.map), Object.fromEntries(Object.entries(d.typeInfo).map(([k, v]) => [k, v.mat && v.mat.type])));
  const r = await page.evaluate(async () => {
    const isl = window.__island; const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const n = isl.resourceNodes.find((x) => x.type === 'high_quality_metal');
    const geo = isl.resourceNodes[0].mesh.geometry;
    const sameGeo = isl.resourceNodes.every((x) => x.mesh.geometry === geo);
    isl.setDayTime(0.30);
    isl.warp(n.x + 2.65, n.z + 0.15); await sleep(260);
    const eye = isl.camera.position;
    isl.setYaw(Math.atan2(-(n.x - eye.x), -(n.z - eye.z)));
    isl.setPitch(Math.atan2(n.mesh.position.y + 0.05 - eye.y, Math.hypot(n.x - eye.x, n.z - eye.z) || 1));
    await sleep(350);
    const sum = (id) => isl.inventory.slots.reduce((a, s) => a + (s && s.id === id ? s.count : 0), 0);
    const before = { metal: sum('metal_ore'), hq: sum('high_quality_metal_ore') };
    isl.inventory.selectHotbar(4);
    const hist = [];
    for (let i = 0; i < 16 && n.alive; i++) {
      isl.pickaxeHit();
      hist.push({ hits: n.hitsTaken, hp: n.health, alive: n.alive, metal: sum('metal_ore') - before.metal, hq: sum('high_quality_metal_ore') - before.hq });
    }
    const out = { sameGeo, hist, collected: { ...n.collected }, inv: { metal: sum('metal_ore') - before.metal, hq: sum('high_quality_metal_ore') - before.hq }, removed: !isl.scene.children.includes(n.mesh), sparks: isl.sparkStats };
    return out;
  });
  check('uses exact same 3D geometry as other nodes', r.sameGeo);
  check('survives first 13 hits and breaks on hit 14', r.hist.length === 14 && r.hist.slice(0, 13).every((x) => x.alive && x.hp > 0) && !r.hist[13].alive && r.hist[13].hp === 0, r.hist.map((x) => x.hits + ':' + x.hp));
  check('awards exactly 400 metal ore', r.inv.metal === 400 && r.collected.metal_ore === 400, r.inv.metal);
  check('awards exactly 20 high-quality metal ore', r.inv.hq === 20 && r.collected.high_quality_metal_ore === 20, r.inv.hq);
  check('breaks/removes node mesh on final hit', r.removed && !r.hist[13].alive);
  check('pickaxe hit still sparkles', r.sparks.lastTool === 'pickaxe' && r.sparks.events >= 14 && r.sparks.lastTarget === 'high_quality_metal', r.sparks);
  if (process.env.SHOT) {
    // Fresh page so the pictured node is alive and fully visible.
    const p2 = await browser.newPage(); await p2.setViewport({ width: 1280, height: 720 });
    await p2.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await p2.waitForFunction('window.__island && window.__island.resourceNodes', { timeout: 60000 });
    await grantLegacyKit(p2);
    await p2.evaluate(async () => {
      const isl = window.__island; const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
      const n = isl.resourceNodes.find((x) => x.type === 'high_quality_metal');
      isl.setDayTime(0.30); isl.warp(n.x + 2.65, n.z + 0.15); await sleep(300);
      document.getElementById('overlay').style.display = 'none';
      isl.inventory.selectHotbar(4);
      const eye = isl.camera.position;
      isl.setYaw(Math.atan2(-(n.x - eye.x), -(n.z - eye.z)));
      isl.setPitch(Math.atan2(n.mesh.position.y + 0.05 - eye.y, Math.hypot(n.x - eye.x, n.z - eye.z) || 1));
      await sleep(450);
    });
    await p2.screenshot({ path: path.join(__dirname, 'task1_hq_metal_node.png') });
    await p2.close();
  }
  check('no page errors', errs.length === 0, errs);
  const passed = checks.filter((c) => c.ok).length;
  console.log((passed === checks.length ? 'ALL PASS ' : 'FAILURES ') + passed + '/' + checks.length);
  await browser.close();
  process.exit(passed === checks.length ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
