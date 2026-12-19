// Local gameplay -> rig action mapping + operator corpse snapshot smoke test.
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${BASE}/index.html?room=opactions_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.operator && window.__island.guns', { timeout: 120000 });
  await sleep(700);
  await page.evaluate(() => { const I = window.__island; I.inventory.setLocked(true); I.operator.apply({ shirt: 'field_shirt', jacket: 'field_jacket', trousers: 'cargo_trousers', boots: 'field_boots', rig: 'chest_rig' }); });
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + ' | ' + JSON.stringify(detail).slice(0, 1400)); };

  const gunRes = await page.evaluate(() => {
    const I = window.__island;
    I.inventory.slots[24] = { id: 'rifle', count: 1 }; I.inventory.selectHotbar(0);
    I.operator.setThirdPerson(true);
    for (let i = 0; i < 40; i++) updateOperatorLocal(1 / 60);
    const before = I.guns.stats.rifleShots;
    const fired = I.guns.startTrigger(); I.guns.releaseTrigger();
    updateOperatorLocal(1 / 60);
    const fireTp = { ...I.operator.avatar.root.userData.animation };
    I.operator.setThirdPerson(false); updateOperatorLocal(1 / 60);
    const fireFp = { ...I.operator.viewmodel.state };
    const reloaded = I.guns.reload();
    for (let i = 0; i < 15; i++) updateOperatorLocal(1 / 60);
    const reloadFp = { ...I.operator.viewmodel.state };
    const reloadState = { ...I.guns.state };
    return { fired, before, after: I.guns.stats.rifleShots, fireTp, fireFp, reloaded, reloadFp, reloadState: { reloading: reloadState.reloading, reload: reloadState.reload } };
  });
  check('local rifle shot maps to fire_rifle on rig and the first-person item viewmodel', gunRes.fired === true && gunRes.after === gunRes.before + 1 && gunRes.fireTp.action === 'fire_rifle' && gunRes.fireFp.action === 'fire_rifle' && gunRes.fireFp.carry === 'rifle', gunRes);
  check('local firearm reload starts and maps to reload_rifle', gunRes.reloaded === true && gunRes.reloadState.reloading === true && gunRes.reloadFp.action === 'reload_rifle', { reloaded: gunRes.reloaded, reloadState: gunRes.reloadState, fp: gunRes.reloadFp });
  await page.evaluate(() => { const I = window.__island; I.guns.reload(); for (let i = 0; i < 100; i++) updateOperatorLocal(1 / 60); });

  const toolRes = await page.evaluate(() => {
    const I = window.__island;
    I.inventory.slots[24] = { id: 'axe', count: 1 }; I.inventory.selectHotbar(0);
    I.operator.setThirdPerson(true);
    for (let i = 0; i < 40; i++) updateOperatorLocal(1 / 60);
    const didSwing = I.swing();
    updateOperatorLocal(1 / 60);
    const tp = { ...I.operator.avatar.root.userData.animation };
    I.operator.setThirdPerson(false); updateOperatorLocal(1 / 60);
    const fp = { ...I.operator.viewmodel.state };
    return { didSwing, tp, fp, swingState: I.swingState };
  });
  check('axe swing maps to swing_tool while the first-person item viewmodel is visible', toolRes.didSwing === true && toolRes.tp.action === 'swing_tool' && toolRes.fp.action === 'swing_tool' && toolRes.fp.carry === 'tool', { didSwing: toolRes.didSwing, tp: toolRes.tp, fp: toolRes.fp });

  const bowRes = await page.evaluate(() => {
    const I = window.__island;
    I.inventory.slots[24] = { id: 'bow', count: 1 }; I.inventory.selectHotbar(0);
    for (let i = 0; i < 45; i++) updateOperatorLocal(1 / 60);
    const started = I.bowStart();
    for (let i = 0; i < 10; i++) { updateBow(1 / 60); updateOperatorLocal(1 / 60); }
    const fp = { ...I.operator.viewmodel.state };
    I.operator.setThirdPerson(true); updateOperatorLocal(1 / 60);
    const tp = { ...I.operator.avatar.root.userData.animation };
    I.operator.setThirdPerson(false);
    return { started, fp, tp, bow: { drawing: I.bow.drawing, drawT: I.bow.drawT, ready: I.bow.ready } };
  });
  check('bow pull maps to bow_draw and the first-person bow viewmodel', bowRes.started !== false && bowRes.bow.drawing && bowRes.fp.action === 'bow_draw' && bowRes.tp.action === 'bow_draw' && bowRes.fp.carry === 'bow', { started: bowRes.started, bow: bowRes.bow, fp: bowRes.fp, tp: bowRes.tp });

  const misc = await page.evaluate(() => {
    const I = window.__island;
    I.bowRelease();
    for (let i = 0; i < 80; i++) updateSwing(1 / 60);
    I.inventory.slots[24] = { id: 'build_plan', count: 1 }; I.inventory.selectHotbar(0);
    updateOperatorLocal(1 / 60); updateOperatorLocal(1 / 60);
    const planDuring = { ...I.operator.viewmodel.state };
    for (let i = 0; i < 30; i++) updateOperatorLocal(1 / 60);
    const planFp = { ...I.operator.viewmodel.state };
    const avatar = operatorCreateAvatar({ id: 'corpse-test', name: 'CorpseTest' });
    I.scene.add(avatar.root);
    avatar.root.position.set(I.player.pos.x + 2, I.player.pos.y, I.player.pos.z);
    avatar.setTool('axe');
    avatar.update(0.1, { onGround: true, carryKey: 'tool' });
    const recs = spawnCorpseFromAvatar(avatar, 'deadprobe', 'DeadProbe');
    const holder = recs[0] && recs[0].holder;
    const part = holder && holder.userData && holder.userData.corpse && holder.userData.corpse.part;
    const inScene = !!(holder && holder.parent === I.scene);
    for (let i = 0; i < 20; i++) updateCorpses(1 / 60);
    if (holder && holder.parent) holder.parent.remove(holder);
    avatar.dispose();
    return { planFp, planDuring, corpses: recs.length, part, inScene, corpseStats: { spawned: CORPSE_STATS.spawned, lastOwner: CORPSE_STATS.lastOwner } };
  });
  check('generic blueprint item enters carry_item via draw_item and settles', misc.planDuring.carry === 'item' && misc.planDuring.action === 'draw_item' && misc.planFp.carry === 'item' && misc.planFp.action === null, { during: misc.planDuring, after: misc.planFp });
  check('rigged avatar death produces a valid posed full-body corpse snapshot', misc.corpses === 1 && misc.part === 'operator' && misc.inScene === true && misc.corpseStats.lastOwner === 'deadprobe', { corpses: misc.corpses, part: misc.part, inScene: misc.inScene, stats: misc.corpseStats });
  check('no page errors during action mapping and corpse snapshot', errors.length === 0, errors.slice(0, 8));
  const failed = checks.length - checks.filter(Boolean).length;
  console.log(`RESULT ${checks.filter(Boolean).length}/${checks.length} passed`);
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
