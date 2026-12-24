'use strict';
// Dust client stage: Item catalog, held/world mesh builders for tools/bow/resources/deployables and generated inventory icon URLs.
// Loaded in manifest order by client/boot.js as a classic script so stages share
// the same global lexical environment. See client/README.md before editing.
// ---------------- Items & inventory ----------------
// A 6x5 grid of 30 slots. Row 5 (indices 24-29) is the hotbar: it stays
// visible at all times, while rows 1-4 (indices 0-23) only appear when the
// player opens the inventory with Tab. Opening the inventory drops pointer
// lock so the mouse cursor can drag slots; closing it re-locks.

// Gameplay catalog values come from shared/game-rules.js so the authoritative
// Node actions and the browser use identical ids, names and stack limits.
const { MAX_STACK, ITEMS } = globalThis.DustRules;

// The held axe, rebuilt from correct-axe.jpeg.  Proportions are in "head
// width" units (W = 1) with the origin at the centre of the head's bounding
// box, blade to -X, poll to +X; the reference is 2926x1408 at FOV 72.
// The head is two thicknesses: a thin blade (0.06 W) and the chunky poll
// block (0.26 W) -- which is why the reference shows the poll's lit top face
// and a dark poll side, but not a thick outline around the cutting edge.
// Facets are coloured directly (warm grey steel, pale grind band, dark poll,
// orange-brown haft) instead of relying on the sun, which at some times of
// day leaves the old lit materials almost black.
const AXE_TOP = [[-0.468, 0.259], [-0.136, 0.287], [0.168, 0.416], [0.424, 0.420], [0.491, 0.382]];
const AXE_BOTTOM = [[-0.421, -0.469], [-0.231, -0.320], [-0.079, -0.183], [-0.023, -0.130], [0.168, -0.164], [0.491, -0.087]];
const AXE_PROFILE = [
  [-0.468, 0.259], [-0.497, 0.135], [-0.500, 0.021], [-0.482, -0.130], [-0.459, -0.264], [-0.421, -0.469],
  [-0.231, -0.320], [-0.079, -0.183], [-0.023, -0.130], [0.168, -0.164], [0.491, -0.087],
  [0.491, 0.382], [0.424, 0.420], [0.168, 0.416], [-0.136, 0.287],
];
// the thick poll block: the same outline cut at x = 0.20
const AXE_POLL = [[0.20, -0.160], [0.491, -0.087], [0.491, 0.382], [0.424, 0.420], [0.20, 0.417]];
const AXE_POLL_CUT = 0.20;

function axeEdgeY(list, x) {
  for (let i = 0; i < list.length - 1; i++) {
    const [x0, y0] = list[i];
    const [x1, y1] = list[i + 1];
    if ((x >= x0 && x <= x1) || (x <= x0 && x >= x1)) return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
  }
  return list[list.length - 1][1];
}

function axeSrgb(r, g, b) {
  // sRGB 0..255 -> linear working space (the renderer outputs sRGB)
  return new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
}

function axePaintFlat(geo, pick) {
  // Colour every triangle flat according to its outward normal and centroid.
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.computeVertexNormals();
  const pos = g.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), mid = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
    n.crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
    mid.copy(a).add(b).add(c).multiplyScalar(1 / 3);
    const col = axeSrgb(...pick(n, mid));
    for (let k = 0; k < 3; k++) { colors[(i + k) * 3] = col.r; colors[(i + k) * 3 + 1] = col.g; colors[(i + k) * 3 + 2] = col.b; }
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

function axePolygonGeo(points) {
  const s = new THREE.Shape();
  s.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) s.lineTo(points[i][0], points[i][1]);
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

