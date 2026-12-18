// Task 54 regression: broken-building shards settle flat on the real terrain,
// grounded by their actual rendered vertices (not a floating rotated box or
// frozen at an impossible corner-balanced angle).
// Run: SHOT=1 node dbg/task54_shard_rest_quality.js
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 2400) : '')); };
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 240000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 }); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  const ev = (fn, ...args) => page.evaluate(fn, ...args);
  const shot = async (file) => { if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, file) }); };
  await page.goto(`${BASE}/index.html?room=shardrest_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build && window.__island.buildingShards && window.__island.multiplayer.online === true', { timeout: 60000 }); await sleep(700);
  await page.mouse.click(640, 360); await sleep(600);

  const results = {};
  for (const type of ['wall', 'floor_sq', 'l_stairs']) {
    results[type] = await ev((type) => {
      const I = __island, B = I.build, T = THREE, dt = 1 / 60;
      B.exitBuild(); B.clearAll(); I.warp(20, 20);
      const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
      if (!f.ok) return { error: 'foundation ' + JSON.stringify(f) };
      let placed;
      if (type === 'wall') placed = B.placeAt('wall', { type: 'wall', fid: f.piece.id, e: 2 });
      else if (type === 'floor_sq') placed = B.placeAt('floor_sq', { type: 'floor_sq', fid: f.piece.id });
      else placed = B.placeAt('l_stairs', { type: 'l_stairs', sup: f.piece.id, yaw: 0 });
      if (!placed.ok) return { error: 'piece ' + JSON.stringify(placed) };
      const id = placed.piece.id;
      const before = { x: placed.piece.x, z: placed.piece.z };
      I.buildingShards.breakById(id);
      const recs = I.buildingShards.active.filter((r) => r.pieceId === id);
      const initial = recs.map((r) => ({ pos: r.holder.position.toArray(), quat: r.holder.quaternion.toArray() }));
      let steps = 0;
      for (; steps < 260 && !recs.every((r) => r.sleeping); steps++) updateBuildingShards(dt);
      // Extra sleeping steps confirm no late drift while still under the 10s TTL.
      const measure = (r) => {
        r.holder.updateMatrixWorld(true);
        let minGap = Infinity, maxGap = -Infinity, vertices = 0;
        const v = new T.Vector3();
        for (const m of r.meshes) {
          const a = m.geometry.attributes.position;
          for (let i = 0; i < a.count; i++) {
            v.fromBufferAttribute(a, i).applyMatrix4(m.matrixWorld);
            const g = v.y - I.groundAt(v.x, v.z);
            if (g < minGap) minGap = g; if (g > maxGap) maxGap = g; vertices++;
          }
        }
        const p = r.holder.position, e = .14;
        const normal = new T.Vector3(I.groundAt(p.x - e, p.z) - I.groundAt(p.x + e, p.z), 2 * e, I.groundAt(p.x, p.z - e) - I.groundAt(p.x, p.z + e)).normalize();
        const thinLocal = r.thinAxis ? r.thinAxis.clone() : new T.Vector3(r.half[1] <= r.half[0] && r.half[1] <= r.half[2] ? 0 : (r.half[0] <= r.half[2] ? 1 : 0), r.half[1] <= r.half[0] && r.half[1] <= r.half[2] ? 1 : 0, r.half[1] > r.half[0] && r.half[0] > r.half[2] ? 1 : 0);
        if (!r.thinAxis) { const idx = r.half[1] <= r.half[0] && r.half[1] <= r.half[2] ? 1 : (r.half[0] <= r.half[2] ? 0 : 2); thinLocal.set(0, 0, 0).setComponent(idx, 1); }
        const thinWorld = thinLocal.clone().applyQuaternion(r.holder.quaternion).normalize();
        const normalDot = Math.abs(thinWorld.dot(normal));
        return { type: r.type, index: r.index, sleeping: r.sleeping, rest: r.rest, settling: r.settling, age: r.age, settledAge: r.settledAge ?? null,
          gap: minGap, recGap: r.restGap ?? null, normalDot, recNormalDot: r.restNormalDot ?? null, tiltDeg: Math.acos(Math.min(1, normalDot)) * 180 / Math.PI,
          vertices, triCount: r.triangleCount, dx: p.x - initial[r.index]?.pos[0], dz: p.z - initial[r.index]?.pos[2],
          quatChanged: Math.abs(Math.abs(r.holder.quaternion.dot(new T.Quaternion(...(initial[recs.indexOf(r)]?.quat || [0, 0, 0, 1])))) - 1),
          initialGap: (() => { const q = new T.Quaternion(...initial[recs.indexOf(r)].quat); const ip = initial[recs.indexOf(r)].pos; let m = Infinity; const sv = new T.Vector3(); for (const mesh of r.meshes) { const a = mesh.geometry.attributes.position; for (let i = 0; i < a.count; i++) { sv.fromBufferAttribute(a, i); sv.y -= ip[1] - r.holder.position.y; sv.applyQuaternion(q); const g = ip[1] + sv.y - I.groundAt(ip[0] + sv.x, ip[2] + sv.z); if (g < m) m = g; } } return m; })(),
          rest: r.rest };
      };
      const rows = recs.map(measure);
      return { steps, simulatedSeconds: steps * dt, count: recs.length, rows, stats: I.buildingShards.stats,
        allSleep: recs.every((r) => r.sleeping && r.rest), maxAge: Math.max(...rows.map((r) => r.age)), stillActive: I.buildingShards.active.length };
    }, type);
  }

  for (const type of ['wall', 'floor_sq', 'l_stairs']) {
    const r = results[type];
    const rows = r.rows || [];
    const worstGap = rows.length ? Math.max(...rows.map((x) => Math.abs(x.gap))) : null;
    const worstTilt = rows.length ? Math.max(...rows.map((x) => x.tiltDeg)) : null;
    const minFlat = rows.length ? Math.min(...rows.map((x) => x.normalDot)) : null;
    const oldFloating = rows.filter((x) => x.gap > .02).length;
    check(`${type}: all five shards stop flying, tumble and settle within the existing ≤4.2s window (not frozen mid-air)`, r.count === 5 && r.allSleep && r.maxAge <= 4.2 && rows.every((x) => x.sleeping && x.rest && x.tiltDeg < 2 && x.age <= 4.2), { steps: r.steps, simulatedSeconds: r.simulatedSeconds, maxAge: r.maxAge, count: r.count, rows: rows.map((x) => ({ i: x.index, age: +x.age.toFixed(3), settledAge: x.settledAge === null ? null : +x.settledAge.toFixed(3), gap: +x.gap.toFixed(5), tilt: +x.tiltDeg.toFixed(3) })) });
    check(`${type}: every resting shard is grounded by actual rendered vertices within 5 mm of terrain (no floating AABB-corner support)`, rows.length === 5 && worstGap <= .005 && rows.every((x) => Math.abs(x.gap - x.recGap) < 1e-4), { worstVertexGapMeters: worstGap, oldFloatingVertices: oldFloating, perShard: rows.map((x) => ({ gapMm: +(x.gap * 1000).toFixed(3), recordedGapMm: x.recGap === null ? null : +(x.recGap * 1000).toFixed(3), vertices: x.vertices })) });
    check(`${type}: every shard lies flat on its broad face along the local terrain normal, never on an impossible edge/corner angle`, rows.length === 5 && minFlat >= .999 && worstTilt < 2 && rows.every((x) => x.recNormalDot >= .999), { worstTiltDeg: worstTilt, minThinAxisDotTerrainNormal: minFlat, perShard: rows.map((x) => ({ i: x.index, tiltDeg: +x.tiltDeg.toFixed(3), normalDot: x.recNormalDot === null ? null : +x.recNormalDot.toFixed(5) })) });
  }
  const allRows = Object.values(results).flatMap((r) => r.rows || []);
  check('resting flat does not undo the break burst: every shard still travelled well away (≥1.5 m) and most ended substantially rotated from their launch pose', allRows.length === 15 && allRows.every((r) => Math.hypot(r.dx, r.dz) >= 1.5) && allRows.filter((r) => r.quatChanged > .05).length >= 10, { minTravel: Math.min(...allRows.map((r) => Math.hypot(r.dx, r.dz))), rotated: allRows.filter((r) => r.quatChanged > .05).length, byType: Object.fromEntries(Object.entries(results).map(([k, r]) => [k, r.rows.map((x) => ({ i: x.index, travel: +Math.hypot(x.dx, x.dz).toFixed(2), quatDotDelta: +x.quatChanged.toFixed(3), age: +x.age.toFixed(2) }))])) });
  check('the shard stats record the settled rest transitions; every settled shard is counted and no console/page errors occurred', results.wall && results.wall.stats && typeof results.wall.stats.settled === 'number' && allRows.length === 15 && errs.length === 0, { stats: results.wall && results.wall.stats, errs: errs.slice(0, 4) });

  // Visual evidence: collapse a more substantial set of walls around a
  // foundation and inspect the resting pile from a close ground viewpoint.
  if (process.env.SHOT) {
    const sceneInfo = await ev(() => {
      const I = __island, B = I.build, sleep = () => new Promise((r) => setTimeout(r, 20));
      B.exitBuild(); B.clearAll(); I.warp(20, 20);
      B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
      const f = B.pieces[0]; const walls = [];
      for (const e of [0, 2, 4]) { const p = B.placeAt('wall', { type: 'wall', fid: f.id, e }); if (p.ok) walls.push(p.piece.id); }
      for (const id of walls) I.buildingShards.breakById(id);
      return { walls: walls.length, active: I.buildingShards.active.length };
    });
    await sleep(2200);
    await ev(() => { const I = __island; I.warp(0, -11); I.setYaw(Math.PI); I.setPitch(-0.24); I.setDayTime(.36); });
    await sleep(700);
    await shot('task54_shards_at_rest.png');
    results.shot = await ev(() => ({ active: __island.buildingShards.active.length, sleeping: __island.buildingShards.active.filter((r) => r.sleeping).length, pose: { x: __island.player.pos.x, y: __island.player.pos.y, z: __island.player.pos.z, yaw: __island.yaw, pitch: __island.camera.rotation.x } }));
    check('visual-evidence scene spawned real shards and reached rest for inspection', results.shot.active > 0 && results.shot.sleeping === results.shot.active, { sceneInfo, after: results.shot });
  }
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1; await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
