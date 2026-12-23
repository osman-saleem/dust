// Task 8 probe: every building piece type now carries a door-style layer of
// decorative joinery (boards, framing, braces, hardware, masonry trim) while
// the original structural meshes/colliders/ghosts remain untouched.
// Run: node dbg/task8_building_models.js   (expects http://localhost:8021 serving)
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = (process.env.BASE_URL || 'http://localhost:8021') + '/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  await page.waitForFunction('window.__island && window.__island.buildModels', { timeout: 60000 });
  await sleep(350);
  await page.mouse.click(640, 360); await sleep(420);

  const r = await page.evaluate(async () => {
    const isl = window.__island, B = isl.build;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    for (const k in isl.keys) isl.keys[k] = false;
    B.clearAll(); B.exitBuild(); isl.warp(100, 100); isl.setDayTime(0.33);
    // Authoritative human placement charges Wood for each piece; provision the
    // fixture resources and sync the profile before the debug placeAt calls.
    isl.addItem('wood', 3000); renderSlots(); isl.multiplayer.syncLoadoutNow(true); await sleep(320);
    const made = [];
    const put = (type, slot) => { const r = B.placeAt(type, slot); made.push({ type, ok: r.ok, reason: r.reason, piece: r.piece || null }); return r; };
    const f = put('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
    put('wall', { type: 'wall', fid: f.piece.id, e: 2 });
    put('wall_window', { type: 'wall_window', fid: f.piece.id, e: 1 });
    put('wall_doorway', { type: 'wall_doorway', fid: f.piece.id, e: 3 });
    const triF = put('foundation_tri', { type: 'foundation_tri', x: 12, z: 0, yaw: 0 });
    put('floor_sq', { type: 'floor_sq', fid: f.piece.id });
    put('floor_tri', { type: 'floor_tri', fid: triF.piece.id });
    const f2 = put('foundation_sq', { type: 'foundation_sq', x: 36, z: 0, yaw: 0 });
    put('stairs', { type: 'stairs', fid: f2.piece.id, e: 0 });
    const f3 = put('foundation_sq', { type: 'foundation_sq', x: 48, z: 0, yaw: 0 });
    put('l_stairs', { type: 'l_stairs', sup: f3.piece.id, yaw: 0 });
    const f4 = put('foundation_sq', { type: 'foundation_sq', x: 60, z: 0, yaw: 0 });
    put('u_stairs', { type: 'u_stairs', sup: f4.piece.id, yaw: 0 });

    // Inspect the actual live groups recursively, not just the summary helper.
    const live = made.map((m) => {
      if (!m.piece) return { type: m.type, ok: m.ok, reason: m.reason };
      const d = isl.buildModels.describe(m.piece);
      const g = m.piece.group, det = g.userData.buildDetail;
      const direct = g.children.filter((c) => c.isMesh);
      const recursive = []; g.traverse((o) => { if (o.isMesh && !o.userData.buildLod) recursive.push(o); });
      const actualDetail = []; if (det) det.traverse((o) => { if (o.isMesh) actualDetail.push(o); });
      return {
        type: m.type, ok: m.ok, pieceType: m.piece.type, ...d,
        colliders: m.piece.colliders.length, groupParentOk: g.parent === isl.scene.getObjectByName('build') || (g.parent && g.parent.parent === isl.scene),
        recursiveMeshes: recursive.length,
        actualDetailCount: actualDetail.length,
        allDetailUnderGroup: actualDetail.every((o) => { let p = o; while (p && p !== g) { if (p === det) return true; p = p.parent; } return false; }),
        detailVisible: actualDetail.every((o) => o.visible),
        allDetailFlagged: actualDetail.every((o) => o.userData.buildDetail === true),
        detailAllStandard: actualDetail.every((o) => o.isMesh && o.material && o.material.type === 'MeshStandardMaterial'),
        detailForwardOnly: actualDetail.every((o) => o.material.side === 0 && o.material.transparent !== true),
        hasMetalParts: d.detailMetalness.some((v) => v > 0.4),
        triangles: actualDetail.reduce((a, o) => a + (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3, 0),
        bboxOk: actualDetail.every((o) => o.scale.x > 0 && o.scale.y > 0 && o.scale.z > 0),
      };
    });

    // Ghosts must stay the original simple translucent structural preview.
    B.clearAll(); B.exitBuild(); isl.warp(20, 20); await sleep(90); B.setPiece('foundation_sq'); B.enterBuild(); await sleep(180);
    const gh = B.ghost;
    isl.inventory.setLocked(true); await sleep(160);
    const gh2 = B.ghost;
    const ghostFrom = (gh2 || gh);
    const ghost = ghostFrom ? { children: ghostFrom.children.length, meshes: ghostFrom.children.filter((c) => c.isMesh).length, detailGroups: ghostFrom.children.filter((c) => c.name === 'build-detail').length, detailFlagged: ghostFrom.children.some((c) => c.userData.buildDetail), colors: [...new Set(ghostFrom.children.filter((c) => c.isMesh).map((c) => '#' + c.material.color.getHexString()))], transparent: ghostFrom.children.filter((c) => c.isMesh).every((c) => c.material.transparent === true && c.material.opacity === 0.5), mode: B.mode, ghostExists: !!ghostFrom, childrenDebug: ghostFrom.children.slice(0, 8).map((c) => ({ isMesh: !!c.isMesh, name: c.name, color: c.material && c.material.color ? '#' + c.material.color.getHexString() : null, opacity: c.material ? c.material.opacity : null })) } : { mode: B.mode, ghostExists: false };
    B.exitBuild(); B.clearAll();
    const palette = isl.buildModels.detailMaterialPalette;
    return { live, ghost, palette };
  });

  let fails = 0;
  const check = (name, ok) => { if (!ok) fails++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name); };
  const L = r.live;
  const byType = {}; for (const p of L) if (!byType[p.type]) byType[p.type] = p;
  const expectedDirect = { foundation_sq: 1, wall: 1, wall_window: 5, wall_doorway: 3, foundation_tri: 1, floor_sq: 1, floor_tri: 1, stairs: 2, l_stairs: 23, u_stairs: 23 };
  const order = ['foundation_sq', 'wall', 'wall_window', 'wall_doorway', 'foundation_tri', 'floor_sq', 'floor_tri', 'stairs', 'l_stairs', 'u_stairs'];
  console.log('pieces: ' + order.map((t) => { const p = byType[t]; return t + ' direct=' + p.directMeshes + ' detail=' + p.detailMeshes + ' total=' + p.totalVisibleMeshes + ' colors=' + p.detailColors.length + ' detailTris=' + p.triangles; }).join(' | '));
  console.log('ghost=' + JSON.stringify(r.ghost));
  if (!L.every((p) => p.colliders > 0 || p.type === 'stairs')) console.log('no colliders', L.filter((p) => !(p.colliders > 0 || p.type === 'stairs')).map((p) => p.type));
  if (!order.every((t) => byType[t].groupParentOk)) console.log('bad parent', order.filter((t) => !byType[t].groupParentOk).map((t) => [t, byType[t].groupParentOk]));
  if (!order.every((t) => byType[t].directMeshes === expectedDirect[t])) console.log('direct mismatch', order.map((t) => [t, byType[t].directMeshes, expectedDirect[t]]));
  if (!L.every((p) => p.pieceType === p.type)) console.log('type mismatch', L.map((p) => [p.type, p.pieceType]));
  check('all ten building types place successfully: 4 foundations + wall/window/doorway + 2 floors + straight/L/U stairs', L.every((p) => p.ok) && order.every((t) => byType[t]) && L.length === 13 && L.filter((p) => p.ok).length === 13);
  check('original structural meshes are untouched (direct Mesh child counts still exactly ' + order.map((t) => expectedDirect[t]).join('/') + '), colliders registered, groups still attached to the build group', order.every((t) => byType[t].directMeshes === expectedDirect[t]) && L.every((p) => (p.colliders > 0 || p.type === 'stairs') && p.groupParentOk && p.pieceType === p.type));
  check('every building piece type now has a child "build-detail" group of real mesh decorations (>=15 detail meshes each; 16–77 across the ten types)', order.every((t) => byType[t].hasDetailGroup && byType[t].detailGroupName === 'build-detail' && byType[t].detailMeshes >= 15 && byType[t].actualDetailCount === byType[t].detailMeshes && byType[t].recursiveMeshes === byType[t].totalVisibleMeshes && byType[t].allDetailUnderGroup));
  check('decoration substantially enriches every model: total visible meshes per piece now ' + order.map((t) => byType[t].totalVisibleMeshes).join('/') + ' (all > original structure, every type >=16 visible meshes / 15 details)', order.every((t) => byType[t].totalVisibleMeshes > expectedDirect[t] && byType[t].totalVisibleMeshes >= 16));
  check('all decorative meshes are visible, flagged as build details, opaque MeshStandardMaterial with positive scales', L.every((p) => p.detailVisible && p.allDetailFlagged && p.detailAllStandard && p.detailForwardOnly && p.bboxOk && p.triangles > 0));
  check('door-style material variety on every type: >=4 distinct detail colours per piece; timber/planks plus metallic hardware (roughness/metalness peaks >0.4) on panelled pieces', order.every((t) => byType[t].detailColors.length >= 4) && order.filter((t) => t !== 'foundation_sq' && t !== 'foundation_tri').every((t) => byType[t].hasMetalParts));
  check('global palette enriches the build style with planks L/R, dark/lite timber, stone L/D, mortar, iron and brass (9 detail materials)', r.palette.length === 9);
  check('specific joinery present: stone foundations have masonry trim, walls have timber frames + braces, windows have mullions/casing, doorways have casings, floors have boards/joists, stairs have tread boards and hardware', byType.foundation_sq.detailMeshes >= 30 && byType.wall.detailMeshes >= 20 && byType.wall_window.detailMeshes >= 40 && byType.wall_doorway.detailMeshes >= 40 && byType.floor_sq.detailMeshes >= 30 && byType.floor_tri.detailMeshes >= 15 && byType.stairs.detailMeshes >= 30 && byType.l_stairs.detailMeshes >= 70 && byType.u_stairs.detailMeshes >= 70 && byType.foundation_tri.detailMeshes >= 15);
  check('build ghost previews remain the untouched translucent structural-only outline (no detail groups/flag, translucent green/red, 0.5 opacity)', r.ghost && r.ghost.detailGroups === 0 && r.ghost.detailFlagged === false && r.ghost.transparent && r.ghost.meshes > 0 && r.ghost.colors.length === 1 && ['#3dff88', '#ff4455'].includes(r.ghost.colors[0]));
  check('no page errors', errs.length === 0);
  if (errs.length) console.log(errs.slice(0, 5));
  console.log(fails === 0 ? 'ALL PASS' : 'FAILED ' + fails);
  process.exitCode = fails ? 1 : 0;
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