// `style = 'stone'` keeps the exact same extruded silhouette and wooden haft
// but swaps only the head palette to warm stone-grey/tan with a pale chipped
// cutting edge. The default 'metal' path is unchanged.
function buildAxeMesh(scale = 1, style = 'metal') {
  const g = new THREE.Group();
  const S = scale;
  const stone = style === 'stone';
  const hg = new THREE.Group();
  g.add(hg);
  hg.scale.set(0.858, 1.037, 1); // match the reference silhouette on screen
  const add = (mesh, order, parent) => {
    mesh.userData.vmOrder = order;
    mesh.userData.vmDepthTest = true;
    (parent || g).add(mesh); return mesh;
  };
  const basic = (opts) => { const m = new THREE.MeshBasicMaterial(opts); capFog(m); return m; };

  // ---- thin blade: the extruded silhouette (thickness TB along Z) ----------
  const TB = 0.06, TP = 0.26;
  const extrude = (pts, depth) => {
    const s = new THREE.Shape();
    pts.forEach(([x, y], i) => { if (i === 0) s.moveTo(x * S, y * S); else s.lineTo(x * S, y * S); });
    s.closePath();
    const geo = new THREE.ExtrudeGeometry(s, { depth: depth * S, bevelEnabled: false });
    geo.translate(0, 0, -depth * S / 2);
    return geo;
  };
  const bladeGeo = extrude(AXE_PROFILE, TB);
  const bladePainted = axePaintFlat(bladeGeo, (n, m) => {
    if (n.z > 0.5) return stone ? [142, 128, 108] : [88, 82, 77];      // camera-facing face (bands are added in front)
    if (n.y > 0.3) return stone ? [184, 166, 138] : [104, 96, 89];     // thin lit top edge of the blade
    if (n.x < -0.3) return stone ? [226, 212, 184] : [180, 168, 155];  // cutting-edge thickness face
    if (n.y < -0.3) return stone ? [44, 36, 28] : [18, 20, 23];        // underside in shadow
    return stone ? [86, 74, 60] : [40, 41, 44];                        // poll side
  });
  add(new THREE.Mesh(bladePainted, basic({ vertexColors: true })), 0, hg);

  // ---- chunky poll block, a thick slice of the same outline ---------------
  const pollGeo = extrude(AXE_POLL, TP);
  const pollPainted = axePaintFlat(pollGeo, (n, m) => {
    if (n.z > 0.5) return stone ? [136, 122, 102] : [88, 82, 77];   // front face (dark poll face is an overlay)
    if (n.y > 0.3) return stone ? [192, 174, 146] : [182, 163, 149]; // the lit top face of the poll
    if (n.x < -0.3) return stone ? [136, 122, 102] : [88, 82, 77];   // the hidden cut at x = 0.20
    if (n.y < -0.3) return stone ? [44, 36, 28] : [18, 20, 23];      // underside
    return stone ? [86, 74, 60] : [40, 41, 44];                      // right side of the poll
  });
  add(new THREE.Mesh(pollPainted, basic({ vertexColors: true })), 1, hg);

  // ---- front-face colour bands, flat a hair in front of the relevant face --
  const zBlade = TB * S / 2 + 0.0012 * S;
  const zPoll = TP * S / 2 + 0.0012 * S;
  const panel = (pts, rgb, order, z) => {
    const geo = axePolygonGeo(pts);
    geo.translate(0, 0, z);
    return add(new THREE.Mesh(geo, basic({ color: axeSrgb(...rgb) })), order, hg);
  };
  const band = (x0, x1, rgb, order, z) => panel([
    [x0 * S, axeEdgeY(AXE_BOTTOM, x0) * S], [x1 * S, axeEdgeY(AXE_BOTTOM, x1) * S],
    [x1 * S, axeEdgeY(AXE_TOP, x1) * S], [x0 * S, axeEdgeY(AXE_TOP, x0) * S],
  ], rgb, order, z);

  // pale grind band hugging the cutting edge
  panel([
    [-0.468, 0.259], [-0.497, 0.135], [-0.500, 0.021], [-0.482, -0.130], [-0.459, -0.264], [-0.421, -0.469],
    [-0.375, -0.400], [-0.374, -0.245], [-0.425, 0.021], [-0.383, 0.249],
  ].map(([x, y]) => [x * S, y * S]), stone ? [232, 218, 188] : [183, 171, 158], 2, zBlade);
  band(-0.140, -0.030, stone ? [104, 92, 76] : [70, 66, 62], 2, zBlade);       // darker cheek facet
  band(0.217, 0.270, stone ? [196, 178, 148] : [150, 136, 123], 2, zPoll);     // bright ridge between cheek and poll
  band(0.270, 0.491, stone ? [92, 80, 64] : [40, 41, 44], 2, zPoll);           // dark poll face

  // ---- handle: an 8-sided faceted haft, thick and warm, knob above the head --
  // The haft uses the same S/head transform as the blade and poll. Keeping it
  // in the same model space lets the poll physically enclose the tenon now
  // that the viewmodel writes depth. Its oval section is also deliberately
  // flatter front-to-back than the poll block (HAFT_Z below), so the wood is
  // occluded where it passes through the head and is visible only as the knob
  // above and shaft below, never as a stripe through the cheek.
  const hx = 0.330;        // centred through the poll block, right of blade centre
  const yTop = 0.53, yBot = -2.0;
  const rTop = 0.125, rBot = 0.135;
  const ang = [-90, 2.9, 45.4, 90, 134.6, 177.1, 225, 270].map((d) => d * Math.PI / 180);
  const facetCols = [[150, 98, 59], [108, 72, 42], [48, 36, 22], [44, 32, 21], [44, 32, 21], [48, 36, 22], [108, 72, 42], [150, 98, 59]];
  const hp = [], hc = [];
  const pushTri = (p1, p2, p3, rgb) => {
    const c = axeSrgb(...rgb);
    for (const p of [p1, p2, p3]) { hp.push(p[0] * S, p[1] * S, p[2] * S); hc.push(c.r, c.g, c.b); }
  };
  const HAFT_Z = 0.80;
  // pushTri applies the common model S; the handle also lives in hg so it
  // shares the head's exact placement/scale transform.
  const P = (i, y, r) => [hx + r * Math.sin(ang[i]), y, r * Math.cos(ang[i]) * HAFT_Z];
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    const col = facetCols[i];
    pushTri(P(i, yTop, rTop), P(i, yBot, rBot), P(j, yBot, rBot), col);
    pushTri(P(i, yTop, rTop), P(j, yBot, rBot), P(j, yTop, rTop), col);
  }
  for (let i = 1; i < 7; i++) pushTri(P(0, yTop, rTop), P(i, yTop, rTop), P(i + 1, yTop, rTop), [155, 102, 60]); // top cap (wound to face +Y)
  const hGeo = new THREE.BufferGeometry();
  hGeo.setAttribute('position', new THREE.Float32BufferAttribute(hp, 3));
  hGeo.setAttribute('color', new THREE.Float32BufferAttribute(hc, 3));
  hGeo.computeVertexNormals();
  // Closed octagonal haft; FrontSide keeps only its outward-facing facets.
  add(new THREE.Mesh(hGeo, basic({ vertexColors: true })), -1, hg); // inside the head transform, drawn before it

  return g;
}

// ---- Pickaxe viewmodel / world model ------------------------------------
// Warm wooden haft with a faceted dark-steel double-pointed pick head.
// Authored in the same "head at origin, haft down" frame as the axe so the
// existing viewmodel rest/raise/sway poses and swing arc apply unchanged.
// `style = 'stone'` keeps the same wooden haft/geometry and the same pick
// silhouette but uses a stone-grey/tan head palette and pale chipped edges.
// The default 'metal' output is unchanged.
function buildPickaxeMesh(scale = 1, style = 'metal') {
  const g = new THREE.Group();
  const S = scale;
  const stone = style === 'stone';
  const basic = (rgb) => new THREE.MeshBasicMaterial({ color: axeSrgb(...rgb) });
  const add = (geo, rgb, order, x, y, z) => {
    const m = new THREE.Mesh(geo, basic(rgb));
    m.userData.vmOrder = order;
    m.userData.vmDepthTest = true;
    if (x !== undefined) m.position.set(x * S, y * S, z * S);
    g.add(m); return m;
  };
  // Haft: octagonal warm wood, slightly thicker toward the grip.
  add(new THREE.CylinderGeometry(0.105 * S, 0.13 * S, 2.45 * S, 8), [164, 105, 61], 0, 0, -0.88, 0);
  // Dark leather grip wrap on the lower handle and light wood highlights.
  add(new THREE.CylinderGeometry(0.142 * S, 0.148 * S, 0.50 * S, 8), [64, 43, 29], 1, 0, -1.68, 0);
  add(new THREE.CylinderGeometry(0.145 * S, 0.145 * S, 0.055 * S, 8), [190, 132, 80], 2, 0, -1.42, 0);
  add(new THREE.CylinderGeometry(0.118 * S, 0.118 * S, 0.055 * S, 8), [190, 132, 80], 2, 0, -1.94, 0);
  // Socket/eye block around the top of the haft.
  add(new THREE.BoxGeometry(0.42 * S, 0.34 * S, 0.235 * S), stone ? [92, 80, 64] : [58, 68, 78], 4, 0, 0.12, 0);
  add(new THREE.BoxGeometry(0.24 * S, 0.38 * S, 0.26 * S), stone ? [150, 134, 110] : [104, 116, 126], 5, 0, 0.12, 0);
  // Two four-sided tapered pick blades sweeping down and out from the eye.
  for (const side of [-1, 1]) {
    const blade = new THREE.Mesh(new THREE.ConeGeometry(0.215 * S, 1.12 * S, 4), basic(stone ? [132, 118, 98] : [66, 79, 91]));
    blade.userData.vmOrder = 3;
    blade.userData.vmDepthTest = true;
    blade.position.set(side * 0.54 * S, 0.06 * S, 0);
    blade.rotation.z = -side * 1.75;
    g.add(blade);
    // A paler sharpened facet along each point catches the eye at rest.
    const edge = new THREE.Mesh(new THREE.ConeGeometry(0.125 * S, 0.62 * S, 4), basic(stone ? [224, 210, 182] : [156, 171, 181]));
    edge.userData.vmOrder = 4;
    edge.userData.vmDepthTest = true;
    edge.position.set(side * 0.79 * S, 0.012 * S, 0.012 * S);
    edge.rotation.z = -side * 1.75;
    g.add(edge);
  }
  return g;
}

