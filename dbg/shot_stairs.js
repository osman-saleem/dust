// Screenshot harness for the L/U stairs (task 2). Places a foundation, the
// stairs, and optionally the floor slab on top, then captures them from a
// south / east-profile / corner view so the bottom-step inset, the slope and
// the top-step-to-floor gap can be measured and eyeballed.
// Run: node dbg/shot_stairs.js <l|lf|u|uf>   (l/u = stairs only, f = floor on top)
//      expects http://localhost:8021 already serving
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const OUT = __dirname;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const kind = process.argv[2] || 'l';
  const piece = kind.startsWith('u') ? 'u_stairs' : 'l_stairs';
  const withFloor = kind.endsWith('f');
  const tag = kind;

  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 900, height: 620 });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 60000 });
  await sleep(300);
  // Dismiss the "Click anywhere to start" splash so it does not pollute shots.
  await page.mouse.click(450, 310);
  await sleep(400);

  const setup = await page.evaluate(async (piece, withFloor) => {
    const isl = window.__island, B = isl.build;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const lookDown = (x, z) => { isl.warp(x, z); isl.setPitch(-1.45); };
    const spinTo0 = async () => {
      const down = (code) => document.dispatchEvent(new KeyboardEvent('keydown', { code }));
      const up = (code) => document.dispatchEvent(new KeyboardEvent('keyup', { code }));
      for (let i = 0; i < 4; i++) {
        if (B.stairRot === 0) break;
        down('KeyR'); await sleep(40); up('KeyR'); await sleep(40);
      }
      return B.stairRot;
    };
    const res = {};
    B.clearAll();
    B.enterBuild();
    const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    if (!f.ok) return Object.assign(res, { err: 'foundation refused: ' + f.reason });
    const fId = f.piece.id, fTop = f.piece.d.maxY;

    // Place the stairs on the foundation top. L aims straight down from the
    // open corner notch; U's pad spans the tile width so its aim comes from
    // a free slab beside the foundation (same trick the probe uses).
    B.setPiece(piece);
    if (piece === 'l_stairs') {
      lookDown(0.8, -0.8);
      await sleep(200);
      await spinTo0();
      lookDown(0.8, -0.8);
      await sleep(200);
    } else {
      const ff = B.placeAt('floor_sq', { type: 'floor_sq', x: 4, z: 0, yaw: 0 });
      if (!ff.ok) return Object.assign(res, { err: 'aim slab refused: ' + ff.reason });
      window.__slab = ff.piece.id;
      const aimU = () => {
        isl.warp(3.0, 0.0);
        isl.setYaw(Math.PI / 2);
        const eye = isl.player.pos.y + 1.7;
        isl.setPitch(-Math.atan((eye - fTop) / 3.3));
      };
      aimU();
      await sleep(200);
      await spinTo0();
      aimU();
      await sleep(200);
    }
    const c = B.candidates;
    res.cands = c.length;
    const p = c.length ? B.placeAt(c[0].slot.type, c[0].slot) : { ok: false, reason: 'no candidates' };
    if (!p.ok) return Object.assign(res, { err: 'stairs refused: ' + p.reason });
    const d = p.piece.d;
    if (piece === 'u_stairs' && window.__slab != null) { B.removePieceById(window.__slab); window.__slab = null; }

    // The floor slab on top, seated on the foundation (fid slot).
    let fl = null;
    if (withFloor) {
      lookDown(0.8, -0.8);
      await sleep(200);
      B.setPiece('floor_sq');
      await sleep(200);
      const c2 = B.candidates;
      const q = c2.length ? B.placeAt(c2[0].slot.type, c2[0].slot) : { ok: false, reason: 'no floor candidates' };
      res.floorPlaced = q.ok === true;
      res.floorReason = q.reason;
      if (q.ok) fl = q.piece.d.top;
    }

    // Geometry numbers: inset of the first tread past the tile's south edge,
    // and the vertical gap between the top tread and the floor surface.
    const TILE = 1.5;
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (const q of d.polys)
      for (const [px, pz] of q) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (pz < minZ) minZ = pz;
        if (pz > maxZ) maxZ = pz;
      }
    const t0 = d.treads[0], tL = d.treads[d.treads.length - 1];
    res.geo = {
      yaw: p.piece.yaw, n: d.n, rise: d.rise, tread: d.tread,
      slopeDeg: +(Math.atan(d.rise / d.tread) * 180 / Math.PI).toFixed(1),
      firstTop: t0.top, lastTop: tL.top, base: d.base,
      foot: { x: [+minX.toFixed(2), +maxX.toFixed(2)], z: [+minZ.toFixed(2), +maxZ.toFixed(2)] },
      insetSouth: +(t0.z - d.tread / 2 - (0 - TILE)).toFixed(3),
      insetEast: +(TILE - (t0.x + d.tread / 2)).toFixed(3),
      topGap: fl != null ? +(fl - tL.top).toFixed(3) : null,
      lastTread: { x: +tL.x.toFixed(2), z: +tL.z.toFixed(2) },
      land: d.land ? { x: +d.land.x.toFixed(2), z: +d.land.z.toFixed(2), top: +d.land.top.toFixed(2) } : null,
    };
    return res;
  }, piece, withFloor);

  console.log('setup:', JSON.stringify(setup, null, 2));
  if (setup.err) { console.log('FAILED:', setup.err); await browser.close(); process.exit(1); }

  await page.evaluate(() => window.__island.build.exitBuild());
  // The island sits on a high plateau: ground-level cameras look up from far
  // below the piece. Float the camera at the foundation's height instead and
  // shoot quickly before gravity drags the body back down.
  const base = setup.geo.base;
  const views = [
    { name: tag + '_south', pos: [0, -4.8], dy: -0.5, yaw: Math.PI, pitch: 0.10 },
    { name: tag + '_east', pos: [5.0, -0.8], dy: -0.5, yaw: Math.PI / 2, pitch: 0.10 },
    { name: tag + '_corner', pos: [-4.4, -4.4], dy: 0.8, yaw: -Math.PI * 0.75, pitch: -0.12 },
  ];
  for (const v of views) {
    await page.evaluate((vv, base) => {
      const isl = window.__island;
      isl.warp(vv.pos[0], vv.pos[1]);
      isl.player.pos.y = base + vv.dy;
      isl.setYaw(vv.yaw);
      isl.setPitch(vv.pitch);
    }, v, base);
    await sleep(260);
    await page.screenshot({ path: OUT + '\\shot_' + v.name + '.png' });
    console.log('shot', v.name);
  }
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });