// Task 41 regression probe: bow viewmodel posture and arrow-on-handle alignment.
// Run: node dbg/task41_bow_handle_aligned.js (expects http://localhost:8021).
const puppeteer = require('./virtual_input');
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
  await page.goto(`${BASE}/index.html?room=bowhandle_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.vmGroup && window.__island.bow', { timeout: 60000 });
  await sleep(450);
  await page.mouse.click(640, 360); await sleep(450);
  await page.keyboard.press('Digit3'); await sleep(1000);
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1900) : '')); };
  const near = (a, b, e = 1e-4) => typeof a === 'number' && Math.abs(a - b) <= e;
  const snap = () => page.evaluate(() => {
    const I = __island, g = I.vmGroup, bow = g.children[0], a = I.bowArrowView;
    if (!bow || !a) return null;
    bow.updateMatrixWorld(true); a.updateMatrixWorld(true); I.camera.updateMatrixWorld(true);
    const camLocal = (obj, x, y, z) => { const w = obj.localToWorld(new THREE.Vector3(x, y, z)); return I.camera.worldToLocal(w).toArray(); };
    const handle = camLocal(bow, -0.165, 0, 0); // middle of leather grip / limb belly
    const restNock = camLocal(bow, -0.165, 0, 0.325); // drawn string nock at grip centreline
    const tip = a.getObjectByName('arrowTip'); const worldTip = tip.getWorldPosition(new THREE.Vector3()); const tipCam = I.camera.worldToLocal(worldTip.clone()).toArray();
    const ndc = worldTip.clone().project(I.camera);
    const localZ = new THREE.Vector3(0, 0, 1).applyQuaternion(g.quaternion);
    const zDir = new THREE.Vector3(0, 0, 1).applyQuaternion(a.quaternion);
    return { rest: I.vmBowRest, aim: I.vmBowAim, pos: g.position.toArray(), rot: g.rotation.toArray().slice(0, 3), quat: g.quaternion.toArray(), scale: g.scale.toArray(), vm: I.vm, bowArrowVisible: a.visible, handle, restNock, tipCam, ndc: [ndc.x, ndc.y, ndc.z], localZ: localZ.toArray(), arrowDir: zDir.toArray(), arrowPos: a.position.toArray(), arrowScale: a.scale.x, stringNock: bow.userData.bow.nockLocal.toArray(), restStringNock: bow.userData.bow.nockRest.toArray(), drawNock: bow.userData.bow.nockDrawn.toArray(), bow: I.bow };
  });
  const rest = await snap();
  check('rest bow is lowered from the previous -0.25 carry height and rolled around its handle axis; it stays below the reticle instead of covering the middle of the view', rest && near(rest.pos[1], -0.34) && near(rest.rot[0], -0.1871, 1e-6) && near(rest.rot[1], -0.4338, 1e-6) && near(rest.rot[2], -1.2459, 1e-6) && rest.scale.every((v) => near(v, 1, 1e-6)), { pos: rest.pos, rot: rest.rot, scale: rest.scale });
  await page.mouse.move(640, 360); await page.mouse.down({ button: 'right' });
  await sleep(1150);
  const aim = await snap();
  check('holding real RMB reaches full draw: aim pose, compact scale and visible multi-part nocked arrow', aim && aim.bow.ready && aim.bowArrowVisible && near(aim.pos[0], 0.16722, 1e-4) && near(aim.pos[1], -0.14418, 1e-4) && near(aim.pos[2], -0.36737, 1e-4) && near(aim.scale[0], 0.23, 1e-4) && aim.stringNock[0] < -0.03, { bow: aim.bow, pos: aim.pos, rot: aim.rot, scale: aim.scale, nock: aim.stringNock });
  // Geometric line test: line through fixed arrow endpoints must contain the
  // exact middle of the bow grip. All values camera-local metres.
  const nock = aim.arrowPos.map((v, i) => v - aim.arrowDir[i] * aim.arrowScale * 1.1 / 2);
  const hv = aim.handle.map((v, i) => v - nock[i]);
  const along = hv.reduce((s, v, i) => s + v * aim.arrowDir[i], 0);
  const off = Math.sqrt(Math.max(0, hv.reduce((s, v) => s + v * v, 0) - along * along));
  check('the arrow rests on the MIDDLE of the leather handle: mid-handle point lies on the arrow axis between fletching and centered tip', aim && off < 0.0005 && along > 0.02 && along < aim.arrowScale * 1.1 && Math.hypot(...aim.restNock.map((v, i) => v - nock[i])) < 1e-4, { handleCamera: aim.handle, arrowTail: nock, arrowAxisStart: nock, alongMeters: +along.toFixed(5), perpendicularOffsetMeters: +off.toFixed(6), drawnNock: aim.restNock });
  check('the bow turns broadside to the eye with its plane normal parallel to the arrow axis (looking straight down the drawn arrow), while the fixed arrow tip stays exactly on the centre ray', aim && near(Math.abs(aim.localZ.reduce((s, v, i) => s + v * aim.arrowDir[i], 0)), 1, 1e-3) && Math.abs(aim.ndc[0]) < 1e-6 && Math.abs(aim.ndc[1]) < 1e-6 && near(aim.tipCam[0], 0, 1e-5) && near(aim.tipCam[1], 0, 1e-5) && near(aim.tipCam[2], -1, 1e-4), { bowPlaneNormal: aim.localZ, arrowDir: aim.arrowDir, dot: aim.localZ.reduce((s, v, i) => s + v * aim.arrowDir[i], 0), tipCamera: aim.tipCam, tipNdc: aim.ndc });
  check('the drawn string nock is centred behind the grip on the same axis (no sideways offset of the arrow from the bow handle)', aim && near(aim.stringNock[0], aim.drawNock[0], 1e-6) && near(aim.stringNock[2], aim.drawNock[2], 1e-6) && near(aim.drawNock[0], -0.165, 1e-6) && aim.pos[2] > -0.56 + 0.1, { nock: aim.stringNock, expectedDrawn: aim.drawNock, bowDepth: aim.pos[2] });
  check('no page errors', errs.length === 0, errs);
  const pass = checks.filter(Boolean).length;
  console.log((pass === checks.length ? 'ALL PASS ' : 'FAILED ') + pass + '/' + checks.length);
  process.exitCode = pass === checks.length ? 0 : 1;
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