// Reusable wooden mallet. Same "head at origin, haft down" frame as the axe /
// pickaxe so the shared held pose and the simple upgrade swing apply directly.
// No durability, never consumed: it is the builder's hammer tool.
function buildHammerMesh(scale = 1) {
  const g = new THREE.Group();
  const S = scale;
  const basic = (rgb) => new THREE.MeshBasicMaterial({ color: axeSrgb(...rgb) });
  const add = (geo, rgb, order, x, y, z) => {
    const m = new THREE.Mesh(geo, basic(rgb));
    m.userData.vmOrder = order; m.userData.vmDepthTest = true;
    if (x !== undefined) m.position.set(x * S, y * S, z * S);
    g.add(m); return m;
  };
  // Octagonal warm timber haft with a darker leather grip and pale end band.
  add(new THREE.CylinderGeometry(0.105 * S, 0.125 * S, 2.42 * S, 8), [164, 105, 61], 0, 0, -0.88, 0);
  add(new THREE.CylinderGeometry(0.145 * S, 0.150 * S, 0.52 * S, 8), [64, 43, 29], 1, 0, -1.68, 0);
  add(new THREE.CylinderGeometry(0.148 * S, 0.148 * S, 0.055 * S, 8), [190, 132, 80], 2, 0, -1.4, 0);
  add(new THREE.CylinderGeometry(0.118 * S, 0.118 * S, 0.055 * S, 8), [190, 132, 80], 2, 0, -1.95, 0);
  // Solid wooden mallet head: a chunky bevelled beam across the haft.
  add(new THREE.BoxGeometry(1.02 * S, 0.52 * S, 0.5 * S), [158, 110, 66], 4, 0, 0.10, 0);
  add(new THREE.BoxGeometry(0.64 * S, 0.55 * S, 0.53 * S), [178, 128, 80], 5, 0, 0.10, 0);
  for (const side of [-1, 1]) {
    add(new THREE.BoxGeometry(0.12 * S, 0.58 * S, 0.55 * S), [102, 70, 42], 3, side * 0.46 * S, 0.10, 0);
    add(new THREE.BoxGeometry(0.075 * S, 0.60 * S, 0.57 * S), [74, 50, 30], 3, side * 0.38 * S, 0.10, 0);
  }
  // Iron collar bands where the haft enters the head.
  add(new THREE.BoxGeometry(0.30 * S, 0.14 * S, 0.28 * S), [66, 74, 82], 2, 0, -0.22, 0);
  return g;
}

// ---- Rock tool and torch models -------------------------------------------
// Rough hand stone: one chunky, bare low-poly cobble held in the palm, its
// lower third cinched by two turns of leather cord with a knot. There is no
// wooden haft: the stone is the tool. The cobble is centred on the group
// origin (the grip/tool origin) so the shared tool equip/swing poses work.
// It deliberately shares nothing with the resource-node stone chunk that
// backs the cold-grey `stone` ore inventory icon (warm tan-stone palette,
// cord wrap, much larger and more angular silhouette).
function buildRockToolMesh(scale = 1) {
  const g = new THREE.Group();
  const S = scale;
  g.name = 'rock-tool-model';
  g.userData.isItemModel = true;
  let order = 0;
  // Faceted low-poly cobble: a jittered dodecahedron, flat-shaded per face
  // with the same warm stone-grey/tan palette as the stone axe/pickaxe head.
  const rockGeo = new THREE.DodecahedronGeometry(0.600 * S, 0);
  const rp = rockGeo.attributes.position;
  for (let i = 0; i < rp.count; i++) {
    const x = rp.getX(i), y = rp.getY(i), z = rp.getZ(i);
    const h = Math.sin(x * 41.3 + y * 73.7 + z * 29.1 + 1.7) * 43758.5453;
    const f = 0.86 + 0.28 * (h - Math.floor(h));
    rp.setXYZ(i, x * f * 1.18, y * f * 0.94, z * f * 0.86);
  }
  rockGeo.computeVertexNormals();
  const rockPainted = axePaintFlat(rockGeo, (n, m) => {
    if (n.y > 0.52) return [178, 162, 138];                  // lit top facets: pale tan stone
    if (n.y < -0.40) return [54, 46, 38];                    // shadowed underside
    if (n.z > 0.42 && m.y > -0.10) return [158, 144, 122];   // pale chipped front facets
    if (n.x < -0.42) return [104, 92, 76];
    if (n.x > 0.42) return [118, 104, 86];
    if (n.z < -0.35) return [84, 74, 62];
    return [132, 118, 98];
  });
  const rockMesh = new THREE.Mesh(rockPainted, new THREE.MeshBasicMaterial({ vertexColors: true }));
  rockMesh.userData.vmOrder = order++; rockMesh.userData.vmDepthTest = true;
  rockMesh.position.set(0.02 * S, 0.01 * S, 0);
  g.add(rockMesh);
  // Leather cord wrapped twice around the lower third of the cobble, with a
  // small knot at the right/front; the cord radius follows the rock's
  // elliptical cross-section there so it hugs the jittered facets.
  const cord = (rx, rz, tube, y, rgb) => {
    const geo = new THREE.TorusGeometry(rx * S, tube * S, 6, 16);
    geo.rotateX(Math.PI / 2); geo.scale(1, 1, rz / rx);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: axeSrgb(...rgb) }));
    m.userData.vmOrder = order++; m.userData.vmDepthTest = true;
    m.position.y = y * S;
    g.add(m); return m;
  };
  cord(0.585, 0.455, 0.030, -0.300, [80, 54, 34]);   // upper dark leather turn
  cord(0.545, 0.420, 0.020, -0.355, [182, 144, 90]); // pale cord beside it
  cord(0.455, 0.345, 0.030, -0.440, [70, 48, 32]);   // lower dark leather turn
  const knotGeo = new THREE.SphereGeometry(0.072 * S, 6, 4);
  const knot = new THREE.Mesh(knotGeo, new THREE.MeshBasicMaterial({ color: axeSrgb(86, 58, 36) }));
  knot.userData.vmOrder = order++; knot.userData.vmDepthTest = true;
  knot.position.set(0.485 * S, -0.345 * S, 0.235 * S);
  knot.scale.set(1.15, 0.85, 1.0);
  g.add(knot);
  return g;
}

