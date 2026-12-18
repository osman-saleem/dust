// Task 31 regression probe: engineering-style building stability.
//  - every piece gets a percentage; foundations are always100.
//  - a single narrow column is finite; a wider 3x3 foundation platform carries
//    a strictly taller central column.
//  - horizontal floor cantilevers are finite (stability drops per tile).
//  - a piece placed with <=0 stability breaks immediately into its5 shards.
//  - breaking a support cascades through pieces that are not in the legacy
//    explicit fid/sup tree (e.g. snapFloor -> wall -> wall), collapsing all
//    disconnected load to zero with the same shard animation.
// Run: node dbg/task31_building_stability.js  (expects http://localhost:8021)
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
  await page.goto(`${BASE}/index.html?room=stability_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build && window.__island.build.stabilityOf && window.__island.buildingShards && window.__island.multiplayer.online === true', { timeout: 60000 });
  await sleep(500);
  const checks = [];
  const check = (name, ok, detail) => { checks.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1950) : '')); };

  const data = await page.evaluate(async () => {
    const isl = window.__island, B = isl.build, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    B.exitBuild(); isl.setDayTime(0.30);
    const out = {};
    const fresh = async () => { B.clearAll(); isl.warp(30, 30); await sleep(110); };
    const stat = () => ({ active: isl.buildingShards.active.length, spawned: isl.buildingShards.stats.spawned, events: isl.buildingShards.stats.events, removed: isl.buildingShards.stats.removed });
    const stabs = () => B.stabilities.map((s) => ({ ...s }));

    // ---------- A. single narrow floor+column ----------
    await fresh();
    const f0 = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const fl0 = B.placeAt('floor_sq', { type: 'floor_sq', fid: f0.piece.id });
    out.narrow = { foundation: { ok: f0.ok, stability: f0.piece.stability }, floor: { ok: fl0.ok, stability: fl0.piece.stability }, walls: [] };
    let prev = fl0.piece;
    for (let i = 1; i <= 24 && prev; i++) {
      const before = stat();
      const r = B.placeAt('wall', { type: 'wall', sup: prev.id });
      const now = stat();
      out.narrow.walls.push({ i, ok: r.ok, reason: r.reason || null, stability: r.piece ? r.piece.stability : null, stillThere: !!(r.piece && B.pieces.includes(r.piece)), shards: now.spawned - before.spawned, events: now.events - before.events });
      if (!r.ok) break;
      prev = r.piece;
    }
    out.narrow.accepted = out.narrow.walls.filter((w) => w.ok).length;
    out.narrow.failed = out.narrow.walls.find((w) => !w.ok) || null;
    out.narrow.remaining = stabs();
    out.narrow.pieceCount = B.pieces.length;

    // ---------- B. wider 3x3 foundation platform + floor slab -> taller center tower ----------
    await fresh();
    const bases = [];
    for (const dx of [-3, 0, 3]) for (const dz of [-3, 0, 3]) {
      const r = B.placeAt('foundation_sq', { type: 'foundation_sq', x: dx, z: dz, yaw: 0 });
      bases.push({ dx, dz, ok: r.ok, id: r.piece && r.piece.id, stability: r.piece && r.piece.stability });
    }
    const floors = [];
    for (const b of bases) {
      if (!b.ok) continue;
      const r = B.placeAt('floor_sq', { type: 'floor_sq', fid: b.id });
      floors.push({ dx: b.dx, dz: b.dz, ok: r.ok, id: r.piece && r.piece.id, stability: r.piece && r.piece.stability, reason: r.reason || null });
    }
    const middle = floors.find((q) => q.dx === 0 && q.dz === 0 && q.ok);
    out.wide = { bases, floors, centerFloor: middle, walls: [] };
    prev = middle && B.pieces.find((p) => p.id === middle.id);
    for (let i = 1; i <= 24 && prev; i++) {
      const before = stat();
      const r = B.placeAt('wall', { type: 'wall', sup: prev.id });
      const now = stat();
      out.wide.walls.push({ i, ok: r.ok, reason: r.reason || null, stability: r.piece ? r.piece.stability : null, stillThere: !!(r.piece && B.pieces.includes(r.piece)), shards: now.spawned - before.spawned });
      if (!r.ok) break;
      prev = r.piece;
    }
    out.wide.accepted = out.wide.walls.filter((w) => w.ok).length;
    out.wide.failed = out.wide.walls.find((w) => !w.ok) || null;
    out.wide.remaining = stabs();
    out.wide.pieceCount = B.pieces.length;

    // ---------- C. finite horizontal cantilever from one foundation ----------
    await fresh();
    const f2 = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const a0 = B.placeAt('floor_sq', { type: 'floor_sq', fid: f2.piece.id });
    out.cantilever = { anchor: { ok: a0.ok, id: a0.piece && a0.piece.id, stability: a0.piece && a0.piece.stability }, rows: [] };
    let fp = a0.piece;
    for (let i = 1; i <= 30 && fp; i++) {
      const before = stat();
      const r = B.placeAt('floor_sq', { type: 'floor_sq', x: 3 * i, z: 0, yaw: 0, snapFloor: fp.id });
      const now = stat();
      out.cantilever.rows.push({ i, x: 3 * i, ok: r.ok, reason: r.reason || null, stability: r.piece ? r.piece.stability : null, stillThere: !!(r.piece && B.pieces.includes(r.piece)), shards: now.spawned - before.spawned });
      if (!r.ok) break;
      fp = r.piece;
    }
    out.cantilever.accepted = out.cantilever.rows.filter((r) => r.ok).length;
    out.cantilever.failed = out.cantilever.rows.find((r) => !r.ok) || null;
    out.cantilever.remaining = stabs();
    out.cantilever.pieceCount = B.pieces.length;

    // ---------- D. cascade collapse beyond legacy explicit dependency tree ----------
    await fresh();
    const f3 = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const A = B.placeAt('floor_sq', { type: 'floor_sq', fid: f3.piece.id });
    const Bf = B.placeAt('floor_sq', { type: 'floor_sq', x: 3, z: 0, yaw: 0, snapFloor: A.piece.id });
    const wA = B.placeAt('wall', { type: 'wall', sup: A.piece.id });
    const w1 = B.placeAt('wall', { type: 'wall', sup: Bf.piece.id });
    const w2 = w1.ok ? B.placeAt('wall', { type: 'wall', sup: w1.piece.id }) : { ok: false };
    const setup = { f: [f3.ok, f3.piece && f3.piece.stability], A: [A.ok, A.piece && A.piece.stability], B: [Bf.ok, Bf.piece && Bf.piece.stability], wA: [wA.ok, wA.piece && wA.piece.stability], w1: [w1.ok, w1.piece && w1.piece.stability], w2: [w2.ok, w2.piece && w2.piece.stability], count: B.pieces.length };
    const beforeD = stat();
    const broke = isl.buildingShards.breakById(A.piece.id);
    const afterD = stat();
    out.cascade = { setup, broke, before: beforeD, after: afterD, remaining: stabs(), remainingTypes: B.pieces.map((p) => p.type), remainingRaw: B.pieces.map((p) => ({ id: p.id, type: p.type })), eventsDelta: afterD.events - beforeD.events, spawnedDelta: afterD.spawned - beforeD.spawned, removedPieces: setup.count - B.pieces.length };
    await sleep(120);
    const removedIds = [A.piece.id, Bf.piece.id, wA.piece.id, w1.piece.id, w2.piece.id];
    out.cascade.removedIds = removedIds;
    const parts = isl.buildingShards.active.filter((r) => removedIds.includes(r.pieceId)).map((r) => ({ pieceId: r.pieceId, type: r.type, count: isl.buildingShards.active.filter((q) => q.pieceId === r.pieceId).length, ttl: r.ttl, parent: !!r.holder.parent })).filter((v, i, a) => a.findIndex((x) => x.pieceId === v.pieceId) === i);
    out.cascade.shardGroups = parts;

    // ---------- E. removing a foundation brings down its entire attached stack ----------
    await fresh();
    const f4 = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    const fl4 = B.placeAt('floor_sq', { type: 'floor_sq', fid: f4.piece.id });
    const sw1 = B.placeAt('wall', { type: 'wall', sup: fl4.piece.id });
    const sw2 = B.placeAt('wall', { type: 'wall', sup: sw1.piece.id });
    const beforeE = stat();
    const countE = B.pieces.length;
    const brokeE = isl.buildingShards.breakById(f4.piece.id);
    const afterE = stat();
    out.foundationCascade = { setup: [f4.ok, fl4.ok, sw1.ok, sw2.ok], count: countE, broke: brokeE, remaining: B.pieces.length, remainingStabs: stabs(), eventsDelta: afterE.events - beforeE.events, spawnedDelta: afterE.spawned - beforeE.spawned, foundationStab: f4.piece.stability };
    return out;
  });

  const N = data.narrow, W = data.wide, H = data.cantilever, D = data.cascade, E = data.foundationCascade;
  check('foundations report exactly 100% stability and every non-foundation receives a finite numeric percentage while standing',
    N.foundation.ok && N.foundation.stability === 100 && N.floor.ok && typeof N.floor.stability === 'number' && N.floor.stability > 0 && N.floor.stability < 100 && N.remaining.every((s) => s.stability > 0 && s.stability <= 100 && typeof s.supportVoltage === 'number' && s.supportVoltage > 25),
    { foundation: N.foundation, floor: N.floor, remaining: N.remaining });

  const nw = N.walls.filter((w) => w.ok);
  check('a narrow single-foundation column is finite: stability decreases every storey, accepted walls stay standing, then a fresh placement at negative/zero stability breaks immediately',
    nw.length >= 4 && nw.length <= 12 && nw.every((w, i) => w.stability > 0 && w.stillThere && w.shards === 0 && (i === 0 || w.stability < nw[i - 1].stability)) && N.failed && N.failed.ok === false && N.failed.reason === 'unstable' && N.failed.stability <= 0 && !N.failed.stillThere && N.failed.shards === 5 && N.failed.events === 1 && N.pieceCount === N.remaining.length && N.pieceCount === nw.length + 2,
    { acceptedWalls: nw.length, stabilities: nw.map((w) => w.stability), failed: N.failed, pieceCount: N.pieceCount, remaining: N.remaining });

  check('a wider 3x3 foundation platform with connected floor slab carries a strictly taller central column than the narrow column (no blanket fixed height cap)',
    W.bases.every((b) => b.ok && b.stability === 100) && W.floors.length === 9 && W.floors.every((q) => q.ok && q.stability > 0) && W.centerFloor && W.centerFloor.stability > 0 && W.accepted > N.accepted && W.accepted >= 8 && W.accepted <= 14 && W.failed && W.failed.reason === 'unstable' && W.failed.stability <= 0 && !W.failed.stillThere && W.failed.shards === 5 && W.pieceCount === 9 + 9 + W.accepted,
    { narrowAcceptedWalls: N.accepted, wideAcceptedWalls: W.accepted, wideFloors: W.floors.map((q) => ({ dx: q.dx, dz: q.dz, ok: q.ok, stability: q.stability })), wideWalls: W.walls.map((w) => ({ i: w.i, ok: w.ok, stability: w.stability })), failed: W.failed, pieceCount: W.pieceCount });

  const hr = H.rows.filter((r) => r.ok);
  check('horizontal reach is finite too: each outward floor tile decays stability, accepted tabs remain standing and the first overloaded tile below zero breaks immediately into five shards',
    H.anchor.ok && H.anchor.stability > 0 && hr.length >= 4 && hr.length <= 20 && hr.every((r, i) => r.stability > 0 && r.stillThere && r.shards === 0 && (i === 0 || r.stability < hr[i - 1].stability)) && H.failed && H.failed.reason === 'unstable' && H.failed.stability <= 0 && !H.failed.stillThere && H.failed.shards === 5 && H.pieceCount === hr.length + 2 && H.remaining.every((s) => s.stability > 0),
    { acceptedOutwardTiles: hr.length, distancesOfAccepted: hr.map((r) => r.x), stabilities: hr.map((r) => r.stability), firstFailure: H.failed && { x: H.failed.x, reason: H.failed.reason, stability: H.failed.stability, shards: H.failed.shards }, remainingPieces: H.pieceCount });

  check('cascade setup is fully stable: foundation > floor A > snapped floor B > wall1 > wall2 plus a wall on A; every piece has positive stability',
    D.setup.f[0] && D.setup.f[1] === 100 && D.setup.count === 6 && ['A', 'B', 'wA', 'w1', 'w2'].every((k) => D.setup[k][0] && D.setup[k][1] > 0 && D.setup[k][1] <= 100),
    { setup: D.setup, beforeShards: D.before });

  check('breaking floor A collapses the entire structure: snapped floor B and its two stacked walls (not in legacy fid/sup recursion) fall to zero and break with the shard animation, leaving only the foundation',
    D.broke === true && D.removedPieces === 5 && D.remainingTypes.length === 1 && D.remainingTypes[0] === 'foundation_sq' && D.remaining[0].stability === 100 && D.eventsDelta === 5 && D.spawnedDelta === 25 && D.shardGroups.length === 5 && D.shardGroups.every((g) => g.count === 5 && g.ttl === 10 && g.parent),
    { broke: D.broke, removedPieces: D.removedPieces, remainingTypes: D.remainingTypes, remaining: D.remaining, eventsDelta: D.eventsDelta, spawnedDelta: D.spawnedDelta, shardGroups: D.shardGroups });

  check('removing the foundation of an attached stack breaks the foundation, floor and both upper walls, each into five physical shards, leaving nothing floating behind',
    E.setup.every(Boolean) && E.count === 4 && E.broke === true && E.remaining === 0 && E.remainingStabs.length === 0 && E.eventsDelta === 4 && E.spawnedDelta === 20 && E.foundationStab === 100,
    { setup: E.setup, count: E.count, broke: E.broke, remaining: E.remaining, eventsDelta: E.eventsDelta, spawnedDelta: E.spawnedDelta, foundationStab: E.foundationStab });

  check('no console or page errors occurred during stability calculations, collapse cascades or shard spawning', errs.length === 0, errs.slice(0, 5));
  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
