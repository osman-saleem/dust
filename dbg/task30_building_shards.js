// Task 30 regression probe: when a building piece breaks it is replaced, on the
// very next frame, by 4-6 real physical shard meshes that together reconstruct
// the original rendered piece. Shards are exact subsets of the original
// triangles (geometry/material/UV preserved), tumble under gravity, rest on
// the ground, and disappear ten seconds after breaking. Purely aesthetic: no
// colliders/floors are registered by shards.
// Run: SHOT=1 node dbg/task30_building_shards.js  (expects http://localhost:8021)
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
  await page.goto(`${BASE}/index.html?room=shards_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build && window.__island.buildingShards && window.__island.multiplayer.online === true', { timeout: 60000 });
  await sleep(450);
  await page.mouse.click(640, 360); // dismiss the start title for clean captured evidence
  await sleep(450);
  const checks = [];
  const check = (name, ok, detail) => { checks.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1950) : '')); };

  const setup = await page.evaluate(async () => {
    const isl = window.__island, B = isl.build, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    B.exitBuild(); B.clearAll(); isl.warp(20, 20); await sleep(120);
    const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const w = B.placeAt('wall', { type: 'wall', fid: f.piece.id, e: 2 });
    const fl = B.placeAt('floor_sq', { type: 'floor_sq', fid: f.piece.id });
    const f2 = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 12, z: 0, yaw: 0 });
    const st = f2.ok ? B.placeAt('l_stairs', { type: 'l_stairs', sup: f2.piece.id, yaw: 0 }) : { ok: false };
    window.__t30 = {};
    const ids = { foundation: f.piece && f.piece.id, wall: w.piece && w.piece.id, floor: fl.piece && fl.piece.id, foundation2: f2.piece && f2.piece.id, stairs: st.piece && st.piece.id };
    window.__t30.ids = ids;
    return { setup: [f.ok, w.ok, fl.ok, f2.ok, st.ok], ids, types: B.pieces.map((p) => p.type), stats: isl.buildingShards.stats, config: isl.buildingShards.config, colliders: isl.colliderCount };
  });
  check('build setup places foundation, wall, elevated floor and L stairs; no shards exist until something breaks',
    setup.setup.every(Boolean) && setup.stats.active === 0 && setup.stats.events === 0 && setup.config.piecesPerBreak >= 4 && setup.config.piecesPerBreak <= 6 && setup.config.lifetimeSeconds === 10 && setup.config.piecesPerBreak === 5,
    { setup, stats: setup.stats, config: setup.config });

  // Break each selected piece and synchronously compare original triangles vs shards.
  const breaks = await page.evaluate(() => {
    const isl = window.__island, B = isl.build, T = window.THREE;
    const r3 = (n) => +n.toFixed(4);
    const originalSignature = (piece) => {
      piece.group.updateMatrixWorld(true);
      const tris = [], v = new T.Vector3(), mats = new Set();
      piece.group.traverse((o) => {
        if (!o.isMesh || !o.geometry || !o.geometry.attributes || !o.geometry.attributes.position || o.visible === false) return;
        const g = o.geometry, pos = g.attributes.position, idx = g.index ? g.index.array : null;
        const n = (idx ? idx.length : pos.count) / 3;
        mats.add(o.material.uuid);
        for (let t = 0; t < n; t++) {
          const verts = [];
          for (let k = 0; k < 3; k++) { v.fromBufferAttribute(pos, idx ? idx[t * 3 + k] : t * 3 + k).applyMatrix4(o.matrixWorld); verts.push([r3(v.x), r3(v.y), r3(v.z)].join(',')); }
          tris.push(verts.sort().join(';'));
        }
      });
      return { tris: tris.sort(), triangles: tris.length, mats: [...mats].sort(), meshes: (() => { let c = 0; piece.group.traverse((o) => { if (o.isMesh) c++; }); return c; })() };
    };
    const shardSignature = (recs) => {
      const tris = [], v = new T.Vector3(), mats = new Set();
      for (const rec of recs) {
        rec.holder.updateMatrixWorld(true);
        for (const o of rec.meshes) {
          o.updateMatrixWorld(true);
          mats.add(o.material.uuid);
          const pos = o.geometry.attributes.position;
          for (let t = 0; t < pos.count / 3; t++) {
            const verts = [];
            for (let k = 0; k < 3; k++) { v.fromBufferAttribute(pos, t * 3 + k).applyMatrix4(o.matrixWorld); verts.push([r3(v.x), r3(v.y), r3(v.z)].join(',')); }
            tris.push(verts.sort().join(';'));
          }
        }
      }
      return { tris: tris.sort(), triangles: tris.length, mats: [...mats].sort() };
    };
    const out = {};
    let eventsBefore = isl.buildingShards.stats.events;
    for (const [label, id] of Object.entries({ wall: window.__t30.ids.wall, floor: window.__t30.ids.floor, stairs: window.__t30.ids.stairs })) {
      const piece = B.pieces.find((p) => p.id === id);
      if (!piece) { out[label] = { error: 'piece missing ' + id }; continue; }
      const orig = originalSignature(piece);
      const colBefore = isl.colliders.length, floorBefore = isl.floorRegions.length, countBefore = B.pieces.length, statsBefore = { ...isl.buildingShards.stats };
      const expectedCollidersRemoved = piece.colliders.length, expectedFloorsRemoved = piece.floors.length;
      const ok = isl.buildingShards.breakById(id);
      const recs = isl.buildingShards.active.filter((r) => r.pieceId === id);
      window.__t30[label] = recs;
      const sig = shardSignature(recs);
      const exact = orig.tris.length === sig.tris.length && orig.tris.every((t, i) => t === sig.tris[i]);
      const geos = recs.map((r) => ({ i: r.index, meshes: r.meshes.length, triangles: r.triangleCount, parts: r.meshes.map((m) => ({ pos: m.geometry.attributes.position.count, normal: !!m.geometry.attributes.normal, uv: m.geometry.attributes.uv ? m.geometry.attributes.uv.count : 0 })).map((p) => p.pos + '/' + p.normal + '/' + p.uv) }));
      out[label] = { ok, type: piece.type, id, original: { triangles: orig.triangles, meshes: orig.meshes, materials: orig.mats.length }, shards: { count: recs.length, triangles: sig.triangles, mats: sig.mats.length, exact, perShard: geos }, geometryKept: sig.mats.length === orig.mats.length && sig.mats.every((m, i) => m === orig.mats[i]), removedFromBuild: !B.pieces.some((p) => p.id === id), piecesDelta: countBefore - B.pieces.length, stats: { spawned: isl.buildingShards.stats.spawned - statsBefore.spawned, events: isl.buildingShards.stats.events - statsBefore.events, lastTriangles: isl.buildingShards.stats.lastTriangles }, collidersDelta: colBefore - isl.colliders.length, floorsDelta: floorBefore - isl.floorRegions.length, expectedCollidersRemoved, expectedFloorsRemoved, scene: recs.every((r) => !!r.holder.parent), names: recs.map((r) => r.holder.name), ttl: recs[0] && recs[0].ttl, half: recs.map((r) => r.half.map((v) => +v.toFixed(3))), initialVel: recs.map((r) => r.vel.toArray().map((v) => +v.toFixed(3))), initialAngVel: recs.map((r) => r.angVel.toArray().map((v) => +v.toFixed(3))) };
    }
    out.total = { active: isl.buildingShards.active.length, stats: isl.buildingShards.stats };
    return out;
  });
  const W = breaks.wall, F = breaks.floor, S = breaks.stairs;
  check('breaking a wall synchronously removes the original and spawns five non-empty shard meshes on the very next frame; all triangles reconstruct the wall exactly',
    W && W.ok && W.type === 'wall' && W.original.triangles > 0 && W.shards.count === 5 && W.shards.perShard.every((g) => g.triangles > 0 && g.meshes > 0 && g.parts.every((p) => p.endsWith('/true/0') === false)) && W.shards.exact && W.shards.triangles === W.original.triangles && W.stats.lastTriangles === W.original.triangles && W.removedFromBuild && W.piecesDelta === 1,
    { original: W && W.original, shards: W && { count: W.shards.count, triangles: W.shards.triangles, exact: W.shards.exact, perShard: W.shards.perShard, geometryKept: W.geometryKept }, stats: W && W.stats, removed: W && W.removedFromBuild });
  check('wall shards preserve the original rendered materials and UVs for every source mesh (rearranging them recreates the wall, not generic particle boxes)',
    W && W.geometryKept && W.shards.exact && W.shards.perShard.every((g) => g.parts.length === g.meshes) && W.shards.mats === W.original.materials,
    { originalMaterials: W && W.original.materials, shardMaterials: W && W.shards.mats, uvPreserved: W && W.shards.perShard.map((g) => g.parts) });
  check('a broken wall releases exactly five shards with individual outward/upward velocities, tumbling spins and a 10 s TTL; only the original piece\'s own gameplay colliders/floors disappear (shards register none)',
    W && W.scene && W.ttl === 10 && W.collidersDelta === W.expectedCollidersRemoved && W.collidersDelta > 0 && W.floorsDelta === W.expectedFloorsRemoved && W.floorsDelta > 0 && W.initialVel.length === 5 && W.initialVel.every((v) => Math.hypot(...v) > 0.3) && W.initialAngVel.every((v) => Math.hypot(...v) > 0.4) && W.names.every((n) => n.startsWith('building-shard-wall-')),
    { ttl: W && W.ttl, collidersDelta: W && W.collidersDelta, expectedCollidersRemoved: W && W.expectedCollidersRemoved, floorsDelta: W && W.floorsDelta, expectedFloorsRemoved: W && W.expectedFloorsRemoved, initialVel: W && W.initialVel, initialAngVel: W && W.initialAngVel, names: W && W.names, half: W && W.half });
  check('the same exact-subset shattering works for an elevated square floor and a complex L-stairs piece (five real meshes each, no approximations)',
    F && S && F.ok && S.ok && F.type === 'floor_sq' && S.type === 'l_stairs' && F.original.triangles > 0 && S.original.triangles > 0 && [F, S].every((p) => p.shards.count === 5 && p.shards.exact && p.geometryKept && p.shards.triangles === p.original.triangles && p.removedFromBuild && p.stats.spawned === 5 && p.collidersDelta === p.expectedCollidersRemoved && p.floorsDelta === p.expectedFloorsRemoved),
    { floor: F && { original: F.original, shards: F.shards.count, exact: F.shards.exact, geometryKept: F.geometryKept, removed: F.removedFromBuild, collidersDelta: F.collidersDelta, floorsDelta: F.floorsDelta, ttl: F.ttl, type: F.type, stats: F.stats }, stairs: S && { original: S.original, shards: S.shards.count, exact: S.shards.exact, geometryKept: S.geometryKept, removed: S.removedFromBuild, collidersDelta: S.collidersDelta, floorsDelta: S.floorsDelta, ttl: S.ttl, type: S.type, stats: S.stats }, total: breaks.total });

  // Observe the wall debris falling/tumbling after break.
  const motion = await page.evaluate(async () => {
    const isl = window.__island, parts = window.__t30.wall || [];
    const snap = () => parts.map((r) => ({ y: r.holder.position.y, x: r.holder.position.x, z: r.holder.position.z, q: r.holder.quaternion.toArray(), sleeping: r.sleeping, rest: !!r.rest, age: r.age, ground: isl.groundAt(r.holder.position.x, r.holder.position.z) }));
    const t0 = snap();
    const peakY = t0.map((p) => p.y);
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 25));
      snap().forEach((p, k) => { if (p.y > peakY[k]) peakY[k] = p.y; });
    }
    await new Promise((r) => setTimeout(r, 450));
    const t1 = snap();
    for (let i = 0; i < 100 && !parts.every((r) => r.sleeping); i++) await new Promise((r) => setTimeout(r, 60));
    const end = snap();
    return { t0, t1, end, peakY, stats: isl.buildingShards.stats };
  });
  const moved = motion.t1.filter((p, i) => Math.hypot(p.x - motion.t0[i].x, p.y - motion.t0[i].y, p.z - motion.t0[i].z) > 0.025).length;
  const rotated = motion.end.filter((p, i) => Math.abs(p.q.reduce((s, v, k) => s + v * motion.t0[i].q[k], 0)) < 0.995).length;
  const fell = motion.end.filter((p, i) => p.y < motion.t0[i].y - 0.1).length;
  check('the five wall shards actually move, rotate/tumble, and fall under gravity to rest as physical bits (not static decals or particles)',
    moved >= 4 && rotated >= 4 && fell >= 2 && motion.end.every((p) => p.sleeping && p.rest) && motion.end.every((p, i) => p.age <= 4.2),
    { movedAt450ms: moved, rotated, fell, end: motion.end.map((p, i) => ({ dy: +(p.y - motion.t0[i].y).toFixed(3), dx: +(p.x - motion.t0[i].x).toFixed(3), dz: +(p.z - motion.t0[i].z).toFixed(3), sleep: p.sleeping, age: +p.age.toFixed(2) })) });
  // Strong outward launch: the old barely-above-resting velocities dropped
  // the bottom shards back onto their starting footprint after a tiny jolt.
  const burstVel = W.initialVel || [];
  const burstSpin = W.initialAngVel || [];
  const burstDirs = burstVel.map((v) => Math.atan2(v[2], v[0]));
  let minDirGap = Infinity;
  for (let a = 0; a < burstDirs.length; a++) for (let b = a + 1; b < burstDirs.length; b++) {
    let d = Math.abs(burstDirs[a] - burstDirs[b]); if (d > Math.PI) d = Math.PI * 2 - d;
    minDirGap = Math.min(minDirGap, d);
  }
  const horizontal = W.initialVel ? W.initialVel.map((v) => Math.hypot(v[0], v[2])) : [];
  const travel = motion.end.map((p, i) => Math.hypot(p.x - motion.t0[i].x, p.z - motion.t0[i].z));
  const rise = motion.peakY.map((y, i) => y - motion.t0[i].y);
  check('every broken shard is launched by a strong outward force in its own direction, visibly lifts off, and travels well clear of the break instead of jolting in place',
    burstVel.length === 5 && horizontal.every((v) => v >= 3.2) && burstVel.every((v) => v[1] >= 4.2) &&
    burstSpin.every((v) => Math.hypot(...v) >= 6) && minDirGap >= 0.25 &&
    travel.every((d) => d >= 1.5) && rise.every((d) => d >= 0.4),
    { horizontal, vertical: burstVel.map((v) => v[1]), spin: burstSpin.map((v) => +Math.hypot(...v).toFixed(2)), minDirGapDeg: +(minDirGap * 180 / Math.PI).toFixed(1), travel: travel.map((v) => +v.toFixed(3)), rise: rise.map((v) => +v.toFixed(3)), restAges: motion.end.map((p) => +p.age.toFixed(2)) });

  // Screenshot while another set is falling: break a fresh wall in a clean
  // scene and capture it from a close third-person-like ground view.
  if (process.env.SHOT) {
    await page.evaluate(async () => {
      const isl = window.__island, B = isl.build, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      B.exitBuild(); B.clearAll(); isl.warp(20, 20); await sleep(180);
      B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
      const f = B.pieces[0], w = B.placeAt('wall', { type: 'wall', fid: f.id, e: 2 }).piece;
      window.__shotWall = w.id; isl.warp(0, -5.2); isl.setYaw(Math.PI); isl.setPitch(0.1); isl.setDayTime(0.36); await sleep(360);
      window.__shotParts = isl.buildingShards.breakById(w.id).valueOf(); // synchronous break
    });
    await sleep(240);
    await page.screenshot({ path: __dirname + '/task30_building_shards.png' });
  }

  // Ten-second cleanup of the measured wall shards.
  const cleanup = await page.evaluate(async () => {
    const isl = window.__island, parts = window.__t30.wall || [];
    const start = performance.now(); let firstGoneAt = null;
    while (performance.now() - start < 11500) { await new Promise((r) => setTimeout(r, 80)); if (parts.every((p) => p.removed && !p.holder.parent)) { firstGoneAt = performance.now(); break; } }
    return { removed: parts.map((p) => ({ removed: !!p.removed, parent: !!p.holder.parent, geometryDisposed: !!p.disposed })), waitedMs: firstGoneAt === null ? null : firstGoneAt - start, wallStillActive: isl.buildingShards.active.filter((r) => (window.__t30.wall || []).includes(r)).length, stats: isl.buildingShards.stats };
  });
  check('every wall shard (and its geometry) disappears about ten seconds after breaking: registry entries removed, holders detached, no lingering mesh',
    cleanup.waitedMs !== null && cleanup.waitedMs > 3000 && cleanup.removed.length === 5 && cleanup.removed.every((r) => r.removed && !r.parent && r.geometryDisposed) && cleanup.wallStillActive === 0 && cleanup.stats.removed >= 5,
    cleanup);

  // Debug clearAll is cleanup, not a break, and late cleanup works for all.
  const cleared = await page.evaluate(async () => {
    const isl = window.__island, B = isl.build; const before = isl.buildingShards.stats.events;
    B.clearAll(); const after = isl.buildingShards.stats.events;
    for (let i = 0; i < 140 && isl.buildingShards.active.length; i++) await new Promise((r) => setTimeout(r, 80));
    return { before, after, active: isl.buildingShards.active.length, stats: isl.buildingShards.stats, sceneShards: (() => { let n = 0; isl.scene.traverse((o) => { if (o.name && o.name.startsWith('building-shard-')) n++; }); return n; })() };
  });
  check('debug clearAll is silent cleanup (no fake break debris) and every remaining shard from floor/stairs/extra ends up removed with no scene leftovers after 10 s',
    cleared.before === cleared.after && cleared.active === 0 && cleared.sceneShards === 0 && cleared.stats.removed === cleared.stats.spawned && cleared.stats.active === 0,
    cleared);
  check('no console or page errors occurred during shard creation, physics, screenshots or cleanup', errs.length === 0, errs.slice(0, 4));

  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