// Hand torch: aged wooden shaft, bulging burlap wraps and a charred crown over
// a glowing ember bed. `userData.torch = { flame, ember }`; `flame` is the
// hidden-by-default lit-state child at the burning head (its world position is
// the light anchor), `ember` is the always-visible coal bed. Both opt out of
// night tinting so the fire stays warm after dark.
function buildTorchMesh(scale = 1) {
  const g = new THREE.Group();
  const S = scale;
  g.name = 'torch-held-model';
  g.userData.isItemModel = true;
  const mk = (hex, rough = 0.86, extra = {}) => {
    const m = new THREE.MeshStandardMaterial({ color: hex, roughness: rough, metalness: 0, ...extra });
    capFog(m); return m;
  };
  const add = (geo, mat, y = 0, x = 0, z = 0) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.userData.vmDepthTest = true; g.add(m); return m;
  };
  // Octagonal warm timber shaft, slightly thinner toward the wrapped head.
  add(new THREE.CylinderGeometry(0.074, 0.100, 1.86, 8), mk(0x99633a, 0.90), -0.68);
  // Dark leather grip with pale binding rings low on the handle.
  add(new THREE.CylinderGeometry(0.112, 0.118, 0.46, 8), mk(0x47301f, 0.94), -0.88);
  add(new THREE.CylinderGeometry(0.122, 0.122, 0.046, 8), mk(0xb88450, 0.84), -0.63);
  add(new THREE.CylinderGeometry(0.110, 0.110, 0.046, 8), mk(0xb88450, 0.84), -1.11);
  // Padded burlap wrap around the head, built from overlapping cloth bands.
  add(new THREE.CylinderGeometry(0.120, 0.106, 0.46, 10), mk(0xb59460, 0.95), 0.10);
  const wraps = [
    [0xc7a875, -0.085, 0.125], [0x9f7f4e, -0.005, 0.130], [0xd3b782, 0.075, 0.128],
    [0xa98958, 0.155, 0.124], [0xd0b27a, 0.235, 0.120], [0x8e6e43, 0.305, 0.112],
  ];
  for (const [hex, y, r] of wraps) {
    const ring = new THREE.TorusGeometry(r, 0.022, 6, 14); ring.rotateX(Math.PI / 2);
    add(ring, mk(hex, 0.96), y);
  }
  // Charred crown of the cloth wrap and the glowing ember bed.
  add(new THREE.CylinderGeometry(0.094, 0.118, 0.17, 10), mk(0x352a22, 0.97), 0.415);
  const emberMat = mk(0xff7d22, 0.5, { emissive: 0xff5410, emissiveIntensity: 2.6 });
  emberMat.userData.noNightTint = true;
  const emberGeo = new THREE.IcosahedronGeometry(0.105, 1);
  emberGeo.scale(1.14, 0.72, 1.06);
  const ember = add(emberGeo, emberMat, 0.525);
  ember.name = 'torch-ember'; ember.userData.noNightTint = true;
  // A few smaller coals around the bed for a less regular silhouette.
  for (const [x, y, z, r] of [[-0.085, 0.535, 0.055, 0.055], [0.088, 0.505, 0.05, 0.048], [0.015, 0.56, -0.085, 0.052]]) {
    const coal = add(new THREE.IcosahedronGeometry(r, 0), emberMat, y, x, z);
    coal.name = 'torch-coal'; coal.userData.noNightTint = true;
  }
  // Flame: a tapered outer tongue with a brighter inner core, hidden until lit.
  const flameMat = new THREE.MeshBasicMaterial({ color: 0xffa62b, transparent: true, opacity: 0.92, depthWrite: false, side: THREE.DoubleSide });
  flameMat.userData.noNightTint = true;
  const flameGeo = new THREE.ConeGeometry(0.108, 0.44, 9, 3); flameGeo.translate(0, 0.22, 0);
  const flame = new THREE.Mesh(flameGeo, flameMat);
  flame.name = 'torch-flame'; flame.position.set(0, 0.53, 0); flame.visible = false;
  flame.userData.noNightTint = true; flame.userData.vmDepthTest = true; flame.renderOrder = 6;
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xfff0a8, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide });
  coreMat.userData.noNightTint = true;
  const coreGeo = new THREE.ConeGeometry(0.052, 0.25, 8, 2); coreGeo.translate(0, 0.125, 0);
  const core = new THREE.Mesh(coreGeo, coreMat);
  core.name = 'torch-flame-core'; core.position.set(0, 0.015, 0.012); core.visible = true;
  core.userData.noNightTint = true; core.userData.vmDepthTest = true; core.renderOrder = 7;
  flame.add(core);
  g.add(flame);
  g.userData.torch = { flame, ember };
  g.scale.setScalar(S);
  return g;
}

// ---- Bow and arrow models ------------------------------------------------
// Projectile / inventory arrow. Its local +Z points at the arrowhead, the
// tail is at z=-0.55*scale and the exact tip at z=+0.55*scale. A named
// `arrowTip` marker lets tests and the aiming viewmodel read that tip.
function buildArrowMesh(scale = 1) {
  const g = new THREE.Group();
  const S = scale;
  const basic = (opts) => { const m = new THREE.MeshBasicMaterial(opts); return m; };
  const add = (geo, mat, order) => {
    const m = new THREE.Mesh(geo, mat);
    m.userData.vmOrder = order;
    g.add(m); return m;
  };
  // Shaft: warm pale wood with a brighter central highlight strip.
  const shaftGeo = new THREE.CylinderGeometry(0.019 * S, 0.019 * S, 0.95 * S, 8);
  shaftGeo.rotateX(Math.PI / 2);
  shaftGeo.translate(0, 0, -0.075 * S);
  add(shaftGeo, basic({ color: axeSrgb(190, 143, 83) }), 1);
  // Broadhead: dark steel cone, tip exactly at +0.55*S.
  const headGeo = new THREE.ConeGeometry(0.052 * S, 0.16 * S, 8);
  headGeo.rotateX(Math.PI / 2);
  headGeo.translate(0, 0, 0.47 * S);
  add(headGeo, basic({ color: axeSrgb(165, 175, 180) }), 4);
  // Dark ferrule at the head/shaft join and a red nock binding at the tail.
  const collar = new THREE.CylinderGeometry(0.026 * S, 0.026 * S, 0.042 * S, 8);
  collar.rotateX(Math.PI / 2); collar.translate(0, 0, 0.382 * S);
  add(collar, basic({ color: axeSrgb(78, 86, 92) }), 3);
  const bind = new THREE.CylinderGeometry(0.027 * S, 0.027 * S, 0.045 * S, 8);
  bind.rotateX(Math.PI / 2); bind.translate(0, 0, -0.49 * S);
  add(bind, basic({ color: axeSrgb(172, 67, 48) }), 2);
  // Three feather fletchings around the tail: cream with red-tipped accents.
  for (let k = 0; k < 3; k++) {
    const fg = new THREE.BoxGeometry(0.076 * S, 0.005 * S, 0.155 * S);
    fg.translate(0.047 * S, 0, -0.458 * S);
    const feather = add(fg, basic({ color: axeSrgb(k === 1 ? 190 : 232, k === 1 ? 72 : 221, k === 1 ? 51 : 197) }), 0);
    feather.rotation.z = k * (Math.PI * 2 / 3) + 0.25;
    // A darker quill line along the feather.
    const qg = new THREE.BoxGeometry(0.058 * S, 0.006 * S, 0.010 * S);
    qg.translate(0.050 * S, 0, -0.458 * S);
    const quill = add(qg, basic({ color: axeSrgb(90, 56, 42) }), 1);
    quill.rotation.z = feather.rotation.z;
  }
  const tip = new THREE.Object3D();
  tip.name = 'arrowTip';
  tip.position.set(0, 0, 0.55 * S);
  g.add(tip);
  return g;
}

