// Verify assets/operator/operator_grip_overrides.json is loaded at boot and
// applies item-only pose data (default item poses + additive view keyframes +
// keyed parts). Legacy hand/fp/world sections from the removed hand editor must
// be ignored, and the world-avatar grip config must stay untouched.
const fs = require('fs'); const path = require('path'); const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const FILE = path.join(__dirname, '..', 'assets', 'operator', 'operator_grip_overrides.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const original = fs.readFileSync(FILE, 'utf8');
  const axePose = { p: [0.34, -0.09, -0.56], r: [0.14, -1.51, 0.08] };
  const riflePose = { p: [0.2, -0.13, -0.61], r: [-0.01, 1.6688, 0.09] };
  const offset = { p: [0.02, 0.01, -0.005], r: [0, 0.05, 0] };
  const config = {
    version: 2,
    viewPose: { axe: axePose, rifle: riflePose },
    anim: { view: { rifle: { fire_rifle: [{ t: 0.5, pose: { viewOffset: offset, parts: {} } }] } } },
    parts: { view: {} },
    // Obsolete first-person-hand editor sections: must be ignored, not applied.
    hand: { cradleR: { F: [0.99, 0.99, 0.99], B: [0.5, 0.5, 0.5] } },
    fp: { axe: { r: [9, 9, 9], l: [9, 9, 9], rOrient: 'verticalR' } },
    world: { axe: { off: [9, 9, 9], orient: [9, 9, 9], rOrient: 'verticalR' } },
  };
  fs.writeFileSync(FILE, JSON.stringify(config, null, 1));
  let browser = null;
  let checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1200) : '')); };
  try {
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 180000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) errs.push(m.text()); });
    await page.goto(BASE + '/index.html?room=posefile_' + Date.now(), { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.operator && window.__island.guns && window.__operatorPoseTuner', { timeout: 120000 });
    await sleep(500);
    const got = await page.evaluate(() => {
      const T = window.__operatorPoseTuner, w = window;
      const ex = T.exportConfig();
      return {
        axePose: T.state('axe').viewPose, riflePose: T.state('rifle').viewPose,
        fireKey: (T.animList('rifle').fire_rifle || [])[0] || null,
        fpsType: w.eval('typeof OP_FP_GRIP'),
        cradleF: JSON.parse(w.eval('JSON.stringify(OP_HAND_ORIENT.cradleR.F)')),
        worldOff: JSON.parse(w.eval('JSON.stringify(OP_WORLD_CFG.axe.off)')),
        worldOrient: JSON.parse(w.eval('JSON.stringify(OP_WORLD_CFG.axe.orient)')),
        exportKeys: Object.keys(ex).sort(), axeStateKeys: Object.keys(T.state('axe')).sort(),
        legacyTop: ['hand', 'fp', 'world'].filter((k) => k in ex),
      };
    });
    check('override file default item poses apply at normal game boot', JSON.stringify(got.axePose) === JSON.stringify(axePose) && JSON.stringify(got.riflePose) === JSON.stringify(riflePose), { axe: got.axePose, rifle: got.riflePose });
    check('override file additive view keyframe applies at normal game boot', got.fireKey && got.fireKey.t === 0.5 && JSON.stringify(got.fireKey.pose.viewOffset) === JSON.stringify(offset) && !('fp' in got.fireKey.pose), got.fireKey);
    check('legacy hand/fp/world JSON sections are ignored; world-avatar grip config keeps its code defaults', got.fpsType === 'undefined' && JSON.stringify(got.cradleF) === JSON.stringify([-0.35, 0.3, -0.89]) && JSON.stringify(got.worldOff) === JSON.stringify([0, 0.02, -0.02]) && JSON.stringify(got.worldOrient) === JSON.stringify([-0.1, -0.04, -0.12]), { cradleF: got.cradleF, worldOff: got.worldOff, worldOrient: got.worldOrient });
    check('exported config is item-only (no hand/fp/world sections) and state has no hand data', got.legacyTop.length === 0 && !got.axeStateKeys.includes('fp') && !got.axeStateKeys.includes('world') && !got.axeStateKeys.includes('handStyles'), { exportKeys: got.exportKeys, axeStateKeys: got.axeStateKeys });

    // Runtime check: equip the overridden axe and confirm the actual viewmodel uses the file pose.
    await page.evaluate(() => { const I = window.__island; I.inventory.setLocked(true); I.inventory.slots[24] = { id: 'axe', count: 1 }; I.inventory.selectHotbar(0); });
    await sleep(1100);
    const axeRuntime = await page.evaluate(() => { const w = window; return { vmId: w.eval('vmId'), p: JSON.parse(w.eval('JSON.stringify(vmGroup.position.toArray())')), st: w.__island.operator.viewmodel.state, visible: w.__island.operator.viewmodel.visible }; });
    check('the equipped axe viewmodel rests at the override file position', axeRuntime.vmId === 'axe' && axeRuntime.visible && Math.abs(axeRuntime.p[0] - axePose.p[0]) < 0.012 && Math.abs(axeRuntime.p[1] - axePose.p[1]) < 0.012 && Math.abs(axeRuntime.p[2] - axePose.p[2]) < 0.012, axeRuntime);

    // Runtime check: force fire_rifle at 50% in the normal loop and confirm rest + keyed offset.
    await page.evaluate(() => { const I = window.__island, T = window.__operatorPoseTuner; I.inventory.slots[24] = { id: 'rifle', count: 1 }; I.inventory.selectHotbar(0); });
    await sleep(900);
    await page.evaluate(() => { window.__operatorPoseTuner.setClip('fire_rifle', 0.5); });
    await sleep(450);
    const rifleRuntime = await page.evaluate(() => { const w = window; return { vmId: w.eval('vmId'), p: JSON.parse(w.eval('JSON.stringify(vmGroup.position.toArray())')), vstate: w.__island.operator.viewmodel.state, visible: w.__island.operator.viewmodel.visible, handNodes: (() => { let n = 0; w.__island.scene.traverse((o) => { if (/operator-first-person-arms|fp-operator-|viewmodel-arms/i.test(o.name || '')) n++; }); return n; })() }; });
    const expected = [riflePose.p[0] + offset.p[0], riflePose.p[1] + offset.p[1], riflePose.p[2] + offset.p[2]];
    check('the normal game loop adds the override fire_rifle view offset on top of the rifle\'s overridden rest pose (item viewmodel only)',
      rifleRuntime.vmId === 'rifle' && rifleRuntime.visible && rifleRuntime.vstate && rifleRuntime.vstate.clip === 'fire_rifle' && rifleRuntime.vstate.action === 'fire_rifle' && rifleRuntime.handNodes === 0 &&
      Math.abs(rifleRuntime.p[0] - expected[0]) < 0.012 && Math.abs(rifleRuntime.p[1] - expected[1]) < 0.012 && Math.abs(rifleRuntime.p[2] - expected[2]) < 0.012,
      { p: rifleRuntime.p, expected, vstate: rifleRuntime.vstate, handNodes: rifleRuntime.handNodes });
    await page.evaluate(() => window.__operatorPoseTuner.setClip(null, 0));
    check('no page errors while applying the item pose override file', errs.length === 0, errs.slice(0, 5));
  } finally {
    if (browser) await browser.close();
    fs.writeFileSync(FILE, original); // restore the shipped empty override file
  }
  const failed = checks.filter((c) => !c).length;
  console.log(`RESULT ${checks.length - failed}/${checks.length} passed`);
  process.exit(failed ? 1 : 0);
})();
