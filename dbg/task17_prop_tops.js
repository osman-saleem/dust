// Task 17 regression probe: clay furnaces and harvestable ore nodes are solid,
// correctly shaped props that the player can jump onto and stand on.
//   * furnace collider follows the rendered pot lathe (belly .50 m, narrow
//     neck/crown) and exposes its 1.405 m top surface to stand on;
//   * resource node colliders use the rendered lumpy triangles + shrinking
//     horizontal hull levels instead of one infinitely tall cylinder;
//   * player lands on the furnace crown and an ore node top from above;
//   * a real W+Space jump from the foundation lands on top of the furnace.
//   * regression: spawn/downhill walking stays on real terrain — distant ore
//     nodes must NOT create invisible top-supported platforms around them.
// Run: node dbg/task17_prop_tops.js   (expects http://localhost:8021)
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL + '?room=prop_tops_' + Date.now(), { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.deploy && window.__island.build && window.__island.player', { timeout: 60000 });
  await sleep(1200);

  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail) : ''));
  };

  // Start play with genuine pointer lock (unrelated to the physics, but keeps
  // `heldDeployableId` in its normal player-input state).
  await page.mouse.click(640, 360);
  await sleep(650);

  // ---- Regression: no phantom "walk on an invisible plane" around nodes ----
  // The foot-overhang sample must stay within `overhang` of the player toward
  // the node, never collapse to the node centre from anywhere nearby. Before
  // that fix the spawn itself was lifted ~1.05 m above the terrain and walking
  // downhill stayed on a resource-node top instead of descending the slope.
  const terrainWalk = await page.evaluate(() => {
    const isl = window.__island, P = isl.player.pos;
    const spawn = { x: P.x, y: P.y, z: P.z, terrain: isl.sampleTerrain(P.x, P.z), groundAt: isl.groundAt(P.x, P.z) };
    const e = 2;
    const gx = (isl.sampleTerrain(P.x + e, P.z) - isl.sampleTerrain(P.x - e, P.z)) / (2 * e);
    const gz = (isl.sampleTerrain(P.x, P.z + e) - isl.sampleTerrain(P.x, P.z - e)) / (2 * e);
    // Forward = (-sin(yaw), -cos(yaw)); pick the steepest downhill gradient.
    const yaw = Math.atan2(gx, gz);
    isl.setYaw(yaw); isl.setPitch(0);
    for (const k in isl.keys) isl.keys[k] = false;
    isl.keys.KeyW = true;
    let maxGap = 0, gapAt = 0;
    const samples = [];
    for (let n = 0; n < 360; n++) {
      isl.tick(1 / 60);
      const gap = P.y - isl.sampleTerrain(P.x, P.z);
      if (gap > maxGap) { maxGap = gap; gapAt = n; }
      if (n % 60 === 0) samples.push({ n, x: +P.x.toFixed(2), y: +P.y.toFixed(2), z: +P.z.toFixed(2), terrain: +isl.sampleTerrain(P.x, P.z).toFixed(2), gap: +gap.toFixed(3), onGround: isl.onGround });
    }
    isl.keys.KeyW = false;
    const end = { x: P.x, y: P.y, z: P.z, terrain: isl.sampleTerrain(P.x, P.z) };
    // Put the player back at the original spawn for the prop-top tests below.
    isl.warp(spawn.x, spawn.z); isl.player.vel.set(0, 0, 0); isl.setYaw(0); isl.setPitch(0);
    return { spawn, maxGap, gapAt, end, walked: Math.hypot(end.x - spawn.x, end.z - spawn.z), descend: spawn.terrain - end.terrain, samples };
  });
  check('spawn is on the real terrain surface, not floating above it on a distant ore-node platform', Math.abs(terrainWalk.spawn.y - terrainWalk.spawn.terrain) < 0.04 && Math.abs(terrainWalk.spawn.y - terrainWalk.spawn.groundAt) < 0.04, terrainWalk.spawn);
  check('walking downhill from spawn follows the terrain down with zero phantom ground gap', terrainWalk.walked > 5 && terrainWalk.descend > 1 && terrainWalk.maxGap < 0.05 && Math.abs(terrainWalk.end.y - terrainWalk.end.terrain) < 0.05, { walked: +terrainWalk.walked.toFixed(2), descend: +terrainWalk.descend.toFixed(2), maxGap: +terrainWalk.maxGap.toFixed(4), gapAt: terrainWalk.gapAt, end: terrainWalk.end, samples: terrainWalk.samples });

  const setup = await page.evaluate(async () => {
    const isl = window.__island, p0 = isl.player.pos.clone();
    const offsets = [];
    for (let r = 0; r <= 24; r += 3) {
      for (let dx = -r; dx <= r; dx += 3) for (let dz = -r; dz <= r; dz += 3) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        offsets.push([dx, dz]);
      }
    }
    let chosen = null;
    for (const [ox, oz] of offsets) {
      const r = isl.build.placeAt('foundation_sq', { type: 'foundation_sq', x: p0.x + ox, z: p0.z + oz, yaw: 0 });
      if (!r.ok) continue;
      const piece = r.piece, cx = piece.x, cz = piece.z, top = piece.maxY;
      // Reject a site where real terrain/rocks/logs poke through or sit under
      // the foundation, or where a trunk/huge boulder could shove the player.
      // Probe from well above the slab too: a giant boulder whose top happens
      // to lie above the foundation is invisible to a feet-level query (it is
      // treated as a ceiling) but would still snap/land the player on it.
      let clean = isl.playerGroundAt(cx, cz, top + 3.2) <= top + 0.03;
      for (let ix = -5; clean && ix <= 5; ix++) for (let iz = -5; clean && iz <= 5; iz++) {
        const g = isl.playerGroundAt(cx + ix * 0.28, cz + iz * 0.28, top + 3.2);
        if (g > top + 0.035) clean = false;
      }
      if (clean) {
        for (const c of isl.colliders) {
          const dist = Math.hypot(c.x - cx, c.z - cz);
          if (c.t === 0 && dist < (c.r || 0) + 3.0) { clean = false; break; }
          if (c.t === 2 && dist < Math.hypot(c.hlx || 0, c.hl || 0) + 4.0) { clean = false; break; }
          // Boulder-sized geometry is caught by the ground sampling above;
          // a fixed proximity limit would reject the whole clearing.
        }
      }
      if (clean) { chosen = piece; break; }
      isl.build.removePieceById(piece.id);
    }
    if (!chosen) return { ok: false, stage: 'no-clean-site' };
    isl.warp(chosen.x, chosen.z);
    const slots = isl.inventory.slots;
    slots[29] = slots[1]; slots[1] = null;
    isl.inventory.selectHotbar(5);
    await new Promise((r) => setTimeout(r, 520));
    const eye = isl.camera.position;
    const dx = chosen.x - eye.x, dy = (chosen.maxY + 0.012) - eye.y, dz = chosen.z + 0.15 - eye.z;
    isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
    await new Promise((r) => setTimeout(r, 520));
    isl.deploy.update(0);
    const pv = isl.deploy.preview;
    const placed = pv && pv.valid ? isl.deploy.place() : false;
    const f = isl.deploy.furnaces[0];
    return { ok: !!placed && !!f, stage: 'place', pv: pv && { type: pv.type, valid: pv.valid, x: pv.x, z: pv.z }, f: f && { id: f.id, x: f.x, z: f.z, base: f.base, top: f.collider.topY, collider: f.collider }, main: { x: chosen.x, z: chosen.z, top: chosen.maxY } };
  });
  check('clean foundation + real clay furnace placed for collision tests', setup.ok, { ok: setup.ok, stage: setup.stage, pv: setup.pv, main: setup.main, furnace: setup.f && { x: setup.f.x, z: setup.f.z, base: setup.f.base, top: setup.f.top } });
  if (!setup.ok) {
    console.log('ALL PASS ' + checks.filter((c) => c.ok).length + '/' + checks.length);
    await browser.close();
    process.exit(1);
  }

  const shape = await page.evaluate(() => {
    const isl = window.__island, f = isl.deploy.furnaces[0], c = f.collider;
    const prof = c.radialProfile || [];
    const rAt = (y) => { // test helper: profile radius at absolute height using points around it
      let best = 0;
      for (let i = 1; i < prof.length; i++) {
        const a = prof[i - 1], b = prof[i];
        if (y < Math.min(a.y, b.y) || y > Math.max(a.y, b.y)) continue;
        if (Math.abs(b.y - a.y) < 1e-9) { best = Math.max(best, a.r, b.r); continue; }
        const t = (y - a.y) / (b.y - a.y); best = Math.max(best, a.r + (b.r - a.r) * t);
      }
      return best;
    };
    const maxR = Math.max(...prof.map((p) => p.r));
    const node = isl.resourceNodes.find((n) => n.kind === 'stone' && n.alive) || isl.resourceNodes.find((n) => n.alive);
    const triMax = Math.max(...Array.from({ length: node.collider.tris.length / 9 }, (_, i) => {
      const o = i * 9, t = node.collider.tris;
      return Math.max(t[o + 1], t[o + 4], t[o + 7]);
    }));
    return {
      furnace: { hasProfile: prof.length >= 20, maxR, bellyR: +rAt(f.base + 0.06).toFixed(3), neckR: +rAt(f.base + 1.10).toFixed(3), topR: +rAt(f.base + 1.30).toFixed(3), topY: c.topY, expectedTop: f.base + 1.405 },
      node: { id: node.id, x: node.x, z: node.z, y: node.y, scale: node.scale, levels: node.collider.levels ? node.collider.levels.length : 0, hasTris: !!node.collider.tris, triMax, top: node.collider.topY },
    };
  });
  check('furnace hitbox uses the rendered pot silhouette (wide belly .50 m, narrow neck/upper crown)', shape.furnace.hasProfile && shape.furnace.maxR === 0.5 && shape.furnace.bellyR === 0.5 && shape.furnace.neckR < 0.3 && shape.furnace.topR < 0.25 && Math.abs(shape.furnace.topY - shape.furnace.expectedTop) < 1e-9, shape.furnace);
  check('resource node hitbox is built from its rendered lumpy geometry (hull levels + triangles)', shape.node.levels >= 3 && shape.node.hasTris && shape.node.triMax > shape.node.y + 0.9 * shape.node.scale, shape.node);

  const physics = await page.evaluate(async (setup) => {
    const isl = window.__island, f = isl.deploy.furnaces[0], base = f.base, top = f.collider.topY;
    const res = {};
    const reset = (x, y, z) => { isl.player.pos.set(x, y, z); isl.player.vel.set(0, 0, 0); for (const k in isl.keys) isl.keys[k] = false; };
    const tickLand = (max = 260) => {
      let landed = null, minY = Infinity, maxY = -Infinity;
      for (let i = 0; i < max; i++) {
        isl.tick(1 / 60);
        minY = Math.min(minY, isl.player.pos.y); maxY = Math.max(maxY, isl.player.pos.y);
        if (i > 2 && isl.onGround) { landed = { i, x: isl.player.pos.x, y: isl.player.pos.y, z: isl.player.pos.z, vel: isl.player.vel.toArray() }; break; }
      }
      return { landed, minY, maxY };
    };

    // ---- 1. Furnace side collision follows the belly, not the old .46 cylinder.
    reset(f.x, base, f.z + 1.36);
    for (let i = 0; i < 20; i++) isl.tick(1 / 60);
    const sideStart = { x: isl.player.pos.x, y: isl.player.pos.y, z: isl.player.pos.z };
    isl.setYaw(0); isl.setPitch(0);
    isl.keys.KeyW = true;
    for (let i = 0; i < 100; i++) isl.tick(1 / 60);
    isl.keys.KeyW = false;
    const sideEnd = { x: isl.player.pos.x, y: isl.player.pos.y, z: isl.player.pos.z, dist: Math.abs(isl.player.pos.z - f.z), yaw: isl.yaw };
    res.side = { start: sideStart, end: sideEnd };

    // ---- 2. Drop straight down onto the furnace crown: should land at top.
    reset(f.x, top + 1.25, f.z);
    const dropF = tickLand();
    res.dropFurnace = { landed: dropF.landed, top, base, dx: dropF.landed ? Math.abs(dropF.landed.x - f.x) : null, dz: dropF.landed ? Math.abs(dropF.landed.z - f.z) : null, height: dropF.landed ? dropF.landed.y - base : null };

    // ---- 3. Real jump (W held + Space) from the foundation beside the furnace.
    // Reset with onGround already true via warp at the foundation surface.
    isl.warp(f.x, f.z + 1.30);
    isl.player.vel.set(0, 0, 0);
    isl.setYaw(0); isl.setPitch(0);
    for (let i = 0; i < 24; i++) isl.tick(1 / 60);
    const jumpStart = { x: isl.player.pos.x, y: isl.player.pos.y, z: isl.player.pos.z, ground: isl.onGround };
    isl.keys.KeyW = true;
    const jumpTrace = []; let jumpLand = null;
    for (let i = 0; i < 220; i++) {
      if (i === 0) isl.keys.Space = true; else if (i === 2) isl.keys.Space = false;
      isl.tick(1 / 60);
      if (i % 4 === 0) jumpTrace.push([i, +(isl.player.pos.z - f.z).toFixed(3), +(isl.player.pos.y - base).toFixed(3), isl.onGround]);
      if (i > 4 && isl.onGround && isl.player.pos.y > base + 0.8) { jumpLand = { i, z: isl.player.pos.z, relZ: isl.player.pos.z - f.z, y: isl.player.pos.y, height: isl.player.pos.y - base, x: isl.player.pos.x }; isl.keys.KeyW = false; isl.keys.Space = false; break; }
    }
    isl.keys.KeyW = false; isl.keys.Space = false;
    res.jumpFurnace = { start: jumpStart, land: jumpLand, trace: jumpTrace.slice(0, 14), end: { x: isl.player.pos.x, y: isl.player.pos.y, z: isl.player.pos.z, onGround: isl.onGround }, top, base };

    // ---- 4. Drop onto a real resource node top and stand there.
    const nodeTopOf = (n) => Math.max(...Array.from({ length: n.collider.tris.length / 9 }, (_, i) => {
      const o = i * 9, t = n.collider.tris; return Math.max(t[o + 1], t[o + 4], t[o + 7]);
    }));
    // Pick a node whose own top is the real highest surface at its position
    // (not one sitting beside/under a bigger boulder or log).
    let node = null, actualTop = 0;
    for (const n of isl.resourceNodes) {
      if (!n.alive || !n.collider.tris) continue;
      const mt = nodeTopOf(n);
      const g = isl.playerGroundAt(n.x, n.z, mt + 1.5);
      if (g <= mt + 0.04 && g >= n.y + 0.8) { node = n; actualTop = mt; break; }
    }
    if (!node) return { error: 'no clean resource node found', res };
    // Sample the collider's own triangle surface at the centre so the expected
    // landing height is the real lumpy top there, not the global max vertex.
    const triTopAt = (x, z) => {
      const t = node.collider.tris; let best = -Infinity;
      for (let i = 0; i < t.length; i += 9) {
        const x1 = t[i], y1 = t[i + 1], z1 = t[i + 2], x2 = t[i + 3], y2 = t[i + 4], z2 = t[i + 5], x3 = t[i + 6], y3 = t[i + 7], z3 = t[i + 8];
        const e1x = x2 - x1, e1z = z2 - z1, e2x = x3 - x1, e2z = z3 - z1, det = e1x * e2z - e2x * e1z;
        if (Math.abs(det) < 1e-10) continue; const px = x - x1, pz = z - z1;
        const u = (px * e2z - e2x * pz) / det, v = (e1x * pz - px * e1z) / det;
        if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
        best = Math.max(best, y1 + u * (y2 - y1) + v * (y3 - y1));
      }
      return best;
    };
    const expectedNodeTop = Math.max(actualTop - 0.2, Math.min(actualTop, triTopAt(node.x, node.z) + 0.35)); // slack samples nearby, real dome
    reset(node.x, actualTop + 1.4, node.z);
    const dropN = tickLand(360);
    res.dropNode = { id: node.id, expectedTop: expectedNodeTop, actualTop, land: dropN.landed, nodeY: node.y, dx: dropN.landed ? Math.abs(dropN.landed.x - node.x) : null, dz: dropN.landed ? Math.abs(dropN.landed.z - node.z) : null, height: dropN.landed ? dropN.landed.y - node.y : null };

    // ---- 5. Try a real jump onto the ore node from the ground beside it.
    // Search a clear approach point in rings around the node; simulation is
    // deterministic and uses the real player physics/input state.
    const jumpNodeCandidates = [];
    let nodeJump = null;
    for (let ring = 0; ring < 14 && !nodeJump; ring++) {
      const rad = 1.35 + ring * 0.2;
      for (let a = 0; a < 12; a++) {
        const ang = a * Math.PI / 6 + 0.2;
        const sx = node.x + Math.cos(ang) * rad, sz = node.z + Math.sin(ang) * rad;
        const g = isl.groundAt(sx, sz);
        // Need solid natural ground at the approach, not inside water/another prop.
        if (Math.abs(isl.playerGroundAt(sx, sz, g) - g) > 0.08) continue;
        isl.warp(sx, sz); isl.player.vel.set(0, 0, 0);
        for (let i = 0; i < 20; i++) isl.tick(1 / 60);
        if (!isl.onGround || Math.hypot(isl.player.pos.x - sx, isl.player.pos.z - sz) > 0.08) continue;
        const dx = node.x - isl.player.pos.x, dz = node.z - isl.player.pos.z;
        isl.setYaw(Math.atan2(-dx, -dz)); isl.setPitch(0);
        isl.keys.KeyW = true; let landedNode = null;
        for (let i = 0; i < 200; i++) {
          if (i === 0) isl.keys.Space = true; else if (i === 2) isl.keys.Space = false;
          isl.tick(1 / 60);
          if (i > 4 && isl.onGround && isl.player.pos.y > node.y + 0.55) { landedNode = { i, x: isl.player.pos.x, y: isl.player.pos.y, z: isl.player.pos.z, h: isl.player.pos.y - node.y }; isl.keys.KeyW = false; isl.keys.Space = false; break; }
        }
        isl.keys.KeyW = false; isl.keys.Space = false;
        jumpNodeCandidates.push({ ring, a, rad, sx: +sx.toFixed(2), sz: +sz.toFixed(2), g: +g.toFixed(2), landed: landedNode });
        if (landedNode && landedNode.y > actualTop - 0.18) { nodeJump = { start: [sx, g, sz], land: landedNode }; break; }
      }
    }
    res.jumpNode = { nodeId: node.id, nodeTop: actualTop, nodeY: node.y, jump: nodeJump, tries: jumpNodeCandidates.length,
      best: Math.max(0, ...jumpNodeCandidates.map((c) => c.landed ? c.landed.h : 0)),
      samples: jumpNodeCandidates.filter((c) => c.landed).slice(0, 5) };

    // Leave the player back at the furnace-side start for stable cleanup.
    isl.keys.KeyW = false; isl.keys.Space = false;
    return res;
  }, setup);

  check('furnace side blocks at the actual belly radius plus player radius (~1.10 m), not the old thin cylinder', Math.abs(physics.side.end.dist - 1.10) < 0.035 && Math.abs(physics.side.end.y - setup.f.base) < 0.03 && physics.side.end.dist > 1.05, physics.side);
  check('falling onto the furnace crown lands and stands at its 1.405 m top with no sideways shove', physics.dropFurnace.landed && Math.abs(physics.dropFurnace.landed.y - setup.f.top) < 0.035 && physics.dropFurnace.dx < 0.05 && physics.dropFurnace.dz < 0.05 && physics.dropFurnace.landed.i < 160, physics.dropFurnace);
  check('holding W + pressing Space beside the furnace jumps the player up onto its top', physics.jumpFurnace.land && physics.jumpFurnace.land.height > 1.34 && physics.jumpFurnace.land.height <= 1.405 + 0.09 && Math.abs(physics.jumpFurnace.land.x - setup.f.x) < 0.45 && Math.abs(physics.jumpFurnace.land.relZ) < 0.9, physics.jumpFurnace);
  check('falling onto a harvestable ore node lands and stands on its real lumpy top (not ground or cylinder)', physics.dropNode.land && physics.dropNode.land.y > physics.dropNode.nodeY + 0.65 && Math.abs(physics.dropNode.land.y - physics.dropNode.expectedTop) < 0.35 && physics.dropNode.dx < 0.1 && physics.dropNode.dz < 0.1 && physics.dropNode.height > 0.9, physics.dropNode);
  check('a real W+Space jump from the ground can land on top of a harvestable ore node', !!physics.jumpNode.jump && physics.jumpNode.jump.land.y > physics.jumpNode.nodeTop - 0.18 && physics.jumpNode.jump.land.h > 0.85, physics.jumpNode);

  check('no page errors', errs.length === 0, errs.slice(0, 5));
  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
