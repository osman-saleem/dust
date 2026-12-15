// Todo task 1 verification: L/U stairs seat ON TOP of a support and look like
// the plank-and-rail references.
//   - wheel lists both pieces, R-release selection works for each
//   - candidates are support tops (never foundation edges): aiming on a
//     foundation or floor yields slot.sup, and a plain 'stairs' still gets
//     edge slots
//   - placement: base = support top, top tread = seat + WALL_H (the next floor
//     slab's surface), six one-riser steps, landing pad, L turns 90 deg off the
//     pad, U doubles back in a parallel lane; the piece is centred on the aim
//   - the stair climbs through a floor slab (opening), not in conflict with it
//   - walking: up flight A onto the pad on both pieces, then up the second
//     flight to seat + WALL_H
//   - look: piece meshes are thin treads on two inclined rails per flight plus
//     a landing slab — no solid column from the seat upward
//   - removing the support removes the seated stairs with it
//   - screenshots: task1_wide.png, task1_l.png, task1_u.png
// Site: scanned around the cabin with the game's own placement rules (no
// trunk/boulder in the footprint, cabin clear); the foundation sinks into
// any hill, so no flat-ground precondition applies. Never assumes a
// direction, every camera and yaw derives from the placed pieces.
const puppeteer = require('puppeteer-core');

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
    headless: 'new',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 30000 });
  await sleep(300);

  const cam = async (pos, tgt) => {
    await page.evaluate((pos, tgt) => {
      const isl = window.__island;
      isl.warp(pos[0], pos[1]);
      isl.player.pos.y = pos[2];
      isl.setYaw(Math.atan2(-(tgt[0] - pos[0]), -(tgt[1] - pos[1])));
      isl.setPitch(Math.atan2(tgt[2] - pos[2], Math.hypot(tgt[0] - pos[0], tgt[1] - pos[1])));
      isl.tick(1 / 60);
      // tick() snaps player.y back to the ground, so updatePlayer would leave
      // the render camera at a different pose than the view we computed. The
      // probe steps the world by hand (no RAF tick), so pin the camera here.
      isl.camera.position.set(pos[0], pos[2], pos[1]);
      isl.camera.lookAt(tgt[0], tgt[2], tgt[1]);
      isl.camera.updateMatrixWorld(true);
    }, pos, tgt);
    await sleep(250);
  };

  // ---- A. the wheel carries both pieces --------------------------------------
  let s = await page.evaluate(() => {
    const wedges = [...document.querySelectorAll('#radial .wedge')];
    return { count: wedges.length, names: wedges.map((w) => w.textContent) };
  });
  check('wheel still has 10 wedges', s.count === 10);
  check('L Stairs is wedge 8 and U Stairs is wedge 9',
    s.names[8] === 'L Stairs' && s.names[9] === 'U Stairs');

  s = await page.evaluate(() => {
    window.__island.inventory.selectHotbar(1);
    return window.__island.build.mode;
  });
  check('plan enters build mode', s === 'build');

  // ---- B. R-release selection on the two wedges ------------------------------
  const unlock = async () => {
    await page.evaluate(() => document.exitPointerLock());
    await sleep(80);
  };
  await page.evaluate(() => window.__island.build.setPiece('foundation_sq'));
  await page.evaluate(() => window.__island.build.openRadial());
  await sleep(100);
  const geo = await page.evaluate(() => {
    const r = document.getElementById('radial').getBoundingClientRect();
    const wedges = [...document.getElementById('radial').children].map((w) => {
      const b = w.getBoundingClientRect();
      return { idx: +w.dataset.idx, cx: b.left + b.width / 2, cy: b.top + b.height / 2 };
    });
    const hitAt = (x, y) => {
      const el = document.elementFromPoint(x, y);
      const w = el && el.closest ? el.closest('.wedge') : null;
      return w ? +w.dataset.idx : -1;
    };
    const centreOk = wedges.every((w) => hitAt(w.cx, w.cy) === w.idx);
    window.__island.build.closeRadial(false);
    return { wedges, centreOk };
  });
  check('every wedge centre resolves to its own wedge (no ambiguous hit)', geo.centreOk);

  for (const [idx, id] of [[8, 'l_stairs'], [9, 'u_stairs']]) {
    await unlock();
    await page.mouse.move(geo.wedges[idx].cx, geo.wedges[idx].cy);
    await page.keyboard.down('KeyR');
    await sleep(120);
    const hi = await page.evaluate(() => ({
      open: window.__island.build.radialOpen, hi: window.__island.build.radialHi,
    }));
    check('cursor on wedge ' + idx + ' highlights it', hi.open === true && hi.hi === idx);
    await page.keyboard.up('KeyR');
    await sleep(120);
    const piece = await page.evaluate(() => ({
      open: window.__island.build.radialOpen,
      piece: window.__island.build.selectedPiece,
    }));
    check('releasing R on wedge ' + idx + ' selects ' + id,
      piece.open === false && piece.piece === id);
  }

  // ---- C. two-storey site ------------------------------------------------------
  // The foundation is a box that sinks into the hill, so its top is flat on
  // any slope; the only real preconditions are the game's own conflict rules.
  // Scan around the cabin and let validate() answer, with the player parked
  // far away so 'you are standing there' never fires mid-scan.
  const site = await page.evaluate(() => {
    const isl = window.__island;
    const b = isl.build;
    isl.warp(isl.cabin.x + 70, isl.cabin.z + 70);
    const clear = (x, z) => {
      for (const t of isl.trees) {
        if (t.state !== 'alive') continue;
        const dx = t.col.x - x, dz = t.col.z - z;
        if (dx * dx + dz * dz < 16) return false;
      }
      for (const r of isl.boulderPositions) {
        const dx = r.x - x, dz = r.z - z;
        if (dx * dx + dz * dz < 16) return false;
      }
      return Math.hypot(x - isl.cabin.x, z - isl.cabin.z) >= 8;
    };
    for (let r = 10; r <= 60; r += 2) {
      for (let a = 0; a < Math.PI * 2; a += Math.PI / 24) {
        const x = Math.round(Math.cos(a) * r * 2) / 2, z = Math.round(Math.sin(a) * r * 2) / 2;
        if (!clear(x, z)) continue;
        if (b.validate({ type: 'foundation_sq', x, z, yaw: 0 }).ok) return { x, z };
      }
    }
    return null;
  });
  check('found a buildable site', !!site);
  if (!site) { await browser.close(); console.log('NO SITE'); process.exit(1); }

  const placed = await page.evaluate((sx, sz) => {
    const isl = window.__island;
    const b = isl.build;
    isl.warp(sx + 14, sz + 14); // keep the player clear of conflict checks
    isl.setYaw(0); isl.setPitch(-0.25);
    const f = b.placeAt('foundation_sq', { type: 'foundation_sq', x: sx, z: sz, yaw: 0 });
    if (!f.ok) return { ok: false, why: f.reason };
    return { ok: true, f0: { id: f.piece.id, top: f.piece.maxY } };
  }, site.x, site.z);
  check('foundation placed', placed.ok);
  if (!placed.ok) { await browser.close(); console.log('NO SITE'); process.exit(1); }

  // ---- D. candidates: support tops only ----------------------------------------
  s = await page.evaluate((fx, fz, f0Id) => {
    const isl = window.__island;
    const b = isl.build;
    b.setPiece('l_stairs');
    const atCentre = b.socketsAt(fx, fz);
    const edgeMid = [fx, fz - 1.5];
    const atEdge = b.socketsAt(edgeMid[0], edgeMid[1]);
    const offSite = b.socketsAt(fx + 8, fz + 8);
    const offAny = b.socketsAt(fx + 20, fz + 20);
    return {
      nCentre: atCentre.length,
      supCentre: atCentre.every((c) => c.slot.sup != null && c.slot.fid == null),
      supIsF0: atCentre.some((c) => c.slot.sup === f0Id && c.ok),
      snapIsTop: atCentre.some((c) => c.snap),
      nEdge: atEdge.filter((c) => c.slot.fid != null).length,
      nOff: offSite.length + offAny.length,
      cands: atCentre.map((c) => ({ sup: c.slot.sup, ok: c.ok, snap: c.snap, y: c.slot.yaw })),
    };
  }, site.x, site.z, placed.f0.id);
  check('L stairs offers support-top slots only (no foundation edges)',
    s.nCentre >= 1 && s.supCentre && s.nEdge === 0);
  check('the support under the aim is offered and validated', s.supIsF0);
  check('the highest surface under the aim outranks the stack below', s.snapIsTop);
  check('L/U stairs offer nothing off a support', s.nOff === 0);

  // ---- E. place L on the foundation top, geometry ------------------------------
  const geomL = await page.evaluate((fx, fz, f0Id) => {
    const isl = window.__island;
    const b = isl.build;
    b.setPiece('l_stairs');
    const c = b.socketsAt(fx, fz).find((x) => x.ok && x.slot.sup === f0Id);
    if (!c) return null;
    const placed = b.placeAt('l_stairs', c.slot);
    if (!placed.ok) return { err: placed.reason };
    const d = placed.piece.d;
    const PI = Math.PI;
    const nA = Math.ceil(d.n / 2);
    const tops = d.treads.map((t) => t.top);
    const diffs = d.treads.slice(1).map((t, i) => t.top - d.treads[i].top);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const q of d.polys) for (const [px, pz] of q) {
      if (px < minX) minX = px; if (px > maxX) maxX = px;
      if (pz < minZ) minZ = pz; if (pz > maxZ) maxZ = pz;
    }
    return {
      base: d.base, maxY: d.maxY,
      sup: d.sup, treadCount: d.treads.length, n: d.n,
      firstTop: tops[0], lastTop: tops[tops.length - 1],
      diffs, padTop: d.land.top,
      flights: d.flights.length, polys: d.polys.length,
      bYaw: ((d.treads[nA].yaw - d.yaw + PI) % (2 * PI) - PI),
      centred: Math.abs((minX + maxX) / 2 - fx) < 1e-6 &&
               Math.abs((minZ + maxZ) / 2 - fz) < 1e-6,
    };
  }, site.x, site.z, placed.f0.id);
  check('L placed on the foundation top', geomL && !geomL.err && geomL.sup === placed.f0.id);
  const lOK = geomL && !geomL.err;
  if (!lOK) console.log('  L placement err: ' + (geomL && geomL.err));
  check('climb base = support top, top tread = seat + WALL_H',
    lOK && Math.abs(geomL.base - placed.f0.top) < 1e-6 &&
    Math.abs(geomL.maxY - (placed.f0.top + 3)) < 1e-6);
  check('six treads, each exactly one 0.5 m riser',
    lOK && geomL.treadCount === 6 && geomL.n === 6 &&
    geomL.diffs.every((x) => Math.abs(x - 0.5) < 1e-6));
  check('first tread half a riser above the seat, last a full WALL_H',
    lOK && Math.abs(geomL.firstTop - (placed.f0.top + 0.5)) < 1e-6 &&
    Math.abs(geomL.lastTop - (placed.f0.top + 3)) < 1e-6);
  check('landing pad one step above the last flight-A tread',
    lOK && Math.abs(geomL.padTop - (placed.f0.top + 1.5)) < 1e-6);
  check('two stringer flights and three footprint rects',
    lOK && geomL.flights === 2 && geomL.polys === 3);
  check('L flight B turns 90 degrees off the pad', lOK && Math.abs(Math.abs(geomL.bYaw) - Math.PI / 2) < 1e-6);
  check('the piece is centred on the aim point', lOK && geomL.centred === true);

  // ---- E2. walk the L stairs before the slab covers the ground floor -----------
  // Flight A climbs along local +Z; stand on the foundation top just behind
  // the seat and walk forward. Flight B leaves the pad along yaw+90 deg, so
  // stand on its first tread and face that way.
  const walkL = await page.evaluate((fx, fz) => {
    const isl = window.__island;
    const b = isl.build;
    const dL = b.pieces.find((p) => p.type === 'l_stairs').d;
    const vC = [Math.sin(dL.yaw), Math.cos(dL.yaw)];
    // Player forward is (-sin yaw, -cos yaw), so facing yaw+PI walks along
    // local +Z — up the climb. Start on the support top one tread short.
    isl.warp(fx - 1.2 * vC[0], fz - 1.2 * vC[1]);
    isl.setYaw(dL.yaw + Math.PI);
    isl.keys.KeyW = true;
    let ticks = 0;
    while (ticks < 240 && isl.player.pos.y < dL.land.top - 0.02) { isl.tick(1 / 60); ticks++; }
    const padY = isl.player.pos.y;
    const start = { x: +isl.player.pos.x.toFixed(2), z: +isl.player.pos.z.toFixed(2) };
    isl.warp(dL.treads[3].x, dL.treads[3].z);
    isl.player.pos.y = dL.treads[3].top + 1e-3;
    isl.setYaw(dL.yaw + Math.PI + Math.PI / 2);
    ticks = 0;
    while (ticks < 240 && isl.player.pos.y < dL.maxY - 0.02) { isl.tick(1 / 60); ticks++; }
    isl.keys.KeyW = false;
    return { padY, topY: isl.player.pos.y, start };
  }, site.x, site.z);
  console.log('  L walk diag: ' + JSON.stringify(walkL));
  check('walked up the L flight A onto its pad', walkL.padY >= placed.f0.top + 1.5 - 0.02);
  check('walked up the L flight B to seat + WALL_H', walkL.topY >= placed.f0.top + 3 - 0.02);

  // ---- K1. look: the L on its foundation, before any slab covers it ------------
  // The slab F2 seats on top lies above the climb, so the reference-comparison
  // shot has to be taken now or the treads hide under the floor.
  await page.evaluate(() => {
    window.__island.setDayTime(0.28); // morning light, like the references
    window.__island.build.exitBuild();
  });
  await sleep(3200); // let refusal toasts fade
  // Raised three-quarter diagonal from the seat side: both flights, the pad
  // and the foundation all read, matching the reference pictures' style.
  const vL = await page.evaluate(() => {
    const isl = window.__island;
    const dL = isl.build.pieces.find((p) => p.type === 'l_stairs').d;
    const a = Math.PI / 4;
    const px = dL.land.x + Math.sin(a) * 4.3, pz = dL.land.z + Math.cos(a) * 4.3;
    return {
      pos: [px, pz, Math.max(isl.sampleTerrain(px, pz) + 2.4, dL.land.top + 2.4)],
      tgt: [dL.land.x, dL.land.z, dL.land.top - 0.2],
    };
  });
  await cam(vL.pos, vL.tgt);
  await page.screenshot({ path: OUT + '\\task1_l.png' });

  // ---- F2. the floor slab opens around the seated L stairs ---------------------
  const fl = await page.evaluate((fx, fz, f0Id) => {
    const b = window.__island.build;
    const r = b.placeAt('floor_sq', { type: 'floor_sq', fid: f0Id });
    return r.ok ? { id: r.piece.id, top: r.piece.maxY } : { err: r.reason };
  }, site.x, site.z, placed.f0.id);
  check('floor slab seats one wall height above the foundation top, opening around the L stairs',
    !!fl.id && Math.abs(fl.top - (placed.f0.top + 3)) < 1e-6);
  if (!fl.id) { await browser.close(); console.log('NO FLOOR: ' + fl.err); process.exit(1); }

  // ---- F. seat the U on a second foundation beside the first --------------------
  // The L's footprint fills the 3x3 slab around the aim (the game rejects a U
  // there with "overlaps another piece"), so the U gets its own stack: an
  // edge-flush foundation next to the first, with the U on its top.
  const f1 = await page.evaluate((fx, fz) => {
    const isl = window.__island;
    const b = isl.build;
    // Player out of the way so placement isn't blocked by "standing there".
    isl.warp(fx + 12, fz - 12);
    // Seat the U climbing along +X, away from the L stack: slots derive the
    // climb from viewYaw() = atan2(camera forward.z, forward.x), and facing
    // yaw PI puts the camera forward at +Z, hence viewYaw +PI/2 and climb
    // +PI/2 — at climb 0 the U's 3 m-wide landing pad reaches back over the
    // L's footprint ("overlaps another piece"). The +0.3 keeps viewYaw clear
    // of the quarter-turn rounding boundary.
    isl.setYaw(Math.PI + 0.3);
    isl.tick(1 / 60); // sync the camera matrix viewYaw() reads
    const offs = [[3, 0], [-3, 0], [0, 3], [0, -3], [6, 0], [-6, 0],
                  [0, 6], [0, -6], [3, 3], [-3, -3], [4.5, 4.5], [-4.5, -4.5]];
    for (const [ox, oz] of offs) {
      const r = b.placeAt('foundation_sq', { type: 'foundation_sq', x: fx + ox, z: fz + oz, yaw: 0 });
      if (r.ok) return { id: r.piece.id, x: fx + ox, z: fz + oz, top: r.piece.maxY };
    }
    return null;
  }, site.x, site.z);
  check('a second foundation seats beside the first', !!f1);
  if (!f1) { await browser.close(); console.log('NO SECOND FOUNDATION'); process.exit(1); }

  const geomU = await page.evaluate((f1x, f1z, f1Id) => {
    const isl = window.__island;
    const b = isl.build;
    b.setPiece('u_stairs');
    const slots = b.socketsAt(f1x, f1z);
    const c = slots.find((x) => x.ok && x.slot.sup === f1Id);
    if (!c) {
      const rect = (p) => p.map((v) => [+v[0].toFixed(2), +v[1].toFixed(2)]);
      return {
        diag: true,
        slots: slots.map((s) => ({
          ok: s.ok, reason: s.reason, sup: s.slot.sup, snap: s.snap,
          x: +s.slot.x.toFixed(2), z: +s.slot.z.toFixed(2),
        })),
        pieces: b.pieces.map((p) => ({
          t: p.type, sup: p.d && p.d.sup,
          polys: p.d && p.d.polys ? p.d.polys.map(rect)
            : p.d && p.d.poly ? [rect(p.d.poly)] : null,
        })),
        uYaw: slots[0] && +slots[0].slot.yaw.toFixed(3),
      };
    }
    const placed = b.placeAt('u_stairs', c.slot);
    if (!placed.ok) return { err: placed.reason };
    const d = placed.piece.d;
    const PI = Math.PI;
    const nA = Math.ceil(d.n / 2);
    const diffs = d.treads.slice(1).map((t, i) => t.top - d.treads[i].top);
    const toLocal = (x, z) => {
      const cs = Math.cos(d.yaw), sn = Math.sin(d.yaw);
      const dx = x - d.x, dz = z - d.z;
      return { lx: dx * cs - dz * sn, lz: dx * sn + dz * cs };
    };
    return {
      base: d.base, maxY: d.maxY, sup: d.sup,
      treadCount: d.treads.length, diffs,
      padTop: d.land.top, padHx: d.land.hx,
      laneLx: toLocal(d.treads[nA].x, d.treads[nA].z).lx,
      laneBack: d.treads[nA].top < d.treads[nA + 1].top,
      flights: d.flights.length, polys: d.polys.length,
    };
  }, f1.x, f1.z, f1.id);
  check('U seats on a second foundation top (support top, not an edge)',
    geomU && geomU.sup === f1.id);
  if (!geomU || geomU.diag) {
    console.log('U SLOT DIAG: ' + JSON.stringify(geomU));
    await browser.close();
    process.exit(1);
  }
  const uOK = geomU && !geomU.err;
  check('U climb: base = support top, top tread = top + WALL_H',
    uOK && Math.abs(geomU.base - f1.top) < 1e-6 &&
    Math.abs(geomU.maxY - (f1.top + 3)) < 1e-6);
  check('U six one-riser treads, pad spans both lanes',
    uOK && geomU.treadCount === 6 &&
    geomU.diffs.every((x) => Math.abs(x - 0.5) < 1e-6) && geomU.padHx === 1.2);
  check('U flight B doubles back one stair width, parallel to flight A',
    uOK && Math.abs(geomU.laneLx - 1.2) < 1e-6 && geomU.laneBack === true &&
    geomU.flights === 2 && geomU.polys === 3);

  // ---- G. the slab is an opening, not a conflict --------------------------------
  s = await page.evaluate(() => {
    const isl = window.__island;
    const b = isl.build;
    const floor = b.pieces.find((p) => p.type === 'floor_sq');
    const l = b.pieces.find((p) => p.type === 'l_stairs');
    return {
      floorAlive: !!floor,
      stairTop: +l.d.maxY.toFixed(3), floorTop: +floor.maxY.toFixed(3),
      pieces: b.pieces.length,
    };
  });
  check('stairs end at the slab surface and coexist with it',
    s.floorAlive && Math.abs(s.stairTop - s.floorTop) < 0.05 && s.pieces === 5);

  // ---- H. walking the U stairs ----------------------------------------------------
  // The U sits on the second-floor slab: stand on the slab just behind the
  // seat, walk up flight A to the pad, then take the switchback lane. Flight B
  // runs back toward the seat while climbing, so face opposite the seat axis.
  const walkU = await page.evaluate((f1x, f1z) => {
    const isl = window.__island;
    const b = isl.build;
    const dU = b.pieces.find((p) => p.type === 'u_stairs').d;
    const vC = [Math.sin(dU.yaw), Math.cos(dU.yaw)];
    // Forward = (-sin yaw, -cos yaw): face yaw+PI to walk along local +Z,
    // up flight A from the support top 1.4 m behind the seat (just clear of
    // the first tread, since the footprint bbox spans +-1.35 m around it).
    isl.warp(f1x - 1.4 * vC[0], f1z - 1.4 * vC[1]);
    isl.setYaw(dU.yaw + Math.PI);
    isl.keys.KeyW = true;
    let ticks = 0;
    while (ticks < 240 && isl.player.pos.y < dU.land.top - 0.02) { isl.tick(1 / 60); ticks++; }
    const padY = isl.player.pos.y;
    const start = { x: +isl.player.pos.x.toFixed(2), z: +isl.player.pos.z.toFixed(2) };
    // Flight B climbs back toward the seat: travel local -Z, so face yaw.
    isl.warp(dU.treads[3].x, dU.treads[3].z);
    isl.player.pos.y = dU.treads[3].top + 1e-3;
    isl.setYaw(dU.yaw);
    ticks = 0;
    while (ticks < 240 && isl.player.pos.y < dU.maxY - 0.02) { isl.tick(1 / 60); ticks++; }
    isl.keys.KeyW = false;
    return { padY, topY: isl.player.pos.y, start };
  }, f1.x, f1.z);
  console.log('  U walk diag: ' + JSON.stringify(walkU));
  check('walked up the U flight A onto its pad', walkU.padY >= f1.top + 1.5 - 0.02);
  check('walked up the U lane to support top + WALL_H', walkU.topY >= f1.top + 3 - 0.02);

  // ---- I. look: thin planks on rails, no solid column ---------------------------
  const look = await page.evaluate(() => {
    const isl = window.__island;
    const rep = (t) => {
      const p = isl.build.pieces.find((q) => q.type === t);
      if (!p) return null;
      const meshes = [];
      p.group.traverse((o) => {
        if (o.isMesh) meshes.push({ sy: o.scale.y, sz: o.scale.z, rx: o.rotation.x });
      });
      return {
        count: meshes.length,
        maxSy: +Math.max(...meshes.map((m) => m.sy)).toFixed(3),
        treads: meshes.filter((m) => Math.abs(m.sy - 0.09) < 1e-6).length,
        rails: meshes.filter((m) => m.sz > 1.5 && Math.abs(m.rx) > 1e-6).length,
        pads: meshes.filter((m) => Math.abs(m.sy - 0.08) < 1e-6).length,
      };
    };
    return { L: rep('l_stairs'), U: rep('u_stairs') };
  });
  check('L piece is thin treads + two stringers per flight + pad',
    look.L && look.L.count === 11 && look.L.treads === 6 && look.L.rails === 4 &&
    look.L.pads === 1 && look.L.maxSy <= 0.17);
  check('U piece is thin treads + two stringers per flight + pad',
    look.U && look.U.count === 11 && look.U.treads === 6 && look.U.rails === 4 &&
    look.U.pads === 1 && look.U.maxSy <= 0.17);

  // ---- J. plain stairs still hang off edges --------------------------------------
  s = await page.evaluate((fx, fz) => {
    const isl = window.__island;
    const b = isl.build;
    b.setPiece('stairs');
    const c = b.socketsAt(fx, fz - 1.5);
    b.setPiece('l_stairs');
    const noEdge = b.socketsAt(fx, fz - 1.5).every((x) => x.slot.sup != null);
    return { edgeCands: c.filter((x) => x.slot.fid != null).length, noEdge };
  }, site.x, site.z);
  check('plain stairs still snap to foundation edges', s.edgeCands >= 1);
  check('L/U still refuse edge slots after all placements', s.noEdge);

  // ---- K2. screenshots: both stacks, and the U on its own foundation ------------
  const views = await page.evaluate(() => {
    const isl = window.__island;
    const b = isl.build;
    const dL = b.pieces.find((p) => p.type === 'l_stairs').d;
    const dU = b.pieces.find((p) => p.type === 'u_stairs').d;
    const a = Math.PI / 4;
    const px = dU.land.x + Math.sin(a) * 4.3, pz = dU.land.z + Math.cos(a) * 4.3;
    const mid = [(dL.x + dU.x) / 2, (dL.z + dU.z) / 2];
    const mx = mid[0] + 6.5, mz = mid[1] + 6.5;
    return {
      u: {
        pos: [px, pz, Math.max(isl.sampleTerrain(px, pz) + 2.4, dU.land.top + 2.4)],
        tgt: [dU.land.x, dU.land.z, dU.land.top - 0.2],
      },
      wide: { pos: [mx, mz, Math.max(isl.sampleTerrain(mx, mz) + 6.5, dL.base + 5.5)], tgt: [mid[0], mid[1], dL.base + 1.2] },
    };
  });
  await cam(views.wide.pos, views.wide.tgt);
  await page.screenshot({ path: OUT + '\\task1_wide.png' });
  await cam(views.u.pos, views.u.tgt);
  await page.screenshot({ path: OUT + '\\task1_u.png' });

  // ---- L. removing a support removes only what sits on it -----------------------
  s = await page.evaluate((f0Id, f1Id) => {
    const b = window.__island.build;
    const ok0 = b.removePieceById(f0Id);
    const mid = { ok: ok0, count: b.count(), left: b.pieces.map((p) => p.type).sort().join(',') };
    const ok1 = b.removePieceById(f1Id);
    return { mid, ok1, count: b.count(), left: b.pieces.map((p) => p.type) };
  }, placed.f0.id, f1.id);
  check('removing the first foundation cascades floor + L only',
    s.mid.ok && s.mid.count === 2 && s.mid.left === 'foundation_sq,u_stairs');
  check('removing the second foundation leaves nothing',
    s.ok1 && s.count === 0 && s.left.length === 0);

  check('no page errors', errors.length === 0);
  if (errors.length) console.log(errors.join('\n'));

  await browser.close();
  console.log(failures === 0 ? 'TASK1 L/U STAIRS TESTS PASS' : failures + ' CHECK(S) FAILED');
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });