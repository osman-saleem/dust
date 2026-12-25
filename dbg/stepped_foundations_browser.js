'use strict';
// Real-Edge probe for stepped foundations (owner items 7 + 8), authored by the
// independent "building-test" author (task-12).
//
// What it drives, all through the real browser client:
//   1. A player places a free local square foundation on a real gentle hillside
//      in the deterministic island terrain, then looks at an adjacent snap edge:
//      level -> ghost offers the same-level join; look up -> +1.5 m; deliberately
//      look up at the low/downhill edge -> red invalid ghost with the shared
//      "too far off the ground for this step" reason (and the server refuses the
//      forged build:add over the real socket with build:rejected bad_ground_fit,
//      no materials consumed).
//   2. Place the legal +1.5 stepped foundation -> the authoritative room record
//      (observed on a second real browser client receiving the server's
//      build:add) has top = neighbour top + 1.5, mode step_up, step 1, server
//      derived poly/bottom.
//   3. On a steeper real slope, place a local foundation and look DOWN at the
//      downhill edge -> ghost offers the -1.5 m join; place it -> record has
//      top = neighbour top - 1.5, mode step_down, step -1.
//   4. Type the real `/basegen shed bt-seed` chat command on a real sloped site
//      -> the stamped world (observed on the second client + rendered by the
//      first) has 9 foundations on >=2 half-wall levels, adjacent differences
//      0 or 1.5 m, step walls on the lower tile rising 3 m (upper top + 1.5 m),
//      roofs at foundation top + wall height, and a door per level region.
//   5. Purposeful screenshots under dbg/stepped_*.png.
//
// Run from the repository root:
//   node dbg/stepped_foundations_browser.js                  (starts an in-process
//       server on an ephemeral 127.0.0.1 port; reads the real Room objects too)
//   $env:BASE_URL='http://127.0.0.1:8131'; node dbg/stepped_foundations_browser.js
//       (external isolated server; e.g. node server.js 8131 with its own
//       DUST_STATE_FILE; authoritative state is read from the second real
//       browser client's replicated server records).
// Never targets the owner's live 8021 unless BASE_URL explicitly says so.
const path = require('path');
const { createDustServer } = require('../server.js');
const { grantLegacyKit } = require('./probe_kit');
const terrain = require('../shared/terrain-height.js');
const P = require('../shared/building-pieces.js');
const puppeteer = require('./virtual_input');

const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
let BASE = String(process.env.BASE_URL || '').replace(/\/+$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(detail); } })()));
}
const near = (a, b, eps) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= (eps === undefined ? 1e-3 : eps);
const H = terrain.sampleTerrain;
const S = P.FOUNDATION_STEP;

// Real island sites (deterministic terrain). Verified offline against the same
// shared foundation rule the server uses:
//  GENTLE (-340,-250): local top ~253.16; -z edge +1.5 is a legal step_up;
//    +x edge is a legal same-level shared join AND a +1.5 high-step over ground
//    that is too low ("too far off the ground for this step").
//  MODERATE (-400,-252): local top ~246.60; +z edge -1.5 is a legal step_down.
//  BASEGEN (-314,-216): /basegen shed bt-seed stamps a stepped shed.
const GENTLE = { x: -340, z: -250, standZ: 6.3 };
const MODERATE = { x: -400, z: -252, standZ: 6.3 };
const BASEGEN = { x: -314, z: -216, style: 'shed', seed: 'bt-seed' };
const D = 7.2; // horizontal distance from the snap socket centre to the player (<= BUILD_REACH 8)

