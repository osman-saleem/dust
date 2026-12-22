'use strict';
// Real-browser proof for /basegen: a headless Edge page joins an isolated
// in-memory room, walks its camera onto the aimed threshold, types the real
// chat command, and receives every generated piece/deployable through the
// ordinary replication messages. The client builds its normal meshes,
// colliders, floor regions and stability report from our descriptors.
// Run from repository root: node dbg/basegen_browser.js
const path = require('path');
const { createDustServer } = require('../server.js');
const terrain = require('../shared/terrain-height.js');
const bp = require('../server/base-blueprints.js');
const puppeteer = require('./virtual_input.js');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2800); } catch (e) { return String(detail); } })()));
}
const near = (a, b, eps) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;

(async () => {
  let server = null, browser = null;
  try {
    server = createDustServer({ persistence: false });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1440, height: 900 });
    const errs = []; page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    const roomName = 'basegenbr_' + Date.now();
    await page.goto('http://127.0.0.1:' + server.address().port + '/index.html?room=' + roomName + '&name=Architect', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && __island.multiplayer && __island.multiplayer.online === true && __island.chat && __island.vitals && __island.build && __island.deploy', { timeout: 90000 });
    await sleep(300);
    await page.evaluate(() => { const o = document.getElementById('overlay'); if (o) o.style.display = 'none'; });
    const room = server.dustRooms.get(roomName);
    const tx = -221, tz = -134, model = bp.generateBlueprint({ style: 'townhouse', seed: 'townhouse7' }), expectedParts = model.parts.length, expectedDeploys = model.slots.filter((s) => s.required).length;
    const expectedStats = bp.validateBlueprint(model).stats, expectedStairs = model.parts.filter((p) => p.role === 'stairs');
    // Put the real camera/player just outside the aimed threshold and look at it.
    const aimed = await page.evaluate(async ({ tx, tz }) => {
      const I = __island; I.warp(tx, tz + 6); I.tick(0.001); I.multiplayer.syncNow(); await new Promise((r) => setTimeout(r, 250));
      I.camera.updateMatrixWorld(true);
      const gy = I.groundAt(tx, tz), c = I.camera.position, dx = tx - c.x, dy = gy - c.y, dz = tz - c.z;
      I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); I.tick(0.001); I.camera.updateMatrixWorld(true); I.multiplayer.syncNow();
      await new Promise((r) => setTimeout(r, 180));
      const h = screenToGround(window.innerWidth / 2, window.innerHeight / 2, { strict: true });
      return { hit: h ? { x: h.x, y: h.y, z: h.z } : null, player: I.player.pos.toArray(), online: I.multiplayer.online };
    }, { tx, tz });
    check('real browser player is online and its camera look-ray hits the intended dry ground threshold', aimed.online && aimed.hit && near(aimed.hit.x, tx, 0.15) && near(aimed.hit.z, tz, 0.15) && near(aimed.hit.y, terrain.sampleTerrain(tx, tz), 0.02) && Math.abs(aimed.player[2] - (tz + 6)) < 0.2, aimed);
    await page.bringToFront(); await page.mouse.click(720, 450); await sleep(450);
    await page.keyboard.press('KeyT'); await sleep(220);
    const placeholder = await page.evaluate(() => document.getElementById('chat-input').placeholder);
    await page.keyboard.type('/basegen townhouse townhouse7'); await sleep(120);
    await page.keyboard.press('Enter');
    let arrived = false;
    for (let i = 0; i < 250 && !arrived; i++) {
      await sleep(100);
      arrived = room.baseBlueprints.length === 1 && room.world.builds.size === expectedParts && room.world.deployables.size === expectedDeploys &&
        (await page.evaluate(({ o, n }) => __island.build.pieces.filter((p) => p.netOwner === o).length === n && __island.deploy.placed.filter((p) => p.netOwner === o).length === n, { o: 'blueprint-1', n: expectedParts }).catch(() => false));
    }
    await sleep(500);
    const state = await page.evaluate(({ owner, parts, deploys }) => {
      const I = __island, pieces = I.build.pieces.filter((p) => p.netOwner === owner), placed = I.deploy.placed.filter((p) => p.netOwner === owner);
      const typeCount = (xs, t) => xs.filter((x) => x.type === t).length;
      return { pieces: pieces.length, placed: placed.length, inScene: pieces.filter((p) => !!p.group.parent).length, withMeshes: pieces.filter((p) => p.group.children.length > 0).length,
        foundations: typeCount(pieces, 'foundation_sq'), walls: pieces.filter((p) => /^wall/.test(p.type)).length, floors: typeCount(pieces, 'floor_sq'), stairs: pieces.filter((p) => p.type === 'l_stairs' || p.type === 'u_stairs').map((p) => ({ type: p.type, treads: p.d.treads.length, base: p.d.base, top: p.maxY, hasLand: !!(p.d.land && p.d.land.top === p.d.base + 1.5) })),
        doors: typeCount(placed, 'door'), furnaces: typeCount(placed, 'furnace'), chests: typeCount(placed, 'chest'), allHosted: placed.every((d) => pieces.some((p) => p.id === d.hostId)), allClosed: placed.filter((p) => p.type === 'door').every((p) => p.open === false && !p.lock),
        chestSlots: (placed.find((p) => p.type === 'chest') || { items: [] }).items.length, furnaceOff: placed.filter((p) => p.type === 'furnace').every((p) => p.on === false && p.fuel.count === 0),
        piecesWithMesh: pieces.filter((p) => p.meshes.length > 0).length, colliders: pieces.reduce((n, p) => n + p.colliders.length, 0), floorsTotal: pieces.reduce((n, p) => n + p.floors.length, 0),
        stabilities: I.build.stabilities.filter((s) => !s.foundation).map((s) => s.stability), topY: Math.max(...pieces.map((p) => p.maxY || 0)), chat: I.chat.messages.filter((m) => m.system).map((m) => m.text).slice(-1)[0] || '',
        expected: { parts, deploys } };
    }, { owner: 'blueprint-1', parts: expectedParts, deploys: expectedDeploys });
    check('typed /basegen in the real chat arrives without a page error; the server place is the generated townhouse on the aimed threshold', awaited(room, tx, tz, model, expectedParts, expectedDeploys) && /^Generated Two-storey townhouse/.test(state.chat), { room: { bp: room.baseBlueprints.length, builds: room.world.builds.size, deploys: room.world.deployables.size }, chat: state.chat, aimed });
    const renderChecks = {
      counts: state.pieces === expectedParts && state.placed === expectedDeploys, scene: state.inScene === expectedParts && state.withMeshes === expectedParts,
      types: state.foundations === expectedStats.counts.foundations && state.walls === expectedStats.counts.walls && state.floors === model.parts.filter((p) => p.type === 'floor_sq').length,
      stairs: state.stairs.length === expectedStairs.length && state.stairs.every((s, i) => s.treads === 18 && s.hasLand && near(s.base, expectedStairs[i].d.base + room.baseBlueprints[0].origin.baseY, 1e-6) && near(s.top, expectedStairs[i].d.maxY + room.baseBlueprints[0].origin.baseY, 1e-6)),
      physics: state.colliders > expectedParts && state.floorsTotal > state.floors && state.topY > 225,
    };
    check('the real client renders every replicated piece: real meshes, colliders and floor regions for foundations, walls, floor/roof slabs and the staircase',
      Object.values(renderChecks).every(Boolean), { renderChecks, state, expected: { parts: expectedParts, deploys: expectedDeploys, floors: model.parts.filter((p) => p.type === 'floor_sq').length, stairs: expectedStairs.map((p) => p.d.base), baseY: room.baseBlueprints[0].origin.baseY } });
    check('doors, furnace and chest are real remote deployables attached to real generated hosts: closed/unlocked doors, an off empty furnace, an empty real chest grid',
      state.doors === expectedStats.required.doors && state.furnaces === expectedStats.required.furnaces && state.chests === expectedStats.required.chests && state.allHosted && state.allClosed && state.chestSlots === 48 && state.furnaceOff, state);
    check('normal client stability calculation accepts the entire stamped structure (no non-foundation piece at zero or less)', state.stabilities.length > 0 && state.stabilities.every((s) => s > 0), { stabilities: state.stabilities, min: Math.min(...state.stabilities) });
    const shotPath = path.join(__dirname, 'basegen_townhouse.png');
    await page.screenshot({ path: shotPath });
    const aErr = errs.slice();
    check('browser console and page-error streams stayed clean; screenshot written', aErr.length === 0, aErr.slice(0, 6));
    console.log('screenshot=' + shotPath);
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

function awaited(room, tx, tz, model, expectedParts, expectedDeploys) {
  const install = room.baseBlueprints[0];
  if (!install) return false;
  const doorSlot = model.slots.find((s) => s.id === model.entrances[0].outerSlotId), rec = room.world.deployables.get(install.filled[doorSlot.id]);
  return room.world.builds.size === expectedParts && room.world.deployables.size === expectedDeploys && !!rec && near(rec.data.x, tx, 1e-6) && near(rec.data.z, tz, 1e-6) && install.blueprint.seed === 'townhouse7' && install.blueprint.parts.length === expectedParts;
}
