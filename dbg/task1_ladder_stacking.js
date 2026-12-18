// Task 1 probe: ladders can be placed directly above another ladder on a
// multi-storey wall, forming a continuous climb. Existing single-storey
// placement and the occupied-spot rejection are checked too.
// Run: SHOT=1 node dbg/task1_ladder_stacking.js   (expects http://localhost:8021 serving)
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.deploy && window.__island.items.ladder', { timeout: 60000 });
  await sleep(300);
  const r = {};
  let fails = 0;
  const check = (name, ok) => { if (!ok) fails++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name); };

  // Real click -> Tab -> drag ladder from upper slot 0 to hotbar slot 6 -> key6.
  await page.mouse.click(640, 360);
  await sleep(420);
  await page.keyboard.press('Tab');
  await sleep(380);
  const inv = await page.evaluate(() => ({
    src: (() => { const b = document.querySelector('#inv-upper .slot[data-slot="0"]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })(),
    dst: (() => { const b = document.querySelector('#hotbar .slot[data-slot="29"]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })(),
  }));
  await page.mouse.move(inv.src.x, inv.src.y); await sleep(80);
  await page.mouse.down({ button: 'left' }); await sleep(100);
  await page.mouse.move(inv.dst.x, inv.dst.y, { steps: 14 }); await sleep(140);
  await page.mouse.up({ button: 'left' }); await sleep(250);
  await page.keyboard.press('Tab'); await sleep(500);
  await page.keyboard.press('Digit6'); await sleep(380);

  // Build a three-storey wall stack on a foundation's north edge (e=2).
  r.setup = await page.evaluate(async () => {
    const isl = window.__island, B = isl.build, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    for (const k in isl.keys) isl.keys[k] = false;
    isl.setYaw(0); isl.setPitch(0); B.clearAll();
    const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const w1 = B.placeAt('wall', { type: 'wall', fid: f.piece.id, e: 2 });
    const w2 = B.placeAt('wall', { type: 'wall', sup: w1.piece.id });
    const w3 = B.placeAt('wall', { type: 'wall', sup: w2.piece.id });
    if (!f.ok || !w1.ok || !w2.ok || !w3.ok) return { error: [f.reason, w1.reason, w2.reason, w3.reason].map((x) => x && x.d ? x.reason : x) };
    isl.warp(0, -0.65); await sleep(420);
    const aim = async (x, y, z) => {
      const e = isl.camera.position, dx = x - e.x, dy = y - e.y, dz = z - e.z;
      isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
      await sleep(380);
    };
    window.__t1 = { aim };
    const mids = [w1.piece, w2.piece, w3.piece].map((p) => ({ id: p.id, mid: p.d.mid, base: p.d.base, top: p.d.base + 3, yaw: p.d.yaw }));
    return { mids, vm: isl.vm, mode: isl.build.mode, pieces: B.pieces.length };
  });
  const rich = () => page.evaluate(() => {
    const isl = window.__island, D = isl.deploy, p = D.preview, g = D.ghost;
    return {
      vm: isl.vm, count: isl.inventory.slots[29] ? isl.inventory.slots[29].count : 0,
      preview: p ? JSON.parse(JSON.stringify(p)) : null,
      ghostVisible: D.ghostVisible, ghostPos: g ? g.position.toArray() : null,
      ghostHex: g && g.children[0] ? '#' + g.children[0].material.color.getHexString() : null,
      placed: D.placed.filter((l) => l.type === 'ladder').map((l) => ({ id: l.id, type: l.type, hostId: l.hostId, x: l.x, z: l.z, base: l.base, top: l.base + l.height, yaw: l.yaw, groupY: l.group.position.y })),
      zoneAt1: isl.deploy.ladderActive,
    };
  });
  r.equipped = await rich();
  const S = r.setup.mids;
  const W1 = S[0], W2 = S[1], W3 = S[2];
  const C = r.equipped; // placeholder to keep shape
  // Aim at the middle of storey 1 and place the first ladder with a real click.
  await page.evaluate(async (w) => { await window.__t1.aim(w.mid[0], w.base + 1.5, w.mid[1]); }, W1);
  r.beforeFirst = await rich();
  await page.mouse.down({ button: 'left' }); await sleep(30); await page.mouse.up({ button: 'left' }); await sleep(200);
  r.afterFirst = await rich();
  // Aim at the middle of the storey directly above the first ladder.
  await page.evaluate(async (w) => { await window.__t1.aim(w.mid[0], w.base + 1.5, w.mid[1]); }, W2);
  r.upperPreview = await rich();
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task1_ladder_stack_ghost.png') });
  // Slightly off-centre on the upper storey still snaps directly above the lower ladder.
  await page.evaluate(async (w) => { await window.__t1.aim(w.mid[0] + 0.12, w.base + 2.0, w.mid[1]); }, W2);
  r.offsetPreviewBefore = await rich();
  await page.evaluate(async (w) => { await window.__t1.aim(w.mid[0], w.base + 1.5, w.mid[1]); }, W2);
  await page.mouse.down({ button: 'left' }); await sleep(30); await page.mouse.up({ button: 'left' }); await sleep(200);
  r.afterSecond = await rich();
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task1_ladder_stack_placed.png') });
  // Third storey: continue the same stack again.
  await page.evaluate(async (w) => { await window.__t1.aim(w.mid[0], w.base + 1.5, w.mid[1]); }, W3);
  r.thirdPreview = await rich();
  await page.mouse.down({ button: 'left' }); await sleep(30); await page.mouse.up({ button: 'left' }); await sleep(200);
  r.afterThird = await rich();
  // Occupied checks: aiming at the first or second ladder's own storey stays rejected.
  await page.evaluate(async (w) => { await window.__t1.aim(w.mid[0], w.base + 1.5, w.mid[1]); }, W1);
  r.lowerOccupied = await rich();
  await page.evaluate(async (w) => { await window.__t1.aim(w.mid[0], w.base + 1.5, w.mid[1]); }, W2);
  r.upperOccupied = await rich();
  await page.mouse.down({ button: 'left' }); await sleep(30); await page.mouse.up({ button: 'left' }); await sleep(150);
  r.afterOccupiedClick = await rich();
  // Slightly off-centre on an occupied storey is still rejected as occupied.
  await page.evaluate(async (w) => { await window.__t1.aim(w.mid[0] + 0.12, w.base + 2.0, w.mid[1]); }, W2);
  r.offsetOccupied = await rich();
  // A separate ladder on storey 2 far to the side (not overlapping below) is normal.
  await page.evaluate(async (w) => { await window.__t1.aim(w.mid[0] + 0.95, w.base + 1.7, w.mid[1]); }, W2);
  r.sidePreview = await rich();
  // Zone continuity: just below and above the join between ladder 1 and 2.
  r.zoneJoin = await page.evaluate((w) => {
    const isl = window.__island, recs = isl.deploy.placed.filter((l) => l.type === 'ladder');
    const a = recs[0], b = recs[1];
    const probe = (y) => { isl.warp(a.x, a.z + 0.3); isl.player.pos.y = y; return null; };
    const out = {};
    for (const [name, y] of [['belowJoin', a.base + 3.049], ['atJoin', a.base + 3.05], ['aboveJoin', a.base + 3.051], ['upperMid', a.base + 4.5]]) {
      isl.warp(a.x, a.z - 0.3); isl.player.pos.y = y;
      out[name] = isl.deploy.ladderActive;
    }
    return out;
  }, W1);
  if (process.env.DEBUG) console.log(JSON.stringify(r, null, 1));
  const B = r.beforeFirst, F = r.afterFirst, U = r.upperPreview, A = r.afterSecond, T = r.thirdPreview, TH = r.afterThird, LO = r.lowerOccupied, UO = r.upperOccupied, OC = r.afterOccupiedClick, OF = r.offsetOccupied, SP = r.sidePreview, OPB = r.offsetPreviewBefore;
  check('three-storey wall built (foundation + 3 wall pieces) and ladder equipped in gameplay', r.setup.pieces === 4 && r.equipped.vm === 'ladder' && r.setup.mode === null && W2.base > W1.base + 2.99 && W3.base > W2.base + 2.99);
  check('first ladder places normally with a real click on storey 1', B.preview && B.preview.valid && near(B.preview.base, W1.base + 0.04, 1e-6) && F.placed.length === 1 && F.count === 4 && near(F.placed[0].base, W1.base + 0.04, 1e-6));
  check('aiming at the storey directly above shows a valid green ladder preview continuing from the lower ladder top', U.preview && U.preview.type === 'ladder' && U.preview.valid === true && U.preview.reason === null && U.ghostVisible && U.ghostHex === '#3dff88' && near(U.preview.base, F.placed[0].base + 3.05, 1e-6) && near(U.preview.x, F.placed[0].x, 1e-6) && near(U.preview.z, F.placed[0].z, 1e-6));
  check('real click places the second ladder directly above the first, aligned on x/z and starting exactly at its top; ladder count drops 4 to 3', A.placed.length === 2 && A.count === 3 && A.placed[1].type === 'ladder' && A.placed[1].hostId === W2.id && near(A.placed[1].base, A.placed[0].base + 3.05, 1e-6) && near(A.placed[1].x, A.placed[0].x, 1e-6) && near(A.placed[1].z, A.placed[0].z, 1e-6) && near(A.placed[1].yaw, A.placed[0].yaw, 1e-9) && near(A.placed[1].groupY, A.placed[1].base, 1e-9));
  check('the same stacking works again for a third storey ladder', T.preview && T.preview.valid && near(T.preview.base, A.placed[1].base + 3.05, 1e-6) && TH.placed.length === 3 && TH.count === 2 && near(TH.placed[2].base, TH.placed[1].base + 3.05, 1e-6) && near(TH.placed[2].x, TH.placed[0].x, 1e-6));
  check('aiming at a ladder already occupying the aimed storey is still rejected as occupied (lower and upper) and costs nothing', LO.preview && LO.preview.valid === false && LO.preview.reason === 'occupied' && UO.preview && UO.preview.valid === false && UO.preview.reason === 'occupied' && OC.placed.length === 3 && OC.count === 2);
  check('aiming slightly off-centre at the upper storey above the lower ladder still previews a valid ladder directly above it', OPB.preview && OPB.preview.valid === true && near(OPB.preview.base, F.placed[0].base + 3.05, 1e-6) && near(OPB.preview.x, F.placed[0].x, 1e-6) && near(OPB.preview.z, F.placed[0].z, 1e-6) && OPB.ghostHex === '#3dff88');
  check('aiming slightly off-centre at an already-occupied upper ladder stays red/occupied and rejects placement', OF.preview && OF.preview.valid === false && OF.preview.reason === 'occupied' && near(OF.preview.x, F.placed[0].x, 1e-6));
  check('a non-overlapping ladder far to the side on the upper storey still anchors at that wall face bottom', SP.preview && SP.preview.valid === true && near(SP.preview.base, W2.base + 0.04, 1e-6) && SP.preview.x > 0.5);
  check('movement zone is continuous across the join: active just below, at and above the seam between stacked ladders', r.zoneJoin.belowJoin && r.zoneJoin.atJoin && r.zoneJoin.aboveJoin && r.zoneJoin.upperMid && r.zoneJoin.aboveJoin.id === A.placed[1].id);
  check('no page errors', errs.length === 0);
  if (errs.length) console.log('ERRORS', errs.slice(0, 5));
  console.log(fails === 0 ? 'ALL PASS' : 'FAILED ' + fails + ' check(s)');
  process.exitCode = fails ? 1 : 0;
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