// Update the two visible cable segments from the limb tips to the nock.
function setBowString(g, progress) {
  const d = g.userData.bow;
  if (!d) return;
  const n = d.nockRest.clone().lerp(d.nockDrawn, THREE.MathUtils.clamp(progress, 0, 1));
  const UP = new THREE.Vector3(0, 1, 0);
  for (const [mesh, tip] of [[d.stringUpper, d.tipUpper], [d.stringLower, d.tipLower]]) {
    const dir = n.clone().sub(tip);
    const len = dir.length();
    mesh.position.copy(tip).add(n).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
    mesh.scale.set(0.0065 * d.S, len, 0.0065 * d.S);
  }
  d.nockLocal.copy(n);
}

// Traditional smooth bow: one continuous, symmetric "(" arc from lower tip to
// upper tip, with rounded wooden ends, a leather-wrapped centre grip and a
// straight green string. There are deliberately no cams, curling tips or
// recurve inflections: x moves only from the belly on the left to the tips on
// the right as |y| increases. Local +Y is up and -Z the shooting direction.
// `scale` is used for the world item/viewmodel (1 = about 1.72 m tall).
const BOW_TIP_X = 0.115;
const BOW_TIP_Y = 0.86;
const BOW_TIP_Z = 0.060;
const BOW_BELLY_X = -0.165;
const BOW_BELLY_Z = 0.000;
const BOW_LIMB_R = 0.028;
const BOW_NOCK_REST_Z = BOW_TIP_Z;
const BOW_NOCK_DRAWN_Z = 0.325;

// Centreline of the smooth paren-like bow at a given vertical coordinate.
// x(y) is convex and monotonic from the centre (leftmost belly) to either tip
// (rightmost), so no part of the limb turns back toward the belly.
function bowArcPoint(y) {
  const u = y / BOW_TIP_Y;
  const w = 1 - u * u;
  return new THREE.Vector3(
    BOW_TIP_X + (BOW_BELLY_X - BOW_TIP_X) * w,
    y,
    BOW_TIP_Z + (BOW_BELLY_Z - BOW_TIP_Z) * w
  );
}

function buildBowMesh(scale = 1) {
  const g = new THREE.Group();
  const S = scale;
  const basic = (opts) => new THREE.MeshBasicMaterial(opts);
  const add = (geo, mat, order, name) => {
    const m = new THREE.Mesh(geo, mat);
    m.userData.vmOrder = order;
    // Viewmodels are real depth-tested geometry: the wrapped bands wrap around
    // the grip instead of drawing their hidden halves through it, and the
    // limbs/string occlude one another exactly as the dropped world model does.
    m.userData.vmDepthTest = true;
    if (name) m.name = name;
    g.add(m); return m;
  };
  const woodLight = basic({ color: axeSrgb(164, 91, 51) });
  const leather = basic({ color: axeSrgb(47, 29, 23) });
  const tan = basic({ color: axeSrgb(190, 132, 80) });
  const green = basic({ color: axeSrgb(78, 178, 104) });
  // One smooth curve per half, sharing the belly endpoint under the grip.
  // More curve samples and radial sides keep the outer silhouette round and
  // parenthesis-like rather than faceted.
  const halfCurve = (sign) => {
    const pts = [];
    for (let i = 0; i <= 20; i++) pts.push(bowArcPoint(sign * BOW_TIP_Y * (i / 20)));
    return new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  };
  const upperCurve = halfCurve(1), lowerCurve = halfCurve(-1);
  add(new THREE.TubeGeometry(upperCurve, 32, BOW_LIMB_R * S, 14, false), woodLight, 2, 'bow-limb-upper');
  add(new THREE.TubeGeometry(lowerCurve, 32, BOW_LIMB_R * S, 14, false), woodLight, 2, 'bow-limb-lower');
  const tipUpper = bowArcPoint(BOW_TIP_Y).multiplyScalar(S);
  const tipLower = bowArcPoint(-BOW_TIP_Y).multiplyScalar(S);
  // Rounded wooden tip caps: smooth terminals, not cams or curled recurves.
  const tipUpperMesh = add(new THREE.SphereGeometry(BOW_LIMB_R * 1.01 * S, 12, 8), woodLight, 4, 'bow-tip-upper');
  tipUpperMesh.position.copy(tipUpper);
  const tipLowerMesh = add(new THREE.SphereGeometry(BOW_LIMB_R * 1.01 * S, 12, 8), woodLight, 4, 'bow-tip-lower');
  tipLowerMesh.position.copy(tipLower);
  // Thick leather sleeve wrapping the middle of the stave along the same arc.
  const gripPts = [-0.11, -0.075, -0.038, 0, 0.038, 0.075, 0.11].map((y) => bowArcPoint(y).multiplyScalar(S));
  const gripCurve = new THREE.CatmullRomCurve3(gripPts, false, 'centripetal');
  add(new THREE.TubeGeometry(gripCurve, 20, 0.052 * S, 14, false), leather, 5, 'bow-grip-wrap');
  // Five tan leather binding bands follow the local tangent of the curved
  // grip. They are ordinary depth-writing opaque meshes, so their rear halves
  // are hidden behind the sleeve instead of appearing as see-through rings.
  [-0.092, -0.046, 0, 0.046, 0.092].forEach((yy, i) => {
    const p = bowArcPoint(yy).multiplyScalar(S);
    const tangent = new THREE.Vector3(0.757 * yy, 1, 0.162 * yy).normalize();
    const ring = add(new THREE.TorusGeometry(0.055 * S, 0.008 * S, 8, 20), tan, 6, 'bow-grip-band-' + i);
    ring.position.copy(p);
    ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent);
  });
  // The straight rest chord joins the two rightmost tips. It sits behind the
  // belly/grip and pulls back along +Z to the drawn nock in the same plane.
  const unitStr = new THREE.CylinderGeometry(1, 1, 1, 6);
  const stringUpper = add(unitStr, green, 8, 'bow-string-upper');
  const stringLower = add(unitStr, green, 8, 'bow-string-lower');
  stringUpper.frustumCulled = false; stringLower.frustumCulled = false;
  g.userData.bow = {
    S, stringUpper, stringLower, tipUpper, tipLower,
    nockRest: new THREE.Vector3(BOW_TIP_X * S, 0, BOW_NOCK_REST_Z * S),
    // At full draw the nock tracks the centre of the leather grip, not the
    // rest chord by the tips. The arrow therefore lies along the handle's
    // centreline and is visibly supported by the middle of the bow.
    nockDrawn: new THREE.Vector3(BOW_BELLY_X * S, 0, BOW_NOCK_DRAWN_Z * S),
    nockLocal: new THREE.Vector3(BOW_TIP_X * S, 0, BOW_NOCK_REST_Z * S),
  };
  setBowString(g, 0);
  return g;
}

