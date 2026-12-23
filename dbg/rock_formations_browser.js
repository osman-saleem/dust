// Landmark rock formations — live browser/engine probe.
//
// Verifies in a real Edge page (with the real game loop, player physics and
// the authoritative server room):
//   * nothing is pre-placed on the map; the API exposes the four reference types;
//   * spawning through the API adds one real mesh and t:3 chunk colliders;
//   * the player is stopped by solid feet/pedestals and can walk straight
//     through the Natural Arch opening at normal walking speed;
//   * the live navmesh obstacle feed picks the formation up, paints red
//     blocked nodes on its solid footprint, and keeps the arch passage open;
//   * removing it restores meshes, colliders and the navmesh;
//   * zero page errors.
//
// Run against a fresh project server:
//     node dbg/rock_formations_browser.js
// Optional: SHOT=1 writes dbg/rock_formations_walkthrough.png + _navmesh.png
'use strict';
const path = require('path');
const fs = require('fs');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SITE = [1440, 144]; // open, nearly flat lowland clearing found by terrain scan

(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1800) : '')); };
  let browser; const errs = [];
  try {
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
    await page.goto(`${BASE}/index.html?room=rockform_${Date.now()}&name=RockWarden`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.multiplayer && window.__island.multiplayer.online === true', { timeout: 120000 });
    await page.mouse.click(640, 360); await sleep(500);
    await page.evaluate(() => { document.getElementById('overlay').style.display = 'none'; const I = __island; I.setDayTime(0.16); });
    await sleep(250);

    // ---------- 1. Boot state + API ----------
    const boot = await page.evaluate(() => {
      const I = __island, RF = I.rockFormations;
      const meshNames = []; I.scene.traverse((o) => { if (o.name && o.name.startsWith('rock-formation-')) meshNames.push(o.name); });
      return {
        hasApi: !!RF, count: RF && RF.count, list: RF && RF.list.length, ids: RF && RF.ids, defs: RF && RF.defs.map((d) => ({ id: d.id, name: d.name, heading: d.heading })),
        meshNames, rockColliders: I.colliders.filter((c) => c.rockFormation).length, totalColliders: I.colliders.length,
        info: RF && RF.ids.map((id) => RF.info(id)),
        material: RF && { vertexColors: RF.material.vertexColors, flatShading: RF.material.flatShading, roughness: RF.material.roughness, metalness: RF.material.metalness, fogPatched: typeof RF.material.onBeforeCompile === 'function' },
      };
    });
    check('rock-formation API is live and nothing is placed on the island at boot', boot.hasApi && boot.count === 0 && boot.list === 0 && boot.meshNames.length === 0 && boot.rockColliders === 0, { count: boot.count, meshes: boot.meshNames.length, rockColliders: boot.rockColliders });
    check('the four reference types are exported in order with their reference headings', JSON.stringify(boot.ids) === JSON.stringify(['tall-sharp-spire', 'natural-arch', 'cantilevered-anvil', 'natural-hollow-tor']) && boot.defs.map((d) => d.heading).join('|') === 'TYPE 1: TALL & SHARP|TYPE 2: NATURAL ARCH|TYPE 3: CANTILEVERED ANVIL|TYPE 4: NATURAL HOLLOW TOR', boot.defs);
    // Largest ordinary boulder (IcosahedronGeometry(8.6,1) displaced + 2.3x max scale): 57.1 x 39.5 x 40.4 m, bbox volume 91.1k m3.
    // Its source-level worst case is replicated in rock_formations_unit.js; here we assert the live API reports clearance beyond it.
    const BOULDER = { height: 57.1, width: 39.5, depth: 40.4, volume: 57.1 * 39.5 * 40.4 }; // see unit test for the exact measurement
    const dimsOk = boot.info.every((f) => f.bounds.height > BOULDER.height && f.bounds.width > BOULDER.width && f.bounds.depth > BOULDER.depth && f.bounds.width * f.bounds.depth * f.bounds.height > 3 * BOULDER.volume);
    check('every formation is bigger than the largest existing boulder in height, width, depth and bounding volume', dimsOk, boot.info.map((f) => ({ id: f.id, dims: [Math.round(f.bounds.width), Math.round(f.bounds.depth), Math.round(f.bounds.height)], chunks: f.stats.chunks, tris: f.stats.triangles })));
    check('formation material matches the matte flat-shaded scenery rock look with vertex colours', boot.material.vertexColors === true && boot.material.flatShading === true && boot.material.roughness === 1 && boot.material.metalness === 0 && boot.material.fogPatched === true, boot.material);

    // ---------- 2. Spawn arch: mesh + colliders + nav feed ----------
    const spawnA = await page.evaluate(({ SITE }) => {
      const I = __island, RF = I.rockFormations;
      I.warp(SITE[0], SITE[1] + 52); I.tick(0.001);
      window.__before = { colliders: I.colliders.length, nav: I.multiplayer.stats.navSync ? { ...I.multiplayer.stats.navSync } : null, navCount: I.multiplayer.stats.navSyncCount };
      window.__archRec = RF.spawn('natural-arch', SITE[0], SITE[1], { yaw: 0 });
      const rec = window.__archRec;
      const mesh = I.scene.getObjectByName('rock-formation-natural-arch');
      return { uid: rec.uid, mesh: !!mesh, meshType: mesh && mesh.isMesh, meshMaterialVertexColors: mesh && mesh.material.vertexColors, meshMaterialFog: !!(mesh && mesh.material.onBeforeCompile), sameGeometryAsLib: !!(mesh && window.__archRec.mesh === mesh), pos: mesh && mesh.position.toArray(), bound: rec.bounds, chunks: rec.chunkCount, colliders: rec.colliders.length, added: I.colliders.length - window.__before.colliders, allT3: rec.colliders.every((c) => c.t === 3 && c.levels && c.tris && c.rockFormation && c.rockFormation.id === 'natural-arch'), circles: RF.navCircles(rec).length, y: rec.y };
    }, { SITE });
    check('spawning the Natural Arch adds one real vertex-coloured mesh and its chunk colliders', spawnA.mesh && spawnA.meshType && spawnA.meshMaterialVertexColors && spawnA.meshMaterialFog && spawnA.bound.width > 100 && spawnA.chunks === 41 && spawnA.added === 41 && spawnA.allT3, { mesh: spawnA.mesh, chunks: spawnA.chunks, added: spawnA.added, width: spawnA.bound.width });

    // Walk 25 s straight north (-Z) through the arch opening with the normal player body.
    const walkArch = await page.evaluate(({ SITE }) => {
      const I = __island, RF = I.rockFormations;
      I.warp(SITE[0], SITE[1] + 52); I.tick(0.001); I.setYaw(0); I.setPitch(0); I.tick(0.001);
      I.keys['KeyW'] = true;
      let minZ = I.player.pos.z, trace = [], underAt = null;
      for (let i = 0; i < 1500; i++) {
        I.tick(1 / 60);
        if (I.player.pos.z < minZ) minZ = I.player.pos.z;
        if (i % 180 === 0) trace.push([+I.player.pos.x.toFixed(1), +I.player.pos.z.toFixed(1)]);
        if (!underAt && Math.abs(I.player.pos.z - SITE[1]) < 2.0) underAt = { x: +I.player.pos.x.toFixed(2), z: +I.player.pos.z.toFixed(2), y: +I.player.pos.y.toFixed(2) };
      }
      I.keys['KeyW'] = false;
      return { final: [+I.player.pos.x.toFixed(2), +I.player.pos.y.toFixed(2), +I.player.pos.z.toFixed(2)], minZ: +minZ.toFixed(2), underAt, trace };
    }, { SITE });
    check('real player physics walks straight through the arch opening at walking speed (start z+52 -> 25 s north, under the crown near z=0)', walkArch.underAt && walkArch.final[2] < SITE[1] - 30 && Math.abs(walkArch.final[0] - SITE[0]) < 1.5, walkArch);
    // Stop under the crown for an optional walkthrough screenshot.
    if (process.env.SHOT) {
      await page.evaluate(({ SITE }) => { const I = __island; I.warp(SITE[0], SITE[1] + 36); I.tick(0.001); I.setYaw(0); I.setPitch(0.12); I.tick(0.001); }, { SITE });
      await sleep(450); await page.screenshot({ path: path.join(__dirname, 'rock_formations_walkthrough.png') });
    }

    // ---------- 3. Solid blocking + control walk ----------
    const blocking = await page.evaluate(({ SITE }) => {
      const I = __island, RF = I.rockFormations;
      const out = {};
      function walkFrom(label, x, z, yaw, ticks) {
        I.warp(x, z); I.tick(0.001); I.setYaw(yaw); I.setPitch(0); I.tick(0.001);
        const start = [I.player.pos.x, I.player.pos.z];
        I.keys['KeyW'] = true; let stuck = 0, last = I.player.pos.clone();
        for (let i = 0; i < ticks; i++) { I.tick(1 / 60); if (i > 45 && I.player.pos.distanceTo(last) < 0.01) stuck++; last.copy(I.player.pos); }
        I.keys['KeyW'] = false;
        // Body-band penetration test: the walking body must never come to rest inside a rock slice.
        let inside = false;
        const pip = (poly, x, z) => { let c = false; for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) { const xi = poly[a][0], zi = poly[a][1], xj = poly[b][0], zj = poly[b][1]; if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) c = !c; } return c; };
        const cur = RF.list[RF.list.length - 1];
        if (cur) for (const col of cur.colliders) for (const lv of col.levels) if (lv.y >= I.player.pos.y && lv.y <= I.player.pos.y + 1.8 && pip(lv.poly, I.player.pos.x, I.player.pos.z)) inside = true;
        out[label] = { dx: +(I.player.pos.x - start[0]).toFixed(2), dz: +(I.player.pos.z - start[1]).toFixed(2), final: [+I.player.pos.x.toFixed(1), +I.player.pos.y.toFixed(1), +I.player.pos.z.toFixed(1)], stuck, insideRock: inside };
      }
      // control with nothing placed: 10 s walk from z+65 ends well past the centre line
      RF.clear(); walkFrom('control', SITE[0], SITE[1] + 65, 0, 600);
      for (const id of ['tall-sharp-spire', 'cantilevered-anvil', 'natural-hollow-tor', 'natural-arch']) {
        RF.clear();
        const rec = RF.spawn(id, SITE[0], SITE[1], { yaw: 0 });
        if (id === 'natural-arch') walkFrom('archPillarSide', SITE[0] + 46, SITE[1] + 65, 0, 1500);
        else walkFrom(id, SITE[0], SITE[1] + 65, 0, 1500);
      }
      RF.clear();
      return out;
    }, { SITE });
    check('control walk with no formation covers >35 m in 10 s (probe is valid)', blocking.control && blocking.control.dz < -35, blocking.control);
    check('solid spire, anvil pedestal and tor ring stop the player (free 25 s walk covers 91 m south; blocked walk stalls and never rests inside a rock slice)', ['tall-sharp-spire', 'cantilevered-anvil', 'natural-hollow-tor'].every((id) => blocking[id] && blocking[id].stuck > 60 && blocking[id].dz > -75 && blocking[id].final[2] > SITE[1] - 8 && blocking[id].insideRock === false), { spire: blocking['tall-sharp-spire'], anvil: blocking['cantilevered-anvil'], tor: blocking['natural-hollow-tor'] });
    check('the arch pillar blocks a side approach even though the centre opening is walkable (stalls outside the rock, cannot pass to the far side)', blocking.archPillarSide && blocking.archPillarSide.stuck > 60 && blocking.archPillarSide.final[2] > SITE[1] - 5 && blocking.archPillarSide.insideRock === false, blocking.archPillarSide);

    // ---------- 4. Live navmesh feed + server overlay ----------
    await page.evaluate(() => { const I = __island; I.rockFormations.clear(); I.warp(1440, 144 + 40); I.tick(0.001); I.multiplayer.syncNow(); });
    await sleep(900);
    // Send /navmesh and wait for its fresh system confirmation + applied overlay.
    async function requestNav() {
      const before = await page.evaluate(() => __island.multiplayer.chat.messages.length);
      await page.evaluate(() => { __island.multiplayer.sendChat('/navmesh on 80'); });
      for (let i = 0; i < 24; i++) {
        await sleep(150);
        const state = await page.evaluate((before) => { const ms = __island.multiplayer.chat.messages; return { n: ms.length, last: ms.length ? ms[ms.length - 1].text : '', has: !!__island.scene.getObjectByName('navmesh-debug-points') }; }, before);
        if (state.n > before && /Navmesh points ON|Navmesh points hidden/i.test(state.last)) { await sleep(200); return await page.evaluate(() => ({ has: !!__island.scene.getObjectByName('navmesh-debug-points'), last: __island.multiplayer.chat.messages.slice(-1)[0].text.slice(0, 200) })); }
      }
      return { has: await page.evaluate(() => !!__island.scene.getObjectByName('navmesh-debug-points')), last: 'timeout' };
    }
    await requestNav();
    async function redNear(centerX, centerZ, radius) {
      return page.evaluate(({ centerX, centerZ, radius }) => {
        const o = __island.scene.getObjectByName('navmesh-debug-points');
        if (!o) return { present: false };
        const p = o.geometry.attributes.position.array, c = o.geometry.attributes.color.array, n = p.length / 3;
        let red = 0, redNear = 0, greenNear = 0, total = 0;
        for (let i = 0; i < n; i++) {
          const d = Math.hypot(p[i * 3] - centerX, p[i * 3 + 2] - centerZ);
          if (d > radius) continue; total++;
          const isRed = c[i * 3] > 0.9 && c[i * 3 + 1] < 0.3;
          if (isRed) redNear++; if (d < 8 && isRed) red = 1;
          if (d < 14 && !isRed) greenNear++;
        }
        return { present: true, total, redNear, redAtCenter: red === 1, openNearCenter: greenNear };
      }, { centerX, centerZ, radius });
    }
    const navBefore = await redNear(SITE[0], SITE[1], 70);
    const spawnB = await page.evaluate(({ SITE }) => {
      const I = __island, RF = I.rockFormations;
      window.__navBeforeSpawn = { count: I.multiplayer.stats.navSyncCount, total: I.multiplayer.stats.navSync ? I.multiplayer.stats.navSync.total : 0 };
      window.__navRec = RF.spawn('natural-arch', SITE[0], SITE[1], { yaw: 0 });
      return { circles: RF.navCircles(window.__navRec).length };
    }, { SITE });
    await sleep(1600); // 0.5s sync timer + server overlay + auto-resend
    const nav1 = await page.evaluate(({ SITE }) => {
      const I = __island;
      I.multiplayer.syncNow();
      return { navSync: I.multiplayer.stats.navSync, navCount: I.multiplayer.stats.navSyncCount, before: window.__navBeforeSpawn };
    }, { SITE });
    await sleep(300);
    await requestNav();
    const navAfterSpawn = await redNear(SITE[0], SITE[1], 70);
    // corridor check: no blocked (red) terrain nodes right in the walk-through centre
    const corridorClear = await page.evaluate(({ SITE }) => {
      const o = __island.scene.getObjectByName('navmesh-debug-points'); if (!o) return null;
      const p = o.geometry.attributes.position.array, c = o.geometry.attributes.color.array, n = p.length / 3;
      const out = { redCore: 0, openCore: 0, redWide: 0, openFar: 0 };
      for (let i = 0; i < n; i++) {
        const dx = p[i * 3] - SITE[0], dz = p[i * 3 + 2] - SITE[1], red = c[i * 3] > 0.9 && c[i * 3 + 1] < 0.3;
        if (Math.abs(dx) <= 10 && Math.abs(dz) <= 16) { if (red) out.redCore++; else out.openCore++; }
        if (Math.hypot(dx, dz) <= 70) { if (red) out.redWide++; else out.openFar++; }
      }
      return out;
    }, { SITE });
    if (process.env.SHOT) {
      // Stay inside the 80 m overlay radius so the red blocked nodes on the arch are visible.
      await page.evaluate(({ SITE }) => { const I = __island; I.warp(SITE[0], SITE[1] + 68); I.tick(0.001); I.setYaw(0); I.setPitch(0.38); I.tick(0.001); I.multiplayer.syncNow(); }, { SITE });
      await sleep(450); await page.evaluate(() => __island.multiplayer.sendChat('/navmesh on 80')); await sleep(800);
      await page.screenshot({ path: path.join(__dirname, 'rock_formations_navmesh.png') });
    }
    check('spawning the arch feeds its chunk colliders into the live navmesh obstacle catalog (navSync advances, circle count grows by its nav circles)',
      nav1.navCount > nav1.before.count && nav1.navSync && nav1.navSync.total > nav1.before.total && nav1.navSync.total - nav1.before.total === spawnB.circles && spawnB.circles >= 10, { before: nav1.before, after: { count: nav1.navCount, total: nav1.navSync && nav1.navSync.total, circles: spawnB.circles } });
    check('/navmesh live overlay shows red blocked nodes on the arch footprint after spawning (baseline has none there)', navBefore.present && navAfterSpawn.present && navAfterSpawn.redNear > (navBefore.redNear || 0) + 8, { before: navBefore, after: navAfterSpawn });
    check('the arch opening stays walkable on the navmesh: no red nodes in its central corridor, while the legs/feet are blocked', corridorClear && corridorClear.redCore === 0 && corridorClear.openCore > 0 && corridorClear.redWide > 5, corridorClear);

    // ---------- 5. Remove: restore mesh, colliders, navmesh ----------
    const removal = await page.evaluate(({ SITE }) => {
      const I = __island, RF = I.rockFormations;
      for (const id of ['tall-sharp-spire', 'cantilevered-anvil', 'natural-hollow-tor']) RF.spawn(id, SITE[0] + 0, SITE[1] + 0, { yaw: 0 });
      const totalBefore = I.colliders.length; const count = RF.count;
      RF.clear();
      const names = []; I.scene.traverse((o) => { if (o.name && o.name.startsWith('rock-formation-')) names.push(o.name); });
      return { before: totalBefore, after: I.colliders.length, countBefore: count, countAfter: RF.count, names, rockCols: I.colliders.filter((c) => c.rockFormation).length };
    }, { SITE });
    check('clear() removes every formation mesh and every chunk collider, leaving the original collider list intact', removal.countBefore === 4 && removal.countAfter === 0 && removal.names.length === 0 && removal.rockCols === 0 && removal.after === removal.before - 41 - 23 - 29 - 46 && removal.after === boot.totalColliders, removal);
    await sleep(1300);
    await page.evaluate(() => { const I = __island; I.multiplayer.syncNow(); });
    await sleep(250);
    await requestNav();
    const navAfterRemove = await redNear(SITE[0], SITE[1], 70);
    const nav2 = await page.evaluate(() => __island.multiplayer.stats.navSync);
    check('the live navmesh reverts after removing the formations (no leftover blocked nodes in the clearing)', navAfterRemove.present && navAfterRemove.redNear <= (navBefore.redNear || 0) + 2 && nav2 && nav2.total === nav1.before.total, { before: navBefore, afterRemove: navAfterRemove, total: nav2 && nav2.total });

    check('zero page errors across boot, spawn, walking, navmesh overlay and removal', errs.length === 0, errs.slice(0, 5));
  } catch (e) {
    console.error('PROBE ERROR', e); checks.push(false);
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
  const passed = checks.filter(Boolean).length;
  console.log(`RESULT ${passed}/${checks.length} checks passed`);
  process.exit(passed === checks.length && checks.length > 0 ? 0 : 1);
})();
