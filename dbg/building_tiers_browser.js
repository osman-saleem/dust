'use strict';
// Real-Edge probe for the building tiers / hammer / LOD / lag-cache work.
// Requires a Dust server; set BASE_URL or default to http://localhost:8021 (own worktree state).
// Run from the repository root: node dbg/building_tiers_browser.js
// Optional screenshots: $env:SHOT='1'; node dbg/building_tiers_browser.js
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const ROOM = 'building_tiers_browser_' + Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || detail === undefined ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 1800); } catch (e) { return String(detail); } })()));
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  const ev = (fn, ...args) => page.evaluate(fn, ...args);
  try {
    await page.goto(`${BASE}/index.html?room=${ROOM}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.upgrade && window.__island.buildModels && __island.multiplayer.online === true', { timeout: 90000 });
    await sleep(450); await page.mouse.click(640, 360); await sleep(250);

    // ---- A. manifest / icons / recipes / helper exposure -------------------
    const a = await ev(() => {
      const I = window.__island, P = globalThis.DustBuildingPieces, R = globalThis.DustRules;
      return {
        item: !!I.items.hammer, hammerIcon: I.items.hammer && I.items.hammer.iconUrl.startsWith('data:image/png'), hammerStack: I.items.hammer && I.items.hammer.stack,
        doorName: I.items.door && I.items.door.name, metalDoorIcon: I.items.metal_door.iconUrl.startsWith('data:image/png'), armoredDoorIcon: I.items.armored_door.iconUrl.startsWith('data:image/png'),
        recipes: R.CRAFT_RECIPES.filter((r) => ['hammer', 'door', 'metal_door', 'armored_door'].includes(r.id)).map((r) => ({ id: r.id, cat: r.category, label: r.label, cost: r.cost })),
        pieces: P.PIECES.length, tiers: P.TIERS.map((t) => t.id).join(','), unlock: !!(globalThis.DustRules.buildCost && globalThis.DustRules.buildC4Hits && globalThis.DustRules.isDoorType),
        api: { upgrade: !!I.upgrade, lod: globalThis.DustBuildingPieces.BUILD_LOD_DISTANCE },
      };
    });
    const rc = Object.fromEntries(a.recipes.map((r) => [r.id, r]));
    check('browser shared manifest + helper exposure, hammer/door item icons and Construction recipes (100 wood / 300 wood / 250 metal / 25 HQM)',
      a.item && a.hammerIcon && a.hammerStack === 1 && a.doorName === 'Wood Door' && a.metalDoorIcon && a.armoredDoorIcon && a.pieces === 10 && a.tiers === 'wood,stone,metal,high_quality_metal' && a.unlock && a.api.upgrade &&
      rc.hammer && rc.hammer.cat === 'construction' && rc.hammer.cost.wood === 100 && rc.door.cost.wood === 300 && rc.metal_door.cost.metal === 250 && rc.armored_door.cost.high_quality_metal === 25, a);

    // ---- B. 40 distinct high-detail models + LOD pair / swap --------------
    const models = await ev(() => {
      const I = window.__island, B = I.build, P = globalThis.DustBuildingPieces;
      // Local visual fixture: withRemoteApply suppresses network publish so
      // these debug placements do not need to be live room records.
      B.clearAll(); B.exitBuild(); I.warp(120, 120);
      const made = {};
      withRemoteApply(() => {
        const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 0, z: 0, yaw: 0 });
        made.foundation_sq = f.piece;
        const f2 = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 18, z: 0, yaw: 0 });
        const f3 = B.placeAt('foundation_tri', { type: 'foundation_tri', x: 36, z: 0, yaw: 0 });
        made.foundation_tri = f3.piece;
        const f4 = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 54, z: 0, yaw: 0 });
        const f5 = B.placeAt('foundation_sq', { type: 'foundation_sq', x: 72, z: 0, yaw: 0 });
        for (const [t, slot] of [['wall', { fid: f.piece.id, e: 2 }], ['wall_window', { fid: f.piece.id, e: 1 }], ['wall_doorway', { fid: f.piece.id, e: 3 }], ['floor_sq', { fid: f.piece.id }], ['floor_tri', { fid: f3.piece.id }], ['stairs', { fid: f2.piece.id, e: 0 }], ['l_stairs', { sup: f4.piece.id, yaw: 0 }], ['u_stairs', { sup: f5.piece.id, yaw: 0 }]]) {
          const r = B.placeAt(t, Object.assign({ type: t }, slot));
          if (r.ok) made[t] = r.piece;
        }
      });
      const out = [];
      for (const type of Object.keys(made)) {
        const piece = made[type];
        for (const tier of P.TIERS.map((t) => t.id)) {
          rebuildPieceTierVisual(piece, tier);
          const d = I.buildModels.describe(piece);
          let gh = 2166136261;
          const mix = (v) => { gh ^= (v | 0); gh = Math.imul(gh, 16777619); };
          piece.group.traverse((o) => {
            if (!o.isMesh || o.userData.buildLod) return;
            const pos = o.geometry.attributes.position, sc = o.scale, ps = o.position, mat = o.material;
            mix(pos.count); mix(Math.round(sc.x * 1000)); mix(Math.round(sc.y * 1000)); mix(Math.round(sc.z * 1000));
            mix(Math.round(ps.x * 100)); mix(Math.round(ps.y * 100)); mix(Math.round(ps.z * 100));
            mix(parseInt((mat.color && mat.color.getHexString()) || '0', 16));
            if (pos.getX) for (let k = 0; k < pos.count; k += 7) { mix(Math.round(pos.getX(k) * 1000)); mix(Math.round(pos.getY(k) * 1000)); mix(Math.round(pos.getZ(k) * 1000)); }
          });
          const sig = [d.directMeshes, d.detailMeshes, d.detailVertices, d.detailColors.slice().sort().join(';'), 'g' + (gh >>> 0)].join('|');
          out.push({ type, tier, sig, key: d.visualKey, lodKey: d.lodKey, lodMeshes: d.lodMeshes, hasLod: d.hasLod, lodColors: d.lodColors, highVisible: d.highVisible, lodVisible: d.lodVisible, meshSig: d.highVisible ? sig : null });
          // explicitly flip the far LOD both ways
          setPieceLod(piece, true); const far = { lodVisible: piece.lodGroup.visible, highVisible: piece.group.children.filter((c) => c !== piece.lodGroup && c.visible !== false).length > 0 };
          setPieceLod(piece, false); const near = { lodVisible: piece.lodGroup.visible, highVisible: piece.group.children.filter((c) => c !== piece.lodGroup && c.visible !== false).length > 0 };
          out[out.length - 1].far = far; out[out.length - 1].near = near;
        }
      }
      // Tier swap keeps the same collider objects/floor regions untouched.
      const p = made.foundation_sq; const cols = p.colliders.slice(), floors = p.floors.slice();
      rebuildPieceTierVisual(p, 'stone'); rebuildPieceTierVisual(p, 'wood');
      const woodAllColors = [], woodDirectColors = [];
      p.group.traverse((o) => { if (o.isMesh && !o.userData.buildLod) woodAllColors.push('#' + o.material.color.getHexString()); });
      for (const c of p.group.children) if (c.isMesh && !c.userData.buildLod) woodDirectColors.push('#' + c.material.color.getHexString());
      const woodFoundation = { allColors: [...new Set(woodAllColors)], directColors: woodDirectColors };
      const sameColliders = p.colliders.length === cols.length && p.colliders.every((c, i) => c === cols[i]);
      const sameFloors = p.floors.length === floors.length && p.floors.every((f, i) => f === floors[i]);
      // Far LOD auto-selection at the tunable distance (camera distance).
      rebuildPieceTierVisual(p, 'metal'); rebuildPieceTierVisual(made.wall || p, 'metal');
      const oldCam = I.camera.position.clone();
      const c = p.center || new THREE.Vector3(0, 0, 0);
      I.camera.position.set(c.x, c.y, c.z + 45); updateBuildingLOD(); const autoFar = p.lodGroup.visible === true;
      I.camera.position.set(c.x, c.y, c.z + 15); updateBuildingLOD(); const autoNear = p.lodGroup.visible === false;
      I.camera.position.copy(oldCam);
      // The three upgraded wall families must cap only their wall thickness.
      // Measure every vertex in the top 15 cm of each wall in the wall's own
      // frame: a room-spanning square/crest plate shows up as a ~3 m / 1.65 m
      // local Z span, while real cap rails stay within ~0.4 m.
      const wallTops = {};
      for (const tier of ['stone', 'metal', 'high_quality_metal']) {
        rebuildPieceTierVisual(made.wall, tier);
        made.wall.group.updateMatrixWorld(true);
        const d = made.wall.d, cs = Math.cos(d.yaw), sn = Math.sin(d.yaw), base = Number(d.base) || 0;
        let maxDepth = 0, maxLength = 0, topMeshes = 0;
        made.wall.group.traverse((o) => {
          if (!o.isMesh || o.userData.buildLod) return;
          const pos = o.geometry.attributes.position; if (!pos) return;
          let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, any = false;
          for (let k = 0; k < pos.count; k++) {
            const v = new THREE.Vector3(pos.getX(k), pos.getY(k), pos.getZ(k)).applyMatrix4(o.matrixWorld);
            if (v.y < base + 2.85) continue;
            any = true;
            const dx = v.x - d.mid[0], dz = v.z - d.mid[1];
            const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
            if (lx < minX) minX = lx; if (lx > maxX) maxX = lx; if (lz < minZ) minZ = lz; if (lz > maxZ) maxZ = lz;
          }
          if (!any) return;
          topMeshes++;
          maxDepth = Math.max(maxDepth, maxZ - minZ);
          maxLength = Math.max(maxLength, maxX - minX);
        });
        wallTops[tier] = { maxDepth, maxLength, topMeshes };
      }
      B.clearAll();
      const first = made.foundation_sq;
      setPieceLod(first, true);
      const farChildren = first.group.children.map((c) => ({ name: c.name, isMesh: !!c.isMesh, high: !!c.userData.buildHigh, lod: !!c.userData.buildLod, vis: c.visible }));
      setPieceLod(first, false);
      return { out, sameColliders, sameFloors, autoFar, autoNear, total: out.length, madeTypes: Object.keys(made), farChildren, woodFoundation, wallTops };
    });
    const hs = new Set(models.out.map((o) => o.sig));
    const keys = new Set(models.out.map((o) => o.key));
    check('all 10 pieces x 4 tiers = 40 high-detail models exist with distinct builder keys and distinct geometry/material signatures', models.total === 40 && hs.size === 40 && keys.size === 40 && models.out.every((o) => o.hasLod && o.lodMeshes >= 1 && o.lodKey === o.lodKey && o.highVisible && !o.lodVisible), { total: models.total, sigs: hs.size, keys: keys.size, made: models.madeTypes });
    const lodOk = (o) => o.hasLod && o.lodMeshes >= 1 && o.highVisible && !o.lodVisible && o.near.lodVisible === false && o.near.highVisible === true && o.far.lodVisible === true && o.far.highVisible === false && o.lodColors.length >= 1;
    check('every piece/tier has both visual levels: high-detail near, one shared far LOD primitive hidden near/visible far; LOD colour differs per tier', models.out.every(lodOk) && new Set(models.out.filter((o) => o.type === 'wall').map((o) => o.lodColors.join())).size === 4, { fail: models.out.filter((o) => !lodOk(o)).slice(0, 3), farChildren: models.farChildren });
    check('tier visual swap leaves the exact same collider/floor-region objects and the 40m auto LOD switches far/near', models.sameColliders && models.sameFloors && models.autoFar && models.autoNear, { sc: models.sameColliders, sf: models.sameFloors, far: models.autoFar, near: models.autoNear });
    const isBrown = (h) => { const n = parseInt(h.slice(1), 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255; return r - b >= 25 && r >= g && g >= b; };
    const stonePalette = ['#7d7a72', '#a29d92', '#625f59', '#46423c'];
    check('Wood foundations read as timber, not masonry: the structural foundation mesh uses a warm brown material and no old stone-palette material remains on any high-detail wood-foundation mesh',
      models.woodFoundation.directColors.length > 0 && models.woodFoundation.directColors.every(isBrown) && models.woodFoundation.allColors.every((c) => !stonePalette.includes(c)),
      models.woodFoundation);
    const wt = models.wallTops;
    check('Stone, Metal and High Quality Metal walls no longer carry a flat room-wide plate above their cap: every mesh in the top band stays within the wall thickness (<= 0.5 m local depth) and the normal 3.05 m wall length, including the HQM crest rail',
      ['stone', 'metal', 'high_quality_metal'].every((t) => wt[t] && wt[t].topMeshes >= 3 && wt[t].maxDepth <= 0.5 && wt[t].maxLength <= 3.2), wt);

    // ---- C. Hammer viewmodel + real radial upgrade flow --------------------
    const prep = await ev(async () => {
      const I = window.__island, B = I.build, inv = I.inventory.slots;
      B.clearAll(); B.exitBuild(); I.warp(150, -120);
      I.addItem('wood', 5000); I.addItem('stone', 2000); I.addItem('metal', 2000);
      inv[29] = { id: 'hammer', count: 1 }; renderSlots(); I.inventory.selectHotbar(5); I.multiplayer.syncLoadoutNow(true);
      // fresh local-only record keeps old server fixtures out of this room flow
      await new Promise((r) => setTimeout(r, 350));
      const p = I.player.pos, x = p.x + 4, z = p.z;
      const r = B.placeAt('foundation_sq', { type: 'foundation_sq', x, z, yaw: 0 });
      await new Promise((r2) => setTimeout(r2, 700));
      return { pieceId: r.ok && r.piece.id, netUid: r.ok && r.piece.netUid, tier: r.ok && r.piece.tier, vm: I.vm, vmChildren: I.vmGroup.children.length, vmVisible: I.vmGroup.visible, wood: inv.reduce((n, s) => n + (s && s.id === 'wood' ? s.count : 0), 0), reject: I.multiplayer.stats.lastBuildReject };
    });
    check('hammer craft item is equip-able with a visible first-person mallet viewmodel; a real Wood foundation placement charges its 200-wood cost', prep.pieceId && prep.tier === 'wood' && prep.vm === 'hammer' && prep.vmVisible && prep.vmChildren >= 1 && prep.wood === 4800 && !prep.reject, prep);
    const aim = await ev((id) => {
      const I = window.__island, p = I.build.pieces.find((q) => q.id === id);
      const pos = I.player.pos, c = p.center; const dx = c.x - pos.x, dz = c.z - pos.z;
      I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(c.y - (pos.y + 1.7), Math.hypot(dx, dz))); I.tick(0.001);
      return { x: c.x, z: c.z };
    }, prep.pieceId);
    await sleep(320);
    const tgt = await ev(() => window.__island.upgrade.targetAtCrosshair());
    check('holding the hammer and looking at a placed structural piece finds it within reach', tgt && tgt.id === prep.pieceId && tgt.type === 'foundation_sq' && tgt.tier === 'wood', tgt);

    await page.mouse.down({ button: 'right' }); await sleep(160);
    const opened = await ev(() => ({ open: __island.upgrade.open, hud: __island.upgrade.hub(), wedges: __island.upgrade.wedges(), dom: document.querySelectorAll('#radial .wedge').length, ring: getComputedStyle(document.querySelector('#radialfx .ring')).backgroundImage.slice(0, 60), cursor: getComputedStyle(document.querySelector('#radial-cursor')).display, body: document.body.classList.contains('radial-open') }));
    check('real hold-RMB opens the reused wheel DOM: four fixed tier wedges in Wood/Stone/Metal/HQM order, lower/equal + unaffordable greyed but still present, current shown, hub has cost/missing info', opened.open && opened.dom === 4 && opened.wedges.map((w) => w.tier).join(',') === 'wood,stone,metal,high_quality_metal' &&
      opened.wedges[0].current && opened.wedges[0].disabled && opened.wedges[1].enabled && opened.wedges[2].enabled && opened.wedges[3].disabled && opened.wedges[3].label.includes('High Quality Metal') &&
      opened.wedges[1].transform === 'rotate(90deg) translateY(-280px)' && opened.wedges[2].transform === 'rotate(180deg) translateY(-280px)' && opened.hud.desc.includes('need 20'), opened);
    if (process.env.SHOT) { await ev(() => __island.upgrade.hoverTier('metal')); await sleep(160); await page.screenshot({ path: path.join(__dirname, 'building_tiers_radial.png') }); await ev(() => __island.upgrade.hoverHub()); }
    // Release on hub: cancels unchanged.
    const beforeCancel = await ev(() => ({ wood: __island.inventory.slots.reduce((n, s) => n + (s && s.id === 'wood' ? s.count : 0), 0), tier: __island.build.pieces[0].tier }));
    await page.mouse.up({ button: 'right' }); await sleep(200);
    const afterCancel = await ev(() => ({ open: __island.upgrade.open, tier: __island.build.pieces[0] && __island.build.pieces[0].tier, wedgeCount: document.querySelectorAll('#radial .wedge').length, wood: __island.inventory.slots.reduce((n, s) => n + (s && s.id === 'wood' ? s.count : 0), 0) }));
    check('releasing RMB on the hub/invalid closes with no change (no cost, no tier change) and restores the ten-wedge build wheel', !afterCancel.open && afterCancel.tier === beforeCancel.tier && afterCancel.wood === beforeCancel.wood && afterCancel.wedgeCount === 10, afterCancel);

    // Hold again, hover the unaffordable HQM, hover lower Stone, then accept Metal.
    await page.mouse.down({ button: 'right' }); await sleep(150);
    const disabledInfo = await ev(() => {
      const I = __island; const woodB = I.build.pieces[0];
      const colliders = woodB.colliders.slice(), floors = woodB.floors.slice(), uid = woodB.netUid, c4 = I.colliderCount;
      const hqHover = I.upgrade.hoverTier('high_quality_metal'); const hq = { hi: I.upgrade.hi, hub: I.upgrade.hub(), wedges: I.upgrade.wedges(), quote: I.upgrade.quote('high_quality_metal') };
      const relHQ = I.upgrade.release(); // disabled release: no change
      return { hqHover, hq, relHQ, open: I.upgrade.open, tier: woodB.tier, uid, sameUid: woodB.netUid === uid, colliders: woodB.colliders.length === colliders.length && woodB.colliders.every((c, i) => c === colliders[i]), floors: woodB.floors.length === floors.length && woodB.floors.every((f, i) => f === floors[i]), c4 };
    });
    check('unaffordable higher tier (HQM) is greyed but stays at wedge 3; hovering shows full cost and missing amount; release on it does nothing', disabledInfo.hqHover && disabledInfo.hq.hi === 3 && disabledInfo.hq.wedges[3].disabled && disabledInfo.hq.hub.desc.includes('need 20') && disabledInfo.relHQ === false && disabledInfo.tier === 'wood', disabledInfo);
    await page.mouse.up({ button: 'right' }); await sleep(120);
    // Re-open and upgrade Wood -> Metal via real right-release with the virtual pointer on Metal.
    await page.mouse.down({ button: 'right' }); await sleep(140);
    const preMetal = await ev(() => { const I = __island; const p = I.build.pieces[0]; window.__probeTierCols = p.colliders.slice(); window.__probeTierFloors = p.floors.slice(); const hov = I.upgrade.hoverTier('metal'); const hub = I.upgrade.hub(); const wedges = I.upgrade.wedges(); return { hov, hub, wedges, navBefore: I.multiplayer.stats.navSyncStats.rebuilds, shardsBefore: I.buildingShards.stats.events, colliderCount: p.colliders.length, floorCount: p.floors.length, uid: p.netUid, id: p.id }; });
    check('hovering an affordable higher tier highlights Metal with the standard red wheel styling/cost hub text; wedges never reorder', preMetal.hov && preMetal.hub.name === 'Metal' && preMetal.hub.desc.includes('200 Metal') && preMetal.wedges[2].hi && !preMetal.wedges[2].disabled && preMetal.wedges[2].current === false, preMetal);
    await page.mouse.up({ button: 'right' }); await sleep(650);
    const postMetal = await ev((prev) => {
      const I = __island, p = I.build.pieces[0];
      return { tier: p.tier, uid: p.netUid, sameUid: p.netUid === prev.uid, id: p.id, collidersSame: p.colliders.length === window.__probeTierCols.length && p.colliders.every((c, i) => c === window.__probeTierCols[i]), floorsSame: p.floors.length === window.__probeTierFloors.length && p.floors.every((f, i) => f === window.__probeTierFloors[i]),
        metal: I.inventory.slots.reduce((n, s) => n + (s && s.id === 'metal' ? s.count : 0), 0), shardsEvents: I.buildingShards.stats.events, hasLod: !!p.group.userData.buildLod, desc: I.buildModels.describe(p), navAfter: I.multiplayer.stats.navSyncStats.rebuilds, lastTierEvent: I.multiplayer.stats.lastBuildTierEvent, rejects: I.multiplayer.stats.lastUpgradeReject };
    }, preMetal);
    check('release on enabled Metal upgrades instantly in place: same UID/id, wood->metal visual swapped (no duplicate/LOD pair), 200 Metal charged, no gibs/shards, colliders/floors unchanged, no nav rebuild', postMetal.tier === 'metal' && postMetal.sameUid && postMetal.collidersSame && postMetal.floorsSame && postMetal.metal === 1800 && postMetal.shardsEvents === preMetal.shardsBefore && postMetal.desc.tier === 'metal' && postMetal.desc.hasLod && postMetal.navAfter === preMetal.navBefore && postMetal.lastTierEvent && postMetal.lastTierEvent.tier === 'metal', postMetal);
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'building_tiers_metal.png') });

    // Now at Metal: lower tiers must be greyed; skip Metal -> HQM after giving HQM.
    const hqFlow = await ev(async () => {
      const I = __island; I.addItem('high_quality_metal', 20); renderSlots(); I.multiplayer.syncLoadoutNow(true); await new Promise((r) => setTimeout(r, 280));
      const p = I.build.pieces[0];
      const tgt = I.upgrade.targetAtCrosshair(); I.upgrade.openRadial(); const before = I.upgrade.wedges();
      const low = I.upgrade.hoverTier('stone'); const lowDisabled = !I.upgrade.wedges()[1].enabled && I.upgrade.wedges()[1].disabled && I.upgrade.wedges()[0].disabled && I.upgrade.wedges()[1].current === false;
      I.upgrade.hoverHub();
      const hov = I.upgrade.hoverTier('high_quality_metal'); const hub = I.upgrade.hub(); const rel = I.upgrade.release();
      await new Promise((r) => setTimeout(r, 500));
      return { tgt, before, low, lowDisabled, hov, hub, rel, tier: p.tier, uid: p.netUid, hq: I.inventory.slots.reduce((n, s) => n + (s && s.id === 'high_quality_metal' ? s.count : 0), 0), desc: I.buildModels.describe(p), rejects: I.multiplayer.stats.lastUpgradeReject };
    });
    check('Metal current: Wood/Stone greyed and non-selectable; Metal -> High Quality Metal skip upgrade works via radial release, charges 20 HQM, swaps the tier model in place', hqFlow.tier === 'high_quality_metal' && hqFlow.hq === 0 && hqFlow.hov && hqFlow.hub.name === 'High Quality Metal' && hqFlow.lowDisabled && hqFlow.tgt && hqFlow.tgt.tier === 'metal' && hqFlow.desc.tier === 'high_quality_metal' && hqFlow.desc.detailMeshes > 0, hqFlow);
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'building_tiers_hq.png') });

    // Screenshot-only geometry proof: wood foundations under a row of
    // Stone / Metal / HQM walls. Used to visually inspect the brown timber
    // foundations and the corrected slim wall caps; no network publish.
    if (process.env.SHOT) {
      await ev(() => {
        const I = __island, B = I.build;
        B.clearAll(); B.exitBuild(); I.warp(150, -120);
        const p = I.player.pos;
        withRemoteApply(() => {
          const tiers = ['stone', 'metal', 'high_quality_metal'];
          const ws = [];
          for (let i = 0; i < 3; i++) {
            const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: p.x + (i - 1) * 4, z: p.z + 6, yaw: 0 });
            const w = B.placeAt('wall', { type: 'wall', fid: f.piece.id, e: 2 });
            if (w.ok) { rebuildPieceTierVisual(w.piece, tiers[i]); ws.push(w.piece); }
          }
          window.__probeWallShow = ws[1] ? { mid: ws[1].d.mid.slice(), yaw: ws[1].d.yaw, base: ws[1].d.base } : null;
        });
        const v = window.__probeWallShow;
        if (v) {
          const nx = Math.sin(v.yaw), nz = Math.cos(v.yaw);
          const cx = v.mid[0] + nx * 6.2, cz = v.mid[1] + nz * 6.2;
          I.warp(cx, cz); I.tick(0.01);
          const pos = I.player.pos, dx = v.mid[0] - pos.x, dz = v.mid[1] - pos.z, dy = (v.base + 1.65) - (pos.y + 1.7);
          I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); I.tick(0.01);
        }
      });
      await sleep(700);
      await page.screenshot({ path: path.join(__dirname, 'building_tiers_wall_caps.png') });
      await ev(() => { __island.build.clearAll(); });
    }

    // ---- D. Nav sync cache / lag evidence ---------------------------------
    const navA = await ev(() => { const I = __island; I.warp(150, -120); return null; });
    await sleep(1200);
    const navB = await ev(() => ({ ...window.__island.multiplayer.stats.navSyncStats, navSyncCount: window.__island.multiplayer.stats.navSyncCount }));
    await sleep(1600);
    const navC = await ev(() => ({ ...window.__island.multiplayer.stats.navSyncStats, navSyncCount: window.__island.multiplayer.stats.navSyncCount }));
    check('0.5s nav catalog check is cached: idle ticks increment calls+skipped but NOT rebuilds/sends; last rebuild is tiny and collider list is not rescanned', navC.calls >= navB.calls + 3 && navC.rebuilds === navB.rebuilds && navC.skipped >= navB.skipped + 3 && navC.navSyncCount === navB.navSyncCount && navC.lastRebuildMs < 250 && navC.dirty === false, { navB, navC });
    const navD = await ev(() => { const I = __island, B = I.build; const before = I.multiplayer.stats.navSyncStats; withRemoteApply(() => { const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x: I.player.pos.x + 9, z: I.player.pos.z, yaw: 0 }); }); return { dirty: I.multiplayer.stats.navSyncStats.dirty, before: before.rebuilds, after: I.multiplayer.stats.navSyncStats.rebuilds }; });
    await sleep(700);
    const navE = await ev(() => ({ ...window.__island.multiplayer.stats.navSyncStats }));
    check('a real collider add marks the cache dirty and the next periodic sync rebuilds exactly once (no per-tick rebuild)', navD.dirty && navE.rebuilds === navD.after + 1 && navE.dirty === false, { navD, navE });
    // cleanup local pieces without debris
    await ev(() => { const I = __island; I.build.clearAll(); });
    check('zero browser page/console errors during the full tier/hammer/LOD/lag run', errs.length === 0, errs.slice(0, 8));
  } catch (e) {
    check('probe completed without an unexpected exception', false, e && e.stack || String(e));
  }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