// Firearm icons are genuine renders of the supplied GLBs on transparent
// backgrounds (generated with gun-studio.html). They are intentionally static
// assets rather than the procedural canvas sprites used by older items.
ITEMS.rifle.iconUrl = './icons/rifle.png';
ITEMS.uzi.iconUrl = './icons/uzi.png';

// Every other inventory item uses a transparent rendered screenshot of its
// actual 3D model. dbg/render_item_icons.js builds each model through
// buildItemMesh, writes icons/<id>.png and the root item-icons.js manifest
// (ITEM_RENDERED_ICON_URLS data URLs, imported by boot before this stage). The
// manifest is the single source of truth: no inventory item keeps a flat
// procedural canvas icon, and firearms/clothing (17b) keep their own assets.
const RENDERED_MODEL_ICON_IDS = Object.keys(ITEM_RENDERED_ICON_URLS);
for (const id of RENDERED_MODEL_ICON_IDS) {
  if (!ITEMS[id]) continue;
  ITEMS[id].iconUrl = ITEM_RENDERED_ICON_URLS[id];
  ITEMS[id].iconModel = 'icons/' + id + '.png';
  ITEMS[id].iconKind = 'rendered-model';
}

// Held bandage model: a plump wrapped gauze cylinder with raised wrap ridges
// and a cross badge facing the eye. Authored entirely from Three primitives.
function buildBandageMesh(scale = 1) {
  const g = new THREE.Group(); const S = scale || 1;
  const cloth = new THREE.MeshStandardMaterial({ color: 0xefe6cf, roughness: 0.92, metalness: 0 });
  const shade = new THREE.MeshStandardMaterial({ color: 0xcfc2a3, roughness: 0.95, metalness: 0 });
  const red = new THREE.MeshStandardMaterial({ color: 0xc83e3b, roughness: 0.72, metalness: 0 });
  const add = (geo, mat, x = 0, y = 0, z = 0) => {
    // Geometry and positions are both in the same local units; the group's
    // single uniform S scale then sizes the whole roll. Scaling positions by S
    // here too pulled the badge/ridges under the outer cylinder surface, so
    // depth-correct rendering hid the red cross behind the gauze.
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z);
    // Roll, wrap ridges, cross badge and loose tail are solid overlapping
    // parts: use the depth-buffer viewmodel contract, never painter ordering.
    m.userData.vmDepthTest = true; g.add(m); return m;
  };
  const roll = new THREE.CylinderGeometry(0.14, 0.14, 0.27, 18, 1, false); roll.rotateZ(Math.PI / 2); add(roll, cloth);
  for (const x of [-0.072, 0.0, 0.072]) {
    const ridge = new THREE.TorusGeometry(0.1405, 0.008, 5, 18); ridge.rotateY(Math.PI / 2); add(ridge, shade, x, 0, 0);
  }
  add(new THREE.BoxGeometry(0.205, 0.205, 0.025), cloth, 0.012, 0.005, 0.142);
  add(new THREE.BoxGeometry(0.135, 0.043, 0.022), red, 0.012, 0.005, 0.159);
  add(new THREE.BoxGeometry(0.043, 0.135, 0.022), red, 0.012, 0.005, 0.159);
  // A short unrolled tail curls out of the right side to read as gauze.
  const tail = new THREE.MeshStandardMaterial({ color: 0xe8deca, roughness: 0.94, metalness: 0, side: THREE.DoubleSide });
  const flap = new THREE.PlaneGeometry(0.23, 0.20, 3, 1);
  const p = flap.attributes.position;
  for (let i = 0; i < p.count; i++) { const u = p.getX(i) / 0.23; p.setZ(i, Math.sin(u * 3.2) * 0.045); p.setY(i, p.getY(i) - u * u * 0.07); }
  flap.computeVertexNormals(); add(flap, tail, 0.19, -0.075, 0.055);
  g.scale.setScalar(S); g.userData.isItemModel = true; g.name = 'bandage-held-model';
  return g;
}