(async () => {
  let server = null, browser = null, room = null, roomName = '';
  try {
    if (!BASE) {
      server = createDustServer({ persistence: false });
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
      BASE = 'http://127.0.0.1:' + server.address().port;
    }
    console.log('BASE=' + BASE + (server ? ' (in-process isolated room server, persistence off)' : ' (external isolated server via BASE_URL)'));
    roomName = 'stepped_' + Date.now().toString(36) + '_' + Math.floor(Math.random() * 1e4).toString(36);
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });

    // ---- pages: owner (places / types / screenshots) + observer (sees server broadcasts) ----
    const page = await browser.newPage(); await page.setViewport({ width: 1440, height: 900 });
    const errs = []; page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    await page.goto(BASE + '/index.html?room=' + roomName + '&name=SteppedBuilder', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && __island.multiplayer && __island.multiplayer.online === true && __island.build && __island.chat', { timeout: 90000 });
    const obs = await browser.newPage(); await obs.setViewport({ width: 1280, height: 720 });
    const obsErrs = []; obs.on('console', (m) => { if (m.type() === 'error') obsErrs.push(m.text()); }); obs.on('pageerror', (e) => obsErrs.push('PAGEERROR ' + e.message));
    await obs.goto(BASE + '/index.html?room=' + roomName + '&name=SteppedObserver', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await obs.waitForFunction('window.__island && __island.multiplayer && __island.multiplayer.online === true && __island.build', { timeout: 90000 });
    await sleep(500);
    await page.bringToFront();
    await page.evaluate(() => { const o = document.getElementById('overlay'); if (o) o.style.display = 'none'; });
    await page.mouse.click(720, 450); await sleep(450);
    await page.evaluate(() => { const o = document.getElementById('overlay'); if (o) o.style.display = 'none'; });
    await grantLegacyKit(page, [[24, 'build_plan', 1], [25, 'wood', 4000]]);
    const ownerId = await page.evaluate(() => __island.multiplayer.id);
    const observerId = await obs.evaluate(() => __island.multiplayer.id);
    if (server) room = server.dustRooms.get(roomName) || null;
    const kit = await page.evaluate(() => { const s = __island.inventory.slots; return { plan: s.filter((x) => x && x.id === 'build_plan').reduce((n, x) => n + x.count, 0), wood: s.filter((x) => x && x.id === 'wood').reduce((n, x) => n + x.count, 0) }; });
    check('two real Edge clients are online in the same fresh room; owner has the probe kit (build_plan x1 + 4000 wood) synced to the server profile',
      !!ownerId && !!observerId && ownerId !== observerId && kit.plan === 1 && kit.wood === 4000 && (server ? !!room : true),
      { ownerId, observerId, kit, room: server ? !!room : 'external' });

    // ---- page helpers ---------------------------------------------------------
    const ev = (fn, arg) => page.evaluate(fn, arg);
    const oev = (fn, arg) => obs.evaluate(fn, arg);
    async function poll(fn, timeout = 9000, interval = 120) {
      const t0 = Date.now(); let last = null;
      while (Date.now() - t0 < timeout) { try { last = await fn(); } catch (e) { last = null; } if (last) return last; await sleep(interval); }
      return last;
    }
    const obsPieces = (owner) => oev((ownerId) => {
      const B = __island.build;
      return B.pieces.filter((p) => p.netOwner === ownerId).map((p) => ({ uid: p.netUid, nid: p.netNid, owner: p.netOwner, type: p.type, tier: p.tier, d: p.d, maxY: p.maxY, id: p.id,
        meshes: (p.meshes || []).length, children: p.group ? p.group.children.length : 0, inScene: !!(p.group && p.group.parent) }));
    }, owner);
    const obsDeploys = (owner) => oev((ownerId) => {
      const Dp = __island.deploy;
      return (Dp.placed || []).filter((r) => r.netOwner === ownerId).map((r) => ({ uid: r.netUid, nid: r.netNid, type: r.type,
        base: r.base != null ? r.base : (r.data && r.data.base), host: r.hostId != null ? r.hostId : (r.data && r.data.hostNid) }));
    }, owner);
    const ownerFounds = () => ev(() => {
      const I = __island, B = I.build, id = I.multiplayer.id;
      return B.pieces.filter((p) => p.netOwner === id && (p.type === 'foundation_sq' || p.type === 'foundation_tri')).map((p) => ({ id: p.id, uid: p.netUid, nid: p.netNid, type: p.type, d: p.d, maxY: p.maxY, netOwner: p.netOwner }));
    });
    const roomState = () => (room ? [...room.world.builds.values()].map((b) => ({ uid: b.uid, owner: b.owner, nid: b.nid, type: b.type, d: b.d })) : null);
    const invState = () => ev(() => { const s = __island.inventory.slots; return { wood: s.filter((x) => x && x.id === 'wood').reduce((n, x) => n + x.count, 0), plan: s.filter((x) => x && x.id === 'build_plan').reduce((n, x) => n + x.count, 0) }; });

    // Aim at a ground point from a standing spot (free foundation placement / /basegen).
    async function aimGround(sx, sz, tx, tz) {
      return ev(async ({ sx, sz, tx, tz }) => {
        const I = __island, B = I.build, wait = (ms) => new Promise((r) => setTimeout(r, ms));
        I.warp(sx, sz); I.tick(0.001); I.multiplayer.syncNow(); await wait(280);
        I.camera.updateMatrixWorld(true);
        const c = I.camera.position, gy = I.groundAt(tx, tz), dx = tx - c.x, dy = gy - c.y, dz = tz - c.z;
        I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
        I.tick(0.001); I.camera.updateMatrixWorld(true); I.multiplayer.syncNow();
        await wait(700);
        const c0 = B.candidates[0], g = B.ghost && B.ghost.children[0], bar = document.getElementById('buildbar');
        return { eye: I.camera.position.toArray(), pos: I.player.pos.toArray(), yaw: I.yaw, pitch: I.pitch,
          c0: c0 ? { ok: c0.ok, reason: c0.reason || '', snap: !!c0.snap, step: c0.step, top: c0.d && c0.d.top, x: c0.d && c0.d.x, z: c0.d && c0.d.z, yaw: c0.d && c0.d.yaw, poly: c0.d && c0.d.poly, d: c0.d } : null,
          ghost: g ? { color: g.material && g.material.color ? g.material.color.getHex() : null, x: g.position.x, y: g.position.y, z: g.position.z } : null,
          bar: bar ? bar.textContent.slice(0, 180) : '', pieces: B.pieces.length };
      }, { sx, sz, tx, tz });
    }
    // Aim the real view ray at an existing foundation's edge socket from D metres
    // outside it, with the ray at the snap point (M) `delta` above the neighbour
    // top T: delta 0 = level, +1.8 = looking up (gaze +1), -1.8 = looking down (gaze -1).
    async function aimSocket(fid, nx, nz, delta) {
      return ev(async ({ fid, nx, nz, delta, D }) => {
        const I = __island, B = I.build, wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const f = B.pieces.find((p) => p.id === fid);
        if (!f) return { error: 'no-piece' };
        const edges = polyEdges(foundationPoly(f.type, f.x, f.z, f.yaw));
        let e = null; for (const ed of edges) if (ed.n[0] * nx + ed.n[1] * nz > 0.9) { e = ed; break; }
        if (!e) return { error: 'no-edge' };
        const M = e.mid, N = e.n, C = [M[0] + N[0] * 1.5, M[1] + N[1] * 1.5];
        const px = C[0] + N[0] * D, pz = C[1] + N[1] * D;
        I.warp(px, pz); I.tick(0.001); I.multiplayer.syncNow(); await wait(280);
        I.camera.updateMatrixWorld(true);
        const eye = I.camera.position;
        const depthM = D + 1.5, targetY = f.maxY + delta;
        const yaw = Math.atan2(N[0], N[1]);
        const pitch = Math.atan2(targetY - eye.y, depthM);
        I.setYaw(yaw); I.setPitch(pitch); I.tick(0.001); I.camera.updateMatrixWorld(true); I.multiplayer.syncNow();
        await wait(750);
        const c0 = B.candidates[0], g = B.ghost && B.ghost.children[0], bar = document.getElementById('buildbar');
        const rayAt = (sx, sz) => { const fl = Math.hypot(N[0], N[1]); const fx = -N[0] / fl, fz = -N[1] / fl; const depth = (sx - eye.x) * fx + (sz - eye.z) * fz; const slope = (targetY - eye.y) / depthM; return { depth, y: eye.y + slope * depth }; };
        const rc = rayAt(C[0], C[1]), rm = rayAt(M[0], M[1]);
        return { eye: eye.toArray(), pos: I.player.pos.toArray(), yaw: I.yaw, pitch: I.pitch,
          target: { fCenter: [f.x, f.z], fYaw: f.yaw, fTop: f.maxY, M, N, C, px, pz, Mx: M[0], Mz: M[1], Cx: C[0], Cz: C[1] },
          ray: { atC: rc.y - f.maxY, atM: rm.y - f.maxY, depthC: rc.depth, depthM: rm.depth },
          c0: c0 ? { ok: c0.ok, reason: c0.reason || '', snap: !!c0.snap, step: c0.step, top: c0.d && c0.d.top, x: c0.d && c0.d.x, z: c0.d && c0.d.z, yaw: c0.d && c0.d.yaw,
            socketX: c0.socketX, socketZ: c0.socketZ, snapX: c0.snapX, snapZ: c0.snapZ, socketKey: c0.socketKey || null,
            bad: c0.d && c0.d.bad || null, poly: c0.d && c0.d.poly, d: c0.d, found: c0._found ? { gaze: c0._found.gaze, preferred: c0._found.preferred, isPrimary: c0._found.isPrimary, ray: c0._found.ray } : null } : null,
          ghost: g ? { color: g.material && g.material.color ? g.material.color.getHex() : null, x: g.position.x, y: g.position.y, z: g.position.z } : null,
          bar: bar ? bar.textContent.slice(0, 220) : '',
          cands: B.candidates.slice(0, 8).map((c) => ({ ok: c.ok, step: c.step, top: c.d && c.d.top, sx: c.socketX, sz: c.socketZ, ray: c._found && c._found.ray, prim: c._found && c._found.isPrimary })) };
      }, { fid, nx, nz, delta, D });
    }
    async function placeAim(label) {
      const r = await ev(async () => {
        const I = __island, B = I.build; const before = B.pieces.length; const rejectBefore = I.multiplayer.stats.lastBuildReject;
        const c0 = B.candidates[0];
        B.placeFromAim(); await new Promise((res) => setTimeout(res, 450));
        return { before, after: B.pieces.length, clicked: !!(c0 && c0.ok), top: c0 && c0.d && c0.d.top, step: c0 && c0.step, rejectBefore: rejectBefore && rejectBefore.at || null };
      });
      await sleep(450);
      return r;
    }
    async function viewPoint(sx, sz, tx, ty, tz) {
      return ev(async ({ sx, sz, tx, ty, tz }) => {
        const I = __island, wait = (ms) => new Promise((r) => setTimeout(r, ms));
        // Select an empty hotbar slot so the blueprint viewmodel does not cover
        // the evidence in the vantage screenshots.
        try { I.inventory.selectHotbar(5); } catch (e) { /* ignore */ }
        I.warp(sx, sz); I.tick(0.001); I.multiplayer.syncNow(); await wait(300); I.camera.updateMatrixWorld(true);
        const c = I.camera.position, dx = tx - c.x, dy = ty - c.y, dz = tz - c.z;
        I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
        I.tick(0.001); I.camera.updateMatrixWorld(true); I.multiplayer.syncNow(); await wait(650);
        return { eye: I.camera.position.toArray(), pos: I.player.pos.toArray() };
      }, { sx, sz, tx, ty, tz });
    }
    const shot = async (name) => { const p = path.join(__dirname, name); await page.screenshot({ path: p }); console.log('screenshot=' + p); return p; };

    // =====================================================================
    // 1. GENTLE hillside: free local foundation, then level / up / illegal up
    // =====================================================================
    await ev(() => { const B = __island.build; B.exitBuild(); __island.setDayTime(0.30); B.enterBuild(); B.setPiece('foundation_sq'); });
    const gAim = await aimGround(GENTLE.x, GENTLE.z + GENTLE.standZ, GENTLE.x, GENTLE.z);
    const gPlace = await placeAim();
    const gObs1 = await poll(async () => { const xs = (await obsPieces(ownerId)).filter((p) => p.type === 'foundation_sq'); return xs.length === 1 ? xs : null; });
    const gOwn1 = await ownerFounds();
    const gRoom1 = roomState();
    const gF = gObs1 && gObs1[0];
    const gFit = gF ? P.foundationTerrainFit(gF.d.poly, H) : null;
    check('GENTLE site: real camera aimed at the hillside offers a free local square foundation (green ghost) and placing it is accepted; the server record is a local foundation top = local terrain max + 0.3, bottom = local low - 0.6, mode local/step 0, wood 4000->3800',
      gAim.c0 && gAim.c0.ok === true && gAim.c0.snap === false && gAim.ghost && gAim.ghost.color === 0x3dff88 && gPlace.after === gPlace.before + 1 &&
      !!gF && gF.d.mode === 'local' && gF.d.step === 0 && gFit && gFit.ok && near(gF.d.top, gFit.high + 0.3, 1e-3) && near(gF.d.maxY, gF.d.top, 1e-6) && near(gF.d.bottom, gFit.low - 0.6, 1e-3) &&
      near(gF.d.x, GENTLE.x, 0.25) && near(gF.d.z, GENTLE.z, 0.25) && gOwn1.length === 1 && gOwn1[0].netOwner === ownerId && gOwn1[0].uid === gF.uid &&
      (await invState()).wood === 3800 && (await invState()).plan === 1,
      { gAim: gAim.c0 && { ok: gAim.c0.ok, snap: gAim.c0.snap, top: gAim.c0.top, x: gAim.c0.x, z: gAim.c0.z }, ghost: gAim.ghost, bar: gAim.bar, place: gPlace, gF: gF && { uid: gF.uid, d: gF.d }, gFit, room: gRoom1 && gRoom1.map((b) => ({ uid: b.uid, top: b.d.top, mode: b.d.mode })) });
    const gfid = gOwn1[0].id;
    const gTop = gF.d.top;

    // Level look at the +x edge (downhill side): same-level shared join, green.
    const gLevel = await aimSocket(gfid, 1, 0, 0);
    check('GENTLE +x edge, looking LEVEL (ray at the snap point = neighbour top): ghost picks step 0 at the aimed socket, same-level top, valid green, build bar says valid',
      gLevel.c0 && gLevel.c0.ok === true && gLevel.c0.step === 0 && gLevel.c0.snap === true && near(gLevel.c0.top, gTop, 1e-3) &&
      near(gLevel.c0.socketX, gLevel.target.Cx, 0.05) && near(gLevel.c0.socketZ, gLevel.target.Cz, 0.05) &&
      gLevel.ghost && gLevel.ghost.color === 0x3dff88 && /valid/.test(gLevel.bar) && near(gLevel.ray.atM, 0, 0.05),
      { c0: gLevel.c0 && { ok: gLevel.c0.ok, step: gLevel.c0.step, top: gLevel.c0.top, sx: gLevel.c0.socketX, sz: gLevel.c0.socketZ, reason: gLevel.c0.reason }, target: gLevel.target, ray: gLevel.ray, ghost: gLevel.ghost, bar: gLevel.bar, cands: gLevel.cands });

    // Look UP at the +x edge (ground too low there): red +1.5 ghost with the clear reason.
    const gLow = await aimSocket(gfid, 1, 0, 1.8);
    await shot('stepped_ghost_illegal_up.png');
    check('GENTLE +x edge, looking UP over ground that is too low: ghost snaps to +1.5 m (top = neighbour + 1.5) but is INVALID red with the shared reason "too far off the ground for this step"; build bar shows it; placeFromAim refuses and sends nothing',
      gLow.c0 && gLow.c0.ok === false && gLow.c0.step === 1 && gLow.c0.snap === true && near(gLow.c0.top, gTop + S, 1e-3) &&
      near(gLow.c0.socketX, gLow.target.Cx, 0.05) && near(gLow.c0.socketZ, gLow.target.Cz, 0.05) &&
      /too far off the ground for this step/.test(gLow.c0.reason || '') && gLow.ghost && gLow.ghost.color === 0xff4455 &&
      /too far off the ground for this step/.test(gLow.bar || '') && gLow.ray.atM >= 1.2 && gLow.c0.found && gLow.c0.found.preferred === true && gLow.c0.found.gaze === 1,
      { c0: gLow.c0 && { ok: gLow.c0.ok, step: gLow.c0.step, top: gLow.c0.top, sx: gLow.c0.socketX, sz: gLow.c0.socketZ, reason: gLow.c0.reason, bad: gLow.c0.bad, found: gLow.c0.found }, target: gLow.target, ray: gLow.ray, ghost: gLow.ghost, bar: gLow.bar });
    const lowPlace = await placeAim();
    const woodAfterLow = (await invState()).wood;
    const obsAfterLow = (await obsPieces(ownerId)).filter((p) => p.type === 'foundation_sq');
    check('GENTLE illegal +1.5 aim: placeFromAim is a no-op (no optimistic piece, no server rejection, no wood spent, still one build)',
      lowPlace.after === lowPlace.before && lowPlace.clicked === false && obsAfterLow.length === 1 && woodAfterLow === 3800,
      { lowPlace, obsAfterLow: obsAfterLow.length, woodAfterLow });

    // Server authority over the real socket: send the forged/illegal high-step descriptor over the client's socket.
    const forgedD = await ev(async () => {
      const I = __island, B = I.build;
      // Re-read the current red ghost descriptor and try to push it as a real build:add.
      const c0 = B.candidates[0];
      const d = JSON.parse(JSON.stringify(c0.d)); d.step = 1; d.mode = 'step_up'; d.bottom = 0; d.minY = 0;
      const rejBefore = I.multiplayer.stats.lastBuildReject && I.multiplayer.stats.lastBuildReject.at || null;
      I.multiplayer.client.op('build:add', { nid: 9001, d });
      await new Promise((r) => setTimeout(r, 700));
      const rej = I.multiplayer.stats.lastBuildReject;
      const chats = I.chat.messages.map((m) => String(m.text || m.message || '')).filter((t) => /Placement rejected/.test(t));
      return { d, rejBefore, rej, chat: chats.slice(-1)[0] || '' };
    });
    await sleep(350);
    const obsAfterForged = (await obsPieces(ownerId)).filter((p) => p.type === 'foundation_sq');
    const woodAfterForged = (await invState()).wood;
    const gRoomForged = roomState();
    check('SERVER AUTHORITY: the illegal +1.5 descriptor sent over the real socket is rejected build:rejected bad_ground_fit (client stats.lastBuildReject.nid 9001 + system feedback "Placement rejected: bad ground fit"); observer still sees one foundation, wood unchanged, no room record for nid 9001',
      forgedD.rej && forgedD.rej.nid === 9001 && forgedD.rej.reason === 'bad_ground_fit' && /Placement rejected: bad ground fit/.test(forgedD.chat || '') &&
      obsAfterForged.length === 1 && woodAfterForged === 3800 &&
      (!gRoomForged || (gRoomForged.filter((b) => b.type === 'foundation_sq').length === 1 && !gRoomForged.some((b) => b.nid === 9001 && b.uid === ownerId + ':b9001'))) &&
      forgedD.d && near(forgedD.d.top, gTop + S, 1e-3),
      { forged: forgedD.d && { top: forgedD.d.top, x: forgedD.d.x, z: forgedD.d.z, step: forgedD.d.step }, rej: forgedD.rej, chat: forgedD.chat, obs: obsAfterForged.length, wood: woodAfterForged });
    // A second forged variant: same illegal top but with a forged polygon pointing at the high uphill ground.
    const forgedPoly = await ev(async () => {
      const I = __island, B = I.build;
      const c0 = B.candidates[0];
      const d = JSON.parse(JSON.stringify(c0.d));
      d.poly = [[-999, -999], [-998, -999], [-998, -998], [-999, -998]]; d.bottom = 12345; d.minY = 12345; d.maxY = 99999;
      I.multiplayer.client.op('build:add', { nid: 9002, d });
      await new Promise((r) => setTimeout(r, 700));
      return { top: c0.d.top, rej: I.multiplayer.stats.lastBuildReject };
    });
    await sleep(250);
    const obsAfterForged2 = (await obsPieces(ownerId)).filter((p) => p.type === 'foundation_sq');
    check('SERVER AUTHORITY: a forged poly/bottom/maxY cannot buy an illegal step — nid 9002 is rejected bad_ground_fit too, no materials spent, observer still sees one foundation',
      forgedPoly.rej && forgedPoly.rej.nid === 9002 && forgedPoly.rej.reason === 'bad_ground_fit' && obsAfterForged2.length === 1 && (await invState()).wood === 3800 &&
      (!room || [...room.world.builds.values()].filter((b) => b.type === 'foundation_sq').length === 1),
      { forgedPoly, obs: obsAfterForged2.length, wood: (await invState()).wood });

    // Look UP at the -z edge (uphill side): legal +1.5 step_up, green.
    const gUp = await aimSocket(gfid, 0, -1, 1.8);
    await shot('stepped_ghost_up.png');
    check('GENTLE -z edge (uphill), looking UP: ghost snaps to the same XZ socket one half-wall up (top = neighbour + 1.5), valid green, build bar valid; the candidate is the aimed socket',
      gUp.c0 && gUp.c0.ok === true && gUp.c0.step === 1 && gUp.c0.snap === true && near(gUp.c0.top, gTop + S, 1e-3) &&
      near(gUp.c0.socketX, gUp.target.Cx, 0.05) && near(gUp.c0.socketZ, gUp.target.Cz, 0.05) &&
      gUp.ghost && gUp.ghost.color === 0x3dff88 && /valid/.test(gUp.bar) && gUp.ray.atM >= 1.2 && gUp.c0.found && gUp.c0.found.preferred === true && gUp.c0.found.gaze === 1,
      { c0: gUp.c0 && { ok: gUp.c0.ok, step: gUp.c0.step, top: gUp.c0.top, sx: gUp.c0.socketX, sz: gUp.c0.socketZ, reason: gUp.c0.reason, found: gUp.c0.found }, target: gUp.target, ray: gUp.ray, ghost: gUp.ghost, bar: gUp.bar });

    // Place the legal +1.5 stepped foundation.
    const upPlace = await placeAim();
    const gObs2 = await poll(async () => { const xs = (await obsPieces(ownerId)).filter((p) => p.type === 'foundation_sq'); return xs.length === 2 ? xs : null; });
    const gUpF = gObs2 && gObs2.find((p) => near(p.d.top, gTop + S, 1e-3));
    const gUpFit = gUpF ? P.foundationTerrainFit(gUpF.d.poly, H) : null;
    const woodAfterUp = (await invState()).wood;
    const gRoom2 = roomState();
    check('PLACED +1.5 step: authoritative record top = neighbour top + 1.5 (6 m-away server observation), mode step_up, step 1, server-derived poly at the aimed socket and bottom = local low - 0.6; the two real world tops differ by exactly 1.5 m; wood 3800->3600',
      upPlace.after === upPlace.before + 1 && !!gUpF && near(gUpF.d.top, gTop + S, 1e-3) && near(gUpF.d.maxY, gUpF.d.top, 1e-6) && gUpF.d.mode === 'step_up' && gUpF.d.step === 1 &&
      near(gUpF.d.x, gUp.target.Cx, 0.25) && near(gUpF.d.z, gUp.target.Cz, 0.25) && gUpFit && gUpFit.ok && near(gUpF.d.bottom, gUpFit.low - 0.6, 1e-3) &&
      near(gUpF.d.top - gF.d.top, S, 1e-6) && gObs2.length === 2 &&
      (await ownerFounds()).length === 2 && woodAfterUp === 3600 && (await invState()).plan === 1 &&
      (!gRoom2 || (gRoom2.filter((b) => b.type === 'foundation_sq').length === 2 && gRoom2.every((b) => b.uid.startsWith(ownerId + ':b')))),
      { place: upPlace, gUpF: gUpF && { uid: gUpF.uid, nid: gUpF.nid, d: gUpF.d }, gUpFit, topDiff: gUpF ? gUpF.d.top - gF.d.top : null, wood: woodAfterUp, room: gRoom2 && gRoom2.map((b) => ({ uid: b.uid, top: b.d.top, mode: b.d.mode, step: b.d.step })) });

    // Vantage screenshot of the stepped pair on the real hillside (build mode off).
    const gMid = [GENTLE.x, gTop + 0.4, GENTLE.z - 1.2];
    await ev(() => { __island.build.exitBuild(); });
    await viewPoint(GENTLE.x + 7.6, GENTLE.z + 4.8, gMid[0], gMid[1], gMid[2]);
    await shot('stepped_placed_up.png');

    // =====================================================================
    // 2. MODERATE slope: local foundation, look DOWN -> legal -1.5 step
    // =====================================================================
    // Re-select the build_plan hotbar slot to re-enter build mode: selecting an
    // empty slot for the vantage screenshot made the server's inventory:set echo
    // after a placement re-apply selectHotbar(5) and leave build mode.
    await ev(() => { const I = __island; I.inventory.selectHotbar(0); I.build.setPiece('foundation_sq'); });
    const mAim = await aimGround(MODERATE.x, MODERATE.z + MODERATE.standZ, MODERATE.x, MODERATE.z);
    const mPlace = await placeAim();
    const mObs1 = await poll(async () => { const xs = (await obsPieces(ownerId)).filter((p) => p.type === 'foundation_sq'); return xs.length === 3 ? xs : null; });
    const mF = mObs1 && mObs1.find((p) => near(p.d.x, MODERATE.x, 0.4) && near(p.d.z, MODERATE.z, 0.4));
    const mFit = mF ? P.foundationTerrainFit(mF.d.poly, H) : null;
    const mOwn1 = await ownerFounds();
    const mfid = mF && mOwn1.find((p) => p.uid === mF.uid) ? mOwn1.find((p) => p.uid === mF.uid).id : null;
    check('MODERATE slope: second free local foundation placed on real ground; server record mode local, top = local terrain max + 0.3 (~246.6), wood 3600->3400',
      mAim.c0 && mAim.c0.ok === true && mAim.c0.snap === false && mPlace.after === mPlace.before + 1 && !!mF && mF.d.mode === 'local' && mF.d.step === 0 &&
      mFit && mFit.ok && near(mF.d.top, mFit.high + 0.3, 1e-3) && near(mF.d.bottom, mFit.low - 0.6, 1e-3) && !!mfid && (await invState()).wood === 3400,
      { mAim: mAim.c0 && { ok: mAim.c0.ok, snap: mAim.c0.snap, top: mAim.c0.top, x: mAim.c0.x, z: mAim.c0.z }, mF: mF && { uid: mF.uid, d: mF.d }, mFit, wood: (await invState()).wood, mfid });
    const mTop = mF.d.top;
    const mDown = await aimSocket(mfid, 0, 1, -1.8);
    await shot('stepped_ghost_down.png');
    check('MODERATE +z edge (downhill), looking DOWN: ghost snaps to -1.5 m at the aimed socket (top = neighbour - 1.5), valid green, build bar valid',
      mDown.c0 && mDown.c0.ok === true && mDown.c0.step === -1 && mDown.c0.snap === true && near(mDown.c0.top, mTop - S, 1e-3) &&
      near(mDown.c0.socketX, mDown.target.Cx, 0.05) && near(mDown.c0.socketZ, mDown.target.Cz, 0.05) &&
      mDown.ghost && mDown.ghost.color === 0x3dff88 && /valid/.test(mDown.bar) && mDown.ray.atM <= -1.2 && mDown.c0.found && mDown.c0.found.preferred === true && mDown.c0.found.gaze === -1,
      { c0: mDown.c0 && { ok: mDown.c0.ok, step: mDown.c0.step, top: mDown.c0.top, sx: mDown.c0.socketX, sz: mDown.c0.socketZ, reason: mDown.c0.reason, found: mDown.c0.found }, target: mDown.target, ray: mDown.ray, ghost: mDown.ghost, bar: mDown.bar, cands: mDown.cands });
    const downPlace = await placeAim();
    const mObs2 = await poll(async () => { const xs = (await obsPieces(ownerId)).filter((p) => p.type === 'foundation_sq'); return xs.length === 4 ? xs : null; });
    const mDnF = mObs2 && mObs2.find((p) => near(p.d.top, mTop - S, 1e-3));
    const mDnFit = mDnF ? P.foundationTerrainFit(mDnF.d.poly, H) : null;
    const woodAfterDown = (await invState()).wood;
    const mRoom = roomState();
    check('PLACED -1.5 step: authoritative record top = neighbour top - 1.5, mode step_down, step -1, server-derived poly at the aimed socket and bottom = local low - 0.6; the two real world tops differ by exactly 1.5 m; wood 3400->3200',
      downPlace.after === downPlace.before + 1 && !!mDnF && near(mDnF.d.top, mTop - S, 1e-3) && near(mDnF.d.maxY, mDnF.d.top, 1e-6) && mDnF.d.mode === 'step_down' && mDnF.d.step === -1 &&
      near(mDnF.d.x, mDown.target.Cx, 0.25) && near(mDnF.d.z, mDown.target.Cz, 0.25) && mDnFit && mDnFit.ok && near(mDnF.d.bottom, mDnFit.low - 0.6, 1e-3) &&
      near(mTop - mDnF.d.top, S, 1e-6) && mObs2.length === 4 && woodAfterDown === 3200 &&
      (!mRoom || mRoom.filter((b) => b.type === 'foundation_sq').length === 4),
      { place: downPlace, mDnF: mDnF && { uid: mDnF.uid, d: mDnF.d }, mDnFit, topDiff: mDnF ? mTop - mDnF.d.top : null, wood: woodAfterDown, room: mRoom && mRoom.filter((b) => b.type === 'foundation_sq').map((b) => ({ uid: b.uid, top: b.d.top, mode: b.d.mode, step: b.d.step })) });
    await ev(() => { __island.build.exitBuild(); });
    await viewPoint(MODERATE.x + 7.8, MODERATE.z + 1.5, MODERATE.x + 0.3, mTop - 0.6, MODERATE.z + 0.6);
    await shot('stepped_placed_down.png');

    // =====================================================================
    // 3. Real /basegen on a real sloped site
    // =====================================================================
    const bgAim = await aimGround(BASEGEN.x, BASEGEN.z + 7, BASEGEN.x, BASEGEN.z);
    await page.bringToFront();
    await page.mouse.click(720, 450); await sleep(400);
    await page.evaluate(() => { const o = document.getElementById('overlay'); if (o) o.style.display = 'none'; });
    await page.keyboard.press('KeyT'); await sleep(280);
    const placeholder = await page.evaluate(() => { const el = document.getElementById('chat-input'); return el ? el.placeholder : ''; });
    await page.keyboard.type('/basegen ' + BASEGEN.style + ' ' + BASEGEN.seed); await sleep(140);
    await page.keyboard.press('Enter');
    const bgObs = await poll(async () => {
      const xs = (await obsPieces('blueprint-1')).filter((p) => p.type === 'foundation_sq');
      return xs.length === 9 ? xs : null;
    }, 12000);
    await sleep(700);
    const bgPieces = await obsPieces('blueprint-1');
    const bgDeploys = await obsDeploys('blueprint-1');
    const bgChat = await ev(() => __island.chat.messages.map((m) => String(m.text || m.message || '')).filter((t) => /Generated|Could not|basegen/i.test(t)).slice(-1)[0] || '');
    const bgOwn = await ev(() => { const I = __island, B = I.build; return B.pieces.filter((p) => p.netOwner === 'blueprint-1').map((p) => ({ type: p.type, meshes: (p.meshes || []).length, children: p.group ? p.group.children.length : 0, inScene: !!(p.group && p.group.parent) })); });
    const bgRoom = room ? [...room.world.builds.values()].filter((b) => b.owner === 'blueprint-1').map((b) => ({ uid: b.uid, type: b.type, d: b.d })) : null;
    const bgF = bgPieces.filter((p) => p.type === 'foundation_sq');
    const bgTops = [...new Set(bgF.map((p) => +p.d.top.toFixed(4)))].sort((a, b) => a - b);
    const bgAllTops = bgPieces.map((p) => p.d.top);
    check('real /basegen shed bt-seed on a real slope: chat reply reports "Generated Simple shed" with stepped half-wall levels; the second real client receives 9 foundations + 9 roof slabs + their walls (>=30 builds in total) + 6 deployables for blueprint-1, and the owner renders every one',
      /Generated Simple shed/.test(bgChat) && /stepped across 2 half-wall levels/.test(bgChat) && /step walls/.test(bgChat) && bgF.length === 9 &&
      bgPieces.length >= 30 && bgF.length + bgPieces.filter((p) => p.type === 'floor_sq').length + bgPieces.filter((p) => /^wall/.test(p.type)).length === bgPieces.length &&
      bgDeploys.length === 6 && bgOwn.length === bgPieces.length && bgOwn.every((p) => p.children > 0 && p.inScene) && (!bgRoom || bgRoom.length === bgPieces.length) && near(bgAim.pos[0], BASEGEN.x, 0.1),
      { chat: bgChat.slice(0, 320), aimPos: bgAim.pos, counts: { f: bgF.length, pieces: bgPieces.length, deploys: bgDeploys.length, own: bgOwn.length, room: bgRoom && bgRoom.length }, badOwn: bgOwn.filter((p) => !(p.children > 0 && p.inScene)).slice(0, 5), placeholder });
    // Foundation lattice + adjacency.
    const bgAdj = [];
    for (let i = 0; i < bgF.length; i++) for (let j = i + 1; j < bgF.length; j++) {
      const a = bgF[i].d, b = bgF[j].d, dist = Math.hypot((a.x + a.cx) / 2 - (b.x + b.cx) / 2, (a.z + a.cz) / 2 - (b.z + b.cz) / 2);
      if (dist < 3.05) bgAdj.push({ a: bgF[i].uid, b: bgF[j].uid, diff: +(b.top - a.top).toFixed(4), dist: +dist.toFixed(3) });
    }
    const level0 = Math.min(...bgTops);
    check('basegen stamped foundations are on >=2 distinct half-wall levels: all 9 tops lie on the baseY + k*1.5 lattice (2 levels, exactly 1.5 m apart), every adjacent centre pair differs by 0 or exactly 1.5 m, both same-level and stepped pairs exist',
      bgTops.length === 2 && near(bgTops[1] - bgTops[0], S, 1e-3) && bgF.every((p) => Math.abs((p.d.top - level0) / S - Math.round((p.d.top - level0) / S)) < 1e-3) &&
      bgAdj.length >= 9 && bgAdj.every((p) => Math.abs(p.diff) < 1e-3 || Math.abs(Math.abs(p.diff) - S) < 1e-3) &&
      bgAdj.some((p) => Math.abs(p.diff) < 1e-3) && bgAdj.filter((p) => Math.abs(Math.abs(p.diff) - S) < 1e-3).length >= 2,
      { tops: bgTops, level0, adjacent: bgAdj });
    // Walls / roofs relative offsets, and sealing step walls on the lower tile.
    // NB: on a remote client d.fid/d.sup/d.snapFloor are remapped from server
    // nids to CLIENT-LOCAL piece ids (`piece.id`), so resolve hosts by id.
    const byId = new Map(bgPieces.map((p) => [p.id, p]));
    const walls = bgPieces.filter((p) => /^wall/.test(p.type)), slabs = bgPieces.filter((p) => p.type === 'floor_sq');
    const badWalls = [], badSlabs = [];
    for (const w of walls) { const host = byId.get(w.d.fid); if (!host || host.type !== 'foundation_sq' || !(near(w.d.base, host.d.top, 1e-3) && near(w.d.top, host.d.top + P.WALL_HEIGHT, 1e-3))) badWalls.push({ uid: w.uid, type: w.type, fid: w.d.fid, base: w.d.base, top: w.d.top, hostType: host && host.type, hostTop: host && host.d.top }); }
    for (const q of slabs) { const host = byId.get(q.d.fid); if (!host || host.type !== 'foundation_sq' || !(near(q.d.top, host.d.top + P.WALL_HEIGHT, 1e-3) && near(q.d.minY, q.d.top - 0.2, 1e-3))) badSlabs.push({ uid: q.uid, fid: q.d.fid, top: q.d.top, hostTop: host && host.d.top }); }
    const cross = bgAdj.filter((p) => Math.abs(Math.abs(p.diff) - S) < 1e-3);
    const stepWallHits = [];
    for (const pr of cross) {
      const A = bgF.find((p) => p.uid === pr.a), B = bgF.find((p) => p.uid === pr.b);
      const lower = A.d.top < B.d.top ? A : B, upper = A.d.top < B.d.top ? B : A;
      const ex = ((lower.d.x + lower.d.cx) / 2 + (upper.d.x + upper.d.cx) / 2) / 2, ez = ((lower.d.z + lower.d.cz) / 2 + (upper.d.z + upper.d.cz) / 2) / 2;
      const hit = walls.find((w) => near(w.d.cx, ex, 0.08) && near(w.d.cz, ez, 0.08) && near(w.d.base, lower.d.top, 1e-3) && near(w.d.top, lower.d.top + P.WALL_HEIGHT, 1e-3) && w.type === 'wall');
      stepWallHits.push({ lower: lower.uid, upper: upper.uid, edge: [+ex.toFixed(2), +ez.toFixed(2)], hit: hit ? { uid: hit.uid, base: hit.d.base, top: hit.d.top } : null });
    }
    check('basegen structure: every wall sits at its host foundation top + 0..WALL_HEIGHT and all 9 roof slabs at host top + WALL_HEIGHT (roofs on both levels); every cross-level foundation edge is sealed by a real non-doorway step wall hosted on the LOWER tile with base = lower top and top = lower top + 3 = upper top + 1.5 m',
      walls.length >= 12 && slabs.length === 9 && badWalls.length === 0 && badSlabs.length === 0 &&
      walls.every((p) => near(p.d.top - p.d.base, P.WALL_HEIGHT, 1e-3)) && slabs.every((p) => near(p.d.maxY - p.d.minY, 0.2, 1e-3)) &&
      cross.length >= 2 && stepWallHits.length === cross.length && stepWallHits.every((s) => !!s.hit) && stepWallHits.every((s) => { const upper = bgF.find((p) => p.uid === s.upper), lower = bgF.find((p) => p.uid === s.lower); return s.hit && s.hit.top >= upper.d.top + 1.4 - 1e-6 && s.hit.base === lower.d.top; }),
      { counts: { walls: walls.length, slabs: slabs.length }, badWalls: badWalls.slice(0, 4), badSlabs: badSlabs.slice(0, 3), cross: cross.length, stepWallHits });
    // Deployables: one door per level region (2 doors at two different bases), real required set.
    const depCount = {}; for (const d of bgDeploys) depCount[d.type] = (depCount[d.type] || 0) + 1;
    const doorBases = bgDeploys.filter((d) => d.type === 'door').map((d) => +Number(d.base).toFixed(3)).sort((a, b) => a - b);
    check('basegen deployables: 6 real required deployables (2 doors, furnace, chest, sleeping bag, tool cupboard); the two doors sit on the TWO different stepped levels (bases level0 and level0+1.5) — one exterior door per level-region',
      bgDeploys.length === 6 && depCount.door === 2 && depCount.furnace === 1 && depCount.chest === 1 && depCount.sleeping_bag === 1 && depCount.tool_cupboard === 1 &&
      doorBases.length === 2 && near(doorBases[1] - doorBases[0], S, 1e-3) && near(doorBases[0], level0, 1e-3) && near(doorBases[1], level0 + S, 1e-3),
      { depCount, doorBases, level0, deploys: bgDeploys });

    // Purposeful basegen screenshot: stand just outside the LOWEST foundation
    // (the single lower level tile) looking back across it at the stepped-up
    // upper foundations, so the step wall and both slab heights are visible.
    await ev(() => { __island.build.exitBuild(); });
    const cxs = bgF.map((p) => p.d.cx), czs = bgF.map((p) => p.d.cz);
    const centreX = cxs.reduce((a, b) => a + b, 0) / cxs.length, centreZ = czs.reduce((a, b) => a + b, 0) / czs.length;
    const spanX = Math.max(...cxs) - Math.min(...cxs), spanZ = Math.max(...czs) - Math.min(...czs);
    const baseTop = Math.max(...bgTops);
    const lowF = bgF.find((p) => near(p.d.top, level0, 1e-3)) || bgF[0];
    const lowX = (lowF.d.x + lowF.d.cx) / 2, lowZ = (lowF.d.z + lowF.d.cz) / 2;
    let outX = lowX - centreX, outZ = lowZ - centreZ; const outL = Math.hypot(outX, outZ) || 1; outX /= outL; outZ /= outL;
    // Vantage proven clear of trees by the earlier runs: 10 m east / 9 m south
    // of the base centroid, looking across the whole shed (the low corner sits
    // on the right-hand side); the blueprint viewmodel is hidden for the shot.
    const stand = [centreX + 10, centreZ - 9];
    const shotInfo = await viewPoint(stand[0], stand[1], centreX, baseTop + 0.6, centreZ);
    await ev(() => { __island.build.exitBuild(); });
    const bgShot = await shot('stepped_basegen_slope.png');
    console.log('basegen vantage=' + JSON.stringify({ stand, low: [lowX, lowZ], target: [centreX, baseTop + 0.6, centreZ], eye: shotInfo.eye, pos: shotInfo.pos }));

    // =====================================================================
    // 4. Errors + summary
    // =====================================================================
    const finalInv = await invState();
    const finalFounds = await ownerFounds();
    check('after all placements: the owner client holds 4 own foundations (2 local, 1 step_up, 1 step_down) and 3200 wood + reusable build_plan; no unexpected page errors on either real browser client',
      finalFounds.length === 4 && finalInv.wood === 3200 && finalInv.plan === 1 && errs.length === 0 && obsErrs.length === 0,
      { finalFounds: finalFounds.map((f) => ({ top: f.d.top, step: f.d.step })), finalInv, errs: errs.slice(0, 5), obsErrs: obsErrs.slice(0, 5) });
    console.log('screenshots=' + ['stepped_ghost_illegal_up.png', 'stepped_ghost_up.png', 'stepped_placed_up.png', 'stepped_ghost_down.png', 'stepped_placed_down.png', 'stepped_basegen_slope.png'].map((f) => path.join(__dirname, f)).join(','));
    console.log('info=' + JSON.stringify({ base: BASE, room: roomName, ownerId, observerId, gentle: { top: gTop, upTop: gUpF && gUpF.d.top }, moderate: { top: mTop, downTop: mDnF && mDnF.d.top }, basegen: { tops: bgTops, builds: bgPieces.length, deploys: bgDeploys.length, level0, centre: [centreX, centreZ], span: [spanX, spanZ], stand, shotInfo, bgShot } }));
  } catch (e) {
    check('browser probe completed without an unexpected exception', false, e && e.stack || String(e));
  } finally {
    if (browser) { try { await browser.close(); } catch (e) { /* ignore */ } }
    if (server && server.listening) await new Promise((resolve) => server.close(resolve));
  }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
