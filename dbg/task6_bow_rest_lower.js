// Task 6 probe: the bow's resting viewmodel pose sits slightly lower on screen,
// with identical rotation and an unchanged aimed pose.
// Run: SHOT=1 node dbg/task6_bow_rest_lower.js   (expects http://localhost:8021 serving)
const path = require('path');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;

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
  await page.waitForFunction('window.__island && window.__island.vmBowRest', { timeout: 60000 });
  await sleep(300);

  const r = {};
  r.constants = await page.evaluate(() => ({ rest: window.__island.vmBowRest, aim: window.__island.vmBowAim, fov: window.__island.camera.fov }));
  await page.mouse.click(640, 360);
  await sleep(350);
  await page.keyboard.press('Digit3');
  await sleep(1750); // raise animation + all sway settles
  await page.evaluate(() => { window.__island.setYaw(0); window.__island.setPitch(-0.08); });
  await sleep(700);

  r.rest = await page.evaluate(() => {
    const isl = window.__island, g = isl.vmGroup, cam = isl.camera;
    cam.updateMatrixWorld(true);
    const projectBounds = () => {
      g.updateMatrixWorld(true);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      const v = cam.position.clone();
      const w = window.innerWidth, h = window.innerHeight;
      g.traverse((o) => {
        if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
        const pos = o.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).project(cam);
          if (v.x < minX) minX = v.x; if (v.x > maxX) maxX = v.x; if (v.y < minY) minY = v.y; if (v.y > maxY) maxY = v.y;
        }
      });
      const px = (x) => +((x + 1) * 0.5 * w).toFixed(2), py = (y) => +((1 - y) * 0.5 * h).toFixed(2);
      return { ndc: { minX, maxX, minY, maxY }, pixel: { left: px(minX), right: px(maxX), top: py(maxY), bottom: py(minY) }, centerPx: { x: +((px(minX) + px(maxX)) / 2).toFixed(2), y: +((py(minY) + py(maxY)) / 2).toFixed(2) } };
    };
    const pos = g.position.toArray(), rot = g.rotation.toArray().slice(0, 3);
    const newBounds = projectBounds();
    const projectGrip = () => {
      g.updateMatrixWorld(true);
      const p = cam.position.clone().set(0, 0, 0).applyMatrix4(g.matrixWorld).project(cam);
      return { ndc: [p.x, p.y], pixel: [+((p.x + 1) * 0.5 * window.innerWidth).toFixed(2), +((1 - p.y) * 0.5 * window.innerHeight).toFixed(2)] };
    };
    const gripNew = projectGrip();
    // The task's previous rest Y was -0.215. Undo only the 0.035 lowering in
    // this synchronous sample to measure the exact on-screen delta it caused.
    g.position.y = pos[1] + 0.035; g.updateMatrixWorld(true);
    const oldBounds = projectBounds();
    const gripOld = projectGrip();
    g.position.y = pos[1]; g.updateMatrixWorld(true);
    return {
      vm: isl.vm, visible: g.visible, pos, rot, fov: cam.fov, viewport: [window.innerWidth, window.innerHeight], bowModel: g.children[0] ? g.children[0].children.length : 0,
      sway: isl.vmSway.offset, look: { x: isl.vmLookSway.x, y: isl.vmLookSway.y, yawVel: isl.vmLookSway.yawVel, pitchVel: isl.vmLookSway.pitchVel },
      newBounds, oldBounds, gripNew, gripOld, gripDeltaY: +(gripNew.pixel[1] - gripOld.pixel[1]).toFixed(2), pixelDeltaY: +(newBounds.centerPx.y - oldBounds.centerPx.y).toFixed(2),
      topDeltaY: +(newBounds.pixel.top - oldBounds.pixel.top).toFixed(2), bottomDeltaY: +(newBounds.pixel.bottom - oldBounds.pixel.bottom).toFixed(2),
    };
  });
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task6_bow_rest_lower.png') });

  // Aimed pose remains exactly where it was before the resting pose moved.
  await page.mouse.down({ button: 'right' });
  await page.waitForFunction('window.__island.bow.ready === true', { timeout: 5000 });
  await sleep(80);
  r.aim = await page.evaluate(() => {
    const isl = window.__island, g = isl.vmGroup;
    return { bow: isl.bow, pos: g.position.toArray(), rot: g.rotation.toArray().slice(0, 3), arrowVisible: !!(isl.bowArrowView && isl.bowArrowView.visible), tip: isl.bowTipNdc };
  });
  await page.mouse.up({ button: 'right' });
  await sleep(650); // task 7: the unfired release now eases back over 0.35 s instead of snapping
  r.restAgain = await page.evaluate(() => ({ pos: window.__island.vmGroup.position.toArray(), rot: window.__island.vmGroup.rotation.toArray().slice(0, 3), bow: window.__island.bow }));

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  const C = r.constants, R = r.rest, A = r.aim;
  const checks = [
    ['rest pose definition lowered only in Y: -0.215 → -0.25 m (delta -0.035 m, ~31 px at 720p), rotation/X/Z unchanged', C.rest.p[0] === 0.25 && C.rest.p[1] === -0.25 && C.rest.p[2] === -0.56 && C.rest.r[0] === 0.16 && C.rest.r[1] === -0.30 && C.rest.r[2] === -1.12 && near(C.rest.p[1] - (-0.215), -0.035, 1e-12)],
    ['real key 3 equips visible bow and after settling the live rest pose is exactly the lowered one (no sway residue)', R.vm === 'bow' && R.visible && R.bowModel >= 12 && near(R.pos[0], 0.25, 1e-5) && near(R.pos[1], -0.25, 1e-5) && near(R.pos[2], -0.56, 1e-5) && near(R.rot[0], 0.16, 1e-5) && near(R.rot[1], -0.30, 1e-5) && near(R.rot[2], -1.12, 1e-5) && near(R.look.x, 0, 1e-5) && near(R.look.y, 0, 1e-5)],
    ['projected grip point of the resting bow actually moved lower on screen relative to old Y -0.215', R.gripDeltaY > 15 && R.gripNew.pixel[1] > R.gripOld.pixel[1] && R.gripNew.ndc[1] < R.gripOld.ndc[1] && R.pixelDeltaY > 15 && R.newBounds.pixel.top > R.oldBounds.pixel.top],
    ['lowering is slight: the grip moves about 31 px down in a 720 px viewport (20–40 px), with rotation/X/Z unchanged', R.gripDeltaY >= 20 && R.gripDeltaY <= 40 && R.gripNew.pixel[0] === R.gripOld.pixel[0]],
    ['aimed draw pose is unchanged from before: [0.065,-0.235,-0.56] and rotation [0.10,-0.12,-0.52]', A.bow.ready && A.bow.chambered === 1 && A.arrowVisible && near(A.pos[0], 0.065, 1e-4) && near(A.pos[1], -0.235, 1e-4) && near(A.pos[2], -0.56, 1e-4) && near(A.rot[0], 0.10, 1e-4) && near(A.rot[1], -0.12, 1e-4) && near(A.rot[2], -0.52, 1e-4) && A.tip && Math.hypot(A.tip.x, A.tip.y) < 1e-7],
    ['releasing an unfired draw settles back to the same lowered rest pose', near(r.restAgain.pos[1], -0.25, 1e-4) && near(r.restAgain.pos[0], 0.25, 1e-4) && near(r.restAgain.pos[2], -0.56, 1e-4) && near(r.restAgain.rot[0], 0.16, 1e-4) && r.restAgain.bow.drawing === false],
    ['no page errors', errs.length === 0],
  ];
  let failures = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failures++; }
  console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + ' (' + (checks.length - failures) + '/' + checks.length + ')');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