// C4: three olive explosive bricks taped tightly together, a screwed-on black
// detonator with a red LED screen, studded keypad, a small aerial and looping
// red/blue/yellow ignition wires. Entirely built from Three primitives.
function buildC4Mesh(scale = 1) {
  const g = new THREE.Group(); const S = scale || 1;
  const mk = (hex, rough = .86, extra = {}) => new THREE.MeshStandardMaterial({ color: hex, roughness: rough, metalness: 0, ...extra });
  const olive = mk(0x657044), oliveD = mk(0x4d5738), oliveL = mk(0x7a8651);
  const tape = mk(0x242a20, .95), black = mk(0x171c20, .55), steel = mk(0x79847d, .42, { metalness: .45 });
  const red = mk(0xf04b3e, .4, { emissive: new THREE.Color(0xff2f22), emissiveIntensity: 1.8 });
  const add = (geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.userData.vmDepthTest = true; g.add(m); return m;
  };
  for (let i = 0; i < 3; i++) add(new THREE.BoxGeometry(0.174, 0.245, 0.30), i === 1 ? oliveL : (i === 0 ? olive : oliveD), (i - 1) * 0.183, 0, 0, 0, 0, (i - 1) * 0.025);
  for (const x of [-0.105, 0.105]) add(new THREE.BoxGeometry(0.064, 0.257, 0.315), tape, x, 0, 0);
  add(new THREE.BoxGeometry(0.20, 0.14, 0.052), black, -0.01, 0.004, 0.169);
  const led = add(new THREE.BoxGeometry(0.108, 0.060, 0.016), red, -0.048, 0.025, 0.199);
  for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) add(new THREE.BoxGeometry(0.019, 0.014, 0.012), steel, 0.008 + c * 0.028, -0.013 - r * 0.028, 0.198);
  add(new THREE.CylinderGeometry(0.012, 0.012, 0.18, 7), steel, 0.07, 0.12, 0.165);
  add(new THREE.SphereGeometry(0.024, 8, 6), black, 0.07, 0.211, 0.165);
  for (const [hex, off] of [[0xd64537, 0], [0x3386b8, 1], [0xe0b343, 2]]) {
    const wire = mk(hex, .58);
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.04 + off * 0.018, 0.075, 0.185),
      new THREE.Vector3(0.10 + off * 0.018, 0.21 + off * 0.015, 0.16 - off * 0.025),
      new THREE.Vector3(0.15 + off * 0.032, 0.26 - off * 0.022, 0.06 - off * 0.048),
      new THREE.Vector3(0.10 + off * 0.03, 0.15, -0.06 + off * 0.028),
      new THREE.Vector3(0.04 + off * 0.022, 0.122, 0.06 + off * 0.015),
    ]);
    add(new THREE.TubeGeometry(curve, 18, 0.0108, 5, false), wire);
  }
  g.scale.setScalar(S); g.name = 'c4-held-model'; g.userData.isItemModel = true;
  g.updateMatrixWorld(true); const bb = new THREE.Box3().setFromObject(g);
  g.userData.restLift = Math.max(0.04, bb.max.z); g.userData.c4Led = led;
  return g;
}

// Held berries: a small stemmed cluster of plump red drupes with leaves.
function buildBerriesMesh(scale = 1) {
  const g = new THREE.Group(); const S = scale || 1;
  const r = mk => new THREE.MeshStandardMaterial({ color: 0xcf3145, roughness: .44, metalness: 0, ...mk });
  const red = r({}), redD = r({ color: 0xa92139 }), redL = r({ color: 0xec4e5a });
  const leaf = new THREE.MeshStandardMaterial({ color: 0x4c8b3d, roughness: .8, metalness: 0, side: THREE.DoubleSide });
  const stem = new THREE.MeshStandardMaterial({ color: 0x56743a, roughness: .88, metalness: 0 });
  const add = (geo, mat, x, y, z, rz = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x * S, y * S, z * S); m.rotation.z = rz; m.userData.vmDepthTest = true; g.add(m); return m; };
  for (const [x, y, z, rr, mat] of [[-.085, -.04, .02, .088, red], [.075, -.015, .045, .095, redL], [.005, -.105, .075, .105, red], [.108, -.115, -.005, .078, redD], [-.075, -.135, -.055, .083, redL], [.025, .01, -.055, .085, redD], [-.015, -.04, -.10, .073, red]]) add(new THREE.SphereGeometry(rr, 12, 9), mat, x, y, z);
  add(new THREE.CylinderGeometry(.011, .015, .18, 6), stem, .015, .095, .005, -.35);
  const lf = new THREE.SphereGeometry(.085, 8, 5); lf.scale(1.55, .22, .72);
  add(lf, leaf, .13, .155, .02, -.38); add(lf, leaf, -.11, .135, -.005, .55);
  g.scale.setScalar(S); g.name = 'berries-held-model'; g.userData.isItemModel = true;
  return g;
}

// Loose refined-material and ammunition piles: the same small primitive
// assemblies used by the operator's hands are the world drop and icon model,
// so there is one source of truth for their appearance.
function looseItemMat(color, roughness = 0.82, metalness = 0.0, emissive = 0x000000) {
  const m = new THREE.MeshStandardMaterial({ color, roughness, metalness });
  if (emissive) { m.emissive = new THREE.Color(emissive); m.emissiveIntensity = 0.35; }
  if (typeof capFog === 'function') capFog(m);
  return m;
}
function looseItemMesh(parent, geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); parent.add(m); return m;
}
function buildLooseItemMesh(id, scale = 1) {
  const g = new THREE.Group(); g.name = 'loose-held-' + id;
  const finish = (grp) => {
    grp.scale.setScalar(scale);
    grp.userData.isItemModel = true; grp.userData.looseItem = id; grp.userData.modelType = 'loose-item';
    return grp;
  };
  if (id === 'metal' || id === 'high_quality_metal') {
    const hi = id === 'high_quality_metal';
    const mat = looseItemMat(hi ? 0xc9b77d : 0x8b96a0, 0.36, 0.72);
    const dark = looseItemMat(hi ? 0x9d8a56 : 0x66717b, 0.44, 0.65);
    const geo = new THREE.BoxGeometry(0.145, 0.043, 0.074);
    looseItemMesh(g, geo, dark, -0.015, 0.026, 0.006, 0.0, 0.17, 0);
    looseItemMesh(g, geo, mat, 0.018, 0.072, -0.004, 0.0, 0.14, 0);
    looseItemMesh(g, geo, mat, -0.012, 0.116, 0.008, 0.0, 0.22, 0);
    if (!hi) { looseItemMesh(g, new THREE.BoxGeometry(0.13, 0.036, 0.068), mat, -0.09, 0.021, 0.04, 0.0, -0.22, 0.03); }
    return finish(g);
  }
  if (id === 'sulfur') {
    const mat = looseItemMat(0xd6c34a, 0.86, 0.0), mat2 = looseItemMat(0xeadb6a, 0.8, 0.0);
    const geo = new THREE.IcosahedronGeometry(0.062, 0);
    looseItemMesh(g, geo, mat, -0.015, 0.052, 0, 0.25, 0.4, 0.1); looseItemMesh(g, geo, mat2, 0.05, 0.04, 0.015, 0.7, 0.1, 0.4);
    looseItemMesh(g, geo, looseItemMat(0xc1ae39, 0.9), -0.045, 0.032, 0.035, 0.3, 1.0, 0.2);
    return finish(g);
  }
  if (id === 'charcoal') {
    const mat = looseItemMat(0x2c2a28, 0.96, 0.0), mat2 = looseItemMat(0x403b37, 0.94, 0.0);
    const geo = new THREE.DodecahedronGeometry(0.052, 0);
    looseItemMesh(g, geo, mat, -0.02, 0.045, 0, 0.2, 0.5, 0.1); looseItemMesh(g, geo, mat2, 0.045, 0.037, 0.012, 0.7, 0.2, 0.3);
    looseItemMesh(g, geo, mat, -0.03, 0.086, -0.012, 0.55, 1.2, 0.15);
    return finish(g);
  }
  if (id === 'gunpowder') {
    const bag = looseItemMat(0x3d3b36, 0.96, 0.0), tie = looseItemMat(0x9b8462, 0.9, 0.0);
    looseItemMesh(g, new THREE.CylinderGeometry(0.055, 0.068, 0.125, 9), bag, 0, 0.07, 0, 0, 0.2, 0);
    looseItemMesh(g, new THREE.TorusGeometry(0.043, 0.009, 6, 12), tie, 0, 0.126, 0, Math.PI / 2, 0, 0);
    looseItemMesh(g, new THREE.SphereGeometry(0.032, 8, 6), bag, 0.012, 0.155, 0, 0.2, 0, 0.25);
    return finish(g);
  }
  if (id === 'cloth') {
    // A folded bolt of coarse hemp cloth.
    const light = looseItemMat(0xe9dcc0, 0.96, 0.0), mid = looseItemMat(0xd2c09a, 0.96, 0.0), edge = looseItemMat(0x9b8762, 0.97, 0.0);
    const fold = new THREE.BoxGeometry(0.17, 0.055, 0.105);
    looseItemMesh(g, fold, mid, 0.0, 0.032, 0.0, 0.0, 0.12, 0.03);
    looseItemMesh(g, fold, light, -0.008, 0.084, 0.004, 0.02, 0.08, -0.03);
    looseItemMesh(g, new THREE.BoxGeometry(0.174, 0.012, 0.109), edge, 0.0, 0.03, 0.0, 0.0, 0.12, 0.03);
    looseItemMesh(g, new THREE.BoxGeometry(0.082, 0.004, 0.108), mid, 0.028, 0.114, 0.004, 0.02, 0.08, -0.03);
    return finish(g);
  }
  if (id === 'rifle_bullets' || id === '9mm_bullets') {
    const big = id === 'rifle_bullets';
    const boxMat = looseItemMat(big ? 0x5b5b3e : 0x414b4e, 0.83, 0.12);
    const brass = looseItemMat(0xb69a55, 0.35, 0.7), tip = looseItemMat(big ? 0x9b6b49 : 0x9e8d82, 0.5, 0.5);
    const w = big ? 0.18 : 0.145, h = big ? 0.086 : 0.067, d = big ? 0.105 : 0.085;
    looseItemMesh(g, new THREE.BoxGeometry(w, h, d), boxMat, 0, h * 0.5, 0, 0, 0.04, 0);
    looseItemMesh(g, new THREE.BoxGeometry(w * 1.03, 0.013, d * 1.03), looseItemMat(big ? 0x35382d : 0x2c3336, 0.8), 0, h * 0.8, 0, 0, 0.04, 0);
    const n = big ? 4 : 5, r = big ? 0.014 : 0.010, bh = big ? 0.09 : 0.065;
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * (w / (n + 0.4));
      looseItemMesh(g, new THREE.CylinderGeometry(r, r, bh, 7), brass, x, h + bh * 0.35, 0.012, 0, 0, 0);
      looseItemMesh(g, new THREE.ConeGeometry(r * 0.9, bh * 0.35, 7), tip, x, h + bh * 0.72, 0.012, 0, 0, 0);
    }
    return finish(g);
  }
  return null;
}

