import * as THREE from 'three';

// Viewmodels and world models for resources, the tied wood bundle and the
// rolled building-plan blueprint. The same factory builds both views; only the
// uniform scale and the camera-local rest pose differ.
export function createItemModels(deps) {
  const { resourceNodeGeo, resourceMats, renderer, capFog, mulberry32, smoothstep, HIGH_QUALITY_RESOURCE_KIND } = deps;

  const RESOURCE_ITEM_KIND = {
    stone: 'stone',
    sulfur_ore: 'sulfur',
    metal_ore: 'metal',
    high_quality_metal_ore: HIGH_QUALITY_RESOURCE_KIND,
  };

  function markSolidViewmodel(mesh, order = 0) {
    // Unlike the old flat/unlit tool meshes these are solid 3D objects with
    // overlapping parts (logs, rolled paper): keep their real depth buffer.
    mesh.userData.vmDepthTest = true;
    mesh.userData.vmOrder = order;
    return mesh;
  }

  // Resource item: exact same faceted geometry, procedural ore texture and PBR
  // material as its actual node in the world, just scaled into an item chunk.
  // The high-quality version therefore keeps its silver studio reflections.
  function buildResourceItemMesh(id, scale = 1) {
    const kind = RESOURCE_ITEM_KIND[id];
    if (!kind) return null;
    const g = new THREE.Group();
    g.name = 'item-' + id;
    const mesh = new THREE.Mesh(resourceNodeGeo, resourceMats[kind]);
    mesh.name = 'item-resource-' + kind;
    mesh.rotation.set(0.10, -0.42, 0.035);
    markSolidViewmodel(mesh, 0);
    g.add(mesh);
    g.scale.setScalar(scale);
    g.userData.itemModel = id;
    g.userData.modelType = 'resource-node';
    g.userData.resourceKind = kind;
    g.userData.isItemModel = true;
    g.userData.restLift = 1.10 * scale; // floor contact when thrown / rested
    return g;
  }

  let woodBundleAssets = null;
  function getWoodBundleAssets() {
    if (woodBundleAssets) return woodBundleAssets;
    const bark = [0x855a35, 0x996a40, 0x754b2d, 0x8f603a, 0xa07245].map((color) =>
      new THREE.MeshStandardMaterial({ color, roughness: 0.91, metalness: 0, emissive: color, emissiveIntensity: 0.06 }));
    const cut = [0xd8ae72, 0xe3bd83, 0xcaa06a].map((color) =>
      new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0, emissive: color, emissiveIntensity: 0.08 }));
    const ring = new THREE.MeshStandardMaterial({ color: 0x9a693f, roughness: 0.88 });
    const rope = new THREE.MeshStandardMaterial({ color: 0xb08a58, roughness: 0.93, metalness: 0, emissive: 0x6e5029, emissiveIntensity: 0.1 });
    woodBundleAssets = {
      bark, cut, ring, rope,
      length: 0.48,
      barkGeo: new THREE.CylinderGeometry(0.051, 0.055, 0.48, 10, 1, false),
      cutGeo: new THREE.CircleGeometry(0.047, 16),
      ringGeo: new THREE.TorusGeometry(0.023, 0.0044, 5, 16),
      ringOuterGeo: new THREE.TorusGeometry(0.036, 0.0032, 5, 18),
      cordGeo: new THREE.TorusGeometry(0.148, 0.011, 7, 26),
    };
    return woodBundleAssets;
  }

  // Wood item: five cut logs tied with two cord loops. Local +Y runs along
  // the logs, so the generic rest rotation lays the bundle on the ground.
  function buildWoodBundleMesh(scale = 1) {
    const A = getWoodBundleAssets();
    const g = new THREE.Group();
    g.name = 'wood-bundle';
    const layout = [
      { x: -0.097, z: -0.042, len: 0.475, rx: 0.025, rz: -0.045, bark: 2, cut: 0 },
      { x: 0.003, z: -0.046, len: 0.498, rx: -0.018, rz: 0.018, bark: 0, cut: 1 },
      { x: 0.100, z: -0.040, len: 0.462, rx: 0.025, rz: 0.050, bark: 1, cut: 2 },
      { x: -0.049, z: 0.047, len: 0.484, rx: -0.020, rz: -0.018, bark: 3, cut: 1 },
      { x: 0.055, z: 0.048, len: 0.493, rx: 0.018, rz: 0.023, bark: 4, cut: 0 },
    ];
    layout.forEach((L, i) => {
      const log = new THREE.Group();
      log.name = 'wood-log-' + i;
      log.position.set(L.x, (i - 2) * 0.0015, L.z);
      log.rotation.set(L.rx, i * 0.31, L.rz);
      const body = new THREE.Mesh(A.barkGeo, A.bark[L.bark]);
      body.name = 'wood-log-bark-' + i;
      body.scale.y = L.len / A.length;
      markSolidViewmodel(body, i);
      log.add(body);
      for (const side of [-1, 1]) {
        const end = new THREE.Mesh(A.cutGeo, A.cut[L.cut]);
        end.name = 'wood-log-cut-' + i + (side > 0 ? 'a' : 'b');
        end.position.y = side * (L.len / 2 + 0.0007);
        end.rotation.x = side > 0 ? -Math.PI / 2 : Math.PI / 2;
        markSolidViewmodel(end, i + 6);
        log.add(end);
        const r1 = new THREE.Mesh(A.ringGeo, A.ring);
        r1.position.y = side * (L.len / 2 + 0.0013);
        r1.rotation.x = side > 0 ? -Math.PI / 2 : Math.PI / 2;
        markSolidViewmodel(r1, i + 12);
        log.add(r1);
        const r2 = new THREE.Mesh(A.ringOuterGeo, A.ring);
        r2.position.y = side * (L.len / 2 + 0.0013);
        r2.rotation.x = side > 0 ? -Math.PI / 2 : Math.PI / 2;
        markSolidViewmodel(r2, i + 18);
        log.add(r2);
      }
      g.add(log);
    });
    for (const y of [-0.108, 0.105]) {
      const cord = new THREE.Mesh(A.cordGeo, A.rope);
      cord.name = 'wood-bundle-cord';
      cord.position.set(-0.004, y, 0.001);
      cord.rotation.x = Math.PI / 2;
      cord.rotation.y = 0.03 * Math.sign(y);
      cord.scale.set(1.0, 0.76, 1.35);
      markSolidViewmodel(cord, 30);
      g.add(cord);
    }
    g.scale.setScalar(scale);
    g.userData.itemModel = 'wood';
    g.userData.modelType = 'log-bundle';
    g.userData.isItemModel = true;
    g.userData.logCount = layout.length;
    g.userData.restLift = 0.138 * scale;
    return g;
  }

  // ---- Blueprint: blue technical drawing with rolled paper edges -----------
  let blueprintSheetTexture = null;
  let blueprintRollSideTexture = null;
  let blueprintRollEndTexture = null;

  function getBlueprintSheetTexture() {
    if (blueprintSheetTexture) return blueprintSheetTexture;
    const W = 1024, H = 720;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const c = cv.getContext('2d');
    const rng = mulberry32(0xb1e0907);
    const wash = c.createLinearGradient(0, 0, W, H);
    wash.addColorStop(0, '#155b96'); wash.addColorStop(0.48, '#1b6aa8');
    wash.addColorStop(1, '#124d85');
    c.fillStyle = wash; c.fillRect(0, 0, W, H);
    // Fibrous blueprint paper, faint uneven exposure and fold creases.
    for (let i = 0; i < 2300; i++) {
      const x = rng() * W, y = rng() * H, a = rng() * 0.08;
      c.strokeStyle = rng() < 0.52 ? 'rgba(220,242,255,' + a + ')' : 'rgba(4,35,72,' + a + ')';
      c.lineWidth = 0.5 + rng();
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + (rng() - 0.5) * 13, y + (rng() - 0.5) * 3); c.stroke();
    }
    c.fillStyle = 'rgba(4,30,65,0.12)'; c.fillRect(0, 0, W, 5); c.fillRect(0, H - 5, W, 5);
    const creaseH = c.createLinearGradient(0, H / 2 - 5, 0, H / 2 + 5);
    creaseH.addColorStop(0, 'rgba(255,255,255,0)'); creaseH.addColorStop(.5, 'rgba(219,242,255,0.20)'); creaseH.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = creaseH; c.fillRect(0, H / 2 - 5, W, 10);
    c.fillStyle = 'rgba(230,247,255,0.09)'; c.fillRect(W / 2 - 1, 0, 2, H);
    // Graph-paper grid: minor 32 px, major 128 px.
    for (let x = 0; x <= W; x += 32) {
      c.strokeStyle = x % 128 === 0 ? 'rgba(189,230,255,0.15)' : 'rgba(189,230,255,0.065)';
      c.lineWidth = x % 128 === 0 ? 1.3 : 0.8;
      c.beginPath(); c.moveTo(x + .5, 0); c.lineTo(x + .5, H); c.stroke();
    }
    for (let y = 0; y <= H; y += 32) {
      c.strokeStyle = y % 128 === 0 ? 'rgba(189,230,255,0.15)' : 'rgba(189,230,255,0.065)';
      c.lineWidth = y % 128 === 0 ? 1.3 : 0.8;
      c.beginPath(); c.moveTo(0, y + .5); c.lineTo(W, y + .5); c.stroke();
    }
    const ink = '#e6f5ff', strong = '#ffffff', dim = 'rgba(176,223,255,0.70)', pale = 'rgba(211,238,255,0.76)';
    c.lineJoin = 'round'; c.lineCap = 'round';
    const ln = (pts, lw = 2.5, col = ink) => {
      c.strokeStyle = col; c.lineWidth = lw; c.beginPath();
      pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.stroke();
    };
    const box = (x, y, w, h, lw = 2.5, col = ink) => { c.strokeStyle = col; c.lineWidth = lw; c.strokeRect(x, y, w, h); };
    const fill = (x, y, w, h, col) => { c.fillStyle = col; c.fillRect(x, y, w, h); };
    const circle = (x, y, r, lw = 2.5, col = ink) => { c.strokeStyle = col; c.lineWidth = lw; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.stroke(); };
    const txt = (s, x, y, px = 16, col = ink, weight = 600, align = 'left', family = 'Consolas, monospace') => {
      c.font = weight + ' ' + px + 'px ' + family; c.fillStyle = col; c.textAlign = align; c.textBaseline = 'middle'; c.fillText(s, x, y);
    };
    const arrow = (x, y, dx, dy, col = pale) => {
      c.fillStyle = col; c.beginPath(); c.moveTo(x, y);
      c.lineTo(x + dx * 9 - dy * 3, y + dy * 9 + dx * 3); c.lineTo(x + dx * 9 + dy * 3, y + dy * 9 - dx * 3); c.closePath(); c.fill();
    };
    const dimH = (x1, x2, y, label) => { ln([[x1, y], [x2, y]], 1.5, pale); ln([[x1, y - 7], [x1, y + 7]], 1.5, pale); ln([[x2, y - 7], [x2, y + 7]], 1.5, pale); arrow(x1, y, 1, 0); arrow(x2, y, -1, 0); txt(label, (x1 + x2) / 2, y - 12, 15, strong, 600, 'center'); };
    const dimV = (x, y1, y2, label) => { ln([[x, y1], [x, y2]], 1.5, pale); ln([[x - 7, y1], [x + 7, y1]], 1.5, pale); ln([[x - 7, y2], [x + 7, y2]], 1.5, pale); arrow(x, y1, 0, 1); arrow(x, y2, 0, -1); c.save(); c.translate(x - 15, (y1 + y2) / 2); c.rotate(-Math.PI / 2); txt(label, 0, 0, 15, strong, 600, 'center'); c.restore(); };

    // Double drafting-sheet border and registration ticks.
    box(21, 21, W - 42, H - 42, 4.5, strong); box(33, 33, W - 66, H - 66, 1.5, dim);
    for (let x = 52; x < W - 36; x += 48) ln([[x, 21], [x, 32]], 1, dim);
    for (let y = 52; y < H - 36; y += 48) ln([[21, y], [32, y]], 1, dim);
    txt('DUST  /  ISLAND WORKS', 58, 61, 30, strong, 800, 'left', 'Georgia, serif');
    txt('STRUCTURAL & ARCHITECTURAL DRAWINGS     REV. 03', 59, 87, 13, dim, 600);
    ln([[57, 99], [966, 99]], 1.5, dim);
    txt('A-01', 947, 60, 29, strong, 800, 'right');

    // ---------- Ground floor plan (left) ----------
    const px = 142, py = 162, pw = 430, ph = 318;
    txt('01   GROUND FLOOR PLAN', px - 30, 124, 18, strong, 700);
    txt('SCALE 1 : 50', px + pw + 2, 124, 13, dim, 600, 'right');
    box(px, py, pw, ph, 7, strong); box(px + 10, py + 10, pw - 20, ph - 20, 2.1, ink);
    // Interior timber partitions, with door breaks left clear.
    ln([[px + 228, py + 10], [px + 228, py + 124]], 4, ink);
    ln([[px + 228, py + 174], [px + 228, py + ph - 10]], 4, ink);
    ln([[px + 10, py + 182], [px + 98, py + 182]], 4, ink);
    ln([[px + 150, py + 182], [px + 228, py + 182]], 4, ink);
    // Doors: leaf + quarter-circle swing.
    ln([[px + 228, py + 124], [px + 181, py + 124]], 2.4, pale); c.strokeStyle = pale; c.lineWidth = 1.8; c.beginPath(); c.arc(px + 228, py + 124, 47, Math.PI, Math.PI * 1.5); c.stroke();
    ln([[px + 98, py + 182], [px + 98, py + 138]], 2.4, pale); c.beginPath(); c.arc(px + 98, py + 182, 44, -Math.PI / 2, 0); c.stroke();
    // Window glazing symbols in the thick exterior walls.
    for (const [x, y, w] of [[px + 68, py + 1, 74], [px + 300, py + 1, 90], [px + 1, py + 68, 78]]) {
      fill(x, y, w, 8, '#2d85c4'); ln([[x, y + 2], [x + w, y + 2]], 2, strong); ln([[x, y + 6], [x + w, y + 6]], 2, strong);
    }
    for (const y of [py + 230, py + 272]) { fill(px + pw - 9, y, 9, 26, '#2d85c4'); ln([[px + pw - 6, y], [px + pw - 6, y + 26]], 1.8, strong); }
    // Room fixtures: hearth, workbench, bed, stair flight.
    circle(px + 69, py + 70, 24, 3, strong); circle(px + 69, py + 70, 15, 1.4, pale);
    for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + .4; ln([[px + 69 + Math.cos(a) * 7, py + 70 + Math.sin(a) * 7], [px + 69 + Math.cos(a) * 19, py + 70 + Math.sin(a) * 19]], 2, pale); }
    box(px + 126, py + 49, 72, 45, 2.4, pale); ln([[px + 138, py + 60], [px + 185, py + 60]], 1.3, dim); ln([[px + 138, py + 69], [px + 175, py + 69]], 1.3, dim);
    box(px + 260, py + 60, 132, 58, 2.4, pale); ln([[px + 260, py + 78], [px + 392, py + 78]], 1.4, dim); ln([[px + 292, py + 78], [px + 292, py + 118]], 1.4, dim);
    box(px + 260, py + 203, 145, 88, 2.4, pale); ln([[px + 263, py + 212], [px + 402, py + 212]], 1.3, dim); box(px + 268, py + 205, 32, 16, 1.4, dim);
    for (let k = 0; k < 9; k++) { const yy = py + 20 + k * 15; ln([[px + 248, yy], [px + 382, yy]], 1.7, ink); }
    ln([[px + 315, py + 165], [px + 315, py + 286]], 1.7, pale); arrow(px + 315, py + 166, 0, 1); arrow(px + 315, py + 285, 0, -1); txt('UP', px + 328, py + 161, 12, pale);
    txt('LIVING ROOM', px + 116, py + 136, 14, strong, 700, 'center'); txt('BEDROOM', px + 362, py + 141, 14, strong, 700, 'center');
    txt('WORKSHOP', px + 120, py + 235, 13, strong, 700, 'center'); txt('KITCHEN', px + 125, py + 302, 13, strong, 700, 'center'); txt('STAIR', px + 327, py + 297, 12, pale, 600, 'center');
    // Dimension lines and section bubbles.
    dimH(px, px + pw, 148, '9.00 m'); dimV(px - 24, py, py + ph, '7.50 m'); dimV(px + 492, py, py + ph, '3.00 m STOREY');
    dimH(px + 10, px + 228, py + ph + 24, '4.60 m'); dimH(px + 228, px + pw - 10, py + ph + 24, '4.18 m');
    ln([[px - 48, py + 4], [px - 14, py + 4]], 1.5, pale); circle(px - 56, py + 4, 13, 1.6, strong); txt('A', px - 56, py + 5, 15, strong, 700, 'center');
    ln([[px + pw + 34, py + 8], [px + pw + 62, py + 8]], 1.5, pale); circle(px + pw + 70, py + 8, 13, 1.6, strong); txt('B', px + pw + 70, py + 9, 15, strong, 700, 'center');

    // ---------- Front elevation (right) ----------
    const ex = 690, ey = 328;
    txt('02   FRONT ELEVATION', 650, 127, 18, strong, 700);
    ln([[630, ey], [954, ey]], 4, strong); ln([[642, ey + 10], [942, ey + 10]], 1.2, dim);
    box(ex, ey - 119, 184, 118, 4.5, strong);
    ln([[ex - 23, ey - 115], [ex + 92, ey - 211], [ex + 207, ey - 115]], 5, strong); ln([[ex - 23, ey - 115], [ex + 207, ey - 115]], 3.5, strong);
    ln([[ex + 92, ey - 203], [ex + 92, ey - 116]], 1.5, pale); ln([[ex + 33, ey - 149], [ex + 151, ey - 149]], 1.4, pale); ln([[ex + 52, ey - 131], [ex + 94, ey - 170]], 1.3, pale); ln([[ex + 94, ey - 170], [ex + 134, ey - 131]], 1.3, pale);
    box(ex + 146, ey - 173, 23, 58, 2.6, strong); ln([[ex + 144, ey - 174], [ex + 171, ey - 174]], 4, pale);
    // Roof tile hatching and horizontal weatherboards.
    for (let k = 1; k < 5; k++) ln([[ex + 92 - k * 30, ey - 117], [ex + 92 + k * 30, ey - 117]], 1.1, dim);
    for (let k = 1; k < 7; k++) { const yy = ey - 119 + k * 16; ln([[ex + 4, yy], [ex + 180, yy]], 1.0, 'rgba(202,232,252,0.35)'); }
    box(ex + 73, ey - 73, 41, 72, 3, strong); circle(ex + 115, ey - 36, 3.2, 1.4, strong); ln([[ex + 128, ey - 65], [ex + 160, ey - 65], [ex + 160, ey - 32], [ex + 128, ey - 32], [ex + 128, ey - 65]], 2.6, strong); ln([[ex + 144, ey - 65], [ex + 144, ey - 32]], 1.8, pale);
    circle(ex + 92, ey - 153, 14, 2.6, strong); ln([[ex + 80, ey - 153], [ex + 104, ey - 153]], 1.5, pale); ln([[ex + 92, ey - 165], [ex + 92, ey - 141]], 1.5, pale);
    // Landscape sketch and elevation dimensions.
    for (const [tx, ty, s] of [[900, ey - 35, 1.0], [930, ey - 22, .72]]) { ln([[tx, ty], [tx, ty + 44 * s]], 2.4, pale); ln([[tx, ty + 13 * s], [tx - 16 * s, ty - 4 * s]], 2, pale); ln([[tx, ty + 18 * s], [tx + 18 * s, ty - 6 * s]], 2, pale); }
    dimH(ex, ex + 184, ey + 27, '3.84 m'); dimV(667, ey - 119, ey, '2.46 m'); dimV(615, ey - 211, ey, '4.40 m');
    txt('ROOF PITCH 37°', ex + 143, ey - 191, 12, pale); txt('TIMBER SIDING', ex + 2, ey - 4, 11, pale);

    // ---------- Construction details (bottom left) ----------
    ln([[57, 504], [610, 504]], 1.5, dim); txt('03   CONSTRUCTION DETAILS', 72, 524, 17, strong, 700);
    const detailX = [98, 270, 448];
    // Foundation isometric slab.
    ln([[detailX[0], 572], [detailX[0] + 48, 548], [detailX[0] + 108, 575], [detailX[0] + 59, 604], [detailX[0], 572]], 2.6, ink);
    ln([[detailX[0] + 48, 548], [detailX[0] + 48, 563], [detailX[0] + 108, 591], [detailX[0] + 59, 620], [detailX[0], 588], [detailX[0], 572]], 1.8, pale);
    ln([[detailX[0] + 48, 563], [detailX[0] + 59, 574], [detailX[0] + 108, 575]], 1.4, pale); ln([[detailX[0] + 59, 574], [detailX[0] + 59, 604]], 1.4, pale);
    txt('A  /  STONE FOOTING', detailX[0] - 1, 635, 12, pale, 600);
    // Wall frame with braces.
    box(detailX[1], 548, 108, 59, 2.5, ink); ln([[detailX[1] + 3, 550], [detailX[1] + 105, 604]], 1.6, pale); ln([[detailX[1] + 105, 550], [detailX[1] + 3, 604]], 1.6, pale);
    ln([[detailX[1] + 54, 549], [detailX[1] + 54, 606]], 1.5, pale); for (const x of [detailX[1] + 6, detailX[1] + 102]) for (const y of [552, 603]) circle(x, y, 2.1, 1, strong);
    txt('B  /  BRACED WALL FRAME', detailX[1] - 3, 635, 12, pale, 600);
    // Roof truss.
    ln([[detailX[2], 605], [detailX[2] + 60, 548], [detailX[2] + 119, 605], [detailX[2], 605]], 2.6, ink);
    ln([[detailX[2] + 60, 548], [detailX[2] + 60, 605]], 1.5, pale); ln([[detailX[2] + 60, 605], [detailX[2] + 32, 576]], 1.5, pale); ln([[detailX[2] + 60, 605], [detailX[2] + 89, 576]], 1.5, pale);
    for (const [x, y] of [[detailX[2], 605], [detailX[2] + 60, 548], [detailX[2] + 119, 605]]) circle(x, y, 3.2, 1.4, strong);
    txt('C  /  ROOF TRUSS', detailX[2] - 3, 635, 12, pale, 600);

    // Handwritten notes and a compass rose near the title block.
    txt('NOTES:', 651, 404, 13, strong, 800); txt('1. ALL TIMBER PLANED AND TREATED.', 651, 424, 11, pale); txt('2. 200 mm STONE FOOTING BELOW GRADE.', 651, 440, 11, pale); txt('3. BRACE EVERY WALL FRAME.', 651, 456, 11, pale);
    c.save(); c.translate(638, 646); circle(0, 0, 25, 1.6, ink); circle(0, 0, 18, .8, dim);
    for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; ln([[Math.cos(a) * 17, Math.sin(a) * 17], [Math.cos(a) * (k % 2 ? 25 : 31), Math.sin(a) * (k % 2 ? 25 : 31)]], 1.5, pale); }
    c.fillStyle = strong; c.beginPath(); c.moveTo(0, -20); c.lineTo(6, 7); c.lineTo(0, 3); c.lineTo(-6, 7); c.closePath(); c.fill(); c.restore(); txt('N', 638, 608, 13, strong, 800, 'center');

    // ---------- Professional title block (bottom right) ----------
    const tx = 690, ty = 566, tw = 290, th = 117;
    box(tx, ty, tw, th, 3.2, strong); ln([[tx, ty + 34], [tx + tw, ty + 34]], 2, ink); ln([[tx, ty + 66], [tx + tw, ty + 66]], 1.5, ink);
    ln([[tx + 175, ty + 66], [tx + 175, ty + th]], 1.5, ink); ln([[tx + 175, ty + 34], [tx + tw, ty + 34]], 2, ink);
    txt('PROJECT:  ISLAND CABIN', tx + 10, ty + 18, 14, strong, 700);
    txt('TITLE:  GROUND FLOOR + ELEVATION', tx + 10, ty + 51, 12, pale, 600);
    txt('DRAWN:  DUST WORKS', tx + 10, ty + 81, 11, pale); txt('DATE:  DAY 01', tx + 10, ty + 101, 11, pale);
    txt('SCALE', tx + 184, ty + 76, 10, dim); txt('1:50', tx + 184, ty + 92, 16, strong, 700); txt('SHEET', tx + 238, ty + 76, 10, dim); txt('A-01', tx + 238, ty + 93, 16, strong, 700);
    // Final little hand-drawn check marks in the margin.
    ln([[687, 480], [693, 487], [704, 473]], 2.4, strong); ln([[714, 480], [720, 487], [735, 472]], 2.4, strong);
    txt('CHECKED', 747, 482, 11, pale, 600);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1);
    blueprintSheetTexture = tex;
    return tex;
  }

  function getBlueprintRollSideTexture() {
    if (blueprintRollSideTexture) return blueprintRollSideTexture;
    const cv = document.createElement('canvas'); cv.width = 128; cv.height = 64;
    const c = cv.getContext('2d');
    const g = c.createLinearGradient(0, 0, 128, 0);
    g.addColorStop(0, '#164f85'); g.addColorStop(.23, '#2f82c2'); g.addColorStop(.50, '#1d649f');
    g.addColorStop(.76, '#2674b3'); g.addColorStop(1, '#164f85');
    c.fillStyle = g; c.fillRect(0, 0, 128, 64);
    for (let i = 0; i < 26; i++) {
      c.strokeStyle = 'rgba(216,241,255,' + (0.05 + (i % 3) * 0.035) + ')'; c.lineWidth = .8;
      const x = i * 5 + 1; c.beginPath(); c.moveTo(x, 0); c.lineTo(x + (i % 2 ? 1 : -1), 64); c.stroke();
    }
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = THREE.RepeatWrapping;
    blueprintRollSideTexture = tex; return tex;
  }

  function getBlueprintRollEndTexture() {
    if (blueprintRollEndTexture) return blueprintRollEndTexture;
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const c = cv.getContext('2d');
    c.fillStyle = '#1a5b94'; c.fillRect(0, 0, 128, 128);
    c.translate(64, 64); c.lineCap = 'round';
    c.strokeStyle = '#ccecff'; c.lineWidth = 2.6;
    c.beginPath();
    for (let k = 0; k <= 1250; k++) { const a = k * 0.03, r = 1.5 + a * 1.55; const x = Math.cos(a) * r, y = Math.sin(a) * r; if (k === 0) c.moveTo(x, y); else c.lineTo(x, y); }
    c.stroke();
    c.strokeStyle = 'rgba(235,250,255,0.55)'; c.lineWidth = 1.2; c.beginPath(); c.arc(0, 0, 58, 0, Math.PI * 2); c.stroke();
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    blueprintRollEndTexture = tex; return tex;
  }

  // Slight paper bow; every border lifts toward the viewer where it turns up
  // into a rolled scroll.
  function makeBlueprintSheetGeometry(W, H) {
    const g = new THREE.PlaneGeometry(W, H, 30, 22);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), u = x / (W / 2), v = y / (H / 2);
      let z = 0.014 * (1 - u * u) * (0.65 + 0.35 * (1 - v * v));
      z += 0.004 * Math.sin(u * 5.2 + v * 2.1) * (1 - 0.4 * Math.abs(u));
      const eu = smoothstep(0.72, 1, Math.abs(u));
      const ev = smoothstep(0.77, 1, Math.abs(v));
      z += eu * eu * 0.034 + ev * ev * 0.024 + 0.011 * Math.pow(Math.abs(u * v), 3);
      p.setZ(i, z);
    }
    g.computeVertexNormals();
    return g;
  }

  // Blueprint model: one deep-blue textured drafting sheet with a floor plan,
  // front elevation, construction details, notes, compass and title block.
  // Four rolled paper tubes with spiral coil end faces curl its edges. The
  // same group is scaled down as viewmodel and dropped 1:1 as the world model.
  function buildBlueprintMesh(scale = 1) {
    const W = 0.56, H = 0.398;
    const g = new THREE.Group();
    g.name = 'item-blueprint';
    const sheetTex = getBlueprintSheetTexture();
    const sheetMat = new THREE.MeshStandardMaterial({
      map: sheetTex, color: 0xffffff, roughness: 0.84, metalness: 0.0, side: THREE.DoubleSide,
      emissive: 0xffffff, emissiveMap: sheetTex, emissiveIntensity: 0.32,
    });
    const sheet = new THREE.Mesh(makeBlueprintSheetGeometry(W, H), sheetMat);
    sheet.name = 'blueprint-sheet';
    markSolidViewmodel(sheet, 0);
    g.add(sheet);
    const rollSideTex = getBlueprintRollSideTexture(), rollEndTex = getBlueprintRollEndTexture();
    const rollSideMat = new THREE.MeshStandardMaterial({ map: rollSideTex, color: 0xdaf1ff, roughness: 0.78, metalness: 0, emissive: 0x3c92d4, emissiveMap: rollSideTex, emissiveIntensity: 0.22 });
    const rollEndMat = new THREE.MeshStandardMaterial({ map: rollEndTex, color: 0xf2faff, roughness: 0.82, metalness: 0, side: THREE.DoubleSide, emissive: 0xffffff, emissiveMap: rollEndTex, emissiveIntensity: 0.26 });
    const rolls = [];
    const addRoll = (name, x, y, z, rz, radius, length, order) => {
      const roll = new THREE.Group();
      roll.name = name; roll.position.set(x, y, z); roll.rotation.z = rz;
      const body = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 20, 1, true), rollSideMat);
      body.name = name + '-paper'; markSolidViewmodel(body, order); roll.add(body);
      for (const side of [-1, 1]) {
        const cap = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.97, 24), rollEndMat);
        cap.name = name + '-coil-' + (side > 0 ? 'top' : 'bottom');
        cap.position.y = side * (length / 2 + 0.0004);
        cap.rotation.x = side > 0 ? -Math.PI / 2 : Math.PI / 2;
        cap.rotation.z = side > 0 ? 0.4 : -0.6;
        markSolidViewmodel(cap, order + 1); roll.add(cap);
      }
      g.add(roll); rolls.push(roll); return roll;
    };
    addRoll('blueprint-roll-left', -W / 2 + 0.006, 0, 0.049, 0.000, 0.025, H - 0.052, 10);
    addRoll('blueprint-roll-right', W / 2 - 0.006, 0, 0.050, 0.000, 0.027, H - 0.050, 12);
    addRoll('blueprint-roll-top', 0, H / 2 - 0.008, 0.038, Math.PI / 2, 0.021, W - 0.074, 14);
    addRoll('blueprint-roll-bottom', 0, -H / 2 + 0.008, 0.040, Math.PI / 2, 0.023, W - 0.070, 16);
    g.scale.setScalar(scale);
    g.userData.itemModel = 'build_plan';
    g.userData.modelType = 'rolled-blueprint';
    g.userData.isItemModel = true;
    g.userData.pageWidth = W; g.userData.pageHeight = H;
    g.userData.rolledEdges = rolls.length;
    g.userData.restLift = 0.086 * scale;
    return g;
  }

  const ITEM_VIEWMODEL_BUILDERS = {
    stone: { kind: 'resource', scale: 0.15 },
    sulfur_ore: { kind: 'resource', scale: 0.15 },
    metal_ore: { kind: 'resource', scale: 0.15 },
    high_quality_metal_ore: { kind: 'resource', scale: 0.15 },
    wood: { kind: 'wood', scale: 0.53 },
    build_plan: { kind: 'blueprint', scale: 0.90 },
  };
  const ROCK_REST = { p: [0.29, -0.165, -0.57], r: [0.10, -0.45, -0.10] };
  const ITEM_VIEWMODEL_POSES = {
    // Raw ore chunks sit just right of lower centre, tilted to show a lit facet.
    stone: { rest: ROCK_REST }, sulfur_ore: { rest: ROCK_REST },
    metal_ore: { rest: ROCK_REST }, high_quality_metal_ore: { rest: ROCK_REST },
    // Tied log bundle rests diagonally in the right hand.
    wood: { rest: { p: [0.23, -0.18, -0.55], r: [0.55, 0.18, -0.55] } },
    // Blueprint is held front-facing in the lower-right hand, well below the
    // reticle so the centre of the screen and the placement preview stay clear.
    // Lowered from y -0.035 (the old screen-centre pose) to -0.29 and moved
    // from x 0.015 to 0.32; the slight tilt still shows the rolled edges.
    build_plan: { rest: { p: [0.32, -0.29, -0.625], r: [-0.12, 0.015, -0.035] } },
  };

  // World mesh for a dropped item: every resource, the wood bundle and the
  // building plan use their real models. Unknown future items keep the old
  // wooden stand-in.
  function buildItemMesh(id) {
    if (RESOURCE_ITEM_KIND[id]) return buildResourceItemMesh(id, 0.24);
    if (id === 'wood') return buildWoodBundleMesh(1);
    if (id === 'build_plan') return buildBlueprintMesh(1);
    return null;
  }

  return {
    RESOURCE_ITEM_KIND, ITEM_VIEWMODEL_BUILDERS, ITEM_VIEWMODEL_POSES,
    buildResourceItemMesh, buildWoodBundleMesh, buildBlueprintMesh, buildItemMesh,
    blueprintTexture: () => blueprintSheetTexture,
  };
}
