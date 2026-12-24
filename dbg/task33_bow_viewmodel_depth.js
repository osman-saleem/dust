// Task 33 regression probe: the bow is a smooth paren-like arc and held tools
// are ordinary depth-tested 3D geometry (no see-through ordering).
// Run: node dbg/task33_bow_viewmodel_depth.js  (expects http://localhost:8021)
// SHOT=1 writes dbg/task33_bow_rest.png, task33_bow_aim.png,
// task33_axe.png and task33_pickaxe.png.
const puppeteer = require('./virtual_input');
const { grantLegacyKit } = require('./probe_kit');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(`${BASE}/index.html?room=bowdepth_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.vmGroup', { timeout: 60000 });
  await sleep(450);
  // Base-game handoff: restore the historical 20-stack starter kit (bow on
  // hotbar 3, axe/pickaxe for the depth baseline) as an explicit fixture.
  await grantLegacyKit(page);
  await page.mouse.click(640, 360); // real start click
  await sleep(450);
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 2500) : ''));
  };
  const near = (a, b, tol = 1e-4) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;
  const ev = (fn, ...args) => page.evaluate(fn, ...args);

  const inspect = () => ev(() => {
    const isl = window.__island, g = isl.vmGroup, a = isl.bowArrowView;
    const meshes = [];
    g.traverse((o) => {
      if (!o.isMesh) return;
      meshes.push({
        name: o.name || '', geo: o.geometry.type,
        depthTest: o.material.depthTest, depthWrite: o.material.depthWrite,
        transparent: !!o.material.transparent, order: o.renderOrder,
        vmDepthTest: o.userData.vmDepthTest === true,
      });
    });
    return {
      vm: isl.vm, visible: g.visible, meshes,
      rootChildren: g.children[0] ? g.children[0].children.length : 0,
      arrow: a ? {
        visible: a.visible, depthTest: a.children.filter((c) => c.isMesh).every((m) => m.material.depthTest),
        depthWrite: a.children.filter((c) => c.isMesh).every((m) => m.material.depthWrite),
      } : null,
      bow: isl.bow,
    };
  });

  // ---------- bow geometry: a smooth, symmetric "(" arc ----------
  await page.keyboard.press('Digit3'); // real hotbar key 3
  await sleep(1000);
  await ev(() => { const isl = window.__island; isl.setDayTime(0.33); isl.setYaw(0); isl.setPitch(0.03); });
  await sleep(450);
  const bowRest = await inspect();
  const shape = await ev(() => {
    const isl = window.__island, g = isl.vmGroup;
    const byName = {};
    g.traverse((o) => { if (o.isMesh && o.name) byName[o.name] = o; });
    const scan = (sign) => {
      const m = byName[sign > 0 ? 'bow-limb-upper' : 'bow-limb-lower'];
      const pos = m.geometry.attributes.position;
      const pts = [];
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        pts.push([x, y, z]);
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
      // Mean x of tube-surface vertices in |y| bins approximates the centreline
      // of each ring; a paren has this increasing from the belly to the tip.
      const bins = [];
      const B = 12, yMax = 0.888;
      for (let k = 0; k < B; k++) bins.push({ sum: 0, n: 0 });
      let sxy = 0, sx = 0, sy = 0, sxx = 0, syy = 0;
      for (const [x, y] of pts) {
        const ay = Math.abs(y);
        const k = Math.min(B - 1, Math.floor(ay / (yMax / B)));
        bins[k].sum += x; bins[k].n++;
        sxy += x * ay; sx += x; sy += ay; sxx += x * x; syy += ay * ay;
      }
      const n = pts.length;
      const corr = (sxy - sx * sy / n) / Math.sqrt(Math.max(1e-12, (sxx - sx * sx / n) * (syy - sy * sy / n)));
      return { sign, count: n, minX, maxX, minY, maxY, corr,
        binX: bins.map((b) => b.n ? +(b.sum / b.n).toFixed(4) : null), binN: bins.map((b) => b.n), pts };
    };
    const up = scan(1), lo = scan(-1);
    // Direct centre-line evidence from the generated bow userData/profile:
    // actual tube ring means should rise toward each tip in both halves.
    const geoStats = { upper: { ...up, pts: undefined }, lower: { ...lo, pts: undefined } };
    return geoStats;
  });
  const binUp = shape.upper.binX, binLo = shape.lower.binX;
  const monotonic = (bins) => bins.every((v, i) => i === 0 || (v != null && bins[i - 1] != null && v >= bins[i - 1] - 0.0005));
  check('real key 3 equips the visible rebuilt bow with its twelve solid parts',
    bowRest.vm === 'bow' && bowRest.visible && bowRest.rootChildren === 12 && bowRest.meshes.length === 12,
    { vm: bowRest.vm, visible: bowRest.visible, rootChildren: bowRest.rootChildren, meshes: bowRest.meshes.map((m) => m.name + ':' + m.geo) });
  check('every bow mesh (limbs, rounded tips, grip, binding bands, strings) is opaque depth-tested/depth-writing geometry',
    bowRest.meshes.every((m) => m.depthTest === true && m.depthWrite === true && !m.transparent && m.vmDepthTest === true),
    bowRest.meshes);
  const names = bowRest.meshes.map((m) => m.name).sort();
  const expectedNames = ['bow-grip-band-0', 'bow-grip-band-1', 'bow-grip-band-2', 'bow-grip-band-3', 'bow-grip-band-4',
    'bow-grip-wrap', 'bow-limb-lower', 'bow-limb-upper', 'bow-string-lower', 'bow-string-upper', 'bow-tip-lower', 'bow-tip-upper'];
  check('old recurve wheels/hubs/pins are gone: only the smooth limbs, two round wood tips, wrapped grip and straight string remain',
    JSON.stringify(names) === JSON.stringify(expectedNames) && !bowRest.meshes.some((m) => /cam|hub|pin|recurve/i.test(m.name)) &&
      bowRest.meshes.filter((m) => m.geo === 'TorusGeometry').length === 5 &&
      bowRest.meshes.filter((m) => m.geo === 'SphereGeometry').length === 2,
    { names, geos: bowRest.meshes.map((m) => m.geo) });
  check('both limb centre lines are symmetric paren arcs: mean x rises monotonically with |y| from the left belly to the right tips',
    shape.upper.corr > 0.92 && shape.lower.corr > 0.92 && monotonic(binUp) && monotonic(binLo) &&
      binUp[0] < -0.11 && binLo[0] < -0.11 && binUp[binUp.length - 1] > 0.04 && binLo[binLo.length - 1] > 0.04 &&
      near(binUp[0], binLo[0], 0.004) && near(binUp[binUp.length - 1], binLo[binLo.length - 1], 0.004),
    { upper: { corr: +shape.upper.corr.toFixed(4), minX: shape.upper.minX, maxX: shape.upper.maxX, bins: binUp },
      lower: { corr: +shape.lower.corr.toFixed(4), minX: shape.lower.minX, maxX: shape.lower.maxX, bins: binLo } });
  check('the stave spans a clear C curvature (about 0.33 m wide limbs, 1.75 m tall before the 0.028 m rounded caps) instead of the old shallow recurved tips',
    shape.upper.minY > -0.01 && shape.upper.maxY > 0.87 &&
      shape.lower.maxY < 0.01 && shape.lower.minY < -0.87 &&
      (shape.upper.maxX - shape.upper.minX) > 0.32 &&
      binUp[0] < binUp[3] && binUp[3] < binUp[6] && binUp[6] < binUp[9] && binUp[9] < binUp[11],
    { upper: { minX: shape.upper.minX, maxX: shape.upper.maxX, minY: shape.upper.minY, maxY: shape.upper.maxY }, lower: { minX: shape.lower.minX, maxX: shape.lower.maxX, minY: shape.lower.minY, maxY: shape.lower.maxY } });

  if (process.env.SHOT) await page.screenshot({ path: __dirname + '/task33_bow_rest.png' });

  // ---------- bow aim: depth works on the bow, arrow aim overlay stays readable ----------
  await page.mouse.down({ button: 'right' });
  const ready = await page.waitForFunction(() => window.__island.bow.ready === true, { timeout: 6000 }).then(() => true).catch(() => false);
  await sleep(120);
  const aim = await inspect();
  const tip = await ev(() => window.__island.bowTipNdc);
  check('real RMB draw reaches full aim with the rebuilt depth-tested bow still visible',
    ready && aim.vm === 'bow' && aim.bow.ready === true && aim.bow.chambered === 1 &&
      aim.meshes.length === 12 && aim.meshes.every((m) => m.depthTest === true && m.depthWrite === true),
    { ready, bow: aim.bow, meshes: aim.meshes.length });
  check('nocked-arrow aiming overlay stays visible and on top (its reticle tip remains centred, not hidden by the bow)',
    aim.arrow && aim.arrow.visible === true && aim.arrow.depthTest === false && tip && Math.hypot(tip.x, tip.y) < 1e-7,
    { arrow: aim.arrow, tip });
  if (process.env.SHOT) await page.screenshot({ path: __dirname + '/task33_bow_aim.png' });
  await page.mouse.up({ button: 'right' });
  await sleep(500);

  // ---------- axe and pickaxe: every held piece must now use the depth buffer ----------
  await page.keyboard.press('Digit1');
  await sleep(850);
  const axe = await inspect();
  check('held axe uses real depth testing/writes on every mesh (head bands, blade, poll and haft cannot draw through one another)',
    axe.vm === 'axe' && axe.meshes.length >= 6 &&
      axe.meshes.every((m) => m.depthTest === true && m.depthWrite === true && !m.transparent && m.vmDepthTest === true),
    { vm: axe.vm, meshes: axe.meshes });
  await ev(() => { const isl = window.__island; isl.setDayTime(0.33); isl.setYaw(0); isl.setPitch(0.05); });
  await sleep(350);
  if (process.env.SHOT) await page.screenshot({ path: __dirname + '/task33_axe.png' });

  await page.keyboard.press('Digit5');
  await sleep(850);
  const pick = await inspect();
  check('held pickaxe uses real depth testing/writes on every mesh (haft, eye/socket and both pick blades cannot draw through one another)',
    pick.vm === 'pickaxe' && pick.meshes.length >= 7 &&
      pick.meshes.every((m) => m.depthTest === true && m.depthWrite === true && !m.transparent && m.vmDepthTest === true),
    { vm: pick.vm, meshes: pick.meshes });
  await ev(() => { const isl = window.__island; isl.setDayTime(0.33); isl.setYaw(0); isl.setPitch(0.03); });
  await sleep(350);
  if (process.env.SHOT) await page.screenshot({ path: __dirname + '/task33_pickaxe.png' });

  check('no page errors occurred', errs.length === 0, errs.slice(0, 4));
  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