// Authored PBR firearms act like solid multi-part held/world props. The
// loader lives in gun-models.js and is awaited from boot before this stage.
const GUN_STUDIO_ENV = makeGunStudioEnvironment(renderer);
gunModels.setEnvironment(GUN_STUDIO_ENV);
gunModels.assets.rifle.template.userData.viewmodelScale = 0.25;
gunModels.assets.uzi.template.userData.viewmodelScale = 0.25;

// Builders for the carried/dropped resource chunks, tied log bundle and the
// rolled blueprint. Shared by the viewmodel and buildItemMesh (world drops).
const ITEM_MODELS = createItemModels({
  resourceNodeGeo, resourceMats, renderer, capFog, mulberry32, smoothstep, HIGH_QUALITY_RESOURCE_KIND,
});
const {
  RESOURCE_ITEM_KIND, ITEM_VIEWMODEL_BUILDERS, ITEM_VIEWMODEL_POSES,
  buildResourceItemMesh, buildWoodBundleMesh, buildBlueprintMesh,
} = ITEM_MODELS;
for (const [id, def] of Object.entries(ITEM_VIEWMODEL_BUILDERS)) {
  ITEMS[id].viewmodel = { kind: def.kind, scale: def.scale };
}
// The clay furnace viewmodel is literally the placed model at a smaller scale.
ITEM_VIEWMODEL_BUILDERS.furnace = { kind: 'furnace', scale: 0.20 };
ITEM_VIEWMODEL_POSES.furnace = { rest: { p: [0.29, -0.255, -0.585], r: [0.075, 0.20, 0.018] } };
ITEMS.furnace.viewmodel = { kind: 'furnace', scale: 0.20 };
// Chests are held as the same full world model at a smaller uniform scale,
// low in the right hand, while their placement ghost previews the full-size
// footprint in the world.
ITEM_VIEWMODEL_BUILDERS.chest = { kind: 'chest', scale: 0.18 };
ITEM_VIEWMODEL_POSES.chest = { rest: { p: [0.30, -0.245, -0.635], r: [0.09, 0.34, 0.018] } };
ITEMS.chest.viewmodel = { kind: 'chest', scale: 0.18 };
ITEM_VIEWMODEL_BUILDERS.small_chest = { kind: 'chest', chestKind: 'small_chest', scale: 0.23 };
ITEM_VIEWMODEL_POSES.small_chest = { rest: { p: [0.30, -0.245, -0.615], r: [0.09, -0.30, 0.018] } };
ITEMS.small_chest.viewmodel = { kind: 'chest', chestKind: 'small_chest', scale: 0.23 };
// A held gauze roll, low right so the reticle and HUD stay clear while the
// three-second application pie runs over its hotbar slot.
ITEM_VIEWMODEL_BUILDERS.bandage = { kind: 'bandage', scale: 0.78 };
ITEM_VIEWMODEL_POSES.bandage = { rest: { p: [0.315, -0.215, -0.59], r: [0.16, -0.52, -0.72] } };
ITEMS.bandage.viewmodel = { kind: 'bandage', scale: 0.78 };
ITEM_VIEWMODEL_BUILDERS.c4 = { kind: 'c4', scale: 0.55 };
ITEM_VIEWMODEL_POSES.c4 = { rest: { p: [0.31, -0.245, -0.60], r: [0.12, -0.46, -0.2] } };
ITEMS.c4.viewmodel = { kind: 'c4', scale: 0.55 };
ITEM_VIEWMODEL_BUILDERS.berries = { kind: 'berries', scale: 0.52 };
ITEM_VIEWMODEL_POSES.berries = { rest: { p: [0.32, -0.225, -0.60], r: [0.08, -0.28, -0.05] } };
ITEMS.berries.viewmodel = { kind: 'berries', scale: 0.52 };
